/* global document, window, innerHeight, innerWidth, getComputedStyle -- page.evaluate icindeki kod tarayicida calisir */
// Sadeleştirilen ekranlar: asıl içerik kaydırmadan görünür, aynı işlem iki kez durmaz, taşınan her işleve
// en çok iki tıkla ulaşılır, menüler klavyeyle çalışır ve sabit düğmeler içeriğin üstünü örtmez.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap, menudenSec, faturaGorunumu } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce' });

function faturaEkle(eczam, adet = 12) {
  const bugun = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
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
      await faturaGorunumu(page, alt);
      await expect(page.locator(`[data-fa-sekme="${alt}"]`)).toHaveAttribute('aria-current', 'true');
      await expect(page.locator(`[data-fa-ana="${ana}"]`)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#fa-govde')).not.toBeEmpty();
    }
  }
  await page.goto('about:blank');
  await page.goto(eczam.base + '/#faturalar?sekme=ekstre');
  await expect(page.locator('[data-fa-sekme="ekstre"]')).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('[data-fa-ana="odemeler"]')).toHaveAttribute('aria-selected', 'true');
  // Ok tuşu sekmeler arasında gezer
  await page.locator('[data-fa-ana="odemeler"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-fa-ana="urunler"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-fa-sekme="kalemler"]')).toHaveAttribute('aria-current', 'true');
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
      // 390 pikselde sepet tablosu kendi içinde yana kayar; satırın yüksekliği bütünüyle görünür
      if (en === 390 && secici.endsWith('.cart-item')) expect(await ekrandaTam(page, secici)).toBe(1);
      else await expect(page.locator(secici), secici).toBeInViewport({ ratio: 1 });
    }
    expect(await tekrarlar(page, DUGMELER)).toEqual([]);
    await expect(page.locator('#ez-yeni-satis-btn')).toBeHidden();
    await expect(page.locator('a[href="#recete-oku"]:visible')).toHaveCount(1);
    if (en === 390) await expect(page.locator('.f-cubuk')).toBeHidden();
    // Ürün eklenince arama sonuçları kapanır; müşteri alanı kaydırmadan görünür, yeni aramada liste geri gelir
    await expect(page.locator('.satis-arama-sar')).toBeHidden();
    if (en === 1366) await expect(page.locator('#pos-musteri-ara')).toBeInViewport({ ratio: 1 });
    await page.locator('#pos-arama').fill('Aspirin');
    await expect(page.locator('#arama-tbody tr[data-id]').first()).toBeVisible();
    await page.locator('#arama-tbody tr[data-id]').first().click();
    await expect(page.locator('#sepet-liste tr.cart-item')).toHaveCount(2);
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
  await page.getByRole('alertdialog').getByRole('button', { name: 'Tamam' }).click();
  await expect(page.locator('#sepet-liste tr.cart-item')).toHaveCount(0);
  await expect(page.locator('#pos-bekleyen-sayi')).toHaveText('1');
});

// Alttaki sabit düğmelerin (asistan, hızlı satış, alt gezinme) altında kalan ve şeridin dışına taşan kontrol var mı
const ortulenler = (page) => page.evaluate(() => {
  const gorunur = (e) => e.checkVisibility({ checkVisibilityCSS: true });
  const serit = document.querySelector('.kabuk');
  const alt = innerHeight - (parseFloat(getComputedStyle(serit, '::after').height) || 0);
  const sabit = ['#hs-fab', '#asistan-ac', '#alt-cubuk'].map((s) => document.querySelector(s)).filter((e) => e && gorunur(e));
  const ustCubukta = (e) => innerWidth >= 768 && Boolean(e.closest('.ust-nav'));
  const sorun = sabit.filter((e) => e.getBoundingClientRect().top < alt && !ustCubukta(e)).map((e) => `#${e.id} ayrılmış şeridin dışında`);
  sabit.forEach((a, i) => sabit.slice(i + 1).forEach((b) => {
    const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
    if (x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom) sorun.push(`#${a.id} ile #${b.id} çakışıyor`);
  }));
  window.scrollTo(0, document.documentElement.scrollHeight);
  for (const e of document.querySelectorAll('#content :is(button, a, input, select, textarea, summary)')) {
    const k = e.getBoundingClientRect();
    if (gorunur(e) && k.height && (k.bottom > alt + 1 || k.right <= 0)) sorun.push(`sayfa sonunda örtülü: ${e.id || e.textContent.trim().slice(0, 30)}`);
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

test('hızlı satış: masaüstünde menüden ve F9 ile, telefonda "Tüm menü" içinden açılır; satış ekranında gizlidir', async ({ page, eczam }) => {
  const pencere = page.getByRole('dialog', { name: 'Hızlı satış' });
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#ilaclar');
  await page.locator('#nav-hizli-satis').click();
  await expect(pencere).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pencere).toHaveCount(0);
  await page.keyboard.press('F9');
  await expect(pencere).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto(eczam.base + '/#satis');
  await expect(page.locator('#nav-hizli-satis')).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#ilaclar');
  await expect(page.locator('#hs-fab')).toBeHidden();
  await page.locator('#alt-menu-btn').click();
  await page.locator('#tam-menu-hizli-satis').click();
  await expect(pencere).toBeVisible();
  // Kapatıp hemen yeniden açınca tek pencere kalır
  expect(await page.evaluate(() => { window.EczamHizliSatis.kapat(); window.EczamHizliSatis.ac(); return document.querySelectorAll('.hs-perde').length; })).toBe(1);
});

test('sistem durumu: tek bölüm görünür, bölüm adresi ve arama çalışır, her bölüm iki ekrana sığar ve iki temada kontrastı geçer', async ({ page, eczam }) => {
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
    expect(await page.evaluate(() => document.documentElement.scrollHeight), await link.textContent()).toBeLessThanOrEqual(2 * 768);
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
  // Her kart adıyla bulunur
  for (const baslik of await page.locator('#ayar-gruplari .card:not([hidden]) > h3').evaluateAll((l) => l.map((h) => h.firstChild.textContent.trim()))) {
    await page.locator('#ayar-arama').fill(baslik);
    await expect(page.locator('#ayar-gruplari .card:visible h3', { hasText: baslik }).first()).toBeVisible();
  }
  await page.locator('#ayar-arama').press('Escape');
  await expect(bolumler).toHaveCount(1);
});

test('fatura yan paneli: kapalı gelir; satırla açılır; Esc, Kapat ve geri düğmesi kapatır, odak satıra döner', async ({ page, eczam }) => {
  faturaEkle(eczam, 3);
  // Toplu onaya yalnız satırı olan fatura seçilebilir
  eczam.veritabani.exec("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim_fiyat, tutar) SELECT id, 1, 'Deneme ürün', 1, 100, 100 FROM faturalar");
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#faturalar');
  const panel = page.locator('#fa-secili-detay');
  const satir = page.locator('#fa-liste-kart .fa-fatura-sec').first();
  await expect(satir).toBeVisible();
  await expect(panel).toBeHidden();
  for (const kapat of [() => page.keyboard.press('Escape'), () => page.locator('#fa-panel-kapat').click(), () => page.goBack()]) {
    await satir.press('Space'); // Enter faturayı doğrudan açar
    for (const s of ['#fa-onizleme-ac', '.fa-genel-toplam', '.fa-calisma-baslik']) await expect(panel.locator(s)).toBeInViewport({ ratio: 1 });
    expect(await panel.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
    await kapat();
    await expect(panel).toBeHidden();
    await expect(satir).toBeFocused();
    await expect(page).toHaveURL(/#faturalar$/);
  }
  // Toplu seçim yalnız "Seç" açıkken görünür
  await expect(page.locator('[data-toplu]').first()).toBeHidden();
  await page.locator('#fa-sec').click();
  await expect(page.locator('[data-toplu]').first()).toBeVisible();
  await expect(page.locator('#fa-secim-onayla')).toBeVisible();
  await page.locator('#fa-sec').click();
  await expect(page.locator('#fa-secim-onayla')).toBeHidden();
});

test('üst sekmeler: 8 kategori, sol menü yok, her sayfaya üstten gidilir', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await expect(page.locator('#nav-kategoriler > a')).toHaveCount(8);
  await expect(page.locator('#nav')).toBeHidden();
  await expect(page.locator('#ez-yeni-satis-btn')).toBeVisible();
  expect((await page.locator('header.ust-nav').boundingBox()).height).toBeLessThanOrEqual(96);
  for (const sayfa of ['raporlar', 'sistem', 'ilaclar']) {
    await menudenSec(page, sayfa);
    await expect(page.locator(`#nav a[data-key="${sayfa}"]`)).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#ez-yeni-satis-btn')).toBeHidden();
  }
  expect((await page.locator('header.ust-nav').boundingBox()).height).toBeLessThanOrEqual(96);
});

test('ana sayfa: satış, stok, miat, bekleyen fatura ve ödemeler ilk ekrandadır; banko tahtası ayrı adreste açılır', async ({ page, eczam }) => {
  faturaEkle(eczam, 3);
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await expect(page.locator('.ozet-uyarilar > section')).toHaveCount(3);
  await expect(page.locator('.operasyon-kpi h3').first()).toHaveCSS('font-size', '13px');
  await expect(page.locator('.operasyon-kpi > strong').first()).toHaveCSS('font-size', '20px');
  for (const bolum of await page.locator('.operasyon-kpiler, .ozet-uyarilar > section').all()) await expect(bolum).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.sayfa-ust, #content').locator('a[href="#satis"]:visible')).toHaveCount(1);
  await expect(page.locator('.v15-board')).toBeHidden();

  await page.locator('#sayfa-diger summary').click();
  await page.locator('#sayfa-diger').getByRole('link', { name: 'Banko tahtası' }).click();
  await expect(page).toHaveURL(/#anasayfa\?pano=banko$/);
  await expect(page.locator('.v15-board')).toBeVisible();
  await expect(page.locator('.pano-ozet')).toBeHidden();
  // Tahtadaki yarım arama geçişte kaybolmaz; geri tuşu tahtaya döner
  await page.locator('#v16-board-ara').fill('Deneme');
  await page.locator('.v15-ribbon').getByRole('link', { name: /Günün özeti/ }).click();
  await expect(page.locator('.pano-ozet')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.v15-board')).toBeVisible();
  await expect(page.locator('#v16-board-ara')).toHaveValue('Deneme');
});

test('ana sayfa: uyarı ve günün rakamları kaydırmadan görünür, iki temada kontrastı geçer', async ({ page, eczam }) => {
  faturaEkle(eczam, 3);
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  for (const secici of ['.operasyon-kpiler', '.ozet-uyarilar > section >> nth=0']) await expect(page.locator(secici)).toBeInViewport({ ratio: 1 });
  await page.waitForLoadState('networkidle');
  for (const rota of ['anasayfa', 'faturalar', 'satis']) {
    await page.goto(`${eczam.base}/#${rota}`);
    await page.waitForLoadState('networkidle');
    if (rota === 'faturalar') await page.locator('#fa-liste-kart .fa-fatura-sec').first().click();
    for (const tema of ['light', 'dark']) {
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), tema);
      const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
      expect(violations.flatMap((v) => v.nodes.map((n) => n.html)), `${rota} ${tema}`).toEqual([]);
    }
  }
});

test('telefon bağlama isteği kasada pencere açmaz: köşede bildirilir, zilde kalır, oradan onaylanır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  const barkod = page.locator('#pos-arama');
  await expect(barkod).toBeFocused();
  const sayi = page.locator('#zil-sayi');
  await page.waitForLoadState('networkidle');
  const once = Number(await sayi.textContent());
  const id = Number(eczam.veritabani.prepare("INSERT INTO mobil_cihazlar (ad, anahtar_ozet, kod, ip) VALUES ('Deneme Telefonu', 'sentetik-ozet', '123456', '10.0.0.9')").run().lastInsertRowid);
  const bildirim = page.locator('.eslesme-bildirim');
  await expect(bildirim).toContainText('Deneme Telefonu', { timeout: 10000 });
  await expect(page.locator('.modal-backdrop')).toHaveCount(0);
  await expect(barkod).toBeFocused();
  await expect(sayi).toHaveText(String(once + 1));
  const [b, o] = [await bildirim.boundingBox(), await page.locator('.odeme-panel').boundingBox()];
  expect(b.y + b.height).toBeLessThanOrEqual(o.y);
  await expect(bildirim).toHaveCount(0, { timeout: 15000 });
  await page.locator('#zil-btn').click();
  await page.locator('#zil-panel').getByRole('button', { name: /Telefon bağlanmak istiyor/ }).click();
  const pencere = page.getByRole('dialog');
  await expect(pencere).toContainText('123 456');
  await pencere.getByRole('button', { name: 'İzin ver' }).click();
  await expect.poll(() => eczam.veritabani.prepare('SELECT durum FROM mobil_cihazlar WHERE id = ?').get(id).durum).toBe('onaylandi');
  await expect(sayi).toHaveText(String(once), { timeout: 10000 });
});

test('fatura okuma ayarı: kutu işaretlemeden yapay zekâ okur; seçim değişince kayıtlı kalır', async ({ page, eczam }) => {
  const onceki = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-' + 'x'.repeat(24);
  try {
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/#sistem?bolum=yapay-zeka');
    const kart = page.locator('#fatura-yz-izin-kart');
    const secim = page.locator('#fatura-okuyan');
    await expect(secim).toHaveValue('yapay_zeka');
    await expect(kart).toContainText('Faturaları yapay zekâ okuyor');
    await expect(kart.locator('input[type=checkbox]')).toHaveCount(0);
    if (process.env.EKRAN) await kart.screenshot({ path: process.env.EKRAN });
    const izin = async () => (await (await page.request.get(eczam.base + '/api/faturalar/yz-izni')).json()).kalici_izin;
    await secim.selectOption('bilgisayar');
    await page.locator('#fatura-okuyan-kaydet').click();
    await expect(kart).toContainText('Faturaları bilgisayar okuyor');
    expect((await izin()).acik).toBe(false);
    await page.reload();
    await expect(secim).toHaveValue('bilgisayar');
    // Eski "Kapalı" kaydı da yapay zekâ seçilince açılır
    expect((await page.request.put(eczam.base + '/api/faturalar/ogrenme', { data: { kip: 'kapali' } })).status()).toBe(200);
    await page.reload();
    await secim.selectOption('yapay_zeka');
    await page.locator('#fatura-okuyan-kaydet').click();
    await expect(kart).toContainText('Faturaları yapay zekâ okuyor');
    expect(await izin()).toMatchObject({ acik: true, dogrudan: true });
    expect((await (await page.request.get(eczam.base + '/api/faturalar/ogrenme')).json()).kip).toBe('emin_degilse');
  } finally {
    if (onceki === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = onceki;
  }
});
