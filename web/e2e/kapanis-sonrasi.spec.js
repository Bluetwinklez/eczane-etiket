// Gün kasası kapatıldıktan sonra: satış engellenmez, ekranlarda tek satır uyarı çıkar, kapanış ekranı sonradan
// yapılan işlemleri ayrı gösterir, ertesi gün devir beklenen nakde eklenir. Emanet ekranı İngilizcede de okunur.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const UYARI = 'Bugünün kasası kapatıldı; bu işlem kapanışa girmedi';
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
      await expect(page.locator(kutu)).toHaveText(UYARI);
      expect(await tasma(page)).toBeLessThanOrEqual(1);
      await kontrast(page, kutu);
    }
    await page.keyboard.press('F9');
    await expect(page.locator('#hs-kapanis-uyari')).toHaveText(UYARI);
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
