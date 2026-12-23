// Kapatılmayan günler kasa kapanışı ekranında listelenir, ayrı kapatılır ya da bugüne devredilir. Kaydetmeden önce
// beklenen tutar yeniden okunur; kasa hareketi eklemek ve silmek yazılan sayımı ve notu silmez.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const tasma = (page) => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);

async function hazirla(page, eczam) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
  const vt = eczam.veritabani;
  const { sube_id: sube } = vt.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  const { bugun } = await (await page.request.get(eczam.base + '/api/kasa-kapanislari/ozet')).json().then((o) => ({ bugun: o.tarih }));
  const gun = (once) => vt.prepare('SELECT date(?, ?) AS g').get(bugun, `-${once} days`).g;
  return {
    gun,
    satis: (once, tutar) => vt.prepare("INSERT INTO satislar (sube_id, toplam_tutar, odeme_tipi, tarih) VALUES (?, ?, 'nakit', ?)").run(sube, tutar, `${gun(once)} 09:00:00`),
    kapat: async (once, nakit) => {
      const r = await page.request.post(eczam.base + '/api/kasa-kapanislari', { data: { tarih: gun(once), nakit_sayilan: nakit } });
      expect(r.status()).toBe(201);
    },
    kapanislar: () => vt.prepare('SELECT tarih, fark, not_metni, devir_nakit_sistem FROM kasa_kapanislari WHERE sube_id = ? ORDER BY tarih').all(sube)
  };
}

test('açık günler listelenir; biri ayrı kapatılır, kalan bugüne ayrı satırla devredilir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  const k = await hazirla(page, eczam);
  await k.kapat(4, 0);
  k.satis(3, 150);
  k.satis(1, 2000);
  k.satis(0, 3000);

  await page.goto(eczam.base + '/#kasa-kapanisi');
  const satirlar = page.locator('#zr-acik-gunler tbody tr');
  await expect(satirlar).toHaveCount(2);
  await expect(satirlar.nth(0)).toContainText('150,00');
  await expect(page.locator('#zr-acik-devir')).toContainText('Kapatılmayan günlerden devir');
  await expect(page.locator('#zr-acik-devir')).toContainText('2.150,00');
  await expect(page.locator('#zr-beklenen')).toContainText('5.150,00');
  expect(await tasma(page)).toBeLessThanOrEqual(1);
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => globalThis.document.documentElement.setAttribute('data-theme', t), tema);
    const { violations } = await new AxeBuilder({ page }).include('#zr-ozet').withRules(['color-contrast']).analyze();
    expect(violations.map((v) => [tema, v.nodes.map((n) => n.target)])).toEqual([]);
  }

  // En eski gün klavyeyle açılıp kapatılır
  await satirlar.nth(0).getByRole('button').press('Enter');
  await expect(page.locator('#zr-tarih')).toHaveValue(k.gun(3));
  await expect(page.locator('#zr-nakit-sayilan')).toBeFocused();
  await expect(page.locator('#zr-acik-gunler')).toHaveCount(0);
  await page.locator('#zr-nakit-sayilan').fill('150');
  await page.locator('#zr-form button[type=submit]').click();
  await expect(page.locator('.toast', { hasText: 'Kasa tam uyuştu' })).toBeVisible();

  await page.locator('#zr-tarih').fill(k.gun(0));
  await expect(satirlar).toHaveCount(1);
  await expect(page.locator('#zr-beklenen')).toContainText('5.000,00');
  await page.locator('#x-raporu-btn').click();
  const x = page.locator('.modal-genis');
  await expect(x).toContainText('Kapatılmayan günlerden devir');
  await expect(x).toContainText('5.000,00');
  await page.locator('[data-action="kapat"]').click();

  await page.locator('#zr-nakit-sayilan').fill('5.000');
  await page.locator('#zr-form button[type=submit]').click();
  await expect(page.locator('#zr-gecmis .kapanis-acik-devir')).toContainText('2.000,00');
  expect(k.kapanislar().map((r) => [r.tarih, r.fark, r.devir_nakit_sistem])).toEqual([[k.gun(4), 0, 0], [k.gun(3), 0, 0], [k.gun(0), 0, 2000]]);
  await page.locator('#zr-tarih').fill(k.gun(1));
  await expect(page.locator('#zr-ozet')).toContainText('kapanışına devredildi; ayrıca kapatılamaz');
  await expect(page.locator('#zr-form')).toHaveCount(0);

  // Telefonda aynı tutarlar
  await page.goto(eczam.base + '/mobil/#/kasa');
  const main = page.locator('main');
  await expect(main).toContainText('Kapatılmayan günlerden devir');
  await expect(main.locator('.satir', { hasText: 'Kapatılmayan günlerden devir' })).toContainText('2.000,00');
  await expect(main.locator('.satir', { hasText: 'Sayımda beklenen nakit' })).toContainText('5.000,00');
  expect(await tasma(page)).toBeLessThanOrEqual(1);
  expect(hatalar).toEqual([]);
});

test('kapatırken beklenen tutar değişmişse yeni tutar gösterilip onay istenir', async ({ page, eczam }) => {
  const k = await hazirla(page, eczam);
  k.satis(0, 1000);
  await page.goto(eczam.base + '/#kasa-kapanisi');
  await page.locator('#zr-nakit-sayilan').fill('1.000');
  await page.locator('#zr-not-metni').fill('akşam sayımı');
  k.satis(0, 200);
  await page.locator('#zr-form button[type=submit]').click();
  const pencere = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await expect(pencere).toContainText('beklenen nakit değişti');
  await expect(pencere).toContainText('1.200,00');
  await expect(pencere).toContainText('200,00');
  await pencere.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(pencere).toHaveCount(0);
  expect(k.kapanislar()).toEqual([]);
  await expect(page.locator('#zr-not-metni')).toHaveValue('akşam sayımı');
  await expect(page.locator('#zr-nakit-sayilan')).toHaveValue('1.000');

  // Onay penceresi açıkken tutar yine değişirse de sessizce kaydedilmez
  await page.locator('#zr-form button[type=submit]').click();
  await expect(pencere).toContainText('200,00 TL eksik');
  k.satis(0, 50);
  await pencere.getByRole('button', { name: 'Kasayı kapat' }).click();
  await expect(page.locator('.toast', { hasText: 'Beklenen nakit bu arada değişti' })).toBeVisible();
  expect(k.kapanislar()).toEqual([]);
  await expect(page.locator('#zr-ozet')).toContainText('1.250,00');
  await page.locator('#zr-form button[type=submit]').click();
  await pencere.getByRole('button', { name: 'Kasayı kapat' }).click();
  await expect(page.locator('#zr-gecmis tr').first()).toContainText('1.250,00');
  expect(k.kapanislar()).toMatchObject([{ fark: -250, not_metni: 'akşam sayımı' }]);
});

test('kasa hareketi eklemek ve silmek yazılan sayımı ve notu silmez', async ({ page, eczam }) => {
  const k = await hazirla(page, eczam);
  k.satis(0, 1000);
  await page.goto(eczam.base + '/#kasa-kapanisi');
  await page.locator('#zr-nakit-sayilan').fill('3.450,50');
  await page.locator('#zr-not-metni').fill('bozuk para eklendi');
  const kalir = async () => {
    await expect(page.locator('#zr-nakit-sayilan')).toHaveValue('3.450,50');
    await expect(page.locator('#zr-not-metni')).toHaveValue('bozuk para eklendi');
  };
  await page.locator('#kh-tutar').fill('100');
  await page.locator('#kh-aciklama').fill('Bozuk para');
  await page.locator('#kh-form button[type=submit]').click();
  await expect(page.locator('#zr-ozet')).toContainText('1.100,00');
  await kalir();
  await page.locator('[data-kh-sil]').click();
  await page.getByRole('button', { name: 'Sil', exact: true }).last().click();
  await expect(page.locator('[data-kh-sil]')).toHaveCount(0);
  await expect(page.locator('#zr-ozet')).not.toContainText('1.100,00');
  await kalir();
});

test('son kapanış 31 günden eskiyse tek satır bilgi çıkar, eski günler listelenmez; taşınan alacak telefonda da nakit değildir', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const k = await hazirla(page, eczam);
  await k.kapat(60, 0);
  k.satis(40, 9000);
  k.satis(0, 1000);
  const r = await page.request.post(eczam.base + '/api/veri-tasima/analiz?ad=musteri.csv', {
    headers: { 'Content-Type': 'application/octet-stream' }, data: Buffer.from('Ad Soyad;Telefon;Borç;Alacak\nDeneme Taşınan;05550000009;0;640\n')
  });
  const { token, tablolar: [t] } = await r.json();
  const y = await page.request.post(eczam.base + '/api/veri-tasima/aktarim', { data: { is_id: 'a'.repeat(36), token, islemler: [{ id: t.id, tur: 'musteri', eslestirme: t.eslestirme }] } });
  expect([200, 202]).toContain(y.status());
  await expect.poll(() => eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM cari_hareketler WHERE tutar = 640 AND tip = 'tahsilat'").get().n).toBe(1);

  await page.goto(eczam.base + '/#kasa-kapanisi');
  await expect(page.locator('#zr-eski-kapanis')).toContainText('daha eski günlerin nakdi devredilmez');
  await expect(page.locator('#zr-acik-gunler')).toHaveCount(0);
  await expect(page.locator('#zr-ozet .stat-tile').first()).toContainText('1.000,00');
  expect(await tasma(page)).toBeLessThanOrEqual(1);
  await page.goto(eczam.base + '/mobil/#/kasa');
  const main = page.locator('main');
  await expect(main).toContainText('Daha eski günlerin nakdi devredilmez.');
  await expect(main.locator('.satir').first()).toContainText('1.000,00');
  await expect(main).not.toContainText('640,00');
  expect(await tasma(page)).toBeLessThanOrEqual(1);
});
