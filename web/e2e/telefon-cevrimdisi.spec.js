// Telefonda çevrimdışı satış: geç yanıt, kuyruk, kabul edilmeyen kayıt, kampanya, kapalı kasa (390 px, iPhone 13). Veriler sentetiktir.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const SUBE = "(SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin')";
const hatalar = [];

function urunEkle(eczam, ad, fiyat = 100, stok = 20) {
  const id = Number(eczam.veritabani.prepare('INSERT INTO ilaclar (ad, alis_fiyati, satis_fiyati) VALUES (?, 1, ?)').run(ad, fiyat).lastInsertRowid);
  eczam.veritabani.prepare(`INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ${SUBE}, ?)
    ON CONFLICT (ilac_id, sube_id) DO UPDATE SET stok = excluded.stok`).run(id, stok);
  return id;
}
const kampanyaEkle = (eczam, id, yuzde, skt = null) => eczam.veritabani.prepare(`INSERT INTO kampanyalar
  (ad, tip, hedef_tip, hedef_deger, indirim_yuzdesi, aktif, skt_tarihi, skt_sube_id) VALUES ('Deneme', 'yuzde', 'urun', ?, ?, 1, ?, ${skt ? SUBE : 'NULL'})`).run(String(id), yuzde, skt);
const satislar = (eczam, id) => eczam.veritabani.prepare('SELECT s.id, s.toplam_tutar, k.adet FROM satislar s JOIN satis_kalemleri k ON k.satis_id = s.id WHERE k.ilac_id = ? ORDER BY s.id').all(id).map((s) => ({ ...s }));
const stok = (eczam, id) => eczam.veritabani.prepare(`SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ${SUBE}`).get(id).stok;

// Katalog ve kampanyalar telefona inene kadar bekler
async function katalogHazir(page, id) {
  await expect.poll(() => page.evaluate((urunId) => new Promise((coz) => {
    const ac = globalThis.indexedDB.open('eczam-mobil-katalog', 1);
    ac.onerror = () => coz(false);
    ac.onsuccess = () => {
      const vt = ac.result;
      if (!vt.objectStoreNames.contains('meta')) return coz(false);
      const tx = vt.transaction(['meta', 'urunler']);
      const meta = tx.objectStore('meta').get('durum');
      const urun = tx.objectStore('urunler').get(urunId);
      tx.oncomplete = () => { vt.close(); coz(Boolean(meta.result?.tamam && meta.result.kampanyalar && urun.result)); };
    };
  }), id), { timeout: 15000 }).toBe(true);
}
async function satisAc(page, eczam, id) {
  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  await expect(page.locator('#ua-ara')).toBeVisible();
  await katalogHazir(page, id);
}
async function sepeteEkle(page, ad) {
  await page.locator('#ua-ara').fill(ad);
  await page.locator('#ua-sonuc button', { hasText: ad }).click();
  await expect(page.locator('#hs-sepet')).toContainText(ad);
}
const kuyruk = (page) => page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('eczanem:kuyruk') || '[]'));
const kapat = (page) => page.locator('.sayfa-kapat').last().click();
async function kontrast(page, secici) {
  for (const tema of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
    const { violations } = await new AxeBuilder({ page }).include(secici).withRules(['color-contrast', 'button-name', 'label']).analyze();
    expect(violations.map((v) => [tema, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  }
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}
// Satış sunucuya ulaşır ve yazılır, yanıtı telefonun 15 sn sınırından sonra gelir
async function gecYanit(page) {
  let ulasan = 0;
  await page.route('**/api/satislar', async (route) => {
    if (route.request().method() !== 'POST' || ulasan++) return route.continue();
    const yanit = await route.fetch();
    await new Promise((coz) => globalThis.setTimeout(coz, 17000));
    await route.fulfill({ response: yanit }).catch(() => {});
  });
}

test.beforeEach(async ({ page, eczam }) => {
  hatalar.length = 0;
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
});
test.afterEach(() => expect(hatalar).toEqual([]));

test('geç yanıt: ilk deneme yazılmışken bağlantı kopar, aynı sepet kuyruğa girer; tek satış kalır', async ({ page, context, eczam }) => {
  test.setTimeout(90000);
  const id = urunEkle(eczam, 'Gecikmeli Krem', 200);
  await satisAc(page, eczam, id);
  await sepeteEkle(page, 'Gecikmeli Krem');
  await gecYanit(page);
  await page.locator('#hs-tamamla').click();
  await expect.poll(() => satislar(eczam, id).length).toBe(1);
  await context.setOffline(true);
  await expect(page.locator('#hs-belirsiz')).toBeVisible({ timeout: 25000 });
  await kontrast(page, '#hs-alt');
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.sayfa')).toContainText('Satış kuyruğa alındı');
  await expect(page.locator('.sayfa .tutar')).toHaveText('200,00 TL');
  expect(await kuyruk(page)).toHaveLength(1);
  await context.setOffline(false);
  await expect.poll(() => kuyruk(page).then((k) => k.length), { timeout: 15000 }).toBe(0);
  expect(satislar(eczam, id)).toHaveLength(1);
  expect(stok(eczam, id)).toBe(19);
});

test('geç yanıttan sonra değişen sepet ikinci satış yazmaz; önceki satış gösterilir, ayrı satış seçilir', async ({ page, eczam }) => {
  test.setTimeout(90000);
  const id = urunEkle(eczam, 'Değişen Losyon', 50);
  await satisAc(page, eczam, id);
  await sepeteEkle(page, 'Değişen Losyon');
  await gecYanit(page);
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('#hs-belirsiz')).toBeVisible({ timeout: 25000 });
  await page.locator(`[data-arti="${id}"]`).click();
  // Yeniden bağlandığını başka bir yanıttan anlar; satış çevrimiçi yoldan gider
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('online')));
  const ret = page.waitForResponse((r) => r.url().endsWith('/api/satislar') && r.status() === 409);
  await expect(async () => {
    await page.locator('#hs-tamamla').click({ timeout: 1000 });
    await ret;
  }).toPass({ timeout: 15000 });
  const sayfa = page.locator('.sayfa', { has: page.locator('#hs-ayri') });
  await expect(sayfa).toContainText('Önceki deneme kaydedilmiş');
  await expect(sayfa).toContainText(`Fiş no #${satislar(eczam, id)[0].id}`);
  await kontrast(page, '.sayfa');
  expect(satislar(eczam, id)).toHaveLength(1);
  await sayfa.locator('#hs-ayri').click();
  await expect(page.locator('.sayfa')).toContainText('Satış tamamlandı');
  expect(satislar(eczam, id).map((s) => s.adet)).toEqual([1, 2]);
  expect(stok(eczam, id)).toBe(17);
});

test('fiyatı değişen çevrimdışı satış ana ekranda kalır; ayrıntısı açılır ve satış ekranında tamamlanır', async ({ page, context, eczam }) => {
  const id = urunEkle(eczam, 'Zamlı Şampuan', 150);
  await satisAc(page, eczam, id);
  await context.setOffline(true);
  await sepeteEkle(page, 'Zamlı Şampuan');
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.sayfa')).toContainText('Müşteriden alınacak nakit');
  await kapat(page);
  eczam.veritabani.prepare('UPDATE ilaclar SET satis_fiyati = 165 WHERE id = ?').run(id);
  await context.setOffline(false);
  await expect.poll(() => kuyruk(page).then((k) => k[0]?.ret?.kod), { timeout: 15000 }).toBe('tutar_degisti');
  expect(satislar(eczam, id)).toEqual([]);

  await page.goto(eczam.base + '/mobil/#/ozet');
  await page.reload();
  const uyari = page.locator('#kuyruk-ret [role="alert"]');
  await expect(uyari).toContainText('1 satış · 150,00 TL');
  await expect(page.locator('.vitrin')).toBeVisible();
  await kontrast(page, '#kuyruk-ret');
  await uyari.getByRole('button', { name: 'İncele' }).click();
  const kart = page.locator('[data-kayit]');
  for (const metin of ['Zamlı Şampuan', '1 adet', '150,00 TL', '165,00 TL', '15,00 TL', 'Satış tutarı değişti']) await expect(kart).toContainText(metin);
  await expect(kart).toContainText(/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);
  await kontrast(page, '.sayfa');

  // Silme onay ister; vazgeçilince kayıt durur
  page.once('dialog', (d) => d.dismiss());
  await kart.locator('[data-kayit-sil]').click();
  expect(await kuyruk(page)).toHaveLength(1);

  await kart.locator('[data-kayit-sepet]').click();
  await expect(page.locator('#hs-sepet')).toContainText('Zamlı Şampuan');
  await expect(page.locator('#hs-alt .tutar')).toHaveText('165,00 TL');
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.sayfa')).toContainText('Satış tamamlandı');
  await expect.poll(() => kuyruk(page).then((k) => k.length)).toBe(0);
  expect(satislar(eczam, id).map((s) => s.toplam_tutar)).toEqual([165]);
  await page.goto(eczam.base + '/mobil/#/ozet');
  await expect(page.locator('.vitrin')).toBeVisible();
  await expect(page.locator('#kuyruk-ret')).toBeEmpty();
});

test('kampanyalı ürün kampanyalı tutarla kuyruğa girer ve yazılır; SKT kampanyasında para alınmadan durulur', async ({ page, context, eczam }) => {
  const id = urunEkle(eczam, 'Kampanyalı Sabun', 100);
  const sktli = urunEkle(eczam, 'Miadı Yakın Krem', 80);
  kampanyaEkle(eczam, id, 10);
  eczam.veritabani.prepare(`INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, ${SUBE}, 'P1', '2099-01-01', 5, 5)`).run(sktli);
  kampanyaEkle(eczam, sktli, 20, '2099-01-01');
  await satisAc(page, eczam, sktli);
  await context.setOffline(true);
  await sepeteEkle(page, 'Miadı Yakın Krem');
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.toast')).toContainText('parayı almayın');
  expect(await kuyruk(page)).toEqual([]);
  await page.locator('#hs-ek summary').click();
  await page.locator('#hs-temizle').click();
  await sepeteEkle(page, 'Kampanyalı Sabun');
  await expect(page.locator('#hs-alt .tutar')).toHaveText('90,00 TL');
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.sayfa .tutar')).toHaveText('90,00 TL');
  await context.setOffline(false);
  await expect.poll(() => kuyruk(page).then((k) => k.length), { timeout: 15000 }).toBe(0);
  expect(satislar(eczam, id).map((s) => s.toplam_tutar)).toEqual([90]);
});

test('kasa kapalıysa kuyruğa alınırken ve kuyruk gönderilince söylenir', async ({ page, context, eczam }) => {
  const id = urunEkle(eczam, 'Akşam Merhemi', 40);
  const kapanis = await page.request.post(eczam.base + '/api/kasa-kapanislari', { data: { nakit_sayilan: 0 } });
  expect(kapanis.status()).toBe(201);
  await satisAc(page, eczam, id);
  await expect(page.locator('#hs-kapanis')).toBeVisible();
  await context.setOffline(true);
  await sepeteEkle(page, 'Akşam Merhemi');
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.sayfa')).toContainText('bu satış kapanışa girmeyecek');
  await kontrast(page, '.sayfa');
  await kapat(page);
  await context.setOffline(false);
  await expect(page.locator('.sayfa')).toContainText('Kasa kapanışına girmeyen satış', { timeout: 15000 });
  await expect(page.locator('.sayfa')).toContainText('40,00 TL');
  expect(satislar(eczam, id)).toHaveLength(1);
});

test('eski sürümün kuyruğu güncellemeden sonra gönderilir; reddedilen eski kayıt ürün adıyla görünür', async ({ page, eczam }) => {
  const id = urunEkle(eczam, 'Eski Kayıt Jeli', 30);
  const azalan = urunEkle(eczam, 'Biten Kayıt Jeli', 70, 0);
  await satisAc(page, eczam, id);
  const kisi = eczam.veritabani.prepare("SELECT id, sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  await page.evaluate(({ kisi: k, urunler }) => {
    globalThis.localStorage.setItem('eczanem:kuyruk', JSON.stringify(urunler.map((u) => ({
      id: globalThis.crypto.randomUUID(), yontem: 'POST', url: '/api/satislar', aciklama: 'Çevrimdışı nakit satış', zaman: Date.now(), kullaniciId: k.id, subeId: k.sube_id,
      govde: { kalemler: [{ ilac_id: u.id, adet: 1 }], okutulan_partiler: [], odeme_tipi: 'nakit', yerel_aktarim_id: globalThis.crypto.randomUUID(), cevrimdisi_tutari_kurus: u.kurus }
    }))));
  }, { kisi: { ...kisi }, urunler: [{ id, kurus: 3000 }, { id: azalan, kurus: 7000 }] });
  await page.goto(eczam.base + '/mobil/#/ozet');
  await page.reload();
  await expect(page.locator('#kuyruk-ret')).toContainText('1 satış · 70,00 TL');
  expect(satislar(eczam, id)).toHaveLength(1);
  expect(await kuyruk(page)).toHaveLength(1);
  await page.locator('[data-ret-ac]').click();
  await expect(page.locator('[data-kayit]')).toContainText('Biten Kayıt Jeli');
  await expect(page.locator('[data-kayit]')).toContainText('Yetersiz stok');
  eczam.veritabani.prepare(`UPDATE ilac_stok SET stok = 3 WHERE ilac_id = ? AND sube_id = ${SUBE}`).run(azalan);
  await page.locator('[data-kayit-dene]').click();
  await expect(page.locator('#kuyruk-ret')).toBeEmpty();
  expect(satislar(eczam, azalan)).toHaveLength(1);
});

test('indirim kutusu Türkçe yazımı okur; okunamayan ve sınırı aşan indirim satışa gitmez', async ({ page, eczam }) => {
  const id = urunEkle(eczam, 'İndirimli Tonik', 200);
  await satisAc(page, eczam, id);
  await sepeteEkle(page, 'İndirimli Tonik');
  await page.locator('#hs-ek summary').click();
  const kutu = page.locator('#hs-indirim');
  await expect(kutu).toHaveAttribute('type', 'text');
  for (const [yazi, uyari] of [['1.000', 'en fazla'], ['5x', 'okunamadı']]) {
    await kutu.fill(yazi);
    // Ekran yeniden çizilince de aynı okunur
    await page.locator('[data-odeme="nakit"]').click();
    await expect(kutu).toHaveValue(yazi);
    await page.locator('#hs-tamamla').click();
    await expect(page.locator('.toast')).toContainText(uyari);
  }
  expect(satislar(eczam, id)).toEqual([]);
  await kutu.fill('7,5');
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.sayfa')).toContainText('185,00 TL');
  expect(satislar(eczam, id).map((s) => s.toplam_tutar)).toEqual([185]);
});
