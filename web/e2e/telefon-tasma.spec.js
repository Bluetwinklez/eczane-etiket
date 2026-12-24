/* global NAV, TITLES, menuIcinRolUygunMu, location, document, window, getComputedStyle */
// Telefon genisliginde (390x844 ve 360x640) menudeki butun sayfalar uc rolle acilir ve duzen hatalari aranir:
// yatay tasma, ekran disinda kalan ya da ustu kapanan dugme/baglanti, 36 px'ten kucuk dokunma hedefi.
// Her sayfada "Yeni/Ekle" dugmesiyle bir pencere de acilir ve pencere ayni denetimlerden gecer.
const { test, expect } = require('./yardimcilar');
const { hashPassword } = require('../server/db');

const EN_AZ_HEDEF = 36;
// Sayfanın ana düğmeleri başlık satırındaki yuvadadır.
const EYLEMLER = '#content button, #content a.btn, #content [role=button], #sayfa-ozel button';
const GORUNUMLER = [{ ad: '390x844', width: 390, height: 844 }, { ad: '360x640', width: 360, height: 640 }];

async function rolIleGir(page, eczam, rol) {
  const sifre = 'Tarama-' + rol + '-9x!';
  const { hash, salt } = hashPassword(sifre);
  const sonuc = eczam.veritabani.prepare(`UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0
    WHERE kullanici_adi = ?`).run(hash, salt, rol);
  expect(sonuc.changes, rol + ' kullanicisi hazir veride olmali').toBe(1);
  const yanit = await page.request.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: rol, sifre } });
  expect(yanit.status()).toBe(200);
}

// Tarayicida calisir: kok (sayfa icerigi ya da pencere) icindeki etkilesimli ogeleri denetler
function denetle({ kokSecici, enAzHedef }) {
  const sorunlar = [];
  const vw = document.documentElement.clientWidth;
  const kok = document.querySelector(kokSecici);
  if (!kok) return ['kok bulunamadi: ' + kokSecici];
  const tasma = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (tasma > 1) sorunlar.push(`sayfa ${tasma}px yana tasiyor`);
  const ad = (e) => {
    const metin = (e.getAttribute('aria-label') || e.getAttribute('title') || e.innerText || e.value || e.id || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    return `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}"${metin}"`;
  };
  const gorunurMu = (e) => {
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    for (let n = e; n && n !== document.body; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0' || n.hidden) return false;
      if (n.tagName === 'DETAILS' && !n.open && e.tagName !== 'SUMMARY' && !e.closest('summary')) return false;
    }
    return true;
  };
  const hepsi = [...kok.querySelectorAll('button, a[href], [role=button], input:not([type=hidden]), select, textarea, summary')]
    .filter((e) => !e.closest('.sidebar, #asistan-pencere, .cekmece-perde, [aria-hidden=true]') && gorunurMu(e) && !e.disabled);
  const gorulen = new Set();
  const ornekler = [];
  for (const e of hepsi) {
    const imza = e.tagName + '|' + (e.innerText || e.value || e.id || e.name || '').slice(0, 30);
    if (gorulen.has(imza)) continue;
    gorulen.add(imza);
    ornekler.push(e);
    if (ornekler.length >= 70) break;
  }
  const kaydirmaKutusu = (e) => {
    const kaplar = [];
    for (let n = e.parentElement; n && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.overflowX !== 'visible') kaplar.push({ n, kaydirilir: s.overflowX === 'auto' || s.overflowX === 'scroll' });
    }
    return kaplar;
  };
  for (const e of ornekler) {
    e.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = e.getBoundingClientRect();
    const kaplar = kaydirmaKutusu(e);
    const kaydirilabilir = kaplar.some((k) => k.kaydirilir);
    if (!kaydirilabilir && (r.left < -1 || r.right > vw + 1)) {
      sorunlar.push(`${ad(e)} ekran disinda (x ${Math.round(r.left)}..${Math.round(r.right)}, genislik ${vw})`);
    }
    for (const k of kaplar) {
      if (k.kaydirilir) continue;
      const kr = k.n.getBoundingClientRect();
      if (r.right > kr.right + 1 || r.left < kr.left - 1) {
        sorunlar.push(`${ad(e)} kapsayicisinda kesiliyor (${ad(k.n)} x ${Math.round(kr.left)}..${Math.round(kr.right)}, oge ${Math.round(r.left)}..${Math.round(r.right)})`);
        break;
      }
    }
    // Ustunu baska bir sey (alt cubuk, yapay zeka dugmesi) kapatiyor mu
    if (!kaplar.some((k) => k.kaydirilir && k.n.scrollWidth > k.n.clientWidth + 1 && (r.left < k.n.getBoundingClientRect().left || r.right > k.n.getBoundingClientRect().right))) {
      const x = Math.min(Math.max(r.left + r.width / 2, 1), vw - 1);
      const y = r.top + r.height / 2;
      if (y > 0 && y < window.innerHeight) {
        const ust = document.elementFromPoint(x, y);
        if (ust && ust !== e && !e.contains(ust) && !ust.contains(e) && !(e.labels && [...e.labels].some((l) => l.contains(ust)))) {
          if (ust.closest('#alt-cubuk, #asistan-ac, #asistan-pencere, #hs-fab, .toast-wrap, .topbar')) sorunlar.push(`${ad(e)} ustunu ${ad(ust)} kapatiyor`);
        }
      }
    }
    const tur = (e.getAttribute('type') || '').toLowerCase();
    const kutu = e.tagName === 'INPUT' && (tur === 'checkbox' || tur === 'radio');
    const satirIci = e.tagName === 'A' && getComputedStyle(e).display === 'inline';
    if (!kutu && !satirIci && e.tagName !== 'TEXTAREA' && (r.width < enAzHedef - 0.5 || r.height < enAzHedef - 0.5)) {
      sorunlar.push(`${ad(e)} dokunma hedefi kucuk (${Math.round(r.width)}x${Math.round(r.height)})`);
    }
  }
  return sorunlar;
}

for (const gorunum of GORUNUMLER) {
  for (const rol of ['admin', 'eczaci', 'kasiyer']) {
    test(`telefon ${gorunum.ad}: ${rol} butun sayfalar ve ekle pencereleri tasmaz`, async ({ page, eczam }) => {
      test.setTimeout(420000);
      await page.setViewportSize({ width: gorunum.width, height: gorunum.height });
      const sorunlar = [];
      const goster = process.env.ECZAM_TASMA_DOKUM === '1';
      let sayfa = 'giris';
      page.on('pageerror', (hata) => sorunlar.push(`${sayfa}: tarayici hatasi: ${hata.message}`));
      await rolIleGir(page, eczam, rol);
      await page.goto(eczam.base);
      await expect(page.locator('#page-title')).toHaveText('Günün Özeti');
      const menu = await page.evaluate(() => NAV.filter((n) => menuIcinRolUygunMu(n)).map((n) => n.key));
      expect(menu.length).toBeGreaterThan(20);
      let pencereSayisi = 0;

      for (const anahtar of menu) {
        sayfa = anahtar;
        await page.evaluate((k) => { location.hash = '#' + k; }, anahtar);
        await expect(page.locator('#page-title')).toHaveText(await page.evaluate((k) => TITLES[k] || '', anahtar));
        await page.waitForLoadState('networkidle');
        await expect.poll(() => page.locator('#content').evaluate((icerik) => icerik.innerHTML.length)).toBeGreaterThanOrEqual(80);
        await page.waitForTimeout(450);
        for (const kokSecici of ['#content', '#sayfa-ozel']) {
          for (const s of await page.evaluate(denetle, { kokSecici, enAzHedef: EN_AZ_HEDEF })) sorunlar.push(`${anahtar}: ${s}`);
        }
        await page.evaluate(() => window.scrollTo(0, 0));

        // "Yeni / Ekle" penceresi
        const dugmeler = await page.locator(EYLEMLER).evaluateAll((liste) => liste
          .map((e, i) => ({ i, metin: (e.innerText || '').replace(/\s+/g, ' ').trim(), gorunur: e.getBoundingClientRect().width > 0 && !e.disabled }))
          .filter((o) => o.gorunur && /^(\+|yeni\b|ekle\b|.{0,25}\bekle$|.{0,20}\byeni\b)/i.test(o.metin)).slice(0, 2));
        for (const d of dugmeler) {
          const tumu = page.locator(EYLEMLER);
          const hedef = tumu.nth(d.i);
          if (!(await hedef.isVisible())) continue;
          await hedef.scrollIntoViewIfNeeded();
          const once = page.url();
          await hedef.click({ timeout: 3000 }).catch(() => {});
          const pencere = page.locator('.modal-backdrop .modal, .hs-pencere, dialog[open]').first();
          const acildi = await pencere.waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false);
          if (!acildi) {
            if (page.url() !== once) await page.evaluate((k) => { location.hash = '#' + k; }, anahtar);
            continue;
          }
          pencereSayisi++;
          await page.waitForTimeout(350);
          const kok = await page.evaluate(() => {
            const m = document.querySelector('.modal-backdrop .modal') ? '.modal-backdrop .modal' : (document.querySelector('.hs-pencere') ? '.hs-pencere' : 'dialog[open]');
            return m;
          });
          for (const s of await page.evaluate(denetle, { kokSecici: kok, enAzHedef: EN_AZ_HEDEF })) sorunlar.push(`${anahtar} [pencere "${d.metin.slice(0, 20)}"]: ${s}`);
          const olcu = await page.evaluate((k) => {
            const m = document.querySelector(k);
            const r = m.getBoundingClientRect();
            const s = getComputedStyle(m);
            return { sol: r.left, sag: r.right, ust: r.top, alt: r.bottom, vw: document.documentElement.clientWidth, vh: window.innerHeight,
              kaydirilir: m.scrollHeight <= m.clientHeight + 1 || s.overflowY === 'auto' || s.overflowY === 'scroll' };
          }, kok);
          if (olcu.sol < -1 || olcu.sag > olcu.vw + 1 || olcu.ust < -1 || olcu.alt > olcu.vh + 1) sorunlar.push(`${anahtar} [pencere "${d.metin.slice(0, 20)}"]: pencere ekrana sigmiyor (${JSON.stringify(olcu)})`);
          if (!olcu.kaydirilir) sorunlar.push(`${anahtar} [pencere "${d.metin.slice(0, 20)}"]: pencere kaydirilamiyor`);
          await page.keyboard.press('Escape');
          if (await page.locator('.modal-backdrop, .hs-perde').first().isVisible().catch(() => false)) {
            await page.evaluate(() => { document.querySelectorAll('.modal-backdrop, .hs-perde').forEach((e) => e.remove()); });
          }
        }
      }
      if (goster) console.log(`${rol} ${gorunum.ad}: ${menu.length} sayfa, ${pencereSayisi} pencere\n` + sorunlar.join('\n'));
      expect(pencereSayisi, 'en az birkac ekle penceresi acilmali').toBeGreaterThan(rol === 'admin' ? 5 : 1);
      expect(sorunlar, sorunlar.join('\n')).toEqual([]);
    });
  }
}
