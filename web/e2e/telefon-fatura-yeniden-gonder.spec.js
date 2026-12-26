// Bilgisayar kapanıp açılınca (Wi-Fi kopmadan, 'online' olayı gelmeden) sıradaki fatura kendiliğinden ve bir kez gider.
const { test, expect, girisYap } = require('./yardimcilar');

async function hazirla(page, eczam) {
  await girisYap(page.request, eczam);
  await page.clock.install();
  const durum = { kapali: true, anahtarlar: [] };
  await page.route('**/api/**', (route) => {
    const istek = route.request();
    if (istek.method() === 'POST' && istek.url().endsWith('/api/faturalar')) durum.anahtarlar.push(istek.headers()['idempotency-key']);
    return durum.kapali ? route.abort('connectionrefused') : route.continue();
  });
  durum.kapali = false;
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const resim = await page.evaluate(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'galeri.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await expect(page.locator('#ft-gonder')).toBeEnabled();
  durum.kapali = true;
  await page.locator('#ft-gonder').click();
  await expect(page.locator('#ft-gonderim-hata')).toContainText('Gönderilemedi');
  await expect(page.locator('#ft-taslak-durum')).toContainText('yeniden denenecek');
  return durum;
}
const say = (eczam) => eczam.veritabani.prepare('SELECT COUNT(*) n FROM faturalar').get().n;

test('bilgisayar yeniden açılınca fatura dokunmadan gönderilir, ikinci kayıt oluşmaz', async ({ page, eczam }) => {
  const once = say(eczam);
  const durum = await hazirla(page, eczam);
  await page.clock.runFor(60000);
  expect(say(eczam)).toBe(once);
  durum.kapali = false;
  await page.clock.runFor(320000);
  await expect.poll(() => say(eczam)).toBe(once + 1);
  await expect(page.locator('#ft-taslak-durum')).toBeHidden();
  await page.clock.runFor(700000);
  expect(say(eczam)).toBe(once + 1);
  expect(new Set(durum.anahtarlar).size).toBeLessThan(2);
});

// Mağaza uygulamasının cihaz deposu köprüsü: kayıtlar sayfa kapanınca da kalır, bilgisayarın kimliği eşleşir
const cihazKoprusu = (kimlik) => {
  const ad = (v) => `cihaz|${v.alan}|${v.anahtar}`;
  const postMessage = async (v) => {
    const depo = globalThis.localStorage;
    if (v.islem === 'kimlik') return kimlik;
    if (v.islem === 'oku') return depo.getItem(ad(v));
    if (v.islem === 'liste') return Object.keys(depo).filter((x) => x.startsWith(`cihaz|${v.alan}|`)).map((x) => x.split('|')[2]);
    if (v.islem === 'yaz') depo.setItem(ad(v), v.deger);
    if (v.islem === 'sil') depo.removeItem(ad(v));
    return true;
  };
  globalThis.webkit = { messageHandlers: { eczamDepo: { postMessage } } };
};

test('uygulama bilgisayar kapalıyken yeniden açılıp başka ekranda kalsa da bekleyen fatura gider', async ({ page, eczam }) => {
  const once = say(eczam);
  const { kimlik } = await (await page.request.get(eczam.base + '/api/health?telefon=' + 'ab'.repeat(16))).json();
  expect(kimlik).toBeTruthy();
  await page.addInitScript(cihazKoprusu, kimlik);
  const durum = await hazirla(page, eczam);
  // Oturum denetimi geçer, yalnız fatura isteği düşer: açılışta yapılan tek deneme boşa gider
  await page.unroute('**/api/**');
  await page.route('**/api/faturalar', (route) => (durum.kapali && route.request().method() === 'POST' ? route.abort('connectionrefused') : route.continue()));
  await page.goto('about:blank');
  const ilkDeneme = page.waitForEvent('requestfailed', { predicate: (x) => x.method() === 'POST' && x.url().endsWith('/api/faturalar'), timeout: 20000 });
  await page.goto(eczam.base + '/mobil/#/ozet');
  await ilkDeneme;
  expect(say(eczam)).toBe(once);
  durum.kapali = false;
  // Saat parça parça ilerler: tek seferde ilerletilirse isteklerin kendi süre sınırları yanıt gelmeden dolar
  await expect.poll(async () => {
    await page.clock.runFor(5000);
    return say(eczam);
  }, { timeout: 60000, intervals: [400] }).toBe(once + 1);
});
