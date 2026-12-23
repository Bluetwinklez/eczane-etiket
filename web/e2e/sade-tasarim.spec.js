/* global document, window, innerHeight, getComputedStyle -- page.evaluate icindeki kod tarayicida calisir */
// Sadeleştirilen ekranlar: asıl içerik kaydırmadan görünür, aynı işlem iki kez durmaz, taşınan her işleve
// en çok iki tıkla ulaşılır, menüler klavyeyle çalışır ve sabit düğmeler içeriğin üstünü örtmez.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce' });

function faturaEkle(eczam, adet = 12) {
  const bugun = new Date().toISOString().slice(0, 10);
  const durumlar = ['okundu', 'kontrol', 'onaylandi'];
  for (let i = 1; i <= adet; i++) {
    eczam.veritabani.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
      VALUES (1, 'elle', ?, 'Deneme Ecza Deposu', ?, ?, 'TRY', 100, 10, 110)`).run(durumlar[i % 3], `SDE2026${String(i).padStart(9, '0')}`, bugun);
  }
}

// Verilen öğelerden kaçı ekranın içinde bütün olarak duruyor (sabit alt çubukların üstünde kalarak)
const ekrandaTam = (page, secici) => page.evaluate((s) => {
  const alt = innerHeight - (parseFloat(getComputedStyle(document.querySelector('.kabuk'), '::after').height) || 0); // ayrılmış alt şeridin üstü
  return [...document.querySelectorAll(s)].filter((e) => { const k = e.getBoundingClientRect(); return k.height > 0 && k.top >= 0 && k.bottom <= alt + 1; }).length;
}, secici);

// Aynı adı taşıyan iki görünür düğme/bağlantı (liste satırları dışında) ekranda tekrar sayılır
const tekrarlar = (page, kapsam) => page.evaluate((s) => {
  const adlar = [...document.querySelectorAll(s)].filter((e) => e.checkVisibility({ checkVisibilityCSS: true }) && !e.closest('tbody'))
    .map((e) => (e.getAttribute('aria-label') || e.textContent).replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr')).filter(Boolean);
  return adlar.filter((ad, i) => adlar.indexOf(ad) !== i);
}, kapsam);

const DUGMELER = '.sayfa-eylemler :is(button, a), #content :is(button, a, summary)';

for (const [en, boy, enAz] of [[1366, 768, 3], [1280, 720, 3], [390, 844, 3]]) {
  test(`alış faturaları: liste ${en}x${boy} ekranda kaydırmadan görünür, işlem tekrarı ve yatay taşma yok`, async ({ page, eczam }) => {
    faturaEkle(eczam);
    await page.setViewportSize({ width: en, height: boy });
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/#faturalar');
    await expect(page.locator('#fa-liste-kart tbody tr[data-id]')).toHaveCount(12);
    expect(await ekrandaTam(page, '#fa-liste-kart tbody tr[data-id]')).toBeGreaterThanOrEqual(enAz);
    expect(await tekrarlar(page, DUGMELER)).toEqual([]);
    const tasma = await page.evaluate(() => [document.documentElement, document.querySelector('.fa-calisma-tablo')].map((e) => e.scrollWidth - e.clientWidth));
    expect(Math.max(...tasma)).toBeLessThanOrEqual(1);
  });
}

test('alış faturaları: 14 görünümün hepsine en çok iki tıkla ulaşılır, eski adresler aynı görünümü açar', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#faturalar');
  const gruplar = { faturalar: ['liste', 'onay', 'kuyruk', 'arsiv'], odemeler: ['odemeler', 'tedarikciler', 'ekstre'], urunler: ['kalemler', 'fiyat', 'depo'], iade: ['iadeler', 'eksik'], raporlar: ['raporlar', 'analizler'] };
  for (const [ana, altlar] of Object.entries(gruplar)) {
    for (const alt of altlar) {
      await page.locator(`[data-fa-ana="${ana}"]`).click();
      await page.locator(`[data-fa-sekme="${alt}"]`).click();
      await expect(page.locator(`[data-fa-sekme="${alt}"]`)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator(`[data-fa-ana="${ana}"]`)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#fa-govde')).not.toBeEmpty();
    }
  }
  await page.goto(eczam.base + '/#anasayfa');
  await page.goto(eczam.base + '/#faturalar?sekme=ekstre');
  await expect(page.locator('[data-fa-sekme="ekstre"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-fa-ana="odemeler"]')).toHaveAttribute('aria-selected', 'true');
  // Ok tuşu sekmeler arasında gezer
  await page.locator('[data-fa-ana="odemeler"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-fa-ana="urunler"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-fa-sekme="kalemler"]')).toHaveAttribute('aria-selected', 'true');
});

test('alış faturaları: "Fatura ekle" ve "Diğer işlemler" menüleri klavyeyle çalışır, süzgeç sayısı ve dönem doğru', async ({ page, eczam }) => {
  faturaEkle(eczam, 3);
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#faturalar');
  await expect(page.locator('#fa-liste-kart tbody tr[data-id]')).toHaveCount(3);

  await page.locator('#fa-ekle > summary').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#fa-ekle [data-fa-dosya="fa-foto"]')).toBeFocused();
  for (const secici of ['[data-fa-dosya="fa-foto"]', '#fa-kamera', '#fa-coklu', '[data-fa-dosya="fa-xml"]', '#fa-depodan', '#fa-elle', '#fa-otomatik-stok']) {
    await expect(page.locator(`#fa-ekle ${secici}`)).toBeInViewport({ ratio: 1 });
  }
  await expect(page.locator('#fa-otomatik-stok')).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.locator('#fa-ekle > summary')).toBeFocused();
  await expect(page.locator('#fa-elle')).toBeHidden();
  await page.keyboard.press('Tab'); // menü kapalıyken içindekilere girilmez
  expect(await page.evaluate(() => Boolean(document.activeElement.closest('#fa-ekle')))).toBe(false);

  await page.locator('#fa-diger > summary').click();
  await expect(page.locator('#fa-excel')).toBeVisible();
  await expect(page.locator('#fa-csv')).toBeVisible();
  await page.keyboard.press('Escape');

  await expect(page.locator('#fa-donem')).toHaveValue('bu_ay');
  await expect(page.locator('#fa-suzgec')).toBeHidden();
  await expect(page.locator('#fa-suzgec-sayi')).toBeHidden();
  await page.locator('#fa-suzgec-ac').press('Enter');
  await page.locator('#fa-tip').selectOption('alis');
  await expect(page.locator('#fa-suzgec-sayi')).toHaveText('1');
  await page.locator('#fa-suzgec-temizle').click();
  await expect(page.locator('#fa-tip')).toHaveValue('');
  await expect(page.locator('#fa-suzgec-sayi')).toBeHidden();
  await page.locator('#fa-donem').selectOption('tum');
  await expect(page.locator('#fa-bas')).toHaveValue('');
  await expect(page.locator('#fa-donem')).toHaveValue('tum');
  await page.locator('#fa-donem').selectOption('ozel');
  await expect(page.locator('#fa-bas')).toBeFocused();
});

for (const [en, boy] of [[1366, 768], [1280, 720], [1024, 768], [390, 844]]) {
  test(`satış ${en}x${boy}: sepet, toplam ve "Satışı Tamamla" kaydırmadan görünür, işlem tekrarı yok`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: en, height: boy });
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/#satis');
    await page.locator('#pos-arama').fill('Parol 500');
    await page.locator('#arama-tbody tr[data-id]').first().click();
    await expect(page.locator('#sepet-liste tr.cart-item')).toHaveCount(1);
    for (const secici of ['#sepet-liste tr.cart-item', '#sepet-toplam', '#pos-tamamla']) {
      await expect(page.locator(secici), secici).toBeInViewport({ ratio: 1 });
    }
    expect(await tekrarlar(page, DUGMELER)).toEqual([]);
    await expect(page.locator('#ez-yeni-satis-btn')).toBeHidden();
    await expect(page.locator('a[href="#recete-oku"]:visible')).toHaveCount(1);
    if (en === 390) await expect(page.locator('.f-cubuk')).toBeHidden();
    // Onay kutusu ile yazısı aynı satırda, kutunun içinde durur
    const kutu = await page.locator('.satis-recete-onay').boundingBox();
    const isaret = await page.locator('#pos-recete').boundingBox();
    expect(Math.abs((isaret.y + isaret.height / 2) - (kutu.y + kutu.height / 2))).toBeLessThanOrEqual(2);
  });
}

test('satış: çubuktan kalkan düğmelerin tuşları çalışır, çubukta kalanlar tıklanır', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  await page.locator('#pos-arama').fill('Parol 500');
  await page.locator('#arama-tbody tr[data-id]').first().click();
  await expect(page.locator('#sepet-liste tr.cart-item')).toHaveCount(1);
  for (const [tus, deger] of [['F12', 'kredi_karti'], ['F11', 'veresiye'], ['Alt+1', 'nakit']]) {
    await page.keyboard.press(tus);
    await expect(page.locator('#pos-odeme')).toHaveValue(deger);
  }
  await page.keyboard.press('F5');
  await expect(page.locator('#pos-arama')).toBeFocused();
  await page.locator('#pos-tamamla').focus();
  await page.locator('[data-ftus="F2"]').click();
  await expect(page.locator('#pos-arama')).toBeFocused();
  await page.keyboard.press('F8');
  await expect(page.locator('#sepet-liste tr.cart-item')).toHaveCount(0);
  await expect(page.locator('#pos-bekleyen-sayi')).toHaveText('1');
});

// Alttaki sabit düğmelerin (asistan, hızlı satış, alt gezinme) altında kalan ve şeridin dışına taşan kontrol var mı
const ortulenler = (page) => page.evaluate(() => {
  const gorunur = (e) => e.checkVisibility({ checkVisibilityCSS: true });
  const serit = document.querySelector('.kabuk');
  const alt = innerHeight - (parseFloat(getComputedStyle(serit, '::after').height) || 0);
  const sabit = ['#hs-fab', '#asistan-ac', '#alt-cubuk'].map((s) => document.querySelector(s)).filter((e) => e && gorunur(e));
  const sorun = sabit.filter((e) => e.getBoundingClientRect().top < alt).map((e) => `#${e.id} ayrılmış şeridin dışında`);
  sabit.forEach((a, i) => sabit.slice(i + 1).forEach((b) => {
    const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
    if (x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom) sorun.push(`#${a.id} ile #${b.id} çakışıyor`);
  }));
  window.scrollTo(0, document.documentElement.scrollHeight);
  for (const e of document.querySelectorAll('#content :is(button, a, input, select, textarea, summary)')) {
    const k = e.getBoundingClientRect();
    if (gorunur(e) && k.height && k.bottom > alt + 1) sorun.push(`sayfa sonunda örtülü: ${e.id || e.textContent.trim().slice(0, 30)}`);
  }
  return sorun;
});

for (const [en, boy] of [[1366, 768], [1280, 720], [790, 720], [390, 844], [360, 740]]) {
  test(`sabit düğmeler ${en}x${boy}: içeriğin ve birbirinin üstüne binmez`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: en, height: boy });
    await girisYap(page.request, eczam);
    for (const ekran of ['anasayfa', 'ilaclar', 'faturalar', 'musteriler', 'sistem', 'raporlar']) {
      await page.goto(`${eczam.base}/#${ekran}`);
      await expect(page.locator('#asistan-ac')).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(await ortulenler(page), ekran).toEqual([]);
    }
  });
}

test('hızlı satış: masaüstünde şeritten ve F9 ile, telefonda "Tüm menü" içinden açılır; satış ekranında gizlidir', async ({ page, eczam }) => {
  const pencere = page.getByRole('dialog', { name: 'Hızlı satış' });
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#ilaclar');
  await page.locator('#hs-fab').click();
  await expect(pencere).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pencere).toHaveCount(0);
  await page.keyboard.press('F9');
  await expect(pencere).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto(eczam.base + '/#satis');
  await expect(page.locator('#hs-fab')).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#ilaclar');
  await expect(page.locator('#hs-fab')).toBeHidden();
  await page.locator('#alt-menu-btn').click();
  await page.locator('#nav-hizli-satis').click();
  await expect(pencere).toBeVisible();
});

test('sistem durumu: tek bölüm görünür, bölüm adresi ve arama çalışır, dokuz bölüm iki temada kontrastı geçer', async ({ page, eczam }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sistem');
  const bolumler = page.locator('#ayar-gruplari > section:visible');
  await expect(bolumler).toHaveCount(1);
  await expect(page.locator('#sistem-ozet')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.ayar-rehber:visible')).toHaveCount(1);
  expect(await tekrarlar(page, DUGMELER)).toEqual([]);
  await page.waitForLoadState('networkidle');
  for (const link of await page.locator('#ayar-atlama a').all()) {
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'true');
    await expect(bolumler).toHaveCount(1);
    await expect(page.locator(await link.getAttribute('href'))).toBeVisible();
    for (const tema of ['light', 'dark']) {
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), tema);
      const { violations } = await new AxeBuilder({ page }).include('.ayar-duzen').withRules(['color-contrast']).analyze();
      expect(violations.flatMap((v) => v.nodes.map((n) => n.html)), `${await link.textContent()} ${tema}`).toEqual([]);
    }
  }
  await page.goto(eczam.base + '/#anasayfa');
  await page.goto(eczam.base + '/#sistem?bolum=yedek');
  await expect(page.locator('#ayar-grup-yedek')).toBeVisible();
  await expect(bolumler).toHaveCount(1);
  // Arama bölüm sınırı tanımaz
  await page.locator('#ayar-arama').fill('fatura');
  await expect(page.locator('#fatura-klasoru')).toBeVisible();
  await expect(page.locator('#fatura-yz-izin-kart')).toBeVisible();
  await page.locator('#ayar-arama').press('Escape');
  await expect(bolumler).toHaveCount(1);
});
