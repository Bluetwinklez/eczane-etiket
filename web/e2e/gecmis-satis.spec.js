/* global document */
// Eski program satışlarının görüntülemelik aktarımı: eşleştirme, deneme, onay, ürün ve müşteri görünümü, iptal, geri alma.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');
const { hashPassword } = require('../server/db');

const PAROL = '8699504010012';
const TC = '10000000146';
const SATIRLAR = [
  'Satış Tarihi;Fiş No;Barkod;Ürün Adı;Adet;Tutar;Ödeme Türü;Müşteri Adı;Telefon;TC Kimlik No',
  `05.03.2020;F1;${PAROL};Parol;2;40,00;Nakit;Ahmet Yılmaz;05551112233;${TC}`,
  `05.03.2020;F1;${PAROL};Parol;2;40,00;Nakit;Ahmet Yılmaz;05551112233;${TC}`,
  `09.04.2020;F2;;Eski <b>Merhem</b>;1;15,50;Kredi Kartı;Kayıtsız Kişi;05320000099;${TC}`,
  `31.02.2020;F3;${PAROL};Parol;1;20,00;Nakit;;;${TC}`
];
const DOSYA = { name: 'satis-dokumu.csv', mimeType: 'text/csv', buffer: Buffer.from(SATIRLAR.join('\n'), 'utf8') };
const tasma = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function denetle(page, secici) {
  for (const [tema, tasarim] of [['light', 'cam'], ['dark', 'cam'], ['light', null], ['dark', null]]) {
    await page.evaluate(([x, y]) => {
      const kok = document.documentElement;
      if (x === 'dark') kok.setAttribute('data-theme', 'dark'); else kok.removeAttribute('data-theme');
      if (y) kok.setAttribute('data-tasarim', y); else kok.removeAttribute('data-tasarim');
    }, [tema, tasarim]);
    const { violations } = await new AxeBuilder({ page }).include(secici).withRules(['color-contrast', 'button-name', 'label', 'select-name', 'scrollable-region-focusable']).analyze();
    expect(violations.map((v) => [tema, tasarim, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  }
  expect(await tasma(page)).toBeLessThanOrEqual(1);
}

for (const [width, height] of [[390, 844], [1024, 768]]) {
  test(`eski program satışları alınır, ürün ve müşteride görünür, geri alınır (${width} px)`, async ({ page, eczam }) => {
    test.setTimeout(90000); // her pencere dört temada denetlenir
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/#veri-tasima');
    await page.locator('#vt-dosya').setInputFiles(DOSYA);

    const kart = page.locator('[data-tablo="0"]');
    await expect(kart.locator('[data-gecmis-oneri]')).toContainText('satış dökümüne benziyor');
    await denetle(page, '[data-tablo="0"]');
    // Klavyeyle seçilir; tür kendiliğinden değişmemiştir
    await expect(kart.getByLabel('Aktarım türü')).not.toHaveValue('gecmis_satis');
    let deneme = page.waitForResponse((r) => r.url().endsWith('/onizle') && r.request().postDataJSON().tur === 'gecmis_satis');
    await kart.getByRole('button', { name: 'Geçmiş satış olarak al' }).focus();
    await page.keyboard.press('Enter');
    await deneme;
    await expect(kart.getByLabel('Aktarım türü')).toHaveValue('gecmis_satis');
    await expect(kart.locator('[data-onizleme]')).toContainText('3 satır eklenecek, 0 satır zaten var, 1 satır hatalı');
    await expect(kart.getByLabel('Tutar eşleştirmesi')).toHaveValue('tutar');
    await expect(kart.locator('[data-alinmaz]')).toHaveCount(1);
    await expect(kart.getByLabel('TC Kimlik No eşleştirmesi')).toHaveCount(0);
    await kart.getByText('Eşleşmeyen ürünler (1)').click();
    await expect(kart.locator('[data-gecmis-ozeti]')).toContainText('Eski <b>Merhem</b>');
    await denetle(page, '[data-tablo="0"]');

    deneme = page.waitForResponse('**/api/veri-tasima/kuru-calistir');
    await page.locator('#vt-aktar').click();
    await deneme;
    const onay = page.getByRole('dialog', { name: 'Veri aktarımını başlat' });
    await expect(onay).toContainText('2 satır ürününe, 2 satır müşterisine bağlandı');
    await denetle(page, '.modal-backdrop');
    await onay.getByRole('button', { name: 'Aktarımı başlat' }).click();
    const bitti = page.getByRole('dialog', { name: 'Aktarım tamamlandı' });
    await expect(bitti).toBeVisible({ timeout: 20000 });
    await expect(bitti).toContainText('1 ürün (1 satır) barkodla eşleşmedi');
    await denetle(page, '.modal-backdrop');
    await bitti.getByRole('button', { name: 'Tamam' }).click();
    expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM satislar').get().n).toBe(0);

    await page.locator('#vt-gecmis').getByRole('button', { name: 'Eşleşmeyen ürünleri göster' }).click();
    const liste = page.getByRole('dialog', { name: 'Eski program satışlarında eşleşmeyen ürünler' });
    await expect(liste).toContainText('Eski <b>Merhem</b>');
    await denetle(page, '.modal-backdrop');
    await liste.getByRole('button', { name: 'Kapat' }).click();

    await page.goto(eczam.base + '/#ilac-karti');
    await page.locator('#kart-ara').fill('Parol 500');
    await page.locator('#kart-liste [data-kart="1"]').click();
    const urun = page.locator('#kart-eski-satis');
    await expect(urun).toContainText('Eski programdan alınan aylık satış');
    await expect(urun.locator('tbody tr')).toHaveText([/Mart 2020\s*4/]);
    await denetle(page, '#kart-eski-satis');

    await page.goto(eczam.base + '/#musteriler');
    const musteri = page.locator('[data-action="gecmis"][data-id="1"]');
    await expect(musteri).toBeAttached();
    await musteri.click();
    const eski = page.locator('#musteri-eski-satis');
    await expect(eski).toContainText('Eski programdan alınan satışlar');
    await expect(eski.locator('tbody tr')).toHaveCount(2);
    await denetle(page, '.modal-backdrop');

    await page.goto(eczam.base + '/#veri-tasima');
    await page.locator('#vt-gecmis').getByRole('button', { name: 'Geri al' }).click();
    const geri = page.getByRole('dialog', { name: 'Aktarımı geri al' });
    await expect(geri.locator('[data-geri-alma-dokumu]')).toContainText('Geçmiş satış satırı: 3');
    await expect(geri).toContainText('2 ürün · 1 müşteri · 5 adet');
    await denetle(page, '.modal-backdrop');
    await geri.getByRole('button', { name: 'Evet, geri al' }).click();
    await expect(page.getByRole('dialog', { name: 'Aktarım geri alındı' })).toContainText('Eski programdan gelen 3 satış satırı kaldırıldı');
    await expect.poll(() => eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM gecmis_satislar').get().n).toBe(0);
    expect(hatalar).toEqual([]);
  });
}

test('süren aktarım iptal edilir ve İngilizce arayüzde yazılar çevrilir', async ({ page, eczam }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('eczam:web:dil', 'en'));
  await girisYap(page.request, eczam);
  // Küçük dosyanın aktarımı anında biter; süren aktarımın yanıtı burada verilir
  let iptal = false;
  await page.route('**/api/veri-tasima/aktarim', (r) => r.fulfill({ status: 202, json: {} }));
  await page.route('**/api/veri-tasima/aktarim/*', (r) => r.fulfill({ json: {
    durum: iptal ? 'tamamlandi' : 'suruyor', islenen: 2000, toplam: 200000, iptal_edilebilir: !iptal, iptal_istendi: iptal,
    sonuclar: iptal ? [{ kaynak: 'satis-dokumu.csv', tur: 'gecmis_satis', hata: 'Aktarım iptal edildi; bu tablodan hiçbir kayıt yazılmadı.', iptal: true }] : []
  } }));
  await page.route('**/api/veri-tasima/aktarim/*/iptal', (r) => { iptal = true; return r.fulfill({ json: { ok: true } }); });
  await page.goto(eczam.base + '/#veri-tasima');
  await page.locator('#vt-dosya').setInputFiles(DOSYA);
  await page.getByRole('button', { name: 'Import as past sales' }).click();
  await expect(page.locator('[data-onizleme]')).toContainText('3 rows will be added, 0 rows already exist, 1 rows have errors');
  await expect(page.locator('[data-gecmis-bilgi]')).toContainText('View only');
  await expect(page.locator('[data-alinmaz]')).toHaveText('Not imported (identity or health data)');
  await denetle(page, '[data-tablo="0"]');
  await page.locator('#vt-aktar').click();
  await page.locator('.modal-backdrop [data-action="onay"]').click();
  const dugme = page.getByRole('button', { name: 'Cancel import' });
  await expect(dugme).toBeVisible();
  await denetle(page, '#vt-govde');
  await dugme.click();
  await expect(page.getByRole('dialog', { name: 'Import cancelled' })).toBeVisible();
});

test('kasiyer müşterinin eski satışlarını görmez', async ({ page, eczam }) => {
  const sifre = 'GecmisSatis-kasiyer-7x!';
  const { hash, salt } = hashPassword(sifre);
  eczam.veritabani.prepare("UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0 WHERE kullanici_adi = 'kasiyer'").run(hash, salt);
  await page.request.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: 'kasiyer', sifre } });
  const istekler = [];
  page.on('request', (r) => { if (r.url().includes('gecmis-satis')) istekler.push(r.url()); });
  await page.goto(eczam.base + '/#musteriler');
  const musteri = page.locator('[data-action="gecmis"][data-id="1"]');
  await expect(musteri).toBeAttached();
  await musteri.click();
  await expect(page.locator('#musteri-eski-satis')).toBeHidden();
  await expect(page.getByRole('dialog')).toContainText('Satış Geçmişi');
  expect(istekler).toEqual([]);
});
