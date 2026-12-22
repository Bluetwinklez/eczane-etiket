// Test yardımcıları: olağan, ZipCrypto ve WinZip AES şifreli ZIP kurar (okuyucudan bağımsız yazılmıştır).
const zlib = require('node:zlib');
const crypto = require('node:crypto');

function zipCryptoSifrele(veri, parola, denetim) {
  const crcAdim = (c, b) => (zlib.crc32(Buffer.from([b]), (c ^ 0xffffffff) >>> 0) ^ 0xffffffff) >>> 0;
  let k0 = 305419896;
  let k1 = 591751049;
  let k2 = 878082192;
  const guncelle = (b) => {
    k0 = crcAdim(k0, b);
    k1 = Number((BigInt(k1 + (k0 & 255)) * 134775813n + 1n) & 0xffffffffn);
    k2 = crcAdim(k2, k1 >>> 24);
  };
  for (const b of parola) guncelle(b);
  const duz = Buffer.concat([crypto.randomBytes(11), Buffer.from([denetim]), veri]);
  return Buffer.from(duz.map((b) => {
    const t = (k2 | 2) & 0xffff;
    const s = b ^ (((t * (t ^ 1)) >>> 8) & 255);
    guncelle(b);
    return s;
  }));
}
function aesSifrele(veri, parola, guc) {
  const boy = [0, 16, 24, 32][guc];
  const tuz = crypto.randomBytes(boy / 2);
  const k = crypto.pbkdf2Sync(parola, tuz, 1000, boy * 2 + 2, 'sha1');
  const ecb = crypto.createCipheriv(`aes-${boy * 8}-ecb`, k.subarray(0, boy), null).setAutoPadding(false);
  const sayac = Buffer.alloc(Math.ceil(veri.length / 16) * 16);
  for (let i = 0; i < sayac.length; i += 16) sayac.writeUInt32LE(i / 16 + 1, i);
  const akis = ecb.update(sayac);
  const s = Buffer.from(veri.map((b, i) => b ^ akis[i]));
  return Buffer.concat([tuz, k.subarray(boy * 2), s, crypto.createHmac('sha1', k.subarray(boy, boy * 2)).update(s).digest().subarray(0, 10)]);
}

// dosyalar: [{ ad, veri, sifre?: Buffer|string, aes?: 1|2|3, duz?: true (sıkıştırmasız), acikBoy? }]
function zipKur(dosyalar) {
  const govde = [];
  const dizin = [];
  let yer = 0;
  for (const d of dosyalar) {
    const ad = Buffer.from(d.ad);
    const crc = d.aes ? 0 : zlib.crc32(d.veri);
    let yontem = d.duz ? 0 : 8;
    let icerik = d.duz ? d.veri : zlib.deflateRawSync(d.veri);
    let ek = Buffer.alloc(0);
    if (d.sifre && d.aes) {
      icerik = aesSifrele(icerik, d.sifre, d.aes);
      ek = Buffer.from([0x01, 0x99, 7, 0, 2, 0, 0x41, 0x45, d.aes, yontem, 0]);
      yontem = 99;
    } else if (d.sifre) icerik = zipCryptoSifrele(icerik, Buffer.from(d.sifre), crc >>> 24);
    const orta = Buffer.alloc(26);
    orta.writeUInt16LE(20, 0);
    orta.writeUInt16LE((d.sifre ? 1 : 0) | 0x800, 2);
    orta.writeUInt16LE(yontem, 4);
    orta.writeUInt32LE(0x5a210000, 6);
    orta.writeUInt32LE(crc, 10);
    orta.writeUInt32LE(icerik.length, 14);
    orta.writeUInt32LE(d.acikBoy ?? d.veri.length, 18);
    orta.writeUInt16LE(ad.length, 22);
    orta.writeUInt16LE(ek.length, 24);
    const bas = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), orta, ad, ek]);
    const kuyruk = Buffer.alloc(14);
    kuyruk.writeUInt32LE(yer, 10);
    dizin.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), orta, kuyruk, ad, ek]));
    govde.push(bas, icerik);
    yer += bas.length + icerik.length;
  }
  const d = Buffer.concat(dizin);
  const son = Buffer.alloc(22);
  son.write('PK\x05\x06', 0, 'latin1');
  son.writeUInt16LE(dosyalar.length, 8);
  son.writeUInt16LE(dosyalar.length, 10);
  son.writeUInt32LE(d.length, 12);
  son.writeUInt32LE(yer, 16);
  return Buffer.concat([...govde, d, son]);
}
module.exports = { zipKur };
