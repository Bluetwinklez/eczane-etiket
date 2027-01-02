// Geri çağrılan parti: kayıt ekranı, kasada okutma, mal kabul onayı ve kapatma. Veriler sentetiktir.
const { AxeBuilder } = require('@axe-core/playwright');
const { randomUUID } = require('node:crypto');
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce' });

const BARKOD = '8690000077001';
const kod = (seri, parti) => `(01)0${BARKOD}(21)${seri}(17)300101(10)${parti}`;

async function hazirla(page, eczam) {
  await girisYap(page.request, eczam);
  const iste = async (yol, data, durum) => {
    const r = await page.request.post(eczam.base + yol, { data });
    expect(r.status(), await r.text()).toBe(durum);
    return r.json();
  };
  const { id } = await iste('/api/ilaclar', { ad: 'Sentetik Geri Çağrılan', barkod: BARKOD, alis_fiyati: 10, satis_fiyati: 20 }, 201);
  await iste(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 3, parti_no: 'ESKI1', skt: '2030-01-01' }, 200);
  await iste(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 3, parti_no: 'YENI1', skt: '2031-01-01' }, 200);
  const m = await iste('/api/musteriler', { ad_soyad: 'Sentetik Alıcı' }, 201);
  await iste('/api/satislar', { kalemler: [{ ilac_id: id, adet: 1 }], odeme_tipi: 'nakit', musteri_id: m.id }, 201);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  return { id, iste, hatalar };
}

// Telefonla sayılmış ve teslim edilmiş bir raf: geri çağrılan ESKI1 partisinden 1 kutu
const SAYIM_UYARISI = 'Sentetik Geri Çağrılan: geri çağrılan ESKI1 partisinden 1 kutu sayıldı. Bu kutuları ayırın.';
async function sayimHazirla(iste) {
  const sayim = await iste('/api/sayimlar', { tur: 'karekod', aciklama: 'Sentetik sayım' }, 201);
  await iste(`/api/raf-sayim/${sayim.id}/okumalar`, { bolum: { istemci_id: randomUUID(), ad: 'Raf 1', durum: 'bitti' },
    okumalar: [{ id: randomUUID(), ham: `01${BARKOD.padStart(14, '0')}21SY1\x1d17300101\x1d10eski1` }] }, 200);
  return sayim.id;
}

async function gorunumDenetle(page, alan = 'body') {
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(1);
  const { violations } = await new AxeBuilder({ page }).include(alan).withRules(['color-contrast', 'button-name', 'label', 'scrollable-region-focusable']).analyze();
  expect(violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')}`))).toEqual([]);
}

for (const genislik of [390, 1024]) {
  test(`${genislik} px: kayıt şube stoğunu ve alıcıyı gösterir, kasada kutu engellenir, kapatınca satılır`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: genislik, height: 844 });
    const { hatalar } = await hazirla(page, eczam);
    await page.goto(`${eczam.base}/#kalite`);
    await page.getByRole('tab', { name: 'Geri Çağırma' }).click();
    const form = page.locator('#gc-form');
    await form.getByRole('combobox').fill('Sentetik Geri');
    await form.getByRole('option').first().click();
    await form.locator('#gc-parti').fill(' eski1 ');
    await form.getByRole('button', { name: 'Sorgula' }).click();
    await expect(page.locator('#gc-sonuc .gc-satis')).toContainText('Sentetik Alıcı');
    await page.locator('#gc-cek').uncheck();
    await page.locator('#gc-kaydet').click();
    await expect(page.locator('.gc-kayitlar')).toContainText('Açık');
    await expect(page.locator('#gc-sonuc .gc-stok tbody tr')).toHaveCount(1);
    await expect(page.locator('#gc-sonuc .gc-stok tbody td').last()).toHaveText('2');
    await expect(page.locator('#gc-sonuc .gc-satis')).toContainText('Sentetik Alıcı');
    await gorunumDenetle(page);
    if (process.env.ECZAM_EKRAN_KLASORU) await page.screenshot({ path: `${process.env.ECZAM_EKRAN_KLASORU}/geri-cagirma-${genislik}.png`, fullPage: true });

    await page.goto(`${eczam.base}/#satis`);
    const arama = page.locator('#pos-arama');
    await expect(arama).toBeVisible();
    await page.waitForLoadState('networkidle');
    const istekler = [];
    page.on('request', (r) => { if (/\/api\/(ilaclar|kalite|satislar|gorevler)/.test(r.url())) istekler.push(new URL(r.url()).pathname); });
    await arama.fill(kod('E1', 'ESKI1'));
    await arama.press('Enter');
    await expect(page.getByText('ESKI1 partisi geri çağrıldı. Satılamaz, kutuyu ayırın!')).toBeVisible();
    await expect(page.locator('#pos-sepet-ozet')).toContainText('0 kutu');
    // Denetim karekod sorgusunun yanıtından gelir; okutma başına ek ürün, kalite ya da satış isteği yoktur
    expect(istekler).toEqual(['/api/ilaclar/karekod']);
    await arama.fill(kod('Y1', 'YENI1'));
    await arama.press('Enter');
    await expect(page.locator('#pos-karekod-rozet')).toContainText('1');

    await page.goto(`${eczam.base}/#kalite`);
    await page.getByRole('tab', { name: 'Geri Çağırma' }).click();
    await page.locator('[data-gc-kapat][data-durum="kapandi"]').click();
    await page.getByRole('alertdialog').getByRole('textbox').fill('Kutular ayrıldı');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Tamam' }).click();
    await expect(page.locator('.gc-kayitlar')).toContainText('Kapandı');
    await expect(page.locator('[data-gc-kapat]')).toHaveCount(0);
    await page.goto(`${eczam.base}/#satis`);
    await arama.fill(kod('E2', 'ESKI1'));
    await arama.press('Enter');
    // Sepet sayfa değişince korunur: YENI1 kutusunun yanına ESKI1 de eklenir
    await expect(page.locator('#pos-karekod-rozet')).toContainText('2');
    expect(hatalar).toEqual([]);
  });

  test(`${genislik} px: bekletilen sepet okutulan kodu korur; geri çağırmadan sonra satışı sunucu reddeder`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: genislik, height: 844 });
    const { id, iste, hatalar } = await hazirla(page, eczam);
    await page.goto(`${eczam.base}/#satis`);
    const arama = page.locator('#pos-arama');
    await arama.fill(kod('B1', 'ESKI1'));
    await arama.press('Enter');
    await expect(page.locator('#pos-karekod-rozet')).toContainText('1');
    const bekletildi = page.waitForResponse((r) => r.url().endsWith('/api/satislar/bekleyen') && r.request().method() === 'POST');
    await page.locator('#pos-beklet').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Tamam' }).click();
    expect((await bekletildi).status()).toBe(201);
    await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1' }, 201);
    await page.locator('#pos-bekleyenler').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Geri Al' }).first().click();
    await expect(page.locator('#pos-karekod-rozet')).toContainText('1');
    const satis = page.waitForResponse((r) => r.url().endsWith('/api/satislar') && r.request().method() === 'POST');
    await page.locator('#pos-tamamla').click();
    expect((await satis).status()).toBe(409);
    await expect(page.getByText(/okutulan kutu geri çağrılan ESKI1 partisinden/)).toBeVisible();
    expect(hatalar).toEqual([]);
  });

  test(`${genislik} px: mal kabulde geri çağrılan parti onaysız stoğa girmez`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: genislik, height: 844 });
    const { id, iste, hatalar } = await hazirla(page, eczam);
    await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1' }, 201);
    const stok = () => eczam.veritabani.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).stok;
    await page.goto(`${eczam.base}/#mal-kabul`);
    await page.locator('[data-form-ac="mk-panel"]').click();
    await page.locator('#mk-okut').fill(kod('M1', 'eski1'));
    await page.locator('#mk-okut').press('Enter');
    await expect(page.locator('#mk-satirlar tr')).toHaveCount(1);
    await page.locator('#mk-kaydet').click();
    const pencere = page.getByRole('alertdialog').filter({ hasText: 'Geri çağrılan parti var' });
    await expect(pencere).toBeVisible();
    expect(stok()).toBe(5);
    await pencere.getByRole('button', { name: 'Stoğa kaydet' }).click();
    await expect.poll(stok).toBe(6);
    expect(hatalar).toEqual([]);
  });
}

for (const genislik of [390, 1024]) {
  test(`${genislik} px: transfer, sipariş teslimi ve elle stok girişi geri çağrılan partide onay penceresi açar`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: genislik, height: 844 });
    const { id, iste, hatalar } = await hazirla(page, eczam);
    const db = eczam.veritabani;
    const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).stok;
    // Her pencere: önce vazgeçilir (hiçbir şey yazılmaz), sonra onaylanır
    const onayla = async (ac, onayMetni, artis) => {
      const once = stok();
      const pencere = page.getByRole('alertdialog').filter({ hasText: 'Geri çağrılan parti var' });
      await ac();
      await expect(pencere).toContainText(/parti eski1/i);
      expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(1);
      await pencere.getByRole('button', { name: 'Vazgeç' }).click();
      await expect(pencere).toHaveCount(0);
      expect(stok()).toBe(once);
      await ac();
      await pencere.getByRole('button', { name: onayMetni, exact: true }).click();
      await expect.poll(stok).toBe(once + artis);
    };
    const sube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Sentetik Şube')").run().lastInsertRowid);
    await iste(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 2, parti_no: 'ESKI1', skt: '2030-01-01', sube_id: sube }, 200);
    const transfer = await iste('/api/transferler', { kaynak_sube_id: sube, hedef_sube_id: 1, kalemler: [{ ilac_id: id, adet: 2 }] }, 201);
    const depo = await iste('/api/tedarikciler', { firma_adi: 'Sentetik Depo' }, 201);
    const siparis = await iste('/api/siparisler', { tedarikci_id: depo.id, kalemler: [{ ilac_id: id, istenen_adet: 3, tahmini_birim_fiyat: 10 }] }, 201);
    await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1' }, 201);

    await page.goto(`${eczam.base}/#transferler`);
    await page.locator(`[data-detay="${transfer.id}"]`).first().click();
    await onayla(() => page.locator('[data-action="teslim"]').click(), 'Teslim al', 2);
    await expect(page.locator('[data-action="teslim"]')).toHaveCount(0);

    await page.goto(`${eczam.base}/#siparisler`);
    await page.locator('tr', { hasText: '#' + siparis.id }).first().click();
    await page.locator('.sp-parti').fill('eski1');
    // Vazgeçilince sunucunun nedeni balonda kalır; sipariş beklemededir
    await onayla(() => page.locator('[data-action="teslim_alindi"]').click(), 'Tamam', 3);
    expect(db.prepare('SELECT durum FROM siparisler WHERE id = ?').get(siparis.id).durum).toBe('teslim_alindi');

    await page.goto(`${eczam.base}/#stok`);
    await page.locator('[data-form-ac="stok-panel"]').click();
    const form = page.locator('#stok-form');
    await form.locator('#stok-karekod').fill(kod('S1', 'ESKI1'));
    await form.locator('#stok-karekod').press('Enter');
    await expect(form.locator('#stok-parti')).toHaveValue('ESKI1');
    await onayla(() => form.getByRole('button', { name: 'Kaydet' }).click(), 'Stoğa kaydet', 1);
    expect(hatalar).toEqual([]);
  });

  test(`${genislik} px: emanet verirken engellenir, geri gelende onay ister`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: genislik, height: 844 });
    const { id, iste, hatalar } = await hazirla(page, eczam);
    const stok = () => eczam.veritabani.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).stok;
    const kutu = kod('EM1', 'ESKI1');
    const e = await iste('/api/emanetler', { yon: 'verilen', karsi_eczane: 'Komşu Eczane', karsi_gln: '8680000000001', ilac_id: id, adet: 1, karekodlar: [kutu] }, 201);
    await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1' }, 201);
    expect(stok()).toBe(4);
    await page.goto(`${eczam.base}/#emanetler`);
    await page.locator('[data-form-ac="em-panel"]').click();
    const form = page.locator('#em-form');
    await form.locator('#em-yon').selectOption('verilen');
    await form.locator('#em-karsi-eczane').fill('Komşu Eczane');
    await form.locator('#em-karsi-gln').fill('8680000000001');
    await form.locator('#em-karekodlar').fill(kod('EM2', 'ESKI1'));
    await form.getByRole('combobox', { name: 'Ürün ara' }).fill('Sentetik Geri');
    await form.locator('.urun-secici').getByRole('option').first().click();
    await form.getByRole('button', { name: 'Kaydet' }).click();
    await expect(page.getByText('okutulan kutu geri çağrılan ESKI1 partisinden, başka eczaneye verilemez')).toBeVisible();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(stok()).toBe(4);

    await page.locator('#em-panel .form-panel-kapat').click();
    await page.locator(`[data-kapat="${e.id}"][data-sekil="urun_iade"]`).click();
    await page.locator('textarea[name="kodlar"]').fill(kutu);
    await page.getByRole('button', { name: 'İadeyi kaydet' }).click();
    const pencere = page.getByRole('alertdialog').filter({ hasText: 'Geri çağrılan parti var' });
    await pencere.getByRole('button', { name: 'Vazgeç' }).click();
    await expect(pencere).toHaveCount(0);
    expect(stok()).toBe(4);
    await page.getByRole('button', { name: 'İadeyi kaydet' }).click();
    await pencere.getByRole('button', { name: 'Stoğa kaydet' }).click();
    await expect.poll(stok).toBe(5);
    expect(hatalar).toEqual([]);
  });

  test(`${genislik} px: karekodsuz emanet adetle geri gelirken geri çağrılan partide onay ister; mahsupta sormaz`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: genislik, height: 844 });
    const { id, iste, hatalar } = await hazirla(page, eczam);
    const stok = () => eczam.veritabani.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).stok;
    const e = await iste('/api/emanetler', { yon: 'verilen', karsi_eczane: 'Komşu Eczane', ilac_id: id, adet: 2 }, 201);
    await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1', kayitsiz_onay: true }, 201);
    expect(stok()).toBe(3);
    await page.goto(`${eczam.base}/#emanetler`);
    const kaydet = async (dugme, durum) => {
      const yanit = page.waitForResponse((r) => r.url().endsWith(`/api/emanetler/${e.id}/kismi-kapat`));
      await page.getByRole('button', { name: dugme }).click();
      expect((await yanit).status()).toBe(durum);
    };
    await page.locator(`[data-kapat="${e.id}"][data-sekil="urun_iade"]`).click();
    await page.getByLabel('Kutu adedi').fill('1');
    await kaydet('İadeyi kaydet', 409);
    const pencere = page.getByRole('alertdialog').filter({ hasText: 'Geri çağrılan parti var' });
    await expect(pencere).toContainText('ESKI1');
    await gorunumDenetle(page);
    await pencere.getByRole('button', { name: 'Vazgeç' }).click();
    await expect(pencere).toHaveCount(0);
    // Vazgeçince kapatma penceresi yazılan adetle açık kalır
    await expect(page.getByLabel('Kutu adedi')).toHaveValue('1');
    expect(stok()).toBe(3);
    await kaydet('İadeyi kaydet', 409);
    await pencere.getByRole('button', { name: 'Stoğa kaydet' }).click();
    await expect.poll(stok).toBe(4);
    await expect(page.locator('#toast-wrap')).toContainText('ESKI1 partisi geri çağrıldı');
    await expect(page.locator('#em-tbody')).toContainText('1 kutu geri geldi');
    await page.locator(`[data-kapat="${e.id}"][data-sekil="mahsup"]`).click();
    await kaydet('Mahsubu kaydet', 200);
    await expect(page.locator('#em-tbody')).toContainText('1 kutu mahsup edildi');
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(stok()).toBe(4);
    expect(hatalar).toEqual([]);
  });

  test(`${genislik} px: sayım onayında geri çağrılan parti uyarılır, işlem durmaz`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: genislik, height: 844 });
    const { id, iste, hatalar } = await hazirla(page, eczam);
    await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1' }, 201);
    await sayimHazirla(iste);
    await page.goto(`${eczam.base}/#sayim`);
    await page.getByRole('button', { name: 'Devam Et' }).first().click();
    await page.getByRole('button', { name: 'Farkları Onayla ve Stoğu Güncelle' }).click();
    const pencere = page.getByRole('alertdialog');
    await expect(pencere).toContainText(SAYIM_UYARISI);
    await gorunumDenetle(page, '[role="alertdialog"]');
    await page.locator('[data-uyari-onay]').click();
    await expect(page.getByText(/Onaylayan:/)).toBeVisible();
    expect(eczam.veritabani.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).stok).toBe(1);
    expect(hatalar).toEqual([]);
  });

  test(`${genislik} px: toplu stok aktarımı geri çağrılan partide onay ister`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: genislik, height: 844 });
    const { id, iste, hatalar } = await hazirla(page, eczam);
    await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1' }, 201);
    const partide = () => eczam.veritabani.prepare("SELECT SUM(miktar) AS n FROM ilac_partileri WHERE ilac_id = ? AND parti_no = 'ESKI1'").get(id).n;
    await page.goto(`${eczam.base}/#veri-tasima`);
    await page.locator('#vt-dosya').setInputFiles({ name: 'stok.csv', mimeType: 'text/csv', buffer: Buffer.from(`Barkod;Ürün Adı;Alış Fiyatı;Satış Fiyatı;Stok;Parti No;SKT\n${BARKOD};Sentetik Geri Çağrılan;10;20;9;ESKI1;2030-01-01`, 'utf8') });
    await expect(page.locator('[data-onizleme]').first()).toContainText('Geri çağrılan parti var');
    const pencere = page.getByRole('dialog', { name: 'Dosyada geri çağrılan parti var' });
    const baslat = async () => {
      await page.locator('#vt-aktar').click();
      await page.getByRole('dialog', { name: 'Veri aktarımını başlat' }).getByRole('button', { name: 'Aktarımı başlat' }).click();
      await expect(pencere).toContainText('ESKI1');
    };
    await baslat();
    await pencere.getByRole('button', { name: 'Vazgeç' }).click();
    await expect(pencere).toHaveCount(0);
    expect(partide()).toBe(2);
    await baslat();
    await pencere.getByRole('button', { name: 'Yine de aktar' }).click();
    await expect(page.getByRole('heading', { name: /Aktarım tamamlandı/ })).toBeVisible({ timeout: 20000 });
    expect(partide()).toBe(9);
    expect(hatalar).toEqual([]);
  });

  test(`${genislik} px: güncellemeden önceki açık kayıt bildirilir; bildirim kayıt ekranını açar ve bir kez gösterilir`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: genislik, height: 844 });
    const { id, iste, hatalar } = await hazirla(page, eczam);
    await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1' }, 201);
    eczam.veritabani.prepare('UPDATE geri_cagirmalar SET gozden_gecirildi = 0').run();
    const { ogeler } = await (await page.request.get(`${eczam.base}/api/bildirim-merkezi?taze=1`)).json();
    const oge = ogeler.find((o) => o.kod === 'geri_cagirma_eski');
    expect(oge.aciklama).toContain('Sentetik Geri Çağrılan (parti ESKI1, 2 kutu)');
    await page.goto(`${eczam.base}/${oge.link}`);
    await expect(page.locator('.gc-eski')).toContainText('ESKI1');
    await gorunumDenetle(page);
    await page.locator('#gc-goruldu').click();
    await expect(page.locator('.gc-eski')).toHaveCount(0);
    await expect(page.locator('.gc-kayitlar')).toContainText('Açık');
    const sonra = await (await page.request.get(`${eczam.base}/api/bildirim-merkezi?taze=1`)).json();
    expect(sonra.ogeler.some((o) => o.kod === 'geri_cagirma_eski')).toBe(false);
    expect(hatalar).toEqual([]);
  });
}

for (const kayitli of [true, false]) test(`telefon: faturayı stoğa alırken geri çağrılan parti onay ister${kayitli ? '' : '; tedarikçi seçildikten sonra da sorulur'}`, async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { id, iste, hatalar } = await hazirla(page, eczam);
  await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1' }, 201);
  const db = eczam.veritabani;
  db.prepare('UPDATE ilaclar SET alis_fiyati = 55 WHERE id = ?').run(id);
  if (kayitli) db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Sentetik Depo', '7800000006')").run();
  const fatura = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam, kdv_haric, kdv, para_birimi, belge_tipi, belge_turu)
    VALUES (1, 'elle', 'onaylandi', 'Sentetik Depo', '7800000006', 'GERI-E2E', '2026-12-10', 110, 100, 10, 'TRY', 'alis', 'alis')`).run().lastInsertRowid);
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id, parti_no, skt)
    VALUES (?, 1, 'Sentetik Geri Çağrılan', ?, 2, 0, 50, 10, 10, 100, ?, 'eski1', '2030-01-01')`).run(fatura, BARKOD, id);
  const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).stok;
  const sorular = [];
  let yanit = false;
  page.on('dialog', (d) => { sorular.push(d.message()); return yanit ? d.accept() : d.dismiss(); });
  await page.goto(`${eczam.base}/mobil/#/faturalar`);
  await page.locator('.fl-ac', { hasText: 'GERI-E2E' }).click();
  const pencere = page.getByRole('dialog', { name: /GERI-E2E fatura kalemleri/ });
  const stogaAl = pencere.getByRole('button', { name: 'Stoğa al' });
  await stogaAl.click();
  if (!kayitli) {
    const secim = page.getByRole('dialog', { name: 'Tedarikçiyi seçin' });
    await secim.locator('[name=kart]').selectOption('yeni');
    await secim.getByRole('button', { name: 'Borcu bu tedarikçiye yaz' }).click();
  }
  await expect.poll(() => sorular.length).toBe(1);
  expect(sorular[0]).toContain('Geri çağrılan parti var: Sentetik Geri Çağrılan (parti eski1)');
  await expect(stogaAl).toBeEnabled();
  expect(stok()).toBe(5);
  yanit = true;
  await stogaAl.click();
  await expect(pencere.getByText('Stoğa alındı')).toBeVisible();
  expect([stok(), sorular.length]).toEqual([7, 2]);
  expect(db.prepare("SELECT h.tip, h.tutar, t.vergi_no FROM tedarikci_hareketleri h JOIN tedarikciler t ON t.id = h.tedarikci_id WHERE h.belge_no = 'GERI-E2E'").all().map((x) => ({ ...x }))).toEqual([{ tip: 'fatura', tutar: 110, vergi_no: '7800000006' }]);
  expect(hatalar).toEqual([]);
});

test('telefon: raf sayımı onayında geri çağrılan parti ekranda ve soruda uyarılır, onaylanınca stok düzeltilir', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { id, iste, hatalar } = await hazirla(page, eczam);
  await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1' }, 201);
  const sayim = await sayimHazirla(iste);
  const sorular = [];
  page.on('dialog', (d) => { sorular.push(d.message()); return d.accept(); });
  await page.goto(`${eczam.base}/mobil/#/raf-sayim-sonuc?id=${sayim}`);
  const uyari = page.locator('.rs-onay').getByRole('status').filter({ hasText: SAYIM_UYARISI });
  await expect(uyari).toBeVisible();
  await gorunumDenetle(page);
  await page.getByRole('button', { name: 'Farkları onayla ve stoğu güncelle' }).click();
  await expect(page.locator('.rs-ust small')).toContainText('Onaylandı');
  expect(sorular).toHaveLength(1);
  expect(sorular[0]).toContain(SAYIM_UYARISI);
  expect(eczam.veritabani.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).stok).toBe(1);
  expect(hatalar).toEqual([]);
});

test('telefon: sorgu uyarır; çevrimdışı satılmış geri çağrılan kutu bağlantı gelince kaydedilir ve ekranda uyarılır', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { id, iste, hatalar } = await hazirla(page, eczam);
  await iste('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no: 'ESKI1' }, 201);
  await page.goto(`${eczam.base}/mobil/#/tara-islem?mod=sorgu`);
  await page.locator('#elle').fill(kod('T1', 'ESKI1'));
  await page.locator('#elle').press('Enter');
  await expect(page.getByText('Bu parti geri çağrıldı. Satılamaz, kutuyu ayırın!')).toBeVisible();

  await page.goto(`${eczam.base}/mobil/#/hizli-satis`);
  await expect(page.locator('#ua-kamera')).toBeVisible();
  // Kamera yerine kodu doğrudan veren sahte okuyucu
  await page.evaluate(() => {
    Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getVideoTracks: () => [] }) } });
    class SahteOkuyucu {
      async decodeFromConstraints(_kisit, _video, geri) { globalThis.sahteOku = (kod) => geri({ getText: () => kod }); }
      reset() {}
    }
    globalThis.ZXing = { DecodeHintType: { POSSIBLE_FORMATS: 2, TRY_HARDER: 3 }, BarcodeFormat: { EAN_13: 7, EAN_8: 6, CODE_128: 4, QR_CODE: 11, DATA_MATRIX: 5 }, BrowserMultiFormatReader: SahteOkuyucu };
  });
  await page.locator('#ua-kamera').click();
  await page.waitForFunction(() => globalThis.sahteOku);
  await page.evaluate((k) => globalThis.sahteOku(k), kod('T2', 'ESKI1'));
  await expect(page.getByText('ESKI1 partisi geri çağrıldı. Satılamaz, kutuyu ayırın!')).toBeVisible();
  await expect(page.locator('#hs-sepet')).toContainText('Sepet boş');
  await page.evaluate((k) => globalThis.sahteOku(k), kod('T3', 'YENI1'));
  await expect(page.locator('#hs-tamamla')).toBeVisible();
  const satis = page.waitForRequest((r) => r.url().endsWith('/api/satislar') && r.method() === 'POST');
  await page.locator('#hs-tamamla').click();
  expect((await satis).postDataJSON().okutulan_partiler).toEqual([{ ilac_id: id, parti_no: 'YENI1' }]);
  await page.locator('#hs-yeni').click();

  await page.locator('#ua-ara').fill(BARKOD);
  await expect(page.locator('#hs-tamamla')).toBeVisible();
  for (let i = 1; i < 3; i++) await page.getByRole('button', { name: 'Artır' }).click();
  await page.context().setOffline(true);
  await page.locator('#hs-tamamla').click();
  await expect(page.getByRole('heading', { name: 'Satış kuyruğa alındı' })).toBeVisible();
  // Kalan 4 kutunun 2'si geri çağrılan partiden: 3 kutuluk satış birini oradan karşılar
  await page.context().setOffline(false);
  await expect(page.getByRole('heading', { name: 'Geri çağrılan kutu satılmış' })).toBeVisible({ timeout: 20000 });
  expect(eczam.veritabani.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).stok).toBe(1);
  expect(eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM gorevler WHERE baslik LIKE 'Geri çağrılan kutu satılmış:%'").get().n).toBe(1);
  expect(hatalar).toEqual([]);
});
