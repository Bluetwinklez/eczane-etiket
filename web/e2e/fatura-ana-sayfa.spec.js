// Ana sayfa: onay bekleyen ve okunamayan alis faturalari (eski aydan da) kart olarak gorunur; "Faturalar" baglantisi
// ve bildirim, o durumdaki butun faturalari tarih sinirsiz listeler (bu aydan eski fatura gizli kalmaz).
const { test, expect, girisYap } = require('./yardimcilar');
const { AxeBuilder } = require('@axe-core/playwright');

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
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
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

test('mükerrer belge listede ayırt edilir, toplamları etkilemez ve mevcut faturayı açar', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const asil = Number(vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, toplam, kdv) VALUES (1, 'elle', 'okundu', 'SENTETIK-ASIL', 110, 10)").run().lastInsertRowid);
  const tekrar = Number(vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, hata, toplam, kdv) VALUES (1, 'foto', 'hata', ?, 999, 99)")
    .run(`Bu belge #${asil} numaralı faturayla eşleşiyor.`).lastInsertRowid);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#faturalar');
  const satir = page.locator(`#fa-liste-kart tr[data-id="${tekrar}"]`);
  await expect(satir).toContainText('Mükerrer belge');
  await expect(satir.locator('.badge.warn')).toHaveText('Mükerrer');
  await expect(satir).not.toContainText('Numarasız fatura');
  await expect(satir).not.toContainText('Okunamadı');
  await expect(page.locator('#fa-liste-baslik')).toContainText('(2)');
  await expect(page.locator('.fa-liste-toplam strong')).toContainText('110,00');
  await expect(page.locator('.fa-liste-toplam small')).toContainText('10,00');
  await expect(page.locator('[data-fa-durum="onay_bekleyen"]')).toContainText('1');
  for (const tema of ['light', 'dark']) {
    await page.locator('html').evaluate((el, deger) => el.setAttribute('data-theme', deger), tema);
    // Renk geçişi bitmeden ölçülen ara renk hiçbir temanın rengi değildir
    await page.locator('html').evaluate((el) => Promise.allSettled(el.ownerDocument.getAnimations().filter((a) => a.transitionProperty).map((a) => a.finished)));
    const sonuc = await new AxeBuilder({ page }).include('#fa-liste-kart').withRules(['color-contrast']).analyze();
    expect(sonuc.violations).toEqual([]);
    expect(sonuc.passes.some((kural) => kural.id === 'color-contrast')).toBe(true);
  }
  await satir.getByRole('link', { name: `Mevcut faturayı aç (#${asil})` }).click();
  await expect(page.locator('#fa-form [name="fatura_no"]')).toHaveValue('SENTETIK-ASIL');
});
