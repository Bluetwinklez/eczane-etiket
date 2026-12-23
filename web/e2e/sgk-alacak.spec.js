// SGK alacakları: Medula sayfası önizleme → onay → fatura → banka ödemesi → kapandı; kesinti, döküm, betik gizliliği ve kontrast.
const fs = require('node:fs');
const path = require('node:path');
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const FATURA = [['Fatura listesi'], ['Dönem', 'Fatura Grubu', 'Döküm No', 'Reçete Sayısı', 'Ödenecek Tutar', 'Kesinti Tutarı', 'Ödenen Tutar'],
  ['2026/10', 'A', 'D-500', '3', '1.000,00', '0,00', '0,00'], ['2026/10', 'B', 'D-501', '1', '200,00', '0,00', '0,00'], ['Toplam', '', '', '4', '1.200,00', '0,00', '0,00']].map((s) => s.join('\t')).join('\n');
const KESINTI = [['Kesinti listesi'], ['Döküm No', 'Kesinti Türü', 'Açıklama', 'Kesinti Tutarı', 'Kesinti Tarihi', 'Reçete No'], ['D-500', 'Reçete', 'Rapor eksik', '50,00', '05.11.2026', '2TEST1']].map((s) => s.join('\t')).join('\n');
const yanit = (page, yol, yontem = 'POST') => page.waitForResponse((r) => r.url().includes(yol) && r.request().method() === yontem);

async function aktar(page, metin) {
  await page.getByRole('tab', { name: "Medula'dan aktar" }).click();
  await page.locator('#sgk-metin').fill(metin);
  let bekle = yanit(page, '/api/sgk-alacak/oku');
  await page.getByRole('button', { name: 'Metni önizle' }).click();
  expect((await bekle).status()).toBe(200);
  await expect(page.locator('[data-onizleme]')).toContainText('Henüz hiçbir şey kaydedilmedi');
  bekle = yanit(page, '/api/sgk-alacak/aktar');
  await page.locator('[data-aktar]').last().click();
  const r = await bekle;
  expect(r.status()).toBe(201);
  return r.json();
}

for (const [genislik, yukseklik] of [[390, 844], [1024, 768]]) {
  test(`onizleme, onay, banka odemesi ve kapanis (${genislik} px)`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: genislik, height: yukseklik });
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/#sgk-mali');
    const panel = page.locator('#sgk-panel');
    await expect(panel).toContainText('Henüz SGK faturası yok');
    expect((await aktar(page, FATURA)).yeni).toBe(2);
    await expect(panel).toContainText('D-500');
    expect((await aktar(page, KESINTI)).yeni).toBe(1);
    await expect(panel).toContainText('Rapor eksik');

    // Kesinti ayrıntısı ve itiraz
    await panel.getByRole('button', { name: 'Reçete kesintisi' }).click();
    const kesinti = page.getByRole('dialog');
    await kesinti.getByLabel('Durum').selectOption('edildi');
    await kesinti.getByLabel('İtiraz tarihi').fill('2026-11-20');
    const itiraz = yanit(page, '/itiraz', 'PUT');
    await kesinti.getByRole('button', { name: 'İtirazı kaydet' }).click();
    expect((await itiraz).status()).toBe(200);
    await expect(panel).toContainText('İtiraz edildi');

    // Dökümdeki tutar kayıtlarına açılır
    await page.getByRole('tab', { name: 'Beklenen ödeme' }).click();
    await expect(page.locator('#sgk-d-donem')).toHaveValue('2026-10');
    await panel.getByRole('button', { name: 'Bilinen kesintiler' }).click();
    await expect(page.getByRole('dialog')).toContainText('Rapor eksik');
    await page.getByRole('dialog').getByRole('button', { name: 'Kapat' }).click();
    // Sayfa yana kaymaz; geniş tablo kendi kutusunda kayar
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Banka: 950 + 200 = 1.150
    const h = await (await page.request.post(eczam.base + '/api/banka/hesaplar', { data: { ad: 'Deneme hesabı' } })).json();
    const e = await page.request.post(`${eczam.base}/api/banka/hesaplar/${h.id}/ekstre`, { data: { icerik: 'Tarih;Açıklama;Tutar\n15.12.2026;SGK ODEME;1.150,00' } });
    expect(e.status()).toBeLessThan(300);
    await page.goto(eczam.base + '/#banka-mutabakati');
    await page.getByRole('button', { name: 'SGK ödemesi' }).click();
    const pencere = page.getByRole('dialog');
    await expect(pencere.locator('[data-sec]:checked')).toHaveCount(2);
    const odeme = yanit(page, '/api/sgk-alacak/banka/');
    await pencere.getByRole('button', { name: 'Kaydet' }).click();
    expect((await odeme).status()).toBe(201);
    await expect(page.locator('#bm-liste')).toContainText('Bekleyen hareket yok');

    await page.goto(eczam.base + '/#sgk-mali');
    await panel.getByRole('button', { name: /D-501/ }).click();
    const fatura = page.getByRole('dialog');
    await expect(fatura.locator('[data-kalan]')).toHaveText('0,00 TL');
    const kapat = yanit(page, '/durum');
    await fatura.getByRole('button', { name: 'Faturayı kapat' }).click();
    expect((await kapat).status()).toBe(200);
    await expect(panel.getByRole('row', { name: /D-501/ })).toContainText('Kapatıldı');
    for (const ad of ['Fark raporu', 'Ödeme takvimi', 'Ödemeler', 'Ayarlar']) {
      await page.getByRole('tab', { name: ad }).click();
      await expect(page.getByRole('tab', { name: ad })).toHaveAttribute('aria-selected', 'true');
      await expect(panel.locator('[role=alert]')).toHaveCount(0);
    }
    expect(hatalar).toEqual([]);
  });
}

test('sekmeler acik ve koyu temada, iki tasarimda kontrasti gecer; sekmeler klavyeyle gezilir', async ({ page, eczam }) => {
  test.setTimeout(120000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
  const f = await page.request.post(eczam.base + '/api/sgk-alacak/faturalar', { data: { donem: '2026-10', grup: 'A', odenecek: 100, durum: 'teslim', beklenen_tarih: '2026-12-01' } });
  const id = (await f.json()).id;
  expect((await page.request.post(`${eczam.base}/api/sgk-alacak/faturalar/${id}/kesintiler`, { data: { tur: 'recete', tutar: 10, tarih: '2026-11-05', neden: 'Rapor eksik' } })).status()).toBe(201);
  await page.goto(eczam.base + '/#sgk-mali');
  const panel = page.locator('#sgk-panel');
  await expect(panel).toContainText('A grubu');
  await page.getByRole('tab', { name: 'Alacaklar' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Beklenen ödeme' })).toBeFocused();
  for (const [tema, tasarim] of [['light', 'cam'], ['dark', 'cam'], ['light', null], ['dark', null]]) {
    await page.evaluate(([a, b]) => {
      const kok = globalThis.document.documentElement;
      if (a === 'dark') kok.setAttribute('data-theme', 'dark'); else kok.removeAttribute('data-theme');
      if (b) kok.setAttribute('data-tasarim', b); else kok.removeAttribute('data-tasarim');
    }, [tema, tasarim]);
    for (const [ad, metin] of [['Alacaklar', 'Alacak yaşı'], ['Beklenen ödeme', 'Bilinen kesintiler'], ['Kesintiler', 'Türe göre'], ['Ödeme takvimi', 'Günü geçen']]) {
      await page.getByRole('tab', { name: ad }).click();
      await expect(panel).toContainText(metin);
      const { violations } = await new AxeBuilder({ page }).include('#sgk-alacak').withRules(['color-contrast', 'label', 'button-name', 'aria-required-children']).analyze();
      expect(violations.map((v) => [tema, tasarim, ad, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
    }
  }
});

test('bankada birden cok uyan secenek varsa hicbiri secili gelmez', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  for (const grup of ['A', 'B']) expect((await page.request.post(eczam.base + '/api/sgk-alacak/faturalar', { data: { donem: '2026-10', grup, odenecek: 100, durum: 'teslim' } })).status()).toBe(201);
  const h = await (await page.request.post(eczam.base + '/api/banka/hesaplar', { data: { ad: 'Deneme hesabı' } })).json();
  await page.request.post(`${eczam.base}/api/banka/hesaplar/${h.id}/ekstre`, { data: { icerik: 'Tarih;Açıklama;Tutar\n15.12.2026;SGK ODEME;100,00' } });
  await page.goto(eczam.base + '/#banka-mutabakati');
  await page.getByRole('button', { name: 'SGK ödemesi' }).click();
  await expect(page.getByRole('dialog').locator('[data-oneri]')).toHaveCount(2);
  await expect(page.getByRole('dialog').locator('[data-sec]:checked')).toHaveCount(0);
});

test('Medula betigi: ad, TC, sifre ve gizli alan sayfadan cikmaz', async ({ page }) => {
  const KIMLIK = 'c'.repeat(64);
  const betik = fs.readFileSync(path.join(__dirname, '../../eczane_etiket/medula_userscript.user.js'), 'utf8')
    .replace('null /* WEB_PAIR */', JSON.stringify({ url: 'https://eczam.test/api/medula-kopru/aktar', key: KIMLIK })).replace('__BRIDGE_KEY__', 'd'.repeat(64));
  const sayfa = `<!doctype html><meta charset="utf-8"><title>Kesinti Listesi</title><input type="password" value="gizli-parola"><input type="hidden" name="jeton" value="gizli-jeton"><input value="yazilan-deger">
    <p>Kullanıcı: SENTETİK KULLANICI</p><label for="d">Dönem</label><select id="d"><option>2026/09</option><option selected>2026/10</option></select>
    <table><tr><td>Hasta Adı</td><td>AYSE DENEME</td></tr><tr><td>Döküm No</td><td>D-9</td></tr></table>
    <table><tr><td><table><tr><th>Reçete No</th><th>Hasta Adı Soyadı</th><th>TC Kimlik No</th><th>Kesinti Tutarı</th><th>Açıklama</th><th>Bilinmeyen</th><th>Kesinti Tarihi</th></tr>
      <tr><td>2TEST1</td><td>AYSE DENEME</td><td>12345678901</td><td>50,00</td><td>Hasta: Ayse Deneme 12345678901 rapor eksik</td><td>AYSE DENEME</td><td>05.11.2026</td></tr></table></td></tr></table>
    <table><tr><td>Hoş geldiniz AYSE DENEME</td></tr></table><script>${betik.replace(/<\/script/g, '<\\/script')}</script>`;
  let govde = null;
  let baslik = null;
  await page.context().addCookies([{ name: 'oturum', value: 'gizli-cerez', domain: 'medeczane.sgk.gov.tr', path: '/' }]);
  await page.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'medeczane.sgk.gov.tr') return r.fulfill({ contentType: 'text/html; charset=utf-8', body: sayfa });
    if (u.hostname !== 'eczam.test') return r.abort();
    const h = { 'Access-Control-Allow-Origin': 'https://medeczane.sgk.gov.tr', 'Access-Control-Allow-Headers': 'Content-Type, X-Medula-Key', 'Access-Control-Allow-Methods': 'POST' };
    if (r.request().method() === 'POST') { baslik = await r.request().allHeaders(); govde = r.request().postData(); }
    return r.fulfill({ status: r.request().method() === 'POST' ? 201 : 204, headers: h });
  });
  await page.goto('https://medeczane.sgk.gov.tr/kesinti');
  await page.locator('#btn-medula-fatura-aktar').click();
  await expect.poll(() => govde).not.toBeNull();
  expect(govde).not.toMatch(/AYSE|Ayse|DENEME|Deneme|12345678901|gizli|yazilan|SENTET|cerez/);
  expect(baslik.cookie).toBeUndefined();
  const v = JSON.parse(govde).sayfa;
  expect(v.alanlar).toEqual(expect.arrayContaining([{ etiket: 'Dönem', deger: '2026/10' }, { etiket: 'Döküm No', deger: 'D-9' }]));
  expect(v.tablolar).toHaveLength(1);
  expect(v.tablolar[0].satirlar[1]).toEqual(['2TEST1', '', '', '50,00', expect.stringMatching(/^Hasta: \*+ .*eksik$/), '', '05.11.2026']);
  // Gönderilen sayfayı ayrıştırıcı tanır
  const { sayfaOku } = require('../server/medulaSayfaOku');
  const o = sayfaOku(v, { gruplar: [{ kod: 'A', ad: 'A grubu' }] });
  expect([o.tur, o.satirlar[0].alanlar.tutar.deger, o.satirlar[0].alanlar.dokum_no.deger]).toEqual(['kesinti', 5000, 'D-9']);
});

test('reçete grubu elle seçilir, öneri kabul edilir ve otomatiğe döndürülür (390 px)', async ({ page, eczam }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  const vt = eczam.veritabani;
  const bugun = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
  const donem = bugun.slice(0, 7);
  for (const no of ['GRUPE2E1', 'GRUPE2E2']) {
    const satis = Number(vt.prepare("INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, odeme_tipi, recete_no) VALUES (1, 100, 100, 'sgk', ?)").run(no).lastInsertRowid);
    vt.prepare('INSERT INTO medula_receteler (sube_id, recete_no, alim_tarihi, toplam, odenecek, satis_id) VALUES (1, ?, ?, 100, 90, ?)').run(no, bugun, satis);
  }
  const fatura = Number(vt.prepare("INSERT INTO sgk_faturalari (sube_id, donem, grup, odenecek_kurus) VALUES (1, ?, 'C', 9000)").run(donem).lastInsertRowid);
  vt.prepare("INSERT INTO sgk_fatura_receteleri (sube_id, fatura_id, recete_no) VALUES (1, ?, 'GRUPE2E1')").run(fatura);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#sgk-mali?sekme=dokum&donem=${donem}`);
  await page.locator('#sgk-panel [data-gruplar]').click();
  const pencere = page.getByRole('dialog');
  await expect(pencere).toContainText('GRUPE2E2');
  const kaydet = () => page.waitForResponse((r) => r.url().includes('/grup') && r.request().method() === 'PUT');

  let bekle = kaydet();
  await pencere.getByRole('button', { name: 'Medula faturasında C grubu: kabul et' }).click();
  expect((await bekle).status()).toBe(200);
  await expect(pencere.getByRole('row', { name: /GRUPE2E1/ })).toContainText('C grubu Elle seçildi');

  await pencere.getByLabel('Tümünü seç').check();
  await pencere.getByLabel('Seçilenlerin grubu').selectOption('kan');
  bekle = kaydet();
  await pencere.getByRole('button', { name: 'Gruba ata' }).click();
  expect((await bekle).status()).toBe(200);
  await expect(pencere.getByRole('row', { name: /GRUPE2E2/ })).toContainText('Kan ürünü Elle seçildi');
  const tarama = await new AxeBuilder({ page }).include('.modal').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(tarama.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);

  await pencere.getByRole('checkbox', { name: 'Reçete GRUPE2E2 seç' }).check();
  bekle = kaydet();
  await pencere.getByRole('button', { name: 'Otomatiğe döndür' }).press('Enter');
  expect((await bekle).status()).toBe(200);
  await expect(pencere.getByRole('row', { name: /GRUPE2E2/ })).not.toContainText('Elle seçildi');
  expect(vt.prepare('SELECT recete_no, grup FROM sgk_recete_gruplari ORDER BY recete_no').all().map((r) => [r.recete_no, r.grup])).toEqual([['GRUPE2E1', 'kan']]);
  await pencere.getByRole('button', { name: 'Kapat' }).click();
  await expect(page.locator('#sgk-panel')).toContainText('Kan ürünü');
});
