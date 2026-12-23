// Telefon bildirimine dokununca ilgili kayıt açılır. Gerçek telefon, APNs ya da Firebase kullanılmaz:
// iPhone eklentisi ve Android cihaz kanalı taklit edilir.
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

// iOS eklentisi: açılışta bekleyen dokunuş, dinleyici eklenince verilir (Capacitor'ın davranışı).
function sahteIos() {
  const dinleyiciler = {};
  globalThis.Capacitor = {
    getPlatform: () => 'ios',
    Plugins: {
      PushNotifications: {
        addListener: async (ad, f) => {
          dinleyiciler[ad] = f;
          const ilk = globalThis.sessionStorage.getItem('acilisBildirimi');
          if (ad === 'pushNotificationActionPerformed' && ilk) {
            globalThis.sessionStorage.removeItem('acilisBildirimi');
            globalThis.setTimeout(() => f({ notification: { data: JSON.parse(ilk) } }));
          }
          return { remove: async () => {} };
        },
        checkPermissions: async () => ({ receive: 'denied' }),
        removeAllListeners: async () => {},
        unregister: async () => {}
      }
    }
  };
  globalThis.dokun = (data) => dinleyiciler.pushNotificationActionPerformed({ notification: { data } });
}

const dokun = (page, data) => page.evaluate((d) => globalThis.dokun(d), data);

async function formuAc(page, eczam) {
  await page.getByRole('button', { name: 'Kullanıcı adı ve şifreyle gir' }).click();
  await page.getByLabel('Kullanıcı adı').fill('admin');
  await page.getByLabel('Şifre', { exact: true }).fill(eczam.sifre);
}

function kayitlar(db) {
  const fatura = (sube, no) => Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih) VALUES (?, 'elle', 'okundu', ?, '2026-12-16')").run(sube, no).lastInsertRowid);
  const digerSube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Sentetik İkinci Şube')").run().lastInsertRowid);
  return {
    fatura: fatura(1, 'BILDIRIM-1'),
    yabanciFatura: fatura(digerSube, 'BILDIRIM-2'),
    ilac: db.prepare('SELECT id, ad FROM ilaclar ORDER BY id LIMIT 1').get()
  };
}

async function ac(page, eczam, adres = '/mobil/#/ozet') {
  await page.addInitScript(sahteIos);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + adres);
  await expect(page.getByRole('link', { name: 'Profil' }).first()).toBeVisible();
}

test('dokunuş türün ekranını açar: fatura, ürün, gün sonu', async ({ page, eczam }) => {
  const k = kayitlar(eczam.veritabani);
  await ac(page, eczam);

  await dokun(page, { tur: 'fatura', kayit: k.fatura });
  const pencere = page.locator('dialog.ft-kalem-pencere');
  await expect(pencere).toContainText(`Fatura #${k.fatura} fatura kalemleri`);
  await expect(page).toHaveURL(/#\/fatura-tara$/);

  // Açık pencere varken gelen ikinci dokunuş onu kapatıp yeni hedefi açar
  await dokun(page, { tur: 'kritik_stok', kayit: String(k.ilac.id) });
  await expect(page.locator('.perde .urun-ust h2')).toHaveText(k.ilac.ad);
  await expect(pencere).toHaveCount(0);
  await expect(page).toHaveURL(/#\/urunler$/);

  await dokun(page, { tur: 'gun_sonu' });
  await expect(page.getByRole('heading', { name: 'Gün Sonu' })).toBeVisible();
  await expect(page).toHaveURL(/#\/gun-sonu$/);
});

test('bilinmeyen tür, bozuk numara ve adres alanı bildirim listesine; silinmiş ya da başka şubenin kaydı mesajla listeye düşer', async ({ page, eczam }) => {
  const k = kayitlar(eczam.veritabani);
  await ac(page, eczam);
  const liste = page.getByRole('heading', { name: 'Bildirimler' });

  for (const veri of [
    { tur: 'yok', kayit: 1 }, { tur: 'toString', kayit: 1 }, { tur: 'fatura' }, { tur: 'fatura', kayit: '-1' },
    { tur: 'fatura', kayit: '1/../2' }, { tur: 'sicaklik', url: '#/profil', route: '#/profil' }, {}
  ]) {
    await page.evaluate(() => { globalThis.location.hash = '#/ozet'; });
    await expect(liste).toHaveCount(0);
    await dokun(page, veri);
    await expect(liste).toBeVisible();
    await expect(page).toHaveURL(/#\/bildirim$/);
  }

  for (const veri of [{ tur: 'fatura', kayit: k.yabanciFatura }, { tur: 'fatura_hata', kayit: 999999 }, { tur: 'kritik_stok', kayit: 999999 }]) {
    await page.evaluate(() => { globalThis.location.hash = '#/ozet'; });
    await expect(liste).toHaveCount(0);
    await dokun(page, veri);
    await expect(page.locator('.toast')).toContainText('Bu kayıt açılamadı');
    await expect(liste).toBeVisible();
    await expect(page.locator('dialog.ft-kalem-pencere, .perde')).toHaveCount(0);
  }
});

test('oturum kapalıyken ya da düşmüşken girişten sonra hedef bir kez açılır', async ({ page, eczam }) => {
  const k = kayitlar(eczam.veritabani);
  await page.addInitScript(sahteIos);
  await page.goto(eczam.base + '/mobil/#/giris');
  await page.evaluate((d) => globalThis.sessionStorage.setItem('acilisBildirimi', d), JSON.stringify({ tur: 'fatura', kayit: k.fatura }));
  await page.reload();
  const gir = async () => {
    await formuAc(page, eczam);
    await page.getByRole('button', { name: 'Giriş Yap' }).click();
  };
  await gir();
  const pencere = page.locator('dialog.ft-kalem-pencere');
  await expect(pencere).toContainText(`Fatura #${k.fatura}`);

  // Kullanıldı: yeniden yükleyince tekrar açılmaz
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Fatura Tara' })).toBeVisible();
  await expect(pencere).toHaveCount(0);

  // Sunucudaki oturum düşmüşken dokunuş: giriş ekranı, sonra hedef
  await page.context().clearCookies();
  await dokun(page, { tur: 'kritik_stok', kayit: k.ilac.id });
  await expect(page).toHaveURL(/#\/giris$/);
  await gir();
  await expect(page.locator('.perde .urun-ust h2')).toHaveText(k.ilac.ad);
});

test('başka kullanıcı girerse bekleyen hedef bırakılır', async ({ page, eczam }) => {
  const k = kayitlar(eczam.veritabani);
  await ac(page, eczam);
  await page.evaluate(() => globalThis.localStorage.setItem('eczam:bildirim-kisi', '999999'));
  await page.context().clearCookies();
  await page.goto(eczam.base + '/mobil/#/giris');
  await page.evaluate((d) => globalThis.sessionStorage.setItem('acilisBildirimi', d), JSON.stringify({ tur: 'fatura', kayit: k.fatura }));
  await page.reload();
  await formuAc(page, eczam);
  const rozet = page.waitForResponse((r) => r.url().endsWith('/api/bildirim-merkezi'));
  await page.getByRole('button', { name: 'Giriş Yap' }).click();
  await rozet;
  await expect(page).toHaveURL(/#\/ozet$/);
  await expect(page.locator('dialog.ft-kalem-pencere')).toHaveCount(0);
});

test('açık satış sepeti ve gönderilmemiş kayıtlar dokunuşta kaybolmaz', async ({ page, eczam }) => {
  const k = kayitlar(eczam.veritabani);
  await ac(page, eczam, '/mobil/#/hizli-satis');
  await expect(page.getByRole('heading', { name: 'Hızlı Satış' })).toBeVisible();
  await page.evaluate((id) => globalThis.EczamSepet.ekle({ id, ad: 'Sentetik sepet ürünü', satis_fiyati: 10, stok: 5 }, 2), k.ilac.id);
  await expect(page.getByText('Sentetik sepet ürünü').first()).toBeVisible();
  const kuyrukOncesi = await page.evaluate(() => globalThis.localStorage.getItem('eczanem:kuyruk'));
  await dokun(page, { tur: 'gun_sonu' });
  await expect(page.getByRole('heading', { name: 'Gün Sonu' })).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/hizli-satis'; });
  await expect(page.getByText('Sentetik sepet ürünü').first()).toBeVisible();
  expect(await page.evaluate(() => globalThis.localStorage.getItem('eczanem:kuyruk'))).toBe(kuyrukOncesi);
});

// Android kabuğu: dokunulan bildirim cihaz kanalından bir kez alınır.
function sahteKabuk(eskiKabuk) {
  const depo = new Map();
  let hedef = JSON.parse(globalThis.sessionStorage.getItem('yerelHedef') || 'null');
  const kanal = new globalThis.MessageChannel();
  kanal.port1.onmessage = ({ data }) => {
    const { no, islem, alan, anahtar, deger } = JSON.parse(data);
    let sonuc = null;
    if (islem === 'liste') sonuc = [];
    if (islem === 'oku') sonuc = depo.get(alan + anahtar) ?? null;
    if (islem === 'yaz') sonuc = Boolean(depo.set(alan + anahtar, deger));
    if (islem === 'sil') sonuc = true;
    if (islem === 'durum') sonuc = false;
    if (islem === 'bildirim-durum') sonuc = { kullanilabilir: true, izin: 'denied' };
    if (islem === 'bildirim-hedef') {
      if (eskiKabuk) return kanal.port1.postMessage(JSON.stringify({ no, hata: 'Cihaz deposu işlemi tamamlanamadı.' }));
      globalThis.hedefSorusu = (globalThis.hedefSorusu || 0) + 1;
      sonuc = hedef;
      hedef = null;
      globalThis.sessionStorage.removeItem('yerelHedef');
    }
    kanal.port1.postMessage(JSON.stringify({ no, sonuc }));
  };
  globalThis.addEventListener('DOMContentLoaded', () => globalThis.postMessage('eczam-depo', globalThis.location.origin, [kanal.port2]));
  globalThis.yerelDokun = (veri) => {
    hedef = veri;
    globalThis.dispatchEvent(new globalThis.Event('eczam-bildirim'));
  };
}

test.describe('Android', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile EczamApp/1.0 EczamDepo/1' });

  test('kapalı uygulamayı açan ve arka plandayken dokunulan bildirim kaydı açar', async ({ page, eczam }) => {
    const k = kayitlar(eczam.veritabani);
    await page.addInitScript(sahteKabuk, false);
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/mobil/#/ozet');
    await page.evaluate((d) => globalThis.sessionStorage.setItem('yerelHedef', d), JSON.stringify({ tur: 'fatura', kayit: String(k.fatura) }));
    await page.reload();
    await expect(page.locator('dialog.ft-kalem-pencere')).toContainText(`Fatura #${k.fatura}`);
    await page.evaluate((id) => globalThis.yerelDokun({ tur: 'kritik_stok', kayit: String(id) }), k.ilac.id);
    await expect(page.locator('.perde .urun-ust h2')).toHaveText(k.ilac.ad);
  });

  test('eski uygulama kabuğunda hedef sorulamaz; ekran bugünkü gibi açılır', async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.addInitScript(sahteKabuk, true);
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/mobil/#/ozet');
    await expect(page.getByRole('link', { name: 'Profil' }).first()).toBeVisible();
    expect(hatalar).toEqual([]);
  });
});
