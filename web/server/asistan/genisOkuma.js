// Ekranların okuma rotalarını asistana açan sabit liste. Yalnız buradaki rotalar ve yalnız buradaki sütunlar okunur;
// adres modelden ya da kullanıcıdan gelmez. Rol, app.js'teki rota rolüyle aynıdır; şube her çağrıya sunucuda eklenir.
// Burada olmayanlar: kullanıcılar, oturumlar, şifre ve anahtarlar, yedek, güncelleme, işlem kaydı, asistan izinleri.
const express = require('express');
const { yerelGun, yerelDamga, gecerliGun } = require('../zaman');

const YONETIM = ['admin', 'eczaci'];
const TUMU = ['admin', 'eczaci', 'kasiyer'];
const EN_COK = 25;
const GUNLER = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

const tl = (x) => (Math.abs(x) < 0.005 ? 0 : Number(x)).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL';
const sayi = (x) => Number(x).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
const gunTr = (g) => (/^\d{4}-\d{2}-\d{2}/.test(g) ? String(g).slice(0, 10).split('-').reverse().join('.') : String(g));
// Veritabanındaki zaman UTC'dir; ekrandaki gibi yerel saatle yazılır.
const zaman = (z) => { const d = yerelDamga(String(z)); return gunTr(d) + (d.length > 10 ? ' ' + d.slice(11, 16) : ''); };
// kisi ve tel sütunları dış hizmete açık yazılmaz (kimlikHaritasi.js yer tutucu koyar).
const BICIM = { metin: String, sayi, tl, kurus: (x) => tl(x / 100), tarih: gunTr, zaman, yuzde: (x) => '%' + sayi(x), kisi: String, tel: String,
  derece: (x) => sayi(x) + ' °C', evet: (x) => (x ? 'Evet' : 'Hayır') };
const yaz = (deger, bicim = 'metin') => (deger == null || deger === '' ? '—' : BICIM[bicim](deger));

const DURUM = { bekliyor: 'Bekliyor', gonderildi: 'Gönderildi', kismi: 'Kısmen geldi', tamamlandi: 'Tamamlandı', iptal: 'İptal', yolda: 'Yolda', teslim: 'Teslim edildi',
  acik: 'Açık', kapali: 'Kapalı', kapandi: 'Kapandı', okundu: 'Onay bekliyor', kontrol: 'Kontrol gerekli', onaylandi: 'Onaylandı', hata: 'Okunamadı', okunuyor: 'Okunuyor',
  aktif: 'Aktif', pasif: 'Pasif', kesildi: 'Kesildi', taslak: 'Taslak', beklemede: 'Bekliyor', teslim_alindi: 'Teslim alındı', odendi: 'Ödendi', portfoyde: 'Bekliyor', tahsil: 'Tahsil edildi' };
const durum = (alan) => (r) => DURUM[r[alan]] ?? r[alan];
const ODEME = { nakit: 'Nakit', kredi_karti: 'Kart', veresiye: 'Veresiye', havale: 'Havale / EFT', karma: 'Karma', sgk: 'SGK', ozel_sigorta: 'Özel sigorta' };
const odeme = (r) => ODEME[r.odeme_tipi] ?? r.odeme_tipi;

// Rota işleyicisini ağ katmanı olmadan, soran kullanıcıyla çalıştırır. Yalnız GET.
function rotaOku(rota, user, yol) {
  const url = new URL('http://yerel' + yol);
  url.searchParams.set('sube_id', String(user.sube_id));
  const adres = url.pathname + url.search;
  return new Promise((resolve, reject) => {
    const req = Object.assign(Object.create(express.request), { method: 'GET', url: adres, originalUrl: adres, baseUrl: '', headers: {}, user, body: {} });
    Object.defineProperty(req, 'query', { value: Object.fromEntries(url.searchParams), writable: true });
    Object.defineProperty(req, 'ip', { value: '127.0.0.1' });
    let kod = 200;
    const bitir = (veri) => (kod >= 400
      ? reject(Object.assign(new Error(veri?.error || 'Kayıt okunamadı'), { status: kod, guvenli: true })) : resolve(veri));
    const res = { headersSent: false, locals: {}, status(k) { kod = k; return this; }, set() { return this; }, setHeader() { return this; }, getHeader() {}, type() { return this; },
      vary() { return this; }, json: bitir, send: bitir, end: () => bitir(null), sendStatus(k) { kod = k; bitir(null); }, on() { return this; }, once() { return this; }, off() { return this; }, removeListener() { return this; } };
    require(`../routes/${rota}`)(req, res, (err) => reject(err || Object.assign(new Error('Kayıt bulunamadı'), { status: 404, guvenli: true })));
  });
}

const enc = encodeURIComponent;
const aralik = (g) => `?baslangic=${g.baslangic}&bitis=${g.bitis}`;
const gunFarki = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
// Maliyeti bilinmeyen satışın kârı boştur; özet bunu ayrıca söyler
const eksikMaliyet = (adet) => (adet ? [['Maliyeti eksik satış (kâra katılmadı)', adet, 'sayi']] : []);
const topla = (satirlar, alan) => Math.round(satirlar.reduce((t, r) => t + Number(r[alan] || 0) * 100, 0)) / 100;

// Tanım: [ad, başlık, açıklama, roller, rota, yol(girdi, user), { cikar, kolon, girdi, sayfa, anla, ... }]
//  cikar(veri, girdi, user) → satırlar ya da { satirlar, ozet: [[ad, değer, biçim]], not }
//  donem: dönem girdisi alır (varsayılan dönem adı); urun: ürün numarası ister; saglik/yerel: dış hizmete hiç gitmez
//  anla: katlanmış (Türkçe harfsiz) cümlede yerel eşleşme; bosYanit: satır yokken yazılacak cümle
// Dönem yazılmadıysa bütün kayıtlar; yazıldıysa yalnız o günler.
const TARIH = { type: 'string', minLength: 10, maxLength: 10 };
const SECMELI_DONEM = { baslangic: { ...TARIH, description: 'İlk gün (YYYY-AA-GG), isteğe bağlı' }, bitis: { ...TARIH, description: 'Son gün (YYYY-AA-GG), isteğe bağlı' } };
const donemde = (gun, g) => (!g.baslangic || gun >= g.baslangic) && (!g.bitis || gun <= g.bitis);
const T = [
  // ---- Ürün ve stok ----
  ['stok.hareketler', 'Stok hareketleri', 'Ürünün giriş ve çıkışları', TUMU, 'ilaclar', (g) => `/${g.ilac_id}/hareketler`, { urun: true, sayfa: 'stok',
    anla: /stok hareket|hareketler\w* (?:goster|listele|ver)|hareket (?:gecmis|dokum)/,
    cikar: (v) => v, kolon: [['Tarih', 'tarih', 'zaman'], ['İşlem', (r) => (r.tip === 'giris' ? 'Giriş' : 'Çıkış')], ['Adet', 'adet', 'sayi'], ['Açıklama', 'aciklama']] }],
  ['urun.muadil', 'Aynı etken madde yazılı ürünler', 'Aynı etken madde yazılı ürünler ve stokları; eşdeğer oldukları anlamına gelmez', TUMU, 'ilaclar', (g) => `/${g.ilac_id}/muadiller`, { urun: true, sayfa: 'karsilastir',
    anla: /muadil|esdeger|yerine ne (?:var|verebil)/, bosYanit: 'Aynı etken madde yazılı başka ürün kayıtlı değil.',
    cikar: (v) => ({ satirlar: v, ozet: v.length ? [['Not', 'Doz ve biçimi karşılaştırın. Muadil değişimi reçete ve hekim kuralına uygun olmalıdır.']] : [] }),
    kolon: [['No', 'id'], ['Ürün', 'ad'], ['Stok', 'stok', 'sayi'], ['Fiyat', 'satis_fiyati', 'tl'], ['Raf', 'raf_konumu'],
      ['Uyarı', (r) => ({ geri_cagirma: 'Geri çağrılan parti: ayırın, satmayın', skt_gecmis: 'Yalnız tarihi geçmiş kutu var: satmayın' })[r.engel] ?? '']] }],
  ['stok.partiler', 'Ürünün partileri', 'Parti numarası, SKT ve kalan miktar', TUMU, 'ilaclar', (g) => `/${g.ilac_id}/partiler`, { urun: true, sayfa: 'ilaclar',
    anla: /\bparti(?:si|leri|ler)?\b|\blot(?:u|lari|lar)?\b/,
    cikar: (v) => v, kolon: [['Parti', 'parti_no'], ['SKT', 'skt', 'tarih'], ['Miktar', 'miktar', 'sayi'], ['Giriş', 'giris_tarihi', 'tarih']] }],
  ['urun.fiyat-gecmisi', 'Satış fiyatı geçmişi', 'Ürünün eski ve yeni satış fiyatları', TUMU, 'ilaclar', (g) => `/${g.ilac_id}/fiyat-gecmisi`, { urun: true, sayfa: 'ilaclar',
    anla: /fiyat\w* gecmis|eski fiyat|fiyat\w* ne zaman (?:degis|art)/, bosYanit: 'Bu ürün için kayıtlı fiyat değişikliği yok.',
    cikar: (v) => v, kolon: [['Tarih', 'tarih', 'zaman'], ['Eski', 'eski_fiyat', 'tl'], ['Yeni', 'yeni_fiyat', 'tl']] }],
  ['stok.yeterlik', 'Stok kaç gün yeter', 'Son 30 gün satışı ve stokun yeteceği gün', TUMU, 'ilaclar', (g) => `/${g.ilac_id}/analiz`, { urun: true, sayfa: 'stok-analizi',
    anla: /kac gun (?:yeter|gider|idare)|ne kadar (?:yeter|gider|idare)/,
    cikar: (v) => ({ satirlar: [], ozet: [['Stok', v.stok, 'sayi'], ['Son 30 gün satış', v.son_30_gun_satis, 'sayi'], ['Yeteceği gün', v.yetecek_gun, 'sayi'], ['Son satış', v.son_satis, 'tarih']] }), kolon: [] }],
  ['stok.miat-listesi', 'Miadı yaklaşan partiler', 'Bugünden sonraki belirli gün içinde miadı dolacak partiler', YONETIM, 'raporlar', (g) => `/parti-skt?gun=${g.gun}`, { sayfa: 'ilaclar',
    girdi: { gun: { type: 'integer', minimum: 1, maximum: 3650, description: 'Kaç gün içinde' } }, hazirla: (d) => ({ gun: d?.ileri ?? 30 }),
    anla: /(?:miad|miat|skt|son kullan)\w*.*(?:dolcak|dolacak|dolan|yaklas|bitecek|biten)|(?:dolcak|dolacak|yaklas\w*) (?:miad|miat|skt)/, kosul: (d) => Boolean(d?.ileri),
    cikar: (v) => v.filter((r) => r.kalan_gun >= 0), bosYanit: 'Bu sürede miadı dolacak ürün yok.',
    kolon: [['Ürün', 'ilac_adi'], ['Parti', 'parti_no'], ['SKT', 'skt', 'tarih'], ['Adet', 'miktar', 'sayi'], ['Kalan gün', 'kalan_gun', 'sayi']] }],
  ['stok.miat-gecmis', 'Miadı geçmiş partiler', 'Son kullanma tarihi geçmiş, stokta duran partiler', YONETIM, 'raporlar', () => '/parti-skt?gun=1', { sayfa: 'ilaclar',
    anla: /(?:miad|miat|skt|son kullan)\w*.*(?:gecmis|gecen|gecti|dolmus|bozul)|(?:gecmis|gecen) (?:miad|miat|skt)|\btarihi (?:gec(?:mis|en|ti)|dol(?:mus|an|du))\b(?!.*(?:fatura|odeme|vade|gorev))/,
    cikar: (v) => v.filter((r) => r.kalan_gun < 0), bosYanit: 'Miadı geçmiş ürün yok.',
    kolon: [['Ürün', 'ilac_adi'], ['Parti', 'parti_no'], ['SKT', 'skt', 'tarih'], ['Adet', 'miktar', 'sayi'], ['Alış değeri', 'alis_degeri', 'tl']] }],
  ['stok.hareketsiz', 'Satılmayan ürünler', 'Stokta olup son 90 günde satılmayan ürünler', YONETIM, 'raporlar', () => '/olu-stok?gun=90', { sayfa: 'stok-analizi',
    anla: /(?:hic )?(?:satilmayan|satmayan|satilmiyo|hareketsiz|hareket gormeyen)|olu stok|elde kalan/,
    cikar: (v) => ({ satirlar: v, ozet: [['Ürün sayısı', v.length, 'sayi'], ['Bağlı sermaye', topla(v, 'bagli_sermaye'), 'tl']] }), bosYanit: 'Son 90 günde satılmamış, stokta duran ürün yok.',
    kolon: [['Ürün', 'ad'], ['Stok', 'stok', 'sayi'], ['Bağlı sermaye', 'bagli_sermaye', 'tl'], ['Son satış', 'son_satis', 'tarih']] }],
  ['stok.yas', 'Stok yaşı', 'Partilerin kaç gündür beklediği', YONETIM, 'raporlar', () => '/stok-yaslandirma', { sayfa: 'raporlar', anla: /stok\w* yas|kac gundur (?:bekl|dur)/,
    cikar: (v) => v, kolon: [['Ürün', 'ad'], ['Miktar', 'miktar', 'sayi'], ['Bekleme günü', 'bekleme_gun', 'sayi'], ['Dilim', 'dilim']] }],
  ['stok.analiz', 'Stok analizi özeti', 'Bitecek, miadı riskli ve satmayan ürün sayıları', YONETIM, 'stokAnalizi', () => '/ozet', { sayfa: 'stok-analizi', anla: /stok (?:analiz|risk|saglig)/,
    cikar: (v) => ({ satirlar: [], ozet: [['Bitecek ürün', v.bitecek, 'sayi'], ['Miat riski olan', v.skt_riskli, 'sayi'], ['Risk değeri', v.skt_risk_deger, 'tl'], ['Satmayan', v.satmayan, 'sayi'], ['Satmayan değeri', v.satmayan_deger, 'tl']] }), kolon: [] }],
  ['urun.etkilesim', 'Kayıtlı ilaç etkileşimleri', 'Etkileşim listesindeki madde çiftleri; etken madde adıyla süzülür', TUMU, 'etkilesimler', () => '/', { sayfa: 'etkilesimler', sorgu: true,
    cikar: (v) => v, suzAlan: ['madde_a', 'madde_b'], bosYanit: 'Etkileşim listesinde bununla ilgili bir kayıt yok. Bu, etkileşim olmadığı anlamına gelmez.',
    kolon: [['Madde', 'madde_a'], ['Madde', 'madde_b'], ['Düzey', 'seviye'], ['Açıklama', 'aciklama']] }],
  ['urun.icd', 'ICD-10 kodu', 'Tanı kodunun adı', TUMU, 'sgk', (g) => `/icd?q=${enc(g.sorgu)}`, { sayfa: 'sut', sorgu: 'zorunlu', yerel: true,
    cikar: (v) => (v?.gruplar ?? []).flatMap((g) => [g.icd_eslesen ?? g.icd ?? []].flat().map((k) => ({ kod: k.kod ?? k, ad: k.ad, baslik: g.baslik }))), bosYanit: 'Bu kod için programda bir kayıt yok.',
    kolon: [['Kod', 'kod'], ['Tanı', 'ad'], ['SUT başlığı', 'baslik']] }],
  // ---- Satış ve kasa ----
  ['satis.liste', 'Satış listesi', 'Dönemdeki satış fişleri', TUMU, 'satislar', (g) => `/${aralik(g)}`, { donem: 'bugun', sayfa: 'satis', anla: /satis\w* (?:listele|listesi|fisler|dokum)|fis\w* liste/,
    cikar: (v) => { const s = v.satirlar ?? v; const gecerli = s.filter((r) => !r.iptal_tarihi); return { satirlar: s, ozet: [['Satış', gecerli.length, 'sayi'], ['Tutar', topla(gecerli, 'toplam_tutar'), 'tl']] }; },
    kolon: [['No', 'id'], ['Tarih', 'tarih', 'zaman'], ['Tutar', 'toplam_tutar', 'tl'], ['Ödeme', odeme], ['Durum', (r) => (r.iptal_tarihi ? 'İptal' : 'Geçerli')]] }],
  ['satis.recete-sayisi', 'Reçeteli satış sayısı', 'Dönemde girilen reçeteli satış adedi', YONETIM, 'satislar', (g) => `/${aralik(g)}`, { donem: 'bugun', sayfa: 'recete-kontrol', saglik: true, anla: /kac (?:tane |adet )?recete|recete\w* say/,
    cikar: (v) => ({ satirlar: [], ozet: [['Reçeteli satış', (v.satirlar ?? v).filter((r) => r.sgk_recete && !r.iptal_tarihi).length, 'sayi']] }), kolon: [] }],
  ['satis.uzun-donem', 'Dönem satış toplamı', 'Seçilen tarih aralığının günlük satış adedi ve cirosu; 90 günden uzun olabilir', YONETIM, 'raporlar', (g) => `/satis${aralik(g)}`, { donem: 'bu_ay', sayfa: 'raporlar',
    cikar: (v) => ({ satirlar: v, ozet: [['Satış', topla(v, 'satis_adedi'), 'sayi'], ['Satış tutarı', topla(v, 'satis_tutari'), 'tl'], ['İade', topla(v, 'iade_tutari'), 'tl'], ['Ciro', topla(v, 'toplam_ciro'), 'tl']] }), bosYanit: 'Bu dönemde satış kaydı yok.',
    kolon: [['Dönem', 'donem'], ['Satış', 'satis_adedi', 'sayi'], ['Ciro', 'toplam_ciro', 'tl']] }],
  ['satis.urun-adedi', 'Ürünün satış adedi', 'Bir ürünün dönemde satılan ve iade alınan adedi', YONETIM, 'ilaclar', (g) => `/${g.ilac_id}/hareketler`, { urun: true, donem: 'bu_ay', sayfa: 'analiz',
    anla: /kac (?:tane |adet |kutu )?(?:sat|gitti|cikti|verdi)|(?:ne kadar|satis aded\w*) (?:sat|gitti)/,
    cikar: (v, g) => {
      const icinde = v.filter((r) => { const gun = yerelGunu(r.tarih); return gun >= g.baslangic && gun <= g.bitis; });
      const topl = (tip, desen) => icinde.filter((r) => r.tip === tip && desen.test(r.aciklama ?? '')).reduce((t, r) => t + Math.abs(r.adet), 0);
      return { satirlar: [], ozet: [['Satılan', topl('cikis', /sat[ıi][şs]/i), 'sayi'], ['İade ve iptal ile dönen', topl('giris', /[iİ]ade|[iİ]ptal/i), 'sayi']] };
    }, kolon: [] }],
  ['satis.en-cok', 'En çok satan ürünler', 'Dönemde en çok satan ürünler, 25 satıra kadar', YONETIM, 'raporlar', (g) => `/en-cok-satan${aralik(g)}&limit=${g.adet ?? 10}`, { donem: 'bu_ay', sayfa: 'analiz',
    girdi: { adet: { type: 'integer', minimum: 1, maximum: 25, description: 'Kaç ürün' } }, anla: /en cok satan\w* (?:\d+|on|yirmi)|(?:\d+|on|yirmi) (?:tane )?(?:urun )?en cok sat|en cok satan \d+/,
    cikar: (v) => v, bosYanit: 'Bu dönemde satış yok.', kolon: [['Ürün', 'ilac_adi'], ['Adet', 'toplam_adet', 'sayi'], ['Ciro', 'toplam_ciro', 'tl']] }],
  ['satis.kampanyalar', 'Kampanyalar', 'Kampanyaların indirimi ve tarihleri', TUMU, 'kampanyalar', () => '/', { sayfa: 'kampanyalar', anla: /kampanya/, bosYanit: 'Kayıtlı kampanya yok.',
    cikar: (v, g) => (g.sorgu ? v : v.filter((r) => r.durum !== 'bitti' && r.aktif !== 0)), sorgu: true, suzAlan: ['ad', 'hedef_adi'],
    kolon: [['No', 'id'], ['Kampanya', 'ad'], ['Hedef', 'hedef_adi'], ['İndirim', 'indirim_yuzdesi', 'yuzde'], ['Başlangıç', 'baslangic', 'tarih'], ['Bitiş', 'bitis', 'tarih'], ['Durum', durum('durum')]] }],
  ['satis.hediye-ceki', 'Hediye çeki bakiyesi', 'Kodla sorulan hediye çekinin kalan bakiyesi', TUMU, 'hediyeCekleri', (g) => `/kod/${enc(g.kod)}`, { sayfa: 'hediye-cekleri',
    girdi: { kod: { type: 'string', minLength: 1, maxLength: 40, description: 'Çek kodu' } }, zorunlu: ['kod'],
    cikar: (v) => ({ satirlar: [], ozet: [['Çek', v.kod], ['Kalan bakiye', v.bakiye, 'tl'], ['İlk tutar', v.tutar, 'tl'], ['Son kullanma', v.son_kullanma, 'tarih']] }), kolon: [] }],
  ['satis.hediye-cekleri', 'Hediye çekleri', 'Açık hediye çekleri ve toplam bakiyeleri', YONETIM, 'hediyeCekleri', () => '/', { sayfa: 'hediye-cekleri', anla: /hediye cek/, bosYanit: 'Kayıtlı hediye çeki yok.',
    cikar: (v) => ({ satirlar: v.cekler, ozet: [['Açık çek', v.acik_adet, 'sayi'], ['Açık bakiye', v.acik_bakiye, 'tl']] }),
    kolon: [['Kod', 'kod'], ['Tutar', 'tutar', 'tl'], ['Bakiye', 'bakiye', 'tl'], ['Son kullanma', 'son_kullanma', 'tarih']] }],
  ['iade.liste', 'Satış iadeleri', 'Müşteriden alınan iadeler ve ürünleri', YONETIM, 'raporlar', (g) => `/iadeler${aralik(g)}`, { donem: 'bu_ay', sayfa: 'iadeler', anla: /iade\w* (?:liste|dokum|neler|hangi)|hangi urun\w* iade/,
    cikar: (v) => v, bosYanit: 'Bu dönemde iade yok.', kolon: [['Tarih', 'tarih', 'zaman'], ['Tür', 'tur'], ['Ürünler', 'urunler'], ['Tutar', 'toplam_tutar', 'tl'], ['Ödeme', odeme], ['Neden', 'neden']] }],
  ['kasa.kapanislar', 'Kasa kapanışları', 'Kapanan günler, sayılan nakit ve fark', TUMU, 'kasaKapanislari', () => '/', { sayfa: 'kasa-kapanisi', anla: /kasa\w* (?:kapanis\w* (?:liste|gecmis|fark)|fark)|kasa acik verd|gecmis kapanis/,
    cikar: (v) => v, bosYanit: 'Kayıtlı kasa kapanışı yok.', kolon: [['Gün', 'tarih', 'tarih'], ['Beklenen', 'nakit_sistem', 'tl'], ['Sayılan', 'nakit_sayilan', 'tl'], ['Fark', 'fark', 'tl']] }],
  ['kasa.hareketler', 'Kasa giriş ve çıkışları', 'Elle girilen kasa hareketleri', TUMU, 'kasaKapanislari', () => '/hareketler', { sayfa: 'kasa-kapanisi', anla: /kasa\w* (?:hareket|giris|cikis)|kasadan (?:ne|kim|kac) /,
    cikar: (v) => v, bosYanit: 'Kasa hareketi yok.', kolon: [['Tarih', 'tarih', 'zaman'], ['İşlem', (r) => (r.tip === 'giris' ? 'Giriş' : 'Çıkış')], ['Tutar', 'tutar', 'tl'], ['Açıklama', 'aciklama']] }],
  // ---- Raporlar ----
  ['rapor.kar', 'Kâr-zarar', 'Dönemin satışı, maliyeti, gideri ve net kârı', YONETIM, 'raporlar', (g) => `/kar-zarar${aralik(g)}`, { donem: 'bu_ay', sayfa: 'raporlar', anla: /\b(?:net )?kar(?:im|imiz|i|zarar)?\b(?! topik)|kar zarar|zarar(?:im|da)?\b/,
    cikar: (v) => ({ satirlar: v, ozet: [['Satış', topla(v, 'toplam_satis'), 'tl'], ['İade', topla(v, 'toplam_iade'), 'tl'], ['Ciro', topla(v, 'ciro'), 'tl'], ['Maliyet', topla(v, 'toplam_maliyet'), 'tl'], ['Brüt kâr', topla(v, 'kar'), 'tl'], ['Gider', topla(v, 'toplam_gider'), 'tl'], ['Net kâr', topla(v, 'net_kar'), 'tl'], ...eksikMaliyet(topla(v, 'maliyeti_eksik'))] }),
    bosYanit: 'Bu dönemde satış ve gider kaydı yok.', kolon: [['Gün', 'tarih', 'tarih'], ['Ciro', 'ciro', 'tl'], ['Brüt kâr', 'kar', 'tl'], ['Gider', 'toplam_gider', 'tl'], ['Net kâr', 'net_kar', 'tl']] }],
  ['rapor.saat', 'Yoğun saatler', 'En çok satış yapılan gün ve saat', YONETIM, 'raporlar', () => '/yogunluk?gun=30', { sayfa: 'analiz', anla: /saat kac\w* .*(?:sat|yogun)|hangi saat|en yogun|yogun saat|kacta en cok/,
    cikar: (v) => ({ satirlar: [], ozet: v?.en_yogun ? [['En yoğun gün', GUNLER[v.en_yogun.gun] ?? v.en_yogun.gun], ['En yoğun saat', `${String(v.en_yogun.saat).padStart(2, '0')}:00`], ['Satış', v.en_yogun.adet, 'sayi']] : [] }), bosYanit: 'Son 30 günde satış yok.', kolon: [] }],
  ['rapor.urun-kar', 'Ürün kârlılığı', 'Ürünlerin adedi, cirosu, kârı ve marjı', YONETIM, 'raporlar', (g) => `/urun-kar${aralik(g)}`, { donem: 'bu_ay', sayfa: 'raporlar', anla: /en (?:cok )?karli|urun\w* kar|en cok (?:kazan|kar)|hangi urun\w* .*(?:kazan|kar)/,
    cikar: (v) => v, bosYanit: 'Bu dönemde satış yok.', kolon: [['Ürün', 'ilac_adi'], ['Adet', 'adet', 'sayi'], ['Ciro', 'ciro', 'tl'], ['Kâr', 'kar', 'tl'], ['Marj', 'marj', 'yuzde'], ['Durum', 'durum']] }],
  ['rapor.personel', 'Personel satışları', 'Çalışan başına satış adedi ve ciro', YONETIM, 'raporlar', (g) => `/personel-performans${aralik(g)}`, { donem: 'bu_ay', sayfa: 'raporlar', anla: /personel\w* (?:satis|performans|ciro)|kim ne kadar sat|en cok kim sat|eleman\w* .*sat/,
    cikar: (v) => v, bosYanit: 'Bu dönemde satış yok.', kolon: [['Personel', 'personel', 'kisi'], ['Satış', 'satis_adedi', 'sayi'], ['Ciro', 'toplam_ciro', 'tl'], ['Ortalama sepet', 'ortalama_sepet', 'tl']] }],
  ['rapor.urun-tipi', 'Ürün türüne göre satış', 'İlaç, dermokozmetik ve diğer türlerin payı', YONETIM, 'raporlar', (g) => `/urun-tipi${aralik(g)}`, { donem: 'bu_ay', sayfa: 'raporlar', anla: /urun tip|kategori\w* (?:gore|satis)|tur\w* gore sat/,
    cikar: (v) => v, bosYanit: 'Bu dönemde satış yok.', kolon: [['Tür', 'urun_tipi_adi'], ['Adet', 'toplam_adet', 'sayi'], ['Ciro', 'toplam_ciro', 'tl'], ['Pay', 'ciro_payi', 'yuzde']] }],
  ['rapor.abc', 'ABC analizi', 'Ciroya en çok katkı yapan ürünler', YONETIM, 'raporlar', (g) => `/abc${aralik(g)}`, { donem: 'son_90', sayfa: 'raporlar', anla: /\babc\b/,
    cikar: (v) => v, kolon: [['Ürün', 'ad'], ['Adet', 'adet', 'sayi'], ['Ciro', 'ciro', 'tl'], ['Pay', 'pay', 'yuzde'], ['Sınıf', 'sinif']] }],
  ['rapor.zam', 'Alış fiyatı değişen ürünler', 'Alış maliyeti en çok artan ve düşen ürünler', YONETIM, 'raporlar', () => '/maliyet-degisimleri', { sayfa: 'raporlar', anla: /maliyet\w* (?:art|dus|degis)|en cok zam(?:lan)?/,
    cikar: (v) => [...(v.en_cok_zamlanan ?? []), ...(v.en_cok_dusen ?? [])], bosYanit: 'Karşılaştırılacak alış değişikliği yok.',
    kolon: [['Ürün', 'ad'], ['Eski', 'onceki_maliyet', 'tl'], ['Yeni', 'son_maliyet', 'tl'], ['Değişim', 'degisim_yuzde', 'yuzde']] }],
  ['rapor.hedef-durumu', 'Ciro hedefi', 'Ayın hedefi, gerçekleşen ve kalan tutar', TUMU, 'hedefler', () => '/aktif', { sayfa: 'analiz', anla: /\bhedef\w*\b(?! ecza)(?!.*\b(?:borc|ode|siparis|fatura|vade))(?<!\b(?:borc|ode|siparis|fatura|vade).*)/,
    cikar: (v) => ({ satirlar: [], ozet: v?.hedef ? [['Ay', v.ay], ['Hedef', v.hedef, 'tl'], ['Gerçekleşen', v.gerceklesen, 'tl'], ['Kalan', v.kalan_tutar, 'tl'], ['Oran', v.yuzde, 'yuzde'], ['Kalan gün', v.kalan_gun, 'sayi'], ['Günlük gereken', v.gunluk_gereken, 'tl']] : [] }),
    bosYanit: 'Bu ay için ciro hedefi yazılmamış.', kolon: [] }],
  ['rapor.muhasebe', 'Muhasebe özeti', 'Dönemin hasılatı, kârı, gideri ve alış faturaları', YONETIM, 'muhasebe', (g) => `/ozet${aralik(g)}`, { donem: 'bu_ay', sayfa: 'muhasebe', anla: /muhasebe ozet|gelir gider/,
    cikar: (v) => ({ satirlar: [], ozet: [['Satış', v.satis_adedi, 'sayi'], ['Brüt hasılat', v.brut_hasilat, 'tl'], ['İade', v.iade_tutari, 'tl'], ['Net hasılat', v.net_hasilat, 'tl'], ['Brüt kâr', v.brut_kar, 'tl'], ['Giderler', v.isletme_giderleri, 'tl'], ['Net kâr', v.net_kar, 'tl'], ...eksikMaliyet(v.maliyeti_eksik)] }), kolon: [] }],
  ['rapor.bildirimler', 'Bekleyen işler', 'Bildirim merkezindeki uyarılar', TUMU, 'bildirimMerkezi', () => '/', { sayfa: 'bildirimler', anla: /^(?!.*\b(?:its|uts|medula)).*bildirim\w* (?:ne|var|liste|goster|neler)|bekleyen is|yapilacak ne|bugun ne yap/,
    cikar: (v, _g, user) => (v.ogeler ?? []).filter((o) => bildirimAcik(o, user)), bosYanit: 'Bekleyen bir uyarı yok.', kolon: [['Konu', 'baslik'], ['Açıklama', 'aciklama'], ['Sayı', 'sayi', 'sayi']] }],
  // ---- Fatura, tedarikçi, ödeme ----
  ['fatura.bekleyenler', 'Onay bekleyen faturalar', 'Okunmuş, kontrol ya da onay bekleyen faturalar', YONETIM, 'faturalar', () => '/?limit=200', { sayfa: 'faturalar', anla: /(?:onay\w*|kontrol\w*) (?:bekle\w*|gerek\w*|olmayan) .*fatura|fatura\w* .*(?:onay\w* bekle|onaysiz|onaylanmam)|onaysiz fatura|bekleyen fatura/,
    cikar: (v) => v.filter((r) => ['okundu', 'kontrol', 'bekliyor'].includes(r.durum) && !r.iptal_tarihi), bosYanit: 'Onay bekleyen fatura yok.',
    kolon: [['No', 'id'], ['Fatura', 'fatura_no'], ['Firma', 'tedarikci_ad'], ['Tarih', 'tarih', 'tarih'], ['Toplam', 'toplam', 'tl'], ['Durum', durum('durum')]] }],
  ['fatura.tutarsizlar', 'Tutarı girilmemiş faturalar', 'Genel toplamı boş faturalar', YONETIM, 'faturalar', () => '/?limit=200', { sayfa: 'faturalar', anla: /tutar\w* (?:girilme|olmayan|yazilma|bos|eksik)|toplam\w* (?:girilme|bos|eksik)|tutarsiz fatura/,
    cikar: (v) => v.filter((r) => r.toplam == null && !r.iptal_tarihi), bosYanit: 'Tutarı girilmemiş fatura yok.',
    kolon: [['No', 'id'], ['Fatura', 'fatura_no'], ['Firma', 'tedarikci_ad'], ['Tarih', 'tarih', 'tarih'], ['Durum', durum('durum')]] }],
  ['fatura.detay', 'Fatura ayrıntısı', 'Faturanın toplamı, vadesi, durumu, notu ve satırları', YONETIM, 'faturalar', (g) => `/${g.fatura_id}`, { sayfa: 'faturalar', girdi: { fatura_id: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER, description: 'Fatura numarası (No)' } }, zorunlu: ['fatura_id'],
    cikar: (v) => ({ satirlar: v.kalemler ?? [], ozet: [['No', v.id], ['Fatura', v.fatura_no], ['Firma', v.tedarikci_ad], ['Tarih', v.tarih, 'tarih'], ['Vade', v.vade_tarihi, 'tarih'], ['Toplam', v.toplam, 'tl'], ['Durum', DURUM[v.durum] ?? v.durum], ['Not', v.notlar]] }),
    kolon: [['Sıra', 'sira'], ['Ürün', 'urun_adi'], ['Miktar', 'miktar', 'sayi'], ['Birim', 'birim_fiyat', 'tl'], ['Tutar', (r) => r.tutar ?? r.net_tutar, 'tl'], ['Bağlı ürün', (r) => r.ilac_adi ?? (r.ilac_id ? '#' + r.ilac_id : null)]] }],
  ['fatura.stoga-alinmayan', 'Mal kabul kayıtları', 'Stoğa alınan teslimler', YONETIM, 'malKabul', () => '/', { sayfa: 'mal-kabul', anla: /mal kabul\w* (?:liste|kayit|gecmis|neler)|son (?:gelen|teslim)(?! fatura)/,
    cikar: (v) => v.satirlar ?? v, bosYanit: 'Mal kabul kaydı yok.', kolon: [['No', 'id'], ['Tarih', 'tarih', 'zaman'], ['Firma', (r) => r.tedarikci_adi ?? r.firma_adi], ['Fatura', 'fatura_no'], ['Tutar', (r) => r.toplam_tutar ?? r.toplam, 'tl']] }],
  ['fatura.e-arsiv', 'e-Arşiv kayıtları', 'Hazırlanan ve kesilen e-Arşiv faturaları', YONETIM, 'eArsiv', () => '/', { sayfa: 'e-arsiv', anla: /e ?arsiv/, bosYanit: 'e-Arşiv kaydı yok.',
    cikar: (v) => { const s = v.satirlar ?? v; return { satirlar: s, ozet: [['Taslak', s.filter((r) => /taslak|hazir|bekli/.test(r.durum ?? '')).length, 'sayi']] }; },
    kolon: [['No', 'id'], ['Fatura', 'fatura_no'], ['Tarih', (r) => r.tarih ?? r.olusturma, 'tarih'], ['Tutar', (r) => r.toplam ?? r.toplam_tutar, 'tl'], ['Durum', durum('durum')]] }],
  ['tedarikci.bilgi', 'Tedarikçi bilgisi', 'Firmanın yetkilisi, telefonu ve vade günü', TUMU, 'tedarikciler', () => '/', { sayfa: 'tedarikciler', sorgu: true, firma: true, suzAlan: ['firma_adi'],
    anla: /(?:tel(?:efon)?u?|numara\w*|yetkili\w*|mail\w*|iletisim\w*)\b/, cikar: (v) => v, bosYanit: 'Bu adda bir tedarikçi yok.',
    kolon: [['No', 'id'], ['Firma', 'firma_adi'], ['Yetkili', 'yetkili', 'kisi'], ['Telefon', 'telefon', 'tel'], ['Vade günü', 'vade_gun', 'sayi']] }],
  ['odeme.cekler', 'Çek ve senetler', 'Alınan ve verilen çek/senetlerin vadesi', YONETIM, 'cekSenet', () => '/', { sayfa: 'cek-senet', anla: /(?<!\d[\d.,]*(?: ?(?:tl|lira|kutu|tane|adet))?[a-z]{0,3} )\b(?:cek|senet)(?:ler\w*|im\w*|i|in)?\b(?!tik|ild)/, bosYanit: 'Kayıtlı çek ya da senet yok.',
    cikar: (v) => v.belgeler ?? [], kolon: [['No', 'id'], ['Tür', (r) => (r.tur === 'senet' ? 'Senet' : 'Çek')], ['Yön', (r) => (r.yon === 'verilen' ? 'Verilen' : 'Alınan')], ['Taraf', 'taraf', 'kisi'], ['Tutar', 'tutar', 'tl'], ['Vade', 'vade_tarihi', 'tarih'], ['Durum', durum('durum')]] }],
  ['banka.bekleyen', 'Eşleşmeyen banka hareketleri', 'Banka hesaplarında eşleştirme bekleyen hareket sayısı', YONETIM, 'banka', () => '/hesaplar', { sayfa: 'banka-mutabakati', anla: /banka\w*/, bosYanit: 'Tanımlı banka hesabı yok.',
    cikar: (v) => ({ satirlar: v, ozet: [['Eşleşmeyen hareket', topla(v, 'bekleyen'), 'sayi']] }), kolon: [['Hesap', 'ad'], ['Eşleşmeyen', 'bekleyen', 'sayi']] }],
  ['odeme.sgk-alacak', 'SGK alacakları', 'SGK faturalarından açık ve geciken alacak', YONETIM, 'sgkAlacak', () => '/ozet', { sayfa: 'sgk-mali', anla: /sgk\w* .*alaca|alaca\w* .*sgk|sgk\w* ne kadar/,
    cikar: (v) => ({ satirlar: [], ozet: [['Açık alacak', v.acik_alacak_kurus, 'kurus'], ['Geciken', v.gecikmis_kurus, 'kurus'], ['Açık fatura', v.acik_adet, 'sayi']] }), kolon: [] }],
  ['odeme.sgk-donem', 'SGK dönemi', 'Dönemin kapanış durumu ve toplamı', YONETIM, 'sgkDonem', (g) => `/${g.ay}`, { sayfa: 'sgk-donem', girdi: { ay: { type: 'string', minLength: 7, maxLength: 7, description: 'Ay (YYYY-AA)' } }, zorunlu: ['ay'], hazirla: (d) => ({ ay: (d?.baslangic ?? yerelGun()).slice(0, 7) }),
    anla: /sgk\w* donem|donem\w* .*sgk|donem\w* kapan/, cikar: (v) => ({ satirlar: [], ozet: [['Dönem', v.donem], ['Durum', DURUM[v.durum] ?? v.durum], ['Reçete', v.ozet?.recete_sayisi, 'sayi'], ['Toplam', v.ozet?.toplam, 'tl']] }), kolon: [] }],
  ['odeme.sigorta', 'Özel sigorta alacakları', 'Kurum başına özel sigorta alacağı', YONETIM, 'ozelSigorta', () => '/', { sayfa: 'ozel-sigorta', anla: /ozel sigorta|sigorta\w* alaca/, bosYanit: 'Özel sigorta alacağı kaydı yok.',
    cikar: (v) => ({ satirlar: v.kurumlar ?? [], ozet: v.kurumlar?.length ? [['Toplam alacak', v.toplam_alacak, 'tl']] : [] }), kolon: [['Kurum', 'ad'], ['Alacak', (r) => r.alacak ?? r.bakiye, 'tl']] }],
  // ---- Sipariş, transfer, sayım, kalite ----
  ['siparis.liste', 'Siparişler', 'Siparişlerin firması, kalem sayısı ve durumu', YONETIM, 'siparisler', () => '/', { sayfa: 'siparisler', cikar: (v) => v.satirlar ?? v, bosYanit: 'Kayıtlı sipariş yok.', anla: /siparisler\w* (?:liste|hepsi|gecmis)/,
    kolon: [['No', 'id'], ['Firma', 'tedarikci_adi'], ['Kalem', 'kalem_sayisi', 'sayi'], ['Durum', durum('durum')], ['Tarih', 'olusturma_tarihi', 'tarih']] }],
  ['siparis.detay', 'Sipariş içeriği', 'Siparişteki ürünler ve adetleri', YONETIM, 'siparisler', (g) => `/${g.siparis_id}`, { sayfa: 'siparisler', girdi: { siparis_id: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER, description: 'Sipariş numarası (No)' } }, zorunlu: ['siparis_id'],
    cikar: (v) => ({ satirlar: v.kalemler ?? [], ozet: [['No', v.id], ['Firma', v.firma_adi], ['Durum', DURUM[v.durum] ?? v.durum]] }), kolon: [['Ürün no', 'ilac_id'], ['Ürün', 'ilac_adi'], ['İstenen', 'istenen_adet', 'sayi'], ['Gelen', 'teslim_alinan', 'sayi']] }],
  ['siparis.oneri', 'Sipariş önerisi', 'Satış hızına göre sipariş önerilen ürünler', YONETIM, 'stokAnalizi', () => '/siparis-onerisi', { sayfa: 'stok-analizi', anla: /siparis oneri|ne siparis (?:et|ver)(?!di|mis|dig)/,
    cikar: (v) => (v.gruplar ?? []).flatMap((g) => (g.kalemler ?? g.urunler ?? []).map((k) => ({ ...k, firma: g.tedarikci_adi ?? g.firma_adi }))), bosYanit: 'Sipariş önerisi yok.',
    kolon: [['Ürün', (r) => r.ad ?? r.ilac_adi], ['Stok', 'stok', 'sayi'], ['Öneri', (r) => r.oneri ?? r.onerilen_adet ?? r.adet, 'sayi'], ['Firma', 'firma']] }],
  ['transfer.liste', 'Şube transferleri', 'Bu şubenin gönderdiği ve beklediği transferler', YONETIM, 'transferler', () => '/', { sayfa: 'transferler', anla: /transfer\w*/, bosYanit: 'Transfer kaydı yok.',
    cikar: (v, _g, user) => (v.satirlar ?? v).filter((r) => [r.kaynak_sube_id, r.hedef_sube_id].includes(user.sube_id)),
    kolon: [['No', 'id'], ['Tarih', 'tarih', 'zaman'], ['Gönderen', 'kaynak_sube'], ['Alan', 'hedef_sube'], ['Adet', 'toplam_adet', 'sayi'], ['Ürünler', 'urunler'], ['Durum', durum('durum')]] }],
  ['depoiade.adaylar', 'Depoya iade edilebilecekler', 'Miadı yaklaşan ve iade edilebilecek partiler', YONETIM, 'depoIade', () => '/adaylar', { sayfa: 'depo-iade', anla: /depoya iade|iade edilebil/, bosYanit: 'İade adayı ürün yok.',
    cikar: (v) => (v.gruplar ?? []).flatMap((g) => g.kalemler.map((k) => ({ ...k, firma: g.tedarikci_adi }))), kolon: [['Firma', 'firma'], ['Ürün', 'ad'], ['SKT', 'skt', 'tarih'], ['Adet', 'miktar', 'sayi']] }],
  ['sayim.liste', 'Stok sayımları', 'Açık ve biten sayımlar', YONETIM, 'sayimlar', () => '/', { sayfa: 'sayim', anla: /sayim\w* (?:liste|durum|acik|var|ne|bitti|fark)|acik sayim/, bosYanit: 'Kayıtlı sayım yok.',
    cikar: (v) => v.satirlar ?? v, kolon: [['No', 'id'], ['Başlık', (r) => r.ad ?? r.baslik], ['Tarih', (r) => r.baslangic ?? r.tarih ?? r.olusturma, 'tarih'], ['Durum', durum('durum')]] }],
  ['kalite.olcumler', 'Dolap sıcaklığı', 'Son sıcaklık ölçümleri ve izin verilen aralık', TUMU, 'kalite', () => '/sicaklik', { sayfa: 'kalite', anla: /dolap\w*|sicakli\w*|soguk zincir|kac derece/, bosYanit: 'Sıcaklık ölçümü yok.',
    cikar: (v) => ({ satirlar: v.kayitlar ?? [], ozet: v.kayitlar?.[0] ? [['Son ölçüm', v.kayitlar[0].sicaklik, 'derece'], ['Ölçüm zamanı', v.kayitlar[0].tarih, 'zaman']] : [] }), kolon: [['Zaman', 'tarih', 'zaman'], ['Dolap', 'dolap'], ['Sıcaklık', 'sicaklik', 'derece'], ['Aralık dışı', 'aralik_disi', 'evet']] }],
  ['kalite.imha', 'İmha adayları', 'Miadı geçmiş, imha bekleyen partiler', YONETIM, 'kalite', () => '/imha-adaylari', { sayfa: 'kalite', anla: /imha/, bosYanit: 'İmha bekleyen ürün yok.',
    cikar: (v) => v, kolon: [['Ürün', 'ilac_adi'], ['Parti', 'parti_no'], ['SKT', 'skt', 'tarih'], ['Adet', 'miktar', 'sayi']] }],
  ['kalite.geri-cekme', 'Geri çekilen ürünler', 'Kayıtlı geri çekme bildirimleri', YONETIM, 'kalite', () => '/geri-cagirmalar', { sayfa: 'kalite', anla: /geri (?:cek|cagir|topla)/, bosYanit: 'Geri çekme kaydı yok.',
    cikar: (v) => v, kolon: [['Ürün', (r) => r.ilac_adi ?? r.urun_adi], ['Parti', 'parti_no'], ['Tarih', (r) => r.tarih ?? r.olusturma, 'tarih'], ['Neden', 'neden']] }],
  ['stok.its-bekleyen', 'İTS bekleyen bildirimler', 'İTS defterinde gönderilmeyi bekleyen kayıtlar', YONETIM, 'kamuBaglanti', () => '/its/kuyruk', { sayfa: 'its', anla: /\bits\w*/, bosYanit: 'İTS’de bekleyen bildirim yok.',
    cikar: (v) => { const s = (v.satirlar ?? v).filter((r) => r.durum === 'bekliyor'); return { satirlar: s, ozet: s.length ? [['Bekleyen', s.length, 'sayi']] : [] }; }, kolon: [['Tür', 'tip_adi'], ['Ürün', 'ilac_adi'], ['Durum', durum('durum')], ['Tarih', 'olusturma', 'zaman']] }],
  ['stok.uts-bekleyen', 'ÜTS bekleyen kayıtlar', 'ÜTS defterinde bekleyen kayıtlar', YONETIM, 'uts', () => '/', { sayfa: 'uts', anla: /\buts\w*/, bosYanit: 'ÜTS’de bekleyen kayıt yok.',
    cikar: (v) => ({ satirlar: (v.satirlar ?? []).filter((r) => r.durum === 'bekliyor'), ozet: v.bekleyen ? [['Bekleyen', v.bekleyen, 'sayi']] : [] }), kolon: [['Ürün', (r) => r.urun_adi ?? r.ilac_adi], ['Adet', 'adet', 'sayi'], ['Durum', durum('durum')]] }],
  // ---- Gider, görev, vardiya ----
  ['gider.ozet', 'Gider toplamı', 'Ayın gider toplamı ve kategorileri', YONETIM, 'giderler', (g) => `/ozet?ay=${g.ay}`, { sayfa: 'giderler', girdi: { ay: { type: 'string', minLength: 7, maxLength: 7, description: 'Ay (YYYY-AA)' } }, zorunlu: ['ay'], hazirla: (d) => ({ ay: (d?.baslangic ?? yerelGun()).slice(0, 7) }),
    anla: /\b(?:gider|masraf)(?:ler\w*|im\w*|i|in)?\b/, cikar: (v) => ({ satirlar: v.kategoriler ?? [], ozet: [['Ay', v.ay], ['Toplam gider', v.toplam, 'tl']] }), kolon: [['Kategori', 'ad'], ['Tutar', 'tutar', 'tl']] }],
  ['gider.liste', 'Gider listesi', 'Son gider kayıtları', YONETIM, 'giderler', () => '/', { sayfa: 'giderler', anla: /(?:gider|masraf)\w* (?:liste|kayit|dokum|neler)/, cikar: (v) => v.satirlar ?? v, bosYanit: 'Gider kaydı yok.',
    kolon: [['No', 'id'], ['Tarih', 'tarih', 'tarih'], ['Kategori', 'kategori'], ['Açıklama', 'aciklama'], ['Tutar', 'tutar', 'tl']] }],
  ['gorev.liste', 'Görevler', 'Bekleyen eczane içi görevler', TUMU, 'gorevler', () => '/', { sayfa: 'gorevler', anla: /\bgorev(?:ler\w*|im\w*)?\b|yapilacaklar|yapil(?:a)?cak (?:(?:ne|hangi) )?(?:is|sey)\w*|\bne (?:is(?:im|imiz|ler)?|isi) var|\bis(?:im|imiz|ler)? var ?mi/, bosYanit: 'Bekleyen görev yok.',
    cikar: (v) => v.filter((r) => r.durum !== 'tamamlandi'), kolon: [['No', 'id'], ['Görev', 'baslik'], ['Öncelik', (r) => ({ dusuk: 'Düşük', orta: 'Orta', yuksek: 'Yüksek' }[r.oncelik])], ['Atanan', 'atanan_adi', 'kisi']] }],
  ['not.liste', 'Vardiya notları', 'Vardiya defterindeki notlar', TUMU, 'vardiyalar', () => '/notlar', { sayfa: 'vardiya', anla: /vardiya not|\bnotlar(?:i|im)?\b|devir not/, bosYanit: 'Vardiya notu yok.',
    cikar: (v) => v.satirlar ?? v, kolon: [['No', 'id'], ['Not', 'metin'], ['Tamamlandı', 'tamamlandi', 'evet']] }],
  ['vardiya.liste', 'Vardiya çizelgesi', 'Bir günde kimin hangi saatte çalıştığı', TUMU, 'vardiyalar', (g) => `/?hafta=${g.tarih}`, { sayfa: 'vardiya', girdi: { tarih: { type: 'string', minLength: 10, maxLength: 10, description: 'Gün (YYYY-AA-GG)' }, bitis: { ...SECMELI_DONEM.bitis, description: 'Aynı haftadaki son gün (YYYY-AA-GG), isteğe bağlı' } }, zorunlu: ['tarih'], hazirla: (d) => ({ tarih: d?.baslangic ?? yerelGun() }),
    anla: /vardiya\w*|kim(?:ler)? (?:calis|gel|var)|calisan kim|mesai/, bosYanit: 'Bu gün için vardiya yazılmamış.',
    cikar: (v, g) => v.vardiyalar.filter((r) => r.tarih >= g.tarih && r.tarih <= (g.bitis ?? g.tarih)).map((r) => ({ ...r, ad: v.personel.find((p) => p.id === r.kullanici_id)?.ad_soyad })),
    kolon: [['Gün', 'tarih', 'tarih'], ['Çalışan', 'ad', 'kisi'], ['Başlangıç', 'baslangic'], ['Bitiş', 'bitis']] }],
  ['nobet.liste', 'Nöbet günleri', 'Kayıtlı nöbet günleri', TUMU, 'nobetler', (g) => `/?baslangic=${g.baslangic ?? yerelGun()}&bitis=${g.bitis ?? '9999-12-31'}`, { sayfa: 'nobetler', girdi: SECMELI_DONEM, anla: /nobet\w*/, bosYanit: (g) => (g.baslangic ? 'Bu dönemde kayıtlı nöbet yok.' : 'Bugünden sonra kayıtlı nöbet yok.'),
    cikar: (v, g) => v.filter((r) => (g.baslangic ? donemde(r.tarih, g) : r.tarih >= yerelGun())).sort((a, b) => a.tarih.localeCompare(b.tarih)), kolon: [['Gün', 'tarih', 'tarih'], ['Hafta günü', (r) => new Date(r.tarih + 'T12:00:00Z').toLocaleDateString('tr-TR', { weekday: 'long', timeZone: 'UTC' })], ['Not', 'notlar']] }],
  // ---- Kişiler: adlar ekranda açık, dış hizmete yer tutucuyla ----
  ['veresiye.liste', 'Veresiye borçluları', 'Borcu olan müşteriler ve bakiyeleri', TUMU, 'veresiye', () => '/', { sayfa: 'veresiye', bosYanit: 'Veresiye borcu olan müşteri yok.',
    anla: /veresiye\w* (?:liste|kimler|defter|dokum)|kim(?:ler|lerin|in|de)? .*(?:borclu|borcu var|veresiye)|veresiye\w* .*(?:olan(?:lar)? kim|kac kisi|kac musteri)|borclu musteri|bana borcu olan/,
    cikar: (v) => ({ satirlar: v.musteriler, ozet: [['Toplam alacak', v.ozet.toplam_alacak, 'tl'], ['Borçlu müşteri', v.ozet.borclu_musteri, 'sayi']] }), kolon: [['No', (r) => r.id ?? r.musteri_id], ['Müşteri', 'ad_soyad', 'kisi'], ['Borç', 'bakiye', 'tl'], ['Bekleyen gün', 'bekleyen_gun', 'sayi']] }],
  ['veresiye.hesap', 'Müşterinin veresiye hesabı', 'Bir müşterinin borcu ve hareketleri', TUMU, 'veresiye', (g) => `/${g.musteri_id}`, { sayfa: 'veresiye', musteri: true,
    cikar: (v) => ({ satirlar: v.hareketler ?? [], ozet: [['Müşteri', v.musteri.ad_soyad, 'kisi'], ['Borç', v.bakiye, 'tl']] }), kolon: [['Tarih', 'tarih', 'zaman'], ['İşlem', (r) => (r.acilis_duzeltme ? (r.tip === 'borc' ? 'Açılış borcu artırıldı' : 'Açılış borcu azaltıldı') : { tahsilat: 'Tahsilat', iade: 'İade', nakit_iade: 'Nakit iade' }[r.tip] ?? 'Borç')], ['Tutar', 'tutar', 'tl']] }],
  ['musteri.bilgi', 'Müşteri bilgisi', 'Müşterinin telefonu, veresiye borcu ve puanı', TUMU, 'musteriler', (g) => `/${g.musteri_id}`, { sayfa: 'musteriler', musteri: true,
    cikar: (v) => ({ satirlar: [], ozet: [['Müşteri', v.ad_soyad, 'kisi'], ['Telefon', v.telefon, 'tel'], ['Veresiye borcu', v.veresiye_bakiyesi, 'tl'], ['Puan', v.puan, 'sayi']] }), kolon: [] }],
  ['musteri.ara', 'Müşteri ara', 'Ad, telefon ya da TC ile müşteri', TUMU, 'musteriler', (g) => `/?q=${enc(g.sorgu)}`, { sayfa: 'musteriler', sorgu: 'zorunlu', yerel: true, bosYanit: 'Bu bilgiyle kayıtlı müşteri yok.',
    cikar: (v) => v.satirlar ?? v, kolon: [['No', 'id'], ['Müşteri', 'ad_soyad', 'kisi'], ['Telefon', 'telefon', 'tel']] }],
  ['musteri.aldiklari', 'Müşterinin aldığı ürünler', 'Müşterinin satın aldığı ürünler', YONETIM, 'musteriler', (g) => `/${g.musteri_id}/satislar`, { sayfa: 'hasta-takip', girdi: SECMELI_DONEM, musteri: true, saglik: true, bosYanit: 'Bu müşteriye kayıtlı satış yok.',
    cikar: (v, g, user) => urunleriEkle(v.filter((r) => r.sube_id === user.sube_id && donemde(yerelGunu(r.tarih), g))), kolon: [['Tarih', 'tarih', 'zaman'], ['Ürün', 'ad'], ['Adet', 'adet', 'sayi']] }],
  ['istek.liste', 'İstek defteri', 'Müşterilerin istediği, açık kayıtlar', TUMU, 'istekler', () => '/?durum=acik', { sayfa: 'istekler', anla: /istek (?:defter|liste)|istekler|ne istemis|istenen urun/, bosYanit: 'Açık istek yok.',
    cikar: (v) => v.satirlar ?? v, kolon: [['No', 'id'], ['Ürün', 'urun_adi'], ['Adet', 'adet', 'sayi'], ['İsteyen', 'musteri_adi', 'kisi'], ['Stok', 'stok', 'sayi']], saglik: true }],
  ['musteri.emanetler', 'Emanetler', 'Emanet verilen ve alınan ürünler', YONETIM, 'emanetler', () => '/', { sayfa: 'emanetler', anla: /emanet\w*/, bosYanit: 'Açık emanet yok.', saglik: true,
    cikar: (v) => (v.emanetler ?? []).filter((r) => r.acik_adet > 0), kolon: [['Tarih', 'tarih', 'tarih'], ['Kimin', (r) => r.musteri_adi ?? r.karsi_eczane, 'kisi'], ['Ürün', 'ilac_adi'], ['Açık adet', 'acik_adet', 'sayi']] }],
  ['hatirlatma.takvim', 'İlaç hatırlatma takvimi', 'İlacı bitmek üzere olan müşteriler', TUMU, 'hatirlatmalar', () => '/takvim', { sayfa: 'hatirlatmalar', anla: /hatirlatma\w*|ilaci bitecek|ilaci biten|kronik/, bosYanit: 'Yaklaşan hatırlatma yok.', saglik: true,
    cikar: (v) => v.liste ?? [], kolon: [['Müşteri', (r) => r.ad_soyad ?? r.musteri_adi, 'kisi'], ['Ürün', (r) => r.ilac_adi ?? r.ad], ['Tarih', (r) => r.bitis_tarihi ?? r.hatirlatma_tarihi ?? r.tarih, 'tarih']] }],
  ['ayar.isletme', 'İşletme ayarları', 'Kasiyer indirim sınırı, kasa çıkış sınırı ve kör kasa kapanışı', TUMU, 'ayarlar', () => '/', { sayfa: 'sistem', anla: /indirim limit|indirim sinir|kor kapanis|kasiyer\w* (?:en fazla|ne kadar) indirim/,
    cikar: (v) => ({ satirlar: [], ozet: [['Kasiyer indirim sınırı', v.kasiyer_indirim_limiti, 'yuzde'], ['Kasiyerin günlük kasa çıkış sınırı', v.kasiyer_kasa_cikis_limiti, 'tl'], ['Kör kasa kapanışı', Boolean(Number(v.kor_kapanis)), 'evet']] }), kolon: [] }],
];

// Bildirim, konusunun bölümü asistana kapalıysa listeye girmez. Tanınmayan konu bütün bölümler açıkken görünür.
const BILDIRIM_BOLUMU = [[/^(?:kritik_stok|skt_|stok_|its_)/, ['stok']], [/^geri_cagirma_/, ['stok', 'sayim']], [/^fiyat_/, ['urun']], [/^(?:dogum_|rapor_bitiyor|ilac_bitis|istek_|veresiye_|taksit_|emanet_)/, ['musteri']],
  [/^kasa_/, ['kasa']], [/^(?:devir_|nobet_)/, ['gorev']], [/^fatura_/, ['fatura']], [/^sgk_/, ['odeme']], [/^vade_/, ['fatura', 'tedarikci']], [/^(?:transfer_|siparis_)/, ['siparis']],
  [/^(?:sicaklik_|sayim_)/, ['sayim']], [/^medula_/, ['satis']]];
function bildirimAcik({ kod = '' }, user) {
  const { MODULLER, bolumAcikMi } = require('./moduller');
  const kapali = require('./izinler').izinleriOku(user.sube_id).kapali[user.rol];
  return (BILDIRIM_BOLUMU.find(([desen]) => desen.test(kod))?.[1] ?? MODULLER.map(([ad]) => ad)).every((ad) => bolumAcikMi(kapali, ad));
}

const yerelGunu = (z) => yerelDamga(String(z)).slice(0, 10);
function urunleriEkle(satislar) {
  const { db } = require('../db');
  const al = db.prepare('SELECT ilac_adi AS ad, adet FROM satis_kalemleri WHERE satis_id = ? ORDER BY id');
  return satislar.filter((s) => !s.iptal_tarihi).slice(0, EN_COK).flatMap((s) => al.all(s.id).map((k) => ({ ...k, tarih: s.tarih })));
}

const GENIS = new Map(T.map(([ad, baslik, aciklama, roller, rota, yol, ek]) => [ad, { ad, baslik, aciklama, roller, rota, yol, ...ek }]));

function girdiSemasi(t) {
  const no = (description) => ({ type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER, description });
  const properties = { ...(t.urun && { ilac_id: no('Ürün numarası') }), ...(t.musteri && { musteri_id: no('Müşteri numarası') }),
    ...(t.donem && { baslangic: { ...TARIH, description: 'İlk gün (YYYY-AA-GG)' }, bitis: { ...TARIH, description: 'Son gün (YYYY-AA-GG)' } }),
    ...(t.sorgu && { sorgu: { type: 'string', minLength: 1, maxLength: 100, description: 'Süzülecek ad' } }), ...t.girdi };
  return { type: 'object', properties, additionalProperties: false,
    required: [...(t.urun ? ['ilac_id'] : []), ...(t.musteri ? ['musteri_id'] : []), ...(t.donem ? ['baslangic', 'bitis'] : []), ...(t.sorgu === 'zorunlu' ? ['sorgu'] : []), ...(t.zorunlu ?? [])] };
}

const gecersiz = (mesaj) => { throw Object.assign(new Error(mesaj), { status: 400, guvenli: true }); };

// Kör sayım açıkken kasiyere stok adedi hiçbir okumada verilmez (routes/ilaclar.js ile aynı kural).
const KOR_SAYIM = new Set(['stok.hareketler', 'stok.partiler', 'stok.yeterlik']);

async function genisOku(t, user, girdi, firmaUyar) {
  const kor = Boolean(require('../routes/ilaclar').korSayimAktifMi?.({ user }));
  if (kor && KOR_SAYIM.has(t.ad)) throw Object.assign(new Error('Sayım sürdüğü için stok adedi gösterilmiyor.'), { status: 403, guvenli: true });
  for (const alan of ['baslangic', 'bitis', 'tarih']) if (girdi[alan] && !gecerliGun(girdi[alan])) gecersiz('Tarih YYYY-AA-GG biçiminde olmalı.');
  if (girdi.ay && !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(girdi.ay)) gecersiz('Ay YYYY-AA biçiminde olmalı.');
  if (t.donem && (girdi.baslangic > girdi.bitis || gunFarki(girdi.baslangic, girdi.bitis) > 800)) gecersiz('Tarih aralığı geçersiz.');
  const veri = await rotaOku(t.rota, user, t.yol(girdi, user));
  const cikan = t.cikar(veri, girdi, user);
  let { satirlar, ozet = [] } = Array.isArray(cikan) ? { satirlar: cikan } : cikan;
  if (girdi.sorgu && t.suzAlan) {
    const uyar = firmaUyar(girdi.sorgu);
    satirlar = satirlar.filter((r) => t.suzAlan.some((a) => r[a] && uyar(r[a])));
  }
  const deger = (r, alan) => (typeof alan === 'function' ? alan(r, veri) : r[alan]);
  const goster = satirlar.slice(0, EN_COK);
  return { baslik: t.baslik, bosYanit: (typeof t.bosYanit === 'function' ? t.bosYanit(girdi) : t.bosYanit) ?? 'Kayıt yok.', ...(t.donem && { donem: girdi.baslangic === girdi.bitis ? gunTr(girdi.bitis) : `${gunTr(girdi.baslangic)} – ${gunTr(girdi.bitis)}` }),
    ozet: ozet.map(([ad, d, bicim]) => ({ ad, deger: yaz(d, bicim), ...(['kisi', 'tel'].includes(bicim) && { kisi: bicim }) })),
    basliklar: t.kolon.map(([ad]) => ad), kisiSutunlari: t.kolon.flatMap(([, , b], i) => (['kisi', 'tel'].includes(b) ? [[i, b]] : [])),
    satirlar: goster.map((r) => t.kolon.map(([ad, alan, bicim]) => (kor && ad === 'Stok' ? '—' : yaz(deger(r, alan), bicim)))), toplam: satirlar.length };
}

function genisAraclar({ oku, firmaUyar }) {
  return [...GENIS.values()].map((t) => ({ ...oku(t.ad, t.baslik, t.aciklama, t.roller, (user, girdi) => genisOku(t, user, girdi, firmaUyar), girdiSemasi(t)), genis: true, pencereyeOzel: true }));
}

// Dış hizmete açık olanlar: hasta/sağlık içeren ve yalnız ekranda gösterilen okumalar hiç yoktur.
const disaAcik = (ad) => { const t = GENIS.get(ad); return Boolean(t) && !t.saglik && !t.yerel; };

module.exports = { GENIS, genisAraclar, disaAcik, gunTr, tl };
