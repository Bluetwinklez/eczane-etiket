// Büyük satış/hareket tablolarının satırları belleğe değil geçici dosyaya yazılır: her satır bir JSON dizisidir.
// Dosya analizle birlikte silinir. db.js yüklenmez; hafif işçi de kullanır.
const fs = require('node:fs');

const DISK_ESIGI = 20000; // bundan az satırlı tablo dosyaya yazılmaz
const EN_COK_DISK_SATIRI = 1000000;
const PARCA = 1024 * 1024;

function yazici(yol) {
  const fd = fs.openSync(yol, 'w', 0o600);
  let parca = [];
  let boy = 0;
  let satir = 0;
  const bosalt = () => {
    if (boy) fs.writeSync(fd, parca.join(''));
    parca = [];
    boy = 0;
  };
  return {
    yaz(s) {
      const metin = JSON.stringify(s) + '\n';
      parca.push(metin);
      boy += metin.length;
      satir++;
      if (boy >= PARCA) bosalt();
    },
    bitir() {
      try {
        bosalt();
      } finally {
        fs.closeSync(fd);
      }
      return { yol, satir };
    }
  };
}

function* satirMetinleri(yol) {
  const fd = fs.openSync(yol, 'r');
  try {
    const tampon = Buffer.allocUnsafe(PARCA);
    let artik = Buffer.alloc(0);
    for (;;) {
      const n = fs.readSync(fd, tampon, 0, PARCA, null);
      if (!n) break;
      const b = Buffer.concat([artik, tampon.subarray(0, n)]);
      const son = b.lastIndexOf(10);
      if (son < 0) { artik = b; continue; }
      artik = b.subarray(son + 1);
      yield* b.toString('utf8', 0, son).split('\n');
    }
    if (artik.length) yield artik.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}
function* oku(yol) {
  for (const s of satirMetinleri(yol)) yield JSON.parse(s);
}

// Tablonun bütün satırları: dosyadaysa oradan, değilse bellekten. Her dolaşımda baştan okunur.
const satirlari = (t) => (t.disk ? { [Symbol.iterator]: () => oku(t.disk.yol) } : t.satirlar);
const satirSayisi = (t) => (t.disk ? t.disk.satir : t.satirlar.length);

module.exports = { DISK_ESIGI, EN_COK_DISK_SATIRI, yazici, oku, satirMetinleri, satirlari, satirSayisi };
