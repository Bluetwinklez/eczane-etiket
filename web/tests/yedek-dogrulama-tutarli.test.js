const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-yedek-tutarli-'));
process.env.ECZANEM_YEDEK_DIZINI = dizin;
const { sunucuBaslat } = require('./helpers');
const { db } = require('../server/db');
const { aktarimOncesiYedekAl, yedekTestiSonucu, yedekDosyaYolu } = require('../server/yedek');

function faturaEkle(no, tarih) {
  const sube = db.prepare('SELECT id FROM subeler ORDER BY id LIMIT 1').get().id;
  db.prepare(`INSERT INTO faturalar (sube_id, kaynak, fatura_no, tarih, tedarikci_ad, durum, belge_tipi, para_birimi, kdv_haric, kdv, toplam)
    VALUES (?, 'elle', ?, ?, 'Deneme Depo', 'onaylandi', 'alis', 'TRY', 100, 8, 108)`).run(sube, no, tarih);
  return sube;
}

test('canlı sunucuda kuyruk satırları işlenip silinse de yedek doğrulaması geçer', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  faturaEkle('F-1', '2026-03-05');
  faturaEkle('F-2', '2026-04-05');
  // Arka plan işçisi kuyruğu boşaltır; faturalar yedekte kalır, tetikleyici geri yüklemede satırı yeniden yazar.
  db.exec('DELETE FROM alis_rapor_kuyrugu');
  const alinan = await aktarimOncesiYedekAl();
  // Yedek ile doğrulama arasında kuyruğa yeni iş düşer.
  faturaEkle('F-3', '2026-05-05');
  const sonuc = yedekTestiSonucu(alinan.dosya);
  assert.equal(sonuc.basarili, true, sonuc.hata);
});

test('kesilmiş yedek doğrulamadan geçmez', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const alinan = await aktarimOncesiYedekAl();
  const yol = yedekDosyaYolu(alinan.dosya);
  const metin = fs.readFileSync(yol, 'utf8');
  fs.writeFileSync(yol, metin.slice(0, Math.floor(metin.length / 2)));
  assert.equal(yedekTestiSonucu(alinan.dosya).basarili, false);
});

test('yedekteki satır sayısı bozulursa doğrulama geçmez', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const alinan = await aktarimOncesiYedekAl();
  const yol = yedekDosyaYolu(alinan.dosya);
  const veri = JSON.parse(fs.readFileSync(yol, 'utf8'));
  veri.tablolar.ilaclar = veri.tablolar.ilaclar.concat(veri.tablolar.ilaclar.slice(0, 1));
  fs.writeFileSync(yol, JSON.stringify(veri));
  assert.equal(yedekTestiSonucu(alinan.dosya).basarili, false);
});
