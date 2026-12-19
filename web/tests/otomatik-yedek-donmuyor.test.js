const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { diskFiksturuOlustur, ayriSunucuBaslat } = require('./hiz-fiksturu');

// Dosya veritabanında günlük otomatik yedek sürerken kasa isteği (/api/auth/me) beklemez.
// Eski yolda tablolar ana iş parçacığında okunur ve haftalık sınama yedeği geçici veritabanına yükler.
const BUTCE_MS = 500;

test('otomatik yedek sürerken /api/auth/me yoklaması 500 ms altında kalır', { timeout: 240000 }, async (t) => {
  const fikstur = await diskFiksturuOlustur({ urun: 8000, musteri: 3000, satis: 24000, satisKalemi: 72000, fatura: 1500, faturaKalemi: 15000 });
  let sunucu;
  t.after(async () => {
    await sunucu?.kapat();
    fikstur.temizle();
  });
  sunucu = await ayriSunucuBaslat({ dbYolu: fikstur.dbYolu });
  const istek = () => {
    const bas = performance.now();
    return fetch(sunucu.base + '/api/auth/me', { headers: { Cookie: sunucu.cerez } })
      .then((res) => ({ durum: res.status, ms: performance.now() - bas }), () => ({ durum: 0, ms: performance.now() - bas }));
  };

  assert.equal((await istek()).durum, 200);
  let bitti = false;
  const yedek = sunucu.yedekBaslat().finally(() => { bitti = true; });
  const olcumler = [];
  while (!bitti) {
    olcumler.push(await istek());
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  const sonuc = await yedek;
  assert.equal(sonuc.hata, undefined);
  assert.equal(sonuc.sonuc.alindi, true);
  const enUzun = Math.max(...olcumler.map((o) => o.ms));
  t.diagnostic(`${olcumler.length} yoklama, en uzun ${enUzun.toFixed(0)} ms, yedek ${fs.statSync(path.join(fikstur.dizin, 'yedekler', sonuc.sonuc.dosya)).size} bayt`);
  assert.ok(olcumler.length >= 3, 'yedek sürerken yeterince yoklama yapılamadı');
  assert.ok(enUzun < BUTCE_MS, `en uzun yanıt ${enUzun.toFixed(0)} ms`);
  assert.ok(olcumler.every((o) => o.durum === 200));
});
