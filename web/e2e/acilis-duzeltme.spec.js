// Veresiye: eski programdan yanlış gelen açılış borcu hesap penceresinden düzeltilir.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const tasma = (page) => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);

async function musteri(page, eczam, ad, acilis) {
  const { id } = await (await page.request.post(eczam.base + '/api/musteriler', { data: { ad_soyad: ad } })).json();
  eczam.veritabani.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, 1, 'borc', ?, ?)")
    .run(id, 1500, acilis ? 'Veri taşıma: devir bakiyesi' : 'Deneme borcu');
  return id;
}

for (const [width, height] of [[390, 844], [1280, 860]]) {
  test(`açılış borcu: önizleme, kayıt, eski ekran uyarısı (${width} px)`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    await girisYap(page.request, eczam);
    const id = await musteri(page, eczam, 'Açılışlı Deneme', true);
    const acilissiz = await musteri(page, eczam, 'Açılışsız Deneme', false);
    await page.goto(eczam.base + '/#veresiye');

    await page.locator(`#veresiye-tbody button[data-musteri="${acilissiz}"]`).click();
    await expect(page.locator('#cari-hareketler')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Açılış borcunu düzelt' })).toHaveCount(0);
    await page.locator('.modal [data-action="kapat"]').click();

    await page.locator(`#veresiye-tbody button[data-musteri="${id}"]`).click();
    await page.getByRole('button', { name: 'Açılış borcunu düzelt' }).click();
    const pencere = page.getByRole('dialog', { name: 'Açılış borcunu düzelt' });
    const ozet = (ad) => pencere.locator(`[data-ozet="${ad}"]`);
    await expect(ozet('eski')).toContainText('1.500,00');
    await expect(ozet('yeni')).toHaveText('-');
    await pencere.getByLabel('Doğru açılış borcu (TL)').fill('1.250,50');
    await expect(ozet('yeni')).toContainText('1.250,50');
    await expect(ozet('fark')).toContainText('-249,50');
    await expect(ozet('borc')).toContainText('1.250,50');

    // Neden yazılmadan kaydedilmez
    await pencere.getByRole('button', { name: 'Düzeltmeyi kaydet' }).click();
    await expect(pencere).toBeVisible();
    await pencere.getByLabel('Düzeltme nedeni').fill('Eski programda yanlış');

    for (const [tema, tasarim] of [['light', 'cam'], ['dark', 'cam'], ['light', null], ['dark', null]]) {
      await page.evaluate(([t, b]) => {
        const kok = globalThis.document.documentElement;
        if (t === 'dark') kok.setAttribute('data-theme', 'dark'); else kok.removeAttribute('data-theme');
        if (b) kok.setAttribute('data-tasarim', b); else kok.removeAttribute('data-tasarim');
      }, [tema, tasarim]);
      const { violations } = await new AxeBuilder({ page }).include('.modal:has(#acilis-form)').withRules(['color-contrast', 'button-name', 'label']).analyze();
      expect(violations.map((v) => [tema, tasarim, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
    }
    expect(await tasma(page)).toBeLessThanOrEqual(1);

    // Başka ekranda düzeltilmiş: yeni tutarlar gösterilir, bir şey yazılmaz
    const oburu = await page.request.post(`${eczam.base}/api/veresiye/${id}/acilis-duzelt`, { data: { dogru_tutar: 1400, gorulen_tutar: 1500, neden: 'Öbür ekran' } });
    expect(oburu.status()).toBe(201);
    await pencere.getByRole('button', { name: 'Düzeltmeyi kaydet' }).click();
    await expect(pencere.locator('#acilis-mesaj')).toContainText('1.400,00');
    await expect(ozet('eski')).toContainText('1.400,00');
    await expect(ozet('fark')).toContainText('-149,50');
    expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM cari_hareketler WHERE musteri_id = ?').get(id).n).toBe(2);

    await pencere.getByRole('button', { name: 'Düzeltmeyi kaydet' }).dblclick();
    await expect(pencere).toHaveCount(0);
    const satirlar = page.locator('#cari-hareketler tbody tr');
    await expect(satirlar).toHaveCount(3);
    await expect(satirlar.first()).toContainText('Açılış düzeltmesi');
    await expect(satirlar.first()).toContainText('Eski programda yanlış');
    await expect(satirlar.first().getByRole('button')).toHaveCount(0);
    await expect(page.locator('.modal .stat-tile').first()).toContainText('1.250,50');
    await expect(page.locator('.modal-backdrop')).toHaveCount(1);

    // Eksi tutar: müşteri alacaklı
    await page.getByRole('button', { name: 'Açılış borcunu düzelt' }).click();
    await pencere.getByLabel('Doğru açılış borcu (TL)').fill('-20');
    await expect(ozet('borc')).toContainText('20,00 TL (müşteri alacaklı)');
    await pencere.getByRole('button', { name: 'Vazgeç' }).click();
    expect(hatalar).toEqual([]);
  });
}

test('açılış borcu azaltıldıktan sonra eski tahsilat geri alınırsa borcu aşan plan uyarı verir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const id = await musteri(page, eczam, 'Planlı Deneme', true);
  const gonder = async (yol, data) => {
    const r = await page.request.post(`${eczam.base}/api/veresiye/${yol}`, { data });
    expect(r.status()).toBe(201);
    return r.json();
  };
  const bugun = new Date(Date.now() + 27 * 3600000).toISOString().slice(0, 10);
  await gonder(`${id}/plan`, { toplam: 1500, taksit_sayisi: 2, ilk_vade: bugun });
  await page.goto(eczam.base + '/#veresiye');
  const ac = async () => {
    await page.reload();
    await page.locator(`#veresiye-tbody button[data-musteri="${id}"]`).click();
    await expect(page.locator('#plan-bolumu')).toBeVisible();
  };
  await ac();
  await expect(page.locator('[data-plan-fazla]')).toHaveCount(0);
  const { id: tahsilat } = await gonder(`${id}/tahsilat`, { tutar: 1500, odeme_tipi: 'nakit' });
  await gonder(`${id}/acilis-duzelt`, { dogru_tutar: 1250, gorulen_tutar: 1500, neden: 'Fazla yazılmış' });
  await gonder(`tahsilat/${tahsilat}/geri-al`, {});
  await ac();
  await expect(page.locator('[data-plan-fazla]')).toContainText('1.250,00');
});
