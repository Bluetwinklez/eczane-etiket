/* global location, SAKLI_SAYFALAR */
const { join } = require('node:path');
const { mkdtempSync, mkdirSync, copyFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { test, expect, girisYap, menudenSec } = require('./yardimcilar');
const { kodUret } = require('../server/totp');
const { powershellAyarla } = require('../server/yerelKaynak');

const ornek = (yol) => join(__dirname, '..', 'tests', 'ornekler', yol);
const PAROL = /Parol 500\s*mg\s*20 Tablet/i;

test('AY3 ayar araması Türkçe süzer ve hafif kip klavyeyle uygulanır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.addInitScript(() => Object.defineProperty(navigator, 'deviceMemory', { value: 4 }));
  await page.goto(eczam.base + '/#sistem');
  const arama = page.getByRole('searchbox', { name: 'Ayarlarda ara' });
  await arama.fill('IKI ADIMLI GIRIS');
  await expect(page.locator('#iki-adim-politika')).toBeVisible();
  await expect(page.locator('#iki-adim-politika')).toHaveAttribute('data-ayar-eslesme', '');
  await expect(page.getByRole('heading', { name: 'Yazıcı ve Etiket' })).toBeHidden();
  await arama.fill('bulunmayan ayar');
  await expect(page.getByText('Aramanıza uygun ayar bulunamadı.')).toBeVisible();
  await arama.press('Escape');
  await expect(arama).toHaveValue('');
  await page.getByRole('navigation', { name: 'Ayar bölümleri' }).getByRole('link', { name: 'Görünüm' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Görünüm', exact: true })).toBeFocused();
  await expect(page.getByText('Bu cihazda daha akıcı kullanım için hafif kipi deneyin.')).toBeVisible();
  const hafif = page.getByRole('button', { name: 'Hafif kip', exact: true });
  await hafif.press('Space');
  await expect(hafif).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-hafif', '1');
  expect(await page.evaluate(() => localStorage.getItem('eczam_hafif'))).toBe('1');
  await page.reload();
  await expect(hafif).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Görünümü varsayılana döndür' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Vazgeç' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-hafif', '1');
  await page.getByRole('button', { name: 'Görünümü varsayılana döndür' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Varsayılana döndür', exact: true }).click();
  await expect(hafif).toHaveAttribute('aria-pressed', 'false');
  expect(await page.locator('html').getAttribute('data-hafif')).toBeNull();
});

test('ayar bölümlerinin tamamında klavyeyle açılan kullanım rehberi vardır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#sistem');
  const bolumler = page.getByRole('navigation', { name: 'Ayar bölümleri' }).getByRole('link');
  await expect(bolumler).toHaveCount(9);
  for (const link of await bolumler.all()) {
    await link.press('Enter');
    const section = page.locator(await link.getAttribute('href'));
    await expect(section.getByRole('heading', { level: 2 })).toBeFocused();
    const rehber = section.locator('details.ayar-rehber');
    await expect(rehber).not.toHaveAttribute('open', '');
    await rehber.locator('summary').press('Enter');
    await expect(rehber.locator('ol')).toBeVisible();
    expect(await rehber.locator('li').count()).toBeGreaterThanOrEqual(3);
    await rehber.locator('summary').press('Space');
    await expect(rehber.locator('ol')).toBeHidden();
  }
  await page.getByRole('searchbox', { name: 'Ayarlarda ara' }).fill('Hafif kip');
  await expect(page.locator('#hafif-kart')).toBeVisible();
  await expect(page.locator('#ayar-grup-gorunum .ayar-rehber')).toBeHidden();
});

test('AY3 JSON içe aktarma önce ve sonra değerlerini gösterir, onaydan sonra uygular', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sistem');
  await page.locator('#ayar-dosyasi').setInputFiles({
    name: 'eczam-ayarlar.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ bicim: 1, ayarlar: { isletme_ayarlari: { kasiyer_indirim_limiti: 28, kor_kapanis: true } } }))
  });
  const onizleme = page.getByRole('dialog', { name: 'Ayarları içe aktarma önizlemesi' });
  await expect(onizleme.getByRole('columnheader', { name: 'Önce' })).toBeVisible();
  await expect(onizleme.getByRole('columnheader', { name: 'Sonra' })).toBeVisible();
  const ayarlar = async () => (await page.request.get(eczam.base + '/api/ayarlar')).json();
  expect((await ayarlar()).kasiyer_indirim_limiti).toBe(10);
  await onizleme.getByRole('button', { name: 'Ayarları uygula' }).click();
  await expect(onizleme).toBeHidden();
  expect(await ayarlar()).toEqual({ kasiyer_indirim_limiti: 28, kor_kapanis: true });
});

test('iki adımlı girişte doğrulama kodu istenir ve kabul edilir', async ({ page, playwright, eczam }) => {
  const api = await playwright.request.newContext();
  try {
    await girisYap(api, eczam);
    const kurulum = await api.post(eczam.base + '/api/auth/iki-adim/baslat');
    expect(kurulum.ok()).toBeTruthy();
    const { sir } = await kurulum.json();
    const etkinlestir = await api.post(eczam.base + '/api/auth/iki-adim/etkinlestir', { data: { kod: kodUret(sir) } });
    expect(etkinlestir.ok()).toBeTruthy();
    await page.goto(eczam.base + '/login.html');
    await page.locator('#kullanici_adi').fill('admin');
    await page.locator('#sifre').fill(eczam.sifre);
    await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
    const kod = page.getByRole('textbox', { name: 'Doğrulama kodu' });
    await expect(kod).toBeVisible();
    await kod.fill(kodUret(sir));
    await page.locator('#login-form button[type=submit]').click();
    await expect(page.locator('#page-title')).toHaveText('Günün Özeti');
  } finally {
    await api.dispose();
  }
});

test('F9 ile hızlı satış açılır ve klavyeyle sepete ürün eklenir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base);
  await expect(page.locator('#page-title')).toHaveText('Günün Özeti');
  await page.keyboard.press('F9');
  const arama = page.locator('#hs-ara');
  await expect(arama).toBeFocused();
  await arama.fill('Parol 500');
  await expect(page.locator('#hs-sonuc button').filter({ hasText: PAROL })).toBeVisible();
  await arama.press('Enter');
  await expect(page.locator('#hs-sepet')).toContainText(PAROL);
  await expect(page.locator('#hs-tamamla')).toBeEnabled();
});

test('kasada satış tamamlanınca fiş gösterilir ve stok düşer', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const stok = () => eczam.veritabani.prepare(`SELECT s.stok FROM ilac_stok s JOIN ilaclar i ON i.id=s.ilac_id
    WHERE i.ad = 'Parol 500mg 20 Tablet' AND s.sube_id = 1`).get().stok;
  const onceki = stok();
  await page.goto(eczam.base + '/#satis');
  await page.locator('#pos-arama').fill('Parol 500');
  await page.locator('#arama-tbody tr[data-id]').filter({ hasText: PAROL }).click();
  await expect(page.locator('#sepet-liste')).toContainText(PAROL);
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toContainText(PAROL);
  expect(stok()).toBe(onceki - 1);
});

test('UBL faturası stoğa alınır ve mal kabule bağlanır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('#fa-xml').setInputFiles(ornek('e-fatura-ornek.xml'));
  await expect(page.locator('#fa-form input[name=fatura_no]')).toHaveValue('DEP2026000012345');
  await expect(page.locator('#fa-kontrol')).toContainText('Onaydan önce kontrol listesi');
  for (const kutu of await page.locator('#fa-kontrol [data-kontrol]:not(:disabled)').all()) {
    if (!(await kutu.isChecked())) await kutu.check();
  }
  await page.locator('#fa-onayla').click();
  await expect.poll(() => eczam.veritabani.prepare("SELECT durum FROM faturalar WHERE fatura_no = 'DEP2026000012345'").get()?.durum).toBe('onaylandi');
  await page.locator('#fa-stok').click();
  await expect(page).toHaveURL(/#mal-kabul$/);
  await page.locator('#ef-aktar').click();
  await expect(page.locator('#mk-fatura')).toHaveValue('DEP2026000012345');
  await page.locator('#mk-kaydet').click();
  await expect.poll(() => eczam.veritabani.prepare('SELECT mk.id FROM mal_kabulleri mk JOIN faturalar f ON f.id = mk.fatura_id').get()?.id).toBeGreaterThan(0);
});

test('eski Excel dosyası önizlenir ve kataloğa aktarılır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#veri-tasima');
  await page.locator('#vt-dosya').setInputFiles(ornek('tasima/stok.xls'));
  await expect(page.locator('[data-tablo]').first()).toContainText('ŞURUP ÇOCUK İĞDE');
  await expect(page.locator('[data-onizleme]').first()).toContainText(/2 yeni, 1 güncellenecek/);
  await expect(page.locator('#vt-duzenle')).not.toBeChecked();
  const urun = eczam.veritabani.prepare('SELECT id FROM ilaclar WHERE ad = ?');
  const kuru = page.getByRole('dialog', { name: 'Kuru çalıştırma raporu (değişiklik yapılmadı)' });
  await page.locator('#vt-kuru').click();
  await expect(kuru).toBeVisible();
  expect(urun.get('ŞURUP ÇOCUK İĞDE')).toBeUndefined();
  await kuru.getByRole('button', { name: 'Kapat' }).click();
  await page.locator('#vt-aktar').click();
  await page.getByRole('dialog', { name: 'Veri aktarımını başlat' }).getByRole('button', { name: 'Aktarımı başlat' }).click();
  await expect(page.getByRole('heading', { name: /Aktarım tamamlandı/ })).toBeVisible({ timeout: 20000 });
  expect(urun.get('ŞURUP ÇOCUK İĞDE')).toBeDefined();
  const devir = eczam.veritabani.prepare("SELECT id, musteri_id, tutar FROM cari_hareketler WHERE aciklama = 'Veri taşıma: devir bakiyesi'");
  const once = devir.all();
  expect(once).toHaveLength(1);
  await page.getByRole('dialog', { name: /Aktarım tamamlandı/ }).getByRole('button', { name: 'Tamam' }).click();
  await page.getByRole('button', { name: 'Geri al', exact: true }).click();
  await page.getByRole('dialog', { name: 'Aktarımı geri al' }).getByRole('button', { name: 'Evet, geri al' }).click();
  const geriSonucu = page.getByRole('dialog', { name: 'Aktarım kısmen geri alındı', exact: true });
  await expect(geriSonucu.getByText('Mali kayıt korunuyor (devir bakiyesi)')).toBeVisible();
  expect(urun.get('ŞURUP ÇOCUK İĞDE')).toBeUndefined();
  expect(devir.all()).toEqual(once);
});

test('aynı dosyanın 409 onayı yalnızca Veri Taşıma sayfasında görünür', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#veri-tasima');
  const dosya = page.locator('#vt-dosya');
  const aktar = async () => {
    await dosya.setInputFiles(ornek('tasima/stok.xls'));
    await page.locator('#vt-aktar').click();
    await page.getByRole('dialog', { name: 'Veri aktarımını başlat' }).getByRole('button', { name: 'Aktarımı başlat' }).click();
  };
  const sonuc = page.getByRole('dialog', { name: 'Aktarım tamamlandı', exact: true });
  const gecmis = page.locator('#vt-gecmis tbody tr');
  await aktar();
  await sonuc.getByRole('button', { name: 'Tamam' }).click();
  await expect(gecmis).toHaveCount(1);

  const devam = Promise.withResolvers();
  const cakisma = Promise.withResolvers();
  await page.route('**/api/veri-tasima/aktarim', async (route) => {
    const yanit = await route.fetch();
    if (!route.request().postDataJSON().yine_de_aktar) {
      cakisma.resolve(yanit.status());
      await devam.promise;
    }
    await route.fulfill({ response: yanit });
  });

  try {
    await aktar();
    expect(await cakisma.promise).toBe(409);
    await page.evaluate(() => { location.hash = '#destek'; });
    await expect(page.locator('#page-title')).toHaveText('Destek / Hata Bildir');
  } finally {
    devam.resolve();
  }
  const onay = page.getByRole('dialog', { name: 'Aynı dosya daha önce aktarılmış' });
  // Pencerenin 409 yanıtından sonra gizli köke eklendiğini bekle.
  await expect.poll(() => page.evaluate(() => {
    const sayfa = SAKLI_SAYFALAR.get('veri-tasima');
    return Boolean(sayfa?.pencereler.some((m) => m.textContent.includes('Yine de aktar')));
  })).toBe(true);
  await expect(onay).toHaveCount(0);
  await expect(page.locator('#vt-gecmis')).toHaveCount(0);
  await expect(page.locator('#page-title')).toHaveText('Destek / Hata Bildir');

  await page.evaluate(() => { location.hash = '#veri-tasima'; });
  await expect(gecmis).toHaveCount(1);
  await onay.getByRole('button', { name: 'Yine de aktar' }).click();
  await expect(sonuc).toBeVisible();
  await expect(gecmis).toHaveCount(2);
});

test('ilaç kartında ürün bilgisi sekmesi hazırlanmış rehberi açar', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#ilac-karti');
  await page.locator('#kart-ara').fill('Parol 500');
  await page.locator('[data-kart]').filter({ hasText: PAROL }).click();
  await page.locator('[data-sekme=rehber]').click();
  await expect(page.locator('#kart-rehber')).toContainText(/parasetamol/i);
});

test('yönetici menüsündeki bütün sayfalar konsol hatası vermeden açılır', async ({ page, eczam }) => {
  test.setTimeout(90000);
  const hatalar = [];
  page.on('pageerror', (err) => hatalar.push(err.message));
  page.on('console', (m) => {
    if (m.type() === 'error') hatalar.push(m.text());
  });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base);
  await expect(page.locator('#nav a[data-key]').first()).toBeVisible();
  const anahtarlar = await page.locator('#nav a[data-key]').evaluateAll((links) => links.map((a) => a.dataset.key));
  expect(anahtarlar.length).toBeGreaterThan(40);
  for (const anahtar of anahtarlar) {
    await test.step(anahtar, async () => {
      await menudenSec(page, anahtar);
      await expect(page.locator(`#nav a[data-key="${anahtar}"]`)).toHaveClass(/active/);
      await expect(page.locator('#content > *').first()).toBeAttached();
      await page.waitForLoadState('networkidle');
      await expect(page.locator('#content > .empty-state').filter({ hasText: /^Hata:/ })).toHaveCount(0);
      expect(hatalar.splice(0), anahtar).toEqual([]);
    });
  }
});

test('Veri Taşıma: "Bilgisayarı tara" eczane programı klasörünü bulur, okur, eşleştirir ve aktarır', async ({ page, eczam }) => {
  // Sahte bir eczane programı kurulumu: program klasöründe eski programdan kalan stok/hasta listesi
  const kok = mkdtempSync(join(tmpdir(), 'eczam-tarama-'));
  mkdirSync(join(kok, 'Eczane Otomasyonu', 'Veri'), { recursive: true });
  copyFileSync(ornek('tasima/stok.xls'), join(kok, 'Eczane Otomasyonu', 'Veri', 'stok.xls'));
  const oncekiKok = process.env.ECZAM_TARAMA_KOKLERI;
  process.env.ECZAM_TARAMA_KOKLERI = kok;
  // Klasor ve dosya gercek. Kayit defteri ve SQL kurulumlari fiksturun parcasi degil.
  powershellAyarla(async (islem) => {
    expect(islem).toBe('programlar');
    return { programlar: [], sql: [] };
  });
  try {
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/#veri-tasima');
    await page.route('**/api/veri-tasima/yerel/tara', async (route) => {
      const yanit = await route.fetch();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.fulfill({ response: yanit });
    });
    await page.getByRole('button', { name: 'Bilgisayarı tara' }).click();
    await page.evaluate(() => { location.hash = '#destek'; });
    await expect(page.locator('#page-title')).toHaveText('Destek / Hata Bildir');
    await expect(page.locator('#toast-wrap')).toContainText('Veri Taşıma (başka programdan aktar): işlem tamamlandı');
    await page.evaluate(() => { location.hash = '#veri-tasima'; });
    await expect(page.locator('#vt-yerel')).toContainText('Eczane Otomasyonu');
    await expect(page.locator('#vt-yerel')).toContainText('stok.xls');
    await page.locator('#vt-yerel-oku').click();
    await expect(page.locator('#vt-govde')).toContainText('Otomatik seçilen dosya tabloları');
    await page.locator('#vt-aktar').click();
    await page.getByRole('dialog', { name: 'Veri aktarımını başlat' }).getByRole('button', { name: 'Aktarımı başlat' }).click();
    await expect(page.locator('.modal').last()).toContainText('Aktarım tamamlandı', { timeout: 20000 });
    expect(eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE ad = 'ŞURUP ÇOCUK İĞDE'").get().n).toBe(1);
  } finally {
    powershellAyarla(null);
    if (oncekiKok === undefined) delete process.env.ECZAM_TARAMA_KOKLERI;
    else process.env.ECZAM_TARAMA_KOKLERI = oncekiKok;
    rmSync(kok, { recursive: true, force: true });
  }
});

test('Destek ekranında Uygulama Güncellemeleri ağ isteği olmadan görünür ve destek raporu korunur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const devam = Promise.withResolvers();
  await page.route('**/api/sistem/surum', async (route) => {
    await devam.promise;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ surum: '1.14.45', kisa: 'abc1234', node: 'v22.0.0', platform: 'win32' })
    });
  });

  try {
    await page.goto(eczam.base + '/#destek');
    await expect(page.locator('#page-title')).toHaveText('Destek / Hata Bildir');
    await expect(page.locator('#ds-surum')).toContainText('Sürüm bilgisi yükleniyor…');

    const kart = page.getByRole('region', { name: 'Uygulama Güncellemeleri' });
    await expect(kart).toBeVisible();
    await expect(kart.getByRole('heading', { name: 'Uygulama Güncellemeleri', exact: true })).toBeVisible();

    const enUst = kart.locator('#ds-son-teslim');
    await expect(enUst).toContainText('v1.14.45');
    await expect(enUst).toContainText('2026-12-13');
    await expect(enUst).toContainText('OCR’da alt satıra düşen parti ve SKT');
    await expect(enUst).toContainText('Fatura kaleminin hemen altında ayrı satıra düşen etiketli parti ve son kullanma tarihi bilgisi kaleme bağlanıyor.');

    const onceki = kart.locator('#ds-onceki-teslimler');
    await expect(kart.getByRole('heading', { name: 'Önceki teslimler' })).toBeVisible();
    await expect(onceki.locator('li', { has: page.locator('[data-commit="16e29e2"]') })).toContainText('OCR’da ay/yıl biçimli son kullanma tarihi');
    await expect(onceki.locator('li', { has: page.locator('[data-commit="923ef75"]') })).toContainText('Mobil fatura düzenleme ve onay sırası');
    await expect(onceki.locator('li', { has: page.locator('[data-commit="336d136"]') })).toContainText('Mobilde fatura onayı');
    await expect(onceki.locator('li', { has: page.locator('[data-commit="3efaebd"]') })).toContainText('Mobilde fatura kalemi düzenleme');
    await expect(onceki.locator('li', { has: page.locator('[data-commit="5bef0f9"]') })).toContainText('Uygulama Güncellemeleri kartı');

    const teslim347 = onceki.locator('li', { has: page.locator('[data-commit="8281d46"]') });
    await expect(teslim347).toContainText('#347–#348');
    await expect(teslim347).toContainText('8281d46');
    await expect(teslim347).toContainText('Enter ile kalem gezintisi');
    await expect(teslim347).toContainText('satır bölme/birleştirme');

    const teslim340 = onceki.locator('li', { has: page.locator('[data-commit="823dd91"]') });
    await expect(teslim340).toContainText('#340–#346');
    await expect(teslim340).toContainText('823dd91');
    await expect(teslim340).toContainText('Mobil taslak önizleme');
    await expect(teslim340).toContainText('çift yükleme/kayıt koruması');
    await expect(teslim340).toContainText('OCR kısa tarihler');
    await expect(teslim340).toContainText('masaüstü taslak/baskı');
  } finally {
    devam.resolve();
  }

  await expect(page.locator('#ds-surum')).toContainText('Program');
  await expect(page.locator('#ds-surum')).toContainText('1.14.45');
  await expect(page.locator('#ds-surum')).toContainText('abc1234');
  await expect(page.locator('#ds-calisan-commit')).toHaveText(/abc1234/);

  await page.locator('#ds-anlat').fill('Sentetik deneme: destek raporu kontrolü');
  await expect(page.locator('#ds-rapor')).toHaveValue(/=== ECZAM HATA RAPORU ===/);
  await expect(page.locator('#ds-rapor')).toHaveValue(/Sürüm: 1\.14\.45 \(abc1234\)/);
  await expect(page.locator('#ds-rapor')).toHaveValue(/Sentetik deneme: destek raporu kontrolü/);
  await expect(page.locator('#ds-kopyala')).toBeEnabled();

  await page.evaluate(() => globalThis.Views.destek.render(globalThis.document.getElementById('content'), { user: { rol: 'kasiyer' } }));
  await expect(page.getByRole('region', { name: 'Uygulama Güncellemeleri' })).toBeVisible();
  await expect(page.locator('#ds-onceki-teslimler')).toContainText('8281d46');
  await expect(page.locator('#ds-onceki-teslimler')).toContainText('823dd91');
  await expect(page.locator('#ds-rapor')).toHaveValue(/Kullanıcı rolü: kasiyer/);
  await expect(page.locator('#ds-rapor')).toHaveValue(/yalnızca eczacı\/yönetici görür/);
});
