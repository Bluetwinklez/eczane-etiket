// Telefonun yeni düzeni ve hareketi: adlı alt menü, menünün altında kalan düğme yok, geri dönünce liste yerinde,
// alt pencere aşağı çekilince ve Geri ile kapanır, hareketi azaltan telefonda geçiş yok (iPhone 13).
const { test, expect, girisYap } = require('./yardimcilar');

const ADRESLER = [
  'ozet', 'satis', 'urunler', 'bildirim', 'profil', 'asistan', 'tara', 'tara-islem?mod=sorgu', 'tara-islem?mod=notlar', 'faturalar', 'fatura-tara',
  'depo-cari', 'oneri', 'hizli-satis', 'musteriler', 'siparisler', 'mal-kabul', 'gorevler', 'kasa', 'muhasebe', 'iade', 'hatirlatma', 'gun-sonu', 'raf-sayim'
];
const satirlar = (page) => page.locator('#fl-liste .fl-satir');
const yer = (page) => page.evaluate(() => Math.round(globalThis.scrollY));
const hazir = (page) => expect(page.locator('#uygulama .yukleniyor')).toHaveCount(0);

function faturaEkle(db, adet) {
  const ekle = db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, tedarikci_ad, toplam, sayfa_sayisi) VALUES (1, 'elle', ?, ?, ?, 'Sentetik Ecza Deposu', ?, 0)");
  for (let i = 1; i <= adet; i++) ekle.run(['kontrol', 'okundu', 'onaylandi'][i % 3], 'HRK-' + String(i).padStart(4, '0'), new Date(Date.UTC(2026, 10, 30) - i * 86400000).toISOString().slice(0, 10), 100 + i);
}
async function parmakla(page, x, y, fark) {
  const c = await page.context().newCDPSession(page);
  await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i++) await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (fark * i) / 8 }] });
  await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test.beforeEach(async ({ page, eczam }) => { await girisYap(page.request, eczam); });

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`hiçbir ekranda düğme alt menünün altında kalmaz (${width}×${height})`, async ({ page, eczam }) => {
    test.setTimeout(180000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    faturaEkle(eczam.veritabani, 40);
    for (const adres of ADRESLER) {
      await page.goto(eczam.base + '/mobil/#/' + adres);
      await hazir(page);
      for (const alt of [false, true]) {
        const olc = () => page.evaluate((sonda) => {
          const { document, innerHeight } = globalThis;
          if (sonda) globalThis.scrollTo(0, document.documentElement.scrollHeight);
          const menu = document.querySelector('#alt-gezinme');
          const sinir = menu.offsetHeight ? menu.getBoundingClientRect().top : innerHeight;
          const seritAlt = document.querySelector('.alt-eylem');
          return [...document.querySelectorAll('#uygulama :is(a[href], button, input, select, summary)')].filter((x) => {
            const r = x.getBoundingClientRect();
            const [ox, oy] = [r.left + r.width / 2, r.top + r.height / 2];
            if (!x.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || r.width < 4 || r.height < 4 || ox < 0 || ox > globalThis.innerWidth || oy < 0) return false;
            // Kaydırılınca açılacak olanlar sayılmaz; sayfanın sonunda hepsi açıkta olmalı
            if (!sonda && (oy >= sinir || (seritAlt && !seritAlt.contains(x) && oy >= seritAlt.getBoundingClientRect().top))) return false;
            const u = document.elementFromPoint(ox, Math.min(oy, innerHeight - 1));
            const ustBar = u?.closest('.ust-bar, .fl-ust');
            if (ustBar && !ustBar.contains(x)) return false; // yukarı kaymış
            return !(u && (x.contains(u) || u.contains(x) || x.closest('label')?.contains(u) || x.labels?.[0]?.contains(u)));
          }).map((x) => x.id || x.textContent.trim().slice(0, 40) || x.outerHTML.slice(0, 60));
        }, alt);
        // Sonradan dolan liste sayfayı uzatır; ekran yerleşince hepsi açıkta olmalı
        await expect.poll(olc, { message: `${adres} ${alt ? 'en altta' : 'en üstte'}`, timeout: 5000 }).toEqual([]);
      }
    }
  });
}

test('alt menü tam genişlikte ve sabit; her simgenin altında adı yazar, arkası görünmez', async ({ page, eczam }) => {
  await page.goto(eczam.base + '/mobil/#/ozet');
  const menu = page.locator('#alt-gezinme');
  await expect(menu.locator('a')).toHaveText([/^Ana Sayfa$/, /^Ürünler$/, /^Tara$/, /^Faturalar$/, /^Asistan$/]);
  for (const genislik of [320, 390]) {
    await page.setViewportSize({ width: genislik, height: 700 });
    const o = await menu.evaluate((m, g) => {
      const r = m.getBoundingClientRect();
      return {
        sol: r.left, sag: g - r.right, alt: globalThis.innerHeight - r.bottom, zemin: globalThis.getComputedStyle(m).backgroundColor,
        yazilar: [...m.querySelectorAll('a span:not(.sayi, .gosterge)')].map((s) => ({ gorunur: s.getBoundingClientRect().height > 8, sigar: s.getBoundingClientRect().width <= s.closest('a').getBoundingClientRect().width })),
        hedef: Math.min(...[...m.querySelectorAll('a')].map((a) => Math.min(a.offsetHeight, a.offsetWidth)))
      };
    }, genislik);
    expect([o.sol, o.sag, o.alt]).toEqual([0, 0, 0]);
    expect(o.zemin).toMatch(/^rgb\(/);
    expect(o.yazilar).toEqual(Array(5).fill({ gorunur: true, sigar: true }));
    expect(o.hedef).toBeGreaterThanOrEqual(44);
  }
});

test('Geri dönünce liste kaldığı yerde açılır; ileri gidince yeni ekran baştan başlar', async ({ page, eczam }) => {
  faturaEkle(eczam.veritabani, 60);
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await expect(satirlar(page).nth(20)).toBeAttached();
  await satirlar(page).nth(14).evaluate((x) => x.scrollIntoView({ block: 'center' }));
  const y = await yer(page);
  expect(y).toBeGreaterThan(300);
  // Uygulamanın Geri düğmesi
  await page.locator('#fl-ekle').click();
  await expect(page.locator('#ft-gonder')).toBeAttached();
  expect(await yer(page)).toBe(0);
  await page.getByRole('link', { name: 'Geri' }).click();
  await expect(satirlar(page).nth(20)).toBeAttached();
  await expect.poll(async () => Math.abs(await yer(page) - y)).toBeLessThanOrEqual(2);
  // Telefonun Geri hareketi
  // Geçiş sürerken Playwright yana kaymış düğmeyi görünür yapmak için sayfayı kendisi kaydırıyor; geçişin bitmesi beklenir
  await expect(page.locator('body')).not.toHaveClass(/gecis/);
  await page.locator('#fl-ekle').click();
  await expect(page.locator('#ft-gonder')).toBeAttached();
  await page.goBack();
  await expect(satirlar(page).nth(20)).toBeAttached();
  await expect.poll(async () => Math.abs(await yer(page) - y)).toBeLessThanOrEqual(2);
  // Alt menüden gelince baştan
  await page.locator('#alt-gezinme a[data-sekme="ozet"]').click();
  await expect(page.locator('.vitrin')).toBeVisible();
  expect(await yer(page)).toBe(0);
});

test('alt pencere: aşağı çekince, Esc ile ve Geri ile kapanır; odak açan satıra döner, ekran değişmez', async ({ page, eczam }) => {
  await page.goto(eczam.base + '/mobil/#/ozet');
  await page.locator('#alt-gezinme a[data-sekme="urunler"]').click();
  const satir = page.locator('#u-liste [data-id]').first();
  const kart = page.locator('.sayfa');
  const ac = async () => {
    await satir.click();
    await expect(kart.locator('#u-sepet')).toBeVisible();
    await expect.poll(() => kart.evaluate((x) => x.getAnimations().length)).toBe(0);
  };
  await ac();
  const k = await kart.boundingBox();
  await parmakla(page, 190, k.y + 14, 50); // az çekince yerine döner
  await expect.poll(async () => Math.round((await kart.boundingBox()).y - k.y)).toBe(0);
  await parmakla(page, 190, k.y + 14, 220);
  await expect(kart).toHaveCount(0);
  await expect(satir).toBeFocused();
  await ac();
  await page.keyboard.press('Escape');
  await expect(kart).toHaveCount(0);
  await ac();
  await page.goBack();
  await expect(kart).toHaveCount(0);
  await expect(page).toHaveURL(/#\/urunler$/);
  // Pencereler kapandıktan sonra tek Geri önceki ekrana götürür
  await page.goBack();
  await expect(page).toHaveURL(/#\/ozet$/);
  await expect(page.locator('.vitrin')).toBeVisible();
});

test('ekran geçişi kısa ve bir kez; hareketi azaltan telefonda hiçbir şey kaymaz', async ({ page, eczam }) => {
  await page.addInitScript(() => {
    globalThis.gecisler = [];
    const asil = globalThis.Element.prototype.animate;
    globalThis.Element.prototype.animate = function animate(k, a) { globalThis.gecisler.push({ ms: a.duration, x: k[0].transform }); return asil.call(this, k, a); };
  });
  const al = () => page.evaluate(() => globalThis.gecisler.splice(0));
  const olur = async (beklenen) => {
    await expect.poll(() => page.evaluate(() => globalThis.gecisler)).toEqual(beklenen);
    await al();
  };
  await page.goto(eczam.base + '/mobil/#/ozet');
  await hazir(page);
  await al();
  await page.locator('#alt-gezinme a[data-sekme="urunler"]').click();
  await hazir(page);
  await olur([{ ms: 120, x: 'none' }]);
  await page.locator('#alt-gezinme a[data-sekme="faturalar"]').click();
  await olur([{ ms: 120, x: 'none' }]);
  await hazir(page);
  await page.locator('#fl-ekle').click();
  await expect(page.locator('#ft-gonder')).toBeAttached();
  await olur([{ ms: 280, x: 'translateX(28px)' }]);
  await page.getByRole('link', { name: 'Geri' }).click();
  await expect(page.locator('#fl-ekle')).toBeVisible();
  await olur([{ ms: 280, x: 'translateX(-28px)' }]);
  // Dinlenen ekranda dönüp duran hareket yok
  for (const adres of ['ozet', 'faturalar', 'asistan']) {
    await page.goto(eczam.base + '/mobil/#/' + adres);
    await hazir(page);
    await expect.poll(() => page.evaluate(() => globalThis.document.getAnimations().map((a) => a.animationName || 'geçiş')), adres).toEqual([]);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(eczam.base + '/mobil/#/ozet');
  await al();
  for (const s of ['urunler', 'faturalar', 'ozet']) await page.locator(`#alt-gezinme a[data-sekme="${s}"]`).click();
  await page.locator('#alt-gezinme a[data-sekme="urunler"]').click();
  await page.locator('#u-liste [data-id]').first().click();
  await expect(page.locator('.sayfa')).toBeVisible();
  expect(await page.evaluate(() => globalThis.document.getAnimations().length)).toBe(0);
  await page.locator('.sayfa-kapat').click();
  await expect(page.locator('.perde')).toHaveCount(0);
  expect(await al()).toEqual([]);
});
