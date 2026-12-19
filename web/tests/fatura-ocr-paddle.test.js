// Yerel fatura OCR (PP-OCRv5 mobile + latin okuma) işçisi: saf işlevler, model/sözlük uyumu, sunum ve kurulum küçültmesi.
// Yalnız sentetik veri kullanılır; gerçek tarayıcı okuması e2e/fatura-yerel-ocr.spec.js içinde ölçülür.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');

const PUBLIC = path.join(__dirname, '..', 'public');
const MODEL = path.join(PUBLIC, 'ocr', 'paddle');

function isciIc() {
  const kapsam = {};
  vm.runInNewContext(fs.readFileSync(path.join(PUBLIC, 'js', 'fatura-ocr-isci.js'), 'utf8'), { self: kapsam, Math, Float32Array, Uint8Array, Infinity, JSON, Error, String });
  return kapsam.FaturaOcrIsci._ic;
}
function ocrIc() {
  const pencere = {};
  pencere.window = pencere;
  vm.runInNewContext(fs.readFileSync(path.join(PUBLIC, 'js', 'fatura-ocr.js'), 'utf8'), pencere);
  return pencere.FaturaOCR._ic;
}
const I = isciIc();

test('PP-OCRv5: sözlük rec.yml içinden okunur, Türkçe harfler var; CTC boşluğu başta, boşluk sonda', () => {
  const s = I.sozlukCoz(fs.readFileSync(path.join(MODEL, 'rec.yml'), 'utf8'));
  assert.equal(s[0], '');
  assert.equal(s.at(-1), ' ');
  for (const h of ['ç', 'ğ', 'ı', 'İ', 'ö', 'ş', 'ü', 'Ç', 'Ğ', 'Ö', 'Ş', 'Ü', '%', ',', '.', ':', '0', '9', "'"]) assert.ok(s.includes(h), `sözlükte ${h} yok`);
  assert.throws(() => I.sozlukCoz('Global:\n  model_name: x\n'), /sözlü/);
});

test('PP-OCRv5: model dosyaları kaynak notundaki özetle aynı', () => {
  const not = fs.readFileSync(path.join(MODEL, 'LISANS.txt'), 'utf8');
  assert.match(not, /Apache License/);
  for (const ad of ['det.onnx', 'rec.onnx', 'rec.yml']) {
    const ozet = crypto.createHash('sha256').update(fs.readFileSync(path.join(MODEL, ad))).digest('hex');
    assert.ok(not.includes(ozet), `${ad} özeti LISANS.txt içinde yok`);
  }
});

test('PP-OCRv5: okuma modelinin sınıf sayısı sözlükle aynı, metin bulma çıktısı giriş boyutunda', async () => {
  const ort = require('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';
  const sozluk = I.sozlukCoz(fs.readFileSync(path.join(MODEL, 'rec.yml'), 'utf8'));
  const rec = await ort.InferenceSession.create(fs.readFileSync(path.join(MODEL, 'rec.onnx')), { logSeverityLevel: 3 });
  const r = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', new Float32Array(3 * 48 * 160).fill(1), [1, 3, 48, 160]) });
  const o = r[rec.outputNames[0]];
  assert.equal(o.dims[2], sozluk.length);
  // Boş (beyaz) satır: metin yok
  assert.equal(I.ctcCoz(o.data, o.dims[1], o.dims[2], sozluk).metin, '');
  const det = await ort.InferenceSession.create(fs.readFileSync(path.join(MODEL, 'det.onnx')), { logSeverityLevel: 3 });
  const d = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', new Float32Array(3 * 64 * 96), [1, 3, 64, 96]) });
  assert.deepEqual(d[det.outputNames[0]].dims.slice(2), [64, 96]);
});

test('PP-OCRv5: CTC çözümü tekrar ve boşluğu atar, güven yazılan karakterlerin olasılığıdır', () => {
  const sozluk = ['', 'A', 'B', ' '];
  // T=6, C=4: A A _ A B _
  const adim = [[0.1, 0.9, 0, 0], [0.2, 0.8, 0, 0], [0.9, 0.1, 0, 0], [0.3, 0.7, 0, 0], [0.4, 0, 0.6, 0], [1, 0, 0, 0]];
  const r = I.ctcCoz(Float32Array.from(adim.flat()), 6, 4, sozluk);
  assert.equal(r.metin, 'AAB');
  assert.ok(Math.abs(r.guven - (0.9 + 0.7 + 0.6) / 3) < 1e-6);
});

test('PP-OCRv5: olasılık haritasından yatay ve eğik kutu bulunur, gürültü elenir', () => {
  const w = 200;
  const h = 100;
  const p = new Float32Array(w * h);
  for (let y = 20; y < 30; y++) for (let x = 20; x < 120; x++) p[y * w + x] = 0.9;
  // 10° eğik şerit
  const a = (10 * Math.PI) / 180;
  for (let u = 0; u < 80; u++) for (let v = 0; v < 8; v++) {
    const x = Math.round(100 + u * Math.cos(a) - v * Math.sin(a));
    const y = Math.round(55 + u * Math.sin(a) + v * Math.cos(a));
    p[y * w + x] = 0.95;
  }
  p[5 * w + 190] = 0.9; // tek piksellik gürültü
  for (let y = 85; y < 95; y++) for (let x = 10; x < 60; x++) p[y * w + x] = 0.4; // zayıf olasılık
  const k = I.kutulariBul(p, w, h, 2, 2);
  assert.equal(k.length, 2);
  const [duz, egik] = k.sort((x, y) => x.y - y.y);
  assert.ok(Math.abs(duz.aci) < 1e-6);
  assert.ok(duz.w > 200 && duz.h > 20 && duz.h < 60, JSON.stringify(duz));
  assert.ok(Math.abs(egik.aci - a) < 0.03, `açı ${egik.aci}`);
  assert.deepEqual({ ...I.detBoyutu(4000, 3000) }, { w: 2048, h: 1536 });
  assert.deepEqual({ ...I.detBoyutu(10, 5) }, { w: 32, h: 32 });
});

test('PP-OCRv5: kutular eğik sayfada da satırlara dizilir, satır içinde soldan sağa ve iki boşlukla', () => {
  const egim = Math.tan((2 * Math.PI) / 180);
  const kutu = (x, y, metin, aci = (2 * Math.PI) / 180) => ({ x, y: y + x * egim, w: 150, h: 30, aci, metin, guven: 0.9 });
  const satirlar = I.satirlaraDiz([
    kutu(600, 100, '141,00'), kutu(20, 100, '1 PAROL 500 MG'), kutu(300, 100, '10 KUTU'),
    kutu(20, 150, 'Ödenecek Tutar:'), kutu(400, 150, '214,10 TL'),
    { ...kutu(20, 200, ''), metin: '' }
  ]);
  assert.deepEqual([...satirlar.map((s) => s.metin)], ['1 PAROL 500 MG  10 KUTU  141,00', 'Ödenecek Tutar:  214,10 TL']);
  assert.equal(satirlar[0].guven, 90);
  assert.ok(satirlar[0].x < 21 && satirlar[0].genislik > 700);
});

test('PP-OCRv5: konumlar taban düzlemine çevrilir, güven 0-100 arasında, boş satır atılır; büyük görsel sınırlanır', () => {
  const O = ocrIc();
  const s = O.paddleSatirlari([
    { metin: '  Fatura  No:  567891 ', x: 100, y: 50, genislik: 400, yukseklik: 40, guven: 97.25 },
    { metin: '', x: 0, y: 0, genislik: 1, yukseklik: 1, guven: 50 },
    { metin: 'X', x: NaN, y: 0, genislik: 1, yukseklik: 1 }
  ], 0.5);
  assert.deepEqual(JSON.parse(JSON.stringify(s)), [{ metin: 'Fatura No: 567891', x: 50, y: 25, genislik: 200, yukseklik: 20, guven: 97.3 }]);
  assert.equal(O.paddleOlcek(1000, 1000), 1);
  assert.ok(Math.abs(O.paddleOlcek(6000, 4000) * O.paddleOlcek(6000, 4000) * 24e6 - 12e6) < 1);
});

test('PP-OCRv5 çıktısı (iki boşluklu sütunlar, barkoda yapışan harf) ayrıştırıcıda okunur', () => {
  const metin = [
    '--- SAYFA 1 ---',
    'DENEME ECZA DEPOSU A.S.',
    'SATICI VKN: 1234567801',
    'Fatura No:  DNM2026000000705',
    'Fatura Tarihi:  05.12.2026',
    '1 DENEME URUN BIR  8699000000015  10 KUTU  50,00  %0  %10  50,00  500,00',
    '2 DENEME URUN IKI8699000000022  2 ADET  100,00  %0  %20  40,00  200,00',
    'Ara Toplam:  700,00',
    'Hesaplanan KDV:  90,00',
    'Ödenecek Tutar:  790,00 TL'
  ].join('\n');
  const f = metindenFaturaCoz(metin);
  assert.equal(f.baslik.fatura_no, 'DNM2026000000705');
  assert.equal(f.baslik.toplam, 790);
  assert.deepEqual(f.kalemler.map((k) => [k.barkod, k.miktar, k.tutar, k.kdv_orani]), [['8699000000015', 10, 500, 10], ['8699000000022', 2, 200, 20]]);
  assert.match(f.kalemler[1].urun_adi, /IKI$/);
  // Kontrol hanesi tutmayan 13 hane ayrılmaz (ürün kodunun parçası olabilir)
  const g = metindenFaturaCoz('1 DENEME URUN KOD8699000000023  2 ADET  100,00  %20  200,00');
  assert.ok(!g.kalemler.some((k) => k.barkod === '8699000000023'));
});

test('PP-OCRv5 dosyaları sunulur: WASM türü, modül türü, modeller; işçiye yalnız kendi yanıtında WASM izni', async () => {
  const { sunucuBaslat } = require('./helpers');
  const s = await sunucuBaslat();
  try {
    const wasm = await fetch(s.base + '/ocr/paddle/ort-wasm-simd-threaded.wasm');
    assert.equal(wasm.status, 200);
    assert.equal(wasm.headers.get('content-type'), 'application/wasm');
    assert.ok((await wasm.arrayBuffer()).byteLength > 1e6);
    const mjs = await fetch(s.base + '/ocr/paddle/ort.wasm.bundle.min.mjs');
    assert.equal(mjs.status, 200);
    assert.match(mjs.headers.get('content-type'), /javascript/);
    await mjs.arrayBuffer();
    for (const ad of ['det.onnx', 'rec.onnx', 'rec.yml']) {
      const y = await fetch(s.base + '/ocr/paddle/' + ad);
      assert.equal(y.status, 200, ad);
      await y.arrayBuffer();
    }
    const yok = await fetch(s.base + '/ocr/paddle/ort.all.min.mjs');
    assert.equal(yok.status, 404, 'paketin geri kalanı sunulmaz');
    await yok.arrayBuffer();
    const isci = await fetch(s.base + '/js/fatura-ocr-isci.js');
    await isci.text();
    assert.equal(isci.status, 200);
    assert.match(isci.headers.get('content-security-policy'), /script-src 'self' 'wasm-unsafe-eval'/);
    const diger = await fetch(s.base + '/js/fatura-ocr.js');
    await diger.text();
    assert.doesNotMatch(diger.headers.get('content-security-policy'), /wasm-unsafe-eval/);
  } finally {
    await s.kapat();
  }
});

test('kurulum küçültmesi: onnxruntime-web yalnız sunulan iki dosyayla kalır, başka paketin alt paketine dokunulmaz', () => {
  const { kucult } = require('../../kurulum/sihirbaz/ocr-paket-kucult.js');
  const { tutulacaklar } = require('../../kurulum/sihirbaz/ocr-paket-kucult.js');
  const PADDLE_ORT_DOSYALARI = tutulacaklar(require('../server/statik'));
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ort-kucult-'));
  try {
    const yaz = (yol, icerik = 'x') => {
      fs.mkdirSync(path.dirname(path.join(kok, yol)), { recursive: true });
      fs.writeFileSync(path.join(kok, yol), icerik);
    };
    fs.writeFileSync(path.join(kok, 'package-lock.json'), JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { dependencies: { express: '1', 'onnxruntime-web': '1' } },
        'node_modules/express': { dependencies: { ortak: '1' } },
        'node_modules/ortak': {},
        'node_modules/onnxruntime-web': { dependencies: { ortak: '1', protobufjs: '1' } },
        'node_modules/protobufjs': { dependencies: { long: '1' } },
        'node_modules/long': {}
      }
    }));
    for (const d of ['express', 'ortak', 'protobufjs', 'long']) yaz(`node_modules/${d}/package.json`, '{}');
    yaz('node_modules/onnxruntime-web/package.json', '{}');
    yaz('node_modules/onnxruntime-web/lib/index.js');
    for (const d of [...PADDLE_ORT_DOSYALARI, 'ort.all.min.mjs', 'ort-wasm-simd-threaded.jsep.wasm']) yaz(`node_modules/onnxruntime-web/dist/${d}`);
    const { silinen } = kucult(kok, PADDLE_ORT_DOSYALARI);
    assert.deepEqual(silinen.sort(), ['long', 'protobufjs']);
    assert.deepEqual(fs.readdirSync(path.join(kok, 'node_modules/onnxruntime-web/dist')).sort(), [...PADDLE_ORT_DOSYALARI].sort());
    assert.ok(!fs.existsSync(path.join(kok, 'node_modules/onnxruntime-web/lib')));
    assert.ok(fs.existsSync(path.join(kok, 'node_modules/ortak/package.json')));
    assert.ok(fs.existsSync(path.join(kok, 'node_modules/express/package.json')));
  } finally {
    fs.rmSync(kok, { recursive: true, force: true });
  }
});

test('kurulum betiği küçültmeyi npm ci sonrasında, statik manifestten önce çalıştırır', () => {
  const betik = fs.readFileSync(path.join(__dirname, '..', '..', 'kurulum', 'sihirbaz', 'paket-hazirla.ps1'), 'utf8');
  const npm = betik.indexOf('npm.cmd ci');
  const kucult = betik.indexOf('ocr-paket-kucult.js');
  const manifest = betik.indexOf("'server\\statik.js'");
  assert.ok(npm > 0 && kucult > npm && manifest > kucult);
});

test('kurulum küçültmesinden sonra sunucu (Node) onnxruntime-web ile model oturumu açabilir', async () => {
  const { kucult, tutulacaklar } = require('../../kurulum/sihirbaz/ocr-paket-kucult.js');
  const { spawnSync } = require('node:child_process');
  const paket = (require.resolve.paths('onnxruntime-web') || []).map((d) => path.join(d, 'onnxruntime-web')).find((d) => fs.existsSync(path.join(d, 'dist')));
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ort-yukle-'));
  try {
    const hedef = path.join(kok, 'node_modules', 'onnxruntime-web');
    fs.mkdirSync(hedef, { recursive: true });
    fs.copyFileSync(path.join(paket, 'package.json'), path.join(hedef, 'package.json'));
    fs.cpSync(path.join(paket, 'dist'), path.join(hedef, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(kok, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies: { 'onnxruntime-web': '1' } }, 'node_modules/onnxruntime-web': {} } }));
    kucult(kok, tutulacaklar(require('../server/statik')));
    const betik = `
      const fs = require('node:fs');
      const { pathToFileURL } = require('node:url');
      (async () => {
        const ort = await import(pathToFileURL(process.argv[1]).href);
        ort.env.wasm.numThreads = 1;
        ort.env.logLevel = 'error';
        const s = await ort.InferenceSession.create(fs.readFileSync(process.argv[2]), { executionProviders: ['wasm'], logSeverityLevel: 3 });
        console.log('TAMAM ' + s.inputNames.length);
      })().catch((e) => { console.error(String(e && e.message || e)); process.exit(1); });`;
    const r = spawnSync(process.execPath, ['-e', betik, path.join(hedef, 'dist', 'ort.wasm.bundle.min.mjs'), path.join(MODEL, 'det.onnx')], { encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, `${r.stderr}`);
    assert.match(r.stdout, /TAMAM/);
  } finally {
    fs.rmSync(kok, { recursive: true, force: true });
  }
});

test('PP-OCR yüklenemezse süreç başına tek, yolsuz uyarı satırı yazılır', () => {
  const m = require('../server/faturaSayfaOcr');
  const satirlar = [];
  const eski = console.warn;
  console.warn = (...a) => satirlar.push(a.join(' '));
  try {
    m._uyariSifirla();
    const e = new Error("no available backend found. ERR: Cannot find module 'C:\\Eczam\\web\\node_modules\\onnxruntime-web\\dist\\x.mjs' imported");
    m._uyar(e);
    m._uyar(e);
  } finally {
    console.warn = eski;
    m._uyariSifirla();
  }
  assert.equal(satirlar.length, 1);
  assert.match(satirlar[0], /PP-OCR yüklenemedi, tesseract/);
  assert.ok(!/Eczam|C:\\/.test(satirlar[0]));
});
