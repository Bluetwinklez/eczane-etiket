const { test, expect, girisYap } = require('./yardimcilar');

// Android kabuğunun cihaz kanalını taklit eder; gerçek telefon ya da Firebase kullanılmaz.
function sahteKabuk() {
  const depo = new Map();
  let izin = 'prompt';
  globalThis.kanalIslemleri = [];
  const kanal = new globalThis.MessageChannel();
  kanal.port1.onmessage = ({ data }) => {
    const { no, islem, alan, anahtar, deger } = JSON.parse(data);
    let sonuc = null;
    if (islem === 'liste') sonuc = [];
    if (islem === 'oku') sonuc = depo.get(alan + anahtar) ?? null;
    if (islem === 'yaz') sonuc = Boolean(depo.set(alan + anahtar, deger));
    if (islem === 'sil') sonuc = true;
    if (islem === 'durum') sonuc = false;
    if (islem.startsWith('bildirim-')) {
      globalThis.kanalIslemleri.push(islem);
      if (islem === 'bildirim-durum') sonuc = { kullanilabilir: !globalThis.sessionStorage.getItem('firebaseYok'), izin };
      if (islem === 'bildirim-izin') sonuc = izin = 'granted';
      if (islem === 'bildirim-kaydet') sonuc = 'f:APA91b_' + 'x'.repeat(120);
      if (islem === 'bildirim-kapat') sonuc = true;
    }
    kanal.port1.postMessage(JSON.stringify({ no, sonuc }));
  };
  globalThis.addEventListener('DOMContentLoaded', () => globalThis.postMessage('eczam-depo', globalThis.location.origin, [kanal.port2]));
}

test.use({
  viewport: { width: 390, height: 844 },
  userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile EczamApp/1.0 EczamDepo/1',
  serviceWorkers: 'block'
});

test('Android: izin yalnız açma düğmesiyle istenir, kayıt ve kapatma çalışır; kurulum yoksa açıklanır', async ({ page, eczam }) => {
  let aktif = true;
  const gonderilen = [];
  await page.route(/\/api\/bildirim-cihazlari(\?|\/|$)/, (rota) => {
    const istek = rota.request();
    if (istek.method() === 'GET') return rota.fulfill({ json: { aktif, tercihler: { kritik_stok: true } } });
    gonderilen.push([new URL(istek.url()).pathname, istek.postDataJSON()]);
    return rota.fulfill({ status: 204 });
  });
  await page.addInitScript(sahteKabuk);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/profil');
  const kart = page.locator('#p-push');
  await kart.locator('summary').click(); // ayar kapalı başlık altında
  await expect(kart.getByRole('button', { name: 'Bu telefonda bildirimleri aç' })).toBeVisible();
  expect(await page.evaluate(() => globalThis.kanalIslemleri)).not.toContain('bildirim-izin');
  const kayit = page.waitForResponse((r) => r.url().endsWith('/api/bildirim-cihazlari') && r.request().method() === 'POST');
  await kart.getByRole('button', { name: 'Bu telefonda bildirimleri aç' }).press('Enter');
  await kayit;
  expect(gonderilen.at(-1)[1].platform).toBe('android');
  const kapat = page.waitForResponse((r) => r.url().endsWith('/api/bildirim-cihazlari/kapat'));
  await kart.getByRole('button', { name: 'Bu telefonda bildirimleri kapat' }).click();
  await kapat;
  expect(gonderilen.at(-1)[1].platform).toBe('android');
  await expect(kart.getByRole('button', { name: 'Bu telefonda bildirimleri aç' })).toBeVisible();

  aktif = false;
  await page.reload();
  await expect(kart).toContainText('Bu bilgisayarda Android telefon bildirimi henüz kurulmamış.');
  await page.evaluate(() => globalThis.sessionStorage.setItem('firebaseYok', '1'));
  await page.reload();
  await expect(kart).toContainText('Bu uygulama sürümünde telefon bildirimi yok.');
  await expect(kart.getByRole('button')).toHaveCount(0);
});
