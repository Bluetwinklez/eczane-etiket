// Fatura belgesi dış yapay zekâ hizmetine gitmeden önce kişisel bilgiyi maskeler (eczacı kararı: kalıcı izin
// verilse de kişisel bilgi üçüncü tarafa gitmez). Yalnız gönderilen kopya değişir; özgün belge ve sayfa dosyası aynı kalır.
// - Metin: satır satır taranır, bulunan bölüm "[TC]" gibi tür adıyla değişir.
// - Görüntü: sunucudaki yerel OCR (PP-OCRv5, faturaSayfaOcr; modeller depoda, internet gerekmez) döndürülmüş kelime
//   kutularını verir; eğik fotoğraf ve termal fiş de okunur. Modeller yüklenemezse ya da görüntü çözülemezse tesseract.js
//   yedeği kullanılır. Kişisel bilgi kutuları siyahla kapatılır; kişi adı (eczacı adı) beyazla silinip yerine ayarlardaki
//   eczane adı yazılır. Kopya gri tonlu PNG olarak gönderilir. OCR çalışmazsa ya da konum bulunamazsa belge gönderilmez.
// Eczacı kararı: yalnız ALICININ açık adresi, telefonu, e-postası, TC ve VKN/TCKN'si kapanır; satıcı VKN'si, fatura no,
// tarihler, ETTN, kalem tablosu ve toplamlar okunur kalır. TC her yerde kapanır. Alıcı bloğu SAYIN/ALICI başlığından,
// eczane unvanından ya da TC/kişi adı görünen satırdan başlar (satirlariTara).
// Görüntüde OCR satırları önce sütunlara bölünür (sutunlaraBol): yan sütundaki Fatura No / tarih bloğa karışmaz.
const zlib = require('node:zlib');
const path = require('node:path');
const { jpegGri } = require('./jpegGri');
const { yaziHazirla, yerlesim, murekkep } = require('./bitmapYazi');
const sayfaOcr = require('./faturaSayfaOcr');

const TUR_ETIKETI = { tc: '[TC]', vkn: '[VKN]', telefon: '[TELEFON]', eposta: '[E-POSTA]', iban: '[IBAN]', kisi_adi: '[KISI]', kisi_adresi: '[ADRES]' };
const TURLER = Object.keys(TUR_ETIKETI);

// ---- TC kimlik numarası sağlama kontrolü (yalnız tespit için; başka doğrulamaya bağlı değildir) ----
function tcGecerli(deger) {
  const s = String(deger ?? '');
  if (!/^[1-9]\d{10}$/.test(s)) return false;
  const d = [...s].map(Number);
  const tek = d[0] + d[2] + d[4] + d[6] + d[8];
  const cift = d[1] + d[3] + d[5] + d[7];
  if ((((tek * 7 - cift) % 10) + 10) % 10 !== d[9]) return false;
  return d.slice(0, 10).reduce((t, n) => t + n, 0) % 10 === d[10];
}

// Türkçe büyük harf ve aksansız biçim: OCR "A.Ş." yerine "A.S." okuyabilir.
const katla = (s) => String(s).toLocaleUpperCase('tr-TR')
  .replace(/[ÇĞİÖŞÜÂÎÛ]/g, (h) => ({ Ç: 'C', Ğ: 'G', İ: 'I', Ö: 'O', Ş: 'S', Ü: 'U', Â: 'A', Î: 'I', Û: 'U' })[h]);
const SINIR_ONCE = '(?<![A-Z0-9])';
const SINIR_SONRA = '(?![A-Z0-9])';
const kelimeDeseni = (govde) => new RegExp(`${SINIR_ONCE}(?:${govde})${SINIR_SONRA}`);

const FIRMA = kelimeDeseni([
  'A\\.?\\s?S\\.?', 'LTD\\.?', 'LIMITED', 'STI\\.?', 'SIRKET\\w*', 'TIC\\.?', 'TICARET\\w*', 'SAN\\.?', 'SANAYI\\w*', 'DEPO\\w*',
  'ECZANE\\w*', 'KOOP\\w*', 'KOOPERATIF\\w*', 'HOLDING', 'PAZARLAMA', 'LOJISTIK', 'ILAC\\w*', 'ECZACILIK', 'MEDIKAL', 'KOZMETIK',
  'HASTANE\\w*', 'BELEDIYE\\w*', 'MUDURLUGU', 'BASKANLIGI', 'UNIVERSITE\\w*', 'VAKFI', 'DERNEGI', 'INC\\.?', 'GMBH', 'LLC',
  'TEKNOLOJI\\w*', 'DAGITIM', 'GIDA', 'ITHALAT', 'IHRACAT', 'MUMESSILLIK'
].join('|'));
// Ad satırı sayılmayacak başlık ve ürün sözcükleri
const AD_DEGIL = kelimeDeseni([
  'FATURA\\w*', 'TOPLAM\\w*', 'TARIH\\w*', 'VERGI', 'DAIRE\\w*', 'VKN', 'TCKN', 'ADRES\\w*', 'TEL', 'TELEFON', 'NO', 'NUMARA\\w*',
  'IRSALIYE\\w*', 'ETTN', 'SENARYO\\w*', 'TIP\\w*', 'BELGE\\w*', 'SAYFA', 'MAL', 'HIZMET', 'MIKTAR\\w*', 'FIYAT\\w*', 'TUTAR\\w*',
  'KDV', 'ISKONTO', 'ODEME\\w*', 'ODENECEK', 'VADE\\w*', 'BANKA\\w*', 'SUBE\\w*', 'HESAP', 'NOT\\w*', 'ACIKLAMA\\w*', 'SIPARIS\\w*',
  'MUSTERI', 'ALICI', 'SATICI', 'TEMEL', 'TICARI', 'ORIJINAL', 'KOPYA', 'MAH\\w*', 'CAD\\w*', 'SOK\\w*', 'IL', 'ILCE', 'TURKIYE',
  'URUN\\w*', 'BARKOD\\w*', 'ADET', 'KUTU', 'TABLET', 'KAPSUL', 'MG', 'ML', 'SURUP', 'KREM', 'DAMLA', 'AMPUL', 'FLAKON', 'JEL',
  'POMAD', 'SPREY', 'TOZ', 'SASE', 'FILM', 'KAPLI', 'EFERVESAN', 'GENEL', 'ARA', 'NET', 'BRUT', 'MATRAH', 'YALNIZ', 'LIRA', 'TL',
  'KURUS', 'TESLIM', 'SEVK', 'KARGO', 'WEB', 'WWW', 'E-FATURA', 'E-ARSIV', 'EARSIV', 'EFATURA', 'MERSIS', 'SICIL', 'IMZA', 'KASE'
].join('|'));
const ADRES = kelimeDeseni([
  'ADRES\\w*', 'MAH\\.?', 'MAHALLE\\w*', 'MH\\.?', 'CAD\\.?', 'CADDE\\w*', 'CD\\.?', 'SOK\\.?', 'SOKAK\\w*', 'SK\\.?', 'BULVAR\\w*',
  'BLV\\.?', 'APT\\.?', 'APARTMAN\\w*', 'DAIRE', 'SITE\\w*', 'KOY\\w*', 'KOYU', 'MEVKI\\w*', 'POSTA KODU', 'NO\\s*:', 'KAT\\s*:'
].join('|'));
// Değeri kişi adı olan etiketler (değer firma unvanıysa kalır)
const AD_ETIKETI = new RegExp(`^\\s*(?:SAYIN|AD[I]?\\s*SOYAD[I]?|ADI\\s+SOYADI|AD\\s*/\\s*SOYAD|HASTA(?:\\s+ADI)?|MUSTERI(?:\\s+ADI)?|ALICI\\s+ADI|TESLIM\\s+(?:ALAN|EDEN)|YETKILI|DUZENLEYEN|SORUMLU\\s+ECZACI|ECZACI|ECZ\\.)${SINIR_SONRA}\\s*[:.]?\\s*`);
const TC_ETIKETI = kelimeDeseni('T\\.?\\s?C\\.?(?:\\s*KIMLIK)?(?:\\s*NO)?|TCKN|TCKNO|KIMLIK\\s*NO\\w*|VKN\\s*/\\s*TCKN|TCKN\\s*/\\s*VKN');
const TEL_ETIKETI = kelimeDeseni('TEL\\.?|TELEFON|GSM|CEP|FAKS|FAX');
const EPOSTA_ETIKETI = kelimeDeseni('E-?\\s?POSTA|E-?\\s?MAIL|MAIL');
const IBAN_ETIKETI = kelimeDeseni('IBAN');
const TABLO_BASLIGI = kelimeDeseni('MIKTAR\\w*|FIYAT\\w*|TUTAR\\w*|BARKOD\\w*|ISKONTO\\w*|KDV');
// Alıcı bloğu başlığı, satıcı başlığı, belge bilgisi (alıcı bloğunu keser) ve satır içi eczacı etiketi
const ALICI_CAPA = /^\s*(?:SAYIN|ALICI|MUSTERI)(?![A-Z0-9])/;
const SATICI = /^\s*(?:SATICI|DUZENLEYEN|GONDEREN)(?![A-Z0-9])/;
const BELGE_BILGISI = kelimeDeseni('ETTN|FATURA\\w*|IRSALIYE\\w*|SENARYO\\w*|TARIH\\w*|SIPARIS\\w*|DUZENLEME|SAAT\\w*|BELGE\\w*|E\\s?-?\\s?ARSIV\\w*|KAYIT\\s*NO\\w*');
// E-fatura / e-arşiv belge numarası ("T5K2026000488983": 3 harf/rakam + yıl + 9 hane; OCR O/0, S/5, I/1 karışıklığı hoş görülür). Kişisel veri değildir, maskelenmez.
const BELGE_NO_KODU = /(?<![A-Z0-9])[A-Z0-9]{3}[2Z][0O][0-9OSIBZ]{2}[0-9OSIBZ]{9}(?![A-Z0-9])/g;
const ECZ_ETIKETI = /(?<![A-Z0-9])(?:ECZ\.|ECZACI)(?![A-Z0-9])\s*:?\s*/g;

// Ürün/tutar satırı sözcükleri (alıcı bloğu burada biter)
const URUN_SATIRI = kelimeDeseni('TOPLAM\\w*|KDV|TABLET|KAPSUL|ADET|MG|ML|SURUP|KREM|AMPUL|FLAKON');
function duzenlemeMesafesi(a, b) {
  let onceki = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const yeni = [i];
    for (let j = 1; j <= b.length; j++) yeni[j] = Math.min(onceki[j] + 1, yeni[j - 1] + 1, onceki[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    onceki = yeni;
  }
  return onceki[b.length];
}
// Yaklaşık alt dizi araması (Sellers): hedef, metnin bir yerinde en çok k düzenlemeyle geçiyor mu
function yaklasikIcerir(metin, hedef, k = 1) {
  let onceki = Array.from({ length: hedef.length + 1 }, (_, j) => j);
  for (const ch of metin) {
    const yeni = [0];
    for (let j = 1; j <= hedef.length; j++) yeni[j] = Math.min(onceki[j] + 1, yeni[j - 1] + 1, onceki[j - 1] + (hedef[j - 1] === ch ? 0 : 1));
    if (yeni[hedef.length] <= k) return true;
    onceki = yeni;
  }
  return false;
}

// Önünde harf olan sayı telefon değildir ("Fatura No: ODP2026000004512", "IRS2026000123")
const TELEFON = /(?<![\p{L}\d+])(?:\+?90[\s.-]?)?\(?0?[2-5]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)/gu;
// Vergi kimlik numarası satırı: "VKN: 3456789012" (10 hane firma numarası; telefon sanılmamalı, blok sınırıdır)
const VKN_ETIKETI = kelimeDeseni('VKN|V\\.K\\.N\\.?|VERGI\\s*(?:KIMLIK\\s*)?NO\\w*|VERGI\\s*NUMARA\\w*');
const ON_HANE = /(?<!\d)\d{10}(?!\d)/;
// Adres satırının devamı: "ILCE / ISTANBUL", "34000 ILCE / ISTANBUL"
const IL_ILCE = /^(?:\d{5}\s+)?[\p{L}.\s]+\/\s*[\p{L}.\s]+$/u;
const vknSatiri = (metin) => ON_HANE.test(metin) && VKN_ETIKETI.test(katla(metin));
const EPOSTA = /[\p{L}\p{N}._%+-]+(?:@|\(D|\(d|©)[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const IBAN = /TR\s?\d{2}(?:\s?[\dO]){22}(?![\dO])/gi;
const ON_BIR_HANE = /(?<!\d)[1-9]\d{10}(?!\d)/g;

// Etiketten sonraki değer: etiket konumu ve ":" atlanır
function etiketSonrasi(metin, desen) {
  const m = desen.exec(katla(metin));
  if (!m) return null;
  let bas = m.index + m[0].length;
  while (bas < metin.length && /[\s:.=/-]/.test(metin[bas])) bas++;
  return bas < metin.length ? bas : null;
}

// Bir satırdaki doğrudan bulgular: [{ tur, bas, son }] (karakter aralığı)
function satirBulgulari(metin) {
  const bulgular = [];
  const ekle = (tur, bas, son) => { if (son > bas) bulgular.push({ tur, bas, son }); };
  const katli = katla(metin);
  const tcEtiketli = TC_ETIKETI.test(katli);
  const belgeNolari = [...katli.matchAll(BELGE_NO_KODU)].map((m) => [m.index, m.index + m[0].length]);
  const belgeNoIci = (bas, son) => belgeNolari.some(([b, e]) => bas < e && son > b);
  for (const m of metin.matchAll(ON_BIR_HANE)) if (!belgeNoIci(m.index, m.index + m[0].length) && (tcEtiketli || tcGecerli(m[0]))) ekle('tc', m.index, m.index + m[0].length);
  // Ayraçlı yazılmış etiketli kimlik numarası ("TCKN: 100 000 001 46")
  if (tcEtiketli) {
    const bas = etiketSonrasi(metin, TC_ETIKETI);
    const kalan = bas === null ? '' : metin.slice(bas);
    const m = kalan.match(/^[\d\s.-]{11,16}/);
    if (m && m[0].replace(/\D/g, '').length === 11) ekle('tc', bas, bas + m[0].trimEnd().length);
  }
  for (const m of metin.matchAll(IBAN)) ekle('iban', m.index, m.index + m[0].length);
  for (const m of metin.matchAll(EPOSTA)) ekle('eposta', m.index, m.index + m[0].length);
  // Etiketli VKN satırında ayraçsız 10 hane firma numarasıdır (telefon etiketi de yoksa)
  const vknDegeri = vknSatiri(metin) && !TEL_ETIKETI.test(katli);
  for (const m of metin.matchAll(TELEFON)) {
    const ic = bulgular.some((b) => b.tur === 'iban' && m.index >= b.bas && m.index < b.son);
    if (ic || belgeNoIci(m.index, m.index + m[0].length) || (vknDegeri && /^\d{10}$/.test(m[0]))) continue;
    ekle('telefon', m.index, m.index + m[0].length);
  }
  // Etiketli değerler satırın geri kalanıyla birlikte maskelenir (OCR okuma hatasına karşı)
  for (const [tur, desen] of [['telefon', TEL_ETIKETI], ['eposta', EPOSTA_ETIKETI], ['iban', IBAN_ETIKETI]]) {
    const bas = etiketSonrasi(metin, desen);
    if (bas === null) continue;
    const kalan = metin.slice(bas);
    // Etiketten sonra başka bir etiket gelirse yalnız aradaki değer alınır
    // Sonraki etiket en az 3 harfli olmalı: OCR kırıntısı ("Te el:") değeri erken kesip e-postayı açıkta bırakmasın
    const dur = kalan.search(/\s{2,}|\s(?=[A-Za-zÇĞİÖŞÜçğıöşü-]{3,}\s?:)/);
    const son = bas + (dur > 0 ? dur : kalan.length);
    if (/[\d@]/.test(metin.slice(bas, son)) || tur === 'eposta') ekle(tur, bas, son);
  }
  return bulgular;
}

const harfli = (s) => /\p{L}/u.test(s);
// Satır (etiket atıldıktan sonra) kişi adına benziyor mu: 2-4 harf sözcüğü, rakam yok, başlık/ürün sözcüğü yok
function adaBenzer(metin) {
  // Fotoğraf OCR'ında satır başı/sonuna düşen kırıntılar ("|", "—", tek harf) ad kararını bozmasın
  const kelimeler = metin.trim().split(/\s+/).filter(Boolean);
  const kirinti = (k) => k.replace(/[^\p{L}]/gu, '').length < 2 && !/\d/.test(k);
  while (kelimeler.length && kirinti(kelimeler[0])) kelimeler.shift();
  while (kelimeler.length && kirinti(kelimeler.at(-1))) kelimeler.pop();
  const s = kelimeler.join(' ');
  if (!s || /\d/.test(s)) return false;
  const katli = katla(s);
  if (FIRMA.test(katli) || AD_DEGIL.test(katli) || ADRES.test(katli)) return false;
  if (kelimeler.length < 2 || kelimeler.length > 4) return false;
  return kelimeler.every((k) => /^[\p{L}][\p{L}'’.-]*$/u.test(k) && k.replace(/[^\p{L}]/gu, '').length >= 2);
}
const firmaMi = (metin) => FIRMA.test(katla(metin));
const adresMi = (metin) => ADRES.test(katla(metin)) && harfli(metin);

// Kayıtlı müşteri adları (kisiselVeriMaske.musteriAdlari: ilk sözcük -> sözcük listeleri, küçük harf)
const yalin = (k) => k.toLocaleLowerCase('tr-TR').replace(/['’].*$/u, '').replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
function kayitliAdlar(metin, adlar) {
  if (!adlar || !adlar.size) return [];
  const bulgular = [];
  const kelimeler = [...metin.matchAll(/\S+/g)].map((m) => ({ k: yalin(m[0]), bas: m.index, son: m.index + m[0].length }));
  for (let i = 0; i < kelimeler.length; i++) {
    const adaylar = adlar.get(kelimeler[i].k);
    const ad = adaylar && adaylar.find((liste) => liste.every((k, j) => kelimeler[i + j]?.k === k));
    if (!ad) continue;
    bulgular.push({ tur: 'kisi_adi', bas: kelimeler[i].bas, son: kelimeler[i + ad.length - 1].son });
    i += ad.length - 1;
  }
  return bulgular;
}

// Satır listesinde bulgular. satirlar: [{ metin, bolge?, x?, y?, genislik?, yukseklik? }] (bolge: aynı paragraf/sütun).
// Eczacı kararı: yalnız ALICININ açık adresi, telefonu, e-postası, TC ve VKN/TCKN'si kapanır; kişi adları (eczacı adı)
// gizlenir. Satıcı VKN'si, fatura no, tarihler, ETTN, kalem tablosu ve toplamlar okunur kalır. TC (sağlaması tutan ya da
// etiketli 11 hane) her yerde kapanır: gerçek kişinin kimliğidir.
// Döner: her satır için bulgu listesi.
function satirlariTara(satirlar, { adlar = null } = {}) {
  const dogrudan = satirlar.map((s) => satirBulgulari(s.metin));
  const sonuc = dogrudan.map((liste, i) => [...liste.filter((b) => b.tur === 'tc'), ...kayitliAdlar(satirlar[i].metin, adlar)]);
  const tumSatir = (i, tur) => sonuc[i].push({ tur, bas: 0, son: satirlar[i].metin.length });
  // Etiketli ad: "Sayın: Ad Soyad" ya da etiket tek başına ve ad alt satırda
  satirlar.forEach((s, i) => {
    const m = AD_ETIKETI.exec(katla(s.metin));
    if (!m) return;
    const deger = s.metin.slice(m[0].length);
    if (deger.trim()) {
      if (!firmaMi(deger) && harfli(deger) && !/\d{3}/.test(deger)) sonuc[i].push({ tur: 'kisi_adi', bas: m[0].length, son: s.metin.length });
    } else if (satirlar[i + 1] && adaBenzer(satirlar[i + 1].metin)) {
      tumSatir(i + 1, 'kisi_adi');
    }
  });
  // Satır içinde "Ecz. Ad Soyad" (eczane unvanıyla aynı satırda da olabilir)
  satirlar.forEach((s, i) => {
    for (const m of katla(s.metin).matchAll(ECZ_ETIKETI)) {
      const bas = m.index + m[0].length;
      const kalan = s.metin.slice(bas).split(/\s{2,}/)[0];
      const kelimeler = kalan.trim().split(/\s+/).slice(0, 4);
      for (let n = kelimeler.length; n >= 2; n--) {
        const aday = kelimeler.slice(0, n).join(' ');
        if (!adaBenzer(aday)) continue;
        const ilk = s.metin.indexOf(kelimeler[0], bas);
        sonuc[i].push({ tur: 'kisi_adi', bas: ilk, son: s.metin.indexOf(kelimeler[n - 1], ilk) + kelimeler[n - 1].length });
        break;
      }
    }
  });
  const tabloBasligi = (t) => t.tablo === true || (katla(t.metin).match(new RegExp(TABLO_BASLIGI.source, 'g')) || []).length >= 2;
  const konumlu = satirlar.length > 0 && satirlar.every((t) => [t.x, t.y, t.genislik, t.yukseklik].every(Number.isFinite));
  const orta = (t) => t.y + t.yukseklik / 2;
  const yukseklikler = konumlu ? satirlar.map((t) => t.yukseklik).sort((a, b) => a - b) : [];
  const h = Math.max(1, yukseklikler[Math.floor(yukseklikler.length / 2)] || 1);
  // Bir sonraki satır (yon: -1 yukarı, 1 aşağı) aynı sütunda, arada boşluk olmadan; yoksa -1
  const komsu = (i, yon) => {
    if (!konumlu) {
      const j = i + yon;
      const t = satirlar[j];
      return t && t.bolge === satirlar[i].bolge && t.metin.trim() ? j : -1;
    }
    const s = satirlar[i];
    let enIyi = -1;
    satirlar.forEach((t, j) => {
      const fark = (orta(t) - orta(s)) * yon;
      if (j === i || fark < 0.5 * h || fark > 2.4 * h) return;
      if (t.x >= s.x + s.genislik || t.x + t.genislik <= s.x) return; // yatayda örtüşmeyen başka sütun
      if (enIyi < 0 || fark < (orta(satirlar[enIyi]) - orta(s)) * yon) enIyi = j;
    });
    return enIyi;
  };
  const adEkle = (j) => {
    const metin = satirlar[j].metin;
    const etiket = AD_ETIKETI.exec(katla(metin));
    const govde = etiket ? metin.slice(etiket[0].length) : metin;
    if (!adaBenzer(govde)) return false;
    sonuc[j].push({ tur: 'kisi_adi', bas: etiket ? etiket[0].length : 0, son: metin.length });
    return true;
  };
  const eczaneMi = (metin) => /ECZANE/.test(katla(metin));
  // Eczane unvanının hemen altındaki/üstündeki ad satırı eczacının adıdır ("DENEME ECZANESİ" / "AYŞE ÖRNEK")
  satirlar.forEach((s, i) => {
    if (!eczaneMi(s.metin)) return;
    for (const yon of [1, -1]) {
      const j = komsu(i, yon);
      if (j >= 0 && !tabloBasligi(satirlar[j])) adEkle(j);
    }
  });
  // Alıcı bloğu. Güçlü çapa: "SAYIN"/"ALICI"/"MÜŞTERİ" başlığı ya da eczane satırı (OCR bozuk okusa da: "E ZANE", "ECZANF").
  // Güçlü blok aynı sütunda aşağı iner; belge bilgisinde (Fatura No, ETTN, tarih), tabloda, ayraçta, tutar/barkod/ürün
  // satırında, satıcı başlığında ve eczane dışı firma unvanında durur. Yukarı yalnız başlık ya da ad satırı alınır.
  // Blokta: başlık ve eczane unvanı kalır, ilk ad satırı (eczacı adı) beyaz kutuya eczane adıyla yazılır (tek beyaz kutu);
  // diğer her satır (adres, il/ilçe, telefon, e-posta, VD/VKN; bozuk okunmuş olsa da) satır boyu siyahla kapanır.
  // Zayıf çapa (yalnız TC ya da kişi adı görünen satır): kişisel parçalar ayrı ayrı bulunur (adres, telefon, e-posta, VKN).
  // Bozuk okunmuş belge etiketi ("Feture No : 1234567890", "Fa tura No"): alıcı bloğunu keser, numarası maskelenmez
  const belgeNoSatiri = (k) => {
    if (TC_ETIKETI.test(k) || VKN_ETIKETI.test(k)) return false;
    const m = /^\s*[^A-Z0-9]{0,3}(F[A-Z ]{2,7}?)\s*NO\s*[:.#-]?\s*[A-Z]{0,4}\d{6,}/.exec(k);
    return Boolean(m) && duzenlemeMesafesi(m[1].replace(/ /g, ''), 'FATURA') <= 2;
  };
  const durak = (t) => {
    const k = katla(t.metin);
    BELGE_NO_KODU.lastIndex = 0;
    return tabloBasligi(t) || BELGE_BILGISI.test(k) || BELGE_NO_KODU.test(k) || SATICI.test(k) || belgeNoSatiri(k) || (firmaMi(t.metin) && !eczaneMi(t.metin));
  };
  const eczaneBulanik = (metin) => {
    const k = katla(metin);
    if (firmaMi(metin) && !/ECZANE/.test(k)) return false;
    return yaklasikIcerir(k.replace(/[^A-Z]/g, ''), 'ECZANE', 1);
  };
  const blokSonu = (t) => /^[\s\-=_*.|~]{4,}$/.test(t.metin) || /\d[.,]\d{2}(?!\d)/.test(t.metin) || /(?<!\d)\d{13}(?!\d)/.test(t.metin)
    || URUN_SATIRI.test(katla(t.metin));
  const adAdayi = (j) => {
    const metin = satirlar[j].metin;
    const k = katla(metin);
    const kelimeler = metin.trim().split(/\s+/).filter(Boolean);
    return harfli(metin) && !/\d{2}/.test(metin) && !/[@/]/.test(metin) && kelimeler.length >= 1 && kelimeler.length <= 5
      && !dogrudan[j].length && !ADRES.test(k) && !TEL_ETIKETI.test(k) && !EPOSTA_ETIKETI.test(k) && !VKN_ETIKETI.test(k)
      && !TC_ETIKETI.test(k) && !ALICI_CAPA.test(k) && !durak(satirlar[j]) && !eczaneBulanik(metin);
  };
  // Eczane satırında eczane sözcüğü dışında en az iki sözcük varsa (eczacının adıyla anılan eczane) ad da içerir
  const eczaneAdli = (metin) => metin.split(/\s+/).map((s) => katla(s).replace(/[^A-Z]/g, ''))
    .filter((s) => s.length >= 3 && !yaklasikIcerir(s, 'ECZANE', 2)).length >= 2;
  // Bozuk etikete yapışık uzun rakam dizisinde sağlaması tutan 11 hane ("TE3KK0KP0" + TC)
  const gomuluTc = (metin) => (metin.match(/\d{11,}/g) || []).some((d) => [...Array(d.length - 10).keys()].some((o) => tcGecerli(d.slice(o, o + 11))));
  const gucluBlok = (i) => {
    const liste = [i];
    if (!ALICI_CAPA.test(katla(satirlar[i].metin))) {
      for (let j = komsu(i, -1), adim = 0; j >= 0 && adim < 2; j = komsu(j, -1), adim++) {
        if (ALICI_CAPA.test(katla(satirlar[j].metin))) {
          liste.push(j);
          break;
        }
        if (!adAdayi(j)) break;
        liste.push(j);
      }
    }
    for (let j = komsu(i, 1), adim = 0; j >= 0 && adim < 10; j = komsu(j, 1), adim++) {
      const t = satirlar[j];
      if (durak(t) || blokSonu(t) || liste.includes(j)) break;
      liste.push(j);
    }
    return liste.sort((a, b) => (konumlu ? orta(satirlar[a]) - orta(satirlar[b]) : a - b));
  };
  const guclu = new Set();
  satirlar.forEach((s, i) => {
    if (!ALICI_CAPA.test(katla(s.metin)) && !eczaneBulanik(s.metin)) return;
    let adVar = false;
    const blok = gucluBlok(i);
    const kapali = [];
    for (const j of blok) {
      guclu.add(j);
      const metin = satirlar[j].metin;
      const k = katla(metin);
      const adli = sonuc[j].some((b) => b.tur === 'kisi_adi');
      if (ALICI_CAPA.test(k)) {
        adVar ||= adli;
        continue;
      }
      if (eczaneBulanik(metin)) {
        if (!adli && eczaneAdli(metin)) {
          tumSatir(j, 'kisi_adi');
          kapali.push(j);
        }
        continue;
      }
      if (!adVar && (adli || adAdayi(j))) {
        adVar = true;
        if (!adli) tumSatir(j, 'kisi_adi');
        kapali.push(j);
        continue;
      }
      // Diğer satır: kişisel parçalar türüyle, satırın tamamı da kapanır (bozuk okunmuş etiket/numara dahil)
      sonuc[j] = sonuc[j].filter((b) => b.tur !== 'kisi_adi');
      const parcalar = dogrudan[j].filter((b) => b.tur !== 'tc');
      sonuc[j].push(...parcalar);
      const turu = sonuc[j].find((b) => b.tur !== 'kisi_adi')?.tur
        || (gomuluTc(metin) ? 'tc' : vknSatiri(metin) || /\d{10,}/.test(metin) ? 'vkn' : 'kisi_adresi');
      tumSatir(j, turu);
      kapali.push(j);
    }
    // Aynı satır bandındaki başka OCR kutuları (ör. etiketten ayrı okunan numara) blok sütununun sınırına kadar kapanır
    if (!konumlu) return;
    const sol = Math.min(...blok.map((j) => satirlar[j].x));
    const sag = Math.max(...blok.map((j) => satirlar[j].x + satirlar[j].genislik));
    for (const j of kapali) {
      const s0 = satirlar[j];
      satirlar.forEach((t, n) => {
        if (blok.includes(n) || Math.abs(orta(t) - orta(s0)) > 0.5 * Math.max(s0.yukseklik, h)) return;
        if (t.x > sag + 4 * h || t.x + t.genislik < sol - 4 * h || durak(t)) return;
        if (sonuc[n].some((b) => b.bas === 0 && b.son === t.metin.length && b.tur !== 'kisi_adi')) return;
        sonuc[n] = sonuc[n].filter((b) => b.tur !== 'kisi_adi');
        tumSatir(n, gomuluTc(t.metin) || sonuc[n].some((b) => b.tur === 'tc') ? 'tc' : /\d{10,}/.test(t.metin) ? 'vkn' : 'kisi_adresi');
        guclu.add(n);
      });
    }
  });
  const zayiflar = satirlar.map((s, i) => !guclu.has(i) && sonuc[i].some((b) => b.tur === 'tc' || b.tur === 'kisi_adi'));
  const zayifBlok = (i) => {
    const liste = [i];
    for (let j = komsu(i, -1), adim = 0; j >= 0 && adim < 3; j = komsu(j, -1), adim++) {
      if (durak(satirlar[j]) || vknSatiri(satirlar[j].metin) || guclu.has(j)) break;
      liste.push(j);
    }
    for (let j = komsu(i, 1), adim = 0; j >= 0 && adim < 10; j = komsu(j, 1), adim++) {
      if (durak(satirlar[j]) || blokSonu(satirlar[j]) || guclu.has(j)) break;
      liste.push(j);
    }
    return liste.sort((a, b) => (konumlu ? orta(satirlar[a]) - orta(satirlar[b]) : a - b));
  };
  satirlar.forEach((s, i) => {
    if (!zayiflar[i]) return;
    let oncekiAdres = false;
    for (const j of zayifBlok(i)) {
      const metin = satirlar[j].metin;
      const katli = katla(metin);
      sonuc[j].push(...dogrudan[j].filter((b) => b.tur === 'telefon' || b.tur === 'eposta' || b.tur === 'iban'));
      const vkn = vknSatiri(metin);
      if (vkn) for (const m of metin.matchAll(new RegExp(ON_HANE.source, 'g'))) sonuc[j].push({ tur: 'vkn', bas: m.index, son: m.index + m[0].length });
      const kimlikSatiri = vkn || TC_ETIKETI.test(katli) || VKN_ETIKETI.test(katli);
      const adres = !kimlikSatiri && !eczaneMi(metin) && (adresMi(metin) || (oncekiAdres && IL_ILCE.test(metin.trim())));
      if (!adEkle(j) && adres) tumSatir(j, 'kisi_adresi');
      oncekiAdres = adres;
    }
  });
  // Kişi adı kutusu yalnız alıcı bloğunda ve yalnız ad sözcüklerinin üstüne düşer: belge no/rakam içeren satırda
  // kutu ad sözcüklerine daralır, satıcı başlığında ve alıcı çapasından uzakta ad kutusu çizilmez.
  const baglam = { konumlu, orta, h, capalar: satirlar.map((t) => ALICI_CAPA.test(katla(t.metin)) || eczaneBulanik(t.metin) || AD_ETIKETI_ALICI.test(katla(t.metin))) };
  sonuc.forEach((liste, i) => {
    sonuc[i] = liste.flatMap((b) => (b.tur === 'kisi_adi' ? adKutusuSinirla(satirlar, i, b, baglam) : [b]));
  });
  return sonuc.map((liste) => liste
    .filter((b, k) => liste.findIndex((c) => c.tur === b.tur && c.bas === b.bas && c.son === b.son) === k)
    .sort((a, b) => a.bas - b.bas));
}

const AD_ETIKETI_ALICI = /^\s*(?:SAYIN|MUSTERI|ALICI|HASTA)(?![A-Z0-9])/;
// Ad sözcüğü olamayacak etiket/başlık sözcükleri
const ETIKET_SOZCUGU = kelimeDeseni('ETTN|FATURA\\w*|IRSALIYE\\w*|SENARYO\\w*|TARIH\\w*|SIPARIS\\w*|DUZENLEME|SAAT\\w*|BELGE\\w*|KAYIT\\w*|NO|MERSIS\\w*|TEL\\w*|FAX|FAKS|VKN|VERGI\\w*|TCKN|TIPI|TUTAR\\w*');
const korunanSatir = (metin) => {
  BELGE_NO_KODU.lastIndex = 0;
  return /[\d:]/.test(metin) || BELGE_NO_KODU.test(katla(metin)) || BELGE_BILGISI.test(katla(metin));
};

// Bir kişi adı bulgusunu alıcı bloğu ve ad sözcükleriyle sınırlar; geçersizse boş, geçerliyse tek bulgulu liste döner
function adKutusuSinirla(satirlar, i, b, { konumlu, orta, h, capalar }) {
  const metin = satirlar[i].metin;
  const parca = metin.slice(b.bas, b.son);
  // Alıcı çapasından uzak ya da satıcı başlığı bölgesi: ad kutusu yok
  if (konumlu && capalar.some(Boolean) && !capalar[i]) {
    const s = satirlar[i];
    const yakin = capalar.some((c, j) => {
      if (!c || j === i) return false;
      const t = satirlar[j];
      if (t.x >= s.x + s.genislik || t.x + t.genislik <= s.x) return false;
      return Math.abs(orta(t) - orta(s)) <= 3.4 * h;
    });
    if (!yakin) return [];
  }
  if (!korunanSatir(parca)) return [b];
  // Korunan satır (rakam, ':' etiket, belge no): yalnız ad sözcüklerinin kendi aralığı
  const sozcukler = [...metin.matchAll(/\S+/g)].filter((m) => m.index < b.son && m.index + m[0].length > b.bas);
  const adSozcugu = (m) => /^[\p{L}][\p{L}'’.-]*$/u.test(m[0]) && m[0].replace(/[^\p{L}]/gu, '').length >= 2
    && !ETIKET_SOZCUGU.test(katla(m[0])) && !FIRMA.test(katla(m[0]));
  const diziler = [];
  let su = [];
  for (const m of sozcukler) {
    if (adSozcugu(m)) su.push(m);
    else {
      if (su.length) diziler.push(su);
      su = [];
    }
  }
  if (su.length) diziler.push(su);
  const sec = diziler.find((d) => d.length >= 2 && d.length <= 4 && adaBenzer(d.map((m) => m[0]).join(' ')));
  if (!sec) return [];
  return [{ tur: 'kisi_adi', bas: sec[0].index, son: sec.at(-1).index + sec.at(-1)[0].length }];
}

// Metin maskeleme: satırlar boş satırla ayrılan bölgelere bölünür. Döner: { metin, turler }
function metniMaskele(metin, secenek = {}) {
  const satirlar = [];
  let bolge = 0;
  for (const satir of String(metin ?? '').split('\n')) {
    if (!satir.trim()) bolge++;
    satirlar.push({ metin: satir, bolge });
  }
  const bulgular = satirlariTara(satirlar, secenek);
  const turler = new Set();
  const cikti = satirlar.map((s, i) => {
    let yeni = '';
    let imlec = 0;
    for (const b of bulgular[i]) {
      turler.add(b.tur);
      if (b.son <= imlec) continue;
      yeni += s.metin.slice(imlec, Math.max(imlec, b.bas)) + TUR_ETIKETI[b.tur];
      imlec = b.son;
    }
    return yeni + s.metin.slice(imlec);
  });
  return { metin: cikti.join('\n'), turler: TURLER.filter((t) => turler.has(t)) };
}

// Karekod verisi (qrCoz çıktısı): alıcı kimliği biçimine bakılmadan çıkarılır. Satıcının VKN/TCKN'si korunur.
function qrMaskele(qr, secenek = {}) {
  if (!qr) return { qr: null, turler: [] };
  const turler = new Set();
  const yeni = {};
  for (const [alan, deger] of Object.entries(qr)) {
    if (alan === 'alici_vkn') {
      yeni[alan] = null;
      if (deger != null && deger !== '') turler.add(tcGecerli(String(deger).replace(/\D/g, '')) ? 'tc' : 'vkn');
      continue;
    }
    if (alan === 'tedarikci_vkn') {
      yeni[alan] = deger;
      continue;
    }
    if (typeof deger !== 'string') {
      yeni[alan] = deger;
      continue;
    }
    const m = metniMaskele(deger, secenek);
    m.turler.forEach((t) => turler.add(t));
    yeni[alan] = m.metin;
  }
  return { qr: yeni, turler: TURLER.filter((t) => turler.has(t)) };
}

// ---- PNG (yalnız 8 bit, taramasız; gri, gri+alfa, RGB, RGBA, paletli) çözme ve gri PNG yazma ----
const PNG_IMZA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function pngCoz(veri) {
  if (!Buffer.isBuffer(veri) || veri.length < 33 || !veri.subarray(0, 8).equals(PNG_IMZA)) throw new Error('PNG değil');
  let i = 8;
  let genislik = 0;
  let yukseklik = 0;
  let tur = 0;
  let palet = null;
  const idat = [];
  while (i + 8 <= veri.length) {
    const uzunluk = veri.readUInt32BE(i);
    const ad = veri.toString('latin1', i + 4, i + 8);
    const govde = veri.subarray(i + 8, i + 8 + uzunluk);
    if (ad === 'IHDR') {
      genislik = govde.readUInt32BE(0);
      yukseklik = govde.readUInt32BE(4);
      tur = govde[9];
      if (govde[8] !== 8 || govde[12] !== 0 || ![0, 2, 3, 4, 6].includes(tur)) throw new Error('Desteklenmeyen PNG');
    } else if (ad === 'PLTE') palet = govde;
    else if (ad === 'IDAT') idat.push(govde);
    else if (ad === 'IEND') break;
    i += 12 + uzunluk;
  }
  if (!genislik || !yukseklik || genislik * yukseklik > 60e6) throw new Error('PNG boyutu geçersiz');
  const kanal = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[tur];
  const satirBayt = genislik * kanal;
  const ham = zlib.inflateSync(Buffer.concat(idat));
  if (ham.length < (satirBayt + 1) * yukseklik) throw new Error('PNG verisi eksik');
  const gri = new Uint8Array(genislik * yukseklik);
  let onceki = new Uint8Array(satirBayt);
  let satir = new Uint8Array(satirBayt);
  for (let y = 0; y < yukseklik; y++) {
    const filtre = ham[y * (satirBayt + 1)];
    const kaynak = ham.subarray(y * (satirBayt + 1) + 1, (y + 1) * (satirBayt + 1));
    for (let x = 0; x < satirBayt; x++) {
      const a = x >= kanal ? satir[x - kanal] : 0;
      const b = onceki[x];
      const c = x >= kanal ? onceki[x - kanal] : 0;
      let tahmin = 0;
      if (filtre === 1) tahmin = a;
      else if (filtre === 2) tahmin = b;
      else if (filtre === 3) tahmin = (a + b) >> 1;
      else if (filtre === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        tahmin = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filtre !== 0) throw new Error('PNG filtresi geçersiz');
      satir[x] = (kaynak[x] + tahmin) & 255;
    }
    for (let x = 0; x < genislik; x++) {
      const o = x * kanal;
      let r;
      let g;
      let bl;
      if (tur === 3) {
        const p = satir[o] * 3;
        [r, g, bl] = palet ? [palet[p], palet[p + 1], palet[p + 2]] : [satir[o], satir[o], satir[o]];
      } else if (kanal >= 3) [r, g, bl] = [satir[o], satir[o + 1], satir[o + 2]];
      else r = g = bl = satir[o];
      let l = 0.299 * r + 0.587 * g + 0.114 * bl;
      // Saydam piksel beyaz zemin üzerinde gösterilir
      if (tur === 4 || tur === 6) {
        const alfa = satir[o + kanal - 1] / 255;
        l = l * alfa + 255 * (1 - alfa);
      }
      gri[y * genislik + x] = Math.round(l);
    }
    [onceki, satir] = [satir, onceki];
  }
  return { genislik, yukseklik, gri };
}

const CRC_TABLO = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLO[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function parca(ad, govde) {
  const uzunluk = Buffer.alloc(4);
  uzunluk.writeUInt32BE(govde.length);
  const adGovde = Buffer.concat([Buffer.from(ad, 'latin1'), govde]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(adGovde));
  return Buffer.concat([uzunluk, adGovde, crc]);
}
// Gri tonlu (8 bit) PNG; satır filtresi en küçük mutlak fark toplamına göre seçilir
function griPngYaz({ genislik, yukseklik, gri }) {
  const ham = Buffer.alloc((genislik + 1) * yukseklik);
  const adaylar = Array.from({ length: 5 }, () => Buffer.alloc(genislik));
  for (let y = 0; y < yukseklik; y++) {
    const s = gri.subarray(y * genislik, (y + 1) * genislik);
    const u = y ? gri.subarray((y - 1) * genislik, y * genislik) : new Uint8Array(genislik);
    let enIyi = 0;
    let enAz = Infinity;
    for (let f = 0; f < 5; f++) {
      const hedef = adaylar[f];
      let toplam = 0;
      for (let x = 0; x < genislik; x++) {
        const a = x ? s[x - 1] : 0;
        const b = u[x];
        const c = x ? u[x - 1] : 0;
        let t = 0;
        if (f === 1) t = a;
        else if (f === 2) t = b;
        else if (f === 3) t = (a + b) >> 1;
        else if (f === 4) {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          t = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        const v = (s[x] - t) & 255;
        hedef[x] = v;
        toplam += v < 128 ? v : 256 - v;
      }
      if (toplam < enAz) {
        enAz = toplam;
        enIyi = f;
      }
    }
    ham[y * (genislik + 1)] = enIyi;
    adaylar[enIyi].copy(ham, y * (genislik + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(genislik, 0);
  ihdr.writeUInt32BE(yukseklik, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  return Buffer.concat([PNG_IMZA, parca('IHDR', ihdr), parca('IDAT', zlib.deflateSync(ham, { level: 6 })), parca('IEND', Buffer.alloc(0))]);
}

// Kutuları siyahla kapatır (kenarlara pay bırakılır)
function karart(resim, kutular) {
  const { genislik, yukseklik, gri } = resim;
  for (const k of kutular) {
    const pay = Math.max(2, Math.round(k.yukseklik * 0.25));
    const x0 = Math.max(0, Math.floor(k.x - pay));
    const y0 = Math.max(0, Math.floor(k.y - pay));
    const x1 = Math.min(genislik, Math.ceil(k.x + k.genislik + pay));
    const y1 = Math.min(yukseklik, Math.ceil(k.y + k.yukseklik + pay));
    for (let y = y0; y < y1; y++) gri.fill(0, y * genislik + x0, y * genislik + Math.max(x0, x1));
  }
  return resim;
}

// Uzun kenarı en çok `sinir` piksel olacak biçimde alan ortalamasıyla küçültür
function kucult(resim, sinir = 2000) {
  const { genislik, yukseklik, gri } = resim;
  const oran = Math.min(1, sinir / Math.max(genislik, yukseklik));
  if (oran >= 1) return resim;
  const g = Math.max(1, Math.round(genislik * oran));
  const h = Math.max(1, Math.round(yukseklik * oran));
  const yeni = new Uint8Array(g * h);
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor(y / oran);
    const sy1 = Math.min(yukseklik, Math.max(sy0 + 1, Math.floor((y + 1) / oran)));
    for (let x = 0; x < g; x++) {
      const sx0 = Math.floor(x / oran);
      const sx1 = Math.min(genislik, Math.max(sx0 + 1, Math.floor((x + 1) / oran)));
      let toplam = 0;
      for (let yy = sy0; yy < sy1; yy++) for (let xx = sx0; xx < sx1; xx++) toplam += gri[yy * genislik + xx];
      yeni[y * g + x] = Math.round(toplam / ((sy1 - sy0) * (sx1 - sx0)));
    }
  }
  return { genislik: g, yukseklik: h, gri: yeni };
}

// Eğiklik düzeltilmiş dikdörtgeni ({ x, y, genislik, yukseklik }, sayfa eğimi egim kadar döndürülmüş çerçevede) görüntüdeki
// döndürülmüş kutuya çevirir: { cx, cy, w, h, aci }
function donukKutu(r, egim = 0) {
  const c = Math.cos(egim);
  const s = Math.sin(egim);
  const mx = r.x + r.genislik / 2;
  const my = r.y + r.yukseklik / 2;
  return { cx: mx * c - my * s, cy: mx * s + my * c, w: r.genislik, h: r.yukseklik, aci: egim };
}

// Bir satırın bulgularını boyanacak bölgelere çevirir: kişi adı tek beyaz bölge (üstüne eczane adı yazılır), diğerleri
// kelime kelime siyah. Kelime bulunamazsa satırın tamamı kapanır. Döner: [{ kutu, beyaz }]
function satirKutulari(satir, bulgular, egim = 0) {
  if (!bulgular.length) return [];
  const kelimeler = Array.isArray(satir.kelimeler) ? satir.kelimeler : [];
  const bolgeler = [];
  // Kelimelerin satır metnindeki konumu (metin kelimelerin boşlukla birleşimidir)
  let imlec = 0;
  const konumlu = kelimeler.map((k) => {
    const bas = satir.metin.indexOf(k.metin, imlec);
    const yer = bas >= 0 ? bas : imlec;
    imlec = yer + k.metin.length;
    return { ...k, bas: yer, son: yer + k.metin.length, bulundu: bas >= 0 };
  });
  for (const b of bulgular) {
    const eslesen = konumlu.filter((k) => k.bulundu && k.son > b.bas && k.bas < b.son);
    if (!eslesen.length) {
      bolgeler.push({ kutu: satir.kutu || donukKutu(satir, egim), beyaz: b.tur === 'kisi_adi' });
    } else if (b.tur === 'kisi_adi') {
      const x = Math.min(...eslesen.map((k) => k.x));
      const y = Math.min(...eslesen.map((k) => k.y));
      const x1 = Math.max(...eslesen.map((k) => k.x + k.genislik));
      const y1 = Math.max(...eslesen.map((k) => k.y + k.yukseklik));
      const tek = eslesen.length === 1 && eslesen[0].kutu;
      bolgeler.push({ kutu: tek || donukKutu({ x, y, genislik: x1 - x, yukseklik: y1 - y }, egim), beyaz: true });
    } else {
      for (const k of eslesen) bolgeler.push({ kutu: k.kutu || donukKutu(k, egim), beyaz: false });
    }
  }
  return bolgeler;
}

// Bölgeleri boyar (kenarlara pay bırakılır; döndürülmüş kutu): siyah bölge kapatılır; beyaz bölge silinip içine eczane adı
// siyah yazıyla, paysız kutuya sığdırılarak yazılır. Önce siyahlar, sonra beyazlar: beyaz da özgün yazıyı siler, eczane
// adı komşu satırın siyahıyla kırpılmaz.
function boya(resim, bolgeler, yazi = 'ECZANE') {
  const { genislik, yukseklik, gri } = resim;
  const glifler = yaziHazirla(String(yazi || '').trim() || 'ECZANE');
  for (const b of [...bolgeler.filter((x) => !x.beyaz), ...bolgeler.filter((x) => x.beyaz)]) {
    const { cx, cy, aci = 0 } = b.kutu;
    const pay = Math.max(2, Math.round(b.kutu.h * 0.25));
    const W = b.kutu.w + 2 * pay;
    const H = b.kutu.h + 2 * pay;
    const c = Math.cos(aci);
    const s = Math.sin(aci);
    const ex = (Math.abs(W * c) + Math.abs(H * s)) / 2;
    const ey = (Math.abs(W * s) + Math.abs(H * c)) / 2;
    const yer = b.beyaz ? yerlesim(glifler, b.kutu.w, b.kutu.h) : null;
    const y0 = Math.max(0, Math.floor(cy - ey));
    const y1 = Math.min(yukseklik, Math.ceil(cy + ey));
    const x0 = Math.max(0, Math.floor(cx - ex));
    const x1 = Math.min(genislik, Math.ceil(cx + ex));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const u = dx * c + dy * s;
        const v = -dx * s + dy * c;
        if (Math.abs(u) > W / 2 || Math.abs(v) > H / 2) continue;
        gri[y * genislik + x] = b.beyaz && !murekkep(glifler, yer, u + b.kutu.w / 2, v + b.kutu.h / 2) ? 255 : 0;
      }
    }
  }
  return resim;
}

// PP-OCR kelimelerini (döndürülmüş kutu) sayfa eğimi düzeltilmiş çerçevede satırlara dizer. Kelime: { metin, x, y,
// genislik, yukseklik, kutu } (x..: düzeltilmiş çerçeve; kutu: görüntüdeki döndürülmüş kutu).
function ppSatirlari(kelimeler, egim = 0) {
  const c = Math.cos(egim);
  const s = Math.sin(egim);
  const duz = kelimeler.filter((k) => k.metin && k.kutu).map((k) => {
    const mx = k.kutu.cx * c + k.kutu.cy * s;
    const my = -k.kutu.cx * s + k.kutu.cy * c;
    return { metin: k.metin, x: mx - k.kutu.w / 2, y: my - k.kutu.h / 2, genislik: k.kutu.w, yukseklik: k.kutu.h, kutu: k.kutu };
  });
  const gruplar = [];
  for (const k of duz.sort((a, b) => a.y + a.yukseklik / 2 - (b.y + b.yukseklik / 2))) {
    const m = k.y + k.yukseklik / 2;
    const g = gruplar.find((x) => Math.abs(m - x.m) < Math.min(k.yukseklik, x.h) * 0.45);
    if (g) {
      g.k.push(k);
      g.m = (g.m * (g.k.length - 1) + m) / g.k.length;
    } else gruplar.push({ m, h: k.yukseklik, k: [k] });
  }
  return gruplar.map((g) => {
    const sirali = g.k.sort((a, b) => a.x - b.x);
    const x = Math.min(...sirali.map((k) => k.x));
    const y = Math.min(...sirali.map((k) => k.y));
    const x1 = Math.max(...sirali.map((k) => k.x + k.genislik));
    const y1 = Math.max(...sirali.map((k) => k.y + k.yukseklik));
    return { metin: sirali.map((k) => k.metin).join(' '), x, y, genislik: x1 - x, yukseklik: y1 - y, bolge: 0, kelimeler: sirali };
  }).sort((a, b) => a.y - b.y);
}

// OCR satırını sütunlara böler. Fotoğrafta (eğik sayfa, iki sütunlu başlık) tesseract soldaki alıcı satırını aynı
// yükseklikteki sağ sütunla ("Fatura No", "Senaryo") ve kâğıt dışındaki kırıntılarla tek satır sayabilir. Tek satır
// sayılınca "E-posta:" etiketinden sonrası (yan sütun dahil) maskelenir, ad/adres satırı da tanınmaz. Kelimeler
// arasında satır yüksekliğinin 4 katından geniş boşluk sütun ayrımıdır; etiketle ("Fatura No :") değer arası bölünmez.
const ETIKET_SONU = /(?:\bNO|TCKN|VKN|T\.?\s?C\.?|TEL\.?|TELEFON|GSM|CEP|FAKS|E-?\s?POSTA|E-?\s?MAIL|IBAN|KIMLIK|SAYIN|ADI|SOYADI|ADRES\w*)\s*[:.]?$|:$/;
function sutunlaraBol(satirlar) {
  const cikti = [];
  for (const s of satirlar) {
    const tablo = (katla(s.metin).match(new RegExp(TABLO_BASLIGI.source, 'g')) || []).length >= 2;
    const kelimeler = (Array.isArray(s.kelimeler) ? s.kelimeler : [])
      .filter((k) => k && typeof k.metin === 'string' && k.metin && [k.x, k.y, k.genislik, k.yukseklik].every(Number.isFinite));
    if (kelimeler.length < 2 || kelimeler.length !== s.kelimeler.length) {
      cikti.push({ ...s, tablo });
      continue;
    }
    const sirali = [...kelimeler].sort((a, b) => a.x - b.x);
    const boylar = sirali.map((k) => k.yukseklik).sort((a, b) => a - b);
    const h = Math.max(1, boylar[Math.floor(boylar.length / 2)]);
    const gruplar = [[sirali[0]]];
    for (const k of sirali.slice(1)) {
      const grup = gruplar.at(-1);
      const onceki = grup.at(-1);
      const etiketBekliyor = ETIKET_SONU.test(katla(grup.map((g) => g.metin).join(' ')));
      if (k.x - (onceki.x + onceki.genislik) > 4 * h && !etiketBekliyor) gruplar.push([k]);
      else grup.push(k);
    }
    if (gruplar.length === 1) {
      cikti.push({ ...s, tablo });
      continue;
    }
    for (const grup of gruplar) {
      const x = Math.min(...grup.map((k) => k.x));
      const y = Math.min(...grup.map((k) => k.y));
      const x1 = Math.max(...grup.map((k) => k.x + k.genislik));
      const y1 = Math.max(...grup.map((k) => k.y + k.yukseklik));
      cikti.push({ ...s, metin: grup.map((k) => k.metin).join(' '), x, y, genislik: x1 - x, yukseklik: y1 - y, kelimeler: grup, tablo });
    }
  }
  return cikti;
}

// ---- Sunucuda yerel OCR (tesseract.js) ----
// Döner: { png, satirlar: [{ metin, x, y, genislik, yukseklik, bolge, kelimeler: [{ metin, x, y, genislik, yukseklik }] }] }
async function yerelSayfaOcr(veri, isci) {
  const sonuc = await isci.recognize(veri, {}, { text: false, blocks: true, imageColor: true });
  const d = sonuc?.data || {};
  const satirlar = [];
  let bolge = 0;
  const kutu = (b) => ({ x: b.x0, y: b.y0, genislik: b.x1 - b.x0, yukseklik: b.y1 - b.y0 });
  for (const blok of d.blocks || []) {
    for (const paragraf of blok?.paragraphs || []) {
      bolge++;
      for (const satir of paragraf?.lines || []) {
        const kelimeler = (satir?.words || []).filter((k) => k?.text?.trim() && k.bbox).map((k) => ({ metin: k.text.trim(), ...kutu(k.bbox) }));
        const metin = kelimeler.map((k) => k.metin).join(' ');
        if (!metin || !satir.bbox) continue;
        satirlar.push({ metin, ...kutu(satir.bbox), bolge, kelimeler });
      }
    }
  }
  const png = typeof d.imageColor === 'string' && d.imageColor.includes(',') ? Buffer.from(d.imageColor.split(',')[1], 'base64') : null;
  return { png, satirlar };
}

async function ocrIscisi() {
  const T = require('tesseract.js');
  const dil = path.join(path.dirname(require.resolve('@tesseract.js-data/tur/package.json')), '4.0.0_best_int');
  // errorHandler: bozuk görüntüde kütüphane hatayı olay içinde fırlatıp süreci düşürmesin; söz reddedilir
  return T.createWorker('tur', 1, { langPath: dil, gzip: true, cacheMethod: 'none', errorHandler: () => {} });
}

class MaskeHatasi extends Error {
  constructor(neden, mesaj) {
    super(mesaj);
    this.neden = neden;
  }
}
const NEDEN_METNI = {
  ocr_calismadi: 'yerel OCR sayfayı okuyamadı',
  konum_yok: 'sayfada kişisel bilgiyi bulmaya yetecek yazı konumu bulunamadı',
  goruntu_cozulemedi: 'sayfa görüntüsü işlenemedi'
};

// Sayfa görüntüsünü gri tona çözer (PNG ya da temel JPEG); çözülemezse null (tesseract yoluna geçilir)
function goruntuCoz(veri) {
  try {
    if (Buffer.isBuffer(veri) && veri[0] === 0xff && veri[1] === 0xd8) return jpegGri(veri);
    return pngCoz(veri);
  } catch {
    return null;
  }
}

// Sayfaları sırayla okuyan yerel OCR: PP-OCRv5; modeller yüklenemezse ya da görüntü çözülemezse tesseract (gerekirse açılır).
// ocr: test için yerine geçen OCR işlevi. oku(g) döner: { satirlar, metin, resim, egim, png }; kapat() tesseract'ı bırakır.
function sayfaOkuyucu(ocr = null) {
  let isci = null;
  let ppYok = false;
  async function hamOku(g) {
    if (ocr) return { okuma: await ocr(g.veri, g.tur), resim: null, egim: 0, metin: null };
    const resim = goruntuCoz(g.veri);
    if (resim && !ppYok) {
      try {
        await sayfaOcr.yukle();
      } catch {
        ppYok = true;
      }
    }
    if (resim && !ppYok) {
      // Yan ya da ters çekilmiş sayfa okunurken döndürülür; maske ve gönderim döndürülmüş (düz) sayfa üzerinde yapılır
      const pp = await sayfaOcr.oku(resim);
      return { okuma: { satirlar: ppSatirlari(pp.kelimeler, pp.egim) }, resim: pp.resim || resim, egim: pp.egim, metin: typeof pp.metin === 'string' ? pp.metin : null };
    }
    isci ??= await ocrIscisi();
    return { okuma: await yerelSayfaOcr(g.veri, isci), resim: null, egim: 0, metin: null };
  }
  return {
    async oku(g) {
      const { okuma, resim, egim, metin } = await hamOku(g);
      const satirlar = (okuma?.satirlar || []).filter((s) => s && typeof s.metin === 'string' && [s.x, s.y, s.genislik, s.yukseklik].every(Number.isFinite));
      // Öğrenen okumanın metni tarayıcıdaki okumayla aynı biçimde: PP-OCR'da işçinin satır dizmesi (maskenin kelime
      // satırları değil)
      return { satirlar, metin: (metin ?? satirlar.map((s) => s.metin).join('\n')).trim(), resim, egim, png: okuma?.png };
    },
    async kapat() {
      if (isci) await isci.terminate().catch(() => {});
    }
  };
}
const sayfaBasligi = (n, metin) => `--- SAYFA ${n} ---\n${metin}`;

// Yalnız yerel okuma (maskesiz, gönderimsiz): sayfaların düz metni. Okunamayan ya da yazısız sayfa öbürlerini düşürmez.
// Döner: { metin, bos: [yazı bulunmayan sayfa no], hatali: [OCR'ın çalışmadığı sayfa no] }
async function sayfaMetniOku(gorseller, { ocr = null } = {}) {
  const okuyucu = sayfaOkuyucu(ocr);
  const metinler = [];
  const bos = [];
  const hatali = [];
  try {
    for (const [i, g] of gorseller.entries()) {
      try {
        const { metin } = await okuyucu.oku(g);
        if (metin) metinler.push(sayfaBasligi(i + 1, metin));
        else bos.push(i + 1);
      } catch {
        hatali.push(i + 1);
      }
    }
  } finally {
    await okuyucu.kapat();
  }
  return { metin: metinler.join('\n'), bos, hatali };
}

// Gönderilecek sayfaları maskeler. gorseller: [{ tur, veri }]; ocr: test için yerine geçen OCR işlevi ({ png, satirlar }).
// eczaneAdi: kişi adının yerine yazılacak ad (ayarlardaki şube/eczane adı; yoksa "ECZANE").
// Yerel OCR: PP-OCRv5 (faturaSayfaOcr, döndürülmüş kutular, yan/ters sayfa düzeltilir); modeller yüklenemezse ya da görüntü
// çözülemezse tesseract.
// Döner: { gorseller: [{ tur: 'image/png', veri, maskeli: true }], turler, metin } ya da MaskeHatasi fırlatır.
// metin: maskeleme için zaten okunan sayfaların düz metni (satır satır); öğrenen okumanın yerel ayrıştırması bunu kullanır,
// OCR ikinci kez çalıştırılmaz. Yalnız bellekte kalır; dışarı gönderilmez.
async function gorselleriMaskele(gorseller, { ocr = null, adlar = null, eczaneAdi = null } = {}) {
  if (!Array.isArray(gorseller) || !gorseller.length) throw new MaskeHatasi('konum_yok', NEDEN_METNI.konum_yok);
  const okuyucu = sayfaOkuyucu(ocr);
  const turler = new Set();
  const cikti = [];
  const metinler = [];
  try {
    for (const g of gorseller) {
      let okuma;
      try {
        okuma = await okuyucu.oku(g);
      } catch {
        throw new MaskeHatasi('ocr_calismadi', NEDEN_METNI.ocr_calismadi);
      }
      let { resim } = okuma;
      const { egim } = okuma;
      if (okuma.metin) metinler.push(sayfaBasligi(cikti.length + 1, okuma.metin));
      const satirlar = sutunlaraBol(okuma.satirlar);
      const yaziHarfi = satirlar.reduce((t, s) => t + s.metin.replace(/[^\p{L}\p{N}]/gu, '').length, 0);
      if (satirlar.length < 2 || yaziHarfi < 15) throw new MaskeHatasi('konum_yok', NEDEN_METNI.konum_yok);
      if (!resim) {
        try {
          resim = pngCoz(okuma.png);
        } catch {
          throw new MaskeHatasi('goruntu_cozulemedi', NEDEN_METNI.goruntu_cozulemedi);
        }
      }
      const bulgular = satirlariTara(satirlar, { adlar });
      const bolgeler = [];
      satirlar.forEach((s, i) => {
        bulgular[i].forEach((b) => turler.add(b.tur));
        bolgeler.push(...satirKutulari(s, bulgular[i], egim));
      });
      const kopya = kucult(boya(resim, bolgeler, eczaneAdi));
      cikti.push({ tur: 'image/png', veri: griPngYaz(kopya), maskeli: true });
    }
  } finally {
    await okuyucu.kapat();
  }
  return { gorseller: cikti, turler: TURLER.filter((t) => turler.has(t)), metin: metinler.join('\n') };
}

module.exports = {
  TURLER, tcGecerli, satirBulgulari, satirlariTara, metniMaskele, qrMaskele, gorselleriMaskele, sayfaMetniOku, MaskeHatasi, NEDEN_METNI,
  goruntuCoz, pngCoz, griPngYaz, karart, boya, kucult, yerelSayfaOcr, sutunlaraBol, ppSatirlari, satirKutulari, donukKutu
};
