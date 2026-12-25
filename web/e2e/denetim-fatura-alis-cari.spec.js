// Denetim bulgulari (paket 83): alis ozeti kimligi, MF dahil birim maliyet onizlemesi,
// tedarikci cari borcu asan odeme onayi, onaysiz Stoga al dugmesi ve Yapay zeka yazimi.
const { test, expect, girisYap } = require('./yardimcilar');

test('Bulgu 1 ve 6: Ay Sonu Alış Özeti kimliği okunur; Faturalar ve Sistem yapay zekâ metni tutarlı', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const onceki = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(eczam.base + '/#raporlar?tip=alis-ozeti');
    const kimlik = page.locator('#fa-rapor-kimlik code');
    await expect(kimlik).toBeVisible();
    const kimlikMetni = await kimlik.textContent();
    expect(kimlikMetni).toMatch(/^AAR-/);
    expect(kimlikMetni).not.toContain('[object Object]');

    await page.goto(eczam.base + '/#faturalar');
    await expect(page.locator('#fa-liste-kart')).toBeVisible();
    await expect(page.locator('#content')).not.toContainText(/ortam değişkeni|Yapay Zeka/);

    await page.goto(eczam.base + '/#sistem');
    const aiKart = page.locator('#ai-kart h3');
    await expect(aiKart).toContainText('Yapay zekâ bağlantısı');
    await expect(aiKart).not.toContainText('Yapay Zeka');
    await expect(page.locator('#ai-kart')).toContainText('unucu ortam değişkeni');
  } finally {
    if (onceki === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = onceki;
  }
});

test('Bulgu 2, 3 ve 5: onaysız faturada Stoğa al pasif, onay sonrası önizlemede MF dahil birim maliyet görünür', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const parol = db.prepare("SELECT id, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();

  const olustur = await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} });
  const faturaId = (await olustur.json()).id;
  await page.request.put(`${eczam.base}/api/faturalar/${faturaId}`, {
    data: {
      tedarikci_ad: 'Deneme MF Deposu',
      fatura_no: 'MF-ONIZLE-1',
      tarih: '2026-12-10',
      kdv_haric: 150,
      kdv: 15,
      toplam: 165,
      kalemler: [
        { urun_adi: 'PAROL 500 MG', barkod: parol.barkod, miktar: 10, mf: 1, birim_fiyat: 15, kdv_orani: 10, kdv_tutari: 15, tutar: 150 }
      ]
    }
  });

  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + `/#faturalar?fatura=${faturaId}`);

  // Bulgu 5: onaysızken Stoğa al pasif ve title ipucu var
  const stokBtn = page.locator('#fa-stok');
  await expect(stokBtn).toBeDisabled();
  await expect(stokBtn).toHaveAttribute('title', 'Önce faturayı onaylayın');

  // Bulgu 2: kontrol listesinde Türkçe sayı ve yön ifadesi
  await expect(page.locator('#fa-kontrol')).toContainText('15,50 TL → 15,00 TL (−%3,23 düştü)');

  // Onayla -> Stoğa al etkinleşir
  for (const kutu of await page.locator('#fa-kontrol [data-kontrol]:not(:disabled)').all()) {
    if (!(await kutu.isChecked())) await kutu.check();
  }
  await page.locator('#fa-onayla').click();
  await expect(stokBtn).toBeEnabled();

  // Bulgu 3: Mal Kabul önizlemesinde MF dahil birim maliyet sütunu ve tutarlı yüzde
  await stokBtn.click();
  await expect(page).toHaveURL(/#mal-kabul$/);
  await expect(page.locator('.modal th', { hasText: 'MF dahil birim maliyet' })).toBeVisible();
  await expect(page.locator('.modal .ef-maliyet').first()).toContainText('15,00');
  await expect(page.locator('.modal .ef-degisim').first()).toContainText('▼ %3,23');
});

test('Bulgu 4: borcu aşan cari ödemede onay sorulur ve onaylanınca açık fatura kapanır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const tRes = await page.request.post(eczam.base + '/api/tedarikciler', { data: { firma_adi: 'Deneme Onay Deposu' } });
  const ted = await tRes.json();
  await page.request.post(`${eczam.base}/api/tedarikciler/${ted.id}/hareketler`, {
    data: { tip: 'fatura', tutar: 321.4, belge_no: 'DNM-321', vade_tarihi: '2026-11-15' }
  });

  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#tedarikciler');
  const satir = page.locator('#tedarikci-tbody tr', { hasText: 'Deneme Onay Deposu' });
  await satir.getByRole('button', { name: 'Cari Hesap' }).click();
  await expect(page.locator('#cari-form')).toBeVisible();

  await page.locator('#cari-form input[name="tutar"]').fill('1000');
  await page.locator('#cari-form button[type="submit"]').click();

  // Onay penceresi görünmeli ve vazgeçince kayıt yapılmamalı
  const onayPencere = page.getByRole('alertdialog');
  await expect(onayPencere).toContainText('açık borcu');
  await expect(onayPencere).toContainText('avansı olarak kaydedilecek');
  await onayPencere.getByRole('button', { name: 'Vazgeç' }).click();

  let cari = await (await page.request.get(`${eczam.base}/api/tedarikciler/${ted.id}/cari`)).json();
  expect(cari.acik_faturalar.length).toBe(1);

  // Tekrar gönderip onayla -> açık fatura kapanır, artan avans kalır
  await page.locator('#cari-form button[type="submit"]').click();
  await page.getByRole('button', { name: 'Avans olarak kaydet' }).click();
  await expect(page.locator('#cari-icerik')).toContainText('Açık fatura yok');

  cari = await (await page.request.get(`${eczam.base}/api/tedarikciler/${ted.id}/cari`)).json();
  expect(cari.acik_faturalar.length).toBe(0);
  expect(cari.tahsis_bakiyeleri[0].avans).toBe(678.6);
});

test('cari ödeme taslağında bilinçli kasa seçimi tarih ve ödeme şekli geçişlerinde korunur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const post = async (yol, data) => {
    const r = await page.request.post(eczam.base + yol, { data });
    expect(r.status()).toBe(201);
    return r.json();
  };
  const t = await post('/api/tedarikciler', { firma_adi: 'Kasa Tercihi Deneme Deposu' });
  const yol = '/api/tedarikciler/' + t.id;
  await post(yol + '/hareketler', { tip: 'fatura', tutar: 400, belge_no: 'KASA-TEST' });
  await post('/api/kasa-kapanislari/hareketler', { tip: 'cikis', tutar: 100, aciklama: 'Elle önceden kaydedilen ödeme' });
  const ozet = async () => (await (await page.request.get(eczam.base + '/api/kasa-kapanislari/ozet')).json()).kasa_cikis;
  expect(await ozet()).toBe(100);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#tedarikciler');
  await page.locator('#tedarikci-tbody tr', { hasText: 'Kasa Tercihi Deneme Deposu' }).getByRole('button', { name: 'Cari Hesap' }).click();
  const form = page.locator('#cari-form');
  const tip = form.locator('[name=tip]');
  const sekil = form.locator('[name=odeme_sekli]');
  const tarih = form.locator('[name=belge_tarihi]');
  const kasa = form.locator('[name=kasadan]');
  const bugun = await tarih.inputValue();
  await form.locator('[name=tutar]').fill('100');
  await sekil.selectOption('nakit');
  await expect(kasa).toBeChecked();
  await kasa.uncheck();
  await tarih.fill('2020-01-01');
  await expect(kasa).toBeDisabled();
  await expect(kasa).not.toBeChecked();
  await tarih.fill(bugun);
  const tarihSonrasi = await kasa.isChecked();
  await sekil.selectOption('havale');
  await expect(kasa).toBeDisabled();
  await expect(kasa).not.toBeChecked();
  await sekil.selectOption('nakit');
  const sekilSonrasi = await kasa.isChecked();
  await tip.selectOption('fatura');
  await expect(kasa).toBeDisabled();
  await expect(kasa).not.toBeChecked();
  await tip.selectOption('odeme');
  const tipSonrasi = await kasa.isChecked();
  const cevap = page.waitForResponse(r => r.url().endsWith(yol + '/hareketler') && r.request().method() === 'POST');
  await form.locator('button[type=submit]').click();
  const r = await cevap;
  expect(r.status()).toBe(201);
  const veri = r.request().postDataJSON();
  const cari = await (await page.request.get(eczam.base + yol + '/cari')).json();
  expect(cari.bakiye).toBe(300);
  const sonuc = { tarihSonrasi, sekilSonrasi, tipSonrasi, kasadan: veri.kasadan, cikis: await ozet() };
  console.log('KASA-TERCIH ' + JSON.stringify(sonuc));
  expect(sonuc).toEqual({ tarihSonrasi: false, sekilSonrasi: false, tipSonrasi: false, kasadan: false, cikis: 100 });

  // Yeni işlem önceki taslağın tercihini miras almaz. Bilinçli işaretleme de korunur.
  await expect(sekil).toHaveValue('havale');
  await sekil.selectOption('nakit');
  await expect(kasa).toBeChecked();
  await kasa.uncheck();
  await kasa.check();
  await tarih.fill('2020-01-01');
  await expect(kasa).not.toBeChecked();
  await tarih.fill(bugun);
  await expect(kasa).toBeChecked();
  await form.locator('[name=tutar]').fill('50');
  const ikinci = page.waitForResponse(r => r.url().endsWith(yol + '/hareketler') && r.request().method() === 'POST');
  await form.locator('button[type=submit]').click();
  expect((await ikinci).request().postDataJSON().kasadan).toBe(true);
  expect(await ozet()).toBe(150);
});
