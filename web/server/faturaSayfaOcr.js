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

// Tarayıcı işçisinin saf işlevleri (kutu bulma, tensör, sözlük, yön bulma) aynen kullanılır. Dosya bu bağlamda bir işlevin
// içinde çalıştırılır: ayrı bağlamda (runInNewContext) her Math/dizi erişimi yavaş genel nesne yoklamasına döner.
let ic = null;
function isciIc() {
  if (ic) return ic;
  const dosya = path.join(__dirname, '..', 'public', 'js', 'fatura-ocr-isci.js');
  const kapsam = {};
  vm.runInThisContext(`(function (self) {\n${fs.readFileSync(dosya, 'utf8')}\n})`, { filename: dosya })(kapsam);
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

// PP-OCR yüklenemeyince (tesseract'a düşülür) süreç başına tek uyarı satırı; yalnız hata türü ve kısa ileti, yol/veri yok
let uyarildi = false;
function uyar(e) {
  if (uyarildi) return;
  uyarildi = true;
  const ileti = String(e?.message || e).split('\n')[0].replace(/[A-Za-z]:[\\/][^\s'")]*|\/[^\s'")]*\/[^\s'")]*/g, '<yol>').slice(0, 200);
  console.warn(`[ocr] UYARI: PP-OCR yüklenemedi, tesseract'a düşülüyor (Türkçe fatura okuma kalitesi düşer): ${ileti}`);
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
    uyar(e);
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

// Okunan kutulardan sayfanın düz metni: tarayıcı işçisinin satır dizme ve metin kurma işlevleri aynen (satırlaraDiz +
// sayfaMetni). Öğrenen okumanın yerel ayrıştırması tarayıcının gönderdiği ocr_metin ile aynı metni görür.
// kutular: [{ x, y, w, h, aci, metin }] (metin: ctcCoz çıktısı)
function kutuMetni(kutular) {
  const I = isciIc();
  return I.sayfaMetni(I.satirlaraDiz(kutular.map((k) => ({ ...k }))));
}

let sira = Promise.resolve();
// Gri görüntüyü okur. Önce sayfa yönü bulunur (yan ya da ters çekilmiş fotoğraf); gerekirse görüntü döndürülür ve okuma
// döndürülmüş görüntü üzerinde yapılır. Döner: { kelimeler: [{ metin, kutu }], metin, egim, yon, resim } (metin: tarayıcıyla
// aynı düz sayfa metni; egim: kutu açılarının ortancası, radyan; yon: saat yönünde uygulanan döndürme, derece; resim: okunan görüntü, yon 0 ise girişin kendisi;
// kelime kutuları bu görüntünün pikselindedir)
function oku(resim) {
  const is = sira.then(async () => {
    const motor = await yukle();
    const I = isciIc();
    const rgbaYap = ({ genislik, yukseklik, gri }) => {
      const rgba = new Uint8ClampedArray(genislik * yukseklik * 4);
      for (let p = 0; p < gri.length; p++) {
        const o = p * 4;
        rgba[o] = rgba[o + 1] = rgba[o + 2] = gri[p];
        rgba[o + 3] = 255;
      }
      return { data: rgba, width: genislik, height: yukseklik };
    };
    let img = rgbaYap(resim);
    const { yon } = await I.yonBul(motor, img);
    if (yon) {
      const d = I.goruntuDondur({ data: resim.gri, width: resim.genislik, height: resim.yukseklik }, yon, 1);
      resim = { genislik: d.width, yukseklik: d.height, gri: d.data };
      img = rgbaYap(resim);
    }
    // Metin bulma tarayıcı işçisiyle aynı boyutta (varsayılan uzun kenar): aynı kutular, aynı metin
    const kutular = await I.detCalistir(motor, img);
    const kelimeler = [];
    for (const k of kutular) {
      // Olay döngüsü döner: ana süreç kapanınca OCR süreci sayfa bitmeden çıkabilir
      await new Promise((r) => setImmediate(r));
      const o = await I.recCalistir(motor, img, k);
      const [, T, C] = o.dims;
      Object.assign(k, I.ctcCoz(o.data, T, C, motor.sozluk));
      kelimeler.push(...kelimelereBol(k, ctcKarakterler(o.data, T, C, motor.sozluk), T));
    }
    const acilar = kutular.map((k) => k.aci || 0).sort((a, b) => a - b);
    kutular.push(...I.okunmamisMfBul(kutular, img));
    return { kelimeler, metin: kutuMetni(kutular), egim: acilar.length ? acilar[acilar.length >> 1] : 0, yon, resim };
  });
  sira = is.catch(() => {});
  return is;
}

module.exports = { yukle, _uyar: uyar, _uyariSifirla: () => { uyarildi = false; }, oku, kelimelereBol, ctcKarakterler, kutuMetni, ic: isciIc };
