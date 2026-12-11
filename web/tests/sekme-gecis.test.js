const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const kaynak = readFileSync(require.resolve('../public/js/app.js'), 'utf8');

function ortam(devam, UI = {}, document, tarayici = {}) {
  return runInNewContext(kaynak.slice(kaynak.indexOf('const SAKLI_SAYFALAR'), kaynak.indexOf('async function init')) + devam, {
    UI, document, TITLES: {}, WebDil: { t: (metin) => metin }, ...tarayici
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

function rotaOrtami(devam, hash, view) {
  const location = { hash };
  const history = { replaceState: (_durum, _baslik, adres) => { location.hash = adres; } };
  const icerik = { cloneNode: () => ({}), replaceWith() {} };
  const baslik = {};
  const document = { getElementById: (id) => id === 'content' ? icerik : baslik };
  return ortam(devam, { toast() {} }, document, {
    location, history, URLSearchParams,
    NAV: [{ key: 'faturalar' }, { key: 'anasayfa' }],
    menuIcinRolUygunMu: () => true, aktifLinkiGuncelle() {},
    SAYFA_BETIKLERI: { faturalar: ['faturalar'] }, sayfaBetiginiYukle: async () => {},
    Views: { faturalar: { render: () => view(location, history) } }, CURRENT_USER: {}
  });
}

test('geçiş işlenmeden biten görünüm yeni hedefi geri dönüş adresi olarak kaydetmez', async () => {
  const sonuc = await rotaOrtami(`
    (async () => {
      await rotayiRenderEt();
      for (let i = 0; i < 6; i++) SAKLI_SAYFALAR.set(String(i), {
        mesgul: 0, taslak: () => true
      });
      aktifSayfa.taslak = () => true;
      await rotayiRenderEt();
      return location.hash;
    })();
  `, '#faturalar', async (location) => {
    await Promise.resolve();
    location.hash = '#anasayfa';
  });
  assert.equal(sonuc, '#faturalar');
});

test('görünümün eşzamanlı temizlediği sorgu geri dönüş adresinden de kaldırılır', async () => {
  const sonuc = await rotaOrtami(`
    (async () => {
      await rotayiRenderEt();
      return aktifSayfa.adres;
    })();
  `, '#faturalar?durum=hata', async (_location, history) => {
    history.replaceState(null, '', '#faturalar');
  });
  assert.equal(sonuc, '#faturalar');
});
