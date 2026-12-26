// Masaüstünde para ve miktar kutusu type="number" olamaz: "1.000" 1 okunur. Kalan number kutuları bilerek bırakılmıştır.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const KOK = path.join(__dirname, '..', 'public');
const oku = (d) => fs.readFileSync(path.join(KOK, d), 'utf8');
const dosyalar = ['js', 'js/views'].flatMap((d) => fs.readdirSync(path.join(KOK, d)).filter((a) => a.endsWith('.js')).map((a) => `${d}/${a}`));

// Gün, yaş, kayıt numarası, sunucu ayarı ve etiket sayısı: para ya da stok yazmaz
const KALAN = {
  'eArsiv.js': 1, 'etiketler.js': 1, 'faturalar.js': 1, 'hatirlatmalar.js': 3, 'hesaplamalar.js': 3, 'iadeler.js': 1, 'ilaclar.js': 2,
  'kullanimEtiketleri.js': 1, 'malKabul.js': 1, 'muhasebe.js': 1, 'ozelSigorta.js': 1, 'receteKontrol.js': 4, 'sistem.js': 4,
  'tedarikciler.js': 1, 'veresiye.js': 1, 'veriTasima.js': 1, 'yedekleme.js': 1, 'zamGunu.js': 1
};

test('type="number" yalnız bilinen küçük tam sayı kutularında kalır', () => {
  const sayim = {};
  for (const d of dosyalar) {
    const n = (oku(d).replace(/^\s*\/\/.*$/gm, '').match(/<input\b[^\n]*?type="number"|type="number"/g) || []).length;
    if (n) sayim[path.basename(d)] = n;
  }
  assert.deepEqual(sayim, KALAN);
});

test('sayı kutuları tek okuyucuyu kullanır ve metin kutusudur', () => {
  const html = oku('index.html');
  assert.equal(html.match(/sayi-oku\.js/g).length, 1);
  assert.ok(html.indexOf('mobil/sayi-oku.js') < html.indexOf('js/sayiAlani.js'));
  assert.ok(html.indexOf('js/sayiAlani.js') < html.indexOf('js/ui.js'));
  for (const d of dosyalar) {
    const metin = oku(d);
    assert.doesNotMatch(metin, /Number\(String\([^)]*\)\.replace\(',', '\.'\)\)/, d);
    for (const satir of metin.split('\n')) {
      if (/<input\b[^\n]*data-sayi-alan=/.test(satir)) assert.match(satir, /type="text" inputmode="(decimal|numeric)"/, `${d}: ${satir.trim().slice(0, 120)}`);
    }
  }
});
