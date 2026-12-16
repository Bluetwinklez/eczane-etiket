const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

const satisKaynak = readFileSync(require.resolve('../public/js/views/satis.js'), 'utf8');
const camCss = readFileSync(require.resolve('../public/css/cam.css'), 'utf8');
const gostergeCss = readFileSync(require.resolve('../public/css/gosterge.css'), 'utf8');

function sahteOge(id = '') {
  const olaylar = {};
  return {
    id,
    value: '',
    max: '',
    checked: false,
    hidden: false,
    innerHTML: '',
    textContent: '',
    className: '',
    dataset: {},
    style: {},
    isConnected: true,
    odakSayisi: 0,
    addEventListener(ad, fn) {
      if (!olaylar[ad]) olaylar[ad] = [];
      olaylar[ad].push(fn);
    },
    async tetikle(ad, olay = {}) {
      for (const fn of olaylar[ad] || []) {
        await fn({ target: this, preventDefault() {}, ...olay });
      }
    },
    focus() {
      this.odakSayisi += 1;
      if (this._doc) this._doc.activeElement = this;
    },
    replaceChildren() { this.innerHTML = ''; },
    insertAdjacentHTML(_konum, html) { this.innerHTML += html; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return this; }
  };
}

async function satisGorunumunuAc({ fetchImpl }) {
  const ogeler = {};
  const doc = {
    activeElement: null,
    getElementById(id) {
      if (!ogeler[id]) {
        ogeler[id] = sahteOge(id);
        ogeler[id]._doc = doc;
      }
      return ogeler[id];
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {}
  };
  ogeler['pos-sepet-cubuk'] = Object.assign(sahteOge('pos-sepet-cubuk'), {
    querySelector: () => sahteOge()
  });

  const isaretler = [];
  const olcumler = [];
  const toastlar = [];
  const Views = {};

  const container = {
    isConnected: true,
    innerHTML: '',
    querySelector: (sel) => {
      if (sel === '#pos-musteri') return doc.getElementById('pos-musteri');
      return null;
    },
    querySelectorAll: () => []
  };

  const zamanlayicilar = new Set();
  const izliSetTimeout = (fn, ms) => {
    const id = setTimeout(() => {
      zamanlayicilar.delete(id);
      fn();
    }, ms);
    zamanlayicilar.add(id);
    return id;
  };
  const izliClearTimeout = (id) => {
    zamanlayicilar.delete(id);
    clearTimeout(id);
  };
  const temizle = () => {
    for (const id of zamanlayicilar) clearTimeout(id);
    zamanlayicilar.clear();
  };

  const sandbox = {
    document: doc,
    window: {
      dispatchEvent() {},
      location: { href: '', pathname: '/', origin: 'http://127.0.0.1' },
      UrunSecici: { html: () => '<input id="pos-musteri" />', bagla: () => ({ urun: () => null, sec() {} }) }
    },
    location: { hash: '#satis', pathname: '/', origin: 'http://127.0.0.1' },
    CustomEvent: class CustomEvent { constructor(name, init) { this.name = name; this.detail = init?.detail; } },
    URLSearchParams,
    AbortController,
    setTimeout: izliSetTimeout,
    clearTimeout: izliClearTimeout,
    requestAnimationFrame: (cb) => cb(),
    performance: {
      mark: (ad) => isaretler.push(ad),
      measure: (ad, bas, bit) => olcumler.push({ ad, bas, bit })
    },
    sessionStorage: { getItem: () => null, removeItem() {} },
    CURRENT_USER: { rol: 'admin' },
    WebDil: { dil: 'tr', t: (s) => s },
    Ikon: { svg: () => '' },
    SayfaIsleri: { taslak() {}, pencereAc: () => sahteOge(), izle: async (_c, fn) => fn() },
    UI: {
      esc: (s) => String(s ?? ''),
      tl: (n) => `${Number(n || 0).toFixed(2)} TL`,
      tarih: (s) => String(s ?? ''),
      RECETE_TURLERI: { beyaz: 'Beyaz' },
      karekodaBenziyor: () => false,
      toast: (msg, tip) => toastlar.push({ msg, tip }),
      openModal: () => sahteOge(),
      closeModal() {}
    },
    Api: {
      get: async (url) => {
        if (url === '/api/ayarlar') return { kasiyer_indirim_limiti: 100 };
        if (url === '/api/ayarlar/doviz-kurlari') return { kurlar: {} };
        return [];
      },
      post: async (url) => {
        if (url === '/api/urun-rehberi/sepet' || url === '/api/oneriler/sepet') return [];
        return { kalemler: [], ara_toplam: 0, toplam_tutar: 0, kampanya_indirimi: 0, indirim_tutari: 0, alerji: [], etkilesimler: [], mukerrer: [], hasta: [] };
      }
    },
    fetch: fetchImpl,
    Views
  };

  runInNewContext(satisKaynak, sandbox);
  await Views.satis.render(container, { user: { rol: 'admin' } });
  return { doc, ogeler, isaretler, olcumler, toastlar, temizle };
}

test('satis: barkod Enter tam barkod sorgusu yapar ve yalniz gercek sepet mutasyonunu isaretler', async () => {
  const istenenUrller = [];
  const urunler = {
    '8699900000001': { id: 1, ad: 'Deneme Urun 1', barkod: '8699900000001', satis_fiyati: 25, stok: 5, receteli: 0 },
    '8699900000002': { id: 2, ad: 'Stoksuz Urun', barkod: '8699900000002', satis_fiyati: 10, stok: 0, receteli: 0 }
  };
  const { doc, isaretler, olcumler, temizle } = await satisGorunumunuAc({
    fetchImpl: async (url) => {
      istenenUrller.push(url);
      const u = new URL('http://localhost' + url);
      const b = u.searchParams.get('barkod');
      const satirlar = b && urunler[b] ? [urunler[b]] : [];
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({ satirlar, toplam: satirlar.length })
      };
    }
  });
  try {
    const arama = doc.getElementById('pos-arama');
    arama.value = '8699900000001';
    await arama.tetikle('keydown', { key: 'Enter' });

    assert.equal(istenenUrller[0], '/api/ilaclar/ara?barkod=8699900000001&limit=1');
    assert.ok(doc.getElementById('sepet-liste').innerHTML.includes('Deneme Urun 1'));
    assert.ok(isaretler.includes('eczam:pos-enter'));
    assert.ok(isaretler.includes('eczam:pos-sepet-mutasyon'));
    assert.ok(olcumler.some((o) => o.ad === 'eczam:pos-barkod-ekle' && o.bas === 'eczam:pos-enter' && o.bit === 'eczam:pos-sepet-mutasyon'));

    // Stoksuz urunde sepet mutasyonu gerceklesmez -> mutasyon isareti eklenmemeli
    const oncekiMutasyonSayisi = isaretler.filter((x) => x === 'eczam:pos-sepet-mutasyon').length;
    arama.value = '8699900000002';
    await arama.tetikle('keydown', { key: 'Enter' });
    const sonrakiMutasyonSayisi = isaretler.filter((x) => x === 'eczam:pos-sepet-mutasyon').length;
    assert.equal(sonrakiMutasyonSayisi, oncekiMutasyonSayisi);
  } finally {
    temizle();
  }
});

test('satis: yeni arama istegi onceki istegi iptal eder ve eski yanit yeni sonucu ezmez', async () => {
  const sinyaller = [];
  const cozuculer = [];
  const { doc, temizle } = await satisGorunumunuAc({
    fetchImpl: (url, opts) => {
      sinyaller.push({ url, signal: opts.signal });
      return new Promise((resolve, reject) => {
        if (opts.signal) {
          opts.signal.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }
        cozuculer.push((satirlar) => resolve({
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ satirlar, toplam: satirlar.length })
        }));
      });
    }
  });
  try {
    const arama = doc.getElementById('pos-arama');
    arama.value = 'Deneme Eski';
    await arama.tetikle('input');
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(sinyaller.length, 1);
    assert.equal(sinyaller[0].signal.aborted, false);

    // Ilk istek bitmeden yeni arama yapilir
    arama.value = 'Deneme Yeni';
    await arama.tetikle('input');
    assert.equal(sinyaller[0].signal.aborted, true);
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(sinyaller.length, 2);

    // Yeni istek doner
    cozuculer[1]([{ id: 20, ad: 'Deneme Yeni', barkod: '8699900000020', satis_fiyati: 50, stok: 8, receteli: 0 }]);
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(doc.getElementById('arama-tbody').innerHTML.includes('Deneme Yeni'));

    // Enter basildiginda sadece son aramanin urunu sepete eklenir
    await arama.tetikle('keydown', { key: 'Enter' });
    assert.ok(doc.getElementById('sepet-liste').innerHTML.includes('Deneme Yeni'));
    assert.ok(!doc.getElementById('sepet-liste').innerHTML.includes('Deneme Eski'));
  } finally {
    temizle();
  }
});

test('hafif kip css: cam ve gosterge modal/cubuk efektlerini kapatir, SVG cizimlerini korur', () => {
  assert.match(camCss, /:root\[data-tasarim="cam"\]\[data-hafif="1"\][\s\S]*\.modal-backdrop[\s\S]*backdrop-filter:\s*none/);
  assert.match(camCss, /:root\[data-tasarim="cam"\]\[data-hafif="1"\][\s\S]*\.modal[\s\S]*animation:\s*none/);
  assert.match(camCss, /:root\[data-tasarim="cam"\]\[data-hafif="1"\][\s\S]*\.sidebar/);
  assert.match(gostergeCss, /:root\[data-hafif="1"\]\s+\.gorunum-cubugu\s+div[\s\S]*backdrop-filter:\s*none/);
  assert.match(gostergeCss, /:root\[data-hafif="1"\]\s+\.gst-ciz\s*\{\s*stroke-dashoffset:\s*0;/);
  assert.match(gostergeCss, /:root\[data-hafif="1"\]\s+\.gst-yay-dolu\s*\{\s*stroke-dashoffset:\s*var\(--dolu\);/);
});
