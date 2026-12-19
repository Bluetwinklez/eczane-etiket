// Yuk testi: dort kasa ayni anda ayni urunu satarken stok tutarli kalir, hata olusmaz.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('dort kasa ayni anda 100 satis yapar: hepsi basarili, stok tam 100 azalir', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(() => sunucu.kapat());
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  const kasalar = [eczaci, await girisliIstemci(sunucu.base, 'kasiyer'), await girisliIstemci(sunucu.base, 'eczaci'), await girisliIstemci(sunucu.base, 'kasiyer')];

  const urun = (await eczaci.post('/api/ilaclar', { ad: 'Yük Testi Ürünü', satis_fiyati: 10, alis_fiyati: 5 })).data;
  const kabul = await eczaci.post('/api/mal-kabul', { kalemler: [{ ilac_id: urun.id, adet: 150, alis_fiyati: 5, parti_no: 'YUK1', skt: '2099-01-01' }] });
  assert.equal(kabul.status, 201);
  const stok = () => db.prepare('SELECT COALESCE(SUM(miktar), 0) AS m FROM ilac_partileri WHERE ilac_id = ?').get(urun.id).m;
  assert.equal(stok(), 150);

  const basla = performance.now();
  const sonuclar = await Promise.all(kasalar.flatMap((kasa) => Array.from({ length: 25 }, () => kasa.post('/api/satislar', { kalemler: [{ ilac_id: urun.id, adet: 1 }] }))));
  const gecen = performance.now() - basla;
  t.diagnostic(`100 eşzamanlı satış: ${gecen.toFixed(0)} ms (satış başına ${(gecen / 100).toFixed(1)} ms)`);

  const durumlar = sonuclar.map((r) => r.status);
  assert.deepEqual([...new Set(durumlar)], [201], `beklenmeyen durumlar: ${JSON.stringify(sonuclar.find((r) => r.status !== 201)?.data)}`);
  assert.equal(new Set(sonuclar.map((r) => r.data.id)).size, 100, 'her satisin kendi numarasi olmali');
  assert.equal(stok(), 50);

  // Stoktan fazlasi istenirse satis reddedilir, stok eksiye dusmez
  const fazla = await Promise.all(kasalar.map((kasa) => kasa.post('/api/satislar', { kalemler: [{ ilac_id: urun.id, adet: 20 }] })));
  assert.equal(fazla.filter((r) => r.status === 201).length, 2, 'yalnizca stogun yettigi kadar satis gecmeli');
  assert.equal(stok(), 10);
  if (process.env.ECZAM_PERFORMANS_TESTI === '1') assert.ok(gecen < 5000, `100 satış ${gecen.toFixed(0)} ms sürdü`);
});

test('dosya veritabanında CSV aktarımı sürerken iki kasa satışı bekletilmez, stok ve aktarım tam tutar', async (t) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { createServer } = require('node:http');
  const { once } = require('node:events');
  const { randomBytes } = require('node:crypto');
  const { DatabaseSync } = require('node:sqlite');
  const app = require('../server/app');
  const { dbContext } = require('../server/db');

  // Şifre değişimleri bellek veritabanında yapılır; dosya kopyası aynı şifreleri taşır.
  const bellek = await sunucuBaslat();
  for (const rol of ['admin', 'eczaci', 'kasiyer']) await girisliIstemci(bellek.base, rol);
  await bellek.kapat();

  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-p13-yuk-'));
  const dosya = path.join(dizin, 'eczane.db');
  db.prepare('VACUUM INTO ?').run(dosya);
  const baglanti = new DatabaseSync(dosya);
  baglanti.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const oncekiYedek = process.env.ECZANEM_YEDEK_DIZINI;
  process.env.ECZANEM_YEDEK_DIZINI = path.join(dizin, 'yedekler');
  const server = createServer((req, res) => dbContext.run(baglanti, () => app(req, res)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    baglanti.close();
    if (oncekiYedek === undefined) delete process.env.ECZANEM_YEDEK_DIZINI;
    else process.env.ECZANEM_YEDEK_DIZINI = oncekiYedek;
    fs.rmSync(dizin, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const admin = await girisliIstemci(base, 'admin');
  const kasalar = [await girisliIstemci(base, 'eczaci'), await girisliIstemci(base, 'kasiyer')];

  const urun = (await admin.post('/api/ilaclar', { ad: 'Deneme Aktarim Kasa Urunu', satis_fiyati: 10, alis_fiyati: 5 })).data;
  assert.equal((await admin.post('/api/mal-kabul', { kalemler: [{ ilac_id: urun.id, adet: 400, alis_fiyati: 5, parti_no: 'YUK2', skt: '2099-01-01' }] })).status, 201);
  const stok = () => baglanti.prepare('SELECT COALESCE(SUM(miktar), 0) AS m FROM ilac_partileri WHERE ilac_id = ?').get(urun.id).m;

  const ADET = 1000;
  const csv = ['Barkod;Ürün Adı;Alış Fiyatı;Satış Fiyatı;Stok',
    ...Array.from({ length: ADET }, (_, i) => `99060${String(i).padStart(8, '0')};Deneme Kasa Aktarim ${i};10;20;3`)].join('\n');
  const analiz = await fetch(base + '/api/veri-tasima/analiz?ad=kasa-aktarim.csv', {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() }, body: csv
  }).then((r) => r.json());
  const isId = randomBytes(18).toString('hex');
  const baslat = await admin.post('/api/veri-tasima/aktarim', {
    is_id: isId, token: analiz.token, islemler: [{ id: 0, tur: 'urun', eslestirme: analiz.tablolar[0].eslestirme }]
  });
  assert.equal(baslat.status, 202, JSON.stringify(baslat.data));

  let durum;
  const sureler = [];
  const satislar = [];
  const satisYap = async (kasa) => {
    const bas = performance.now();
    const r = await kasa.post('/api/satislar', { kalemler: [{ ilac_id: urun.id, adet: 1 }] });
    sureler.push(performance.now() - bas);
    satislar.push(r);
  };
  // Aktarım bitene kadar iki kasa birlikte satar; kasa başına dakikada 120 yazma kotası aşılmaz.
  const bas = performance.now();
  while (!durum || durum.durum === 'suruyor') {
    await Promise.all(kasalar.map(satisYap));
    durum = (await admin.get('/api/veri-tasima/aktarim/' + isId)).data;
    assert.ok(performance.now() - bas < 60000, 'aktarım zamanında bitmedi');
    if (durum.durum === 'suruyor') await new Promise((resolve) => setTimeout(resolve, 600));
  }
  t.diagnostic(`Aktarım sürerken ${satislar.length} satış, en uzun ${Math.max(...sureler).toFixed(0)} ms (yedek ${durum.sureler.yedek_ms} ms, yazma ${durum.sureler.aktarim_ms} ms)`);

  assert.equal(durum.durum, 'tamamlandi', JSON.stringify(durum));
  assert.equal(durum.sonuclar[0].eklendi, ADET);
  assert.deepEqual([...new Set(satislar.map((r) => r.status))], [201], JSON.stringify(satislar.find((r) => r.status !== 201)?.data));
  assert.equal(new Set(satislar.map((r) => r.data.id)).size, satislar.length, 'her satışın kendi numarası olmalı');
  assert.equal(stok(), 400 - satislar.length);
  assert.deepEqual({ ...baglanti.prepare("SELECT COUNT(*) AS n, SUM(s.stok) AS stok FROM ilaclar i JOIN ilac_stok s ON s.ilac_id = i.id WHERE i.barkod LIKE '99060%'").get() }, { n: ADET, stok: ADET * 3 });
  assert.equal(baglanti.prepare("SELECT COUNT(DISTINCT barkod) AS n FROM ilaclar WHERE barkod LIKE '99060%'").get().n, ADET);
  assert.equal(baglanti.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  // Yedek kasayı bekletmez: eski yolda satışlar yedek boyunca sıradaydı.
  const ortanca = [...sureler].sort((x, y) => x - y)[Math.floor(sureler.length / 2)];
  if (process.env.ECZAM_PERFORMANS_TESTI === '1') assert.ok(ortanca < 500, `satış ortancası ${ortanca.toFixed(0)} ms`);
});
