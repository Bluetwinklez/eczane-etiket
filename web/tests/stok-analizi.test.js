// Stok Analizi: cok satan / satmayan / bitecek / SKT riski hesaplari, iade ve sube ayrimi, Excel ve yetki.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { sktRiski } = require('../server/stokAnalizi');
const { xlsxOku } = require('../server/xlsxOku');

let sunucu;
let eczaci;
let kasiyer;
const ID = {};

function urun(ad, stok, alis) {
  const id = Number(db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, ?)').run(ad, '8690000' + String(Object.keys(ID).length).padStart(6, '0'), alis, alis * 1.5).lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)').run(id, stok);
  ID[ad] = id;
  return id;
}
// gunOnce gun once, sube'de `adet` kutu satis (satis genelinde %indirim)
function sat(ilacAd, adet, gunOnce, { sube = 1, fiyat = 10, indirim = 0 } = {}) {
  const ara = adet * fiyat;
  const sid = Number(db.prepare(`INSERT INTO satislar (sube_id, ara_toplam, indirim_tutari, toplam_tutar, tarih) VALUES (?, ?, ?, ?, datetime('now', ?))`)
    .run(sube, ara, indirim, ara - indirim, `-${gunOnce} days`).lastInsertRowid);
  const kid = Number(db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(sid, ID[ilacAd], ilacAd, adet, fiyat, 5, ara).lastInsertRowid);
  return { sid, kid };
}
const parti = (ilacAd, skt, miktar, no) =>
  db.prepare('INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, 1, ?, ?, ?, ?)').run(ID[ilacAd], no, skt, miktar, miktar);

test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  urun('SA HIZLI', 10, 5);
  urun('SA OLU', 50, 4);
  urun('SA SKT', 30, 2);
  // HIZLI: son 30 gunde 60 satis, 10'u iade (stoga alindi) → net 50; onceki 30 gunde 20
  const { sid, kid } = sat('SA HIZLI', 60, 3);
  const iid = Number(db.prepare("INSERT INTO iadeler (satis_id, sube_id, toplam_tutar, odeme_tipi, stoga_alindi, tarih) VALUES (?, 1, 100, 'nakit', 1, datetime('now', '-2 days'))").run(sid).lastInsertRowid);
  db.prepare("INSERT INTO iade_kalemleri (iade_id, satis_kalem_id, ilac_id, ilac_adi, adet, tutar) VALUES (?, ?, ?, 'SA HIZLI', 10, 100)").run(iid, kid, ID['SA HIZLI']);
  sat('SA HIZLI', 20, 45);
  // Baska subenin satisi sayilmaz
  sat('SA OLU', 99, 2, { sube: 2 });
  // SKT: gunde 1 satis; partiler FEFO
  sat('SA SKT', 30, 5, { indirim: 30 });
  const g = (n) => yerelGun(n);
  parti('SA SKT', g(-5), 3, 'GECMIS');
  parti('SA SKT', g(10), 20, 'YAKIN');
  parti('SA SKT', g(100), 10, 'UZAK');
});
test.after(() => sunucu.kapat());

test('sktRiski: en yakin SKT once satilir, miadi gecen hic satilamaz', () => {
  const r = sktRiski([{ skt: '2026-01-01', miktar: 3 }, { skt: '2026-01-21', miktar: 20 }, { skt: '2026-04-21', miktar: 10 }, { skt: null, miktar: 5 }], 1, '2026-01-11');
  assert.deepEqual(r.map((p) => [p.kalan_gun, p.satilabilir, p.risk]), [[-10, 0, 3], [10, 10, 10], [100, 10, 0], [null, 5, 0]]);
  assert.deepEqual(sktRiski([{ skt: '2026-02-01', miktar: 4 }], 0, '2026-01-01').map((p) => p.risk), [4], 'satis yoksa tamami risk');
});

test('stok analizi: hiz, etiketler, SKT riski, iade ve sube ayrimi', async () => {
  const r = await eczaci.get('/api/stok-analizi?gun=30');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const u = (ad) => r.data.urunler.find((x) => x.ad === ad);
  const h = u('SA HIZLI');
  assert.equal(h.adet, 50, 'iade dusulur');
  assert.equal(h.onceki_adet, 20);
  assert.equal(h.degisim, 150);
  assert.equal(h.yetecek_gun, 6);
  assert.ok(h.etiketler.includes('bitecek') && h.etiketler.includes('yukselen'), h.etiketler.join());
  const o = u('SA OLU');
  assert.equal(o.adet, 0, 'baska subenin satisi sayilmaz');
  assert.ok(o.etiketler.includes('satmayan'));
  assert.equal(o.stok_degeri, 200);
  assert.equal(o.son_satis, null);
  const s = u('SA SKT');
  assert.equal(s.adet, 30);
  assert.equal(s.ciro, 270, 'satis genelindeki indirim ciroya yansir');
  assert.equal(s.miadi_gecmis, 3);
  assert.equal(s.skt_risk_adet, 13, '3 miadi gecmis + yakin partiden 10');
  assert.equal(s.skt_risk_deger, 26);
  assert.ok(s.etiketler.includes('skt_riskli') && s.etiketler.includes('miadi_gecmis'));
  const skt = r.data.skt.filter((p) => p.ad === 'SA SKT');
  assert.deepEqual(skt.map((p) => [p.parti_no, p.satilabilir, p.risk]), [['GECMIS', 0, 3], ['YAKIN', 10, 10], ['UZAK', 10, 0]]);
  assert.match(skt[0].oneri, /Miadı geçti/);
  assert.match(skt[1].oneri, /depoya iade/);
  assert.match(skt[2].oneri, /FEFO/);
  // Uzak SKT'li satmayan urun SKT riski sayilmaz (zaten "satmayan")
  db.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, 1, 'UZAK-OLU', ?, 50, 50)").run(ID['SA OLU'], yerelGun(400));
  const r2 = await eczaci.get('/api/stok-analizi?gun=30');
  const olu2 = r2.data.urunler.find((x) => x.ad === 'SA OLU');
  assert.equal(olu2.skt_risk_adet, 0);
  assert.ok(!olu2.etiketler.includes('skt_riskli'));
  assert.ok(!r2.data.skt.some((p) => p.parti_no === 'UZAK-OLU'));
  assert.ok(r.data.ozet.satmayan_deger >= 200);
  assert.ok(r.data.ozet.skt_risk_deger >= 26);
  // Daha uzun donem: onceki satislar da sayilir
  const r90 = await eczaci.get('/api/stok-analizi?gun=90');
  assert.equal(r90.data.urunler.find((x) => x.ad === 'SA HIZLI').adet, 70);
});

test('stok analizi: kasiyer giremez, donem denetlenir', async () => {
  assert.equal((await kasiyer.get('/api/stok-analizi?gun=30')).status, 403);
  assert.equal((await kasiyer.get('/api/stok-analizi/excel?gun=30')).status, 403);
  for (const g of ['7', 'abc', '-30', '1e9']) assert.equal((await eczaci.get('/api/stok-analizi?gun=' + g)).status, 400, g);
  assert.equal((await eczaci.get('/api/stok-analizi?gun=30&gun=60')).status, 400);
});

test('stok analizi Excel: ozet, urunler ve SKT sayfalari okunur', async () => {
  const r = await fetch(sunucu.base + '/api/stok-analizi/excel?gun=30', { headers: { Cookie: eczaci.cerez() } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /stok-analizi-30-gun/);
  const kitap = xlsxOku(Buffer.from(await r.arrayBuffer()));
  assert.deepEqual(kitap.map((k) => k.ad), ['Özet', 'Ürünler', 'SKT', 'Kategoriler', 'Tedarikçiler']);
  const urunler = kitap[1].satirlar;
  const hizli = urunler.find((x) => x[0] === 'SA HIZLI');
  assert.ok(hizli, 'urun satiri var');
  assert.match(String(hizli[3]), /Bitecek/);
  assert.equal(Number(hizli[7]), 50);
  const skt = kitap[2].satirlar.filter((x) => x[0] === 'SA SKT');
  assert.deepEqual(skt.map((x) => x[1]), ['GECMIS', 'YAKIN', 'UZAK']);
});

test('stok analizinden siparis onerisi: hedef gun kadar, eldeki stok ve yoldaki siparis dusulur; yeterli olan onerilmez', async () => {
  // SA HIZLI: son 30 gunde net 50 (gunde ~1,67), stok 10 → 30 gunluk ihtiyac 50 - 10 = 40
  let r = await eczaci.get('/api/stok-analizi/siparis-onerisi?gun=30&hedef=30');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const kalem = (d, ad) => d.gruplar.flatMap((g) => g.kalemler).find((k) => k.ad === ad);
  assert.equal(kalem(r.data, 'SA HIZLI').istenen_adet, 40);
  assert.ok(!kalem(r.data, 'SA OLU'), 'satisi olmayan onerilmez');
  // Secilen urun: SA SKT gunde 1, stok 30 → 30 gunde yeter, onerilmez; 60 gunde 30 adet
  r = await eczaci.get(`/api/stok-analizi/siparis-onerisi?gun=30&hedef=30&ids=${ID['SA SKT']}`);
  assert.equal(r.data.urun_sayisi, 0);
  r = await eczaci.get(`/api/stok-analizi/siparis-onerisi?gun=30&hedef=60&ids=${ID['SA SKT']},${ID['SA OLU']}`);
  assert.equal(kalem(r.data, 'SA SKT').istenen_adet, 30);
  assert.ok(!kalem(r.data, 'SA OLU'));
  // Yoldaki siparis dusulur
  const ted = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('SA Deposu')").run().lastInsertRowid);
  const sip = Number(db.prepare('INSERT INTO siparisler (tedarikci_id, sube_id, kullanici_id) VALUES (?, 1, 1)').run(ted).lastInsertRowid);
  db.prepare("INSERT INTO siparis_kalemleri (siparis_id, ilac_id, ilac_adi, istenen_adet, tahmini_birim_fiyat) VALUES (?, ?, 'SA HIZLI', 15, 5)").run(sip, ID['SA HIZLI']);
  r = await eczaci.get('/api/stok-analizi/siparis-onerisi?gun=30&hedef=30');
  assert.equal(kalem(r.data, 'SA HIZLI').istenen_adet, 25);
  assert.equal(kalem(r.data, 'SA HIZLI').yolda, 15);
  db.prepare('DELETE FROM siparisler WHERE id = ?').run(sip);

  for (const q of ['hedef=5', 'hedef=30&hedef=60', 'gun=7', 'ids=abc', 'ids=1,-2', 'ids=1&ids=2'])
    assert.equal((await eczaci.get('/api/stok-analizi/siparis-onerisi?' + q)).status, 400, q);
  assert.equal((await kasiyer.get('/api/stok-analizi/siparis-onerisi')).status, 403);
});

test('stok analizi ana sayfa ozeti: bitecek, SKT riski ve satmayan sayilari; kasiyer goremez', async () => {
  const r = await eczaci.get('/api/stok-analizi/ozet');
  assert.equal(r.status, 200);
  const { ozet: tam, esikler } = (await eczaci.get('/api/stok-analizi?gun=30')).data;
  assert.deepEqual(r.data, { gun: 30, bitecek: tam.bitecek, skt_riskli: tam.skt_riskli, skt_risk_deger: tam.skt_risk_deger,
    skt_ufuk: esikler.skt_ufuk, satmayan: tam.satmayan, satmayan_deger: tam.satmayan_deger });
  assert.ok(r.data.bitecek >= 1);
  assert.equal((await kasiyer.get('/api/stok-analizi/ozet')).status, 403);
});

test('gecen yilin ayni donemi: mevsimsel urun "Gecen yil daha cok" etiketi alir; Excel sutunu', async () => {
  urun('SA MEVSİM', 4, 3);
  sat('SA MEVSİM', 3, 5);
  sat('SA MEVSİM', 20, 365 + 10); // gecen yil ayni 30 gunluk donem
  sat('SA MEVSİM', 50, 365 + 45); // gecen yil donem disi: sayilmaz
  const r = (await eczaci.get('/api/stok-analizi?gun=30')).data;
  const u = r.urunler.find((x) => x.ad === 'SA MEVSİM');
  assert.equal(u.adet, 3);
  assert.equal(u.gecen_yil_adet, 20);
  assert.equal(u.gecen_yil_degisim, -85);
  assert.ok(u.etiketler.includes('gecen_yil_yuksek'), u.etiketler.join());
  assert.ok(!r.urunler.find((x) => x.ad === 'SA HIZLI').etiketler.includes('gecen_yil_yuksek'));
  assert.ok(r.ozet.gecen_yil_yuksek >= 1);
  assert.equal(r.etiket_adlari.gecen_yil_yuksek, 'Geçen yıl daha çok');
  const x = await fetch(`${sunucu.base}/api/stok-analizi/excel?gun=30`, { headers: { Cookie: eczaci.cerez() } });
  const sayfalar = xlsxOku(Buffer.from(await x.arrayBuffer()));
  const urunler = (sayfalar.find ? sayfalar.find((s) => s.ad === 'Ürünler') : sayfalar['Ürünler']);
  const satirlar = urunler.satirlar || urunler;
  const baslik = satirlar[0];
  const i = baslik.indexOf('Geçen yıl aynı dönem');
  assert.ok(i > 0, JSON.stringify(baslik));
  assert.equal(Number(satirlar.find((s) => s[0] === 'SA MEVSİM')[i]), 20);
});

test('kategori ve tedarikci bazinda toplamlar; Excel sayfalari', async () => {
  db.prepare("UPDATE ilaclar SET kategori = 'SA Kategori' WHERE id IN (?, ?)").run(ID['SA HIZLI'], ID['SA OLU']);
  const ted = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('SA Son Depo')").run().lastInsertRowid);
  const mk = Number(db.prepare("INSERT INTO mal_kabulleri (sube_id, tedarikci_id, kullanici_id) VALUES (1, ?, 1)").run(ted).lastInsertRowid);
  db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet) VALUES (?, ?, 1, 0, 5, 5)').run(mk, ID['SA HIZLI']);
  const r = (await eczaci.get('/api/stok-analizi?gun=30')).data;
  const k = r.kategoriler.find((g) => g.ad === 'SA Kategori');
  assert.equal(k.urun, 2);
  assert.equal(k.adet, 50);
  assert.equal(k.satmayan, 1, 'SA OLU satmiyor');
  assert.equal(k.satmayan_deger, 200);
  assert.equal(k.bitecek, 1);
  const t = r.tedarikciler.find((g) => g.ad === 'SA Son Depo');
  assert.equal(t.urun, 1);
  assert.equal(r.urunler.find((u) => u.ad === 'SA HIZLI').tedarikci, 'SA Son Depo');
  assert.ok(r.tedarikciler.some((g) => g.ad === 'Alım kaydı yok'));
  // Toplamlar urunlerle tutarli
  assert.equal(r.kategoriler.reduce((a, g) => a + g.urun, 0), r.urunler.length);
  const x = await fetch(`${sunucu.base}/api/stok-analizi/excel?gun=30`, { headers: { Cookie: eczaci.cerez() } });
  const sayfalar = xlsxOku(Buffer.from(await x.arrayBuffer()));
  const adlar = Array.isArray(sayfalar) ? sayfalar.map((s) => s.ad) : Object.keys(sayfalar);
  assert.ok(adlar.includes('Kategoriler') && adlar.includes('Tedarikçiler'), adlar.join());
});
