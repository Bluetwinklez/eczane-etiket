const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const kok = join(__dirname, '..', '..');
const oku = (yol) => readFileSync(join(kok, yol), 'utf8');

test('web kabuğunda iki satırlı üst sekme, tam ekran telefon menüsü ve sayfa başlığı vardır', () => {
  const html = oku('web/public/index.html');
  assert.doesNotMatch(html, /<aside[^>]*class="sidebar"/);
  assert.doesNotMatch(html, /id="kenar-btn"/);
  assert.doesNotMatch(html, /id="cp-ac-btn"/);
  assert.match(html, /<header class="ust-nav"/);
  assert.match(html, /<nav id="nav-kategoriler" class="kategori-sekmeler"/);
  assert.match(html, /<nav id="nav" class="ust-menu alt-sekme-satiri"/);
  assert.match(html, /id="tam-menu"/);
  assert.match(html, /id="ez-top-search"/);
  assert.match(html, /id="baglanti-durum"/);
  assert.match(html, /id="sb-kamu-satir"/);
  assert.match(html, /<div class="topbar sayfa-ust">/);
  assert.match(html, /id="page-title"/);
  assert.match(html, /id="ez-yeni-satis-btn"/);
});

test('menü kategorileri ve sayfaları rol yetkilerini korur', () => {
  const elemanlar = {
    'nav-kategoriler': { innerHTML: '' },
    nav: { innerHTML: '', hidden: true, scrollWidth: 0, clientWidth: 0, querySelector: () => null, querySelectorAll: () => [] },
    'tam-menu-govde': { innerHTML: '' }
  };
  const app = oku('web/public/js/app.js').replace(/\binit\(\);\s*$/, '');
  const { sayfalar, ciz } = runInNewContext(app + `
    ({
      sayfalar: NAV.map(({ key }) => key),
      ciz(rol, telefonBagla) {
        CURRENT_USER = { rol, telefon_bagla: telefonBagla };
        navOlustur();
      }
    })
  `, {
    document: { getElementById: (id) => elemanlar[id] || null },
    UI: {},
    WebDil: { t: (metin) => metin },
    Ikon: { svg: () => '' }
  });
  ciz('admin', true);
  const anahtarlar = () => Array.from(elemanlar['tam-menu-govde'].innerHTML.matchAll(/data-key="([^"]+)"/g), ([, key]) => key);
  assert.deepEqual(anahtarlar().sort(), Array.from(sayfalar).sort());
  const kategoriler = Array.from(elemanlar['nav-kategoriler'].innerHTML.matchAll(/data-kategori="([^"]+)"/g), ([, key]) => key);
  assert.deepEqual(kategoriler, ['anasayfa', 'satis', 'stok', 'alis', 'hastalar', 'fatura', 'para', 'yonetim']);

  ciz('admin', false);
  assert.ok(!anahtarlar().includes('telefon-bagla'));
  ciz('eczaci');
  assert.ok(anahtarlar().includes('faturalar'));
  assert.ok(!anahtarlar().includes('kullanicilar'));
  ciz('kasiyer');
  assert.ok(anahtarlar().includes('stok'));
  for (const key of ['faturalar', 'raporlar', 'kullanicilar', 'mal-kabul']) assert.ok(!anahtarlar().includes(key));
});

test('menü sayaçları güncel stok uyarılarını ve onay bekleyen fatura sayısını gösterir', () => {
  const elemanlar = {
    '[data-sekme-sayac="ilaclar"]': {},
    '[data-sekme-sayac="faturalar"]': {},
    '[data-kategori-sayac="stok"]': {},
    '[data-kategori-sayac="fatura"]': {}
  };
  const app = oku('web/public/js/app.js').replace(/\binit\(\);\s*$/, '');
  const guncelle = runInNewContext(app + '\nustMenuRozetGuncelle', {
    document: { querySelector: (secici) => elemanlar[secici] || null },
    WebDil: { t: (metin) => metin },
    UI: {}
  });
  guncelle({
    ogeler: [
      { kod: 'skt_yakin', sayi: 2 },
      { kod: 'kritik_stok', sayi: 100 },
      { kod: 'fatura_okunamadi', sayi: 7, link: '#faturalar?durum=hata' },
      { kod: 'fatura_onay_bekliyor', sayi: 2 }
    ],
    fatura: { okunmamis: 5 }
  });
  for (const secici of ['[data-sekme-sayac="ilaclar"]', '[data-kategori-sayac="stok"]']) {
    assert.equal(elemanlar[secici].hidden, false);
    assert.equal(elemanlar[secici].textContent, '99+');
    assert.match(elemanlar[secici].className, /kritik/);
  }
  for (const secici of ['[data-sekme-sayac="faturalar"]', '[data-kategori-sayac="fatura"]']) {
    assert.equal(elemanlar[secici].hidden, false);
    assert.equal(elemanlar[secici].textContent, '2');
  }
  guncelle({ ogeler: [], fatura: { okunmamis: 0 } });
  for (const el of Object.values(elemanlar)) assert.equal(el.hidden, true);
});

test('Medula ve İTS ayarları tamamlandığında rozet bağlantının doğrulanmadığını yazar', () => {
  const window = {};
  runInNewContext(oku('web/public/js/views/gosterge.js'), { window });
  const durum = window.EczamGosterge.kamuOzeti({
    medula: { mod: 'canli', hazir: true },
    its: { mod: 'canli', kimlik_var: true, eksik_adres: [] }
  });
  assert.equal(durum.sinif, 'gri');
  assert.equal(durum.metin, 'Medula: bağlantı doğrulanmadı · İTS: bağlantı doğrulanmadı');
});

test('üst kabuk ortak tasarım değişkenlerini ve telefon tam ekran menüsünü kullanır', () => {
  const css = oku('web/public/css/tasarim.css');
  for (const degisken of ['--ez-zebra', '--ez-row-hover', '--ez-shadow-popover', '--ez-nav-yukseklik', '--ez-sayfa-ust-yukseklik']) {
    assert.ok(css.includes(degisken + ':'), `${degisken} eksik`);
  }
  assert.match(css, /--ez-sayfa-ust-yukseklik: 56px;/);
  assert.match(css, /--ez-yazi-sayfa-baslik: 22px;/);
  const eczamPro = oku('web/public/css/eczam-pro.css');
  assert.match(eczamPro, /@media \(max-width: 1439px\)/);
  assert.match(eczamPro, /@media \(max-width: 767px\)[\s\S]*?\.tam-menu/);
});

test('belgelerde v15 görünümü kuralı 17 Aralık 2026 yeni üst menülü tasarımla güncellenmiştir', () => {
  for (const dosya of ['docs/CALISMA_TALIMATI.md', 'docs/SIRADAKI_ISLER_PROMPT.md', 'docs/ZAMANLAYICI_PROMPT.md']) {
    const metin = oku(dosya);
    assert.doesNotMatch(metin, /v15 görünümü kal(?:ır|ıyor)|v15 look stays/i, `${dosya} eski kuralı taşıyor`);
    assert.match(metin, /17 Aralık 2026: yeni üst menülü tasarım/, `${dosya} yeni kararı içermeli`);
  }
});
