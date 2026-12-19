const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { surumNotu, yayinlanmamis, sonrakiSurum, changelogSurumYap, surumArtir, calistir, parcalariOku, bekleyen } = require('../../tool/surum-notu');

const KOK = path.join(__dirname, '..', '..');
const ORNEK = [
  '# Değişiklik Günlüğü',
  '',
  'Açıklama.',
  '',
  '## [Yayınlanmamış]',
  '',
  '### Fatura',
  '',
  '- Yeni madde.',
  '',
  '## [1.2.3]',
  '',
  '### Stok',
  '',
  '- Eski madde.',
  '',
  '## [1.2.2]',
  '',
  '- Daha eski.',
  ''
].join('\n');

function sahteDepo(changelog, surum = '1.2.3', eol = '\n') {
  const k = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-surum-notu-'));
  const yaz = (yol, metin) => {
    fs.mkdirSync(path.dirname(path.join(k, yol)), { recursive: true });
    fs.writeFileSync(path.join(k, yol), metin.replace(/\r?\n/g, eol));
  };
  yaz('CHANGELOG.md', changelog);
  yaz('web/package.json', `{\n  "name": "eczanem-programi",\n  "version": "${surum}",\n  "dependencies": {\n    "x": "^1.0.0"\n  }\n}\n`);
  yaz('web/package-lock.json', `{\n  "name": "eczanem-programi",\n  "version": "${surum}",\n  "lockfileVersion": 3,\n  "packages": {\n    "": {\n      "name": "eczanem-programi",\n      "version": "${surum}",\n      "dependencies": {}\n    },\n    "node_modules/x": {\n      "version": "1.0.0"\n    }\n  }\n}\n`);
  yaz('eczane_etiket/__init__.py', `__version__ = "${surum}"\n`);
  yaz('pyproject.toml', `[project]\nname = "eczane-etiket"\nversion = "${surum}"\n\n[tool.x]\nversion = "9.9.9"\n`);
  return k;
}

const oku = (k, yol) => fs.readFileSync(path.join(k, yol), 'utf8');

test('surum-notu: bir sürümün bölümü başlıksız ve kırpılmış döner', () => {
  assert.equal(surumNotu(ORNEK, '1.2.3'), '### Stok\n\n- Eski madde.');
  assert.equal(surumNotu(ORNEK, 'v1.2.2'), '- Daha eski.');
  assert.equal(surumNotu(ORNEK.replace(/\n/g, '\r\n'), '1.2.3'), '### Stok\n\n- Eski madde.');
  assert.equal(surumNotu(ORNEK, '9.9.9'), null);
  assert.throws(() => surumNotu(ORNEK, 'x.y'), /Geçersiz sürüm/);
});

test('surum-notu: gerçek CHANGELOG.md en üstteki sürümün notunu verir', () => {
  const changelog = oku(KOK, 'CHANGELOG.md');
  const paket = JSON.parse(oku(KOK, 'web/package.json'));
  const not = surumNotu(changelog, paket.version);
  if (not === null) return; // sürüm hazırlığı sırasında bölüm henüz [Yayınlanmamış] olabilir
  assert.ok(not.length > 0);
  assert.doesNotMatch(not, /^## /m);
});

test('surum-notu: [Yayınlanmamış] bölümündeki maddeler sayılır', () => {
  assert.deepEqual(yayinlanmamis(ORNEK), { var: true, madde: 1 });
  assert.deepEqual(yayinlanmamis(ORNEK.replace('- Yeni madde.', '')), { var: true, madde: 0 });
  assert.deepEqual(yayinlanmamis(ORNEK.replace('- Yeni madde.', '### Boş alt başlık')), { var: true, madde: 0 });
  assert.deepEqual(yayinlanmamis(ORNEK.replace('## [Yayınlanmamış]\n', '')), { var: false, madde: 0 });
  // alt sürümlerin maddeleri sayılmaz
  assert.equal(yayinlanmamis('## [Yayınlanmamış]\n\n## [1.0.0]\n- a\n- b\n').madde, 0);
  assert.equal(yayinlanmamis('## [Yayınlanmamış]\n* bir\n1. iki\n').madde, 2);
});

test('surum-notu: sonraki sürüm patch ya da minor artar', () => {
  assert.equal(sonrakiSurum('1.14.53'), '1.14.54');
  assert.equal(sonrakiSurum('1.14.53', 'minor'), '1.15.0');
  assert.throws(() => sonrakiSurum('1.14.53', 'major'), /Geçersiz artırma/);
  assert.throws(() => sonrakiSurum('01.2.3'), /Geçersiz sürüm/);
});

test('surum-notu: CHANGELOG başlığı sürüme dönüşür, zorla ile bakım notu eklenir', () => {
  const yeni = changelogSurumYap(ORNEK, '1.2.4');
  assert.match(yeni, /^## \[1\.2\.4\]$/m);
  assert.doesNotMatch(yeni, /Yayınlanmamış/);
  assert.equal(surumNotu(yeni, '1.2.4'), '### Fatura\n\n- Yeni madde.');
  assert.throws(() => changelogSurumYap(ORNEK.replace('- Yeni madde.', ''), '1.2.4'), /madde yok/);
  const zorla = changelogSurumYap(ORNEK.replace('## [Yayınlanmamış]\n\n### Fatura\n\n- Yeni madde.\n\n', ''), '1.2.4', true);
  assert.match(surumNotu(zorla, '1.2.4'), /^- Bakım sürümü/);
  assert.ok(zorla.indexOf('## [1.2.4]') < zorla.indexOf('## [1.2.3]'));
});

test('surum-notu: --artir madde yoksa hiçbir dosyaya dokunmaz', () => {
  const k = sahteDepo(ORNEK.replace('- Yeni madde.', ''));
  const once = oku(k, 'CHANGELOG.md');
  assert.equal(surumArtir(k, 'patch'), null);
  assert.equal(oku(k, 'CHANGELOG.md'), once);
  assert.equal(JSON.parse(oku(k, 'web/package.json')).version, '1.2.3');
  const k2 = sahteDepo(ORNEK.replace('## [Yayınlanmamış]\n', ''));
  assert.equal(surumArtir(k2, 'patch'), null);
});

test('surum-notu: --artir tüm sürüm dosyalarını ve CHANGELOG başlığını günceller', () => {
  for (const eol of ['\n', '\r\n']) {
    const k = sahteDepo(ORNEK, '1.2.3', eol);
    let cikti = '';
    calistir(['--artir', 'patch'], k, { write: (s) => { cikti += s; } });
    assert.equal(cikti, '1.2.4\n');
    assert.equal(JSON.parse(oku(k, 'web/package.json')).version, '1.2.4');
    const kilit = JSON.parse(oku(k, 'web/package-lock.json'));
    assert.equal(kilit.version, '1.2.4');
    assert.equal(kilit.packages[''].version, '1.2.4');
    assert.equal(kilit.packages['node_modules/x'].version, '1.0.0');
    assert.match(oku(k, 'eczane_etiket/__init__.py'), /^__version__ = "1\.2\.4"/);
    assert.match(oku(k, 'pyproject.toml'), /^version = "1\.2\.4"$/m);
    assert.match(oku(k, 'pyproject.toml'), /version = "9\.9\.9"/);
    const changelog = oku(k, 'CHANGELOG.md');
    assert.match(changelog, /^## \[1\.2\.4\]\r?$/m);
    assert.equal(yayinlanmamis(changelog).var, false);
    if (eol === '\r\n') assert.ok(!/[^\r]\n/.test(changelog), 'satır sonları korunur');
    // ikinci çalıştırma bölüm boş olduğu için yeni sürüm çıkarmaz (döngü yok)
    assert.equal(surumArtir(k, 'patch'), null);
  }
});

test('surum-notu: uyuşmayan sürüm dosyaları sürümü durdurur', () => {
  const k = sahteDepo(ORNEK);
  fs.writeFileSync(path.join(k, 'eczane_etiket/__init__.py'), '__version__ = "1.2.2"\n');
  assert.throws(() => surumArtir(k, 'patch'), /uyuşmuyor/);
  assert.match(oku(k, 'CHANGELOG.md'), /Yayınlanmamış/);
  const k2 = sahteDepo(ORNEK.replace('## [1.2.2]', '## [1.2.4]'));
  assert.throws(() => surumArtir(k2, 'patch'), /zaten var/);
});

const TEMIZ = ORNEK.replace('## [Yayınlanmamış]\n\n### Fatura\n\n- Yeni madde.\n\n', '');

function parcaYaz(k, ad, metin, eol = '\n') {
  fs.mkdirSync(path.join(k, 'degisiklikler'), { recursive: true });
  fs.writeFileSync(path.join(k, 'degisiklikler', ad), metin.replace(/\n/g, eol));
}

test('surum-notu: yalnız parça dosyası sürüm çıkarır, gruplar ve dosya adı sırası korunur, parçalar silinir', () => {
  const k = sahteDepo(TEMIZ);
  parcaYaz(k, 'README.md', '# Açıklama\n- bu madde sayılmaz\n');
  parcaYaz(k, 'b-stok.md', '<!-- bolum: Stok -->\n- Stok maddesi.\n');
  parcaYaz(k, 'a-fatura.md', '<!-- bolum: Fatura -->\n- Fatura bir.\n- Fatura iki.\n');
  parcaYaz(k, 'c-fatura.md', '<!-- bolum: Fatura -->\n- Fatura üç.\n');
  parcaYaz(k, 'd-genel.md', '- Genel madde.\n');
  assert.deepEqual(bekleyen(oku(k, 'CHANGELOG.md'), parcalariOku(k)).madde, 5);
  const sonuc = surumArtir(k, 'patch');
  assert.equal(sonuc.yeni, '1.2.4');
  assert.deepEqual(sonuc.silinen, ['degisiklikler/a-fatura.md', 'degisiklikler/b-stok.md', 'degisiklikler/c-fatura.md', 'degisiklikler/d-genel.md']);
  assert.equal(surumNotu(oku(k, 'CHANGELOG.md'), '1.2.4'),
    '- Genel madde.\n\n### Fatura\n\n- Fatura bir.\n- Fatura iki.\n- Fatura üç.\n\n### Stok\n\n- Stok maddesi.');
  assert.deepEqual(fs.readdirSync(path.join(k, 'degisiklikler')), ['README.md']);
  assert.ok(oku(k, 'CHANGELOG.md').indexOf('## [1.2.4]') < oku(k, 'CHANGELOG.md').indexOf('## [1.2.3]'));
  assert.equal(JSON.parse(oku(k, 'web/package.json')).version, '1.2.4');
  assert.equal(surumArtir(k, 'patch'), null);
});

test('surum-notu: yalnız eski usul [Yayınlanmamış] hâlâ çalışır (parça klasörü olmasa da)', () => {
  const k = sahteDepo(ORNEK);
  assert.equal(surumArtir(k, 'patch').yeni, '1.2.4');
  assert.equal(surumNotu(oku(k, 'CHANGELOG.md'), '1.2.4'), '### Fatura\n\n- Yeni madde.');
});

test('surum-notu: parça ve eski bölüm birlikte tek sürüm bölümünde toplanır, eski başlık kalkar', () => {
  const k = sahteDepo(ORNEK);
  parcaYaz(k, 'x.md', '<!-- bolum: Stok -->\n- Parça maddesi.\n');
  const d = bekleyen(oku(k, 'CHANGELOG.md'), parcalariOku(k));
  assert.deepEqual([d.madde, d.parca, d.bekliyor], [2, 1, true]);
  surumArtir(k, 'patch');
  const c = oku(k, 'CHANGELOG.md');
  assert.doesNotMatch(c, /Yayınlanmamış/);
  assert.equal(surumNotu(c, '1.2.4'), '### Fatura\n\n- Yeni madde.\n\n### Stok\n\n- Parça maddesi.');
  assert.equal(surumNotu(c, '1.2.3'), '### Stok\n\n- Eski madde.');
});

test('surum-notu: bekleyen yoksa (boş klasör, yalnız README) hiçbir şeye dokunulmaz', () => {
  const k = sahteDepo(TEMIZ);
  parcaYaz(k, 'README.md', '- örnek\n');
  const once = oku(k, 'CHANGELOG.md');
  assert.equal(surumArtir(k, 'patch'), null);
  assert.equal(oku(k, 'CHANGELOG.md'), once);
  assert.ok(fs.existsSync(path.join(k, 'degisiklikler', 'README.md')));
  assert.equal(JSON.parse(oku(k, 'web/package.json')).version, '1.2.3');
  let cikti = '';
  calistir(['--durum'], k, { write: (s) => { cikti += s; } });
  assert.equal(cikti, '0\n');
});

test('surum-notu: parçalarla CRLF CHANGELOG satır sonu korunur ve --durum parçaları sayar', () => {
  const k = sahteDepo(TEMIZ, '1.2.3', '\r\n');
  parcaYaz(k, 'a.md', '<!-- bolum: Fatura -->\r\n- Bir.\r\n- İki.\r\n', '\r\n');
  let cikti = '';
  calistir(['--durum'], k, { write: (s) => { cikti += s; } });
  assert.equal(cikti, '2\n');
  surumArtir(k, 'patch');
  const c = oku(k, 'CHANGELOG.md');
  assert.ok(!/[^\r]\n/.test(c), 'satır sonları korunur');
  assert.equal(surumNotu(c, '1.2.4'), '### Fatura\n\n- Bir.\n- İki.');
});
