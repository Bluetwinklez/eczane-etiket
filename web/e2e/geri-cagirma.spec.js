// Geri çağrılan parti: kayıt ekranı, kasada okutma, mal kabul onayı ve kapatma. Veriler sentetiktir.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce' });

const BARKOD = '8690000077001';
const kod = (seri, parti) => `(01)0${BARKOD}(21)${seri}(17)300101(10)${parti}`;

async function hazirla(page, eczam) {
  await girisYap(page.request, eczam);
  const iste = async (yol, data, durum) => {
    const r = await page.request.post(eczam.base + yol, { data });
    expect(r.status(), await r.text()).toBe(durum);
    return r.json();
  };
  const { id } = await iste('/api/ilaclar', { ad: 'Sentetik Geri Çağrılan', barkod: BARKOD, alis_fiyati: 10, satis_fiyati: 20 }, 201);
  await iste(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 3, parti_no: 'ESKI1', skt: '2030-01-01' }, 200);
  await iste(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 3, parti_no: 'YENI1', skt: '2031-01-01' }, 200);
  const m = await iste('/api/musteriler', { ad_soyad: 'Sentetik Alıcı' }, 201);
  await iste('/api/satislar', { kalemler: [{ ilac_id: id, adet: 1 }], odeme_tipi: 'nakit', musteri_id: m.id }, 201);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  return { id, iste, hatalar };
}

async function gorunumDenetle(page) {
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(1);
  const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast', 'button-name', 'label', 'scrollable-region-focusable']).analyze();
  expect(violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')}`))).toEqual([]);
}

for (const genislik of [390, 1024]) {
  test(`${genislik} px: kayıt şube stoğunu ve alıcıyı gösterir, kasada kutu engellenir, kapatınca satılır`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: genislik, height: 844 });
    const { hatalar } = await hazirla(page, eczam);
    await page.goto(`${eczam.base}/#kalite`);
    await page.getByRole('tab', { name: 'Geri Çağırma' }).click();
    const form = page.locator('#gc-form');
    await form.getByRole('combobox').fill('Sentetik Geri');
    await form.getByRole('option').first().click();
    await form.locator('#gc-parti').fill(' eski1 ');
    await form.getByRole('button', { name: 'Sorgula' }).click();
    await expect(page.locator('#gc-sonuc .gc-satis')).toContainText('Sentetik Alıcı');
    await page.locator('#gc-cek').uncheck();
    await page.locator('#gc-kaydet').click();
    await expect(page.locator('.gc-kayitlar')).toContainText('Açık');
    await expect(page.locator('#gc-sonuc .gc-stok tbody tr')).toHaveCount(1);
    await expect(page.locator('#gc-sonuc .gc-stok tbody td').last()).toHaveText('2');
    await expect(page.locator('#gc-sonuc .gc-satis')).toContainText('Sentetik Alıcı');
    await gorunumDenetle(page);
    if (process.env.ECZAM_EKRAN_KLASORU) await page.screenshot({ path: `${process.env.ECZAM_EKRAN_KLASORU}/geri-cagirma-${genislik}.png`, fullPage: true });

    await page.goto(`${eczam.base}/#satis`);
    const arama = page.locator('#pos-arama');
    await expect(arama).toBeVisible();
    await page.waitForLoadState('networkidle');
    const istekler = [];
    page.on('request', (r) => { if (/\/api\/(ilaclar|kalite|satislar|gorevler)/.test(r.url())) istekler.push(new URL(r.url()).pathname); });
    await arama.fill(kod('E1', 'ESKI1'));
    await arama.press('Enter');
    await expect(page.getByText('ESKI1 partisi geri çağrıldı. Satılamaz, kutuyu ayırın!')).toBeVisible();
    await expect(page.locator('#pos-sepet-ozet')).toContainText('0 kutu');
    // Denetim karekod sorgusunun yanıtından gelir; okutma başına ek ürün, kalite ya da satış isteği yoktur
    expect(istekler).toEqual(['/api/ilaclar/karekod']);
    await arama.fill(kod('Y1', 'YENI1'));
    await arama.press('Enter');
    await expect(page.locator('#pos-karekod-rozet')).toContainText('1');

    await page.goto(`${eczam.base}/#kalite`);
    await page.getByRole('tab', { name: 'Geri Çağırma' }).click();
    await page.locator('[data-gc-kapat][data-durum="kapandi"]').click();
    await page.getByRole('alertdialog').getByRole('textbox').fill('Kutular ayrıldı');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Tamam' }).click();
    await expect(page.locator('.gc-kayitlar')).toContainText('Kapandı');
    await expect(page.locator('[data-gc-kapat]')).toHaveCount(0);
    await page.goto(`${eczam.base}/#satis`);
    await arama.fill(kod('E2', 'ESKI1'));
    await arama.press('Enter');
    // Sepet sayfa değişince korunur: YENI1 kutusunun yanına ESKI1 de eklenir
    await expect(page.locator('#pos-karekod-rozet')).toContainText('2');
    expect(hatalar).toEqual([]);
  });

  test(`${genislik} px: bekletilen sepet okutulan kodu korur; geri çağırmadan sonra satışı sunucu reddeder`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: genislik, height: 844 });
    const { id, iste, hatalar } = await hazirla(page, eczam);
    await page.goto(`${eczam.base}/#satis`);
    const arama = page.locator('#pos-arama');
    await arama.fill(kod('B1', 'ESKI1'));
    await arama.press('Enter');
    await expect(page.locator('#pos-karekod-rozet')).toContainText('1');
    const bekletildi = page.waitForResponse((r) => r.url().endsWith('/api/satislar/bekleyen') && r.request().method() === 'POST');
    await page.locator('#pos-beklet').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Tamam' }).click();
    expect((await bekletildi).status()).toBe(201);
    await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1' }, 201);
    await page.locator('#pos-bekleyenler').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Geri Al' }).first().click();
    await expect(page.locator('#pos-karekod-rozet')).toContainText('1');
    const satis = page.waitForResponse((r) => r.url().endsWith('/api/satislar') && r.request().method() === 'POST');
    await page.locator('#pos-tamamla').click();
    expect((await satis).status()).toBe(409);
    await expect(page.getByText(/okutulan kutu geri çağrılan ESKI1 partisinden/)).toBeVisible();
    expect(hatalar).toEqual([]);
  });

  test(`${genislik} px: mal kabulde geri çağrılan parti onaysız stoğa girmez`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: genislik, height: 844 });
    const { id, iste, hatalar } = await hazirla(page, eczam);
    await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1' }, 201);
    const stok = () => eczam.veritabani.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).stok;
    await page.goto(`${eczam.base}/#mal-kabul`);
    await page.locator('#mk-okut').fill(kod('M1', 'eski1'));
    await page.locator('#mk-okut').press('Enter');
    await expect(page.locator('#mk-satirlar tr')).toHaveCount(1);
    await page.locator('#mk-kaydet').click();
    const pencere = page.getByRole('alertdialog').filter({ hasText: 'Geri çağrılan parti var' });
    await expect(pencere).toBeVisible();
    expect(stok()).toBe(5);
    await pencere.getByRole('button', { name: 'Stoğa kaydet' }).click();
    await expect.poll(stok).toBe(6);
    expect(hatalar).toEqual([]);
  });
}

test('telefon: sorgu uyarır; çevrimdışı satılmış geri çağrılan kutu bağlantı gelince kaydedilir ve ekranda uyarılır', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { id, iste, hatalar } = await hazirla(page, eczam);
  await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1' }, 201);
  await page.goto(`${eczam.base}/mobil/#/tara-islem?mod=sorgu`);
  await page.locator('#elle').fill(kod('T1', 'ESKI1'));
  await page.locator('#elle').press('Enter');
  await expect(page.getByText('Bu parti geri çağrıldı. Satılamaz, kutuyu ayırın!')).toBeVisible();

  await page.goto(`${eczam.base}/mobil/#/hizli-satis`);
  await expect(page.locator('#ua-kamera')).toBeVisible();
  // Kamera yerine kodu doğrudan veren sahte okuyucu
  await page.evaluate(() => {
    Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getVideoTracks: () => [] }) } });
    class SahteOkuyucu {
      async decodeFromConstraints(_kisit, _video, geri) { globalThis.sahteOku = (kod) => geri({ getText: () => kod }); }
      reset() {}
    }
    globalThis.ZXing = { DecodeHintType: { POSSIBLE_FORMATS: 2, TRY_HARDER: 3 }, BarcodeFormat: { EAN_13: 7, EAN_8: 6, CODE_128: 4, QR_CODE: 11, DATA_MATRIX: 5 }, BrowserMultiFormatReader: SahteOkuyucu };
  });
  await page.locator('#ua-kamera').click();
  await page.waitForFunction(() => globalThis.sahteOku);
  await page.evaluate((k) => globalThis.sahteOku(k), kod('T2', 'ESKI1'));
  await expect(page.getByText('ESKI1 partisi geri çağrıldı. Satılamaz, kutuyu ayırın!')).toBeVisible();
  await expect(page.locator('#hs-sepet')).toContainText('Sepet boş');
  await page.evaluate((k) => globalThis.sahteOku(k), kod('T3', 'YENI1'));
  await expect(page.locator('#hs-tamamla')).toBeVisible();
  const satis = page.waitForRequest((r) => r.url().endsWith('/api/satislar') && r.method() === 'POST');
  await page.locator('#hs-tamamla').click();
  expect((await satis).postDataJSON().okutulan_partiler).toEqual([{ ilac_id: id, parti_no: 'YENI1' }]);
  await page.locator('#hs-yeni').click();

  await page.locator('#ua-ara').fill(BARKOD);
  await expect(page.locator('#hs-tamamla')).toBeVisible();
  for (let i = 1; i < 3; i++) await page.getByRole('button', { name: 'Artır' }).click();
  await page.context().setOffline(true);
  await page.locator('#hs-tamamla').click();
  await expect(page.getByText(/kuyruğa alındı|cihazda saklandı/).first()).toBeVisible();
  // Kalan 4 kutunun 2'si geri çağrılan partiden: 3 kutuluk satış birini oradan karşılar
  await page.context().setOffline(false);
  await expect(page.getByRole('heading', { name: 'Geri çağrılan kutu satılmış' })).toBeVisible({ timeout: 20000 });
  expect(eczam.veritabani.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).stok).toBe(1);
  expect(eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM gorevler WHERE baslik LIKE 'Geri çağrılan kutu satılmış:%'").get().n).toBe(1);
  expect(hatalar).toEqual([]);
});
