const { Worker } = require('node:worker_threads');
const { baseDb, dbContext } = require('./db');

const ISCI_SINIRI = 2;
const ZAMAN_ASIMI_MS = 5 * 60 * 1000;
const sira = [];
let calisan = 0;

const isler = new Map([
  ['stokAnalizi', () => require('./routes/stokAnalizi').agirIsler.liste],
  ['stokExcel', () => require('./routes/stokAnalizi').agirIsler.excel],
  ['faturaExcel', () => require('./routes/faturalar').agirIsler.excel],
  ['faturaCsv', () => require('./routes/faturalar').agirIsler.csv],
  ['yedekExport', () => require('./yedek').yedekDisaAktar]
]);

function isiYurut(isAdi, baglanti, veri) {
  const is = isler.get(isAdi)();
  return dbContext.run(baglanti, () => is(baglanti, veri));
}

function siradakiniBaslat() {
  while (calisan < ISCI_SINIRI && sira.length) {
    const { isAdi, veri, veritabani, resolve, reject } = sira.shift();
    let isci;
    try {
      isci = new Worker(require.resolve('./agirIsci'), { workerData: { isAdi, veri, veritabani } });
    } catch (err) {
      reject(err);
      continue;
    }
    calisan++;
    let mesaj;
    let hata;
    const zamanlayici = setTimeout(() => {
      hata = Object.assign(new Error('Ağır okuma işi zaman aşımına uğradı'), { code: 'AGIR_IS_ZAMAN_ASIMI' });
      void isci.terminate();
    }, ZAMAN_ASIMI_MS);
    zamanlayici.unref();
    isci.once('message', (sonuc) => { mesaj = sonuc; });
    isci.once('error', (err) => { hata ??= err; });
    isci.once('exit', (kod) => {
      clearTimeout(zamanlayici);
      calisan--;
      if (hata) reject(hata);
      else if (kod !== 0 || !mesaj) reject(new Error(`Ağır okuma işçisi sonuç vermeden kapandı (${kod})`));
      else {
        const { sonuc, tampon } = mesaj;
        resolve(tampon ? Buffer.from(sonuc.buffer, sonuc.byteOffset, sonuc.byteLength) : sonuc);
      }
      siradakiniBaslat();
    });
    isci.unref();
  }
}

async function calistir(isAdi, veri) {
  if (!isler.has(isAdi)) throw new Error(`Bilinmeyen ağır okuma işi: ${isAdi}`);
  const baglanti = dbContext.getStore() || baseDb;
  const veritabani = baglanti.prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get()?.file;
  // Açık bir işlemin henüz kaydedilmemiş değişikliklerini yalnızca aynı bağlantı görür.
  if (!veritabani || baglanti.isTransaction) return isiYurut(isAdi, baglanti, veri);
  return new Promise((resolve, reject) => {
    sira.push({ isAdi, veri, veritabani, resolve, reject });
    siradakiniBaslat();
  });
}

module.exports = { calistir, isiYurut };
