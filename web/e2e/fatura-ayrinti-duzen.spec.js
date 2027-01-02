/* global document, innerHeight, innerWidth, window -- page.evaluate tarayıcıda çalışır */
// Fatura ayrıntısı tek ekranda çalışılır: künye, satırlar ve kaydetme düğmesi kaydırmadan görünür;
// uyarılar tek listede düz cümledir ve satırına götürür. Liste 1366×768'de en az on satır gösterir.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap, kutuDegeri, menudenTikla } = require('./yardimcilar');

async function faturaKur(page, eczam, { resimli = false } = {}) {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  let id;
  if (resimli) {
    // Giriş sayfası açık oturumda kendiliğinden yönlenir; resim boş sayfada çizilir
    await page.goto('about:blank');
    const sayfa = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 600; c.height = 850;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 600, 850);
      g.fillStyle = '#111'; g.font = '20px sans-serif'; g.fillText('DENEME DEPO', 40, 60);
      return c.toDataURL('image/jpeg', 0.8);
    });
    const r = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar: [sayfa], oku: false } });
    expect(r.ok(), await r.text()).toBeTruthy();
    id = (await r.json()).id;
  } else id = (await (await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} })).json()).id;
  const urunler = db.prepare('SELECT ad, barkod, alis_fiyati FROM ilaclar ORDER BY id LIMIT 9').all();
  const kalemler = urunler.map((u, i) => ({ urun_adi: u.ad, barkod: u.barkod, miktar: 10, birim: 'NIU', birim_fiyat: i === 1 ? 140 : u.alis_fiyati || 20, kdv_orani: i === 5 ? 18 : 10 }));
  kalemler.push({ urun_adi: 'ZZDENEME KREM 50 G', barkod: '', miktar: 1, birim: 'NIU', birim_fiyat: 20, kdv_orani: 10 });
  for (const k of kalemler) {
    k.tutar = Math.round(k.miktar * k.birim_fiyat * 100) / 100;
    k.kdv_tutari = Math.round(k.tutar * k.kdv_orani) / 100;
  }
  const f = await (await page.request.get(`${eczam.base}/api/faturalar/${id}`)).json();
  const r = await page.request.put(`${eczam.base}/api/faturalar/${id}`, {
    data: { tedarikci_ad: 'Deneme Ecza Deposu', fatura_no: 'AY-1', tarih: '2026-12-08', vade_tarihi: '2026-12-01', kdv_haric: 5000, kdv: 500, toplam: 5500, kalemler, revizyon: f.revizyon }
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  return id;
}

const gorunurMu = (page, secici) => page.locator(secici).evaluate((el) => {
  const r = el.getBoundingClientRect();
  return r.top >= 0 && r.bottom <= innerHeight && r.height > 0 && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
});

for (const resimli of [false, true]) test(`fatura ayrıntısı 1366×768: künye, en az altı satır ve onay düğmesi kaydırmadan görünür (${resimli ? 'belgeli' : 'belgesiz'})`, async ({ page, eczam }) => {
  const id = await faturaKur(page, eczam, { resimli });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(page.locator('#fa-kontrol [data-kontrol]').first()).toBeAttached();
  for (const s of ['[name=tedarikci_ad]', '[name=fatura_no]', '[name=tarih]', '[name=toplam]', '#fa-onayla']) await expect.poll(() => gorunurMu(page, `#fa-form ${s}`), s).toBe(true);
  const satir = await page.evaluate(() => {
    const alt = document.querySelector('.fa-kaydet-cubuk').getBoundingClientRect().top;
    return [...document.querySelectorAll('#fa-kalemler tbody tr')].filter((tr) => { const r = tr.getBoundingClientRect(); return r.top >= 0 && r.bottom <= alt; }).length;
  });
  expect(satir).toBeGreaterThanOrEqual(6);
  // Satır tablosu yana kaymaz; belge varsa satırların yanındadır
  expect(await page.locator('.tablo-kaydir:has(#fa-kalemler)').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  if (resimli) expect(await gorunurMu(page, '.fa-onizleme-alan')).toBe(true);
  // Kural kodu ve emoji yazmaz
  const metin = await page.locator('#content').innerText();
  expect(metin).not.toMatch(/[A-ZÇĞİÖŞÜ]{2,}_[A-ZÇĞİÖŞÜ]{2,}/);
  expect(metin).not.toMatch(/\p{Extended_Pictographic}/u);
});

test('kontrol listesi: her uyarı düz cümledir, satırına ya da alanına götürür; işaretlenmeden onaylanmaz', async ({ page, eczam }) => {
  const id = await faturaKur(page, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  const liste = page.locator('#fa-kontrol');
  await liste.locator('.fa-satira-git', { hasText: 'KDV %18' }).click();
  await expect(page.locator('#fa-kalemler tbody tr').nth(5).locator('[data-a=urun_adi]')).toBeFocused();
  // Kapalı bölümdeki alan açılarak odaklanır
  await liste.locator('.fa-satira-git', { hasText: 'Vade tarihi' }).click();
  await expect(page.locator('#fa-form [name=vade_tarihi]')).toBeFocused();
  await expect(liste).toContainText('Alış fiyatı değişen ürün var (KDV dahil)');
  await expect(page.locator('#fa-onayla')).toBeDisabled();
  await page.locator('#fa-onay-bekleyen').click();
  await expect(liste.locator('[data-kontrol]:not(:checked)').first()).toBeFocused();
  for (const kutu of await liste.locator('[data-kontrol]:not(:disabled)').all()) await kutu.check();
  await expect(page.locator('#fa-onayla')).toBeEnabled();
  await expect(page.locator('#fa-onay-bekleyen')).toBeHidden();
});

test('para alanları 1.400,00 yazar; dokunulmayan değer ve e-Fatura birim kodu kayda aynen gider', async ({ page, eczam }) => {
  const id = await faturaKur(page, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  const satir = page.locator('#fa-kalemler tbody tr').nth(1);
  await expect(satir.locator('[data-a=tutar]')).toHaveValue('1.400,00');
  await expect(satir.locator('[data-a=birim_fiyat]')).toHaveValue('140,00');
  await expect(satir.locator('[data-a=birim]')).toHaveValue('ADET');
  await expect(page.locator('#fa-form [name=toplam]')).toHaveValue('5.500,00');
  await kutuDegeri(satir.locator('[data-a=tutar]'), '1400');
  const oku = () => eczam.veritabani.prepare('SELECT urun_adi, miktar, birim, birim_fiyat, kdv_orani, kdv_tutari, tutar FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(id);
  const once = oku();
  const yanit = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(`/api/faturalar/${id}`));
  await page.locator('#fa-form button[type=submit]').first().click();
  expect((await yanit).status()).toBe(200);
  expect(oku()).toEqual(once);
  expect(once[1].birim).toBe('NIU');
});

test('eşleşmeyen satır: "Ürün seç" katalogda arar ya da yeni ürün açıp satıra bağlar', async ({ page, eczam }) => {
  const id = await faturaKur(page, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  const satir = page.locator('#fa-kalemler tbody tr').nth(9);
  await satir.getByRole('button', { name: 'Ürün seç' }).click();
  await expect(page.locator('#fa-us-liste')).toContainText('Katalogda bulunamadı');
  await page.locator('#fa-us-yeni > summary').click();
  await page.locator('#fa-us-satis').fill('45,50');
  await page.locator('#fa-us-form button[type=submit]').click();
  await expect.poll(() => eczam.veritabani.prepare('SELECT i.ad, i.satis_fiyati FROM fatura_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id WHERE k.fatura_id = ? AND k.sira = 10').get(id)).toEqual({ ad: 'ZZDENEME KREM 50 G', satis_fiyati: 45.5 });
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.locator('#fa-kalemler [data-urun-sec]')).toHaveCount(0);
});

for (const tema of ['light', 'dark']) test(`fatura ayrıntısı kontrastı ${tema} temada geçer; 390 pikselde taşma yok, satırlar ilk ekranda`, async ({ page, eczam }) => {
  await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('eczanem-tema', 'sistem'));
  const id = await faturaKur(page, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(page.locator('#fa-kontrol [data-kontrol]').first()).toBeAttached();
  const sonuc = await new AxeBuilder({ page }).include('#content').withRules(['color-contrast', 'label', 'button-name', 'aria-allowed-attr', 'nested-interactive']).analyze();
  expect(sonuc.violations.map((v) => [v.id, v.nodes.map((n) => n.target.join(' '))])).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(await gorunurMu(page, '#fa-kalemler tbody tr:first-child [data-a=urun_adi]')).toBe(true);
});

test('fatura listesi 1366×768: en az on satır görünür; ekleme yolları ve görünümler en çok iki tıklamadır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const ekle = eczam.veritabani.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam) VALUES (1, 'elle', 'okundu', 'Deneme Deposu', ?, date('now', '+3 hours'), 110)");
  for (let i = 1; i <= 14; i++) ekle.run(`LS-${i}`);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#faturalar');
  const satirlar = page.locator('#fa-liste-kart tbody tr');
  await expect(satirlar.first()).toBeVisible();
  expect(await satirlar.evaluateAll((s) => s.filter((tr) => tr.getBoundingClientRect().bottom <= innerHeight).length)).toBeGreaterThanOrEqual(10);
  // Durum çipleri ve "Görünüm" aynı sıradadır
  const [cip, gorunum] = await Promise.all(['.fa-durum-cipleri', '#fa-gorunum'].map((s) => page.locator(s).boundingBox()));
  expect(Math.abs(cip.y + cip.height / 2 - gorunum.y - gorunum.height / 2)).toBeLessThan(4);
  for (const [menu, en_az] of [['#fa-ekle', 6], ['#fa-gorunum', 4]]) {
    await page.locator(`${menu} > summary`).click();
    const ogeler = page.locator(`${menu} .satir-menu-liste button:visible`);
    await expect.poll(() => ogeler.count(), menu).toBeGreaterThanOrEqual(en_az);
    for (const o of await ogeler.all()) expect(await o.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), await o.innerText()).toBe(true);
    await page.keyboard.press('Escape');
  }
  await menudenTikla(page.locator('#fa-elle'));
  await expect(page.locator('#fa-form')).toBeVisible();
});

test('ürün adı kesilmez: 1366 ve 390 pikselde tamamı okunur, kutuya girince düzenlenir ve geri alınır', async ({ page, eczam }) => {
  const id = await faturaKur(page, eczam);
  const uzun = 'DENEMELİK UZUN ADLI AĞIZDAN SÜSPANSİYON HAZIRLAMAK İÇİN KURU TOZ 400/57 MG 100 ML';
  eczam.veritabani.prepare('UPDATE fatura_kalemleri SET urun_adi = ? WHERE fatura_id = ? AND sira = 10').run(uzun, id);
  for (const [width, height] of [[1366, 768], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto('about:blank');
    await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
    await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(10);
    const adlar = await page.locator('#fa-kalemler .fa-ad').evaluateAll((l) => l.map((k) => {
      const y = k.querySelector('.fa-ad-yazi');
      const aralik = document.createRange();
      aralik.selectNodeContents(y);
      const [yazi, kutu] = [aralik.getBoundingClientRect(), k.getBoundingClientRect()];
      return { ad: y.textContent, deger: k.querySelector('input').value, sigar: yazi.right <= kutu.right + 1 && yazi.bottom <= kutu.bottom + 1, satir: Math.round(yazi.height / 17.5) };
    }));
    for (const a of adlar) {
      expect(a.ad).toBe(a.deger);
      expect(a.sigar, `${width}: ${a.ad}`).toBe(true);
      if (a.ad !== uzun) expect(a.satir, `${width}: ${a.ad}`).toBeLessThanOrEqual(2);
    }
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  const ad = page.locator('#fa-kalemler tbody tr').first().locator('[data-a=urun_adi]');
  const eski = await ad.inputValue();
  await ad.click();
  await expect(page.locator('#fa-kalemler .fa-ad-yazi').first()).toBeHidden();
  await ad.fill('YENİ AD 20 TABLET');
  await ad.press('Tab');
  await expect(page.locator('#fa-kalemler .fa-ad-yazi').first()).toHaveText('YENİ AD 20 TABLET');
  await page.locator('#fa-satir-araclari > summary').click();
  await page.locator('#fa-tablo-geri').click();
  await expect(page.locator('#fa-kalemler .fa-ad-yazi').first()).toHaveText(eski);
});

test('390×844: altta tek kaydetme satırı sabit, en az dört ürün satırı görünür; satır araçları tek menüde çalışır', async ({ page, eczam }) => {
  const id = await faturaKur(page, eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(page.locator('#fa-kontrol [data-kontrol]').first()).toBeAttached();
  await page.locator('.fa-tablo-araclar').evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - document.querySelector('.ust-nav').getBoundingClientRect().bottom));
  const olcu = await page.evaluate(() => {
    const cubuk = document.querySelector('.fa-kaydet-dugmeler').getBoundingClientRect();
    const satirlar = [...document.querySelectorAll('#fa-kalemler tbody tr')].map((tr) => tr.getBoundingClientRect());
    const ust = document.querySelector('.fa-tablo-araclar').getBoundingClientRect().top;
    return { aralik: document.querySelector('#fa-kalemler').getBoundingClientRect().top - document.querySelector('.fa-tablo-araclar').getBoundingClientRect().bottom, boy: cubuk.height, alt: cubuk.bottom, gorunen: satirlar.filter((r) => r.top >= ust && r.bottom <= cubuk.top).length };
  });
  expect(olcu.gorunen).toBeGreaterThanOrEqual(4);
  expect(olcu.aralik).toBeLessThanOrEqual(16);
  expect(olcu.boy).toBeLessThanOrEqual(56);
  expect(olcu.alt).toBeLessThanOrEqual(844);
  for (const s of ['#fa-onayla', '#fa-form button[type=submit]:not([data-onay])']) expect(await gorunurMu(page, s), s).toBe(true);
  const menu = page.locator('#fa-satir-araclari');
  for (const s of ['#fa-tablo-geri', '#fa-tablo-ileri', '#fa-sonraki-hata', '#fa-yalniz-hatali', '#fa-supheli-suz', '#fa-supheli-uste']) await expect(menu.locator(s)).toBeHidden();
  await menu.locator('summary').click();
  await menu.locator('#fa-supheli-uste').click();
  await expect(page.locator('#fa-kalemler tbody tr').first()).toHaveAttribute('data-guven', 'dusuk');
  await menu.locator('summary').click();
  const supheli = Number(/\((\d+)\)/.exec(await menu.locator('#fa-supheli-suz').textContent())[1]);
  await menu.locator('#fa-supheli-suz').click();
  await expect(menu.locator('#fa-supheli-suz')).toHaveClass(/active/);
  await expect(page.locator('#fa-kalemler tbody tr:visible')).toHaveCount(supheli);
  // Toplam özeti kaybolmaz; içerikle birlikte kayar
  await page.locator('#fa-sabit-toplam').scrollIntoViewIfNeeded();
  for (const t of ['faturada', 'hesaplanan', 'fark', 'kontrol', 'eslesmeyen', 'adet']) await expect(page.locator(`#fa-sabit-toplam [data-t=${t}]`)).toBeVisible();
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(menu).toBeVisible();
  await expect(menu.locator('#fa-supheli-suz')).toBeHidden();
});

test('fatura listesi 1366×768: nedenler tek satır ve kısa, bütün satırlar aynı boyda; tam cümle yan panelde', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const ekle = db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, vade_tarihi, para_birimi, kdv_haric, kdv, toplam, hata) VALUES (1, ?, ?, ?, ?, date('now', '+3 hours'), date('now', '+30 day'), 'TRY', 1000, 100, 1100, ?)");
  const kalem = db.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari) VALUES (?, 1, 'DENEME KREM', 10, ?, 100, 1000, 10, 100)");
  const okunmayan = 'Fotoğrafta okunabilir yazı bulunamadı. Yeniden çekin ya da elle girin.';
  const birimsiz = ekle.run('xml', 'onaylandi', 'DENEME ECZA DEPOSU TİCARET VE SANAYİ ANONİM ŞİRKETİ', 'BY-1', null).lastInsertRowid;
  kalem.run(birimsiz, null);
  kalem.run(ekle.run('xml', 'okundu', 'Örnek Depo', 'BY-2', null).lastInsertRowid, 'KUTU');
  const foto = ekle.run('foto', 'hata', 'Şifa Depo', 'BY-3', okunmayan).lastInsertRowid;
  ekle.run('elle', 'kontrol', 'Sade Depo', 'BY-4', null);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#faturalar');
  const satirlar = page.locator('#fa-liste-kart tbody tr');
  await expect(satirlar).toHaveCount(4);
  const boylar = await satirlar.evaluateAll((l) => l.map((tr) => Math.round(tr.getBoundingClientRect().height)));
  expect(new Set(boylar).size, boylar.join(' ')).toBe(1);
  const satir = (id) => page.locator(`#fa-liste-kart tr[data-id="${id}"]`);
  await expect(satir(birimsiz).locator('.fa-stok-notu [aria-hidden]')).toHaveText('Stoğa alınmadı: ürün ve birim eksik');
  await expect(satir(birimsiz).locator('.fa-stok-notu .gizli-metin')).toHaveText('Stoğa alınmadı: 1. satırın birimi boş; KUTU ya da ADET yazın. 1. satırdaki ürünü katalogla eşleştirin');
  await expect(satir(foto).locator('.fa-okuma-notu [aria-hidden]')).toHaveText('Yazı bulunamadı');
  await expect(satir(foto).locator('.fa-okuma-notu .gizli-metin')).toHaveText(okunmayan);
  const panel = page.locator('#fa-secili-detay');
  await satir(birimsiz).locator('.fa-fatura-sec').click();
  await expect(panel.getByText('Stoğa alınmadı: 1. satırın birimi boş; KUTU ya da ADET yazın. 1. satırdaki ürünü katalogla eşleştirin')).toBeVisible();
  // Panel açıkken de neden tek satırdır
  expect(await satir(birimsiz).locator('.fa-stok-notu > small').evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(22);
  await satir(foto).locator('.fa-fatura-sec').click();
  await expect(panel.getByText(okunmayan)).toBeVisible();
  // %125 yakınlaştırma: panelin altındaki toplam, alt şeridin altında kalmaz
  await page.setViewportSize({ width: 1093, height: 614 });
  const ustte = await panel.locator('.fa-genel-toplam').evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 4)); });
  expect(ustte).toBe(true);
});
