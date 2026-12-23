// Büyük yedeği dosyadan parça parça okur. Dosyanın tamamı hiçbir anda belleğe alınmaz: her satır ve her
// belge geçici bir SQLite dosyasına ("hazırlık") yazılır, geri yükleme satırları oradan sırayla alır.
// Üç biçim de böyle okunur: düz JSON, .json.gz ve şifreli .eczam. Tek sınır, bir satırın ya da belgenin boyudur.
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { DatabaseSync } = require('node:sqlite');
const { setImmediate: sonrakiTur } = require('node:timers/promises');

const MB = 1024 * 1024;
// bosAlan testlerde değiştirilir.
const sinirlar = {
  eleman: 64 * MB,
  payAlan: 256 * MB,
  bosAlan(dizin) {
    const st = fs.statfsSync(dizin);
    return st.bavail * st.bsize;
  }
};
const YER_YOK = 'Diskte yeterli boş yer yok. Yer açıp yeniden deneyin.';
const BOZUK = 'Yedek dosyası bozuk ya da yarım kalmış.';
const TUR_YANLIS = 'Bu dosya bir Eczam yedeği değil. .json, .json.gz ya da .eczam uzantılı Eczam yedeğini seçin.';
const ASAMA = 'hazirlik.sqlite';
// Doğrulamada birkaç kez gezilen, yalnızca kayıt bilgisi tutan küçük tablolar dizi olarak verilir.
const DIZI_TABLOLAR = new Set(['subeler', 'kullanicilar', 'belgeler', 'fatura_ozgun_belgeleri']);

function kullaniciHatasi(metin, kod = 'YEDEK_GECERSIZ') {
  const { YedekHatasi } = require('./yedek');
  return Object.assign(new YedekHatasi(metin), { code: kod });
}
const yerHatasiMi = (err) => err?.code === 'ENOSPC' || err?.code === 'YEDEK_YER_YOK' || /database or disk is full/i.test(String(err?.message));

function alanDenetle(dizin, gereken) {
  let bos;
  try {
    bos = sinirlar.bosAlan(dizin);
  } catch {
    return; // Boş alanı bildirmeyen diskte yazma hatası yine yakalanır
  }
  if (bos < gereken + sinirlar.payAlan) throw kullaniciHatasi(YER_YOK, 'YEDEK_YER_YOK');
}

// Çok dosyalı bir işin adımlarını (üreteç) sonuna kadar yürütür. parcali: arada olay döngüsüne sıra verilir, kasalar
// yanıt alır; sonuç o zaman söz (promise) olarak döner. Adım true verirse süreye bakılmadan sıra verilir.
function adimlariYurut(adimlar, parcali = false) {
  if (parcali) return parcaParca(adimlar);
  for (;;) {
    const { done, value } = adimlar.next();
    if (done) return value;
  }
}
async function parcaParca(adimlar) {
  let bas = performance.now();
  for (;;) {
    const { done, value } = adimlar.next();
    if (done) return value;
    if (value !== true && performance.now() - bas <= 10) continue;
    await sonrakiTur();
    bas = performance.now();
  }
}

const BOSLUK = new Set([0x20, 0x09, 0x0a, 0x0d]);
const T = { tirnak: 0x22, ters: 0x5c, virgul: 0x2c, iki: 0x3a, ac: 0x7b, kapa: 0x7d, lac: 0x5b, lkapa: 0x5d };
const altNesneMi = (yol) => yol.length === 1 && (yol[0] === 'tablolar' || yol[0] === 'fatura_ozgun_dosyalari');
const listeYoluMu = (yol) => (yol.length === 2 && (yol[0] === 'tablolar' || (yol[0] === 'fatura_ozgun_dosyalari' && yol[1] === 'dosyalar'))) ||
  (yol.length === 1 && yol[0] === 'belge_dosyalari');

// Yalnızca yedek biçimini bilen JSON ayırıcı: tablo satırlarını ve belgeleri tek tek, kalan alanları bütün verir.
class YedekAyirici {
  constructor({ liste, eleman, deger }) {
    this.islev = { liste, eleman, deger };
    this.yigin = [];
    this.durum = 'kok';
    this.yakalanan = null;
  }

  yaz(tampon) {
    let i = 0;
    while (i < tampon.length) {
      if (this.yakalanan) {
        i = this.yakala(tampon, i);
        continue;
      }
      const c = tampon[i];
      if (BOSLUK.has(c)) {
        i++;
        continue;
      }
      const ust = this.yigin.at(-1);
      switch (this.durum) {
        case 'kok':
          if (c !== T.ac) throw kullaniciHatasi(TUR_YANLIS);
          this.ac([], 'nesne');
          i++;
          break;
        case 'anahtar':
          if (c === T.kapa && ust.ilk) this.kapat();
          else if (c === T.tirnak) {
            this.basla('anahtar', 'metin');
            continue;
          } else throw kullaniciHatasi(BOZUK);
          i++;
          break;
        case 'iki':
          if (c !== T.iki) throw kullaniciHatasi(BOZUK);
          this.durum = 'deger';
          i++;
          break;
        case 'deger': {
          const yol = [...ust.yol, ust.anahtar];
          if (c === T.ac && altNesneMi(yol)) {
            this.ac(yol, 'nesne');
            i++;
          } else if (c === T.lac && listeYoluMu(yol)) {
            this.ac(yol, 'liste');
            this.islev.liste(yol);
            i++;
          } else this.basla('deger', this.turu(c));
          break;
        }
        case 'eleman':
          if (c === T.lkapa && ust.ilk) {
            this.kapat();
            i++;
          } else this.basla('eleman', this.turu(c));
          break;
        case 'sonra':
          if (c === T.virgul) {
            ust.ilk = false;
            this.durum = ust.tur === 'nesne' ? 'anahtar' : 'eleman';
          } else if (c === (ust.tur === 'nesne' ? T.kapa : T.lkapa)) this.kapat();
          else throw kullaniciHatasi(BOZUK);
          i++;
          break;
        default: // bitti: kapanıştan sonra yalnızca boşluk olabilir
          throw kullaniciHatasi(BOZUK);
      }
    }
  }

  bitir() {
    if (this.durum === 'kok') throw kullaniciHatasi(TUR_YANLIS);
    if (this.durum !== 'bitti' || this.yakalanan) throw kullaniciHatasi(BOZUK);
  }

  ac(yol, tur) {
    this.yigin.push({ yol, tur, ilk: true, anahtar: null, gorulen: new Set() });
    this.durum = tur === 'nesne' ? 'anahtar' : 'eleman';
  }

  kapat() {
    this.yigin.pop();
    this.durum = this.yigin.length ? 'sonra' : 'bitti';
  }

  turu(c) {
    if (c === T.tirnak) return 'metin';
    return c === T.ac || c === T.lac ? 'kap' : 'ilkel';
  }

  basla(amac, tur) {
    this.yakalanan = { amac, tur, derinlik: 0, dizede: false, kacis: false, parcalar: [], boy: 0 };
  }

  yakala(tampon, bas) {
    const y = this.yakalanan;
    let i = bas;
    let son = -1;
    let ters = -1; // bu parçadaki sıradaki ters bölü
    while (i < tampon.length && son < 0) {
      if (y.dizede) {
        if (y.kacis) {
          y.kacis = false;
          i++;
          continue;
        }
        if (ters < i) {
          ters = tampon.indexOf(T.ters, i);
          if (ters < 0) ters = tampon.length;
        }
        const tirnak = tampon.indexOf(T.tirnak, i);
        if (ters < tampon.length && (tirnak < 0 || ters < tirnak)) {
          y.kacis = true;
          i = ters + 1;
        } else if (tirnak < 0) i = tampon.length;
        else {
          y.dizede = false;
          i = tirnak + 1;
          if (y.tur === 'metin') son = i;
        }
        continue;
      }
      const c = tampon[i];
      if (y.tur === 'ilkel') {
        if (c === T.virgul || c === T.kapa || c === T.lkapa || BOSLUK.has(c)) son = i;
        else i++;
        continue;
      }
      if (c === T.tirnak) y.dizede = true;
      else if (c === T.ac || c === T.lac) y.derinlik++;
      else if ((c === T.kapa || c === T.lkapa) && --y.derinlik === 0) son = i + 1;
      i++;
    }
    const dilim = tampon.subarray(bas, son < 0 ? tampon.length : son);
    y.boy += dilim.length;
    if (y.boy > sinirlar.eleman) {
      throw kullaniciHatasi(`Yedekteki tek bir kayıt ya da belge ${sinirlar.eleman / MB} MB sınırını aşıyor; bu yedek ekrandan geri yüklenemez.`);
    }
    y.parcalar.push(dilim);
    if (son < 0) return tampon.length;
    this.yakalanan = null;
    this.teslim(y.amac, (y.parcalar.length === 1 ? dilim : Buffer.concat(y.parcalar)).toString('utf8'));
    return son;
  }

  teslim(amac, metin) {
    let deger;
    try {
      deger = JSON.parse(metin);
    } catch {
      throw kullaniciHatasi(BOZUK);
    }
    const ust = this.yigin.at(-1);
    if (amac === 'anahtar') {
      if (ust.gorulen.has(deger)) throw kullaniciHatasi(BOZUK);
      ust.gorulen.add(deger);
      ust.anahtar = deger;
      this.durum = 'iki';
      return;
    }
    if (amac === 'eleman') this.islev.eleman(ust.yol, deger, metin);
    else this.islev.deger([...ust.yol, ust.anahtar], deger);
    this.durum = 'sonra';
  }
}

// Hazırlık dosyasındaki bir listenin dizi gibi gezilen hali; satırlar istendikçe okunur.
class AsamaListesi {
  constructor(baglanti, { ilk, adet, kolonlar }) {
    this.baglanti = baglanti;
    this.ilk = ilk;
    this.length = adet;
    this.kolonlar = kolonlar;
  }

  *[Symbol.iterator]() {
    const satirlar = this.baglanti.prepare('SELECT veri FROM satirlar WHERE id >= ? AND id < ? ORDER BY id').iterate(this.ilk, this.ilk + this.length);
    for (const { veri } of satirlar) yield JSON.parse(veri);
  }

  oku(sira) {
    return JSON.parse(this.baglanti.prepare('SELECT veri FROM satirlar WHERE id = ?').get(this.ilk + sira).veri);
  }
}
// Doğrulanan belgenin içeriğini sonra yeniden verir. Ayrı işlevdir: aynı kapsamdaki tamponu tutsaydı bütün belgeler bellekte birikirdi.
const icerikOkuyucu = (liste, sira) => () => Buffer.from((Array.isArray(liste) ? liste[sira] : liste.oku(sira)).veri, 'base64');
const listeMi = (v) => Array.isArray(v) || v instanceof AsamaListesi;

function dosyaAc(yol) {
  let fd;
  try {
    fd = fs.openSync(yol, 'r');
    if (!fs.fstatSync(fd).isFile()) throw new Error('dosya değil');
    return fd;
  } catch {
    if (fd !== undefined) fs.closeSync(fd);
    throw kullaniciHatasi('Yedek dosyası açılamadı. Dosya taşınmış ya da başka bir program tarafından kullanılıyor olabilir.');
  }
}

function cozucuSec(fd, sifre) {
  const bas = Buffer.alloc(64);
  const okunan = fs.readSync(fd, bas, 0, bas.length, 0);
  return require('./bulutYedek').yedekCozuculeri(bas.subarray(0, okunan), sifre);
}

async function akisiAyir(akis, { cozuculer, sifreli }, ayirici, parcadan) {
  // Okuma ortada kesilince akış (Node 22) asıl neden yerine şifre çözücünün hatasını verebilir: ilk neden saklanır.
  let neden;
  const denetle = (islem) => {
    try {
      islem();
    } catch (err) {
      neden = err;
      throw err;
    }
  };
  try {
    await pipeline(akis, ...cozuculer, async (kaynak) => {
      for await (const parca of kaynak) {
        denetle(() => ayirici.yaz(parca));
        denetle(() => parcadan(parca.length));
      }
      denetle(() => ayirici.bitir());
    });
  } catch (akisHatasi) {
    const err = neden || akisHatasi;
    if (yerHatasiMi(err)) throw err;
    // Şifreli dosyada içerik ancak sonda doğrulanır; çözülemeyen veri de yanlış şifre ya da bozuk dosyadır.
    const nedenBelli = err.code === 'YEDEK_GECERSIZ' && err.message !== BOZUK && err.message !== TUR_YANLIS;
    if (sifreli && !nedenBelli) throw kullaniciHatasi('Şifre yanlış ya da dosya bozuk.');
    throw err.code === 'YEDEK_GECERSIZ' ? err : kullaniciHatasi(BOZUK);
  }
}

async function akisiKapat(fd, akis) {
  if (!akis) fs.closeSync(fd);
  else if (!akis.closed) await new Promise((resolve) => akis.once('close', resolve).destroy());
}

// Dosyayı hazırlık veritabanına aktarır; yalnızca özet (sıra aralıkları, sütun adları, küçük alanlar) döner.
async function asamayaYaz({ yol, sifre, dizin }) {
  const { yedekSurumuDenetle } = require('./yedek');
  const fd = dosyaAc(yol);
  let baglanti;
  let akis;
  try {
    alanDenetle(dizin, fs.fstatSync(fd).size);
    const cozum = cozucuSec(fd, sifre);
    baglanti = new DatabaseSync(path.join(dizin, ASAMA));
    // Yarım kalırsa dosya silinir; geri alma günlüğü ve disk eşitlemesi gerekmez.
    baglanti.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; CREATE TABLE satirlar (id INTEGER PRIMARY KEY, veri TEXT NOT NULL); BEGIN');
    const ekle = baglanti.prepare('INSERT INTO satirlar (id, veri) VALUES (?, ?)');
    const ozet = { ust: {}, tablolar: [], belgeler: null, ozgun: null, ozgunDisarida: [], bayt: 0 };
    let sira = 0;
    let acik;
    const ayirici = new YedekAyirici({
      liste(p) {
        acik = { ilk: sira, adet: 0, kolonlar: new Set() };
        if (p[0] === 'tablolar') ozet.tablolar.push([p[1], acik]);
        else if (p[0] === 'belge_dosyalari') ozet.belgeler = acik;
        else ozet.ozgun = acik;
      },
      eleman(p, deger, metin) {
        if (p[0] === 'tablolar') {
          if (!deger || typeof deger !== 'object' || Array.isArray(deger)) throw kullaniciHatasi(`"${p[1]}" tablosunda bozuk satır var.`);
          for (const k of Object.keys(deger)) acik.kolonlar.add(k);
        }
        ekle.run(sira++, metin);
        acik.adet++;
      },
      deger(p, deger) {
        if (p[0] === 'tablolar') {
          throw kullaniciHatasi(p.length === 2 ? `"${p[1]}" tablosu bozuk (liste değil).` : TUR_YANLIS);
        }
        if (p.length > 1) {
          if (p[1] === 'disarida' && Array.isArray(deger)) ozet.ozgunDisarida = deger; // yalnızca kaç dosyanın eksik olduğunu söylemek için
          return;
        }
        ozet.ust[p[0]] = deger;
        if (p[0] !== 'yedek_surumu' && p[0] !== 'sema_surumu') return;
        try {
          yedekSurumuDenetle(ozet.ust);
        } catch (err) {
          throw kullaniciHatasi(err.message);
        }
      }
    });
    let sonrakiDenetim = 32 * MB;
    // Dosyayı bundan sonra akış kapatır (hata olsa da).
    akis = fs.createReadStream(null, { fd, start: cozum.atla, highWaterMark: MB });
    await akisiAyir(akis, cozum, ayirici, (boy) => {
      ozet.bayt += boy;
      if (ozet.bayt >= sonrakiDenetim) {
        sonrakiDenetim += 32 * MB;
        alanDenetle(dizin, 0);
      }
    });
    baglanti.exec('COMMIT');
    if (!ozet.tablolar.length) throw kullaniciHatasi(TUR_YANLIS);
    for (const [, t] of ozet.tablolar) t.kolonlar = [...t.kolonlar];
    return ozet;
  } finally {
    baglanti?.close();
    await akisiKapat(fd, akis);
  }
}

// Yedeğin tablolarını ve satır sayılarını dosyayı baştan sona okuyarak çıkarır; hiçbir yere yazmaz.
async function tabloSayilari({ yol, sifre }) {
  const fd = dosyaAc(yol);
  let akis;
  try {
    const cozum = cozucuSec(fd, sifre);
    const sayilar = {};
    const ayirici = new YedekAyirici({
      liste(p) { if (p[0] === 'tablolar') sayilar[p[1]] = 0; },
      eleman(p) { if (p[0] === 'tablolar') sayilar[p[1]]++; },
      deger() {}
    });
    akis = fs.createReadStream(null, { fd, start: cozum.atla, highWaterMark: MB });
    await akisiAyir(akis, cozum, ayirici, () => {});
    return sayilar;
  } finally {
    await akisiKapat(fd, akis);
  }
}

function asamaAc(dizin, ozet) {
  const baglanti = new DatabaseSync(path.join(dizin, ASAMA), { readOnly: true });
  const liste = (b) => new AsamaListesi(baglanti, b);
  const tablolar = Object.create(null);
  for (const [ad, b] of ozet.tablolar) tablolar[ad] = DIZI_TABLOLAR.has(ad) ? [...liste(b)] : liste(b);
  return {
    veri: {
      ...ozet.ust,
      tablolar,
      ...(ozet.belgeler ? { belge_dosyalari: liste(ozet.belgeler) } : {}),
      ...(ozet.ozgun ? { fatura_ozgun_dosyalari: { dosyalar: liste(ozet.ozgun), disarida: ozet.ozgunDisarida } } : {})
    },
    kapat: () => baglanti.close()
  };
}

// Ağır okuma işçisinde çalışır: dosyayı okur, bütün denetimleri yapar ve yedeği geçici bir veritabanına
// gerçekten yükler. Asıl veritabanına ve belge klasörlerine dokunmaz.
// tam: programın kendi yedeği sınanıyor; aynı şema sürümündeyse eksik tablo ve satır sayısı farkı da hatadır.
async function hazirla({ yol, sifre, dizin, tam = false }) {
  const Y = require('./yedek');
  let asama;
  try {
    const ozet = await asamayaYaz({ yol, sifre, dizin });
    asama = asamaAc(dizin, ozet);
    const { veri } = asama;
    alanDenetle(dizin, ozet.bayt);
    let tablolar;
    try {
      tablolar = require('./totpYedek').yedekTotpAc(veri.tablolar, veri.totp_kasasi);
      Y.yedekDogrula(tablolar);
      require('./belgeDosyalari').yuklemeyeHazirla(tablolar, veri.belge_dosyalari, { disarida: veri.belge_disarida });
      require('./faturaBelge').yuklemeyeHazirla(tablolar, veri.fatura_ozgun_dosyalari);
    } catch (err) {
      throw kullaniciHatasi(err.message);
    }
    const satir_sayisi = Y.geciciyeYukle(dizin, tablolar, veri.ayarlar, { tam: tam && Y.guncelSemaMi(ozet.ust) });
    return { ozet, satir_sayisi };
  } catch (err) {
    if (yerHatasiMi(err)) throw kullaniciHatasi(YER_YOK, 'YEDEK_YER_YOK');
    if (err instanceof Y.YedekHatasi) throw err.code ? err : kullaniciHatasi(err.message);
    throw kullaniciHatasi('Yedek geçici veritabanına yüklenemedi; içindeki kayıtlar bu sürümle uyuşmuyor.');
  } finally {
    asama?.kapat();
  }
}

// Sunucu dışa aktarım ya da büyük yedek denetimi sırasında kapanırsa geçici dosya diskte kalabilir; içinde eczane
// verisi olduğu için eski geçici klasörler açılışta ve saatte bir silinir. Süre, o an süren işin dosyasını korur.
async function geciciKalintilariSil() {
  const { readdir, rm, stat } = fs.promises;
  const kok = require('node:os').tmpdir();
  for (const ad of await readdir(kok).catch(() => [])) {
    const tur = /^eczam-yedek-(export|buyuk|test)-/.exec(ad)?.[1];
    if (!tur) continue;
    try {
      const yol = path.join(kok, ad);
      const { mtimeMs } = await stat(yol);
      if (Date.now() - mtimeMs > (tur === 'export' ? 1 : 3) * 60 * 60 * 1000) await rm(yol, { recursive: true, force: true });
    } catch {
      // Silinemeyen klasör sonraki turda yeniden denenir
    }
  }
}

module.exports = { adimlariYurut, icerikOkuyucu, YER_YOK, BOZUK, TUR_YANLIS, yerHatasiMi, geciciKalintilariSil, sinirlar, YedekAyirici, AsamaListesi, listeMi, alanDenetle, asamaAc, hazirla, tabloSayilari };
