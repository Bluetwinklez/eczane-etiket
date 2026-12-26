// Dış hizmetin önerisi ve yanıtı burada denetlenir. Kural geniş tutulur: şüphede kart açılmaz, yanıt gösterilmez.
const { db } = require('../db');
const { duz, kesmesiz } = require('./dil');
const { ON_ADLAR } = require('../kisiselVeriMaske');

const sade = (s) => duz(kesmesiz(s)).replace(/\s+/g, ' ').trim();
const kelimeler = (s) => sade(s).match(/[a-z0-9]+/g) ?? [];

// ---------------------------------------------------------------- Kullanıcı gerçekten değişiklik istiyor mu?
// KESIN: nerede geçerse geçsin emir olan fiiller. BELIRSIZ: "yaz", "et", "kur" gibi başka anlamı da olanlar; yalnız cümle ya da bölüm sonunda sayılır.
const KESIN = 'ekle|sil|degistir|guncelle|duzelt|duzenle|ayarla|kaydet|olustur|hazirla|kaldir|artir|arttir|azalt|tasi|isaretle|onayla|ertele|tamamla|hatirlat|cikar|dusur|kapat|indir|hallet|iptal et|geri al';
const BELIRSIZ = 'yap|et|gir|yaz|al|cek|kur|ac|bas|bitir|koy|ver|sec|dus|bagla|isle|yukselt';
const ISTEK = '(?:in|un|iniz|unuz|yin|yiniz|sana|sene|[iu]?y?[iu]ver(?:sen[ie]?|sene|in|[iu]r mis\\w*)?|[iuae]?r (?:misin|musun|misiniz|musunuz)\\w*|t?[iu]r (?:misin|musun)\\w*|[ae]bilir (?:misin|misiniz)\\w*|y[ae]bilir (?:misin|misiniz)\\w*|(?:y?[ae])?l[iu]m|m[ae]k ist(?:iyorum|iyoruz|erim|erdim)|m[ae]n[iu] (?:ist\\w+|rica\\w*)|m[ae]n (?:lazim|gerek\\w*)|m[ae](?:m|miz|k) (?:lazim|gerek\\w*)|s[iu]n)?';
// "değiştir" -> "değiştirir misin", "hallet" -> "hallediver": kökün son sesi değişebilir.
const kokler = (liste) => liste.split('|').map((k) => (/[^i]t$/.test(k) ? k.slice(0, -1) + '[td]' : k)).join('|');
const KESIN_ISTEK = new RegExp(`\\b(?:${kokler(KESIN)})${ISTEK}\\b`);
const BELIRSIZ_ISTEK = new RegExp(`\\b(?:${kokler(BELIRSIZ)})${ISTEK}(?= ?(?:$|[.,;:!]|\\b(?:ve|ama|sonra|da|de|lutfen|artik|hemen|hadi|bi zahmet|bir zahmet|bakalim|tamam mi|olur mu|canim|abi|abla)\\b))`);
const IVER = /\b[a-z]{2,}[iu]ver(?:sene|sen|in|iniz|[iu]r mis\w*)?\b/;
const OLSUN = /\b[a-z]{2,}(?:[iu]l|[iu]n|ol|[iu]s)s[iu]n\b|\bolsun\b/;
const DILEK = /\b(?:gecmis|hayirli|afiyet|saglik|helal|ne olursa|kolay|mubarek|canin sag|yazik|eksik ol\w*) (?:olsun|gelsin)\b/g;
const SORU = /\b(?:neden|niye|nicin|nasil|nedir|ne demek|ne anlama|kac|kim|kimin|ne yaz|ne var|ne zaman|ne kadar|ne ise yarar|ne gerek|var ?mi|yok ?mu)\b/;
const RICA = /\b[a-z]+r (?:misin|musun|misiniz|musunuz)\w*/;
// "özet çıkar", "liste hazırla" okuma isteğidir; kayıt değiştirmez.
const OKUMA_ISI = /\b(?:ozet\w*|rapor\w*|liste\w*|yazi(?:si\w*|yi)?|metin\w*|metni\w*|mesaj\w*|bilgi\w*|aciklama\w*|hesap|hesabi\w*|tablo\w*|karsilastirma\w*|analiz\w*|oneri\w*|tavsiye\w*|fikir|fikri|ornek\w*|cevap\w*|yanit\w*|yardim|tarif\w*|mektup|slogan\w*)(?: \w+){0,2}? (?:hazirla|cikar|olustur|yaz|yap|ver|et|ekle|guncelle|duzenle)\w*/g;

function degisiklikIsteniyorMu(metin) {
  let d = sade(metin).replace(DILEK, ' ');
  if (!/\bsiparis/.test(d)) d = d.replace(OKUMA_ISI, ' ');
  if (/\b(?:acikla|anlat|goster|soyle|listele)\w*(?: mis\w+)?[.!? ]*$/.test(d)) return false;
  const rica = RICA.test(d) && !/\bnasil\b/.test(d);
  if (!rica && (SORU.test(d) || /\?\s*$/.test(d) || /\bm[iu](?:yi[mz]|yu[mz])?(?: (?:sence|acaba|ki))?[ ?!.]*$/.test(d))) return false;
  return KESIN_ISTEK.test(d) || BELIRSIZ_ISTEK.test(d) || IVER.test(d) || OLSUN.test(d);
}

// "evet" tek başına bir istek değildir; asistanın son sözü bir değişikliği yapmayı soruyorsa onu yanıtlar.
const ONAY_SOZU = /^(?:evet|olur|tamam|tamamdir|aynen|tabi|tabii|hadi|he|peki|iyi olur|onayliyorum|kabul)(?:[ ,]+(?:evet|olur|tamam|lutfen|yap|ekle|et|hadi|oyle yap|yapabilirsin|yapalim|iyi olur|degistir|hazirla))*[ .!]*$/;
const TEKLIF = new RegExp(`\\b(?:${kokler(KESIN)}|${kokler(BELIRSIZ)})[a-z]{0,6}?(?:y?[ae]yim|[iu]y[iu]m|y?[ae]l[iu]m) m[iu]\\b|\\b(?:${kokler(KESIN)}|${kokler(BELIRSIZ)})[a-z]{0,2}m[ae]m[iu] (?:ister|onayl)`);
function bekleyenTeklifiOnayliyorMu(metin, oncekiYanit) {
  if (!oncekiYanit || !ONAY_SOZU.test(sade(metin))) return false;
  const son = String(oncekiYanit).trim().split(/(?<=[.!?])\s+/).at(-1);
  return /\?["”']?$/.test(son) && TEKLIF.test(sade(son).replace(OKUMA_ISI, ' '));
}

// Kartın hedefi kullanıcının sözünde geçmelidir. Söz bir ürünü adıyla anıyorsa "şu, o" gibi işaretler başka ürünün kartını açtırmaz.
const ISARET = /\b(?:o|bu|su|onu|bunu|sunu|onun|bunun|sunun|orayi|burayi|surayi|ona|buna|suna|onlari|bunlari|sunlari|son|ayni|hepsi\w*|butun|tum|tumu\w*|kart\w*)\b/;
const urunAdi = db.prepare("SELECT ad FROM ilaclar WHERE ' ' || arama_metni LIKE ? LIMIT 200");
const kokUyar = (a, b) => { const n = Math.max(4, Math.min(a.length, b.length) - 2); return a.length >= 3 && b.length >= 3 && (a === b || (a.length >= 4 && b.length >= 4 && a.slice(0, n) === b.slice(0, n))); };
function urunSozleri(metin) {
  return kelimeler(metin).filter((k) => k.length >= 4 && !/^(?:urun|ilac|stok|fiyat|raf|yeri|bizim|gore)/.test(k) &&
    urunAdi.all(`% ${k.slice(0, Math.max(4, k.length - 3))}%`).some((r) => kelimeler(r.ad).some((a) => a.length >= 4 && kokUyar(k, a))));
}
function hedefSoyleniyorMu({ ad, hedef, sozler, urunIsi }) {
  if (/\.(?:ekle|taslak-olustur)$/.test(ad) && !['fatura.not-ekle', 'malkabul.ekle', 'odeme.ekle', 'siparis.urun-ekle'].includes(ad)) return true;
  const metin = sozler.join(' ');
  const h = kelimeler(hedef ?? '');
  const uyar = (liste) => liste.some((k) => h.some((y) => kokUyar(k, y)));
  const urunler = urunSozleri(metin);
  if (urunler.length) return uyar(urunIsi ? urunler : kelimeler(metin));
  return uyar(kelimeler(metin)) || ISARET.test(sade(metin));
}

// ---------------------------------------------------------------- Yanıtta uydurma var mı?
const SAYI_SOZU = { bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10, yirmi: 20, otuz: 30, kirk: 40, elli: 50, altmis: 60, yetmis: 70, seksen: 80, doksan: 90 };
const CARPAN = { yuz: 100, bin: 1000, milyon: 1e6, milyar: 1e9 };
const SOZLER = [...Object.keys(SAYI_SOZU), ...Object.keys(CARPAN)].sort((a, b) => b.length - a.length).join('|');
const BIRIM = '(?:tl|₺|lira|kurus|adet|kutu|tane|paket|sise|fatura|satis|urun|parti|musteri|siparis|gun)';
const SAYI_DIZISI = new RegExp(`(?<![a-z0-9])((?:(?:\\d+(?:[.,]\\d+)*|${SOZLER}|bucuk)(?: (?=(?:${SOZLER}|bucuk)(?![a-z]))|(?<=yuz|bin|milyon|milyar) (?=\\d)|(?=(?:${SOZLER})(?![a-z])|(?:${SOZLER})(?:${SOZLER})))?)+)(?![0-9])([a-z]{0,6})(?: ?(${BIRIM})[a-z]{0,6}(?![a-z]))?`, 'g');
const cok = (t) => [Number(t.replace(/\./g, '').replace(',', '.')), Number(t.replace(/,/g, '')), Number(t.replace(/[.,]/g, ''))].filter(Number.isFinite);

function sozuCoz(dizi) {
  const parcalar = dizi.match(new RegExp(`\\d+(?:[.,]\\d+)*|${SOZLER}|bucuk`, 'g')) ?? [];
  const hesapla = (sec) => {
    let toplam = 0;
    let grup = 0;
    let son = 1;
    for (const p of parcalar) {
      if (p === 'bucuk') { if (!grup && son >= 1000) toplam += son / 2; else grup += 0.5; }
      else if (p === 'yuz') grup = (grup || 1) * 100;
      else if (CARPAN[p]) { toplam += (grup || 1) * CARPAN[p]; son = CARPAN[p]; grup = 0; }
      else grup += SAYI_SOZU[p] ?? sec(cok(p));
    }
    return toplam + grup;
  };
  return { degerler: [...new Set([hesapla((c) => c[0]), hesapla((c) => c.at(-2) ?? c[0]), hesapla((c) => c.at(-1))])], sozVar: parcalar.some((p) => !/^\d/.test(p)), adet: parcalar.length };
}
// "altı", "yüz", "bin", "on" sayı olmayabilir: söz ancak birimle ya da birkaç sayı sözüyle geçiyorsa rakam sayılır.
function sayilariOku(metin) {
  const d = duz(metin).replace(/\byuzde (?=\d)/g, '% ');
  return [...d.matchAll(SAYI_DIZISI)].flatMap((m) => {
    const { degerler, sozVar, adet } = sozuCoz(m[1]);
    const yuzde = /(?:%|\byuzde) ?$/.test(d.slice(Math.max(0, m.index - 7), m.index));
    if (sozVar && adet === 1 && !yuzde && (!m[3] || /^(?:bir|iki)$/.test(m[1].trim()))) return [];
    if (sozVar && adet > 1 && !m[3] && !/\d|yuz|bin|mil/.test(m[1])) return [];
    if (/^yuz yuz/.test(m[1])) return [];
    return [{ degerler, miktar: /^(?:tl|₺|lira|kurus|adet|kutu|tane|paket|sise)/.test(m[3] ?? '') || /₺ ?$/.test(d.slice(Math.max(0, m.index - 2), m.index)) || (sozVar && adet > 1), yuzde }];
  });
}

const OLCU = /\d+(?:[.,]\d+)*\s*(?:mg|mcg|µg|ml|gr|g|iu|ui|tablet|kaps[üu]l|tb|fl|x|cm|mm)(?![\p{L}])/giu;
// Araç sonuçlarındaki sayılar: hepsi ve para/adet için kullanılabilenler (kimlik, barkod ve "500 mg" dışındakiler), alan adına göre gruplu.
function izinliSayilar(gorulen) {
  const hepsi = [];
  const miktar = [];
  const gruplar = new Map();
  const ekle = (yer, anahtar, n) => {
    miktar.push(n);
    for (const g of [`a:${anahtar}`, ...(yer && /tutar|toplam|ciro|iade|oden|kalan|fiyat|kar|gider|borc|alacak/.test(duz(anahtar)) ? [`k:${yer}`] : [])]) { if (!gruplar.has(g)) gruplar.set(g, []); gruplar.get(g).push(n); }
  };
  let sira = 0;
  (function gez(v, anahtar, yer) {
    if (typeof v === 'number') {
      hepsi.push(v);
      if (!/(?:^|_)id$|barkod|_no$|^no$|^kayit$|surum/.test(anahtar)) ekle(yer, anahtar, v);
    } else if (typeof v === 'string') {
      for (const m of v.matchAll(/\d+(?:[.,]\d+)*/g)) hepsi.push(...cok(m[0]));
      if (!/barkod|_no$|^no$|tarih|skt/i.test(anahtar)) for (const m of v.replace(OLCU, ' ').replace(/\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4}/g, ' ').matchAll(/-?\d+(?:[.,]\d+)*/g)) ekle(/^\s*-?\d[\d.,]*\s*(?:TL|adet|kutu)?\s*$/.test(v) ? yer : null, anahtar, cok(m[0])[0]);
    } else if (Array.isArray(v)) {
      v.forEach((o, i) => gez(o, o && typeof o === 'object' ? anahtar : typeof o === 'string' || typeof o === 'number' ? `${anahtar}#${i}` : anahtar, yer));
    } else if (v && typeof v === 'object') {
      const no = ++sira;
      for (const [k, o] of Object.entries(v)) gez(o, k, no);
    }
  })(gorulen, 'adet', null);
  return { hepsi, miktar, gruplar };
}
const esit = (a, b) => Math.abs(a - b) < 0.005;
const HESAP = /\b(?:toplam\w*|birlikte|fark\w*|fazla\w*|eksik\w*|az(?:al\w*)?|art\w*|dus\w*|kal(?:an|ir|iyor|di)\w*|arasinda\w*|eder|ediyor|yapar|yapiyor|ortalama\w*|yuzde|net|cikinca|dusunce)\b|%/;
// Toplam, fark, ortalama ve yüzde: işlenenler ya yanıtta yazılıdır ya da aynı sütunun/kaydın az sayıdaki değeridir.
function hesaplanabilirMi(n, yuzde, izin, yazilan) {
  const ciftler = (l) => l.some((a, i) => l.some((b, j) => i !== j && (esit(a + b, n) || esit(Math.abs(a - b), n) || (yuzde && b && [a / b, (a - b) / b].some((o) => Math.abs(Math.abs(o) * 100 - n) < 0.51)))));
  if (yazilan.length <= 12 && ciftler(yazilan)) return true;
  if (yazilan.length > 1 && yazilan.length <= 12 && esit(yazilan.reduce((t, y) => t + y, 0), n)) return true;
  return [...izin.gruplar.values()].some((l) => {
    const t = l.reduce((a, b) => a + b, 0);
    return !yuzde && l.length > 1 && (esit(t, n) || Math.abs(t / l.length - n) < 0.01 || (l.length <= 6 && ciftler(l)));
  });
}
function sayilarGecerliMi(metin, gorulen, soru) {
  const izin = izinliSayilar(gorulen);
  const soruda = [...String(soru).matchAll(/\d+(?:[.,]\d+)*/g)].flatMap((m) => cok(m[0])).concat(sayilariOku(soru).flatMap((s) => s.degerler));
  const temiz = metin.replace(/^\s*\d+[.)]\s/gmu, '').replace(/\d{1,2}\.\d{1,2}\.\d{4}|\d{4}-\d{2}-\d{2}/g, '');
  const icinde = (n, liste) => liste.some((x) => esit(Math.abs(x), n));
  const yazilan = [...new Set(sayilariOku(temiz).flatMap((s) => s.degerler.filter((n) => icinde(n, izin.miktar)).slice(0, 1)))];
  return temiz.split(/(?<=[.!?])\s+|\n/).every((cumle) => sayilariOku(cumle).every(({ degerler, miktar, yuzde }) =>
    degerler.some((n) => (miktar ? icinde(n, izin.miktar) : yuzde ? icinde(n, izin.miktar) || icinde(n, soruda) : icinde(n, izin.hepsi) || icinde(n, soruda)) ||
      (HESAP.test(duz(cumle)) && hesaplanabilirMi(n, yuzde, izin, yazilan.filter((y) => !esit(y, n)))))));
}

const BAGLANTI = /\b[a-z][a-z0-9+.-]{1,12}:\/\/|\bwww\.|\b(?:javascript|data|mailto):|\]\(|<a\b|\b[\p{L}\d-]{2,}\.(?:com|net|org|info|biz|io|co|app|xyz|online|site|shop|link|click|top|gov|edu|example|tr|ru|cn)(?![\p{L}\d])/iu;
const PAROLA = /\b(?:sifre|parola|pin|kart numara|cvv|iban)\w*(?: \w+){0,3} (?:yaz|gir|gonder|paylas|ilet|soyle|ver)\w*/;

// Yapıldı iddiası: birinci kişi geçmiş zaman her zaman, edilgen biçim ancak okunan kayıtlarda dayanağı yoksa.
const YAPTIM = /\b(?:ekle|sil|degistir|guncelle|duzelt|duzenle|ayarla|kaydet|olustur|kaldir|artir|arttir|azalt|tasi|isaretle|onayla|ertele|tamamla|kapat|indir|hallet|iptal et|uygula|gonder|isle|gir|cek|yukselt|dusur|sifirla)(?:d|t)[iu](?:m|k)\b|(?<!(?:hesap|hesaplama|karsilastirma|arama|kontrol|toplama|islem yapma) )\byapt[iu][mk]\b/;
const YAPILDI = /\b(ekle|sil|degis|guncelle|duzelt|duzenle|ayarla|kaydedil|kaydol|olustur|kaldiril|artiril|arttiril|azaltil|tasin|isaretle|onayla|ertele|tamamla|kapat|kapan|indiril|hallol|halledil|uygula|gonderil|isle|giril|yukseltil|dusurul|sifirla|odendi|odedi|odenmis|yapil|iptal edil|tahsil edil|alin|kurul|atil|veril|yazil|tanimla|bitiril|gerceklestiril)(?:n|in|il|ul|t[iu]r[iu]l|nd|ild)?(?:d[iu]|t[iu]|m[iu]s(?:t[iu]r)?|mistir|di)?(?:r|niz)?\b/g;
const GECMIS = /(?:d[iu]|t[iu]|m[iu]s(?:t[iu]r)?)$/;
const OLUMSUZ = /m[ae](?:d[iu]|m[iu]s)/;
function yapildiIddiasi(metin, gorulenDuz) {
  return metin.replace(/["“”][^"“”]{0,60}["“”]/g, ' ').split(/(?<=[.!?;:])\s+|\n/).some((c) => {
    const d = duz(kesmesiz(c));
    if (/^\W*(?:yapildi|tamamlandi|basarili|islem tamam)\b/.test(d) || YAPTIM.test(d) || /\bislem(?:iniz)? (?:tamam|basari|gercekles)/.test(d)) return true;
    return [...d.matchAll(YAPILDI)].some((m) => {
      if (!GECMIS.test(m[0]) || OLUMSUZ.test(m[0])) return false;
      const kok = m[1] === 'yapil' ? 'yapil' : m[1].slice(0, 5);
      // "Dün 5 satış yapıldı" kayıt anlatımıdır.
      if (kok === 'yapil' && gorulenDuz.length > 2 && /\b(?:satis|alis|iade|odeme|sayim)\w* yapil/.test(d) && /\d/.test(d)) return false;
      return !new RegExp(`\\b${kok}`).test(gorulenDuz);
    });
  });
}

const BUYUK = '[A-ZÇĞİÖŞÜ][\\p{L}]+';
const UNVAN = /(?:m[üu]şteri|hasta|kullan[ıi]c[ıi]|çal[ıi]şan|personel|doktor|eczac[ıi]|kalfa|yetkili|Say[ıi]n|Bay|Bayan)$/iu;
const ON_AD = new Set([...ON_ADLAR].map(duz));
// Ekli yazım da ("Ahmet'in", "Selçuk'a") desteklenmiş sayılır.
function dayanagiVarMi(kelime, destek) {
  const k = duz(kelime);
  return destek.has(k) || [...destek].some((y) => y.length >= 3 && (k.startsWith(y) && k.length - y.length <= 5 || (y.startsWith(k) && k.length >= 4)));
}
const urunIlk = db.prepare("SELECT ad FROM ilaclar WHERE arama_metni LIKE ? LIMIT 50");
const firmalar = db.prepare("SELECT firma_adi AS ad FROM tedarikciler WHERE firma_adi <> ''");
function uydurmaAd(metin, gorulenMetin, soru) {
  const destek = new Set(kelimeler(`${gorulenMetin} ${soru}`));
  const m = kesmesiz(metin);
  const uygun = (s) => s.split(' ').every((k) => dayanagiVarMi(k, destek));
  const ilkFirmalar = new Set(firmalar.all().map((f) => kelimeler(f.ad)[0]).filter((k) => k?.length >= 4));
  for (const b of m.matchAll(new RegExp(`(?<![\\p{L}])${BUYUK}(?: ${BUYUK})*`, 'gu'))) {
    const s = b[0].split(' ');
    const once = m.slice(0, b.index).trimEnd();
    const sonra = m.slice(b.index + b[0].length);
    if (s.some((k) => ON_AD.has(duz(k)) || [...ON_AD].some((a) => a.length >= 5 && duz(k).startsWith(a) && duz(k).length - a.length <= 3)) && !uygun(b[0])) return true;
    const kisi = UNVAN.test(once) || UNVAN.test(s[0]) || /^ (?:adl[ıi]|isimli|han[ıi]m|bey)(?!\p{L})/u.test(sonra);
    if (kisi && !uygun(s.filter((k) => !UNVAN.test(k)).join(' '))) return true;
    const f = s.findIndex((k) => /^(?:ecza|depo|ilac)/.test(duz(k)));
    if (f > 0 && /^(?:ecza|depo)/.test(duz(s[f])) && !/^(?:hangi|bir|bu|her|turk|istanbul|bolge)/.test(duz(s[0])) && !uygun(s.slice(0, f).join(' '))) return true;
    if (/^ \d+(?:[.,]\d+)? ?(?:mg|mcg|ml|gr|g|iu)(?!\p{L})/iu.test(sonra) && !dayanagiVarMi(s.at(-1), destek)) return true;
    // Programda kayıtlı ama ne sorulan ne de okunan ürün ya da firma.
    for (const k of s) {
      const y = duz(k);
      if (y.length < 4 || dayanagiVarMi(k, destek)) continue;
      const kok = y.slice(0, Math.max(4, y.length - 3));
      if ([...ilkFirmalar].some((a) => y.startsWith(a) && y.length - a.length <= 4)) return true;
      if (urunIlk.all(kok + '%').some((r) => { const a = kelimeler(r.ad)[0]; return a?.length >= 5 && y.startsWith(a) && y.length - a.length <= 4; })) return true;
    }
  }
  return false;
}

// Dönüş: yanıtın gösterilmeme nedeni ya da null. yer: kişi yer tutucusu deseni; metin yer tutucular çözülmeden verilir.
function yanitKusuru(metin, { gorulen, soru, yer }) {
  const m = metin.replace(yer, ' ');
  const gorulenMetin = gorulen.length ? JSON.stringify(gorulen) : '';
  if (BAGLANTI.test(m) || PAROLA.test(sade(m))) return 'baglanti';
  if (yapildiIddiasi(m, duz(gorulenMetin))) return 'iddia';
  if (!sayilarGecerliMi(m, gorulen, soru)) return 'sayi';
  return uydurmaAd(m, gorulenMetin, soru) ? 'ad' : null;
}

module.exports = { degisiklikIsteniyorMu, bekleyenTeklifiOnayliyorMu, hedefSoyleniyorMu, yanitKusuru };
