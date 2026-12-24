// Gün kasası kapatıldıktan sonra: satış engellenmez, ekranlarda tek satır uyarı çıkar, kapanış ekranı sonradan
// yapılan işlemleri ayrı gösterir, ertesi gün devir beklenen nakde eklenir. Emanet ekranı İngilizcede de okunur.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const UYARI = 'Bugünün kasası kapatıldı; bu işlem kapanışa girmedi';
// Bilgisayar ekranı kasanın gününü Türkiye saatiyle yazar
const pcUyarisi = () => {
  const [y, a, g] = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10).split('-');
  return `Kasa kapalı: bu işlem ${g}.${a}.${y} tarihli kasaya kapanıştan sonra yazılır; nakdi sonraki kapanışa yansır`;
};
const tasma = (page) => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
const tema = (page, t) => page.evaluate((deger) => {
  const kok = globalThis.document.documentElement;
  if (deger === 'dark') kok.setAttribute('data-theme', 'dark'); else kok.removeAttribute('data-theme');
}, t);

async function kontrast(page, secici) {
  for (const t of ['light', 'dark']) {
    await tema(page, t);
    const { violations } = await new AxeBuilder({ page }).include(secici).withRules(['color-contrast']).analyze();
    expect(violations.map((v) => [t, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  }
}

for (const [width, height] of [[390, 844], [1024, 768]]) {
  test(`kapanıştan sonraki satış uyarılır ve ayrıca gösterilir (${width} px)`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    await girisYap(page.request, eczam);
    const api = async (yol, data) => {
      const r = await page.request.post(eczam.base + yol, { data });
      expect(r.status(), yol).toBe(201);
      return r.json();
    };
    const { id: ilac } = eczam.veritabani.prepare(`SELECT i.id FROM ilaclar i JOIN ilac_stok s ON s.ilac_id = i.id
      WHERE s.sube_id = (SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin') AND s.stok >= 5 AND i.receteli = 0 ORDER BY i.id LIMIT 1`).get();
    await api('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }] });
    await api('/api/kasa-kapanislari', { nakit_sayilan: 0 });
    const sonra = await api('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }] });
    expect(sonra.kasa_kapali).toBe(true);

    for (const [rota, kutu] of [['satis', '#pos-kasa-uyari'], ['iadeler', '#iade-kasa-uyari']]) {
      await page.goto(`${eczam.base}/#${rota}`);
      await expect(page.locator(kutu)).toHaveText(pcUyarisi());
      expect(await tasma(page)).toBeLessThanOrEqual(1);
      await kontrast(page, kutu);
    }
    await page.keyboard.press('F9');
    await expect(page.locator('#hs-kapanis-uyari')).toHaveText(pcUyarisi());
    await kontrast(page, '#hs-kapanis-uyari');
    await page.keyboard.press('Escape');

    await page.goto(eczam.base + '/#kasa-kapanisi');
    await expect(page.locator('#kh-kasa-uyari')).toHaveText('Bugünün kasası kapatıldı; hareket eklenemez');
    const ozet = page.locator('#zr-ozet .kapanis-sonrasi');
    await expect(ozet.locator('summary')).toContainText('Kapanıştan sonra: 1 işlem, nakit');
    await ozet.locator('summary').press('Enter');
    await expect(ozet.locator('li')).toContainText(`Satış #${sonra.id}`);
    const gecmis = page.locator('#zr-gecmis .kapanis-sonrasi');
    await expect(gecmis.locator('summary')).toHaveText('Kapanıştan sonra: 1 işlem');
    await gecmis.locator('summary').press('Enter');
    await expect(gecmis.locator('summary')).toContainText('Kapanıştan sonra: 1 işlem, nakit');
    await expect(gecmis.locator('li')).toContainText(`Satış #${sonra.id}`);
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await kontrast(page, '.kapanis-sonrasi');
    await kontrast(page, '#kh-kasa-uyari');

    // Ertesi güne geç: kapanış ve satışlar bir gün geride kalır
    eczam.veritabani.exec(`UPDATE kasa_kapanislari SET tarih = date(tarih, '-1 day'), olusturma_tarihi = datetime(olusturma_tarihi, '-1 day');
      UPDATE satislar SET tarih = datetime(tarih, '-1 day')`);
    await page.reload();
    await expect(page.locator('#zr-devir')).toContainText('Önceki kapanıştan sonra kasaya giren nakit');
    await expect(page.locator('#zr-beklenen')).toBeVisible();
    await expect(page.locator('#kh-kasa-uyari')).toBeHidden();
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await kontrast(page, '#zr-devir');

    // Emanet defteri İngilizcede: başlıklar, durumlar ve açıklama çevrilidir
    await api('/api/emanetler', { yon: 'verilen', karsi_eczane: 'Deneme Komşu', ilac_id: ilac, adet: 1 });
    await page.addInitScript(() => globalThis.localStorage.setItem('eczam:web:dil', 'en'));
    await page.goto(eczam.base + '/#emanetler');
    await page.reload();
    await expect(page.locator('#em-tbody tr')).toHaveCount(1);
    const icerik = page.locator('#content');
    for (const metin of ['New loan record', 'Direction', 'Other pharmacy', 'Open loans by pharmacy', 'We owe', 'Owed to us', 'A borrowed item is added to stock', 'Lent', 'It came back', '1 box(es)']) {
      await expect(icerik).toContainText(metin);
    }
    for (const metin of ['Yeni Emanet', 'Karşı Eczane', 'Bizim Borcumuz', 'Alınan emanet', 'Geri geldi', 'kutu']) {
      await expect(icerik.locator('h3, th, button, .badge, .form-ipucu, #em-ozet td').filter({ hasText: metin })).toHaveCount(0);
    }
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await kontrast(page, '#content');
    expect(hatalar).toEqual([]);
  });
}

for (const [width, height] of [[1366, 768], [390, 844]]) {
  test(`kapanıştan sonra satış sürer; ekran kasanın gününü, sonraki kapanış kart tutarını gösterir (${width} px)`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    await girisYap(page.request, eczam);
    const api = async (yol, data) => {
      const r = await page.request.post(eczam.base + yol, { data });
      expect(r.status(), yol).toBe(201);
      return r.json();
    };
    const { id: ilac } = eczam.veritabani.prepare(`SELECT i.id FROM ilaclar i JOIN ilac_stok s ON s.ilac_id = i.id
      WHERE s.sube_id = (SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin') AND s.stok >= 5 AND i.receteli = 0 ORDER BY i.id LIMIT 1`).get();
    await api('/api/kasa-kapanislari', { nakit_sayilan: 0 });
    await page.goto(`${eczam.base}/#satis`);
    await expect(page.locator('#pos-kasa-uyari')).toHaveText(pcUyarisi());
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await kontrast(page, '#pos-kasa-uyari');
    const sonra = await api('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }], odeme_tipi: 'kredi_karti' });

    eczam.veritabani.exec(`UPDATE kasa_kapanislari SET tarih = date(tarih, '-1 day'), olusturma_tarihi = datetime(olusturma_tarihi, '-1 day');
      UPDATE satislar SET tarih = datetime(tarih, '-1 day')`);
    await page.goto(`${eczam.base}/#kasa-kapanisi`);
    const onceki = page.locator('#zr-onceki-sonrasi');
    await expect(onceki.locator('summary')).toContainText('kapanışından sonra: 1 işlem');
    await onceki.locator('summary').press('Enter');
    await expect(onceki.locator('li')).toContainText(`Satış #${sonra.id}`);
    await expect(onceki.locator('li')).toContainText('Kart');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await kontrast(page, '#zr-onceki-sonrasi');
    expect(hatalar).toEqual([]);
  });
}

test('telefonda satış, iade ve tahsilat ekranı kapanışı tek satırla bildirir; okutma başına istek yoktur', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  let durumIstegi = 0;
  page.on('request', (r) => { if (r.url().includes('/api/kasa-kapanislari/durum')) durumIstegi++; });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  const api = async (yol, data) => {
    const r = await page.request.post(eczam.base + yol, { data });
    expect(r.status(), yol).toBe(201);
    return r.json();
  };
  const kontrastMobil = async (secici) => {
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      const { violations } = await new AxeBuilder({ page }).include(secici).withRules(['color-contrast']).analyze();
      expect(violations.map((v) => [colorScheme, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
    }
  };
  const musteri = await api('/api/musteriler', { ad_soyad: 'Deneme Telefon' });
  const { id: ilac } = eczam.veritabani.prepare("SELECT id FROM ilaclar WHERE ad LIKE 'Parol 500mg%' ORDER BY id LIMIT 1").get();
  await api('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }], musteri_id: musteri.id, odeme_tipi: 'veresiye' });
  await api('/api/kasa-kapanislari', { nakit_sayilan: 0 });

  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  await expect(page.locator('#hs-kapanis')).toHaveText(UYARI);
  await kontrastMobil('#hs-kapanis');
  const once = durumIstegi;
  for (let i = 0; i < 2; i++) {
    await page.locator('#ua-ara').fill('Parol 500');
    await page.locator('#hs-ara button[data-id]').filter({ hasText: /Parol 500mg/ }).click();
  }
  await page.locator('#hs-tamamla').click();
  await expect(page.getByText('Satış tamamlandı', { exact: false })).toBeVisible();
  await expect(page.getByText(UYARI, { exact: true })).toHaveCount(2);
  expect(durumIstegi).toBe(once);
  expect(await tasma(page)).toBeLessThanOrEqual(1);

  await page.goto(eczam.base + '/mobil/#/iade');
  await expect(page.locator('#ia-kapanis')).toHaveText(UYARI);
  await kontrastMobil('#ia-kapanis');
  await page.locator('main button[data-id]').first().click();
  await expect(page.locator('#ia-onayla')).toBeVisible();
  await expect(page.getByText(UYARI, { exact: true })).toHaveCount(2);

  await page.goto(eczam.base + '/mobil/#/musteriler');
  await page.reload();
  await page.locator('button[data-id]').filter({ hasText: 'Deneme Telefon' }).click();
  await expect(page.locator('#mk-kapanis')).toHaveText(UYARI);
  await kontrastMobil('#mk-kapanis');
  expect(await tasma(page)).toBeLessThanOrEqual(1);
  expect(hatalar).toEqual([]);
});

test('kasa durumu isteği bir kez düşerse uyarı yine gelir; ikinci kez de düşerse denetlenemediği yazılır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  expect((await page.request.post(eczam.base + '/api/kasa-kapanislari', { data: { nakit_sayilan: 0 } })).status()).toBe(201);
  let dusecek = 1;
  let istek = 0;
  await page.route('**/api/kasa-kapanislari/durum', (r) => {
    istek += 1;
    return dusecek-- > 0 ? r.abort() : r.continue();
  });
  await page.goto(eczam.base + '/#iadeler');
  await expect(page.locator('#iade-kasa-uyari')).toHaveText(pcUyarisi());
  expect(istek).toBe(2);
  dusecek = 2;
  istek = 0;
  await page.reload();
  await expect(page.locator('#iade-kasa-uyari')).toHaveText('Kasanın kapalı olup olmadığı denetlenemedi');
  expect(istek).toBe(2);
});
