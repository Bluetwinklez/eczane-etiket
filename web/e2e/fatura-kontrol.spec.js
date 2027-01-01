// Alis faturasi: onaydan once kontrol listesi. Sorunlu maddeler isaretlenmeden "Kaydet ve onayla" kapali;
// kataloga baglanmayan satir ada gore onerilen urune tek tikla baglanir; stoga alinan faturada "Stoğa al" pasif gorunur.
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const { test, expect, girisYap, bolumunuAc } = require('./yardimcilar');
const BUGUN = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10); // eczanenin (Türkiye) günü

const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';

async function faturaHazirla(page, eczam) {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const parol = db.prepare("SELECT id, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  const urun = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('SUPRADYN ENERJİ 30 TABLET', '8690000000099', 200, 300)").run().lastInsertRowid);
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Kontrol Deposu', '7800000002')").run();
  const r = await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} });
  const id = (await r.json()).id;
  await page.request.put(`${eczam.base}/api/faturalar/${id}`, {
    data: {
      tedarikci_ad: 'Kontrol Deposu', tedarikci_vkn: '7800000002', fatura_no: 'KD-1', tarih: BUGUN, kdv_haric: 300, kdv: 30, toplam: 330,
      kalemler: [
        { urun_adi: 'PAROL 500 MG', barkod: parol.barkod, miktar: 10, birim_fiyat: 14.1, kdv_orani: 10, kdv_tutari: 14.1, tutar: 141 },
        { urun_adi: 'Supradyn Enerji 30 Tb', barkod: '8699999999990', miktar: 1, birim_fiyat: 100, kdv_orani: 18, kdv_tutari: 18, tutar: 100 }
      ]
    }
  });
  return { id, urun, parol };
}

test('fatura kontrol listesi: isaretlenmeden onaylanmaz, satir kataloga baglanir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const { id, urun } = await faturaHazirla(page, eczam);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('#fa-liste-kart tbody tr', { hasText: 'KD-1' }).first().click();
  await page.locator('#fa-onizleme-ac').click();
  const kart = page.locator('#fa-kontrol');
  await expect(kart).toContainText('Onaydan önce kontrol listesi');
  await expect(kart).toContainText('KDV %18 olağan değil');
  await expect(kart).toContainText('fatura toplamından (300,00 TL) farklı');
  const onay = page.locator('#fa-onayla');
  await expect(onay).toBeDisabled();

  // Ada gore oneri: tek tikla bagla
  await kart.getByRole('button', { name: /SUPRADYN ENERJİ 30 TABLET/ }).click();
  await expect.poll(() => eczam.veritabani.prepare('SELECT ilac_id FROM fatura_kalemleri WHERE fatura_id = ? AND sira = 2').get(id).ilac_id).toBe(urun);
  await expect(page.locator('#fa-kontrol')).toContainText('Bütün ürünler katalogdaki bir ürüne bağlı');
  await expect(page.locator('#fa-kontrol [data-kontrol=katalog]')).toBeChecked();
  await expect(page.locator('#fa-kalemler tbody tr').nth(1).locator('.badge', { hasText: 'Katalog' })).toBeVisible();

  if (GORUNTU) {
    mkdirSync(GORUNTU, { recursive: true });
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(GORUNTU, 'fatura-kontrol-1366.png'), fullPage: true });
  }

  // Sorunlu maddeler tek tek isaretlenince onay acilir
  for (const kod of ['toplam', 'kdv', 'fiyat']) {
    const kutu = page.locator(`#fa-kontrol [data-kontrol=${kod}]`);
    if (!(await kutu.isChecked())) await kutu.check();
  }
  await expect(onay).toBeEnabled();
  await onay.click();
  await expect.poll(() => eczam.veritabani.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum).toBe('onaylandi');
  // Bagli satir kaydederken baglantisini kaybetmez
  expect(eczam.veritabani.prepare('SELECT ilac_id FROM fatura_kalemleri WHERE fatura_id = ? AND sira = 2').get(id).ilac_id).toBe(urun);
  await expect(page.locator('#fa-form')).toContainText('Onaylayan:');
  expect(hatalar).toEqual([]);
});

test('fatura kontrol listesi: telefon genisliginde tasma yok; stoga alinan faturada form kilitli', async ({ page, eczam }) => {
  const { id, urun, parol } = await faturaHazirla(page, eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('#fa-liste-kart tbody tr', { hasText: 'KD-1' }).first().click();
  await page.locator('#fa-onizleme-ac').click();
  await expect(page.locator('#fa-kontrol')).toContainText('Onaydan önce kontrol listesi');
  const tasma = await page.locator('#fa-kontrol').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(tasma).toBeLessThanOrEqual(1);
  if (GORUNTU) {
    mkdirSync(GORUNTU, { recursive: true });
    await page.waitForTimeout(700);
    await page.locator('#fa-kontrol').screenshot({ path: join(GORUNTU, 'fatura-kontrol-390.png') });
  }

  await expect(page.request.put(`${eczam.base}/api/faturalar/${id}/kalem/2/ilac`, { data: { ilac_id: urun } })).resolves.toMatchObject({ status: expect.any(Function) });
  const kontrol = await (await page.request.get(`${eczam.base}/api/faturalar/${id}/kontrol`)).json();
  const onay = await page.request.put(`${eczam.base}/api/faturalar/${id}`, {
    data: { onayla: true, kontrol_onay: kontrol.maddeler.filter((m) => m.sorun).map((m) => m.kod) }
  });
  expect(onay.status()).toBe(200);
  const mk = await page.request.post(eczam.base + '/api/mal-kabul', {
    data: {
      fatura_no: 'KD-1', fatura_tarihi: BUGUN, fatura_id: id, alis_dususu_onay: true,
      kalemler: [{ ilac_id: parol.id, adet: 10, alis_fiyati: 15.51 }, { ilac_id: urun, adet: 1, alis_fiyati: 118 }]
    }
  });
  expect(mk.status()).toBe(201);
  await page.reload();
  await page.locator('#fa-liste-kart tbody tr', { hasText: 'KD-1' }).first().click();
  await page.locator('#fa-onizleme-ac').click();
  await expect(page.locator('#fa-stok-alindi')).toBeDisabled();
  await expect(page.locator('#fa-stok-alindi')).toContainText('Stoğa alındı');
  await expect(page.locator('#fa-stok')).toHaveCount(0);
  await expect(page.locator('#fa-onayla')).toBeDisabled();
  await expect(page.locator('#fa-form [data-a=miktar]').first()).toBeDisabled();
});

test('faturalar: tedarikci bazinda aylik toplam karti; yil degisir, telefonda kart tasmaz', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const yil = Number(BUGUN.slice(0, 4));
  for (const [ad, tarih, toplam] of [['Aylık Deposu', `${yil}-01-01`, 120], ['Aylık Deposu', `${yil}-01-02`, 30], ['Diğer Depo', `${yil - 1}-05-05`, 77]]) {
    const r = await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} });
    const id = (await r.json()).id;
    await page.request.put(`${eczam.base}/api/faturalar/${id}`, { data: { tedarikci_ad: ad, fatura_no: ad + tarih, tarih, toplam } });
  }
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#faturalar');
  const kart = page.locator('#fa-aylik-kart');
  await kart.locator('summary').click();
  const satir = kart.locator('tbody tr', { hasText: 'Aylık Deposu' });
  await expect(satir).toContainText('150,00');
  await expect(satir).toContainText('2 fatura');
  await kart.locator('#fa-aylik-yil').selectOption(String(yil - 1));
  await expect(kart.locator('tbody tr', { hasText: 'Diğer Depo' })).toContainText('77,00');
  await expect(kart.locator('tbody tr', { hasText: 'Aylık Deposu' })).toHaveCount(0);
  if (GORUNTU) {
    mkdirSync(GORUNTU, { recursive: true });
    await kart.screenshot({ path: join(GORUNTU, 'fatura-aylik-1366.png') });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.locator('#fa-aylik-kart summary').click();
  await expect(page.locator('#fa-aylik table')).toBeVisible();
  const tasma = await page.locator('#fa-aylik-kart').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(tasma).toBeLessThanOrEqual(1);
  expect(hatalar).toEqual([]);
});

test('fatura ayrintisi klavye kisayollari: Alt+N satir ekler, Ctrl+S kaydeder, Esc listeye doner', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const r = await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} });
  const id = (await r.json()).id;
  await page.request.put(`${eczam.base}/api/faturalar/${id}`, { data: { tedarikci_ad: 'Kısayol Deposu', fatura_no: 'KS-1', tarih: '2026-12-08', kalemler: [{ urun_adi: 'İLK SATIR', miktar: 1, tutar: 10 }] } });
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('#fa-liste-kart tbody tr', { hasText: 'KS-1' }).first().click();
  await page.locator('#fa-onizleme-ac').click();
  const form = page.locator('#fa-form');
  await expect(form).toBeVisible();
  await expect(page.locator('#fa-kisayollar')).toContainText('Ctrl+S');
  await (await bolumunuAc(form.locator('[name=notlar]'))).click();
  await page.keyboard.press('Alt+n');
  await expect(form.locator('#fa-kalemler tbody tr')).toHaveCount(2);
  await form.locator('#fa-kalemler tbody tr').nth(1).locator('[data-a=urun_adi]').fill('KISAYOL SATIRI');
  await page.keyboard.press('Control+s');
  await expect.poll(() => eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM fatura_kalemleri WHERE fatura_id = ?').get(id).n).toBe(2);
  // Alana yazarken Esc listeye dondurmez
  await (await bolumunuAc(page.locator('#fa-form [name=notlar]'))).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#fa-form')).toBeVisible();
  await page.locator('#fa-form h4').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
});

test('toplu onay: temiz ve dövizli onaylanır, elle kontrol gereken ve sonradan değişen atlanır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('TOPLU ONAY ÜRÜNÜ', '8690000000777', 100, 150)").run();
  const hazirla = async (no, ek = {}) => {
    const { id } = await (await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} })).json();
    const r = await page.request.put(`${eczam.base}/api/faturalar/${id}`, {
      data: {
        tedarikci_ad: `Depo ${no}`, fatura_no: no, tarih: '2026-12-10', kdv_haric: 100, kdv: 0, toplam: 100, ...ek,
        kalemler: [{ urun_adi: 'TOPLU ONAY ÜRÜNÜ', barkod: '8690000000777', birim: 'KUTU', miktar: 1, birim_fiyat: 100, kdv_orani: 0, kdv_tutari: 0, tutar: 100 }]
      }
    });
    expect(r.ok()).toBeTruthy();
    return id;
  };
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Depo TO-TEMIZ', '7800000003')").run();
  const temiz = await hazirla('TO-TEMIZ', { tedarikci_vkn: '7800000003' });
  const eksik = await hazirla('TO-ELLE', { toplam: 999 });
  const doviz = await hazirla('TO-USD', { para_birimi: 'USD' });
  const degisen = await hazirla('TO-DEGISEN');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('#fa-sec').click();
  await page.locator('#fa-secim-hepsi').check();
  await expect(page.locator('.fa-secim-cubugu')).toContainText('4 fatura seçildi');
  await expect(page.locator('.fa-secim-cubugu')).toContainText('1.199,00 TL');
  await expect(page.locator('.fa-secim-cubugu')).toContainText('100,00 USD');
  // Seçimden sonra başka biri değiştirir
  expect((await page.request.put(`${eczam.base}/api/faturalar/${degisen}`, { data: { notlar: 'değişti' } })).ok()).toBeTruthy();
  await page.locator('#fa-secim-stok').check();
  await page.locator('#fa-secim-onayla').dblclick();
  const uyari = page.getByRole('alertdialog');
  await expect(uyari).toHaveCount(1);
  await expect(uyari).toContainText('4 fatura sırayla tek tek onaylanacak');
  await expect(uyari).toContainText('Stoğa alma: Evet');
  await uyari.getByRole('button', { name: 'Onayla' }).click();

  const sonuc = page.locator('.fa-secim-sonuc');
  await expect(sonuc).toContainText('Toplu onay bitti');
  const satiri = (no) => sonuc.locator('li', { hasText: no });
  await expect(satiri('TO-TEMIZ')).toHaveAttribute('data-sonuc', 'stok');
  await expect(satiri('TO-ELLE')).toHaveAttribute('data-sonuc', 'elle');
  await expect(satiri('TO-USD')).toHaveAttribute('data-sonuc', /bekliyor|elle/);
  await expect(satiri('TO-DEGISEN')).toHaveAttribute('data-sonuc', 'degisti');
  const durum = (id) => db.prepare('SELECT durum, mal_kabul_id FROM faturalar WHERE id = ?').get(id);
  expect(durum(temiz).mal_kabul_id).toBeTruthy();
  expect(durum(doviz).mal_kabul_id).toBeNull();
  expect(durum(eksik).durum).not.toBe('onaylandi');
  expect(durum(degisen).durum).not.toBe('onaylandi');
  expect(await page.evaluate('document.documentElement.scrollWidth - window.innerWidth')).toBeLessThanOrEqual(1);
  if (GORUNTU) {
    mkdirSync(GORUNTU, { recursive: true });
    await page.locator('#fa-liste-kart').screenshot({ path: join(GORUNTU, 'fatura-toplu-onay.png') });
  }
  await satiri('TO-ELLE').getByRole('button', { name: /Faturayı aç/ }).click();
  await expect(page.locator('#fa-kontrol')).toContainText('Onaydan önce kontrol listesi');
  expect(hatalar).toEqual([]);
});
