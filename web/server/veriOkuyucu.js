// Baska eczane programlarindan alinan disa aktarma / yedek dosyalarini
// tablo listesine cevirir: [{ kaynak, basliklar, satirlar }]. Desteklenen bicimler:
// .xlsx, eski .xls (BIFF8), HTML/metin olarak kaydedilmis .xls, .csv/.txt, .dbf (dBase/FoxPro),
// SQLite yedekleri (.db/.sqlite), SQL dokumleri (INSERT INTO ...), .json ve bunlari iceren .zip.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { xlsxOku, zipDosyalari, dosyaOkuIkili } = require('./xlsxOku');
const { csvAyristir } = require('./csvIceAktar');
const { DISK_ESIGI, EN_COK_DISK_SATIRI } = require('./tabloDisk');

const EN_FAZLA_SATIR = 100000;
// Satış/hareket dökümünde bütün satırlar okunur; bellekteki tablo yine ilk 100.000 satırdır (tabloDisk.js)
const satirSiniri = (basliklar) => (require('./veriTasima').buyukTabloMu(basliklar) ? EN_COK_DISK_SATIRI : EN_FAZLA_SATIR);
function tumSatirlariBagla(tablo, satirlar) {
  if (satirlar.length > DISK_ESIGI && satirSiniri(tablo.basliklar) > EN_FAZLA_SATIR) {
    Object.defineProperty(tablo, 'tum', { value: satirlar.length > EN_COK_DISK_SATIRI ? satirlar.slice(0, EN_COK_DISK_SATIRI) : satirlar });
  }
  return tablo;
}
const sayiBicim = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

// ---- Metin kodlamasi: UTF-8 degilse Turkce Windows (1254) ya da DOS (857) ----
const CP857 = { 0x80: 'Ç', 0x81: 'ü', 0x87: 'ç', 0x8d: 'ı', 0x94: 'ö', 0x98: 'İ', 0x99: 'Ö', 0x9a: 'Ü', 0x9e: 'Ş', 0x9f: 'ş', 0xa6: 'Ğ', 0xa7: 'ğ', 0x82: 'é', 0x83: 'â', 0x84: 'ä', 0x85: 'à', 0x88: 'ê', 0x8c: 'î', 0x93: 'ô', 0x96: 'û', 0xa0: 'á', 0xa1: 'í', 0xa2: 'ó', 0xa3: 'ú' };
function metneCevir(buf, ipucu = null) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8');
  if (ipucu !== 'dos') {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      /* UTF-8 degil */
    }
  }
  // DOS (857) mu Windows (1254) mu: 857'ye ozgu Turkce bayt sayisi fazlaysa DOS
  let dos = 0;
  let win = 0;
  for (const b of buf) {
    if ([0x8d, 0x98, 0x9e, 0x9f, 0xa6, 0xa7, 0x81, 0x87, 0x94].includes(b)) dos++;
    if ([0xfd, 0xdd, 0xfe, 0xde, 0xf0, 0xd0, 0xfc, 0xe7, 0xf6].includes(b)) win++;
  }
  if (ipucu === 'dos' || dos > win) {
    let s = '';
    for (const b of buf) s += b < 0x80 ? String.fromCharCode(b) : CP857[b] || '?';
    return s;
  }
  return new TextDecoder('windows-1254').decode(buf);
}

const sade = (h) =>
  String(h ?? '')
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const TOPLAM_RE = /^(?:(?:genel|ara|sayfa|dip|liste|rapor) )?(?:toplam|toplami|yekun|yekunu)$/;
const SAYFA_RE = /^(?:sayfa|page)(?: no)? \d+(?: \d+)?$/;
const SAYI_HUCRE_RE = /^[-+]?[\d.,\s]+(?:tl|try|₺)?$/i;

// Veri olmayan satir: basligin tekrari, sayfa numarasi ya da toplam satiri
function ozetSatiriMi(satir, baslikAnahtari) {
  const dolu = [];
  satir.forEach((h, i) => {
    const m = sade(h);
    if (m) dolu.push([i, m, h]);
  });
  if (!dolu.length) return false;
  // Basligin tekrari: dolu hucrelerin hepsi kendi sutun basligiyla ayni (en az 2 hucre)
  if (dolu.length >= 2 && dolu.every(([i, m]) => m === baslikAnahtari[i])) return true;
  // Sayfa satiri: "Sayfa 2 / 5" ve yaninda en cok bir hucre daha
  if (dolu.length <= 2 && dolu.some(([, m]) => SAYFA_RE.test(m))) return true;
  // Toplam satiri: tek bir hucre yalnizca "TOPLAM" der, kalan dolu hucrelerin hepsi sayidir
  if (dolu.filter(([, m]) => TOPLAM_RE.test(m)).length !== 1) return false;
  return dolu.every(([, m, ham]) => TOPLAM_RE.test(m) || typeof ham === 'number' || SAYI_HUCRE_RE.test(String(ham).trim()));
}

// Sabit genislikli metin (sutunlar bosluklarla hizali): en az iki boslukla ayrilan parcalara bolunur
function sabitGenislikSatirlari(metin) {
  // (trim() bastaki BOM isaretini de atar)
  const satirlar = String(metin).split(/\r?\n/).filter((s) => s.trim() !== '');
  if (satirlar.length < 2) return null;
  const bol = (s) => s.trim().split(/\s{2,}|\t+/);
  const baslik = bol(satirlar[0]);
  if (baslik.length < 3) return null;
  const parcali = satirlar.map(bol);
  const uyan = parcali.filter((p) => p.length === baslik.length).length;
  return uyan >= Math.ceil(parcali.length * 0.8) ? parcali : null;
}

// ---- Baslik satirini bul: ilk 15 satirda en cok dolu metin hucresi olan ----
function tabloYap(kaynak, satirlar, toplamSatir = null) {
  const temiz = satirlar.filter((s) => Array.isArray(s) && s.some((h) => h !== null && h !== undefined && String(h).trim() !== ''));
  if (temiz.length < 2) return null;
  let enIyi = 0;
  let puan = -1;
  for (let i = 0; i < Math.min(15, temiz.length - 1); i++) {
    const p = temiz[i].filter((h) => typeof h === 'string' && h.trim() && Number.isNaN(Number(h.replace(',', '.')))).length;
    if (p > puan) (puan = p), (enIyi = i);
  }
  if (puan < 2) return null;
  const basliklar = temiz[enIyi].map((h, i) => (h === null || h === undefined || String(h).trim() === '' ? `Sütun ${i + 1}` : String(h).trim()));
  // Rapor ciktilarinda veri arasina karisan satirlar urun/musteri olarak aktarilmasin:
  // her sayfada tekrarlanan baslik, "Sayfa 1 / 3" satiri ve dipteki "TOPLAM" satiri atilir.
  const baslikAnahtari = basliklar.map(sade);
  let atlanan = 0;
  const veri = temiz.slice(enIyi + 1).filter((s) => {
    if (!ozetSatiriMi(s, baslikAnahtari)) return true;
    atlanan++;
    return false;
  });
  const gercekToplam = Math.max(veri.length, (Number(toplamSatir) || 0) - atlanan);
  const kesildi = gercekToplam > EN_FAZLA_SATIR;
  const govde = veri.slice(0, EN_FAZLA_SATIR).map((s) => basliklar.map((_, i) => (s[i] === undefined ? null : s[i])));
  const kesmeUyarisi = kesildi
    ? `${kaynak}: dosyada ${sayiBicim(gercekToplam)} satır var, ilk ${sayiBicim(EN_FAZLA_SATIR)} işlendi.`
    : null;
  const temizlikUyarisi = atlanan
    ? `${kaynak}: ${sayiBicim(atlanan)} satır veri olmadığı için atlandı (tekrarlanan başlık, sayfa ya da toplam satırı).`
    : null;
  return tumSatirlariBagla({
    kaynak, basliklar, satirlar: govde, toplam_satir: gercekToplam, kesildi, kesme_uyarisi: kesmeUyarisi,
    atlanan_satir: atlanan, temizlik_uyarisi: temizlikUyarisi
  }, veri);
}

// Veritabanı sütunları şemadan gelir. Boş tablolar ve tek sütunlu tablolar da geçerlidir.
function veritabaniTablosu(kaynak, basliklar, satirlar, toplamSatir, onizleme = false) {
  const kesildi = !onizleme && toplamSatir > EN_FAZLA_SATIR;
  return tumSatirlariBagla({
    kaynak, basliklar, satirlar: satirlar.length > EN_FAZLA_SATIR ? satirlar.slice(0, EN_FAZLA_SATIR) : satirlar, toplam_satir: toplamSatir, kesildi,
    kesme_uyarisi: kesildi ? `${kaynak}: veritabanında ${sayiBicim(toplamSatir)} satır var, ilk ${sayiBicim(EN_FAZLA_SATIR)} okundu.` : null
  }, satirlar);
}

// ---- Eski Excel (.xls, BIFF8): OLE bilesik dosyadan "Workbook" akisini oku ----
function cfbAkis(buf, adlar) {
  if (buf.readUInt32LE(0) !== 0xe011cfd0) return null;
  const sektorBoyu = 1 << buf.readUInt16LE(30);
  const kucukBoy = 1 << buf.readUInt16LE(32);
  const sektor = (n) => 512 + n * sektorBoyu;
  // FAT: baslik DIFAT'i (+ ek DIFAT sektorleri)
  const difat = [];
  for (let i = 0; i < 109; i++) difat.push(buf.readInt32LE(76 + i * 4));
  let ek = buf.readInt32LE(68);
  for (let g = 0; ek >= 0 && g < 1000; g++) {
    const o = sektor(ek);
    for (let i = 0; i < sektorBoyu / 4 - 1; i++) difat.push(buf.readInt32LE(o + i * 4));
    ek = buf.readInt32LE(o + sektorBoyu - 4);
  }
  const fat = [];
  for (const s of difat) {
    if (s < 0) continue;
    const o = sektor(s);
    if (o + sektorBoyu > buf.length) break;
    for (let i = 0; i < sektorBoyu / 4; i++) fat.push(buf.readInt32LE(o + i * 4));
  }
  const zincir = (bas, tablo, oku) => {
    const parca = [];
    const gorulen = new Set();
    for (let s = bas, g = 0; s >= 0 && g < 1e6; s = tablo[s], g++) {
      if (gorulen.has(s)) throw new Error('Dosya bozuk (kendine dönen zincir)');
      gorulen.add(s);
      parca.push(oku(s));
    }
    return Buffer.concat(parca);
  };
  const buyuk = (bas) => zincir(bas, fat, (s) => buf.subarray(sektor(s), sektor(s) + sektorBoyu));
  const dizin = buyuk(buf.readInt32LE(48));
  const girisler = [];
  for (let o = 0; o + 128 <= dizin.length; o += 128) {
    const uz = dizin.readUInt16LE(o + 64);
    girisler.push({ ad: dizin.toString('utf16le', o, o + Math.max(0, uz - 2)), tur: dizin[o + 66], bas: dizin.readInt32LE(o + 116), boy: dizin.readUInt32LE(o + 120) });
  }
  const kok = girisler[0];
  const hedef = girisler.find((g) => g.tur === 2 && adlar.includes(g.ad));
  if (!hedef) return null;
  if (hedef.boy >= buf.readUInt32LE(56)) return buyuk(hedef.bas).subarray(0, hedef.boy);
  // Kucuk akis (mini FAT)
  const miniFat = [];
  const mf = buf.readInt32LE(60) >= 0 ? buyuk(buf.readInt32LE(60)) : Buffer.alloc(0);
  for (let i = 0; i + 4 <= mf.length; i += 4) miniFat.push(mf.readInt32LE(i));
  const kokVeri = buyuk(kok.bas);
  return zincir(hedef.bas, miniFat, (s) => kokVeri.subarray(s * kucukBoy, (s + 1) * kucukBoy)).subarray(0, hedef.boy);
}

function xlsOku(buf) {
  const wb = cfbAkis(buf, ['Workbook', 'Book']);
  if (!wb) throw new Error('Eski Excel dosyası okunamadı');
  const kayitlar = [];
  for (let o = 0; o + 4 <= wb.length; ) {
    const tur = wb.readUInt16LE(o);
    const uz = wb.readUInt16LE(o + 2);
    kayitlar.push({ tur, veri: wb.subarray(o + 4, o + 4 + uz), konum: o });
    o += 4 + uz;
  }
  const rk = (v) => {
    let n = v & 0x02 ? v >> 2 : Buffer.from([0, 0, 0, 0, ...[0, 8, 16, 24].map((k) => ((v & 0xfffffffc) >>> k) & 0xff)]).readDoubleLE(0);
    if (v & 0x01) n /= 100;
    return n;
  };
  // SST (CONTINUE kayitlariyla birlikte) - her CONTINUE basinda dizenin kodlama bayragi tekrarlanir
  const sst = [];
  const sstIdx = kayitlar.findIndex((k) => k.tur === 0x00fc);
  if (sstIdx >= 0) {
    const parcalar = [kayitlar[sstIdx].veri];
    for (let i = sstIdx + 1; i < kayitlar.length && kayitlar[i].tur === 0x003c; i++) parcalar.push(kayitlar[i].veri);
    let pi = 0;
    let p = parcalar[0];
    let o = 8;
    const adet = p.readUInt32LE(4);
    const ilerle = () => {
      pi++;
      p = parcalar[pi];
      o = 0;
    };
    for (let n = 0; n < adet && p; n++) {
      if (o >= p.length) ilerle();
      if (!p) break;
      const kar = p.readUInt16LE(o);
      let bayrak = p[o + 2];
      o += 3;
      let rt = 0;
      let ext = 0;
      if (bayrak & 0x08) (rt = p.readUInt16LE(o)), (o += 2);
      if (bayrak & 0x04) (ext = p.readUInt32LE(o)), (o += 4);
      let s = '';
      let kalan = kar;
      while (kalan > 0 && p) {
        if (o >= p.length) {
          ilerle();
          if (!p) break;
          bayrak = p[0];
          o = 1;
        }
        const genis = bayrak & 0x01;
        const sigan = Math.min(kalan, Math.floor((p.length - o) / (genis ? 2 : 1)));
        s += genis ? p.toString('utf16le', o, o + sigan * 2) : p.toString('latin1', o, o + sigan);
        o += sigan * (genis ? 2 : 1);
        kalan -= sigan;
        // Kayit sonunda yarim karakter kaldiysa sonraki kayda gec (yoksa dongu ilerlemez)
        if (!sigan) o = p.length;
      }
      // Bicim ve uzanti verisini atla (parcalar arasinda bolunebilir)
      let atla = rt * 4 + ext;
      while (atla > 0 && p) {
        if (o >= p.length) ilerle();
        if (!p) break;
        const a = Math.min(atla, p.length - o);
        o += a;
        atla -= a;
      }
      sst.push(s);
    }
  }
  // Kod sayfasi (8 bitlik dizeler icin)
  const cp = kayitlar.find((k) => k.tur === 0x0042);
  const kodSayfasi = cp ? cp.veri.readUInt16LE(0) : 1252;
  const dar = (b) => (kodSayfasi === 1254 || kodSayfasi === 1252 ? new TextDecoder(`windows-${kodSayfasi}`).decode(b) : b.toString('latin1'));
  const sayfalar = kayitlar
    .filter((k) => k.tur === 0x0085)
    .map((k) => {
      const uz = k.veri[6];
      const genis = k.veri[7] & 1;
      return { bas: k.veri.readUInt32LE(0), ad: genis ? k.veri.toString('utf16le', 8, 8 + uz * 2) : dar(k.veri.subarray(8, 8 + uz)) };
    });
  const sonuc = [];
  for (const sy of sayfalar) {
    const satirlar = [];
    let enBuyukSatir = -1;
    const yaz = (r, c, v) => {
      if (r > enBuyukSatir) enBuyukSatir = r;
      if (r > EN_FAZLA_SATIR) return;
      (satirlar[r] = satirlar[r] || [])[c] = v;
    };
    let i = kayitlar.findIndex((k) => k.konum === sy.bas);
    if (i < 0) continue;
    for (i++; i < kayitlar.length && kayitlar[i].tur !== 0x000a; i++) {
      const { tur, veri: v } = kayitlar[i];
      if (tur === 0x00fd) yaz(v.readUInt16LE(0), v.readUInt16LE(2), sst[v.readUInt32LE(6)] ?? '');
      else if (tur === 0x0203) yaz(v.readUInt16LE(0), v.readUInt16LE(2), v.readDoubleLE(6));
      else if (tur === 0x027e) yaz(v.readUInt16LE(0), v.readUInt16LE(2), rk(v.readInt32LE(6)));
      else if (tur === 0x00bd) {
        const r = v.readUInt16LE(0);
        const ilk = v.readUInt16LE(2);
        for (let j = 0; 4 + j * 6 + 6 <= v.length - 2; j++) yaz(r, ilk + j, rk(v.readInt32LE(4 + j * 6 + 2)));
      } else if (tur === 0x0204) {
        const uz = v.readUInt16LE(6);
        yaz(v.readUInt16LE(0), v.readUInt16LE(2), v[8] & 1 ? v.toString('utf16le', 9, 9 + uz * 2) : dar(v.subarray(9, 9 + uz)));
      } else if (tur === 0x0006) {
        // Formul: onbellekteki sayi (dize sonucu bir sonraki STRING kaydindadir)
        if (v.readUInt16LE(12) !== 0xffff) yaz(v.readUInt16LE(0), v.readUInt16LE(2), v.readDoubleLE(6));
        else if (v[6] === 0 && kayitlar[i + 1] && kayitlar[i + 1].tur === 0x0207) {
          const s = kayitlar[i + 1].veri;
          const uz = s.readUInt16LE(0);
          yaz(v.readUInt16LE(0), v.readUInt16LE(2), s[2] & 1 ? s.toString('utf16le', 3, 3 + uz * 2) : dar(s.subarray(3, 3 + uz)));
        }
      }
    }
    sonuc.push({ ad: sy.ad, satirlar: Array.from(satirlar, (s) => s || []), toplam_satir: enBuyukSatir > EN_FAZLA_SATIR ? enBuyukSatir : null });
  }
  return sonuc;
}

// ---- HTML tablosu (bircok program "xls" diye HTML kaydeder) ----
function htmlOku(metin) {
  const varliklar = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  const coz = (s) =>
    s
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '')
      .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, k) => (k[0] === '#' ? String.fromCodePoint(k[1].toLowerCase() === 'x' ? parseInt(k.slice(2), 16) : Number(k.slice(1))) : varliklar[k.toLowerCase()] ?? m))
      .replace(/\s+/g, ' ')
      .trim();
  // Kapanmayan tablo/satir/hucre etiketi taramayi cok yavaslatir; bastan reddet
  const kucuk = metin.toLowerCase();
  for (const ad of ['table', 'tr', 'td', 'th']) {
    const ac = Math.max(kucuk.lastIndexOf('<' + ad + ' '), kucuk.lastIndexOf('<' + ad + '>'));
    if (ac > kucuk.lastIndexOf('</' + ad + '>')) throw new Error('HTML tablosu bozuk (kapanmayan etiket)');
  }
  if (kucuk.lastIndexOf('<') > kucuk.lastIndexOf('>')) throw new Error('HTML tablosu bozuk (kapanmayan etiket)');
  return [...metin.matchAll(/<table[\s\S]*?<\/table>/gi)].map((t, i) => ({
    ad: `Tablo ${i + 1}`,
    satirlar: [...t[0].matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((tr) => [...tr[0].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((td) => coz(td[1])))
  }));
}

// ---- dBase / FoxPro (.dbf) ----
const julyenGun = (n) => (n > 1721425 && n < 5373485 ? new Date((n - 2440588) * 86400000).toISOString().slice(0, 10) : null);
function dbfOku(buf) {
  const kayitSayisi = buf.readUInt32LE(4);
  const basBoy = buf.readUInt16LE(8);
  const kayitBoy = buf.readUInt16LE(10);
  const dil = buf[29];
  const alanlar = [];
  for (let o = 32; o + 32 <= basBoy && buf[o] !== 0x0d; o += 32) {
    alanlar.push({ ad: buf.toString('latin1', o, o + 11).replace(/\0.*$/, '').trim(), tur: String.fromCharCode(buf[o + 11]), boy: buf[o + 16] });
  }
  if (kayitBoy < 1 || alanlar.reduce((t, a) => t + a.boy, 1) > kayitBoy) throw new Error('DBF dosyası bozuk (kayıt boyu)');
  // Dil surucusu: 0x6b/0x87 = Turkce DOS (857), 0x88/0xca = Windows 1254
  const ipucu = [0x6b, 0x87, 0x02, 0x64].includes(dil) ? 'dos' : null;
  const satirlar = [alanlar.map((a) => a.ad)];
  let toplam = 0;
  const sinir = satirSiniri(satirlar[0]);
  for (let r = 0; r < kayitSayisi; r++) {
    const o = basBoy + r * kayitBoy;
    if (o + kayitBoy > buf.length) break;
    if (buf[o] === 0x2a) continue; // silinmis kayit
    toplam++;
    if (toplam > sinir) continue;
    let k = o + 1;
    const satir = [];
    for (const a of alanlar) {
      const ham = buf.subarray(k, k + a.boy);
      k += a.boy;
      const s = metneCevir(ham, ipucu).trim();
      if (a.tur === 'N' || a.tur === 'F') satir.push(s === '' ? null : Number(s));
      else if (a.tur === 'D') satir.push(/^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null);
      else if (a.tur === 'L') satir.push(/^[TtYy]/.test(s) ? 1 : 0);
      // FoxPro'nun ikili alanları: tam sayı, para (on binde bir), çift duyarlıklı sayı, tarih-saat (Jülyen günü)
      else if (a.tur === 'I' && a.boy === 4) satir.push(ham.readInt32LE(0));
      else if (a.tur === 'Y' && a.boy === 8) satir.push(Number(ham.readBigInt64LE(0)) / 10000);
      else if (a.tur === 'B' && a.boy === 8 && buf[0] >= 0x30 && buf[0] <= 0x32) satir.push(Number.isFinite(ham.readDoubleLE(0)) ? ham.readDoubleLE(0) : null);
      else if (a.tur === 'T' && a.boy === 8) satir.push(julyenGun(ham.readInt32LE(0)));
      else satir.push(s);
    }
    satirlar.push(satir);
  }
  if (toplam > EN_FAZLA_SATIR) satirlar.toplam_satir = toplam;
  return satirlar;
}

// ---- SQLite yedegi ----
function sqliteOku(buf) {
  const gecici = path.join(os.tmpdir(), `eczam-tasima-${process.pid}-${Date.now()}.db`);
  fs.writeFileSync(gecici, buf);
  try {
    const vt = new DatabaseSync(gecici, { readOnly: true });
    try {
      const tablolar = vt.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
      return tablolar.map(({ name }) => {
        const kolonlar = vt.prepare(`PRAGMA table_info("${name.replace(/"/g, '""')}")`).all().map((k) => k.name);
        const toplam = vt.prepare(`SELECT COUNT(*) AS n FROM "${name.replace(/"/g, '""')}"`).get().n;
        const veri = vt.prepare(`SELECT * FROM "${name.replace(/"/g, '""')}" LIMIT ${satirSiniri(kolonlar)}`).all();
        return { ad: name, satirlar: [kolonlar, ...veri.map((s) => kolonlar.map((k) => (s[k] instanceof Uint8Array ? null : s[k])))], toplam_satir: toplam };
      });
    } finally {
      vt.close();
    }
  } finally {
    fs.rmSync(gecici, { force: true });
  }
}

// Yalnız INSERT ... VALUES verisini ayrıştır. Dökümdeki SQL hiçbir zaman çalıştırılmaz.
function sqlOku(metin) {
  const tablolar = new Map();
  const bozuk = () => { throw new Error('SQL dökümünde eksik veya desteklenmeyen değerler var. Tabloyu sütun adlarıyla yeniden dışa aktarın.'); };
  // Tek geçişte yorumları ve tırnaklı alanları atla. Metin içindeki INSERT bir komut değildir.
  const parca = /\s+|--[^\r\n]*|\/\*[\s\S]*?\*\/|N?'(?:''|\\[\s\S]|[^'\\])*'|\[(?:\]\]|[^\]])*\]|"(?:[^"]|"")*"|\x60[^\x60]*\x60|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[\p{L}_$][\p{L}\p{N}_$]*|[\s\S]/iyu;
  function oku() {
    while (parca.lastIndex < metin.length) {
      const m = parca.exec(metin);
      if (!m) bozuk();
      if (/^(?:\s|--|\/\*)/.test(m[0])) continue;
      return m[0];
    }
    return '';
  }
  function ad(t) {
    if (/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(t)) return t;
    if (t.length < 3 || !['[', '"', '\x60'].includes(t[0])) bozuk();
    return t.slice(1, -1).replace(/""/g, '"').replace(/\]\]/g, ']');
  }
  function deger(t) {
    if (/^null$/i.test(t)) return null;
    if (/^N?'/i.test(t) && t.length >= 2) {
      const v = t.slice(t.indexOf("'") + 1, -1).replace(/''/g, "'");
      return /^N/i.test(t) ? v : v.replace(/\\([nrt'\\])/g, (_, k) => ({ n: '\n', r: '\r', t: '\t' }[k] || k));
    }
    if (!t || !Number.isFinite(Number(t))) bozuk();
    // Barkod, kimlik ve belge numaralarında ön sıfırları ve basamakları koru.
    if (/^0\d/.test(t) || (Number.isInteger(Number(t)) && !Number.isSafeInteger(Number(t)))) return t;
    return Number(t);
  }
  let t = oku();
  while (t) {
    if (!/^INSERT$/i.test(t)) { t = oku(); continue; }
    t = oku();
    if (/^INTO$/i.test(t)) t = oku();
    const yol = [ad(t)];
    while ((t = oku()) === '.') yol.push(ad(oku()));
    const isim = yol.join('.');
    const anahtar = JSON.stringify(yol);
    const sutunlar = [];
    if (t === '(') {
      do {
        sutunlar.push(ad(oku()));
        t = oku();
      } while (t === ',');
      if (t !== ')' || new Set(sutunlar).size !== sutunlar.length) bozuk();
      t = oku();
    }
    if (!/^VALUES$/i.test(t)) bozuk();
    if (!tablolar.has(anahtar)) tablolar.set(anahtar, { ad: isim, kolonlar: sutunlar, satirlar: [], toplam_satir: 0, sinir: satirSiniri(sutunlar) });
    const tablo = tablolar.get(anahtar);
    const sira = new Map(sutunlar.map((k, i) => [k, i]));
    if (tablo.kolonlar.length !== sutunlar.length || tablo.kolonlar.some(k => !sira.has(k))) bozuk();
    const konum = tablo.kolonlar.map(k => sira.get(k));
    do {
      if (oku() !== '(') bozuk();
      const satir = [];
      do {
        satir.push(deger(oku()));
        t = oku();
      } while (t === ',');
      if (t !== ')' || satir.length !== (sutunlar.length || tablo.satirlar[0]?.length || satir.length)) bozuk();
      if (tablo.toplam_satir++ < tablo.sinir) tablo.satirlar.push(konum.length ? konum.map(i => satir[i]) : satir);
      t = oku();
    } while (t === ',');
  }
  return [...tablolar.values()].map(({ ad, kolonlar, satirlar, toplam_satir }) => ({
    ad, satirlar: [kolonlar.length ? kolonlar : satirlar[0].map((_, i) => `Sütun ${i + 1}`), ...satirlar], toplam_satir
  }));
}

const DESTEKLENMEYEN = {
  bak: 'SQL Server yedeği (.bak) iç içe ZIP\'ten ya da bu yoldan okunamaz; dosyayı içteki ZIP\'ten çıkarıp seçin.',
  mdb: 'Access veritabanı (.mdb/.accdb) doğrudan okunamaz.',
  accdb: 'Access veritabanı (.mdb/.accdb) doğrudan okunamaz.',
  fdb: 'Firebird veritabanı (.fdb/.gdb) doğrudan okunamaz.',
  gdb: 'Firebird veritabanı (.fdb/.gdb) doğrudan okunamaz.',
  mdf: 'SQL Server veri dosyası (.mdf) iç içe ZIP\'ten ya da bu yoldan okunamaz; dosyayı içteki ZIP\'ten çıkarıp seçin.',
  rar: 'RAR arşivi açılamaz; dosyaları ZIP olarak sıkıştırın ya da ayrı ayrı yükleyin.',
  '7z': '7z arşivi açılamaz; dosyaları ZIP olarak sıkıştırın ya da ayrı ayrı yükleyin.'
};

// Okuyucularin kendi Turkce hatalari (duz Error, kodsuz) oldugu gibi gosterilir. SQLite, Buffer
// ya da JSON hatalari Ingilizcedir ve ic ayrinti tasir; kullaniciya sade bir aciklama gider.
function okumaHatasiMetni(err) {
  if (err instanceof Error && err.constructor === Error && err.code === undefined && err.message) return err.message;
  return 'içerik bozuk ya da biçimi tanınmadı';
}

// Tek dosyayi tablolara cevirir; ZIP icindekileri ozyinelemeli acar.
// tipli: Excel'in sayi hucreleri sayi olarak gelir (veri tasima); yoksa metindir (fatura ekstresi okuyucusu metin bekler).
function dosyadanTablolar(buf, ad, derinlik = 0, { tipli = false } = {}) {
  const uzanti = (path.extname(ad).slice(1) || '').toLowerCase();
  const tablolar = [];
  const uyarilar = [];
  const ekle = (kaynak, satirlar, toplamSatir = null) => {
    const t = tabloYap(kaynak, satirlar, toplamSatir ?? (satirlar && satirlar.toplam_satir));
    if (t && t.satirlar.length) {
      if (t.kesme_uyarisi) uyarilar.push(t.kesme_uyarisi);
      if (t.temizlik_uyarisi) uyarilar.push(t.temizlik_uyarisi);
      tablolar.push(t);
    }
  };
  if (DESTEKLENMEYEN[uzanti]) return { tablolar, uyarilar: [`${ad}: ${DESTEKLENMEYEN[uzanti]} Olmazsa programın listelerinden "Excel'e aktar" ile alınan dosyaları yükleyin.`] };
  try {
    const zipMi = buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;
    if (zipMi && (uzanti === 'xlsx' || uzanti === 'xlsm' || (uzanti !== 'zip' && zipDosyalari(buf).has('xl/workbook.xml')))) {
      for (const s of xlsxOku(buf, { tipli })) ekle(`${ad} › ${s.ad}`, s.satirlar);
    } else if (zipMi) {
      if (derinlik > 2) return { tablolar, uyarilar: [`${ad}: iç içe arşiv çok derin`] };
      const dosyalar = zipDosyalari(buf);
      let acilan = 0;
      let adet = 0;
      for (const [icAd] of dosyalar) {
        if (icAd.endsWith('/')) continue;
        if (++adet > 300 || acilan > 200 * 1024 * 1024) {
          uyarilar.push(`${ad}: arşivde çok fazla dosya var; ilk kısmı okundu`);
          break;
        }
        const ic = dosyaOkuIkili(buf, dosyalar, icAd);
        if (!ic) continue;
        acilan += ic.length;
        const r = dosyadanTablolar(ic, `${ad} › ${icAd}`, derinlik + 1, { tipli });
        tablolar.push(...r.tablolar);
        uyarilar.push(...r.uyarilar);
      }
    } else if (buf.length > 8 && buf.readUInt32LE(0) === 0xe011cfd0) {
      for (const s of xlsOku(buf)) ekle(`${ad} › ${s.ad}`, s.satirlar, s.toplam_satir);
    } else if (buf.subarray(0, 16).toString('latin1') === 'SQLite format 3\0') {
      for (const s of sqliteOku(buf)) ekle(`${ad} › ${s.ad}`, s.satirlar, s.toplam_satir);
    } else if (uzanti === 'dbf' || ([0x03, 0x30, 0x31, 0x83, 0x8b, 0xf5].includes(buf[0]) && buf.length > 32 && buf.readUInt16LE(8) > 32 && (buf.readUInt16LE(8) - 33) % 32 === 0 && uzanti !== 'csv' && uzanti !== 'txt')) {
      ekle(ad, dbfOku(buf));
    } else {
      const metin = metneCevir(buf);
      if (uzanti === 'sql') {
        for (const t of sqlOku(metin)) {
          const [basliklar, ...satirlar] = t.satirlar;
          const tablo = veritabaniTablosu(`${ad} › ${t.ad}`, basliklar, satirlar, t.toplam_satir);
          tablolar.push(tablo);
          if (tablo.kesme_uyarisi) uyarilar.push(tablo.kesme_uyarisi);
        }
      } else if (/^\s*[[{]/.test(metin) && uzanti !== 'csv') {
        const v = JSON.parse(metin);
        const listeler = Array.isArray(v) ? [['veri', v]] : Object.entries(v).filter(([, x]) => Array.isArray(x));
        for (const [k, l] of listeler) {
          const nesneler = l.filter((x) => x && typeof x === 'object' && !Array.isArray(x));
          if (!nesneler.length) continue;
          const kolonlar = [...new Set(nesneler.flatMap((x) => Object.keys(x)))];
          ekle(`${ad} › ${k}`, [kolonlar, ...nesneler.map((x) => kolonlar.map((c) => (x[c] !== null && typeof x[c] === 'object' ? JSON.stringify(x[c]) : x[c])))]);
        }
      } else if (/<table/i.test(metin.slice(0, 200000))) {
        for (const t of htmlOku(metin)) ekle(`${ad} › ${t.ad}`, t.satirlar);
      } else if (/INSERT\s+INTO/i.test(metin.slice(0, 2000000)) && !/[;\t,]/.test(metin.split('\n')[0])) {
        for (const t of sqlOku(metin)) ekle(`${ad} › ${t.ad}`, t.satirlar, t.toplam_satir);
      } else {
        const csv = csvAyristir(metin);
        // Ayirac bulunamadiysa (her satir tek hucre) bosluklarla hizali metin olabilir
        const sabit = csv.length > 1 && csv.every((r) => r.length === 1) ? sabitGenislikSatirlari(metin) : null;
        ekle(ad, sabit || csv);
      }
    }
  } catch (err) {
    uyarilar.push(`${ad}: okunamadı (${okumaHatasiMetni(err)})`);
  }
  if (!tablolar.length && !uyarilar.length) uyarilar.push(`${ad}: içinde tablo bulunamadı`);
  return { tablolar, uyarilar };
}

module.exports = { dosyadanTablolar, okumaHatasiMetni, metneCevir, xlsOku, dbfOku, sqlOku, htmlOku, tabloYap, veritabaniTablosu, EN_FAZLA_SATIR };
