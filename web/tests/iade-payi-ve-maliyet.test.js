// İade tutarı satırlara ve ödeme türlerine kuruşu kuruşuna bölünür; maliyeti bilinmeyen satışın kârı yazılmaz, sayısı yazılır.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { iadeOdemePaylari } = require('../server/satirPaylari');

let s, admin, urunSayisi = 0;
const bugun = yerelGun();
const q = `baslangic=${bugun}&bitis=${bugun}`;
const y2 = (n) => Math.round(n * 100) / 100;
const topla = (liste, alan) => y2(liste.reduce((t, r) => t + r[alan], 0));
const tamam = (r, kod = 200) => (assert.equal(r.status, kod, JSON.stringify(r.data)), r.data);
const al = async (url) => tamam(await admin.get(url));
const urun = async (ad, satis_fiyati, alis_fiyati) => {
  const { id } = tamam(await admin.post('/api/ilaclar', { ad, satis_fiyati, alis_fiyati }), 201);
  tamam(await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 10, parti_no: `P${++urunSayisi}`, skt: '2032-01-01' }));
  return id;
};
const sat = async (govde) => tamam(await admin.post('/api/satislar', govde), 201);
const birKutuIade = async (satis) =>
  tamam(await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet: 1 }] }), 201);
// Ekranların kendi hesabı (dosyadaki işlev): kaydetmeden önce gösterilen pay, kaydedilen payla aynı olmalı
const ekranPayi = (dosya) => {
  const metin = fs.readFileSync(path.join(__dirname, '..', 'public', dosya), 'utf8').replace(/\r\n/g, '\n');
  const islev = (ad) => new RegExp(`\\n  function ${ad}\\([\\s\\S]*?\\n  }\\n`).exec(metin)[0];
  return new Function(`${islev('cekPayi')}${islev('karmaPayi')} return karmaPayi;`)();
};

before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
});
after(() => s.kapat());

// Elle hesap: X (alış 60, satış 100) 1 kutu → kâr 40. Y (alış fiyatı girilmemiş, satış 50) 2 kutu → 100,00 ciro, kârı bilinmez.
// Ciro 200,00 · bilinen maliyet 60 · kâr 40 · maliyeti eksik 1 satış · marj yalnız bilinen cirodan: 40 / 100 = %40
test('maliyeti eksik satış hiçbir kâr rakamına tam kâr olarak girmez', async () => {
  const x = await urun('Maliyetli Deneme', 100, 60);
  const y = await urun('Maliyetsiz Deneme', 50, 0);
  await sat({ kalemler: [{ ilac_id: x, adet: 1 }], odeme_tipi: 'nakit' });
  await sat({ kalemler: [{ ilac_id: y, adet: 2 }], odeme_tipi: 'nakit' });

  const [gun] = await al(`/api/raporlar/kar-zarar?${q}`);
  assert.deepEqual([gun.toplam_satis, gun.ciro, gun.toplam_maliyet, gun.kar, gun.net_kar, gun.maliyeti_eksik], [200, 200, 60, 40, 40, 1]);
  const urunler = await al(`/api/raporlar/urun-kar?${q}`);
  const bul = (id) => urunler.find((r) => r.ilac_id === id);
  assert.deepEqual([bul(x).kar, bul(x).marj, bul(x).maliyeti_eksik], [40, 40, 0]);
  assert.deepEqual([bul(y).ciro, bul(y).maliyet, bul(y).kar, bul(y).marj, bul(y).maliyeti_eksik, bul(y).durum], [100, null, null, null, 1, 'Maliyeti eksik']);
  for (const [ad, alan] of [['depo-kar', 'kar'], ['urun-tipi', 'brut_kar'], ['personel-performans', 'brut_kar']]) {
    const [r] = await al(`/api/raporlar/${ad}?${q}`);
    assert.deepEqual([r[alan], r.maliyeti_eksik], [40, 1], ad);
  }
  const abc = (await al(`/api/raporlar/abc?${q}`)).find((r) => r.ilac_id === y);
  assert.deepEqual([abc.ciro, abc.brut_kar, abc.maliyeti_eksik], [100, null, 1]);

  const m = await al(`/api/muhasebe/ozet?${q}`);
  assert.deepEqual([m.net_hasilat, m.maliyet, m.brut_kar, m.net_kar, m.brut_marj, m.maliyetsiz_ciro, m.maliyeti_eksik], [200, 60, 40, 40, 40, 100, 1]);
  const [mg] = await al(`/api/muhasebe/gunluk?${q}`);
  assert.deepEqual([mg.brut_kar, mg.net_kar, mg.maliyeti_eksik], [40, 40, 1]);

  const g = await al('/api/gun-sonu/onizleme');
  assert.deepEqual([g.ozet.net_hasilat, g.ozet.brut_kar, g.ozet.maliyeti_eksik], [200, 40, 1]);
  assert.match(g.metin, /Maliyeti eksik 1 satış kâra katılmadı/);
  const o = (await al('/api/oneriler')).gun_sonu;
  assert.deepEqual([o.ciro, o.kar, o.maliyeti_eksik], [200, 40, 1]);
  const { satisOzeti } = require('../server/asistan');
  const a = satisOzeti(1, 1, 0, { karGoster: true, tumSatislar: true });
  assert.deepEqual([a.ciro, a.tahmini_kar, a.maliyeti_eksik], [200, 40, 1]);
  const stok = await al('/api/stok-analizi?gun=30');
  assert.deepEqual([stok.ozet.ciro, stok.ozet.kar, stok.ozet.maliyeti_eksik], [200, 40, 1]);
  assert.deepEqual([x, y].map((id) => stok.urunler.find((r) => r.id === id)).map((r) => [r.ciro, r.kar]), [[100, 40], [100, null]]);
  assert.deepEqual([stok.kategoriler[0].kar, stok.kategoriler[0].maliyeti_eksik], [40, 1]);
});

test('stok değerinde maliyeti eksik ürün sayılır', async () => {
  const once = topla(await al('/api/raporlar/stok-degeri'), 'maliyeti_eksik');
  await urun('Maliyetsiz Raf', 20, 0);
  assert.equal(topla(await al('/api/raporlar/stok-degeri'), 'maliyeti_eksik'), once + 1);
});

test('dosyalarda bilinmeyen kâr boş yazılır, 0,00 ya da tam kâr yazılmaz', async () => {
  const r = await fetch(`${s.base}/api/raporlar/urun-kar?${q}&format=csv`, { headers: { cookie: admin.cerez() } });
  const satirlar = (await r.text()).split('\n').map((x) => x.split(';'));
  const kar = satirlar[0].findIndex((b) => b.startsWith('Kâr'));
  const y = satirlar.find((x) => x.includes('Maliyetsiz Deneme'));
  assert.ok(kar > 0, satirlar[0].join(';'));
  assert.equal(y[kar], '');
  assert.ok(y.includes('Maliyeti eksik'));
});

// 300,00 satış = 100,00 nakit + 200,00 kart; üç kutu tek tek iade edilir. Nakit payı her adımda birikimli yuvarlanır:
// 100/3 = 33,33 | 200/3 = 66,67 - 33,33 = 33,34 | 100,00 - 66,67 = 33,33. Kart, iadenin kalanıdır.
test('bölünmüş ödemenin iadesi nakde ve karta kuruşu kuruşuna dağılır', async () => {
  const kasaOnce = await al('/api/kasa-kapanislari/ozet');
  const satis = await sat({
    kalemler: [{ ilac_id: await urun('Karma Deneme', 100, 60), adet: 3 }], odeme_tipi: 'karma',
    odemeler: [{ odeme_tipi: 'nakit', tutar: 100 }, { odeme_tipi: 'kredi_karti', tutar: 200 }]
  });
  const paylar = [];
  for (const [nakit, kart] of [[33.33, 66.67], [33.34, 66.66], [33.33, 66.67]]) {
    const onizleme = await al(`/api/iadeler/satis/${satis.id}`);
    for (const dosya of ['js/views/iadeler.js', 'mobil/mobil-islemler.js']) assert.deepEqual(ekranPayi(dosya)(onizleme, 100), { nakit, kart }, dosya);
    const iade = await birKutuIade(satis);
    assert.deepEqual([iade.toplam_tutar, iade.nakit_pay, iade.kart_pay], [100, nakit, kart]);
    const fis = await al(`/api/iadeler/fis/${iade.id}`);
    assert.deepEqual([fis.nakit_pay, fis.kart_pay, fis.musteriye_odenen], [nakit, kart, 100]);
    paylar.push(iade);
  }
  assert.deepEqual([topla(paylar, 'nakit_pay'), topla(paylar, 'kart_pay')], [100, 200]);
  const kasa = await al('/api/kasa-kapanislari/ozet');
  assert.deepEqual([kasa.nakit, kasa.kart, kasa.toplam].map(y2), [kasaOnce.nakit, kasaOnce.kart, kasaOnce.toplam].map(y2), 'satış ve tam iadesi kasada iz bırakmaz');
});

// 3 x 10,12 = 30,36; %5 indirim 1,518 → 1,52; ödenen 28,84. 28,84 / 3 = 9,61 | 19,23 - 9,61 = 9,62 | 28,84 - 19,23 = 9,61
test('üçe tam bölünmeyen satış kutu kutu iade edilince toplam ödenene eşittir', async () => {
  const satis = await sat({ kalemler: [{ ilac_id: await urun('Üçe Bölünmez', 10.12, 4), adet: 3 }], odeme_tipi: 'nakit', indirim_yuzdesi: 5 });
  assert.equal(satis.toplam_tutar, 28.84);
  const tutarlar = [];
  for (let i = 0; i < 3; i++) {
    const iade = await birKutuIade(satis);
    assert.deepEqual([iade.nakit_pay, iade.kart_pay], [iade.toplam_tutar, 0]);
    tutarlar.push(iade.toplam_tutar);
  }
  assert.deepEqual(tutarlar, [9.61, 9.62, 9.61]);
  assert.equal(y2(tutarlar[0] + tutarlar[1] + tutarlar[2]), 28.84);
});

test('ödeme payı her tutarda iadeye eşittir ve parçalar satışın nakdini aşmaz', () => {
  for (let nakit = 1; nakit <= 997; nakit += 83) {
    let onceki = 0, n = 0, k = 0;
    for (const kurus of [1, 7, 333, 334, 322]) {
      const p = iadeOdemePaylari({ nakit: nakit / 100, toplam: 9.97 }, onceki / 100, kurus / 100);
      assert.equal(Math.round(p.nakit * 100) + Math.round(p.kart * 100), kurus);
      assert.ok(p.nakit >= 0 && p.kart >= 0);
      onceki += kurus; n += Math.round(p.nakit * 100); k += Math.round(p.kart * 100);
    }
    assert.deepEqual([n, k], [nakit, 997 - nakit]);
  }
});

// Veresiye satış 200,00; 150,00 nakit tahsil edildi, borç 50,00. 100,00 iade: 50,00 borçtan düşer, 50,00 nakit verilir.
test('kasa veresiyeyi satış, tahsilat, borçtan düşülen ve nakit iade diye ayırır', async () => {
  const once = await al('/api/kasa-kapanislari/ozet');
  const m = tamam(await admin.post('/api/musteriler', { ad_soyad: 'Kasa Deneme Müşterisi', telefon: '05550000001' }), 201);
  const satis = await sat({ kalemler: [{ ilac_id: await urun('Veresiye Deneme', 100, 60), adet: 2 }], odeme_tipi: 'veresiye', musteri_id: m.id });
  tamam(await admin.post(`/api/veresiye/${m.id}/tahsilat`, { tutar: 150, odeme_tipi: 'nakit' }), 201);
  const iade = await birKutuIade(satis);
  assert.deepEqual([iade.nakit_iade, iade.nakit_pay, iade.kart_pay], [50, 50, 0]);
  const k = await al('/api/kasa-kapanislari/ozet');
  const fark = (alan) => y2(k[alan] - once[alan]);
  assert.deepEqual(['veresiye_satis', 'tahsilat', 'veresiye_borctan', 'veresiye_nakit_iade', 'nakit', 'toplam'].map(fark), [200, 150, 50, 50, 100, 100]);
  assert.equal(y2(k.veresiye_satis - k.veresiye_borctan), k.veresiye, 'kapanışa yazılan veresiye tutarı değişmez');
});

// Üç ürün 10,01 (maliyet 6), %20 sepet indirimi: fiş 30,03 → 24,02. Satır payları 8,01 | 8,00 | 8,01; 10 fiş: 80,10 | 80,00 | 80,10
test('kuruşu bölünmeyen indirimli fişler tamamen iade edilince her ürün tam 0,00 kalır', async () => {
  const idler = [];
  for (const n of [1, 2, 3]) idler.push(await urun(`Kuruş Deneme ${n}`, 10.01, 6));
  const satislar = [];
  for (let i = 0; i < 10; i++) satislar.push(await sat({ kalemler: idler.map((ilac_id) => ({ ilac_id, adet: 1 })), odeme_tipi: 'nakit', indirim_yuzdesi: 20 }));
  assert.equal(topla(satislar, 'toplam_tutar'), 240.2);
  const oku = async (ad, alan) => {
    const liste = await al(`/api/raporlar/${ad}?${q}`);
    return idler.map((id) => { const r = liste.find((x) => x.ilac_id === id); return [r.ciro, r[alan]]; });
  };
  assert.deepEqual(await oku('urun-kar', 'kar'), [[80.1, 20.1], [80, 20], [80.1, 20.1]]);
  const ozetSatiri = () => idler.map((id) => y2(db.prepare('SELECT SUM(ciro) AS c FROM satis_ozet_urun WHERE ilac_id = ?').get(id).c));
  assert.deepEqual(ozetSatiri(), [80.1, 80, 80.1], 'özet tablosu da aynı payı tutar');
  for (const s of satislar) {
    const iade = tamam(await admin.post('/api/iadeler', { satis_id: s.id, kalemler: s.kalemler.map((k) => ({ satis_kalem_id: k.id, adet: 1 })) }), 201);
    assert.deepEqual(iade.kalemler.map((k) => k.tutar), [8.01, 8, 8.01]);
  }
  for (const [ad, alan] of [['urun-kar', 'kar'], ['abc', 'brut_kar']]) {
    for (const [ciro, kar] of await oku(ad, alan)) assert.ok(Object.is(ciro, 0) && Object.is(kar, 0), `${ad}: ${ciro} / ${kar}`);
  }
  // Silinen kalem sonrakilerin payını değiştirir: özet ham defterle aynı kalır
  db.exec('BEGIN; PRAGMA defer_foreign_keys = ON');
  db.prepare('DELETE FROM satis_kalemleri WHERE id = ?').run(satislar[0].kalemler[0].id);
  db.prepare('UPDATE satis_kalemleri SET ara_toplam = 9 WHERE id = ?').run(satislar[1].kalemler[0].id);
  assert.equal(require('../server/satisOzeti').denetle(db).fark_sayisi, 0);
  const ham = idler.map((id) => y2(db.prepare(`SELECT SUM(${require('../server/netCiro').netCiro()}) AS c FROM satis_kalemleri sk JOIN satislar sa ON sa.id = sk.satis_id WHERE sk.ilac_id = ?`).get(id).c));
  assert.deepEqual(ozetSatiri(), ham);
  db.exec('ROLLBACK');
});
