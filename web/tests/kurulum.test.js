const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZANEM_YEDEK_DIZINI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-yedek-saglik-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');

test('kurulum listesi ve yedek sagligi', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    assert.equal((await eczaci.get('/api/sistem/kurulum')).status, 403);

    let k = (await admin.get('/api/sistem/kurulum')).data;
    const adim = (x) => k.adimlar.find((a) => a.k === x);
    assert.ok(k.toplam >= 7);
    assert.equal(adim('yedek').tamam, false, 'henuz yedek yok');
    assert.equal(adim('kullanici').tamam, true);
    // Kasiyer henuz giris yapip sifresini degistirmedi
    assert.equal(adim('sifre').tamam, false);
    assert.match(adim('sifre').aciklama, /kasiyer/);
    assert.doesNotMatch(adim('sifre').aciklama, /admin/);
    await girisliIstemci(s.base, 'kasiyer');
    k = (await admin.get('/api/sistem/kurulum')).data;
    assert.equal(adim('sifre').tamam, true);
    assert.equal(adim('yz').istege_bagli, true);

    let y = (await admin.get('/api/sistem/yedek-saglik')).data;
    assert.equal(y.son, null);
    assert.equal(y.durum, 'kritik');

    assert.equal((await admin.post('/api/yedekleme/otomatik/simdi')).status, 201);
    y = (await admin.get('/api/sistem/yedek-saglik')).data;
    assert.equal(y.gecerli, true);
    assert.equal(y.yas_saat, 0);
    assert.ok(y.kayit_sayisi > 10);
    assert.equal(y.durum, 'uyari', 'bulut kopyasi kapali');
    k = (await admin.get('/api/sistem/kurulum')).data;
    assert.equal(adim('yedek').tamam, true);

    // Bozuk yedek dosyasi kritik gorunur
    const dosya = path.join(process.env.ECZANEM_YEDEK_DIZINI, y.son.dosya);
    fs.writeFileSync(dosya, '{bozuk');
    y = (await admin.get('/api/sistem/yedek-saglik')).data;
    assert.equal(y.gecerli, false);
    assert.equal(y.durum, 'kritik');
    assert.match(y.dogrulama_hatasi, /okunamadı/);
  } finally {
    await s.kapat();
  }
});
