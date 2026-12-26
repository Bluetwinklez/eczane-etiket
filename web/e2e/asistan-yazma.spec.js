// Asistanın kayıt değiştirmesi: masaüstü penceresi ve 390 piksel telefon ekranı. Dış istek yapılmaz.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const AD = 'Yapay zekâ asistanı';
function urunEkle(eczam) {
  const db = eczam.veritabani;
  const id = db.prepare("INSERT INTO ilaclar(ad, satis_fiyati, kritik_stok, raf_konumu) VALUES ('Mavilin Tablet 20', 41.5, 5, 'A-3')").run().lastInsertRowid;
  db.prepare('INSERT INTO ilac_stok(ilac_id, sube_id, stok) VALUES (?, 1, 12)').run(id);
  // Ürün kartı bütün şubelerde ortaktır; asistan onu yalnız tek şubeli eczanede değiştirir.
  db.exec('PRAGMA foreign_keys = OFF; DELETE FROM subeler WHERE id <> 1; PRAGMA foreign_keys = ON');
  return () => db.prepare('SELECT raf_konumu FROM ilaclar WHERE id = ?').get(id).raf_konumu;
}
const erisilebilir = async (page, secici) => {
  const { violations } = await new AxeBuilder({ page }).include(secici).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join()}`)).toEqual([]);
};

test('masaüstü: yazılan değişiklik kartla onaylanır, geri alınır; ayar açılınca küçük düzeltme sorulmadan yapılır', async ({ page, eczam }) => {
  const raf = urunEkle(eczam);
  await girisYap(page.request, eczam);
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
  const ayar = page.getByRole('checkbox', { name: 'Küçük düzeltmeleri sormadan yap' });
  await expect(ayar).not.toBeChecked();
  await ayar.click();
  await expect(page.locator('#asistan-kucuk-kart').getByRole('status')).toContainText('Açık:');
  await erisilebilir(page, '#asistan-kucuk-kart');
  await ac.click();
  await yaz('mavilinin rafını c1 yap');
  await expect(kutu.getByRole('region', { name: 'Yapılan işlemler' })).toContainText('A-3 → C1');
  expect(raf()).toBe('C1');
  await yaz('mavilinin fiyatını 45 yap');
  await expect(kart.last()).toContainText('45,00');
  await expect(kart.last().getByRole('button', { name: 'Onayla' })).toBeVisible();
});

test('ayarlar: bölüm bazında kapatılan değiştirme izni kaydedilir ve uygulanır', async ({ page, eczam }) => {
  const raf = urunEkle(eczam);
  await girisYap(page.request, eczam);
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
