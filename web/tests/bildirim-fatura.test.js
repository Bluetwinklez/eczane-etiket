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
      // Bildirim, o durumdaki faturalari tarih sinirsiz listeleyen adrese gider
      assert.equal(bul('fatura_okunamadi').link, '#faturalar?durum=hata');
      assert.equal(bul('fatura_onay_bekliyor').link, '#faturalar?durum=onay_bekleyen');
      assert.equal(bul('fatura_stoga_alinmadi').link, '#faturalar?durum=onaylandi');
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

test('fatura listesi: onay_bekleyen suzgeci yalnizca stoga alinmamis okundu/kontrol/bekliyor faturalari verir', async () => {
  const s = await sunucuBaslat();
  try {
    db.prepare('DELETE FROM faturalar').run();
    const ekle = (durum, no) => db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih) VALUES (1, 'elle', ?, ?, '2025-01-15')").run(durum, no);
    ekle('okundu', 'A1');
    ekle('kontrol', 'A2');
    ekle('bekliyor', 'A3');
    ekle('hata', 'H1');
    ekle('onaylandi', 'O1');
    const admin = await girisliIstemci(s.base, 'admin');
    const liste = (await admin.get('/api/faturalar?durum=onay_bekleyen&sirala=tarih&yon=artan')).data;
    assert.deepEqual(liste.map((f) => f.fatura_no).sort(), ['A1', 'A2', 'A3']);
    assert.equal((await admin.get('/api/faturalar/ozet?durum=onay_bekleyen')).data.adet, 3);
  } finally {
    await s.kapat();
  }
});

test('fatura listesi: ?limit= ile kisa liste; iade ve hafizadan baglanan kalem sayisi doner', async () => {
  const s = await sunucuBaslat();
  try {
    db.prepare('DELETE FROM faturalar').run();
    for (let i = 0; i < 15; i++) db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih) VALUES (1, 'elle', 'okundu', ?, '2025-02-01')").run('L' + i);
    const iade = Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, belge_tipi) VALUES (1, 'xml', 'okundu', 'IADE-1', '2025-03-01', 'iade')").run().lastInsertRowid);
    const kalem = db.prepare('INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, ilac_kaynak) VALUES (?, ?, ?, 1, ?)');
    kalem.run(iade, 1, 'A', 'hafiza');
    kalem.run(iade, 2, 'B', 'hafiza');
    kalem.run(iade, 3, 'C', 'barkod');
    const admin = await girisliIstemci(s.base, 'admin');
    const kisa = (await admin.get('/api/faturalar?limit=10')).data;
    assert.equal(kisa.length, 10);
    assert.equal(kisa[0].fatura_no, 'IADE-1');
    assert.equal(kisa[0].belge_tipi, 'iade');
    assert.equal(kisa[0].hafiza_kalem, 2);
    for (const kotu of ['0', '-3', 'abc', '9999', '1.5']) assert.equal((await admin.get('/api/faturalar?limit=' + kotu)).data.length, 16, kotu);
  } finally {
    await s.kapat();
  }
});
