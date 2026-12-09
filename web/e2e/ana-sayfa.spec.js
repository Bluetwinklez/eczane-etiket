/* global document, location, KeyboardEvent -- page.evaluate icindeki kod tarayicida calisir */
// Ana sayfa (banko tahtasi): satis karti gercek alanlari gosterir, Medula/ITS kapaliyken "bagli" yazmaz,
// kisayollar yalnizca ana sayfada calisir ve F5 (yenile) yakalanmaz; kasiyer yetkisi olmayan istegi atmaz.
const { test, expect, girisYap } = require('./yardimcilar');
const { hashPassword } = require('../server/db');

async function rolIleGir(page, eczam, rol) {
  const sifre = 'AnaSayfa-' + rol + '-7x!';
  const { hash, salt } = hashPassword(sifre);
  eczam.veritabani.prepare('UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0 WHERE kullanici_adi = ?').run(hash, salt, rol);
  const yanit = await page.request.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: rol, sifre } });
  expect(yanit.status()).toBe(200);
}

const tusBas = (page, key) => page.evaluate((k) => {
  const olay = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  document.body.dispatchEvent(olay);
  return olay.defaultPrevented;
}, key);

test('ana sayfa: satis karti gercek tutar, kalem, odeme, yerel saat ve satanin bas harflerini gosterir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const vt = eczam.veritabani;
  const satan = vt.prepare("SELECT id, ad_soyad FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get();
  vt.prepare("UPDATE kullanicilar SET ad_soyad = 'Zeynep Yılmaz' WHERE id = ?").run(satan.id);
  const sid = Number(vt.prepare(`INSERT INTO satislar (sube_id, kullanici_id, ara_toplam, toplam_tutar, odeme_tipi, tarih)
    VALUES (1, ?, 85.3, 85.3, 'kredi_karti', '2026-12-08 21:05:00')`).run(satan.id).lastInsertRowid);
  for (const [ad, tutar] of [['E2E KALEM A', 40], ['E2E KALEM B', 45.3]]) {
    vt.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, 1, ?, 1, ?, 1, ?)').run(sid, ad, tutar, tutar);
  }

  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(eczam.base + '/#anasayfa');
  const kart = page.locator(`.v15-card[data-kid="satis-${sid}"]`);
  await expect(kart).toContainText('2 kalem · Kart');
  const yerelSaat = await page.evaluate(() => {
    const d = new Date('2026-12-08T21:05:00Z');
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });
  await expect(kart.locator('.v15-time')).toContainText(yerelSaat);
  await expect(kart.locator('.v15-asgn')).toHaveText('ZY');
  await kart.click();
  const panel = page.locator('#v15-ins');
  await expect(panel).toContainText('85,30');
  await expect(panel).toContainText('Satan: Zeynep Yılmaz');
  await expect(panel).toContainText('Kart');
  // Tamamlanmis satista sus odeme dugmeleri ve para ustu kutusu yok
  await expect(panel.locator('.v15-psb, #v15-alinan')).toHaveCount(0);

  // Gunun ozeti ve Yapilacaklar geri geldi
  await expect(page.locator('.v15-ozet')).toContainText('Bugünkü ciro');
  await expect(page.locator('.v15-ozet')).toContainText('Aylık hedef');
  await expect(page.locator('.v15-ozet')).toContainText('Stok uyarıları');
  await expect(page.locator('.v15-ozet')).toContainText('Yapılacaklar');
  expect(hatalar).toEqual([]);
});

test('ana sayfa: Medula ve ITS kapaliyken "bagli" yazmaz; sahte etiket ve calismayan baglanti yok', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  const serit = page.locator('.v15-footer .v15-kamu');
  await expect(serit).toContainText('Medula: kapalı');
  await expect(serit).toContainText('İTS: kapalı');
  await expect(serit.locator('.sb-nokta')).toHaveClass(/gri/);
  // Sol menu ayni kaynaktan beslenir
  await expect(page.locator('#sb-kamu-durum')).toHaveText(await serit.locator('b').innerText());
  const metin = await page.locator('#content').innerText();
  expect(metin).not.toMatch(/bağlı/i);
  expect(metin).not.toMatch(/#İTS|ÖKC|doğrulandı|Termal etiket hazır|Stok durumu güncel/);
  await expect(page.locator('a[href="#kullanim-etiketleri"]')).toHaveCount(0);
  await expect(page.locator('.v15-f12')).toHaveText(/Satışa git/);

  // Deneme modunda "deneme modu" yazar (canli degil)
  eczam.veritabani.prepare("INSERT OR REPLACE INTO ayarlar (anahtar, deger) VALUES ('kamu:medula:1', ?)").run(JSON.stringify({ mod: 'deneme' }));
  await page.reload();
  await expect(page.locator('.v15-footer .v15-kamu')).toContainText('Medula: deneme modu');
});

test('ana sayfa kisayollari: F5 yakalanmaz, F3 yalnizca ana sayfada calisir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await expect(page.locator('.v15-board')).toBeVisible();
  expect(await tusBas(page, 'F5')).toBe(false);
  expect(await tusBas(page, 'F10')).toBe(false);
  expect(await tusBas(page, 'F3')).toBe(true);
  await expect(page).toHaveURL(/#recete-kontrol$/);
  // Baska sayfada F6 ana sayfa kisayolu olarak calismaz
  expect(await tusBas(page, 'F6')).toBe(false);
  expect(await page.evaluate(() => location.hash)).toBe('#recete-kontrol');
});

test('kasiyer ana sayfada yetkisi olmayan istegi atmaz, Emanet ve Mal Kabul baglantilarini gormez', async ({ page, eczam }) => {
  const istekler = [];
  const hatalar = [];
  page.on('response', (r) => {
    if (r.url().includes('/api/')) istekler.push(r.url());
    if (r.url().includes('/api/') && r.status() >= 400) hatalar.push(`${r.status()} ${r.url()}`);
  });
  await rolIleGir(page, eczam, 'kasiyer');
  await page.goto(eczam.base + '/#anasayfa');
  await expect(page.locator('.v15-board')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(hatalar).toEqual([]);
  expect(istekler.filter((u) => /\/api\/(emanetler|faturalar|kamu|stok-analizi|mal-kabul)/.test(u))).toEqual([]);
  for (const href of ['#emanetler', '#mal-kabul', '#faturalar', '#its', '#depo-iade']) {
    await expect(page.locator(`#content a[href="${href}"]`)).toHaveCount(0);
  }
  // Kasiyer F4 ile faturalara gitmez
  expect(await tusBas(page, 'F4')).toBe(false);
  await expect(page.locator('#sb-kamu-satir')).toBeHidden();
});
