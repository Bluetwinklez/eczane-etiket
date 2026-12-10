// Bildirim merkezi: okunamayan, onay bekleyen ve 2 gunden uzun sure onayli ama stoga alinmamis alis faturalari
// yonetici ve eczaciya gosterilir (Alis Faturalari sayfasina gider); kasiyere gosterilmez, iade faturasi sayilmaz.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('bildirim merkezi: alis faturasi uyarilari', async () => {
  const s = await sunucuBaslat();
  try {
    const ekle = (durum, ek = {}) => db.prepare(
      `INSERT INTO faturalar (sube_id, kaynak, durum, belge_tipi, guncelleme) VALUES (1, 'elle', ?, ?, COALESCE(?, datetime('now')))`
    ).run(durum, ek.tip || 'alis', ek.guncelleme || null);
    ekle('hata');
    ekle('okundu');
    ekle('kontrol');
    ekle('onaylandi', { guncelleme: "2026-01-01 10:00:00" });
    ekle('onaylandi'); // bugun onaylandi: henuz uyari yok
    ekle('onaylandi', { tip: 'iade', guncelleme: '2026-01-01 10:00:00' }); // iade stoga alinmaz, sayilmaz

    const ogeler = async (rol) => (await (await girisliIstemci(s.base, rol)).get('/api/bildirim-merkezi')).data.ogeler;
    for (const rol of ['admin', 'eczaci']) {
      const liste = await ogeler(rol);
      const bul = (kod) => liste.find((o) => o.kod === kod);
      assert.equal(bul('fatura_okunamadi')?.sayi, 1, rol);
      assert.equal(bul('fatura_okunamadi').seviye, 'danger');
      assert.equal(bul('fatura_onay_bekliyor')?.sayi, 2, rol);
      assert.equal(bul('fatura_stoga_alinmadi')?.sayi, 1, rol);
      for (const k of ['fatura_okunamadi', 'fatura_onay_bekliyor', 'fatura_stoga_alinmadi']) assert.equal(bul(k).link, '#faturalar');
    }
    const kasiyer = await ogeler('kasiyer');
    assert.equal(kasiyer.some((o) => o.kod.startsWith('fatura_')), false, 'kasiyer fatura uyarisi gormez');
  } finally {
    await s.kapat();
  }
});

test('bildirim merkezi: fatura uyarilarinin telefon cevirisi var', () => {
  const fs = require('node:fs');
  const dil = fs.readFileSync(require('node:path').join(__dirname, '..', 'public', 'mobil', 'mobil-dil.js'), 'utf8');
  for (const metin of ['Okunamayan alış faturası', 'Onay bekleyen alış faturası', 'Stoğa alınmamış fatura',
    'Fotoğraf ya da dosya okunamadı; yeniden okutun ya da elle girin', 'Okunan ya da girilen, henüz kontrol edilip onaylanmamış faturalar',
    '2 günden uzun süredir onaylı ama stoğa alınmamış alış faturaları']) assert.ok(dil.includes(`'${metin}':`), metin);
});
