/* global document -- page.evaluate icindeki kod tarayicida calisir */
// Alis faturalari: fotograf yuklenir (yapay zeka okuyucusu fikstürde taklit edilir), listede kucuk resim gorunur,
// goruntuleyici acilir (buyut, dondur, sayfa, Esc), suzgec ve siralama calisir, Excel suzgecle ayni adresi kullanir.
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const { test, expect, girisYap, bolumunuAc } = require('./yardimcilar');

const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';

// Iki sayfalik fatura: tarayicida cizilen gercek JPEG'ler (sunucu yalnizca gercek resim kabul eder)
async function faturaResimleri(page, etiket = '') {
  return page.evaluate((ek) => [1, 2].map((n) => {
    const c = document.createElement('canvas');
    c.width = 600;
    c.height = 840;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 600, 840);
    g.fillStyle = '#123';
    g.font = '28px sans-serif';
    g.fillText(`DENEME DEPOSU${ek ? ` ${ek}` : ''} — SAYFA ${n}`, 40, 80);
    for (let i = 0; i < 12; i++) g.fillRect(40, 140 + i * 50, 520, 4);
    return c.toDataURL('image/jpeg', 0.8);
  }), etiket);
}

test('fatura listesi: kucuk resim, goruntuleyici, suzgec, siralama ve Excel', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto(eczam.base + '/#faturalar');
  await expect(page.locator('#fa-liste-kart')).toBeVisible();

  // Fotografla yuklenen fatura (okuyucu fikstürde taklit) ve bir de e-Fatura XML'i
  const sayfalar = await faturaResimleri(page);
  const yanit = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar, dis_aktarim_onayi: true } });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  await expect.poll(() => eczam.veritabani.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum).not.toBe('okunuyor');
  await page.reload();

  const satir = page.locator(`tr[data-id="${id}"]`);
  await expect(satir).toContainText('Deneme Deposu');
  const kucuk = satir.locator('.fa-kucuk-resim img');
  await expect(kucuk).toBeVisible();
  await expect.poll(() => kucuk.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  await expect(page.locator('.fa-durum-cipleri')).toContainText('Onay bekleyen');
  if (GORUNTU) {
    mkdirSync(GORUNTU, { recursive: true });
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(GORUNTU, 'fatura-liste.png') });
  }

  // Kucuk resim goruntuleyiciyi acar; satir ayrintisi acilmaz
  await satir.locator('.fa-kucuk-resim').click();
  const gorucu = page.locator('.fa-gorucu');
  await expect(gorucu).toBeVisible();
  await expect(page.locator('#fa-form')).toHaveCount(0);
  await expect(gorucu.locator('.fa-gorucu-sayfa')).toContainText('Sayfa 1 / 2');
  const resim = gorucu.locator('.fa-gorucu-alan img');
  await expect.poll(() => resim.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  await gorucu.getByRole('button', { name: '+' }).click();
  await gorucu.getByRole('button', { name: /Döndür/ }).click();
  await expect(gorucu).toHaveAttribute('data-aci', '90');
  await expect(gorucu).toHaveAttribute('data-olcek', '1.25');
  await expect(resim).toHaveAttribute('style', /rotate\(90deg\)/);
  // Dondurulen resim alanin disina tasmaz: kutu en/boy yer degistirmis olmali (yatay)
  const kutu = await gorucu.locator('.fa-gorucu-kutu').boundingBox();
  expect(kutu.width).toBeGreaterThan(kutu.height);
  expect(kutu.x).toBeGreaterThanOrEqual(0);
  await page.keyboard.press('ArrowRight');
  await expect(gorucu.locator('.fa-gorucu-sayfa')).toContainText('Sayfa 2 / 2');
  await expect(resim).toHaveAttribute('src', new RegExp(`/api/faturalar/${id}/sayfa/2`));
  await expect.poll(() => resim.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  await page.keyboard.press('r');
  await page.keyboard.press('r');
  await page.keyboard.press('r');
  await expect(gorucu).toHaveAttribute('data-aci', '0');
  await page.keyboard.press('0');
  await expect(gorucu).toHaveAttribute('data-olcek', '1');
  if (GORUNTU) await page.screenshot({ path: join(GORUNTU, 'fatura-gorucu.png') });
  await page.keyboard.press('Escape');
  await expect(gorucu).toHaveCount(0);

  // Suzgec: okunamayanlar (yok) ve tedarikci
  await page.locator('#fa-suzgec-ac').click();
  await page.locator('#fa-durum').selectOption('hata');
  await expect(page.locator(`tr[data-id="${id}"]`)).toHaveCount(0);
  await expect(page.locator('#fa-excel')).toHaveAttribute('href', /durum=hata/);
  await page.locator('#fa-durum').selectOption('');
  await page.locator('#fa-tedarikci').selectOption('Deneme Deposu');
  await expect(page.locator(`tr[data-id="${id}"]`)).toBeVisible();
  await expect(page.locator('#fa-csv')).toHaveAttribute('href', /tedarikci=Deneme/);

  // Siralama: basliga tiklayinca yon degisir, Excel ayni sirayla aktarir
  await page.locator('[data-sirala="toplam"]').click();
  await expect(page.locator('[data-sirala="toplam"]')).toContainText('▼');
  await page.locator('[data-sirala="toplam"]').click();
  await expect(page.locator('[data-sirala="toplam"]')).toContainText('▲');
  await expect(page.locator('#fa-excel')).toHaveAttribute('href', /sirala=toplam&yon=artan/);
  const indirme = page.waitForEvent('download');
  await page.locator('#fa-diger > summary').click();
  await page.locator('#fa-excel').click();
  expect((await indirme).suggestedFilename()).toMatch(/^faturalar-.*\.xlsx$/);

  // Ayrintida sayfa resmi secili sayfayi tam ekran acar; kalem satiri secilince vurgulanir
  await page.locator(`tr[data-id="${id}"] .fa-fatura-sec`).click();
  await page.locator('#fa-onizleme-ac').click();
  await expect(page.locator('#fa-form')).toBeVisible();
  await page.locator('#fa-kalemler tbody tr').first().locator('input').first().focus();
  await expect(page.locator('#fa-kalemler tbody tr').first()).toHaveClass(/fa-secili/);
  await page.locator('[data-sayfa="2"]').click();
  await expect(page.locator('.fa-onizleme-kart')).toHaveAttribute('data-secili-sayfa', '2');
  await expect(page.locator('.fa-gorucu .fa-gorucu-sayfa')).toContainText('Sayfa 2 / 2');
  await page.locator('.fa-gorucu').getByRole('button', { name: /Kapat/ }).click();
  await expect(page.locator('.fa-gorucu')).toHaveCount(0);
});

test('fatura listesi ve kalem detayı yan yana; seçim ve durum çipi ilgili faturayı gösterir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1440, height: 900 });
  const vt = eczam.veritabani;
  const faturaEkle = vt.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, durum, fatura_no, tedarikci_ad, kdv_haric, iskonto, kdv, toplam)
    VALUES (1, 'elle', ?, ?, 'Deneme Depo', 95, 5, 9.5, 104.5)`);
  const onayli = faturaEkle.run('onaylandi', 'DENEME-ONAYLI').lastInsertRowid;
  const bekleyen = faturaEkle.run('kontrol', 'DENEME-BEKLEYEN').lastInsertRowid;
  const kalemEkle = vt.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, miktar, mf, birim_fiyat, tutar, skt)
    VALUES (?, 1, ?, 5, 1, 20, 95, '2028-04-01')`);
  kalemEkle.run(onayli, 'Deneme Urun 1');
  kalemEkle.run(bekleyen, 'Deneme Urun 2');

  await page.goto(eczam.base + '/#faturalar?tip=alis');
  const liste = page.locator('#fa-liste-kart');
  const detay = page.locator('#fa-secili-detay');
  await expect(liste.locator('tbody tr')).toHaveCount(2);
  const ilkFatura = liste.locator('.fa-fatura-sec', { hasText: 'DENEME-ONAYLI' });
  await ilkFatura.focus();
  // Enter faturayı, boşluk yan paneli açar
  await page.keyboard.press('Space');
  await expect(ilkFatura).toHaveAttribute('aria-pressed', 'true');
  await expect(detay).toContainText('Deneme Urun 1');
  await expect(detay).toContainText('+1 MF');
  await expect(detay.locator('.fa-genel-toplam')).toContainText('104,50');
  await expect(detay.getByRole('button', { name: 'Stoğa al' })).toBeVisible();
  const [sol, sag] = await page.evaluate(() => ['#fa-liste-kart', '#fa-secili-detay'].map((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width };
  }));
  expect(sag.x).toBeGreaterThanOrEqual(sol.x + sol.width);
  // Panel süzgeçlerin altından değil, içerik alanının en üstünden başlar
  expect(sag.y).toBeLessThanOrEqual(sol.y);
  expect(sag.y).toBe(await page.locator('.ust-nav').evaluate((e) => Math.round(e.getBoundingClientRect().bottom)));

  const chip = page.locator('[data-fa-durum="onay_bekleyen"]');
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#fa-durum')).toHaveValue('onay_bekleyen');
  await expect(liste.locator('tbody tr')).toHaveCount(1);
  await expect(detay).toContainText('Deneme Urun 2');
  await expect(detay.getByRole('button', { name: 'Stoğa al' })).toHaveCount(0);
  await expect(page.locator('#fa-form')).toHaveCount(0);
});

test('fatura ayrintisi yan onizleme: sayfa gecisi, dondurme, yakinlastirma ve form duzenlemeleri korunur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto(eczam.base + '/#faturalar');
  await expect(page.locator('#fa-liste-kart')).toBeVisible();

  const sayfalar = await faturaResimleri(page);
  const yanit = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar, dis_aktarim_onayi: true } });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  await expect.poll(() => eczam.veritabani.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum).not.toBe('okunuyor');
  await page.reload();

  await page.locator(`tr[data-id="${id}"] .fa-fatura-sec`).click();
  await page.locator('#fa-onizleme-ac').click();
  await expect(page.locator('#fa-form')).toBeVisible();

  const onizleme = page.locator('.fa-onizleme-kart');
  const resim = onizleme.locator('.fa-onizleme-alan img');
  await expect(onizleme).toBeVisible();
  await expect(onizleme).toHaveAttribute('data-secili-sayfa', '1');
  await expect.poll(() => resim.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);

  // Formda kaydedilmemis duzenleme yap
  const notAlani = page.locator('#fa-form input[name="notlar"]');
  await (await bolumunuAc(notAlani)).fill('Yan onizleme kontrol notu');

  // Sayfa gecisi (sonraki dugme ve kucuk resim)
  await onizleme.getByRole('button', { name: 'Sonraki sayfa' }).click();
  await expect(onizleme).toHaveAttribute('data-secili-sayfa', '2');
  await expect(onizleme.locator('.fa-onizleme-durum')).toContainText('Sayfa 2 / 2');
  await expect(resim).toHaveAttribute('src', new RegExp(`/api/faturalar/${id}/sayfa/2`));
  await expect.poll(() => resim.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  await onizleme.locator('[data-sayfa="1"]').click();
  await expect(page.locator('.fa-gorucu .fa-gorucu-sayfa')).toContainText('Sayfa 1 / 2');
  await page.keyboard.press('Escape');
  await expect(page.locator('.fa-gorucu')).toHaveCount(0);
  await expect(onizleme).toHaveAttribute('data-secili-sayfa', '1');
  await onizleme.locator('[data-sayfa="2"]').click();
  await expect(page.locator('.fa-gorucu .fa-gorucu-sayfa')).toContainText('Sayfa 2 / 2');
  await page.keyboard.press('Escape');
  await expect(page.locator('.fa-gorucu')).toHaveCount(0);
  await expect(onizleme).toHaveAttribute('data-secili-sayfa', '2');

  // 90 derece dondurme ve yakinlastirma/uzaklastirma
  await onizleme.getByRole('button', { name: '90 derece döndür' }).click();
  await expect(onizleme).toHaveAttribute('data-aci', '90');
  await expect(resim).toHaveAttribute('style', /rotate\(90deg\)/);

  await onizleme.getByRole('button', { name: 'Yakınlaştır' }).click();
  await onizleme.getByRole('button', { name: 'Yakınlaştır' }).click();
  await expect(onizleme).toHaveAttribute('data-olcek', '1.5');
  const kaydirilir = await onizleme.locator('.fa-onizleme-alan').evaluate((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight);
  expect(kaydirilir).toBe(true);
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(tasma).toBeLessThanOrEqual(4);

  await onizleme.getByRole('button', { name: 'Uzaklaştır' }).click();
  await expect(onizleme).toHaveAttribute('data-olcek', '1.25');

  // Secili sayfayi tam ekran goruntuleyicide ac ve kapat; yazilan form duzenlemeleri kaybolmasin
  await onizleme.getByRole('button', { name: 'Seçili sayfayı tam ekran aç' }).click();
  const gorucu = page.locator('.fa-gorucu');
  await expect(gorucu).toBeVisible();
  await expect(gorucu.locator('.fa-gorucu-sayfa')).toContainText('Sayfa 2 / 2');
  await expect(gorucu.locator('.fa-gorucu-alan img')).toHaveAttribute('src', new RegExp(`/api/faturalar/${id}/sayfa/2`));
  await page.keyboard.press('Escape');
  await expect(gorucu).toHaveCount(0);
  await expect(notAlani).toHaveValue('Yan onizleme kontrol notu');
});

test('fatura listesi telefonda tasmaz; yapay zeka yoksa uyari gorunur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const onceki = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(eczam.base + '/#sistem?bolum=yapay-zeka');
    await expect(page.locator('#ai-kart')).toContainText('Yapay zekâ bağlantısı');
    await page.goto(eczam.base + '/#faturalar');
    await expect(page.locator('#fa-liste-kart')).toBeVisible();
    const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(tasma).toBeLessThanOrEqual(4);
    if (GORUNTU) {
      await page.waitForTimeout(700);
      await page.screenshot({ path: join(GORUNTU, 'fatura-telefon.png'), fullPage: true });
    }
  } finally {
    process.env.ANTHROPIC_API_KEY = onceki;
  }
});

test('fatura goruntuleyici: gecici gorsel hatasi tekrar dene ile kurtarilir ve gecislerde sizmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto(eczam.base + '/#faturalar');
  await expect(page.locator('#fa-liste-kart')).toBeVisible();

  const faturaOlustur = async (etiket) => {
    const sayfalar = await faturaResimleri(page, etiket);
    const yanit = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar, dis_aktarim_onayi: true } });
    expect(yanit.status()).toBe(201);
    const { id } = await yanit.json();
    await expect.poll(() => eczam.veritabani.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum).not.toBe('okunuyor');
    return id;
  };
  const id1 = await faturaOlustur('1');
  const id2 = await faturaOlustur('2');
  await page.reload();

  const satir1 = page.locator(`tr[data-id="${id1}"]`);
  const satir2 = page.locator(`tr[data-id="${id2}"]`);
  await expect(satir1).toBeVisible();
  await expect(satir2).toBeVisible();
  await expect.poll(() => satir1.locator('.fa-kucuk-resim img').evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  await expect.poll(() => satir2.locator('.fa-kucuk-resim img').evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);

  const sayfa1Adresler = [];
  let sayfa2Istek = 0;
  await page.route(`**/api/faturalar/${id1}/sayfa/1*`, async (route) => {
    const url = route.request().url();
    if (!url.includes('v=')) return route.continue();
    sayfa1Adresler.push(url);
    if (sayfa1Adresler.length === 1) {
      return route.fulfill({ status: 503, contentType: 'text/plain', body: 'gecici hata' });
    }
    return route.continue();
  });
  await page.route(`**/api/faturalar/${id1}/sayfa/2*`, async (route) => {
    if (!route.request().url().includes('v=')) return route.continue();
    sayfa2Istek++;
    if (sayfa2Istek <= 2) {
      return route.fulfill({ status: 503, contentType: 'text/plain', body: 'gecici hata' });
    }
    return route.continue();
  });

  const kucukDugme1 = satir1.locator('.fa-kucuk-resim');
  await kucukDugme1.click();

  const gorucu = page.locator('.fa-gorucu');
  const resim = gorucu.locator('.fa-gorucu-alan img');
  const hataKutusu = gorucu.locator('.fa-gorucu-hata');
  const tekrarDugme = gorucu.getByRole('button', { name: 'Tekrar dene' });

  await expect(gorucu).toBeVisible();
  await expect(gorucu.locator('[data-g="kapat"]')).toBeFocused();
  await expect(hataKutusu).toBeVisible();
  await expect(tekrarDugme).toBeVisible();
  await expect(gorucu.locator('.fa-gorucu-kutu')).toBeHidden();
  expect(sayfa1Adresler).toHaveLength(1);

  // Tekrar dene: onbellege takilmadan ayni fatura ve sayfayi ikinci istekte geri getirir
  await tekrarDugme.click();
  await expect(hataKutusu).toBeHidden();
  await expect(gorucu.locator('.fa-gorucu-kutu')).toBeVisible();
  await expect.poll(() => resim.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  await expect(gorucu.locator('.fa-gorucu-sayfa')).toContainText('Sayfa 1 / 2');
  expect(sayfa1Adresler).toHaveLength(2);
  expect(sayfa1Adresler[1]).not.toBe(sayfa1Adresler[0]);
  expect(sayfa1Adresler[1]).toContain(`/api/faturalar/${id1}/sayfa/1`);
  expect(sayfa1Adresler[1]).toMatch(/[?&]tekrar=\d+/);
  await expect(gorucu.locator('[data-g="kapat"]')).toBeFocused();

  // Yakinlastir, dondur ve kisayollar korunur
  await page.keyboard.press('+');
  await page.keyboard.press('r');
  await expect(gorucu).toHaveAttribute('data-olcek', '1.25');
  await expect(gorucu).toHaveAttribute('data-aci', '90');
  await expect(resim).toHaveAttribute('style', /rotate\(90deg\)/);
  await page.keyboard.press('0');
  await expect(gorucu).toHaveAttribute('data-olcek', '1');
  await expect(gorucu).toHaveAttribute('data-aci', '0');

  // Sayfa gecisinde eski yukleme hatasi sizmaz
  await page.keyboard.press('ArrowRight');
  await expect(gorucu.locator('.fa-gorucu-sayfa')).toContainText('Sayfa 2 / 2');
  await expect(hataKutusu).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(gorucu.locator('.fa-gorucu-sayfa')).toContainText('Sayfa 1 / 2');
  await expect(hataKutusu).toBeHidden();
  await expect.poll(() => resim.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);

  // Fatura gecisinde eski yukleme hatasi sizmaz
  await page.keyboard.press('ArrowRight');
  await expect(hataKutusu).toBeVisible();
  const digerFaturaTusu = (await gorucu.locator('[data-g="sonraki-fatura"]').isEnabled()) ? 'ArrowDown' : 'ArrowUp';
  await page.keyboard.press(digerFaturaTusu);
  await expect(hataKutusu).toBeHidden();
  await expect(resim).toHaveAttribute('src', new RegExp(`/api/faturalar/${id2}/sayfa/1`));
  await expect.poll(() => resim.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);

  // Escape kapatir ve odagi acan dugmeye geri verir
  await page.keyboard.press('Escape');
  await expect(gorucu).toHaveCount(0);
  await expect(kucukDugme1).toBeFocused();
});

test('satın alma paneli: dört öncelikli kart, açılabilir göstergeler, onaysız ayrımı, ortak rapor ve geri dönüş odağı', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const bugun = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date());
  const ekle = eczam.veritabani.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, durum, belge_tipi, belge_turu, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, kdv_haric, kdv, toplam, para_birimi)
    VALUES (1, 'elle', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TRY')`);
  ekle.run('onaylandi', 'alis', 'alis', 'Deneme Deposu A', '1111111111', 'E2E-A1', bugun, 11000, 1100, 12100);
  ekle.run('onaylandi', 'alis', 'alis', 'Deneme Deposu B', '2222222222', 'E2E-B1', bugun, 5000, 1000, 6000);
  ekle.run('onaylandi', 'iade', 'iade', 'Deneme Deposu A', '1111111111', 'E2E-I1', bugun, 300, 60, 360);
  ekle.run('onaylandi', 'fiyat_farki', 'fiyat_farki', 'Deneme Deposu A', '1111111111', 'E2E-F1', bugun, 100, 10, 110);
  const onaysizId = Number(ekle.run('okundu', 'alis', 'alis', 'Deneme Deposu C', '3333333333', 'E2E-ONAYSIZ', bugun, 900, 0, 900).lastInsertRowid);

  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto(eczam.base + '/#faturalar');
  await expect(page.locator('#fa-liste-kart')).toBeVisible();

  // 4 öncelikli kart görünür; net alışta onaysız 900 TL görünmez (17.850,00 TL)
  const oncelikli = page.locator('.fa-panel-oncelikli [data-fa-kart]');
  await expect(oncelikli).toHaveCount(4);
  const netKart = page.locator('[data-fa-kart="bu_ay_net_alis"]');
  await expect(netKart).toContainText('17.850,00');
  await expect(netKart).not.toContainText('18.750,00');

  // Diğer 8 gösterge açılabilir alanda
  const digerDet = page.locator('#fa-panel-diger');
  await expect(digerDet).not.toHaveAttribute('open', '');
  await digerDet.locator('summary').click();
  await expect(digerDet).toHaveAttribute('open', '');
  await expect(digerDet.locator('[data-fa-kart]')).toHaveCount(8);
  await expect(page.locator('[data-fa-kart="toplam_kdv"]')).toContainText('2.050,00');

  // Onay bekleyen kartına tıklanınca yalnızca onaysız 900 TL fatura listelenir; ayrıntıdan dönünce filtre ve odak korunur
  await page.locator('[data-fa-kart="onay_bekleyen"]').click();
  await expect(page.locator('#fa-durum')).toHaveValue('onay_bekleyen');
  const onaysizSatir = page.locator(`#fa-liste-kart tbody tr[data-id="${onaysizId}"]`);
  await expect(onaysizSatir).toBeVisible();
  await expect(page.locator('#fa-liste-kart tbody tr')).toHaveCount(1);
  await onaysizSatir.click();
  await page.locator('#fa-onizleme-ac').click();
  await expect(page.locator('#fa-form')).toBeVisible();
  await page.locator('#fa-geri').click();
  await expect(page.locator('#fa-durum')).toHaveValue('onay_bekleyen');
  await expect(page.locator(`#fa-liste-kart tbody tr[data-id="${onaysizId}"]`)).toBeFocused();

  // Faturalar -> Ay Sonu Raporu sekmesi ve Raporlar ekranındaki Ay Sonu Alış Özeti aynı rapor kimliğini gösterir
  await page.locator('[data-fa-ana="raporlar"]').click();
  await expect(page.locator('#fa-rapor-genel')).toContainText('17.850,00');
  // Bakılacak kayıt varsa o bölüm açık gelir; döküm bölümleri kapalıdır ve açılınca aynı rakamlar okunur
  await expect(page.locator('#fa-rapor-kontrol')).toHaveAttribute('open', '');
  await expect(page.locator(`#fa-rapor-kontrol [data-rapor-fatura="${onaysizId}"]`).first()).toBeVisible();
  await expect(page.locator('#fa-rapor-genel-ayrinti')).not.toHaveAttribute('open', '');
  await page.locator('#fa-rapor-genel-ayrinti > summary').click();
  await expect(page.locator('#fa-rapor-genel-ayrinti tr', { hasText: 'İade' })).toContainText('360,00');
  await expect(page.locator('#fa-rapor-kdv')).not.toHaveAttribute('open', '');
  await page.locator('#fa-rapor-kdv > summary').click();
  await expect(page.locator('#fa-rapor-kdv tr', { hasText: 'Toplam' })).toContainText('2.050,00');
  // Beş çıktı "İndir" menüsündedir; menü klavyeyle açılır ve Esc ile kapanır
  const indir = page.locator('#fa-rapor-indir');
  await indir.locator('summary').focus();
  await page.keyboard.press('Enter');
  const adresler = await indir.locator('a').evaluateAll((l) => l.map((a) => new URL(a.href).searchParams).map((q) => [q.get('bicim'), q.get('tur') || q.get('tablo') || ''].join(':')));
  expect(adresler).toEqual(['pdf:yonetici', 'pdf:ayrintili', 'xlsx:', 'csv:genel']);
  const paket = page.waitForEvent('download');
  await indir.locator('#fa-rapor-zip').click();
  expect((await paket).suggestedFilename()).toMatch(/^muhasebe-paketi-.+\.zip$/);
  await indir.locator('summary').click();
  await page.keyboard.press('Escape');
  await expect(indir).not.toHaveAttribute('open', '');
  await expect(page.locator('#fa-rapor-yazdir')).toHaveAttribute('href', /bicim=yazdir/);
  // Dönem değişince rapor düğmeye basmadan yenilenir; indirme adresi de yeni dönemindir
  await page.locator('#fa-rapor-suzgec').selectOption('gecen_ay');
  await expect(page.locator('#fa-rapor-icerik')).not.toContainText('17.850,00');
  await expect(indir.locator('a').first()).toHaveAttribute('href', /suzgec=gecen_ay/);
  await page.locator('#fa-rapor-suzgec').selectOption('bu_ay');
  await expect(page.locator('#fa-rapor-genel')).toContainText('17.850,00');
  await page.locator('#fa-rapor-bilgi > summary').click();
  const kimlik1 = await page.locator('#fa-rapor-kimlik code').textContent();
  expect(kimlik1).toBeTruthy();

  await expect(page.locator('#fa-rapor-kimlik code')).toBeVisible();
  await page.locator('#fa-rapor-karsi a').click();
  await expect(page.locator('#rapor-tip')).toHaveValue('alis-ozeti');
  await expect(page.locator('#fa-rapor-genel')).toContainText('17.850,00');
  const kimlik2 = await page.locator('#fa-rapor-kimlik code').textContent();
  expect(kimlik2).toBe(kimlik1);

  // Ödemeler sekmesinden Tedarikçiler'e geçiş ve geri Faturalar bağlantısı
  await page.goto(eczam.base + '/#faturalar?sekme=odemeler');
  await expect(page.locator('#fa-odemeler-sekme')).toBeVisible();
  await page.locator('#fa-vade-aralik').selectOption('gecikmis');
  await page.locator('#fa-ted-vade-link').click();
  await expect(page.locator('#vade-aralik')).toHaveValue('gecikmis');
});

test.describe('tedarikçi ve maliyet grafikleri', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('depo filtresi, klavye ve dokunma aynı belgeleri açar; geçmiş fiyat ve boş durum görünür', async ({ page, eczam }) => {
    await girisYap(page.request, eczam);
    const bugun = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date());
    const depo = 'Deneme Grafik Deposu';
    eczam.veritabani.prepare('INSERT INTO tedarikciler (firma_adi) VALUES (?)').run(depo);
    const urun = Number(eczam.veritabani.prepare('INSERT INTO ilaclar (ad, barkod) VALUES (?, ?)')
      .run('Deneme Grafik Urun', '8690000000035').lastInsertRowid);
    const ekle = eczam.veritabani.prepare(`INSERT INTO faturalar
      (sube_id, kaynak, durum, belge_tipi, belge_turu, tedarikci_ad, fatura_no, tarih, kdv_haric, kdv, toplam, para_birimi)
      VALUES (1, 'elle', ?, 'alis', 'alis', ?, ?, ?, ?, 0, ?, 'TRY')`);
    const id = Number(ekle.run('onaylandi', depo, 'Deneme Grafik 1', bugun, 17850, 17850).lastInsertRowid);
    ekle.run('okundu', depo, 'Deneme Grafik Onaysız', bugun, 900, 900);
    ekle.run('onaylandi', 'Deneme Başka Depo', 'Deneme Grafik Diğer', bugun, 1200, 1200);
    eczam.veritabani.prepare(`INSERT INTO fatura_kalemleri
      (fatura_id, sira, urun_adi, barkod, miktar, mf, birim, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id)
      VALUES (?, 1, 'Deneme Grafik Urun', '8690000000035', 210, 0, 'Adet', 85, 0, 0, 17850, ?)`).run(id, urun);

    await page.goto(eczam.base + '/#tedarikciler');
    await (await bolumunuAc(page.locator(`a[aria-label="${depo} alış grafikleri"]`))).tap();
    await expect(page.getByLabel('Tedarikçi', { exact: true })).toHaveValue(depo);
    const kart = page.locator('[data-net-alis="TRY"]');
    const nokta = page.getByRole('list', { name: 'Net alış grafiği · TRY' }).getByRole('button', { name: /17\.850,00 TL/ });
    await expect(kart).toHaveText('17.850,00 TL');
    await nokta.focus();
    await page.keyboard.press('Enter');
    const ayrinti = page.locator('[data-grafik-ayrinti]');
    await expect(ayrinti.getByRole('link', { name: 'Deneme Grafik 1' })).toHaveAttribute('href', '#faturalar?fatura=' + id);
    await expect(ayrinti.getByRole('link')).toHaveCount(1);
    await ayrinti.getByRole('button', { name: 'Kayıtları kapat' }).press('Space');
    await expect(nokta).toBeFocused();
    await kart.tap();
    await expect(ayrinti.getByRole('link', { name: 'Deneme Grafik 1' })).toBeVisible();

    await page.getByLabel('Tedarikçi', { exact: true }).fill('Deneme Kayıt Olmayan Depo');
    await page.getByRole('button', { name: 'Grafiği göster' }).tap();
    await expect(page.getByText('Seçilen kapsamda grafik için yeterli veri yok.')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Net alış grafiği · TRY' })).toHaveCount(0);

    await page.getByLabel('Grafik', { exact: true }).selectOption('fiyat');
    await page.getByLabel('Ürün adı veya barkod').fill('Deneme Grafik Urun');
    await page.getByRole('button', { name: 'Ürün ara' }).tap();
    await expect(page.getByLabel('Ürün', { exact: true })).toHaveValue(String(urun));
    await page.getByRole('button', { name: 'Grafiği göster' }).tap();
    await expect(page.getByRole('heading', { name: 'Gerçekleşmiş geçmiş alış maliyeti' })).toBeVisible();
    const fiyat = page.getByRole('list', { name: 'Birim maliyet geçmişi' }).getByRole('link', { name: /85,00 TL/ });
    await expect(fiyat).toHaveAttribute('href', '#faturalar?fatura=' + id);
    await fiyat.tap();
    await expect(page.locator('#fa-form')).toBeVisible();
  });
});

test('satın alma paneli ve sekmeler: 390, 768, 1366, 1440, 1920 ve açık/koyu temada taşmadan çalışır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  for (const tema of ['light', 'dark']) {
    await page.goto(eczam.base + '/#faturalar?sekme=liste');
    await page.evaluate((t) => {
      globalThis.localStorage.setItem('eczanem-tema', t);
    }, tema);
    await page.reload();
    for (const [width, height] of [[390, 844], [768, 900], [1366, 820], [1440, 900], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      await expect(page.locator('.fa-panel-oncelikli [data-fa-kart]')).toHaveCount(4);
      await expect(page.locator('#fa-liste-kart')).toBeVisible();
      const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(tasma, `${tema} tema ${width}px taşma`).toBeLessThanOrEqual(4);
    }
    // Koyu ve açık temada sekme ve diğer göstergeler etkileşimi çalışır
    await page.locator('#fa-panel-diger summary').click();
    await expect(page.locator('#fa-panel-diger [data-fa-kart]')).toHaveCount(8);
    await page.locator('[data-fa-ana="raporlar"]').click();
    await expect(page.locator('#fa-rapor-genel')).toBeVisible();
  }
});
