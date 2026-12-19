// Capraz satis listeleri ve hazir kurallar (genel bilgiden yazildi, DOGRULANMAMISTIR).
// Ayri dosyada: db.js hazir kurallari eklerken bunu ister; caprazSatis.js db.js'i istedigi icin dongu olusmasin.
const SIKAYETLER = {
  bogaz: 'Boğaz ağrısı',
  burun: 'Burun tıkanıklığı',
  oksuruk: 'Öksürük',
  ishal: 'İshal',
  kabizlik: 'Kabızlık',
  mide: 'Mide yanması',
  bas_agrisi: 'Baş ağrısı',
  cilt_kuruluk: 'Cilt kuruluğu',
  gunes: 'Güneş yanığı',
  pisik: 'Pişik'
};
const KRONIKLER = {
  hipertansiyon: 'Yüksek tansiyon',
  diyabet: 'Şeker hastalığı',
  mide_ulser: 'Mide ülseri / gastrit',
  kan_sulandirici: 'Kan sulandırıcı kullanıyor',
  gebelik: 'Gebelik / emzirme',
  bobrek: 'Böbrek hastalığı',
  astim: 'Astım'
};
const YAS_GRUPLARI = { bebek: 'Bebek (0-2)', cocuk: 'Çocuk (2-12)', yetiskin: 'Yetişkin', yasli: 'Yaşlı (65+)' };
const TETIK_TURLERI = { tani: 'Tanı (ICD-10)', etken: 'Etken madde', sikayet: 'Şikâyet', kronik: 'Kronik hastalık' };

const ANTIBIYOTIK = 'amoksisilin, sefuroksim, sefdinir, sefiksim, klaritromisin, azitromisin, siprofloksasin, levofloksasin, doksisiklin';
const NSAII = 'ibuprofen, naproksen, diklofenak, asetilsalisilik asit, deksketoprofen';
// kod sabittir: guncellemede yalnizca eksik olanlar eklenir, eczacinin duzeltmeleri korunur
const BASLANGIC = [
  { kod: 'antibiyotik-probiyotik', tur: 'oneri', tetik_tur: 'etken', tetik: ANTIBIYOTIK, urun_anahtar: 'probiyotik', gerekce: 'Antibiyotik kullanırken bağırsak florasını desteklemek için; antibiyotikle arasına birkaç saat bırakılır.' },
  { kod: 'ishal-ors', tur: 'oneri', tetik_tur: 'sikayet', tetik: 'ishal', urun_anahtar: 'oral rehidrasyon, ors, probiyotik', gerekce: 'İshalde kaybedilen sıvı ve tuzu yerine koymak için.' },
  { kod: 'burun-deniz-suyu', tur: 'oneri', tetik_tur: 'sikayet', tetik: 'burun', urun_anahtar: 'deniz suyu, serum fizyolojik, burun spreyi', gerekce: 'Burnu nemlendirip temizlemek için; ilaçsız seçenek.' },
  { kod: 'bogaz-pastil', tur: 'oneri', tetik_tur: 'sikayet', tetik: 'bogaz', urun_anahtar: 'pastil', gerekce: 'Boğazı rahatlatmak için.' },
  { kod: 'cilt-nemlendirici', tur: 'oneri', tetik_tur: 'sikayet', tetik: 'cilt_kuruluk', urun_anahtar: 'nemlendirici, onarıcı krem', gerekce: 'Kuru cildin nemini korumak için.' },
  { kod: 'gunes-sonrasi', tur: 'oneri', tetik_tur: 'sikayet', tetik: 'gunes', urun_anahtar: 'güneş sonrası, after sun, aloe', gerekce: 'Güneş yanığından sonra cildi yatıştırmak için.' },
  { kod: 'pisik-krem', tur: 'oneri', tetik_tur: 'sikayet', tetik: 'pisik', urun_anahtar: 'pişik', yas_gruplari: 'bebek, cocuk', gerekce: 'Bebek bezi bölgesindeki pişik için koruyucu krem.' },
  { kod: 'izotretinoin-kuruluk', tur: 'oneri', tetik_tur: 'etken', tetik: 'izotretinoin', urun_anahtar: 'nemlendirici, dudak, güneş kremi', gerekce: 'İzotretinoin cilt ve dudak kuruluğu ile güneşe duyarlılık yapabilir.' },
  { kod: 'diyabet-olcum', tur: 'oneri', tetik_tur: 'tani', tetik: 'E10, E11', urun_anahtar: 'şeker ölçüm, glukometre, strip, lanset', gerekce: 'Diyabette evde kan şekeri takibi için.' },
  { kod: 'tansiyon-olcum', tur: 'oneri', tetik_tur: 'tani', tetik: 'I10', urun_anahtar: 'tansiyon aleti', gerekce: 'Yüksek tansiyonda evde ölçüm takibi için.' },
  { kod: 'hipertansiyon-dekonjestan', tur: 'kacinma', tetik_tur: 'kronik', tetik: 'hipertansiyon', urun_anahtar: 'psödoefedrin, pseudoefedrin, pseudoephedrine, fenilefrin', gerekce: 'Burun açıcı (dekonjestan) ilaçlar tansiyonu yükseltebilir.' },
  { kod: 'ulser-nsaii', tur: 'kacinma', tetik_tur: 'kronik', tetik: 'mide_ulser', urun_anahtar: NSAII, gerekce: 'Ağrı kesici (NSAİİ) mide kanaması riskini artırır.' },
  { kod: 'kan-sulandirici-nsaii', tur: 'kacinma', tetik_tur: 'kronik', tetik: 'kan_sulandirici', urun_anahtar: NSAII, gerekce: 'Kan sulandırıcıyla birlikte kanama riskini artırır.' },
  { kod: 'bobrek-nsaii', tur: 'kacinma', tetik_tur: 'kronik', tetik: 'bobrek', urun_anahtar: 'ibuprofen, naproksen, diklofenak, deksketoprofen', gerekce: 'Böbrek hastalığında böbrek yükünü artırabilir.' },
  { kod: 'gebelik-nsaii', tur: 'kacinma', tetik_tur: 'kronik', tetik: 'gebelik', urun_anahtar: 'ibuprofen, naproksen, diklofenak, deksketoprofen', gerekce: 'Gebelik ve emzirmede hekime danışmadan kullanılmamalı.' },
  { kod: 'astim-nsaii', tur: 'kacinma', tetik_tur: 'kronik', tetik: 'astim', urun_anahtar: 'ibuprofen, naproksen, diklofenak, asetilsalisilik asit', gerekce: 'Bazı astım hastalarında ağrı kesiciler atak tetikleyebilir.' }
];

module.exports = { SIKAYETLER, KRONIKLER, YAS_GRUPLARI, TETIK_TURLERI, BASLANGIC };
