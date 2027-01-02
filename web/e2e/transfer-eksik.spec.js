// Transferi eksik teslim alma: gelen adet yazılır, eksik kutu iki yerde görünür, çözülür; karekodlu transferde gelen kutular okutulur.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const tasma = (page) => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
const yanit = (page, yol) => page.waitForResponse((r) => r.url().endsWith(yol) && r.request().method() === 'POST');
const SKT = new Date(Date.now() + 300 * 86400000).toISOString().slice(0, 10);

async function denetle(page, secici) {
  for (const [tema, tasarim] of [['light', 'cam'], ['dark', 'cam'], ['light', null], ['dark', null]]) {
    await page.evaluate(([x, y]) => {
      const kok = globalThis.document.documentElement;
      if (x === 'dark') kok.setAttribute('data-theme', 'dark'); else kok.removeAttribute('data-theme');
      if (y) kok.setAttribute('data-tasarim', y); else kok.removeAttribute('data-tasarim');
    }, [tema, tasarim]);
    const { violations } = await new AxeBuilder({ page }).include(secici).withRules(['color-contrast', 'button-name', 'label', 'select-name']).analyze();
    expect(violations.map((v) => [tema, tasarim, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  }
}

async function hazirla(page, eczam) {
  await girisYap(page.request, eczam);
  const gonder = async (yol, data) => {
    const r = await page.request.post(eczam.base + yol, { data });
    expect([200, 201]).toContain(r.status());
    return r.json();
  };
  const ilac = (await gonder('/api/ilaclar', { ad: 'Eksik Gelen Ürün', barkod: '8690000077788', alis_fiyati: 10, satis_fiyati: 15 })).id;
  await gonder(`/api/ilaclar/${ilac}/stok`, { tip: 'giris', adet: 12, parti_no: 'EK1', skt: SKT });
  const stok = (sube) => eczam.veritabani.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(ilac, sube)?.stok ?? 0;
  return { gonder, ilac, stok };
}

for (const [width, height] of [[390, 844], [1024, 768]]) {
  test(`transfer eksik teslim alınır ve eksik kutular çözülür (${width} px)`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    const { gonder, ilac, stok } = await hazirla(page, eczam);
    const t = await gonder('/api/transferler', { hedef_sube_id: 2, kalemler: [{ ilac_id: ilac, adet: 10 }] });
    const pencere = page.locator('.modal-backdrop').first();
    const onayla = (ad) => page.locator('.modal-backdrop').last().getByRole('button', { name: ad, exact: true }).click();

    await page.goto(eczam.base + '/#transferler');
    const satir = page.locator('tbody tr', { hasText: `#${t.id}` });
    await satir.getByRole('button', { name: 'Detay' }).click();
    const gelen = pencere.getByLabel(/Eksik Gelen Ürün · Parti EK1/);
    await expect(gelen).toHaveValue('10');
    await denetle(page, '.modal-backdrop');
    expect(await tasma(page)).toBeLessThanOrEqual(1);

    // Gönderilenden fazlası açık bir yazıyla reddedilir, pencere açık kalır
    await gelen.fill('11');
    let cevap = yanit(page, `/${t.id}/teslim-al`);
    await pencere.getByRole('button', { name: 'Teslim Al', exact: true }).click();
    expect((await cevap).status()).toBe(400);
    await expect(page.getByText('10 kutu gönderildi, 11 kutu teslim alınamaz')).toBeVisible();
    expect(stok(2)).toBe(0);

    await gelen.fill('7');
    await gelen.press('Tab');
    await pencere.getByRole('button', { name: 'Teslim Al', exact: true }).click();
    await expect(page.locator('.modal-backdrop').last()).toContainText('3 kutu eksik yazılacak');
    cevap = yanit(page, `/${t.id}/teslim-al`);
    await onayla('Teslim al');
    expect((await cevap).status()).toBe(200);
    await expect(page.locator('.modal-backdrop')).toHaveCount(0);
    expect([stok(1), stok(2)]).toEqual([2, 7]);

    const acik = page.locator('#te-acik');
    await expect(acik).toContainText('Eksik Gelen Ürün · 3 kutu · Parti EK1');
    await expect(satir).toContainText('3 eksik');
    await denetle(page, '#te-acik');
    await denetle(page, 'tbody tr .badge.danger');
    expect(await tasma(page)).toBeLessThanOrEqual(1);

    // Klavyeyle açılır, bir kutu gönderene döner, kalanı pencerede bekler
    await acik.getByRole('button', { name: `Transfer #${t.id} eksiğini aç` }).focus();
    await page.keyboard.press('Enter');
    const eksik = pencere.locator('#te-eksikler');
    await expect(eksik).toContainText('3 kutu çözüm bekliyor');
    await denetle(page, '.modal-backdrop');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await eksik.getByLabel('Kutuya ne oldu?').selectOption('gonderende');
    await eksik.getByLabel('Kutu adedi').fill('1');
    cevap = yanit(page, `/${t.id}/eksik-coz`);
    await eksik.getByRole('button', { name: 'Kaydet' }).click();
    expect((await cevap).status()).toBe(200);
    await expect(eksik).toContainText('2 kutu çözüm bekliyor');
    await expect(eksik).toContainText('Gönderende kaldı: 1 kutu');
    expect([stok(1), stok(2)]).toEqual([3, 7]);

    // Kayıp için neden zorunlu
    await eksik.getByLabel('Kutuya ne oldu?').selectOption('kayip');
    await eksik.getByRole('button', { name: 'Kaydet' }).click();
    await expect(page.getByText('Kayıp nedenini yazın (3-300 karakter)')).toBeVisible();
    await expect(eksik.getByLabel('Neden (kayıpta zorunlu)')).toBeFocused();
    await page.keyboard.type('Kargoda kayboldu');
    await eksik.getByRole('button', { name: 'Kaydet' }).click();
    await expect(page.locator('.modal-backdrop').last()).toContainText('Bu kayıt geri alınamaz');
    cevap = yanit(page, `/${t.id}/eksik-coz`);
    await onayla('Kayıp yaz');
    expect((await cevap).status()).toBe(200);
    await expect(page.locator('.modal-backdrop')).toHaveCount(0);
    await expect(acik).toHaveCount(0);
    expect([stok(1), stok(2)]).toEqual([3, 7]);
    await satir.getByRole('button', { name: 'Detay' }).click();
    await expect(eksik).toContainText('Kargoda kayboldu');
    await expect(eksik).toContainText('Çözüldü');
    await expect(eksik.locator('form')).toHaveCount(0);
    await denetle(page, '.modal-backdrop');
    expect(hatalar).toEqual([]);
  });

  test(`karekodlu transferde gelen kutular okutulur, eksik seri numarasıyla çözülür (${width} px)`, async ({ page, eczam }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    const { gonder, ilac, stok } = await hazirla(page, eczam);
    const kod = (seri) => `(01)08690000077788(21)${seri}(17)${SKT.slice(2).replaceAll('-', '')}(10)EK1`;
    const t = await gonder('/api/transferler', { hedef_sube_id: 2, kalemler: [{ ilac_id: ilac, adet: 3 }], karekodlar: ['K1', 'K2', 'K3'].map(kod) });
    const pencere = page.locator('.modal-backdrop').first();

    await page.goto(eczam.base + '/#transferler');
    await page.locator('[data-form-ac="tr-panel"]').click();
    await expect(page.getByLabel('Kutu karekodları (isteğe bağlı, her satıra bir kutu)')).toBeVisible();
    await page.locator('#tr-panel .form-panel-kapat').click();
    await page.locator('tbody tr', { hasText: `#${t.id}` }).getByRole('button', { name: 'Detay' }).click();
    const alan = pencere.getByLabel('Gelen kutuların karekodları (her satıra bir kutu)');
    await alan.focus();
    await page.keyboard.type(kod('K1'));
    await page.keyboard.press('Enter');
    await page.keyboard.type(kod('K3'));
    await expect(pencere.locator('#te-sayac')).toHaveText('2 / 3 kutu okutuldu');
    await denetle(page, '.modal-backdrop');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await pencere.getByRole('button', { name: 'Teslim Al', exact: true }).click();
    let cevap = yanit(page, `/${t.id}/teslim-al`);
    await page.locator('.modal-backdrop').last().getByRole('button', { name: 'Teslim al', exact: true }).click();
    expect((await cevap).status()).toBe(200);
    expect(stok(2)).toBe(2);

    await page.locator('#te-acik').getByRole('button').click();
    const eksik = pencere.locator('#te-eksikler');
    await eksik.getByRole('button', { name: 'Kaydet' }).click();
    await expect(page.getByText('Kutuları seri numarasından seçin')).toBeVisible();
    await eksik.getByLabel('K2').check();
    await eksik.getByLabel('Kutuya ne oldu?').selectOption('alicida');
    await denetle(page, '.modal-backdrop');
    cevap = yanit(page, `/${t.id}/eksik-coz`);
    await eksik.getByRole('button', { name: 'Kaydet' }).click();
    expect((await cevap).status()).toBe(200);
    await expect(page.locator('#te-acik')).toHaveCount(0);
    expect(stok(2)).toBe(3);
  });

  test(`geri çağrılan parti: okutulan kutu gönderilmez, gelmeyen satır sorulmaz, bulunan kutu onay ister (${width} px)`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    const { gonder, ilac, stok } = await hazirla(page, eczam);
    const t = await gonder('/api/transferler', { hedef_sube_id: 2, kalemler: [{ ilac_id: ilac, adet: 4 }] });
    const toplam = () => stok(1) + stok(2) + eczam.veritabani.prepare('SELECT COALESCE(SUM(kalan), 0) AS n FROM transfer_eksikleri').get().n;
    // Hem gönderen hem alıcı şubede geri çağrıldı
    const cagir = eczam.veritabani.prepare("INSERT INTO geri_cagirmalar (sube_id, ilac_id, parti_no) VALUES (?, ?, 'EK1')");
    for (const sube of [1, 2]) cagir.run(sube, ilac);
    const pencere = page.locator('.modal-backdrop').first();
    const uyari = page.getByRole('alertdialog').filter({ hasText: 'Geri çağrılan parti var' });

    await page.goto(eczam.base + '/#transferler');
    await page.locator('[data-form-ac="tr-panel"]').click();
    await page.locator('#tr-ilac-ara').fill('Eksik Gelen');
    await page.getByRole('option', { name: /Eksik Gelen Ürün/ }).first().click();
    await page.locator('#tr-ekle').click();
    await page.locator('#tr-hedef').selectOption('2');
    await page.getByLabel('Kutu karekodları (isteğe bağlı, her satıra bir kutu)').fill(`(01)08690000077788(21)GC1(17)${SKT.slice(2).replaceAll('-', '')}(10)EK1`);
    let cevap = yanit(page, '/api/transferler');
    await page.locator('#tr-gonder').click();
    expect((await cevap).status()).toBe(409);
    await expect(page.getByText('Eksik Gelen Ürün: geri çağrılan parti (EK1) başka şubeye gönderilmez')).toBeVisible();
    expect(stok(1)).toBe(8);

    await page.keyboard.press('Escape');
    await expect(page.locator('#tr-panel')).toBeHidden();

    // Hiç kutu gelmedi: yalnız eksik onayı sorulur
    await page.locator('tbody tr', { hasText: `#${t.id}` }).getByRole('button', { name: 'Detay' }).click();
    await pencere.getByLabel(/Eksik Gelen Ürün · Parti EK1/).fill('0');
    await pencere.getByRole('button', { name: 'Teslim Al', exact: true }).click();
    cevap = yanit(page, `/${t.id}/teslim-al`);
    await page.locator('.modal-backdrop').last().getByRole('button', { name: 'Teslim al', exact: true }).click();
    expect((await cevap).status()).toBe(200);
    await expect(page.locator('.modal-backdrop')).toHaveCount(0);
    expect([stok(2), toplam()]).toEqual([0, 12]);

    // Alıcıda bulunan kutu stoğa girer: önce vazgeçilir, sonra onaylanır
    await page.locator('#te-acik').getByRole('button').click();
    const eksik = pencere.locator('#te-eksikler');
    await eksik.getByLabel('Kutuya ne oldu?').selectOption('alicida');
    await eksik.getByLabel('Kutu adedi').fill('1');
    await eksik.getByRole('button', { name: 'Kaydet' }).click();
    await expect(uyari).toContainText('Eksik Gelen Ürün (parti EK1)');
    await denetle(page, '[role="alertdialog"]');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await uyari.getByRole('button', { name: 'Vazgeç' }).click();
    await expect(uyari).toHaveCount(0);
    expect([stok(2), toplam()]).toEqual([0, 12]);
    await expect(eksik).toContainText('4 kutu çözüm bekliyor');
    await eksik.getByRole('button', { name: 'Kaydet' }).click();
    await uyari.getByRole('button', { name: 'Stoğa kaydet', exact: true }).click();
    await expect(eksik).toContainText('3 kutu çözüm bekliyor');
    expect([stok(2), toplam()]).toEqual([1, 12]);

    // Gönderene dönen kutu sorulmadan yazılır
    await eksik.getByLabel('Kutuya ne oldu?').selectOption('gonderende');
    cevap = yanit(page, `/${t.id}/eksik-coz`);
    await eksik.getByRole('button', { name: 'Kaydet' }).click();
    expect((await cevap).status()).toBe(200);
    await expect(page.locator('#te-acik')).toHaveCount(0);
    expect([stok(1), stok(2)]).toEqual([11, 1]);
    expect(hatalar).toEqual([]);
  });
}

test('işlemden sonra liste yenilenirken başka sayfaya geçilirse ekran bozulmaz, dönünce ürün eklenir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const { gonder, ilac } = await hazirla(page, eczam);
  const t = await gonder('/api/transferler', { hedef_sube_id: 2, kalemler: [{ ilac_id: ilac, adet: 1 }] });
  await page.goto(eczam.base + '/#transferler');
  await page.locator(`[data-detay="${t.id}"]`).first().click();
  // Yenileme isteği, kullanıcı öbür sayfaya geçene kadar bekletilir
  let birak;
  const bekle = new Promise((c) => { birak = c; });
  const liste = (x) => new URL(x.url()).pathname === '/api/transferler';
  await page.route((u) => u.pathname === '/api/transferler', async (r) => { await bekle; await r.continue(); });
  const istek = page.waitForRequest(liste);
  await page.locator('[data-action="iptal"]').click();
  await page.getByRole('alertdialog').getByRole('button').last().click();
  await istek;
  await page.goto(eczam.base + '/#siparisler');
  await expect(page.locator('#yeni-siparis-btn')).toBeVisible();
  const yanitGeldi = page.waitForResponse(liste);
  birak();
  await yanitGeldi;
  await page.goto(eczam.base + '/#transferler');
  await page.locator('[data-form-ac="tr-panel"]').click();
  await page.locator('#tr-ilac-ara').fill('Eksik Gelen');
  await page.getByRole('option', { name: /Eksik Gelen Ürün/ }).first().click();
  await page.locator('#tr-ekle').click();
  await expect(page.locator('#tr-kalemler .tr-adet')).toHaveCount(1);
  expect(hatalar).toEqual([]);
});
