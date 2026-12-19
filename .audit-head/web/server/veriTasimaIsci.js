const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const { dbContext } = require('./db');
const { tablolariAktar } = require('./veriTasimaIsi');

const { veritabani, hazir, secenekler } = workerData;
const baglanti = new DatabaseSync(veritabani);
try {
  baglanti.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  dbContext.run(baglanti, () => tablolariAktar(hazir, secenekler,
    (islenen) => parentPort.postMessage({ islenen }),
    (sonuc) => parentPort.postMessage({ sonuc })
  ));
} finally {
  baglanti.close();
}
