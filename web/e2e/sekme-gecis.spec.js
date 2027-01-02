/* global NAV, menuIcinRolUygunMu, location, document */
const { readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { test, expect, girisYap, menudenSec } = require('./yardimcilar');
const { yerelGun } = require('../server/zaman');
const app = require('../server/app');

const metin = ':is(input:not([type]), input[type=text], input[type=search], textarea):visible:enabled:not([readonly])';
const icerik = (page) => page.locator('#content:visible');
const pencere = (page) => page.getByRole('dialog');

async function kimliklerBenzersiz(page) {
  const tekrarlar = await page.evaluate(() => {
    const gorulen = new Set();
    const tekrar = new Set();
    for (const { id } of document.querySelectorAll('[id]')) {
      if (!id) continue;
      if (gorulen.has(id)) tekrar.add(id);
      gorulen.add(id);
    }
    return [...tekrar];
  });
  expect(tekrarlar).toEqual([]);
}

async function git(page, rota) {
  await page.evaluate((r) => { location.hash = r; }, rota);
  await expect(page.locator('.ust-nav a[aria-current="page"]')).toHaveAttribute('href', '#' + rota.split('?')[0]);
  await expect(icerik(page)).not.toBeEmpty();
  await kimliklerBenzersiz(page);
}

async function ac(page, eczam, rota) {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#' + rota);
  await expect(page.locator('.ust-nav a[aria-current="page"]')).toHaveAttribute('href', '#' + rota);
  await expect(icerik(page)).not.toBeEmpty();
  await kimliklerBenzersiz(page);
}

test('sayfa betiği ilk ziyarette yüklenir ve sonraki ziyarette yeniden istenmez', async ({ page, eczam }) => {
  const istekler = [];
  await page.route((url) => url.pathname === '/js/views/giderler.js', (route) => {
    istekler.push(new URL(route.request().url()));
    return route.continue();
  });
  await ac(page, eczam, 'anasayfa');
  expect(istekler).toHaveLength(0);
  await git(page, 'giderler');
  await expect(page.locator('#gider-tbody')).toBeVisible();
  expect(istekler).toHaveLength(1);
  const uygulamaBetigi = await page.locator('script[src^="js/app.js"]').getAttribute('src');
  const surum = new URL(uygulamaBetigi, eczam.base).searchParams.get('v');
  expect(surum).toBeTruthy();
  expect(istekler[0].searchParams.get('v')).toBe(surum);
  await git(page, 'anasayfa');
  await git(page, 'giderler');
  await expect(page.locator('#gider-tbody')).toBeVisible();
  expect(istekler).toHaveLength(1);
});

test('sayfa betiği isteği başarısız olunca bildirim ve yeniden deneme görünür', async ({ page, eczam }) => {
  let istekSayisi = 0;
  await page.route((url) => url.pathname === '/js/views/giderler.js', (route) => {
    istekSayisi += 1;
    return istekSayisi === 1 ? route.abort() : route.continue();
  });
  await ac(page, eczam, 'anasayfa');
  await git(page, 'giderler');
  await expect(page.locator('#toast-wrap')).toContainText('Sayfa betiği yüklenemedi.');
  await page.getByRole('button', { name: 'Yeniden dene', exact: true }).click();
  await expect(page.locator('#gider-tbody')).toBeVisible();
  expect(istekSayisi).toBe(2);
});

test('menüdeki bütün sayfalarda arama veya pencere taslağı korunur', async ({ page, eczam }) => {
  test.setTimeout(180000);
  await ac(page, eczam, 'anasayfa');
  const menu = await page.evaluate(() => NAV.filter(menuIcinRolUygunMu).map((n) => n.key));
  expect(menu.length).toBeGreaterThan(50);
  for (const rota of menu) {
    await test.step(rota, async () => {
      app.locals.apiSinirlayici.sifirla();
      await page.goto(eczam.base + '/?s1=' + rota + '#' + rota, { waitUntil: 'networkidle' });
      await expect(page.locator('.ust-nav a[aria-current="page"]')).toHaveAttribute('href', '#' + rota);
      await expect(icerik(page)).not.toBeEmpty();
      await kimliklerBenzersiz(page);
      let alan = icerik(page).locator(metin).first();
      let modal = false;
      const yeni = icerik(page).getByRole('button', { name: /^(?:\+\s*)?Yeni\b/i }).first();
      if (!(await alan.count()) && await yeni.isVisible() && await yeni.isEnabled()) {
        await yeni.click();
        await pencere(page).or(icerik(page).locator(metin)).first().waitFor({ timeout: 1200 }).catch(() => {});
        modal = await pencere(page).count() > 0;
        alan = (modal ? pencere(page) : icerik(page)).locator(metin).first();
      }
      if (!(await alan.count())) {
        const diger = rota === 'anasayfa' ? 'destek' : 'anasayfa';
        await git(page, diger);
        await git(page, rota);
        await expect(icerik(page)).not.toBeEmpty();
        console.log(`S1 | ${rota} | alan yok`);
        return;
      }
      const deger = 'S1';
      await alan.fill(deger);
      const yazilan = await alan.inputValue();
      expect(yazilan).not.toBe('');
      await git(page, rota === 'anasayfa' ? 'destek' : 'anasayfa');
      await expect(pencere(page)).toHaveCount(0);
      await git(page, rota);
      const geri = (modal ? pencere(page) : icerik(page)).locator(metin).first();
      const korundu = (await geri.count()) > 0 && await geri.inputValue() === yazilan;
      console.log(`S1 | ${rota} | ${korundu ? 'korundu' : 'kayboldu'}`);
      // Alış Faturaları'nda arama bilerek unutulur: eski arama fatura saklamasın (yazılı istek)
      expect.soft(korundu, rota).toBe(rota !== 'faturalar');
    });
  }
});

async function geciktir(page, adres, uygun = () => true) {
  let basladi;
  const istek = new Promise((resolve) => { basladi = resolve; });
  let gonder;
  const izin = new Promise((resolve) => { gonder = resolve; });
  let bitti;
  const yanit = new Promise((resolve) => { bitti = resolve; });
  await page.route(adres, async (route) => {
    if (!uygun(route.request())) return route.continue();
    basladi();
    const cevap = await route.fetch();
    await izin;
    await route.fulfill({ response: cevap });
    bitti(cevap.status());
  });
  return { istek, yanitla() { gonder(); return yanit; } };
}

async function arkadaBitir(page, rota, bekleme, tamamlanmaSuresi = 5000) {
  await bekleme.istek;
  await git(page, 'destek');
  await expect(pencere(page)).toHaveCount(0);
  expect(await bekleme.yanitla()).toBeLessThan(300);
  await expect(page.locator('#toast-wrap')).toContainText('işlem tamamlandı', { timeout: tamamlanmaSuresi });
  await expect(pencere(page)).toHaveCount(0);
  await git(page, rota);
}

test('saklı fatura listesinin tarih düğmesi belge seçicilerine karışmaz', async ({ page, eczam }) => {
  await page.route('**/api/faturalar/ozet?*', async (route) => {
    const cevap = await route.fetch();
    await route.fulfill({ response: cevap, json: { ...await cevap.json(), aralik_disi: 1 } });
  });
  await ac(page, eczam, 'faturalar');
  const dugme = page.locator('#fa-tarihsiz');
  await expect(dugme).toBeVisible();
  const bekleme = await geciktir(page, '**/api/faturalar?*');
  await page.locator('#fa-suzgec-ac').click();
  await page.locator('#fa-durum').selectOption('hata');
  await bekleme.istek;
  await git(page, 'destek');
  await expect(page.locator('#sakli-sayfalar > [data-sakli-sayfa=faturalar]')).toHaveCount(1);
  expect(await dugme.count()).toBe(0);
  await git(page, 'faturalar');
  await expect(dugme).toBeVisible();
  expect(await bekleme.yanitla()).toBe(200);
});

test('fatura kısayolu başka sayfadayken açık taslağı kapatmaz', async ({ page, eczam }) => {
  await ac(page, eczam, 'faturalar');
  await page.locator('#fa-xml').setInputFiles(require.resolve('../tests/ornekler/e-fatura-ornek.xml'));
  const numara = page.locator('#fa-form [name=fatura_no]');
  await expect(numara).toHaveValue('DEP2026000012345');
  await numara.fill('S2 taslak');
  await git(page, 'destek');
  await page.keyboard.press('Escape');
  await git(page, 'faturalar');
  await expect(numara).toHaveValue('S2 taslak');
});

test('geciken alış fiyatı önerisi Faturalar sayfasını örtmez', async ({ page, eczam }) => {
  eczam.veritabani.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Sekme Deposu', '4560012345')").run();
  await ac(page, eczam, 'faturalar');
  await page.locator('#fa-xml').setInputFiles(require.resolve('../tests/ornekler/e-fatura-ornek.xml'));
  await expect(page.locator('#fa-kontrol')).toContainText('Onaydan önce kontrol listesi');
  for (const kutu of await page.locator('#fa-kontrol [data-kontrol]:not(:disabled)').all()) {
    if (!(await kutu.isChecked())) await kutu.check();
  }
  await page.locator('#fa-onayla').click();
  await expect.poll(() => eczam.veritabani.prepare("SELECT durum FROM faturalar WHERE fatura_no = 'DEP2026000012345'").get()?.durum).toBe('onaylandi');
  await page.locator('#fa-stok').click();
  await page.locator('#ef-aktar').click();
  await expect(page.locator('#ef-aktar')).toHaveCount(0);
  const bekleme = await geciktir(page, '**/api/mal-kabul', (r) => r.method() === 'GET');
  await page.locator('#mk-kaydet').click();
  await page.getByRole('dialog', { name: 'SKT girilmedi' }).getByRole('button', { name: 'SKT’siz kaydet' }).click();
  await bekleme.istek;
  await git(page, 'faturalar');
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
  expect(await bekleme.yanitla()).toBe(200);
  await expect(page.locator('#mk-fatura')).toHaveValue('');
  await expect(pencere(page)).toHaveCount(0);
  await git(page, 'mal-kabul');
  await expect(page.getByRole('dialog', { name: 'Alış fiyatı değişen ürünler' })).toBeVisible();
});

test('rapor: geciken okuma tamamlanır ve sonuç dönünce görünür', async ({ page, eczam }) => {
  const kayit = eczam.veritabani.prepare("SELECT id FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  eczam.veritabani.prepare(`INSERT INTO satislar (sube_id, kullanici_id, ara_toplam, toplam_tutar, odeme_tipi, tarih)
    VALUES (1, ?, 812, 812, 'nakit', ?)`).run(kayit.id, yerelGun() + ' 09:00:00');
  await ac(page, eczam, 'raporlar');
  await expect(icerik(page).locator('#rapor-tbody')).toContainText('812');
  await page.locator('#rapor-baslangic').fill('2000-01-01');
  await page.locator('#rapor-bitis').fill('2000-01-02');
  const bekleme = await geciktir(page, '**/api/raporlar/satis?*');
  await page.locator('#rapor-goruntule').click();
  await arkadaBitir(page, 'raporlar', bekleme);
  await expect(icerik(page).locator('#rapor-tbody')).toContainText('Kayıt bulunamadı');
  await expect(icerik(page).locator('#rapor-bitis')).toHaveValue('2000-01-02');
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS adet FROM satislar WHERE toplam_tutar = 812').get().adet).toBe(1);
});

test('XML fatura yüklemesi arkada biter', async ({ page, eczam }) => {
  await ac(page, eczam, 'faturalar');
  const bekleme = await geciktir(page, '**/api/faturalar/xml');
  await page.locator('#fa-xml').setInputFiles(require.resolve('../tests/ornekler/e-fatura-ornek.xml'));
  await arkadaBitir(page, 'faturalar', bekleme);
  await expect(icerik(page).locator('#fa-form [name=fatura_no]')).toHaveValue('DEP2026000012345');
  expect(eczam.veritabani.prepare("SELECT id FROM faturalar WHERE fatura_no = 'DEP2026000012345'").get()).toBeTruthy();
});

test('fotoğraf yüklemesi ve OCR arkada tamamlanır', async ({ page, eczam }) => {
  await ac(page, eczam, 'faturalar');
  const jpg = await page.evaluate(() => {
    const tuval = document.createElement('canvas');
    tuval.width = 800;
    tuval.height = 900;
    return tuval.toDataURL('image/jpeg').split(',')[1];
  });
  const bekleme = await geciktir(page, '**/api/faturalar', (r) => r.method() === 'POST');
  const okuyucu = app.locals.faturaOkuyucu;
  let ocrBaslasin;
  const ocrIzni = new Promise((resolve) => { ocrBaslasin = resolve; });
  app.locals.faturaOkuyucu = async (...args) => {
    await ocrIzni;
    return okuyucu(...args);
  };
  try {
    await page.locator('#fa-ekle > summary').click();
    await page.locator('#fa-foto').setInputFiles({ name: 'test.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg, 'base64') });
    await bekleme.istek;
    await git(page, 'destek');
    expect(await bekleme.yanitla()).toBe(201);
    const fatura = () => eczam.veritabani.prepare('SELECT durum, fatura_no FROM faturalar').get();
    expect(fatura().durum).toBe('okunuyor');
    await expect(page.locator('#toast-wrap')).not.toContainText('işlem tamamlandı');
    ocrBaslasin();
    await expect(page.locator('#toast-wrap')).toContainText('işlem tamamlandı');
    await git(page, 'faturalar');
    await expect(icerik(page).locator('#fa-form [name=fatura_no]')).toHaveValue('E2E-DEMO');
    expect(fatura().fatura_no).toBe('E2E-DEMO');
    expect(fatura().durum).not.toBe('okunuyor');
    await icerik(page).locator('[data-sayfa]').first().click();
    const gorucu = page.getByRole('dialog', { name: 'Fatura görüntüleyici' });
    await gorucu.locator('[data-g=dondur]').click();
    await git(page, 'destek');
    await expect(gorucu).toBeHidden();
    await kimliklerBenzersiz(page);
    await page.keyboard.press('Escape');
    await git(page, 'faturalar');
    await expect(gorucu).toHaveAttribute('data-aci', '90');
  } finally {
    ocrBaslasin();
    app.locals.faturaOkuyucu = okuyucu;
  }
});

const csv = (ad) => ({
  name: 'sekme-testi.csv', mimeType: 'text/csv', buffer: Buffer.from(`barkod;ad;satis_fiyati;stok\n9900100000005;${ad};58;3\n`)
});

test('CSV ürün içe aktarımı arkada biter ve liste yenilenir', async ({ page, eczam }) => {
  await ac(page, eczam, 'ilaclar');
  await page.locator('#stok-diger > summary').click();
  await page.locator('#ice-aktar-btn').click();
  await page.locator('#ia-dosya').setInputFiles(csv('S1 CSV ürünü'));
  await expect(pencere(page).locator('[data-action=uygula]')).toBeEnabled();
  const bekleme = await geciktir(page, '**/api/ilaclar/ice-aktar', (r) => !r.postDataJSON().onizleme);
  await pencere(page).locator('[data-action=uygula]').click();
  await arkadaBitir(page, 'ilaclar', bekleme);
  await expect(pencere(page)).toHaveCount(0);
  await icerik(page).locator(metin).first().fill('9900100000005');
  await expect(icerik(page)).toContainText('S1 CSV ürünü');
  expect(eczam.veritabani.prepare('SELECT ad FROM ilaclar WHERE barkod = ?').get('9900100000005')?.ad).toBe('S1 CSV ürünü');
});

test('toplu fiyat uygulaması arkada biter ve yeni fiyat görünür', async ({ page, eczam }) => {
  await ac(page, eczam, 'ilaclar');
  const fiyat = () => eczam.veritabani.prepare("SELECT satis_fiyati FROM ilaclar WHERE ad = 'Parol 500mg 20 Tablet'").get().satis_fiyati;
  const onceki = fiyat();
  await icerik(page).locator(metin).first().fill('Parol 500');
  await page.locator('#stok-diger > summary').click();
  await page.locator('#toplu-fiyat-btn').click();
  await pencere(page).locator('[data-action=onizle]').click();
  await expect(pencere(page).locator('[data-action=uygula]')).toBeEnabled();
  const bekleme = await geciktir(page, '**/api/ilaclar/toplu-fiyat', (r) => !r.postDataJSON().onizleme);
  await pencere(page).locator('[data-action=uygula]').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Tamam' }).click();
  await arkadaBitir(page, 'ilaclar', bekleme);
  expect(fiyat()).toBeCloseTo(onceki * 1.1, 1);
  await expect(icerik(page).locator('tr').filter({ hasText: /Parol 500/ })).toContainText(fiyat().toFixed(2).replace('.', ','));
});

test('geciken toplu fiyat penceresi yalnızca İlaçlar sayfasında açılır', async ({ page, eczam }) => {
  await ac(page, eczam, 'ilaclar');
  await page.locator('#stok-diger > summary').click();
  await expect(page.locator('#toplu-fiyat-btn')).toBeVisible();
  const bekleme = await geciktir(page, '**/api/ilaclar/filtreler');
  await page.locator('#toplu-fiyat-btn').click();
  await bekleme.istek;
  await git(page, 'destek');
  expect(await bekleme.yanitla()).toBe(200);
  await expect(page.locator('#tf-form')).toHaveCount(0);
  await expect(pencere(page)).toHaveCount(0);
  await git(page, 'ilaclar');
  await expect(pencere(page).locator('#tf-form')).toBeVisible();
});

test('sipariş detayı ve arka plandaki güncelleme başka sayfanın içeriğine dokunmaz', async ({ page, eczam }) => {
  await ac(page, eczam, 'siparisler');
  const tedarikci = eczam.veritabani.prepare('SELECT id FROM tedarikciler ORDER BY id LIMIT 1').get();
  const yeni = await page.request.post(eczam.base + '/api/siparisler', {
    data: { tedarikci_id: tedarikci.id, kalemler: [{ ilac_id: 1, istenen_adet: 1 }] }
  });
  expect(yeni.status()).toBe(201);
  const { id } = await yeni.json();
  await page.reload();
  const detay = await geciktir(page, `**/api/siparisler/${id}`);
  await page.locator(`[data-action=detay][data-id="${id}"]`).click();
  await detay.istek;
  await git(page, 'destek');
  expect(await detay.yanitla()).toBe(200);
  await expect(page.locator('.modal-backdrop')).toHaveCount(0);
  await expect(pencere(page)).toHaveCount(0);
  await git(page, 'siparisler');
  const bekleme = await geciktir(page, `**/api/siparisler/${id}/durum`);
  await pencere(page).locator('[data-action=gonderildi]').click();
  await arkadaBitir(page, 'siparisler', bekleme);
  await expect(icerik(page).locator(`tr[data-id="${id}"]`)).toContainText('Gönderildi');
  expect(eczam.veritabani.prepare('SELECT durum FROM siparisler WHERE id = ?').get(id).durum).toBe('gonderildi');
});

test('veri taşıma: yoklama sayfa dışında sürer, sonuç penceresi kendi sayfasında açılır', async ({ page, eczam }) => {
  await ac(page, eczam, 'veri-tasima');
  await page.locator('#vt-dosya').setInputFiles(csv('S1 taşınan ürün'));
  await expect(page.locator('#vt-aktar')).toBeVisible();
  await page.locator('#vt-duzenle').uncheck();
  let yoklama = 0;
  await page.route('**/api/veri-tasima/aktarim/*', async (route) => {
    const cevap = await route.fetch();
    if (++yoklama === 1) {
      const veri = await cevap.json();
      return route.fulfill({ response: cevap, json: { ...veri, durum: 'calisiyor' } });
    }
    return route.fulfill({ response: cevap });
  });
  const bekleme = await geciktir(page, '**/api/veri-tasima/aktarim');
  await page.locator('#vt-aktar').click();
  const onay = page.getByRole('dialog', { name: 'Veri aktarımını başlat' });
  await git(page, 'destek');
  await expect(pencere(page)).toHaveCount(0);
  await git(page, 'veri-tasima');
  await onay.getByRole('button', { name: 'Aktarımı başlat' }).click();
  await arkadaBitir(page, 'veri-tasima', bekleme, 20000);
  await expect(pencere(page)).toContainText('Aktarım tamamlandı');
  await expect(pencere(page)).toContainText('Aktarım öncesi otomatik yedek alındı');
  await expect(icerik(page).locator('#vt-gecmis tbody tr')).toHaveCount(1);
  expect(yoklama).toBeGreaterThan(1);
  expect(eczam.veritabani.prepare('SELECT ad FROM ilaclar WHERE barkod = ?').get('9900100000005')?.ad).toBe('S1 taşınan ürün');
});

test('yedek alma ve geri yükleme geçişten sonra tamamlanır', async ({ page, eczam }) => {
  const onceki = process.env.ECZANEM_YEDEK_DIZINI;
  const dizin = join(dirname(eczam.veritabani.prepare('PRAGMA database_list').get().file), 'yedek');
  process.env.ECZANEM_YEDEK_DIZINI = dizin;
  try {
    await ac(page, eczam, 'yedekleme');
    const gider = async (aciklama) => {
      const r = await page.request.post(eczam.base + '/api/giderler', {
        data: { tarih: yerelGun(), kategori: 'diger', aciklama, tutar: 21 }
      });
      expect(r.status()).toBe(201);
    };
    await gider('S1 yedekteki kayıt');
    const alma = await geciktir(page, '**/api/yedekleme/otomatik/simdi');
    await page.locator('#oto-simdi').click();
    await arkadaBitir(page, 'yedekleme', alma);
    const satir = icerik(page).locator('#oto-liste tr').first();
    const indirme = satir.getByRole('link');
    await expect(indirme).toBeVisible();
    const href = await indirme.getAttribute('href');
    const ad = decodeURIComponent(href.split('/').at(-1));
    await expect(satir).toContainText(ad);
    const dosya = readFileSync(join(dizin, ad));
    const eklenen = () => eczam.veritabani.prepare("SELECT COUNT(*) AS adet FROM giderler WHERE aciklama = 'S1 yedekten sonra'").get().adet;
    await gider('S1 yedekten sonra');
    expect(eklenen()).toBe(1);
    await page.locator('#yedek-dosya').setInputFiles({ name: ad, mimeType: 'application/octet-stream', buffer: dosya });
    const yukleme = await geciktir(page, '**/api/yedekleme/import-dosya');
    await page.locator('#yedek-yukle-btn').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Geri yükle' }).click();
    await arkadaBitir(page, 'yedekleme', yukleme);
    await expect(icerik(page).locator('#yedek-yukle-sonuc')).toContainText('Yedek geri yüklendi');
    expect(eklenen()).toBe(0);
    expect(eczam.veritabani.prepare("SELECT id FROM giderler WHERE aciklama = 'S1 yedekteki kayıt'").get()).toBeTruthy();
  } finally {
    if (onceki === undefined) delete process.env.ECZANEM_YEDEK_DIZINI;
    else process.env.ECZANEM_YEDEK_DIZINI = onceki;
  }
});

test('Sistem sayfası toplu işin sonucunu bir sonraki yoklamada gösterir', async ({ page, eczam }) => {
  let basladi = false;
  let yoklama = 0;
  await page.route('**/api/asistan/baglanti', (r) => r.fulfill({ json: { bagli: true } }));
  await page.route('**/api/urun-rehberi/toplu', async (r) => {
    basladi = true;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await r.fulfill({ json: { calisiyor: true } });
  });
  await page.route('**/api/urun-rehberi/toplu/durum', (r) => {
    if (!basladi) return r.fulfill({ json: { eksik: 1, calisiyor: false } });
    const calisiyor = ++yoklama === 1;
    return r.fulfill({ json: { eksik: Number(calisiyor), calisiyor, toplam: 1, tamamlanan: Number(!calisiyor), hatali: 0, bitis: !calisiyor } });
  });
  await ac(page, eczam, 'sistem');
  // Yapay zekâ kartı kendi bölümündedir
  await page.locator('#ayar-atlama a[href="#ayar-grup-yapay-zeka"]').click();
  await expect(page.getByRole('combobox', { name: 'Hazırlanacak ürün sayısı' })).toHaveValue('50');
  await page.locator('#toplu-basla').click();
  await expect.poll(() => basladi).toBe(true);
  await git(page, 'destek');
  await expect.poll(() => yoklama).toBeGreaterThan(0);
  await expect(page.locator('#toast-wrap')).not.toContainText('işlem tamamlandı');
  await expect(page.locator('#toast-wrap')).toContainText('işlem tamamlandı', { timeout: 7500 });
  await git(page, 'sistem');
  await expect(icerik(page).locator('#ai-toplu')).toContainText('Son çalışma: 1 hazırlandı');
});

test('kasa ara raporu başka sayfanın üstünde açılmaz', async ({ page, eczam }) => {
  await ac(page, eczam, 'kasa-kapanisi');
  const bekleme = await geciktir(page, '**/api/kasa-kapanislari/x-raporu');
  await page.locator('#x-raporu-btn').click();
  await arkadaBitir(page, 'kasa-kapanisi', bekleme);
  await expect(pencere(page)).toContainText('X Raporu');
});

test('sensörün bir kez gösterilen belirteci Kalite sayfasına dönünce görülebilir', async ({ page, eczam }) => {
  await ac(page, eczam, 'kalite');
  await page.locator('#sensor-ad').evaluate((e) => { const p = e.closest('.form-panel, details'); if (p?.matches('details')) p.open = true; else if (p) globalThis.FormPanel.ac(p.id); });
  await page.locator('#sensor-ad').fill('S1 test cihazı');
  const bekleme = await geciktir(page, '**/api/kalite/sensorler', (r) => r.method() === 'POST');
  await page.locator('#sensor-form button[type=submit]').click();
  await arkadaBitir(page, 'kalite', bekleme);
  const belirtec = pencere(page).locator('#sensor-belirtec');
  await expect(belirtec).toBeVisible();
  expect((await belirtec.inputValue()).length).toBeGreaterThan(10);
  expect(eczam.veritabani.prepare("SELECT id FROM sicaklik_sensorleri WHERE ad = 'S1 test cihazı'").get()).toBeTruthy();
});

test('sayımın gecikmeli otomatik kaydı doğru sayfaya bildirim gönderir', async ({ page, eczam }) => {
  await ac(page, eczam, 'sayim');
  await page.locator('[data-form-ac="sayim-panel"]').click();
  await page.locator('#sayim-form button[type=submit]').click();
  const adet = icerik(page).locator('.sayim-adet').first();
  await expect(adet).toBeVisible();
  const ilacId = Number(await adet.getAttribute('data-ilac'));
  const bekleme = await geciktir(page, '**/api/sayimlar/*/kalemler');
  await page.clock.install();
  await adet.fill('4');
  await adet.fill('7');
  await git(page, 'destek');
  await page.clock.runFor(400);
  await bekleme.istek;
  expect(await bekleme.yanitla()).toBe(200);
  await page.clock.runFor(100);
  await expect(page.locator('#toast-wrap')).toContainText('Stok Sayımı: işlem tamamlandı');
  await git(page, 'sayim');
  await expect(adet).toHaveValue('7');
  const kayit = eczam.veritabani.prepare('SELECT sayilan FROM sayim_kalemleri WHERE ilac_id = ?').get(ilacId);
  expect(kayit?.sayilan).toBe(7);
});

test('açık formdan menüye geçilir ve sorgulu dönüş taslağı silmez', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await ac(page, eczam, 'giderler');
  await page.locator('#yeni-gider-btn').click();
  const alan = pencere(page).locator('[name=aciklama]');
  await alan.fill('S1 bekleyen form');
  await git(page, 'destek');
  await expect(page.locator('#nav a.active')).toHaveAttribute('href', '#destek');
  await kimliklerBenzersiz(page);
  await expect(pencere(page)).toHaveCount(0);
  await menudenSec(page, 'giderler');
  await expect(alan).toHaveValue('S1 bekleyen form');
  await kimliklerBenzersiz(page);
  await git(page, 'destek');
  await git(page, 'giderler?filtre=yeni');
  await expect(alan).toHaveValue('S1 bekleyen form');
});

test('altı saklı taslak doluyken yedinci taslak kaybolmaz ve takas yapılır', async ({ page, eczam }) => {
  const veresiye = await geciktir(page, '**/api/veresiye');
  await ac(page, eczam, 'ilaclar');
  const rotalar = ['ilaclar', 'satis', 'veresiye', 'musteriler', 'tedarikciler', 'etiketler', 'destek'];
  for (const rota of rotalar) {
    if (rota !== rotalar[0]) await git(page, rota);
    await icerik(page).locator(metin).first().fill('S1 ' + rota);
    if (rota === 'musteriler') {
      await veresiye.istek;
      expect(await veresiye.yanitla()).toBe(200);
    }
  }
  const sakli = page.locator('#sakli-sayfalar > [data-sakli-sayfa]');
  await expect(sakli).toHaveCount(6);
  await page.evaluate(() => { location.hash = 'anasayfa'; });
  await expect(page.locator('#toast-wrap')).toContainText('Altı sayfada yarım iş');
  await expect(page).toHaveURL(/#destek$/);
  await expect(icerik(page).locator(metin).first()).toHaveValue('S1 destek');
  await git(page, rotalar[0]);
  await expect(icerik(page).locator(metin).first()).toHaveValue('S1 ilaclar');
  await expect(sakli).toHaveCount(6);
  await git(page, 'veresiye');
  await expect(icerik(page).locator('#veresiye-ozet')).toContainText('Toplam Alacak');
  await expect(icerik(page).locator('#veresiye-ara')).toHaveValue('S1 veresiye');
});

test('Stok Analizi araması sonuç çizilirken odakta ve diğer sekmedeyken taslak olarak kalır', async ({ page, eczam }) => {
  const ilkYanit = await geciktir(page, '**/api/stok-analizi?*', (istek) => !new URL(istek.url()).searchParams.get('q'));
  await ac(page, eczam, 'stok-analizi');
  const alan = page.locator('#sa-ara');
  await ilkYanit.istek;
  await alan.fill('Deneme Urun 1');
  expect(await ilkYanit.yanitla()).toBe(200);
  await expect(page.locator('#sa-icerik')).toContainText('Bu süzgece uyan ürün yok.');
  await expect(alan).toHaveValue('Deneme Urun 1');
  await expect(alan).toBeFocused();
  const skt = page.getByRole('button', { name: 'SKT takibi' });
  await skt.click();
  await expect(alan).toHaveValue('');
  await expect(skt).toHaveAttribute('aria-pressed', 'true');
  await git(page, 'destek');
  await expect(page.locator('[data-sakli-sayfa=stok-analizi]')).toHaveCount(1);
  await git(page, 'stok-analizi');
  await page.getByRole('button', { name: 'Ürünler', exact: true }).click();
  await expect(alan).toHaveValue('Deneme Urun 1');
});

test('fatura listesi geç yanıtla çizilirken arama alanını ve odağı korur', async ({ page, eczam }) => {
  const bekleme = await geciktir(page, '**/api/faturalar?*', (istek) => new URL(istek.url()).searchParams.get('q') === 'Deneme');
  await ac(page, eczam, 'faturalar');
  const alan = page.locator('#fa-q');
  const ilkAlan = await alan.elementHandle();
  const ilkListe = await page.locator('#fa-liste-kart').elementHandle();
  await alan.fill('Deneme');
  await bekleme.istek;
  await alan.fill('Deneme Urun 1 ');
  expect(await bekleme.yanitla()).toBe(200);
  await ilkListe.waitForElementState('hidden');
  await expect(alan).toHaveValue('Deneme Urun 1 ');
  expect(await ilkAlan.evaluate((eleman) => eleman === document.activeElement)).toBe(true);
  await git(page, 'destek');
  await git(page, 'faturalar');
  // Arama metni sayfalar arasında taşınmaz
  await expect(alan).toHaveValue('');
});

test('Reçete Kontrol başvuru aramasının sonuçları alanı veya odağı değiştirmez', async ({ page, eczam }) => {
  await ac(page, eczam, 'recete-kontrol');
  await page.locator('#rk-basvuru-kart > summary').click();
  const alan = page.locator('#rk-bv-ara');
  const ilkAlan = await alan.elementHandle();
  await alan.fill('Deneme Urun 1');
  await expect(page.locator('#rk-bv-liste')).toContainText('Bu aramaya uyan kayıt yok.');
  expect(await ilkAlan.evaluate((eleman) => eleman === document.activeElement)).toBe(true);
  await expect(alan).toHaveValue('Deneme Urun 1');
  await git(page, 'destek');
  await git(page, 'recete-kontrol');
  await expect(alan).toHaveValue('Deneme Urun 1');
});

test('POS sepeti arama boşken saklanır ve arkada biten satışın fişi dönünce açılır', async ({ page, eczam }) => {
  await ac(page, eczam, 'satis');
  await page.locator('#pos-arama').fill('Parol 500');
  await page.locator('#arama-tbody tr[data-id]').filter({ hasText: /Parol 500/ }).click();
  await page.locator('#pos-arama').clear();
  await git(page, 'destek');
  await git(page, 'satis');
  await expect(icerik(page).locator('#sepet-liste')).toContainText('Parol');
  const bekleme = await geciktir(page, '**/api/satislar', (r) => r.method() === 'POST');
  await page.locator('#pos-tamamla').click();
  await arkadaBitir(page, 'satis', bekleme);
  await expect(pencere(page).locator('#fis-icerik')).toContainText('Parol');
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS adet FROM satislar').get().adet).toBe(1);
});

test('aynı oturumdaki iki tarayıcı sekmesi ayrı satışları aynı anda kaydeder', async ({ page, context, eczam }) => {
  await ac(page, eczam, 'satis');
  const ikinci = await context.newPage();
  await ikinci.goto(eczam.base + '/#satis');
  const urunler = ['Parol 500', 'Nurofen 400'];
  for (const [i, sekme] of [page, ikinci].entries()) {
    await sekme.locator('#pos-arama').fill(urunler[i]);
    await sekme.locator('#arama-tbody tr[data-id]').filter({ hasText: new RegExp(urunler[i], 'i') }).first().click();
    await expect(sekme.locator('#sepet-liste')).toContainText(new RegExp(urunler[i], 'i'));
  }
  let gelen = 0;
  let gonder;
  const ikisiHazir = new Promise((resolve) => { gonder = resolve; });
  await context.route('**/api/satislar', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    if (++gelen === 2) gonder();
    await ikisiHazir;
    await route.continue();
  });
  const yanitlar = await Promise.all([page, ikinci].map(async (sekme) => {
    const yanit = sekme.waitForResponse((r) => r.url().endsWith('/api/satislar') && r.request().method() === 'POST');
    await sekme.locator('#pos-tamamla').click();
    return (await yanit).status();
  }));
  expect(yanitlar).toEqual([201, 201]);
  for (const [i, sekme] of [page, ikinci].entries()) {
    await expect(sekme.locator('#fis-icerik')).toContainText(new RegExp(urunler[i], 'i'));
  }
  const kayitlar = eczam.veritabani.prepare(`SELECT sk.satis_id, i.ad FROM satis_kalemleri sk
    JOIN ilaclar i ON i.id = sk.ilac_id ORDER BY sk.satis_id`).all();
  expect(new Set(kayitlar.map((r) => r.satis_id)).size).toBe(2);
  for (const ad of urunler) expect(kayitlar.map((r) => r.ad).join(' ')).toMatch(new RegExp(ad, 'i'));
});
