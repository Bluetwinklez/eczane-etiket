// Faturadaki tüm sayılar tabloya: mal/hizmet toplamı, vade günü, KDV dilimleri, PSF ve tutarlılık işaretleri (sentetik veri).
const test = require('node:test');
const assert = require('node:assert/strict');

const { normalize, kontrolEt, tutarsizAlanlar, duzeltmeHatasi, SEMA } = require('../server/faturaOku');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');

test('yapay zeka şeması yeni alanları içerir ve birleşik tür sınırını aşmaz', () => {
  for (const a of ['mal_hizmet_toplam', 'vade_gunu', 'kdv_dilimleri']) assert.ok(SEMA.properties[a] && SEMA.required.includes(a), a);
  assert.ok(SEMA.properties.kalemler.items.properties.psf);
  assert.ok((JSON.stringify(SEMA).match(/"anyOf"/g) || []).length <= 16);
});

test('normalize yeni başlık ve satır alanlarını okur, vade gününü tarihlerden bulur', () => {
  const v = normalize({
    tarih: '2027-02-18', vade_tarihi: '2027-03-20', mal_hizmet_toplam: '1.000,00',
    kdv_dilimleri: [{ oran: 10, matrah: 800, kdv: 80 }, { oran: 20, matrah: '100,00', kdv: 20 }, { oran: 'x' }],
    kalemler: [{ urun_adi: 'TEST', miktar: 2, psf: '55,5', birim_fiyat: 40, tutar: 80, kdv_orani: 10, kdv_tutari: 8 }]
  });
  assert.equal(v.baslik.mal_hizmet_toplam, 1000);
  assert.equal(v.baslik.vade_gunu, 30);
  assert.deepEqual(v.baslik.kdv_dilimleri, [{ oran: 10, matrah: 800, kdv: 80 }, { oran: 20, matrah: 100, kdv: 20 }]);
  assert.equal(v.kalemler[0].psf, 55.5);
  const g = normalize({ tarih: '2027-02-18', vade_gunu: 45, kalemler: [] });
  assert.equal(g.baslik.vade_tarihi, '2027-04-04');
});

test('tutarlılık: tutmayan alanlar işaretlenir, tutanlar temiz kalır', () => {
  const temiz = { baslik: { mal_hizmet_toplam: 1000, iskonto: 100, kdv_haric: 900, kdv: 90, toplam: 990, kdv_dilimleri: [{ oran: 10, matrah: 900, kdv: 90 }] }, kalemler: [] };
  assert.deepEqual(tutarsizAlanlar(temiz), []);
  const bozuk = { baslik: { ...temiz.baslik, kdv: 95, toplam: 1100, mal_hizmet_toplam: 2000 }, kalemler: [] };
  const alanlar = tutarsizAlanlar(bozuk).map((t) => t.alan);
  assert.ok(alanlar.includes('kdv_haric') && alanlar.includes('kdv_dilimleri') && alanlar.includes('toplam'), alanlar.join());
  assert.ok(kontrolEt({ baslik: bozuk.baslik, kalemler: [{ urun_adi: 'A', tutar: 900, kdv_tutari: 90 }] }).some((u) => /tutmuyor/.test(u)));
  const vade = tutarsizAlanlar({ baslik: { tarih: '2027-02-18', vade_tarihi: '2027-03-20', vade_gunu: 60 }, kalemler: [] });
  assert.equal(vade[0].alan, 'vade_gunu');
});

test('girdi denetimi bozuk vade günü ve KDV dilimini reddeder', () => {
  assert.match(duzeltmeHatasi({ vade_gunu: 'abc' }), /Vade günü/);
  assert.match(duzeltmeHatasi({ vade_gunu: 12.5 }), /Vade günü/);
  assert.match(duzeltmeHatasi({ kdv_dilimleri: [{ oran: 'x', matrah: 1 }] }), /KDV dilimi/);
  assert.equal(duzeltmeHatasi({ vade_gunu: 30, kdv_dilimleri: [{ oran: 10, matrah: 5, kdv: 0.5 }] }), null);
});

test('yerel OCR: mal/hizmet toplamı, vade günü, KDV dilimleri ve etiketli PSF okunur', () => {
  const metin = [
    'ORNEK ECZA DEPOSU A.S.',
    'Fatura No : 202700001234',
    'Fatura Tarihi : 18.02.2027',
    'Vade Günü : 30',
    'PAROL 500MG TB 8699999999994 PSF: 55,50 2 ADET 40,00 %10 8,00 80,00',
    'Mal Hizmet Toplam Tutarı 1.000,00',
    '%10 KDV MATRAH 800,00 KDV 80,00',
    '%20 KDV MATRAH 100,00 KDV 20,00',
    'Genel Toplam 1.000,00'
  ].join('\n');
  const s = metindenFaturaCoz(metin);
  assert.equal(s.baslik.mal_hizmet_toplam, 1000);
  assert.equal(s.baslik.vade_gunu, 30);
  assert.equal(s.baslik.vade_tarihi, '2027-03-20');
  assert.deepEqual(s.baslik.kdv_dilimleri, [{ oran: 10, matrah: 800, kdv: 80 }, { oran: 20, matrah: 100, kdv: 20 }]);
  assert.equal(s.kalemler[0]?.psf, 55.5);
});
