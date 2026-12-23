const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const kok = join(__dirname, '..', '..');
const oku = (yol) => readFileSync(join(kok, yol), 'utf8');

test('web kabuğunda tek menü, üst çubuk ve sayfa başlığı vardır', () => {
  const html = oku('web/public/index.html');
  assert.doesNotMatch(html, /<aside[^>]*class="sidebar"/);
  assert.doesNotMatch(html, /id="kenar-btn"/);
  assert.doesNotMatch(html, /id="cp-ac-btn"/);
  assert.match(html, /<header class="ust-nav"/);
  assert.match(html, /<nav id="nav" class="ust-menu"/);
  assert.match(html, /id="ez-top-search"/);
  assert.match(html, /id="baglanti-durum"/);
  assert.match(html, /id="sb-kamu-satir"/);
  assert.match(html, /<div class="topbar sayfa-ust">/);
  assert.match(html, /id="page-title"/);
  assert.match(html, /id="ez-yeni-satis-btn"/);
});

test('menü sayfaları ve açılır grupları rol yetkilerini korur', () => {
  const nav = {};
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
    document: { getElementById: () => nav },
    UI: {},
    WebDil: { t: (metin) => metin },
    Ikon: { svg: () => '' }
  });
  ciz('admin', true);
  const anahtarlar = () => Array.from(nav.innerHTML.matchAll(/data-key="([^"]+)"/g), ([, key]) => key);
  assert.deepEqual(anahtarlar().sort(), Array.from(sayfalar).sort());
  const [ust, diger] = nav.innerHTML.split('id="nav-diger"');
  assert.match(ust, /data-key="anasayfa".*data-key="satis".*data-key="ilaclar".*data-key="faturalar"/s);
  assert.match(diger, /data-key="raporlar"/);
  // Her gün açılan sayfalar grubun içinde kaybolmaz: hiç sabitleme yapılmamışken de tek tıktadır
  for (const key of ['kasa-kapanisi', 'veresiye', 'mal-kabul']) assert.match(ust, new RegExp(`data-key="${key}"`));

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
  const stok = {};
  const fatura = {};
  const app = oku('web/public/js/app.js').replace(/\binit\(\);\s*$/, '');
  const guncelle = runInNewContext(app + '\nustMenuRozetGuncelle', {
    document: { querySelector: (secici) => secici.includes('ilaclar') ? stok : fatura },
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
  assert.equal(stok.hidden, false);
  assert.equal(stok.textContent, '99+');
  assert.match(stok.className, /kritik/);
  assert.equal(fatura.hidden, false);
  assert.equal(fatura.textContent, '2');
  guncelle({ ogeler: [], fatura: { okunmamis: 0 } });
  assert.equal(stok.hidden, true);
  assert.equal(fatura.hidden, true);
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

test('üst kabuk ortak tasarım değişkenlerini ve dar ekran çekmecesini kullanır', () => {
  const css = oku('web/public/css/tasarim.css');
  for (const degisken of ['--ez-zebra', '--ez-row-hover', '--ez-shadow-popover', '--ez-nav-yukseklik', '--ez-sayfa-ust-yukseklik']) {
    assert.ok(css.includes(degisken + ':'), `${degisken} eksik`);
  }
  const eczamPro = oku('web/public/css/eczam-pro.css');
  assert.match(eczamPro, /@media \(max-width: 1439px\)/);
  assert.match(eczamPro, /@media \(max-width: 1120px\)[\s\S]*?\.cekmece-acik \.ust-menu/);
});

test('belgelerde v15 görünümü kuralı 17 Aralık 2026 yeni üst menülü tasarımla güncellenmiştir', () => {
  for (const dosya of ['docs/CALISMA_TALIMATI.md', 'docs/SIRADAKI_ISLER_PROMPT.md', 'docs/ZAMANLAYICI_PROMPT.md']) {
    const metin = oku(dosya);
    assert.doesNotMatch(metin, /v15 görünümü kal(?:ır|ıyor)|v15 look stays/i, `${dosya} eski kuralı taşıyor`);
    assert.match(metin, /17 Aralık 2026: yeni üst menülü tasarım/, `${dosya} yeni kararı içermeli`);
  }
});
