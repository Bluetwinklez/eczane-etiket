const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');

// db.js yüklenirken şemayı hazırlar. Bu işlemler yalnızca işçinin özel belleğinde yapılır.
const asilDosya = process.env.ECZANEM_DB_PATH;
process.env.ECZANEM_DB_PATH = ':memory:';
const { isiYurut, sonucGonder } = require('./agirIs');
if (asilDosya === undefined) delete process.env.ECZANEM_DB_PATH;
else process.env.ECZANEM_DB_PATH = asilDosya;

// Her iş kendi salt okunur bağlantısını ve okuma işlemini açar, iş bitince ikisi de kapanır.
// Kalıcı işçi boşta beklerken açık bağlantı ya da anlık görüntü tutmaz; sonraki iş son commit'i görür.
async function yurut(isAdi, veri, veritabani) {
  const baglanti = new DatabaseSync(veritabani, { readOnly: true });
  try {
    baglanti.exec('PRAGMA busy_timeout = 5000; BEGIN');
    return await isiYurut(isAdi, baglanti, veri);
  } finally {
    baglanti.close();
  }
}

if (workerData?.kalici) {
  parentPort.on('message', async ({ id, isAdi, veri, veritabani, enCokBayt }) => {
    try {
      sonucGonder(parentPort, id, await yurut(isAdi, veri, veritabani), enCokBayt);
    } catch (err) {
      parentPort.postMessage({ id, hata: err?.message || String(err), kod: err?.code });
    }
  });
} else {
  const { isAdi, veri, veritabani, enCokBayt } = workerData;
  // Hata yakalanmaz: işçi 'error' olayıyla kapanır ve ana iş parçacığı işi reddeder.
  yurut(isAdi, veri, veritabani).then((sonuc) => sonucGonder(parentPort, undefined, sonuc, enCokBayt));
}
