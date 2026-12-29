// Telefonda borçtan fazla tahsilat, borç listesinin yenilenmesi ve sayım kontrol kaydının çözülmesi
const { test, expect, girisYap } = require('./yardimcilar');

const sube = "(SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin')";
let hatalar;

test.beforeEach(async ({ page, eczam }) => {
  hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
});
test.afterEach(() => expect(hatalar).toEqual([]));

async function borclu(page, eczam, ad, borc) {
  const { id } = await (await page.request.post(eczam.base + '/api/musteriler', { data: { ad_soyad: ad } })).json();
  eczam.veritabani.prepare(`INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, ${sube}, 'borc', ?, 'Deneme borcu')`).run(id, borc);
  return id;
}

test('telefon: borçtan fazla tahsilat gönderilmez; tahsilattan sonra borç listesi yenilenir', async ({ page, eczam }) => {
  await borclu(page, eczam, 'Telefon Borçlu', 100);
  let istek = 0;
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/tahsilat')) istek++; });
  await page.goto(eczam.base + '/mobil/#/musteriler');
  await page.locator('[data-sekme="borclu"]').click();
  const satir = page.locator('#m-liste [data-id]', { hasText: 'Telefon Borçlu' });
  await expect(satir).toContainText('100,00');
  await satir.click();
  page.once('dialog', (d) => d.accept('150'));
  await page.locator('#mk-tahsilat').click();
  await expect(page.locator('#th-mesaj')).toContainText('Tahsilat borçtan fazla olamaz');
  await expect(page.locator('#th-onayla')).toBeDisabled();
  await expect(page.locator('.sayfa', { has: page.locator('#th-onayla') })).not.toContainText('alacaklı');
  await page.locator('#th-vazgec').click();
  expect(istek).toBe(0);

  page.once('dialog', (d) => d.accept('40'));
  await page.locator('#mk-tahsilat').click();
  await page.locator('#th-onayla').click();
  await expect(satir).toContainText('60,00');
  expect(istek).toBe(1);
});

test('telefon: sayım sonucundaki kontrol kaydı gerekçeyle çözülür', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const { id } = await (await page.request.post(eczam.base + '/api/sayimlar', { data: { tur: 'karekod', aciklama: 'Kontrol denemesi' } })).json();
  vt.prepare("INSERT INTO sayim_kontrol_kayitlari (sayim_id, okuma_id, kod, tur, aciklama) VALUES (?, 'k1', '8690000000001', 'katalogda_yok', 'Kod katalogda yok')").run(id);
  await page.goto(`${eczam.base}/mobil/#/raf-sayim-sonuc?id=${id}`);
  await expect(page.locator('.rs-onay')).toContainText('1 adet çözülmemiş kontrol kaydı var');
  await page.getByRole('button', { name: 'Gerekçeyle çöz' }).click();
  await page.locator('#ro-gerekce').fill('Numune kutu, sayıma girmez');
  await page.locator('.ro-gerekce button[type=submit]').click();
  await expect(page.locator('[data-kontrol-coz]')).toHaveCount(0);
  await expect(page.locator('.rs-onay')).not.toContainText('çözülmemiş kontrol kaydı');
  expect(vt.prepare('SELECT durum FROM sayim_kontrol_kayitlari WHERE sayim_id = ?').get(id).durum).toBe('cozuldu');
});
