/* global document */
// Masaüstünde elle yazılan para ve adet: Türkçede nokta binlik, virgül ondalıktır. Gerçek tuş basışlarıyla denenir:
// type="number" kutusunda "1.000" 1, İngilizce tarayıcıda "1250,5" 12505 oluyordu.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap, menudenTikla, kutuDegeri } = require('./yardimcilar');
// Erişilebilirlik denetimi yerleşmiş ekranda yapılır; soluktan belirme sırasında ölçülen kontrast gerçek değildir.
test.use({ reducedMotion: 'reduce' });

const yanit = (page, yol, yontem = 'POST') => page.waitForResponse((r) => r.url().includes(yol) && r.request().method() === yontem);

async function yazTus(page, alan, metin) {
  await alan.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type(metin);
}

async function urunEkle(eczam, { fiyat = 100, stok = 5000, alis = 10 } = {}) {
  const id = Number(eczam.veritabani.prepare("INSERT INTO ilaclar (ad, barkod, kritik_stok, satis_fiyati, alis_fiyati) VALUES ('Tutar Deneme Ürünü', '9900100000777', 5, ?, ?)").run(fiyat, alis).lastInsertRowid);
  eczam.veritabani.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)').run(id, stok);
  return id;
}

async function sepeteAt(page, eczam) {
  await page.goto(eczam.base + '/#satis');
  await page.locator('#pos-arama').fill('Tutar Deneme');
  await page.locator('#arama-tbody tr[data-id]').first().click();
  await expect(page.locator('#sepet-liste tr.cart-item')).toHaveCount(1);
  await page.waitForLoadState('networkidle');
}

test('kasa: alınan nakit her Türkçe yazımda doğru okunur, not düzeni kaydırmaz, okunamayan reddedilir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await girisYap(page.request, eczam);
  await urunEkle(eczam);
  await sepeteAt(page, eczam);
  const alinan = page.locator('#pos-nakit-alinan');
  const ustu = page.locator('#pos-para-ustu');
  for (const [metin, beklenen] of [['1.000', '900,00'], ['1.250,50', '1.150,50'], ['1250,5', '1.150,50'], ['1250.5', '1.150,50'],
    ['112.50', '12,50'], ['112,5', '12,50'], ['200', '100,00']]) {
    await yazTus(page, alinan, metin);
    await expect(ustu, metin).toContainText(`Para üstü: ${beklenen}`);
  }
  const not = page.locator('.sayi-notu');
  await expect(not).toBeHidden(); // düz sayıda not yok
  const yer = () => page.evaluate(() => ['#pos-nakit-alinan', '#pos-tamamla', '#sepet-toplam'].map((s) => document.querySelector(s).getBoundingClientRect().toJSON()));
  await yazTus(page, alinan, '2000');
  const once = await yer();
  await yazTus(page, alinan, '2.000');
  await expect(not).toHaveText('Okunan: 2.000');
  expect(await yer()).toEqual(once);

  await yazTus(page, alinan, '1.25.0');
  await expect(not).toContainText('Sayı okunamadı');
  await expect(alinan).toHaveAttribute('aria-invalid', 'true');
  const { violations } = await new AxeBuilder({ page }).include('.sayi-notu').withRules(['color-contrast']).analyze();
  expect(violations).toEqual([]);
  await expect(ustu).toBeEmpty();
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('.toast', { hasText: 'Sayı okunamadı' })).toBeVisible();
  await expect(alinan).toBeFocused();
  await expect(page.locator('#fis-icerik')).toHaveCount(0);
  await yazTus(page, alinan, '100');
  await expect(alinan).not.toHaveAttribute('aria-invalid', 'true');
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toBeVisible();
  expect(hatalar).toEqual([]);
});

test('kasa: sepet adedi ve parçalı ödeme', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await girisYap(page.request, eczam);
  await urunEkle(eczam);
  await sepeteAt(page, eczam);
  const adet = page.locator('#sepet-liste .sepet-adet');
  await yazTus(page, adet, '1.000');
  await expect(adet).toHaveAttribute('aria-valuenow', '1000');
  await expect(page.locator('#sepet-toplam')).toContainText('100.000,00');
  await yazTus(page, adet, '20');
  await page.keyboard.press('ArrowUp');
  await expect(adet).toHaveValue('21');
  await page.keyboard.press('ArrowDown');
  await expect(adet).toHaveValue('20');
  // Tam sayı istenen yerde ondalık eski adede dönmez, satış durur
  await yazTus(page, adet, '2,5');
  await page.locator('#pos-indirim').click();
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('.toast', { hasText: 'Tam sayı yazın' })).toBeVisible();
  await expect(page.locator('#fis-icerik')).toHaveCount(0);
  await yazTus(page, adet, '20');
  await expect(page.locator('#sepet-toplam')).toContainText('2.000,00');
  await page.waitForLoadState('networkidle');

  await page.keyboard.press('Alt+2');
  await yazTus(page, page.locator('#pos-karma-nakit'), '1.250,50');
  await expect(page.locator('#pos-karma-kart')).toContainText('749,50');
  // Bekleyen önizleme (/api/satislar/onizleme) satıştan hemen önce gidebilir; satışın kendi isteği beklenir
  const istek = page.waitForResponse((x) => x.url().endsWith('/api/satislar') && x.request().method() === 'POST');
  await page.locator('#pos-tamamla').click();
  const r = await istek;
  expect(r.request().postDataJSON().odemeler).toEqual([{ odeme_tipi: 'nakit', tutar: 1250.5 }, { odeme_tipi: 'kredi_karti', tutar: 749.5 }]);
  expect(r.status()).toBe(201);
});

test('tahsilat: "1.000" bin TL yazılır; aralık ve okunamayan yazım alanda reddedilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const { id } = await (await page.request.post(eczam.base + '/api/musteriler', { data: { ad_soyad: 'Tutar Deneme' } })).json();
  eczam.veritabani.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, 1, 'borc', 3000.75, 'Deneme borcu')").run(id);
  await page.goto(eczam.base + '/#veresiye');
  await page.locator(`#veresiye-tbody button[data-musteri="${id}"]`).click();
  const form = page.locator('#tahsilat-form');
  const tutar = form.locator('[name=tutar]');
  await expect(tutar).toHaveValue('3000,75');
  let istekSayisi = 0;
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/tahsilat')) istekSayisi += 1; });
  const ileti = () => tutar.evaluate((e) => e.validationMessage);
  for (const [metin, beklenen] of [['5.000', 'En çok 3.000,75 olmalı'], ['1.00.0', 'Sayı okunamadı'], ['12,345', 'en çok 2 basamak'], ['0', 'En az 0,01 olmalı']]) {
    await yazTus(page, tutar, metin);
    await page.keyboard.press('Enter');
    expect(await ileti(), metin).toContain(beklenen);
  }
  expect(istekSayisi).toBe(0);
  await yazTus(page, tutar, '1.000');
  const cevap = yanit(page, `/api/veresiye/${id}/tahsilat`);
  await page.keyboard.press('Enter');
  expect((await cevap).status()).toBe(201);
  const satir = eczam.veritabani.prepare("SELECT tutar FROM cari_hareketler WHERE musteri_id = ? AND tip != 'borc'").all(id);
  expect(satir.map((s) => Math.abs(s.tutar))).toEqual([1000]);
});

test('kasa hareketi ve gün sonu sayımı', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#kasa-kapanisi');
  await yazTus(page, page.locator('#kh-tutar'), '1.250,50');
  await page.locator('form:has(#kh-tutar) input[name=aciklama]').fill('Deneme');
  let cevap = yanit(page, '/api/kasa');
  await page.locator('form:has(#kh-tutar) button[type=submit]').click();
  expect((await cevap).request().postDataJSON().tutar).toBe(1250.5);
  await page.waitForLoadState('networkidle');
  await yazTus(page, page.locator('#zr-nakit-sayilan'), '1.000');
  cevap = yanit(page, '/api/kasa-kapanislari');
  await page.keyboard.press('Enter');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Kasayı kapat' }).click();
  expect((await cevap).request().postDataJSON().nakit_sayilan).toBe(1000);
});

test('ürün formu: dokunulmayan üç basamaklı alış aynen kalır, yazılan satış fiyatı binlik okunur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const id = await urunEkle(eczam, { alis: 12.345 });
  await page.goto(eczam.base + '/#ilaclar');
  await page.locator('#ilac-ara').fill('Tutar Deneme');
  await menudenTikla(page.locator(`[data-id="${id}"][data-action="duzenle"], tr[data-id="${id}"] [data-action="duzenle"]`).first());
  const form = page.locator('#ilac-form');
  await expect(form.locator('[name=alis_fiyati]')).toHaveValue('12,345');
  await yazTus(page, form.locator('[name=satis_fiyati]'), '1.250');
  const cevap = yanit(page, `/api/ilaclar/${id}`, 'PUT');
  await form.getByRole('button', { name: 'Kaydet' }).click();
  expect((await cevap).request().postDataJSON()).toMatchObject({ alis_fiyati: 12.345, satis_fiyati: 1250 });
});

test('döviz kuru: iki türlü okunabilen "41.250" reddedilir, "41,25" kaydedilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#kullanicilar');
  const kur = page.locator('#doviz-USD');
  await yazTus(page, kur, '41.250');
  await page.keyboard.press('Enter');
  expect(await kur.evaluate((e) => e.validationMessage)).toContain('iki türlü');
  await yazTus(page, kur, '41,25');
  const cevap = yanit(page, '/api/ayarlar/doviz-kurlari', 'PUT');
  await page.keyboard.press('Enter');
  expect((await cevap).request().postDataJSON().kurlar.USD).toBe(41.25);
});

test('fatura satırı: yazılan tutar yazım sürerken ezilmez', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#faturalar');
  await menudenTikla(page.locator('#fa-elle'));
  const satir = page.locator('#fa-kalemler tbody tr').first();
  await yazTus(page, satir.locator('[data-a=miktar]'), '1.000');
  await yazTus(page, satir.locator('[data-a=birim_fiyat]'), '1.250,5');
  await yazTus(page, satir.locator('[data-a=kdv_orani]'), '10');
  await kutuDegeri(satir.locator('[data-a=tutar]'), '1250500');
  await yazTus(page, satir.locator('[data-a=tutar]'), '1.250.500,25');
  await expect(satir.locator('[data-a=tutar]')).toHaveValue('1.250.500,25');
  await kutuDegeri(satir.locator('[data-a=kdv_tutari]'), '125050.03');
});

test('sayım: bitmemiş ya da okunamayan adet kaydedilmez', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const id = await urunEkle(eczam);
  const s = await (await page.request.post(eczam.base + '/api/sayimlar', { data: { aciklama: 'Deneme' } })).json();
  await page.goto(eczam.base + '/#sayim');
  await page.locator(`[data-ac="${s.id}"], [data-id="${s.id}"]`).first().click();
  await page.locator('#sayim-ara').fill('Tutar Deneme');
  const adet = page.locator(`.sayim-adet[data-ilac="${id}"]`);
  await expect(page.locator('.sayim-adet')).toHaveCount(1);
  const gidenler = [];
  page.on('request', (r) => { if (r.method() === 'PUT' && r.url().includes('/kalemler')) gidenler.push(r.postDataJSON().sayilan); });
  const cevap = yanit(page, '/kalemler', 'PUT');
  await yazTus(page, adet, '1.000');
  await cevap;
  await expect.poll(() => gidenler.at(-1)).toBe(1000);
  const onceki = gidenler.length;
  await adet.click();
  await page.keyboard.press('End');
  await page.keyboard.type('.');
  await page.waitForTimeout(600);
  expect(gidenler.length).toBe(onceki);
});

test('hesaplamalar: maliyet binlik okunur; hesap ve barkod dosyaları görünümle birlikte gelir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#hesaplamalar');
  const kutu = page.locator('form', { has: page.locator('#hs-kar-alis') }).locator('..');
  await yazTus(page, page.locator('#hs-kar-alis'), '1.100'); // 10 adet + 1 MF: birim 1.000
  await expect(kutu).toContainText('1.000,00');
  await page.goto(eczam.base + '/#etiketler');
  await expect.poll(() => page.evaluate(() => typeof globalThis.Barkod?.svg)).toBe('function');
  expect(hatalar).toEqual([]);
});
