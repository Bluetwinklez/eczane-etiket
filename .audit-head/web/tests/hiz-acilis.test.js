const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  istatistik,
  bosDiskDbOlustur,
  testCocuguBaslat,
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
