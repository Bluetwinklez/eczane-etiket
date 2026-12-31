// Fatura Tara: tek ana düğme, seçim istemeden gönderme, gerçek adımlar ve sonuçtan tek dokunuşla fatura. Veriler sentetiktir.
const { test, expect, bilgisayarOkusun, girisYap } = require('./yardimcilar');
const { AxeBuilder } = require('@axe-core/playwright');
const app = require('../server/app');
const { griPngYaz } = require('../server/faturaKisiselMaske');

const SATIRLAR = [
  'DENEME ECZA DEPOSU A.S.', 'VKN: 1234567890', 'Fatura No: DNM2026000000881', 'Fatura Tarihi: 05.12.2026',
  'Sıra Ürün Adı Barkod Miktar Birim Birim Fiyat İsk% KDV% KDV Tutarı Tutar',
  '1 DENEME 20MG TABLET 8699546090115 10 KUTU 50,00 %0 %10 50,00 500,00',
  'Mal Hizmet Toplam Tutarı: 500,00 TL', 'Hesaplanan KDV: 50,00 TL', 'Ödenecek Tutar: 550,00 TL'
];
const png = griPngYaz({ genislik: 60, yukseklik: 40, gri: new Uint8Array(60 * 40).fill(255) });
const sayfa = (metinler) => ({ png, satirlar: metinler.map((metin, i) => ({ metin, x: 2, y: 2 + i * 10, genislik: 50, yukseklik: 6, kelimeler: [] })) });

async function ac(page, eczam) {
  await page.addInitScript(() => { delete globalThis.Navigator.prototype.serviceWorker; });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
  await bilgisayarOkusun(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await expect(page.locator('#ft-cek')).toBeVisible();
}
async function sayfaEkle(page, yazi = 'SENTETİK') {
  const veri = await page.evaluate((y) => {
    const c = globalThis.document.createElement('canvas');
    c.width = 600;
    c.height = 800;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 600, 800);
    g.fillStyle = '#111';
    g.font = '40px Arial';
    g.fillText(y, 40, 90);
    return c.toDataURL('image/png').split(',')[1];
  }, yazi);
  await page.locator('#ft-galeri').setInputFiles({ name: 'sentetik.png', mimeType: 'image/png', buffer: Buffer.from(veri, 'base64') });
  await expect(page.locator('#ft-gonder')).toBeEnabled();
}
const adim = (page) => page.locator('#ft-adimlar li').evaluateAll((l) => l.map((x) => [x.textContent.trim(), x.className]));
const mavi = (page) => page.locator('#uygulama .hap.siyah:visible');

for (const [w, h] of [[390, 844], [360, 640]]) {
  test(`${w} px: tek ana düğme alt menünün hemen üstünde; seçim istenmez, seyrek işler bir dokunuş ötede`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: w, height: h });
    await ac(page, eczam);
    await expect(mavi(page)).toHaveText(['Sayfa çek']);
    await expect(page.locator('#uygulama input[type="checkbox"]:visible')).toHaveCount(0);
    await expect(page.locator('#uygulama')).not.toContainText('Son faturalar');
    const [cek, menu] = [await page.locator('#ft-cek').boundingBox(), await page.locator('#alt-gezinme').boundingBox()];
    expect(cek.height).toBeGreaterThanOrEqual(44);
    expect(cek.y + cek.height).toBeLessThanOrEqual(menu.y + 1);
    expect(menu.y - cek.y - cek.height).toBeLessThan(40);
    await page.locator('#ft-baska > summary').click();
    for (const s of ['Galeriden seç', 'PDF ekle']) await expect(page.locator('#ft-baska').getByText(s)).toBeVisible();
    await page.locator('#ft-secenek > summary').click();
    for (const s of ['#ft-otomatik-stok', '#ft-dis-okuma', '#ft-yerel-ocr']) await expect(page.locator(s)).toBeVisible();
    // Bu cihazda olamayacak iş hiç görünmez
    await expect(page.locator('#ft-cevrimdisi button')).toBeHidden();
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(w);

    await sayfaEkle(page);
    await expect(mavi(page)).toHaveText(['Gönder (1 sayfa)']);
    await expect(page.locator('#ft-cek')).toHaveText('Sayfa ekle');
    const resim = await page.locator('#ft-sayfalar img').boundingBox();
    expect(resim.y).toBeLessThan(h / 3);
    for (const s of ['.ft-kirp', '.ft-dondur', '.ft-sil']) {
      const k = await page.locator(s).boundingBox();
      expect(Math.min(k.width, k.height), s).toBeGreaterThanOrEqual(44);
    }
    await sayfaEkle(page, 'IKINCI');
    await sayfaEkle(page, 'UCUNCU');
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(w);
  });
}

test('gönderilen fatura: adımlar gerçekten olanı gösterir; ekrandan çıkılınca sonuç Faturalar\'da, dönünce tek dokunuşta fatura', async ({ page, eczam }) => {
  let birak;
  const kapi = new Promise((c) => { birak = c; });
  app.locals.faturaSayfaOcr = async () => { await kapi; return sayfa(SATIRLAR); };
  let yanitla;
  const ag = new Promise((c) => { yanitla = c; });
  await page.route('**/api/faturalar', async (r) => { if (r.request().method() === 'POST') await ag; await r.continue(); });
  // Belge tarihi eski olan fatura okununca listenin ilk 10'undan düşer; sonucu yine gelir
  const yeni = eczam.veritabani.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam) VALUES (1, 'elle', 'okundu', 'Yeni Depo', ?, '2026-12-20', 10)");
  for (let i = 0; i < 12; i++) yeni.run('YENI-' + i);
  await ac(page, eczam);
  await sayfaEkle(page);
  await page.locator('#ft-gonder').tap();
  await expect.poll(() => adim(page)).toEqual([['Gönder', 'simdi'], ['Oku', ''], ['Hazır', '']]);
  await expect(page.locator('#ft-cek')).toBeHidden();
  yanitla();
  await expect.poll(() => adim(page)).toEqual([['Gönder', 'bitti'], ['Oku', 'simdi'], ['Hazır', '']]);
  await expect(page.locator('#ft-gonderim-durum')).toContainText('Beklemeniz gerekmez');

  await page.locator('#alt-gezinme a[data-sekme="faturalar"]').tap();
  await expect(page.locator('.fl-satir', { hasText: 'Okunuyor…' })).toHaveCount(1);
  birak();
  await expect(page.locator('.fl-satir', { hasText: 'DNM2026000000881' })).toBeVisible({ timeout: 20000 });
  await page.locator('#fl-ekle').tap();
  await expect.poll(() => adim(page)).toEqual([['Gönder', 'bitti'], ['Oku', 'bitti'], ['Hazır', 'bitti']]);
  await expect(mavi(page)).toHaveText(['Kalemleri incele']);
  await expect(page.locator('#ft-cek')).toHaveText('Yeni fatura çek');
  for (const tema of ['light', 'dark']) {
    await page.locator('html').evaluate((el, t) => el.setAttribute('data-theme', t), tema);
    expect((await new AxeBuilder({ page }).include('main').withRules(['color-contrast']).analyze()).violations).toEqual([]);
  }
  await mavi(page).tap();
  await expect(page.locator('.ft-kalem-pencere')).toContainText('DENEME 20MG TABLET');
  await page.locator('.ft-kalem-pencere').getByRole('button', { name: 'Kapat', exact: true }).tap();

  // Görülmüş sonuç yeni faturaya karışmaz
  await page.locator('#alt-gezinme a[data-sekme="faturalar"]').tap();
  await page.locator('#fl-ekle').tap();
  await expect(page.locator('#ft-sonuc')).toBeHidden();
  await expect(mavi(page)).toHaveText(['Sayfa çek']);
});

test('okunamayan fatura nedeni ve yapılacağı söyler; gönderim hatasında sayfa durur, aynı düğme yeniden dener', async ({ page, eczam }) => {
  app.locals.faturaSayfaOcr = async () => sayfa([]);
  let hatali = true;
  await page.route('**/api/faturalar', (r) => (r.request().method() === 'POST' && hatali
    ? r.fulfill({ status: 500, json: { error: 'Sentetik sunucu hatası' } }) : r.continue()));
  await ac(page, eczam);
  await sayfaEkle(page);
  await page.locator('#ft-gonder').tap();
  await expect(page.locator('#ft-gonderim-hata')).toContainText('Sentetik sunucu hatası');
  await expect.poll(() => adim(page)).toEqual([['Gönder', 'hatali'], ['Oku', ''], ['Hazır', '']]);
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  hatali = false;
  await page.locator('#ft-gonder').tap();
  await expect.poll(() => adim(page), { timeout: 20000 }).toEqual([['Gönder', 'bitti'], ['Oku', 'bitti'], ['Okunamadı', 'hatali']]);
  await expect(page.locator('#ft-gonderim-hata')).toContainText('yeniden çekip gönderin');
  await expect(mavi(page)).toHaveText(['Sayfa çek']);
});

test('para her ekranda masaüstündeki gibi yazılır; kasa düz tutar, müşteri sayısı ve profil sade', async ({ page, eczam }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam) VALUES (1, 'elle', 'okundu', 'Para Deposu', 'PARA-1', '2026-12-10', 114.7)").run();
  for (const [yol, beklenen] of [['faturalar', '114,70 TL'], ['kasa', '0,00 TL'], ['muhasebe', '0,00 TL'], ['hizli-satis', ''], ['urunler', ' TL']]) {
    await page.goto(eczam.base + '/mobil/#/' + yol);
    await expect(page.locator('#uygulama .yukleniyor')).toHaveCount(0);
    await expect(page.locator('main')).toContainText(beklenen);
    await expect(page.locator('#uygulama'), yol).not.toContainText('₺');
  }
  await page.goto(eczam.base + '/mobil/#/kasa');
  await expect(page.locator('.satir .say').first()).toBeVisible();
  await expect(page.locator('main .satir .rozet')).toHaveCount(0);

  await page.goto(eczam.base + '/mobil/#/musteriler');
  const n = db.prepare('SELECT COUNT(*) AS n FROM musteriler').get().n;
  await expect(page.locator('#m-sayfa')).toHaveText(n > 100 ? `${n} müşteriden 100 tanesi gösteriliyor` : `${n} müşteri`);

  // Hesap silme bulunur ama öne çıkmaz; son satır çıkıştır
  await page.goto(eczam.base + '/mobil/#/profil');
  await expect(page.locator('#p-sil')).toBeVisible();
  const zemin = (s) => page.locator(s).evaluate((el) => globalThis.getComputedStyle(el).backgroundColor);
  expect(await zemin('#p-sil')).toBe(await zemin('#p-sifre'));
  await expect(page.locator('main button').last()).toHaveText('Çıkış yap');
});

// Yazısı yalnız üstte ve altta olan dar fiş; bulanık olan küçültülüp büyütülerek yumuşatılır. Yazı uydurmadır.
const darFis = (page, bulanik) => page.evaluate((yumusat) => {
  const tuval = (w, h) => Object.assign(globalThis.document.createElement('canvas'), { width: w, height: h });
  const c = tuval(900, 1700);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 900, 1700);
  g.fillStyle = '#111';
  g.font = '26px monospace';
  for (const bas of [60, 1250]) for (let i = 0; i < 12; i++) g.fillText(`DENEME ${i} KALEM 1.234,56 ORNEK 78,90 SATIR`, 40, bas + i * 34);
  if (yumusat) {
    const k = tuval(150, 283);
    k.getContext('2d').drawImage(c, 0, 0, 150, 283);
    g.imageSmoothingEnabled = true;
    g.drawImage(k, 0, 0, 900, 1700);
  }
  return c.toDataURL('image/png').split(',')[1];
}, bulanik);

test('bulanık fatura fotoğrafı gönderilmeden sorulur; net fotoğraf sorulmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const gonderilen = [];
  await page.route('**/api/faturalar', (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    gonderilen.push(1);
    return route.abort('connectionrefused');
  });
  const sorular = [];
  page.on('dialog', (d) => { sorular.push(d.message()); return d.dismiss(); });
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const sec = async (bulanik) => {
    await page.locator('#ft-galeri').setInputFiles({ name: 'fis.png', mimeType: 'image/png', buffer: Buffer.from(await darFis(page, bulanik), 'base64') });
    await expect(page.locator('#ft-gonder')).toBeEnabled();
  };
  await sec(false);
  await expect(page.getByText('Görüntü bulanık')).toHaveCount(0);
  await sec(true);
  await expect(page.getByText('Sayfa 2: Görüntü bulanık')).toBeVisible();
  await page.locator('#ft-gonder').click();
  await expect.poll(() => sorular.length).toBe(1);
  expect(sorular[0]).toContain('Fotoğraf bulanık');
  expect(gonderilen).toHaveLength(0);
  await expect(page.locator('#ft-gonder')).toBeEnabled();
});
