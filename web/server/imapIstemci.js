// Yalnız okuyan küçük IMAP istemcisi (RFC 3501), node:tls üzerinde.
// - Baştan şifreli bağlantı (TLS); şifresiz bağlantı ya da STARTTLS yoktur. Sertifika her zaman doğrulanır.
// - Kutu EXAMINE ile salt okunur açılır, ileti BODY.PEEK ile okunur: okundu işareti dahil hiçbir şey değişmez.
//   Gönderilebilecek komutlar IZINLI_KOMUTLAR ile sınırlıdır.
// - Yanıt satırı, sabit uzunluklu veri ({n}) ve yanıt sayısı sınırlıdır; sınırı aşan sunucuyla bağlantı kesilir.
// - Şifre ve sunucunun serbest metni hiçbir hataya ya da günlüğe yazılmaz.
const tls = require('node:tls');
const net = require('node:net');

const IZINLI_KOMUTLAR = /^(?:CAPABILITY|AUTHENTICATE PLAIN|LOGIN |EXAMINE |UID SEARCH |UID FETCH |LOGOUT$)/;
const EN_UZUN_SATIR = 1024 * 1024;
const EN_COK_YANIT = 20000;
const KUCUK_VERI = 64 * 1024;
const BOSTA_MS = 30 * 1000;
const TOPLAM_MS = 5 * 60 * 1000;
const EN_BUYUK_SAYI = 4294967295;

class ImapHatasi extends Error {
  constructor(kod, mesaj) {
    super(mesaj);
    this.kod = kod;
  }
}

const MESAJLAR = {
  adres: 'Sunucu adı bulunamadı. Sunucu adresini ve internet bağlantısını kontrol edin.',
  baglanti: 'Sunucuya bağlanılamadı. Sunucu adresini, portu ve internet bağlantısını kontrol edin.',
  sertifika: 'Sunucunun güvenlik sertifikası doğrulanamadı; bağlantı kurulmadı ve şifre gönderilmedi. Sunucu adresini kontrol edin.',
  tls: 'Sunucu bu portta şifreli (TLS) bağlantı kurmadı. Şifresiz bağlantı desteklenmez; portu kontrol edin.',
  zaman: 'E-posta sunucusu zamanında yanıt vermedi.',
  koptu: 'E-posta sunucusu bağlantıyı yarıda kesti.',
  giris: 'Kullanıcı adı ya da şifre kabul edilmedi. E-posta hizmetiniz ayrı bir uygulama şifresi istiyor olabilir.',
  yontem: 'Sunucu desteklenen bir giriş yöntemi sunmuyor.',
  klasor: 'E-posta klasörü açılamadı. Klasör adını kontrol edin.',
  yanit: 'E-posta sunucusundan beklenmeyen bir yanıt geldi; bağlantı kesildi.',
  sinir: 'E-posta sunucusu izin verilenden büyük veri gönderdi; bağlantı kesildi.'
};
const hata = (kod) => new ImapHatasi(kod, MESAJLAR[kod]);

function baglantiHatasi(err) {
  if (err instanceof ImapHatasi) return err;
  const kod = String(err?.code || '');
  if (/^(?:ENOTFOUND|EAI_AGAIN)$/.test(kod)) return hata('adres');
  if (/CERT|SELF_SIGNED|UNABLE_TO_|HOSTNAME_MISMATCH|INVALID_CA|INVALID_PURPOSE|PATH_LENGTH/.test(kod)) return hata('sertifika');
  if (/^(?:EPROTO|ERR_SSL|ERR_TLS)/.test(kod)) return hata('tls');
  if (kod === 'ETIMEDOUT') return hata('zaman');
  return hata('baglanti');
}

// Yalnız testte kullanılır: tek kullanımlık test sertifikasına güvenilir. Ayar, istek ya da ortam değişkeniyle ulaşılamaz.
let testCa = null;
function testSertifikasiAyarla(ca) {
  testCa = ca || null;
}

// Klasör adı: ASCII dışı harfler IMAP'in değiştirilmiş UTF-7 biçimiyle gider (RFC 3501 5.1.3)
function klasorKodla(ad) {
  return ad.replace(/&/g, '&-').replace(/[^\x20-\x7e]+/g, (parca) => {
    const b = Buffer.from(parca, 'utf16le').swap16();
    return '&' + b.toString('base64').replace(/=+$/, '').replace(/\//g, ',') + '-';
  });
}
const tirnakla = (s) => '"' + s.replace(/[\\"]/g, '\\$&') + '"';

// Yanıt parçaları (metin / sabit uzunluklu veri) iç içe listeye çevrilir.
// Atom içindeki köşeli ayraç bölümü (BODY[HEADER.FIELDS (FROM)]<0>) tek atomdur.
function cozumle(parcalar) {
  const kok = [];
  const yigin = [kok];
  const ekle = (x) => yigin.at(-1).push(x);
  for (const p of parcalar) {
    if (Buffer.isBuffer(p)) { ekle(p); continue; }
    let i = 0;
    while (i < p.length) {
      const h = p[i];
      if (h === ' ') i++;
      else if (h === '(') {
        if (yigin.length > 20) throw hata('yanit');
        const yeni = [];
        ekle(yeni);
        yigin.push(yeni);
        i++;
      } else if (h === ')') {
        if (yigin.length === 1) throw hata('yanit');
        yigin.pop();
        i++;
      } else if (h === '"') {
        let metin = '';
        for (i++; i < p.length && p[i] !== '"'; i++) {
          if (p[i] === '\\') i++;
          metin += p[i] ?? '';
        }
        if (p[i] !== '"') throw hata('yanit');
        i++;
        ekle(Buffer.from(metin, 'latin1'));
      } else {
        const bas = i;
        let ayrac = 0;
        for (; i < p.length; i++) {
          const c = p[i];
          if (c === '[') ayrac++;
          else if (c === ']') ayrac--;
          else if (ayrac <= 0 && (c === ' ' || c === '(' || c === ')' || c === '"')) break;
        }
        ekle(p.slice(bas, i));
      }
    }
  }
  if (yigin.length !== 1) throw hata('yanit');
  return kok;
}

class ImapIstemci {
  #sifre;

  constructor({ sunucu, port, kullanici, sifre, bostaMs = BOSTA_MS, toplamMs = TOPLAM_MS }) {
    this.sunucu = sunucu;
    this.port = port;
    this.kullanici = kullanici;
    this.#sifre = sifre;
    this.bostaMs = bostaMs;
    this.toplamMs = toplamMs;
    this.sayac = 0;
    this.tampon = Buffer.alloc(0);
  }

  async baglan() {
    const soket = tls.connect({
      host: this.sunucu, port: this.port, ...(net.isIP(this.sunucu) ? {} : { servername: this.sunucu }),
      rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(testCa ? { ca: testCa } : {})
    });
    this.soket = soket;
    this.sureSonu = setTimeout(() => soket.destroy(hata('zaman')), this.toplamMs);
    this.sureSonu.unref();
    soket.setTimeout(this.bostaMs, () => soket.destroy(hata('zaman')));
    try {
      await new Promise((resolve, reject) => {
        soket.once('secureConnect', resolve);
        soket.once('error', reject);
        soket.once('close', () => reject(hata('koptu')));
      });
      if (!soket.authorized) throw hata('sertifika');
      // Beklenmeyen anda gelen hata süreci düşürmesin; okuyan taraf hatayı ayrıca alır
      soket.on('error', () => {});
      this.okuyucu = soket[Symbol.asyncIterator]();
      const selam = await this.#yanit(0);
      if (!/^\* OK\b/i.test(selam[0])) throw hata('yanit');
    } catch (err) {
      this.kes();
      throw baglantiHatasi(err);
    }
    return this;
  }

  kes() {
    clearTimeout(this.sureSonu);
    this.soket?.destroy();
  }

  async #parca() {
    let sonraki;
    try {
      sonraki = await this.okuyucu.next();
    } catch (err) {
      throw err instanceof ImapHatasi ? err : hata('koptu');
    }
    if (sonraki.done) throw hata('koptu');
    return sonraki.value;
  }

  async #satir() {
    let aranan = 0;
    for (;;) {
      const son = this.tampon.indexOf('\r\n', aranan);
      if (son > EN_UZUN_SATIR || (son < 0 && this.tampon.length > EN_UZUN_SATIR)) throw hata('sinir');
      if (son >= 0) {
        const satir = this.tampon.toString('latin1', 0, son);
        this.tampon = this.tampon.subarray(son + 2);
        return satir;
      }
      aranan = Math.max(0, this.tampon.length - 1);
      this.tampon = Buffer.concat([this.tampon, await this.#parca()]);
    }
  }

  // Bildirilen uzunluk kadar yer baştan ayrılmaz; yalnız gerçekten gelen veri tutulur
  async #veri(uzunluk) {
    const parcalar = [this.tampon];
    let toplam = this.tampon.length;
    while (toplam < uzunluk) {
      const p = await this.#parca();
      parcalar.push(p);
      toplam += p.length;
    }
    const tum = Buffer.concat(parcalar);
    this.tampon = Buffer.from(tum.subarray(uzunluk));
    return tum.subarray(0, uzunluk);
  }

  // Tek yanıt: [metin, veri, metin, ...]. kalan: bu komutta izin verilen toplam sabit uzunluklu veri.
  async #yanit(kalan) {
    const parcalar = [];
    for (;;) {
      const satir = await this.#satir();
      parcalar.push(satir);
      // Durum yanıtının serbest metni {5} ile bitebilir; orada veri beklenmez
      if (parcalar.length === 1 && /^(?:\+|\S+ (?:OK|NO|BAD|BYE|PREAUTH)\b)/i.test(satir)) return parcalar;
      const m = /\{(\d+)\}$/.exec(satir);
      if (!m) return parcalar;
      const uzunluk = Number(m[1]);
      if (m[1].length > 10 || uzunluk > kalan || parcalar.length > 200) throw hata('sinir');
      kalan -= uzunluk;
      parcalar[parcalar.length - 1] = satir.slice(0, m.index);
      parcalar.push(await this.#veri(uzunluk));
    }
  }

  async #komut(metin, { enCokVeri = KUCUK_VERI, devam = null, red = 'yanit', her = () => {} } = {}) {
    if (!IZINLI_KOMUTLAR.test(metin) || /[\r\n\0]/.test(metin)) throw new Error('İzin verilmeyen IMAP komutu');
    const etiket = 'E' + String(++this.sayac).padStart(4, '0');
    this.soket.write(`${etiket} ${metin}\r\n`, 'latin1');
    let kalan = enCokVeri;
    for (let n = 0; n < EN_COK_YANIT; n++) {
      const yanit = await this.#yanit(kalan);
      for (const p of yanit) if (Buffer.isBuffer(p)) kalan -= p.length;
      const ilk = yanit[0];
      if (ilk.startsWith('+')) {
        if (devam === null) throw hata('yanit');
        this.soket.write(devam + '\r\n', 'latin1');
        devam = null;
      } else if (ilk.startsWith('* ')) {
        if (/^\* BYE\b/i.test(ilk) && metin !== 'LOGOUT') throw hata('koptu');
        her(yanit);
      } else if (ilk.startsWith(etiket + ' ')) {
        if (/^\S+ OK\b/i.test(ilk)) return;
        throw hata(red);
      } else throw hata('yanit');
    }
    throw hata('sinir');
  }

  async #calistir(metin, secenek) {
    try {
      return await this.#komut(metin, secenek);
    } catch (err) {
      // Yarım kalan yanıttan sonra bağlantının durumu bilinmez; yeniden kullanılmaz
      if (!(err instanceof ImapHatasi) || !['giris', 'klasor'].includes(err.kod)) this.kes();
      throw err;
    }
  }

  async giris() {
    let yetenek = '';
    await this.#calistir('CAPABILITY', { her: ([s]) => { if (/^\* CAPABILITY /i.test(s)) yetenek = s.toUpperCase() + ' '; } });
    if (yetenek.includes(' AUTH=PLAIN ')) {
      await this.#calistir('AUTHENTICATE PLAIN', {
        red: 'giris', devam: Buffer.from(`\0${this.kullanici}\0${this.#sifre}`).toString('base64')
      });
    } else {
      if (yetenek.includes(' LOGINDISABLED ') || !/^[\x20-\x7e]*$/.test(this.kullanici + this.#sifre)) throw hata('yontem');
      await this.#calistir(`LOGIN ${tirnakla(this.kullanici)} ${tirnakla(this.#sifre)}`, { red: 'giris' });
    }
    this.#sifre = null;
  }

  // Kutuyu salt okunur açar ve UIDVALIDITY değerini döner
  async kutuAc(klasor) {
    let gecerlik = null;
    await this.#calistir(`EXAMINE ${tirnakla(klasorKodla(klasor))}`, {
      red: 'klasor',
      her: ([s]) => { const m = /^\* OK \[UIDVALIDITY (\d{1,10})\]/i.exec(s); if (m) gecerlik = Number(m[1]); }
    });
    if (!(gecerlik > 0 && gecerlik <= EN_BUYUK_SAYI)) throw hata('yanit');
    return gecerlik;
  }

  // Sunucuya alınma günü verilen günden sonra olan iletilerin UID listesi (küçükten büyüğe)
  async ara(tarih) {
    const AYLAR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const uidler = new Set();
    await this.#calistir(`UID SEARCH SINCE ${tarih.getUTCDate()}-${AYLAR[tarih.getUTCMonth()]}-${tarih.getUTCFullYear()}`, {
      her: ([s]) => {
        if (!/^\* SEARCH\b/i.test(s)) return;
        for (const x of s.slice(8).split(' ')) {
          const n = Number(x);
          if (/^\d{1,10}$/.test(x) && n > 0 && n <= EN_BUYUK_SAYI) uidler.add(n);
        }
      }
    });
    return [...uidler].sort((a, b) => a - b);
  }

  async #getir(uidler, istek, enCokVeri) {
    const sonuc = new Map();
    await this.#calistir(`UID FETCH ${uidler.join(',')} (UID ${istek})`, {
      enCokVeri,
      her: (yanit) => {
        if (!/^\* \d+ FETCH \(/i.test(yanit[0])) return;
        const alanlar = cozumle(yanit)[3];
        if (!Array.isArray(alanlar)) throw hata('yanit');
        const kayit = {};
        for (let i = 0; i + 1 < alanlar.length; i += 2) {
          const ad = String(alanlar[i]).toUpperCase();
          const deger = alanlar[i + 1];
          if (ad === 'UID') kayit.uid = Number(deger);
          else if (ad === 'RFC822.SIZE') kayit.boyut = Number(deger);
          else if (ad.startsWith('BODY[')) kayit.veri = Buffer.isBuffer(deger) ? deger : null;
        }
        // İstenmeyen ya da kendiliğinden gelen (yalnız işaret bildiren) yanıtlar yok sayılır
        if (uidler.includes(kayit.uid)) sonuc.set(kayit.uid, { ...sonuc.get(kayit.uid), ...kayit });
      }
    });
    return sonuc;
  }

  // Gönderen satırı ve boyut. Başlık sunucuda da sınırlanır; aşırı uzun başlık bağlantıyı düşürmez.
  basliklar(uidler, sinir) {
    return this.#getir(uidler, `RFC822.SIZE BODY.PEEK[HEADER.FIELDS (FROM)]<0.${sinir}>`, uidler.length * (sinir + 1024));
  }

  // İletinin tamamı; sınırdan bir bayt fazlası istenir, böylece aşan ileti anlaşılır
  async ileti(uid, sinir) {
    return (await this.#getir([uid], `BODY.PEEK[]<0.${sinir + 1}>`, sinir + 1)).get(uid)?.veri ?? null;
  }

  async cik() {
    if (this.soket && !this.soket.destroyed) {
      this.soket.setTimeout(5000);
      await this.#komut('LOGOUT').catch(() => {});
    }
    this.kes();
  }
}

module.exports = { ImapIstemci, ImapHatasi, MESAJLAR, testSertifikasiAyarla, klasorKodla };
