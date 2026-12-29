// Özel sigortada hasta payı ve kurum ödemesi fazlası, iki planlı müşteri
const { test, expect, girisYap } = require('./yardimcilar');

const sube = "(SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin')";
let hatalar;

test.beforeEach(async ({ page, eczam }) => {
  hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
});
test.afterEach(() => expect(hatalar).toEqual([]));

async function borclu(page, eczam, ad, borc) {
  const { id } = await (await page.request.post(eczam.base + '/api/musteriler', { data: { ad_soyad: ad } })).json();
  eczam.veritabani.prepare(`INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, ${sube}, 'borc', ?, 'Deneme borcu')`).run(id, borc);
  return id;
}

test('özel sigortalı satışta büyük kutu hasta payını gösterir; kayıt tam tutarla yazılır', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  vt.prepare("INSERT INTO sigorta_kurumlari (sube_id, ad) VALUES (1, 'Pay Sigorta')").run();
  const { satis_fiyati: fiyat } = vt.prepare("SELECT satis_fiyati FROM ilaclar WHERE ad = 'Parol 500mg 20 Tablet'").get();
  const tl = (n) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL';
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#satis');
  await page.locator('#pos-arama').fill('Parol 500');
  await page.locator('#arama-tbody tr[data-id]').filter({ hasText: 'Parol 500mg 20 Tablet' }).click();
  const kutu = page.locator('#sepet-toplam');
  await expect(kutu).toHaveText(tl(fiyat));
  await page.locator('#pos-sigorta summary').click();
  await page.locator('#pos-sigorta-kurum').selectOption({ label: 'Pay Sigorta' });
  await page.locator('#pos-sigorta-tutar').fill('5');
  await expect(kutu).toHaveText(tl(fiyat - 5));
  await page.locator('#pos-sigorta-kurum').selectOption('');
  await expect(kutu).toHaveText(tl(fiyat));
  await page.locator('#pos-sigorta-kurum').selectOption({ label: 'Pay Sigorta' });
  await expect(kutu).toHaveText(tl(fiyat - 5));
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toBeVisible();
  expect(vt.prepare('SELECT toplam_tutar, sigorta_tutari FROM satislar ORDER BY id DESC LIMIT 1').get()).toEqual({ toplam_tutar: fiyat, sigorta_tutari: 5 });
});

test('kurumun alacağından fazla ödemesi fark söylenerek sorulur', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const id = Number(vt.prepare("INSERT INTO sigorta_kurumlari (sube_id, ad) VALUES (1, 'Fazla Sigorta')").run().lastInsertRowid);
  vt.prepare("INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, odeme_tipi, sigorta_kurum_id, sigorta_tutari) VALUES (1, 50, 50, 'nakit', ?, 50)").run(id);
  const sayi = () => vt.prepare('SELECT COUNT(*) AS n FROM sigorta_tahsilatlari').get().n;
  await page.goto(eczam.base + '/#ozel-sigorta');
  await page.locator(`[data-tahsilat="${id}"]`).click();
  await page.locator('#os-t-form [name=tutar]').fill('80');
  const kaydet = page.locator('#os-t-form button[type=submit]');
  await kaydet.click();
  const soru = page.locator('.modal-backdrop').filter({ has: page.locator('[data-uyari-onay]') });
  await expect(soru).toContainText('alacaktan 30,00 TL fazla');
  await soru.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(soru).toHaveCount(0);
  expect(sayi()).toBe(0);
  await kaydet.click();
  await soru.locator('[data-uyari-onay]').click();
  await expect.poll(sayi).toBe(1);
});

test('iki açık planı kalmış müşteride ikisi de görünür ve ayrı ayrı iptal edilir', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const id = await borclu(page, eczam, 'İki Planlı Deneme', 700);
  const { son } = vt.prepare('SELECT MAX(id) AS son FROM cari_hareketler WHERE musteri_id = ?').get(id);
  for (const toplam of [400, 300]) {
    const plan = vt.prepare("INSERT INTO odeme_planlari (musteri_id, toplam, taksit_sayisi, baslangic_hareket_id, durum) VALUES (?, ?, 2, ?, 'aktif')").run(id, toplam, son).lastInsertRowid;
    for (const sira of [1, 2]) vt.prepare("INSERT INTO odeme_plani_taksitleri (plan_id, sira, vade, tutar) VALUES (?, ?, date('now', '+10 days'), ?)").run(plan, sira, toplam / 2);
  }
  await page.goto(eczam.base + '/#veresiye');
  await page.locator('#veresiye-tbody tr', { hasText: 'İki Planlı Deneme' }).locator('button[data-musteri]').click();
  const bolum = page.locator('#plan-bolumu');
  await expect(bolum).toContainText('2 açık ödeme planı var');
  await expect(bolum).toContainText('Plan tutarı 400,00 TL');
  await expect(bolum).toContainText('Plan tutarı 300,00 TL');
  await bolum.locator('[data-action="plan-iptal"]').nth(1).click();
  await page.locator('[data-uyari-onay]').click();
  await expect(bolum.locator('[data-action="plan-iptal"]')).toHaveCount(1);
  await expect(bolum).toContainText('Plan tutarı 400,00 TL');
  await expect(bolum).not.toContainText('açık ödeme planı var');
});
