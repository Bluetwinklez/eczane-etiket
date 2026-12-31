const { test: temelTest, expect } = require('@playwright/test');
const { DatabaseSync } = require('node:sqlite');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

process.env.ECZANEM_DB_PATH = ':memory:';
const app = require('../server/app');
const { db, dbContext, hashPassword } = require('../server/db');
const { normalize } = require('../server/faturaOku');
const { griPngYaz } = require('../server/faturaKisiselMaske');

// Testlerin sahte sayfa baytları gerçek OCR'la okunamaz: maskeleme bu sahte konumlarla (kişisel bilgi yok) çalışır
const SAHTE_SAYFA_PNG = griPngYaz({ genislik: 60, yukseklik: 40, gri: new Uint8Array(60 * 40).fill(255) });
const sahteSayfaOcr = async () => ({
  png: SAHTE_SAYFA_PNG,
  satirlar: [
    { metin: 'DENEME ECZA DEPOSU', x: 2, y: 2, genislik: 50, yukseklik: 6, kelimeler: [] },
    { metin: 'FATURA NO DNM2026000000001', x: 2, y: 12, genislik: 50, yukseklik: 6, kelimeler: [] }
  ]
});

const test = temelTest.extend({
  eczam: async ({ browserName }, use) => {
    if (!['chromium', 'webkit'].includes(browserName)) throw new Error('Bu test Chromium veya WebKit üzerinde çalışır.');
    // Butun testler bu surecteki tek sinirlayiciyi paylasir (hepsi 127.0.0.1, ayni yonetici kimligi):
    // onceki testlerin istekleri bu testin dakikalik butcesinden dusmesin
    app.locals.apiSinirlayici.sifirla();
    const dizin = mkdtempSync(join(tmpdir(), 'eczam-e2e-'));
    const dosya = join(dizin, 'eczane.db');
    db.prepare('VACUUM INTO ?').run(dosya);
    const veritabani = new DatabaseSync(dosya);
    veritabani.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    const sifre = randomBytes(20).toString('hex');
    const { hash, salt } = hashPassword(sifre);
    veritabani.prepare(`UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0
      WHERE kullanici_adi = 'admin'`).run(hash, salt);
    const server = createServer((req, res) => dbContext.run(veritabani, () => app(req, res)));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const oncedenAnahtar = process.env.ANTHROPIC_API_KEY;
    const oncekiKlasor = process.env.ECZAM_FATURA_KLASORU;
    const oncekiYedekDizini = process.env.ECZANEM_YEDEK_DIZINI;
    process.env.ECZANEM_YEDEK_DIZINI = join(dizin, 'yedekler');
    process.env.ECZAM_FATURA_KLASORU = join(dizin, 'faturalar');
    process.env.ANTHROPIC_API_KEY = randomBytes(16).toString('hex');
    app.locals.faturaSayfaOcr = sahteSayfaOcr;
    app.locals.faturaOkuyucu = async () => ({
      okuyan: 'test',
      veri: normalize({
        tedarikci_ad: 'Deneme Deposu', fatura_no: 'E2E-DEMO', toplam: 22, kdv: 2, kdv_haric: 20, tarih: '2026-12-05',
        kalemler: [{ urun_adi: 'Test ürünü', barkod: '9900100000005', miktar: 1, birim_fiyat: 20, tutar: 20, kdv_tutari: 2 }]
      })
    });
    try {
      await use({ base, sifre, veritabani });
    } finally {
      if (oncedenAnahtar === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = oncedenAnahtar;
      if (oncekiKlasor === undefined) delete process.env.ECZAM_FATURA_KLASORU;
      else process.env.ECZAM_FATURA_KLASORU = oncekiKlasor;
      if (oncekiYedekDizini === undefined) delete process.env.ECZANEM_YEDEK_DIZINI;
      else process.env.ECZANEM_YEDEK_DIZINI = oncekiYedekDizini;
      delete app.locals.faturaOkuyucu;
      delete app.locals.faturaSayfaOcr;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      veritabani.close();
      rmSync(dizin, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    }
  }
});

// Sistem ayarı "Bilgisayar okusun": fotoğraf yapay zekâya ancak o belge için onay kutusu işaretlenirse gider
async function bilgisayarOkusun(istek, eczam) {
  expect((await istek.put(eczam.base + '/api/faturalar/yz-izni', { data: { acik: false } })).status()).toBe(200);
}

async function girisYap(istek, eczam) {
  const yanit = await istek.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: 'admin', sifre: eczam.sifre } });
  expect(yanit.status()).toBe(200);
}

async function menudenSec(page, key) {
  const menuBtn = page.locator('#menu-ac-btn');
  if (await menuBtn.isVisible()) {
    const tamMenu = page.locator('#tam-menu');
    if (await tamMenu.isHidden()) await menuBtn.click();
    await tamMenu.locator(`a[data-key="${key}"]`).click();
    return;
  }
  if (key === 'anasayfa') {
    await page.locator('#nav-kategoriler a[data-kategori="anasayfa"]').click();
    return;
  }
  await menuGrubunuAc(page, key);
  const altLink = page.locator(`#nav a[data-key="${key}"]`);
  // Kategori bağlantısı o sayfayı zaten açtıysa ikinci tıklama gerekmez (geri gelen taslak penceresi menüyü örter)
  if (await altLink.count() && await altLink.getAttribute('aria-current') !== 'page') await altLink.click();
}

// Sayfanın kategorisini açar; 2. satırda "Diğer" listesine taşmışsa onu da açar
async function menuGrubunuAc(page, key) {
  const tamBolum = page.locator('#tam-menu section[data-tam-kategori]').filter({ has: page.locator(`a[data-key="${key}"]`) });
  if (await tamBolum.count()) {
    const katKey = await tamBolum.first().getAttribute('data-tam-kategori');
    const katLink = page.locator(`#nav-kategoriler a[data-kategori="${katKey}"]`);
    if (await katLink.count() && !(await katLink.getAttribute('aria-current'))) {
      await katLink.click();
      await expect(katLink).toHaveAttribute('aria-current', /^(true|page)$/);
    }
  }
  const diger = page.locator('#nav-diger');
  if (await diger.count() && await diger.isVisible() && await diger.locator(`a[data-key="${key}"]`).count()) {
    if (!(await diger.evaluate((el) => el.open))) await diger.locator(':scope > summary').click();
  }
}

// Alış Faturaları: 14 görünüm "Görünüm" menüsündedir
async function faturaGorunumu(page, key) {
  const menu = page.locator('#fa-gorunum');
  if (!(await menu.evaluate((el) => el.open))) await menu.locator('summary').click();
  await page.locator(`[data-fa-sekme="${key}"]`).click();
}

// Kapalı bir menüdeki ya da bölümdeki öğe: önce başlığına basılır, sonra öğe kullanılır
async function bolumunuAc(oge) {
  await oge.waitFor({ state: 'attached' });
  const bolum = oge.locator('xpath=ancestor::details[1]');
  if ((await bolum.count()) && !(await bolum.evaluate((d) => d.open))) await bolum.locator(':scope > summary').click();
  return oge;
}
// Liste bu arada yeniden çizilirse menü kapanır; menü yeniden açılır, tıklama yine bir kez yapılır
const menudenTikla = (dugme) => expect(async () => {
  await (await bolumunuAc(dugme)).click({ timeout: 3000 });
}).toPass();

// Sayı kutusunun değeri (para kutusu ekranda 1.400,00 yazar; değeri 1400'dür)
const kutuDegeri = (kutu, beklenen) => expect.poll(() => kutu.evaluate((el) => el.value)).toBe(beklenen);

module.exports = { test, expect, bilgisayarOkusun, girisYap, menudenSec, menuGrubunuAc, faturaGorunumu, bolumunuAc, menudenTikla, kutuDegeri };
