// Yazılanlar sessizce kaybolmaz: aynı fatura iki pencerede açıkken ve form açıkken oturum bitince (bilgisayar ekranı, geniş ve telefon eni)
const { request: istekler } = require('@playwright/test');
const { test, expect, girisYap, bolumunuAc } = require('./yardimcilar');

const ENLER = [[1366, 860], [390, 844]];

function faturaEkle(db) {
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, tedarikci_ad, kdv_haric, kdv, toplam, sayfa_sayisi)
    VALUES (1, 'elle', 'okundu', 'SNT-0001', '2026-12-05', 'Sentetik Ecza Deposu', 30, 0, 30, 0)`).run().lastInsertRowid);
  const kalem = db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, ?, ?, 1, ?, ?, 0, 0)`);
  kalem.run(id, 1, 'Deneme ürün A', 10, 10);
  kalem.run(id, 2, 'Deneme ürün B', 20, 20);
  return id;
}
const fatura = (db, id) => ({ ...db.prepare('SELECT fatura_no, notlar FROM faturalar WHERE id = ?').get(id) });
const adlar = (db, id) => db.prepare('SELECT urun_adi FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(id).map((k) => k.urun_adi);

async function faturaAc(context, eczam, id, en) {
  const p = await context.newPage();
  await p.setViewportSize({ width: en[0], height: en[1] });
  await p.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(p.locator('#fa-form [name=fatura_no]')).toHaveValue('SNT-0001');
  return p;
}
const yaz = async (p, ad, metin) => (await bolumunuAc(p.locator(`#fa-form [name="${ad}"]`))).fill(metin);
const satirAdi = (p, i) => p.locator('#fa-kalemler tbody tr').nth(i).locator('[data-a=urun_adi]');
const kaydet = (p) => p.locator('#fa-form').getByRole('button', { name: 'Kaydet', exact: true }).click();
const cakisma = (p) => p.getByRole('dialog', { name: 'Fatura başka yerde değişti' });

// Başka cihazdan "bütün oturumları kapat"
async function oturumlariKapat(eczam) {
  const diger = await istekler.newContext();
  await girisYap(diger, eczam);
  expect((await diger.delete(eczam.base + '/api/auth/oturumlar')).status()).toBe(204);
  await diger.dispose();
}
function eczaciHazirla(db) {
  db.prepare(`UPDATE kullanicilar SET sifre_degistirilmeli = 0, (sifre_hash, sifre_salt) =
    (SELECT sifre_hash, sifre_salt FROM kullanicilar WHERE kullanici_adi = 'admin') WHERE kullanici_adi = 'eczaci'`).run();
}
const yazmalar = (p, desen) => {
  const liste = [];
  p.on('request', (r) => { if (r.method() !== 'GET' && desen.test(new URL(r.url()).pathname)) liste.push(r.method()); });
  return liste;
};
const giris = (p) => p.getByRole('alertdialog', { name: 'Oturum kapandı' });
async function yenidenGir(p, sifre) {
  await giris(p).getByLabel('Şifre').fill(sifre);
  await giris(p).getByRole('button', { name: 'Giriş yap ve devam et' }).click();
}
// Yazılan metin tarayıcının diskine yazılmadı
const disktekiler = (p) => p.evaluate(async () => {
  const g = globalThis;
  const depolar = await g.indexedDB.databases();
  return JSON.stringify([{ ...g.localStorage }, { ...g.sessionStorage }, depolar.map((d) => d.name)]);
});

for (const en of ENLER) {
  test(`${en[0]} px: başlık başka pencerede, satır burada değişti; ikisi de kalır`, async ({ context, eczam }) => {
    const db = eczam.veritabani;
    const id = faturaEkle(db);
    await girisYap(context.request, eczam);
    const a = await faturaAc(context, eczam, id, en);
    const b = await faturaAc(context, eczam, id, en);
    await yaz(a, 'notlar', 'Birinci pencere notu');
    await kaydet(a);
    await expect(a.getByText('Fatura kaydedildi')).toBeVisible();

    await yaz(b, 'fatura_no', 'SNT-0002');
    await satirAdi(b, 0).fill('Deneme ürün A düzeltildi');
    await kaydet(b);
    await expect(cakisma(b)).toContainText('Not: (boş) → Birinci pencere notu');
    await expect(cakisma(b).locator('[data-cakisma]')).toHaveCount(0);
    expect(fatura(db, id)).toEqual({ fatura_no: 'SNT-0001', notlar: 'Birinci pencere notu' });
    await cakisma(b).getByRole('button', { name: 'Tamam' }).click();
    await expect(b.locator('#fa-form [name=fatura_no]')).toHaveValue('SNT-0002');
    await expect(b.locator('#fa-form [name=notlar]')).toHaveValue('Birinci pencere notu');
    await expect(satirAdi(b, 0)).toHaveValue('Deneme ürün A düzeltildi');
    await kaydet(b);
    await expect(b.getByText('Fatura kaydedildi')).toBeVisible();
    expect(fatura(db, id)).toEqual({ fatura_no: 'SNT-0002', notlar: 'Birinci pencere notu' });
    expect(adlar(db, id)).toEqual(['Deneme ürün A düzeltildi', 'Deneme ürün B']);
  });

  test(`${en[0]} px: satırlar iki pencerede de değişti; ikisi gösterilir, seçilmeden kaydedilmez`, async ({ context, eczam }) => {
    const db = eczam.veritabani;
    const id = faturaEkle(db);
    await girisYap(context.request, eczam);
    const a = await faturaAc(context, eczam, id, en);
    const b = await faturaAc(context, eczam, id, en);
    const c = await faturaAc(context, eczam, id, en);
    await satirAdi(a, 1).fill('Birinci pencere ürünü');
    await yaz(a, 'notlar', 'Birinci not');
    await kaydet(a);
    await expect(a.getByText('Fatura kaydedildi')).toBeVisible();
    const ilk = ['Deneme ürün A', 'Birinci pencere ürünü'];

    await satirAdi(b, 0).fill('İkinci pencere ürünü');
    await yaz(b, 'notlar', 'İkinci not');
    await kaydet(b);
    await expect(cakisma(b)).toContainText('sizin yazdığınız korundu: İkinci not');
    await expect(cakisma(b).locator('[data-cakisma=benim]')).toContainText('İkinci pencere ürünü');
    await expect(cakisma(b).locator('[data-cakisma=guncel]')).toContainText('Birinci pencere ürünü');
    expect(await b.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(0);
    // Seçmeden kapatılırsa kayıt gitmez, yeniden sorulur
    await b.keyboard.press('Escape');
    await expect(cakisma(b)).toHaveCount(0);
    const gidenler = yazmalar(b, /\/api\/faturalar/);
    await kaydet(b);
    await expect(cakisma(b)).toBeVisible();
    expect(gidenler).toEqual([]);
    expect(adlar(db, id)).toEqual(ilk);
    await cakisma(b).getByRole('button', { name: 'Benim satırlarım kalsın' }).click();
    await kaydet(b);
    await expect(b.getByText('Fatura kaydedildi')).toBeVisible();
    expect(gidenler).toEqual(['PUT']);
    expect(adlar(db, id)).toEqual(['İkinci pencere ürünü', 'Deneme ürün B']);
    expect(fatura(db, id).notlar).toBe('İkinci not');

    // Diğer satırlar seçilirse yazılan satırlara "Geri al" ile dönülür
    await satirAdi(c, 0).fill('Üçüncü pencere ürünü');
    await kaydet(c);
    await cakisma(c).getByRole('button', { name: 'Diğer satırları al' }).click();
    await expect(satirAdi(c, 0)).toHaveValue('İkinci pencere ürünü');
    await bolumunuAc(c.locator('#fa-tablo-geri'));
    await c.locator('#fa-tablo-geri').click();
    await expect(satirAdi(c, 0)).toHaveValue('Üçüncü pencere ürünü');
  });

  test(`${en[0]} px: fatura formu açıkken oturum bitince yeniden girilir, yazılan durur, kayıt kendiliğinden gitmez`, async ({ context, eczam }) => {
    const db = eczam.veritabani;
    const id = faturaEkle(db);
    await girisYap(context.request, eczam);
    const p = await faturaAc(context, eczam, id, en);
    const gidenler = yazmalar(p, /\/api\/faturalar/);
    await yaz(p, 'notlar', 'Yarım kalan not');
    await satirAdi(p, 0).fill('Yarım kalan ürün');
    await oturumlariKapat(eczam);
    await kaydet(p);
    await expect(giris(p)).toContainText('kaydedilmemiş');
    await yenidenGir(p, 'yanlis-sifre-1');
    await expect(giris(p).getByRole('alert')).toContainText('hatalı');
    expect(await disktekiler(p)).not.toContain('Yarım kalan');
    await yenidenGir(p, eczam.sifre);
    await expect(giris(p)).toHaveCount(0);
    await expect(p.locator('#fa-form [name=notlar]')).toHaveValue('Yarım kalan not');
    await expect(satirAdi(p, 0)).toHaveValue('Yarım kalan ürün');
    await p.waitForTimeout(1500);
    expect(gidenler).toEqual(['PUT']); // yalnızca oturumsuz reddedilen
    expect(fatura(db, id).notlar).toBeNull();
    await kaydet(p);
    await expect(p.getByText('Fatura kaydedildi')).toBeVisible();
    expect(gidenler).toEqual(['PUT', 'PUT']);
    expect(fatura(db, id).notlar).toBe('Yarım kalan not');
    expect(adlar(db, id)[0]).toBe('Yarım kalan ürün');
  });
}

test('oturumu başka kullanıcı açınca taslak silinir', async ({ context, eczam }) => {
  const db = eczam.veritabani;
  eczaciHazirla(db);
  const id = faturaEkle(db);
  await girisYap(context.request, eczam);
  const p = await faturaAc(context, eczam, id, ENLER[0]);
  const gidenler = yazmalar(p, /\/api\/faturalar/);
  const eczaciGirer = async () => expect((await context.request.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: 'eczaci', sifre: eczam.sifre } })).status()).toBe(200);
  // 1) Başka sekmede başka kullanıcı girdi
  await yaz(p, 'notlar', 'Yöneticinin taslağı');
  await oturumlariKapat(eczam);
  await kaydet(p);
  await expect(giris(p)).toBeVisible();
  await eczaciGirer();
  await p.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')));
  await expect(p.locator('#user-rol')).toHaveText('Eczacı');
  await expect(giris(p)).toHaveCount(0);
  await expect(p.locator('#content')).not.toBeEmpty();
  expect(await p.evaluate(() => [...globalThis.document.querySelectorAll('input, textarea')].some((a) => a.value.includes('taslağı')))).toBe(false);
  // 2) Giriş sayfasına gidip başka kullanıcıyla girildi; geri tuşu da taslağı getirmez
  await girisYap(context.request, eczam);
  await p.goto('about:blank');
  await p.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await yaz(p, 'notlar', 'Yöneticinin taslağı');
  await oturumlariKapat(eczam);
  await kaydet(p);
  await giris(p).getByRole('button', { name: 'Giriş sayfasına git' }).click();
  await expect(p).toHaveURL(/login\.html/);
  await p.locator('#kullanici_adi').fill('eczaci');
  await p.locator('#sifre').fill(eczam.sifre);
  await p.locator('#login-form button[type=submit]').click();
  await expect(p.locator('#user-rol')).toHaveText('Eczacı');
  await p.goto('about:blank');
  await p.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(p.locator('#fa-form [name=notlar]')).toHaveValue('');
  expect(gidenler).toEqual(['PUT', 'PUT']);
  expect(fatura(db, id).notlar).toBeNull();
});

test('ekran kilitliyken oturum bitti: tek giriş kilidi de açar, form durur', async ({ context, eczam }) => {
  const id = faturaEkle(eczam.veritabani);
  await girisYap(context.request, eczam);
  const p = await faturaAc(context, eczam, id, ENLER[0]);
  await yaz(p, 'notlar', 'Kilit öncesi not');
  const kilitlendi = p.waitForResponse((r) => r.url().endsWith('/api/auth/kilitle'));
  await p.keyboard.press('Control+Shift+L');
  await kilitlendi;
  await context.clearCookies();
  await p.locator('#kilit-form [name=sifre]').fill(eczam.sifre);
  await p.getByRole('button', { name: 'Kilidi Aç' }).click();
  await yenidenGir(p, eczam.sifre);
  await expect(giris(p)).toHaveCount(0);
  await expect(p.locator('#ekran-kilidi')).toHaveCount(0);
  await expect(p.locator('#fa-form [name=notlar]')).toHaveValue('Kilit öncesi not');
});

test('yeni müşteri, yeni gider ve yeni elle fatura formu da oturum bitince durur', async ({ context, eczam }) => {
  await girisYap(context.request, eczam);
  const FORMLAR = [
    ['musteriler', '#yeni-musteri-btn', '#musteri-form', 'ad_soyad', '/api/musteriler'],
    ['giderler', '#yeni-gider-btn', '.modal form', 'aciklama', '/api/giderler'],
    ['faturalar', '#fa-elle', '#fa-form', 'tedarikci_ad', '/api/faturalar']
  ];
  for (const [rota, ac, formYeri, alan, uc] of FORMLAR) {
    await test.step(rota, async () => {
      const p = await context.newPage();
      await p.goto(`${eczam.base}/#${rota}`);
      await (await bolumunuAc(p.locator(ac))).evaluate((d) => d.click());
      const form = p.locator(formYeri);
      await form.locator(`[name=${alan}]`).fill('Yarım kalan kayıt');
      const gidenler = yazmalar(p, new RegExp(uc));
      await context.clearCookies();
      // Arka plandaki bir istek de oturumun bittiğini fark ettirir
      await p.evaluate(() => globalThis.eval("Api.get('/api/bildirim-merkezi').catch(() => {})"));
      await yenidenGir(p, eczam.sifre);
      await expect(giris(p)).toHaveCount(0);
      await expect(form.locator(`[name=${alan}]`)).toHaveValue('Yarım kalan kayıt');
      expect(gidenler).toEqual([]);
      await p.close({ runBeforeUnload: false });
    });
  }
});
