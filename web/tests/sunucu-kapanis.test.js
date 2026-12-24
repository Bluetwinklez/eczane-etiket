const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, fork } = require('node:child_process');
const { once } = require('node:events');
const { promisify } = require('node:util');
const { DatabaseSync } = require('node:sqlite');

const giris = path.join(__dirname, '..', 'server', 'index.js');
const calistir = promisify(execFile);

for (const yol of ['SIGINT', 'SIGTERM', 'bayrak']) {
  test(`${yol} ile kapanış açık WAL'ı ana dosyaya aktarır ve sıfırlar`, { timeout: 15000 }, async (t) => {
    const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-kapanis-'));
    const web = path.join(dizin, 'web');
    const veri = path.join(web, 'data');
    fs.mkdirSync(veri, { recursive: true });
    const dosya = path.join(veri, 'eczane.db');
    const surucu = path.join(dizin, 'sunucu.cjs');
    fs.writeFileSync(surucu, `
      process.on('message', (sinyal) => process.emit(sinyal));
      require(${JSON.stringify(giris)});
    `);
    const sunucu = fork(surucu, {
      cwd: web,
      env: { ...process.env, ECZANEM_DB_PATH: dosya, ECZAM_HTTPS: '0', ECZAM_DEMO: '0', PORT: '0' },
      silent: true,
    });
    const cikis = once(sunucu, 'exit');
    let gozlemci;
    t.after(async () => {
      sunucu.kill();
      await cikis;
      gozlemci?.close();
      fs.rmSync(dizin, { recursive: true, force: true });
    });
    await Promise.race([
      (async () => {
        for await (const parca of sunucu.stdout) {
          if (parca.toString().includes('portunda calisiyor')) return;
        }
        assert.fail('Sunucu başlamadı');
      })(),
      cikis.then(() => assert.fail('Sunucu erken kapandı')),
    ]);

    gozlemci = new DatabaseSync(dosya);
    // Sunucu açılış işlerini yazıyor olabilir; ikinci yazar uygulamadaki gibi sırasını bekler.
    gozlemci.exec('PRAGMA busy_timeout=5000');
    gozlemci.exec('PRAGMA wal_autocheckpoint=0; CREATE TABLE kapanis_deneme (n); INSERT INTO kapanis_deneme VALUES (17)');
    assert.ok(fs.statSync(dosya + '-wal').size > 0);
    if (yol === 'bayrak') {
      if (process.platform === 'win32') {
        const kurulum = path.join(dizin, 'kurulum');
        fs.mkdirSync(kurulum);
        fs.copyFileSync(path.join(__dirname, '..', '..', 'kurulum', 'eczam-durdur.bat'),
          path.join(kurulum, 'eczam-durdur.bat'));
        // Boş bir port verilir: betik varsayılan 3000 portuna hiç bakmaz.
        const bos = require('node:net').createServer().listen(0, '127.0.0.1');
        await once(bos, 'listening');
        const { port } = bos.address();
        await new Promise((tamam) => bos.close(tamam));
        await calistir('cmd.exe', ['/d', '/c', '.\\eczam-durdur.bat', 'sessiz'], {
          cwd: kurulum, env: { ...process.env, PORT: String(port), HTTPS_PORT: String(port) }, timeout: 12000,
        });
      } else {
        fs.writeFileSync(path.join(veri, 'durdur.bayrak'), 'dur');
      }
    } else if (process.platform === 'win32') {
      sunucu.send(yol);
    } else {
      sunucu.kill(yol);
    }
    assert.deepEqual(await cikis, [0, null]);
    assert.equal(fs.statSync(dosya + '-wal').size, 0);
    const anaDosya = path.join(dizin, 'yalniz-ana-dosya.db');
    fs.copyFileSync(dosya, anaDosya);
    const kopya = new DatabaseSync(anaDosya, { readOnly: true });
    try {
      assert.equal(kopya.prepare('SELECT n FROM kapanis_deneme').get().n, 17);
    } finally {
      kopya.close();
    }
  });
}
