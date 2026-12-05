const zlib = require('node:zlib');

function zip(dosyalar) {
  const yerel = [];
  const merkez = [];
  let ofset = 0;
  for (const { ad, veri } of dosyalar) {
    const adB = Buffer.from(ad, 'utf8');
    const ham = Buffer.from(veri, 'utf8');
    const sikisik = zlib.deflateRawSync(ham);
    const crc = zlib.crc32(ham);
    const bas = Buffer.alloc(30);
    bas.writeUInt32LE(0x04034b50, 0);
    bas.writeUInt16LE(20, 4);
    bas.writeUInt16LE(0x0800, 6); // UTF-8 dosya adi
    bas.writeUInt16LE(8, 8); // deflate
    bas.writeUInt32LE(crc, 14);
    bas.writeUInt32LE(sikisik.length, 18);
    bas.writeUInt32LE(ham.length, 22);
    bas.writeUInt16LE(adB.length, 26);
    yerel.push(bas, adB, sikisik);
    const m = Buffer.alloc(46);
    m.writeUInt32LE(0x02014b50, 0);
    m.writeUInt16LE(20, 4);
    m.writeUInt16LE(20, 6);
    m.writeUInt16LE(0x0800, 8);
    m.writeUInt16LE(8, 10);
    m.writeUInt32LE(crc, 16);
    m.writeUInt32LE(sikisik.length, 20);
    m.writeUInt32LE(ham.length, 24);
    m.writeUInt16LE(adB.length, 28);
    m.writeUInt32LE(ofset, 42);
    merkez.push(m, adB);
    ofset += 30 + adB.length + sikisik.length;
  }
  const merkezB = Buffer.concat(merkez);
  const son = Buffer.alloc(22);
  son.writeUInt32LE(0x06054b50, 0);
  son.writeUInt16LE(dosyalar.length, 8);
  son.writeUInt16LE(dosyalar.length, 10);
  son.writeUInt32LE(merkezB.length, 12);
  son.writeUInt32LE(ofset, 16);
  return Buffer.concat([...yerel, merkezB, son]);
}

module.exports = { zip };
