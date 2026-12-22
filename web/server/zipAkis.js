// Diskteki ZIP'i belleğe almadan açar: içindeki SQL Server yedekleri geçici dosyaya akıtılır.
// Parolalı ZIP'in iki yaygın biçimi desteklenir: eski ZipCrypto ve WinZip AES (AE-1/AE-2).
// Parola yalnız çağrı boyunca bellekte durur; hata metinlerine ve günlüğe girmez.
// ZIP güvenilmez girdidir: konumlar denetlenir, açılan boy, oran ve boş disk sınırlıdır, girdi adı
// hiçbir zaman dosya yolu olarak kullanılmaz.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const EN_COK_GIRDI = 300;
const EN_COK_DIZIN = 16 * 1024 * 1024;
const EN_COK_ACIK = 64 * 1024 ** 3;
const ORAN_ESIGI = 64 * 1024 * 1024; // bu boydan sonra sıkıştırma oranı denetlenir
const EN_COK_ORAN = 400;
const BOS_KALACAK = 1024 ** 3;
const PARCA = 256 * 1024;
const YEDEK_ADI = /\.(bak|mdf|ndf)$/i;

const hata = (metin, kod) => Object.assign(new Error(metin), kod && { zipKodu: kod });
const BOZUK = 'ZIP dosyası bozuk ya da yarım; dosyayı kaynağından yeniden kopyalayın.';
const sifreHatasi = () => hata('ZIP şifresi yanlış. Şifreyi kontrol edip yeniden yazın.', 'sifre_yanlis');

function okuyucu(yol) {
  if (Buffer.isBuffer(yol)) {
    return {
      boy: yol.length,
      oku(konum, n) {
        if (!Number.isSafeInteger(konum) || konum < 0 || n < 0 || konum + n > yol.length) throw hata(BOZUK);
        return yol.subarray(konum, konum + n);
      },
      kapat() {}
    };
  }
  const fd = fs.openSync(yol, 'r');
  const boy = fs.fstatSync(fd).size;
  return {
    boy,
    oku(konum, n) {
      if (!Number.isSafeInteger(konum) || konum < 0 || n < 0 || konum + n > boy) throw hata(BOZUK);
      const b = Buffer.allocUnsafe(n);
      let o = 0;
      while (o < n) {
        const k = fs.readSync(fd, b, o, n - o, konum + o);
        if (!k) throw hata(BOZUK);
        o += k;
      }
      return b;
    },
    kapat: () => fs.closeSync(fd)
  };
}
const buyuk = (b, o) => {
  const n = Number(b.readBigUInt64LE(o));
  if (!Number.isSafeInteger(n)) throw hata(BOZUK);
  return n;
};

// Merkezi dizin; ZIP64 dahil
function dizinOku(z) {
  if (z.boy < 22) throw hata(BOZUK);
  const son = z.oku(Math.max(0, z.boy - 65557), Math.min(z.boy, 65557));
  let e = son.length - 22;
  while (e >= 0 && son.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw hata(BOZUK);
  let adet = son.readUInt16LE(e + 10);
  let boy = son.readUInt32LE(e + 12);
  let yer = son.readUInt32LE(e + 16);
  if (son.readUInt16LE(e + 4) !== son.readUInt16LE(e + 6)) throw hata('Parçalara bölünmüş ZIP açılamaz; dosyaları tek ZIP olarak sıkıştırın.');
  if ((adet === 0xffff || boy === 0xffffffff || yer === 0xffffffff) && e >= 20 && son.readUInt32LE(e - 20) === 0x07064b50) {
    const b = z.oku(buyuk(son, e - 12), 56);
    if (b.readUInt32LE(0) !== 0x06064b50) throw hata(BOZUK);
    adet = buyuk(b, 32);
    boy = buyuk(b, 40);
    yer = buyuk(b, 48);
  }
  if (boy > EN_COK_DIZIN) throw hata(BOZUK);
  const d = z.oku(yer, boy);
  const girdiler = [];
  for (let i = 0, o = 0; i < adet; i++) {
    if (o + 46 > d.length || d.readUInt32LE(o) !== 0x02014b50) throw hata(BOZUK);
    const adBoy = d.readUInt16LE(o + 28);
    const ekBoy = d.readUInt16LE(o + 30);
    const ekBas = o + 46 + adBoy;
    if (ekBas + ekBoy > d.length) throw hata(BOZUK);
    const g = {
      ad: d.toString('utf8', o + 46, ekBas), bayrak: d.readUInt16LE(o + 8), yontem: d.readUInt16LE(o + 10), saat: d.readUInt16LE(o + 12),
      crc: d.readUInt32LE(o + 16), sikisik: d.readUInt32LE(o + 20), acik: d.readUInt32LE(o + 24), yer: d.readUInt32LE(o + 42), aes: null
    };
    for (let k = ekBas; k + 4 <= ekBas + ekBoy;) {
      const n = d.readUInt16LE(k + 2);
      if (k + 4 + n > ekBas + ekBoy) break;
      if (d.readUInt16LE(k) === 1) {
        let p = k + 4;
        for (const alan of ['acik', 'sikisik', 'yer']) {
          if (g[alan] !== 0xffffffff) continue;
          if (p + 8 > k + 4 + n) throw hata(BOZUK);
          g[alan] = buyuk(d, p);
          p += 8;
        }
      } else if (d.readUInt16LE(k) === 0x9901 && n >= 7) g.aes = { surum: d.readUInt16LE(k + 4), guc: d[k + 8], yontem: d.readUInt16LE(k + 9) };
      k += 4 + n;
    }
    g.sifreli = Boolean(g.bayrak & 1);
    if (!g.ad.endsWith('/')) girdiler.push(g);
    if (girdiler.length > EN_COK_GIRDI) throw hata(`ZIP içinde ${EN_COK_GIRDI} dosyadan fazlası var; yalnız gereken dosyaları içeren bir ZIP hazırlayın.`);
    o = ekBas + ekBoy + d.readUInt16LE(o + 32);
  }
  return girdiler;
}

const zipMi = (b) => b.length >= 4 && b.readUInt32LE(0) === 0x04034b50;
// Bu yoldan açılması gereken ZIP mi: şifreli ya da içinde SQL Server yedeği var. Değilse (dizini
// okunamayan ZIP dahil) null; olağan okuyucu kendi sonucunu verir. Dosya yolu ya da Buffer alır.
function incele(yol) {
  const z = okuyucu(yol);
  try {
    if (z.boy < 22 || !zipMi(z.oku(0, 4))) return null;
    let girdiler;
    try {
      girdiler = dizinOku(z);
    } catch {
      return null;
    }
    const sifreli = girdiler.some((g) => g.sifreli);
    return sifreli || girdiler.some((g) => YEDEK_ADI.test(g.ad)) ? { sifreli, girdiler } : null;
  } finally {
    z.kapat();
  }
}

// ---- ZipCrypto ----
const CRC = new Uint32Array(256).map((_, i) => {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  return c >>> 0;
});
class ZipCrypto {
  constructor(sifre) {
    this.a = 0x12345678;
    this.b = 0x23456789;
    this.c = 0x34567890;
    for (const x of sifre) this.guncelle(x);
  }
  guncelle(x) {
    this.a = (this.a >>> 8) ^ CRC[(this.a ^ x) & 255];
    this.b = (Math.imul((this.b + (this.a & 255)) | 0, 134775813) + 1) | 0;
    this.c = (this.c >>> 8) ^ CRC[(this.c ^ (this.b >>> 24)) & 255];
  }
  coz(b) {
    for (let i = 0; i < b.length; i++) {
      const t = (this.c | 2) & 0xffff;
      const x = b[i] ^ ((Math.imul(t, t ^ 1) >>> 8) & 255);
      this.guncelle(x);
      b[i] = x;
    }
    return b;
  }
}

// ---- WinZip AES: küçük uçlu sayaçlı CTR, PBKDF2-SHA1 (1000), HMAC-SHA1'in ilk 10 baytı ----
class ZipAes {
  constructor(anahtar, mac) {
    this.sifreleyici = crypto.createCipheriv(`aes-${anahtar.length * 8}-ecb`, anahtar, null).setAutoPadding(false);
    this.hmac = crypto.createHmac('sha1', mac);
    this.sayac = 1;
    this.artan = Buffer.alloc(0);
  }
  coz(b) {
    this.hmac.update(b);
    const eksik = b.length - this.artan.length;
    let akis = this.artan;
    if (eksik > 0) {
      const sayaclar = Buffer.alloc(Math.ceil(eksik / 16) * 16);
      for (let o = 0; o < sayaclar.length; o += 16) sayaclar.writeUIntLE(this.sayac++, o, 6);
      akis = Buffer.concat([akis, this.sifreleyici.update(sayaclar)]);
    }
    for (let i = 0; i < b.length; i++) b[i] ^= akis[i];
    this.artan = akis.subarray(b.length);
    return b;
  }
}

// Eski arşivleyiciler parolayı Windows ya da DOS kod sayfasıyla yazar.
const TR1254 = { ğ: 0xf0, Ğ: 0xd0, ı: 0xfd, İ: 0xdd, ş: 0xfe, Ş: 0xde, ç: 0xe7, Ç: 0xc7, ö: 0xf6, Ö: 0xd6, ü: 0xfc, Ü: 0xdc };
const TR857 = { ğ: 0xa7, Ğ: 0xa6, ı: 0x8d, İ: 0x98, ş: 0x9f, Ş: 0x9e, ç: 0x87, Ç: 0x80, ö: 0x94, Ö: 0x99, ü: 0x81, Ü: 0x9a };
function sifreAdaylari(sifre) {
  const adaylar = [Buffer.from(sifre, 'utf8')];
  for (const tablo of [TR1254, TR857]) {
    const b = [...sifre].map((h) => tablo[h] ?? (h.charCodeAt(0) < 128 ? h.charCodeAt(0) : -1));
    if (!b.includes(-1) && !adaylar.some((a) => a.equals(Buffer.from(b)))) adaylar.push(Buffer.from(b));
  }
  return adaylar;
}

function veriYeri(z, g) {
  const b = z.oku(g.yer, 30);
  if (b.readUInt32LE(0) !== 0x04034b50) throw hata(BOZUK);
  return g.yer + 30 + b.readUInt16LE(26) + b.readUInt16LE(28);
}
const pbkdf2 = promisify(crypto.pbkdf2);

// Çözücü ve şifreli bölümün sınırları; parola bu girdiye uymuyorsa null
async function cozucuAc(z, g, sifre) {
  let bas = veriYeri(z, g);
  let boy = g.sikisik;
  if (!g.sifreli) return { bas, boy, coz: (b) => b, bitir: () => true };
  if (g.bayrak & 0x40) throw hata('Bu ZIP desteklenmeyen bir şifreleme kullanıyor; ZIP\'i açıp içindeki dosyayı seçin.');
  if (g.yontem === 99) {
    const uzun = { 1: 16, 2: 24, 3: 32 }[g.aes?.guc];
    if (!uzun) throw hata(BOZUK);
    const tuz = uzun / 2;
    if (boy < tuz + 12) throw hata(BOZUK);
    const b = z.oku(bas, tuz + 2);
    const k = await pbkdf2(sifre, b.subarray(0, tuz), 1000, uzun * 2 + 2, 'sha1');
    if (!k.subarray(uzun * 2).equals(b.subarray(tuz))) return null;
    const c = new ZipAes(k.subarray(0, uzun), k.subarray(uzun, uzun * 2));
    bas += tuz + 2;
    boy -= tuz + 12;
    const mac = z.oku(bas + boy, 10);
    return { bas, boy, coz: (x) => c.coz(x), bitir: () => c.hmac.digest().subarray(0, 10).equals(mac) };
  }
  if (boy < 12) throw hata(BOZUK);
  const c = new ZipCrypto(sifre);
  const baslik = c.coz(z.oku(bas, 12));
  if (baslik[11] !== (g.bayrak & 8 ? g.saat >>> 8 : g.crc >>> 24)) return null;
  return { bas: bas + 12, boy: boy - 12, coz: (x) => c.coz(x), bitir: () => true };
}

// Girdiyi yaz(parca) akışına açar. sinir: açılmış en çok bayt.
async function girdiAc(z, g, sifre, hedefAc, sinir, signal) {
  const yontem = g.yontem === 99 ? g.aes?.yontem : g.yontem;
  if (yontem !== 0 && yontem !== 8) throw hata('Bu ZIP desteklenmeyen bir sıkıştırma yöntemi kullanıyor; ZIP\'i açıp içindeki dosyayı seçin ya da olağan ZIP olarak yeniden sıkıştırın.');
  if (g.acik > sinir) throw hata('ZIP içindeki dosya açılınca boyut sınırını ya da diskteki boş yeri aşıyor.');
  const adaylar = g.sifreli ? sifreAdaylari(sifre || '') : [null];
  let sonHata = null;
  for (const aday of adaylar) {
    const c = await cozucuAc(z, g, aday);
    if (!c) continue;
    let boy = 0;
    let crc = 0;
    const kaynak = Readable.from((async function* () {
      for (let o = 0; o < c.boy; o += PARCA) {
        yield c.coz(z.oku(c.bas + o, Math.min(PARCA, c.boy - o)));
        await new Promise(setImmediate); // büyük arşivde sunucu yanıt vermeyi sürdürür
      }
    })(), { objectMode: false });
    const denetim = new Transform({
      transform(b, _k, bitti) {
        boy += b.length;
        if (boy > sinir || boy > g.acik) return bitti(hata('ZIP içindeki dosya bildirilen boydan ya da izin verilen sınırdan büyük.', 'sinir'));
        if (boy > ORAN_ESIGI && boy > g.sikisik * EN_COK_ORAN) return bitti(hata('ZIP içindeki dosyanın sıkıştırma oranı olağan dışı; güvenlik nedeniyle açılmadı.', 'sinir'));
        crc = zlib.crc32(b, crc);
        return bitti(null, b);
      }
    });
    try {
      await pipeline([kaynak, ...(yontem === 8 ? [zlib.createInflateRaw()] : []), denetim, hedefAc()], { signal });
      const saglam = boy === g.acik && c.bitir() && (g.aes?.surum === 2 || crc === g.crc);
      if (saglam) return;
      sonHata = hata(BOZUK);
    } catch (err) {
      if (signal?.aborted || err.zipKodu === 'sinir' && !g.sifreli || err.code === 'ENOSPC') throw err;
      sonHata = err;
    }
  }
  if (!g.sifreli) throw sonHata.constructor === Error && !sonHata.code ? sonHata : hata(BOZUK);
  // ZipCrypto'nun denetimi 1 bayttır: yanlış parola 256'da bir geçer ve içerik ancak burada tutmaz.
  if (sonHata && g.yontem === 99) throw hata(BOZUK);
  throw sifreHatasi();
}

// Yedekler geciciAc() ile alınan yollara, öbür dosyalar belleğe açılır.
// Döner: [{ ad, yol }] ya da [{ ad, veri }] ya da [{ ad, hata }]. Parola yanlışsa hiçbir şey bırakmadan hata verir.
async function icindekileriAc(yol, { sifre = null, geciciAc, geciciSil, signal, enCokBellek = 40 * 1024 * 1024, enCokToplamBellek = 200 * 1024 * 1024, enCokAcik = EN_COK_ACIK }) {
  const z = okuyucu(yol);
  const sonuc = [];
  let bellek = 0;
  let disk = 0;
  try {
    const girdiler = dizinOku(z);
    if (girdiler.some((g) => g.sifreli) && !sifre) throw hata('Bu ZIP şifreli; şifresini yazın.', 'sifre_gerekli');
    for (const g of girdiler) {
      const ad = g.ad;
      let hedef = null;
      try {
        if (YEDEK_ADI.test(ad)) {
          hedef = geciciAc();
          const s = fs.statfsSync(path.dirname(hedef));
          const sinir = Math.min(enCokAcik - disk, Math.max(0, s.bavail * s.bsize - BOS_KALACAK));
          // Parola adayları denenirken aynı dosyanın üzerine yazılır.
          await girdiAc(z, g, sifre, () => fs.createWriteStream(hedef, { flags: 'w', mode: 0o600 }), sinir, signal);
          disk += g.acik;
          sonuc.push({ ad, yol: hedef });
        } else {
          let parcalar;
          await girdiAc(z, g, sifre, () => {
            parcalar = [];
            return new Transform({ transform(b, _k, bitti) { parcalar.push(b); bitti(); } }).resume();
          }, Math.min(enCokBellek, enCokToplamBellek - bellek), signal);
          bellek += g.acik;
          sonuc.push({ ad, veri: Buffer.concat(parcalar) });
        }
      } catch (err) {
        if (hedef) geciciSil(hedef);
        if (signal?.aborted || err.zipKodu === 'sifre_yanlis') throw err;
        sonuc.push({ ad, hata: err.code === 'ENOSPC' ? 'Diskte yer kalmadı.' : err.constructor === Error && !err.code ? err.message : BOZUK });
      }
    }
    return sonuc;
  } catch (err) {
    for (const s of sonuc) if (s.yol) geciciSil(s.yol);
    throw err;
  } finally {
    z.kapat();
  }
}

module.exports = { incele, icindekileriAc, zipMi, YEDEK_ADI };
