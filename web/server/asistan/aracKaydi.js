const { rolUygunMu } = require('../auth');
const { db, ayarOku, ayarYaz } = require('../db');
const { katalogSayfasi } = require('../katalog');
const { trFold } = require('../bankaEkstre');
const { URUN_SINIRLARI } = require('../sabitler');
const { satisOzeti } = require('../asistan');
const { maliyetGorebilirMi } = require('../oneriler');
const { otomatikYedekleriListele, sonYedekDogrulama } = require('../yedek');
const { kilitliMi } = require('../donemKilidi');
const { katalogOzeti, sktUyarilari, korSayimAktifMi } = require('../routes/ilaclar');
const { giderHazirla, giderEkle, KATEGORILER } = require('../routes/giderler');
const { siparisleriListele, taslakKalemiHazirla, taslakKalemiEkle } = require('../routes/siparisler');
const { tedarikcileriAra } = require('../routes/tedarikciler');
const { faturalariListele } = require('../routes/faturalar');
const { yazanAraclar, fark, tarih, para } = require('./yazanAraclar');
const { servisAraclari } = require('./servisAraclari');
const { genisAraclar } = require('./genisOkuma');
const { modulu, bolumAcikMi, okumalariAcikMi, kapaliBolumuGizle } = require('./moduller');
const { sistemSagligi } = require('../routes/sistem');
const { yerelGun, sqlYerelGun } = require('../zaman');
const { izinleriOku } = require('./izinler');
const { telefonBaglantiAcikMi } = require('../telefonBaglanti');

const ADMIN = ['admin'];
const YONETIM = ['admin', 'eczaci'];
const TUMU = ['admin', 'eczaci', 'kasiyer'];
const LIMIT = 25;

// Menüyle aynı hedefler ve roller. Gezinme yalnızca sayfa anahtarı döndürür.
const SAYFALAR = [
  ['anasayfa', 'Ana Sayfa', TUMU],
  ['telefon-bagla', 'Telefonu Bağla', ADMIN, telefonBaglantiAcikMi],
  ['satis', 'Satış (POS)', TUMU],
  ['recete-oku', 'Reçete Oku', TUMU],
  ['recete-kontrol', 'Reçete Kontrol', TUMU],
  ['iadeler', 'Satış İadeleri', YONETIM],
  ['kasa-kapanisi', 'Kasa Kapanışı', TUMU],
  ['hediye-cekleri', 'Hediye Çekleri', TUMU],
  ['ozel-sigorta', 'Özel Sigorta', YONETIM],
  ['kampanyalar', 'Kampanyalar', TUMU],
  ['veresiye', 'Veresiye Defteri', TUMU],
  ['ilaclar', 'Stok ve Miat', TUMU],
  ['stok', 'Stok Hareketleri', TUMU],
  ['stok-analizi', 'Stok Analizi', YONETIM],
  ['zam-gunu', 'Zam günü hazırlığı', YONETIM],
  ['mal-kabul', 'Mal Kabul', YONETIM],
  ['alis-kokpiti', 'Alış kokpiti', YONETIM],
  ['faturalar', 'Alış Faturaları', YONETIM],
  ['siparisler', 'Siparişler', YONETIM],
  ['tedarikciler', 'Tedarikçiler', TUMU],
  ['sayim', 'Stok Sayımı', YONETIM],
  ['transferler', 'Şube Transferleri', YONETIM],
  ['etiketler', 'Raf Etiketleri', TUMU],
  ['kalite', 'Kalite & Soğuk Zincir', TUMU],
  ['depo-iade', 'Depoya İade', YONETIM],
  ['ilac-karti', 'İlaç Kartı', TUMU],
  ['gezgin', 'Kategori Gezgini', TUMU],
  ['karsilastir', 'Müstahzar Karşılaştırma', TUMU],
  ['musteriler', 'Müşteriler', TUMU],
  ['hatirlatmalar', 'Kronik ilaç takvimi', TUMU],
  ['istekler', 'İstek / Eksik Defteri', TUMU],
  ['emanetler', 'Emanet Defteri', YONETIM],
  ['ilac-tespit', 'İlaç Tespit', TUMU],
  ['hesaplamalar', 'Hesaplamalar', TUMU],
  ['hasta-takip', 'Hasta Takibi', TUMU],
  ['sut', 'SUT / ICD-10', TUMU],
  ['its', 'İTS Defteri', YONETIM],
  ['uts', 'ÜTS Defteri', YONETIM],
  ['kamu-baglanti', 'Medula & İTS Bağlantısı', YONETIM],
  ['etkilesimler', 'İlaç Etkileşimleri', TUMU],
  ['bildirimler', 'Bildirimler / SMS', TUMU],
  ['sgk-donem', 'SGK Dönem Kapanışı', YONETIM],
  ['raporlar', 'Raporlar', YONETIM],
  ['analiz', 'Satış Analizi & Hedef', TUMU],
  ['sgk-mali', 'SGK Alacakları', YONETIM],
  ['muhasebe', 'Muhasebe', YONETIM],
  ['e-arsiv', 'e-Arşiv Faturalar', YONETIM],
  ['giderler', 'Giderler', YONETIM],
  ['cek-senet', 'Çek / Senet', YONETIM],
  ['banka-mutabakati', 'Banka Mutabakatı', YONETIM],
  ['gorevler', 'Görevler', TUMU],
  ['vardiya', 'Vardiya Çizelgesi', TUMU],
  ['nobetler', 'Nöbetçi Takvimi', TUMU],
  ['kullanicilar', 'Kullanıcılar', ADMIN],
  ['subeler', 'Şubeler', ADMIN],
  ['yedekleme', 'Yedekleme', ADMIN],
  ['veri-tasima', 'Veri Taşıma', ADMIN],
  ['islem-kaydi', 'İşlem Kaydı', ADMIN],
  ['sistem', 'Sistem Durumu', ADMIN],
  ['destek', 'Destek / Hata Bildir', TUMU],
];

const sema = (properties = {}, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const metin = (description, maxLength) => ({ type: 'string', minLength: 1, maxLength, description });
const adet = (description, maximum) => ({ type: 'integer', minimum: 1, maximum, description });
const kimlik = (ad) => adet(ad, Number.MAX_SAFE_INTEGER);
const arama = sema({ sorgu: metin('Arama metni', 100) });
const urunGirdisi = sema({ ilac_id: kimlik('Ürün numarası') });

function hata(status, mesaj) {
  throw Object.assign(new Error(mesaj), { status });
}

function urunOzet({ id, ad, barkod, stok, kritik_stok, satis_fiyati }) {
  return { id, ad, barkod, stok, kritik_stok, satis_fiyati };
}

// Türkçe harf, büyük/küçük harf ve şapka farkını siler: "Şurup", "SURUP" ve "surup" aynı olur.
const katla = (s) => String(s).toLocaleLowerCase('tr-TR').normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i');

// Tek harf eksik, fazla, yanlış ya da yer değiştirmiş yazımlar (Damerau-Levenshtein); sınırı aşınca durur.
function yazimFarki(a, b, sinir) {
  if (Math.abs(a.length - b.length) > sinir) return sinir + 1;
  let iki = [];
  let bir = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const satir = [i];
    for (let j = 1; j <= b.length; j++) {
      satir[j] = Math.min(bir[j] + 1, satir[j - 1] + 1, bir[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) satir[j] = Math.min(satir[j], iki[j - 2] + 1);
    }
    if (Math.min(...satir) > sinir) return sinir + 1;
    [iki, bir] = [bir, satir];
  }
  return bir[b.length];
}

const AD_SON_EKI = /(?:l[ae]r)?(?:n?[iu]n|[dt][ae]n?|n?[dt]?[ae]|y?[iu]|s[iu]|yl[ae]|l[ae])$/;
const kelimeleri = (s) => katla(s).match(/[\p{L}\d]+/gu) || [];

// Kelimenin kendisi, eksiz hali ve yumuşamış son harfi sertleşmiş hali: "selcuga" -> selcuga, selcug, selcuk.
function ekliBicimler(k) {
  const govde = k.replace(AD_SON_EKI, '');
  if (/\d/.test(k) || govde === k || govde.length < 4) return [k];
  const sert = govde.replace(/[gbd]$/, (h) => ({ g: 'k', b: 'p', d: 't' })[h]);
  return [...new Set([k, govde, sert])];
}

// Firma adını Türkçe harfsiz ve ekli yazımla da tanır.
function firmaUyar(sorgu) {
  const aranan = kelimeleri(sorgu).map(ekliBicimler);
  return (ad) => aranan.length > 0 && aranan.every((bicimler) => bicimler.some((b) => kelimeleri(ad).some((k) => k.startsWith(b))));
}

// Katalog araması ad parçasını aynen ister. Bulamazsa ad kelimeleri eksiz ve Türkçe harfsiz, o da yoksa bir iki harf
// yanlış yazılmış sayılarak aranır. Sonuncusu yakin: true döner; kesin sonuç gibi gösterilmez.
function urunAra(user, sorgu) {
  const dogrudan = katalog(user, { q: sorgu });
  if (dogrudan.length) return dogrudan;
  const aranan = kelimeleri(sorgu).map(ekliBicimler);
  if (!aranan.length || !aranan.some(([k]) => k.length >= 3)) return [];
  const adlar = db.prepare('SELECT id, ad FROM ilaclar').all().map(({ id, ad }) => ({ id, kelimeler: kelimeleri(ad) }));
  const bul = (uyar) => adlar.filter(({ kelimeler }) => aranan.every((secenekler, i) => uyar(secenekler, kelimeler, i)))
    .slice(0, LIMIT).map(({ id }) => id);
  const basta = (secenekler, kelimeler) => secenekler.some((s) => kelimeler.some((k) => k.startsWith(s)));
  let idler = bul(basta);
  const yakin = !idler.length;
  if (yakin) {
    const benzer = (s, ad = '') => {
      const sinir = s.length >= 7 ? 2 : 1;
      return s.length >= 4 && ad.length >= 4 && s[0] === ad[0] && yazimFarki(s, ad, sinir) <= sinir;
    };
    idler = bul((secenekler, kelimeler, i) => basta(secenekler, kelimeler) || (i === 0 && secenekler.some((s) => benzer(s, kelimeler[0]))));
  }
  return idler.length ? katalog(user, { idler: idler.join(',') }).map((r) => ({ ...r, yakin })) : [];
}

function katalog(user, sorgu) {
  return katalogSayfasi(user.sube_id, { limit: LIMIT, ...sorgu }, user.rol, false).satirlar;
}

function urun(user, id) {
  const [satir] = katalog(user, { id, limit: 1 });
  if (!satir) hata(404, 'Ürün bulunamadı');
  return satir;
}

function siparisOzeti(user, secenekler) {
  return siparisleriListele(user.sube_id, { ...secenekler, limit: LIMIT })
    .map(({ id, durum, tedarikci_adi, kalem_sayisi }) => ({ id, durum, tedarikci_adi, kalem_sayisi }));
}

function faturaListesi(user, sorgu, tip) {
  return faturalariListele(user.sube_id, { q: sorgu, tip, limit: String(LIMIT) })
    .map(({ id, tedarikci_ad, fatura_no, tarih, toplam, para_birimi }) => ({ id, tedarikci_ad, fatura_no, tarih, toplam, para_birimi }));
}

const kuyrukAnahtari = (user) => `asistan_etiket_kuyrugu:${user.sube_id}:${user.id}`;
function etiketKuyrugu(user) {
  return JSON.parse(ayarOku(kuyrukAnahtari(user)) || '{}');
}

function etiketKuyruguTemizle(user) {
  ayarYaz(kuyrukAnahtari(user), '{}');
}

function etiketHazirla({ user }, { ilac_id, adet }) {
  const { ad, satis_fiyati } = urun(user, ilac_id);
  const kuyruk = etiketKuyrugu(user);
  const once = { ilac_id, urun: ad, satis_fiyati, adet: kuyruk[ilac_id] || 0 };
  const sonra = { ...once, adet: once.adet + adet };
  if (sonra.adet > 99 || (!once.adet && Object.keys(kuyruk).length >= 100)) {
    hata(409, 'Etiket kuyruğu en fazla 100 ürün ve ürün başına 99 etiket alabilir');
  }
  return { once, sonra, hedef: ad, fark: [{ alan: 'Kuyruktaki etiket', once: String(once.adet), sonra: String(sonra.adet) }] };
}

function etiketEkle({ user }, { sonra }) {
  const kuyruk = etiketKuyrugu(user);
  kuyruk[sonra.ilac_id] = sonra.adet;
  ayarYaz(kuyrukAnahtari(user), JSON.stringify(kuyruk));
  return sonra;
}

function giderOnizle({ user }, girdi) {
  const { gider, hata: mesaj } = giderHazirla(user.sube_id, girdi);
  if (mesaj) hata(400, mesaj);
  if (kilitliMi(gider.tarih)) hata(409, 'Gider tarihi muhasebeye kapatılmış bir dönemde');
  return { once: null, sonra: gider, fark: [
    fark('Kategori', null, { kira: 'Kira', fatura: 'Fatura', maas: 'Maaş', vergi: 'Vergi', tedarik: 'Tedarik', diger: 'Diğer' }[gider.kategori]),
    fark('Tutar', null, para(gider.tutar)), fark('Tarih', null, tarih(gider.tarih)),
    ...(gider.aciklama ? [fark('Açıklama', null, gider.aciklama)] : [])
  ] };
}

function siparisOnizle({ user }, girdi) {
  const plan = taslakKalemiHazirla(user.sube_id, girdi.siparis_id, girdi);
  if (plan.hata) hata(plan.kod, plan.hata);
  return { ...plan, id: girdi.siparis_id, surum: plan.taslak, hedef: '#' + girdi.siparis_id,
    fark: [fark(plan.once.urun, plan.once.adet, plan.sonra.adet),
      ...(plan.once.adet ? [] : [fark('Tahmini birim fiyat', null, para(plan.sonra.birim_fiyat))])] };
}

function kayit(ad, baslik, aciklama, tur, roller, girdi, calistir, onizle) {
  return { ad, baslik, aciklama, tur, roller, hastaVerisi: false, girdi, calistir, onizle };
}

const oku = (ad, baslik, aciklama, roller, islev, girdi = sema()) =>
  kayit(ad, baslik, aciklama, 'okuma', roller, girdi, ({ user }, veri) => islev(user, veri));
const yaz = (ad, baslik, aciklama, roller, girdi, onizle, uygula) =>
  kayit(ad, baslik, aciklama, 'yazma', roller, girdi, uygula, onizle);

const araclar = [
  ...SAYFALAR.map(([sayfa, baslik, roller, acikMi]) => ({
    ...kayit(`sayfa.${sayfa}`, baslik, 'Sayfayı aç', 'gezinme', roller, sema(), () => ({ sayfa })),
    acikMi
  })),
  oku('stok.ara', 'İlaç ve stok ara', 'Ürün adı, barkod, etken madde veya kategoriye göre ara', TUMU,
    (user, { sorgu }) => katalog(user, { q: sorgu }).map(urunOzet), arama),
  oku('stok.urun', 'Ürün stok durumu', 'Ürünün şubedeki stok adedi ve satış fiyatı', TUMU,
    (user, { ilac_id }) => urunOzet(urun(user, ilac_id)), urunGirdisi),
  oku('stok.fiyat', 'Ürün satış fiyatı', 'Ürünün satış fiyatını göster', TUMU, (user, { ilac_id }) => {
    const { ad, satis_fiyati } = urun(user, ilac_id);
    return { ad, satis_fiyati };
  }, urunGirdisi),
  oku('stok.kritik', 'Kritik stok listesi', 'Kritik eşiğe ulaşan ilk 25 ürün', TUMU,
    (user) => katalog(user, { filtre: 'kritik' }).map(urunOzet)),
  oku('stok.miad', 'Miadı yaklaşanlar', 'Önümüzdeki 30 günde son kullanma tarihi dolacak partiler', TUMU,
    (user) => sktUyarilari(user.sube_id, LIMIT, 0, true)
      .map(({ id, ad, parti_no, skt, stok }) => ({ ilac_id: id, ad, parti_no, skt, stok }))),
  oku('stok.ozet', 'Stok uyarı özeti', 'Ürün, kritik stok ve son kullanma uyarısı sayıları', TUMU,
    (user) => katalogOzeti(user.sube_id)),
  oku('stok.fiyat-degisen', 'Fiyatı değişen ürünler', 'Son 7 günde fiyatı değişen ilk 25 ürün', TUMU,
    (user) => katalog(user, { degisen_gun: 7 }).map(urunOzet)),
  oku('satis.bugun', 'Bugünkü satış özeti', 'Yerel güne göre satış adedi, ciro ve ödeme özeti', TUMU, (user) => {
    const { bitis, satis_adedi, ciro, odeme_dagilimi, tahmini_kar } = satisOzeti(user.sube_id, 1);
    const sonuc = { tarih: bitis, satis_adedi, ciro, odeme_dagilimi };
    if (maliyetGorebilirMi(user.rol)) sonuc.tahmini_kar = tahmini_kar;
    return sonuc;
  }),
  oku('satis.en-cok', 'En çok satanlar', 'Seçilen dönemde en çok satan 5 ürün', TUMU,
    (user, { gun = 30 }) => satisOzeti(user.sube_id, gun).en_cok_satanlar, sema({ gun: adet('Gün sayısı', 90) }, [])),
  oku('tedarikci.ara', 'Tedarikçi ara', 'Tedarikçi firma kayıtlarını ara', TUMU,
    (_user, { sorgu }) => tedarikcileriAra(sorgu).slice(0, LIMIT).map(({ id, firma_adi }) => ({ id, firma_adi })), arama),
  oku('siparis.acik', 'Açık siparişler', 'Bekleyen, gönderilen veya kısmen teslim alınan siparişler', YONETIM,
    (user) => siparisOzeti(user, { acik: true })),
  oku('siparis.taslaklar', 'Sipariş taslakları', 'Henüz gönderilmemiş siparişleri listele', YONETIM,
    (user) => siparisOzeti(user, { durum: 'beklemede' })),
  oku('fatura.ara', 'Alış faturası ara', 'Alış faturası üst bilgilerini tedarikçi, numara veya ürünle ara', YONETIM,
    (user, { sorgu }) => faturaListesi(user, sorgu), arama),
  oku('yedek.durum', 'Otomatik yedek durumu', 'Yerel otomatik yedek sayısı ve son yedek zamanı', ADMIN, () => {
    const liste = otomatikYedekleriListele();
    return { otomatik_acik: process.env.ECZANEM_OTOMATIK_YEDEK !== '0', yedek_sayisi: liste.length, son_yedek: liste[0]?.tarih ?? null };
  }),
  oku('yedek.dogrulama', 'Son yedek doğrulaması', 'Daha önce yapılan geri yükleme testinin durumu', ADMIN, () => {
    const sonuc = sonYedekDogrulama();
    return sonuc ? { zaman: sonuc.zaman, basarili: sonuc.basarili } : { durum: 'Henüz doğrulama yapılmadı' };
  }),
  oku('sistem.saglik', 'Sistem sağlığı', 'Sunucu sürümü, çalışma süresi ve veritabanı boyutu', ADMIN, sistemSagligi),
  { ...yaz('siparis.urun-ekle', 'Sipariş taslağına ürün ekle', 'Bekleyen siparişte ürün adedini artır', YONETIM,
    sema({ siparis_id: kimlik('Sipariş numarası'), ilac_id: kimlik('Ürün numarası'),
      istenen_adet: adet('Eklenecek adet', URUN_SINIRLARI.EN_BUYUK_ADET) }),
    siparisOnizle, (_baglam, plan) => taslakKalemiEkle(plan)), sayfa: 'siparisler' },
  { ...yaz('etiket.kuyruga-ekle', 'Etiket kuyruğuna ekle', 'Raf Etiketleri seçimine ürün ve adet ekle', TUMU,
    sema({ ilac_id: kimlik('Ürün numarası'), adet: adet('Eklenecek etiket adedi', 99) }), etiketHazirla, etiketEkle), sayfa: 'etiketler' },
  { ...yaz('gider.ekle', 'Gider kaydı ekle', 'Şube için yeni bir gider kaydı oluştur', YONETIM,
    sema({ kategori: { type: 'string', enum: KATEGORILER, description: 'Kategori' },
      tutar: { type: 'number', exclusiveMinimum: 0, maximum: 1e9, description: 'Tutar (TL)' },
      tarih: metin('Tarih (YYYY-AA-GG, boşsa bugün)', 10),
      aciklama: metin('Açıklama (isteğe bağlı)', 500) }, ['kategori', 'tutar']),
    giderOnizle, (_baglam, { sonra }) => giderEkle(sonra)), sayfa: 'giderler' },
  ...yazanAraclar({ yaz, sema, metin, adet, kimlik, hata, YONETIM, TUMU }),
  ...servisAraclari({ yaz, sema, metin, adet, kimlik, hata, YONETIM, TUMU })
];

// ---------------------------------------------------------------------------------------------
// Fatura paketi 28: finans asistanı (şartname 23, 27, 30, 36 TEST 9-10, 40).
// Rakamlar yalnız ortak hesap servislerinden gelir: Ay Sonu Alış Özeti (alisRaporu, ekran ve çıktılarla aynı
// kaynak seçimi ve rapor kimliği), alış geçmişi (alisGecmisi) ve stok analizi (alisStokAnalizi). Burada yeni
// tutar hesaplanmaz. Kart sunucuda kurulur; dönem, şube, filtreler, kaynak referansı ve kayıt bağlantıları
// zorunludur (kartDogrula). Araçlar yalnız oturumdaki şubeyi okur ve hasta/müşteri tablosuna dokunmaz.
const SUZGECLER = ['bugun', 'dun', 'bu_hafta', 'gecen_hafta', 'bu_ay', 'gecen_ay', 'son_30_gun', 'son_90_gun', 'son_6_ay', 'bu_yil', 'gecen_yil'];
const SUZGEC_ADLARI = { bugun: 'Bugün', dun: 'Dün', bu_hafta: 'Bu hafta', gecen_hafta: 'Geçen hafta', bu_ay: 'Bu ay', gecen_ay: 'Geçen ay',
  son_30_gun: 'Son 30 gün', son_90_gun: 'Son 90 gün', son_6_ay: 'Son 6 ay', bu_yil: 'Bu yıl', gecen_yil: 'Geçen yıl', ay: 'Ay', ozel: 'Özel aralık' };
const KAYIT_SAYFASI = { fatura: 'faturalar', mal_kabul: 'mal-kabul', cari_hareket: 'tedarikciler', tedarikci: 'tedarikciler', urun: 'stok-analizi', rapor: 'faturalar' };
const KAYIT_ADI = { fatura: 'Fatura', mal_kabul: 'Mal kabul', cari_hareket: 'Cari hareket', tedarikci: 'Tedarikçi', urun: 'Ürün', rapor: 'Rapor' };
const BIRIMLER = new Set(['adet', 'yuzde', 'gun']);
const KART_SINIRI = 10;
const RAPOR_FILTRELERI = [
  { alan: 'Belge durumu', deger: 'Yalnız onaylı, iptal edilmemiş belgeler; onaysızlar toplama girmez' },
  { alan: 'Alış dönemi', deger: 'Belge tarihi' },
];
const KONTROL_KODLARI = ['odenmemis', 'yaklasan_vade', 'stoga_aktarilmamis', 'ekstre_farki', 'eksik_kampanya', 'eksik_teslimat',
  'onay_bekleyen', 'okunamayan', 'tekrarlanan', 'olagan_disi_maliyet'];
const donemAlanlari = {
  suzgec: { type: 'string', enum: SUZGECLER, description: 'Tarih süzgeci' },
  ay: metin('Ay (YYYY-AA)', 7),
};
const donemSemasi = (ek = {}, zorunlu = []) => sema({ ...donemAlanlari, ...ek }, zorunlu);

const gunMu = (g) => typeof g === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(g);

function finansDonemi(girdi) {
  const ay = girdi.ay ?? null;
  const suzgec = girdi.suzgec ?? (ay ? null : 'bu_ay');
  if (ay && girdi.suzgec) hata(400, 'Ay ve tarih süzgeci birlikte seçilemez');
  const donem = require('../alisRaporu').donemCoz(ay ? { ay } : { suzgec }, yerelGun());
  if (donem.hata) hata(400, donem.hata);
  return donem;
}

const donemKarti = (d) => ({ bas: d.bas, bit: d.bit, ay: d.ay ?? null, suzgec: d.suzgec,
  etiket: `${SUZGEC_ADLARI[d.suzgec] ?? 'Dönem'}${d.suzgec === 'ay' ? ' ' + d.ay : ''} (${d.bas} – ${d.bit})` });

// Ekran (GET /api/aylik-rapor/alis) ve çıktılarla aynı seçim: kapanmış ayda son arşiv sürümü, aksi halde canlı hesap.
async function alisRaporuAl(user, donem) {
  const AR = require('../alisRaporu');
  const C = require('../alisRaporCiktilari');
  const kapali = Boolean(donem.ay) && donem.ay < AR.oAy();
  const arsiv = kapali ? AR.sonSurum(user.sube_id, donem.ay) : null;
  const rapor = arsiv ? arsiv.veri : await require('../agirIs').calistir('alisRaporu',
    { subeId: user.sube_id, ...donem, bugun: kapali ? donem.bit : yerelGun() });
  if (rapor?.sube_id !== user.sube_id) hata(500, 'Rapor şubesi uyuşmuyor');
  const kimlik = C.raporKimligi(user.sube_id, donem, arsiv ? 'arsiv' : 'canli', arsiv?.meta ?? null, rapor);
  return { rapor, kimlik };
}

function raporKaynagi(kimlik, rapor) {
  return { hesap: 'Ay Sonu Alış Özeti', referans: kimlik.no, tur: kimlik.kaynak, surum: kimlik.surum, durum: rapor.durum, haric: [haricAyrintisi(rapor)].filter(Boolean) };
}

function kayitBag(tur, id, etiket) {
  const api = tur === 'fatura' ? `/api/faturalar/${id}` : tur === 'mal_kabul' ? `/api/mal-kabul/${id}` : null;
  return { tur, id, etiket: String(etiket ?? `${KAYIT_ADI[tur]} #${id}`), sayfa: KAYIT_SAYFASI[tur], api };
}

function belgeKayitlari(rapor, belgeler = rapor.belge_kimlikleri) {
  const no = new Map((rapor.belge_kimlikleri || []).map((b) => [`${b.kaynak}:${b.id}`, b.fatura_no]));
  const gorulen = new Set();
  const sonuc = [];
  for (const b of belgeler || []) {
    const anahtar = `${b.kaynak}:${b.id}`;
    if (gorulen.has(anahtar) || !['fatura', 'mal_kabul'].includes(b.kaynak)) continue;
    gorulen.add(anahtar);
    sonuc.push(kayitBag(b.kaynak, b.id, b.fatura_no ?? no.get(anahtar)));
  }
  return sonuc;
}

const deger = (etiket, d, birim) => ({ etiket, deger: d ?? null, birim });

function kartKur(user, { baslik, donem, filtreler = [], kaynak, ozet = [], liste = [], kayitlar = [], notlar = [], indir = [] }) {
  const sube = db.prepare('SELECT ad FROM subeler WHERE id = ?').get(user.sube_id);
  const tumKayitlar = kayitlar.length;
  return kartDogrula({
    tur: 'finans', baslik, donem, sube: { id: user.sube_id, ad: sube?.ad ?? null }, filtreler, kaynak, ozet,
    liste: liste.slice(0, KART_SINIRI), liste_toplam: liste.length, kayitlar: kayitlar.slice(0, KART_SINIRI),
    kayit_toplam: tumKayitlar, notlar: notlar.filter(Boolean), indir,
  }, user);
}

// Yanıt şeması: bunlardan biri eksikse kart gösterilmez. Rakamlar sayı ya da null'dur (null "Hesaplanamadı").
function kartDogrula(kart, user) {
  const sayiMi = (v) => v === null || (typeof v === 'number' && Number.isFinite(v));
  const birimMi = (b) => BIRIMLER.has(b) || (typeof b === 'string' && /^[A-Z]{3}$/.test(b));
  const gecerli = kart && kart.tur === 'finans' && typeof kart.baslik === 'string' && kart.baslik &&
    kart.donem && gunMu(kart.donem.bas) && gunMu(kart.donem.bit) && kart.donem.bas <= kart.donem.bit && typeof kart.donem.etiket === 'string' &&
    kart.sube && Number.isSafeInteger(kart.sube.id) && kart.sube.id === user?.sube_id &&
    Array.isArray(kart.filtreler) && kart.filtreler.every((f) => typeof f?.alan === 'string' && typeof f.deger === 'string') &&
    kart.kaynak && typeof kart.kaynak.hesap === 'string' && typeof kart.kaynak.referans === 'string' && kart.kaynak.referans &&
    Array.isArray(kart.ozet) && kart.ozet.every((s) => typeof s?.etiket === 'string' && sayiMi(s.deger) && birimMi(s.birim)) &&
    Array.isArray(kart.liste) && kart.liste.every((s) => typeof s?.ad === 'string' &&
      (!Object.hasOwn(s, 'deger') || (sayiMi(s.deger) && birimMi(s.birim)))) &&
    Array.isArray(kart.kayitlar) && kart.kayitlar.every((k) => Object.hasOwn(KAYIT_SAYFASI, k?.tur) &&
      Number.isSafeInteger(k.id) && typeof k.etiket === 'string') &&
    Array.isArray(kart.notlar) && kart.notlar.every((n) => typeof n === 'string') &&
    Array.isArray(kart.indir) && kart.indir.every((x) => typeof x?.etiket === 'string' && /^\/api\/aylik-rapor\/alis\/cikti\?[\w=&-]+$/.test(x.url));
  if (!gecerli) hata(500, 'Finans kartı eksik veya geçersiz');
  return kart;
}

function durumNotu(rapor) {
  return rapor.durum === 'kesin' ? null
    : 'Rapor kontrol bekliyor: onaysız, okunamayan ya da tutarı eksik kayıtlar toplamlara girmedi.';
}

// Aynı notun sayılı hali. Dış hizmet notları da gördüğü için ayrı durur; pencere yalnız yerel kartta gösterir (finansYaniti).
function haricAyrintisi(rapor) {
  if (rapor.durum === 'kesin') return null;
  const say = (kod) => rapor.f_kontrol?.find((x) => x.kod === kod)?.adet || 0;
  const haric = [['onay_bekleyen', 'onaysız'], ['okunamayan', 'okunamayan'], ['haric_belge', 'tarihi, para birimi ya da tutarı eksik']]
    .flatMap(([kod, ad]) => (say(kod) ? [`${say(kod)} ${ad}`] : []));
  if (haric.length) return `Rapor kontrol bekliyor: ${haric.join(', ')} kayıt toplamlara girmedi.`;
  return say('ekstre_farki') ? `Rapor kontrol bekliyor: çözülmemiş ${say('ekstre_farki')} depo ekstresi farkı var.` : null;
}

function genelSatirlari(rapor, alanlar) {
  return rapor.a_genel.flatMap((g) => alanlar.map(([alan, etiket, birim]) =>
    deger(etiket, g[alan], birim === 'para' ? g.para_birimi : birim)));
}

const GENEL_ALANLAR = [
  ['belge_adedi', 'Belge sayısı', 'adet'], ['toplam', 'KDV dahil net alış', 'para'], ['kdv_haric', 'KDV hariç net alış', 'para'],
  ['kdv', 'KDV', 'para'], ['iade', 'İade', 'para'], ['fiyat_farki', 'Fiyat farkı', 'para'], ['odeme', 'Ödeme', 'para'],
  ['donem_sonu_borc', 'Dönem sonu borcu', 'para'], ['vadesi_gecmis_borc', 'Vadesi geçmiş borç', 'para'],
  ['yaklasan_odeme', '7 gün içinde vadesi gelen', 'para'],
];

async function finansOzet(user, girdi) {
  const donem = finansDonemi(girdi);
  const { rapor, kimlik } = await alisRaporuAl(user, donem);
  const yo = rapor.yonetici_ozeti;
  return kartKur(user, {
    baslik: 'Alış özeti', donem: donemKarti(donem), filtreler: RAPOR_FILTRELERI, kaynak: raporKaynagi(kimlik, rapor),
    ozet: genelSatirlari(rapor, GENEL_ALANLAR),
    liste: yo.oncelikler.map((o) => ({ ad: `Öncelik: ${o.baslik}`, deger: o.adet, birim: 'adet' })),
    kayitlar: belgeKayitlari(rapor), notlar: [durumNotu(rapor), ...yo.maddeler],
  });
}

const URUN_SIRALARI = {
  tutar: ['en_yuksek_tutarli', 'tutar_kdv_haric', 'para', 'En yüksek tutarlı ürünler (KDV hariç)'],
  birim_maliyet: ['en_pahali', 'birim_maliyet_kdv_haric', 'para', 'Birim maliyeti en yüksek ürünler (KDV hariç)'],
  adet: ['en_cok_alinan', 'toplam_adet', 'adet', 'En çok alınan ürünler (ücretli + bedelsiz adet)'],
  bedelsiz: ['en_cok_alinan', 'bedelsiz_adet', 'adet', 'Bedelsiz (mal fazlası) gelen ürünler'],
};

async function finansUrunler(user, girdi) {
  const donem = finansDonemi(girdi);
  const [listeAdi, alan, birim, baslik] = URUN_SIRALARI[girdi.siralama];
  const { rapor, kimlik } = await alisRaporuAl(user, donem);
  const b = rapor.b_urun;
  const urunler = b[listeAdi].filter((u) => girdi.siralama !== 'bedelsiz' || u.bedelsiz_adet > 0);
  if (girdi.siralama === 'bedelsiz') urunler.sort((x, y) => y.bedelsiz_adet - x.bedelsiz_adet);
  return kartKur(user, {
    baslik, donem: donemKarti(donem), kaynak: raporKaynagi(kimlik, rapor),
    filtreler: [...RAPOR_FILTRELERI, { alan: 'Belge türü', deger: 'Alış faturası satırları' }],
    ozet: [deger('Farklı ürün', b.farkli_urun, 'adet'), deger('Ücretli adet', b.toplam_ucretli_adet, 'adet'),
      deger('Bedelsiz (mal fazlası) adet', b.toplam_bedelsiz_adet, 'adet')],
    liste: urunler.map((u) => ({ ad: u.ad || 'Adı okunamayan ürün', deger: u[alan] ?? null, birim: birim === 'para' ? u.para_birimi : 'adet' })),
    kayitlar: belgeKayitlari(rapor, urunler.flatMap((u) => u.belgeler.map((x) => ({ kaynak: x.kaynak, id: x.id })))),
    notlar: [durumNotu(rapor), girdi.siralama === 'birim_maliyet' ? require('../alisGecmisi').GECMIS_UYARISI : null],
  });
}

// Süzülmüş satırların para birimine göre toplamı; bir tutar bilinmiyorsa toplam da bilinmez.
function paraToplamlari(satirlar, etiket) {
  const toplam = new Map();
  for (const { tutar, para_birimi: p } of satirlar) {
    const n = toplam.has(p) ? toplam.get(p) : 0;
    toplam.set(p, n === null || !Number.isFinite(tutar) ? null : n + Math.round(tutar * 100));
  }
  return [...toplam].map(([p, kurus]) => deger(etiket, kurus === null ? null : kurus / 100, p));
}

// Depo borcu cari hesaptan gelir; cariye henüz işlenmemiş faturalar bu toplamda yoktur.
function islenmemisNotu(user) {
  const n = require('../odemeSekliServis').acikBorclar(user.sube_id).borclar.filter((b) => b.kaynak === 'fatura').length;
  return n ? `${n} fatura henüz onaylanmadığı ya da cari hesaba işlenmediği için borca girmedi.` : null;
}

async function finansTedarikciler(user, girdi) {
  const donem = finansDonemi(girdi);
  const { rapor, kimlik } = await alisRaporuAl(user, donem);
  const borc = girdi.siralama === 'borc';
  const alan = borc ? 'kalan_borc' : 'toplam';
  const uyar = girdi.tedarikci ? firmaUyar(girdi.tedarikci) : null;
  const kaynak = raporKaynagi(kimlik, rapor);
  const islenmemis = borc && !uyar ? islenmemisNotu(user) : null;
  if (islenmemis) kaynak.haric.push(islenmemis);
  const liste = rapor.c_tedarikci.filter((t) => (borc ? t.kalan_borc !== 0 : t.belge_adedi > 0) && (!uyar || uyar(t.tedarikci)))
    .sort((a, b) => (b[alan] ?? -Infinity) - (a[alan] ?? -Infinity));
  return kartKur(user, {
    baslik: borc ? 'Depolara kalan borç' : 'Tedarikçilere göre alış', donem: donemKarti(donem), kaynak,
    filtreler: [...RAPOR_FILTRELERI, { alan: 'Sıralama', deger: borc ? 'Dönem sonu kalan borç' : 'KDV dahil net alış' },
      ...(uyar ? [{ alan: 'Tedarikçi', deger: girdi.tedarikci }] : [])],
    // Tek firma sorulduğunda genel toplam gösterilmez; yalnız o firmanın toplamı yazılır.
    ozet: uyar ? paraToplamlari(liste.map((t) => ({ tutar: t[alan], para_birimi: t.para_birimi })), borc ? 'Kalan borç' : 'KDV dahil net alış') : genelSatirlari(rapor, borc ? [['donem_sonu_borc', 'Dönem sonu borcu', 'para'], ['odeme', 'Ödeme', 'para']]
      : [['toplam', 'KDV dahil net alış', 'para'], ['belge_adedi', 'Belge sayısı', 'adet']]),
    liste: liste.map((t) => ({ ad: t.tedarikci, deger: t[alan], birim: t.para_birimi })),
    kayitlar: [...belgeKayitlari(rapor, liste.flatMap((t) => t.belgeler)),
      ...liste.filter((t) => Number.isSafeInteger(t.tedarikci_id)).map((t) => kayitBag('tedarikci', t.tedarikci_id, t.tedarikci))],
    notlar: [durumNotu(rapor), borc ? 'İadeler ödeme sayılmaz; borç cari hareketlerden hesaplanır.' : null],
  });
}

function kontrolSatiri(kod, x) {
  switch (kod) {
  case 'odenmemis':
  case 'yaklasan_vade':
    return { ad: [x.firma_adi, x.belge_no].filter(Boolean).join(' · ') || 'Cari borç', deger: x.kalan ?? null, birim: x.para_birimi || 'TRY', vade: x.vade ?? null };
  case 'eksik_kampanya':
    return { ad: x.fatura_no || `Fatura #${x.id}`, deger: Number.isFinite(Number(x.kesin_kayip)) ? Number(x.kesin_kayip) : null, birim: 'TRY' };
  case 'eksik_teslimat':
    return { ad: [x.fatura_no, x.urun_adi].filter(Boolean).join(' · '), deger: x.eksik_adet ?? null, birim: 'adet' };
  case 'ekstre_farki':
    return { ad: [x.tedarikci, x.kategori, x.durum].filter(Boolean).join(' · ') || 'Ekstre farkı' };
  case 'olagan_disi_maliyet':
    return { ad: x.ad || 'Ürün', deger: x.son_maliyet ?? null, birim: x.para_birimi || 'TRY' };
  default:
    return { ad: [x.fatura_no, x.tedarikci_ad].filter(Boolean).join(' · ') || `Kayıt #${x.id ?? ''}` };
  }
}

function kontrolKayitlari(kod, kayitlar) {
  return kayitlar.flatMap((x) => {
    if (kod === 'odenmemis' || kod === 'yaklasan_vade') return Number.isSafeInteger(x.hareket_id) ? [kayitBag('cari_hareket', x.hareket_id, x.belge_no)] : [];
    if (Array.isArray(x.belgeler)) return x.belgeler.filter((b) => b.kaynak === 'fatura').map((b) => kayitBag('fatura', b.id, x.fatura_no));
    if (x.baglanti?.fatura_id) return [kayitBag('fatura', x.baglanti.fatura_id)];
    return ['fatura', 'mal_kabul'].includes(x.kaynak) && Number.isSafeInteger(x.id) ? [kayitBag(x.kaynak, x.id, x.fatura_no)] : [];
  });
}

async function finansKontrol(user, girdi) {
  const donem = finansDonemi(girdi);
  const { rapor, kimlik } = await alisRaporuAl(user, donem);
  let k = rapor.f_kontrol.find((x) => x.kod === girdi.kod);
  if (!k) hata(404, 'Kontrol listesi bulunamadı');
  if (girdi.vade) {
    if (k.kod !== 'odenmemis') hata(400, 'Vade süzgeci yalnız ödenmemiş faturalarda kullanılır');
    const gun = rapor.donem.referans_gun;
    const kayitlar = k.kayitlar.filter((x) => x.vade && (girdi.vade === 'gelen' ? x.vade <= gun : x.vade < gun));
    k = { ...k, kayitlar, adet: kayitlar.length, baslik: girdi.vade === 'gelen' ? 'Vadesi gelen ödenmemiş faturalar' : 'Vadesi geçmiş faturalar' };
  }
  const vadeli = ['odenmemis', 'yaklasan_vade'].includes(k.kod);
  const ozet = [deger('Kayıt sayısı', k.adet, 'adet'),
    ...(k.kod === 'yaklasan_vade' ? genelSatirlari(rapor, [['yaklasan_odeme', '7 gün içinde vadesi gelen', 'para']]) : []),
    ...(girdi.vade ? paraToplamlari(k.kayitlar.map((x) => ({ tutar: x.kalan, para_birimi: x.para_birimi })), 'Toplam açık tutar') : k.kod === 'odenmemis' ? genelSatirlari(rapor, [['donem_sonu_borc', 'Dönem sonu borcu', 'para'],
      ['vadesi_gecmis_borc', 'Vadesi geçmiş borç', 'para']]) : [])];
  return kartKur(user, {
    baslik: k.baslik, donem: donemKarti(donem), kaynak: raporKaynagi(kimlik, rapor),
    filtreler: [...RAPOR_FILTRELERI, { alan: 'Kontrol', deger: k.baslik },
      ...(vadeli ? [{ alan: 'Vade', deger: `Referans gün ${rapor.donem.referans_gun}; ödeme ve iade kayıtları düşülmüş açık tutar` }] : [])],
    ozet,
    liste: k.kayitlar.map((x) => {
      const { vade, ...satir } = kontrolSatiri(k.kod, x);
      return vade ? { ...satir, ek: `Vade ${vade}` } : satir;
    }),
    kayitlar: kontrolKayitlari(k.kod, k.kayitlar),
    notlar: [durumNotu(rapor), k.kod === 'eksik_kampanya' ? 'Kesin kampanya ve mal fazlası kaybı fatura bazında listelenir.' : null],
  });
}

async function finansDegisim(user, girdi) {
  const donem = finansDonemi(girdi);
  if (!donem.ay) hata(400, 'Harcama değişimi yalnız ay için hesaplanır');
  const { rapor, kimlik } = await alisRaporuAl(user, donem);
  const d = rapor.degisim;
  const ozet = [];
  const liste = [];
  for (const p of d?.para_birimleri ?? []) {
    ozet.push(deger(`${d.onceki_ay} KDV dahil net alış`, p.onceki_toplam, p.para_birimi),
      deger(`${donem.ay} KDV dahil net alış`, p.guncel_toplam, p.para_birimi),
      deger('Fark', p.hesaplanabilir ? p.toplam_fark : null, p.para_birimi),
      deger('Değişim', p.hesaplanabilir ? p.degisim_yuzde : null, 'yuzde'));
    for (const b of p.bilesenler) liste.push({ ad: b.ad, deger: b.tutar, birim: p.para_birimi });
  }
  if (d?.toplam_harcama) {
    ozet.push(deger('Toplam harcama farkı (alış + gider)', d.toplam_harcama.fark, d.toplam_harcama.para_birimi));
  }
  return kartKur(user, {
    baslik: 'Harcama değişiminin nedenleri', donem: donemKarti(donem), kaynak: raporKaynagi(kimlik, rapor),
    filtreler: [...RAPOR_FILTRELERI, { alan: 'Karşılaştırma', deger: d ? `${d.onceki_ay} → ${donem.ay}` : 'Hesaplanamadı' }],
    ozet, liste, kayitlar: belgeKayitlari(rapor),
    notlar: [durumNotu(rapor), d ? null : 'Değişim bu ay için hesaplanamadı.',
      donem.ay >= require('../alisRaporu').oAy() ? 'Ay henüz tamamlanmadı; değerler değişebilir.' : null,
      d?.toplam_harcama?.not ?? null],
  });
}

async function finansKarsilastir(user, { ay_sayisi = 3 }) {
  const AR = require('../alisRaporu');
  const aylar = Array.from({ length: ay_sayisi }, (_, i) => AR.ayKaydir(AR.oAy(), i - ay_sayisi));
  const ozet = [];
  const kayitlar = [];
  const referanslar = [];
  const notlar = [];
  let kontrol = false;
  for (const ay of aylar) {
    const donem = finansDonemi({ ay });
    const { rapor, kimlik } = await alisRaporuAl(user, donem);
    referanslar.push(kimlik.no);
    kontrol ||= rapor.durum !== 'kesin';
    ozet.push(...genelSatirlari(rapor, [['toplam', `${ay} KDV dahil net alış`, 'para'], ['kdv_haric', `${ay} KDV hariç net alış`, 'para']]));
    if (!rapor.a_genel.some((g) => g.belge_adedi > 0)) notlar.push(`${ay}: kesinleşmiş alış belgesi yok.`);
    kayitlar.push(...belgeKayitlari(rapor).slice(0, 3));
  }
  const ilk = finansDonemi({ ay: aylar[0] });
  const son = finansDonemi({ ay: aylar.at(-1) });
  return kartKur(user, {
    baslik: `Son ${ay_sayisi} tamamlanmış ayın alış maliyeti`, donem: { bas: ilk.bas, bit: son.bit, ay: null, suzgec: 'ozel',
      etiket: `${aylar[0]} – ${aylar.at(-1)} (${ilk.bas} – ${son.bit})` },
    filtreler: [...RAPOR_FILTRELERI, { alan: 'Aylar', deger: aylar.join(', ') }],
    kaynak: { hesap: 'Ay Sonu Alış Özeti', referans: referanslar.join(' · '), tur: 'karma', surum: null, durum: kontrol ? 'kontrol_bekliyor' : 'kesin' },
    ozet, kayitlar,
    notlar: [kontrol ? 'En az bir ayın raporu kontrol bekliyor.' : null, ...notlar, 'Süren ay karşılaştırmaya alınmadı.'],
  });
}

function finansFiyatGecmisi(user, { ilac_id }) {
  const { fiyatGecmisi } = require('../alisGecmisi');
  const urunSatiri = db.prepare('SELECT id, ad FROM ilaclar WHERE id = ?').get(ilac_id);
  if (!urunSatiri) hata(404, 'Ürün bulunamadı');
  const bugun = yerelGun();
  const g = fiyatGecmisi(db, user.sube_id, ilac_id, { bugun });
  const grup = g.gruplar[0];
  const noktalar = grup ? grup.noktalar.slice(-5).reverse() : [];
  const kayitlar = noktalar.flatMap((n) => n.baglanti?.tur === 'fatura' ? [kayitBag('fatura', n.baglanti.fatura_id, n.belge_no)]
    : n.baglanti?.tur === 'mal_kabul' ? [kayitBag('mal_kabul', n.baglanti.mal_kabul_id, n.belge_no)] : []);
  return kartKur(user, {
    baslik: `Son ${noktalar.length || 5} alış fiyatı: ${urunSatiri.ad}`,
    donem: { bas: noktalar.at(-1)?.tarih ?? bugun, bit: bugun, ay: null, suzgec: 'ozel',
      etiket: `${noktalar.at(-1)?.tarih ?? bugun} – ${bugun}` },
    filtreler: [{ alan: 'Belge durumu', deger: 'Onaylı alış faturaları ve faturasız eski mal kabuller' },
      { alan: 'Vergi', deger: g.vergi_bazi === 'kdv_haric' ? 'KDV hariç birim maliyet' : 'KDV dahil birim maliyet' },
      ...(grup ? [{ alan: 'Ambalaj/birim', deger: [grup.ambalaj, grup.birim].filter(Boolean).join(' · ') || 'Katalog birimi' }] : [])],
    kaynak: { hesap: 'Alış geçmişi', referans: `alis-gecmisi:urun:${ilac_id}`, tur: 'canli', surum: null, durum: grup ? 'kesin' : 'veri_yok' },
    ozet: grup ? [deger('Alım sayısı (tüm geçmiş)', grup.alim_sayisi, 'adet'),
      deger('Ağırlıklı ortalama birim maliyet (tüm geçmiş)', grup.agirlikli_ortalama, grup.para_birimi)] : [],
    liste: noktalar.map((n) => ({ ad: `${n.tarih} · ${n.depo || 'Depo belirtilmemiş'}`, deger: n.birim_maliyet, birim: grup.para_birimi })),
    kayitlar: [...kayitlar, kayitBag('urun', ilac_id, urunSatiri.ad)],
    notlar: [grup ? null : 'Bu ürün için şubede doğrulanmış alış kaydı yok.', g.uyari,
      g.gruplar.length > 1 ? `Bu ürünün ${g.gruplar.length - 1} başka ambalaj/birim grubu var; yalnız en son alınan grup gösterildi.` : null],
  });
}

async function finansFazlaStok(user) {
  const { ETIKETLER } = require('../alisStokAnalizi');
  const a = await require('../agirIs').calistir('alisStokAnalizi', { tur: 'liste', subeId: user.sube_id,
    sorgu: { etiket: 'fazla_stok', limit: String(KART_SINIRI * 5) } });
  if (a?.hata) hata(400, a.hata);
  const bas = new Date(Date.parse(a.bugun + 'T00:00:00Z') - (a.gun - 1) * 86400000).toISOString().slice(0, 10);
  return kartKur(user, {
    baslik: ETIKETLER.fazla_stok, donem: { bas, bit: a.bugun, ay: null, suzgec: 'ozel', etiket: `Son ${a.gun} gün (${bas} – ${a.bugun})` },
    filtreler: [{ alan: 'Etiket', deger: `${ETIKETLER.fazla_stok}: mevcut stok 180 günden uzun yeter, son 90 günde en az 3 satış` }],
    kaynak: { hesap: 'Stok, satış ve kârlılık analizi', referans: `alis-stok-analizi:${a.bugun}:${a.gun}:fazla_stok`, tur: 'canli', surum: null, durum: 'kesin' },
    ozet: [deger('Ürün sayısı', a.toplam, 'adet')],
    liste: a.urunler.map((u) => ({ ad: u.ad, deger: u.stok?.kalan ?? null, birim: 'adet',
      ...(Number.isFinite(u.hiz?.yeterlilik_gun) && { ek: `Yaklaşık ${Math.round(u.hiz.yeterlilik_gun)} gün yeter` }) })),
    kayitlar: a.urunler.map((u) => kayitBag('urun', u.ilac_id, u.ad)),
    notlar: [a.aciklama],
  });
}

async function finansMuhasebe(user, girdi) {
  const donem = finansDonemi(girdi.ay || girdi.suzgec ? girdi : { suzgec: 'gecen_ay' });
  if (!donem.ay) hata(400, 'Muhasebe paketi ay için hazırlanır');
  const { rapor, kimlik } = await alisRaporuAl(user, donem);
  const sorgu = `ay=${donem.ay}${kimlik.surum ? `&surum=${kimlik.surum}` : ''}`;
  return kartKur(user, {
    baslik: `Muhasebe paketi: ${donem.ay}`, donem: donemKarti(donem), kaynak: raporKaynagi(kimlik, rapor),
    filtreler: RAPOR_FILTRELERI,
    ozet: genelSatirlari(rapor, [['toplam', 'KDV dahil net alış', 'para'], ['kdv', 'KDV', 'para'], ['odeme', 'Ödeme', 'para'],
      ['donem_sonu_borc', 'Dönem sonu borcu', 'para']]),
    kayitlar: belgeKayitlari(rapor),
    indir: [['Aylık özet PDF', `${sorgu}&bicim=pdf&tur=yonetici`], ['Ayrıntılı Excel', `${sorgu}&bicim=xlsx`],
      ['Genel özet CSV', `${sorgu}&bicim=csv`]].map(([etiket, q]) => ({ etiket, url: `/api/aylik-rapor/alis/cikti?${q}` })),
    notlar: [durumNotu(rapor), 'Seçimli ZIP paketi Alış Faturaları ekranındaki Ay Sonu Alış Özeti bölümünden indirilir.'],
  });
}

const finans = (ad, baslik, aciklama, roller, islev, girdi) =>
  ({ ...oku(ad, baslik, aciklama, roller, islev, girdi), kategori: 'finans', pencereyeOzel: true });

const FINANS_ARACLARI = [
  finans('finans.ozet', 'Alış özeti', 'Dönemin kesinleşmiş alış, ödeme, borç ve öncelikli işleri', ADMIN, finansOzet, donemSemasi()),
  finans('finans.urunler', 'Ürün alışları', 'Dönemde en çok harcanan, en pahalı ya da bedelsiz gelen ürünler', ADMIN, finansUrunler,
    donemSemasi({ siralama: { type: 'string', enum: Object.keys(URUN_SIRALARI), description: 'Sıralama' } }, ['siralama'])),
  finans('finans.tedarikciler', 'Tedarikçi alış ve borçları', 'Depolara göre alış ya da kalan borç', ADMIN, finansTedarikciler,
    donemSemasi({ siralama: { type: 'string', enum: ['alis', 'borc'], description: 'Sıralama' },
      tedarikci: metin('Yalnız bu firma (adın bir parçası)', 100) }, ['siralama'])),
  finans('finans.kontrol', 'Fatura kontrol listesi', 'Ödenmemiş, vadesi yaklaşan, stoğa işlenmemiş ya da ekstreyle uyuşmayan kayıtlar', ADMIN,
    finansKontrol, donemSemasi({ kod: { type: 'string', enum: KONTROL_KODLARI, description: 'Kontrol' },
      vade: { type: 'string', enum: ['gelen', 'gecmis'], description: 'Yalnız odenmemis için: vadesi bugün dahil gelmiş ya da geçmiş olanlar' } }, ['kod'])),
  finans('finans.degisim', 'Harcama değişimi', 'Ayın net alışının önceki aya göre değişimi ve nedenleri', ADMIN, finansDegisim, donemSemasi()),
  finans('finans.karsilastir', 'Aylık alış karşılaştırması', 'Tamamlanmış son ayların net alış toplamları', ADMIN, finansKarsilastir,
    sema({ ay_sayisi: adet('Ay sayısı', 12) }, [])),
  finans('finans.fiyat-gecmisi', 'Son alış fiyatları', 'Ürünün son beş gerçekleşmiş alış maliyeti (güncel teklif değildir)', YONETIM,
    finansFiyatGecmisi, urunGirdisi),
  finans('finans.fazla-stok', 'Gereğinden fazla stok', 'Satış hızına göre gereğinden fazla stoklanan ürünler', YONETIM, finansFazlaStok),
  finans('finans.muhasebe', 'Muhasebe paketi', 'Ayın muhasebeci raporu indirme bağlantıları', ADMIN, finansMuhasebe, donemSemasi()),
];

// Açık borçlar "Yaklaşan ödemeler" kartının sorgusundan gelir (routes/faturalar.js odeme-takvimi): cari borçlar ve
// henüz onaylanmamış ya da cariye işlenmemiş faturalar. Tarih süzgeci dışında kalan ve hiç sayılamayan kayıtlar da sayılır.
function vadeBorclari(user, { kod, vade }) {
  const bugun = yerelGun();
  const sinir = yerelGun(7);
  const { borclar } = require('../odemeSekliServis').acikBorclar(user.sube_id);
  const uyar = kod === 'yaklasan_vade' ? (v) => v >= bugun && v <= sinir : vade === 'gelen' ? (v) => v <= bugun : vade === 'gecmis' ? (v) => v < bugun : null;
  const satirlar = borclar.filter((b) => !uyar || (b.vade && uyar(b.vade)))
    .sort((a, b) => (a.vade || '9999').localeCompare(b.vade || '9999') || String(a.firma_adi || '').localeCompare(String(b.firma_adi || ''), 'tr-TR'));
  const vadesiz = uyar ? borclar.filter((b) => !b.vade).length : 0;
  const okunamayan = db.prepare(`SELECT COUNT(*) AS n FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL
    AND COALESCE(belge_turu, belge_tipi, 'alis') IN ('alis', 'hizmet', 'genel_gider') AND (durum IN ('bekliyor', 'okunuyor', 'hata')
      OR (durum IN ('okundu', 'kontrol') AND COALESCE(toplam, 0) <= 0))`).get(user.sube_id).n;
  return { satirlar, bugun, sinir, haric: [
    vadesiz ? `${vadesiz} açık borcun vadesi yazılı olmadığı için listeye girmedi.` : null,
    okunamayan ? `${okunamayan} fatura henüz okunmadığı, okunamadığı ya da tutarı eksik olduğu için listeye girmedi.` : null].filter(Boolean) };
}
const kurusTl = (k) => Number(k) / 100;
const onaysizNotu = (satirlar) => {
  const n = satirlar.filter((b) => b.onaysiz).length;
  return n ? `${iyelik(n)} henüz onaylanmadı.` : null;
};
// 1'i, 2'si, 3'ü, 6'sı, 10'u ...
function iyelik(n) {
  const ek = n % 10 ? ['', 'i', 'si', 'ü', 'ü', 'i', 'sı', 'si', 'i', 'u'][n % 10]
    : n % 100 ? ['', 'u', 'si', 'u', 'ı', 'si', 'ı', 'i', 'i', 'ı'][n % 100 / 10] : n % 1000 ? 'ü' : 'i';
  return `${n}'${ek}`;
}

function finansVade(user, girdi) {
  const { satirlar, bugun, sinir, haric } = vadeBorclari(user, girdi);
  const baslik = girdi.kod === 'yaklasan_vade' ? 'Önümüzdeki 7 gün içindeki vadeler'
    : girdi.vade === 'gelen' ? 'Vadesi gelen ödenmemiş faturalar' : girdi.vade === 'gecmis' ? 'Vadesi geçmiş faturalar' : 'Ödenmemiş faturalar';
  const yaklasan = girdi.kod === 'yaklasan_vade';
  return kartKur(user, {
    baslik, donem: { bas: bugun, bit: yaklasan ? sinir : bugun, ay: null, suzgec: 'ozel', etiket: yaklasan ? `Önümüzdeki 7 gün (${bugun} – ${sinir})` : `Bugün itibarıyla (${bugun})` },
    kaynak: { hesap: 'Ödeme takvimi', referans: `OT-${bugun}`, tur: 'canli', surum: null, durum: haric.length ? 'kontrol_bekliyor' : 'kesin' },
    filtreler: [{ alan: 'Vade', deger: `Referans gün ${bugun}; ödeme ve iade kayıtları düşülmüş açık tutar` },
      { alan: 'Belge durumu', deger: 'Onaylanmamış faturalar dahil' }],
    ozet: [deger('Kayıt sayısı', satirlar.length, 'adet'), ...paraToplamlari(satirlar.map((b) => ({ tutar: kurusTl(b.kalan_kurus), para_birimi: b.para_birimi })), 'Toplam açık tutar')],
    liste: satirlar.map((b) => ({ ad: [b.firma_adi, b.belge_no].filter(Boolean).join(' · ') || 'Cari borç', deger: kurusTl(b.kalan_kurus), birim: b.para_birimi,
      ek: (b.vade ? `Vade ${b.vade}` : 'Vadesi yazılı değil') + (b.onaysiz ? ' · onay bekliyor' : '') })),
    kayitlar: satirlar.map((b) => (b.fatura_id ? kayitBag('fatura', b.fatura_id, b.belge_no) : kayitBag('cari_hareket', b.hareket_id, b.belge_no))),
    notlar: [onaysizNotu(satirlar), ...haric],
  });
}

// Vadesi en eski açık borç: kart ilk 10 satırla sınırlı olduğu için tam listeden bulunur.
function finansEnAcil(user, girdi) {
  const { satirlar, haric } = vadeBorclari(user, girdi);
  const vade = satirlar[0]?.vade ?? null;
  return { vade, haric, satirlar: !vade ? [] : satirlar.filter((b) => b.vade === vade)
    .map(({ firma_adi, belge_no, kalan_kurus, para_birimi, onaysiz }) => ({ firma_adi, belge_no, kalan: kurusTl(kalan_kurus), para_birimi, onaysiz: Boolean(onaysiz) })) };
}

// Pencereye yeni araçlar kendiliğinden açılmaz. Menü araçları yalnızca sayfa anahtarı döndürür.
const PENCERE_OKUMA = new Set([
  'stok.fiyat', 'stok.kritik', 'stok.miad', 'stok.ozet', 'stok.fiyat-degisen',
  'siparis.acik', 'siparis.taslaklar',
]);
const donem = sema({ gun: adet('Gün sayısı', 90) });
const satisDonemi = sema({ ...donem.properties, geri: { type: 'integer', minimum: 0, maximum: 366,
  description: 'Dönemin son günü bugünden kaç gün önce (0: bugün, 1: dün)' } }, ['gun']);

// Şubenin gerçek toplamları: yalnız yerel yanıtlarda çalışır. SOHBET_ARACLARI'na ve saglayiciRaporu'na eklenmez.
const toplamlar = (ad) => (user, girdi) => require('./subeToplamlari')[ad](user, girdi);
const vadeSemasi = () => sema({ kod: { type: 'string', enum: ['odenmemis', 'yaklasan_vade'], description: 'Kontrol' },
  vade: { type: 'string', enum: ['gelen', 'gecmis'], description: 'Vade süzgeci' } }, ['kod']);
const YEREL_TOPLAMLAR = [
  oku('satis.toplam', 'Şube satış toplamı', 'Bütün satışların adedi, cirosu, kârı ve en çok satan ürünler', TUMU, (user, { gun, geri = 0 }) => {
    const sonuc = satisOzeti(user.sube_id, gun, geri, { tumSatislar: true, kar: maliyetGorebilirMi(user.rol) });
    delete sonuc.odeme_dagilimi; // ödeme türleri satis.odeme aracındadır
    return sonuc;
  }, satisDonemi),
  oku('satis.odeme', 'Ödeme türüne göre satış', 'Nakit, kart, veresiye ve diğer ödeme türlerinin toplamı', TUMU, toplamlar('odemeDagilimi'), satisDonemi),
  oku('satis.en-az', 'En az satanlar', 'Dönemde satılan ürünlerden en az satan 5 tanesi', TUMU, toplamlar('enAzSatanlar'), satisDonemi),
  oku('iade.ozet', 'Satış iadesi toplamı', 'Müşteriden alınan iadelerin sayısı ve tutarı', TUMU, toplamlar('iadeOzeti'), satisDonemi),
  oku('iptal.ozet', 'İptal edilen satışlar', 'İptal edilen satışların sayısı ve tutarı', TUMU, toplamlar('iptalOzeti'), satisDonemi),
  oku('kasa.durum', 'Kasa durumu', 'Kasada olması gereken nakit ve kapanış durumu', TUMU, toplamlar('kasaDurumu'), satisDonemi),
  oku('alacak.toplam', 'Veresiye alacağı', 'Şubenin toplam açık veresiye alacağı', TUMU, toplamlar('alacakToplami')),
  oku('stok.deger', 'Stok değeri', 'Eldeki stokun alış ve satış fiyatıyla değeri', YONETIM, toplamlar('stokDegeri')),
  oku('stok.en-acil', 'Stoku en düşük kritik ürünler', 'Kritik eşikteki ürünler, stoku en düşük olan önce', TUMU,
    (user) => katalog(user, { filtre: 'kritik', sirala: 'stok' }).map(urunOzet)),
  finans('finans.vade', 'Vadeli borçlar', 'Vadesi gelen, geçen ya da yaklaşan açık borçlar', YONETIM, finansVade, vadeSemasi()),
  finans('finans.en-acil', 'Vadesi en yakın borç', 'Vadesi en eski açık fatura', YONETIM, finansEnAcil, vadeSemasi()),
];

// Serbest sohbette modelin çağırabileceği araçlar. Yalnız okuma; hasta, müşteri, reçete ve veresiye aracı yoktur.
// Yeni araç kendiliğinden açılmaz. Rol, şube ve kategori izni her çağrıda ayrıca denetlenir.
const SOHBET_ARACLARI = new Set([
  'stok.ara', 'stok.urun', 'stok.fiyat', 'stok.skt', 'stok.kritik', 'stok.miad', 'stok.ozet', 'stok.fiyat-degisen',
  'satis.ozet', 'siparis.acik', 'siparis.taslaklar', 'tedarikci.ara', 'fatura.liste', 'fatura.ozet',
  'finans.ozet', 'finans.urunler', 'finans.tedarikciler', 'finans.kontrol', 'finans.degisim', 'finans.karsilastir',
  'finans.fiyat-gecmisi', 'finans.fazla-stok',
]);

// Kör sayım açıkken kasiyer stok adedini hiçbir ekranda görmez (routes/ilaclar.js); asistan da söylemez.
const korSayimaUy = (arac) => (!arac.ad.startsWith('stok.') || arac.tur !== 'okuma' || arac.ad === 'stok.ozet' ? arac : { ...arac,
  calistir: (baglam, girdi) => {
    const sonuc = arac.calistir(baglam, girdi);
    if (!korSayimAktifMi?.({ user: baglam.user })) return sonuc;
    const gizle = (r) => (r && Object.hasOwn(r, 'stok') ? { ...r, stok: null } : r);
    return Array.isArray(sonuc) ? sonuc.map(gizle) : gizle(sonuc);
  } });

function pencereKaydiOlustur() {
  return kaydiOlustur([
    ...araclar.filter((arac) => PENCERE_OKUMA.has(arac.ad) || arac.tur === 'gezinme' || arac.sayfa),
    // Yalnız yerel arama için eski mobil ürün kartının alanları.
    oku('stok.ara', 'İlaç ve stok ara', 'Ürün adı, barkod, etken madde veya kategoriye göre ara', TUMU,
      (user, { sorgu }) => urunAra(user, sorgu).map((r) => ({ ...urunOzet(r), raf_konumu: r.raf_konumu ?? null,
        en_yakin_skt: r.en_yakin_skt, receteli: Boolean(r.receteli), gorsel_surum: r.gorsel_surum ?? 0,
        ...(r.yakin && { yakin: true }) })), arama),
    oku('stok.urun', 'Ürün stok durumu', 'Ürünün şubedeki stok adedi, satış fiyatı, rafı ve en yakın son kullanma tarihi', TUMU,
      (user, { ilac_id }) => {
        const r = urun(user, ilac_id);
        return { ...urunOzet(r), raf_konumu: r.raf_konumu ?? null, en_yakin_skt: r.en_yakin_skt };
      }, urunGirdisi),
    // Ortak firma kataloğunda yetkili kişi üzerinden eşleşme, sağlayıcıya
    // kişi-firma ilişkisini dolaylı olarak açıklayabilir. Yalnız firma adını ara.
    oku('tedarikci.ara', 'Tedarikçi ara', 'Tedarikçi firma kayıtlarını ara', TUMU,
      (_user, { sorgu }) => db.prepare(`
        SELECT id, firma_adi FROM tedarikciler ORDER BY firma_adi
      `).all().filter(((uyar) => (t) => t.firma_adi.includes(sorgu) || uyar(t.firma_adi))(firmaUyar(sorgu))).slice(0, LIMIT), arama),
    oku('stok.skt', 'Ürünün son kullanma tarihi', 'Stokta kalan partilerdeki en yakın SKT', TUMU,
      (user, { ilac_id }) => {
        const { ad, en_yakin_skt } = urun(user, ilac_id);
        return { ad, en_yakin_skt };
      }, urunGirdisi),
    oku('satis.ozet', 'Satış özeti', 'Son 1–90 günün müşteri, reçete ve veresiye kayıtları hariç satış adedi, cirosu ve en çok satan ürünleri', TUMU,
      (user, { gun, geri = 0 }) => {
        const sonuc = satisOzeti(user.sube_id, gun, geri);
        if (!maliyetGorebilirMi(user.rol)) delete sonuc.tahmini_kar;
        return sonuc;
      }, satisDonemi),
    oku('fatura.liste', 'Alış faturalarını listele', 'Son 25 fatura. Tedarikçi, numara, ürün veya belge tipiyle ara.', YONETIM,
      (user, { sorgu, belge_tipi = 'alis' }) => faturaListesi(user, sorgu, belge_tipi),
      sema({ ...arama.properties, belge_tipi: { type: 'string', enum: ['alis', 'iade', 'fiyat_farki'], description: 'Belge tipi' } }, [])),
    oku('fatura.ozet', 'Alış faturası özeti', 'Son 1–90 günde alış faturası sayısı ve para birimine göre toplamlar', YONETIM,
      (user, { gun }) => db.prepare(`
        SELECT para_birimi, COUNT(*) AS adet, COUNT(toplam) AS tutari_bilinen, ROUND(SUM(toplam), 2) AS toplam
        FROM faturalar WHERE sube_id = ? AND belge_tipi = 'alis' AND iptal_tarihi IS NULL
          AND COALESCE(tarih, ${sqlYerelGun('olusturma')}) BETWEEN ? AND ?
        GROUP BY para_birimi
      `).all(user.sube_id, yerelGun(1 - gun), yerelGun()), donem),
    ...FINANS_ARACLARI,
    ...YEREL_TOPLAMLAR,
    ...genisAraclar({ oku, firmaUyar }),
  ].map(korSayimaUy));
}

function erisilebilirMi(arac, user, { kapali }) {
  // Finans araçları okuma türündedir; okuma ya da finans kategorisi kapalıysa ikisi de kapanır.
  return arac?.hastaVerisi === false && rolUygunMu(user, arac.roller) &&
    (!arac.acikMi || arac.acikMi()) &&
    !kapali[user.rol]?.includes(arac.tur) && !(arac.kategori && kapali[user.rol]?.includes(arac.kategori)) &&
    (arac.tur === 'gezinme' || !kapali[user.rol]?.includes(`${modulu(arac.ad)}.${arac.tur}`)) && okumalariAcikMi(arac, kapali[user.rol]);
}

function girdiDogrula({ properties, required }, girdi) {
  if (!girdi || typeof girdi !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(girdi)) ||
      required.some((alan) => !Object.hasOwn(girdi, alan))) hata(400, 'Araç girdisi eksik veya geçersiz');
  for (const [alan, deger] of Object.entries(girdi)) {
    if (!Object.hasOwn(properties, alan)) hata(400, 'Tanımsız araç girdisi');
    const kural = properties[alan];
    const gecerli = alanGecerliMi(kural, deger);
    if (!gecerli) hata(400, `Geçersiz alan: ${kural.description}`);
    if (kural.type === 'array') for (const oge of deger) girdiDogrula(kural.items, oge);
  }
}

function alanGecerliMi(kural, deger) {
  // Yalnız değişiklik önerisi zarfında: içindeki alanlar seçilen aracın kendi şemasıyla ayrıca denetlenir.
  if (kural.type === 'object') return Boolean(deger) && typeof deger === 'object' && !Array.isArray(deger) && Object.keys(deger).length <= 12;
  if (kural.type === 'array') return Array.isArray(deger) && deger.length >= kural.minItems && deger.length <= kural.maxItems;
  if (kural.type === 'string') {
    return typeof deger === 'string' && (kural.enum ? kural.enum.includes(deger) : deger.trim().length >= kural.minLength && deger.length <= kural.maxLength);
  }
  return Number.isFinite(deger) && (kural.type !== 'integer' || Number.isSafeInteger(deger)) &&
    deger >= (kural.minimum ?? -Infinity) && deger > (kural.exclusiveMinimum ?? -Infinity) && deger <= kural.maximum;
}

function kaydiOlustur(tanimlar = araclar) {
  const kayitlar = new Map(tanimlar.map((arac) => [arac.ad, arac]));
  return {
    listele(user, sorgu = '', { palet = false } = {}) {
      const kelimeler = trFold(sorgu).trim().split(/\s+/);
      const izinler = izinleriOku(user?.sube_id);
      return [...kayitlar.values()]
        .filter((arac) => erisilebilirMi(arac, user, izinler) && (!palet || !arac.pencereyeOzel) &&
          kelimeler.every((kelime) => trFold(`${arac.baslik} ${arac.aciklama} ${arac.ad}`).includes(kelime)))
        .map(({ ad, baslik, aciklama, tur, roller, hastaVerisi, girdi }) =>
          ({ ad, baslik, aciklama, tur, roller: [...roller], hastaVerisi, girdi: structuredClone(girdi) }));
    },
    eris(user, ad) {
      const arac = kayitlar.get(ad);
      if (!arac) hata(404, 'Araç bulunamadı');
      const izinler = izinleriOku(user?.sube_id);
      if (!erisilebilirMi(arac, user, izinler)) hata(403, 'Bu araç için yetkiniz yok');
      if (arac.tur !== 'okuma') return arac;
      // Araç başka bir bölümün alanını da getiriyorsa o bölüm kapalıyken alan sonuçtan çıkarılır.
      const gizle = (sonuc) => kapaliBolumuGizle(ad, sonuc, izinler.kapali[user.rol]);
      return { ...arac, calistir(...girdi) { const sonuc = arac.calistir(...girdi); return typeof sonuc?.then === 'function' ? sonuc.then(gizle) : gizle(sonuc); } };
    },
    bolumAcik: (user, ad) => bolumAcikMi(izinleriOku(user?.sube_id).kapali[user?.rol], ad)
  };
}

module.exports = { kaydiOlustur, pencereKaydiOlustur, girdiDogrula, hata, etiketKuyrugu, etiketKuyruguTemizle, kartDogrula,
  katla, yazimFarki, kelimeleri, ekliBicimler, firmaUyar, urunAra, SOHBET_ARACLARI, SAYFALAR, bugun: yerelGun };

