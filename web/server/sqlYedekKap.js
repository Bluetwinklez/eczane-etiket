// SQL Server yedeğini (.bak, MTF kabı) ve veri dosyasını (.mdf/.ndf) rastgele erişimle açar:
// kabın bloklarını gezer, son tam yedeği seçer ve (dosya no, sayfa no) -> bayt konumu dizinini kurar.
// Dosyanın tamamı belleğe alınmaz ve hiçbir dosyaya yazılmaz. Sayfa içeriği sqlYedekOkuyucu.js'te çözülür.
const fs = require('fs');

const SAYFA = 8192;
const UZAM = 8; // bir uzam (extent) 8 sayfadır
const EN_COK_PARCA = 64;
const EN_COK_BLOK = 200000;

// Kodsuz düz Error: veriOkuyucu.okumaHatasiMetni bu metni kullanıcıya olduğu gibi gösterir.
const hata = (metin) => new Error(metin);
// Doğrudan okunamayan ama bir SQL Server'ın açabileceği yedek: ekranda "SQL Server ile aç" önerilir.
const sunucuHatasi = (metin) => Object.assign(new Error(metin), { sunucuIle: true });
const TAM_YEDEK = 'Eski programdan ya da SQL Server Management Studio\'dan yeni bir TAM yedek (sıkıştırma ve şifreleme kapalı) alıp onu seçin.';
const YARIM = 'Yedek dosyası yarım ya da bozuk. Dosyayı kaynağından yeniden kopyalayın; olmazsa yeni bir tam yedek alın.';

class Dosya {
  constructor(yol) {
    try {
      this.fd = fs.openSync(yol, 'r');
    } catch (err) {
      if (['EBUSY', 'EPERM', 'EACCES'].includes(err.code)) throw hata('Dosya başka bir program tarafından kullanılıyor ya da okuma izni yok. SQL Server bu veritabanını açık tutuyorsa bir tam yedek (.bak) alıp onu seçin.');
      throw hata('Dosya açılamadı. Dosyanın yerinde olduğunu kontrol edip yeniden seçin.');
    }
    const st = fs.fstatSync(this.fd);
    this.boy = st.size;
    this.degisme = st.mtimeMs;
  }
  oku(konum, boy, hedef = Buffer.allocUnsafe(boy)) {
    if (!Number.isSafeInteger(konum) || konum < 0 || boy < 0 || konum + boy > this.boy) throw hata(YARIM);
    let n = 0;
    while (n < boy) {
      let k;
      try {
        k = fs.readSync(this.fd, hedef, n, boy - n, konum + n);
      } catch {
        throw hata('Dosya okunurken disk hatası oluştu. Dosyayı bu bilgisayarın diskine kopyalayıp yeniden deneyin.');
      }
      if (!k) throw hata(YARIM);
      n += k;
    }
    return hedef.subarray(0, boy);
  }
  kapat() {
    if (this.fd !== null) fs.closeSync(this.fd);
    this.fd = null;
  }
}

// Blok kaynağı: { boy, degisme, oku(konum, boy, hedef?), kapat() }. Bu dosyanın geri kalanı ve okuyucu yalnız
// bu arayüzü kullanır. Sıkıştırılmış yedek için, kabı çözüp aynı arayüzü (açılmış akış üzerinde rastgele
// erişim) veren bir işlev KAP_ACICILAR'a imzasıyla eklenir: (dosya, önceki kayit()) => blok kaynağı.
//
// MSSQLBAK: sıkıştırılmış ve/veya şifreli yedek. Sıkıştırılmış olan sqlYedekSikisik.js'te açılır; şifreli
// yedek sertifika olmadan hiçbir yolla açılamaz, tanınmayan içerik "SQL Server ile aç" hatası verir.
const KAP_ACICILAR = new Map([['MSSQLBAK', (d, kayitli) => new (require('./sqlYedekSikisik').SikisikKaynak)(d, kayitli)]]);
function blokKaynagiAc(yol, kayitli) {
  const d = new Dosya(yol);
  try {
    if (d.boy < 512) return d;
    const imza = d.oku(0, 8).toString('latin1');
    if (KAP_ACICILAR.has(imza)) return KAP_ACICILAR.get(imza)(d, kayitli);
    if (imza === 'MSSQLBAK') throw sunucuHatasi(`Bu SQL Server yedeği sıkıştırılmış ya da şifrelenmiş; doğrudan okunamaz. ${TAM_YEDEK}`);
    return d;
  } catch (err) {
    d.kapat();
    throw err;
  }
}

const lsnOku = (b, o) => ({ vlf: b.readUInt32LE(o), blok: b.readUInt32LE(o + 4), yuva: b.readUInt16LE(o + 8) });
const lsnFark = (a, b) => a.vlf - b.vlf || a.blok - b.blok || a.yuva - b.yuva;

// 5 baytlık MTF tarihi: yıl 14, ay 4, gün 5, saat 5, dakika 6, saniye 6 bit
function mtfTarih(b, o) {
  const n = b.readUIntBE(o, 5);
  const al = (kay, bit) => Math.floor(n / 2 ** kay) % 2 ** bit;
  const p = [al(26, 14), al(22, 4), al(17, 5), al(12, 5), al(6, 6), al(0, 6)];
  if (p[0] < 1990 || p[0] > 2200 || p[1] < 1 || p[1] > 12 || p[2] < 1 || p[2] > 31 || p[3] > 23 || p[4] > 59 || p[5] > 59) return null;
  const s = p.map((x) => String(x).padStart(2, '0'));
  return `${s[0]}-${s[1]}-${s[2]} ${s[3]}:${s[4]}:${s[5]}`;
}

// MQCI akışındaki SCIN kaydı: yedek türü, veritabanı adı, tarih ve günlük sıra numaraları
function yapilandirmaOku(b) {
  if (b.length < 120 || b.toString('latin1', 0, 4) !== 'SCIN') return null;
  const adBoy = b.readUInt16LE(104);
  const adYer = b.readUInt16LE(106);
  if (!adBoy || adBoy % 2 || adBoy > 256 || adYer < 112 || adYer + adBoy > b.length) return null;
  return {
    tur: String.fromCharCode(b[87]),
    surum: b.readUInt16LE(94),
    veritabani: b.toString('utf16le', adYer, adYer + adBoy),
    tarih: mtfTarih(b, 77) || mtfTarih(b, 72),
    ilkLsn: lsnOku(b, 32), sonLsn: lsnOku(b, 42), denetimLsn: lsnOku(b, 52)
  };
}

const BLOK_ADI = /^[A-Z]{4}$/;
const hizala = (n, k) => Math.ceil(n / k) * k;

// Tek dosyadaki yedek kümeleri: [{ yapi, veri: [[konum, boy]], gunluk }]
function kumeleriOku(d) {
  const ilk = d.oku(0, Math.min(d.boy, 512));
  if (ilk.length < 160 || ilk.toString('latin1', 0, 4) !== 'TAPE') throw hata('Bu dosya bir SQL Server yedeği değil. Eski programın kendi yedeği olabilir; SQL Server\'dan alınmış .bak dosyasını seçin ya da listeleri Excel\'e aktarın.');
  const mantiksal = [512, 1024, 2048, 4096, 8192, 16384, 32768, 65536].includes(ilk.readUInt16LE(84)) ? ilk.readUInt16LE(84) : 512;
  const sonuc = { kumeler: [], aile: ilk.readUInt32LE(52), takim: null, parca: 1, kesik: false };
  let kume = null;
  let o = 0;
  for (let sayac = 0; o + 52 <= d.boy; sayac++) {
    if (sayac > EN_COK_BLOK) throw hata(YARIM);
    const b = d.oku(o, Math.min(64, d.boy - o));
    const ad = b.toString('latin1', 0, 4);
    if (!BLOK_ADI.test(ad)) {
      // Kümeler arası dolgu sıfır olabilir; başka bir içerik kabın bozulduğunu gösterir.
      if (!b.every((x) => x === 0)) { sonuc.kesik = true; break; }
      o = hizala(o + 1, mantiksal);
      continue;
    }
    if (ad === 'SFMB') { o = hizala(o + 1, 4096); continue; }
    if (ad === 'SSET') sonuc.kumeler.push((kume = { yapi: null, veri: [], gunluk: 0 }));
    let s = o + b.readUInt16LE(8);
    if (s < o + 52) { sonuc.kesik = true; break; }
    let bitti = false;
    for (let i = 0; i < EN_COK_BLOK && s + 22 <= d.boy; i++) {
      const h = d.oku(s, 22);
      const id = h.toString('latin1', 0, 4);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      const boy = Number(h.readBigUInt64LE(8));
      const veri = s + 22;
      if (!Number.isSafeInteger(boy) || veri + boy > d.boy) { sonuc.kesik = true; break; }
      if (h.readUInt16LE(16) || h.readUInt16LE(18)) throw sunucuHatasi(`Bu yedek sıkıştırılmış ya da şifrelenmiş; doğrudan okunamaz. ${TAM_YEDEK}`);
      if (id === 'RAID' && boy >= 28) {
        const r = d.oku(veri, 28);
        sonuc.takim = r.toString('hex', 0, 16);
        sonuc.parca = r.readUInt16LE(20);
      } else if (id === 'MQCI' && kume && !kume.yapi && boy < 1 << 20) kume.yapi = yapilandirmaOku(d.oku(veri, boy));
      else if (id === 'MQDA' && kume && boy > 2) {
        // Akış 2 baytlık önekle başlar, sonrası ham sayfalardır.
        if ((boy - 2) % SAYFA) throw sunucuHatasi(`Yedeğin veri bölümü beklenen biçimde değil. ${TAM_YEDEK}`);
        kume.veri.push([veri + 2, boy - 2]);
      } else if (id === 'MQTL' && kume) kume.gunluk += boy;
      s = hizala(veri + boy, 4);
      if (id === 'SPAD') { bitti = true; break; }
    }
    if (sonuc.kesik) break;
    // SPAD bir sonraki bloğa kadar doldurur; yoksa mantıksal blok sınırına geçilir.
    const sonraki = bitti ? s : hizala(Math.max(s, o + 1), mantiksal);
    if (sonraki <= o) break;
    o = sonraki;
  }
  return sonuc;
}

const TUR_HATASI = {
  I: 'Bu dosya fark (differential) yedeği; tek başına bütün kayıtları içermez.',
  L: 'Bu dosya yalnızca işlem günlüğü (log) yedeği; tabloları içermez.',
  F: 'Bu dosya veritabanının yalnızca bir bölümünün yedeği.',
  G: 'Bu dosya veritabanının yalnızca bir bölümünün fark yedeği.',
  P: 'Bu dosya kısmi (partial) yedek.',
  Q: 'Bu dosya kısmi fark yedeği.'
};

// Yazma ve okuma sırasında bir uzamın hangi veri dosyasına ait olduğunu sayfa başlıkları söyler.
class Dizin {
  constructor() {
    this.anahtar = new Float64Array(1024);
    this.konum = new Float64Array(1024); // parça sırası * 2^46 + bayt konumu
    this.n = 0;
  }
  ekle(dosyaNo, uzam, parca, konum) {
    if (this.n === this.anahtar.length) {
      for (const k of ['anahtar', 'konum']) {
        const y = new Float64Array(this.n * 2);
        y.set(this[k]);
        this[k] = y;
      }
    }
    this.anahtar[this.n] = dosyaNo * 2 ** 32 + uzam;
    this.konum[this.n++] = parca * 2 ** 46 + konum;
  }
  // Aynı uzam yedekte iki kez varsa (yedek sırasında yenilenen sayfalar) sonra yazılan geçerlidir.
  sirala() {
    const sira = Uint32Array.from({ length: this.n }, (_, i) => i).sort((a, b) => this.anahtar[a] - this.anahtar[b] || a - b);
    const a = new Float64Array(this.n);
    const k = new Float64Array(this.n);
    let n = 0;
    for (const i of sira) {
      if (n && a[n - 1] === this.anahtar[i]) n--;
      a[n] = this.anahtar[i];
      k[n++] = this.konum[i];
    }
    return { anahtar: a.slice(0, n), konum: k.slice(0, n) };
  }
}

function dizinBul(dizin, dosyaNo, sayfaNo) {
  const ara = dosyaNo * 2 ** 32 + Math.floor(sayfaNo / UZAM);
  let sol = 0;
  let sag = dizin.anahtar.length - 1;
  while (sol <= sag) {
    const o = (sol + sag) >> 1;
    if (dizin.anahtar[o] === ara) {
      const parca = Math.floor(dizin.konum[o] / 2 ** 46);
      return { parca, konum: dizin.konum[o] - parca * 2 ** 46 + (sayfaNo % UZAM) * SAYFA };
    }
    if (dizin.anahtar[o] < ara) sol = o + 1;
    else sag = o - 1;
  }
  return null;
}

// SQL Server veri bölümünü 1 MB'lık yazma birimine tamamlarken araya 101 türünde, dosya ve sayfa
// numarası sıfır olan dolgu sayfaları koyar. Veritabanına ait değildirler; kimlik ya da bozukluk sayılmazlar.
const DOLGU_TURU = 101;
const dolguMu = (b, p) => b[p + 1] === DOLGU_TURU && b.readUInt32LE(p + 24) === 0 && b.readUInt32LE(p + 32) === 0 && b.readUInt16LE(p + 36) === 0;

// Veri bölgesini sırayla okur ve her 8 sayfalık öbeğin kimliğini sayfa başlıklarından çıkarır.
// taninan ve celiski öbek sayısıdır.
function bolgeyiDizinle(d, parca, [bas, boy], dizin) {
  const OBEK = 4 * 1024 * 1024;
  const tampon = Buffer.allocUnsafe(OBEK);
  let taninan = 0;
  let celiski = 0;
  for (let o = 0; o < boy; o += OBEK) {
    const b = d[d.basliklariOku ? 'basliklariOku' : 'oku'](bas + o, Math.min(OBEK, boy - o), tampon);
    for (let u = 0; u < b.length; u += UZAM * SAYFA) {
      let dosyaNo = 0;
      let uzam = -1;
      let uymayan = false;
      for (let i = 0; i < UZAM && u + (i + 1) * SAYFA <= b.length; i++) {
        const p = u + i * SAYFA;
        if (b[p] !== 1 || b[p + 1] === 0 || dolguMu(b, p)) continue;
        const no = b.readUInt32LE(p + 32);
        const f = b.readUInt16LE(p + 36);
        if (!f && !no) continue; // ayrılmış ama hiç yazılmamış sayfa (SQL Server 2025)
        if (!f || no % UZAM !== i) { uymayan = true; continue; }
        const x = (no - i) / UZAM;
        if (uzam < 0) { dosyaNo = f; uzam = x; } else if (uzam !== x || dosyaNo !== f) uymayan = true;
      }
      if (uymayan) celiski++;
      if (uzam < 0) continue;
      taninan++;
      dizin.ekle(dosyaNo, uzam, parca, bas + o + u);
    }
  }
  return { taninan, celiski };
}

function yedekAc(dosyalar) {
  const kaplar = dosyalar.map(kumeleriOku);
  const ilk = kaplar[0];
  if (kaplar.some((k) => k.takim !== ilk.takim)) throw hata('Seçilen yedek dosyaları aynı yedeğin parçaları değil. Tek bir yedek dosyası ya da aynı yedeğin bütün parçalarını seçin.');
  const aileler = new Set(kaplar.map((k) => k.aile));
  if (aileler.size !== kaplar.length) throw hata('Aynı yedek parçası iki kez seçildi. Her parçayı bir kez seçin.');
  if (ilk.parca > 1 && kaplar.length < ilk.parca) throw hata(`Bu yedek ${ilk.parca} dosyaya bölünmüş, ${kaplar.length} dosya seçildi. Aynı yedeğin bütün parçalarını birlikte seçin.`);
  const adet = Math.max(...kaplar.map((k) => k.kumeler.length));
  let secilen = -1;
  let sonTur = null;
  for (let i = 0; i < adet; i++) {
    const kume = ilk.kumeler[i];
    if (!kume) continue;
    const tur = kume.yapi?.tur;
    // Yapı kaydı tanınmayan sürümlerde veri bölümü varsa denenir; eksikse sistem tabloları bulunamaz ve açık hata verilir.
    if (tur === 'D' || (!TUR_HATASI[tur] && kume.veri.length)) {
      const tamMi = kaplar.every((k) => k.kumeler[i]?.veri.length);
      if (tamMi && (secilen < 0 || !kume.yapi?.tarih || !ilk.kumeler[secilen].yapi?.tarih || kume.yapi.tarih >= ilk.kumeler[secilen].yapi.tarih)) secilen = i;
    } else if (TUR_HATASI[tur]) sonTur = tur;
  }
  if (secilen < 0) {
    if (sonTur) throw hata(`${TUR_HATASI[sonTur]} Aynı veritabanının TAM yedeğini seçin.`);
    throw hata(YARIM);
  }
  const uyarilar = [];
  const yapi = ilk.kumeler[secilen].yapi;
  if (adet > 1) uyarilar.push(`Dosyada ${adet} yedek var; en yeni tam yedek okundu.`);
  if (sonTur && ilk.kumeler.slice(secilen + 1).some((k) => TUR_HATASI[k.yapi?.tur])) uyarilar.push('Tam yedekten sonra alınmış fark ya da günlük yedekleri okunmadı; onlardaki son değişiklikler görünmez.');
  if (kaplar.some((k) => k.kesik)) uyarilar.push('Yedek dosyasının sonu eksik ya da bozuk; okunabilen bölüm kullanıldı. Kayıt sayılarını eski programla karşılaştırın.');
  const dizin = new Dizin();
  let taninan = 0;
  let celiski = 0;
  kaplar.forEach((k, parca) => {
    for (const bolge of k.kumeler[secilen].veri) {
      const r = bolgeyiDizinle(dosyalar[parca], parca, bolge, dizin);
      taninan += r.taninan;
      celiski += r.celiski;
    }
  });
  if (!taninan || celiski > taninan) throw sunucuHatasi(`Yedeğin içindeki sayfalar tanınamadı; yedek sıkıştırılmış, şifrelenmiş ya da bozuk olabilir. ${TAM_YEDEK}`);
  return { tur: 'bak', dizin: dizin.sirala(), yapi, uyarilar };
}

function veriDosyasiAc(dosyalar) {
  const numaralar = new Map();
  const uyarilar = [];
  dosyalar.forEach((d, i) => {
    if (d.boy < SAYFA * 16) throw hata('Bu dosya bir SQL Server veri dosyası değil ya da yarım kalmış.');
    const b = d.oku(0, SAYFA);
    if (b[0] !== 1 || b[1] !== 15 || b.readUInt32LE(32) !== 0 || !b.readUInt16LE(36)) throw hata('Bu dosya bir SQL Server veri dosyası (.mdf) değil ya da başı bozuk.');
    const no = b.readUInt16LE(36);
    if (numaralar.has(no)) throw hata('Seçilen veri dosyaları farklı veritabanlarına ait ya da aynı dosya iki kez seçildi.');
    numaralar.set(no, i);
    if (d.boy % SAYFA) uyarilar.push('Veri dosyasının sonu eksik; okunabilen bölüm kullanıldı.');
  });
  return { tur: 'mdf', numaralar, yapi: null, uyarilar };
}

const turBul = (d) => {
  if (d.boy < 512) throw hata('Dosya boş ya da çok küçük; SQL Server yedeği değil.');
  const b = d.oku(0, 64);
  return b[0] === 1 && b[1] === 15 && b.readUInt32LE(32) === 0 ? 'mdf' : 'bak';
};

// yollar: tek yedek, bölünmüş yedeğin bütün parçaları ya da .mdf + .ndf dosyaları.
// kayitli: önceki açılışın kayit() çıktısı; dosyalar değişmediyse dizin yeniden kurulmaz.
class SayfaKaynagi {
  constructor(yollar, kayitli = null) {
    if (!yollar.length || yollar.length > EN_COK_PARCA) throw hata('Yedek dosyası seçilmedi ya da çok fazla parça seçildi.');
    this.dosyalar = [];
    this.onbellek = new Map();
    this.okunan = 0;
    try {
      yollar.forEach((y, i) => this.dosyalar.push(blokKaynagiAc(y, kayitli?.bloklar?.[i])));
      const damga = this.dosyalar.map((d) => `${d.boy}:${d.degisme}`).join('|');
      if (kayitli) {
        if (kayitli.damga !== damga) throw hata('Yedek dosyası okunduktan sonra değişmiş. Dosyayı yeniden seçin.');
        this.bilgi = kayitli.bilgi;
      } else {
        const turler = new Set(this.dosyalar.map(turBul));
        if (turler.size > 1) throw hata('Yedek (.bak) ve veri dosyası (.mdf) birlikte okunamaz; yalnızca birini seçin.');
        this.bilgi = turler.has('mdf') ? veriDosyasiAc(this.dosyalar) : yedekAc(this.dosyalar);
        for (const d of this.dosyalar) if (d.uyari?.()) this.bilgi.uyarilar.push(d.uyari());
      }
      this.damga = damga;
    } catch (err) {
      // Sıkıştırılmış yedeğin bir bölümü burada çözülemediyse SQL Server yine de açabilir.
      if (err.constructor === Error && this.dosyalar.some((d) => d.uyari?.())) err.sunucuIle = true;
      this.kapat();
      throw err;
    }
  }
  kayit() {
    return { damga: this.damga, bilgi: this.bilgi, bloklar: this.dosyalar.map((d) => d.kayit?.()) };
  }
  yer(dosyaNo, sayfaNo) {
    if (this.bilgi.tur === 'bak') return dizinBul(this.bilgi.dizin, dosyaNo, sayfaNo);
    const parca = this.bilgi.numaralar.get(dosyaNo);
    if (parca === undefined || (sayfaNo + 1) * SAYFA > this.dosyalar[parca].boy) return null;
    return { parca, konum: sayfaNo * SAYFA };
  }
  dosyaVarMi(dosyaNo) {
    if (this.bilgi.tur === 'mdf') return this.bilgi.numaralar.has(dosyaNo);
    return Boolean(dizinBul(this.bilgi.dizin, dosyaNo, 0));
  }
  enCokSayfa() {
    return this.bilgi.tur === 'bak' ? this.bilgi.dizin.anahtar.length * UZAM : this.dosyalar.reduce((n, d) => n + Math.floor(d.boy / SAYFA), 0);
  }
  // Ham sayfa (kopya değil, önbellek sahibidir); bulunamazsa null
  ham(dosyaNo, sayfaNo) {
    const y = this.yer(dosyaNo, sayfaNo);
    if (!y) return null;
    this.okunan++;
    return this.dosyalar[y.parca].oku(y.konum, SAYFA);
  }
  kapat() {
    for (const d of this.dosyalar) d.kapat();
  }
}

module.exports = { SayfaKaynagi, SAYFA, UZAM, KAP_ACICILAR, hata, sunucuHatasi, lsnOku, lsnFark, TAM_YEDEK };
