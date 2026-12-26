// Reçete Kontrol yardım tablolarının hazır kayıtları (veritabanına bağlanmaz).
// Genel bilgiden yazıldı, DOĞRULANMAMIŞTIR; eczacı düzeltir ve "doğruladım" işaretler.
// "kod" sabittir: güncellemede yalnızca eksik olanlar eklenir, eczacının düzeltmeleri korunur.

const { KURALLAR, ALERJI_SINIFLARI } = require('./hastaGuvenligi');

// Tanı sözlüğü: hekimin yazdığı kısaltma ya da ad → aday ICD-10 kodları. Seçimi her zaman eczacı yapar.
const TANI_SOZLUGU = [
  { kod: 't-usye', kisaltma: 'ÜSYE', aciklama: 'Üst solunum yolu enfeksiyonu', icd: 'J06.9', dayanak: 'Hazır gelen örnek; ICD-10 listesiyle karşılaştırın' },
  { kod: 't-epistaksis', kisaltma: 'epistaksis', aciklama: 'Burun kanaması', icd: 'R04.0', dayanak: 'Hazır gelen örnek; ICD-10 listesiyle karşılaştırın' }
];

// Dikkat kuralları: tanı ve ilaç birlikte görülünce hekime ya da hastaya SORULACAK soru. Karar vermez, sonucu "hatalı" yapmaz.
// İlaç grupları programın hasta güvenliği listesinden gelir. Gün sınırı kasten boştur; eczacı yazar.
const grup = (atc) => KURALLAR.find((k) => k.atc.includes(atc));
const nsaii = grup('M01A');
const asa = grup('N02BA01');
const DIKKAT_KURALLARI = [
  {
    kod: 'd-kanama-nsaii', ad: 'Burun kanaması ve ağrı kesici (NSAİİ) ya da aspirin', icd: 'R04.0',
    anahtar: [...new Set([...nsaii.madde, ...ALERJI_SINIFLARI.nsaii])].join(', '), atc: [...nsaii.atc, ...asa.atc].join(', '), seviye: 'incele',
    soru: 'Tanılar arasında burun kanaması var ve bu ilaç ağrı kesici (NSAİİ) grubunda ya da aspirin (asetilsalisilik asit). Kanama açısından uygun olup olmadığı hekime soruldu mu?'
  },
  {
    kod: 'd-kanama-dekonjestan', ad: 'Burun kanaması ve ağızdan alınan burun açıcı', icd: 'R04.0',
    anahtar: 'psödoefedrin, pseudoephedrine', atc: 'R01BA', seviye: 'incele',
    soru: 'Tanılar arasında burun kanaması var ve bu ilaçta ağızdan alınan burun açıcı (dekonjestan) var. Uygun olup olmadığı hekime soruldu mu?'
  },
  {
    kod: 'd-penisilin-alerji', ad: 'Penisilin grubu ve alerji', icd: null,
    anahtar: ALERJI_SINIFLARI.penisilin.join(', '), atc: 'J01C', seviye: 'bilgi',
    soru: 'Bu ilaç penisilin grubunda. Hastaya ilaç alerjisi olup olmadığı soruldu mu?'
  },
  {
    kod: 'd-profilaksi-sure', ad: 'Profilaksi notu ve bir günden uzun kullanım', icd: null, anahtar: null, atc: null, profilaksi: 1, seviye: 'incele',
    soru: 'Notta profilaksi (koruyucu kullanım) yazıyor, ama kullanım süresi kuraldaki gün sınırını aşıyor. Kullanım amacı hekime soruldu mu?'
  }
];

module.exports = { TANI_SOZLUGU, DIKKAT_KURALLARI };
