// Sıkıştırılmış SQL Server yedeği (MSSQLBAK kabı): açılmış akış üzerinde rastgele erişim verir, böylece
// sqlYedekKap.js'in geri kalanı düz yedekle aynı yoldan çalışır. Dosya hiçbir zaman bütün olarak açılmaz.
//
// Kabın düzeni (SQL Server 2012, 2014, 2017 ve 2025 yedeklerinde her blok üzerinde doğrulandı):
//  - 0: "MSSQLBAK"; 8: kap sürümü (1: 2012, 2: 2014 ve sonrası). İlk blok sürüm 1'de 16., sürüm 2'de 480. bayttadır.
//  - Blok başlığı sürüm 1'de 8, sürüm 2'de 28 bayttır: 0: işaret (0x81 / 0x21), 1: açık boy / 512,
//    2: sıkışık boy (uint16), son 4 bayt: sağlama. Sürüm 2'de aradaki 20 bayt bellek artığıdır, kullanılmaz.
//  - Ardından MS-XCA "LZ77+Huffman" (Xpress Huffman) verisi gelir. Bir sonraki blok hemen arkasındadır.
//  - Sağlama: sıkışık veri 4 bayta sıfırla tamamlanır; her uint32 için s = rol(s, 1) ^ değer.
//  - Yazma sonunda aygıt bloğu sınırına kadar artık kalır. Sınırda sıkıştırılmamış SFMB blokları durur;
//    bunlar açılmış akışa girmez. Akışın kendisi olağan MTF düzenindedir.
// Örneklerde hiç görülmeyenler: sıkıştırılmadan bırakılmış blok, şifreli yedek, ZSTD ile sıkıştırma.
// Tanınmayan işaret tahminle çözülmez; "SQL Server ile aç" önerilir.
const { hata, sunucuHatasi, TAM_YEDEK } = require('./sqlYedekKap');

const SURUMLER = {
  1: { ilk: 16, baslik: 8, isaret: 0x81 },
  2: { ilk: 480, baslik: 28, isaret: 0x21 }
};
const TABLO = 256; // 512 simgenin 4 bitlik kod boyları
const PARCA = 65536; // her 64 KB açık veride yeni kod tablosu gelir
const EN_AZ_VERI = TABLO + 4;
const EN_COK_BLOK = 4 * 1024 * 1024; // 64 KB'lık bloklarla 256 GB
const EN_COK_BOS = 200000;
const ONBELLEK = 64; // en çok 64 blok (olağan 4 MB)
const BASLIK_ARAMA = 65536;
const BASLIK_YETER = 96; // sayfa başlığı

const tanimsiz = () => sunucuHatasi(`Bu SQL Server yedeği sıkıştırılmış ya da şifrelenmiş; doğrudan okunamaz. ${TAM_YEDEK}`);

// ---- MS-XCA LZ77+Huffman ----
const kodlar = new Uint16Array(32768); // 15 bit -> simge * 16 + kod boyu
const boylar = new Uint8Array(512);
const sayilar = new Uint32Array(16);
const yerler = new Uint32Array(16);
function tabloKur(b, o) {
  sayilar.fill(0);
  for (let i = 0; i < TABLO; i++) {
    const v = b[o + i];
    sayilar[boylar[2 * i] = v & 15]++;
    sayilar[boylar[2 * i + 1] = v >> 4]++;
  }
  let yer = 0;
  for (let l = 1; l < 16; l++) {
    yerler[l] = yer;
    yer += sayilar[l] << (15 - l);
  }
  if (yer !== 32768) return false; // eksik ya da taşan kod
  for (let s = 0; s < 512; s++) {
    const l = boylar[s];
    if (!l) continue;
    const son = yerler[l] + (1 << (15 - l));
    if (l > 11) for (let i = yerler[l]; i < son; i++) kodlar[i] = (s << 4) | l;
    else kodlar.fill((s << 4) | l, yerler[l], son);
    yerler[l] = son;
  }
  return true;
}

// b[bas..son) verisini hedef[yer..yer+boy) içine açar; veri tam olarak boy bayt vermiyorsa false.
// yeter < boy ise yalnız baştaki en az o kadar bayt açılır. Her adım en az bir bayt yazar, döngü sınırlıdır.
function blokCoz(b, bas, son, hedef, yer, boy, yeter = boy) {
  let p = bas;
  let n = yer;
  const bitis = yer + boy;
  const dur = yer + Math.min(yeter, boy);
  while (n < dur) {
    if (p + EN_AZ_VERI > son || !tabloKur(b, p)) return false;
    p += TABLO;
    let bit = ((b[p] | (b[p + 1] << 8)) << 16) | b[p + 2] | (b[p + 3] << 8);
    p += 4;
    let kalan = 16;
    const parca = Math.min(dur, n + PARCA);
    while (n < parca) {
      const k = kodlar[bit >>> 17];
      let l = k & 15;
      bit <<= l;
      kalan -= l;
      if (kalan < 0) {
        if (p + 1 < son) bit |= (b[p] | (b[p + 1] << 8)) << -kalan;
        else if (p > son + 2) return false;
        p += 2;
        kalan += 16;
      }
      const s = k >> 4;
      if (s < 256) { hedef[n++] = s; continue; }
      let m = s & 15;
      l = (s >> 4) & 15;
      if (m === 15) {
        if (p >= son) return false;
        m = b[p++];
        if (m === 255) {
          if (p + 2 > son) return false;
          m = b[p] | (b[p + 1] << 8);
          p += 2;
          if (m === 0) {
            if (p + 4 > son) return false;
            m = b.readUInt32LE(p);
            p += 4;
          }
          if (m < 15) return false;
        } else m += 15;
      }
      m += 3;
      let geri = 1;
      if (l) {
        geri = (1 << l) | (bit >>> (32 - l));
        bit <<= l;
        kalan -= l;
        if (kalan < 0) {
          if (p + 1 < son) bit |= (b[p] | (b[p + 1] << 8)) << -kalan;
          else if (p > son + 2) return false;
          p += 2;
          kalan += 16;
        }
      }
      if (n - geri < yer || m > bitis - n) return false;
      if (geri === 1 && m > 16) { hedef.fill(hedef[n - 1], n, n + m); n += m; }
      else if (geri >= m && m > 48) { hedef.copyWithin(n, n - geri, n - geri + m); n += m; }
      else for (const e = n + m; n < e; n++) hedef[n] = hedef[n - geri];
    }
  }
  return true;
}

function saglama(b, bas, son) {
  let s = 0;
  let o = bas;
  for (; o + 4 <= son; o += 4) s = ((s << 1) | (s >>> 31)) ^ (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24));
  if (o < son) {
    let x = 0;
    for (let i = 0; o + i < son; i++) x |= b[o + i] << (8 * i);
    s = ((s << 1) | (s >>> 31)) ^ x;
  }
  return s >>> 0;
}

// Başlık geçerliyse { acik, veri, son, saglama }; konumlar b içindedir
function baslikOku(b, o, s) {
  if (o + s.baslik > b.length || b[o] !== s.isaret || !b[o + 1]) return null;
  const boy = b.readUInt16LE(o + 2);
  if (boy < EN_AZ_VERI) return null;
  return { acik: b[o + 1] * 512, veri: o + s.baslik, son: o + s.baslik + boy, saglama: b.readUInt32LE(o + s.baslik - 4) };
}

// Dosyanın ilk baytlarındaki TAPE bloğunu açar (b: en az ilk birkaç KB); olmazsa null
function ilkBlok(b) {
  const s = b.length >= 16 && b.toString('latin1', 0, 8) === 'MSSQLBAK' ? SURUMLER[b.readUInt32LE(8)] : null;
  const h = s && baslikOku(b, s.ilk, s);
  if (!h || h.son > b.length || saglama(b, h.veri, h.son) !== h.saglama) return null;
  const acik = Buffer.alloc(h.acik);
  return blokCoz(b, h.veri, h.son, acik, 0, h.acik) && acik.toString('latin1', 0, 4) === 'TAPE' ? acik : null;
}

const buyut = (dizi) => {
  const y = new Float64Array(dizi.length * 2);
  y.set(dizi);
  return y;
};

class SikisikKaynak {
  constructor(dosya, kayitli = null) {
    this.dosya = dosya;
    this.degisme = dosya.degisme;
    this.onbellek = new Map();
    this.ham = Buffer.allocUnsafe(PARCA + 32);
    this.sonBlok = 0;
    this.bozuk = new Set();
    if (kayitli) {
      if (kayitli.dosyaBoyu !== dosya.boy || kayitli.degisme !== dosya.degisme) throw hata('Yedek dosyası okunduktan sonra değişmiş. Dosyayı yeniden seçin.');
      this.dizin = kayitli;
    } else this.dizin = this.dizinle();
    this.boy = this.dizin.acik[this.dizin.adet];
  }
  // İlk açılışta kurulan blok dizini; sonraki açılışlara verilir
  kayit() { return this.dizin; }
  kapat() { this.dosya.kapat(); }

  // Yalnız blok başlıklarını gezer; blokların içi açılmaz.
  dizinle() {
    const d = this.dosya;
    const bas = d.oku(0, Math.min(d.boy, BASLIK_ARAMA));
    if (!ilkBlok(bas)) throw tanimsiz();
    const s = SURUMLER[bas.readUInt32LE(8)];
    let yer = new Float64Array(1024); // blok başlığının dosyadaki yeri
    let acik = new Float64Array(1024); // bloğun açılmış akıştaki yeri
    let n = 0;
    let o = s.ilk;
    let sinir = 0; // aygıt bloğu; ilk SFMB'den öğrenilir
    let bos = 0;
    let kesik = true; // tam dosya SFMB ile (ve varsa sıfır dolguyla) biter
    const h = Buffer.allocUnsafe(32);
    while (o < d.boy) {
      const b = d.oku(o, Math.min(s.baslik, d.boy - o), h);
      const k = baslikOku(b, 0, s);
      if (k && o + k.son <= d.boy) {
        if (n >= EN_COK_BLOK) throw sunucuHatasi(`Bu sıkıştırılmış yedek doğrudan okunamayacak kadar büyük. ${TAM_YEDEK}`);
        if (n + 2 > yer.length) { yer = buyut(yer); acik = buyut(acik); }
        yer[n] = o;
        acik[n + 1] = acik[n] + k.acik;
        n++;
        o += k.son;
        kesik = true;
        continue;
      }
      const adim = sinir || 512;
      if (o % adim) {
        // Yazma sonu: sınıra kadar artık vardır. Artık, rastlantıyla başlığa benzemişse sağlaması tutmaz.
        if (n > 1 && yer[n - 1] % adim && !this.saglamMi(yer[n - 1], s)) o = yer[--n];
        o = Math.ceil(o / adim) * adim;
        continue;
      }
      if (o + 512 <= d.boy && b.toString('latin1', 0, 4) === 'SFMB') {
        const boy = d.oku(o + 8, 2).readUInt16LE(0);
        sinir = boy >= 512 && boy % 512 === 0 && !(boy & (boy - 1)) ? boy : 512;
        o += sinir;
        kesik = o > d.boy;
        continue;
      }
      const dolgu = d.oku(o, Math.min(512, d.boy - o)).every((x) => x === 0);
      if ((!dolgu && (sinir || o >= BASLIK_ARAMA)) || ++bos > EN_COK_BOS) { kesik = true; break; }
      o += 512;
    }
    if (n < 2) throw tanimsiz();
    return { dosyaBoyu: d.boy, degisme: d.degisme, surum: bas.readUInt32LE(8), adet: n, yer: yer.slice(0, n), acik: acik.slice(0, n + 1), kesik };
  }

  // Bloğun sıkışık verisini this.ham'a okur; başlık bozuksa ya da sağlama tutmuyorsa null
  hamOku(konum, s) {
    const kalan = this.dosya.boy - konum;
    if (kalan < s.baslik) return null;
    const k = baslikOku(this.dosya.oku(konum, s.baslik, this.ham), 0, s);
    if (!k || k.son > kalan) return null;
    this.dosya.oku(konum + k.veri, k.son - k.veri, this.ham);
    k.boy = k.son - k.veri;
    return saglama(this.ham, 0, k.boy) === k.saglama ? k : null;
  }
  // Sıfır dolgunun sağlaması da sıfırdır; bu yüzden kod tablosu da geçerli olmalıdır.
  saglamMi(konum, s) { return Boolean(this.hamOku(konum, s)) && tabloKur(this.ham, 0); }

  // i. bloğu hedef[yer..] içine açar. Bozuk blok sıfırla dolar: içindeki sayfalar "bozuk sayfa" olarak sayılır.
  ac(i, hedef, yer, yeter) {
    const boy = this.dizin.acik[i + 1] - this.dizin.acik[i];
    const k = this.hamOku(this.dizin.yer[i], SURUMLER[this.dizin.surum]);
    if (k && k.acik === boy) {
      if (blokCoz(this.ham, 0, k.boy, hedef, yer, boy, yeter)) return;
      throw tanimsiz(); // sağlaması tutan ama açılmayan blok hasar değildir: şifreli ya da bilinmeyen yöntem
    }
    this.bozuk.add(i);
    hedef.fill(0, yer, yer + boy);
  }
  blok(i) {
    let b = this.onbellek.get(i);
    if (b) this.onbellek.delete(i);
    else {
      const boy = this.dizin.acik[i + 1] - this.dizin.acik[i];
      if (this.onbellek.size >= ONBELLEK) {
        const [ilk, eski] = this.onbellek.entries().next().value;
        this.onbellek.delete(ilk);
        if (eski.length === boy) b = eski;
      }
      b ??= Buffer.allocUnsafeSlow(boy);
      this.ac(i, b, 0, boy);
    }
    this.onbellek.set(i, b);
    return b;
  }
  blokBul(konum) {
    const { acik, adet } = this.dizin;
    let i = this.sonBlok;
    if (konum >= acik[i] && konum < acik[i + 1]) return i;
    if (++i < adet && konum >= acik[i] && konum < acik[i + 1]) return (this.sonBlok = i);
    let sol = 0;
    let sag = adet - 1;
    while (sol < sag) {
      const o = (sol + sag + 1) >> 1;
      if (acik[o] <= konum) sol = o;
      else sag = o - 1;
    }
    return (this.sonBlok = sol);
  }

  oku(konum, boy, hedef = Buffer.allocUnsafe(boy)) {
    if (!Number.isSafeInteger(konum) || konum < 0 || boy < 0 || konum + boy > this.boy) throw hata('Yedek dosyası yarım ya da bozuk. Dosyayı kaynağından yeniden kopyalayın; olmazsa yeni bir tam yedek alın.');
    for (let n = 0; n < boy; ) {
      const i = this.blokBul(konum + n);
      const bas = konum + n - this.dizin.acik[i];
      const acikBoy = this.dizin.acik[i + 1] - this.dizin.acik[i];
      const al = Math.min(acikBoy - bas, boy - n);
      // Bütünü istenen blok önbelleğe uğramadan yerine açılır (sırayla okuma)
      if (al === acikBoy && !this.onbellek.has(i)) this.ac(i, hedef, n, acikBoy);
      else this.blok(i).copy(hedef, n, bas, bas + al);
      n += al;
    }
    return hedef.subarray(0, boy);
  }

  // Uzam dizini için: her bloğun yalnız ilk sayfa başlığı açılır, kalanı sıfırdır. İlk sayfa yazılmamışsa
  // (kimliği öbür sayfalardan çıkarılacaksa) blok bütünüyle açılır.
  basliklariOku(konum, boy, hedef) {
    for (let n = 0; n < boy; ) {
      const i = this.blokBul(konum + n);
      const acikBoy = this.dizin.acik[i + 1] - this.dizin.acik[i];
      if (this.dizin.acik[i] !== konum + n || acikBoy !== PARCA || n + acikBoy > boy) {
        const al = Math.min(this.dizin.acik[i + 1] - konum - n, boy - n);
        this.oku(konum + n, al, hedef.subarray(n, n + al));
        n += al;
        continue;
      }
      this.ac(i, hedef, n, BASLIK_YETER);
      if (hedef[n] === 1 && hedef[n + 1] && hedef.readUInt32LE(n + 32) % 8 === 0 && hedef.readUInt16LE(n + 36)) hedef.fill(0, n + BASLIK_YETER, n + acikBoy);
      else this.ac(i, hedef, n, acikBoy);
      n += acikBoy;
    }
    return hedef.subarray(0, boy);
  }

  // Dosyanın tamamı kullanılamadıysa kullanıcıya gösterilecek uyarı
  uyari() {
    if (this.dizin.kesik) return 'Sıkıştırılmış yedeğin sonu eksik ya da tanınmayan biçimde; okunabilen bölüm kullanıldı. Kayıt sayılarını eski programla karşılaştırın.';
    if (this.bozuk.size) return `Sıkıştırılmış yedekte ${this.bozuk.size} bozuk bölüm var; oradaki kayıtlar okunamadı. Dosyayı kaynağından yeniden kopyalayın.`;
    return null;
  }
}

module.exports = { SikisikKaynak, ilkBlok, blokCoz, saglama };
