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
  const o = await page.locator('#ia-gun').evaluate((x) => {
    const s = globalThis.getComputedStyle(x);
    return { gorunum: s.appearance, enAz: s.minWidth, sag: globalThis.innerWidth - x.getBoundingClientRect().right };
  });
  expect(o.gorunum).toBe('none');
  expect(o.enAz).toBe('0px');
  expect(o.sag).toBeGreaterThanOrEqual(0);
});
