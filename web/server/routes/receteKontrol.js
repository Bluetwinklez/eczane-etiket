// Recete kontrol: ilac bazinda rapor / tani / doz / yas-cinsiyet kontrolu, toplu is listesi, notlar ve elle sonuc.
// Sonuclar karar destegidir; resmi SGK karari degildir. Kurallar eczacinin dogrulamasi icin duzenlenebilir.
const express = require('express');
const { db, ayarOku, ayarYaz } = require('../db');
const { requireRole } = require('../auth');
const { nesneOku, tipliBirlestir } = require('../ayarJson');
const { yerelGun, gecerliGun, sqlYerelGun } = require('../zaman');
const RK = require('../receteKontrol');
const { sutHazirla } = require('../sutEslesme');

const router = express.Router();
const yonetici = requireRole('admin', 'eczaci');
const KALEM_SINIRI = 20;
const LISTE_SINIRI = 500;
const NOT_UZUNLUK = 1000;
const AYAR_ANAHTARI = 'recete_kontrol_ayar';
const ICD = /^[A-Z][0-9]{2}(\.[0-9]{1,2})?$/;

function ayarGetir() {
  return tipliBirlestir(RK.VARSAYILAN_AYAR, nesneOku(ayarOku(AYAR_ANAHTARI)), {
    recete_gecerlilik_is_gunu: (v) => Number.isInteger(v) && v >= 1 && v <= 60
  });
}

class Hata extends Error {}
const hata = (m) => {
  throw new Hata(m);
};

function metin(v, ad, sinir, zorunlu = false) {
  if (v == null || v === '') {
    if (zorunlu) hata(`${ad} zorunludur`);
    return null;
  }
  if (typeof v !== 'string') hata(`${ad} yazı olmalı`);
  const t = v.trim();
  if (!t && zorunlu) hata(`${ad} zorunludur`);
  if (t.length > sinir) hata(`${ad} en fazla ${sinir} karakter olabilir`);
  return t || null;
}

function sayi(v, ad, en, enFazla, tam = false) {
  if (v == null || v === '') return null;
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < en || n > enFazla || (tam && !Number.isInteger(n))) hata(`${ad} ${en}–${enFazla} arasında ${tam ? 'tam ' : ''}bir sayı olmalı`);
  return n;
}

function gun(v, ad) {
  if (v == null || v === '') return null;
  if (!gecerliGun(v)) hata(`${ad} geçerli bir tarih olmalı (YYYY-AA-GG)`);
  return v;
}

function tanilar(v, ad) {
  if (v == null || v === '') return [];
  const ham = typeof v === 'string' ? v.split(/[\s,;]+/) : Array.isArray(v) ? v : hata(`${ad} liste ya da yazı olmalı`);
  if (ham.length > 20) hata(`${ad} en fazla 20 kod olabilir`);
  const sonuc = [];
  for (const k of ham) {
    if (typeof k !== 'string') hata(`${ad} yazı olmalı`);
    const t = k.trim().toUpperCase().replace(/^([A-Z][0-9]{2})([0-9]{1,2})$/, '$1.$2');
    if (!t) continue;
    if (!ICD.test(t)) hata(`${ad}: "${k.slice(0, 20)}" geçerli bir ICD-10 kodu değil (örnek: E11 ya da I10.0)`);
    if (!sonuc.includes(t)) sonuc.push(t);
  }
  return sonuc;
}

// Etken madde katalogda yoksa TITCK listesindeki ATC adi (cogunlukla etken madde, Ingilizce) kullanilir
const ILAC_SECIM = `SELECT i.id, i.ad, i.barkod, COALESCE(NULLIF(TRIM(i.etken_madde), ''), t.atc_adi) AS etken_madde
  FROM ilaclar i LEFT JOIN titck_ilaclar t ON t.barkod = i.barkod`;
// Sorgular her cagrida hazirlanir: modul yuklenirken hazirlanan sorgu ana veritabanina baglanir,
// demo modunda (her ziyaretcinin kendi veritabani) ilac yanlis veritabaninda aranirdi.
const sorgu = (sql) => ({ get: (...p) => db.prepare(sql).get(...p) });
const ilacGetir = sorgu(`${ILAC_SECIM} WHERE i.id = ?`);
const barkodIlac = sorgu(`${ILAC_SECIM} WHERE i.barkod = ?`);
const titckBarkod = sorgu('SELECT NULL AS id, ad, barkod, atc_adi AS etken_madde FROM titck_ilaclar WHERE barkod = ?');

// Kagit recete bolumu. undefined doner = istekte bolum yok. Yalniz isaretler ve tarihler alinir: dogum tarihi
// yas karsilastirmasi icin kullanilip atilir, kaydedilmez ve hata yazisina konmaz.
const KAGIT_SECENEK = {
  ...Object.fromEntries(RK.KAGIT_ALANLARI.var_yok.map((a) => [a, ['var', 'yok']])),
  ...Object.fromEntries(RK.KAGIT_ALANLARI.ayni_farkli.map((a) => [a, ['ayni', 'farkli']]))
};
const KAGIT_TARIH = { etiket_tarihi: 'Hastane etiketindeki tarih', randevu_tarihi: 'Randevu tarihi' };
// evet/hayır; protokol ve profilaksi satırlarında boş değer "bakılmadı" demektir
const KAGIT_ISARET = ['kullanildi', 'protokol_hasta_no', 'profilaksi_notu'];
// yas_uyumsuz ekrana donen bilgidir; istekle degistirilemez, gelirse yok sayilir
const KAGIT_IZINLI = new Set([...Object.keys(KAGIT_SECENEK), ...Object.keys(KAGIT_TARIH), ...KAGIT_ISARET, 'kullanim_gun', 'dogum_tarihi', 'yas_uyumsuz']);

function kagitCoz(v, tarih, yas) {
  if (v === undefined) return undefined;
  if (v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) hata('Kâğıt reçete bilgisi geçersiz');
  if (Object.keys(v).some((a) => !KAGIT_IZINLI.has(a))) hata('Kâğıt reçete bölümünde bilinmeyen alan var');
  const k = {};
  for (const [a, secenek] of Object.entries(KAGIT_SECENEK)) {
    const d = v[a] == null || v[a] === '' ? null : v[a];
    if (d !== null && !secenek.includes(d)) hata('Kâğıt reçete bölümünde geçersiz seçim var');
    k[a] = d;
  }
  for (const [a, ad] of Object.entries(KAGIT_TARIH)) k[a] = gun(v[a], ad);
  for (const a of KAGIT_ISARET) {
    if (v[a] != null && typeof v[a] !== 'boolean') hata('Kâğıt reçete işaretleri evet/hayır olmalı');
    k[a] = a === 'kullanildi' ? v[a] === true : (v[a] ?? null);
  }
  k.kullanim_gun = sayi(v.kullanim_gun, 'Kullanım süresi (gün)', 1, 365, true);
  const dogum = gun(v.dogum_tarihi, 'Doğum tarihi');
  k.yas_uyumsuz = null;
  if (dogum) {
    if (dogum > yerelGun() || (tarih && dogum > tarih)) hata('Doğum tarihi reçete tarihinden ya da bugünden sonra olamaz');
    if (tarih && yas != null) k.yas_uyumsuz = RK.tarihtekiYas(dogum, tarih) !== yas;
  }
  // Bolumde herhangi bir sey isaretlendiyse kullanilmis sayilir
  k.kullanildi = k.kullanildi || !!dogum || Object.keys(k).some((a) => a !== 'kullanildi' && k[a] !== null);
  return k.kullanildi ? k : {};
}

// Duzenlemede: bolum gonderilmediyse eskisi kalir. Dogum tarihi yeniden yazilmadiysa eski yas sonucu,
// yalniz yas ve recete tarihi degismediyse gecerlidir.
function kagitBirlestir(yeni, g, k) {
  const eski = nesneOku(k.kagit);
  const kagit = yeni === undefined ? { ...eski } : yeni;
  if (!kagit.kullanildi) return kagit;
  const ayniYas = k.hasta_yas === g.hasta_yas && k.recete_tarihi === g.recete_tarihi;
  if (yeni === undefined) return ayniYas ? kagit : { ...kagit, yas_uyumsuz: null };
  if (kagit.yas_uyumsuz === null && ayniYas && typeof eski.yas_uyumsuz === 'boolean') kagit.yas_uyumsuz = eski.yas_uyumsuz;
  return kagit;
}

// Istek govdesinden dogrulanmis recete girdisi
function girdiCoz(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) hata('Geçersiz istek');
  const r = b.rapor == null ? {} : b.rapor;
  if (typeof r !== 'object' || Array.isArray(r)) hata('Rapor bilgisi geçersiz');
  if (r.var != null && typeof r.var !== 'boolean') hata('Rapor var/yok bilgisi evet/hayır olmalı');
  const cins = b.hasta_cinsiyet == null || b.hasta_cinsiyet === '' ? null : b.hasta_cinsiyet;
  if (cins != null && cins !== 'K' && cins !== 'E') hata('Cinsiyet K ya da E olmalı');
  if (b.kalemler != null && !Array.isArray(b.kalemler)) hata('İlaçlar liste olmalı');
  const kalemlerHam = b.kalemler || [];
  if (kalemlerHam.length > KALEM_SINIRI) hata(`Bir reçetede en fazla ${KALEM_SINIRI} ilaç olabilir`);
  const recete_no = metin(b.recete_no, 'Reçete numarası', 20);
  if (recete_no && !/^[0-9A-Za-z-]+$/.test(recete_no)) hata('Reçete numarası yalnızca harf ve rakam içerebilir');
  const kalemler = kalemlerHam.map((k, i) => {
    if (!k || typeof k !== 'object' || Array.isArray(k)) hata(`${i + 1}. ilaç geçersiz`);
    let ilac = null;
    if (k.ilac_id != null) {
      const id = sayi(k.ilac_id, `${i + 1}. ilaç`, 1, Number.MAX_SAFE_INTEGER, true);
      ilac = ilacGetir.get(id);
      if (!ilac) hata(`${i + 1}. ilaç katalogda bulunamadı`);
    }
    const barkod = metin(k.barkod, `${i + 1}. ilacın barkodu`, 30);
    if (!ilac && barkod) ilac = barkodIlac.get(barkod) || titckBarkod.get(barkod) || null;
    const ad = metin(k.ad, `${i + 1}. ilacın adı`, 200) || (ilac && ilac.ad);
    if (!ad) hata(`${i + 1}. ilacın adı ya da barkodu gerekli`);
    return {
      ilac_id: ilac && ilac.id ? ilac.id : null,
      ad,
      barkod: barkod || (ilac && ilac.barkod) || null,
      etken_madde: metin(k.etken_madde, `${i + 1}. ilacın etken maddesi`, 200) || (ilac && ilac.etken_madde) || null,
      kullanim: metin(k.kullanim, `${i + 1}. ilacın kullanımı`, 100),
      gunluk_doz: sayi(k.gunluk_doz, `${i + 1}. ilacın günlük dozu`, 0, 1000000),
      adet: sayi(k.adet, `${i + 1}. ilacın kutu adedi`, 1, 99, true)
    };
  });
  const recete_tarihi = gun(b.recete_tarihi, 'Reçete tarihi');
  const hasta_yas = sayi(b.hasta_yas, 'Hasta yaşı', 0, 130, true);
  return {
    recete_no: recete_no ? recete_no.toUpperCase() : null,
    recete_tarihi,
    hasta_yas,
    hasta_cinsiyet: cins,
    tanilar: tanilar(b.tanilar, 'Reçete tanıları'),
    rapor: {
      var: r.var === true,
      bitis: gun(r.bitis, 'Rapor bitiş tarihi'),
      brans: metin(r.brans, 'Rapor branşı', 100),
      tanilar: tanilar(r.tanilar, 'Rapor tanıları')
    },
    kagit: kagitCoz(b.kagit, recete_tarihi, hasta_yas),
    kalemler
  };
}

const kurallarGetir = () => db.prepare('SELECT * FROM recete_kurallari ORDER BY aktif DESC, ad').all();

const dikkatKurallariGetir = () => db.prepare('SELECT * FROM recete_dikkat_kurallari WHERE aktif = 1 ORDER BY id').all();

// Girdiyi kontrol eder; elle verilmis kalem sonuclari (ayni sirada, ayni ilac) korunabilir
function calistir(girdi, onceki = []) {
  const atc = girdi.kalemler.map(kalemAtc);
  const s = RK.kontrolEt({
    recete: { tarih: girdi.recete_tarihi, tanilar: girdi.tanilar, hasta_yas: girdi.hasta_yas, hasta_cinsiyet: girdi.hasta_cinsiyet, rapor: girdi.rapor, kagit: girdi.kagit },
    kalemler: girdi.kalemler.map((k, i) => ({ ...k, atc_kodu: atc[i] && atc[i].atc_kodu })),
    kurallar: kurallarGetir(),
    dikkatKurallari: dikkatKurallariGetir(),
    ayar: ayarGetir(),
    bugun: yerelGun()
  });
  sutUygula(girdi, s, atc);
  const kalemler = girdi.kalemler.map((k, i) => {
    const o = onceki[i];
    const elle = o && o.ad === k.ad && o.elle_sonuc ? o.elle_sonuc : null;
    return { ...k, ...s.kalemler[i], elle_sonuc: elle, elle_kim: elle ? o.elle_kim : null, elle_zaman: elle ? o.elle_zaman : null };
  });
  return { sonuc: girdi.kalemler.length ? s.sonuc : null, recete_nedenleri: s.recete_nedenleri, kalemler };
}

const ATC_SORGU = `SELECT COALESCE(b.atc_kodu, t.atc_kodu) AS atc_kodu, t.atc_adi FROM ilaclar i
  LEFT JOIN ilac_bilgi b ON b.ilac_id = i.id LEFT JOIN titck_ilaclar t ON t.barkod = i.barkod`;
const KISA = 400;

// Kalemin ATC kodu: katalogdaki ilaçtan, yoksa barkodla TİTCK listesinden; bulunamazsa null
function kalemAtc(k) {
  if (k.ilac_id) return db.prepare(`${ATC_SORGU} WHERE i.id = ?`).get(k.ilac_id) || null;
  if (!k.barkod) return null;
  return db.prepare(`${ATC_SORGU} WHERE i.barkod = ?`).get(k.barkod) || db.prepare('SELECT atc_kodu, atc_adi FROM titck_ilaclar WHERE barkod = ?').get(k.barkod) || null;
}

// Yuklu resmi SUT listeleri: EK-4/F kurali "Incele" nedeni olur; EK-4/D muafiyeti bilgi olarak yazilir.
// Liste yuklu degilse ya da kontrol kapaliysa hicbir sey eklenmez.
function sutUygula(girdi, s, atc) {
  if (!ayarGetir().sut_listeleri || !girdi.kalemler.length) return;
  const sut = sutHazirla();
  if (!sut.yuklu) return;
  const tanilar = [...new Set([...(girdi.tanilar || []), ...((girdi.rapor && girdi.rapor.tanilar) || [])])];
  girdi.kalemler.forEach((k, i) => {
    const ek = atc[i];
    const b = sut.bilgi({ etken_madde: k.etken_madde, atc_kodu: ek && ek.atc_kodu, atc_adi: ek && ek.atc_adi }, tanilar);
    const sk = s.kalemler[i];
    sk.sut = b;
    for (const f of b.ek4f) {
      const metin = String(f.metin || '').replace(/\s+/g, ' ').trim();
      sk.nedenler.push({
        seviye: 'incele',
        metin: `SUT EK-4/F ${f.no || ''} ${f.baslik || ''}: ${metin.length > KISA ? metin.slice(0, KISA) + '…' : metin}`.replace(/\s+/g, ' '),
        kural_id: null,
        kural_ad: 'SUT EK-4/F'
      });
    }
    for (const g of b.ek4d) {
      sk.nedenler.push({
        seviye: 'bilgi',
        metin: g.tani_eslesen.length
          ? `SUT EK-4/D ${g.kod || ''} ${g.baslik}: tanı ${g.tani_eslesen.join(', ')} bu muafiyet grubunda (katılım payı alınmaz)`.replace(/\s+/g, ' ')
          : `SUT EK-4/D ${g.kod || ''} ${g.baslik}: ilaç bu muafiyet grubunda var, ama reçete ya da rapor tanısı gruba girmiyor (katılım payı alınır)`.replace(/\s+/g, ' '),
        kural_id: null,
        kural_ad: 'SUT EK-4/D'
      });
    }
    if (b.ek4f.length) {
      // "Hata bulunamadi / kural yok" aciklamasi artik dogru degil
      sk.nedenler = sk.nedenler.filter((n) => n.seviye !== 'hata_yok');
      sk.sonuc = RK.enKotu(sk.nedenler.map((n) => n.seviye));
    }
  });
  s.sonuc = RK.enKotu([...s.kalemler.map((k) => k.sonuc), ...s.recete_nedenleri.map((n) => n.seviye)]);
}

// Elle degistirilmis kalem varsa gecerli sonuc yeniden hesaplanir
function elleSonuc(kalemler, receteNedenleri) {
  if (!kalemler.some((k) => k.elle_sonuc)) return null;
  return RK.enKotu([...kalemler.map((k) => k.elle_sonuc || k.sonuc), ...receteNedenleri.map((n) => n.seviye)]);
}

function jsonDizi(ham) {
  try {
    const v = JSON.parse(ham);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

// Adres ve istekteki kayıt numarası: yalnız rakam ("1e0", "0x1", " 1" kabul edilmez)
function kimlik(v) {
  const n = /^\d+$/.test(String(v)) ? Number(v) : 0;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function kayitGetir(req, id) {
  const n = kimlik(id);
  if (!n) return null;
  return db.prepare('SELECT * FROM recete_kontrolleri WHERE id = ? AND sube_id = ?').get(n, req.user.sube_id) || null;
}

// Recete turu (renk) recetedeki kataloga bagli ilaclarin turunden gelir: kirmizi > mor > turuncu > yesil > normal
const RECETE_RENK_SIRASI = ['kirmizi', 'mor', 'turuncu', 'yesil'];
function receteRengi(kalemler) {
  const idler = kalemler.map((x) => Number(x && x.ilac_id)).filter((n) => Number.isSafeInteger(n) && n > 0);
  if (!idler.length) return 'normal';
  const turler = db
    .prepare(`SELECT DISTINCT recete_turu FROM ilaclar WHERE id IN (${idler.map(() => '?').join(',')})`)
    .all(...idler)
    .map((r) => r.recete_turu);
  return RECETE_RENK_SIRASI.find((t) => turler.includes(t)) || 'normal';
}

// Recetedeki ilaclarin bu subedeki stoklu partilerinden SKT'si 30 gun icinde dolanlar (FEFO: once bunlar verilir)
function sktUyarilari(kalemler, subeId) {
  const sinir = yerelGun(30);
  const bugun = yerelGun();
  const sorgu = db.prepare(`SELECT parti_no, skt, miktar FROM ilac_partileri
    WHERE ilac_id = ? AND sube_id = ? AND miktar > 0 AND skt IS NOT NULL AND skt <= ? ORDER BY skt, id LIMIT 1`);
  const sonuc = [];
  for (const x of kalemler) {
    const id = Number(x && x.ilac_id);
    if (!Number.isSafeInteger(id) || id < 1) continue;
    const p = sorgu.get(id, subeId, sinir);
    if (p) sonuc.push({ ilac_id: id, ad: x.ad, parti_no: p.parti_no, skt: p.skt, miktar: p.miktar, gecmis: p.skt < bugun });
  }
  return sonuc;
}

function disari(k) {
  const kim = db.prepare('SELECT ad_soyad, kullanici_adi FROM kullanicilar WHERE id = ?');
  const ad = (id) => {
    if (!id) return null;
    const u = kim.get(id);
    return u ? u.ad_soyad || u.kullanici_adi : null;
  };
  return {
    id: k.id,
    recete_no: k.recete_no,
    recete_tarihi: k.recete_tarihi,
    hasta_yas: k.hasta_yas,
    hasta_cinsiyet: k.hasta_cinsiyet,
    tanilar: jsonDizi(k.tanilar),
    rapor: nesneOku(k.rapor),
    kagit: nesneOku(k.kagit),
    kalemler: jsonDizi(k.kalemler),
    recete_turu: receteRengi(jsonDizi(k.kalemler)),
    skt_uyarilari: sktUyarilari(jsonDizi(k.kalemler), k.sube_id),
    recete_nedenleri: jsonDizi(k.recete_nedenleri),
    oto_sonuc: k.sonuc,
    elle_sonuc: k.elle_sonuc,
    sonuc: k.elle_sonuc || k.sonuc,
    kendim_kontrol: !!k.kendim_kontrol,
    kontrol_eden: ad(k.kontrol_eden_id),
    kontrol_zamani: k.kontrol_zamani,
    olusturan: ad(k.olusturan_id),
    olusturma: k.olusturma,
    guncelleme: k.guncelleme,
    notlar: db
      .prepare('SELECT n.id, n.metin, n.zaman, COALESCE(u.ad_soyad, u.kullanici_adi) AS yazan FROM recete_kontrol_notlari n LEFT JOIN kullanicilar u ON u.id = n.kullanici_id WHERE n.kontrol_id = ? ORDER BY n.id')
      .all(k.id)
  };
}

function hataYakala(fn) {
  return (req, res, next) => {
    try {
      return fn(req, res, next);
    } catch (err) {
      if (err instanceof Hata) return res.status(400).json({ error: err.message });
      return next(err);
    }
  };
}

const GECERLI = 'COALESCE(elle_sonuc, sonuc)';
const DURUM = {
  bekleyen: 'sonuc IS NULL',
  hatali: `${GECERLI} = 'hatali'`,
  incele: `${GECERLI} = 'incele'`,
  hata_yok: `${GECERLI} = 'hata_yok'`,
  kendim: 'kendim_kontrol = 1',
  kontrol_edilmedi: 'sonuc IS NOT NULL AND kendim_kontrol = 0'
};
const tek = (v) => (typeof v === 'string' ? v : '');

router.get(
  '/',
  hataYakala((req, res) => {
    const sube = req.user.sube_id;
    const kosul = ['sube_id = ?'];
    const p = [sube];
    const bas = tek(req.query.bas);
    const bit = tek(req.query.bit);
    if (bas) {
      if (!gecerliGun(bas)) hata('Başlangıç tarihi geçersiz');
      kosul.push(`${sqlYerelGun('olusturma')} >= ?`);
      p.push(bas);
    }
    if (bit) {
      if (!gecerliGun(bit)) hata('Bitiş tarihi geçersiz');
      kosul.push(`${sqlYerelGun('olusturma')} <= ?`);
      p.push(bit);
    }
    const q = tek(req.query.q).trim().slice(0, 50);
    if (q) {
      kosul.push("(recete_no LIKE ? ESCAPE '\\' OR kalemler LIKE ? ESCAPE '\\')");
      const k = '%' + q.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
      p.push(k.toUpperCase(), k);
    }
    const tabanKosul = kosul.join(' AND ');
    const tabanP = [...p];
    const durum = tek(req.query.durum);
    if (durum) {
      if (!Object.hasOwn(DURUM, durum)) hata('Geçersiz durum');
      kosul.push(DURUM[durum]);
    }
    const satirlar = db
      .prepare(`SELECT * FROM recete_kontrolleri WHERE ${kosul.join(' AND ')} ORDER BY id DESC LIMIT ${LISTE_SINIRI + 1}`)
      .all(...p);
    const sayac = db
      .prepare(
        `SELECT COUNT(*) AS toplam,
                SUM(sonuc IS NULL) AS bekleyen,
                SUM(${GECERLI} = 'hatali') AS hatali,
                SUM(${GECERLI} = 'incele') AS incele,
                SUM(${GECERLI} = 'hata_yok') AS hata_yok,
                SUM(kendim_kontrol = 1) AS kendim
         FROM recete_kontrolleri WHERE ${tabanKosul}`
      )
      .get(...tabanP);
    for (const k of Object.keys(sayac)) sayac[k] = Number(sayac[k] || 0);
    const kisiler = db
      .prepare(
        `SELECT COALESCE(u.ad_soyad, u.kullanici_adi, 'Silinmiş kullanıcı') AS kisi, COUNT(*) AS adet
         FROM recete_kontrolleri r LEFT JOIN kullanicilar u ON u.id = r.kontrol_eden_id
         WHERE r.sube_id = ? AND r.kendim_kontrol = 1 AND r.kontrol_zamani >= datetime('now', '-30 days')
         GROUP BY r.kontrol_eden_id ORDER BY adet DESC`
      )
      .all(sube);
    const liste = satirlar.slice(0, LISTE_SINIRI).map((k) => {
      const kalemler = jsonDizi(k.kalemler);
      return {
        id: k.id,
        recete_no: k.recete_no,
        recete_tarihi: k.recete_tarihi,
        ilaclar: kalemler.map((x) => x.ad),
        recete_turu: receteRengi(kalemler),
        sorunlu: kalemler.filter((x) => (x.elle_sonuc || x.sonuc) !== 'hata_yok').length,
        sonuc: k.elle_sonuc || k.sonuc,
        elle: !!k.elle_sonuc,
        kendim_kontrol: !!k.kendim_kontrol,
        olusturma: k.olusturma
      };
    });
    res.json({ liste, fazla: satirlar.length > LISTE_SINIRI, sinir: LISTE_SINIRI, sayac, kisiler });
  })
);

// Kurallar ve genel kontrol ayarlari
router.get('/kurallar', (req, res) => {
  res.json({ kurallar: kurallarGetir(), ek_kontroller: RK.EK_KONTROLLER, ayar: ayarGetir() });
});

function kuralCoz(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) hata('Geçersiz istek');
  const icd = metin(b.icd, 'ICD-10 grupları', 300);
  if (icd) for (const k of RK.liste(icd)) if (!/^[A-Za-z][0-9]{0,2}(\.[0-9]{1,2})?$/.test(k)) hata(`"${k.slice(0, 20)}" geçerli bir ICD-10 başlangıcı değil (örnek: E11, J45, M8)`);
  const minYas = sayi(b.min_yas, 'En az yaş', 0, 130, true);
  const maxYas = sayi(b.max_yas, 'En fazla yaş', 0, 130, true);
  if (minYas != null && maxYas != null && minYas > maxYas) hata('En az yaş en fazla yaştan büyük olamaz');
  if (b.cinsiyet != null && b.cinsiyet !== '' && b.cinsiyet !== 'K' && b.cinsiyet !== 'E') hata('Cinsiyet K, E ya da boş olmalı');
  for (const a of ['rapor_gerekli', 'aktif']) if (b[a] != null && typeof b[a] !== 'boolean') hata(`${a === 'aktif' ? 'Açık/kapalı' : 'Rapor gerekli'} bilgisi evet/hayır olmalı`);
  const anahtar = metin(b.anahtar, 'Etken madde / anahtar kelime', 300, true);
  if (!RK.liste(anahtar).some((x) => RK.katla(x).length >= 3)) hata('En az 3 harfli bir etken madde yazın');
  return {
    ad: metin(b.ad, 'Kural adı', 100, true),
    anahtar,
    rapor_gerekli: b.rapor_gerekli ? 1 : 0,
    branslar: metin(b.branslar, 'Branşlar', 500),
    icd: icd ? RK.liste(icd).map((x) => x.toUpperCase()).join(', ') : null,
    max_gunluk_doz: sayi(b.max_gunluk_doz, 'En yüksek günlük doz', 0, 1000000),
    doz_birimi: metin(b.doz_birimi, 'Doz birimi', 20),
    min_yas: minYas,
    max_yas: maxYas,
    cinsiyet: b.cinsiyet || null,
    aciklama: metin(b.aciklama, 'Açıklama', 1000),
    aktif: b.aktif === false ? 0 : 1
  };
}

router.post(
  '/kurallar',
  yonetici,
  hataYakala((req, res) => {
    const k = kuralCoz(req.body);
    const info = db
      .prepare(
        `INSERT INTO recete_kurallari (ad, anahtar, rapor_gerekli, branslar, icd, max_gunluk_doz, doz_birimi, min_yas, max_yas, cinsiyet, aciklama, aktif, kaynak, guncelleyen_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'eczaci', ?)`
      )
      .run(k.ad, k.anahtar, k.rapor_gerekli, k.branslar, k.icd, k.max_gunluk_doz, k.doz_birimi, k.min_yas, k.max_yas, k.cinsiyet, k.aciklama, k.aktif, req.user.id);
    res.status(201).json(db.prepare('SELECT * FROM recete_kurallari WHERE id = ?').get(info.lastInsertRowid));
  })
);

router.put(
  '/kurallar/:id',
  yonetici,
  hataYakala((req, res) => {
    const id = kimlik(req.params.id);
    const eski = id ? db.prepare('SELECT * FROM recete_kurallari WHERE id = ?').get(id) : null;
    if (!eski) return res.status(404).json({ error: 'Kural bulunamadı' });
    // Yalnizca ac/kapa istegi: diger alanlara dokunulmaz
    const b = req.body || {};
    if (b && typeof b === 'object' && Object.keys(b).length === 1 && Object.hasOwn(b, 'aktif')) {
      if (typeof b.aktif !== 'boolean') hata('Açık/kapalı bilgisi evet/hayır olmalı');
      db.prepare("UPDATE recete_kurallari SET aktif = ?, guncelleyen_id = ?, guncelleme = datetime('now') WHERE id = ?").run(b.aktif ? 1 : 0, req.user.id, id);
    } else {
      const k = kuralCoz(b);
      db.prepare(
        `UPDATE recete_kurallari SET ad = ?, anahtar = ?, rapor_gerekli = ?, branslar = ?, icd = ?, max_gunluk_doz = ?, doz_birimi = ?, min_yas = ?, max_yas = ?,
         cinsiyet = ?, aciklama = ?, aktif = ?, duzenlendi = 1, guncelleyen_id = ?, guncelleme = datetime('now') WHERE id = ?`
      ).run(k.ad, k.anahtar, k.rapor_gerekli, k.branslar, k.icd, k.max_gunluk_doz, k.doz_birimi, k.min_yas, k.max_yas, k.cinsiyet, k.aciklama, k.aktif, req.user.id, id);
    }
    res.json(db.prepare('SELECT * FROM recete_kurallari WHERE id = ?').get(id));
  })
);

router.delete('/kurallar/:id', yonetici, (req, res) => {
  const id = kimlik(req.params.id);
  const k = id ? db.prepare('SELECT * FROM recete_kurallari WHERE id = ?').get(id) : null;
  if (!k) return res.status(404).json({ error: 'Kural bulunamadı' });
  // Baslangic kurali silinirse guncellemede geri gelir; kapatilmasi istenir
  if (k.kaynak === 'baslangic') return res.status(409).json({ error: 'Hazır gelen kural silinemez; kapatabilir ya da düzeltebilirsiniz' });
  db.prepare('DELETE FROM recete_kurallari WHERE id = ?').run(id);
  res.status(204).end();
});

router.put(
  '/ayar',
  yonetici,
  hataYakala((req, res) => {
    const b = req.body;
    if (!b || typeof b !== 'object' || Array.isArray(b)) hata('Geçersiz istek');
    const yeni = ayarGetir();
    for (const [k, v] of Object.entries(b)) {
      if (!Object.hasOwn(RK.VARSAYILAN_AYAR, k)) hata('Bilinmeyen ayar');
      if (k === 'recete_gecerlilik_is_gunu') yeni[k] = sayi(v, 'Reçete geçerlilik süresi', 1, 60, true) ?? RK.VARSAYILAN_AYAR[k];
      else if (typeof v !== 'boolean') hata('Açık/kapalı bilgisi evet/hayır olmalı');
      else yeni[k] = v;
    }
    ayarYaz(AYAR_ANAHTARI, JSON.stringify(yeni));
    res.json(yeni);
  })
);

// WhatsApp/Excel'den yapistirilan recete numaralarindan bekleyen is listesi
router.post(
  '/liste',
  hataYakala((req, res) => {
    const m = req.body && req.body.metin;
    if (typeof m !== 'string' || !m.trim()) hata('Reçete numaralarını yapıştırın');
    if (m.length > 20000) hata('Metin çok uzun');
    const adaylar = [...new Set((m.toUpperCase().match(/\b[0-9A-Z]{6,8}\b/g) || []).filter((t) => /[0-9]/.test(t)))];
    if (!adaylar.length) hata('Metinde reçete numarası bulunamadı (6-8 harf ve rakam)');
    if (adaylar.length > 200) hata('Bir seferde en fazla 200 reçete numarası eklenebilir');
    const varMi = db.prepare('SELECT 1 FROM recete_kontrolleri WHERE sube_id = ? AND recete_no = ?');
    const ekle = db.prepare('INSERT INTO recete_kontrolleri (sube_id, recete_no, olusturan_id) VALUES (?, ?, ?)');
    const eklenen = [];
    const atlanan = [];
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const no of adaylar) {
        if (varMi.get(req.user.sube_id, no)) atlanan.push(no);
        else {
          ekle.run(req.user.sube_id, no, req.user.id);
          eklenen.push(no);
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    res.status(201).json({ eklenen, atlanan });
  })
);

// Secilen receteleri guncel kurallarla toplu kontrol; istenirse "kendim kontrol ettim" denenler atlanir
router.post(
  '/toplu',
  hataYakala((req, res) => {
    const b = req.body || {};
    if (!Array.isArray(b.ids) || !b.ids.length) hata('Kontrol edilecek reçeteleri seçin');
    if (b.ids.length > 200) hata('Bir seferde en fazla 200 reçete kontrol edilebilir');
    if (b.atla != null && typeof b.atla !== 'boolean') hata('Atla bilgisi evet/hayır olmalı');
    const ids = [...new Set(b.ids.map((x) => (Number.isSafeInteger(x) && x > 0 ? x : hata('Reçete numarası geçersiz'))))];
    const sonuc = { kontrol_edilen: 0, atlanan: 0, ilacsiz: 0, bulunamayan: 0, sonuclar: {} };
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of ids) {
        const k = kayitGetir(req, id);
        if (!k) sonuc.bulunamayan++;
        else if (b.atla && k.kendim_kontrol) sonuc.atlanan++;
        else {
          const yeni = yenidenKontrolEt(k);
          if (!yeni) sonuc.ilacsiz++;
          else {
            sonuc.kontrol_edilen++;
            sonuc.sonuclar[id] = yeni.elle_sonuc || yeni.sonuc;
          }
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    res.json(sonuc);
  })
);

// ---- Basvuru sayfalari: Medula uyarilari ve "hangi brans hangi raporu yazar" ----
// Hazir kayitlar dogrulanmamistir; eczaci duzeltir, "dogruladim" isaretler, kendi kaydini ekler.
const { TURLER: BASVURU_TURLERI } = require('../receteBasvuru');

function basvuruCoz(b, eski) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) hata('Geçersiz istek');
  const tur = eski ? eski.tur : b.tur;
  if (typeof tur !== 'string' || !Object.hasOwn(BASVURU_TURLERI, tur)) hata('Tür medula_uyari ya da brans_rapor olmalı');
  if (b.dogrulandi != null && typeof b.dogrulandi !== 'boolean') hata('Doğrulandı bilgisi evet/hayır olmalı');
  return {
    tur,
    kod: metin(b.kod, 'Kod', 30),
    baslik: metin(b.baslik, 'Başlık', 200, true),
    metin: metin(b.metin, 'Ne kontrol edilir', 2000),
    dogrulandi: b.dogrulandi === true ? 1 : 0
  };
}

const basvuruGetir = (id) => db.prepare('SELECT b.*, COALESCE(u.ad_soyad, u.kullanici_adi) AS guncelleyen FROM recete_basvuru b LEFT JOIN kullanicilar u ON u.id = b.guncelleyen_id WHERE b.id = ?').get(id);

router.get(
  '/basvuru',
  hataYakala((req, res) => {
    const tur = tek(req.query.tur);
    if (tur && !Object.hasOwn(BASVURU_TURLERI, tur)) hata('Geçersiz tür');
    const q = RK.katla(tek(req.query.q).slice(0, 50));
    let satirlar = db
      .prepare(`SELECT b.*, COALESCE(u.ad_soyad, u.kullanici_adi) AS guncelleyen FROM recete_basvuru b LEFT JOIN kullanicilar u ON u.id = b.guncelleyen_id ${tur ? 'WHERE b.tur = ?' : ''} ORDER BY b.tur, b.kaynak, b.baslik`)
      .all(...(tur ? [tur] : []));
    if (q) satirlar = satirlar.filter((x) => RK.katla(`${x.kod || ''} ${x.baslik} ${x.metin || ''}`).includes(q));
    res.json({ turler: BASVURU_TURLERI, kayitlar: satirlar });
  })
);

router.post(
  '/basvuru',
  yonetici,
  hataYakala((req, res) => {
    const k = basvuruCoz(req.body);
    const id = db
      .prepare("INSERT INTO recete_basvuru (tur, kod, baslik, metin, kaynak, dogrulandi, guncelleyen_id) VALUES (?, ?, ?, ?, 'eczaci', ?, ?)")
      .run(k.tur, k.kod, k.baslik, k.metin, k.dogrulandi, req.user.id).lastInsertRowid;
    res.status(201).json(basvuruGetir(id));
  })
);

router.put(
  '/basvuru/:id',
  yonetici,
  hataYakala((req, res) => {
    const id = kimlik(req.params.id);
    const eski = id ? basvuruGetir(id) : null;
    if (!eski) return res.status(404).json({ error: 'Kayıt bulunamadı' });
    const k = basvuruCoz(req.body, eski);
    db.prepare("UPDATE recete_basvuru SET kod = ?, baslik = ?, metin = ?, dogrulandi = ?, guncelleyen_id = ?, guncelleme = datetime('now') WHERE id = ?").run(k.kod, k.baslik, k.metin, k.dogrulandi, req.user.id, id);
    res.json(basvuruGetir(id));
  })
);

router.delete('/basvuru/:id', yonetici, (req, res) => {
  const id = kimlik(req.params.id);
  const k = id ? basvuruGetir(id) : null;
  if (!k) return res.status(404).json({ error: 'Kayıt bulunamadı' });
  // Hazir kayit silinirse guncellemede geri gelir; duzeltilmesi istenir
  if (k.kaynak === 'baslangic') return res.status(409).json({ error: 'Hazır gelen kayıt silinemez; düzeltebilirsiniz' });
  db.prepare('DELETE FROM recete_basvuru WHERE id = ?').run(id);
  res.status(204).end();
});

// ---- Eczacının düzenlediği yardım tabloları (tanı sözlüğü, dikkat kuralları) ----
// Yetki ve silme kuralı başvuru kayıtlarıyla aynıdır: herkes görür, admin ve eczacı değiştirir, hazır kayıt silinmez.
// coz(govde) tablonun sütunlarını doğrulanmış olarak döndürür; sütun adları istekten değil koddan gelir.
function evetHayir(v, ad) {
  if (v != null && typeof v !== 'boolean') hata(`${ad} bilgisi evet/hayır olmalı`);
  return v === true ? 1 : 0;
}

function yardimTablosu(yol, tablo, sira, coz) {
  const SEC = `SELECT t.*, COALESCE(u.ad_soyad, u.kullanici_adi) AS guncelleyen FROM ${tablo} t LEFT JOIN kullanicilar u ON u.id = t.guncelleyen_id`;
  const getir = (id) => (kimlik(id) ? db.prepare(`${SEC} WHERE t.id = ?`).get(kimlik(id)) : null);
  const govde = (b) => (!b || typeof b !== 'object' || Array.isArray(b) ? hata('Geçersiz istek') : coz(b));
  router.get(yol, (req, res) => res.json({ kayitlar: db.prepare(`${SEC} ORDER BY ${sira}`).all() }));
  router.post(yol, yonetici, hataYakala((req, res) => {
    const k = { ...govde(req.body), guncelleyen_id: req.user.id };
    const alan = Object.keys(k);
    const id = db.prepare(`INSERT INTO ${tablo} (${alan.join(', ')}) VALUES (${alan.map(() => '?').join(', ')})`).run(...Object.values(k)).lastInsertRowid;
    res.status(201).json(getir(id));
  }));
  router.put(`${yol}/:id`, yonetici, hataYakala((req, res) => {
    const eski = getir(req.params.id);
    if (!eski) return res.status(404).json({ error: 'Kayıt bulunamadı' });
    const k = { ...govde(req.body), guncelleyen_id: req.user.id };
    db.prepare(`UPDATE ${tablo} SET ${Object.keys(k).map((a) => `${a} = ?`).join(', ')}, guncelleme = datetime('now') WHERE id = ?`).run(...Object.values(k), eski.id);
    res.json(getir(eski.id));
  }));
  router.delete(`${yol}/:id`, yonetici, (req, res) => {
    const eski = getir(req.params.id);
    if (!eski) return res.status(404).json({ error: 'Kayıt bulunamadı' });
    if (eski.kaynak === 'baslangic') return res.status(409).json({ error: 'Hazır gelen kayıt silinemez; düzeltebilirsiniz' });
    db.prepare(`DELETE FROM ${tablo} WHERE id = ?`).run(eski.id);
    res.status(204).end();
  });
}

yardimTablosu('/tani-sozlugu', 'recete_tani_sozlugu', 't.kaynak, t.kisaltma', (b) => {
  const kodlar = tanilar(b.icd, 'ICD-10 kodları');
  if (!kodlar.length) hata('En az bir ICD-10 kodu yazın');
  return {
    kisaltma: metin(b.kisaltma, 'Kısaltma', 100, true),
    aciklama: metin(b.aciklama, 'Açıklama', 200),
    icd: kodlar.join(', '),
    dayanak: metin(b.dayanak, 'Kaynak', 200),
    dogrulandi: evetHayir(b.dogrulandi, 'Doğrulandı')
  };
});

const ATC_BASI = /^[A-Z][0-9]{2}([A-Z]([A-Z]([0-9]{2})?)?)?$/;
yardimTablosu('/dikkat-kurallari', 'recete_dikkat_kurallari', 't.kaynak, t.ad', (b) => {
  const icd = RK.liste(metin(b.icd, 'Tanı grupları', 300)).map((x) => x.toUpperCase());
  for (const x of icd) if (!/^[A-Z][0-9]{1,2}(\.[0-9]{1,2})?$/.test(x)) hata(`"${x.slice(0, 20)}" geçerli bir ICD-10 başlangıcı değil (örnek: R04, J45.0)`);
  const atc = RK.liste(metin(b.atc, 'ATC grupları', 300)).map((x) => x.toUpperCase());
  for (const x of atc) if (!ATC_BASI.test(x)) hata(`"${x.slice(0, 20)}" geçerli bir ATC başlangıcı değil (örnek: M01A)`);
  const anahtar = RK.liste(metin(b.anahtar, 'Etken madde', 500));
  if (anahtar.some((x) => RK.katla(x).length < 3)) hata('Etken madde en az 3 harf olmalı');
  const profilaksi = evetHayir(b.profilaksi, 'Profilaksi');
  if (!icd.length && !atc.length && !anahtar.length && !profilaksi) hata('En az bir koşul yazın: tanı, etken madde, ATC ya da profilaksi notu');
  const soru = metin(b.soru, 'Soru', 500, true);
  if (!soru.endsWith('?')) hata('Hekime ya da hastaya sorulacak bir soru yazın; soru işaretiyle bitmeli');
  if (b.seviye !== 'bilgi' && b.seviye !== 'incele') hata('Sonuç "bilgi" ya da "incele" olmalı');
  const gunEsigi = sayi(b.gun_esigi, 'Gün sınırı', 1, 365, true);
  if (gunEsigi != null && !profilaksi) hata('Gün sınırı yalnız profilaksi kuralında kullanılır');
  return {
    ad: metin(b.ad, 'Kural adı', 100, true),
    icd: icd.join(', ') || null,
    anahtar: anahtar.join(', ') || null,
    atc: atc.join(', ') || null,
    profilaksi,
    gun_esigi: gunEsigi,
    seviye: b.seviye,
    soru,
    aktif: b.aktif == null ? 1 : evetHayir(b.aktif, 'Açık/kapalı'),
    dogrulandi: evetHayir(b.dogrulandi, 'Doğrulandı')
  };
});

// Tanı arama: sözlük kayıtları önce, sonra yüklü EK-4/D listesindeki ICD-10 adları. Yalnız aday döner; hiçbir şey seçilmez.
const ADAY_SINIRI = 20;
router.get(
  '/tani-ara',
  hataYakala((req, res) => {
    const ham = tek(req.query.q).trim();
    if (ham.length > 50) hata('Arama en fazla 50 karakter olabilir');
    const q = RK.katla(ham);
    if (q.length < 2) hata('Aramak için en az 2 harf yazın');
    const kod = /^[A-Z][0-9]{1,2}\.?[0-9]{0,2}$/.test(ham.toUpperCase()) ? ham.toUpperCase().replace('.', '') : '';
    const uyar = (icd, yazi) => (kod && icd.replace('.', '').startsWith(kod)) || RK.katla(yazi).includes(q);

    const sozluk = db.prepare('SELECT * FROM recete_tani_sozlugu ORDER BY dogrulandi DESC, kaynak, kisaltma').all();
    const adlar = db.prepare('SELECT icd, MIN(ad) AS ad FROM sgk_ek4d_icd GROUP BY icd ORDER BY icd').all().filter((x) => ICD.test(x.icd));
    const listeAdi = new Map(adlar.map((x) => [x.icd, x.ad]));
    const adaylar = new Map();
    for (const s of sozluk) {
      for (const icd of RK.liste(s.icd)) {
        if (adaylar.has(icd) || !uyar(icd, `${s.kisaltma} ${s.aciklama || ''}`)) continue;
        adaylar.set(icd, { icd, ad: s.aciklama || s.kisaltma, kisaltma: s.kisaltma, liste_adi: listeAdi.get(icd) || null, dayanak: s.dayanak, kaynak: 'sozluk', dogrulandi: !!s.dogrulandi });
      }
    }
    for (const x of adlar) {
      if (!adaylar.has(x.icd) && uyar(x.icd, x.ad || '')) adaylar.set(x.icd, { icd: x.icd, ad: x.ad || x.icd, kisaltma: null, liste_adi: x.ad, dayanak: 'SUT EK-4/D', kaynak: 'liste', dogrulandi: null });
    }
    const uyarilar = [];
    if (!sozluk.length) uyarilar.push('Tanı sözlüğü boş; kısaltmalar aranamadı. Tanı sözlüğü bölümünden kayıt ekleyebilirsiniz.');
    if (!adlar.length) uyarilar.push('SGK EK-4/D listesi yüklü değil; yalnız tanı sözlüğünde arandı. Listeyi SUT / ICD-10 sayfasından yükleyebilirsiniz.');
    const tum = [...adaylar.values()];
    res.json({ adaylar: tum.slice(0, ADAY_SINIRI), fazla: tum.length > ADAY_SINIRI, sozluk_sayisi: sozluk.length, liste_sayisi: adlar.length, uyarilar });
  })
);

// ---- Bekleyen recete numaralarini Medula'dan doldur ----
// Kaynak 1: daha once Medula'dan alinip satis olarak kaydedilmis receteler (medula_receteler; ag gerekmez).
// Kaynak 2: Medula baglantisi hazirsa (kullanici bilgileri ve eczane kodu girilmis ya da deneme modu)
// son gunlerin "gunluk stok bilgisi" sorgusu. Bu servis tani ve hasta bilgisi vermez: yalnizca ilaclar,
// adetler, recete tarihi ve "raporlu" bilgisi doldurulur. Canli Medula'da denenmemistir.
const MEDULA_GUN_SINIRI = 7;

function yereldenMedula(subeId, no) {
  const r = db.prepare('SELECT recete_no, recete_tarihi, satis_id FROM medula_receteler WHERE sube_id = ? AND recete_no = ? AND silindi = 0 ORDER BY id DESC LIMIT 1').get(subeId, no);
  if (!r || !r.satis_id) return null;
  const ilaclar = db
    .prepare('SELECT k.ilac_id, k.ilac_adi AS ad, k.adet, i.barkod FROM satis_kalemleri k LEFT JOIN ilaclar i ON i.id = k.ilac_id WHERE k.satis_id = ? ORDER BY k.id')
    .all(r.satis_id);
  return { recete_no: r.recete_no, recete_tarihi: r.recete_tarihi, raporlu: false, ilaclar };
}

// Medula verisini Recete Kontrol girdisine cevirir (girdiCoz ile ayni dogrulamadan gecer)
function medulaGirdisi(v) {
  return girdiCoz({
    recete_no: v.recete_no,
    recete_tarihi: v.recete_tarihi || null,
    rapor: v.raporlu ? { var: true } : null,
    kalemler: v.ilaclar.slice(0, KALEM_SINIRI).map((i) => {
      const ilac = i.ilac_id ? ilacGetir.get(i.ilac_id) : null;
      return {
        ilac_id: ilac ? ilac.id : null,
        barkod: i.barkod ? String(i.barkod).slice(0, 30) : null,
        ad: String(i.ad || (ilac && ilac.ad) || i.barkod || 'Medula ilacı').trim().slice(0, 200),
        adet: Math.min(99, Math.max(1, Math.round(Number(i.adet) || 1)))
      };
    })
  });
}

// Adim f: canli Medula esitlemesinden sonra cagrilir (kamu/medula.js). Anahtar kapaliysa hicbir sey yapmaz.
// Recete zaten kontrol edildiyse atlanir; bekleyen (ilacsiz) kayit varsa doldurulur, yoksa yeni kayit acilir.
function medulaReceteleriniKontrolEt(subeId, kullaniciId, receteler) {
  const sonuc = { eklenen: 0, doldurulan: 0, atlanan: 0, hatali: 0 };
  if (!ayarGetir().medula_otomatik) return { ...sonuc, kapali: true };
  const varMi = db.prepare('SELECT * FROM recete_kontrolleri WHERE sube_id = ? AND recete_no = ? ORDER BY id LIMIT 1');
  const ekle = db.prepare(
    `INSERT INTO recete_kontrolleri (sube_id, recete_no, recete_tarihi, rapor, kalemler, recete_nedenleri, sonuc, olusturan_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const doldur = db.prepare(
    `UPDATE recete_kontrolleri SET recete_tarihi = ?, rapor = ?, kalemler = ?, recete_nedenleri = ?, sonuc = ?, guncelleme = datetime('now') WHERE id = ? AND sonuc IS NULL`
  );
  for (const r of receteler || []) {
    const no = String(r.recete_no || '').toUpperCase();
    if (!no) continue;
    try {
      const eski = varMi.get(subeId, no);
      if (eski && eski.sonuc) {
        sonuc.atlanan++;
        continue;
      }
      const g = medulaGirdisi({ ...r, recete_no: no, raporlu: (r.ilaclar || []).some((x) => x.raporlu), ilaclar: (r.ilaclar || []).filter((x) => x.barkod || x.ad) });
      if (!g.kalemler.length) {
        sonuc.hatali++;
        continue;
      }
      const s = calistir(g);
      const args = [g.recete_tarihi, JSON.stringify(g.rapor), JSON.stringify(s.kalemler), JSON.stringify(s.recete_nedenleri), s.sonuc];
      if (eski) {
        doldur.run(...args, eski.id);
        sonuc.doldurulan++;
      } else {
        ekle.run(subeId, no, ...args, kullaniciId || null);
        sonuc.eklenen++;
      }
    } catch (err) {
      // Bir recete bozuksa digerleri yine kontrol edilir; Medula aktarimi bundan etkilenmez
      sonuc.hatali++;
      console.error('Medula recetesi otomatik kontrol edilemedi', no, err.message);
    }
  }
  return sonuc;
}

router.post('/medula-doldur', async (req, res, next) => {
  try {
    const b = req.body || {};
    const sube = req.user.sube_id;
    if (b.ids != null && !(Array.isArray(b.ids) && b.ids.length <= 200 && b.ids.every((x) => Number.isSafeInteger(x) && x > 0))) hata('Reçete seçimi geçersiz');
    const gun = b.gun == null ? 3 : b.gun;
    if (!Number.isInteger(gun) || gun < 1 || gun > MEDULA_GUN_SINIRI) hata(`Gün sayısı 1–${MEDULA_GUN_SINIRI} arasında olmalı`);
    let bekleyen = db.prepare("SELECT * FROM recete_kontrolleri WHERE sube_id = ? AND sonuc IS NULL AND recete_no IS NOT NULL AND (kalemler IS NULL OR kalemler IN ('', '[]')) ORDER BY id LIMIT 500").all(sube);
    if (b.ids) {
      const secili = new Set(b.ids);
      bekleyen = bekleyen.filter((k) => secili.has(k.id));
    }
    const medula = require('../kamu/medula');
    const durum = medula.durum(sube);
    const cevap = { doldurulan: [], bulunamayan: [], hatali: [], medula: { mod: durum.mod, hazir: durum.hazir, sorgulanan_gun: [] }, uyari: null };
    if (!bekleyen.length) return res.json(cevap);

    const bulunan = new Map();
    for (const k of bekleyen) {
      const v = yereldenMedula(sube, k.recete_no);
      if (v) bulunan.set(k.recete_no, { veri: v, kaynak: 'yerel' });
    }
    const kalan = () => bekleyen.filter((k) => !bulunan.has(k.recete_no));
    if (kalan().length && durum.hazir) {
      for (let i = 0; i < gun && kalan().length; i++) {
        const tarih = yerelGun(-i);
        try {
          const v = await medula.gunlukReceteler(sube, tarih);
          cevap.medula.sorgulanan_gun.push(tarih);
          for (const r of v.receteler) {
            const no = String(r.recete_no || '').toUpperCase();
            if (!bulunan.has(no)) bulunan.set(no, { veri: { ...r, recete_no: no, raporlu: r.ilaclar.some((x) => x.raporlu) }, kaynak: durum.mod === 'deneme' ? 'deneme' : 'medula' });
          }
        } catch (err) {
          // Bir gunun sorgusu basarisiz: kalanlar denenmez, yerelden bulunanlar yine doldurulur
          cevap.uyari = 'Medula sorgusu başarısız: ' + String(err.message).slice(0, 200);
          break;
        }
      }
    } else if (kalan().length) {
      cevap.uyari = 'Medula bağlantısı kurulu değil (Medula & İTS Bağlantısı ekranı); yalnızca daha önce alınmış reçetelerden dolduruldu.';
    }

    const guncelle = db.prepare(
      `UPDATE recete_kontrolleri SET recete_tarihi = ?, rapor = ?, kalemler = ?, recete_nedenleri = ?, sonuc = ?, guncelleme = datetime('now')
       WHERE id = ? AND sonuc IS NULL`
    );
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const k of bekleyen) {
        const f = bulunan.get(k.recete_no);
        if (!f) {
          cevap.bulunamayan.push(k.recete_no);
          continue;
        }
        let g;
        try {
          g = medulaGirdisi(f.veri);
        } catch (err) {
          if (!(err instanceof Hata)) throw err;
          cevap.hatali.push({ recete_no: k.recete_no, hata: err.message });
          continue;
        }
        if (!g.kalemler.length) {
          cevap.hatali.push({ recete_no: k.recete_no, hata: 'Medula kaydında ilaç yok' });
          continue;
        }
        const s = calistir(g);
        const d = guncelle.run(g.recete_tarihi, JSON.stringify(g.rapor), JSON.stringify(s.kalemler), JSON.stringify(s.recete_nedenleri), s.sonuc, k.id);
        if (d.changes) cevap.doldurulan.push({ id: k.id, recete_no: k.recete_no, kaynak: f.kaynak, sonuc: s.sonuc, ilac_sayisi: g.kalemler.length });
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    res.json(cevap);
  } catch (err) {
    if (err instanceof Hata) return res.status(400).json({ error: err.message });
    return next(err);
  }
});

// Ana sayfa karti: bu ayki (ya da ?ay=YYYY-AA) recete kontrol durumu
router.get(
  '/ozet',
  hataYakala((req, res) => {
    const ay = tek(req.query.ay) || yerelGun().slice(0, 7);
    if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(ay)) hata('Ay YYYY-AA biçiminde olmalı');
    const o = db
      .prepare(
        `SELECT COUNT(*) AS toplam,
                SUM(sonuc IS NULL) AS bekleyen,
                SUM(${GECERLI} = 'hatali') AS hatali,
                SUM(${GECERLI} = 'incele') AS incele,
                SUM(${GECERLI} = 'hata_yok') AS hata_yok,
                SUM(kendim_kontrol = 1) AS kendim,
                SUM(sonuc IS NOT NULL AND kendim_kontrol = 0 AND ${GECERLI} <> 'hata_yok') AS bakilacak
         FROM recete_kontrolleri WHERE sube_id = ? AND substr(${sqlYerelGun('olusturma')}, 1, 7) = ?`
      )
      .get(req.user.sube_id, ay);
    for (const k of Object.keys(o)) o[k] = Number(o[k] || 0);
    res.json({ ay, ...o });
  })
);

router.post(
  '/',
  hataYakala((req, res) => {
    const g = girdiCoz(req.body);
    if (!g.kalemler.length) hata('En az bir ilaç girin');
    const s = calistir(g);
    const info = db
      .prepare(
        `INSERT INTO recete_kontrolleri (sube_id, recete_no, recete_tarihi, hasta_yas, hasta_cinsiyet, tanilar, rapor, kagit, kalemler, recete_nedenleri, sonuc, olusturan_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(req.user.sube_id, g.recete_no, g.recete_tarihi, g.hasta_yas, g.hasta_cinsiyet, JSON.stringify(g.tanilar), JSON.stringify(g.rapor), JSON.stringify(g.kagit || {}), JSON.stringify(s.kalemler), JSON.stringify(s.recete_nedenleri), s.sonuc, req.user.id);
    res.status(201).json(disari(db.prepare('SELECT * FROM recete_kontrolleri WHERE id = ?').get(info.lastInsertRowid)));
  })
);

router.get('/:id', (req, res) => {
  const k = kayitGetir(req, req.params.id);
  if (!k) return res.status(404).json({ error: 'Kayıt bulunamadı' });
  res.json(disari(k));
});

// Girdiyi degistirir (bekleyen bir numarayi doldurmak dahil) ve yeniden kontrol eder; elle verilen sonuclar sifirlanir
router.put(
  '/:id',
  hataYakala((req, res) => {
    const k = kayitGetir(req, req.params.id);
    if (!k) return res.status(404).json({ error: 'Kayıt bulunamadı' });
    const g = girdiCoz(req.body);
    if (!g.kalemler.length) hata('En az bir ilaç girin');
    if (!g.recete_no) g.recete_no = k.recete_no;
    g.kagit = kagitBirlestir(g.kagit, g, k);
    const s = calistir(g);
    db.prepare(
      `UPDATE recete_kontrolleri SET recete_no = ?, recete_tarihi = ?, hasta_yas = ?, hasta_cinsiyet = ?, tanilar = ?, rapor = ?, kagit = ?, kalemler = ?, recete_nedenleri = ?,
       sonuc = ?, elle_sonuc = NULL, kendim_kontrol = 0, kontrol_eden_id = NULL, kontrol_zamani = NULL, guncelleme = datetime('now') WHERE id = ?`
    ).run(g.recete_no, g.recete_tarihi, g.hasta_yas, g.hasta_cinsiyet, JSON.stringify(g.tanilar), JSON.stringify(g.rapor), JSON.stringify(g.kagit), JSON.stringify(s.kalemler), JSON.stringify(s.recete_nedenleri), s.sonuc, k.id);
    res.json(disari(db.prepare('SELECT * FROM recete_kontrolleri WHERE id = ?').get(k.id)));
  })
);

// Guncel kurallarla yeniden kontrol (elle verilen sonuclar korunur); ilacsiz kayitta null doner
function yenidenKontrolEt(k) {
  const kalemler = jsonDizi(k.kalemler);
  if (!kalemler.length) return null;
  const g = {
    recete_tarihi: k.recete_tarihi,
    tanilar: jsonDizi(k.tanilar),
    hasta_yas: k.hasta_yas,
    hasta_cinsiyet: k.hasta_cinsiyet,
    rapor: nesneOku(k.rapor),
    kagit: nesneOku(k.kagit),
    kalemler: kalemler.map((x) => ({ ilac_id: x.ilac_id, ad: x.ad, barkod: x.barkod, etken_madde: x.etken_madde, kullanim: x.kullanim, gunluk_doz: x.gunluk_doz, adet: x.adet }))
  };
  const s = calistir(g, kalemler);
  db.prepare("UPDATE recete_kontrolleri SET kalemler = ?, recete_nedenleri = ?, sonuc = ?, elle_sonuc = ?, guncelleme = datetime('now') WHERE id = ?").run(
    JSON.stringify(s.kalemler),
    JSON.stringify(s.recete_nedenleri),
    s.sonuc,
    elleSonuc(s.kalemler, s.recete_nedenleri),
    k.id
  );
  return db.prepare('SELECT * FROM recete_kontrolleri WHERE id = ?').get(k.id);
}

router.post('/:id/yeniden', (req, res) => {
  const k = kayitGetir(req, req.params.id);
  if (!k) return res.status(404).json({ error: 'Kayıt bulunamadı' });
  const yeni = yenidenKontrolEt(k);
  if (!yeni) return res.status(409).json({ error: 'Bu reçeteye henüz ilaç girilmedi' });
  res.json(disari(yeni));
});

// Bir ilacin sonucunu elle degistir; sonuc null ise otomatik sonuca doner
router.put(
  '/:id/sonuc',
  hataYakala((req, res) => {
    const k = kayitGetir(req, req.params.id);
    if (!k) return res.status(404).json({ error: 'Kayıt bulunamadı' });
    const b = req.body || {};
    const kalemler = jsonDizi(k.kalemler);
    const i = sayi(b.kalem, 'İlaç sırası', 0, KALEM_SINIRI, true);
    if (i == null || i >= kalemler.length) hata('İlaç sırası geçersiz');
    if (b.sonuc !== null && !RK.SONUCLAR.includes(b.sonuc)) hata('Sonuç hata_yok, incele, hatali ya da boş olmalı');
    kalemler[i] = { ...kalemler[i], elle_sonuc: b.sonuc, elle_kim: b.sonuc ? req.user.ad_soyad || req.user.kullanici_adi : null, elle_zaman: b.sonuc ? new Date().toISOString() : null };
    const nedenler = jsonDizi(k.recete_nedenleri);
    db.prepare("UPDATE recete_kontrolleri SET kalemler = ?, elle_sonuc = ?, kontrol_eden_id = ?, kontrol_zamani = datetime('now'), guncelleme = datetime('now') WHERE id = ?").run(
      JSON.stringify(kalemler),
      elleSonuc(kalemler, nedenler),
      req.user.id,
      k.id
    );
    res.json(disari(db.prepare('SELECT * FROM recete_kontrolleri WHERE id = ?').get(k.id)));
  })
);

router.post(
  '/:id/kendim',
  hataYakala((req, res) => {
    const k = kayitGetir(req, req.params.id);
    if (!k) return res.status(404).json({ error: 'Kayıt bulunamadı' });
    const d = req.body && req.body.deger;
    if (typeof d !== 'boolean') hata('Değer evet/hayır olmalı');
    if (d && k.sonuc == null) return res.status(409).json({ error: 'Önce reçetenin ilaçlarını girip kontrol edin' });
    db.prepare("UPDATE recete_kontrolleri SET kendim_kontrol = ?, kontrol_eden_id = ?, kontrol_zamani = CASE WHEN ? THEN datetime('now') ELSE NULL END, guncelleme = datetime('now') WHERE id = ?").run(
      d ? 1 : 0,
      d ? req.user.id : null,
      d ? 1 : 0,
      k.id
    );
    res.json(disari(db.prepare('SELECT * FROM recete_kontrolleri WHERE id = ?').get(k.id)));
  })
);

router.post(
  '/:id/not',
  hataYakala((req, res) => {
    const k = kayitGetir(req, req.params.id);
    if (!k) return res.status(404).json({ error: 'Kayıt bulunamadı' });
    const m = metin(req.body && req.body.metin, 'Not', NOT_UZUNLUK, true);
    db.prepare('INSERT INTO recete_kontrol_notlari (kontrol_id, kullanici_id, metin) VALUES (?, ?, ?)').run(k.id, req.user.id, m);
    res.status(201).json(disari(k));
  })
);

// Bu receteden gorev ac: baslik ve aciklama sorunlu ilaclarin nedenlerinden; etiketler eczacinin secimi
router.post(
  '/:id/gorev',
  hataYakala((req, res) => {
    const k = kayitGetir(req, req.params.id);
    if (!k) return res.status(404).json({ error: 'Kayıt bulunamadı' });
    const b = req.body || {};
    const { etiketCoz } = require('../gorevEtiketleri');
    const et = etiketCoz(b.etiketler);
    if (et.hata) hata(et.hata);
    if (b.oncelik != null && !['dusuk', 'orta', 'yuksek'].includes(b.oncelik)) hata('Geçersiz öncelik');
    let atanan = null;
    if (b.atanan_kullanici_id != null && b.atanan_kullanici_id !== '') {
      atanan = Number(b.atanan_kullanici_id);
      if (!Number.isSafeInteger(atanan) || !db.prepare('SELECT 1 FROM kullanicilar WHERE id = ? AND sube_id = ? AND aktif = 1').get(atanan, req.user.sube_id)) hata('Görevin atanacağı kişi bu şubede bulunamadı');
    }
    const not = metin(b.not, 'Not', 500);
    const kalemler = jsonDizi(k.kalemler);
    const sorunlu = kalemler.filter((x) => (x.elle_sonuc || x.sonuc) !== 'hata_yok');
    const satirlar = [];
    for (const n of jsonDizi(k.recete_nedenleri).filter((n) => n.seviye !== 'bilgi')) satirlar.push('- ' + n.metin);
    for (const x of sorunlu) {
      satirlar.push(`${x.ad}: ${RK.SONUC_ADLARI[x.elle_sonuc || x.sonuc] || ''}`);
      for (const n of (x.nedenler || []).filter((n) => n.seviye === 'hatali' || n.seviye === 'incele').slice(0, 3)) satirlar.push('  - ' + n.metin);
    }
    if (not) satirlar.unshift(not);
    let aciklama = satirlar.join('\n');
    if (aciklama.length > 2000) aciklama = aciklama.slice(0, 1990) + '\n…';
    const no = k.recete_no || '#' + k.id;
    const baslik = (`Reçete ${no}` + (sorunlu.length ? `: ${sorunlu.map((x) => x.ad).slice(0, 2).join(', ')}${sorunlu.length > 2 ? ` +${sorunlu.length - 2}` : ''}` : '')).slice(0, 200);
    const id = db
      .prepare('INSERT INTO gorevler (sube_id, baslik, aciklama, atanan_kullanici_id, olusturan_kullanici_id, oncelik, etiketler, recete_kontrol_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(req.user.sube_id, baslik, aciklama || null, atanan, req.user.id, b.oncelik || (et.etiketler.includes('acil') ? 'yuksek' : 'orta'), JSON.stringify(et.etiketler), k.id).lastInsertRowid;
    const g = db.prepare('SELECT * FROM gorevler WHERE id = ?').get(id);
    res.status(201).json({ ...g, etiketler: et.etiketler });
  })
);

router.delete('/:id', yonetici, (req, res) => {
  const k = kayitGetir(req, req.params.id);
  if (!k) return res.status(404).json({ error: 'Kayıt bulunamadı' });
  db.prepare('DELETE FROM recete_kontrolleri WHERE id = ?').run(k.id);
  res.status(204).end();
});

module.exports = router;
module.exports.medulaReceteleriniKontrolEt = medulaReceteleriniKontrolEt;
