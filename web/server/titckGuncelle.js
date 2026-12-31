// TİTCK'nin resmî e-reçete ilaç listesini arkada tazeler: firma, ATC, reçete türü ve aktif/pasif bilgisi buradan gelir.
// Yalnız titck.gov.tr'den indirir. İnternet yoksa ya da site yanıt vermezse eski liste durur, sonra yeniden denenir.
const { Worker } = require('node:worker_threads');
const { ayarOku } = require('./db');
const { sonListeyiIndir } = require('./titck');
const { yerelSimdi } = require('./zaman');

const GUN = 24 * 60 * 60 * 1000;
const YENILEME_GUNU = 7;

function gerekli(simdi = yerelSimdi().getTime()) {
  const son = Date.parse(String(ayarOku('titck_yuklenme') || '').replace(' ', 'T') + 'Z');
  return !Number.isFinite(son) || simdi - son >= YENILEME_GUNU * GUN;
}

// Excel ayrı iş parçacığında çözülür: kasa ve ekranlar beklemez
function cozdur(tampon) {
  return new Promise((coz, reddet) => {
    const isci = new Worker("const { parentPort, workerData } = require('node:worker_threads'); parentPort.postMessage(require(workerData.modul).listeyiCoz(Buffer.from(workerData.tampon)));",
      { eval: true, workerData: { modul: require.resolve('./titck'), tampon } });
    isci.once('message', coz);
    isci.once('error', reddet);
    isci.once('exit', (kod) => { if (kod) reddet(new Error('Liste çözülemedi')); });
  });
}

async function dene({ indir = sonListeyiIndir } = {}) {
  if (!gerekli()) return false;
  const cozum = await cozdur(await indir());
  const sonuc = require('./routes/titck').listeyiKaydet(null, cozum);
  if (sonuc.hata) throw new Error(sonuc.hata);
  return true;
}

function zamanlayiciBaslat() {
  if (process.env.ECZAM_DEMO === '1' || process.env.ECZAM_TITCK_OTOMATIK === '0') return;
  const calistir = () => dene().catch((err) => console.error('TİTCK listesi yenilenemedi:', err.message));
  setTimeout(calistir, 3 * 60 * 1000).unref();
  setInterval(calistir, 12 * 60 * 60 * 1000).unref();
}

module.exports = { dene, gerekli, zamanlayiciBaslat };
