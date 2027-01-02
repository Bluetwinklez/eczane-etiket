/* global document, window */
const { randomBytes } = require('node:crypto');
const { test, expect, girisYap, menudenSec } = require('./yardimcilar');
const { hashPassword } = require('../server/db');

async function rolIleGir(page, eczam, rol) {
  if (rol === 'admin') return girisYap(page.request, eczam);
  const sifre = randomBytes(16).toString('hex');
  const { hash, salt } = hashPassword(sifre);
  const sonuc = eczam.veritabani.prepare('UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0 WHERE kullanici_adi = ?')
    .run(hash, salt, rol);
  expect(sonuc.changes, `${rol} kullanıcısı bulunmalı`).toBe(1);
  const yanit = await page.request.post(eczam.base + '/api/auth/login', {
    data: { kullanici_adi: rol, sifre }
  });
  expect(yanit.status()).toBe(200);
}

const MASAUSTU_BOYUTLARI = [
  [1366, 768],
  [1536, 864],
  [1920, 1080],
  [2560, 1440],
  [1093, 614],
  [911, 512],
  [768, 1024]
];

test('masaüstü boyutlarında sol menü yok, 8 kategori görünür ve yatay taşma oluşmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  for (const [en, boy] of MASAUSTU_BOYUTLARI) {
    await page.setViewportSize({ width: en, height: boy });
    await page.goto(eczam.base + '/#anasayfa');
    await expect(page.locator('#nav-kategoriler > a')).toHaveCount(8);
    await expect(page.locator('aside.sidebar')).toHaveCount(0);
    await expect(page.locator('#kenar-btn')).toHaveCount(0);
    await expect(page.locator('#nav')).toBeHidden();

    const kontrol = await page.evaluate(() => {
      const katlar = [...document.querySelectorAll('#nav-kategoriler > a')];
      const ustKutu = document.querySelector('header.ust-nav').getBoundingClientRect();
      const disariTasan = katlar
        .filter((a) => {
          const k = a.getBoundingClientRect();
          return k.width === 0 || k.right > window.innerWidth + 1 || k.right > ustKutu.right + 1;
        })
        .map((a) => a.dataset.kategori);
      return {
        tasma: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        disariTasan,
        yukseklik: ustKutu.height
      };
    });
    expect(kontrol.tasma, `${en}x${boy} yatay taşma`).toBeLessThanOrEqual(1);
    expect(kontrol.disariTasan, `${en}x${boy} taşan kategoriler`).toEqual([]);
    if (en === 1366) expect(kontrol.yukseklik).toBeLessThanOrEqual(96);

    await page.locator('#nav-kategoriler a[data-kategori="stok"]').click();
    await expect(page.locator('#nav')).toBeVisible();
    await expect(page.locator('#nav-diger > summary')).toBeVisible();
    expect(await page.locator('#nav > a').count()).toBeLessThanOrEqual(8);
    const stokTasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(stokTasma, `${en}x${boy} stok alt satır taşması`).toBeLessThanOrEqual(1);
    if (en === 1366) {
      expect((await page.locator('header.ust-nav').boundingBox()).height).toBeLessThanOrEqual(96);
    }
  }
});

test('her kategori sekmesi ilk sayfasını açar ve aria-current işaretini doğru koyar', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');

  const beklentiler = [
    ['anasayfa', 'anasayfa', true],
    ['satis', 'satis', false],
    ['stok', 'ilaclar', false],
    ['alis', 'siparisler', false],
    ['hastalar', 'musteriler', false],
    ['fatura', 'faturalar', false],
    ['para', 'muhasebe', false],
    ['yonetim', 'sistem', false]
  ];
  for (const [kat, ilkSayfa, tekSayfali] of beklentiler) {
    const sekme = page.locator(`#nav-kategoriler a[data-kategori="${kat}"]`);
    await sekme.click();
    await expect(page).toHaveURL(new RegExp(`#${ilkSayfa}$`));
    await expect(sekme).toHaveAttribute('aria-current', tekSayfali ? 'page' : 'true');
    if (tekSayfali) {
      await expect(page.locator('#nav')).toBeHidden();
    } else {
      await expect(page.locator('#nav')).toBeVisible();
      await expect(page.locator(`#nav a[data-key="${ilkSayfa}"]`)).toHaveAttribute('aria-current', 'page');
    }
  }
});

for (const rol of ['admin', 'eczaci', 'kasiyer']) {
  test(`${rol}: yalnız yetkili sayfalar menüde görünür ve tıklanarak açılır`, async ({ page, eczam }) => {
    test.setTimeout(180000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await rolIleGir(page, eczam, rol);
    await page.goto(eczam.base + '/#anasayfa');
    await expect(page.locator('#nav-kategoriler a[aria-current]')).toHaveCount(1);
    const izinliSayfalar = await page.evaluate('NAV.filter(menuIcinRolUygunMu).map((n) => n.key)');
    const menudekiSayfalar = await page.locator('#tam-menu a[data-key]').evaluateAll((l) => l.map((a) => a.dataset.key));
    expect(menudekiSayfalar.sort()).toEqual([...izinliSayfalar].sort());

    if (rol === 'kasiyer') {
      for (const yasak of ['faturalar', 'mal-kabul', 'muhasebe', 'raporlar', 'kullanicilar']) {
        expect(menudekiSayfalar).not.toContain(yasak);
      }
    }
    if (rol === 'eczaci') {
      expect(menudekiSayfalar).toContain('faturalar');
      expect(menudekiSayfalar).not.toContain('kullanicilar');
    }
    for (const sayfa of izinliSayfalar) {
      await menudenSec(page, sayfa);
      await expect(page).toHaveURL(new RegExp(`#${sayfa}$`));
      await expect(page.locator('.ust-nav a[aria-current="page"]')).toBeVisible();
      await expect(page.locator(`.ust-nav a[data-key="${sayfa}"][aria-current="page"]`)).toHaveCount(1);
    }
  });
}

test('klavye ok tuşları kategori ve sayfa sekmeleri arasında odak taşır', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');

  const ilkKat = page.locator('#nav-kategoriler a[data-kategori="anasayfa"]');
  await ilkKat.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#nav-kategoriler a[data-kategori="satis"]')).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.locator('#nav-kategoriler a[data-kategori="yonetim"]')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(ilkKat).toBeFocused();

  await page.locator('#nav-kategoriler a[data-kategori="fatura"]').click();
  const ilkSayfa = page.locator('#nav a[data-key="faturalar"]');
  await expect(ilkSayfa).toHaveAttribute('aria-current', 'page');
  await ilkSayfa.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#nav a[data-key="mal-kabul"]')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(ilkSayfa).toBeFocused();
});

test('telefon (390x844): alt çubuk kalır, menü tam ekran 8 kategoride açılır ve Türkçe arar', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');

  await expect(page.locator('#alt-cubuk')).toBeVisible();
  await expect(page.locator('#nav-kategoriler')).toBeHidden();
  await page.locator('#menu-ac-btn').click();

  const tamMenu = page.locator('#tam-menu');
  await expect(tamMenu).toBeVisible();
  await expect(tamMenu.locator('section[data-tam-kategori]')).toHaveCount(8);
  await expect(page.locator('#tam-menu-ara')).toBeFocused();

  await page.locator('#tam-menu-ara').fill('alis faturalari');
  await expect(tamMenu.locator('a[data-key="faturalar"]')).toBeVisible();
  await expect(tamMenu.locator('a[data-key="satis"]')).toBeHidden();

  await page.locator('#tam-menu-ara').fill('hic-eslesmeyen-sayfa');
  await expect(page.locator('#tam-menu-bos')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(tamMenu).toBeHidden();
  await expect(page.locator('#menu-ac-btn')).toBeFocused();
});

test('yeni sürüm düğmesi çıkınca üst çubuk hiçbir genişlikte yana taşmaz', async ({ page, eczam }) => {
  await page.route('**/api/sistem/guncelleme', (route) => route.fulfill({ json: { durum: 'yeni_surum_var', guncellenebilir: false, kurulu_surum: '1.0.0', uzak: { surum: '1.0.1', notlar: '' } } }));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(eczam.base + '/#anasayfa');
  const rozet = page.getByRole('button', { name: 'Yeni sürüm', exact: true });
  await expect(rozet).toBeVisible({ timeout: 15000 });
  for (const width of [360, 375, 390, 430, 600, 767, 768, 799, 800, 820, 960, 1024, 1120, 1121, 1179, 1180, 1199, 1200, 1279, 1280, 1359, 1360, 1366, 1440, 1479, 1480, 1535, 1536, 1600, 1759, 1760, 1920]) {
    await page.setViewportSize({ width, height: 780 });
    await expect(rozet).toBeVisible();
    // En geniş hal: iki sekmede de sayaç dolu, düğme de boş kare değil
    await page.locator('[data-kategori-sayac]').evaluateAll((l) => l.forEach((s) => { s.hidden = false; s.textContent = '99+'; }));
    expect(await rozet.evaluate((d) => [...d.children].some((c) => c.getBoundingClientRect().width > 4)), width + ' px düğme içi').toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), width + ' px sayfa').toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => Math.round(document.querySelector('.ust-sag').getBoundingClientRect().right - window.innerWidth)), width + ' px üst çubuk').toBeLessThanOrEqual(0);
  }
});
