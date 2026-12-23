/* global requestAnimationFrame, document, window, MutationObserver, getComputedStyle */
// Hiz butcesi (Paket 07): Ana sayfada ilk KPI yalnizca satis/ilac ozetleriyle cizilir;
// geciken destek kartlari ilk KPI'yi bekletmez, yerlesim kaymasi yapmaz ve rota degisince eski yanit yoksayilir.
const { test, expect, girisYap } = require('./yardimcilar');
const { hashPassword } = require('../server/db');
const { istatistik, sentetikVeriDoldur } = require('../tests/hiz-fiksturu');

const DESTEK_DESEN = /\/api\/(emanetler|recete-kontrol\/ozet|satislar\?limit=|gorevler|nobetler|faturalar|hedefler\/aktif|stok-analizi\/ozet|satislar\/sgk-gruplari)/;

function kapiOlustur() {
  let ac;
  const soz = new Promise((resolve) => { ac = resolve; });
  return { soz, ac };
}

test('POS bütçesi: 20 farklı barkod ve 20 son arama sonucu', async ({ page, eczam }) => {
  const buyukOlcum = Boolean(process.env.ECZAM_POS_OLCUM);
  test.setTimeout(buyukOlcum ? 240000 : 90000);
  const urunSayisi = buyukOlcum ? 20000 : 500;
  sentetikVeriDoldur(eczam.veritabani, {
    urun: urunSayisi, musteri: 0, satis: 0, satisKalemi: 0, fatura: 0, faturaKalemi: 0
  });
  if (buyukOlcum) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  await page.waitForLoadState('networkidle');
  const arama = page.locator('#pos-arama');
  const barkodSureleri = [];
  const aramaSureleri = [];
  const enterOlcumleri = [];

  async function gozle(olay, secici, ad) {
    await arama.evaluate((input, { olay, secici, ad }) => {
      window.posOlcum = new Promise((resolve) => {
        let baslangic;
        let zamanAsimi;
        const gozlem = new MutationObserver(() => {
          if (baslangic === undefined || !Array.from(document.querySelectorAll(secici)).some((el) =>
            el.textContent.trim() === ad)) return;
          clearTimeout(zamanAsimi);
          gozlem.disconnect();
          resolve(performance.now() - baslangic);
        });
        gozlem.observe(document.querySelector(olay === 'input' ? '#arama-tbody' : '#sepet-liste'), { childList: true, subtree: true });
        input.addEventListener(olay, (e) => {
          baslangic = e.timeStamp;
          zamanAsimi = setTimeout(() => {
            gozlem.disconnect();
            resolve(null);
          }, 15000);
        }, { capture: true, once: true });
      });
    }, { olay, secici, ad });
  }

  for (let i = urunSayisi - 19; i <= urunSayisi; i++) {
    const ad = `Deneme Urun ${i}`;
    const barkod = `86999${String(i).padStart(8, '0')}`;
    await arama.fill(barkod);
    await gozle('keydown', '#sepet-liste .cart-item .urun-ad', ad);
    await arama.press('Enter');
    const sure = await page.evaluate(() => window.posOlcum);
    expect(sure, `Barkod sepete eklenmeli: ${ad}`).not.toBeNull();
    barkodSureleri.push(sure);
    await expect(page.locator('#sepet-liste .cart-item')).toHaveCount(i - urunSayisi + 20);
    await expect(page.getByRole('spinbutton', { name: `Adet · ${ad}`, exact: true })).toHaveValue('1');
    await expect(arama).toBeFocused();
    const isaretler = await page.evaluate(() => [
      performance.getEntriesByName('pos-enter', 'mark').length,
      performance.getEntriesByName('pos-sepet-mutasyonu', 'mark').length,
      performance.getEntriesByName('pos-enter-sepet', 'measure').length
    ]);
    enterOlcumleri.push(isaretler);
  }

  for (let i = urunSayisi - 19; i <= urunSayisi; i++) {
    const ad = `Deneme Urun ${i}`;
    await gozle('input', '#arama-tbody .pos-urun-sec', ad);
    await arama.fill(ad);
    const sure = await page.evaluate(() => window.posOlcum);
    expect(sure, `Arama sonucu gelmeli: ${ad}`).not.toBeNull();
    aramaSureleri.push(sure);
  }

  const barkod = istatistik(barkodSureleri);
  const aramaSonucu = istatistik(aramaSureleri);
  console.log('POS ölçümü (ms)', { barkod, arama: aramaSonucu });
  expect.soft(enterOlcumleri).toEqual(Array.from({ length: 20 }, () => [1, 1, 1]));
  if (!buyukOlcum) {
    expect(barkod.p95, 'Barkod Enter → gerçek sepet satırı (ms)').toBeLessThanOrEqual(100);
    expect(aramaSonucu.p95, 'Son input → doğru sonuç (ms)').toBeLessThanOrEqual(300);
  }
});

test('ölçüm: cam girişinde ve hafif kipte en uzun görev', async ({ browser, eczam }) => {
  test.skip(!process.env.ECZAM_POS_OLCUM, '20 temiz bağlamlı yerel ölçüm');
  test.setTimeout(480000);
  for (const hafif of [false, true]) {
    const sureler = [];
    for (let i = 0; i < 20; i++) {
      const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'tr-TR', timezoneId: 'Europe/Istanbul' });
      try {
        const page = await context.newPage();
        await page.addInitScript((hafif) => {
          if (hafif) localStorage.setItem('eczam_hafif', '1');
          window.uzunGorevler = [];
          const gozlem = new PerformanceObserver((liste) => window.uzunGorevler.push(...liste.getEntries().map((gorev) => gorev.duration)));
          gozlem.observe({ type: 'longtask', buffered: true });
          window.enUzunGorev = () => {
            window.uzunGorevler.push(...gozlem.takeRecords().map((gorev) => gorev.duration));
            return Math.max(0, ...window.uzunGorevler);
          };
          if (window.location.pathname === '/login.html') {
            window.addEventListener('pagehide', () => sessionStorage.setItem('posGirisEnUzun', window.enUzunGorev()), { once: true });
          }
        }, hafif);
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await page.goto(eczam.base + '/login.html');
        await page.fill('#kullanici_adi', 'admin');
        await page.fill('#sifre', eczam.sifre);
        await page.locator('#login-form button[type="submit"]').click();
        await expect(page.locator('.operasyon-kpi > strong').first()).toBeVisible({ timeout: 20000 });
        sureler.push(await page.evaluate(async () => {
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          return Math.max(Number(sessionStorage.getItem('posGirisEnUzun')), window.enUzunGorev());
        }));
        if (hafif && i === 19) {
          await page.evaluate(() => localStorage.setItem('eczam:anasayfa-gorunum', 'klasik'));
          await page.reload();
          expect.soft(await page.locator('.gorunum-cubugu button').first().evaluate((el) => getComputedStyle(el).transitionProperty)).toBe('none');
        }
      } finally {
        await context.close();
      }
    }
    console.log('Girişte en uzun görev (ms)', { hafif, ...istatistik(sureler) });
  }
});

test('geciken aynı sorgu geri döndüğünde son sonuç kalır ve Enter bekleyen isteği paylaşır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  const ilkIstek = kapiOlustur();
  const sonIstek = kapiOlustur();
  const ilkYanit = kapiOlustur();
  const sonYanit = kapiOlustur();
  let istekSayisi = 0;
  await page.route((url) => /^\/api\/ilaclar(?:\/ara)?$/.test(url.pathname) && url.searchParams.get('q') === 'Deneme Urun', async (route) => {
    const ilk = ++istekSayisi === 1;
    (ilk ? ilkIstek : sonIstek).ac();
    await (ilk ? ilkYanit : sonYanit).soz;
    const satirlar = [{ id: ilk ? 1001 : 1002, ad: ilk ? 'Deneme Urun 1' : 'Deneme Urun 2', satis_fiyati: 10, stok: 10 }];
    await route.fulfill({ json: new URL(route.request().url()).pathname.endsWith('/ara') ? { satirlar } : satirlar });
  });
  const arama = page.locator('#pos-arama');
  await arama.fill('Deneme Urun');
  await ilkIstek.soz;
  await arama.fill('Başka sorgu');
  await arama.fill('Deneme Urun');
  await sonIstek.soz;
  await arama.press('Enter');
  sonYanit.ac();
  await expect(page.locator('#sepet-liste')).toContainText('Deneme Urun 2');
  const eskisi = page.waitForResponse((r) => r.url().includes('q=Deneme+Urun'));
  ilkYanit.ac();
  await eskisi;
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#arama-tbody .pos-urun-sec')).toHaveText('Deneme Urun 2');
  expect(istekSayisi).toBe(2);
});

test('barkod Enter tam eşleşmeyi ekler, stok sınırında sepet mutasyonu ölçülmez', async ({ page, eczam }) => {
  const barkod = '9900100000005';
  const vt = eczam.veritabani;
  const ekle = vt.prepare('INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES (?, ?, 10)');
  const benzer = ekle.run(`Deneme Urun 1 ${barkod}`, '9900100000012').lastInsertRowid;
  const tam = ekle.run('Deneme Urun 2', barkod).lastInsertRowid;
  const stok = vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 1)');
  stok.run(benzer);
  stok.run(tam);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  const arama = page.locator('#pos-arama');
  await arama.fill(barkod);
  await arama.press('Enter');
  const adet = page.getByRole('spinbutton', { name: 'Adet · Deneme Urun 2', exact: true });
  await expect(adet).toHaveValue('1');
  await arama.press('Enter');
  await expect(adet).toHaveValue('1');
  await expect(page.locator('#sepet-liste .cart-item')).toHaveCount(1);
  expect(await page.evaluate(() => performance.getEntriesByName('pos-sepet-mutasyonu', 'mark'))).toHaveLength(0);
  await expect(arama).toBeFocused();
});

test('okuyucuyla art arda okutulan barkodların hepsi sepete girer; hızlı okutma, bulunamayan ve stoğu biten kod kaybolmaz', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const [a, b, c] = ['9900100000005', '9900100000012', '9900100000029'];
  for (const [ad, barkod, stok] of [['Okutma A', a, 5], ['Okutma B', b, 1]]) {
    const id = vt.prepare('INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES (?, ?, 10)').run(ad, barkod).lastInsertRowid;
    vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)').run(id, stok);
  }
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  await page.locator('#pos-arama').click();
  // Yanıtlar gecikir: okuyucu sonraki kodu beklemeden yazar (gerçek okuyucu gibi tuş tuş, kutu doldurulmaz)
  await page.route('**/api/ilaclar?*', async (route) => {
    await new Promise((r) => { setTimeout(r, 250); });
    await route.continue();
  });
  for (const kod of [a, b, a, c, b, a]) {
    await page.keyboard.type(kod, { delay: 3 });
    await page.keyboard.press('Enter');
  }
  const adet = (ad) => page.getByRole('spinbutton', { name: `Adet · ${ad}`, exact: true });
  await expect(adet('Okutma A')).toHaveValue('3', { timeout: 10000 });
  await expect(adet('Okutma B')).toHaveValue('1');
  await expect(page.locator('#sepet-liste .cart-item')).toHaveCount(2);
  await expect(page.locator('#toast-wrap')).toContainText(`Barkod bulunamadı, sepete eklenmedi: ${c}`);
  await expect(page.locator('#toast-wrap')).toContainText('Okutma B: stokta 1 adet var');
  await expect(page.locator('#pos-arama')).toBeFocused();
  await expect(page.locator('#pos-tamamla')).toBeEnabled();
});

test('tam barkod yoksa sayısal metin bulunur ve Enter benzer ürünü sepete eklemez', async ({ page, eczam }) => {
  const aranan = '12345678';
  const ad = `Deneme Urun ${aranan}`;
  const urun = eczam.veritabani.prepare('INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES (?, ?, 10)')
    .run(ad, '9900100000005').lastInsertRowid;
  eczam.veritabani.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 1)').run(urun);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  const arama = page.locator('#pos-arama');
  await arama.fill(aranan);
  await arama.press('Enter');
  const sonuc = page.getByRole('button', { name: ad, exact: true });
  await expect(sonuc).toBeVisible();
  await expect(page.locator('#sepet-liste .cart-item')).toHaveCount(0);
  await sonuc.click();
  await expect(page.getByRole('spinbutton', { name: `Adet · ${ad}`, exact: true })).toHaveValue('1');
});

test('ilk karekod yanıtı gecikse de iki okutma sırayla sepete işlenir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  const ilkIstek = kapiOlustur();
  const ilkYanit = kapiOlustur();
  const kodlar = ['(01)08699900000001(21)DENEME1', '(01)08699900000002(21)DENEME2'];
  await page.route('**/api/ilaclar/karekod?*', async (route) => {
    const kod = new URL(route.request().url()).searchParams.get('kod');
    const sira = kodlar.indexOf(kod) + 1;
    if (sira === 1) {
      ilkIstek.ac();
      await ilkYanit.soz;
    }
    await route.fulfill({ json: {
      ilac: { id: sira, ad: `Deneme Urun ${sira}`, stok: 5, satis_fiyati: 10 },
      karekod: { seri_no: `DENEME${sira}` }
    } });
  });
  const arama = page.locator('#pos-arama');
  await arama.fill(kodlar[0]);
  await arama.press('Enter');
  await ilkIstek.soz;
  await arama.fill(kodlar[1]);
  await arama.press('Enter');
  const tamamla = page.locator('#pos-tamamla');
  const beklerkenKapali = await tamamla.isDisabled();
  ilkYanit.ac();
  await expect(page.locator('#sepet-liste .cart-item .name')).toHaveText([/Deneme Urun 1/, /Deneme Urun 2/]);
  expect(beklerkenKapali).toBe(true);
  await expect(tamamla).toBeEnabled();
  await expect(arama).toHaveValue('');
  await expect(arama).toBeFocused();
});

async function karekodluSepet(page, eczam, seriSayisi) {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  await page.route('**/api/ilaclar/karekod?*', async (route) => {
    const kod = new URL(route.request().url()).searchParams.get('kod');
    await route.fulfill({ json: {
      ilac: { id: 1, ad: 'Karekodlu Urun', stok: 50, satis_fiyati: 10, barkod: '8699900000001' },
      karekod: { seri_no: kod.replace(/^.*\(21\)/, '') }
    } });
  });
  const arama = page.locator('#pos-arama');
  for (let i = 1; i <= seriSayisi; i++) {
    await arama.fill(`(01)08699900000001(21)SERI${i}`);
    await arama.press('Enter');
    await expect(page.locator('#sepet-liste .sepet-adet')).toHaveValue(String(i));
  }
}

test('adet azaltılınca son okutulan seri çıkar, rozet ve uyarı doğru, satış tek karekod yollar', async ({ page, eczam }) => {
  await karekodluSepet(page, eczam, 2);
  await expect(page.locator('#sepet-liste .satis-rozet--basari')).toContainText('×2');
  let gonderilen = null;
  await page.route('**/api/satislar', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    gonderilen = route.request().postDataJSON();
    await route.fulfill({ status: 400, json: { error: 'deneme' } });
  });
  await page.locator('[data-action="azalt"]').click();
  await expect(page.locator('#sepet-liste .sepet-adet')).toHaveValue('1');
  await expect(page.locator('#toast-wrap')).toContainText('seri SERI2');
  await expect(page.locator('#sepet-liste .satis-rozet--basari')).toHaveText(/İTS Okutuldu/);
  await expect(page.locator('#sepet-liste .satis-rozet--basari')).not.toContainText('×');
  await expect(page.locator('#pos-karekod-rozet')).toContainText('1');
  await page.locator('#pos-tamamla').click();
  await expect.poll(() => gonderilen).not.toBeNull();
  expect(gonderilen.karekodlar).toEqual(['(01)08699900000001(21)SERI1']);
});

test('adet kutusuna yazarken ara değerler okutulan serileri silmez', async ({ page, eczam }) => {
  await karekodluSepet(page, eczam, 12);
  const adet = page.locator('#sepet-liste .sepet-adet');
  await adet.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('13');
  await expect(page.locator('#sepet-liste .sepet-adet')).toHaveValue('13');
  await expect(page.locator('#pos-karekod-rozet')).toContainText('12');
  await expect(page.locator('#toast-wrap')).not.toContainText('çıkarıldı');
  await page.locator('#pos-arama').focus();
  await expect(page.locator('#pos-karekod-rozet')).toContainText('12');
});

test('boşaltılan adet kutusu 1e dönmez; alandan çıkınca fazla seriler çıkar, boş kalırsa eski adet gelir', async ({ page, eczam }) => {
  await karekodluSepet(page, eczam, 12);
  const adet = page.locator('#sepet-liste .sepet-adet');
  await adet.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await page.waitForTimeout(1800);
  await expect(page.locator('#pos-karekod-rozet')).toContainText('12');
  await page.keyboard.type('5');
  await expect(adet).toHaveValue('5');
  await expect(page.locator('#pos-karekod-rozet')).toContainText('12');
  await page.locator('#pos-arama').focus();
  await expect(page.locator('#pos-karekod-rozet')).toContainText('5');
  await adet.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await page.locator('#pos-arama').focus();
  await expect(adet).toHaveValue('5');
});

test('kasa sayfasından çıkınca geciken parti yanıtı başka sayfada onay açmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  await page.route('**/api/ilaclar/karekod?*', (route) => route.fulfill({ json: {
    ilac: { id: 1001, ad: 'Deneme Urun 1', stok: 5, satis_fiyati: 10 },
    karekod: { seri_no: 'DENEME1', parti_no: 'DENEME', skt: '2099-09-30' }
  } }));
  const partiIstegi = kapiOlustur();
  const partiYaniti = kapiOlustur();
  await page.route('**/api/ilaclar/1001/partiler', async (route) => {
    partiIstegi.ac();
    await partiYaniti.soz;
    await route.fulfill({ json: [{ parti_no: 'DENEME2', miktar: 1, skt: '2099-08-31' }] });
  });
  const arama = page.locator('#pos-arama');
  await arama.fill('(01)08699900000001(21)DENEME1');
  await arama.press('Enter');
  await partiIstegi.soz;
  await page.evaluate(() => { window.location.hash = '#anasayfa'; });
  await expect(page.locator('.operasyon-kpi > strong').first()).toBeVisible();
  await expect(page.locator('#sakli-sayfalar [data-sakli-sayfa="satis"]')).toHaveCount(1);
  partiYaniti.ac();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('hafif kip pencere ve görünüm çubuğu geçişlerini keser, klavye ve kayıtlı tercih çalışır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.addInitScript(() => localStorage.setItem('eczam:anasayfa-gorunum', 'klasik'));
  await page.goto(eczam.base + '/#anasayfa');
  const cubuk = page.locator('.gorunum-cubugu button').first();
  const gecis = (el) => getComputedStyle(el).transitionProperty;
  expect(await cubuk.evaluate(gecis)).toContain('background');
  await page.evaluate(() => window.EczamHafifKip.ayarla(true));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-hafif', '1');
  await cubuk.focus();
  await expect(cubuk).toBeFocused();
  expect(await cubuk.evaluate(gecis)).toBe('none');
  await page.goto(eczam.base + '/#satis');
  const ac = page.locator('#pos-musteri-ekle');
  await ac.press('Enter');
  const pencere = page.locator('#hizli-musteri-form');
  await expect(pencere.locator('[name="ad_soyad"]')).toBeFocused();
  expect(await pencere.locator('button').first().evaluate(gecis)).toBe('none');
  await page.keyboard.press('Escape');
  await expect(pencere).toHaveCount(0);
  await expect(ac).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  const altCubuk = page.locator('.alt-cubuk a').first();
  await expect(altCubuk).toBeVisible();
  await page.evaluate(() => { document.documentElement.dataset.tasarim = 'klasik'; });
  expect(await altCubuk.evaluate(gecis)).toBe('none');
  await page.evaluate(() => window.EczamHafifKip.ayarla(false));
  expect(await altCubuk.evaluate(gecis)).toContain('flex-basis');
});

test('geciken destek kartlari ilk KPI yi bekletmez; fatura karti ve rozeti sonradan bagimsiz dolar', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const vt = eczam.veritabani;
  vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tedarikci_ad, tarih, toplam) VALUES (1, 'elle', 'okundu', 'HIZ-F1', 'Deneme Depo 1', '2025-04-10', 240)").run();

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.setViewportSize({ width: 1366, height: 768 });

  const destekKapi = kapiOlustur();
  let bekleyenDestek = 0;
  await page.route(DESTEK_DESEN, async (route) => {
    bekleyenDestek += 1;
    await destekKapi.soz;
    await route.continue();
  });

  await page.goto(eczam.base + '/login.html', { waitUntil: 'load' });
  await page.fill('#kullanici_adi', 'admin');
  await page.fill('#sifre', eczam.sifre);
  await page.click('#login-form button[type="submit"]');

  // Tum destek karti istekleri kapida beklerken ilk KPI cizilir.
  const kpiDeger = page.locator('.operasyon-kpi > strong').first();
  await kpiDeger.waitFor({ state: 'visible', timeout: 20000 });
  // Banko tahtası aynı sayfanın ikinci panosudur; istekler sürerken de açılır
  await page.evaluate(() => { window.location.hash = '#anasayfa?pano=banko'; });
  await expect(page.locator('.v15-kpiler .v15-kpi-deger').first()).toBeVisible();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  expect(bekleyenDestek).toBeGreaterThan(0);
  await expect(page.locator('.v15-kpiler')).toContainText('Bugünkü ciro');
  await expect(page.locator('.v15-kpiler')).toContainText('Stok uyarıları');
  await expect(page.locator('.v15-card', { hasText: 'Deneme Depo 1' })).toHaveCount(0);
  const ilkKutu = await page.locator('.v15-kpi[data-kpi="hedef"]').boundingBox();

  // Destek karti kapisi acilinca fatura karti ve ust serit rozeti bagimsiz olarak gelir.
  destekKapi.ac();
  await expect(page.locator('.v15-card', { hasText: 'Deneme Depo 1' })).toBeVisible({ timeout: 10000 });
  const faturaLink = page.locator('a.v15-tool[data-ribbon="faturalar"]');
  await expect(faturaLink).toHaveAttribute('href', '#faturalar?durum=onay_bekleyen');
  await expect(faturaLink.locator('.v15-cnt')).toHaveText('1');

  // Destek kartlari geldikten sonra hedef KPI kartinin yuksekligi kaymaz.
  const sonKutu = await page.locator('.v15-kpi[data-kpi="hedef"]').boundingBox();
  expect(Math.abs(sonKutu.height - ilkKutu.height)).toBeLessThanOrEqual(8);
  expect(hatalar).toEqual([]);
});

test('yeni rotaya gecildiginde geciken ana sayfa destek karti yaniti yeni sayfayi bozmaz', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });

  const destekKapi = kapiOlustur();
  await page.route(DESTEK_DESEN, async (route) => {
    await destekKapi.soz;
    await route.continue();
  });

  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  await page.locator('.v15-kpiler .v15-kpi-deger').first().waitFor({ state: 'visible', timeout: 20000 });

  // Destek kartlari donmeden baska bir rotaya gec.
  await page.locator('.v15-tool[href="#ilaclar"]').click();
  await expect(page).toHaveURL(/#ilaclar$/);

  // Eski destek karti yanitlari simdi doner; yeni sayfayi bozmamali.
  destekKapi.ac();
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(/#ilaclar$/);
  await expect(page.locator('.v15-board')).toHaveCount(0);
  expect(hatalar).toEqual([]);
});

test('kasiyer rolunde fatura ve yonetici destek kartlari istenmez, ilk KPI hemen cizilir', async ({ page, eczam }) => {
  const istekler = [];
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  page.on('request', (r) => {
    if (r.url().includes('/api/')) istekler.push(r.url());
  });

  const sifre = 'HizButce-kasiyer-7x!';
  const { hash, salt } = hashPassword(sifre);
  eczam.veritabani.prepare("UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0 WHERE kullanici_adi = 'kasiyer'").run(hash, salt);
  const yanit = await page.request.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: 'kasiyer', sifre } });
  expect(yanit.status()).toBe(200);

  const destekKapi = kapiOlustur();
  let bekleyenDestek = 0;
  await page.route(DESTEK_DESEN, async (route) => {
    bekleyenDestek += 1;
    await destekKapi.soz;
    await route.continue();
  });

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  await expect(page.locator('.v15-kpiler .v15-kpi-deger').first()).toBeVisible({ timeout: 20000 });
  expect(bekleyenDestek).toBeGreaterThan(0);

  destekKapi.ac();
  await page.waitForLoadState('networkidle');

  expect(istekler.filter((u) => /\/api\/(faturalar|emanetler|stok-analizi|satislar\/sgk-gruplari|kamu)/.test(u))).toEqual([]);
  await expect(page.locator('.v15-fpill[data-filtre="emanet"]')).toHaveCount(0);
  await expect(page.locator('a.v15-tool[data-ribbon="faturalar"]')).toHaveCount(0);
  expect(hatalar).toEqual([]);
});
