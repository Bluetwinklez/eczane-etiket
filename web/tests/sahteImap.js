// Süreç içi sahte IMAP sunucusu (TLS). Sertifika her çalıştırmada üretilir; diske yazılmaz.
const crypto = require('node:crypto');
const tls = require('node:tls');
const forge = require('node-forge');

function sertifikaUret(adlar = [{ type: 7, ip: '127.0.0.1' }, { type: 2, value: 'localhost' }]) {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = privateKey.export({ type: 'pkcs1', format: 'pem' });
  const ozel = forge.pki.privateKeyFromPem(key);
  const c = forge.pki.createCertificate();
  c.publicKey = forge.pki.setRsaPublicKey(ozel.n, ozel.e);
  c.serialNumber = '01' + crypto.randomBytes(8).toString('hex');
  c.validity.notBefore = new Date(Date.now() - 86400000);
  c.validity.notAfter = new Date(Date.now() + 86400000);
  const ad = [{ name: 'commonName', value: 'sahte-imap-' + crypto.randomBytes(4).toString('hex') }];
  c.setSubject(ad);
  c.setIssuer(ad);
  c.setExtensions([{ name: 'basicConstraints', cA: true, critical: true }, { name: 'subjectAltName', altNames: adlar }]);
  c.sign(ozel, forge.md.sha256.create());
  return { key, cert: forge.pki.certificateToPem(c) };
}

// kutu: { gecerlik, iletiler: Map(uid -> { ham: Buffer }) }. kanca(satir, soket, etiket) true dönerse komut orada yanıtlanmıştır.
async function sahteImapBaslat({ sertifika = sertifikaUret(), kullanici = 'eczane@ornek.test', sifre, yetenek = 'IMAP4rev1 AUTH=PLAIN' } = {}) {
  const d = { komutlar: [], gecerlik: 100, iletiler: new Map(), kanca: null, acilan: 0, yetenek, klasorler: ['INBOX'] };
  const soketler = new Set();
  const sunucu = tls.createServer({ key: sertifika.key, cert: sertifika.cert }, (s) => {
    d.acilan++;
    soketler.add(s);
    s.on('close', () => soketler.delete(s));
    s.on('error', () => {});
    s.write('* OK hazir {5}\r\n');
    let tampon = '';
    let kimlikBekleyen = null;
    s.on('data', (p) => {
      tampon += p.toString('latin1');
      for (let i = tampon.indexOf('\r\n'); i >= 0; i = tampon.indexOf('\r\n')) {
        const satir = tampon.slice(0, i);
        tampon = tampon.slice(i + 2);
        if (kimlikBekleyen) {
          const [, k, p2] = Buffer.from(satir, 'base64').toString('utf8').split('\0');
          s.write(k === kullanici && p2 === sifre ? `${kimlikBekleyen} OK\r\n` : `${kimlikBekleyen} NO [AUTHENTICATIONFAILED] ${p2}\r\n`);
          kimlikBekleyen = null;
        } else isle(satir);
      }
    });
    function isle(satir) {
      const bosluk = satir.indexOf(' ');
      const etiket = satir.slice(0, bosluk);
      const komut = satir.slice(bosluk + 1);
      d.komutlar.push(komut.replace(/^(LOGIN) .*/, '$1'));
      if (d.kanca?.(komut, s, etiket)) return;
      if (komut === 'CAPABILITY') s.write(`* CAPABILITY ${d.yetenek}\r\n${etiket} OK\r\n`);
      else if (komut === 'AUTHENTICATE PLAIN') {
        kimlikBekleyen = etiket;
        s.write('+ \r\n');
      } else if (komut.startsWith('LOGIN ')) {
        const q = (x) => '"' + x.replace(/[\\"]/g, '\\$&') + '"';
        s.write(komut === `LOGIN ${q(kullanici)} ${q(sifre)}` ? `${etiket} OK\r\n` : `${etiket} NO\r\n`);
      } else if (komut.startsWith('EXAMINE ')) {
        if (!d.klasorler.includes(komut.slice(9, -1))) return s.write(`${etiket} NO yok\r\n`);
        s.write(`* ${d.iletiler.size} EXISTS\r\n* OK [UIDVALIDITY ${d.gecerlik}] gecerli\r\n${etiket} OK [READ-ONLY]\r\n`);
      } else if (komut.startsWith('UID SEARCH SINCE ')) {
        s.write(`* SEARCH ${[...d.iletiler.keys()].join(' ')}\r\n${etiket} OK\r\n`);
      } else if (komut.startsWith('UID FETCH ')) {
        const [, kume, istek] = /^UID FETCH ([\d,]+) \((.*)\)$/.exec(komut);
        for (const uid of kume.split(',').map(Number)) {
          const ileti = d.iletiler.get(uid);
          if (!ileti) continue;
          const sinir = Number(/<0\.(\d+)>$/.exec(istek)[1]);
          const baslikMi = istek.includes('HEADER.FIELDS');
          let veri = ileti;
          if (baslikMi) {
            const bas = ileti.toString('latin1').split('\r\n\r\n')[0].replace(/\r\n(?=[ \t])/g, '\0');
            veri = Buffer.from(bas.split('\r\n').filter((x) => /^from:/i.test(x)).join('\r\n').replaceAll('\0', '\r\n') + '\r\n\r\n', 'latin1');
          }
          veri = veri.subarray(0, sinir);
          s.write(`* ${uid} FETCH (FLAGS () UID ${uid} ${baslikMi ? `RFC822.SIZE ${ileti.length} BODY[HEADER.FIELDS (FROM)]<0>` : 'BODY[]<0>'} {${veri.length}}\r\n`);
          s.write(veri);
          s.write(')\r\n');
        }
        s.write(`${etiket} OK\r\n`);
      } else if (komut === 'LOGOUT') s.end(`* BYE\r\n${etiket} OK\r\n`);
      else s.write(`${etiket} BAD\r\n`);
    }
  });
  sunucu.on('tlsClientError', () => {});
  sunucu.listen(0, '127.0.0.1');
  await new Promise((r) => sunucu.once('listening', r));
  return Object.assign(d, {
    port: sunucu.address().port, ca: sertifika.cert,
    kapat: () => new Promise((r) => {
      for (const s of soketler) s.destroy();
      sunucu.close(r);
    })
  });
}

const b64 = (v) => Buffer.from(v).toString('base64').replace(/.{76}/g, '$&\r\n');
const ek = (ad, veri, { tip = 'application/octet-stream', yerlesim = `attachment; filename="${ad}"` } = {}) =>
  `Content-Type: ${tip}\r\nContent-Transfer-Encoding: base64\r\n${yerlesim ? `Content-Disposition: ${yerlesim}\r\n` : ''}\r\n${b64(veri)}\r\n`;
let sinirNo = 0;
function cokParcali(parcalar, tip = 'mixed') {
  const sinir = `=_sinir_${++sinirNo}`;
  return `Content-Type: multipart/${tip}; boundary="${sinir}"\r\n\r\nonsoz\r\n${parcalar.map((p) => `--${sinir}\r\n${p}\r\n`).join('')}--${sinir}--\r\n`;
}
const GOVDE = 'Content-Type: text/html; charset=utf-8\r\n\r\n<a href="http://127.0.0.1:1/izle">Fatura</a><script>0</script>\r\n';
const eposta = (gonderen, parcalar) => Buffer.from(`Received: x\r\nFrom: ${gonderen}\r\nSubject: GIZLI-KONU\r\nMIME-Version: 1.0\r\n${cokParcali([GOVDE, ...parcalar])}`, 'utf8');

// Sıkıştırmasız ZIP
function zipYap(dosyalar) {
  const parcalar = [];
  const dizin = [];
  let konum = 0;
  for (const [ad, icerik] of dosyalar) {
    const a = Buffer.from(ad);
    const v = Buffer.from(icerik);
    const yerel = Buffer.alloc(30);
    yerel.writeUInt32LE(0x04034b50, 0);
    yerel.writeUInt32LE(v.length, 18);
    yerel.writeUInt32LE(v.length, 22);
    yerel.writeUInt16LE(a.length, 26);
    const m = Buffer.alloc(46);
    m.writeUInt32LE(0x02014b50, 0);
    m.writeUInt32LE(v.length, 20);
    m.writeUInt32LE(v.length, 24);
    m.writeUInt16LE(a.length, 28);
    m.writeUInt32LE(konum, 42);
    parcalar.push(yerel, a, v);
    dizin.push(m, a);
    konum += 30 + a.length + v.length;
  }
  const d = Buffer.concat(dizin);
  const son = Buffer.alloc(22);
  son.writeUInt32LE(0x06054b50, 0);
  son.writeUInt16LE(dosyalar.length, 8);
  son.writeUInt16LE(dosyalar.length, 10);
  son.writeUInt32LE(d.length, 12);
  son.writeUInt32LE(konum, 16);
  return Buffer.concat([...parcalar, d, son]);
}

module.exports = { sertifikaUret, sahteImapBaslat, eposta, ek, cokParcali, zipYap, b64 };
