// Temel (baseline, sıralı Huffman, 8 bit) JPEG'i gri tonlu görüntüye çözer; yalnız parlaklık (Y) bileşeni ters DCT'den
// geçer, renk bileşenleri yalnız bit akışı için okunur. EXIF yönü (1, 3, 6, 8) uygulanır. Aşamalı (progressive) ya da
// aritmetik kodlu JPEG desteklenmez: hata fırlatır, çağıran başka yola (tesseract çözümü) geçer.
// Döner: { genislik, yukseklik, gri: Uint8Array }
'use strict';

const ZIGZAG = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63
]);
// Ters DCT katsayıları: COS[x * 8 + u] = C(u) * cos((2x + 1) u π / 16) / 2
const COS = (() => {
  const t = new Float64Array(64);
  for (let x = 0; x < 8; x++) for (let u = 0; u < 8; u++) t[x * 8 + u] = (u ? 1 : Math.SQRT1_2) * Math.cos(((2 * x + 1) * u * Math.PI) / 16) / 2;
  return t;
})();

function huffmanTablosu(uzunluklar, degerler) {
  // Kanonik Huffman: her uzunluk için en büyük kod ve değer dizisindeki başlangıç
  const enBuyuk = new Int32Array(18).fill(-1);
  const kayma = new Int32Array(18);
  let kod = 0;
  let k = 0;
  for (let l = 1; l <= 16; l++) {
    kayma[l] = k - kod;
    kod += uzunluklar[l - 1];
    k += uzunluklar[l - 1];
    if (uzunluklar[l - 1]) enBuyuk[l] = kod - 1;
    kod <<= 1;
  }
  return { enBuyuk, kayma, degerler };
}

function exifYonu(govde) {
  if (govde.length < 14 || govde.toString('latin1', 0, 6) !== 'Exif\0\0') return 1;
  const t = govde.subarray(6);
  const le = t.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  try {
    const ifd = u32(4);
    const adet = u16(ifd);
    for (let i = 0; i < adet; i++) {
      const o = ifd + 2 + i * 12;
      if (u16(o) === 0x0112) return u16(o + 8);
    }
  } catch { /* bozuk EXIF: yön yok sayılır */ }
  return 1;
}

function dondur(resim, yon) {
  const { genislik: g, yukseklik: h, gri } = resim;
  if (yon === 3) return { genislik: g, yukseklik: h, gri: gri.slice().reverse() };
  if (yon !== 6 && yon !== 8) return resim;
  const yeni = new Uint8Array(g * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < g; x++) {
      // 6: saat yönünde 90°, 8: saat yönünün tersine 90°
      const [nx, ny] = yon === 6 ? [h - 1 - y, x] : [y, g - 1 - x];
      yeni[ny * h + nx] = gri[y * g + x];
    }
  }
  return { genislik: h, yukseklik: g, gri: yeni };
}

function jpegGri(veri) {
  if (!Buffer.isBuffer(veri) || veri.length < 4 || veri[0] !== 0xff || veri[1] !== 0xd8) throw new Error('JPEG değil');
  const nicem = [];
  const dc = [];
  const ac = [];
  let cerceve = null;
  let yeniden = 0;
  let yon = 1;
  let i = 2;
  while (i + 4 <= veri.length) {
    if (veri[i] !== 0xff) { i++; continue; }
    const isaret = veri[i + 1];
    if (isaret === 0xff) { i++; continue; }
    if (isaret === 0xd9) break;
    if (isaret >= 0xd0 && isaret <= 0xd7) { i += 2; continue; }
    const uzunluk = veri.readUInt16BE(i + 2);
    const govde = veri.subarray(i + 4, i + 2 + uzunluk);
    i += 2 + uzunluk;
    if (isaret === 0xe1) yon = exifYonu(govde);
    else if (isaret === 0xdb) {
      for (let o = 0; o < govde.length;) {
        const hassas = govde[o] >> 4;
        const t = new Int32Array(64);
        for (let k = 0; k < 64; k++) t[ZIGZAG[k]] = hassas ? govde.readUInt16BE(o + 1 + k * 2) : govde[o + 1 + k];
        nicem[govde[o] & 15] = t;
        o += 1 + (hassas ? 128 : 64);
      }
    } else if (isaret === 0xc4) {
      for (let o = 0; o < govde.length;) {
        const sinif = govde[o] >> 4;
        const uz = govde.subarray(o + 1, o + 17);
        const toplam = uz.reduce((a, b) => a + b, 0);
        (sinif ? ac : dc)[govde[o] & 15] = huffmanTablosu(uz, govde.subarray(o + 17, o + 17 + toplam));
        o += 17 + toplam;
      }
    } else if (isaret === 0xdd) yeniden = govde.readUInt16BE(0);
    else if (isaret === 0xc0 || isaret === 0xc1) {
      if (govde[0] !== 8) throw new Error('Desteklenmeyen JPEG hassasiyeti');
      const yukseklik = govde.readUInt16BE(1);
      const genislik = govde.readUInt16BE(3);
      const bilesenler = [];
      for (let k = 0; k < govde[5]; k++) {
        const o = 6 + k * 3;
        bilesenler.push({ id: govde[o], h: govde[o + 1] >> 4, v: govde[o + 1] & 15, q: govde[o + 2], dc: 0 });
      }
      if (!genislik || !yukseklik || genislik * yukseklik > 60e6 || !bilesenler.length) throw new Error('JPEG boyutu geçersiz');
      cerceve = { genislik, yukseklik, bilesenler };
    } else if (isaret >= 0xc2 && isaret <= 0xcf && isaret !== 0xc4 && isaret !== 0xc8 && isaret !== 0xcc) {
      throw new Error('Desteklenmeyen JPEG türü (aşamalı ya da aritmetik)');
    } else if (isaret === 0xda) {
      if (!cerceve) throw new Error('JPEG çerçevesi yok');
      i = taramaCoz(veri, i, govde, cerceve, nicem, dc, ac, yeniden);
    }
  }
  if (!cerceve || !cerceve.y) throw new Error('JPEG verisi eksik');
  const { genislik, yukseklik, bilesenler, y } = cerceve;
  const hMax = Math.max(...bilesenler.map((b) => b.h));
  const vMax = Math.max(...bilesenler.map((b) => b.v));
  const b0 = bilesenler[0];
  const gri = new Uint8Array(genislik * yukseklik);
  for (let yy = 0; yy < yukseklik; yy++) {
    const sy = Math.floor((yy * b0.v) / vMax);
    for (let xx = 0; xx < genislik; xx++) gri[yy * genislik + xx] = y.veri[sy * y.genislik + Math.floor((xx * b0.h) / hMax)];
  }
  return dondur({ genislik, yukseklik, gri }, yon);
}

// Bir tarama (SOS) bölümünü çözer; parlaklık blokları cerceve.y düzlemine yazılır. Döner: taramadan sonraki konum.
function taramaCoz(veri, bas, govde, cerceve, nicem, dc, ac, yeniden) {
  const { genislik, yukseklik, bilesenler } = cerceve;
  const hMax = Math.max(...bilesenler.map((b) => b.h));
  const vMax = Math.max(...bilesenler.map((b) => b.v));
  const mcuG = Math.ceil(genislik / (8 * hMax));
  const mcuY = Math.ceil(yukseklik / (8 * vMax));
  const b0 = bilesenler[0];
  if (!cerceve.y) {
    const g = mcuG * b0.h * 8;
    cerceve.y = { genislik: g, veri: new Uint8Array(g * mcuY * b0.v * 8) };
  }
  const tarama = [];
  for (let k = 0; k < govde[0]; k++) {
    const b = bilesenler.find((c) => c.id === govde[1 + k * 2]);
    if (!b) throw new Error('JPEG bileşeni yok');
    b.dcT = dc[govde[2 + k * 2] >> 4];
    b.acT = ac[govde[2 + k * 2] & 15];
    if (!b.dcT || !b.acT) throw new Error('Huffman tablosu yok');
    tarama.push(b);
  }
  let i = bas;
  let bit = 0;
  let bitSayisi = 0;
  const birBit = () => {
    if (!bitSayisi) {
      if (i >= veri.length) throw new Error('JPEG verisi eksik');
      bit = veri[i++];
      if (bit === 0xff) {
        const s = veri[i];
        if (s === 0) i++;
        else if (s >= 0xd0 && s <= 0xd7) { bit = 0; } // beklenmeyen yeniden başlama: sıfır doldurulur
        else { i--; bit = 0; }
      }
      bitSayisi = 8;
    }
    bitSayisi--;
    return (bit >> bitSayisi) & 1;
  };
  const bitler = (n) => {
    let v = 0;
    for (let k = 0; k < n; k++) v = (v << 1) | birBit();
    return v;
  };
  const coz = (t) => {
    let kod = 0;
    for (let l = 1; l <= 16; l++) {
      kod = (kod << 1) | birBit();
      if (kod <= t.enBuyuk[l]) return t.degerler[kod + t.kayma[l]];
    }
    throw new Error('Huffman kodu geçersiz');
  };
  const genislet = (v, n) => (n && v < 1 << (n - 1) ? v - (1 << n) + 1 : v);
  const katsayi = new Int32Array(64);
  const ara = new Float64Array(64);
  const blok = (b, satir, sutun) => {
    katsayi.fill(0);
    const t = coz(b.dcT);
    b.dc += t ? genislet(bitler(t), t) : 0;
    katsayi[0] = b.dc;
    for (let k = 1; k < 64;) {
      const rs = coz(b.acT);
      const s = rs & 15;
      const r = rs >> 4;
      if (!s) {
        if (r !== 15) break;
        k += 16;
        continue;
      }
      k += r;
      if (k > 63) break;
      katsayi[ZIGZAG[k]] = genislet(bitler(s), s);
      k++;
    }
    if (b !== b0) return;
    const q = nicem[b.q];
    if (!q) throw new Error('Nicemleme tablosu yok');
    for (let k = 0; k < 64; k++) katsayi[k] *= q[k];
    // Ayrılabilir ters DCT: önce satırlar, sonra sütunlar
    for (let yy = 0; yy < 8; yy++) {
      for (let x = 0; x < 8; x++) {
        let s = 0;
        for (let u = 0; u < 8; u++) s += COS[x * 8 + u] * katsayi[yy * 8 + u];
        ara[yy * 8 + x] = s;
      }
    }
    const d = cerceve.y;
    for (let x = 0; x < 8; x++) {
      for (let yy = 0; yy < 8; yy++) {
        let s = 0;
        for (let v = 0; v < 8; v++) s += COS[yy * 8 + v] * ara[v * 8 + x];
        const py = satir * 8 + yy;
        const px = sutun * 8 + x;
        if (px < d.genislik && py * d.genislik + px < d.veri.length) d.veri[py * d.genislik + px] = Math.max(0, Math.min(255, Math.round(s + 128)));
      }
    }
  };
  const tekli = tarama.length === 1;
  const toplamMcu = tekli
    ? Math.ceil(Math.ceil((genislik * tarama[0].h) / hMax) / 8) * Math.ceil(Math.ceil((yukseklik * tarama[0].v) / vMax) / 8)
    : mcuG * mcuY;
  const tekliG = tekli ? Math.ceil(Math.ceil((genislik * tarama[0].h) / hMax) / 8) : 0;
  for (const b of tarama) b.dc = 0;
  for (let m = 0; m < toplamMcu; m++) {
    if (yeniden && m && m % yeniden === 0) {
      // Yeniden başlama işareti: bit akışı hizalanır, DC tahmini sıfırlanır
      bitSayisi = 0;
      while (i + 1 < veri.length && !(veri[i] === 0xff && veri[i + 1] >= 0xd0 && veri[i + 1] <= 0xd7)) i++;
      i += 2;
      for (const b of tarama) b.dc = 0;
    }
    if (tekli) {
      blok(tarama[0], Math.floor(m / tekliG), m % tekliG);
      continue;
    }
    const my = Math.floor(m / mcuG);
    const mx = m % mcuG;
    for (const b of tarama) {
      for (let v = 0; v < b.v; v++) for (let h = 0; h < b.h; h++) blok(b, my * b.v + v, mx * b.h + h);
    }
  }
  // Tarama sonu: sonraki işarete kadar ilerle
  while (i + 1 < veri.length && !(veri[i] === 0xff && veri[i + 1] !== 0 && !(veri[i + 1] >= 0xd0 && veri[i + 1] <= 0xd7))) i++;
  return i;
}

// Çözmeden, başlıktan görüntü boyutu. Dönüş: { genislik, yukseklik } ya da null (JPEG/PNG değil, bozuk)
function gorselBoyutu(veri) {
  if (!Buffer.isBuffer(veri) || veri.length < 24) return null;
  if (veri.readUInt32BE(0) === 0x89504e47) return { genislik: veri.readUInt32BE(16), yukseklik: veri.readUInt32BE(20) };
  if (veri[0] !== 0xff || veri[1] !== 0xd8) return null;
  for (let i = 2; i + 9 <= veri.length;) {
    if (veri[i] !== 0xff) return null;
    const isaret = veri[i + 1];
    if (isaret === 0xff) { i++; continue; }
    if (isaret >= 0xc0 && isaret <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(isaret)) return { genislik: veri.readUInt16BE(i + 7), yukseklik: veri.readUInt16BE(i + 5) };
    if (isaret === 0xda || isaret === 0xd9) return null;
    i += 2 + veri.readUInt16BE(i + 2);
  }
  return null;
}

module.exports = { jpegGri, gorselBoyutu };
