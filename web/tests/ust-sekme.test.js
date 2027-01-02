const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const kok = join(__dirname, '..', '..');
const oku = (yol) => readFileSync(join(kok, yol), 'utf8');

const PLAN_KATEGORILER = [
  ['anasayfa', 'Ana Sayfa', ['anasayfa']],
  ['satis', 'Satış', ['satis', 'kasa-kapanisi', 'veresiye', 'iadeler', 'recete-oku', 'recete-kontrol', 'kampanyalar', 'hediye-cekleri', 'ozel-sigorta']],
  ['stok', 'Stok', ['ilaclar', 'stok', 'sayim', 'stok-analizi', 'etiketler', 'zam-gunu', 'transferler', 'kalite', 'ilac-karti', 'gezgin', 'karsilastir']],
  ['alis', 'Alış', ['siparisler', 'tedarikciler', 'depo-iade']],
  ['hastalar', 'Hastalar', ['musteriler', 'hatirlatmalar', 'hasta-takip', 'istekler', 'emanetler', 'etkilesimler', 'ilac-tespit', 'hesaplamalar', 'sut', 'bildirimler']],
  ['fatura', 'Fatura', ['faturalar', 'mal-kabul', 'alis-kokpiti', 'e-arsiv']],
  ['para', 'Para', ['muhasebe', 'giderler', 'banka-mutabakati', 'cek-senet', 'sgk-mali', 'sgk-donem', 'raporlar', 'analiz']],
  ['yonetim', 'Yönetim', ['sistem', 'kullanicilar', 'subeler', 'yedekleme', 'veri-tasima', 'islem-kaydi', 'telefon-bagla', 'kamu-baglanti', 'its', 'uts', 'gorevler', 'vardiya', 'nobetler', 'destek']]
];

function appOrtami(depo = new Map()) {
  const katNav = { innerHTML: '' };
  const nav = {
    innerHTML: '',
    hidden: true,
    scrollWidth: 0,
    clientWidth: 0,
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const tamGovde = { innerHTML: '' };
  const sayacElemanlari = {
    '[data-sekme-sayac="ilaclar"]': {},
    '[data-sekme-sayac="faturalar"]': {},
    '[data-kategori-sayac="stok"]': {},
    '[data-kategori-sayac="fatura"]': {}
  };
  const byId = {
    'nav-kategoriler': katNav,
    nav,
    'tam-menu-govde': tamGovde
  };
  const app = oku('web/public/js/app.js').replace(/\binit\(\);\s*$/, '');
  const api = runInNewContext(app + `
    ({
      NAV,
      KATEGORILER,
      kur(rol, telefonBagla = false, id = 1) {
        CURRENT_USER = { id, rol, telefon_bagla: telefonBagla };
        navOlustur();
      },
      altCiz(katKey) {
        altSekmeSatiriniCiz(katKey);
      },
      altSekmeTasmaAyarla,
      sabitAnahtari,
      ustMenuRozetGuncelle,
      menuIcinRolUygunMu,
      sayfaninKategorisi,
      trKatla
    })
  `, {
    document: {
      getElementById: (id) => byId[id] || null,
      querySelector: (secici) => sayacElemanlari[secici] || null,
      querySelectorAll: () => []
    },
    localStorage: {
      getItem: (k) => (depo.has(k) ? depo.get(k) : null),
      setItem: (k, v) => depo.set(k, v)
    },
    UI: {},
    WebDil: { t: (metin) => metin },
    Ikon: { svg: () => '' }
  });
  return { api, byId, katNav, nav, tamGovde, sayacElemanlari };
}

test('her NAV sayfası KATEGORILER içinde tam olarak bir kez ve plan sırasıyla yer alır', () => {
  const { api } = appOrtami();
  assert.deepEqual(
    [...api.KATEGORILER].map((k) => [k.key, k.label, [...k.sayfalar]]),
    PLAN_KATEGORILER
  );

  const sayim = new Map();
  for (const kat of api.KATEGORILER) {
    for (const key of kat.sayfalar) {
      sayim.set(key, (sayim.get(key) || 0) + 1);
    }
  }
  const navKeys = api.NAV.map((n) => n.key);
  for (const key of navKeys) {
    assert.equal(sayim.get(key), 1, `${key} tam bir kategoride bulunmalı`);
  }
  assert.equal(sayim.size, navKeys.length, 'KATEGORILER içinde NAV dışı anahtar olmamalı');
});

test('tek sayfalı kategoride (Ana Sayfa) 2. satır gizlidir; çok sayfalıda çizilir', () => {
  const { api, nav } = appOrtami();
  api.kur('admin', true);
  api.altCiz('anasayfa');
  assert.equal(nav.hidden, true);
  assert.equal(nav.innerHTML, '');

  api.altCiz('alis');
  assert.equal(nav.hidden, false);
  const alisKeys = Array.from(nav.innerHTML.matchAll(/data-key="([^"]+)"/g), ([, k]) => k);
  assert.deepEqual(alisKeys, ['siparisler', 'tedarikciler', 'depo-iade']);
  api.altCiz('fatura');
  const faturaKeys = Array.from(nav.innerHTML.matchAll(/data-key="([^"]+)"/g), ([, k]) => k);
  assert.deepEqual(faturaKeys, ['faturalar', 'mal-kabul', 'alis-kokpiti', 'e-arsiv']);
});

test('sabitlenen sayfalar 2. satırın başında ve tekrarsız görünür', () => {
  const depo = new Map([['eczam:sabit-sayfalar:7', JSON.stringify(['anasayfa', 'veresiye', 'mal-kabul'])]]);
  const { api, nav } = appOrtami(depo);
  api.kur('admin', true, 7);
  api.altCiz('alis');
  const alisKeys = Array.from(nav.innerHTML.matchAll(/data-key="([^"]+)"/g), ([, k]) => k);
  assert.equal(alisKeys[0], 'veresiye');
  assert.equal(alisKeys[1], 'mal-kabul');
  assert.equal(alisKeys.filter((k) => k === 'mal-kabul').length, 1);
  assert.ok(!alisKeys.includes('anasayfa'));
  assert.match(nav.innerHTML, /class="alt-sekme-ayrac"/);
});

test('rol ve telefon_bagla süzgeçleri kategori ve tam menüde korunur', () => {
  const { api, katNav, tamGovde } = appOrtami();
  const tamAnahtarlar = () => Array.from(tamGovde.innerHTML.matchAll(/data-key="([^"]+)"/g), ([, k]) => k);
  const katAnahtarlar = () => Array.from(katNav.innerHTML.matchAll(/data-kategori="([^"]+)"/g), ([, k]) => k);

  api.kur('admin', true);
  assert.deepEqual(katAnahtarlar(), PLAN_KATEGORILER.map(([k]) => k));
  assert.ok(tamAnahtarlar().includes('telefon-bagla'));

  api.kur('admin', false);
  assert.ok(!tamAnahtarlar().includes('telefon-bagla'));

  api.kur('eczaci', false);
  assert.ok(tamAnahtarlar().includes('faturalar'));
  assert.ok(!tamAnahtarlar().includes('kullanicilar'));
  assert.ok(!tamAnahtarlar().includes('sistem'));

  api.kur('kasiyer', false);
  assert.ok(tamAnahtarlar().includes('satis'));
  assert.ok(tamAnahtarlar().includes('stok'));
  assert.ok(katAnahtarlar().includes('alis'));
  assert.ok(tamAnahtarlar().includes('tedarikciler'));
  assert.ok(!tamAnahtarlar().includes('faturalar'));
  for (const yasak of ['faturalar', 'mal-kabul', 'siparisler', 'muhasebe', 'raporlar', 'kullanicilar']) {
    assert.ok(!tamAnahtarlar().includes(yasak), `kasiyer ${yasak} görmemeli`);
  }
});

test('sayaçlar hem kategori sekmesine hem 2. satıra yansır', () => {
  const { api, sayacElemanlari } = appOrtami();
  api.ustMenuRozetGuncelle({
    ogeler: [
      { kod: 'kritik_stok', sayi: 5, seviye: 'danger' },
      { kod: 'fatura_onay_bekliyor', sayi: 6 }
    ]
  });
  assert.equal(sayacElemanlari['[data-kategori-sayac="stok"]'].textContent, '5');
  assert.equal(sayacElemanlari['[data-sekme-sayac="ilaclar"]'].textContent, '5');
  assert.equal(sayacElemanlari['[data-kategori-sayac="fatura"]'].textContent, '6');
  assert.equal(sayacElemanlari['[data-sekme-sayac="faturalar"]'].textContent, '6');
});

test('Türkçe arama katlaması ı/İ/ş/ğ/ü/ö/ç harflerini doğru eşleştirir', () => {
  const { api } = appOrtami();
  assert.equal(api.trKatla('Alış Faturaları'), 'alis faturalari');
  assert.equal(api.trKatla('İŞLEM KAYDI'), 'islem kaydi');
  assert.equal(api.trKatla('Şube & Ödeme Çizelgesi'), 'sube & odeme cizelgesi');
});

test('menü daraltma ve satır içi stil/olay kalıntısı yoktur', () => {
  for (const dosya of [
    'web/public/index.html',
    'web/public/js/app.js',
    'web/public/js/tema-baslangic.js',
    'web/public/js/sistemAraclari.js',
    'web/public/css/tasarim.css',
    'web/public/css/eczam-pro.css',
    'web/public/css/calisma-masasi.css',
    'web/public/css/style.css',
    'web/public/css/cam.css',
    'web/public/css/tema-mavi.css',
    'web/public/css/canli.css'
  ]) {
    const icerik = oku(dosya);
    assert.doesNotMatch(icerik, /eczanem-kenar|data-kenar|kenar-btn|kenarDegistir/, `${dosya} eski menü daraltma kalıntısı taşıyor`);
  }
  const html = oku('web/public/index.html');
  assert.doesNotMatch(html, /\sstyle\s*=/i, 'index.html içinde satır içi style olmamalı');
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'index.html içinde satır içi olay yöneticisi olmamalı');
});

test('yeni üst sekme etiketlerinin İngilizce karşılığı web-dil.js dosyasında tanımlıdır', () => {
  const dil = oku('web/public/js/web-dil.js');
  for (const anahtar of ['Ana Sayfa', 'Satış', 'Stok', 'Alış', 'Hastalar', 'Para', 'Yönetim', 'Kategoriler', 'Sayfa sekmeleri', 'Sayfa ara…', 'Eşleşen sayfa yok', 'Diğer sayfalar']) {
    assert.ok(dil.includes(`"${anahtar}":`), `${anahtar} web-dil.js içinde olmalı`);
  }
});

test('taşma etkin sekmeyi görünür tutar, genişleyince sırayı ve sekiz sınırını korur', () => {
  const { api, byId, nav } = appOrtami();
  const menu = { children: [] };
  const diger = { querySelector: () => menu };
  byId['nav-diger'] = diger;
  let etkin = 10;
  const linkler = Array.from({ length: 11 }, (_, i) => ({
    i, parentElement: nav,
    classList: { contains: (ad) => ad === 'active' && i === etkin, add() {}, remove() {} }
  }));
  nav.hidden = false;
  nav.children = [...linkler, diger];
  for (const hedef of [menu, nav]) {
    hedef.insertBefore = (el, once) => {
      const eski = el.parentElement.children;
      eski.splice(eski.indexOf(el), 1);
      hedef.children.splice(once ? hedef.children.indexOf(once) : hedef.children.length, 0, el);
      el.parentElement = hedef;
    };
  }
  Object.defineProperty(menu, 'firstElementChild', { get: () => menu.children[0] });
  Object.defineProperty(nav, 'scrollWidth', { get: () => nav.children.length - Number(diger.hidden) });
  const denetle = (genislik, gorunen, tasan) => {
    nav.clientWidth = genislik;
    api.altSekmeTasmaAyarla();
    assert.deepEqual(nav.children.slice(0, -1).map((el) => el.i), gorunen);
    assert.deepEqual(menu.children.map((el) => el.i), tasan);
  };
  denetle(20, [0, 1, 2, 3, 4, 5, 6, 10], [7, 8, 9]);
  etkin = 8;
  denetle(4, [0, 1, 8], [2, 3, 4, 5, 6, 7, 9, 10]);
  etkin = 0;
  denetle(20, [0, 1, 2, 3, 4, 5, 6, 7], [8, 9, 10]);
});
