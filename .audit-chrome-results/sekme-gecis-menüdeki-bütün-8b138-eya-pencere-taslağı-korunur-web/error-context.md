# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: sekme-gecis.spec.js >> menüdeki bütün sayfalarda arama veya pencere taslağı korunur
- Location: e2e\sekme-gecis.spec.js:76:1

# Error details

```
Test timeout of 180000ms exceeded.
```

```
Error: expect(locator).not.toBeEmpty() failed

Locator:  locator('#content:visible')
Expected: not empty
Received: empty
Timeout:  5000ms

Call log:
  - Expect "not toBeEmpty" locator('#content:visible') with timeout 5000ms
  - waiting for locator('#content:visible')
    8 × locator resolved to <main id="content" tabindex="-1" class="content" aria-labelledby="page-title">…</main>
      - unexpected value "empty"

```

```yaml
- main "Ana Sayfa":
  - status "Yükleniyor"
```

# Test source

```ts
  1   | /* global NAV, menuIcinRolUygunMu, location, document */
  2   | const { readFileSync } = require('node:fs');
  3   | const { dirname, join } = require('node:path');
  4   | const { test, expect, girisYap } = require('./yardimcilar');
  5   | const { yerelGun } = require('../server/zaman');
  6   | const app = require('../server/app');
  7   | 
  8   | const metin = ':is(input:not([type]), input[type=text], input[type=search], textarea):visible:enabled:not([readonly])';
  9   | const icerik = (page) => page.locator('#content:visible');
  10  | const pencere = (page) => page.getByRole('dialog');
  11  | 
  12  | async function kimliklerBenzersiz(page) {
  13  |   const tekrarlar = await page.evaluate(() => {
  14  |     const gorulen = new Set();
  15  |     const tekrar = new Set();
  16  |     for (const { id } of document.querySelectorAll('[id]')) {
  17  |       if (!id) continue;
  18  |       if (gorulen.has(id)) tekrar.add(id);
  19  |       gorulen.add(id);
  20  |     }
  21  |     return [...tekrar];
  22  |   });
  23  |   expect(tekrarlar).toEqual([]);
  24  | }
  25  | 
  26  | async function git(page, rota) {
  27  |   await page.evaluate((r) => { location.hash = r; }, rota);
  28  |   await expect(page.locator('#nav a.active')).toHaveAttribute('href', '#' + rota.split('?')[0]);
> 29  |   await expect(icerik(page)).not.toBeEmpty();
      |                                  ^ Error: expect(locator).not.toBeEmpty() failed
  30  |   await kimliklerBenzersiz(page);
  31  | }
  32  | 
  33  | async function ac(page, eczam, rota) {
  34  |   await girisYap(page.request, eczam);
  35  |   await page.goto(eczam.base + '/#' + rota);
  36  |   await expect(page.locator('#nav a.active')).toHaveAttribute('href', '#' + rota);
  37  |   await expect(icerik(page)).not.toBeEmpty();
  38  |   await kimliklerBenzersiz(page);
  39  | }
  40  | 
  41  | test('sayfa betiği ilk ziyarette yüklenir ve sonraki ziyarette yeniden istenmez', async ({ page, eczam }) => {
  42  |   const istekler = [];
  43  |   await page.route((url) => url.pathname === '/js/views/giderler.js', (route) => {
  44  |     istekler.push(new URL(route.request().url()));
  45  |     return route.continue();
  46  |   });
  47  |   await ac(page, eczam, 'anasayfa');
  48  |   expect(istekler).toHaveLength(0);
  49  |   await git(page, 'giderler');
  50  |   await expect(page.locator('#gider-tbody')).toBeVisible();
  51  |   expect(istekler).toHaveLength(1);
  52  |   const uygulamaBetigi = await page.locator('script[src^="js/app.js"]').getAttribute('src');
  53  |   const surum = new URL(uygulamaBetigi, eczam.base).searchParams.get('v');
  54  |   expect(surum).toBeTruthy();
  55  |   expect(istekler[0].searchParams.get('v')).toBe(surum);
  56  |   await git(page, 'anasayfa');
  57  |   await git(page, 'giderler');
  58  |   await expect(page.locator('#gider-tbody')).toBeVisible();
  59  |   expect(istekler).toHaveLength(1);
  60  | });
  61  | 
  62  | test('sayfa betiği isteği başarısız olunca bildirim ve yeniden deneme görünür', async ({ page, eczam }) => {
  63  |   let istekSayisi = 0;
  64  |   await page.route((url) => url.pathname === '/js/views/giderler.js', (route) => {
  65  |     istekSayisi += 1;
  66  |     return istekSayisi === 1 ? route.abort() : route.continue();
  67  |   });
  68  |   await ac(page, eczam, 'anasayfa');
  69  |   await git(page, 'giderler');
  70  |   await expect(page.locator('#toast-wrap')).toContainText('Sayfa betiği yüklenemedi.');
  71  |   await page.getByRole('button', { name: 'Yeniden dene', exact: true }).click();
  72  |   await expect(page.locator('#gider-tbody')).toBeVisible();
  73  |   expect(istekSayisi).toBe(2);
  74  | });
  75  | 
  76  | test('menüdeki bütün sayfalarda arama veya pencere taslağı korunur', async ({ page, eczam }) => {
  77  |   test.setTimeout(180000);
  78  |   await ac(page, eczam, 'anasayfa');
  79  |   const menu = await page.evaluate(() => NAV.filter(menuIcinRolUygunMu).map((n) => n.key));
  80  |   expect(menu.length).toBeGreaterThan(50);
  81  |   for (const rota of menu) {
  82  |     await test.step(rota, async () => {
  83  |       app.locals.apiSinirlayici.sifirla();
  84  |       await page.goto(eczam.base + '/?s1=' + rota + '#' + rota, { waitUntil: 'networkidle' });
  85  |       await expect(page.locator('#nav a.active')).toHaveAttribute('href', '#' + rota);
  86  |       await expect(icerik(page)).not.toBeEmpty();
  87  |       await kimliklerBenzersiz(page);
  88  |       let alan = icerik(page).locator(metin).first();
  89  |       let modal = false;
  90  |       const yeni = icerik(page).getByRole('button', { name: /^(?:\+\s*)?Yeni\b/i }).first();
  91  |       if (!(await alan.count()) && await yeni.isVisible() && await yeni.isEnabled()) {
  92  |         await yeni.click();
  93  |         await pencere(page).or(icerik(page).locator(metin)).first().waitFor({ timeout: 1200 }).catch(() => {});
  94  |         modal = await pencere(page).count() > 0;
  95  |         alan = (modal ? pencere(page) : icerik(page)).locator(metin).first();
  96  |       }
  97  |       if (!(await alan.count())) {
  98  |         const diger = rota === 'anasayfa' ? 'destek' : 'anasayfa';
  99  |         await git(page, diger);
  100 |         await git(page, rota);
  101 |         await expect(icerik(page)).not.toBeEmpty();
  102 |         console.log(`S1 | ${rota} | alan yok`);
  103 |         return;
  104 |       }
  105 |       const deger = 'S1';
  106 |       await alan.fill(deger);
  107 |       const yazilan = await alan.inputValue();
  108 |       expect(yazilan).not.toBe('');
  109 |       await git(page, rota === 'anasayfa' ? 'destek' : 'anasayfa');
  110 |       await expect(pencere(page)).toHaveCount(0);
  111 |       await git(page, rota);
  112 |       const geri = (modal ? pencere(page) : icerik(page)).locator(metin).first();
  113 |       const korundu = (await geri.count()) > 0 && await geri.inputValue() === yazilan;
  114 |       console.log(`S1 | ${rota} | ${korundu ? 'korundu' : 'kayboldu'}`);
  115 |       expect.soft(korundu, rota).toBe(true);
  116 |     });
  117 |   }
  118 | });
  119 | 
  120 | async function geciktir(page, adres, uygun = () => true) {
  121 |   let basladi;
  122 |   const istek = new Promise((resolve) => { basladi = resolve; });
  123 |   let gonder;
  124 |   const izin = new Promise((resolve) => { gonder = resolve; });
  125 |   let bitti;
  126 |   const yanit = new Promise((resolve) => { bitti = resolve; });
  127 |   await page.route(adres, async (route) => {
  128 |     if (!uygun(route.request())) return route.continue();
  129 |     basladi();
```