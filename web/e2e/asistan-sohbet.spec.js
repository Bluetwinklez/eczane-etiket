// Asistan günlük soruları gerçek sunucuda yanıtlar; yapay zekâ hizmeti sahtedir, dış istek yapılmaz.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');
// Erişilebilirlik denetimi yerleşmiş ekranda yapılır; soluktan belirme sırasında ölçülen kontrast gerçek değildir.
test.use({ reducedMotion: 'reduce' });
const app = require('../server/app');

const AD = 'Yapay zekâ asistanı';
const ac = (page) => page.getByRole('button', { name: AD, exact: true });
const panel = (page) => page.getByRole('dialog', { name: AD, exact: true });
const YERELDE_YOK = 'Vitrin düzeni için önerin nedir';

function urunEkle(eczam) {
  const db = eczam.veritabani;
  const id = db.prepare("INSERT INTO ilaclar(ad, satis_fiyati, kritik_stok) VALUES ('Mavilin Tablet 20', 41.5, 5)").run().lastInsertRowid;
  db.prepare('INSERT INTO ilac_stok(ilac_id, sube_id, stok) VALUES (?, 1, 12)').run(id);
}
async function pencereAc(page, eczam) {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await ac(page).click();
  return panel(page);
}
async function yaz(kutu, metin) {
  await kutu.getByRole('textbox', { name: 'Mesajınız' }).fill(metin);
  await kutu.getByRole('textbox', { name: 'Mesajınız' }).press('Enter');
}
const erisilebilir = async (page, secici) => {
  const { violations } = await new AxeBuilder({ page }).include(secici).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join()}`)).toEqual([]);
};

test.afterEach(() => { delete app.locals.asistanIstemcisi; });

test('“?” düğme verir, düğme klavyeyle yanıtlanır, takip sorusu aynı ürünü anlar', async ({ page, eczam }) => {
  urunEkle(eczam);
  const kutu = await pencereAc(page, eczam);
  const mesajlar = kutu.getByRole('log');
  await expect(kutu.getByRole('group', { name: 'Örnek sorular' }).getByRole('button')).toHaveCount(3);
  await yaz(kutu, '?');
  await expect(kutu.getByRole('group', { name: 'Örnek sorular' })).toBeHidden();
  const secenekler = mesajlar.getByRole('group', { name: 'Seçenekler' });
  await expect(secenekler.getByRole('button')).toHaveCount(5);
  await expect(mesajlar).not.toContainText('Şu komutları kullanabilirsiniz');
  await secenekler.getByRole('button', { name: 'Bugün kaç satış yaptık?' }).focus();
  await page.keyboard.press('Enter');
  await expect(mesajlar.getByText(/Satış sayısı: \d/)).toBeVisible();
  await expect(mesajlar.getByText('Bu bilgisayar').first()).toBeVisible();

  await yaz(kutu, 'mavilin var mı');
  await expect(mesajlar.getByText('Mavilin Tablet 20: stokta 12 adet var. Satış fiyatı 41,50 TL.')).toBeVisible();
  await yaz(kutu, 'fiyatı ne?');
  await expect(mesajlar.getByText(/^Mavilin Tablet 20: satış fiyatı 41,50 TL/)).toBeVisible();
  await yaz(kutu, 'mavlin var mı');
  await mesajlar.getByRole('button', { name: 'Mavilin Tablet 20' }).click();
  await expect(mesajlar.getByText('Mavilin Tablet 20: stokta 12 adet var. Satış fiyatı 41,50 TL.')).toHaveCount(2);
});

test('serbest sohbet penceresi neyin gönderildiğini söyler; vazgeçilirse kapalı kalır, açılınca kaynak görünür', async ({ page, eczam }) => {
  const giden = [];
  app.locals.asistanIstemcisi = { beta: { messages: { toolRunner: async (p) => {
    giden.push(p.messages);
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Güneş ürünlerini öne alabilirsiniz.' }] };
  } } } };
  await girisYap(page.request, eczam);
  // Varsayılan açıktır; kapalıyken neyin söylendiği de sınanır
  await page.request.put(eczam.base + '/api/asistan/serbest-sohbet', { data: { acik: false } });
  let kutu = await pencereAc(page, eczam);
  await yaz(kutu, YERELDE_YOK);
  await expect(kutu.getByRole('log')).toContainText('“Serbest sohbet” bölümünden açılır');
  expect(giden).toHaveLength(0);
  await kutu.getByRole('button', { name: 'Kapat', exact: true }).click();

  await page.goto(eczam.base + '/#sistem');
  await page.getByRole('link', { name: 'Yapay zekâ', exact: true }).click();
  const izin = page.getByRole('checkbox', { name: 'Serbest sohbet: sorular yapay zekâ hizmetine gönderilsin' });
  await expect(izin).not.toBeChecked();
  await izin.focus();
  await page.keyboard.press('Space');
  const soru = page.getByRole('alertdialog').filter({ hasText: 'Serbest sohbet açılsın mı?' });
  await expect(soru).toContainText('Gönderilmez: reçete ve hastalık bilgisi');
  await expect(soru).toContainText('kayıtlı olmayan bir ad tanınmayabilir');
  await soru.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(izin).not.toBeChecked();
  await izin.click();
  await soru.getByRole('button', { name: 'Serbest sohbeti aç' }).click();
  await expect(page.locator('#asistan-serbest-durum')).toContainText('Serbest sohbet açık (');
  await expect(izin).toBeChecked();
  await erisilebilir(page, '#asistan-serbest-kart');

  await ac(page).click();
  kutu = panel(page);
  await expect(kutu.getByRole('status').first()).toContainText('Hasta bilgisi yazmayın');
  await yaz(kutu, YERELDE_YOK);
  await expect(kutu.getByText('Güneş ürünlerini öne alabilirsiniz.')).toBeVisible();
  await expect(kutu.getByText('Yapay zekâ hizmeti', { exact: false }).last()).toBeVisible();
  // Açılmadan önce yazılmış soru geçmişle birlikte gitmez.
  expect(giden).toEqual([[{ role: 'user', content: YERELDE_YOK }]]);
  await yaz(kutu, 'hastam için vitrin öner');
  await expect(kutu.getByRole('log')).toContainText('Hasta, müşteri ve reçete bilgilerini burada gösteremem');
  await kutu.getByRole('button', { name: 'Kapat', exact: true }).click();
  await izin.click();
  await expect(page.locator('#asistan-serbest-durum')).toContainText('Serbest sohbet kapalı');
  await ac(page).click();
  await yaz(kutu, YERELDE_YOK);
  await expect(kutu.getByRole('log')).toContainText('kesin bir karşılık bulamadım');
  expect(giden).toHaveLength(1);
});

for (const [width, height] of [[1024, 768], [1280, 720]]) {
  test(`${width} pikselde uzun yanıt kayar, yazma alanı ve Hızlı satış düğmesi kapanmaz`, async ({ page, eczam }) => {
    const ekle = eczam.veritabani.prepare("INSERT INTO ilaclar(ad, satis_fiyati, kritik_stok) VALUES (?, 10, 5)");
    for (let i = 0; i < 15; i++) ekle.run(`Uzunadli Deneme Ürün Tablet ${i}`);
    await page.setViewportSize({ width, height });
    const kutu = await pencereAc(page, eczam);
    await yaz(kutu, 'uzunadli var mı');
    const tablo = kutu.getByRole('region', { name: 'Yanıt tablosu' });
    await expect(tablo.getByRole('row')).toHaveCount(11);
    const log = kutu.getByRole('log');
    const olcu = await log.evaluate((el) => ({ kayar: el.scrollHeight > el.clientHeight, yatay: el.scrollWidth - el.clientWidth,
      ust: el.lastElementChild.getBoundingClientRect().top - el.getBoundingClientRect().top }));
    expect(olcu.kayar).toBe(true);
    expect(olcu.yatay).toBeLessThanOrEqual(1);
    // Yanıt başından görünür.
    expect(olcu.ust).toBeGreaterThanOrEqual(-1);
    expect(olcu.ust).toBeLessThan(40);
    const pencere = await kutu.boundingBox();
    const alan = await kutu.getByRole('textbox').boundingBox();
    expect(alan.y + alan.height).toBeLessThanOrEqual(pencere.y + pencere.height);
    expect(pencere.y).toBeGreaterThanOrEqual(0);
    // Üstte duran öğe gerçekten bu denetimler mi?
    const ustte = (secici) => page.locator(secici).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(globalThis.document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    });
    expect(await ustte('#asistan-metin')).toBe(true);
    expect(await ustte('#asistan-gonder')).toBe(true);
    // Hızlı satış üst şerittedir; asistan penceresi onu kapatmaz.
    const hizliSatis = '#nav-hizli-satis';
    await expect(page.locator(hizliSatis)).toBeVisible();
    expect(await ustte(hizliSatis)).toBe(true);
    await erisilebilir(page, '#asistan-pencere');
  });
}

test('telefonda 390 pikselde “?” düğme verir, yanlış yazılan ürün ve takip sorusu anlaşılır', async ({ page, eczam }) => {
  urunEkle(eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/asistan');
  const alan = page.locator('#ai-metin');
  const sor = async (metin) => { await alan.fill(metin); await page.locator('.ai-gonder').click(); };
  await sor('?');
  // "Yazıyor" balonu da .balon.asistan sınıfındadır; düğmeler ancak cevap gelince sayılır
  await expect(page.locator('.balon.asistan.yaziyor')).toHaveCount(0);
  await expect(page.locator('.balon.asistan:not(.yaziyor)')).toHaveCount(1);
  expect(await page.locator('.balon.asistan button').count()).toBeGreaterThanOrEqual(2);
  await sor('mavlin var mı');
  await page.locator('.balon.asistan').last().getByRole('button', { name: 'Mavilin Tablet 20' }).click();
  await expect(page.locator('.ai-yanit').last()).toContainText('stokta 12 adet var');
  await sor('miadı?');
  await expect(page.locator('.ai-yanit').last()).toContainText('Mavilin Tablet 20: stokta son kullanma tarihi girilmiş parti yok');
  await sor('bugün ne kadar sattık');
  await expect(page.locator('.ai-yanit').last()).toContainText(/Satış sayısı: \d/);
  await sor('miadı yaklaşan ilaçlar');
  await expect(page.locator('.ai-yanit').last()).toContainText(/miadı/i);
  await sor('hangi faturaların vadesi geldi');
  await expect(page.locator('.ai-yanit').last()).toContainText('Vadesi gelen ödenmemiş faturalar');
  await sor(YERELDE_YOK);
  await expect(page.locator('.ai-yanit').last()).toContainText('kesin bir karşılık bulamadım');
  const tasma = await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth);
  expect(tasma).toBeLessThanOrEqual(0);
  const [yazma, gezinme, sohbet] = await Promise.all(['.ai-kutu', '#alt-gezinme', '#ai-sohbet'].map((s) => page.locator(s).boundingBox()));
  expect(yazma.y + yazma.height).toBeLessThanOrEqual(gezinme.y);
  expect(sohbet.y + sohbet.height).toBeLessThanOrEqual(yazma.y + 1);
  await erisilebilir(page, '.ai-ekran');
});
