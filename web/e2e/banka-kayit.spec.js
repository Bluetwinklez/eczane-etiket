// Banka mutabakatı: kaydı olmayan çıkıştan gider ve tedarikçi ödemesi oluşturma, benzer kayıt sorusu, geri alma ve kontrast.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const tasma = (page) => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
const yanit = (page, yol, yontem = 'POST') => page.waitForResponse((r) => r.url().endsWith(yol) && r.request().method() === yontem);
const GUN = '2026-12-05';

async function hazirla(page, eczam, satirlar) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
  const gonder = async (yol, data) => {
    const r = await page.request.post(eczam.base + yol, { data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const h = await gonder('/api/banka/hesaplar', { ad: 'Deneme hesabı' });
  await gonder(`/api/banka/hesaplar/${h.id}/ekstre`, { icerik: ['Tarih;Açıklama;Tutar', ...satirlar.map(([a, t]) => `05.12.2026;${a};${t}`)].join('\n'), otomatik: false });
  return gonder;
}

async function denetle(page, secici) {
  for (const [tema, tasarim] of [['light', 'cam'], ['dark', 'cam'], ['light', null], ['dark', null]]) {
    await page.evaluate(([x, y]) => {
      const kok = globalThis.document.documentElement;
      if (x === 'dark') kok.setAttribute('data-theme', 'dark'); else kok.removeAttribute('data-theme');
      if (y) kok.setAttribute('data-tasarim', y); else kok.removeAttribute('data-tasarim');
    }, [tema, tasarim]);
    const { violations } = await new AxeBuilder({ page }).include(secici).withRules(['color-contrast', 'button-name', 'select-name', 'label']).analyze();
    expect(violations.map((v) => [tema, tasarim, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  }
}

for (const [width, height] of [[390, 844], [1024, 768]]) {
  test(`hareketten gider ve tedarikçi ödemesi oluşturulur, geri alınır (${width} px)`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.setViewportSize({ width, height });
    const gonder = await hazirla(page, eczam, [['KİRA ÖDEMESİ', '-4.321,50'], ['EFT ZÜMRÜTOVA ECZA', '-750,00'], ['BELİRSİZ ÇIKIŞ', '-61,00'], ['GELEN HAVALE', '80,00']]);
    const t = (await gonder('/api/tedarikciler', { firma_adi: 'Zümrütova Ecza Deposu' })).id;
    await gonder(`/api/tedarikciler/${t}/hareketler`, { tip: 'fatura', tutar: 500, belge_tarihi: GUN });
    const onceki = (await gonder('/api/giderler', { kategori: 'vergi', tutar: 61, tarih: '2026-12-04', aciklama: 'Damga vergisi' })).id;
    const bakiye = async () => (await (await page.request.get(eczam.base + `/api/tedarikciler/${t}/cari`)).json()).bakiye;
    const gider = (tutar) => eczam.veritabani.prepare('SELECT id, kategori, alt_kategori, aciklama, tarih FROM giderler WHERE tutar = ?').all(tutar).map((g) => ({ ...g }));

    await page.goto(eczam.base + '/#banka-mutabakati');
    const satir = (yazi) => page.locator('#bm-liste tr', { hasText: yazi });
    const pencere = page.getByRole('dialog');
    await expect(satir('KİRA')).toBeVisible();
    await expect(satir('GELEN HAVALE').getByRole('button', { name: 'Kayıt oluştur' })).toHaveCount(0);

    // Gider: öneri görünür ve değiştirilebilir; tutar ve tarih alanı yoktur
    await satir('KİRA').getByRole('button', { name: 'Kayıt oluştur' }).click();
    await expect(pencere).toContainText('4.321,50');
    await expect(pencere.getByLabel('Ayrıntılı kategori')).toHaveValue('kira');
    await expect(pencere.getByLabel('Ana kategori')).toHaveValue('kira');
    await expect(pencere.locator('[data-bolum=gider] [data-oneri]')).toContainText('Öneri');
    await expect(pencere.getByLabel('Açıklama', { exact: true })).toHaveValue('KİRA ÖDEMESİ');
    await expect(pencere.getByLabel('Tedarikçi', { exact: true })).toBeHidden();
    await denetle(page, '.modal-backdrop');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await pencere.getByLabel('Açıklama', { exact: true }).fill('Aralık kirası');
    let cevap = yanit(page, '/kayit');
    await pencere.getByLabel('Açıklama', { exact: true }).press('Enter');
    expect((await cevap).status()).toBe(201);
    await expect(pencere).toHaveCount(0);
    await expect(satir('KİRA')).toHaveCount(0);
    expect(gider(4321.5)).toEqual([{ id: expect.any(Number), kategori: 'kira', alt_kategori: 'kira', aciklama: 'Aralık kirası', tarih: GUN }]);

    // Tedarikçi: firma adı önerilir; açık borcu aşan kısım sorulur
    await satir('ZÜMRÜTOVA').getByRole('button', { name: 'Kayıt oluştur' }).click();
    await expect(pencere.getByRole('radio', { name: 'Tedarikçi ödemesi' })).toBeChecked();
    await expect(pencere.getByLabel('Tedarikçi', { exact: true })).toHaveValue(String(t));
    await expect(pencere.getByLabel('Ana kategori')).toBeHidden();
    await denetle(page, '.modal-backdrop');
    cevap = yanit(page, '/kayit');
    await pencere.getByRole('button', { name: 'Oluştur ve eşleştir' }).click();
    expect((await cevap).status()).toBe(409);
    const soru = page.getByRole('alertdialog');
    await expect(soru).toContainText('250,00');
    expect(await bakiye()).toBe(500);
    cevap = yanit(page, '/kayit');
    await soru.getByRole('button', { name: 'Avans olarak kaydet' }).click();
    expect((await cevap).status()).toBe(201);
    await expect(pencere).toHaveCount(0);
    expect(await bakiye()).toBe(-250);

    // Benzer kayıt: onay işaretlenmeden gönderilmez, var olanla eşleşir; kategori kendiliğinden seçilmez
    await satir('BELİRSİZ').getByRole('button', { name: 'Kayıt oluştur' }).click();
    await expect(pencere).toContainText('Damga vergisi');
    await expect(pencere.getByLabel('Ana kategori')).toHaveValue('');
    await pencere.getByLabel('Ana kategori').selectOption('diger');
    await pencere.getByRole('button', { name: 'Oluştur ve eşleştir' }).click();
    expect(await pencere.getByRole('checkbox').evaluate((k) => k.validity.valueMissing)).toBe(true);
    await denetle(page, '.modal-backdrop');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    cevap = yanit(page, '/eslestir');
    await pencere.getByRole('button', { name: 'Bununla eşleştir' }).click();
    expect((await cevap).status()).toBe(200);
    await expect(pencere).toHaveCount(0);
    expect(gider(61).map((g) => g.id)).toEqual([onceki]);

    // Geri alma: önce yalnız eşleşme, sonra kayıtla birlikte
    await page.locator('#bm-sekmeler [data-durum="eslesti"]').click();
    await satir('KİRA').getByRole('button', { name: 'Geri al' }).click();
    await expect(pencere).toContainText('Aralık kirası');
    await denetle(page, '.modal-backdrop');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    cevap = yanit(page, '/geri-al');
    await pencere.getByRole('button', { name: 'Yalnız eşleşmeyi geri al' }).click();
    expect((await cevap).status()).toBe(200);
    await expect(satir('KİRA')).toHaveCount(0);
    expect(gider(4321.5)).toHaveLength(1);
    await satir('ZÜMRÜTOVA').getByRole('button', { name: 'Geri al' }).click();
    cevap = yanit(page, '/geri-al');
    await pencere.getByRole('button', { name: 'Ödemeyi de geri al' }).click();
    expect((await cevap).status()).toBe(200);
    await expect(satir('ZÜMRÜTOVA')).toHaveCount(0);
    expect(await bakiye()).toBe(500);
    // Elle girilmiş kayıtta soru yok: eşleşme doğrudan çözülür
    cevap = yanit(page, '/geri-al');
    await satir('BELİRSİZ').getByRole('button', { name: 'Geri al' }).click();
    expect((await cevap).status()).toBe(200);
    await expect(satir('BELİRSİZ')).toHaveCount(0);
    expect(gider(61)).toHaveLength(1);
    await denetle(page, '#bm-liste');
    expect(hatalar).toEqual([]);
  });
}

test('İngilizce ekranda pencere çevrilir, kilitli dönemde kayıt düğmesi çıkmaz', async ({ page, eczam }) => {
  await page.addInitScript(() => globalThis.localStorage.setItem('eczam:web:dil', 'en'));
  await hazirla(page, eczam, [['BELİRSİZ ÇIKIŞ', '-61,00']]);
  await page.goto(eczam.base + '/#banka-mutabakati');
  await page.getByRole('button', { name: 'Create record' }).click();
  const pencere = page.getByRole('dialog');
  await expect(pencere.getByRole('radio', { name: 'Supplier payment' })).toBeVisible();
  await expect(pencere.getByRole('button', { name: 'Create and match' })).toBeVisible();
  await pencere.getByRole('button', { name: 'Cancel' }).click();
  const r = await page.request.put(eczam.base + '/api/ayarlar/donem-kilidi', { data: { tarih: '2026-12-10' } });
  expect(r.ok()).toBe(true);
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(pencere.getByRole('alert')).toContainText('10.12.2026');
  await expect(pencere.getByRole('button', { name: 'Create and match' })).toHaveCount(0);
});
