// Faturayı açma, yeni elle fatura kaydı ve ikinci kez yüklenen belge: kullanıcı istediği faturaya ulaşır, yazdığı kaybolmaz.
const fs = require('node:fs');
const { test, expect, girisYap, menudenTikla } = require('./yardimcilar');

const ORNEK = require.resolve('../tests/ornekler/e-fatura-ornek.xml');
const NO = 'DEP2026000012345';
const say = (db) => db.prepare('SELECT COUNT(*) n FROM faturalar').get().n;
const fatura = (db, no) => Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, kdv_haric, kdv, toplam)
  VALUES (1, 'elle', 'okundu', 'Bağlantı Deposu', ?, date('now', '+3 hours'), 100, 10, 110)`).run(no).lastInsertRowid);
const adres = (page, hash) => page.evaluate((h) => { globalThis.location.hash = h; }, hash);
const ac = async (page, eczam) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${eczam.base}/#faturalar`);
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
};
const noAlani = (page) => page.locator('#fa-form [name=fatura_no]');

test('fatura bağlantısı arama yazılmışken, dosya yüklendikten sonra ve başka sayfadan faturayı açar', async ({ page, eczam }) => {
  const [bir, iki] = [fatura(eczam.veritabani, 'BAG-1'), fatura(eczam.veritabani, 'BAG-2')];
  await ac(page, eczam);
  await page.locator('#fa-q').pressSequentially('bağlantı');
  await expect(page.locator('tr[data-id]')).toHaveCount(2);
  await adres(page, `faturalar?fatura=${bir}`);
  await expect(noAlani(page)).toHaveValue('BAG-1');
  await page.locator('#fa-geri').click();
  await page.locator('#fa-xml').setInputFiles({ name: 'bozuk.xml', mimeType: 'text/xml', buffer: Buffer.from('<bozuk>') });
  await expect(page.locator('.toast.error')).toBeVisible();
  await adres(page, 'destek');
  await expect(page.locator('#fa-liste-kart')).toHaveCount(0);
  await adres(page, `faturalar?fatura=${iki}`);
  await expect(noAlani(page)).toHaveValue('BAG-2');
});

test('kaydedilmemiş fatura varken bağlantı onu silmez ve neden açılmadığını söyler', async ({ page, eczam }) => {
  const [bir, iki] = [fatura(eczam.veritabani, 'BAG-1'), fatura(eczam.veritabani, 'BAG-2')];
  await ac(page, eczam);
  await adres(page, `faturalar?fatura=${bir}`);
  await noAlani(page).fill('YARIM');
  await adres(page, `faturalar?fatura=${iki}`);
  await expect(page.locator('.toast').filter({ hasText: 'kaydedilmemiş bilgi' })).toBeVisible();
  await expect(noAlani(page)).toHaveValue('YARIM');
});

test('satıra çift tık ve Enter faturayı açar', async ({ page, eczam }) => {
  const [bir, iki] = [fatura(eczam.veritabani, 'BAG-1'), fatura(eczam.veritabani, 'BAG-2')];
  await ac(page, eczam);
  await page.locator(`tr[data-id="${bir}"] td`).nth(3).dblclick();
  await expect(noAlani(page)).toHaveValue('BAG-1');
  await page.locator('#fa-geri').click();
  await page.locator(`tr[data-id="${iki}"] .fa-fatura-sec`).focus();
  await page.keyboard.press('Enter');
  await expect(noAlani(page)).toHaveValue('BAG-2');
});

test('vazgeçilen elle fatura kayıt bırakmaz; "Kaydet ve onayla" önce kaydeder, engeli aynı ekranda gösterir', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  await ac(page, eczam);
  await menudenTikla(page.locator('#fa-elle'));
  await expect(page.locator('#fa-form')).toBeVisible();
  await page.locator('#fa-geri').click();
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
  expect(say(db)).toBe(0);

  await menudenTikla(page.locator('#fa-elle'));
  const form = page.locator('#fa-form');
  await form.locator('[name=tedarikci_ad]').fill('Yeni Depo');
  await form.locator('[name=fatura_no]').fill('YENI-1');
  const satir = form.locator('#fa-kalemler tbody tr').first();
  for (const [a, v] of [['urun_adi', 'Katalogda Olmayan'], ['miktar', '3'], ['birim_fiyat', '30'], ['kdv_orani', '10']]) await satir.locator(`[data-a=${a}]`).fill(v);
  await form.locator('#fa-toplam-doldur').click();
  await form.locator('#fa-onayla').click();
  await expect(page.locator('#fa-kontrol')).toContainText('Onaydan önce kontrol listesi');
  await expect(page.locator('.toast').filter({ hasText: 'Fatura kaydedildi, onaylanmadı' })).toBeVisible();
  await expect(satir.locator('[data-a=urun_adi]')).toHaveValue('Katalogda Olmayan');
  const kayit = db.prepare(`SELECT f.durum, f.toplam, k.miktar, k.tutar FROM faturalar f JOIN fatura_kalemleri k ON k.fatura_id = f.id WHERE f.fatura_no = 'YENI-1'`).all().map((x) => ({ ...x }));
  expect(kayit).toHaveLength(1);
  expect(kayit[0]).toMatchObject({ toplam: 99, miktar: 3, tutar: 90 });
  expect(kayit[0].durum).not.toBe('onaylandi');
  for (const kutu of await page.locator('#fa-kontrol [data-kontrol]:not(:disabled)').all()) if (!(await kutu.isChecked())) await kutu.check();
  await page.locator('#fa-onayla').click();
  await expect.poll(() => db.prepare("SELECT durum FROM faturalar WHERE fatura_no = 'YENI-1'").get().durum).toBe('onaylandi');
  expect(say(db)).toBe(1);
});

test('kaydedilemeyen yeni elle fatura boş kayıt bırakmaz, yazılanlar ekranda kalır', async ({ page, eczam }) => {
  eczam.veritabani.prepare("INSERT OR REPLACE INTO ayarlar (anahtar, deger) VALUES ('donem_kilidi', '2026-01-31')").run();
  await ac(page, eczam);
  await menudenTikla(page.locator('#fa-elle'));
  const form = page.locator('#fa-form');
  await form.locator('[name=tedarikci_ad]').fill('Hatalı Depo');
  await form.locator('[name=tarih]').fill('2026-01-10');
  await form.locator('#fa-kalemler tbody tr [data-a=urun_adi]').first().fill('Kalan Satır');
  const yanit = page.waitForResponse((r) => r.request().method() === 'PUT' && /\/api\/faturalar\/\d+$/.test(r.url()));
  await form.getByRole('button', { name: 'Kaydet', exact: true }).click();
  expect((await yanit).status()).toBe(409);
  await expect(page.locator('.toast', { hasText: 'dönem kilitli' })).toBeVisible();
  await expect.poll(() => say(eczam.veritabani)).toBe(0);
  await expect(form.locator('#fa-kalemler tbody tr [data-a=urun_adi]').first()).toHaveValue('Kalan Satır');
});

test('ikinci kez yüklenen XML kalıcı satırla mevcut faturayı açar, aynı dosya yeniden seçilebilir', async ({ page, eczam }) => {
  await ac(page, eczam);
  const xml = page.locator('#fa-xml');
  await xml.setInputFiles(ORNEK);
  await expect(noAlani(page)).toHaveValue(NO);
  await page.locator('#fa-geri').click();
  for (let i = 0; i < 2; i++) {
    const yanit = page.waitForResponse((r) => r.url().includes('/api/faturalar/xml'));
    await xml.setInputFiles(ORNEK);
    expect((await yanit).status()).toBe(409);
    await expect(page.locator('#fa-mukerrer')).toContainText(`Bu belge zaten var: ${NO}`);
    expect(await xml.evaluate((el) => el.files.length)).toBe(0);
  }
  await page.waitForTimeout(3800); // kısa bildirim süresinden sonra da satır durmalı
  await page.locator('#fa-mukerrer').getByRole('button', { name: /^Aç/ }).click();
  await expect(noAlani(page)).toHaveValue(NO);
  expect(say(eczam.veritabani)).toBe(1);
});

test('benzer fatura varken belge çıkmaza girmez: mevcut açılır ya da ayrı fatura olarak eklenir', async ({ page, eczam }) => {
  await ac(page, eczam);
  const xml = fs.readFileSync(ORNEK, 'utf8');
  const vkn = '4560012345';
  // Telefondan okunan aynı faturanın toplamı yanlış okunmuş: kesin tekrar sayılmaz
  const tarih = /<cbc:IssueDate>([^<]+)/.exec(xml)[1];
  eczam.veritabani.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam) VALUES (1, 'foto', 'okundu', 'Benzer Depo', ?, ?, ?, 1)`).run(vkn, NO, tarih);
  await page.locator('#fa-xml').setInputFiles(ORNEK);
  const kutu = page.locator('#fa-mukerrer');
  await expect(kutu).toContainText('benzer fatura var');
  await expect(kutu.getByRole('button', { name: /Benzer Depo – Aç/ })).toBeVisible();
  await kutu.getByRole('button', { name: 'Ayrı fatura olarak ekle' }).click();
  await expect(noAlani(page)).toHaveValue(NO);
  expect(say(eczam.veritabani)).toBe(2);
});
