// Yedeği dosyaya parça parça yazar. Yedeğin tamamı hiçbir anda tek metin ya da tampon olmaz (V8'de bir metin en çok
// 512 MB olabilir; büyük eczanede yedek bu yüzden hiç alınamazdı). Aynı parçalar birden çok dosyaya gider:
// yerel yedek ve ayarlıysa bulut klasöründeki kopyası.
// Biçimler değişmez: düz JSON, .json.gz ve .eczam (imza, tuz, iv, doğrulama etiketi, şifreli gzip). Gzip art arda
// bölümlerden oluşur; gzip bunu tanımlar ve eski sürümlerin okuyucusu da tek dosya gibi açar.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const PARCA = 2 * 1024 * 1024;
const ESKI_GECICI_MS = 60 * 60 * 1000;

class Hedef {
  // gzip: şifresiz sıkıştırılmış dosya. Şifreli dosya her zaman sıkıştırılır.
  constructor({ gecici, sifre = '', gzip = false }) {
    this.gecici = gecici;
    this.gzip = gzip || Boolean(sifre);
    this.boyut = 0;
    this.fd = fs.openSync(gecici, 'wx', 0o600);
    try {
      if (!sifre) return;
      const { IMZA, anahtar } = require('./bulutYedek');
      const tuz = crypto.randomBytes(16);
      const iv = crypto.randomBytes(12);
      this.sifreleyici = crypto.createCipheriv('aes-256-gcm', anahtar(sifre, tuz), iv);
      this.etiketYeri = IMZA.length + tuz.length + iv.length;
      // Etiket ancak sonda bellidir; yeri sıfırla tutulur. Yarım kalan dosya bu yüzden hiçbir zaman açılmaz.
      this.diske(Buffer.concat([IMZA, tuz, iv, Buffer.alloc(16)]));
    } catch (err) {
      this.birak();
      throw err;
    }
  }

  diske(veri) {
    for (let i = 0; i < veri.length;) i += fs.writeSync(this.fd, veri, i, veri.length - i);
    this.boyut += veri.length;
  }

  yaz(veri) {
    this.diske(this.sifreleyici ? this.sifreleyici.update(veri) : veri);
  }

  bitir() {
    if (this.sifreleyici) {
      this.diske(this.sifreleyici.final());
      const etiket = this.sifreleyici.getAuthTag();
      if (fs.writeSync(this.fd, etiket, 0, etiket.length, this.etiketYeri) !== etiket.length) throw new Error('Yedek dosyası tamamlanamadı');
    }
    fs.fsyncSync(this.fd);
    const fd = this.fd;
    this.fd = null;
    fs.closeSync(fd);
  }

  // Yarım kalan geçici dosyayı siler
  birak() {
    try {
      if (this.fd != null) fs.closeSync(this.fd);
    } catch { /* yine de silinir */ }
    this.fd = null;
    geciciyiSil(this.gecici);
  }
}

// Silinemeyen geçici dosya (eşitleme programı kilitlemiş, klasör yok) yedeği düşürmez; asıl hatanın yerine de geçmez.
function geciciyiSil(yol) {
  try {
    fs.rmSync(yol, { force: true });
  } catch { /* sonraki yedekte eskiGecicileriSil kaldırır */ }
}

// yerel: bu dosyadaki hata yedeği düşürür. bulut: hatası yalnızca bulut kopyasını düşürür, sonuçta bildirilir.
class YedekYazici {
  constructor({ yerel, bulut = null }) {
    this.birikim = '';
    this.yerel = new Hedef(yerel);
    this.bulut = null;
    this.bulutHatasi = null;
    if (bulut) {
      this.bulutta(() => {
        fs.mkdirSync(path.dirname(bulut.gecici), { recursive: true });
        this.bulut = new Hedef(bulut);
      });
    }
  }

  bulutta(is) {
    try {
      is();
    } catch (err) {
      this.bulutHatasi = err;
      this.bulut?.birak();
      this.bulut = null;
    }
  }

  yaz(metin) {
    this.birikim += metin;
    if (this.birikim.length >= PARCA) this.bosalt();
  }

  bosalt() {
    if (!this.birikim) return;
    const duz = Buffer.from(this.birikim);
    this.birikim = '';
    const sikisik = this.yerel.gzip || this.bulut?.gzip ? zlib.gzipSync(duz) : null;
    this.yerel.yaz(this.yerel.gzip ? sikisik : duz);
    if (this.bulut) this.bulutta(() => this.bulut.yaz(this.bulut.gzip ? sikisik : duz));
  }

  bitir() {
    this.bosalt();
    this.yerel.bitir();
    if (this.bulut) this.bulutta(() => this.bulut.bitir());
    return { boyut: this.yerel.boyut, bulut: this.bulut, bulutHatasi: this.bulutHatasi };
  }

  birak() {
    this.birikim = '';
    this.yerel.birak();
    this.bulut?.birak();
  }
}

// Yedek sürerken program kapanırsa geçici dosya kalır. Adı yedek adına uymadığı için yedek sayılmaz; yer kaplamasın
// diye sonraki yedekte silinir. Süren yedeğin dosyası sürekli yazıldığından süre onu korur.
function eskiGecicileriSil(dizin, desen) {
  let adlar;
  try {
    adlar = fs.readdirSync(dizin);
  } catch {
    return;
  }
  for (const ad of adlar) {
    if (!desen.test(ad)) continue;
    const yol = path.join(dizin, ad);
    try {
      if (Date.now() - fs.statSync(yol).mtimeMs > ESKI_GECICI_MS) fs.rmSync(yol, { force: true });
    } catch { /* kullanılıyorsa sonraki sefere */ }
  }
}

// ---- Eksik yedeğin adı ve eskilerin silinmesi ----
// Yedeğin tam olup olmadığı dosya adından bilinir: dosya açılmaz (şifreli de olabilir), veritabanı kaybolsa da bilgi durur
// ve eczacı klasöre bakınca görür. "-eksik": okunabilen dosyalar yer olmadığı ya da yazılamadığı için dışarıda bırakıldı.
// "-kayip": okunabilen her şey yedekte, yalnız silinmiş/bozuk dosyalar yok. İşaretsiz: tam. Önceki sürümlerin dosyaları
// işaretsizdir; onlar belgesi eksik yedeği hiç almadığından tam sayılır.
const ISARETLER = ['', '-eksik', '-kayip'];
const ISARET_DESENI = /-(eksik|kayip)(?=\.[a-z.]+$)/;
function isaretliAd(ad, neden) {
  if (!neden) return ad;
  const nokta = ad.indexOf('.');
  return ad.slice(0, nokta) + (neden === 'dosya' ? '-kayip' : '-eksik') + ad.slice(nokta);
}

const KAYIP_SAKLAMA_MS = 90 * 24 * 60 * 60 * 1000;
function adTarihi(ad) {
  const t = /(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})(\d{2})/.exec(ad);
  return t ? Date.parse(`${t[1]}T${t[2]}:${t[3]}:${t[4]}Z`) : NaN;
}
// adlar: yeniden eskiye. Son `sakla` yedek dışındakileri verir; en çok bir eski yedek ayrıca korunur:
// 1) Kalanların hepsi "-eksik" ise son tam yedek, süresiz (yer açılıp belgeleri içeren yeni bir yedek alınana kadar);
//    hiç tam yedek yoksa en yeni "-kayip".
// 2) Değilse ve kalanlarda tam yedek yoksa son tam yedek, 90 günlük olana kadar: kayıp belgeler yalnız onda olabilir,
//    ama kalıcı olarak kaybolmuş bir belge eski dosyayı sonsuza dek tutmasın.
function silinecekYedekler(adlar, sakla, simdi = Date.now()) {
  const isaret = (ad) => ISARET_DESENI.exec(ad)?.[1];
  const [kalan, eski] = [adlar.slice(0, sakla), adlar.slice(sakla)];
  let koru;
  if (kalan.every((ad) => isaret(ad) === 'eksik')) koru = eski.find((ad) => !isaret(ad)) || eski.find((ad) => isaret(ad) === 'kayip');
  else if (kalan.every(isaret)) koru = eski.find((ad) => !isaret(ad) && simdi - adTarihi(ad) < KAYIP_SAKLAMA_MS);
  return eski.filter((ad) => ad !== koru);
}

module.exports = { ISARETLER, isaretliAd, silinecekYedekler, YedekYazici, geciciyiSil, eskiGecicileriSil, PARCA };
