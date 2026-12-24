// Simülatör denemesi için Eczam sunucusu: geçici veritabanı, yalnız örnek veri, yapay zekâ kapalı.
// Kullanım: node tests/simulator/sunucu.js <boş dizin>
'use strict';
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const WEB = path.resolve(__dirname, '../../web');
const dizin = path.resolve(process.argv[2] || '');
if (!process.argv[2] || (fs.existsSync(dizin) && fs.readdirSync(dizin).length)) {
  console.error('Boş ya da henüz olmayan bir dizin verin; var olan veritabanı kullanılmaz.');
  process.exit(2);
}
fs.mkdirSync(dizin, { recursive: true });

// Yalnız çalışma için gereken değişkenler geçer: anahtar, parola ya da gerçek veri yolu alınmaz.
const env = Object.fromEntries(['PATH', 'Path', 'HOME', 'TMPDIR', 'TEMP', 'SystemRoot', 'LANG'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
Object.assign(env, {
  TZ: 'Europe/Istanbul',
  PORT: '3000',
  ECZANEM_DB_PATH: path.join(dizin, 'eczane.db'),
  ECZANEM_YEDEK_DIZINI: path.join(dizin, 'yedekler'),
  ECZANEM_OTOMATIK_YEDEK: '0',
  ECZAM_ORNEK_VERI: '1'
});

// Demo hesabı ve örnek satışlar bir kez yazılır. Sunucu demo kipinde açılmaz: telefon uygulaması demo sunucusunu reddeder.
const tohum = spawnSync(process.execPath, ['--no-warnings', '-e', "const s = require('./server/demo').demoHazirla(); console.log('Örnek satış: ' + s.satis);"],
  { cwd: WEB, env: { ...env, ECZAM_DEMO: '1' }, stdio: 'inherit' });
if (tohum.status !== 0) process.exit(tohum.status || 1);

const sunucu = spawn(process.execPath, ['--no-warnings', ...(process.platform === 'darwin' ? ['-r', path.join(__dirname, 'mac-bellek.js')] : []), 'server/index.js'], { cwd: WEB, env, stdio: 'inherit' });
for (const isaret of ['SIGINT', 'SIGTERM']) process.on(isaret, () => sunucu.kill(isaret));
sunucu.on('exit', (kod) => process.exit(kod ?? 1));
