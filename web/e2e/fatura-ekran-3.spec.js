// Onaylı faturada bekleyen iş yazılmaz; kilitli dönemdeki fatura nedenini söyler ve tarihi kayıttan önce uyarır.
const { test, expect, girisYap } = require('./yardimcilar');

const ekle = (db, sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
function hazirla(db, no, durum, tarih) {
  const id = ekle(db, `INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'xml', ?, 'Ekran Deposu', '7700000001', ?, ?, 'TRY', 300, 30, 330)`, durum, no, tarih);
  ekle(db, `INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Sentetik Ürün', 3, 'KUTU', 100, 300, 10, 30)`, id);
  return id;
}

test('onaylı faturada sarı "Kontrol bekleyen alan" ve "Onaydan önce" başlığı yoktur; onaysızda vardır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const onayli = hazirla(db, 'EKR-1', 'onaylandi', '2026-12-01');
  const bekleyen = hazirla(db, 'EKR-2', 'okundu', '2026-12-01');
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${onayli}`);
  await expect(page.locator('#fa-kontrol')).toContainText('Kontrol listesi');
  await expect(page.locator('#fa-kontrol')).not.toContainText('Onaydan önce');
  await expect(page.locator('#fa-sabit-toplam [data-t=fark]')).not.toBeEmpty();
  await expect(page.locator('#fa-sabit-toplam [data-t=kontrol]')).toBeHidden();
  await page.goto(`${eczam.base}/#faturalar?fatura=${bekleyen}`);
  await expect(page.locator('#fa-kontrol')).toContainText('Onaydan önce kontrol listesi');
  await expect(page.locator('#fa-sabit-toplam [data-t=kontrol]')).toBeVisible();
});

test('kilitli dönem: listede ve ayrıntıda neden yazar, Stoğa al kapalıdır; elle yeni faturada tarih uyarılır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  db.prepare("INSERT INTO ayarlar (anahtar, deger) VALUES ('donem_kilidi', '2026-10-31') ON CONFLICT (anahtar) DO UPDATE SET deger = excluded.deger").run();
  const id = hazirla(db, 'EKR-3', 'onaylandi', '2026-10-15');
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar`);
  await page.locator('#fa-donem').selectOption('tum');
  await expect(page.locator(`#fa-liste-kart tr[data-id="${id}"]`)).toContainText('Stoğa alınmadı: dönem kilitli');
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(page.locator('#fa-stok-nedeni')).toContainText('Stoğa alınmadı: dönem kilitli (31.10.2026): bu fatura işlenemez');
  await expect(page.locator('#fa-stok')).toBeDisabled();
  await expect(page.locator('#fa-stok')).toHaveAttribute('title', 'Dönem kilitli (31.10.2026): bu fatura işlenemez.');

  await page.locator('#fa-geri').click();
  await page.locator('#fa-elle').evaluate((el) => el.click());
  const tarih = page.locator('#fa-form [name=tarih]');
  await expect(page.locator('#fa-kilit-uyari')).toBeHidden();
  await tarih.fill('2026-10-20');
  await expect(page.locator('#fa-kilit-uyari')).toHaveText('Dönem kilitli (31.10.2026): bu tarihli fatura işlenemez.');
  await tarih.fill('2026-11-02');
  await expect(page.locator('#fa-kilit-uyari')).toBeHidden();
});
