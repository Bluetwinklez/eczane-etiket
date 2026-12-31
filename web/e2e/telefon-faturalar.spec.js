// Telefonda Faturalar sekmesi: role göre alt menü, liste, durum seçimi, arama, devamını yükleme, ayrıntıdan geri dönüş (iPhone 13).
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const BOYLAR = [[390, 844], [375, 667]];
const tasma = (page) => page.evaluate((g) => globalThis.document.documentElement.scrollWidth - g, page.viewportSize().width);
const satirlar = (page) => page.locator('#fl-liste .fl-satir');
const sekme = (page, ad) => page.locator(`#alt-gezinme a[data-sekme="${ad}"]`);

// 230 sentetik fatura: 57 kontrol, 57 okundu, 115 onaylı (10'u stokta), bir de hata
function faturaEkle(db, adet = 230) {
  const ekle = db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, tedarikci_ad, toplam, sayfa_sayisi, odeme_sekli, vade_tarihi)
    VALUES (1, 'elle', ?, ?, ?, ?, ?, 0, ?, ?)`);
  const alim = db.prepare("INSERT INTO mal_kabulleri (sube_id, fatura_tarihi) VALUES (1, '2020-01-01')");
  const bagla = db.prepare('UPDATE faturalar SET mal_kabul_id = ? WHERE id = ?');
  db.exec('BEGIN');
  for (let i = 1; i <= adet; i++) {
    const g = new Date(Date.UTC(2026, 10, 30) - Math.floor(i / 3) * 86400000).toISOString().slice(0, 10);
    const { lastInsertRowid: id } = ekle.run(['kontrol', 'okundu', 'onaylandi', 'onaylandi'][i % 4], 'SNT-' + String(i).padStart(4, '0'), g,
      ['Sentetik Ecza Deposu', 'Deneme İlaç Dağıtım ve Ecza Ürünleri Sanayi Ticaret', 'Örnek Medikal'][i % 3], 100 + i * 7.35, i % 3 ? 'pesin' : 'vadeli', i % 3 ? null : g);
    if (i % 4 === 2 && i < 40) bagla.run(alim.run().lastInsertRowid, id);
  }
  db.exec('COMMIT');
}
const ozet = async (page, eczam, ek = '') => (await (await page.request.get(eczam.base + '/api/faturalar/ozet' + ek)).json()).adet;

test.beforeEach(async ({ page, eczam }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
});

test('Faturalar sekmesi yetkiye göre görünür; bildirim sayısı üstteki zilde durur', async ({ page, eczam }) => {
  await page.route('**/api/bildirim-merkezi', (r) => r.fulfill({ json: { toplam: 7, ogeler: [] } }));
  await page.goto(eczam.base + '/mobil/#/ozet');
  await expect(page.locator('#alt-gezinme a')).toHaveCount(5);
  await expect(sekme(page, 'faturalar')).toBeVisible();
  await expect(sekme(page, 'bildirim')).toHaveCount(0);
  for (const yol of ['ozet', 'urunler', 'faturalar', 'asistan', 'tara', 'satis']) {
    await page.goto(eczam.base + '/mobil/#/' + yol);
    await expect(page.locator('#uygulama header').getByRole('link', { name: 'Bildirimler' }), yol).toHaveCount(1);
    await expect(page.locator('#uygulama header .zil .sayi'), yol).toHaveText('7');
  }
  await page.locator('#uygulama header .zil').click();
  await expect(page.getByRole('heading', { name: 'Bildirimler' })).toBeVisible();

  // Adresler aynı sekmeye bağlı
  for (const yol of ['faturalar', 'fatura-tara']) {
    await page.goto(eczam.base + '/mobil/#/' + yol);
    await expect(sekme(page, 'faturalar')).toHaveAttribute('aria-current', 'page');
  }

  eczam.veritabani.prepare("UPDATE kullanicilar SET rol = 'kasiyer' WHERE kullanici_adi = 'admin'").run();
  await page.goto(eczam.base + '/mobil/#/ozet');
  await page.reload();
  await expect(sekme(page, 'bildirim').locator('.sayi')).toHaveText('7');
  await expect(sekme(page, 'faturalar')).toHaveCount(0);
  await expect(page.locator('#alt-gezinme a')).toHaveCount(5);
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await expect(page.locator('main')).toContainText('eczacı ve yöneticiler içindir');
  await expect(page.locator('#fl-liste')).toHaveCount(0);
});

test('liste önce gelir: durum seçimi, sayılar, arama ve devamını yükleme sunucuyla aynı', async ({ page, eczam }) => {
  faturaEkle(eczam.veritabani);
  const hepsi = await ozet(page, eczam);
  const bekleyen = await ozet(page, eczam, '?durum=onay_bekleyen');
  const stokta = await ozet(page, eczam, '?durum=stokta');
  const odenmemis = await ozet(page, eczam, '?odeme_durumu=odenmemis_vadeli');
  expect(hepsi).toBeGreaterThan(200);
  expect(stokta).toBeGreaterThan(0);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await expect(satirlar(page)).toHaveCount(30);
  for (const [k, n] of [['', hepsi], ['kontrol', bekleyen], ['odenmemis', odenmemis], ['stokta', stokta]]) {
    await expect(page.locator(`[data-suzgec="${k}"] b`)).toHaveText(String(n));
  }
  const ilk = satirlar(page).first();
  await expect(ilk).toContainText('SNT-');
  await expect(ilk).toContainText(/\d,\d{2} TL/);
  await expect(ilk.locator('.rozet')).toHaveCount(1);

  // Aşağı indikçe bütün liste gelir; hiçbir kayıt iki kez yazılmaz
  while (await satirlar(page).count() < hepsi) {
    const once = await satirlar(page).count();
    await page.evaluate(() => globalThis.scrollTo(0, globalThis.document.documentElement.scrollHeight));
    await expect.poll(() => satirlar(page).count()).toBeGreaterThan(once);
  }
  const idler = await page.locator('[data-sira-id]').evaluateAll((l) => l.map((x) => x.dataset.siraId));
  expect(new Set(idler).size).toBe(hepsi);
  await expect(page.locator('#fl-daha')).toBeHidden();

  await page.evaluate(() => globalThis.scrollTo(0, 0));
  await page.locator('[data-suzgec="stokta"]').click();
  await expect(satirlar(page)).toHaveCount(Math.min(30, stokta));
  await expect(page.locator('[data-suzgec="stokta"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(satirlar(page).first()).toContainText('Stokta');
  await page.locator('[data-suzgec=""]').click();
  await page.locator('#fl-ara').fill('SNT-0217');
  await expect(satirlar(page)).toHaveCount(1);
  await expect(page.locator('[data-suzgec=""] b')).toHaveText('1');
  await page.locator('#fl-ara').fill('böyle bir fatura yok');
  await expect(page.locator('#fl-liste')).toContainText('Aramaya uyan fatura yok');
  await page.getByRole('button', { name: 'Tüm faturaları göster' }).click();
  await expect(satirlar(page)).toHaveCount(30);
  await expect(page.locator('#fl-ara')).toHaveValue('');
  expect(hatalar).toEqual([]);
});

test('ayrıntı ve tarama ekranından dönünce liste aynı yerde ve aynı seçimle açılır', async ({ page, eczam }) => {
  faturaEkle(eczam.veritabani, 90);
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator('[data-suzgec="kontrol"]').click();
  await expect(page.locator('[data-suzgec="kontrol"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(satirlar(page).nth(20)).toBeAttached();
  const dugme = satirlar(page).nth(18).locator('.fl-ac');
  await dugme.evaluate((x) => x.scrollIntoView({ block: 'center' }));
  const yer = () => page.evaluate(() => Math.round(globalThis.scrollY));
  const y = await yer();
  expect(y).toBeGreaterThan(300);
  const pencere = page.locator('dialog.ft-kalem-pencere');

  // Kapat düğmesi
  await dugme.click();
  await expect(pencere).toBeVisible();
  await pencere.getByRole('button', { name: 'Kapat' }).click();
  await expect(pencere).toHaveCount(0);
  await expect(page).toHaveURL(/#\/faturalar$/);
  expect(Math.abs(await yer() - y)).toBeLessThanOrEqual(2);

  // Telefonun geri hareketi yalnız pencereyi kapatır
  await dugme.click();
  await expect(pencere).toBeVisible();
  await page.goBack();
  await expect(pencere).toHaveCount(0);
  await expect(page).toHaveURL(/#\/faturalar$/);
  expect(Math.abs(await yer() - y)).toBeLessThanOrEqual(2);

  // Tarama ekranı ve Geri düğmesi
  await page.locator('#fl-ekle').click();
  await expect(page.locator('#ft-cek')).toBeVisible();
  await page.getByRole('link', { name: 'Geri' }).click();
  await expect(page).toHaveURL(/#\/faturalar$/);
  await expect(page.locator('[data-suzgec="kontrol"]')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => Math.abs(await yer() - y)).toBeLessThanOrEqual(2);
});

test('eski adresler çalışır; bağlantı yokken liste silinmez, ilk açılışta hata yol gösterir', async ({ page, eczam }) => {
  faturaEkle(eczam.veritabani, 40);
  const { id } = eczam.veritabani.prepare("SELECT id FROM faturalar WHERE fatura_no = 'SNT-0004'").get();
  for (const yol of [`fatura-tara?fatura=${id}`, `faturalar?fatura=${id}`]) {
    await page.goto(eczam.base + '/mobil/#/' + yol);
    await expect(page.locator('dialog.ft-kalem-pencere'), yol).toBeVisible();
    await page.locator('dialog.ft-kalem-pencere').getByRole('button', { name: 'Kapat' }).click();
    await expect(page.locator('dialog.ft-kalem-pencere')).toHaveCount(0);
  }
  await expect(satirlar(page)).toHaveCount(30);
  await page.route('**/api/faturalar?**', (r) => r.abort());
  await page.locator('[data-suzgec=""]').click();
  await page.goto(eczam.base + '/mobil/#/ozet');
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await expect(satirlar(page)).toHaveCount(30);
  await expect(page.locator('#fl-durum')).toContainText(/Çevrimdışı|Bağlantı yok/);
  // Saklı kopyası olmayan arama: ne yapılacağı yazılır, bağlantı gelince aynı düğmeyle devam edilir
  await page.locator('#fl-ara').fill('SNT-0007');
  const tekrar = page.getByRole('button', { name: 'Tekrar dene' });
  await expect(tekrar).toBeVisible();
  await expect(page.locator('#fl-liste .hata-kutu')).toBeVisible();
  await page.unroute('**/api/faturalar?**');
  await tekrar.click();
  await expect(satirlar(page)).toHaveCount(1);
});

test('fatura yokken ekran ilk adımı söyler', async ({ page, eczam }) => {
  eczam.veritabani.exec('PRAGMA foreign_keys = OFF; UPDATE faturalar SET sube_id = 999; PRAGMA foreign_keys = ON;');
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await expect(page.locator('#fl-liste')).toContainText('Henüz fatura yok');
  await expect(page.locator('#fl-ekle')).toBeInViewport({ ratio: 1 });
});

test('iki boyda, iki temada ve büyük yazıda taşma yok; ilk üç satır ve tek ana düğme görünür', async ({ page, eczam }) => {
  faturaEkle(eczam.veritabani, 40);
  for (const [width, height] of BOYLAR) {
    await page.setViewportSize({ width, height });
    for (const tema of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
      await page.goto(eczam.base + '/mobil/#/faturalar');
      await expect(satirlar(page)).toHaveCount(30);
      await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
      const o = await page.evaluate(() => {
        const { document, innerHeight } = globalThis;
        const dugme = document.querySelector('#fl-ekle').getBoundingClientRect();
        const menu = document.querySelector('#alt-gezinme').getBoundingClientRect();
        return {
          liste: document.querySelector('#fl-liste').getBoundingClientRect().top / innerHeight,
          gorunen: [...document.querySelectorAll('.fl-satir')].filter((s) => s.getBoundingClientRect().bottom <= dugme.top).length,
          ana: document.querySelectorAll('#uygulama .hap.siyah').length,
          bosluk: menu.top - dugme.bottom,
          kucuk: [...document.querySelectorAll('#uygulama a, #uygulama button:not([hidden]), #uygulama input')].filter((x) => x.getBoundingClientRect().height < 44).map((x) => x.outerHTML.slice(0, 80))
        };
      });
      expect(o.liste).toBeLessThanOrEqual(height > 700 ? 0.34 : 0.4);
      expect(o.gorunen).toBeGreaterThanOrEqual(3);
      expect(o.ana).toBe(1);
      expect(o.bosluk).toBeGreaterThanOrEqual(0);
      expect(o.kucuk).toEqual([]);
      expect(await tasma(page)).toBeLessThanOrEqual(1);
      const { violations } = await new AxeBuilder({ page }).include('#uygulama').withRules(['color-contrast', 'button-name', 'link-name', 'label']).analyze();
      expect(violations.map((v) => [tema, width, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
    }
    await page.locator('#uygulama').evaluate((x) => { x.style.zoom = '1.3'; });
    expect(await tasma(page), 'büyük yazı').toBeLessThanOrEqual(1);
    await page.locator('#uygulama').evaluate((x) => { x.style.zoom = ''; });
  }
});

test('360 px: uzun fatura numarası bölünse de tutar tek satırda kalır', async ({ page, eczam }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 360, height: 640 });
  await girisYap(page.request, eczam);
  const no = 'SNT2026000000088100000000000000000000000001';
  eczam.veritabani.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam) VALUES (1, 'elle', 'kontrol', 'Deneme İlaç Dağıtım ve Ecza Ürünleri Sanayi Ticaret', ?, date('now', '+3 hours'), 1234567.89)").run(no);
  // Bir öğenin yazısındaki parçanın kaç satıra yayıldığı
  const satirSayisi = (oge, parca) => oge.evaluate((el, p) => {
    const { document, NodeFilter } = globalThis;
    const gez = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (gez.nextNode()) {
      const i = gez.currentNode.data.indexOf(p);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(gez.currentNode, i);
      r.setEnd(gez.currentNode, i + p.length);
      return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size;
    }
    return 0;
  }, parca);
  for (const [adres, secici] of [['faturalar', '.fl-ac'], ['fatura-tara', '#ft-son .ft-fatura-oge']]) {
    // Tarama ekranı yalnız süren faturayı gösterir
    if (adres === 'fatura-tara') eczam.veritabani.prepare("UPDATE faturalar SET durum = 'okunuyor' WHERE fatura_no = ?").run(no);
    await page.goto(`${eczam.base}/mobil/#/${adres}`);
    const satir = page.locator(secici).filter({ hasText: no }).first();
    await expect(satir).toBeVisible();
    expect(await satirSayisi(satir, '1.234.567,89'), adres + ' tutar').toBe(1);
    expect(await satirSayisi(satir, 'Ürünleri'), adres + ' depo adı').toBe(1);
    const tasan = await satir.locator('.ft-no').evaluate((x) => x.getBoundingClientRect().right);
    expect(tasan, adres).toBeLessThanOrEqual(360);
  }
});

test('toplamı tutmadan onaylanan faturada "Stoğa al" nedeni yazar ve toplamın düzeltildiği formu açar', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  const urun = ekle("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Sentetik Toplam Ürünü', '8690000000012', 110, 150)");
  ekle("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Sentetik Toplam Deposu', '7700000002')");
  // KDV hariç yanlış (320 + 30 ≠ 330): sunucu bu faturayı stoğa almaz
  const id = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'elle', 'onaylandi', 'Sentetik Toplam Deposu', '7700000002', 'TOP-0001', date('now', '+3 hours'), 'TRY', 320, 30, 330)`);
  ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari, skt)
    VALUES (?, 1, 'Sentetik Toplam Ürünü', '8690000000012', ?, 3, 'KUTU', 100, 300, 10, 30, '2035-01-01')`, id, urun);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await satirlar(page).filter({ hasText: 'TOP-0001' }).locator('.fl-ac').tap();
  const pencere = page.locator('.ft-kalem-pencere').first();
  await pencere.getByRole('button', { name: 'Stoğa al' }).tap();
  const hata = pencere.locator('[data-stoga-hata]');
  await expect(hata).toContainText('KDV hariç toplamı ve KDV tutarı genel toplamla uyuşmuyor');
  await expect(hata).toBeInViewport();
  expect(db.prepare('SELECT mal_kabul_id FROM faturalar WHERE id = ?').get(id).mal_kabul_id).toBeNull();
  await hata.getByRole('button', { name: 'Toplamı düzelt' }).tap();
  const form = page.getByRole('dialog', { name: 'Fatura bilgileri' });
  const matrah = form.locator('[name="kdv_haric"]');
  await expect(matrah).toBeFocused();
  await matrah.fill('300');
  await form.getByRole('button', { name: 'Kaydet' }).tap();
  await expect(pencere.getByRole('button', { name: 'Faturayı onayla' })).toBeVisible();
  expect(db.prepare('SELECT kdv_haric, durum FROM faturalar WHERE id = ?').get(id)).toMatchObject({ kdv_haric: 300 });
});
