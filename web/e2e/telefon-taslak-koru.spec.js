// Telefonda yazılanlar sessizce kaybolmaz: fatura bilgileri formu çakışınca ve form açıkken oturum bitince (iPhone 13)
const { test, expect, girisYap } = require('./yardimcilar');

const FATURA = `INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, tedarikci_ad, kdv_haric, kdv, toplam, sayfa_sayisi)
  VALUES (1, 'elle', 'okundu', 'SNT-0001', date('now', '+3 hours'), 'Sentetik Ecza Deposu', 30, 0, 30, 0)`;
const kayit = (db, id) => ({ ...db.prepare('SELECT fatura_no, kdv_haric, notlar FROM faturalar WHERE id = ?').get(id) });

async function baslikAc(page, eczam, id) {
  await page.goto(`${eczam.base}/mobil/#/fatura-tara?fatura=${id}`);
  await page.getByRole('button', { name: 'Fatura bilgilerini değiştir' }).click();
  const d = page.getByRole('dialog', { name: 'Fatura bilgileri' });
  await expect(d.locator('[name=fatura_no]')).toHaveValue('SNT-0001');
  return d;
}
const yazmalar = (page, desen) => {
  const liste = [];
  page.on('request', (r) => { if (r.method() !== 'GET' && desen.test(new URL(r.url()).pathname)) liste.push(r.method()); });
  return liste;
};
const giris = (page) => page.getByRole('dialog', { name: 'Yeniden giriş' });
async function gir(page, kullanici, sifre) {
  await giris(page).getByRole('button', { name: 'Kullanıcı adı ve şifreyle gir' }).click();
  await giris(page).getByLabel('Kullanıcı adı').fill(kullanici);
  await giris(page).getByLabel('Şifre').fill(sifre);
  await giris(page).getByRole('button', { name: 'Giriş Yap' }).click();
}

test.beforeEach(async ({ page, eczam }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
});

test('fatura bilgileri başka yerde değişti: yazılan durur, ikinci kayıtta ikisi de kalır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const id = Number(db.prepare(FATURA).run().lastInsertRowid);
  const d = await baslikAc(page, eczam, id);
  const f = await (await page.request.get(`${eczam.base}/api/faturalar/${id}`)).json();
  expect((await page.request.put(`${eczam.base}/api/faturalar/${id}`, { data: { kdv_haric: 25, revizyon: f.revizyon } })).status()).toBe(200);

  await d.locator('[name=notlar]').fill('Telefonda yazılan not');
  await d.getByRole('button', { name: 'Kaydet' }).click();
  await expect(d.getByRole('alert')).toContainText('Fatura başka yerde değişti');
  await expect(d.getByRole('alert')).toContainText('KDV hariç toplam');
  await expect(d.locator('[name=notlar]')).toHaveValue('Telefonda yazılan not');
  await expect(d.locator('[name=kdv_haric]')).toHaveValue(/^25/);
  expect(kayit(db, id).notlar).toBeNull();
  await d.getByRole('button', { name: 'Kaydet' }).click();
  await expect(d).toHaveCount(0);
  expect(kayit(db, id)).toEqual({ fatura_no: 'SNT-0001', kdv_haric: 25, notlar: 'Telefonda yazılan not' });
});

test('fatura bilgileri formu açıkken oturum bitince yeniden girilir, kayıt kendiliğinden gitmez', async ({ page, context, eczam }) => {
  const db = eczam.veritabani;
  const id = Number(db.prepare(FATURA).run().lastInsertRowid);
  const d = await baslikAc(page, eczam, id);
  const gidenler = yazmalar(page, /\/api\/faturalar/);
  await d.locator('[name=notlar]').fill('Yarım kalan not');
  await d.locator('[name=kdv_haric]').fill('27');
  await context.clearCookies();
  await d.getByRole('button', { name: 'Kaydet' }).click();
  await expect(giris(page)).toContainText('yazdıklarınız duruyor');
  expect(await page.evaluate(() => JSON.stringify([{ ...globalThis.localStorage }, { ...globalThis.sessionStorage }]))).not.toContain('Yarım kalan');
  await gir(page, 'admin', eczam.sifre);
  await expect(giris(page)).toHaveCount(0);
  await expect(d.locator('[name=notlar]')).toHaveValue('Yarım kalan not');
  await expect(d.locator('[name=kdv_haric]')).toHaveValue('27');
  await page.waitForTimeout(1500);
  expect(gidenler).toEqual(['PUT']);
  expect(kayit(db, id).notlar).toBeNull();
  await d.getByRole('button', { name: 'Kaydet' }).click();
  await expect(d).toHaveCount(0);
  expect(gidenler).toEqual(['PUT', 'PUT']);
  expect(kayit(db, id)).toMatchObject({ kdv_haric: 27, notlar: 'Yarım kalan not' });
});

test('oturum bitince başka kullanıcı girerse telefondaki taslak ve sepet silinir', async ({ page, context, eczam }) => {
  const db = eczam.veritabani;
  db.prepare(`UPDATE kullanicilar SET sifre_degistirilmeli = 0, (sifre_hash, sifre_salt) =
    (SELECT sifre_hash, sifre_salt FROM kullanicilar WHERE kullanici_adi = 'admin') WHERE kullanici_adi = 'eczaci'`).run();
  const id = Number(db.prepare(FATURA).run().lastInsertRowid);
  const d = await baslikAc(page, eczam, id);
  const gidenler = yazmalar(page, /\/api\/faturalar/);
  await d.locator('[name=notlar]').fill('Yöneticinin taslağı');
  await context.clearCookies();
  await d.getByRole('button', { name: 'Kaydet' }).click();
  await gir(page, 'eczaci', eczam.sifre);
  await expect(page).toHaveURL(/#\/ozet$/);
  await expect(page.locator('#alt-gezinme')).toBeVisible();
  await expect(giris(page)).toHaveCount(0);
  await expect(page.locator('dialog')).toHaveCount(0);
  const e = await baslikAc(page, eczam, id);
  await expect(e.locator('[name=notlar]')).toHaveValue('');
  expect(gidenler).toEqual(['PUT']);
  expect(kayit(db, id).notlar).toBeNull();
});

test('hızlı satış sepeti oturum bitince durur, satış iki kez yazılmaz', async ({ page, context, eczam }) => {
  const db = eczam.veritabani;
  const sayi = () => db.prepare('SELECT COUNT(*) AS n FROM satislar').get().n;
  const once = sayi();
  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  await page.locator('#ua-ara').fill('Parol 500');
  // Sepetin tutarı arkadan sorulur; oturum o sorudan sonra biter ki giriş penceresini satış düğmesi açsın
  const tutar = page.waitForResponse((r) => r.url().endsWith('/api/satislar/onizleme'));
  await page.locator('main button, main .satir').filter({ hasText: /Parol 500/ }).first().click();
  const sat = page.locator('#hs-tamamla');
  await expect(sat).toBeEnabled();
  expect((await tutar).status()).toBe(200);
  await context.clearCookies();
  await sat.click();
  await gir(page, 'admin', eczam.sifre);
  await expect(giris(page)).toHaveCount(0);
  await expect(page.locator('main')).toContainText('Parol 500');
  await page.waitForTimeout(1500);
  expect(sayi()).toBe(once);
  await sat.click();
  await expect.poll(sayi).toBe(once + 1);
});

test('oturum sepetin tutarı sorulurken biterse giriş istenir, sepet durur ve satış bir kez yazılır', async ({ page, context, eczam }) => {
  const db = eczam.veritabani;
  const sayi = () => db.prepare('SELECT COUNT(*) AS n FROM satislar').get().n;
  const once = sayi();
  let ilk = true;
  await page.route('**/api/satislar/onizleme', async (route) => {
    if (ilk) await context.clearCookies();
    ilk = false;
    await route.continue({ headers: { ...route.request().headers(), cookie: (await context.cookies()).map((k) => `${k.name}=${k.value}`).join('; ') } });
  });
  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  await page.locator('#ua-ara').fill('Parol 500');
  await page.locator('main button, main .satir').filter({ hasText: /Parol 500/ }).first().click();
  await expect(giris(page)).toBeVisible();
  await gir(page, 'admin', eczam.sifre);
  await expect(giris(page)).toHaveCount(0);
  await expect(page.locator('#hs-sepet')).toContainText('Parol 500');
  expect(sayi()).toBe(once);
  await page.locator('#hs-tamamla').click();
  await expect.poll(sayi).toBe(once + 1);
});
