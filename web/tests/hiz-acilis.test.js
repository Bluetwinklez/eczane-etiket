const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

const {
  istatistik,
  bosDiskDbOlustur,
  serbestPortBul,
  diskFiksturuOlustur
} = require('./hiz-fiksturu');

const INDEX_YOLU = path.resolve(__dirname, '..', 'server', 'index.js');
const TEKRAR = Math.max(1, Number(process.env.ECZAM_ACILIS_TEKRAR) || 2);
const MUTLAK_ESIK = process.env.ECZAM_HIZ_MUTLAK === '1';

function surecYasiyorMu(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code !== 'ESRCH';
  }
}

async function sunucuAcVeTemizle({ dbKaynakYolu = null, zamanAsimiMs = 30000 } = {}) {
  const { dizin, dbYolu, temizle } = bosDiskDbOlustur('eczam-acilis-');
  const port = await serbestPortBul();
  if (dbKaynakYolu) {
    fs.copyFileSync(dbKaynakYolu, dbYolu);
  }

  const baslangic = performance.now();
  const cocuk = spawn(
    process.execPath,
    ['--no-warnings=ExperimentalWarning', INDEX_YOLU],
    {
      cwd: dizin,
      env: {
        ...process.env,
        PORT: String(port),
        ECZAM_HTTPS: '0',
        ECZANEM_DB_PATH: dbYolu,
        ECZANEM_SAAT_FARKI: '3'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );
  const pid = cocuk.pid;
  let stderrMetin = '';
  cocuk.stderr.on('data', (parca) => {
    stderrMetin += parca.toString();
  });

  const cikis = once(cocuk, 'exit');
  let acilisMs = null;
  let healthGovde = null;

  try {
    while (performance.now() - baslangic < zamanAsimiMs) {
      if (cocuk.exitCode !== null || cocuk.signalCode !== null) {
        throw new Error(`Sunucu hazir olmadan kapandi (kod=${cocuk.exitCode}, sinyal=${cocuk.signalCode}): ${stderrMetin.slice(0, 400)}`);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
          signal: AbortSignal.timeout(500)
        });
        if (res.status === 200) {
          healthGovde = await res.json();
          acilisMs = performance.now() - baslangic;
          break;
        }
      } catch {
        // Sunucu henuz portu dinlemiyor; tekrar dene
      }
      await new Promise((r) => setTimeout(r, 25));
    }

    assert.notEqual(acilisMs, null, `Sunucu ${zamanAsimiMs} ms icinde /api/health 200 donmedi. stderr=${stderrMetin.slice(0, 400)}`);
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
    const [cikisKodu] = await cikis;
    clearTimeout(zorla);
    const kapanisMs = performance.now() - kapatmaBaslangic;

    assert.equal(cikisKodu, 0, `Sunucu temiz kapanmaliydi (cikis=${cikisKodu}): ${stderrMetin.slice(0, 400)}`);
    assert.equal(surecYasiyorMu(pid), false, `Sunucu sureci (pid=${pid}) kapanis sonrasi hala yasiyor`);

    return { acilisMs, kapanisMs, healthGovde };
  } finally {
    if (cocuk.exitCode === null && cocuk.signalCode === null) {
      cocuk.kill();
      await cikis.catch(() => {});
    }
    temizle();
    assert.equal(fs.existsSync(dizin), false, 'Acilis testinin gecici dizini temizlenmeli');
  }
}

test('bos ve buyuk dosya veritabani ile sunucu acilisi 200 hazirlik noktasi ve surec temizligini dogrular', { timeout: 300000 }, async (t) => {
  const bosSureler = [];
  for (let i = 0; i < TEKRAR; i++) {
    const { acilisMs } = await sunucuAcVeTemizle();
    bosSureler.push(acilisMs);
  }
  const bosOzet = istatistik(bosSureler, { minTekrar: TEKRAR });
  t.diagnostic(`Bos DB acilis (n=${bosOzet.n}): ortanca ${bosOzet.ortanca.toFixed(1)} ms / p95 ${bosOzet.p95.toFixed(1)} ms`);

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
  const buyukOzet = istatistik(buyukSureler, { minTekrar: TEKRAR });
  t.diagnostic(`Buyuk DB acilis (n=${buyukOzet.n}): ortanca ${buyukOzet.ortanca.toFixed(1)} ms / p95 ${buyukOzet.p95.toFixed(1)} ms`);

  assert.equal(bosOzet.n, TEKRAR);
  assert.equal(buyukOzet.n, TEKRAR);

  if (MUTLAK_ESIK && TEKRAR >= 20) {
    assert.ok(bosOzet.p95 <= 1500, `Bos DB acilis p95 asildi: ${bosOzet.p95.toFixed(1)} ms > 1500 ms`);
    assert.ok(buyukOzet.p95 <= 2500, `Buyuk DB acilis p95 asildi: ${buyukOzet.p95.toFixed(1)} ms > 2500 ms`);
  }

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
});
