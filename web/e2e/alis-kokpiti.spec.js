/* global document, window */
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');
const { yerelGun } = require('../server/zaman');

// Kontrast, tema geçişinin ara renginde değil son renginde ölçülür.
test.use({ reducedMotion: 'reduce' });

test('MF sıfır ve belirsiz ayrımı, tarih, para biçimi ve eşleşmeyen tedarikçi kartı', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const id = Number(db.prepare(`INSERT INTO faturalar(sube_id,kaynak,durum,fatura_no,tarih,para_birimi,uyarilar)
    VALUES (1,'elle','kontrol','SENTETIK-BICIM',?,'TRY',?)`).run(yerelGun(), JSON.stringify(['2. satır (Sentetik belirsiz): MF belirsiz; mal fazlasını elle girin.'])).lastInsertRowid);
  for (const [sira, ad] of [[1, 'Sentetik sıfır'], [2, 'Sentetik belirsiz']]) {
    db.prepare(`INSERT INTO fatura_kalemleri(fatura_id,sira,urun_adi,miktar,mf,birim_fiyat,tutar,kdv_orani,kdv_tutari)
      VALUES (?,?,?,1,NULL,10,10,0,0)`).run(id, sira, ad);
  }
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#alis-kokpiti');
  const ilk = page.locator('#ak-ayrinti tbody tr').first();
  await expect(ilk.locator('td').nth(2)).toHaveText('0');
  await expect(ilk.locator('td').nth(3)).toHaveText('10,00 TL');
  await expect(page.locator('#ak-ayrinti tbody tr').nth(1).locator('td').nth(2)).toHaveText('? MF belirsiz');
  await expect(page.getByRole('heading', { name: 'Alış kokpiti', exact: true })).toHaveCount(1);
  await expect(page.locator('#ak-liste')).toContainText(yerelGun().split('-').reverse().join('.'));
  await expect(page.locator('#ak-sag > .card')).toContainText('eşleşmiyor');
  const baglanti = page.locator('#ak-sag').getByRole('link', { name: 'Faturada tedarikçiyi kontrol et' });
  await baglanti.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp('#faturalar\\?fatura=' + id));
});

// Bu dosyadaki ürün, miktar ve tutarlar yalnızca sentetik test girdileridir.
test('alış kokpiti: kampanya, mevcut sipariş akışı, klavye, telefon ve kontrast', async ({ page, eczam }) => {
  test.setTimeout(120000);
  const db = eczam.veritabani;
  const ted = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Sentetik Kokpit Deposu', '9900000019')").run().lastInsertRowid);
  const urun = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Sentetik Kokpit Ürünü', '9900000000019', 2, 3)").run().lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 0)').run(urun);
  const onceki = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, olusturma)
    VALUES (1, 'elle', 'onaylandi', 'Sentetik Kokpit Deposu', '9900000019', 'AK-ONCEKI', ?, '2020-01-01')`).run(yerelGun(-1)).lastInsertRowid);
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, mf, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari, ilac_id)
    VALUES (?, 1, 'Sentetik Kokpit Ürünü', '9900000000019', 10, 0, 'Adet', 2, 20, 0, 0, ?)`).run(onceki, urun);
  const mk = Number(db.prepare('INSERT INTO mal_kabulleri (sube_id, tedarikci_id, fatura_id, fatura_tarihi) VALUES (1, ?, ?, ?)').run(ted, onceki, yerelGun(-1)).lastInsertRowid);
  db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet) VALUES (?, ?, 10, 0, 2, 2)').run(mk, urun);
  db.prepare('UPDATE faturalar SET mal_kabul_id = ? WHERE id = ?').run(mk, onceki);
  const satis = Number(db.prepare("INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, tarih) VALUES (1, 90, 90, datetime('now', '-5 days'))").run().lastInsertRowid);
  db.prepare(`INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam)
    VALUES (?, ?, 'Sentetik Kokpit Ürünü', 30, 3, 2, 90)`).run(satis, urun);
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, kdv_haric, kdv, toplam, uyarilar)
    VALUES (1, 'elle', 'kontrol', 'Sentetik Kokpit Deposu', '9900000019', 'AK-BUGUN', ?, 30, 0, 30, ?)`)
    .run(yerelGun(), JSON.stringify(['1. satır (Sentetik Kokpit Ürünü): MF belirsiz; mal fazlasını elle girin.'])).lastInsertRowid);
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, mf, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari, ilac_id)
    VALUES (?, 1, 'Sentetik Kokpit Ürünü', '9900000000019', 10, 1, 'Adet', 3, 30, 0, 0, ?)`).run(id, urun);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#alis-kokpiti');
  const kokpit = page.locator('#alis-kokpiti');
  await expect(kokpit.locator('#ak-ayrinti')).toContainText('MF belirsiz');
  await expect(kokpit.locator('#ak-ayrinti')).toContainText('Onaydan önce kontrol listesi');
  await expect(kokpit.locator('#ak-liste')).toContainText('Karekod sayımı 0/11');
  await expect(kokpit.locator('#ak-ayrinti table')).toContainText('%');
  await expect(kokpit.locator('#ak-siparis')).toBeVisible();
  await expect(kokpit.locator('#ak-stok')).toBeDisabled();
  expect(await page.request.get(eczam.base + '/api/faturalar/' + id + '/mal-kabul-onizleme').then((r) => r.json()).then((r) => r.stoga_aktarilabilir)).toBe(false);
  expect(db.prepare('SELECT COUNT(*) AS n FROM siparisler WHERE tedarikci_id = ?').get(ted).n).toBe(0);

  await kokpit.getByRole('button', { name: 'Kampanya ekle', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(kokpit.locator('#ak-ad')).toBeFocused();
  await kokpit.locator('#ak-ad').fill('Sentetik MF koşulu');
  await kokpit.locator('#ak-baslangic').fill(yerelGun(-1));
  await kokpit.locator('#ak-bitis').fill(yerelGun(1));
  await kokpit.locator('#ak-baz_adet').fill('10');
  await kokpit.locator('#ak-mf_adet').fill('2');
  await kokpit.locator('[name="urun"]').check();
  await kokpit.getByRole('button', { name: 'Kampanyayı kaydet' }).click();
  await expect(kokpit.locator('#ak-kampanyalar')).toContainText('Sentetik MF koşulu');
  await expect(kokpit.locator('#ak-mf')).toContainText('1 adet eksik');
  await expect(kokpit.locator('#ak-mf')).toContainText('Koşul doğrulanmadı');
  await kokpit.getByRole('button', { name: 'Düzenle', exact: true }).click();
  const ad = 'Sentetik <img src=x onerror=alert(1)> & koşul';
  await kokpit.locator('#ak-ad').fill(ad);
  await kokpit.getByRole('button', { name: 'Kampanyayı kaydet' }).click();
  await expect(kokpit.locator('#ak-kampanyalar')).toContainText(ad);
  await expect(kokpit.locator('#ak-kampanyalar img')).toHaveCount(0);

  for (const tasarim of ['cam', 'klasik']) {
    for (const tema of ['light', 'dark']) {
      await page.evaluate(({ tema, tasarim }) => {
        localStorage.setItem('eczanem-tema', tema);
        localStorage.setItem('eczanem-tasarim', tasarim);
      }, { tema, tasarim });
      await page.reload();
      await expect(kokpit.locator('#ak-kampanyalar')).toContainText(ad);
      await expect(kokpit.locator('#ak-siparis')).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      const tasma = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(tasma).toBeLessThanOrEqual(1);
      await kokpit.getByRole('button', { name: 'Düzenle', exact: true }).click();
      await expect(kokpit.locator('#ak-ad')).toBeFocused();
      const kontrast = await new AxeBuilder({ page }).include('#alis-kokpiti').withRules(['color-contrast']).analyze();
      expect(kontrast.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }))).toEqual([]);
      await kokpit.getByRole('button', { name: 'Vazgeç', exact: true }).click();
    }
  }
  await kokpit.locator('#ak-siparis').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#os-olustur')).toBeVisible();
  await expect(page.locator('.os-ted')).toHaveValue(String(ted));
  await expect(page.locator('.os-adet')).toHaveCount(1);
  expect(db.prepare('SELECT COUNT(*) AS n FROM siparisler WHERE tedarikci_id = ?').get(ted).n).toBe(0);
  await page.locator('#os-olustur').click();
  await expect.poll(() => db.prepare('SELECT COUNT(*) AS n FROM siparisler WHERE tedarikci_id = ?').get(ted).n).toBe(1);
  await page.goto(eczam.base + '/#alis-kokpiti');
  await expect(kokpit.locator('#ak-kampanyalar')).toContainText(ad);
  await kokpit.getByRole('button', { name: 'Sonlandır', exact: true }).click();
  await page.locator('[data-uyari-onay]').click();
  await expect(kokpit.locator('#ak-kampanyalar')).toContainText('Bugün geçerli aktif kampanya yok');
  expect(db.prepare('SELECT aktif FROM tedarik_kampanyalari WHERE tedarikci_id = ?').get(ted).aktif).toBe(0);
  await kokpit.getByRole('link', { name: 'Faturayı aç', exact: true }).click();
  await expect(page.locator('#fa-form')).toBeVisible();
  expect(db.prepare('SELECT mal_kabul_id FROM faturalar WHERE id = ?').get(id).mal_kabul_id).toBe(null);
  const kontrol = await (await page.request.get(eczam.base + '/api/faturalar/' + id + '/kontrol')).json();
  const onay = await page.request.put(eczam.base + '/api/faturalar/' + id, { data: {
    onayla: true, otomatik_stok: false, kontrol_onay: kontrol.maddeler.filter((m) => m.sorun).map((m) => m.kod)
  } });
  expect(onay.status()).toBe(200);
  await page.goto(eczam.base + '/#alis-kokpiti');
  await expect(kokpit.locator('#ak-stok')).toBeEnabled();
  await kokpit.locator('#ak-stok').click();
  await expect(page).toHaveURL(/#mal-kabul/);
  await expect(page.locator('#ef-aktar')).toBeVisible();
  expect(db.prepare('SELECT mal_kabul_id FROM faturalar WHERE id = ?').get(id).mal_kabul_id).toBe(null);
  await page.goto(eczam.base + '/#alis-kokpiti');
  await kokpit.getByRole('button', { name: 'Mal kabul sayımını aç' }).click();
  await expect(page).toHaveURL(/#mal-kabul/);
  await expect(page.locator('#mk-ekle')).toBeVisible();
  expect(hatalar).toEqual([]);
});

test('sipariş listesi yenilenirken başka sayfaya geçilirse geç yanıt hata vermez, dönünce sipariş görünür', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const ted = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Sentetik Geç Yanıt Deposu')").run().lastInsertRowid);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#siparisler');
  await expect(page.locator('#oto-siparis-btn')).toBeVisible();
  let birak, geldi;
  const bekle = new Promise((resolve) => { birak = resolve; });
  const istek = new Promise((resolve) => { geldi = resolve; });
  await page.route('**/api/siparisler', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    geldi();
    await bekle;
    await route.continue();
  });
  db.prepare("INSERT INTO siparisler (tedarikci_id, sube_id, durum) VALUES (?, 1, 'beklemede')").run(ted);
  await page.evaluate(() => { window.Views.siparisler.render(document.getElementById('content')); });
  await istek;
  await page.evaluate(() => { window.location.hash = '#zam-gunu'; });
  await expect(page.getByRole('button', { name: 'Hesapla', exact: true })).toBeVisible();
  const yanit = page.waitForResponse((r) => r.url().endsWith('/api/siparisler'));
  birak();
  await yanit;
  await page.waitForTimeout(300);
  expect(hatalar).toEqual([]);
  await page.evaluate(() => { window.location.hash = '#siparisler'; });
  await expect(page.locator('#siparis-tbody')).toContainText('Sentetik Geç Yanıt Deposu');
});
