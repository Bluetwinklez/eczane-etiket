/* global location, document, window, MutationObserver */
// Aynı tarayıcı bağlamında (aynı çerez/oturum) iki sekme birlikte çalışır:
// biri uzun iş yürütürken diğeri satış, arama, düzenleme ve gezinme yapar.
const { test, expect, girisYap, menudenTikla } = require('./yardimcilar');
const app = require('../server/app');

const PAROL = /Parol 500\s*mg\s*20 Tablet/i;
const icerik = (page) => page.locator('#content:visible');

// Hata bildirimleri 3,5 sn sonra silinir; sekme boyunca hepsi toplanır.
async function izle(context) {
  await context.addInitScript(() => {
    window.__hatalar = [];
    new MutationObserver((kayitlar) => {
      for (const k of kayitlar) for (const d of k.addedNodes) {
        if (d.classList?.contains('toast') && d.classList.contains('error')) window.__hatalar.push(d.textContent);
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const durumlar = [];
  context.on('response', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/')) durumlar.push({ yol: new URL(r.url()).pathname, durum: r.status(), zaman: Date.now() });
  });
  return durumlar;
}

const hatalar = (page) => page.evaluate(() => window.__hatalar);

async function ikiSekme(context, eczam, rotaA, rotaB) {
  const durumlar = await izle(context);
  await girisYap(context.request, eczam);
  const a = await context.newPage();
  const b = await context.newPage();
  for (const [p, rota] of [[a, rotaA], [b, rotaB]]) {
    await p.goto(eczam.base + '/#' + rota);
    await expect(p.locator('.ust-nav a[aria-current="page"]')).toHaveAttribute('href', '#' + rota);
    await expect(icerik(p)).not.toBeEmpty();
  }
  return { a, b, durumlar };
}

async function git(page, rota) {
  await page.evaluate((r) => { location.hash = r; }, rota);
  await expect(page.locator('.ust-nav a[aria-current="page"]')).toHaveAttribute('href', '#' + rota);
  await expect(icerik(page)).not.toBeEmpty();
}

async function oturumdaKalir(page) {
  await expect(page).not.toHaveURL(/login\.html/);
  expect(await hatalar(page)).toEqual([]);
}

function ean13(govde) {
  const t = [...govde].reduce((s, r, i) => s + Number(r) * (i % 2 ? 3 : 1), 0);
  return govde + ((10 - (t % 10)) % 10);
}

const parolStok = (eczam) => eczam.veritabani.prepare(`SELECT s.stok FROM ilac_stok s JOIN ilaclar i ON i.id = s.ilac_id
  WHERE i.ad = 'Parol 500mg 20 Tablet' AND s.sube_id = 1`).get().stok;

const yasakliDurumlar = (durumlar) => durumlar.filter((d) => d.durum === 429 || d.durum >= 500);

test('a) veri taşıma 3.000 satır aktarırken diğer sekmede satış yapılır', async ({ context, eczam }) => {
  test.setTimeout(120000);
  const { a, b, durumlar } = await ikiSekme(context, eczam, 'veri-tasima', 'satis');
  const satirlar = Array.from({ length: 3000 }, (_, i) => `${ean13('869900' + String(i).padStart(6, '0'))};Deneme Urun ${i + 1};${10 + (i % 50)};${1 + (i % 9)}`);
  await a.locator('#vt-dosya').setInputFiles({
    name: 'iki-sekme-urunler.csv', mimeType: 'text/csv', buffer: Buffer.from('barkod;ad;satis_fiyati;stok\n' + satirlar.join('\n') + '\n')
  });
  await expect(a.locator('#vt-aktar')).toBeVisible({ timeout: 30000 });
  await a.locator('#vt-duzenle').uncheck();
  const onceki = parolStok(eczam);
  await a.locator('#vt-aktar').click();
  const basladi = a.waitForResponse((r) => r.url().endsWith('/api/veri-tasima/aktarim') && r.request().method() === 'POST');
  await a.getByRole('dialog', { name: 'Veri aktarımını başlat' }).getByRole('button', { name: 'Aktarımı başlat' }).click();
  const baslama = await basladi;
  expect(baslama.status()).toBe(202);
  const isId = baslama.request().postDataJSON().is_id;
  let son = null;
  const durumOku = async () => {
    son = await (await context.request.get(eczam.base + '/api/veri-tasima/aktarim/' + isId)).json();
    return son.asama;
  };
  // Satış sepeti hazırlanır; işçi tabloyu yazmaya (yazma kilidi işçide) başlayınca satış tamamlanır
  await git(b, 'satis');
  await b.locator('#pos-arama').fill('Parol 500');
  await b.locator('#arama-tbody tr[data-id]').filter({ hasText: PAROL }).click();
  await expect(b.locator('#sepet-liste')).toContainText(PAROL);
  await expect.poll(durumOku, { timeout: 60000, intervals: [25] }).toBe('aktarim');
  const bas = Date.now();
  await b.locator('#pos-tamamla').click();
  const fis = b.locator('#fis-icerik h3');
  await expect(fis).toContainText('Satış Tamamlandı', { timeout: 30000 });
  const satisId = Number((await fis.textContent()).match(/#(\d+)/)[1]);
  const satisMs = Date.now() - bas;
  const satisSirasindaAsama = await durumOku();
  await expect(a.getByRole('heading', { name: /Aktarım tamamlandı/ })).toBeVisible({ timeout: 60000 });
  console.log(`a | satış ${satisMs} ms (bitişte aşama: ${satisSirasindaAsama}), aktarım bitişi ${Date.now() - bas} ms, sunucu süreleri ${JSON.stringify(son?.sureler)}`);
  expect(satisId).toBeGreaterThan(0);
  expect(parolStok(eczam)).toBe(onceki - 1);
  expect(eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE ad LIKE 'Deneme Urun %'").get().n).toBe(3000);
  await oturumdaKalir(a);
  await oturumdaKalir(b);
  expect(yasakliDurumlar(durumlar)).toEqual([]);
});

test('b) alış faturası okunurken diğer sekmede stok aranır ve ürün düzenlenir', async ({ context, eczam }) => {
  const { a, b, durumlar } = await ikiSekme(context, eczam, 'faturalar', 'ilaclar');
  const jpg = await a.evaluate(() => {
    const tuval = document.createElement('canvas');
    tuval.width = 800;
    tuval.height = 900;
    return tuval.toDataURL('image/jpeg').split(',')[1];
  });
  const okuyucu = app.locals.faturaOkuyucu;
  const izin = Promise.withResolvers();
  app.locals.faturaOkuyucu = async (...args) => {
    await izin.promise;
    return okuyucu(...args);
  };
  try {
    const yuklendi = a.waitForResponse((r) => r.url().endsWith('/api/faturalar') && r.request().method() === 'POST');
    await a.locator('#fa-ekle > summary').click();
    await a.locator('#fa-foto').setInputFiles({ name: 'iki-sekme.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg, 'base64') });
    expect((await yuklendi).status()).toBe(201);
    await b.locator('#ilac-ara').fill('Parol 500');
    const satir = b.locator('#ilac-tbody tr').filter({ hasText: PAROL });
    await expect(satir).toHaveCount(1);
    await menudenTikla(satir.locator('[data-action=duzenle]'));
    const form = b.locator('#ilac-form');
    await form.locator('[name=kategori]').fill('Ağrı kesici (iki sekme)');
    await form.getByRole('button', { name: 'Kaydet' }).click();
    await expect(form).toHaveCount(0);
    expect(eczam.veritabani.prepare("SELECT kategori FROM ilaclar WHERE ad = 'Parol 500mg 20 Tablet'").get().kategori).toBe('Ağrı kesici (iki sekme)');
    expect(eczam.veritabani.prepare('SELECT durum FROM faturalar').get().durum).toBe('okunuyor');
    izin.resolve();
    await expect(a.locator('#fa-form [name=fatura_no]')).toHaveValue('E2E-DEMO', { timeout: 15000 });
  } finally {
    izin.resolve();
    app.locals.faturaOkuyucu = okuyucu;
  }
  await oturumdaKalir(a);
  await oturumdaKalir(b);
  expect(yasakliDurumlar(durumlar)).toEqual([]);
});

test('c) uzun rapor açılırken diğer sekmede her sayfa 2 sn içinde açılır', async ({ context, eczam }) => {
  test.setTimeout(120000);
  // Sentetik satış geçmişi: rapor bir yıllık 20.000 satışı tarar
  const v = eczam.veritabani;
  const ilac = v.prepare("SELECT id, ad, satis_fiyati, alis_fiyati FROM ilaclar WHERE ad = 'Parol 500mg 20 Tablet'").get();
  v.exec('BEGIN');
  const satis = v.prepare(`INSERT INTO satislar (sube_id, kullanici_id, ara_toplam, toplam_tutar, odeme_tipi, tarih)
    VALUES (1, 1, ?, ?, 'nakit', datetime('now', ?))`);
  const kalem = v.prepare(`INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam)
    VALUES (?, ?, ?, 1, ?, ?, ?)`);
  for (let i = 0; i < 20000; i++) {
    const id = satis.run(ilac.satis_fiyati, ilac.satis_fiyati, `-${i % 360} days`).lastInsertRowid;
    kalem.run(id, ilac.id, ilac.ad, ilac.satis_fiyati, ilac.alis_fiyati, ilac.satis_fiyati);
  }
  v.exec('COMMIT');
  const { a, b, durumlar } = await ikiSekme(context, eczam, 'raporlar', 'anasayfa');
  const yil = new Date();
  await a.locator('#rapor-baslangic').fill(`${yil.getFullYear() - 1}-01-01`);
  const rapor = a.waitForResponse((r) => r.url().includes('/api/raporlar/'));
  await a.locator('#rapor-goruntule').click();
  const sureler = {};
  for (const rota of ['ilaclar', 'musteriler', 'stok', 'satis', 'giderler', 'tedarikciler', 'stok-analizi', 'destek', 'anasayfa']) {
    const bas = Date.now();
    await git(b, rota);
    sureler[rota] = Date.now() - bas;
  }
  expect((await rapor).status()).toBe(200);
  await expect(a.locator('#rapor-tbody tr').first()).toBeVisible();
  console.log('c | sayfa açılış süreleri (ms)', JSON.stringify(sureler));
  for (const [rota, ms] of Object.entries(sureler)) expect.soft(ms, rota).toBeLessThan(2000);
  await oturumdaKalir(a);
  await oturumdaKalir(b);
  expect(yasakliDurumlar(durumlar)).toEqual([]);
});

test('d) iki sekmede aynı ürünün fiyatı art arda değişir: eski form sessizce yazmaz', async ({ context, eczam }) => {
  const { a, b, durumlar } = await ikiSekme(context, eczam, 'ilaclar', 'ilaclar');
  const fiyat = () => eczam.veritabani.prepare("SELECT satis_fiyati, kategori FROM ilaclar WHERE ad = 'Parol 500mg 20 Tablet'").get();
  const formAc = async (p) => {
    await p.locator('#ilac-ara').fill('Parol 500');
    const satir = p.locator('#ilac-tbody tr').filter({ hasText: PAROL });
    await expect(satir).toHaveCount(1);
    await menudenTikla(satir.locator('[data-action=duzenle]'));
    return p.locator('#ilac-form');
  };
  const formA = await formAc(a);
  const formB = await formAc(b);
  await formA.locator('[name=satis_fiyati]').fill('61.50');
  await formA.getByRole('button', { name: 'Kaydet' }).click();
  await expect(formA).toHaveCount(0);
  expect(fiyat().satis_fiyati).toBe(61.5);
  // B, A'nın kaydından önce açılmış formda yalnızca kategoriyi değiştirir: fiyat geri yazılmamalı
  await formB.locator('[name=kategori]').fill('Eski formdan');
  await formB.getByRole('button', { name: 'Kaydet' }).click();
  const uyari = b.getByRole('alertdialog', { name: 'Kayıt başka yerde değişti' });
  await expect(uyari).toContainText('Satış fiyatı');
  expect(fiyat()).toEqual({ satis_fiyati: 61.5, kategori: expect.not.stringMatching('Eski formdan') });
  await uyari.getByRole('button', { name: 'Tamam' }).click();
  // Form güncel fiyatla yenilenir, kullanıcının yazdığı kategori korunur; ikinci kayıt bilerek yapılır
  await expect(formB.locator('[name=satis_fiyati]')).toHaveValue('61.5');
  await expect(formB.locator('[name=kategori]')).toHaveValue('Eski formdan');
  await formB.locator('[name=satis_fiyati]').fill('72');
  await formB.getByRole('button', { name: 'Kaydet' }).click();
  await expect(formB).toHaveCount(0);
  expect(fiyat()).toEqual({ satis_fiyati: 72, kategori: 'Eski formdan' });
  // İki sekmenin listesi de son değeri gösterir (diğer sekme kendiliğinden yenilenir)
  for (const p of [a, b]) {
    await expect(p.locator('#ilac-tbody tr').filter({ hasText: PAROL })).toContainText('72,00');
  }
  expect(await hatalar(a)).toEqual([]);
  expect(yasakliDurumlar(durumlar)).toEqual([]);
});

test('e) bir sekmede çıkış yapılınca diğer sekme giriş sayfasına anlaşılır uyarıyla gider', async ({ context, eczam }) => {
  const { a, b } = await ikiSekme(context, eczam, 'ilaclar', 'anasayfa');
  await a.locator('.sayfa-eylemler [data-sayfa-komutu="yeni-ilac-btn"]').click();
  await a.locator('#ilac-form [name=ad]').fill('Deneme Urun yarım form');
  await b.locator('#kullanici-btn').click();
  await b.locator('#logout-btn').click();
  await expect(b).toHaveURL(/login\.html/);
  // Yarım formu olan sekme bir sonraki istekte sessizce atılmaz; neyin kaybolacağı söylenir
  await a.locator('#ilac-form').getByRole('button', { name: 'Kaydet' }).click();
  const uyari = a.getByRole('alertdialog', { name: 'Oturum kapandı' });
  await expect(uyari).toContainText('kaydedilmemiş');
  await expect(a).not.toHaveURL(/login\.html/);
  await expect(a.locator('#ilac-form [name=ad]')).toHaveValue('Deneme Urun yarım form');
  await uyari.getByRole('button', { name: 'Giriş sayfasına git' }).click();
  await expect(a).toHaveURL(/login\.html/);
  await expect(a.locator('#error')).toContainText('Oturumunuz kapandı');
  // Yeniden girişte kaldığı sayfaya döner
  await a.locator('#kullanici_adi').fill('admin');
  await a.locator('#sifre').fill(eczam.sifre);
  await a.locator('#login-form button[type=submit]').click();
  await expect(a.locator('.ust-nav a[aria-current="page"]')).toHaveAttribute('href', '#ilaclar');
  // Taslağı olmayan sekme ise doğrudan giriş sayfasına gider
  await b.goto(eczam.base + '/#anasayfa');
  await expect(b.locator('.ust-nav a[aria-current="page"]')).toHaveAttribute('href', '#anasayfa');
  await a.locator('#kullanici-btn').click();
  await a.locator('#logout-btn').click();
  await git(b, 'musteriler').catch(() => {});
  await expect(b).toHaveURL(/login\.html/);
  await expect(b.locator('#error')).toContainText('Oturumunuz kapandı');
});

test('f) iki sekmede aynı anda satış: iki ayrı fiş, stok iki düşer', async ({ context, eczam }) => {
  const { a, b, durumlar } = await ikiSekme(context, eczam, 'satis', 'satis');
  const onceki = parolStok(eczam);
  const oncekiSatis = eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM satislar').get().n;
  for (const p of [a, b]) {
    await p.locator('#pos-arama').fill('Parol 500');
    await p.locator('#arama-tbody tr[data-id]').filter({ hasText: PAROL }).click();
    await expect(p.locator('#sepet-liste')).toContainText(PAROL);
  }
  await Promise.all([a.locator('#pos-tamamla').click(), b.locator('#pos-tamamla').click()]);
  const fisler = [];
  for (const p of [a, b]) {
    const baslik = p.locator('#fis-icerik h3');
    await expect(baslik).toContainText('Satış Tamamlandı');
    fisler.push(Number((await baslik.textContent()).match(/#(\d+)/)[1]));
  }
  expect(new Set(fisler).size).toBe(2);
  expect(parolStok(eczam)).toBe(onceki - 2);
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM satislar').get().n).toBe(oncekiSatis + 2);
  expect(eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM stok_hareketleri WHERE aciklama IN (?, ?)").get(`Satış #${fisler[0]}`, `Satış #${fisler[1]}`).n).toBe(2);
  await oturumdaKalir(a);
  await oturumdaKalir(b);
  expect(yasakliDurumlar(durumlar)).toEqual([]);
});

test('ekran kilidi: arkadaki sekmenin boşta sayacı çalışılan sekmeyi kilitlemez, kilit ve açılış iki sekmede birlikte', async ({ context, eczam }) => {
  const durumlar = await izle(context);
  await girisYap(context.request, eczam);
  // Ekran kilidi kapalı gelir; kullanıcı 15 dakikayı seçmiş sayılır
  await context.addInitScript(() => localStorage.setItem('eczanem-bosta-kilit-dk', '15'));
  const a = await context.newPage();
  const b = await context.newPage();
  // Playwright saati bağlamdaki iki sekmede ortaktır. Gerçek zamanın yük
  // altında ilerlemesini durdur; yalnızca açıkça ilerletilen süreyi sınayalım.
  const simdi = new Date();
  // Henüz uygulama yüklenmedi: pauseAt hedefi, kurulum sırasında geçen
  // gerçek milisaniyeler yüzünden geçmişte kalmasın.
  await context.clock.install({ time: new Date(simdi.getTime() - 24 * 60 * 60 * 1000) });
  await context.clock.pauseAt(simdi);
  for (const p of [a, b]) {
    await p.goto(eczam.base + '/#anasayfa');
    await expect(p.locator('.ust-nav a[aria-current="page"]')).toHaveAttribute('href', '#anasayfa');
  }
  await b.clock.fastForward('10:00');
  await b.evaluate(() => {
    window.__sonEtkinlikOlayi = null;
    window.addEventListener('storage', (e) => {
      if (e.key === 'eczam:son-etkinlik') window.__sonEtkinlikOlayi = e.newValue;
    });
  });
  // Durdurulmuş saatte click'in iki animasyon karesi beklemesine gerek yok:
  // gerçek bir klavye etkinliği aynı boşta sayacını yeniler.
  await a.keyboard.press('Shift');
  const etkinlik = await a.evaluate(() => localStorage.getItem('eczam:son-etkinlik'));
  expect(etkinlik).not.toBeNull();
  // Ortak depodaki değer, storage dinleyicisi çalışmadan da okunabilir.
  await expect.poll(() => b.evaluate(() => window.__sonEtkinlikOlayi)).toBe(etkinlik);
  await b.clock.fastForward('10:00');
  await expect(b.locator('#ekran-kilidi')).toHaveCount(0);
  expect((await (await context.request.get(eczam.base + '/api/auth/me')).json()).user.kilitli).toBe(false);
  await git(a, 'musteriler');
  // Menü işareti, liste isteğinin tamamlandığını göstermez. Devam eden
  // okumayı boşta kilitlemeyle yarıştırmadan önce gerçek liste sonucunu bekle.
  await expect(a.locator('#musteri-aralik')).toHaveText(/\d+ \/ \d+/);
  expect(durumlar.filter((d) => d.durum === 423)).toEqual([]);
  // Hiçbir sekmede etkinlik yoksa kilitlenir; diğer sekme de kilit ekranını gösterir
  const kilitYaniti = context.waitForEvent('response', (r) => r.url().endsWith('/api/auth/kilitle') && r.request().method() === 'POST');
  await b.clock.fastForward('20:00');
  await expect(b.locator('#ekran-kilidi')).toBeVisible();
  await expect(a.locator('#ekran-kilidi')).toBeVisible();
  expect((await kilitYaniti).status()).toBe(200);
  expect((await (await context.request.get(eczam.base + '/api/auth/me')).json()).user.kilitli).toBe(true);
  await a.locator('#kilit-form [name=sifre]').fill(eczam.sifre);
  await a.locator('#kilit-form button[type=submit]').click();
  await expect(a.locator('#ekran-kilidi')).toHaveCount(0);
  await expect(b.locator('#ekran-kilidi')).toHaveCount(0);
  expect((await (await context.request.get(eczam.base + '/api/auth/me')).json()).user.kilitli).toBe(false);
  await git(b, 'musteriler');
  await expect(b.locator('#musteri-aralik')).toHaveText(/\d+ \/ \d+/);
  await oturumdaKalir(a);
});

async function gorunurluk(page, durum) {
  await page.evaluate((d) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => d });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => d === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, durum);
}

test('arka plandaki sekmede süren aktarım yoklaması seyrelir, öne gelince güncel durum hemen görünür', async ({ context, eczam }) => {
  const { a, b, durumlar } = await ikiSekme(context, eczam, 'veri-tasima', 'satis');
  await a.locator('#vt-dosya').setInputFiles({
    name: 'iki-sekme-gorunurluk.csv', mimeType: 'text/csv', buffer: Buffer.from('barkod;ad;satis_fiyati;stok\n9900100000005;Deneme Urun arka plan;58;3\n')
  });
  await expect(a.locator('#vt-aktar')).toBeVisible();
  await a.locator('#vt-duzenle').uncheck();
  // Sunucu aktarımı bitirse de yanıt "sürüyor" gösterilir; bayrak kalkınca gerçek durum döner
  let bitti = false;
  let yoklama = 0;
  await a.route('**/api/veri-tasima/aktarim/*', async (route) => {
    yoklama += 1;
    const cevap = await route.fetch();
    if (bitti) return route.fulfill({ response: cevap });
    const veri = await cevap.json();
    return route.fulfill({ response: cevap, json: { ...veri, durum: 'suruyor', asama: 'aktarim', islenen: 0 } });
  });
  await a.locator('#vt-aktar').click();
  const baslatma = a.waitForRequest((r) => r.url().endsWith('/api/veri-tasima/aktarim') && r.method() === 'POST');
  await a.getByRole('dialog', { name: 'Veri aktarımını başlat' }).getByRole('button', { name: 'Aktarımı başlat' }).click();
  const isId = (await baslatma).postDataJSON().is_id;
  await expect.poll(() => yoklama).toBeGreaterThan(0);
  await gorunurluk(a, 'hidden');
  await b.bringToFront();
  const gizliBas = yoklama;
  await a.waitForTimeout(3000);
  const gizliYoklama = yoklama - gizliBas;
  console.log(`görünürlük | gizliyken 3 sn'de ${gizliYoklama} yoklama`);
  expect(gizliYoklama).toBeLessThanOrEqual(1);
  // Sunucuda iş biter; arka plandaki sekme bunu henüz sormamıştır
  await expect.poll(async () => (await (await context.request.get(eczam.base + '/api/veri-tasima/aktarim/' + isId)).json()).durum, { timeout: 30000 }).toBe('tamamlandi');
  bitti = true;
  const bas = Date.now();
  await gorunurluk(a, 'visible');
  await a.bringToFront();
  await expect(a.getByRole('heading', { name: /Aktarım tamamlandı/ })).toBeVisible({ timeout: 1500 });
  console.log(`görünürlük | öne gelince ${Date.now() - bas} ms içinde güncel`);
  await oturumdaKalir(a);
  expect(yasakliDurumlar(durumlar)).toEqual([]);
});

test('iki sekmenin olağan kullanımı istek sınırına takılmaz', async ({ context, eczam }) => {
  test.setTimeout(90000);
  const { a, b, durumlar } = await ikiSekme(context, eczam, 'veri-tasima', 'faturalar');
  // A: uzun süren aktarımın yoklaması, B: okunan fatura yoklaması; ikisi aynı kullanıcı bütçesinden düşer
  await a.route('**/api/veri-tasima/aktarim/*', async (route) => {
    const cevap = await route.fetch();
    const veri = await cevap.json();
    return route.fulfill({ response: cevap, json: { ...veri, durum: 'suruyor', asama: 'aktarim' } });
  });
  await a.locator('#vt-dosya').setInputFiles({
    name: 'iki-sekme-butce.csv', mimeType: 'text/csv', buffer: Buffer.from('barkod;ad;satis_fiyati;stok\n9900100000005;Deneme Urun bütçe;58;3\n')
  });
  await a.locator('#vt-duzenle').uncheck();
  await a.locator('#vt-aktar').click();
  const baslatma = a.waitForResponse((r) => r.url().endsWith('/api/veri-tasima/aktarim') && r.request().method() === 'POST');
  await a.getByRole('dialog', { name: 'Veri aktarımını başlat' }).getByRole('button', { name: 'Aktarımı başlat' }).click();
  const baslama = await baslatma;
  expect(baslama.status()).toBe(202);
  const isId = baslama.request().postDataJSON().is_id;
  const okuyucu = app.locals.faturaOkuyucu;
  const izin = Promise.withResolvers();
  app.locals.faturaOkuyucu = async (...args) => {
    await izin.promise;
    return okuyucu(...args);
  };
  try {
    const jpg = await b.evaluate(() => {
      const tuval = document.createElement('canvas');
      tuval.width = 800;
      tuval.height = 900;
      return tuval.toDataURL('image/jpeg').split(',')[1];
    });
    await b.locator('#fa-foto').setInputFiles({ name: 'butce.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg, 'base64') });
    const bas = Date.now();
    // B'de ayrıca olağan çalışma: sayfalar arasında gezinme
    for (let tur = 0; tur < 3; tur++) {
      for (const rota of ['ilaclar', 'musteriler', 'satis', 'faturalar']) await git(b, rota);
    }
    await a.waitForTimeout(Math.max(0, 20000 - (Date.now() - bas)));
    const sure = (Date.now() - bas) / 60000;
    const pencere = durumlar.filter((d) => d.zaman >= bas);
    const dakikada = Math.round(pencere.length / sure);
    const yoklamalar = pencere.filter((d) => /^\/api\/(veri-tasima\/aktarim\/|faturalar\/\d+$)/.test(d.yol)).length;
    console.log(`bütçe | dakikada ${dakikada} istek (yoklama ${Math.round(yoklamalar / sure)}/dk), okuma sınırı 600/dk`);
    expect(dakikada).toBeLessThan(300);
  } finally {
    izin.resolve();
    app.locals.faturaOkuyucu = okuyucu;
  }
  expect(durumlar.filter((d) => d.durum === 429)).toEqual([]);
  await oturumdaKalir(a);
  await oturumdaKalir(b);
  // Tarayıcıya hâlâ çalışıyor gösterilse de gerçek iş veritabanı kapanmadan bitmeli.
  await expect.poll(async () => (await (await context.request.get(eczam.base + '/api/veri-tasima/aktarim/' + isId)).json()).durum,
    { timeout: 30000 }).toBe('tamamlandi');
});
