/* global document -- page.evaluate icindeki kod tarayicida calisir */
// Recete kontrol ekrani: recete girilir, sonuc ve nedenler gorunur, elle sonuc / kendim kontrol ettim / not calisir,
// sayaclar suzgec olarak calisir, numara listesi yapistirilir, kural kapatilip acilir; telefon genisliginde tasma yok.
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const { test, expect, girisYap } = require('./yardimcilar');

const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';
async function goruntu(page, ad) {
  if (!GORUNTU) return;
  mkdirSync(GORUNTU, { recursive: true });
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(GORUNTU, ad), fullPage: true });
}

test('recete kontrol ekrani uctan uca', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#recete-kontrol');
  await expect(page.locator('#rk-sayaclar')).toContainText('Toplam');
  await expect(page.getByText('karar desteğidir, resmi SGK kararı değildir')).toBeVisible();

  // Recete: klopidogrel raporsuz → Hatali; parasetamol 3x1 → hata yok
  const f = page.locator('#rk-form');
  await expect(f).toBeHidden();
  await page.locator('#rk-yeni').click();
  await f.locator('[name=recete_no]').fill('7XK2P9Q');
  await page.keyboard.press('Escape');
  await expect(f).toBeHidden();
  await page.locator('#rk-yeni').click();
  await expect(f.locator('[name=recete_no]')).toHaveValue('7XK2P9Q');
  await f.locator('[name=tanilar]').fill('I25');
  await page.locator('#rk-serbest').fill('PLAVIX 75 MG 28 TABLET');
  await page.locator('#rk-ilac-ekle').click();
  await page.locator('.rk-kalem[data-i="0"] [data-alan=etken_madde]').fill('klopidogrel');
  await page.locator('#rk-serbest').fill('PAROL 500 MG TABLET');
  await page.locator('#rk-ilac-ekle').click();
  await page.locator('.rk-kalem[data-i="1"] [data-alan=etken_madde]').fill('parasetamol');
  await page.locator('.rk-kalem[data-i="1"] [data-alan=kullanim]').fill('3x1');
  await f.getByRole('button', { name: 'Kontrol et ve kaydet' }).click();

  await expect(f).toBeHidden();
  const sonuc = page.locator('#rk-sonuc');
  await expect(sonuc).toBeVisible();
  await expect(sonuc.locator('h3')).toContainText('Hatalı');
  await expect(sonuc).toContainText('rapor gerekiyor');
  await expect(sonuc).toContainText('Hesaplanan günlük doz: 1500');
  await expect(page.locator('#rk-liste tr[data-id]')).toHaveCount(1);
  await goruntu(page, 'recete-kontrol-sonuc.png');

  // Elle "Hata bulunamadi" → recete sonucu degisir, otomatik sonuc yazilir; geri alinir
  await sonuc.locator('select[data-elle="0"]').selectOption('hata_yok');
  await expect(sonuc.locator('h3')).toContainText('Hata bulunamadı');
  await expect(sonuc).toContainText('Otomatik sonuç: Hatalı');
  await sonuc.locator('select[data-elle="0"]').selectOption('');
  await expect(sonuc.locator('h3')).toContainText('Hatalı');

  // Kendim kontrol ettim ve not
  await sonuc.locator('#rk-kendim').check();
  await expect(sonuc.locator('#rk-kendim')).toBeChecked();
  await expect(page.locator('#rk-liste')).toContainText('Bakıldı');
  await sonuc.locator('#rk-not-form [name=metin]').fill('Doktor aranacak');
  await sonuc.getByRole('button', { name: 'Not ekle' }).click();
  await expect(sonuc).toContainText('Doktor aranacak');

  // Sayac suzgeci
  await page.locator('[data-suz="hata_yok"]').click();
  await expect(page.locator('#rk-liste')).toContainText('Bu süzgece uyan reçete yok');
  await page.locator('[data-suz="hatali"]').click();
  await expect(page.locator('#rk-liste tr[data-id]')).toHaveCount(1);

  // Numara listesi → bekleyen
  await page.getByText('Reçete numaralarını yapıştırarak iş listesi oluştur').click();
  await page.locator('#rk-numara-metin').fill('Bugünkü reçeteler: 2AB3CD4, 5EF6GH7');
  await page.locator('#rk-numaralar').click();
  await expect(page.locator('#rk-liste tr[data-id]')).toHaveCount(2);
  await expect(page.locator('[data-suz="bekleyen"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#rk-liste tr[data-id]').first().click();
  await expect(sonuc).toContainText('henüz ilaç girilmedi');
  await sonuc.locator('[data-form-ac="rk-panel"]').click();
  await expect(page.locator('#rk-form-baslik')).toBeVisible();
  await expect(page.locator('#rk-form-baslik')).toContainText('düzenle');
  await page.keyboard.press('Escape');
  await expect(f).toBeHidden();

  // Toplu kontrol: tumunu sec → secilenleri kontrol et; bekleyenler "ilaci girilmemis" sayilir
  await page.locator('[data-suz=""]').click();
  await expect(page.locator('#rk-liste tr[data-id]')).toHaveCount(3);
  await expect(page.locator('#rk-toplu')).toBeDisabled();
  await page.locator('#rk-hepsi').check();
  await expect(page.locator('#rk-secim-sayi')).toHaveText('3');
  await page.locator('#rk-atla').uncheck();
  await page.locator('#rk-toplu').click();
  await expect(page.locator('.toast').last()).toContainText('1 reçete kontrol edildi, 2 reçetenin ilacı girilmemiş');

  // Ana sayfa (gosterge gorunumu) Yapilacaklar: bu ayki recete kontrol satiri
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  const satir = page.locator('.gst-recete');
  await expect(satir).toContainText('Bakılacak reçete: 2'); // hatali olan "kendim kontrol ettim" ile isaretli
  await expect(satir).toContainText('3 reçete · 1 hatalı');
  await satir.locator('a[href="#recete-kontrol"]').click();
  await expect(page.locator('#rk-sayaclar')).toBeVisible();

  // Kurallar: hazir kural "dogrulanmadi" rozetiyle gorunur; kapatilip acilir
  await page.getByText('Kurallar ve genel kontroller').click();
  const kurallar = page.locator('#rk-kurallar');
  await expect(kurallar).toContainText('doğrulanmadı');
  await expect(kurallar).toContainText('Kapatırsam ne olur?');
  const ac = kurallar.locator('tr', { hasText: 'Klopidogrel raporu' }).locator('[data-kural-ac]');
  await ac.uncheck();
  await expect(kurallar.locator('tr', { hasText: 'Klopidogrel raporu' }).locator('[data-kural-ac]')).not.toBeChecked();
  await kurallar.locator('tr', { hasText: 'Klopidogrel raporu' }).locator('[data-kural-ac]').check();
  await expect(kurallar.locator('tr', { hasText: 'Klopidogrel raporu' }).locator('[data-kural-ac]')).toBeChecked();
  await goruntu(page, 'recete-kontrol-kurallar.png');

  // Telefon genisligi: yatay tasma yok
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(tasma).toBeLessThanOrEqual(1);
  await goruntu(page, 'recete-kontrol-telefon.png');
  expect(hatalar).toEqual([]);
});

test('recete kontrol: bekleyenler Medula deneme modundan doldurulur, EK-4/D muafiyeti gorunur', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  // Deneme modu ag kullanmaz: katalogdaki ilk iki ilacla "DENEME<tarih>" numarali ornek recete verir
  expect((await page.request.put(eczam.base + '/api/kamu/medula/ayar', { data: { mod: 'deneme' } })).status()).toBe(200);
  const bugun = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10).replace(/-/g, '');
  db.prepare("INSERT INTO recete_kontrolleri (sube_id, recete_no, olusturan_id) VALUES (1, ?, 1)").run('DENEME' + bugun);
  // Kucuk bir EK-4/D ornegi: katalogdaki ilk ilacin etken maddesi bir muafiyet grubunda
  const ilk = db.prepare("SELECT ad, etken_madde FROM ilaclar WHERE barkod IS NOT NULL AND barkod <> '' ORDER BY id LIMIT 1").get();
  const g = Number(db.prepare("INSERT INTO sgk_ek4d_gruplar (kod, ana, baslik, araliklar) VALUES ('9.9', 'Deneme', 'Deneme grubu (Z99)', ?)").run(JSON.stringify([{ bas: 'Z99', son: 'Z99' }])).lastInsertRowid);
  db.prepare('INSERT INTO sgk_ek4d_ilaclar (grup_id, no, ad) VALUES (?, ?, ?)').run(g, '1', ilk.etken_madde);

  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#recete-kontrol');
  const dugme = page.locator('#rk-medula');
  await expect(dugme).toContainText("Medula'dan doldur (1)");
  await dugme.click();
  await expect(page.locator('.toast').last()).toContainText('1 reçete dolduruldu');
  await expect(page.locator('#rk-medula')).toHaveCount(0);
  await page.locator('#rk-liste tr', { hasText: 'DENEME' + bugun }).click();
  const sonuc = page.locator('#rk-sonuc');
  await expect(sonuc).toBeVisible();
  await expect(sonuc).toContainText(ilk.ad);
  await expect(sonuc).toContainText('SUT EK-4/D 9.9 Deneme grubu');
  await goruntu(page, 'recete-kontrol-medula.png');
  expect(hatalar).toEqual([]);
});

test('recete kontrol basvuru: Medula uyarilari ve brans listesi, duzenleme ve dogrulama; telefonda tasma yok', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#recete-kontrol');
  const kart = page.locator('#rk-basvuru-kart');
  await kart.locator('summary').click();
  await expect(kart).toContainText('resmi SGK metni değildir');
  await expect(kart.locator('#rk-bv-liste')).toContainText('Rapor bulunamadı ya da süresi bitmiş');
  await expect(kart.locator('.badge', { hasText: 'Doğrulanmadı' }).first()).toBeVisible();

  // Duzenle: Medula kodunu yaz, dogruladim isaretle
  const satir = kart.locator('#rk-bv-liste > div', { hasText: 'Rapor bulunamadı ya da süresi bitmiş' });
  await satir.getByRole('button', { name: 'Düzenle' }).click();
  const f = kart.locator('#rk-bv-form');
  await expect(f.locator('[name=baslik]')).toHaveValue('Rapor bulunamadı ya da süresi bitmiş');
  await f.locator('[name=kod]').fill('9999');
  await f.locator('[name=dogrulandi]').check();
  await f.getByRole('button', { name: 'Değişikliği kaydet' }).click();
  await expect(kart.locator('#rk-bv-liste > div', { hasText: 'Rapor bulunamadı' })).toContainText('Doğrulandı');
  await expect(kart.locator('#rk-bv-liste > div', { hasText: 'Rapor bulunamadı' })).toContainText('9999');

  // Brans sekmesi ve arama
  await kart.getByRole('button', { name: 'Hangi branş hangi raporu yazar' }).click();
  await expect(kart.locator('#rk-bv-liste')).toContainText('Klopidogrel');
  await kart.locator('#rk-bv-ara').fill('İZOTRETİNOİN');
  await expect(kart.locator('#rk-bv-liste > div')).toHaveCount(1);
  await expect(kart.locator('#rk-bv-liste')).toContainText('dermatoloji');
  await goruntu(page, 'recete-kontrol-basvuru.png');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.locator('#rk-basvuru-kart summary').click();
  await expect(page.locator('#rk-bv-liste')).toContainText('Rapor bulunamadı');
  const tasma = await page.locator('#rk-basvuru-kart').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(tasma).toBeLessThanOrEqual(1);
  expect(hatalar).toEqual([]);
});

test('recete kontrol: ekrandan kural eklenir ve duzeltilir (formdaki "id" alani form kimligini gizlemez)', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#recete-kontrol');
  await page.locator('details', { hasText: 'Kurallar ve genel kontroller' }).locator('summary').first().click();
  const f = page.locator('#rk-kural-form');
  await f.locator('[name=ad]').fill('Deneme kuralı E2E');
  await f.locator('[name=anahtar]').fill('rosuvastatin');
  await f.locator('#rk-kural-kaydet').click();
  await expect.poll(() => eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM recete_kurallari WHERE ad = 'Deneme kuralı E2E'").get().n).toBe(1);
  await expect(page.locator('#rk-kurallar')).toContainText('Deneme kuralı E2E');
});

test('recete kontrolden etiketli gorev acilir; Gorevler sayfasinda etiketle suzulur', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const r = await page.request.post(eczam.base + '/api/recete-kontrol', { data: { recete_no: '8GOREV1', kalemler: [{ ad: 'PLAVIX 75 MG', etken_madde: 'klopidogrel' }] } });
  expect(r.status()).toBe(201);
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#recete-kontrol');
  await page.locator('#rk-liste tr', { hasText: '8GOREV1' }).click();
  await page.locator('#rk-gorev').click();
  const f = page.locator('#rk-gorev-form');
  await f.getByLabel('Doktor aranacak').check();
  await f.getByLabel('SGK ret').check();
  await f.locator('[name=not]').fill('Hekimden rapor istenecek');
  await f.getByRole('button', { name: 'Görevi oluştur' }).click();
  await expect(page.locator('.toast').last()).toContainText('Görev oluşturuldu');

  await page.goto(eczam.base + '/#gorevler');
  const kart = page.locator('#gorev-listesi .card', { hasText: 'Reçete 8GOREV1' });
  await expect(kart).toContainText('Doktor aranacak');
  await expect(kart).toContainText('SGK ret');
  await expect(kart).toContainText('Hekimden rapor istenecek');
  await page.getByRole('button', { name: 'Veresiye', exact: true }).click();
  await expect(page.locator('#gorev-listesi .card', { hasText: 'Reçete 8GOREV1' })).toHaveCount(0);
  await page.getByRole('button', { name: 'SGK ret', exact: true }).click();
  await expect(page.locator('#gorev-listesi .card', { hasText: 'Reçete 8GOREV1' })).toHaveCount(1);
  await goruntu(page, 'gorevler-etiket.png');
  expect(hatalar).toEqual([]);
});

test('capraz satis: recete sonucunda oneri, recetesiz musteri formu ve kurallar; telefonda tasma yok', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  db.prepare("INSERT INTO ilaclar (ad, receteli) VALUES ('Reflor Probiyotik 10 Kapsül', 0)").run();
  db.prepare("INSERT INTO ilaclar (ad, receteli) VALUES ('Sterimar Deniz Suyu Spreyi', 0)").run();
  db.prepare("INSERT INTO ilaclar (ad, etken_madde, receteli) VALUES ('Sudafed Psödoefedrin', 'psödoefedrin', 0)").run();
  const augmentin = db.prepare("SELECT id FROM ilaclar WHERE ad LIKE 'Augmentin%'").get().id;
  const r = await page.request.post(eczam.base + '/api/recete-kontrol', { data: { recete_no: '9CAPRAZ', kalemler: [{ ilac_id: augmentin }] } });
  expect(r.status()).toBe(201);

  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#recete-kontrol');
  await page.locator('#rk-liste tr', { hasText: '9CAPRAZ' }).click();
  const capraz = page.locator('#rk-capraz');
  await expect(capraz).toContainText('Reflor Probiyotik');
  await expect(capraz).toContainText('bağırsak florasını');
  await expect(capraz.locator('.badge', { hasText: 'Doğrulanmadı' }).first()).toBeVisible();

  // Recetesiz musteri: burun tikanikligi + yuksek tansiyon
  await page.locator('#rk-cs-form-kart summary').click();
  const f = page.locator('#cs-form');
  await f.getByLabel('Burun tıkanıklığı').check();
  await f.getByLabel('Yüksek tansiyon').check();
  await f.getByRole('button', { name: 'Öneri getir' }).click();
  const sonuc = page.locator('#cs-sonuc');
  await expect(sonuc).toContainText('Sterimar Deniz Suyu');
  await expect(sonuc).toContainText('Kaçınılacak ürünler');
  await expect(sonuc).toContainText('Sudafed Psödoefedrin');

  // Kurallar: hazir kural kapatilir
  await page.locator('#rk-cs-kural-kart summary').click();
  const kurallar = page.locator('#rk-cs-kurallar');
  await expect(kurallar).toContainText('probiyotik');
  const satir = kurallar.locator('tbody tr', { hasText: 'Boğaz ağrısı' });
  await satir.locator('[data-cs-ac]').uncheck();
  await expect.poll(() => db.prepare("SELECT aktif FROM capraz_satis_kurallari WHERE baslangic_kod = 'bogaz-pastil'").get().aktif).toBe(0);
  // Yeni kural ekle
  const kf = page.locator('#cs-kural-form');
  await kf.locator('[name=tetik_tur]').selectOption('etken');
  await kf.locator('[name=tetik]').fill('metoprolol');
  await kf.locator('[name=urun_anahtar]').fill('tansiyon aleti');
  await kf.locator('[name=gerekce]').fill('Deneme: evde tansiyon takibi');
  await kf.locator('#cs-kural-kaydet').click();
  await expect.poll(() => db.prepare("SELECT COUNT(*) AS n FROM capraz_satis_kurallari WHERE gerekce = 'Deneme: evde tansiyon takibi'").get().n).toBe(1);
  await goruntu(page, 'capraz-satis.png');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.locator('#rk-cs-form-kart summary').click();
  await expect(page.locator('#cs-form')).toBeVisible();
  const tasma = await page.locator('#rk-cs-form-kart').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(tasma).toBeLessThanOrEqual(1);
  expect(hatalar).toEqual([]);
});
