/* global document, getComputedStyle -- page.evaluate icindeki kod tarayicida calisir */
// Stok Analizi ekrani: kartlar suzgec olarak calisir, SKT sekmesi partileri gosterir, siralama ve arama,
// Excel baglantisi donemi izler; telefon genisliginde yatay tasma olmaz.
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const { test, expect, girisYap } = require('./yardimcilar');
// SKT gunu eczanenin yerel gunune gore kurulur: gece 00:00-03:00 arasi UTC gunu bir gun geride kalir
const { yerelGun } = require('../server/zaman');

const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';
async function goruntu(page, ad) {
  if (!GORUNTU) return;
  mkdirSync(GORUNTU, { recursive: true });
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(GORUNTU, ad), fullPage: true });
}

test('stok analizi ekrani: suzgec kartlari, SKT takibi, siralama, Excel ve telefon', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const vt = eczam.veritabani;
  const urun = (ad, stok, alis) => {
    const id = Number(vt.prepare('INSERT INTO ilaclar (ad, alis_fiyati, satis_fiyati) VALUES (?, ?, ?)').run(ad, alis, alis * 2).lastInsertRowid);
    vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)').run(id, stok);
    return id;
  };
  const hizli = urun('E2E HIZLI GIDEN', 4, 10);
  urun('E2E RAFTA BEKLEYEN', 40, 2500);
  const skt = urun('E2E MIADI YAKIN', 30, 3);
  for (const [id, adet] of [[hizli, 60], [skt, 30]]) {
    const sid = Number(vt.prepare("INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, tarih) VALUES (1, ?, ?, datetime('now', '-2 days'))").run(adet * 10, adet * 10).lastInsertRowid);
    vt.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, ?, ?, 10, 5, ?)').run(sid, id, 'x', adet, adet * 10);
  }
  vt.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, 1, 'P-YAKIN', ?, 20, 20)").run(skt, yerelGun(10));

  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#stok-analizi');
  await expect(page.locator('#sa-kartlar')).toContainText('Satmayan');
  await expect(page.locator('#sa-icerik')).toContainText('E2E HIZLI GIDEN');
  await goruntu(page, 'stok-analizi.png');

  // Kart = suzgec
  await page.locator('#sa-kartlar [data-suz="satmayan"]').click();
  await expect(page.locator('#sa-icerik')).toContainText('E2E RAFTA BEKLEYEN');
  await expect(page.locator('#sa-icerik')).not.toContainText('E2E HIZLI GIDEN');
  await page.locator('#sa-kartlar [data-suz="bitecek"]').click();
  await expect(page.locator('#sa-icerik tbody')).toContainText('E2E HIZLI GIDEN');
  await expect(page.locator('#sa-icerik tbody')).not.toContainText('E2E RAFTA BEKLEYEN');

  // Arama ve siralama
  await page.locator('#sa-icerik [data-suz=""]').click();
  await page.locator('#sa-ara').fill('rafta');
  const satirlar = page.locator('#sa-icerik tbody tr');
  await expect(satirlar).toHaveText([/E2E RAFTA BEKLEYEN/]);
  await page.locator('#sa-ara').fill('');
  await expect(satirlar.filter({ hasText: 'E2E MIADI YAKIN' })).toBeVisible();
  await page.locator('[data-sira="stok_degeri"]').click();
  await expect(satirlar.first()).toContainText('E2E RAFTA BEKLEYEN');

  // SKT takibi. Aramaya yazip hemen sekme degistirilince gecikmeli arama urun listesini SKT tablosunun ustune cizmez
  await page.locator('#sa-ara').fill('e2e');
  await page.locator('[data-sekme="skt"]').click();
  const satir = page.locator('#sa-icerik tr', { hasText: 'P-YAKIN' });
  await expect(satir).toContainText('E2E MIADI YAKIN');
  await expect(satir).toContainText('10 gün');
  await expect(satir).toContainText('depoya iade');
  await goruntu(page, 'stok-analizi-skt.png');

  // Donem degisince Excel baglantisi izler
  await page.locator('#sa-gun').selectOption('90');
  await expect(page.locator('#sa-excel')).toHaveAttribute('href', /gun=90/);
  const indir = page.waitForEvent('download');
  await page.locator('#sa-excel').click();
  expect((await indir).suggestedFilename()).toMatch(/^stok-analizi-90-gun-.*\.xlsx$/);

  // Urun adina tiklayinca ilac karti acilir
  await page.locator('[data-sekme="urun"]').click();
  await page.locator('#sa-icerik [data-kart]', { hasText: 'E2E HIZLI GIDEN' }).click();
  await expect(page).toHaveURL(/#ilac-karti/);

  // Telefon genisligi
  await page.goto(eczam.base + '/#stok-analizi');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#sa-icerik')).toContainText('E2E HIZLI GIDEN');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await goruntu(page, 'stok-analizi-telefon.png');
  expect(hatalar).toEqual([]);
});

test('stok analizi: siralanabilen sutun basliklari diger basliklarla ayni yazi bicimindedir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto(eczam.base + '/#stok-analizi');
  const dugme = page.locator('th .fa-sirala').first();
  await expect(dugme).toBeVisible();
  // Tarayici dugmeye text-transform: none verir; baslik buyuk harfliyse dugme de oyle gorunmeli
  const [th, btn] = await dugme.evaluate((b) => [getComputedStyle(b.closest('th')).textTransform, getComputedStyle(b).textTransform]);
  expect(btn).toBe(th);
});

test('stok analizi: bitecek urunlerden siparis onerisi Siparisler penceresinde acilir, taslak olusur', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const id = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('SİPARİŞ DENEME 20 TB', '8690000777001', 10, 15)").run().lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 2)').run(id);
  const sid = Number(db.prepare("INSERT INTO satislar (sube_id, ara_toplam, indirim_tutari, toplam_tutar, tarih) VALUES (1, 300, 0, 300, datetime('now', '-3 days'))").run().lastInsertRowid);
  db.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, 'SİPARİŞ DENEME 20 TB', 30, 10, 10, 300)").run(sid, id);
  const tedarikci = db.prepare('SELECT id, firma_adi FROM tedarikciler ORDER BY id LIMIT 1').get();

  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#stok-analizi');
  await page.locator('#sa-icerik [data-suz="bitecek"]').click();
  await expect(page.locator('#sa-icerik')).toContainText('SİPARİŞ DENEME 20 TB');
  await page.locator('#sa-siparis').click();
  const pencere = page.locator('.modal');
  await expect(pencere).toContainText("Stok Analizi'nden");
  // 30 gunde 30 satis, stok 2 → 30 gun icin 28
  const satir = pencere.locator('tr', { hasText: 'SİPARİŞ DENEME 20 TB' });
  await expect(satir.locator('.os-adet')).toHaveValue('28');
  const grup = pencere.locator('[data-grup]', { hasText: 'SİPARİŞ DENEME 20 TB' });
  await grup.locator('.os-ted').selectOption(String(tedarikci.id));
  await grup.locator('.os-grup').check();
  await pencere.locator('#os-olustur').click();
  await expect.poll(() => db.prepare('SELECT k.istenen_adet FROM siparis_kalemleri k WHERE k.ilac_id = ?').get(id)?.istenen_adet).toBe(28);
  expect(hatalar).toEqual([]);
});

test('ana sayfa: yonetici "Yapilacaklar"da stok durumu satirini gorur ve Stok Analizi\'ne gider', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const id = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('ANA SAYFA BİTECEK', '8690000777002', 10, 15)").run().lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 1)').run(id);
  const sid = Number(db.prepare("INSERT INTO satislar (sube_id, ara_toplam, indirim_tutari, toplam_tutar, tarih) VALUES (1, 100, 0, 100, datetime('now', '-2 days'))").run().lastInsertRowid);
  db.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, 'ANA SAYFA BİTECEK', 10, 10, 10, 100)").run(sid, id);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  const satir = page.locator('.gst-stok');
  await expect(satir).toContainText('Bitecek / tükenen');
  await satir.getByRole('link').click();
  await expect(page).toHaveURL(/#stok-analizi/);
});

test('stok analizi: kategori / tedarikci sekmesi ve "Gecen yil daha cok" karti; telefonda yatay tasma yok', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#stok-analizi');
  await expect(page.locator('#sa-kartlar')).toContainText('Geçen yıl daha çok');
  await page.getByRole('button', { name: 'Kategori / Tedarikçi' }).click();
  const icerik = page.locator('#sa-icerik');
  await expect(icerik).toContainText('Kategoriye göre');
  await expect(icerik).toContainText('Tedarikçiye göre');
  await expect(icerik).toContainText('Ağrı Kesici');
  await goruntu(page, 'stok-analizi-grup.png');
  await page.setViewportSize({ width: 390, height: 844 });
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(tasma).toBeLessThanOrEqual(1);
  expect(hatalar).toEqual([]);
});
