// Masaüstü satış ve hızlı satış: ekrandaki tutar değiştiyse kaydedilmez, ciddi uyarı onaysız geçmez. Tutarlar elle hesaplanmıştır.
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce' });

function urun(eczam, ad, fiyat, etken = null) {
  const vt = eczam.veritabani;
  const id = Number(vt.prepare('INSERT INTO ilaclar (ad, etken_madde, alis_fiyati, satis_fiyati) VALUES (?, ?, 5, ?)').run(ad, etken, fiyat).lastInsertRowid);
  vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 20)').run(id);
  return id;
}
const fiyatYap = (eczam, id, fiyat) => eczam.veritabani.prepare('UPDATE ilaclar SET satis_fiyati = ? WHERE id = ?').run(fiyat, id);
const satislar = (eczam) => eczam.veritabani.prepare('SELECT id, toplam_tutar, musteri_id FROM satislar ORDER BY id').all().map((s) => ({ ...s }));
const pencere = (page) => page.locator('[role="alertdialog"]');
const evet = (page) => pencere(page).locator('[data-uyari-onay]').click();
const hayir = (page) => pencere(page).locator('[data-uyari-vazgec]').click();

async function ac(page, eczam, adres) {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/' + adres);
  const govdeler = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/satislar') govdeler.push(r.postDataJSON());
  });
  return govdeler;
}

async function kasayaEkle(page, ad) {
  await page.locator('#pos-arama').fill(ad);
  await page.locator('.pos-urun-sec').filter({ hasText: ad }).first().click();
  await expect(page.locator('#sepet-liste')).toContainText(ad);
}

async function hizliAc(page) {
  // F9 oturum açılınca çalışır
  await expect(async () => {
    if (!(await page.locator('#hs-ara').isVisible())) await page.keyboard.press('F9');
    await expect(page.locator('#hs-ara')).toBeVisible({ timeout: 1000 });
  }).toPass();
}
async function hizliEkle(page, ad) {
  await page.locator('#hs-ara').fill(ad);
  await page.locator('#hs-sonuc .hs-oneri').filter({ hasText: ad }).first().click();
  await expect(page.locator('#hs-sepet')).toContainText(ad);
}

test('kasa: fiyat 45,00 iken 52,00 olursa satış yazılmaz; yeni tutar görülüp ikinci basışta 52,00 yazılır', async ({ page, eczam }) => {
  const id = urun(eczam, 'TUTARDENEME BIR', 45);
  const govdeler = await ac(page, eczam, '#satis');
  await kasayaEkle(page, 'TUTARDENEME BIR');
  await expect(page.locator('#sepet-toplam')).toContainText('45,00');
  fiyatYap(eczam, id, 52);
  await page.locator('#pos-tamamla').click();
  await expect(pencere(page)).toContainText('45,00 TL');
  await expect(pencere(page)).toContainText('52,00 TL');
  expect((await pencere(page).locator('[data-uyari-onay]').boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(satislar(eczam)).toEqual([]);
  await evet(page);
  await expect(page.locator('#sepet-toplam')).toContainText('52,00');
  await expect(page.locator('#sepet-liste')).toContainText('TUTARDENEME BIR');
  expect(govdeler).toHaveLength(1);
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toBeVisible();
  expect(govdeler.map((g) => g.gosterilen_toplam_kurus)).toEqual([4500, 5200]);
  expect(satislar(eczam).map((s) => s.toplam_tutar)).toEqual([52]);
});

test('kasa: parçalı ödemede fiyat değişirse nakit yeniden sorulur, eski parçalar gönderilmez', async ({ page, eczam }) => {
  const id = urun(eczam, 'TUTARDENEME BIR', 45);
  const govdeler = await ac(page, eczam, '#satis');
  await kasayaEkle(page, 'TUTARDENEME BIR');
  await page.locator('[data-odeme-sec="karma"]').click();
  await page.locator('#pos-karma-nakit').fill('20');
  await expect(page.locator('#pos-karma-kart')).toContainText('25,00');
  fiyatYap(eczam, id, 52);
  await page.locator('#pos-tamamla').click();
  await expect(pencere(page)).toContainText('52,00 TL');
  await evet(page);
  await expect(page.locator('#pos-karma-nakit')).toHaveValue('');
  await expect(page.locator('#sepet-toplam')).toContainText('52,00');
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('.toast')).toContainText('Bölünmüş ödemede');
  expect(govdeler).toHaveLength(1);
  expect(satislar(eczam)).toEqual([]);
  await page.locator('#pos-karma-nakit').fill('20');
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toBeVisible();
  expect(govdeler[1].odemeler.map((o) => o.tutar)).toEqual([20, 32]);
  expect(satislar(eczam).map((s) => s.toplam_tutar)).toEqual([52]);
});

test('kasa: alınan nakit toplamdan azsa satış durur (45,00 − 30,00 = 15,00); 50,00 ile satılır', async ({ page, eczam }) => {
  urun(eczam, 'TUTARDENEME BIR', 45);
  const govdeler = await ac(page, eczam, '#satis');
  await kasayaEkle(page, 'TUTARDENEME BIR');
  await page.locator('#pos-nakit-alinan').fill('30');
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('.toast')).toContainText('15,00 TL eksik');
  expect(govdeler).toEqual([]);
  await page.locator('#pos-nakit-alinan').fill('50');
  await expect(page.locator('#pos-para-ustu')).toContainText('5,00');
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toBeVisible();
  expect(satislar(eczam).map((s) => s.toplam_tutar)).toEqual([45]);
});

test('kasa: ciddi etkileşimde "Vazgeç" satışı yazmaz; onay yalnız "Tamam"dan sonra gider', async ({ page, eczam }) => {
  urun(eczam, 'ONAYDENEME BIR', 10, 'varfarin sodyum');
  urun(eczam, 'ONAYDENEME IKI', 10, 'ibuprofen 400 mg');
  const govdeler = await ac(page, eczam, '#satis');
  await kasayaEkle(page, 'ONAYDENEME BIR');
  await kasayaEkle(page, 'ONAYDENEME IKI');
  await expect(page.locator('#pos-etkilesim .etkilesim.ciddi')).toBeVisible();
  await page.locator('#pos-tamamla').click();
  await expect(pencere(page)).toContainText('ONAYDENEME BIR + ONAYDENEME IKI');
  await hayir(page);
  expect(govdeler).toEqual([]);
  expect(satislar(eczam)).toEqual([]);
  await page.locator('#pos-tamamla').click();
  await evet(page);
  await expect(page.locator('#fis-icerik')).toBeVisible();
  expect(govdeler.map((g) => g.ciddi_etkilesim_onayi)).toEqual([true]);
  expect(satislar(eczam)).toHaveLength(1);
});

test('kasa: uyarı denetimi yanıt vermezse sunucunun uyarısı sorulur; onay fiyat değişiminde korunur, sepet değişince sıfırlanır', async ({ page, eczam }) => {
  const id = urun(eczam, 'ONAYDENEME BIR', 10, 'varfarin sodyum');
  urun(eczam, 'ONAYDENEME IKI', 10, 'ibuprofen 400 mg');
  const govdeler = await ac(page, eczam, '#satis');
  await page.route('**/api/etkilesimler/kontrol', (rota) => rota.abort());
  await kasayaEkle(page, 'ONAYDENEME BIR');
  await kasayaEkle(page, 'ONAYDENEME IKI');
  await expect(page.locator('#pos-etkilesim')).toContainText('Etkileşim kontrolü tamamlanamadı');
  await expect(page.locator('#sepet-toplam')).toContainText('20,00');

  await page.locator('#pos-tamamla').click();
  await expect(pencere(page)).toContainText('ONAYDENEME BIR + ONAYDENEME IKI');
  await hayir(page);
  expect(govdeler.map((g) => g.ciddi_etkilesim_onayi)).toEqual([undefined]);
  expect(satislar(eczam)).toEqual([]);

  // Onaydan sonra fiyat değişmiş: ikinci 409, hiçbir şey yazılmadan yeni tutar gösterilir
  fiyatYap(eczam, id, 17);
  await page.locator('#pos-tamamla').click();
  await evet(page);
  await expect(pencere(page)).toContainText('27,00 TL');
  await evet(page);
  expect(satislar(eczam)).toEqual([]);

  // Adet değişti: eski onay gitmez, yeniden sorulur
  await page.locator('#sepet-liste [data-action="artir"]').first().click();
  await expect(page.locator('#sepet-toplam')).toContainText('44,00');
  await page.locator('#pos-tamamla').click();
  await evet(page);
  await expect(page.locator('#fis-icerik')).toBeVisible();
  expect(govdeler.map((g) => g.ciddi_etkilesim_onayi)).toEqual([undefined, undefined, true, undefined, true]);
  expect(satislar(eczam).map((s) => s.toplam_tutar)).toEqual([44]);
});

test('hızlı satış: fiyat 45,00 iken 52,00 olursa satış yazılmaz; ikinci basışta 52,00 yazılır', async ({ page, eczam }) => {
  const id = urun(eczam, 'TUTARDENEME BIR', 45);
  const govdeler = await ac(page, eczam, '#anasayfa');
  await hizliAc(page);
  await hizliEkle(page, 'TUTARDENEME BIR');
  await expect(page.locator('#hs-toplam')).toContainText('45,00');
  fiyatYap(eczam, id, 52);
  await page.locator('#hs-tamamla').click();
  await expect(pencere(page)).toContainText('45,00 TL');
  await expect(pencere(page)).toContainText('52,00 TL');
  expect(satislar(eczam)).toEqual([]);
  await evet(page);
  await expect(page.locator('#hs-toplam')).toContainText('52,00');
  await expect(page.locator('#hs-sepet')).toContainText('TUTARDENEME BIR');
  expect(govdeler).toHaveLength(1);
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.hs-bitti')).toBeVisible();
  expect(govdeler.map((g) => g.gosterilen_toplam_kurus)).toEqual([4500, 5200]);
  expect(satislar(eczam).map((s) => s.toplam_tutar)).toEqual([52]);
});

test('hızlı satış: ciddi etkileşim sorulur; "Vazgeç" yazmaz, onay ve ardından tutar değişimi tek satış yazar', async ({ page, eczam }) => {
  const id = urun(eczam, 'ONAYDENEME BIR', 10, 'varfarin sodyum');
  urun(eczam, 'ONAYDENEME IKI', 10, 'ibuprofen 400 mg');
  const govdeler = await ac(page, eczam, '#anasayfa');
  await hizliAc(page);
  await hizliEkle(page, 'ONAYDENEME BIR');
  await hizliEkle(page, 'ONAYDENEME IKI');
  await expect(page.locator('#hs-toplam')).toContainText('20,00');
  await page.locator('#hs-tamamla').click();
  await expect(pencere(page)).toContainText('ONAYDENEME BIR + ONAYDENEME IKI');
  await hayir(page);
  expect(satislar(eczam)).toEqual([]);
  expect(govdeler).toHaveLength(1);

  fiyatYap(eczam, id, 17);
  await page.locator('#hs-tamamla').click();
  await evet(page);
  await expect(pencere(page)).toContainText('27,00 TL');
  await evet(page);
  expect(satislar(eczam)).toEqual([]);
  await expect(page.locator('#hs-toplam')).toContainText('27,00');
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.hs-bitti')).toBeVisible();
  await expect(pencere(page)).toHaveCount(0);
  expect(govdeler.map((g) => g.ciddi_etkilesim_onayi)).toEqual([undefined, undefined, true, true]);
  expect(satislar(eczam).map((s) => s.toplam_tutar)).toEqual([27]);
});
