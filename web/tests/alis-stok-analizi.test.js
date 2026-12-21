// Fatura paketi 13: stok, kârlılık ve satın alma önerisi. Bütün veriler sentetiktir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { karlilikHesapla, stokOzeti, analizListesi, urunAnalizi } = require('../server/alisStokAnalizi');

let sunucu;
let eczaci;
let kasiyer;
let sayac = 0;
const ID = {};
let TED;

function urun(ad, stok) {
  sayac += 1;
  const id = Number(db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 0, 0)')
    .run(ad, '869900' + String(sayac).padStart(7, '0')).lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)').run(id, stok);
  ID[ad] = id;
  return id;
}

// Onaylı alış faturası, ona bağlı mal kabul ve parti. Parti miktarı kalan stoktur.
function faturaliAlis(ad, { adet, mf = 0, fiyat, gunOnce = 10, partiNo, skt = null, kalan }) {
  sayac += 1;
  const tarih = yerelGun(-gunOnce);
  const faturaId = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, fatura_no, tarih, tedarikci_ad, tedarikci_vkn, durum, belge_tipi, para_birimi)
    VALUES (1, 'elle', ?, ?, 'Deneme Depo', '1234567890', 'onaylandi', 'alis', 'TRY')`).run('Deneme F' + sayac, tarih).lastInsertRowid);
  const net = adet * fiyat;
  const kalemId = Number(db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id)
    VALUES (?, 1, 'Deneme Urun', ?, ?, 'Adet', ?, 10, ?, ?, ?)`).run(faturaId, adet, mf, fiyat, net / 10, net, ID[ad]).lastInsertRowid);
  const partiId = Number(db.prepare(`INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar, kaynak)
    VALUES (?, 1, ?, ?, ?, ?, 'mal_kabul')`).run(ID[ad], partiNo, skt, adet + mf, kalan).lastInsertRowid);
  const mkId = Number(db.prepare(`INSERT INTO mal_kabulleri (sube_id, tedarikci_id, fatura_no, fatura_tarihi, toplam_tutar, fatura_id)
    VALUES (1, ?, ?, ?, ?, ?)`).run(TED, 'Deneme F' + sayac, tarih, net, faturaId).lastInsertRowid);
  db.prepare(`INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet, parti_no, skt, fatura_kalem_id, parti_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(mkId, ID[ad], adet, mf, fiyat, (fiyat * adet) / (adet + mf), partiNo, skt, kalemId, partiId);
  db.prepare('UPDATE faturalar SET mal_kabul_id = ? WHERE id = ?').run(mkId, faturaId);
  return { faturaId, kalemId, partiId, mkId };
}

// gunOnce gün önce satış; parti verilirse satış kalemi o partiye bağlanır.
function sat(ad, adet, gunOnce, { fiyat = 20, alis = 0, parti = null, sube = 1, kampanya = null } = {}) {
  const ara = adet * fiyat;
  const sid = Number(db.prepare(`INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, tarih) VALUES (?, ?, ?, datetime('now', ?))`)
    .run(sube, ara, ara, `-${gunOnce} days`).lastInsertRowid);
  const kid = Number(db.prepare(`INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam, kampanya_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(sid, ID[ad], ad, adet, fiyat, alis, ara, kampanya).lastInsertRowid);
  if (parti) db.prepare('INSERT INTO satis_kalemi_partileri (satis_kalem_id, parti_id, adet) VALUES (?, ?, ?)').run(kid, parti, adet);
  return { sid, kid };
}

const siparisSayisi = () => db.prepare('SELECT COUNT(*) AS n FROM siparisler').get().n;
const bul = (liste, ad) => liste.find((u) => u.ilac_id === ID[ad]);

test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  TED = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no, vade_gun) VALUES ('Deneme Depo', '1234567890', 45)").run().lastInsertRowid);

  // A: 135 adet 10 TL'den alındı, son 30 günde partiden 15 adet 20 TL'den satıldı; kalan 120.
  urun('Deneme Urun A', 120);
  const a = faturaliAlis('Deneme Urun A', { adet: 135, fiyat: 10, gunOnce: 40, partiNo: 'A1', kalan: 120 });
  ID.partiA = a.partiId;
  ID.faturaA = a.faturaId;
  ID.kalemA = a.kalemId;
  for (const [adet, gun] of [[5, 2], [6, 12], [4, 25]]) sat('Deneme Urun A', adet, gun, { parti: a.partiId });
  // Başka şubenin satışı sayılmaz
  sat('Deneme Urun A', 50, 3, { sube: 2 });

  // B: maliyeti bilinmeyen satış (alış fiyatı kaydı yok, parti bağı yok) ve maliyetsiz açılış stoğu
  urun('Deneme Urun B', 8);
  db.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, giris_miktari, miktar, kaynak) VALUES (?, 1, 8, 8, 'acilis')").run(ID['Deneme Urun B']);
  sat('Deneme Urun B', 2, 4);

  // C: hızlı satan, stok az, açık siparişte 20 adet yolda. Maliyet satış kaydındaki alış fiyatından.
  urun('Deneme Urun C', 10);
  db.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, giris_miktari, miktar, kaynak) VALUES (?, 1, 10, 10, 'acilis')").run(ID['Deneme Urun C']);
  for (let i = 0; i < 6; i++) sat('Deneme Urun C', 10, 1 + i * 4, { fiyat: 8, alis: 5 });
  const mkC = Number(db.prepare(`INSERT INTO mal_kabulleri (sube_id, tedarikci_id, fatura_no, fatura_tarihi, toplam_tutar)
    VALUES (1, ?, 'Deneme Kabul C', ?, 50)`).run(TED, yerelGun(-5)).lastInsertRowid);
  db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet) VALUES (?, ?, 10, 0, 5, 5)').run(mkC, ID['Deneme Urun C']);
  const sp = Number(db.prepare("INSERT INTO siparisler (tedarikci_id, sube_id, durum) VALUES (?, 1, 'gonderildi')").run(TED).lastInsertRowid);
  db.prepare("INSERT INTO siparis_kalemleri (siparis_id, ilac_id, ilac_adi, istenen_adet, teslim_alinan) VALUES (?, ?, 'Deneme Urun C', 20, 0)").run(sp, ID['Deneme Urun C']);

  // D: 20 gün sonra miadı dolacak 50 adet; son 30 günde 6 satış
  urun('Deneme Urun D', 50);
  const d = faturaliAlis('Deneme Urun D', { adet: 56, fiyat: 3, gunOnce: 35, partiNo: 'D1', skt: yerelGun(20), kalan: 50 });
  sat('Deneme Urun D', 3, 3, { parti: d.partiId, fiyat: 6 });
  sat('Deneme Urun D', 3, 9, { parti: d.partiId, fiyat: 6 });

  // E: parti maliyeti 10 TL, 7 TL'den satılmış (zarar); biri stoğa geri alınan iade
  urun('Deneme Urun E', 15);
  const e = faturaliAlis('Deneme Urun E', { adet: 20, fiyat: 10, gunOnce: 50, partiNo: 'E1', kalan: 15 });
  sat('Deneme Urun E', 2, 5, { parti: e.partiId, fiyat: 7 });
  const { sid, kid } = sat('Deneme Urun E', 4, 6, { parti: e.partiId, fiyat: 7 });
  const iid = Number(db.prepare(`INSERT INTO iadeler (satis_id, sube_id, toplam_tutar, odeme_tipi, stoga_alindi, tarih)
    VALUES (?, 1, 7, 'nakit', 1, datetime('now', '-4 days'))`).run(sid).lastInsertRowid);
  db.prepare(`INSERT INTO iade_kalemleri (iade_id, satis_kalem_id, ilac_id, ilac_adi, adet, tutar, alis_fiyati)
    VALUES (?, ?, ?, 'Deneme Urun E', 1, 7, 10)`).run(iid, kid, ID['Deneme Urun E']);
});
test.after(() => sunucu.kapat());

test('30 günde 15 satış ve 120 stokta yaklaşık 240 günlük stok; alınan stok satılan ürün maliyetine yazılmaz', async () => {
  const r = await eczaci.get('/api/raporlar/alis-stok-analizi?gun=90&limit=1000');
  assert.equal(r.status, 200);
  assert.equal(r.data.hiz_kaynagi, 'satis_ozeti');
  const a = bul(r.data.urunler, 'Deneme Urun A');
  assert.equal(a.hiz.son_30, 15);
  assert.equal(a.stok.kalan, 120);
  assert.equal(a.hiz.yeterlilik_gun, 240);
  const mesaj = a.oneriler.find((o) => o.tur === 'stok_suresi').mesaj;
  assert.equal(mesaj, 'Bu üründen son 30 günde 15 adet satıldı. Mevcut stok 120 adet. Mevcut satış hızına göre yaklaşık 240 günlük stok var.');
  // 135 adet alındı ama satılan ürün maliyeti yalnızca satılan 15 adetin parti maliyetidir
  assert.equal(a.alis.gelen_adet, 135);
  assert.equal(a.alis.ortalama_maliyet, 10);
  assert.equal(a.satis.satilan_adet, 15);
  assert.equal(a.satis.gelir, 300);
  assert.equal(a.satis.satilan_urun_maliyeti, 150);
  assert.notEqual(a.satis.satilan_urun_maliyeti, 1350);
  assert.equal(a.satis.brut_kar, 150);
  assert.equal(a.satis.brut_kar_marji, 50);
  assert.equal(a.satis.kesin, true);
  assert.deepEqual(a.satis.maliyet_kaynagi, { parti_adet: 15, satis_kaydi_adet: 0, bilinmeyen_adet: 0 });
  // Kalan 120 adet stokta, mal kabul maliyetiyle değerlenir
  assert.equal(a.stok.stok_maliyeti, 1200);
  assert.ok(a.etiketler.includes('fazla_stok'));
  assert.ok(a.etiketler.includes('cok_alinip_az_satilan'));
  assert.equal(a.siparis, null, 'yeterli stokta sipariş önerilmez');
  assert.deepEqual(a.belirsizlik, []);
});

test('yetersiz veride kesin kâr ve stok maliyeti üretilmez, eksik maliyet sıfır sayılmaz', async () => {
  const r = await eczaci.get('/api/raporlar/alis-stok-analizi?gun=90&limit=1000');
  const b = bul(r.data.urunler, 'Deneme Urun B');
  assert.equal(b.satis.kesin, false);
  assert.equal(b.satis.brut_kar, null);
  assert.equal(b.satis.satilan_urun_maliyeti, null);
  assert.equal(b.satis.brut_kar_marji, null);
  assert.equal(b.satis.gelir, 40);
  assert.equal(b.satis.maliyet_kaynagi.bilinmeyen_adet, 2);
  assert.equal(b.stok.stok_maliyeti, null);
  assert.equal(b.stok.maliyeti_bilinmeyen_adet, 8);
  const nedenler = b.belirsizlik.map((x) => x.neden).sort();
  assert.deepEqual(nedenler, ['donemde_alis_yok', 'parti_maliyeti_eksik', 'satis_maliyeti_eksik', 'yetersiz_satis_verisi']);
  assert.equal(b.siparis, null, 'az satışta sipariş miktarı önerilmez');
  // Belirsiz ürün kâr toplamına girmez, ayrıca sayılır
  assert.ok(r.data.ozet.belirsiz_karli_urun >= 1);
  assert.equal(r.data.ozet.gelir - r.data.ozet.kesin_gelir >= 40, true);

  // Saf hesaplar
  assert.equal(karlilikHesapla(null).neden, 'satis_yok');
  const k = karlilikHesapla({ adet: 3, ciro: 30, parti_adet: 1, parti_maliyet: 5, kayit_adet: 1, kayit_maliyet: 4, kampanyali_adet: 0,
    iade_adet: 0, iade_tutar: 0, iade_maliyet: 0, iade_bilinmeyen: 0, stoksuz_iade_adet: 0 });
  assert.equal(k.kesin, false);
  assert.equal(k.brut_kar, null);
  assert.equal(k.bilinen_maliyet, 9);
  const s = stokOzeti(10, [{ miktar: 6, maliyet: 2.5 }, { miktar: 4, maliyet: null }]);
  assert.deepEqual([s.stok_maliyeti, s.bilinen_stok_maliyeti, s.maliyeti_bilinmeyen_adet], [null, 15, 4]);
});

test('müşteri iadesi geliri ve maliyeti geri alır; zararına satış ve kaynak bağlantıları', async () => {
  const r = await eczaci.get(`/api/raporlar/alis-stok-analizi/urun/${ID['Deneme Urun E']}?gun=30`);
  assert.equal(r.status, 200);
  assert.equal(r.data.satis.satilan_adet, 6);
  assert.equal(r.data.satis.net_satilan_adet, 5);
  assert.equal(r.data.satis.gelir, 35);
  assert.equal(r.data.satis.satilan_urun_maliyeti, 50);
  assert.equal(r.data.satis.brut_kar, -15);
  assert.ok(r.data.etiketler.includes('zararina_satilan'));
  assert.ok(r.data.oneriler.some((o) => o.tur === 'zarar'));

  const a = await eczaci.get(`/api/raporlar/alis-stok-analizi/urun/${ID['Deneme Urun A']}`);
  assert.equal(a.status, 200);
  const satis = a.data.kaynaklar.satislar;
  assert.equal(satis.length, 3);
  assert.ok(satis.every((s) => s.maliyet_kaynagi === 'parti'));
  const kabul = satis[0].partiler[0].mal_kabuller[0];
  assert.equal(satis[0].partiler[0].parti_id, ID.partiA);
  assert.equal(satis[0].partiler[0].birim_maliyet, 10);
  assert.equal(kabul.fatura_id, ID.faturaA);
  assert.equal(kabul.fatura_kalem_id, ID.kalemA);
  assert.equal(kabul.api, `/api/faturalar/${ID.faturaA}`);
  assert.deepEqual(a.data.kaynaklar.alislar.map((x) => [x.kaynak, x.baglanti.fatura_id, x.baglanti.kalem_id]), [['fatura', ID.faturaA, ID.kalemA]]);
  assert.equal(a.data.kaynaklar.stok_partileri[0].maliyet_kaynagi, 'mal_kabul');
  assert.equal(a.data.tedarikci.vade_gun, 45);

  assert.equal((await eczaci.get('/api/raporlar/alis-stok-analizi/urun/999999')).status, 404);
});

test('SKT yaklaşırken stok satış hızının üzerindeyse uyarı verilir ve sipariş önerilmez', async () => {
  const r = await eczaci.get(`/api/raporlar/alis-stok-analizi/urun/${ID['Deneme Urun D']}`);
  const d = r.data;
  assert.equal(d.hiz.son_30, 6);
  // Günde 0,2 satışla 20 günde 4 adet satılır, 46 adet risk
  assert.equal(d.skt.riskli_adet, 46);
  assert.ok(d.etiketler.includes('skt_yaklasan'));
  assert.ok(d.etiketler.includes('skt_satilamaz'));
  assert.match(d.oneriler.find((o) => o.tur === 'skt').mesaj, /son kullanma tarihi yaklaşmasına rağmen stok miktarı satış hızının üzerinde/);
  assert.equal(d.siparis, null);
});

test('satın alma önerisi açık siparişi düşer ve kullanıcı onayı olmadan sipariş oluşturmaz', async () => {
  const once = siparisSayisi();
  const r = await eczaci.get('/api/siparisler/alis-onerileri?hedef_gun=30&temin_gun=7');
  assert.equal(r.status, 200);
  assert.equal(r.data.siparis_olusturuldu, false);
  assert.equal(r.data.onay_gerekli, true);
  assert.equal(siparisSayisi(), once, 'öneri okumak sipariş oluşturmaz');
  const grup = r.data.gruplar.find((g) => g.tedarikci_id === TED);
  const c = grup.kalemler.find((k) => k.ilac_id === ID['Deneme Urun C']);
  // 60 adet/30 gün = günde 2; (30 + 7) gün için 74 adet, stok 10 ve yolda 20 düşülür
  assert.equal(c.istenen_adet, 44);
  assert.equal(c.yolda, 20);
  assert.equal(c.tahmini_birim_fiyat, null, 'geçmiş maliyet güncel teklif gibi yazılmaz');
  assert.equal(grup.vade_gun, 45);
  const suzulen = await eczaci.get('/api/siparisler/alis-onerileri?hedef_gun=30&temin_gun=7&tedarikci_id=' + TED);
  assert.equal(suzulen.status, 200);
  assert.deepEqual(suzulen.data.gruplar, [grup]);
  assert.deepEqual(suzulen.data.bilgiler, []);
  const baska = await eczaci.get('/api/siparisler/alis-onerileri?tedarikci_id=999999');
  assert.equal(baska.status, 200);
  assert.deepEqual(baska.data.gruplar, []);
  assert.match(r.data.uyari, /onayınızla/);
  assert.ok(!r.data.gruplar.some((g) => g.kalemler.some((k) => k.ilac_id === ID['Deneme Urun D'])), 'SKT riskli ürün önerilmez');
  // Geçen ay 10 adet alınmış, yolda 20 var, satış artışı ölçülemiyor
  const bilgi = await eczaci.get(`/api/raporlar/alis-stok-analizi/urun/${ID['Deneme Urun C']}`);
  assert.ok(bilgi.data.oneriler.some((o) => o.tur === 'siparis_fazlasi' && /iki|2/.test(o.mesaj)));

  // Sipariş ancak kullanıcı seçili grubu onaylayınca (mevcut POST /oneri) oluşur
  const onay = await eczaci.post('/api/siparisler/oneri', { gruplar: [{ tedarikci_id: grup.tedarikci_id, kalemler: [{ ilac_id: c.ilac_id, istenen_adet: c.istenen_adet }] }] });
  assert.equal(onay.status, 201);
  assert.equal(siparisSayisi(), once + 1);
});

test('ham defter yolu özetle aynı sonucu verir; yetki ve parametre denetimi', async () => {
  const bugun = yerelGun();
  const golge = analizListesi(db, 1, { gun: '90', limit: '1000', bugun });
  const eski = process.env.ECZAM_SATIS_OZETI;
  process.env.ECZAM_SATIS_OZETI = '0';
  try {
    const ham = analizListesi(db, 1, { gun: '90', limit: '1000', bugun });
    assert.equal(ham.hiz_kaynagi, 'satis_defteri');
    const ozetle = (v) => v.urunler.map((u) => [u.ilac_id, u.hiz.son_7, u.hiz.son_30, u.hiz.son_90, u.hiz.son_satis]).sort((x, y) => x[0] - y[0]);
    assert.deepEqual(ozetle(ham), ozetle(golge));
    assert.equal(urunAnalizi(db, 1, ID['Deneme Urun A'], { bugun }).hiz.yeterlilik_gun, 240);
  } finally {
    if (eski === undefined) delete process.env.ECZAM_SATIS_OZETI;
    else process.env.ECZAM_SATIS_OZETI = eski;
  }
  // Başka şubenin satışı ve stoğu şube 1 analizine girmez
  assert.equal(bul(golge.urunler, 'Deneme Urun A').satis.satilan_adet, 15);

  assert.equal((await kasiyer.get('/api/raporlar/alis-stok-analizi')).status, 403);
  assert.equal((await kasiyer.get('/api/siparisler/alis-onerileri')).status, 403);
  assert.equal((await eczaci.get('/api/raporlar/alis-stok-analizi?gun=45')).status, 400);
  assert.equal((await eczaci.get('/api/raporlar/alis-stok-analizi?etiket=yok')).status, 400);
  assert.equal((await eczaci.get('/api/raporlar/alis-stok-analizi?gun=30&gun=90')).status, 400);
  const suz = await eczaci.get('/api/raporlar/alis-stok-analizi?etiket=zararina_satilan&gun=30');
  assert.equal(suz.status, 200);
  assert.deepEqual(suz.data.urunler.map((u) => u.ilac_id), [ID['Deneme Urun E']]);
});
