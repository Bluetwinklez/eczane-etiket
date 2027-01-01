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

// Ana sayfaların masaüstü, tablet ve telefon genişliklerinde taşma, örtülme ve kesik yazı denetimi.
// 1093 ve 911 piksel, 1366 piksellik ekranın %125 ve %150 yakınlaştırılmış hâlidir. GORUNTU verilirse her sayfa resme alınır.
const EKRANLAR = [[1366, 768], [1536, 864], [1920, 1080], [2560, 1440], [1093, 614], [911, 512], [768, 1024], [430, 932], [390, 844], [375, 667]];

// Kesilen yazı: üç noktayla ya da gizlenerek biten, tamamı ipucunda ya da erişilebilir adında da yazmayan metin
const kesikYazilar = () => {
  const sorunlar = [];
  for (const e of document.querySelectorAll('.ust-nav *, .ust-menu *, .topbar *, #content *')) {
    if (!e.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) || e.closest('.gizli-metin, .fa-ad, svg')) continue;
    // Kutudaki değer etiketi olsa da okunmalıdır (barkod gibi)
    if (!e.matches('input') && e.closest('[title], [aria-label]:not(section, table, [role=region], [role=toolbar], [role=group], nav, ul, dialog)')) continue;
    const kutu = e.matches('input:not([type=checkbox], [type=radio], [type=file], [type=date], [type=time])') && e.value;
    const yazi = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!kutu && !(yazi && ['hidden', 'clip'].includes(getComputedStyle(e).overflowX))) continue;
    if (e.clientWidth > 1 && e.scrollWidth > e.clientWidth + 1) sorunlar.push(`${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}.${e.className} yazısı kesik: "${(e.value || e.textContent).trim().slice(0, 60)}"`);
  }
  return sorunlar;
};

function ornekFaturalar(vt) {
  const ekle = vt.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, vade_tarihi, para_birimi, kdv_haric, kdv, toplam, hata)
    VALUES (1, ?, ?, ?, ?, date('now', '+3 hours'), date('now', '+30 day'), 'TRY', ?, ?, ?, ?)`);
  const kalem = vt.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, ?, ?, ?, 10, ?, ?, ?, 10, ?)`);
  const urunler = vt.prepare('SELECT ad, barkod, alis_fiyati FROM ilaclar ORDER BY id LIMIT 8').all();
  const adlar = ['Deneme Ecza Deposu Ticaret ve Sanayi A.Ş.', 'Örnek Depo', 'Sentetik Medikal', 'Şifa Deneme Deposu'];
  let ayrinti;
  for (let i = 0; i < 12; i++) {
    const foto = i % 4 === 3;
    const id = Number(ekle.run(foto ? 'foto' : 'xml', ['onaylandi', 'okundu', 'kontrol', 'hata'][i % 4], adlar[i % 4], `DNM202600000${100 + i}`, 1000, 100, 1100,
      foto ? 'Fotoğrafta okunabilir yazı bulunamadı. Yeniden çekin ya da elle girin.' : null).lastInsertRowid);
    if (foto) continue;
    urunler.forEach((u, n) => {
      const fiyat = u.alis_fiyati || 20;
      kalem.run(id, n + 1, u.ad, u.barkod, i % 4 === 1 ? 'KUTU' : null, fiyat, fiyat * 10, fiyat);
    });
    if (i % 4 === 2) ayrinti = id;
  }
  return ayrinti;
}

for (const [width, height] of EKRANLAR) {
  test(`ekran ${width}x${height}: ana sayfalar, fatura paneli ve ayrıntısı taşmaz, örtülmez, yazı kesilmez`, async ({ page, eczam }) => {
    test.setTimeout(180000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    const ayrinti = ornekFaturalar(eczam.veritabani);
    await rolIleGir(page, eczam, 'admin');
    const sorunlar = [];
    page.on('pageerror', (h) => sorunlar.push(`tarayıcı hatası: ${h.message}`));
    const denetleVeCek = async (ad) => {
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(600);
      if (process.env.GORUNTU) await page.screenshot({ path: `${process.env.GORUNTU}/${ad}-${width}x${height}.png` });
      const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (tasma > 1) {
        const tasan = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().width && e.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
          .slice(0, 4).map((e) => `${e.tagName.toLowerCase()}#${e.id}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`).join(' | '));
        sorunlar.push(`${ad}: sayfa ${tasma} piksel yana taşıyor (${tasan})`);
      }
      for (const s of await page.evaluate(kesikYazilar)) sorunlar.push(`${ad}: ${s}`);
      for (const kokSecici of ['#content', '#sayfa-ozel']) {
        for (const s of await page.evaluate(denetle, { kokSecici, enAzHedef: width <= 600 ? EN_AZ_HEDEF : 0 })) sorunlar.push(`${ad}: ${s}`);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
    };
    for (const [ad, adres, hazir] of [
      ['ana-sayfa', 'anasayfa', '.operasyon-kpi'], ['satis', 'satis', '#pos-musteri-ara'], ['fatura-liste', 'faturalar', '#fa-liste-kart tbody tr'],
      ['fatura-ayrinti', `faturalar?fatura=${ayrinti}`, '#fa-kalemler tbody tr'], ['stok', 'stok', '#content table'], ['kasa-kapanisi', 'kasa-kapanisi', '#zr-ozet'],
      ['sistem', 'sistem', '#ayar-gruplari > section:not([hidden])']]) {
      await page.goto('about:blank');
      await page.goto(`${eczam.base}/#${adres}`);
      await expect(page.locator(hazir).first()).toBeVisible();
      await denetleVeCek(ad);
      if (ad !== 'fatura-liste') continue;
      await page.locator('#fa-liste-kart .fa-fatura-sec').first().click();
      await expect(page.locator('#fa-secili-detay .fa-genel-toplam')).toBeVisible();
      await denetleVeCek('fatura-panel');
    }
    expect(sorunlar, sorunlar.join('\n')).toEqual([]);
  });
}

test('kasiyer: "yetkiniz yok" bildirimi açabildiği sayfanın üstünde kalmaz, açtığı sayfada böyle bir yazı olmaz', async ({ page, eczam }) => {
  test.setTimeout(240000);
  await rolIleGir(page, eczam, 'kasiyer');
  await page.goto(eczam.base);
  await expect(page.locator('#page-title')).toHaveText('Günün Özeti');
  const [acik, kapali] = await page.evaluate(() => [NAV.filter((n) => menuIcinRolUygunMu(n)).map((n) => n.key), NAV.filter((n) => !menuIcinRolUygunMu(n)).map((n) => n.key)]);
  expect(acik).toEqual(expect.arrayContaining(['tedarikciler', 'kasa-kapanisi']));
  expect(kapali.length).toBeGreaterThan(0);
  // Destek sayfasındaki sürüm notları bu sözü alıntılar; uyarı değildir
  const uyari = page.getByText(/yetkiniz yok/).and(page.locator(':not(#ds-guncelleme-icerik *)'));
  for (const hedef of ['tedarikciler', 'kasa-kapanisi']) {
    await page.evaluate((k) => { location.hash = '#' + k; }, kapali[0]);
    await expect(uyari).toBeVisible();
    await expect(page).toHaveURL(/#anasayfa$/);
    await page.evaluate((k) => { location.hash = '#' + k; }, hedef);
    await expect(page.locator('#page-title')).toHaveText(await page.evaluate((k) => TITLES[k], hedef));
    await expect(uyari).toHaveCount(0, { timeout: 500 });
  }
  for (const k of acik) {
    await page.evaluate((x) => { location.hash = '#' + x; }, k);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(300);
    await expect(uyari, k).toHaveCount(0);
  }
});

test('telefon profilinde her düğme ve satır parmakla basılır boyda', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await rolIleGir(page, eczam, 'admin');
  await page.goto(eczam.base + '/mobil/#/profil');
  await expect(page.locator('#p-cikis')).toBeVisible();
  await page.locator('#p-fatura-bildirim > summary').click();
  await expect(page.locator('#p-fatura-bildirim form')).toBeVisible();
  const kucuk = await page.locator('main').evaluate((kok) => [...kok.querySelectorAll('button, a[href], select, input, label.satir')].filter((e) => e.checkVisibility()).map((e) => {
    const r = e.getBoundingClientRect();
    return [e.matches('input') ? 32 : 44, Math.min(r.width, r.height), e.id || e.textContent.trim().slice(0, 30)];
  }).filter(([enAz, boy]) => boy < enAz - 0.5));
  expect(kucuk).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
