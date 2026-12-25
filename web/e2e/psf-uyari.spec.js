const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce' });

function belge(db, psf = 120) {
  const urun = Number(db.prepare(`INSERT INTO ilaclar(ad,barkod,alis_fiyati,satis_fiyati)
    VALUES ('Sentetik PSF <ürünü>', '9900000099911', 25, 100)`).run().lastInsertRowid);
  db.prepare("INSERT INTO tedarikciler(firma_adi,vergi_no) VALUES ('Sentetik PSF Deposu','7800000005')").run();
  const f = Number(db.prepare(`INSERT INTO faturalar(sube_id,kaynak,durum,tedarikci_ad,tedarikci_vkn,fatura_no,tarih,para_birimi,kdv_haric,kdv,toplam)
    VALUES (1,'elle','onaylandi','Sentetik PSF Deposu','7800000005','PSF-E2E','2026-12-10','TRY',50,5,55)`).run().lastInsertRowid);
  const ekle = db.prepare(`INSERT INTO fatura_kalemleri(fatura_id,sira,urun_adi,barkod,ilac_id,miktar,birim,birim_fiyat,tutar,kdv_orani,kdv_tutari,psf)
    VALUES (?,?,'Sentetik PSF <ürünü>','9900000099911',?,1,'KUTU',25,25,10,2.5,?)`);
  ekle.run(f, 1, urun, psf);
  ekle.run(f, 2, urun, 100.01);
  return { f, urun };
}

for (const tema of ['light', 'dark']) test(`PSF ${tema}: faturada fark görünür, mal kabulde tek tıkla güncellenir ve kontrast geçer`, async ({ page, eczam }) => {
  await page.emulateMedia({ colorScheme: tema });
  await page.addInitScript(() => localStorage.setItem('eczanem-tema', 'sistem'));
  const b = belge(eczam.veritabani);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${b.f}`);
  const uyari = page.locator('#fa-kalemler .fa-psf-uyari');
  await expect(uyari).toHaveCount(1);
  await expect(uyari).toContainText('100,00');
  await expect(uyari).toContainText('120,00');
  await expect(uyari).toContainText('+%20');
  let kontrast = await new AxeBuilder({ page }).include('.fa-psf-uyari').withRules(['color-contrast']).analyze();
  expect(kontrast.violations).toEqual([]);
  expect(kontrast.passes.some((k) => k.id === 'color-contrast')).toBe(true);
  await uyari.getByRole('link', { name: 'Katalog fiyatını güncelle' }).click();
  const onizleme = page.locator('.modal', { has: page.getByRole('heading', { name: 'Fatura önizleme', exact: true }) });
  await expect(onizleme.locator('.mk-psf-uyari')).toHaveCount(1);
  await expect(onizleme.locator('.mk-psf-uyari')).toContainText('Sentetik PSF <ürünü>');
  expect(eczam.veritabani.prepare('SELECT satis_fiyati FROM ilaclar WHERE id=?').get(b.urun).satis_fiyati).toBe(100);
  kontrast = await new AxeBuilder({ page }).include('.mk-psf-uyari').withRules(['color-contrast']).analyze();
  expect(kontrast.violations).toEqual([]);
  expect(kontrast.passes.some((k) => k.id === 'color-contrast')).toBe(true);
  await onizleme.getByRole('button', { name: 'Katalog satış fiyatını PSF’ye güncelle' }).click();
  await expect(onizleme.locator('.mk-psf-uyari').first()).toContainText('Katalog satış fiyatı PSF ile uyumlu');
  expect(eczam.veritabani.prepare('SELECT satis_fiyati FROM ilaclar WHERE id=?').get(b.urun).satis_fiyati).toBe(120);
  const olaylar = JSON.parse(eczam.veritabani.prepare('SELECT degisiklik_gecmisi FROM faturalar WHERE id=?').get(b.f).degisiklik_gecmisi);
  expect(olaylar.at(-1).islem_turu).toBe('psf_guncelle');
});

test('otomatik kabulün API sonucu ve sonraki fatura görünümü PSF farkını korur', async ({ page, eczam }) => {
  const b = belge(eczam.veritabani, 80);
  await girisYap(page.request, eczam);
  const r = await page.request.put(`${eczam.base}/api/faturalar/${b.f}`, { data: { onayla: true, otomatik_stok: true, kontrol_onay: ['toplam', 'kdv', 'fiyat', 'eslesme', 'mukerrer'] } });
  expect(r.status()).toBe(200);
  const sonuc = await r.json();
  expect(sonuc.stok_adedi).toBe(2);
  expect(sonuc.psf_uyarilari).toHaveLength(1);
  expect(sonuc.psf_uyarilari[0].degisim_yuzde).toBe(-20);
  expect(sonuc.uyarilar.join(' ')).toContain('PSF değişimi');
  expect(eczam.veritabani.prepare('SELECT satis_fiyati FROM ilaclar WHERE id=?').get(b.urun).satis_fiyati).toBe(100);
  await page.goto(`${eczam.base}/#faturalar?fatura=${b.f}`);
  await expect(page.locator('#fa-kalemler .fa-psf-uyari')).toContainText('−%20');
  await page.locator('#fa-kalemler .fa-psf-uyari a').click();
  const onizleme = page.locator('.modal', { has: page.getByRole('heading', { name: 'Fatura önizleme', exact: true }) });
  await expect(onizleme.locator('#ef-aktar')).toBeDisabled();
  await onizleme.getByRole('button', { name: 'Katalog satış fiyatını PSF’ye güncelle' }).click();
  await expect(onizleme.locator('.mk-psf-uyari').first()).toContainText('Katalog satış fiyatı PSF ile uyumlu');
});

test('alt kuruş yuvarlamasında fatura ve mal kabul aynı bir kuruş eşiğini kullanır', async ({ page, eczam }) => {
  const b = belge(eczam.veritabani, 10.085);
  eczam.veritabani.prepare('UPDATE ilaclar SET satis_fiyati=10.075 WHERE id=?').run(b.urun);
  eczam.veritabani.prepare('DELETE FROM fatura_kalemleri WHERE fatura_id=? AND sira=2').run(b.f);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${b.f}`);
  await expect(page.locator('#fa-kalemler')).toBeVisible();
  await expect(page.locator('#fa-kalemler .fa-psf-uyari')).toHaveCount(0);
  await page.goto(`${eczam.base}/#mal-kabul?psf=${b.f}`);
  const onizleme = page.locator('.modal', { has: page.getByRole('heading', { name: 'Fatura önizleme', exact: true }) });
  await expect(onizleme).toBeVisible();
  await expect(onizleme.locator('.mk-psf-uyari')).toHaveCount(0);
});

test('mal kabul formunda ve kaydetme sonucunda PSF uyarısından fiyat güncellenir', async ({ page, eczam }) => {
  const b = belge(eczam.veritabani);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#mal-kabul?psf=${b.f}`);
  await page.locator('#ef-aktar').click();
  await expect(page.locator('#mk-satirlar .mk-psf-uyari')).toHaveCount(1);
  await expect(page.locator('#mk-satirlar .mk-psf-uyari')).toContainText('+%20');
  await page.locator('#mk-alis-guncelle').uncheck();
  await page.locator('#mk-kaydet').click();
  await page.getByRole('button', { name: 'Şimdilik değiştirme' }).click();
  const sonuc = page.locator('#mk-psf-sonuc');
  await expect(sonuc).toContainText('PSF değişimi');
  expect(eczam.veritabani.prepare('SELECT satis_fiyati FROM ilaclar WHERE id=?').get(b.urun).satis_fiyati).toBe(100);
  await sonuc.getByRole('button', { name: 'Katalog satış fiyatını PSF’ye güncelle' }).click();
  await expect(sonuc).toContainText('Katalog satış fiyatı PSF ile uyumlu');
  expect(eczam.veritabani.prepare('SELECT satis_fiyati FROM ilaclar WHERE id=?').get(b.urun).satis_fiyati).toBe(120);
});
