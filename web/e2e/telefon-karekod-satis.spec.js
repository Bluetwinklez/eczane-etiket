// Telefonda karekodlu satış: tekrar okutulan kutu, miadı geçmiş kutu, çıkarılan kutu, kuyruk; otomatik stok seçimi (iPhone 13). Veriler sentetiktir.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const SUBE = "(SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin')";
const BARKOD = '8690000077018';
const GS = '\x1d';
const gun = (fark) => new Date(Date.now() + 3 * 3600000 + fark * 86400000).toISOString().slice(0, 10);
const kod = (seri, parti, skt) => `010${BARKOD}21${seri}${GS}17${skt.slice(2).replaceAll('-', '')}10${parti}`;
const S1 = kod('TK1', 'B', gun(60));
const S2 = kod('TK2', 'B', gun(60));
const GECMIS = kod('TK9', 'A', gun(-1));
const hatalar = [];

function urunEkle({ veritabani: db }) {
  const id = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Sentetik Karekodlu', ?, 1, 20)").run(BARKOD).lastInsertRowid);
  db.prepare(`INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ${SUBE}, 8) ON CONFLICT (ilac_id, sube_id) DO UPDATE SET stok = 8`).run(id);
  const parti = db.prepare(`INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, ${SUBE}, ?, ?, ?, ?)`);
  parti.run(id, 'A', gun(-1), 3, 3);
  parti.run(id, 'B', gun(60), 5, 5);
  return id;
}
const stok = (eczam, id) => eczam.veritabani.prepare(`SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ${SUBE}`).get(id).stok;
const partiB = (eczam, id) => eczam.veritabani.prepare("SELECT miktar FROM ilac_partileri WHERE ilac_id = ? AND parti_no = 'B'").get(id).miktar;
const seriler = (eczam, id) => eczam.veritabani.prepare('SELECT seri_no FROM karekod_hareketleri WHERE ilac_id = ? ORDER BY seri_no').all(id).map((r) => r.seri_no);
const kuyruk = (page) => page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('eczanem:kuyruk') || '[]'));
const oku = (page, k) => page.evaluate((metin) => globalThis.sahteOku(metin), k);

// Kamera yerine kodu doğrudan veren sahte okuyucu
async function kameraAc(page) {
  await page.evaluate(() => {
    Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getVideoTracks: () => [] }) } });
    class SahteOkuyucu {
      async decodeFromConstraints(_kisit, _video, geri) { globalThis.sahteOku = (metin) => geri({ getText: () => metin }); }
      reset() {}
    }
    globalThis.ZXing = { DecodeHintType: { POSSIBLE_FORMATS: 2, TRY_HARDER: 3 }, BarcodeFormat: { EAN_13: 7, EAN_8: 6, CODE_128: 4, QR_CODE: 11, DATA_MATRIX: 5 }, BrowserMultiFormatReader: SahteOkuyucu };
  });
  await page.locator('#ua-kamera').click();
  await page.waitForFunction(() => globalThis.sahteOku);
}
async function satisAc(page, eczam, id) {
  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  await expect(page.locator('#ua-kamera')).toBeVisible();
  // Çevrimdışı okutma katalogdan ürün bulur: katalog ve kampanyalar inene kadar beklenir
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
  await kameraAc(page);
}
const adet = (page, id) => page.locator('#hs-sepet .satir', { has: page.locator(`[data-arti="${id}"]`) }).locator('> b');

test.beforeEach(async ({ page, eczam }) => {
  hatalar.length = 0;
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
});
test.afterEach(() => expect(hatalar).toEqual([]));

test('aynı kutu ne kadar sonra okutulursa okutulsun sepete bir kez girer; satılan kutu yeniden okutulamaz', async ({ page, eczam }) => {
  const id = urunEkle(eczam);
  await satisAc(page, eczam, id);
  await oku(page, S1);
  await expect(adet(page, id)).toHaveText('1');
  await page.waitForTimeout(2700); // okuyucunun aynı metni yok saydığı 2,5 saniye geçsin
  await oku(page, S1);
  await expect(page.locator('.toast')).toContainText('Bu kutu sepette zaten var.');
  await expect(adet(page, id)).toHaveText('1');
  // Düz barkod ve elle artırma sınırsızdır; karekod sayısı değişmez
  await page.locator('#ua-ara').fill(BARKOD);
  await expect(adet(page, id)).toHaveText('2');
  await page.locator(`[data-arti="${id}"]`).click();
  await expect(adet(page, id)).toHaveText('3');
  const istek = page.waitForRequest((r) => r.url().endsWith('/api/satislar') && r.method() === 'POST');
  await page.locator('#hs-tamamla').click();
  const govde = (await istek).postDataJSON();
  expect(govde.karekodlar).toEqual([S1]);
  expect(govde.okutulan_partiler).toEqual([{ ilac_id: id, parti_no: 'B' }]);
  await page.locator('#hs-yeni').click();
  expect([stok(eczam, id), partiB(eczam, id), seriler(eczam, id)]).toEqual([5, 2, ['TK1']]);
  await oku(page, S2);
  await expect(adet(page, id)).toHaveText('1');
  await oku(page, S1);
  await expect(page.locator('.toast')).toContainText('Bu kutu daha önce satılmış.');
  await expect(adet(page, id)).toHaveText('1');
});

test('miadı geçmiş kutu bağlantılı ve bağlantısız sepete alınmaz; öneri geçerli partiyi gösterir', async ({ page, context, eczam }) => {
  const id = urunEkle(eczam);
  await satisAc(page, eczam, id);
  await oku(page, GECMIS);
  const metin = `Bu kutunun son kullanma tarihi geçmiş (${gun(-1).split('-').reverse().join('.')}). Satılamaz.`;
  await expect(page.locator('.toast')).toContainText(metin);
  await expect(page.locator('#hs-sepet')).toContainText('Sepet boş');
  await oku(page, S1);
  await expect(page.locator('#hs-sepet')).toContainText(`önce SKT ${gun(60).split('-').reverse().join('.')} partiyi verin (60 gün)`);
  await context.setOffline(true);
  await oku(page, kod('TK8', 'A', gun(-1)));
  await expect(page.locator('.toast')).toContainText(metin);
  await expect(adet(page, id)).toHaveText('1');
});

test('iki okutulmuş kutudan seçilen çıkar; kalan kutunun karekodu gider', async ({ page, eczam }) => {
  const id = urunEkle(eczam);
  await satisAc(page, eczam, id);
  await oku(page, S1);
  await expect(adet(page, id)).toHaveText('1');
  await oku(page, S2);
  await expect(adet(page, id)).toHaveText('2');
  await page.locator(`[data-eksi="${id}"]`).click();
  const sayfa = page.locator('.sayfa', { hasText: 'Hangi kutu çıkarılsın?' });
  await expect(sayfa).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).include('.sayfa').withRules(['color-contrast', 'button-name']).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await sayfa.locator('[data-kutu]', { hasText: 'Seri TK1' }).click();
  await expect(adet(page, id)).toHaveText('1');
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.sayfa')).toContainText('Satış tamamlandı');
  expect(seriler(eczam, id)).toEqual(['TK2']);
  expect(partiB(eczam, id)).toBe(4);
});

test('bağlantı yokken okutulan iki kutunun karekodu kuyrukta durur ve bir kez yazılır', async ({ page, context, eczam }) => {
  const id = urunEkle(eczam);
  await satisAc(page, eczam, id);
  await context.setOffline(true);
  await oku(page, S1);
  await expect(adet(page, id)).toHaveText('1');
  await oku(page, S2);
  await expect(adet(page, id)).toHaveText('2');
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.sayfa')).toContainText('Satış kuyruğa alındı');
  const [kayit] = await kuyruk(page);
  expect(kayit.govde.karekodlar).toEqual([S1, S2]);
  expect(kayit.govde.cevrimdisi_gunu).toBe(gun(0));
  await context.setOffline(false);
  await expect.poll(() => kuyruk(page).then((k) => k.length), { timeout: 15000 }).toBe(0);
  expect([stok(eczam, id), partiB(eczam, id), seriler(eczam, id)]).toEqual([6, 3, ['TK1', 'TK2']]);
});

test('kabul edilmeyen çevrimdışı satış satış ekranında açılınca karekodları korur', async ({ page, context, eczam }) => {
  const id = urunEkle(eczam);
  await satisAc(page, eczam, id);
  await context.setOffline(true);
  await oku(page, S1);
  await expect(adet(page, id)).toHaveText('1');
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.sayfa')).toContainText('Satış kuyruğa alındı');
  eczam.veritabani.prepare('UPDATE ilaclar SET satis_fiyati = 25 WHERE id = ?').run(id);
  await context.setOffline(false);
  await expect.poll(() => kuyruk(page).then((k) => k[0]?.ret?.kod), { timeout: 15000 }).toBe('tutar_degisti');
  await page.goto(eczam.base + '/mobil/#/ozet');
  await page.reload();
  await page.locator('[data-ret-ac]').click();
  await page.locator('[data-kayit-sepet]').click();
  await expect(adet(page, id)).toHaveText('1');
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.sayfa')).toContainText('Satış tamamlandı');
  expect([seriler(eczam, id), partiB(eczam, id)]).toEqual([['TK1'], 4]);
});

test('kendiliğinden onay açık gelir, seçim cihazda kalır; taslak kendi seçimini korur', async ({ page, eczam }) => {
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const kutu = page.locator('#ft-otomatik-stok');
  await expect(kutu).toBeChecked();
  await page.locator('#ft-secenek > summary').click();
  await expect(page.locator('#ft-secenek')).toContainText('Sorunsuz fatura onaylanıp stoğa eklenir');
  await kutu.uncheck();
  await page.reload();
  await expect(kutu).not.toBeChecked();
  await page.locator('#ft-secenek > summary').click();
  await kutu.check();
  await page.reload();
  await expect(kutu).toBeChecked();
  const resim = await page.evaluate(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'taslak.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await expect(page.locator('#ft-taslak-durum')).toContainText('Taslak cihaza kaydedildi.');
  await page.reload();
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  await expect(kutu).toBeChecked();
  // İşaret kaldırılıp sayfa hemen kapanırsa taslak arkada yazılamamış olabilir; işaret geri gelmemeli
  await page.locator('#ft-secenek > summary').click();
  await kutu.uncheck();
  await page.reload();
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  await expect(kutu).not.toBeChecked();
  // Kaldırılmış taslak, cihazdaki seçim sonradan açılsa da kendi seçimiyle açılır
  await kutu.evaluate((k) => k.dispatchEvent(new Event('change', { bubbles: true })));
  await expect.poll(() => page.evaluate(() => new Promise((coz) => {
    globalThis.localStorage.setItem('eczam:fatura-kendi-onay', 'true');
    setTimeout(() => coz(globalThis.localStorage.getItem('eczam:fatura-kendi-onay')), 300);
  }))).toBe('true');
  await page.reload();
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  await expect(kutu).not.toBeChecked();
  // Cihazda hiç seçim yapılmadıysa taslaktaki kapalı değer eski sürümden kalmıştır; kutu açık gelir
  await page.evaluate(() => globalThis.localStorage.removeItem('eczam:fatura-kendi-onay'));
  await page.reload();
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  await expect(kutu).toBeChecked();
});
