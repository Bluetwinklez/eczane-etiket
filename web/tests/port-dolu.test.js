// Port başka programdaysa sunucu "çalışıyor" deyip ayakta kalmaz: açık bir nedenle kapanır, başlatıcı yeniden dener.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

test('dolu portta sunucu nedenini yazıp hata koduyla kapanır', { timeout: 90_000 }, async () => {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-port-'));
  const engel = net.createServer();
  await new Promise((tamam) => engel.listen(0, tamam));
  const surec = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT: String(engel.address().port), ECZAM_HTTPS: '0', ECZANEM_DB_PATH: path.join(dizin, 'eczane.db') }
  });
  let cikti = '';
  surec.stdout.on('data', (d) => { cikti += d; });
  surec.stderr.on('data', (d) => { cikti += d; });
  const zaman = setTimeout(() => surec.kill(), 60_000);
  try {
    const kod = await new Promise((tamam) => surec.on('close', tamam));
    assert.equal(kod, 1, cikti);
    assert.match(cikti, /portu baska bir programda acik/);
    assert.doesNotMatch(cikti, /portunda calisiyor/);
  } finally {
    clearTimeout(zaman);
    engel.close();
    fs.rmSync(dizin, { recursive: true, force: true });
  }
});
