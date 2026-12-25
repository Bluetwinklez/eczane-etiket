/* global UI, getComputedStyle, document, window */
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');
const { hashPassword } = require('../server/db');

test.use({ reducedMotion: 'reduce' });

async function rolleGir(page, eczam, rol) {
  if (rol === 'admin') return girisYap(page.request, eczam);
  const parola = ['deneme', 'deneme', '2026'].join('-');
  const { hash, salt } = hashPassword(parola);
  eczam.veritabani.prepare(`UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?,
    sifre_degistirilmeli = 0 WHERE kullanici_adi = ?`).run(hash, salt, rol);
  const yanit = await page.request.post(eczam.base + '/api/auth/login', {
    data: { kullanici_adi: rol, sifre: parola }
  });
  expect(yanit.status()).toBe(200);
}

const boyutlar = [{ width: 1280, height: 720 }, { width: 1440, height: 900 }];

for (const [rol, etiket] of [['admin', 'Yönetici'], ['eczaci', 'Eczacı'], ['kasiyer', 'Kasiyer']]) {
  test(`${rol} üst çubuk öğeleri iki genişlikte, iki temada ve rozet durumunda kesişmez`, async ({ page, eczam }) => {
    let rozetli = false;
    await page.route('**/api/bildirim-merkezi**', (route) => route.fulfill({
      json: {
        ogeler: rozetli ? [{ kod: 'kritik_stok', sayi: 120, seviye: 'danger', link: '#ilaclar' }] : [],
        fatura: { okunmamis: rozetli ? 120 : 0 }
      }
    }));
    await rolleGir(page, eczam, rol);

    for (const rozet of [false, true]) {
      rozetli = rozet;
      const bildirim = page.waitForResponse((yanit) => yanit.url().includes('/api/bildirim-merkezi'));
      if (rozet) await page.reload();
      else await page.goto(eczam.base + '/#anasayfa');
      await bildirim;
      const stokRozeti = page.locator('[data-kategori-sayac="stok"]');
      if (rozet) await expect(stokRozeti).toHaveText('99+');
      else await expect(stokRozeti).toBeHidden();

      for (const boyut of boyutlar) {
        await page.setViewportSize(boyut);
        for (const tema of ['light', 'dark']) {
          await page.locator('html').evaluate((html, deger) => { html.dataset.theme = deger; }, tema);
          const cakismalar = await page.locator('.ust-nav').evaluate((nav) => {
            const secici = '.marka, #nav-kategoriler > a, #nav > a, #nav-diger summary, .ust-sag :is(button, .durum-ozet)';
            const kutular = [...nav.querySelectorAll(secici)]
              .filter((el) => el.getClientRects().length && getComputedStyle(el).visibility === 'visible')
              .map((el) => ({ ad: el.id || el.textContent.trim(), kutu: el.getBoundingClientRect() }));
            return kutular.flatMap(({ ad, kutu }, i) => kutular.slice(i + 1)
              .filter(({ kutu: diger }) =>
                Math.min(kutu.right, diger.right) - Math.max(kutu.left, diger.left) > 0.5 &&
                Math.min(kutu.bottom, diger.bottom) - Math.max(kutu.top, diger.top) > 0.5)
              .map(({ ad: diger }) => `${ad} / ${diger}`));
          });
          expect(cakismalar, `${boyut.width}, ${tema}, rozet=${rozet}`).toEqual([]);
          await expect(page.locator('#ez-top-search')).toBeInViewport({ ratio: 1 });
          await page.locator('#ez-top-search').click({ trial: true });
        }
      }
    }
    await expect(page.locator('#user-rol')).toHaveText(etiket);
  });
}

test('alt sekmeler hiçbir genişlikte sayfayı yana taşırmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  for (const sayfa of ['sistem', 'kullanicilar', 'vardiya']) {
    await page.goto(`${eczam.base}/#${sayfa}`);
    await expect(page.locator('#nav > a').first()).toBeVisible();
    const tasanlar = [];
    for (let genislik = 1240; genislik <= 1320; genislik += 1) {
      await page.setViewportSize({ width: genislik, height: 800 });
      const tasma = await page.evaluate(() => new Promise((bitti) => {
        const kare = globalThis.requestAnimationFrame;
        kare(() => kare(() => kare(() => bitti(document.documentElement.scrollWidth - window.innerWidth))));
      }));
      if (tasma > 0) tasanlar.push(genislik);
    }
    expect(tasanlar, sayfa).toEqual([]);
  }
});

test('kasiyer yetkisiz ve bilinmeyen adresler için ayrı bildirim alır', async ({ page, eczam }) => {
  await rolleGir(page, eczam, 'kasiyer');
  for (const [sayfa, mesaj] of [
    ['raporlar', 'Bu sayfaya yetkiniz yok'],
    ['kullanicilar', 'Bu sayfaya yetkiniz yok'],
    ['faturalar', 'Bu sayfaya yetkiniz yok'],
    ['deneme-olmayan-sayfa', 'Sayfa bulunamadı']
  ]) {
    await page.goto(eczam.base + '/#' + sayfa);
    await expect(page).toHaveURL(/#anasayfa$/);
    await expect(page.locator('.toast.warning').last()).toHaveText(mesaj);
  }
});

test('toast sayfa eylemlerinin altında görünür ve bildirim türleri farklı renk taşır', async ({ page, eczam }) => {
  await page.setViewportSize(boyutlar[0]);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await expect(page.locator('#user-name')).not.toHaveText('-');
  await page.evaluate(() => {
    UI.toast('Deneme bilgisi');
    UI.toast('Deneme uyarısı', 'warning');
    UI.toast('Deneme hatası', 'error');
  });

  const toastlar = page.locator('#toast-wrap .toast');
  await expect(toastlar).toHaveCount(3);
  const bilgi = await toastlar.first().boundingBox();
  for (const secici of ['#kullanici-btn', '#ez-yeni-satis-btn']) {
    const dugme = await page.locator(secici).boundingBox();
    expect(bilgi.y).toBeGreaterThanOrEqual(dugme.y + dugme.height);
  }
  const renkler = await toastlar.evaluateAll((ogeler) => ogeler.map((oge) => {
    const stil = getComputedStyle(oge);
    return [stil.color, stil.backgroundColor].join('/');
  }));
  expect(new Set(renkler).size).toBe(3);
});

test('asistan düğmesi alt gezinmeyle çakışmaz ve modal açılınca gizlenir', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 760, height: 720 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  // Yüzen "Hızlı satış" düğmesi kalktı; menünün altındadır. Asistan düğmesi alt gezinmenin yanında ya da üstünde durur.
  await expect(page.locator('#hs-fab')).toBeHidden();
  await expect(page.locator('#nav-hizli-satis')).toHaveCount(1);
  const dugmeler = [page.locator('#asistan-ac')];
  const altCubuk = page.locator('#alt-cubuk');
  await expect(altCubuk).toBeVisible();
  const cubuk = await altCubuk.boundingBox();
  for (const dugme of dugmeler) {
    await expect(dugme).toBeVisible();
    const kutu = await dugme.boundingBox();
    expect(kutu.y + kutu.height <= cubuk.y || kutu.x >= cubuk.x + cubuk.width).toBe(true);
  }
  await page.evaluate(() => {
    void UI.onay('Deneme işlemi');
  });
  await expect(page.getByRole('alertdialog', { name: 'Onay' })).toBeVisible();
  for (const dugme of dugmeler) await expect(dugme).toBeHidden();
  await page.getByRole('button', { name: 'Vazgeç', exact: true }).click();
  for (const dugme of dugmeler) await expect(dugme).toBeVisible();
});

test('stok listesindeki Kritik stok rozeti gece temasında WCAG AA kontrastını karşılar', async ({ page, eczam }) => {
  const id = Number(eczam.veritabani.prepare('INSERT INTO ilaclar (ad, kritik_stok) VALUES (?, 10)')
    .run('Deneme Urun 1').lastInsertRowid);
  eczam.veritabani.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 1)').run(id);
  await page.addInitScript(() => localStorage.setItem('eczanem-tema', 'dark'));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#ilaclar');
  await page.locator('#ilac-tbody').getByRole('row').filter({ hasText: 'Deneme Urun 1' })
    .getByText('Kritik stok', { exact: true }).waitFor();
  const sonuc = await new AxeBuilder({ page }).include('#ilac-tbody .badge.danger').withRules(['color-contrast']).analyze();
  expect(sonuc.violations).toEqual([]);
  expect(sonuc.passes.some((kural) => kural.id === 'color-contrast')).toBe(true);
});

test('fatura formunun sonuna kaydırınca alanlar yüzen düğmelerin üstünde kalır', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 760, height: 720 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('#fa-ekle > summary').click();
  await page.locator('#fa-elle').click();
  const form = page.locator('#fa-form');
  await expect(form.locator('[name=vade_tarihi]')).toBeVisible();
  await form.evaluate(() => {
    window.scrollTo(0, document.body.scrollHeight);
    const icerik = document.getElementById('content');
    icerik.scrollTop = icerik.scrollHeight;
  });
  const kaydet = await form.locator('button[type=submit]:not([data-onay])').boundingBox();
  for (const secici of ['#asistan-ac', '#alt-cubuk']) {
    const dugme = await page.locator(secici).boundingBox();
    expect(kaydet.y + kaydet.height).toBeLessThanOrEqual(dugme.y);
  }
});

test('giriş sayfasının oturum yoklaması tarayıcıda 204 döner', async ({ page, eczam }) => {
  const yoklama = page.waitForResponse((yanit) => new URL(yanit.url()).pathname === '/api/auth/me');
  await page.goto(eczam.base + '/login.html');
  expect((await yoklama).status()).toBe(204);
  await expect(page.locator('#kullanici_adi')).toBeVisible();
});
