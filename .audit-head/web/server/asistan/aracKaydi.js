const { rolUygunMu } = require('../auth');
const { db, ayarOku, ayarYaz } = require('../db');
const { katalogSayfasi } = require('../katalog');
const { trFold } = require('../bankaEkstre');
const { URUN_SINIRLARI } = require('../sabitler');
const { satisOzeti } = require('../asistan');
const { maliyetGorebilirMi } = require('../oneriler');
const { otomatikYedekleriListele, sonYedekDogrulama } = require('../yedek');
const { kilitliMi } = require('../donemKilidi');
const { katalogOzeti, sktUyarilari } = require('../routes/ilaclar');
const { giderHazirla, giderEkle, KATEGORILER } = require('../routes/giderler');
const { siparisleriListele, taslakKalemiHazirla, taslakKalemiEkle } = require('../routes/siparisler');
const { tedarikcileriAra } = require('../routes/tedarikciler');
const { faturalariListele } = require('../routes/faturalar');
const { yazanAraclar, fark, tarih, para } = require('./yazanAraclar');
const { sistemSagligi } = require('../routes/sistem');
const { yerelGun } = require('../zaman');
const { izinleriOku } = require('./izinler');

const ADMIN = ['admin'];
const YONETIM = ['admin', 'eczaci'];
const TUMU = ['admin', 'eczaci', 'kasiyer'];
const LIMIT = 25;

// Menüyle aynı hedefler ve roller. Gezinme yalnızca sayfa anahtarı döndürür.
const SAYFALAR = [
  ['anasayfa', 'Ana Sayfa', TUMU],
  ['satis', 'Satış (POS)', TUMU],
  ['recete-oku', 'Reçete Oku', TUMU],
  ['recete-kontrol', 'Reçete Kontrol', TUMU],
  ['iadeler', 'Satış İadeleri', YONETIM],
  ['kasa-kapanisi', 'Kasa Kapanışı', TUMU],
  ['hediye-cekleri', 'Hediye Çekleri', TUMU],
  ['ozel-sigorta', 'Özel Sigorta', YONETIM],
  ['kampanyalar', 'Kampanyalar', TUMU],
  ['veresiye', 'Veresiye Defteri', TUMU],
  ['ilaclar', 'İlaçlar', TUMU],
  ['stok', 'Stok Hareketleri', TUMU],
  ['stok-analizi', 'Stok Analizi', YONETIM],
  ['mal-kabul', 'Mal Kabul', YONETIM],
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
  ['hatirlatmalar', 'İlaç Hatırlatmaları', TUMU],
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
  ['sgk-mali', 'SGK Mali Kalemler', YONETIM],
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
  return { once, sonra };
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
  ...SAYFALAR.map(([sayfa, baslik, roller]) =>
    kayit(`sayfa.${sayfa}`, baslik, 'Sayfayı aç', 'gezinme', roller, sema(), () => ({ sayfa }))),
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
  yaz('etiket.kuyruga-ekle', 'Etiket kuyruğuna ekle', 'Raf Etiketleri seçimine ürün ve adet ekle', TUMU,
    sema({ ilac_id: kimlik('Ürün numarası'), adet: adet('Eklenecek etiket adedi', 99) }), etiketHazirla, etiketEkle),
  { ...yaz('gider.ekle', 'Gider kaydı ekle', 'Şube için yeni bir gider kaydı oluştur', YONETIM,
    sema({ kategori: { type: 'string', enum: KATEGORILER, description: 'Kategori' },
      tutar: { type: 'number', exclusiveMinimum: 0, maximum: 1e9, description: 'Tutar (TL)' },
      tarih: metin('Tarih (YYYY-AA-GG, boşsa bugün)', 10),
      aciklama: metin('Açıklama (isteğe bağlı)', 500) }, ['kategori', 'tutar']),
    giderOnizle, (_baglam, { sonra }) => giderEkle(sonra)), sayfa: 'giderler' },
  ...yazanAraclar({ yaz, sema, metin, adet, kimlik, hata, YONETIM, TUMU })
];

// Pencereye yeni araçlar kendiliğinden açılmaz. Menü araçları yalnızca sayfa anahtarı döndürür.
const PENCERE_OKUMA = new Set([
  'stok.urun', 'stok.fiyat', 'stok.kritik', 'stok.miad', 'stok.ozet', 'stok.fiyat-degisen',
  'siparis.acik', 'siparis.taslaklar',
]);
const donem = sema({ gun: adet('Gün sayısı', 90) });

function pencereKaydiOlustur() {
  return kaydiOlustur([
    ...araclar.filter((arac) => PENCERE_OKUMA.has(arac.ad) || arac.tur === 'gezinme' || arac.sayfa),
    // Yalnız yerel arama için eski mobil ürün kartının alanları.
    oku('stok.ara', 'İlaç ve stok ara', 'Ürün adı, barkod, etken madde veya kategoriye göre ara', TUMU,
      (user, { sorgu }) => katalog(user, { q: sorgu }).map((r) => ({ ...urunOzet(r),
        receteli: Boolean(r.receteli), gorsel_surum: r.gorsel_surum ?? 0 })), arama),
    // Ortak firma kataloğunda yetkili kişi üzerinden eşleşme, sağlayıcıya
    // kişi-firma ilişkisini dolaylı olarak açıklayabilir. Yalnız firma adını ara.
    oku('tedarikci.ara', 'Tedarikçi ara', 'Tedarikçi firma kayıtlarını ara', TUMU,
      (_user, { sorgu }) => db.prepare(`
        SELECT id, firma_adi FROM tedarikciler WHERE firma_adi LIKE ?
        ORDER BY firma_adi LIMIT ?
      `).all(`%${sorgu}%`, LIMIT), arama),
    oku('stok.skt', 'Ürünün son kullanma tarihi', 'Stokta kalan partilerdeki en yakın SKT', TUMU,
      (user, { ilac_id }) => {
        const { ad, en_yakin_skt } = urun(user, ilac_id);
        return { ad, en_yakin_skt };
      }, urunGirdisi),
    oku('satis.ozet', 'Satış özeti', 'Son 1–90 günün müşteri, reçete ve veresiye kayıtları hariç satış adedi, cirosu ve en çok satan ürünleri', TUMU,
      (user, { gun }) => {
        const sonuc = satisOzeti(user.sube_id, gun);
        if (!maliyetGorebilirMi(user.rol)) delete sonuc.tahmini_kar;
        return sonuc;
      }, donem),
    oku('fatura.liste', 'Alış faturalarını listele', 'Son 25 fatura. Tedarikçi, numara, ürün veya belge tipiyle ara.', YONETIM,
      (user, { sorgu, belge_tipi = 'alis' }) => faturaListesi(user, sorgu, belge_tipi),
      sema({ ...arama.properties, belge_tipi: { type: 'string', enum: ['alis', 'iade', 'fiyat_farki'], description: 'Belge tipi' } }, [])),
    oku('fatura.ozet', 'Alış faturası özeti', 'Son 1–90 günde alış faturası sayısı ve para birimine göre toplamlar', YONETIM,
      (user, { gun }) => db.prepare(`
        SELECT para_birimi, COUNT(*) AS adet, COUNT(toplam) AS tutari_bilinen, ROUND(SUM(toplam), 2) AS toplam
        FROM faturalar WHERE sube_id = ? AND belge_tipi = 'alis'
          AND COALESCE(tarih, date(olusturma)) BETWEEN ? AND ?
        GROUP BY para_birimi
      `).all(user.sube_id, yerelGun(1 - gun), yerelGun()), donem),
  ]);
}

function erisilebilirMi(arac, user, { kapali }) {
  return arac?.hastaVerisi === false && rolUygunMu(user, arac.roller) &&
    !kapali[user.rol]?.includes(arac.tur);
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
      if (!erisilebilirMi(arac, user, izinleriOku(user?.sube_id))) hata(403, 'Bu araç için yetkiniz yok');
      return arac;
    }
  };
}

module.exports = { kaydiOlustur, pencereKaydiOlustur, girdiDogrula, hata, etiketKuyrugu, etiketKuyruguTemizle };

