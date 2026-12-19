// İlk kurulumda varsayılan hesapların scrypt özetleri (her biri ~80 ms) açılış yolunu tek tek bekletmesin diye
// bir işçi iş parçacığında, paralel ve şema kurulumuyla eş zamanlı hesaplanır. Özet, tuz ve parametreler
// hashPassword() ile aynıdır (scrypt, 16 bayt rastgele tuz, 64 bayt). Her özet bir kez kullanılır.
// İşçi açılamaz ya da hata verirse çağıran eşzamanlı hesaplamaya döner.
const crypto = require('node:crypto');

const ISCI_KODU = `
const { workerData: { sifreler, tuzlar, sinyal, port } } = require('node:worker_threads');
const crypto = require('node:crypto');
Promise.all(sifreler.map((sifre, i) => new Promise((tamam, hata) => {
  crypto.scrypt(sifre, tuzlar[i], 64, (h, ozet) => (h ? hata(h) : tamam(ozet.toString('hex'))));
}))).then((ozetler) => port.postMessage({ ozetler }), (h) => port.postMessage({ hata: String(h && h.message || h) }))
  .finally(() => { Atomics.store(sinyal, 0, 1); Atomics.notify(sinyal, 0); });
`;
const BEKLEME_MS = 15000;

let bekleyen = null;
const hazir = new Map();

function onHesapla(sifreler) {
  if (bekleyen || !sifreler.length) return;
  try {
    const { Worker, MessageChannel } = require('node:worker_threads');
    const tuzlar = sifreler.map(() => crypto.randomBytes(16).toString('hex'));
    const sinyal = new Int32Array(new SharedArrayBuffer(4));
    const { port1, port2 } = new MessageChannel();
    const isci = new Worker(ISCI_KODU, { eval: true, workerData: { sifreler, tuzlar, sinyal, port: port2 }, transferList: [port2] });
    isci.on('error', () => {});
    isci.unref();
    bekleyen = { sifreler, tuzlar, sinyal, port: port1, isci };
  } catch {
    bekleyen = null;
  }
}

function sonucuTopla() {
  const { sifreler, tuzlar, sinyal, port, isci } = bekleyen;
  bekleyen = null;
  try {
    if (Atomics.wait(sinyal, 0, 0, BEKLEME_MS) === 'timed-out') return;
    const mesaj = require('node:worker_threads').receiveMessageOnPort(port)?.message;
    if (!Array.isArray(mesaj?.ozetler)) return;
    sifreler.forEach((sifre, i) => {
      if (!hazir.has(sifre)) hazir.set(sifre, { hash: mesaj.ozetler[i], salt: tuzlar[i] });
    });
  } finally {
    port.close();
    isci.terminate().catch(() => {});
  }
}

// Önceden hesaplanmış özeti verir (bir kez); yoksa null.
function al(sifre) {
  if (bekleyen && bekleyen.sifreler.includes(sifre)) sonucuTopla();
  const ozet = hazir.get(sifre);
  if (!ozet) return null;
  hazir.delete(sifre);
  return ozet;
}

module.exports = { onHesapla, al };
