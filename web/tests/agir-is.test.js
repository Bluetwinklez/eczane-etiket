const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { Worker } = require('node:worker_threads');
const { createServer } = require('node:http');
const { existsSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: bekle } = require('node:timers/promises');
const { girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { baseDb, dbContext } = require('../server/db');
const { sonHatalar } = require('../server/hataGunlugu');

const adresler = [
  '/api/stok-analizi', '/api/stok-analizi/excel', '/api/faturalar/excel',
  '/api/faturalar/csv', '/api/yedekleme/export'
];

async function sunucu(t, baglanti, { cerez, istekBasladi = () => {} } = {}) {
  const server = createServer((req, res) => {
    istekBasladi(req.url);
    dbContext.run(baglanti, () => app(req, res));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  const base = 'http://127.0.0.1:' + server.address().port;
  const oturum = cerez || (await girisliIstemci(base, 'admin')).cerez();
  const getir = (adres) => fetch(base + adres, { headers: { Cookie: oturum } });
  return { getir, cerez: oturum };
}

function denemeVerisi(baglanti, urun, satis, fatura, kalem, not) {
  baglanti.exec(`
    BEGIN;
    CREATE TEMP TABLE deneme_urun (id INTEGER PRIMARY KEY);
    CREATE TEMP TABLE deneme_satis (id INTEGER PRIMARY KEY);
    CREATE TEMP TABLE deneme_fatura (id INTEGER PRIMARY KEY);
    CREATE TEMP TABLE deneme_sira (n INTEGER PRIMARY KEY);
    CREATE TEMP TABLE deneme_sayilar (n INTEGER PRIMARY KEY);
    INSERT INTO deneme_sayilar WITH RECURSIVE sayilar(n) AS
      (SELECT 1 UNION ALL SELECT n + 1 FROM sayilar WHERE n < ${Math.max(urun, satis, fatura, kalem)})
      SELECT n FROM sayilar;
    INSERT INTO ilaclar (ad, barkod, kategori, alis_fiyati, satis_fiyati)
      SELECT 'Deneme Ürün ' || n, '991' || printf('%010d', n), 'Deneme', 20, 32
      FROM deneme_sayilar WHERE n <= ${urun};
    INSERT INTO deneme_urun SELECT id FROM ilaclar WHERE barkod LIKE '991%';
    INSERT INTO ilac_stok (ilac_id, sube_id, stok) SELECT id, 1, 15 FROM deneme_urun;
    INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar)
      SELECT 1, 32, 32 FROM deneme_sayilar WHERE n <= ${satis};
    INSERT INTO deneme_satis SELECT id FROM satislar ORDER BY id DESC LIMIT ${satis};
    INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam)
      SELECT s.id, i.id, i.ad, 1, 32, 20, 32
      FROM deneme_satis s JOIN deneme_urun u ON u.id = (SELECT min(id) FROM deneme_urun) + (s.id % ${urun})
      JOIN ilaclar i ON i.id = u.id;
    INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam, notlar)
      SELECT 1, 'elle', 'okundu', 'Deneme Tedarikçi', 'DENEME-' || n, date('now'), 32,
             printf('%.*c', ${not}, 'x') FROM deneme_sayilar WHERE n <= ${fatura};
    INSERT INTO deneme_fatura SELECT id FROM faturalar WHERE tedarikci_ad = 'Deneme Tedarikçi';
    INSERT INTO deneme_sira SELECT n FROM deneme_sayilar WHERE n <= ${kalem};
    INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim_fiyat, tutar)
      SELECT f.id, k.n, 'Deneme Ürün ' || k.n, 1, 32, 32 FROM deneme_fatura f CROSS JOIN deneme_sira k;
    DROP TABLE deneme_urun;
    DROP TABLE deneme_satis;
    DROP TABLE deneme_fatura;
    DROP TABLE deneme_sira;
    DROP TABLE deneme_sayilar;
    COMMIT;
  `);
}

function dosyaBaglantisi(t) {
  const dizin = mkdtempSync(path.join(tmpdir(), 'eczam-agir-is-test-'));
  const dosya = path.join(dizin, 'deneme.db');
  baseDb.prepare('VACUUM INTO ?').run(dosya);
  const baglanti = new DatabaseSync(dosya);
  baglanti.exec('PRAGMA journal_mode = WAL');
  t.after(() => {
    baglanti.close();
    rmSync(dizin, { recursive: true, force: true });
  });
  return baglanti;
}

test('ağır okumalar sürerken oturum yoklaması 500 ms içinde yanıtlanır', async (t) => {
  const { cerez } = await sunucu(t, baseDb);
  const baglanti = dosyaBaglantisi(t);
  const buyuk = process.env.ECZAM_AGIR_IS_OLCUM === '1';
  denemeVerisi(baglanti, ...(buyuk ? [20000, 60000, 4000, 10, 16000] : [2400, 7200, 450, 8, 1000]));
  const isciler = t.mock.method(Worker.prototype, 'unref');
  let baslangic;
  const { getir } = await sunucu(t, baglanti, { cerez, istekBasladi: (url) => {
    if (adresler.includes(url)) baslangic?.();
  } });
  const olcumler = [];
  for (const adres of adresler) {
    let tamamlandi = false;
    let yoklamaSayisi = 0;
    let isciCalisirkenYoklandi = false;
    let boyut = 0;
    let enUzun = 0;
    const basladi = new Promise((resolve) => {
      baslangic = () => {
        const hedef = performance.now() + 10;
        resolve(bekle(10).then(() => hedef));
      };
    });
    const tamamlanma = getir(adres).then(async (res) => {
      if (res.status !== 200) assert.fail(`${adres} HTTP ${res.status}: ${JSON.stringify(sonHatalar(1))}`);
      const okuyucu = res.body.getReader();
      for (let parca = await okuyucu.read(); !parca.done; parca = await okuyucu.read()) boyut += parca.value.byteLength;
    }).finally(() => { tamamlandi = true; });
    const izle = async () => {
      let hedef = await basladi;
      do {
        const isci = isciler.mock.calls[olcumler.length]?.this;
        isciCalisirkenYoklandi ||= Boolean(isci && isci.threadId !== -1);
        const yoklama = await getir('/api/auth/me');
        assert.equal(yoklama.status, 200);
        await yoklama.json();
        enUzun = Math.max(enUzun, performance.now() - hedef);
        yoklamaSayisi++;
        if (tamamlandi) break;
        hedef = performance.now() + 50;
        await bekle(50);
      } while (!tamamlandi);
    };
    await Promise.all([tamamlanma, izle()]);
    olcumler.push({ adres, enUzun, isciCalisirkenYoklandi });
    t.diagnostic(`${adres} en uzun yoklama ${enUzun.toFixed(1)} ms (${yoklamaSayisi} istek, ${boyut} bayt)`);
  }
  for (const { adres, enUzun, isciCalisirkenYoklandi } of olcumler) {
    assert.ok(enUzun < 500, `${adres}: ${enUzun.toFixed(1)} ms`);
    assert.ok(isciCalisirkenYoklandi, `${adres} için işçi çalışırken yoklama yapılmadı`);
  }
  assert.equal(isciler.mock.callCount(), adresler.length);
});

test('dosya işçisinin yanıtları işçisiz bellek yoluyla aynı, şifreli yedek açılabilir', async (t) => {
  const bellek = await sunucu(t, baseDb);
  denemeVerisi(baseDb, 12, 36, 5, 3, 40);
  const baglanti = dosyaBaglantisi(t);
  const dosya = await sunucu(t, baglanti, { cerez: bellek.cerez });
  const isciler = t.mock.method(Worker.prototype, 'unref');
  const akislar = t.mock.method(app.response, 'sendFile');
  const yedek = '/api/yedekleme/export';
  const alma = async (getir, adres) => {
    const res = await getir(adres);
    if (res.status !== 200) assert.fail(`${adres} HTTP ${res.status}: ${JSON.stringify(sonHatalar(1))}`);
    return { headers: res.headers, govde: Buffer.from(await res.arrayBuffer()) };
  };
  const zamanHaric = (metin) => metin.replace(/"olusturma_tarihi":"[^"]+"/, '"olusturma_tarihi":""');
  let duzYedek;
  for (const [i, adres] of adresler.entries()) {
    const sorgu = adres.startsWith('/api/faturalar') ? '?q=DENEME&yon=artan' : '';
    const ana = await alma(bellek.getir, adres + sorgu);
    assert.equal(isciler.mock.callCount(), i);
    const isci = await alma(dosya.getir, adres + sorgu);
    assert.equal(isciler.mock.callCount(), i + 1);
    assert.equal(isci.headers.get('content-type'), ana.headers.get('content-type'));
    if (adres === yedek) {
      assert.equal(isci.headers.get('cache-control'), 'no-store');
      assert.match(isci.headers.get('content-disposition'), /^attachment; filename="?eczanem-yedek-.+\.json"?$/);
      duzYedek = zamanHaric(isci.govde.toString());
      assert.equal(duzYedek, zamanHaric(ana.govde.toString()));
    } else {
      assert.equal(isci.headers.get('content-disposition'), ana.headers.get('content-disposition'));
      assert.deepEqual(isci.govde, ana.govde);
    }
  }
  const { yedegiAc } = require('../server/bulutYedek');
  const onceki = process.env.ECZAM_YEDEK_SIFRESI;
  const sifre = require('node:crypto').randomUUID();
  process.env.ECZAM_YEDEK_SIFRESI = sifre;
  t.after(() => {
    if (onceki === undefined) delete process.env.ECZAM_YEDEK_SIFRESI;
    else process.env.ECZAM_YEDEK_SIFRESI = onceki;
  });
  const sifreli = await alma(dosya.getir, yedek);
  assert.equal(sifreli.headers.get('content-type'), 'application/octet-stream');
  assert.match(sifreli.headers.get('content-disposition'), /\.eczam"?$/);
  assert.equal(zamanHaric(yedegiAc(sifreli.govde, sifre)), duzYedek);
  assert.equal(akislar.mock.callCount(), 3);
  const geciciDizinler = akislar.mock.calls.map(({ arguments: [yol] }) => path.dirname(yol));
  for (let i = 0; i < 50 && geciciDizinler.some(existsSync); i++) await bekle(20);
  assert.ok(geciciDizinler.every((dizin) => !existsSync(dizin)), 'Geçici yedek dizinleri silinmeli');
});

test('en fazla iki işçi çalışır, beş dakikada sonlandırılır ve boşalan sırada üçüncü iş çalışır', async (t) => {
  const { calistir } = require('../server/agirIs');
  const { yerelGun } = require('../server/zaman');
  const baglanti = dosyaBaglantisi(t);
  // İşçiler bu testte kendileri tamamlanana kadar test sürecini açık tutar.
  const baslatilan = t.mock.method(Worker.prototype, 'unref', function () { return this; });
  const sonlandirilan = t.mock.method(Worker.prototype, 'terminate');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const baslat = () => dbContext.run(baglanti, () => calistir('stokAnalizi', { subeId: 1, gun: 30, bugun: yerelGun() }));
  const ilkIsler = Promise.allSettled([baslat(), baslat()]);
  const ucuncu = baslat();
  assert.equal(baslatilan.mock.callCount(), 2);
  t.mock.timers.tick(299_999);
  assert.equal(sonlandirilan.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(sonlandirilan.mock.callCount(), 2);
  for (const sonuc of await ilkIsler) {
    assert.equal(sonuc.status, 'rejected');
    assert.equal(sonuc.reason.code, 'AGIR_IS_ZAMAN_ASIMI');
  }
  assert.equal(baslatilan.mock.callCount(), 3);
  assert.deepEqual(JSON.parse(await ucuncu).donemler, [30, 60, 90, 180, 365]);
});
