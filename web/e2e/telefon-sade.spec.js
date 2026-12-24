// Telefon ekranlarının sadeliği: asıl içerik kaydırmadan görünür, tek ana düğme başparmağın altında, aynı işlem iki kez yok,
// eski işlevlerin hepsi en çok iki dokunuşla açılır (iPhone 13).
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const SUBE = "(SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin')";
// Ekran: [adres, asıl içerik]
const EKRANLAR = [
  ['ozet', '.vitrin'], ['hizli-satis', '#ua-ara'], ['urunler', '#u-liste'], ['faturalar', '#fl-liste'], ['bildirim', '.bildirim-kart, .bos'],
  ['satis', '#grafik'], ['musteriler', '#m-liste'], ['siparisler', '#sp-liste'], ['mal-kabul', '#ua-ara'], ['gorevler', 'main .kart'],
  ['kasa', 'main .kart'], ['muhasebe', 'main .kart'], ['iade', '#ia-liste'], ['hatirlatma', 'main .kart, main .bos-kart'],
  ['gun-sonu', 'main .kart'], ['oneri', 'main .kart'], ['depo-cari', 'main .satir, main .alt-yazi'], ['profil', 'main .kart']
];
const ac = async (page, eczam, yol) => {
  await page.goto(eczam.base + '/mobil/#/' + yol);
  await expect(page.locator('#uygulama .yukleniyor')).toHaveCount(0);
};

test.beforeEach(async ({ page, eczam }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
});

for (const [width, height] of [[390, 844], [375, 667]]) {
  test(`her ekranda asıl içerik kaydırmadan görünür, taşma ve menü altında kalan düğme yok (${width}×${height})`, async ({ page, eczam }) => {
    test.setTimeout(150000);
    await page.setViewportSize({ width, height });
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    for (const [yol, ana] of EKRANLAR) {
      await ac(page, eczam, yol);
      await expect(page.locator(ana).first(), yol).toBeVisible();
      const o = await page.evaluate(([sec, genislik]) => {
        const { document, innerHeight } = globalThis;
        const kok = document.documentElement;
        const gorunur = (x) => x.checkVisibility();
        const dugmeler = [...document.querySelectorAll('#uygulama main a[href], #uygulama main button')].filter(gorunur);
        const metin = (x) => (x.getAttribute('aria-label') || x.textContent).replace(/\s+/g, ' ').trim();
        const hedefler = dugmeler.filter((x) => x.matches('a')).map((x) => x.getAttribute('href'));
        const menu = document.querySelector('#alt-gezinme').getBoundingClientRect();
        const eylem = document.querySelector('.alt-eylem')?.getBoundingClientRect();
        return {
          ust: document.querySelector(sec).getBoundingClientRect().top / innerHeight,
          tasma: kok.scrollWidth - genislik,
          anaDugme: dugmeler.filter((x) => x.matches('.hap.siyah')).map(metin),
          altta: eylem ? menu.top - eylem.bottom : 0,
          yer: eylem ? eylem.bottom / innerHeight : 1,
          tekrar: hedefler.filter((h, i) => hedefler.indexOf(h) !== i),
          kucuk: dugmeler.filter((x) => !x.closest('.grafik')).filter((x) => x.getBoundingClientRect().height < 43.5).map(metin)
        };
      }, [ana, width]);
      expect(o.ust, `${yol}: asıl içerik`).toBeLessThanOrEqual(height > 700 ? 0.36 : 0.46);
      expect(o.tasma, `${yol}: taşma`).toBeLessThanOrEqual(1);
      expect(o.anaDugme.length, `${yol}: ana düğme ${o.anaDugme}`).toBeLessThanOrEqual(1);
      expect(o.altta, `${yol}: ana düğme menünün altında`).toBeGreaterThanOrEqual(0);
      expect(o.yer, `${yol}: ana düğme altta`).toBeGreaterThan(0.75);
      expect(o.tekrar, `${yol}: aynı yere giden iki düğme`).toEqual([]);
      expect(o.kucuk, `${yol}: 44 px altı`).toEqual([]);
      // En alta inince son düğme menünün altında kalmaz
      await page.evaluate(() => globalThis.scrollTo(0, globalThis.document.documentElement.scrollHeight));
      const alt = await page.evaluate(() => {
        const { document } = globalThis;
        const menu = document.querySelector('#alt-gezinme').getBoundingClientRect();
        return Math.max(0, ...[...document.querySelectorAll('#uygulama main button, #uygulama main a[href], #uygulama main input')]
          .filter((x) => x.checkVisibility()).map((x) => x.getBoundingClientRect().bottom)) - menu.top;
      });
      expect(alt, `${yol}: son düğme`).toBeLessThanOrEqual(0);
    }
    expect(hatalar).toEqual([]);
  });
}

test('özet: eski işlemlerin hepsi en çok iki dokunuşta açılır', async ({ page, eczam }) => {
  await ac(page, eczam, 'ozet');
  await page.getByRole('link', { name: 'Yeni satış' }).click();
  await expect(page.getByRole('heading', { name: 'Hızlı Satış' })).toBeVisible();
  await ac(page, eczam, 'ozet');
  await page.getByRole('link', { name: 'Satış ayrıntıları' }).click();
  await expect(page.locator('#grafik')).toBeVisible();
  for (const metin of ['Reçeteli ilaçlar', 'Reçetesiz ürünler', 'Popüler ürünler']) await expect(page.locator('main')).toContainText(metin);
  for (const k of ['musteriler', 'kasa', 'gorevler', 'raf-sayim', 'iade', 'muhasebe', 'mal-kabul', 'fatura-tara', 'depo-cari', 'hatirlatma', 'gun-sonu', 'siparisler', 'oneri']) {
    await ac(page, eczam, 'ozet');
    const bag = page.locator(`a.islem[href="#/${k}"]`);
    if (!await bag.isVisible()) await page.getByRole('button', { name: 'Tümü' }).click();
    await bag.click();
    await expect(page, k).toHaveURL(new RegExp(`#/${k}$`));
  }
  await ac(page, eczam, 'ozet');
  for (const [k, baslik] of [['hafta', 'Bu haftanın satışı'], ['ay', 'Bu ayın satışı'], ['gun', 'Bugünün satışı']]) {
    await page.locator(`[data-donem="${k}"]`).click();
    await expect(page.locator('.vitrin h2')).toHaveText(baslik);
  }
});

test('özet: kasiyerde yetkisiz işlem yok, az işlem varken "Tümü" düğmesi çıkmaz', async ({ page, eczam }) => {
  eczam.veritabani.prepare("UPDATE kullanicilar SET rol = 'kasiyer' WHERE kullanici_adi = 'admin'").run();
  await ac(page, eczam, 'ozet');
  await expect(page.locator('a.islem')).toHaveCount(6);
  await expect(page.locator('a.islem[href="#/fatura-tara"]')).toHaveCount(0);
  await expect(page.locator('#o-tumu')).toHaveCount(0);
  await expect(page.locator('a[href="#/bildirim"]')).toHaveCount(1);
});

test('satış: toplam ve ana düğme sepet dolunca da görünür; müşteri, indirim ve boşaltma tek yerde', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  for (let i = 1; i <= 6; i++) {
    const { lastInsertRowid: id } = db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati, alis_fiyati) VALUES (?, ?, 100, 50)").run(`Sade Deneme ${i}`, `97700000000${i}0`);
    db.prepare(`INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ${SUBE}, 9)`).run(id);
  }
  await ac(page, eczam, 'hizli-satis');
  // Kısa sepette de düğme menünün hemen üstünde; "eklendi" bildirimi toplamı örtmez
  await page.setViewportSize({ width: 360, height: 640 });
  await page.locator('#ua-ara').fill('Sade Deneme 1');
  await page.locator('#ua-sonuc button[data-id]').first().click();
  await expect(page.locator('#hs-tamamla')).toBeVisible();
  await expect(page.locator('.toast')).toBeVisible();
  const o = await page.evaluate(() => {
    const kutu = (s) => globalThis.document.querySelector(s).getBoundingClientRect();
    return { bosluk: kutu('#alt-gezinme').top - kutu('.hs-ode').bottom, ortu: kutu('.toast').bottom - kutu('.hs-ode').top };
  });
  expect(Math.abs(o.bosluk)).toBeLessThanOrEqual(1);
  expect(o.ortu).toBeLessThanOrEqual(0);
  await page.locator('#hs-sepet [data-eksi]').click();
  for (let i = 1; i <= 6; i++) {
    await page.locator('#ua-ara').fill(`Sade Deneme ${i}`);
    await page.locator('#ua-sonuc button[data-id]').first().click();
  }
  await expect(page.locator('#hs-sepet .satir')).toHaveCount(6);
  await page.evaluate(() => globalThis.scrollTo(0, 0));
  await expect(page.locator('#hs-tamamla')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('#hs-alt .tutar')).toHaveText('600,00 TL');
  await expect(page.locator('#hs-indirim')).toBeHidden();
  await page.locator('#hs-ek summary').click();
  for (const s of ['#hs-musteri', '#hs-indirim', '#hs-temizle']) await expect(page.locator(s)).toBeVisible();
  await page.locator('#hs-indirim').fill('5');
  await page.locator('[data-odeme="kredi_karti"]').click();
  await expect(page.locator('#hs-indirim')).toHaveValue('5');
  await expect(page.locator('#hs-indirim')).toBeVisible();
  // Veresiye seçilince müşteri kendiliğinden görünür
  await page.locator('#hs-indirim').fill('');
  await page.locator('#hs-ek summary').click();
  await expect(page.locator('#hs-musteri')).toBeHidden();
  await page.locator('[data-odeme="veresiye"]').click();
  await expect(page.locator('#hs-musteri')).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await page.locator('#hs-temizle').click();
  await expect(page.locator('#hs-sepet')).toContainText('Sepet boş');
});

test('ürün kartı: fiyat ve sepete ekle hep altta, kapatma tek; istek defteri ve fotoğraf yerinde', async ({ page, eczam }) => {
  await ac(page, eczam, 'urunler');
  await page.locator('#u-liste [data-id]').first().click();
  const kart = page.locator('.sayfa');
  await expect(kart.locator('#u-sepet')).toBeInViewport({ ratio: 1 });
  await expect(kart.getByRole('button', { name: 'Kapat' })).toHaveCount(1);
  await expect(kart.locator('#u-istek')).toBeVisible();
  await expect(kart.locator('#u-foto')).toBeAttached();
  await kart.locator('#u-arti').click();
  await expect(kart.locator('#u-adet')).toHaveText('2');
  await kart.getByRole('button', { name: 'Kapat' }).click();
  await expect(kart).toHaveCount(0);
});

test('profil: ayarlar ve hesap işlemleri yerinde; uygulamanın içinde Safari sertifikası gösterilmez', async ({ page, eczam }) => {
  await page.route('**/api/mobil/sertifika', (r) => r.fulfill({ json: { ca_indirilebilir: true, simdi_https: false, ca_parmak_izi: 'AA:BB' } }));
  await ac(page, eczam, 'profil');
  for (const s of ['#p-tema', '[data-dil="tr"]', '#p-karekod-menu', '#p-sifre', '#p-cikis', '#p-sil', '#p-sertifika-ac']) await expect(page.locator(s), s).toBeVisible();
  await expect(page.getByRole('link', { name: 'Gizlilik politikası' })).toBeVisible();
  await page.locator('#p-fatura-bildirim summary').click();
  await expect(page.locator('#p-fatura-bildirim').getByRole('button', { name: 'Bildirim tercihlerini kaydet' })).toBeVisible();
  await page.addInitScript(() => { globalThis.Capacitor = { getPlatform: () => 'ios', Plugins: {} }; });
  await page.reload();
  await expect(page.locator('#p-tema')).toBeVisible();
  await expect(page.locator('#p-fatura-bildirim')).toBeVisible();
  await expect(page.locator('#p-sertifika-ac')).toHaveCount(0);
});

test('sadeleşen ekranlarda iki temada okunurluk ve büyük yazıda taşma', async ({ page, eczam }) => {
  test.setTimeout(150000);
  for (const [yol] of EKRANLAR) {
    for (const tema of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
      await ac(page, eczam, yol);
      await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
      const { violations } = await new AxeBuilder({ page }).include('#uygulama').withRules(['color-contrast', 'button-name', 'link-name', 'label', 'select-name']).analyze();
      expect(violations.map((v) => [yol, tema, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
    }
    await page.locator('#uygulama').evaluate((x) => { x.style.zoom = '1.3'; });
    expect(await page.evaluate((g) => globalThis.document.documentElement.scrollWidth - g, page.viewportSize().width), `${yol}: büyük yazı`).toBeLessThanOrEqual(1);
    await page.locator('#uygulama').evaluate((x) => { x.style.zoom = ''; });
  }
});
