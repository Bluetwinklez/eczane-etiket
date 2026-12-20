const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

const css = readFileSync(join(__dirname, '../public/mobil/mobil.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');
const kurallar = new Map();
for (const [, seciciler, blok] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const ozellikler = Object.fromEntries(Array.from(
    blok.matchAll(/([\w-]+)\s*:\s*([^;]+)(?:;|$)/g),
    ([, ad, deger]) => [ad, deger.trim()]
  ));
  for (const secici of seciciler.split(',').map((s) => s.trim())) {
    kurallar.set(secici, { ...kurallar.get(secici), ...ozellikler });
  }
}

function parlaklik(renk) {
  assert.match(renk, /^#(?:[\da-f]{3}|[\da-f]{6})$/i);
  const hex = renk.length === 4 ? renk.slice(1).replace(/./g, '$&$&') : renk.slice(1);
  const [kirmizi, yesil, mavi] = hex.match(/../g).map((kanal) => {
    const srgb = parseInt(kanal, 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * kirmizi + 0.7152 * yesil + 0.0722 * mavi;
}

const geceKoku = ':root[data-theme="dark"]';
for (const tema of ['gündüz', 'gece']) {
  test(`mobil ${tema} temasında metin kontrastı en az 4,5:1`, () => {
    const gece = tema === 'gece';
    const palet = { ...kurallar.get(':root'), ...(gece ? kurallar.get(geceKoku) : {}) };
    const oku = (secici, ozellik) => {
      const deger = (gece ? kurallar.get(`${geceKoku} ${secici}`)?.[ozellik] : undefined)
        ?? kurallar.get(secici)?.[ozellik];
      assert.ok(deger, `${secici} ${ozellik} eksik`);
      return deger;
    };
    const renk = (deger) => deger.replace(/var\((--[\w-]+)\)/g, (_, ad) => {
      assert.ok(palet[ad], `${ad} renk değişkeni eksik`);
      return palet[ad];
    });
    const ihlaller = [];
    function olc(ad, yazi, zemin) {
      const on = parlaklik(renk(yazi));
      const arkaRenkler = renk(zemin).match(/#[\da-f]+/gi);
      assert.ok(arkaRenkler, `${ad} zemin rengi eksik`);
      // Gradyanlı yüzeylerde her renk durağını denetle.
      for (const arkaRenk of arkaRenkler) {
        const arka = parlaklik(arkaRenk);
        const oran = (Math.max(on, arka) + 0.05) / (Math.min(on, arka) + 0.05);
        if (oran < 4.5) ihlaller.push(`${ad} ${renk(yazi)}/${arkaRenk} = ${oran.toFixed(2)}`);
      }
    }

    // Çıkış, yeni müşteri, yeni görev ve paylaşım düğmeleri .hap.siyah kullanır.
    for (const secici of ['.hap.secili', '.hap.siyah', '.vitrin .hap', '.rozet.sari', '.rozet.yesil', '.rozet.kirmizi']) {
      olc(secici, oku(secici, 'color'), oku(secici, 'background'));
    }
    olc('özet ürün fiyatı', oku('.urun-kutu .fiyat', 'color'), oku('.urun-kutu', 'background'));
    for (const zemin of ['.kart', '.bg-mor', '.bg-mavi', '.bg-pembe', '.bg-yesil', '.bg-turuncu', '.bg-sari', '.bg-mercan']) {
      olc(`${zemin} .fark`, oku('.kart .fark', 'color'), oku(zemin, 'background'));
    }
    olc('sayfa ikincil yazısı', oku('.alt-yazi', 'color'), 'var(--zemin-duz)');
    assert.deepEqual(ihlaller, []);

    for (const secici of [
      '.hap[data-wa]', '#ft-mevcut-fatura', '.rozet', '.ft-gorucu-hata button', '.rehber-olustur',
      '.cubuk .balon', '.alt-gezinme .sayi', '.alt-gezinme a.ai'
    ]) {
      olc(secici, oku(secici, 'color'), oku(secici, 'background'));
    }
    const eslesmeler = [
      ['.alt-gezinme a.aktif', '.alt-gezinme .gosterge'],
      ['.ai-urunler button small', '.ai-urunler button'],
      ['.ai-karsilama h2 em', 'body.ai-zemin'],
      ['.alan::placeholder', '.alan'],
      ['.balon .saat', '.balon.kullanici'],
      ['.vitrin .fark', '.vitrin']
    ];
    for (const [yazi, zemin] of eslesmeler) {
      olc(yazi, oku(yazi, 'color'), oku(zemin, 'background'));
    }
    assert.deepEqual(ihlaller, []);
  });
}
