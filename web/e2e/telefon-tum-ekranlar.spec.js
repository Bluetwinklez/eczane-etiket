// Telefonun her adresi açılır ve dolar: istekler bittiğinde ekranda "Yükleniyor…" ya da boş sayfa kalmaz (iPhone 13).
const { test, expect, girisYap } = require('./yardimcilar');

const ADRESLER = [
  'ozet', 'satis', 'urunler', 'bildirim', 'profil', 'asistan', 'tara', 'karekod', 'tara-islem', 'tara-islem?mod=sorgu', 'tara-islem?mod=notlar',
  'faturalar', 'fatura-tara', 'depo-cari', 'oneri', 'hizli-satis', 'musteriler', 'siparisler', 'mal-kabul', 'gorevler', 'kasa', 'muhasebe',
  'iade', 'hatirlatma', 'gun-sonu', 'raf-sayim', 'raf-sayim-tara', 'raf-sayim-sonuc'
];

for (const rol of ['eczaci', 'kasiyer']) {
  test(`her adres dolar, "Yükleniyor…" ya da boş ekran kalmaz (${rol})`, async ({ page, eczam }) => {
    test.setTimeout(180000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await girisYap(page.request, eczam);
    const db = eczam.veritabani;
    const depo = db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Sentetik Deneme Deposu')").run().lastInsertRowid;
    db.prepare("UPDATE kullanicilar SET rol = ? WHERE kullanici_adi = 'admin'").run(rol);
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    for (const adres of [...ADRESLER, `depo-cari?id=${depo}`]) {
      await page.goto(eczam.base + '/mobil/#/' + adres);
      await expect(page.locator('#uygulama'), adres).toBeVisible();
      await expect.soft(page.locator('#uygulama .yukleniyor, #uygulama .iskelet'), `${adres}: yükleniyor kaldı`).toHaveCount(0, { timeout: 10000 });
      await expect.soft(page.locator('#uygulama'), `${adres}: yükleniyor yazısı`).not.toContainText('Yükleniyor');
      const yazi = await page.locator('#uygulama main, #uygulama .km-uygulama, #uygulama').last().innerText();
      expect.soft(yazi.replace(/\s+/g, ' ').trim().length, `${adres}: boş ekran`).toBeGreaterThan(12);
    }
    expect(hatalar).toEqual([]);
  });
}

// iPhone'da tarih kutusu kendi genişliğini dayatıp 22 px taşıyordu; masaüstü motoru taşmayı üretmediği için kuralın kendisi denetlenir
test('iade: tarih kutusu telefonun kendi genişliğini almaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/iade');
  const o = await page.locator('#ia-gun').evaluate((x, g) => {
    const s = globalThis.getComputedStyle(x);
    return { gorunum: s.appearance, enAz: s.minWidth, sag: g - x.getBoundingClientRect().right };
  }, page.viewportSize().width);
  expect(o.gorunum).toBe('none');
  expect(o.enAz).toBe('0px');
  expect(o.sag).toBeGreaterThanOrEqual(0);
});

test('İngilizcede Fatura Tara ve Depo cari ekranlarında Türkçe yazı kalmaz; düğmelerde çizgi simge var', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.addInitScript(() => { globalThis.localStorage.setItem('eczam:web:dil', 'en'); });
  const db = eczam.veritabani;
  const depo = db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Sample Supplier')").run().lastInsertRowid;
  // Kayıttaki depo ve yetkili adları çevrilmez
  const depoAdlari = db.prepare('SELECT * FROM tedarikciler').all().flatMap((k) => Object.values(k)).filter((v) => typeof v === 'string' && v.length > 3);
  for (const yol of ['fatura-tara', 'depo-cari', `depo-cari?id=${depo}`]) {
    await page.goto(eczam.base + '/mobil/#/' + yol);
    await expect(page.locator('#uygulama .yukleniyor, #uygulama .iskelet')).toHaveCount(0);
    const satirlar = (await page.locator('#uygulama').innerText()).split('\n').filter((s) => /[çğıöşüÇĞİÖŞÜ]/.test(s) && !/Eczacı|Örnek|Ecza/.test(s) && !depoAdlari.some((ad) => s.includes(ad)));
    expect.soft(satirlar, yol).toEqual([]);
  }
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await expect(page.locator('#ft-cek')).toHaveText('Take page photo');
  await page.locator('#ft-baska > summary').click();
  await page.locator('#ft-secenek > summary').click();
  expect((await page.locator('#uygulama').innerText()).split('\n').filter((s) => /[çğıöşüÇĞİÖŞÜ]/.test(s))).toEqual([]);
  await expect(page.locator('.ft-girisler .satir svg')).toHaveCount(3);
  expect(await page.locator('.ft-girisler').innerText()).not.toMatch(/\p{Extended_Pictographic}/u);
});
