// Birim yazmayan fatura onaylanırken bir kez "Miktarlar kutu mu?" sorulur; bekleyen faturada aynı iş tek düğmeyle yapılır.
const { test, expect, girisYap } = require('./yardimcilar');
const { faturaEkle, durumu } = require('./birim-yardimci');

const SORU = 'Faturada birim yazmıyor. Miktarlar kutu mu?';

test('ayrıntıda onay bir kez sorar: vazgeçince bir şey değişmez, "Evet" onaylayıp stoğa alır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const f = faturaEkle(db, 'BRS-2001');
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${f.id}`);
  await page.locator('#fa-stok-sec').check();
  await page.locator('#fa-onayla').click();
  const pencere = page.locator('.modal', { hasText: SORU });
  await expect(pencere).toBeVisible();
  await pencere.getByRole('button', { name: 'Vazgeç' }).click();
  expect(durumu(db, f)).toEqual({ durum: 'okundu', birim: null, stok: 0 });
  await page.locator('#fa-onayla').click();
  await pencere.getByRole('button', { name: 'Evet, hepsi kutu' }).click();
  await expect(page.getByText('Bu fatura stoğa alındı')).toBeVisible();
  expect(durumu(db, f)).toEqual({ durum: 'onaylandi', birim: 'KUTU', stok: 3 });
});

test('"Hayır" bugünkü gibi bekletir; ayrıntıdaki düğme tek tıkla stoğa alır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const f = faturaEkle(db, 'BRS-2002');
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${f.id}`);
  await page.locator('#fa-stok-sec').check();
  await page.locator('#fa-onayla').click();
  await page.locator('.modal', { hasText: SORU }).getByRole('button', { name: 'Hayır, kendim yazacağım' }).click();
  const neden = page.locator('#fa-stok-nedeni');
  await expect(neden).toContainText('1. satırın birimi boş');
  expect(durumu(db, f)).toEqual({ durum: 'onaylandi', birim: null, stok: 0 });
  await neden.getByRole('button', { name: 'Evet, hepsi kutu' }).click();
  await expect(page.getByText('Bu fatura stoğa alındı')).toBeVisible();
  expect(durumu(db, f)).toEqual({ durum: 'onaylandi', birim: 'KUTU', stok: 3 });
});

test('yan panelde bekleyen fatura tek tıkla stoğa girer', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const f = faturaEkle(db, 'BRS-2003', 'onaylandi');
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar`);
  const satir = page.locator(`#fa-liste-kart tr[data-id="${f.id}"]`);
  await expect(satir).toContainText('Stoğa alınmadı: birim eksik');
  await satir.locator('.fa-fatura-sec').click();
  await page.locator('.fa-panel-neden').getByRole('button', { name: 'Evet, hepsi kutu' }).click();
  await expect(satir).toContainText('Stokta');
  await expect(page.locator('.fa-panel-neden')).toHaveCount(0);
  expect(durumu(db, f)).toEqual({ durum: 'onaylandi', birim: 'KUTU', stok: 3 });
});

test('toplu onay bütün seçim için bir kez sorar', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const secim = [faturaEkle(db, 'BRS-2004'), faturaEkle(db, 'BRS-2005')];
  db.prepare("UPDATE faturalar SET tarih = date('now', '+3 hours', '-2 day') WHERE id = ?").run(secim[1].id); // aynı gün ve tutarda iki fatura toplu onayda ayrıca sorulur
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar`);
  await page.locator('#fa-sec').click();
  for (const f of secim) await page.locator(`[data-toplu="${f.id}"]`).check();
  await page.locator('#fa-secim-stok').check();
  await page.locator('#fa-secim-onayla').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Onayla' }).click();
  await page.getByRole('alertdialog', { name: 'Birim yazmıyor' }).getByRole('button', { name: 'Evet, hepsi kutu' }).click();
  await expect(page.locator('.fa-secim-sonuc [data-sonuc=stok]')).toHaveCount(2);
  for (const f of secim) expect(durumu(db, f)).toEqual({ durum: 'onaylandi', birim: 'KUTU', stok: 3 });
});
