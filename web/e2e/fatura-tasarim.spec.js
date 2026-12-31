/* global document, innerHeight, innerWidth -- page.evaluate tarayıcıda çalışır */
// Uzun faturada sütun başlıkları görünür kalır, belge okunacak genişliktedir, onayı neyin beklettiği adıyla yazar,
// indirimli toplam açıklanır; geri alınmış mal kabul geçmişte işaretlidir. Veriler sentetik, sonuçlar elle hesaplanmıştır.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce', viewport: { width: 1366, height: 768 } });

const ekle = (db, sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
const urun = (db, ad, barkod, alis = 50) => ekle(db, 'INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, 100)', ad, barkod, alis);
// satirlar: [ad, barkod, miktar, birim, fiyat]; KDV %10
async function fatura(page, eczam, no, satirlar, { resimli = false, ...ek } = {}) {
  let id;
  if (resimli) {
    await page.goto('about:blank');
    const sayfa = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 1240; c.height = 1754;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 1240, 1754);
      g.fillStyle = '#111'; g.font = '24px sans-serif'; g.fillText('DENEME DEPO', 60, 90);
      return c.toDataURL('image/jpeg', 0.8);
    });
    id = (await (await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar: [sayfa], oku: false } })).json()).id;
  } else id = (await (await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} })).json()).id;
  const kalemler = satirlar.map(([urun_adi, barkod, miktar, birim, birim_fiyat]) => ({ urun_adi, barkod, miktar, birim, birim_fiyat, kdv_orani: 10, tutar: miktar * birim_fiyat, kdv_tutari: (miktar * birim_fiyat) / 10 }));
  const net = kalemler.reduce((t, k) => t + k.tutar, 0);
  const { revizyon } = await (await page.request.get(`${eczam.base}/api/faturalar/${id}`)).json();
  const r = await page.request.put(`${eczam.base}/api/faturalar/${id}`, { data: { tedarikci_ad: 'Deneme Ecza Deposu', fatura_no: no, tarih: '2026-12-08', kdv_haric: net, kdv: net / 10, toplam: net * 1.1, kalemler, revizyon, ...ek } });
  expect(r.ok(), await r.text()).toBeTruthy();
  return id;
}
const ac = async (page, eczam, id) => {
  await page.goto('about:blank');
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(page.locator('#fa-kontrol .fa-kontrol-baslik')).toBeVisible();
};
const uzunSatirlar = Array.from({ length: 100 }, (_, i) => [`SENTETİK UZUN ${i + 1}`, '', 2, 'KUTU', 12.5]);

for (const [en, boy] of [[1366, 768], [1024, 650], [390, 844]]) test(`100 satırlı fatura ${en}x${boy}: son satırlarda da sütun başlıkları tam görünür`, async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const id = await fatura(page, eczam, 'TSR-UZUN', uzunSatirlar, { resimli: true });
  await page.setViewportSize({ width: en, height: boy });
  await ac(page, eczam, id);
  const miktar = page.locator('#fa-kalemler tbody tr').nth(90).locator('[data-a=miktar]');
  await miktar.scrollIntoViewIfNeeded();
  await miktar.click();
  const durum = await miktar.evaluate((el) => {
    const th = document.querySelectorAll('#fa-kalemler thead th')[2];
    const [b, h] = [th.getBoundingClientRect(), el.getBoundingClientRect()];
    return { ad: th.textContent, ustte: th.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)), sirali: Math.abs(b.right - h.right) < 8, altinda: h.top >= b.bottom - 1, gorunur: b.top >= 0 && h.bottom <= innerHeight };
  });
  expect(durum).toEqual({ ad: 'Miktar', ustte: true, sirali: true, altinda: true, gorunur: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test('belge görüntüsü satırların yanında en az 350 piksel genişliktedir; tablo yana kaymaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const id = await fatura(page, eczam, 'TSR-BELGE', [['SENTETİK A', '', 2, 'KUTU', 10]], { resimli: true });
  await ac(page, eczam, id);
  const resim = page.locator('.fa-onizleme-kutu img');
  await expect.poll(async () => (await resim.boundingBox()).width).toBeGreaterThanOrEqual(350);
  expect((await page.locator('.fa-onizleme-alan').boundingBox()).height).toBeGreaterThanOrEqual(300);
  expect(await page.locator('.tablo-kaydir:has(#fa-kalemler)').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(page.locator('#fa-kontrol')).toBeInViewport();
});

test('onayı bekleten konu çubukta adıyla yazar; uzun liste kapalıdır; düzeltmeden sonra "Önce Kaydet" der ve kayıtla kalkar', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  urun(eczam.veritabani, 'SENTETİK DÖRT', '8690000088014', 55); // 50 + %10 KDV: fiyat değişmedi
  const id = await fatura(page, eczam, 'TSR-ONAY', [['TANINMAYAN BİR', '', 2, 'KUTU', 50], ['TANINMAYAN İKİ', '', 2, 'KUTU', 50], ['TANINMAYAN ÜÇ', '', 2, 'KUTU', 50], ['TANINMAYAN DÖRT', '', 2, 'KUTU', 50]]);
  await ac(page, eczam, id);
  const liste = page.locator('#fa-kontrol');
  const bekleyen = page.locator('#fa-onay-bekleyen');
  await expect(liste).toContainText('1 konu gözden geçirilecek · 4 satır');
  await expect(bekleyen).toHaveText('Onay için 1 konu kaldı: Katalogdaki bir ürüne bağlı olmayan satır var');
  await expect(liste.locator('[data-urun-sec]').first()).toBeHidden();
  await liste.getByText('Satırları göster (4)').click();
  await expect(liste.locator('[data-urun-sec]')).toHaveCount(4);
  // Üç satır silinir, kalan satırın barkodu düzeltilir: eski sonuç yerine ne yapılacağı yazar
  for (let i = 0; i < 3; i++) await page.locator('#fa-kalemler tbody tr').first().locator('[data-sil]').evaluate((b) => b.click());
  await page.locator('#fa-kalemler [data-a=urun_adi]').fill('SENTETİK DÖRT');
  await page.locator('#fa-kalemler [data-a=barkod]').fill('8690000088014');
  await page.locator('#fa-kalemler [data-a=barkod]').press('Tab');
  await expect(bekleyen).toHaveText('Önce Kaydet: yeniden denetlenecek');
  await bekleyen.click();
  const kaydet = page.locator('#fa-form button[type=submit]:not([data-onay])');
  await expect(kaydet).toBeFocused();
  await page.locator('#fa-form [name=kdv_haric]').evaluate((el) => { el.value = '100'; });
  await page.locator('#fa-form [name=kdv]').evaluate((el) => { el.value = '10'; });
  await page.locator('#fa-form [name=toplam]').fill('110');
  await kaydet.click();
  await expect(liste).toContainText('Onaya engel yok');
  await expect(bekleyen).toBeHidden();
  await expect(page.locator('#fa-onayla')).toBeEnabled();
});

test('barkod düzeltilince satırdaki "Barkod hatalı" yazısı hemen kalkar, yanlış barkodda durur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const id = await fatura(page, eczam, 'TSR-BARKOD', [['SENTETİK A', '8690000088015', 2, 'KUTU', 50]]);
  await ac(page, eczam, id);
  const rozet = page.locator('#fa-kalemler .fa-bayrak', { hasText: 'Barkod hatalı' });
  const barkod = page.locator('#fa-kalemler [data-a=barkod]');
  await expect(rozet).toBeVisible();
  // 8690000088014: 8+9+0+0+8+0 = 25 ve 3 × (6+0+0+0+8+1) = 45; toplam 70, son rakam 0 olmalı → 8690000088010 geçerlidir
  await barkod.fill('8690000088016');
  await barkod.press('Tab');
  await expect(rozet).toBeVisible();
  await barkod.fill('8690000088010');
  await barkod.press('Tab');
  await expect(rozet).toBeHidden();
});

test('genel indirim: satır toplamı 660, etki −66, ödenecek 594; koli ile kutu ayrı sayılır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  // 10 kutu × 50 + 2 koli × 50 = 600; KDV %10 = 60; satır toplamı 660. İndirim 60: matrah 540 + KDV 54 = 594
  const id = await fatura(page, eczam, 'TSR-ISK', [['SENTETİK A', '', 10, 'KUTU', 50], ['SENTETİK B', '', 2, 'KOLİ', 50]], { iskonto: 60, kdv_haric: 540, kdv: 54, toplam: 594 });
  await ac(page, eczam, id);
  await expect(page.locator('#fa-ozet')).toHaveText(/^Satır toplamı 660,00 TL · indirim ve KDV etkisi [-−]66,00 TL · ödenecek 594,00 TL$/);
  await expect(page.locator('#fa-sabit-toplam [data-t=fark]')).toHaveText('Fark yok');
  await expect(page.locator('#fa-sabit-toplam [data-t=adet]')).toHaveText('Toplam adet: 10 KUTU + 2 KOLİ (2 ürün)');
});

for (const tema of ['light', 'dark']) test(`geri alınmış mal kabul listede ve ayrıntıda işaretlidir, diğerleri değildir (${tema})`, async ({ page, eczam }) => {
  await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('eczanem-tema', 'sistem'));
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const ilac = urun(db, 'SENTETİK A', '8690000088021');
  for (const [no, geri] of [['TSR-1', null], ['TSR-2', '2026-12-30 09:15:00']]) {
    const k = ekle(db, 'INSERT INTO mal_kabulleri (sube_id, fatura_no, toplam_tutar, kullanici_id, geri_alma_tarihi, geri_alma_nedeni) VALUES (1, ?, 622, 1, ?, ?)', no, geri, geri && 'Yanlış fatura');
    ekle(db, 'INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet) VALUES (?, ?, 10, 2, 50, 45.83)', k, ilac);
  }
  await page.goto(eczam.base + '/#mal-kabul');
  const satir = (no) => page.locator('#content tr', { hasText: no });
  // 09:15 UTC = İstanbul 12:15
  await expect(satir('TSR-2')).toContainText(/Geri alındı.*30\.12\.2026 12:15 · Yanlış fatura/);
  await expect(satir('TSR-1')).not.toContainText('Geri alındı');
  await satir('TSR-2').getByRole('button', { name: 'Detay' }).click();
  await expect(page.locator('#mk-geri-alindi')).toContainText('Bu giriş stokta ve tedarikçi borcunda sayılmaz.');
  const sonuc = await new AxeBuilder({ page }).include('.modal').withRules(['color-contrast']).analyze();
  expect(sonuc.violations.map((v) => v.nodes.map((n) => n.target.join(' ')))).toEqual([]);
  await page.locator('.modal [data-action="kapat"]').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(satir('TSR-2').locator('.badge')).toBeVisible();
  const liste = await new AxeBuilder({ page }).include('.mk-geri').withRules(['color-contrast']).analyze();
  expect(liste.violations.map((v) => v.nodes.map((n) => n.target.join(' ')))).toEqual([]);
});
