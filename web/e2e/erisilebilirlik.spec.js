/* global NAV, TITLES, menuIcinRolUygunMu -- page.evaluate icindeki kod tarayicida calisir */
const { randomBytes } = require('node:crypto');
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap, menudenSec, menuGrubunuAc } = require('./yardimcilar');
const { hashPassword } = require('../server/db');

async function rolIleGir(page, eczam, rol) {
  const sifre = randomBytes(16).toString('hex');
  const { hash, salt } = hashPassword(sifre);
  const sonuc = eczam.veritabani.prepare(`UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0
    WHERE kullanici_adi = ?`).run(hash, salt, rol);
  expect(sonuc.changes, rol + ' kullanıcısı hazır veride olmalı').toBe(1);
  const yanit = await page.request.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: rol, sifre } });
  expect(yanit.status()).toBe(200);
}

test.use({ reducedMotion: 'reduce' });

async function ihlalOlmamali(page, alan) {
  const tarama = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  if (alan) tarama.include(alan);
  const { violations } = await tarama.analyze();
  // Hata olursa tarayicinin gordugu renkler ve oran da yazilir (yalnizca secici yetmiyor: neden okunmadigi gorunsun)
  const olcum = (n) => n.any.map((k) => k.data).filter((d) => d && d.contrastRatio).map((d) => `${d.fgColor} / ${d.bgColor} = ${d.contrastRatio}`);
  expect(violations.map((v) => ({ id: v.id, alan: v.nodes.map((n) => n.target), olcum: v.nodes.flatMap(olcum) }))).toEqual([]);
}

test('giriş, ana sayfa, kasa, katalog ve raporlar erişilebilirlik taramasından geçer', async ({ page, eczam }) => {
  test.setTimeout(90000);
  await page.goto(eczam.base + '/login.html');
  await expect(page.getByRole('button', { name: 'Giriş Yap', exact: true })).toBeVisible();
  await ihlalOlmamali(page);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base);
  for (const [ekran, hazir] of [['anasayfa', '#content .card'], ['satis', '#pos-arama'], ['ilaclar', '#content table'],
    ['ilac-karti', '#kart-ara'], ['raporlar', '#rapor-tip']]) {
    await test.step(ekran, async () => {
      await menudenSec(page, ekran);
      await expect(page.locator(hazir).first()).toBeVisible();
      if (ekran === 'satis') {
        await page.locator('#pos-arama').fill('Parol 500');
        await page.locator('.pos-urun-sec').filter({ hasText: /Parol 500mg/ }).click();
      }
      await ihlalOlmamali(page);
      if (ekran === 'satis') {
        await page.keyboard.press('F9');
        await expect(page.getByRole('dialog', { name: 'Hızlı satış' })).toBeVisible();
        await ihlalOlmamali(page, '.hs-perde');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog', { name: 'Hızlı satış' })).toHaveCount(0);
      }
    });
  }
});

test('klavyeyle içeriğe geçilir, F9 odağı hapseder ve kasada satış yapılır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base);
  await expect(page.locator('#nav-kategoriler a[data-kategori="anasayfa"]')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Ana içeriğe geç' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#content')).toBeFocused();
  await menudenSec(page, 'satis');
  const arama = page.locator('#pos-arama');
  await expect(arama).toBeVisible();
  await arama.focus();
  await page.keyboard.press('F9');
  const dialog = page.getByRole('dialog', { name: 'Hızlı satış' });
  await expect(page.locator('#hs-ara')).toBeFocused();
  await dialog.getByRole('button', { name: 'Sepeti boşalt' }).focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Kapat' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Sepeti boşalt' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(arama).toBeFocused();

  await arama.fill('Parol 500');
  await page.locator('.pos-urun-sec').filter({ hasText: /Parol 500mg/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#sepet-liste')).toContainText(/Parol 500mg/);
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('#fis-icerik')).toContainText(/Parol 500mg/);
});

test('hızlı satış kapanır kapanmaz basılan kasa kısayolu yutulmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  const arama = page.locator('#pos-arama');
  await arama.fill('Parol 500');
  await page.locator('.pos-urun-sec').filter({ hasText: /Parol 500mg/ }).click();
  await expect(page.locator('#sepet-liste')).toContainText(/Parol 500mg/);
  await page.keyboard.press('F9');
  await expect(page.locator('#hs-ara')).toBeFocused();
  // İki tuş aynı anda gider: pencerenin kapanış canlandırması henüz bitmemiştir
  await page.evaluate(() => {
    const bas = (key, ek) => globalThis.document.activeElement.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...ek }));
    bas('Escape');
    bas('Enter', { ctrlKey: true });
  });
  await expect(page.locator('#fis-icerik')).toContainText(/Parol 500mg/);
});

test('ekran değiştiğinde geç gelen yedek ayarı yanıtı yeni sayfayı etkilemez', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (hata) => hatalar.push(hata.message));
  await girisYap(page.request, eczam);
  let yanitVer;
  const bekle = new Promise((resolve) => { yanitVer = resolve; });
  let basladi;
  const istekGeldi = new Promise((resolve) => { basladi = resolve; });
  await page.route('**/api/yedekleme/bulut', async (route) => {
    basladi();
    await bekle;
    await route.continue();
  });
  try {
    await page.goto(eczam.base + '/#yedekleme');
    await istekGeldi;
    await menudenSec(page, 'veri-tasima');
    await expect(page.locator('#vt-dosya')).toBeAttached();
    const yanit = page.waitForResponse('**/api/yedekleme/bulut');
    yanitVer();
    expect((await yanit).ok()).toBeTruthy();
    await page.waitForLoadState('networkidle');
    expect(hatalar).toEqual([]);
  } finally {
    yanitVer();
  }
});

test('menü seçilince yazı ve zemin aynı anda değişir (arada okunmaz renk görünmez)', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base);
  await expect(page.locator('#content .card').first()).toBeVisible();
  for (const ekran of ['ilaclar', 'raporlar']) {
    await menuGrubunuAc(page, ekran);
    await page.locator(`#nav a[data-key="${ekran}"]`).hover();
    // Tıklamadan sonra 600 ms boyunca her fırsatta seçili ögenin yazı ve zemin rengi okunur
    const renkler = await page.evaluate(async (key) => {
      const a = globalThis.document.querySelector(`#nav a[data-key="${key}"]`);
      const gorulen = new Set();
      const al = () => {
        if (!a.classList.contains('active')) return;
        gorulen.add(globalThis.getComputedStyle(a.querySelector('span')).color + ' / ' + globalThis.getComputedStyle(a).backgroundColor);
      };
      const gozcu = new globalThis.MutationObserver(al);
      gozcu.observe(a, { attributes: true });
      a.click();
      const bitis = globalThis.performance.now() + 600;
      await new Promise((bitti) => {
        const dongu = () => {
          al();
          if (globalThis.performance.now() < bitis) globalThis.setTimeout(dongu, 0);
          else bitti();
        };
        dongu();
      });
      gozcu.disconnect();
      return [...gorulen];
    }, ekran);
    expect(renkler, ekran).toHaveLength(1);
  }
});

test('üst kategori sekmeleri ve 1440 px altı kırılımlar taşmadan çalışır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base);
  await expect(page.locator('header.ust-nav')).toBeVisible();
  await expect(page.locator('aside.sidebar')).toHaveCount(0);
  const tasma = () => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
  expect(await tasma()).toBeLessThanOrEqual(1);

  await menudenSec(page, 'raporlar');
  await expect(page.locator('#rapor-tip')).toBeVisible();
  await expect(page.locator('#nav a[data-key="raporlar"]')).toHaveClass(/active/);
  await expect(page.locator('#nav-kategoriler a[data-kategori="para"]')).toHaveAttribute('aria-current', 'true');

  await page.setViewportSize({ width: 1200, height: 768 });
  expect(await tasma()).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 320, height: 768 });
  const menuAc = page.locator('#menu-ac-btn');
  await menuAc.press('Enter');
  await expect(menuAc).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#tam-menu-ara')).toBeFocused();
  await expect(page.locator('#tam-menu a[data-key="raporlar"]')).toHaveClass(/active/);
  await page.keyboard.press('Escape');
  await expect(menuAc).toHaveAttribute('aria-expanded', 'false');
  await expect(menuAc).toBeFocused();
  await expect(page.locator('#ez-top-search')).toBeVisible();
  await page.locator('#baglanti-durum > summary').click();
  await expect(page.locator('#sb-soguk-satir')).toBeVisible();
  const panel = await page.locator('.durum-panel').boundingBox();
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width).toBeLessThanOrEqual(320);
});

test('dar ekran bildirimi yeni açılan tam ekran menüyü kapatmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1200, height: 768 });
  await page.goto(eczam.base);
  const menuAc = page.locator('#menu-ac-btn');
  await expect(page.locator('#nav-kategoriler a.active')).toHaveAttribute('aria-current', 'page');
  await menuAc.evaluate((dugme) => {
    const pencere = dugme.ownerDocument.defaultView;
    const darEkran = pencere.matchMedia('(max-width: 767px)');
    // Boyut değiştiğinde resize, medya sorgusunun change olayından önce çalışır.
    pencere.addEventListener('resize', () => dugme.click(), { once: true });
    darEkran.addEventListener('change', () => {
      dugme.dataset.kirilimIslendi = '1';
    }, { once: true });
  });

  await page.setViewportSize({ width: 320, height: 768 });
  await expect(menuAc).toHaveAttribute('data-kirilim-islendi', '1');
  await expect(menuAc).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#tam-menu-ara')).toBeFocused();

  await page.setViewportSize({ width: 1200, height: 768 });
  await expect(menuAc).toHaveAttribute('aria-expanded', 'false');
});

test('menü klasik görünümde boyut değişse de seçili ögenin zemini ve alt çizgisi ögeye bağlıdır', async ({ page, eczam }) => {
  await page.addInitScript(() => globalThis.localStorage.setItem('eczanem-tasarim', 'klasik'));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base);
  await menudenSec(page, 'stok');
  const secili = page.locator('#nav a[data-key="stok"]');
  await expect(secili).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('#nav a.active')).toHaveAttribute('data-key', 'stok');
  await page.evaluate(() => globalThis.document.fonts.ready);
  const stiller = () => secili.evaluate((el) => {
    const s = el.ownerDocument.defaultView.getComputedStyle(el);
    return {
      zemin: s.backgroundColor,
      isaret: s.borderBottomColor,
      isaretKalinlik: s.borderBottomWidth
    };
  });
  let once;
  await expect(async () => {
    once = await stiller();
    expect(once.zemin, 'seçili ögenin zemini').not.toBe('rgba(0, 0, 0, 0)');
    expect(once.isaret, 'seçili ögenin alt çizgisi').not.toBe('rgba(0, 0, 0, 0)');
    expect(once.isaretKalinlik, 'seçili ögenin alt çizgi kalınlığı').toBe('2px');
  }).toPass({ timeout: 5000 });
  const konum = await secili.boundingBox();
  await page.locator('#nav a[data-key="ilaclar"]').evaluate((el) => {
    const onceki = el.ownerDocument.defaultView.getComputedStyle(el).width;
    el.style.width = `calc(${onceki} + 24px)`;
  });
  await expect.poll(async () => (await secili.boundingBox()).x).toBeGreaterThan(konum.x);
  expect(await stiller()).toEqual(once);
});

test('sayfa başlığındaki Yeni İlaç düğmesi katalogdaki formu açar ve diğer sayfalarda gizlenir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base);
  const yeniIlac = page.locator('.sayfa-eylemler [data-sayfa-komutu="yeni-ilac-btn"]');
  await expect(yeniIlac).toBeHidden();
  await menudenSec(page, 'ilaclar');
  await expect(yeniIlac).toBeVisible();
  await yeniIlac.click();
  await expect(page.getByRole('heading', { name: 'Yeni İlaç Ekle' })).toBeVisible();
  await page.keyboard.press('Escape');
  await menudenSec(page, 'satis');
  await expect(yeniIlac).toBeHidden();
});

for (const rol of ['admin', 'eczaci']) {
  test(`${rol} rolündeki bütün menü sayfalarında critical ve serious erişilebilirlik ihlali olmaz`, async ({ page, eczam }) => {
    test.setTimeout(240000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await rolIleGir(page, eczam, rol);
    await page.goto(eczam.base);
    await expect(page.locator('#nav-kategoriler a[data-kategori="anasayfa"]')).toBeVisible();
    const menu = await page.evaluate(() => NAV.filter((n) => menuIcinRolUygunMu(n)).map((n) => n.key));
    expect(menu.length).toBeGreaterThan(20);

    const sorunlar = [];
    for (const anahtar of menu) {
      await page.evaluate((k) => { globalThis.location.hash = '#' + k; }, anahtar);
      const baslik = await page.evaluate((k) => TITLES[k] || '', anahtar);
      await expect(page.locator('#page-title')).toHaveText(baslik);
      await page.waitForLoadState('networkidle');
      await expect.poll(() => page.locator('#content').evaluate((icerik) => icerik.innerHTML.length),
        { message: `${anahtar}: sayfa içeriği yüklenmeli` }).toBeGreaterThanOrEqual(80);
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).include('#content').analyze();
      const ciddi = violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
      if (ciddi.length) {
        sorunlar.push({
          sayfa: anahtar,
          ihlaller: ciddi.map((v) => ({ id: v.id, etki: v.impact, alan: v.nodes.map((n) => n.target) }))
        });
      }
    }
    expect(sorunlar).toEqual([]);
  });
}
