const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { db, dbContext, ayarOku, ayarYaz } = require('./db');
const { partileriEsitle } = require('./partiler');

const TABLO_SIRASI = [
  'subeler',
  'aylik_rapor_gonderimleri',
  'kullanicilar',
  'bildirim_cihazlari',
  'veri_tasima_profilleri',
  'mobil_istekler',
  'ilaclar',
  'katalog_degisiklikleri',
  'musteriler',
  'tedarikciler',
  'ilac_stok',
  'fiyat_gecmisi',
  'stok_hareketleri',
  'satislar',
  'satis_kalemleri',
  'sgk_donemleri',
  'medula_receteler',
  'its_bildirimleri',
  'bildirimler',
  'kasa_kapanislari',
  'giderler',
  'cek_senetler',
  'ileri_fiyatlar',
  'siparisler',
  'siparis_kalemleri',
  'gorevler',
  'nobetler',
  'ilac_partileri',
  'satis_kalemi_partileri',
  'kampanyalar',
  'cari_hareketler',
  'iadeler',
  'iade_kalemleri',
  'etkilesimler',
  'ilac_hatirlatmalari',
  'sayimlar',
  'sayim_kalemleri',
  'sayim_karekodlari',
  'transferler',
  'transfer_kalemleri',
  'mal_kabulleri',
  'mal_kabul_kalemleri',
  'satis_odemeleri',
  'bekleyen_sepetler',
  'puan_hareketleri',
  'istekler',
  'hasta_istek_baglantilari',
  'hasta_istek_takip',
  'emanetler',
  'satis_hedefleri',
  'vardiyalar',
  'vardiya_notlari',
  'geri_cagirmalar',
  'imhalar',
  'imha_kalemleri',
  'sicaklik_sensorleri',
  'sicaklik_kayitlari',
  'kasa_hareketleri',
  'tedarikci_hareketleri',
  'karekod_hareketleri',
  'ilac_bilgi',
  'fiyat_hareketleri',
  'hasta_raporlari',
  'belgeler',
  'belge_erisimleri',
  'musteri_olcumleri',
  'depo_iadeleri',
  'depo_iade_kalemleri',
  'e_arsiv_faturalari',
  'faturalar',
  'fatura_kalemleri',
  'urun_rehberi',
  'duyurular'
];

const DOSYA_DESENI = /^eczanem-otomatik-\d{4}-\d{2}-\d{2}-\d{6}(?:-\d{3})?\.(?:json|eczam)$/;
const GUN_MS = 24 * 60 * 60 * 1000;

// Her kurulumun yedeginde cekirdek tablolar bulunur. Bos bir katalog da gecerlidir.
const ZORUNLU_TABLOLAR = ['subeler', 'kullanicilar', 'ilaclar'];
class YedekHatasi extends Error {}

// Yedegi mevcut veriye DOKUNMADAN dogrular. Hata varsa YedekHatasi firlatir.
function yedekDogrula(tablolar) {
  if (!tablolar || typeof tablolar !== 'object' || Array.isArray(tablolar)) throw new YedekHatasi('Geçersiz yedek dosyası');
  for (const t of ZORUNLU_TABLOLAR) {
    if (!Array.isArray(tablolar[t])) throw new YedekHatasi(`Yedekte "${t}" tablosu eksik; bu dosya geri yüklenemez.`);
  }
  if (!tablolar.subeler.length) throw new YedekHatasi('Yedekte hiç şube yok.');
  const yonetici = tablolar.kullanicilar.some((k) => k && k.rol === 'admin' && Number(k.aktif ?? 1) === 1);
  if (!yonetici) throw new YedekHatasi('Yedekte aktif yönetici hesabı yok; geri yüklenirse kimse giriş yapamaz.');
  const bilinmeyen = Object.keys(tablolar).filter((t) => !TABLO_SIRASI.includes(t));
  const eksik = TABLO_SIRASI.filter((t) => !(t in tablolar));
  const kolonlar = {};
  for (const tablo of TABLO_SIRASI) {
    if (!(tablo in tablolar)) continue;
    const satirlar = tablolar[tablo];
    if (!Array.isArray(satirlar)) throw new YedekHatasi(`"${tablo}" tablosu bozuk (liste değil).`);
    const gecerli = new Set(db.prepare(`PRAGMA table_info(${tablo})`).all().map((k) => k.name));
    const kullanilan = new Set();
    for (const satir of satirlar) {
      if (!satir || typeof satir !== 'object' || Array.isArray(satir)) throw new YedekHatasi(`"${tablo}" tablosunda bozuk satır var.`);
      for (const k of Object.keys(satir)) {
        // Kolon adlari SQL'e yazildigi icin yalnizca gercek kolonlar kabul edilir
        if (!gecerli.has(k)) throw new YedekHatasi(`"${tablo}" tablosunda bilinmeyen kolon: ${k}`);
        kullanilan.add(k);
      }
    }
    kolonlar[tablo] = [...kullanilan];
  }
  return { eksik, bilinmeyen, kolonlar };
}

function geriYukle(tablolar) {
  const { eksik, bilinmeyen, kolonlar } = yedekDogrula(tablolar);
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN');
  try {
    ayarYaz('katalog_geri_yukleniyor', '1');
    for (const tablo of [...TABLO_SIRASI].reverse()) {
      db.exec(`DELETE FROM ${tablo}`);
    }

    let satirSayisi = 0;
    for (const tablo of TABLO_SIRASI) {
      const satirlar = tablolar[tablo];
      if (!Array.isArray(satirlar) || satirlar.length === 0) continue;
      const k = kolonlar[tablo];
      const insert = db.prepare(`INSERT INTO ${tablo} (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`);
      for (const satir of satirlar) {
        insert.run(...k.map((ad) => (satir[ad] === undefined ? null : satir[ad])));
        satirSayisi++;
      }
    }

    // Parti icermeyen eski yedeklerde stoklar acilis partisine donusturulur
    partileriEsitle();
    // Iliski butunlugu: kirik baglanti varsa hicbir sey degismeden geri alinir
    const kirik = db.prepare('PRAGMA foreign_key_check').all();
    if (kirik.length) {
      const ornek = [...new Set(kirik.map((r) => `${r.table} → ${r.parent}`))].slice(0, 3).join(', ');
      throw new YedekHatasi(`Yedekte ${kirik.length} kırık kayıt bağlantısı var (${ornek}). Mevcut veri değiştirilmedi.`);
    }
    db.prepare("DELETE FROM ayarlar WHERE anahtar = 'katalog_geri_yukleniyor'").run();
    ayarYaz('katalog_seri', randomUUID());
    db.exec('COMMIT');
    db.exec('PRAGMA foreign_keys = ON');
    return { satir_sayisi: satirSayisi, eksik_tablolar: eksik, yok_sayilan_tablolar: bilinmeyen };
  } catch (err) {
    db.exec('ROLLBACK');
    db.exec('PRAGMA foreign_keys = ON');
    throw err;
  }
}

const yerelYedekSifresi = () => process.env.ECZAM_YEDEK_SIFRESI || '';
const yerelYedekSifreliMi = () => Boolean(yerelYedekSifresi());
function yerelYedekOku(yol) {
  return JSON.parse(require('./bulutYedek').yedegiAc(fs.readFileSync(yol), yerelYedekSifresi()));
}

// Sadece sema kopyalanir. Geri yukleme gecici veritabani baglaminda calisir.
function yedegiDogrula(dosya) {
  const yol = yedekDosyaYolu(dosya);
  if (!yol) throw new YedekHatasi('Yedek bulunamadı');
  let tablolar;
  try {
    const veri = yerelYedekOku(yol);
    tablolar = veri.tablolar;
    require('./belgeDosyalari').yuklemeyeHazirla(tablolar, veri.belge_dosyalari);
  } catch (err) {
    throw new YedekHatasi(err.kullanici ? err.message : 'Yedek dosyası okunamadı veya içeriği bozuk.');
