const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { isMainThread } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const { setImmediate: sonrakiTur } = require('node:timers/promises');
const { SEMA_SURUMU, db, dbContext, aktarimIzleriniTemizle, aktarimGuncelMiSql, ayarOku, ayarYaz, baslangicReceteKurallari, baslangicBasvuru, baslangicCaprazSatis } = require('./db');
const { yerelGun } = require('./zaman');
const { partileriEsitle } = require('./partiler');
const { listeMi } = require('./yedekAkisi');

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
const GUN_MS = 24 * 60 * 60 * 1000;

// Her kurulumun yedeginde cekirdek tablolar bulunur. Bos bir katalog da gecerlidir.
const ZORUNLU_TABLOLAR = ['subeler', 'kullanicilar', 'ilaclar'];
class YedekHatasi extends Error {}

const YEDEK_SURUMU = 2;
// Daha yeni programın yedeği bu sürümde eksik yüklenirdi. Eski yedeklerde sema_surumu yoktur.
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
  try {
    const veri = yerelYedekOku(yol, ayar.sifre);
    tablolar = veri.tablolar;
    veriAyarlari = veri.ayarlar;
    require('./belgeDosyalari').yuklemeyeHazirla(tablolar, veri.belge_dosyalari);
    require('./faturaBelge').yuklemeyeHazirla(tablolar, veri.fatura_ozgun_dosyalari);
  } catch (err) {
    throw new YedekHatasi(err.kullanici ? err.message : 'Yedek dosyası okunamadı veya JSON biçimi bozuk.');
  }
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-yedek-test-'));
  try {
    return geciciyeYukle(dizin, tablolar, veriAyarlari);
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
    sonuc.hata = err.message;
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
async function yedekTestiKaydetIscide(dosya) {
  const yol = yedekDosyaYolu(dosya);
  const sonuc = await require('./agirIs').calistir('yedekTesti', { dosya, yol, sifre: yerelYedekSifresi() });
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
  return db.prepare('SELECT * FROM ' + tablo).iterate();
}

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

function yedekDisaAktar(_baglanti, { yol, sifre }) {
  const metin = JSON.stringify(yedekVerisi());
  const veri = sifre ? require('./bulutYedek').sifrele(metin, sifre) : metin;
  fs.writeFileSync(yol, veri, { mode: 0o600, flag: 'wx' });
}

// sabit: belge kayıtları ve dosyaları çağrı anında ana iş parçacığında okunmuşsa (günlük yedek işçide
// üretilir), işçi bunları yeniden okumaz; çağrıdan sonra silinen belge yedekte kalır.
function* yedekMetniParcalari(kaynakBaglanti, sabit) {
  const belgeler = require('./belgeDosyalari');
  const belgeKayitlari = sabit ? sabit.belgeKayitlari : belgeler.yedegeDahilMi() ? [...db.prepare('SELECT * FROM belgeler').iterate()] : null;
  // Dosyalari ilk beklemeden once, asil baglantinin belge dizininden oku.
  const belgeDosyalari = sabit
    ? sabit.belgeDosyalari
    : belgeKayitlari
      ? dbContext.run(kaynakBaglanti, () => belgeler.yedekle(belgeKayitlari))
      : undefined;
  let totp;
  let ozgunDosyalari;
  const kesim = yerelGun(-90);
  for (const tablo of TABLO_SIRASI) {
    let parca = `"${tablo}":[`;
    const satirlar = tablo === 'belgeler' && belgeKayitlari ? belgeKayitlari : yedekTablosu(tablo, kesim);
    if (tablo === 'fatura_ozgun_belgeleri') {
      // Özgün fatura dosyaları aynı okuma görüntüsündeki kayıtlardan alınır (Paket 16)
      const kayitlar = [...satirlar];
      ozgunDosyalari = dbContext.run(kaynakBaglanti || db, () => require('./faturaBelge').yedegeAl(kayitlar));
      yield parca + JSON.stringify(kayitlar).slice(1);
      continue;
    }
    if (tablo === 'kullanicilar') {
      const kullanicilar = [...satirlar];
      totp = require('./totpYedek').yedekTotpAyir({ kullanicilar });
      yield parca + JSON.stringify(kullanicilar).slice(1);
      continue;
    }
    let ayirac = '';
    for (const satir of satirlar) {
      parca += ayirac + JSON.stringify(satir);
      ayirac = ',';
    }
    yield parca + ']';
  }
  const ek = {
    ayarlar: ayarlariYedekle(),
    belge_dosyalari: belgeDosyalari,
    fatura_ozgun_dosyalari: ozgunDosyalari,
    totp_kasasi: totp
  };
  return {
    bas: `{"yedek_surumu":${YEDEK_SURUMU},"sema_surumu":${SEMA_SURUMU},"olusturma_tarihi":${JSON.stringify(new Date().toISOString())},"tablolar":{`,
    son: '},' + JSON.stringify(ek).slice(1)
  };
}

// Ağır okuma işçisindeki iş ('gunlukYedek'): işçinin tek okuma anlık görüntüsünden yedek metni.
// Bağlam (dbContext) çağıran tarafından kurulur.
function gunlukYedekIsi(baglanti, { sabit, sifre, bulut } = {}) {
  const metin = yedekMetni(baglanti, sabit);
  const bulutaHazir = bulut ? require('./bulutYedek').bulutaHazirla(metin) : null;
  return { yerel: sifre ? require('./bulutYedek').sifrele(metin, sifre) : metin, bulut: bulutaHazir };
}

function yedekMetni(baglanti, sabit) {
  const parcalar = yedekMetniParcalari(baglanti, sabit);
  const tablolar = [];
  let p = parcalar.next();
  while (!p.done) {
    tablolar.push(p.value);
    p = parcalar.next();
  }
  return Buffer.from(p.value.bas + tablolar.join(',') + p.value.son);
}

// Dosya veritabanında ana iş parçacığı yalnızca belge dosyalarını sabitler (varsa); tablolar işçide okunur.
async function gunlukYedekMetniIscide(sifre) {
  const belgeler = require('./belgeDosyalari');
  let sabit;
  if (belgeler.yedegeDahilMi()) {
    const belgeKayitlari = [...db.prepare('SELECT * FROM belgeler').iterate()];
    sabit = { belgeKayitlari, belgeDosyalari: belgeler.yedekle(belgeKayitlari) };
  }
  return require('./agirIs').calistir('gunlukYedek', { sabit, sifre, bulut: true });
}

async function gunlukYedekMetni() {
  const kaynakBaglanti = dbContext.getStore();
  const dosya = db.prepare('PRAGMA database_list').all().find((x) => x.name === 'main')?.file;
  const okuyucu = dosya ? new DatabaseSync(dosya, { readOnly: true }) : null;
  const oku = async () => {
    const parcalar = yedekMetniParcalari(kaynakBaglanti);
    let tablolar = '';
    let p = parcalar.next();
    while (!p.done) {
      if (tablolar) tablolar += ',';
      tablolar += p.value;
      // Bellek ici baglantida araya baska bir yazma girmesin.
      if (okuyucu) await sonrakiTur();
      p = parcalar.next();
    }
    return p.value.bas + tablolar + p.value.son;
  };
  if (!okuyucu) return oku();
  try {
    // WAL okuma islemi surerken diger baglanti yazabilir; yedek tek goruntu okur.
    okuyucu.exec('PRAGMA busy_timeout = 5000; BEGIN');
    return await dbContext.run(okuyucu, oku);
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

// Elle ve geri yukleme oncesi alinan yedek mevcut eszamanli yolu kullanir.
function otomatikYedekAl({ zorla = false } = {}) {
  if (!zorla && !yedekGerekliMi()) return alinamadi();
  return otomatikYedegiYaz(JSON.stringify(yedekVerisi()));
}

// Veri aktarimi oncesi zorunlu yedek: gunluk sinir yok, tek okuma goruntusunden
// yazilir. Aktarim iscisinde calisir; asil olay dongusunu bekletmez.
async function aktarimOncesiYedekAl() {
  return otomatikYedegiYaz(await gunlukYedekMetni());
}

let gunlukYedekSuruyor = false;
// zorla: elle "Şimdi yedek al"; günlük sınır aranmaz ama aynı kilit ve işçi yolu kullanılır.
async function gunlukYedekAl({ zorla = false } = {}) {
  if (gunlukYedekSuruyor) return { alindi: false, sebep: 'yedekleme suruyor' };
  if (!zorla && !yedekGerekliMi()) return alinamadi();
  gunlukYedekSuruyor = true;
  try {
    const dosyaDb = Boolean((dbContext.getStore() || db).prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get()?.file);
    const iscide = dosyaDb && isMainThread;
    const sifre = yerelYedekSifresi();
    // Dosya veritabanında üretim, şifreleme/sıkıştırma ve dosya yazımı ana iş parçacığı dışında yapılır.
    const hazir = iscide ? await gunlukYedekMetniIscide(sifre) : null;
    const metin = iscide ? null : await gunlukYedekMetni();
    // Bu sirada elle yedek alindiysa ayni gun ikinci dosyayi yazma.
    if (!zorla && !yedekGerekliMi()) return alinamadi();
    let hedef = null;
    if (iscide) {
      hedef = yedekDosyasiHazirla(sifre);
      try {
        await fs.promises.writeFile(hedef.gecici, hazir.yerel, { mode: 0o600, flag: 'wx' });
      } catch (err) {
        fs.rmSync(hedef.gecici, { force: true });
        throw err;
      }
    }
    const sonuc = otomatikYedegiYaz(metin, { testiIscide: iscide, hazir, sifre, hedef });
    if (sonuc.testGerekli) await yedekTestiKaydetIscide(sonuc.dosya).catch(() => {});
    delete sonuc.testGerekli;
    return sonuc;
  } finally {
    gunlukYedekSuruyor = false;
  }
}

// testiIscide: haftalık sınama burada yapılmaz; sınanması gerekiyorsa sonuçta testGerekli döner.
// hazir: işçide üretilmiş { yerel, bulut } (şifreleme ve sıkıştırma ana iş parçacığında yapılmaz).
function yedekDosyasiHazirla(sifre) {
  const dizin = yedekDizini();
  // Yedekte hasta ve kullanici verisi var: klasor ve dosyalar yalnizca sunucu kullanicisina acik
  fs.mkdirSync(dizin, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dizin, 0o700);
  } catch {
    // Windows'ta POSIX izinleri yok sayilir
  }
  const damga = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const ad = `eczanem-otomatik-${damga.slice(0, 4)}-${damga.slice(4, 6)}-${damga.slice(6, 8)}-${damga.slice(9, 15)}`;
  const uzanti = sifre ? '.eczam' : '.json';
  let dosya = ad + uzanti;
  for (let sayi = 1; fs.existsSync(path.join(dizin, dosya)); sayi++) {
    if (sayi > 999) throw new YedekHatasi('Bu saniyede yeni yedek dosyası oluşturulamadı');
    dosya = ad + '-' + String(sayi).padStart(3, '0') + uzanti;
  }
  return { dizin, dosya, gecici: path.join(dizin, dosya + '.' + randomUUID() + '.tmp') };
}

function otomatikYedegiYaz(metin, { testiIscide = false, hazir = null, sifre = yerelYedekSifresi(), hedef = null } = {}) {
  const { dizin, dosya, gecici } = hedef || yedekDosyasiHazirla(sifre);
  if (!hedef) {
    const veri = sifre ? require('./bulutYedek').sifrele(metin, sifre) : metin;
    try {
      fs.writeFileSync(gecici, veri, { mode: 0o600, flag: 'wx' });
      fs.renameSync(gecici, path.join(dizin, dosya));
    } finally {
      fs.rmSync(gecici, { force: true });
    }
  } else {
    // Geçici dosya çağıran tarafından (eşzamansız) yazıldı; burada yalnızca yerine konur.
    try {
      fs.renameSync(gecici, path.join(dizin, dosya));
    } finally {
      fs.rmSync(gecici, { force: true });
    }
  }
  ayarYaz('son_otomatik_yedek', String(Date.now()));
  const sonTest = sonYedekDogrulama();
  const testGerekli = !sonTest || Date.now() - Date.parse(sonTest.zaman) >= 7 * GUN_MS;
  if (testGerekli && !testiIscide) yedekTestiKaydet(dosya);
  // Ayarlandiysa sifreli kopya bulut esitleme klasorune (OneDrive / Google Drive / Dropbox)
  const bulut = hazir
    ? hazir.bulut ? require('./bulutYedek').bulutaYaz(null, new Date(), hazir.bulut) : null
    : require('./bulutYedek').bulutaYaz(metin);

  const silinenler = [];
  for (const eski of otomatikYedekleriListele().slice(saklanacakSayi())) {
    fs.unlinkSync(path.join(dizin, eski.dosya));
    silinenler.push(eski.dosya);
  }
  return testiIscide ? { alindi: true, dosya, silinenler, bulut, testGerekli } : { alindi: true, dosya, silinenler, bulut };
}

// Sunucu acikken saatte bir kontrol eder; gunde bir yedek alinir
function otomatikYedeklemeyiBaslat() {
  if (process.env.ECZANEM_OTOMATIK_YEDEK === '0') return null;
  const kontrol = async () => {
    try {
      aktarimIzleriniTemizle();
      const r = await gunlukYedekAl();
      if (r.alindi) {
        console.log(`Otomatik yedek alindi: ${r.dosya}`);
        if (ayarOku('son_yedek_hatasi')) ayarYaz('son_yedek_hatasi', '');
      }
    } catch (err) {
      console.error('Otomatik yedek alinamadi:', err.message);
      // Panelde (Sistem / kurulum listesi) gosterilir
      ayarYaz('son_yedek_hatasi', JSON.stringify({ zaman: new Date().toISOString(), mesaj: err.code === 'ENOSPC' ? 'Diskte yer kalmadı' : err.message }));
    }
  };
  setTimeout(kontrol, 60 * 1000).unref();
  const zamanlayici = setInterval(kontrol, 60 * 60 * 1000);
  zamanlayici.unref();
  return zamanlayici;
}

module.exports = { yedekSurumuDenetle, geciciyeYukle, yedekTestiKaydetIscide, yedekTestiSonucuAkisla, YEDEKLENEN_AYARLAR, yerelYedekOku, yerelYedekSifreliMi, YedekHatasi, yedekDogrula, geriYukle, yedegiDogrula, sonYedekDogrulama, yedekTestiKaydet, yedekTestiSonucu, TABLO_SIRASI, yedekVerisi, yedekDisaAktar, otomatikYedekAl, aktarimOncesiYedekAl, gunlukYedekIsi, gunlukYedekAl, otomatikYedekAyari, otomatikYedekleriListele, yedekDosyaYolu, otomatikYedeklemeyiBaslat };
