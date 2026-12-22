// Ornek (demo) veri: ilk kurulumda bos veritabanina yazilan sube, kullanici, urun ve musteri kayitlari ile
// eski kurulumlardaki ornek kayitlarin sonradan eklenen alanlarini dolduran yardimcilar.
// db.js semayi kurduktan sonra bir kez cagirir; dongusel require olmasin diye baglanti disaridan verilir.
let db;
let ayarOku;
let ayarYaz;
let hashPassword;

// Ilk kurulumda acilan hesaplar; ilk giriste sifre degistirmek zorunludur (sifre_degistirilmeli = 1)
const VARSAYILAN_KULLANICILAR = [
  { kullaniciAdi: 'admin', sifre: 'admin123', adSoyad: 'Sistem Yöneticisi', rol: 'admin' },
  { kullaniciAdi: 'eczaci', sifre: 'eczaci123', adSoyad: 'Eczacı Kullanıcı', rol: 'eczaci' },
  { kullaniciAdi: 'kasiyer', sifre: 'kasiyer123', adSoyad: 'Kasiyer Kullanıcı', rol: 'kasiyer' }
];

// Ornek katalogdaki ilaclarin etken maddeleri (eski veritabanlari icin de doldurulur)
const ORNEK_ETKEN_MADDELER = {
  '8699504010012': 'parasetamol',
  '8699504010029': 'asetilsalisilik asit',
  '8699504010036': 'amoksisilin, klavulanik asit',
  '8699504010043': 'ibuprofen',
  '8699504010050': 'essitalopram',
  '8699504010067': 'diklofenak',
  '8699504010074': 'asetilsalisilik asit',
  '8699504010081': 'alprazolam',
  '8699504010098': 'hidrotalsit',
  '8699504010104': 'metoprolol'
};
// Ornek katalogdaki kronik kullanim ilaclari: bir kutu kac gun yeter
const ORNEK_KUTU_GUNLERI = {
  '8699504010029': 30,
  '8699504010050': 28,
  '8699504010074': 30,
  '8699504010104': 28,
  '8699546352071': 30,
  '8681234560017': 60
};

// Ornek katalog: Xanax (alprazolam) Turkiye'de yesil receteyle satilir
function ornekReceteTurleriniDoldur() {
  db.prepare("UPDATE ilaclar SET recete_turu = 'yesil' WHERE barkod = '8699504010081' AND recete_turu IS NULL").run();
}

function ornekKutuGunleriniDoldur() {
  const guncelle = db.prepare('UPDATE ilaclar SET kutu_gun = ? WHERE barkod = ? AND kutu_gun IS NULL');
  for (const [barkod, gun] of Object.entries(ORNEK_KUTU_GUNLERI)) guncelle.run(gun, barkod);
}

function ornekEtkenMaddeleriDoldur() {
  const guncelle = db.prepare('UPDATE ilaclar SET etken_madde = ? WHERE barkod = ? AND etken_madde IS NULL');
  for (const [barkod, madde] of Object.entries(ORNEK_ETKEN_MADDELER)) guncelle.run(madde, barkod);
}

// Eski kurulumlardaki ASCII demo metinlerini Turkce karakterli hallerine cevirir.
// Yalnizca demo verisiyle birebir ayni kalmis alanlar degisir; kullanicinin
// duzenledigi kayitlara dokunulmaz.
const DEMO_METIN_DUZELTMELERI = [
  ['subeler', 'ad'], ['subeler', 'adres'], ['kullanicilar', 'ad_soyad'], ['ilaclar', 'ad'], ['ilaclar', 'kategori'],
  ['musteriler', 'ad_soyad'], ['musteriler', 'adres'], ['tedarikciler', 'firma_adi'], ['tedarikciler', 'yetkili'],
  ['kampanyalar', 'hedef_deger']
];
const DEMO_METINLER = [
  ['Ataturk Mah. Cumhuriyet Cad. No:1, Istanbul', 'Atatürk Mah. Cumhuriyet Cad. No:1, İstanbul'],
  ['Kadikoy Subesi', 'Kadıköy Şubesi'],
  ['Bagdat Cad. No:45, Istanbul', 'Bağdat Cad. No:45, İstanbul'],
  ['Sistem Yoneticisi', 'Sistem Yöneticisi'],
  ['Eczaci Kullanici', 'Eczacı Kullanıcı'],
  ['Kasiyer Kullanici', 'Kasiyer Kullanıcı'],
  ['Agri Kesici', 'Ağrı Kesici'],
  ['Mide Bagirsak', 'Mide Bağırsak'],
  ['Cilt Bakim', 'Cilt Bakım'],
  ['Olcum Cihazi', 'Ölçüm Cihazı'],
  ['Omega-3 Balik Yagi 60 Kapsul', 'Omega-3 Balık Yağı 60 Kapsül'],
  ['Cerrahi Maske 50li', "Cerrahi Maske 50'li"],
  ['Ahmet Yilmaz', 'Ahmet Yılmaz'],
  ['Ataturk Mah. No:5, Istanbul', 'Atatürk Mah. No:5, İstanbul'],
  ['Ayse Kaya', 'Ayşe Kaya'],
  ['Hedef Ilac Dagitim', 'Hedef İlaç Dağıtım'],
  ['Selcuk Ecza Deposu', 'Selçuk Ecza Deposu'],
  ['Fatma Sahin', 'Fatma Şahin']
];
function demoMetinleriniDuzelt() {
  const degerler = DEMO_METINLER.flatMap(([eski, yeni]) => [eski, yeni]);
  const eskiler = DEMO_METINLER.map(([eski]) => eski);
  const whenSql = DEMO_METINLER.map(() => 'WHEN ? THEN ?').join(' ');
  const inSql = DEMO_METINLER.map(() => '?').join(', ');
  for (const [tablo, alan] of DEMO_METIN_DUZELTMELERI) {
    db.prepare(`UPDATE ${tablo} SET ${alan} = CASE ${alan} ${whenSql} ELSE ${alan} END WHERE ${alan} IN (${inSql})`)
      .run(...degerler, ...eskiler);
  }
}

// Demo ilaclarina ornek gebelik/yas uyarisi ve raf konumu (yalnizca bos alanlar)
const ORNEK_GUVENLIK = {
  'Voltaren Emulgel 50g': ['dikkat', 14, 1, 'B2'],
  'Nurofen 400mg 24 Tablet': ['dikkat', 12, 1, 'A2'],
  'Aspirin 100mg 30 Tablet': ['dikkat', 16, 0, 'A1'],
  'Xanax 0.5mg 30 Tablet': ['kontrendike', 18, 1, 'Kasa (kilitli)'],
  'Cipralex 10mg 28 Tablet': ['dikkat', 18, 0, 'C1'],
  'Augmentin BID 1000mg 14 Tablet': [null, 12, 0, 'C3'],
  'Parol 500mg 20 Tablet': [null, 12, 0, 'A1'],
  'Coraspin 100mg 30 Tablet': ['dikkat', 16, 0, 'A3'],
  'Beloc Zok 50mg 28 Tablet': ['dikkat', 18, 0, 'D1'],
  'Talcid 500mg 20 Tablet': [null, 12, 0, 'B1']
};
function ornekGuvenlikBilgileriniDoldur() {
  if (ayarOku('ornek_guvenlik_dolduruldu')) return;
  const guncelle = db.prepare(
    `UPDATE ilaclar SET gebelik_uyari = COALESCE(gebelik_uyari, ?), min_yas = COALESCE(min_yas, ?),
       yasli_uyari = CASE WHEN yasli_uyari = 0 THEN ? ELSE yasli_uyari END, raf_konumu = COALESCE(raf_konumu, ?)
     WHERE ad = ?`
  );
  // Kasada hizli tus olarak en cok satilan demo urunleri
  const hizliTus = db.prepare('UPDATE ilaclar SET hizli_tus = 1 WHERE ad = ?');
  for (const ad of ['Parol 500mg 20 Tablet', 'Aspirin 100mg 30 Tablet', 'Nurofen 400mg 24 Tablet', "Cerrahi Maske 50'li", 'Talcid 500mg 20 Tablet', 'Supradyn Energy 30 Tablet']) {
    hizliTus.run(ad);
  }
  for (const [ad, [gebelik, minYas, yasli, raf]] of Object.entries(ORNEK_GUVENLIK)) guncelle.run(gebelik, minYas, yasli, raf, ad);
  ayarYaz('ornek_guvenlik_dolduruldu', '1');
}

// Ornek urunler. SKT sutunu kurulum gununden sonraki gun sayisidir (sabit tarih zamanla "miadi gecmis" gorunurdu)
const ORNEK_ILACLAR = [
  ['Parol 500mg 20 Tablet', '8699504010012', 'Ağrı Kesici', 'Atabay', 0, 20, 15.5, 24.9, 365, [120, 60]],
  ['Aspirin 100mg 30 Tablet', '8699504010029', 'Ağrı Kesici', 'Bayer', 0, 15, 22.0, 35.5, 259, [80, 40]],
  ['Augmentin BID 1000mg 14 Tablet', '8699504010036', 'Antibiyotik', 'GSK', 1, 10, 65.0, 98.75, 80, [40, 15]],
  ['Nurofen 400mg 24 Tablet', '8699504010043', 'Ağrı Kesici', 'Reckitt', 0, 15, 28.0, 42.0, 315, [60, 25]],
  ['Cipralex 10mg 28 Tablet', '8699504010050', 'Psikiyatrik', 'Lundbeck', 1, 8, 110.0, 165.0, 213, [25, 10]],
  ['Voltaren Emulgel 50g', '8699504010067', 'Ağrı Kesici', 'Novartis', 0, 10, 48.0, 72.5, 457, [45, 20]],
  ['Coraspin 100mg 30 Tablet', '8699504010074', 'Kalp Damar', 'Bayer', 0, 20, 18.0, 27.9, 299, [90, 30]],
  ['Xanax 0.5mg 30 Tablet', '8699504010081', 'Psikiyatrik', 'Pfizer', 1, 5, 32.0, 49.0, 157, [15, 5]],
  ['Talcid 500mg 20 Tablet', '8699504010098', 'Mide Bağırsak', 'Bayer', 0, 12, 20.0, 31.0, 350, [55, 20]],
  ['Beloc Zok 50mg 28 Tablet', '8699504010104', 'Kalp Damar', 'AstraZeneca', 1, 10, 25.0, 38.5, 214, [8, 3]]
];
const ORNEK_ILAC_DISI = [
  ['La Roche-Posay Effaclar Jel 200ml', '3337875545723', 'Cilt Bakım', 'La Roche-Posay', 'dermokozmetik', 5, 310.0, 449.0, 671, [12, 6]],
  ['Bioderma Sensibio H2O 250ml', '3401345935571', 'Cilt Bakım', 'Bioderma', 'dermokozmetik', 5, 260.0, 379.0, 610, [10, 4]],
  ['Supradyn Energy 30 Tablet', '8699546352071', 'Vitamin', 'Bayer', 'takviye', 6, 140.0, 219.0, 518, [18, 8]],
  ['Omega-3 Balık Yağı 60 Kapsül', '8681234560017', 'Vitamin', 'Solgar', 'takviye', 6, 190.0, 289.0, 426, [9, 4]],
  ['Omron M3 Tansiyon Aleti', '4015672105911', 'Ölçüm Cihazı', 'Omron', 'medikal', 2, 1350.0, 1890.0, null, [4, 2]],
  ["Cerrahi Maske 50'li", '8682345670019', 'Koruyucu', 'Medikal Tekstil', 'medikal', 10, 45.0, 79.0, 1037, [40, 20]]
];
const ORNEK_SUBELER = [
  ['Merkez Eczane', 'Atatürk Mah. Cumhuriyet Cad. No:1, İstanbul', '02121234567'],
  ['Kadıköy Şubesi', 'Bağdat Cad. No:45, İstanbul', '02167654321']
];
// ad_soyad, telefon, email, tc_no, adres
const ORNEK_MUSTERILER = [
  ['Ahmet Yılmaz', '05551112233', 'ahmet.yilmaz@example.com', '12345678901', 'Atatürk Mah. No:5, İstanbul'],
  ['Ayşe Kaya', '05339876543', 'ayse.kaya@example.com', '98765432109', 'Cumhuriyet Cad. No:12, Ankara']
];
// firma_adi, yetkili, telefon, email
const ORNEK_TEDARIKCILER = [
  ['Hedef İlaç Dağıtım', 'Mehmet Demir', '02123334455', 'info@hedefilac.com'],
  ['Selçuk Ecza Deposu', 'Fatma Şahin', '02163332211', 'satis@selcukecza.com']
];

// Gercek kurulum (kurulum sihirbazi surum.json yazar, Windows baslaticisi ECZAM_ORNEK_VERI=0 verir) bos baslar:
// tek sube ve varsayilan kullanicilar. Demo sunucusu, gelistirme ve testler ornek veriyle acilir.
function ornekVeriIstenirMi(env = process.env, kurulum = () => require('./surum').kurulumBilgisi()) {
  if (env.ECZAM_DEMO === '1' || env.ECZAM_ORNEK_VERI === '1') return true;
  if (env.ECZAM_ORNEK_VERI === '0') return false;
  return kurulum()?.kurulum !== 'sihirbaz';
}

function seedIfEmpty(ornek) {
  const subeCount = db.prepare('SELECT COUNT(*) AS c FROM subeler').get().c;
  if (subeCount === 0) {
    const ekle = db.prepare('INSERT INTO subeler (ad, adres, telefon) VALUES (?, ?, ?)');
    if (ornek) for (const sube of ORNEK_SUBELER) ekle.run(...sube);
    else ekle.run('Merkez Eczane', null, null);
  }

  const kullaniciCount = db.prepare('SELECT COUNT(*) AS c FROM kullanicilar').get().c;
  if (kullaniciCount === 0) {
    const merkezId = db.prepare('SELECT id FROM subeler ORDER BY id LIMIT 1').get().id;
    const ekle = db.prepare(
      `INSERT INTO kullanicilar (kullanici_adi, sifre_hash, sifre_salt, ad_soyad, rol, sube_id, sifre_degistirilmeli)
       VALUES (?, ?, ?, ?, ?, ?, 1)`
    );
    for (const { kullaniciAdi, sifre, adSoyad, rol } of VARSAYILAN_KULLANICILAR) {
      const { hash, salt } = hashPassword(sifre);
      ekle.run(kullaniciAdi, hash, salt, adSoyad, rol, merkezId);
    }
  }

  // Gercek kurulumda hicbir zaman; ornekleri kaldirilmis veritabaninda da yeniden eklenmez
  if (!ornek || ayarOku('ornek_veri_kaldirildi')) return;

  const ilacCount = db.prepare('SELECT COUNT(*) AS c FROM ilaclar').get().c;
  if (ilacCount === 0) {
    const subeler = db.prepare('SELECT id FROM subeler ORDER BY id').all();
    const insertIlac = db.prepare(`
      INSERT INTO ilaclar (ad, barkod, kategori, uretici, receteli, kritik_stok, alis_fiyati, satis_fiyati, skt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertStok = db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)');

    const ornekSkt = (gun) => (gun === null ? null : new Date(Date.now() + 3 * 3600000 + gun * 86400000).toISOString().slice(0, 10));
    for (const [ad, barkod, kategori, uretici, receteli, kritikStok, alis, satis, skt, stoklar] of ORNEK_ILACLAR) {
      const info = insertIlac.run(ad, barkod, kategori, uretici, receteli, kritikStok, alis, satis, ornekSkt(skt));
      subeler.forEach((sube, idx) => {
        insertStok.run(info.lastInsertRowid, sube.id, stoklar[idx] ?? 0);
      });
    }

    // Eczanelerde ilac disi urunler de satilir; ornek veriler
    const insertUrun = db.prepare(`
      INSERT INTO ilaclar (ad, barkod, kategori, uretici, receteli, kritik_stok, alis_fiyati, satis_fiyati, skt, urun_tipi)
      VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
    `);
    for (const [ad, barkod, kategori, uretici, tip, kritikStok, alis, satis, skt, stoklar] of ORNEK_ILAC_DISI) {
      const info = insertUrun.run(ad, barkod, kategori, uretici, kritikStok, alis, satis, ornekSkt(skt), tip);
      subeler.forEach((sube, idx) => {
        insertStok.run(info.lastInsertRowid, sube.id, stoklar[idx] ?? 0);
      });
    }
  }

  const musteriCount = db.prepare('SELECT COUNT(*) AS c FROM musteriler').get().c;
  if (musteriCount === 0) {
    const ekle = db.prepare('INSERT INTO musteriler (ad_soyad, telefon, email, tc_no, adres) VALUES (?, ?, ?, ?, ?)');
    for (const musteri of ORNEK_MUSTERILER) ekle.run(...musteri);
  }

  const tedarikciCount = db.prepare('SELECT COUNT(*) AS c FROM tedarikciler').get().c;
  if (tedarikciCount === 0) {
    const ekle = db.prepare('INSERT INTO tedarikciler (firma_adi, yetkili, telefon, email) VALUES (?, ?, ?, ?)');
    for (const tedarikci of ORNEK_TEDARIKCILER) ekle.run(...tedarikci);
  }
}

function baglamiAyarla(baglam) {
  ({ db, ayarOku, ayarYaz, hashPassword } = baglam);
}

function ornekVeriyiYukle(baglam) {
  baglamiAyarla(baglam);
  const yeniKurulum = db.prepare('SELECT COUNT(*) AS c FROM subeler').get().c === 0;
  seedIfEmpty(ornekVeriIstenirMi());
  ornekEtkenMaddeleriDoldur();
  ornekKutuGunleriniDoldur();
  ornekReceteTurleriniDoldur();
  if (!ayarOku('demo_metin_duzeltildi')) {
    if (!yeniKurulum) demoMetinleriniDuzelt();
    ayarYaz('demo_metin_duzeltildi', '1');
  }
  ornekGuvenlikBilgileriniDoldur();
}

module.exports = {
  VARSAYILAN_KULLANICILAR, baglamiAyarla, ornekVeriyiYukle, demoMetinleriniDuzelt, ornekVeriIstenirMi,
  ORNEK_SUBELER, ORNEK_ILACLAR, ORNEK_ILAC_DISI, ORNEK_MUSTERILER, ORNEK_TEDARIKCILER,
  ORNEK_ETKEN_MADDELER, ORNEK_KUTU_GUNLERI, ORNEK_GUVENLIK
};
