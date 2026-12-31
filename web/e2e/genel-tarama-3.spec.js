// Genel tarama 3: otomatik sipariş listesinde depo seçimi, X raporu etiketleri, telefondaki iki nakit etiketi.
const { test, expect, girisYap } = require('./yardimcilar');

function urunVeSatis(vt, ad) {
  const id = Number(vt.prepare('INSERT INTO ilaclar (ad, alis_fiyati, satis_fiyati) VALUES (?, 10, 20)').run(ad).lastInsertRowid);
  vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 1)').run(id);
  const sid = Number(vt.prepare("INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, tarih) VALUES (1, 600, 600, datetime('now'))").run().lastInsertRowid);
  vt.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, ?, 30, 20, 10, 600)').run(sid, id, ad);
  return id;
}

test('otomatik sipariş: depo seçilince grup işaretlenir, toplam güncellenir, taslak oluşur', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const id = urunVeSatis(vt, 'E2E ALIMSIZ ÜRÜN');
  const depo = Number(vt.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('E2E Deposu')").run().lastInsertRowid);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#siparisler');
  await page.locator('#oto-siparis-btn').click();
  const pencere = page.locator('.modal-backdrop').filter({ hasText: 'Otomatik sipariş listesi' });
  const grup = pencere.locator('[data-grup]').filter({ hasText: 'E2E ALIMSIZ ÜRÜN' });
  const kutu = grup.locator('.os-grup');
  const urun = grup.locator('tr', { hasText: 'E2E ALIMSIZ ÜRÜN' });
  await expect(kutu).not.toBeChecked();
  await grup.getByLabel('Sipariş deposu').selectOption(String(depo));
  await expect(kutu).toBeChecked();
  // Listedeki başka ürünler (örnek veri) hesaba karışmasın
  const digerleri = grup.locator('tbody tr').filter({ hasNotText: 'E2E ALIMSIZ ÜRÜN' }).locator('.os-kalem');
  for (const k of await digerleri.all()) await k.uncheck();
  await urun.locator('.os-kalem').uncheck();
  await expect(kutu).not.toBeChecked();
  await urun.locator('.os-kalem').check();
  await expect(kutu).toBeChecked();
  await urun.locator('.os-adet').fill('5');
  await expect(grup.locator('.os-tutar')).toContainText('50,00');
  // Diğer grupları dışarıda bırak
  for (const g of await pencere.locator('.os-grup:checked').all()) {
    if (!(await g.evaluate((el) => el.closest('[data-grup]').textContent.includes('E2E ALIMSIZ ÜRÜN')))) await g.uncheck();
  }
  await pencere.getByRole('button', { name: 'Seçilenleri taslak sipariş yap' }).click();
  await expect(pencere).toHaveCount(0);
  expect(vt.prepare('SELECT k.istenen_adet FROM siparis_kalemleri k JOIN siparisler s ON s.id = k.siparis_id WHERE s.tedarikci_id = ? AND k.ilac_id = ?').get(depo, id).istenen_adet).toBe(5);
});

test('X raporunda toplam, saatlik ve personel cirosu aynı kuraldır (iadeler düşülmüş)', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#kasa-kapanisi');
  await page.locator('#x-raporu-btn').click();
  const x = page.locator('.modal-genis');
  await expect(x).toContainText('Toplam ciro (iadeler düşülmüş)');
  await expect(x.getByRole('columnheader', { name: 'Ciro', exact: true })).toHaveCount(2);
});

test('telefonda Günün kasası ve Gün sonu nakit satırları hangi rakam olduğunu söyler', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/kasa');
  await expect(page.getByText('Nakit (kasa giriş-çıkışı dahil)', { exact: true })).toBeVisible();
  await page.goto(eczam.base + '/mobil/#/gun-sonu');
  await expect(page.getByText('Nakit (kasa giriş-çıkışı hariç)', { exact: true })).toBeVisible();
});
