const { test, expect, girisYap } = require('./yardimcilar');
// Erişilebilirlik denetimi yerleşmiş ekranda yapılır; soluktan belirme sırasında ölçülen kontrast gerçek değildir.
test.use({ reducedMotion: 'reduce' });
const { AxeBuilder } = require('@axe-core/playwright');

async function ekraniAc(page, eczam) {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await expect(page.locator('#ft-cevrimdisi button')).toBeEnabled();
  await page.locator('#ft-secenek > summary').click();
  await page.evaluate(async () => {
    await globalThis.navigator.serviceWorker.ready;
  });
}

test('hazırlanan OCR iPhone 13 üzerinde boş HTTP önbelleği ve çevrimdışı bağlamla gerçek metin okur', async ({ page, context, eczam }) => {
  test.setTimeout(180000);
  await ekraniAc(page, eczam);
  const alan = page.locator('#ft-cevrimdisi');
  await alan.getByRole('button', { name: 'Çevrimdışına hazırla' }).tap();
  await expect(alan.getByRole('status')).toContainText('Çevrimdışı OCR hazır', { timeout: 60000 });
  await expect(alan.getByRole('status')).toContainText(/\d+,\d MB/);
  for (const tema of ['light', 'dark']) {
    await page.locator('html').evaluate((el, t) => el.setAttribute('data-theme', t), tema);
    const sonuc = await new AxeBuilder({ page }).include('#ft-cevrimdisi').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(sonuc.violations).toEqual([]);
    expect(sonuc.passes.some((p) => p.id === 'color-contrast')).toBe(true);
  }
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.clearBrowserCache');
  await cdp.detach();
  await context.setOffline(true);
  // Yeni belge/işçi: indirme sırasında yüklenmiş JS veya motor belleğine dayanmaz.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#ft-cevrimdisi [role="status"]')).toContainText('Çevrimdışı OCR hazır');
  const sonuc = await page.evaluate(async () => {
    const c = globalThis.document.createElement('canvas');
    c.width = 1000;
    c.height = 240;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#111';
    g.font = '48px Arial';
    g.fillText('SENTETIK FATURA', 50, 90);
    g.fillText('DENEME BELGESI', 50, 175);
    return globalThis.FaturaOCR.okuAyrintili([c.toDataURL('image/png')]);
  });
  expect(sonuc.motor).toBe('pp-ocrv5-mobile-latin');
  expect(sonuc.metin).toMatch(/SENTET[Iİ]K FATURA/i);
  expect(sonuc.konumlar.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(1);
});

test('kota hatası açıkça gösterilir, yarım indirme hazır olmaz ve yeniden denenir', async ({ page, context, eczam }) => {
  await ekraniAc(page, eczam);
  const sw = context.serviceWorkers()[0];
  await sw.evaluate(() => {
    const onceki = globalThis.Cache.prototype.put;
    globalThis.Cache.prototype.put = function (istek, yanit) {
      if (String(istek).endsWith('/det.onnx')) {
        globalThis.Cache.prototype.put = onceki;
        return Promise.reject(new globalThis.DOMException('Sentetik kota hatası', 'QuotaExceededError'));
      }
      return onceki.call(this, istek, yanit);
    };
  });
  const alan = page.locator('#ft-cevrimdisi');
  await alan.getByRole('button').tap();
  await expect(alan.getByRole('alert')).toContainText('yeterli depolama alanı yok');
  await expect(alan.getByRole('status')).toHaveText('Çevrimdışı OCR hazır değil.');
  await expect(alan.getByRole('button')).toBeEnabled();
  const sonuc = await new AxeBuilder({ page }).include('#ft-cevrimdisi').withRules(['color-contrast']).analyze();
  expect(sonuc.violations).toEqual([]);
  await alan.getByRole('button').tap();
  await expect(alan.getByRole('status')).toContainText('Çevrimdışı OCR hazır', { timeout: 60000 });
});

test('indirme ilerlemesi görünür; bağlantı yoksa hazır gösterilmez ve bağlantıyla tekrar hazırlanır', async ({ page, context, eczam }) => {
  await ekraniAc(page, eczam);
  const alan = page.locator('#ft-cevrimdisi');
  await context.setOffline(true);
  await alan.getByRole('button').tap();
  await expect(alan.getByRole('alert')).toContainText('Bağlantıyı kontrol edip yeniden deneyin');
  await expect(alan.getByRole('status')).toHaveText('Çevrimdışı OCR hazır değil.');
  await context.setOffline(false);
  let devam;
  const bekle = new Promise((resolve) => { devam = resolve; });
  let yakalandi;
  const yakalama = new Promise((resolve) => { yakalandi = resolve; });
  await context.route('**/ocr/paddle/det.onnx', async (route) => {
    yakalandi();
    await bekle;
    await route.continue();
  });
  try {
    await alan.getByRole('button').tap();
    await yakalama;
    await expect(alan.getByRole('progressbar')).toBeVisible();
    await expect(alan.getByRole('status')).toContainText(/İndiriliyor: 4 \/ 7 dosya · \d+,\d MB/);
    await expect(alan.getByRole('button')).toBeDisabled();
  } finally { devam(); }
  await expect(alan.getByRole('status')).toContainText('Çevrimdışı OCR hazır', { timeout: 60000 });
  await expect(alan.getByRole('progressbar')).toBeHidden();
});
