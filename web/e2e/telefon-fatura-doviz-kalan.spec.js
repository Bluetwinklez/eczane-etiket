// Telefon: ödenmemiş kartında kalan borç ve iki başlık; dövizli fatura kendi parasıyla; ayrıntı açılınca eski kart yenilenir.
const { test, expect, girisYap } = require('./yardimcilar');
const hazirla = require('./yardimci-doviz-kalan');

test('ödenmemiş kartları kalanı yazar, toplam kalanların toplamıdır', async ({ page, eczam }) => {
  const { odenen, avro } = hazirla(eczam.veritabani);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/mobil/#/faturalar`);
  const kart = (no) => page.locator('#fl-liste .fl-ac', { hasText: no });
  await expect(kart('KLN-3')).toContainText('622,00 EUR');
  await expect(kart('KLN-3')).not.toContainText('TL');

  await page.locator('[data-suzgec="odenmemis"]').click();
  await expect(page.locator(`[data-sira-id="${odenen}"] .fl-sag`)).toContainText('Kalan 422,00 TL');
  await expect(page.locator(`[data-sira-id="${odenen}"] .fl-sag`)).toContainText('Tutar 622,00 TL');
  await expect(page.locator(`[data-sira-id="${avro}"] .fl-sag`)).toContainText('Kalan 622,00 EUR');
  const toplam = page.locator('#fl-kalan');
  await expect(toplam).toContainText('Kalan toplam 722,00 TL + 622,00 EUR');
  await expect(toplam).toContainText('Borca işlenenlerde kalan 422,00 TL');
  await expect(toplam).toContainText('Henüz borca işlenmeyenlerde kalan 300,00 TL + 622,00 EUR');
  await expect(page.locator('#fl-liste .fl-grup')).toHaveText(['Borca işlenenler', 'Henüz borca işlenmeyenler']);
});

test('başka cihazda onaylanan faturanın kartı ayrıntı açılınca yenilenir', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const { bekleyen } = hazirla(db);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/mobil/#/faturalar`);
  const kart = page.locator(`[data-sira-id="${bekleyen}"]`);
  await expect(kart).toContainText('Okundu');
  db.prepare("UPDATE faturalar SET durum = 'onaylandi', revizyon = revizyon + 1 WHERE id = ?").run(bekleyen);
  await kart.click();
  await expect(page.locator('dialog.ft-kalem-pencere')).toBeVisible();
  await expect(kart).toContainText('Onaylandı');
});
