/* global location -- page.evaluate tarayıcıda çalışır */
// Onay bekleyen faturalar dönemden bağımsız görünür; yan menü sayısı, çip ve liste aynıdır. Etkin süzgeç yazılır, arama taşınmaz.
const { test, expect, girisYap } = require('./yardimcilar');

const ekle = (eczam, no, durum, gunOnce) => eczam.veritabani.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, kdv_haric, kdv, toplam)
  VALUES (1, 'elle', ?, 'Deneme Deposu', ?, date('now', '+3 hours', ?), 100, 10, 110)`).run(durum, no, `-${gunOnce} days`);

test('yan menü sayısı, "Onay bekleyen" ve açılan liste aynı faturalardır; eski bekleyen de görünür', async ({ page, eczam }) => {
  ekle(eczam, 'ESKI-BEKLEYEN', 'kontrol', 120);
  ekle(eczam, 'ESKI-ONAYLI', 'onaylandi', 120);
  ekle(eczam, 'YENI-BEKLEYEN', 'okundu', 0);
  ekle(eczam, 'YENI-ONAYLI', 'onaylandi', 0);
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#anasayfa');
  const katRozet = page.locator('[data-kategori-sayac="fatura"]');
  await expect(katRozet).toHaveText('2');
  await page.locator('#nav-kategoriler a[data-kategori="fatura"]').click();
  const rozet = page.locator('[data-sekme-sayac="faturalar"]');
  const liste = page.locator('#fa-liste-kart tbody tr');
  await expect(page.locator('#fa-donem')).toHaveValue('bu_ay');
  await expect(liste).toHaveCount(3);
  await expect(liste.filter({ hasText: 'ESKI-BEKLEYEN' })).toHaveCount(1);
  await expect(liste.filter({ hasText: 'ESKI-ONAYLI' })).toHaveCount(0);
  await expect(page.locator('[data-fa-durum="onay_bekleyen"] span')).toHaveText('2');
  await expect(rozet).toHaveText('2');
  await rozet.click();
  await expect(liste).toHaveCount(2);
  await expect(liste.filter({ hasText: 'ONAYLI' })).toHaveCount(0);
  await expect(page.locator('#fa-suzgec-etkin')).toContainText('Onay bekleyen');
  await page.locator('#fa-suzgec-etkin button').click();
  await expect(page.locator('#fa-donem')).toHaveValue('bu_ay');
  await expect(liste).toHaveCount(3);
  await expect(page.locator('#fa-suzgec-etkin')).toHaveCount(0);
});

test('etkin arama listenin üstünde yazar, temizlenir ve başka sayfaya geçince unutulur', async ({ page, eczam }) => {
  ekle(eczam, 'ARANAN-1', 'onaylandi', 0);
  ekle(eczam, 'OTEKI-2', 'onaylandi', 0);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#faturalar');
  const liste = page.locator('#fa-liste-kart tbody tr');
  await expect(liste).toHaveCount(2);
  await page.locator('#fa-q').fill('ARANAN');
  await expect(liste).toHaveCount(1);
  await expect(page.locator('#fa-suzgec-etkin')).toContainText('ARANAN');
  await page.getByRole('button', { name: 'Temizle', exact: true }).click();
  await expect(liste).toHaveCount(2);
  await expect(page.locator('#fa-q')).toHaveValue('');
  await page.locator('#fa-q').fill('ARANAN');
  await expect(liste).toHaveCount(1);
  await page.evaluate(() => { location.hash = 'destek'; });
  await expect(page.locator('#fa-liste-kart')).toHaveCount(0);
  await page.evaluate(() => { location.hash = 'faturalar'; });
  await expect(page.locator('#fa-q')).toHaveValue('');
  await expect(liste).toHaveCount(2);
});

test('ilk açılışta "Oturumunuz kapandı" yazmaz; açık oturum bitince yazar', async ({ page, eczam }) => {
  await page.goto(eczam.base + '/');
  await expect(page).toHaveURL(/login\.html$/);
  await expect(page.locator('#error')).toBeHidden();
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await expect(page.locator('.ust-nav a[aria-current="page"]')).toHaveAttribute('href', '#anasayfa');
  await page.context().clearCookies();
  // Açık sayfa oturumun bittiğini kendisi görüp girişe geçerse yenileme yarıda kalır; sonuç aşağıda yine denetlenir
  await page.reload().catch(() => {});
  await expect(page.locator('#error')).toContainText('Oturumunuz kapandı');
});

test('pencerelerde sayfa seçme kutusu yoktur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#giderler');
  await page.locator('#yeni-gider-btn').click();
  await expect(page.locator('.modal form')).toBeVisible();
  await expect(page.locator('.modal [data-sayfa-gecisi]')).toHaveCount(0);
});
