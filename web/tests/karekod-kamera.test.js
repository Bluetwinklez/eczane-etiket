const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const C = require('../public/mobil/raf-sayim-cekirdek');
const GS1 = require('../public/mobil/gs1');
const T = require('../public/mobil/raf-sayim-tarayici');

const kaynak = (ad) => fs.readFileSync(path.join(__dirname, '../public/mobil', ad), 'utf8');

function sahteDugum(id = '') {
  const siniflar = new Set();
  const ozellikler = new Map();
  const dugum = {
    id,
    isConnected: true,
    hidden: false,
    disabled: false,
    textContent: '',
    innerHTML: '',
    value: '',
    dataset: {},
    style: {},
    classList: {
      add: (...a) => a.forEach((x) => siniflar.add(x)),
      remove: (...a) => a.forEach((x) => siniflar.delete(x)),
      toggle: (x, f) => (f === undefined ? (siniflar.has(x) ? siniflar.delete(x) : siniflar.add(x)) : (f ? siniflar.add(x) : siniflar.delete(x))),
      contains: (x) => siniflar.has(x)
    },
    setAttribute: (k, v) => ozellikler.set(k, String(v)),
    getAttribute: (k) => ozellikler.get(k) ?? null,
    querySelector: () => null,
    querySelectorAll: () => [],
    focus() {},
    remove() {}
  };
  return dugum;
}

const kapanislar = [];
test.afterEach(() => {
  for (const kapat of kapanislar.splice(0)) kapat();
});

async function kameraEkraniAc({
  taslak,
  karekodMenuAcik = true,
  params = {},
  baslat = null,
  rol = 'eczaci',
  get = async () => ({}),
  post = async () => ({})
} = {}) {
  const dugumler = new Map();
  const $ = (secici) => {
    if (!dugumler.has(secici)) dugumler.set(secici, sahteDugum(secici));
    return dugumler.get(secici);
  };
  const belgeOlaylari = new Map();
  const pencereOlaylari = new Map();
  const ekle = (harita, ad, fn) => {
    if (!harita.has(ad)) harita.set(ad, new Set());
    harita.get(ad).add(fn);
  };
  const sil = (harita, ad, fn) => harita.get(ad)?.delete(fn);
  const tetikle = (harita, ad, olay = {}) => {
    for (const fn of [...(harita.get(ad) || [])]) fn(olay);
  };

  const ayarlar = new Map();
  const kayitlar = new Map([[taslak.anahtar, taslak]]);
  const depoObj = {
    kalici: true,
    oku: async (k) => kayitlar.get(k),
    yaz: async (t) => { kayitlar.set(t.anahtar, t); },
    sil: async (k) => { kayitlar.delete(k); },
    hepsi: async () => [...kayitlar.values()]
  };
  let sonCerceve = null;
  let acilanSayfa = null;
  const toastlar = [];
  const doc = {
    visibilityState: 'visible',
    body: { classList: sahteDugum('body').classList },
    addEventListener: (ad, fn) => ekle(belgeOlaylari, ad, fn),
    removeEventListener: (ad, fn) => sil(belgeOlaylari, ad, fn)
  };
  const win = {
    addEventListener: (ad, fn) => ekle(pencereOlaylari, ad, fn),
    removeEventListener: (ad, fn) => sil(pencereOlaylari, ad, fn),
    confirm: () => true,
    EczamGS1: GS1,
    EczamRafSayimCekirdek: { ...C, depo: () => depoObj },
    EczamRafTarayici: {
      ...T,
      baslat: baslat || (async () => ({
        motor: 'zxing',
        dur() {},
        modAyarla(m) { return m; },
        simdiTara: async () => [],
        fener: null,
        yakinlastirma: null,
        odakla: null
      }))
    }
  };
  const ctx = {
    Date, URLSearchParams, Map, Set, Promise, setTimeout, clearTimeout, setInterval: (...args) => setInterval(...args).unref(), clearInterval, performance,
    navigator: { onLine: true },
    location: { hash: '#/raf-sayim-tara?t=' + encodeURIComponent(taslak.anahtar) },
    document: doc,
    window: win
  };
  vm.createContext(ctx);
  vm.runInContext(kaynak('raf-sayim.js'), ctx);

  const ekranTemizle = [];
  const oturumTemizle = [];
  kapanislar.push(() => [...ekranTemizle, ...oturumTemizle].forEach((kapat) => kapat()));
  const ekranlar = ctx.window.EczamRafSayim({
    $, esc: String,
    oturum: { kullanici: { id: 1, sube_id: 1, rol } },
    ekranTemizle, oturumTemizle,
    karekodMenuAcik,
    svg: (ad) => `<svg data-ikon="${ad}"></svg>`,
    cerceve(baslik, aktif, icerik, secenek) { sonCerceve = { baslik, aktif, icerik, secenek }; },
    sayfaAc(html) {
      acilanSayfa = sahteDugum('perde');
      acilanSayfa.innerHTML = html;
      return acilanSayfa;
    },
    toast: (m) => toastlar.push(m),
    yerel: (ad, varsayilan) => ayarlar.get(ad) ?? varsayilan,
    yerelYaz: (ad, v) => ayarlar.set(ad, v),
    get,
    post,
    sunucuBagliMi: () => true
  });

  const p = new URLSearchParams({ t: taslak.anahtar, ...params });
  await ekranlar['raf-sayim-tara'](p);
  return {
    $, ctx, doc, win, ayarlar, toastlar,
    cerceve: () => sonCerceve,
    sayfa: () => acilanSayfa,
    belgeTetikle: (ad, o) => tetikle(belgeOlaylari, ad, o),
    pencereTetikle: (ad, o) => tetikle(pencereOlaylari, ad, o)
  };
}

test('tam ekran kamera alt menüyü gizler, desteklenmeyen fener/zoom gizli kalır ve özellik anahtarı kapatılınca eski ekran açılır', async () => {
  const taslak = C.yeniTaslak({ sahip: '1:1', sayimId: 7, bolumAdi: 'A3 · Üst raf' });
  const tam = await kameraEkraniAc({ taslak, karekodMenuAcik: true });
  assert.equal(tam.cerceve().secenek.tamEkranKamera, true);
  assert.match(tam.cerceve().icerik, /A3 · Üst raf/);
  assert.match(tam.cerceve().icerik, /Çoklu tarama/);
  assert.match(tam.cerceve().icerik, /rs-geri-al/);
  assert.match(tam.cerceve().icerik, /rs-elle-ac/);
  assert.match(tam.cerceve().icerik, /Rafı bitir/);
  assert.equal(tam.$('#rs-fener').hidden, true, 'desteklenmeyen fener gizlenir');
  assert.equal(tam.$('#rs-zoom').hidden, true, 'desteklenmeyen yakınlaştırma gizlenir');

  const eski = await kameraEkraniAc({ taslak, karekodMenuAcik: false });
  assert.equal(eski.cerceve().secenek.tamEkranKamera, undefined);
  assert.match(eski.cerceve().icerik, /Bitir ve kaydet/);
  assert.match(eski.cerceve().icerik, /Taslaklara dön/);
});

test('kamera izni reddedilince çökmez; Ayarlar adımları, Tekrar dene ve Elle giriş sunar', async () => {
  const taslak = C.yeniTaslak({ sahip: '1:1', sayimId: 7, bolumAdi: 'Deneme Raf 1' });
  const r = await kameraEkraniAc({
    taslak,
    baslat: async () => {
      const e = new Error('İzin yok');
      e.name = 'NotAllowedError';
      throw e;
    }
  });
  assert.match(r.$('#rs-kamera').innerHTML, /Kamera izni verilmedi/);
  assert.match(r.$('#rs-kamera').innerHTML, /Ayarlar › Eczam › Kamera/);
  assert.match(r.$('#rs-kamera').innerHTML, /rs-kamera-tekrar/);
  assert.match(r.$('#rs-kamera').innerHTML, /rs-kamera-elle/);
});

test('ürün ve başka raf etiketi aynı karedeyse önceki rafta kutu saymaz ve raf seçimine geçer', async () => {
  const { randomUUID } = require('node:crypto');
  const taslak = C.yeniTaslak({ sahip: '1:1', sayimId: 7, bolumAdi: 'Deneme Raf A' });
  const id = randomUUID();
  const kod = GS1.RAF_ETIKETI_ONEKI + id;
  let okundu;
  let durdu = false;
  const r = await kameraEkraniAc({
    taslak,
    baslat: async (_, ayar) => {
      okundu = ayar.okundu;
      return { dur: () => { durdu = true; } };
    },
    get: async (yol) => {
      assert.equal(yol, '/api/raf-sayim/etiketler/' + id);
      return { id, ad: 'Deneme Raf B' };
    }
  });
  assert.deepEqual(Array.from(okundu([kod, ']d2010869950401001221DENEME1\x1d17291231'])), ['yoksay', 'yoksay']);
  await new Promise((tamam) => setImmediate(tamam));
  assert.equal(durdu, true);
  assert.equal(r.ctx.location.hash, '#/tara?ekran=yeni&etiket=' + id);
  assert.equal(taslak.okumalar.length, 0);
});

test('arka plana geçince kamera ve fener kapanır, geri dönünce aynı raf ve sayımla yeniden açılır', async () => {
  const taslak = C.yeniTaslak({ sahip: '1:1', sayimId: 9, bolumAdi: 'Deneme Raf 2' });
  let acilisSayisi = 0;
  let kapanisSayisi = 0;
  const r = await kameraEkraniAc({
    taslak,
    baslat: async () => {
      acilisSayisi++;
      return {
        motor: 'zxing',
        dur() { kapanisSayisi++; },
        modAyarla(m) { return m; },
        simdiTara: async () => [],
        fener: async () => true,
        yakinlastirma: null,
        odakla: null
      };
    }
  });
  assert.equal(acilisSayisi, 1);
  assert.equal(kapanisSayisi, 0);

  r.doc.visibilityState = 'hidden';
  r.belgeTetikle('visibilitychange');
  assert.equal(kapanisSayisi, 1, 'arka planda kamera ve fener kapatılır');

  r.doc.visibilityState = 'visible';
  r.belgeTetikle('visibilitychange');
  await new Promise((tamam) => setTimeout(tamam, 10));
  assert.equal(acilisSayisi, 2, 'geri dönünce aynı raf kamerası yeniden açılır');
  assert.equal(r.ctx.location.hash, '#/raf-sayim-tara?t=' + encodeURIComponent(taslak.anahtar));
});

test('gerekçeli geri alma: yerel bekleyen okuma gerekçeyle kaldırılır, onaylı okuma sunucu onayı ister', () => {
  const taslak = C.yeniTaslak({ sahip: '1:1', sayimId: 5, bolumAdi: 'Deneme Raf 3' });
  const k1 = C.okumaEkle(taslak, '\x1d010869950401001221SERI101\x1d17280101\x1d10LOT1');
  assert.equal(k1.durum, 'yeni');
  assert.equal(C.okumaGeriAl(taslak, k1.okuma.id, { gerekce: 'ab' }).durum, 'gerekce_gerekli');
  const geri = C.okumaGeriAl(taslak, k1.okuma.id, { gerekce: 'Yanlış raftan okutuldu' });
  assert.equal(geri.durum, 'yerel_geri_alindi');
  assert.equal(taslak.okumalar.length, 0);
  assert.equal(taslak.geri_almalar.length, 1);
  assert.equal(taslak.geri_almalar[0].gerekce, 'Yanlış raftan okutuldu');

  const k2 = C.okumaEkle(taslak, '\x1d010869950401001221SERI102\x1d17280101\x1d10LOT1');
  k2.okuma.gonderildi = true;
  k2.okuma.sonuc = { durum: 'eklendi', sayima_alindi: true, ilac_id: 11, ilac_adi: 'Deneme Urun 1', sayilan: 1 };
  assert.equal(C.raftaOnayliAdet(taslak, k2.okuma), 1);
  assert.equal(C.okumaGeriAl(taslak, k2.okuma.id, { gerekce: 'Yanlış kutu' }).durum, 'sunucu_gerekli');
  assert.equal(C.okumaGeriAl(taslak, k2.okuma.id, { gerekce: 'Yanlış kutu', sunucuOnayli: true }).durum, 'sunucudan_geri_alindi');
  assert.equal(taslak.okumalar.length, 0);
});

test('kamera kareleri kaydedilmez veya gönderilmez ve mobil.js tam ekran kamera modunda alt menüyü gizler', () => {
  const tarayici = kaynak('raf-sayim-tarayici.js');
  const worker = kaynak('raf-sayim-worker.js');
  for (const kod of [tarayici, worker]) {
    assert.doesNotMatch(kod, /toDataURL|toBlob|fetch\(/);
  }
  const mobil = kaynak('mobil.js');
  assert.match(mobil, /kamera-tam-ekran/);
  assert.match(mobil, /gezinme\.hidden = true/);
  assert.match(kaynak('sw.js'), /\/mobil\/raf-sayim-worker\.js/);
});
