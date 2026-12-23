// Medula bağlantıları: durum kartı ve sınama, elle eşleme, sayfa birleştirme, sorun raporu, kontrast ve betik (çerçeve, geç tablo, sayfalama, parça, hata).
// SGK'ya bağlanılmaz: servis bu dosyadaki yerel sunucudur, Medula sayfaları uydurmadır.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');
const medula = require('../server/kamu/medula');

const yanit = (page, yol, yontem = 'POST') => page.waitForResponse((r) => r.url().includes(yol) && r.request().method() === yontem);
const tasma = (page) => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
const YASAK = /AYSE|SENTETIK|12345678901|87654321|gizlikullanici|cokGizliSifre|127\.0\.0\.1/i;
const ZARF = '<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><gunlukStokBilgisiSorgulamaReturn><sonucKodu>0</sonucKodu></gunlukStokBilgisiSorgulamaReturn></S:Body></S:Envelope>';

// Dar ekranda bütün uygulamada tablonun kendisi kayar (style.css .card table); o kural yalnız yeni kart ve pencerede aranır
async function temalar(page, kap, ek = []) {
  for (const [tema, tasarim] of [['light', 'cam'], ['dark', 'cam'], ['light', null], ['dark', null]]) {
    await page.evaluate(([a, b]) => {
      const kok = globalThis.document.documentElement;
      if (a === 'dark') kok.setAttribute('data-theme', 'dark'); else kok.removeAttribute('data-theme');
      if (b) kok.setAttribute('data-tasarim', b); else kok.removeAttribute('data-tasarim');
    }, [tema, tasarim]);
    const { violations } = await new AxeBuilder({ page }).include(kap).withRules(['color-contrast', 'label', 'button-name', ...ek]).analyze();
    expect(violations.map((v) => [tema, tasarim, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  }
}

for (const [genislik, yukseklik] of [[390, 844], [1024, 768]]) {
  test(`baglanti karti: sinama, durma nedeni, eksik gunler ve rapor (${genislik} px)`, async ({ page, eczam }) => {
    test.setTimeout(90000);
    let sifreYanlis = true;
    const sgk = http.createServer((_q, y) => {
      if (sifreYanlis) { y.writeHead(401); return y.end(); }
      y.setHeader('Content-Type', 'text/xml');
      return y.end(ZARF);
    }).listen(0, '127.0.0.1');
    await new Promise((r) => sgk.once('listening', r));
    const asil = medula.ADRESLER.canli;
    medula.ADRESLER.canli = `http://127.0.0.1:${sgk.address().port}/ws`;
    process.env.MEDULA_KULLANICI = 'gizlikullanici77';
    process.env.MEDULA_SIFRE = 'cokGizliSifre99';
    try {
      const hatalar = [];
      page.on('pageerror', (e) => hatalar.push(e.message));
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width: genislik, height: yukseklik });
      await girisYap(page.request, eczam);
      expect((await page.request.put(eczam.base + '/api/kamu/medula/ayar', { data: { mod: 'canli', eczane_kodu: '87654321', otomatik: true } })).status()).toBe(200);
      await page.goto(eczam.base + '/#kamu-baglanti');
      const kart = page.locator('#md-durum');
      await expect(kart).toContainText('Henüz yok');
      let bekle = yanit(page, '/api/kamu/medula/sina');
      await kart.getByRole('button', { name: 'Bağlantıyı sına' }).click();
      expect((await bekle).status()).toBe(200);
      await expect(kart).toContainText('Bağlantı kurulamadı');
      await expect(kart).toContainText('kabul etmedi');
      await expect(kart.getByRole('button', { name: 'Bağlantıyı sına' })).toBeFocused();
      expect(await tasma(page)).toBeLessThanOrEqual(1);
      await temalar(page, '#md-durum', ['scrollable-region-focusable']);

      await kart.getByRole('button', { name: 'Sorun raporu' }).click();
      const pencere = page.getByRole('dialog');
      const metin = await pencere.getByLabel('Rapor metni').inputValue();
      expect(metin).toContain('Tür: kimlik');
      expect(metin).not.toMatch(YASAK);
      const indir = page.waitForEvent('download');
      await pencere.getByRole('button', { name: 'Dosyaya kaydet' }).click();
      expect(fs.readFileSync(await (await indir).path(), 'utf8')).toBe(metin);
      await pencere.getByRole('button', { name: 'Kapat' }).click();

      sifreYanlis = false;
      bekle = yanit(page, '/api/kamu/medula/sina');
      await kart.getByRole('button', { name: 'Bağlantıyı sına' }).click();
      await bekle;
      await expect(kart).toContainText('Bağlantı çalışıyor');

      bekle = yanit(page, '/api/kamu/medula/eksik');
      await kart.getByRole('button', { name: 'Eksik günleri al' }).click();
      expect((await bekle).status()).toBe(202);
      await expect(kart.locator('[data-is]')).toContainText('Bitti', { timeout: 20000 });

      await kart.getByText("Medula'yı ilk kez deneyin").click();
      await expect(kart).toContainText('henüz denenmedi');
      expect(await tasma(page)).toBeLessThanOrEqual(1);
      expect(hatalar).toEqual([]);
    } finally {
      medula.ADRESLER.canli = asil;
      delete process.env.MEDULA_KULLANICI;
      delete process.env.MEDULA_SIFRE;
      sgk.closeAllConnections();
      await new Promise((r) => sgk.close(r));
    }
  });

  test(`elle esleme, iki sayfayi birlestirme ve sayfa raporu (${genislik} px)`, async ({ page, eczam }) => {
    test.setTimeout(90000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: genislik, height: yukseklik });
    await girisYap(page.request, eczam);
    const { key } = await (await page.request.post(eczam.base + '/api/medula-kopru/esle')).json();
    const yolla = async (sayfa) => {
      const r = await page.request.post(eczam.base + '/api/medula-kopru/aktar', { headers: { Origin: 'https://medeczane.sgk.gov.tr', 'X-Medula-Key': key }, data: { sayfa, betik: '1.2' } });
      expect(r.status()).toBe(201);
    };
    const B = ['Dönem', 'Fatura Grubu', 'Döküm No', 'Ödenecek Tutar'];
    const liste = (bas, bit) => ({ baslik: 'Fatura listesi', alanlar: [], sayfalama: { bas, bit, toplam: 4 }, tablolar: [{ satirlar: [B, ...[bas, bit].map((n) => ['2026/10', 'A', 'D-' + n, '10,00'])] }] });
    await yolla(liste(1, 2));
    await page.goto(eczam.base + '/#sgk-mali');
    await page.getByRole('tab', { name: "Medula'dan aktar" }).click();
    const panel = page.locator('#sgk-panel');
    await expect(panel.locator('[data-eslesme]')).toContainText('Eşleştirme geçerli');
    await expect(panel.locator('[data-liste]')).toContainText('3-4');
    await yolla(liste(3, 4));
    let bekle = yanit(page, '/gelen?tur=sayfa', 'GET');
    await panel.getByRole('button', { name: 'Gelenleri yenile' }).click();
    await bekle;
    await expect(panel.locator('[data-liste]')).toContainText('2 sayfa geldi');
    bekle = yanit(page, '/api/sgk-alacak/oku');
    await panel.getByRole('button', { name: 'Listeyi birlikte önizle' }).click();
    await bekle;
    await expect(panel.locator('[data-satir]')).toHaveCount(4);
    await expect(panel.locator('[data-onizleme]')).toContainText('Satır sayısı');
    await temalar(page, '#sgk-panel');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    bekle = yanit(page, '/api/sgk-alacak/aktar');
    await panel.locator('[data-aktar]').click();
    expect((await (await bekle).json()).yeni).toBe(4);

    // Tanınmayan düzen: sütunlar elle seçilir
    await yolla({ baslik: '', elle: true, tablolar: [{ satirlar: [['Zaman', 'Kod', 'Bedel', 'Not'], ['2026/11', 'X-10', '100,00', 'AYSE SENTETIK'], ['2026/12', 'X-11', '200,00', '12345678901']] }] });
    await page.getByRole('tab', { name: "Medula'dan aktar" }).click();
    await expect(panel).toContainText('başlıkları tanınmadı');
    const onizle = panel.locator('[data-onizleme]');
    await panel.getByRole('button', { name: 'Önizle', exact: true }).click();
    const sec = async (hedef, deger) => {
      const b = yanit(page, '/api/sgk-alacak/oku');
      await hedef.selectOption(deger);
      expect((await b).status()).toBe(200);
      await expect(hedef).toHaveValue(deger);
    };
    await expect(onizle.locator('[data-tur]')).toBeVisible();
    await sec(onizle.locator('[data-tur]'), 'fatura');
    await expect(onizle).toContainText('200,00');
    await sec(onizle.locator('[data-sutun="0"]'), 'donem');
    await sec(onizle.locator('[data-sutun="1"]'), 'dokum_no');
    await sec(onizle.locator('[data-sutun="2"]'), 'odenecek');
    await expect(onizle).toContainText('X-10');
    await temalar(page, '[data-onizleme]');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await onizle.getByRole('button', { name: 'Sorun raporu' }).click();
    const metin = await page.getByRole('dialog').getByLabel('Rapor metni').inputValue();
    expect(metin).toContain('Elle eşleme kullanıldı: evet');
    expect(metin).not.toMatch(/AYSE|SENTETIK|12345678901|X-1|100,00|200,00/i);
    await temalar(page, '[role=dialog]', ['scrollable-region-focusable']);
  });
}

// ---- Betik ----
const BETIK = fs.readFileSync(path.join(__dirname, '../../eczane_etiket/medula_userscript.user.js'), 'utf8')
  .replace('null /* WEB_PAIR */', JSON.stringify({ url: 'https://eczam.test/api/medula-kopru/aktar', key: 'c'.repeat(64) })).replace('__BRIDGE_KEY__', 'd'.repeat(64));
const BASLIK = '<tr><th>Döküm No</th><th>Hasta Adı</th><th>Kesinti Tutarı</th><th>Kesinti Tarihi</th></tr>';
const satirlar = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => `<tr><td>D-${a + i}</td><td>AYSE SENTETIK</td><td>1,00</td><td>05.11.2026</td></tr>`).join('');
const html = (govde, baslik = 'Kesinti Listesi') => `<!doctype html><meta charset="utf-8"><title>${baslik}</title><body>${govde}<script>${BETIK.replace(/<\/script/g, '<\\/script')}</script>`;

async function medulaKur(page, sayfalar, cevap = () => ({ status: 201, json: { kod: 'alindi', beklenen_betik: '1.2' } })) {
  const gelen = [];
  await page.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'medeczane.sgk.gov.tr') {
      if (u.searchParams.has('gec')) await new Promise((t) => setTimeout(t, 1500));
      return r.fulfill({ contentType: 'text/html; charset=utf-8', body: sayfalar[u.pathname] || '' });
    }
    if (u.hostname !== 'eczam.test') return r.abort();
    const headers = { 'Access-Control-Allow-Origin': 'https://medeczane.sgk.gov.tr', 'Access-Control-Allow-Headers': 'Content-Type, X-Medula-Key', 'Access-Control-Allow-Methods': 'POST' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
    const govde = r.request().method() === 'POST' ? r.request().postDataJSON() : null;
    const c = cevap(govde);
    if (c === 'kapali') return r.abort('connectionrefused');
    if (c === 'yabanci') return govde ? r.abort('failed') : r.fulfill({ status: 200, body: 'x' });
    gelen.push(govde);
    return r.fulfill({ status: c.status, headers, json: c.json });
  });
  await page.goto('https://medeczane.sgk.gov.tr/');
  return gelen;
}
const bildirim = (page) => page.locator('#medula-eczam-bildirim');
const gonder = (page) => page.locator('#btn-medula-fatura-aktar').click();

test('betik: ayni kokendeki cercevede ve sonradan yuklenen tabloyu okur, dugme bir tanedir', async ({ page }) => {
  const gec = html(`<div id="yer"></div><script>setTimeout(() => { document.getElementById('yer').innerHTML = ${JSON.stringify(`<table>${BASLIK}${satirlar(1, 2)}</table>`)}; }, 1500);</script>`);
  const gelen = await medulaKur(page, { '/': html('<iframe src="/ic" width="600" height="300"></iframe>'), '/ic': gec });
  await expect(page.frameLocator('iframe').locator('#btn-medula-fatura-aktar')).toHaveCount(0);
  await gonder(page);
  await expect(bildirim(page)).toContainText("Eczam'a gönderildi");
  expect(gelen).toHaveLength(1);
  expect(gelen[0].betik).toBe('1.2');
  expect(gelen[0].sayfa.tablolar[0].satirlar).toEqual([['Döküm No', 'Hasta', 'Kesinti Tutarı', 'Kesinti Tarihi'], ['D-1', '', '1,00', '05.11.2026'], ['D-2', '', '1,00', '05.11.2026']]);
  expect(JSON.stringify(gelen)).not.toMatch(/AYSE|SENTETIK/);
});

// Yavaş başlık betiği: büyük çerçevenin gövdesi yokken küçük çerçeve hazır olur; düğme sonra doğru yere geçmeli
for (const gec of ['', '<script src="/yavas.js?gec"></script>']) test(`betik: cerceve takimli sayfada dugme en buyuk cercevededir${gec && ' (liste geç yüklenir)'}`, async ({ page }) => {
  const gelen = await medulaKur(page, { '/': `<!doctype html><title>x</title><frameset cols="20%,80%"><frame src="/menu" name="menu"><frame src="/liste" name="liste"></frameset>`,
    '/menu': html('menü'), '/liste': html(`<table>${BASLIK}${satirlar(1, 1)}</table>`).replace('<body>', () => gec + '<body>') });
  await expect(page.frame('liste').locator('#btn-medula-fatura-aktar')).toHaveCount(1);
  await expect(page.frame('menu').locator('#btn-medula-fatura-aktar')).toHaveCount(0);
  await page.frame('liste').locator('#btn-medula-fatura-aktar').click();
  await expect.poll(() => gelen.length).toBe(1);
});

test('betik: sayfalama satir sayisini tutan araliktan soylenir', async ({ page }) => {
  const gelen = await medulaKur(page, { '/': html(`<div>1-3 / 99</div><table>${BASLIK}${satirlar(1, 5)}</table><div>1 - 5 / 12</div>`) });
  await gonder(page);
  await expect(bildirim(page)).toContainText('Bu sayfada 1-5 / 12.');
  await expect(bildirim(page)).toContainText('Kalan sayfaları');
  expect(gelen[0].sayfa.sayfalama).toEqual({ bas: 1, bit: 5, toplam: 12 });
});

test('betik: uzun liste parcalara bolunur ve satir kaybolmaz', async ({ page }) => {
  test.setTimeout(90000);
  const n = 9000;
  const gelen = await medulaKur(page, { '/': html(`<table>${BASLIK}${satirlar(1, n)}</table>`) }, (g) => ({ status: g.parca?.no < g.parca?.adet ? 202 : 201, json: { beklenen_betik: '1.2' } }));
  await gonder(page);
  await expect(bildirim(page)).toContainText("Eczam'a gönderildi", { timeout: 40000 });
  expect(gelen.length).toBeGreaterThan(1);
  for (const g of gelen) expect(Buffer.byteLength(JSON.stringify(g))).toBeLessThan(240000);
  expect(new Set(gelen.map((g) => g.parca.kimlik)).size).toBe(1);
  const { parcalariBirlestir, saklanacakSayfa } = require('../server/medulaSayfaOku');
  const tam = parcalariBirlestir(gelen.map((g) => saklanacakSayfa(g.sayfa)));
  expect(tam.tablolar).toHaveLength(1);
  expect(tam.tablolar[0].satirlar).toHaveLength(n + 1);
  expect(tam.tablolar[0].satirlar.at(-1)[0]).toBe('D-' + n);
});

test('betik: taninmayan sayfa onayla ve yalniz sayi, tarih, kodla gider', async ({ page }) => {
  const gelen = await medulaKur(page, { '/': html('<table><tr><th>Ayse</th><th>Zaman</th><th>Bedel xyz</th></tr><tr><td>AYSE SENTETIK</td><td>05.11.2026</td><td>12,00</td></tr></table>', 'Ayse') });
  let soru = '';
  page.once('dialog', (d) => { soru = d.message(); return d.accept(); });
  await gonder(page);
  await expect(bildirim(page)).toContainText("Eczam'a gönderildi", { timeout: 15000 });
  expect(soru).toContain('başlıkları tanınmadı');
  expect(gelen[0].sayfa.elle).toBe(true);
  expect(JSON.stringify(gelen)).not.toMatch(/ayse|sentetik|xyz/i);
  expect(gelen[0].sayfa.tablolar[0].satirlar[1]).toEqual(['', '05.11.2026', '12,00']);
});

for (const [ad, cevap, metin] of [
  ['program kapali', () => 'kapali', "Eczam'a ulaşılamadı (eczam.test)"],
  ['adreste baska program', () => 'yabanci', 'Betikteki adres yanlış olabilir'],
  ['eslestirme suresi dolmus', () => ({ status: 403, json: { kod: 'eslesme' } }), 'eşleştirmesinin süresi dolmuş'],
  ['sayfa yok', () => ({ status: 404, json: {} }), 'Bu adreste Eczam bulunamadı'],
  ['liste cok uzun', () => ({ status: 413, json: {} }), 'Liste çok uzun'],
  ['kutu dolu', () => ({ status: 429, json: { kod: 'dolu' } }), 'bekleyen sayfa çok fazla'],
  ['betik eski', () => ({ status: 201, json: { kod: 'alindi', beklenen_betik: '1.9' } }), 'Bu betik eski (1.2)']
]) {
  test(`betik iletisi: ${ad}`, async ({ page }) => {
    await medulaKur(page, { '/': html(`<table>${BASLIK}${satirlar(1, 2)}</table>`) }, cevap);
    await gonder(page);
    await expect(bildirim(page)).toContainText(metin);
  });
}
