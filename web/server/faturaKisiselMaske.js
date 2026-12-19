// Fatura belgesi dış yapay zekâ hizmetine gitmeden önce kişisel bilgiyi maskeler (eczacı kararı: kalıcı izin
// verilse de kişisel bilgi üçüncü tarafa gitmez). Yalnız gönderilen kopya değişir; özgün belge ve sayfa dosyası aynı kalır.
// - Metin: satır satır taranır, bulunan bölüm "[TC]" gibi tür adıyla değişir.
// - Görüntü: sunucudaki yerel OCR (tesseract.js, Türkçe dil verisi paketten; internet gerekmez) satır ve kelime
//   kutularını verir; kişisel bilgi taşıyan kutular siyahla kapatılır ve kopya gri tonlu PNG olarak gönderilir.
//   OCR çalışmazsa ya da sayfada konum bulunamazsa belge gönderilmez (maskelenemedi).
// Bulunan türler: tc (11 hane + sağlama; etiketli 11 hane de), telefon, eposta, iban, kisi_adi, kisi_adresi.
// Firma unvanı, VKN (10 hane) ve firma adresi fatura için gereklidir, kalır. TC'nin göründüğü blokta (şahıs şirketi
// ya da gerçek kişi alıcı/satıcı; eczane de) firma unvanı taşımayan ad satırı ve açık adres maskelenir; yalnız kişi
// adı görünen blokta adres, blokta firma yoksa maskelenir. Eczane unvanına bitişik ad satırı eczacının adıdır.
// Görüntüde OCR satırları önce sütunlara bölünür (sutunlaraBol): yan sütundaki Fatura No / tarih bloğa karışmaz.
const zlib = require('node:zlib');
const path = require('node:path');

const TUR_ETIKETI = { tc: '[TC]', telefon: '[TELEFON]', eposta: '[E-POSTA]', iban: '[IBAN]', kisi_adi: '[KISI]', kisi_adresi: '[ADRES]' };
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
  for (const m of metin.matchAll(ON_BIR_HANE)) if (tcEtiketli || tcGecerli(m[0])) ekle('tc', m.index, m.index + m[0].length);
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
    if (ic || (vknDegeri && /^\d{10}$/.test(m[0]))) continue;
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

// Satır listesinde bulgular. satirlar: [{ metin, bolge?, x?, genislik? }] (bolge: aynı paragraf/sütun kimliği).
// Döner: her satır için bulgu listesi.
function satirlariTara(satirlar, { adlar = null } = {}) {
  const sonuc = satirlar.map((s) => [...satirBulgulari(s.metin), ...kayitliAdlar(s.metin, adlar)]);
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
  // Kişi bloğu: TC ya da kişi adı görünen satırın bloğu. Blok aynı sütunda, arada boşluk olmadan yukarı/aşağı
  // ilerler; tablo başlığında, firma VKN satırında (10 hane) ve boşlukta durur, yukarıda firma unvanını alıp durur.
  // Böylece yan sütun (Fatura No, tarih, senaryo) ve üstteki satıcı bilgileri bloğa girmez.
  const tabloBasligi = (t) => t.tablo === true || (katla(t.metin).match(new RegExp(TABLO_BASLIGI.source, 'g')) || []).length >= 2;
  const konumlu = satirlar.length > 0 && satirlar.every((t) => [t.x, t.y, t.genislik, t.yukseklik].every(Number.isFinite));
  const orta = (t) => t.y + t.yukseklik / 2;
  const yukseklikler = konumlu ? satirlar.map((t) => t.yukseklik).sort((a, b) => a - b) : [];
  const h = Math.max(1, yukseklikler[Math.floor(yukseklikler.length / 2)] || 1);
  // Bir sonraki satır (yon: -1 yukarı, 1 aşağı); yoksa -1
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
  const blok = (i) => {
    const liste = [i];
    for (const yon of [-1, 1]) {
      if (yon < 0 && firmaMi(satirlar[i].metin)) continue;
      for (let j = komsu(i, yon), adim = 0; j >= 0 && adim < 7; j = komsu(j, yon), adim++) {
        const t = satirlar[j];
        if (tabloBasligi(t) || vknSatiri(t.metin) || liste.includes(j)) break;
        if (yon > 0 && firmaMi(t.metin)) break;
        liste.push(j);
        if (yon < 0 && firmaMi(t.metin)) break;
      }
    }
    return liste.sort((a, b) => (konumlu ? orta(satirlar[a]) - orta(satirlar[b]) : a - b));
  };
  const adEkle = (j) => {
    const metin = satirlar[j].metin;
    const etiket = AD_ETIKETI.exec(katla(metin));
    const govde = etiket ? metin.slice(etiket[0].length) : metin;
    if (!adaBenzer(govde)) return false;
    sonuc[j].push({ tur: 'kisi_adi', bas: etiket ? etiket[0].length : 0, son: metin.length });
    return true;
  };
  // Eczane unvanının hemen altındaki/üstündeki ad satırı eczacının adıdır ("DENEME ECZANESİ" / "AYŞE ÖRNEK")
  satirlar.forEach((s, i) => {
    if (!/ECZANE/.test(katla(s.metin))) return;
    for (const yon of [1, -1]) {
      const j = komsu(i, yon);
      if (j >= 0 && !tabloBasligi(satirlar[j])) adEkle(j);
    }
  });
  const capalar = sonuc.map((liste) => liste.some((b) => b.tur === 'tc' || b.tur === 'kisi_adi'));
  satirlar.forEach((s, i) => {
    if (!capalar[i]) return;
    const satirlarBlok = blok(i);
    // Gerçek kişi kimliği (TC) görünen blok kişinindir: eczane gibi şahıs işletmesinde de açık adres maskelenir
    const tcVar = satirlarBlok.some((j) => sonuc[j].some((b) => b.tur === 'tc'));
    const firmaVar = satirlarBlok.some((j) => firmaMi(satirlar[j].metin));
    let oncekiAdres = false;
    for (const j of satirlarBlok) {
      const metin = satirlar[j].metin;
      const adres = (tcVar || !firmaVar) && (adresMi(metin) || (oncekiAdres && IL_ILCE.test(metin.trim())));
      if (!adEkle(j) && adres) tumSatir(j, 'kisi_adresi');
      oncekiAdres = adres;
    }
  });
  return sonuc.map((liste) => liste
    .filter((b, k) => liste.findIndex((c) => c.tur === b.tur && c.bas === b.bas && c.son === b.son) === k)
    .sort((a, b) => a.bas - b.bas));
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

// Karekod verisi (qrCoz çıktısı): kimlik alanındaki TC çıkarılır, metin alanları maskelenir.
function qrMaskele(qr, secenek = {}) {
  if (!qr) return { qr: null, turler: [] };
  const turler = new Set();
  const yeni = {};
  for (const [alan, deger] of Object.entries(qr)) {
    if (typeof deger !== 'string') {
      yeni[alan] = deger;
      continue;
    }
    if (/vkn/.test(alan) && tcGecerli(deger.trim())) {
      yeni[alan] = null;
      turler.add('tc');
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

// Bir satırın bulgularını kelime kutularına çevirir; kelime yoksa satır kutusu kapatılır
function satirKutulari(satir, bulgular) {
  if (!bulgular.length) return [];
  const kelimeler = Array.isArray(satir.kelimeler) ? satir.kelimeler : [];
  const kutular = [];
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
    if (eslesen.length) kutular.push(...eslesen);
    else kutular.push(satir);
  }
  return kutular;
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

// Gönderilecek sayfaları maskeler. gorseller: [{ tur, veri }]; ocr: test için yerine geçen OCR işlevi.
// Döner: { gorseller: [{ tur: 'image/png', veri, maskeli: true }], turler } ya da MaskeHatasi fırlatır.
async function gorselleriMaskele(gorseller, { ocr = null, adlar = null } = {}) {
  if (!Array.isArray(gorseller) || !gorseller.length) throw new MaskeHatasi('konum_yok', NEDEN_METNI.konum_yok);
  let isci = null;
  const turler = new Set();
  const cikti = [];
  try {
    for (const g of gorseller) {
      let okuma;
      try {
        if (ocr) okuma = await ocr(g.veri, g.tur);
        else {
          isci ??= await ocrIscisi();
          okuma = await yerelSayfaOcr(g.veri, isci);
        }
      } catch {
        throw new MaskeHatasi('ocr_calismadi', NEDEN_METNI.ocr_calismadi);
      }
      const satirlar = sutunlaraBol((okuma?.satirlar || []).filter((s) => s && typeof s.metin === 'string' && [s.x, s.y, s.genislik, s.yukseklik].every(Number.isFinite)));
      const yaziHarfi = satirlar.reduce((t, s) => t + s.metin.replace(/[^\p{L}\p{N}]/gu, '').length, 0);
      if (satirlar.length < 2 || yaziHarfi < 15) throw new MaskeHatasi('konum_yok', NEDEN_METNI.konum_yok);
      let resim;
      try {
        resim = pngCoz(okuma.png);
      } catch {
        throw new MaskeHatasi('goruntu_cozulemedi', NEDEN_METNI.goruntu_cozulemedi);
      }
      const bulgular = satirlariTara(satirlar, { adlar });
      const kutular = [];
      satirlar.forEach((s, i) => {
        bulgular[i].forEach((b) => turler.add(b.tur));
        kutular.push(...satirKutulari(s, bulgular[i]));
      });
      const kopya = kucult(karart(resim, kutular));
      cikti.push({ tur: 'image/png', veri: griPngYaz(kopya), maskeli: true });
    }
  } finally {
    if (isci) await isci.terminate().catch(() => {});
  }
  return { gorseller: cikti, turler: TURLER.filter((t) => turler.has(t)) };
}

module.exports = {
  TURLER, tcGecerli, satirBulgulari, satirlariTara, metniMaskele, qrMaskele, gorselleriMaskele, MaskeHatasi, NEDEN_METNI,
  pngCoz, griPngYaz, karart, kucult, yerelSayfaOcr, sutunlaraBol
};
