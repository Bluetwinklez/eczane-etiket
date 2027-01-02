// Ayar dosyasi (web/.env) her seyden once okunur: diger moduller ortam degiskenlerini yuklenirken okur
const ortamdanOkunan = require('./ortamDosyasi').yukle();
const app = require('./app');
const { hataKaydet } = require('./hataGunlugu');
const { baseDb } = require('./db');
const fs = require('node:fs');
const path = require('node:path');
const { X509Certificate } = require('node:crypto');

const sunucular = [];
const telefonDinleyicileri = app.locals.telefonDinleyicileri = {};
// Windows başlatıcısı web klasöründe çalışır ve bu bayrakla yeniden başlatmayı durdurur.
const durdurBayragi = path.resolve('data', 'durdur.bayrak');
let kapaniyor = false;

function kapat(bayrakla) {
  if (kapaniyor) return;
  kapaniyor = true;
  // Yeni istek alma; uzun bağlantılar kapanışı bekletmesin.
  Promise.race([
    Promise.all(sunucular.map((sunucu) => new Promise((bitti) => sunucu.close(bitti)))),
    new Promise((bitti) => setTimeout(bitti, 3000).unref()),
  ]).then(async () => {
    // Açık geçici SQL Server veritabanı kaldırılır; yetişmezse sonraki açılışta kaydından bulunur.
    await Promise.race([require('./sqlYedekSunucu').hepsiniKapat(), new Promise((bitti) => setTimeout(bitti, 8000).unref())]);
    // Çalışan ağır okuma işçisi kapanmadan WAL sıfırlanamaz (okuma anlık görüntüsü açık kalır).
    // Fatura OCR süreci kapanır (node.exe güncellemede kilitli kalmasın); yarım kalan okuma sonraki açılışta sürer.
    await Promise.race([require('./faturaSayfaIsi').kapat(), new Promise((bitti) => setTimeout(bitti, 1000).unref())]);
    await Promise.race([require('./agirIs').kapat(), new Promise((bitti) => setTimeout(bitti, 1000).unref())]);
    let kod = 0;
    try {
      const { busy } = baseDb.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      if (busy) console.warn('WAL sıfırlanamadı; başka bir veritabanı bağlantısı açık.');
    } catch (hata) {
      kod = 1;
      console.error('WAL denetim noktası yazılamadı:', hata.message);
    } finally {
      baseDb.close();
    }
    if (bayrakla) fs.writeFileSync(durdurBayragi, 'kapandi');
    process.exit(kod);
  }).catch((hata) => {
    console.error('Sunucu kapatılırken hata oluştu:', hata.message);
    process.exit(1);
  });
}

process.on('SIGINT', () => kapat(false));
process.on('SIGTERM', () => kapat(false));
setInterval(() => {
  let istek;
  try {
    istek = fs.readFileSync(durdurBayragi, 'utf8').trim();
  } catch (hata) {
    if (hata.code !== 'ENOENT') console.error('Durdurma bayrağı okunamadı:', hata.message);
  }
  if (istek === 'dur') kapat(true);
}, 250).unref();

const PORT = process.env.PORT || 3000;
// Yalnizca ayar adlari yazilir; degerler (sifreler) gunluge girmez
if (ortamdanOkunan.length) console.log('Ayar dosyasindan okundu (.env): ' + ortamdanOkunan.join(', '));
for (const uyari of require('./ayarDenetimi').denetle()) console.warn('AYAR UYARISI: ' + uyari);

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

// Periyodik arka plan isleri HTTP sunucusu dinlemeye gectikten hemen sonra baslatilir;
// boylece /api/health hazirlik yaniti agir zamanlayici modullerini beklemez.
function arkaPlanIsleriniBaslat() {
  if (kapaniyor) return;
  const { arkaIs, bakimda } = require('./yazmaKilidi');
  const kalintiSil = () => void require('./yedekAkisi').geciciKalintilariSil();
  kalintiSil();
  try {
    require('./routes/faturalar').bekleyenleriTamamla(app);
  } catch (err) {
    hataKaydet('fatura', 'Bekleyen faturalar denenemedi: ' + err.message);
  }
  require('./belgeDosyalari').sabitKalintilariSil();
  setInterval(kalintiSil, 60 * 60 * 1000).unref();
  // Geri yükleme yarıda kesildiyse eski belgeler yerine konur
  try {
    require('./belgeDosyalari').yarimKalaniOnar();
  } catch (err) {
    hataKaydet('yedek', 'Yarım kalan geri yüklemenin belgeleri onarılamadı: ' + err.message);
  }
  require('./yedek').otomatikYedeklemeyiBaslat();
  // Güncelleme kontrolü: açılıştan 30 sn sonra, sonra önbellek 6 saati geçince (GitHub istek sınırı).
  require('./guncellemeServisi').zamanlayiciBaslat();
  require('./gunSonuOzeti').gunSonuZamanlayiciBaslat();
  require('./faturaKlasoru').izlemeyiBaslat();
  require('./faturaEposta').izlemeyiBaslat();
  require('./aylikRapor').zamanlayiciBaslat();
  // Önceki çalışmadan kalan geçici SQL Server veritabanları (yalnız kayıtlı olanlar) kaldırılır.
  setTimeout(() => { require('./sqlYedekSunucu').kalanlariSil().catch(() => console.error('Kalan geçici SQL veritabanı kaldırılamadı.')); }, 45 * 1000).unref();
  // Önceki çalışmada yarım kalan ya da geri alınan geçmiş satışların görünmeyen satırları parça parça silinir.
  setTimeout(() => require('./gecmisSatis').arkadaTemizle(), 40 * 1000).unref();
  // Ay sonu alış raporu: eksik ayları kuyruklar, kapanmış ayları değişmez sürüm olarak arşivler (açılıştan 1 dk sonra).
  require('./alisRaporu').kapanisZamanlayicisiBaslat();
  // Fatura bildirimleri: ilk denetim 2 dk sonra, sonra 5 dk'da bir (ana iş parçacığını uzun tutmaz).
  require('./faturaBildirimleri').zamanlayiciBaslat();
  require('./itsSabah').zamanlayiciBaslat();
  require('./titckGuncelle').zamanlayiciBaslat();
  require('./islemKaydi').kayitTemizligiBaslat();
  // Medula/ITS: ITS kuyrugu 2 dakikada bir gonderilir; "otomatik" acik subelerde gunun Medula
  // receteleri 08:00-23:00 arasi yarim saatte bir (hatada artan aralikla) alinir. Moduller ilk zamanlayici tetiginde yuklenir.
  {
    const { db: vt } = require('./db');
    setInterval(async () => {
      if (bakimda()) return;
      const its = require('./kamu/its');
      for (const { id } of vt.prepare('SELECT id FROM subeler').all()) {
        if (its.ayarlar(id).mod !== 'kapali') await arkaIs(() => its.gonder(id)).catch((err) => console.error('ITS gonderim hatasi', err.message));
      }
    }, 2 * 60 * 1000).unref();
    // Bekleme suresi, durdurma ve yarim kalan is medulaTakip.js'te tutulur; burada yalnizca bakilir
    setInterval(async () => {
      if (bakimda()) return;
      const medula = require('./kamu/medula');
      for (const { id } of vt.prepare('SELECT id FROM subeler').all()) {
        await medula.zamanlayiciTuru(id).catch((err) => console.error('Medula esitleme hatasi', err.message));
      }
    }, 5 * 60 * 1000).unref();
  }
  // Ileri tarihli fiyatlar: acilista ve her saat basi vadesi gelenler uygulanir
  {
    const { db: vt } = require('./db');
    const calistir = () => {
      if (bakimda()) return;
      try {
        if (!vt.prepare("SELECT 1 FROM ileri_fiyatlar WHERE durum = 'bekliyor' LIMIT 1").get()) return;
        require('./routes/fiyatListesi').ileriFiyatlariUygula();
      } catch (err) {
        console.error('Ileri fiyat uygulanamadi', err.message);
      }
    };
    calistir();
    setInterval(calistir, 60 * 60 * 1000).unref();
  }
}

// Express 5 dinleme hatasini da bu geri cagirmaya verir. Port doluysa ayakta kalinmaz: arka plan isleri ayni
// veritabaninda ikinci kez calismasin; eczam-sunucu.bat bekleyip yeniden dener.
function dinlemeHatasi(err) {
  if (!err) return false;
  const ileti = err.code === 'EADDRINUSE' ? `${PORT} portu baska bir programda acik` : err.message;
  hataKaydet('http', 'Eczam baslatilamadi: ' + ileti);
  console.error('Eczam baslatilamadi:', ileti);
  process.exit(1);
}

// HTTPS (varsayilan acik; ECZAM_HTTPS=0 ile kapanir). HTTP portu acik kalir: tarayici sayfalari
// HTTPS'e yonlendirilir, telefon uygulamasi/sensorler/API eskisi gibi calisir.
const tls = require('./tls');
const HTTPS_PORT = Number(process.env.HTTPS_PORT) || 3443;
let tlsAyar = null;
try {
  tlsAyar = tls.sertifikaHazirla();
} catch (err) {
  hataKaydet('https', 'Sertifika hazirlanamadi: ' + err.message);
  console.error('HTTPS baslatilamadi (yalnizca HTTP):', err.message);
}
if (tlsAyar) {
  // Kendi urettigimiz yerel sertifikada HSTS gonderilmez (sertifika sorunu olursa tarayici kilitlenmesin)
  app.locals.hsts = tlsAyar.ozel;
  const httpsSunucu = require('https').createServer({ key: tlsAyar.key, cert: tlsAyar.cert, minVersion: 'TLSv1.2' }, app)
    .on('error', (err) => {
      hataKaydet('https', 'HTTPS portu acilamadi: ' + err.message);
      console.error('HTTPS portu acilamadi:', err.message);
      tls.durumAyarla({ aktif: false, hata: err.message });
    })
    .listen(HTTPS_PORT, () => {
      tls.durumAyarla({ port: HTTPS_PORT });
      console.log(`Eczam Programi HTTPS ${HTTPS_PORT} portunda calisiyor`);
    });
  sunucular.push(httpsSunucu);
  telefonDinleyicileri.https = httpsSunucu;
  telefonDinleyicileri.sertifika = new X509Certificate(tlsAyar.cert);
  const express = require('express');
  const http = express();
  http.disable('x-powered-by');
  http.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false);
  http.use(tls.httpYonlendirici(HTTPS_PORT));
  http.use(app);
  telefonDinleyicileri.http = http.listen(PORT, (err) => {
    if (dinlemeHatasi(err)) return;
    console.log(`Eczam Programi ${PORT} portunda calisiyor (sayfalar HTTPS'e yonlenir)`);
    setTimeout(arkaPlanIsleriniBaslat, 50).unref();
  });
} else {
  telefonDinleyicileri.http = app.listen(PORT, (err) => {
    if (dinlemeHatasi(err)) return;
    console.log(`Eczam Programi ${PORT} portunda calisiyor`);
    setTimeout(arkaPlanIsleriniBaslat, 50).unref();
  });
}
sunucular.push(telefonDinleyicileri.http);
