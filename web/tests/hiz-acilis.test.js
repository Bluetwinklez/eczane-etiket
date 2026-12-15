const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const express = require('express');
const { once } = require('node:events');

const {
  istatistik,
  bosDiskDbOlustur,
  testCocuguBaslat,
  diskFiksturuOlustur
} = require('./hiz-fiksturu');
const { statikSunucu, surumHesapla, manifestYaz } = require('../server/statik');

const MUTLAK_ESIK = process.env.ECZAM_HIZ_MUTLAK === '1';
const TEKRAR = Math.max(MUTLAK_ESIK ? 20 : 2, Number.parseInt(process.env.ECZAM_ACILIS_TEKRAR, 10) || 2);
const WEB_KOK = path.resolve(__dirname, '..');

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
  t.diagnostic(`${ad} DB açılış (n=${ozet.n}) | ${sure}`);
}

async function sunucuAcVeTemizle({ dbKaynakYolu = null, zamanAsimiMs = 30000 } = {}) {
  const { dizin, dbYolu, temizle } = bosDiskDbOlustur('eczam-acilis-');
  let surec;
  try {
    if (dbKaynakYolu) fs.copyFileSync(dbKaynakYolu, dbYolu);
    const baslangic = performance.now();
    surec = testCocuguBaslat('--acilis', dbYolu);
    const { cocuk, cikis, mesajBekle, stderrOku } = surec;
    const { adres } = await mesajBekle('dinliyor', null, zamanAsimiMs);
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
      assert.equal(cikisKodu, 0, `Sunucu temiz kapanmalıydı (çıkış=${cikisKodu}): ${stderrOku()}`);
    } finally {
      clearTimeout(zorla);
    }
    const kapanisMs = performance.now() - kapatmaBaslangic;

    assert.equal(fs.readFileSync(path.join(bayrakDizin, 'durdur.bayrak'), 'utf8'), 'kapandi');
    assert.equal(surecYasiyorMu(cocuk.pid), false, `Sunucu süreci (pid=${cocuk.pid}) kapanış sonrası hâlâ yaşıyor`);

    return { acilisMs, kapanisMs, healthGovde };
  } finally {
    await surec?.sonlandir();
    temizle();
    assert.equal(fs.existsSync(dizin), false, 'Acilis testinin gecici dizini temizlenmeli');
  }
}

test('bos ve buyuk dosya veritabani ile sunucu acilisi 200 hazirlik noktasi ve surec temizligini dogrular', { timeout: 600000 }, async (t) => {
  const bosSureler = [];
  for (let i = 0; i < TEKRAR; i++) {
    const { acilisMs } = await sunucuAcVeTemizle();
    bosSureler.push(acilisMs);
  }
  const bosOzet = istatistik(bosSureler);
  acilisOzetiniYaz(t, 'Boş', bosOzet);

  const fikstur = await diskFiksturuOlustur();
  const buyukSureler = [];
  try {
    for (let i = 0; i < TEKRAR; i++) {
      const { acilisMs } = await sunucuAcVeTemizle({ dbKaynakYolu: fikstur.dbYolu });
      buyukSureler.push(acilisMs);
    }
  } finally {
    fikstur.temizle();
    assert.equal(fs.existsSync(fikstur.dizin), false, 'Buyuk acilis fikstur dizini temizlenmeli');
  }
  const buyukOzet = istatistik(buyukSureler);
  acilisOzetiniYaz(t, 'Büyük', buyukOzet);

  assert.equal(bosOzet.n, TEKRAR);
  assert.equal(buyukOzet.n, TEKRAR);

  const raporYolu = process.env.ECZAM_ACILIS_RAPOR_DOSYASI;
  if (raporYolu) {
    fs.mkdirSync(path.dirname(raporYolu), { recursive: true });
    fs.writeFileSync(raporYolu, JSON.stringify({
      tarih: new Date().toISOString(),
      mutlakEsik: MUTLAK_ESIK,
      tekrar: TEKRAR,
      bos: bosOzet,
      buyuk: buyukOzet
    }, null, 2));
  }

  if (MUTLAK_ESIK) {
    const asilanEsikler = [[bosOzet, 1500, 'Boş'], [buyukOzet, 2500, 'Büyük']]
      .filter(([ozet, esik]) => ozet.p95 > esik)
      .map(([ozet, esik, ad]) => `${ad} DB açılış p95 ${ozet.p95.toFixed(1)} ms > ${esik} ms`);
    assert.deepEqual(asilanEsikler, []);
  } else if (TEKRAR < 20) {
    assert.equal(bosOzet.olculmedi, true);
    assert.equal(buyukOzet.olculmedi, true);
  }
});

test('statik manifest surum basliklarini korur, yarim guncellemede canli hesaba duser ve 75 ms butcesinde kalir', async (t) => {
  const { dizin, temizle } = bosDiskDbOlustur('eczam-statik-manifest-');
  try {
    const manifestYolu = path.join(dizin, 'statik-manifest.json');
    const yazilan = manifestYaz({ manifestYolu });
    const beklenenSurum = surumHesapla();
    assert.equal(yazilan.surum, beklenenSurum, 'Manifest surumu canli hesapla eslesmeli');
    assert.ok(yazilan.dosyaSayisi > 0, 'Manifest dosya listesi bos olmamali');

    // 20 tekrar manifestli acilis hizi (hedef <= 75 ms)
    const sureler = [];
    let sonRouter;
    for (let i = 0; i < 20; i++) {
      const bas = performance.now();
      sonRouter = statikSunucu({ manifestYolu });
      sureler.push(performance.now() - bas);
    }
    const ozet = istatistik(sureler);
    t.diagnostic(`Statik manifestli açılış (n=20) | ortanca ${ozet.ortanca.toFixed(1)} ms / p95 ${ozet.p95.toFixed(1)} ms`);
    assert.equal(sonRouter.manifestKullanildi, true, 'Gecerli manifest kullanilmali');
    assert.equal(sonRouter.surum, beklenenSurum);
    assert.ok(ozet.p95 <= 75, `Manifestli statik acilis p95 ${ozet.p95.toFixed(1)} ms > 75 ms`);

    // HTTP surum ve onbellek basliklari dogrulamasi
    const testApp = express();
    testApp.use(sonRouter);
    const server = testApp.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      const ana = await fetch(`${base}/`);
      assert.equal(ana.status, 200);
      assert.equal(ana.headers.get('cache-control'), 'no-cache');
      const anaHtml = await ana.text();
      assert.ok(anaHtml.includes(`?v=${beklenenSurum}"`), 'index.html surumlu varlik baglantisi icermeli');

      const giris = await fetch(`${base}/login.html`);
      assert.equal(giris.status, 200);
      assert.equal(giris.headers.get('cache-control'), 'no-cache');
      const girisHtml = await giris.text();
      assert.ok(girisHtml.includes(`?v=${beklenenSurum}"`), 'login.html surumlu varlik baglantisi icermeli');

      const surumluJs = await fetch(`${base}/js/app.js?v=${beklenenSurum}`);
      assert.equal(surumluJs.status, 200);
      assert.equal(surumluJs.headers.get('cache-control'), 'public, max-age=31536000, immutable');

      const surumsuzJs = await fetch(`${base}/js/app.js`);
      assert.equal(surumsuzJs.status, 200);
      assert.equal(surumsuzJs.headers.get('cache-control'), 'no-cache');
    } finally {
      server.closeAllConnections?.();
      await new Promise((coz) => server.close(coz));
    }

    // Manifest yoksa canli hesaplamaya dusmeli (gelistirme kipi)
    const manifestsiz = statikSunucu({ manifestYolu: path.join(dizin, 'olmayan.json') });
    assert.equal(manifestsiz.manifestKullanildi, false);
    assert.equal(manifestsiz.surum, beklenenSurum);

    // Yarim guncelleme: dosya boyutu degistiginde eski manifest reddedilmeli
    const sahteKok = path.join(dizin, 'public');
    fs.mkdirSync(path.join(sahteKok, 'js'), { recursive: true });
    fs.mkdirSync(path.join(sahteKok, 'css'), { recursive: true });
    fs.writeFileSync(path.join(sahteKok, 'js', 'deneme.js'), 'console.log(1);');
    fs.writeFileSync(path.join(sahteKok, 'css', 'deneme.css'), 'body{}');
    fs.writeFileSync(path.join(sahteKok, 'index.html'), '<script src="js/deneme.js"></script><link href="css/deneme.css">');
    fs.writeFileSync(path.join(sahteKok, 'login.html'), '<script src="js/deneme.js"></script>');

    const sahteManifest = path.join(dizin, 'sahte-manifest.json');
    const ilkManifest = manifestYaz({ kok: sahteKok, manifestYolu: sahteManifest });
    const gecerli = statikSunucu({ kok: sahteKok, manifestYolu: sahteManifest });
    assert.equal(gecerli.manifestKullanildi, true);
    assert.equal(gecerli.surum, ilkManifest.surum);

    // JS dosyasini degistir ama manifesti guncelleme (yarim guncelleme)
    fs.writeFileSync(path.join(sahteKok, 'js', 'deneme.js'), 'console.log("yeni surum");');
    const yarim = statikSunucu({ kok: sahteKok, manifestYolu: sahteManifest });
    assert.equal(yarim.manifestKullanildi, false, 'Yarim guncellemede eski manifest kullanilmamali');
    assert.notEqual(yarim.surum, ilkManifest.surum, 'Degisen dosya yeni surum uretmeli');
    assert.equal(yarim.surum, surumHesapla(sahteKok));
  } finally {
    temizle();
  }
});

test('eski veride parti esitleme FEFO sirasini korur, etkilenen satiri kaydeder ve saglik oncesi tutarli olur', async () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-parti-esitle-');
  try {
    // Ayri surecte eski stok/parti farklari olustur ve partileriEsitle davranisini dogrula
    const senaryoKodu = `
      const { db, baseDb } = require(${JSON.stringify(path.join(WEB_KOK, 'server', 'db'))});
      const { partileriEsitle, sonPartiEsitleme } = require(${JSON.stringify(path.join(WEB_KOK, 'server', 'partiler'))});

      // Baslangicta tohumlanan kayitlari esitle; yalnizca testin ekledigi farklari olc
      partileriEsitle();

      const sube1 = db.prepare('SELECT id FROM subeler ORDER BY id LIMIT 1').get().id;
      const sube2 = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Sube 2')").run().lastInsertRowid);

      const uA = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati, skt) VALUES ('Deneme Urun A', '8690000000001', 20, '2027-06-30')").run().lastInsertRowid);
      const uB = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati, skt) VALUES ('Deneme Urun B', '8690000000002', 30, '2027-08-31')").run().lastInsertRowid);
      const uC = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati, skt) VALUES ('Deneme Urun C', '8690000000003', 15, '2027-09-30')").run().lastInsertRowid);

      // Urun A (Sube 1): stok 15, parti yok -> acilis partisi 15 (SKT 2027-06-30)
      db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 15)').run(uA, sube1);
      // Urun A (Sube 2): stok 10, mevcut parti 4 -> acilis partisi 6
      db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 10)').run(uA, sube2);
      db.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar, kaynak) VALUES (?, ?, 'S2-P1', '2027-05-01', 4, 4, 'test')").run(uA, sube2);

      // Urun B (Sube 1): stok 7, partiler toplam 15 (fazla 8) -> FEFO ile once 2026-02-01 (5), sonra 2026-08-01 (3) dusulmeli; NULL dokunulmamali
      db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 7)').run(uB, sube1);
      const pB1 = Number(db.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar, kaynak) VALUES (?, ?, 'B-ERKEN', '2026-02-01', 5, 5, 'test')").run(uB, sube1).lastInsertRowid);
      const pB2 = Number(db.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar, kaynak) VALUES (?, ?, 'B-ORTA', '2026-08-01', 6, 6, 'test')").run(uB, sube1).lastInsertRowid);
      const pB3 = Number(db.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar, kaynak) VALUES (?, ?, 'B-SKTSIZ', NULL, 4, 4, 'test')").run(uB, sube1).lastInsertRowid);

      // Urun C (Sube 1): zaten esit (stok 5, parti 5) -> dokunulmamali
      db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 5)').run(uC, sube1);
      db.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar, kaynak) VALUES (?, ?, 'C-P1', '2027-09-30', 5, 5, 'test')").run(uC, sube1);

      const ilk = partileriEsitle({ detay: true });
      const kayit = sonPartiEsitleme();
      const ikinci = partileriEsitle({ detay: true });

      const bPartileri = db.prepare('SELECT id, parti_no, skt, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? ORDER BY id').all(uB, sube1);
      const aSube1 = db.prepare('SELECT skt, miktar, kaynak FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ?').all(uA, sube1);
      const aSube2 = db.prepare('SELECT skt, miktar, kaynak FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? ORDER BY id').all(uA, sube2);
      const kalanFark = db.prepare(\`
        SELECT COUNT(*) AS n FROM ilac_stok s
        LEFT JOIN (SELECT ilac_id, sube_id, SUM(miktar) AS t FROM ilac_partileri GROUP BY ilac_id, sube_id) p
          ON p.ilac_id = s.ilac_id AND p.sube_id = s.sube_id
        WHERE s.stok != COALESCE(p.t, 0)
      \`).get().n;

      baseDb.close();
      process.stdout.write(JSON.stringify({ ilk, kayit, ikinci, bPartileri, aSube1, aSube2, kalanFark, ids: { pB1, pB2, pB3 } }));
    `;

    const ham = execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', senaryoKodu], {
      env: { ...process.env, ECZANEM_DB_PATH: dbYolu },
      encoding: 'utf8'
    });
    const sonuc = JSON.parse(ham);

    assert.equal(sonuc.kalanFark, 0, 'Esitleme sonrasi stok/parti farki kalmamali');
    assert.equal(sonuc.ilk.farkSayisi, 3);
    assert.equal(sonuc.ilk.eklenenSatir, 2);
    assert.equal(sonuc.ilk.guncellenenSatir, 2);
    assert.equal(sonuc.ilk.etkilenenSatir, 4);
    assert.equal(sonuc.ilk.eklenenMiktar, 21);
    assert.equal(sonuc.ilk.dusulenMiktar, 8);

    // Kaydedilen ozet ayarlar tablosundan okunabilmeli
    assert.deepEqual(sonuc.kayit, sonuc.ilk);
    assert.equal(sonuc.ikinci.farkSayisi, 0, 'Ikinci cagri tekrar degisiklik yapmamali');
    assert.equal(sonuc.ikinci.etkilenenSatir, 0);

    // FEFO dogrulamasi: erken SKT 0, orta SKT 3, SKTsiz 4
    const bMap = new Map(sonuc.bPartileri.map((p) => [p.parti_no, p.miktar]));
    assert.equal(bMap.get('B-ERKEN'), 0);
    assert.equal(bMap.get('B-ORTA'), 3);
    assert.equal(bMap.get('B-SKTSIZ'), 4);

    // Sube izolasyonu ve acilis partisi SKT dogrulamasi
    assert.deepEqual(sonuc.aSube1, [{ skt: '2027-06-30', miktar: 15, kaynak: 'acilis' }]);
    assert.deepEqual(sonuc.aSube2, [
      { skt: '2027-05-01', miktar: 4, kaynak: 'test' },
      { skt: '2027-06-30', miktar: 6, kaynak: 'acilis' }
    ]);

    // Saglik oncesi tutarlilik: yeni bir stok farki birakip sunucuyu actigimizda /api/health 200 dondugunde fark kapanmis olmali
    const farkBirakKodu = `
      const { db, baseDb } = require(${JSON.stringify(path.join(WEB_KOK, 'server', 'db'))});
      const sube1 = db.prepare('SELECT id FROM subeler ORDER BY id LIMIT 1').get().id;
      const uD = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati, skt) VALUES ('Deneme Urun D', '8690000000004', 25, '2027-12-31')").run().lastInsertRowid);
      db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 9)').run(uD, sube1);
      baseDb.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      baseDb.close();
    `;
    execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', farkBirakKodu], {
      env: { ...process.env, ECZANEM_DB_PATH: dbYolu }
    });

    let surec;
    try {
      surec = testCocuguBaslat('--acilis', dbYolu);
      const { adres } = await surec.mesajBekle('dinliyor', null, 30000);
      const health = await fetch(`http://127.0.0.1:${adres.port}/api/health`);
      assert.equal(health.status, 200);
    } finally {
      await surec?.sonlandir();
    }

    const dogrulaKodu = `
      const { db, baseDb } = require(${JSON.stringify(path.join(WEB_KOK, 'server', 'db'))});
      const { sonPartiEsitleme } = require(${JSON.stringify(path.join(WEB_KOK, 'server', 'partiler'))});
      const fark = db.prepare(\`
        SELECT COUNT(*) AS n FROM ilac_stok s
        LEFT JOIN (SELECT ilac_id, sube_id, SUM(miktar) AS t FROM ilac_partileri GROUP BY ilac_id, sube_id) p
          ON p.ilac_id = s.ilac_id AND p.sube_id = s.sube_id
        WHERE s.stok != COALESCE(p.t, 0)
      \`).get().n;
      const kayit = sonPartiEsitleme();
      baseDb.close();
      process.stdout.write(JSON.stringify({ fark, kayit }));
    `;
    const dogrula = JSON.parse(execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', dogrulaKodu], {
      env: { ...process.env, ECZANEM_DB_PATH: dbYolu },
      encoding: 'utf8'
    }));
    assert.equal(dogrula.fark, 0, 'Sunucu /api/health dondugunde stok/parti farki kalmamis olmali');
    assert.equal(dogrula.kayit.etkilenenSatir, 1);
    assert.equal(dogrula.kayit.eklenenMiktar, 9);
  } finally {
    temizle();
  }
});

test('buyuk veritabaninda parti esitleme tek islemde 100 ms butcesi altinda tamamlanir', { timeout: 120000 }, async (t) => {
  const fikstur = await diskFiksturuOlustur();
  const sureler = [];
  const tekrar = MUTLAK_ESIK ? 20 : 3;
  try {
    for (let i = 0; i < tekrar; i++) {
      const { dbYolu, temizle } = bosDiskDbOlustur('eczam-parti-hiz-');
      try {
        fs.copyFileSync(fikstur.dbYolu, dbYolu);
        const kod = `
          const { baseDb } = require(${JSON.stringify(path.join(WEB_KOK, 'server', 'db'))});
          const { partileriEsitle, sonPartiEsitleme } = require(${JSON.stringify(path.join(WEB_KOK, 'server', 'partiler'))});
          const t0 = performance.now();
          const detay = partileriEsitle({ detay: true });
          const sureMs = performance.now() - t0;
          const kayit = sonPartiEsitleme();
          baseDb.close();
          process.stdout.write(JSON.stringify({ sureMs, detay, kayit }));
        `;
        const ham = execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', kod], {
          env: { ...process.env, ECZANEM_DB_PATH: dbYolu },
          encoding: 'utf8'
        });
        const r = JSON.parse(ham);
        assert.ok(r.detay.farkSayisi >= 4000, 'Buyuk fiksturde en az 4000 fark esitlenmeli');
        assert.equal(r.detay.etkilenenSatir, r.detay.farkSayisi);
        assert.equal(r.kayit.etkilenenSatir, r.detay.etkilenenSatir);
        sureler.push(r.sureMs);
      } finally {
        temizle();
      }
    }
  } finally {
    fikstur.temizle();
  }

  const ozet = istatistik(sureler, { minTekrar: tekrar });
  t.diagnostic(`Büyük DB parti eşitleme (n=${tekrar}) | ortanca ${ozet.ortanca.toFixed(1)} ms / p95 ${ozet.p95.toFixed(1)} ms`);
  if (MUTLAK_ESIK) {
    assert.ok(ozet.p95 <= 100, `Büyük DB parti eşitleme p95 ${ozet.p95.toFixed(1)} ms > 100 ms`);
  } else {
    assert.ok(ozet.max <= 350, `Büyük DB parti eşitleme max ${ozet.max.toFixed(1)} ms > 350 ms`);
  }
});
