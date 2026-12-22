// E-posta iletisinden fatura eklerini ayırır (RFC 2045/2047/2231). Ağır okuma işçisinde yürür (agirIs 'epostaEkleri').
// İleti gövdesi, HTML ve bağlantılar okunmaz, izlenmez, çalıştırılmaz. Yalnız e-Fatura XML'i, PDF, JPEG ve PNG ile
// bunları içeren ZIP alınır; tür dosya adından değil içerikten bulunur.
const { zipDosyalari, dosyaOkuIkili } = require('./xlsxOku');
const { turBul } = require('./faturaBelge');

const EN_COK_DERINLIK = 8;
const EN_COK_PARCA = 200;
const EN_COK_EK = 30;
const EN_COK_BASLIK = 64 * 1024;
const ZIP_TOPLAM = 40 * 1024 * 1024;
// Bundan küçük resim imza ya da logo sayılır; okunabilir fatura fotoğrafı bu boyuta sığmaz
const EN_KUCUK_RESIM = 20 * 1024;

function harfleriCoz(baytlar, karakterKumesi) {
  try {
    return new TextDecoder(karakterKumesi || 'utf-8').decode(baytlar);
  } catch {
    return new TextDecoder('utf-8').decode(baytlar);
  }
}

// Başlıktaki ham 8 bit harfler: UTF-8 değilse Türkçe Windows kodlaması
function hamMetin(baytlar) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(baytlar);
  } catch {
    return new TextDecoder('windows-1254').decode(baytlar);
  }
}

const onaltilik = (c) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);

function quotedPrintable(veri, { altCizgi = false } = {}) {
  const cikti = Buffer.alloc(veri.length);
  let n = 0;
  for (let i = 0; i < veri.length; i++) {
    const c = veri[i];
    if (c === 61) {
      const a = onaltilik(veri[i + 1]);
      const b = onaltilik(veri[i + 2]);
      if (a >= 0 && b >= 0) {
        cikti[n++] = a * 16 + b;
        i += 2;
        continue;
      }
      // Yumuşak satır sonu: "=" ve ardından (varsa boşluk) satır sonu
      let j = i + 1;
      while (veri[j] === 32 || veri[j] === 9) j++;
      if (veri[j] === 13) j++;
      if (veri[j] === 10) {
        i = j;
        continue;
      }
    }
    cikti[n++] = altCizgi && c === 95 ? 32 : c;
  }
  return cikti.subarray(0, n);
}

// RFC 2047: =?iso-8859-9?B?...?=. Yan yana sözcükler bayt düzeyinde birleştirilir (harf ikiye bölünmüş olabilir).
function kodluSozcukleriCoz(metin) {
  let sonuc = '';
  let son = 0;
  let acik = null;
  const kapat = () => {
    if (acik) sonuc += harfleriCoz(Buffer.concat(acik.baytlar), acik.kume);
    acik = null;
  };
  for (const m of metin.matchAll(/=\?([^?\s]{1,40})\?([bq])\?([^?\s]*)\?=/gi)) {
    const ara = metin.slice(son, m.index);
    const kume = m[1].split('*')[0].toLowerCase();
    if (!acik || ara.trim() || acik.kume !== kume) {
      const bitisik = acik && !ara.trim();
      kapat();
      if (!bitisik) sonuc += ara;
      acik = { kume, baytlar: [] };
    }
    acik.baytlar.push(m[2].toLowerCase() === 'b' ? Buffer.from(m[3], 'base64') : quotedPrintable(Buffer.from(m[3], 'latin1'), { altCizgi: true }));
    son = m.index + m[0].length;
  }
  kapat();
  return sonuc + metin.slice(son);
}

// "attachment; filename*0*=utf-8''Fatura%20; filename*1*=..." -> { deger, ozellik(ad) }
function parametreliBaslik(metin = '') {
  const ilk = metin.indexOf(';');
  const deger = (ilk < 0 ? metin : metin.slice(0, ilk)).trim().toLowerCase();
  const ham = new Map();
  if (ilk >= 0) {
    for (const m of metin.slice(ilk).matchAll(/;\s*([^\s=;"]+)\s*=\s*("(?:\\.|[^"\\])*"|[^;]*)/g)) {
      const d = m[2].trim();
      const ad = m[1].toLowerCase();
      if (!ham.has(ad)) ham.set(ad, d.startsWith('"') && d.endsWith('"') && d.length > 1 ? d.slice(1, -1).replace(/\\(.)/g, '$1') : d);
    }
  }
  const yuzdeli = (s) => {
    const baytlar = [];
    for (let i = 0; i < s.length; i++) {
      const a = onaltilik(s.charCodeAt(i + 1));
      const b = onaltilik(s.charCodeAt(i + 2));
      if (s[i] === '%' && a >= 0 && b >= 0) {
        baytlar.push(a * 16 + b);
        i += 2;
      } else baytlar.push(...Buffer.from(s[i], 'utf8'));
    }
    return Buffer.from(baytlar);
  };
  return {
    deger,
    ozellik(ad) {
      const parcalar = [];
      if (ham.has(ad + '*')) parcalar.push([ham.get(ad + '*'), true]);
      else {
        for (let i = 0; i < 100; i++) {
          if (ham.has(`${ad}*${i}*`)) parcalar.push([ham.get(`${ad}*${i}*`), true]);
          else if (ham.has(`${ad}*${i}`)) parcalar.push([ham.get(`${ad}*${i}`), false]);
          else break;
        }
      }
      if (!parcalar.length) return ham.has(ad) ? kodluSozcukleriCoz(ham.get(ad)) : null;
      let kume = 'utf-8';
      const m = parcalar[0][1] && /^([^']*)'[^']*'([\s\S]*)$/.exec(parcalar[0][0]);
      if (m) {
        kume = m[1] || kume;
        parcalar[0][0] = m[2];
      }
      return harfleriCoz(Buffer.concat(parcalar.map(([s, kodlu]) => (kodlu ? yuzdeli(s) : Buffer.from(s, 'utf8')))), kume);
    }
  };
}

function basliklariAyir(veri) {
  if (veri[0] === 10) return { basliklar: new Map(), govde: veri.subarray(1) };
  if (veri[0] === 13 && veri[1] === 10) return { basliklar: new Map(), govde: veri.subarray(2) };
  const bas = veri.subarray(0, EN_COK_BASLIK);
  const a = bas.indexOf('\r\n\r\n');
  const b = bas.indexOf('\n\n');
  const crlf = a >= 0 && (b < 0 || a < b);
  const son = crlf ? a : b;
  if (son < 0) return { basliklar: new Map(), govde: Buffer.alloc(0) };
  const basliklar = new Map();
  for (const satir of hamMetin(bas.subarray(0, son)).replace(/\r?\n(?=[ \t])/g, '').split(/\r?\n/)) {
    const i = satir.indexOf(':');
    const ad = satir.slice(0, i).trim().toLowerCase();
    if (i > 0 && !basliklar.has(ad)) basliklar.set(ad, satir.slice(i + 1).trim());
  }
  return { basliklar, govde: veri.subarray(son + (crlf ? 4 : 2)) };
}

function bolumlereAyir(govde, sinir) {
  const isaret = Buffer.from('--' + sinir, 'utf8');
  const bolumler = [];
  let bas = -1;
  for (let k = govde.indexOf(isaret); k >= 0; k = govde.indexOf(isaret, k + isaret.length)) {
    if (k > 0 && govde[k - 1] !== 10) continue;
    let s = k + isaret.length;
    const kapanis = govde[s] === 45 && govde[s + 1] === 45;
    if (!kapanis) {
      while (govde[s] === 32 || govde[s] === 9) s++;
      if (govde[s] === 13) s++;
      // Başka bir sınırın ön eki olabilir
      if (s < govde.length && govde[s] !== 10) continue;
    }
    if (bas >= 0) bolumler.push(govde.subarray(bas, Math.max(bas, k - (govde[k - 2] === 13 ? 2 : 1))));
    if (kapanis) return bolumler;
    bas = s + 1;
    if (bolumler.length > EN_COK_PARCA) return bolumler;
  }
  if (bas >= 0 && bas < govde.length) bolumler.push(govde.subarray(bas));
  return bolumler;
}

function icerikCoz(govde, kodlama) {
  const k = String(kodlama || '').trim().toLowerCase();
  if (k === 'base64') return Buffer.from(govde.toString('latin1'), 'base64');
  if (k === 'quoted-printable') return quotedPrintable(govde);
  return govde;
}

// Döner: { ekler: [{ ad, tur, veri }], atlanan, sorunlar: [{ tur, neden }] }
function ekleriCikar(girdi) {
  const ileti = Buffer.isBuffer(girdi) ? girdi : Buffer.from(girdi.buffer, girdi.byteOffset, girdi.byteLength);
  const sonuc = { ekler: [], atlanan: 0, sorunlar: [] };
  let parcaSayisi = 0;
  let zipToplami = 0;
  const sorun = (tur, neden) => {
    if (!sonuc.sorunlar.some((s) => s.neden === neden)) sonuc.sorunlar.push({ tur, neden });
  };
  const ekle = (ad, tur, veri) => {
    if (sonuc.ekler.length >= EN_COK_EK) return sorun(tur, `İletide ${EN_COK_EK} belgeden fazlası var; kalanlar alınmadı.`);
    // Kopya: işçiden dönerken iletinin tamamı değil yalnız ek taşınır
    sonuc.ekler.push({ ad, tur, veri: Buffer.from(Uint8Array.from(veri).buffer) });
  };

  function zipAc(veri) {
    let dosyalar;
    try {
      dosyalar = zipDosyalari(veri);
    } catch {
      return sorun('zip', 'ZIP dosyası okunamadı.');
    }
    let bulunan = 0;
    for (const [yol, bilgi] of dosyalar) {
      const ad = yol.split(/[\\/]/).pop();
      if (!/\.(?:xml|pdf)$/i.test(ad) || ad.startsWith('._')) continue;
      bulunan++;
      if (sonuc.ekler.length >= EN_COK_EK) return sorun('zip', `İletide ${EN_COK_EK} belgeden fazlası var; kalanlar alınmadı.`);
      if (zipToplami + bilgi.boyut > ZIP_TOPLAM) return sorun('zip', 'ZIP içindeki belgeler toplamda çok büyük.');
      let icerik;
      try {
        icerik = dosyaOkuIkili(veri, dosyalar, yol);
      } catch {
        sorun('zip', 'ZIP içindeki bir belge açılamadı (parolalı, bozuk ya da çok büyük).');
        continue;
      }
      // Dizindeki boyut yanlış yazılmış olabilir; açılan gerçek boyut da sayılır
      zipToplami += icerik.length;
      if (zipToplami > ZIP_TOPLAM) return sorun('zip', 'ZIP içindeki belgeler toplamda çok büyük.');
      const tur = turBul(icerik);
      if (tur === 'xml' || tur === 'pdf') ekle(ad, tur, icerik);
      else sorun('zip', 'ZIP içindeki bir belge açılamadı (parolalı, bozuk ya da çok büyük).');
    }
    if (!bulunan) sonuc.atlanan++;
  }

  function gez(veri, derinlik, iliskili) {
    if (derinlik > EN_COK_DERINLIK || ++parcaSayisi > EN_COK_PARCA) return sorun('ileti', 'İleti çok karmaşık; bazı ekler okunmadı.');
    const { basliklar, govde } = basliklariAyir(veri);
    const tip = parametreliBaslik(basliklar.get('content-type') || 'text/plain');
    const kodlama = basliklar.get('content-transfer-encoding');
    if (tip.deger.startsWith('multipart/')) {
      const sinir = tip.ozellik('boundary');
      if (!sinir || sinir.length > 200) return;
      for (const b of bolumlereAyir(govde, sinir)) gez(b, derinlik + 1, tip.deger === 'multipart/related');
      return;
    }
    if (tip.deger === 'message/rfc822') return gez(icerikCoz(govde, kodlama), derinlik + 1, false);
    const yerlesim = parametreliBaslik(basliklar.get('content-disposition'));
    const ad = (yerlesim.ozellik('filename') || tip.ozellik('name') || '').normalize('NFC').split(/[\\/]/).pop().trim();
    // Adı olmayan metin bölümü iletinin gövdesidir
    if (!ad && yerlesim.deger !== 'attachment' && !tip.deger.startsWith('application/')) return;
    if (/html/.test(tip.deger) || /\.x?html?$/i.test(ad)) return void sonuc.atlanan++;
    const icerik = icerikCoz(govde, kodlama);
    const tur = turBul(icerik);
    if (tur === 'pdf') ekle(ad || 'fatura.pdf', tur, icerik);
    else if (tur === 'xml' && (/\.xml$/i.test(ad) || /xml/.test(tip.deger))) ekle(ad || 'fatura.xml', tur, icerik);
    else if (tur === 'zip' && (/\.zip$/i.test(ad) || /zip/.test(tip.deger))) zipAc(icerik);
    // Metnin içine gömülü resim (imza, logo) ya da çok küçük resim fatura değildir
    else if ((tur === 'jpg' || tur === 'png') && !iliskili && icerik.length >= EN_KUCUK_RESIM) ekle(ad || `fatura.${tur}`, tur, icerik);
    else sonuc.atlanan++;
  }

  gez(ileti, 0, false);
  return sonuc;
}

// "From" başlığından tek gönderen adresi. Birden çok başlık/adres ya da bozuk biçimde null döner: izinli sayılmaz.
function gonderenBul(veri) {
  const satirlar = hamMetin(veri).replace(/\r?\n(?=[ \t])/g, '').split(/\r?\n/).filter((s) => /^from\s*:/i.test(s));
  if (satirlar.length !== 1) return null;
  const ham = satirlar[0].slice(satirlar[0].indexOf(':') + 1);
  // Tırnaklı ad ve açıklamalar atılır: "guvenilir@depo.example" <baska@kotu.example> gerçek adresi gizleyemez
  let temiz = '';
  let tirnak = false;
  let aciklama = 0;
  for (let i = 0; i < ham.length; i++) {
    const h = ham[i];
    if (h === '\\' && (tirnak || aciklama)) i++;
    else if (h === '"' && !aciklama) tirnak = !tirnak;
    else if (tirnak) continue;
    else if (h === '(') aciklama++;
    else if (h === ')' && aciklama) aciklama--;
    else if (!aciklama) temiz += h;
  }
  if (tirnak || aciklama || temiz.includes(',')) return null;
  const m = /^[^<>]*<([^<>]*)>\s*$/.exec(temiz);
  const adres = (m ? m[1] : temiz).trim().toLowerCase();
  return adresGecerliMi(adres) ? adres : null;
}

const ALAN = '(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z0-9-]{2,63}';
const ADRES_DESENI = new RegExp(`^[a-z0-9.!#$%&'*+/=?^_\`{|}~-]{1,64}@${ALAN}$`);
const ALAN_DESENI = new RegExp(`^${ALAN}$`);
const adresGecerliMi = (s) => typeof s === 'string' && s.length <= 254 && ADRES_DESENI.test(s);
const alanGecerliMi = (s) => typeof s === 'string' && s.length <= 253 && ALAN_DESENI.test(s);

module.exports = { ekleriCikar, gonderenBul, adresGecerliMi, alanGecerliMi, kodluSozcukleriCoz, parametreliBaslik, EN_COK_EK };
