/* global NAV, TITLES, menuIcinRolUygunMu, location, document, window -- page.evaluate icindeki kod tarayicida calisir */
// Butun sayfalar uc rolle tek tek acilir: sunucu hatasi, tarayici hatasi, "undefined" / "NaN" gibi
// bozuk yazi ve yatay tasma aranir. ECZAM_TARAMA_KLASORU verilirse her sayfanin goruntusu kaydedilir.
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const { test, expect } = require('./yardimcilar');
const { hashPassword } = require('../server/db');

const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';
const BOZUK_YAZI = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date/;

async function rolIleGir(page, eczam, rol) {
  const sifre = 'Tarama-' + rol + '-9x!';
  const { hash, salt } = hashPassword(sifre);
  const sonuc = eczam.veritabani.prepare(`UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0
    WHERE kullanici_adi = ?`).run(hash, salt, rol);
  expect(sonuc.changes, rol + ' kullanicisi hazir veride olmali').toBe(1);
  const yanit = await page.request.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: rol, sifre } });
  expect(yanit.status()).toBe(200);
}

for (const rol of ['admin', 'eczaci', 'kasiyer']) {
  test(`tam tarama: ${rol} butun sayfalari hatasiz acar`, async ({ page, eczam }) => {
    test.setTimeout(240000);
    await page.setViewportSize({ width: 1366, height: 768 });
    const sorunlar = [];
    let sayfa = 'giris';
    page.on('pageerror', (hata) => sorunlar.push(`${sayfa}: tarayici hatasi: ${hata.message}`));
    page.on('console', (ileti) => {
      if (ileti.type() !== 'error') return;
      const metin = ileti.text();
      // Yetkisiz istek tarayicida zaten "Failed to load resource" olarak gorunur; yanitlar asagida ayrica denetlenir
      if (/Failed to load resource/.test(metin)) return;
      sorunlar.push(`${sayfa}: konsol hatasi: ${metin.slice(0, 200)}`);
    });
    page.on('response', (yanit) => {
      const adres = new URL(yanit.url());
      if (!adres.pathname.startsWith('/api/')) {
        if (yanit.status() >= 400) sorunlar.push(`${sayfa}: ${yanit.status()} ${adres.pathname}`);
        return;
      }
      // Sayfanin kendi actigi istek 4xx/5xx donmemeli: rol icin yasak istek atiliyorsa menu ile yetki uyusmuyor demektir
      if (yanit.status() >= 400) sorunlar.push(`${sayfa}: ${yanit.request().method()} ${adres.pathname}${adres.search} -> ${yanit.status()}`);
    });

    await rolIleGir(page, eczam, rol);
    await page.goto(eczam.base);
    await expect(page.locator('#page-title')).toHaveText('Günün Özeti');
    const menu = await page.evaluate(() => NAV.filter((n) => menuIcinRolUygunMu(n)).map((n) => n.key));
    expect(menu.length).toBeGreaterThan(20);
    if (GORUNTU) mkdirSync(join(GORUNTU, rol), { recursive: true });

    for (const anahtar of menu) {
      sayfa = anahtar;
      await page.evaluate((k) => { location.hash = '#' + k; }, anahtar);
      await expect(page.locator('#page-title')).toHaveText(await page.evaluate((k) => TITLES[k] || '', anahtar));
      await page.waitForLoadState('networkidle');
      await expect.poll(() => page.locator('#content').evaluate((icerik) => icerik.innerHTML.length),
        { message: `${anahtar}: sayfa içeriği yüklenmeli` }).toBeGreaterThanOrEqual(80);
      const durum = await page.evaluate(() => {
        const icerik = document.getElementById('content');
        return {
          hata: icerik.querySelector('.empty-state.hata')?.innerText || '',
          metin: icerik.innerText,
          uzunluk: icerik.innerHTML.length,
          tasma: document.documentElement.scrollWidth - window.innerWidth
        };
      });
      if (durum.hata) sorunlar.push(`${anahtar}: sayfa hata gosteriyor: ${durum.hata.slice(0, 160)}`);
      if (durum.uzunluk < 80) sorunlar.push(`${anahtar}: sayfa bos (${durum.uzunluk} karakter)`);
      const bozuk = durum.metin.match(BOZUK_YAZI);
      if (bozuk) {
        const yer = durum.metin.indexOf(bozuk[0]);
        sorunlar.push(`${anahtar}: bozuk yazi "${durum.metin.slice(Math.max(0, yer - 50), yer + 40).replace(/\s+/g, ' ')}"`);
      }
      if (durum.tasma > 4) sorunlar.push(`${anahtar}: sayfa ${durum.tasma}px yana tasiyor (1366 genislikte)`);
      if (GORUNTU) {
        // Sayfa yumusak belirerek acilir: goruntu animasyon bitince alinir (yarim soluk goruntu hata gibi gorunur)
        await page.waitForTimeout(700);
        await page.screenshot({ path: join(GORUNTU, rol, anahtar + '.png') });
      }
    }
    expect(sorunlar, sorunlar.join('\n')).toEqual([]);
  });
}

test('kasiyer toplu mesaj formunu kullanamaz (sunucu da 403 verir), eczaci kullanabilir', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await rolIleGir(page, eczam, 'kasiyer');
  await page.goto(eczam.base + '/#bildirimler');
  await expect(page.locator('#toplu-form textarea[name=mesaj]')).toBeDisabled();
  await expect(page.locator('#toplu-onizle')).toBeDisabled();
  await expect(page.locator('#toplu-sonuc')).toContainText('yalnızca eczacı ya da yönetici');
  const yanit = await page.request.post(eczam.base + '/api/bildirimler/toplu', { data: { segment: 'tum', kanal: 'sms', mesaj: 'x', onizleme: true } });
  expect(yanit.status()).toBe(403);
  await page.request.post(eczam.base + '/api/auth/logout');
  await rolIleGir(page, eczam, 'eczaci');
  await page.goto(eczam.base + '/#bildirimler');
  await page.reload();
  await expect(page.locator('#toplu-form textarea[name=mesaj]')).toBeEnabled();
});
