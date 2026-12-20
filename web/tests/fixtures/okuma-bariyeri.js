// Yalnızca agir-is.test.js'nin oluşturduğu işçilerde --require ile yüklenir.
const { isMainThread, parentPort, getEnvironmentData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');

const tampon = getEnvironmentData('eczamTestOkumaBariyeri');
if (!isMainThread && tampon) {
  const bariyer = new Int32Array(tampon);
  let isMesajiAlindi = false;
  const beklet = () => {
    if (isMesajiAlindi && Atomics.compareExchange(bariyer, 0, 0, 1) === 0) {
      Atomics.notify(bariyer, 0);
      if (Atomics.wait(bariyer, 0, 1, 10_000) === 'timed-out') {
        throw new Error('Test okuma bariyeri serbest bırakılmadı');
      }
    }
  };
  const dinle = parentPort.on;
  parentPort.on = function (olay, dinleyici) {
    if (olay !== 'message') return dinle.call(this, olay, dinleyici);
    return dinle.call(this, olay, function (mesaj) {
      if (mesaj.isAdi && mesaj.veritabani) isMesajiAlindi = true;
      return dinleyici.call(this, mesaj);
    });
  };
  // Önbellekten gelen Excel gibi SQL çalıştırmayan işlerde yanıtı göndermeden bekle.
  const gonder = parentPort.postMessage;
  parentPort.postMessage = function (...args) {
    beklet();
    return gonder.apply(this, args);
  };

  const hazirla = DatabaseSync.prototype.prepare;
  DatabaseSync.prototype.prepare = function (...args) {
    const sorgu = hazirla.apply(this, args);
    for (const yontem of ['all', 'get', 'iterate']) {
      const oku = sorgu[yontem];
      sorgu[yontem] = function (...parametreler) {
        const sonuc = oku.apply(this, parametreler);
        // Modül yüklenirken yapılan bellek veritabanı hazırlığını bekletme.
        // Gerçek işin ilk okumasını, bağlantı ve işlem hâlâ açıkken durdur.
        beklet();
        return sonuc;
      };
    }
    return sorgu;
  };
}
