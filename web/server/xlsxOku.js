// Bagimliliksiz minimal .xlsx okuyucu (zip + sharedStrings + sheet XML).
// npm'deki 'xlsx' paketi bilinen guvenlik aciklari tasidigi icin kullanilmaz.
// Yalnizca metin/sayi hucrelerini okur; bicim, formul ve grafikler yok sayilir.
const zlib = require('zlib');
const { sayiyaCevir } = require('./veriTurleri');

const MAKS_DOSYA = 40 * 1024 * 1024; // acilmis tek dosya ust siniri (zip bombasina karsi)

function zipDosyalari(tampon) {
  // Central directory sonu (EOCD) imzasi 0x06054b50
  let eocd = -1;
  for (let i = tampon.length - 22; i >= Math.max(0, tampon.length - 65557); i--) {
    if (tampon.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Geçerli bir .xlsx (zip) dosyası değil');
  const adet = tampon.readUInt16LE(eocd + 10);
  let konum = tampon.readUInt32LE(eocd + 16);
  const dosyalar = new Map();
  for (let i = 0; i < adet; i++) {
    if (tampon.readUInt32LE(konum) !== 0x02014b50) throw new Error('Zip dizini bozuk');
    const yontem = tampon.readUInt16LE(konum + 10);
    const sikisik = tampon.readUInt32LE(konum + 20);
    const boyut = tampon.readUInt32LE(konum + 24);
    const adUzunluk = tampon.readUInt16LE(konum + 28);
    const ekUzunluk = tampon.readUInt16LE(konum + 30);
    const yorumUzunluk = tampon.readUInt16LE(konum + 32);
    const yerel = tampon.readUInt32LE(konum + 42);
    const ad = tampon.toString('utf8', konum + 46, konum + 46 + adUzunluk);
    dosyalar.set(ad, { yontem, sikisik, boyut, yerel });
    konum += 46 + adUzunluk + ekUzunluk + yorumUzunluk;
  }
  return dosyalar;
}

function dosyaOkuIkili(tampon, dosyalar, ad) {
  const d = dosyalar.get(ad);
  if (!d) return null;
  if (d.boyut > MAKS_DOSYA) throw new Error(`${ad} çok büyük`);
  const adUzunluk = tampon.readUInt16LE(d.yerel + 26);
  const ekUzunluk = tampon.readUInt16LE(d.yerel + 28);
  const bas = d.yerel + 30 + adUzunluk + ekUzunluk;
  const ham = tampon.subarray(bas, bas + d.sikisik);
  if (d.yontem === 0) return ham;
  if (d.yontem === 8) return zlib.inflateRawSync(ham, { maxOutputLength: MAKS_DOSYA });
  throw new Error('Desteklenmeyen sıkıştırma yöntemi');
}

function dosyaOku(tampon, dosyalar, ad) {
  const b = dosyaOkuIkili(tampon, dosyalar, ad);
  return b == null ? null : b.toString('utf8');
}

const XML_VARLIKLARI = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
function xmlCoz(s) {
  return s
    .replace(/&(amp|lt|gt|quot|apos);/g, (m) => XML_VARLIKLARI[m])
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

// Etiketleri indexOf ile tarar: kapanmayan etiket hemen hata verir (regex gibi karesel yavaslamaz).
// Doner: [{ nitelik, ic }] ; kendiliginden kapanan etikette ic bos metindir.
function etiketler(s, ad, hataMetni = 'Bozuk Excel dosyası') {
  const liste = [];
  const ac = '<' + ad;
  const kapa = '</' + ad + '>';
  let b = 0;
  for (;;) {
    b = s.indexOf(ac, b);
    if (b < 0) break;
    const sonraki = s[b + ac.length];
    if (sonraki !== '>' && sonraki !== ' ' && sonraki !== '/') { b += ac.length; continue; }
    const a = s.indexOf('>', b);
    if (a < 0) throw new Error(hataMetni);
    const nitelik = s.slice(b + ac.length, a);
    if (s[a - 1] === '/') { liste.push({ nitelik, ic: '' }); b = a + 1; continue; }
    const k = s.indexOf(kapa, a);
    if (k < 0) throw new Error(hataMetni);
    liste.push({ nitelik, ic: s.slice(a + 1, k) });
    b = k + kapa.length;
  }
  return liste;
}
const EN_FAZLA_SUTUN = 16384; // Excel'in kendi siniri
const EN_FAZLA_SAYFA = 200;

function paylasilanMetinler(xml) {
  if (!xml) return [];
  if (xml.lastIndexOf('<si>') > xml.lastIndexOf('</si>')) throw new Error('Bozuk Excel dosyası');
  const liste = [];
  for (const m of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    liste.push(xmlCoz(etiketler(m[1], 't').map((t) => t.ic).join('')));
  }
  return liste;
}

const sutunNo = (ref) => {
  let n = 0;
  for (const c of ref.replace(/\d+/g, '')) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
};

// tipli: sayı hücresi (t yok ya da t="n") sayı olarak döner; yoksa her hücre metindir
function sayfaSatirlari(xml, metinler, tipli) {
  const satirlar = [];
  if (xml.lastIndexOf('<row') > xml.lastIndexOf('</row>')) throw new Error('Bozuk Excel dosyası');
  for (const sm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const satir = [];
    for (const hucre of etiketler(sm[1], 'c')) {
      const nitelik = hucre.nitelik;
      const ref = (nitelik.match(/\br="([A-Z]{1,3}\d+)"/) || [])[1];
      if (!ref) continue;
      const sutun = sutunNo(ref);
      // Cok buyuk sutun numarasi bellegi doldurur; Excel sinirinin ustu yok sayilir
      if (sutun >= EN_FAZLA_SUTUN) continue;
      const tip = (nitelik.match(/\bt="([^"]+)"/) || [])[1];
      const vEtiket = etiketler(hucre.ic, 'v')[0];
      const v = vEtiket ? vEtiket.ic : undefined;
      let deger = '';
      if (tip === 's' && v !== undefined) deger = metinler[Number(v)] ?? '';
      else if (tip === 'inlineStr') deger = xmlCoz((etiketler(hucre.ic, 't')[0] || { ic: '' }).ic);
      else if (v !== undefined) deger = tipli && (!tip || tip === 'n') ? sayiyaCevir(v) : xmlCoz(v);
      satir[sutun] = deger;
    }
    if (satir.some((h) => h !== undefined && h !== '')) satirlar.push(Array.from(satir, (h) => (h === undefined ? '' : typeof h === 'number' ? h : String(h).trim())));
  }
  return satirlar;
}

// Doner: [{ ad, satirlar: [[...], ...] }]
function xlsxOku(tampon, { tipli = false } = {}) {
  const dosyalar = zipDosyalari(tampon);
  const wb = dosyaOku(tampon, dosyalar, 'xl/workbook.xml');
  if (!wb) throw new Error('Çalışma kitabı bulunamadı');
  const rels = dosyaOku(tampon, dosyalar, 'xl/_rels/workbook.xml.rels') || '';
  const hedefler = {};
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = (m[1].match(/\bId="([^"]+)"/) || [])[1];
    const hedef = (m[1].match(/\bTarget="([^"]+)"/) || [])[1];
    if (id && hedef) hedefler[id] = hedef.replace(/^\/?(xl\/)?/, 'xl/');
  }
  const metinler = paylasilanMetinler(dosyaOku(tampon, dosyalar, 'xl/sharedStrings.xml'));
  const sayfalar = [];
  const okunan = new Set();
  for (const m of wb.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const ad = xmlCoz((m[1].match(/\bname="([^"]*)"/) || [])[1] || '');
    const rid = (m[1].match(/\br:id="([^"]+)"/) || [])[1];
    const yol = hedefler[rid];
    // Ayni sayfa dosyasi yuzlerce kez gosterilip yeniden actirilamasin
    if (!yol || okunan.has(yol) || sayfalar.length >= EN_FAZLA_SAYFA) continue;
    okunan.add(yol);
    const xml = dosyaOku(tampon, dosyalar, yol);
    if (xml) sayfalar.push({ ad, satirlar: sayfaSatirlari(xml, metinler, tipli) });
  }
  return sayfalar;
}

module.exports = { xlsxOku, zipDosyalari, dosyaOku, dosyaOkuIkili, etiketler };
