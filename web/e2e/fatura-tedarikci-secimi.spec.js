// Onayda tedarikçi bilinmiyorsa ekranda sorulur; stok ve borç birlikte yazılır. Eski borçsuz kayıtlar Ödemeler ekranında tek tek düzeltilir.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test, expect, girisYap } = require('./yardimcilar');

async function xmlFaturasi(page, eczam) {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const xml = readFileSync(join(__dirname, '..', 'tests', 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
  const y = await page.request.post(eczam.base + '/api/faturalar/xml', { data: xml, headers: { 'Content-Type': 'application/xml' } });
  expect(y.status()).toBe(201);
  const { id } = await y.json();
  const urun = db.prepare("SELECT id FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get().id;
  // Örnek faturada başka ürünün barkodu ve KDV'si boş bir satır var; ikisi de tedarikçiden önce stok girişini durdurur
  db.prepare('UPDATE fatura_kalemleri SET ilac_id = ?, barkod = NULL, kdv_orani = COALESCE(kdv_orani, 10), kdv_tutari = COALESCE(kdv_tutari, 0) WHERE fatura_id = ?').run(urun, id);
  db.prepare("DELETE FROM tedarikciler WHERE vergi_no = '4560012345'").run();
  const stok = () => db.prepare('SELECT COALESCE(SUM(miktar), 0) AS m FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1').get(urun).m;
  const borc = (ted) => db.prepare('SELECT tip, tutar FROM tedarikci_hareketleri WHERE tedarikci_id = ?').all(ted).map((h) => ({ ...h }));
  return { id, db, stok, borc };
}

test('numarasız tedarikçi kartı varken onayda tedarikçi sorulur; vazgeçince hiçbir şey yazılmaz, seçince stok ve borç yazılır', async ({ page, eczam }) => {
  const { id, db, stok, borc } = await xmlFaturasi(page, eczam);
  const depo = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Selçuk Ecza Deposu')").run().lastInsertRowid);
  const once = stok();
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(page.locator('#fa-form')).toBeVisible();
  await page.locator('#fa-stok-sec').check();
  for (const k of await page.locator('#fa-kontrol [data-kontrol]').all()) await k.check();
  const onay = page.locator('#fa-form [data-onay]');
  await onay.click();
  const pencere = page.getByRole('dialog', { name: 'Tedarikçiyi seçin' });
  await expect(pencere).toContainText('4560012345');
  await expect(pencere.locator('optgroup[label="Adı benziyor"] option')).toContainText(['Selçuk Ecza Deposu']);
  await expect(pencere.locator('#ts-kart')).toHaveValue('');
  await pencere.getByRole('button', { name: 'Borcu bu tedarikçiye yaz' }).click();
  await expect(pencere.getByRole('alert')).toHaveText('Listeden bir tedarikçi seçin.');
  await pencere.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(onay).toBeEnabled();
  expect(stok()).toBe(once);
  expect(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum).not.toBe('onaylandi');

  await onay.click();
  await pencere.locator('#ts-kart').selectOption(String(depo));
  await pencere.getByLabel(/4560012345 numarasını bu karta da ekle/).check();
  await pencere.getByRole('button', { name: 'Borcu bu tedarikçiye yaz' }).click();
  // Örnek faturanın satırlarında SKT yok; tedarikçiden sonra bu da sorulur, seçilen tedarikçi kaybolmaz
  await page.getByRole('dialog', { name: 'SKT girilmedi' }).getByRole('button', { name: 'Karttaki tarihi kullan' }).click();
  await expect(page.getByText('Bu fatura stoğa alındı')).toBeVisible();
  expect(stok()).toBeGreaterThan(once);
  expect(borc(depo)).toEqual([{ tip: 'fatura', tutar: 521.4 }]);
  expect(db.prepare('SELECT vergi_no FROM tedarikciler WHERE id = ?').get(depo).vergi_no).toBe('4560012345');
});

test('eskiden borcu yazılmamış fatura Ödemeler ve Tedarikçiler ekranında görünür; "Borcu yaz" yeni kartla bir kez yazar', async ({ page, eczam }) => {
  const { id, db, stok, borc } = await xmlFaturasi(page, eczam);
  const kabul = Number(db.prepare("INSERT INTO mal_kabulleri (sube_id, fatura_id, fatura_no, fatura_tarihi, toplam_tutar) VALUES (1, ?, 'DEP2026000012345', '2026-10-03', 521.4)").run(id).lastInsertRowid);
  db.prepare("UPDATE faturalar SET durum = 'onaylandi', mal_kabul_id = ? WHERE id = ?").run(kabul, id);
  const once = stok();
  await page.goto(`${eczam.base}/#tedarikciler`);
  await expect(page.getByRole('heading', { name: 'Stoğa alındı, borcu yazılmadı (1)' })).toBeVisible();
  await page.goto(`${eczam.base}/#faturalar?sekme=odemeler`);
  const kart = page.locator('[data-borcsuz]');
  await expect(kart).toContainText('521,40 TL');
  await kart.getByRole('button', { name: 'Borcu yaz' }).click();
  const pencere = page.getByRole('dialog', { name: 'Tedarikçiyi seçin' });
  await pencere.getByLabel('Faturadaki bilgilerle yeni tedarikçi aç').check();
  await expect(pencere.locator('#ts-vkn')).toHaveValue('4560012345');
  await pencere.getByRole('button', { name: 'Borcu bu tedarikçiye yaz' }).click();
  await expect(kart).toHaveCount(0);
  const ted = db.prepare("SELECT id FROM tedarikciler WHERE vergi_no = '4560012345'").get().id;
  expect(borc(ted)).toEqual([{ tip: 'fatura', tutar: 521.4 }]);
  expect(stok()).toBe(once);
});

test('arşivde faturası olmayan eski mal kabul aynı listede görünür; "Borcu yaz" borcu bir kez yazar', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const depo = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Eski Kayıt Deposu')").run().lastInsertRowid);
  const kabul = Number(db.prepare("INSERT INTO mal_kabulleri (sube_id, fatura_no, fatura_tarihi, toplam_tutar, belge_anahtari) VALUES (1, 'ARS-E2E', '2026-12-01', 165.5, 'belge:deneme')").run().lastInsertRowid);
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?sekme=odemeler`);
  const kart = page.locator('[data-borcsuz]');
  const satir = kart.locator('tbody tr');
  await expect(satir).toContainText([`Mal kabul #${kabul} · ARS-E2E`]);
  await expect(satir.locator('td').nth(1)).toHaveText('—');
  await expect(satir).toContainText(['165,50 TL']);
  await kart.getByRole('button', { name: 'Borcu yaz' }).click();
  const pencere = page.getByRole('dialog', { name: 'Tedarikçiyi seçin' });
  await pencere.locator('#ts-kart').selectOption(String(depo));
  await pencere.getByRole('button', { name: 'Borcu bu tedarikçiye yaz' }).click();
  await expect(kart).toHaveCount(0);
  expect(db.prepare("SELECT tedarikci_id, tip, tutar FROM tedarikci_hareketleri WHERE belge_no = 'ARS-E2E'").all().map((x) => ({ ...x }))).toEqual([{ tedarikci_id: depo, tip: 'fatura', tutar: 165.5 }]);
});
