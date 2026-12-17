const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { DatabaseSync } = require('node:sqlite');
const { setImmediate: sonrakiTur } = require('node:timers/promises');

const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-olcek-'));
process.env.ECZAM_FATURA_KUYRUK_DIZINI = path.join(gecici, 'kuyruk');
process.env.ECZAM_FATURA_KUYRUK_ESZAMANLI = '2';
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, baseDb, dbContext, SEMA_SURUMU } = require('../server/db');
const { faturalariListele, faturaListeSayfasi } = require('../server/routes/faturalar');
const kuyruk = require('../server/faturaKuyrugu');

const INDEKSLER = ['idx_faturalar_sube_liste_tarih', 'idx_fatura_kalemleri_liste_sayim', 'idx_fatura_kalemleri_liste_sira'];
const faturaEkle = (subeId, no, tarih, olusturma, toplam) => Number(db.prepare(`
  INSERT INTO faturalar (sube_id, kaynak, fatura_no, tarih, olusturma, toplam)
  VALUES (?, 'elle', ?, ?, ?, ?)
`).run(subeId, no, tarih, olusturma, toplam).lastInsertRowid);

let sunucu;
let eczaci;
let ikinciSube;
test.before(async () => {
  ikinciSube = Number(db.prepare('INSERT INTO subeler (ad) VALUES (?)').run('Deneme Şube 2').lastInsertRowid);
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
});
test.after(async () => {
  await kuyruk.bosalinca();
  await sunucu?.kapat();
  fs.rmSync(gecici, { recursive: true, force: true });
});

test('imleç, iki yönde eşit ve boş sıralama değerlerini atlamaz', async () => {
  const gun = '2026-01-01';
  const tarihler = [gun, null, gun, null, null, '2026-01-02', null];
  tarihler.forEach((tarih, i) => faturaEkle(1, `Deneme Imlec ${i}`, tarih, i === 3 || i === 6 ? 'eski' : gun, i % 2 ? null : 10));
  faturaEkle(ikinciSube, 'Deneme Imlec Şube 2', gun, gun, 10);
  for (const sirala of ['tarih', 'toplam', 'kalem']) {
    for (const yon of ['artan', 'azalan']) {
      const filtre = { q: 'Deneme Imlec', sirala, yon };
      const beklenen = faturalariListele(1, filtre).map((f) => f.id);
      const idler = [];
      let imlec;
      for (let tur = 0; tur < 5; tur++) {
        const qs = new URLSearchParams({ ...filtre, sayfali: '1', limit: '2' });
        if (imlec) qs.set('imlec', imlec);
        const yanit = await eczaci.get(`/api/faturalar?${qs}`);
        assert.equal(yanit.status, 200);
        assert.ok(Array.isArray(yanit.data.kayitlar));
        idler.push(...yanit.data.kayitlar.map((f) => f.id));
        imlec = yanit.data.sonraki_imlec;
        if (!imlec) break;
      }
      assert.equal(imlec, null);
      assert.equal(beklenen.length, 7);
      assert.deepEqual(idler, beklenen);
    }
  }
  const ilk = await eczaci.get('/api/faturalar?sayfali=1&limit=2&q=Deneme+Imlec');
  const imlec = ilk.data.sonraki_imlec;
  assert.ok(imlec);
  assert.equal((await eczaci.get(`/api/faturalar?sayfali=1&q=Farkli&imlec=${imlec}`)).status, 400);
  assert.equal((await eczaci.get('/api/faturalar?sayfali=1&imlec=gecersiz')).status, 400);
});

test('uzun fatura satırları istenince yüklenir ve şube sınırı korunur', async () => {
  const id = faturaEkle(1, 'Deneme Uzun', '2026-01-01', '2026-01-01', 10);
  const baskaId = faturaEkle(ikinciSube, 'Deneme Uzun Şube 2', '2026-01-01', '2026-01-01', 10);
  db.prepare(`
    WITH RECURSIVE n(sira) AS (VALUES (1) UNION ALL SELECT sira + 1 FROM n WHERE sira < 101)
    INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi) SELECT ?, sira, 'Deneme Urun ' || sira FROM n
  `).run(id);
  const ozet = await eczaci.get(`/api/faturalar/${id}?kalemler=gerektiginde`);
  assert.equal(ozet.status, 200);
  assert.equal(ozet.data.kalemler_bekliyor, true);
  assert.equal(ozet.data.kalem_sayisi, 101);
  assert.equal(ozet.data.kalemler, undefined);
  const tam = await eczaci.get(`/api/faturalar/${id}`);
  assert.equal(tam.status, 200);
  assert.equal(tam.data.kalemler.length, 101);
  assert.equal(tam.data.kalemler.at(-1).urun_adi, 'Deneme Urun 101');
  assert.equal((await eczaci.get(`/api/faturalar/${baskaId}?kalemler=gerektiginde`)).status, 404);
});

test('taslak hazırlığı ile iki şubenin analizleri aynı kaynak sınırını paylaşır', { timeout: 10000 }, async () => {
  assert.ok(Object.hasOwn(kuyruk.kancalar, 'taslaktanOnce'));
  const kullaniciId = db.prepare("SELECT id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().id;
  const birinci = { id: kullaniciId, sube_id: 1 };
  const ikinci = { id: kullaniciId, sube_id: ikinciSube };
  const ac = (kullanici, kip, belgeSayisi) => kuyruk.isAc({ kullanici, kip, belgeSayisi }).is.id;
  const gonder = (kullanici, isId, sira) => kuyruk.belgeEkle({
    kullanici, isId, sira, ad: `Deneme Belge ${sira}.jpg`,
    veri: Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.from(`deneme-${isId}-${sira}`), Buffer.from([255, 217])])
  });
  const taslak = ac(birinci, 'ayri', 1);
  const bekleyenIlk = ac(birinci, 'otomatik', 2);
  const bekleyenIkinci = ac(ikinci, 'otomatik', 1);
  const taslakBasladi = Promise.withResolvers();
  const cikis = Promise.withResolvers();
  let etkin = 0;
  let tepe = 0;
  const analizSubeleri = [];
  const bekle = async () => {
    etkin++;
    tepe = Math.max(tepe, etkin);
    await cikis.promise;
    etkin--;
  };
  kuyruk.baslat({ taslakYaz: () => ({ error: 'Deneme taslağı' }) });
  kuyruk.kancalar.taslaktanOnce = async () => {
    taslakBasladi.resolve();
    await bekle();
  };
  try {
    gonder(birinci, taslak, 1);
    await taslakBasladi.promise;
    kuyruk.kancalar.analizdenOnce = async (b) => {
      analizSubeleri.push(b.sube_id);
      await bekle();
    };
    gonder(birinci, bekleyenIlk, 1);
    gonder(birinci, bekleyenIlk, 2);
    gonder(ikinci, bekleyenIkinci, 1);
    await sonrakiTur();
    assert.equal(etkin, 2);
    assert.deepEqual(analizSubeleri, [ikinciSube]);
  } finally {
    cikis.resolve();
    await kuyruk.bosalinca();
    kuyruk.kancalar.analizdenOnce = null;
    kuyruk.kancalar.taslaktanOnce = null;
  }
  assert.equal(tepe, 2);
  assert.equal(kuyruk.isDurumu(bekleyenIlk, 1).ozet.okundu, 2);
  assert.equal(kuyruk.isDurumu(bekleyenIkinci, ikinciSube).ozet.okundu, 1);
  let sorguSayisi = 0;
  const liste = dbContext.run({
    prepare(sql) {
      sorguSayisi++;
      return baseDb.prepare(sql);
    }
  }, () => kuyruk.isListesi(1));
  assert.equal(liste.length, 2);
  assert.equal(sorguSayisi, 3);
  for (const o of liste) assert.deepEqual(o, kuyruk.isDurumu(o.is.id, 1));
  assert.equal(kuyruk.isDurumu(bekleyenIkinci, 1), null);
});

test('sürüm 10 veritabanı açılışta indeksleri ekler ve eski faturayı korur', () => {
  const dosya = path.join(gecici, 'sema-10.db');
  const ac = () => execFileSync(process.execPath, ['-e', "require('./server/db').baseDb.close()"], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, ECZANEM_DB_PATH: dosya }
  });
  ac();
  const eski = new DatabaseSync(dosya);
  try {
    eski.exec(INDEKSLER.map((ad) => `DROP INDEX ${ad};`).join('\n'));
    eski.exec("INSERT INTO faturalar (sube_id, kaynak, fatura_no) VALUES (1, 'elle', 'Deneme Eski Fatura'); PRAGMA user_version = 10;");
  } finally {
    eski.close();
  }
  ac();
  const yeni = new DatabaseSync(dosya);
  try {
    assert.ok(SEMA_SURUMU > 10);
    assert.equal(yeni.prepare('PRAGMA user_version').get().user_version, SEMA_SURUMU);
    const indeks = yeni.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?");
    for (const ad of INDEKSLER) assert.ok(indeks.get(ad), ad);
    assert.equal(yeni.prepare("SELECT COUNT(*) AS n FROM faturalar WHERE fatura_no = 'Deneme Eski Fatura'").get().n, 1);
  } finally {
    yeni.close();
  }
});

function sureleriOlc(oku) {
  for (let i = 0; i < 5; i++) oku();
  const olcumler = [];
  for (let i = 0; i < 24; i++) {
    const once = performance.now();
    oku();
    olcumler.push(performance.now() - once);
  }
  olcumler.sort((a, b) => a - b);
  return {
    olcum: olcumler.length, ortanca_ms: (olcumler[11] + olcumler[12]) / 2,
    p95_ms: olcumler[Math.ceil(olcumler.length * 0.95) - 1]
  };
}

function sorguPlaniniAl(oku) {
  const plan = [];
  const izlenen = {
    prepare(sql) {
      const ifade = baseDb.prepare(sql);
      return { all: (...p) => {
        plan.push(...baseDb.prepare('EXPLAIN QUERY PLAN ' + sql).all(...p).map((s) => s.detail));
        return ifade.all(...p);
      } };
    }
  };
  return { sonuc: dbContext.run(izlenen, oku), plan };
}

test('10.000 belge, 100.000 kalem ve 1.000 tedarikçiyle liste ortanca/p95 ve sorgu planı', (t) => {
  db.exec('SAVEPOINT fatura_olcek');
  try {
    const oncekiId = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM faturalar').get().id;
    db.exec(`
      CREATE TEMP TABLE fatura_olcek_no (n INTEGER PRIMARY KEY);
      WITH RECURSIVE sayilar(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM sayilar WHERE n < 10000)
      INSERT INTO fatura_olcek_no SELECT n FROM sayilar;
      INSERT INTO tedarikciler (firma_adi)
        SELECT 'Deneme Tedarikci ' || n FROM fatura_olcek_no WHERE n <= 1000;
      INSERT INTO faturalar (sube_id, kaynak, tedarikci_ad, fatura_no, tarih, toplam)
        SELECT 1, 'elle', 'Deneme Tedarikci ' || (1 + n % 1000), 'Deneme Olcek ' || n,
          date('2030-12-01', '+' || (n % 30) || ' days'), 10 + n % 100 FROM fatura_olcek_no;
    `);
    db.prepare(`
      INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_kaynak)
      SELECT f.id, n.n, 'Deneme Urun ' || n.n, CASE WHEN n.n % 2 = 0 THEN 'hafiza' END
      FROM faturalar f CROSS JOIN fatura_olcek_no n WHERE f.id > ? AND n.n <= 10
    `).run(oncekiId);
    const sorgu = { bas: '2030-12-01', bit: '2030-12-31', limit: '50' };
    const eskiOku = () => faturalariListele(1, sorgu);
    const yeniOku = () => faturaListeSayfasi(1, sorgu);
    db.exec('SAVEPOINT fatura_olcek_once');
    let beklenen;
    let once;
    let eskiPlan;
    try {
      db.exec(INDEKSLER.map((ad) => `DROP INDEX ${ad};`).join('\n'));
      ({ sonuc: beklenen, plan: eskiPlan } = sorguPlaniniAl(eskiOku));
      once = sureleriOlc(eskiOku);
    } finally {
      db.exec('ROLLBACK TO fatura_olcek_once; RELEASE fatura_olcek_once');
    }
    const ilk = yeniOku();
    const sonra = sureleriOlc(yeniOku);
    t.diagnostic(JSON.stringify({
      senaryo: 'İlk 50 fatura, sunucu SQL ve yanıt nesnesi, 5 ısınma turu',
      veri: { fatura: 10000, kalem: 100000, tedarikci: 1000 },
      ortam: { node: process.version, sqlite: db.prepare('SELECT sqlite_version() AS v').get().v, sistem: os.platform(),
        mimari: os.arch(), islemci: os.cpus()[0]?.model, ram_mib: Math.round(os.totalmem() / 1048576), veritabani: ':memory:' },
      once, sonra
    }));
    assert.deepEqual(ilk.kayitlar, beklenen.map((kayit) => ({ ...kayit })));
    assert.equal(ilk.kayitlar[0].kalem_sayisi, 10);
    assert.equal(ilk.kayitlar[0].hafiza_kalem, 5);
    const { sonuc: sonraki, plan } = sorguPlaniniAl(() => faturaListeSayfasi(1, { ...sorgu, imlec: ilk.sonraki_imlec }));
    t.diagnostic(JSON.stringify({ eski_ilk_sayfa_plani: eskiPlan, imlec_sorgu_plani: plan }));
    assert.equal(sonraki.kayitlar.length, 50);
    assert.ok(plan.some((s) => s.includes('idx_faturalar_sube_liste_tarih')));
    assert.ok(plan.some((s) => s.includes('idx_fatura_kalemleri_liste_sayim')));
    assert.ok(plan.every((s) => !s.includes('TEMP B-TREE')));
  } finally {
    db.exec('ROLLBACK TO fatura_olcek; RELEASE fatura_olcek');
  }
});
