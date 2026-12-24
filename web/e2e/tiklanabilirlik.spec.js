/* global window, document, location, innerWidth, innerHeight, scrollX, scrollY, getComputedStyle */
const { test, expect, girisYap } = require('./yardimcilar');
const app = require('../server/app');

// Ekrandaki açık her düğme ve bağlantının ortasına fareyle basılabiliyor mu: o noktadaki en üst öğe kendisi ya da içindeki öğe olmalı.
// Alt gezinme gibi sabit bir alanın altına denk gelen öğe ortaya kaydırılıp yeniden bakılır; yine örtülüyse hatadır.
const ortulenler = (page) => page.evaluate(() => {
  const nokta = (el) => {
    // Birden çok satıra bölünen bağlantıda ilk parçanın ortası
    const k = el.getClientRects()[0];
    return k && { x: k.left + k.width / 2, y: k.top + k.height / 2, en: k.width, boy: k.height };
  };
  const ekranda = (el) => {
    const n = nokta(el);
    if (!n || n.en < 2 || n.boy < 2 || !el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) return false;
    if (n.x < 0 || n.y < 0 || n.x >= innerWidth || n.y >= innerHeight) return false;
    // Kaydırılan kutunun dışında kalan öğe zaten görünmez. Mutlak konumlu öğeyi, konumlandırıldığı kutunun içindeki
    // kaydırma kutuları kesmez (ilk sürümdeki örtülen "Fatura ekle" böyleydi).
    let kap = getComputedStyle(el).position === 'absolute' ? el.offsetParent : null;
    for (let u = el.parentElement; u && u !== document.body; u = u.parentElement) {
      const stil = getComputedStyle(u);
      if (u === kap) kap = null;
      if (!kap && /(auto|scroll|hidden|clip)/.test(stil.overflowX + stil.overflowY)) {
        const k = u.getBoundingClientRect();
        if (n.x < k.left || n.x > k.right || n.y < k.top || n.y > k.bottom) return false;
      }
      if (stil.position === 'fixed') break;
      if (!kap && stil.position === 'absolute') kap = u.offsetParent;
    }
    return true;
  };
  const ustte = (el) => {
    const n = nokta(el);
    const ust = document.elementFromPoint(n.x, n.y);
    return el === ust || el.contains(ust) ? null : ust;
  };
  const ad = (el) => el ? `${el.tagName}${el.id ? '#' + el.id : ''}${typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : ''}` : 'yok';
  const sorun = [];
  let bakilan = 0;
  for (const el of document.querySelectorAll('button:not(:disabled), a[href], summary')) {
    if (!ekranda(el)) continue;
    if (el.closest('#content, .sayfa-eylemler')) bakilan += 1;
    if (!ustte(el)) continue;
    const yer = [scrollX, scrollY];
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const ust = ustte(el);
    if (ust) sorun.push(`${ad(el)} "${el.textContent.trim().slice(0, 30)}" örten: ${ad(ust)}`);
    window.scrollTo(...yer);
  }
  return { sorun, bakilan };
});

// Sayfanın ana (dolu) düğmesi: önce başlık satırında, yoksa içerikte ilk görünen
const anaDugme = (page) => page.evaluateHandle(() => {
  const gorunur = (e) => e.checkVisibility({ checkVisibilityCSS: true }) && !e.closest('[hidden]');
  const aday = (kok, s) => [...document.querySelectorAll(kok)].flatMap((k) => [...k.querySelectorAll(s)]).find(gorunur);
  return aday('.sayfa-eylemler', '.islem-menu--ana > summary, .ez-top-cta, button:not(.secondary, .satir-menu-liste *)')
    || aday('#content', 'button:not(.secondary, .danger, :disabled, [role="tab"], [aria-pressed], td *)') || null;
});

// Adres değişince sayfa hazır sayılmaz: süren istek kalmayıp içerik yarım saniye boyunca değişmeyince denetlenir.
// (waitForLoadState('networkidle') ilk yüklemeden sonra hemen döner; sayfalar çizilmeden denetlenmiş olur.)
function sayfaBekleyici(page) {
  const suren = new Set();
  page.on('request', (i) => { if (i.resourceType() !== 'eventsource') suren.add(i); });
  for (const olay of ['requestfinished', 'requestfailed']) page.on(olay, (i) => suren.delete(i));
  return async (sayfa) => {
    let onceki = '';
    let sabit = 0;
    await expect.poll(async () => {
      const simdi = await page.evaluate(() => { const c = document.getElementById('content'); return c.innerText.trim() && `${c.innerHTML.length}:${c.scrollHeight}`; });
      sabit = simdi && simdi === onceki && !suren.size ? sabit + 1 : 0;
      onceki = simdi;
      return sabit;
    }, { message: `${sayfa} çizilip durulmadı`, intervals: [100], timeout: 20000 }).toBeGreaterThanOrEqual(5);
  };
}

// 683 piksel, 1366 piksellik ekranın %200 yakınlaştırılmış hâlidir
for (const [en, boy] of [[390, 844], [683, 384], [1100, 768], [1366, 768], [1920, 1080]]) {
  test(`her sayfada ${en} pikselde görünen düğme ve bağlantılar örtülmez, ana düğme fareyle tıklanır`, async ({ page, eczam }) => {
    test.setTimeout(420000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: en, height: boy });
    await girisYap(page.request, eczam);
    const cizilsin = sayfaBekleyici(page);
    await page.goto(eczam.base + '/#anasayfa');
    await expect(page.locator('#tam-menu a[data-key]').first()).toBeAttached();
    const sayfalar = await page.evaluate(() => [...new Set([...document.querySelectorAll('#tam-menu a[data-key]')].map((a) => a.dataset.key))]);
    expect(sayfalar.length).toBeGreaterThan(50);
    const sorunlar = [];
    const bakilanlar = {};
    const anaDugmeler = {};
    for (const sayfa of sayfalar) {
      app.locals.apiSinirlayici.sifirla();
      await page.evaluate((k) => { location.hash = k; }, sayfa);
      await expect(page.locator(`.ust-nav a[data-key="${sayfa}"][aria-current="page"]`)).toHaveCount(1);
      await cizilsin(sayfa);
      await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
      const { sorun, bakilan } = await ortulenler(page);
      bakilanlar[sayfa] = bakilan;
      sorunlar.push(...sorun.map((s) => `${sayfa}: ${s}`));

      const dugme = (await anaDugme(page)).asElement();
      if (!dugme) continue;
      anaDugmeler[sayfa] = await dugme.evaluate((e) => e.textContent.trim());
      await dugme.evaluate((e) => {
        e.scrollIntoView({ block: 'center' });
        // İşlem başlatılmaz; yalnız tıklamanın düğmeye ulaştığı yazılır
        window.addEventListener('click', (o) => {
          window.__ulasti = e.contains(o.target);
          o.preventDefault();
          o.stopImmediatePropagation();
        }, { capture: true, once: true });
        window.__ulasti = false;
      });
      const k = await dugme.boundingBox();
      await page.mouse.click(k.x + k.width / 2, k.y + k.height / 2);
      if (!(await page.evaluate(() => window.__ulasti))) sorunlar.push(`${sayfa}: ana düğmeye fareyle basılamadı: ${await dugme.evaluate((e) => e.textContent.trim())}`);
    }
    expect(sorunlar).toEqual([]);
    // Boş sayfaya bakıp geçmiş olmasın: içerikteki düğmeler gerçekten denetlendi
    expect(anaDugmeler.faturalar).toBe('Fatura ekle');
    expect(Object.values(bakilanlar).filter(Boolean).length, JSON.stringify(bakilanlar)).toBeGreaterThan(sayfalar.length * 0.8);
  });
}

test('sayfanın düğmeleri başlık satırındadır, sayfadan çıkınca kalkar, dönünce çalışır', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  const ortasinaBas = async (secici) => {
    await expect(page.locator(secici)).toBeVisible();
    const k = await page.locator(secici).boundingBox();
    await page.mouse.click(k.x + k.width / 2, k.y + k.height / 2);
  };
  await page.goto(eczam.base + '/#faturalar');
  for (const menu of ['#fa-ekle', '#fa-diger']) {
    await ortasinaBas(`.sayfa-eylemler ${menu} > summary`);
    await expect(page.locator(menu)).toHaveAttribute('open', '');
    await page.keyboard.press('Escape');
  }
  await page.locator('[data-fa-ana="odemeler"]').click();
  await expect(page.locator('#fa-ekle')).toHaveCount(0);
  await page.locator('[data-fa-ana="faturalar"]').click();
  await expect(page.locator('#fa-ekle')).toHaveCount(1);
  await page.evaluate(() => { location.hash = 'giderler'; });
  await expect(page.locator('.sayfa-eylemler #yeni-gider-btn')).toBeVisible();
  await expect(page.locator('#fa-ekle')).toHaveCount(0);
  await ortasinaBas('#yeni-gider-btn');
  await page.locator('#gider-form [name="aciklama"]').fill('Deneme kaydı');
  await page.evaluate(() => { location.hash = 'musteriler'; });
  await ortasinaBas('#yeni-musteri-btn');
  await expect(page.locator('.modal form')).toBeVisible();
  await expect(page.locator('#yeni-gider-btn')).toHaveCount(0);
  // Yarım işi olan sayfa saklanır; düğmesi de onunla geri gelir
  await page.locator('.modal [data-action="kapat"]').click();
  await page.evaluate(() => { location.hash = 'giderler'; });
  await expect(page.locator('#gider-form [name="aciklama"]')).toHaveValue('Deneme kaydı');
  await page.locator('#gider-form [data-action="kapat"]').click();
  await expect(page.locator('#yeni-musteri-btn')).toHaveCount(0);
  await ortasinaBas('#yeni-gider-btn');
  await expect(page.locator('#gider-form')).toBeVisible();
});
