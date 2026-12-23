// Eski kurulumlara yazilmis ornek kayitlarin (ornekVeri.js) kaldirilmasi.
// Bir kayit yalnizca HIC dokunulmamissa silinir: butun alanlari ilk yazildigi gibi, stogu ayni ve
// veritabaninin hicbir yerinde (kimlik, barkod, ad, TC ya da JSON icinde) ona baglanan kayit yok.
// Supheli her durumda kayit kalir ve nedeni gosterilir.
const { createHash } = require('node:crypto');
const { db } = require('./db');
const O = require('./ornekVeri');

// Eski surumler ornek urunlere sabit SKT yaziyordu
const ESKI_SKT = {
  '8699504010012': '2027-03-01', '8699504010029': '2026-11-15', '8699504010036': '2026-05-20', '8699504010043': '2027-01-10',
  '8699504010050': '2026-09-30', '8699504010067': '2027-06-01', '8699504010074': '2026-12-25', '8699504010081': '2026-08-05',
  '8699504010098': '2027-02-14', '8699504010104': '2026-10-01', '3337875545723': '2028-01-01', '3401345935571': '2027-11-01',
  '8699546352071': '2027-08-01', '8681234560017': '2027-05-01', '8682345670019': '2029-01-01'
};
const HIZLI_TUSLAR = new Set(['Parol 500mg 20 Tablet', 'Aspirin 100mg 30 Tablet', 'Nurofen 400mg 24 Tablet', "Cerrahi Maske 50'li", 'Talcid 500mg 20 Tablet', 'Supradyn Energy 30 Tablet']);

function ornekUrunler() {
  const urun = (ad, barkod, kategori, uretici, receteli, kritik_stok, alis_fiyati, satis_fiyati, gun, urun_tipi, stoklar) => {
    const [gebelik_uyari = null, min_yas = null, yasli_uyari = 0, raf_konumu = null] = O.ORNEK_GUVENLIK[ad] || [];
    return {
      gun, stoklar,
      alanlar: {
        ad, barkod, kategori, uretici, receteli, kritik_stok, alis_fiyati, satis_fiyati, urun_tipi,
        etken_madde: O.ORNEK_ETKEN_MADDELER[barkod] || null, kutu_gun: O.ORNEK_KUTU_GUNLERI[barkod] || null,
        recete_turu: barkod === '8699504010081' ? 'yesil' : null,
        gebelik_uyari, min_yas, yasli_uyari, raf_konumu, hizli_tus: HIZLI_TUSLAR.has(ad) ? 1 : 0
      }
    };
  };
  return [
    ...O.ORNEK_ILACLAR.map(([ad, barkod, kategori, uretici, receteli, kritik, alis, satis, gun, stoklar]) =>
      urun(ad, barkod, kategori, uretici, receteli, kritik, alis, satis, gun, 'ilac', stoklar)),
    ...O.ORNEK_ILAC_DISI.map(([ad, barkod, kategori, uretici, tip, kritik, alis, satis, gun, stoklar]) =>
      urun(ad, barkod, kategori, uretici, 0, kritik, alis, satis, gun, tip, stoklar))
  ];
}

const tirnak = (ad) => `"${ad.replace(/"/g, '""')}"`;

// Basvuru listeleri, turetilmis dizinler ve oturumlar "kayitta kullanilmis" sayilmaz
const TARAMA_DISI = /^(sqlite_|ilac_arama_fts|katalog_degisiklikleri$|titck_|sgk_ek|oturumlar$|alis_rapor_|fatura_bildirimleri$)/;

function sema() {
  return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
    .map((t) => t.name)
    .filter((ad) => !TARAMA_DISI.test(ad))
    .map((ad) => ({
      ad,
      sutunlar: db.prepare(`PRAGMA table_info(${tirnak(ad)})`).all().map((s) => s.name),
      yabancilar: db.prepare(`PRAGMA foreign_key_list(${tirnak(ad)})`).all()
    }));
}

const NEDENLER = [
  [/^gecmis_satis/, 'eski programın satış geçmişinde geçiyor'],
  [/^satis/, 'satışta kullanılmış'],
  [/^cari_|^odeme_planlari/, 'veresiye / borç kaydı var'],
  [/^stok_hareket|^ilac_partileri/, 'stok hareketi ya da parti kaydı var'],
  [/^faturalar|^fatura_|^e_arsiv/, 'faturada geçiyor'],
  [/^mal_kabul/, 'mal kabulde geçiyor'],
  [/^siparis/, 'siparişte geçiyor'],
  [/^sayim/, 'sayımda geçiyor'],
  [/^recete|^medula|^hasta_|^ilac_takip|^ilac_hatirlat/, 'reçete ya da hasta takip kaydı var'],
  [/^tedarikci_hareket|^tedarik_/, 'depo hesap hareketi ya da kampanyası var'],
  [/^kullanicilar/, 'bu şubeye bağlı kullanıcı var'],
  [/^ilac_stok/, 'bu şubede stok var']
];
const nedenMetni = (tablo) => NEDENLER.find(([desen]) => desen.test(tablo))?.[1] || `başka bir kayıtta kullanılmış (${tablo.replace(/_/g, ' ')})`;

const HEDEFLER = {
  ilaclar: { sutun: /(^|_)(ilac|urun)_id$/, anahtarlar: ['ilac_id', 'ilacId', 'urun_id'], atla: ['ilaclar', 'ilac_stok', 'ilac_partileri', 'urun_rehberi'] },
  musteriler: { sutun: /(^|_)musteri_id$/, anahtarlar: ['musteri_id', 'musteriId'], atla: ['musteriler'] },
  tedarikciler: { sutun: /(^|_)tedarikci_id$/, anahtarlar: ['tedarikci_id', 'tedarikciId'], atla: ['tedarikciler'] },
  subeler: { sutun: /(^|_)sube_id$/, anahtarlar: ['sube_id'], atla: ['subeler', 'ilac_stok', 'ilac_partileri'] }
};
const JSON_SUTUNU = /^(veri|kalemler|sepet|.*_verisi|.*_json)$/;

// Kayda baglanan ilk tabloyu dondurur; yoksa null. metinler: [sutun deseni, deger] ciftleri (barkod, TC, ad)
function baglanti(tablolar, hedef, id, metinler = []) {
  const { sutun, anahtarlar, atla } = HEDEFLER[hedef];
  for (const t of tablolar) {
    if (atla.includes(t.ad)) continue;
    const bagli = new Set([
      ...t.yabancilar.filter((f) => f.table === hedef).map((f) => f.from),
      ...t.sutunlar.filter((s) => sutun.test(s))
    ]);
    for (const s of bagli) {
      if (db.prepare(`SELECT 1 FROM ${tirnak(t.ad)} WHERE ${tirnak(s)} = ? LIMIT 1`).get(id)) return t.ad;
    }
    for (const [desen, deger] of metinler) {
      for (const s of t.sutunlar.filter((x) => desen.test(x))) {
        if (db.prepare(`SELECT 1 FROM ${tirnak(t.ad)} WHERE ${tirnak(s)} = ? LIMIT 1`).get(deger)) return t.ad;
      }
    }
    // Sube icin JSON taramasi yapilmaz: her kayit zaten sube_id sutunu tasir
    if (hedef === 'subeler' || t.ad === 'islem_kayitlari') continue;
    for (const s of t.sutunlar.filter((x) => JSON_SUTUNU.test(x))) {
      const bulundu = db.prepare(
        `SELECT 1 FROM ${tirnak(t.ad)} AS k,
           json_tree(CASE WHEN typeof(k.${tirnak(s)}) = 'text' AND json_valid(k.${tirnak(s)}) THEN k.${tirnak(s)} ELSE '{}' END) AS j
         WHERE j.key IN (${anahtarlar.map(() => '?').join(', ')}) AND CAST(j.value AS INTEGER) = ? LIMIT 1`
      ).get(...anahtarlar, id);
      if (bulundu) return t.ad;
    }
  }
  return null;
}

// Verilmeyen her sutun semadaki varsayilaninda (ya da bos) kalmis olmali
function degisenAlanVarMi(tablo, satir, beklenen, haric) {
  const sutunlar = db.prepare(`PRAGMA table_info(${tirnak(tablo)})`).all();
  return sutunlar.some(({ name, dflt_value }) => {
    if (haric.includes(name)) return false;
    let olmasiGereken = beklenen[name];
    if (olmasiGereken === undefined) {
      olmasiGereken = dflt_value === null ? null : db.prepare(`SELECT ${dflt_value} AS d`).get().d;
    }
    return (satir[name] ?? null) !== olmasiGereken && !(olmasiGereken === null && satir[name] === '');
  });
}

function sktOrnekMi(urun, satir) {
  if (urun.gun === null) return satir.skt === null;
  if (satir.skt === ESKI_SKT[satir.barkod]) return true;
  const kayit = Date.parse(`${satir.olusturma_tarihi.replace(' ', 'T')}Z`) + 3 * 3600000;
  const fark = Math.round((Date.parse(satir.skt) - Date.parse(new Date(kayit).toISOString().slice(0, 10))) / 86400000);
  return Math.abs(fark - urun.gun) <= 1;
}

function urunNedeni(tablolar, urun, satir) {
  if (degisenAlanVarMi('ilaclar', satir, urun.alanlar, ['id', 'skt', 'olusturma_tarihi', 'arama_metni', 'guncelleme']) || !sktOrnekMi(urun, satir)) {
    return 'bilgileri (ad, fiyat, SKT vb.) değiştirilmiş';
  }
  const stoklar = db.prepare('SELECT sube_id, stok FROM ilac_stok WHERE ilac_id = ?').all(satir.id);
  // Ornek stok ilk iki subeye yazilmisti; sonradan acilan subelerde sifir olmali
  if (stoklar.some((s) => s.stok !== (urun.stoklar[s.sube_id - 1] ?? 0))) return 'stok miktarı değiştirilmiş';
  // Acilista her ornek stok icin bir "acilis" partisi olusur (partiler.js); bunun disindaki parti gercek hareket demektir
  if (db.prepare(`SELECT 1 FROM ilac_partileri WHERE ilac_id = ? AND (kaynak IS NOT 'acilis' OR parti_no IS NOT NULL
      OR miktar != giris_miktari OR skt IS NOT ?) LIMIT 1`).get(satir.id, satir.skt)) {
    return 'stok hareketi ya da parti kaydı var';
  }
  if (db.prepare("SELECT 1 FROM urun_rehberi WHERE ilac_id = ? AND (kaynak != 'ornek' OR guncelleyen_id IS NOT NULL)").get(satir.id)) {
    return 'ürün kullanım bilgisi yazılmış';
  }
  const tablo = baglanti(tablolar, 'ilaclar', satir.id, [[/^barkod$/, satir.barkod]].filter(() => !!satir.barkod));
  if (tablo) return nedenMetni(tablo);
  if (db.prepare("SELECT 1 FROM kampanyalar WHERE hedef_tip = 'urun' AND CAST(hedef_deger AS INTEGER) = ?").get(satir.id)) return 'kampanyada kullanılmış';
  return null;
}

function musteriIncele(tablolar, ornek, satir) {
  const [ad_soyad, telefon, email, tc_no, adres] = ornek;
  if (degisenAlanVarMi('musteriler', satir, { ad_soyad, telefon, email, tc_no, adres }, ['id', 'olusturma_tarihi'])) return 'bilgileri değiştirilmiş';
  const tablo = baglanti(tablolar, 'musteriler', satir.id, [[/^(musteri|hasta)_tc(_no|kn)?$/, tc_no], [/^(musteri|hasta)_(ad|adi|ad_soyad)$/, ad_soyad]]);
  return tablo ? nedenMetni(tablo) : null;
}

function tedarikciIncele(tablolar, ornek, satir) {
  const [firma_adi, yetkili, telefon, email] = ornek;
  if (degisenAlanVarMi('tedarikciler', satir, { firma_adi, yetkili, telefon, email }, ['id', 'olusturma_tarihi'])) return 'bilgileri değiştirilmiş';
  const tablo = baglanti(tablolar, 'tedarikciler', satir.id, [[/^(tedarikci|depo|firma)_(ad|adi)$/, firma_adi]]);
  return tablo ? nedenMetni(tablo) : null;
}

// Silinecek ornek urunlerin stoklari hesaba katilmaz (onlarla birlikte gidecek)
function subeNedeni(tablolar, sube, ornek, kullaniciSubeId, silinecekUrunler) {
  const [ad, adres, telefon] = ornek;
  if (sube.id === kullaniciSubeId) return 'kullandığınız şube (adını ve adresini Şubeler ekranından düzeltebilirsiniz)';
  if (sube.ad !== ad || sube.adres !== adres || sube.telefon !== telefon) return 'bilgileri değiştirilmiş';
  const stok = db.prepare('SELECT ilac_id FROM ilac_stok WHERE sube_id = ? AND stok != 0 UNION SELECT ilac_id FROM ilac_partileri WHERE sube_id = ?').all(sube.id, sube.id);
  if (stok.some((s) => !silinecekUrunler.has(s.ilac_id))) return 'bu şubede stok var';
  const tablo = baglanti(tablolar, 'subeler', sube.id);
  if (tablo) return nedenMetni(tablo);
  // Sube numarasiyla saklanan ayarlar (eczaci bu sube icin bir sey ayarlamis)
  if (db.prepare('SELECT 1 FROM ayarlar WHERE anahtar GLOB ? OR anahtar GLOB ? LIMIT 1').get(`*:${sube.id}`, `*_${sube.id}`)) return 'bu şubeye özel ayar var';
  return null;
}

function incele(kullaniciSubeId) {
  const tablolar = sema();
  const sonuc = { silinecek: { urunler: [], musteriler: [], tedarikciler: [], subeler: [] }, kalan: [] };
  const ekle = (grup, tur, id, ad, neden) => {
    if (neden) sonuc.kalan.push({ tur, ad, neden });
    else sonuc.silinecek[grup].push({ id, ad });
  };

  for (const urun of ornekUrunler()) {
    const { ad, barkod } = urun.alanlar;
    for (const satir of db.prepare('SELECT * FROM ilaclar WHERE barkod = ? OR ad = ?').all(barkod, ad)) {
      ekle('urunler', 'Ürün', satir.id, satir.ad, urunNedeni(tablolar, urun, satir));
    }
  }
  // Ayni adli gercek musteri ornek sayilmaz: ornek TC'si ya da ornek e-postasi gerekir
  for (const ornek of O.ORNEK_MUSTERILER) {
    const [ad, , email, tc] = ornek;
    for (const satir of db.prepare('SELECT * FROM musteriler WHERE tc_no = ? OR (ad_soyad = ? AND email = ?)').all(tc, ad, email)) {
      ekle('musteriler', 'Müşteri', satir.id, satir.ad_soyad, musteriIncele(tablolar, ornek, satir));
    }
  }
  for (const ornek of O.ORNEK_TEDARIKCILER) {
    const [ad, , , email] = ornek;
    for (const satir of db.prepare('SELECT * FROM tedarikciler WHERE firma_adi = ? OR email = ?').all(ad, email)) {
      ekle('tedarikciler', 'Depo', satir.id, satir.firma_adi, tedarikciIncele(tablolar, ornek, satir));
    }
  }
  const silinecekUrunler = new Set(sonuc.silinecek.urunler.map((u) => u.id));
  for (const ornek of O.ORNEK_SUBELER) {
    const [, adres, telefon] = ornek;
    // Bos kurulumun adressiz "Merkez Eczane" subesi ornek degildir
    for (const sube of db.prepare('SELECT * FROM subeler WHERE adres = ? OR telefon = ?').all(adres, telefon)) {
      ekle('subeler', 'Şube', sube.id, sube.ad, subeNedeni(tablolar, sube, ornek, kullaniciSubeId, silinecekUrunler));
    }
  }

  sonuc.sayilar = Object.fromEntries(Object.entries(sonuc.silinecek).map(([grup, liste]) => [grup, liste.length]));
  sonuc.toplam = Object.values(sonuc.sayilar).reduce((a, b) => a + b, 0);
  sonuc.onay = createHash('sha256').update(JSON.stringify(sonuc.silinecek)).digest('hex');
  return sonuc;
}

module.exports = { incele };
