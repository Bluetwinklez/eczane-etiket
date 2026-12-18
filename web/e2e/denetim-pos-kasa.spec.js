/* global document */
const { test, expect, girisYap } = require('./yardimcilar');
const { hashPassword } = require('../server/db');

async function kasiyerIleGir(page, eczam) {
  const parola = ['kasa', 'deneme', '2026'].join('-');
  const { hash, salt } = hashPassword(parola);
  eczam.veritabani
    .prepare("UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0 WHERE kullanici_adi = 'kasiyer'")
    .run(hash, salt);
  const yanit = await page.request.post(eczam.base + '/api/auth/login', {
    data: { kullanici_adi: 'kasiyer', sifre: parola }
  });
  expect(yanit.status()).toBe(200);
}

test('kasiyer indirim sinirini asinca kutu kirmizi olur, uyari gorunur ve satis engellenir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await kasiyerIleGir(page, eczam);
  await page.goto(eczam.base + '/#satis');

  await page.locator('#pos-arama').fill('Parol');
  await page.locator('#arama-tbody tr[data-id]').first().click();
  await expect(page.locator('#sepet-liste tr.cart-item')).toHaveCount(1);

  const indirim = page.locator('#pos-indirim');
  await indirim.fill('25');

  await expect(indirim).toHaveClass(/indirim-hatali/);
  await expect(indirim).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#pos-indirim-uyari')).toBeVisible();
  await expect(page.locator('#pos-indirim-uyari')).toContainText('Bu rol için en çok %10 indirim');

  await page.locator('#pos-tamamla').click();
  await expect(page.locator('.toast', { hasText: 'Bu rol için en çok %10 indirim' })).toBeVisible();
  await expect(page.locator('#fis-icerik')).toHaveCount(0);
  await expect(page.locator('#sepet-liste tr.cart-item')).toHaveCount(1);
  expect(hatalar).toEqual([]);
});

test('fiyati 0 olan urun sepete eklenirken uyari verir ve sepete eklenmez', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const id = Number(
    eczam.veritabani
      .prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('Deneme Fiyatsiz Urun', '8690000000991', 0)")
      .run().lastInsertRowid
  );
  eczam.veritabani.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 5)').run(id);

  await page.setViewportSize({ width: 1280, height: 720 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');

  await page.locator('#pos-arama').fill('Deneme Fiyatsiz Urun');
  await page.locator('#arama-tbody tr[data-id]').first().click();

  await expect(page.locator('.toast', { hasText: 'Satış fiyatı tanımlı değil' })).toBeVisible();
  await expect(page.locator('#sepet-liste tr.cart-item')).toHaveCount(0);
  expect(hatalar).toEqual([]);
});

for (const boyut of [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 }
]) {
  test(`tahsilat paneli dugmeleri ${boyut.width}x${boyut.height} boyutunda F-cubugu ile kesismiyor`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.setViewportSize(boyut);
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/#satis');

    await expect(page.locator('#pos-tamamla')).toBeVisible();
    await expect(page.locator('footer.f-cubuk')).toBeVisible();

    const cubuk = await page.locator('footer.f-cubuk').boundingBox();
    expect(cubuk).not.toBeNull();

    for (const secici of ['#pos-tamamla', '#pos-beklet', '#pos-iptal']) {
      const kutu = await page.locator(secici).boundingBox();
      expect(kutu, `${secici} kutusu gorunmeli`).not.toBeNull();
      expect(kutu.y + kutu.height, `${secici} F-cubuguyla kesismemeli`).toBeLessThanOrEqual(cubuk.y + 0.5);
    }
    expect(hatalar).toEqual([]);
  });
}

test('kasiyerle 390px genislikte POS arama sonuc tablosu basligi kartin tamamini kaplar', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await kasiyerIleGir(page, eczam);
  await page.goto(eczam.base + '/#satis');

  await page.locator('#pos-arama').fill('Parol');
  await expect(page.locator('#arama-tbody tr[data-id]').first()).toBeVisible();

  const olcum = await page.evaluate(() => {
    const sar = document.querySelector('.satis-arama-sar');
    const tablo = document.querySelector('.satis-arama-tablo');
    const baslik = document.querySelector('.satis-arama-tablo thead');
    return {
      sar: sar.getBoundingClientRect().width,
      tablo: tablo.getBoundingClientRect().width,
      baslik: baslik.getBoundingClientRect().width
    };
  });

  expect(olcum.tablo).toBeGreaterThanOrEqual(olcum.sar - 4);
  expect(Math.abs(olcum.baslik - olcum.tablo)).toBeLessThanOrEqual(2);
  expect(hatalar).toEqual([]);
});

test('kasa kapanisinda fark varsa onay istenir, fark yoksa dogrudan kapatilir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await girisYap(page.request, eczam);

  const satis = await page.request.post(eczam.base + '/api/satislar', {
    data: { kalemler: [{ ilac_id: 1, adet: 2 }], odeme_tipi: 'nakit' }
  });
  expect(satis.status()).toBe(201);

  await page.goto(eczam.base + '/#kasa-kapanisi');
  await expect(page.locator('#zr-form')).toBeVisible();

  // Fark varken onay penceresi acilmali, vazgecilince kasa kapanmamali
  await page.locator('#zr-form [name=nakit_sayilan]').fill('0');
  await page.locator('#zr-form button[type=submit]').click();

  const modal = page.locator('.modal');
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('eksik');
  const onayDugme = modal.getByRole('button', { name: 'Kasayı kapat' });
  await expect(onayDugme).toBeVisible();
  await expect(onayDugme).not.toHaveClass(/danger/);

  await modal.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('#zr-form')).toBeVisible();

  // Onaylayinca kasa kapanmali
  await page.locator('#zr-form button[type=submit]').click();
  await page.locator('.modal').getByRole('button', { name: 'Kasayı kapat' }).click();
  await expect(page.locator('.toast', { hasText: 'Kasa kapatıldı' })).toBeVisible();
  expect(hatalar).toEqual([]);
});

test('kasa kapanisinda fark sifirsa onay penceresi acilmadan kapatilir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await girisYap(page.request, eczam);

  await page.goto(eczam.base + '/#kasa-kapanisi');
  await expect(page.locator('#zr-form')).toBeVisible();

  await page.locator('#zr-form [name=nakit_sayilan]').fill('0');
  await page.locator('#zr-form button[type=submit]').click();

  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.locator('.toast', { hasText: 'Kasa kapatıldı' })).toBeVisible();
  expect(hatalar).toEqual([]);
});
