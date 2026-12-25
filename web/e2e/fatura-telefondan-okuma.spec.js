// Telefondan gönderilen fatura: yapay zekâ seçilmese de bilgisayarda okunur; telefon sonucu bekler, okunamazsa nedeni yazar.
// iPhone uygulamasında service worker yoktur; o durum burada tarayıcıdan kaldırılarak denenir. Veriler sentetiktir.
const { test, expect, girisYap } = require('./yardimcilar');
const { AxeBuilder } = require('@axe-core/playwright');
const app = require('../server/app');
const { griPngYaz } = require('../server/faturaKisiselMaske');

const SATIRLAR = [
  'DENEME ECZA DEPOSU A.S.', 'VKN: 1234567890', 'Fatura No: DNM2026000000771', 'Fatura Tarihi: 05.12.2026',
  'Sıra Ürün Adı Barkod Miktar Birim Birim Fiyat İsk% KDV% KDV Tutarı Tutar',
  '1 DENEME 20MG TABLET 8699546090115 10 KUTU 50,00 %0 %10 50,00 500,00',
  'Mal Hizmet Toplam Tutarı: 500,00 TL', 'Hesaplanan KDV: 50,00 TL', 'Ödenecek Tutar: 550,00 TL'
];
const png = griPngYaz({ genislik: 60, yukseklik: 40, gri: new Uint8Array(60 * 40).fill(255) });
const sayfa = (metinler) => ({ png, satirlar: metinler.map((metin, i) => ({ metin, x: 2, y: 2 + i * 10, genislik: 50, yukseklik: 6, kelimeler: [] })) });
const SW_YOK = () => { delete globalThis.Navigator.prototype.serviceWorker; };

async function ekran(page, eczam) {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await expect(page.locator('#ft-cek')).toBeVisible();
}
async function fotoEkle(page, satirlarim = SATIRLAR) {
  const veri = await page.evaluate((satirlar) => {
    const c = globalThis.document.createElement('canvas');
    c.width = 1500;
    c.height = 900;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#111';
    g.font = '32px Arial';
    satirlar.forEach((s, i) => g.fillText(s, 40, 80 + i * 80));
    return c.toDataURL('image/png').split(',')[1];
  }, satirlarim);
  await page.locator('#ft-galeri').setInputFiles({ name: 'sentetik.png', mimeType: 'image/png', buffer: Buffer.from(veri, 'base64') });
  await expect(page.locator('#ft-gonder')).toBeEnabled();
}
const tasma = (page) => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth);

test('gönderilen fatura bilgisayarda okunur: önce "okunuyor", bitince sonuç; ekrandan çıkınca sorulmaz', async ({ page, eczam }) => {
  let ac;
  const kapi = new Promise((r) => { ac = r; });
  app.locals.faturaSayfaOcr = async () => { await kapi; return sayfa(SATIRLAR); };
  let yz = 0;
  app.locals.faturaOkuyucu = async () => { yz++; throw new Error('gönderilmemeli'); };
  await page.addInitScript(SW_YOK);
  await ekran(page, eczam);
  await fotoEkle(page);
  await page.locator('#ft-gonder').tap();
  const durum = page.locator('#ft-gonderim-durum');
  await expect(durum).toContainText('bilgisayarda okunuyor');
  await expect(durum).not.toContainText('okundu');
  await expect(page.locator('#ft-son')).toContainText('Okunuyor…');
  await expect(page.locator('#ft-son')).not.toContainText('Elle girilecek');
  ac();
  await expect(durum).toContainText('okundu: 1 kalem', { timeout: 20000 });
  await expect(page.locator('#ft-son')).toContainText('DNM2026000000771');
  expect(yz).toBe(0);

  // İkinci gönderim okunurken ekrandan çıkılır: liste bir daha sorulmaz
  let birak;
  const surer = new Promise((c) => { birak = c; });
  app.locals.faturaSayfaOcr = async () => { await surer; return sayfa([]); };
  await fotoEkle(page, ['DENEME IKINCI SAYFA']);
  await page.locator('#ft-gonder').tap();
  await expect(durum).toContainText('bilgisayarda okunuyor');
  await page.evaluate(() => { globalThis.location.hash = '#/ozet'; });
  await expect(page.locator('#ft-gonder')).toHaveCount(0);
  let sorgu = 0;
  page.on('request', (r) => { if (r.url().includes('/api/faturalar?limit=10')) sorgu++; });
  // Yoklama aralığı 4 sn: hiç istek gitmediği ancak bu süre geçince anlaşılır
  await page.waitForTimeout(6000);
  expect(sorgu).toBe(0);
  birak();
});

test('okunamayan fatura: neden ve yapılacak iş gönderim alanında ve listede yazar', async ({ page, eczam }) => {
  app.locals.faturaSayfaOcr = async () => sayfa([]);
  await page.addInitScript(SW_YOK);
  await ekran(page, eczam);
  await fotoEkle(page);
  await page.locator('#ft-gonder').tap();
  await expect(page.locator('#ft-gonderim-hata')).toContainText('okunabilir yazı bulunamadı', { timeout: 20000 });
  await expect(page.locator('#ft-gonderim-hata')).toContainText('yeniden çekip gönderin');
  await expect(page.locator('#ft-gonderim-durum')).toBeHidden();
  await expect(page.locator('#ft-son .ft-okuma-notu')).toContainText('okunabilir yazı bulunamadı');
  await expect(page.locator('#ft-son')).toContainText('Elle girilecek');
  expect(await tasma(page)).toBeLessThanOrEqual(1);
  for (const tema of ['light', 'dark']) {
    await page.locator('html').evaluate((el, t) => el.setAttribute('data-theme', t), tema);
    const sonuc = await new AxeBuilder({ page }).include('#ft-son').include('#ft-gonderim-hata').withRules(['color-contrast']).analyze();
    expect(sonuc.violations).toEqual([]);
  }
});

test('service worker yoksa çevrimdışı düğmesi ve hata yerine tek cümle görünür; telefonda yerel OCR yine çalışır', async ({ page, eczam }) => {
  test.setTimeout(180000);
  await page.addInitScript(SW_YOK);
  await ekran(page, eczam);
  await page.locator('#ft-secenek > summary').click();
  const alan = page.locator('#ft-cevrimdisi');
  await expect(alan.locator('button')).toBeHidden();
  await expect(alan.locator('[role="alert"]')).toBeHidden();
  await expect(alan.getByRole('status')).toHaveText('Fotoğraflar gönderilince bilgisayarda okunur.');
  await fotoEkle(page);
  await page.locator('#ft-yerel-ocr').check();
  const istek = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/faturalar'), { timeout: 150000 });
  await page.locator('#ft-gonder').tap();
  const govde = (await istek).postDataJSON();
  expect(govde.okuma).toBe('yerel');
  expect(govde.ocr_motor).toBe('pp-ocrv5-mobile-latin');
  expect(govde.ocr_metin).toContain('DNM2026000000771');
  await expect(page.locator('#ft-son')).toContainText('DNM2026000000771');
});

// Gerçek OCR: telefonda hiçbir kutu işaretlenmeden gönderilen fotoğraflar. Yapay zekâ bağlı değilken ve bağlı olup
// okuyamazken (kalıcı izin açık) numara, tarih, toplamlar ve satırlar kimse bir düğmeye basmadan gelir.
const kurus = (n) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function faturaVerisi(no, satirSayisi) {
  // Barkodların denetim hanesi hesaplanır; ürünler uydurmadır
  const barkod = (i) => {
    const govde = `8699546${String(9000 + i * 7).padStart(5, '0')}`;
    const t = [...govde].reduce((a, c, k) => a + Number(c) * (k % 2 ? 3 : 1), 0);
    return govde + ((10 - (t % 10)) % 10);
  };
  const adlar = ['DENEME TABLET', 'ORNEK SURUP', 'SENTETIK KREM', 'DENEME DAMLA', 'ORNEK KAPSUL'];
  const kalemler = Array.from({ length: satirSayisi }, (_, i) => {
    const miktar = 2 + (i % 8);
    const fiyat = 40 + i * 5;
    return { ad: `${adlar[i % 5]} ${10 + i} MG`, barkod: barkod(i), miktar, fiyat, tutar: miktar * fiyat };
  });
  const haric = kalemler.reduce((t, k) => t + k.tutar, 0);
  return { no, kalemler, haric, kdv: haric / 10, toplam: haric * 1.1 };
}
// Fotoğraf tarayıcıda çizilir: bej masa üzerinde kâğıt, gerçek yazı tipi; istenirse yan ya da ters çevrilir
async function fotografCiz(page, veri, { yon = 0, termal = false } = {}) {
  const uzun = await page.evaluate(({ veri: v, yon: y, termal: t, para }) => {
    const c = globalThis.document.createElement('canvas');
    const g = c.getContext('2d');
    const satir = t ? 46 : 44;
    c.width = t ? 1000 : 1700;
    c.height = t ? 700 + v.kalemler.length * satir * 2 : 900 + v.kalemler.length * satir;
    g.fillStyle = '#cbbf9f';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#fdfdfb';
    g.fillRect(30, 30, c.width - 60, c.height - 60);
    g.fillStyle = '#1b1b1b';
    let yy = 100;
    const yaz = (parcalar, boy = 28) => {
      g.font = `${boy}px ${t ? '"Courier New", monospace' : 'Arial, sans-serif'}`;
      for (const [x, m] of parcalar) g.fillText(m, x, yy);
      yy += satir;
    };
    yaz([[80, 'DENEME ECZA DEPOSU A.Ş.']], 34);
    yaz([[80, 'VKN: 1234567890']]);
    yaz([[80, `Fatura No: ${v.no}`]]);
    yaz([[80, 'Fatura Tarihi: 05.12.2026']]);
    yy += satir / 2;
    if (t) {
      // Depo termal fişi: ürün adı ayrı satırda, sayılar altında; barkod basılmaz
      yaz([[80, 'SN'], [140, 'PSF'], [250, 'Miktar'], [370, 'Ecz.Kari'], [510, 'DSF'], [610, 'Iskonto'], [740, 'KDV'], [830, 'Tutar']], 22);
      for (const [i, k] of v.kalemler.entries()) {
        yaz([[80, `${i + 1} ${k.ad}`]], 26);
        yaz([[140, para[i].psf], [270, String(k.miktar)], [390, '12,00'], [510, para[i].fiyat], [750, '10'], [830, para[i].tutar]], 26);
      }
    } else {
      yaz([[80, 'Sıra'], [160, 'Ürün Adı'], [620, 'Barkod'], [880, 'Miktar'], [1020, 'Birim Fiyat'], [1220, 'KDV %'], [1340, 'KDV Tutarı'], [1530, 'Tutar']], 24);
      for (const [i, k] of v.kalemler.entries()) {
        yaz([[80, String(i + 1)], [160, k.ad], [620, k.barkod], [880, `${k.miktar} KUTU`], [1040, para[i].fiyat], [1230, '%10'], [1360, para[i].kdv], [1530, para[i].tutar]], 26);
      }
    }
    yy += satir / 2;
    const x = t ? 80 : 1000;
    yaz([[x, `Mal Hizmet Toplam Tutarı: ${v.haricYazi} TL`]]);
    yaz([[x, `Hesaplanan KDV (%10): ${v.kdvYazi} TL`]]);
    yaz([[x, `Ödenecek Tutar: ${v.toplamYazi} TL`]], 30);
    if (!y) return c.toDataURL('image/jpeg', 0.92);
    const d = globalThis.document.createElement('canvas');
    const yan = y !== 180;
    d.width = yan ? c.height : c.width;
    d.height = yan ? c.width : c.height;
    const h = d.getContext('2d');
    h.translate(d.width / 2, d.height / 2);
    h.rotate((y * Math.PI) / 180);
    h.drawImage(c, -c.width / 2, -c.height / 2);
    return d.toDataURL('image/jpeg', 0.92);
  }, {
    veri: { ...veri, haricYazi: kurus(veri.haric), kdvYazi: kurus(veri.kdv), toplamYazi: kurus(veri.toplam) }, yon, termal,
    para: veri.kalemler.map((k) => ({ fiyat: kurus(k.fiyat), psf: kurus(k.fiyat * 1.5), kdv: kurus(k.tutar / 10), tutar: kurus(k.tutar) }))
  });
  return Buffer.from(uzun.split(',')[1], 'base64');
}

const RESIMLER = [
  ['düz', 2, {}], ['yan', 3, { yon: 90 }], ['ters', 4, { yon: 180 }], ['termal fiş', 3, { termal: true }], ['uzun fatura', 28, {}]
];
for (const yzBagli of [false, true]) {
  for (const [n, [ad, adet, secenek]] of RESIMLER.entries()) {
    test(`gerçek OCR, kutu işaretsiz: ${ad} fotoğraf, yapay zekâ ${yzBagli ? 'bağlı ama okuyamıyor' : 'bağlı değil'}`, async ({ page, eczam }) => {
      test.setTimeout(300000);
      delete app.locals.faturaSayfaOcr;
      let yz = 0;
      app.locals.faturaOkuyucu = async () => { yz++; throw Object.assign(new Error('fetch failed'), { status: 503 }); };
      await page.addInitScript(SW_YOK);
      await ekran(page, eczam);
      if (yzBagli) expect((await page.request.put(eczam.base + '/api/faturalar/yz-izni', { data: { acik: true } })).status()).toBe(200);
      else delete process.env.ANTHROPIC_API_KEY;
      await page.reload();
      const veri = faturaVerisi(`DNM20260000008${yzBagli ? 2 : 1}${n}`, adet);
      await page.locator('#ft-galeri').setInputFiles({ name: 'fatura.jpg', mimeType: 'image/jpeg', buffer: await fotografCiz(page, veri, secenek) });
      await expect(page.locator('#ft-gonder')).toBeEnabled();
      for (const kutu of await page.locator('#ft-yerel-ocr, #ft-dis-okuma').all()) await expect(kutu).not.toBeChecked();
      let son = performance.now();
      let enUzun = 0;
      const olcum = setInterval(() => { const s = performance.now(); enUzun = Math.max(enUzun, s - son); son = s; }, 5);
      try {
        await page.locator('#ft-gonder').tap();
        await expect(page.locator('#ft-gonderim-durum')).toContainText(`okundu: ${adet} kalem`, { timeout: 240000 });
      } finally { clearInterval(olcum); }
      console.log(`${ad}: sunucu ana iş parçacığında en uzun duraklama ${enUzun.toFixed(0)} ms`);
      const f = await (await page.request.get(eczam.base + '/api/faturalar/1')).json();
      expect({ no: f.fatura_no, vkn: f.tedarikci_vkn, tarih: f.tarih, haric: f.kdv_haric ?? f.mal_hizmet_toplam, kdv: f.kdv, toplam: f.toplam, okuyan: f.okuyan })
        .toEqual({ no: veri.no, vkn: '1234567890', tarih: '2026-12-05', haric: veri.haric, kdv: Number(veri.kdv.toFixed(2)), toplam: Number(veri.toplam.toFixed(2)), okuyan: 'yerel-ocr' });
      expect(f.kalemler.map((k) => [k.barkod, k.miktar, k.birim_fiyat, k.tutar])).toEqual(veri.kalemler.map((k) => [secenek.termal ? null : k.barkod, k.miktar, k.fiyat, k.tutar]));
      expect(yz).toBe(yzBagli ? 1 : 0);
      if (yzBagli) expect(f.uyarilar.join(' ')).toContain('Yapay zekâ okuyamadı');
      await expect(page.locator('#ft-son')).toContainText(veri.no);
    });
  }
}

test('mükerrer diye reddedilen sayfa yeni fotoğraf eklenince listeden çıkar; sonraki gönderimde yalnız yeni fotoğraf gider', async ({ page, eczam }) => {
  app.locals.faturaSayfaOcr = async () => sayfa([]);
  await page.addInitScript(SW_YOK);
  await ekran(page, eczam);
  const gonder = async () => {
    const istek = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/faturalar'));
    await page.locator('#ft-gonder').tap();
    return (await istek).postDataJSON().sayfalar.length;
  };
  await fotoEkle(page, ['DENEME AYNI SAYFA']);
  await gonder();
  await expect(page.locator('#ft-sayfalar [data-sil]')).toHaveCount(0);
  await fotoEkle(page, ['DENEME AYNI SAYFA']);
  await gonder();
  await expect(page.locator('#ft-gonderim-hata')).toContainText('daha önce yüklenmiş (Fatura #1)');
  await expect(page.locator('#ft-mevcut-fatura')).toHaveText('Mevcut faturayı aç (#1)');
  // Reddedilen sayfa uyarıyla birlikte görünür kalır; ekran yeniden açılsa da yeni fotoğraf eklenince çıkar
  await expect(page.locator('#ft-sayfalar [data-sil]')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('#ft-sayfalar [data-sil]')).toHaveCount(1);
  await fotoEkle(page, ['DENEME YENI SAYFA']);
  await expect(page.locator('#ft-sayfalar [data-sil]')).toHaveCount(1);
  expect(await gonder()).toBe(1);
});

test('bağlantı gelince arka planda reddedilen paket yeni belgeye karışmaz, mevcut fatura açılabilir', async ({ page, context, eczam }) => {
  app.locals.faturaSayfaOcr = async () => sayfa([]);
  await page.addInitScript(SW_YOK);
  await ekran(page, eczam);
  await fotoEkle(page, ['DENEME AYNI SAYFA']);
  await page.locator('#ft-gonder').tap();
  // Okumanın bitmesi beklenir: sonuç durum satırından hata alanına geçer, geç kalan sonuç aşağıdaki mesajı ezmesin
  await expect(page.locator('#ft-gonderim-hata')).toContainText('fotoğrafta okunabilir yazı bulunamadı');
  await fotoEkle(page, ['DENEME AYNI SAYFA']);
  await context.setOffline(true);
  await page.locator('#ft-gonder').tap();
  await expect(page.locator('#ft-gonderim-hata')).toContainText('bağlantıyı kontrol');
  await page.evaluate(() => { globalThis.location.hash = '#/ozet'; });
  await expect(page.locator('#ft-gonder')).toHaveCount(0);
  const yanit = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/faturalar'));
  await context.setOffline(false);
  expect((await yanit).status()).toBe(409);
  await expect(page.getByText('daha önce yüklenmiş (Fatura #1)')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/fatura-tara'; });
  await expect(page.locator('#ft-mevcut-fatura')).toHaveText('Mevcut faturayı aç (#1)');
  await fotoEkle(page, ['DENEME YENI SAYFA']);
  await expect(page.locator('#ft-sayfalar [data-sil]')).toHaveCount(1);
  const istek = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/faturalar'));
  await page.locator('#ft-gonder').tap();
  expect((await istek).postDataJSON().sayfalar.length).toBe(1);
});

test('iade ekranındaki son 7 gün Türkiye gününe göre başlar (gece yarısından sonra)', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.clock.setFixedTime(new Date('2026-12-20T00:30:00+03:00'));
  const istek = page.waitForRequest((r) => r.url().includes('/api/satislar?baslangic='));
  await page.goto(eczam.base + '/mobil/#/iade');
  expect(new URL((await istek).url()).searchParams.get('baslangic')).toBe('2026-12-13');
});

test('telefon gönderiminde stok seçimi, eksik tedarikçi ve mükerrer yükleme sözleşmesi', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const oncekiAnahtar = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  let yz = 0;
  app.locals.faturaOkuyucu = async () => { yz++; throw new Error('dış okuma çağrılmamalı'); };
  const urun = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('DENEME KREM', '8691234567890', 90)").run().lastInsertRowid);
  const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok || 0;
  const borc = () => db.prepare('SELECT tip, tutar FROM tedarikci_hareketleri ORDER BY id').all().map(h => ({ ...h }));
  const oncekiBorc = borc();
  const belge = (no, gun) => ['DENEME ECZA DEPOSU', 'VKN: 1234567890', 'Fatura No: ' + no, 'Fatura Tarihi: ' + gun + '.12.2026',
    '1 DENEME KREM 8691234567890 10+2 KUTU 50,00 %0 %10 50,00 500,00 LOT: TEST-1 SKT: 2029-06-30',
    'Ara Toplam: 500,00 TL', 'Hesaplanan KDV: 50,00 TL', 'Genel Toplam: 550,00 TL'];
  try {
    await page.addInitScript(SW_YOK);
    await ekran(page, eczam);
    const secim = page.locator('#ft-otomatik-stok');
    await expect(secim).toBeChecked(); // telefon ekranının gerçek varsayılanı
    const gonder = async (satirlar, id, secili) => {
      app.locals.faturaSayfaOcr = async () => sayfa(satirlar);
      await secim.setChecked(secili);
      await fotoEkle(page, satirlar);
      const cevap = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/faturalar'));
      await page.locator('#ft-gonder').tap();
      const r = await cevap;
      const govde = r.request().postDataJSON();
      expect(govde.otomatik_stok).toBe(secili ? true : undefined);
      expect(govde.dis_aktarim_onayi).toBeUndefined();
      if (id === null) {
        expect(r.status()).toBe(409);
        await expect(page.locator('#ft-gonderim-hata')).toContainText('daha önce yüklenmiş');
        return;
      }
      expect(r.status()).toBe(201);
      const faturaId = (await r.json()).id;
      expect(faturaId).toBeTruthy();
      const row = () => db.prepare('SELECT durum, mal_kabul_id FROM faturalar WHERE id=?').get(faturaId);
      await expect.poll(() => row().durum, { timeout: 25000 }).toBe(id);
      await expect(page.locator('#ft-sayfalar [data-sil]')).toHaveCount(0);
      const detay = await (await page.request.get(eczam.base + "/api/faturalar/" + faturaId)).json();
      return { ...row(), uyarilar: detay.uyarilar };
    };
    const a = await gonder(belge('DEN2026000000070', '07'), 'okundu', false);
    expect(a.mal_kabul_id).toBeNull();
    expect(stok()).toBe(0);
    expect(borc()).toEqual(oncekiBorc);
    const b = await gonder(belge('DEN2026000000072', '06'), 'okundu', true);
    expect(b.mal_kabul_id).toBeNull();
    expect(stok()).toBe(0);
    expect(borc()).toEqual(oncekiBorc);
    expect(b.uyarilar.join(' ')).toMatch(/Stoğa alınmadı\. Tedarikçiyi seçin\./);
    db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('DENEME ECZA DEPOSU', '1234567890')").run();
    const son = belge('DEN2026000000071', '08');
    const c = await gonder(son, 'onaylandi', true);
    expect(c.mal_kabul_id).toBeTruthy();
    expect(stok()).toBe(12);
    expect(borc().slice(oncekiBorc.length)).toEqual([{ tip: 'fatura', tutar: 550 }]);
    await gonder(son, null, true);
    expect(stok()).toBe(12);
    expect(borc().slice(oncekiBorc.length)).toEqual([{ tip: 'fatura', tutar: 550 }]);
    expect(yz).toBe(0);
    console.log('FATURA-STOK ' + JSON.stringify({ varsayilan: true, inceleme: 0, tedarikcisiz: 0, kutu: stok(), borc: borc().slice(oncekiBorc.length), disOkuma: yz }));
  } finally {
    if (oncekiAnahtar === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = oncekiAnahtar;
  }
});
