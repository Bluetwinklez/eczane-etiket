const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');

const {
  istatistik,
  bosDiskDbOlustur,
  diskFiksturuOlustur
} = require('./hiz-fiksturu');

const MUTLAK_ESIK = process.env.ECZAM_HIZ_MUTLAK === '1';
const TEKRAR = Math.max(MUTLAK_ESIK ? 20 : 2, Number.parseInt(process.env.ECZAM_ACILIS_TEKRAR, 10) || 2);

function surecYasiyorMu(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code !== 'ESRCH';
  }
}

function acilisOzetiniYaz(t, ad, ozet) {
  const sure = ozet.olculmedi
    ? 'ortanca ve p95 için en az 20 tekrar gerekir'
    : `ortanca ${ozet.ortanca.toFixed(1)} ms / p95 ${ozet.p95.toFixed(1)} ms`;
  t.diagnostic(`${ad} (n=${ozet.n}) | ${sure}`);
}

function acilisCocugu() {
  require('../server/ortamDosyasi').yukle = () => [];
  const olcumler = {};
  const partiler = require('../server/partiler');
  const statik = require('../server/statik');
  const esitle = partiler.partileriEsitle;
  const statikSunucu = statik.statikSunucu;
  partiler.partileriEsitle = (...args) => {
    const baslangic = performance.now();
    const sonuc = esitle(...args);
    olcumler.partiMs = performance.now() - baslangic;
    return sonuc;
  };
  statik.statikSunucu = () => {
    const baslangic = performance.now();
    const router = statikSunucu({ manifestYolu: process.argv[3] });
    olcumler.statikMs = performance.now() - baslangic;
    return router;
  };
  const app = require('../server/app');
  const dinle = app.listen.bind(app);
  app.listen = (_port, geriCagir) => {
    const server = dinle(0, '127.0.0.1', (hata) => {
      if (hata) throw hata;
      geriCagir();
      olcumler.asistanYuklu = Boolean(require.cache[require.resolve('../server/routes/asistan')]);
      olcumler.faturalarYuklu = Boolean(require.cache[require.resolve('../server/routes/faturalar')]);
      process.send({ adres: server.address(), olcumler });
    });
    return server;
  };
  require('../server/index');
}

function acilisSureciBaslat(dizin, dbYolu, manifestYolu) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([ad]) =>
    /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|SYSTEMDRIVE|USERPROFILE)$/i.test(ad)));
  const cocuk = fork(__filename, ['--acilis-olc', manifestYolu ?? ''], {
    cwd: dizin,
    execArgv: ['--no-warnings=ExperimentalWarning'],
    env: { ...env, PORT: '0', ECZAM_HTTPS: '0', ECZANEM_DB_PATH: dbYolu, ECZANEM_YEDEK_DIZINI: path.join(dizin, 'yedekler'), ECZANEM_SAAT_FARKI: '3' },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc']
  });
  let stderr = '';
  cocuk.stderr.on('data', parca => { stderr = (stderr + parca).slice(-2000); });
  const cikis = new Promise(resolve => cocuk.once('close', (...durum) => resolve(durum)));
  return { cocuk, cikis, stderrOku: () => stderr };
}

async function sunucuAcVeTemizle({ dbKaynakYolu = null, manifestYolu, hazirlikKontrolu, zamanAsimiMs = 30000 } = {}) {
  const { dizin, dbYolu, temizle } = bosDiskDbOlustur('eczam-acilis-');
  let cocuk;
  let cikis;
  try {
    if (dbKaynakYolu) fs.copyFileSync(dbKaynakYolu, dbYolu);
    const baslangic = performance.now();
    const surec = acilisSureciBaslat(dizin, dbYolu, manifestYolu);
    ({ cocuk, cikis } = surec);
    const [{ adres, olcumler }] = await Promise.race([
      once(cocuk, 'message', { signal: AbortSignal.timeout(zamanAsimiMs) }),
      cikis.then(([kod, sinyal]) => { throw new Error(`Süreç kapandı (${kod ?? sinyal}): ${surec.stderrOku()}`); })
    ]);
    assert.equal(adres.address, '127.0.0.1', 'Açılış sunucusu yalnızca döngü adresini dinlemeli');
    const res = await fetch(`http://127.0.0.1:${adres.port}/api/health`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(zamanAsimiMs)
    });
    assert.equal(res.status, 200, '/api/health 200 dönmeli');
    const healthGovde = await res.json();
    const acilisMs = performance.now() - baslangic;
    assert.equal(healthGovde?.ok, true, '/api/health ok: true donmeli');
    assert.equal(healthGovde?.uygulama, 'eczam', '/api/health uygulama: eczam donmeli');
    assert.equal(olcumler.asistanYuklu, false, 'asistan rotası açılış yolunda yüklenmemeli');
    assert.equal(olcumler.faturalarYuklu, true, 'ilk fatura isteği modül yükleme süresince kasayı bekletmemeli');
    await hazirlikKontrolu?.(`http://127.0.0.1:${adres.port}`, dbYolu);

    // Temiz kapanis: server/index.js 250 ms aralikla cwd/data/durdur.bayrak okur
    const bayrakDizin = path.join(dizin, 'data');
    fs.mkdirSync(bayrakDizin, { recursive: true });
    fs.writeFileSync(path.join(bayrakDizin, 'durdur.bayrak'), 'dur');

    const kapatmaBaslangic = performance.now();
    const zorla = setTimeout(() => {
      if (cocuk.exitCode === null) cocuk.kill();
    }, 6000);
    zorla.unref();
    try {
      const [cikisKodu] = await cikis;
      assert.equal(cikisKodu, 0, `Sunucu temiz kapanmalıydı (çıkış=${cikisKodu}): ${surec.stderrOku()}`);
    } finally {
      clearTimeout(zorla);
    }
    const kapanisMs = performance.now() - kapatmaBaslangic;

    assert.equal(fs.readFileSync(path.join(bayrakDizin, 'durdur.bayrak'), 'utf8'), 'kapandi');
    assert.equal(surecYasiyorMu(cocuk.pid), false, `Sunucu süreci (pid=${cocuk.pid}) kapanış sonrası hâlâ yaşıyor`);

    return { acilisMs, kapanisMs, ...olcumler };
  } finally {
    if (cocuk?.pid && cocuk.exitCode === null && cocuk.signalCode === null) cocuk.kill();
    await cikis;
    temizle();
    assert.equal(fs.existsSync(dizin), false, 'Acilis testinin gecici dizini temizlenmeli');
  }
}

function semaBaglantisiniAc(dbYolu) {
  const dbModulu = require.resolve('../server/db');
  const oncekiYol = process.env.ECZANEM_DB_PATH;
  process.env.ECZANEM_DB_PATH = dbYolu;
  try {
    return require(dbModulu).baseDb;
  } finally {
    delete require.cache[dbModulu];
    if (oncekiYol === undefined) delete process.env.ECZANEM_DB_PATH;
    else process.env.ECZANEM_DB_PATH = oncekiYol;
  }
}

if (process.argv[2] === '--acilis-olc') acilisCocugu();

if (process.argv[2] !== '--acilis-olc') test('bos ve buyuk dosya veritabani ile sunucu acilisi 200 hazirlik noktasi ve surec temizligini dogrular', { timeout: 600000 }, async (t) => {
  const fikstur = await diskFiksturuOlustur();
  const manifestYolu = path.join(fikstur.dizin, 'statik-manifest.json');
  const { statikManifestiYaz } = require('../server/statik');
  const bosSureler = [];
  const buyukSureler = [];
  try {
    statikManifestiYaz(manifestYolu);
    for (let i = 0; i < TEKRAR; i++) bosSureler.push(await sunucuAcVeTemizle({ manifestYolu }));
    for (let i = 0; i < TEKRAR; i++) {
      buyukSureler.push(await sunucuAcVeTemizle({ dbKaynakYolu: fikstur.dbYolu, manifestYolu }));
    }
  } finally {
    fikstur.temizle();
    assert.equal(fs.existsSync(fikstur.dizin), false, 'Buyuk acilis fikstur dizini temizlenmeli');
  }
  const ozetle = (sureler, alan) => istatistik(sureler.map(olcum => olcum[alan]));
  const bosOzet = ozetle(bosSureler, 'acilisMs');
  const buyukOzet = ozetle(buyukSureler, 'acilisMs');
  const statikOzet = ozetle(buyukSureler, 'statikMs');
  const partiOzet = ozetle(buyukSureler, 'partiMs');
  acilisOzetiniYaz(t, 'Boş DB açılış', bosOzet);
  acilisOzetiniYaz(t, 'Büyük DB açılış', buyukOzet);
  acilisOzetiniYaz(t, 'Büyük DB statik', statikOzet);
  acilisOzetiniYaz(t, 'Büyük DB parti', partiOzet);

  for (const ozet of [bosOzet, buyukOzet, statikOzet, partiOzet]) assert.equal(ozet.n, TEKRAR);

  const raporYolu = process.env.ECZAM_ACILIS_RAPOR_DOSYASI;
  if (raporYolu) {
    fs.mkdirSync(path.dirname(raporYolu), { recursive: true });
    fs.writeFileSync(raporYolu, JSON.stringify({
      tarih: new Date().toISOString(),
      mutlakEsik: MUTLAK_ESIK,
      tekrar: TEKRAR,
      bos: bosOzet,
      buyuk: buyukOzet,
      statik: statikOzet,
      parti: partiOzet
    }, null, 2));
  }

  if (MUTLAK_ESIK) {
    const asilanEsikler = [
      [bosOzet, 1500, 'Boş DB açılış'], [buyukOzet, 2500, 'Büyük DB açılış'],
      [statikOzet, 75, 'Büyük DB statik'], [partiOzet, 100, 'Büyük DB parti']
    ]
      .filter(([ozet, esik]) => ozet.p95 > esik)
      .map(([ozet, esik, ad]) => `${ad} p95 ${ozet.p95.toFixed(1)} ms > ${esik} ms`);
    assert.deepEqual(asilanEsikler, []);
  } else if (TEKRAR < 20) {
    assert.equal(bosOzet.olculmedi, true);
    assert.equal(buyukOzet.olculmedi, true);
  }
});

if (process.argv[2] !== '--acilis-olc') {
  test('şema sürümü yalnız başarılı göçte kaydedilir ve sonraki açılışta eski veriler tekrar taranmaz', (t) => {
    const { dbYolu, temizle } = bosDiskDbOlustur('eczam-sema-');
    t.after(temizle);
    const exec = DatabaseSync.prototype.exec;
    const hatali = t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
      if (sql.includes('CREATE TABLE IF NOT EXISTS veri_aktarimlari')) throw new Error('Deneme göç hatası');
      return exec.call(this, sql);
    });
    assert.throws(() => semaBaglantisiniAc(dbYolu), /Deneme göç hatası/);
    hatali.mock.restore();
    const vt = new DatabaseSync(dbYolu);
    try {
      assert.equal(vt.prepare('PRAGMA user_version').get().user_version, 0);
      assert.equal(vt.prepare("SELECT name FROM sqlite_schema WHERE name = 'subeler'").get(), undefined);
    } finally {
      vt.close();
    }
    semaBaglantisiniAc(dbYolu).close();
    const prepare = DatabaseSync.prototype.prepare;
    t.mock.method(DatabaseSync.prototype, 'prepare', function (sql) {
      assert.doesNotMatch(sql, /table_info|GROUP BY sube_id, lower|UPDATE ilaclar SET (ad|kategori) =/i);
      return prepare.call(this, sql);
    });
    const db = semaBaglantisiniAc(dbYolu);
    try {
      assert.ok(db.prepare('PRAGMA user_version').get().user_version > 0);
      assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
      assert.ok(db.prepare('SELECT 1 FROM subeler').get());
    } finally {
      db.close();
    }
  });

  test('eski sipariş şeması teslim edilmiş kayıtları ve bağlı kalemleri koruyarak yükseltilir', (t) => {
    const { dbYolu, temizle } = bosDiskDbOlustur('eczam-eski-sema-');
    t.after(temizle);
    const vt = semaBaglantisiniAc(dbYolu);
    try {
      const sql = vt.prepare("SELECT sql FROM sqlite_schema WHERE name = 'siparisler'").get().sql;
      vt.exec(`
        PRAGMA foreign_keys = OFF;
        DROP TABLE siparisler;
        ${sql.replace("'kismi_teslim', ", '')};
        ALTER TABLE siparis_kalemleri DROP COLUMN teslim_alinan;
        INSERT INTO siparisler (id, tedarikci_id, sube_id, durum) VALUES (27, 1, 1, 'teslim_alindi');
        INSERT INTO siparis_kalemleri (siparis_id, ilac_id, ilac_adi, istenen_adet) VALUES (27, 1, 'Deneme Urun 1', 4);
        PRAGMA user_version = 0;
      `);
    } finally {
      vt.close();
    }
    const db = semaBaglantisiniAc(dbYolu);
    try {
      assert.equal(db.prepare('SELECT durum FROM siparisler WHERE id = 27').get().durum, 'teslim_alindi');
      assert.equal(db.prepare('SELECT teslim_alinan FROM siparis_kalemleri WHERE siparis_id = 27').get().teslim_alinan, 4);
      db.exec("UPDATE siparisler SET durum = 'kismi_teslim' WHERE id = 27");
      assert.equal(db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'siparisler'").get().seq, 27);
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    } finally {
      db.close();
    }
  });

  test('daha yeni şemalı veritabanı açılış bakımı çalıştırılmadan reddedilir', (t) => {
    const { dbYolu, temizle } = bosDiskDbOlustur('eczam-yeni-sema-');
    t.after(temizle);
    const vt = semaBaglantisiniAc(dbYolu);
    const surum = vt.prepare('PRAGMA user_version').get().user_version;
    vt.exec(`PRAGMA user_version = ${surum + 1}`);
    vt.close();

    const prepare = DatabaseSync.prototype.prepare;
    t.mock.method(DatabaseSync.prototype, 'prepare', function (sql) {
      assert.doesNotMatch(sql, /DELETE FROM veri_aktarim_kayitlari/);
      return prepare.call(this, sql);
    });
    assert.throws(() => semaBaglantisiniAc(dbYolu), /veritabanı şeması.*daha yeni/i);
  });

  test('paket manifesti içerikleri tekrar okumaz ve yarım güncellemede canlı özete döner', (t) => {
    const { dizin, temizle } = bosDiskDbOlustur('eczam-statik-');
    t.after(temizle);
    const kok = path.join(dizin, 'public');
    const manifestYolu = path.join(dizin, 'statik-manifest.json');
    const { statikManifestiYaz, statikSunucu, surumHesapla } = require('../server/statik');
    const js = path.join(kok, 'js', 'app.js');
    fs.mkdirSync(path.dirname(js), { recursive: true });
    fs.mkdirSync(path.join(kok, 'css'));
    fs.writeFileSync(js, 'const x = 1;');
    const kurulumDamgasi = Math.floor(Date.now() / 2000) * 2;
    fs.utimesSync(js, kurulumDamgasi, kurulumDamgasi + 0.5);
    for (const ad of ['index.html', 'login.html']) {
      fs.writeFileSync(path.join(kok, ad), '<script src="js/app.js"></script>');
    }
    const ac = () => statikSunucu({ kok, manifestYolu }).surum;
    const ilkSurum = surumHesapla(kok);
    assert.equal(ac(), ilkSurum, 'eski kurulumda manifest olmayabilir');
    statikManifestiYaz(manifestYolu, kok, { kurulumIcin: true });
    assert.equal(fs.statSync(js).mtimeMs, kurulumDamgasi * 1000, 'paket damgası kurulumda değişmemeli');
    const oku = t.mock.method(fs, 'readFileSync');
    assert.equal(ac(), ilkSurum);
    assert.equal(oku.mock.calls.some(({ arguments: [yol] }) => yol === js), false);
    oku.mock.restore();

    fs.writeFileSync(js, 'const x = 2;');
    fs.utimesSync(js, kurulumDamgasi, kurulumDamgasi + 1);
    const guncelSurum = surumHesapla(kok);
    assert.notEqual(guncelSurum, ilkSurum);
    assert.equal(ac(), guncelSurum, 'aynı boyuttaki yeni içerik eski sürümü almamalı');
    statikManifestiYaz(manifestYolu, kok);
    fs.writeFileSync(path.join(kok, 'css', 'yeni.css'), 'body {}');
    assert.notEqual(ac(), guncelSurum, 'yeni dosya manifesti geçersiz kılmalı');
    fs.writeFileSync(manifestYolu, '{"sema":');
    assert.equal(ac(), surumHesapla(kok));
  });

  test('yuvarlama sınırındaki farklı içerik eski manifest sürümünü kullanmaz', (t) => {
    const { dizin, temizle } = bosDiskDbOlustur('eczam-statik-');
    t.after(temizle);
    const { statikManifestiYaz, statikSunucu, surumHesapla } = require('../server/statik');
    const manifestYolu = path.join(dizin, 'manifest.json');
    const js = path.join(dizin, 'js', 'app.js');
    fs.mkdirSync(path.dirname(js));
    fs.mkdirSync(path.join(dizin, 'css'));
    fs.writeFileSync(path.join(dizin, 'index.html'), '<script src="js/app.js"></script>');
    fs.writeFileSync(path.join(dizin, 'login.html'), '<script src="js/app.js"></script>');
    const damga = Math.floor(Date.now() / 2000) * 2;
    fs.writeFileSync(js, 'const x = 1;');
    fs.utimesSync(js, damga, damga + 0.5);
    statikManifestiYaz(manifestYolu, dizin);
    const eskiSurum = surumHesapla(dizin);
    fs.writeFileSync(js, 'const x = 2;');
    fs.utimesSync(js, damga, damga);
    const surum = statikSunucu({ kok: dizin, manifestYolu }).surum;
    assert.notEqual(surum, eskiSurum);
    assert.equal(surum, surumHesapla(dizin));
  });

  test('eski stoklar sağlık yanıtından önce yalnız fark bulunan şubelerde FEFO ile eşitlenir', async (t) => {
    const fikstur = await diskFiksturuOlustur({ urun: 0, musteri: 0, satis: 0, satisKalemi: 0, fatura: 0, faturaKalemi: 0, tedarikci: 0 });
    t.after(fikstur.temizle);
    const manifestYolu = path.join(fikstur.dizin, 'statik-manifest.json');
    const { statikManifestiYaz, surumHesapla } = require('../server/statik');
    const vt = new DatabaseSync(fikstur.dbYolu);
    const ilacId = Number(vt.prepare("INSERT INTO ilaclar (ad, skt) VALUES ('Deneme Urun 1', '2032-01-01')").run().lastInsertRowid);
    const subeEkle = vt.prepare('INSERT INTO subeler (ad) VALUES (?)');
    const eksikSube = Number(subeEkle.run('Deneme Sube 1').lastInsertRowid);
    const fazlaSube = Number(subeEkle.run('Deneme Sube 2').lastInsertRowid);
    const esitSube = Number(subeEkle.run('Deneme Sube 3').lastInsertRowid);
    const stok = vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)');
    const parti = vt.prepare('INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, miktar, giris_miktari) VALUES (?, ?, ?, ?, ?, ?)');
    stok.run(ilacId, eksikSube, 7);
    stok.run(ilacId, fazlaSube, 6);
    stok.run(ilacId, esitSube, 4);
    parti.run(ilacId, fazlaSube, 'GEC', '2031-01-01', 3, 3);
    parti.run(ilacId, fazlaSube, 'ERKEN', '2030-01-01', 2, 2);
    parti.run(ilacId, fazlaSube, 'AYNI-SKT', '2030-01-01', 3, 3);
    parti.run(ilacId, fazlaSube, 'SKTSIZ', null, 2, 2);
    parti.run(ilacId, esitSube, 'ESIT', '2030-01-01', 4, 4);
    vt.exec(`
      CREATE TRIGGER deneme_esit_parti BEFORE UPDATE ON ilac_partileri
      WHEN OLD.sube_id = ${esitSube}
      BEGIN SELECT RAISE(ABORT, 'Eşit partiye yazıldı'); END;
    `);
    try {
      for (const hataTuru of ['ABORT', 'ROLLBACK']) {
        await t.test(`${hataTuru} ilk hatayı bildirir ve kısmi stok yazmaz`, async () => {
          vt.exec(`
            CREATE TRIGGER deneme_parti_hatasi BEFORE UPDATE OF miktar ON ilac_partileri
            WHEN OLD.parti_no = 'AYNI-SKT'
            BEGIN SELECT RAISE(${hataTuru}, 'Deneme parti hatası'); END;
          `);
          const { cocuk, cikis, stderrOku } = acilisSureciBaslat(fikstur.dizin, fikstur.dbYolu, manifestYolu);
          try {
            const [kod] = await Promise.race([
              cikis,
              once(cocuk, 'message', { signal: AbortSignal.timeout(30000) })
            ]);
            assert.equal(kod, 1);
            assert.match(stderrOku(), /Deneme parti hatası/);
            assert.equal(vt.prepare("SELECT miktar FROM ilac_partileri WHERE parti_no = 'ERKEN'").get().miktar, 2);
            assert.equal(vt.prepare('SELECT COUNT(*) AS n FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ?').get(ilacId, eksikSube).n, 0);
          } finally {
            if (cocuk.exitCode === null && cocuk.signalCode === null) cocuk.kill();
            await cikis;
            vt.exec('DROP TRIGGER deneme_parti_hatasi');
          }
        });
      }
      vt.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    } finally {
      vt.close();
    }
    statikManifestiYaz(manifestYolu);
    await sunucuAcVeTemizle({
      dbKaynakYolu: fikstur.dbYolu,
      manifestYolu,
      async hazirlikKontrolu(base, dbYolu) {
        const saglikDb = new DatabaseSync(dbYolu, { readOnly: true });
        try {
          const satirlar = saglikDb.prepare(`
            SELECT sube_id, parti_no, skt, miktar, giris_miktari, kaynak
            FROM ilac_partileri WHERE ilac_id = ? ORDER BY sube_id, id
          `).all(ilacId).map(Object.values);
          assert.deepEqual(satirlar, [
            [eksikSube, null, '2032-01-01', 7, 7, 'acilis'],
            [fazlaSube, 'GEC', '2031-01-01', 3, 3, null],
            [fazlaSube, 'ERKEN', '2030-01-01', 0, 2, null],
            [fazlaSube, 'AYNI-SKT', '2030-01-01', 1, 3, null],
            [fazlaSube, 'SKTSIZ', null, 2, 2, null],
            [esitSube, 'ESIT', '2030-01-01', 4, 4, null]
          ]);
        } finally {
          saglikDb.close();
        }
        const surum = surumHesapla();
        for (const yol of ['/', '/login.html']) {
          const res = await fetch(base + yol);
          assert.equal(res.status, 200);
          assert.equal(res.headers.get('cache-control'), 'no-cache');
          assert.match(await res.text(), new RegExp(`(?:js|css)/[^"]+\\?v=${surum}"`));
        }
        for (const [sorgu, onbellek] of [[`?v=${surum}`, 'public, max-age=31536000, immutable'], ['', 'no-cache']]) {
          const res = await fetch(`${base}/js/app.js${sorgu}`);
          assert.equal(res.status, 200);
          assert.equal(res.headers.get('cache-control'), onbellek);
          await res.arrayBuffer();
        }
      }
    });
  });
}
