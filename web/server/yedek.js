const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { isMainThread } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const { setImmediate: sonrakiTur } = require('node:timers/promises');
const { SEMA_SURUMU, db, dbContext, aktarimIzleriniTemizle, aktarimGuncelMiSql, ayarOku, ayarYaz, baslangicReceteKurallari, baslangicBasvuru, baslangicCaprazSatis, depoIadeCariBagiKur } = require('./db');
const { yerelGun } = require('./zaman');
const { partileriEsitle } = require('./partiler');
const { listeMi } = require('./yedekAkisi');
const { YedekYazici, eskiGecicileriSil } = require('./yedekYazici');

const TABLO_SIRASI = [
  'subeler',
  'aylik_rapor_gonderimleri',
  // Fatura tablolarından önce: geri yüklemede belge eklerken tetikleyicilerin yazdığı kuyruk satırları çakışmaz.
  'alis_rapor_surumleri',
  'alis_rapor_kuyrugu',
  'kullanicilar',
  'bildirim_cihazlari',
  'mobil_cihazlar',
  'veri_tasima_profilleri',
  'mobil_istekler',
  'ilaclar',
  'katalog_degisiklikleri',
  'musteri_gruplari',
  'musteriler',
  'tedarikciler',
  'ilac_stok',
  'fiyat_gecmisi',
  'stok_hareketleri',
  'satislar',
  'satis_kalemleri',
  'okc_islemleri',
  'sgk_donemleri',
  'medula_receteler',
  'recete_kurallari',
  'recete_kontrolleri',
  'recete_kontrol_notlari',
  'recete_basvuru',
  'capraz_satis_kurallari',
  'sgk_mali_tahsilatlar',
  'its_bildirimleri',
  'its_sabah_ayar',
  'its_sabah_kosular',
  'its_sabah_farklar',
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
  'ilac_takipleri',
  'sayimlar',
  'raf_etiketleri',
  'sayim_cihazlari',
  'sayim_bolumleri',
  'sayim_kalemleri',
  'sayim_okuma_yanitlari',
  'sayim_karekodlari',
  'sayim_barkod_okumalari',
  'sayim_duzeltmeleri',
  'sayim_kontrol_kayitlari',
  'sayim_islem_gecmisi',
  'sayim_baslangic_stoklari',
  'sayim_ikinci_sayimlar',
  'sayim_ikinci_sayim_okumalari',
  'transferler',
  'transfer_kalemleri',
  'transfer_eksikleri',
  'transfer_eksik_cozumleri',
  'transfer_karekodlari',
  'mal_kabulleri',
  'mal_kabul_kalemleri',
  'satis_odemeleri',
  'bekleyen_sepetler',
  'puan_hareketleri',
  'istekler',
  'hasta_istek_baglantilari',
  'hasta_istek_takip',
  'emanetler',
  'emanet_karekodlari',
  'emanet_adimlari',
  'emanet_cikis_partileri',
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
  'fatura_ozgun_belgeleri',
  'fatura_kuyruk_isleri',
  'fatura_kuyruk_gruplari',
  'fatura_kuyruk_belgeleri',
  'fatura_eposta_iletileri',
  'fatura_alan_kaynaklari',
  'fatura_dis_aktarim_onaylari',
  'fatura_okuma_kayitlari',
  'fatura_urun_hafizasi',
  'urun_koli_carpanlari',
  'depo_paket_varsayilanlari',
  'fatura_eslesme_gecmisi',
  'fatura_tedarikci_sablonlari',
  'fatura_ogrenme_depolari',
  'fatura_ogrenme_kurallari',
  'fatura_ogrenme_yedegi',
  'fatura_yz_kullanimi',
  'tedarik_kampanyalari',
  'tedarik_kampanya_urunleri',
  'urun_rehberi',
  'duyurular',
  'hediye_cekleri',
  'hediye_ceki_hareketleri',
  'sigorta_kurumlari',
  'sigorta_tahsilatlari',
  'banka_hesaplari',
  'banka_hareketleri',
  // SGK alacak defteri: fatura, kesinti, ödeme ve dağıtım birlikte taşınır
  'sgk_faturalari',
  'sgk_fatura_gecmisi',
  'sgk_fatura_receteleri',
  'sgk_kesintileri',
  'sgk_odemeleri',
  'sgk_odeme_dagitimlari',
  'sgk_emekli_katilim',
  'sgk_sayfa_eslemeleri',
  'sgk_recete_gruplari',
  'uts_bildirimleri',
  'odeme_planlari',
  'odeme_plani_taksitleri',
  'veri_aktarimlari',
  'veri_aktarim_kayitlari',
  'gecmis_satis_aktarimlari',
  'gecmis_satislar',
  'fatura_bildirimleri',
  'fatura_bildirim_okunmalari',
];

// Yedege giren ayarlar: yalnizca isletme tercihleri. Oturum anahtari, ekran anahtarlari, baglanti
// sifreleri ve gecici durum kayitlari bilerek disarida kalir.
const YEDEKLENEN_AYARLAR = ['isletme_ayarlari', 'sadakat_ayarlari', 'kvkk_saklama_yili', 'yonetici_iki_adim_zorunlu', 'https_yonlendirme', 'e_arsiv', 'recete_kontrol_ayar', 'doviz_kurlari', 'donem_kilidi', 'yedek_belgeler_dahil', 'bulut_yedek', 'gun_sonu_eposta'];

function yedekAyarAnahtarlari() {
  return YEDEKLENEN_AYARLAR.concat(db.prepare('SELECT id FROM subeler').all()
    .flatMap(({ id }) => [`kamu:medula:${id}`, `kamu:its:${id}`, `mal_kabul_skt_ay:${id}`, `sgk_alacak:${id}`]));
}

function tasinabilirAyar(anahtar, deger, geriAliniyor = false) {
  if (typeof deger !== 'string' || deger.length > 20000) return null;
  const { nesneOku } = require('./ayarJson');
  if (anahtar === 'bulut_yedek') {
    const { sakla } = nesneOku(deger);
    if (!Number.isInteger(sakla) || sakla < 1 || sakla > 3650) return null;
    const yerel = geriAliniyor ? nesneOku(ayarOku(anahtar)) : {};
    return JSON.stringify({ ...yerel, sakla });
  }
  if (anahtar === 'gun_sonu_eposta') {
    const { adres, saat } = nesneOku(deger);
    return JSON.stringify({ aktif: false, adres: typeof adres === 'string' ? adres : '',
      saat: typeof saat === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(saat) ? saat : '21:00' });
  }
  if (anahtar.startsWith('kamu:medula:')) {
    const a = nesneOku(deger);
    return JSON.stringify({ mod: a.mod === 'deneme' ? 'deneme' : 'kapali',
      eczane_kodu: typeof a.eczane_kodu === 'string' && /^\d{1,8}$/.test(a.eczane_kodu) ? a.eczane_kodu : '',
      otomatik: a.otomatik === true });
  }
  if (anahtar.startsWith('kamu:its:')) {
    const a = nesneOku(deger);
    const { SERVISLER, itsAdresiUygun } = require('./kamu/its');
    const gln = (v) => typeof v === 'string' && /^\d{13}$/.test(v) ? v : '';
    const adresler = {};
    for (const tip of Object.keys(SERVISLER)) {
      const adres = a.adresler?.[tip];
      if (typeof adres === 'string' && !/[?#]/.test(adres) && itsAdresiUygun(adres)) adresler[tip] = adres;
    }
    const bildirimler = Object.fromEntries(['alim', 'satis', 'satis_iptal']
      .filter((tip) => typeof a.bildirimler?.[tip] === 'boolean').map((tip) => [tip, a.bildirimler[tip]]));
    return JSON.stringify({ mod: a.mod === 'deneme' ? 'deneme' : 'kapali', gln: gln(a.gln),
      elden_gln: gln(a.elden_gln), adresler, bildirimler });
  }
  return deger;
}

function ayarlariYedekle() {
  const ayarlar = {};
  for (const anahtar of yedekAyarAnahtarlari()) {
    const deger = tasinabilirAyar(anahtar, ayarOku(anahtar));
    if (deger != null) ayarlar[anahtar] = deger;
  }
  return ayarlar;
}

const DOSYA_DESENI = /^eczanem-otomatik-\d{4}-\d{2}-\d{2}-\d{6}(?:-\d{3})?\.(?:json|eczam)$/;
const GECICI_DESENI = /^eczanem-otomatik-.*\.tmp$/;
const GUN_MS = 24 * 60 * 60 * 1000;
// Büyük eczanenin yedeği yavaş diskte ağır işlerin 5 dakikalık sınırını aşabilir
const YEDEK_SURESI_MS = 60 * 60 * 1000;

// Her kurulumun yedeginde cekirdek tablolar bulunur. Bos bir katalog da gecerlidir.
const ZORUNLU_TABLOLAR = ['subeler', 'kullanicilar', 'ilaclar'];
class YedekHatasi extends Error {}

const YEDEK_SURUMU = 2;
// Daha yeni programın yedeği bu sürümde eksik yüklenirdi. Eski yedeklerde sema_surumu yoktur.
// Eski sürümün yedeğinde sonradan eklenen tablolar yoktur; eksik tablo yalnız aynı şemanın yedeğinde hatadır.
const guncelSemaMi = (veri) => veri?.sema_surumu === SEMA_SURUMU;

function yedekSurumuDenetle(veri) {
  if (Number(veri?.yedek_surumu) > YEDEK_SURUMU || Number(veri?.sema_surumu) > SEMA_SURUMU) {
    throw new YedekHatasi('Bu yedek daha yeni bir Eczam sürümüyle alınmış. Önce bu bilgisayardaki Eczam’ı güncelleyin, sonra yeniden deneyin.');
  }
}

// Yedegi mevcut veriye DOKUNMADAN dogrular. Hata varsa YedekHatasi firlatir.
function yedekDogrula(tablolar) {
  if (!tablolar || typeof tablolar !== 'object' || Array.isArray(tablolar)) throw new YedekHatasi('Geçersiz yedek dosyası');
  for (const t of ZORUNLU_TABLOLAR) {
    if (!listeMi(tablolar[t])) throw new YedekHatasi(`Yedekte "${t}" tablosu eksik; bu dosya geri yüklenemez.`);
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
    if (!listeMi(satirlar)) throw new YedekHatasi(`"${tablo}" tablosu bozuk (liste değil).`);
    const gecerli = new Set(db.prepare(`PRAGMA table_info(${tablo})`).all().map((k) => k.name));
    const kullanilan = new Set();
    // Dosyadan parça parça okunan tabloda satırlar okunurken denetlenmiş, sütun adları toplanmıştır.
    const adlar = Array.isArray(satirlar) ? null : satirlar.kolonlar;
    for (const satir of adlar ? [Object.fromEntries(adlar.map((k) => [k, null]))] : satirlar) {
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

function geriYukle(tablolar, ayarlar) {
  const { eksik, bilinmeyen, kolonlar } = yedekDogrula(tablolar);
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  // Gölge satış özeti satır satır izlenmez; aynı işlemde ham defterden baştan doldurulur.
  const satisOzetiniKur = require('./satisOzeti').askiyaAl(db);
  try {
    ayarYaz('katalog_geri_yukleniyor', '1');
    for (const tablo of [...TABLO_SIRASI].reverse()) {
      db.exec(`DELETE FROM ${tablo}`);
    }

    let satirSayisi = 0;
    for (const tablo of TABLO_SIRASI) {
      const satirlar = tablolar[tablo];
      if (!listeMi(satirlar) || satirlar.length === 0) continue;
      const k = kolonlar[tablo];
      // Sütun adı SQL sözcüğü olabilir (musteri_gruplari.limit): tırnaksız yazılırsa ortak hesap içeren yedek geri yüklenemez
      const insert = db.prepare(`INSERT INTO ${tablo} (${k.map((ad) => `"${ad}"`).join(', ')}) VALUES (${k.map(() => '?').join(', ')})`);
      for (const satir of satirlar) {
        insert.run(...k.map((ad) => (satir[ad] === undefined ? null : satir[ad])));
        satirSayisi++;
      }
    }

    aktarimIzleriniTemizle();
    // Parti icermeyen eski yedeklerde stoklar acilis partisine donusturulur; mal kabul satirinin parti bagi bosalir
    if (!listeMi(tablolar.ilac_partileri)) db.exec('UPDATE mal_kabul_kalemleri SET parti_id = NULL');
    partileriEsitle();
    depoIadeCariBagiKur();
    // Recete kontrol kurallari olmayan eski yedeklerde hazir kurallar yeniden eklenir
    baslangicReceteKurallari();
    baslangicBasvuru();
    baslangicCaprazSatis();
    // Iliski butunlugu: kirik baglanti varsa hicbir sey degismeden geri alinir
    const kirik = db.prepare('PRAGMA foreign_key_check').all();
    if (kirik.length) {
      const ornek = [...new Set(kirik.map((r) => `${r.table} → ${r.parent}`))].slice(0, 3).join(', ');
      throw new YedekHatasi(`Yedekte ${kirik.length} kırık kayıt bağlantısı var (${ornek}). Mevcut veri değiştirilmedi.`);
    }
    // Medula'nin gun gun alinma kaydi ve bekleyen kopru sayfalari eski veriye aittir: kalirsa yedekten sonraki gunler alinmis sanilir
    db.prepare("DELETE FROM ayarlar WHERE anahtar GLOB 'kamu:medula-[dghist]*:*' OR anahtar GLOB 'medula_kopru:*'").run();
    // Eski yedeklerde ayar bolumu yoktur; o zaman mevcut ayarlara dokunulmaz
    if (ayarlar && typeof ayarlar === 'object' && !Array.isArray(ayarlar)) {
      for (const anahtar of yedekAyarAnahtarlari()) {
        const deger = tasinabilirAyar(anahtar, ayarlar[anahtar], true);
        if (deger != null) ayarYaz(anahtar, deger);
      }
    }
    db.prepare("DELETE FROM ayarlar WHERE anahtar = 'katalog_geri_yukleniyor'").run();
    ayarYaz('katalog_seri', randomUUID());
    satisOzetiniKur();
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
function yerelYedekOku(yol, sifre = yerelYedekSifresi()) {
  const veri = JSON.parse(require('./bulutYedek').yedegiAc(fs.readFileSync(yol), sifre));
  return { ...veri, tablolar: require('./totpYedek').yedekTotpAc(veri.tablolar, veri.totp_kasasi) };
}

// alis_rapor_kuyrugu türetilmiş iş kuyruğudur: fatura/gider satırları geri yüklenirken tetikleyiciler, yedeği alırken
// işlenip silinmiş ay satırlarını yeniden yazar. Bu yüzden yedekteki her (şube, ay) satırı yerinde olmalı,
// fazladan satır yalnızca tetikleyicilerden gelebilir. Satır eksikse ya da değişim sayacı küçüldüyse yedek bozuktur.
function kuyrukSatirlariniDenetle(yedektekiler) {
  const yuklenen = new Map(db.prepare('SELECT sube_id, ay, degisim FROM alis_rapor_kuyrugu').all()
    .map((r) => [`${r.sube_id}|${r.ay}`, r.degisim]));
  for (const x of yedektekiler) {
    const d = yuklenen.get(`${x.sube_id}|${x.ay}`);
    if (d === undefined || d < x.degisim) throw new YedekHatasi('"alis_rapor_kuyrugu" tablosunda satır sayısı yedekle eşleşmiyor.');
  }
}

// Geri yükleme sonunda partileriEsitle(), stoğu partilerden fazla olan (ilaç, şube) çiftleri için
// 'acilis' partisi ekler (uygulama açılışında da böyle). Yedeğin tüm parti satırları yerinde olmalı;
// fazladan yalnızca bu açılış partileri olabilir.
function partiSatirlariniDenetle(yedektekiler) {
  const yedekteki = new Set();
  for (const { id } of yedektekiler) yedekteki.add(id);
  const yuklenen = new Set();
  for (const { id, kaynak } of db.prepare('SELECT id, kaynak FROM ilac_partileri').all()) {
    if (!yedekteki.has(id) && kaynak !== 'acilis') throw new YedekHatasi('"ilac_partileri" tablosunda yedekte olmayan satır var.');
    yuklenen.add(id);
  }
  for (const id of yedekteki) {
    if (!yuklenen.has(id)) throw new YedekHatasi('"ilac_partileri" tablosunda satır sayısı yedekle eşleşmiyor.');
  }
}

// Sadece sema kopyalanir. Geri yukleme gecici veritabani baglaminda calisir.
// ayar: işçide çalışırken ana iş parçacığının çözdüğü yol ve şifre ({ yol, sifre }).
function yedegiDogrula(dosya, ayar = {}) {
  const yol = ayar.yol ?? yedekDosyaYolu(dosya);
  if (!yol) throw new YedekHatasi('Yedek bulunamadı');
  let tablolar;
  let veriAyarlari;
  let tam;
  try {
    const veri = yerelYedekOku(yol, ayar.sifre);
    tam = guncelSemaMi(veri);
    tablolar = veri.tablolar;
    veriAyarlari = veri.ayarlar;
    require('./belgeDosyalari').yuklemeyeHazirla(tablolar, veri.belge_dosyalari);
    require('./faturaBelge').yuklemeyeHazirla(tablolar, veri.fatura_ozgun_dosyalari);
  } catch (err) {
    throw new YedekHatasi(err.kullanici ? err.message : 'Yedek dosyası okunamadı veya JSON biçimi bozuk.');
  }
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-yedek-test-'));
  try {
    return geciciyeYukle(dizin, tablolar, veriAyarlari, { tam });
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true });
  }
}

// Yedeği verilen klasördeki boş bir veritabanına yükler. tam: eksik tablo ve satır sayısı farkı da hatadır;
// eski sürümün yedeğinde ikisi de olağandır (eksik tablo boş kalır, hazır kurallar yeniden eklenir).
function geciciyeYukle(dizin, tablolar, veriAyarlari, { tam = true } = {}) {
  let gecici;
  try {
    const sema = db.prepare(
      // FTS5 gölge tabloları sanal tabloyla birlikte kendiliğinden kurulur; ayrıca kopyalanmaz.
      `SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
         AND name NOT IN (SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'shadow')
       ORDER BY CASE type WHEN 'table' THEN 1 WHEN 'index' THEN 2 WHEN 'view' THEN 3 ELSE 4 END, rowid`
    ).all();
    gecici = new DatabaseSync(path.join(dizin, 'test.sqlite'));
    gecici.exec('PRAGMA synchronous = OFF');
    // Geçici şemayı tek işlemde kurarak her tablo ve dizin için ayrı disk eşitlemesini önle.
    gecici.exec('BEGIN IMMEDIATE');
    for (const { sql } of sema) gecici.exec(sql);
    gecici.exec('COMMIT');
    return dbContext.run(gecici, () => {
      const yuklenen = geriYukle(tablolar, veriAyarlari);
      if (tam && yuklenen.eksik_tablolar.length) {
        throw new YedekHatasi(`Eksik tablolar: ${yuklenen.eksik_tablolar.join(', ')}`);
      }
      const butunluk = db.prepare('PRAGMA integrity_check').all();
      if (butunluk.length !== 1 || butunluk[0].integrity_check !== 'ok') {
        throw new YedekHatasi('Geçici veritabanı bütünlük kontrolünden geçmedi.');
      }
      for (const tablo of tam ? TABLO_SIRASI : []) {
        if (tablo === 'ilac_partileri') {
          partiSatirlariniDenetle(tablolar[tablo]);
          continue;
        }
        if (tablo === 'alis_rapor_kuyrugu') {
          kuyrukSatirlariniDenetle(tablolar[tablo]);
          continue;
        }
        const { n } = db.prepare(`SELECT COUNT(*) AS n FROM ${tablo}`).get();
        if (n !== tablolar[tablo].length) throw new YedekHatasi(`"${tablo}" tablosunda satır sayısı yedekle eşleşmiyor.`);
      }
      return yuklenen.satir_sayisi;
    });
  } finally {
    gecici?.close();
  }
}

function sonYedekDogrulama() {
  try {
    return JSON.parse(ayarOku('son_yedek_dogrulama') || 'null');
  } catch {
    return null;
  }
}

const bosTestSonucu = (dosya) => ({ dosya, zaman: new Date().toISOString(), basarili: false, kayit_sayisi: null, hata: null });

// İşçideki sınama: aynı denetimler, dosya belleğe bütün alınmadan.
async function yedekTestiSonucuAkisla(dosya, { yol, sifre }) {
  const sonuc = bosTestSonucu(dosya);
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-yedek-test-'));
  try {
    sonuc.kayit_sayisi = (await require('./yedekAkisi').hazirla({ yol, sifre, dizin, tam: true })).satir_sayisi;
    sonuc.basarili = true;
  } catch (err) {
    const { BOZUK, TUR_YANLIS } = require('./yedekAkisi');
    sonuc.hata = [BOZUK, TUR_YANLIS].includes(err.message) ? 'Yedek dosyası okunamadı veya JSON biçimi bozuk.' : err.message;
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
  return sonuc;
}

function yedekTestiSonucu(dosya, ayar) {
  const sonuc = bosTestSonucu(dosya);
  try {
    sonuc.kayit_sayisi = yedegiDogrula(dosya, ayar);
    sonuc.basarili = true;
  } catch (err) {
    sonuc.hata = err instanceof YedekHatasi ? err.message : 'Yedek geçici veritabanına yüklenemedi.';
  }
  return sonuc;
}

function yedekTestiKaydet(dosya) {
  const sonuc = yedekTestiSonucu(dosya);
  ayarYaz('son_yedek_dogrulama', JSON.stringify(sonuc));
  return sonuc;
}

// Günlük yedeğin haftalık sınaması işçide yapılır (geçici veritabanına yükleme saniyeler sürer);
// sonuç ana iş parçacığında kaydedilir. İşçi yolu ve şifreyi ana iş parçacığından alır.
// Aktarım işçisi zaten ana iş parçacığı dışındadır; orada ikinci bir işçi açılmaz.
function yedekTestiIscide(dosya) {
  const veri = { dosya, yol: yedekDosyaYolu(dosya), sifre: yerelYedekSifresi() };
  return isMainThread ? require('./agirIs').calistir('yedekTesti', veri, { zamanAsimi: YEDEK_SURESI_MS }) : yedekTestiSonucuAkisla(dosya, veri);
}
async function yedekTestiKaydetIscide(dosya) {
  const sonuc = await yedekTestiIscide(dosya);
  ayarYaz('son_yedek_dogrulama', JSON.stringify(sonuc));
  return sonuc;
}

function yedekTablosu(tablo, kesim) {
  if (tablo === 'veri_aktarim_kayitlari') {
    return db.prepare(
      "SELECT k.* FROM veri_aktarim_kayitlari k JOIN veri_aktarimlari a ON a.id = k.aktarim_id " +
      "WHERE a.durum NOT IN ('geri_alindi', 'kismi_geri_alindi') AND " + aktarimGuncelMiSql('a.zaman')
    ).iterate(kesim);
  }
  // Yarım kalan ya da silinmekte olan geçmiş satışlar yedeğe girmez
  if (tablo === 'gecmis_satis_aktarimlari') return db.prepare("SELECT * FROM gecmis_satis_aktarimlari WHERE durum = 'tamam'").iterate();
  if (tablo === 'gecmis_satislar') {
    return db.prepare("SELECT g.* FROM gecmis_satislar g JOIN gecmis_satis_aktarimlari a ON a.id = g.gecmis_aktarim_id WHERE a.durum = 'tamam'").iterate();
  }
  return db.prepare('SELECT * FROM ' + tablo).iterate();
}

// Yedeğin tamamını nesne olarak verir. Yalnızca küçük veri ve testler içindir; dosyaya yazan yollar yedekParcalari kullanır.
function yedekVerisi() {
  const tablolar = {};
  const kesim = yerelGun(-90);
  for (const tablo of TABLO_SIRASI) tablolar[tablo] = [...yedekTablosu(tablo, kesim)];
  const belgeler = require('./belgeDosyalari');
  const belge_dosyalari = belgeler.yedegeDahilMi() ? belgeler.yedekle(tablolar.belgeler) : undefined;
  // Özgün fatura belgeleri (Paket 16) her yedeğe girer; sınırı aşan ya da okunamayan dosya listelenir.
  const fatura_ozgun_dosyalari = require('./faturaBelge').yedegeAl(tablolar.fatura_ozgun_belgeleri);
  const totp_kasasi = require('./totpYedek').yedekTotpAyir(tablolar);
  return { yedek_surumu: YEDEK_SURUMU, sema_surumu: SEMA_SURUMU, olusturma_tarihi: new Date().toISOString(), tablolar, ayarlar: ayarlariYedekle(), belge_dosyalari, fatura_ozgun_dosyalari, totp_kasasi };
}

// Yedeğin JSON metni, küçük parçalar hâlinde ve yedekVerisi() ile aynı sırada. Bağlamdaki (dbContext) bağlantının
// tek okuma görüntüsünden okunur. sabit: belgeDosyalari.sabitle() sonucu; yoksa belgeler o an okunur.
function* yedekParcalari(sabit) {
  const belgeler = require('./belgeDosyalari');
  const faturaBelge = require('./faturaBelge');
  const belgeKayitlari = sabit ? sabit.belgeKayitlari : belgeler.yedegeDahilMi() ? db.prepare('SELECT * FROM belgeler').all() : null;
  const kesim = yerelGun(-90);
  let ozgunKayitlari = [];
  let totp;
  function* liste(degerler) {
    let ayirac = '';
    for (const deger of degerler) {
      yield ayirac + JSON.stringify(deger);
      ayirac = ',';
    }
  }
  yield `{"yedek_surumu":${YEDEK_SURUMU},"sema_surumu":${SEMA_SURUMU},"olusturma_tarihi":${JSON.stringify(new Date().toISOString())},"tablolar":{`;
  for (const [i, tablo] of TABLO_SIRASI.entries()) {
    let satirlar = tablo === 'belgeler' && belgeKayitlari ? belgeKayitlari : yedekTablosu(tablo, kesim);
    if (tablo === 'fatura_ozgun_belgeleri') satirlar = ozgunKayitlari = [...satirlar];
    if (tablo === 'kullanicilar') {
      satirlar = [...satirlar];
      totp = require('./totpYedek').yedekTotpAyir({ kullanicilar: satirlar });
    }
    yield `${i ? ',' : ''}"${tablo}":[`;
    yield* liste(satirlar);
    yield ']';
  }
  yield '},"ayarlar":' + JSON.stringify(ayarlariYedekle());
  if (belgeKayitlari) {
    yield ',"belge_dosyalari":[';
    yield* liste(belgeler.yedekParcalari(belgeKayitlari, sabit?.belgeDizini || undefined));
    yield ']';
  }
  // Özgün fatura dosyaları aynı okuma görüntüsündeki kayıtlardan alınır (Paket 16)
  const disarida = [];
  yield ',"fatura_ozgun_dosyalari":{"dosyalar":[';
  yield* liste(faturaBelge.yedekParcalari(ozgunKayitlari, disarida));
  yield `],"disarida":${JSON.stringify(disarida)}}`;
  if (totp !== undefined) yield ',"totp_kasasi":' + JSON.stringify(totp);
  yield '}';
}

// Hata olursa geçici dosyalar silinir; yarım dosya hiçbir zaman yedek adını almaz.
function yedegiYaz(hedefler, sabit) {
  const yazici = new YedekYazici(hedefler);
  try {
    for (const parca of yedekParcalari(sabit)) yazici.yaz(parca);
    return yaziciyiBitir(yazici, hedefler);
  } catch (err) {
    yazici.birak();
    throw err;
  }
}
function yaziciyiBitir(yazici, { bulut }) {
  const sonuc = yazici.bitir();
  if (!bulut) return { boyut: sonuc.boyut, bulut: null };
  const B = require('./bulutYedek');
  const kopya = B.bulutuTamamla(bulut, sonuc);
  eskiGecicileriSil(bulut.klasor, /^Eczam-yedek-.*\.tmp$/);
  return { boyut: sonuc.boyut, bulut: kopya };
}

// Ağır okuma işçisindeki işler. Bağlamı ve tek okuma görüntüsünü çağıran kurar.
const gunlukYedekIsi = (_baglanti, { hedefler, sabit }) => yedegiYaz(hedefler, sabit);
const yedekDisaAktar = (_baglanti, { yol, sifre, sabit }) => yedegiYaz({ yerel: { gecici: yol, sifre } }, sabit);

async function belgelerSabitken(is) {
  const belgeler = require('./belgeDosyalari');
  const sabit = belgeler.yedegeDahilMi() ? await belgeler.sabitle() : undefined;
  try {
    return await is(sabit);
  } finally {
    belgeler.sabitiBirak(sabit?.belgeDizini);
  }
}

// Ekrandan indirilen yedek: verilen yola yazılır.
const disaAktar = (yol) => belgelerSabitken((sabit) =>
  require('./agirIs').calistir('yedekExport', { yol, sifre: yerelYedekSifresi(), sabit }, { zamanAsimi: YEDEK_SURESI_MS }));

// Bu iş parçacığında yazar. Dosya veritabanında ayrı bağlantının okuma görüntüsü çağrı anında alınır, araya giren
// yazmalar yedeğe girmez ve olay döngüsü sırasını alır. Bellek içi veritabanında araya yazma girmesin diye beklenmez.
async function yedegiBuradaYaz(hedefler) {
  const dosya = db.prepare('PRAGMA database_list').all().find((x) => x.name === 'main')?.file;
  if (!dosya) return yedegiYaz(hedefler);
  const okuyucu = new DatabaseSync(dosya, { readOnly: true });
  try {
    okuyucu.exec('PRAGMA busy_timeout = 5000; BEGIN');
    okuyucu.prepare('SELECT 1 FROM subeler LIMIT 1').get(); // görüntü ilk okumada sabitlenir
    return await belgelerSabitken((sabit) => dbContext.run(okuyucu, async () => {
      const yazici = new YedekYazici(hedefler);
      try {
        let bas = performance.now();
        for (const parca of yedekParcalari(sabit)) {
          yazici.yaz(parca);
          if (parca === ']' || performance.now() - bas > 10) {
            await sonrakiTur();
            bas = performance.now();
          }
        }
        return yaziciyiBitir(yazici, hedefler);
      } catch (err) {
        yazici.birak();
        throw err;
      }
    }));
  } finally {
    okuyucu.close();
  }
}

function yedekDizini() {
  return process.env.ECZANEM_YEDEK_DIZINI || path.join(__dirname, '..', 'data', 'yedekler');
}

function saklanacakSayi() {
  const deger = (process.env.ECZANEM_YEDEK_SAKLA || '').trim();
  const { AYARLAR } = require('./ayarDenetimi');
  return AYARLAR.ECZANEM_YEDEK_SAKLA.denet(deger) ? Number(deger) : 14;
}

function otomatikYedekAyari() {
  return { aktif: process.env.ECZANEM_OTOMATIK_YEDEK !== '0', klasor: yedekDizini(), sakla: saklanacakSayi() };
}

function otomatikYedekleriListele() {
  const dizin = yedekDizini();
  if (!fs.existsSync(dizin)) return [];
  return fs
    .readdirSync(dizin)
    .filter((f) => DOSYA_DESENI.test(f))
    .map((f) => {
      const st = fs.statSync(path.join(dizin, f));
      return { dosya: f, boyut: st.size, tarih: st.mtime.toISOString() };
    })
    .sort((a, b) => b.tarih.localeCompare(a.tarih) || b.dosya.localeCompare(a.dosya));
}

// Yalnizca bizim urettigimiz dosya adlarina izin verilir (dizin disina cikilamaz)
function yedekDosyaYolu(dosya) {
  if (!DOSYA_DESENI.test(String(dosya))) return null;
  const yol = path.join(yedekDizini(), dosya);
  return fs.existsSync(yol) ? yol : null;
}

function yedekGerekliMi() {
  // Bozuk ya da ileri tarihli kayit (bilgisayar saati bir sure ileri kalmissa) yedeklemeyi durdurmasin
  const kayitliSon = Number(ayarOku('son_otomatik_yedek') || 0);
  const son = Number.isFinite(kayitliSon) && kayitliSon > 0 && kayitliSon <= Date.now() ? kayitliSon : 0;
  return Date.now() - son >= GUN_MS;
}

const alinamadi = () => ({ alindi: false, sebep: 'son 24 saat icinde alinmis' });

// Eşzamanlı yol: çağıranı yedek bitene kadar durdurur. Sunucu yolları gunlukYedekAl kullanır.
function otomatikYedekAl({ zorla = false } = {}) {
  if (!zorla && !yedekGerekliMi()) return alinamadi();
  const hedef = yedekHedefi();
  const { testGerekli, ...sonuc } = yedegiYerlestir(hedef, yedegiYaz(hedef.hedefler));
  if (testGerekli) yedekTestiKaydet(sonuc.dosya);
  return sonuc;
}

async function sinayarakBitir({ testGerekli, ...sonuc }) {
  if (testGerekli) await yedekTestiKaydetIscide(sonuc.dosya).catch(() => {});
  return sonuc;
}

// Veri aktarimi oncesi zorunlu yedek: gunluk sinir yok, tek okuma goruntusunden
// yazilir. Aktarim iscisinde calisir; asil olay dongusunu bekletmez.
async function aktarimOncesiYedekAl() {
  try {
    const hedef = yedekHedefi();
    return await sinayarakBitir(yedegiYerlestir(hedef, await yedegiBuradaYaz(hedef.hedefler)));
  } catch (err) {
    yedekHatasiYaz(err);
    throw err;
  }
}

let surenYedek = null;
// zorla: elle "Şimdi yedek al"; günlük sınır aranmaz ama aynı kilit ve işçi yolu kullanılır.
// bekle: süren bir yedek varsa bitmesi beklenir (silme, aktarma ve geri yükleme öncesi yedek atlanamaz).
async function gunlukYedekAl({ zorla = false, bekle = false } = {}) {
  while (bekle && surenYedek) await surenYedek.catch(() => {});
  if (surenYedek) return { alindi: false, sebep: 'yedekleme suruyor' };
  if (!zorla && !yedekGerekliMi()) return alinamadi();
  surenYedek = yeniYedek(zorla);
  try {
    return await surenYedek;
  } catch (err) {
    yedekHatasiYaz(err);
    throw err;
  } finally {
    surenYedek = null;
  }
}

async function yeniYedek(zorla) {
  const dosyaDb = Boolean((dbContext.getStore() || db).prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get()?.file);
  const hedef = yedekHedefi();
  let yazilan;
  try {
    // Dosya veritabanında üretim, sıkıştırma, şifreleme ve dosya yazımı ana iş parçacığı dışında yapılır.
    yazilan = dosyaDb && isMainThread
      ? await belgelerSabitken((sabit) => require('./agirIs').calistir('gunlukYedek', { hedefler: hedef.hedefler, sabit }, { zamanAsimi: YEDEK_SURESI_MS }))
      : await yedegiBuradaYaz(hedef.hedefler);
  } catch (err) {
    // İşçi yarıda sonlandıysa kendi geçici dosyalarını silememiştir
    for (const h of [hedef.hedefler.yerel, hedef.hedefler.bulut]) if (h) await fs.promises.rm(h.gecici, { force: true }).catch(() => {});
    throw err;
  }
  // Bu sirada elle yedek alindiysa ayni gun ikinci dosyayi yazma.
  if (!zorla && !yedekGerekliMi()) {
    fs.rmSync(hedef.hedefler.yerel.gecici, { force: true });
    return alinamadi();
  }
  return sinayarakBitir(yedegiYerlestir(hedef, yazilan));
}

// Ana sayfadaki uyarı ve Sistem ekranı bu kaydı gösterir; sonraki başarılı yedek siler.
function yedekHatasiYaz(err) {
  if (err.code === 'AGIR_IS_KAPANDI') return; // program kapanıyor; açılınca yeniden denenir
  const mesaj = err.code === 'ENOSPC' ? 'Diskte yer kalmadı' : ['ENOENT', 'ENOTDIR', 'EEXIST', 'EPERM', 'EACCES', 'EROFS'].includes(err.code) ? 'Yedek klasörüne yazılamıyor' : err.message;
  try {
    ayarYaz('son_yedek_hatasi', JSON.stringify({ zaman: new Date().toISOString(), mesaj }));
  } catch (hata) {
    console.error('Yedek hatası kaydedilemedi:', hata.message);
  }
}

function yedekHedefi() {
  const sifre = yerelYedekSifresi();
  const dizin = yedekDizini();
  // Yedekte hasta ve kullanici verisi var: klasor ve dosyalar yalnizca sunucu kullanicisina acik
  fs.mkdirSync(dizin, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dizin, 0o700);
  } catch {
    // Windows'ta POSIX izinleri yok sayilir
  }
  eskiGecicileriSil(dizin, GECICI_DESENI);
  const damga = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const ad = `eczanem-otomatik-${damga.slice(0, 4)}-${damga.slice(4, 6)}-${damga.slice(6, 8)}-${damga.slice(9, 15)}`;
  const uzanti = sifre ? '.eczam' : '.json';
  let dosya = ad + uzanti;
  for (let sayi = 1; fs.existsSync(path.join(dizin, dosya)); sayi++) {
    if (sayi > 999) throw new YedekHatasi('Bu saniyede yeni yedek dosyası oluşturulamadı');
    dosya = ad + '-' + String(sayi).padStart(3, '0') + uzanti;
  }
  return { dizin, dosya, hedefler: {
    yerel: { gecici: path.join(dizin, dosya + '.' + randomUUID() + '.tmp'), sifre },
    bulut: require('./bulutYedek').bulutHedefi()
  } };
}

// Tamamlanıp diske işlenmiş geçici dosya yedek adını ancak burada alır; eskiler bundan sonra silinir.
function yedegiYerlestir({ dizin, dosya, hedefler }, { bulut }) {
  try {
    fs.renameSync(hedefler.yerel.gecici, path.join(dizin, dosya));
  } catch (err) {
    fs.rmSync(hedefler.yerel.gecici, { force: true });
    throw err;
  }
  ayarYaz('son_otomatik_yedek', String(Date.now()));
  if (ayarOku('son_yedek_hatasi')) ayarYaz('son_yedek_hatasi', '');
  const sonTest = sonYedekDogrulama();
  const testGerekli = !sonTest || Date.now() - Date.parse(sonTest.zaman) >= 7 * GUN_MS;
  if (bulut) require('./bulutYedek').bulutSonucuYaz(bulut, hedefler.bulut.tarih);

  const silinenler = [];
  for (const eski of otomatikYedekleriListele().slice(saklanacakSayi())) {
    fs.unlinkSync(path.join(dizin, eski.dosya));
    silinenler.push(eski.dosya);
  }
  return { alindi: true, dosya, silinenler, bulut, testGerekli };
}

// Sunucu acikken saatte bir kontrol eder; gunde bir yedek alinir
function otomatikYedeklemeyiBaslat() {
  if (process.env.ECZANEM_OTOMATIK_YEDEK === '0') return null;
  const kontrol = async () => {
    try {
      if (require('./yazmaKilidi').bakimda()) return; // geri yükleme kendi güvenlik yedeğini alır
      aktarimIzleriniTemizle();
      const r = await gunlukYedekAl();
      if (r.alindi) console.log(`Otomatik yedek alindi: ${r.dosya}`);
    } catch (err) {
      // Panelde (ana sayfa, Sistem) gosterilen kaydi gunlukYedekAl yazar
      console.error('Otomatik yedek alinamadi:', err.message);
    }
  };
  setTimeout(kontrol, 60 * 1000).unref();
  const zamanlayici = setInterval(kontrol, 60 * 60 * 1000);
  zamanlayici.unref();
  return zamanlayici;
}

module.exports = { guncelSemaMi, yedekSurumuDenetle, geciciyeYukle, yedekTestiIscide, yedekTestiKaydetIscide, yedekTestiSonucuAkisla, disaAktar, yedekParcalari, YEDEKLENEN_AYARLAR, yerelYedekOku, yerelYedekSifreliMi, YedekHatasi, yedekDogrula, geriYukle, yedegiDogrula, sonYedekDogrulama, yedekTestiKaydet, yedekTestiSonucu, TABLO_SIRASI, yedekVerisi, yedekDisaAktar, otomatikYedekAl, aktarimOncesiYedekAl, gunlukYedekIsi, gunlukYedekAl, otomatikYedekAyari, otomatikYedekleriListele, yedekDosyaYolu, otomatikYedeklemeyiBaslat };
