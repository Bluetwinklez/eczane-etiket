'use strict';

// Fatura paketi 24 (şartname 7, 17, 28, 34, 36): dijital fatura arşivi, gelişmiş arama,
// favori/etiket/not yönetimi ve izinli ürün-belge bağlantıları.
// Bütün sorgular oturumdaki şubeyle (sube_id) sınırlıdır; başka şubenin belgesi, sayfası
// veya özgün dosyası dönmez. Arşiv metin indeksine yazılan OCR metni hassas kişisel veriden
// (TCKN, IBAN, telefon, e-posta, kayıtlı hasta adları) arındırılır.
const { db } = require('./db');
const { sqlTurkceKucuk: sqlKucuk, sqlTurkceSira } = require('./aramaMetni');

// Aramada Türkçe harfler Türkçesiz yazılışlarıyla aynı sayılır: "ASPIRIN", "şifa" ve "sifa" aynı kaydı bulur
const YALIN = [['ı', 'i'], ['ç', 'c'], ['ğ', 'g'], ['ö', 'o'], ['ş', 's'], ['ü', 'u']];
const sqlTurkceKucuk = (alan) => YALIN.reduce((ifade, [a, b]) => `replace(${ifade}, '${a}', '${b}')`, sqlKucuk(alan));
const { metniGizle, musteriAdlari } = require('./kisiselVeriMaske');
const { yerelGun, sqlYerelGun, damgaYerelGun } = require('./zaman');
const { TUM_BELGE_TURLERI, belgeTuruOku } = require('./faturaHareketi');
const { ozgunYetkiliMi } = require('./faturaBelge');
const { olayKaydet } = require('./faturaGecmisi');

const OCR_METIN_SINIRI = 120000;
const ETIKET_ADET_SINIRI = 15;
const ETIKET_UZUNLUK_SINIRI = 40;
const NOT_UZUNLUK_SINIRI = 500;
const VARSAYILAN_LIMIT = 50;
const EN_FAZLA_LIMIT = 200;
const YAKLASAN_VADE_GUN = 7;

const BELGE_TURU_SQL = "COALESCE(f.belge_turu, f.belge_tipi, 'alis')";
const GUN_RE = /^\d{4}-\d{2}-\d{2}$/;
const YIL_RE = /^\d{4}$/;
const AY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const DURUM_SUZGECI = {
  onay_bekleyen: "f.durum IN ('bekliyor', 'okunuyor', 'okundu', 'kontrol', 'hata')",
  bekliyor: "f.durum = 'bekliyor'",
  okunuyor: "f.durum = 'okunuyor'",
  kontrol: "f.durum = 'kontrol'",
  hata: "f.durum = 'hata'",
  okundu: "f.durum = 'okundu'",
  onaylandi: "f.durum = 'onaylandi' AND f.mal_kabul_id IS NULL",
  stokta: 'f.mal_kabul_id IS NOT NULL',
  iptal: 'f.iptal_tarihi IS NOT NULL'
};

const ODEME_DURUMLARI = new Set([
  'odenmedi', 'kismen_odendi', 'odendi', 'vadesi_yaklasiyor', 'vadesi_gecti',
  'acik', 'iade', 'iptal', 'kontrol_bekliyor'
]);

const GORUNUMLER = new Set(['liste', 'yillik', 'aylik', 'tedarikci', 'kategori', 'belge_turu']);

const SIRALAMA = {
  tarih: `COALESCE(f.tarih, ${sqlYerelGun('f.olusturma')})`,
  tedarikci: sqlTurkceSira("COALESCE(f.tedarikci_ad, '')"),
  fatura_no: `${sqlTurkceKucuk("COALESCE(f.fatura_no, '')")}`,
  toplam: 'COALESCE(f.toplam, 0)',
  vade: "COALESCE(f.vade_tarihi, '9999-12-31')",
  durum: 'f.durum',
  favori: 'f.favori'
};

const y2 = (n) => Math.round(n * 100) / 100;
const tekDeger = (v) => (typeof v === 'string' ? v.trim() : '');
const trKucuk = (s) => String(s ?? '').toLocaleLowerCase('tr-TR');
const aramaKucuk = (s) => YALIN.reduce((m, [a, b]) => m.replaceAll(a, b), trKucuk(s));
const likeKacis = (s) => aramaKucuk(s).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
const likeDesen = (s) => `%${likeKacis(s)}%`;

function denetimTemizle(metin, satirKoru = false) {
  let cikti = '';
  for (let i = 0; i < metin.length; i += 1) {
    const kod = metin.charCodeAt(i);
    if (kod === 127) continue;
    if (kod < 32) {
      if (satirKoru && (kod === 9 || kod === 10 || kod === 13)) cikti += kod === 13 ? '\n' : metin[i];
      continue;
    }
    cikti += metin[i];
  }
  return cikti;
}

// Arşiv metin indeksine hassas kişisel veri (TCKN, IBAN, telefon, e-posta, kayıtlı hasta adları) yazılmaz.
function ocrMetniTemizle(metin) {
  if (typeof metin !== 'string') return null;
  const temiz = denetimTemizle(metin, true).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!temiz) return null;
  let adlar;
  try {
    adlar = musteriAdlari();
  } catch {
    adlar = new Map();
  }
  const maskeli = metniGizle(temiz.slice(0, OCR_METIN_SINIRI), adlar).trim();
  return maskeli || null;
}

function etiketleriCoz(ham) {
  if (Array.isArray(ham)) return ham.filter((e) => typeof e === 'string' && e.trim());
  if (typeof ham !== 'string' || !ham.trim()) return [];
  try {
    const d = JSON.parse(ham);
    return Array.isArray(d) ? d.filter((e) => typeof e === 'string' && e.trim()) : [];
  } catch {
    return [];
  }
}

function etiketleriNormalizeEt(girdi) {
  let liste;
  if (Array.isArray(girdi)) {
    liste = girdi;
  } else if (typeof girdi === 'string') {
    liste = girdi.split(',');
  } else {
    return { hata: 'Etiketler metin listesi olmalıdır' };
  }
  const gorulen = new Set();
  const sonuc = [];
  for (const ham of liste) {
    if (typeof ham !== 'string') return { hata: 'Her etiket metin olmalıdır' };
    const temiz = denetimTemizle(ham, false).replace(/\s+/g, ' ').trim();
    if (!temiz) continue;
    if (temiz.length > ETIKET_UZUNLUK_SINIRI) {
      return { hata: `Etiket en fazla ${ETIKET_UZUNLUK_SINIRI} karakter olabilir` };
    }
    const anahtar = trKucuk(temiz);
    if (gorulen.has(anahtar)) continue;
    gorulen.add(anahtar);
    sonuc.push(temiz);
    if (sonuc.length > ETIKET_ADET_SINIRI) {
      return { hata: `Bir faturaya en fazla ${ETIKET_ADET_SINIRI} etiket eklenebilir` };
    }
  }
  return { etiketler: sonuc };
}

function gunEkle(gun, delta) {
  const t = new Date(`${gun}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + delta);
  return t.toISOString().slice(0, 10);
}

// Tek seferde toplu ödeme durumu hesabı (N+1 sorgu yok, şube kapsamlı)
function odemeDurumlariToplu(subeId, faturalar) {
  const harita = new Map();
  if (!faturalar.length) return harita;
  const bugun = yerelGun();
  const yaklasanSinir = gunEkle(bugun, YAKLASAN_VADE_GUN);
  const faturaIds = faturalar.map((f) => f.id);
  const yerler = faturaIds.map(() => '?').join(',');
  const mkIds = [...new Set(faturalar.map((f) => f.mal_kabul_id).filter(Boolean))];
  const thIds = [...new Set(faturalar.map((f) => f.tedarikci_hareket_id).filter(Boolean))];

  // Faturaya bağlı cari borç hareketleri: mal kabul üzerinden veya doğrudan tedarikci_hareket_id / fatura_id ile
  const bagKosul = [`mk.fatura_id IN (${yerler})`, `h.fatura_id IN (${yerler})`];
  const bagParam = [subeId, ...faturaIds, ...faturaIds];
  if (mkIds.length) {
    bagKosul.push(`h.mal_kabul_id IN (${mkIds.map(() => '?').join(',')})`);
    bagParam.push(...mkIds);
  }
  if (thIds.length) {
    bagKosul.push(`h.id IN (${thIds.map(() => '?').join(',')})`);
    bagParam.push(...thIds);
  }
  const hareketler = db.prepare(`
    SELECT h.id, h.tedarikci_id, h.tutar, h.vade_tarihi, h.mal_kabul_id, h.fatura_id, mk.fatura_id AS mk_fatura_id
    FROM tedarikci_hareketleri h
    LEFT JOIN mal_kabulleri mk ON mk.id = h.mal_kabul_id AND mk.sube_id = h.sube_id
    WHERE h.sube_id = ? AND h.tip = 'fatura' AND h.ters_hareket_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri r WHERE r.ters_hareket_id = h.id)
      AND (${bagKosul.join(' OR ')})
    ORDER BY h.id
  `).all(...bagParam);

  // Her tedarikçinin açık faturalarını yalnızca bir kez hesapla
  const acikHarita = new Map();
  const tedarikciIds = [...new Set(hareketler.map((h) => h.tedarikci_id).filter(Boolean))];
  if (tedarikciIds.length) {
    const { acikFaturalar } = require('./routes/tedarikciler');
    for (const tid of tedarikciIds) {
      for (const h of acikFaturalar(tid, subeId)) acikHarita.set(h.id, h.kalan);
    }
  }

  const faturayaGoreHareket = new Map();
  const mkFaturaEsle = new Map();
  const thFaturaEsle = new Map();
  for (const f of faturalar) {
    if (f.mal_kabul_id) mkFaturaEsle.set(f.mal_kabul_id, f.id);
    if (f.tedarikci_hareket_id) thFaturaEsle.set(f.tedarikci_hareket_id, f.id);
  }
  for (const h of hareketler) {
    const hedefIds = new Set();
    if (h.fatura_id) hedefIds.add(h.fatura_id);
    if (h.mk_fatura_id) hedefIds.add(h.mk_fatura_id);
    if (h.mal_kabul_id && mkFaturaEsle.has(h.mal_kabul_id)) hedefIds.add(mkFaturaEsle.get(h.mal_kabul_id));
    if (thFaturaEsle.has(h.id)) hedefIds.add(thFaturaEsle.get(h.id));
    for (const fid of hedefIds) {
      if (!faturayaGoreHareket.has(fid)) faturayaGoreHareket.set(fid, []);
      const liste = faturayaGoreHareket.get(fid);
      if (!liste.some((x) => x.id === h.id)) liste.push(h);
    }
  }

  for (const f of faturalar) {
    const tur = belgeTuruOku(f);
    if (f.iptal_tarihi) {
      harita.set(f.id, { durum: 'iptal', tutar: f.toplam ?? null, kalan: 0, vade_tarihi: f.vade_tarihi || null, tedarikci_id: null });
      continue;
    }
    if (tur === 'iade') {
      harita.set(f.id, { durum: 'iade', tutar: f.toplam ?? null, kalan: 0, vade_tarihi: f.vade_tarihi || null, tedarikci_id: null });
      continue;
    }
    const bagli = faturayaGoreHareket.get(f.id) || [];
    if (bagli.length) {
      const tutar = y2(bagli.reduce((t, h) => t + (Number(h.tutar) || 0), 0));
      const kalan = y2(bagli.reduce((t, h) => t + (acikHarita.get(h.id) || 0), 0));
      const vade = (kalan > 0.005 ? bagli.filter((h) => (acikHarita.get(h.id) || 0) > 0.005) : bagli)
        .map((h) => h.vade_tarihi).filter(Boolean).sort()[0] || f.vade_tarihi || null;
      let durum;
      if (kalan <= 0.005) durum = 'odendi';
      else if (vade && vade < bugun) durum = 'vadesi_gecti';
      else if (kalan < tutar - 0.005) durum = 'kismen_odendi';
      else if (vade && vade >= bugun && vade <= yaklasanSinir) durum = 'vadesi_yaklasiyor';
      else durum = 'odenmedi';
      harita.set(f.id, { durum, tutar, kalan, vade_tarihi: vade, tedarikci_id: bagli[0].tedarikci_id });
      continue;
    }
    const vade = f.vade_tarihi || null;
    if (['bekliyor', 'okunuyor', 'kontrol', 'hata'].includes(f.durum)) {
      harita.set(f.id, { durum: 'kontrol_bekliyor', tutar: f.toplam ?? null, kalan: f.toplam ?? null, vade_tarihi: vade, tedarikci_id: null });
      continue;
    }
    let durum = 'odenmedi';
    if (vade && vade < bugun) durum = 'vadesi_gecti';
    else if (vade && vade >= bugun && vade <= yaklasanSinir) durum = 'vadesi_yaklasiyor';
    harita.set(f.id, { durum, tutar: f.toplam ?? null, kalan: f.toplam ?? null, vade_tarihi: vade, tedarikci_id: null });
  }
  return harita;
}

function odemeDurumuUygunMu(durum, filtre) {
  if (!filtre) return true;
  if (filtre === 'acik') return ['odenmedi', 'kismen_odendi', 'vadesi_yaklasiyor', 'vadesi_gecti'].includes(durum);
  return durum === filtre;
}

function sayiFiltreOku(ham, ad) {
  const s = tekDeger(ham);
  if (!s) return { deger: null };
  const n = Number(s.replace(',', '.'));
  if (!Number.isFinite(n) || n < -1e12 || n > 1e12) return { hata: `${ad} geçerli bir sayı olmalıdır` };
  return { deger: n };
}

function sayfaBaglantilari(faturaId, sayfaSayisi, izinli) {
  if (!izinli || !sayfaSayisi || sayfaSayisi < 1) return [];
  const liste = [];
  for (let i = 1; i <= sayfaSayisi; i += 1) {
    liste.push({ sayfa: i, url: `/api/faturalar/${faturaId}/sayfa/${i}` });
  }
  return liste;
}

function ozgunBelgeleriToplu(subeId, faturaIds, izinli) {
  const harita = new Map();
  if (!faturaIds.length) return harita;
  const yerler = faturaIds.map(() => '?').join(',');
  const satirlar = db.prepare(`
    SELECT id, fatura_id, ad, uzanti, boyut, sha256, sayfa_sayisi, metin_durumu, okuma_yolu, olusturma
    FROM fatura_ozgun_belgeleri
    WHERE sube_id = ? AND fatura_id IN (${yerler})
    ORDER BY id
  `).all(subeId, ...faturaIds);
  for (const b of satirlar) {
    if (!harita.has(b.fatura_id)) harita.set(b.fatura_id, []);
    harita.get(b.fatura_id).push({
      id: b.id,
      ad: b.ad,
      uzanti: b.uzanti,
      boyut: b.boyut,
      sayfa_sayisi: b.sayfa_sayisi,
      metin_durumu: b.metin_durumu,
      okuma_yolu: b.okuma_yolu,
      izinli,
      indir_url: izinli ? `/api/faturalar/${b.fatura_id}/ozgun/${b.id}` : null
    });
  }
  return harita;
}

function kalemBaglantilariToplu(faturaIds) {
  const harita = new Map();
  if (!faturaIds.length) return harita;
  const yerler = faturaIds.map(() => '?').join(',');
  const satirlar = db.prepare(`
    SELECT k.id, k.fatura_id, k.sira, k.urun_adi, k.barkod, k.urun_kodu, k.parti_no, k.skt,
           k.miktar, k.mf, k.birim_fiyat, k.tutar, k.ilac_id, i.ad AS ilac_adi, i.kategori
    FROM fatura_kalemleri k
    LEFT JOIN ilaclar i ON i.id = k.ilac_id
    WHERE k.fatura_id IN (${yerler})
    ORDER BY k.fatura_id, k.sira
  `).all(...faturaIds);
  for (const k of satirlar) {
    if (!harita.has(k.fatura_id)) harita.set(k.fatura_id, []);
    harita.get(k.fatura_id).push({
      kalem_id: k.id,
      sira: k.sira,
      ilac_id: k.ilac_id ?? null,
      urun_adi: k.urun_adi,
      ilac_adi: k.ilac_adi || null,
      kategori: k.kategori || null,
      barkod: k.barkod || null,
      urun_kodu: k.urun_kodu || null,
      parti_no: k.parti_no || null,
      skt: k.skt || null,
      miktar: k.miktar,
      mf: k.mf,
      birim_fiyat: k.birim_fiyat,
      tutar: k.tutar,
      urun_url: k.ilac_id ? `#stok?ilac=${k.ilac_id}` : null,
      belgeler_url: k.ilac_id ? `/api/faturalar/arsiv/urun/${k.ilac_id}` : null,
      fiyat_gecmisi_url: k.ilac_id ? `/api/faturalar/alis-gecmisi/urun/${k.ilac_id}` : null
    });
  }
  return harita;
}

function gruplariHesapla(gorunum, satirlar, kalemHarita) {
  if (gorunum === 'liste') return [];
  const harita = new Map();
  const ekle = (anahtar, etiket, f) => {
    if (!harita.has(anahtar)) harita.set(anahtar, { anahtar, etiket, adet: 0, toplam: 0, para: new Map(), fatura_ids: [] });
    const g = harita.get(anahtar);
    g.adet += 1;
    // Farklı para birimleri toplanmaz: "toplam" yalnız TL'dir, her biri "toplamlar"da ayrı durur
    if (Number.isFinite(f.toplam)) {
      const kod = f.para_birimi || 'TRY';
      g.para.set(kod, y2((g.para.get(kod) || 0) + f.toplam));
      if (kod === 'TRY') g.toplam = g.para.get(kod);
    }
    if (g.fatura_ids.length < 50) g.fatura_ids.push(f.id);
  };
  for (const f of satirlar) {
    const gun = f.tarih || damgaYerelGun(f.olusturma);
    if (gorunum === 'yillik') {
      const yil = gun.slice(0, 4) || 'Tarihsiz';
      ekle(yil, yil, f);
    } else if (gorunum === 'aylik') {
      const ay = gun.slice(0, 7) || 'Tarihsiz';
      ekle(ay, ay, f);
    } else if (gorunum === 'tedarikci') {
      const ad = f.tedarikci_ad || 'Tedarikçisiz';
      ekle(trKucuk(ad), ad, f);
    } else if (gorunum === 'belge_turu') {
      const tur = belgeTuruOku(f);
      ekle(tur, tur, f);
    } else if (gorunum === 'kategori') {
      const kalemler = kalemHarita.get(f.id) || [];
      const kategoriler = [...new Set(kalemler.map((k) => k.kategori).filter(Boolean))];
      if (!kategoriler.length) ekle('kategorisiz', 'Kategorisiz', f);
      else for (const kat of kategoriler) ekle(trKucuk(kat), kat, f);
    }
  }
  return [...harita.values()].map(({ para, ...g }) => ({
    ...g, toplamlar: [...para].sort(([a], [b]) => (a !== 'TRY') - (b !== 'TRY') || a.localeCompare(b)).map(([para_birimi, toplam]) => ({ para_birimi, toplam }))
  })).sort((a, b) => {
    if (gorunum === 'yillik' || gorunum === 'aylik') return b.anahtar.localeCompare(a.anahtar);
    return b.adet - a.adet || a.etiket.localeCompare(b.etiket, 'tr');
  });
}

function etiketOzeti(subeId) {
  const satirlar = db.prepare("SELECT etiketler FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL AND etiketler <> '[]'").all(subeId);
  const sayim = new Map();
  for (const s of satirlar) {
    for (const e of etiketleriCoz(s.etiketler)) {
      const k = trKucuk(e);
      const mevcut = sayim.get(k);
      if (mevcut) mevcut.adet += 1;
      else sayim.set(k, { etiket: e, adet: 1 });
    }
  }
  return [...sayim.values()].sort((a, b) => b.adet - a.adet || a.etiket.localeCompare(b.etiket, 'tr')).slice(0, 40);
}

function arsivAra({ subeId, user, query = {} }) {
  const tMin = sayiFiltreOku(query.tutar_min, 'En düşük tutar');
  if (tMin.hata) return { hata: tMin.hata, status: 400 };
  const tMax = sayiFiltreOku(query.tutar_max, 'En yüksek tutar');
  if (tMax.hata) return { hata: tMax.hata, status: 400 };
  if (tMin.deger !== null && tMax.deger !== null && tMin.deger > tMax.deger) {
    return { hata: 'En düşük tutar, en yüksek tutardan büyük olamaz', status: 400 };
  }
  const odemeFiltre = tekDeger(query.odeme_durumu);
  if (odemeFiltre && !ODEME_DURUMLARI.has(odemeFiltre)) {
    return { hata: 'Geçersiz ödeme durumu filtresi', status: 400 };
  }
  const gorunumHam = tekDeger(query.gorunum) || 'liste';
  if (!GORUNUMLER.has(gorunumHam)) return { hata: 'Geçersiz arşiv görünümü', status: 400 };

  const kosul = ['f.sube_id = ?'];
  const p = [subeId];
  const tarihAlani = `COALESCE(f.tarih, ${sqlYerelGun('f.olusturma')})`;

  const bas = tekDeger(query.bas);
  const bit = tekDeger(query.bit);
  if (bas && !GUN_RE.test(bas)) return { hata: 'Başlangıç tarihi YYYY-AA-GG biçiminde olmalı', status: 400 };
  if (bit && !GUN_RE.test(bit)) return { hata: 'Bitiş tarihi YYYY-AA-GG biçiminde olmalı', status: 400 };
  if (bas) { kosul.push(`${tarihAlani} >= ?`); p.push(bas); }
  if (bit) { kosul.push(`${tarihAlani} <= ?`); p.push(bit); }

  const yil = tekDeger(query.yil);
  if (yil) {
    if (!YIL_RE.test(yil)) return { hata: 'Yıl YYYY biçiminde olmalı', status: 400 };
    kosul.push(`${tarihAlani} >= ? AND ${tarihAlani} <= ?`);
    p.push(`${yil}-01-01`, `${yil}-12-31`);
  }
  const ay = tekDeger(query.ay);
  if (ay) {
    if (!AY_RE.test(ay)) return { hata: 'Ay YYYY-AA biçiminde olmalı', status: 400 };
    kosul.push(`${tarihAlani} >= ? AND ${tarihAlani} <= ?`);
    p.push(`${ay}-01`, `${ay}-31`);
  }

  const vadeBas = tekDeger(query.vade_bas);
  const vadeBit = tekDeger(query.vade_bit);
  if (vadeBas && !GUN_RE.test(vadeBas)) return { hata: 'Vade başlangıç tarihi YYYY-AA-GG biçiminde olmalı', status: 400 };
  if (vadeBit && !GUN_RE.test(vadeBit)) return { hata: 'Vade bitiş tarihi YYYY-AA-GG biçiminde olmalı', status: 400 };
  if (vadeBas) { kosul.push('f.vade_tarihi >= ?'); p.push(vadeBas); }
  if (vadeBit) { kosul.push('f.vade_tarihi <= ?'); p.push(vadeBit); }

  if (tMin.deger !== null) { kosul.push('f.toplam >= ?'); p.push(tMin.deger); }
  if (tMax.deger !== null) { kosul.push('f.toplam <= ?'); p.push(tMax.deger); }

  const durum = tekDeger(query.durum);
  if (durum && Object.hasOwn(DURUM_SUZGECI, durum)) kosul.push(DURUM_SUZGECI[durum]);
  if (durum !== 'iptal' && odemeFiltre !== 'iptal' && tekDeger(query.iptaller) !== '1') {
    kosul.push('f.iptal_tarihi IS NULL');
  }

  const tip = tekDeger(query.belge_turu) || tekDeger(query.tip);
  if (tip && TUM_BELGE_TURLERI.includes(tip)) {
    kosul.push(`${BELGE_TURU_SQL} = ?`);
    p.push(tip);
  }

  const favori = tekDeger(query.favori);
  if (favori === '1' || favori === 'true') kosul.push('f.favori = 1');

  const faturaNo = tekDeger(query.fatura_no).slice(0, 80);
  if (faturaNo) {
    kosul.push(`${sqlTurkceKucuk("COALESCE(f.fatura_no, '')")} LIKE ? ESCAPE '\\'`);
    p.push(likeDesen(faturaNo));
  }

  const tedarikci = tekDeger(query.tedarikci).slice(0, 200);
  if (tedarikci) {
    const desen = likeDesen(tedarikci);
    kosul.push(`(${sqlTurkceKucuk("COALESCE(f.tedarikci_ad, '')")} LIKE ? ESCAPE '\\' OR ${sqlTurkceKucuk("COALESCE(f.tedarikci_vkn, '')")} LIKE ? ESCAPE '\\')`);
    p.push(desen, desen);
  }

  const vkn = tekDeger(query.vkn).slice(0, 20);
  if (vkn) {
    kosul.push(`${sqlTurkceKucuk("COALESCE(f.tedarikci_vkn, '')")} LIKE ? ESCAPE '\\'`);
    p.push(likeDesen(vkn));
  }

  const notArama = tekDeger(query.not).slice(0, 150);
  if (notArama) {
    kosul.push(`${sqlTurkceKucuk("COALESCE(f.notlar, '')")} LIKE ? ESCAPE '\\'`);
    p.push(likeDesen(notArama));
  }

  const etiketArama = tekDeger(query.etiket).slice(0, ETIKET_UZUNLUK_SINIRI);
  if (etiketArama) {
    kosul.push(`EXISTS (SELECT 1 FROM json_each(f.etiketler) e WHERE ${sqlTurkceKucuk('e.value')} = ?)`);
    p.push(aramaKucuk(etiketArama));
  }

  const barkod = tekDeger(query.barkod).slice(0, 60);
  if (barkod) {
    kosul.push(`EXISTS (SELECT 1 FROM fatura_kalemleri k WHERE k.fatura_id = f.id AND k.barkod LIKE ? ESCAPE '\\')`);
    p.push(likeDesen(barkod));
  }

  const urunKodu = tekDeger(query.urun_kodu).slice(0, 80);
  if (urunKodu) {
    const desen = likeDesen(urunKodu);
    kosul.push(`(EXISTS (SELECT 1 FROM fatura_kalemleri k WHERE k.fatura_id = f.id AND ${sqlTurkceKucuk("COALESCE(k.urun_kodu, '')")} LIKE ? ESCAPE '\\')
      OR EXISTS (SELECT 1 FROM fatura_kalemleri k JOIN fatura_urun_hafizasi h ON h.ilac_id = k.ilac_id AND h.sube_id = f.sube_id
        WHERE k.fatura_id = f.id AND ${sqlTurkceKucuk('h.urun_anahtar')} LIKE ? ESCAPE '\\'))`);
    p.push(desen, likeDesen(`kod:${urunKodu}`));
  }

  const parti = (tekDeger(query.parti_no) || tekDeger(query.lot)).slice(0, 80);
  if (parti) {
    const desen = likeDesen(parti);
    kosul.push(`(EXISTS (SELECT 1 FROM fatura_kalemleri k WHERE k.fatura_id = f.id AND ${sqlTurkceKucuk("COALESCE(k.parti_no, '')")} LIKE ? ESCAPE '\\')
      OR EXISTS (SELECT 1 FROM mal_kabulleri m JOIN mal_kabul_kalemleri mk ON mk.mal_kabul_id = m.id
        WHERE m.sube_id = f.sube_id AND (m.fatura_id = f.id OR m.id = f.mal_kabul_id)
          AND ${sqlTurkceKucuk("COALESCE(mk.parti_no, '')")} LIKE ? ESCAPE '\\'))`);
    p.push(desen, desen);
  }

  const urun = tekDeger(query.urun).slice(0, 120);
  if (urun) {
    const desen = likeDesen(urun);
    kosul.push(`EXISTS (SELECT 1 FROM fatura_kalemleri k LEFT JOIN ilaclar i ON i.id = k.ilac_id
      WHERE k.fatura_id = f.id AND (
        ${sqlTurkceKucuk('k.urun_adi')} LIKE ? ESCAPE '\\'
        OR ${sqlTurkceKucuk("COALESCE(k.barkod, '')")} LIKE ? ESCAPE '\\'
        OR ${sqlTurkceKucuk("COALESCE(k.urun_kodu, '')")} LIKE ? ESCAPE '\\'
        OR ${sqlTurkceKucuk("COALESCE(i.ad, '')")} LIKE ? ESCAPE '\\'
      ))`);
    p.push(desen, desen, desen, desen);
  }

  const kategori = tekDeger(query.kategori).slice(0, 100);
  if (kategori) {
    kosul.push(`EXISTS (SELECT 1 FROM fatura_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id
      WHERE k.fatura_id = f.id AND ${sqlTurkceKucuk("COALESCE(i.kategori, '')")} LIKE ? ESCAPE '\\')`);
    p.push(likeDesen(kategori));
  }

  const ilacIdHam = tekDeger(query.ilac_id);
  if (ilacIdHam) {
    const ilacId = Number(ilacIdHam);
    if (!Number.isSafeInteger(ilacId) || ilacId <= 0) return { hata: 'Geçersiz ürün kimliği', status: 400 };
    kosul.push('EXISTS (SELECT 1 FROM fatura_kalemleri k WHERE k.fatura_id = f.id AND k.ilac_id = ?)');
    p.push(ilacId);
  }

  const ocr = (tekDeger(query.ocr) || tekDeger(query.icerik)).slice(0, 150);
  const q = tekDeger(query.q).slice(0, 150);
  if (ocr || q) {
    const adlar = musteriAdlari();
    db.function('arsiv_metin_maskele', { deterministic: true }, (metin) => metniGizle(metin, adlar));
  }
  const maskeliMetin = (alan) => sqlTurkceKucuk(`arsiv_metin_maskele(COALESCE(${alan}, ''))`);
  if (ocr) {
    const desen = likeDesen(ocr);
    kosul.push(`(${maskeliMetin('f.ocr_metin')} LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM fatura_ozgun_belgeleri ob WHERE ob.fatura_id = f.id AND ob.sube_id = f.sube_id
        AND (${maskeliMetin('ob.metin_katmani')} LIKE ? ESCAPE '\\' OR ${maskeliMetin('ob.ad')} LIKE ? ESCAPE '\\'))
      OR EXISTS (SELECT 1 FROM fatura_alan_kaynaklari ak WHERE ak.fatura_id = f.id
        AND ${maskeliMetin('ak.orijinal_metin')} LIKE ? ESCAPE '\\'))`);
    p.push(desen, desen, desen, desen);
  }

  if (q) {
    const desen = likeDesen(q);
    kosul.push(`(
      ${sqlTurkceKucuk("COALESCE(f.fatura_no, '')")} LIKE ? ESCAPE '\\'
      OR ${sqlTurkceKucuk("COALESCE(f.tedarikci_ad, '')")} LIKE ? ESCAPE '\\'
      OR ${sqlTurkceKucuk("COALESCE(f.tedarikci_vkn, '')")} LIKE ? ESCAPE '\\'
      OR ${sqlTurkceKucuk("COALESCE(f.ettn, '')")} LIKE ? ESCAPE '\\'
      OR ${sqlTurkceKucuk("COALESCE(f.notlar, '')")} LIKE ? ESCAPE '\\'
      OR ${maskeliMetin('f.ocr_metin')} LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM json_each(f.etiketler) e WHERE ${sqlTurkceKucuk('e.value')} LIKE ? ESCAPE '\\')
      OR EXISTS (SELECT 1 FROM fatura_kalemleri k LEFT JOIN ilaclar i ON i.id = k.ilac_id
        WHERE k.fatura_id = f.id AND (
          ${sqlTurkceKucuk('k.urun_adi')} LIKE ? ESCAPE '\\'
          OR ${sqlTurkceKucuk("COALESCE(k.barkod, '')")} LIKE ? ESCAPE '\\'
          OR ${sqlTurkceKucuk("COALESCE(k.urun_kodu, '')")} LIKE ? ESCAPE '\\'
          OR ${sqlTurkceKucuk("COALESCE(k.parti_no, '')")} LIKE ? ESCAPE '\\'
          OR ${sqlTurkceKucuk("COALESCE(i.ad, '')")} LIKE ? ESCAPE '\\'
          OR ${sqlTurkceKucuk("COALESCE(i.kategori, '')")} LIKE ? ESCAPE '\\'
        ))
      OR EXISTS (SELECT 1 FROM mal_kabulleri m JOIN mal_kabul_kalemleri mk ON mk.mal_kabul_id = m.id
        WHERE m.sube_id = f.sube_id AND (m.fatura_id = f.id OR m.id = f.mal_kabul_id)
          AND ${sqlTurkceKucuk("COALESCE(mk.parti_no, '')")} LIKE ? ESCAPE '\\')
      OR EXISTS (SELECT 1 FROM fatura_ozgun_belgeleri ob WHERE ob.fatura_id = f.id AND ob.sube_id = f.sube_id
        AND (${maskeliMetin('ob.metin_katmani')} LIKE ? ESCAPE '\\' OR ${maskeliMetin('ob.ad')} LIKE ? ESCAPE '\\'))
      OR EXISTS (SELECT 1 FROM fatura_alan_kaynaklari ak WHERE ak.fatura_id = f.id
        AND ${maskeliMetin('ak.orijinal_metin')} LIKE ? ESCAPE '\\')
    )`);
    for (let i = 0; i < 17; i += 1) p.push(desen);
  }

  const alan = Object.hasOwn(SIRALAMA, tekDeger(query.sirala)) ? tekDeger(query.sirala) : 'tarih';
  const yon = tekDeger(query.yon) === 'artan' ? 'ASC' : 'DESC';
  const orderBy = `${SIRALAMA[alan]} ${yon}, f.id ${yon}`;

  const sayfaHam = Number(tekDeger(query.sayfa));
  const sayfa = Number.isInteger(sayfaHam) && sayfaHam >= 1 && sayfaHam <= 10000 ? sayfaHam : 1;
  const limitHam = Number(tekDeger(query.limit));
  const limit = Number.isInteger(limitHam) && limitHam >= 1 && limitHam <= EN_FAZLA_LIMIT ? limitHam : VARSAYILAN_LIMIT;
  const where = kosul.join(' AND ');

  const secimSql = `
    SELECT f.id, f.sube_id, f.kaynak, f.okuyan, f.durum, f.revizyon, f.iptal_tarihi, f.iptal_nedeni,
           f.mal_kabul_id, f.tedarikci_hareket_id, f.ters_islem_hareket_id, f.siparis_id,
           f.belge_tipi, ${BELGE_TURU_SQL} AS belge_turu, f.tedarikci_ad, f.tedarikci_vkn,
           f.fatura_no, f.ettn, f.tarih, f.vade_tarihi, f.kdv_haric, f.kdv, f.toplam, f.para_birimi,
           f.sayfa_sayisi, f.notlar, f.favori, f.etiketler, f.olusturma,
           CASE WHEN f.ocr_metin IS NOT NULL AND f.ocr_metin <> '' THEN 1 ELSE 0 END AS ocr_var
    FROM faturalar f
    WHERE ${where}
    ORDER BY ${orderBy}
  `;

  let toplam;
  let sayfaSatirlari;
  let tumAdaylar = null;
  let odemeHarita = null;
  if (odemeFiltre || gorunumHam !== 'liste') {
    // Ödeme durumu veya arşiv gruplaması gerekiyorsa adayları şube kapsamında çekip filtrele/grupla
    tumAdaylar = db.prepare(`${secimSql} LIMIT 2000`).all(...p);
    if (odemeFiltre) {
      odemeHarita = odemeDurumlariToplu(subeId, tumAdaylar);
      tumAdaylar = tumAdaylar.filter((f) => odemeDurumuUygunMu(odemeHarita.get(f.id)?.durum, odemeFiltre));
    }
    toplam = tumAdaylar.length;
    sayfaSatirlari = tumAdaylar.slice((sayfa - 1) * limit, sayfa * limit);
  } else {
    toplam = db.prepare(`SELECT COUNT(*) AS n FROM faturalar f WHERE ${where}`).get(...p).n;
    sayfaSatirlari = db.prepare(`${secimSql} LIMIT ? OFFSET ?`).all(...p, limit, (sayfa - 1) * limit);
  }

  const izinli = ozgunYetkiliMi(user, 'indir');
  odemeHarita ??= odemeDurumlariToplu(subeId, sayfaSatirlari);
  const sayfaIds = sayfaSatirlari.map((f) => f.id);
  const ozgunHarita = ozgunBelgeleriToplu(subeId, sayfaIds, izinli);
  const kalemHarita = kalemBaglantilariToplu(sayfaIds);

  let gruplar = [];
  if (gorunumHam !== 'liste' && tumAdaylar) {
    const grupKalemHarita = gorunumHam === 'kategori' ? kalemBaglantilariToplu(tumAdaylar.map((f) => f.id)) : kalemHarita;
    gruplar = gruplariHesapla(gorunumHam, tumAdaylar, grupKalemHarita);
  }

  const kayitlar = sayfaSatirlari.map((f) => {
    const odeme = odemeHarita.get(f.id) || { durum: 'odenmedi', kalan: f.toplam ?? null, tutar: f.toplam ?? null, vade_tarihi: f.vade_tarihi || null };
    const kalemler = kalemHarita.get(f.id) || [];
    const ozgunler = ozgunHarita.get(f.id) || [];
    return {
      id: f.id,
      kaynak: f.kaynak,
      okuyan: f.okuyan,
      durum: f.durum,
      revizyon: f.revizyon,
      iptal_tarihi: f.iptal_tarihi,
      mal_kabul_id: f.mal_kabul_id,
      belge_turu: f.belge_turu,
      tedarikci_ad: f.tedarikci_ad,
      tedarikci_vkn: f.tedarikci_vkn,
      fatura_no: f.fatura_no,
      tarih: f.tarih,
      vade_tarihi: odeme.vade_tarihi || f.vade_tarihi,
      kdv_haric: f.kdv_haric,
      kdv: f.kdv,
      toplam: f.toplam,
      para_birimi: f.para_birimi,
      sayfa_sayisi: f.sayfa_sayisi,
      notlar: f.notlar || '',
      favori: Boolean(f.favori),
      etiketler: etiketleriCoz(f.etiketler),
      ocr_var: Boolean(f.ocr_var),
      olusturma: f.olusturma,
      odeme_durumu: odeme.durum,
      kalan_borc: odeme.kalan,
      kalem_sayisi: kalemler.length,
      fatura_url: `#faturalar?fatura=${f.id}`,
      api_url: `/api/faturalar/${f.id}`,
      belge_izni: izinli,
      sayfalar: sayfaBaglantilari(f.id, f.sayfa_sayisi, izinli),
      ozgun_belgeler: ozgunler,
      urun_baglantilari: kalemler.slice(0, 20)
    };
  });

  return {
    gorunum: gorunumHam,
    toplam,
    sayfa,
    limit,
    toplam_sayfa: Math.max(1, Math.ceil(toplam / limit)),
    belge_izni: izinli,
    kayitlar,
    gruplar,
    etiketler_ozet: etiketOzeti(subeId)
  };
}

// Ürün kartından ilgili ürünün geçmiş faturalarını ve izinli belge bağlantılarını döndürür.
function urunBelgeleri({ subeId, user, ilacId, query = {} }) {
  if (!Number.isSafeInteger(ilacId) || ilacId <= 0) return { hata: 'Geçersiz ürün kimliği', status: 400 };
  const urun = db.prepare('SELECT id, ad, barkod, kategori FROM ilaclar WHERE id = ?').get(ilacId);
  if (!urun) return { hata: 'Ürün bulunamadı', status: 404 };

  const kosul = ['f.sube_id = ?', 'k.ilac_id = ?'];
  const p = [subeId, ilacId];
  if (tekDeger(query.iptaller) !== '1') kosul.push('f.iptal_tarihi IS NULL');
  const bas = tekDeger(query.bas);
  const bit = tekDeger(query.bit);
  if (bas && !GUN_RE.test(bas)) return { hata: 'Başlangıç tarihi YYYY-AA-GG biçiminde olmalı', status: 400 };
  if (bit && !GUN_RE.test(bit)) return { hata: 'Bitiş tarihi YYYY-AA-GG biçiminde olmalı', status: 400 };
  if (bas) { kosul.push(`COALESCE(f.tarih, ${sqlYerelGun('f.olusturma')}) >= ?`); p.push(bas); }
  if (bit) { kosul.push(`COALESCE(f.tarih, ${sqlYerelGun('f.olusturma')}) <= ?`); p.push(bit); }
  const parti = (tekDeger(query.parti_no) || tekDeger(query.lot)).slice(0, 80);
  if (parti) {
    kosul.push(`${sqlTurkceKucuk("COALESCE(k.parti_no, '')")} LIKE ? ESCAPE '\\'`);
    p.push(likeDesen(parti));
  }
  const limitHam = Number(tekDeger(query.limit));
  const limit = Number.isInteger(limitHam) && limitHam >= 1 && limitHam <= EN_FAZLA_LIMIT ? limitHam : VARSAYILAN_LIMIT;

  const satirlar = db.prepare(`
    SELECT f.id AS fatura_id, f.sube_id, f.fatura_no, f.tarih, f.vade_tarihi, f.tedarikci_ad, f.tedarikci_vkn,
           f.durum, f.iptal_tarihi, f.mal_kabul_id, f.tedarikci_hareket_id, f.belge_tipi,
           ${BELGE_TURU_SQL} AS belge_turu, f.para_birimi, f.toplam AS fatura_toplam, f.sayfa_sayisi,
           f.notlar, f.favori, f.etiketler, f.olusturma,
           k.id AS kalem_id, k.sira, k.urun_adi, k.barkod, k.urun_kodu, k.parti_no, k.skt,
           k.miktar, k.mf, k.birim_fiyat, k.iskonto_orani, k.kdv_orani, k.tutar
    FROM fatura_kalemleri k
    JOIN faturalar f ON f.id = k.fatura_id
    WHERE ${kosul.join(' AND ')}
    ORDER BY COALESCE(f.tarih, ${sqlYerelGun('f.olusturma')}) DESC, f.id DESC, k.sira ASC
    LIMIT ?
  `).all(...p, limit);

  const izinli = ozgunYetkiliMi(user, 'indir');
  const faturaIds = [...new Set(satirlar.map((s) => s.fatura_id))];
  const ozgunHarita = ozgunBelgeleriToplu(subeId, faturaIds, izinli);

  return {
    urun,
    belge_izni: izinli,
    toplam: satirlar.length,
    fiyat_gecmisi_url: `/api/faturalar/alis-gecmisi/urun/${urun.id}`,
    belgeler: satirlar.map((s) => ({
      fatura_id: s.fatura_id,
      kalem_id: s.kalem_id,
      sira: s.sira,
      fatura_no: s.fatura_no,
      tarih: s.tarih || damgaYerelGun(s.olusturma) || null,
      vade_tarihi: s.vade_tarihi,
      tedarikci_ad: s.tedarikci_ad,
      tedarikci_vkn: s.tedarikci_vkn,
      belge_turu: s.belge_turu,
      durum: s.durum,
      para_birimi: s.para_birimi,
      urun_adi: s.urun_adi,
      barkod: s.barkod,
      urun_kodu: s.urun_kodu,
      parti_no: s.parti_no,
      skt: s.skt,
      miktar: s.miktar,
      mf: s.mf,
      birim_fiyat: s.birim_fiyat,
      iskonto_orani: s.iskonto_orani,
      kdv_orani: s.kdv_orani,
      tutar: s.tutar,
      fatura_toplam: s.fatura_toplam,
      notlar: s.notlar || '',
      favori: Boolean(s.favori),
      etiketler: etiketleriCoz(s.etiketler),
      sayfa_sayisi: s.sayfa_sayisi,
      fatura_url: `#faturalar?fatura=${s.fatura_id}`,
      api_url: `/api/faturalar/${s.fatura_id}`,
      sayfalar: sayfaBaglantilari(s.fatura_id, s.sayfa_sayisi, izinli),
      ozgun_belgeler: ozgunHarita.get(s.fatura_id) || []
    }))
  };
}

// Favori, etiket ve arşiv notu güncelleme (mali/stok/cari alanlara dokunmadığı için stoğa alınmış belgelerde de çalışır)
function arsivBilgisiGuncelle({ subeId, faturaId, user, govde }) {
  if (!govde || typeof govde !== 'object' || Array.isArray(govde)) {
    return { hata: 'Geçersiz istek gövdesi', status: 400 };
  }
  const f = db.prepare('SELECT id, sube_id, fatura_no, revizyon, iptal_tarihi, favori, etiketler, notlar FROM faturalar WHERE id = ? AND sube_id = ?')
    .get(faturaId, subeId);
  if (!f) return { hata: 'Fatura bulunamadı', status: 404 };
  if (f.iptal_tarihi) return { hata: 'İptal edilmiş faturanın arşiv bilgisi değiştirilemez', status: 409, kod: 'fatura_iptal' };

  const guncelleme = {};
  if (Object.hasOwn(govde, 'favori')) {
    if (typeof govde.favori !== 'boolean') return { hata: 'Favori değeri doğru/yanlış olmalıdır', status: 400 };
    guncelleme.favori = govde.favori ? 1 : 0;
  }
  if (Object.hasOwn(govde, 'etiketler')) {
    const e = etiketleriNormalizeEt(govde.etiketler);
    if (e.hata) return { hata: e.hata, status: 400 };
    guncelleme.etiketler = JSON.stringify(e.etiketler);
  }
  if (Object.hasOwn(govde, 'notlar')) {
    if (govde.notlar !== null && typeof govde.notlar !== 'string') return { hata: 'Not metin olmalıdır', status: 400 };
    const temizNot = govde.notlar === null ? null : denetimTemizle(govde.notlar, true).trim();
    if (temizNot && temizNot.length > NOT_UZUNLUK_SINIRI) {
      return { hata: `Not en fazla ${NOT_UZUNLUK_SINIRI} karakter olabilir`, status: 400 };
    }
    guncelleme.notlar = temizNot || null;
  }
  const alanlar = Object.keys(guncelleme);
  if (!alanlar.length) return { hata: 'Güncellenecek arşiv alanı gönderilmedi', status: 400 };

  db.exec('BEGIN IMMEDIATE');
  try {
    const taze = db.prepare('SELECT id, sube_id, fatura_no, revizyon, iptal_tarihi, favori, etiketler, notlar FROM faturalar WHERE id = ? AND sube_id = ?')
      .get(faturaId, subeId);
    if (!taze) {
      db.exec('ROLLBACK');
      return { hata: 'Fatura bulunamadı', status: 404 };
    }
    if (taze.iptal_tarihi) {
      db.exec('ROLLBACK');
      return { hata: 'İptal edilmiş faturanın arşiv bilgisi değiştirilemez', status: 409, kod: 'fatura_iptal' };
    }
    const onceki = { favori: Boolean(taze.favori), etiketler: etiketleriCoz(taze.etiketler), notlar: taze.notlar || '' };
    const setler = alanlar.map((a) => `${a} = ?`).join(', ');
    db.prepare(`UPDATE faturalar SET ${setler}, guncelleme = datetime('now') WHERE id = ? AND sube_id = ?`)
      .run(...alanlar.map((a) => guncelleme[a]), faturaId, subeId);
    const son = db.prepare('SELECT favori, etiketler, notlar, revizyon FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId);
    const sonraki = { favori: Boolean(son.favori), etiketler: etiketleriCoz(son.etiketler), notlar: son.notlar || '' };
    olayKaydet({
      faturaId, subeId, revizyon: son.revizyon, islemTuru: 'arsiv_guncelle',
      kullanici: user, faturaNo: taze.fatura_no, onceki, sonraki
    });
    db.exec('COMMIT');
    return { ok: true, id: faturaId, revizyon: son.revizyon, ...sonraki };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = {
  OCR_METIN_SINIRI,
  ETIKET_ADET_SINIRI,
  ETIKET_UZUNLUK_SINIRI,
  ocrMetniTemizle,
  etiketleriCoz,
  etiketleriNormalizeEt,
  odemeDurumlariToplu,
  arsivAra,
  urunBelgeleri,
  arsivBilgisiGuncelle
};
