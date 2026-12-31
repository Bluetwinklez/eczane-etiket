// Telefonda görünen tutar ile satılan tutar, değişen fiyat ve ciddi uyarı onayı (iPhone 13). Veriler sentetiktir, sonuçlar elle hesaplanmıştır.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const SUBE = "(SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin')";
const hatalar = [];
let gidenler = [];

function urunEkle({ veritabani: db }, ad, fiyat, { madde = null, barkod = null } = {}) {
  const id = Number(db.prepare('INSERT INTO ilaclar (ad, barkod, etken_madde, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, 1, ?)').run(ad, barkod, madde, fiyat).lastInsertRowid);
  db.prepare(`INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ${SUBE}, 20) ON CONFLICT (ilac_id, sube_id) DO UPDATE SET stok = 20`).run(id);
  return id;
}
function ciftEkle(eczam, seviye = 'ciddi') {
  eczam.veritabani.prepare("INSERT INTO etkilesimler (madde_a, madde_b, seviye, aciklama) VALUES ('denemeka', 'denemekb', ?, 'Deneme kuralı')").run(seviye);
  return [urunEkle(eczam, 'Uyarılı Bir', 20, { madde: 'denemeka' }), urunEkle(eczam, 'Uyarılı İki', 30, { madde: 'denemekb' })];
}
const satislar = ({ veritabani: db }) => db.prepare(`SELECT toplam_tutar AS tutar, musteri_id AS musteri, etkilesim_onaylayan_id IS NOT NULL AS onayli,
  (SELECT GROUP_CONCAT(ilac_id || 'x' || adet) FROM satis_kalemleri WHERE satis_id = satislar.id) AS kalemler FROM satislar ORDER BY id`).all().map((s) => ({ ...s }));
const kuyruk = (page) => page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('eczanem:kuyruk') || '[]'));

async function satisAc(page, eczam, id) {
  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  await expect(page.locator('#ua-ara')).toBeVisible();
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
}
async function sepeteEkle(page, ad) {
  await page.locator('#ua-ara').fill(ad);
  await page.locator('#ua-sonuc button', { hasText: ad }).click();
  await expect(page.locator('#hs-sepet')).toContainText(ad);
}
async function kontrast(page, secici) {
  for (const tema of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
    const { violations } = await new AxeBuilder({ page }).include(secici).withRules(['color-contrast', 'button-name', 'label']).analyze();
    expect(violations.map((v) => [tema, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  }
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}
const tutar = (page) => page.locator('#hs-tutar .tutar');
const tamamla = (page) => page.locator('#hs-tamamla').click();
const soru = (page) => page.locator('.sayfa', { has: page.locator('#hs-ciddi-evet') });
const bitti = (page) => expect(page.locator('.sayfa', { has: page.locator('#hs-yeni') })).toContainText('Satış tamamlandı');

test.beforeEach(async ({ page, eczam }) => {
  hatalar.length = 0;
  gidenler = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/satislar')) gidenler.push({ ...r.postDataJSON(), anahtar: r.headers()['idempotency-key'] });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
});
test.afterEach(() => expect(hatalar).toEqual([]));

test('100 TL ürüne %20 yazılınca ekranda hemen 80,00 görünür, 8000 kuruş gider, fiş 80,00 olur; soru çıkmaz', async ({ page, eczam }) => {
  const id = urunEkle(eczam, 'İndirimli Sentetik', 100);
  // Kasanın yanıtı gecikse de tutar telefonda aynı kuralla hesaplanır
  let birak;
  const bekle = new Promise((coz) => { birak = coz; });
  await page.route('**/api/satislar/onizleme', async (rota) => { await bekle; await rota.continue(); });
  await satisAc(page, eczam, id);
  await sepeteEkle(page, 'İndirimli Sentetik');
  await expect(tutar(page)).toHaveText('100,00 TL');
  await page.locator('#hs-ek summary').click();
  await page.locator('#hs-indirim').pressSequentially('20');
  await expect(page.locator('#hs-indirim')).toBeFocused();
  await expect(tutar(page)).toHaveText('80,00 TL');
  await expect(page.locator('#hs-tutar')).toContainText('Tahmini toplam');
  birak();
  await expect(page.locator('#hs-tutar small').first()).toHaveText('Toplam');
  await expect(page.locator('#hs-tutar')).toContainText('İndirim: 20,00 TL');
  await expect(tutar(page)).toHaveText('80,00 TL');
  await kontrast(page, '#hs-alt');
  // Okunamayan indirim toplama yansımaz ve satışa gitmez
  await page.locator('#hs-indirim').fill('20x');
  await expect(tutar(page)).toHaveText('100,00 TL');
  await page.locator('#hs-indirim').fill('20');
  await expect(tutar(page)).toHaveText('80,00 TL');
  await tamamla(page);
  await bitti(page);
  await expect(page.locator('.sayfa .tutar')).toHaveText('80,00 TL');
  expect(gidenler.map((g) => [g.gosterilen_toplam_kurus, g.indirim_yuzdesi, g.ciddi_etkilesim_onayi])).toEqual([[8000, 20, undefined]]);
  expect(satislar(eczam).map((s) => s.tutar)).toEqual([80]);
});

test('fiyat arada değişirse satış yazılmaz: eski ve yeni tutar görünür, sepet, kutu, müşteri ve indirim durur; yeniden dokununca bir kez satılır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const barkod = '8690000077018';
  const id = urunEkle(eczam, 'Zamlanan Sentetik', 100, { barkod });
  const musteri = Number(db.prepare("INSERT INTO musteriler (ad_soyad) VALUES ('Sentetik Alıcı')").run().lastInsertRowid);
  await satisAc(page, eczam, id);
  const skt = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
  const karekod = `010${barkod}21ONAY1\x1d17${skt.slice(2).replaceAll('-', '')}10P1`;
  await page.evaluate(async ({ urunId, kod }) => {
    const urun = await (await globalThis.fetch('/api/ilaclar/' + urunId)).json();
    globalThis.EczamSepet.ekle(urun, 1, { ham: kod, karekod: globalThis.EczamGS1.karekodCoz(kod) });
  }, { urunId: id, kod: karekod });
  await page.locator('#hs-ek summary').click();
  await page.locator('#hs-musteri').click();
  await page.locator('#ms-liste button', { hasText: 'Sentetik Alıcı' }).click();
  await page.locator('#hs-indirim').fill('10');
  await expect(tutar(page)).toHaveText('90,00 TL');
  await expect(page.locator('#hs-tutar small').first()).toHaveText('Toplam');
  db.prepare('UPDATE ilaclar SET satis_fiyati = 120 WHERE id = ?').run(id);
  await tamamla(page);
  const not = page.locator('#hs-degisen');
  await expect(not).toContainText('90,00 TL yerine 108,00 TL');
  await expect(tutar(page)).toHaveText('108,00 TL');
  await expect(page.locator('#hs-sepet')).toContainText('120,00 TL × 1');
  await expect(page.locator('#hs-ek')).toContainText('Sentetik Alıcı');
  await expect(page.locator('#hs-indirim')).toHaveValue('10');
  await expect(not).toBeInViewport({ ratio: 1 });
  await kontrast(page, '#hs-alt');
  await page.waitForTimeout(1200); // kendiliğinden yeniden gönderilmez
  expect(gidenler).toHaveLength(1);
  expect(satislar(eczam)).toEqual([]);
  await tamamla(page);
  await bitti(page);
  expect(gidenler.map((g) => g.gosterilen_toplam_kurus)).toEqual([9000, 10800]);
  expect(gidenler.map((g) => g.karekodlar)).toEqual([[karekod], [karekod]]);
  expect(gidenler[0].anahtar).not.toBe(gidenler[1].anahtar);
  expect(gidenler[0].yerel_aktarim_id).toBe(gidenler[1].yerel_aktarim_id);
  expect(satislar(eczam)).toEqual([{ tutar: 108, musteri, onayli: 0, kalemler: `${id}x1` }]);
});

test('ciddi eşleşme sorulur: hayır satmaz, evet yalnız o sepet için geçerlidir', async ({ page, eczam }) => {
  const [a, b] = ciftEkle(eczam);
  await satisAc(page, eczam, b);
  await sepeteEkle(page, 'Uyarılı Bir');
  await sepeteEkle(page, 'Uyarılı İki');
  await expect(page.locator('#hs-sepet')).toContainText('Ciddi etkileşim');
  await tamamla(page);
  await expect(soru(page)).toContainText('Uyarılı Bir + Uyarılı İki');
  await kontrast(page, '.sayfa');
  await page.locator('#hs-ciddi-hayir').click();
  await expect(soru(page)).toHaveCount(0);
  expect([gidenler, satislar(eczam)]).toEqual([[], []]);
  // Onaydan sonra tutar değişir, sonra sepet değişir: onay düşer, yeniden sorulur
  await expect(page.locator('#hs-tutar small').first()).toHaveText('Toplam');
  eczam.veritabani.prepare('UPDATE ilaclar SET satis_fiyati = 25 WHERE id = ?').run(a);
  await tamamla(page);
  await page.locator('#hs-ciddi-evet').click();
  await expect(page.locator('#hs-degisen')).toContainText('50,00 TL yerine 55,00 TL');
  await page.locator(`[data-arti="${a}"]`).click();
  await expect(page.locator('#hs-degisen')).toBeHidden();
  await expect(tutar(page)).toHaveText('80,00 TL');
  await tamamla(page);
  await expect(soru(page)).toBeVisible();
  await page.locator('#hs-ciddi-evet').click();
  await bitti(page);
  expect(gidenler.map((g) => [g.gosterilen_toplam_kurus, g.ciddi_etkilesim_onayi])).toEqual([[5000, true], [8000, true]]);
  expect(satislar(eczam)).toEqual([{ tutar: 80, musteri: null, onayli: 1, kalemler: `${a}x2,${b}x1` }]);
});

test('uyarı yanıtı gelmediyse sunucu durdurur: dönen uyarı sorulur, evet denince bir kez satılır', async ({ page, eczam }) => {
  const [a, b] = ciftEkle(eczam);
  await page.route('**/api/etkilesimler/kontrol', (rota) => rota.fulfill({ status: 500, json: { error: 'Deneme' } }));
  await satisAc(page, eczam, b);
  await sepeteEkle(page, 'Uyarılı Bir');
  await sepeteEkle(page, 'Uyarılı İki');
  await tamamla(page);
  await expect(soru(page)).toContainText('Uyarılı Bir + Uyarılı İki');
  expect(satislar(eczam)).toEqual([]);
  await page.locator('#hs-ciddi-evet').click();
  await bitti(page);
  expect(gidenler.map((g) => g.ciddi_etkilesim_onayi)).toEqual([undefined, true]);
  expect(gidenler[0].anahtar).not.toBe(gidenler[1].anahtar);
  expect(satislar(eczam)).toEqual([{ tutar: 50, musteri: null, onayli: 1, kalemler: `${a}x1,${b}x1` }]);
});

test('orta düzey uyarı yalnız gösterilir, satış sorusuz biter', async ({ page, eczam }) => {
  const [, b] = ciftEkle(eczam, 'orta');
  await satisAc(page, eczam, b);
  await sepeteEkle(page, 'Uyarılı Bir');
  await sepeteEkle(page, 'Uyarılı İki');
  await expect(page.locator('#hs-sepet')).toContainText('Orta etkileşim');
  await tamamla(page);
  await bitti(page);
  expect(satislar(eczam)).toHaveLength(1);
});

test('bağlantı yokken bilinmeyen ciddi uyarı satışı durdurmaz: kuyruktan bir kez yazılır, uyarı ekrana gelir', async ({ page, context, eczam }) => {
  const [a, b] = ciftEkle(eczam);
  await satisAc(page, eczam, b);
  await context.setOffline(true);
  await sepeteEkle(page, 'Uyarılı Bir');
  await sepeteEkle(page, 'Uyarılı İki');
  await expect(tutar(page)).toHaveText('50,00 TL');
  await expect(page.locator('#hs-tutar')).toContainText('Bağlantı gelince denetlenecek');
  await tamamla(page);
  await expect(page.locator('.sayfa')).toContainText('Satış kuyruğa alındı');
  await page.locator('.sayfa-kapat').last().click();
  expect(await kuyruk(page)).toHaveLength(1);
  await context.setOffline(false);
  const uyari = page.locator('.sayfa', { hasText: 'Satışta kayıtlı ciddi uyarı var' });
  await expect(uyari).toContainText('Uyarılı Bir + Uyarılı İki', { timeout: 15000 });
  await expect(uyari).not.toContainText('Görevler ekranına');
  await kontrast(page, '.sayfa');
  expect(await kuyruk(page)).toEqual([]);
  expect(satislar(eczam)).toEqual([{ tutar: 50, musteri: null, onayli: 0, kalemler: `${a}x1,${b}x1` }]);
});

test('bağlantıda öğrenilen ciddi uyarı bağlantı kopunca da sorulur; onay kuyrukla gider', async ({ page, context, eczam }) => {
  const [a, b] = ciftEkle(eczam);
  const c = urunEkle(eczam, 'Uyarısız Üç', 10);
  await satisAc(page, eczam, c);
  await sepeteEkle(page, 'Uyarılı Bir');
  await sepeteEkle(page, 'Uyarılı İki');
  await expect(page.locator('#hs-sepet')).toContainText('Ciddi etkileşim');
  await context.setOffline(true);
  await sepeteEkle(page, 'Uyarısız Üç');
  await tamamla(page);
  await expect(soru(page)).toContainText('Uyarılı Bir + Uyarılı İki');
  await page.locator('#hs-ciddi-evet').click();
  await expect(page.locator('.sayfa')).toContainText('Satış kuyruğa alındı');
  await context.setOffline(false);
  await expect.poll(() => kuyruk(page).then((k) => k.length), { timeout: 15000 }).toBe(0);
  expect(satislar(eczam)).toEqual([{ tutar: 60, musteri: null, onayli: 1, kalemler: `${a}x1,${b}x1,${c}x1` }]);
});
