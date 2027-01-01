// Küçük ekran kusurları: kalem sayısı başlığı, mal kabul önizlemesi, bildirim balonu, onaylı fatura düğmeleri,
// kasa raporunda kapanış sonrası açıklaması ve virgüllü iskonto yüzdesi.
const fs = require('node:fs');
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap, menudenTikla, kutuDegeri } = require('./yardimcilar');

const ORNEK = require.resolve('../tests/ornekler/e-fatura-ornek.xml');
const ac = async (page, eczam, hash) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#${hash}`);
};
const ekle = (db, sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
const fatura = (db, { no, durum = 'okundu', iskonto = null, ilac = null, onay = null }) => {
  const id = ekle(db, `INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam, onay_kontrol)
    VALUES (1, 'elle', ?, 'Sentetik Depo', ?, date('now', '+3 hours'), 'TRY', 330, 0, 330, ?)`, durum, no, onay && JSON.stringify(onay));
  ekle(db, `INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, birim, birim_fiyat, iskonto_orani, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Sentetik Ürün', ?, 20, 'KUTU', 16.5, ?, 330, 0, 0)`, id, ilac, iskonto);
  return id;
};
const urunEkle = (db) => ekle(db, "INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Sentetik Ürün', '9900000077716', 10, 200)");

test('"Kalemler (n)" başlığı satır eklenip silindikçe değişir', async ({ page, eczam }) => {
  await ac(page, eczam, 'faturalar');
  await menudenTikla(page.locator('#fa-elle'));
  const baslik = page.locator('.fa-tablo-araclar h4');
  const satirlar = page.locator('#fa-kalemler tbody tr');
  await expect(satirlar.first()).toBeVisible();
  const ilk = await satirlar.count();
  await expect(baslik).toHaveText(`Kalemler (${ilk})`);
  await page.locator('#fa-ekle').click();
  await expect(baslik).toHaveText(`Kalemler (${ilk + 1})`);
  await menudenTikla(satirlar.last().locator('[data-sil]'));
  await expect(baslik).toHaveText(`Kalemler (${ilk})`);
});

test('mal kabul fatura önizlemesi 1366 px genişlikte kesilmez', async ({ page, eczam }) => {
  await ac(page, eczam, 'mal-kabul');
  const xml = fs.readFileSync(ORNEK, 'utf8').replace('PAROL 500 MG 20 TABLET</cbc:Name>', 'SENTETİK UZUN ADLI ÜRÜN 500 MG 20 FİLM KAPLI TABLET</cbc:Name>');
  await page.locator('#mk-efatura').setInputFiles({ name: 'sentetik.xml', mimeType: 'text/xml', buffer: Buffer.from(xml, 'utf8') });
  const kap = page.locator('.modal .tablo-kaydir');
  await expect(kap).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('onizleme.png') });
  expect(await kap.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

// Balonun örttüğü görünür düğme, bağlantı, kutu ve toplam satırları
const ortulenler = (page, secici) => page.evaluate((s) => {
  const d = globalThis.document;
  const balonlar = [...d.querySelectorAll('#toast-wrap .toast')].map((e) => e.getBoundingClientRect());
  return [...d.querySelectorAll(s)].filter((e) => e.checkVisibility() && !e.closest('#toast-wrap')).filter((e) => {
    const b = e.getBoundingClientRect();
    return b.width && balonlar.some((t) => b.left < t.right && b.right > t.left && b.top < t.bottom && b.bottom > t.top);
  }).map((e) => (e.textContent || e.id || e.tagName).trim().slice(0, 40));
}, secici);
const EYLEMLER = 'a, button, summary, input, select, textarea, label, td, .fa-sabit-toplam span, .stat-tile, .modal';
const bildir = (page, metin, tip = 'success') => page.evaluate(([m, t]) => { globalThis.eval('UI').toast(m, t); }, [metin, tip]);
const UZUN = 'Fatura toplamları satırlardan dolduruldu; toplam iskonto düşüldü';

test('bildirim balonu düğme ve toplamları örtmez, tıklamayı geçirir, aynı iletiyi yığmaz', async ({ page, eczam }) => {
  const id = fatura(eczam.veritabani, { no: 'BALON-1' });
  for (const hash of [`faturalar?fatura=${id}`, 'mal-kabul', 'satis', 'anasayfa', 'kasa-kapanisi', 'stok']) {
    await ac(page, eczam, hash);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => globalThis.document.getElementById('toast-wrap').replaceChildren());
    await bildir(page, 'Fatura kaydedildi');
    await bildir(page, UZUN, 'error');
    await bildir(page, 'Fatura kaydedildi');
    const balonlar = page.locator('#toast-wrap .toast');
    await expect(balonlar).toHaveCount(2);
    // Sayfa balondan sonra çizilmeyi bitirirse balon 200 ms içinde yer değiştirir; bir saniyede hâlâ örtüyorsa hatadır
    await expect.poll(() => ortulenler(page, EYLEMLER), { message: hash, timeout: 1000 }).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`balon-${hash.split('?')[0]}.png`) });
    // Sayfanın sonuna kaydırınca da eylemlerin üstüne gelmez
    await page.mouse.wheel(0, 4000);
    await expect.poll(() => ortulenler(page, EYLEMLER), `${hash} (aşağıda)`).toEqual([]);
    const gecirir = await balonlar.first().evaluate((e) => {
      const b = e.getBoundingClientRect();
      return !e.contains(globalThis.document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
    });
    expect(gecirir).toBe(true);
  }
  await expect(page.locator('#toast-wrap')).toHaveAttribute('aria-live', 'polite');
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => globalThis.document.documentElement.setAttribute('data-theme', t), tema);
    const { violations } = await new AxeBuilder({ page }).include('#toast-wrap').withRules(['color-contrast']).analyze();
    expect(violations.map((v) => [tema, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  }
});

test('sayfa geç yüklenince bildirim balonu sonradan gelen düğmelerin üstünden çekilir', async ({ page, eczam }) => {
  await ac(page, eczam, 'stok');
  await page.waitForLoadState('networkidle');
  await page.route('**/api/**', async (r) => { await new Promise((c) => { setTimeout(c, 700); }); await r.continue(); });
  await page.evaluate(() => { globalThis.location.hash = '#anasayfa'; });
  await bildir(page, UZUN, 'error');
  await expect(page.locator('main, #icerik').getByText('Kasayı kapat').first()).toBeVisible();
  await expect.poll(() => ortulenler(page, EYLEMLER), { timeout: 1000 }).toEqual([]);
  await expect(page.locator('#toast-wrap .toast')).toHaveCount(1);
});

test('pencere açıkken bildirim balonu pencerenin üstündedir ve onu örtmez', async ({ page, eczam }) => {
  await ac(page, eczam, 'mal-kabul');
  await page.locator('#mk-efatura').setInputFiles(ORNEK);
  await expect(page.locator('.modal .tablo-kaydir')).toBeVisible();
  await page.evaluate(() => globalThis.document.getElementById('toast-wrap').replaceChildren());
  await bildir(page, 'Fatura kaydedildi');
  await bildir(page, UZUN, 'error');
  expect(await ortulenler(page, '.modal, .modal button')).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('balon-pencere.png') });
  const [balon, perde] = await page.evaluate(() => ['#toast-wrap', '.modal-backdrop'].map((s) => Number(globalThis.getComputedStyle(globalThis.document.querySelector(s)).zIndex)));
  expect(balon).toBeGreaterThan(perde);
  await expect(page.locator('#toast-wrap .toast').first()).toBeInViewport();
});

test('onaylı faturada "gözden geçirilecek" kalmaz; düğme yeniden onayı söyler, kilitli faturada görünmez', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const onay = { kullanici: 'Sentetik', zaman: '2026-12-01 10:00:00', isaretlenen: ['fiyat'] };
  const urun = urunEkle(db);
  const acik = fatura(db, { no: 'ONAYLI-1', durum: 'onaylandi', ilac: urun, onay });
  const kilitli = fatura(db, { no: 'ONAYLI-2', durum: 'onaylandi', ilac: urun, onay });
  const tedarikci = ekle(db, "INSERT INTO tedarikciler (firma_adi) VALUES ('Sentetik Depo')");
  const hareket = ekle(db, "INSERT INTO tedarikci_hareketleri (sube_id, tedarikci_id, tip, tutar) VALUES (1, ?, 'fatura', 330)", tedarikci);
  db.prepare('UPDATE faturalar SET tedarikci_hareket_id = ? WHERE id = ?').run(hareket, kilitli);
  await ac(page, eczam, `faturalar?fatura=${acik}`);
  const kontrol = page.locator('#fa-kontrol');
  await expect(kontrol).toContainText('onayda gözden geçirildi');
  await expect(kontrol).not.toContainText('gözden geçirilecek');
  await expect(kontrol).not.toContainText('hepsi işaretlenince');
  await expect(page.locator('#fa-onayla')).toHaveText('Kaydet ve yeniden onayla');
  await expect(page.locator('#fa-onayla')).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath('onayli.png') });
  await page.goto(`${eczam.base}/#faturalar?fatura=${kilitli}`);
  await expect(page.locator('#fa-form [name=fatura_no]')).toHaveValue('ONAYLI-2');
  await expect(kontrol).toContainText('onayda gözden geçirildi');
  await expect(kontrol).not.toContainText('gözden geçirilecek');
  await expect(page.locator('#fa-onayla')).toBeHidden();
  await expect(page.locator('.fa-kaydet-dugmeler button[type=submit]').first()).toBeHidden();
  await page.screenshot({ path: test.info().outputPath('kilitli.png') });
});

test('iskonto yüzdesi virgülle görünür, kayıtta sayı olarak kalır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const id = fatura(db, { no: 'ISK-1', iskonto: 3.23 });
  await ac(page, eczam, `faturalar?fatura=${id}`);
  const kutu = page.locator('#fa-kalemler [data-a=iskonto_orani]');
  const gorunen = () => kutu.evaluate((el) => Object.getOwnPropertyDescriptor(globalThis.HTMLInputElement.prototype, 'value').get.call(el));
  await expect.poll(gorunen).toBe('3,23');
  await kutuDegeri(kutu, '3.23');
  await page.locator('#fa-form .fa-kaydet-dugmeler button[type=submit]:not([data-onay])').click();
  await expect(page.locator('.toast', { hasText: 'Fatura kaydedildi' })).toBeVisible();
  expect(db.prepare('SELECT iskonto_orani FROM fatura_kalemleri WHERE fatura_id = ?').get(id).iskonto_orani).toBe(3.23);
});

test('kasa raporunda kapanıştan sonra satış olan günün farkının yanında açıklama yazar', async ({ page, eczam }) => {
  await ac(page, eczam, 'anasayfa');
  const api = async (yol, data) => {
    const r = await page.request.post(eczam.base + yol, { data });
    expect(r.status(), yol).toBe(201);
  };
  const { id: ilac } = eczam.veritabani.prepare(`SELECT i.id FROM ilaclar i JOIN ilac_stok s ON s.ilac_id = i.id
    WHERE s.sube_id = 1 AND s.stok >= 5 AND i.receteli = 0 ORDER BY i.id LIMIT 1`).get();
  await api('/api/kasa-kapanislari', { nakit_sayilan: 0 });
  await api('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }] });
  await page.goto(`${eczam.base}/#muhasebe`);
  await page.getByRole('tab', { name: 'Kasa raporu' }).or(page.getByRole('button', { name: 'Kasa raporu' })).click();
  const not = page.locator('.kasa-sonrasi-not');
  await expect(not).toContainText('Kapanıştan sonra kasaya');
  await expect(not).toContainText('sonraki kapanışta sayılır');
  await not.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('kasa.png') });
  const { violations } = await new AxeBuilder({ page }).include('#content').withRules(['color-contrast']).analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
});
