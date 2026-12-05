// Kamu servisleri (SGK Medula, TITCK ITS) icin kucuk SOAP yardimcilari.
// Yanitlar duz, tekrarlanan elemanlardan olusur; tam bir XML ayristiricisi gerekmez.

const kacis = (v) =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const coz = (v) =>
  String(v).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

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
function ayarla(secenek = {}) {
  if (secenek.fetch) fetchFn = secenek.fetch;
}

class KamuHatasi extends Error {
  constructor(mesaj, kod) {
    super(mesaj);
    this.kod = kod || null;
  }
}

// Basic Authentication + SOAP; HTTP 500 donse de govdedeki Fault okunur
async function soapGonder(url, xml, { kullanici, sifre, soapAction = '', sure = 30000 } = {}) {
  const basliklar = { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${soapAction}"` };
  if (kullanici) basliklar.Authorization = 'Basic ' + Buffer.from(`${kullanici}:${sifre}`).toString('base64');
  let yanit;
  try {
    yanit = await fetchFn(url, { method: 'POST', headers: basliklar, body: xml, signal: AbortSignal.timeout(sure) });
  } catch (err) {
    throw new KamuHatasi('Servise ulaşılamadı: ' + (err.name === 'TimeoutError' ? 'zaman aşımı' : err.message));
  }
  const metin = await yanit.text();
  const hata = hataBul(metin);
  if (hata) throw new KamuHatasi(hata.mesaj, hata.kod);
  if (yanit.status === 401 || yanit.status === 403) throw new KamuHatasi('Kullanıcı adı veya şifre kabul edilmedi', String(yanit.status));
  if (!yanit.ok) throw new KamuHatasi('Servis HTTP ' + yanit.status + ' döndürdü', String(yanit.status));
  return metin;
}

module.exports = { kacis, bloklar, deger, hataBul, guvenlikBasligi, zarf, soapGonder, ayarla, KamuHatasi };
