const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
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

test('bütün CSS ve view dosyalarının değişkenleri iki temada çözülür', () => {
  const css = oku('css/tasarim.css');
  const gunduz = degiskenler(css, ':root');
  const gece = { ...gunduz, ...degiskenler(css, '[data-theme="dark"]') };
  const eksikler = [];
  for (const [klasor, uzanti] of [['css', '.css'], ['js/views', '.js']]) {
    const dosyalar = readdirSync(join(__dirname, '../public', klasor), { recursive: true });
    for (const dosya of dosyalar.filter((ad) => ad.endsWith(uzanti))) {
      const metin = oku(join(klasor, dosya)).replace(/\/\*[\s\S]*?\*\//g, '');
      const adlar = new Set(Array.from(metin.matchAll(/var\(\s*(--[\w-]+)/g), ([, ad]) => ad));
      for (const ad of adlar) {
        for (const [tema, palet] of Object.entries({ gunduz, gece })) {
          if (!Object.hasOwn(palet, ad)) eksikler.push(`${klasor}/${dosya}: ${ad} (${tema})`);
        }
      }
    }
  }
  assert.deepEqual(eksikler, []);
});

test('v15 metin, düğme ve rozetleri gündüz ve gece en az 4,5 kontrast verir', () => {
  const css = oku('css/tasarim.css');
  const gunduz = degiskenler(css, ':root');
  const gece = { ...gunduz, ...degiskenler(css, '[data-theme="dark"]') };
  const ciftler = [
    ['text', 'bg'], ['text', 'surface'], ['text', 'surface-2'],
    ['text', 'zebra'], ['text', 'row-hover'], ['text-2', 'bg'],
    ['muted', 'bg'], ['muted', 'accent-soft'], ['muted', 'surface'], ['muted', 'surface-2'], ['muted', 'table-head'],
    ['accent-fg', 'bg'], ['accent-fg', 'surface-2'],
    ['btn-fg', 'accent'], ['btn-fg', 'accent-hover'],
    ['btn-fg', 'danger-btn'], ['btn-fg', 'danger-btn-hover'],
    ['btn-fg', 'success-btn'], ['btn-fg', 'warn-btn'],
    ['accent-fg', 'accent-soft'], ['green-fg', 'green-bg'],
    ['warn', 'warn-soft'], ['crit', 'crit-soft'],
    ['purple-fg', 'purple-bg'], ['orange-fg', 'orange-bg']
  ];
  for (const [tema, palet] of Object.entries({ gunduz, gece })) {
    const kenar = parlaklik(renk(palet['--ez-field-border']));
    for (const zemin of ['surface', 'surface-2', 'bg']) {
      const yuzey = parlaklik(renk(palet['--ez-' + zemin]));
      assert.ok((Math.max(kenar, yuzey) + 0.05) / (Math.min(kenar, yuzey) + 0.05) >= 3, tema + ' alan kenarı / ' + zemin);
    }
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
  const { AxeBuilder } = require('@axe-core/playwright');
  const tarayici = await chromium.launch({ executablePath: process.env.ECZAM_CHROMIUM_PATH });
  t.after(() => tarayici.close());
  const baglam = await tarayici.newContext();
  const sayfa = await baglam.newPage();
  const kabuk = oku('index.html');
  const baglantilar = kabuk.match(/<(?:link rel="stylesheet"|script src="js\/(?:hafifKip|tema-baslangic)\.js")[^>]*>(?:<\/script>)?/g);
  const govde = '<div class="app-shell kabuk"><header class="ust-nav"><nav id="nav" class="ust-menu">' +
    '<a href="#" class="ust-sekme active">Ana Sayfa</a>' +
    '<details class="nav-diger" open><summary class="ust-sekme">Diğer</summary><div class="diger-menu">' +
    '<a href="#" class="diger-oge active">Raporlar</a></div></details></nav></header>' +
    '<main class="content"><a href="#" class="ez-top-cta"><span class="ez-cta-k">F2</span></a>' +
    '<a href="#" class="v15-f12"><span class="v15-f12-k">F2</span></a>' +
    '<div class="zil-kutu"><span class="zil-sayi">2</span></div>' +
    '<section id="klasik-kartlar"><div class="kpi kpi-vurgu"><span class="kpi-fark">+5% <small>Düne göre</small></span></div>' +
    '<div class="p-promo"><p class="promo-alt">Günün satış hedefi</p></div>' +
    '<span class="avatar buyuk" style="background:var(--ez-avatar-4)">AB</span>' +
    '<span class="islem-ikon" style="background:var(--ez-avatar-4)">CD</span></section>' +
    '<div class="gorunum-cubugu"><div>Görünüm</div></div><div class="card"><table><thead><tr><th>Başlık</th></tr></thead></table>' +
    '<label for="alan">Ad</label><input id="alan"><button class="danger">Sil</button>' +
    '<button id="birincil">Kaydet</button><button class="secondary">Vazgeç</button></div>' +
    '<div class="gst-zemin"><i></i></div><div class="hs-perde"><div class="modal">Pencere</div></div>' +
    '<div class="toast error">Hata</div><div class="baglanti-bandi">Bağlantı kesildi</div></main></div>';
  await sayfa.route('http://eczam.test/**', async (istek) => {
    const yol = new URL(istek.request().url()).pathname.slice(1);
    if (!yol) return istek.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><head>${baglantilar.join('')}</head><body>${govde}</body></html>` });
    if (yol === 'css/kabuk-font.css') return istek.fulfill({ contentType: 'text/css', body: '' });
    if (yol.endsWith('.css')) return istek.fulfill({ contentType: 'text/css', body: oku(yol) });
    if (yol.endsWith('.js')) return istek.fulfill({ contentType: 'text/javascript', body: oku(yol) });
    return istek.abort();
  });
  await sayfa.goto('http://eczam.test/');
  const stil = (secici, ozellik) => sayfa.locator(secici).evaluate((el, ad) =>
    el.ownerDocument.defaultView.getComputedStyle(el).getPropertyValue(ad), ozellik);
  const rgb = (deger) => deger.match(/[\d.]+/g).map(Number);
  const oran = (on, arka) => {
    const [a, b] = [parlaklik(on), parlaklik(arka)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  const kontrast = async (oge, zemin) => {
    const arka = rgb(await stil(zemin, 'background-color'));
    const [r, g, b, alfa = 1] = rgb(await stil(oge, 'background-color'));
    const karisim = [r, g, b].map((kanal, i) => kanal * alfa + arka[i] * (1 - alfa));
    return oran(rgb(await stil(oge, 'color')), karisim);
  };
  const kisayollarOkunur = async () => {
    for (const [oge, zemin] of [['.ez-cta-k', '.ez-top-cta'], ['.v15-f12-k', '.v15-f12']]) {
      const deger = await kontrast(oge, zemin);
      assert.ok(deger >= 4.5, `${oge}: ${deger.toFixed(2)}`);
    }
  };
  await t.test('gündüz kısayolları ve üst menü okunur', async () => {
    await kisayollarOkunur();
    assert.ok(await kontrast('.ust-sekme.active', '.ust-nav') >= 4.5);
    assert.ok(await kontrast('.diger-oge.active', '.diger-menu') >= 4.5);
  });
  await t.test('görünüm çubuğuna ölçüsünü büyüten kenarlık eklenmez', async () => {
    assert.equal(await stil('.gorunum-cubugu div', 'border-top-width'), '0px');
  });
  assert.equal(await stil('body', 'background-color'), 'rgb(244, 246, 250)');
  assert.equal(await stil('.card', 'border-radius'), '8px');
  assert.equal(await stil('.card', 'border-top-width'), '1px');
  assert.equal(await stil('.card', 'border-top-style'), 'solid');
  assert.equal(await stil('.card', 'border-left-width'), '1px');
  assert.equal(await stil('.card', 'background-color'), 'rgb(255, 255, 255)');
  assert.equal(await stil('.card', 'box-shadow'), 'none');
  assert.equal(await stil('th', 'background-color'), 'rgb(238, 241, 246)');
  assert.equal(await stil('#alan', 'background-color'), 'rgb(255, 255, 255)');
  assert.equal(await stil('#alan', 'border-color'), 'rgb(120, 134, 155)');
  assert.equal(await stil('#alan', 'border-radius'), '6px');
  assert.equal(await stil('#alan', 'height'), '38px');
  assert.equal(await stil('#birincil', 'background-color'), 'rgb(29, 78, 216)');
  assert.equal(await stil('button.danger', 'background-color'), 'rgb(185, 28, 28)');
  assert.equal(await stil('.toast.error', 'color'), 'rgb(255, 255, 255)');
  assert.equal(await stil('.modal', 'border-radius'), '16px');
  // Zemin lekeleri bulaniklik ve surekli animasyon kullanmaz (bos dururken islemciyi yormasin)
  assert.equal(await stil('.gst-zemin i', 'filter'), 'none');
  assert.equal(await stil('.gst-zemin i', 'animation-name'), 'none');
  assert.equal(await stil('.hs-perde', 'backdrop-filter'), 'blur(3px)');
  // Kartlar düz olduğu için gölgenin kalktığı pencerede ölçülür
  assert.notEqual(await stil('.modal', 'box-shadow'), 'none');

  const efektlerKapali = async () => {
    assert.equal(await stil('.gst-zemin i', 'filter'), 'none');
    assert.equal(await stil('.gst-zemin i', 'animation-name'), 'none');
    assert.equal(await stil('.hs-perde', 'backdrop-filter'), 'none');
    assert.equal(await stil('.modal', 'box-shadow'), 'none');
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
  assert.equal(await stil('th', 'background-color'), 'rgb(18, 21, 29)');
  assert.equal(await stil('.card', 'background-color'), 'rgb(10, 12, 16)');
  assert.equal(await stil('#alan', 'background-color'), 'rgb(10, 12, 16)');
  assert.equal(await stil('#alan', 'border-color'), 'rgb(117, 132, 155)');
  assert.equal(await stil('.baglanti-bandi', 'background-color'), 'rgb(185, 28, 28)');
  await t.test('gece ve gündüz üst menü ve Diğer listesi okunur', async () => {
    await kisayollarOkunur();
    for (const tema of ['dark', 'light']) {
      await sayfa.locator('html').evaluate((el, ad) => el.setAttribute('data-theme', ad), tema);
      assert.ok(await kontrast('.ust-sekme.active', '.ust-nav') >= 4.5, `${tema}: üst sekme düşük kontrastlı`);
      assert.ok(await kontrast('.diger-oge.active', '.diger-menu') >= 4.5, `${tema}: Diğer menü ögesi düşük kontrastlı`);
    }
    await sayfa.locator('html').evaluate((el) => el.setAttribute('data-theme', 'dark'));
  });
  await t.test('klasik ana sayfanın açıklamaları ve avatarları iki temada okunur', async () => {
    const sorunlar = [];
    for (const tema of ['light', 'dark']) {
      await sayfa.locator('html').evaluate((el, ad) => el.setAttribute('data-theme', ad), tema);
      for (const secici of ['.kpi-vurgu .kpi-fark', '.kpi-vurgu .kpi-fark small', '.promo-alt']) {
        assert.equal(await stil(secici, 'opacity'), '1', `${tema}: ${secici}`);
      }
      const { violations } = await new AxeBuilder({ page: sayfa }).include('#klasik-kartlar').withRules(['color-contrast']).analyze();
      sorunlar.push(...violations.flatMap((ihlal) => ihlal.nodes.map((oge) => `${tema}: ${oge.target.join(' ')}`)));
    }
    assert.deepEqual(sorunlar, []);
  });
  await t.test('bildirim sayaçları iki temada okunur', async () => {
    for (const tema of ['light', 'dark']) {
      await sayfa.locator('html').evaluate((el, ad) => el.setAttribute('data-theme', ad), tema);
      for (const onemli of [false, true]) {
        await sayfa.locator('.zil-sayi').evaluate((el, durum) => el.classList.toggle('onemli', durum), onemli);
        assert.ok(await kontrast('.zil-sayi', '.zil-kutu') >= 4.5, `${tema}: önemli bildirim ${onemli}`);
      }
    }
  });
  await sayfa.emulateMedia({ reducedMotion: 'reduce' });
  await sayfa.locator('.hs-perde, .baglanti-bandi').evaluateAll((ogeler) => {
    for (const oge of ogeler) oge.hidden = true;
  });
  await sayfa.locator('button.secondary').hover();
  assert.equal(await stil('button.secondary', 'color'), 'rgb(147, 197, 253)');
});

test('CSS ve görünüm dosyalarında sabit renkler tasarım değişkenlerine bağlıdır', () => {
  const yorumsuz = (metin) => metin.replace(/\/\*[\s\S]*?\*\//g, '');
  const sabitRenk = /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b|\brgba?\s*\(/i;

  assert.equal(sabitRenk.test(yorumsuz(oku('css/gosterge.css'))), false, 'gosterge.css içinde sabit renk kalmamalı');

  const camYazdirmasiz = yorumsuz(oku('css/cam.css')).replace(/@media\s+print\s*\{[\s\S]*?\}\s*\}/g, '');
  assert.equal(sabitRenk.test(camYazdirmasiz), false, 'cam.css içinde yazdırma dışında sabit renk kalmamalı');

  const canliSvgsiz = yorumsuz(oku('css/canli.css')).replace(/url\("data:image\/svg\+xml[^"]*"\)/g, '');
  assert.equal(sabitRenk.test(canliSvgsiz), false, 'canli.css içinde SVG data-URI dışında sabit renk kalmamalı');

  const temaMaviSerisiz = yorumsuz(oku('css/tema-mavi.css')).replace(/--seri-[12]:\s*[^;]+;/g, '');
  assert.equal(sabitRenk.test(temaMaviSerisiz), false, 'tema-mavi.css içinde grafik serileri dışında sabit renk kalmamalı');

  const pro = yorumsuz(oku('css/eczam-pro.css'))
    .replace(/\.etiket-sayfa\s+\.empty-state[^}]*\}/g, '')
    .replace(/\.v15-thermal[\s\S]*$/g, '');
  assert.equal(sabitRenk.test(pro), false, 'eczam-pro.css içinde etiket önizleme dışında sabit renk kalmamalı');

  const musteri = oku('css/musteri-ekrani.css');
  assert.match(musteri, /^\s*@import\s+["']tasarim\.css["'];/);
  assert.match(musteri, /\.hata\s*\{\s*color:\s*var\(--ez-crit\);/);

  const style = oku('css/style.css');
  assert.match(style, /\.badge\.recete-kirmizi\s*\{\s*background:\s*var\(--ez-crit-soft\);\s*color:\s*var\(--ez-crit\);/);
  assert.match(style, /\.badge\.recete-yesil\s*\{\s*background:\s*var\(--ez-green-bg\);\s*color:\s*var\(--ez-green-fg\);/);
  assert.match(style, /\.badge\.recete-mor\s*\{\s*background:\s*var\(--ez-purple-bg\);\s*color:\s*var\(--ez-purple-fg\);/);
  assert.match(style, /\.badge\.recete-turuncu\s*\{\s*background:\s*var\(--ez-orange-bg\);\s*color:\s*var\(--ez-orange-fg\);/);
  assert.match(style, /#fa-kalemler\s+tr\.fa-secili\s+td\s*\{\s*background:\s*var\(--ez-accent-soft\);/);
  assert.match(style, /\.fa-gorucu-ust\s*\{[^}]*background:\s*var\(--ez-surface\);/);
  assert.match(style, /\.icerige-gec\s*\{[^}]*background:\s*var\(--ez-accent\);\s*color:\s*var\(--ez-btn-fg\);/);

  const receteOku = oku('js/views/receteOku.js');
  assert.doesNotMatch(receteOku, /#fff1bb|#302400/i);
  assert.match(receteOku, /background:var\(--ez-warn-soft\);color:var\(--ez-warn\)/);

  const anasayfa = oku('js/views/anasayfa.js');
  assert.doesNotMatch(anasayfa, /#[0-9a-f]{3,6}\b/i);
  assert.match(anasayfa, /var\(--ez-avatar-1\)/);
  assert.match(anasayfa, /class="maskot"[\s\S]*?stroke="var\(--ez-acik-zemin-yazi\)"/);

  const ilacTespit = oku('js/views/ilacTespit.js');
  assert.doesNotMatch(ilacTespit, /var\(--ink\)/i);
  assert.match(ilacTespit, /data-renk="[^"]+" aria-pressed="\$\{renkler\.includes\(r\)\}"/);
  assert.match(ilacTespit, /data-sekil="[^"]+" aria-pressed="\$\{sekil === s\}"/);
  const masa = oku('css/calisma-masasi.css');
  assert.match(masa, /button\[aria-pressed="true"\]:not\([^{]+\{[^}]*border-color: var\(--ez-accent-fg\)[^}]*background: var\(--ez-accent-soft\)[^}]*color: var\(--ez-accent-fg\)/);
  assert.match(ilacTespit, /RENK_KODU\[r\] \|\| '#ccc'/);
});
