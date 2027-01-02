// Fatura arsivi (yalnizca eczaci/yonetici): telefonla taranan faturalar ve e-fatura XML'leri.
// Fotograflar yapay zeka bagliysa arka planda okunur; sonuc tabloya yazilir ve web panelinde duzeltilebilir.
const express = require('express');
const { createHash } = require('node:crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { db, baseDb, dbContext, ekstreIzlemeDeposu, ayarOku, ayarYaz } = require('../db');
const { globKalibi, sqlTurkceSira } = require('../aramaMetni');
const { requireRole } = require('../auth');
const { arkaIs } = require('../yazmaKilidi');
const { dosyadanFatura, netBirim, XML_ALAN_YOLLARI } = require('../eFatura');
const {
  qrCoz, normalize, qrUygula, vadeTamamla, sayiCoz, kontrolEt, tutarsizAlanlar, kdvDilimleriCoz, duzeltmeHatasi, yapayZekaIleOku, kalemGuveni,
  yapisalKaynaklar, kaynaklariYaz, elleDuzeltmeKaynaklari, guncelKaynaklar, kaynakGecmisi, okumaKaydiYaz, kaynakOzeti,
  okumaKayitlari, okumaHataKodu, disAktarimOnayiEkle, disAktarimOnayiKullan
} = require('../faturaOku');
const { faturaSatirMaliyetleri, kurus: tutarKurus, para: kurusTutar } = require('../faturaMaliyet');
const { alisDonemi } = require('../alisDonem');
const { VARSAYILAN_ESIK, esikOku, fiyatGecmisi, faturaSatirKiyasi, depoKiyasi, donemMaliyetDegisimleri } = require('../alisGecmisi');
const { metindenFaturaCoz, alanKaynaklari, belgeTipiBul, iadeBilgileri } = require('../faturaMetinCoz');
const { asistanEtkinMi } = require('../asistan');
const { kaliciIzinAcikMi, kaliciIzinOku, kaliciIzinYaz } = require('../faturaYzIzni');
const OG = require('../faturaOgrenme');
const YD = require('../faturaYzDenetim');
const YK = require('../faturaYzKullanimi');
const { qrMaskele, MaskeHatasi, NEDEN_METNI } = require('../faturaKisiselMaske');
const sayfaIsi = require('../faturaSayfaIsi');
const { gorselBoyutu } = require('../jpegGri');
const { turBul } = require('../urunGorsel');
const { xlsxYaz } = require('../xlsxYaz');
const { toCsv } = require('../export');
const agirIs = require('../agirIs');
const { bosBirimler, birimSorusu, otomatikStogaAl, stokBeklemesi, stokBeklemeleri } = require('../faturaOtomatikStok');
const { bekleyenFiyatlar } = require('../alisFiyati');
const FT = require('../faturaTedarikcisi');
const FK = require('../faturaKendi');
const Rehber = require('../ilacRehberi');
const { urunMetniKosulu } = require('../aramaMetni');
const { yazilmayanBorc, yazilmayanBorcuYaz, borcuYazilmayanFaturalar, arsivsizBorcuYaz } = require('../malKabulBorc');
const { koliTuru, satirCarpani, satirBilgisi: koliBilgisi } = require('../koliCarpani');
const { onizlemeHazirla, faturaOnizlemeTeslimleri, kabulGeriAlVeIsle } = require('./malKabul');
const { mfKaydi, mfBelirsizSatirlar, mfUyarilariniTasi, kontrolListesi, isaretsizSorunlar, birlesikKurallar } = require('../faturaKontrol');
const {
  tedarikciAnahtari, resmiListedeBul, sadeBarkod, barkodlaBul, adBenziyor, adOnaylariniYaz, hafizadanEslestir, hafizayaYaz, hafizaListele, hafizaGecmisi, hafizaDuzelt, hafizaSil,
  gecmisiGeriAl, sablonImzasi, sablonuDogrula, sablonListele, sablonKaldir
} = require('../faturaEslesme');
const { kilitHatasi, kilitliyseReddet, kilitNedeni } = require('../donemKilidi');
const { FATURA_ILERI_GUN, yerelGun, sqlYerelGun, damgaYerelGun } = require('../zaman');
const { cariHareketleri } = require('../cariDonem');
const { depoEkstreAyristir, depoEkstreTablolardan, karsilastir } = require('../depoEkstre');
const { dosyadanTablolar } = require('../veriOkuyucu');
const { zipDosyalari, dosyaOku } = require('../xlsxOku');
const { tarihCoz } = require('../bankaEkstre');
const { acikFaturalar } = require('./tedarikciler');
const {
  dosyaOzeti, ozetBagla, ozetleriOku, belgeAdaylari, adayBilgileri, yuklemeKarari, belgeAnahtari, ortakSayfaUyarilari, faturaNoAnahtari
} = require('../faturaKimligi');
const FB = require('../faturaBelge');
const {
  FATURA_YETKILERI, faturaYetki, baslikKontrolu, revizyonOku, gerekceOku, sayfaOnbellekBasliklari, etagYaz,
  anlikGoruntu, bagliMaliHareket, revizyonArtir, revizyonCakismasi, revizyonCakismasiYaniti, tersIslemVarMi, olayKaydet, gecmisListele
} = require('../faturaGecmisi');
const {
  TUM_BELGE_TURLERI, BELGE_ADI, BELGE_KISA,
  belgeTuruOku, belgeTuruCoz, stogaAlinabilirMi, cariyeIslenebilirMi,
  iadeNedeniCoz, fiyatFarkiCoz, kaynakFaturaDogrula, iadeKalemleriniDogrula,
  iadeOzeti, cariTersKayitOlustur, TERSLENMEMIS, ayniIadeHareketi
} = require('../faturaHareketi');
const {
  ocrMetniTemizle, etiketleriCoz, arsivAra, urunBelgeleri, arsivBilgisiGuncelle
} = require('../faturaArsiv');

const OSS = require('../odemeSekliServis');
const { ODEME_SEKILLERI, ODEME_SEKLI_ADI, tedarikciVadesi } = require('../odemeSekli');

const { servisYaniti, yanitla } = require('../servis');
const { iskontoFiyatta } = require('../../public/mobil/sayi-oku.js');
const router = express.Router();
router.use(baslikKontrolu);
const faturaYetkiliMi = (user, islem) => require('../auth').rolUygunMu(user, FATURA_YETKILERI[islem]);
const EN_FAZLA_SAYFA = 6;
const SAYFA_SINIRI = 4 * 1024 * 1024;

function klasor(id) {
  // Demo: her ziyaretcinin kendi veritabani var, dosyalar da ayri klasorde durur
  const alan = process.env.ECZAM_DEMO === '1' && require('../db').dbContext.getStore();
  if (alan) {
    const { file } = alan.prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get();
    return path.join(path.dirname(file), 'faturalar', path.basename(file), String(Number(id)));
  }
  const kok = process.env.ECZAM_FATURA_KLASORU
    || (process.env.ECZANEM_DB_PATH === ':memory:' ? path.join(os.tmpdir(), `eczam-fatura-${process.pid}`)
      : path.join(process.env.ECZANEM_DB_PATH ? path.dirname(process.env.ECZANEM_DB_PATH) : path.join(__dirname, '..', '..', 'data'), 'fatura-gorselleri'));
  return path.join(kok, String(Number(id)));
}
const TUR = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
function sayfalar(id) {
  const k = klasor(id);
  if (!fs.existsSync(k)) return [];
  return fs
    .readdirSync(k)
    .filter((d) => /^\d+\.(jpg|png|webp)$/.test(d))
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
    .map((d) => ({ yol: path.join(k, d), tur: TUR[d.split('.')[1]] }));
}

const faturaGetir = (id, subeId) => db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(id, subeId);
const kalemlerGetir = (id) => db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(id);
const y2 = (n) => Math.round(n * 100) / 100;
// Tutar kuruş tamsayısıyla yuvarlanır (ondalık metin üzerinden); float hatası olmaz
const y2Kurus = (n) => kurusTutar(tutarKurus(n));
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const adiOlanKalem = (k) => k && (typeof k.urun_adi === 'string' || typeof k.urun_adi === 'number') && String(k.urun_adi).trim() !== '';
function maliyetGirdileriniNormalizeEt(girdi) {
  const veri = normalize(girdi);
  const kaynak = girdi.kalemler.filter(adiOlanKalem);
  veri.kalemler.forEach((k, i) => {
    // Aralık ve boş alan denetimi normalize'de kalır. Birim fiyat, tutar gibi iki haneye yuvarlanmaz.
    if (k.birim_fiyat !== null) k.birim_fiyat = sayiCoz(kaynak[i].birim_fiyat);
  });
  return veri;
}
function kayitUyarilari(veri, xml) {
  // XML satır tutarı belge paylarını içerebilir. Ayrıştırıcı liste fiyatını belge paylarından önce denetler.
  return kontrolEt(xml ? { ...veri, kalemler: veri.kalemler.map((k) => ({ ...k, birim_fiyat: null })) } : veri);
}
function sonAlisMaliyetleri(fatura, kalemler) {
  const ilaclar = [...new Set(kalemler.map((satir) => satir.ilac_id).filter(Boolean))];
  if (!ilaclar.length || fatura.para_birimi !== 'TRY' || belgeTuruOku(fatura) !== 'alis') return new Map();
  const tarih = fatura.tarih || damgaYerelGun(fatura.olusturma);
  if (!tarih) return new Map();
  const yerler = ilaclar.map(() => '?').join(',');
  const sonAlislar = db.prepare(`
    SELECT ilac_id, birim_maliyet FROM (
      SELECT k.ilac_id, k.birim_maliyet, ROW_NUMBER() OVER (
        PARTITION BY k.ilac_id ORDER BY date(COALESCE(m.fatura_tarihi, m.tarih)) DESC, m.id DESC, k.id DESC
      ) AS sira
      FROM mal_kabul_kalemleri k JOIN mal_kabulleri m ON m.id = k.mal_kabul_id
      LEFT JOIN faturalar onceki ON onceki.id = m.fatura_id
      WHERE k.ilac_id IN (${yerler}) AND m.sube_id = ?
        AND date(COALESCE(m.fatura_tarihi, m.tarih)) <= ?
        AND (m.fatura_id IS NULL OR m.fatura_id <> ?) AND m.id <> ? AND m.geri_alma_tarihi IS NULL
        AND (m.fatura_id IS NULL OR onceki.para_birimi = 'TRY')
    ) WHERE sira = 1`
  ).all(...ilaclar, fatura.sube_id, tarih, fatura.id, fatura.mal_kabul_id ?? 0);
  return new Map(sonAlislar.map((satir) => [satir.ilac_id, satir.birim_maliyet]));
}
// Katalogdaki urunle eslesen satirlara mevcut alis/satis fiyatini ve degisimi ekler
const MF_BAYRAGI = { kod: 'mf_belirsiz', seviye: 'orta', metin: 'Mal fazlası (MF) okunamadı; belgeye bakıp yazın' };
function fiyatBilgisiEkle(kalemler, fatura) {
  const ilacIdleri = [...new Set(kalemler.map((k) => k.ilac_id).filter(Boolean))];
  const katalog = new Map();
  for (let i = 0; i < ilacIdleri.length; i += 500) {
    const parca = ilacIdleri.slice(i, i + 500);
    const urunler = db.prepare(`SELECT id, ad, alis_fiyati, satis_fiyati FROM ilaclar WHERE id IN (${parca.map(() => '?').join(',')})`).all(...parca);
    for (const urun of urunler) katalog.set(urun.id, urun);
  }
  const sonAlislar = sonAlisMaliyetleri(fatura, kalemler);
  const gecmis = faturaSatirKiyasi(db, fatura, kalemler, { esik: zamEsigi(fatura.sube_id) });
  const maliyetler = faturaSatirMaliyetleri(fatura, kalemler);
  const mfBelirsiz = new Set(mfBelirsizSatirlar(fatura.uyarilar, kalemler));
  return kalemler.map((k, i) => {
    const n = netBirim(k);
    const maliyet = maliyetler[i];
    const u = katalog.get(k.ilac_id);
    // Katalogdaki alis fiyati MF dahil birim maliyettir; karsilastirma da ayni temelde yapilir
    // Koli satırında kutu başına bölünür; çarpanı bilinmeyen kolinin kutu maliyeti yoktur
    const carpan = satirCarpani(fatura, k);
    const yeni = maliyet.birim_maliyet_dahil === null || !carpan ? null : maliyet.birim_maliyet_dahil / carpan;
    const degisim = fatura.para_birimi === 'TRY' && u && u.alis_fiyati > 0 && yeni !== null ? y2(((yeni - u.alis_fiyati) / u.alis_fiyati) * 100) : null;
    const koli = koliBilgisi(fatura, k);
    const satir = { ...k, ...(koli ? { koli } : {}), net_birim_haric: n.haric, net_birim_dahil: n.dahil, birim_maliyet: yeni, maliyet, katalog_ad: u ? u.ad : null, katalog_alis: u ? u.alis_fiyati : null, katalog_satis: u ? u.satis_fiyati : null, alis_degisim: degisim, son_alis_maliyeti: sonAlislar.get(k.ilac_id) ?? null, gecmis_maliyet: gecmis.get(k.id) ?? null };
    const { guven, uyari_bayraklari } = kalemGuveni(satir);
    if (!mfBelirsiz.has(i)) return { ...satir, guven, uyari_bayraklari };
    return { ...satir, mf_belirsiz: true, guven: guven === 'yuksek' ? 'orta' : guven, uyari_bayraklari: [MF_BAYRAGI, ...uyari_bayraklari] };
  });
}

// Barkodu katalogdaki urunle eslestir (mal kabul ve stok icin).
// Sorgu her cagrida hazirlanir: modul yuklenirken hazirlanan sorgu ana veritabanina baglanir ve
// demo modunda (her ziyaretcinin kendi veritabani) barkod yanlis veritabaninda aranirdi.
const barkodlaIlac = { get: (barkod) => barkodlaBul(barkod)?.ilac };
const idIleIlac = { get: (id) => db.prepare('SELECT id FROM ilaclar WHERE id = ?').get(id) };
// Tedarikçinin satırdaki ürün kodu: kısa metin, yoksa boş (Paket 19)
const urunKoduOku = (v) => {
  if (v === undefined) return undefined;
  const kod = typeof v === 'string' || typeof v === 'number' ? String(v).trim().replace(/\s+/g, ' ') : '';
  return kod && kod.length <= 60 ? kod : null;
};

// baglantilar: satir sirasina gore elle kurulan katalog baglantilari (ilac_id).
// tedarikci: { tedarikci_ad, tedarikci_vkn } (hafiza icin). Bagli satirin kaynagi: barkod > elle > hafiza
// (once tedarikci urun kodu, sonra ad ya da katalogda olmayan barkod; yalnizca faturanin subesinde ogrenilen).
// Ad/doz/ambalaj benzerligi kendiliginden baglamaz, kontrol listesinde oneri olur (faturaEslesme.js).
// Mevcut satir kimlikleri (id) gelen kalemde eslesiyorsa yerinde guncellenir; eski satir id'si yeniden yazilmaz.
function kalemleriYaz(faturaId, kalemler, baglantilar = [], tedarikci = null, kalemIdleri = [], kalemEkleri = [], secenek = {}) {
  const ted = tedarikciAnahtari(tedarikci);
  const subeId = db.prepare('SELECT sube_id FROM faturalar WHERE id = ?').get(faturaId)?.sube_id ?? null;
  const mevcutIdler = new Set(db.prepare('SELECT id FROM fatura_kalemleri WHERE fatura_id = ?').all(faturaId).map((r) => r.id));
  const kullanilanIdler = new Set();
  const ekle = db.prepare(
    `INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, mf, birim, birim_fiyat, iskonto_orani, kdv_orani, kdv_tutari, tutar, ilac_id, ilac_kaynak, parti_no, skt, kaynak_kalem_id, iade_nedeni, urun_kodu, psf)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const guncelle = db.prepare(
    `UPDATE fatura_kalemleri
     SET sira = ?, urun_adi = ?, barkod = ?, miktar = ?, mf = ?, birim = ?, birim_fiyat = ?, iskonto_orani = ?, kdv_orani = ?, kdv_tutari = ?, tutar = ?, ilac_id = ?, ilac_kaynak = ?, parti_no = ?, skt = ?, kaynak_kalem_id = ?, iade_nedeni = ?, urun_kodu = ?, psf = ?
     WHERE id = ? AND fatura_id = ?`
  );
  const korunan = [];
  kalemler.forEach((k, i) => {
    const ek = kalemEkleri[i] || {};
    const urunKodu = ek.urun_kodu !== undefined ? ek.urun_kodu : (urunKoduOku(k.urun_kodu) ?? null);
    const satir = { ...k, urun_kodu: urunKodu };
    // Belgede bulunmayan alan NULL yazılır (Node 22 ve 24 undefined bağlamayı reddeder)
    const alanlar = [k.urun_adi, k.barkod, k.miktar, k.mf || null, k.birim, k.birim_fiyat, k.iskonto_orani, k.kdv_orani, k.kdv_tutari, k.tutar].map((v) => v ?? null);
    let ilac = k.barkod ? barkodlaIlac.get(k.barkod) : null;
    let kaynak = ilac ? 'barkod' : null;
    if (!ilac) {
      const elle = baglantilar[i];
      if (Number.isSafeInteger(elle) && elle > 0) ilac = idIleIlac.get(elle) || null;
      if (ilac) kaynak = 'elle';
    }
    // Hafiza yalnizca baglanti hic gonderilmediyse: gecersiz bir urun numarasi gonderilirse satir bagsiz kalir
    const elleGonderildi = baglantilar[i] !== null && baglantilar[i] !== undefined;
    if (!ilac && !elleGonderildi && subeId) {
      const h = hafizadanEslestir(subeId, ted, satir);
      if (h && h.ilac) {
        ilac = h.ilac;
        kaynak = 'hafiza';
      }
    }
    // Elle kurulan baglanti ogrenilir (hafizadan gelen baglanti tekrar yazilmaz: kullanim sayisi sisirilmesin)
    if (kaynak === 'elle') hafizayaYaz({ subeId, ted, kalem: satir, ilacId: ilac.id, kullaniciId: secenek.kullaniciId ?? null, faturaId });
    const kaynakKalemId = ek.kaynak_kalem_id ?? null;
    const satirIadeNedeni = ek.iade_nedeni ?? null;
    const hedefId = Number(kalemIdleri[i]);
    if (Number.isSafeInteger(hedefId) && mevcutIdler.has(hedefId) && !kullanilanIdler.has(hedefId)) {
      kullanilanIdler.add(hedefId);
      korunan.push(hedefId);
      guncelle.run(i + 1, ...alanlar, ilac ? ilac.id : null, kaynak, k.parti_no ?? null, k.skt ?? null, kaynakKalemId, satirIadeNedeni, urunKodu, k.psf ?? null, hedefId, faturaId);
    } else {
      const yeniId = Number(ekle.run(faturaId, i + 1, ...alanlar, ilac ? ilac.id : null, kaynak, k.parti_no ?? null, k.skt ?? null, kaynakKalemId, satirIadeNedeni, urunKodu, k.psf ?? null).lastInsertRowid);
      korunan.push(yeniId);
    }
  });
  if (korunan.length) {
    db.prepare(`DELETE FROM fatura_kalemleri WHERE fatura_id = ? AND id NOT IN (${korunan.map(() => '?').join(',')})`).run(faturaId, ...korunan);
  } else {
    db.prepare('DELETE FROM fatura_kalemleri WHERE fatura_id = ?').run(faturaId);
  }
}
// Ödeme şekli tespiti (peşin/vadeli/haftalık); kullanıcının seçimi korunur
// Belgede/UBL'de ödeme şekli bulunamazsa depo için öğrenilen ya da yapay zekânın bu faturada verdiği şekil uygulanır
function odemeTespiti(id, ubl = null, yz = {}) {
  const f = db.prepare('SELECT sube_id FROM faturalar WHERE id = ?').get(id);
  if (!f) return;
  OSS.odemeSekliniTespitEt(id, f.sube_id, { ubl, metin: yz.metin });
  if (!ubl) OG.odemeUygula(id, f.sube_id, yz);
}
function basligiYaz(id, b, ek = {}) {
  const alanlar = { ...b, ...ek, guncelleme: new Date().toISOString().slice(0, 19).replace('T', ' ') };
  const izinli = [
    'tedarikci_ad', 'tedarikci_vkn', 'fatura_no', 'tarih', 'vade_tarihi', 'ettn', 'para_birimi',
    'mal_hizmet_toplam', 'vade_gunu', 'kdv_dilimleri', 'kdv_haric', 'iskonto', 'kdv', 'toplam', 'notlar', 'durum', 'okuyan', 'uyarilar', 'hata', 'guncelleme',
    'belge_tipi', 'belge_turu', 'kaynak_fatura_id', 'iade_nedeni',
    'fiyat_farki_yonu', 'fiyat_farki_matrah', 'fiyat_farki_kdv', 'fiyat_farki_toplam'
  ];
  // Başlıkla yazılan vade elle girilmiş ya da belgeden okunmuştur; kurala göre bulunan vadeyi ödeme şekli tespiti ardından yazar
  if (alanlar.vade_tarihi !== undefined) db.prepare('UPDATE faturalar SET vade_hesaplanan = 0 WHERE id = ?').run(id);
  // normalize() belge_tipi'ni null dondurebilir; mevcut NOT NULL belge_tipi degerini ezmesin
  if (alanlar.belge_tipi === null || alanlar.belge_tipi === undefined) delete alanlar.belge_tipi;
  // KDV dilimleri veritabaninda JSON metni olarak durur
  if (alanlar.kdv_dilimleri !== undefined && alanlar.kdv_dilimleri !== null && typeof alanlar.kdv_dilimleri !== 'string') alanlar.kdv_dilimleri = JSON.stringify(alanlar.kdv_dilimleri);
  // Ortak sayfa uyarısı, uyarıları yeniden yazan okuma yollarında da korunur
  if (alanlar.uyarilar !== undefined) {
    const sube = db.prepare('SELECT sube_id FROM faturalar WHERE id = ?').get(id)?.sube_id;
    const ortak = ortakSayfaUyarilari(sube, id);
    if (ortak.length) alanlar.uyarilar = JSON.stringify([...new Set([...JSON.parse(alanlar.uyarilar || '[]'), ...ortak])]);
  }
  const set = Object.keys(alanlar).filter((k) => izinli.includes(k));
  if (!set.length) return;
  db.prepare(`UPDATE faturalar SET ${set.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...set.map((k) => (alanlar[k] === undefined ? null : alanlar[k])), id);
}

// Sunucuda yerel okuma sürerken durum "okunuyor", okuyan bu işarettir (okuma bitince "yerel-ocr" ya da boş olur).
// "+stok": yükleyenin otomatik stok seçimi; "+yeniden": yeniden açılışta sürdürülen okuma; "+denemeN": N kez ertelendi;
// "+bekler": şu an okunmuyor, sonraki denemenin zamanı bekleniyor. İşaret kayıtta durduğundan sunucu kapansa da okuma ve
// seçim kaybolmaz.
const YEREL_OKUMA = 'sunucu-ocr';
const yerelOkumaIsareti = ({ otomatikStok = false, yeniden = false, deneme = 0, bekler = false } = {}) => YEREL_OKUMA
  + (otomatikStok ? '+stok' : '') + (yeniden ? '+yeniden' : '') + (deneme ? `+deneme${deneme}` : '') + (bekler ? '+bekler' : '');
function yerelIsaretOku(okuyan) {
  const parcalar = okuyan.split('+');
  return { otomatikStok: parcalar.includes('stok'), yeniden: parcalar.includes('yeniden'), bekler: parcalar.includes('bekler'),
    deneme: Number(parcalar.find((p) => p.startsWith('deneme'))?.slice(6)) || 0 };
}
const yerelOkumaMi = (f) => f?.durum === 'okunuyor' && String(f.okuyan || '').split('+')[0] === YEREL_OKUMA;

const YARIDA_KALAN_OKUMA_UYARISI = 'Okuma yarıda kaldı; yeniden okutun.';
// Açılışta yalnız durum ve uyarı değişir; taslak, kalemler ve sayfalar korunur.
// Okuma kendiliğinden yeniden başlatılmaz; dış hizmete tekrar gönderim kullanıcıya aittir. Sunucunun kendi yerel okuması
// (yerelOkumaIsareti) burada kapatılmaz: dışarı bir şey göndermediğinden açılışta kaldığı yerden sürer (yerelOkumalariSurdur).
function yaridaKalanlariKapat() {
  db.exec('BEGIN IMMEDIATE');
  try {
    const kalanlar = db.prepare("SELECT id, uyarilar, okuyan, durum FROM faturalar WHERE durum = 'okunuyor'").all().filter((f) => !yerelOkumaMi(f));
    const yaz = db.prepare("UPDATE faturalar SET durum = 'kontrol', hata = ?, uyarilar = ? WHERE id = ? AND durum = 'okunuyor'");
    for (const f of kalanlar) {
      let uyarilar;
      try { uyarilar = JSON.parse(f.uyarilar); } catch { /* eski/bozuk uyarı metni de korunur */ }
      if (!Array.isArray(uyarilar)) uyarilar = f.uyarilar ? [f.uyarilar] : [];
      if (!uyarilar.includes(YARIDA_KALAN_OKUMA_UYARISI)) uyarilar.push(YARIDA_KALAN_OKUMA_UYARISI);
      yaz.run(YARIDA_KALAN_OKUMA_UYARISI, JSON.stringify(uyarilar), f.id);
    }
    db.exec('COMMIT');
    return kalanlar.length;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
if (process.env.ECZAM_DEMO !== '1') yaridaKalanlariKapat();

// Demo veritabanlarında aynı fatura numarası bulunabilir; kilit bağlantıya özeldir.
const etkinOkumalar = new WeakMap();
function okumaKilitleri() {
  const baglanti = dbContext.getStore() || baseDb;
  if (!etkinOkumalar.has(baglanti)) etkinOkumalar.set(baglanti, new Set());
  return etkinOkumalar.get(baglanti);
}
// Bilgisayarda boş bellek azsa okuma başlamadan beklenir; bakım (geri yükleme) kilidi bu sırada tutulmaz
async function okumaBellegiBekle(app) {
  if (!app?.locals.faturaSayfaOcr) await sayfaIsi.bellekBekle().catch(() => {});
}
const BELLEK_NOTU = 'Bilgisayarda bellek az; fatura sırada, bellek açılınca okunacak.';
const ERTELEME_NOTU = 'Okuma tamamlanamadı; bilgisayarda bellek az olabilir. Birkaç dakika içinde kendiliğinden yeniden denenecek.';
const beklemeNotu = (f) => {
  if (f.durum !== 'okunuyor' || f.kaynak !== 'foto') return null;
  return sayfaIsi.durum().bellekBekliyor ? BELLEK_NOTU : yerelOkumaMi(f) && yerelIsaretOku(f.okuyan).bekler ? ERTELEME_NOTU : null;
};
function arkaPlandaOkut(app, id, secenekler) {
  const kilitler = okumaKilitleri();
  if (kilitler.has(id)) return;
  kilitler.add(id);
  setImmediate(async () => {
    try {
      // Doğrudan gönderimde yerel okuma çalışmaz; boş bellek beklenmez
      if (!kaliciIzinOku(db.prepare('SELECT sube_id FROM faturalar WHERE id = ?').get(id)?.sube_id).dogrudan) await okumaBellegiBekle(app);
      await arkaIs(async () => {
        if (db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id)?.durum === 'okunuyor') {
          await okut(app, id, secenekler);
        }
      }, { bekle: true });
    } finally {
      kilitler.delete(id);
    }
  });
}

// ---- Paket 18: alan kaynakları ----
// İstemcinin yerel OCR'dan gönderdiği satır konumları: [{ sayfa, genislik, yukseklik, satirlar: [{ metin, x, y, genislik,
// yukseklik, guven }] }]. Bozuk girdi reddedilir; konum yalnız kaynağı göstermek içindir, değeri değiştirmez.
const KONUM_SAYFA_SINIRI = 300;
const KONUM_SATIR_SINIRI = 20000;
function konumlariOku(deger) {
  if (deger === undefined || deger === null) return { konumlar: null };
  if (!Array.isArray(deger) || deger.length > KONUM_SAYFA_SINIRI) return { hata: 'OCR konum bilgisi geçersiz' };
  const olcu = (n) => typeof n === 'number' && Number.isFinite(n) && n >= -1e5 && n <= 1e5;
  let toplam = 0;
  const konumlar = [];
  for (const s of deger) {
    if (!duzNesneMi(s) || !Number.isSafeInteger(s.sayfa) || s.sayfa < 1 || s.sayfa > KONUM_SAYFA_SINIRI || !Array.isArray(s.satirlar)) {
      return { hata: 'OCR konum bilgisi geçersiz' };
    }
    toplam += s.satirlar.length;
    if (toplam > KONUM_SATIR_SINIRI) return { hata: 'OCR konum bilgisi çok büyük' };
    const satirlar = [];
    for (const st of s.satirlar) {
      if (!duzNesneMi(st) || typeof st.metin !== 'string' || st.metin.length > 500
        || ![st.x, st.y, st.genislik, st.yukseklik].every(olcu)
        || (st.guven !== undefined && st.guven !== null && !(olcu(st.guven) && st.guven >= 0 && st.guven <= 100))) {
        return { hata: 'OCR konum bilgisi geçersiz' };
      }
      satirlar.push({ metin: st.metin, x: st.x, y: st.y, genislik: st.genislik, yukseklik: st.yukseklik, guven: st.guven ?? null });
    }
    konumlar.push({ sayfa: s.sayfa, satirlar });
  }
  return { konumlar };
}
// PDF metin katmanı satır kutuları (metin çözücüye giden satırlarla aynı birleştirme)
function pdfKonumlari(pdf) {
  if (!pdf || !Array.isArray(pdf.sayfalar)) return null;
  return pdf.sayfalar.map((s) => ({
    sayfa: s.n,
    satirlar: FB.satirlar(s).map((st) => {
      const x0 = Math.min(...st.ogeler.map((o) => o.x));
      const x1 = Math.max(...st.ogeler.map((o) => o.x + o.g));
      return { metin: FB.hucreler(st).map((h) => h.m).join('  ').replace(/\s+/g, ' ').trim(), x: x0, y: st.y, genislik: x1 - x0, yukseklik: st.h, guven: null };
    })
  }));
}
const ocrMotoruOku = (m) => (typeof m === 'string' && /^[a-z0-9.+_-]{1,40}$/i.test(m) ? m : null);
// Okunan sonucun kaynaklarını ve hassas içerik taşımayan işlem kaydını aynı yazma işleminde yazar.
function okumaKaynaklariniYaz({ fatura, revizyon, kullaniciId, yol, kaynak, motor, sayfaSayisi, sureMs = null }) {
  kaynaklariYaz({ faturaId: fatura.id, subeId: fatura.sube_id, revizyon, kullaniciId, satirlar: kaynak.satirlar });
  okumaKaydiYaz({
    faturaId: fatura.id, subeId: fatura.sube_id, kullaniciId, yol, motor, durum: 'tamam', sayfaSayisi, ozet: kaynakOzeti(kaynak), sureMs
  });
}
const YZ_ONAY_NEDENI = 'Belge yapay zekâya gönderilmedi: bu belge için dış aktarım onayı verilmedi.';
const YZ_ONAY_UYARISI = YZ_ONAY_NEDENI + ' "Yerel OCR ile oku" düğmesini kullanabilir, "Yeniden oku" düğmesinde onay vererek yapay zekâya okutabilir ya da kalemleri elle girebilirsiniz.';

// Yerel OCR ayristirma sonucunu islem icinde faturaya yazar (POST / ve POST /:id/yerel-oku paylasir)
function yerelOcrAnlamliMi(sonuc) {
  const b = sonuc && sonuc.baslik;
  return Boolean(sonuc && (sonuc.kalemler.length || (b && (b.fatura_no || b.toplam !== null || b.tedarikci_ad))));
}
function kesinTekrarlar(fatura, baslik = fatura) {
  return belgeAdaylari(fatura.sube_id, baslik, { haricId: fatura.id }).kesin;
}
// Eski sürümde kısmen yüklenmiş taramalar, yeniden okumayla otomatik onaya da geçemez.
function eksikPdfSayfaHatasi(fatura) {
  if (fatura.kaynak !== 'foto') return null;
  const gereken = FB.ozgunListesi(fatura.id, fatura.sube_id)
    .filter((belge) => belge.uzanti === 'pdf' && belge.okuma_yolu === 'ocr')
    .reduce((toplam, belge) => toplam + (belge.sayfa_sayisi || 0), 0);
  return gereken > fatura.sayfa_sayisi ? {
    kod: 'pdf_sayfa_eksik',
    error: `PDF ${gereken} sayfa, kayıtlı görüntü ${fatura.sayfa_sayisi} sayfa. Sayfalar eksik olduğu için fatura okunamaz veya onaylanamaz.`
  } : null;
}
function okumaUyarilari(fatura, sonuc) {
  const { uyarilar } = belgeAdaylari(fatura.sube_id, sonuc.baslik, { haricId: fatura.id });
  const ortak = ortakSayfaUyarilari(fatura.sube_id, fatura.id);
  return [...new Set([...ortak, ...uyarilar, ...(sonuc.kaynak?.uyarilar || []), ...kontrolEt(sonuc)])].slice(0, 20);
}
function tekrarYaniti(res, adaylar, ek = {}) {
  return res.status(409).json({
    error: 'Bu belgeyle eşleşen başka bir fatura var.', kod: 'kesin_mukerrer',
    adaylar: adayBilgileri(adaylar), ...ek
  });
}
// Okunan ilgili belge numarası kimliğe yalnız aynı şubede, tek ve geçerli alışta çevrilir.
function okunanIadeAlanlari(fatura, baslik, metin) {
  const tip = belgeTipiBul(metin);
  if (['iade', 'fiyat_farki'].includes(tip)) baslik.belge_tipi = tip;
  if (!['iade', 'fiyat_farki'].includes(baslik.belge_tipi)) return;
  baslik.belge_turu = baslik.belge_tipi;
  const bilgi = iadeBilgileri(metin);
  if (baslik.belge_tipi === 'iade' && bilgi.iade_nedeni) {
    const neden = require('../odemeSekli').katla(bilgi.iade_nedeni);
    // Mevcut neden kodlarını koru; belgedeki açıklama notlarda kayıpsız kalır.
    baslik.iade_nedeni = /miad|skt|son kullanma/.test(neden) ? 'skt'
      : /hasar/.test(neden) ? 'hasarli_urun' : /yanlis urun/.test(neden) ? 'yanlis_urun'
        : /fazla/.test(neden) ? 'fazla_gonderim' : /fiyat/.test(neden) ? 'fiyat_uyusmazligi' : 'diger';
    const aciklama = `İade nedeni: ${bilgi.iade_nedeni}`;
    if (!String(baslik.notlar || '').includes(aciklama)) baslik.notlar = [baslik.notlar, aciklama].filter(Boolean).join('\n');
  }
  if (!bilgi.kaynak_fatura_no) return;
  const adaylar = db.prepare(`SELECT id FROM faturalar WHERE sube_id = ? AND id <> ? AND fatura_no = ?
    AND COALESCE(belge_turu, belge_tipi, 'alis') = 'alis' AND iptal_tarihi IS NULL AND durum <> 'hata'`).all(fatura.sube_id, fatura.id, bilgi.kaynak_fatura_no);
  baslik.kaynak_fatura_id = null;
  if (adaylar.length === 1 && !kaynakFaturaDogrula(fatura.sube_id, fatura.id, adaylar[0].id, baslik.belge_tipi).hata) baslik.kaynak_fatura_id = adaylar[0].id;
}

function tekilSunucuGibNo(metin) {
  const adaylar = new Map();
  for (const [i, satir] of String(metin || '').split(/\r?\n/).entries()) {
    for (const m of satir.toLocaleUpperCase('tr-TR').matchAll(/(?<![A-Z0-9])([A-Z0-9]{3}\d{4}\d{9})(?![A-Z0-9])/g)) {
      adaylar.set(m[1], { no: m[1], satir, i });
    }
  }
  return adaylar.size === 1 ? [...adaylar.values()][0] : null;
}
// Vergi numarası tek tedarikçi kartında kayıtlıysa kartın adı yazılır: fotoğrafta logodan okunan ad bozuk olabilir.
// PDF metnindeki ad kesin olduğundan orada yalnız boş ad tamamlanır.
function saticiAdiniTamamla(sonuc, okuyan) {
  const { baslik, kaynak } = sonuc;
  const okunan = String(baslik.tedarikci_ad || '').trim();
  if (okunan && okuyan !== 'yerel-ocr') return;
  const kart = FT.tekEslesen(baslik)?.firma_adi || null;
  if (!kart || kart === okunan) return void (baslik.tedarikci_ad = okunan || null);
  baslik.tedarikci_ad = kart;
  if (okunan && kaynak?.baslik) {
    kaynak.metinBaslik.tedarikci_ad = kart;
    kaynak.baslik.tedarikci_ad = { ...kaynak.baslik.tedarikci_ad, kart: okunan };
  }
}
// Ayrı faturaların fotoğrafları birlikte seçilince tek kayıt olur: sonraki sayfada başka fatura numarası okunursa
// (ilk sayfada numara okunmadıysa başka vergi numarası) söylenir. Sayfalar kendiliğinden ayrılmaz; sonraki sayfada
// numara okunmadıysa uyarı yoktur.
function karisikSayfaUyarilari(metin) {
  const parcalar = String(metin || '').split(/^--- SAYFA (\d+) ---\r?$/m);
  if (parcalar.length < 5) return [];
  // faturaKuyrugu aşağıda yüklenir; bu işlev yalnız okuma sırasında çalışır
  const sayfalar = [];
  for (let i = 1; i < parcalar.length; i += 2) sayfalar.push({ n: parcalar[i], ...kuyruk.sinyalCikar(parcalar[i + 1]) });
  const [ilk, ...sonrakiler] = sayfalar;
  const farkli = sonrakiler.find((s) => s.no && (ilk.no ? faturaNoAnahtari(s.no) !== faturaNoAnahtari(ilk.no) : ilk.vkn && s.vkn && s.vkn !== ilk.vkn));
  if (!farkli) return [];
  return [`${farkli.n}. sayfada farklı bir ${ilk.no ? 'fatura numarası' : 'tedarikçi vergi numarası'} okundu. Bunlar ayrı faturaysa bu kaydı silip “Çoklu belge yükle” ile yeniden yükleyin.`];
}
// metin: okunan belge metni; tablo başlığından tedarikçi şablonu imzası çıkarılır (Paket 19)
// ve kişisel veriden arındırılmış arşiv metni saklanır (Paket 24).
// ekUyarilar: okuma yolunun nedeni (yapay zekâ okuyamadı, bir sayfa okunamadı); doluysa fatura "kontrol"de kalır.
function yerelOcrAlanlariniYaz(fatura, sonuc, okuyan = 'yerel-ocr', metin = null, ekUyarilar = []) {
  const { id } = fatura;
  okunanIadeAlanlari(fatura, sonuc.baslik, metin);
  saticiAdiniTamamla(sonuc, okuyan);
  kalemleriYaz(id, sonuc.kalemler, [], sonuc.baslik);
  const imza = sablonImzasi(metin);
  const arsivMetni = ocrMetniTemizle(metin);
  if (arsivMetni !== null) {
    db.prepare('UPDATE faturalar SET onay_kontrol = NULL, sablon_imzasi = ?, ocr_metin = ? WHERE id = ?')
      .run(imza ? JSON.stringify(imza) : null, arsivMetni, id);
  } else {
    db.prepare('UPDATE faturalar SET onay_kontrol = NULL, sablon_imzasi = ? WHERE id = ?').run(imza ? JSON.stringify(imza) : null, id);
  }
  // Ayrıştırıcının gürültü/tutarlılık uyarıları (gürültülü fotoğrafta her alan kontrol ister) denetim uyarılarından önce gelir
  const uyarilar = [...ekUyarilar, ...karisikSayfaUyarilari(metin), ...okumaUyarilari(fatura, sonuc)];
  const durum = uyarilar.length ? 'kontrol' : 'okundu';
  basligiYaz(id, sonuc.baslik, { durum, okuyan, uyarilar: uyarilar.length ? JSON.stringify(uyarilar) : null, hata: null });
  if (sonuc.belge_tipi === 'iade' || sonuc.belge_tipi === 'fiyat_farki') {
    db.prepare('UPDATE faturalar SET belge_tipi = ?, belge_turu = ? WHERE id = ?').run(sonuc.belge_tipi, sonuc.belge_tipi, id);
  }
  odemeTespiti(id);
  return { durum, uyarilar };
}
// qrMetin: istemcinin sayfalarda çözdüğü, sunucuda doğrulanmış karekod; fatura kayıtlı karekodsuzsa saklanır.
// yalnizOkunuyorsa: arka plan okumasında (okut) fatura bu arada "okunuyor"dan çıktıysa hiçbir şey yazılmaz.
// Arka plan okumasında otomatik stok sonucu ekrana dönmez: tedarikçi kartı eksikse nedeni faturada görünür
function stokBeklemesiniYaz(id, stok) {
  if (stok?.stok_bekleme_kodu !== FT.KOD) return;
  const uyarilar = JSON.parse(db.prepare('SELECT uyarilar FROM faturalar WHERE id = ?').get(id)?.uyarilar || '[]');
  basligiYaz(id, {}, { uyarilar: JSON.stringify([...uyarilar, `Stoğa alınmadı. ${stok.stok_bekleme_nedeni}`]) });
}

function yerelOcrYaz(fatura, sonuc, { otomatikStok = false, kullanici = null, beklenenRevizyon = null, gerekce = null, konumlar = null, motor = null, metin = null, qrMetin = null, yalnizOkunuyorsa = false, ekUyarilar = [] } = {}) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const taze = faturaGetir(fatura.id, fatura.sube_id);
    if (!taze) {
      db.exec('ROLLBACK');
      return { bulunamadi: true };
    }
    if (yalnizOkunuyorsa && taze.durum !== 'okunuyor') {
      db.exec('ROLLBACK');
      return { atlandi: true };
    }
    if (taze.iptal_tarihi) {
      db.exec('ROLLBACK');
      return { iptal: true };
    }
    const bag = bagliMaliHareket(taze);
    if (bag.aktifBagli) {
      db.exec('ROLLBACK');
      return { bagli: bag };
    }
    const hedefRev = beklenenRevizyon ?? taze.revizyon;
    if (hedefRev !== taze.revizyon) {
      db.exec('ROLLBACK');
      return { cakisma: true, guncelRevizyon: taze.revizyon };
    }
    sonuc.baslik.ettn ??= taze.ettn;
    const tekrarlar = kesinTekrarlar(taze, sonuc.baslik);
    if (tekrarlar.length) {
      db.exec('ROLLBACK');
      return { tekrarlar };
    }
    const eskiKalemler = kalemlerGetir(taze.id);
    // Başlık veya mevcut QR tek başına yeniden okumada eski ürünleri silemez.
    if (eskiKalemler.length && !sonuc.kalemler.length) {
      db.exec('ROLLBACK');
      return { kalemYok: true };
    }
    const onceki = anlikGoruntu(taze, eskiKalemler);
    const art = revizyonArtir(taze.id, taze.sube_id, hedefRev);
    if (!art.ok) {
      db.exec('ROLLBACK');
      return { cakisma: true, guncelRevizyon: art.guncelRevizyon };
    }
    if (qrMetin && !taze.qr_veri) db.prepare('UPDATE faturalar SET qr_veri = ? WHERE id = ?').run(qrMetin, taze.id);
    const kayit = yerelOcrAlanlariniYaz(taze, sonuc, 'yerel-ocr', metin, ekUyarilar);
    const sonraki = anlikGoruntu(faturaGetir(taze.id, taze.sube_id), kalemlerGetir(taze.id));
    olayKaydet({
      faturaId: taze.id, subeId: taze.sube_id, revizyon: art.revizyon, islemTuru: 'yerel_oku',
      kullanici, faturaNo: sonraki.fatura_no, gerekce, onceki, sonraki
    });
    const kaynak = alanKaynaklari(sonuc, { yol: 'ocr', konumlar, dusukSayfalar: dusukCozunurluklu(sayfaGorselleri(taze.id)) });
    okumaKaynaklariniYaz({ fatura: taze, revizyon: art.revizyon, kullaniciId: kullanici?.id ?? null, yol: 'ocr', kaynak, motor, sayfaSayisi: taze.sayfa_sayisi || null });
    kayit.alan_kaynaklari = { ...kaynakOzeti(kaynak), celiskiler: kaynak.celiskiler };
    if (otomatikStok) Object.assign(kayit, otomatikStogaAl(taze.id, taze.sube_id, kullanici.id));
    if (yalnizOkunuyorsa) stokBeklemesiniYaz(taze.id, kayit);
    db.exec('COMMIT');
    return { ...kayit, revizyon: art.revizyon };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Telefondaki "çözünürlük düşük" sınırı (fatura-gorsel-kalitesi.js MIN_KISA_KENAR). Uzun kenar da aranır: kenarları kırpılmış dar
// ve uzun fiş düşük çözünürlüklü değildir. Dönüş: sayfa numaraları
const dusukCozunurluklu = (gorseller) => gorseller.flatMap(({ veri }, i) => {
  const b = gorselBoyutu(veri);
  return b && Math.min(b.genislik, b.yukseklik) < 720 && Math.max(b.genislik, b.yukseklik) < 1280 ? [i + 1] : [];
});

// ozgunler: istemcinin gönderdiği özgün dosyalar ({ ad, veri, uzanti, pdf }); pdfSonuc: metin katmanından okuma.
// Okuma önceliği (şartname 6): PDF metin katmanı > karekod > yerel OCR metni > yapay zekâ.
// Paket 17: ozetSayfalari belge özetine giren sayfalar (kuyrukta PDF dahil bütün belgeler); icerde(id) aynı
// yazma işleminde, fatura yazıldıktan sonra çalışır (kuyruk grubu durumu); hata verirse her şey geri alınır.
// Paket 18: yz yalnız belge için dış aktarım onayı verildiyse doğrudur (onay kaydı burada açılır ve okut'a geçer);
// yzOnayBekliyor yapay zekâ bağlı ama onay yok demektir (belge gönderilmez). ocrKonumlar/ocrMotor yerel OCR'ın
// satır konumları ve motor adıdır; pdfBelge metin katmanından okunan özgün PDF'tir (konum ve kaynak belge).
// sunucudaOku: yapay zekâya gitmeyen ve yerelde okunamamış fotoğraf sunucunun yerel OCR'ıyla arka planda okunur; dönen
// yerelOku doğruysa çağıran arkaPlandaYerelOku'yu başlatır.
function fotoFaturaKaydet({ otomatikStok = false, kullanici, resimler, qr, qrMetin, yz, ocrMetin, islem, kaynak, secim, ozgunler = [], pdfSonuc = null, ozetSayfalari = null, icerde = null, yzOnayBekliyor = false, ocrKonumlar = null, ocrMotor = null, pdfBelge = null, sablonMetni = null, belgeOnayi = true, yerelHazir = null, epostadan = false, sunucudaOku = false }) {
  const qrBasligi = qr ? normalize({ kalemler: [] }, qr).baslik : null;
  const sonuc = pdfSonuc || (!yz && (yerelHazir || (ocrMetin ? metindenFaturaCoz(ocrMetin, qr) : null)));
  const yerelSonuc = yerelOcrAnlamliMi(sonuc) ? sonuc : null;
  const okuyan = pdfSonuc ? 'pdf-metin' : 'yerel-ocr';
  const yerelOku = sunucudaOku && SUNUCUDA_OKUMA && !yz && !yerelSonuc && resimler.length > 0;
  const baslik = yerelSonuc?.baslik || qrBasligi || {};
  const ozet = dosyaOzeti(kaynak, qr ? 'qr' : yerelSonuc ? okuyan : 'dosya', { sayfalar: ozetSayfalari || resimler });
  let olusanKlasor;
  const yazilanlar = [];
  const ozgunleriYaz = (faturaId) => ozgunler.map((belge) =>
    FB.ozgunKaydet({ faturaId, subeId: kullanici.sube_id, kullaniciId: kullanici.id, belge, yazilanlar }));
  db.exec('BEGIN IMMEDIATE');
  try {
    if (islem) {
      const onceki = db.prepare('SELECT ozet, yanit FROM mobil_istekler WHERE kullanici_id = ? AND anahtar = ?').get(kullanici.id, islem.anahtar);
      if (onceki) {
        const cevap = onceki.ozet === islem.ozet ? { fatura: JSON.parse(onceki.yanit), tekrar: true } : { anahtarCakisiyor: true };
        db.exec('COMMIT');
        return cevap;
      }
    }
    // Aynı özgün dosya bu şubede daha önce alındıysa ikinci fatura açılmaz
    const ayniDosya = ozgunler.map((b) => FB.ayniOzgun(kullanici.sube_id, FB.ozet(b.veri))).find(Boolean);
    if (ayniDosya) {
      db.exec('COMMIT');
      return {
        durumKodu: 409, kod: 'kesin_mukerrer', mukerrer: true, tekrar: true, fatura_id: ayniDosya.fatura_id,
        error: `Bu özgün belge daha önce #${ayniDosya.fatura_id} numaralı faturaya yüklenmiş.`
      };
    }
    const karar = yuklemeKarari(kullanici.sube_id, baslik, { ...secim, ozet, kalemler: yerelSonuc?.kalemler });
    if (karar.durumKodu) {
      // Mevcut faturaya bağlanan belgenin özgün dosyası da o faturada saklanır
      if (karar.baglandi && ozgunler.length) karar.ozgun_belgeler = ozgunleriYaz(karar.fatura_id);
      db.exec('COMMIT');
      return karar;
    }
    const varsayilanDurum = yz || yerelOku ? 'okunuyor' : 'bekliyor';
    const id = Number(db
      .prepare(`INSERT INTO faturalar (sube_id, kullanici_id, kaynak, durum, sayfa_sayisi, qr_veri, epostadan) VALUES (?, ?, 'foto', ?, ?, ?, ?)`)
      .run(kullanici.sube_id, kullanici.id, varsayilanDurum, resimler.length, qr ? qrMetin : null, Number(epostadan)).lastInsertRowid);
    ozetBagla({ id, sube_id: kullanici.sube_id }, ozet);
    let durum = varsayilanDurum;
    if (yerelSonuc) {
      const metin = sablonMetni ?? (pdfSonuc && pdfBelge?.pdf ? FB.metinOlustur(pdfBelge.pdf.sayfalar) : ocrMetin);
      ({ durum } = yerelOcrAlanlariniYaz({ id, sube_id: kullanici.sube_id }, yerelSonuc, okuyan, metin));
    } else if (yz) {
      if (qrBasligi) basligiYaz(id, qrBasligi);
      const arsivMetni = ocrMetniTemizle(ocrMetin);
      if (arsivMetni) db.prepare('UPDATE faturalar SET ocr_metin = ? WHERE id = ?').run(arsivMetni, id);
    } else {
      basligiYaz(id, qrBasligi || {}, yerelOku ? { okuyan: yerelOkumaIsareti({ otomatikStok }) } : { uyarilar: JSON.stringify([yzOnayBekliyor ? YZ_ONAY_UYARISI : 'Yapay zeka bağlı değil: faturayı açıp "Yerel OCR ile oku" düğmesini kullanabilir veya kalemleri elle girebilirsiniz.']) });
      const arsivMetni = ocrMetniTemizle(ocrMetin);
      if (arsivMetni) db.prepare('UPDATE faturalar SET ocr_metin = ? WHERE id = ?').run(arsivMetni, id);
    }
    if (!yerelSonuc) odemeTespiti(id);
    const k = klasor(id);
    fs.mkdirSync(path.dirname(k), { recursive: true });
    // Aynı numarada eski bir klasör kalmışsa sayfaları bu faturaya karışmaz; silinmez, kenara alınır
    if (fs.existsSync(k)) fs.renameSync(k, `${k}.eski-${Date.now()}`);
    fs.mkdirSync(k);
    olusanKlasor = k;
    resimler.forEach((r, i) => fs.writeFileSync(path.join(k, `${i + 1}.${r.uzanti}`), r.veri));
    const ozgunBelgeler = ozgunleriYaz(id);
    const olusan = faturaGetir(id, kullanici.sube_id);
    olayKaydet({
      faturaId: id, subeId: kullanici.sube_id, revizyon: olusan.revizyon, islemTuru: 'olusturma',
      kullanici, faturaNo: olusan.fatura_no, sonraki: anlikGoruntu(olusan, kalemlerGetir(id))
    });
    // Alan kaynakları ve okuma işlem kaydı (Paket 18)
    const sayfaSayisi = resimler.length || null;
    let kaynakOzetleri = null;
    if (yerelSonuc) {
      const yol = pdfSonuc ? 'pdf_metin' : 'ocr';
      const pdfKayit = pdfBelge ? ozgunBelgeler[ozgunler.indexOf(pdfBelge)] : null;
      const kaynakSonuc = alanKaynaklari(yerelSonuc, {
        yol, konumlar: pdfSonuc ? pdfKonumlari(pdfBelge?.pdf) : ocrKonumlar, ozgunBelgeId: pdfKayit?.id ?? null,
        dusukSayfalar: pdfSonuc ? [] : dusukCozunurluklu(resimler)
      });
      okumaKaynaklariniYaz({
        fatura: olusan, revizyon: olusan.revizyon, kullaniciId: kullanici.id, yol, kaynak: kaynakSonuc,
        motor: pdfSonuc ? 'pdf.js' : ocrMotor, sayfaSayisi: pdfSonuc ? pdfBelge?.pdf?.sayfa_sayisi ?? null : sayfaSayisi
      });
      kaynakOzetleri = { ...kaynakOzeti(kaynakSonuc), celiskiler: kaynakSonuc.celiskiler };
    } else if (qrBasligi) {
      const kaynakSonuc = yapisalKaynaklar({ baslik: qrBasligi, kalemler: [] }, { yol: 'qr' });
      okumaKaynaklariniYaz({ fatura: olusan, revizyon: olusan.revizyon, kullaniciId: kullanici.id, yol: 'qr', kaynak: kaynakSonuc, sayfaSayisi });
    }
    if (ocrMetin && !yerelSonuc && !yz) {
      okumaKaydiYaz({ faturaId: id, subeId: kullanici.sube_id, kullaniciId: kullanici.id, yol: 'ocr', motor: ocrMotor, durum: 'bos', hataKodu: 'metin_yok', sayfaSayisi });
    }
    if (yzOnayBekliyor) {
      okumaKaydiYaz({ faturaId: id, subeId: kullanici.sube_id, kullaniciId: kullanici.id, yol: 'yapay_zeka', durum: 'onay_yok', hataKodu: 'onay_yok', sayfaSayisi });
    }
    // Kalıcı izinle gönderimde belge başına onay kaydı açılmaz
    const onayId = yz && belgeOnayi ? disAktarimOnayiEkle({ faturaId: id, subeId: kullanici.sube_id, kullaniciId: kullanici.id, sayfaSayisi }) : null;
    const fatura = {
      id, durum, revizyon: olusan.revizyon, qr: Boolean(qr), ...(yerelSonuc ? { okuyan } : {}),
      ...(kaynakOzetleri ? { alan_kaynaklari: kaynakOzetleri } : {}),
      ...(yerelOku ? { sunucuda_okunuyor: true } : {}),
      ...(yzOnayBekliyor ? { dis_aktarim_onayi_gerekli: true } : {}),
      ...(karar.adaylar.length ? { adaylar: karar.adaylar } : {}),
      ...(ozgunBelgeler.length ? { ozgun_belgeler: ozgunBelgeler.map((b) => ({ ...b, yeni_kayit: undefined })) } : {})
    };
    if (icerde) icerde(id);
    if (otomatikStok && yerelSonuc && !yz) Object.assign(fatura, otomatikStogaAl(id, kullanici.sube_id, kullanici.id));
    if (islem) {
      db.prepare('INSERT INTO mobil_istekler (kullanici_id, anahtar, ozet, durum, yanit) VALUES (?, ?, ?, 201, ?)')
        .run(kullanici.id, islem.anahtar, islem.ozet, JSON.stringify(fatura));
    }
    db.exec('COMMIT');
    return { fatura, onayId, yerelOku };
  } catch (err) {
    db.exec('ROLLBACK');
    if (olusanKlasor) fs.rmSync(olusanKlasor, { recursive: true, force: true });
    FB.yazilanlariGeriAl(yazilanlar);
    throw err;
  }
}

// Maskeleme işlem kaydı: hangi türlerin maskelendiği (değerler değil), izin yolu ve gönderilip gönderilmediği
function maskeKaydiYaz({ fatura, kullaniciId, izin, gonderildi, turler, neden = null, sayfaSayisi, maskesiz = false }) {
  const k = kullaniciId ? db.prepare('SELECT kullanici_adi FROM kullanicilar WHERE id = ?').get(kullaniciId) : null;
  db.prepare(`INSERT INTO islem_kayitlari (kullanici_id, kullanici_adi, sube_id, yontem, yol, kaynak, kayit_id, durum_kodu, detay)
    VALUES (?, ?, ?, 'YZ', ?, 'fatura_maskeleme', ?, ?, ?)`).run(
    kullaniciId ?? null, k?.kullanici_adi ?? null, fatura.sube_id, `/api/faturalar/${fatura.id}/yapay-zeka`, String(fatura.id),
    gonderildi ? 200 : 422, JSON.stringify({ izin, gonderildi, maskelenen_turler: turler, ...(maskesiz ? { maskesiz: true } : {}), ...(neden ? { neden } : {}), sayfa_sayisi: sayfaSayisi })
  );
}
// Öğrenen okuma için sunucu tarafı yerel karar: maskeleme OCR'ının metni (yoksa kayıtlı yerel OCR metni) yerel
// ayrıştırıcıdan geçirilir, depo kuralları uygulanır. Anlamlı sonuç çıkmazsa sonuc null kalır (yalnız ödeme öğrenilir).
function sunucuYerelKarari(f, qr, maskeMetni) {
  const metin = typeof maskeMetni === 'string' && maskeMetni.trim() ? maskeMetni : typeof f.ocr_metin === 'string' && f.ocr_metin.trim() ? f.ocr_metin : null;
  if (!metin) return null;
  const cozulen = metindenFaturaCoz(metin, qr);
  if (!yerelOcrAnlamliMi(cozulen)) return null;
  return OG.yerelKarar(f.sube_id, cozulen, metin);
}
// Karekod başlığı zaten kayıttadır: yazısından bir şey çıkmayan fotoğraf yalnız karekodla "okundu" sayılmaz
function yazidanOkunduMu(yerel) {
  return Boolean(yerel?.sonuc && (yerel.sonuc.kalemler.length || yerelOcrAnlamliMi(metindenFaturaCoz(yerel.metin, null))));
}
const maskeNedeni = (neden) => `Belge yapay zekâya gönderilmedi: kişisel bilgiler maskelenemedi (${NEDEN_METNI[neden] || 'bilinmeyen neden'}).`;
const maskeUyarisi = (neden) => `${maskeNedeni(neden)} Belge cihazda kaldı; "Yerel OCR ile oku" düğmesini kullanabilir ya da kalemleri elle girebilirsiniz.`;

// ---- Sunucuda yerel okuma: belge bilgisayardan çıkmaz, yapay zekâ istemcisi hiç çağrılmaz ----
// Tanıtım sürümünde kapalı: ziyaretçilerin fotoğrafları ortak sunucuyu yorardı.
const SUNUCUDA_OKUMA = process.env.ECZAM_DEMO !== '1';
const NE_YAPMALI = 'Sayfayı düz ve aydınlık bir yerde yeniden çekip gönderin; ya da bilgisayarda faturayı açıp yeniden okutun veya kalemleri elle girin.';
const OKUNAMADI = {
  calismadi: `Fatura okunamadı: bilgisayardaki yerel okuma bu fotoğrafta çalışmadı. ${NE_YAPMALI}`,
  yetmedi: `Fatura okunamadı: yerel okuma birkaç denemede de tamamlanamadı (bilgisayarın belleği yetmemiş olabilir). ${NE_YAPMALI}`,
  bellek: `Fatura okunamadı: bilgisayarda boş bellek yetmedi. Açık programları kapatıp faturayı yeniden okutun ya da kalemleri elle girin.`,
  coktu: `Fatura okunamadı: okuma iki denemede de yarıda kapandı (bilgisayarın belleği yetmemiş olabilir). ${NE_YAPMALI}`,
  yazi_yok: `Fatura okunamadı: fotoğrafta okunabilir yazı bulunamadı. ${NE_YAPMALI}`,
  bilgi_yok: `Fatura okunamadı: fotoğraftaki yazıdan fatura numarası, tedarikçi, tutar ya da ürün çıkarılamadı. ${NE_YAPMALI}`,
  yarida: `Fatura okunamadı: okuma iki kez yarıda kaldı. ${NE_YAPMALI}`
};
const sayfaGorselleri = (id) => sayfalar(id).map((s) => ({ tur: s.tur, veri: fs.readFileSync(s.yol) }));
const kayittakiUyarilar = (f) => {
  try {
    const u = JSON.parse(f.uyarilar || '[]');
    return Array.isArray(u) ? u.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

// Yerel sonucu "okunuyor" faturaya yazar. Fatura bu arada silindi, düzenlendi, iptal ya da bağlandıysa yazılmaz.
// Döner: yazıldıysa true. yalnizca "okunuyor"da kalan kayıt kapatılır; böylece ekran sonsuza dek beklemez.
function yerelSonucuYaz(f, yerel, { otomatikStok = false, kullaniciId = null, ekUyarilar = [] } = {}) {
  const kullanici = kullaniciId ? db.prepare('SELECT id, kullanici_adi, ad_soyad FROM kullanicilar WHERE id = ?').get(kullaniciId) || { id: kullaniciId } : null;
  const kayit = yerelOcrYaz(f, yerel.sonuc, {
    otomatikStok: otomatikStok && Boolean(kullanici), kullanici, metin: yerel.metin, motor: YEREL_OKUMA,
    beklenenRevizyon: f.revizyon, yalnizOkunuyorsa: true, ekUyarilar
  });
  if (kayit.durum) return true;
  if (kayit.tekrarlar?.length) okumayiKapat(f, { durum: 'hata', hata: `Bu belge #${kayit.tekrarlar[0].kayit.id} numaralı faturayla eşleşiyor.` });
  else if (kayit.cakisma) okumayiKapat(f, { durum: 'kontrol', uyarilar: JSON.stringify(['Fatura okunurken değiştirildi; okunan bilgiler yazılmadı.']) });
  else okumayiKapat(f, { durum: 'bekliyor', hata: null });
  return false;
}
function okumayiKapat(f, alanlar) {
  const taze = faturaGetir(f.id, f.sube_id);
  if (taze?.durum === 'okunuyor') basligiYaz(f.id, {}, { ...alanlar, ...(yerelOkumaMi(taze) ? { okuyan: null } : {}) });
}

// Fotoğrafı sunucunun yerel OCR'ıyla okur; yalnız yerel okuma işaretli kayıtta çalışır. Kayıttaki uyarılar (ör. yapay
// zekâya neden gönderilemediği) sonuçta korunur.
async function yerelOku(app, id, { kullaniciId = null } = {}) {
  const f = db.prepare('SELECT * FROM faturalar WHERE id = ?').get(id);
  if (!yerelOkumaMi(f)) return false;
  const isleyen = kullaniciId ?? f.kullanici_id ?? null;
  const sayfaSayisi = f.sayfa_sayisi || null;
  // Ortak sayfa uyarısı okuma denemesi sayılmaz; yazarken basligiYaz yeniden ekler
  const ortak = ortakSayfaUyarilari(f.sube_id, id);
  const oncekiUyarilar = kayittakiUyarilar(f).filter((u) => !ortak.includes(u));
  const baslangic = Date.now();
  // Okuma başladı: "bekler" kalkar; program bundan sonra kapanırsa okuma yarıda kalmış sayılır
  const isaret = yerelIsaretOku(f.okuyan);
  if (isaret.bekler) basligiYaz(id, {}, { okuyan: yerelOkumaIsareti({ ...isaret, bekler: false }) });
  let neden;
  try {
    const okuma = await sayfaIsi.metinOku(sayfaGorselleri(id), { ocr: app?.locals.faturaSayfaOcr || null });
    neden = okuma.metin ? 'bilgi_yok' : okuma.hatali.length ? 'calismadi' : 'yazi_yok';
    // Silinen ya da bu arada kapanan kayda okuma kaydı da yazılmaz
    if (!yerelOkumaMi(faturaGetir(id, f.sube_id))) return false;
    if (okuma.yenidenDene) {
      if (yerelOkumayiErtele(app, f, isaret, kullaniciId)) return false;
      if (neden === 'calismadi') neden = 'yetmedi';
    }
    const yerel = okuma.metin ? sunucuYerelKarari(f, f.qr_veri ? qrCoz(f.qr_veri) : null, okuma.metin) : null;
    if (yazidanOkunduMu(yerel)) {
      const eksik = [...okuma.bos, ...okuma.hatali].sort((a, b) => a - b);
      const ekUyarilar = [...oncekiUyarilar, ...(eksik.length ? [`${eksik.join(', ')}. sayfa okunamadı; eksik satır olabilir, belgeyle karşılaştırın.`] : [])];
      return yerelSonucuYaz(f, yerel, { otomatikStok: isaret.otomatikStok, kullaniciId: isleyen, ekUyarilar });
    }
  } catch (err) {
    // Sunucu kapanıyor: kayıt "okunuyor" kalır, okuma sonraki açılışta sürer
    if (err.code === 'AGIR_IS_KAPANDI') return false;
    console.error('Fatura yerel okuma yapilamadi', id, err.code || '');
    neden = { OCR_BELLEK_AZ: 'bellek', OCR_SURECI_KAPANDI: 'coktu' }[err.code] || 'calismadi';
    if (neden === 'coktu' && yerelOkumayiErtele(app, f, isaret, kullaniciId)) return false;
  }
  if (yerelOkumaMi(faturaGetir(id, f.sube_id))) {
    const ocrHatasi = ['calismadi', 'yetmedi', 'coktu', 'bellek'].includes(neden);
    // Yapay zekâ yolundan düşen okumanın işlem kaydı (nedeniyle) zaten yazıldı
    if (!oncekiUyarilar.length) okumaKaydiYaz({
      faturaId: id, subeId: f.sube_id, kullaniciId: isleyen, yol: 'ocr', motor: YEREL_OKUMA, durum: ocrHatasi ? 'hata' : 'bos',
      hataKodu: ocrHatasi ? 'bilinmeyen' : 'metin_yok', sayfaSayisi, sureMs: Date.now() - baslangic
    });
    // Yapay zekâ bağlıyken onaysız gönderilen belgede yapay zekânın neden okumadığı da yazılır
    const onaysiz = !oncekiUyarilar.length && db.prepare("SELECT 1 FROM fatura_okuma_kayitlari WHERE fatura_id = ? AND durum = 'onay_yok'").get(id);
    okumayiKapat(f, { durum: 'bekliyor', hata: null, uyarilar: JSON.stringify([OKUNAMADI[neden], ...oncekiUyarilar, ...(onaysiz ? [YZ_ONAY_NEDENI] : [])]) });
  }
  return false;
}

// Yerel okumalar birer birer yürür. Kilit, okuma bitmeden aynı faturanın yeniden okutulmasını önler.
let yerelOkumaZinciri = Promise.resolve();
function arkaPlandaYerelOku(app, id, { kullaniciId = null } = {}) {
  const kilitler = okumaKilitleri();
  if (kilitler.has(id)) return;
  kilitler.add(id);
  yerelOkumaZinciri = yerelOkumaZinciri
    .then(() => okumaBellegiBekle(app))
    .then(() => arkaIs(() => yerelOku(app || require('../app'), id, { kullaniciId }), { bekle: true }))
    .catch((err) => console.error('Fatura yerel okuma hatasi', id, err.code || ''))
    .finally(() => kilitler.delete(id));
}

// Bellek darlığında okunamayan fotoğraf "okunuyor" kalır ve sonra yeniden sıraya girer. Bekleme zincirin ve bakım
// kilidinin dışındadır: öbür faturalar okunur. Deneme hakkı bittiyse false döner.
function yerelOkumayiErtele(app, f, isaret, kullaniciId = null) {
  if (sayfaIsi.yenidenOkumaBeklemesi(isaret.deneme) === undefined || !yerelOkumaMi(faturaGetir(f.id, f.sube_id))) return false;
  const deneme = isaret.deneme + 1;
  basligiYaz(f.id, {}, { okuyan: yerelOkumaIsareti({ ...isaret, deneme, bekler: true }) });
  ertelenenOkumayiPlanla(app, f.id, deneme, kullaniciId);
  return true;
}
function ertelenenOkumayiPlanla(app, id, deneme, kullaniciId = null) {
  setTimeout(() => arkaPlandaYerelOku(app, id, { kullaniciId }), sayfaIsi.yenidenOkumaBeklemesi(deneme - 1) ?? 0).unref();
}

// Açılış: yarım kalan yerel okumalar sürer (dışarı bir şey gitmez). İkinci kez yarıda kalan okuma yeniden denenmez;
// bir fotoğraf programı düşürüyorsa her açılışta yinelenmez. Yalnız sırasını bekleyen okuma yarıda kalmış sayılmaz.
function yerelOkumalariSurdur() {
  const kalanlar = db.prepare("SELECT * FROM faturalar WHERE durum = 'okunuyor' ORDER BY id").all().filter(yerelOkumaMi);
  for (const f of kalanlar) {
    const isaret = yerelIsaretOku(f.okuyan);
    if (isaret.bekler) {
      ertelenenOkumayiPlanla(null, f.id, isaret.deneme);
      continue;
    }
    if (isaret.yeniden) {
      okumayiKapat(f, { durum: 'bekliyor', uyarilar: JSON.stringify([OKUNAMADI.yarida, ...kayittakiUyarilar(f)]) });
      continue;
    }
    basligiYaz(f.id, {}, { okuyan: yerelOkumaIsareti({ ...isaret, yeniden: true }) });
    arkaPlandaYerelOku(null, f.id);
  }
}

// Yapay zekâ okuyamadığında (onay yok, maske yapılamadı, ağ/anahtar/kredi) yerel sonuç yalnız hiç okunmamış faturaya
// yazılır: önceki okumanın satırları ve elle yazılan alanlar korunur.
function yerelYedekUygunMu(f) {
  return SUNUCUDA_OKUMA && f?.durum === 'okunuyor' && !f.okuyan && sayfalar(f.id).length > 0 && !kalemlerGetir(f.id).length
    && !Object.values(guncelKaynaklar(f).baslik).some((k) => k.yol === 'elle');
}
async function yerelYedekOku(app, id, neden, { otomatikStok, kullaniciId }) {
  basligiYaz(id, {}, { okuyan: yerelOkumaIsareti({ otomatikStok }), hata: null, uyarilar: JSON.stringify([neden]) });
  return yerelOku(app, id, { kullaniciId });
}

// Geçici veritabanı engeli: başka bir bağlantı yazıyor (SQLITE_BUSY 5, SQLITE_LOCKED 6) ya da bu bağlantıda işlem açık.
// Ücreti ödenmiş yapay zekâ cevabı bu yüzden atılmaz; yazma yinelenir, yapay zekâ yeniden çağrılmaz.
const YAZMA_BEKLEMELERI = [250, 1000, 3000, 10000];
const geciciKilitMi = (err) => [5, 6].includes(err?.errcode & 0xff) || /within a transaction|database (?:table )?is locked/i.test(String(err?.message));
async function kilitteYinele(yaz) {
  for (const sure of [...YAZMA_BEKLEMELERI, null]) {
    try {
      return yaz();
    } catch (err) {
      if (sure === null || !geciciKilitMi(err)) throw err;
      await new Promise((r) => setTimeout(r, sure));
    }
  }
}
// Günlük için güvenli hata izi: yalnız ad ve kod (ileti belge metni içerebilir)
const hataIzi = (err) => [err?.name, err?.code, err?.errcode].map((v) => String(v ?? '')).filter((v) => /^[\w.-]{1,60}$/.test(v)).join('/');

// Arka planda yapay zekayla oku (istek hemen doner; ekran durumu yoklar).
// Paket 18: belge dış hizmete yalnız bu belge için verilmiş, kullanılmamış bir onayla gider (onayId); onay yoksa
// dış istemci hiç çağrılmaz. Hata günlüğüne sağlayıcı iletisi (belge metni içerebilir) yazılmaz, yalnız sabit kod.
// Kalıcı izin (faturaYzIzni): şubede açıksa belge onayı aranmaz. Her iki yolda da sayfalar ve karekod kişisel bilgisi
// maskelenmiş kopya olarak gider; maskelenemezse belge gönderilmez ve fatura "bekliyor"a döner.
// yerel: aynı belgenin yerel OCR kararı (faturaOgrenme.yerelKarar); varsa yapay zekâ cevabıyla karşılaştırılıp öğrenilir.
// İstemci OCR metni göndermediyse (web/mobil yapay zekâ yolu) karar, maskeleme için sunucuda zaten okunan sayfa metninden
// kurulur (OCR ikinci kez çalışmaz). yerelOncelik: yeni yüklemede depo öğrenildiyse ve yerel okuma güvenliyse
// (yerelKarar.sor false) belge yapay zekâya gönderilmez, yerel sonuç yazılır. "Yeniden oku" her zaman yapay zekâya sorar.
// Doğrudan gönderim (kalıcı izinle açılır): sayfalar maskelenmeden gider, yerel okuma yalnız yapay zekâ okuyamazsa çalışır.
// Katalogda ve resmî listede bulunamayan ürünün barkodu yazma işlemi dışında aranır, sonra fatura ikinci kısa işlemle tamamlanır.
// Yalnız ürün adı gider. Arama başarısızsa fatura nedeniyle beklemeye devam eder.
async function urunleriAraVeTamamla(app, id, { otomatikStok, kullaniciId }) {
  const f = db.prepare('SELECT * FROM faturalar WHERE id = ?').get(id);
  if (!f || f.iptal_tarihi || f.mal_kabul_id || !['okundu', 'kontrol', 'onaylandi'].includes(f.durum)) return;
  const ara = app?.locals?.barkodAra || (asistanEtkinMi() ? require('../barkodArama').barkodAra : null);
  const urunler = ara ? FK.aranacaklar(f) : [];
  if (!urunler.length) return;
  let sonuc;
  try {
    sonuc = await ara({ urunler });
  } catch (err) {
    for (const k of err.yzKullanimlari || []) YK.kaydet(id, f.sube_id, k, false);
    console.error('Fatura barkod aramasi', id, err.status || err.kod || err.message);
    return;
  }
  for (const k of sonuc.kullanimlar || []) YK.kaydet(id, f.sube_id, k, true);
  const bulunanlar = new Map([...sonuc.sonuclar].filter(([, b]) => b).map(([anahtar, b]) => [anahtar, { barkod: b.barkod, ad: b.ad, internet: b.kaynak === 'internet' }]));
  if (!bulunanlar.size) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    // Arama sürerken fatura değiştiyse kullanıcının yazdığına dokunulmaz
    const taze = faturaGetir(id, f.sube_id);
    if (!taze || taze.revizyon !== f.revizyon || taze.durum !== f.durum || taze.mal_kabul_id || taze.iptal_tarihi || kilitNedeni(taze.tarih, taze.sube_id)) {
      db.exec('ROLLBACK');
      return;
    }
    revizyonArtir(id, taze.sube_id, taze.revizyon);
    const guncel = faturaGetir(id, taze.sube_id);
    if (otomatikStok && guncel.durum !== 'kontrol') {
      const uyarilar = JSON.parse(guncel.uyarilar || '[]').filter((u) => !u.startsWith('Stoğa alınmadı.'));
      basligiYaz(id, {}, { uyarilar: JSON.stringify(uyarilar) });
      stokBeklemesiniYaz(id, otomatikStogaAl(id, taze.sube_id, kullaniciId, guncel.durum === 'onaylandi', null, { bulunanlar }));
    } else FK.tamamla(guncel, { kullaniciId, bulunanlar, yalnizUrun: true });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
const kendiDevamEt = (app, id, secenek) => setImmediate(() => arkaIs(() => urunleriAraVeTamamla(app, id, secenek), { bekle: true })
  .catch((err) => console.error('Fatura kendiliginden tamamlanamadi', id, hataIzi(err))));

// Kendiliğinden onay gelmeden önce yüklenip bekleyen faturalar bir kez denenir. Engeli olan olduğu gibi bekler.
// Anahtar, kendiliğinden tamamlama genişleyince değişir: önceki sürümde bekleyenler bir kez daha denenir.
const BIR_KEZ = 'fatura_kendi_bir_kez_3';
// zorla: fiyat listesi yüklendi; bekleyenler yeni fiyatlarla yeniden denenir
function bekleyenleriTamamla(app, { zorla = false } = {}) {
  if (!zorla && ayarOku(BIR_KEZ)) return 0;
  const liste = db.prepare(`SELECT id, sube_id, kullanici_id FROM faturalar WHERE durum = 'okundu' AND iptal_tarihi IS NULL AND mal_kabul_id IS NULL
    AND kullanici_id IS NOT NULL AND kaynak <> 'elle' AND ${sqlYerelGun('olusturma')} >= ? ORDER BY id LIMIT 200`).all(yerelGun(-30));
  let alinan = 0;
  for (const f of liste) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (otomatikStogaAl(f.id, f.sube_id, f.kullanici_id).mal_kabul_id) alinan++;
      db.exec('COMMIT');
      kendiDevamEt(app, f.id, { otomatikStok: true, kullaniciId: f.kullanici_id });
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Bekleyen fatura denenemedi', f.id, err.code || '');
    }
  }
  ayarYaz(BIR_KEZ, new Date().toISOString());
  return alinan;
}

async function okut(app, id, { otomatikStok = false, onayId = null, kullaniciId = null, yerel = null, yerelOncelik = false } = {}) {
  const f = db.prepare('SELECT * FROM faturalar WHERE id = ?').get(id);
  if (!f) return;
  const qr = f.qr_veri ? qrCoz(f.qr_veri) : null;
  const sayfaSayisi = f.sayfa_sayisi || null;
  const { acik: kalici, dogrudan } = kaliciIzinOku(f.sube_id);
  const onayKullanildi = disAktarimOnayiKullan(id, onayId);
  if (!kalici && !onayKullanildi) {
    okumaKaydiYaz({ faturaId: id, subeId: f.sube_id, yol: 'yapay_zeka', durum: 'onay_yok', hataKodu: 'onay_yok', sayfaSayisi });
    if (yerelYedekUygunMu(f)) await yerelYedekOku(app, id, YZ_ONAY_NEDENI, { otomatikStok, kullaniciId });
    else if (f.durum === 'okunuyor') basligiYaz(id, {}, { durum: 'bekliyor', uyarilar: JSON.stringify([YZ_ONAY_UYARISI]) });
    return;
  }
  const izin = onayKullanildi ? 'belge_onayi' : 'kalici_izin';
  const isleyen = kullaniciId ?? f.kullanici_id ?? null;
  const baslangic = Date.now();
  let yzCevapladi = false;
  try {
    let maske;
    try {
      const gorseller = sayfaGorselleri(id);
      if (dogrudan) maske = { gorseller, qr, turler: [], metin: null };
      else {
      const adlar = require('../kisiselVeriMaske').musteriAdlari();
      // Kişi adının (eczacı adı) yerine şubenin eczane adı yazılır; ad yoksa "ECZANE"
      const eczaneAdi = db.prepare('SELECT ad FROM subeler WHERE id = ?').get(f.sube_id)?.ad || null;
      const sayfaMaskesi = await sayfaIsi.maskele(gorseller, { ocr: app?.locals.faturaSayfaOcr || null, adlar, eczaneAdi });
      const qrMaskesi = qrMaskele(qr, { adlar });
      maske = { gorseller: sayfaMaskesi.gorseller, qr: qrMaskesi.qr, turler: [...new Set([...sayfaMaskesi.turler, ...qrMaskesi.turler])], metin: sayfaMaskesi.metin || null };
      }
    } catch (err) {
      const neden = err instanceof MaskeHatasi ? err.neden : 'goruntu_cozulemedi';
      console.error('Fatura maskeleme yapilamadi', id, neden);
      try {
        okumaKaydiYaz({ faturaId: id, subeId: f.sube_id, kullaniciId: isleyen, yol: 'yapay_zeka', durum: 'hata', hataKodu: 'maskelenemedi', sayfaSayisi });
      } catch { /* fatura bu arada silindiyse okuma kaydı yazılamaz; belge yine gönderilmez */ }
      maskeKaydiYaz({ fatura: f, kullaniciId: isleyen, izin, gonderildi: false, turler: [], neden, sayfaSayisi });
      const guncel = faturaGetir(id, f.sube_id);
      if (yerelYedekUygunMu(guncel)) await yerelYedekOku(app, id, maskeNedeni(neden), { otomatikStok, kullaniciId: isleyen });
      else if (guncel && guncel.durum === 'okunuyor') basligiYaz(id, {}, { durum: 'bekliyor', hata: null, uyarilar: JSON.stringify([maskeUyarisi(neden)]) });
      return;
    }
    if (!dogrudan && !yerel?.sonuc) {
      try {
        yerel = sunucuYerelKarari(f, qr, maske.metin) || yerel;
      } catch (err) {
        console.error('Fatura yerel karar kurulamadi', id, err.code || '');
      }
    }
    // Öğrenilmiş depo, güvenli yerel okuma: belge dışarı gönderilmez (tutarlılık uyarısında yerelKarar zaten sor=true döner)
    if (yerelOncelik && !dogrudan && yerel?.sonuc && !yerel.sor) {
      const kullanici = isleyen ? db.prepare('SELECT id, kullanici_adi, ad_soyad FROM kullanicilar WHERE id = ?').get(isleyen) || { id: isleyen } : null;
      const kayit = yerelOcrYaz(f, yerel.sonuc, { otomatikStok: otomatikStok && Boolean(kullanici), kullanici, metin: yerel.metin, motor: 'sunucu-ocr', yalnizOkunuyorsa: true });
      if (kayit.tekrarlar?.length) basligiYaz(id, {}, { durum: 'hata', hata: `Bu belge #${kayit.tekrarlar[0].kayit.id} numaralı faturayla eşleşiyor.` });
      else if (kayit.durum) {
        OG.yerelOkumaSay(f.sube_id, yerel.vkn);
        await require('../push').pushGonder('fatura', { sube: f.sube_id, kullanici: f.kullanici_id, kayit: f.id }).catch(() => {});
      } else if (kayit.kalemYok) basligiYaz(id, {}, { durum: 'bekliyor', hata: null });
      return;
    }
    maskeKaydiYaz({ fatura: f, kullaniciId: isleyen, izin, gonderildi: true, turler: maske.turler, sayfaSayisi, maskesiz: dogrudan });
    const okuyucu = app?.locals.faturaOkuyucu || ((g) => yapayZekaIleOku({ ...g, client: app?.locals.faturaYzIstemcisi }));
    const { veri, okuyan, ham, kullanim } = await okuyucu({ gorseller: maske.gorseller, qr: maske.qr, maskesizIzin: dogrudan });
    yzCevapladi = true;
    // Kullanım kaydı yazılamasa da ücreti ödenmiş cevap faturaya yazılır
    await kilitteYinele(() => YK.kaydet(id, f.sube_id, kullanim, true)).catch((err) => console.error('Fatura kullanim kaydi yazilamadi', id, hataIzi(err)));
    // Karekodun maskelenen kimlik alanı dahil kesin değerleri yerelde yeniden uygulanır
    qrUygula(veri.baslik, qr);
    const oncekiFaturaNo = veri.baslik.fatura_no;
    let gibDuzeltmesi = null;
    okunanIadeAlanlari(f, veri.baslik, maske.metin);
    // Yapay zekâ fatura no / tarih / VKN'yi boş bıraktıysa yerel okumadaki değer tamamlanır (dolu cevap ezilmez)
    if (OG.yzBosAlanlariTamamla(veri.baslik, yerel?.sonuc?.baslik).length) vadeTamamla(veri.baslik);
    // Yapay zekânın numaraya eklediği/attığı tek rakam karekod ya da yerel okumadaki e-fatura numarasıyla düzeltilir;
    // satıcı VKN'si eczanenin kendi numarasıysa (alıcı bloğundan okunmuş) yerel değer ya da boş yazılır
    let yerelBaslik = yerel?.sonuc?.baslik || null;
    if (!yerelBaslik && f.ocr_metin) {
      try {
        yerelBaslik = metindenFaturaCoz(f.ocr_metin, qr).baslik;
      } catch { /* yerel metin çözülemezse yalnız karekod kullanılır */ }
    }
    if (!OG.faturaNoUzlastir(veri.baslik, qr?.fatura_no)) OG.faturaNoUzlastir(veri.baslik, yerelBaslik?.fatura_no);
    OG.kendiVknAyikla(veri.baslik, yerelBaslik?.tedarikci_vkn);
    const denetim = [YD.vknDenetle(veri.baslik, qr), ...YD.netlikUyarilari(veri.baslik, veri.kalemler, veri.emin_olunmayan)].filter(Boolean);
    const netlikNotu = YD.netlikNotu(veri.baslik, veri.kalemler, veri.emin_olunmayan);
    // Okuma surerken fatura silindiyse sonuc yazilmaz (sahipsiz satir kalmasin)
    const yazildi = await kilitteYinele(() => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const guncel = faturaGetir(id, f.sube_id);
        if (!guncel || guncel.durum !== 'okunuyor' || guncel.iptal_tarihi || bagliMaliHareket(guncel).aktifBagli) {
          db.exec('ROLLBACK');
          return false;
        }
        // Harfli numaralar ve geçerli GİB numaraları korunur. Kullanıcının düzelttiği
        // numara yeniden okumada da önceliklidir; kaynak işlem içinde yeniden okunur.
        const noKaynagi = guncelKaynaklar(guncel).baslik.fatura_no;
        const elleNo = noKaynagi?.yol === 'elle' ? noKaynagi : null;
        if (elleNo) veri.baslik.fatura_no = guncel.fatura_no;
        else if (/^\d+$/.test(String(oncekiFaturaNo || '')) && !/^[A-Z0-9]{3}\d{13}$/i.test(oncekiFaturaNo)) {
          gibDuzeltmesi = tekilSunucuGibNo(maske.metin);
          if (gibDuzeltmesi) veri.baslik.fatura_no = gibDuzeltmesi.no;
        }
        veri.baslik.ettn ??= guncel.ettn;
        const tekrarlar = kesinTekrarlar(guncel, veri.baslik);
        if (tekrarlar.length) {
          basligiYaz(id, {}, { durum: 'hata', hata: `Bu belge #${tekrarlar[0].kayit.id} numaralı faturayla eşleşiyor.` });
          db.exec('COMMIT');
          return false;
        }
        const onceki = anlikGoruntu(guncel, kalemlerGetir(id));
        const art = revizyonArtir(id, f.sube_id, guncel.revizyon);
        if (!art.ok) {
          db.exec('ROLLBACK');
          return false;
        }
        saticiAdiniTamamla(veri, okuyan);
        kalemleriYaz(id, veri.kalemler, [], veri.baslik);
        // Yeniden okunan satirlar icin eski onay isaretleri gecerli degildir
        db.prepare('UPDATE faturalar SET onay_kontrol = NULL WHERE id = ?').run(id);
        const uyarilar = [...new Set([...denetim, ...okumaUyarilari(guncel, veri)])].slice(0, 20);
        basligiYaz(id, veri.baslik, { durum: uyarilar.length ? 'kontrol' : 'okundu', okuyan, uyarilar: uyarilar.length || netlikNotu ? JSON.stringify([...uyarilar, netlikNotu].filter(Boolean)) : null, hata: null });
        if (veri.baslik.belge_tipi === 'iade' || veri.baslik.belge_tipi === 'fiyat_farki') {
          db.prepare('UPDATE faturalar SET belge_tipi = ?, belge_turu = ? WHERE id = ?').run(veri.baslik.belge_tipi, veri.baslik.belge_tipi, id);
        }
        // Öğrenen okuma: yerel sonuçla alan alan karşılaştırma ve depo kuralları (ödeme şekli dahil) tespitten önce yazılır
        try {
          const karsilastirma = OG.yzIleKarsilastir(f.sube_id, yerel, veri, guncel.tedarikci_vkn, id);
          const farklar = karsilastirma?.farklar;
          if (farklar?.length) console.log('Fatura ogrenme farki', id, farklar.join(','));
        } catch (err) {
          console.error('Fatura ogrenme kaydi yazilamadi', id, err.code || '');
        }
        // Maskeleme için zaten okunan metin bellekte ortak ödeme kuralına gider; ikinci OCR ya da metin kaydı gerekmez.
        odemeTespiti(id, null, { yzSekli: veri.baslik.odeme_sekli, yzDayanak: veri.baslik.odeme_dayanak, metin: maske.metin });
        // Elle yazılmış "Ödendi" notu: fatura peşin (ödendi) işaretlenir; kullanıcı ödeme şeklini değiştirerek geri alabilir
        if (veri.baslik.odendi_notu === true) OSS.odendiNotuUygula(id, f.sube_id);
        const sonraki = anlikGoruntu(faturaGetir(id, f.sube_id), kalemlerGetir(id));
        olayKaydet({
          faturaId: id, subeId: f.sube_id, revizyon: art.revizyon, islemTuru: 'yz_oku',
          faturaNo: sonraki.fatura_no, onceki, sonraki
        });
        const yzKaynaklari = yapisalKaynaklar(veri, { yol: 'yapay_zeka', qr, hamBaslik: ham || null });
        if (elleNo) {
          const kaynak = yzKaynaklari.satirlar.find((s) => s.alan === 'fatura_no');
          if (kaynak) Object.assign(kaynak, { deger: oncekiFaturaNo, secili: false });
        }
        if (gibDuzeltmesi) {
          const kaynak = yzKaynaklari.satirlar.find((s) => s.alan === 'fatura_no');
          const gerekce = `Yapay zekâ numarası (${oncekiFaturaNo || 'boş'}) yerine sunucu OCR metnindeki tek GİB biçimli numara alındı`;
          if (kaynak) Object.assign(kaynak, { yol: 'ocr', orijinal_metin: gibDuzeltmesi.satir.slice(0, 500), kontrol: true, gerekce });
          if (oncekiFaturaNo) yzKaynaklari.satirlar.push({ ...kaynak, deger: oncekiFaturaNo, yol: 'yapay_zeka', orijinal_metin: null, secili: false });
        }
        okumaKaynaklariniYaz({
          fatura: f, revizyon: art.revizyon, kullaniciId: null, yol: 'yapay_zeka',
          kaynak: yzKaynaklari,
          motor: String(okuyan || '').slice(0, 40), sayfaSayisi, sureMs: Date.now() - baslangic
        });
        if (elleNo) kaynaklariYaz({ faturaId: id, subeId: f.sube_id, revizyon: art.revizyon, kullaniciId: elleNo.kullanici_id, satirlar: [elleNo] });
        if (otomatikStok) stokBeklemesiniYaz(id, otomatikStogaAl(id, f.sube_id, kullaniciId));
        db.exec('COMMIT');
        kendiDevamEt(app, id, { otomatikStok, kullaniciId });
        return true;
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch { /* SQLite işlemi kendisi geri aldıysa asıl hata bildirilir */ }
        throw err;
      }
    });
    if (!yazildi) return;
    await require('../push').pushGonder('fatura', { sube: f.sube_id, kullanici: f.kullanici_id, kayit: f.id }).catch(() => {});
  } catch (err) {
    YK.kaydet(id, f.sube_id, err.yzKullanimi, false);
    const hataKodu = yzCevapladi ? 'kayit_hatasi' : okumaHataKodu(err);
    console.error('Fatura okuma hatasi', id, err.status || '', hataKodu, hataIzi(err));
    try {
      okumaKaydiYaz({ faturaId: id, subeId: f.sube_id, yol: 'yapay_zeka', durum: 'hata', hataKodu, sayfaSayisi, sureMs: Date.now() - baslangic });
    } catch { /* kayıt yazılamazsa okuma hatası yine bildirilir */ }
    const okunacak = faturaGetir(id, f.sube_id);
    const mesaj = yzCevapladi ? 'Yapay zekâ faturayı okudu ama sonucu kaydedilemedi; yeniden okutun ya da satırları elle girin.' : err.kullanici ? err.message : err.status === 401 ? 'Yapay zeka anahtarı geçersiz.' : /credit|quota/i.test(String(err.message)) ? 'Yapay zeka hesabında kredi kalmadı.' : 'Fatura okunamadı; yeniden okumayı deneyin veya satırları elle girin.';
    // Maskeleme için zaten okunan metnin yerel sonucu varsa fatura boş kalmaz; yapay zekâ hatası uyarı olarak görünür
    if (yerel?.sonuc && yerelYedekUygunMu(okunacak)) {
      let yazildi = false;
      try {
        if (yazidanOkunduMu(yerel)) yazildi = yerelSonucuYaz(okunacak, yerel, { otomatikStok, kullaniciId: isleyen, ekUyarilar: [`${yzCevapladi ? '' : 'Yapay zekâ okuyamadı: '}${mesaj} Bilgiler bilgisayardaki yerel okumadan alındı; belgeyle karşılaştırın.`] });
      } catch (hata) {
        console.error('Fatura yerel yedek yazilamadi', id, hata.code || '');
      }
      if (yazildi) await require('../push').pushGonder('fatura', { sube: f.sube_id, kullanici: f.kullanici_id, kayit: f.id }).catch(() => {});
      if (yazildi || faturaGetir(id, f.sube_id)?.durum !== 'okunuyor') return;
    }
    // Doğrudan gönderimde yerel okuma henüz yapılmadı: internet, anahtar ya da kredi sorununda bilgisayar kendisi okur
    if (dogrudan && yerelYedekUygunMu(okunacak)) {
      let okundu = false;
      try {
        okundu = await yerelYedekOku(app, id, `${yzCevapladi ? '' : 'Yapay zekâ okuyamadı: '}${mesaj}`, { otomatikStok, kullaniciId: isleyen });
        if (okundu) await require('../push').pushGonder('fatura', { sube: f.sube_id, kullanici: f.kullanici_id, kayit: f.id }).catch(() => {});
      } catch (hata) {
        console.error('Fatura yerel yedek okunamadi', id, hata.code || '');
      }
      const sonHali = faturaGetir(id, f.sube_id);
      if (sonHali?.durum !== 'okunuyor' || yerelOkumaMi(sonHali)) {
        // Bilgisayar da okuyamadıysa fatura elle girilmeyi bekler; gönderen kişi bunu bildirimden öğrenir
        if (!okundu && sonHali) await require('../push').pushGonder('fatura_hata', { sube: f.sube_id, kullanici: f.kullanici_id, kayit: f.id }).catch(() => {});
        return;
      }
    }
    basligiYaz(id, {}, { durum: 'hata', hata: mesaj });
    await require('../push').pushGonder('fatura_hata', { sube: f.sube_id, kullanici: f.kullanici_id, kayit: f.id }).catch(() => {});

  }
}

// Aynı fotoğraf pakette iki kez gelirse tek sayfa sayılır; telefonun okuduğu metin ve satır konumları da ayıklanır.
function tekrarSayfalariAyikla(resimler, metin, konumlar) {
  const ozetler = resimler.map((r) => createHash('sha256').update(r.veri).digest('hex'));
  const tekrar = ozetler.flatMap((o, i) => (ozetler.indexOf(o) < i ? [i + 1] : []));
  if (!tekrar.length) return { resimler, metin, konumlar };
  const yeniNo = (n) => n - tekrar.filter((t) => t < n).length;
  const baslik = /^--- SAYFA (\d+) ---/;
  return {
    resimler: resimler.filter((_, i) => !tekrar.includes(i + 1)),
    metin: metin && metin.split(/^(?=--- SAYFA \d+ ---)/m)
      .filter((p) => !tekrar.includes(Number(baslik.exec(p)?.[1])))
      .map((p) => p.replace(baslik, (_, n) => `--- SAYFA ${yeniNo(Number(n))} ---`)).join(''),
    konumlar: konumlar && konumlar.filter((k) => !tekrar.includes(k.sayfa)).map((k) => ({ ...k, sayfa: yeniNo(k.sayfa) }))
  };
}

function yuklemeSecimi(req, res) {
  const { iliskili_fatura_id: id, ayri_belge: ayri } = req.query;
  if ((id !== undefined && (typeof id !== 'string' || !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))))
      || (ayri !== undefined && ayri !== '1') || (id !== undefined && ayri !== undefined)) {
    res.status(400).json({ error: 'Belge ilişkilendirme seçimi geçersiz' });
    return null;
  }
  return { iliski: id === undefined ? null : Number(id), ayriBelge: ayri === '1' };
}

// ---- Telefondan taranan fatura: { sayfalar: ["data:image/jpeg;base64,...", ...], qr: "...",
//      ozgun_belgeler: [{ ad, veri: base64 }] (Paket 16: değiştirilmeden saklanan özgün PDF/fotoğraf) } ----
router.post('/', faturaYetki('yukle'), express.json({ limit: '45mb' }), async (req, res) => {
  const secim = yuklemeSecimi(req, res);
  if (!secim) return;
  const anahtar = req.get('Idempotency-Key');
  if (anahtar !== undefined && !/^[a-zA-Z0-9._-]{1,128}$/.test(anahtar)) {
    return res.status(400).json({ error: 'Geçersiz işlem kimliği' });
  }
  const ham = Array.isArray(req.body && req.body.sayfalar) ? req.body.sayfalar : [];
  if (!ham.length) return res.status(400).json({ error: 'En az bir sayfa fotoğrafı gönderin' });
  if (ham.length > EN_FAZLA_SAYFA) return res.status(400).json({ error: `En fazla ${EN_FAZLA_SAYFA} sayfa gönderilebilir` });
  let resimler = [];
  for (const d of ham) {
    const m = typeof d === 'string' && d.match(/^data:image\/[a-z]+;base64,([A-Za-z0-9+/=]+)$/);
    const veri = m ? Buffer.from(m[1], 'base64') : null;
    const uzanti = veri && turBul(veri);
    if (!uzanti) return res.status(415).json({ error: 'Sayfalar JPEG, PNG veya WebP fotoğraf olmalı' });
    if (veri.length > SAYFA_SINIRI) return res.status(413).json({ error: 'Sayfa fotoğrafı çok büyük' });
    resimler.push({ veri, uzanti });
  }
  const ocrHam = req.body && req.body.ocr_metin;
  if (ocrHam !== undefined && ocrHam !== null && (typeof ocrHam !== 'string' || ocrHam.length > 200000)) {
    return res.status(400).json({ error: 'OCR metni geçersiz' });
  }
  let ocrMetin = typeof ocrHam === 'string' && ocrHam.trim() ? ocrHam : null;
  const yerelOkuma = req.body.okuma === 'yerel';
  if (yerelOkuma && !ocrMetin) return res.status(400).json({ error: 'Yerel OCR metni eksik' });
  const konum = konumlariOku(req.body.ocr_konumlar);
  if (konum.hata) return res.status(400).json({ error: konum.hata });
  // Paket 18: belge dış yapay zekâ hizmetine yalnız bu belge için açık onayla gönderilir
  const onayHam = req.body.dis_aktarim_onayi;
  if (onayHam !== undefined && onayHam !== null && typeof onayHam !== 'boolean') return res.status(400).json({ error: 'Dış aktarım onayı geçersiz' });
  const disOnay = onayHam === true;
  const qrMetin = typeof req.body.qr === 'string' ? req.body.qr.slice(0, 4000) : null;
  const qr = qrCoz(qrMetin);
  // Öğrenen okuma: "kapalı" ayarında yapay zekâya hiç sorulmaz
  const yz = !yerelOkuma && asistanEtkinMi() && OG.kipOku(req.user.sube_id) !== 'kapali';
  const kaynak = req.body.belge_kaynagi ?? 'foto';
  if (!['foto', 'pdf'].includes(kaynak)) return res.status(400).json({ error: 'Geçersiz belge kaynağı' });
  const ozgunler = FB.govdedenOzgunler(req.body.ozgun_belgeler);
  if (ozgunler.hata) return res.status(ozgunler.status).json({ error: ozgunler.hata, kod: 'ozgun_gecersiz' });
  // PDF'in özdeş sayfaları (ör. boş sayfa) belgenin parçasıdır; yalnız fotoğraf paketi ayıklanır
  if (kaynak === 'foto' && !ozgunler.some((b) => b.uzanti === 'pdf')) {
    ({ resimler, metin: ocrMetin, konumlar: konum.konumlar } = tekrarSayfalariAyikla(resimler, ocrMetin, konum.konumlar));
  }
  // PDF metin katmanı işçide okunur. Parolalı, bozuk ya da sınırı aşan PDF açık hatayla reddedilir; hiçbir şey yazılmaz.
  let pdfSonuc = null;
  let pdfBelge = null;
  let okumaYolu = null;
  for (const belge of ozgunler) {
    if (belge.uzanti !== 'pdf') continue;
    belge.pdf = await FB.pdfOku(belge.veri);
    const hata = FB.pdfHatasi(belge.pdf);
    if (hata) return res.status(hata.status).json({ ...hata, dosya: FB.guvenliAd(belge.ad, 'pdf') });
    okumaYolu ??= belge.pdf.okuma_yolu;
    if (!pdfSonuc && belge.pdf.okuma_yolu === 'pdf_metin') {
      // Metin katmanı ancak kalem ya da numara ve toplam veriyorsa okuma sayılır; yoksa belge OCR yoluna gider
      // Okuma sırası (şartname 6): PDF metin katmanı karekoddan önce gelir; çelişki kaynaklarda açık döner
      const cozulen = metindenFaturaCoz(FB.metinOlustur(belge.pdf.sayfalar), qr, { oncelik: 'metin' });
      if (cozulen.kalemler.length || (cozulen.baslik.fatura_no && cozulen.baslik.toplam !== null)) {
        pdfSonuc = cozulen;
        pdfBelge = belge;
        okumaYolu = 'pdf_metin';
      } else {
        okumaYolu = 'ocr';
        belge.okumaYolu = 'ocr';
      }
    }
  }
  // Metinsiz/karma PDF'nin özgün dosyasını saklamak, eksik raster sayfaları okumaz.
  // Kısmi belgeyi kaydetmeyerek sonraki onay ve otomatik stok adımını da engelle.
  const ocrSayfalari = ozgunler.filter((b) => b.uzanti === 'pdf' && (b.okumaYolu || b.pdf.okuma_yolu) === 'ocr')
    .reduce((toplam, b) => toplam + b.pdf.sayfa_sayisi, 0);
  if (ocrSayfalari > resimler.length) return res.status(422).json({
    kod: 'pdf_sayfa_eksik',
    error: `PDF için ${ocrSayfalari} sayfa okunmalı, ${resimler.length} sayfa görüntüsü gönderildi. Eksik sayfayla fatura kaydedilemez veya onaylanamaz; belge kaydedilmedi.`
  });
  // Metin katmanı okunduysa belge dış yapay zekâya gönderilmez; gönderim belge bazında açık onay ya da şubenin
  // kalıcı iznini ister (her iki yolda da kişisel bilgi maskelenir)
  // Öğrenen okuma: yerel OCR sonucu depo kurallarıyla düzeltilir ve güven puanı hesaplanır. Depo öğrenildiyse ve puan
  // eşiğin üstündeyse ("yalnız emin değilse" ayarı) yapay zekâya sorulmaz; değilse yerel sonuç karşılaştırma için saklanır.
  let yerelKarar = null;
  if (!pdfSonuc && ocrMetin) {
    const cozulen = metindenFaturaCoz(ocrMetin, qr);
    yerelKarar = OG.yerelKarar(req.user.sube_id, cozulen, ocrMetin);
    if (!yerelOcrAnlamliMi(cozulen)) yerelKarar.sonuc = null;
  }
  const yzIzni = kaliciIzinOku(req.user.sube_id);
  const yzGerekli = yz && !pdfSonuc && (yzIzni.dogrudan || !(yerelKarar && yerelKarar.sonuc && !yerelKarar.sor));
  const kalici = yzGerekli && yzIzni.acik;
  const okumaYz = yzGerekli && (disOnay || kalici);
  const yzOnayBekliyor = yzGerekli && !okumaYz;
  let islem = null;
  if (anahtar) {
    const gorselOzetleri = resimler.map((sayfa) => createHash('sha256').update(sayfa.veri).digest('hex'));
    const icerik = [req.user.sube_id, gorselOzetleri, qrMetin, ocrMetin, yerelOkuma];
    if (kaynak !== 'foto' || secim.iliski || secim.ayriBelge) icerik.push(kaynak, secim);
    if (req.body.otomatik_stok === true) icerik.push('otomatik_stok');
    if (disOnay) icerik.push('dis_aktarim_onayi');
    if (ozgunler.length) icerik.push(ozgunler.map((b) => FB.ozet(b.veri)));
    const ozet = createHash('sha256')
      .update(JSON.stringify(icerik))
      .digest('hex');
    islem = { anahtar: `fatura:${anahtar}`, ozet };
  }
  // Seçimi hiç bildirmeyen istek eski bir telefon sayfasındandır: güncel sayfadaki gibi işaretli sayılır, kapatan false gönderir
  const otomatikStok = req.body.otomatik_stok === true
    || (req.body.otomatik_stok === undefined && ['admin', 'eczaci'].includes(req.user.rol));
  const kayit = fotoFaturaKaydet({
    otomatikStok,
    kullanici: req.user, resimler, qr, qrMetin, yz: okumaYz, ocrMetin, islem, kaynak, secim, ozgunler, pdfSonuc, pdfBelge,
    yzOnayBekliyor, sunucudaOku: true, ocrKonumlar: konum.konumlar, ocrMotor: ocrMotoruOku(req.body.ocr_motor), belgeOnayi: !kalici,
    yerelHazir: yerelKarar?.sonuc || null
  });
  if (kayit.durumKodu) return res.status(kayit.durumKodu).json(kayit);
  if (kayit.anahtarCakisiyor) return res.status(409).json({ error: 'İşlem kimliği farklı bir kayıt için kullanılmış' });
  if (kayit.tekrar) res.set('Idempotency-Replayed', 'true');
  else if (okumaYz) arkaPlandaOkut(req.app, kayit.fatura.id, { otomatikStok, onayId: kayit.onayId, kullaniciId: req.user.id, yerel: yerelKarar, yerelOncelik: true });
  else if (kayit.yerelOku) arkaPlandaYerelOku(req.app, kayit.fatura.id);
  else {
    if (yerelKarar?.sonuc && yz) OG.yerelOkumaSay(req.user.sube_id, yerelKarar.vkn);
    kendiDevamEt(req.app, kayit.fatura.id, { otomatikStok, kullaniciId: req.user.id });
  }
  res.status(201).json(okumaYolu && !kayit.tekrar ? { ...kayit.fatura, okuma_yolu: okumaYolu } : kayit.fatura);
});

// ---- Paket 17: çok belgeli yükleme kuyruğu ve gruplama (faturaKuyrugu.js) ----
// POST /kuyruk { kip, belge_sayisi } -> iş; POST /kuyruk/:id/belge (JSON { sira, ad, veri, ocr_metin, qr } ya da
// ham gövde ?sira=&ad=) -> belge; GET /kuyruk/:id -> belge/grup durumu ve ilerleme; POST /kuyruk/:id/grupla;
// POST /kuyruk/:id/yeniden (yalnız başarısız belgeler); DELETE /kuyruk/:id.
const kuyruk = require('../faturaKuyrugu');
const demoKuyrugu = process.env.ECZAM_DEMO === '1';
// Yapay zekâ okuması (gerekirse) kuyruktan birer birer yürür; uygulama (test okuyucusu) ilk istekte alınır
let kuyrukUygulamasi = null;
let kuyrukYzZinciri = Promise.resolve();

function kuyrukIsi(fn) {
  return async (req, res) => {
    if (demoKuyrugu) return res.status(503).json({ error: 'Toplu yükleme kuyruğu tanıtım sürümünde kapalı', kod: 'kuyruk_kapali' });
    kuyrukUygulamasi ??= req.app;
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof kuyruk.KuyrukHatasi || err instanceof FB.BelgeHatasi) {
        return res.status(err.status).json({ error: err.message, kod: err.kod, ...(err.ek || {}) });
      }
      throw err;
    }
  };
}
const kuyrukKimligi = (deger) => (typeof deger === 'string' && /^[1-9]\d{0,15}$/.test(deger) ? Number(deger) : null);

// Kuyruk grubunun taslağı: mevcut fotoğraf/PDF kaydı yolu (tekrar denetimi, özgün belge, işlem geçmişi) kullanılır.
function kuyrukTaslagiYaz({ is, belgeler, secim, icerde }) {
  const k = db.prepare('SELECT id, kullanici_adi, ad_soyad FROM kullanicilar WHERE id = ?').get(is.kullanici_id);
  const kullanici = { ...(k || { id: null }), sube_id: is.sube_id };
  const qrMetin = belgeler.find((b) => b.qr)?.qr ?? null;
  const qr = qrCoz(qrMetin);
  const metin = belgeler.map((b, i) => `--- SAYFA ${i + 1} ---\n${kuyruk.devirSatirlariniAt(b.metin)}`).join('\n');
  let pdfSonuc = null;
  let ocrMetin = null;
  if (belgeler.every((b) => b.uzanti === 'pdf' && b.pdf?.okuma_yolu === 'pdf_metin')) {
    const cozulen = metindenFaturaCoz(metin, qr, { oncelik: 'metin' });
    if (cozulen.kalemler.length || (cozulen.baslik.fatura_no && cozulen.baslik.toplam !== null)) pdfSonuc = cozulen;
  }
  if (!pdfSonuc && belgeler.some((b) => b.metin && b.metin.trim())) ocrMetin = metin;
  const yerelCozum = !pdfSonuc && ocrMetin ? metindenFaturaCoz(ocrMetin, qr) : null;
  if (yerelCozum) OG.kurallariUygula(is.sube_id, yerelCozum, ocrMetin);
  const yerelOkundu = pdfSonuc || (yerelCozum && yerelOcrAnlamliMi(yerelCozum));
  // Paket 18: kuyruk belgeleri dış yapay zekâya kendiliğinden gönderilmez; taslak açıldıktan sonra kullanıcı
  // belge bazında onay vererek "Yapay zekâ ile oku"yu seçebilir. Şubede kalıcı izin açıksa yerelde okunamayan
  // fotoğraflı taslak onay sorulmadan (maskelenerek) okunur; PDF sayfası sunucuda görüntü olmadığından gönderilmez.
  const yzIzni = kaliciIzinOku(is.sube_id);
  const yzBagli = (yzIzni.dogrudan ? !pdfSonuc : !yerelOkundu) && asistanEtkinMi() && OG.kipOku(is.sube_id) !== 'kapali';
  // E-postadan gelen belge (faturaEposta.js; istemci bu ön eki gönderemez) kalıcı izin açık olsa da kendiliğinden gönderilmez.
  const epostadan = String(is.istek_anahtari || '').startsWith('eposta:');
  const yz = yzBagli && !epostadan && yzIzni.acik && belgeler.some((b) => b.uzanti !== 'pdf');
  const sonuc = fotoFaturaKaydet({
    otomatikStok: is.otomatik_stok === 1 && !epostadan && Boolean(k),
    kullanici, qr, qrMetin, yz, ocrMetin, islem: null, secim, pdfSonuc, icerde, epostadan, yzOnayBekliyor: yzBagli && !yz, sunucudaOku: belgeler.every((b) => b.uzanti !== 'pdf'), sablonMetni: metin, belgeOnayi: false,
    yerelHazir: yerelOkundu && !pdfSonuc ? yerelCozum : null,
    kaynak: belgeler.some((b) => b.uzanti === 'pdf') ? 'pdf' : 'foto',
    resimler: belgeler.filter((b) => b.uzanti !== 'pdf').map((b) => ({ veri: b.veri, uzanti: b.uzanti })),
    ozetSayfalari: belgeler.map((b) => ({ veri: b.veri })),
    ozgunler: belgeler.map((b) => ({
      ad: b.ad, veri: b.veri, uzanti: b.uzanti, pdf: b.pdf || undefined,
      ...(b.pdf?.okuma_yolu === 'pdf_metin' && !pdfSonuc ? { okumaYolu: 'ocr' } : {})
    }))
  });
  if (sonuc.yerelOku) arkaPlandaYerelOku(kuyrukUygulamasi, sonuc.fatura.id);
  return sonuc.fatura ? { ...sonuc, okut: yz } : sonuc;
}

router.post('/kuyruk', faturaYetki('yukle'), kuyrukIsi((req, res) => {
  const anahtar = req.get('Idempotency-Key');
  if (anahtar !== undefined && !/^[a-zA-Z0-9._-]{1,128}$/.test(anahtar)) return res.status(400).json({ error: 'Geçersiz işlem kimliği' });
  const { is, tekrar } = kuyruk.isAc({ kullanici: req.user, kip: req.body.kip, belgeSayisi: req.body.belge_sayisi, anahtar, otomatikStok: req.body.otomatik_stok === true });
  if (tekrar) res.set('Idempotency-Replayed', 'true');
  res.status(tekrar ? 200 : 201).json(kuyruk.isDurumu(is.id, req.user.sube_id));
}));

router.get('/kuyruk', faturaYetki('goruntule'), kuyrukIsi((req, res) => {
  res.json({ isler: kuyruk.isListesi(req.user.sube_id, { hepsi: req.query.hepsi === '1' }) });
}));

router.get('/kuyruk/:id', faturaYetki('goruntule'), kuyrukIsi((req, res) => {
  const id = kuyrukKimligi(req.params.id);
  const durum = id && kuyruk.isDurumu(id, req.user.sube_id);
  if (!durum) return res.status(404).json({ error: 'Yükleme işi bulunamadı' });
  res.json(durum);
}));

const kuyrukHamGovde = express.raw({ type: (req) => !req.is('application/json'), limit: '11mb' });
router.post('/kuyruk/:id/belge', faturaYetki('yukle'), kuyrukHamGovde, kuyrukIsi((req, res) => {
  const isId = kuyrukKimligi(req.params.id);
  if (!isId) return res.status(404).json({ error: 'Yükleme işi bulunamadı' });
  let girdi;
  if (Buffer.isBuffer(req.body)) {
    girdi = { sira: Number(req.query.sira), ad: typeof req.query.ad === 'string' ? req.query.ad : undefined, veri: req.body };
  } else {
    const g = req.body || {};
    if (typeof g.veri !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(g.veri)) return res.status(400).json({ error: 'Belge verisi geçersiz', kod: 'belge_gecersiz' });
    if (g.ad !== undefined && typeof g.ad !== 'string') return res.status(400).json({ error: 'Belge adı geçersiz', kod: 'belge_gecersiz' });
    girdi = { sira: g.sira, ad: g.ad, veri: Buffer.from(g.veri, 'base64'), ocrMetin: g.ocr_metin ?? null, qr: g.qr ?? null };
  }
  const sonuc = kuyruk.belgeEkle({ kullanici: req.user, isId, ...girdi });
  const belge = kuyruk.belgeGorunumu(sonuc.belge);
  if (sonuc.yeniden_gonderim) res.set('Idempotency-Replayed', 'true');
  res.status(sonuc.yeniden_gonderim ? 200 : 201).json({ belge, ...(sonuc.tekrar ? { tekrar: true } : {}) });
}));

router.post('/kuyruk/:id/grupla', faturaYetki('yukle'), kuyrukIsi((req, res) => {
  const isId = kuyrukKimligi(req.params.id);
  if (!isId) return res.status(404).json({ error: 'Yükleme işi bulunamadı' });
  const { gruplar, disarida, oneriyi_onayla: onayla } = req.body || {};
  const sonuc = kuyruk.grupla({ kullanici: req.user, isId, gruplar, disarida: disarida ?? [], oneriyiOnayla: onayla === true });
  res.json({ ...sonuc, durum: kuyruk.isDurumu(isId, req.user.sube_id) });
}));

router.post('/kuyruk/:id/yeniden', faturaYetki('yukle'), kuyrukIsi((req, res) => {
  const isId = kuyrukKimligi(req.params.id);
  if (!isId) return res.status(404).json({ error: 'Yükleme işi bulunamadı' });
  const sonuc = kuyruk.yenidenIsle({ kullanici: req.user, isId, belgeIdleri: req.body?.belgeler ?? null });
  res.json({ ...sonuc, durum: kuyruk.isDurumu(isId, req.user.sube_id) });
}));

router.delete('/kuyruk/:id', faturaYetki('yukle'), kuyrukIsi((req, res) => {
  const isId = kuyrukKimligi(req.params.id);
  if (!isId) return res.status(404).json({ error: 'Yükleme işi bulunamadı' });
  res.json(kuyruk.isIptal({ kullanici: req.user, isId }));
}));

// ---- Fotografi ya da XML'i olmayan fatura: bos acilir, satirlar elle girilir ----
// Elle fatura: bos acilir; depo ekstresinden gelince ust bilgiler (tedarikci, no, tarih, toplam, tip) dolu acilir
router.post('/elle', faturaYetki('yukle'), (req, res) => {
  if (req.body !== undefined && (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body))) {
    return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  }
  const b = req.body || {};
  const metin = (v, sinir) => (v === undefined || v === null || v === '' ? null : typeof v === 'string' && v.trim().length <= sinir ? v.trim() : undefined);
  const ted = metin(b.tedarikci_ad, 200);
  const no = metin(b.fatura_no, 60);
  if (ted === undefined || no === undefined) return res.status(400).json({ error: 'Tedarikçi adı ya da fatura no geçersiz' });
  if (b.tarih != null && !(typeof b.tarih === 'string' && GUN_RE.test(b.tarih) && tarihCoz(b.tarih) === b.tarih)) return res.status(400).json({ error: 'Tarih geçersiz' });
  if (b.tarih > yerelGun(FATURA_ILERI_GUN)) return res.status(400).json({ error: `Fatura tarihi bugünden en çok ${FATURA_ILERI_GUN} gün ileride olabilir. Tarihi kontrol edin.` });
  const tur = belgeTuruCoz(b);
  if (tur.hata) return res.status(400).json({ error: tur.hata });
  if (b.toplam != null) {
    const gecerli = typeof b.toplam === 'number' && Number.isFinite(b.toplam) && Math.abs(b.toplam) < 1e9
      && (tur.belge_turu === 'fiyat_farki' ? b.toplam !== 0 : b.toplam > 0);
    if (!gecerli) return res.status(400).json({ error: 'Toplam geçersiz' });
  }
  const kdvHaric = b.kdv_haric === undefined || b.kdv_haric === null ? null : b.kdv_haric;
  const kdv = b.kdv === undefined || b.kdv === null ? null : b.kdv;
  if (kdvHaric !== null && !(typeof kdvHaric === 'number' && Number.isFinite(kdvHaric) && Math.abs(kdvHaric) < 1e9)) {
    return res.status(400).json({ error: 'KDV hariç tutar geçersiz' });
  }
  if (kdv !== null && !(typeof kdv === 'number' && Number.isFinite(kdv) && Math.abs(kdv) < 1e9)) {
    return res.status(400).json({ error: 'KDV tutarı geçersiz' });
  }
  // Kilitli döneme elle açılan fatura sonradan ne düzenlenebilir ne silinebilir. Fotoğraf ve XML taslak olarak saklanmaya devam eder.
  if (b.tarih && kilitliyseReddet(res, b.tarih)) return;
  const nedenSonuc = iadeNedeniCoz(b.iade_nedeni);
  if (nedenSonuc.hata) return res.status(400).json({ error: nedenSonuc.hata });
  if (nedenSonuc.neden && tur.belge_turu !== 'iade') {
    return res.status(400).json({ error: 'İade nedeni yalnızca iade faturalarında kullanılabilir' });
  }
  const kaynakSonuc = kaynakFaturaDogrula(req.user.sube_id, null, b.kaynak_fatura_id, tur.belge_turu);
  if (kaynakSonuc.hata) return res.status(kaynakSonuc.durum || 400).json({ error: kaynakSonuc.hata, ...(kaynakSonuc.kod ? { kod: kaynakSonuc.kod } : {}) });
  const ff = fiyatFarkiCoz(b, null, tur.belge_turu);
  if (ff.hata) return res.status(400).json({ error: ff.hata });
  if (b.odeme_sekli !== undefined && OSS.secimOku(b).hata) return res.status(400).json({ error: OSS.secimOku(b).hata });
  if (no && ted && db.prepare("SELECT 1 FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL AND fatura_no = ? AND COALESCE(tedarikci_ad, '') = ?").get(req.user.sube_id, no, ted)) {
    return res.status(409).json({ error: 'Bu tedarikçinin bu numaralı faturası zaten var', kod: 'mukerrer' });
  }
  const yazKdvHaric = tur.belge_turu === 'fiyat_farki' ? ff.kdv_haric : kdvHaric === null ? null : y2Kurus(kdvHaric);
  const yazKdv = tur.belge_turu === 'fiyat_farki' ? ff.kdv : kdv === null ? null : y2Kurus(kdv);
  const yazToplam = tur.belge_turu === 'fiyat_farki' ? ff.toplam : b.toplam == null ? null : y2Kurus(b.toplam);
  // Başka yazılmış depo adıyla kayıtlı aynı belge kaydedilirken reddedilir; burada da reddedilmezse geride satırsız kayıt kalır
  const ayniBelge = belgeAdaylari(req.user.sube_id, { fatura_no: no, tarih: b.tarih, toplam: yazToplam, para_birimi: 'TRY' }).kesin;
  if (ayniBelge.length) {
    const { id: eskiId, tedarikci_ad: eskiAd } = ayniBelge[0].kayit;
    return tekrarYaniti(res, ayniBelge, { error: `Bu fatura "${eskiAd || 'tedarikçi adı yok'}" adıyla zaten kayıtlı (#${eskiId}).` });
  }
  const id = Number(
    db.prepare(
      `INSERT INTO faturalar (
         sube_id, kullanici_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, kdv_haric, kdv, toplam,
         belge_tipi, belge_turu, kaynak_fatura_id, iade_nedeni,
         fiyat_farki_yonu, fiyat_farki_matrah, fiyat_farki_kdv, fiyat_farki_toplam
       ) VALUES (?, ?, 'elle', 'bekliyor', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      req.user.sube_id, req.user.id, ted, no, b.tarih || null, yazKdvHaric, yazKdv, yazToplam,
      tur.belge_tipi, tur.belge_turu, kaynakSonuc.kaynak_fatura_id, nedenSonuc.neden,
      ff.fiyat_farki_yonu, ff.fiyat_farki_matrah, ff.fiyat_farki_kdv, ff.fiyat_farki_toplam
    ).lastInsertRowid
  );
  if (b.odeme_sekli !== undefined) {
    const secim = OSS.secimOku(b);
    if (!secim.hata) OSS.kullaniciSeciminiYaz(faturaGetir(id, req.user.sube_id), secim);
  } else odemeTespiti(id);
  const olusan = faturaGetir(id, req.user.sube_id);
  olayKaydet({
    faturaId: id, subeId: req.user.sube_id, revizyon: olusan.revizyon, islemTuru: 'olusturma',
    kullanici: req.user, faturaNo: olusan.fatura_no, sonraki: anlikGoruntu(olusan, [])
  });
  res.status(201).json({ id, durum: 'bekliyor', revizyon: olusan.revizyon, belge_tipi: olusan.belge_tipi, belge_turu: belgeTuruOku(olusan) });
});

// ---- e-Fatura / e-Arsiv XML (ya da zip) yukleme: birebir dogru veri ----
function xmlIceriAl(dosya, { otomatikStok = false, subeId, kullaniciId, klasorden = false, depodan = false, epostadan = false, secim }) {
  let f;
  try {
    f = dosyadanFatura(dosya);
  } catch (err) {
    return { gecersiz: true, hata: err.message || 'Fatura dosyası okunamadı' };
  }
  const b = f.fatura || {};
  const kalemler = (f.satirlar || []).map((s) => ({
    urun_adi: s.ad || 'Ürün',
    barkod: s.barkod || null,
    miktar: s.adet ?? null,
    mf: s.mf || null,
    birim: s.birim || null,
    birim_fiyat: s.liste_fiyati,
    iskonto_orani: s.maliyet.iskonto_orani,
    kdv_orani: s.kdv_orani ?? null,
    kdv_tutari: s.kdv_tutari ?? null,
    tutar: s.tutar ?? null,
    parti_no: s.parti_no,
    skt: s.skt
  }));
  const veri = maliyetGirdileriniNormalizeEt({
    tedarikci_ad: b.tedarikci && b.tedarikci.ad,
    tedarikci_vkn: b.tedarikci && b.tedarikci.vkn,
    fatura_no: b.no,
    tarih: b.tarih,
    vade_tarihi: b.vade,
    ettn: b.ettn,
    para_birimi: b.para,
    kdv_haric: b.kdv_haric,
    kdv: b.kdv,
    toplam: b.odenecek,
    kalemler
  });
  veri.baslik.para_birimi = b.para;
  const ettn = veri.baslik.ettn?.trim().toLowerCase();
  if ((klasorden || depodan || epostadan) && !ettn) return { gecersiz: true, hata: 'Otomatik alınan faturada ETTN gerekli.' };
  // Depodan toplu çekme ve e-postadan alma, eczacının iptal ettiği faturayı kendiliğinden geri getirmez (elle yüklenirse yeni kayıt açılır)
  if ((depodan || epostadan) && db.prepare('SELECT 1 FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NOT NULL AND lower(trim(ettn)) = ? LIMIT 1').get(subeId, ettn)) {
    return { tekrar: true, kod: 'fatura_iptal', hata: 'Bu fatura daha önce iptal edilmiş.' };
  }
  const ozet = dosyaOzeti('xml', 'xml', { dosya });
  // Özgün XML/ZIP baytı değiştirilmeden saklanır (Paket 16)
  const ozgunTur = FB.turBul(dosya);
  const ozgun = ['xml', 'zip'].includes(ozgunTur) && dosya.length <= FB.TURLER[ozgunTur].sinir
    ? { veri: dosya, uzanti: ozgunTur, ad: `${String(b.no || 'e-fatura').slice(0, 60)}.${ozgunTur}`, okumaYolu: 'xml' } : null;
  const yazilanlar = [];
  const ozgunYaz = (faturaId) => ozgun && FB.ozgunKaydet({ faturaId, subeId, kullaniciId, belge: ozgun, yazilanlar });
  db.exec('BEGIN IMMEDIATE');
  try {
    const karar = yuklemeKarari(subeId, veri.baslik, { ...secim, ozet, kalemler: veri.kalemler, otomatik: klasorden || depodan || epostadan });
    if (karar.durumKodu) {
      if (karar.baglandi) ozgunYaz(karar.fatura_id);
      db.exec('COMMIT');
      return { ...karar, hata: karar.error };
    }
    const belgeTipi = String(b.tip || '').toLocaleUpperCase('tr-TR') === 'IADE' ? 'iade' : 'alis';
    const id = Number(db.prepare(
      "INSERT INTO faturalar (sube_id, kullanici_id, kaynak, durum, klasorden, epostadan, belge_tipi, belge_turu) VALUES (?, ?, 'xml', 'okundu', ?, ?, ?, ?)"
    ).run(subeId, kullaniciId, Number(klasorden), Number(epostadan), belgeTipi, belgeTipi).lastInsertRowid);
    kalemleriYaz(id, veri.kalemler, [], veri.baslik);
    const uyarilar = [...(f.uyarilar || []), ...kayitUyarilari(veri, true).filter((u) => !/okunamadı/.test(u))];
    const durum = uyarilar.length ? 'kontrol' : 'okundu';
    basligiYaz(id, veri.baslik, { okuyan: depodan ? 'depo' : 'e-fatura', uyarilar: uyarilar.length ? JSON.stringify(uyarilar) : null, durum });
    odemeTespiti(id, b.odeme || null);
    ozetBagla({ id, sube_id: subeId }, ozet);
    const ozgunKayit = ozgunYaz(id);
    const olusan = faturaGetir(id, subeId);
    olayKaydet({
      faturaId: id, subeId, revizyon: olusan.revizyon, islemTuru: 'olusturma',
      kullanici: kullaniciId ? { id: kullaniciId } : null, faturaNo: olusan.fatura_no,
      sonraki: anlikGoruntu(olusan, kalemlerGetir(id))
    });
    // Alan kaynakları: XML öğe yoluyla (Paket 18)
    okumaKaynaklariniYaz({
      fatura: olusan, revizyon: olusan.revizyon, kullaniciId: kullaniciId ?? null, yol: 'xml', motor: depodan ? 'depo-xml' : 'ubl-xml',
      kaynak: yapisalKaynaklar(veri, { yol: 'xml', xmlYollari: XML_ALAN_YOLLARI, kalemNo: (f.satirlar || []).map((x) => x.satir), ozgunBelgeId: ozgunKayit?.id ?? null })
    });
    const stok = otomatikStok && b.tip === 'SATIS' ? otomatikStogaAl(id, subeId, kullaniciId) : {};
    db.exec('COMMIT');
    return { id, durum, revizyon: olusan.revizyon, ...stok };
  } catch (err) {
    db.exec('ROLLBACK');
    FB.yazilanlariGeriAl(yazilanlar);
    throw err;
  }
}

const depoFaturalari = require('../depolar/fatura');

function depoSecimi(req, res, next) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0 || !db.prepare('SELECT 1 FROM tedarikciler WHERE id = ?').get(id)) {
    return res.status(404).json({ error: 'Depo bulunamadı' });
  }
  req.faturaDeposu = id;
  next();
}

router.get('/depo/:id', faturaYetki('goruntule'), depoSecimi, (req, res) => {
  res.json(depoFaturalari.durum(req.user.sube_id, req.faturaDeposu, req.app.locals.depoFaturaAdaptorlari));
});
router.put('/depo/:id', faturaYetki('yonetim'), requireRole('admin'), depoSecimi, (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const { mod, servis } = req.body;
  if (!['kapali', 'deneme', 'canli'].includes(mod)) return res.status(400).json({ error: 'Geçersiz depo fatura modu' });
  try {
    depoFaturalari.ayarla(req.user.sube_id, req.faturaDeposu, mod, servis, req.app.locals.depoFaturaAdaptorlari);
    res.json(depoFaturalari.durum(req.user.sube_id, req.faturaDeposu, req.app.locals.depoFaturaAdaptorlari));
  } catch (err) {
    if (err instanceof depoFaturalari.DepoFaturaHatasi) return res.status(400).json({ error: err.message });
    throw err;
  }
});

router.post('/depo/:id/cek', faturaYetki('yukle'), depoSecimi, async (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const { baslangic, bitis } = req.body;
  if (!depoFaturalari.aralikGecerliMi(baslangic, bitis)) return res.status(400).json({ error: 'En fazla 31 günlük geçerli tarih aralığı girin' });
  const subeId = req.user.sube_id;
  const id = req.faturaDeposu;
  const { mod, servis } = depoFaturalari.durum(subeId, id, req.app.locals.depoFaturaAdaptorlari);
  if (mod === 'kapali') return res.status(409).json({ error: 'Depo fatura bağlantısı kapalı' });
  if (mod === 'deneme') return res.json(depoFaturalari.denemeOnizle(baslangic));
  if (process.env.ECZAM_DEMO === '1') return res.status(403).json({ error: 'Deneme sunucusunda canlı depo bağlantısı kapalı' });
  let dosyalar;
  try {
    dosyalar = await depoFaturalari.faturalariGetir({ subeId, id, servis, baslangic, bitis }, req.app.locals.depoFaturaAdaptorlari);
  } catch (err) {
    if (err instanceof depoFaturalari.DepoFaturaHatasi) return res.status(502).json({ error: err.message });
    throw err;
  }
  if (!db.prepare("SELECT 1 FROM kullanicilar WHERE id = ? AND sube_id = ? AND aktif = 1 AND rol IN ('admin','eczaci')").get(req.user.id, subeId)) {
    return res.status(403).json({ error: 'Depo faturası aktarım yetkisi değişti' });
  }
  const etkin = depoFaturalari.durum(subeId, id, req.app.locals.depoFaturaAdaptorlari);
  if (etkin.mod !== 'canli' || etkin.servis !== servis) return res.status(409).json({ error: 'İstek sırasında depo bağlantı ayarı değişti' });
  const yanit = { eklenen: [], zaten_var: 0, hatalar: [] };
  for (const [sira, dosya] of dosyalar.entries()) {
    const r = xmlIceriAl(dosya, { subeId, kullaniciId: req.user.id, depodan: true });
    if (r.tekrar) yanit.zaten_var++;
    else if (r.gecersiz) yanit.hatalar.push({ sira: sira + 1, hata: 'Depo faturası okunamadı veya ETTN eksik' });
    else yanit.eklenen.push(r.id);
  }
  res.json(yanit);
});

// Açık liste, başka cihazdan gelen ya da değişen faturayı bu kısa imzadan anlar
const listeImzasi = (subeId) => db.prepare("SELECT COALESCE(MAX(id), 0) || ':' || COUNT(*) || ':' || COALESCE(SUM(revizyon), 0) || ':' || COALESCE(SUM(durum = 'okunuyor'), 0) AS imza FROM faturalar WHERE sube_id = ?").get(subeId).imza;
router.get('/son-durum', faturaYetki('goruntule'), (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ imza: listeImzasi(req.user.sube_id) });
});

router.get('/klasor', faturaYetki('goruntule'), (req, res) => {
  const K = require('../faturaKlasoru');
  const { yol } = K.ayarOku(req.user.sube_id);
  res.json({ yol: req.user.rol === 'admin' ? yol : '', aktif: Boolean(yol), son: K.sonTaramaOku(req.user.sube_id) });
});

router.put('/klasor', faturaYetki('yonetim'), requireRole('admin'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const K = require('../faturaKlasoru');
  try {
    const ayar = K.ayarla(req.body.yol, req.user);
    res.json({ yol: ayar.yol, aktif: Boolean(ayar.yol) });
  } catch (err) {
    if (err instanceof K.KlasorHatasi) return res.status(400).json({ error: err.message });
    throw err;
  }
});

router.post('/klasor/tara', faturaYetki('yonetim'), requireRole('admin'), async (req, res) => {
  const K = require('../faturaKlasoru');
  if (!K.ayarOku(req.user.sube_id).yol) return res.status(404).json({ error: 'Bu şube için klasör ayarlanmadı' });
  res.json(await K.tara(req.user.sube_id));
});

// ---- E-posta kutusundan alma (faturaEposta.js) ----
router.get('/eposta', faturaYetki('goruntule'), (req, res) => {
  res.json(require('../faturaEposta').gorunum(req.user));
});

const epostaIsi = (fn) => async (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const E = require('../faturaEposta');
  try {
    res.json(await fn(E, req));
  } catch (err) {
    if (err instanceof E.EpostaHatasi) return res.status(400).json({ error: err.message });
    throw err;
  }
};
router.put('/eposta', faturaYetki('yonetim'), requireRole('admin'), epostaIsi((E, req) => E.ayarla(req.body, req.user)));
router.post('/eposta/dene', faturaYetki('yonetim'), requireRole('admin'), epostaIsi((E, req) => E.dene(req.body, req.user)));
router.post('/eposta/tara', faturaYetki('yonetim'), requireRole('admin'), async (req, res) => {
  const E = require('../faturaEposta');
  if (!E.ayarOku(req.user.sube_id).aktif || E.kapaliNedeni()) return res.status(404).json({ error: 'Bu şubede e-postadan fatura alma açık değil' });
  res.json(await E.tara(req.user.sube_id));
});

router.post('/xml', faturaYetki('yukle'), express.raw({ type: () => true, limit: '20mb' }), (req, res) => {
  const secim = yuklemeSecimi(req, res);
  if (!secim) return;
  const sonuc = xmlIceriAl(req.body, { otomatikStok: req.get('X-Eczam-Otomatik-Stok') === '1', subeId: req.user.sube_id, kullaniciId: req.user.id, secim });
  if (sonuc.durumKodu) return res.status(sonuc.durumKodu).json(sonuc);
  if (sonuc.gecersiz) return res.status(400).json({ error: sonuc.hata });
  kendiDevamEt(req.app, sonuc.id, { otomatikStok: req.get('X-Eczam-Otomatik-Stok') === '1', kullaniciId: req.user.id });
  res.status(201).json(sonuc);
});

// Liste suzgeci: tarih araligi, arama (tedarikci / fatura no / VKN / kalemdeki urun adi ya da barkod),
// durum, tedarikci ve siralama. Liste, ozet, Excel ve CSV ayni suzgeci kullanir: ekranda ne varsa o aktarilir.
// Yalnız mevcut kesin mükerrer hata biçimi; tespit ve kayıt davranışını değiştirmez.
const MUKERRER_ID_SQL = `(CASE WHEN durum = 'hata'
  AND CAST(substr(hata, 11) AS INTEGER) > 0
  AND hata = 'Bu belge #' || CAST(CAST(substr(hata, 11) AS INTEGER) AS TEXT) || ' numaralı faturayla eşleşiyor.'
  THEN CAST(substr(hata, 11) AS INTEGER) END)`;
// "Elle girilecek" yazan fotoğraf: okunamadı, elle doldurulacak. Elle açılan taslak buna girmez.
const ELLE_GIRILECEK_SQL = "durum = 'bekliyor' AND kaynak = 'foto' AND iptal_tarihi IS NULL";
const DURUM_SUZGECI = {
  okunuyor: "durum = 'okunuyor'",
  kontrol: "durum IN ('kontrol', 'bekliyor')",
  // Onay bekleyen (okundu / kontrol / bekliyor, stoga alinmamis): ana sayfa ve bildirim merkezi bu suzgeci kullanir
  onay_bekleyen: "durum IN ('okundu', 'kontrol', 'bekliyor') AND mal_kabul_id IS NULL",
  hata: `durum = 'hata' AND ${MUKERRER_ID_SQL} IS NULL`,
  okunamayan: `(durum = 'hata' OR (${ELLE_GIRILECEK_SQL})) AND ${MUKERRER_ID_SQL} IS NULL`,
  mukerrer: `${MUKERRER_ID_SQL} IS NOT NULL`,
  okundu: "durum = 'okundu'",
  onaylandi: "durum = 'onaylandi' AND mal_kabul_id IS NULL",
  stokta: 'mal_kabul_id IS NOT NULL',
  iptal: 'iptal_tarihi IS NOT NULL'
};
const SIRALAMA = {
  tarih: `COALESCE(tarih, ${sqlYerelGun('olusturma')})`,
  tedarikci: sqlTurkceSira("COALESCE(tedarikci_ad, '')"),
  fatura_no: 'lower(COALESCE(fatura_no, \'\'))',
  kalem: '(SELECT COUNT(*) FROM fatura_kalemleri k WHERE k.fatura_id = faturalar.id)',
  kdv_haric: 'COALESCE(kdv_haric, 0)',
  kdv: 'COALESCE(kdv, 0)',
  toplam: 'COALESCE(toplam, 0)',
  vade: "COALESCE(vade_tarihi, '9999-12-31')",
  durum: 'durum'
};
const GUN_RE = /^\d{4}-\d{2}-\d{2}$/;
const BELGE_TURU_SQL = "COALESCE(belge_turu, belge_tipi, 'alis')";
// Toplamlarda iade faturasi alistan duser (net alis); irsaliye, hizmet ve genel gider mal alis toplamina girmez
const ISARET = `(CASE WHEN ${BELGE_TURU_SQL} = 'iade' THEN -1 WHEN ${BELGE_TURU_SQL} IN ('irsaliye', 'hizmet', 'genel_gider') THEN 0 ELSE 1 END)`;
// Para birimi yazılmamış belge ekranda TL gösterilir; toplamda da TL grubundadır
const PARA_SQL = "COALESCE(NULLIF(upper(trim(para_birimi)), ''), 'TRY')";
const tekDeger = (v) => (typeof v === 'string' ? v.trim() : '');
// Tanınmayan ödeme süzgeci sessizce yok sayılıp tüm faturalar dönmesin
function listeSuzgecHatasi(query) {
  const odemeSekli = tekDeger(query.odeme_sekli);
  if (odemeSekli && !ODEME_SEKILLERI.includes(odemeSekli)) return 'Ödeme şekli süzgeci geçersiz (peşin, vadeli, haftalık ya da belirsiz olmalı)';
  const odemeDurumu = tekDeger(query.odeme_durumu);
  if (odemeDurumu && !OSS.ODEME_DURUM_SUZGECLERI.includes(odemeDurumu)) return 'Ödeme durumu süzgeci geçersiz (odenmemis_vadeli, bu_hafta ya da gecikmis olmalı)';
  return null;
}

function listeSorgusu(subeId, query) {
  const kosul = ['sube_id = ?'];
  const p = [subeId];
  const bas = tekDeger(query.bas);
  const bit = tekDeger(query.bit);
  if (/^\d{4}-\d{2}-\d{2}$/.test(bas)) (kosul.push(`COALESCE(tarih, ${sqlYerelGun('olusturma')}) >= ?`), p.push(bas));
  if (/^\d{4}-\d{2}-\d{2}$/.test(bit)) (kosul.push(`COALESCE(tarih, ${sqlYerelGun('olusturma')}) <= ?`), p.push(bit));
  const q = tekDeger(query.q).slice(0, 100);
  if (q) {
    // Urun adi, barkod, urun kodu, parti no veya not ile de aranir: "bu urun hangi faturayla geldi?"
    kosul.push(`(tedarikci_ad GLOB ? OR fatura_no GLOB ? OR tedarikci_vkn GLOB ? OR notlar GLOB ? OR EXISTS (
      SELECT 1 FROM fatura_kalemleri k WHERE k.fatura_id = faturalar.id AND (k.urun_adi GLOB ? OR k.barkod = ? OR k.urun_kodu GLOB ? OR k.parti_no GLOB ?)))`);
    const kalip = globKalibi(q);
    p.push(kalip, kalip, kalip, kalip, kalip, q, kalip, kalip);
  }
  const durum = tekDeger(query.durum);
  if (Object.hasOwn(DURUM_SUZGECI, durum)) kosul.push(DURUM_SUZGECI[durum]);
  if (durum !== 'iptal' && tekDeger(query.iptaller) !== '1') kosul.push('iptal_tarihi IS NULL');
  const tip = tekDeger(query.belge_turu) || tekDeger(query.tip);
  if (TUM_BELGE_TURLERI.includes(tip)) (kosul.push(`${BELGE_TURU_SQL} = ?`), p.push(tip));
  const odemeSekli = tekDeger(query.odeme_sekli);
  if (ODEME_SEKILLERI.includes(odemeSekli)) (kosul.push("COALESCE(odeme_sekli, 'belirsiz') = ?"), p.push(odemeSekli));
  // Ödeme durumu hızlı süzgeçleri: kümeler cari tahsis görünümünden hesaplanır (şube kapsamlı)
  const odemeDurumu = tekDeger(query.odeme_durumu);
  let kalanlar = null;
  if (OSS.ODEME_DURUM_SUZGECLERI.includes(odemeDurumu)) {
    kalanlar = OSS.odemeDurumuKalanlari(subeId, odemeDurumu);
    kosul.push('id IN (SELECT value FROM json_each(?))');
    p.push(JSON.stringify([...kalanlar.keys()]));
  }
  const tedarikci = tekDeger(query.tedarikci).slice(0, 200);
  // Kayıtlı tedarikçi seçildiyse belgede unvanı başka yazılan ama vergi numarası aynı faturalar da gelir
  if (tedarikci) (kosul.push(`(COALESCE(tedarikci_ad, '') = ? OR tedarikci_vkn IN (SELECT vergi_no FROM tedarikciler WHERE firma_adi = ? AND vergi_no <> ''))`), p.push(tedarikci === '—' ? '' : tedarikci, tedarikci));
  const alan = Object.hasOwn(SIRALAMA, tekDeger(query.sirala)) ? tekDeger(query.sirala) : 'tarih';
  const yon = tekDeger(query.yon) === 'artan' ? 'ASC' : 'DESC';
  return { kalanlar, where: kosul.join(' AND '), p, alan: SIRALAMA[alan], yon, sira: `${SIRALAMA[alan]} ${yon}, id ${yon}` };
}

// Ödeme süzgeciyle gelen satır belge tutarının yanında kalan borcu da taşır (belgenin para biriminde)
function kalanEkle(f, kalanlar) {
  const k = kalanlar?.get(f.id);
  return k ? { ...f, kalan: Number(k.kalan_kurus) / 100, kalan_para_birimi: k.para_birimi, borca_islendi: k.borca_islendi } : f;
}

// Liste en fazla 500 satir; telefon son faturalar icin ?limit=10 ister (500 satir cekip atmasin)
const limitOku = (deger) => {
  const n = Number(tekDeger(deger));
  return Number.isInteger(n) && n >= 1 && n <= 500 ? n : 500;
};
// Okunamayan fotoğrafın nedeni listede de görünür (ilk uyarı ya da hata)
const OKUMA_NOTU_SQL = `CASE WHEN kaynak = 'foto' AND durum IN ('bekliyor', 'hata') THEN COALESCE(hata, CASE WHEN json_valid(uyarilar) THEN json_extract(uyarilar, '$[0]') END) END`;
const LISTE_ALANLARI = `id, kaynak, klasorden, epostadan, okuyan, durum, ${MUKERRER_ID_SQL} AS mukerrer_fatura_id, ${OKUMA_NOTU_SQL} AS okuma_notu, revizyon, iptal_tarihi, iptal_nedeni, mal_kabul_id, tedarikci_hareket_id, ters_islem_hareket_id, siparis_id,
              belge_tipi, ${BELGE_TURU_SQL} AS belge_turu, kaynak_fatura_id, iade_nedeni, fiyat_farki_yonu, fiyat_farki_matrah, fiyat_farki_kdv, fiyat_farki_toplam,
              tedarikci_ad, fatura_no, tarih, vade_tarihi, kdv_haric, kdv, toplam, para_birimi, sayfa_sayisi, olusturma,
              favori, etiketler, notlar, COALESCE(odeme_sekli, 'belirsiz') AS odeme_sekli, odeme_sekli_kaynak`;
function faturalariListele(subeId, query) {
  const { where, p, sira, kalanlar } = listeSorgusu(subeId, query);
  return db
    .prepare(
      `SELECT ${LISTE_ALANLARI},
              (SELECT COUNT(*) FROM fatura_kalemleri k WHERE k.fatura_id = faturalar.id) AS kalem_sayisi,
              (SELECT COUNT(*) FROM fatura_kalemleri k WHERE k.fatura_id = faturalar.id AND k.ilac_kaynak = 'hafiza') AS hafiza_kalem
       FROM faturalar WHERE ${where} ORDER BY ${sira} LIMIT ${limitOku(query.limit)}`
    )
    .all(...p)
    .map((f) => kalanEkle({ ...f, okuma_notu: f.okuma_notu ?? beklemeNotu(f) }, kalanlar));
}

function listeImleciOku(ham, kapsam) {
  if (typeof ham !== 'string' || ham.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(ham)) return null;
  try {
    const [imlecKapsami, deger, id] = JSON.parse(Buffer.from(ham, 'base64url').toString('utf8'));
    if (imlecKapsami === kapsam && Number.isSafeInteger(id) && id > 0
      && (deger === null || typeof deger === 'string' || Number.isFinite(deger))) return { deger, id };
  } catch {
    return null;
  }
  return null;
}

function faturaListeSayfasi(subeId, query) {
  const { where, p, alan, yon, sira, kalanlar } = listeSorgusu(subeId, query);
  const istenenLimit = Number(tekDeger(query.limit));
  const limit = Number.isInteger(istenenLimit) && istenenLimit >= 1 && istenenLimit <= 100 ? istenenLimit : 50;
  const kapsam = createHash('sha256').update(JSON.stringify([where, p, sira])).digest('base64url');
  const imlec = query.imlec === undefined ? null : listeImleciOku(query.imlec, kapsam);
  if (query.imlec !== undefined && !imlec) return null;

  const oku = (kosul, parametreler, adet, sirala = sira) => db.prepare(`
    SELECT ${LISTE_ALANLARI}, ${alan} AS sira_degeri
    FROM faturalar WHERE ${where}${kosul} ORDER BY ${sirala} LIMIT ?
  `).all(...p, ...parametreler, adet);

  let kayitlar;
  if (!imlec) {
    kayitlar = oku('', [], limit + 1);
  } else {
    const op = yon === 'ASC' ? '>' : '<';
    // Eşit değer ve sonraki değerler ayrı aralıklar. Tarih indeksinde yoğun bir günde de ID'den başlanır.
    kayitlar = oku(` AND ${alan} IS ? AND id ${op} ?`, [imlec.deger, imlec.id], limit + 1, `id ${yon}`);
    if (kayitlar.length <= limit) {
      if (imlec.deger !== null) {
        kayitlar.push(...oku(` AND ${alan} ${op} ?`, [imlec.deger], limit + 1 - kayitlar.length));
      } else if (yon === 'ASC') {
        kayitlar.push(...oku(` AND ${alan} IS NOT NULL`, [], limit + 1 - kayitlar.length));
      }
      if (imlec.deger !== null && yon === 'DESC' && alan === SIRALAMA.tarih && kayitlar.length <= limit) {
        kayitlar.push(...oku(` AND ${alan} IS NULL`, [], limit + 1 - kayitlar.length));
      }
    }
  }
  const devamVar = kayitlar.length > limit;
  if (devamVar) kayitlar.pop();
  const son = kayitlar.at(-1);
  const sonraki_imlec = devamVar ? Buffer.from(JSON.stringify([kapsam, son.sira_degeri, son.id])).toString('base64url') : null;
  const idler = kayitlar.map((f) => f.id);
  const sayim = idler.length ? db.prepare(`
    SELECT fatura_id, COUNT(*) AS kalem_sayisi, COUNT(CASE WHEN ilac_kaynak = 'hafiza' THEN 1 END) AS hafiza_kalem
    FROM fatura_kalemleri WHERE fatura_id IN (${idler.map(() => '?').join(',')}) GROUP BY fatura_id
  `).all(...idler) : [];
  const sayilar = new Map(sayim.map(({ fatura_id, ...s }) => [fatura_id, s]));
  return {
    kayitlar: kayitlar.map((f) => {
      delete f.sira_degeri;
      return kalanEkle({ ...f, okuma_notu: f.okuma_notu ?? beklemeNotu(f), ...(sayilar.get(f.id) || { kalem_sayisi: 0, hafiza_kalem: 0 }) }, kalanlar);
    }),
    sonraki_imlec
  };
}

router.get('/alis-kokpiti', faturaYetki('goruntule'), (req, res) => {
  const once = req.query.once === undefined ? null : Number(req.query.once);
  if (once !== null && (typeof req.query.once !== 'string' || !Number.isSafeInteger(once) || once <= 0)) {
    return res.status(400).json({ error: 'Geçersiz liste konumu' });
  }
  sayfaOnbellekBasliklari(res);
  res.json(require('../alisKokpiti').kokpitListesi(req.user.sube_id, once));
});

router.get('/', faturaYetki('goruntule'), (req, res) => {
  const suzgecHatasi = listeSuzgecHatasi(req.query);
  if (suzgecHatasi) return res.status(400).json({ error: suzgecHatasi });
  if (req.query.sayfali !== '1') return res.json(faturalariListele(req.user.sube_id, req.query));
  const sayfa = faturaListeSayfasi(req.user.sube_id, req.query);
  if (!sayfa) return res.status(400).json({ error: 'Geçersiz fatura liste imleci' });
  sayfaOnbellekBasliklari(res);
  res.json(sayfa);
});

// Listedeki faturalar neden stoğa girmedi? Satır başına ağır denetim ister; liste beklemesin diye ayrı sorulur.
// Yanıt: { faturaId: { stok_bekleme_nedeni, ... } }; engeli olmayan fatura yanıtta yer almaz.
router.get('/stok-nedenleri', faturaYetki('goruntule'), async (req, res) => {
  const idler = typeof req.query.idler === 'string' && /^[1-9]\d{0,14}(,[1-9]\d{0,14}){0,199}$/.test(req.query.idler)
    ? [...new Set(req.query.idler.split(',').map(Number))] : null;
  if (!idler) return res.status(400).json({ error: 'Geçersiz fatura listesi' });
  const nedenler = await stokBeklemeleri(req.user.sube_id, idler);
  res.set('Cache-Control', 'no-store');
  res.json(Object.fromEntries([...nedenler].filter(([, n]) => n.stok_bekleme_nedeni)));
});

// Faturaları yapay zekâ ile okuma kalıcı izni (şube bazında). Okuma: fatura görebilen herkes (telefon ve web
// yükleme alanı kutuyu buna göre gösterir); açma/kapama yalnız yönetici. Kayıt: ayar değişikliği (kim, ne zaman).
router.get('/yz-izni', faturaYetki('goruntule'), (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ yapay_zeka: asistanEtkinMi(), kalici_izin: kaliciIzinOku(req.user.sube_id) });
});
router.put('/yz-izni', faturaYetki('yonetim'), requireRole('admin'), (req, res) => {
  const b = req.body;
  if (!duzNesneMi(b) || typeof b.acik !== 'boolean' || !['undefined', 'boolean'].includes(typeof b.dogrudan)
    || Object.keys(b).some((k) => !['acik', 'dogrudan'].includes(k))) return res.status(400).json({ error: 'Geçersiz izin ayarı' });
  const subeId = req.user.sube_id;
  if (!Number.isSafeInteger(subeId) || subeId <= 0) return res.status(403).json({ error: 'Etkin şube gerekli' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const izin = kaliciIzinYaz(subeId, b.acik, req.user, b.dogrudan === true);
    db.exec('COMMIT');
    res.set('Cache-Control', 'no-store');
    res.json({ yapay_zeka: asistanEtkinMi(), kalici_izin: izin });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

// Öğrenen okuma: yapay zekâ kontrolü ayarı (her zaman / yalnız emin değilse / kapalı) ve depo başına öğrenme durumu.
// Okuma: fatura görebilen herkes; ayar değişikliği ve sıfırlama yalnız yönetici.
router.get('/ogrenme', faturaYetki('goruntule'), (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ kip: OG.kipOku(req.user.sube_id), kipler: OG.KIPLER, esik: OG.ESIK, gereken: OG.OGRENME_SAYISI, depolar: OG.depoListesi(req.user.sube_id), yedek: OG.yedekBilgisi(req.user.sube_id) });
});
router.put('/ogrenme', faturaYetki('yonetim'), requireRole('admin'), (req, res) => {
  const b = req.body;
  if (!duzNesneMi(b) || Object.keys(b).length !== 1 || !OG.KIPLER.includes(b.kip)) return res.status(400).json({ error: 'Geçersiz yapay zekâ kontrol ayarı' });
  const subeId = req.user.sube_id;
  if (!Number.isSafeInteger(subeId) || subeId <= 0) return res.status(403).json({ error: 'Etkin şube gerekli' });
  OG.kipYaz(subeId, b.kip);
  res.set('Cache-Control', 'no-store');
  res.json({ kip: OG.kipOku(subeId) });
});
router.delete('/ogrenme/:vkn', faturaYetki('yonetim'), requireRole('admin'), (req, res) => {
  if (!/^\d{10,11}$/.test(req.params.vkn)) return res.status(400).json({ error: 'Geçersiz VKN' });
  if (!OG.sifirla(req.user.sube_id, req.params.vkn)) return res.status(404).json({ error: 'Bu depo için öğrenme kaydı yok' });
  res.status(204).end();
});

// Tüm yollar mevcut oturum, rol ve etkin şube sınırlarını kullanır.
router.get('/ogrenme/:vkn', faturaYetki('goruntule'), (req, res) => {
  if (!/^\d{10,11}$/.test(req.params.vkn)) return res.status(400).json({ error: 'Geçersiz VKN' });
  res.set('Cache-Control', 'no-store');
  res.json({ kurallar: OG.gecmis(req.user.sube_id, req.params.vkn) });
});
router.post('/ogrenme-geri-al', faturaYetki('yonetim'), requireRole('admin'), (req, res) => {
  if (!OG.geriAl(req.user.sube_id)) return res.status(404).json({ error: 'Geri alınacak sıfırlama yok' });
  res.status(204).end();
});
router.delete('/ogrenme/:vkn/kural/:kural', faturaYetki('yonetim'), requireRole('admin'), (req, res) => {
  if (!/^\d{10,11}$/.test(req.params.vkn) || !/^[1-9]\d*$/.test(req.params.kural)) return res.status(400).json({ error: 'Geçersiz kural' });
  if (!OG.kuralKapat(req.user.sube_id, req.params.vkn, Number(req.params.kural))) return res.status(404).json({ error: 'Etkin kural bulunamadı' });
  res.status(204).end();
});
router.get('/yz-kullanim', faturaYetki('goruntule'), (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(YK.aylik(req.user.sube_id));
});
router.put('/yz-kullanim/fiyat', faturaYetki('yonetim'), requireRole('admin'), (req, res) => {
  try { YK.fiyatYaz(req.user.sube_id, req.body); }
  catch (err) { if (err.status === 400) return res.status(400).json({ error: err.message }); throw err; }
  res.status(204).end();
});
router.get('/:id/yz-kullanim', faturaYetki('goruntule'), (req, res) => {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  res.set('Cache-Control', 'no-store');
  res.json(YK.belge(f.id, f.sube_id));
});

// Ozet kartlari (suzgece gore) ve suzgec secenekleri. Liste 500 satirla sinirli; toplamlar sinirsiz hesaplanir.
router.get('/ozet', faturaYetki('goruntule'), (req, res) => {
  const suzgecHatasi = listeSuzgecHatasi(req.query);
  if (suzgecHatasi) return res.status(400).json({ error: suzgecHatasi });
  const { where, p, kalanlar } = listeSorgusu(req.user.sube_id, req.query);
  const o = db.prepare(
    `SELECT COUNT(*) AS adet,
            COALESCE(SUM(${BELGE_TURU_SQL} = 'iade'), 0) AS iade_adet,
            COALESCE(SUM(${BELGE_TURU_SQL} = 'fiyat_farki'), 0) AS fiyat_farki_adet,
            COALESCE(SUM(${BELGE_TURU_SQL} = 'irsaliye'), 0) AS irsaliye_adet,
            COALESCE(SUM(${BELGE_TURU_SQL} = 'hizmet'), 0) AS hizmet_adet,
            COALESCE(SUM(${BELGE_TURU_SQL} = 'genel_gider'), 0) AS genel_gider_adet,
            COALESCE(SUM(durum IN ('kontrol', 'bekliyor', 'okundu')), 0) AS onay_bekleyen,
            COALESCE(SUM(durum = 'hata'), 0) AS okunamayan,
            COALESCE(SUM(durum = 'hata' OR (${ELLE_GIRILECEK_SQL})), 0) AS okunamayan_hepsi,
            COALESCE(SUM(durum = 'okunuyor'), 0) AS okunuyor,
            COALESCE(SUM(mal_kabul_id IS NOT NULL), 0) AS stokta
     FROM faturalar WHERE ${where} AND ${MUKERRER_ID_SQL} IS NULL`
  ).get(...p);
  // Farklı para birimleri toplanmaz: her birinin kendi satırı vardır, üstteki tutarlar yalnız TL'dir
  const toplamlar = db.prepare(
    `SELECT ${PARA_SQL} AS para_birimi, COUNT(*) AS adet,
            COALESCE(SUM(${ISARET} * CAST(ROUND(toplam * 100) AS INTEGER)), 0) / 100.0 AS toplam,
            COALESCE(SUM(${ISARET} * CAST(ROUND(kdv * 100) AS INTEGER)), 0) / 100.0 AS kdv,
            COALESCE(SUM(${ISARET} * CAST(ROUND(kdv_haric * 100) AS INTEGER)), 0) / 100.0 AS kdv_haric,
            COALESCE(SUM(${BELGE_TURU_SQL} = 'iade'), 0) AS iade_adet,
            ROUND(COALESCE(SUM(CASE WHEN ${BELGE_TURU_SQL} = 'iade' THEN ABS(toplam) END), 0), 2) AS iade_toplam,
            COALESCE(SUM(${BELGE_TURU_SQL} = 'fiyat_farki'), 0) AS fiyat_farki_adet,
            ROUND(COALESCE(SUM(CASE WHEN ${BELGE_TURU_SQL} = 'fiyat_farki' THEN toplam END), 0), 2) AS fiyat_farki_toplam,
            ROUND(COALESCE(SUM(CASE WHEN ${BELGE_TURU_SQL} = 'hizmet' THEN toplam END), 0), 2) AS hizmet_toplam,
            ROUND(COALESCE(SUM(CASE WHEN ${BELGE_TURU_SQL} = 'genel_gider' THEN toplam END), 0), 2) AS genel_gider_toplam
     FROM faturalar WHERE ${where} AND ${MUKERRER_ID_SQL} IS NULL GROUP BY 1 ORDER BY ${PARA_SQL} <> 'TRY', 1`
  ).all(...p);
  const tl = toplamlar.find((t) => t.para_birimi === 'TRY');
  for (const alan of ['toplam', 'kdv', 'kdv_haric', 'iade_toplam', 'fiyat_farki_toplam', 'hizmet_toplam', 'genel_gider_toplam']) o[alan] = tl?.[alan] ?? 0;
  const sayilar = db.prepare(`SELECT COUNT(*) AS adet,
    COALESCE(SUM(${MUKERRER_ID_SQL} IS NOT NULL), 0) AS mukerrer
    FROM faturalar WHERE ${where}`).get(...p);
  const tedarikciler = db.prepare(
    `SELECT COALESCE(NULLIF(tedarikci_ad, ''), '—') AS ad, COUNT(*) AS adet,
            ROUND(COALESCE(SUM(CASE WHEN ${PARA_SQL} = 'TRY' AND ${MUKERRER_ID_SQL} IS NULL THEN ${ISARET} * toplam END), 0), 2) AS toplam
     FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL GROUP BY 1 ORDER BY adet DESC, ad LIMIT 200`
  ).all(req.user.sube_id);
  // Tedarikçiler sekmesi: kayıtlı tedarikçinin faturaları, süzgeçle aynı kurala göre (ad ya da vergi numarası)
  const kayitli_tedarikciler = tekDeger(req.query.kayitli) !== '1' ? undefined : db.prepare(
    `SELECT t.kid AS id, COUNT(*) AS adet,
            ROUND(COALESCE(SUM(CASE WHEN ${PARA_SQL} = 'TRY' AND ${MUKERRER_ID_SQL} IS NULL THEN ${ISARET} * toplam END), 0), 2) AS toplam
     FROM faturalar JOIN (SELECT id AS kid, firma_adi AS kad, NULLIF(vergi_no, '') AS kvkn FROM tedarikciler) t
       ON tedarikci_ad = t.kad OR tedarikci_vkn = t.kvkn
     WHERE sube_id = ? AND iptal_tarihi IS NULL GROUP BY t.kid`
  ).all(req.user.sube_id);
  // Bu aralikta yuklenen ama fatura tarihi baska doneme dusen faturalar listede gorunmez; ekranda haber verilir
  let aralikDisi = 0;
  const bas = tekDeger(req.query.bas);
  const bit = tekDeger(req.query.bit);
  if (GUN_RE.test(bas) || GUN_RE.test(bit)) {
    const tarihsiz = listeSorgusu(req.user.sube_id, { ...req.query, bas: '', bit: '' });
    const b = GUN_RE.test(bas) ? bas : '0000-01-01';
    const e = GUN_RE.test(bit) ? bit : '9999-12-31';
    aralikDisi = db
      .prepare(`SELECT COUNT(*) AS c FROM faturalar WHERE ${tarihsiz.where} AND ${sqlYerelGun('olusturma')} BETWEEN ? AND ? AND NOT (COALESCE(tarih, ${sqlYerelGun('olusturma')}) BETWEEN ? AND ?)`)
      .get(...tarihsiz.p, b, e, b, e).c;
  }
  const secim = listeSorgusu(req.user.sube_id, { ...req.query, bas: '', bit: '' });
  const kesinlesmis_alis = alisDonemi(req.user.sube_id, {
    bas, bit, faturaSuzgeci: secim.where === 'sube_id = ? AND iptal_tarihi IS NULL' ? undefined : secim
  });
  const kalan = kalanlar ? OSS.kalanOzeti(kalanlar, db.prepare(`SELECT id FROM faturalar WHERE ${where} AND ${MUKERRER_ID_SQL} IS NULL`).all(...p).map((x) => x.id)) : undefined;
  res.json({
    ...o, kalan, imza: listeImzasi(req.user.sube_id), ...sayilar, toplamlar, liste_siniri: 500, tedarikciler, kayitli_tedarikciler, yapay_zeka: asistanEtkinMi(), yz_kalici_izin: kaliciIzinAcikMi(req.user.sube_id),
    aralik_disi: aralikDisi, kesinlesmis_alis
  });
});

// ---- Ödeme takvimi: önümüzdeki 4 hafta, gecikmişler ayrı, haftalık ödemeli depolar hafta hafta; ?ozet=1 yalnız
// "yaklaşan ödemeler" (3 gün içinde + gecikmiş) özetini döndürür. Tutarlar kuruş tamsayısıyla ve para birimine göre ayrı.
router.get('/odeme-takvimi', faturaYetki('goruntule'), (req, res) => {
  const hafta = Number(tekDeger(req.query.hafta) || 4);
  const t = OSS.odemeTakvimi(req.user.sube_id, { hafta: Number.isInteger(hafta) && hafta >= 1 && hafta <= 8 ? hafta : 4 });
  res.set('Cache-Control', 'no-store');
  if (tekDeger(req.query.ozet) === '1') {
    return res.json({ bugun: t.bugun, yaklasan: t.yaklasan, gecikmis: { adet: t.gecikmis.kayitlar.length, toplamlar: t.gecikmis.toplamlar,
      kayitlar: t.gecikmis.kayitlar.slice(0, 20) } });
  }
  res.json(t);
});

// ---- Tedarikci bazinda aylik toplamlar (fatura tarihine gore; okunamayan faturalar sayilmaz) ----
const AYLIK_TEDARIKCI_SINIRI = 100;
router.get('/aylik', faturaYetki('goruntule'), (req, res) => {
  const ham = req.query.yil;
  const buYil = Number(require('../zaman').yerelGun().slice(0, 4));
  const yil = ham === undefined || ham === '' ? buYil : Number(ham);
  if (typeof (ham ?? '') !== 'string' || !Number.isInteger(yil) || yil < 2000 || yil > buYil + 1) return res.status(400).json({ error: 'Yıl geçersiz' });
  const satirlar = db
    .prepare(
      `SELECT COALESCE(NULLIF(trim(tedarikci_ad), ''), 'Tedarikçi yazılmamış') AS ad, NULLIF(trim(tedarikci_vkn), '') AS vkn,
              CAST(substr(COALESCE(tarih, ${sqlYerelGun('olusturma')}), 6, 2) AS INTEGER) AS ay, ${PARA_SQL} AS para_birimi, COUNT(*) AS adet,
              COALESCE(SUM(${ISARET} * CAST(ROUND(toplam * 100) AS INTEGER)), 0) / 100.0 AS toplam
       FROM faturalar
       WHERE sube_id = ? AND iptal_tarihi IS NULL AND durum <> 'hata' AND substr(COALESCE(tarih, ${sqlYerelGun('olusturma')}), 1, 4) = ?
       GROUP BY 1, 2, 3, 4`
    )
    .all(req.user.sube_id, String(yil));
  // Farkli para birimleri toplanmaz: ayni tedarikcinin her para birimi ayri satirdir. Mukerrer belgenin durumu 'hata'dir.
  // Ayni VKN'li tedarikci tek satir; VKN yoksa ada gore (buyuk/kucuk harf farki gozetilmez)
  const gruplar = new Map();
  for (const s of satirlar) {
    const anahtar = s.para_birimi + (s.vkn ? ':v:' + s.vkn : ':a:' + s.ad.toLocaleLowerCase('tr-TR'));
    if (!gruplar.has(anahtar)) gruplar.set(anahtar, { ad: s.ad, vkn: s.vkn, para_birimi: s.para_birimi, aylar: Array(12).fill(0), adet: 0, toplam: 0, adlar: new Map() });
    const g = gruplar.get(anahtar);
    const onceki = g.adlar.get(s.ad) || [0, 0];
    g.adlar.set(s.ad, [onceki[0] + s.adet, onceki[1] + s.toplam]);
    g.aylar[s.ay - 1] = y2(g.aylar[s.ay - 1] + s.toplam);
    g.adet += s.adet;
    g.toplam = y2(g.toplam + s.toplam);
  }
  // Gorunen ad: en cok faturada yazilan ad (esitse tutari buyuk olan)
  for (const g of gruplar.values()) {
    g.ad = [...g.adlar.entries()].sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1] || a[0].localeCompare(b[0], 'tr'))[0][0];
    delete g.adlar;
  }
  const hepsi = [...gruplar.values()].sort((a, b) => (a.para_birimi !== 'TRY') - (b.para_birimi !== 'TRY')
    || a.para_birimi.localeCompare(b.para_birimi) || b.toplam - a.toplam || a.ad.localeCompare(b.ad, 'tr'));
  const toplamlar = [...Map.groupBy(hepsi, (g) => g.para_birimi)].map(([para_birimi, liste]) => {
    const aylar = Array(12).fill(0);
    for (const g of liste) g.aylar.forEach((t, i) => (aylar[i] = y2(aylar[i] + t)));
    return { para_birimi, aylar, toplam: y2(aylar.reduce((a, b) => a + b, 0)) };
  });
  const tl = toplamlar.find((t) => t.para_birimi === 'TRY');
  res.json({
    yil,
    tedarikciler: hepsi.slice(0, AYLIK_TEDARIKCI_SINIRI),
    kalan: Math.max(0, hepsi.length - AYLIK_TEDARIKCI_SINIRI),
    toplamlar,
    // Yalniz TL
    ay_toplam: tl?.aylar ?? Array(12).fill(0),
    genel: tl?.toplam ?? 0
  });
});

// ---- Depo karsilastirmasi: ayni urunu hangi tedarikciden kaca aldiniz? ----
// Kaynak: stoga girmis mal kabuller (MF dahil birim maliyet) + henuz stoga alinmamis faturalar.
function depoKarsilastirma(subeId, aralik) {
  return agirIs.depoKarsilastirmaHesapla(db, subeId, aralik, { tumu: true });
}

function iptalliAgirIs(isAdi, veriHazirla, yanitla) {
  return async (req, res, next) => {
    const iptal = new AbortController();
    const baglantiKapandi = () => {
      if (!res.writableEnded) iptal.abort();
    };
    res.once('close', baglantiKapandi);
    try {
      const sonuc = await agirIs.calistir(isAdi, veriHazirla(req), { signal: iptal.signal });
      if (res.writableEnded || iptal.signal.aborted) return;
      yanitla(req, res, sonuc);
    } catch (err) {
      if (iptal.signal.aborted || err.code === 'ABORT_ERR') return;
      next(err);
    } finally {
      res.off('close', baglantiKapandi);
    }
  };
}

// Paket 11: eşdeğer geçmiş maliyet, depo kıyası ve ayarlanabilir zam eşiği (şube bazında)
const zamEsigiAnahtari = (sube) => 'fatura_zam_esigi_' + sube;
function zamEsigi(sube) {
  return esikOku(ayarOku(zamEsigiAnahtari(sube)));
}
const gecmisSorgusu = (req) => ({ ...req.query, bugun: undefined, esik: esikOku(tekDeger(req.query.esik), zamEsigi(req.user.sube_id)) });
const gecmisYaniti = (res, sonuc) => (sonuc.hata ? res.status(400).json({ error: sonuc.hata }) : res.json(sonuc));
router.get('/alis-gecmisi/esik', faturaYetki('goruntule'), (req, res) => {
  res.json({ esik: zamEsigi(req.user.sube_id), varsayilan: VARSAYILAN_ESIK });
});
router.put('/alis-gecmisi/esik', faturaYetki('duzenle'), (req, res) => {
  const ham = req.body?.esik;
  const n = typeof ham === 'number' || (typeof ham === 'string' && ham.trim()) ? Number(ham) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 1000) return res.status(400).json({ error: 'Eşik 0 ile 1000 arasında bir yüzde olmalı' });
  ayarYaz(zamEsigiAnahtari(req.user.sube_id), String(n));
  res.json({ esik: zamEsigi(req.user.sube_id), varsayilan: VARSAYILAN_ESIK });
});
router.get('/alis-gecmisi/urun/:ilacId', faturaYetki('goruntule'), (req, res) => {
  const id = Number(req.params.ilacId);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'Geçersiz ürün' });
  const urun = db.prepare('SELECT id, ad, barkod FROM ilaclar WHERE id = ?').get(id);
  if (!urun) return res.status(404).json({ error: 'Ürün bulunamadı' });
  const q = gecmisSorgusu(req);
  res.json({ ...fiyatGecmisi(db, req.user.sube_id, id, { vergi: q.vergi, esik: q.esik }), ad: urun.ad, barkod: urun.barkod });
});
router.get('/alis-gecmisi/depo-kiyasi', faturaYetki('goruntule'), (req, res) => {
  gecmisYaniti(res, depoKiyasi(db, req.user.sube_id, gecmisSorgusu(req)));
});
router.get('/alis-gecmisi/donem', faturaYetki('goruntule'), (req, res) => {
  gecmisYaniti(res, donemMaliyetDegisimleri(db, req.user.sube_id, gecmisSorgusu(req)));
});

router.get(
  '/depo-karsilastirma',
  faturaYetki('goruntule'),
  iptalliAgirIs(
    'depoKarsilastirma',
    (req) => ({ subeId: req.user.sube_id, query: req.query }),
    (_req, res, sonuc) => res.json(sonuc)
  )
);
router.get(
  '/depo-karsilastirma/excel',
  faturaYetki('disa_aktar'),
  iptalliAgirIs(
    'depoKarsilastirmaExcel',
    (req) => ({ subeId: req.user.sube_id, query: req.query }),
    (_req, res, govde) => {
      res.set('Content-Disposition', 'attachment; filename="depo-karsilastirma.xlsx"');
      res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(govde);
    }
  )
);

// Donem Excel'i: "Faturalar" ozeti + "Kalemler" (her satir faturasiyla)
// Donem disa aktarimi: listede gorunen suzgec ve siralamayla ayni faturalar (iki sayfa: faturalar ve kalemler)
const KALEM_DAHIL = (k) => (k.tutar !== null ? Math.round(((k.tutar || 0) + (k.kdv_tutari || 0)) * 100) / 100 : null);
const DURUM_ADI = { bekliyor: 'Elle girilecek', okunuyor: 'Okunuyor', okundu: 'Okundu', kontrol: 'Kontrol et', hata: 'Okunamadı', onaylandi: 'Onaylandı' };
const KAYNAK_ADI = { foto: 'Fotoğraf', xml: 'e-Fatura', elle: 'Elle' };
function disaAktarimVerisi(baglanti, { subeId, query }) {
  const { where, p, sira } = listeSorgusu(subeId, query);
  const faturalar = baglanti.prepare(`SELECT *, ${PARA_SQL} AS para_kodu, ${MUKERRER_ID_SQL} AS mukerrer_fatura_id FROM faturalar WHERE ${where} ORDER BY ${sira}`).all(...p);
  const kalemSorgu = baglanti.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira');
  const ozet = [];
  const kalemler = [];
  const gruplar = new Map();
  for (const f of faturalar) {
    const ks = kalemSorgu.all(f.id);
    const durum = f.iptal_tarihi ? 'İptal edildi' : f.mukerrer_fatura_id ? 'Mükerrer' : f.mal_kabul_id ? 'Stoğa alındı' : DURUM_ADI[f.durum] || f.durum;
    const tur = belgeTuruOku(f);
    const iade = tur === 'iade';
    const isaret = iade ? -1 : ['irsaliye', 'hizmet', 'genel_gider'].includes(tur) ? 0 : 1;
    ozet.push([f.tarih, f.fatura_no, f.tedarikci_ad, f.tedarikci_vkn, f.ettn, f.kdv_haric, f.iskonto, f.kdv, f.toplam, f.para_birimi, ks.length, KAYNAK_ADI[f.kaynak] || f.kaynak, durum, f.vade_tarihi, BELGE_KISA[tur] || 'Alış', ODEME_SEKLI_ADI[f.odeme_sekli || 'belirsiz']]);
    // Toplam satiri net alis: iade faturasi duser; irsaliye, hizmet ve genel gider mal alisi sayilmaz
    // Her para biriminin ayrı toplam satırı vardır; mükerrer belge ekrandaki gibi toplama girmez
    if (!f.mukerrer_fatura_id) {
      const t = gruplar.get(f.para_kodu) || { adet: 0, iade: false, kdv_haric: 0n, iskonto: 0n, kdv: 0n, toplam: 0n, kalem: 0 };
      for (const a of ['kdv_haric', 'iskonto', 'kdv', 'toplam']) t[a] += BigInt(isaret) * (tutarKurus(f[a]) ?? 0n);
      t.adet += 1;
      t.kalem += ks.length;
      t.iade ||= f.belge_tipi === 'iade';
      gruplar.set(f.para_kodu, t);
    }
    for (const k of ks) kalemler.push([f.tarih, f.fatura_no, f.tedarikci_ad, k.sira, k.urun_adi, k.barkod, k.miktar, k.mf, k.birim, k.birim_fiyat, k.iskonto_orani, k.kdv_orani, k.kdv_tutari, k.tutar, KALEM_DAHIL(k), f.para_kodu, BELGE_KISA[tur] || 'Alış']);
  }
  const toplamlar = [...gruplar].sort(([a], [b]) => (a !== 'TRY') - (b !== 'TRY') || a.localeCompare(b)).map(([kod, t]) => [
    'TOPLAM', `${t.adet} fatura`, null, null, null, kurusTutar(t.kdv_haric), kurusTutar(t.iskonto), kurusTutar(t.kdv), kurusTutar(t.toplam), kod, t.kalem,
    null, null, null, t.iade ? 'Net (iade düşüldü)' : null, null]);
  return { faturalar, ozet, kalemler, toplamlar };
}
const OZET_BASLIK = ['Tarih', 'Fatura No', 'Tedarikçi', 'VKN', 'ETTN', 'KDV Hariç', 'İskonto', 'KDV', 'Toplam', 'Para Birimi', 'Kalem Sayısı', 'Kaynak', 'Durum', 'Vade Tarihi', 'Belge Tipi', 'Ödeme Şekli'];
const KALEM_BASLIK = ['Tarih', 'Fatura No', 'Tedarikçi', 'Sıra', 'Ürün', 'Barkod', 'Miktar', 'MF', 'Birim', 'Birim Fiyat', 'İskonto %', 'KDV %', 'KDV Tutarı', 'Tutar (KDV Hariç)', 'Tutar (KDV Dahil)', 'Para Birimi', 'Belge Tipi'];
const dosyaAdi = (req, uzanti) => {
  const tarih = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(tekDeger(v)) ? tekDeger(v) : '');
  return `faturalar-${tarih(req.query.bas) || 'tum'}-${tarih(req.query.bit) || new Date().toISOString().slice(0, 10)}.${uzanti}`;
};

function excel(baglanti, veri) {
  const v = disaAktarimVerisi(baglanti, veri);
  return xlsxYaz([
    { ad: 'Faturalar', satirlar: [OZET_BASLIK, ...v.ozet, ...v.toplamlar], genislikler: [12, 20, 34, 14, 38, 14, 12, 12, 14, 8, 8, 10, 14, 12, 18, 12] },
    { ad: 'Kalemler', satirlar: [KALEM_BASLIK, ...v.kalemler], genislikler: [12, 20, 30, 6, 42, 16, 9, 6, 10, 12, 9, 7, 12, 16, 16, 8, 12] }
  ]);
}

router.get('/excel', faturaYetki('disa_aktar'), async (req, res) => {
  const dosya = dosyaAdi(req, 'xlsx');
  const govde = await agirIs.calistir('faturaExcel', { subeId: req.user.sube_id, query: req.query });
  res.set('Content-Disposition', `attachment; filename="${dosya}"`);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(govde);
});

// CSV: tek dosyada kalem kalem (her satirda faturanin tarihi, numarasi ve tedarikcisi)
function csv(baglanti, veri) {
  const v = disaAktarimVerisi(baglanti, veri);
  const kolonlar = KALEM_BASLIK.map((baslik, i) => ({ alan: String(i), baslik }));
  // Excel'de formul gibi calisabilecek hucreler (=, +, -, @ ile baslayan metin) etkisizlestirilir
  const guvenli = (d) => (typeof d === 'string' && /^[\s]*[=+@-]/.test(d) ? "'" + d : d);
  // Türkçe Excel noktalı sayıyı tarih ya da metin sayar (1.5 → 1 Mayıs); ondalık virgül yazılır
  const hucre = (d) => (typeof d === 'number' ? String(d).replace('.', ',') : guvenli(d));
  const satirlar = v.kalemler.map((r) => Object.fromEntries(r.map((d, i) => [String(i), hucre(d)])));
  return Buffer.from('\uFEFF' + toCsv(satirlar, kolonlar));
}

router.get('/csv', faturaYetki('disa_aktar'), async (req, res) => {
  const dosya = dosyaAdi(req, 'csv');
  const govde = await agirIs.calistir('faturaCsv', { subeId: req.user.sube_id, query: req.query });
  res.set('Content-Disposition', `attachment; filename="${dosya}"`);
  res.type('text/csv; charset=utf-8').send(govde);
});

// ---- Elle giris yardimcilari ----
// Bu subede bu urunun en son faturadaki satiri: birim fiyat, iskonto, KDV orani ve birim onerisi icin
function sonAlim(subeId, ilacId, barkod) {
  if (!ilacId && !barkod) return null;
  const son =
    db
      .prepare(
        `SELECT k.miktar, k.tutar, k.birim_fiyat, k.iskonto_orani, k.kdv_orani, k.birim, f.tedarikci_ad, COALESCE(f.tarih, ${sqlYerelGun('f.olusturma')}) AS tarih
         FROM fatura_kalemleri k JOIN faturalar f ON f.id = k.fatura_id
         WHERE f.sube_id = ? AND f.iptal_tarihi IS NULL AND f.durum <> 'hata' AND COALESCE(f.belge_turu, f.belge_tipi, 'alis') = 'alis' AND k.birim_fiyat IS NOT NULL
           AND ((? IS NOT NULL AND k.ilac_id = ?) OR (? IS NOT NULL AND k.barkod = ?))
         ORDER BY COALESCE(f.tarih, ${sqlYerelGun('f.olusturma')}) DESC, f.id DESC, k.sira LIMIT 1`
      )
      .get(subeId, ilacId, ilacId, barkod, barkod);
  if (!son) return null;
  const { miktar, tutar, ...oneri } = son;
  // İskontosu fiyatın içinde olan satır önerilirken oran yazılmaz; yeni satırda ikinci kez düşülürdü
  return iskontoFiyatta({ ...oneri, miktar, tutar }) ? { ...oneri, iskonto_orani: null } : oneri;
}
const urunOzeti = (subeId, u) => ({ id: u.id, ad: u.ad, barkod: u.barkod, alis_fiyati: u.alis_fiyati || null, son_alim: sonAlim(subeId, u.id, u.barkod) });

// Barkod ya da katalog numarasiyla urun: satir girerken ad, KDV ve son alis fiyati dolsun
router.get('/yardim/urun', faturaYetki('goruntule'), (req, res) => {
  const barkod = tekDeger(req.query.barkod).slice(0, 40);
  const id = Number(tekDeger(req.query.ilac_id));
  const u = barkod
    ? db.prepare('SELECT id, ad, barkod, alis_fiyati FROM ilaclar WHERE barkod = ?').get(barkod)
    : Number.isSafeInteger(id) && id > 0
      ? db.prepare('SELECT id, ad, barkod, alis_fiyati FROM ilaclar WHERE id = ?').get(id)
      : null;
  if (u) return res.json({ urun: urunOzeti(req.user.sube_id, u) });
  // Katalogda yok: daha once bir faturada gelmisse oradaki bilgiler onerilir
  res.json({ urun: null, son_alim: barkod ? sonAlim(req.user.sube_id, null, barkod) : null });
});

// Satıra seçilen ürün: adı satırdaki ada benzemiyorsa ekran bağlamadan önce sorar. Barkodu aynı ürün sorulmaz.
router.get('/yardim/urun-uyum', faturaYetki('goruntule'), (req, res) => {
  const id = Number(tekDeger(req.query.ilac_id));
  const u = Number.isSafeInteger(id) && id > 0 ? db.prepare('SELECT id, ad FROM ilaclar WHERE id = ?').get(id) : null;
  if (!u) return res.status(404).json({ error: 'Ürün katalogda bulunamadı' });
  const barkodla = barkodlaBul(tekDeger(req.query.barkod).slice(0, 40));
  res.json({ katalog_ad: u.ad, benziyor: barkodla?.ilac.id === u.id || adBenziyor(tekDeger(req.query.ad).slice(0, 300), u.ad) });
});

// Ada gore katalog aramasi (en fazla 10 urun)
router.get('/yardim/urun-ara', faturaYetki('goruntule'), (req, res) => {
  const q = tekDeger(req.query.q).slice(0, 60).toLocaleLowerCase('tr-TR');
  if (q.length < 2) return res.json([]);
  const kosul = urunMetniKosulu('arama_metni', q);
  const urunler = db
    .prepare(`SELECT id, ad, barkod, alis_fiyati FROM ilaclar WHERE ${kosul.sql} ORDER BY (${kosul.degerler.map(() => 'instr(arama_metni, ?) = 1').join(' OR ')}) DESC, ad LIMIT 10`)
    .all(...kosul.degerler, ...kosul.degerler);
  res.json(urunler.map((u) => ({ id: u.id, ad: u.ad, barkod: u.barkod })));
});

// Katalogda olmayan satır için barkod (resmî ilaç listesi) ve satış fiyatı (yüklenen fiyat listesi). Bulunamayan boş döner.
router.get('/yardim/yeni-urun', faturaYetki('goruntule'), (req, res) => {
  const ad = tekDeger(req.query.ad).slice(0, 300);
  const barkod = sadeBarkod(tekDeger(req.query.barkod).slice(0, 40));
  const fiyat = db.prepare('SELECT psf, tarih FROM liste_fiyatlari WHERE barkod = ?');
  const ekle = (t) => {
    const f = fiyat.get(sadeBarkod(t.barkod));
    return { barkod: t.barkod, ad: t.ad, firma: t.firma, satis_fiyati: f?.psf ?? null, fiyat_tarihi: f?.tarih ?? null };
  };
  const barkodla = barkod ? Rehber.bul(barkod) : null;
  const { kesin, adaylar } = barkod ? { kesin: barkodla || null, adaylar: barkodla ? [barkodla] : [] } : resmiListedeBul(ad, Rehber.adayHavuzu);
  const yalnizFiyat = barkod && !barkodla ? fiyat.get(barkod) : null;
  res.json({
    liste_yuklu: Rehber.durum().toplam > 0, fiyat_yuklu: require('../listeFiyati').listeYuklu(),
    kesin: kesin ? ekle(kesin) : null, adaylar: adaylar.map(ekle), satis_fiyati: yalnizFiyat?.psf ?? null, fiyat_tarihi: yalnizFiyat?.tarih ?? null
  });
});

// Tedarikci secimi: Tedarikciler listesi ve daha once faturalarda gecen tedarikciler (VKN ile)
router.get('/yardim/tedarikciler', faturaYetki('goruntule'), (req, res) => {
  const liste = new Map();
  const ekle = (ad, vkn) => {
    const temiz = String(ad || '').trim();
    if (!temiz) return;
    const anahtar = temiz.toLocaleLowerCase('tr-TR');
    const v = String(vkn || '').trim() || null;
    if (!liste.has(anahtar)) liste.set(anahtar, { ad: temiz, vkn: v });
    else if (!liste.get(anahtar).vkn && v) liste.get(anahtar).vkn = v;
  };
  for (const t of db.prepare('SELECT firma_adi, vergi_no FROM tedarikciler ORDER BY firma_adi LIMIT 500').all()) ekle(t.firma_adi, t.vergi_no);
  for (const f of db
    .prepare(
      `SELECT tedarikci_ad, tedarikci_vkn FROM faturalar WHERE sube_id = ? AND trim(COALESCE(tedarikci_ad, '')) <> ''
       GROUP BY lower(trim(tedarikci_ad)) ORDER BY MAX(id) DESC LIMIT 500`
    )
    .all(req.user.sube_id))
    ekle(f.tedarikci_ad, f.tedarikci_vkn);
  res.json([...liste.values()].sort((a, b) => a.ad.localeCompare(b.ad, 'tr')));
});

// Kaynak alış seçimi: belgede yazan numara, yalnız aynı şube ve aynı tedarikçinin geçerli alışlarında aranır; numara yoksa son alışlar döner
router.get('/yardim/kaynak-fatura', faturaYetki('goruntule'), (req, res) => {
  const { katla } = require('../odemeSekli');
  const duz = (s) => katla(s).replace(/\s+/g, ' ').trim();
  const no = tekDeger(req.query.no).replace(/\s+/g, '').slice(0, 60).toUpperCase();
  const vkn = tekDeger(req.query.vkn).replace(/\D/g, '');
  const ad = duz(tekDeger(req.query.ad).slice(0, 200));
  const satirlar = db.prepare(`SELECT id, fatura_no, tarih, toplam, tedarikci_ad, tedarikci_vkn FROM faturalar
    WHERE sube_id = ? AND id <> ? AND ${BELGE_TURU_SQL} = 'alis' AND iptal_tarihi IS NULL AND durum NOT IN ('hata', 'okunuyor')
      AND trim(COALESCE(fatura_no, '')) <> '' AND (? = '' OR upper(replace(fatura_no, ' ', '')) = ?)
    ORDER BY tarih DESC, id DESC`);
  const ayni = (f) => {
    const kaynakVkn = String(f.tedarikci_vkn || '').replace(/\D/g, '');
    return vkn && kaynakVkn ? vkn === kaynakVkn : Boolean(ad) && ad === duz(f.tedarikci_ad);
  };
  const adaylar = [];
  let baska = false;
  if (no || vkn || ad) {
    for (const f of satirlar.iterate(req.user.sube_id, Number(tekDeger(req.query.haric)) || 0, no, no)) {
      if (!ayni(f)) baska = true;
      else if (adaylar.push({ id: f.id, fatura_no: f.fatura_no, tarih: f.tarih, toplam: f.toplam }) >= 50) break;
    }
  }
  res.json({ adaylar, baska_tedarikci: Boolean(no) && !adaylar.length && baska });
});

// ---- Paket 19: ürün eşleştirme hafızası ve tedarikçi şablonları (yalnızca kullanıcının şubesi) ----
const pozitifTamSayi = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
function eslesmeIslemi(res, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const sonuc = fn();
    if (sonuc.hata) {
      db.exec('ROLLBACK');
      return res.status(sonuc.durum || 400).json({ error: sonuc.hata });
    }
    db.exec('COMMIT');
    return res.json({ ok: true, ...sonuc });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
router.get('/eslesme-hafizasi', faturaYetki('goruntule'), (req, res) => {
  const limit = Math.min(500, pozitifTamSayi(tekDeger(req.query.limit)) || 100);
  const offset = Math.min(1e6, Math.max(0, Math.floor(Number(tekDeger(req.query.offset)) || 0)));
  res.json(hafizaListele(req.user.sube_id, {
    q: tekDeger(req.query.q).slice(0, 60), tedarikci: tekDeger(req.query.tedarikci).slice(0, 210), limit, offset
  }));
});
router.get('/eslesme-hafizasi/gecmis', faturaYetki('goruntule'), (req, res) => {
  res.json(hafizaGecmisi(req.user.sube_id, { hafizaId: pozitifTamSayi(tekDeger(req.query.hafiza_id)) }));
});
// Yanlış öğrenilen eşleşmeyi başka ürüne düzeltir
router.put('/eslesme-hafizasi/:hid', faturaYetki('duzenle'), (req, res) => {
  const id = pozitifTamSayi(req.params.hid);
  const ilacId = req.body && req.body.ilac_id;
  if (!id) return res.status(404).json({ error: 'Eşleşme kaydı bulunamadı' });
  if (!Number.isSafeInteger(ilacId) || ilacId <= 0) return res.status(400).json({ error: 'Ürün seçin' });
  const ger = gerekceOku(req.body);
  if (ger.hata) return res.status(400).json({ error: ger.hata });
  return eslesmeIslemi(res, () => hafizaDuzelt(req.user.sube_id, id, ilacId, { kullaniciId: req.user.id, gerekce: ger.gerekce }));
});
// Unut: kayıt bu şubenin hafızasından kalkar, geçmişe yazılır ve geri alınabilir
router.delete('/eslesme-hafizasi/:hid', faturaYetki('duzenle'), (req, res) => {
  const id = pozitifTamSayi(req.params.hid);
  if (!id) return res.status(404).json({ error: 'Eşleşme kaydı bulunamadı' });
  const ger = gerekceOku(req.body || {});
  if (ger.hata) return res.status(400).json({ error: ger.hata });
  return eslesmeIslemi(res, () => hafizaSil(req.user.sube_id, id, { kullaniciId: req.user.id, gerekce: ger.gerekce }));
});
router.post('/eslesme-hafizasi/gecmis/:gid/geri-al', faturaYetki('duzenle'), (req, res) => {
  const id = pozitifTamSayi(req.params.gid);
  if (!id) return res.status(404).json({ error: 'Geçmiş kaydı bulunamadı' });
  const ger = gerekceOku(req.body || {});
  if (ger.hata) return res.status(400).json({ error: ger.hata });
  return eslesmeIslemi(res, () => gecmisiGeriAl(req.user.sube_id, id, { kullaniciId: req.user.id, gerekce: ger.gerekce }));
});
router.get('/sablonlar', faturaYetki('goruntule'), (req, res) => res.json(sablonListele(req.user.sube_id)));
router.delete('/sablonlar/:sid', faturaYetki('duzenle'), (req, res) => {
  const id = pozitifTamSayi(req.params.sid);
  if (!id) return res.status(404).json({ error: 'Şablon bulunamadı' });
  return eslesmeIslemi(res, () => sablonKaldir(req.user.sube_id, id));
});

// ---- Dijital arşiv araması ve ürün belge bağlantıları (Paket 24) ----
router.get('/arsiv', faturaYetki('goruntule'), (req, res) => {
  const sonuc = arsivAra({ subeId: req.user.sube_id, user: req.user, query: req.query });
  if (sonuc.hata) return res.status(sonuc.status || 400).json({ error: sonuc.hata });
  sayfaOnbellekBasliklari(res);
  res.json(sonuc);
});

router.get('/arsiv/urun/:ilacId', faturaYetki('goruntule'), (req, res) => {
  const ilacId = pozitifTamSayi(req.params.ilacId);
  if (!ilacId) return res.status(400).json({ error: 'Geçersiz ürün kimliği' });
  const sonuc = urunBelgeleri({ subeId: req.user.sube_id, user: req.user, ilacId, query: req.query });
  if (sonuc.hata) return res.status(sonuc.status || 400).json({ error: sonuc.hata });
  sayfaOnbellekBasliklari(res);
  res.json(sonuc);
});

router.put('/:id/arsiv', faturaYetki('duzenle'), (req, res) => {
  const faturaId = pozitifTamSayi(req.params.id);
  if (!faturaId) return res.status(404).json({ error: 'Fatura bulunamadı' });
  const sonuc = arsivBilgisiGuncelle({ subeId: req.user.sube_id, faturaId, user: req.user, govde: req.body });
  if (sonuc.hata) return res.status(sonuc.status || 400).json({ error: sonuc.hata, ...(sonuc.kod ? { kod: sonuc.kod } : {}) });
  sayfaOnbellekBasliklari(res);
  res.json(sonuc);
});

// Mal kabul onizlemesi: Mal Kabul ekranindaki e-Fatura onizlemesiyle ayni bicim
router.get('/:id/mal-kabul-onizleme', faturaYetki('stok_aktar'), (req, res) => {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  if (f.iptal_tarihi) return res.status(409).json({ error: 'İptal edilmiş fatura stoğa alınamaz.', kod: 'fatura_iptal' });
  const stokIzni = stogaAlinabilirMi(f);
  if (!stokIzni.izinli) return res.status(409).json({ error: stokIzni.hata, kod: stokIzni.kod });
  const kalemler = kalemlerGetir(f.id);
  if (!kalemler.length) return res.status(400).json({ error: 'Faturada ürün satırı yok' });
  const uyarilar = [];
  if (f.mal_kabul_id) uyarilar.push(`Bu fatura zaten mal kabul #${f.mal_kabul_id} ile stoğa alındı.`);
  if (f.durum !== 'onaylandi') uyarilar.push('Stoğa almadan önce faturayı onaylayın.');
  const teslimler = faturaOnizlemeTeslimleri(f.id);
  const maliyetler = faturaSatirMaliyetleri(f, kalemler);
  const mfBelirsiz = new Set(mfBelirsizSatirlar(mfKaydi(f), kalemler));
  const satirlar = kalemler.map((k, i) => {
    const maliyet = maliyetler[i];
    const adet = Math.max(0, Math.round(Number(k.miktar) || 0));
    if (adet !== Number(k.miktar) && !koliTuru(k.birim)) uyarilar.push(`${k.sira}. satır (${k.urun_adi}): miktar tam sayıya yuvarlandı.`);
    return { fatura_kalem_id: k.id, ...teslimler.get(k.id), ad: k.urun_adi, barkod: k.barkod, adet, mf: Math.round(k.mf || 0), ...(mfBelirsiz.has(i) ? { mf_belirsiz: true } : {}), birim: k.birim, birim_fiyat_kdv_haric: maliyet.net_birim_haric, birim_fiyat_kdv_dahil: maliyet.net_birim_dahil, tutar: maliyet.tutar, kdv_tutari: maliyet.kdv_tutari, parti_no: k.parti_no, skt: k.skt };
  });
  const v = onizlemeHazirla({ fatura: { no: f.fatura_no, ettn: f.ettn, tarih: f.tarih, vade: f.vade_tarihi, para: f.para_birimi, tedarikci: { ad: f.tedarikci_ad, vkn: f.tedarikci_vkn }, kdv_haric: f.kdv_haric, kdv: f.kdv, odenecek: f.toplam }, satirlar, uyarilar }, req.user.sube_id, f.id);
  res.json({ ...v, siparis_id: f.siparis_id, stoga_aktarilabilir: f.durum === 'onaylandi' && !f.mal_kabul_id });
});

// Stoga alinmis faturanin tedarikci cari hesabindaki durumu: vade, kalan borc (odemeler en eski vadeden kapatilir)
function cariDurumu(f) {
  const tumu = db.prepare(`SELECT h.id, h.tedarikci_id, h.tutar, h.vade_tarihi,
      EXISTS (SELECT 1 FROM tedarikci_hareketleri r WHERE r.sube_id = h.sube_id AND r.ters_hareket_id = h.id) AS terslendi
    FROM tedarikci_hareketleri h JOIN mal_kabulleri mk ON mk.id = h.mal_kabul_id
    WHERE mk.sube_id = ? AND h.sube_id = mk.sube_id AND h.tip = 'fatura' AND mk.geri_alma_tarihi IS NULL
      AND (mk.fatura_id = ? OR mk.id = ?) ORDER BY h.id`).all(f.sube_id, f.id, f.mal_kabul_id);
  if (!tumu.length) return null;
  // Girişe sonradan bağlanan faturada eski borç terslenmiştir; yalnız geçerli borç sayılır
  const hareketler = tumu.some((h) => !h.terslendi) ? tumu.filter((h) => !h.terslendi) : tumu;
  const acik = new Map();
  for (const tedarikciId of new Set(hareketler.map((h) => h.tedarikci_id))) {
    for (const h of acikFaturalar(tedarikciId, f.sube_id)) acik.set(h.id, h.kalan);
  }
  const kalan = y2(hareketler.reduce((t, h) => t + (acik.get(h.id) || 0), 0));
  const tutar = y2(hareketler.reduce((t, h) => t + h.tutar, 0));
  const vade = (kalan > 0 ? hareketler.filter((h) => acik.get(h.id) > 0) : hareketler)
    .map((h) => h.vade_tarihi).filter(Boolean).sort()[0] || null;
  const durum = kalan <= 0.005 ? 'odendi' : vade && vade < yerelGun() ? 'gecikti' : 'acik';
  return { tedarikci_id: hareketler[0].tedarikci_id, tutar, kalan, vade_tarihi: vade, durum };
}

// Ödeme şeklini elle değiştirir (onaydan ya da cariye işlendikten sonra da). Cariye işlenmiş faturada peşine geçince
// ödeme hareketi yazılır, peşinden çıkınca geri alınır; borcun vadesi yeni vadeye çekilir.
router.put('/:id/odeme-sekli', faturaYetki('duzenle'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const secim = OSS.secimOku(req.body);
  if (secim.hata) return res.status(400).json({ error: secim.hata });
  const rev = revizyonOku(req, req.body);
  if (rev.hata) return res.status(400).json({ error: rev.hata });
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  if (f.iptal_tarihi) return res.status(409).json({ error: 'İptal edilmiş faturanın ödeme şekli değiştirilemez.', kod: 'fatura_iptal' });
  const borclar = OSS.faturaBorclari(f);
  if (borclar.length && !faturaYetkiliMi(req.user, 'cari_isle')) return res.status(403).json({ error: 'Bu fatura işlemi için yetkiniz yok', kod: 'yetkisiz_islem', islem: 'cari_isle' });
  if (borclar.some((h) => kilitliyseReddet(res, h.belge_tarihi || f.tarih))) return;
  let yanit;
  db.exec('BEGIN IMMEDIATE');
  try {
    const taze = faturaGetir(f.id, f.sube_id);
    const beklenenRev = rev.revizyon ?? taze.revizyon;
    if (beklenenRev !== taze.revizyon) {
      db.exec('ROLLBACK');
      return revizyonCakismasiYaniti(res, taze.revizyon);
    }
    const onceki = anlikGoruntu(taze);
    const art = revizyonArtir(taze.id, taze.sube_id, beklenenRev);
    if (!art.ok) {
      db.exec('ROLLBACK');
      return revizyonCakismasiYaniti(res, art.guncelRevizyon);
    }
    OSS.kullaniciSeciminiYaz(taze, secim);
    if (secim.odeme_sekli !== taze.odeme_sekli) OG.kullaniciOdemeSecimi(taze.sube_id, taze.tedarikci_vkn, secim.odeme_sekli);
    const cari = OSS.cariyiEsitle(taze, req.user.id);
    if (cari.hata) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: cari.hata, kod: cari.kod });
    }
    const guncel = faturaGetir(taze.id, taze.sube_id);
    olayKaydet({ faturaId: taze.id, subeId: taze.sube_id, revizyon: art.revizyon, islemTuru: 'odeme_sekli', kullanici: req.user,
      faturaNo: guncel.fatura_no, onceki, sonraki: anlikGoruntu(guncel) });
    db.exec('COMMIT');
    yanit = { ok: true, revizyon: art.revizyon, ...OSS.sekliOku(guncel), cari };
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
  etagYaz(res, yanit.revizyon);
  res.json(yanit);
});

router.get('/:id/gecmis', faturaYetki('goruntule'), (req, res) => {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  sayfaOnbellekBasliklari(res);
  res.json({ fatura_id: f.id, revizyon: f.revizyon, kayitlar: gecmisListele(f.id, f.sube_id) });
});

const uyusmazlikYolu = '/ekstre-uyusmazliklari';
const uyusmazlikDurumlari = new Set(['incelenecek', 'depoya_bildirilecek', 'yanit_bekleniyor', 'duzeltme_bekleniyor', 'cozuldu']);
const uyusmazlikIdGecerli = (id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
// Alan kaynakları (Paket 18): güncel görünüm, değişmez kaynak geçmişi (düzeltmeler dahil) ve okuma işlem kaydı
router.get('/:id/kaynaklar', faturaYetki('goruntule'), (req, res) => {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  res.json({ guncel: guncelKaynaklar(f), gecmis: kaynakGecmisi(f), okuma_kayitlari: okumaKayitlari(f) });
});

router.get(uyusmazlikYolu, faturaYetki('goruntule'), (req, res) => {
  sayfaOnbellekBasliklari(res);
  if (req.query.onceki !== undefined && !uyusmazlikIdGecerli(req.query.onceki)) {
    return res.status(400).json({ error: 'Geçersiz kayıt sırası' });
  }
  res.json(ekstreIzlemeDeposu(req.user.sube_id).listele(req.query.onceki ?? 'g'));
});

// Stoğa girmiş ama borcu hiçbir tedarikçiye yazılmamış faturalar
router.get('/borcu-yazilmayanlar', faturaYetki('goruntule'), (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(borcuYazilmayanFaturalar(req.user.sube_id));
});

// Aynı listedeki, arşivde faturası olmayan mal kabulün borcunu yazar; stok değişmez. Kim yazdı işlem kayıtlarında durur.
router.post('/borcu-yazilmayanlar/:kabulId', faturaYetki('cari_isle'), (req, res) => {
  if (req.body !== undefined && !duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const kabulId = /^\d{1,15}$/.test(req.params.kabulId) ? Number(req.params.kabulId) : 0;
  const tarih = db.prepare('SELECT fatura_tarihi AS t FROM mal_kabulleri WHERE id = ? AND sube_id = ?').get(kabulId, req.user.sube_id)?.t;
  if (kilitliyseReddet(res, GUN_RE.test(String(tarih || '')) ? tarih : yerelGun())) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    const { kod, veri } = arsivsizBorcuYaz({ kabulId, secim: req.body?.tedarikci_secimi, subeId: req.user.sube_id, kullaniciId: req.user.id });
    if (kod === 201) db.exec('COMMIT');
    res.status(kod).json(veri);
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
});

router.get('/:id', faturaYetki('goruntule'), (req, res) => {
  if (req.query.kalemler === 'gerektiginde') {
    const ozet = db.prepare(`
      SELECT f.id, f.fatura_no, f.tedarikci_ad, f.tarih, f.sayfa_sayisi, f.guncelleme, f.revizyon,
        (SELECT COUNT(*) FROM fatura_kalemleri k WHERE k.fatura_id = f.id) AS kalem_sayisi
      FROM faturalar f WHERE f.id = ? AND f.sube_id = ?
    `).get(req.params.id, req.user.sube_id);
    if (!ozet) return res.status(404).json({ error: 'Fatura bulunamadı' });
    if (ozet.kalem_sayisi > 100) {
      etagYaz(res, ozet.revizyon);
      sayfaOnbellekBasliklari(res);
      return res.json({ ...ozet, kalemler_bekliyor: true });
    }
  }
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  etagYaz(res, f.revizyon);
  sayfaOnbellekBasliklari(res);
  const hamKalemler = kalemlerGetir(f.id);
  const bag = bagliMaliHareket(f);
  res.json({
    ...f,
    okuma_notu: beklemeNotu(f),
    bagli_mal_kabul_id: bag.malKabulId,
    donem_kilidi: kilitNedeni(f.tarih),
    ...stokBeklemesi(f, hamKalemler),
    alis_fiyati_bekleyen: bag.malKabulId ? bekleyenFiyatlar(f.id, f.sube_id) : undefined,
    ...(bag.malKabulId ? { borc_yazilmadi: yazilmayanBorc(f.id, f.sube_id) || undefined } : {}),
    // Stok/cari geçmişi olan (geri alınmış olsa da) belge silinmez, iptal edilir
    bagli_gecmis: Boolean(bag.cariHareketId || bag.geriAlinanMalKabulId),
    belge_turu: belgeTuruOku(f),
    kaynak_fatura_no: f.kaynak_fatura_id ? db.prepare('SELECT fatura_no FROM faturalar WHERE id = ? AND sube_id = ?').get(f.kaynak_fatura_id, f.sube_id)?.fatura_no || null : null,
    iade_ozeti: iadeOzeti(f, hamKalemler),
    degisiklik_gecmisi: undefined,
    belge_ozetleri: ozetleriOku(f),
    ozgun_belgeler: FB.ozgunListesi(f.id, f.sube_id),
    alan_kaynaklari: guncelKaynaklar(f),
    yz_kullanimi: YK.belge(f.id, f.sube_id),
    cari: cariDurumu(f),
    uyarilar: f.uyarilar ? JSON.parse(f.uyarilar) : [],
    kdv_dilimleri: kdvDilimleriCoz(f.kdv_dilimleri) || [],
    tutarsiz_alanlar: tutarsizAlanlar({ baslik: f, kalemler: hamKalemler }),
    onay_kontrol: f.onay_kontrol ? JSON.parse(f.onay_kontrol) : null,
    qr: Boolean(f.qr_veri),
    qr_veri: undefined,
    favori: Boolean(f.favori),
    etiketler: etiketleriCoz(f.etiketler),
    ocr_var: Boolean(f.ocr_metin),
    ocr_metin: undefined,
    kalemler: fiyatBilgisiEkle(hamKalemler, f)
  });
});

// Karşılaştırma ve seçili uyuşmazlığın doğrulanması aynı salt okunur önizlemeyi kullanır.
async function ekstreOnizle(req, res, next) {
  sayfaOnbellekBasliklari(res);
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const { tedarikci, icerik, dosya_base64: dosya64, dosya_adi: dosyaAdi } = req.body;
  if (typeof tedarikci !== 'string' || !tedarikci.trim() || tedarikci.length > 200) return res.status(400).json({ error: 'Tedarikçiyi seçin' });
  if ((dosya64 !== undefined || dosyaAdi !== undefined)
    && (typeof dosyaAdi !== 'string' || !dosyaAdi.trim() || dosyaAdi.length > 200)) {
    return res.status(400).json({ error: 'Dosya adı geçersiz' });
  }
  let r;
  if (dosya64 !== undefined) {
    // Excel (.xlsx / .xls) ya da HTML olarak kaydedilmis ekstre: tarayici dosyayi base64 gonderir
    if (typeof dosya64 !== 'string' || !dosya64.trim() || !/^[A-Za-z0-9+/=\s]+$/.test(dosya64)) return res.status(400).json({ error: 'Ekstre dosyası geçersiz' });
    if (dosya64.length > 7000000) return res.status(413).json({ error: 'Ekstre dosyası çok büyük (en fazla 5 MB)' });
    const dosya = Buffer.from(dosya64, 'base64');
    if (FB.turBul(dosya) === 'pdf') {
      // PDF ekstre (Paket 16): metin katmanı işçide okunur; yalnız başlığa hizalanan ve bakiyesi tutan tablo önizlenir
      const pdf = FB.ekstrePdfTablosu(await FB.pdfOku(dosya));
      if (pdf.hata) return res.status(pdf.status).json({ error: pdf.hata, kod: 'pdf_ekstre' });
      r = depoEkstreTablolardan(pdf.tablolar);
      if (!r.hata) {
        const bakiye = FB.bakiyeDogrula(r.satirlar, pdf.bilgi.bakiye_sutunu);
        if (bakiye.durum === 'tutarsiz') {
          return res.status(422).json({
            error: `PDF ekstrede bakiye sütunu satırlarla tutmuyor (${bakiye.satir.tarih} · ${bakiye.satir.belge_no || 'belge no yok'}). ` +
              'Tablo doğrulanamadı; depodan Excel ya da CSV isteyin.',
            kod: 'pdf_ekstre'
          });
        }
        r.atlanan += pdf.bilgi.dogrulanamayan;
        r.pdf = {
          sayfa_sayisi: pdf.bilgi.sayfa_sayisi, tekrar_baslik: pdf.bilgi.tekrar_baslik, dogrulanamayan: pdf.bilgi.dogrulanamayan,
          bakiye_dogrulama: bakiye.durum, bakiye_kontrol: bakiye.kontrol ?? 0
        };
      }
    } else {
      const okunan = dosyadanTablolar(dosya, dosyaAdi.trim());
      if (!okunan.tablolar.length) return res.status(400).json({ error: (okunan.uyarilar[0] || 'Dosyada tablo bulunamadı').slice(0, 300) });
      let tarih1904 = false;
      if (dosya[0] === 0x50 && dosya[1] === 0x4b) {
        const kitap = dosyaOku(dosya, zipDosyalari(dosya), 'xl/workbook.xml') ?? '';
        tarih1904 = /<workbookPr\b[^>]*\sdate1904\s*=\s*(["'])(?:1|true)\1/.test(kitap);
      }
      r = depoEkstreTablolardan(okunan.tablolar, tarih1904);
    }
  } else {
    if (typeof icerik !== 'string' || !icerik.trim()) return res.status(400).json({ error: 'Ekstre dosyası boş' });
    if (icerik.length > 5000000) return res.status(413).json({ error: 'Ekstre dosyası çok büyük (en fazla 5 MB)' });
    r = depoEkstreAyristir(icerik, dosyaAdi?.trim());
  }
  if (r.hata) return res.status(400).json({ error: r.hata });
  const tarihler = r.satirlar.map((x) => x.tarih).sort();
  const gun = (t, n) => new Date(Date.parse(t + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const donem = { bas: tarihler[0], bit: tarihler.at(-1) };
  const bas = gun(donem.bas, -3);
  const bit = gun(donem.bit, 3);
  const ad = tedarikci.trim();
  const sube = req.user.sube_id;
  const belgeGunu = `COALESCE(date(tarih), ${sqlYerelGun('olusturma')})`;
  // Aynı deponun faturaları farklı yazılmış unvanlarla gelebilir. Bu addaki faturalar tek vergi numarası taşıyorsa numara esas alınır.
  const ayniAd = db.prepare(`SELECT DISTINCT tedarikci_vkn FROM faturalar
    WHERE sube_id = ? AND iptal_tarihi IS NULL AND COALESCE(NULLIF(tedarikci_ad, ''), '—') = ?`).all(sube, ad);
  const vknler = new Set(ayniAd.map((f) => FT.vknOku(f.tedarikci_vkn)).filter(Boolean));
  const vkn = ad !== '—' && vknler.size === 1 ? [...vknler][0] : null;
  const faturalar = db.prepare(
    `SELECT id, fatura_no, tarih, ${belgeGunu} AS kayit_gunu, toplam, belge_tipi, belge_turu, durum, ettn,
       para_birimi, fiyat_farki_yonu, fiyat_farki_toplam FROM faturalar
     WHERE sube_id = ? AND iptal_tarihi IS NULL AND ters_islem_hareket_id IS NULL
       AND (COALESCE(NULLIF(tedarikci_ad, ''), '—') = ? OR (? IS NOT NULL AND trim(tedarikci_vkn) = ?)) AND durum NOT IN ('hata', 'okunuyor')
       AND COALESCE(NULLIF(upper(trim(para_birimi)), ''), 'TRY') = 'TRY'
       AND ${belgeGunu} BETWEEN ? AND ? ORDER BY ${belgeGunu}, id`
  ).all(sube, ad, vkn, vkn, bas, bit);
  const kartlar = vkn ? db.prepare('SELECT id FROM tedarikciler WHERE trim(vergi_no) = ?').all(vkn) : [];
  const tedarikciler = kartlar.length ? kartlar : db.prepare('SELECT id FROM tedarikciler WHERE firma_adi = ? LIMIT 2').all(ad);
  const hareketler = kartlar.length || tedarikciler.length === 1 ? tedarikciler.flatMap((t) => cariHareketleri(sube, t.id)) : [];
  const tersKayitlar = new Set(hareketler.flatMap((h) => [h.ters_odeme_id, h.ters_hareket_id]));
  const bagliCari = db.prepare('SELECT 1 FROM faturalar WHERE sube_id = ? AND tedarikci_hareket_id = ?');
  const cariKayitlar = hareketler.filter((h) => ['odeme', 'iade'].includes(h.hareket_turu) && h.para_birimi === 'TRY' && h.tutar > 0
    && h.hareket_gunu >= bas && h.hareket_gunu <= bit && !h.ters_odeme_id && !h.ters_hareket_id && !tersKayitlar.has(h.id)
    && (h.hareket_turu !== 'iade' || (!h.fatura_id && !bagliCari.get(sube, h.id))))
    .map((h) => ({
      id: h.id, tarih: h.hareket_gunu, fatura_no: h.belge_no, toplam: h.tutar,
      para_birimi: h.para_birimi, hareket_turu: h.hareket_turu
    }));
  const sonuc = karsilastir(r.satirlar, faturalar, cariKayitlar, donem);
  const kategoriler = ['farkli', 'hareket_farki', 'sadece_ekstrede', 'sadece_bizde', 'eksik_odeme', 'eksik_iade', 'mukerrer', 'mukerrer_bizde', 'belirsiz'];
  const uyusmazliklar = kategoriler.flatMap((kategori) => sonuc[kategori].map((kanit) => ({
    kategori, kanit, anahtar: createHash('sha256').update(JSON.stringify([ad, kategori, kanit])).digest('hex')
  })));
  res.locals.ekstre = {
    tedarikci: ad, donem, para_birimi: 'TRY', atlanan: r.atlanan, satir: r.satirlar.length, ...sonuc, uyusmazliklar,
    ...(r.pdf ? { pdf: r.pdf } : {})
  };
  next();
}

router.post('/ekstre-karsilastir', faturaYetki('goruntule'), ekstreOnizle, (_req, res) => res.json(res.locals.ekstre));

function uyusmazlikAlanlari(govde, sube, varsayilan = {}) {
  const { durum = varsayilan.durum ?? 'incelenecek', sorumlu_id: sorumlu = varsayilan.sorumlu_id ?? null,
    not: notMetni = varsayilan.not ?? '', belge_fatura_id: belge = varsayilan.belge_fatura_id ?? null,
    belge_referansi: referans = varsayilan.belge_referansi ?? '' } = govde;
  const kimlikGecerli = (id) => id === null || (Number.isSafeInteger(id) && id > 0);
  if (!uyusmazlikDurumlari.has(durum) || !kimlikGecerli(sorumlu) || !kimlikGecerli(belge)
    || typeof notMetni !== 'string' || notMetni.length > 4000 || typeof referans !== 'string' || referans.length > 300) {
    return { durumKodu: 400, hata: 'Uyuşmazlık bilgileri geçersiz' };
  }
  if (sorumlu !== null && !db.prepare("SELECT 1 FROM kullanicilar WHERE id = ? AND sube_id = ? AND aktif = 1 AND rol IN ('admin', 'eczaci')").get(sorumlu, sube)) {
    return { durumKodu: 404, hata: 'Sorumlu kullanıcı bulunamadı' };
  }
  if (belge !== null && !faturaGetir(belge, sube)) return { durumKodu: 404, hata: 'Fatura bulunamadı' };
  return { degerler: { durum, sorumlu_id: sorumlu, not: notMetni.trim(), belge_fatura_id: belge, belge_referansi: referans.trim() } };
}

router.post(uyusmazlikYolu, faturaYetki('duzenle'), ekstreOnizle, (req, res) => {
  const onizleme = res.locals.ekstre;
  const secilen = onizleme.uyusmazliklar.find((x) => x.anahtar === req.body.anahtar);
  if (!secilen) return res.status(409).json({ error: 'Uyuşmazlık bulunamadı. Önizlemeyi yenileyin.' });
  const sube = req.user.sube_id;
  const alanlar = uyusmazlikAlanlari(req.body, sube, { sorumlu_id: req.user.id });
  if (alanlar.hata) return res.status(alanlar.durumKodu).json({ error: alanlar.hata });
  const zaman = new Date().toISOString();
  const kayit = {
    id: secilen.anahtar, sube_id: sube, tedarikci: onizleme.tedarikci, ...secilen, ...alanlar.degerler,
    olusturan_id: req.user.id, guncelleyen_id: req.user.id, olusturma: zaman, guncelleme: zaman, revizyon: 1
  };
  const depo = ekstreIzlemeDeposu(sube);
  if (depo.kaydet(kayit)) return res.status(201).json(kayit);
  res.json(depo.getir(kayit.id));
});

router.put(uyusmazlikYolu + '/:id', faturaYetki('duzenle'), (req, res) => {
  sayfaOnbellekBasliklari(res);
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sube = req.user.sube_id;
  const id = req.params.id;
  const depo = ekstreIzlemeDeposu(sube);
  const kayit = uyusmazlikIdGecerli(id) ? depo.getir(id) : null;
  if (!kayit) return res.status(404).json({ error: 'Uyuşmazlık bulunamadı' });
  const rev = revizyonOku(req, req.body);
  if (rev.hata || rev.revizyon === null) return res.status(400).json({ error: rev.hata || 'Revizyon bilgisi gerekli' });
  const alanlar = uyusmazlikAlanlari(req.body, sube, kayit);
  if (alanlar.hata) return res.status(alanlar.durumKodu).json({ error: alanlar.hata });
  const yeni = {
    ...kayit, ...alanlar.degerler, guncelleyen_id: req.user.id, guncelleme: new Date().toISOString(), revizyon: rev.revizyon + 1
  };
  if (!depo.guncelle(yeni, rev.revizyon)) return res.status(409).json({
    error: 'Uyuşmazlık değiştirildi. Güncel kaydı yükleyip tekrar deneyin.',
    kod: 'revizyon_cakismasi', guncel_revizyon: depo.getir(id)?.revizyon ?? null
  });
  res.json(yeni);
});

// Fiyat farki (+ veya -), iade, hizmet ve genel gider faturalarini tedarikci cari hesabina isler (mal stogu degismez).
// Tedarikci verilmezse faturadaki vergi numarasiyla bulunur; bulunamazsa secilmesi istenir.
// Tedarikçisi bilinmeden stoğa girmiş (eski) alış faturası: stok yerinde kalır, borç seçilen tedarikçiye bir kez yazılır.
function stokBorcunuIsle(req, res, f, rev, ger) {
  const b = req.body || {};
  if (b.tedarikci_id != null && !(Number.isInteger(b.tedarikci_id) && b.tedarikci_id > 0)) return res.status(400).json({ error: 'Tedarikçi geçersiz' });
  if (kilitliyseReddet(res, GUN_RE.test(String(f.tarih || '')) ? f.tarih : yerelGun())) return;
  const reddet = (durum, veri) => {
    db.exec('ROLLBACK');
    return res.status(durum).json(veri);
  };
  db.exec('BEGIN IMMEDIATE');
  try {
    const taze = faturaGetir(f.id, f.sube_id);
    const art = revizyonArtir(taze.id, taze.sube_id, rev.revizyon ?? taze.revizyon);
    if (!art.ok) {
      db.exec('ROLLBACK');
      return revizyonCakismasiYaniti(res, art.guncelRevizyon);
    }
    const secim = b.tedarikci_secimi ?? (b.tedarikci_id ? { id: b.tedarikci_id } : null);
    const secilen = secim ? FT.secimUygula(secim, taze) : FT.tekEslesen(taze);
    if (!secilen) return reddet(409, FT.secimIste(taze));
    if (secilen.hata) return reddet(secilen.durum, secilen.hata);
    const ted = db.prepare('SELECT id, firma_adi FROM tedarikciler WHERE id = ?').get(secilen.id);
    const elleBorc = OSS.elleBorcDenetle({ fatura: taze, belgeNo: taze.fatura_no, tedarikciId: ted.id, subeId: taze.sube_id, istek: b });
    if (elleBorc) return reddet(elleBorc.kod, elleBorc.veri);
    const soru = OSS.pesinKaynakDenetle({ fatura: taze, tutar: yazilmayanBorc(taze.id, taze.sube_id), subeId: taze.sube_id, istek: b });
    if (soru) return reddet(soru.kod, soru.veri);
    const yazilan = yazilmayanBorcuYaz({ fatura: taze, tedarikciId: ted.id, subeId: taze.sube_id, kullaniciId: req.user.id, pesinKaynak: b.pesin_kaynak });
    if (!yazilan.hareketler.length) return reddet(409, { error: 'Bu fatura tedarikçi hesabına zaten işlendi', kod: 'zaten_islendi' });
    olayKaydet({
      faturaId: taze.id, subeId: taze.sube_id, revizyon: art.revizyon, islemTuru: 'cari_isle', kullanici: req.user,
      faturaNo: taze.fatura_no, gerekce: ger.gerekce, onceki: anlikGoruntu(taze), sonraki: anlikGoruntu(faturaGetir(taze.id, taze.sube_id))
    });
    db.exec('COMMIT');
    etagYaz(res, art.revizyon);
    return res.status(201).json({
      hareket_id: yazilan.hareketler[0], tedarikci: ted, tutar: yazilan.tutar, hareket_turu: 'yeni_borc',
      gercek_odeme: false, belge_turu: 'alis', revizyon: art.revizyon,
      ...(yazilan.hareketler.some((id) => OSS.pesinKasadanMi(taze.sube_id, id)) ? { pesin_kasadan: true } : {})
    });
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}

router.post('/:id/tedarikci-hesabina-isle', faturaYetki('cari_isle'), (req, res) => {
  if (req.body !== undefined && !duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const rev = revizyonOku(req, req.body);
  if (rev.hata) return res.status(400).json({ error: rev.hata });
  const ger = gerekceOku(req.body);
  if (ger.hata) return res.status(400).json({ error: ger.hata });
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  if (f.iptal_tarihi) return res.status(409).json({ error: 'İptal edilmiş fatura tedarikçi hesabına işlenemez.', kod: 'fatura_iptal' });
  if (belgeTuruOku(f) === 'alis' && yazilmayanBorc(f.id, f.sube_id) > 0) return stokBorcunuIsle(req, res, f, rev, ger);
  const cariIzni = cariyeIslenebilirMi(f);
  if (!cariIzni.izinli) return res.status(409).json({ error: cariIzni.hata, kod: cariIzni.kod });
  const belgeTuru = cariIzni.belge_turu;
  if (f.tedarikci_hareket_id && db.prepare(`SELECT 1 FROM tedarikci_hareketleri h WHERE h.id = ? AND ${TERSLENMEMIS}`).get(f.tedarikci_hareket_id)) {
    return res.status(409).json({ error: 'Bu fatura tedarikçi hesabına zaten işlendi', kod: 'zaten_islendi', hareket_id: f.tedarikci_hareket_id });
  }
  if (f.durum === 'hata' || f.durum === 'okunuyor') return res.status(409).json({ error: 'Fatura henüz okunmadı' });
  if (f.durum === 'kontrol') return res.status(409).json({ error: 'Önce faturayı kontrol edip onaylayın.', kod: 'fatura_onaysiz' });
  const hamToplam = belgeTuru === 'fiyat_farki' && f.fiyat_farki_toplam != null ? Number(f.fiyat_farki_toplam) : Number(f.toplam);
  const tutar = Math.round(hamToplam * 100) / 100;
  const mutlakTutar = Math.abs(tutar);
  if (!Number.isFinite(tutar) || mutlakTutar <= 0 || mutlakTutar > 1e9 || (belgeTuru !== 'fiyat_farki' && tutar < 0 && belgeTuru !== 'iade')) {
    return res.status(400).json({ error: 'Faturanın toplamı yok ya da geçersiz; önce toplamı düzeltin' });
  }
  const istenen = (req.body || {}).tedarikci_id;
  if (istenen !== undefined && istenen !== null && !(Number.isInteger(istenen) && istenen > 0)) return res.status(400).json({ error: 'Tedarikçi geçersiz' });
  // Aynı vergi numarası iki kartta varsa borç kendiliğinden birine yazılmaz
  const ted = db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(istenen || FT.tekEslesen(f)?.id || null);
  if (!ted) return res.status(istenen ? 404 : 409).json({ error: istenen ? 'Tedarikçi bulunamadı' : 'Tedarikçiyi seçin (vergi numarasıyla eşleşen kayıt yok)', kod: istenen ? undefined : 'tedarikci_secin' });
  const belgeTarihi = GUN_RE.test(String(f.tarih || '')) ? f.tarih : yerelGun();
  if (kilitliyseReddet(res, belgeTarihi)) return;
  const vade = GUN_RE.test(String(f.vade_tarihi || '')) ? f.vade_tarihi : tedarikciVadesi(belgeTarihi, ted, 0);
  const ffYonu = belgeTuru === 'fiyat_farki' ? (f.fiyat_farki_yonu || (tutar < 0 ? 'borc_azaltan' : 'borc_artiran')) : null;
  const hareketTipi = belgeTuru === 'iade' ? 'odeme' : 'fatura';
  const odemeSekli = belgeTuru === 'iade' ? 'iade' : null;
  const cariTutar = belgeTuru === 'iade'
    ? mutlakTutar
    : belgeTuru === 'fiyat_farki'
      ? (ffYonu === 'borc_azaltan' ? -mutlakTutar : mutlakTutar)
      : mutlakTutar;
  const hareketTuru = belgeTuru === 'iade' ? 'iade' : belgeTuru === 'fiyat_farki' ? 'duzeltme' : 'yeni_borc';
  const aciklama = belgeTuru === 'iade'
    ? `İade faturası (Alış Faturaları #${f.id})`
    : belgeTuru === 'fiyat_farki'
      ? `${ffYonu === 'borc_azaltan' ? 'Borç azaltan fiyat farkı' : 'Fiyat farkı faturası'} (Alış Faturaları #${f.id})`
      : `${BELGE_ADI[belgeTuru] || 'Fatura'} (Alış Faturaları #${f.id})`;
  const cariKdvHaric = belgeTuru === 'fiyat_farki' ? (f.fiyat_farki_matrah ?? f.kdv_haric ?? null) : (f.kdv_haric ?? null);
  const cariKdv = belgeTuru === 'fiyat_farki' ? (f.fiyat_farki_kdv ?? f.kdv ?? null) : (f.kdv ?? null);
  const pesinOlabilir = hareketTipi === 'fatura' && cariTutar > 0 && ['alis', 'hizmet', 'genel_gider'].includes(belgeTuru);
  let hareketId;
  let yeniRevizyon;
  let pesin = null;
  db.exec('BEGIN IMMEDIATE');
  try {
    const taze = faturaGetir(f.id, f.sube_id);
    if (!taze) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Fatura bulunamadı' });
    }
    if (taze.iptal_tarihi) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'İptal edilmiş fatura tedarikçi hesabına işlenemez.', kod: 'fatura_iptal' });
    }
    if (taze.durum === 'kontrol') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Önce faturayı kontrol edip onaylayın.', kod: 'fatura_onaysiz' });
    }
    const beklenenRev = rev.revizyon ?? taze.revizyon;
    if (beklenenRev !== taze.revizyon) {
      db.exec('ROLLBACK');
      return revizyonCakismasiYaniti(res, taze.revizyon);
    }
    if (belgeTuru === 'iade') {
      const iadeKontrol = iadeKalemleriniDogrula(taze.sube_id, taze.id, 'iade', taze.kaynak_fatura_id, kalemlerGetir(taze.id));
      if (iadeKontrol.hata) {
        db.exec('ROLLBACK');
        return res.status(iadeKontrol.durum || 409).json({
          error: iadeKontrol.hata,
          ...(iadeKontrol.kod ? { kod: iadeKontrol.kod } : {}),
          ...(iadeKontrol.detay ? { detay: iadeKontrol.detay } : {})
        });
      }
    }
    const tekrarlar = kesinTekrarlar(taze);
    if (tekrarlar.length) {
      db.exec('ROLLBACK');
      return tekrarYaniti(res, tekrarlar);
    }
    const anahtar = belgeAnahtari(taze.sube_id, taze);
    const stokta = db.prepare(`SELECT id FROM mal_kabulleri WHERE sube_id = ?
      AND (fatura_id = ? OR belge_anahtari = ?) AND geri_alma_tarihi IS NULL LIMIT 1`).get(taze.sube_id, taze.id, anahtar);
    if (taze.mal_kabul_id || stokta) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Bu fatura daha önce stoğa işlendi.', kod: 'zaten_islendi' });
    }
    const onceki = db.prepare(`SELECT h.id FROM faturalar f JOIN tedarikci_hareketleri h
      ON h.sube_id = f.sube_id AND (h.id = f.tedarikci_hareket_id OR h.belge_anahtari = ?)
      WHERE f.id = ? AND f.sube_id = ? AND h.ters_hareket_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri r WHERE r.ters_hareket_id = h.id) LIMIT 1`).get(anahtar, taze.id, taze.sube_id);
    if (onceki) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Bu fatura tedarikçi hesabına zaten işlendi', kod: 'zaten_islendi', hareket_id: onceki.id });
    }
    const iadeHareketi = belgeTuru === 'iade' ? ayniIadeHareketi(taze.sube_id, ted.id, taze.fatura_no) : null;
    if (iadeHareketi) {
      db.exec('ROLLBACK');
      return res.status(409).json({
        error: `${iadeHareketi.belge_no} numaralı iade bu deponun hesabından zaten düşülmüş (${String(iadeHareketi.belge_tarihi || '').split('-').reverse().join('.')}, "Depoya İade" ya da başka bir iade kaydı). İkinci kez düşülmedi; bu faturayı ayrıca cariye işlemeniz gerekmez.`,
        kod: 'iade_zaten_dusuldu', hareket_id: iadeHareketi.id
      });
    }
    const soru = pesinOlabilir ? OSS.elleBorcDenetle({ fatura: taze, belgeNo: taze.fatura_no, tedarikciId: ted.id, subeId: taze.sube_id, istek: req.body })
      || OSS.pesinKaynakDenetle({ fatura: taze, tutar: cariTutar, subeId: taze.sube_id, istek: req.body }) : null;
    if (soru) {
      db.exec('ROLLBACK');
      return res.status(soru.kod).json(soru.veri);
    }
    const oncekiGoruntu = anlikGoruntu(taze);
    const art = revizyonArtir(taze.id, taze.sube_id, beklenenRev);
    if (!art.ok) {
      db.exec('ROLLBACK');
      return revizyonCakismasiYaniti(res, art.guncelRevizyon);
    }
    const id = Number(db.prepare(
      `INSERT INTO tedarikci_hareketleri (
         tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, vade_tarihi, odeme_sekli, aciklama,
         kullanici_id, belge_anahtari, fatura_id, kaynak_fatura_id, iade_nedeni, kdv_haric, kdv
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      ted.id, req.user.sube_id, hareketTipi, cariTutar,
      taze.fatura_no ? String(taze.fatura_no).slice(0, 60) : null,
      belgeTarihi, belgeTuru === 'iade' ? null : vade, odemeSekli, aciklama,
      req.user.id, anahtar, taze.id, taze.kaynak_fatura_id ?? null, taze.iade_nedeni ?? null,
      cariKdvHaric, cariKdv
    ).lastInsertRowid);
    db.prepare("UPDATE faturalar SET tedarikci_hareket_id = ?, ters_islem_hareket_id = NULL, durum = 'onaylandi', guncelleme = datetime('now') WHERE id = ? AND sube_id = ?").run(id, taze.id, taze.sube_id);
    // Peşin fatura: borçla birlikte aynı tutarda ödeme (bakiye etkisi sıfır); vadeli/haftalık borç açık kalır
    if (pesinOlabilir) {
      pesin = OSS.pesinOdemeYaz({ hareketId: id, faturaId: taze.id, subeId: taze.sube_id, kullaniciId: req.user.id, kaynak: req.body?.pesin_kaynak });
    }
    const sonrakiGoruntu = anlikGoruntu(faturaGetir(taze.id, taze.sube_id));
    olayKaydet({
      faturaId: taze.id, subeId: taze.sube_id, revizyon: art.revizyon, islemTuru: 'cari_isle',
      kullanici: req.user, faturaNo: sonrakiGoruntu.fatura_no, gerekce: ger.gerekce,
      onceki: oncekiGoruntu, sonraki: sonrakiGoruntu
    });
    db.exec('COMMIT');
    hareketId = id;
    yeniRevizyon = art.revizyon;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  etagYaz(res, yeniRevizyon);
  res.status(201).json({
    hareket_id: hareketId,
    tedarikci: { id: ted.id, firma_adi: ted.firma_adi },
    tutar: cariTutar,
    hareket_turu: hareketTuru,
    gercek_odeme: false,
    belge_turu: belgeTuru,
    ...(ffYonu ? { fiyat_farki_yonu: ffYonu } : {}),
    vade_tarihi: belgeTuru === 'iade' ? null : vade,
    odeme_sekli: f.odeme_sekli || 'belirsiz',
    ...(pesin?.odeme_id ? { pesin_odeme_id: pesin.odeme_id } : {}),
    ...(pesin?.kasadan ? { pesin_kasadan: true } : {}),
    revizyon: yeniRevizyon
  });
});

router.get('/:id/sayfa/:n', faturaYetki('belge_indir'), (req, res) => {
  const n = Number(req.params.n);
  if (!Number.isInteger(n) || n < 1) return res.status(404).json({ error: 'Sayfa bulunamadı' });
  const f = faturaGetir(req.params.id, req.user.sube_id);
  const s = f && sayfalar(f.id)[n - 1];
  if (!s) return res.status(404).json({ error: 'Sayfa bulunamadı' });
  // Hassas fatura sayfa görselleri oturumlar arasında tarayıcı önbelleğinden sızmamalıdır.
  sayfaOnbellekBasliklari(res);
  res.type(s.tur).sendFile(s.yol);
});

// ---- Özgün belge (Paket 16): ayrı indirme yetkisi, şube sınırı ve bütünlük denetimi ----
const kimlikGecerli = (v) => typeof v === 'string' && /^[1-9]\d{0,15}$/.test(v) && Number.isSafeInteger(Number(v));
function ozgunBul(req, res) {
  if (!kimlikGecerli(req.params.id) || !kimlikGecerli(req.params.belge)) {
    res.status(404).json({ error: 'Özgün belge bulunamadı' });
    return null;
  }
  const kayit = FB.ozgunGetir(Number(req.params.id), Number(req.params.belge), req.user.sube_id);
  if (!kayit) res.status(404).json({ error: 'Özgün belge bulunamadı' });
  return kayit || null;
}

router.get('/:id/ozgun/:belge', faturaYetki('belge_indir'), (req, res) => {
  if (!FB.ozgunYetkiliMi(req.user, 'indir')) return res.status(403).json({ error: 'Özgün belge indirme yetkiniz yok', kod: 'yetkisiz_islem' });
  const kayit = ozgunBul(req, res);
  if (!kayit) return;
  let veri;
  try {
    veri = FB.dosyaOku(kayit);
  } catch (err) {
    if (err instanceof FB.BelgeHatasi) return res.status(err.status).json({ error: err.message, kod: err.kod });
    throw err;
  }
  sayfaOnbellekBasliklari(res);
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Eczam-Ozet': kayit.sha256
  });
  res.attachment(kayit.ad).type(FB.TURLER[kayit.uzanti].mime).send(veri);
});

router.get('/:id/ozgun/:belge/metin', faturaYetki('goruntule'), (req, res) => {
  const kayit = ozgunBul(req, res);
  if (!kayit) return;
  sayfaOnbellekBasliklari(res);
  res.json({
    id: kayit.id, okuma_yolu: kayit.okuma_yolu, metin_durumu: kayit.metin_durumu, sayfa_sayisi: kayit.sayfa_sayisi,
    ...(kayit.metin_katmani ? JSON.parse(kayit.metin_katmani) : { sayfalar: [] })
  });
});

// Var olan faturaya özgün belge ekleme (ham gövde; ad sorgu parametresinde, yalnız görünen ad olarak kullanılır)
router.post('/:id/ozgun', faturaYetki('yukle'), express.raw({ type: () => true, limit: '20mb' }), async (req, res) => {
  if (!kimlikGecerli(req.params.id)) return res.status(404).json({ error: 'Fatura bulunamadı' });
  const f = faturaGetir(Number(req.params.id), req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  const veri = Buffer.isBuffer(req.body) ? req.body : null;
  if (!veri || !veri.length) return res.status(400).json({ error: 'Dosya gönderilmedi' });
  const uzanti = FB.turBul(veri);
  if (!uzanti) return res.status(415).json({ error: 'Özgün belge PDF, JPEG, PNG, WebP, e-Fatura XML ya da ZIP olmalı', kod: 'ozgun_tur' });
  if (veri.length > FB.TURLER[uzanti].sinir) {
    return res.status(413).json({ error: `Özgün belge ${FB.TURLER[uzanti].sinir / 1024 / 1024} MB sınırını aşıyor; belge kaydedilmedi`, kod: 'ozgun_boyut' });
  }
  const ad = typeof req.query.ad === 'string' ? req.query.ad : undefined;
  const belge = { veri, uzanti, ad };
  if (uzanti === 'pdf') {
    belge.pdf = await FB.pdfOku(veri);
    const hata = FB.pdfHatasi(belge.pdf);
    if (hata) return res.status(hata.status).json(hata);
  }
  const yazilanlar = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!faturaGetir(f.id, f.sube_id)) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Fatura bulunamadı' });
    }
    const baska = FB.ayniOzgun(f.sube_id, FB.ozet(veri));
    if (baska && baska.fatura_id !== f.id) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: `Bu özgün belge #${baska.fatura_id} numaralı faturaya bağlı.`, kod: 'kesin_mukerrer', fatura_id: baska.fatura_id });
    }
    const kayit = FB.ozgunKaydet({ faturaId: f.id, subeId: f.sube_id, kullaniciId: req.user.id, belge, yazilanlar });
    db.exec('COMMIT');
    const { yeni_kayit: yeni, ...govde } = kayit;
    res.status(yeni ? 201 : 200).json(govde);
  } catch (err) {
    db.exec('ROLLBACK');
    FB.yazilanlariGeriAl(yazilanlar);
    throw err;
  }
});

router.get('/:id/excel', faturaYetki('disa_aktar'), (req, res) => {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  const ks = kalemlerGetir(f.id);
  const bilgi = [
    ['Alan', 'Değer'],
    ['Belge Tipi', BELGE_ADI[belgeTuruOku(f)] || 'Alış faturası'],
    ['Tedarikçi', f.tedarikci_ad], ['VKN', f.tedarikci_vkn], ['Fatura No', f.fatura_no], ['Tarih', f.tarih], ['Vade Tarihi', f.vade_tarihi], ['ETTN', f.ettn],
    ['KDV Hariç', f.kdv_haric], ['İskonto', f.iskonto], ['KDV', f.kdv], ['Toplam', f.toplam], ['Para Birimi', f.para_birimi]
  ];
  const tablo = [['Sıra', 'Ürün', 'Barkod', 'Miktar', 'MF', 'Birim', 'Birim Fiyat', 'İskonto %', 'KDV %', 'KDV Tutarı', 'Tutar (KDV Hariç)', 'Tutar (KDV Dahil)']];
  for (const k of ks) tablo.push([k.sira, k.urun_adi, k.barkod, k.miktar, k.mf, k.birim, k.birim_fiyat, k.iskonto_orani, k.kdv_orani, k.kdv_tutari, k.tutar, k.tutar !== null ? Math.round(((k.tutar || 0) + (k.kdv_tutari || 0)) * 100) / 100 : null]);
  const ad = `fatura-${f.fatura_no || f.id}.xlsx`.replace(/[^\w.-]/g, '');
  res.set('Content-Disposition', `attachment; filename="${ad}"`);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(
    xlsxYaz([
      { ad: 'Kalemler', satirlar: tablo, genislikler: [6, 44, 16, 9, 6, 10, 12, 9, 7, 12, 16, 16] },
      { ad: 'Fatura', satirlar: bilgi, genislikler: [16, 44] }
    ])
  );
});

function bagliHareketYaniti(bag, eylem) {
  if (bag.malKabulId) {
    return servisYaniti(409, {
      error: `Bu fatura mal kabul #${bag.malKabulId} ile stoğa alındı; ${eylem}. Önce "Stok girişini geri al" düğmesiyle stok girişini geri alın.`,
      kod: 'bagli_mali_hareket', mal_kabul_id: bag.malKabulId
    });
  }
  if (bag.aktifCari) {
    return servisYaniti(409, {
      error: `Bu fatura tedarikçi cari hareketi #${bag.cariHareketId} ile bağlı; ${eylem}. Önce "Ters işlem" ile cari kaydı kapatın.`,
      kod: 'bagli_mali_hareket', tedarikci_hareket_id: bag.cariHareketId
    });
  }
  if (bag.cariHareketId || bag.geriAlinanMalKabulId) {
    // Silme: stok/cari geçmişi olan belge iz kalsın diye silinmez, iptal edilir
    return servisYaniti(409, {
      error: `Bu faturanın stok veya cari geçmişi var; ${eylem}. Gerekirse faturayı iptal edin.`,
      kod: 'bagli_mali_hareket', tedarikci_hareket_id: bag.cariHareketId, mal_kabul_id: bag.geriAlinanMalKabulId
    });
  }
  return null;
}
function bagliHareketHatasi(res, bag, eylem) {
  const yanit = bagliHareketYaniti(bag, eylem);
  return yanit && yanitla(res, yanit);
}

// Kullanici duzeltmeleri: baslik + kalemlerin tamami
function faturaGuncelle(req, res, onizle) {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  if (f.iptal_tarihi) return res.status(409).json({ error: 'İptal edilmiş fatura düzenlenemez.', kod: 'fatura_iptal' });
  // Stoga veya cariye alinmis faturanin satirlari ve tutarlari degisirse bagli mali kayitla uyusmaz
  const bag = bagliMaliHareket(f);
  if (bag.aktifBagli) return bagliHareketHatasi(res, bag, 'artık düzenlenemez');
  if (f.durum === 'okunuyor') return res.status(409).json({ error: 'Fatura şu anda okunuyor; bitmesini bekleyin.' });
  const hamGovde = onizle && typeof req.body === 'function' ? req.body(f) : req.body;
  if (hamGovde !== undefined && (typeof hamGovde !== 'object' || hamGovde === null || Array.isArray(hamGovde))) {
    return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  }
  const b = hamGovde || {};
  const rev = revizyonOku(req, b);
  if (rev.hata) return res.status(400).json({ error: rev.hata });
  const ger = gerekceOku(b);
  if (ger.hata) return res.status(400).json({ error: ger.hata });
  // Kilitli doneme ait fatura duzeltilemez; fatura kilitli bir tarihe de tasinamaz
  if (kilitliyseReddet(res, f.tarih, typeof b.tarih === 'string' ? b.tarih : null)) return;
  const girdiHatasi = duzeltmeHatasi(b);
  if (girdiHatasi) return res.status(400).json({ error: girdiHatasi });
  if (b.kontrol_onay !== undefined && !(Array.isArray(b.kontrol_onay) && b.kontrol_onay.length <= 20 && b.kontrol_onay.every((x) => typeof x === 'string' && x.length <= 20)))
    return res.status(400).json({ error: 'Kontrol listesi işaretleri geçersiz' });
  const tur = belgeTuruCoz(b, f);
  if (tur.hata) return res.status(400).json({ error: tur.hata });
  const odemeSecimi = b.odeme_sekli === undefined ? null : OSS.secimOku(b);
  if (odemeSecimi?.hata) return res.status(400).json({ error: odemeSecimi.hata });
  const hedefIadeNedeniGirdi = b.iade_nedeni !== undefined ? b.iade_nedeni : (tur.belge_turu === 'iade' ? f.iade_nedeni : null);
  const nedenSonuc = iadeNedeniCoz(hedefIadeNedeniGirdi);
  if (nedenSonuc.hata) return res.status(400).json({ error: nedenSonuc.hata });
  if (nedenSonuc.neden && tur.belge_turu !== 'iade') {
    return res.status(400).json({ error: 'İade nedeni yalnızca iade faturalarında kullanılabilir' });
  }
  const hedefKaynakFaturaGirdi = b.kaynak_fatura_id !== undefined
    ? b.kaynak_fatura_id
    : (['iade', 'fiyat_farki'].includes(tur.belge_turu) ? f.kaynak_fatura_id : null);
  const kaynakSonuc = kaynakFaturaDogrula(f.sube_id, f.id, hedefKaynakFaturaGirdi, tur.belge_turu);
  if (kaynakSonuc.hata) return res.status(kaynakSonuc.durum || 400).json({ error: kaynakSonuc.hata, ...(kaynakSonuc.kod ? { kod: kaynakSonuc.kod } : {}) });
  const ff = fiyatFarkiCoz(b, f, tur.belge_turu);
  if (ff.hata) return res.status(400).json({ error: ff.hata });
  const eski = kalemlerGetir(f.id).map((k) => ({ ...k }));
  const eskiKalemler = new Map(eski.map((k) => [k.id, k]));
  const kalemler = b.kalemler?.map((k) => {
    const onceki = eskiKalemler.get(k.id);
    if (!onceki) return k;
    const barkod = String(k.barkod ?? '').replace(/\D/g, '');
    const ayniUrun = barkod === (onceki.barkod || '') && (barkod || String(k.urun_adi ?? '').trim() === onceki.urun_adi);
    return ayniUrun
      ? {
          ...k,
          parti_no: k.parti_no === undefined ? onceki.parti_no : k.parti_no,
          skt: k.skt === undefined ? onceki.skt : k.skt,
          psf: k.psf === undefined ? onceki.psf : k.psf,
          kaynak_kalem_id: k.kaynak_kalem_id === undefined ? onceki.kaynak_kalem_id : k.kaynak_kalem_id,
          iade_nedeni: k.iade_nedeni === undefined ? onceki.iade_nedeni : k.iade_nedeni,
          urun_kodu: k.urun_kodu === undefined ? onceki.urun_kodu : k.urun_kodu
        }
      : k;
  }) ?? eski;
  // Kurala göre bulunmuş vadeye dokunulmadıysa eski değer taşınmaz; aşağıda yeni fatura tarihine göre yeniden bulunur
  const vadeHesapli = Boolean(f.vade_hesaplanan) && (b.vade_tarihi === undefined || (b.vade_tarihi || null) === f.vade_tarihi);
  const vadeGunuYazildi = (b.vade_gunu ?? '') !== '' && Number(b.vade_gunu) !== f.vade_gunu;
  const eskiVade = vadeHesapli ? { vade_tarihi: null, ...(vadeGunuYazildi ? {} : { vade_gunu: null }) } : {};
  const veri = maliyetGirdileriniNormalizeEt({ ...f, ...b, ...eskiVade, kalemler });
  if (f.para_birimi === null && b.para_birimi === undefined) veri.baslik.para_birimi = null;
  if (tur.belge_turu === 'fiyat_farki') {
    veri.baslik.kdv_haric = ff.kdv_haric;
    veri.baslik.kdv = ff.kdv;
    veri.baslik.toplam = ff.toplam;
  }
  // Elle kurulan katalog baglantilari ve mevcut satir kimlikleri: normalize ile ayni satirlar (adi bos satirlar atilir)
  const gecerliKalemler = (Array.isArray(b.kalemler) ? kalemler : []).filter(adiOlanKalem);
  const baglantilar = gecerliKalemler
    .map((k) => (k.ilac_id === null || k.ilac_id === undefined || k.ilac_id === '' ? null : Number(k.ilac_id)));
  const kalemIdleri = gecerliKalemler.map((k) => (k.id === null || k.id === undefined || k.id === '' ? null : Number(k.id)));
  const kalemEkleri = gecerliKalemler.map((k) => ({
    kaynak_kalem_id: k.kaynak_kalem_id === null || k.kaynak_kalem_id === undefined || k.kaynak_kalem_id === '' ? null : Number(k.kaynak_kalem_id),
    iade_nedeni: k.iade_nedeni === null || k.iade_nedeni === undefined || k.iade_nedeni === '' ? null : k.iade_nedeni,
    urun_kodu: urunKoduOku(k.urun_kodu) ?? null
  }));
  const onayla = Boolean(b.onayla);
  if (onayla) {
    const sayfaHatasi = eksikPdfSayfaHatasi(f);
    if (sayfaHatasi) return res.status(409).json(sayfaHatasi);
  }
  // Çözülmemiş MF şüphesi onaysız ara kayıtta silinmez; onayda kontrol listesinden işaretlenir.
  const mfUyarilari = mfUyarilariniTasi(mfKaydi(f), eski, b.kalemler === undefined ? eski : gecerliKalemler);
  const uyarilar = [...(onayla ? [] : mfUyarilari), ...kayitUyarilari(veri, f.kaynak === 'xml' && b.kalemler === undefined)];
  const durum = onayla ? 'onaylandi' : uyarilar.length ? 'kontrol' : 'okundu';
  const kontrol = (kalemler, mf) => {
    const maddeler = kontrolListesi({ ...f, ...veri.baslik, belge_tipi: tur.belge_tipi, belge_turu: tur.belge_turu, uyarilar: mf, onay_kontrol: null }, kalemler);
    return { maddeler, eksik: isaretsizSorunlar(maddeler, b.kontrol_onay) };
  };
  const kontrolHatasi = (veri) => res.status(409).json({
    error: 'Onaydan önce kontrol listesindeki sorunlu maddeleri gözden geçirip işaretleyin.', ...veri
  });
  if (onizle) {
    if (onayla) {
      const sonuc = kontrol(eski, mfKaydi(f));
      if (sonuc.eksik.length) return kontrolHatasi(sonuc);
    }
    return onizle({
      fatura: f, kalemler: eski, govde: b,
      sonraki: { ...veri.baslik, ...(vadeHesapli && !vadeGunuYazildi ? { vade_tarihi: f.vade_tarihi, vade_gunu: f.vade_gunu } : {}), belge_tipi: tur.belge_tipi, belge_turu: tur.belge_turu, durum }
    });
  }
  const kendiIslemi = !db.isTransaction;
  let stok = {};
  let yeniRevizyon;
  if (kendiIslemi) db.exec('BEGIN IMMEDIATE');
  try {
    const taze = faturaGetir(f.id, f.sube_id);
    if (!taze) {
      if (kendiIslemi) db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Fatura bulunamadı' });
    }
    if (taze.iptal_tarihi) {
      if (kendiIslemi) db.exec('ROLLBACK');
      return res.status(409).json({ error: 'İptal edilmiş fatura düzenlenemez.', kod: 'fatura_iptal' });
    }
    const tazeBag = bagliMaliHareket(taze);
    if (tazeBag.aktifBagli) {
      if (kendiIslemi) db.exec('ROLLBACK');
      return bagliHareketHatasi(res, tazeBag, 'artık düzenlenemez');
    }
    const beklenenRev = rev.revizyon ?? taze.revizyon;
    if (beklenenRev !== taze.revizyon) {
      if (kendiIslemi) db.exec('ROLLBACK');
      return revizyonCakismasiYaniti(res, taze.revizyon);
    }
    const kontrolKalemleri = b.kalemler !== undefined
      ? veri.kalemler.map((k, idx) => ({ ...k, ...kalemEkleri[idx] }))
      : kalemlerGetir(taze.id);
    const iadeKontrol = iadeKalemleriniDogrula(taze.sube_id, taze.id, tur.belge_turu, kaynakSonuc.kaynak_fatura_id, kontrolKalemleri);
    if (iadeKontrol.hata) {
      if (kendiIslemi) db.exec('ROLLBACK');
      return res.status(iadeKontrol.durum || 400).json({
        error: iadeKontrol.hata,
        ...(iadeKontrol.kod ? { kod: iadeKontrol.kod } : {}),
        ...(iadeKontrol.detay ? { detay: iadeKontrol.detay } : {})
      });
    }
    const tekrarlar = kesinTekrarlar(taze, veri.baslik);
    if (tekrarlar.length) {
      if (kendiIslemi) db.exec('ROLLBACK');
      return tekrarYaniti(res, tekrarlar);
    }
    const oncekiGoruntu = anlikGoruntu(taze, kalemlerGetir(taze.id));
    const art = revizyonArtir(taze.id, taze.sube_id, beklenenRev);
    if (!art.ok) {
      if (kendiIslemi) db.exec('ROLLBACK');
      return revizyonCakismasiYaniti(res, art.guncelRevizyon);
    }
    if (b.kalemler !== undefined) kalemleriYaz(taze.id, veri.kalemler, baglantilar, veri.baslik, kalemIdleri, kalemEkleri, { kullaniciId: req.user.id });
    if (onayla) {
      // Onaydan once kontrol listesi: sorunlu her madde eczaci tarafindan isaretlenmis olmali
      const sonuc = kontrol(kalemlerGetir(taze.id), mfUyarilari);
      if (sonuc.eksik.length) {
        if (kendiIslemi) db.exec('ROLLBACK');
        return kontrolHatasi(sonuc);
      }
      const isaret = { kullanici: req.user.ad_soyad || req.user.kullanici_adi || String(req.user.id), zaman: new Date().toISOString().slice(0, 19).replace('T', ' '), isaretlenen: sonuc.maddeler.filter((m) => m.sorun).map((m) => m.kod), ...(mfUyarilari.length ? { mf_belirsiz: mfUyarilari } : {}) };
      db.prepare('UPDATE faturalar SET onay_kontrol = ? WHERE id = ?').run(JSON.stringify(isaret), taze.id);
      // Onaylanan belgenin sütun dizilimi tedarikçinin şablonu olur; farklıysa yeni sürüm açılır (Paket 19)
      const onaylanan = { ...faturaGetir(taze.id, taze.sube_id), ...veri.baslik, belge_tipi: tur.belge_tipi, belge_turu: tur.belge_turu };
      sablonuDogrula(onaylanan, req.user.id);
      adOnaylariniYaz(onaylanan, kalemlerGetir(taze.id), req.user.id);
    }
    basligiYaz(taze.id, veri.baslik, {
      durum,
      uyarilar: uyarilar.length ? JSON.stringify(uyarilar) : null,
      hata: null,
      belge_tipi: tur.belge_tipi,
      belge_turu: tur.belge_turu,
      kaynak_fatura_id: iadeKontrol.kaynak_fatura_id,
      iade_nedeni: nedenSonuc.neden,
      fiyat_farki_yonu: ff.fiyat_farki_yonu,
      fiyat_farki_matrah: ff.fiyat_farki_matrah,
      fiyat_farki_kdv: ff.fiyat_farki_kdv,
      fiyat_farki_toplam: ff.fiyat_farki_toplam
    });
    if (!onayla) db.prepare('UPDATE faturalar SET onay_kontrol = NULL WHERE id = ?').run(taze.id);
    // Elle girilen vade belgedeki vade sayılır ve sonraki kayıtlarda korunur; ödeme şekli seçildiyse kullanıcının seçimi, yoksa yeniden tespit
    const elleVade = vadeHesapli ? (vadeGunuYazildi ? veri.baslik.vade_tarihi : null) : b.vade_tarihi !== undefined ? b.vade_tarihi || null : taze.vade_tarihi;
    if (odemeSecimi) {
      if (vadeHesapli) odemeSecimi.vade_tarihi = elleVade;
      OSS.kullaniciSeciminiYaz(faturaGetir(taze.id, taze.sube_id), odemeSecimi);
      if (odemeSecimi.odeme_sekli !== taze.odeme_sekli) OG.kullaniciOdemeSecimi(taze.sube_id, veri.baslik.tedarikci_vkn ?? taze.tedarikci_vkn, odemeSecimi.odeme_sekli);
    } else OSS.odemeSekliniTespitEt(taze.id, taze.sube_id, { kullaniciVadesi: elleVade });
    // Eski kayıtta vade günü de tutuluyorsa yeniden bulunan vadeyle birlikte yazılır
    if (vadeHesapli && f.vade_gunu !== null && !vadeGunuYazildi) {
      db.prepare('UPDATE faturalar SET vade_gunu = CAST(julianday(vade_tarihi) - julianday(tarih) AS INTEGER) WHERE id = ?').run(taze.id);
    }
    // Birim yazmayan satırlar: stoğa da alınacaksa ekran bir kez sorar; "hepsi kutu" yanıtı yalnız boş satırlara, onayla birlikte yazılır
    let gerekce = ger.gerekce;
    if (onayla && (b.birim_kutu === true || (b.birim_sor === true && b.otomatik_stok === true && b.birim_kutu === undefined))) {
      const satirlar = kalemlerGetir(taze.id);
      const bos = bosBirimler(faturaGetir(taze.id, taze.sube_id), satirlar);
      if (bos.kutu.length && b.birim_kutu !== true) {
        if (kendiIslemi) db.exec('ROLLBACK');
        return res.status(409).json(birimSorusu(satirlar, bos));
      }
      const yaz = db.prepare("UPDATE fatura_kalemleri SET birim = 'KUTU' WHERE id = ?");
      for (const k of bos.kutu) yaz.run(k.id);
      if (bos.kutu.length) gerekce = [gerekce, `Faturada birim yazmıyordu; ${bos.kutu.length} satırın kutu olduğunu onayladı`].filter(Boolean).join(' · ');
    }
    const sonrakiGoruntu = anlikGoruntu(faturaGetir(taze.id, taze.sube_id), kalemlerGetir(taze.id));
    olayKaydet({
      faturaId: taze.id, subeId: taze.sube_id, revizyon: art.revizyon,
      islemTuru: onayla ? 'onay' : 'duzenleme', kullanici: req.user,
      faturaNo: sonrakiGoruntu.fatura_no, gerekce,
      onceki: oncekiGoruntu, sonraki: sonrakiGoruntu
    });
    // Kullanıcı düzeltmesi eski kaynağı silmeden yeni "elle" kaynağı olarak eklenir (Paket 18)
    kaynaklariYaz({
      faturaId: taze.id, subeId: taze.sube_id, revizyon: art.revizyon, kullaniciId: req.user.id,
      satirlar: elleDuzeltmeKaynaklari({ onceki: oncekiGoruntu, sonraki: sonrakiGoruntu, gerekce: ger.gerekce })
    });
    // Öğrenen okuma: elle düzeltme en güçlü öğrenme kaydıdır (ürün adı kuralları; kritik alan değiştiyse depo yeniden öğrenir)
    OG.kullaniciDuzeltmesi(taze.sube_id, oncekiGoruntu, sonrakiGoruntu, taze.id);
    yeniRevizyon = art.revizyon;
    if (onayla && b.otomatik_stok === true) {
      let secilen = null;
      if (b.tedarikci_secimi != null) {
        secilen = FT.secimUygula(b.tedarikci_secimi, faturaGetir(taze.id, taze.sube_id));
        if (secilen.hata) {
          if (kendiIslemi) db.exec('ROLLBACK');
          return res.status(secilen.durum).json(secilen.hata);
        }
      }
      stok = otomatikStogaAl(taze.id, taze.sube_id, req.user.id, true, secilen?.id ?? null, {
        skt_bos_sor: b.skt_bos_sor, skt_bos_onay: b.skt_bos_onay, pesin_sor: b.pesin_sor, pesin_kaynak: b.pesin_kaynak,
        mukerrer_sor: b.mukerrer_sor, mukerrer_onay: b.mukerrer_onay, birimElle: b.birim_kutu === false
      });
      // Ekran başında kullanıcı varken onay yarım bırakılmaz: tedarikçi sorulur, sonra stok ve borç birlikte yazılır
      if (stok.stok_bekleme_kodu === FT.KOD && b.tedarikci_sor === true) {
        const soru = FT.secimIste(faturaGetir(taze.id, taze.sube_id));
        if (kendiIslemi) db.exec('ROLLBACK');
        return res.status(409).json(soru);
      }
      if (stok.soru) {
        if (kendiIslemi) db.exec('ROLLBACK');
        return res.status(stok.soru.kod).json(stok.soru.veri);
      }
    }
    if (kendiIslemi) db.exec('COMMIT');
  } catch (err) {
    if (kendiIslemi) db.exec('ROLLBACK');
    throw err;
  }
  if (onayla) kendiDevamEt(req.app, Number(req.params.id), { otomatikStok: b.otomatik_stok === true, kullaniciId: req.user.id });
  etagYaz(res, yeniRevizyon);
  res.json({ ok: true, revizyon: yeniRevizyon, ...stok });
}

router.put('/:id', faturaYetki('duzenle'), (req, res) => {
  if (req.body && req.body.onayla) return faturaYetki('onayla')(req, res, () => faturaGuncelle(req, res));
  return faturaGuncelle(req, res);
});

// Onaydan once kontrol listesi (toplamlar, KDV, mukerrer numara, kataloga baglanmayan urun, fiyat degisimi)
router.get('/:id/kontrol', faturaYetki('goruntule'), (req, res) => {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  const kalemler = kalemlerGetir(f.id);
  const { kesin, olasi } = belgeAdaylari(f.sube_id, f, { haricId: f.id, kalemler });
  const maddeler = kontrolListesi(f, kalemler);
  const olasiAdaylar = adayBilgileri(olasi);
  res.json({
    revizyon: f.revizyon, maddeler, onay: f.onay_kontrol ? JSON.parse(f.onay_kontrol) : null,
    kesin_adaylar: adayBilgileri(kesin), olasi_adaylar: olasiAdaylar,
    // Paket 19: finans, kimlik, eşleşme, teslim, kampanya ve belge uyarıları tek listede, kural kodu ve gerekçeyle
    kurallar: birlesikKurallar(maddeler, { olasiAdaylar, kalemler, teslimler: faturaOnizlemeTeslimleri(f.id) })
  });
});

// Okuma sürerken yazılan bağlantıyı okuma ezer; kilitli dönemin faturası değişmez
function baglamaEngeli(f) {
  if (f.durum === 'okunuyor') return servisYaniti(409, { error: 'Fatura şu anda okunuyor; bitmesini bekleyin.' });
  const kilit = kilitHatasi(f.tarih);
  return kilit && servisYaniti(409, { error: kilit.hata, donem_kilidi: kilit.donem_kilidi });
}

// Kataloga baglanamayan satiri tek tikla bir urune bagla (ya da baglantiyi kaldir: ilac_id null)
function kalemIlacBagla(user, id, siraNo, govde, req) {
  if (!duzNesneMi(govde)) return servisYaniti(400, { error: 'Geçersiz istek gövdesi' });
  const rev = revizyonOku(req, govde);
  if (rev.hata) return servisYaniti(400, { error: rev.hata });
  const ger = gerekceOku(govde);
  if (ger.hata) return servisYaniti(400, { error: ger.hata });
  const f = faturaGetir(id, user.sube_id);
  if (!f) return servisYaniti(404, { error: 'Fatura bulunamadı' });
  if (f.iptal_tarihi) return servisYaniti(409, { error: 'İptal edilmiş fatura düzenlenemez.', kod: 'fatura_iptal' });
  const bag = bagliMaliHareket(f);
  if (bag.aktifBagli) return bagliHareketYaniti(bag, 'artık düzenlenemez');
  const engel = baglamaEngeli(f);
  if (engel) return engel;
  const sira = Number(siraNo);
  const kalem = Number.isSafeInteger(sira) ? db.prepare('SELECT id, barkod, urun_adi, urun_kodu, ilac_id FROM fatura_kalemleri WHERE fatura_id = ? AND sira = ?').get(f.id, sira) : null;
  if (!kalem) return servisYaniti(404, { error: 'Satır bulunamadı' });
  const hedef = (govde || {}).ilac_id;
  if (hedef !== null && !(Number.isSafeInteger(hedef) && hedef > 0)) return servisYaniti(400, { error: 'Ürün seçin' });
  if (hedef !== null && !idIleIlac.get(hedef)) return servisYaniti(404, { error: 'Ürün katalogda bulunamadı' });
  // Ürün, fatura okunduktan sonra kataloğa eklenmiş olabilir: satır barkodunun kendi ürününe bağlanabilir
  const barkodUrunu = kalem.barkod ? barkodlaIlac.get(kalem.barkod) : null;
  if (barkodUrunu && barkodUrunu.id !== hedef) return servisYaniti(409, { error: 'Bu satırın barkodu zaten katalogdaki bir ürünle eşleşiyor.' });
  let yeniRevizyon;
  db.exec('BEGIN IMMEDIATE');
  try {
    const taze = faturaGetir(f.id, f.sube_id);
    if (!taze) {
      db.exec('ROLLBACK');
      return servisYaniti(404, { error: 'Fatura bulunamadı' });
    }
    if (taze.iptal_tarihi) {
      db.exec('ROLLBACK');
      return servisYaniti(409, { error: 'İptal edilmiş fatura düzenlenemez.', kod: 'fatura_iptal' });
    }
    const tazeBag = bagliMaliHareket(taze);
    if (tazeBag.aktifBagli) {
      db.exec('ROLLBACK');
      return bagliHareketYaniti(tazeBag, 'artık düzenlenemez');
    }
    const tazeEngel = baglamaEngeli(taze);
    if (tazeEngel) {
      db.exec('ROLLBACK');
      return tazeEngel;
    }
    const beklenenRev = rev.revizyon ?? taze.revizyon;
    if (beklenenRev !== taze.revizyon) {
      db.exec('ROLLBACK');
      return revizyonCakismasi(taze.revizyon);
    }
    const onceki = { sira, kalem_id: kalem.id, ilac_id: kalem.ilac_id ?? null, durum: taze.durum };
    const art = revizyonArtir(taze.id, taze.sube_id, beklenenRev);
    if (!art.ok) {
      db.exec('ROLLBACK');
      return revizyonCakismasi(art.guncelRevizyon);
    }
    db.prepare('UPDATE fatura_kalemleri SET ilac_id = ?, ilac_kaynak = ? WHERE id = ?').run(hedef, hedef === null ? null : barkodUrunu ? 'barkod' : 'elle', kalem.id);
    // Ayni tedarikcinin bu subedeki sonraki faturalarinda bu urun kodu, ad (ya da barkod) kendiliginden baglansin;
    // baglanti kaldirilirsa yalnizca bu subenin hafizasindan unutulur. Her degisiklik eslesme gecmisine yazilir.
    if (!barkodUrunu) hafizayaYaz({ subeId: taze.sube_id, ted: tedarikciAnahtari(taze), kalem, ilacId: hedef, kullaniciId: user.id, faturaId: taze.id, gerekce: ger.gerekce });
    // Onaylanmis faturada baglanti degisirse isaretler gecersizlesir: yeniden kontrol edilsin
    if (taze.durum === 'onaylandi') {
      const kayitli = mfKaydi(taze);
      basligiYaz(taze.id, {}, { durum: 'kontrol', uyarilar: kayitli.length ? JSON.stringify(kayitli) : null });
    }
    db.prepare('UPDATE faturalar SET onay_kontrol = NULL WHERE id = ?').run(taze.id);
    const sonrakiDurum = taze.durum === 'onaylandi' ? 'kontrol' : taze.durum;
    olayKaydet({
      faturaId: taze.id, subeId: taze.sube_id, revizyon: art.revizyon, islemTuru: 'kalem_bagla',
      kullanici: user, faturaNo: taze.fatura_no, gerekce: ger.gerekce,
      onceki, sonraki: { sira, kalem_id: kalem.id, ilac_id: hedef, durum: sonrakiDurum }
    });
    yeniRevizyon = art.revizyon;
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return servisYaniti(200, { ok: true, revizyon: yeniRevizyon });
}
router.put('/:id/kalem/:sira/ilac', faturaYetki('duzenle'), (req, res) => {
  const yanit = kalemIlacBagla(req.user, req.params.id, req.params.sira, req.body, req);
  if (yanit.kod === 200) etagYaz(res, yanit.veri.revizyon);
  yanitla(res, yanit);
});

// Cevrimdisi / AI kapaliyken tarayicida Tesseract ile okunan metni ayristirip faturaya yazar
router.post('/:id/yerel-oku', faturaYetki('duzenle'), (req, res) => {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  const sayfaHatasi = eksikPdfSayfaHatasi(f);
  if (sayfaHatasi) return res.status(409).json(sayfaHatasi);
  if (f.iptal_tarihi) return res.status(409).json({ error: 'İptal edilmiş fatura yeniden okunamaz.', kod: 'fatura_iptal' });
  const bag = bagliMaliHareket(f);
  if (bag.aktifBagli) return bagliHareketHatasi(res, bag, 'yeniden okunamaz');
  if (f.durum === 'okunuyor') return res.status(409).json({ error: 'Fatura şu anda okunuyor; bitmesini bekleyin.' });
  if (kilitliyseReddet(res, f.tarih)) return;
  const b = req.body;
  if (!b || typeof b !== 'object' || Array.isArray(b) || typeof b.metin !== 'string' || !b.metin.trim() || b.metin.length > 200000) {
    return res.status(400).json({ error: 'OCR metni geçersiz veya çok uzun' });
  }
  const rev = revizyonOku(req, b);
  if (rev.hata) return res.status(400).json({ error: rev.hata });
  const ger = gerekceOku(b);
  if (ger.hata) return res.status(400).json({ error: ger.hata });
  const konum = konumlariOku(b.konumlar);
  if (konum.hata) return res.status(400).json({ error: konum.hata });
  const motor = ocrMotoruOku(b.motor);
  if (b.qr !== undefined && b.qr !== null && typeof b.qr !== 'string') return res.status(400).json({ error: 'Karekod geçersiz' });
  // Kayıtlı karekod önce gelir; yoksa istemcinin sayfada çözdüğü karekod doğrulanıp kullanılır (geçersizse yok sayılır)
  const yeniQrMetin = !f.qr_veri && typeof b.qr === 'string' ? b.qr.slice(0, 4000) : null;
  const yeniQr = yeniQrMetin ? qrCoz(yeniQrMetin) : null;
  const qr = f.qr_veri ? qrCoz(f.qr_veri) : yeniQr;
  const sonuc = metindenFaturaCoz(b.metin, qr);
  OG.kurallariUygula(f.sube_id, sonuc, b.metin);
  if (!yerelOcrAnlamliMi(sonuc)) {
    okumaKaydiYaz({ faturaId: f.id, subeId: f.sube_id, kullaniciId: req.user.id, yol: 'ocr', motor, durum: 'bos', hataKodu: 'metin_yok', sayfaSayisi: f.sayfa_sayisi || null });
    return res.status(422).json({ error: 'Metinden okunabilir fatura bilgisi çıkarılamadı; mevcut düzenlemeleriniz korundu.', korundu: true });
  }
  const kayit = yerelOcrYaz(f, sonuc, { otomatikStok: b.otomatik_stok === true, kullanici: req.user, beklenenRevizyon: rev.revizyon, gerekce: ger.gerekce, konumlar: konum.konumlar, motor, metin: b.metin, qrMetin: yeniQr ? yeniQrMetin : null });
  if (kayit.bulunamadi) return res.status(404).json({ error: 'Fatura bulunamadı' });
  if (kayit.iptal) return res.status(409).json({ error: 'İptal edilmiş fatura yeniden okunamaz.', kod: 'fatura_iptal' });
  if (kayit.bagli) return bagliHareketHatasi(res, kayit.bagli, 'yeniden okunamaz');
  if (kayit.cakisma) return revizyonCakismasiYaniti(res, kayit.guncelRevizyon);
  if (kayit.kalemYok) return res.status(422).json({ error: 'Ürün satırı okunamadı. Mevcut kalemler korundu. Sayfayı daha net çekip yeniden deneyin.', korundu: true });
  if (kayit.tekrarlar) return tekrarYaniti(res, kayit.tekrarlar, { korundu: true });
  etagYaz(res, kayit.revizyon);
  res.json({ ok: true, durum: kayit.durum, mal_kabul_id: kayit.mal_kabul_id, stok_adedi: kayit.stok_adedi, alis_fiyati_bekleyen: kayit.alis_fiyati_bekleyen, stok_bekleme_nedeni: kayit.stok_bekleme_nedeni, okuyan: 'yerel-ocr', kalem_sayisi: sonuc.kalemler.length, uyarilar: kayit.uyarilar, revizyon: kayit.revizyon, alan_kaynaklari: kayit.alan_kaynaklari });
});

router.post('/:id/yeniden-oku', faturaYetki('duzenle'), (req, res) => {
  if (req.body !== undefined && !duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const rev = revizyonOku(req, req.body);
  if (rev.hata) return res.status(400).json({ error: rev.hata });
  const ger = gerekceOku(req.body);
  if (ger.hata) return res.status(400).json({ error: ger.hata });
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  const sayfaHatasi = eksikPdfSayfaHatasi(f);
  if (sayfaHatasi) return res.status(409).json(sayfaHatasi);
  if (f.iptal_tarihi) return res.status(409).json({ error: 'İptal edilmiş fatura yeniden okunamaz.', kod: 'fatura_iptal' });
  if (f.kaynak !== 'foto' || !sayfalar(f.id).length) return res.status(400).json({ error: 'Bu faturanın fotoğrafı yok' });
  // Durum değişmiş olsa bile önceki işçi bitmeden aynı fatura yeniden başlatılmaz.
  if (f.durum === 'okunuyor' || okumaKilitleri().has(f.id)) return res.status(409).json({ error: 'Fatura şu anda okunuyor; bitmesini bekleyin.' });
  // Stoga veya cariye alinmis faturanin satirlari yeniden okumayla degismez
  const bag = bagliMaliHareket(f);
  if (bag.aktifBagli) return bagliHareketHatasi(res, bag, 'yeniden okunamaz');
  if (kilitliyseReddet(res, f.tarih)) return;
  if (!asistanEtkinMi()) return res.status(503).json({ error: 'Yapay zeka bağlı değil. Sistem → Yapay Zeka Bağlantısı bölümünden bağlayın.' });
  // Paket 18: sayfalar dış hizmete yalnız bu belge için açık onayla ya da şubenin kalıcı izniyle gönderilir;
  // onaysız istekte istemci çağrılmaz
  const kalici = kaliciIzinAcikMi(f.sube_id);
  if (req.body?.dis_aktarim_onayi !== true && !kalici) {
    okumaKaydiYaz({ faturaId: f.id, subeId: f.sube_id, kullaniciId: req.user.id, yol: 'yapay_zeka', durum: 'onay_yok', hataKodu: 'onay_yok', sayfaSayisi: f.sayfa_sayisi || null });
    return res.status(409).json({
      error: 'Belge sayfaları yapay zekâ hizmetine gönderilecek. Bu belge için açıkça onay verin ya da yerel OCR kullanın.',
      kod: 'dis_aktarim_onayi_gerekli'
    });
  }
  let yeniRevizyon;
  let onayId;
  db.exec('BEGIN IMMEDIATE');
  try {
    const taze = faturaGetir(f.id, f.sube_id);
    if (!taze) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Fatura bulunamadı' });
    }
    if (taze.durum === 'okunuyor') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Fatura şu anda okunuyor; bitmesini bekleyin.' });
    }
    if (taze.iptal_tarihi) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'İptal edilmiş fatura yeniden okunamaz.', kod: 'fatura_iptal' });
    }
    const tazeBag = bagliMaliHareket(taze);
    if (tazeBag.aktifBagli) {
      db.exec('ROLLBACK');
      return bagliHareketHatasi(res, tazeBag, 'yeniden okunamaz');
    }
    const kilit = kilitHatasi(taze.tarih);
    if (kilit) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: kilit.hata, donem_kilidi: kilit.donem_kilidi });
    }
    const beklenenRev = rev.revizyon ?? taze.revizyon;
    if (beklenenRev !== taze.revizyon) {
      db.exec('ROLLBACK');
      return revizyonCakismasiYaniti(res, taze.revizyon);
    }
    const onceki = anlikGoruntu(taze);
    const art = revizyonArtir(taze.id, taze.sube_id, beklenenRev);
    if (!art.ok) {
      db.exec('ROLLBACK');
      return revizyonCakismasiYaniti(res, art.guncelRevizyon);
    }
    basligiYaz(taze.id, {}, { durum: 'okunuyor', hata: null });
    const sonraki = anlikGoruntu(faturaGetir(taze.id, taze.sube_id));
    olayKaydet({
      faturaId: taze.id, subeId: taze.sube_id, revizyon: art.revizyon, islemTuru: 'yeniden_oku',
      kullanici: req.user, faturaNo: taze.fatura_no, gerekce: ger.gerekce, onceki, sonraki
    });
    yeniRevizyon = art.revizyon;
    onayId = kalici ? null : disAktarimOnayiEkle({ faturaId: taze.id, subeId: taze.sube_id, kullaniciId: req.user.id, sayfaSayisi: taze.sayfa_sayisi || null });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  arkaPlandaOkut(req.app, f.id, { otomatikStok: req.body?.otomatik_stok === true, onayId, kullaniciId: req.user.id });
  etagYaz(res, yeniRevizyon);
  res.status(202).json({ durum: 'okunuyor', revizyon: yeniRevizyon });
});

// Yumusak iptal: belge silinmez; gerekce, kullanici ve zamanla iptal isaretlenir, olay kaydi yazilir.
router.post('/:id/iptal', faturaYetki('iptal'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const ger = gerekceOku(req.body, { zorunlu: true });
  if (ger.hata) return res.status(400).json({ error: ger.hata });
  const rev = revizyonOku(req, req.body);
  if (rev.hata) return res.status(400).json({ error: rev.hata });
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  if (f.iptal_tarihi) return res.status(409).json({ error: 'Bu fatura zaten iptal edilmiş.', kod: 'zaten_iptal' });
  if (f.durum === 'okunuyor') return res.status(409).json({ error: 'Fatura şu anda okunuyor; bitmesini bekleyin.' });
  const bag = bagliMaliHareket(f);
  if (bag.aktifBagli) return bagliHareketHatasi(res, bag, 'iptal edilemez');
  if (kilitliyseReddet(res, f.tarih)) return;
  let yeniRevizyon;
  let guncel;
  db.exec('BEGIN IMMEDIATE');
  try {
    const taze = faturaGetir(f.id, f.sube_id);
    if (!taze) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Fatura bulunamadı' });
    }
    if (taze.iptal_tarihi) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Bu fatura zaten iptal edilmiş.', kod: 'zaten_iptal' });
    }
    const tazeBag = bagliMaliHareket(taze);
    if (tazeBag.aktifBagli) {
      db.exec('ROLLBACK');
      return bagliHareketHatasi(res, tazeBag, 'iptal edilemez');
    }
    const beklenenRev = rev.revizyon ?? taze.revizyon;
    if (beklenenRev !== taze.revizyon) {
      db.exec('ROLLBACK');
      return revizyonCakismasiYaniti(res, taze.revizyon);
    }
    const onceki = anlikGoruntu(taze);
    const art = revizyonArtir(taze.id, taze.sube_id, beklenenRev);
    if (!art.ok) {
      db.exec('ROLLBACK');
      return revizyonCakismasiYaniti(res, art.guncelRevizyon);
    }
    db.prepare(
      "UPDATE faturalar SET iptal_tarihi = datetime('now'), iptal_nedeni = ?, iptal_kullanici_id = ?, durum = 'bekliyor', onay_kontrol = NULL WHERE id = ? AND sube_id = ?"
    ).run(ger.gerekce, req.user.id, taze.id, taze.sube_id);
    guncel = faturaGetir(taze.id, taze.sube_id);
    olayKaydet({
      faturaId: taze.id, subeId: taze.sube_id, revizyon: art.revizyon, islemTuru: 'iptal',
      kullanici: req.user, faturaNo: guncel.fatura_no, gerekce: ger.gerekce,
      onceki, sonraki: anlikGoruntu(guncel)
    });
    yeniRevizyon = art.revizyon;
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  etagYaz(res, yeniRevizyon);
  res.json({ ok: true, revizyon: yeniRevizyon, iptal_tarihi: guncel.iptal_tarihi, iptal_nedeni: guncel.iptal_nedeni });
});

// Bagli cari hareketin ters kaydini olusturur; ayni belge icin ikinci kez uygulanamaz.
router.post('/:id/ters-islem', faturaYetki('borc_duzelt'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const ger = gerekceOku(req.body, { zorunlu: true });
  if (ger.hata) return res.status(400).json({ error: ger.hata });
  const rev = revizyonOku(req, req.body);
  if (rev.hata) return res.status(400).json({ error: rev.hata });
  let tersHareketId;
  let yeniRevizyon;
  db.exec('BEGIN IMMEDIATE');
  try {
    const taze = faturaGetir(req.params.id, req.user.sube_id);
    if (!taze) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Fatura bulunamadı' });
    }
    // Eski mal kabul kayıtlarında hareket faturaya yazılmamıştı; mal kabul üzerinden bulunur
    const cariId = taze.tedarikci_hareket_id || bagliMaliHareket(taze).cariHareketId;
    if (!cariId) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Bu fatura için ters işlem yapılacak bağlı cari hareket bulunamadı.', kod: 'cari_hareket_yok' });
    }
    const tersAnahtar = `cari:${cariId}`;
    const oncekiTers = Boolean(taze.ters_islem_hareket_id)
      || tersIslemVarMi(taze.id, taze.sube_id, tersAnahtar)
      || Boolean(db.prepare('SELECT 1 FROM tedarikci_hareketleri WHERE sube_id = ? AND ters_hareket_id = ? LIMIT 1').get(taze.sube_id, cariId));
    if (oncekiTers) {
      db.exec('ROLLBACK');
      return res.status(409).json({
        error: 'Bu fatura için ters işlem daha önce uygulandı; ikinci kez uygulanamaz.',
        kod: 'ters_islem_zaten_uygulandi',
        ters_hareket_id: taze.ters_islem_hareket_id || null
      });
    }
    const hareket = db.prepare('SELECT * FROM tedarikci_hareketleri WHERE id = ? AND sube_id = ?').get(cariId, taze.sube_id);
    if (!hareket) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Bağlı tedarikçi hareketi bulunamadı.', kod: 'cari_hareket_yok' });
    }
    const beklenenRev = rev.revizyon ?? taze.revizyon;
    if (beklenenRev !== taze.revizyon) {
      db.exec('ROLLBACK');
      return revizyonCakismasiYaniti(res, taze.revizyon);
    }
    // Parçalı teslimde her teslimin ayrı borcu vardır; hepsi birlikte kapanır, biri kapatılamazsa hiçbiri kapanmaz
    const digerBorclar = OSS.faturaBorclari(taze).filter((h) => h.id !== cariId);
    const tersYaz = (h) => cariTersKayitOlustur({
      hareket: h,
      subeId: taze.sube_id,
      kullanici: req.user,
      gerekce: ger.gerekce,
      faturaId: taze.id,
      tersAnahtar: `ters:fatura:${taze.id}:${h.id}`,
      kaynakTarihFallback: taze.tarih
    });
    let tersSonuc = tersYaz(hareket);
    tersHareketId = tersSonuc.tersHareketId;
    for (const h of digerBorclar) if (tersSonuc.ok) tersSonuc = tersYaz(h);
    if (!tersSonuc.ok) {
      db.exec('ROLLBACK');
      return res.status(tersSonuc.durum || 409).json({
        error: tersSonuc.hata,
        ...(tersSonuc.kod ? { kod: tersSonuc.kod } : {}),
        ...(tersSonuc.donem_kilidi ? { donem_kilidi: tersSonuc.donem_kilidi } : {}),
        ...(tersSonuc.odeme_id ? { odeme_id: tersSonuc.odeme_id } : {}),
        ...(tersSonuc.ters_hareket_id ? { ters_hareket_id: tersSonuc.ters_hareket_id } : {})
      });
    }
    const onceki = anlikGoruntu(taze);
    const art = revizyonArtir(taze.id, taze.sube_id, beklenenRev);
    if (!art.ok) {
      db.exec('ROLLBACK');
      return revizyonCakismasiYaniti(res, art.guncelRevizyon);
    }
    db.prepare('UPDATE faturalar SET tedarikci_hareket_id = ?, ters_islem_hareket_id = ? WHERE id = ? AND sube_id = ?').run(cariId, tersHareketId, taze.id, taze.sube_id);
    const sonraki = anlikGoruntu(faturaGetir(taze.id, taze.sube_id));
    olayKaydet({
      faturaId: taze.id, subeId: taze.sube_id, revizyon: art.revizyon, islemTuru: 'ters_islem',
      kullanici: req.user, faturaNo: taze.fatura_no, gerekce: ger.gerekce,
      onceki, sonraki, tersIslemAnahtari: tersAnahtar
    });
    yeniRevizyon = art.revizyon;
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    if (err.kod === 'ters_islem_zaten_uygulandi' || /UNIQUE constraint failed.*(fatura_gecmisi|ters_islem|ters_hareket_id|belge_anahtari)/i.test(String(err.message))) {
      return res.status(409).json({ error: 'Bu fatura için ters işlem daha önce uygulandı; ikinci kez uygulanamaz.', kod: 'ters_islem_zaten_uygulandi' });
    }
    throw err;
  }
  etagYaz(res, yeniRevizyon);
  res.status(201).json({ ok: true, ters_hareket_id: tersHareketId, revizyon: yeniRevizyon });
});

// Stoğa alınmış faturanın stok girişini geri alır: faturaya bağlı tüm geçerli mal kabuller tek işlemde geri alınır.
// Fatura onaylı kalır; düzenlenebilir, yeniden stoğa alınabilir ya da iptal edilebilir.
router.post('/:id/stok-girisini-geri-al', faturaYetki('stok_aktar'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const ger = gerekceOku(req.body, { zorunlu: true });
  if (ger.hata) return res.status(400).json({ error: ger.hata.replace('İşlem gerekçesi', 'Geri alma nedeni') });
  const rev = revizyonOku(req, req.body);
  if (rev.hata) return res.status(400).json({ error: rev.hata });
  db.exec('BEGIN IMMEDIATE');
  try {
    const f = faturaGetir(req.params.id, req.user.sube_id);
    if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
    if (rev.revizyon !== null && rev.revizyon !== f.revizyon) return revizyonCakismasiYaniti(res, f.revizyon);
    const kabuller = db.prepare(`SELECT id FROM mal_kabulleri WHERE sube_id = ? AND geri_alma_tarihi IS NULL
      AND (fatura_id = ? OR id = ?) ORDER BY id DESC`).all(f.sube_id, f.id, f.mal_kabul_id ?? 0).map((k) => k.id);
    if (!kabuller.length) {
      const geri = db.prepare('SELECT 1 FROM mal_kabulleri WHERE sube_id = ? AND fatura_id = ? LIMIT 1').get(f.sube_id, f.id);
      return res.status(409).json(geri
        ? { error: 'Bu faturanın stok girişi zaten geri alınmış.', kod: 'zaten_geri_alindi' }
        : { error: 'Bu fatura stoğa alınmamış.', kod: 'stoga_alinmamis' });
    }
    const sonuclar = [];
    for (const kabulId of kabuller) {
      const { kod, veri } = kabulGeriAlVeIsle({ kabulId, subeId: f.sube_id, kullanici: req.user, neden: ger.gerekce });
      if (kod !== 200) return res.status(kod).json(veri);
      sonuclar.push(veri);
    }
    db.exec('COMMIT');
    const son = sonuclar.at(-1);
    etagYaz(res, son.revizyon);
    res.json({
      ok: true, fatura_id: f.id, revizyon: son.revizyon, mal_kabul_ids: sonuclar.map((s) => s.mal_kabul_id),
      geri_alinan_adet: sonuclar.reduce((t, s) => t + s.geri_alinan_adet, 0),
      ters_hareket_ids: sonuclar.flatMap((s) => s.ters_hareket_ids),
      baglanti_kaldirildi: sonuclar.some((s) => s.baglanti_kaldirildi),
      uyarilar: [...new Set(sonuclar.flatMap((s) => s.uyarilar))]
    });
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
});

router.delete('/:id', faturaYetki('iptal'), (req, res) => {
  const rev = revizyonOku(req, req.body);
  if (rev.hata) return res.status(400).json({ error: rev.hata });
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  // Stoga veya cariye bagli fatura silinirse mali kayit faturasiz kalir; okunurken silinirse okuma sonucu sahipsiz satir yazardi
  const bag = bagliMaliHareket(f);
  if (bag.bagli) return bagliHareketHatasi(res, bag, 'silinemez');
  if (f.durum === 'okunuyor') return res.status(409).json({ error: 'Fatura şu anda okunuyor; bitmesini bekleyin.' });
  if (kilitliyseReddet(res, f.tarih)) return;
  if (rev.revizyon !== null && rev.revizyon !== f.revizyon) {
    return revizyonCakismasiYaniti(res, f.revizyon);
  }
  const ozgunler = db.prepare('SELECT sube_id, sha256, uzanti FROM fatura_ozgun_belgeleri WHERE fatura_id = ? AND sube_id = ?').all(f.id, f.sube_id);
  const sonuc = db.prepare('DELETE FROM faturalar WHERE id = ? AND sube_id = ? AND revizyon = ?').run(f.id, f.sube_id, f.revizyon);
  if (sonuc.changes === 0) {
    const guncel = faturaGetir(f.id, f.sube_id);
    if (!guncel) return res.status(404).json({ error: 'Fatura bulunamadı' });
    return revizyonCakismasiYaniti(res, guncel.revizyon);
  }
  fs.rmSync(klasor(f.id), { recursive: true, force: true });
  FB.sahipsizleriKaldir(ozgunler);
  res.status(204).end();
});

// Kuyruk açılışta kaldığı yerden sürer (tanıtım sürümünde her ziyaretçinin ayrı veritabanı olduğundan kapalı)
if (!demoKuyrugu) {
  kuyruk.baslat({
    taslakYaz: kuyrukTaslagiYaz,
    okut: (id, secenek) => {
      kuyrukYzZinciri = kuyrukYzZinciri.then(() => okumaBellegiBekle(kuyrukUygulamasi)).then(() => arkaIs(() => okut(kuyrukUygulamasi, id, secenek), { bekle: true })).catch(() => {});
    }
  });
}

if (SUNUCUDA_OKUMA) yerelOkumalariSurdur();

module.exports = router;
module.exports.yerelOkumalariSurdur = yerelOkumalariSurdur;
module.exports.xmlIceriAl = xmlIceriAl;
module.exports.bekleyenleriTamamla = bekleyenleriTamamla;
module.exports.urunleriAraVeTamamla = urunleriAraVeTamamla;
module.exports.yaridaKalanlariKapat = yaridaKalanlariKapat;
module.exports.depoKarsilastirma = depoKarsilastirma;
module.exports.faturalariListele = faturalariListele;
module.exports.faturaListeSayfasi = faturaListeSayfasi;
module.exports.faturaGuncelle = faturaGuncelle;
module.exports.servis = { kalemIlacBagla };
module.exports.agirIsler = { excel, csv };
