const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap, menudenTikla } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce' });

const gun = (fark) => new Date(Date.now() + 3 * 3600000 + fark * 86400000).toISOString().slice(0, 10);
function kur(db, { birim = 'KUTU', miktar = 10, girilen = 6 } = {}) {
  const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  const urun = ekle("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Sentetik Ek <ürün>', '9900000088811', 10, 50)");
  const ted = ekle("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Sentetik Ek Deposu', '7200000001')");
  const f = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, vade_tarihi, odeme_sekli, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'elle', 'onaylandi', 'Sentetik Ek Deposu', '7200000001', 'EK-E2E', ?, ?, 'vadeli', 'TRY', 200, 20, 220)`, gun(-1), gun(30));
  ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Sentetik Ek <ürün>', '9900000088811', ?, ?, ?, ?, 200, 10, 20)`, f, urun, miktar, birim, 200 / miktar);
  return { urun, ted, f, girilen };
}
const kontrast = async (page, secici) => {
  const r = await new AxeBuilder({ page }).include(secici).withRules(['color-contrast', 'button-name', 'label', 'scrollable-region-focusable']).analyze();
  expect(r.violations).toEqual([]);
};

for (const tema of ['light', 'dark']) test(`faturasız giriş faturaya bağlanır ve faturadan geri alınır (${tema}, 390 px)`, async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: tema });
  await page.addInitScript(() => localStorage.setItem('eczanem-tema', 'sistem'));
  const db = eczam.veritabani;
  const b = kur(db);
  await girisYap(page.request, eczam);
  const r = await page.request.post(`${eczam.base}/api/mal-kabul`, { data: { tedarikci_id: b.ted, kalemler: [{ ilac_id: b.urun, adet: 6, alis_fiyati: 10 }] } });
  expect(r.status()).toBe(201);
  const kabul = (await r.json()).id;
  const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(b.urun).stok;

  await page.goto(`${eczam.base}/#mal-kabul?psf=${b.f}`);
  await page.locator('#ef-bagla').click();
  const aday = page.locator(`[data-gb-aday="${kabul}"]`);
  await expect(aday).toContainText('Miktarlar farklı');
  await expect(aday.locator('tbody td')).toHaveText(['Sentetik Ek <ürün>', '6', '10', '4', '-']);
  await kontrast(page, '.modal:has([data-gb-aday])');
  expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true);
  const dugme = aday.getByRole('button', { name: `Bu girişe bağla #${kabul}` });
  const yanit = page.waitForResponse((x) => x.url().endsWith(`/${kabul}/faturaya-bagla`));
  await dugme.focus();
  await page.keyboard.press('Enter');
  expect((await yanit).status()).toBe(200);
  const fiyatlar = page.getByRole('dialog', { name: 'Alış fiyatı değişen ürünler' });
  await expect(fiyatlar.locator('tbody tr')).toContainText(['10,00 TL22,00 TL']);
  await fiyatlar.getByRole('button', { name: 'Şimdilik değiştirme' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  expect(stok()).toBe(6);
  expect(db.prepare('SELECT fatura_id FROM mal_kabulleri WHERE id = ?').get(kabul).fatura_id).toBe(b.f);

  await page.goto(`${eczam.base}/#faturalar?fatura=${b.f}`);
  await menudenTikla(page.locator('#fa-stok-geri-al'));
  await page.locator('#fa-geri-al-neden').fill('Yanlış giriş');
  const geri = page.waitForResponse((x) => x.url().endsWith('/stok-girisini-geri-al'));
  await page.locator('#fa-geri-al-form button[type="submit"]').click();
  expect((await geri).status()).toBe(200);
  await expect(page.getByText('bağlantısı kaldırıldı')).toBeVisible();
  expect(stok()).toBe(6);
  expect(db.prepare('SELECT fatura_id FROM mal_kabulleri WHERE id = ?').get(kabul).fatura_id).toBeNull();
});

for (const tema of ['light', 'dark']) test(`koli satırı kutu adedi sorar, geçmiş SKT onay ister (${tema})`, async ({ page, eczam }) => {
  await page.emulateMedia({ colorScheme: tema });
  await page.addInitScript(() => localStorage.setItem('eczanem-tema', 'sistem'));
  const db = eczam.veritabani;
  const b = kur(db, { birim: 'KOLİ', miktar: 2 });
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#mal-kabul?psf=${b.f}`);
  await page.locator('#ef-aktar').click();
  const alan = page.locator('[data-ef-koli="0"]');
  await expect(alan).toBeFocused();
  await alan.fill('12');
  await expect(page.locator('[data-ef-adet="0"]')).toHaveText('24');
  await expect(page.locator('.ef-maliyet')).toContainText('9,17');
  await kontrast(page, '.mk-koli');
  const carpan = page.waitForResponse((x) => x.url().endsWith('/koli-carpani'));
  await page.locator('#ef-aktar').click();
  expect((await carpan).status()).toBe(200);
  const skt = page.locator('#mk-satirlar [data-alan="skt"]');
  await skt.fill(gun(40));
  await expect(page.locator('.mk-skt-uyari')).toHaveText('SKT 6 aydan yakın');
  await kontrast(page, '.mk-skt-uyari');
  await skt.fill(gun(-5));
  await expect(page.locator('.mk-skt-uyari')).toHaveText('SKT geçmiş');
  await kontrast(page, '.mk-skt-uyari');
  const kaydet = () => page.waitForResponse((x) => x.url().endsWith('/api/mal-kabul') && x.request().method() === 'POST');
  let yanit = kaydet();
  await page.locator('#mk-kaydet').click();
  expect((await yanit).status()).toBe(409);
  yanit = kaydet();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stoğa kaydet' }).click();
  expect((await yanit).status()).toBe(201);
  expect(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(b.urun).stok).toBe(24);
  expect(db.prepare("SELECT SUM(tutar) AS t FROM tedarikci_hareketleri WHERE tedarikci_id = ? AND tip = 'fatura'").get(b.ted).t).toBe(220);
});

test('paket satırına 1 yazılınca depo geneli seçenek çıkar, bütün paket satırlarını doldurur ve kaldırılabilir', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const b = kur(db, { birim: 'PK', miktar: 2 });
  const urun2 = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Sentetik Ek İki', '9900000088828', 10, 50)").run().lastInsertRowid);
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 2, 'Sentetik Ek İki', '9900000088828', ?, 3, 'PK', 0, 0, 10, 0)`).run(b.f, urun2);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#mal-kabul?psf=${b.f}`);
  const [bir, iki] = [page.locator('[data-ef-koli="0"]'), page.locator('[data-ef-koli="1"]')];
  const secenek = page.getByLabel('Bu depoda paket = 1 kutu (bütün ürünler)');
  await bir.fill('4');
  await expect(secenek).toBeHidden();
  await bir.fill('1');
  await expect(secenek).toBeVisible();
  await kontrast(page, '#ef-paket-alan');
  const degistir = async (acik) => {
    const yanit = page.waitForResponse((x) => x.url().endsWith('/paket-varsayilani'));
    await secenek.setChecked(acik);
    expect((await yanit).status()).toBe(200);
  };
  await degistir(true);
  await expect(iki).toHaveValue('1');
  await degistir(false);
  await expect(bir).toHaveValue('');
  await expect(iki).toHaveValue('');
  await expect(secenek).toBeHidden();
  await bir.fill('1');
  await degistir(true);
  await page.locator('#ef-aktar').click();
  await expect(page.locator('#mk-satirlar [data-alan="adet"]')).toHaveCount(2);
  expect(db.prepare('SELECT COUNT(*) AS n FROM urun_koli_carpanlari').get().n).toBe(0);
  // Sonraki açılışta kayıtlı gelir ve aynı yerden kaldırılabilir
  await page.goto('about:blank');
  await page.goto(`${eczam.base}/#mal-kabul?psf=${b.f}`);
  await expect(secenek).toBeChecked();
  await expect(iki).toHaveValue('1');
});
