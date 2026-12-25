// Şifreyle giren telefonun bekleyen bağlantı isteği kalkar; onaylı telefonun otomatik girişi sürer.
const { test, expect, girisYap } = require('./yardimcilar');

const bekleyen = (db) => db.prepare("SELECT COUNT(*) AS c FROM mobil_cihazlar WHERE durum = 'bekliyor'").get().c;
async function sifreyleGir(page, eczam) {
  await page.locator('#kad').fill('admin');
  await page.locator('#sif').fill(eczam.sifre);
  await page.locator('#giris-form button').click();
  await expect(page).toHaveURL(/#\/ozet/);
}

test('şifreyle girince telefonun kendi isteği kalkar, başka telefonunki kalır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  db.prepare("DELETE FROM mobil_cihazlar WHERE durum = 'bekliyor'").run();
  await page.request.post(`${eczam.base}/api/mobil-eslesme/istek`, { data: { anahtar: 'B'.repeat(43), ad: 'Başka telefon' } });
  await page.goto(`${eczam.base}/mobil/`);
  await expect(page.locator('.eslesme-kod')).toHaveText(/^\d{3} \d{3}$/);
  expect(bekleyen(db)).toBe(2);
  await page.locator('#sifre-ile').click();
  await sifreyleGir(page, eczam);
  await expect.poll(() => bekleyen(db)).toBe(1);
  expect(db.prepare("SELECT ad FROM mobil_cihazlar WHERE durum = 'bekliyor'").get().ad).toBe('Başka telefon');
  db.prepare("DELETE FROM mobil_cihazlar WHERE durum = 'bekliyor'").run();
});

test('istek yanıtı gelmeden şifreye geçilse de istek sahipsiz kalmaz: yeniden açılış aynı isteği kullanır, giriş onu kaldırır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  db.prepare("DELETE FROM mobil_cihazlar WHERE durum = 'bekliyor'").run();
  let birak;
  const kapi = new Promise((coz) => { birak = coz; });
  await page.route('**/api/mobil-eslesme/istek', async (rota) => {
    const yanit = await rota.fetch();
    await kapi;
    await rota.fulfill({ response: yanit });
  }, { times: 1 });
  await page.goto(`${eczam.base}/mobil/`);
  await expect.poll(() => bekleyen(db)).toBe(1);
  await page.locator('#sifre-ile').click();
  birak();
  await expect(page.locator('#giris-form')).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const kayit = await globalThis.EczamCihaz?.depo.oku('cihaz', 'giris').catch(() => null);
    return Boolean(kayit?.deger) || Object.keys(globalThis.localStorage).some((k) => /cihaz/i.test(k));
  })).toBe(true);
  await page.reload();
  await expect(page.locator('.eslesme-kod')).toHaveText(/^\d{3} \d{3}$/);
  expect(bekleyen(db)).toBe(1);
  await page.locator('#sifre-ile').click();
  await sifreyleGir(page, eczam);
  await expect.poll(() => bekleyen(db)).toBe(0);
});

test('onaylı telefon şifreyle girse de çerez silinince yine kendisi girer', async ({ page, browser, eczam }) => {
  await page.goto(`${eczam.base}/mobil/`);
  await expect(page.locator('.eslesme-kod')).toHaveText(/^\d{3} \d{3}$/);
  const pc = await browser.newContext();
  await girisYap(pc.request, eczam);
  const [istek] = await (await pc.request.get(`${eczam.base}/api/mobil-eslesme/bekleyen`)).json();
  expect((await pc.request.post(`${eczam.base}/api/mobil-eslesme/${istek.id}/onayla`)).ok()).toBe(true);
  await pc.close();
  await expect(page).toHaveURL(/#\/ozet/, { timeout: 10000 });
  await page.context().clearCookies();
  // Otomatik giriş bir kez engellenir: kullanıcı şifreyle girer
  await page.route('**/api/auth/cihaz-giris', (rota) => rota.abort(), { times: 1 });
  await page.goto(`${eczam.base}/mobil/?y=1`);
  await sifreyleGir(page, eczam);
  await page.waitForLoadState('networkidle');
  await page.context().clearCookies();
  await page.goto(`${eczam.base}/mobil/?y=2`);
  await expect(page).toHaveURL(/#\/ozet/, { timeout: 10000 });
  await expect(page.locator('.eslesme-kod')).toHaveCount(0);
});
