// Telefonun gerçek genişliği: hiçbir ekranda bir şey sağdan taşmaz. Ölçü telefonun genişliğidir; taşan sayfada innerWidth de büyüdüğü için kullanılmaz (iPhone 13).
const { test, expect, girisYap } = require('./yardimcilar');

const GENISLIKLER = [320, 360, 390, 430];
const ADRESLER = [
  'ozet', 'satis', 'urunler', 'bildirim', 'profil', 'asistan', 'tara', 'tara-islem?mod=sorgu', 'tara-islem?mod=notlar', 'faturalar', 'fatura-tara',
  'depo-cari', 'oneri', 'hizli-satis', 'musteriler', 'siparisler', 'mal-kabul', 'gorevler', 'kasa', 'muhasebe', 'iade', 'hatirlatma', 'gun-sonu', 'raf-sayim'
];

const tasanlar = (page, genislik) => page.evaluate((g) => {
  const { document, getComputedStyle } = globalThis;
  const kirpilir = (x) => { // yana kaydırılan ya da kırpılan kutunun içi sayılmaz; kutunun kendisi sayılır
    for (let n = x.parentElement; n && n !== document.body; n = n.parentElement) if (getComputedStyle(n).overflowX !== 'visible') return true;
    return false;
  };
  return [...document.querySelectorAll('body *')].filter((x) => {
    const r = x.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && r.right > g + 1 && x.checkVisibility({ visibilityProperty: true }) && !kirpilir(x);
  }).slice(0, 5).map((x) => `${x.tagName.toLowerCase()}.${x.getAttribute('class') || x.id}: ${Math.round(x.getBoundingClientRect().right)}`);
}, genislik);
// Android'in en büyük yazı ayarı gibi yalnız yazılar büyür
const yaziyiBuyut = (page, kat = 1.3) => page.evaluate((k) => {
  const { document, getComputedStyle } = globalThis;
  const hepsi = [...document.querySelectorAll('body *')].map((x) => [x, parseFloat(getComputedStyle(x).fontSize)]);
  for (const [x, b] of hepsi) x.style?.setProperty('font-size', `${b * k}px`, 'important');
}, kat);

for (const dil of ['tr', 'en']) {
  test(`hiçbir ekran telefondan geniş değil: 320, 360, 390, 430 px, normal ve büyük yazı (${dil})`, async ({ page, eczam }) => {
    test.setTimeout(240000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await girisYap(page.request, eczam);
    await page.addInitScript((d) => { globalThis.localStorage.setItem('eczam:web:dil', d); }, dil);
    const db = eczam.veritabani;
    for (let i = 1; i <= 6; i++) {
      db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, tedarikci_ad, toplam, sayfa_sayisi) VALUES (1, 'elle', ?, ?, '2026-11-20', 'Deneme İlaç Dağıtım ve Ecza Ürünleri Sanayi Ticaret', 1234567.89, 0)")
        .run(['kontrol', 'okundu', 'onaylandi'][i % 3], `GNS-2026-0000000${i}`);
    }
    const olc = async (ad) => {
      for (const buyuk of [false, true]) {
        if (buyuk) await yaziyiBuyut(page);
        for (const width of GENISLIKLER) {
          await page.setViewportSize({ width, height: 740 });
          expect.soft(await tasanlar(page, width), `${ad} ${width} px${buyuk ? ' büyük yazı' : ''}`).toEqual([]);
        }
      }
    };
    for (const adres of ADRESLER) {
      await page.setViewportSize({ width: 390, height: 740 });
      await page.goto(eczam.base + '/mobil/#/ozet');
      await page.goto(eczam.base + '/mobil/#/' + adres);
      await page.reload();
      await expect(page.locator('#uygulama .yukleniyor')).toHaveCount(0);
      await page.waitForLoadState('networkidle');
      await olc(adres);
    }
    await page.setViewportSize({ width: 390, height: 740 });
    await page.goto(eczam.base + '/mobil/#/urunler');
    await page.reload();
    await page.locator('#u-liste [data-id]').first().click();
    await expect(page.locator('#u-sepet')).toBeVisible();
    await olc('ürün kartı');
    await page.setViewportSize({ width: 390, height: 740 });
    await page.goto(eczam.base + '/mobil/#/faturalar');
    await page.reload();
    await page.locator('.fl-ac').first().click();
    await expect(page.locator('dialog.ft-kalem-pencere')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await olc('fatura ayrıntısı');
  });
}

// Android'de yazı en çok 2 kat büyür. Uygulama büyümeyi ölçer; ölçü öğesi önce büyütülür, sonra bütün yazılar.
test('Android\'in en büyük yazısında (2 kat, 360 px) hiçbir ekran yana taşmaz; alt menü yazıları okunur', async ({ page, eczam }) => {
  test.setTimeout(240000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 360, height: 640 });
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const urunler = db.prepare('SELECT id, ad FROM ilaclar ORDER BY id LIMIT 4').all();
  for (let g = 0; g < 7; g++) {
    const satis = db.prepare("INSERT INTO satislar (sube_id, kullanici_id, toplam_tutar, odeme_tipi, tarih) VALUES (1, 1, 498550.8, 'nakit', datetime('now', ?))").run(`-${g} days`).lastInsertRowid;
    for (const u of urunler) db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, 1, 124637.7, 124637.7)').run(satis, u.id, u.ad);
  }
  db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, tedarikci_ad, toplam, sayfa_sayisi) VALUES (1, 'elle', 'kontrol', 'SNT20260000000881', '2026-11-20', 'Deneme İlaç Dağıtım ve Ecza Ürünleri Sanayi Ticaret', 1234567.89, 0)").run();
  db.prepare("INSERT INTO fatura_bildirimleri (sube_id, anahtar, tur, aciklama, veri) VALUES (1, 'genislik-1', 'vade_gecti', 'Deneme İlaç Dağıtım · SNT20260000000881 · vadesi geçti', '{}')").run();
  // Kartın kendi kenarında kırpılan içerik de taşmadır
  const kirpilan = () => page.locator('main .kart').evaluateAll((l) => l.filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.innerText.slice(0, 40)));
  for (const adres of ADRESLER) {
    await page.goto(eczam.base + '/mobil/#/' + adres);
    await page.reload();
    await expect(page.locator('#uygulama .yukleniyor')).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => {
      const { document, dispatchEvent, Event } = globalThis;
      document.querySelector('#yazi-olcusu')?.style.setProperty('font-size', '40px', 'important');
      dispatchEvent(new Event('resize'));
    });
    await yaziyiBuyut(page, 2);
    expect.soft(await tasanlar(page, 360), adres).toEqual([]);
    expect.soft(await page.evaluate(() => globalThis.document.documentElement.scrollWidth), adres).toBeLessThanOrEqual(360);
    expect.soft(await kirpilan(), adres + ' kırpılan kart').toEqual([]);
    if (adres === 'bildirim') await expect(page.locator('#fb-hepsi')).toBeVisible();
    if (adres === 'satis') await expect(page.locator('.urun-kutu').first()).toBeAttached();
    const menu = await page.locator('#alt-gezinme a:visible span:not(.sayi)').evaluateAll((l) => l.map((x) => x.scrollWidth - x.clientWidth));
    expect.soft(menu.every((x) => x <= 1), adres + ' alt menü').toBe(true);
    if (process.env.RESIM) await page.screenshot({ path: `${process.env.RESIM}/dev-${adres.replace(/\W/g, '-')}.png`, fullPage: true });
  }
});
