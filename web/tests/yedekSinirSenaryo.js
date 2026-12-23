// yedek-akis-siniri.test.js bunu ayrı süreçte, yedekSinirKancasi.js yüklüyken çalıştırır. Her satır bir yolun sonucudur.
const fs = require('node:fs');
const path = require('node:path');
const { db, ayarYaz } = require('../server/db');
const Y = require('../server/yedek');
const agirIs = require('../server/agirIs');

const kok = process.env.ECZAM_TEST_KOK;
const bulut = path.join(kok, 'bulut');
ayarYaz('bulut_yedek', JSON.stringify({ aktif: true, klasor: bulut, sifre: 'sentetik-bulut-sifresi', sakla: 30 }));
db.exec('BEGIN');
const ekle = db.prepare('INSERT INTO musteriler (ad_soyad, adres) VALUES (?, ?)');
for (let i = 0; i < 3000; i++) ekle.run('Deneme ' + i, 'Ğ"\\ş '.repeat(700));
db.exec('COMMIT');

const yollar = {
  gunluk: () => Y.gunlukYedekAl({ zorla: true }),
  aktarimOncesi: () => Y.aktarimOncesiYedekAl(),
  eszamanli: async () => Y.otomatikYedekAl({ zorla: true }),
  disaAktar: async () => {
    const yol = path.join(kok, `disari-${Date.now()}`);
    await agirIs.calistir('yedekExport', { yol, sifre: process.env.ECZAM_YEDEK_SIFRESI });
    return { alindi: fs.statSync(yol).size > 1000 };
  },
  guncelleme: async () => {
    const s = await require('../server/guncellemeServisi')._ic.varsayilanYedek();
    return { alindi: s.basarili, hata: s.hata };
  },
  saglik: async () => {
    const s = await require('../server/kurulum').yedekSaglik();
    return { alindi: s.gecerli === true, hata: s.dogrulama_hatasi };
  }
};
(async () => {
  const sonuc = {};
  for (const [ad, is] of Object.entries(yollar)) {
    try {
      const r = await is();
      sonuc[ad] = { alindi: r.alindi === true, hata: r.hata, bulut: r.bulut && r.bulut.durum, bulutHata: r.bulut && r.bulut.mesaj };
    } catch (err) {
      sonuc[ad] = { alindi: false, hata: err.message };
    }
  }
  sonuc.sinama = Y.sonYedekDogrulama();
  process.stdout.write('SONUC:' + JSON.stringify(sonuc) + '\n');
  await agirIs.kapat();
  process.exit(0);
})();
