const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');

// db.js yüklenirken şemayı hazırlar. Bu işlemler yalnızca işçinin özel belleğinde yapılır.
const asilDosya = process.env.ECZANEM_DB_PATH;
process.env.ECZANEM_DB_PATH = ':memory:';
const { isiYurut } = require('./agirIs');
if (asilDosya === undefined) delete process.env.ECZANEM_DB_PATH;
else process.env.ECZANEM_DB_PATH = asilDosya;

const { isAdi, veri, veritabani } = workerData;
const baglanti = new DatabaseSync(veritabani, { readOnly: true });
let sonuc;
try {
  baglanti.exec('PRAGMA busy_timeout = 5000; BEGIN');
  sonuc = isiYurut(isAdi, baglanti, veri);
} finally {
  baglanti.close();
}

const tampon = Buffer.isBuffer(sonuc);
if (tampon && sonuc.byteLength !== sonuc.buffer.byteLength) sonuc = Uint8Array.from(sonuc);
parentPort.postMessage({ sonuc, tampon }, tampon ? [sonuc.buffer] : []);
