// Telefon genisliginde (<= 800 px) acik pencere alt cubugun ustunde durmali; ozet satirlari ve kisa baglantilar
// parmakla vurulacak boyda olmali. Tarayicidaki tam olcum e2e/telefon-tasma.spec.js icindedir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const css = readFileSync(join(__dirname, '..', 'public', 'css', 'style.css'), 'utf8');
const sayi = (metin) => Number(metin);

function medya800() {
  const bolumler = [...css.matchAll(/@media \(max-width: 800px\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]);
  return bolumler.join('\n');
}

test('telefonda pencere perdesi alt cubuktan (z-index 1100) yukarida', () => {
  const alt = css.match(/\.alt-cubuk \{[^}]*z-index: (\d+)/);
  const perde = medya800().match(/\.modal-backdrop \{ z-index: (\d+)/);
  assert.ok(alt && perde, 'alt cubuk ve pencere perdesi z-index kurali bulunmali');
  assert.ok(sayi(perde[1]) > sayi(alt[1]));
});

test('telefonda ozet satirlari ve "tumu" baglantisi en az 36 px yuksek', () => {
  const kural = medya800();
  assert.match(kural, /details > summary \{ padding-block: 9px; \}/);
  assert.match(kural, /\.gst-bolum-baslik a \{[^}]*min-height: 36px/);
});

test('telefonda tablo baslik siralama dugmeleri en az 36 px', () => {
  assert.match(medya800(), /\.fa-sirala \{ min-width: 36px; min-height: 36px; \}/);
});
