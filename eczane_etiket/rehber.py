"""İlaç Rehberi: etken madde bilgileri, rapor / reçete kuralları, majistral formüller ve hesaplar.

Bu modül arayüzden bağımsızdır (Tkinter kullanmaz).

ÖNEMLİ: Buradaki bilgiler eczacıya hızlı hatırlatma amaçlı GENEL özetlerdir.
- Doz ve uyarılar ürünün güncel Kısa Ürün Bilgisi (KÜB) / Kullanma Talimatı (KT) yerine geçmez.
- Rapor ve ödeme kuralları Sağlık Uygulama Tebliği (SUT) ile sık değişir; kesin karar için
  Medula provizyon sonucu ve güncel SUT metni esastır.
Eczacı her kaydın altına kendi notunu ekleyebilir (rehber_notlari.json).
"""

from typing import Iterable, Optional

from . import paths
from .jsonutil import read_json, write_json

NOTES_NAME = "rehber_notlari.json"

GENEL_UYARI = (
    "Bu bilgiler hızlı hatırlatma amaçlı genel özetlerdir; ürünün güncel KÜB/KT'si, "
    "Medula provizyon sonucu ve güncel SUT metni esastır."
)

_TR = str.maketrans({"İ": "i", "I": "ı", "Ş": "ş", "Ğ": "ğ", "Ü": "ü", "Ö": "ö", "Ç": "ç"})
_SADE = str.maketrans("ışğüöç", "isguoc")


def sade(text) -> str:
    """Arama için: küçük harf, Türkçe harfler sadeleşmiş ("İLAÇ" -> "ilac")."""
    return str(text or "").translate(_TR).lower().translate(_SADE).strip()


# ---------------------------------------------------------------------------
# 1. Etken madde kartları
# ---------------------------------------------------------------------------
# Alanlar: ad, grup, ornekler (piyasa adları), kullanim, doz (erişkin, genel), alim,
# yan_etki, dikkat, gebelik, etkilesim, recete (normal/yesil/kirmizi), rapor (RAPOR_KURALLARI anahtarı)
ETKEN_MADDELER = [
    {
        "ad": "Parasetamol", "grup": "Ağrı kesici / ateş düşürücü",
        "ornekler": ["Parol", "Minoset", "Calpol", "Tamol", "A-Ferin (kombine)"],
        "kullanim": "Hafif-orta ağrı ve ateş.",
        "doz": "Erişkin: 500-1000 mg, 4-6 saatte bir; günde en fazla 4 g (karaciğer hastalığı, düzenli alkol ya da düşük kiloda 2-3 g).",
        "alim": "Aç ya da tok alınabilir.",
        "yan_etki": "Önerilen dozda genellikle iyi tolere edilir; nadiren döküntü.",
        "dikkat": "Soğuk algınlığı kombinasyonlarında da bulunur: aynı anda iki parasetamollü ürün kullanılmamalı. Doz aşımı ciddi karaciğer hasarı yapar.",
        "gebelik": "Gebelikte ve emzirmede gerektiğinde tercih edilen ağrı kesicidir.",
        "etkilesim": "Varfarin (uzun süreli yüksek dozda INR artabilir), alkol.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "İbuprofen", "grup": "NSAİİ (ağrı kesici, iltihap giderici)",
        "ornekler": ["Nurofen", "Brufen", "Advil", "Pedifen", "Dolven"],
        "kullanim": "Ağrı, ateş, adet sancısı, kas-eklem ağrıları.",
        "doz": "Erişkin: 200-400 mg, 6-8 saatte bir; reçetesiz kullanımda günde en fazla 1200 mg, hekim önerisiyle 2400 mg.",
        "alim": "Tok karnına, bol suyla.",
        "yan_etki": "Mide yanması, bulantı; uzun kullanımda mide kanaması, böbrek etkilenmesi, tansiyon yükselmesi.",
        "dikkat": "Mide ülseri, böbrek yetmezliği, kalp yetmezliği, aspirin astımı olanlarda kaçınılır. Başka bir NSAİİ ile birlikte verilmez.",
        "gebelik": "Gebeliğin son 3 ayında kullanılmaz; diğer dönemlerde hekim önerisiyle.",
        "etkilesim": "Kan sulandırıcılar (kanama), ACE inhibitörü/ARB ve diüretikler (böbrek), lityum, metotreksat, düşük doz aspirin.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Diklofenak", "grup": "NSAİİ",
        "ornekler": ["Voltaren", "Dikloron", "Cataflam", "Diclomec"],
        "kullanim": "Kas-iskelet ağrıları, romatizmal hastalıklar, akut ağrı.",
        "doz": "Erişkin: günde 75-150 mg, 2-3 doza bölünerek.",
        "alim": "Tok karnına. Jel formu yalnızca sağlam cilde sürülür.",
        "yan_etki": "Mide şikâyetleri, baş dönmesi, karaciğer enzim yüksekliği.",
        "dikkat": "Kalp-damar hastalığı olanlarda en düşük doz, en kısa süre. Başka NSAİİ ile birlikte verilmez.",
        "gebelik": "Gebeliğin son 3 ayında kullanılmaz.",
        "etkilesim": "Kan sulandırıcılar, ACE inhibitörü/ARB, diüretikler, lityum, metotreksat.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Asetilsalisilik asit (düşük doz)", "grup": "Antiagregan (kan sulandırıcı)",
        "ornekler": ["Coraspin", "Ecopirin", "Babyprin"],
        "kullanim": "Kalp krizi ve inmeden korunma (hekim önerisiyle).",
        "doz": "Günde 75-150 mg, tek doz.",
        "alim": "Tok karnına; enterik kaplı tablet çiğnenmez, bölünmez.",
        "yan_etki": "Mide yanması, morarma, kanamaya yatkınlık.",
        "dikkat": "Aktif ülser ve kanama bozukluğunda kullanılmaz. Çocuklarda viral enfeksiyonda verilmez (Reye sendromu). Ameliyat/diş çekimi öncesi hekime sorulur.",
        "gebelik": "Yalnızca hekim önerisiyle; son 3 ayda yüksek dozdan kaçınılır.",
        "etkilesim": "NSAİİ'ler (ibuprofen etkisini azaltabilir, kanama artar), varfarin ve diğer kan sulandırıcılar, SSRI'lar.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Amoksisilin + klavulanik asit", "grup": "Antibiyotik (penisilin)",
        "ornekler": ["Augmentin", "Klamoks", "Amoklavin", "Croxilex"],
        "kullanim": "Üst ve alt solunum yolu, idrar yolu, cilt ve diş enfeksiyonları.",
        "doz": "Erişkin: 1000 mg (875/125) günde 2 kez ya da 625 mg günde 3 kez; çocukta kiloya göre.",
        "alim": "Yemeğin başında alınır (mide şikâyetini azaltır, emilimi artırır).",
        "yan_etki": "İshal, bulantı, mantar enfeksiyonu, döküntü.",
        "dikkat": "Penisilin alerjisi sorulmalı. Süspansiyon sulandırıldıktan sonra buzdolabında saklanır ve genellikle 7 gün içinde kullanılır. Kutu bitirilmeli.",
        "gebelik": "Gebelikte hekim önerisiyle kullanılabilir.",
        "etkilesim": "Varfarin (INR artabilir), metotreksat, allopurinol (döküntü riski).",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Azitromisin", "grup": "Antibiyotik (makrolid)",
        "ornekler": ["Zitromax", "Azitro", "Azomax", "Azro"],
        "kullanim": "Solunum yolu enfeksiyonları, bazı cilt ve cinsel yolla bulaşan enfeksiyonlar.",
        "doz": "Erişkin: günde 500 mg, 3 gün (ya da 1. gün 500 mg, sonra 4 gün 250 mg).",
        "alim": "Tablet aç ya da tok alınabilir.",
        "yan_etki": "Bulantı, ishal, karın ağrısı.",
        "dikkat": "QT uzaması riski: kalp ritim bozukluğu olanlarda ve QT uzatan ilaçlarla dikkat.",
        "gebelik": "Hekim önerisiyle.",
        "etkilesim": "Antasitler (2 saat ara), varfarin, digoksin, QT uzatan ilaçlar.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Siprofloksasin", "grup": "Antibiyotik (florokinolon)",
        "ornekler": ["Cipro", "Ciproxin", "Siprosan", "Ciprasid"],
        "kullanim": "İdrar yolu ve bazı bağırsak, solunum, kemik enfeksiyonları.",
        "doz": "Erişkin: 250-750 mg, günde 2 kez.",
        "alim": "Bol suyla. Süt, yoğurt, kalsiyum/demir/magnezyum/çinko içeren ürünlerden 2 saat önce ya da 6 saat sonra.",
        "yan_etki": "Bulantı, baş dönmesi, güneşe duyarlılık, tendon ağrısı.",
        "dikkat": "Tendon iltihabı/kopması, sinir hasarı riski; 18 yaş altında ve gebelikte genellikle kullanılmaz. Güneşten korunulmalı.",
        "gebelik": "Gebelik ve emzirmede önerilmez.",
        "etkilesim": "Antasitler, demir, kalsiyum (emilim azalır), tizanidin (birlikte kullanılmaz), teofilin, varfarin.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Metformin", "grup": "Oral antidiyabetik (biguanid)",
        "ornekler": ["Glucophage", "Glifor", "Matofin", "Diaformin"],
        "kullanim": "Tip 2 diyabet.",
        "doz": "Başlangıç 500 mg günde 1-2 kez; kademeli artırılır, günde en fazla 2000-3000 mg.",
        "alim": "Yemekle birlikte ya da yemekten hemen sonra (mide şikâyetini azaltır).",
        "yan_etki": "Bulantı, ishal, ağızda metalik tat; uzun kullanımda B12 eksikliği.",
        "dikkat": "Ağır böbrek yetmezliğinde kullanılmaz. Kontrast maddeli çekim ve ameliyat öncesi hekime sorulur (laktik asidoz riski).",
        "gebelik": "Hekim kararıyla.",
        "etkilesim": "Alkol (laktik asidoz), iyotlu kontrast maddeler.",
        "recete": "normal", "rapor": "diyabet",
    },
    {
        "ad": "İnsülin (analog ve insan insülinleri)", "grup": "Diyabet",
        "ornekler": ["Lantus", "Toujeo", "Levemir", "NovoRapid", "Humalog", "Apidra", "Humulin"],
        "kullanim": "Tip 1 ve tip 2 diyabet.",
        "doz": "Kişiye özel; hekim belirler.",
        "alim": "Cilt altına; enjeksiyon bölgesi her seferinde değiştirilir.",
        "yan_etki": "Kan şekeri düşmesi (terleme, titreme, çarpıntı), kilo artışı, enjeksiyon yerinde sertlik.",
        "dikkat": "Açılmamış kalem/flakon buzdolabında (2-8°C), dondurulmadan saklanır; kullanıma alınan kalem oda sıcaklığında genellikle 4 hafta. Hastaya hipoglisemi belirtileri ve yanında şeker taşıması anlatılır.",
        "gebelik": "Gebelikte diyabet tedavisinde temel seçenektir; hekim takibinde.",
        "etkilesim": "Beta blokerler (hipoglisemi belirtilerini gizler), kortikosteroidler (şekeri yükseltir), alkol.",
        "recete": "normal", "rapor": "diyabet",
    },
    {
        "ad": "Atorvastatin", "grup": "Kolesterol düşürücü (statin)",
        "ornekler": ["Lipitor", "Ator", "Kolestor", "Avitorel"],
        "kullanim": "Yüksek kolesterol, kalp-damar hastalığından korunma.",
        "doz": "Günde 10-80 mg, tek doz.",
        "alim": "Günün herhangi bir saatinde, aç ya da tok.",
        "yan_etki": "Kas ağrısı, karaciğer enzim yüksekliği, sindirim şikâyetleri.",
        "dikkat": "Açıklanamayan kas ağrısı, güçsüzlük ya da koyu idrar olursa hekime başvurulmalı. Greyfurt suyundan kaçınılır.",
        "gebelik": "Gebelik ve emzirmede kullanılmaz.",
        "etkilesim": "Klaritromisin, itrakonazol, siklosporin, gemfibrozil (kas hasarı riski), greyfurt suyu.",
        "recete": "normal", "rapor": "lipid",
    },
    {
        "ad": "Klopidogrel", "grup": "Antiagregan (kan sulandırıcı)",
        "ornekler": ["Plavix", "Planor", "Karum", "Pingel"],
        "kullanim": "Stent sonrası, kalp krizi ve inmeden korunma.",
        "doz": "Günde 75 mg, tek doz.",
        "alim": "Aç ya da tok.",
        "yan_etki": "Kanama, morarma, mide şikâyeti.",
        "dikkat": "Hekime danışmadan kesilmez (stent tıkanması riski). Ameliyat/diş çekimi öncesi hekime sorulur.",
        "gebelik": "Hekim kararıyla.",
        "etkilesim": "Omeprazol/esomeprazol (etkiyi azaltabilir), NSAİİ'ler, varfarin ve diğer kan sulandırıcılar.",
        "recete": "normal", "rapor": "antiagregan",
    },
    {
        "ad": "Varfarin", "grup": "Antikoagülan (kan sulandırıcı)",
        "ornekler": ["Coumadin", "Orfarin"],
        "kullanim": "Pıhtı oluşumunun önlenmesi ve tedavisi, kalp kapak protezi, atriyal fibrilasyon.",
        "doz": "INR değerine göre kişiye özel; hekim belirler.",
        "alim": "Her gün aynı saatte.",
        "yan_etki": "Kanama (burun, diş eti, idrarda/dışkıda kan), morarma.",
        "dikkat": "Düzenli INR takibi şart. Yeşil yapraklı sebze tüketimi ani değiştirilmemeli. Yeni başlanan her ilaç ve bitkisel ürün için eczacıya/hekime sorulmalı.",
        "gebelik": "Gebelikte kullanılmaz.",
        "etkilesim": "Çok sayıda: NSAİİ'ler, aspirin, antibiyotikler, amiodaron, flukonazol, sarı kantaron, K vitamini.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Rivaroksaban / Apiksaban / Dabigatran / Edoksaban", "grup": "Yeni nesil oral antikoagülan",
        "ornekler": ["Xarelto", "Eliquis", "Pradaxa", "Lixiana"],
        "kullanim": "Atriyal fibrilasyonda inmeden korunma, derin ven trombozu ve akciğer embolisi.",
        "doz": "Endikasyona ve böbrek fonksiyonuna göre; hekim belirler.",
        "alim": "Rivaroksaban 15-20 mg yemekle alınır. Dabigatran kapsülü açılmaz, orijinal ambalajında saklanır.",
        "yan_etki": "Kanama, morarma, mide şikâyeti (dabigatran).",
        "dikkat": "Doz atlanmamalı; hekime danışmadan kesilmemeli. Ameliyat/diş çekimi öncesi hekime sorulur.",
        "gebelik": "Gebelik ve emzirmede önerilmez.",
        "etkilesim": "NSAİİ'ler ve diğer kan sulandırıcılar, ketokonazol/itrakonazol, rifampisin, karbamazepin, sarı kantaron.",
        "recete": "normal", "rapor": "antikoagulan",
    },
    {
        "ad": "Omeprazol / Lansoprazol / Pantoprazol / Esomeprazol", "grup": "Mide asidi azaltıcı (PPİ)",
        "ornekler": ["Losec", "Omeprol", "Lansor", "Pantpas", "Pulcet", "Nexium"],
        "kullanim": "Reflü, mide-onikiparmak bağırsağı ülseri, NSAİİ kullanımında mide koruma.",
        "doz": "Genellikle günde 1 kez 20-40 mg.",
        "alim": "Sabah aç karnına, kahvaltıdan 30-60 dakika önce; tablet/kapsül çiğnenmez.",
        "yan_etki": "Baş ağrısı, ishal, karın ağrısı; uzun kullanımda B12 ve magnezyum eksikliği, kırık riski.",
        "dikkat": "Gereksiz uzun süreli kullanımdan kaçınılır.",
        "gebelik": "Hekim önerisiyle.",
        "etkilesim": "Klopidogrel (omeprazol/esomeprazol), demir, itrakonazol, levotiroksin emilimi.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Levotiroksin", "grup": "Tiroid hormonu",
        "ornekler": ["Levotiron", "Euthyrox", "Tefor"],
        "kullanim": "Hipotiroidi (tiroid bezinin az çalışması).",
        "doz": "Kişiye özel; TSH değerine göre hekim ayarlar.",
        "alim": "Sabah aç karnına, kahvaltıdan en az 30 dakika önce, yalnızca suyla.",
        "yan_etki": "Doz fazlaysa çarpıntı, terleme, kilo kaybı, uykusuzluk.",
        "dikkat": "Her gün aynı saatte alınır. Farklı markalar arasında geçişte TSH kontrolü gerekebilir.",
        "gebelik": "Gebelikte kullanılır; doz ihtiyacı artabilir, hekim takibinde.",
        "etkilesim": "Demir, kalsiyum, antasitler, PPİ'ler (emilimi azaltır; en az 4 saat ara), soya, kahve.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Amlodipin", "grup": "Tansiyon ilacı (kalsiyum kanal blokeri)",
        "ornekler": ["Norvasc", "Amlodis", "Monovas", "Vazkor"],
        "kullanim": "Yüksek tansiyon, göğüs ağrısı (angina).",
        "doz": "Günde 5-10 mg, tek doz.",
        "alim": "Aç ya da tok, her gün aynı saatte.",
        "yan_etki": "Ayak bileklerinde şişme, yüzde kızarma, baş ağrısı, çarpıntı.",
        "dikkat": "Ayak şişmesi sık görülür; rahatsız ediyorsa hekime bildirilir.",
        "gebelik": "Hekim kararıyla.",
        "etkilesim": "Simvastatin (yüksek dozda), klaritromisin, greyfurt suyu.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Ramipril / Perindopril / Enalapril (ACE inhibitörleri)", "grup": "Tansiyon ve kalp ilacı",
        "ornekler": ["Delix", "Coversyl", "Enapril", "Konveril"],
        "kullanim": "Yüksek tansiyon, kalp yetmezliği, diyabetik böbrek koruması.",
        "doz": "Etken maddeye göre değişir; düşük dozla başlanır.",
        "alim": "Aç ya da tok.",
        "yan_etki": "Kuru öksürük, baş dönmesi, potasyum yükselmesi; nadiren dudak-dil şişmesi (anjiyoödem).",
        "dikkat": "Dudak, dil, boğaz şişmesi olursa ilaç kesilip acile başvurulur. Geçmeyen kuru öksürük hekime bildirilir.",
        "gebelik": "Gebelikte kullanılmaz.",
        "etkilesim": "Potasyum tuzları ve potasyum tutucu diüretikler, NSAİİ'ler, lityum, ARB'ler.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Valsartan / Losartan / Kandesartan / Telmisartan (ARB)", "grup": "Tansiyon ilacı",
        "ornekler": ["Diovan", "Cozaar", "Atacand", "Micardis"],
        "kullanim": "Yüksek tansiyon, kalp yetmezliği.",
        "doz": "Etken maddeye göre değişir.",
        "alim": "Aç ya da tok.",
        "yan_etki": "Baş dönmesi, potasyum yükselmesi.",
        "dikkat": "ACE inhibitörüne bağlı öksürüğü olanlarda seçenek.",
        "gebelik": "Gebelikte kullanılmaz.",
        "etkilesim": "Potasyum tuzları, potasyum tutucu diüretikler, NSAİİ'ler, lityum.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Metoprolol / Bisoprolol / Nebivolol (beta blokerler)", "grup": "Kalp ve tansiyon ilacı",
        "ornekler": ["Beloc", "Concor", "Vasoxen", "Saneloc"],
        "kullanim": "Yüksek tansiyon, kalp yetmezliği, ritim bozukluğu, angina.",
        "doz": "Etken maddeye göre değişir.",
        "alim": "Kontrollü salımlı tabletler çiğnenmez.",
        "yan_etki": "Yorgunluk, nabız yavaşlaması, el-ayak soğukluğu, baş dönmesi.",
        "dikkat": "Birden kesilmez (hekim kademeli azaltır). Astım/KOAH hastalarında dikkat. Diyabetlilerde kan şekeri düşmesi belirtilerini gizleyebilir.",
        "gebelik": "Hekim kararıyla.",
        "etkilesim": "Verapamil, diltiazem (kalp bloğu), digoksin, insülin ve şeker ilaçları.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Furosemid", "grup": "İdrar söktürücü (diüretik)",
        "ornekler": ["Lasix", "Desal", "Furomid"],
        "kullanim": "Ödem, kalp yetmezliği, yüksek tansiyon.",
        "doz": "Günde 20-80 mg; hekim ayarlar.",
        "alim": "Sabah alınır (gece idrara kalkmamak için).",
        "yan_etki": "Sık idrara çıkma, potasyum düşüklüğü, baş dönmesi, kramplar.",
        "dikkat": "Aşırı sıvı kaybı, halsizlik, kramp olursa hekime bildirilir.",
        "gebelik": "Hekim kararıyla.",
        "etkilesim": "Digoksin (potasyum düşüklüğünde zehirlenme riski), NSAİİ'ler, aminoglikozitler, lityum.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Salbutamol (inhaler)", "grup": "Kısa etkili bronş genişletici",
        "ornekler": ["Ventolin", "Salbulin", "Ventosal"],
        "kullanim": "Astım ve KOAH'ta nefes darlığı atağını gidermek.",
        "doz": "Gerektiğinde 1-2 püskürtme; günde genellikle en fazla 8 püskürtme.",
        "alim": "Kullanmadan önce çalkalanır; çocuklarda ve koordinasyon güçlüğünde aracı hazne (spacer) önerilir.",
        "yan_etki": "Ellerde titreme, çarpıntı, baş ağrısı.",
        "dikkat": "Haftada 2 kereden fazla gerekiyorsa astım kontrol altında değildir; hekime başvurulur.",
        "gebelik": "Gerektiğinde kullanılabilir.",
        "etkilesim": "Beta blokerler (etkiyi azaltır).",
        "recete": "normal", "rapor": "astim_koah",
    },
    {
        "ad": "İnhaler kortikosteroid ve kombinasyonları", "grup": "Astım / KOAH koruyucu tedavi",
        "ornekler": ["Seretide", "Symbicort", "Foster", "Flixotide", "Pulmicort", "Spiriva"],
        "kullanim": "Astım ve KOAH'ın düzenli (koruyucu) tedavisi.",
        "doz": "Ürüne göre günde 1-2 kez.",
        "alim": "Şikâyet olmasa da düzenli kullanılır. Kortizonlu inhalerden sonra ağız suyla çalkalanıp tükürülür.",
        "yan_etki": "Ağızda pamukçuk, ses kısıklığı.",
        "dikkat": "Cihaz kullanım tekniği hastaya gösterilmelidir (kuru toz inhalerde güçlü ve derin, ölçülü dozda yavaş ve derin nefes).",
        "gebelik": "Hekim önerisiyle sürdürülür.",
        "etkilesim": "Ritonavir, ketokonazol (kortizon etkisi artar).",
        "recete": "normal", "rapor": "astim_koah",
    },
    {
        "ad": "Essitalopram / Sertralin / Fluoksetin / Paroksetin (SSRI)", "grup": "Antidepresan",
        "ornekler": ["Cipralex", "Lustral", "Prozac", "Paxil", "Selectra"],
        "kullanim": "Depresyon, anksiyete bozuklukları, panik bozukluk, OKB.",
        "doz": "Etken maddeye göre; düşük dozla başlanır.",
        "alim": "Genellikle sabah, aç ya da tok.",
        "yan_etki": "İlk haftalarda bulantı, huzursuzluk, uyku değişikliği; cinsel işlev şikâyetleri.",
        "dikkat": "Etkisi 2-4 haftada başlar. Birden kesilmez. Özellikle gençlerde ilk haftalarda ruh hali yakından izlenir.",
        "gebelik": "Hekim kararıyla.",
        "etkilesim": "MAO inhibitörleri (birlikte kullanılmaz), tramadol, triptanlar, sarı kantaron (serotonin sendromu), NSAİİ/aspirin (kanama).",
        "recete": "normal", "rapor": "psikiyatri",
    },
    {
        "ad": "Alprazolam / Diazepam / Lorazepam / Klonazepam", "grup": "Benzodiazepin (yatıştırıcı)",
        "ornekler": ["Xanax", "Diazem", "Ativan", "Rivotril"],
        "kullanim": "Anksiyete, panik atak, uykusuzluk, nöbet (kısa süreli).",
        "doz": "Hekim belirler; en düşük doz, en kısa süre.",
        "alim": "Alkolle birlikte alınmaz.",
        "yan_etki": "Uyku hali, dikkat azalması, denge kaybı, unutkanlık.",
        "dikkat": "Bağımlılık yapabilir; birden kesilmez. Araç ve makine kullanımını etkiler. Yaşlılarda düşme riski.",
        "gebelik": "Gebelik ve emzirmede kaçınılır.",
        "etkilesim": "Alkol, opioidler, diğer yatıştırıcılar (solunum baskılanması).",
        "recete": "yesil", "rapor": None,
    },
    {
        "ad": "Metilfenidat", "grup": "DEHB ilacı (uyarıcı)",
        "ornekler": ["Ritalin", "Concerta", "Medikinet"],
        "kullanim": "Dikkat eksikliği ve hiperaktivite bozukluğu.",
        "doz": "Hekim belirler.",
        "alim": "Sabah; uzun etkili tabletler bölünmez, çiğnenmez.",
        "yan_etki": "İştah azalması, uykusuzluk, çarpıntı, baş ağrısı.",
        "dikkat": "Boy-kilo ve tansiyon takibi yapılır.",
        "gebelik": "Hekim kararıyla.",
        "etkilesim": "MAO inhibitörleri, tansiyon ilaçları.",
        "recete": "kirmizi", "rapor": None,
    },
    {
        "ad": "Tramadol", "grup": "Opioid ağrı kesici",
        "ornekler": ["Contramal", "Tramosel", "Zaldiar (parasetamollü)"],
        "kullanim": "Orta-şiddetli ağrı.",
        "doz": "50-100 mg, 4-6 saatte bir; günde en fazla 400 mg.",
        "alim": "Aç ya da tok.",
        "yan_etki": "Bulantı, baş dönmesi, kabızlık, uyku hali.",
        "dikkat": "Bağımlılık ve nöbet riski. Araç kullanımını etkiler.",
        "gebelik": "Kaçınılır.",
        "etkilesim": "SSRI/SNRI ve MAO inhibitörleri (serotonin sendromu, nöbet), alkol, benzodiazepinler.",
        "recete": "yesil", "rapor": None,
    },
    {
        "ad": "Setirizin / Loratadin / Desloratadin / Feksofenadin", "grup": "Alerji ilacı (antihistaminik)",
        "ornekler": ["Zyrtec", "Allerset", "Claritine", "Aerius", "Fexofen"],
        "kullanim": "Alerjik nezle, kurdeşen, kaşıntı.",
        "doz": "Günde 1 tablet.",
        "alim": "Aç ya da tok. Feksofenadin meyve suyuyla alınmaz.",
        "yan_etki": "Hafif uyku hali (özellikle setirizin), ağız kuruluğu.",
        "dikkat": "Uyku yaparsa akşam alınması önerilir.",
        "gebelik": "Hekim önerisiyle (loratadin ve setirizin daha çok tercih edilir).",
        "etkilesim": "Alkol ve yatıştırıcılar (uyku hali artar).",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Alendronat / Risedronat / İbandronat", "grup": "Kemik erimesi ilacı (bifosfonat)",
        "ornekler": ["Fosamax", "Actonel", "Bonviva", "Osteomax"],
        "kullanim": "Osteoporoz (kemik erimesi).",
        "doz": "Haftada 1 (alendronat 70 mg, risedronat 35 mg) ya da ayda 1 (ibandronat 150 mg).",
        "alim": "Sabah aç karnına, bir dolu bardak suyla; sonra en az 30 dakika (ibandronatta 60 dakika) yatılmaz, bir şey yenmez, içilmez.",
        "yan_etki": "Yemek borusu tahrişi, mide yanması, kas-kemik ağrısı.",
        "dikkat": "Yanlış alınırsa yemek borusunda yara yapar. Diş çekimi/implant öncesi hekime bildirilir (çene kemiği sorunu).",
        "gebelik": "Kullanılmaz.",
        "etkilesim": "Kalsiyum, demir, antasitler (en az 30 dakika sonra).",
        "recete": "normal", "rapor": "osteoporoz",
    },
    {
        "ad": "Demir preparatları", "grup": "Kansızlık tedavisi",
        "ornekler": ["Ferro Sanol", "Ferrum Hausmann", "Maltofer", "Tardyferon"],
        "kullanim": "Demir eksikliği ve demir eksikliği anemisi.",
        "doz": "Hekim belirler; genellikle günde 100-200 mg elementer demir.",
        "alim": "Emilim aç karnına daha iyidir; mideyi rahatsız ederse tok alınır. C vitamini emilimi artırır.",
        "yan_etki": "Kabızlık, bulantı, dışkıda koyulaşma (beklenen bir durum).",
        "dikkat": "Çay, kahve, süt ve antasitlerle birlikte alınmaz (2 saat ara). Çocukların erişemeyeceği yerde saklanır (zehirlenme riski).",
        "gebelik": "Gebelikte hekim önerisiyle kullanılır.",
        "etkilesim": "Levotiroksin, siprofloksasin/tetrasiklin, antasitler, kalsiyum (emilimi karşılıklı azaltır).",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Prednizolon / Metilprednizolon / Deksametazon", "grup": "Kortikosteroid (kortizon)",
        "ornekler": ["Deltacortril", "Prednol", "Dekort"],
        "kullanim": "Alerjik, iltihaplı ve bağışıklık sistemi hastalıkları.",
        "doz": "Hastalığa göre; hekim belirler.",
        "alim": "Sabah, tok karnına.",
        "yan_etki": "Kısa sürede: iştah artışı, uykusuzluk, kan şekeri ve tansiyon yükselmesi. Uzun sürede: kemik erimesi, kilo artışı, enfeksiyona yatkınlık.",
        "dikkat": "Uzun süre kullanıldıysa birden kesilmez; hekim dozu kademeli azaltır. Diyabetlilerde kan şekeri yakından izlenir.",
        "gebelik": "Hekim kararıyla.",
        "etkilesim": "NSAİİ'ler (mide kanaması), diyabet ilaçları, varfarin, canlı aşılar.",
        "recete": "normal", "rapor": None,
    },
    {
        "ad": "Pregabalin / Gabapentin", "grup": "Nöropatik ağrı ve nöbet ilacı",
        "ornekler": ["Lyrica", "Neurontin", "Gabateva", "Regapen"],
        "kullanim": "Sinir kaynaklı ağrı, fibromiyalji, epilepside ek tedavi, yaygın anksiyete (pregabalin).",
        "doz": "Düşük dozla başlanıp artırılır; böbrek fonksiyonuna göre ayarlanır.",
        "alim": "Aç ya da tok.",
        "yan_etki": "Baş dönmesi, uyku hali, kilo artışı, ayaklarda şişme.",
        "dikkat": "Kötüye kullanım riski vardır; reçete türü ve yazım kuralları için güncel düzenleme kontrol edilmelidir. Birden kesilmez.",
        "gebelik": "Hekim kararıyla.",
        "etkilesim": "Alkol, opioidler, benzodiazepinler (uyku hali, solunum baskılanması).",
        "recete": "izlemeli", "rapor": None,
    },
]


# ---------------------------------------------------------------------------
# 2. Reçete türleri
# ---------------------------------------------------------------------------
RECETE_TURLERI = [
    {
        "anahtar": "normal", "ad": "Normal (beyaz) reçete", "renk": "#f8fafc",
        "ozet": "Özel izleme gerektirmeyen ilaçların çoğu.",
        "kurallar": [
            "Reçete Medula/e-reçete üzerinden karşılanır; elle yazılan reçetelerde hekim kaşesi ve imzası aranır.",
            "Antibiyotikler yalnızca reçeteyle verilir.",
        ],
    },
    {
        "anahtar": "yesil", "ad": "Yeşil reçete", "renk": "#dcfce7",
        "ozet": "Psikotrop ilaçlar: benzodiazepinler (alprazolam, diazepam, klonazepam), tramadol, zolpidem gibi.",
        "kurallar": [
            "Renkli Reçete Sistemi üzerinden yazılır; karşılanırken sistemde kayıt aranır.",
            "Reçetede yazılabilecek en fazla miktar ve tedavi süresi sınırlıdır; güncel sınır için Renkli Reçete Sistemi ve ilgili genelgeler kontrol edilir.",
            "İlaç, hasta ya da yakınına kimlik bilgisi alınarak teslim edilir.",
        ],
    },
    {
        "anahtar": "kirmizi", "ad": "Kırmızı reçete", "renk": "#fee2e2",
        "ozet": "Uyuşturucu ve güçlü uyarıcı ilaçlar: morfin, fentanil, oksikodon, metilfenidat gibi.",
        "kurallar": [
            "Renkli Reçete Sistemi üzerinden yazılır; karşılanırken sistemde kayıt aranır.",
            "Yazılabilecek miktar ve süre yeşil reçeteye göre daha sıkı sınırlıdır.",
            "Teslim alan kişinin kimlik bilgisi kaydedilir; ilaçlar kilitli dolapta saklanır ve kayıtları tutulur.",
        ],
    },
    {
        "anahtar": "turuncu", "ad": "Turuncu reçete", "renk": "#ffedd5",
        "ozet": "İnsan plazmasından elde edilen kan ürünleri (pıhtılaşma faktörleri, immünoglobulinler, albümin gibi).",
        "kurallar": [
            "Renkli Reçete Sistemi üzerinden izlenir.",
            "Soğuk zincir ve seri/parti kaydına dikkat edilir.",
        ],
    },
    {
        "anahtar": "mor", "ad": "Mor reçete", "renk": "#ede9fe",
        "ozet": "Renkli Reçete Sistemi'nde ayrıca izlenen bazı ilaç grupları.",
        "kurallar": [
            "Kapsamdaki ilaç listesi zaman içinde değişir; güncel liste Renkli Reçete Sistemi'nden kontrol edilir.",
        ],
    },
    {
        "anahtar": "izlemeli", "ad": "İzlemeye tabi ilaçlar", "renk": "#fef9c3",
        "ozet": "Kötüye kullanım riski nedeniyle yazımı ve satışı özel kurallara bağlanan ilaçlar (ör. pregabalin, gabapentin).",
        "kurallar": [
            "Reçete türü ve yazım kuralları zaman içinde değişmiştir; güncel durum Renkli Reçete Sistemi ve Sağlık Bakanlığı duyurularından kontrol edilir.",
        ],
    },
]


# ---------------------------------------------------------------------------
# 3. Rapor kuralları (SUT genel özetleri)
# ---------------------------------------------------------------------------
RAPOR_KURALLARI = [
    {
        "anahtar": "lipid", "ad": "Kolesterol düşürücüler (statinler, ezetimib, fenofibrat)",
        "ilaclar": ["atorvastatin", "rosuvastatin", "simvastatin", "pravastatin", "ezetimib", "fenofibrat"],
        "rapor": "Uzman hekim raporu gerekir; rapora dayanarak tüm hekimler yazabilir.",
        "kosullar": [
            "Tedaviye başlamak için LDL kolesterol düzeyi aranır; sınır değer hastanın risk durumuna göre değişir (diyabet, koroner arter hastalığı, geçirilmiş kalp krizi/inme gibi durumlarda daha düşük sınır).",
            "Başlangıçtaki tahlil sonucu raporda belirtilir; rapor yenilenirken ilk değer esas alınabilir.",
            "Ezetimib genellikle statin tedavisine rağmen hedefe ulaşılamayan hastalarda, ilgili uzman raporuyla ödenir.",
        ],
        "sut": "SUT 4.2.28",
    },
    {
        "anahtar": "antiagregan", "ad": "Klopidogrel, prasugrel, tikagrelor",
        "ilaclar": ["klopidogrel", "prasugrel", "tikagrelor"],
        "rapor": "İlgili uzman hekim raporu gerekir (kardiyoloji, iç hastalıkları, nöroloji, kalp-damar cerrahisi gibi).",
        "kosullar": [
            "Stent uygulaması, akut koroner sendrom, inme gibi endikasyonlar raporda belirtilir.",
            "Bazı endikasyonlarda ödeme süresi sınırlıdır (örneğin stent sonrası belirli bir süre).",
            "Prasugrel ve tikagrelor için endikasyon ve süre koşulları daha dardır.",
        ],
        "sut": "SUT 4.2.15",
    },
    {
        "anahtar": "antikoagulan", "ad": "Yeni nesil oral antikoagülanlar (dabigatran, rivaroksaban, apiksaban, edoksaban)",
        "ilaclar": ["dabigatran", "rivaroksaban", "apiksaban", "edoksaban"],
        "rapor": "İlgili uzman hekim raporu gerekir.",
        "kosullar": [
            "Kapak hastalığına bağlı olmayan atriyal fibrilasyonda çoğunlukla önce varfarin denenmiş ve INR'nin hedef aralıkta tutulamadığının belgelenmiş olması aranır.",
            "Derin ven trombozu / akciğer embolisi tedavisinde ve ortopedik ameliyat sonrası korumada süre ve koşullar ayrıca tanımlıdır.",
        ],
        "sut": "SUT 4.2.15",
    },
    {
        "anahtar": "diyabet", "ad": "Diyabet ilaçları (insülinler, DPP-4, SGLT-2, GLP-1)",
        "ilaclar": ["insülin", "sitagliptin", "vildagliptin", "linagliptin", "empagliflozin", "dapagliflozin", "liraglutid", "dulaglutid", "eksenatid", "pioglitazon"],
        "rapor": "Metformin ve sülfonilüreler raporsuz yazılabilir. Analog insülinler ve yeni grup ilaçlar için uzman hekim raporu gerekir (endokrinoloji, iç hastalıkları gibi).",
        "kosullar": [
            "DPP-4 ve SGLT-2 inhibitörleri çoğunlukla metformin ve/veya sülfonilüre ile yeterli kontrol sağlanamayan hastalarda ödenir.",
            "GLP-1 analogları için vücut kitle indeksi ve önceki tedavi koşulları aranır.",
            "Kan şekeri ölçüm çubukları için ayrı rapor ve adet sınırı kuralları vardır.",
        ],
        "sut": "SUT 4.2.38",
    },
    {
        "anahtar": "astim_koah", "ad": "Astım ve KOAH inhaler ilaçları",
        "ilaclar": ["formoterol", "salmeterol", "tiotropium", "budesonid", "flutikazon", "beklometazon", "montelukast", "indakaterol", "glikopironyum", "umeklidinyum"],
        "rapor": "Uzun etkili bronş genişleticiler ve kombinasyonları için ilgili uzman hekim raporu gerekir (göğüs hastalıkları, alerji, çocuk göğüs/alerji, iç hastalıkları gibi); rapora dayanarak tüm hekimler yazabilir.",
        "kosullar": [
            "Kısa etkili bronş genişleticiler (salbutamol) raporsuz yazılabilir.",
            "Aynı gruptan iki ilacın birlikte ödenmesi sınırlıdır (örneğin iki ayrı uzun etkili beta-agonist).",
            "KOAH'ta üçlü kombinasyonlar için ek koşullar aranır.",
        ],
        "sut": "SUT 4.2.24",
    },
    {
        "anahtar": "psikiyatri", "ad": "Antidepresanlar ve antipsikotikler",
        "ilaclar": ["essitalopram", "sertralin", "fluoksetin", "paroksetin", "venlafaksin", "duloksetin", "mirtazapin", "ketiapin", "olanzapin", "risperidon", "aripiprazol"],
        "rapor": "SSRI/SNRI grubu antidepresanlar ilgili uzman hekimlerce ya da bu hekimlerin raporuna dayanarak tüm hekimlerce yazılabilir. Yeni nesil (atipik) antipsikotikler için psikiyatri uzman raporu aranır.",
        "kosullar": [
            "Uzun etkili (depo) antipsikotik enjeksiyonlar için ek koşullar vardır.",
            "Bazı etken maddelerde yaş ve endikasyon sınırı bulunur.",
        ],
        "sut": "SUT 4.2.2",
    },
    {
        "anahtar": "osteoporoz", "ad": "Osteoporoz ilaçları (bifosfonatlar, denosumab, teriparatid)",
        "ilaclar": ["alendronat", "risedronat", "ibandronat", "zoledronik asit", "denosumab", "teriparatid", "raloksifen"],
        "rapor": "Uzman hekim raporu gerekir; rapora dayanarak tüm hekimler yazabilir.",
        "kosullar": [
            "Kemik mineral yoğunluğu ölçümü (T skoru) ve/veya osteoporotik kırık varlığı aranır; ölçüm sonucu ve tarihi raporda belirtilir.",
            "Rapor süresi ve ölçümün ne sıklıkla yenileneceği tanımlıdır.",
            "Teriparatid ve denosumab için koşullar daha dardır.",
        ],
        "sut": "SUT 4.2.17",
    },
    {
        "anahtar": "epilepsi", "ad": "Yeni nesil antiepileptikler",
        "ilaclar": ["levetirasetam", "lamotrijin", "topiramat", "okskarbazepin", "zonisamid", "lakozamid"],
        "rapor": "Nöroloji (çocuklarda çocuk nörolojisi) uzman raporu gerekir; rapora dayanarak tüm hekimler yazabilir.",
        "kosullar": [
            "Karbamazepin, valproik asit, fenitoin gibi klasik antiepileptikler raporsuz yazılabilir.",
            "Epilepsi dışı kullanımlar (migren koruması, nöropatik ağrı gibi) için ayrı koşullar vardır.",
        ],
        "sut": "SUT 4.2.25",
    },
    {
        "anahtar": "demans", "ad": "Alzheimer ilaçları (donepezil, rivastigmin, galantamin, memantin)",
        "ilaclar": ["donepezil", "rivastigmin", "galantamin", "memantin"],
        "rapor": "Nöroloji, psikiyatri ya da geriatri uzman raporu gerekir; rapora dayanarak tüm hekimler yazabilir.",
        "kosullar": ["Tanı ve hastalığın evresi raporda belirtilir."],
        "sut": "SUT 4.2 (ilgili madde güncel metinden doğrulanmalı)",
    },
    {
        "anahtar": "dmah", "ad": "Düşük molekül ağırlıklı heparinler (enoksaparin vb.)",
        "ilaclar": ["enoksaparin", "dalteparin", "tinzaparin", "bemiparin"],
        "rapor": "Ayaktan uzun süreli kullanımda uzman hekim raporu aranır.",
        "kosullar": [
            "Ameliyat sonrası koruma, derin ven trombozu, gebelikte trombofili, kanser hastaları gibi endikasyonlar raporda belirtilir.",
            "Kısa süreli kullanımda reçeteye endikasyonun yazılması yeterli olabilir.",
        ],
        "sut": "SUT 4.2.15",
    },
    {
        "anahtar": "beslenme", "ad": "Enteral beslenme ürünleri ve özel mamalar",
        "ilaclar": ["enteral beslenme", "özel formül mama"],
        "rapor": "Uzman hekim raporu gerekir.",
        "kosullar": [
            "Yetersiz beslenmenin ölçütleri (kilo kaybı, vücut kitle indeksi, albümin gibi) raporda belirtilir.",
            "Günlük kalori ihtiyacı ve ürün miktarı rapora yazılır; reçete bu miktarı aşamaz.",
            "Çocuklarda inek sütü alerjisi, metabolik hastalık gibi tanılar için ayrı koşullar vardır.",
        ],
        "sut": "SUT 4.2 (ilgili madde güncel metinden doğrulanmalı)",
    },
    {
        "anahtar": "genel", "ad": "Rapor genel kuralları",
        "ilaclar": [],
        "rapor": "Sağlık raporları uzman hekim raporu ya da sağlık kurulu raporu olarak düzenlenir; hangisinin gerektiği ilaca göre değişir.",
        "kosullar": [
            "Raporda etken madde adı, tanı (ICD-10), gerekiyorsa doz ve tedavi süresi yer alır.",
            "Raporlu (kronik) ilaçlarda hasta katılım payından muaf olabilir; reçeteye en fazla 3 aylık doz yazılabilir.",
            "Raporun süresi dolduysa ya da reçetedeki doz rapordaki dozu aşıyorsa Medula uyarı verir.",
            "Raporlu ilacın tekrar alınabileceği tarih, önceki reçetenin dozuna göre hesaplanır (erken alım sınırı).",
        ],
        "sut": "SUT 4.1 ve 4.2",
    },
]


# ---------------------------------------------------------------------------
# 4. Majistral formüller
# ---------------------------------------------------------------------------
# bilesim: (madde, 100 birim için miktar, birim). Miktarlar örnek/yaygın formüllerdir;
# hekimin reçetesindeki oranlar esastır.
MAJISTRAL_FORMULLER = [
    {
        "ad": "Salisilik asitli vazelin (%2)", "tur": "Merhem",
        "kullanim": "Kepeklenme, nasır ve kalınlaşmış ciltte yumuşatıcı (keratolitik).",
        "bilesim": [("Salisilik asit", 2, "g"), ("Beyaz vazelin", 98, "g")],
        "hazirlama": [
            "Salisilik asit havanda ince toz haline getirilir.",
            "Az miktar sıvı vazelin ya da eritilmiş vazelinle ezilerek pürüzsüz pasta yapılır.",
            "Kalan vazelin azar azar (geometrik seyreltmeyle) eklenip homojen olana kadar karıştırılır.",
        ],
        "talimat": "Günde 1-2 kez ilgili bölgeye ince tabaka halinde sürünüz.",
        "saklama": "Ağzı kapalı kapta, oda sıcaklığında, ışıktan uzak.",
        "raf": "susuz", "uyari": ["Haricen kullanılır", "Göze ve açık yaraya temas ettirmeyiniz"],
    },
    {
        "ad": "Üre kremi (%10)", "tur": "Krem",
        "kullanim": "Kuru, pullu ciltte nemlendirici ve yumuşatıcı.",
        "bilesim": [("Üre", 10, "g"), ("Distile su", 10, "ml"), ("Krem bazı", 80, "g")],
        "hazirlama": [
            "Üre distile suda çözülür.",
            "Çözelti krem bazına azar azar eklenerek homojen karıştırılır.",
        ],
        "talimat": "Günde 2 kez kuru bölgelere sürünüz.",
        "saklama": "Ağzı kapalı kapta, serin yerde.",
        "raf": "sulu_haricen", "uyari": ["Haricen kullanılır"],
    },
    {
        "ad": "Çinko oksit pastası (Lassar pastası)", "tur": "Pasta",
        "kullanim": "Pişik, tahriş olmuş ciltte koruyucu ve kurutucu.",
        "bilesim": [("Çinko oksit", 25, "g"), ("Buğday nişastası", 25, "g"), ("Beyaz vazelin", 50, "g")],
        "hazirlama": [
            "Çinko oksit ve nişasta elenip karıştırılır.",
            "Eritilmiş vazelinin bir kısmıyla ezilir, kalan vazelin azar azar eklenir.",
        ],
        "talimat": "Her alt değişiminde temiz ve kuru cilde kalın tabaka halinde sürünüz.",
        "saklama": "Ağzı kapalı kapta, oda sıcaklığında.",
        "raf": "susuz", "uyari": ["Haricen kullanılır"],
    },
    {
        "ad": "Kalamin losyonu", "tur": "Losyon (süspansiyon)",
        "kullanim": "Kaşıntı, güneş yanığı, su çiçeği döküntülerinde yatıştırıcı.",
        "bilesim": [("Kalamin", 15, "g"), ("Çinko oksit", 5, "g"), ("Gliserin", 5, "ml"), ("Bentonit magma", 25, "ml"), ("Kireç suyu / distile su", 50, "ml")],
        "hazirlama": [
            "Tozlar havanda gliserinle ezilerek pürüzsüz pasta yapılır.",
            "Bentonit magma ve su azar azar eklenip 100 ml'ye tamamlanır.",
        ],
        "talimat": "Kullanmadan önce iyice çalkalayınız. Günde 2-3 kez pamukla sürünüz.",
        "saklama": "Ağzı sıkı kapalı şişede, serin yerde.",
        "raf": "sulu_haricen", "uyari": ["Haricen kullanılır", "Çalkalayınız"],
    },
    {
        "ad": "Rivanol çözeltisi (%0,1)", "tur": "Çözelti",
        "kullanim": "Yara ve cilt antiseptiği, pansuman.",
        "bilesim": [("Etakridin laktat (rivanol)", 0.1, "g"), ("Distile su", 100, "ml")],
        "hazirlama": ["Rivanol ılık distile suda çözülür, soğuyunca hacme tamamlanır.", "Renkli (amber) şişeye konur."],
        "talimat": "Günde 2-3 kez pansuman şeklinde uygulayınız.",
        "saklama": "Renkli şişede, ışıktan korunarak.",
        "raf": "sulu_haricen", "uyari": ["Haricen kullanılır", "Işıktan koruyunuz", "Leke yapar"],
    },
    {
        "ad": "Potasyum permanganat çözeltisi (1/10.000)", "tur": "Çözelti",
        "kullanim": "Akıntılı egzama ve cilt enfeksiyonlarında banyo/pansuman.",
        "bilesim": [("Potasyum permanganat", 0.01, "g"), ("Distile su", 100, "ml")],
        "hazirlama": [
            "Kristaller tamamen çözülene kadar karıştırılır (çözünmemiş kristal cildi yakar).",
            "Çözelti açık pembe renkte olmalıdır; koyu mor ise seyreltilir.",
        ],
        "talimat": "Günde 1-2 kez 10-15 dakika pansuman ya da banyo şeklinde uygulayınız.",
        "saklama": "Taze hazırlanır; renkli şişede.",
        "raf": "taze", "uyari": ["Haricen kullanılır", "İçilmez", "Cildi ve kumaşı boyar"],
    },
    {
        "ad": "Benzil benzoat losyonu (%25)", "tur": "Losyon",
        "kullanim": "Uyuz tedavisi.",
        "bilesim": [("Benzil benzoat", 25, "g"), ("Emülgatör mum / sabunlu baz", 2, "g"), ("Distile su", 73, "ml")],
        "hazirlama": ["Emülgatör eritilir, benzil benzoat eklenir.", "Ilık su azar azar eklenerek emülsiyon oluşturulur."],
        "talimat": "Banyodan sonra boyundan aşağı tüm vücuda sürünüz; hekimin önerdiği süre sonunda yıkanınız. Aynı evde yaşayanlar birlikte tedavi olmalıdır.",
        "saklama": "Ağzı sıkı kapalı şişede, serin yerde.",
        "raf": "sulu_haricen", "uyari": ["Haricen kullanılır", "Çalkalayınız", "Göze ve yüze sürmeyiniz"],
    },
    {
        "ad": "Kükürtlü vazelin (%5-10)", "tur": "Merhem",
        "kullanim": "Uyuz (özellikle bebek ve gebelerde), bazı cilt hastalıkları.",
        "bilesim": [("Çöktürülmüş kükürt", 5, "g"), ("Beyaz vazelin", 95, "g")],
        "hazirlama": ["Kükürt az miktar sıvı vazelinle ezilir.", "Vazelin azar azar eklenerek homojen karıştırılır."],
        "talimat": "Hekimin önerdiği şekilde, genellikle 3 gece üst üste tüm vücuda sürünüz.",
        "saklama": "Ağzı kapalı kapta, oda sıcaklığında.",
        "raf": "susuz", "uyari": ["Haricen kullanılır", "Kötü koku ve leke yapabilir"],
    },
    {
        "ad": "Eozin çözeltisi (%2)", "tur": "Çözelti",
        "kullanim": "Pişik ve nemli cilt lezyonlarında kurutucu, antiseptik.",
        "bilesim": [("Eozin", 2, "g"), ("Distile su", 100, "ml")],
        "hazirlama": ["Eozin distile suda çözülür, süzülür."],
        "talimat": "Günde 1-2 kez pamukla sürünüz, kurumaya bırakınız.",
        "saklama": "Renkli şişede, serin yerde.",
        "raf": "sulu_haricen", "uyari": ["Haricen kullanılır", "Leke yapar"],
    },
    {
        "ad": "Sodyum bikarbonatlı gargara (%2)", "tur": "Gargara",
        "kullanim": "Ağız içi yaralarında, kemoterapi sonrası ağız bakımında.",
        "bilesim": [("Sodyum bikarbonat", 2, "g"), ("Distile su", 100, "ml")],
        "hazirlama": ["Sodyum bikarbonat suda çözülür."],
        "talimat": "Günde 3-4 kez ağzınızı çalkalayıp tükürünüz; yutmayınız.",
        "saklama": "Serin yerde; kısa sürede tüketilir.",
        "raf": "sulu_agiz", "uyari": ["Yutmayınız"],
    },
    {
        "ad": "Talk pudrası (mentollü, %1)", "tur": "Pudra",
        "kullanim": "Kaşıntı ve terlemede ferahlatıcı.",
        "bilesim": [("Mentol", 1, "g"), ("Çinko oksit", 10, "g"), ("Talk", 89, "g")],
        "hazirlama": ["Mentol az miktar alkolde çözülüp talkın bir kısmına emdirilir.", "Tozlar geometrik seyreltmeyle karıştırılıp elenir."],
        "talimat": "Günde 2-3 kez temiz ve kuru cilde serpiniz.",
        "saklama": "Ağzı kapalı kapta, kuru yerde.",
        "raf": "susuz", "uyari": ["Haricen kullanılır", "Solumayınız", "Bebeklerde yüz çevresine uygulamayınız"],
    },
    {
        "ad": "Hidrokortizonlu krem (%1)", "tur": "Krem",
        "kullanim": "Egzama ve alerjik cilt reaksiyonlarında (hekim önerisiyle).",
        "bilesim": [("Hidrokortizon asetat", 1, "g"), ("Krem bazı", 99, "g")],
        "hazirlama": ["Hidrokortizon az miktar bazla ezilir.", "Kalan baz geometrik seyreltmeyle eklenir."],
        "talimat": "Günde 1-2 kez ince tabaka halinde sürünüz; hekimin önerdiği süreyi aşmayınız.",
        "saklama": "Ağzı kapalı kapta, serin yerde.",
        "raf": "sulu_haricen", "uyari": ["Haricen kullanılır", "Yüze ve kıvrım yerlerine uzun süre uygulamayınız"],
    },
]

# Hazırlanan ilaç için önerilen son kullanma süreleri (gün). Stabilite verisi yoksa
# kullanılan genel eczacılık kılavuz değerleridir; formüle özgü veri varsa o esas alınır.
RAF_OMRU = {
    "susuz": (180, "Su içermeyen merhem, pasta, pudra: en fazla 6 ay (ya da en kısa miyatlı bileşenin miyadı)."),
    "sulu_haricen": (30, "Su içeren haricen kullanılan krem, losyon, çözelti: en fazla 30 gün."),
    "sulu_agiz": (14, "Su içeren ağızdan/ağız içi kullanılan preparat: buzdolabında en fazla 14 gün."),
    "taze": (1, "Taze hazırlanır; aynı gün kullanılır."),
}


def majistral_olcekle(formul: dict, toplam: float) -> list:
    """Formülü istenen toplam miktara ölçekler. Dönüş: [(madde, miktar, birim), ...]."""
    if not isinstance(toplam, (int, float)) or isinstance(toplam, bool) or not (0 < toplam <= 100000):
        raise ValueError("Toplam miktar 0 ile 100.000 arasında olmalı")
    return [(madde, round(miktar * toplam / 100.0, 3), birim) for madde, miktar, birim in formul["bilesim"]]


def raf_omru(formul: dict) -> tuple:
    return RAF_OMRU.get(formul.get("raf"), RAF_OMRU["sulu_haricen"])


# ---------------------------------------------------------------------------
# 5. Hesaplayıcılar
# ---------------------------------------------------------------------------
def _sayi(deger, ad: str, alt: float = 0.0, ust: float = 1e9, alt_dahil: bool = False) -> float:
    try:
        sayi = float(str(deger).replace(",", ".").strip())
    except (TypeError, ValueError):
        raise ValueError(f"{ad} sayı olmalı")
    if sayi != sayi or sayi in (float("inf"), float("-inf")):
        raise ValueError(f"{ad} sayı olmalı")
    if sayi > ust or sayi < alt or (not alt_dahil and sayi == alt):
        raise ValueError(f"{ad} {alt:g} ile {ust:g} arasında olmalı" + ("" if alt_dahil else f" ({alt:g} olamaz)"))
    return sayi


def yuzde_hesapla(yuzde, toplam) -> dict:
    """% (a/a ya da a/h) preparat: istenen yüzde ve toplam miktar için etken madde ve sıvağ miktarı.

    >>> yuzde_hesapla(2, 50)
    {'etken': 1.0, 'sivag': 49.0}
    """
    y = _sayi(yuzde, "Yüzde", 0, 100)
    t = _sayi(toplam, "Toplam miktar", 0, 100000)
    etken = round(t * y / 100.0, 4)
    return {"etken": etken, "sivag": round(t - etken, 4)}


def seyreltme_hesapla(c1, c2, v2) -> dict:
    """C1 x V1 = C2 x V2: derişik çözeltiden (C1) istenen derişimde (C2) V2 kadar hazırlamak.

    >>> seyreltme_hesapla(70, 35, 100)
    {'stok': 50.0, 'cozucu': 50.0}
    """
    a = _sayi(c1, "Stok derişimi", 0, 100000)
    b = _sayi(c2, "İstenen derişim", 0, 100000)
    v = _sayi(v2, "İstenen miktar", 0, 100000)
    if b > a:
        raise ValueError("İstenen derişim stok derişiminden büyük olamaz")
    stok = round(b * v / a, 4)
    return {"stok": stok, "cozucu": round(v - stok, 4)}


def alligasyon_hesapla(yuksek, dusuk, hedef, toplam) -> dict:
    """İki farklı derişimi karıştırarak hedef derişimi elde etme (alligasyon).

    >>> alligasyon_hesapla(10, 2, 5, 80)
    {'yuksek': 30.0, 'dusuk': 50.0}
    """
    h = _sayi(yuksek, "Yüksek derişim", 0, 100000)
    d = _sayi(dusuk, "Düşük derişim", 0, 100000, alt_dahil=True)
    k = _sayi(hedef, "Hedef derişim", 0, 100000)
    t = _sayi(toplam, "Toplam miktar", 0, 100000)
    if not d < k < h:
        raise ValueError("Hedef derişim, düşük ve yüksek derişimlerin arasında olmalı")
    pay_yuksek = k - d
    pay_dusuk = h - k
    yuksek_miktar = round(t * pay_yuksek / (pay_yuksek + pay_dusuk), 4)
    return {"yuksek": yuksek_miktar, "dusuk": round(t - yuksek_miktar, 4)}


def cocuk_dozu_hesapla(kilo, mg_kg_doz, derisim_mg, derisim_ml, gunluk_doz_sayisi=1, tek_doz_ust_sinir_mg=None) -> dict:
    """Kiloya göre tek doz (mg ve ml) ve günlük toplam.

    kilo: kg; mg_kg_doz: bir doz için mg/kg; derişim: şurubun "derisim_mg / derisim_ml" değeri (ör. 250 mg / 5 ml).
    """
    kg = _sayi(kilo, "Kilo", 0, 250)
    mgkg = _sayi(mg_kg_doz, "Doz (mg/kg)", 0, 1000)
    mg = _sayi(derisim_mg, "Derişim (mg)", 0, 100000)
    ml = _sayi(derisim_ml, "Derişim (ml)", 0, 1000)
    adet = int(_sayi(gunluk_doz_sayisi, "Günlük doz sayısı", 0, 12))
    if adet < 1:
        raise ValueError("Günlük doz sayısı en az 1 olmalı")
    tek_mg = kg * mgkg
    sinirlandi = False
    if tek_doz_ust_sinir_mg not in (None, ""):
        ust = _sayi(tek_doz_ust_sinir_mg, "Tek doz üst sınırı", 0, 100000)
        if tek_mg > ust:
            tek_mg, sinirlandi = ust, True
    tek_ml = tek_mg * ml / mg
    return {
        "tek_doz_mg": round(tek_mg, 2),
        "tek_doz_ml": round(tek_ml, 2),
        "gunluk_mg": round(tek_mg * adet, 2),
        "gunluk_ml": round(tek_ml * adet, 2),
        "sinirlandi": sinirlandi,
    }


# ---------------------------------------------------------------------------
# 6. Arama ve eczacı notları
# ---------------------------------------------------------------------------
def _metin(kayit: dict) -> str:
    parcalar = []
    for deger in kayit.values():
        if isinstance(deger, str):
            parcalar.append(deger)
        elif isinstance(deger, (list, tuple)):
            parcalar.extend(str(x[0] if isinstance(x, tuple) else x) for x in deger)
    return sade(" ".join(parcalar))


def ara(kayitlar: Iterable[dict], sorgu: str) -> list:
    """Kayıtlarda arar; bütün sözcükler geçmeli. Adında geçenler önce gelir."""
    kayitlar = list(kayitlar)
    sozcukler = sade(sorgu).split()
    if not sozcukler:
        return kayitlar
    bulunan = []
    for sira, kayit in enumerate(kayitlar):
        metin = _metin(kayit)
        if all(s in metin for s in sozcukler):
            adda = 0 if all(s in sade(kayit.get("ad")) for s in sozcukler) else 1
            bulunan.append((adda, sira, kayit))
    return [k for _, _, k in sorted(bulunan, key=lambda x: x[:2])]


def etken_madde_bul(ilac_adi: str) -> Optional[dict]:
    """Piyasa adından ("PAROL 500MG 20 TABLET") ya da etken madde adından kartı bulur."""
    hedef = sade(ilac_adi)
    if not hedef:
        return None
    ilk = hedef.split()[0]
    for kart in ETKEN_MADDELER:
        adlar = [sade(kart["ad"])] + [sade(o.split("(")[0]) for o in kart["ornekler"]]
        for ad in adlar:
            for parca in (p.strip() for p in ad.split("/")):
                if not parca:
                    continue
                if hedef.startswith(parca) or parca.split()[0] == ilk:
                    return kart
    return None


def rapor_kurali(anahtar: Optional[str]) -> Optional[dict]:
    for kural in RAPOR_KURALLARI:
        if kural["anahtar"] == anahtar:
            return kural
    return None


def rapor_kurali_bul(etken_ya_da_ilac: str) -> Optional[dict]:
    """Etken madde ya da piyasa adından ilgili rapor kuralını bulur."""
    hedef = sade(etken_ya_da_ilac)
    if not hedef:
        return None
    for kural in RAPOR_KURALLARI:
        if any(sade(i) and sade(i) in hedef for i in kural["ilaclar"]):
            return kural
    kart = etken_madde_bul(etken_ya_da_ilac)
    return rapor_kurali(kart["rapor"]) if kart and kart.get("rapor") else None


def recete_turu(anahtar: Optional[str]) -> dict:
    for tur in RECETE_TURLERI:
        if tur["anahtar"] == anahtar:
            return tur
    return RECETE_TURLERI[0]


def _notes_path():
    return paths.DATA_DIR / NOTES_NAME


def notlari_oku() -> dict:
    ham = read_json(_notes_path(), {})
    if not isinstance(ham, dict):
        return {}
    return {str(k): str(v)[:2000] for k, v in ham.items() if isinstance(v, str) and v.strip()}


def not_kaydet(anahtar: str, metin: str) -> dict:
    """Eczacının bir kayda eklediği not; boş metin notu siler."""
    notlar = notlari_oku()
    anahtar = str(anahtar)[:200]
    metin = str(metin or "").strip()[:2000]
    if metin:
        notlar[anahtar] = metin
    else:
        notlar.pop(anahtar, None)
    write_json(_notes_path(), notlar)
    return notlar


def etken_madde_metni(kart: dict) -> list:
    """Kartı (başlık, metin) satırları olarak verir; arayüz ve dışa aktarma kullanır."""
    tur = recete_turu(kart.get("recete"))
    satirlar = [
        ("Grup", kart["grup"]),
        ("Piyasa adları", ", ".join(kart["ornekler"])),
        ("Ne için kullanılır", kart["kullanim"]),
        ("Doz (genel)", kart["doz"]),
        ("Nasıl alınır", kart["alim"]),
        ("Sık yan etkiler", kart["yan_etki"]),
        ("Dikkat", kart["dikkat"]),
        ("Gebelik / emzirme", kart["gebelik"]),
        ("Önemli etkileşimler", kart["etkilesim"]),
        ("Reçete türü", tur["ad"]),
    ]
    kural = rapor_kurali(kart.get("rapor"))
    satirlar.append(("Rapor", f"{kural['rapor']} ({kural['sut']})" if kural else "Genellikle rapor gerekmez."))
    return satirlar
