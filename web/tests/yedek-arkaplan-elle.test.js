const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { diskFiksturuOlustur, ayriSunucuBaslat } = require('./hiz-fiksturu');

// "Şimdi yedek al" (POST /api/yedekleme/otomatik/simdi) büyük veritabanında kasa isteklerini dondurmamalı,
// aynı anda iki yedek çalışmamalı ve alınan yedek aynı veriye geri yüklenebilmeli.
const BUTCE_MS = 1500;

test('elle yedek sürerken hafif istek hızlı yanıtlanır, çift tık tek yedek alır, yedek aynı veriyi geri verir', { timeout: 240000 }, async (t) => {
  const fikstur = await diskFiksturuOlustur({ urun: 8000, musteri: 3000, satis: 24000, satisKalemi: 72000, fatura: 1500, faturaKalemi: 15000 });
  let sunucu;
  t.after(async () => {
    await sunucu?.kapat();
    fikstur.temizle();
  });
  sunucu = await ayriSunucuBaslat({ dbYolu: fikstur.dbYolu });
  const basliklar = { 'Content-Type': 'application/json', Cookie: sunucu.cerez };
  const hafif = () => {
    const bas = performance.now();
    return fetch(sunucu.base + '/api/auth/me', { headers: { Cookie: sunucu.cerez } })
      .then((res) => ({ durum: res.status, ms: performance.now() - bas }), () => ({ durum: 0, ms: performance.now() - bas }));
  };
  const simdi = () => fetch(sunucu.base + '/api/yedekleme/otomatik/simdi', { method: 'POST', headers: basliklar, body: '{}' })
    .then(async (res) => ({ durum: res.status, govde: await res.json() }));

  assert.equal((await hafif()).durum, 200);
  let bitti = false;
  // Çift tık: iki istek birlikte gider
  const yedekler = Promise.all([simdi(), simdi()]).finally(() => { bitti = true; });
  const olcumler = [];
  while (!bitti) {
    olcumler.push(await hafif());
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const [a, b] = await yedekler;
  const durumlar = [a.durum, b.durum].sort();
  assert.deepEqual(durumlar, [201, 409], `çift tık: ${JSON.stringify(durumlar)}`);
  const basarili = a.durum === 201 ? a.govde : b.govde;
  assert.equal(basarili.alindi, true);
  const enUzun = Math.max(...olcumler.map((o) => o.ms));
  t.diagnostic(`${olcumler.length} yoklama, en uzun ${enUzun.toFixed(0)} ms`);
  assert.ok(olcumler.length >= 3, 'yedek sürerken yeterince yoklama yapılamadı');
  assert.ok(enUzun < BUTCE_MS, `en uzun yanıt ${enUzun.toFixed(0)} ms`);

  // Yalnızca bir dosya yazıldı ve içeriği veritabanıyla birebir
  const dizin = path.join(fikstur.dizin, 'yedekler');
  const dosyalar = fs.readdirSync(dizin).filter((f) => /^eczanem-otomatik-.*\.(json|eczam)$/.test(f));
  assert.deepEqual(dosyalar, [basarili.dosya]);
  const { tablolar } = JSON.parse(fs.readFileSync(path.join(dizin, basarili.dosya), 'utf8'));
  const kaynak = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
  try {
    for (const tablo of ['ilaclar', 'musteriler', 'satislar', 'satis_kalemleri', 'faturalar', 'fatura_kalemleri']) {
      const beklenen = kaynak.prepare(`SELECT COUNT(*) AS n FROM ${tablo}`).get().n;
      assert.ok(beklenen > 0, tablo);
      assert.equal(tablolar[tablo].length, beklenen, tablo);
    }
    const sonSatis = kaynak.prepare('SELECT * FROM satislar ORDER BY id DESC LIMIT 1').get();
    assert.deepEqual(tablolar.satislar.find((s) => s.id === sonSatis.id), { ...sonSatis });
  } finally {
    kaynak.close();
  }
  // Yedek geçici veritabanına yüklenip doğrulanabiliyor (geri yükleme yolu)
  const { yedegiDogrula } = require('../server/yedek');
  assert.ok(yedegiDogrula(null, { yol: path.join(dizin, basarili.dosya), sifre: '' }) > 0);
});
