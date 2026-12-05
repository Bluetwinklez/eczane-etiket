const app = require('./app');
const { otomatikYedeklemeyiBaslat } = require('./yedek');
const { gunSonuZamanlayiciBaslat } = require('./gunSonuOzeti');

const { hataKaydet } = require('./hataGunlugu');

const PORT = process.env.PORT || 3000;

// Yakalanmayan hata: gunluge yazilip surec kapanir; Windows baslaticisi sunucuyu yeniden acar
process.on('uncaughtException', (err) => {
  hataKaydet('sunucu-coktu', err.message, { yigin: String(err.stack || '').split('\n').slice(0, 8).join(' | ') });
  console.error(err);
  process.exit(1);
});
process.on('unhandledRejection', (err) => {
  hataKaydet('sunucu-promise', err && err.message ? err.message : String(err), { yigin: String((err && err.stack) || '').split('\n').slice(0, 6).join(' | ') });
});

// ECZAM_DEMO=1: herkese acik demo sunucusu (ornek veri, sabit demo hesabi)
const demo = require('./demo').demoHazirla();
if (demo) console.log(`Demo modu acik (${demo.satis} ornek satis eklendi)`);

otomatikYedeklemeyiBaslat();
gunSonuZamanlayiciBaslat();
require('./faturaKlasoru').izlemeyiBaslat();
require('./aylikRapor').zamanlayiciBaslat();
require('./islemKaydi').kayitTemizligiBaslat();
// Medula/ITS: ITS kuyrugu 2 dakikada bir gonderilir; "otomatik" acik subelerde gunun Medula
// receteleri 08:00-23:00 arasi yarim saatte bir alinir
{
  const { db: vt } = require('./db');
  const its = require('./kamu/its');
  const medula = require('./kamu/medula');
  const { yerelGun, yerelSimdi } = require('./zaman');
  setInterval(async () => {
    for (const { id } of vt.prepare('SELECT id FROM subeler').all()) {
      if (its.ayarlar(id).mod !== 'kapali') await its.gonder(id).catch((err) => console.error('ITS gonderim hatasi', err.message));
    }
  }, 2 * 60 * 1000).unref();
  setInterval(async () => {
    const saat = yerelSimdi().getUTCHours();
    if (saat < 8 || saat >= 23) return;
    for (const { id } of vt.prepare('SELECT id FROM subeler').all()) {
      const d = medula.durum(id);
      if (d.otomatik && d.hazir) await medula.esitle(id, null, yerelGun()).catch((err) => console.error('Medula esitleme hatasi', err.message));
    }
  }, 30 * 60 * 1000).unref();
}
// Ileri tarihli fiyatlar: acilista ve her saat basi vadesi gelenler uygulanir
{
  const { ileriFiyatlariUygula } = require('./routes/fiyatListesi');
  const calistir = () => {
    try {
      ileriFiyatlariUygula();
    } catch (err) {
      console.error('Ileri fiyat uygulanamadi', err.message);
    }
  };
  calistir();
  setInterval(calistir, 60 * 60 * 1000).unref();
}

app.listen(PORT, () => {
  console.log(`Eczam Programi ${PORT} portunda calisiyor`);
});
