// Telefonda açık duran "kuyruğa alındı" penceresi sunucunun yanıtıyla değişir; borçlu listesi sayfa sayfa gelir (iPhone 13). Veriler sentetiktir.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const SUBE = "(SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin')";
const kuyruk = (page) => page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('eczanem:kuyruk') || '[]'));
const satisSayisi = ({ veritabani: db }) => db.prepare('SELECT COUNT(*) AS n FROM satislar').get().n;

async function kontrast(page) {
  for (const tema of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
    const { violations } = await new AxeBuilder({ page }).include('.sayfa').withRules(['color-contrast', 'button-name']).analyze();
    expect(violations.map((v) => [tema, v.id])).toEqual([]);
  }
}

// 100 TL'lik ürün bağlantı yokken satılır; sonuç penceresi açık kalır
async function cevrimdisiSat(page, context, eczam) {
  const db = eczam.veritabani;
  const id = Number(db.prepare("INSERT INTO ilaclar (ad, alis_fiyati, satis_fiyati) VALUES ('Bekleyen Krem', 1, 100)").run().lastInsertRowid);
  db.prepare(`INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ${SUBE}, 20) ON CONFLICT (ilac_id, sube_id) DO UPDATE SET stok = 20`).run(id);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  await expect.poll(() => page.evaluate((urunId) => new Promise((coz) => {
    const ac = globalThis.indexedDB.open('eczam-mobil-katalog', 1);
    ac.onerror = () => coz(false);
    ac.onsuccess = () => {
      const vt = ac.result;
      if (!vt.objectStoreNames.contains('meta')) return coz(false);
      const tx = vt.transaction(['meta', 'urunler']);
      const meta = tx.objectStore('meta').get('durum');
      const urun = tx.objectStore('urunler').get(urunId);
      tx.oncomplete = () => { vt.close(); coz(Boolean(meta.result?.tamam && meta.result.kampanyalar && urun.result)); };
    };
  }), id), { timeout: 15000 }).toBe(true);
  await context.setOffline(true);
  await page.locator('#ua-ara').fill('Bekleyen Krem');
  await page.locator('#ua-sonuc button', { hasText: 'Bekleyen Krem' }).click();
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.sayfa')).toContainText('Müşteriden alınacak nakit');
  await expect(page.locator('.sayfa .tutar')).toHaveText('100,00 TL');
  return id;
}

test('fiyat 100 → 135 olunca açık pencere "kaydedilmedi" der, tahsilat yazısı kalkar, kayıt incelenir', async ({ page, context, eczam }) => {
  const id = await cevrimdisiSat(page, context, eczam);
  eczam.veritabani.prepare('UPDATE ilaclar SET satis_fiyati = 135 WHERE id = ?').run(id);
  await context.setOffline(false);
  const sayfa = page.locator('.sayfa');
  await expect(sayfa).toContainText('Bu satış kaydedilmedi', { timeout: 15000 });
  await expect(sayfa).toHaveCount(1);
  await expect(sayfa).not.toContainText('Müşteriden alınacak nakit');
  await expect(sayfa.locator('.satir', { hasText: 'Eski tutar' })).toContainText('100,00 TL');
  await expect(sayfa.locator('.satir', { hasText: 'Yeni tutar' })).toContainText('135,00 TL');
  await kontrast(page);
  expect(satisSayisi(eczam)).toBe(0);
  expect(await kuyruk(page)).toHaveLength(1);
  await sayfa.getByRole('button', { name: 'Şimdi incele' }).click();
  await expect(sayfa).toHaveCount(1);
  await expect(sayfa).toContainText('Bekleyen kayıtlar');
  await expect(sayfa).toContainText('Bekleyen Krem');
  await expect(sayfa.locator('.satir', { hasText: 'Fark' })).toContainText('35,00 TL');
});

test('kabul edilen satışta açık pencere fiş numarasını gösterir', async ({ page, context, eczam }) => {
  await cevrimdisiSat(page, context, eczam);
  await context.setOffline(false);
  await expect(page.locator('.sayfa')).toContainText('Satış kaydedildi', { timeout: 15000 });
  const { id, toplam_tutar } = eczam.veritabani.prepare('SELECT id, toplam_tutar FROM satislar').get();
  expect(toplam_tutar).toBe(100);
  await expect(page.locator('.sayfa')).toContainText(`Fiş no #${id}`);
  await expect(page.locator('.sayfa')).not.toContainText('kuyruğa');
  expect(await kuyruk(page)).toEqual([]);
});

test('250 borçlu: ilk 100 satır gelir, toplam hepsinindir; arama sunucudadır, sağlık notu ve adres telefona inmez', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  db.exec('DELETE FROM cari_hareketler');
  // Borçlar 1..250 TL: toplam 250 × 251 / 2 = 31.375 TL
  for (let i = 1; i <= 250; i++) {
    const id = Number(db.prepare('INSERT INTO musteriler (ad_soyad, telefon, saglik_notu, adres) VALUES (?, ?, ?, ?)').run(`Borçlu Sentetik ${i}`, `0555000${String(i).padStart(4, '0')}`, 'UYDURMA NOT', 'UYDURMA ADRES').lastInsertRowid);
    db.prepare(`INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, ${SUBE}, 'borc', ?, 'Deneme borcu')`).run(id, i);
  }
  await girisYap(page.request, eczam);
  const yanitlar = [];
  page.on('response', async (r) => { if (/^\/api\/(veresiye|musteriler)$/.test(new URL(r.url()).pathname)) yanitlar.push(await r.text()); });
  await page.goto(eczam.base + '/mobil/#/musteriler');
  await expect(page.locator('#m-liste [data-id]')).toHaveCount(100);
  await page.locator('[data-sekme="borclu"]').click();
  const satirlar = page.locator('#m-liste [data-id]');
  const toplam = page.locator('#m-liste .tutar');
  await expect(toplam).toHaveText('31.375,00 TL');
  await expect(satirlar).toHaveCount(100);
  await expect(satirlar.first()).toContainText('250,00 TL');
  await expect(page.locator('#m-sayfa')).toHaveText('250 müşteriden 100 tanesi gösteriliyor');
  await page.locator('#m-devam').click();
  await expect(satirlar).toHaveCount(200);
  await expect(toplam).toHaveText('31.375,00 TL');
  await page.locator('#m-devam').click();
  await expect(satirlar).toHaveCount(250);
  await expect(page.locator('#m-devam')).toBeHidden();
  expect(new Set(await satirlar.evaluateAll((l) => l.map((x) => x.dataset.id))).size).toBe(250);
  await page.locator('#m-ara').fill('sentetik 0250');
  await expect(satirlar).toHaveCount(1);
  await expect(satirlar).toContainText('Borçlu Sentetik 250');
  expect(yanitlar.join()).not.toContain('UYDURMA');
});
