// Masaüstü satış ve hızlı satış: aynı etken madde yazılı ürün karşılaştırılmadan sepete girmez, geri çağrılan parti önerilmez.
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
const geriCagir = ({ veritabani: db }, id) => db.prepare("INSERT INTO geri_cagirmalar (sube_id, ilac_id, parti_no, gozden_gecirildi) VALUES (1, ?, 'PTEST', 1)").run(id);

async function ac(page, eczam) {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  await expect(page.locator('#pos-arama')).toBeVisible();
}
const ara = async (page, kutu, sonuc, ad) => {
  await page.locator(kutu).fill(ad);
  await page.locator(sonuc).filter({ hasText: ad }).first().click();
};
const pencere = (page) => page.locator('.modal').filter({ hasText: 'Doz ve biçimi karşılaştırın.' });

async function akis(page, { sepet, ekle, oneriler, bosalt }) {
  const karsilastir = oneriler.getByRole('button', { name: 'Karşılaştır' });
  await ekle(TABLET);
  await expect(oneriler).toContainText(`Aynı etken madde yazılı: ${DAMLA}`, { timeout: 10000 });
  await expect(oneriler).not.toContainText(/muadil|önce bunu verin/i);
  await expect(oneriler.getByRole('button', { name: '+ Ekle' })).toHaveCount(0);

  // Pencereyi açmak ve vazgeçmek sepete dokunmaz
  await karsilastir.click();
  await expect(pencere(page)).toContainText(TABLET);
  await expect(pencere(page)).toContainText(DAMLA);
  const { violations } = await new AxeBuilder({ page }).include('.modal').withRules(['color-contrast', 'button-name']).analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  await pencere(page).getByRole('button', { name: 'Vazgeç' }).click();
  await expect(sepet).toContainText(TABLET);
  await expect(sepet).not.toContainText(DAMLA);

  await karsilastir.click();
  await pencere(page).getByRole('button', { name: 'Değiştir' }).click();
  await expect(sepet).toContainText(DAMLA);
  await expect(sepet).not.toContainText(TABLET);

  await bosalt();
  await ekle(TABLET);
  await karsilastir.click();
  await pencere(page).getByRole('button', { name: 'Ayrıca ekle' }).click();
  await expect(sepet).toContainText(DAMLA);
  await expect(sepet).toContainText(TABLET);
}

test('kasa: değiştirmek ve ayrıca eklemek ayrı seçimlerdir', async ({ page, eczam }) => {
  urunler(eczam);
  await ac(page, eczam);
  const sepet = page.locator('#sepet-liste');
  await akis(page, {
    sepet,
    oneriler: page.locator('#pos-oneriler'),
    ekle: (ad) => ara(page, '#pos-arama', '.pos-urun-sec', ad),
    bosalt: async () => {
      await sepet.locator('[data-action="cikar"]').first().click();
      await expect(sepet).not.toContainText(DAMLA);
    }
  });
});

test('hızlı satış: değiştirmek ve ayrıca eklemek ayrı seçimlerdir', async ({ page, eczam }) => {
  urunler(eczam);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await expect(async () => {
    if (!(await page.locator('#hs-ara').isVisible())) await page.keyboard.press('F9');
    await expect(page.locator('#hs-ara')).toBeVisible({ timeout: 1000 });
  }).toPass();
  const sepet = page.locator('#hs-sepet');
  await akis(page, {
    sepet,
    oneriler: page.locator('#hs-uyari'),
    ekle: (ad) => ara(page, '#hs-ara', '#hs-sonuc .hs-oneri', ad),
    bosalt: async () => {
      await sepet.locator('[data-sil]').first().click();
      await expect(sepet).not.toContainText(DAMLA);
    }
  });
});

test('kasa: geri çağrılan parti önerilmez; tek stok oysa ayırın denir', async ({ page, eczam }) => {
  const { damla } = urunler(eczam);
  geriCagir(eczam, damla);
  await ac(page, eczam);
  // Tabletin gösterilecek bir şeyi kalmadı: yanıtta kart yok
  const yanit = page.waitForResponse((r) => r.url().endsWith('/api/oneriler/sepet'));
  await ara(page, '#pos-arama', '.pos-urun-sec', TABLET);
  expect(await (await yanit).json()).toEqual([]);
  await expect(page.locator('#pos-oneriler')).not.toContainText(DAMLA);
  await ara(page, '#pos-arama', '.pos-urun-sec', DAMLA);
  const oneriler = page.locator('#pos-oneriler');
  await expect(oneriler).toContainText('stokta yalnız geri çağrılan parti (PTEST) var. Ayırın, satmayın', { timeout: 10000 });
  await expect(oneriler).not.toContainText('indirimle');
  await expect(oneriler).not.toContainText('parti PTEST');
});

async function hizliAc(page, eczam) {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await expect(async () => {
    if (!(await page.locator('#hs-ara').isVisible())) await page.keyboard.press('F9');
    await expect(page.locator('#hs-ara')).toBeVisible({ timeout: 1000 });
  }).toPass();
}
const degistir = async (page, oneriler) => {
  await oneriler.getByRole('button', { name: 'Karşılaştır' }).click();
  await pencere(page).getByRole('button', { name: 'Değiştir' }).click();
};
const ekranlar = [
  { ad: 'kasa', ac, sepet: '#sepet-liste', oneriler: '#pos-oneriler', kutu: '#pos-arama', sonuc: '.pos-urun-sec', artir: '[data-action="artir"]', adet: (satir) => satir.locator('[data-action="artir"]').locator('..') },
  { ad: 'hızlı satış', ac: hizliAc, sepet: '#hs-sepet', oneriler: '#hs-uyari', kutu: '#hs-ara', sonuc: '#hs-sonuc .hs-oneri', artir: '[data-arti]', adet: (satir) => satir.locator('.hs-adet') }
];
for (const e of ekranlar) {
  test(`${e.ad}: değiştirmek adedi taşır; kutu yetmiyorsa sepet değişmez`, async ({ page, eczam }) => {
    const { damla } = urunler(eczam);
    const db = eczam.veritabani;
    // Damlada satılabilir 2 kutu kalsın
    db.prepare('UPDATE ilac_stok SET stok = 2 WHERE ilac_id = ?').run(damla);
    db.prepare('UPDATE ilac_partileri SET miktar = 2 WHERE ilac_id = ?').run(damla);
    await e.ac(page, eczam);
    await ara(page, e.kutu, e.sonuc, TABLET);
    const sepet = page.locator(e.sepet);
    const oneriler = page.locator(e.oneriler);
    await expect(oneriler.getByRole('button', { name: 'Karşılaştır' })).toBeVisible({ timeout: 10000 });
    await sepet.locator(e.artir).click();
    await sepet.locator(e.artir).click();

    await degistir(page, oneriler);
    await expect(page.locator('.toast-wrap')).toContainText(`${DAMLA}: satılabilir 2 kutu var. Sepet değiştirilmedi.`);
    await expect(sepet).toContainText(TABLET);
    await expect(sepet).not.toContainText(DAMLA);

    db.prepare('UPDATE ilac_stok SET stok = 10 WHERE ilac_id = ?').run(damla);
    db.prepare('UPDATE ilac_partileri SET miktar = 10 WHERE ilac_id = ?').run(damla);
    await degistir(page, oneriler);
    await expect(sepet).not.toContainText(TABLET);
    // 3 tablet yerine 3 damla: 3 × 60 = 180
    await expect(page.locator(e.ad === 'kasa' ? '#sepet-toplam' : '#hs-toplam')).toContainText('180,00');
  });
}

test('kasa F7: geri çağrılan ürün eklenmeye sunulmaz, sağlam ürün eklenir', async ({ page, eczam }) => {
  const { damla } = urunler(eczam);
  geriCagir(eczam, damla);
  await ac(page, eczam);
  await ara(page, '#pos-arama', '.pos-urun-sec', TABLET);
  await page.keyboard.press('F7');
  const liste = page.locator('.modal').filter({ hasText: 'Aynı etken madde yazılı ürünler' });
  await expect(liste).toContainText('Doz ve biçimi karşılaştırın.');
  await expect(liste).toContainText('Muadil değişimi reçete ve hekim kuralına uygun olmalıdır.');
  await expect(liste).not.toContainText(/eşdeğer/i);
  await expect(liste.getByRole('row').filter({ hasText: DAMLA })).toContainText('Geri çağrılan parti: ayırın, satmayın');
  await expect(liste.getByRole('button', { name: 'Sepete ekle' })).toHaveCount(0);
  await liste.getByRole('button', { name: 'Kapat' }).click();

  eczam.veritabani.prepare("UPDATE geri_cagirmalar SET durum = 'kapandi'").run();
  await page.keyboard.press('F7');
  await liste.getByRole('button', { name: 'Sepete ekle' }).click();
  await expect(page.locator('#sepet-liste')).toContainText(DAMLA);
});
