// Asistanın kayıt değiştirmesi: masaüstü penceresi ve 390 piksel telefon ekranı. Dış istek yapılmaz.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

// Sayfa soluktan belirirken ölçülen kontrast gerçek değildir; denetim yerleşmiş ekranda yapılır.
test.use({ reducedMotion: 'reduce' });

const AD = 'Yapay zekâ asistanı';
function urunEkle(eczam) {
  const db = eczam.veritabani;
  const id = db.prepare("INSERT INTO ilaclar(ad, satis_fiyati, kritik_stok, raf_konumu) VALUES ('Mavilin Tablet 20', 41.5, 5, 'A-3')").run().lastInsertRowid;
  db.prepare('INSERT INTO ilac_stok(ilac_id, sube_id, stok) VALUES (?, 1, 12)').run(id);
  // Ürün kartı bütün şubelerde ortaktır; asistan onu yalnız tek şubeli eczanede değiştirir.
  db.exec('PRAGMA foreign_keys = OFF; DELETE FROM subeler WHERE id <> 1; PRAGMA foreign_keys = ON');
  return () => db.prepare('SELECT raf_konumu FROM ilaclar WHERE id = ?').get(id).raf_konumu;
}
// Kart sınamaları: varsayılan tam yetkide kart çıkmaz
const hepSorsun = async (page, eczam) => expect((await page.request.put(eczam.base + '/api/asistan/yetki', { data: { mod: 'sor' } })).status()).toBe(200);
const erisilebilir = async (page, secici) => {
  const { violations } = await new AxeBuilder({ page }).include(secici).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join()}`)).toEqual([]);
};

test('masaüstü: yazılan değişiklik kartla onaylanır, geri alınır; ayar açılınca küçük düzeltme sorulmadan yapılır', async ({ page, eczam }) => {
  const raf = urunEkle(eczam);
  await girisYap(page.request, eczam);
  await hepSorsun(page, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  const ac = page.getByRole('button', { name: AD, exact: true });
  await ac.click();
  const kutu = page.getByRole('dialog', { name: AD, exact: true });
  const yaz = async (metin) => {
    await kutu.getByRole('textbox', { name: 'Mesajınız' }).fill(metin);
    await kutu.getByRole('textbox', { name: 'Mesajınız' }).press('Enter');
  };
  await yaz('mavilinin rafını b2 yap');
  const kart = kutu.getByRole('region', { name: 'İşlem onayı' });
  await expect(kart.first()).toContainText('A-3 → B2');
  expect(raf()).toBe('A-3');
  await erisilebilir(page, '#asistan-panel');
  await kart.first().getByRole('button', { name: 'Onayla' }).click();
  await expect(kart.first().getByRole('status')).toHaveText('Yapıldı');
  expect(raf()).toBe('B2');
  await kart.first().getByRole('button', { name: 'Geri al' }).click();
  await expect(kart.nth(1)).toContainText('B2 → A-3');
  await kart.nth(1).getByRole('button', { name: 'Onayla' }).click();
  await expect(kart.nth(1).getByRole('status')).toHaveText('Yapıldı');
  expect(raf()).toBe('A-3');
  await kutu.getByRole('button', { name: 'Kapat', exact: true }).click();

  await page.goto(eczam.base + '/#sistem');
  await page.getByRole('link', { name: 'Yapay zekâ', exact: true }).click();
  const ayar = page.getByRole('combobox', { name: 'Asistan değişiklikleri nasıl yapsın?' });
  await expect(ayar).toHaveValue('sor');
  await ayar.selectOption('kucuk');
  await expect(page.locator('#asistan-kucuk-kart').getByRole('status')).toContainText('Yalnız küçük düzeltmeler');
  await erisilebilir(page, '#asistan-kucuk-kart');
  await ac.click();
  await yaz('mavilinin rafını c1 yap');
  await expect(kutu.getByRole('region', { name: 'Yapılan işlemler' })).toContainText('A-3 → C1');
  expect(raf()).toBe('C1');
  await yaz('mavilinin fiyatını 45 yap');
  await expect(kart.last()).toContainText('45,00');
  await expect(kart.last().getByRole('button', { name: 'Onayla' })).toBeVisible();

  // Tam yetki: fiyat da sormadan değişir
  await page.locator('#asistan-panel').getByRole('button', { name: 'Kapat', exact: true }).click();
  await ayar.selectOption('tam');
  await expect(page.locator('#asistan-kucuk-kart').getByRole('status')).toContainText('sormadan yapılır');
  await ac.click();
  await yaz('mavilinin fiyatını 46 yap');
  await expect(kutu.getByRole('region', { name: 'Yapılan işlemler' }).last()).toContainText('46,00');
});

test('ayarlar: bölüm bazında kapatılan değiştirme izni kaydedilir ve uygulanır', async ({ page, eczam }) => {
  const raf = urunEkle(eczam);
  await girisYap(page.request, eczam);
  await hepSorsun(page, eczam);
  await page.goto(eczam.base + '/#sistem');
  await page.getByRole('link', { name: 'Yapay zekâ', exact: true }).click();
  const kart = page.getByRole('region', { name: 'Asistan araç izinleri' });
  const grup = kart.getByRole('group', { name: 'Yönetici' });
  await grup.getByText('Bölüm bölüm aç veya kapat').click();
  const kutu = grup.getByRole('checkbox', { name: 'Ürün kartı ve fiyat: değiştirme' });
  await expect(kutu).toBeChecked();
  await kutu.uncheck();
  await erisilebilir(page, '#asistan-izin-kart');
  await kart.getByRole('button', { name: 'İzinleri kaydet' }).click();
  await expect(kart.getByRole('status')).toHaveText('Asistan izinleri kaydedildi.');
  const r = await (await page.request.post(eczam.base + '/api/asistan', { data: { pencere: true, mesajlar: [{ rol: 'kullanici', metin: 'mavilinin rafını b2 yap' }] } })).json();
  expect(r.onaylar).toBeUndefined();
  expect(raf()).toBe('A-3');
});

test('telefonda 390 pikselde aynı kart görünür, tek dokunuşla yapılır ve geri alınır', async ({ page, eczam }) => {
  const raf = urunEkle(eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  await hepSorsun(page, eczam);
  await page.goto(eczam.base + '/mobil/#/asistan');
  await page.locator('#ai-metin').fill('mavilinin rafını b2 yap');
  await page.locator('.ai-gonder').click();
  const kart = page.getByRole('region', { name: 'İşlem onayı' });
  await expect(kart).toContainText('A-3 → B2');
  expect(raf()).toBe('A-3');
  await erisilebilir(page, '.ai-ekran');
  const onayla = kart.getByRole('button', { name: 'Onayla' });
  expect((await onayla.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(0);
  await onayla.click();
  await expect(kart).toContainText('Yapıldı');
  expect(raf()).toBe('B2');
  await kart.getByRole('button', { name: 'Geri al' }).click();
  await expect(kart.last()).toContainText('B2 → A-3');
  await kart.last().getByRole('button', { name: 'Vazgeç' }).click();
  await expect(kart.last()).toContainText('Vazgeçildi');
  expect(raf()).toBe('B2');
});

const pencereAc = async (page, eczam) => {
  await girisYap(page.request, eczam);
  await hepSorsun(page, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await page.getByRole('button', { name: AD, exact: true }).click();
  return page.getByRole('dialog', { name: AD, exact: true });
};
const KOPUK = 'Eczam’a ulaşılamıyor. Bağlantıyı kontrol edip tekrar deneyin.';

test('masaüstü: tek kopma Gönder düğmesini kapatmaz, yazı kaybolmaz ve yeniden gönderilir', async ({ page, eczam }) => {
  const raf = urunEkle(eczam);
  const kutu = await pencereAc(page, eczam);
  const metin = kutu.getByRole('textbox', { name: 'Mesajınız' });
  const gonder = kutu.getByRole('button', { name: 'Gönder', exact: true });
  const durum = kutu.locator('#asistan-durum');
  await page.route('**/api/asistan', (route) => route.abort('connectionreset'), { times: 1 });
  await metin.fill('mavilinin rafını b2 yap');
  await gonder.click();
  await expect(durum).toHaveText(KOPUK);
  await expect(metin).toHaveValue('mavilinin rafını b2 yap');
  await expect(gonder).toBeEnabled();
  await gonder.click();
  await expect(kutu.getByRole('region', { name: 'İşlem onayı' })).toContainText('A-3 → B2');
  await expect(durum).not.toHaveText(KOPUK);
  await expect(durum).not.toContainText('anahtar');
  expect(raf()).toBe('A-3');
});

test('masaüstü: durum hiç okunamadıysa ya da ağ kapandıysa da pencere kapatılmadan yeniden denenir', async ({ page, eczam, context }) => {
  urunEkle(eczam);
  let kopuk = true;
  await page.route('**/api/asistan/durum?pencere=1', (route) => (kopuk ? route.abort() : route.continue()));
  const kutu = await pencereAc(page, eczam);
  const metin = kutu.getByRole('textbox', { name: 'Mesajınız' });
  const gonder = kutu.getByRole('button', { name: 'Gönder', exact: true });
  const durum = kutu.locator('#asistan-durum');
  await expect(durum).toHaveText(KOPUK);
  await metin.fill('mavilin stoku');
  await gonder.click();
  await expect(durum).toHaveText(KOPUK);
  await expect(metin).toHaveValue('mavilin stoku');
  kopuk = false;
  await gonder.click();
  await expect(kutu.getByRole('log')).toContainText('Mavilin Tablet 20');

  await context.setOffline(true);
  await expect(durum).toHaveText(KOPUK);
  await metin.fill('mavilin rafı');
  await expect(gonder).toBeEnabled();
  await context.setOffline(false);
  await expect(durum).not.toHaveText(KOPUK);
  await gonder.click();
  await expect(kutu.getByRole('log')).toContainText('A-3');
});

for (const [en, boy, enAz] of [[1280, 800, 400], [1024, 600, 230]]) {
  test(`masaüstü ${en}×${boy}: ileti alanı geniştir, panel ekrana sığar`, async ({ page, eczam }) => {
    urunEkle(eczam);
    await page.setViewportSize({ width: en, height: boy });
    const kutu = await pencereAc(page, eczam);
    await expect(kutu.locator('#asistan-oneriler')).toBeVisible();
    const ileti = kutu.getByRole('textbox', { name: 'Mesajınız' });
    await ileti.fill('mavilin stoku');
    await kutu.getByRole('button', { name: 'Gönder', exact: true }).click();
    await expect(kutu.locator('.asistan-mesaj')).toHaveCount(2);
    expect((await kutu.locator('#asistan-mesajlar').boundingBox()).height).toBeGreaterThanOrEqual(enAz);
    expect((await kutu.locator('#asistan-mesajlar').boundingBox()).width).toBeGreaterThanOrEqual(420);
    const panel = await kutu.boundingBox();
    expect(panel.y + panel.height).toBeLessThanOrEqual(boy);
    expect(panel.x + panel.width).toBeLessThanOrEqual(en);
    expect(await kutu.evaluate((n) => n.scrollHeight - n.clientHeight)).toBeLessThanOrEqual(1);
  });
}

test('masaüstü: onaylanan ve sorulmadan yapılan işlemde "Yapıldı" bir kez yazar', async ({ page, eczam }) => {
  const raf = urunEkle(eczam);
  const kutu = await pencereAc(page, eczam);
  const yaz = async (metin) => {
    await kutu.getByRole('textbox', { name: 'Mesajınız' }).fill(metin);
    await kutu.getByRole('textbox', { name: 'Mesajınız' }).press('Enter');
  };
  const kac = async (yer) => ((await yer.innerText()).match(/Yapıldı/g) || []).length;
  await yaz('mavilinin rafını b2 yap');
  const kart = kutu.getByRole('region', { name: 'İşlem onayı' });
  await kart.getByRole('button', { name: 'Onayla' }).click();
  await expect(kart.getByRole('status')).toHaveText('Yapıldı');
  expect(await kac(kart)).toBe(1);
  expect(raf()).toBe('B2');

  const ayar = eczam.base + '/api/asistan/yetki';
  expect((await page.request.put(ayar, { data: { mod: 'kucuk' } })).ok()).toBe(true);
  await yaz('mavilinin rafını c1 yap');
  await expect(kutu.getByRole('region', { name: 'Yapılan işlemler' })).toContainText('B2 → C1');
  expect(await kac(kutu.locator('.asistan-mesaj').last())).toBe(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/mobil/#/asistan');
  await page.locator('#ai-metin').fill('mavilinin rafını d4 yap');
  await page.locator('.ai-gonder').click();
  await expect(page.getByRole('region', { name: 'Yapılan işlemler' })).toContainText('C1 → D4');
  expect(await kac(page.locator('.balon.asistan').last())).toBe(1);
});

test('telefon: Onayla dolu, Vazgeç çerçevelidir; açık ve koyu temada okunur', async ({ page, eczam }) => {
  urunEkle(eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  await hepSorsun(page, eczam);
  await page.goto(eczam.base + '/mobil/#/asistan');
  await page.locator('#ai-metin').fill('mavilinin rafını b2 yap');
  await page.locator('.ai-gonder').click();
  const kart = page.getByRole('region', { name: 'İşlem onayı' });
  const zemin = (ad) => kart.getByRole('button', { name: ad }).evaluate((n) => globalThis.getComputedStyle(n).backgroundColor);
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    expect(await zemin('Onayla')).not.toBe(await zemin('Vazgeç'));
    for (const ad of ['Onayla', 'Vazgeç']) expect((await kart.getByRole('button', { name: ad }).boundingBox()).height).toBeGreaterThanOrEqual(44);
    await erisilebilir(page, '.ai-ekran');
  }
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(0);
});

test('320 pikselde onay kartı web ve telefon ekranında yana taşmaz', async ({ page, eczam }) => {
  urunEkle(eczam);
  // Boşluksuz uzun raf adı kartı en çok zorlayan durumdur.
  eczam.veritabani.prepare("UPDATE ilaclar SET raf_konumu = 'DEPOARKADOLAPUSTGOZSOLTARAFNUMARAUCYUZYIRMIBIR'").run();
  await page.setViewportSize({ width: 320, height: 568 });
  await girisYap(page.request, eczam);
  await hepSorsun(page, eczam);
  const tasanlar = (kok) => page.locator(kok).evaluate((n) => [n, ...n.querySelectorAll('*')]
    .filter((e) => e.checkVisibility() && (e.getBoundingClientRect().right > globalThis.innerWidth + 0.5 || e.getBoundingClientRect().left < -0.5))
    .map((e) => `${e.tagName}.${e.className}`));
  const sayfaTasmasi = () => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth);

  await page.goto(eczam.base + '/#anasayfa');
  await page.getByRole('button', { name: AD, exact: true }).click();
  const kutu = page.getByRole('dialog', { name: AD, exact: true });
  await kutu.getByRole('textbox', { name: 'Mesajınız' }).fill('mavilinin rafını b2 yap');
  await kutu.getByRole('button', { name: 'Gönder', exact: true }).click();
  await expect(kutu.getByRole('region', { name: 'İşlem onayı' })).toContainText('→ B2');
  expect(await tasanlar('#asistan-panel')).toEqual([]);
  expect(await kutu.locator('#asistan-mesajlar').evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(0);
  // Üst çubuk sayfayı yana kaydırmaz, alt gezinme asistan düğmesinin altına girmez, Kapat alt satıra düşmez.
  expect(await sayfaTasmasi()).toBeLessThanOrEqual(0);
  const sag = async (secici) => { const k = await page.locator(secici).boundingBox(); return k.x + k.width; };
  expect(await sag('#kullanici-btn')).toBeLessThanOrEqual(320);
  expect(await sag('#alt-menu-btn')).toBeLessThanOrEqual(await sag('#alt-cubuk'));
  const orta = async (ad) => { const k = await kutu.getByRole('button', { name: ad, exact: true }).boundingBox(); return k.y + k.height / 2; };
  expect(Math.abs(await orta('Kapat') - await orta('Yeni konuşma'))).toBeLessThan(2);

  await page.goto(eczam.base + '/mobil/#/asistan');
  await page.locator('#ai-metin').fill('mavilinin rafını b2 yap');
  await page.locator('.ai-gonder').click();
  await expect(page.getByRole('region', { name: 'İşlem onayı' })).toContainText('→ B2');
  expect(await tasanlar('.ai-ekran')).toEqual([]);
  expect(await sayfaTasmasi()).toBeLessThanOrEqual(0);
});

for (const telefonEkrani of [false, true]) {
  test(`${telefonEkrani ? 'telefon' : 'masaüstü'}: yeni kart gelince eskisi kapanır ve bunu yazar; tedarikçi telefonu kartta açık görünür`, async ({ page, eczam }) => {
    const raf = urunEkle(eczam);
    eczam.veritabani.prepare("INSERT INTO tedarikciler (firma_adi, telefon) VALUES ('Nevzat Ecza', '0312 555 00 11')").run();
    let yaz;
    if (telefonEkrani) {
      await page.setViewportSize({ width: 390, height: 844 });
      await girisYap(page.request, eczam);
  await hepSorsun(page, eczam);
      await page.goto(eczam.base + '/mobil/#/asistan');
      yaz = async (metin) => {
        await page.locator('#ai-metin').fill(metin);
        await page.locator('.ai-gonder').click();
      };
    } else {
      const kutu = await pencereAc(page, eczam);
      yaz = async (metin) => {
        await kutu.getByRole('textbox', { name: 'Mesajınız' }).fill(metin);
        await kutu.getByRole('textbox', { name: 'Mesajınız' }).press('Enter');
      };
    }
    const kart = page.getByRole('region', { name: 'İşlem onayı' });
    await yaz('mavilinin rafını b2 yap');
    await expect(kart).toContainText('A-3 → B2');
    await yaz('nevzat eczanın telefonunu 0312 555 00 22 yap');
    await expect(kart).toHaveCount(2);
    await expect(kart.first()).toContainText('Vazgeçildi');
    await expect(kart.first().getByRole('button', { name: 'Onayla' })).toHaveCount(0);
    await expect(kart.last()).toContainText('0312 555 00 11 → 0312 555 00 22');
    await yaz('vazgeç');
    await expect(kart.last()).toContainText('Vazgeçildi');
    await expect(kart.getByRole('button', { name: 'Onayla' })).toHaveCount(0);
    expect(raf()).toBe('A-3');
  });
}
