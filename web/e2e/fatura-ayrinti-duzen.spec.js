/* global document, innerHeight, innerWidth -- page.evaluate tarayıcıda çalışır */
// Fatura ayrıntısı tek ekranda çalışılır: künye, satırlar ve kaydetme düğmesi kaydırmadan görünür;
// uyarılar tek listede düz cümledir ve satırına götürür. Liste 1366×768'de en az on satır gösterir.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap, kutuDegeri, menudenTikla } = require('./yardimcilar');

async function faturaKur(page, eczam, { resimli = false } = {}) {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  let id;
  if (resimli) {
    await page.goto(eczam.base + '/login.html');
    const sayfa = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 600; c.height = 850;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 600, 850);
      g.fillStyle = '#111'; g.font = '20px sans-serif'; g.fillText('DENEME DEPO', 40, 60);
      return c.toDataURL('image/jpeg', 0.8);
    });
    const r = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar: [sayfa], oku: false } });
    expect(r.ok(), await r.text()).toBeTruthy();
    id = (await r.json()).id;
  } else id = (await (await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} })).json()).id;
  const urunler = db.prepare('SELECT ad, barkod, alis_fiyati FROM ilaclar ORDER BY id LIMIT 9').all();
  const kalemler = urunler.map((u, i) => ({ urun_adi: u.ad, barkod: u.barkod, miktar: 10, birim: 'NIU', birim_fiyat: i === 1 ? 140 : u.alis_fiyati || 20, kdv_orani: i === 5 ? 18 : 10 }));
  kalemler.push({ urun_adi: 'ZZDENEME KREM 50 G', barkod: '', miktar: 1, birim: 'NIU', birim_fiyat: 20, kdv_orani: 10 });
  for (const k of kalemler) {
    k.tutar = Math.round(k.miktar * k.birim_fiyat * 100) / 100;
    k.kdv_tutari = Math.round(k.tutar * k.kdv_orani) / 100;
  }
  const f = await (await page.request.get(`${eczam.base}/api/faturalar/${id}`)).json();
  const r = await page.request.put(`${eczam.base}/api/faturalar/${id}`, {
    data: { tedarikci_ad: 'Deneme Ecza Deposu', fatura_no: 'AY-1', tarih: '2026-12-08', vade_tarihi: '2026-12-01', kdv_haric: 5000, kdv: 500, toplam: 5500, kalemler, revizyon: f.revizyon }
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  return id;
}

const gorunurMu = (page, secici) => page.locator(secici).evaluate((el) => {
  const r = el.getBoundingClientRect();
  return r.top >= 0 && r.bottom <= innerHeight && r.height > 0 && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
});

for (const resimli of [false, true]) test(`fatura ayrıntısı 1366×768: künye, en az altı satır ve onay düğmesi kaydırmadan görünür (${resimli ? 'belgeli' : 'belgesiz'})`, async ({ page, eczam }) => {
  const id = await faturaKur(page, eczam, { resimli });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(page.locator('#fa-kontrol [data-kontrol]').first()).toBeAttached();
  for (const s of ['[name=tedarikci_ad]', '[name=fatura_no]', '[name=tarih]', '[name=toplam]', '#fa-onayla']) expect(await gorunurMu(page, `#fa-form ${s}`), s).toBe(true);
  const satir = await page.evaluate(() => {
    const alt = document.querySelector('.fa-kaydet-cubuk').getBoundingClientRect().top;
    return [...document.querySelectorAll('#fa-kalemler tbody tr')].filter((tr) => { const r = tr.getBoundingClientRect(); return r.top >= 0 && r.bottom <= alt; }).length;
  });
  expect(satir).toBeGreaterThanOrEqual(6);
  // Satır tablosu yana kaymaz; belge varsa satırların yanındadır
  expect(await page.locator('.tablo-kaydir:has(#fa-kalemler)').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  if (resimli) expect(await gorunurMu(page, '.fa-onizleme-alan')).toBe(true);
  // Kural kodu ve emoji yazmaz
  const metin = await page.locator('#content').innerText();
  expect(metin).not.toMatch(/[A-ZÇĞİÖŞÜ]{2,}_[A-ZÇĞİÖŞÜ]{2,}/);
  expect(metin).not.toMatch(/\p{Extended_Pictographic}/u);
});

test('kontrol listesi: her uyarı düz cümledir, satırına ya da alanına götürür; işaretlenmeden onaylanmaz', async ({ page, eczam }) => {
  const id = await faturaKur(page, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  const liste = page.locator('#fa-kontrol');
  await liste.locator('.fa-satira-git', { hasText: 'KDV %18' }).click();
  await expect(page.locator('#fa-kalemler tbody tr').nth(5).locator('[data-a=urun_adi]')).toBeFocused();
  // Kapalı bölümdeki alan açılarak odaklanır
  await liste.locator('.fa-satira-git', { hasText: 'Vade tarihi' }).click();
  await expect(page.locator('#fa-form [name=vade_tarihi]')).toBeFocused();
  await expect(liste).toContainText('Alış fiyatı değişen ürün var (KDV dahil)');
  await expect(page.locator('#fa-onayla')).toBeDisabled();
  await page.locator('#fa-onay-bekleyen').click();
  await expect(liste.locator('[data-kontrol]:not(:checked)').first()).toBeFocused();
  for (const kutu of await liste.locator('[data-kontrol]:not(:disabled)').all()) await kutu.check();
  await expect(page.locator('#fa-onayla')).toBeEnabled();
  await expect(page.locator('#fa-onay-bekleyen')).toBeHidden();
});

test('para alanları 1.400,00 yazar; dokunulmayan değer ve e-Fatura birim kodu kayda aynen gider', async ({ page, eczam }) => {
  const id = await faturaKur(page, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  const satir = page.locator('#fa-kalemler tbody tr').nth(1);
  await expect(satir.locator('[data-a=tutar]')).toHaveValue('1.400,00');
  await expect(satir.locator('[data-a=birim_fiyat]')).toHaveValue('140,00');
  await expect(satir.locator('[data-a=birim]')).toHaveValue('ADET');
  await expect(page.locator('#fa-form [name=toplam]')).toHaveValue('5.500,00');
  await kutuDegeri(satir.locator('[data-a=tutar]'), '1400');
  const oku = () => eczam.veritabani.prepare('SELECT urun_adi, miktar, birim, birim_fiyat, kdv_orani, kdv_tutari, tutar FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(id);
  const once = oku();
  const yanit = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(`/api/faturalar/${id}`));
  await page.locator('#fa-form button[type=submit]').first().click();
  expect((await yanit).status()).toBe(200);
  expect(oku()).toEqual(once);
  expect(once[1].birim).toBe('NIU');
});

test('eşleşmeyen satır: "Ürün seç" katalogda arar ya da yeni ürün açıp satıra bağlar', async ({ page, eczam }) => {
  const id = await faturaKur(page, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  const satir = page.locator('#fa-kalemler tbody tr').nth(9);
  await satir.getByRole('button', { name: 'Ürün seç' }).click();
  await expect(page.locator('#fa-us-liste')).toContainText('Katalogda bulunamadı');
  await page.locator('#fa-us-yeni > summary').click();
  await page.locator('#fa-us-satis').fill('45,50');
  await page.locator('#fa-us-form button[type=submit]').click();
  await expect.poll(() => eczam.veritabani.prepare('SELECT i.ad, i.satis_fiyati FROM fatura_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id WHERE k.fatura_id = ? AND k.sira = 10').get(id)).toEqual({ ad: 'ZZDENEME KREM 50 G', satis_fiyati: 45.5 });
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.locator('#fa-kalemler [data-urun-sec]')).toHaveCount(0);
});

for (const tema of ['light', 'dark']) test(`fatura ayrıntısı kontrastı ${tema} temada geçer; 390 pikselde taşma yok, satırlar ilk ekranda`, async ({ page, eczam }) => {
  await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('eczanem-tema', 'sistem'));
  const id = await faturaKur(page, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(page.locator('#fa-kontrol [data-kontrol]').first()).toBeAttached();
  const sonuc = await new AxeBuilder({ page }).include('#content').withRules(['color-contrast', 'label', 'button-name', 'aria-allowed-attr', 'nested-interactive']).analyze();
  expect(sonuc.violations.map((v) => [v.id, v.nodes.map((n) => n.target.join(' '))])).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(await gorunurMu(page, '#fa-kalemler tbody tr:first-child [data-a=urun_adi]')).toBe(true);
});

test('fatura listesi 1366×768: en az on satır görünür; ekleme yolları ve görünümler en çok iki tıklamadır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const ekle = eczam.veritabani.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam) VALUES (1, 'elle', 'okundu', 'Deneme Deposu', ?, date('now'), 110)");
  for (let i = 1; i <= 14; i++) ekle.run(`LS-${i}`);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#faturalar');
  const satirlar = page.locator('#fa-liste-kart tbody tr');
  await expect(satirlar.first()).toBeVisible();
  expect(await satirlar.evaluateAll((s) => s.filter((tr) => tr.getBoundingClientRect().bottom <= innerHeight).length)).toBeGreaterThanOrEqual(10);
  // Durum çipleri ve "Görünüm" aynı sıradadır
  const [cip, gorunum] = await Promise.all(['.fa-durum-cipleri', '#fa-gorunum'].map((s) => page.locator(s).boundingBox()));
  expect(Math.abs(cip.y + cip.height / 2 - gorunum.y - gorunum.height / 2)).toBeLessThan(4);
  for (const [menu, en_az] of [['#fa-ekle', 6], ['#fa-gorunum', 4]]) {
    await page.locator(`${menu} > summary`).click();
    const ogeler = page.locator(`${menu} .satir-menu-liste button:visible`);
    expect(await ogeler.count(), menu).toBeGreaterThanOrEqual(en_az);
    for (const o of await ogeler.all()) expect(await o.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), await o.innerText()).toBe(true);
    await page.keyboard.press('Escape');
  }
  await menudenTikla(page.locator('#fa-elle'));
  await expect(page.locator('#fa-form')).toBeVisible();
});
