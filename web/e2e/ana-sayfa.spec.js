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
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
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
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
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
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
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
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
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

test('ana sayfadan hızlı satış: barkodla ürün eklenir, para üstü gerçek toplamla hesaplanır, ürünler kasadaki sepete geçer', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const urun = vt.prepare("SELECT i.id, i.ad, i.barkod, i.satis_fiyati FROM ilaclar i JOIN ilac_stok s ON s.ilac_id = i.id WHERE s.stok > 3 AND i.barkod IS NOT NULL AND i.receteli = 0 ORDER BY i.id LIMIT 2").all();
  expect(urun.length).toBe(2);
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  const ara = page.locator('#v15-urun-ara');
  // Barkod okutulur (Enter): dogrudan eklenir; ayni barkod ikinci kez adedi arttirir
  await ara.fill(urun[0].barkod);
  await ara.press('Enter');
  await expect(page.locator('#v15-hizli-sepet')).toContainText(urun[0].ad);
  await ara.fill(urun[0].barkod);
  await ara.press('Enter');
  await expect(page.locator('#v15-hizli-sepet')).toContainText('× 2');
  // Adla arama: sonuclardan secilir
  await ara.fill(urun[1].ad.slice(0, 6));
  await page.locator('.v15-urun', { hasText: urun[1].ad }).first().click();
  const toplam = Math.round((urun[0].satis_fiyati * 2 + urun[1].satis_fiyati) * 100) / 100;
  const tl = (n) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  await expect(page.locator('#v15-hizli-toplam')).toContainText(tl(toplam));
  await page.locator('#v15-hizli-alinan').fill(String(Math.ceil(toplam) + 100));
  await expect(page.locator('#v15-hizli-ustu')).toContainText(tl(Math.round((Math.ceil(toplam) + 100 - toplam) * 100) / 100));
  await page.locator('#v15-hizli-alinan').fill('1');
  await expect(page.locator('#v15-hizli-ustu')).toContainText('Eksik');
  // Kasaya aktar: sepet bu urunlerle acilir, liste temizlenir
  await page.locator('.v15-hizli-git').click();
  await expect(page).toHaveURL(/#satis/);
  const sepet = page.locator('#pos-sepet, .pos-sepet').first();
  await expect(page.locator('#pos-ara-toplam')).toHaveText(new RegExp(tl(toplam).replace('.', '\\.')));
  expect(await page.evaluate(() => globalThis.sessionStorage.getItem('eczam-satisa-ekle'))).toBeNull();
  expect(sepet).toBeTruthy();
});

test('ana sayfa: seçili satış için kullanım etiketi (F10) 4 bölmeli doz çizelgesiyle açılır', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const sid = Number(vt.prepare("INSERT INTO satislar (sube_id, kullanici_id, ara_toplam, toplam_tutar, odeme_tipi) VALUES (1, 1, 30, 30, 'nakit')").run().lastInsertRowid);
  vt.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, 1, 'PAROL 500 MG 20 TABLET', 1, 30, 1, 30)").run(sid);
  vt.prepare("UPDATE satis_kalemleri SET kullanim = '2x1 tok' WHERE satis_id = ?").run(sid);
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  await page.locator(`.v15-card[data-kid="satis-${sid}"]`).click();
  await page.locator('.v15-board h2').click(); // odak bir girdide olmasin
  await page.keyboard.press('F10');
  const modal = page.locator('.modal');
  await expect(modal).toContainText('Kullanım etiketleri');
  const etiket = modal.locator('.kullanim-etiket').first();
  await expect(etiket.locator('.ke-cizelge')).toBeVisible();
  await expect(etiket.locator('.ke-bolme.dolu')).toHaveCount(2);
  await expect(etiket).toContainText('SABAH');
  await expect(etiket).toContainText('GECE');
  // Cizelge kapatilabilir
  await modal.locator('#ke-cizelge').uncheck();
  await expect(etiket.locator('.ke-cizelge')).toHaveCount(0);
});

test('kasada nakit ödemede alınan tutardan para üstü hesaplanır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  await expect(page.locator('#pos-nakit')).toBeHidden(); // sepet bos
  await page.locator('#pos-arama').fill('Parol 500');
  await page.locator('.pos-urun-sec').filter({ hasText: /Parol 500mg/ }).first().click();
  await expect(page.locator('#sepet-liste')).toContainText(/Parol 500mg/);
  await expect(page.locator('#sepet-toplam')).not.toHaveText('0,00 TL');
  await expect(page.locator('#pos-nakit')).toBeVisible();
  const toplam = Number((await page.locator('#sepet-toplam').innerText()).replace(/[^\d,]/g, '').replace(',', '.'));
  await page.locator('#pos-nakit-alinan').fill('100');
  const ustu = (100 - toplam).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  await expect(page.locator('#pos-para-ustu')).toContainText(`Para üstü: ${ustu}`);
  await page.locator('#pos-nakit-alinan').fill('1');
  await expect(page.locator('#pos-para-ustu')).toContainText('Eksik');
  await page.locator('[data-odeme-sec="kredi_karti"]').click();
  await expect(page.locator('#pos-nakit')).toBeHidden();
});

test('açık emanet: ana sayfa kartından ve Emanet Defteri\'nden tek tıkla WhatsApp / SMS hazır metinle açılır', async ({ page, eczam }) => {
  const id = Number(eczam.veritabani.prepare(`INSERT INTO emanetler (sube_id, yon, karsi_eczane, telefon, ilac_id, adet)
    VALUES (1, 'verilen', 'Deniz Eczanesi', '0532 111 22 33', 1, 2)`).run().lastInsertRowid);
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  await page.locator(`.v15-card[data-kid="emanet-${id}"]`).click();
  const panel = page.locator('#v15-ins');
  await expect(panel.locator('a[href^="https://wa.me/905321112233?text="]')).toHaveCount(1);
  await expect(panel.locator('a[href^="sms:+905321112233?body="]')).toHaveCount(1);
  const href = await panel.locator('a[href^="https://wa.me/"]').getAttribute('href');
  expect(decodeURIComponent(href)).toContain('emanet aldığınız 2 adet');
  await page.goto(eczam.base + '/#emanetler');
  await expect(page.locator('#content a[href^="https://wa.me/905321112233"]')).toHaveCount(1);
  await expect(page.locator('#content a[href^="sms:+905321112233"]')).toHaveCount(1);
});

test('kasada SKT\'si daha yakın parti varken başka partinin kutusu okutulursa sorulur', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const id = Number(vt.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('FEFO DENEME TABLET', '8699000000012', 5, 10)").run().lastInsertRowid);
  vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 10)').run(id);
  vt.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, 1, 'YAKIN1', date('now', '+60 days'), 5, 5)").run(id);
  vt.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, 1, 'UZAK9', '2029-06-30', 5, 5)").run(id);
  const GS = '\x1d';
  const kod = (seri) => `0108699000000012${'21' + seri}${GS}17290630${GS}10UZAK9`;
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  const onay = page.getByRole('alertdialog', { name: 'Onay' });
  await page.locator('#pos-arama').fill(kod('S1'));
  await page.locator('#pos-arama').press('Enter');
  await expect(onay).toContainText('YAKIN1');
  await onay.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(page.locator('#sepet-liste')).not.toContainText('FEFO DENEME');
  await page.locator('#pos-arama').fill(kod('S2'));
  await page.locator('#pos-arama').press('Enter');
  await onay.getByRole('button', { name: 'Tamam' }).click();
  await expect(page.locator('#sepet-liste')).toContainText('FEFO DENEME');
});

test('ana sayfa: SGK A/B/C şeridi yöneticide kayıtlara göre görünür; C sayılmaz, kasiyer görmez', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const satis = (no, tutar) => {
    const id = Number(vt.prepare("INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, odeme_tipi, recete_no) VALUES (1, ?, ?, 'sgk', ?)").run(tutar, tutar, no).lastInsertRowid);
    vt.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, 1, 'X', 1, ?, 1, ?)").run(id, tutar, tutar);
  };
  satis('E2ESGKA', 120);
  vt.prepare(`INSERT INTO recete_kontrolleri (sube_id, recete_no, rapor) VALUES (1, 'E2ESGKA', '{"var":true}')`).run();
  satis('E2ESGKB', 30);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  const serit = page.locator('.v15-sgk');
  await expect(serit).toContainText('SGK reçete grupları');
  await expect(serit.locator('.v15-fg').first()).toContainText('A 1 · 120,00');
  await expect(serit.locator('.v15-fg').first()).toContainText('B 1 · 30,00');
  await expect(serit.locator('.v15-fg').first()).toContainText('C —');
  await expect(serit).toContainText('kayıtlara göre (Medula değil)');

  await page.goto('about:blank'); // ayni adrese gitmek sayfayi yeniden yuklemez
  const istekler = [];
  page.on('request', (r) => istekler.push(r.url()));
  const sifre = 'AbcSgk-kasiyer-7x!';
  const { hash, salt } = hashPassword(sifre);
  vt.prepare("UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0 WHERE kullanici_adi = 'kasiyer'").run(hash, salt);
  await page.request.post(eczam.base + '/api/auth/logout');
  await page.request.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: 'kasiyer', sifre } });
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  await expect(page.locator('.v15-board')).toBeVisible();
  await expect(page.locator('.v15-sgk')).toHaveCount(0);
  expect(istekler.filter((u) => u.includes('sgk-gruplari'))).toEqual([]);
});
