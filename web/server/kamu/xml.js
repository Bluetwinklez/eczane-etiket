// Kamu servisleri (SGK Medula, TITCK ITS) icin kucuk SOAP yardimcilari.
// Yanitlar duz, tekrarlanan elemanlardan olusur; tam bir XML ayristiricisi gerekmez.

// XML 1.0'da yasak karakterler (yapistirilan metindeki gorunmez denetim karakterleri, eslesmemis vekil yarisi)
// atilir: biri bile kalsa servis tum zarfi "gecersiz XML" diye reddeder
// eslint-disable-next-line no-control-regex -- denetim karakterlerini bulmak bu ifadenin isi
const YASAK = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const kacis = (v) =>
  String(v ?? '').replace(YASAK, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

// Sayisal harf (&#350; ya da &#x15E;): servisler Turkce harfleri boyle gonderebilir. Gecersiz kod oldugu gibi kalir.
const harf = (tam, onalti, onluk) => {
  const n = onalti ? parseInt(onalti, 16) : Number(onluk);
  const gecerli = n === 9 || n === 10 || n === 13 || (n >= 32 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff));
  return gecerli ? String.fromCodePoint(n) : tam;
};
const coz = (v) =>
  String(v).replace(/&#(?:[xX]([0-9a-fA-F]{1,6})|(\d{1,7}));/g, harf).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

// <tag>, <ns:tag> ya da <tag xmlns="..."> bloklarinin ic metinleri
function bloklar(xml, etiket) {
  const re = new RegExp(`<(?:[\\w.-]+:)?${etiket}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${etiket}>`, 'g');
  return [...String(xml).matchAll(re)].map((m) => m[1]);
}

function deger(xml, etiket) {
  const b = bloklar(xml, etiket)[0];
  if (b === undefined) return null;
  return coz(b.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim());
}

// SOAP Fault: faultstring ve (ITS) FC/FM ya da HATAKOD/HATAMESAJ
function hataBul(xml) {
  if (!/<(?:[\w.-]+:)?Fault[\s>]/.test(xml)) return null;
  const kod = deger(xml, 'FC') || deger(xml, 'HATAKOD') || deger(xml, 'faultcode');
  const mesaj = deger(xml, 'FM') || deger(xml, 'HATAMESAJ') || deger(xml, 'faultstring') || 'Servis hata döndürdü';
  return { kod, mesaj };
}

// WS-Security UsernameToken (duz metin parola; baglanti zaten TLS)
function guvenlikBasligi(kullanici, sifre) {
  return `<wsse:Security soapenv:mustUnderstand="1" xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">
      <wsse:UsernameToken><wsse:Username>${kacis(kullanici)}</wsse:Username>
        <wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordText">${kacis(sifre)}</wsse:Password>
      </wsse:UsernameToken></wsse:Security>`;
}

function zarf(govde, { baslik = '', ad = {} } = {}) {
  const ekler = Object.entries(ad).map(([k, v]) => ` xmlns:${k}="${v}"`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"${ekler}>
  <soapenv:Header>${baslik}</soapenv:Header>
  <soapenv:Body>${govde}</soapenv:Body>
</soapenv:Envelope>`;
}

let fetchFn = (...a) => fetch(...a);
let bekleFn = (ms) => new Promise((r) => setTimeout(r, ms));
function ayarla(secenek = {}) {
  if (secenek.fetch) fetchFn = secenek.fetch;
  if (secenek.bekle) bekleFn = secenek.bekle;
}

// tur: 'baglanti' (servise ulasilamadi, gecici), 'yetki' (kullanici/sifre), 'ayar' (eksik ayar), 'servis' (servisin verdigi hata)
class KamuHatasi extends Error {
  constructor(mesaj, kod, tur) {
    super(mesaj);
    this.kod = kod || null;
    this.tur = tur || 'servis';
  }
}

// Yanit en fazla 20 MB okunur (bozuk ya da kotu niyetli bir sunucu bellegi doldurmasin)
const EN_BUYUK_YANIT = 20 * 1024 * 1024;
async function govdeOku(yanit) {
  const buyuk = () => new KamuHatasi('Servis yanıtı çok büyük; okunmadı');
  const boy = Number(yanit.headers && typeof yanit.headers.get === 'function' ? yanit.headers.get('content-length') : 0);
  if (boy > EN_BUYUK_YANIT) throw buyuk();
  const okuyucu = yanit.body && typeof yanit.body.getReader === 'function' ? yanit.body.getReader() : null;
  if (!okuyucu) {
    const metin = await yanit.text();
    if (metin.length > EN_BUYUK_YANIT) throw buyuk();
    return metin;
  }
  const parcalar = [];
  let toplam = 0;
  for (;;) {
    const { done, value } = await okuyucu.read();
    if (done) break;
    toplam += value.byteLength;
    if (toplam > EN_BUYUK_YANIT) {
      await okuyucu.cancel().catch(() => {});
      throw buyuk();
    }
    parcalar.push(value);
  }
  return Buffer.concat(parcalar).toString('utf8');
}

// ag: işletim sisteminin ya da TLS'in verdiği hata kodu (ENOTFOUND, CERT_HAS_EXPIRED...); nedeni ayırmak için saklanır
const agKodu = (err) => {
  for (let e = err, i = 0; e && i < 4; e = e.cause || e.errors?.[0], i++) if (typeof e.code === 'string' && /^[A-Z][A-Z0-9_]{2,60}$/.test(e.code)) return e.code;
  return err?.name === 'TimeoutError' ? 'ETIMEDOUT' : null;
};
const ulasilamadi = (err) => Object.assign(
  new KamuHatasi('Servise ulaşılamadı: ' + (err.name === 'TimeoutError' ? 'zaman aşımı' : err.message), null, 'baglanti'), { ag: agKodu(err) });

// bilgi: çağıranın verdiği nesneye HTTP durumu ve sunucu saatiyle fark (dakika; artı: bu bilgisayar ileri) yazılır
async function birKezGonder(url, xml, { kullanici, sifre, soapAction, sure, bilgi = {} }) {
  const basliklar = { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${soapAction}"` };
  if (kullanici) basliklar.Authorization = 'Basic ' + Buffer.from(`${kullanici}:${sifre}`).toString('base64');
  let yanit;
  try {
    // Yonlendirme izlenmez: kullanici adi/sifre iceren istek baska bir adrese tasinmasin
    yanit = await fetchFn(url, { method: 'POST', headers: basliklar, body: xml, redirect: 'manual', signal: AbortSignal.timeout(sure) });
  } catch (err) {
    throw ulasilamadi(err);
  }
  bilgi.http = yanit.status;
  const sunucuSaati = Date.parse(yanit.headers && typeof yanit.headers.get === 'function' ? yanit.headers.get('date') || '' : '');
  if (Number.isFinite(sunucuSaati)) bilgi.saat_farki = Math.round((Date.now() - sunucuSaati) / 60000);
  const httpHatasi = (mesaj, tur) => Object.assign(new KamuHatasi(mesaj, String(yanit.status), tur), { http: yanit.status });
  if (yanit.status >= 300 && yanit.status < 400) {
    throw httpHatasi('Servis başka bir adrese yönlendirdi; istek gönderilmedi. Servis adresini kontrol edin');
  }
  let metin;
  try {
    metin = await govdeOku(yanit);
  } catch (err) {
    if (err instanceof KamuHatasi) throw err;
    throw ulasilamadi(err);
  }
  const hata = hataBul(metin);
  if (hata) throw Object.assign(new KamuHatasi(hata.mesaj, hata.kod), { http: yanit.status, servis_mesaji: hata.mesaj });
  if (yanit.status === 401 || yanit.status === 403) throw httpHatasi('Kullanıcı adı veya şifre kabul edilmedi', 'yetki');
  if ([429, 502, 503, 504].includes(yanit.status)) throw httpHatasi('Servis şu an yanıt vermiyor (HTTP ' + yanit.status + '); daha sonra tekrar denenecek', 'baglanti');
  if (!yanit.ok) throw httpHatasi('Servis HTTP ' + yanit.status + ' döndürdü');
  return metin;
}

// Basic Authentication + SOAP; HTTP 500 donse de govdedeki Fault okunur.
// tekrar: yalnizca baglanti hatasinda (ulasilamadi, zaman asimi, 502/503/504) kac kez daha denenecegi.
// Yalnizca sorgularda kullanilir; bildirimler kuyruktan tekrar denenir.
async function soapGonder(url, xml, { kullanici, sifre, soapAction = '', sure = 30000, tekrar = 0, bilgi } = {}) {
  for (let deneme = 0; ; deneme++) {
    try {
      return await birKezGonder(url, xml, { kullanici, sifre, soapAction, sure, bilgi });
    } catch (err) {
      if (!(err instanceof KamuHatasi) || err.tur !== 'baglanti' || deneme >= tekrar) throw err;
      await bekleFn(2000 * (deneme + 1));
    }
  }
}

const bekle = (ms) => bekleFn(ms);

module.exports = { bekle, kacis, bloklar, deger, hataBul, guvenlikBasligi, zarf, soapGonder, ayarla, KamuHatasi };
