// Telefonda satış: aynı etken madde yazılı ürün karşılaştırılmadan sepete girmez, geri çağrılan parti önerilmez (iPhone 13).
// Veriler sentetiktir.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce' });

const TABLET = 'Sentetik A 10 mg Tablet';
const DAMLA = 'Sentetik B 100 mg/mL Damla';

function urunler({ veritabani: db }) {
  const ekle = (ad, fiyat, parti, gun) => {
    const id = Number(db.prepare("INSERT INTO ilaclar (ad, etken_madde, alis_fiyati, satis_fiyati) VALUES (?, 'sentetikmadde', 5, ?)").run(ad, fiyat).lastInsertRowid);
    db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 10)').run(id);
    db.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, 1, ?, date('now', ?), 10, 10)").run(id, parti, `+${gun} days`);
    return id;
  };
  return { tablet: ekle(TABLET, 100, 'TAB1', 900), damla: ekle(DAMLA, 60, 'PTEST', 20) };
}

async function ac(page, eczam) {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  await expect(page.locator('#ua-ara')).toBeVisible();
}
async function sepeteEkle(page, ad) {
  await page.locator('#ua-ara').fill(ad);
  await page.locator('#ua-sonuc button', { hasText: ad }).click();
  await expect(page.locator('#hs-sepet')).toContainText(ad);
}
const karsilastir = (page) => page.getByRole('button', { name: 'Karşılaştır' });
const pencere = (page) => page.getByRole('dialog').filter({ hasText: 'Doz ve biçimi karşılaştırın.' });

test('telefon: değiştirmek ve ayrıca eklemek ayrı seçimlerdir', async ({ page, eczam }) => {
  urunler(eczam);
  await ac(page, eczam);
  // Yalnız sepet satırları: altındaki öneri kartı öbür ürünün adını yazar
  const sepet = page.locator('#hs-sepet .bg-krem');
  await sepeteEkle(page, TABLET);
  await expect(karsilastir(page)).toBeVisible({ timeout: 10000 });
  await expect(page.locator('main')).toContainText(`Aynı etken madde yazılı: ${DAMLA}`);
  await expect(page.locator('main')).not.toContainText(/muadil|önce bunu verin/i);

  await karsilastir(page).click();
  await expect(pencere(page)).toContainText(TABLET);
  await expect(pencere(page)).toContainText(DAMLA);
  const { violations } = await new AxeBuilder({ page }).include('.sayfa').withRules(['color-contrast', 'button-name']).analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await pencere(page).getByRole('button', { name: 'Ayrıca ekle' }).click();
  await expect(sepet).toContainText(DAMLA);
  await expect(sepet).toContainText(TABLET);

  // Damlayı çıkar, sonra değiştir
  await sepet.locator('[data-eksi]').last().click();
  await expect(sepet).not.toContainText(DAMLA);
  await karsilastir(page).click();
  await pencere(page).getByRole('button', { name: 'Değiştir' }).click();
  await expect(sepet).toContainText(DAMLA);
  await expect(sepet).not.toContainText(TABLET);
});

test('telefon: geri çağrılan parti önerilmez; tek stok oysa ayırın denir', async ({ page, eczam }) => {
  const { damla } = urunler(eczam);
  eczam.veritabani.prepare("INSERT INTO geri_cagirmalar (sube_id, ilac_id, parti_no, gozden_gecirildi) VALUES (1, ?, 'PTEST', 1)").run(damla);
  await ac(page, eczam);
  // Tabletin gösterilecek bir şeyi kalmadı: yanıtta kart yok
  const yanit = page.waitForResponse((r) => r.url().endsWith('/api/oneriler/sepet'));
  await sepeteEkle(page, TABLET);
  expect(await (await yanit).json()).toEqual([]);
  await expect(karsilastir(page)).toHaveCount(0);
  await sepeteEkle(page, DAMLA);
  await expect(page.locator('main')).toContainText('stokta yalnız geri çağrılan parti var. Ayırın, satmayın (PTEST)', { timeout: 10000 });
  await expect(page.locator('main')).not.toContainText('indirimle');
});

test('telefon: değiştirmek adedi taşır; kutu yetmiyorsa sepet değişmez', async ({ page, eczam }) => {
  const { damla } = urunler(eczam);
  const db = eczam.veritabani;
  // Damlada satılabilir 2 kutu kalsın
  db.prepare('UPDATE ilac_stok SET stok = 2 WHERE ilac_id = ?').run(damla);
  db.prepare('UPDATE ilac_partileri SET miktar = 2 WHERE ilac_id = ?').run(damla);
  await ac(page, eczam);
  // Yalnız sepet satırları: altındaki öneri kartı öbür ürünün adını yazar
  const sepet = page.locator('#hs-sepet .bg-krem');
  await sepeteEkle(page, TABLET);
  await sepet.locator('[data-arti]').click();
  await sepet.locator('[data-arti]').click();
  const degistir = async () => {
    await karsilastir(page).click();
    await pencere(page).getByRole('button', { name: 'Değiştir' }).click();
  };
  await degistir();
  await expect(page.getByText(`${DAMLA}: satılabilir 2 kutu var. Sepet değiştirilmedi.`)).toBeVisible();
  await expect(sepet).toContainText(TABLET);
  await expect(sepet).not.toContainText(DAMLA);

  db.prepare('UPDATE ilac_stok SET stok = 10 WHERE ilac_id = ?').run(damla);
  db.prepare('UPDATE ilac_partileri SET miktar = 10 WHERE ilac_id = ?').run(damla);
  await degistir();
  await expect(sepet).not.toContainText(TABLET);
  // 3 tablet yerine 3 damla: 3 × 60 = 180
  await expect(page.locator('#hs-alt')).toContainText('180,00');
});

test('telefon ürün penceresi: geri çağrılan ürün için ayırın yazar', async ({ page, eczam }) => {
  const { damla } = urunler(eczam);
  eczam.veritabani.prepare("INSERT INTO geri_cagirmalar (sube_id, ilac_id, parti_no, gozden_gecirildi) VALUES (1, ?, 'PTEST', 1)").run(damla);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/urunler');
  await page.getByText(TABLET).first().click();
  const sayfa = page.locator('.sayfa').last();
  await expect(sayfa).toContainText('Aynı etken madde yazılı ürünler');
  await expect(sayfa).toContainText('Geri çağrılan parti: ayırın, satmayın');
  await expect(sayfa).toContainText('Doz ve biçimi karşılaştırın.');
});
