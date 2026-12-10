// Ana sayfa: onay bekleyen ve okunamayan alis faturalari (eski aydan da) kart olarak gorunur; "Faturalar" baglantisi
// ve bildirim, o durumdaki butun faturalari tarih sinirsiz listeler (bu aydan eski fatura gizli kalmaz).
const { test, expect, girisYap } = require('./yardimcilar');

test('ana sayfada onay bekleyen ve okunamayan fatura kartlari; tiklayinca eski aydakiler de listelenir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const vt = eczam.veritabani;
  const ekle = (durum, no, ted) => vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tedarikci_ad, tarih, toplam) VALUES (1, 'elle', ?, ?, ?, '2025-03-10', 120)").run(durum, no, ted);
  ekle('okundu', 'ESKI-1', 'Eski Depo');
  ekle('kontrol', 'ESKI-2', 'Eski Depo');
  ekle('hata', 'BOZUK-1', 'Bozuk Depo');
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(eczam.base + '/#anasayfa');
  await expect(page.locator('.v15-card', { hasText: 'Eski Depo' })).toHaveCount(2);
  await expect(page.locator('.v15-card', { hasText: 'Bozuk Depo' })).toContainText('okunamadı');

  await page.locator('a.v15-tool', { hasText: 'Faturalar' }).click();
  await expect(page).toHaveURL(/#faturalar$/);
  await expect(page.locator('#fa-durum')).toHaveValue('onay_bekleyen');
  const satirlar = page.locator('#fa-liste-kart tbody tr');
  await expect(satirlar.filter({ hasText: 'ESKI-1' })).toHaveCount(1);
  await expect(satirlar.filter({ hasText: 'ESKI-2' })).toHaveCount(1);
  await expect(satirlar.filter({ hasText: 'BOZUK-1' })).toHaveCount(0);

  // Bildirimdeki adres de calisir
  await page.goto(eczam.base + '/#faturalar?durum=hata');
  await expect(page.locator('#fa-durum')).toHaveValue('hata');
  await expect(page.locator('#fa-liste-kart tbody tr').filter({ hasText: 'BOZUK-1' })).toHaveCount(1);
  expect(hatalar).toEqual([]);
});
