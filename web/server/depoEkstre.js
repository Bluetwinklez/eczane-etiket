// Depo (tedarikci) cari ekstresi ile Alis Faturalari karsilastirmasi.
// Ekstre CSV/TXT: baslik satirinda Tarih ve Borc/Alacak (ya da Tutar) sutunlari, varsa Belge/Fatura No.
// Depo acisindan faturamiz "borc" (eczane borclanir), odeme ve iade "alacak" olarak yazilir.
const { satirBol, sayiCoz, tarihCoz, trFold } = require('./bankaEkstre');
const { kurus, para } = require('./faturaMaliyet');
const { belgeTuruOku } = require('./faturaHareketi');
const { gecerliGun } = require('./zaman');

const BASLIK = {
  tarih: ['belge tarihi', 'fatura tarihi', 'islem tarihi', 'tarih', 'date'],
  belge: ['fatura no', 'belge no', 'evrak no', 'fis no', 'belge numarasi', 'fatura numarasi', 'belge', 'evrak', 'invoice'],
  aciklama: ['aciklama', 'islem', 'description', 'detay'],
  borc: ['borc', 'debit'],
  alacak: ['alacak', 'credit'],
  tutar: ['tutar', 'amount'],
  para: ['para birimi', 'doviz cinsi', 'currency']
};

function sutunBul(basliklar) {
  const k = basliklar.map((b) => trFold(b).replace(/[^a-z0-9 ]/g, '').trim());
  const bul = (adlar, haric = []) => {
    for (const ad of adlar) {
      const i = k.findIndex((b, j) => b === ad && !haric.includes(j));
      if (i >= 0) return i;
    }
    for (const ad of adlar) {
      const i = k.findIndex((b, j) => b.includes(ad) && !haric.includes(j));
      if (i >= 0) return i;
    }
    return -1;
  };
  const s = {};
  s.tarih = bul(BASLIK.tarih);
  s.belge = bul(BASLIK.belge, [s.tarih]);
  const bakiye = k.flatMap((b, i) => /\b(bakiye|balance)\b/.test(b) ? [i] : []);
  s.borc = bul(BASLIK.borc, bakiye);
  s.alacak = bul(BASLIK.alacak, [...bakiye, s.borc]);
  s.tutar = bul(BASLIK.tutar, [...bakiye, s.borc, s.alacak]);
  s.aciklama = bul(BASLIK.aciklama, [s.tarih, s.belge, s.borc, s.alacak, s.tutar]);
  s.para = bul(BASLIK.para);
  return s;
}

// Boşluk ve tireden arındırılmış anahtar yalnızca adayları bulmak için kullanılır.
const noMetni = (n) => String(n ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleUpperCase('tr-TR');
const noAnahtar = (n) => noMetni(n).replace(/[\s-]/g, '');

// Excel tarihleri sayi olarak gelir (1900 duzeni, 1 = 1 Ocak 1900; 25569 = 1 Ocak 1970)
function excelTarihi(n, tarih1904 = false) {
  if (!Number.isFinite(n)) return null;
  const seri = Math.floor(n) + (tarih1904 ? 1462 : 0);
  if (seri < 36526 || seri > 73050) return null;
  return new Date((seri - 25569) * 86400000).toISOString().slice(0, 10);
}
// Excel okuyucusu hucreleri metin verir: "45810" gibi bes haneli (ondalikli olabilir) sayi Excel tarihidir
const tarihHucre = (v, tarih1904) => {
  if (typeof v === 'number') return excelTarihi(v, tarih1904);
  const m = typeof v === 'string' ? /^\s*(\d{5})([.,]\d+)?\s*$/.exec(v) : null;
  return m ? excelTarihi(Number(m[0].trim().replace(',', '.')), tarih1904) : tarihCoz(v);
};
// Hucre sayi ya da metin olabilir (Excel sayiyi sayi olarak verir; CSV'de "1.234,50" metindir)
function sayiHucre(v) {
  const n = typeof v === 'number' ? v : sayiCoz(v);
  if (n === null || !Number.isSafeInteger(Math.round(n * 100))) return null;
  return para(kurus(n));
}

// Bir satiri (hucre dizisi) ekstre satirina cevirir; tarih ya da tutar yoksa null
function satirCoz(a, sutun, tarih1904) {
  const tarih = tarihHucre(a[sutun.tarih], tarih1904);
  let borc = 0;
  let alacak = 0;
  if (sutun.borc >= 0 && sutun.alacak >= 0) {
    const oku = (i) => String(a[i] ?? '').trim() ? sayiHucre(a[i]) : 0;
    borc = oku(sutun.borc);
    alacak = oku(sutun.alacak);
    if (borc === null || alacak === null) return null;
    borc = Math.abs(borc);
    alacak = Math.abs(alacak);
  } else {
    const t = sayiHucre(a[sutun.tutar]) || 0;
    if (t > 0) borc = t;
    else alacak = -t;
  }
  if (!tarih || (!borc && !alacak)) return null;
  const metin = (i) => String(a[i] ?? '').trim();
  return { tarih, belge_no: metin(sutun.belge) || null, aciklama: metin(sutun.aciklama).slice(0, 200), borc, alacak };
}

const SUTUN_YETERLI = (s) => s.tarih >= 0 && ((s.borc >= 0 && s.alacak >= 0) || s.tutar >= 0);
const EN_FAZLA_SATIR = 5000;
const SATIR_SINIRI_HATASI = 'Ekstre satır sınırını aşıyor (en fazla 5.000 işlem satırı)';
const PARA_BIRIMI_HATASI = 'Ekstre karşılaştırmasında yalnızca TL desteklenir';

// Hucre satirlarindan (metin ya da Excel) ekstre: ilk 20 satirda baslik aranir
function satirlardanEkstre(hucreSatirlari, kaynak, tarih1904 = false, kesildi = false) {
  let baslikNo = -1;
  let sutun = null;
  for (let i = 0; i < Math.min(20, hucreSatirlari.length) && baslikNo < 0; i++) {
    const adlar = hucreSatirlari[i].map((h) => (h === null || h === undefined ? '' : String(h)));
    if (adlar.filter(Boolean).length < 2) continue;
    const s = sutunBul(adlar);
    if (SUTUN_YETERLI(s)) {
      baslikNo = i;
      sutun = s;
    }
  }
  if (baslikNo < 0) return null;
  if (kesildi) return { hata: SATIR_SINIRI_HATASI };
  const sonuc = [];
  let atlanan = 0;
  for (let i = baslikNo + 1; i < hucreSatirlari.length; i++) {
    const a = hucreSatirlari[i];
    if (!a.some((h) => h !== null && h !== undefined && String(h).trim() !== '')) continue;
    const s = satirCoz(a, sutun, tarih1904);
    if (!s) {
      atlanan++;
      continue;
    }
    const birim = trFold(a[sutun.para]).trim();
    if (birim && !['tl', 'try', '₺'].includes(birim)) return { hata: PARA_BIRIMI_HATASI };
    if (sonuc.length === EN_FAZLA_SATIR) return { hata: SATIR_SINIRI_HATASI };
    sonuc.push({ ...s, kaynak: kaynak(a, i) });
  }
  return { satirlar: sonuc, atlanan };
}

const BASLIK_HATASI = 'Başlık satırı bulunamadı: "Tarih" ile "Borç" ve "Alacak" (ya da "Tutar") sütunları olmalı';

// Metin (CSV/TXT): ayirac (; sekme , |) en cok baslik bulduran olan secilir
// -> { satirlar: [{ tarih, belge_no, aciklama, borc, alacak }], atlanan } ya da { hata }
function depoEkstreAyristir(icerik, dosyaAdi = null) {
  const metin = String(icerik || '').replace(/^\uFEFF/, '');
  const satirlar = [];
  let tirnak = false;
  let bas = 0;
  let fizikselSatir = 1;
  let satirNo = 1;
  for (let i = 0; i < metin.length; i++) {
    if (metin[i] === '"') tirnak = !tirnak;
    if (metin[i] !== '\r' && metin[i] !== '\n') continue;
    if (!tirnak) satirlar.push({ satir: metin.slice(bas, i), satirNo });
    if (metin[i] === '\r' && metin[i + 1] === '\n') i++;
    fizikselSatir++;
    if (tirnak) continue;
    bas = i + 1;
    satirNo = fizikselSatir;
  }
  if (tirnak) return { hata: 'Ekstrede kapanmamış tırnak var' };
  if (bas < metin.length) satirlar.push({ satir: metin.slice(bas), satirNo });
  if (satirlar.length < 2) return { hata: 'Dosyada başlık ve en az bir satır olmalı' };
  for (const ayirac of [';', '\t', ',', '|']) {
    const r = satirlardanEkstre(satirlar.map((s) => satirBol(s.satir, ayirac)),
      (_, i) => ({ dosya_adi: dosyaAdi, satir_no: satirlar[i].satirNo, ham_satir: satirlar[i].satir }));
    if (r?.hata || r?.satirlar.length) return r;
  }
  return { hata: BASLIK_HATASI };
}

// Excel / HTML gibi dosyalardan okunan tablolar (veriOkuyucu): ekstre gibi gorunen ilk sayfa kullanilir
function depoEkstreTablolardan(tablolar, tarih1904 = false) {
  for (const t of tablolar) {
    const r = satirlardanEkstre([t.basliklar, ...t.satirlar],
      (hucreler, i) => ({ tablo: t.kaynak ?? null, tablo_satir_no: i, hucreler }), tarih1904, t.kesildi);
    if (r?.hata || r?.satirlar.length) return r;
  }
  return { hata: BASLIK_HATASI };
}

const gunFarki = (a, b) => Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000;
const trPara = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });

function gruplandir(liste, anahtar) {
  const gruplar = new Map();
  for (const oge of liste) {
    const k = anahtar(oge);
    if (k === null) continue;
    if (!gruplar.has(k)) gruplar.set(k, []);
    gruplar.get(k).push(oge);
  }
  return gruplar;
}

function ekstreTuru(s) {
  if (s.borc && s.alacak) return 'belirsiz';
  const aciklama = trFold(s.aciklama);
  if (/\biade\b/.test(aciklama)) return s.alacak ? 'iade' : 'belirsiz';
  if (/\b(odeme|havale|eft|dekont|tahsilat)\b/.test(aciklama)) return s.alacak ? 'odeme' : 'belirsiz';
  if (s.borc) return 'borc';
  return s.belge_no ? 'alacak' : 'belirsiz';
}

function sistemKaydi(belge, hareket = false) {
  const tur = hareket ? belge.hareket_turu ?? 'odeme' : belgeTuruOku(belge);
  const tutar = kurus(tur === 'fiyat_farki' ? belge.fiyat_farki_toplam ?? belge.toplam : belge.toplam);
  let isaretli = tutar;
  if (tutar !== null) {
    if (tur === 'iade' || tur === 'odeme' || belge.fiyat_farki_yonu === 'borc_azaltan') isaretli = tutar > 0n ? -tutar : tutar;
    else if (belge.fiyat_farki_yonu === 'borc_artiran') isaretli = tutar < 0n ? -tutar : tutar;
  }
  const { id, fatura_no, tarih, durum, para_birimi } = belge;
  const veri = {
    id, fatura_no, tarih, toplam: para(tur === 'fiyat_farki' ? isaretli : tutar),
    belge_tipi: belge.belge_tipi ?? tur, belge_turu: tur, durum, para_birimi
  };
  if (tur === 'fiyat_farki') veri.fiyat_farki_yonu = belge.fiyat_farki_yonu;
  return {
    tur, tutar: isaretli, no: noAnahtar(fatura_no), ettn: belge.ettn?.trim().toLowerCase(), hareket, veri,
    tarih: gecerliGun(tarih) ? tarih : null, kayitGunu: belge.kayit_gunu
  };
}

function eslesmeSonucu(s, kayit) {
  const fark = kayit.tutar - s.tutar;
  const sonuc = {
    ekstre: s.veri, [kayit.hareket ? 'hareket' : 'fatura']: kayit.veri,
    sistem_tutari: para(kayit.tutar), ekstre_tutari: para(s.tutar), fark: para(fark)
  };
  if (fark !== 0n) {
    const tutar = trPara.format(Math.abs(sonuc.fark));
    sonuc.aciklama = fark < 0n ? `Depo ekstresinde ${tutar} TL fazla borç görünüyor.`
      : `Depo ekstresinde ${tutar} TL eksik borç görünüyor.`;
  }
  return sonuc;
}

// Bir adayın hem ekstrede hem sistemde tek bir karşılığı bulunmalı. Bir satırın
// elenmesi diğer satırın aday listesini değiştirmez.
function karsilastir(ekstre, faturalar, hareketler = [], donem = null) {
  const satirlar = ekstre.map((veri) => ({
    veri, tur: ekstreTuru(veri), no: noAnahtar(veri.belge_no), tutar: kurus(veri.borc) - kurus(veri.alacak)
  }));
  const sistem = [...faturalar.map((f) => sistemKaydi(f)), ...hareketler.map((h) => sistemKaydi(h, true))]
    .filter((k) => k.tur !== 'irsaliye');
  const numaralar = gruplandir(sistem, (k) => k.no || null);
  const tutarlar = gruplandir(sistem, (k) => k.tutar);
  const mukerrer = [...gruplandir(satirlar, (s) => s.no ? JSON.stringify([
    s.veri.tarih, noMetni(s.veri.belge_no), s.veri.borc, s.veri.alacak, s.tur
  ]) : null).values()].filter((g) => g.length > 1);
  const mukerrerBizde = [...gruplandir(sistem, (k) => k.hareket ? null : k.ettn
    ? JSON.stringify(['ettn', k.ettn]) : k.no && k.tutar !== null
      ? JSON.stringify([k.no, k.veri.tarih, String(k.tutar), k.tur]) : null).values()].filter((g) => g.length > 1);
  const tekrarSatirlar = new Set(mukerrer.flat());
  const tekrarKayitlar = new Set(mukerrerBizde.flat());
  const kullanim = new Map();

  for (const s of satirlar) {
    const yakin = (k) => k.tarih && gunFarki(s.veri.tarih, k.tarih) <= 3;
    const uyumlu = (k) => {
      if (k.tutar === null || k.tutar === 0n || (k.tutar > 0n) !== (s.tutar > 0n)) return false;
      if (s.tur === 'odeme' || k.tur === 'odeme') return s.tur === k.tur;
      if (s.tur === 'iade') return k.tur === 'iade';
      return true;
    };
    const ayniNo = (numaralar.get(s.no) ?? []).filter((k) => (!k.tarih || yakin(k)) && (s.tur === 'odeme') === (k.tur === 'odeme'));
    s.adaylar = ayniNo.length ? ayniNo : (tutarlar.get(s.tutar) ?? [])
      .filter((k) => yakin(k) && uyumlu(k) && (!s.no || !k.no));
    const [aday] = s.adaylar;
    const ekstreNo = noMetni(s.veri.belge_no);
    const sistemNo = noMetni(aday?.veri.fatura_no);
    const celiskiliNo = ayniNo.length && ekstreNo !== sistemNo && ekstreNo !== s.no && sistemNo !== aday.no;
    s.baglanabilir = s.tur !== 'belirsiz' && s.adaylar.length === 1 && yakin(aday) && !celiskiliNo && uyumlu(aday);
    for (const k of s.adaylar) kullanim.set(k, (kullanim.get(k) ?? 0) + 1);
  }

  const sonuc = {
    eslesen: [], kesin_eslesen: [], farkli: [], hareket_farki: [], sadece_ekstrede: [], sadece_bizde: [],
    eksik_odeme: [], eksik_iade: [], belirsiz: [],
    mukerrer: mukerrer.map((g) => ({ satirlar: g.map((s) => s.veri) })),
    mukerrer_bizde: mukerrerBizde.map((g) => ({ faturalar: g.map((k) => k.veri) }))
  };
  let odeme = 0n;
  let odemeAdet = 0;
  for (const s of satirlar) {
    if (tekrarSatirlar.has(s)) continue;
    const [aday] = s.adaylar;
    if (s.baglanabilir && kullanim.get(aday) === 1 && !tekrarKayitlar.has(aday)) {
      const e = eslesmeSonucu(s, aday);
      if (e.fatura) sonuc.eslesen.push(e); // Mevcut fatura ekranı farkları da bu sayıya dahil eder.
      if (e.fark !== 0) (e.fatura ? sonuc.farkli : sonuc.hareket_farki).push(e);
      if (aday.veri.durum && aday.veri.durum !== 'onaylandi') {
        sonuc.belirsiz.push({ ekstre: s.veri, adaylar: [aday.veri], neden: 'onay_bekliyor' });
      } else if (e.fark === 0) {
        sonuc.kesin_eslesen.push(e);
      }
    } else if (s.adaylar.length || s.tur === 'belirsiz' || s.tur === 'alacak') {
      sonuc.belirsiz.push({ ekstre: s.veri, adaylar: s.adaylar.map((k) => k.veri) });
    } else if (s.tur === 'odeme' || s.tur === 'iade') {
      sonuc['eksik_' + s.tur].push({ eksik_taraf: 'sistem', ekstre: s.veri });
    } else {
      sonuc.sadece_ekstrede.push(s.veri);
    }
    if (s.tur === 'odeme') {
      odeme -= s.tutar;
      odemeAdet++;
    }
  }
  for (const k of sistem) {
    if (kullanim.has(k) || tekrarKayitlar.has(k)) continue;
    const gun = k.tarih ?? k.kayitGunu;
    if (donem && (gun < donem.bas || gun > donem.bit)) continue;
    if (k.tur === 'odeme' || k.tur === 'iade') {
      const alan = k.hareket ? 'hareket' : 'fatura';
      sonuc['eksik_' + k.tur].push({ eksik_taraf: 'ekstre', [alan]: k.veri });
    } else {
      sonuc.sadece_bizde.push(k.veri);
    }
  }

  return {
    ...sonuc,
    odeme: { adet: odemeAdet, toplam: para(odeme) },
    ozet: {
      ekstre_borc: para(ekstre.reduce((t, s) => t + kurus(s.borc), 0n)),
      ekstre_alacak: para(ekstre.reduce((t, s) => t + kurus(s.alacak), 0n))
    }
  };
}

module.exports = { depoEkstreAyristir, depoEkstreTablolardan, karsilastir, noAnahtar, excelTarihi, sutunBul, SUTUN_YETERLI };
