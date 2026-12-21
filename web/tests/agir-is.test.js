const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const workerThreads = require('node:worker_threads');
const { Worker, getEnvironmentData, setEnvironmentData } = workerThreads;
const { createServer } = require('node:http');
const { existsSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: bekle } = require('node:timers/promises');
const { randomUUID } = require('node:crypto');
// agirIs gerçek Worker'ı kullanır; yalnızca bariyer açıkken test ön yüklemesini ekle.
const isciYapicisi = test.mock.method(workerThreads, 'Worker', class extends Worker {
  constructor(dosya, secenekler) {
    super(dosya, getEnvironmentData('eczamTestOkumaBariyeri') ? {
      ...secenekler,
      execArgv: ['--require', require.resolve('./fixtures/okuma-bariyeri')]
    } : secenekler);
  }
});
const { girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { baseDb, dbContext } = require('../server/db');
const { sonHatalar } = require('../server/hataGunlugu');
const agirIs = require('../server/agirIs');
isciYapicisi.mock.restore();

const adresler = [
  '/api/hatirlatmalar/takvim',
  '/api/hatirlatmalar/ilac-bitis', '/api/depo-iade/adaylar',
  '/api/stok-analizi', '/api/stok-analizi/excel', '/api/faturalar/excel',
  '/api/faturalar/csv', '/api/yedekleme/export'
];

async function sunucu(t, baglanti, { cerez } = {}) {
  const server = createServer((req, res) => {
    // Her yanıttan sonra bağlantı kapanır: fetch (undici) boştaki bağlantının ayrıştırıcı zamanlayıcısını
    // test bittikten sonra çalıştırmasın (Node 22'de "parser.deref(...) undefined" hatası).
    res.shouldKeepAlive = false;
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
  return { getir, cerez: oturum, base };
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

function isciIzle(t) {
  const iz = t.mock.method(Worker.prototype, 'once');
  return () => Array.from(new Set(iz.mock.calls.map(({ this: isci }) => isci)));
}

test('ağır okumalar sürerken oturum yoklaması 500 ms içinde yanıtlanır', async (t) => {
  const { cerez } = await sunucu(t, baseDb);
  const baglanti = dosyaBaglantisi(t);
  const buyuk = process.env.ECZAM_AGIR_IS_OLCUM === '1';
  denemeVerisi(baglanti, ...(buyuk ? [20000, 60000, 4000, 10, 16000] : [2400, 7200, 450, 8, 1000]));
  const isciler = isciIzle(t);
  const { getir } = await sunucu(t, baglanti, { cerez });
  // Yalnızca bu testte açılan gerçek işçilere yüklenir; üretim kodunda test kancası yok.
  const bariyer = new Int32Array(new SharedArrayBuffer(4));
  const anahtar = 'eczamTestOkumaBariyeri';
  const oncekiBariyer = getEnvironmentData(anahtar);
  setEnvironmentData(anahtar, bariyer.buffer);
  t.after(() => {
    Atomics.store(bariyer, 0, 2);
    Atomics.notify(bariyer, 0);
    setEnvironmentData(anahtar, oncekiBariyer);
  });
  const olcumler = [];
  for (const adres of adresler) {
    let tamamlandi = false;
    let yoklamaSayisi = 0;
    let isciCalisirkenYoklandi = false;
    let boyut = 0;
    let enUzun = 0;
    Atomics.store(bariyer, 0, 0);
    const tamamlanma = getir(adres).then(async (res) => {
      if (res.status !== 200) assert.fail(`${adres} HTTP ${res.status}: ${JSON.stringify(sonHatalar(1))}`);
      const okuyucu = res.body.getReader();
      for (let parca = await okuyucu.read(); !parca.done; parca = await okuyucu.read()) boyut += parca.value.byteLength;
    }).finally(() => { tamamlandi = true; });
    const izle = async () => {
      // İlk gerçek SQLite okuması işçide sonuçlanınca, okuma işlemi kapanmadan bekler.
      // Sabit 10 ms beklemek sıcak işçideki kısa aday sorgularını kaçırıyordu.
      await Atomics.waitAsync(bariyer, 0, 0, 10_000).value;
      let hedef = performance.now();
      let ilkYoklama = true;
      do {
        try {
          if (ilkYoklama) {
            assert.equal(Atomics.load(bariyer, 0), 1, `${adres}: işçi okuma bariyerine ulaşmalı`);
            assert.ok(!tamamlandi && agirIs.durum().calisan > 0, `${adres}: okuma sürmeli`);
          }
          const yoklama = await getir('/api/auth/me');
          assert.equal(yoklama.status, 200);
          await yoklama.json();
          enUzun = Math.max(enUzun, performance.now() - hedef);
          yoklamaSayisi++;
          if (ilkYoklama) {
            assert.equal(Atomics.load(bariyer, 0), 1, `${adres}: yanıt gelene kadar okuma beklemeli`);
            isciCalisirkenYoklandi = !tamamlandi && agirIs.durum().calisan > 0;
          }
        } finally {
          // Hata halinde de işçiyi bırak; sonraki ölçümler gerçek yük boyunca sürer.
          Atomics.store(bariyer, 0, 2);
          Atomics.notify(bariyer, 0);
        }
        ilkYoklama = false;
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
  // Kalıcı işçi aynı iş parçacığında sıradaki işleri de yürütür.
  assert.ok(isciler().length >= 1 && isciler().length <= adresler.length);
});

test('dosya işçisinin yanıtları işçisiz bellek yoluyla aynı, şifreli yedek açılabilir', async (t) => {
  const bellek = await sunucu(t, baseDb);
  const digerSatis = baseDb.prepare('INSERT INTO satislar (sube_id) VALUES (1)').run().lastInsertRowid;
  const tablolar = ['satislar', 'faturalar', 'ilaclar'];
  const sonIdler = tablolar.map((tablo) => baseDb.prepare(`SELECT COALESCE(MAX(id), 0) AS id FROM ${tablo}`).get().id);
  t.after(() => {
    try {
      for (const [i, tablo] of tablolar.entries()) {
        baseDb.prepare(`DELETE FROM ${tablo} WHERE id > ?`).run(sonIdler[i]);
      }
      assert.ok(baseDb.prepare('SELECT id FROM satislar WHERE id = ?').get(digerSatis), 'fikstür dışındaki kalemsiz satış korunmalı');
    } finally {
      baseDb.prepare('DELETE FROM satislar WHERE id = ?').run(digerSatis);
    }
  });
  denemeVerisi(baseDb, 65, 36, 5, 3, 40);
  const baglanti = dosyaBaglantisi(t);
  const dosya = await sunucu(t, baglanti, { cerez: bellek.cerez });
  const akislar = t.mock.method(app.response, 'sendFile');
  const yedek = '/api/yedekleme/export';
  const alma = async (getir, adres) => {
    const res = await getir(adres);
    if (res.status !== 200) assert.fail(`${adres} HTTP ${res.status}: ${JSON.stringify(sonHatalar(1))}`);
    return { headers: res.headers, govde: Buffer.from(await res.arrayBuffer()) };
  };
  const zamanHaric = (metin) => metin.replace(/"olusturma_tarihi":"[^"]+"/, '"olusturma_tarihi":""');
  let duzYedek;
  for (const adres of adresler) {
    const sorgu = adres.startsWith('/api/faturalar') ? '?q=DENEME&yon=artan' : '';
    const isOnce = agirIs.durum().isciIsi;
    const ana = await alma(bellek.getir, adres + sorgu);
    assert.equal(agirIs.durum().isciIsi, isOnce, 'bellek veritabanı işçiye gitmez');
    const isci = await alma(dosya.getir, adres + sorgu);
    assert.equal(agirIs.durum().isciIsi, isOnce + 1, adres + ' işçide çalışır');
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
  const baslatilan = isciIzle(t);
  const sonlandirilan = t.mock.method(Worker.prototype, 'terminate');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const baslat = () => dbContext.run(baglanti, () => calistir('stokAnalizi', { subeId: 1, gun: 30, bugun: yerelGun() }));
  const ilkIsler = Promise.allSettled([baslat(), baslat()]);
  const ucuncu = baslat();
  assert.equal(baslatilan().length, 2);
  t.mock.timers.tick(299_999);
  assert.equal(sonlandirilan.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(sonlandirilan.mock.callCount(), 2);
  for (const sonuc of await ilkIsler) {
    assert.equal(sonuc.status, 'rejected');
    assert.equal(sonuc.reason.code, 'AGIR_IS_ZAMAN_ASIMI');
  }
  assert.equal(baslatilan().length, 3);
  assert.deepEqual(JSON.parse(await ucuncu).donemler, [30, 60, 90, 180, 365]);
});

// Paket 12: kalıcı okuma işçisi, sayfalar arası stok analizi önbelleği ve aylık PDF pilotu.
const { yerelGun } = require('../server/zaman');
const STOK_YOLU = '/api/stok-analizi?gun=30&sekme=urun&sirala=adet&suzgec=&limit=100&offset=0';
const dosyadaCalistir = (baglanti, isAdi, veri, secenek) => dbContext.run(baglanti, () => agirIs.calistir(isAdi, veri, secenek));
const isciTakip = (t) => {
  const gonderen = t.mock.method(Worker.prototype, 'postMessage');
  return () => gonderen.mock.calls.at(-1)?.this;
};

test('kalıcı işçi sıradaki işi aynı iş parçacığında yürütür, iş bitince anlık görüntüyü kapatır ve yeni commit görür', async (t) => {
  const baglanti = dosyaBaglantisi(t);
  const sonIsci = isciTakip(t);
  const acilan = agirIs.durum().acilanIsci;
  const ilk = (await dosyadaCalistir(baglanti, 'ilacCsv', { subeId: 1 })).toString();
  const isci = sonIsci();
  assert.ok(!ilk.includes('Deneme Kalici Urun'));
  baglanti.prepare("INSERT INTO ilaclar (ad) VALUES ('Deneme Kalici Urun')").run();
  // Boştaki işçi okuma işlemi tutmaz; WAL tamamen sıfırlanabilir.
  assert.equal(baglanti.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy, 0);
  const ikinci = (await dosyadaCalistir(baglanti, 'ilacCsv', { subeId: 1 })).toString();
  assert.ok(ikinci.includes('Deneme Kalici Urun'), 'ikinci iş yeni bağlantıyla son commit\'i görmeli');
  assert.equal(sonIsci(), isci, 'ikinci iş aynı kalıcı işçide çalışmalı');
  assert.ok(agirIs.durum().acilanIsci - acilan <= 1);
  assert.equal(agirIs.durum().kip, 'kalici1');
});

test('stok analizi önbelleği aynı veri neslinde yeniden hesaplamaz; nesil, süre ya da nesilsiz çağrıda hesaplar', (t) => {
  const { agirIsler } = require('../server/routes/stokAnalizi');
  const hazirla = t.mock.method(baseDb, 'prepare');
  let saat = 1000;
  t.mock.method(performance, 'now', () => saat);
  const sorgu = { limit: 100, offset: 0, q: '', sekme: 'urun', suzgec: '', sira: 'adet' };
  const cagir = (nesil, offset = 0) => JSON.parse(dbContext.run(baseDb, () => agirIsler.liste(baseDb, {
    subeId: 1, gun: 30, bugun: yerelGun(), sorgu: { ...sorgu, offset }, nesil
  })));
  const sayi = () => hazirla.mock.callCount();
  const ilk = cagir('nesil-1');
  const n1 = sayi();
  assert.ok(n1 > 0);
  const ikinciSayfa = cagir('nesil-1', 100);
  assert.equal(sayi(), n1, 'aynı nesilde sonraki sayfa analizi yeniden hesaplamamalı');
  assert.equal(ikinciSayfa.toplam, ilk.toplam);
  cagir('nesil-2');
  const n2 = sayi();
  assert.ok(n2 > n1, 'yeni nesil yeniden hesaplanmalı');
  saat += 60_001;
  cagir('nesil-2');
  const n3 = sayi();
  assert.ok(n3 > n2, '60 sn sonra yeniden hesaplanmalı');
  cagir(null);
  assert.ok(sayi() > n3, 'nesilsiz çağrı önbellek kullanmamalı');
});

test('küçük dosya veritabanında stok analizi ve tam ilaç listesi işçiye gitmez', async (t) => {
  const bellek = await sunucu(t, baseDb);
  const baglanti = dosyaBaglantisi(t);
  const { getir } = await sunucu(t, baglanti, { cerez: bellek.cerez });
  const once = agirIs.durum().isciIsi;
  const [analiz, katalog] = await Promise.all([getir('/api/stok-analizi'), getir('/api/ilaclar?sube_id=1')]);
  assert.equal(analiz.status, 200);
  assert.equal(katalog.status, 200);
  assert.equal(agirIs.durum().isciIsi, once);

  const { yerelGun } = require('../server/zaman');
  const analizIsci = await dosyadaCalistir(baglanti, 'stokAnalizi', { subeId: 1, gun: 30, bugun: yerelGun() });
  const katalogIsci = await dosyadaCalistir(baglanti, 'ilacTamListe', { subeId: 1, rol: 'admin' });
  assert.deepEqual(await analiz.json(), JSON.parse(analizIsci));
  assert.deepEqual(await katalog.json(), JSON.parse(katalogIsci.govde));
  assert.equal(Number(katalog.headers.get('x-toplam')), katalogIsci.toplam);
});

test('stok analizi işçide sayfalar arası önbellekten gelir ama satış, stok ve alım yazımından sonra güncellenir', async (t) => {
  const bellek = await sunucu(t, baseDb);
  const baglanti = dosyaBaglantisi(t);
  denemeVerisi(baglanti, 65, 0, 0, 0, 0);
  const { getir, cerez, base } = await sunucu(t, baglanti, { cerez: bellek.cerez });
  const ilacId = Number(baglanti.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Deneme Taze Urun', '8690000099991', 10, 20)").run().lastInsertRowid);
  baglanti.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 5) ON CONFLICT DO UPDATE SET stok = 5').run(ilacId);
  const urun = async () => {
    const once = agirIs.durum().isciIsi;
    const res = await getir(STOK_YOLU.replace('&suzgec=', '&suzgec=&q=deneme%20taze'));
    assert.equal(res.status, 200, JSON.stringify(sonHatalar(1)));
    assert.equal(agirIs.durum().isciIsi, once + 1, 'istek işçide çalışmalı');
    const govde = await res.json();
    return govde.urunler.find((u) => u.id === ilacId);
  };
  assert.deepEqual([(await urun()).stok, (await urun()).adet], [5, 0]);

  // Satış uygulamanın kendi bağlantısından (total_changes) yazılır.
  const satis = await fetch(base + '/api/satislar', {
    method: 'POST', headers: { Cookie: cerez, 'Content-Type': 'application/json' },
    body: JSON.stringify({ kalemler: [{ ilac_id: ilacId, adet: 2 }] })
  });
  assert.equal(satis.status, 201, await satis.text());
  const satildi = await urun();
  assert.deepEqual([satildi.adet, satildi.stok], [2, 3]);

  // Başka bağlantının commit'i (data_version), örneğin veri taşıma işçisi.
  const baska = new DatabaseSync(baglanti.prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get().file);
  baska.prepare('UPDATE ilac_stok SET stok = 40 WHERE ilac_id = ? AND sube_id = 1').run(ilacId);
  baska.close();
  assert.equal((await urun()).stok, 40);

  // Alım (mal kabul / fatura) yazımı tedarikçi grubunu değiştirir.
  const tedarikci = baglanti.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Deneme Taze Depo')").run().lastInsertRowid;
  const kabul = baglanti.prepare('INSERT INTO mal_kabulleri (sube_id, tedarikci_id) VALUES (1, ?)').run(tedarikci).lastInsertRowid;
  baglanti.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, alis_fiyati, birim_maliyet) VALUES (?, ?, 1, 10, 10)').run(kabul, ilacId);
  assert.equal((await urun()).tedarikci, 'Deneme Taze Depo');
});

test('işlem içindeki okuma kaydedilmemiş veriyi aynı bağlantıda görür, işçiye gitmez ve önbelleğe yazmaz', async (t) => {
  const baglanti = dosyaBaglantisi(t);
  const once = agirIs.durum().isciIsi;
  baglanti.exec('BEGIN');
  try {
    baglanti.prepare("INSERT INTO ilaclar (ad) VALUES ('Deneme Islem Urun')").run();
    assert.equal(dbContext.run(baglanti, () => agirIs.veriNesli()), null);
    const csv = (await dosyadaCalistir(baglanti, 'ilacCsv', { subeId: 1 })).toString();
    assert.ok(csv.includes('Deneme Islem Urun'));
    assert.equal(agirIs.durum().isciIsi, once);
  } finally {
    baglanti.exec('ROLLBACK');
  }
  const sonra = (await dosyadaCalistir(baglanti, 'ilacCsv', { subeId: 1 })).toString();
  assert.ok(!sonra.includes('Deneme Islem Urun'));
  assert.equal(agirIs.durum().isciIsi, once + 1);
});

test('çöken kalıcı işçi işi reddeder, havuza dönmez ve sonraki iş yeni işçide çalışır', async (t) => {
  const baglanti = dosyaBaglantisi(t);
  // Önceki testin deneme ürünleriyle barkod çakışmasın.
  baglanti.exec("UPDATE ilaclar SET barkod = NULL WHERE barkod LIKE '991%'");
  denemeVerisi(baglanti, 2400, 7200, 10, 2, 10);
  const sonIsci = isciTakip(t);
  const veri = { subeId: 1, gun: 30, bugun: yerelGun() };
  const birinci = dosyadaCalistir(baglanti, 'stokAnalizi', veri);
  const coken = sonIsci();
  await coken.terminate();
  await assert.rejects(birinci, /sonuç vermeden kapandı/);
  assert.equal(agirIs.durum().calisan, 0);
  const sonra = JSON.parse(await dosyadaCalistir(baglanti, 'stokAnalizi', veri));
  assert.deepEqual(sonra.donemler, [30, 60, 90, 180, 365]);
  assert.notEqual(sonIsci(), coken);
});

test('bayt sınırını aşan sonuç reddedilir ve işçi havuzda kalır; sıra sınırı aşılınca 503 döner', async (t) => {
  const bellek = await sunucu(t, baseDb);
  const baglanti = dosyaBaglantisi(t);
  denemeVerisi(baglanti, 65, 0, 0, 0, 0);
  const { getir } = await sunucu(t, baglanti, { cerez: bellek.cerez });
  const sonIsci = isciTakip(t);
  const { bayt, sira } = agirIs.sinirlar;
  t.after(() => Object.assign(agirIs.sinirlar, { bayt, sira }));
  agirIs.sinirlar.bayt = 16;
  await assert.rejects(dosyadaCalistir(baglanti, 'ilacCsv', { subeId: 1 }), { code: 'AGIR_IS_COK_BUYUK' });
  const isci = sonIsci();
  agirIs.sinirlar.bayt = bayt;
  assert.ok(Buffer.isBuffer(await dosyadaCalistir(baglanti, 'ilacCsv', { subeId: 1 })));
  assert.equal(sonIsci(), isci, 'iş hatası işçiyi sonlandırmamalı');

  // HTTP 503 kontrolü bitene kadar çalışan işlerin erken tamamlanıp sırayı boşaltmasını önle.
  const orijinalGonder = Worker.prototype.postMessage;
  const bekleyenMesajlar = [];
  let beklet = true;
  t.mock.method(Worker.prototype, 'postMessage', function (...args) {
    if (beklet) {
      bekleyenMesajlar.push([this, args]);
      return;
    }
    return orijinalGonder.apply(this, args);
  });
  const serbestBirak = () => {
    beklet = false;
    for (const [hedef, args] of bekleyenMesajlar.splice(0)) orijinalGonder.apply(hedef, args);
  };

  agirIs.sinirlar.sira = 1;
  const isler = [1, 2, 3].map(() => dosyadaCalistir(baglanti, 'ilacCsv', { subeId: 1 }));
  let tamam = false;
  try {
    assert.deepEqual([agirIs.durum().calisan, agirIs.durum().sira], [2, 1]);
    await assert.rejects(dosyadaCalistir(baglanti, 'ilacCsv', { subeId: 1 }), { code: 'AGIR_IS_SIRA_DOLU', status: 503 });
    const dolu = await getir(STOK_YOLU);
    assert.equal(dolu.status, 503);
    assert.match((await dolu.json()).error, /sırası dolu/);
    tamam = true;
  } finally {
    serbestBirak();
    if (!tamam) await Promise.allSettled(isler);
  }
  for (const sonuc of await Promise.all(isler)) assert.ok(Buffer.isBuffer(sonuc));
});

test('aylık yönetici PDF\'i dosya veritabanında işçide, bellek veritabanında aynı istekte üretilir', async (t) => {
  const bellek = await sunucu(t, baseDb);
  const baglanti = dosyaBaglantisi(t);
  const dosya = await sunucu(t, baglanti, { cerez: bellek.cerez });
  const ay = require('../server/aylikRapor').oncekiAy();
  for (const [getir, isciye] of [[bellek.getir, 0], [dosya.getir, 1]]) {
    const once = agirIs.durum().isciIsi;
    const res = await getir(`/api/aylik-rapor/pdf?ay=${ay}`);
    assert.equal(res.status, 200, JSON.stringify(sonHatalar(1)));
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('content-disposition'), new RegExp(`eczam-yonetici-raporu-${ay}\\.pdf`));
    assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
    assert.equal(agirIs.durum().isciIsi, once + isciye);
  }
  assert.equal((await dosya.getir('/api/aylik-rapor/pdf?ay=2999-01')).status, 400);
});

test('ECZAM_AGIR_ISCI_KIP iş başına, kalıcı 1 ve kalıcı 2 işçi modelini seçer', { timeout: 120000 }, async (t) => {
  const { execFile } = require('node:child_process');
  const { promisify } = require('node:util');
  const dizin = mkdtempSync(path.join(tmpdir(), 'eczam-p12-kip-'));
  t.after(() => rmSync(dizin, { recursive: true, force: true }));
  const dosya = path.join(dizin, 'deneme.db');
  baseDb.prepare('VACUUM INTO ?').run(dosya);
  const betik = `const a = require(${JSON.stringify(require.resolve('../server/agirIs'))});
    (async () => {
      const is = () => a.calistir('ilacCsv', { subeId: 1 });
      await Promise.all([is(), is()]);
      await is();
      await is();
      console.log(JSON.stringify(a.durum()));
      await a.kapat();
    })();`;
  for (const [kip, beklenen] of [
    ['is', { kip: 'is', acilanIsci: 4, bosAgir: 0 }],
    ['1', { kip: 'kalici1', acilanIsci: 2, bosAgir: 1 }],
    ['2', { kip: 'kalici2', acilanIsci: 2, bosAgir: 2 }]
  ]) {
    const { stdout } = await promisify(execFile)(process.execPath, ['--no-warnings', '-e', betik], {
      env: { ...process.env, ECZANEM_DB_PATH: dosya, ECZAM_AGIR_ISCI_KIP: kip }, timeout: 60000
    });
    const durum = JSON.parse(stdout.trim().split('\n').at(-1));
    assert.deepEqual({ kip: durum.kip, acilanIsci: durum.acilanIsci, bosAgir: durum.bosAgir }, beklenen, kip);
    assert.equal(durum.isciIsi, 4);
  }
});

const HIZ_TEKRAR = Math.max(20, Number.parseInt(process.env.ECZAM_HIZ_TEKRAR, 10) || 20);
const HIZ_MUTLAK = process.env.ECZAM_HIZ_MUTLAK === '1';

// Paylaşımlı makinede PR eşikleri gevşektir ve yoklama eşiği boşta auth süresiyle ölçeklenir.
// ECZAM_HIZ_MUTLAK=1 iken planın mutlak hedefleri uygulanır (PDF 500, yoklama 100 ms, RSS 250 MiB).
test('Paket 12: 20.000 ürünlük dosyada aylık PDF ve stok analizi 20 tekrarlı hız bütçesi', { timeout: 600000 }, async (t) => {
  const { diskFiksturuOlustur, ayriSunucuBaslat, ucOlc, istatistik } = require('./hiz-fiksturu');
  const fikstur = await diskFiksturuOlustur();
  let sunucu = null;
  t.after(async () => {
    try {
      if (sunucu) await sunucu.kapat();
    } finally {
      fikstur.temizle();
    }
  });
  sunucu = await ayriSunucuBaslat({ dbYolu: fikstur.dbYolu });
  const { base, cerez, kotaSifirla } = sunucu;
  // RSS test sürecinden değil, ayrı sunucu sürecinden okunur (başka testlerin belleği karışmaz). Süreç tabanı
  // (çalışma zamanı, yüklenen modüller, açık veritabanı) ölçüm öncesi çöp toplamayla alınır; bütçe tabana göre ARTIŞA uygulanır,
  // böylece Node/V8 sürümü ya da işletim sistemi kaynaklı sabit pay bütçeyi oynatmaz. Çöp toplama RSS'i değiştirmiyor
  // (heapUsed ~29 MiB sabit): artış işçilerin ve SQLite önbelleklerinin yerel belleğidir.
  const taban = (await sunucu.bellekOlc()).rss / 1048576;
  const rssler = [];
  const bellekler = [];
  const rssOku = async () => {
    const b = await sunucu.bellekOlc();
    bellekler.push(b);
    rssler.push(b.rss / 1048576);
  };
  const yaz = async () => {
    const res = await fetch(base + '/api/aylik-rapor/ayar', {
      method: 'PUT', headers: { Cookie: cerez, Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ saat: '08:00', aktif: false, adres: `deneme${randomUUID().slice(0, 8)}@ornek.test` })
    });
    assert.equal(res.status, 200);
  };
  // Her örnek ayrı ölçülür; kota her örnekten önce sıfırlanır. İşçi sürerken kasa yoklaması serbest kaldığı için
  // 15 ms aralıklı yoklamalar okuma kotasını doldurabilir.
  const olc = async (yol, hazirla) => {
    const sureler = [];
    const yoklamalar = [];
    const hatalar = [];
    for (let i = 0; i < HIZ_TEKRAR; i++) {
      await kotaSifirla();
      if (hazirla) await hazirla();
      const o = await ucOlc({ base, cerez, yol: typeof yol === 'function' ? yol(i) : yol, tekrar: 1, isinma: i === 0 ? 1 : 0 });
      hatalar.push(...o.hatalar);
      if (o.basari) sureler.push(o.http.min);
      if (o.probe.n) yoklamalar.push(o.probe.max);
      if (i % 5 === 4) await rssOku();
    }
    return { http: istatistik(sureler, { minTekrar: HIZ_TEKRAR }), probe: istatistik(yoklamalar, { minTekrar: 1 }), hatalar };
  };
  const ozet = (s) => (s.olculmedi ? `ölçülmedi (${s.n})` : `${s.ortanca.toFixed(1)} / ${s.p95.toFixed(1)} ms`);

  const temel = await ucOlc({ base, cerez, yol: '/api/auth/me', tekrar: HIZ_TEKRAR, kotaSifirla });
  const probeOlcek = Math.min(3, Math.max(1, (temel.http.ortanca ?? 5) / 5));
  const pdf = await olc('/api/aylik-rapor/pdf');
  const stokYazmaSonrasi = await olc(STOK_YOLU, yaz);
  await yaz();
  const stokSonrakiSayfa = await olc((i) => STOK_YOLU.replace('offset=0', `offset=${(i + 1) * 100}`));
  await rssOku();
  const rss = istatistik(rssler, { minTekrar: 1 });
  t.diagnostic(`temel auth ${ozet(temel.http)} | aylık PDF HTTP ${ozet(pdf.http)}, yoklama ${ozet(pdf.probe)}`);
  t.diagnostic(`stok yazmadan sonra ilk sayfa HTTP ${ozet(stokYazmaSonrasi.http)}, yoklama ${ozet(stokYazmaSonrasi.probe)}`);
  const artis = rss.max - taban;
  // Sıcak aşama: PDF aşamasında önbellekler dolar; stok aşamasındaki örnekler (son 8) dengede kalmalı, sürekli büyümemeli.
  const dengeli = rssler.slice(-8);
  const denge = Math.max(...dengeli) - Math.min(...dengeli);
  t.diagnostic(`stok sonraki sayfa HTTP ${ozet(stokSonrakiSayfa.http)} | RSS taban ${taban.toFixed(1)}, en çok ${rss.max.toFixed(1)} (artış ${artis.toFixed(1)}), son ${rssler.at(-1).toFixed(1)} MiB, son 8 örnek farkı ${denge.toFixed(1)} MiB, heapUsed ${(bellekler.at(-1).heapUsed / 1048576).toFixed(1)} MiB`);

  const asilan = [];
  for (const [ad, s, mutlak, pr] of [
    ['PDF HTTP', pdf.http, 500, 1500],
    ['PDF yoklama', pdf.probe, 100, 100 * probeOlcek],
    ['Stok yazma sonrası HTTP', stokYazmaSonrasi.http, 750, 3000],
    ['Stok yazma sonrası yoklama', stokYazmaSonrasi.probe, 100, 100 * probeOlcek],
    ['Stok sonraki sayfa HTTP', stokSonrakiSayfa.http, 150, 500]
  ]) {
    const sinir = HIZ_MUTLAK ? mutlak : pr;
    if (s.olculmedi) asilan.push(`${ad} ${s.n} ölçüm`);
    else if (s.p95 > sinir) asilan.push(`${ad} p95 ${s.p95.toFixed(1)} ms > ${sinir.toFixed(1)} ms`);
  }
  // Önceki: 15 dk RSS 296 MiB; tek kalıcı işçi ve bir analiz önbelleği bunu sınırsız büyütmemeli.
  // PR: tabana göre artış 560 MiB (yerel Node 24 ~380; CI'da görülen en kötü 659 MiB RSS, tabanı çıkarınca ~535) ve
  // dengeye gelmiş aşamada 96 MiB'den fazla sürekli büyüme yok (yerelde 13-46). Mutlak mod: RSS 250 MiB.
  if (HIZ_MUTLAK) {
    if (rss.max > 250) asilan.push(`RSS ${rss.max.toFixed(1)} MiB > 250 MiB`);
  } else {
    if (artis > 560) asilan.push(`RSS artışı ${artis.toFixed(1)} MiB (taban ${taban.toFixed(1)}) > 560 MiB`);
    if (denge > 96) asilan.push(`RSS dengeye gelmedi: son 8 örnek farkı ${denge.toFixed(1)} MiB > 96 MiB`);
  }
  const hatalar = [...pdf.hatalar, ...stokYazmaSonrasi.hatalar, ...stokSonrakiSayfa.hatalar];
  assert.deepEqual(hatalar, []);
  assert.deepEqual(asilan, []);
});

// Bu test modüldeki havuzu kalıcı olarak kapatır; dosyanın son testi olarak kalmalı.
test('kapanışta sıradaki ve çalışan işler reddedilir, işçiler sonlandırılır ve WAL sıfırlanabilir', async (t) => {
  const baglanti = dosyaBaglantisi(t);
  // Önceki testin deneme ürünleriyle barkod çakışmasın.
  baglanti.exec("UPDATE ilaclar SET barkod = NULL WHERE barkod LIKE '991%'");
  denemeVerisi(baglanti, 2400, 7200, 10, 2, 10);
  const gonderen = t.mock.method(Worker.prototype, 'postMessage');
  await dosyadaCalistir(baglanti, 'ilacCsv', { subeId: 1 });
  const veri = { subeId: 1, gun: 30, bugun: yerelGun() };
  const isler = [1, 2, 3].map(() => dosyadaCalistir(baglanti, 'stokAnalizi', veri));
  assert.equal(agirIs.durum().sira, 1);
  await agirIs.kapat();
  const sonuclar = await Promise.allSettled(isler);
  assert.equal(sonuclar[2].status, 'rejected');
  assert.equal(sonuclar[2].reason.code, 'AGIR_IS_KAPANDI');
  for (const s of sonuclar) {
    if (s.status === 'rejected') assert.equal(s.reason.code, 'AGIR_IS_KAPANDI');
  }
  const isciler = new Set(gonderen.mock.calls.map(({ this: isci }) => isci));
  for (let i = 0; i < 100 && [...isciler].some((isci) => isci.threadId !== -1); i++) await bekle(20);
  assert.ok([...isciler].every((isci) => isci.threadId === -1), 'tüm işçiler kapanmalı');
  assert.deepEqual([agirIs.durum().calisan, agirIs.durum().bosAgir, agirIs.durum().bosHafif], [0, 0, 0]);
  assert.equal(baglanti.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy, 0);
  await assert.rejects(dosyadaCalistir(baglanti, 'ilacCsv', { subeId: 1 }), { code: 'AGIR_IS_KAPANDI' });
});
