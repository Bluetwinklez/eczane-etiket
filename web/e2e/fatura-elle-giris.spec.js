// Alis faturasi elle giris: barkod okutunca katalogdaki urun ve son alis bilgisi dolar, tutar ve KDV hesaplanir,
// ada gore katalog listesinden secilebilir, tedarikci secilince VKN dolar, toplamlar satirlardan doldurulur.
// Stoga alinmis fatura silinemez; yuklenen ama baska doneme dusen fatura icin listede uyari cikar.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test, expect, girisYap, menudenTikla, kutuDegeri, bolumunuAc } = require('./yardimcilar');

test('XML faturasındaki parti ve SKT webde görünür ve kaydederken korunur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const xml = readFileSync(join(__dirname, '..', 'tests', 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
  const yukle = await page.request.post(eczam.base + '/api/faturalar/xml', { data: xml, headers: { 'Content-Type': 'application/xml' } });
  expect(yukle.status()).toBe(201);
  const { id } = await yukle.json();
  await page.goto(eczam.base + '/#faturalar');
  if (new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 7) !== '2026-10') await page.locator('#fa-tarihsiz').click();
  await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
  await page.locator('#fa-onizleme-ac').click();
  const parti = page.locator('#fa-kalemler').getByText(/Parti L2610A.*SKT/);
  await expect(parti).toBeVisible();
  await (await bolumunuAc(page.locator('#fa-form [name="notlar"]'))).fill('Sentetik düzeltme');
  await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await expect(page.getByText('Fatura kaydedildi')).toBeVisible();
  await expect(parti).toBeVisible();
  const detay = await (await page.request.get(eczam.base + `/api/faturalar/${id}`)).json();
  expect(detay.kalemler[0]).toMatchObject({ parti_no: 'L2610A', skt: '2028-06-30' });
});

test('tedarikçi bilgisi yoksa mükerrer denetimi açıklanır ve onay kutusu istenmez', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const yanit = await page.request.post(eczam.base + '/api/faturalar/elle', { data: { fatura_no: 'DENEME-TEDARIKCI' } });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  eczam.veritabani.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, miktar, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Deneme ürün', 1, 20, 20, 0, 0)`).run(id);
  await page.goto(eczam.base + '/#faturalar');
  await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
  await page.locator('#fa-onizleme-ac').click();
  const kontrol = page.locator('#fa-kontrol');
  await expect(kontrol.getByText('Tedarikçi bilgisi boş; aynı fatura numarası denetlenemedi.')).toBeVisible();
  await expect(kontrol.locator('[data-kontrol="mukerrer"]')).toHaveCount(0);
});

test('fatura satırında aynı şubenin son alış maliyetine göre fiyat artışı görünür', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const urun = db.prepare("SELECT id, ad, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  const alim = db.prepare("INSERT INTO mal_kabulleri (sube_id, fatura_tarihi) VALUES (1, '2020-01-01')").run();
  db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, alis_fiyati, birim_maliyet) VALUES (?, ?, 1, 20, 20)')
    .run(Number(alim.lastInsertRowid), urun.id);
  const yanit = await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, birim_fiyat, tutar, kdv_orani, kdv_tutari, ilac_id)
    VALUES (?, 1, ?, ?, 1, 23.01, 23.01, 0, 0, ?)`).run(id, urun.ad, urun.barkod, urun.id);
  await page.goto(eczam.base + '/#faturalar');
  await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
  await page.locator('#fa-onizleme-ac').click();
  const rozet = page.getByText('Son alış farkı', { exact: true });
  await expect(rozet).toBeVisible();
  await expect(rozet).toHaveAttribute('title', /20,00 TL.*23,01 TL/);
});

test('fatura: elle giriste barkod, ada gore urun, otomatik tutar/KDV ve toplamlar', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  // Bir e-Fatura: son alis bilgisi ve tedarikci VKN'si buradan gelir (fatura tarihi 2026-10-03)
  const xml = readFileSync(join(__dirname, '..', 'tests', 'ornekler', 'e-fatura-ornek.xml'));
  const yukle = await page.request.post(eczam.base + '/api/faturalar/xml', { data: xml, headers: { 'Content-Type': 'application/xml' } });
  expect(yukle.status()).toBe(201);

  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#faturalar');
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
  // Bu ay yuklendi ama fatura tarihi Ekim: listede yok, uyari var; tarih suzgeci kaldirilinca gorunur
  const ekimDisi = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 7) !== '2026-10';
  if (ekimDisi) {
    await expect(page.locator('#fa-aralik-disi')).toContainText('başka bir döneme');
    await page.locator('#fa-tarihsiz').click();
    await expect(page.locator('tr[data-id]')).toHaveCount(1);
  }

  await page.locator('#fa-ekle > summary').click();
  await page.locator('#fa-elle').click();
  await expect(page.locator('#fa-form')).toBeVisible();
  // Tarih bugunle dolar
  await expect(page.locator('#fa-form [name=tarih]')).not.toHaveValue('');

  // Tedarikci listeden: VKN dolar
  await page.locator('#fa-form [name=tedarikci_ad]').fill('Selçuk Ecza Deposu Tic. A.Ş.');
  await page.locator('#fa-form [name=tedarikci_ad]').dispatchEvent('change');
  await expect(page.locator('#fa-form [name=tedarikci_vkn]')).toHaveValue('4560012345');

  // 1. satir: barkod okut (Enter) -> ad, fiyat, iskonto, KDV dolar; miktar yazilinca tutar ve KDV hesaplanir
  const satir1 = page.locator('#fa-kalemler tbody tr').nth(0);
  await satir1.locator('[data-a=barkod]').fill('8699504010012');
  await satir1.locator('[data-a=barkod]').press('Enter');
  await expect(satir1.locator('[data-a=urun_adi]')).toHaveValue('Parol 500mg 20 Tablet');
  await kutuDegeri(satir1.locator('[data-a=birim_fiyat]'), '15.5');
  await expect(satir1.locator('[data-a=kdv_orani]')).toHaveValue('10');
  await expect(satir1.locator('[data-a=miktar]')).toBeFocused();
  await page.keyboard.type('10');
  await kutuDegeri(satir1.locator('[data-a=tutar]'), '150'); // 10 x 15,5 x (1 - %3,2258): net birim 15,00
  await kutuDegeri(satir1.locator('[data-a=kdv_tutari]'), '15');

  // Elle yazilan tutar ezilmez
  await satir1.locator('[data-a=tutar]').fill('150');
  await satir1.locator('[data-a=miktar]').fill('11');
  await kutuDegeri(satir1.locator('[data-a=tutar]'), '150');

  // 2. satir: ada gore katalog aramasi, listeden secilince bilgiler dolar
  await page.keyboard.press('Alt+n');
  const satir2 = page.locator('#fa-kalemler tbody tr').nth(1);
  await satir2.locator('[data-a=urun_adi]').pressSequentially('nurof');
  await expect(page.locator('#fa-urun-listesi option')).toHaveCount(1);
  const ad = await page.locator('#fa-urun-listesi option').first().getAttribute('value');
  await satir2.locator('[data-a=urun_adi]').fill(ad);
  await kutuDegeri(satir2.locator('[data-a=birim_fiyat]'), '27');
  await expect(satir2).toHaveAttribute('data-ilac', /\d+/);
  await satir2.locator('[data-a=miktar]').fill('2');
  await kutuDegeri(satir2.locator('[data-a=tutar]'), '54');
  await kutuDegeri(satir2.locator('[data-a=kdv_tutari]'), '5.4');

  // Toplamlar satirlardan: 150 + 54 = 204; KDV 15 + 5,4 = 20,4
  await page.locator('#fa-toplam-doldur').click();
  await kutuDegeri(page.locator('#fa-form [name=kdv_haric]'), '204');
  await kutuDegeri(page.locator('#fa-form [name=kdv]'), '20.4');
  await kutuDegeri(page.locator('#fa-form [name=toplam]'), '224.4');

  await page.locator('#fa-form button[type=submit]:not([data-onay])').click();
  await expect(page.locator('.toast', { hasText: 'Fatura kaydedildi' })).toBeVisible();
  const id = eczam.veritabani.prepare("SELECT MAX(id) AS id FROM faturalar WHERE kaynak = 'elle'").get().id;
  const kalemler = eczam.veritabani.prepare('SELECT urun_adi, barkod, miktar, tutar, kdv_tutari, ilac_id FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(id);
  expect(kalemler).toHaveLength(2);
  expect(kalemler[0]).toMatchObject({ barkod: '8699504010012', miktar: 11, tutar: 150 });
  expect(kalemler[1].ilac_id).toBeTruthy();
  expect(eczam.veritabani.prepare('SELECT tedarikci_vkn, toplam FROM faturalar WHERE id = ?').get(id)).toEqual({ tedarikci_vkn: '4560012345', toplam: 224.4 });
  expect(hatalar).toEqual([]);
});

test('fatura onay listesi bir kuruş farkı bilgi olarak gösterir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const yanit = await page.request.post(eczam.base + '/api/faturalar/elle', {
    data: { tedarikci_ad: 'Deneme Depo', fatura_no: 'KURUS-E2E-ONAY', toplam: 20.01 }
  });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  eczam.veritabani.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, miktar, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Deneme ürün', 1, 20, 20, 0, 0)`).run(id);
  await page.goto(eczam.base + '/#faturalar');
  await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
  await page.locator('#fa-onizleme-ac').click();
  const kontrol = page.locator('#fa-kontrol');
  await expect(kontrol.getByText('Tutar farkı yuvarlama payı içinde.')).toBeVisible();
  await expect(kontrol.getByText(/Genel toplam:.*fark -0,01/)).toBeVisible();
  await expect(kontrol.locator('[data-kontrol="toplam"]')).toHaveCount(0);
});

test('fatura düzenleme formu kayıt sürerken ikinci PUT başlatmaz, başarısız olunca açılır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const urun = db.prepare("SELECT id, ad, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  const bugun = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const yanit = await page.request.post(eczam.base + '/api/faturalar/elle', {
    data: { tedarikci_ad: 'Deneme Depo', fatura_no: 'CIFT-KAYDET-1', tarih: bugun, kdv_haric: 20, kdv: 0, toplam: 20 }
  });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, birim_fiyat, tutar, kdv_orani, kdv_tutari, ilac_id)
    VALUES (?, 1, ?, ?, 1, 20, 20, 0, 0, ?)`).run(id, urun.ad, urun.barkod, urun.id);

  let putSayisi = 0;
  let ilkPutBasladiCoz;
  const ilkPutBasladi = new Promise((r) => { ilkPutBasladiCoz = r; });
  let ilkPutBirak;
  const ilkPutBekle = new Promise((r) => { ilkPutBirak = r; });
  let ikinciPutBasladiCoz;
  const ikinciPutBasladi = new Promise((r) => { ikinciPutBasladiCoz = r; });
  let ikinciPutBirak;
  const ikinciPutBekle = new Promise((r) => { ikinciPutBirak = r; });

  await page.route(`**/api/faturalar/${id}`, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    putSayisi += 1;
    if (putSayisi === 1) {
      ilkPutBasladiCoz();
      await ilkPutBekle;
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Sentetik kayıt hatası' })
      });
    }
    if (putSayisi === 2) {
      ikinciPutBasladiCoz();
      await ikinciPutBekle;
    }
    return route.continue();
  });

  await page.goto(eczam.base + '/#faturalar');
  await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
  await page.locator('#fa-onizleme-ac').click();
  await expect(page.locator('#fa-kontrol')).not.toContainText('hazırlanıyor');
  const acikKontroller = page.locator('#fa-kontrol [data-kontrol]:not(:checked)');
  while (await acikKontroller.count()) await acikKontroller.first().check();

  const form = page.locator('#fa-form');
  const kaydetBtn = form.locator('button[type=submit]:not([data-onay])');
  const onayBtn = form.locator('#fa-onayla');
  const notlar = await bolumunuAc(form.locator('[name="notlar"]'));
  await expect(kaydetBtn).toBeEnabled();
  await expect(onayBtn).toBeEnabled();

  await notlar.fill('Kaydedilecek not');
  await kaydetBtn.click();
  await ilkPutBasladi;

  await expect(form).toHaveAttribute('aria-busy', 'true');
  await expect(kaydetBtn).toBeDisabled();
  await expect(kaydetBtn).toHaveText('Kaydediliyor…');
  await expect(onayBtn).toBeDisabled();
  await expect(notlar).toBeDisabled();

  await page.keyboard.press('Control+s');
  await page.keyboard.press('Control+Enter');
  await form.evaluate((el) => el.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(putSayisi).toBe(1);

  ilkPutBirak();
  await expect(page.locator('.toast', { hasText: 'Sentetik kayıt hatası' })).toBeVisible();
  await expect(form).not.toHaveAttribute('aria-busy', 'true');
  await expect(kaydetBtn).toBeEnabled();
  await expect(kaydetBtn).toHaveText('Kaydet');
  await expect(onayBtn).toBeEnabled();
  await expect(onayBtn).toHaveText('Kaydet ve onayla');
  await expect(notlar).toBeEnabled();
  await expect(notlar).toHaveValue('Kaydedilecek not');

  await onayBtn.click();
  await ikinciPutBasladi;
  expect(putSayisi).toBe(2);
  await expect(form).toHaveAttribute('aria-busy', 'true');
  await expect(kaydetBtn).toBeDisabled();
  await expect(onayBtn).toBeDisabled();
  await expect(onayBtn).toHaveText('Onaylanıyor…');
  await page.keyboard.press('Control+s');
  expect(putSayisi).toBe(2);

  ikinciPutBirak();
  await expect(page.locator('.toast', { hasText: 'Fatura onaylandı' })).toBeVisible();
  expect(db.prepare('SELECT notlar, durum FROM faturalar WHERE id = ?').get(id)).toEqual({
    notlar: 'Kaydedilecek not',
    durum: 'onaylandi'
  });
  expect(hatalar).toEqual([]);
});

test('başka faturaya geçildikten sonra eski PUT yanıtı yeni formu yeniden çizmez', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const bugun = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const rA = await page.request.post(eczam.base + '/api/faturalar/elle', {
    data: { tedarikci_ad: 'Depo A', fatura_no: 'STALE-A', tarih: bugun, notlar: 'Eski A' }
  });
  const rB = await page.request.post(eczam.base + '/api/faturalar/elle', {
    data: { tedarikci_ad: 'Depo B', fatura_no: 'STALE-B', tarih: bugun, notlar: 'İlk B' }
  });
  expect(rA.status()).toBe(201);
  expect(rB.status()).toBe(201);
  const { id: idA } = await rA.json();
  const { id: idB } = await rB.json();

  let putABasladiCoz;
  const putABasladi = new Promise((r) => { putABasladiCoz = r; });
  let putABirak;
  const putABekle = new Promise((r) => { putABirak = r; });

  await page.route(`**/api/faturalar/${idA}`, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    putABasladiCoz();
    await putABekle;
    return route.continue();
  });

  await page.goto(eczam.base + '/#faturalar');
  await page.locator(`#fa-liste-kart tbody tr[data-id="${idA}"]`).click();
  await page.locator('#fa-onizleme-ac').click();
  await expect(page.locator('#fa-form [name="fatura_no"]')).toHaveValue('STALE-A');

  const putAYaniti = page.waitForResponse((res) => res.request().method() === 'PUT' && res.url().endsWith(`/api/faturalar/${idA}`));
  await page.locator('#fa-form [name="notlar"]').fill('Güncel A');
  await page.locator('#fa-form button[type=submit]:not([data-onay])').click();
  await putABasladi;

  await page.locator('#fa-geri').click();
  await page.locator(`#fa-liste-kart tbody tr[data-id="${idB}"]`).click();
  await page.locator('#fa-onizleme-ac').click();
  await expect(page.locator('#fa-form [name="fatura_no"]')).toHaveValue('STALE-B');
  await page.locator('#fa-form [name="notlar"]').fill('Yeni B yazılıyor');

  let yenidenCizimGet = 0;
  page.on('request', (req) => {
    if (req.method() === 'GET' && /\/api\/faturalar\/\d+$/.test(req.url())) yenidenCizimGet += 1;
  });

  putABirak();
  await putAYaniti;
  await page.evaluate(() => new Promise((r) => setTimeout(r, 50)));

  expect(yenidenCizimGet).toBe(0);
  await expect(page.locator('#fa-form [name="fatura_no"]')).toHaveValue('STALE-B');
  await expect(page.locator('#fa-form [name="notlar"]')).toHaveValue('Yeni B yazılıyor');
  expect(eczam.veritabani.prepare('SELECT notlar FROM faturalar WHERE id = ?').get(idA)).toEqual({ notlar: 'Güncel A' });
  expect(hatalar).toEqual([]);
});

test('fatura kalem birleştirme farklı ürün veya uyumsuz koşulları engeller ve satırları değiştirmez', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const bugun = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const yanit = await page.request.post(eczam.base + '/api/faturalar/elle', {
    data: { tedarikci_ad: 'Sentetik Depo', fatura_no: 'BIRLESTIR-ENGEL-1', tarih: bugun }
  });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  const ekle = eczam.veritabani.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, barkod, miktar, mf, birim, birim_fiyat, iskonto_orani, kdv_orani, kdv_tutari, tutar, parti_no, skt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  ekle.run(id, 1, 'Sentetik Ürün A', '8690000000001', 4, 1, 'Kutu', 25, 5, 10, 9.5, 95, 'P-100', '2028-06-30');
  ekle.run(id, 2, 'Sentetik Ürün B', '8690000000002', 2, 0, 'Kutu', 25, 5, 10, 4.75, 47.5, 'P-100', '2028-06-30');
  ekle.run(id, 3, 'Sentetik Ürün B', '8690000000002', 3, 0, 'Adet', 30, 10, 20, 16.2, 81, 'P-200', '2029-01-31');

  await page.goto(eczam.base + '/#faturalar');
  await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
  await page.locator('#fa-onizleme-ac').click();

  const satirlar = page.locator('#fa-kalemler tbody tr');
  const ozet = page.locator('#fa-ozet');
  await expect(satirlar).toHaveCount(3);
  const ilkOzet = await ozet.textContent();

  // Farklı ürün / barkod üst satıra birleştirilemez
  const satir1 = satirlar.nth(0);
  const satir2 = satirlar.nth(1);
  const satir3 = satirlar.nth(2);
  await menudenTikla(satir2.locator('[data-birlestir]'));
  await expect(page.locator('.toast', { hasText: /Farklı ürünler birleştirilemez/ })).toBeVisible();
  await expect(satirlar).toHaveCount(3);
  await expect(satir1.locator('[data-a=urun_adi]')).toHaveValue('Sentetik Ürün A');
  await expect(satir1.locator('[data-a=miktar]')).toHaveValue('4');
  await kutuDegeri(satir1.locator('[data-a=tutar]'), '95');
  await expect(satir2.locator('[data-a=urun_adi]')).toHaveValue('Sentetik Ürün B');
  await expect(satir2.locator('[data-a=miktar]')).toHaveValue('2');
  await kutuDegeri(satir2.locator('[data-a=tutar]'), '47.5');
  await expect(ozet).toHaveText(ilkOzet);

  // Aynı ürün ama birim, birim fiyat, iskonto, KDV ve parti/SKT uyumsuz
  await menudenTikla(satir3.locator('[data-birlestir]'));
  await expect(page.locator('.toast', { hasText: /Satırlar birleştirilemez:.*birim.*birim fiyat.*iskonto.*KDV oranı.*parti\/SKT/ })).toBeVisible();
  await expect(satirlar).toHaveCount(3);
  await expect(satir2.locator('[data-a=miktar]')).toHaveValue('2');
  await kutuDegeri(satir2.locator('[data-a=tutar]'), '47.5');
  await expect(satir3.locator('[data-a=miktar]')).toHaveValue('3');
  await kutuDegeri(satir3.locator('[data-a=tutar]'), '81');
  await expect(ozet).toHaveText(ilkOzet);

  // Ticari koşullar eşitlense bile farklı parti/SKT birleştirmeyi engeller
  await satir3.locator('[data-a=birim]').fill('Kutu');
  await satir3.locator('[data-a=birim_fiyat]').fill('25');
  await satir3.locator('[data-a=iskonto_orani]').fill('5');
  await satir3.locator('[data-a=kdv_orani]').fill('10');
  await menudenTikla(satir3.locator('[data-birlestir]'));
  await expect(page.locator('.toast', { hasText: /Satırlar birleştirilemez: parti\/SKT farklı/ })).toBeVisible();
  await expect(satirlar).toHaveCount(3);
  await expect(satir2.locator('[data-a=miktar]')).toHaveValue('2');
  await expect(satir3.locator('[data-a=miktar]')).toHaveValue('3');
  expect(hatalar).toEqual([]);
});

test('fatura kalemini böl ve sonra birleştir tutar toplamını ve odak geçişini korur', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const bugun = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const yanit = await page.request.post(eczam.base + '/api/faturalar/elle', {
    data: { tedarikci_ad: 'Sentetik Depo', fatura_no: 'BOL-BIRLESTIR-1', tarih: bugun }
  });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  eczam.veritabani.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, barkod, miktar, mf, birim, birim_fiyat, iskonto_orani, kdv_orani, kdv_tutari, tutar, parti_no, skt)
    VALUES (?, 1, 'Sentetik Tablet 500mg', '8690000000099', 5, 1, 'Kutu', 20, 5, 10, 9.5, 95, 'L-99', '2028-12-31')`).run(id);

  await page.goto(eczam.base + '/#faturalar');
  await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
  await page.locator('#fa-onizleme-ac').click();

  const satirlar = page.locator('#fa-kalemler tbody tr');
  const ozet = page.locator('#fa-ozet');
  await expect(satirlar).toHaveCount(1);
  const ilkOzet = await ozet.textContent();

  // Böl: iki satıra ayrılır, toplamlar korunur, odak yeni alt satırın miktar alanına geçer
  await menudenTikla(satirlar.nth(0).locator('[data-bol]'));
  await expect(satirlar).toHaveCount(2);
  await expect(satirlar.nth(0).locator('[data-a=miktar]')).toHaveValue('3');
  await expect(satirlar.nth(0).locator('[data-a=mf]')).toHaveValue('1');
  await kutuDegeri(satirlar.nth(0).locator('[data-a=tutar]'), '57');
  await kutuDegeri(satirlar.nth(0).locator('[data-a=kdv_tutari]'), '5.7');
  await expect(satirlar.nth(1).locator('[data-a=miktar]')).toHaveValue('2');
  await expect(satirlar.nth(1).locator('[data-a=mf]')).toHaveValue('0');
  await kutuDegeri(satirlar.nth(1).locator('[data-a=tutar]'), '38');
  await kutuDegeri(satirlar.nth(1).locator('[data-a=kdv_tutari]'), '3.8');
  await expect(satirlar.nth(1)).toHaveAttribute('data-parti', 'L-99');
  await expect(satirlar.nth(1)).toHaveAttribute('data-skt', '2028-12-31');
  await expect(ozet).toHaveText(ilkOzet);
  await expect(satirlar.nth(1).locator('[data-a=miktar]')).toBeFocused();

  // Sonra birleştir: tek satırda eski değerler ve toplam geri gelir, odak üst satırın miktar alanına geçer
  await menudenTikla(satirlar.nth(1).locator('[data-birlestir]'));
  await expect(satirlar).toHaveCount(1);
  await expect(satirlar.nth(0).locator('[data-a=miktar]')).toHaveValue('5');
  await expect(satirlar.nth(0).locator('[data-a=mf]')).toHaveValue('1');
  await kutuDegeri(satirlar.nth(0).locator('[data-a=tutar]'), '95');
  await kutuDegeri(satirlar.nth(0).locator('[data-a=kdv_tutari]'), '9.5');
  await expect(ozet).toHaveText(ilkOzet);
  await expect(satirlar.nth(0).locator('[data-a=miktar]')).toBeFocused();
  await expect(satirlar.nth(0)).toHaveClass(/fa-secili/);
  expect(hatalar).toEqual([]);
});

test('elle girişte mükerrer reddedilince çakışan fatura bağlantısıyla yazılır; yalnız boş taslak düğmeyle silinir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const bugun = db.prepare("SELECT date('now', '+3 hours') AS g").get().g;
  const asil = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam, para_birimi)
    VALUES (1, 'elle', 'onaylandi', 'Sentetik Mükerrer Deposu', 'FAB-ELLE-0003', ?, 120, 'TRY')`).run(bugun).lastInsertRowid);
  const sayi = () => db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n;
  const yaz = async () => {
    const form = page.locator('#fa-form');
    await form.locator('[name=fatura_no]').fill('fab-elle-0003');
    await (await bolumunuAc(form.locator('[name=tarih]'))).fill(bugun);
    await (await bolumunuAc(form.locator('[name=toplam]'))).fill('120');
    await form.getByRole('button', { name: 'Kaydet', exact: true }).click();
  };
  const kutu = page.locator('#fa-cakisma');
  const baglanti = kutu.getByRole('link', { name: /FAB-ELLE-0003 · \d{2}\.\d{2}\.\d{4}/ });

  // Silinen taslağın numarası yeniden verilebilir: aynı adres yeniden yüklensin diye önce boş sayfaya geçilir
  const ac = async (id) => {
    await page.goto('about:blank');
    await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  };

  // Yeni formda kayıt açılmaz: bağlantı görünür, silinecek taslak yoktur, yazılanlar durur
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('#fa-ekle > summary').click();
  await page.locator('#fa-elle').click();
  await expect(page.locator('#fa-form [name=tedarikci_ad]')).toBeFocused();
  await yaz();
  await expect(baglanti).toBeVisible();
  await expect(kutu.getByRole('button', { name: 'Taslağı sil' })).toHaveCount(0);
  await expect(page.locator('#fa-form [name=fatura_no]')).toHaveValue('fab-elle-0003');
  expect(sayi()).toBe(1);

  // Listede kalmış boş taslak: silme önerilir ama basılmadan silinmez
  const { id } = await (await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} })).json();
  await ac(id);
  if (await page.locator('#fa-elle-gir').count()) await page.locator('#fa-elle-gir').click();
  await yaz();
  await expect(baglanti).toBeVisible();
  expect(sayi()).toBe(2);
  await kutu.getByRole('button', { name: 'Taslağı sil' }).click();
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
  expect(db.prepare('SELECT id FROM faturalar ORDER BY id').all().map((x) => x.id)).toEqual([asil]);

  // İçine bir şey kaydedilmiş taslakta silme önerilmez
  const dolu = await (await page.request.post(eczam.base + '/api/faturalar/elle', { data: { tedarikci_ad: 'Sentetik Mükerrer Deposu' } })).json();
  await ac(dolu.id);
  if (await page.locator('#fa-elle-gir').count()) await page.locator('#fa-elle-gir').click();
  await yaz();
  await expect(baglanti).toBeVisible();
  await expect(kutu.getByRole('button', { name: 'Taslağı sil' })).toHaveCount(0);
  await baglanti.click();
  await page.getByRole('button', { name: 'Kaydetmeden aç' }).click();
  await expect(page.locator('#fa-form [name=fatura_no]')).toHaveValue('FAB-ELLE-0003');

  // Başka şubedeki aynı belge çakışma sayılmaz ve yanıtta görünmez
  db.prepare("INSERT OR IGNORE INTO subeler (id, ad) VALUES (2, 'Sentetik Şube')").run();
  db.prepare('UPDATE faturalar SET sube_id = 2 WHERE id = ?').run(asil);
  const yeni = await (await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} })).json();
  const r = await page.request.put(`${eczam.base}/api/faturalar/${yeni.id}`, { data: { fatura_no: 'FAB-ELLE-0003', tarih: bugun, toplam: 120, onayla: false, revizyon: yeni.revizyon } });
  expect(r.status(), await r.text()).toBe(200);
});
