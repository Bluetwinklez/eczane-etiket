const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');

// db.js yüklenirken şemayı hazırlar; bu yalnızca işçinin özel belleğinde olur.
// Ortam sonra geri yüklenir: yedek ve belge klasörleri ana süreçle aynı kalır.
const asilDosya = process.env.ECZANEM_DB_PATH;
process.env.ECZANEM_DB_PATH = ':memory:';
const { dbContext } = require('./db');
const { tablolariAktar } = require('./veriTasimaIsi');
const yedek = require('./yedek');
if (asilDosya === undefined) delete process.env.ECZANEM_DB_PATH;
else process.env.ECZANEM_DB_PATH = asilDosya;

const { veritabani, hazir, secenekler, yedekAl } = workerData;

// Sıra: önce tutarlı okuma görüntüsünden yedek, yedek adı aktarım kaydına
// yazılır, ancak ondan sonra tablolar kendi işlemlerinde yazılır. Yedek
// alınamazsa hiçbir satır yazılmaz.
async function calistir(baglanti) {
  if (yedekAl) {
    const bas = performance.now();
    let sonuc;
    try {
      sonuc = await yedek.aktarimOncesiYedekAl();
      if (!sonuc || !sonuc.alindi) throw new Error(sonuc?.sebep || 'yedek oluşturulamadı');
    } catch (err) {
      parentPort.postMessage({ yedekHatasi: err?.message || 'bilinmeyen hata' });
      return;
    }
    baglanti.prepare('UPDATE veri_aktarimlari SET yedek_dosyasi = ? WHERE id = ?').run(sonuc.dosya, secenekler.aktarimId);
    parentPort.postMessage({ yedek: sonuc.dosya, yedekMs: performance.now() - bas });
  }
  const bas = performance.now();
  const sonuclar = tablolariAktar(hazir, secenekler,
    (islenen) => parentPort.postMessage({ islenen }),
    (sonuc) => parentPort.postMessage({ sonuc })
  );
  // İptalde önceden bildirilen geçmiş satış sonucu değişmiş olabilir; kesin liste sonda gönderilir
  if (sonuclar.some((s) => s.iptal)) parentPort.postMessage({ sonuclar });
  parentPort.postMessage({ aktarimMs: performance.now() - bas });
}

const baglanti = new DatabaseSync(veritabani);
baglanti.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
dbContext.run(baglanti, () => calistir(baglanti))
  .finally(() => baglanti.close());
