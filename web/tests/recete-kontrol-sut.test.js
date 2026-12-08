// Recete Kontrol + yuklu resmi SUT listeleri: EK-4/F kurali "Incele" nedeni olur, EK-4/D muafiyeti bilgi olarak yazilir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let sunucu;
let eczaci;

test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  const g = Number(db.prepare("INSERT INTO sgk_ek4d_gruplar (kod, ana, baslik, araliklar) VALUES ('4.5', 'Kalp ve damar', 'Arteriyel hipertansiyon', ?)")
    .run(JSON.stringify([{ bas: 'I10', son: 'I13' }])).lastInsertRowid);
  db.prepare("INSERT INTO sgk_ek4d_icd (grup_id, icd, ad) VALUES (?, 'I10', 'Esansiyel hipertansiyon')").run(g);
  db.prepare("INSERT INTO sgk_ek4d_ilaclar (grup_id, no, ad, endikasyon) VALUES (?, '4.5.1', 'Metoprolol', 0)").run(g);
  db.prepare("INSERT INTO sgk_kurallar (liste, grup, no, baslik, metin) VALUES ('EK-4F', NULL, '12', 'Metoprolol ve diğer beta blokerler', 'Kalp yetmezliğinde kardiyoloji uzmanı raporu ile verilir.')").run();
});
test.after(() => sunucu.kapat());

const yap = (tanilar, kalem = { ad: 'BELOC ZOK 50 MG', etken_madde: 'metoprolol süksinat' }) =>
  eczaci.post('/api/recete-kontrol', { tanilar, kalemler: [kalem] });

test('EK-4/F kurali Incele nedeni olur; EK-4/D tani grubuna giriyorsa muafiyet yazilir', async () => {
  const r = await yap('I10');
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const k = r.data.kalemler[0];
  assert.equal(k.sonuc, 'incele');
  assert.equal(r.data.sonuc, 'incele');
  const f = k.nedenler.find((n) => n.kural_ad === 'SUT EK-4/F');
  assert.match(f.metin, /EK-4\/F 12 Metoprolol ve diğer beta blokerler: Kalp yetmezliğinde kardiyoloji/);
  const d = k.nedenler.find((n) => n.kural_ad === 'SUT EK-4/D');
  assert.equal(d.seviye, 'bilgi');
  assert.match(d.metin, /tanı I10 bu muafiyet grubunda/);
  assert.ok(!k.nedenler.some((n) => n.seviye === 'hata_yok'), '"kural yok" aciklamasi kalmaz');
  assert.deepEqual(k.sut.ek4d.map((x) => x.kod), ['4.5']);
});

test('tani gruba girmiyorsa katilim payi alinir notu; bilgi sonucu degistirmez', async () => {
  const r = await yap('J45');
  const d = r.data.kalemler[0].nedenler.find((n) => n.kural_ad === 'SUT EK-4/D');
  assert.match(d.metin, /gruba girmiyor \(katılım payı alınır\)/);
  // Rapor tanisi da sayilir
  const r2 = await eczaci.post('/api/recete-kontrol', { tanilar: 'J45', rapor: { var: true, tanilar: 'I11' }, kalemler: [{ ad: 'BELOC', etken_madde: 'metoprolol' }] });
  assert.match(r2.data.kalemler[0].nedenler.find((n) => n.kural_ad === 'SUT EK-4/D').metin, /tanı I11/);
});

test('eslesmeyen ilac etkilenmez; kontrol kapatilinca SUT nedenleri eklenmez', async () => {
  const r = await yap('I10', { ad: 'PAROL', etken_madde: 'parasetamol', gunluk_doz: 1000 });
  assert.equal(r.data.kalemler[0].sonuc, 'hata_yok');
  assert.ok(!r.data.kalemler[0].nedenler.some((n) => /SUT EK/.test(n.kural_ad || '')));

  assert.equal((await eczaci.put('/api/recete-kontrol/ayar', { sut_listeleri: false })).status, 200);
  const kapali = await yap('I10');
  assert.equal(kapali.data.kalemler[0].sonuc, 'hata_yok');
  assert.ok(!kapali.data.kalemler[0].nedenler.some((n) => /SUT EK/.test(n.kural_ad || '')));
  const ayar = (await eczaci.get('/api/recete-kontrol/kurallar')).data;
  assert.ok(ayar.ek_kontroller.sut_listeleri.kapatilinca);
  await eczaci.put('/api/recete-kontrol/ayar', { sut_listeleri: true });

  // Yeniden kontrol: kural listesi sonradan yuklenmis gibi guncel listeyle calisir
  const id = kapali.data.id;
  const yeni = await eczaci.post(`/api/recete-kontrol/${id}/yeniden`);
  assert.equal(yeni.data.sonuc, 'incele');
});
