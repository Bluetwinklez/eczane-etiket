const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZANEM_YEDEK_DIZINI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-yedek-saglik-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, ayarYaz } = require('../server/db');

test('kurulum listesi, yedek sağlığı ve değişen dosyanın yeniden doğrulanması', async (t) => {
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
    assert.equal((await admin.post('/api/sistem/yedek-saglik/test')).status, 404);
    assert.equal((await eczaci.post('/api/sistem/yedek-saglik/test')).status, 403);

    assert.equal((await admin.post('/api/yedekleme/otomatik/simdi')).status, 201);
    const yedekOku = fs.readFileSync;
    const yedekOkumalari = t.mock.method(fs, 'readFileSync', (dosya, ...args) => yedekOku(dosya, ...args));
    y = (await admin.get('/api/sistem/yedek-saglik')).data;
    assert.equal(y.gecerli, true);
    assert.equal(y.yas_saat, 0);
    assert.ok(y.kayit_sayisi > 10);
    assert.equal(y.durum, 'uyari', 'bulut kopyasi kapali');
    assert.equal(y.son_geri_yukleme_testi.basarili, true);
    assert.equal(y.son_geri_yukleme_testi.kayit_sayisi, y.kayit_sayisi);
    k = (await admin.get('/api/sistem/kurulum')).data;
    assert.equal(adim('yedek').tamam, true);

    const dosya = path.join(process.env.ECZANEM_YEDEK_DIZINI, y.son.dosya);
    const okumaSayisi = () => yedekOkumalari.mock.calls.filter(({ arguments: [yol] }) => yol === dosya).length;
    assert.equal((await admin.get('/api/sistem/kurulum')).status, 200);
    assert.equal(okumaSayisi(), 1);
    const gecerli = (await admin.get('/api/sistem/yedek-saglik')).data;
    assert.equal(gecerli.kayit_sayisi, y.kayit_sayisi);
    assert.equal(okumaSayisi(), 1);
    fs.appendFileSync(dosya, ' ');
    assert.equal((await admin.get('/api/sistem/yedek-saglik')).data.gecerli, true);
    assert.equal(okumaSayisi(), 2);
    const orijinal = fs.readFileSync(dosya, 'utf8');
    const ilkUrun = JSON.parse(orijinal).tablolar.ilaclar[0];
    db.prepare('UPDATE ilaclar SET ad = ? WHERE id = ?').run('Canlı katalogda kalan ad', ilkUrun.id);
    const canli = (await admin.get('/api/yedekleme/export')).data.tablolar;

    const vakalar = [
      ['bozuk JSON', '{bozuk', /JSON/],
      ['eksik tablo', orijinal, /Eksik tablolar: faturalar/, (veri) => delete veri.tablolar.faturalar],
      ['kırık yabancı anahtar', orijinal, /kırık kayıt bağlantısı/, (veri) => {
        veri.tablolar.stok_hareketleri.push({
          ilac_id: 99999999, sube_id: veri.tablolar.subeler[0].id, tip: 'giris', adet: 1
        });
      }]
    ];
    for (const [ad, metin, hata, degistir] of vakalar) {
      const veri = degistir ? JSON.parse(metin) : null;
      if (degistir) degistir(veri);
      fs.writeFileSync(dosya, veri ? JSON.stringify(veri) : metin);
      const test = await admin.post('/api/sistem/yedek-saglik/test');
      assert.equal(test.status, 200, ad);
      assert.equal(test.data.basarili, false, ad);
      assert.match(test.data.hata, hata, ad);
      y = (await admin.get('/api/sistem/yedek-saglik')).data;
      assert.equal(y.durum, 'kritik', ad);
      assert.deepEqual(y.son_geri_yukleme_testi, test.data, ad);
      assert.deepEqual((await admin.get('/api/yedekleme/export')).data.tablolar, canli, ad);
    }

    fs.writeFileSync(dosya, orijinal);
    const basari = await admin.post('/api/sistem/yedek-saglik/test');
    assert.equal(basari.data.basarili, true);
    assert.deepEqual((await admin.get('/api/yedekleme/export')).data.tablolar, canli);
    ayarYaz('son_yedek_dogrulama', JSON.stringify({ ...basari.data, zaman: '2000-01-01T00:00:00.000Z' }));
    assert.equal((await admin.post('/api/yedekleme/otomatik/simdi')).status, 201);
    y = (await admin.get('/api/sistem/yedek-saglik')).data;
    assert.equal(y.son_geri_yukleme_testi.basarili, true);
    assert.notEqual(y.son_geri_yukleme_testi.zaman, '2000-01-01T00:00:00.000Z');
  } finally {
    await s.kapat();
    fs.rmSync(process.env.ECZANEM_YEDEK_DIZINI, { recursive: true, force: true });
  }
});
