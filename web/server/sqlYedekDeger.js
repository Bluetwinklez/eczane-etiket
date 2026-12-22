// SQL Server hücre değerleri: ham baytları, SQL Server'dan okunmuş gibi metne çevirir.
// Kayıt düzeni (hangi baytlar) sqlYedekOkuyucu.js'te, buradaki işlevler yalnız tür çözer.
const { hata } = require('./sqlYedekKap');

const T = {
  image: 34, text: 35, uniqueidentifier: 36, date: 40, time: 41, datetime2: 42, datetimeoffset: 43, tinyint: 48, smallint: 52, int: 56,
  smalldatetime: 58, real: 59, money: 60, datetime: 61, float: 62, sql_variant: 98, ntext: 99, bit: 104, decimal: 106, numeric: 108,
  smallmoney: 122, bigint: 127, varbinary: 165, varchar: 167, binary: 173, char: 175, timestamp: 189, nvarchar: 231, nchar: 239, clr: 240, xml: 241
};
const TUR_ADI = new Map(Object.entries(T).map(([k, v]) => [v, k]));
const IKILI = new Set([T.image, T.varbinary, T.binary, T.timestamp, T.clr]);
const LOB_TUR = new Set([T.image, T.text, T.ntext]);
const UNICODE = new Set([T.ntext, T.nvarchar, T.nchar]);
const METIN = new Set([T.text, T.varchar, T.char]);

const iki = (n) => String(n).padStart(2, '0');

// ---- Metin kod sayfaları ----
// Sıralama kimliğinin düşük baytı dil, üst baytı eski "SQL_" sıralamasının numarasıdır.
const CP850 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0';
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
function sqlSiralamaSayfasi(no) {
  if (no >= 30 && no <= 34) return 437;
  if ((no >= 40 && no <= 44) || no === 49 || (no >= 55 && no <= 61)) return 850;
  if ((no >= 50 && no <= 54) || (no >= 71 && no <= 75) || (no >= 183 && no <= 186)) return 1252;
  if (no >= 80 && no <= 98) return 1250;
  if (no >= 104 && no <= 108) return 1251;
  if (no >= 112 && no <= 124) return 1253;
  if (no >= 128 && no <= 130) return 1254;
  if (no >= 136 && no <= 138) return 1255;
  if (no >= 144 && no <= 146) return 1256;
  if (no >= 152 && no <= 160) return 1257;
  return null;
}
const DIL_SAYFASI = new Map([[0x08, 1252], [0x1a, 1254]]);
const cozuculer = new Map();
const cozucu = (ad, kesin) => {
  const k = ad + kesin;
  if (!cozuculer.has(k)) cozuculer.set(k, new TextDecoder(ad, { fatal: kesin, ignoreBOM: true }));
  return cozuculer.get(k);
};
function kodSayfasi(siralama) {
  const eski = siralama >>> 24;
  if (eski) {
    const s = sqlSiralamaSayfasi(eski);
    return { sayfa: s || 1254, bilinen: s !== null, utf8: false };
  }
  const s = DIL_SAYFASI.get(siralama & 0xff);
  return { sayfa: s || 1254, bilinen: s !== undefined, utf8: Boolean(siralama & 0x40000) };
}
function metinOku(b, kod) {
  let ascii = true;
  for (let i = 0; i < b.length; i++) if (b[i] > 127) { ascii = false; break; }
  if (ascii) return b.toString('latin1');
  if (kod.utf8) {
    try {
      return cozucu('utf-8', true).decode(b);
    } catch { /* bayrak yanlış yorumlandıysa kod sayfasına düşülür */ }
  }
  if (kod.sayfa === 850 || kod.sayfa === 437) {
    const tablo = kod.sayfa === 850 ? CP850 : CP437;
    let s = '';
    for (const x of b) s += x < 128 ? String.fromCharCode(x) : tablo[x - 128];
    return s;
  }
  return cozucu(`windows-${kod.sayfa}`, false).decode(b);
}

// ---- Sayılar ----
function olcekle(n, olcek) {
  const eksi = n < 0n;
  let s = String(eksi ? -n : n);
  if (olcek) {
    s = s.padStart(olcek + 1, '0');
    s = `${s.slice(0, -olcek)}.${s.slice(-olcek)}`;
  }
  return eksi ? `-${s}` : s;
}
function kucukUc(b, bas, son) {
  let n = 0n;
  for (let i = son - 1; i >= bas; i--) n = (n << 8n) | BigInt(b[i]);
  return n;
}
function decimalOku(b, olcek) {
  if (b.length < 5 || b.length > 17 || b[0] > 1) throw hata('bozuk sayı');
  const n = kucukUc(b, 1, b.length);
  return olcekle(b[0] ? n : -n, olcek);
}
// Sıkıştırılmış ondalık: ilk bayt işaret + 64 fazlalı üs, ardından 10 bitlik üçer basamak
function degiskenDecimal(b, olcek) {
  if (!b.length) return olcekle(0n, olcek);
  const us = (b[0] & 0x7f) - 64;
  let basamak = '';
  const bit = (b.length - 1) * 8;
  let n = 0n;
  for (let i = 1; i < b.length; i++) n = (n << 8n) | BigInt(b[i]);
  const grup = Math.ceil(bit / 10);
  n <<= BigInt(grup * 10 - bit);
  for (let g = grup - 1; g >= 0; g--) {
    const u = Number((n >> BigInt(g * 10)) & 1023n);
    if (u > 999) throw hata('bozuk sayı');
    basamak += String(u).padStart(3, '0');
  }
  const uzun = us + 1 + olcek; // virgülden sonra ölçek kadar basamak kalacak uzunluk
  if (uzun > 80 || uzun < -80) throw hata('bozuk sayı');
  const tam = uzun <= 0 ? '0' : basamak.slice(0, uzun).padEnd(uzun, '0');
  if (uzun < basamak.length && /[1-9]/.test(basamak.slice(Math.max(0, uzun)))) throw hata('bozuk sayı');
  const m = BigInt(tam);
  return olcekle(b[0] & 0x80 ? m : -m, olcek);
}
const kayanMetin = (n) => {
  if (!Number.isFinite(n)) throw hata('bozuk sayı');
  return String(n).replace(/e([+-])(\d+)$/, (_, i, u) => `E${i}${u.padStart(2, '0')}`);
};
const gercekMetin = (n) => {
  // En kısa, tek duyarlıkta aynı değere dönen yazım
  for (let p = 1; p < 9; p++) if (Math.fround(Number(n.toPrecision(p))) === n) return kayanMetin(Number(n.toPrecision(p)));
  return kayanMetin(Number(n.toPrecision(9)));
};

// ---- Tarih ve saat ----
const GUN_MS = 86400000;
const YIL1 = Date.UTC(2001, 0, 1) - 730485 * GUN_MS; // 0001-01-01
const Y1900 = Date.UTC(1900, 0, 1);
const EN_COK_GUN = 3652058;
function gunMetni(ms) {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  if (!(y >= 1 && y <= 9999)) throw hata('bozuk tarih');
  return `${String(y).padStart(4, '0')}-${iki(d.getUTCMonth() + 1)}-${iki(d.getUTCDate())}`;
}
const gun1 = (n) => { if (n > EN_COK_GUN) throw hata('bozuk tarih'); return gunMetni(YIL1 + n * GUN_MS); };
const saatBol = (yuzNano) => {
  const sn = Math.floor(yuzNano / 1e7);
  if (sn >= 86400) throw hata('bozuk saat');
  return [`${iki(Math.floor(sn / 3600))}:${iki(Math.floor(sn / 60) % 60)}:${iki(sn % 60)}`, String(yuzNano % 1e7).padStart(7, '0')];
};
const saatOku = (b, son, olcek) => b.readUIntLE(0, son) * 10 ** (7 - olcek);
function datetimeMetni(gun, vurus) {
  if (vurus >= 25920000) throw hata('bozuk tarih');
  // 1/300 saniyelik birim milisaniyeye yuvarlanır (.000, .003, .007)
  const ms = Math.floor(vurus * 10 / 3 + 0.5);
  const [s, k] = saatBol(ms * 10000);
  return `${gunMetni(Y1900 + gun * GUN_MS)} ${s}.${k}`;
}
function ofsetliMetin(yuzNano, gun, dk) {
  if (Math.abs(dk) > 840) throw hata('bozuk tarih');
  const utc = YIL1 + gun * GUN_MS + dk * 60000 + Math.floor(yuzNano / 10000);
  const [s, k] = saatBol((((utc % GUN_MS) + GUN_MS) % GUN_MS) * 10000 + (yuzNano % 10000));
  return `${gunMetni(utc)} ${s}.${k}`;
}
function guid(b) {
  const h = b.toString('hex');
  const c = (s) => s.match(/../g).reverse().join('');
  return `${c(h.slice(0, 8))}-${c(h.slice(8, 12))}-${c(h.slice(12, 16))}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const BOY = { 36: 16, 40: 3, 48: 1, 52: 2, 56: 4, 58: 4, 59: 4, 60: 8, 61: 8, 62: 8, 104: 1, 122: 4, 127: 8 };
const saatBoyu = (o) => (o <= 2 ? 3 : o <= 4 ? 4 : 5);

// Sıkıştırılmamış değer -> metin. s: { tur, olcek, kod }
function degerOku(b, s) {
  const t = s.tur;
  if (BOY[t] !== undefined && b.length !== BOY[t]) throw hata('bozuk alan boyu');
  switch (t) {
    case T.bigint: return String(b.readBigInt64LE(0));
    case T.int: return String(b.readInt32LE(0));
    case T.smallint: return String(b.readInt16LE(0));
    case T.tinyint: return String(b[0]);
    case T.bit: return b[0] ? 'True' : 'False';
    case T.float: return kayanMetin(b.readDoubleLE(0));
    case T.real: return gercekMetin(b.readFloatLE(0));
    case T.money: return olcekle((BigInt(b.readInt32LE(4)) << 32n) | BigInt(b.readUInt32LE(0)), 4);
    case T.smallmoney: return olcekle(BigInt(b.readInt32LE(0)), 4);
    case T.decimal: case T.numeric: return decimalOku(b, s.olcek);
    case T.date: return `${gun1(b.readUIntLE(0, 3))} 00:00:00.0000000`;
    case T.datetime: return datetimeMetni(b.readInt32LE(4), b.readUInt32LE(0));
    case T.smalldatetime: return datetimeMetni(b.readUInt16LE(2), b.readUInt16LE(0) * 18000);
    case T.time: {
      const [m, k] = saatBol(saatOku(b, b.length, s.olcek));
      return k === '0000000' ? m : `${m}.${k}`;
    }
    case T.datetime2: {
      const n = b.length - 3;
      const [m, k] = saatBol(saatOku(b, n, s.olcek));
      return `${gun1(b.readUIntLE(n, 3))} ${m}.${k}`;
    }
    case T.datetimeoffset: {
      const n = b.length - 5;
      return ofsetliMetin(saatOku(b, n, s.olcek), b.readUIntLE(n, 3), b.readInt16LE(n + 3));
    }
    case T.uniqueidentifier: return guid(b);
    case T.nvarchar: case T.nchar: case T.ntext:
      if (b.length % 2) throw hata('bozuk metin');
      return b.toString('utf16le');
    case T.varchar: case T.char: case T.text: return metinOku(b, s.kod);
    case T.xml: return xmlOku(b);
    case T.sql_variant: return variantOku(b);
    default: return `0x${b.toString('hex').toUpperCase()}`;
  }
}

function variantOku(b) {
  if (b.length < 2 || b[1] !== 1) throw hata('bozuk değer');
  const t = b[0];
  if (!TUR_ADI.has(t) || t === T.sql_variant || t === T.xml || LOB_TUR.has(t)) throw hata('bozuk değer');
  let k = 2;
  const s = { tur: t, olcek: 0, kod: null };
  if (t === T.decimal || t === T.numeric) { s.olcek = b[3]; k = 4; if (s.olcek > 38) throw hata('bozuk değer'); }
  else if ([T.time, T.datetime2, T.datetimeoffset].includes(t)) { s.olcek = b[2]; k = 3; if (s.olcek > 7) throw hata('bozuk değer'); }
  else if (METIN.has(t) || UNICODE.has(t)) { s.kod = kodSayfasi(b.readUInt32LE(4)); k = 8; }
  else if (t === T.binary || t === T.varbinary) k = 4;
  return degerOku(b.subarray(k), s);
}

// ---- İkili XML (MS-BINXML): öğe, öznitelik, metin ve yaygın sayı belirteçleri ----
function xmlOku(b) {
  if (!b.length) return '';
  if (b.readUInt16LE(0) !== 0xffdf) return b.toString('utf16le').replace(/^\ufeff/, '');
  if ((b[2] !== 1 && b[2] !== 2) || b.length < 5) throw hata('bozuk XML');
  let o = 5; // imza, sürüm, kod sayfası (1200)
  const adlar = [''];
  const nitelikli = [null];
  const yigin = [];
  let s = '';
  let acik = false;
  let oz = false;
  const kac = (m, tirnak) => {
    const r = m.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return tirnak ? r.replace(/"/g, '&quot;') : r;
  };
  const sayi = () => {
    let n = 0;
    for (let k = 0; k < 5; k++) {
      if (o >= b.length) throw hata('bozuk XML');
      const x = b[o++];
      n += (x & 0x7f) * 2 ** (7 * k);
      if (x < 128) return n;
    }
    throw hata('bozuk XML');
  };
  const al = (n) => {
    if (n < 0 || o + n > b.length) throw hata('bozuk XML');
    o += n;
    return b.subarray(o - n, o);
  };
  const metin16 = () => al(sayi() * 2).toString('utf16le');
  const ozKapat = () => { if (oz) { s += '"'; oz = false; } };
  const etiketKapat = () => { ozKapat(); if (acik) { s += '>'; acik = false; } };
  const ad = () => {
    const q = nitelikli[sayi()];
    if (!q) throw hata('bozuk XML');
    return q;
  };
  const yaz = (m) => { if (!oz) etiketKapat(); s += kac(m, oz); };
  while (o < b.length) {
    const t = b[o++];
    if (t === 0xf0) adlar.push(metin16());
    else if (t === 0xef) {
      sayi();
      const onek = adlar[sayi()];
      const yerel = adlar[sayi()];
      if (yerel === undefined || onek === undefined) throw hata('bozuk XML');
      // xmlns:p1 bildiriminde önek "xmlns:p1", yerel ad boştur
      nitelikli.push(onek && yerel ? `${onek}:${yerel}` : onek || yerel);
    } else if (t === 0xf8) { const a = ad(); etiketKapat(); s += `<${a}`; yigin.push(a); acik = true; }
    else if (t === 0xf6) { const a = ad(); ozKapat(); s += ` ${a}="`; oz = true; }
    else if (t === 0xf5) ozKapat(); // öznitelikler bitti; öğe boşsa <a /> kalır
    else if (t === 0xf7) {
      if (!yigin.length) throw hata('bozuk XML');
      ozKapat();
      const a = yigin.pop();
      if (acik) { s += ' />'; acik = false; } else s += `</${a}>`;
    } else if (t === 0x11 || t === 0x0e) yaz(metin16());
    else if (t === 0xe4) { etiketKapat(); s += `<![CDATA[${metin16()}`; }
    else if (t === 0xe3 || t === 0xe5) s += ']]>';
    else if (t === 0xf3) { etiketKapat(); s += `<!--${metin16()}-->`; }
    else if (t === 0xf4) { // işlem yönergesi: ad dizini, metin
      const a = adlar[sayi()];
      if (!a) throw hata('bozuk XML');
      etiketKapat();
      const m = metin16();
      s += `<?${a}${m && ' '}${m}?>`;
    } else if (t === 0xea) al(sayi()); // uzantı bölümü: boyu yazılıdır, içerik taşımaz
    else if (t === 0xfd) etiketKapat();
    else if (t === 0x02) yaz(String(al(4).readInt32LE(0)));
    else if (t === 0x08) yaz(String(al(8).readBigInt64LE(0)));
    else if (t === 0x86) yaz(al(1)[0] ? 'true' : 'false');
    else if (t === 0x87) { // şemalı XML'de xs:decimal: boy, duyarlık, ölçek, işaret, tamsayı (küçük uç); sondaki sıfırlar yazılmaz
      const x = al(al(1)[0]);
      if (x.length < 4 || x.length > 19 || x[1] > 38) throw hata('bozuk XML');
      const m = decimalOku(x.subarray(2), x[1]);
      yaz(m.includes('.') ? m.replace(/\.?0+$/, '') : m);
    }
    else throw hata('desteklenmeyen XML');
    if (s.length > 1 << 26) throw hata('bozuk XML');
  }
  etiketKapat();
  if (yigin.length) throw hata('bozuk XML');
  return s;
}

// ---- Satır sıkıştırması ----
// SCSU: tek uzunluktaki sıkıştırılmış Unicode metin (çift uzunluk düz UTF-16'dır)
const SCSU_SABIT = [0x0000, 0x0080, 0x0100, 0x0300, 0x2000, 0x2080, 0x2100, 0x3000];
const SCSU_OZEL = { 0xf9: 0x00c0, 0xfa: 0x0250, 0xfb: 0x0370, 0xfc: 0x0530, 0xfd: 0x3040, 0xfe: 0x30a0, 0xff: 0xff60 };
function pencere(x) {
  if (x >= 0x01 && x <= 0x67) return x << 7;
  if (x >= 0x68 && x <= 0xa7) return (x << 7) + 0xac00;
  if (SCSU_OZEL[x] !== undefined) return SCSU_OZEL[x];
  throw hata('bozuk metin');
}
function scsuOku(b) {
  const dinamik = [0x0080, 0x00c0, 0x0400, 0x0600, 0x0900, 0x3040, 0x30a0, 0xff00];
  let etkin = 0;
  let uni = false;
  let o = 0;
  const p = [];
  const al = () => { if (o >= b.length) throw hata('bozuk metin'); return b[o++]; };
  const ek = (n) => p.push(n > 0xffff ? String.fromCodePoint(n) : String.fromCharCode(n));
  const genis = () => {
    const h = al();
    const n = (h << 8) | al();
    dinamik[n >> 13] = 0x10000 + ((n & 0x1fff) << 7);
    etkin = n >> 13;
  };
  while (o < b.length) {
    const x = b[o++];
    if (uni) {
      if (x <= 0xdf || x >= 0xf3) ek((x << 8) | al());
      else if (x <= 0xe7) { etkin = x - 0xe0; uni = false; }
      else if (x <= 0xef) { etkin = x - 0xe8; dinamik[etkin] = pencere(al()); uni = false; }
      else if (x === 0xf0) { const h = al(); ek((h << 8) | al()); }
      else if (x === 0xf1) { genis(); uni = false; }
      else throw hata('bozuk metin');
    } else if (x >= 0x80) ek(dinamik[etkin] + x - 0x80);
    else if (x >= 0x20 || x === 0 || x === 9 || x === 10 || x === 13) ek(x);
    else if (x <= 0x08) { const y = al(); ek(y < 0x80 ? SCSU_SABIT[x - 1] + y : dinamik[x - 1] + y - 0x80); }
    else if (x === 0x0b) genis();
    else if (x === 0x0e) { const h = al(); ek((h << 8) | al()); }
    else if (x === 0x0f) uni = true;
    else if (x >= 0x10 && x <= 0x17) etkin = x - 0x10;
    else if (x >= 0x18) { etkin = x - 0x18; dinamik[etkin] = pencere(al()); }
    else throw hata('bozuk metin');
  }
  return p.join('');
}

// Tamsayı: büyük uç, en üst bit ters; baştaki gereksiz baytlar atılmış
function sikiTam(b, enCok) {
  if (!b.length) return 0n;
  if (b.length > enCok) throw hata('bozuk alan boyu');
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  return n - (1n << BigInt(b.length * 8 - 1));
}
const dolgu = (b, n) => {
  if (b.length > n) throw hata('bozuk alan boyu');
  const y = Buffer.alloc(n);
  b.copy(y);
  return y;
};
function sikiDegerOku(b, s) {
  const t = s.tur;
  switch (t) {
    case T.bigint: return String(sikiTam(b, 8));
    case T.int: return String(sikiTam(b, 4));
    case T.smallint: return String(sikiTam(b, 2));
    case T.tinyint: if (b.length > 1) throw hata('bozuk alan boyu'); return String(b[0] ?? 0);
    case T.bit: return b.length && b[0] ? 'True' : 'False';
    case T.money: return olcekle(sikiTam(b, 8), 4);
    case T.smallmoney: return olcekle(sikiTam(b, 4), 4);
    case T.decimal: case T.numeric: return degiskenDecimal(b, s.olcek);
    case T.datetime: {
      const n = sikiTam(b, 8);
      return datetimeMetni(Number(n >> 32n), Number(n & 0xffffffffn));
    }
    case T.smalldatetime: {
      const n = sikiTam(b, 4);
      return datetimeMetni(Number((n >> 16n) & 0xffffn), Number(n & 0xffffn) * 18000);
    }
    // Kayan sayılarda sondaki (en az anlamlı) sıfır baytlar atılır; saklama sırası küçük uçtur.
    case T.float: return kayanMetin(Buffer.concat([Buffer.alloc(Math.max(0, 8 - b.length)), b]).readDoubleLE(0));
    case T.real: return gercekMetin(Buffer.concat([Buffer.alloc(Math.max(0, 4 - b.length)), b]).readFloatLE(0));
    case T.nvarchar: return b.length % 2 ? scsuOku(b) : b.toString('utf16le');
    case T.nchar: return (b.length % 2 ? scsuOku(b) : b.toString('utf16le')).padEnd(s.boy / 2, ' ');
    case T.char: return metinOku(b, s.kod).padEnd(s.boy, ' ');
    case T.binary: case T.timestamp: return degerOku(dolgu(b, s.boy), s);
    case T.date: case T.time: case T.datetime2: case T.datetimeoffset:
      if (b.length !== s.boy) throw hata('bozuk alan boyu');
      return degerOku(b, s);
    default: return degerOku(b, s);
  }
}

// sysrscols.ti: düşük bayt tür, üstü boy ya da duyarlık/ölçek
function turBilgisi(ti, siralama) {
  const tur = ti & 0xff;
  const s = { tur, ad: TUR_ADI.get(tur) || null, boy: (ti >>> 8) & 0xffff, olcek: 0, kod: null };
  if (tur === T.decimal || tur === T.numeric) s.olcek = (ti >>> 16) & 0xff;
  else if ([T.time, T.datetime2, T.datetimeoffset].includes(tur)) s.olcek = (ti >>> 8) & 0xff;
  if (s.olcek > 38) throw hata('bozuk sütun tanımı');
  if (METIN.has(tur)) s.kod = kodSayfasi(siralama);
  if (BOY[tur] !== undefined) s.boy = BOY[tur];
  else if (tur === T.timestamp) s.boy = 8;
  else if (tur === T.date) s.boy = 3;
  else if (tur === T.decimal || tur === T.numeric) {
    const d = (ti >>> 8) & 0xff;
    s.boy = d <= 9 ? 5 : d <= 19 ? 9 : d <= 28 ? 13 : 17;
  } else if (tur === T.time) s.boy = saatBoyu(s.olcek);
  else if (tur === T.datetime2) s.boy = saatBoyu(s.olcek) + 3;
  else if (tur === T.datetimeoffset) s.boy = saatBoyu(s.olcek) + 5;
  return s;
}

module.exports = { T, TUR_ADI, IKILI, LOB_TUR, degerOku, sikiDegerOku, variantOku, turBilgisi, kodSayfasi, metinOku, scsuOku, degiskenDecimal, xmlOku };
