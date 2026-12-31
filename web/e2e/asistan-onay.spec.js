const { test, expect, girisYap } = require('./yardimcilar');
const app = require('../server/app');

test('asistan izinleri rehberle bulunur ve kaydedildikten sonra araç listesine uygulanır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sistem');
  await page.getByRole('link', { name: 'Yapay zekâ', exact: true }).click();
  const bolum = page.locator('#ayar-grup-yapay-zeka');
  await bolum.getByText('Nasıl kullanılır?', { exact: true }).click();
  await expect(bolum.getByText(/bu şubede her rolün/)).toBeVisible();
  const kart = page.getByRole('region', { name: 'Asistan araç izinleri' });
  const yazma = kart.getByRole('group', { name: 'Yönetici' }).getByRole('checkbox', { name: 'Onaylı işlem' });
  await expect(yazma).toBeChecked();
  await yazma.uncheck();
  await kart.getByRole('button', { name: 'İzinleri kaydet' }).click();
  await expect(kart.getByRole('status')).toHaveText('Asistan izinleri kaydedildi.');
  const liste = await page.request.get(eczam.base + '/api/asistan/araclar');
  expect(liste.ok()).toBeTruthy();
  const { araclar } = await liste.json();
  expect(araclar.some((arac) => arac.tur === 'yazma')).toBe(false);
  expect(araclar.some((arac) => arac.tur === 'okuma')).toBe(true);
  await page.reload();
  await page.getByRole('link', { name: 'Yapay zekâ', exact: true }).click();
  await expect(yazma).not.toBeChecked();
});

test('390 pikselde sunucu farkı görünür, vazgeçme yazmaz ve onay klavyeyle çalışır', async ({ page, eczam }) => {
  const { sube_id } = eczam.veritabani.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  const fatura_id = eczam.veritabani.prepare(`
    INSERT INTO faturalar(sube_id, kaynak, fatura_no, tarih, vade_tarihi, durum)
    VALUES (?, 'elle', 'DENEME <img onerror="">', '2027-01-01', '2027-01-10', 'kontrol')
  `).run(sube_id).lastInsertRowid;
  const vade = () => eczam.veritabani.prepare('SELECT vade_tarihi FROM faturalar WHERE id = ?').get(fatura_id).vade_tarihi;

  // Yerel onay akışı sağlayıcıya hiç ulaşmamalı. API ve onay rotaları gerçektir.
  app.locals.asistanIstemcisi = { beta: { messages: { toolRunner: async () => {
    throw new Error('Yerel işlem sağlayıcıya gönderilemez');
  } } } };

  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await girisYap(page.request, eczam);
    // Onay kartı sınanıyor; varsayılan tam yetkide kart çıkmaz
    await page.request.put(eczam.base + '/api/asistan/yetki', { data: { mod: 'sor' } });
    await page.goto(eczam.base + '/#anasayfa');
    await page.getByRole('button', { name: 'Yapay zekâ asistanı' }).click();
    const panel = page.getByRole('dialog', { name: 'Yapay zekâ asistanı' });
    const metin = panel.getByRole('textbox', { name: 'Mesajınız' });
    const kartlar = panel.getByRole('region', { name: 'İşlem onayı' });
    const gonder = async () => {
      await metin.fill('İşlem: ' + JSON.stringify({ ad: 'fatura.vade-degistir', girdi: { fatura_id: Number(fatura_id), vade_tarihi: '2027-01-15' } }));
      await metin.press('Enter');
    };
    await gonder();
    const ilkKart = kartlar.first();
    await expect(ilkKart.getByText('Vade: 10.01.2027 → 15.01.2027')).toBeVisible();
    await expect(ilkKart.getByText('DENEME <img onerror="">', { exact: false })).toBeVisible();
    await expect(ilkKart.locator('img')).toHaveCount(0);
    await expect(ilkKart.getByText(/Kalan süre [45]:\d{2}/)).toBeVisible();
    await expect(panel.getByText(/Onaylarsanız yapacağım/)).toBeVisible();
    await expect(panel.getByText(/Sahte fark/)).toHaveCount(0);
    await expect(metin).toBeFocused();
    expect(vade()).toBe('2027-01-10');
    await ilkKart.getByRole('button', { name: 'Vazgeç' }).click();
    await expect(ilkKart.getByRole('status')).toHaveText('Vazgeçildi');
    expect(vade()).toBe('2027-01-10');

    await gonder();
    const sonKart = kartlar.nth(1);
    await expect(sonKart.getByText('Vade: 10.01.2027 → 15.01.2027')).toBeVisible();
    const boyutlar = await panel.evaluate((el) => ({
      sayfa: globalThis.document.documentElement.scrollWidth,
      panel: el.scrollWidth,
      genislik: el.clientWidth
    }));
    expect(boyutlar.sayfa).toBe(390);
    expect(boyutlar.panel).toBe(boyutlar.genislik);
    const onay = sonKart.getByRole('button', { name: 'Onayla' });
    await expect(onay).toBeVisible();
    await expect(onay).not.toBeFocused();
    await onay.dispatchEvent('click');
    await expect(sonKart.getByRole('status')).toBeEmpty();
    expect(vade()).toBe('2027-01-10');
    await onay.focus();
    await page.keyboard.press('Enter');
    await expect(sonKart.getByRole('status')).toHaveText('Yapıldı');
    expect(vade()).toBe('2027-01-15');
    await sonKart.getByRole('button', { name: 'Sayfayı aç' }).click();
    await expect(page).toHaveURL(/#faturalar$/);
  } finally {
    delete app.locals.asistanIstemcisi;
  }
});
