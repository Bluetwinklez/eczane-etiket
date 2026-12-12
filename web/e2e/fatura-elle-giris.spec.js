// Alis faturasi elle giris: barkod okutunca katalogdaki urun ve son alis bilgisi dolar, tutar ve KDV hesaplanir,
// ada gore katalog listesinden secilebilir, tedarikci secilince VKN dolar, toplamlar satirlardan doldurulur.
// Stoga alinmis fatura silinemez; yuklenen ama baska doneme dusen fatura icin listede uyari cikar.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test, expect, girisYap } = require('./yardimcilar');

test('XML faturasındaki parti ve SKT webde görünür ve kaydederken korunur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const xml = readFileSync(join(__dirname, '..', 'tests', 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
  const yukle = await page.request.post(eczam.base + '/api/faturalar/xml', { data: xml, headers: { 'Content-Type': 'application/xml' } });
  expect(yukle.status()).toBe(201);
  const { id } = await yukle.json();
  await page.goto(eczam.base + '/#faturalar');
  if (new Date().toISOString().slice(0, 7) !== '2026-10') await page.locator('#fa-tarihsiz').click();
  await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
  const parti = page.locator('#fa-kalemler').getByText(/Parti L2610A.*SKT/);
  await expect(parti).toBeVisible();
  await page.locator('#fa-form [name="notlar"]').fill('Sentetik düzeltme');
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
  const ekimDisi = new Date().toISOString().slice(0, 7) !== '2026-10';
  if (ekimDisi) {
    await expect(page.locator('#fa-aralik-disi')).toContainText('başka bir döneme');
    await page.locator('#fa-tarihsiz').click();
    await expect(page.locator('tr[data-id]')).toHaveCount(1);
  }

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
  await expect(satir1.locator('[data-a=birim_fiyat]')).toHaveValue('15.5');
  await expect(satir1.locator('[data-a=kdv_orani]')).toHaveValue('10');
  await expect(satir1.locator('[data-a=miktar]')).toBeFocused();
  await page.keyboard.type('10');
  await expect(satir1.locator('[data-a=tutar]')).toHaveValue('149.99'); // 10 x 15,5 x (1 - %3,23)
  await expect(satir1.locator('[data-a=kdv_tutari]')).toHaveValue('15');

  // Elle yazilan tutar ezilmez
  await satir1.locator('[data-a=tutar]').fill('150');
  await satir1.locator('[data-a=miktar]').fill('11');
  await expect(satir1.locator('[data-a=tutar]')).toHaveValue('150');

  // 2. satir: ada gore katalog aramasi, listeden secilince bilgiler dolar
  await page.keyboard.press('Alt+n');
  const satir2 = page.locator('#fa-kalemler tbody tr').nth(1);
  await satir2.locator('[data-a=urun_adi]').pressSequentially('nurof');
  await expect(page.locator('#fa-urun-listesi option')).toHaveCount(1);
  const ad = await page.locator('#fa-urun-listesi option').first().getAttribute('value');
  await satir2.locator('[data-a=urun_adi]').fill(ad);
  await expect(satir2.locator('[data-a=birim_fiyat]')).toHaveValue('27');
  await expect(satir2).toHaveAttribute('data-ilac', /\d+/);
  await satir2.locator('[data-a=miktar]').fill('2');
  await expect(satir2.locator('[data-a=tutar]')).toHaveValue('54');
  await expect(satir2.locator('[data-a=kdv_tutari]')).toHaveValue('5.4');

  // Toplamlar satirlardan: 150 + 54 = 204; KDV 15 + 5,4 = 20,4
  await page.locator('#fa-toplam-doldur').click();
  await expect(page.locator('#fa-form [name=kdv_haric]')).toHaveValue('204');
  await expect(page.locator('#fa-form [name=kdv]')).toHaveValue('20.4');
  await expect(page.locator('#fa-form [name=toplam]')).toHaveValue('224.4');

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
  const kontrol = page.locator('#fa-kontrol');
  await expect(kontrol.getByText('Tutar farkı yuvarlama payı içinde.')).toBeVisible();
  await expect(kontrol.getByText(/Genel toplam:.*fark -0\.01/)).toBeVisible();
  await expect(kontrol.locator('[data-kontrol="toplam"]')).toHaveCount(0);
});
