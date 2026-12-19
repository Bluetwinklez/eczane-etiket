// Sunucuda yerel PP-OCRv5 (metin bulma + Latin okuma): tarayıcıdaki işçiyle (public/js/fatura-ocr-isci.js) aynı modeller,
// aynı ön/son işlem kodu ve aynı onnxruntime-web WASM çekirdeği (kurulum paketinde tutulan iki dosya). İnternet gerekmez.
// Kişisel bilgi maskesi (faturaKisiselMaske) bu okumanın döndürülmüş kutularını kullanır: eğik fotoğrafta ve termal
// fişte de satır ve kelime konumu bulunur. Çıktı kelime düzeyindedir; kelimenin satır içindeki yeri CTC adımlarından gelir.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const MODEL = path.join(__dirname, '..', 'public', 'ocr', 'paddle');
const REC_YUKSEKLIK = 48;
const REC_EN_GENIS = 3200;
const DET_ORT = [0.485, 0.456, 0.406];
const DET_STD = [0.229, 0.224, 0.225];

// Tarayıcı işçisinin saf işlevleri (kutu bulma, tensör, sözlük) aynen kullanılır
let ic = null;
function isciIc() {
  if (ic) return ic;
  const kapsam = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'fatura-ocr-isci.js'), 'utf8'),
    { self: kapsam, Math, Float32Array, Uint8Array, Infinity, JSON, Error, String });
  ic = kapsam.FaturaOcrIsci._ic;
  return ic;
}

function ortYolu() {
  const ad = 'ort.wasm.bundle.min.mjs';
  const { PADDLE_ORT_DOSYALARI } = require('./statik');
  if (!PADDLE_ORT_DOSYALARI.includes(ad)) throw new Error('onnxruntime modülü listede yok');
  const kok = (require.resolve.paths('onnxruntime-web') || [])
    .map((d) => path.join(d, 'onnxruntime-web'))
    .find((d) => fs.existsSync(path.join(d, 'dist', ad)));
  if (!kok) throw new Error('onnxruntime-web bulunamadı');
  return path.join(kok, 'dist', ad);
}

let motor = null;
// Modeller bir kez yüklenir; yükleme başarısızsa söz reddedilir ve sonraki çağrı yeniden dener
function yukle() {
  motor ??= (async () => {
    const ort = await import(pathToFileURL(ortYolu()).href);
    ort.env.wasm.numThreads = 1;
    ort.env.logLevel = 'error';
    const secenek = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 };
    const sozluk = isciIc().sozlukCoz(fs.readFileSync(path.join(MODEL, 'rec.yml'), 'utf8'));
    const det = await ort.InferenceSession.create(fs.readFileSync(path.join(MODEL, 'det.onnx')), secenek);
    const rec = await ort.InferenceSession.create(fs.readFileSync(path.join(MODEL, 'rec.onnx')), secenek);
    return { ort, det, rec, sozluk };
  })().catch((e) => {
    motor = null;
    throw e;
  });
  return motor;
}

// CTC çözümü, karakterlerin adım konumuyla: [{ k, adim }]
function ctcKarakterler(veri, T, C, sozluk) {
  const cikti = [];
  let onceki = 0;
  for (let i = 0; i < T; i++) {
    const bas = i * C;
    let en = 0;
    for (let c = 1; c < C; c++) if (veri[bas + c] > veri[bas + en]) en = c;
    if (en && en !== onceki) cikti.push({ k: sozluk[en] ?? '', adim: i });
    onceki = en;
  }
  return cikti;
}

// Bir metin kutusunu (döndürülmüş dikdörtgen) kelimelere böler. Kelime kutusu, kutunun kendi ekseninde u aralığıdır.
// Döner: [{ metin, kutu: { cx, cy, w, h, aci } }] (görüntü pikseli)
function kelimelereBol(k, karakterler, T) {
  const c = Math.cos(k.aci || 0);
  const s = Math.sin(k.aci || 0);
  const mx = k.x + k.w / 2;
  const my = k.y + k.h / 2;
  const u = (adim) => ((adim + 0.5) / T) * k.w;
  const gruplar = [];
  let grup = null;
  for (const ch of karakterler) {
    if (ch.k === ' ' || !ch.k) {
      grup = null;
      continue;
    }
    if (!grup) gruplar.push((grup = { metin: '', ilk: ch.adim, son: ch.adim }));
    grup.metin += ch.k;
    grup.son = ch.adim;
  }
  const harf = karakterler.filter((ch) => ch.k && ch.k !== ' ').length;
  const adim = harf ? k.w / harf : k.w;
  return gruplar.map((g, n) => {
    const u0 = n === 0 ? 0 : Math.max(0, u(g.ilk) - 0.6 * adim);
    const u1 = n === gruplar.length - 1 ? k.w : Math.min(k.w, u(g.son) + 0.6 * adim);
    const um = (u0 + u1) / 2 - k.w / 2;
    return { metin: g.metin, kutu: { cx: mx + um * c, cy: my + um * s, w: Math.max(1, u1 - u0), h: k.h, aci: k.aci || 0 } };
  });
}

let sira = Promise.resolve();
// Gri görüntüyü okur. Döner: { kelimeler: [{ metin, kutu }], egim } (egim: kutu açılarının ortancası, radyan)
function oku({ genislik, yukseklik, gri }) {
  const is = sira.then(async () => {
    const { ort, det, rec, sozluk } = await yukle();
    const I = isciIc();
    const rgba = new Uint8ClampedArray(genislik * yukseklik * 4);
    for (let p = 0; p < gri.length; p++) {
      const o = p * 4;
      rgba[o] = rgba[o + 1] = rgba[o + 2] = gri[p];
      rgba[o + 3] = 255;
    }
    const img = { data: rgba, width: genislik, height: yukseklik };
    const { w, h } = I.detBoyutu(genislik, yukseklik, 1600);
    const giris = I.tensorVerisi(img, 0, 0, genislik, yukseklik, w, h, (v, c) => (v - DET_ORT[c]) / DET_STD[c]);
    const detCikti = (await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', giris, [1, 3, h, w]) }))[det.outputNames[0]];
    const kutular = I.kutulariBul(detCikti.data, w, h, genislik / w, yukseklik / h);
    const kelimeler = [];
    for (const k of kutular) {
      const rw = Math.max(16, Math.min(REC_EN_GENIS, Math.round((REC_YUKSEKLIK * k.w) / k.h)));
      const veri = I.tensorVerisi(img, k.x, k.y, k.w, k.h, rw, REC_YUKSEKLIK, (v) => (v - 0.5) / 0.5, k.aci);
      const o = (await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', veri, [1, 3, REC_YUKSEKLIK, rw]) }))[rec.outputNames[0]];
      const [, T, C] = o.dims;
      kelimeler.push(...kelimelereBol(k, ctcKarakterler(o.data, T, C, sozluk), T));
    }
    const acilar = kutular.map((k) => k.aci || 0).sort((a, b) => a - b);
    return { kelimeler, egim: acilar.length ? acilar[acilar.length >> 1] : 0 };
  });
  sira = is.catch(() => {});
  return is;
}

module.exports = { yukle, oku, kelimelereBol, ctcKarakterler };
