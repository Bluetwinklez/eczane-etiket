// Telefonda tutar okuma, tahsilat onayı ve geri alma, kısmi teslim siparişi, iade araması (390 px, iPhone 13).
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const tasma = (page) => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
const yanit = (page, yol) => page.waitForResponse((r) => r.url().includes(yol) && r.request().method() === 'POST');
const sube = "(SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin')";

async function borclu(page, eczam, ad, borc) {
  const { id } = await (await page.request.post(eczam.base + '/api/musteriler', { data: { ad_soyad: ad } })).json();
  eczam.veritabani.prepare(`INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, ${sube}, 'borc', ?, 'Deneme borcu')`).run(id, borc);
  return id;
}
const tahsilatlar = (eczam, id) => eczam.veritabani.prepare("SELECT tutar FROM cari_hareketler WHERE musteri_id = ? AND tip = 'tahsilat' ORDER BY id").all(id).map((s) => s.tutar);

async function kartAc(page, eczam, ad) {
  await page.goto(eczam.base + '/mobil/#/musteriler');
  await page.getByText(ad).first().click();
  await expect(page.locator('#mk-tahsilat')).toBeVisible();
}

async function kontrast(page, secici, ad) {
  for (const tema of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
    const { violations } = await new AxeBuilder({ page }).include(secici).withRules(['color-contrast', 'button-name', 'label']).analyze();
    expect(violations.map((v) => [ad, tema, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  }
  expect(await tasma(page)).toBeLessThanOrEqual(1);
}

test.beforeEach(async ({ page, eczam }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
});

test('"1.000" bin lira okunur; okunan tutar ve kalan borç onaylanmadan tahsilat yazılmaz', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const id = await borclu(page, eczam, 'Binlik Deneme', 1500);
  await kartAc(page, eczam, 'Binlik Deneme');
  page.once('dialog', (d) => d.accept('1.000'));
  await page.locator('#mk-tahsilat').click();
  const onay = page.locator('.sayfa', { has: page.locator('#th-onayla') });
  await expect(onay).toContainText('1.000,00 TL');
  await expect(onay).toContainText('500,00 TL');
  expect(tahsilatlar(eczam, id)).toEqual([]);
  await kontrast(page, '.sayfa:has(#th-onayla)', 'tahsilat onayı');
  await onay.locator('#th-vazgec').click();
  expect(tahsilatlar(eczam, id)).toEqual([]);

  page.once('dialog', (d) => d.accept('12abc'));
  await page.locator('#mk-tahsilat').click();
  await expect(page.locator('.toast')).toContainText('Geçerli bir tutar girin');
  await expect(page.locator('#th-onayla')).toHaveCount(0);

  page.once('dialog', (d) => d.accept('1.250,50'));
  await page.locator('#mk-tahsilat').click();
  await expect(onay).toContainText('249,50 TL');
  const cevap = yanit(page, `/api/veresiye/${id}/tahsilat`);
  await page.locator('#th-onayla').click();
  expect((await cevap).status()).toBe(201);
  expect(tahsilatlar(eczam, id)).toEqual([1250.5]);
  expect(hatalar).toEqual([]);
});

test('telefondan tahsilat geri alınır; kapanmış kasa ve dönem kilidi nedeniyle reddi ekranda kalır', async ({ page, eczam }) => {
  const id = await borclu(page, eczam, 'Geri Deneme', 100);
  expect((await page.request.post(`${eczam.base}/api/veresiye/${id}/tahsilat`, { data: { tutar: 40, odeme_tipi: 'nakit' } })).status()).toBe(201);
  await kartAc(page, eczam, 'Geri Deneme');
  const dugme = page.locator('.perde [data-geri-al]');
  await expect(dugme).toHaveCount(1);
  expect((await dugme.boundingBox()).height).toBeGreaterThanOrEqual(44);

  expect((await page.request.post(eczam.base + '/api/kasa-kapanislari', { data: { nakit_sayilan: 40 } })).status()).toBe(201);
  await dugme.click();
  await expect(page.locator('.sayfa', { has: page.locator('#tg-onayla') })).toContainText('40,00 TL');
  let red = yanit(page, '/geri-al');
  await page.locator('#tg-onayla').click();
  expect((await red).status()).toBe(409);
  await expect(page.locator('#tg-mesaj')).toContainText('kasası kapatılmış');
  await kontrast(page, '.sayfa:has(#tg-onayla)', 'geri alma reddi');

  eczam.veritabani.prepare('DELETE FROM kasa_kapanislari').run();
  const geri = yanit(page, '/geri-al');
  await page.locator('#tg-onayla').click();
  expect((await geri).status()).toBe(201);
  await expect(page.locator('.perde .satir', { hasText: 'Tahsilat geri alma' })).toContainText('40,00');
  await expect(dugme).toHaveCount(0);
  await expect(page.locator('.perde .satir .rozet', { hasText: 'Geri alındı' })).toHaveCount(1);
});

test('kısmi teslim alınmış sipariş açık listededir ve kalan adet önerilir', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const ilac = db.prepare('SELECT id, ad FROM ilaclar ORDER BY id LIMIT 1').get();
  const tedarikci = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Deneme Kısmi Depo')").run().lastInsertRowid);
  const siparis = Number(db.prepare(`INSERT INTO siparisler (sube_id, tedarikci_id, durum) VALUES (${sube}, ?, 'kismi_teslim')`).run(tedarikci).lastInsertRowid);
  db.prepare('INSERT INTO siparis_kalemleri (siparis_id, ilac_id, ilac_adi, istenen_adet, teslim_alinan, tahmini_birim_fiyat) VALUES (?, ?, ?, 10, 6, 5)').run(siparis, ilac.id, ilac.ad);

  await page.goto(eczam.base + '/mobil/#/siparisler');
  const satir = page.locator(`#sp-liste [data-id="${siparis}"]`);
  await expect(satir).toContainText('Kısmi teslim');
  await satir.click();
  await expect(page.locator('.perde .satir', { hasText: ilac.ad })).toContainText('6 alındı · 4 kaldı');
  await kontrast(page, '.sayfa', 'sipariş kartı');
  await page.getByRole('link', { name: 'Mal kabul yap (teslim al)' }).click();
  await expect(page.locator(`#mk-liste [data-satir="${ilac.id}"] b`)).toHaveText('4');
});

async function satisEkle(page, eczam, sayi) {
  const db = eczam.veritabani;
  const ilac = db.prepare('SELECT id, ad FROM ilaclar ORDER BY id LIMIT 1').get();
  const idler = [];
  for (let i = 0; i < sayi; i++) {
    const id = Number(db.prepare(`INSERT INTO satislar (sube_id, toplam_tutar, odeme_tipi) VALUES (${sube}, ?, 'nakit')`).run(10 + i).lastInsertRowid);
    db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, 1, ?, ?)').run(id, ilac.id, ilac.ad, 10 + i, 10 + i);
    idler.push(id);
  }
  return idler;
}

test('iade: fiş numarasıyla eski satış açılır, bir günün satışları ve 20 üstü satış listelenir', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const [eski] = await satisEkle(page, eczam, 1);
  db.prepare("UPDATE satislar SET tarih = '2025-03-10 09:00:00' WHERE id = ?").run(eski);
  const yeni = await satisEkle(page, eczam, 25);

  await page.goto(eczam.base + '/mobil/#/iade');
  const satirlar = page.locator('#ia-liste button[data-id]');
  await expect(satirlar).toHaveCount(20);
  await expect(page.locator(`#ia-liste [data-id="${yeni[0]}"]`)).toHaveCount(0);
  await page.locator('#ia-daha').click();
  await expect(page.locator(`#ia-liste [data-id="${yeni[0]}"]`)).toHaveCount(1);
  await expect(page.locator(`#ia-liste [data-id="${eski}"]`)).toHaveCount(0);
  await kontrast(page, '#uygulama main', 'iade ekranı');

  await page.locator('#ia-gun').fill('2025-03-10');
  await expect(satirlar).toHaveCount(1);
  await expect(satirlar).toHaveAttribute('data-id', String(eski));

  await page.locator('#ia-fis').fill(String(eski));
  await page.locator('#ia-fis-bul').click();
  await expect(page.locator('.perde h2').first()).toContainText(`Satış #${eski}`);
  await page.locator('.perde #ia-kapat').click();
  await page.locator('#ia-fis').fill('999999');
  await page.locator('#ia-fis-bul').click();
  await expect(page.locator('.perde')).toContainText('Satış bulunamadı');
});

test('fatura, ürün ve sayım sayı alanlarında "1.000" bin olarak gider', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam, kdv_haric, kdv, para_birimi, belge_tipi, belge_turu)
    VALUES (${sube}, 'elle', 'okundu', 'Sayı Deposu', 'SAYI-1', '2026-12-10', 110, 100, 10, 'TRY', 'fatura', 'alis')`).run().lastInsertRowid);
  db.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim_fiyat, kdv_orani, tutar) VALUES (?, 1, 'Deneme kalemi', 1, 12.345, 10, 12.35)").run(id);

  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator(`[data-fatura="${id}"], [data-ft-kalem="${id}"]`).first().click();
  const kart = page.locator('.ft-kalem-kart', { hasText: 'Deneme kalemi' });
  await kart.locator('[data-duzenle]').click();
  const form = kart.locator('.ft-kalem-form');
  await expect(form.locator('[name=birim_fiyat]')).toHaveValue('12,345');
  await form.locator('[name=miktar]').fill('1.000');
  await form.locator('[name=tutar]').fill('12.345,00');
  await expect(form.locator('.sayi-okunan').first()).toContainText('1.000');
  await kontrast(page, '.ft-kalem-form', 'kalem formu');
  await form.getByRole('button', { name: 'Kaydet' }).click();
  await expect.poll(() => ({ ...db.prepare('SELECT miktar, birim_fiyat, tutar FROM fatura_kalemleri WHERE fatura_id = ?').get(id) }))
    .toEqual({ miktar: 1000, birim_fiyat: 12.345, tutar: 12345 });

  await page.getByRole('button', { name: 'Fatura bilgilerini değiştir' }).click();
  const baslik = page.locator('.ft-esle-pencere');
  await baslik.locator('[name=toplam]').fill('13.579,50');
  await baslik.getByRole('button', { name: 'Kaydet' }).click();
  await expect.poll(() => db.prepare('SELECT toplam FROM faturalar WHERE id = ?').get(id).toplam).toBe(13579.5);
});

test('İngilizce: yeni metinler çevrilir', async ({ page, eczam }) => {
  await page.addInitScript(() => globalThis.localStorage.setItem('eczanem:dil', 'en'));
  const id = await borclu(page, eczam, 'English Deneme', 1500);
  expect((await page.request.post(`${eczam.base}/api/veresiye/${id}/tahsilat`, { data: { tutar: 10, odeme_tipi: 'nakit' } })).status()).toBe(201);
  await page.goto(eczam.base + '/mobil/#/musteriler');
  await page.getByText('English Deneme').first().click();
  page.once('dialog', (d) => d.accept('1.000'));
  await page.locator('#mk-tahsilat').click();
  const onay = page.locator('.sayfa', { has: page.locator('#th-onayla') });
  for (const metin of ['Confirm collection', 'Amount read', 'Payment type', 'Debt now', 'Debt left']) await expect(onay).toContainText(metin);
  await onay.locator('#th-vazgec').click();
  await page.locator('.perde [data-geri-al]').click();
  const geri = page.locator('.sayfa', { has: page.locator('#tg-onayla') });
  await expect(geri).toContainText('Reverse this payment?');
  await expect(geri).not.toContainText('Tahsilat');
  expect((await page.request.post(eczam.base + '/api/kasa-kapanislari', { data: { nakit_sayilan: 10 } })).status()).toBe(201);
  await page.locator('#tg-onayla').click();
  await expect(page.locator('#tg-mesaj')).toContainText('has been closed');

  await page.goto(eczam.base + '/mobil/#/iade');
  await expect(page.locator('#uygulama')).toContainText('Receipt number');
  await expect(page.locator('#uygulama')).toContainText('Sales on one day');
  await expect(page.locator('#uygulama')).toContainText('Sales from the last 7 days. Pick the sale to refund.');
});
