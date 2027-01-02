/* global NAV, menuIcinRolUygunMu, location, document, window */
// Gorunum: gece modunda ve klasik gorunumde butun sayfalarda okunmayan yazi yok; renk secenegi kaldirildi;
// 1440 pikselden dar ekranda sag panel cekmece; yuzen dugme alt seridi ortmez; telefonda baslik kesilmez;
// indirim yokken "-0,00 TL" yazmaz; oturum kilitliyken biterse yeniden giriste sifre ikinci kez sorulmaz.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce' });

test.describe('fatura listesinin ilk çizim kontrastı', () => {
  test.use({ reducedMotion: 'no-preference' });
  for (const tasarim of ['cam', 'klasik']) {
    for (const sema of ['light', 'dark']) {
      // Tek güncel palet mavi; eski turuncu tercihi de maviye taşınır.
      for (const renk of ['mavi', 'turuncu']) {
        test(`liste kontrastı: ${tasarim}/${sema}/${renk}`, async ({ page, eczam }) => {
          await page.emulateMedia({ colorScheme: sema });
          await page.addInitScript(({ tasarim, renk }) => {
            localStorage.setItem('eczanem-tema', 'sistem');
            localStorage.setItem('eczanem-tasarim', tasarim);
            localStorage.setItem('eczanem-renk', renk);
          }, { tasarim, renk });
          const asil = Number(eczam.veritabani.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, toplam, kdv) VALUES (1, 'elle', 'okundu', 'SENTETIK-KONTRAST', 110, 10)").run().lastInsertRowid);
          eczam.veritabani.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, hata) VALUES (1, 'foto', 'hata', ?)")
            .run(`Bu belge #${asil} numaralı faturayla eşleşiyor.`);
          await girisYap(page.request, eczam);
          await page.goto(eczam.base + '/#faturalar');
          const kart = page.locator('#fa-liste-kart');
          await expect(kart).toContainText('Mükerrer belge');
          await expect(page.locator('html')).toHaveAttribute('data-renk', 'mavi');
          expect(await page.locator('html').getAttribute('data-tasarim')).toBe(tasarim === 'cam' ? 'cam' : null);
          expect(await page.locator('html').getAttribute('data-theme')).toBe(sema === 'dark' ? 'dark' : null);
          await expect(page.locator('#content > #fa-govde')).toHaveCSS('animation-name', 'none');
          // Süre beklemek yerine giriş animasyonunu ilk/ara/son karelerde örnekle.
          for (const oran of [0, 0.25, 0.5, 0.75, 1]) {
            const opakliklar = await kart.evaluate((el, oran) => {
              const atalar = [];
              for (let ata = el; ata; ata = ata.parentElement) atalar.push(ata);
              const ogeler = [...atalar, ...el.querySelectorAll('*')];
              const animasyonlar = new Set(ogeler.flatMap((oge) => oge.getAnimations()));
              for (const animasyon of animasyonlar) {
                animasyon.pause();
                const { delay, duration } = animasyon.effect.getTiming();
                animasyon.currentTime = delay + Number(duration) * oran;
              }
              return ogeler.map((oge) => ({ oge: oge.id || oge.tagName, opacity: window.getComputedStyle(oge).opacity }));
            }, oran);
            expect(opakliklar.filter((o) => o.opacity !== '1'), `kare: ${oran}`).toEqual([]);
            const sonuc = await new AxeBuilder({ page }).include('#fa-liste-kart').withRules(['color-contrast']).analyze();
            expect(sonuc.violations, `kare: ${oran}`).toEqual([]);
            expect(sonuc.passes.some((kural) => kural.id === 'color-contrast')).toBe(true);
          }
        });
      }
    }
  }
});

async function kontrastIhlalleri(page) {
  const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
  return violations.flatMap((v) => v.nodes.map((n) => {
    const d = n.any.map((x) => x.data).find((x) => x && x.contrastRatio);
    return `${n.target.join(' ')} ${d ? `${d.fgColor}/${d.bgColor}=${d.contrastRatio}` : ''}`;
  }));
}

for (const [ad, ayar] of [['gece modu', { 'eczanem-tema': 'dark' }], ['klasik görünüm', { 'eczanem-tasarim': 'klasik' }]]) {
  test(`${ad}: bütün sayfalarda yazı zemine göre okunur`, async ({ page, eczam }) => {
    test.setTimeout(240000);
    await page.addInitScript((a) => { for (const [k, v] of Object.entries(a)) localStorage.setItem(k, v); }, ayar);
    await girisYap(page.request, eczam);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto(eczam.base + '/#anasayfa');
    await page.waitForLoadState('networkidle');
    const sayfalar = await page.evaluate(() => NAV.filter((n) => menuIcinRolUygunMu(n)).map((n) => n.key));
    const sorunlar = [];
    for (const key of sayfalar) {
      await page.evaluate((k) => { location.hash = '#' + k; }, key);
      await page.waitForTimeout(400);
      await page.waitForLoadState('networkidle');
      for (const s of await kontrastIhlalleri(page)) sorunlar.push(`${key}: ${s}`);
    }
    expect(sorunlar).toEqual([]);
  });
}

test('renk seçeneği kaldırıldı: eski "turuncu" kaydı mavi paletle açılır, ayarlarda renk seçimi yok', async ({ page, eczam }) => {
  await page.addInitScript(() => localStorage.setItem('eczanem-renk', 'turuncu'));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await expect(page.locator('html')).toHaveAttribute('data-renk', 'mavi');
  expect(await kontrastIhlalleri(page)).toEqual([]);
});

test('1366 piksel: sağ panel karta tıklayınca sağdan açılır, Esc ile kapanır; 1440 pikselde tahtanın yanında durur', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const sid = Number(vt.prepare("INSERT INTO satislar (sube_id, kullanici_id, ara_toplam, toplam_tutar, odeme_tipi) VALUES (1, 1, 12.5, 12.5, 'nakit')").run().lastInsertRowid);
  vt.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, 1, 'X', 1, 12.5, 1, 12.5)").run(sid);
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  const panel = page.locator('#v15-ins');
  await expect(panel).toBeHidden();
  const kart = page.locator(`.v15-card[data-kid="satis-${sid}"]`);
  await kart.click();
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('12,50');
  const kutu = await panel.boundingBox();
  expect(kutu.x + kutu.width).toBeLessThanOrEqual(1366 + 1);
  expect(kutu.width).toBeLessThanOrEqual(400);
  await expect(panel.locator('.v15-ins-kapat')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(kart).toBeFocused();
  // Kapat dugmesi de kapatir
  await kart.click();
  await panel.locator('.v15-ins-kapat').click();
  await expect(panel).toBeHidden();

  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(panel).toBeVisible();
  await expect(panel.locator('.v15-ins-kapat')).toBeHidden();
  const tahta = await page.locator('.v15-board').boundingBox();
  const yan = await panel.boundingBox();
  expect(yan.x).toBeGreaterThan(tahta.x + tahta.width - 1);
});

test('yüzen "Hızlı satış" düğmesi sayfanın sonunda alt şeridin ve sağ paneldeki düğmelerin üstüne binmez', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1600, height: 760 });
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  await expect(page.locator('#nav-hizli-satis')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.locator('#content').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(200);
  const ust = (a, b) => !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
  const fab = await page.locator('#nav-hizli-satis').boundingBox();
  for (const secici of ['.v15-footer', '.v15-srow .v15-sbtn >> nth=-1', '.v15-f12']) {
    const k = await page.locator(secici).boundingBox();
    expect(ust(fab, k), secici).toBe(false);
  }
});

test('telefonda sayfa başlığı kesilmez', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const ekran of ['anasayfa', 'ilaclar', 'musteriler']) {
    await page.goto(eczam.base + '/#' + ekran);
    const baslik = page.locator('#page-title');
    await expect(baslik).not.toHaveText(/Yükleniyor/);
    const kesik = await baslik.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(kesik, ekran).toBe(false);
  }
});

test('kasada indirim yokken "-0,00 TL" yazmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  await expect(page.locator('#pos-indirim-tutari')).toHaveText('0,00 TL');
});

test('oturum kilitliyken biterse yeniden girişte şifre ikinci kez sorulmaz; giriş sayfasını açmak kilidi atlatmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await page.evaluate(() => sessionStorage.setItem('eczanem-kilitli', '1'));
  // Oturum kilitliyken biter; giris sayfasini yalnizca acmak bayragi silmez. Acik ana sayfa oturumun
  // bittigini gorup kendisi de giris sayfasina yonlenir; yarismasin diye once sayfadan cikilir
  // (sessionStorage ayni sekmede kalir).
  await page.goto('about:blank');
  await page.request.post(eczam.base + '/api/auth/logout');
  await page.goto(eczam.base + '/login.html');
  await expect(page.locator('#kullanici_adi')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('eczanem-kilitli'))).toBe('1');
  await page.fill('#kullanici_adi', 'admin');
  await page.fill('#sifre', eczam.sifre);
  await page.locator('#login-form button[type="submit"]').click();
  await page.waitForURL(/index\.html|\/$|#/);
  await expect(page.locator('.operasyon-kpiler')).toBeVisible();
  await expect(page.locator('#ekran-kilidi')).toHaveCount(0);
});

test('kilitliyken geçilen sayfa kilit açılınca kendiliğinden yüklenir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  await expect(page.locator('.v15-board')).toBeVisible();
  // Oturum sunucuda kilitlenir (ör. başka sekme); açık sayfa bunu ilk istekte öğrenir
  expect((await page.request.post(eczam.base + '/api/auth/kilitle')).ok()).toBeTruthy();
  await page.evaluate(() => { globalThis.location.hash = '#tedarikciler'; });
  await expect(page.locator('#ekran-kilidi')).toBeVisible();
  await expect(page.locator('#sayfa-yeniden')).toHaveCount(1);
  await page.locator('#ekran-kilidi input[type="password"]').fill(eczam.sifre);
  await page.keyboard.press('Enter');
  await expect(page.locator('#ekran-kilidi')).toHaveCount(0);
  await expect(page.locator('#sayfa-yeniden')).toHaveCount(0);
  await expect(page.locator('#content, main').first()).not.toContainText('Ekran kilitli');
});

test('yüzen "Hızlı satış" düğmesi hiçbir sayfada sayfanın son satırını örtmez', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 700 });
  for (const ekran of ['kasa-kapanisi', 'ilaclar', 'veresiye']) {
    await page.goto(eczam.base + '/#' + ekran);
    await expect(page.locator('#nav-hizli-satis')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect.poll(() => page.locator('#content :visible').count()).toBeGreaterThan(5);
    // Sayfanin en altina inilir; son ogenin alt kenari dugmenin ust kenarindan yukarida kalmali
    const sonuc = await page.evaluate(() => {
      const icerik = document.getElementById('content');
      window.scrollTo(0, document.body.scrollHeight);
      icerik.scrollTop = icerik.scrollHeight;
      const ogeler = [...icerik.querySelectorAll('*')].filter((el) => el.offsetParent && el.getBoundingClientRect().height > 0);
      const fab = document.getElementById('nav-hizli-satis').getBoundingClientRect();
      // Düğme üst şerittedir: sona inilince son satır şeridin altında kalmaz ve ekranın içinde biter
      const enAlt = Math.max(...ogeler.map((el) => el.getBoundingClientRect().bottom));
      return { enAlt, fabAlt: fab.bottom, boy: window.innerHeight };
    });
    expect(sonuc.enAlt, ekran).toBeGreaterThan(sonuc.fabAlt);
    expect(sonuc.enAlt, ekran).toBeLessThanOrEqual(sonuc.boy + 1);
  }
});
