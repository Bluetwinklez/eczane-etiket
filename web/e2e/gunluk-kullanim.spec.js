/* global document, window -- page.evaluate icindeki kod tarayicida calisir */
// Günlük kullanım: çift gönderim, pencerenin yanlışlıkla kapanmaması, ekran yerleşimi ve tık kısaltmaları.
const { test, expect, girisYap } = require('./yardimcilar');

const say = (eczam, tablo) => eczam.veritabani.prepare(`SELECT COUNT(*) AS n FROM ${tablo}`).get().n;

function urunEkle(eczam, ad, barkod, stok) {
  const id = Number(eczam.veritabani.prepare('INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES (?, ?, 10)').run(ad, barkod).lastInsertRowid);
  eczam.veritabani.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)').run(id, stok);
  return id;
}

async function ac(page, eczam, adres, boyut = { width: 1366, height: 768 }) {
  await page.setViewportSize(boyut);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/' + adres);
}

test('yavaş sunucuda iki kez basılan kasa hareketi tek kayıt olur', async ({ page, eczam }) => {
  await ac(page, eczam, '#kasa-kapanisi');
  await page.route('**/api/kasa-kapanislari/hareketler', async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => { setTimeout(r, 700); });
    await route.continue();
  });
  const form = page.locator('#kh-form');
  await form.locator('[name="tutar"]').fill('500');
  await form.locator('[name="aciklama"]').fill('Bozuk para');
  const yanit = page.waitForResponse((r) => r.url().endsWith('/hareketler') && r.request().method() === 'POST');
  await form.locator('[name="aciklama"]').press('Enter');
  await form.locator('[name="aciklama"]').press('Enter');
  await form.evaluate((f) => f.requestSubmit());
  await yanit;
  await expect(page.locator('#kh-tbody tr')).toHaveCount(1);
  expect(say(eczam, 'kasa_hareketleri')).toBe(1);

  await form.locator('[name="tutar"]').fill('500');
  await form.locator('[name="aciklama"]').fill('Bozuk para');
  await form.locator('[name="aciklama"]').press('Enter');
  await expect(page.locator('#kh-tbody tr')).toHaveCount(2);
  expect(say(eczam, 'kasa_hareketleri')).toBe(2);
});

test('yazılmış pencere dışarı tıklamayla kapanmaz, Esc sorar; boş pencere hemen kapanır', async ({ page, eczam }) => {
  await ac(page, eczam, '#ilaclar');
  const yeni = page.locator('#content #yeni-ilac-btn');
  const pencere = page.locator('.modal-backdrop');
  await page.locator('[data-sayfa-komutu="yeni-ilac-btn"]').or(yeni).filter({ visible: true }).first().click();
  await page.mouse.click(5, 5);
  await expect(pencere).toHaveCount(0);

  await page.locator('[data-sayfa-komutu="yeni-ilac-btn"]').or(yeni).filter({ visible: true }).first().click();
  const ad = page.locator('#ilac-form [name="ad"]');
  await ad.fill('Deneme ürünü');
  const kutu = await ad.boundingBox();
  await page.mouse.move(kutu.x + kutu.width - 5, kutu.y + 5);
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await page.mouse.click(5, 5);
  await expect(ad).toHaveValue('Deneme ürünü');
  await page.keyboard.press('Escape');
  const soru = page.getByRole('alertdialog');
  await expect(soru).toContainText('Yazdıklarınız silinecek');
  await soru.getByRole('button', { name: 'Yazmaya devam et' }).click();
  await expect(ad).toHaveValue('Deneme ürünü');
  await page.keyboard.press('Escape');
  await soru.getByRole('button', { name: 'Kapat' }).click();
  await expect(pencere).toHaveCount(0);
});

test('yerleşim: 1366x768 satış düğmesi örtülmez, 390 px gezgin taşmaz', async ({ page, eczam }) => {
  urunEkle(eczam, 'Yerleşim ürünü', '9900100000005', 5);
  await ac(page, eczam, '#satis');
  await page.locator('#pos-arama').fill('9900100000005');
  await page.locator('#pos-arama').press('Enter');
  await expect(page.locator('#sepet-liste .cart-item')).toHaveCount(1);
  const ortulu = await page.locator('#pos-tamamla').evaluate((d) => {
    const k = d.getBoundingClientRect();
    return [k.top + 3, k.top + k.height / 2, k.bottom - 3].filter((y) => !d.contains(document.elementFromPoint(k.left + k.width / 2, y))).length;
  });
  expect(ortulu).toBe(0);

  // Tuş çubuğu ekranın altında sabittir (sayfa geçişi onu içeriğin ortasında bırakmaz) ve düğmenin altındadır
  await expect.poll(async () => { const c = await page.locator('.satis-ekran .f-cubuk').boundingBox(); return Math.round(c.y + c.height); }).toBe(768);
  const cubuk = await page.locator('.satis-ekran .f-cubuk').boundingBox();
  const dugme = await page.locator('#pos-tamamla').boundingBox();
  expect(dugme.y + dugme.height).toBeLessThanOrEqual(cubuk.y);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#gezgin');
  await expect(page.locator('#gz-urunler > *').first()).toBeVisible();
  const tasan = await page.evaluate(() => [...document.querySelectorAll('#gz-ara, #gz-urunler > *')]
    .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).length);
  expect(tasan).toBe(0);
});

test('kasada: tahsilat al, eksik defteri ve yeni ürün; imleç aramaya döner, okutma sürer', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  urunEkle(eczam, 'Biten ürün', '9900100000012', 0);
  urunEkle(eczam, 'Raftaki ürün', '9900100000029', 5);
  const musteri = Number(vt.prepare("INSERT INTO musteriler (ad_soyad) VALUES ('Borçlu Deneme')").run().lastInsertRowid);
  vt.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar) VALUES (?, 1, 'borc', 50)").run(musteri);
  await ac(page, eczam, '#satis');
  const arama = page.locator('#pos-arama');
  const okut = async (kod) => { await arama.focus(); await page.keyboard.type(kod, { delay: 3 }); await page.keyboard.press('Enter'); };
  const eylem = page.locator('#pos-eylem');

  await okut('9900100000012');
  await expect(eylem).toContainText('Biten ürün');
  const istek = page.waitForResponse((r) => r.url().endsWith('/api/istekler'));
  await eylem.getByRole('button', { name: 'Eksik defterine ekle' }).click();
  expect((await istek).status()).toBe(201);
  await expect(arama).toBeFocused();

  await okut('9900100000036');
  await eylem.getByRole('button', { name: 'Yeni ürün ekle' }).click();
  const form = page.locator('#pos-yeni-urun');
  await expect(form.locator('[name="barkod"]')).toHaveValue('9900100000036');
  await form.locator('[name="ad"]').fill('Yeni okutulan');
  await form.locator('[name="satis_fiyati"]').fill('25');
  await form.getByRole('button', { name: 'Ekle ve sepete at' }).click();
  await expect(page.getByRole('spinbutton', { name: 'Adet · Yeni okutulan', exact: true })).toHaveValue('1');
  await expect(arama).toBeFocused();

  await page.locator('#pos-musteri-ara').fill('Borçlu');
  await page.getByText('Borçlu Deneme').first().click();
  await page.getByRole('button', { name: 'Tahsilat al' }).click();
  const tahsilat = page.locator('#tahsilat-form');
  await tahsilat.getByRole('button', { name: 'Tahsil Et' }).click();
  await expect(page.locator('.modal-backdrop')).toHaveCount(0);
  await expect(arama).toBeFocused();
  expect(say(eczam, 'cari_hareketler')).toBe(2);

  for (const kod of ['9900100000029', '9900100000029']) await okut(kod);
  await expect(page.getByRole('spinbutton', { name: 'Adet · Raftaki ürün', exact: true })).toHaveValue('2');

  // Satış biter ve fiş açılır (fiş gövdesi ortak betikten gelir)
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.locator('#pos-tamamla').click();
  const fis = page.locator('#fis-icerik');
  await expect(fis).toContainText('Satış Tamamlandı');
  await expect(fis).toContainText('Raftaki ürün');
  await expect(fis).toContainText('Toplam');
  expect(hatalar).toEqual([]);
});

test('stok ekle, sayfa sabitleme, gider kısayolu ve geçmiş fiş kopyası', async ({ page, eczam }) => {
  const id = urunEkle(eczam, 'Liste ürünü', '9900100000043', 1);
  await ac(page, eczam, '#ilaclar');
  await page.locator(`button[data-action="stok-ekle"][data-id="${id}"]`).click();
  await page.locator('#stok-ekle-form [name="adet"]').fill('4');
  const stok = page.waitForResponse((r) => r.url().endsWith(`/api/ilaclar/${id}/stok`));
  await page.locator('#stok-ekle-form button[type="submit"]').click();
  expect((await stok).ok()).toBeTruthy();
  expect(eczam.veritabani.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).stok).toBe(5);

  await page.goto(eczam.base + '/#giderler?yeni=1');
  await expect(page.locator('#gider-form')).toBeVisible();
  await page.locator('#gider-form [data-action="kapat"]').click();

  await page.locator('#sayfa-diger > summary').click();
  await page.getByRole('button', { name: /Üste sabitle/ }).click();
  await expect(page.locator('#nav > a[data-key="giderler"]')).toBeVisible();
  await page.reload();
  await expect(page.locator('#nav > a[data-key="giderler"]')).toBeVisible();

  const satis = await page.request.post(eczam.base + '/api/satislar', { data: { kalemler: [{ ilac_id: id, adet: 1 }], odeme_tipi: 'nakit' } });
  expect(satis.status(), await satis.text()).toBe(201);
  const no = (await satis.json()).id;
  await page.goto(eczam.base + '/#iadeler');
  await page.locator(`[data-fis-goster="${no}"]`).click();
  const fis = page.locator('#fis-icerik');
  await expect(fis).toContainText('KOPYA — mali belge değildir');
  await expect(fis).toContainText('Liste ürünü');
  await expect(fis).not.toContainText('İPTAL');
  await page.locator('.modal-backdrop [data-action="kapat"]').click();
  expect((await page.request.post(`${eczam.base}/api/iadeler/iptal/${no}`, { data: { neden: 'Deneme' } })).ok()).toBeTruthy();
  await page.reload();
  await page.locator(`[data-fis-goster="${no}"]`).click();
  await expect(fis).toContainText('İPTAL');
});

test('İngilizce: ilk karşılaşılan ekranların sabit yazıları çevrilir, veriye dokunulmaz', async ({ page, eczam }) => {
  urunEkle(eczam, 'Kaydet', '9900100000050', 3);
  await page.addInitScript(() => { window.localStorage.setItem('eczam:web:dil', 'en'); });
  await page.goto(eczam.base + '/login.html');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await ac(page, eczam, '#ilaclar');
  await expect(page.locator('#content tbody')).toContainText('Kaydet');
  await expect(page.getByRole('button', { name: 'Add stock' }).first()).toBeVisible();
});
