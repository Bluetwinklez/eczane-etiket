const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const oku = (dosya) => readFileSync(join(__dirname, '../public', dosya), 'utf8');

function degiskenler(css, secici) {
  const blok = css.split(secici + ' {')[1]?.split('}')[0];
  assert.ok(blok, secici);
  return Object.fromEntries(Array.from(blok.matchAll(/(--[\w-]+):\s*([^;]+);/g), ([, ad, deger]) => [ad, deger]));
}

function renk(deger, zemin) {
  assert.ok(deger, 'Renk değişkeni eksik');
  if (/^#[0-9a-f]{6}$/i.test(deger)) return deger.slice(1).match(/../g).map((kanal) => parseInt(kanal, 16));
  const eslesme = deger.match(/^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/);
  assert.ok(eslesme && zemin, deger);
  const [kirmizi, yesil, mavi, alfa] = eslesme.slice(1).map(Number);
  return [kirmizi, yesil, mavi].map((kanal, i) => kanal * alfa + zemin[i] * (1 - alfa));
}

function parlaklik(rgb) {
  const dogrusal = rgb.map((kanal) => {
    const deger = kanal / 255;
    return deger <= 0.04045 ? deger / 12.92 : ((deger + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * dogrusal[0] + 0.7152 * dogrusal[1] + 0.0722 * dogrusal[2];
}

test('v15 metin, düğme ve rozetleri gündüz ve gece en az 4,5 kontrast verir', () => {
  const css = oku('css/tasarim.css');
  const gunduz = degiskenler(css, ':root');
  const gece = { ...gunduz, ...degiskenler(css, '[data-theme="dark"]') };
  const ciftler = [
    ['text', 'bg'], ['text', 'surface'], ['text', 'surface-2'],
    ['muted', 'bg'], ['muted', 'surface'], ['muted', 'surface-2'], ['muted', 'table-head'],
    ['accent-fg', 'bg'], ['accent-fg', 'surface-2'],
    ['btn-fg', 'accent'], ['btn-fg', 'accent-hover'],
    ['btn-fg', 'danger-btn'], ['btn-fg', 'danger-btn-hover'],
    ['accent-fg', 'accent-soft'], ['green-fg', 'green-bg'],
    ['warn', 'warn-soft'], ['crit', 'crit-soft']
  ];
  for (const [tema, palet] of Object.entries({ gunduz, gece })) {
    for (const [yazi, zemin] of ciftler) {
      // Saydam rozetler ana zemin, kart ve ikincil yüzeyde de kullanılabilir.
      for (const yuzey of ['bg', 'surface', 'surface-2']) {
        const arka = parlaklik(renk(palet['--ez-' + zemin], renk(palet['--ez-' + yuzey])));
        const on = parlaklik(renk(palet['--ez-' + yazi]));
        const oran = (Math.max(on, arka) + 0.05) / (Math.min(on, arka) + 0.05);
        assert.ok(oran >= 4.5, `${tema} ${yazi}/${zemin} (${yuzey}): ${oran.toFixed(2)}`);
      }
    }
  }
});

test('ortak tasarım masaüstü kabuğundan ve giriş ekranından yüklenir', () => {
  assert.match(oku('index.html'), /href="css\/style\.css"/);
  assert.match(oku('login.html'), /href="css\/style\.css"/);
  assert.match(oku('css/style.css'), /^\s*@import\s+["']tasarim\.css["'];/);
  assert.match(oku('index.html'), /<script src="js\/hafifKip\.js"><\/script>/);
});

test('hafif kip yalnızca depolanan 1 değeriyle açılır ve depolama kapalıyken kabuk çalışır', () => {
  const betik = oku('js/hafifKip.js');
  for (const deger of ['1', '0', 'true', null, new Error('Depolama kapalı')]) {
    const oznitelikler = new Map();
    const anahtarlar = [];
    runInNewContext(betik, {
      document: { documentElement: { setAttribute: (ad, deger) => oznitelikler.set(ad, deger) } },
      localStorage: { getItem: (anahtar) => {
        anahtarlar.push(anahtar);
        if (deger instanceof Error) throw deger;
        return deger;
      } }
    });
    assert.deepEqual(anahtarlar, ['eczam_hafif']);
    assert.equal(oznitelikler.get('data-hafif'), deger === '1' ? '1' : undefined);
  }
});

test('Chrome: eski parçalar gündüz ve gece v15 renklerini alır, hafif kip efektleri durdurur', {
  skip: !process.env.ECZAM_CHROMIUM_PATH && 'ECZAM_CHROMIUM_PATH gerekli'
}, async (t) => {
  const { chromium } = require('playwright');
  const tarayici = await chromium.launch({ executablePath: process.env.ECZAM_CHROMIUM_PATH });
  t.after(() => tarayici.close());
  const sayfa = await tarayici.newPage();
  const kabuk = oku('index.html');
  const baglantilar = kabuk.match(/<(?:link rel="stylesheet"|script src="js\/(?:hafifKip|tema-baslangic)\.js")[^>]*>(?:<\/script>)?/g);
  const govde = '<main class="content"><div class="card"><table><tr><th>Başlık</th></tr></table>' +
    '<label for="alan">Ad</label><input id="alan"><button class="danger">Sil</button>' +
    '<button id="birincil">Kaydet</button><button class="secondary">Vazgeç</button></div>' +
    '<div class="gst-zemin"><i></i></div><div class="hs-perde"><div class="modal">Pencere</div></div>' +
    '<div class="toast error">Hata</div><div class="baglanti-bandi">Bağlantı kesildi</div></main>';
  await sayfa.route('http://eczam.test/**', async (istek) => {
    const yol = new URL(istek.request().url()).pathname.slice(1);
    if (!yol) return istek.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><head>${baglantilar.join('')}</head><body>${govde}</body></html>` });
    if (yol.endsWith('.css')) return istek.fulfill({ contentType: 'text/css', body: oku(yol) });
    if (yol.endsWith('.js')) return istek.fulfill({ contentType: 'text/javascript', body: oku(yol) });
    return istek.abort();
  });
  await sayfa.goto('http://eczam.test/');
  const stil = (secici, ozellik) => sayfa.locator(secici).evaluate((el, ad) =>
    el.ownerDocument.defaultView.getComputedStyle(el).getPropertyValue(ad), ozellik);
  assert.equal(await stil('body', 'background-color'), 'rgb(244, 246, 250)');
  assert.equal(await stil('.card', 'border-radius'), '13px');
  assert.equal(await stil('th', 'background-color'), 'rgb(248, 250, 252)');
  assert.equal(await stil('#alan', 'background-color'), 'rgb(238, 241, 246)');
  assert.equal(await stil('#birincil', 'background-color'), 'rgb(29, 78, 216)');
  assert.equal(await stil('button.danger', 'background-color'), 'rgb(185, 28, 28)');
  assert.equal(await stil('.toast.error', 'color'), 'rgb(255, 255, 255)');
  assert.equal(await stil('.modal', 'border-radius'), '16px');
  assert.equal(await stil('.gst-zemin i', 'filter'), 'blur(70px)');
  assert.equal(await stil('.gst-zemin i', 'animation-iteration-count'), 'infinite');
  assert.equal(await stil('.hs-perde', 'backdrop-filter'), 'blur(3px)');
  assert.notEqual(await stil('.card', 'box-shadow'), 'none');

  const efektlerKapali = async () => {
    assert.equal(await stil('.gst-zemin i', 'filter'), 'none');
    assert.equal(await stil('.gst-zemin i', 'animation-name'), 'none');
    assert.equal(await stil('.hs-perde', 'backdrop-filter'), 'none');
    assert.equal(await stil('.card', 'box-shadow'), 'none');
  };
  await sayfa.emulateMedia({ reducedMotion: 'reduce' });
  await efektlerKapali();
  await sayfa.emulateMedia({ reducedMotion: 'no-preference' });
  await sayfa.evaluate(() => globalThis.localStorage.setItem('eczam_hafif', '1'));
  await sayfa.reload();
  assert.equal(await sayfa.locator('html').getAttribute('data-hafif'), '1');
  await efektlerKapali();

  await sayfa.evaluate(() => {
    globalThis.localStorage.setItem('eczanem-tema', 'dark');
    globalThis.localStorage.setItem('eczanem-tasarim', 'klasik');
  });
  await sayfa.reload();
  assert.equal(await sayfa.locator('html').getAttribute('data-tasarim'), null);
  assert.equal(await stil('body', 'background-color'), 'rgb(0, 0, 0)');
  assert.equal(await stil('.modal', 'background-color'), 'rgb(10, 12, 16)');
  assert.equal(await stil('th', 'background-color'), 'rgb(16, 19, 26)');
  assert.equal(await stil('.baglanti-bandi', 'background-color'), 'rgb(185, 28, 28)');
  await sayfa.emulateMedia({ reducedMotion: 'reduce' });
  await sayfa.locator('.hs-perde, .baglanti-bandi').evaluateAll((ogeler) => {
    for (const oge of ogeler) oge.hidden = true;
  });
  await sayfa.locator('button.secondary').hover();
  assert.equal(await stil('button.secondary', 'color'), 'rgb(147, 197, 253)');
});
