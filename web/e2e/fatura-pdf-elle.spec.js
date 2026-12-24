/* global document getComputedStyle DataTransfer DragEvent -- page.evaluate icindeki kod tarayicida calisir */
// Alis faturasi: PDF fatura tarayicida sayfa resimlerine cevrilip yuklenir (yukleme ilerlemesi gorunur),
// kucuk resim ve goruntuleyici PDF sayfalarini gosterir; "Elle fatura gir" ile bos fatura acilip satir girilir.
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const PDFDocument = require('pdfkit');
const { test, expect, girisYap } = require('./yardimcilar');

const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';

// Iki sayfali gercek bir PDF (sunucuda pdfkit ile)
function ornekPdf(sayfa = 2) {
  return new Promise((coz) => {
    const d = new PDFDocument({ size: 'A4' });
    const parca = [];
    d.on('data', (p) => parca.push(p));
    d.on('end', () => coz(Buffer.concat(parca)));
    for (let n = 1; n <= sayfa; n++) {
      if (n > 1) d.addPage();
      d.fontSize(24).text(`DENEME DEPOSU PDF SAYFA ${n}`, 60, 80);
      for (let i = 0; i < 10; i++) d.rect(60, 150 + i * 50, 470, 3).fill('#123');
    }
    d.end();
  });
}

test('arka planda okuma bitince okunuyor satırı gizli olan açık liste 5 kayıttan 17 kayda yenilenir', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const ekle = vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, toplam, kdv) VALUES (1, 'elle', 'okundu', ?, 11, 1)");
  for (let n = 1; n <= 5; n++) ekle.run(`SENTETIK-${n}`);
  let okunanId;
  await page.route((url) => url.pathname === '/api/faturalar', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    okunanId = Number(vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum) VALUES (1, 'foto', 'okunuyor')").run().lastInsertRowid);
    await route.fulfill({ json: { id: okunanId, durum: 'okunuyor' } });
  });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('#fa-suzgec-ac').click();
  await page.locator('#fa-durum').selectOption('okundu');
  await expect(page.locator('#fa-liste-baslik')).toContainText('(5)');
  await page.locator('#fa-foto').setInputFiles({ name: 'sentetik-arka-plan.pdf', mimeType: 'application/pdf', buffer: await ornekPdf(1) });
  await expect(page.locator('#fa-geri')).toBeVisible();
  await page.locator('#fa-geri').click();
  await expect(page.locator('#fa-liste-baslik')).toContainText('(5)');
  await expect(page.locator('#fa-durum')).toHaveValue('okundu');
  // Bu süzgeç okunuyor satırını göstermediği için listenin normal yoklaması kurulmaz.
  for (let n = 6; n <= 16; n++) ekle.run(`SENTETIK-${n}`);
  vt.prepare("UPDATE faturalar SET durum = 'okundu', fatura_no = 'SENTETIK-17', toplam = 11, kdv = 1 WHERE id = ?").run(okunanId);
  await expect(page.locator('#fa-liste-baslik')).toContainText('(17)', { timeout: 15000 });
  await expect(page.locator('#fa-liste-kart tbody tr')).toHaveCount(17);
  await expect(page.locator('.fa-liste-toplam strong')).toContainText('187,00');
  await expect(page.locator('.fa-liste-toplam small')).toContainText('17,00');
  await expect(page.locator('#fa-durum')).toHaveValue('okundu');
});

test('fatura: PDF yukleme sayfalari resme cevirir; goruntuleyici PDF sayfalarini gosterir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto(eczam.base + '/#faturalar');
  await expect(page.locator('#fa-liste-kart')).toBeVisible();

  const pdf = await ornekPdf(2);
  await page.locator('#fa-foto').setInputFiles({ name: 'depo-fatura.pdf', mimeType: 'application/pdf', buffer: pdf });
  // Yukleme bitince fatura ayrintisi acilir; iki sayfa resmi var
  await expect(page.locator('#fa-form')).toBeVisible({ timeout: 20000 });
  const sayfa = page.locator('.fa-sayfa-resim img');
  await expect(sayfa).toHaveCount(2);
  await expect.poll(() => sayfa.first().evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  // Sayfa resmi dikdortgen kalir: temanin "hap" dugme koselerini almaz (eskiden resim oval kirpiliyordu)
  const kose = await page.locator('.fa-sayfa-resim').first().evaluate((b) => parseFloat(getComputedStyle(b).borderTopLeftRadius));
  expect(kose).toBeLessThanOrEqual(12);
  // A4 dikey: resim boyu eninden buyuk
  const boyut = await sayfa.first().evaluate((img) => [img.naturalWidth, img.naturalHeight]);
  expect(boyut[1]).toBeGreaterThan(boyut[0]);
  const id = eczam.veritabani.prepare("SELECT MAX(id) AS id FROM faturalar WHERE kaynak = 'foto'").get().id;
  expect(eczam.veritabani.prepare('SELECT sayfa_sayisi FROM faturalar WHERE id = ?').get(id).sayfa_sayisi).toBe(2);
  await page.locator('.fa-sayfa-resim').first().click();
  await expect(page.locator('.fa-gorucu-sayfa')).toContainText('Sayfa 1 / 2');
  await page.keyboard.press('Escape');
  if (GORUNTU) {
    mkdirSync(GORUNTU, { recursive: true });
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(GORUNTU, 'fatura-pdf.png') });
  }

  // Bozuk PDF: anlasilir uyari, sayfa cokmez
  await page.locator('#fa-geri').click();
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
  await page.locator('#fa-foto').setInputFiles({ name: 'bozuk.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 bozuk dosya') });
  await expect(page.locator('.toast').last()).toContainText('PDF açılamadı');
  await expect(page.locator('#fa-yukleme')).toBeHidden();
  expect(hatalar).toEqual([]);
});

test('fatura: elle fatura gir bos fatura acar, satir girilip kaydedilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('#fa-ekle > summary').click();
  await page.locator('#fa-elle').click();
  const form = page.locator('#fa-form');
  await expect(form).toBeVisible();
  await expect(form.locator('[name=tedarikci_ad]')).toBeFocused();
  await expect(form.locator('#fa-kalemler tbody tr')).toHaveCount(1);
  await expect(page.locator('#fa-elle-kart')).toHaveCount(0);
  await form.locator('[name=tedarikci_ad]').fill('Elle Deposu');
  await form.locator('[name=fatura_no]').fill('EL-1');
  const satir = form.locator('#fa-kalemler tbody tr').first();
  await satir.locator('[data-a=urun_adi]').fill('PAROL 500 MG 20 TABLET');
  await satir.locator('[data-a=miktar]').fill('3');
  await satir.locator('[data-a=tutar]').fill('90');
  await form.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await expect.poll(() => eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM fatura_kalemleri k JOIN faturalar f ON f.id = k.fatura_id WHERE f.kaynak = 'elle' AND f.fatura_no = 'EL-1'").get().n).toBe(1);
  await page.locator('#fa-geri').click();
  await expect(page.locator('#fa-liste-kart')).toContainText('Elle Deposu');
});

test('fatura: yukleme surerken cift gonderimi engeller, yeniden cizimde kilidi korur ve hata sonrasi ayni dosyayi yeniden secer', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto(eczam.base + '/#faturalar');
  await expect(page.locator('#fa-liste-kart')).toBeVisible();

  const pdf = await ornekPdf(1);
  const dosya = { name: 'sentetik-fatura.pdf', mimeType: 'application/pdf', buffer: pdf };

  let postSayisi = 0;
  let ilkIstekGeldiCoz;
  const ilkIstekGeldi = new Promise((coz) => { ilkIstekGeldiCoz = coz; });
  let ilkIstegiBirak;
  const ilkIstekBekle = new Promise((coz) => { ilkIstegiBirak = coz; });

  await page.route(
    (url) => url.pathname === '/api/faturalar',
    async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      postSayisi += 1;
      if (postSayisi === 1) {
        ilkIstekGeldiCoz();
        await ilkIstekBekle;
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Geçici sunucu hatası' })
        });
      }
      return route.continue();
    }
  );

  const birak = (veri) =>
    page.locator('#fa-liste-kart').evaluate((el, baytlar) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(baytlar)], 'suruklenen.pdf', { type: 'application/pdf' }));
      el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, [...veri]);

  await page.locator('#fa-foto').setInputFiles(dosya);
  await ilkIstekGeldi;
  expect(postSayisi).toBe(1);
  await expect(page.locator('#fa-foto')).toBeDisabled();
  await expect(page.locator('#fa-yukleme')).toBeVisible();

  // Yukleme beklerken surukle-birak ikinci gonderimi baslatmaz
  await birak(pdf);
  await page.waitForTimeout(150);
  expect(postSayisi).toBe(1);

  // Ayni liste gorunumu yeniden cizildiginde kilit ve ilerleme korunur
  const dosyaGirdisi = await page.locator('#fa-foto').elementHandle();
  const ilerlemeAlani = await page.locator('#fa-yukleme').elementHandle();
  await page.locator('#fa-liste-kart').evaluate((el) => { el.dataset.eski = '1'; });
  await page.locator('#fa-suzgec-ac').click();
  await page.locator('#fa-tip').selectOption('alis');
  await expect(page.locator('#fa-liste-kart')).not.toHaveAttribute('data-eski', '1');
  await expect(page.locator('#fa-foto')).toBeDisabled();
  await expect(page.locator('#fa-yukleme')).toBeVisible();
  expect(await dosyaGirdisi.evaluate((el) => el === document.querySelector('#fa-foto'))).toBe(true);
  expect(await ilerlemeAlani.evaluate((el) => el === document.querySelector('#fa-yukleme'))).toBe(true);

  await birak(pdf);
  await page.waitForTimeout(150);
  expect(postSayisi).toBe(1);

  // Hata sonrasinda kilit acilir ve ayni dosya yeniden secilip gonderilebilir
  ilkIstegiBirak();
  await expect(page.locator('.toast').last()).toContainText('Geçici sunucu hatası');
  await expect(page.locator('#fa-yukleme')).toBeHidden();
  await expect(page.locator('#fa-foto')).toBeEnabled();
  await expect(page.locator('#fa-foto')).toHaveValue('');

  await page.locator('#fa-foto').setInputFiles(dosya);
  await expect(page.locator('#fa-form')).toBeVisible({ timeout: 20000 });
  expect(postSayisi).toBe(2);
  expect(eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM faturalar WHERE kaynak = 'foto'").get().n).toBe(1);
  expect(hatalar).toEqual([]);
});
