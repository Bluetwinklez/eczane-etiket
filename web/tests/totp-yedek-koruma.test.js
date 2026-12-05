const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yedekVerisi } = require('../server/yedek');
const { yedekTotpAc } = require('../server/totpYedek');

test('yedegin iki adimli giris sirri ayri anahtarla korunur ve yanlis anahtar kayitlari degistirmez', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const sir = 'JBSWY3DPEHPK3PXP';
    db.prepare("UPDATE kullanicilar SET totp_sirri = ?, totp_aktif = 1 WHERE rol = 'eczaci'").run(sir);
    process.env.ECZAM_TOTP_YEDEK_ANAHTARI = 'ayri-sentetik-test-anahtari';
    const y = yedekVerisi();
    assert.ok(y.totp_kasasi);
    assert.equal(JSON.stringify(y).includes(sir), false);
    assert.equal(yedekTotpAc(y.tablolar, y.totp_kasasi).kullanicilar.find((u) => u.rol === 'eczaci').totp_sirri, sir);
    process.env.ECZAM_TOTP_YEDEK_ANAHTARI = 'baska-sentetik-anahtar';
    const geri = await admin.post('/api/yedekleme/import', y);
    assert.equal(geri.status, 400);
    assert.match(geri.data.error, /İki adımlı/);
    assert.equal(db.prepare("SELECT totp_sirri FROM kullanicilar WHERE rol = 'eczaci'").get().totp_sirri, sir);
  } finally {
    delete process.env.ECZAM_TOTP_YEDEK_ANAHTARI;
    await s.kapat();
  }
});
