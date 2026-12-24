/* global document, window -- page.evaluate icindeki kod tarayicida calisir */
// Alis faturasi vade tarihi: fotograftan okunan (sahte okuyucu) ya da e-Fatura'da yazan vade listede ve ayrintida gorunur,
// duzeltilir; "Stoğa al" ile mal kabul yapilinca tedarikci cari hesabina faturadaki vadeyle islenir ve ayrintida cari durum cikar.
const { readFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { test, expect, girisYap, bolumunuAc } = require('./yardimcilar');
const app = require('../server/app');
const { normalize } = require('../server/faturaOku');

const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 7)]);

// Ekran goruntusu sayfa gecis animasyonu bittikten sonra (tam taramadaki gibi 700 ms) alinir; yalnizca goz kontrolu icin
async function goruntu(page, secenek) {
  await page.waitForTimeout(700);
  await page.screenshot(secenek);
}

// Fatura tarihi bu aydan once olabilir: listede gormek icin tarih suzgeci kaldirilir
async function tarihSuzgeciniKaldir(page) {
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
  if (await page.locator('#fa-tarihsiz').count()) await page.locator('#fa-tarihsiz').click();
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
}

test('fatura vadesi: okunur, listede görünür, düzeltilir, stoğa alınınca cariye bu vadeyle işlenir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);

  // Fotograf: sahte okuyucu vadeyi de okur
  app.locals.faturaOkuyucu = async () => ({
    okuyan: 'test',
    veri: normalize({
      tedarikci_ad: 'Vade Deposu', fatura_no: 'VD-1', tarih: '2026-12-05', vade_tarihi: '2099-01-15', kdv_haric: 20, kdv: 2, toplam: 22,
      kalemler: [{ urun_adi: 'Test ürünü', barkod: '9900100000005', miktar: 1, birim_fiyat: 20, tutar: 20, kdv_tutari: 2, kdv_orani: 10 }]
    })
  });
  const r = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar: [`data:image/jpeg;base64,${JPEG.toString('base64')}`], dis_aktarim_onayi: true } });
  expect(r.status()).toBe(201);
  const fotoId = (await r.json()).id;
  await expect.poll(() => eczam.veritabani.prepare('SELECT vade_tarihi FROM faturalar WHERE id = ?').get(fotoId).vade_tarihi).toBe('2099-01-15');

  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#faturalar');
  await tarihSuzgeciniKaldir(page);
  const satir = page.locator('#fa-liste-kart tbody tr', { hasText: 'VD-1' });
  await expect(satir.locator('.fa-vade')).toHaveText('Vade 15.01.2099');
  // Ekranda tarih GG.AA.YYYY
  await expect(satir).toContainText('05.12.2026');

  // Ayrinti: vade alani dolu; fatura tarihinden onceki vade uyari verir ve listede "gecti" gorunur
  await satir.click();
  await page.locator('#fa-onizleme-ac').click();
  const vade = page.locator('#fa-form [name=vade_tarihi]');
  await expect(vade).toHaveValue('2099-01-15');
  await (await bolumunuAc(vade)).fill('2026-11-01');
  await page.locator('#fa-form button[type=submit]').first().click();
  await expect(page.locator('#fa-kontrol', { hasText: 'Kontrol edin' })).toContainText('Vade tarihi fatura tarihinden önce');
  await page.locator('#fa-geri').click();
  await expect(page.locator('#fa-liste-kart tbody tr', { hasText: 'VD-1' }).locator('.fa-vade')).toHaveText('Vade 01.11.2026 · geçti');
  if (GORUNTU) {
    mkdirSync(GORUNTU, { recursive: true });
    await goruntu(page, { path: join(GORUNTU, 'fatura-vade-liste-1366.png'), fullPage: true });
  }

  // e-Fatura XML: vade PaymentMeans'ten gelir; "Stoğa al" -> mal kabul -> cari hareketin vadesi faturadaki vade
  const xml = readFileSync(join(__dirname, '..', 'tests', 'ornekler', 'e-fatura-ornek.xml'), 'utf8').replace(
    '<cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>',
    '<cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode><cac:PaymentMeans><cbc:PaymentMeansCode>42</cbc:PaymentMeansCode><cbc:PaymentDueDate>2099-02-20</cbc:PaymentDueDate></cac:PaymentMeans>'
  );
  await page.locator('#fa-xml').setInputFiles({ name: 'vadeli.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) });
  await expect(page.locator('#fa-form input[name=fatura_no]')).toHaveValue('DEP2026000012345');
  await expect(page.locator('#fa-form [name=vade_tarihi]')).toHaveValue('2099-02-20');
  await expect(page.locator('#fa-kontrol')).toContainText('Onaydan önce kontrol listesi');
  for (const kutu of await page.locator('#fa-kontrol [data-kontrol]:not(:disabled)').all()) {
    if (!(await kutu.isChecked())) await kutu.check();
  }
  await page.locator('#fa-onayla').click();
  await expect.poll(() => eczam.veritabani.prepare("SELECT durum FROM faturalar WHERE fatura_no = 'DEP2026000012345'").get()?.durum).toBe('onaylandi');
  await page.locator('#fa-stok').click();
  await expect(page).toHaveURL(/#mal-kabul$/);
  // Onizlemede vade gorunur; tedarikci VKN ile eslesir (ornek veride kayitli), eslesmezse eklenir
  await expect(page.locator('#ef-vade')).toHaveText('Vade 20.02.2099');
  if (await page.locator('#ef-ted-ekle').count()) await page.locator('#ef-ted-ekle').click();
  await expect(page.locator('#ef-ted')).not.toHaveValue('');
  await page.locator('#ef-aktar').click();
  await page.locator('#mk-kaydet').click();
  await page.getByRole('dialog', { name: 'SKT girilmedi' }).getByRole('button', { name: 'SKT’siz kaydet' }).click();
  const kabul = () => eczam.veritabani.prepare("SELECT mk.id FROM mal_kabulleri mk JOIN faturalar f ON f.id = mk.fatura_id WHERE f.fatura_no = 'DEP2026000012345'").get();
  await expect.poll(() => kabul()?.id).toBeGreaterThan(0);
  const hareket = eczam.veritabani.prepare("SELECT vade_tarihi, tutar FROM tedarikci_hareketleri WHERE mal_kabul_id = ? AND tip = 'fatura'").get(kabul().id);
  expect(hareket.vade_tarihi).toBe('2099-02-20');

  // Ayrinti: cari hesap durumu (acik, vade)
  await page.goto(eczam.base + '/#faturalar');
  await tarihSuzgeciniKaldir(page);
  await page.locator('#fa-liste-kart tbody tr', { hasText: 'DEP2026000012345' }).click();
  await page.locator('#fa-onizleme-ac').click();
  const cari = page.locator('#fa-cari');
  await expect(cari).toContainText('Açık');
  await expect(cari).toContainText('vade 20.02.2099');
  await expect(await bolumunuAc(page.locator('#fa-form [name=vade_tarihi]'))).toBeVisible();
  if (GORUNTU) await goruntu(page, { path: join(GORUNTU, 'fatura-vade-ayrinti-1366.png'), fullPage: true });

  // Telefon genisligi: yatay tasma yok, vade alani ve cari satiri gorunur
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(cari).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  if (GORUNTU) await goruntu(page, { path: join(GORUNTU, 'fatura-vade-ayrinti-390.png'), fullPage: true });
  await page.locator('#fa-geri').click();
  await expect(page.locator('#fa-liste-kart tbody tr', { hasText: 'VD-1' }).locator('.fa-vade')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  if (GORUNTU) await goruntu(page, { path: join(GORUNTU, 'fatura-vade-liste-390.png'), fullPage: true });
  expect(hatalar).toEqual([]);
});
