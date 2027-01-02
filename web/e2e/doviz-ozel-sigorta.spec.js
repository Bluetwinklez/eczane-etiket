// Doviz kurlari ayarlanir, kasada EUR ile nakit odemede para ustu TL hesaplanir; ozel sigorta kurumu eklenir,
// kasada kurum payi girilir, satis kurum alacagina yazilir ve kurum sayfasinda gorunur.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const PAROL = 'Parol 500mg 20 Tablet';

async function sepeteParol(page) {
  await page.locator('#pos-arama').fill('Parol 500');
  await page.locator('#arama-tbody tr[data-id]').filter({ hasText: PAROL }).click();
  await expect(page.locator('#sepet-liste')).toContainText(PAROL);
}

async function fisKapat(page) {
  // Fiş POST yanıtında açılır; kasanın yeniden çizimi sonraki GET'leri bekler.
  // Eski form saklanmadan ve sonraki sayfaya geçmeden bu çizim bitmiş olmalı.
  await expect(page.locator('#pos-arama')).toHaveValue('');
  const pencere = page.locator('.modal-backdrop').filter({ has: page.locator('#fis-icerik') });
  await pencere.getByRole('button', { name: 'Tamam', exact: true }).click();
  await expect(pencere).toHaveCount(0);
}

test('doviz ile nakit ve ozel sigortali satis', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  const fiyat = eczam.veritabani.prepare('SELECT satis_fiyati FROM ilaclar WHERE ad = ?').get(PAROL).satis_fiyati;

  // Kur: Kullanicilar sayfasindaki doviz karti
  await page.goto(eczam.base + '/#kullanicilar');
  await page.locator('#doviz-EUR').fill('40');
  await page.locator('#doviz-form button[type=submit]').click();
  await expect(page.locator('#doviz-form')).toContainText('Elle');

  // Kasada EUR ile odeme
  await page.goto(eczam.base + '/#satis');
  await sepeteParol(page);
  await page.locator('#pos-doviz-cins').selectOption('EUR');
  const eur = Math.ceil(fiyat / 40) + 1;
  await page.locator('#pos-nakit-alinan').fill(String(eur));
  const ustu = Math.round((eur * 40 - fiyat) * 100) / 100;
  await expect(page.locator('#pos-para-ustu')).toContainText(ustu.toLocaleString('tr-TR', { minimumFractionDigits: 2 }));
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toContainText('Döviz alındı');
  let satis = eczam.veritabani.prepare('SELECT doviz_cinsi, doviz_tutari, doviz_kuru FROM satislar ORDER BY id DESC LIMIT 1').get();
  expect(satis).toEqual({ doviz_cinsi: 'EUR', doviz_tutari: eur, doviz_kuru: 40 });
  await fisKapat(page);

  // Ozel sigorta kurumu
  await page.goto(eczam.base + '/#ozel-sigorta');
  await page.locator('[data-form-ac="os-panel"]').click();
  await page.locator('#os-ad').fill('E2E Sigorta');
  await page.locator('#os-form button[type=submit]').click();
  await expect(page.locator('#os-liste')).toContainText('E2E Sigorta');

  await page.goto(eczam.base + '/#satis');
  await sepeteParol(page);
  await page.locator('#pos-sigorta summary').click();
  await page.locator('#pos-sigorta-kurum').selectOption({ label: 'E2E Sigorta' });
  await page.locator('#pos-sigorta-tutar').fill('5');
  await page.locator('#pos-sigorta-provizyon').fill('E2E-1');
  await expect(page.locator('#pos-sigorta-bilgi')).toContainText('5,00');
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toContainText('Özel sigorta kurum payı');
  satis = eczam.veritabani.prepare('SELECT sigorta_tutari, sigorta_provizyon, toplam_tutar FROM satislar ORDER BY id DESC LIMIT 1').get();
  expect(satis).toEqual({ sigorta_tutari: 5, sigorta_provizyon: 'E2E-1', toplam_tutar: fiyat });
  await fisKapat(page);

  await page.goto(eczam.base + '/#ozel-sigorta');
  await expect(page.locator('#os-toplam')).toContainText('5,00');
  await page.locator('[data-detay]').first().click();
  await expect(page.locator('#os-detay')).toContainText('E2E-1');
  await page.locator('[data-tahsilat]').first().click();
  await page.locator('#os-t-form button[type=submit]').click();
  await expect(page.locator('#os-toplam')).toContainText('0,00');
  expect(hatalar).toEqual([]);
});

for (const genislik of [390, 1024]) {
  test(`ozel sigorta vade durumu ${genislik} px`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await girisYap(page.request, eczam);
    await page.setViewportSize({ width: genislik, height: 860 });
    const vt = eczam.veritabani;
    const kurum = (ad, vade) => Number(vt.prepare('INSERT INTO sigorta_kurumlari (sube_id, ad, odeme_vadesi_gun) VALUES (1, ?, ?)').run(ad, vade).lastInsertRowid);
    const sat = (id, kacGunOnce, tutar, provizyon) => vt.prepare(
      `INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, odeme_tipi, tarih, sigorta_kurum_id, sigorta_tutari, sigorta_provizyon)
        VALUES (1, ?, ?, 'nakit', datetime('now', ?), ?, ?, ?)`
    ).run(tutar, tutar, `-${kacGunOnce} days`, id, tutar, provizyon);
    const vadeli = kurum('Vade Sigorta', 30);
    sat(vadeli, 100, 100, 'V-1');
    sat(vadeli, 40, 50, 'V-2');
    sat(vadeli, 1, 25, 'V-3');
    sat(kurum('Vadesiz Sigorta', null), 100, 10, 'Y-1');
    vt.prepare("INSERT INTO sigorta_tahsilatlari (sube_id, kurum_id, tutar, tarih) VALUES (1, ?, 120, date('now'))").run(vadeli);

    await page.goto(eczam.base + '/#ozel-sigorta');
    const blok = page.locator('.os-vade-kurum').filter({ hasText: 'Vade Sigorta' });
    await expect(blok.locator('.os-geciken')).toContainText('30,00');
    await expect(blok.locator('.os-en-eski')).toContainText('30,00');
    await expect(blok.locator('[data-dilim=g1_30]')).toContainText('30,00');
    await expect(blok.locator('[data-dilim=gelmemis]')).toContainText('25,00');
    const vadesiz = page.locator('.os-vade-kurum').filter({ hasText: 'Vadesiz Sigorta' });
    await expect(vadesiz).toContainText('Ödeme vadesi girilmediği için');
    await expect(vadesiz.locator('.os-geciken')).toHaveCount(0);

    await page.locator(`[data-detay="${vadeli}"]`).click();
    const satir = (p) => page.locator('#os-detay tbody tr').filter({ hasText: p });
    await expect(satir('V-1')).toContainText('Ödendi');
    await expect(satir('V-2')).toContainText('Kısmen');
    await expect(satir('V-3')).toContainText('Açık');
    // Vadesi olmayan kurum karttaki dugmeden duzenlenir; rakamlar ve acik dokum hemen yenilenir
    const kaydet = async () => {
      const yanit = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/api/ozel-sigorta/kurumlar/'));
      await page.locator('#os-d-form button[type=submit]').click();
      expect((await yanit).status()).toBe(200);
      await expect(page.locator('#os-d-form')).toHaveCount(0);
    };
    await vadesiz.getByRole('button', { name: 'Vade girin' }).click();
    await expect(page.locator('#os-d-ad')).toHaveValue('Vadesiz Sigorta');
    await expect(page.locator('#os-d-vade')).toBeFocused();
    await expect(page.locator('#os-d-vade')).toHaveValue('');
    await page.locator('#os-d-vade').fill('30');
    await kaydet();
    await expect(vadesiz.locator('.os-geciken')).toContainText('10,00');
    await expect(vadesiz.getByRole('button', { name: 'Vade girin' })).toHaveCount(0);

    // Listedeki Duzenle: dolu form, klavyeyle acilir; kaydedince odak ayni dugmeye doner
    const duzenle = page.locator(`[data-duzenle="${vadeli}"]`);
    await duzenle.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#os-d-vade')).toHaveValue('30');
    await page.locator('#os-d-vade').fill('365');
    await kaydet();
    await expect(blok.locator('.os-geciken')).toContainText('0,00');
    await expect(blok.locator('[data-dilim=gelmemis]')).toContainText('55,00');
    await expect(duzenle).toBeFocused();
    await duzenle.click();
    await expect(page.locator('#os-d-ad')).toHaveValue('Vade Sigorta');
    await page.locator('#os-d-vade').fill('');
    await kaydet();
    await expect(blok).toContainText('Ödeme vadesi girilmediği için');
    await expect(satir('V-3').locator('td').nth(8)).toHaveText('-');

    // Sayfa yana kaymaz; genis tablolar kendi kutusunda kayar
    expect(await page.locator('html').evaluate((h) => h.scrollWidth - h.clientWidth)).toBeLessThanOrEqual(0);
    expect(hatalar).toEqual([]);
  });
}

for (const tema of ['light', 'dark']) {
  test(`ozel sigorta vade durumu kontrasti: ${tema}`, async ({ page, eczam }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript((t) => localStorage.setItem('eczanem-tema', t), tema);
    await girisYap(page.request, eczam);
    const vt = eczam.veritabani;
    for (const [ad, vade] of [['Vade Sigorta', 30], ['Vadesiz Sigorta', null]]) {
      const id = Number(vt.prepare('INSERT INTO sigorta_kurumlari (sube_id, ad, odeme_vadesi_gun) VALUES (1, ?, ?)').run(ad, vade).lastInsertRowid);
      vt.prepare(`INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, odeme_tipi, tarih, sigorta_kurum_id, sigorta_tutari)
        VALUES (1, 80, 80, 'nakit', datetime('now', '-100 days'), ?, 80)`).run(id);
    }
    await page.goto(eczam.base + '/#ozel-sigorta');
    await expect(page.locator('.os-vade-kurum')).toHaveCount(2);
    const tara = async (alan) => {
      const sonuc = await new AxeBuilder({ page }).include(alan).withRules(['color-contrast']).analyze();
      expect(sonuc.violations.flatMap((v) => v.nodes.map((n) => n.target.join(' ')))).toEqual([]);
    };
    await tara('#content');
    await page.locator('[data-detay]').first().click();
    await expect(page.locator('#os-detay .badge').first()).toBeVisible();
    await tara('#os-detay');
    await page.locator('[data-vade-gir]').click();
    await expect(page.locator('#os-d-form')).toBeVisible();
    await tara('.modal');
  });
}
