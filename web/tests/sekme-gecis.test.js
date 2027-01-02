const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const kaynak = readFileSync(require.resolve('../public/js/app.js'), 'utf8');

function ortam(devam, UI = {}, document) {
  return runInNewContext(kaynak.slice(kaynak.indexOf('const SAKLI_SAYFALAR'), kaynak.indexOf('async function rotayiRenderEt')) + devam, {
    UI, document, TITLES: {}, WebDil: { t: (metin) => metin }
  });
}

test('saklanan içerik ve pencere düğümleri aynı kapalı köke taşınır', () => {
  const tasinan = [];
  const kutu = { appendChild() {} };
  const kok = {
    appendChild: (dugum) => tasinan.push(dugum),
    append: (...dugumler) => tasinan.push(...dugumler)
  };
  const pencere = { isConnected: true, hasAttribute: () => true };
  const content = { cloneNode() {}, replaceWith() {}, removeAttribute() {}, dataset: {} };
  const document = {
    getElementById: () => kutu,
    querySelectorAll: () => [pencere],
    createElement: () => ({
      dataset: {},
      attachShadow({ mode }) {
        assert.equal(mode, 'closed');
        return kok;
      }
    })
  };
  const saklanan = ortam(`
    aktifSayfa = { key: 'faturalar', mesgul: 1, pencereler: [UI.pencere], content: UI.content };
    sayfayiBirak('destek', '#destek');
    SAKLI_SAYFALAR.get('faturalar').sakliKok;
  `, { content, pencere }, document);
  assert.equal(saklanan, kok);
  assert.deepEqual(tasinan, [content, pencere]);
});

test('altı sayfa doluyken en eski boşta sayfa atılır, taslak ve süren iş saklanır', () => {
  const atilanlar = [];
  const durum = ortam(`
    for (const [key, mesgul, taslak] of [
      ['taslak', 0, true], ['suren', 1, false], ['eski', 0, false],
      ['yeni', 0, false], ['bir', 0, true], ['iki', 1, false]
    ]) {
      SAKLI_SAYFALAR.set(key, {
        mesgul, taslak: () => taslak, alanlar: new Map(), pencereler: [],
        content: { remove: () => UI.atildi(key) }
      });
    }
    ({ limit: SAKLI_SINIR, yerAcildi: saklamaYeriAc('hedef'), kalan: SAKLI_SAYFALAR.size });
  `, { atildi: (key) => atilanlar.push(key) });
  assert.equal(durum.limit, 6);
  assert.equal(durum.yerAcildi, true);
  assert.equal(durum.kalan, 5);
  assert.deepEqual(atilanlar, ['eski']);
});

test('altı taslak korunur ve saklı sayfaya dönüş için takasa izin verilir', () => {
  const sonuc = ortam(`
    for (let i = 0; i < 6; i++) SAKLI_SAYFALAR.set(String(i), {
      mesgul: 0, taslak: () => true, alanlar: new Map(), pencereler: []
    });
    ({ yeni: saklamaYeriAc('yeni'), takas: saklamaYeriAc('0'), kalan: SAKLI_SAYFALAR.size });
  `);
  assert.equal(sonuc.yeni, false);
  assert.equal(sonuc.takas, true);
  assert.equal(sonuc.kalan, 6);
});

test('başarısız istek arkada başarı bildirimi üretmez', () => {
  const iletiler = [];
  const sonuc = ortam(`
    const sayfa = {
      key: 'deneme', mesgul: 1, alanlar: new Map(), pencereler: [],
      bitti: false, bildir: false, content: { remove() {} }
    };
    SAKLI_SAYFALAR.set(sayfa.key, sayfa);
    sayfaIsiBitti(sayfa, true, false);
    ({ mesgul: sayfa.mesgul, bitti: sayfa.bitti });
  `, { toast: (ileti) => iletiler.push(ileti) });
  assert.equal(sonuc.mesgul, 0);
  assert.equal(sonuc.bitti, false);
  assert.deepEqual(iletiler, []);
});

test('geciken görünüm dolu taslak listesinde geri dönülecek adresi değiştirmez', async () => {
  const location = { hash: '#destek' };
  const iletiler = [];
  let cizimBitsin;
  const cizim = new Promise((resolve) => { cizimBitsin = resolve; });
  let cizimBasladi;
  const basladi = new Promise((resolve) => { cizimBasladi = resolve; });
  const content = { cloneNode: () => ({}), replaceWith() {} };
  const sonuc = runInNewContext(kaynak.slice(kaynak.indexOf('const SAKLI_SAYFALAR'), kaynak.indexOf('async function init()')) + `
    (async () => {
      for (let i = 0; i < 6; i++) SAKLI_SAYFALAR.set(String(i), {
        mesgul: 0, taslak: () => true, alanlar: new Map(), pencereler: []
      });
      const ilkCizim = rotayiRenderEt();
      await UI.cizimBasladi;
      aktifSayfa.taslak = () => true;
      location.hash = '#anasayfa';
      UI.cizimBitsin();
      await ilkCizim;
      await rotayiRenderEt();
      return aktifSayfa.key;
    })();
  `, {
    UI: { cizimBasladi: basladi, cizimBitsin, toast: (ileti) => iletiler.push(ileti) },
    document: { getElementById: (id) => id === 'content' ? content : { replaceChildren() {} } },
    location, URLSearchParams, TITLES: {}, WebDil: { t: (metin) => metin },
    history: { replaceState: (_state, _title, adres) => { location.hash = adres; } },
    NAV: [{ key: 'destek' }, { key: 'anasayfa' }], menuIcinRolUygunMu: () => true,
    aktifLinkiGuncelle() {}, SAYFA_BETIKLERI: { destek: ['destek'] }, sayfaBetiginiYukle() {},
    Views: { destek: { render: () => { cizimBasladi(); return cizim; } } }, CURRENT_USER: {}
  });
  assert.equal(await sonuc, 'destek');
  assert.equal(location.hash, '#destek');
  assert.match(iletiler[0], /Altı sayfada yarım iş/);
});

test('Stok Analizi görünmeyen sekmedeki aramayı taslak olarak bildirir', async () => {
  const betik = readFileSync(require.resolve('../public/js/views/stokAnalizi.js'), 'utf8');
  const Views = {};
  const alan = { value: '' };
  const dinleyiciler = {};
  const icerik = { isConnected: true, querySelector: () => null };
  const dugumler = new Map([
    ['#sa-ara', alan], ['#sa-icerik', icerik], ['#sa-sirala', {}], ['#sa-kartlar', {}],
    ['#sa-excel', {}], ['#sa-devam', {}], ['#sa-sayi', {}]
  ]);
  const kok = {
    querySelector: (secici) => dugumler.get(secici),
    querySelectorAll: () => [],
    addEventListener: (olay, dinleyici) => { dinleyiciler[olay] = dinleyici; }
  };
  let taslakVar = () => false;
  runInNewContext(betik, {
    Views, URLSearchParams, UI: { tl: String, yuzde: String, kilitli: (f) => f },
    Api: { get: async () => ({ ozet: {}, esikler: {}, urunler: [], skt: [], siparis_idleri: [], toplam: 0 }) },
    SayfaIsleri: { taslak: (_kok, denetle) => { taslakVar = denetle; } },
    setTimeout() {}, clearTimeout() {}
  });
  alan.addEventListener = kok.addEventListener;
  dugumler.get('#sa-sirala').addEventListener = () => {};
  dugumler.set('#sa-gun', { addEventListener() {} });
  await Views.stokAnalizi.render(kok);
  assert.equal(taslakVar(), false);
  alan.value = 'Deneme Urun 1';
  dinleyiciler.input();
  dinleyiciler.click({ target: { closest: () => ({ dataset: { sekme: 'skt' } }) } });
  assert.equal(alan.value, '');
  assert.equal(taslakVar(), true);
});

test('geciken başvuru sonuçları Reçete Kontrol arama alanını yeniden çizmez', async () => {
  const betik = readFileSync(require.resolve('../public/js/views/receteKontrol.js'), 'utf8');
  const liste = {};
  const alan = { value: 'Deneme' };
  const dugumler = new Map([['#rk-bv-ara', alan], ['#rk-bv-liste', liste], ['#rk-bv-form-yeri', {}]]);
  const el = { isConnected: true, querySelector: (secici) => dugumler.get(secici), querySelectorAll: () => [] };
  let yanitla;
  const yanit = new Promise((resolve) => { yanitla = resolve; });
  const cizim = runInNewContext(betik.slice(betik.indexOf('  async function basvuruCiz()'), betik.indexOf('  function basvuruBagla()')) + '\nbasvuruCiz();', {
    $: () => el, Api: { get: () => yanit }, esc: String,
    durum: { bvIstek: 0, bvTur: 'medula_uyari', bvQ: 'Deneme', yazabilir: false }
  });
  alan.value = 'Deneme Urun 1';
  yanitla({ kayitlar: [], turler: {} });
  await cizim;
  assert.equal(el.innerHTML, undefined);
  assert.match(liste.innerHTML, /Bu aramaya uyan kayıt yok/);
  assert.equal(alan.value, 'Deneme Urun 1');
});

test('başvuru formu bekleyen kategori isteği sırasında gösterilen türle kaydedilir', async () => {
  const betik = readFileSync(require.resolve('../public/js/views/receteKontrol.js'), 'utf8');
  const dinleyiciler = {};
  const kart = { addEventListener: (olay, dinleyici) => { dinleyiciler[olay] = dinleyici; } };
  const form = {
    getAttribute: () => 'rk-bv-form',
    parentElement: { dataset: { tur: 'medula_uyari' } },
    elements: { id: { value: '' }, kod: { value: '' }, baslik: { value: 'Deneme' }, metin: { value: '' }, dogrulandi: { checked: false } },
    reset() {}
  };
  let kaydedilenTur;
  runInNewContext(betik.slice(betik.indexOf('  function basvuruBagla()'), betik.indexOf('  const view =')) + '\nbasvuruBagla();', {
    $: () => kart, durum: { bvTur: 'brans_rapor' }, basvuruCiz() {}, UI: { toast() {}, kilitli: (f) => f },
    Api: { post: async (_adres, govde) => { kaydedilenTur = govde.tur; } }
  });
  await dinleyiciler.submit({ target: form, preventDefault() {}, stopPropagation() {} });
  assert.equal(kaydedilenTur, 'medula_uyari');
});

test('Faturalar listesi geç çizildiğinde arama düğümü ve odağı korunur', async () => {
  const betik = readFileSync(require.resolve('../public/js/views/faturalar.js'), 'utf8');
  const kok = {};
  const alan = { value: 'Deneme', focus() { kok.activeElement = this; } };
  kok.activeElement = alan;
  let arama = alan;
  const ilkListe = { isConnected: true, replaceWith(yeni) { this.isConnected = false; listeKarti = yeni; } };
  let listeKarti = ilkListe;
  const container = {
    isConnected: true,
    ownerDocument: {
      createElement(etiket) {
        assert.equal(etiket, 'section');
        return { setAttribute(ad, deger) { this[ad] = deger; } };
      }
    },
    getRootNode: () => kok,
    querySelector: (secici) => secici === '#fa-q' ? arama : secici === '#fa-liste-kart' ? listeKarti : { addEventListener() {} },
    querySelectorAll: () => [],
    set innerHTML(_html) {
      kok.activeElement = null;
      arama = { addEventListener() {}, replaceWith(dugum) { arama = dugum; } };
    }
  };
  let yanitla;
  const yanit = new Promise((resolve) => { yanitla = resolve; });
  const cizim = runInNewContext(betik.slice(betik.indexOf('  async function listeCiz('), betik.indexOf('    async function fotoGonder(')) + '\n} listeCiz(container, view);', {
    container, view: { filtre: { q: 'Deneme' } }, listeIstekleri: new WeakMap(), URLSearchParams,
    Api: { kisaSureli: () => ({}), get: (adres) => adres.startsWith('/api/faturalar?') ? yanit : { tedarikciler: [] } },
    DURUM_SECENEK: [], DURUM_CIPLERI: [], ODEME_HIZLI: [], ODEME_SEKLI: {}, TIP_SECENEK: [], UI: { tl: String, esc: String, kilitli: (f) => f }, WebDil: { t: String }, yzUyarisi: () => '',
    faturaSayisi: String, belgeParasi: String, ONAY_ROLLERI: ['admin', 'eczaci'], DONEMLER: [], donemBul: () => '', suzgecOzeti: () => [], suzgecSayisi: () => 0,
    ustOge: (kok, secici) => kok.querySelector(secici)
  });
  alan.value = 'Deneme Urun 1 ';
  yanitla({ kayitlar: [], sonraki_imlec: null });
  await cizim;
  assert.equal(arama, alan);
  assert.equal(arama.value, 'Deneme Urun 1 ');
  assert.equal(kok.activeElement, alan);
  assert.equal(ilkListe.isConnected, false);
  assert.notEqual(listeKarti, ilkListe);
  assert.equal(listeKarti.id, 'fa-liste-kart');
  assert.equal(listeKarti['aria-labelledby'], 'fa-liste-baslik');
  assert.match(listeKarti.innerHTML, /Süzgeç açık olduğu için liste boş görünüyor/);
});
