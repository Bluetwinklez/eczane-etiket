const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ayristir, yenilikler } = require('../server/surumNotlari');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

const ORNEK = `# Değişiklik Günlüğü

Giriş metni.

## [Yayınlanmamış]

- Bu madde sayılmaz

## [1.2.0]

### Faturalar

- **Yeni pencere.** Ayrıntılı açıklama \`kod\` ve [bağlantı](http://x.test).
  - İç içe madde bir
  - İç içe madde iki
- Düz madde

## [1.10.0]

- Onuncu sürüm

## [1.1.0]

- Eski madde

## [1.0.0]

Yalnız paragraf, madde yok.
`;

test('ayrıştırıcı: sürüm, madde, iç içe madde ve kalın bölüm', () => {
  const s = ayristir(ORNEK);
  assert.deepEqual(s.map((x) => x.surum), ['1.2.0', '1.10.0', '1.1.0']);
  const [ilk, ikinci] = s[0].maddeler;
  assert.equal(ilk.kalin, 'Yeni pencere.');
  assert.equal(ilk.baslik, 'Yeni pencere. Ayrıntılı açıklama kod ve bağlantı.');
  assert.deepEqual(ilk.alt, ['İç içe madde bir', 'İç içe madde iki']);
  assert.deepEqual(ikinci, { baslik: 'Düz madde', alt: [] });
});

test('ayrıştırıcı: bozuk girdi hata vermez', () => {
  for (const girdi of [undefined, null, '', '\u0000�', '## [x.y.z]\n- a', '- madde başlıksız', '## [1.0.0]\n-\n- \n  - alt başlıksız', 42]) {
    assert.ok(Array.isArray(ayristir(girdi)));
  }
  assert.deepEqual(ayristir('## [x.y.z]\n- a'), []);
  assert.deepEqual(ayristir('## [1.0.0]\n  - önce alt'), [{ surum: '1.0.0', maddeler: [{ baslik: 'önce alt', alt: [] }] }]);
  assert.equal(ayristir('## [1.0.0]\n- ' + 'a'.repeat(5000))[0].maddeler[0].baslik.length, 800);
});

test('ayrıştırıcı: betik etiketi düz metin kalır, HTML üretilmez', () => {
  const [s] = ayristir('## [1.0.0]\n- <script>alert(1)</script> **kalın** <img src=x onerror=alert(1)>');
  assert.equal(s.maddeler[0].baslik, '<script>alert(1)</script> kalın <img src=x onerror=alert(1)>');
  assert.equal(s.maddeler[0].kalin, undefined);
  assert.deepEqual(Object.keys(s.maddeler[0]).sort(), ['alt', 'baslik']);
});

test('yenilikler: sürüm sırası sayısaldır, en çok 5 sürüm döner', () => {
  const gercek = yenilikler();
  assert.ok(gercek.length > 0 && gercek.length <= 5);
  for (let i = 1; i < gercek.length; i++) {
    const a = gercek[i - 1].surum.split('.').map(Number);
    const b = gercek[i].surum.split('.').map(Number);
    assert.ok(a[0] - b[0] || a[1] - b[1] || a[2] - b[2], 'yeniden eskiye sıralı olmalı');
  }
  assert.deepEqual(yenilikler('999.0.0'), []);
});

test('Yayınlanmamış bölümü sürüm listesine ve notlara karışmaz', () => {
  const s = ayristir('## [Yayınlanmamış]\n\n- Gizli madde\n  - Gizli alt\n\n## [2.0.0]\n\n- Görünen madde\n');
  assert.deepEqual(s, [{ surum: '2.0.0', maddeler: [{ baslik: 'Görünen madde', alt: [] }] }]);
  assert.ok(!JSON.stringify(yenilikler()).includes('Yayınlanmamış'));
});

test('sürüm tutarlılığı: CHANGELOG en yeni sürümü = package.json = __init__.py', () => {
  const kok = path.join(__dirname, '..', '..');
  const gunluk = fs.readFileSync(path.join(kok, 'CHANGELOG.md'), 'utf8');
  const enYeni = /^## \[(\d+\.\d+\.\d+)\]/m.exec(gunluk)?.[1];
  const paket = JSON.parse(fs.readFileSync(path.join(kok, 'web', 'package.json'), 'utf8')).version;
  const py = /__version__\s*=\s*"([^"]+)"/.exec(fs.readFileSync(path.join(kok, 'eczane_etiket', '__init__.py'), 'utf8'))?.[1];
  assert.ok(enYeni, 'CHANGELOG.md içinde sürüm başlığı bulunamadı');
  assert.equal(paket, enYeni, 'web/package.json sürümü CHANGELOG ile aynı olmalı');
  assert.equal(py, enYeni, 'eczane_etiket/__init__.py sürümü CHANGELOG ile aynı olmalı');
});

let sunucu;
let istemci;
before(async () => {
  sunucu = await sunucuBaslat();
  istemci = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

test('GET /api/sistem/yenilikler: oturum ister, sürümü doğrular, yalnız liste döner', async () => {
  const anonim = await fetch(sunucu.base + '/api/sistem/yenilikler?sonra=1.0.0');
  assert.equal(anonim.status, 401);
  assert.equal((await istemci.get('/api/sistem/yenilikler?sonra=abc')).status, 400);
  assert.equal((await istemci.get('/api/sistem/yenilikler?sonra=1.0.0.0')).status, 400);
  const tum = await istemci.get('/api/sistem/yenilikler');
  assert.equal(tum.status, 200);
  const liste = tum.data;
  assert.ok(Array.isArray(liste) && liste.length >= 1 && liste.length <= 5);
  assert.deepEqual(Object.keys(liste[0]).sort(), ['maddeler', 'surum']);
  const eski = (await istemci.get('/api/sistem/yenilikler?sonra=0.0.1')).data;
  assert.ok(eski.every((s) => s.maddeler.length > 0));
  assert.deepEqual((await istemci.get('/api/sistem/yenilikler?sonra=999.0.0')).data, []);
});
