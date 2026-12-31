const { Buffer } = require('node:buffer');
const { test, expect, bilgisayarOkusun, girisYap } = require('./yardimcilar');
const app = require('../server/app');
const { AxeBuilder } = require('@axe-core/playwright');

async function sentetikFaturaSayfasiEkle(page) {
  const resim = await page.evaluate(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = 160;
    c.height = 220;
    c.getContext('2d').fillText('SENTETİK FATURA', 10, 40);
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'sentetik.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
}

for (const senaryo of [
  { ad: 'kesin mükerrer aday kimliği', kod: 'kesin_mukerrer', aday: true },
  { ad: 'kesin mükerrer doğrudan kimlik', kod: 'kesin_mukerrer' },
  { ad: 'mükerrer aday kimliği', kod: 'mukerrer', aday: true },
  { ad: 'kimliksiz mükerrer', kod: 'mukerrer', kimliksiz: true }
]) {
  const kesin = senaryo.kod === 'kesin_mukerrer';
  test(`mobil gönderim: ${senaryo.ad} kalıcı uyarı verir, ${kesin ? 'taslak silinir ve aynı fotoğraf yeniden gönderilemez' : 'taslakla yeniden denenir'}`, async ({ page, eczam }) => {
    await girisYap(page.request, eczam);
    const r = await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} });
    const { id } = await r.json();
    let yanitla;
    const bekle = new Promise((resolve) => { yanitla = resolve; });
    let istek = 0;
    await page.route('**/api/faturalar', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      istek++;
      if (istek > 1) return route.fulfill({ status: 201, json: { id } });
      await bekle;
      return route.fulfill({ status: 409, json: {
        kod: senaryo.kod, error: 'Sentetik mükerrer hatası',
        ...(senaryo.kimliksiz ? {} : senaryo.aday ? { adaylar: [{ id }] } : { fatura_id: id })
      } });
    });
    await page.goto(eczam.base + '/mobil/#/fatura-tara');
    await sentetikFaturaSayfasiEkle(page);
    try {
      await page.locator('#ft-gonder').tap();
      await expect.poll(() => istek).toBe(1);
      await expect(page.locator('#ft-gonder')).toBeDisabled();
      await expect(page.locator('#ft-gonder')).toHaveText('Gönderiliyor…');
      await expect(page.locator('#ft-gonderim-durum')).toContainText(/yükleniyor|yanıtı bekleniyor/);
    } finally { yanitla(); }
    const uyari = page.locator('#ft-gonderim-hata');
    await expect(uyari).toHaveAttribute('role', 'alert');
    await expect(uyari).toHaveAttribute('aria-live', 'assertive');
    await expect(uyari).toContainText('Bu belge daha önce yüklenmiş');
    await expect(page.locator('#ft-gonderim-ilerleme')).toBeHidden();
    if (kesin) {
      await expect(page.locator('#ft-gonder')).toBeHidden();
      await expect(page.locator('#ft-sayfalar img')).toHaveCount(0);
      await expect(page.locator('#ft-cek span')).toHaveText('Yeni fatura çek');
    } else {
      await expect(page.locator('#ft-gonder')).toBeEnabled();
      await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
    }
    if (senaryo.ad === 'kesin mükerrer aday kimliği') {
      for (const tema of ['light', 'dark']) {
        await page.locator('html').evaluate((el, t) => el.setAttribute('data-theme', t), tema);
        const sonuc = await new AxeBuilder({ page }).include('#ft-gonderim-hata').withRules(['color-contrast']).analyze();
        expect(sonuc.violations).toEqual([]);
        expect(sonuc.passes.some((k) => k.id === 'color-contrast')).toBe(true);
      }
    }
    if (!senaryo.kimliksiz) {
      const detay = page.waitForResponse(eczam.base + `/api/faturalar/${id}`);
      await uyari.getByRole('button', { name: `Mevcut faturayı aç (#${id})` }).tap();
      expect((await detay).status()).toBe(200);
      await expect(page.locator('.ft-kalem-pencere .ft-kalem-bilgi')).toHaveText('Bu faturada henüz kalem yok.');
      await page.locator('.ft-kalem-pencere').getByRole('button', { name: 'Kapat', exact: true }).tap();
      await expect(uyari).toBeVisible();
    } else await expect(uyari.getByRole('button')).toBeHidden();
    if (kesin) {
      // Yenilenen ekranda da silinen taslak geri gelmez
      await page.reload();
      await expect(page.locator('#ft-cek')).toBeVisible();
      await expect(page.locator('#ft-sayfalar img')).toHaveCount(0);
      expect(istek).toBe(1);
      return;
    }
    await page.locator('#ft-gonder').tap();
    await expect(page.locator('#ft-gonderim-durum')).toContainText(`Fatura #${id} bilgisayara gönderildi`);
    await expect(uyari).toBeHidden();
    await expect(page.locator('#ft-sayfalar img')).toHaveCount(0);
    await expect(page.locator('#ft-gonder')).toBeDisabled();
    expect(istek).toBe(2);
  });
}

test('mobil mükerrer düğmesi: sistem koyu teması, ilk kare ve bütün etkileşim durumları okunur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.route('**/api/faturalar', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 409, json: { kod: 'kesin_mukerrer', adaylar: [{ id: 1 }] } })
    : route.continue());
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const dugme = page.locator('#ft-mevcut-fatura');
  for (const hareket of ['no-preference', 'reduce']) {
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: hareket });
    await sentetikFaturaSayfasiEkle(page);
    await page.locator('#ft-gonder').tap();
    await expect(dugme).toBeVisible();
    for (const tema of ['light', 'dark', 'light']) {
      for (const durum of ['normal', 'hover', 'focus-visible', 'active', 'disabled']) {
        await dugme.evaluate((el) => { el.disabled = false; el.blur(); });
        await page.mouse.move(0, 0);
        if (durum === 'hover' || durum === 'active') await dugme.hover();
        if (durum === 'focus-visible') { await dugme.focus(); await page.keyboard.press('Shift'); }
        if (durum === 'active') await page.mouse.down();
        if (durum === 'disabled') await dugme.evaluate((el) => { el.disabled = true; });
        try {
          // Tema değişimini ve ölçümü aynı JS çağrısında yap: geçişin bitmesini beklemek hatayı gizler.
          const anlik = await dugme.evaluate((el, t) => {
            globalThis.document.documentElement.setAttribute('data-theme', t);
            const stil = globalThis.getComputedStyle(el);
            const animasyonlar = [];
            for (let ata = el; ata; ata = ata.parentElement) {
              animasyonlar.push(...ata.getAnimations().map((a) => a.transitionProperty || a.animationName));
            }
            return {
              yazi: stil.color, zemin: stil.backgroundColor, opaklik: stil.opacity,
              gecis: stil.transitionProperty, animasyonlar,
              odak: el.matches(':focus-visible'), etkin: el.matches(':active'), devreDisi: el.disabled
            };
          }, tema);
          expect(anlik, `${hareket}/${tema}/${durum}`).toEqual({
            yazi: tema === 'dark' ? 'rgb(232, 240, 248)' : 'rgb(27, 42, 58)',
            zemin: tema === 'dark' ? 'rgb(23, 36, 51)' : 'rgb(255, 255, 255)',
            opaklik: '1', gecis: 'none', animasyonlar: [],
            odak: durum === 'focus-visible', etkin: durum === 'active', devreDisi: durum === 'disabled'
          });
        } finally {
          if (durum === 'active') { await page.mouse.move(0, 0); await page.mouse.up(); }
          if (durum === 'disabled') await dugme.evaluate((el) => { el.disabled = false; });
        }
      }
      const sonuc = await new AxeBuilder({ page }).include('#ft-gonderim-hata').withRules(['color-contrast']).analyze();
      expect(sonuc.violations).toEqual([]);
      expect(sonuc.passes.some((k) => k.id === 'color-contrast')).toBe(true);
    }
    // Kesin mükerrerde taslak kendiliğinden silinir; sonraki hareket tercihi yeni bir belgeyle başlar.
    await expect(page.locator('#ft-sayfalar [data-sil]')).toHaveCount(0);
  }
});

for (const durum of [400, 409, 429, 500]) {
  test(`mobil gönderim: ${durum} sunucu metni güvenle görünür, taslak silinebilir`, async ({ page, eczam }) => {
    await girisYap(page.request, eczam);
    await page.route('**/api/faturalar', (route) => route.fulfill({ status: durum, json: { error: 'Sentetik hata <img src=x onerror=alert(1)>' } }));
    await page.goto(eczam.base + '/mobil/#/fatura-tara');
    await sentetikFaturaSayfasiEkle(page);
    await page.locator('#ft-gonder').tap();
    const uyari = page.locator('#ft-gonderim-hata');
    await expect(uyari).toContainText('Sentetik hata <img src=x onerror=alert(1)>');
    await expect(uyari.locator('img')).toHaveCount(0);
    await expect(page.locator('#ft-gonder')).toBeEnabled();
    await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
    if (durum === 400) {
      await page.reload();
      await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
    }
    await page.locator('#ft-sayfalar [data-sil]').tap();
    await expect(page.locator('#ft-sayfalar img')).toHaveCount(0);
    await expect(uyari).toBeHidden();
  });
}

for (const tur of ['ağ', 'bozuk yanıt', 'doğrulanamayan başarı']) {
  test(`mobil gönderim: ${tur} hatası sessiz kalmaz`, async ({ page, eczam }) => {
    await girisYap(page.request, eczam);
    await page.route('**/api/faturalar', (route) => tur === 'ağ' ? route.abort()
      : tur === 'bozuk yanıt' ? route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Sentetik hata</h1>' })
        : route.fulfill({ status: 201, json: {} }));
    await page.goto(eczam.base + '/mobil/#/fatura-tara');
    await sentetikFaturaSayfasiEkle(page);
    await page.locator('#ft-gonder').tap();
    await expect(page.locator('#ft-gonderim-hata')).toContainText(tur === 'ağ' ? 'bağlantıyı kontrol' : tur === 'bozuk yanıt' ? 'gönderilemedi' : 'Gönderim doğrulanamadı');
    await expect(page.locator('#ft-gonder')).toBeEnabled();
    await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  });
}

test('mobil son faturalar mükerreri aslına bağlar; toplam ve gecikmiş sayısına katmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const asil = Number(db.prepare(`INSERT INTO faturalar(sube_id,kaynak,durum,fatura_no,toplam,tarih,vade_tarihi,odeme_sekli)
    VALUES (1,'foto','okundu','SENTETİK-ASIL',110,'2020-01-01','2020-01-02','vadeli')`).run().lastInsertRowid);
  db.prepare(`INSERT INTO faturalar(sube_id,kaynak,durum,hata,toplam,tarih,vade_tarihi,odeme_sekli)
    VALUES (1,'foto','hata',?,999,'2020-01-01','2020-01-02','vadeli')`).run(`Bu belge #${asil} numaralı faturayla eşleşiyor.`);
  await page.goto(eczam.base + '/mobil/#/faturalar');
  const satir = page.locator('.fl-satir').filter({ hasText: 'Mükerrer belge' });
  await expect(satir).toBeVisible();
  await expect(satir).not.toContainText(/Okunamadı|kalem|999/);
  const detay = page.waitForResponse(eczam.base + `/api/faturalar/${asil}`);
  await expect(satir).toContainText(`Asıl fatura #${asil}`);
  await satir.locator('.fl-ac').tap();
  expect((await detay).status()).toBe(200);
  await page.locator('.ft-kalem-pencere').getByRole('button', { name: 'Kapat', exact: true }).tap();
  await page.locator('[data-suzgec="odenmemis"]').tap();
  await expect(page.locator('#ft-odeme-ozet')).toContainText('1 fatura');
  await expect(page.locator('#ft-odeme-ozet')).not.toContainText('999');
  const ozet = await (await page.request.get(eczam.base + '/api/faturalar/ozet')).json();
  // adet listedeki satır sayısıdır; mali ve işlem sayaçları mükerreri dışlar (web ile aynı).
  expect(ozet.mukerrer).toBe(1);
  expect(ozet.onay_bekleyen).toBe(1);
  expect(ozet.okunamayan).toBe(0);
  expect(ozet.toplam).toBe(110);
  const odeme = await (await page.request.get(eczam.base + '/api/faturalar/odeme-takvimi?ozet=1')).json();
  expect(odeme.gecikmis.adet).toBe(1);
  expect(odeme.gecikmis.toplamlar[0].tutar).toBe(110);
});

test('geciken muhasebe yanıtı geçilen hızlı satış ekranını değiştirmez', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  let tamamla;
  await page.route('**/api/muhasebe/ozet?*', async (route) => {
    const cevap = await route.fetch();
    await new Promise((resolve) => { tamamla = resolve; });
    await route.fulfill({ response: cevap });
  });
  await page.goto(eczam.base + '/mobil/#/muhasebe');
  await expect.poll(() => Boolean(tamamla)).toBe(true);
  await page.evaluate(() => { globalThis.location.hash = '#/hizli-satis'; });
  await expect(page.locator('#ua-ara')).toBeVisible();
  const yanit = page.waitForResponse('**/api/muhasebe/ozet?*');
  tamamla();
  expect(await (await yanit).finished()).toBeNull();
  await page.waitForFunction(() => Object.keys(globalThis.localStorage).some((k) => k.startsWith('onb:/api/muhasebe/ozet?')));
  await expect(page.locator('h1')).toHaveText('Hızlı Satış');
  await expect(page.locator('#ua-ara')).toBeVisible();
});

test('siparişe bağlı ve bağımsız mal kabul taslakları ayrı açılır ve doğru ekrana döner', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.route('**/api/siparisler/41', (route) => route.fulfill({
    json: { id: 41, kalemler: [{ ilac_id: 1, ilac_adi: 'Deneme Urun 1', istenen_adet: 2 }] }
  }));
  await page.goto(eczam.base + '/mobil/#/mal-kabul?siparis=41');
  await expect(page.locator('#mk-liste')).toContainText('Deneme Urun 1');
  await page.getByRole('textbox', { name: 'Parti no' }).fill('DENEME');
  await page.getByRole('link', { name: 'Geri', exact: true }).tap();
  await expect(page).toHaveURL(/#\/siparisler$/);
  await page.evaluate(() => { globalThis.location.hash = '#/mal-kabul'; });
  await expect(page.locator('#mk-liste')).toContainText('Henüz ürün eklenmedi');
  await page.evaluate(() => { globalThis.location.hash = '#/mal-kabul?siparis=41'; });
  await expect(page.getByRole('textbox', { name: 'Parti no' })).toHaveValue('DENEME');
});

for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
  test(`${viewport.width} px telefonda ana ekranlar açılır ve sayfa yatayda taşmaz`, async ({ page, eczam }) => {
    await page.setViewportSize(viewport);
    await girisYap(page.request, eczam);
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.goto(eczam.base + '/mobil/#/profil');
    await page.locator('#p-tema').selectOption('dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const ekranlar = [
      ['ozet', '.selam-bar'], ['urunler', '#u-ara'],
      ['satis', '#grafik'], ['hizli-satis', '#ua-ara'], ['iade', 'h1', 'İade'], ['fatura-tara', '#ft-cek'],
      ['siparisler', '#sp-liste'], ['mal-kabul', '#mk-ara'], ['kasa', 'h1', 'Günün Kasası'], ['gun-sonu', '#gs-paylas'],
      ['muhasebe', '[data-donem="ay"]'], ['musteriler', 'h1', 'Müşteriler'], ['hatirlatma', 'h1', 'İlaç Hatırlatmaları'],
      ['gorevler', '#g-yeni'], ['bildirim', '#sicaklik-ac'], ['asistan', '.ai-kutu'],
      ['tara', '.km-ust'], ['profil', '#p-tema']
    ];
    for (const [yol, secici, baslik] of ekranlar) {
      await page.evaluate((hedef) => { globalThis.location.hash = '#/' + hedef; }, yol);
      const hedef = page.locator('#uygulama ' + secici).first();
      if (baslik) await expect(hedef).toHaveText(baslik);
      else await expect(hedef).toBeVisible();
      await expect(page.locator('#uygulama .yukleniyor')).toHaveCount(0);
      const tasma = await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth);
      expect(tasma, yol).toBeLessThanOrEqual(1);
    }
    await page.getByRole('button', { name: 'English', exact: true }).tap();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect(hatalar).toEqual([]);
  });
}

test('390 pikselde kalem odağı korunur ve çevrimdışı taslak diğer cihazın revizyonunu ezmez', async ({ page, browser, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  await bilgisayarOkusun(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const resim = await page.evaluate(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = 120;
    c.height = 90;
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'deneme.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await page.locator('#ft-gonder').click();
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(0);
  const db = eczam.veritabani;
  const { id, revizyon } = db.prepare('SELECT id, revizyon FROM faturalar').get();
  db.prepare('UPDATE faturalar SET fatura_no = ? WHERE id = ?').run('DENEME-22', id);
  const kalem = db.prepare('INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar) VALUES (?, 1, ?, 1)')
    .run(id, 'Deneme Urun 1');

  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator('.fl-ac', { hasText: 'DENEME-22' }).click();
  const kartlar = page.getByRole('dialog', { name: 'DENEME-22 fatura kalemleri' });
  const belgeBtn = kartlar.getByRole('button', { name: 'Belgeyi göster' });
  await belgeBtn.focus();
  await page.keyboard.press('Enter');
  const belge = page.locator('dialog.ft-gorucu');
  await expect(belge).toBeVisible();
  await expect(belge.getByRole('button', { name: 'Kapat' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(belgeBtn).toBeFocused();

  await page.context().setOffline(true);
  await kartlar.getByRole('button', { name: 'Düzenle' }).click();
  await kartlar.getByLabel('Ürün adı').fill('Deneme Urun 2');
  await kartlar.getByRole('button', { name: 'Kaydet' }).click();
  await expect(kartlar.getByText('Kalem taslağı cihazda kayıtlı. Bağlantı bekleniyor.')).toBeVisible();

  const digerCihaz = await browser.newContext();
  try {
    await girisYap(digerCihaz.request, eczam);
    const yanit = await digerCihaz.request.put(eczam.base + '/api/faturalar/' + id, {
      data: { revizyon, kalemler: [{ id: Number(kalem.lastInsertRowid), urun_adi: 'Deneme Urun 3', miktar: 1 }] }
    });
    expect(yanit.ok()).toBeTruthy();
  } finally {
    await digerCihaz.close();
  }
  await page.context().setOffline(false);
  await expect(kartlar.getByText(`Cihazdaki taslak (temel revizyon ${revizyon})`)).toBeVisible();
  await expect(kartlar.getByText(`Sunucudaki revizyon ${revizyon + 1}`)).toBeVisible();
  await expect(kartlar.getByText('Deneme Urun 2', { exact: true })).toBeVisible();
  await expect(kartlar.locator('.ft-kalem-esitleme').getByText('Deneme Urun 3', { exact: true })).toBeVisible();
  await kartlar.getByRole('button', { name: 'Sunucudaki sürümü kullan' }).click();
  await expect(kartlar.getByText(`Sunucudaki revizyon ${revizyon + 1}`)).toBeHidden();
  expect(db.prepare('SELECT revizyon FROM faturalar WHERE id = ?').get(id).revizyon).toBe(revizyon + 1);
  expect(db.prepare('SELECT urun_adi FROM fatura_kalemleri WHERE fatura_id = ?').all(id)).toEqual([{ urun_adi: 'Deneme Urun 3' }]);
});

test('ürün kartı satış analizi beklerken sepete ürün eklenebilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  let bitir;
  const bekle = new Promise((resolve) => { bitir = resolve; });
  await page.route('**/api/ilaclar/*/analiz', async (route) => {
    await bekle;
    await route.abort();
  });
  try {
    await page.route('**/api/ilaclar/ara?*', (route) => {
      const sorgu = new URL(route.request().url()).searchParams.get('q');
      return route.fulfill({ json: sorgu
        ? { toplam: 1, satirlar: [{ id: 1, ad: 'Deneme Urun 1', satis_fiyati: 25, stok: 5 }] }
        : { toplam: 0, satirlar: [] } });
    });
    await page.goto(eczam.base + '/mobil/#/urunler');
    await page.locator('#u-ara').fill('Deneme Urun');
    await page.getByRole('button', { name: /Deneme Urun 1/ }).tap();
    await page.locator('#u-sepet').tap({ timeout: 2000 });
    await expect(page.locator('.toast')).toContainText('Deneme Urun 1 eklendi');
    await page.evaluate(() => { globalThis.location.hash = '#/hizli-satis'; });
    await expect(page.locator('#hs-sepet')).toContainText('Deneme Urun 1');
  } finally {
    bitir();
  }
});

test('Fatura Tara yeniden açıldığında eski ekran liste sorgusu başlatmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.clock.install();
  let sorgu = 0;
  await page.route('**/api/faturalar?limit=10', async (route) => {
    sorgu++;
    await route.fulfill({ json: [{ id: 1, fatura_no: 'BEKLEYEN-E2E', durum: sorgu < 3 ? 'okunuyor' : 'okundu', kalem_sayisi: 0 }] });
  });
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await expect(page.locator('#ft-son')).toContainText('BEKLEYEN-E2E');
  await page.evaluate(() => { globalThis.location.hash = '#/hizli-satis'; });
  await expect(page.locator('#ua-ara')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/fatura-tara'; });
  await expect(page.locator('#ft-son')).toContainText('BEKLEYEN-E2E');
  expect(sorgu).toBe(2);
  await page.clock.fastForward(4100);
  await expect(page.locator('#ft-son')).toContainText('Okundu');
  expect(sorgu).toBe(3);
});

test('Mobil Fatura Tara, fotoğrafın kalite uyarısını doğru sayfayla birlikte taşır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const [kucuk, soluk] = await page.evaluate(() => {
    const yap = (genislik, yukseklik, zemin, on) => {
      const tuval = globalThis.document.createElement('canvas');
      tuval.width = genislik;
      tuval.height = yukseklik;
      const c = tuval.getContext('2d');
      c.fillStyle = zemin;
      c.fillRect(0, 0, genislik, yukseklik);
      c.fillStyle = on;
      c.fillRect(0, 0, genislik / 2, yukseklik);
      return tuval.toDataURL('image/png').split(',')[1];
    };
    return [yap(320, 450, '#fff', '#111'), yap(900, 1250, '#aeaeae', '#a7a7a7')];
  });
  await page.locator('#ft-galeri').setInputFiles([
    { name: 'kucuk.png', mimeType: 'image/png', buffer: Buffer.from(kucuk, 'base64') },
    { name: 'soluk.png', mimeType: 'image/png', buffer: Buffer.from(soluk, 'base64') }
  ]);
  const kalite = page.locator('#ft-kalite');
  await expect(kalite).toContainText('Sayfa 1: Çözünürlük düşük');
  await expect(kalite).toContainText('Sayfa 2: Kontrast düşük');
  await expect(page.locator('#ft-gonder')).toBeEnabled();

  await page.getByLabel('Taşınacak sayfa').selectOption('1');
  await page.getByRole('button', { name: 'Önceye taşı' }).click();
  await expect(kalite).toContainText('Sayfa 1: Kontrast düşük');
  await expect(kalite).toContainText('Sayfa 2: Çözünürlük düşük');
  await page.getByRole('button', { name: 'Sayfa 1 döndür' }).click();
  await expect(page.locator('#ft-gonder')).toBeEnabled();
  await expect(kalite).toContainText('Sayfa 1: Kontrast düşük');
  await page.getByRole('button', { name: 'Sayfa 1 sil' }).click();
  await expect(kalite).toContainText('Sayfa 1: Çözünürlük düşük');
  await expect(kalite).not.toContainText('Kontrast düşük');
});

test('özet yüklenirken oturum biterse mobil giriş hatasız açılır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (hata) => hatalar.push(hata.message));
  await girisYap(page.request, eczam);
  await page.route('**/api/hedefler/aktif', (route) => route.fulfill({ status: 401, json: { error: 'Oturum sona erdi' } }));
  await page.goto(eczam.base + '/mobil/#/satis'); // aylık hedef satış ayrıntılarına taşındı
  await expect(page).toHaveURL(/#\/giris$/);
  await page.getByRole('button', { name: 'Kullanıcı adı ve şifreyle gir' }).click();
  await expect(page.locator('#giris-form')).toBeVisible();
  expect(hatalar).toEqual([]);
});

test('mobil fatura taslağı yeniden açılır, yanıt kaybolursa aynı istekle devam eder', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const denemeler = [];
  await page.route('**/api/faturalar', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const cevap = await route.fetch();
    denemeler.push({
      anahtar: route.request().headers()['idempotency-key'],
      id: (await cevap.json()).id,
      tekrar: cevap.headers()['idempotency-replayed']
    });
    if (denemeler.length === 1) return route.abort();
    await route.fulfill({ response: cevap });
  });
  const resim = await page.evaluate(() => {
    const tuval = globalThis.document.createElement('canvas');
    tuval.width = 120;
    tuval.height = 90;
    return tuval.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'sentetik.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await expect(page.locator('#ft-gonder')).toBeEnabled();
  await expect.poll(() => page.evaluate(async () => Boolean(await globalThis.caches.match('/mobil/fatura-taslak.js')))).toBe(true);
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  await page.context().setOffline(false);
  const gonder = page.locator('#ft-gonder');
  const kayitSayisi = () => eczam.veritabani.prepare('SELECT COUNT(*) AS adet FROM faturalar').get().adet;
  const once = kayitSayisi();
  await gonder.click();
  await expect(page.locator('#ft-gonderim-hata')).toContainText('Gönderilemedi: bağlantıyı kontrol edip tekrar deneyin.');
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  expect(kayitSayisi()).toBe(once + 1);

  await page.reload();
  await expect.poll(() => denemeler.length, { timeout: 15000 }).toBe(2);
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(0, { timeout: 15000 });
  expect(denemeler).toHaveLength(2);
  expect(denemeler[0].anahtar).toBeTruthy();
  expect(denemeler[1]).toEqual({ anahtar: denemeler[0].anahtar, id: denemeler[0].id, tekrar: 'true' });
  expect(kayitSayisi()).toBe(once + 1);
});

test('Mobil Fatura Tara seçili yerel OCR ile fotoğrafı ve okunan kalemleri kaydeder', async ({ page, context, eczam }) => {
  const faturaNo = 'MOB2026000000001';
  // PP-OCRv5 işçisi yüklenemezse yedek motor (Tesseract) kullanılır; burada sahte Tesseract'a düşülür
  // Kaynak isteği mobil SW içinden de gelebilir; bağlam düzeyinde engelle.
  await context.route('**/js/fatura-ocr-isci.js', (r) => r.abort());
  await page.addInitScript((no) => {
    let deneme = 0;
    globalThis.Tesseract = {
      createWorker: async () => ({
        recognize: async () => {
          if (++deneme === 1) throw new Error('Okuyucu ilk denemede durdu');
          return {
            data: { text: `DENEME ECZA DEPOSU\nFatura No: ${no}\nFatura Tarihi: 08.12.2026\n1 DENEME URUN 8699999999991 5 KUTU 20,00 %0 %10 10,00 100,00\nÖdenecek Tutar: 110,00 TL` }
          };
        },
        terminate: async () => {}
      })
    };
  }, faturaNo);
  await girisYap(page.request, eczam);
  await bilgisayarOkusun(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const resim = await page.evaluate(() => {
    const tuval = globalThis.document.createElement('canvas');
    tuval.width = 200;
    tuval.height = 200;
    const baglam = tuval.getContext('2d');
    baglam.fillStyle = '#fff';
    baglam.fillRect(0, 0, 200, 200);
    baglam.fillStyle = '#000';
    baglam.fillText('Sentetik fatura', 25, 70);
    return tuval.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'deneme.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await page.locator('#ft-secenek > summary').click();
  const yerel = page.getByLabel('Telefonda oku');
  const dis = page.locator('#ft-dis-okuma');
  await yerel.check();
  await dis.check();
  await expect(yerel).not.toBeChecked();
  await yerel.check();
  await expect(dis).not.toBeChecked();
  const gonder = page.locator('#ft-gonder');
  const oncekiKayitSayisi = eczam.veritabani.prepare('SELECT COUNT(*) AS adet FROM faturalar').get().adet;
  await gonder.click();
  await expect(page.getByText('Okuyucu ilk denemede durdu')).toBeVisible();
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS adet FROM faturalar').get().adet).toBe(oncekiKayitSayisi);
  await gonder.click();
  await expect(page.locator('#ft-son')).toContainText(faturaNo);
  expect(eczam.veritabani.prepare('SELECT okuyan FROM faturalar WHERE fatura_no = ?').get(faturaNo).okuyan).toBe('yerel-ocr');
  expect(eczam.veritabani.prepare(`
    SELECT COUNT(*) AS adet FROM fatura_kalemleri
    JOIN faturalar ON faturalar.id = fatura_kalemleri.fatura_id WHERE faturalar.fatura_no = ?
  `).get(faturaNo).adet).toBe(1);
});

test('iPhone görünümünde hızlı satış yapılabilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  await page.locator('#ua-ara').fill('Parol 500');
  await page.locator('#hs-ara button[data-id]').filter({ hasText: /Parol 500mg/ }).click();
  await expect(page.locator('#hs-sepet')).toContainText('Parol 500mg');
  await page.locator('#hs-tamamla').click();
  await expect(page.getByText('Satış tamamlandı', { exact: false })).toBeVisible();
});

test('iPhone görünümünde fatura fotoğrafı sunucuya gönderilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await bilgisayarOkusun(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const resim = await page.evaluate(() => {
    const resim = globalThis.document.createElement('canvas');
    resim.width = 160;
    resim.height = 90;
    const ctx = resim.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 160, 90);
    ctx.fillStyle = '#000';
    ctx.fillText('Test Faturasi', 10, 36);
    return resim.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'deneme.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await expect(page.locator('#ft-gonder')).toBeEnabled();
  // Bu akış yapay zekâ okumasını da içerir: belge için dış aktarım onayı verilir
  await page.locator('#ft-secenek > summary').click();
  await page.locator('#ft-dis-okuma').check();
  await page.locator('#ft-gonder').click();
  await expect(page.locator('#ft-son')).toContainText('E2E-DEMO');
  expect(eczam.veritabani.prepare("SELECT kaynak FROM faturalar WHERE fatura_no = 'E2E-DEMO'").get().kaynak).toBe('foto');
});

test('iPhone Fatura Tara dış aktarım onay kutusu: işaretsizken belge yalnız eczane bilgisayarında okunur, işaretliyken yapay zekâyla okunur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  // Kutu yalnız Sistem'de "Bilgisayar okusun" seçiliyken görünür
  expect((await page.request.put(eczam.base + '/api/faturalar/yz-izni', { data: { acik: false } })).status()).toBe(200);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const resim = (yazi) => page.evaluate((m) => {
    const c = globalThis.document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 160, 90);
    ctx.fillStyle = '#000';
    ctx.fillText(m, 10, 36);
    return c.toDataURL('image/png').split(',')[1];
  }, yazi);
  const onay = page.locator('#ft-dis-okuma');
  await expect(onay).not.toBeChecked();
  const govdeler = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/faturalar')) govdeler.push(r.postDataJSON());
  });

  let yzCagrisi = 0;
  const yzOkuyucu = app.locals.faturaOkuyucu;
  app.locals.faturaOkuyucu = async (g) => {
    yzCagrisi++;
    return yzOkuyucu(g);
  };

  // İşaretsiz: belge dış hizmete gönderilmez, sunucunun yerel OCR'ı okur
  await page.locator('#ft-galeri').setInputFiles({ name: 'onaysiz.png', mimeType: 'image/png', buffer: Buffer.from(await resim('Onaysiz'), 'base64') });
  await page.locator('#ft-gonder').click();
  await expect(page.getByText(/belge yapay zekâya gönderilmedi/)).toBeVisible();
  await expect.poll(() => eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n).toBe(1);
  await expect.poll(() => eczam.veritabani.prepare('SELECT okuyan, fatura_no FROM faturalar').get()).toEqual({ okuyan: 'yerel-ocr', fatura_no: 'DNM2026000000001' });
  expect(govdeler[0].dis_aktarim_onayi).toBeUndefined();
  expect(yzCagrisi).toBe(0);
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM fatura_dis_aktarim_onaylari').get().n).toBe(0);
  expect(eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM islem_kayitlari WHERE kaynak = 'fatura_maskeleme'").get().n).toBe(0);
  // Yapay zekâ yolunda yalnız "onay yok" izi kalır: gönderim ya da deneme kaydı yoktur
  expect(eczam.veritabani.prepare("SELECT durum FROM fatura_okuma_kayitlari WHERE yol = 'yapay_zeka'").all()).toEqual([{ durum: 'onay_yok' }]);

  // İşaretli: onay bu belgeyle gider, belge okunur; kutu gönderimden sonra temizlenir
  await page.locator('#ft-galeri').setInputFiles({ name: 'onayli.png', mimeType: 'image/png', buffer: Buffer.from(await resim('Onayli'), 'base64') });
  await page.locator('#ft-secenek > summary').click();
  await onay.check();
  await page.locator('#ft-gonder').click();
  await expect(page.locator('#ft-son')).toContainText('E2E-DEMO');
  expect(govdeler[1].dis_aktarim_onayi).toBe(true);
  expect(yzCagrisi).toBe(1);
  await expect(onay).not.toBeChecked();
  expect(eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM fatura_dis_aktarim_onaylari WHERE kullanildi = 1").get().n).toBe(1);
});

test('iPhone Fatura Tara: şubede kalıcı yapay zekâ izni açıkken belge başına kutu gösterilmez, belge onaysız okunur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  expect((await page.request.put(eczam.base + '/api/faturalar/yz-izni', { data: { acik: true } })).status()).toBe(200);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await expect(page.locator('#ft-yz-kalici')).toContainText('Yapay zekâ okur');
  await expect(page.locator('#ft-dis-okuma')).toBeHidden();
  const govdeler = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/faturalar')) govdeler.push(r.postDataJSON());
  });
  const resim = await page.evaluate(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 160, 90);
    ctx.fillStyle = '#000';
    ctx.fillText('Kalici izin', 10, 36);
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'kalici.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await page.locator('#ft-gonder').click();
  await expect(page.locator('#ft-son')).toContainText('E2E-DEMO');
  expect(govdeler[0].dis_aktarim_onayi).toBeUndefined();
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM fatura_dis_aktarim_onaylari').get().n).toBe(0);
  const kayit = eczam.veritabani.prepare("SELECT detay FROM islem_kayitlari WHERE kaynak = 'fatura_maskeleme'").get();
  expect(JSON.parse(kayit.detay)).toMatchObject({ izin: 'kalici_izin', gonderildi: true });
});

test('fatura yükleme oranı ve sunucu bekleme durumu gösterilir, bağlantı hatası taslağı korur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const resim = await page.evaluate(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'deneme.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await page.evaluate(() => {
    globalThis.FaturaGonderim.gonder = (_, __, { ilerleme, yuklendi }) => new Promise((_, reddet) => {
      ilerleme(35);
      globalThis.faturaYuklendi = yuklendi;
      globalThis.faturaBaglantiKes = () => reddet(new TypeError('bağlantı'));
    });
  });
  const gonder = page.locator('#ft-gonder');
  await gonder.click();
  const ilerleme = page.getByRole('progressbar', { name: 'Fatura yükleme ilerlemesi' });
  await expect(ilerleme).toHaveAttribute('value', '35');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const ekranaSigiyor = (cubuk) => cubuk.getBoundingClientRect().right <= globalThis.innerWidth;
  expect(await ilerleme.evaluate(ekranaSigiyor)).toBe(true);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await ilerleme.evaluate(ekranaSigiyor)).toBe(true);
  await expect(gonder).toBeDisabled();
  await page.evaluate(() => { globalThis.faturaYuklendi(); });
  await expect(page.getByText('Sunucu yanıtı bekleniyor…')).toBeVisible();
  await page.evaluate(() => { globalThis.faturaBaglantiKes(); });
  await expect(page.locator('#ft-gonderim-hata')).toContainText('Gönderilemedi: bağlantıyı kontrol edip tekrar deneyin.');
  await expect(ilerleme).toBeHidden();
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  await expect(gonder).toBeEnabled();
});

test('mobilde fatura kalemleri ve kontrol uyarıları ayrı kartlarda incelenir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const urun = db.prepare("SELECT id, ad, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  db.prepare('UPDATE ilaclar SET alis_fiyati = 20 WHERE id = ?').run(urun.id);
  const yanit = await page.request.post(eczam.base + '/api/faturalar/elle', {
    data: { fatura_no: 'KART-E2E', tedarikci_ad: 'Deneme Depo' }
  });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  const kalemEkle = db.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, barkod, miktar, birim_fiyat, tutar, kdv_orani, kdv_tutari, ilac_id)
    VALUES (?, ?, ?, ?, 1, 20, 20, 0, 0, ?)`);
  kalemEkle.run(id, 1, urun.ad, '1234567890128', urun.id);
  kalemEkle.run(id, 2, 'Deneme <em>ürünü</em>', null, null);
  db.prepare('UPDATE fatura_kalemleri SET parti_no = ?, skt = ? WHERE fatura_id = ? AND sira = 2').run('LOT-26', '2028-06-30', id);
  await page.goto(eczam.base + '/mobil/#/faturalar');
  const ac = page.locator('.fl-ac', { hasText: 'KART-E2E' });
  await ac.click();
  const pencere = page.getByRole('dialog', { name: /KART-E2E fatura kalemleri/ });
  await expect(pencere).toBeVisible();
  await expect(pencere.locator('.ft-kalem-kart')).toHaveCount(2);
  await expect(pencere.getByText('Deneme <em>ürünü</em>')).toBeVisible();
  await expect(pencere.locator('em')).toHaveCount(0);
  await pencere.getByLabel('Yalnız kontrol gerekenler').check();
  await expect(pencere.locator('.ft-kalem-kart:visible')).toHaveCount(1);
  await expect(pencere.getByText('Barkod eksik veya geçersiz uzunlukta')).toBeVisible();
  await expect(pencere.getByText('LOT-26', { exact: true })).toBeVisible();
  await expect(pencere.getByText('30.06.2028', { exact: true })).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await pencere.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(pencere).toBeHidden();
  await expect(ac).toBeFocused();
});

test('mobilde fatura kalemi karttan duzenlenip kaydedilir ve kontrol uyarisi kalkar', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const urun = db.prepare("SELECT id, ad, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  const yanit = await page.request.post(eczam.base + '/api/faturalar/elle', {
    data: { fatura_no: 'DUZEN-E2E', tedarikci_ad: 'Deneme Depo' }
  });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  db.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, barkod, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id)
    VALUES (?, 1, ?, NULL, 2, 0, 50, 10, 8, 80, NULL)`).run(id, urun.ad);

  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator('.fl-ac', { hasText: 'DUZEN-E2E' }).click();
  const pencere = page.getByRole('dialog', { name: /DUZEN-E2E fatura kalemleri/ });
  await expect(pencere).toBeVisible();
  await expect(pencere.getByText('Kontrol gerekli')).toBeVisible();

  // Karttaki Duzenle dugmesi ile formu ac, barkod, tutar, parti ve SKT duzelt, kaydet
  await pencere.getByRole('button', { name: 'Düzenle' }).click();
  await pencere.getByLabel('Barkod').fill(urun.barkod);
  await pencere.getByLabel('Tutar', { exact: true }).fill('100');
  await pencere.getByLabel('KDV tutarı').fill('10');
  await pencere.getByLabel('Parti no').fill('LOT-28');
  await pencere.getByLabel('SKT').fill('2028-09-30');
  await pencere.getByRole('button', { name: 'Kaydet' }).click();

  await expect(pencere.getByText(urun.barkod)).toBeVisible();
  await expect(pencere.getByText('100,00')).toBeVisible();
  await expect(pencere.getByText('LOT-28', { exact: true })).toBeVisible();
  await expect(pencere.getByText('30.09.2028', { exact: true })).toBeVisible();
  await expect(pencere.getByText('Barkod eksik veya geçersiz uzunlukta')).toHaveCount(0);
  const guncel = db.prepare('SELECT barkod, tutar, kdv_tutari, parti_no, skt FROM fatura_kalemleri WHERE fatura_id = ? AND sira = 1').get(id);
  expect(guncel.barkod).toBe(urun.barkod);
  expect(guncel.tutar).toBe(100);
  expect(guncel.kdv_tutari).toBe(10);
  expect(guncel.parti_no).toBe('LOT-28');
  expect(guncel.skt).toBe('2028-09-30');
  expect(await pencere.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('mobilde fatura kalemleri penceresinden tek dokunusla fatura onaylanir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const urun = db.prepare("SELECT id, ad, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  // Katalog alis fiyati KDV dahil birim maliyetle esit (55 TL) -> sorunsuz tek dokunusla onay
  db.prepare('UPDATE ilaclar SET alis_fiyati = 55 WHERE id = ?').run(urun.id);
  const yanit = await page.request.post(eczam.base + '/api/faturalar/elle', {
    data: { fatura_no: 'ONAY-E2E', tedarikci_ad: 'Deneme Depo', tarih: '2026-12-10', toplam: 110 }
  });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Deneme Depo', '7800000004')").run();
  db.prepare("UPDATE faturalar SET kdv_haric = 100, kdv = 10, tedarikci_vkn = '7800000004' WHERE id = ?").run(id);
  db.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, barkod, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id)
    VALUES (?, 1, ?, ?, 2, 0, 50, 10, 10, 100, ?)`).run(id, urun.ad, urun.barkod, urun.id);

  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator('.fl-ac', { hasText: 'ONAY-E2E' }).click();
  const pencere = page.getByRole('dialog', { name: /ONAY-E2E fatura kalemleri/ });
  await expect(pencere).toBeVisible();

  await pencere.getByRole('button', { name: 'Faturayı onayla' }).click();
  await expect(pencere.getByText('Onaylandı')).toBeVisible();
  expect(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum).toBe('onaylandi');

  const oncekiStok = db.prepare('SELECT COALESCE(SUM(miktar), 0) AS m FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1').get(urun.id).m;
  await pencere.getByRole('button', { name: 'Stoğa al' }).click();
  await expect(pencere.getByText('Stoğa alındı')).toBeVisible();
  expect(db.prepare('SELECT mal_kabul_id FROM faturalar WHERE id = ?').get(id).mal_kabul_id).toBeTruthy();
  expect(db.prepare('SELECT COALESCE(SUM(miktar), 0) AS m FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1').get(urun.id).m).toBe(oncekiStok + 2);
  expect(await pencere.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('mobilde stoğa al: adla eşleşen depo onay ister, eşleşmeyen depoda tedarikçi sorulur ve borç yazılır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const urun = db.prepare("SELECT id, ad, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  const depo = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Adla Eşleşen Depo')").run().lastInsertRowid);
  for (const [no, ad] of [['ADLA-E2E', 'Adla Eşleşen Depo'], ['BORCSUZ-E2E', 'Kayıtsız Sentetik Firma']]) {
    const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam, kdv_haric, kdv, para_birimi, belge_tipi, belge_turu)
      VALUES (1, 'elle', 'onaylandi', ?, '9876543210', ?, '2026-12-10', 110, 100, 10, 'TRY', 'alis', 'alis')`).run(ad, no).lastInsertRowid);
    db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id, skt)
      VALUES (?, 1, ?, ?, 2, 0, 50, 10, 10, 100, ?, '2029-05-31')`).run(id, urun.ad, urun.barkod, urun.id);
  }
  const kabul = (no) => db.prepare('SELECT m.tedarikci_id FROM mal_kabulleri m JOIN faturalar f ON f.id = m.fatura_id WHERE f.fatura_no = ?').get(no);
  const ac = async (no) => {
    await page.locator('.fl-ac', { hasText: no }).click();
    return page.getByRole('dialog', { name: new RegExp(`${no} fatura kalemleri`) });
  };
  const sorular = [];
  let yanit = false;
  page.on('dialog', (d) => { sorular.push(d.message()); return yanit ? d.accept() : d.dismiss(); });
  await page.goto(eczam.base + '/mobil/#/faturalar');

  let pencere = await ac('ADLA-E2E');
  const stogaAl = pencere.getByRole('button', { name: 'Stoğa al' });
  await stogaAl.click();
  await expect.poll(() => sorular.length).toBe(1);
  expect(sorular[0]).toContain('Adla Eşleşen Depo');
  expect(sorular[0]).toContain('adla eşleşti, kontrol edin');
  await expect(stogaAl).toBeEnabled();
  expect(kabul('ADLA-E2E')).toBeUndefined();
  yanit = true;
  await stogaAl.click();
  await expect(pencere.getByText('Stoğa alındı')).toBeVisible();
  expect(kabul('ADLA-E2E').tedarikci_id).toBe(depo);
  await page.keyboard.press('Escape');
  await expect(pencere).toBeHidden();

  pencere = await ac('BORCSUZ-E2E');
  await pencere.getByRole('button', { name: 'Stoğa al' }).click();
  const secim = page.getByRole('dialog', { name: 'Tedarikçiyi seçin' });
  await expect(secim.locator('[name="kart"]')).toHaveValue('');
  expect(kabul('BORCSUZ-E2E')).toBeUndefined();
  await secim.getByRole('combobox', { name: 'Tedarikçi', exact: true }).selectOption('yeni');
  await expect(secim.getByLabel('Firma adı')).toHaveValue('Kayıtsız Sentetik Firma');
  await expect(secim.getByLabel('Vergi no')).toHaveValue('9876543210');
  expect(await secim.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await secim.getByRole('button', { name: 'Borcu bu tedarikçiye yaz' }).click();
  await expect(pencere.getByText('Stoğa alındı')).toBeVisible();
  expect(sorular).toHaveLength(2);
  const yeni = db.prepare("SELECT id, vergi_no FROM tedarikciler WHERE firma_adi = 'Kayıtsız Sentetik Firma'").get();
  expect(yeni.vergi_no).toBe('9876543210');
  expect(kabul('BORCSUZ-E2E').tedarikci_id).toBe(yeni.id);
  expect(db.prepare('SELECT tip, tutar FROM tedarikci_hareketleri WHERE tedarikci_id = ?').all(yeni.id).map((h) => ({ ...h }))).toEqual([{ tip: 'fatura', tutar: 110 }]);
});

test('mobilde fatura kalemleri penceresinden satir eklenip silinir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const yanit = await page.request.post(eczam.base + '/api/faturalar/elle', {
    data: { fatura_no: 'EKLE-SIL-E2E', tedarikci_ad: 'Deneme Depo', tarih: '2026-12-10', toplam: 110 }
  });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  db.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar)
    VALUES (?, 1, 'İlk Kalem', 1, 0, 50, 10, 5, 50)`).run(id);

  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator('.fl-ac', { hasText: 'EKLE-SIL-E2E' }).click();
  const pencere = page.getByRole('dialog', { name: /EKLE-SIL-E2E fatura kalemleri/ });
  await expect(pencere).toBeVisible();

  await pencere.getByRole('button', { name: '+ Satır ekle' }).click();
  await pencere.getByLabel('Ürün adı').fill('Yeni Mobil Ürün');
  await pencere.getByLabel('Miktar').fill('3');
  await pencere.getByLabel('Birim fiyat').fill('20');
  await pencere.getByLabel('Tutar', { exact: true }).fill('60');
  await pencere.getByRole('button', { name: 'Kaydet' }).click();

  await expect(pencere.getByText('Yeni Mobil Ürün')).toBeVisible();
  expect(db.prepare('SELECT COUNT(*) AS c FROM fatura_kalemleri WHERE fatura_id = ?').get(id).c).toBe(2);

  const yeniKart = pencere.locator('.ft-kalem-kart', { hasText: 'Yeni Mobil Ürün' });
  await yeniKart.getByRole('button', { name: 'Sil' }).click();
  await expect(pencere.getByText('Yeni Mobil Ürün')).toBeHidden();
  expect(db.prepare('SELECT COUNT(*) AS c FROM fatura_kalemleri WHERE fatura_id = ?').get(id).c).toBe(1);
  expect(await pencere.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('mobilde fatura kalemleri penceresi eşzamanlı düzenleme, bekleyen PUT ve onay kontrol kilidini korur', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const urun = db.prepare("SELECT id, ad, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  db.prepare('UPDATE ilaclar SET alis_fiyati = 55 WHERE id = ?').run(urun.id);
  const yanit = await page.request.post(eczam.base + '/api/faturalar/elle', {
    data: { fatura_no: 'KILIT-E2E', tedarikci_ad: 'Deneme Depo', tarih: '2026-12-10', toplam: 220 }
  });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  db.prepare('UPDATE faturalar SET kdv_haric = 200, kdv = 20 WHERE id = ?').run(id);
  const kalemEkle = db.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, barkod, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id)
    VALUES (?, ?, ?, ?, 2, 0, 50, 10, 10, 100, ?)`);
  kalemEkle.run(id, 1, urun.ad, urun.barkod, urun.id);
  kalemEkle.run(id, 2, `${urun.ad} 2`, urun.barkod, urun.id);

  await page.route(`**/api/faturalar/${id}/kontrol`, (route) =>
    route.fulfill({
      json: {
        maddeler: [{ kod: 'sentetik_uyari', sorun: true, sorun_baslik: 'Sentetik kontrol uyarısı', detay: 'Onay öncesi doğrulayın' }]
      }
    })
  );

  let bekleyenKayitPut = null;
  let bekleyenOnayPut = null;
  let onayPutDeneme = 0;
  await page.route(`**/api/faturalar/${id}`, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    const govde = route.request().postDataJSON();
    if (govde.kalemler) {
      await new Promise((coz) => { bekleyenKayitPut = coz; });
      return route.continue();
    }
    if (govde.onayla) {
      onayPutDeneme += 1;
      if (onayPutDeneme === 1) {
        return route.fulfill({ status: 500, json: { error: 'Geçici onay hatası' } });
      }
      await new Promise((coz) => { bekleyenOnayPut = coz; });
      return route.continue();
    }
    return route.continue();
  });

  await page.goto(eczam.base + '/mobil/#/faturalar');
  const ac = page.locator('.fl-ac', { hasText: 'KILIT-E2E' });
  await ac.click();
  const pencere = page.getByRole('dialog', { name: /KILIT-E2E fatura kalemleri/ });
  await expect(pencere).toBeVisible();

  const kapat = pencere.getByRole('button', { name: 'Kapat' });
  const onayBtn = pencere.getByRole('button', { name: 'Faturayı onayla' });
  const duzenleDugmeleri = pencere.locator('[data-duzenle]');
  await expect(duzenleDugmeleri).toHaveCount(2);

  // 1) Aynı anda iki düzenleme formu açılamaz ve düzenleme sırasında onay engellenir
  await duzenleDugmeleri.nth(0).click();
  await expect(pencere.locator('.ft-kalem-form')).toHaveCount(1);
  await expect(duzenleDugmeleri.nth(1)).toBeDisabled();
  await expect(onayBtn).toBeDisabled();
  await pencere.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(pencere.locator('.ft-kalem-form')).toHaveCount(0);
  await expect(duzenleDugmeleri.nth(0)).toBeFocused();
  await expect(duzenleDugmeleri.nth(1)).toBeEnabled();
  await expect(onayBtn).toBeEnabled();

  // 2) Bekleyen kalem PUT isteği sürerken onay, ikinci form, Kapat ve Escape engellenir
  await duzenleDugmeleri.nth(0).click();
  await pencere.getByLabel('Ürün adı').fill(`${urun.ad} Güncel`);
  await pencere.getByRole('button', { name: 'Kaydet' }).click();
  await expect.poll(() => bekleyenKayitPut).not.toBeNull();
  await expect(pencere.locator('.ft-kalem-form input').first()).toBeDisabled();
  await expect(onayBtn).toBeDisabled();
  await expect(duzenleDugmeleri.nth(1)).toBeDisabled();
  await expect(kapat).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(pencere).toBeVisible();
  await expect(page.locator('dialog.ft-kalem-pencere[open]')).toHaveCount(1);

  bekleyenKayitPut();
  await expect(pencere.locator('.ft-kalem-form')).toHaveCount(0);
  await expect(pencere.getByText(`${urun.ad} Güncel`)).toBeVisible();
  await expect(onayBtn).toBeEnabled();
  await expect(duzenleDugmeleri.nth(0)).toBeEnabled();
  await expect(duzenleDugmeleri.nth(1)).toBeEnabled();
  await expect(kapat).toBeEnabled();

  // 3) Onay kontrol listesi düzenlemeyi engeller; Vazgeç ile terk edilir ve düzenleme geri açılır
  await onayBtn.click();
  const kontrolKutusu = pencere.getByLabel(/Sentetik kontrol uyarısı/);
  const kontrolVazgec = pencere.getByRole('button', { name: 'Vazgeç' });
  const kesinOnay = pencere.getByRole('button', { name: 'Sorunları onaylayıp faturayı onayla' });
  await expect(kontrolKutusu).toBeVisible();
  await expect(kontrolVazgec).toBeVisible();
  await expect(kesinOnay).toBeDisabled();
  await expect(duzenleDugmeleri.nth(0)).toBeDisabled();
  await expect(duzenleDugmeleri.nth(1)).toBeDisabled();

  await kontrolVazgec.click();
  await expect(kontrolKutusu).toHaveCount(0);
  await expect(onayBtn).toBeVisible();
  await expect(onayBtn).toBeFocused();
  await expect(duzenleDugmeleri.nth(0)).toBeEnabled();
  await expect(duzenleDugmeleri.nth(1)).toBeEnabled();

  // 4) Onay PUT hatası sonrası tekrar denenebilir; bekleyen onay PUT kapatmayı engeller, başarı sonrası boşta kapatma ve odak dönüşü korunur
  await onayBtn.click();
  await kontrolKutusu.check();
  await expect(kesinOnay).toBeEnabled();
  await kesinOnay.click();
  await expect(page.getByText('Geçici onay hatası')).toBeVisible();
  await expect(kesinOnay).toBeEnabled();
  await expect(kontrolVazgec).toBeEnabled();
  await expect(duzenleDugmeleri.nth(0)).toBeDisabled();

  await kesinOnay.click();
  await expect.poll(() => bekleyenOnayPut).not.toBeNull();
  await expect(kapat).toBeDisabled();
  await expect(kontrolVazgec).toBeDisabled();
  await expect(duzenleDugmeleri.nth(0)).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(pencere).toBeVisible();

  const listeYenileme = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/faturalar' && r.request().method() === 'GET');
  bekleyenOnayPut();
  await expect(pencere.getByText('Onaylandı')).toBeVisible();
  await listeYenileme;
  await expect(kapat).toBeEnabled();
  expect(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum).toBe('onaylandi');

  await page.keyboard.press('Escape');
  await expect(pencere).toBeHidden();
  await expect(ac).toBeFocused();
  expect(hatalar).toEqual([]);
});

test('iPhone görünümünde PDF fatura eklenir; listede küçük resim, dokununca görüntüleyici açılır', async ({ page, eczam }) => {
  const PDFDocument = require('pdfkit');
  const pdf = await new Promise((coz) => {
    const d = new PDFDocument({ size: 'A4' });
    const parca = [];
    d.on('data', (p) => parca.push(p));
    d.on('end', () => coz(Buffer.concat(parca)));
    d.fontSize(24).text('TELEFON PDF SAYFA 1', 60, 80);
    d.addPage();
    d.fontSize(24).text('TELEFON PDF SAYFA 2', 60, 80);
    d.end();
  });
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await bilgisayarOkusun(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await page.locator('#ft-pdf').setInputFiles({ name: 'fatura.pdf', mimeType: 'application/pdf', buffer: pdf });
  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(2, { timeout: 20000 });
  await expect(page.locator('#ft-gonder')).toContainText('2 sayfa');
  const sayfalar = page.locator('#ft-sayfalar img');
  const ilkSira = await sayfalar.evaluateAll((resimler) => resimler.map((resim) => resim.src));
  expect(ilkSira[0]).not.toBe(ilkSira[1]);
  const onceki = page.getByRole('button', { name: 'Önceye taşı' });
  await expect(onceki).toBeDisabled();
  await page.getByLabel('Taşınacak sayfa').selectOption('1');
  await onceki.click();
  await expect(sayfalar.nth(0)).toHaveAttribute('src', ilkSira[1]);
  await expect(onceki).toBeDisabled();
  const istek = page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/faturalar');
  // Bu akış yapay zekâ okumasını da içerir: belge için dış aktarım onayı verilir
  await page.locator('#ft-secenek > summary').click();
  await page.locator('#ft-dis-okuma').check();
  await page.locator('#ft-gonder').click();
  expect((await istek).postDataJSON().sayfalar).toEqual([ilkSira[1], ilkSira[0]]);
  const satir = page.locator('#ft-son [data-fatura]').first();
  await expect(satir).toContainText('E2E-DEMO');
  await expect.poll(() => satir.locator('img.ft-kucuk').evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  await satir.click();
  const gorucu = page.getByRole('dialog', { name: /E2E-DEMO/ });
  await expect(gorucu).toBeVisible();
  expect(await gorucu.evaluate((el) => el.tagName === 'DIALOG' && el.open && el.matches(':modal'))).toBe(true);
  const kapat = gorucu.getByRole('button', { name: 'Kapat' });
  await expect(kapat).toBeFocused();
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab');
    expect(await gorucu.evaluate((el) => el.contains(globalThis.document.activeElement))).toBe(true);
  }
  await expect(gorucu).toContainText('Sayfa 1 / 2');
  await expect.poll(() => gorucu.locator('img').evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  await gorucu.getByRole('button', { name: 'Sonraki sayfa' }).click();
  await expect(gorucu).toContainText('Sayfa 2 / 2');
  await expect(gorucu.getByRole('button', { name: 'Sonraki sayfa' })).toBeDisabled();
  await expect.poll(() => gorucu.locator('img').evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  const sigdir = await gorucu.locator('.ft-gorucu-alan').evaluate((alan) => {
    const img = alan.querySelector('img');
    const alanKutu = alan.getBoundingClientRect();
    const imgKutu = img.getBoundingClientRect();
    const alanOrta = alanKutu.left + alan.clientWidth / 2;
    const imgOrta = (imgKutu.left + imgKutu.right) / 2;
    return {
      yatayTasma: alan.scrollWidth - alan.clientWidth,
      sayfaTasmasi: globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      ortaFark: Math.abs(imgOrta - alanOrta)
    };
  });
  expect(sigdir.yatayTasma).toBeLessThanOrEqual(1);
  expect(sigdir.sayfaTasmasi).toBe(false);
  expect(sigdir.ortaFark).toBeLessThanOrEqual(1);
  await gorucu.getByRole('button', { name: 'Büyüt' }).click();
  await expect(gorucu.locator('img')).toHaveClass(/buyuk/);
  const buyukOlcum = await gorucu.locator('.ft-gorucu-alan').evaluate((alan) => {
    const img = alan.querySelector('img');
    const maxScroll = alan.scrollWidth - alan.clientWidth;
    alan.scrollLeft = 0;
    const alanKutu = alan.getBoundingClientRect();
    const gorunenSag = alanKutu.left + alan.clientWidth;
    const solKutu = img.getBoundingClientRect();
    alan.scrollLeft = maxScroll;
    const sagKutu = img.getBoundingClientRect();
    return {
      alanGenisligi: alan.clientWidth,
      maxScroll,
      sonScrollLeft: alan.scrollLeft,
      sayfaTasmasi: globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      solFark: Math.abs(solKutu.left - alanKutu.left),
      sagFark: Math.abs(sagKutu.right - gorunenSag)
    };
  });
  expect(buyukOlcum.alanGenisligi).toBeLessThanOrEqual(390);
  expect(buyukOlcum.maxScroll).toBeGreaterThan(0);
  expect(buyukOlcum.sonScrollLeft).toBeGreaterThan(0);
  expect(buyukOlcum.sayfaTasmasi).toBe(false);
  expect(buyukOlcum.solFark).toBeLessThanOrEqual(1);
  expect(buyukOlcum.sagFark).toBeLessThanOrEqual(1);
  await gorucu.getByRole('button', { name: 'Döndür' }).click();
  await expect(gorucu.locator('img')).toHaveAttribute('style', /rotate\(90deg\)/);
  await kapat.click();
  await expect(page.locator('.ft-gorucu')).toHaveCount(0);
  await expect(satir).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(gorucu).toBeVisible();
  await expect(kapat).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(gorucu.getByRole('button', { name: 'Döndür' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.ft-gorucu')).toHaveCount(0);
  await expect(satir).toBeFocused();
  // Bozuk PDF: anlasilir uyari, sayfa eklenmez
  await page.locator('#ft-pdf').setInputFiles({ name: 'bozuk.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 bozuk') });
  await expect(page.getByText('PDF açılamadı')).toBeVisible();
  expect(hatalar).toEqual([]);
});

test('parola korumalı PDF açık bir uyarı verir ve çekilmiş fatura sayfasını korur', async ({ page, eczam }) => {
  const PDFDocument = require('pdfkit');
  const pdf = await new Promise((coz) => {
    const belge = new PDFDocument({ userPassword: 'sentetik-test' });
    const parcalar = [];
    belge.on('data', (parca) => parcalar.push(parca));
    belge.on('end', () => coz(Buffer.concat(parcalar)));
    belge.text('Sentetik deneme faturası');
    belge.end();
  });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const png = await page.evaluate(() => globalThis.document.createElement('canvas').toDataURL('image/png').split(',')[1]);
  await page.locator('#ft-galeri').setInputFiles({ name: 'acik.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  const sayfalar = page.locator('#ft-sayfalar img');
  await expect(sayfalar).toHaveCount(1);
  const onceki = await sayfalar.first().getAttribute('src');
  await page.locator('#ft-pdf').setInputFiles({ name: 'parolali.pdf', mimeType: 'application/pdf', buffer: pdf });
  await expect(page.getByText('PDF parola korumalı. Parolasız bir kopya seçin.')).toBeVisible();
  await expect(sayfalar).toHaveCount(1);
  await expect(sayfalar.first()).toHaveAttribute('src', onceki);
  await expect(page.locator('#ft-gonder')).toBeEnabled();
});

test('telefon şifresiz bağlanır: kod gösterir, bilgisayarda "İzin ver" denince açılır; demo hesabı yok', async ({ page, browser, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.goto(eczam.base + '/mobil/');
  const kod = page.locator('.eslesme-kod');
  await expect(kod).toHaveText(/^\d{3} \d{3}$/);
  await expect(page.locator('#giris-form')).toBeHidden();
  await expect(page.locator('#demo-gir')).toHaveCount(0);
  const telefondaki = (await kod.textContent()).trim();

  const pc = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'tr-TR' });
  const pcSayfa = await pc.newPage();
  await girisYap(pcSayfa.request, eczam);
  await pcSayfa.goto(eczam.base + '/#anasayfa');
  // İstek bildirimdeki düğmeyle açılır
  await pcSayfa.locator('.eslesme-bildirim').getByRole('button', { name: 'Göster' }).click({ timeout: 10000 });
  const pencere = pcSayfa.locator('.modal', { hasText: 'Telefon bağlanmak istiyor' });
  await expect(pencere).toBeVisible({ timeout: 10000 });
  await expect(pencere.locator('.eslesme-pc-kod')).toHaveText(telefondaki);
  await pencere.getByRole('button', { name: 'İzin ver' }).click();

  // Telefon sifre sormadan ozet ekranina gecer
  await expect(page.locator('#giris-form')).toHaveCount(0, { timeout: 10000 });
  await expect(page).toHaveURL(/#\/ozet/);
  // Oturum kapansa da (cerez silinir) telefon anahtariyla yeniden kendisi girer
  await page.context().clearCookies();
  await page.goto(eczam.base + '/mobil/#/ozet');
  await expect(page).toHaveURL(/#\/ozet/, { timeout: 10000 });
  await expect(page.locator('.eslesme-kod')).toHaveCount(0);

  // Bagli telefon "Acik oturumlarim"da gorunur ve kaldirilabilir
  await pcSayfa.evaluate(() => globalThis.document.getElementById('oturumlar-btn').click());
  const oturumlar = pcSayfa.locator('.modal', { hasText: 'Bağlı telefonlar' });
  await expect(oturumlar).toContainText('iPhone');
  await oturumlar.getByRole('button', { name: 'Kaldır' }).click();
  await pcSayfa.getByRole('alertdialog').getByRole('button', { name: 'Telefonu kaldır' }).click();
  await expect(oturumlar.getByRole('button', { name: 'Kaldır' })).toHaveCount(0);
  expect(eczam.veritabani.prepare("SELECT COUNT(*) AS c FROM mobil_cihazlar WHERE durum = 'onaylandi'").get().c).toBe(0);
  await pc.close();
  expect(hatalar).toEqual([]);
});

test('iPhone Fatura Tara listesinde iade ve önceki faturadan bağlanan ürün rozeti görünür', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const id = Number(vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam, belge_tipi) VALUES (1, 'xml', 'okundu', 'Rozet Deposu', 'IADE-77', '2026-12-01', 50, 'iade')").run().lastInsertRowid);
  vt.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, ilac_kaynak) VALUES (?, 1, 'Hafiza urunu', 1, 'hafiza')").run(id);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/faturalar');
  const satir = page.locator('.fl-satir', { hasText: 'IADE-77' });
  await expect(satir.locator('.ft-iade')).toHaveText('İade');
  await expect(satir.locator('.ft-hafiza')).toContainText('1 ürün önceki faturadan');
  await expect(satir).toContainText('−');
});

test('iPhone Fatura Tara sayfasında portre fotoğraf 90° saat yönünde döndürülür ve gönderim verisinde korunur', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
  await bilgisayarOkusun(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const [portre1, portre2] = await page.evaluate(() => {
    const uret = (w, h, ustKirmizi) => {
      const c = globalThis.document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      if (ustKirmizi) {
        ctx.fillStyle = '#ff0000';
        ctx.fillRect(0, 0, w, 40);
      }
      return c.toDataURL('image/png').split(',')[1];
    };
    return [uret(120, 200, true), uret(100, 180, false)];
  });
  await page.locator('#ft-galeri').setInputFiles([
    { name: 'portre-1.png', mimeType: 'image/png', buffer: Buffer.from(portre1, 'base64') },
    { name: 'portre-2.png', mimeType: 'image/png', buffer: Buffer.from(portre2, 'base64') }
  ]);
  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(2);
  const img1 = page.locator('#ft-sayfalar .ft-sayfa').nth(0).locator('img');
  const img2 = page.locator('#ft-sayfalar .ft-sayfa').nth(1).locator('img');
  await expect.poll(() => img1.evaluate((el) => [el.naturalWidth, el.naturalHeight])).toEqual([120, 200]);
  await expect.poll(() => img2.evaluate((el) => [el.naturalWidth, el.naturalHeight])).toEqual([100, 180]);

  const dondur1 = page.getByRole('button', { name: 'Sayfa 1 döndür' });
  await expect(dondur1).toBeVisible();
  const kutu = await dondur1.boundingBox();
  expect(kutu.width).toBeGreaterThanOrEqual(44);
  expect(kutu.height).toBeGreaterThanOrEqual(44);
  expect(kutu.x).toBeGreaterThanOrEqual(0);
  expect(kutu.x + kutu.width).toBeLessThanOrEqual(390);

  await dondur1.click();
  await expect.poll(() => img1.evaluate((el) => [el.naturalWidth, el.naturalHeight])).toEqual([200, 120]);
  await expect.poll(() => img2.evaluate((el) => [el.naturalWidth, el.naturalHeight])).toEqual([100, 180]);

  const istekSozu = page.waitForRequest((req) => req.url().endsWith('/api/faturalar') && req.method() === 'POST');
  // Bu akış yapay zekâ okumasını da içerir: belge için dış aktarım onayı verilir
  await page.locator('#ft-secenek > summary').click();
  await page.locator('#ft-dis-okuma').check();
  await page.locator('#ft-gonder').click();
  const istek = await istekSozu;
  const govde = istek.postDataJSON();
  expect(govde.sayfalar).toHaveLength(2);

  const gonderilen = await page.evaluate(async (sayfalar) => {
    const olc = (src) =>
      new Promise((coz, reddet) => {
        const img = new globalThis.Image();
        img.onload = () => {
          const c = globalThis.document.createElement('canvas');
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const sag = [...ctx.getImageData(c.width - 15, Math.floor(c.height / 2), 1, 1).data];
          const sol = [...ctx.getImageData(15, Math.floor(c.height / 2), 1, 1).data];
          coz({ w: img.naturalWidth, h: img.naturalHeight, sag, sol });
        };
        img.onerror = () => reddet(new Error('Yüklenemedi'));
        img.src = src;
      });
    return Promise.all(sayfalar.map(olc));
  }, govde.sayfalar);

  expect(gonderilen[0].w).toBe(200);
  expect(gonderilen[0].h).toBe(120);
  // Ustteki kirmizi serit 90 derece saat yonunde sag kenara tasinmis olmali
  expect(gonderilen[0].sag[0]).toBeGreaterThan(180);
  expect(gonderilen[0].sag[1]).toBeLessThan(80);
  expect(gonderilen[0].sol[0]).toBeGreaterThan(200);
  expect(gonderilen[0].sol[1]).toBeGreaterThan(200);
  // Ikinci sayfa dondurulmedigi icin ozgun portre boyutunu korumali
  expect(gonderilen[1].w).toBe(100);
  expect(gonderilen[1].h).toBe(180);

  await expect(page.locator('#ft-son')).toContainText('E2E-DEMO');
  expect(hatalar).toEqual([]);
});

test('iPhone Fatura Tara seçilen sayfa aynı oturumda korunur, çıkış yapıp yeniden girilince temizlenir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await expect(page.locator('#ft-gonder')).toBeDisabled();

  const resim = await page.evaluate(() => {
    const tuval = globalThis.document.createElement('canvas');
    tuval.width = 160;
    tuval.height = 90;
    const baglam = tuval.getContext('2d');
    baglam.fillStyle = '#ffffff';
    baglam.fillRect(0, 0, 160, 90);
    baglam.fillStyle = '#000000';
    baglam.fillText('Sentetik Sayfa', 12, 40);
    return tuval.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({
    name: 'sentetik-sayfa.png',
    mimeType: 'image/png',
    buffer: Buffer.from(resim, 'base64')
  });
  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(1);
  const ilkSayfa = page.locator('#ft-sayfalar img').first();
  const ilkSayfaSrc = await ilkSayfa.getAttribute('src');
  expect(ilkSayfaSrc).toMatch(/^data:image\//);
  await expect(page.locator('#ft-gonder')).toBeEnabled();

  await page.locator('#alt-gezinme a[data-sekme="ozet"]').click();
  await expect(page).toHaveURL(/#\/ozet/);
  const faturaTaraLink = page.locator('a.islem[href="#/fatura-tara"]');
  await expect(faturaTaraLink).toBeVisible();
  await faturaTaraLink.click();
  await expect(page).toHaveURL(/#\/fatura-tara/);
  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(1);
  await expect(page.locator('#ft-sayfalar img').first()).toHaveAttribute('src', ilkSayfaSrc);
  await expect(page.locator('#ft-gonder')).toBeEnabled();

  await page.getByRole('link', { name: 'Ana Sayfa' }).click(); // profil ana sayfadan açılır
  await page.getByRole('link', { name: 'Profil' }).click();
  await expect(page).toHaveURL(/#\/profil/);
  await page.getByRole('button', { name: 'Çıkış yap' }).click();

  await expect(page).toHaveURL(/#\/giris/);
  await expect(page.locator('#giris-form')).toBeVisible();
  await page.getByLabel('Kullanıcı adı').fill('admin');
  await page.getByLabel('Şifre').fill(eczam.sifre);
  await page.getByRole('button', { name: 'Giriş Yap' }).click();
  await expect(page).toHaveURL(/#\/ozet/);

  await expect(faturaTaraLink).toBeVisible();
  await faturaTaraLink.click();
  await expect(page).toHaveURL(/#\/fatura-tara/);
  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(0);
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(0);
  await expect(page.locator('#ft-gonder')).toBeDisabled();
  await expect(page.locator('#ft-gonder')).toHaveText('Gönder');
  expect(hatalar).toEqual([]);
});

test('iPhone Fatura Tara karekodlu ilk fotoğraf silinince kalan sayfa eski karekodla gönderilmez', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');

  const qrMetni = JSON.stringify({
    vkntckn: '1234567890',
    no: 'QR2026000000001',
    ettn: '11111111-1111-1111-1111-111111111111'
  });
  await page.evaluate((metin) => {
    globalThis.__qrOkumaSayisi = 0;
    const coz = async () => {
      globalThis.__qrOkumaSayisi += 1;
      if (globalThis.__qrOkumaSayisi === 1) return { getText: () => metin };
      throw new Error('Karekod yok');
    };
    if (globalThis.ZXing?.BrowserMultiFormatReader?.prototype) {
      globalThis.ZXing.BrowserMultiFormatReader.prototype.decodeFromImageUrl = coz;
    } else {
      globalThis.ZXing = {
        DecodeHintType: { POSSIBLE_FORMATS: 2, TRY_HARDER: 3 },
        BarcodeFormat: { QR_CODE: 11 },
        BrowserMultiFormatReader: class {
          decodeFromImageUrl() {
            return coz();
          }
        }
      };
    }
  }, qrMetni);

  const [ilkFoto, ikinciFoto] = await page.evaluate(() => {
    const uret = (w, h, zemin, kutu) => {
      const tuval = globalThis.document.createElement('canvas');
      tuval.width = w;
      tuval.height = h;
      const baglam = tuval.getContext('2d');
      baglam.fillStyle = zemin;
      baglam.fillRect(0, 0, w, h);
      baglam.fillStyle = kutu;
      baglam.fillRect(10, 10, 40, 40);
      return tuval.toDataURL('image/png').split(',')[1];
    };
    return [uret(160, 90, '#ffffff', '#000000'), uret(160, 120, '#f4f4f4', '#333333')];
  });

  await page.locator('#ft-galeri').setInputFiles([
    { name: 'qrli-sayfa.png', mimeType: 'image/png', buffer: Buffer.from(ilkFoto, 'base64') },
    { name: 'kalan-sayfa.png', mimeType: 'image/png', buffer: Buffer.from(ikinciFoto, 'base64') }
  ]);

  const sayfalar = page.locator('#ft-sayfalar img');
  await expect(sayfalar).toHaveCount(2);
  await expect(page.locator('#ft-qr')).toContainText('Fatura karekodu okundu');
  expect(await page.evaluate(() => globalThis.__qrOkumaSayisi)).toBe(1);
  const ilkSrc = await sayfalar.nth(0).getAttribute('src');
  const kalanSrc = await sayfalar.nth(1).getAttribute('src');

  await page.getByRole('button', { name: 'Sayfa 1 döndür' }).click();
  await expect(sayfalar.nth(0)).not.toHaveAttribute('src', ilkSrc);
  await expect(page.locator('#ft-qr')).toContainText('Fatura karekodu okundu');

  await page.getByRole('button', { name: 'Sayfa 1 sil' }).click();
  await expect(sayfalar).toHaveCount(1);
  await expect(sayfalar.first()).toHaveAttribute('src', kalanSrc);
  await expect(page.locator('#ft-qr')).not.toContainText('Fatura karekodu okundu');
  await expect(page.locator('#ft-qr-tara')).toBeVisible();

  let gonderilenGovde = null;
  await page.route('**/api/faturalar', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    gonderilenGovde = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: 999, durum: 'bekliyor' } });
  });

  await page.locator('#ft-gonder').click();
  await expect.poll(() => gonderilenGovde).not.toBeNull();
  expect(gonderilenGovde.sayfalar).toEqual([kalanSrc]);
  expect(gonderilenGovde.qr ?? null).toBeNull();
  await expect(sayfalar).toHaveCount(0);
  expect(hatalar).toEqual([]);
});

test('iPhone Fatura Tara görüntüleyicide yüklenemeyen sayfa hata verir ve tekrar deneme ile açılır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await bilgisayarOkusun(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const [sayfa1, sayfa2] = await page.evaluate(() => {
    const uret = (etiket, zemin) => {
      const c = globalThis.document.createElement('canvas');
      c.width = 160;
      c.height = 120;
      const ctx = c.getContext('2d');
      ctx.fillStyle = zemin;
      ctx.fillRect(0, 0, 160, 120);
      ctx.fillStyle = '#111';
      ctx.fillText(etiket, 16, 60);
      return c.toDataURL('image/png').split(',')[1];
    };
    return [uret('Sayfa 1', '#ffffff'), uret('Sayfa 2', '#f0f6ff')];
  });
  await page.locator('#ft-galeri').setInputFiles([
    { name: 'sayfa-1.png', mimeType: 'image/png', buffer: Buffer.from(sayfa1, 'base64') },
    { name: 'sayfa-2.png', mimeType: 'image/png', buffer: Buffer.from(sayfa2, 'base64') }
  ]);
  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(2);
  // Bu akış yapay zekâ okumasını da içerir: belge için dış aktarım onayı verilir
  await page.locator('#ft-secenek > summary').click();
  await page.locator('#ft-dis-okuma').check();
  await page.locator('#ft-gonder').click();
  const satir = page.locator('#ft-son [data-fatura]').first();
  await expect(satir).toContainText('E2E-DEMO');
  await expect.poll(() => satir.locator('img.ft-kucuk').evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);

  const sayfa2Istekleri = [];
  await page.route('**/api/faturalar/*/sayfa/2*', async (route) => {
    sayfa2Istekleri.push(route.request().url());
    if (sayfa2Istekleri.length === 1) return route.abort('failed');
    await route.continue();
  });

  await satir.click();
  const gorucu = page.getByRole('dialog', { name: /E2E-DEMO/ });
  await expect(gorucu).toBeVisible();
  await expect(gorucu).toContainText('Sayfa 1 / 2');
  await expect.poll(() => gorucu.locator('img').evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  await expect(gorucu.getByRole('alert')).toBeHidden();

  await gorucu.getByRole('button', { name: 'Sonraki sayfa' }).click();
  await expect(gorucu).toContainText('Sayfa 2 / 2');
  const hata = gorucu.getByRole('alert');
  await expect(hata).toBeVisible();
  await expect(hata).toContainText('Sayfa yüklenemedi');
  await expect(gorucu.locator('img')).toBeHidden();
  const tekrar = gorucu.getByRole('button', { name: 'Tekrar dene' });
  await expect(tekrar).toBeVisible();

  // Buyut/dondur mevcut hata durumunu sifirlamaz ve gereksiz istek atmaz
  await gorucu.getByRole('button', { name: 'Büyüt' }).click();
  await gorucu.getByRole('button', { name: 'Döndür' }).click();
  await expect(hata).toBeVisible();
  expect(sayfa2Istekleri).toHaveLength(1);

  await tekrar.click();
  await expect(hata).toBeHidden();
  await expect(gorucu).toContainText('Sayfa 2 / 2');
  await expect(gorucu.locator('img')).toBeVisible();
  await expect.poll(() => gorucu.locator('img').evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  expect(sayfa2Istekleri).toHaveLength(2);
  expect(sayfa2Istekleri[0]).not.toContain('deneme=');
  expect(sayfa2Istekleri[1]).toContain('deneme=');

  await page.keyboard.press('Escape');
  await expect(page.locator('.ft-gorucu')).toHaveCount(0);
  await expect(satir).toBeFocused();
  expect(hatalar).toEqual([]);
});

test('iPhone fatura kalemleri penceresi geçici hatada aynı pencerede tekrar deneme ile yüklenir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const urun = db.prepare("SELECT id, ad, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  db.prepare('UPDATE ilaclar SET alis_fiyati = 20 WHERE id = ?').run(urun.id);
  const yanit = await page.request.post(eczam.base + '/api/faturalar/elle', {
    data: { fatura_no: 'TEKRAR-E2E', tedarikci_ad: 'Deneme Depo' }
  });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  const kalemEkle = db.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, barkod, miktar, birim_fiyat, tutar, kdv_orani, kdv_tutari, ilac_id)
    VALUES (?, ?, ?, ?, 1, 20, 20, 0, 0, ?)`);
  kalemEkle.run(id, 1, urun.ad, '1234567890128', urun.id);
  kalemEkle.run(id, 2, 'Tekrar deneme ürünü', null, null);

  let detayIstegi = 0;
  await page.route(`**/api/faturalar/${id}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    detayIstegi += 1;
    if (detayIstegi === 1) {
      return route.fulfill({ status: 503, json: { error: 'Geçici bağlantı hatası' } });
    }
    await route.continue();
  });

  await page.goto(eczam.base + '/mobil/#/faturalar');
  const ac = page.locator('.fl-ac', { hasText: 'TEKRAR-E2E' });
  await ac.click();
  const pencere = page.getByRole('dialog', { name: /TEKRAR-E2E fatura kalemleri/ });
  await expect(pencere).toBeVisible();
  await expect(pencere.getByRole('status')).toContainText('Geçici bağlantı hatası');
  await expect(pencere.locator('.ft-kalem-kart')).toHaveCount(0);
  await expect(pencere.getByLabel('Yalnız kontrol gerekenler')).toBeHidden();

  const tekrar = pencere.getByRole('button', { name: 'Tekrar dene' });
  await expect(tekrar).toBeVisible();
  const kutu = await tekrar.boundingBox();
  expect(kutu.width).toBeGreaterThanOrEqual(44);
  expect(kutu.height).toBeGreaterThanOrEqual(44);
  expect(await pencere.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  await tekrar.focus();
  await page.keyboard.press('Enter');
  await expect(tekrar).toBeHidden();
  await expect(pencere.locator('.ft-kalem-kart')).toHaveCount(2);
  await expect(pencere.getByRole('status')).toContainText('2 kalem');
  await expect(pencere.getByRole('button', { name: 'Kapat' })).toBeFocused();
  expect(detayIstegi).toBe(2);

  await pencere.getByLabel('Yalnız kontrol gerekenler').check();
  await expect(pencere.locator('.ft-kalem-kart:visible')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(pencere).toBeHidden();
  await expect(ac).toBeFocused();
  expect(hatalar).toEqual([]);
});

test('Fatura Tara elle karekod kamerası geç açılırsa eski başlatma kapatılır, mükerrer açılmaz ve taslak korunur', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');

  await page.evaluate(() => {
    globalThis.__qrKameraKayitlari = [];
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => ({ getVideoTracks: () => [] }) }
    });
    const DecodeHintType = globalThis.ZXing?.DecodeHintType || { POSSIBLE_FORMATS: 2, TRY_HARDER: 3 };
    const BarcodeFormat = globalThis.ZXing?.BarcodeFormat || { EAN_13: 7, EAN_8: 6, CODE_128: 4, QR_CODE: 11, DATA_MATRIX: 5 };
    class SahteOkuyucu {
      constructor() {
        this._kayit = null;
      }
      decodeFromImageUrl() {
        return Promise.reject(new Error('Karekod yok'));
      }
      decodeFromConstraints(_kisitlar, _video, geriCagirim) {
        const kayit = { geriCagirim, resetSayisi: 0, coz: null };
        this._kayit = kayit;
        globalThis.__qrKameraKayitlari.push(kayit);
        return new Promise((coz) => {
          kayit.coz = coz;
        });
      }
      reset() {
        if (this._kayit) this._kayit.resetSayisi += 1;
      }
    }
    globalThis.ZXing = { DecodeHintType, BarcodeFormat, BrowserMultiFormatReader: SahteOkuyucu };
  });

  const foto = await page.evaluate(() => {
    const tuval = globalThis.document.createElement('canvas');
    tuval.width = 160;
    tuval.height = 120;
    const baglam = tuval.getContext('2d');
    baglam.fillStyle = '#ffffff';
    baglam.fillRect(0, 0, 160, 120);
    baglam.fillStyle = '#111111';
    baglam.fillRect(16, 16, 48, 48);
    return tuval.toDataURL('image/png').split(',')[1];
  });

  await page.locator('#ft-galeri').setInputFiles({
    name: 'fatura-sayfa.png',
    mimeType: 'image/png',
    buffer: Buffer.from(foto, 'base64')
  });
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  const ilkSayfaSrc = await page.locator('#ft-sayfalar img').first().getAttribute('src');
  const qrDugme = page.locator('#ft-qr-tara');
  await expect(qrDugme).toBeVisible();

  // Bekleyen baslatma sirasinda ikinci tiklama mukerrer kamera acmaz; ekran degisince eski baslatma durdurulur
  await qrDugme.click();
  await expect.poll(() => page.evaluate(() => globalThis.__qrKameraKayitlari.length)).toBe(1);
  await qrDugme.click();
  expect(await page.evaluate(() => globalThis.__qrKameraKayitlari.length)).toBe(1);

  await page.evaluate(() => { globalThis.location.hash = '#/hizli-satis'; });
  await expect(page.locator('#ua-ara')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/fatura-tara'; });
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  await expect(page.locator('#ft-sayfalar img').first()).toHaveAttribute('src', ilkSayfaSrc);
  await expect(qrDugme).toBeVisible();

  const bayatQr = JSON.stringify({ vkntckn: '1111111111', no: 'BAYAT2026000001' });
  await page.evaluate((metin) => {
    const kayit = globalThis.__qrKameraKayitlari[0];
    kayit.geriCagirim({ getText: () => metin });
    kayit.coz();
  }, bayatQr);
  await expect.poll(() => page.evaluate(() => globalThis.__qrKameraKayitlari[0].resetSayisi)).toBeGreaterThanOrEqual(1);
  await expect(page.locator('#ft-qr')).not.toContainText('Fatura karekodu okundu');
  await expect(qrDugme).toBeVisible();

  // kameraBaslat cozulmeden once karekod kabul edilirse gec gelen geri cagirim yok sayilir ve donen durdurma cagrilir
  await qrDugme.click();
  await expect.poll(() => page.evaluate(() => globalThis.__qrKameraKayitlari.length)).toBe(2);
  await qrDugme.click();
  expect(await page.evaluate(() => globalThis.__qrKameraKayitlari.length)).toBe(2);

  const kabulQr = JSON.stringify({ vkntckn: '2222222222', no: 'KABUL2026000001' });
  const gecQr = JSON.stringify({ vkntckn: '3333333333', no: 'GEC202600000002' });
  await page.evaluate(({ ilk, ikinci }) => {
    const kayit = globalThis.__qrKameraKayitlari[1];
    kayit.geriCagirim({ getText: () => ilk });
    kayit.geriCagirim({ getText: () => ikinci });
    kayit.coz();
  }, { ilk: kabulQr, ikinci: gecQr });

  await expect(page.locator('#ft-qr')).toContainText('Fatura karekodu okundu');
  await expect(page.locator('#ft-kamera')).toBeHidden();
  await expect.poll(() => page.evaluate(() => globalThis.__qrKameraKayitlari[1].resetSayisi)).toBe(1);

  let gonderilenGovde = null;
  await page.route('**/api/faturalar', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    gonderilenGovde = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: 998, durum: 'bekliyor' } });
  });

  await page.locator('#ft-gonder').click();
  await expect.poll(() => gonderilenGovde).not.toBeNull();
  expect(gonderilenGovde.sayfalar).toEqual([ilkSayfaSrc]);
  expect(gonderilenGovde.qr).toBe(kabulQr);
  expect(hatalar).toEqual([]);
});

test('iPhone Fatura Tara fotoğraf hazırlanırken başka ekrana gidip dönülünce taslak korunur ve yeni görünüm yenilenir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');

  const [resim1, resim2] = await page.evaluate(() => {
    const uret = (etiket, zemin) => {
      const tuval = globalThis.document.createElement('canvas');
      tuval.width = 160;
      tuval.height = 90;
      const baglam = tuval.getContext('2d');
      baglam.fillStyle = zemin;
      baglam.fillRect(0, 0, 160, 90);
      baglam.fillStyle = '#000000';
      baglam.fillText(etiket, 12, 40);
      return tuval.toDataURL('image/png').split(',')[1];
    };
    return [uret('Gecikmeli 1', '#ffffff'), uret('Gecikmeli 2', '#f0f6ff')];
  });

  await page.evaluate(() => {
    const ozgun = globalThis.createImageBitmap.bind(globalThis);
    globalThis.__bitmapBekleyenler = [];
    globalThis.createImageBitmap = (...args) =>
      new Promise((coz, reddet) => {
        globalThis.__bitmapBekleyenler.push(() => ozgun(...args).then(coz, reddet));
      });
  });

  await page.locator('#ft-galeri').setInputFiles({
    name: 'gecikmeli-1.png',
    mimeType: 'image/png',
    buffer: Buffer.from(resim1, 'base64')
  });
  await expect.poll(() => page.evaluate(() => globalThis.__bitmapBekleyenler.length)).toBe(1);
  await expect(page.locator('#ft-galeri')).toBeDisabled();
  await expect(page.locator('#ft-gonder')).toBeDisabled();

  // Hazırlık sürerken başka ekrana geç ve bitmap o ekrandayken tamamlansın
  await page.locator('#alt-gezinme a[data-sekme="ozet"]').click();
  await expect(page).toHaveURL(/#\/ozet/);
  await page.evaluate(async () => {
    await globalThis.__bitmapBekleyenler.shift()();
    await new Promise((coz) => globalThis.setTimeout(coz, 0));
  });

  const faturaTaraLink = page.locator('a.islem[href="#/fatura-tara"]');
  await expect(faturaTaraLink).toBeVisible();
  await faturaTaraLink.click();
  await expect(page).toHaveURL(/#\/fatura-tara/);
  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(1);
  await expect(page.locator('#ft-gonder')).toBeEnabled();
  await expect(page.locator('#ft-gonder')).toContainText('1 sayfa');

  // İkinci fotoğraf hazırlanırken gidip hemen geri dön: yeni ekranda paralel ekleme kilitli kalır, bitince görünüm yenilenir
  await page.locator('#ft-galeri').setInputFiles({
    name: 'gecikmeli-2.png',
    mimeType: 'image/png',
    buffer: Buffer.from(resim2, 'base64')
  });
  await expect.poll(() => page.evaluate(() => globalThis.__bitmapBekleyenler.length)).toBe(1);

  await page.locator('#alt-gezinme a[data-sekme="ozet"]').click();
  await expect(page).toHaveURL(/#\/ozet/);
  await expect(faturaTaraLink).toBeVisible();
  await faturaTaraLink.click();
  await expect(page).toHaveURL(/#\/fatura-tara/);

  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(1);
  await expect(page.locator('#ft-galeri')).toBeDisabled();
  await expect(page.locator('#ft-pdf')).toBeDisabled();
  await expect(page.locator('#ft-gonder')).toBeDisabled();

  await page.evaluate(() => globalThis.__bitmapBekleyenler.shift()());
  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(2);
  await expect(page.locator('#ft-galeri')).toBeEnabled();
  await expect(page.locator('#ft-pdf')).toBeEnabled();
  await expect(page.locator('#ft-gonder')).toBeEnabled();
  await expect(page.locator('#ft-gonder')).toContainText('2 sayfa');
  expect(hatalar).toEqual([]);
});

test('iPhone Fatura Tara fotoğraf döndürülürken başka ekrana gidip dönülünce gönder kilitli kalır ve dönen fotoğraf kullanılır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');

  const portre = await page.evaluate(() => {
    const tuval = globalThis.document.createElement('canvas');
    tuval.width = 120;
    tuval.height = 200;
    const baglam = tuval.getContext('2d');
    baglam.fillStyle = '#ffffff';
    baglam.fillRect(0, 0, 120, 200);
    baglam.fillStyle = '#ff0000';
    baglam.fillRect(0, 0, 120, 40);
    return tuval.toDataURL('image/png').split(',')[1];
  });

  await page.locator('#ft-galeri').setInputFiles({
    name: 'gecikmeli-dondur.png',
    mimeType: 'image/png',
    buffer: Buffer.from(portre, 'base64')
  });

  const sayfaImg = page.locator('#ft-sayfalar img').first();
  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(1);
  await expect(page.locator('#ft-gonder')).toBeEnabled();
  await expect.poll(() => sayfaImg.evaluate((el) => [el.naturalWidth, el.naturalHeight])).toEqual([120, 200]);
  const ilkSrc = await sayfaImg.getAttribute('src');
  expect(ilkSrc).toMatch(/^data:image\//);

  await page.evaluate((hedefSrc) => {
    const OzgunImage = globalThis.Image;
    globalThis.__dondurmeBekleyenler = [];
    globalThis.Image = function (...args) {
      const img = new OzgunImage(...args);
      const ozgunSrc = Object.getOwnPropertyDescriptor(globalThis.HTMLImageElement.prototype, 'src');
      Object.defineProperty(img, 'src', {
        configurable: true,
        get() {
          return ozgunSrc.get.call(img);
        },
        set(deger) {
          if (deger === hedefSrc) {
            globalThis.Image = OzgunImage;
            globalThis.__dondurmeBekleyenler.push(() => {
              ozgunSrc.set.call(img, deger);
            });
            return;
          }
          ozgunSrc.set.call(img, deger);
        }
      });
      return img;
    };
    globalThis.Image.prototype = OzgunImage.prototype;
  }, ilkSrc);

  await page.getByRole('button', { name: 'Sayfa 1 döndür' }).click();
  await expect.poll(() => page.evaluate(() => globalThis.__dondurmeBekleyenler.length)).toBe(1);
  await expect(page.locator('#ft-gonder')).toBeDisabled();

  // Döndürme sürerken başka ekrana gidip aynı oturumda geri dön
  await page.locator('#alt-gezinme a[data-sekme="ozet"]').click();
  await expect(page).toHaveURL(/#\/ozet/);
  const faturaTaraLink = page.locator('a.islem[href="#/fatura-tara"]');
  await expect(faturaTaraLink).toBeVisible();
  await faturaTaraLink.click();
  await expect(page).toHaveURL(/#\/fatura-tara/);

  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(1);
  await expect(sayfaImg).toHaveAttribute('src', ilkSrc);
  await expect(page.locator('#ft-gonder')).toBeDisabled();

  // Döndürme tamamlanınca yeni görünüm yenilenir, gönder açılır ve dönen fotoğraf gönderilir
  await page.evaluate(() => globalThis.__dondurmeBekleyenler.shift()());
  await expect(sayfaImg).not.toHaveAttribute('src', ilkSrc);
  await expect.poll(() => sayfaImg.evaluate((el) => [el.naturalWidth, el.naturalHeight])).toEqual([200, 120]);
  await expect(page.locator('#ft-gonder')).toBeEnabled();
  const donmusSrc = await sayfaImg.getAttribute('src');
  expect(donmusSrc).toMatch(/^data:image\//);
  expect(donmusSrc).not.toBe(ilkSrc);

  let gonderilenGovde = null;
  await page.route('**/api/faturalar', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    gonderilenGovde = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: 997, durum: 'bekliyor' } });
  });

  await page.locator('#ft-gonder').click();
  await expect.poll(() => gonderilenGovde).not.toBeNull();
  expect(gonderilenGovde.sayfalar).toEqual([donmusSrc]);
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(0);
  expect(hatalar).toEqual([]);
});

test('iPhone Fatura Tara döndürme sürerken döndürme/silme/sıra kilitlenir, geri dönüşte korunur ve başarı/hatada açılır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');

  const [portre1, portre2] = await page.evaluate(() => {
    const uret = (w, h, serit) => {
      const tuval = globalThis.document.createElement('canvas');
      tuval.width = w;
      tuval.height = h;
      const baglam = tuval.getContext('2d');
      baglam.fillStyle = '#ffffff';
      baglam.fillRect(0, 0, w, h);
      baglam.fillStyle = serit;
      baglam.fillRect(0, 0, w, 36);
      return tuval.toDataURL('image/png').split(',')[1];
    };
    return [uret(120, 200, '#ff0000'), uret(100, 180, '#0055ff')];
  });

  await page.locator('#ft-galeri').setInputFiles([
    { name: 'sentetik-1.png', mimeType: 'image/png', buffer: Buffer.from(portre1, 'base64') },
    { name: 'sentetik-2.png', mimeType: 'image/png', buffer: Buffer.from(portre2, 'base64') }
  ]);

  const sayfalar = page.locator('#ft-sayfalar img');
  await expect(sayfalar).toHaveCount(2);
  await expect.poll(() => sayfalar.nth(0).evaluate((el) => [el.naturalWidth, el.naturalHeight])).toEqual([120, 200]);
  await expect.poll(() => sayfalar.nth(1).evaluate((el) => [el.naturalWidth, el.naturalHeight])).toEqual([100, 180]);
  const ilk1Src = await sayfalar.nth(0).getAttribute('src');
  const ilk2Src = await sayfalar.nth(1).getAttribute('src');

  const kilitliKontrolEt = async () => {
    await expect(page.getByRole('button', { name: 'Sayfa 1 döndür' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Sayfa 1 sil' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Sayfa 2 döndür' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Sayfa 2 sil' })).toBeDisabled();
    await expect(page.getByLabel('Taşınacak sayfa')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Önceye taşı' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Sonraya taşı' })).toBeDisabled();
    await expect(page.locator('#ft-gonder')).toBeDisabled();
  };
  const acikKontrolEt = async () => {
    await expect(page.getByRole('button', { name: 'Sayfa 1 döndür' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Sayfa 1 sil' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Sayfa 2 döndür' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Sayfa 2 sil' })).toBeEnabled();
    await expect(page.getByLabel('Taşınacak sayfa')).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Önceye taşı' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Sonraya taşı' })).toBeEnabled();
    await expect(page.locator('#ft-gonder')).toBeEnabled();
  };
  const dondurmeyiYakala = async (hedefSrc) => {
    await page.evaluate((src) => {
      const OzgunImage = globalThis.Image;
      globalThis.__dondurmeBekleyenler = [];
      globalThis.Image = function (...args) {
        const img = new OzgunImage(...args);
        const ozgunSrc = Object.getOwnPropertyDescriptor(globalThis.HTMLImageElement.prototype, 'src');
        Object.defineProperty(img, 'src', {
          configurable: true,
          get() {
            return ozgunSrc.get.call(img);
          },
          set(deger) {
            if (deger === src) {
              globalThis.Image = OzgunImage;
              globalThis.__dondurmeBekleyenler.push({
                tamamla: () => ozgunSrc.set.call(img, deger),
                boz: () => img.onerror?.(new globalThis.Event('error'))
              });
              return;
            }
            ozgunSrc.set.call(img, deger);
          }
        });
        return img;
      };
      globalThis.Image.prototype = OzgunImage.prototype;
    }, hedefSrc);
  };

  await acikKontrolEt();

  // 1) İkinci sayfa döndürülürken tüm döndürme/silme/sıra ve gönderim kontrolleri kilitlenir
  await dondurmeyiYakala(ilk2Src);
  await page.getByRole('button', { name: 'Sayfa 2 döndür' }).click();
  await expect.poll(() => page.evaluate(() => globalThis.__dondurmeBekleyenler.length)).toBe(1);
  await kilitliKontrolEt();

  // 2) Başka ekrana gidip aynı oturumda dönülünce kilit yeni ekranda görünür, ikinci döndürme veya silme başlayamaz
  await page.locator('#alt-gezinme a[data-sekme="ozet"]').click();
  await expect(page).toHaveURL(/#\/ozet/);
  const faturaTaraLink = page.locator('a.islem[href="#/fatura-tara"]');
  await expect(faturaTaraLink).toBeVisible();
  await faturaTaraLink.click();
  await expect(page).toHaveURL(/#\/fatura-tara/);
  await expect(sayfalar).toHaveCount(2);
  await expect(sayfalar.nth(0)).toHaveAttribute('src', ilk1Src);
  await expect(sayfalar.nth(1)).toHaveAttribute('src', ilk2Src);
  await kilitliKontrolEt();
  expect(await page.evaluate(() => globalThis.__dondurmeBekleyenler.length)).toBe(1);

  // 3) Döndürme başarıyla bitince ikinci sayfa güncellenir ve tüm kontroller açılır
  await page.evaluate(() => globalThis.__dondurmeBekleyenler.shift().tamamla());
  await expect(sayfalar.nth(1)).not.toHaveAttribute('src', ilk2Src);
  await expect.poll(() => sayfalar.nth(1).evaluate((el) => [el.naturalWidth, el.naturalHeight])).toEqual([180, 100]);
  await expect(sayfalar.nth(0)).toHaveAttribute('src', ilk1Src);
  const donmus2Src = await sayfalar.nth(1).getAttribute('src');
  await acikKontrolEt();

  // 4) Döndürme hata ile biterse uyarı gösterilir, taslak korunur ve kilit açılır
  await dondurmeyiYakala(ilk1Src);
  await page.getByRole('button', { name: 'Sayfa 1 döndür' }).click();
  await expect.poll(() => page.evaluate(() => globalThis.__dondurmeBekleyenler.length)).toBe(1);
  await kilitliKontrolEt();

  await page.evaluate(() => globalThis.__dondurmeBekleyenler.shift().boz());
  await expect(page.getByText('Sayfa döndürülemedi')).toBeVisible();
  await expect(sayfalar.nth(0)).toHaveAttribute('src', ilk1Src);
  await expect(sayfalar.nth(1)).toHaveAttribute('src', donmus2Src);
  await acikKontrolEt();

  // 5) Normal çok sayfa sıralama (odak), silme ve gönderim akışı korunur
  const secim = page.getByLabel('Taşınacak sayfa');
  await secim.selectOption('1');
  await expect(page.getByRole('button', { name: 'Önceye taşı' })).toBeEnabled();
  await page.getByRole('button', { name: 'Önceye taşı' }).click();
  await expect(page.getByRole('button', { name: 'Önceye taşı' })).toBeDisabled();
  await expect(secim).toBeFocused();
  await expect(sayfalar.nth(0)).toHaveAttribute('src', donmus2Src);
  await expect(sayfalar.nth(1)).toHaveAttribute('src', ilk1Src);

  await page.getByRole('button', { name: 'Sayfa 2 sil' }).click();
  await expect(sayfalar).toHaveCount(1);
  await expect(sayfalar.nth(0)).toHaveAttribute('src', donmus2Src);

  let gonderilenGovde = null;
  await page.route('**/api/faturalar', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    gonderilenGovde = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: 996, durum: 'bekliyor' } });
  });

  await page.locator('#ft-gonder').click();
  await expect.poll(() => gonderilenGovde).not.toBeNull();
  expect(gonderilenGovde.sayfalar).toEqual([donmus2Src]);
  await expect(sayfalar).toHaveCount(0);
  expect(hatalar).toEqual([]);
});

test('Hızlı Satış barkod kamerası geç açılırsa veya ekran değişirse kapatılır, eski okuma/sorgu sepete eklenmez ve aktif tekilleştirme korunur', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const urun = eczam.veritabani
    .prepare("SELECT id, ad, barkod FROM ilaclar WHERE barkod IS NOT NULL AND TRIM(barkod) != '' ORDER BY CASE WHEN ad LIKE 'Parol%' THEN 0 ELSE 1 END, id LIMIT 1")
    .get();
  expect(urun).toBeTruthy();
  const bilinmeyenBarkod = '8690000000000';

  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  await expect(page.locator('#ua-kamera')).toBeVisible();

  await page.evaluate(() => {
    globalThis.__uaKameraKayitlari = [];
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => ({ getVideoTracks: () => [] }) }
    });
    const DecodeHintType = globalThis.ZXing?.DecodeHintType || { POSSIBLE_FORMATS: 2, TRY_HARDER: 3 };
    const BarcodeFormat = globalThis.ZXing?.BarcodeFormat || { EAN_13: 7, EAN_8: 6, CODE_128: 4, QR_CODE: 11, DATA_MATRIX: 5 };
    class SahteOkuyucu {
      constructor() {
        this._kayit = null;
      }
      decodeFromConstraints(_kisitlar, _video, geriCagirim) {
        const kayit = { geriCagirim, resetSayisi: 0, coz: null };
        this._kayit = kayit;
        globalThis.__uaKameraKayitlari.push(kayit);
        return new Promise((coz) => {
          kayit.coz = coz;
        });
      }
      reset() {
        if (this._kayit) this._kayit.resetSayisi += 1;
      }
    }
    globalThis.ZXing = { DecodeHintType, BarcodeFormat, BrowserMultiFormatReader: SahteOkuyucu };
  });

  let barkodIstekSayisi = 0;
  let sorgulariBeklet = false;
  const bekleyenSorgular = [];
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = req.url();
    const govde = req.postData() || '';
    const eslesti = [urun.barkod, bilinmeyenBarkod].some((kod) => url.includes(kod) || govde.includes(kod));
    if (!eslesti) return route.continue();
    barkodIstekSayisi += 1;
    if (!sorgulariBeklet) return route.continue();
    await new Promise((coz) => bekleyenSorgular.push(coz));
    await route.continue();
  });

  const kamBtn = page.locator('#ua-kamera');
  const kamKutu = page.locator('#ua-kutu');
  const sepet = page.locator('#hs-sepet');

  // 1) Açılış beklerken ikinci tıklama kamerayı kapatır, mükerrer açmaz; geç açılan oturum hemen durdurulur
  await kamBtn.click();
  await expect.poll(() => page.evaluate(() => globalThis.__uaKameraKayitlari.length)).toBe(1);
  await expect(kamKutu).toHaveJSProperty('hidden', false);

  await kamBtn.click();
  await expect(kamKutu).toBeHidden();
  expect(await page.evaluate(() => globalThis.__uaKameraKayitlari.length)).toBe(1);

  await page.evaluate((kod) => {
    const kayit = globalThis.__uaKameraKayitlari[0];
    kayit.coz();
    kayit.geriCagirim({ getText: () => kod });
  }, urun.barkod);
  await expect.poll(() => page.evaluate(() => globalThis.__uaKameraKayitlari[0].resetSayisi)).toBe(1);
  await page.evaluate(() => new Promise((coz) => globalThis.setTimeout(coz, 0)));
  expect(barkodIstekSayisi).toBe(0);
  await expect(sepet).toContainText('Sepet boş');

  // 2) Açılış beklerken ekran değişip dönülünce geç açılan oturum durdurulur ve eski callback yok sayılır
  await kamBtn.click();
  await expect.poll(() => page.evaluate(() => globalThis.__uaKameraKayitlari.length)).toBe(2);
  await page.evaluate(() => { globalThis.location.hash = '#/ozet'; });
  await expect(page.locator('#ua-ara')).toHaveCount(0);
  await page.evaluate(() => { globalThis.location.hash = '#/hizli-satis'; });
  await expect(page.locator('#ua-ara')).toBeVisible();

  await page.evaluate((kod) => {
    const kayit = globalThis.__uaKameraKayitlari[1];
    kayit.geriCagirim({ getText: () => kod });
    kayit.coz();
  }, urun.barkod);
  await expect.poll(() => page.evaluate(() => globalThis.__uaKameraKayitlari[1].resetSayisi)).toBeGreaterThanOrEqual(1);
  await page.evaluate(() => new Promise((coz) => globalThis.setTimeout(coz, 0)));
  expect(barkodIstekSayisi).toBe(0);
  await expect(sepet).toContainText('Sepet boş');

  // 3) Bekleyen barkod sorguları ekran değişip dönüldükten sonra çözülse de seçime veya uyarıya dönüşmez
  sorgulariBeklet = true;
  await kamBtn.click();
  await expect.poll(() => page.evaluate(() => globalThis.__uaKameraKayitlari.length)).toBe(3);
  await page.evaluate(({ ilk, ikinci }) => {
    const kayit = globalThis.__uaKameraKayitlari[2];
    kayit.coz();
    kayit.geriCagirim({ getText: () => ilk });
    kayit.geriCagirim({ getText: () => ikinci });
  }, { ilk: urun.barkod, ikinci: bilinmeyenBarkod });
  await expect.poll(() => bekleyenSorgular.length).toBe(2);

  await page.evaluate(() => { globalThis.location.hash = '#/ozet'; });
  await expect(page.locator('#ua-ara')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => globalThis.__uaKameraKayitlari[2].resetSayisi)).toBe(1);
  await page.evaluate(() => { globalThis.location.hash = '#/hizli-satis'; });
  await expect(page.locator('#ua-ara')).toBeVisible();

  sorgulariBeklet = false;
  const yanitlar = [
    page.waitForResponse((r) => r.url().includes(urun.barkod) || (r.request().postData() || '').includes(urun.barkod)),
    page.waitForResponse((r) => r.url().includes(bilinmeyenBarkod) || (r.request().postData() || '').includes(bilinmeyenBarkod))
  ];
  while (bekleyenSorgular.length) bekleyenSorgular.shift()();
  await Promise.all(yanitlar);
  await page.evaluate(() => new Promise((coz) => globalThis.setTimeout(coz, 0)));
  await expect(sepet).toContainText('Sepet boş');
  await expect(page.getByText('Ürün bulunamadı')).toHaveCount(0);
  await expect(page.getByText(`${urun.ad} eklendi`)).toHaveCount(0);

  // 4) Aktif tarama ve aynı barkodun 2.5 sn tekilleştirme davranışı korunur
  await kamBtn.click();
  await expect.poll(() => page.evaluate(() => globalThis.__uaKameraKayitlari.length)).toBe(4);
  await page.evaluate(() => globalThis.__uaKameraKayitlari[3].coz());
  const istekOnce = barkodIstekSayisi;

  await page.evaluate((kod) => globalThis.__uaKameraKayitlari[3].geriCagirim({ getText: () => kod }), urun.barkod);
  const sepetAdet = page.locator('#hs-sepet .satir', { hasText: urun.ad }).locator('b');
  await expect(sepetAdet).toHaveText('1');
  expect(barkodIstekSayisi).toBe(istekOnce + 1);
  await expect(kamKutu).toHaveJSProperty('hidden', false);
  expect(await page.evaluate(() => globalThis.__uaKameraKayitlari[3].resetSayisi)).toBe(0);

  // 2.5 sn içinde aynı barkod yeniden okunursa eklenmez
  await page.evaluate((kod) => globalThis.__uaKameraKayitlari[3].geriCagirim({ getText: () => kod }), urun.barkod);
  await page.evaluate(() => new Promise((coz) => globalThis.setTimeout(coz, 0)));
  expect(barkodIstekSayisi).toBe(istekOnce + 1);
  await expect(sepetAdet).toHaveText('1');

  // 2.5 sn geçtikten sonra aynı barkod tekrar sepete eklenir
  await page.evaluate(() => {
    const ozgunNow = globalThis.Date.now;
    globalThis.Date.now = () => ozgunNow() + 2600;
  });
  await page.evaluate((kod) => globalThis.__uaKameraKayitlari[3].geriCagirim({ getText: () => kod }), urun.barkod);
  await expect(sepetAdet).toHaveText('2');
  expect(barkodIstekSayisi).toBe(istekOnce + 2);

  await kamBtn.click();
  await expect(kamKutu).toBeHidden();
  await expect.poll(() => page.evaluate(() => globalThis.__uaKameraKayitlari[3].resetSayisi)).toBe(1);
  expect(hatalar).toEqual([]);
});

test('iPhone Fatura Tara yerel OCR sürerken Özet ekranına gidip dönülünce gönderim tamamlanır ve yeni ekranda yansır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');

  const resim = await page.evaluate(() => {
    const tuval = globalThis.document.createElement('canvas');
    tuval.width = 200;
    tuval.height = 200;
    const baglam = tuval.getContext('2d');
    baglam.fillStyle = '#fff';
    baglam.fillRect(0, 0, 200, 200);
    baglam.fillStyle = '#000';
    baglam.fillText('Sentetik OCR fatura', 18, 70);
    return tuval.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({
    name: 'yerel-ocr-donus.png',
    mimeType: 'image/png',
    buffer: Buffer.from(resim, 'base64')
  });
  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(1);
  await page.locator('#ft-secenek > summary').click();
  await page.getByLabel('Telefonda oku').check();

  const faturaNo = 'MOBOCR202600001';
  await page.evaluate((no) => {
    globalThis.__ocrBekleyenler = [];
    globalThis.FaturaOCR = {
      oku: (_sayfalar, durum) => {
        durum?.('Sayfa 1 / 1 okunuyor…');
        return new Promise((coz, reddet) => {
          globalThis.__ocrBekleyenler.push({
            durum,
            coz: () =>
              coz(`DENEME ECZA DEPOSU\nFatura No: ${no}\nFatura Tarihi: 08.12.2026\n1 DENEME URUN 8699999999991 5 KUTU 20,00 %0 %10 10,00 100,00\nÖdenecek Tutar: 110,00 TL`),
            reddet
          });
        });
      }
    };
  }, faturaNo);

  let postSayisi = 0;
  await page.route('**/api/faturalar', async (route) => {
    if (route.request().method() === 'POST') postSayisi += 1;
    await route.continue();
  });

  await page.locator('#ft-gonder').click();
  await expect.poll(() => page.evaluate(() => globalThis.__ocrBekleyenler.length)).toBe(1);
  await expect(page.locator('#ft-gonder')).toBeDisabled();
  await expect(page.locator('#ft-gonderim-durum')).toContainText('Sayfa 1 / 1 okunuyor…');

  // Yerel OCR sürerken Özet ekranına geçip aynı oturumda Fatura Tara ekranına dön
  await page.locator('#alt-gezinme a[data-sekme="ozet"]').click();
  await expect(page).toHaveURL(/#\/ozet/);
  const faturaTaraLink = page.locator('a.islem[href="#/fatura-tara"]');
  await expect(faturaTaraLink).toBeVisible();
  await faturaTaraLink.click();
  await expect(page).toHaveURL(/#\/fatura-tara/);

  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(1);
  await expect(page.locator('#ft-gonder')).toBeDisabled();
  await expect(page.locator('#ft-gonder')).toHaveText('İşleniyor…');
  await expect(page.locator('#ft-gonderim-durum')).toBeVisible();
  await expect(page.locator('#ft-gonderim-durum')).toContainText('Sayfa 1 / 1 okunuyor…');

  await page.evaluate(() => globalThis.__ocrBekleyenler[0].durum?.('Metin çözümleniyor…'));
  await expect(page.locator('#ft-gonderim-durum')).toContainText('Metin çözümleniyor…');

  // OCR tamamlandığında yeni ekrandan POST devam eder ve sonuç ekrana yansır
  const postIstegi = page.waitForRequest((req) => req.method() === 'POST' && new URL(req.url()).pathname === '/api/faturalar');
  await page.evaluate(() => globalThis.__ocrBekleyenler.shift().coz());
  const istek = await postIstegi;
  expect(istek.postDataJSON().okuma).toBe('yerel');
  expect(istek.headers()['idempotency-key']).toBeTruthy();

  await expect(page.locator('#ft-sayfalar img')).toHaveCount(0);
  await expect(page.locator('#ft-gonderim-durum')).toContainText('bilgisayara gönderildi');
  await expect(page.locator('#ft-gonder')).toBeDisabled();
  await expect(page.locator('#ft-gonder')).toHaveText('Gönder');
  await expect(page.locator('#ft-son')).toContainText(faturaNo);
  expect(postSayisi).toBe(1);
  expect(eczam.veritabani.prepare('SELECT okuyan FROM faturalar WHERE fatura_no = ?').get(faturaNo).okuyan).toBe('yerel-ocr');
  expect(hatalar).toEqual([]);
});

test('iPhone Fatura Tara yerel OCR sürerken çıkış yapılırsa eski OCR sonucu POST edilmez', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');

  const resim = await page.evaluate(() => {
    const tuval = globalThis.document.createElement('canvas');
    tuval.width = 200;
    tuval.height = 200;
    const baglam = tuval.getContext('2d');
    baglam.fillStyle = '#fff';
    baglam.fillRect(0, 0, 200, 200);
    baglam.fillStyle = '#000';
    baglam.fillText('Çıkış OCR fatura', 18, 70);
    return tuval.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({
    name: 'yerel-ocr-cikis.png',
    mimeType: 'image/png',
    buffer: Buffer.from(resim, 'base64')
  });
  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(1);
  await page.locator('#ft-secenek > summary').click();
  await page.getByLabel('Telefonda oku').check();

  const faturaNo = 'MOBOCRCKS202601';
  await page.evaluate((no) => {
    globalThis.__ocrCikisBekleyenler = [];
    globalThis.FaturaOCR = {
      oku: (_sayfalar, durum) => {
        durum?.('Sayfa 1 / 1 okunuyor…');
        return new Promise((coz) => {
          globalThis.__ocrCikisBekleyenler.push(() =>
            coz(`DENEME ECZA DEPOSU\nFatura No: ${no}\nFatura Tarihi: 08.12.2026\n1 DENEME URUN 8699999999991 5 KUTU 20,00 %0 %10 10,00 100,00\nÖdenecek Tutar: 110,00 TL`)
          );
        });
      }
    };
  }, faturaNo);

  let postSayisi = 0;
  await page.route('**/api/faturalar', async (route) => {
    if (route.request().method() === 'POST') postSayisi += 1;
    await route.continue();
  });
  const oncekiKayitSayisi = eczam.veritabani.prepare('SELECT COUNT(*) AS adet FROM faturalar').get().adet;

  await page.locator('#ft-gonder').click();
  await expect.poll(() => page.evaluate(() => globalThis.__ocrCikisBekleyenler.length)).toBe(1);

  await page.getByRole('link', { name: 'Ana Sayfa' }).click(); // profil ana sayfadan açılır
  await page.getByRole('link', { name: 'Profil' }).click();
  await expect(page).toHaveURL(/#\/profil/);
  await page.getByRole('button', { name: 'Çıkış yap' }).click();
  await expect(page).toHaveURL(/#\/giris/);

  await page.evaluate(async () => {
    globalThis.__ocrCikisBekleyenler.shift()();
    await new Promise((coz) => globalThis.setTimeout(coz, 100));
  });

  expect(postSayisi).toBe(0);
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS adet FROM faturalar').get().adet).toBe(oncekiKayitSayisi);
  expect(hatalar).toEqual([]);
});

test('urunAraKutusu gecikmeli eski arama, hata ve barkod yanıtlarını yok sayar; güncel sorgu, boşaltma, seçim ve ekran değişimi korunur', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);

  const urunA = { id: 91001, ad: 'Sentetik Eski İlaç A', barkod: '8699000000011', satis_fiyati: 45, stok: 12 };
  const urunB = { id: 91002, ad: 'Sentetik Güncel İlaç B', barkod: '8699000000028', satis_fiyati: 80, stok: 7 };
  const sorguA = 'EskiArama';
  const sorguB = 'GuncelArama';
  const hataSorgu = 'HataSorgu';
  const bekleyenler = [];

  await page.route('**/api/ilaclar/ara*', async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q') || '';
    if (q === sorguA) {
      await new Promise((coz) => bekleyenler.push({ q, coz }));
      return route.fulfill({ json: { satirlar: [urunA], toplam: 1 } });
    }
    if (q === hataSorgu) {
      await new Promise((coz) => bekleyenler.push({ q, coz }));
      return route.fulfill({ status: 500, json: { error: 'Eski sunucu hatası' } });
    }
    if (q === urunA.barkod) {
      await new Promise((coz) => bekleyenler.push({ q, coz }));
      return route.fulfill({ json: { satirlar: [urunA], toplam: 1 } });
    }
    if (q === sorguB || q === urunB.barkod) {
      return route.fulfill({ json: { satirlar: [urunB], toplam: 1 } });
    }
    return route.continue();
  });

  const bekleyeniCoz = async (q) => {
    await expect.poll(() => bekleyenler.some((b) => b.q === q)).toBe(true);
    const idx = bekleyenler.findIndex((b) => b.q === q);
    const [kayit] = bekleyenler.splice(idx, 1);
    const yanitSozu = page.waitForResponse((r) => {
      const u = new URL(r.url());
      return u.pathname === '/api/ilaclar/ara' && u.searchParams.get('q') === q;
    });
    kayit.coz();
    const yanit = await yanitSozu;
    await yanit.finished();
    await page.evaluate(() => new Promise((coz) => globalThis.setTimeout(coz, 0)));
  };

  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  const ara = page.locator('#ua-ara');
  const sonuc = page.locator('#ua-sonuc');
  const sepet = page.locator('#hs-sepet');
  await expect(ara).toBeVisible();

  // 1) İki farklı sorgu: 250 ms debounce ile başlayan eski sorgunun geç yanıtı güncel sorguyu ezmez
  await ara.fill(sorguA);
  await expect.poll(() => bekleyenler.filter((b) => b.q === sorguA).length).toBe(1);
  await ara.fill(sorguB);
  await expect(sonuc).toContainText(urunB.ad);
  await bekleyeniCoz(sorguA);
  await expect(sonuc).toContainText(urunB.ad);
  await expect(sonuc).not.toContainText(urunA.ad);

  // 2) Eski gecikmeli hata yanıtı güncel sonucu ezmez
  await ara.fill(hataSorgu);
  await ara.press('Enter');
  await expect.poll(() => bekleyenler.filter((b) => b.q === hataSorgu).length).toBe(1);
  await ara.fill(sorguB);
  await expect(sonuc).toContainText(urunB.ad);
  await bekleyeniCoz(hataSorgu);
  await expect(sonuc).toContainText(urunB.ad);
  await expect(sonuc).not.toContainText('Eski sunucu hatası');

  // 3) Yeni tam barkoda geçildikten sonra eski tam barkod yanıtı otomatik sepete eklemez
  await ara.fill(urunA.barkod);
  await ara.press('Enter');
  await expect.poll(() => bekleyenler.filter((b) => b.q === urunA.barkod).length).toBe(1);
  await ara.fill(urunB.barkod);
  await ara.press('Enter');
  const sepetAdetB = page.locator('#hs-sepet .satir', { hasText: urunB.ad }).locator('b');
  await expect(sepetAdetB).toHaveText('1');
  await bekleyeniCoz(urunA.barkod);
  await expect(sepet).not.toContainText(urunA.ad);
  await expect(sepetAdetB).toHaveText('1');

  // 4) Aramayı boşaltmak gecikmiş yanıtı geçersiz kılar
  await ara.fill(urunA.barkod);
  await ara.press('Enter');
  await expect.poll(() => bekleyenler.filter((b) => b.q === urunA.barkod).length).toBe(1);
  await ara.fill('');
  await expect(sonuc).toBeEmpty();
  await bekleyeniCoz(urunA.barkod);
  await expect(sepet).not.toContainText(urunA.ad);
  await expect(sonuc).toBeEmpty();

  // 5) Sonuç seçimi bekleyen gecikmiş aramayı geçersiz kılar
  await ara.fill(sorguB);
  const dugmeB = sonuc.locator('button[data-id]', { hasText: urunB.ad });
  await expect(dugmeB).toBeVisible();
  await ara.fill(urunA.barkod);
  await expect.poll(() => bekleyenler.filter((b) => b.q === urunA.barkod).length).toBe(1);
  await dugmeB.click();
  await expect(ara).toHaveValue('');
  await expect(sonuc).toBeEmpty();
  await expect(sepetAdetB).toHaveText('2');
  await bekleyeniCoz(urunA.barkod);
  await expect(sepet).not.toContainText(urunA.ad);
  await expect(sepetAdetB).toHaveText('2');
  await expect(sonuc).toBeEmpty();

  // 6) Ekran (route) değişimi Mal Kabul ortak arama kutusundaki gecikmiş yanıtı geçersiz kılar
  await page.evaluate(() => { globalThis.location.hash = '#/mal-kabul'; });
  const mkAra = page.locator('#mk-ara #ua-ara');
  await expect(mkAra).toBeVisible();
  await expect(page.locator('#mk-liste')).toContainText('Henüz ürün eklenmedi.');
  await mkAra.fill(urunA.barkod);
  await mkAra.press('Enter');
  await expect.poll(() => bekleyenler.filter((b) => b.q === urunA.barkod).length).toBe(1);
  await page.evaluate(() => { globalThis.location.hash = '#/ozet'; });
  await expect(page.locator('#ua-ara')).toHaveCount(0);
  await bekleyeniCoz(urunA.barkod);
  await page.evaluate(() => { globalThis.location.hash = '#/mal-kabul'; });
  await expect(mkAra).toBeVisible();
  await expect(page.locator('#mk-liste')).toContainText('Henüz ürün eklenmedi.');
  await expect(page.locator('#mk-liste')).not.toContainText(urunA.ad);

  expect(hatalar).toEqual([]);
});

test('iPhone Fatura Tara fotoğraf taslağındaki küçük resme dokununca seçili sayfa ağ isteği olmadan tam ekran incelenir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');

  const [sayfa1, sayfa2, sayfa3] = await page.evaluate(() => {
    const uret = (w, h, zemin, etiket) => {
      const tuval = globalThis.document.createElement('canvas');
      tuval.width = w;
      tuval.height = h;
      const baglam = tuval.getContext('2d');
      baglam.fillStyle = zemin;
      baglam.fillRect(0, 0, w, h);
      baglam.fillStyle = '#111111';
      baglam.fillRect(10, 10, 30, 30);
      baglam.fillText(etiket, 12, 70);
      return tuval.toDataURL('image/png').split(',')[1];
    };
    return [
      uret(120, 200, '#ffffff', 'Taslak 1'),
      uret(140, 180, '#eef6ff', 'Taslak 2'),
      uret(160, 120, '#fff7e6', 'Taslak 3')
    ];
  });

  await page.locator('#ft-galeri').setInputFiles([
    { name: 'taslak-1.png', mimeType: 'image/png', buffer: Buffer.from(sayfa1, 'base64') },
    { name: 'taslak-2.png', mimeType: 'image/png', buffer: Buffer.from(sayfa2, 'base64') },
    { name: 'taslak-3.png', mimeType: 'image/png', buffer: Buffer.from(sayfa3, 'base64') }
  ]);

  const sayfalar = page.locator('#ft-sayfalar img');
  await expect(sayfalar).toHaveCount(3);
  const ilkSrcler = await sayfalar.evaluateAll((resimler) => resimler.map((resim) => resim.getAttribute('src')));
  expect(ilkSrcler.every((s) => /^data:image\//.test(s || ''))).toBe(true);
  expect(new Set(ilkSrcler).size).toBe(3);

  await expect(page.locator('#ft-son .yukleniyor')).toHaveCount(0);
  const agIstekleri = [];
  const istekDinle = (req) => {
    if (req.url().includes('/api/faturalar')) agIstekleri.push(req.url());
  };
  page.on('request', istekDinle);

  const onizle2 = page.getByRole('button', { name: 'Sayfa 2 tam ekran incele' });
  await expect(onizle2).toBeVisible();
  await onizle2.click();

  const gorucu = page.getByRole('dialog', { name: /Fatura taslağı/ });
  await expect(gorucu).toBeVisible();
  expect(await gorucu.evaluate((el) => el.tagName === 'DIALOG' && el.open && el.matches(':modal'))).toBe(true);
  const kapat = gorucu.getByRole('button', { name: 'Kapat' });
  await expect(kapat).toBeFocused();
  await expect(gorucu).toContainText('Sayfa 2 / 3');
  const oncekiBtn = gorucu.getByRole('button', { name: 'Önceki sayfa' });
  const sonrakiBtn = gorucu.getByRole('button', { name: 'Sonraki sayfa' });
  await expect(oncekiBtn).toBeEnabled();
  await expect(sonrakiBtn).toBeEnabled();
  await expect(gorucu.locator('img')).toHaveAttribute('src', ilkSrcler[1]);
  await expect.poll(() => gorucu.locator('img').evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);

  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    expect(await gorucu.evaluate((el) => el.contains(globalThis.document.activeElement))).toBe(true);
  }

  await oncekiBtn.click();
  await expect(gorucu).toContainText('Sayfa 1 / 3');
  await expect(oncekiBtn).toBeDisabled();
  await expect(gorucu.locator('img')).toHaveAttribute('src', ilkSrcler[0]);

  await sonrakiBtn.click();
  await expect(gorucu).toContainText('Sayfa 2 / 3');
  await expect(gorucu.locator('img')).toHaveAttribute('src', ilkSrcler[1]);

  await sonrakiBtn.click();
  await expect(gorucu).toContainText('Sayfa 3 / 3');
  await expect(sonrakiBtn).toBeDisabled();
  await expect(gorucu.locator('img')).toHaveAttribute('src', ilkSrcler[2]);

  await gorucu.getByRole('button', { name: 'Büyüt' }).click();
  await expect(gorucu.locator('img')).toHaveClass(/buyuk/);
  await gorucu.getByRole('button', { name: 'Döndür' }).click();
  await expect(gorucu.locator('img')).toHaveAttribute('style', /rotate\(90deg\)/);

  await page.keyboard.press('Escape');
  await expect(page.locator('.ft-gorucu')).toHaveCount(0);
  await expect(onizle2).toBeFocused();

  // Önizleme dönüşü taslaktaki sayfaları değiştirmez
  const sonrasiSrcler = await sayfalar.evaluateAll((resimler) => resimler.map((resim) => resim.getAttribute('src')));
  expect(sonrasiSrcler).toEqual(ilkSrcler);
  expect(agIstekleri).toEqual([]);

  // Klavyeyle yeniden açma ve Kapat düğmesiyle odak geri dönüşü
  await page.keyboard.press('Enter');
  await expect(gorucu).toBeVisible();
  await expect(gorucu).toContainText('Sayfa 2 / 3');
  await expect(kapat).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(gorucu.getByRole('button', { name: 'Döndür' })).toBeFocused();
  await kapat.click();
  await expect(page.locator('.ft-gorucu')).toHaveCount(0);
  await expect(onizle2).toBeFocused();
  expect(agIstekleri).toEqual([]);

  page.off('request', istekDinle);

  // Ayrı döndür ve sil düğmeleri önizlemeyi açmadan çalışmayı sürdürür
  await page.getByRole('button', { name: 'Sayfa 2 döndür' }).click();
  await expect(page.locator('.ft-gorucu')).toHaveCount(0);
  await expect(sayfalar.nth(1)).not.toHaveAttribute('src', ilkSrcler[1]);
  await expect(sayfalar.nth(0)).toHaveAttribute('src', ilkSrcler[0]);
  await expect(sayfalar.nth(2)).toHaveAttribute('src', ilkSrcler[2]);

  await page.getByRole('button', { name: 'Sayfa 2 sil' }).click();
  await expect(page.locator('.ft-gorucu')).toHaveCount(0);
  await expect(sayfalar).toHaveCount(2);
  await expect(sayfalar.nth(0)).toHaveAttribute('src', ilkSrcler[0]);
  await expect(sayfalar.nth(1)).toHaveAttribute('src', ilkSrcler[2]);

  expect(hatalar).toEqual([]);
});

test('mobil kabuk ilk yüklemede kamera/OCR ve ağır font indirmez, SW çevrimdışı açar ve ilk taramada tembel yükler', async ({ page, context, eczam }) => {
  const hatalar = [];
  const istekler = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  page.on('request', (req) => istekler.push(new URL(req.url()).pathname));

  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/ozet');
  await expect(page.locator('#alt-gezinme')).toBeVisible();
  await page.evaluate(() => globalThis.document.fonts.ready);

  // İlk ekranda zxing, fatura-ocr ve Bricolage fontu indirilmemeli
  expect(istekler).not.toContain('/mobil/vendor/zxing.min.js');
  expect(istekler).not.toContain('/js/fatura-ocr.js');
  expect(istekler).not.toContain('/mobil/fatura-taslak.js');
  expect(istekler.some((p) => p.includes('bricolage-grotesque'))).toBe(false);

  // SW kurulur, cache adı statik sürümle eşleşir ve Cache Storage <= 500 KiB kalır
  const swBilgi = await page.evaluate(async () => {
    await globalThis.navigator.serviceWorker.ready;
    const adlar = await globalThis.caches.keys();
    let bayt = 0;
    let kayit = 0;
    for (const ad of adlar) {
      const c = await globalThis.caches.open(ad);
      const keys = await c.keys();
      kayit += keys.length;
      for (const k of keys) {
        const resp = await c.match(k);
        if (resp) bayt += (await resp.clone().arrayBuffer()).byteLength;
      }
    }
    return { adlar, bayt, kayit };
  });
  expect(swBilgi.adlar.some((a) => /^eczanem-mobil-[0-9a-f]{10}$/.test(a))).toBe(true);
  expect(swBilgi.bayt).toBeLessThanOrEqual(500 * 1024);

  // Çevrimdışında kabuk SW önbelleğinden açılır; indirilmemiş OCR anlaşılır çevrimdışı hata verir
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#uygulama')).toBeVisible();
  const cevrimdisiHata = await page.evaluate(async () => {
    try {
      await globalThis.FaturaOCR.oku(['data:image/png;base64,iVBORw0KGgo=']);
      return '';
    } catch (e) {
      return e.message;
    }
  });
  expect(cevrimdisiHata).toMatch(/Çevrimdışı|yüklenemedi/i);

  // Çevrimiçine dönünce SW aktifken yapılan yenileme Cache Storage'da çift kayıt üretmemeli
  await context.setOffline(false);
  await page.goto(eczam.base + '/mobil/#/ozet');
  await expect(page.locator('#alt-gezinme')).toBeVisible();
  const yenilemeSonrasiSw = await page.evaluate(async () => {
    const adlar = await globalThis.caches.keys();
    let bayt = 0;
    let kayit = 0;
    for (const ad of adlar) {
      const c = await globalThis.caches.open(ad);
      const keys = await c.keys();
      kayit += keys.length;
      for (const k of keys) {
        const resp = await c.match(k);
        if (resp) bayt += (await resp.clone().arrayBuffer()).byteLength;
      }
    }
    return { bayt, kayit };
  });
  expect(yenilemeSonrasiSw.kayit).toBe(swBilgi.kayit);
  expect(yenilemeSonrasiSw.bayt).toBeLessThanOrEqual(500 * 1024);

  // İlk taramada ZXing tembel yüklenir
  const zxingIstegi = page.waitForRequest((req) => new URL(req.url()).pathname === '/mobil/vendor/zxing.min.js');
  await page.evaluate(async () => {
    const tuval = globalThis.document.createElement('canvas');
    tuval.width = 40;
    tuval.height = 40;
    const ctx = tuval.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 40, 40);
    const r = new globalThis.ZXing.BrowserMultiFormatReader();
    try {
      await r.decodeFromImageUrl(tuval.toDataURL('image/png'));
    } catch {
      // Boş görselde kod bulunamaması beklenir; önemli olan kütüphanenin yüklenmesi
    }
  });
  await zxingIstegi;
  expect(await page.evaluate(() => Boolean(globalThis.ZXing && !globalThis.ZXing._tembel))).toBe(true);
  expect(hatalar).toEqual([]);
});

// ---------- Paket 10: telefon boşta yoklaması ----------
const apiIstekleri = (page) => {
  const liste = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/')) liste.push(u.pathname + u.search);
  });
  return liste;
};
const sekmeGorunur = (page, gorunur) =>
  page.evaluate((g) => {
    Object.defineProperty(globalThis.document, 'hidden', { configurable: true, get: () => !g });
    Object.defineProperty(globalThis.document, 'visibilityState', { configurable: true, get: () => (g ? 'visible' : 'hidden') });
    globalThis.document.dispatchEvent(new globalThis.Event('visibilitychange'));
  }, gorunur);
// Sahte saati 2 sn'lik adımlarla ilerletir; her adımda gerçek ağ yanıtlarının işlenmesi için kısa bekler.
const sureIlerle = async (page, ms, adim = 2000) => {
  for (let gecen = 0; gecen < ms; gecen += adim) {
    await page.clock.runFor(adim);
    await page.waitForTimeout(8);
  }
};
// Açılış istekleri (kimlik, rozet, katalog eşitleme) bitip ağ 400 ms sessiz kalana dek bekler; ölçüm bundan sonra başlar.
const aliSakin = async (page, liste) => {
  let onceki = -1;
  for (let i = 0; i < 50 && onceki !== liste.length; i++) {
    onceki = liste.length;
    await page.waitForTimeout(400);
  }
};
const yoklamaSayisi = (liste, onek) => liste.filter((u) => u.startsWith(onek)).length;
const OKUNUYOR = [{ id: 1, fatura_no: 'BEKLEYEN-P10', durum: 'okunuyor', kalem_sayisi: 0 }];

test('boşta yoklama: görünmeyen sekmede fatura, bildirim ve kuyruk isteği atılmaz; görününce tek tazeleme yapılır', async ({ page, eczam }) => {
  test.setTimeout(120000);
  await girisYap(page.request, eczam);
  await page.clock.install();
  let faturaSorgusu = 0;
  await page.route('**/api/faturalar?limit=10', (route) => {
    faturaSorgusu++;
    return route.fulfill({ json: OKUNUYOR });
  });
  const istekler = apiIstekleri(page);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await expect(page.locator('#ft-son')).toContainText('BEKLEYEN-P10');
  await aliSakin(page, istekler);
  await sekmeGorunur(page, false);
  const baslangic = istekler.length;
  await sureIlerle(page, 10 * 60 * 1000, 10000);
  expect(istekler.slice(baslangic)).toEqual([]);
  await sekmeGorunur(page, true);
  // Fatura listesi sorguları (ekran açılışındaki tek seferlik /api/faturalar/yz-izni okuması yoklama değildir)
  await expect.poll(() => yoklamaSayisi(istekler, '/api/faturalar?')).toBe(faturaSorgusu);
  await page.waitForTimeout(100);
  // Görünür olunca fatura listesi tek kez tazelenir (4 sn'lik birikmiş tur yok)
  expect(istekler.length - baslangic).toBeLessThanOrEqual(2);
});

test('boşta yoklama: görünür bekleyen fatura aralığı artar (10 dk içinde dakikada en çok 3 istek)', async ({ page, eczam }) => {
  test.setTimeout(120000);
  await girisYap(page.request, eczam);
  await page.clock.install();
  await page.route('**/api/faturalar?limit=10', (route) => route.fulfill({ json: OKUNUYOR }));
  const istekler = apiIstekleri(page);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await expect(page.locator('#ft-son')).toContainText('BEKLEYEN-P10');
  await aliSakin(page, istekler);
  const baslangic = istekler.length;
  await sureIlerle(page, 10 * 60 * 1000);
  const sayi = istekler.length - baslangic;
  process.stdout.write(`[olcum] gorunur bekleyen fatura: 10 dk = ${sayi} istek (${(sayi / 10).toFixed(1)}/dk)\n`);
  expect(sayi).toBeLessThanOrEqual(30);
  // Yeni sonuç gecikmeden gelir: ilk dakikada hâlâ 4 sn'lik aralık
});

test('boşta yoklama: görünür, boş kuyruklu telefon 10 dakikada istek atmaz; ekran gezintisi rozeti sık sormaz', async ({ page, eczam }) => {
  test.setTimeout(120000);
  await girisYap(page.request, eczam);
  await page.clock.install();
  const istekler = apiIstekleri(page);
  await page.goto(eczam.base + '/mobil/#/ozet');
  await expect(page.locator('.ozet-karsilama, #ekran, main').first()).toBeVisible();
  await aliSakin(page, istekler);
  const baslangic = istekler.length;
  await sureIlerle(page, 10 * 60 * 1000);
  const bosta = istekler.length - baslangic;
  process.stdout.write(`[olcum] gorunur bosta: 10 dk = ${bosta} istek\n`);
  expect(bosta).toBeLessThanOrEqual(10);
  // 20 hızlı ekran değişimi tek rozet isteği üretir
  const once = yoklamaSayisi(istekler, '/api/bildirim-merkezi');
  for (let i = 0; i < 20; i++) {
    await page.evaluate((k) => { globalThis.location.hash = k ? '#/satis' : '#/ozet'; }, i % 2 === 0);
    await page.waitForTimeout(20);
  }
  await page.waitForTimeout(200);
  const rozet = yoklamaSayisi(istekler, '/api/bildirim-merkezi') - once;
  process.stdout.write(`[olcum] 20 gezinti: ${rozet} rozet istegi\n`);
  expect(rozet).toBeLessThanOrEqual(1);
});

test('boşta yoklama: görünmeyen sekmede eşleşme beklemesi durur, görününce hemen sorar', async ({ page, eczam }) => {
  test.setTimeout(120000);
  await page.clock.install();
  const istekler = apiIstekleri(page);
  await page.goto(eczam.base + '/mobil/');
  await expect(page.locator('.eslesme-kod')).toHaveText(/^\d{3} \d{3}$/);
  await sekmeGorunur(page, false);
  await page.waitForTimeout(100);
  const baslangic = istekler.length;
  await sureIlerle(page, 5 * 60 * 1000, 10000);
  expect(yoklamaSayisi(istekler.slice(baslangic), '/api/auth/cihaz-giris')).toBe(0);
  await sekmeGorunur(page, true);
  await expect.poll(() => yoklamaSayisi(istekler.slice(baslangic), '/api/auth/cihaz-giris')).toBe(1);
});

test('boşta yoklama: bekleyen kayıt yoklaması gizliyken susar, görününce hemen dener ve kayıt tek kez gönderilir', async ({ page, eczam }) => {
  test.setTimeout(120000);
  await girisYap(page.request, eczam);
  const ben = await (await page.request.get(eczam.base + '/api/auth/me')).json();
  await page.clock.install();
  let saglik = 0;
  let gonderim = 0;
  await page.route('**/api/health', (route) => { saglik++; return route.abort(); });
  await page.route('**/api/gorevler/**', (route) => { gonderim++; return route.fulfill({ status: 200, json: { ok: true } }); });
  const istekler = apiIstekleri(page);
  await page.goto(eczam.base + '/mobil/#/ozet');
  await page.waitForTimeout(300);
  await page.evaluate((k) => {
    globalThis.localStorage.setItem('eczanem:kuyruk', JSON.stringify([
      { id: 'p10-1', yontem: 'POST', url: '/api/gorevler/p10', govde: {}, aciklama: 'Deneme', zaman: Date.now(), kullaniciId: k.user.id, subeId: k.user.sube_id }
    ]));
    globalThis.dispatchEvent(new globalThis.Event('offline'));
  }, ben);
  await aliSakin(page, istekler);
  await sekmeGorunur(page, false);
  const baslangic = istekler.length;
  await sureIlerle(page, 10 * 60 * 1000, 10000);
  expect(istekler.slice(baslangic)).toEqual([]);
  expect(saglik).toBe(0);
  await page.unroute('**/api/health');
  await sekmeGorunur(page, true);
  await expect.poll(() => gonderim).toBe(1);
  await sekmeGorunur(page, false);
  await sekmeGorunur(page, true);
  await sureIlerle(page, 2 * 60 * 1000);
  expect(gonderim).toBe(1);
});

test.describe(() => {
  // Denetimi devralan SW, page.route ile kurulan 401 yanıtını atlayabilir.
  // Bu vaka oturum yoklamasını sınar; SW çevrimdışı açılışı ayrı testtedir.
  test.use({ serviceWorkers: 'block' });

  test('boşta yoklama: sekme geri görününce biten oturum algılanır ve giriş ekranı açılır', async ({ page, eczam }) => {
    test.setTimeout(120000);
    await girisYap(page.request, eczam);
    await page.clock.install();
    let oturumBitti = false;
    await page.route('**/api/bildirim-merkezi', (route) => route.fulfill(oturumBitti
      ? { status: 401, json: { error: 'Oturum sona erdi' } }
      : { json: { toplam: 7 } }));
    await page.goto(eczam.base + '/mobil/#/ozet');
    // İlk rozet yanıtı işlenmeden saklamak, görünürlükte yeni isteğin devam
    // eden istek sanılıp atlanmasına yol açar. Süre yerine sonucunu bekle.
    await expect(page.locator('#uygulama header .zil .sayi')).toHaveText('7');
    await sekmeGorunur(page, false);
    await page.clock.fastForward('20:00');
    oturumBitti = true;
    const sonaErdi = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/bildirim-merkezi' && r.status() === 401);
    await sekmeGorunur(page, true);
    await sonaErdi;
    await expect(page).toHaveURL(/#\/giris/);
  });
});

test('TEST 12: mobil Fatura Tara ekranı 390 ve 768 pikselde, açık ve koyu temada taşmadan ve etkileşimle çalışır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (hata) => hatalar.push(hata.message));
  await girisYap(page.request, eczam);

  for (const tema of ['light', 'dark']) {
    await page.goto(eczam.base + '/mobil/#/fatura-tara');
    await page.evaluate((t) => {
      globalThis.localStorage.setItem('eczanem-tema', t);
    }, tema);
    await page.reload();
    await expect(page.locator('#ft-galeri')).toBeAttached();
    const temaDegeri = await page.evaluate(() => globalThis.document.documentElement.getAttribute('data-theme'));
    expect(temaDegeri).toBe(tema);

    for (const [width, height] of [[390, 844], [768, 1024]]) {
      await page.setViewportSize({ width, height });
      await expect(page.locator('#ft-cek')).toBeVisible();
      const tasma = await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
      expect(tasma, `mobil ${tema} ${width}px taşma`).toBeLessThanOrEqual(4);
    }
  }

  // Koyu temada örnek sayfa eklenince önizleme görünür ve Gönder düğmesi etkinleşir
  await page.setViewportSize({ width: 390, height: 844 });
  const resim = await page.evaluate(() => {
    const tuval = globalThis.document.createElement('canvas');
    tuval.width = 400;
    tuval.height = 560;
    const g = tuval.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 400, 560);
    g.fillStyle = '#111111';
    g.fillRect(40, 40, 320, 40);
    return tuval.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'tema-deneme.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  await expect(page.locator('#ft-gonder')).toBeEnabled();
  expect(hatalar).toEqual([]);
});

test('Mobil asistan kısa takip sorusu, okunur tablo ve görünür yazma alanı', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.request.put(eczam.base + '/api/asistan/serbest-sohbet', { data: { acik: false } });
  const istekler = [];
  await page.route('**/api/asistan', async route => {
    const veri = route.request().postDataJSON();
    istekler.push(veri);
    const yanit = istekler.length === 1
      ? { yanit: '## Alış faturaları · Bugün\n**1 alış faturası**\nTutar girilmemiş.', rapor: { tur: 'fatura', gun: 1, eksik: true } }
      : { yanit: '## Özet\n| Para | Adet | Tutar |\n|--|--|--|\n| TRY | 1 | Yok |\n- **Not** <img src=x>\n' + 'Satır\n'.repeat(28) };
    await route.fulfill({ json: yanit });
  });
  await page.goto(eczam.base + '/mobil/#/asistan');
  const alan = page.locator('#ai-metin');
  const gonder = page.locator('.ai-gonder');
  await page.locator('[data-oneri="Fatura özeti"]').click();
  await expect(page.locator('.ai-yanit strong')).toHaveText('1 alış faturası');
  await alan.fill('Ney?');
  await gonder.click();
  await expect(page.locator('.ai-yanit').last()).toContainText('toplamları kontrol edin');
  expect(istekler).toHaveLength(1);
  await page.locator('[data-oneri="Son 7 gün fatura özeti"]').click();
  await expect(page.locator('.ai-tablo dd').last()).toHaveText('Yok');
  await expect(page.locator('.ai-yanit img')).toHaveCount(0);
  expect(istekler[1]).toEqual({ mobilYerel: true, onayDestekli: true, mesajlar: [{ rol: 'kullanici', metin: 'Son 7 gün fatura özeti' }] });
  for (const [width, height] of [[390,844], [320,568], [390,360]]) {
    await page.setViewportSize({ width, height });
    await alan.fill('Bir soru\nİkinci satır');
    await expect.poll(async () => page.evaluate(() => {
      const kutu = s => globalThis.document.querySelector(s).getBoundingClientRect();
      const menu = kutu('#alt-gezinme');
      const yer = kutu('.ai-kutu');
      return yer.bottom <= (menu.height ? menu.top : globalThis.innerHeight) &&
        kutu('#ai-sohbet').bottom <= yer.top + 1 && globalThis.document.body.scrollWidth <= globalThis.innerWidth;
    })).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#ai-yeni').click();
  await expect(page.locator('.balon')).toHaveCount(0);
  await expect(alan).toHaveValue('');
});

test('Mobil Fatura Tara doğrulanmış 10+2 kutuyu mal kabul üzerinden stoğa ekler', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const id = Number(db.prepare('INSERT INTO ilaclar(ad,barkod,alis_fiyati,satis_fiyati) VALUES (?,?,0,90)')
    .run('DENEME KREM', '8691234567890').lastInsertRowid);
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('DENEME ECZA DEPOSU', '1234567890')").run();
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  // Otomatik stok kullanıcı seçene kadar kapalıdır
  await expect(page.locator('#ft-otomatik-stok')).not.toBeChecked();
  const resim = await page.evaluate(() => {
    const c = globalThis.document.createElement('canvas');
    // Gerçek telefon fotoğrafı boyu: küçük resimde numara ve tarih kontrole düşer, fatura kendiliğinden stoğa girmez
    c.width = 1080;
    c.height = 1440;
    c.getContext('2d').fillText('Stok testi', 10, 50);
    globalThis.FaturaOCR = { oku: async () => `DENEME ECZA DEPOSU
VKN: 1234567890
Fatura No: STK2026000000001
Fatura Tarihi: 10.12.2026
1 DENEME KREM 8691234567890 10+2 KUTU 50,00 %0 %10 50,00 500,00
Ara Toplam: 500,00 TL
Hesaplanan KDV: 50,00 TL
Genel Toplam: 550,00 TL` };
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'stok.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await page.locator('#ft-secenek > summary').click();
  await page.locator('#ft-otomatik-stok').check();
  await page.locator('#ft-yerel-ocr').check();
  await page.locator('#ft-gonder').click();
  await expect(page.locator('#ft-son')).toContainText('STK2026000000001');
  expect(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id=? AND sube_id=1').get(id).stok).toBe(12);
  expect(db.prepare('SELECT mal_kabul_id FROM faturalar WHERE fatura_no=?').get('STK2026000000001').mal_kabul_id).toBeTruthy();
});

test('telefonda kalem kaydı PSF değerlerini korur; revizyon çakışmasından sonra yeniden yüklenip onay geçer', async ({ page, browser, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  await bilgisayarOkusun(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const resim = await page.evaluate(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = 120;
    c.height = 90;
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'deneme.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await page.locator('#ft-gonder').click();
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(0);
  const db = eczam.veritabani;
  const { id } = db.prepare('SELECT id FROM faturalar').get();
  db.prepare("UPDATE faturalar SET fatura_no = 'PSF-E2E', durum = 'okundu', kdv_haric = 200, kdv = 20, toplam = 220, mal_hizmet_toplam = 200 WHERE id = ?").run(id);
  const ekle = db.prepare('INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim_fiyat, kdv_orani, kdv_tutari, tutar, psf) VALUES (?, ?, ?, 2, 50, 10, 10, 100, ?)');
  ekle.run(id, 1, 'Deneme Urun A', 80);
  ekle.run(id, 2, 'Deneme Urun B', 90);
  const psf = () => db.prepare('SELECT psf FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(id).map((k) => k.psf);

  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator('.fl-ac', { hasText: 'PSF-E2E' }).click();
  const kartlar = page.getByRole('dialog', { name: 'PSF-E2E fatura kalemleri' });
  // B1: tek satıra parti yazılıp kaydedilince iki satırın PSF'si de durur
  await kartlar.getByRole('button', { name: 'Düzenle' }).first().click();
  await kartlar.getByLabel('Parti no').fill('P1');
  await kartlar.getByRole('button', { name: 'Kaydet' }).click();
  await expect(kartlar.getByText('P1').first()).toBeVisible();
  expect(db.prepare('SELECT parti_no FROM fatura_kalemleri WHERE fatura_id = ? AND sira = 1').get(id).parti_no).toBe('P1');
  expect(psf()).toEqual([80, 90]);

  // B2: başka cihaz faturayı değiştirir; telefonun revizyonu eskir
  const { revizyon } = db.prepare('SELECT revizyon FROM faturalar WHERE id = ?').get(id);
  const digerCihaz = await browser.newContext();
  try {
    await girisYap(digerCihaz.request, eczam);
    const satirlar = db.prepare('SELECT id, urun_adi, miktar, birim_fiyat, kdv_orani, kdv_tutari, tutar, psf, parti_no FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(id);
    const yanit = await digerCihaz.request.put(eczam.base + '/api/faturalar/' + id, { data: { revizyon, kalemler: satirlar } });
    expect(yanit.ok()).toBeTruthy();
  } finally {
    await digerCihaz.close();
  }
  const onayla = kartlar.getByRole('button', { name: 'Faturayı onayla' });
  // Pencere onay ve yeniden yükleme sırasında baştan çizilir; eski düğmeye basmamak için ağ yanıtları beklenir
  const yanitlar = { PUT: [], GET: [] };
  page.on('response', (r) => {
    if (new URL(r.url()).pathname === '/api/faturalar/' + id) yanitlar[r.request().method()]?.push(r.status());
  });
  const onayIste = async () => {
    const once = yanitlar.PUT.length;
    await expect(onayla).toBeEnabled();
    const stok = kartlar.locator('.ft-stok-sec');
    if (await stok.count()) await stok.uncheck();
    await onayla.click();
    const kesin = kartlar.locator('.ft-kalem-kontrol-onay');
    await expect.poll(async () => yanitlar.PUT.length > once || await kesin.isVisible()).toBe(true);
    if (yanitlar.PUT.length === once) {
      for (const kutu of await kartlar.locator('[data-mobil-kontrol]').all()) await kutu.check();
      await kesin.click();
      await expect.poll(() => yanitlar.PUT.length).toBeGreaterThan(once);
    }
    return yanitlar.PUT.at(-1);
  };
  // İlk deneme çakışır; telefon sunucudaki revizyonu yeniden yükler
  expect(await onayIste()).toBe(409);
  await expect.poll(() => yanitlar.GET.length).toBeGreaterThan(0);
  await expect(kartlar.getByText('Kalemler yükleniyor…')).toHaveCount(0);
  await expect(onayla).toBeEnabled();
  expect(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum).not.toBe('onaylandi');
  // İkinci deneme eski revizyona takılmadan geçer
  expect(await onayIste()).toBe(200);
  await expect(kartlar.getByText('Onaylandı')).toBeVisible();
  expect(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum).toBe('onaylandi');
  expect(psf()).toEqual([80, 90]);
});

test('telefonda eşleşmeyen satırlar ürüne bağlanır, fatura yeniden onaylanıp bilgisayara geçmeden stoğa alınır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const parol = db.prepare("SELECT id, ad, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  const baska = db.prepare("SELECT id, ad, barkod FROM ilaclar WHERE ad NOT LIKE 'Parol%' AND barkod IS NOT NULL LIMIT 1").get();
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam, kdv_haric, kdv, para_birimi, belge_tipi, belge_turu)
    VALUES (1, 'elle', 'onaylandi', 'Sentetik Depo', '9876543210', 'ESLE-E2E', '2026-12-10', 220, 200, 20, 'TRY', 'alis', 'alis')`).run().lastInsertRowid);
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Sentetik Depo', '9876543210')").run();
  const ekle = db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar)
    VALUES (?, ?, ?, 2, 0, 50, 10, 10, 100)`);
  ekle.run(id, 1, `${parol.ad} DEPO`);
  ekle.run(id, 2, 'Sentetik Bilinmeyen Kalem');
  const satirlar = () => db.prepare('SELECT ilac_id FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(id).map((k) => k.ilac_id);
  const yanit = (yontem, son) => page.waitForResponse((r) => r.request().method() === yontem && new URL(r.url()).pathname.endsWith(son));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator('.fl-ac', { hasText: 'ESLE-E2E' }).click();
  const pencere = page.getByRole('dialog', { name: 'ESLE-E2E fatura kalemleri' });
  await pencere.getByRole('button', { name: 'Stoğa al' }).click();
  await expect(pencere.locator('.ft-esle-durum')).toContainText('2 satır katalogla eşleşmedi');
  await expect(pencere.locator('.ft-esle-durum')).toContainText('Sentetik Bilinmeyen Kalem');
  await expect(pencere.locator('.ft-esle-durum')).toContainText('Ürünle eşleştir');
  await expect(pencere.locator('.ft-esle-ac').first()).toBeFocused();

  // İlk satır klavyeyle, sunucunun önerisinden
  await page.keyboard.press('Enter');
  const esle = page.getByRole('dialog', { name: 'Ürünle eşleştir' });
  const oneri = esle.locator(`.ft-esle-oneriler [data-esle-sec="${parol.id}"]`);
  await expect(oneri).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await esle.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  for (const tema of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
    const { violations } = await new AxeBuilder({ page }).include('.ft-esle-pencere').analyze();
    expect(violations.map((v) => `${tema} ${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
  }
  await Promise.all([yanit('PUT', '/kalem/1/ilac'), oneri.click()]);
  await expect(esle).toHaveCount(0);
  await expect(pencere.locator('.ft-esle-durum')).toHaveText('Ürün bağlandı. 1 satır daha eşleşmeyi bekliyor. Fatura değiştiği için yeniden onay bekliyor.');
  await expect(pencere.locator('.ft-esle-ac')).toBeFocused();

  // İkinci satır barkodla aranır (tam barkod doğrudan seçilir)
  // Adı satıra benzemeyen ürün bağlanmadan önce sorulur
  page.on('dialog', (d) => (d.message().includes('Yine de bağlansın mı?') ? d.accept() : d.dismiss()));
  await pencere.locator('.ft-esle-ac').click();
  await Promise.all([yanit('PUT', '/kalem/2/ilac'), esle.getByLabel('Ürün ara').fill(parol.barkod)]);
  await expect(pencere.locator('.ft-esle-durum')).toHaveText('Bütün satırlar bir ürüne bağlı.');
  expect(satirlar()).toEqual([parol.id, parol.id]);

  // Yanlış eşleşme değiştirilir, sonra kaldırılıp yeniden bağlanır
  const kart2 = pencere.locator('[data-kalem-sira="2"]');
  await kart2.getByRole('button', { name: 'Ürünü değiştir' }).click();
  await Promise.all([yanit('PUT', '/kalem/2/ilac'), esle.getByLabel('Ürün ara').fill(baska.barkod)]);
  await expect(kart2).toContainText(baska.ad);
  await Promise.all([yanit('PUT', '/kalem/2/ilac'), kart2.getByRole('button', { name: 'Eşleşmeyi kaldır' }).click()]);
  await expect(kart2.getByRole('button', { name: 'Ürünle eşleştir' })).toBeFocused();
  expect(satirlar()).toEqual([parol.id, null]);
  await kart2.getByRole('button', { name: 'Ürünle eşleştir' }).click();
  await Promise.all([yanit('PUT', '/kalem/2/ilac'), esle.getByLabel('Ürün ara').fill(baska.barkod)]);
  await expect(kart2).toContainText(baska.ad);

  await Promise.all([yanit('GET', '/kontrol'), pencere.getByRole('button', { name: 'Faturayı onayla' }).click()]);
  const stogaAl = pencere.getByRole('button', { name: 'Stoğa al' });
  const kesin = pencere.locator('.ft-kalem-kontrol-onay');
  await expect(stogaAl.or(kesin)).toBeVisible();
  if (await kesin.count()) {
    for (const kutu of await pencere.locator('[data-mobil-kontrol]').all()) await kutu.check();
    await Promise.all([yanit('PUT', `/faturalar/${id}`), kesin.click()]);
  }
  await Promise.all([yanit('POST', '/api/mal-kabul'), stogaAl.click()]);
  await expect(pencere.getByText('Stoğa alındı')).toBeVisible();
  await expect(pencere.locator('[data-esle], [data-esle-kaldir], [data-baslik-ac]')).toHaveCount(0);
  expect(db.prepare('SELECT mal_kabul_id FROM faturalar WHERE id = ?').get(id).mal_kabul_id).toBeTruthy();
});

test('telefonda fatura bilgileri düzeltilir, uyarı görünür, çakışmada yazılan durur, güncel hal yüklenir; TİTCK ürünü kataloğa eklenip bağlanır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const barkod = '8699999000024';
  db.prepare("INSERT OR REPLACE INTO titck_ilaclar (barkod, ad, durum) VALUES (?, 'SENTETİK TİTCK ÜRÜNÜ', 'aktif')").run(barkod);
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam, kdv_haric, kdv, para_birimi, belge_tipi, belge_turu, ettn)
    VALUES (1, 'elle', 'okundu', 'Sentetik Depo', '9876543210', 'BASLIK-E2E', '2026-12-10', 110, 100, 10, 'TRY', 'alis', 'alis', 'sentetik-ettn')`).run().lastInsertRowid);
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar)
    VALUES (?, 1, 'Sentetik Kalem', ?, 2, 0, 50, 10, 10, 100)`).run(id, barkod);
  const kayit = () => db.prepare('SELECT * FROM faturalar WHERE id = ?').get(id);
  const put = () => page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === `/api/faturalar/${id}`);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator('.fl-ac', { hasText: 'BASLIK-E2E' }).click();
  const pencere = page.getByRole('dialog', { name: 'BASLIK-E2E fatura kalemleri' });
  const degistir = pencere.getByRole('button', { name: 'Fatura bilgilerini değiştir' });
  await degistir.click();
  const form = page.getByRole('dialog', { name: 'Fatura bilgileri', exact: true });
  await form.getByRole('button', { name: 'Kaydet' }).click();
  await expect(form.getByRole('alert')).toHaveText('Değişiklik yapmadınız.');
  await form.getByLabel('Vade tarihi').fill('2027-01-09');
  await form.getByLabel('Ödenecek toplam').fill('175.5');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await form.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const { violations } = await new AxeBuilder({ page }).include('.ft-esle-pencere').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  const [ilk] = await Promise.all([put(), form.getByRole('button', { name: 'Kaydet' }).click()]);
  expect(Object.keys(ilk.request().postDataJSON()).sort()).toEqual(['revizyon', 'toplam', 'vade_gunu', 'vade_tarihi']);
  await expect(pencere.locator('.ft-esle-durum')).toHaveText('Fatura bilgileri kaydedildi.');
  await expect(pencere.locator('.ft-baslik-alan').getByText('Kontrol edin')).toBeVisible();
  await expect(degistir).toBeFocused();
  expect(kayit()).toMatchObject({ toplam: 175.5, vade_tarihi: '2027-01-09', vade_gunu: 30, ettn: 'sentetik-ettn', tedarikci_vkn: '9876543210', kdv: 10 });

  // Başka cihaz kaydeder: telefon üzerine yazmaz; form açık kalır, yazılan ve diğer cihazın değeri birlikte görünür
  await degistir.click();
  await form.getByLabel('Not', { exact: true }).fill('telefon notu');
  db.prepare("UPDATE faturalar SET revizyon = revizyon + 1, notlar = 'diğer cihaz' WHERE id = ?").run(id);
  const [cakisan] = await Promise.all([put(), form.getByRole('button', { name: 'Kaydet' }).click()]);
  expect(cakisan.status()).toBe(409);
  await expect(form.getByRole('alert')).toContainText('Fatura başka yerde değişti');
  await expect(form.getByRole('alert')).toContainText('diğer cihaz (sizin yazdığınız korundu)');
  await expect(form.getByLabel('Not', { exact: true })).toHaveValue('telefon notu');
  await expect(pencere.locator('.ft-esle-durum')).not.toBeEmpty();
  expect(kayit().notlar).toBe('diğer cihaz');
  await form.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(form).toHaveCount(0);
  await degistir.click();
  await expect(form.getByLabel('Not', { exact: true })).toHaveValue('diğer cihaz');
  await form.getByRole('button', { name: 'Vazgeç' }).click();

  await pencere.getByRole('button', { name: 'Ürünle eşleştir' }).click();
  const esle = page.getByRole('dialog', { name: 'Ürünle eşleştir' });
  await expect(esle.getByText('SENTETİK TİTCK ÜRÜNÜ')).toBeVisible();
  await esle.getByLabel('Satış fiyatı (TL)').fill('80');
  await esle.getByRole('button', { name: 'Kataloğa ekle ve bağla' }).click();
  await expect(pencere.locator('.ft-esle-durum')).toHaveText('Bütün satırlar bir ürüne bağlı.');
  const urun = db.prepare('SELECT id, alis_fiyati, satis_fiyati FROM ilaclar WHERE barkod = ?').get(barkod);
  expect(urun).toMatchObject({ alis_fiyati: 55, satis_fiyati: 80 });
  expect(db.prepare('SELECT ilac_id FROM fatura_kalemleri WHERE fatura_id = ?').get(id).ilac_id).toBe(urun.id);
});
