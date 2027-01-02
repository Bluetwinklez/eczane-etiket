// Faturanın ödeme şekli: peşin / vadeli / haftalık / belirsiz. Saf işlevler; veritabanına dokunmaz.
// Sıra: UBL (e-fatura ödeme bilgisi) > okunan metin (OCR) > faturada yazan vade > tedarikçi varsayılanı > belirsiz.
// Tespitin dayanağı kısa bir etiketle döner ("UBL ödeme koşulu", "Metinde '60 gün vadeli'") ve onay ekranında gösterilir.

const ODEME_SEKILLERI = ['pesin', 'vadeli', 'haftalik', 'belirsiz'];
const KAYNAKLAR = ['ubl', 'ocr', 'tedarikci_varsayilan', 'kullanici'];
const ODEME_SEKLI_ADI = { pesin: 'Peşin', vadeli: 'Vadeli', haftalik: 'Haftalık', belirsiz: 'Belirsiz' };
const KAYNAK_ADI = { ubl: 'e-Fatura', ocr: 'Okunan metin', tedarikci_varsayilan: 'Tedarikçi varsayılanı', kullanici: 'Elle seçildi' };
const HAFTA_GUNLERI = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const EN_UZUN_VADE_GUN = 365;

const GUN_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
function gecerliGun(g) {
  const m = GUN_RE.exec(String(g ?? ''));
  if (!m) return false;
  const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return t.getUTCFullYear() === +m[1] && t.getUTCMonth() === +m[2] - 1 && t.getUTCDate() === +m[3];
}

// Takvim günü ekler (UTC; saat dilimi ve yaz saati kaymaz). Ay sonu ve artık yıl Date ile doğru taşınır.
function gunEkle(gun, n) {
  if (!gecerliGun(gun) || !Number.isInteger(n)) return null;
  const t = new Date(`${gun}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

function aySonu(gun) {
  if (!gecerliGun(gun)) return null;
  const [y, m] = gun.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

// ISO hafta günü: 1 Pazartesi ... 7 Pazar
function haftaGunu(gun) {
  if (!gecerliGun(gun)) return null;
  const d = new Date(`${gun}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

const haftaGunuGecerli = (g) => Number.isInteger(g) && g >= 1 && g <= 7;

// Haftalık ödemeli depoda vade: fatura gününden SONRAKİ ilk ödeme günü (aynı gün kesilen fatura bir sonraki haftaya kalır).
// Ödeme günü bilinmiyorsa fatura günü + 7.
function haftalikVade(tarih, odemeGunu) {
  if (!gecerliGun(tarih)) return null;
  if (!haftaGunuGecerli(odemeGunu)) return gunEkle(tarih, 7);
  const fark = (odemeGunu - haftaGunu(tarih) + 7) % 7 || 7;
  return gunEkle(tarih, fark);
}

// Haftanın pazartesisi (takvim kovaları için)
function haftaBasi(gun) {
  const hg = haftaGunu(gun);
  return hg === null ? null : gunEkle(gun, 1 - hg);
}

function vadeGunuGecerli(n) {
  return Number.isInteger(n) && n >= 0 && n <= EN_UZUN_VADE_GUN;
}

// Tedarikçinin varsayılanına göre vade (mal kabul, elle cari hareket ve cariye işlemede ortak kural)
function tedarikciVadesi(tarih, tedarikci, varsayilanGun = 30) {
  if (!gecerliGun(tarih)) return null;
  const t = tedarikci || {};
  if (t.varsayilan_odeme_sekli === 'pesin') return tarih;
  if (t.varsayilan_odeme_sekli === 'haftalik') return haftalikVade(tarih, Number(t.haftalik_odeme_gunu));
  const gun = Number(t.vade_gun ?? varsayilanGun);
  return gunEkle(tarih, vadeGunuGecerli(gun) ? gun : varsayilanGun);
}

// ---- Metin katlama: tr-TR küçük harf, sonra Türkçe harfler ASCII'ye (OCR "PESIN" / "PEŞİN" farkı kapanır). Uzunluk korunur.
const ASCII = { ş: 's', ç: 'c', ğ: 'g', ö: 'o', ü: 'u', ı: 'i', â: 'a', î: 'i', û: 'u' };
function katla(metin) {
  const kucuk = String(metin ?? '').toLocaleLowerCase('tr-TR');
  return kucuk.replace(/[şçğöüıâîû]/g, (h) => ASCII[h]);
}

const GUN_ADLARI = [['pazartesi', 1], ['sali', 2], ['carsamba', 3], ['persembe', 4], ['cumartesi', 6], ['cuma', 5], ['pazar', 7]];
const GUN_ADI_RE = GUN_ADLARI.map(([a]) => a).join('|');
const gunAdiNo = (a) => (GUN_ADLARI.find(([ad]) => ad === a) || [])[1] || null;

function tarihMetniCoz(m) {
  const p = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/.exec(m || '');
  if (!p) return null;
  const yil = p[3].length === 2 ? 2000 + Number(p[3]) : Number(p[3]);
  const g = `${yil}-${p[2].padStart(2, '0')}-${p[1].padStart(2, '0')}`;
  return gecerliGun(g) ? g : null;
}

// Özgün metinden eşleşen parçayı kısaltıp dayanak etiketi yapar
function parca(orijinal, katli, eslesme) {
  const ham = orijinal.length === katli.length ? orijinal.slice(eslesme.index, eslesme.index + eslesme[0].length) : eslesme[0];
  const temiz = ham.replace(/\s+/g, ' ').trim();
  return temiz.length > 40 ? temiz.slice(0, 39) + '…' : temiz;
}

// "Ödeme şekli: ..." etiketinin değerini yorumlar
function etiketDegeri(deger) {
  const d = deger.trim();
  const m = /(\d{1,3})\s*gun/.exec(d);
  if (m) {
    const n = Number(m[1]);
    if (n === 0) return { odeme_sekli: 'pesin' };
    if (vadeGunuGecerli(n)) return { odeme_sekli: 'vadeli', gun: n };
  }
  if (/haftalik|her\s*hafta/.test(d)) {
    const g = new RegExp(`(${GUN_ADI_RE})`).exec(d);
    return { odeme_sekli: 'haftalik', ...(g ? { hafta_gunu: gunAdiNo(g[1]) } : {}) };
  }
  if (/^(?:pesin|nakit|nakden|kredi\s*kart|banka\s*kart|k\.?\s?k\b|pos\b)/.test(d)) {
    return { odeme_sekli: 'pesin', arac: /kart|k\.?\s?k|pos/.test(d) ? 'kredi_karti' : 'nakit' };
  }
  if (/^(?:vadeli|acik\s*hesap|cari\s*hesap|cek\b|senet\b|ay\s*sonu)/.test(d)) return { odeme_sekli: 'vadeli', ...(/ay\s*sonu/.test(d) ? { ay_sonu: true } : {}) };
  return null;
}

// Okunan metinden (OCR, fatura notu) ödeme şeklini çıkarır. Bulamazsa null.
// tarih: fatura günü; biliniyorsa birden çok "Vade Tarihi" arasından bu günden öncekiler (eski borç hatırlatması) sayılmaz.
function metindenOdemeSekli(metin, toplam = null, tarih = null) {
  const orijinal = String(metin ?? '').slice(0, 200000);
  if (!orijinal.trim()) return null;
  const k = katla(orijinal);
  const sonuc = (bilgi, m, onEk = 'Metinde') => ({ ...bilgi, dayanak: `${onEk} '${parca(orijinal, k, m)}'` });
  let m;

  // 0. Depo fişleri: alt toplamda "Ortalama Vade 18.03.2027" (fatura geneli) ya da kalem altında
  //    "Vade = 18.03.2027 | 2.494,05" (satır vadesi + tutar). OCR'de '=' ve '|' kaybolabilir. Ortalama vade önce gelir.
  //    Fotoğraf OCR'ında ayırıcı boşluk ya da '-' okunabilir ("Vade - 18 03 2027"); yılı bozuk tarih vade sayılmaz.
  const TARIH = '(\\d{1,2}(?:\\s?[./-]\\s?|\\s)\\d{1,2}(?:\\s?[./-]\\s?|\\s)(?:\\d{4}|\\d{2}))(?!\\d)';
  const vadeCoz = (x) => {
    const g = tarihMetniCoz(x.replace(/\s*([./-])\s*/g, '$1').replace(/\s+/g, '.'));
    return g && g >= '2000-01-01' && g <= '2099-12-31' ? g : null;
  };
  const vadeEslesmeleri = [...k.matchAll(new RegExp(`\\bvade\\s*[:=\\-|]?\\s*${TARIH}(?:\\s*\\|?\\s*(\\d[\\d.]*,\\d{2})(?!\\d))?`, 'g'))];
  const satirlar = vadeEslesmeleri.map((x) => ({ x, vade: vadeCoz(x[1]), tutar: x[2] })).filter((s) => s.vade);
  // Tek ödemede satır vadesinin tutarı fatura toplamına eşittir; o zaman ortalama vade aynı gün olmalıdır, farklıysa yanlış okunmuştur
  const odenen = satirlar.find((s) => s.tutar && Math.round(Number(s.tutar.replace(/\./g, '').replace(',', '.')) * 100) === Math.round(Number(toplam) * 100));
  if (Number(toplam) > 0 && odenen && satirlar.every((s) => s.vade === odenen.vade || /ortalama\s*$/.test(k.slice(Math.max(0, s.x.index - 12), s.x.index)))) {
    return sonuc({ odeme_sekli: 'vadeli', vade: odenen.vade }, odenen.x);
  }
  m = new RegExp(`ortalama\\s*vade(?:\\s*tarihi)?\\s*[:=\\-|]?\\s*${TARIH}`).exec(k);
  if (m) {
    const vade = vadeCoz(m[1]);
    if (vade) return sonuc({ odeme_sekli: 'vadeli', vade }, m);
  }
  if (satirlar.length) {
    const enGec = satirlar.reduce((a, b) => (b.vade > a.vade ? b : a));
    const r = sonuc({ odeme_sekli: 'vadeli', vade: enGec.vade }, enGec.x);
    return satirlar.length > 1 ? { ...r, vadeler: satirlar.map((s) => s.vade), dayanak: `${r.dayanak} (${satirlar.length} satır vadesinin en geçi)` } : r;
  }
  // Vade etiketi ve geçerli gün/ay var, yalnız yıl OCR'da bozuk ("18 03 7027"): vadeli; tarih başlıktaki (düzeltilmiş) vadeden
  const yiliBozuk = vadeEslesmeleri.find((x) => {
    const p = x[1].replace(/\s*([./-])\s*/g, '$1').split(/[./\s-]+/);
    return p.length === 3 && p[2].length === 4 && !vadeCoz(x[1]) && tarihMetniCoz(`${p[0]}.${p[1]}.2028`);
  });
  if (yiliBozuk) return sonuc({ odeme_sekli: 'vadeli' }, yiliBozuk);
  // 1. Açık etiket: "Ödeme şekli: Nakit", "Ödeme koşulu: 60 gün", "Ödeme türü: Açık hesap"
  const etiketRe = /odeme\s*(?:sekli|turu|tipi|kosulu|kosullari|vadesi)\s*[:\-=]?\s*([a-z0-9 .]{2,30})/g;
  while ((m = etiketRe.exec(k))) {
    const bilgi = etiketDegeri(m[1]);
    if (bilgi) return sonuc(bilgi, m);
  }
  // 2. Haftalık ödeme
  m = new RegExp(`haftalik\\s*(?:odeme|odemeli|vade|vadeli)(?:[^a-z0-9]{0,4}(?:gunu)?[^a-z0-9]{0,4}(${GUN_ADI_RE}))?|her\\s*hafta(?:\\s*(${GUN_ADI_RE}))?|haftada\\s*bir\\s*odeme|her\\s*(${GUN_ADI_RE})\\s*(?:gunu\\s*)?(?:odeme|odenir|tahsil)`).exec(k);
  if (m) {
    const yakin = new RegExp(`(${GUN_ADI_RE})`).exec(k.slice(m.index, m.index + m[0].length + 30));
    const ad = m[1] || m[2] || m[3] || (yakin && yakin[1]);
    return sonuc({ odeme_sekli: 'haftalik', ...(ad ? { hafta_gunu: gunAdiNo(ad) } : {}) }, m);
  }
  // 3. "60 gün vadeli", "vade: 45 gün", "30 günlük vade"
  m = /(\d{1,3})\s*gun(?:luk)?\s*vade(?:li)?/.exec(k) || /vade(?:si)?\s*(?:suresi)?\s*[:\-=]?\s*(\d{1,3})\s*gun/.exec(k);
  if (m) {
    const n = Number(m[1]);
    if (n === 0) return sonuc({ odeme_sekli: 'pesin' }, m);
    if (vadeGunuGecerli(n)) return sonuc({ odeme_sekli: 'vadeli', gun: n }, m);
  }
  // 4. Peşin / nakit / kart. "Peşin ödemede %2 iskonto" gibi koşul cümleleri peşin sayılmaz.
  m = /\bpesin\b(?!\s*(?:odemede|odenmesi|odendiginde|odenirse|iskonto|indirim|fiyat))|\bnakden\b|\bnakit\s*(?:olarak|odeme(?!de)|odenmistir|tahsil)|\bkredi\s*karti\s*(?:ile|odeme)|\bbanka\s*karti\s*(?:ile|odeme)|\bpos\s*ile\b|\btahsil\s*edilmistir\b|\bkapali\s*fatura\b/.exec(k);
  if (m) return sonuc({ odeme_sekli: 'pesin', arac: /kart|pos/.test(m[0]) ? 'kredi_karti' : 'nakit' }, m);
  // Termal fişin ödeme satırı: etiketin ardından yalnız yazılı tutar gelir.
  m = /^(?:nakit|kredi\s+karti)\s*[:=]?\s*\d[\d.,]*[.,]\d{2}\s*(?:tl|try|₺)?\s*$/m.exec(k);
  if (m) return sonuc({ odeme_sekli: 'pesin', arac: /kart/.test(m[0]) ? 'kredi_karti' : 'nakit' }, m);
  // 5. Vadeli: "vadeli", "ay sonu ödeme", "vade tarihi: 12.03.2025"
  //    Taksitli belgede birden çok gün yazar: ilk ödeme kaçmasın diye en erkeni alınır.
  const etiketli = [...k.matchAll(/(ortalama\s*)?(?:vade\s*tarihi|son\s*odeme\s*tarihi)\s*[:\-=]?\s*(\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d{2}))\b/g)]
    .map((x) => ({ x, vade: x[1] ? null : tarihMetniCoz(x[2]) })).filter((s) => s.vade);
  const makul = gecerliGun(tarih) ? etiketli.filter((s) => s.vade >= tarih && s.vade <= gunEkle(tarih, 731)) : etiketli;
  if (etiketli.length) {
    const ilk = (makul.length ? makul : etiketli.slice(0, 1)).reduce((a, b) => (b.vade < a.vade ? b : a));
    const vadeler = [...new Set(makul.map((s) => s.vade))];
    // Bir taksidin tarihi okunamadıysa sonrakinin günü yazılmaz: borç geç görünürdü
    const taksit = (desen) => (k.match(desen) || []).length;
    const eksik = taksit(/taksit\s*(?:vade|son\s*odeme)\s*tarihi\s*[:\-=]?\s*\S?\d/g) > taksit(/taksit\s*(?:vade|son\s*odeme)\s*tarihi\s*[:\-=]?\s*\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d{2})\b/g);
    if (eksik) return sonuc({ odeme_sekli: 'vadeli' }, ilk.x);
    if (vadeler.length > 1) return { odeme_sekli: 'vadeli', vade: ilk.vade, vadeler, dayanak: `Faturada ${vadeler.length} ödeme günü yazıyor; en erkeni alındı` };
    return sonuc({ odeme_sekli: 'vadeli', vade: ilk.vade }, ilk.x);
  }
  m = /\bay\s*sonu\s*(?:odeme|odemeli|vade|vadeli)?\b/.exec(k);
  if (m && /odeme|vade/.test(k.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30))) return sonuc({ odeme_sekli: 'vadeli', ay_sonu: true }, m);
  m = /\bvadeli\b/.exec(k);
  if (m) return sonuc({ odeme_sekli: 'vadeli' }, m);
  return null;
}

// UN/ECE 4461 ödeme aracı kodları (e-Fatura PaymentMeansCode)
const NAKIT_KODLARI = new Set(['10']);
const KART_KODLARI = new Set(['48', '54', '55']);
const ODEME_ARACI_ADI = { 10: 'nakit', 48: 'kart', 54: 'kredi kartı', 55: 'banka kartı', 20: 'çek', 42: 'banka hesabı', 30: 'havale', 1: 'belirtilmemiş' };

// e-Fatura ödeme bilgisi: { kodlar: [], vade, notlar: [{ metin, yer }], ceza }
function ubldenOdemeSekli(odeme, tarih = null) {
  if (!odeme || typeof odeme !== 'object') return null;
  const notlar = Array.isArray(odeme.notlar) ? odeme.notlar.filter((n) => n && typeof n.metin === 'string' && n.metin.trim()) : [];
  // Ödeme koşulu notu ve fatura notu metin kurallarıyla okunur
  for (const n of notlar) {
    const r = metindenOdemeSekli(n.metin, null, tarih);
    if (r) return { ...r, dayanak: r.dayanak.replace(/^Metinde/, n.yer === 'fatura_notu' ? 'UBL fatura notunda' : 'UBL ödeme koşulunda') };
  }
  const kodlar = (Array.isArray(odeme.kodlar) ? odeme.kodlar : []).map((x) => String(x ?? '').trim()).filter(Boolean);
  const vade = gecerliGun(odeme.vade) ? odeme.vade : null;
  if (vade && (!gecerliGun(tarih) || vade > tarih)) return { odeme_sekli: 'vadeli', vade, dayanak: 'UBL son ödeme tarihi' };
  const nakit = kodlar.find((x) => NAKIT_KODLARI.has(x));
  const kart = kodlar.find((x) => KART_KODLARI.has(x));
  if (nakit || kart) {
    const kod = nakit || kart;
    return { odeme_sekli: 'pesin', arac: kart && !nakit ? 'kredi_karti' : 'nakit', ...(vade ? { vade } : {}), dayanak: `UBL ödeme şekli: ${ODEME_ARACI_ADI[kod]} (kod ${kod})` };
  }
  if (vade) return { odeme_sekli: 'pesin', vade, dayanak: 'UBL son ödeme tarihi fatura günüyle aynı' };
  const ceza = Number(odeme.ceza);
  if (Number.isFinite(ceza) && ceza > 0) return { odeme_sekli: 'vadeli', dayanak: `UBL ödeme koşulu: gecikme faizi %${ceza}` };
  return null;
}

// Tek giriş noktası. girdi: { ubl, metin, tarih, belge_vadesi, tedarikci: { varsayilan_odeme_sekli, vade_gun, haftalik_odeme_gunu } }
// Dönüş: { odeme_sekli, kaynak, dayanak, vade_tarihi, arac }
// kullanici_vadesi: kullanıcının elle yazdığı vade (her şeyden önce gelir). Metinde açık vade tarihi (ortalama vade, satır vadesi)
// bulunduysa başlıktan okunan vadeden önce gelir.
function odemeSekliBelirle({ ubl = null, metin = null, tarih = null, belge_vadesi: belgeVadesi = null, kullanici_vadesi: kullaniciVadesi = null, tedarikci = null, toplam = null } = {}) {
  const fTarih = gecerliGun(tarih) ? tarih : null;
  const belgeVade = gecerliGun(belgeVadesi) ? belgeVadesi : null;
  const ted = tedarikci || {};
  let bulgu = null;
  let kaynak = null;
  const u = ubldenOdemeSekli(ubl, fTarih);
  if (u) [bulgu, kaynak] = [u, 'ubl'];
  if (!bulgu) {
    const t = metindenOdemeSekli(metin, toplam, fTarih);
    if (t) [bulgu, kaynak] = [t, 'ocr'];
  }
  // Tedarikçi kartında seçilmiş "haftalık", yalnız bir vade tarihi yazmasından önce gelir; yazan vade korunur
  if (!bulgu && ted.varsayilan_odeme_sekli !== 'haftalik' && belgeVade && (!fTarih || belgeVade > fTarih)) {
    [bulgu, kaynak] = [{ odeme_sekli: 'vadeli', dayanak: 'Faturada vade tarihi yazıyor' }, 'ocr'];
  }
  if (!bulgu && ODEME_SEKILLERI.includes(ted.varsayilan_odeme_sekli) && ted.varsayilan_odeme_sekli !== 'belirsiz') {
    const ek = ted.varsayilan_odeme_sekli === 'vadeli' && vadeGunuGecerli(Number(ted.vade_gun)) ? `, ${Number(ted.vade_gun)} gün`
      : ted.varsayilan_odeme_sekli === 'haftalik' && haftaGunuGecerli(Number(ted.haftalik_odeme_gunu)) ? `, ${HAFTA_GUNLERI[Number(ted.haftalik_odeme_gunu)]}` : '';
    [bulgu, kaynak] = [{ odeme_sekli: ted.varsayilan_odeme_sekli, dayanak: `Tedarikçi varsayılanı (${ODEME_SEKLI_ADI[ted.varsayilan_odeme_sekli]}${ek})` }, 'tedarikci_varsayilan'];
  }
  if (!bulgu) return { odeme_sekli: 'belirsiz', kaynak: null, dayanak: null, vade_tarihi: gecerliGun(kullaniciVadesi) ? kullaniciVadesi : belgeVade, arac: null };

  // Vade: belgede yazan tarih korunur; yoksa bulgudaki tarih / gün / kural uygulanır.
  const elle = gecerliGun(kullaniciVadesi) ? kullaniciVadesi : null;
  // Metindeki vade fatura gününden önce ya da iki yıldan uzaksa (OCR bozukluğu) başlıktaki vade önce gelir
  const ocrVade = kaynak === 'ocr' && bulgu.vade && (!fTarih || (bulgu.vade >= fTarih && bulgu.vade <= gunEkle(fTarih, 731))) ? bulgu.vade : null;
  // Taksitli fişte okuyucu ilk ödeme gününü yazar; aynı satırlardan bulunan en geç gün onun yerine geçmez
  const taksitVadesi = ocrVade && belgeVade && belgeVade < ocrVade && bulgu.vadeler?.includes(belgeVade) ? belgeVade : null;
  if (taksitVadesi) bulgu.dayanak = `Faturada ${bulgu.vadeler.length} ödeme günü yazıyor; en erkeni alındı`;
  let vade = elle || taksitVadesi || ocrVade || belgeVade || bulgu.vade || null;
  if (!vade && fTarih) {
    if (bulgu.odeme_sekli === 'pesin') vade = fTarih;
    else if (bulgu.odeme_sekli === 'haftalik') {
      const g = haftaGunuGecerli(bulgu.hafta_gunu) ? bulgu.hafta_gunu : Number(ted.haftalik_odeme_gunu);
      vade = haftalikVade(fTarih, g);
    } else if (bulgu.gun !== undefined) vade = gunEkle(fTarih, bulgu.gun);
    else if (bulgu.ay_sonu) vade = aySonu(fTarih);
    else if (vadeGunuGecerli(Number(ted.vade_gun ?? NaN))) vade = gunEkle(fTarih, Number(ted.vade_gun));
  }
  return { odeme_sekli: bulgu.odeme_sekli, kaynak, dayanak: bulgu.dayanak.slice(0, 120), vade_tarihi: vade, arac: bulgu.arac || null, vade_belgede: Boolean(vade && vade === (taksitVadesi || ocrVade || bulgu.vade)) };
}

module.exports = {
  ODEME_SEKILLERI, KAYNAKLAR, ODEME_SEKLI_ADI, KAYNAK_ADI, HAFTA_GUNLERI,
  gecerliGun, gunEkle, aySonu, haftaGunu, haftaBasi, haftalikVade, haftaGunuGecerli, vadeGunuGecerli, tedarikciVadesi,
  katla, metindenOdemeSekli, ubldenOdemeSekli, odemeSekliBelirle
};
