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
    // Uzun rapor numarası kapalı "Rapor bilgisi" bölümündedir; açılınca okunur
    await expect(kimlik).toHaveText(/^AAR-/);
    await expect(kimlik).toBeHidden();
    await page.locator('#fa-rapor-bilgi > summary').click();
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

test('aynı numaralı elle borç sorulur; vazgeçince yazılmaz, onaylayınca yazılır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const ted = await (await page.request.post(eczam.base + '/api/tedarikciler', { data: { firma_adi: 'Sentetik Çift Borç Deposu' } })).json();
  await page.request.post(`${eczam.base}/api/tedarikciler/${ted.id}/hareketler`, { data: { tip: 'fatura', tutar: 550, belge_no: 'CFT-550' } });
  const borc = () => eczam.veritabani.prepare("SELECT SUM(tutar) AS n FROM tedarikci_hareketleri WHERE tedarikci_id = ? AND tip = 'fatura'").get(ted.id).n;

  await page.goto(eczam.base + '/#tedarikciler');
  await page.locator('#tedarikci-tbody tr', { hasText: 'Sentetik Çift Borç Deposu' }).getByRole('button', { name: 'Cari Hesap' }).click();
  await page.locator('#cari-form select[name="tip"]').selectOption('fatura');
  await page.locator('#cari-form input[name="tutar"]').fill('550');
  await page.locator('#cari-form input[name="belge_no"]').fill('CFT-550');
  await page.locator('#cari-form button[type="submit"]').click();

  const soru = page.getByRole('alertdialog');
  await expect(soru).toContainText('Bu fatura zaten borç yazılmış, yine de eklensin mi?');
  // Varsayılan seçim eklememek
  await expect(soru.getByRole('button', { name: 'Vazgeç' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(soru).toHaveCount(0);
  await expect(page.locator('#cari-form button[type="submit"]')).toBeEnabled();
  expect(borc()).toBe(550);

  await page.locator('#cari-form button[type="submit"]').click();
  await soru.getByRole('button', { name: 'Yine de ekle' }).click();
  await expect.poll(borc).toBe(1100);
});
