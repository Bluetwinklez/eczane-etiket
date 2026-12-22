// Doğrudan okunamayan yedek: öneri kartı, yedek komutu, onay penceresi, kopyalama izni, tablolar ve kaldırma.
// PowerShell sahtedir (makinede SQL Server gerekmez); ekran ve sunucu uçları gerçektir.
const AxeBuilder = require('@axe-core/playwright').default;
const { test, expect, girisYap } = require('./yardimcilar');
const Y = require('../server/yerelKaynak');
const S = require('../server/sqlYedekSunucu');

test('sıkıştırılmış yedek SQL Server ile açılır: onaysız istek gitmez, geçici veritabanı sonunda kaldırılır', async ({ page, eczam }) => {
  const vtler = new Set();
  const nesne = (o) => ({ basliklar: Object.keys(o), satirlar: [Object.values(o)] });
  const bos = { basliklar: [], satirlar: [] };
  const komut = (sql) => {
    const ad = /EczamGecici_[0-9a-f]{24}/.exec(sql)?.[0];
    if (sql === S.T.sunucu()) return nesne({ surum: '16.0.1', yetki: '1' });
    if (sql.startsWith('RESTORE LABELONLY')) {
      if (!sql.includes('EczamGeciciVT-')) throw Object.assign(new Error('sql'), { numara: 3201 });
      return nesne({ FamilyCount: '1', FamilySequenceNumber: '1', MediaSetId: 'A' });
    }
    if (sql.startsWith('RESTORE HEADERONLY')) return nesne({ BackupType: '1', Position: '1', DatabaseName: 'EskiEczane', BackupFinishDate: '2026-12-22', SoftwareVersionMajor: '15' });
    if (sql.startsWith('RESTORE FILELISTONLY')) return nesne({ LogicalName: 'E', Type: 'D', Size: '1000' });
    if (sql.startsWith('RESTORE DATABASE')) vtler.add(ad);
    if (sql.includes('DROP DATABASE')) vtler.delete(ad);
    return sql.startsWith('SELECT COUNT') ? nesne({ adet: vtler.has(ad) ? '1' : '0' }) : bos;
  };
  const tablo = { sema: 'dbo', tablo: 'STOK', nesne_turu: 'U', satir: 1, basliklar: ['BARKOD', 'URUNADI', 'FIYAT', 'STOK'], satirlar: [['8690000000001', 'Örnek Ürün', '10', '1']] };
  Y.powershellAyarla(async (islem, p) => {
    if (islem === 'programlar') return { localdb: ['MSSQLLocalDB'] };
    if (islem === 'sqlListele') return [tablo];
    if (islem === 'sqlAktar') return tablo;
    try {
      return { durum: 'tamam', sonuclar: p.komutlar.map((k) => komut(k.sql)) };
    } catch (err) {
      return { durum: 'hata', numaralar: [err.numara] };
    }
  });
  const eskiKok = process.env.ECZAM_TARAMA_KOKLERI;
  process.env.ECZAM_TARAMA_KOKLERI = __dirname; // Windows dışında da yerel uçlar açık olsun
  try {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await girisYap(page.request, eczam);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(eczam.base + '/#veri-tasima');
    const sunucular = page.waitForResponse((r) => r.url().includes('/sql/sunucular'));
    await page.locator('#vt-dosya').setInputFiles({ name: 'eski <b>.bak', mimeType: 'application/octet-stream', buffer: Buffer.concat([Buffer.from('MSSQLBAK'), Buffer.alloc(4000, 1)]) });
    expect((await sunucular).status()).toBe(200);
    const kart = page.locator('[data-sunucuda]');
    await expect(kart).toContainText('eski <b>.bak');
    await expect(kart).toContainText('sıkıştırılmış ya da şifrelenmiş');
    await kart.locator('summary').click();
    await expect(kart.locator('[data-tsql]')).toHaveValue(/WITH COPY_ONLY, INIT, NO_COMPRESSION;$/);
    expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const erisim = await new AxeBuilder({ page }).include('[data-sunucuda]').withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(erisim.violations.map((v) => v.id)).toEqual([]);

    const istekler = [];
    page.on('request', (r) => { if (r.url().includes('/sunucuda/ac')) istekler.push(r.postDataJSON()); });
    const dugme = kart.getByRole('button', { name: 'SQL Server ile aç' });
    await dugme.focus();
    await page.keyboard.press('Enter');
    const onay = page.locator('.modal').filter({ hasText: 'Yedek SQL Server ile açılsın mı?' });
    await expect(onay).toContainText('geçici bir veritabanı oluşturulacak');
    await expect(onay).toContainText('sonra kaldırılacak');
    await onay.getByRole('button', { name: 'Vazgeç' }).click();
    await expect(dugme).toBeEnabled();
    expect(istekler).toEqual([]);

    await dugme.click();
    const ilk = page.waitForResponse((r) => r.url().includes('/sunucuda/ac'));
    await onay.getByRole('button', { name: 'Oluştur ve aç' }).click();
    expect((await ilk).status()).toBe(422);
    const kopya = page.locator('.modal').filter({ hasText: 'Yedek kopyalansın mı?' });
    const ikinci = page.waitForResponse((r) => r.url().includes('/sunucuda/ac'));
    await kopya.getByRole('button', { name: 'Kopyala ve aç' }).click();
    expect((await ikinci).status()).toBe(200);
    expect(istekler.map((i) => Boolean(i.kopyala))).toEqual([false, true]);
    await expect(page.locator('[data-tablo]')).toContainText('EskiEczane › dbo.STOK');
    expect(vtler.size).toBe(1);

    const kapat = page.waitForResponse((r) => r.url().includes('/sunucuda/kapat'));
    await page.locator('#vt-gecici-vt button').click();
    expect((await kapat).status()).toBe(200);
    await expect(page.locator('#vt-gecici-vt')).toHaveCount(0);
    expect(vtler.size).toBe(0);
    expect(hatalar).toEqual([]);
  } finally {
    await S.hepsiniKapat();
    Y.powershellAyarla(null);
    if (eskiKok === undefined) delete process.env.ECZAM_TARAMA_KOKLERI;
    else process.env.ECZAM_TARAMA_KOKLERI = eskiKok;
  }
});
