// Hızlı okutmada az istek ve doğru toplam, yarım satışın korunması, iadede hediye çeki / nakit seçimi, geri almada kalan devir
const { test, expect, girisYap } = require('./yardimcilar');
const { dbContext } = require('../server/db');
const V = require('../server/veriTasima');

function urunler(eczam, adet, fiyat = 20) {
  const vt = eczam.veritabani;
  return Array.from({ length: adet }, (_, i) => {
    const barkod = String(8690000100000 + i);
    const id = Number(vt.prepare('INSERT INTO ilaclar (ad, barkod, satis_fiyati, alis_fiyati) VALUES (?, ?, ?, 5)').run(`Sentetik Ürün ${i + 1}`, barkod, fiyat).lastInsertRowid);
    vt.prepare('INSERT OR REPLACE INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 50)').run(id);
    return { id, barkod };
  });
}
async function okut(page, kod) {
  for (const h of kod) await page.keyboard.press(h);
  await page.keyboard.press('Enter');
}
async function kasaAc(page, eczam) {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#satis');
  await expect(page.locator('#pos-arama')).toBeFocused();
}
const satirlar = (page) => page.locator('#pos-sepet tr.cart-item');
const sonSatis = (eczam) => eczam.veritabani.prepare('SELECT id, toplam_tutar FROM satislar ORDER BY id DESC LIMIT 1').get();

test('24 hızlı okutma: sepet sorguları birleşir, son sorgu bütün sepeti taşır, satış doğru kaydedilir', async ({ page, eczam }) => {
  const liste = urunler(eczam, 3);
  await kasaAc(page, eczam);
  const istekler = [];
  page.on('request', (r) => { if (r.method() === 'POST') istekler.push([new URL(r.url()).pathname, r.postData()]); });
  const basla = Date.now();
  for (let i = 0; i < 24; i++) await okut(page, liste[i % 3].barkod);
  const okutmaSn = (Date.now() - basla) / 1000;
  await expect(page.locator('#sepet-toplam')).toContainText('480,00');
  const onizlemeler = () => istekler.filter(([y]) => y === '/api/satislar/onizleme');
  await expect.poll(() => JSON.parse(onizlemeler().at(-1)[1]).kalemler.reduce((t, k) => t + k.adet, 0)).toBe(24);
  // Her okutmada değil, en çok 1,5 saniyede bir sorulur (bekleyen son sorgu için pay bırakılır)
  expect(onizlemeler().length).toBeLessThanOrEqual(Math.ceil(okutmaSn / 1.5) + 2);
  expect(istekler.filter(([y]) => y === '/api/etkilesimler/kontrol').length).toBeLessThanOrEqual(3);
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toBeVisible();
  expect(sonSatis(eczam).toplam_tutar).toBe(480);
  for (const u of liste) expect(eczam.veritabani.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(u.id).stok).toBe(42);
});

test('geç gelen eski toplam yenisinin üstüne yazmaz; yanıt gelmese de satış kaydedilir', async ({ page, eczam }) => {
  const [u] = urunler(eczam, 1);
  await kasaAc(page, eczam);
  let sira = 0;
  let birak;
  const bekle = new Promise((coz) => { birak = coz; });
  await page.route('**/api/satislar/onizleme', async (rota) => {
    if (sira++ === 0) await bekle;
    await rota.continue();
  });
  await okut(page, u.barkod);
  await expect.poll(() => sira).toBe(1);
  await okut(page, u.barkod);
  const ikinci = page.waitForResponse('**/api/satislar/onizleme');
  await ikinci;
  await expect(page.locator('#sepet-toplam')).toContainText('40,00');
  const ilk = page.waitForResponse('**/api/satislar/onizleme');
  birak();
  await ilk;
  await expect(page.locator('#sepet-toplam')).toContainText('40,00');

  await page.route('**/api/satislar/onizleme', () => {});
  await page.route('**/api/etkilesimler/kontrol', () => {});
  await okut(page, u.barkod);
  await expect(satirlar(page)).toContainText('60,00');
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toBeVisible();
  expect(sonSatis(eczam).toplam_tutar).toBe(60);
});

test('F8 ile bekletilen satışın notu yazılır; dolu sepette yenileme önce sorar', async ({ page, eczam }) => {
  const [u] = urunler(eczam, 1);
  await kasaAc(page, eczam);
  await okut(page, u.barkod);
  await expect(satirlar(page)).toHaveCount(1);
  const sorulan = [];
  let kabul = false;
  page.on('dialog', (d) => { sorulan.push(d.type()); return kabul ? d.accept() : d.dismiss(); });
  await page.evaluate(() => { setTimeout(() => globalThis.location.reload(), 0); });
  await expect.poll(() => sorulan).toEqual(['beforeunload']);
  await expect(satirlar(page)).toHaveCount(1);
  // Başka sayfadayken de sepet bellekte durur ve sorulur
  await page.locator('#nav-kategoriler a[data-kategori="fatura"]').click();
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
  await page.evaluate(() => { setTimeout(() => globalThis.location.reload(), 0); });
  await expect.poll(() => sorulan.length).toBe(2);
  expect(await page.evaluate(() => JSON.stringify({ ...globalThis.localStorage, ...globalThis.sessionStorage }))).not.toContain('Sentetik Ürün');
  await page.locator('#nav-kategoriler a[data-kategori="satis"]').click();
  await expect(satirlar(page)).toHaveCount(1);

  await page.keyboard.press('F8');
  await expect(page.getByRole('alertdialog').locator('input')).toBeFocused();
  await page.keyboard.type('Birazdan gelecek');
  await page.keyboard.press('Enter');
  await expect(satirlar(page)).toHaveCount(0);
  await expect.poll(() => JSON.stringify(eczam.veritabani.prepare('SELECT * FROM bekleyen_sepetler').all())).toContain('Birazdan gelecek');
  // Boş sepette sorulmaz
  kabul = true;
  await page.reload();
  await expect(page.locator('#pos-arama')).toBeVisible();
  expect(sorulan.length).toBe(2);
});

async function cekliSatis(page, eczam, ilac, sonKullanma) {
  const post = async (yol, data) => {
    const r = await page.request.post(eczam.base + yol, { data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const cek = await post('/api/hediye-cekleri', { tutar: 30, odeme_tipi: 'nakit' });
  const satis = await post('/api/satislar', { kalemler: [{ ilac_id: ilac.id, adet: 2 }], odeme_tipi: 'nakit', hediye_ceki_kodu: cek.kod });
  if (sonKullanma) eczam.veritabani.prepare('UPDATE hediye_cekleri SET son_kullanma = ? WHERE id = ?').run(sonKullanma, cek.id);
  return { cek, satis };
}
const secenek = (page, ad) => page.locator('#cek-secimi').getByRole('radio', { name: ad });

test('iade: süresi dolmuş çekte seçim zorunlu, yeni çek yazdırılır; geçerli çekte hediye çeki seçili gelir', async ({ page, eczam }) => {
  const [ilac] = urunler(eczam, 1);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const dolan = await cekliSatis(page, eczam, ilac, '2026-01-31');
  const gecerli = await cekliSatis(page, eczam, ilac);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(eczam.base + '/#iadeler');

  await page.locator(`[data-iade-satis="${dolan.satis.id}"]`).click();
  await expect(page.locator('#cek-secimi')).toBeHidden();
  await page.locator('.iade-adet').fill('1');
  await expect(page.locator('#cek-secimi')).toContainText('15,00');
  await expect(page.locator('#cek-secimi')).toContainText(`${dolan.cek.kod} hediye çekinin süresi 31.01.2026 tarihinde doldu.`);
  await expect(page.locator('#cek-secimi input:checked')).toHaveCount(0);
  await page.locator('[data-action="iade"]').click();
  await expect(page.getByText('Hediye çeki payının nasıl verileceğini seçin')).toBeVisible();
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM iadeler').get().n).toBe(0);
  await secenek(page, 'Yeni hediye çeki').check();
  await page.locator('[data-action="iade"]').click();
  const fis = page.locator('#iade-fisi');
  await expect(fis).toContainText('Yeni hediye çeki');
  const yeni = eczam.veritabani.prepare('SELECT * FROM hediye_cekleri ORDER BY id DESC LIMIT 1').get();
  expect([yeni.tutar, yeni.bakiye, yeni.son_kullanma]).toEqual([15, 15, null]);
  await expect(fis).toContainText(yeni.kod);
  await expect(fis).toContainText('Süresiz');
  await page.locator('[data-action="cek-yazdir"]').click();
  await expect(page.locator('#hc-fis')).toContainText(yeni.kod);
  await expect(page.locator('#hc-fis')).toContainText('Süresiz');
  await expect(page.locator('#hc-fis svg')).toBeVisible();
  // Kâğıtta da görünür: baskıda yalnız çek kalır
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#hc-fis').getByText(yeni.kod, { exact: true }).last()).toBeVisible();
  await expect(page.locator('#hc-fis').getByText('Süresiz')).toBeVisible();
  await expect(page.locator('.modal [data-action="yazdir"]')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await expect(page.locator('.modal [data-action="yazdir"]')).toBeVisible();
  await page.locator('.modal [data-action="kapat"]').click();

  await page.locator(`[data-iade-satis="${gecerli.satis.id}"]`).click();
  await page.locator('.iade-adet').fill('1');
  await expect(secenek(page, 'Hediye çeki')).toBeChecked();
  await secenek(page, 'Nakit').check();
  await page.locator('[data-action="iade"]').click();
  await expect(fis).toContainText('Hediye çeki payı, nakit verilen');
  expect(eczam.veritabani.prepare('SELECT bakiye FROM hediye_cekleri WHERE id = ?').get(gecerli.cek.id).bakiye).toBe(0);
  await page.locator('.modal [data-action="kapat"]').click();
  await page.goto(eczam.base + '/#kasa-kapanisi');
  await expect(page.locator('#zr-cek-iade')).toContainText('15,00');
  expect(hatalar).toEqual([]);
});

test('satış iptali: süresi dolmuş çekte seçmeden iptal edilmez, nakit seçilince nakit yazılır', async ({ page, eczam }) => {
  const [ilac] = urunler(eczam, 1);
  await girisYap(page.request, eczam);
  const x = await cekliSatis(page, eczam, ilac, '2026-01-31');
  await page.goto(eczam.base + '/#iadeler');
  await page.locator(`[data-iptal-satis="${x.satis.id}"]`).click();
  await expect(page.locator('#cek-secimi')).toContainText('30,00');
  await page.locator('#iptal-neden').fill('Deneme iptali');
  await page.locator('#iptal-form button[type=submit]').click();
  expect(await page.locator('#cek-secimi input').first().evaluate((el) => el.validity.valueMissing)).toBe(true);
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM iadeler').get().n).toBe(0);
  await secenek(page, 'Nakit').check();
  await page.locator('#iptal-form button[type=submit]').click();
  await expect(page.locator('#iade-fisi')).toContainText('Hediye çeki payı, nakit verilen');
  expect(eczam.veritabani.prepare('SELECT tutar FROM hediye_ceki_hareketleri WHERE cek_id = ? AND iade_id IS NOT NULL ORDER BY id').all(x.cek.id).map((h) => h.tutar)).toEqual([30, -30]);
});

test('aktarımı geri alma: kalan tedarikçi sayısı, toplam bakiye ve düzeltme yolu yazar', async ({ page, eczam }) => {
  await dbContext.run(eczam.veritabani, async () => {
    const id = V.aktarimKaydiOlustur({ subeId: 1, kullaniciId: 1, dosyaAdi: 'sentetik.csv', dosyaOzeti: 'kvi-e2e', tekilOzetler: ['kvi-e2e'] });
    V.aktarimKaydiTamamla(id, [V.aktar('tedarikci', { satirlar: [['Kalan Depo A', 1250.4], ['Kalan Depo B', 200], ['Borçsuz Depo', 0]], basliklar: ['firma_adi', 'bakiye'] },
      { 0: 'firma_adi', 1: 'bakiye' }, { subeId: 1, kullaniciId: 1, aktarimId: id })]);
  });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#veri-tasima');
  await page.locator('[data-geri-al]').first().click();
  await page.getByRole('button', { name: 'Evet, geri al' }).click();
  await expect(page.locator('#kalan-devir')).toContainText('2 tedarikçi, devir bakiyesiyle birlikte silinmeden kaldı. Kalan toplam bakiye: 1.450,40');
  await expect(page.locator('#kalan-devir')).toContainText('Ters kayıt');
});
