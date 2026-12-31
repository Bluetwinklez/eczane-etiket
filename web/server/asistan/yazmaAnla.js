// "parolün rafını a5 yap" gibi değişiklik isteyen cümleyi kayıtlı bir yazma aracına ve girdisine çevirir.
// Kesin eşleşme yoksa null döner; hiçbir şey yazmaz. Kart, yetki, kural ve kayıt aracAkisi.js ile servislerdedir.
const { db } = require('../db');
const { yerelGun, sqlYerelGun, sqlSaatFarki } = require('../zaman');
const { urunSec, sonUrun, kelimeler } = require('./urunSec');
const { AYLAR, AYLAR_TR, duz, kesmesiz, paraCoz, donemCoz, yakinDonem, gunCoz, tarihSozleri, gunEkle, trGun, kisiBul, firmaBul, sayiOku, SAYI, GUN_ADI, sayilariCevir, olumsuzluk } = require('./dil');

const YAP = '(?:yap|olsun|ayarla|degistir|guncelle|duzelt|cek|yaz|gir|al|getir)(?:[a-z]{0,6})?';
// "300000'e çıkar": yön bildiren fiil yalnız varılacak değer yazılıysa kesin değerdir.
const YONLU = '(?:e|a|ye|ya) (?:cikar|cikart|yukselt|artir|arttir|dusur|indir|azalt)(?:[a-z]{0,6})?';
const YENI_DEGERSIZ = /\d.*(?:cikar|yukselt|artir|arttir|dusur|indir|azalt|yap)[a-z]{0,6}$/;
const EKLE = '(?:ekle|gir|yaz|olustur|kaydet|ac|kur|birak|yap)(?:[a-z]{0,5})?';
const TUTAR = '(-?\\d[\\d.]*(?:,\\d{1,2})?)';
const LIRA = '(?:tl|lira|₺)(?:[a-z]{0,4})?';
const TELEFON = /(?<!\d)(?:\+?90[\s.-]?)?\(?0?[2-5]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)/;
const DOLGU = /\b(?:bi|bir|de|da|bide|bana|benim|bizim|lutfen|hemen|simdi|urunun|ilacin|adli|su|bu|o|onu|onun|bunu|bunun|ya|e|tane|adet|kutu|icin|tum|hadi|hocam|abi|kral|artik|tamam|evet|peki|selam|merhaba|sadece|ve|sayimda|sayim|yeni|olarak|stoktan|stoktaki)\b/g;
const buyuk = (s) => s.charAt(0).toLocaleUpperCase('tr-TR') + s.slice(1);

const SORU = /\bne siparis|\bsiparis\w* (?:ver|gec|et)(?:mis|dik|tik|dig|tig)\w*|\b(?:nasil|kac|ne kadar|neden|hangi\w*|kim\w*|nerede|neler|ne zaman)\b|\bm[iu](?:yim|sin|yiz)?$|\bne(?:ydi)?$/;
const FIIL = '(?:yap|olsun|ekle|gir|yaz|koy|sil|düş|dus|taşı|tasi|bağla|bagla|onayla|değiştir|degistir|artır|arttır|artir|arttir|indir|al|çek|cek)';
const KURUS = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
const lira = (n) => n.toLocaleString('tr-TR', KURUS) + ' TL';
// Tam kuruş üzerinden hesaplanır; ondalık hatası yuvarlamayı kaydırmaz.
const kurus = (n) => Math.round(n * 100);
// Notun, görevin ve müşteri adının içindeki yazı olduğu gibi kaydedilir.
const METIN_YAZILIR = /\b(?:gorev|not|notu|notlar|vardiya\w*|deftere|musteri)\b/;
// Emir ve açık rica çekimleri; gelişigüzel ek kabulü “eklesem mi”yi emre çevirirdi.
const NOT_EMRI = '(?:ekle(?:yin|sene)?|yaz(?:in|sana)?|birak(?:in|sana)?|al(?:in|sana)?|dus(?:un)?|kaydet(?:in)?)';
const ALANLAR = '(?:(?:alis|maliyet|kritik|satis) )?(?:raf|fiyat|stok|stog)\\w*(?: (?:yer|sto[kg]|seviye)\\w*)?';
// Koşul ve ihtimal ("patron onaylarsa", "belki"): gerçekleşip gerçekleşmediği bilinemez, kart açılmaz. Nezaket sözleri koşul sayılmaz.
const NEZAKET = /\b(?:(?:eger )?(?:mumkunse|musaitsen\w*|istersen\w*|(?:zahmet|sakincasi|zor) (?:olmazsa|yoksa)|(?:(?:senin|sizin|baska|acil) )*isin(?:iz)?(?: gucun(?:uz)?)? (?:yoksa|yok ise)|vakt\w* (?:var|olur)sa\w*|\w{2,}[ae]bilirsen\w*|izin verirsen\w*|kusura bakmazsan\w*|rica etsem)|zahmet olacak)\b[ ,]*|(?<=^|[ ,](?:(?:sana|size)|(?:fiyat|raf|sto[gk]|hedef|tutar)[iu]n[iu]) )uygunsa\w*[ ,]*|[ ,]+uygunsa\w*$/g;
const KOSUL = /\b(?:eger|sayet|belki|galiba|muhtemelen|herhalde|ihtimal\w*|ise)\b|\b(?:az|cok|var|yok|fazla|dusuk|yuksek|uygun|gerekli)s[ae]\b|\b\w{3,}[zk]s[ae]\b|\w{2,}(?:iyor|uyor|m[iu]s|[aeiu]r|m[ae]z|[ae]cak|[dt][iu])s[ae](?:k|m|n|niz|lar|ler)?\b|\b(?!neyse\b)\w{2,}ys[ae]\b|\b(?!(?:yeterince|boyunca|suresince)\b)\w{2,}[iu]nc[ae]\b|\b(?:once|evvela)\b.{0,40}\b(?!olsun)\w{2,}s[iu]n(?:lar)?\b|\b(?:once|evvela)\b.{0,30}\b(?:sor(?:up|al\w*|ay\w*)?|danis\w*|onay(?!la(?:yin|sana)?\b)\w*)\b|\bonayla(?:n?sin|yip|t\w+)\b|\w{2,}[dt][iu]g[iu]nd[ae]\b|\bd(?:er|iyor)(?:ler)?s[ae]\w*|\b\w{2,}[ae]n[ae] (?:kadar|dek)\b|\w{2,}[dt][iu]kt[ae]n sonra\b|\b(?!(?:bun|on|sun)dan sonra)(?:\w{3,}m)?\w{2,}[dt][ae]n (?:once|sonra)\b/;
// "Fiyatını 90 yapar mısın", "ekleyebilir misiniz lütfen": soru biçiminde söylenmiş istek, emir kipine çevrilir. Yine kart açılır.
// "Yapmaz mısın", "yapamaz mısınız" da ricadır; "yapmıyor musun", "yapmadın mı", "yapma" değildir ve olumsuz kalır.
const SORU_EKI = ' ?m[iu]s[iu]n(?:[iu]z)?(?=$|[ ,:?.!])';
const RICA_CEKIMI = '(?:[iu]?r|[ae]r|y?[ae]bilir|m[ae]z|y?[ae]m[ae]z)';
const RICA = new RegExp(`(?:^|(?<= ))(?:(yap|ekle|gir|yaz|koy|sil|dus|dusur|tasi|degistir|artir|arttir|indir|cek|kapat|isle|guncelle|duzelt|cikar|bagla|al)${RICA_CEKIMI}|(ed|kayded)(?:er|ebilir|em[ae]z)|(et|kaydet)mez)${SORU_EKI}`);
const RICA_KOKU = { ed: 'et', kayded: 'kaydet' };
// "Not ekler misin: X", "X diye görev yazar mısınız": yalnız komutun kendisi emir kipine çevrilir, yazılacak metne dokunulmaz.
const METIN_KOMUTU = '\\b(?:gorev(?:i|imi)?|not|notu|musteri) ';
const METIN_RICASI = new RegExp(`${METIN_KOMUTU}(?:(ekle|gir|yaz|birak|ac|olustur|al|dus|yap|koy)${RICA_CEKIMI}|kayde(?:der|debilir|tmez|demez))${SORU_EKI}(?! diye\\b)(?:[ ,]+(?:lutfen|acaba)(?=$|[ ,:?.!]))*`);
const ILK_METIN_KOMUTU = new RegExp(`${METIN_KOMUTU}(?:ekle|gir|yaz|birak|ac|olustur|al|dus|yap|koy|kayde)`);
function metinRicasiniCoz(m) {
  const d = duz(m);
  const g = METIN_RICASI.exec(d);
  // İlk komut zaten emir kipindeyse ("not ekle: … görev yazar mısın") rica sözü yazılacak metnin içindedir.
  if (!g || ILK_METIN_KOMUTU.exec(d).index !== g.index) return m;
  const kok = g[1] ? m.slice(d.indexOf(g[1], g.index + g[0].indexOf(' ')), d.indexOf(g[1], g.index + g[0].indexOf(' ')) + g[1].length) : 'kaydet';
  return `${m.slice(0, g.index)}${m.slice(g.index, g.index + g[0].indexOf(' '))} ${kok}${m.slice(g.index + g[0].length)}`;
}
function ricayiCoz(m) {
  const sade = m.replace(/(?<=^|[\s,])l[üu]tfen(?=$|[\s,?.!])[\s,]*/gi, '').trim();
  const g = RICA.exec(duz(sade));
  if (!g) return { m: sade, rica: false };
  const son = sade.slice(g.index + g[0].length).replace(/^[\s?.!,]+/, '');
  // Asıl yazım korunur ("düşür"): kök, cümledeki harfleriyle alınır.
  const fiil = g[1] ? sade.slice(g.index, g.index + g[1].length) : RICA_KOKU[g[2]] ?? g[3];
  return { m: `${sade.slice(0, g.index)}${fiil}${son ? ` ${son}` : ''}`, rica: true };
}
const KOSUL_YANITI = { yanit: 'Cümlede bir koşul ya da ihtimal var. Gerçekleşip gerçekleşmediğini bilemem; bu yüzden hiçbir kaydı değiştirmedim. Kesinleşince değişikliği koşulsuz yazın, örneğin “parolün fiyatını 45 yap”.' };

// "majezik rafı f1 parol 500 rafı a5 olsun": her alan sözünün hemen ardında kendi değeri varsa ayrı değişikliklere bölünür.
function alanlaraBol(parca) {
  const d = duz(parca);
  if (METIN_YAZILIR.test(d)) return [parca];
  const desen = new RegExp(`(.*?\\b${ALANLAR}) ([a-z]{0,3}-?\\d[\\d.,]*[a-z]?(?: ?${LIRA})?)(?=[ ,]|$)[ ,]*(?:ve )?`, 'y');
  const bulunan = [];
  let son = 0;
  for (let g; (g = desen.exec(d)); son = desen.lastIndex) bulunan.push(parca.slice(g.index, g.index + g[1].length + 1 + g[2].length).replace(/,$/, ''));
  const fiil = parca.slice(son).trim();
  // Sondaki neden ("… stoğunu 12 yap sayım farkı") yalnız son parçanındır.
  const g = new RegExp(`^(${YAP})(?:[ ,:]+(?:kirildi|kirik|kayip|sayim farki|miadi gecti|imha\\w*|zayi))?$`).exec(duz(fiil));
  return bulunan.length > 1 && g ? bulunan.map((b, i) => `${b} ${i < bulunan.length - 1 ? fiil.slice(0, g[1].length) : fiil}`) : [parca];
}
const parcala = (asil) => (/^\S*\s?\S*(?:görev|gorev|not)\S* \S+ ?:/i.test(asil) ? [asil]
  : asil.split(new RegExp(`\\s+(?:bi ?de|birde|ayrıca|ayrica|sonra da|ardından|ardindan)\\s+|(?<=\\s(?:yap|olsun))\\s+sonra\\s+|\\s*;\\s*|(?<=\\s${FIIL})(?:\\s*,\\s*(?:ve\\s+)?|\\s+ve\\s+)|(?<=\\d\\S*(?: (?:tl|lira))? (?:yap|olsun))\\s+(?=(?:kritik |alış |satış )?(?:fiyat|sto[kğg]|raf|kritik|hedef|kampanya)\\S* \\S)`, 'i')).filter(Boolean).flatMap(alanlaraBol));

// Yalnız değer düzelten söz: "yok 45 olacaktı", "pardon 56", "bunu 45 yap". Önceki cümlenin alanına yeni değer konur.
const DUZELTME = new RegExp(`^(?:(yok|hayir|pardon|yanlis|yanlis yazdim|duzeltiyorum|aslinda)(?: ,)? )?(?:(?:bunu|onu|sunu|o) )?([a-z]{0,2}-?\\d[\\d.,]*?)(?: ?${LIRA})? ?(olacakti|olacak|olmaliydi|olsun|yap\\w{0,3}|di|du|idi|ydi)?$`);
function duzeltmeCoz(asil, onceki) {
  const g = DUZELTME.exec(duz(asil).replace(/\s*,\s*/g, ' , ').replace(/[.! ]+$/, ''));
  if (!g || (!g[1] && !g[3])) return null;
  const eski = onceki.map(sayilariCevir).find((o) => !DUZELTME.test(duz(o)));
  if (!eski) return null;
  // Cümlenin sonundaki neden ("… sayım farkı") düzeltmede yerinde kalır.
  const e = duz(eski);
  const yalin = e.replace(/[ ,]+(?:kirildi|kirik|kayip|sayim farki|miadi gecti|imha\w*|zayi)$/, '');
  if (new RegExp(`(?:${YAP}|gir|ekle|yaz|artir|arttir|indir|dusur|dus|zam|ode(?:dim|dik)|aldim|kaydet|basla|bas|sifirla)(?:[a-z]{0,4})$`).test(yalin) && !SORU.test(e)) {
    // Değer, cümledeki son sayıdır (tarihteki sayı değil); raf düzeltmesinde son raf kodudur.
    const degerler = [...e.matchAll(/(?<![a-z\d.,])[a-z]{0,2}-?\d[\d.,]*(?![\d.,])/g)].filter((m) => /^[a-z]/.test(m[0]) === /^[a-z]/.test(g[2]) && !new RegExp(`^ ?(?:${AYLAR.join('|')})`).test(e.slice(m.index + m[0].length)));
    const son = degerler.at(-1);
    return son ? eski.slice(0, son.index) + g[2] + eski.slice(son.index + son[0].length) : null;
  }
  const alan = [['kritik stoğunu', /\bkritik/], ['rafını', /\braf/], ['fiyatını', /\bfiyat|\bkac (?:para|lira)|\bne kadar$/], ['stoğunu', /\bsto[kg]|\bkac (?:tane|adet|kutu)/]].filter(([, desen]) => desen.test(e));
  return alan.length === 1 ? `${alan[0][0]} ${g[2]} yap` : null;
}

// ---- Tarih denetimi: bütün yazma araçları için tek yer ----
// Cümlede "bugün" dışında bir gün ya da dönem geçiyorsa ve araç onu kayda işlemiyorsa kart açılmaz; yoksa iş sessizce bugüne yazılır.
const METIN_ARACLARI = new Set(['gorev.ekle', 'not.ekle', 'fatura.not-ekle']);
const TARIH_ALANI = /^(?:tarih|yeni_tarih|vade_tarihi|ay|gun)$/;
const TARIHLI_EKRAN = { 'kasa.kapat': ['kasa-kapanisi', 'Kasa Kapanışı'], 'odeme.ekle': ['tedarikciler', 'Tedarikçiler'], 'veresiye.tahsilat': ['veresiye', 'Veresiye'] };
const KAYIT_ADI = { ilac_id: ['ilaclar', 'ad'], musteri_id: ['musteriler', 'ad_soyad'], tedarikci_id: ['tedarikciler', 'firma_adi'], kampanya_id: ['kampanyalar', 'ad'], gorev_id: ['gorevler', 'baslik'], fatura_id: ['faturalar', 'fatura_no'] };
// Yazılan ya da seçilen kaydın adındaki söz ("Nisan Kaya", "Pazar Bezi") tarih değildir.
function kayitSozleri(girdi) {
  const adlar = Object.entries(girdi).flatMap(([alan, deger]) => (KAYIT_ADI[alan] ? [db.prepare(`SELECT ${KAYIT_ADI[alan][1]} ad FROM ${KAYIT_ADI[alan][0]} WHERE id = ?`).get(deger)?.ad]
    : typeof deger === 'string' && /^(?:ad|ad_soyad|musteri_adi|urun_adi|baslik|firma_adi|yetkili|kategori)$/.test(alan) ? [deger] : []));
  return new Set(adlar.filter(Boolean).flatMap((ad) => duz(ad).split(/[^a-z\d]+/)).filter(Boolean));
}
// Dönüş: sorulacak yanıt ya da null (kart açılabilir).
function tarihDenetimi(cumle, islem) {
  if (METIN_ARACLARI.has(islem.ad)) return null;
  const m = kesmesiz(cumle);
  const adSozleri = kayitSozleri(islem.girdi);
  const sozler = tarihSozleri(m).filter((t) => !t.soz.split(/[^a-z\d]+/).filter(Boolean).every((k) => [...adSozleri].some((a) => k === a || (a.length >= 3 && k.startsWith(a)))));
  if (!sozler.length) return null;
  const yazili = sozler.map((t) => `“${m.slice(t.bas, t.son)}”`).join(', ');
  const gecersiz = sozler.find((t) => t.gecersiz);
  if (gecersiz) return { yanit: `“${m.slice(gecersiz.bas, gecersiz.son)}” diye bir gün yok; hiçbir kaydı değiştirmedim. Tarihi kontrol edip yeniden yazın.` };
  const { tarih } = islem.girdi;
  if (islem.ad === 'gider.ekle') {
    if (tarih && sozler.every((t) => t.gun === tarih && !t.ileri)) return null;
    const sozsuz = sozler.reduceRight((a, t) => a.slice(0, t.bas) + a.slice(t.son), m).replace(/\s+/g, ' ').trim();
    return { yanit: `Gider hangi güne yazılsın? ${yazili} ${sozler.some((t) => t.ileri) ? 'daha gelmedi' : 'tek bir geçmiş günü göstermiyor'}. Günü yılıyla yazın, örneğin “${trGun(gunEkle(yerelGun(), -7))} ${sozsuz}”. Hiçbir kaydı değiştirmedim.`,
      secenekler: [{ etiket: 'Bugüne yaz', soru: `bugün ${sozsuz}` }], sayfa: 'giderler' };
  }
  const alanSayisi = Object.keys(islem.girdi).filter((alan) => TARIH_ALANI.test(alan)).length;
  if (alanSayisi) {
    // "20.12.2026 3 ocak nöbet ekle": hangi günün istendiği belli değildir. "28 aralık pazartesi" tek gündür.
    const gunler = sozler.filter((t, i) => !new RegExp(`^${GUN_ADI}`).test(t.soz) || ![sozler[i - 1], sozler[i + 1]].some((k) => k && /^[ ,]*$/.test(m.slice(Math.min(k.son, t.son), Math.max(k.bas, t.bas)))));
    return /^(?:nobet|hatirlatma)\./.test(islem.ad) && gunler.length > alanSayisi
      ? { yanit: `Cümlede birden çok gün geçiyor (${yazili}); hangi günün istendiğini bilemem. Hiçbir kaydı değiştirmedim. Yalnız istenen günü yazın.` } : null;
  }
  const [sayfa, ekran] = TARIHLI_EKRAN[islem.ad] ?? [];
  return { yanit: `Cümlede ${yazili} geçiyor. Bu işi asistandan yalnız bugüne yazabilirim; hiçbir kaydı değiştirmedim. ${ekran ? `Başka bir gün için ${ekran} ekranına bakın; bugün` : 'Bugün'} yapılacaksa cümleyi tarihsiz yazın.`, ...(sayfa && { sayfa }) };
}

function yazmaAnla(user, cumle, onceki = [], erisir = () => true) {
  // İki noktadan sonrası kayıt içeriğidir. Soru, koşul ve olumsuzluk yalnız komutta aranır;
  // içeriğin harfleri, boşlukları, kesmesi ve son noktalaması değiştirilmez.
  const notCumlesi = metinRicasiniCoz(String(cumle).trim());
  const not = new RegExp(`^(.*?)\\b(?:(?:vardiya\\w*)\\s+)?not(?:u)?\\s+${NOT_EMRI}\\s*:\\s*(.+)$`, 's').exec(duz(notCumlesi));
  if (not) {
    const komut = duz(notCumlesi.slice(0, -not[2].length)).trim();
    if (KOSUL.test(komut)) return KOSUL_YANITI;
    if (SORU.test(komut) || olumsuzluk(komut)) return null;
    if (!not[1].replace(DOLGU, ' ').trim()) {
      if (!erisir('not.ekle')) return { yanit: 'Bu işlem için yetkiniz yok. Gerekirse yöneticinize sorun.' };
      return { islemler: [{ ad: 'not.ekle', girdi: { metin: notCumlesi.slice(-not[2].length) }, tam: true }], notlar: [], digerleri: [], tamCumle: true };
    }
  }
  // Nezaket sözü ("mümkünse", "zahmet olmazsa") çıkarılır; notun ve görevin metnine dokunulmaz.
  let ham = kesmesiz(cumle);
  if (!METIN_YAZILIR.test(duz(ham))) for (const g of [...duz(ham).matchAll(NEZAKET)].reverse()) ham = (ham.slice(0, g.index) + ham.slice(g.index + g[0].length)).trim();
  let rica = false;
  if (!METIN_YAZILIR.test(duz(ham))) ({ m: ham, rica } = ricayiCoz(ham));
  else ham = metinRicasiniCoz(ham);
  const olumsuz = olumsuzluk(ham);
  if (olumsuz) {
    if (olumsuz === 'belki' || SORU.test(duz(kesmesiz(ham)).replace(/[?!. ]+$/, ''))) return null;
    if (olumsuz === 'ad') return { olumsuz: true, yanit: `Hiçbir kaydı değiştirmedim. Nasıl yapıldığını soruyorsanız “${kesmesiz(ham).replace(/[?!. ]+$/, '').slice(0, 80)} nasıl yapılır” yazın.` };
    return { olumsuz: true, yanit: 'Yapılmamasını istediğiniz için hiçbir kaydı değiştirmedim. Yapılacak başka bir değişiklik varsa onu ayrı bir cümleyle yazın.' };
  }
  let asil = METIN_YAZILIR.test(duz(kesmesiz(ham))) ? kesmesiz(ham) : sayilariCevir(ham);
  // "45 değil 54", "a5 değil b2": geçerli olan ikincisidir. "Değil" başka yerde geçiyorsa ne istendiği belli değildir.
  const degilsiz = asil.replace(/(?<=^|\s)\S*\d\S*(?:\s+(?:tl|lira|adet|tane|kutu))?\s+de[ğg]il\s*,?\s+(?=\S*\d)/gi, '');
  let cikarim = rica || degilsiz !== asil;
  asil = degilsiz;
  if (cikarim && /\d\S*(?: ?(?:tl|lira))?$/i.test(asil)) asil += ' yap';
  const duzeltilmis = duzeltmeCoz(asil, onceki);
  if (duzeltilmis) [asil, cikarim] = [duzeltilmis, true];
  const metinli = METIN_YAZILIR.test(duz(asil));
  // Kayıtlı müşterinin adındaki söz ("Aslı Yoksa 40 lira ödedi") koşul değildir; ürün işinde ise ("aslı yoksa fiyatı 90 yap") koşul sayılır.
  const kisiler = /\b(?:fiyat|raf|sto[kg]|kritik|hedef|kampanya)/.test(duz(asil)) ? [] : kisiBul(asil).tam;
  const kosul = KOSUL.test(kisiler.reduce((a, k) => a.replaceAll(duz(k.ad), ' '), duz(asil)));
  if (kosul && !metinli && /\d/.test(asil) && !SORU.test(duz(asil).replace(/[?!. ]+$/, '')) && new RegExp(`\\b(?:${YAP}|${EKLE}|artir\\w*|indir\\w*|dusur\\w*)(?=[ ,.!]|$)`).test(duz(asil))) return KOSUL_YANITI;
  // "fiyatını 50 yap 60 yap": hangisinin geçerli olduğu bilinemez.
  const ikili = new RegExp(`(?<![\\w.,])${TUTAR}(?: ?${LIRA})? (?:yap|olsun)\\w*[ ,]+(?:(?:yok|hayir|pardon|ya da|veya)[ ,]+)?${TUTAR}(?: ?${LIRA})? (?:yap|olsun)\\w*$`).exec(duz(asil));
  if (ikili && !metinli && paraCoz(ikili[1]) !== paraCoz(ikili[2])) return { yanit: `Aynı değişiklik için iki ayrı değer var: ${ikili[1]} ve ${ikili[2]}. Hangisinin geçerli olduğunu bilemem; hiçbir kaydı değiştirmedim. Doğru değeri tek başına yazın.` };
  // "dolorexin alışı 65 satışı 92 olsun": alış ve satış burada fiyattır.
  if (!metinli) asil = asil.replace(/(?<=\s)(alış|alis|satış|satis)[ıi](?:n[ıi])?\s+(?=\d[\d.,]*(?:\s*(?:tl|lira))?\s*(?:,|ve\s|(?:alış|alis|satış|satis)[ıi]|olsun|yap|oldu))/gi, (_, a) => `${duz(a) === 'alis' ? 'alış ' : ''}fiyatını `);
  const parcalar = parcala(asil);
  const islemler = [];
  const notlar = [];
  const digerleri = [];
  // Sonraki parçada ürün yazmıyorsa bir önceki parçanın ürünü alınır.
  const akis = { urun: null, sayim: cikarim && !duzeltilmis };
  let oncekiTarih = '';
  let tarihSorusu;
  for (const parca of parcalar) {
    const s = tekIslem(user, parca, onceki, erisir, akis);
    // Seçenekli soruda da bakılır: seçenek cümlesi tarihi taşımaz, seçilince iş bugüne yazılırdı.
    let hazir = s;
    for (let i = 0; i < 3 && hazir?.secenekler?.length; i++) hazir = /\bbugün /.test(hazir.secenekler[0].soru) ? null : tekIslem(user, hazir.secenekler[0].soru, [], erisir, {});
    const tarihli = tarihSozleri(parca).length ? parca : '';
    // "dün 200 lira kargo gideri ekle ve 300 lira yemek gideri ekle": ikinci iş de aynı güne mi, belli değildir.
    const adimlar = [hazir?.islem ?? []].flat();
    if (!tarihli && oncekiTarih && adimlar.some((i) => /^(?:gider\.ekle|odeme\.ekle|kasa\.kapat|veresiye\.tahsilat)$/.test(i.ad))) {
      tarihSorusu ??= { yanit: 'Değişikliklerden birinde gün yazıyor, ötekinde yazmıyor. Aynı güne mi yazılacağını bilemem; hiçbir kaydı değiştirmedim. Her birini kendi gününü yazarak ayrı cümleyle isteyin.' };
    }
    tarihSorusu ??= adimlar.map((i) => tarihDenetimi(tarihli, i)).find(Boolean);
    if (!adimlar.some((i) => METIN_ARACLARI.has(i.ad) || /^(?:nobet|rapor|hatirlatma|fatura)\./.test(i.ad))) oncekiTarih = tarihli || oncekiTarih;
    if (!s) digerleri.push(parca);
    else if (s.islem) islemler.push(...[s.islem].flat());
    else notlar.push(s);
  }
  if (!islemler.length && !notlar.length) return null;
  if (/\bdegil\b/.test(duz(asil)) && !islemler.some((i) => /^(?:gorev|not)\./.test(i.ad))) return { yanit: 'Cümlede “değil” geçtiği için ne istediğinizden emin olamadım; hiçbir kaydı değiştirmedim. Yapılacak değişikliği yeni değeriyle yazın.' };
  if (kosul && (islemler.some((i) => !/^(?:gorev|not)\./.test(i.ad)) || (!islemler.length && !metinli))) return KOSUL_YANITI;
  if (tarihSorusu) return tarihSorusu;
  if (!islemler.length) return { ...notlar[0], digerleri };
  // Aynı kaydın aynı bilgisine iki ayrı değer istenmişse seçim yapılmaz; aynısı iki kez yazılmışsa tek kart yeter.
  const degerler = new Map();
  for (const i of [...islemler]) {
    if (!/(?:-degistir|\.duzelt|\.duzenle|\.oran|\.hedef|\.tasi|\.toplu-fiyat|kasa\.kapat)$/.test(i.ad)) continue;
    const [[alan, kayitNo]] = Object.entries(i.girdi);
    const anahtar = /_id$|^ay$|^tarih$/.test(alan) ? `${i.ad} ${kayitNo}` : i.ad;
    const deger = JSON.stringify(i.girdi);
    if (!degerler.has(anahtar)) degerler.set(anahtar, deger);
    else if (degerler.get(anahtar) === deger) islemler.splice(islemler.lastIndexOf(i), 1);
    else return { yanit: 'Aynı kaydın aynı bilgisi için iki ayrı değer yazılmış. Hangisinin geçerli olduğunu bilemem; hiçbir kaydı değiştirmedim. Doğru değeri tek başına yazın.' };
  }
  return { islemler, notlar: notlar.map((n) => n.yanit.replace(' ya da seçin:', '.')), digerleri, tamCumle: !cikarim && parcalar.length === islemler.length && islemler.every((i) => i.tam) };
}

// Gündelik söyleniş, aynı işin düz söylenişine çevrilir: "fiyatı 95 olsun dolorexin", "dolorexten iki kutu kırıldı", "sayımda ventolin 9 çıktı".
// Ürün adı kayıtta bulunmuyorsa cümle olduğu gibi kalır.
const ADET = '(?:tane |adet |kutu |sise )?';
const KAYIP = '(kirildi|kirdik|kirik cikti|kirik|kayboldu|kayip|bozuldu|calindi|dokuldu|zayi oldu|zayi|imha edildi|imha ettik)';
const CEVIRI = [
  [`^((?:(?:satis|alis|maliyet) )?fiyat[a-z]*|raf[a-z]*|kritik (?:sto[kg]|seviye|esi[kg])[a-z]*|sto[kg][a-z]*|barkod[a-z]*) (\\S*\\d\\S*(?: ?${LIRA})?) (${YAP})[ ,]+(.{3,})$`, (alan, deger, fiil, urun) => `${urun} ${alan} ${deger} ${fiil}`, 3],
  [`^(.+?) ${SAYI} ${ADET}${KAYIP}$`, (urun, n, neden) => `${urun} stoğundan ${n} adet düş ${neden}`, 0],
  [`^(.+?) ${KAYIP} ${SAYI}(?: tane| adet| kutu| sise)?$`, (urun, neden, n) => `${urun} stoğundan ${n} adet düş ${neden}`, 0],
  [`^${SAYI} ${ADET}(.+?) ${KAYIP}$`, (n, urun, neden) => `${urun} stoğundan ${n} adet düş ${neden}`, 1],
  [`^sayim\\w* (.+?) (\\d{1,6}) ${ADET}(?:cikti|sayildi|saydi[mk]|geldi|var)(?:[ ,]+(?:sto[kg]\\w* )?(?:duzelt|guncelle|isle|yaz)\\w*)?$`, (urun, n) => `sayımda ${urun} ${n} yaz`, 0],
  [`^(.+?) sayim\\w* (\\d{1,6}) ${ADET}(?:cikti|sayildi|saydi[mk]|geldi|var)(?:[ ,]+(?:sto[kg]\\w* )?(?:duzelt|guncelle|isle|yaz)\\w*)?$`, (urun, n) => `sayımda ${urun} ${n} yaz`, 0],
  [`^(.+?) (\\d{1,6}) ${ADET}saydi[mk](?:[ ,]+(?:sto[kg]\\w* )?(?:duzelt|guncelle|isle|yaz)\\w*)?$`, (urun, n) => `sayımda ${urun} ${n} yaz`, 0]
].map(([desen, kur, urun]) => [new RegExp(desen, 'd'), kur, urun]);
function duzSoyle(user, m) {
  const d = duz(m);
  if (METIN_YAZILIR.test(d)) return m;
  // "2.500 tl havale yaptık işle": sondaki söz yalnız kaydedilmesini ister.
  const biten = /^(.+(?:yapti[mk]|etti[mk]|odedi[mk]?|gonderdi[mk]|yatirdi[mk]|aldi[mk]|verdi)) (?:bunu |onu )?(?:isle|kaydet|gir|yaz)[a-z]{0,4}$/.exec(d);
  if (biten) return m.slice(0, biten[1].length);
  // "calpol 1 kutu kırıldı stoktan düş": sondaki söz kaybın kendisini tekrar eder.
  const kayip = new RegExp(`^(.+ ${KAYIP}(?: ${SAYI}(?: tane| adet| kutu| sise)?)?)[ ,]+(?:ve )?(?:bunu |onu )?(?:sto[kg]\\w* )?(?:dus|dusur|eksilt|cikar)(?:un|in|elim|alim)?$`).exec(d);
  if (kayip) return duzSoyle(user, m.slice(0, kayip[1].length));
  for (const [desen, kur, urun] of CEVIRI) {
    const g = desen.exec(d);
    const secilen = g && urunSec(user, g[urun + 1].replace(DOLGU, ' ').replace(/\s+/g, ' ').trim()).satirlar;
    if (secilen?.length && !secilen[0].yakin) return kur(...g.indices.slice(1).map(([bas, son]) => m.slice(bas, son)));
  }
  return m;
}

function tekIslem(user, asil, onceki, erisir, akis = {}) {
  const m = duzSoyle(user, asil.replace(/[.!?\s]+$/, '').replace(/\bsp ?(\d+)\b/gi, '$1 numaralı sipariş').replace(/(?<=^|\s)fiat/gi, 'fiyat'));
  const d = duz(m);
  if (SORU.test(d) && !METIN_YAZILIR.test(d)) return null;
  if (/\bnasil\b|\bkac\b|\bne kadar\b|\bneden\b|\bm[iu](?:yim|sin)?$|\bne(?:ydi)?$/.test(d)) return null;
  const bul = (desen) => new RegExp(desen).exec(d);
  const YETKI_YOK = { yanit: 'Bu işlem için yetkiniz yok. Gerekirse yöneticinize sorun.' };
  // Grubun asıl yazımı (Türkçe harfler korunur); d ile m aynı uzunluktadır.
  const asilGrup = (g, i) => { const bas = d.indexOf(g[i], g.index); return m.slice(bas, bas + g[i].length); };
  const yaz = (ad, girdi, tam = true) => (erisir(ad) ? { islem: { ad, girdi, tam } } : YETKI_YOK);
  const AYRI = 'Hiçbir kaydı değiştirmedim; her değişikliği ayrı bir cümleyle yazın.';
  // Cümledeki tek para tutarı. Birim yazılmamışsa tarih ve belge numarası dışındaki tek sayı alınır; birden çoksa hangisi olduğu tahmin edilmez.
  const tutarBul = () => {
    const birimli = [...d.matchAll(new RegExp(`(?<![\\w.,-])${TUTAR} ?${LIRA}`, 'g'))];
    const sayilar = birimli.length ? birimli : [...d.matchAll(new RegExp(`(?<![\\w.,-])${TUTAR}(?![\\w.,-]| (?:${AYLAR.join('|')}|numarali|nolu|gun|ay\\b|yil)|,\\d)`, 'g'))].filter((g) => !/\bayin $/.test(d.slice(0, g.index)));
    const tutarlar = sayilar.map((g) => ({ n: paraCoz(g[1]), yazi: g[1], bas: g.index, son: g.index + g[0].length })).filter((g) => g.n >= 0);
    return { cok: tutarlar.length > 1, ...(tutarlar.length === 1 && tutarlar[0]) };
  };
  const COK_TUTAR = { yanit: `Cümlede birden çok tutar var; hangisinin yazılacağını tahmin etmiyorum. ${AYRI}` };
  const sor = (yanit, secenekler, sayfa) => ({ yanit, secenekler: secenekler?.map(([etiket, soru]) => ({ etiket, soru })), sayfa });

  // Ürün cümlede yazmıyorsa son konuşulan ürün alınır. Birden çok ürün uyarsa seçtirilir.
  function urunIle(soz, cumle, isle) {
    if (/\b(?:tum|butun|hepsi\w*|urunler\w*|ilaclar\w*|kategori\w*)\b/.test(soz)) return sor(`Bir cümlede tek ürünü değiştirebilirim. Ürünü adıyla yazın; bir grubun fiyatını İlaçlar ekranındaki toplu fiyat bölümünden değiştirebilirsiniz.`, null, 'ilaclar');
    const aranan = soz.replace(DOLGU, ' ').replace(/[,:]/g, ' ').replace(/\s+/g, ' ').trim();
    let { satirlar, kalan, karisik } = urunSec(user, aranan);
    if (karisik) return sor(`Cümlede birden çok ürün geçiyor: ${satirlar.map((r) => r.ad).join(', ')}. ${AYRI}`);
    if (kalan.some((k) => /\d/.test(k)) && satirlar.length) return sor(`Cümledeki “${kalan.find((k) => /\d/.test(k))}” sayısının ne olduğunu anlayamadım. Ürünü ve yeni değeri tek başına yazın, örneğin “${cumle(satirlar[0].ad)}”.`);
    if (!aranan) {
      satirlar = akis.urun ? [akis.urun] : sonUrun(user, onceki);
      if (!satirlar.length) return sor('Hangi ürün için? Ürünün adını da yazın.');
    }
    if (!satirlar.length) return sor(`“${soz.trim()}” adında bir ürün bulamadım. Adını ya da barkodunu kontrol edin.`, null, 'ilaclar');
    if (satirlar.length > 1 || satirlar[0].yakin) {
      return sor(satirlar.length > 1 ? 'Hangi ürünü kastettiniz?' : 'Şunu mu demek istediniz?', satirlar.slice(0, 5).map((r) => [r.ad, cumle(r.ad)]));
    }
    [akis.urun] = satirlar;
    const sonuc = isle(satirlar[0], kalan);
    // Cümlede anlaşılmayan bir söz kaldıysa iş kartsız yapılmaz.
    if (kalan.length && sonuc?.islem) sonuc.islem.tam = false;
    return sonuc;
  }

  function kisiIle(isle) {
    const { tam, adaylar } = kisiBul(m);
    if (tam.length === 1) return isle(tam[0]);
    if (tam.length > 1) return sor(`Cümlede birden çok müşteri geçiyor: ${tam.map((k) => k.ad).join(', ')}. ${AYRI}`);
    if (!tam.length && !adaylar.length) return sor('Bu adda kayıtlı bir müşteri bulamadım. Adını ve soyadını tam yazın.', null, 'musteriler');
    return sor('Hangi müşteri? Adını ve soyadını birlikte yazın:', adaylar.slice(0, 5).map((k) => {
      // Cümledeki eksik ad, tam adla değiştirilir; ad iki kez yazılmaz.
      const adlar = duz(k.ad).split(' ');
      const kalan = m.split(' ').filter((x) => !adlar.some((a) => a.length >= 3 && duz(x).startsWith(a) && x.length <= a.length + 5)).join(' ');
      return [k.ad, `${k.ad} ${kalan}`];
    }));
  }

  // Yetki, kayıt aranmadan önce sorulur: yanıt başkasının göremeyeceği bir adı ya da tutarı ele vermez.
  const faturaBul = () => faturalariBul()[0] ?? null;
  const faturalariBul = () => {
    if (!erisir('fatura.detay')) return [];
    const alanlar = 'SELECT * FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL';
    for (const metin of [m, ...(/\bfatura\w*|\bonu\b|\bbunu\b/.test(d) ? onceki : [])]) {
      const bulunan = new Map();
      for (const k of (kesmesiz(metin).match(/[\p{L}\d-]+/gu) ?? []).filter((x) => /\d/.test(x) && x.length >= 4)) {
        const no = duz(k).toUpperCase();
        const f = db.prepare(alanlar + " AND fatura_no IS NOT NULL AND (UPPER(fatura_no) = ? OR (length(fatura_no) >= 4 AND ? LIKE UPPER(fatura_no) || '%')) ORDER BY id DESC LIMIT 1").get(user.sube_id, no, no);
        if (f) bulunan.set(f.id, f);
      }
      if (bulunan.size) return [...bulunan.values()];
      const no = /(?:#|no ?:? ?|^)(\d{1,9})(?= (?:nolu|numarali)? ?fatura)|(\d{1,9}) (?:nolu|numarali) fatura|#(\d{1,9})/.exec(duz(metin));
      const f = no && db.prepare(alanlar + ' AND id = ?').get(user.sube_id, Number(no[1] ?? no[2] ?? no[3]));
      if (f) return [f];
    }
    return [];
  };
  const faturaIle = (isle) => {
    if (!erisir('fatura.detay')) return YETKI_YOK;
    const [f, ...fazla] = faturalariBul();
    if (fazla.length) return sor(`Cümlede birden çok fatura geçiyor: ${[f, ...fazla].map((r) => r.fatura_no).join(', ')}. ${AYRI}`, null, 'faturalar');
    return f ? isle(f) : sor('Hangi fatura? Fatura numarasını da yazın, örneğin “ABC2026001 faturasının vadesini 15 ocağa al”.', null, 'faturalar');
  };
  const faturaSozu = /\bfatura\w*|\bvade\w*/.test(d) || (/\d/.test(d) && Boolean(faturaBul()));
  let g;

  // "yüzde 10 artır", "5 lira indir", "110 liraya düşür". Yeni fiyat kayıtlı fiyattan hesaplanır; fark mı yeni fiyat mı olduğu belli değilse sorulur.
  function goreliFiyat() {
    if (/\b(?:sto[kg]|raf|kritik|tane|adet|kutu|siparis|taslak|taslag|etiket|gorev|hedef|kasa|fatura|tahsil|borc|gider|masraf|kampanya|odeme|havale|eft)/.test(d)) return null;
    const art = /\b(?:zam|zamm|artir|arttir|artsin|yukselt|pahalan)\w*|\bekle\w*$/.test(d);
    const azal = /\b(?:indir|insin|dusur|dussun|azalt|eksilt|ucuzla)\w*|\bdus$|\bfiyat\w*[dt]an .*\bcikar\w*$/.test(d);
    const fiyatli = /\bfiyat|\bzam|\bindirim/.test(d);
    if (!art && !azal && !/\bcikar\w*$/.test(d)) return null;
    const hedef = new RegExp(`(?<![\\w.,])${TUTAR} ?(?:(?:tl|lira)y?[ae]|y?[ae])(?= |$)`).exec(d);
    const oran = /(?:%|\byuzde) ?(\d{1,3}(?:,\d{1,2})?)(?![\d.,])|(?<![\w.,])(\d{1,3}(?:,\d{1,2})?) ?%/.exec(d);
    const miktar = new RegExp(`(?<![\\w.,])${TUTAR} ?${LIRA}`).exec(d);
    const yalin = fiyatli && new RegExp(`(?<![\\w.,])${TUTAR}(?= (?:zam|indirim|\\w+$))`).exec(d);
    const deger = hedef ?? oran ?? miktar ?? yalin;
    if (!deger) return null;
    const alis = /\b(?:alis|maliyet)\w*/.test(d);
    const arac = alis ? 'urun.alis-fiyati-degistir' : 'urun.fiyat-degistir';
    if (!erisir(arac)) return YETKI_YOK;
    if (art && azal) return sor(`Fiyatın artırılması mı düşürülmesi mi istendiğini anlayamadım. ${AYRI}`);
    const soz = d.replace(deger[0], ' ').replace(/\b(?:(?:alis|satis|maliyet) )?fiyat\w*|\b(?:zam|zamm|artir|arttir|artsin|yukselt|pahalan|ekle|indir|insin|dusur|dussun|azalt|eksilt|ucuzla|cikar|uygula|oraninda|kadar)\w*|\bdus$|\b(?:yap|olsun|et|gelsin)\w{0,4}$/g, ' ').replace(/\s+/g, ' ').trim();
    const yazi = deger[1] ?? deger[2];
    const n = paraCoz(yazi);
    const alanAdi = `${alis ? 'alış ' : ''}fiyatını`;
    const fiil = art ? 'artır' : 'indir';
    const nasil = hedef ? `${yazi} lira yap` : `${oran ? 'yüzde ' : ''}${yazi} ${oran ? '' : 'lira '}${fiil}`;
    return urunIle(soz, (ad) => `${ad} ${alanAdi} ${nasil}`, (u, kalan) => {
      const kaydet = (yeni) => yaz(arac, { ilac_id: u.id, [alis ? 'alis_fiyati' : 'satis_fiyati']: yeni });
      // "Fiyat" denmemişse tanınmayan söz ("tezgâhta 90 lira yazıyor … ekle") cümlenin başka bir şey anlattığını gösterir.
      if (!fiyatli && kalan.length) return sor(`Cümledeki “${kalan.join(' ')}” sözünü anlayamadım; hiçbir kaydı değiştirmedim. Fiyat değişecekse örneğin “${u.ad} ${alanAdi} ${nasil}” yazın.`);
      // "ventolini 15e indir": fiyat da stok da olabilir.
      if (hedef && !fiyatli && !new RegExp(LIRA).test(hedef[0])) {
        return sor(`${u.ad}: ${yazi} yeni satış fiyatı mı, stok adedi mi?`, [[`Fiyatı ${lira(n)} yap`, `${u.ad} fiyatını ${yazi} lira yap`], ...(/^\d{1,6}$/.test(yazi) ? [[`Stoğu ${yazi} yap`, `${u.ad} stoğunu ${yazi} yap`]] : [])]);
      }
      if (hedef) return kaydet(n);
      // "Fiyatına 10 ekle", "fiyatından 10 düş" farktır. "Fiyatını 5 indir" ise fark da yeni fiyat da olabilir.
      const eski = db.prepare('SELECT satis_fiyati, alis_fiyati FROM ilaclar WHERE id = ?').get(u.id)[alis ? 'alis_fiyati' : 'satis_fiyati'];
      const goreli = (yuzdeyle) => (yuzdeyle ? Math.round(kurus(eski) * (10000 + (art ? 1 : -1) * kurus(n)) / 10000) : kurus(eski) + (art ? 1 : -1) * kurus(n)) / 100;
      const farkli = oran || miktar || /\bfiyat\w*(?:[nr][ae]|[dt]an) /.test(d);
      if (!farkli) {
        const ikinci = /\bzam|\bindirim|\bart/.test(d) ? [`%${yazi} ${fiil}`, `${u.ad} ${alanAdi} yüzde ${yazi} ${fiil}`] : [`Yeni fiyat ${lira(n)} olsun`, `${u.ad} ${alanAdi} ${yazi} lira yap`];
        return sor(`${u.ad}: “${yazi}” ile ne istediğinizi seçin.`, [[`${lira(n)} ${fiil}${goreli(false) > 0 && eski ? ` (${lira(goreli(false))} olur)` : ''}`, `${u.ad} ${alanAdi} ${yazi} lira ${fiil}`], ikinci]);
      }
      if (!(eski > 0)) return sor(`${u.ad} için kayıtlı ${alis ? 'alış ' : ''}fiyat yok; önce fiyatı tutarıyla yazın.`);
      const yeni = goreli(oran);
      if (!(yeni > 0)) return sor(`${u.ad} fiyatı ${lira(eski)}; bu kadar düşürülemez.`);
      return kaydet(yeni);
    });
  }

  // Görev metninin içindeki söz ayrı bir istek sayılmaz (“çarşıdan malzeme al diye görev ekle”).
  if ((g = bul(`\\bgorev(?:i|imi)? ${EKLE}[: ,]+(.+)$|^(.+?) (?:diye |icin )?(?:bi |bir )?(?:yeni )?gorevi? (?:${EKLE}|koy(?:ar|sana|uver|un)?)(?: misin(?:iz)?)?$`))) {
    // "Dolabı temizlemeyi bana hatırlatacak bir görev koy": başlık yalnız yapılacak iştir.
    const asilBaslik = asilGrup(g, g[1] ? 1 : 2);
    return yaz('gorev.ekle', { baslik: buyuk(asilBaslik.replace(/\s+(?:(?:bana|bize)\s+)?hat[ıi]rlat(?:acak|an|mak)$/iu, '')).slice(0, 200) });
  }

  // ---- Fatura ----
  if (faturaSozu && (g = bul('\\bnot (?:ekle|yaz|dus)[a-z]{0,4}[: ,]+(.+)$'))) { const n = asilGrup(g, 1); return faturaIle((f) => yaz('fatura.not-ekle', { fatura_id: f.id, notlar: n })); }
  if ((g = bul(`\\bvade\\w* (.+?) (?:${YAP})$`))) {
    // "5 ocaktan 15 ocağa": yeni gün sondakidir.
    const gun = gunCoz(g[1].replace(/^.*\d+ [a-z]+[dt][ae]n (?=\S)/, ''), { ileri: true });
    return gun ? faturaIle((f) => yaz('fatura.vade-degistir', { fatura_id: f.id, vade_tarihi: gun })) : sor('Yeni vadeyi gün ve ayla yazın, örneğin “15 ocak”.');
  }
  if ((g = bul(`\\btoplam\\w* ${TUTAR}(?: ${LIRA})? (?:${YAP})$`))) return faturaIle((f) => yaz('fatura.toplam-degistir', { fatura_id: f.id, toplam: paraCoz(g[1]) }));
  if (/\bfatura\w* (?:tarih|gun)\w* .*\b(?:yap|olsun|al|degistir)\w*$/.test(d)) {
    const gun = gunCoz(d.replace(/.*(?:tarih|gun)\w*/, ''));
    return gun ? faturaIle((f) => yaz('fatura.tarih-degistir', { fatura_id: f.id, tarih: gun })) : null;
  }
  if (/\bonayla(?:r misin|yiver|sana|yalim)?$/.test(d) && !/\b(?:hepsi|tumu|kart|bunlar)/.test(d) && (faturaSozu || /\b[a-z]{2,}-?\d+\b/.test(d))) return faturaIle((f) => yaz('fatura.onaylandi-yap', { fatura_id: f.id }));
  if (faturaSozu && /\bode(?:ndi|dim|dik|me|yelim)\w*/.test(d) && /\b(?:yap|isle|ode(?:dim|dik)|gir|yaz|isaretle|say)\w*$/.test(d)) {
    return faturaIle((f) => {
      const t = db.prepare('SELECT id FROM tedarikciler WHERE firma_adi = ?').get(f.tedarikci_ad);
      if (!t || !(f.toplam > 0)) return sor('Bu faturanın firması ya da tutarı eksik. Önce Faturalar ekranında tamamlayın.', null, 'faturalar');
      const yol = odemeYolu(d);
      const ad = f.fatura_no || `#${f.id}`;
      if (!yol) return sor(`${f.tedarikci_ad}, ${ad}: ${f.toplam.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL. Ödeme hangi yolla yapıldı?`,
        [['Havale / EFT', 'havale ile'], ['Nakit (kasadan)', 'nakit'], ['Kart', 'kartla']].map(([e, y]) => [e, `${ad} faturasını ${y} ödendi yap`]));
      return yaz('odeme.ekle', { tedarikci_id: t.id, tutar: f.toplam, odeme_sekli: yol });
    });
  }
  if (/\bmal\w* (?:kabul|teslim|al)\w*|\bstoga (?:al|isle|gir)\w*$/.test(d) && !/\bkac\b/.test(d)) {
    if (!erisir('malkabul.ekle')) return YETKI_YOK;
    let f = faturaBul();
    const [firma] = firmaBul(m);
    if (!f && firma) f = db.prepare("SELECT * FROM faturalar WHERE sube_id = ? AND tedarikci_ad = ? AND mal_kabul_id IS NULL AND iptal_tarihi IS NULL AND belge_tipi = 'alis' AND durum <> 'onaylandi' ORDER BY id DESC LIMIT 1").get(user.sube_id, firma.ad)
      ?? db.prepare("SELECT * FROM faturalar WHERE sube_id = ? AND tedarikci_ad = ? AND mal_kabul_id IS NULL AND iptal_tarihi IS NULL AND belge_tipi = 'alis' ORDER BY id DESC LIMIT 1").get(user.sube_id, firma.ad);
    if (!f) return sor('Stoğa alınacak faturayı bulamadım. Fatura numarasını yazın ya da Mal Kabul ekranını açın.', null, 'mal-kabul');
    if (f.durum !== 'onaylandi') {
      return { islem: { ad: 'fatura.onaylandi-yap', girdi: { fatura_id: f.id }, tam: false, not: `${f.fatura_no} önce onaylanmalı. Onayladıktan sonra “${f.fatura_no} faturasını stoğa al” yazın.` } };
    }
    return yaz('malkabul.ekle', { fatura_id: f.id });
  }

  // ---- Kişi ve veresiye ----
  if ((g = bul('\\bmusteri (?:ekle|ac|kaydet|olustur)[a-z]{0,4}[: ,]+(.+)$|^(.+?) (?:diye |adinda |isminde )?(?:yeni )?(?:bir )?musteri (?:ekle|ac|kaydet)[a-z]{0,4}$'))) {
    const soz = asilGrup(g, g[1] ? 1 : 2);
    const tel = TELEFON.exec(soz)?.[0];
    const ad = soz.replace(TELEFON, ' ').replace(/\b(?:telefonu?|tel|numarası|adı|soyadı|ismi)\b|[:,]/giu, ' ').replace(/\s+/g, ' ').trim().split(' ').map(buyuk).join(' ');
    return ad.length >= 3 ? yaz('musteri.ekle', { ad_soyad: ad, ...(tel && { telefon: tel.trim() }) }) : sor('Müşterinin adını ve soyadını yazın.');
  }
  if (/\b(?:tel(?:efon)?\w*|numara\w*)\b/.test(d) && TELEFON.test(m) && new RegExp(`(?:${YAP}|kaydet|oldu|degisti)$|\\byeni (?:tel|numara|cep)`).test(d)) {
    const telefon = TELEFON.exec(m)[0].trim();
    const [firma] = firmaBul(m);
    if (firma && !kisiBul(m).tam.length) return yaz('tedarikci.duzenle', { tedarikci_id: firma.id, telefon });
    return kisiIle((k) => yaz('musteri.duzenle', { musteri_id: k.id, telefon }));
  }
  // Veresiyeye borç yazmak satış kaydı ister; asistanda karşılığı yoktur.
  if (/\d/.test(d) && /\bveresiye\w* (?:.* )?(?:yaz|ekle|gir|isle|kaydet)\w*$|\bborc(?:una|a|u)\b.*\b(?:yaz|ekle|gir|isle)\w*$|\bhesab\w* (?:.* )?(?:yaz|ekle|gir|isle)\w*$|\bborclandir\w*$/.test(d) && !/\btahsil/.test(d) && !firmaBul(m).length) return sor('Veresiyeye borç yazmayı asistandan yapamam; borç satıştan doğar. Satış ekranında ödeme türünü “Veresiye” seçip müşteriyi işaretleyin.', null, 'satis');
  if (/\bborc\w* (?:tamam\w*|hepsi\w*|tumu\w*) (?:ode(?:di|mis)|verdi|kapat(?:ti|mis))$|\b(?:tamam\w*|hepsi\w*|butun|tum) borc\w* (?:ode(?:di|mis)|verdi|kapat(?:ti|mis))$|\bborc\w* (?:kapatti|sifirladi)$/.test(d) && !/\d/.test(d) && !firmaBul(m).length) {
    if (!erisir('veresiye.tahsilat') || !erisir('veresiye.hesap')) return YETKI_YOK;
    return kisiIle((k) => {
      const { bakiye } = db.prepare("SELECT ROUND(COALESCE(SUM(CASE WHEN tip = 'borc' THEN tutar ELSE -tutar END), 0), 2) AS bakiye FROM cari_hareketler WHERE musteri_id = ?").get(k.id);
      if (!(bakiye > 0)) return sor(`${k.ad} için açık borç görünmüyor; tahsilat hazırlamadım.`, null, 'veresiye');
      return yaz('veresiye.tahsilat', { musteri_id: k.id, tutar: bakiye, odeme_tipi: odemeYolu(d) ?? 'nakit' }, false);
    });
  }
  const kisiVerdi = /\b(?:aldim|aldik|verdi|getirdi|birakti)$/.test(d) && !firmaBul(m).length && (kisiBul(m).tam.length || kisiBul(m).adaylar.length) && new RegExp(LIRA).test(d);
  if (/\d/.test(d) && (kisiVerdi || /\b(?:tahsil\w*|odeme al\w*|(?:borc\w* )?ode(?:di|mis)\b|borcundan dus)/.test(d))) {
    const { n: tutar, cok } = tutarBul();
    if (cok) return COK_TUTAR;
    if (tutar === undefined) return sor('Alınan tutarı da yazın, örneğin “100 lira tahsilat gir”.', null, 'veresiye');
    return kisiIle((k) => yaz('veresiye.tahsilat', { musteri_id: k.id, tutar, odeme_tipi: odemeYolu(d) ?? 'nakit' }));
  }
  if (/\bhatirlat(?:ma|ici)\w*/.test(d) && /\b(?:kur|ekle|ertele|yap|ayarla|olustur|ileri al)\w*$/.test(d)) {
    return kisiIle((k) => {
      const sure = new RegExp(`(?<![\\w.,])${SAYI} (gun|hafta|ay)`).exec(d);
      const gun = sure ? sayiOku(sure[1]) * { gun: 1, hafta: 7, ay: 30 }[sure[2]] : null;
      const ilaclar = db.prepare(`SELECT DISTINCT i.id, i.ad FROM satis_kalemleri sk JOIN satislar s ON s.id = sk.satis_id JOIN ilaclar i ON i.id = sk.ilac_id
        WHERE s.musteri_id = ? AND s.sube_id = ? AND s.iptal_tarihi IS NULL ORDER BY s.id DESC LIMIT 6`).all(k.id, user.sube_id);
      const adi = ilaclar.filter((i) => d.includes(duz(i.ad).split(' ')[0]));
      const secilen = adi.length === 1 ? adi : ilaclar;
      if (!gun) return sor('Kaç gün ya da ay sonra hatırlatılsın?');
      if (!secilen.length) return sor('Bu müşterinin kayıtlı ilaç alımı yok; hatırlatma satış kaydından kurulur.', null, 'hatirlatmalar');
      if (secilen.length > 1) return sor('Hangi ilaç için?', secilen.slice(0, 5).map((i) => [i.ad, `${k.ad} için ${i.ad} hatırlatmasını ${gun} gün sonraya kur`]));
      return yaz('hatirlatma.ertele', { musteri_id: k.id, ilac_id: secilen[0].id, gun });
    });
  }

  // ---- Görev, not, nöbet, dolap ----
  if (/\bgorev\w*/.test(d) && /\b(?:tamamla|bitir|bitti|tamamlandi|yapildi|sil)\w*(?: yap| isaretle)?$/.test(d)) {
    const acik = db.prepare("SELECT id, baslik FROM gorevler WHERE sube_id = ? AND durum <> 'tamamlandi' ORDER BY id DESC LIMIT 200").all(user.sube_id);
    const no = /\d+/.exec(d)?.[0];
    const sil = /\bsil\w*$/.test(d);
    const kelimeler = d.replace(/\b(?:gorev\w*|tamamla\w*|bitir\w*|bitti|yap\w*|sil\w*|isaretle|olarak)\b/g, ' ').split(' ').filter((k) => k.length >= 4);
    const uyan = acik.filter((x) => (no ? x.id === Number(no) : kelimeler.length && kelimeler.every((k) => duz(x.baslik).includes(k.slice(0, Math.max(4, k.length - 3))))));
    const secili = uyan.length ? uyan : acik;
    if (!acik.length) return sor('Açık görev yok.', null, 'gorevler');
    if (secili.length > 1 || !uyan.length) return sor('Hangi görev?', secili.slice(0, 5).map((x) => [x.baslik, `${x.id} numaralı görevi ${sil ? 'sil' : 'tamamla'}`]), 'gorevler');
    return sil ? yaz('gorev.sil', { gorev_id: secili[0].id }) : yaz('gorev.duzenle', { gorev_id: secili[0].id, durum: 'tamamlandi' });
  }
  if ((g = bul('^(.+?) diye (?:bi |bir )?(?:vardiya(?:ya)? |deftere )?not (?:ekle|yaz|birak|al|dus)$'))) return yaz('not.ekle', { metin: asilGrup(g, 1).replace(/^["“]|["”]$/g, '') });
  if ((g = bul(`\\b(?:vardiya\\w* )?not(?:u)? ${NOT_EMRI}[: ,]+(.+)$|^(?:vardiya(?:ya)?|deftere) not[: ,]+(.+)$|^(?:su )?notu (?:kaydet|yaz|ekle)[: ,]+(.+)$`))) {
    return yaz('not.ekle', { metin: asilGrup(g, g[1] ? 1 : g[2] ? 2 : 3).replace(/^["“]|["”]$/g, '') });
  }
  if ((g = bul('^(.+?) nobet\\w* (.+?) (?:al|tasi|kaydir|cek)[a-z]{0,4}$'))) {
    const [eski, yeni] = [gunCoz(g[1], { ileri: true }), gunCoz(g[2], { ileri: true })];
    if (!eski || !yeni) return sor('Nöbetin şimdiki ve yeni gününü yazın, örneğin “cumartesi nöbetini pazara al”.', null, 'nobetler');
    // Gün dışında bir söz ("ahmetin nöbetini") kaldıysa kart gösterilir.
    const tekGun = donemCoz(g[1]) ? !donemCoz(g[1]).kalan : /^\S+$|^\d{1,2} [a-z]+$|^\S+ gun\w*$/.test(g[1]);
    return yaz('nobet.tasi', { tarih: eski, yeni_tarih: yeni <= eski && /^(?:pazar|sal|cars|pers|cuma)/.test(g[2]) && yeni < eski ? gunEkle(yeni, 7) : yeni }, tekGun);
  }
  // "nöbeti 28'ine taşı": şimdiki gün yazılmamışsa yalnız tek nöbet varsa bellidir.
  if ((g = bul('^nobet\\w* (.+?) (?:al|tasi|kaydir|cek)[a-z]{0,4}$'))) {
    const ayGun = /^(\d{1,2}) ?(?:s?[iu]n[ae]|[iu])?$/.exec(g[1])?.[1];
    let yeni = gunCoz(ayGun ? `ayin ${ayGun}` : g[1], { ileri: true });
    if (ayGun && yeni && yeni < yerelGun()) yeni = gunCoz(`gelecek ayin ${ayGun}`);
    const gelen = db.prepare('SELECT tarih FROM nobetler WHERE sube_id = ? AND tarih >= ? ORDER BY tarih LIMIT 6').all(user.sube_id, yerelGun());
    if (!yeni || !gelen.length) return sor(gelen.length ? 'Nöbetin yeni gününü gün ve ayla yazın, örneğin “nöbeti 28 aralığa al”.' : 'Bugünden sonra kayıtlı nöbet yok.', null, 'nobetler');
    const tr = (t) => t.split('-').reverse().join('.');
    if (gelen.length > 1) return sor('Hangi nöbet?', gelen.map((n) => [tr(n.tarih), `${tr(n.tarih)} nöbetini ${tr(yeni)} gününe al`]), 'nobetler');
    return yaz('nobet.tasi', { tarih: gelen[0].tarih, yeni_tarih: yeni }, false);
  }
  if ((g = bul(`^(.+?) nobet (?:${EKLE})$`))) { const gun = gunCoz(g[1], { ileri: true }); if (gun) return yaz('nobet.ekle', { tarih: gun }); }
  if (new RegExp(`\\bnobet\\w* (?:${EKLE})$`).test(d)) return erisir('nobet.ekle') ? sor('Nöbetin gününü de yazın, örneğin “3 ocak nöbet ekle”.', null, 'nobetler') : YETKI_YOK;
  if (/\b(?:dolap|dolab|sicaklig|sicaklik)\w*/.test(d) && (g = bul(`(-?\\d{1,2}(?:[.,]\\d)?) ?(?:derece\\w*|c)? ?(?:olarak )?(?:${EKLE})$`))) return yaz('kalite.sicaklik', { sicaklik: Number(g[1].replace(',', '.')) });

  // ---- Para: gider, ödeme, hedef, kasa, kampanya ----
  const GIDER_TURU = /\b(?:kira|elektrik|dogalgaz|su faturasi|internet|telefon faturasi|maas|avans|vergi|stopaj|kargo|temizlik|yemek|kirtasiye|benzin)\w*/;
  if (/\d/.test(d) && ((/\b(?:gider|masraf)\w*/.test(d) && /\b(?:ekle|gir|yaz|kaydet|isle)\w*\b/.test(d)) || (GIDER_TURU.test(d) && /\bode(?:dim|dik)$/.test(d) && !firmaBul(m).length && !faturaBul()))) {
    const t = tutarBul();
    if (t.cok) return COK_TUTAR;
    if (t.n === undefined) return sor('Giderin tutarını da yazın, örneğin “250 lira kargo gideri ekle”.', null, 'giderler');
    // Tek bir geçmiş gün göstermeyen söz ("kasımda", "28 aralıkta") tarihsiz bırakılır; ortak denetim günü sorar.
    const gunler = tarihSozleri(m);
    const gun = gunler.length && gunler.every((x) => x.gun === gunler[0].gun && !x.ileri) ? gunler[0].gun : undefined;
    const aciklama = [...gunler, t].sort((a, b) => b.bas - a.bas).reduce((a, x) => a.slice(0, x.bas) + ' ' + a.slice(x.son), m).replace(/\s+/g, ' ')
      .split(' ').filter((k) => !/^(?:gider|masraf|odedi[mk]$|ekle|gir|yaz|kaydet|isle|tarih|olarak|diye|icin|bi|bir)/.test(duz(k)) && !(gun && /^\d/.test(k)) && duz(k) !== 'bugun').join(' ').trim();
    const kategori = /\bkira/.test(d) ? 'kira' : /elektrik|dogalgaz|\bsu fatura|internet|telefon/.test(d) ? 'fatura' : /maas|avans/.test(d) ? 'maas' : /vergi|stopaj/.test(d) ? 'vergi' : 'diger';
    return yaz('gider.ekle', { kategori, tutar: t.n, ...(gun && { tarih: gun }), ...(aciklama && { aciklama: buyuk(aciklama) }) });
  }
  if (/\d/.test(d) && /\bode(?:me (?:gir|yap|ekle|kaydet)|dim|dik)\w*$|\b(?:havale|eft) (?:yap|et|gonder)\w*$|\b(?:yatirdi[mk]|gonderdi[mk])$/.test(d) && !/\b(?:urun|kutu|adet|tane)\b/.test(d)) {
    const firmalar = firmaBul(m);
    if (!erisir('odeme.ekle')) return YETKI_YOK;
    const t = tutarBul();
    if (t.cok) return COK_TUTAR;
    if (t.n === undefined) return sor('Ödenen tutarı da yazın.', null, 'tedarikciler');
    if (firmalar.length !== 1) return firmalar.length ? sor('Hangi firma?', firmalar.map((f) => [f.ad, `${f.ad} için ${t.yazi} lira ödeme gir`])) : sor('Ödemenin hangi firmaya yapıldığını da yazın.', null, 'tedarikciler');
    const yol = odemeYolu(d);
    if (!yol) return sor('Ödeme hangi yolla yapıldı?', [['Havale / EFT', 'havale ile'], ['Nakit (kasadan)', 'nakit'], ['Kart', 'kartla']].map(([e, y]) => [e, `${firmalar[0].ad} firmasına ${t.yazi} lira ${y} ödeme gir`]));
    return yaz('odeme.ekle', { tedarikci_id: firmalar[0].id, tutar: t.n, odeme_sekli: yol });
  }
  if ((g = bul(`\\bhedefe ${TUTAR}(?: ?${LIRA})? (?:${YAP})$`)) && firmaBul(m).length && !/\b(?:ciro|satis|ay)\w*/.test(d)) {
    return sor('Firmaya ödeme mi, aylık ciro hedefi mi?', [['Firmaya ödeme', `${firmaBul(m)[0].ad} firmasına ${g[1]} lira ödeme gir`], ['Ciro hedefi', `bu ay ciro hedefini ${g[1]} yap`]]);
  }
  if ((g = bul(`\\bhedef\\w* ${TUTAR}(?: ?${LIRA})? ?(?:(?:e|a|ye|ya)? ?(?:${YAP})|${YONLU})$`))) {
    if (!erisir('rapor.hedef')) return YETKI_YOK;
    // Hedef geleceğe konur: yılı yazılmayan geçmiş ay gelecek yılındır; çok uzaksa hangi yıl olduğu sorulur.
    const ay = (yakinDonem(d, { yalnizIleri: true })?.baslangic ?? yerelGun()).slice(0, 7);
    if (ay > gunEkle(yerelGun(), 184).slice(0, 7) && !/\b20\d\d\b|gelecek|onumuzdeki/.test(d)) {
      const [yil, no] = ay.split('-').map(Number);
      return sor('Hangi yılın hedefi?', [yil - 1, yil].map((y) => [`${AYLAR_TR[no - 1]} ${y}`, `${AYLAR_TR[no - 1]} ${y} ciro hedefini ${g[1]} yap`]));
    }
    return yaz('rapor.hedef', { ay, hedef_tutar: paraCoz(g[1]) });
  }
  // "hedefi %10 artır", "kampanyayı 5 puan indir": yeni değer hesaplanmaz, sorulur.
  if (/\bhedef(?:i|in|ini|imizi)\b/.test(d) && YENI_DEGERSIZ.test(d)) return erisir('rapor.hedef') ? sor('Hedefin yeni tutarını yazın, örneğin “bu ay ciro hedefini 300000 yap”. Hiçbir kaydı değiştirmedim.') : YETKI_YOK;
  if (/\bkasa\w* kapat\w*|\bgun\w* kapat\w*|\bkasa\w* .*\d.*\bkapat\w*$/.test(d)) {
    const t = tutarBul();
    if (t.cok) return COK_TUTAR;
    return t.n !== undefined ? yaz('kasa.kapat', { nakit_sayilan: t.n }) : sor('Kasadaki nakdi sayıp tutarıyla yazın, örneğin “kasayı kapat sayılan 580”.', null, 'kasa-kapanisi');
  }
  if (/\bkampanya\w* (?:(?:bitir|kapat|durdur|sonlandir|sil|kaldir|baslat|olustur|ekle|kur|duzenle)\w*|iptal et\w*|ac(?:alim|sana|iver)?|yap)$/.test(d) && !/\d/.test(d)) return sor('Kampanya açmayı, bitirmeyi ya da silmeyi asistandan yapamam. Kampanyalar ekranından yapabilirsiniz; burada yalnız açık kampanyanın indirim yüzdesini değiştirebilirim.', null, 'kampanyalar');
  if ((g = bul(`^(.*?) ?kampanya\\w* .*?(?:%|yuzde )? ?(?<![\\d.,])(\\d{1,2}(?:,\\d)?) ?(?:(?:e|a|ye|ya)?(?: indirim\\w*)? (?:${YAP})|${YONLU})$`))) {
    const aday = db.prepare('SELECT id, ad FROM kampanyalar WHERE skt_sube_id IS NULL OR skt_sube_id = ?').all(user.sube_id)
      .filter((k) => g[1].split(' ').some((x) => x.length >= 4 && duz(k.ad).includes(x)));
    if (aday.length !== 1) return sor(aday.length ? 'Hangi kampanya?' : 'Bu adda bir kampanya bulamadım.', aday.map((k) => [k.ad, `${k.ad} kampanyasını %${g[2]} yap`]), 'kampanyalar');
    return yaz('kampanya.oran', { kampanya_id: aday[0].id, indirim_yuzdesi: Number(g[2].replace(',', '.')) });
  }
  if (/\bkampanya/.test(d) && YENI_DEGERSIZ.test(d)) return erisir('kampanya.oran') ? sor('Kampanyanın yeni indirim yüzdesini yazın (en çok 100), örneğin “yaz kampanyasını %15 yap”. Hiçbir kaydı değiştirmedim.', null, 'kampanyalar') : YETKI_YOK;
  if (/\b(?:butun|tum|hepsi)\w* .*(?:zam|artir|arttir|indirim|dusur)/.test(d) && /urun|ilac|fiyat/.test(d) && (g = bul('(?:%|yuzde) ?(\\d+(?:,\\d+)?)|(\\d+(?:,\\d+)?) ?%'))) {
    const kalan = d.replace(g[0], ' ').replace(/\b(?:butun|tum|hepsi\w*|urun\w*|ilac\w*|fiyat\w*|satis|zam\w*|artir\w*|arttir\w*|indirim\w*|dusur\w*|yap\w*|uygula\w*|et|bir|bi|de|da|oraninda|lutfen|stoktaki|eczanedeki|programdaki)\b/g, ' ').trim();
    if (kalan) return sor(`“${kalan.replace(/\s+/g, ' ')}” için toplu değişiklik hazırlayamam; yalnız bütün ürünlerin fiyatını birden değiştirebilirim. Tek ürünü adıyla yazın ya da İlaçlar ekranındaki toplu fiyat bölümünü kullanın.`, null, 'ilaclar');
    const n = Number((g[1] ?? g[2]).replace(',', '.'));
    const indir = /indirim|dusur/.test(d);
    if (erisir('urun.toplu-fiyat') && !(n > 0 && n <= (indir ? 90 : 500))) return sor(`Toplu ${indir ? 'indirim' : 'zam'} en çok %${indir ? 90 : 500} olabilir. Hiçbir fiyatı değiştirmedim; yüzdeyi kontrol edip yeniden yazın.`);
    return yaz('urun.toplu-fiyat', { yuzde: indir ? -n : n });
  }
  if (/\bsatis\w*(?: (?:no|numara)\w* ?:? ?#?\d+| \d+)? iptal/.test(d)) {
    if (!erisir('satis.iptal')) return YETKI_YOK;
    if (/\bdun|\bgecen|\bonceki gun/.test(d)) return sor('Yalnız bugünkü satış iptal edilebilir. Eski satış için İadeler ekranından iade alın.', null, 'iadeler');
    // Sayı yalnız satış numarası olduğu söylenmişse numaradır; tutar, saat ve adet bugünkü satışları süzer, seçimi kullanıcı yapar.
    const bas = d.replace(/(\biptal (?:et|edelim|ettir)\w*)[ ,:]+.{3,}$/, '$1');
    const nolar = [...bas.matchAll(/#(\d+)|(?<![\d.,])(\d+) ?(?:nolu|no lu|numara(?:li)?) satis|\bsatis\w* (?:no|numara)\w* ?:? ?(\d+)/g)].map((x) => x[1] ?? x[2] ?? x[3]);
    const no = nolar.length === 1 && !/\d+(?: ?,| ve| ile) ?#?\d+ ?(?:no|numara)/.test(bas) ? nolar[0] : null;
    const satisSaati = (alan) => `CAST(strftime('%H', ${alan}, '${sqlSaatFarki()}') AS INTEGER)`;
    const hepsi = db.prepare(`SELECT id, toplam_tutar, ${satisSaati('tarih')} AS saat FROM satislar WHERE sube_id = ? AND iptal_tarihi IS NULL AND ${sqlYerelGun('tarih')} = ? ORDER BY id DESC LIMIT 200`).all(user.sube_id, yerelGun());
    if (!no && !hepsi.length) return sor('Bugün iptal edilebilecek bir satış yok.', null, 'satis');
    let bugunku = hepsi;
    if (!no) {
      const tutar = new RegExp(`(?<![\\d.,])${TUTAR} ?${LIRA}`).exec(bas);
      const saat = Number(/\bsaat (\d{1,2})\b/.exec(bas)?.[1] ?? /\b(\d{1,2}) ?(?:[dt][ae]|[dt][ae]ki) (?:yap|\d|satis)/.exec(bas)?.[1] ?? NaN);
      const urunSozu = kelimeler(bas).filter((k) => !/^\d/.test(k) && !/^(?:satis|iptal|et|edelim|saat|bugun|son|yapilan|yaptigim|lira|tl|teki|deki|taki|daki|tane|adet|kutu|nakit|kart|veresiye)/.test(k)).map((k) => (k.length > 6 ? k.replace(/l[iu]k$/, '') : k)).join(' ').replace(DOLGU, ' ').trim();
      const urunler = urunSozu ? urunSec(user, urunSozu).satirlar.filter((u) => !u.yakin) : [];
      const urunlu = urunler.length && new Set(db.prepare(`SELECT satis_id FROM satis_kalemleri WHERE ilac_id IN (${urunler.map(() => '?').join(',')}) AND satis_id >= ?`).all(...urunler.map((u) => u.id), hepsi.at(-1).id).map((r) => r.satis_id));
      const suzulen = hepsi.filter((x) => (!tutar || Math.abs(x.toplam_tutar - paraCoz(tutar[1])) < 0.005) && (Number.isNaN(saat) || x.saat % 12 === saat % 12) && (!urunlu || urunlu.has(x.id)));
      if (suzulen.length) bugunku = suzulen;
      else if (tutar || urunlu || !Number.isNaN(saat)) return sor('Bugün bu söylediğinize uyan bir satış bulamadım. Bugünkü satışlardan seçin:', hepsi.slice(0, 5).map((x) => [`#${x.id} · ${lira(x.toplam_tutar)}`, `${x.id} numaralı satışı iptal et`]), 'satis');
    }
    if (!no) return sor('Hangi satış? Satış numarasını seçin:', bugunku.slice(0, 5).map((x) => [`#${x.id} · ${lira(x.toplam_tutar)}`, `${x.id} numaralı satışı iptal et`]), 'satis');
    const neden = /iptal (?:et|edelim|ettir)\w*[ ,:]+(.{3,})$/.exec(d);
    return yaz('satis.iptal', { satis_id: Number(no), neden: neden ? asilGrup(neden, 1) : 'Neden belirtilmedi (asistanla istendi)' });
  }

  // ---- Sipariş ----
  if (/\bkritik\w*/.test(d) && /\bsiparis\w*/.test(d) && /\b(?:yap|et|olustur|ver|hazirla|cikar)\w*$/.test(d)) {
    if (!erisir('siparis.taslak-olustur')) return YETKI_YOK;
    const firmalar = firmaBul(m);
    const urunler = db.prepare(`SELECT i.id AS ilac_id, i.kritik_stok * 2 - COALESCE(s.stok, 0) AS istenen_adet FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
      WHERE i.kritik_stok > 0 AND COALESCE(s.stok, 0) <= i.kritik_stok ORDER BY i.ad LIMIT 100`).all(user.sube_id).filter((u) => u.istenen_adet > 0);
    if (!urunler.length) return sor('Kritik stokta ürün yok; sipariş gerekmiyor.', null, 'siparisler');
    if (firmalar.length !== 1) {
      const liste = firmalar.length ? firmalar : db.prepare('SELECT firma_adi AS ad FROM tedarikciler ORDER BY id LIMIT 5').all();
      return sor(`Kritik stokta ${urunler.length} ürün var. Siparişi hangi firmaya hazırlayayım?`, liste.slice(0, 5).map((f) => [f.ad, `kritik ürünleri ${f.ad} için sipariş taslağı yap`]), 'siparisler');
    }
    return yaz('siparis.taslak-olustur', { tedarikci_id: firmalar[0].id, kalemler: urunler });
  }
  if (/\bsiparis taslag\w* (?:yap|olustur|hazirla|cikar)\w*$/.test(d) && !/\d/.test(d)) {
    return firmaBul(m).length === 1 ? tekIslem(user, `kritik ürünleri ${firmaBul(m)[0].ad} için sipariş taslağı yap`, onceki, erisir) : null;
  }
  const taslaklar = () => db.prepare("SELECT s.id, t.firma_adi AS ad FROM siparisler s JOIN tedarikciler t ON t.id = s.tedarikci_id WHERE s.sube_id = ? AND s.durum = 'beklemede' ORDER BY s.id DESC LIMIT 5").all(user.sube_id);
  const taslakIle = (isle) => {
    if (!erisir('siparis.urun-ekle')) return YETKI_YOK;
    const hepsi = taslaklar();
    const no = /(\d+) (?:nolu|numarali) siparis/.exec(d)?.[1];
    const uyan = hepsi.filter((t) => (no ? t.id === Number(no) : true));
    if (!uyan.length) return sor('Bekleyen sipariş taslağı bulamadım.', null, 'siparisler');
    return uyan.length > 1 ? sor('Hangi taslak?', uyan.map((t) => [`#${t.id} · ${t.ad}`, `${t.id} numaralı siparişte ${m}`]), 'siparisler') : isle(uyan[0]);
  };
  if ((g = bul('\\b(?:siparis|taslak|taslag)\\w* (?:.*? )?(.+?) (?:cikar|sil|kaldir)\\w*$')) && /(?:ten|tan|den|dan|te|ta)\b/.test(d)) {
    const soz = g[1];
    return taslakIle((t) => urunIle(soz, (ad) => `${t.id} numaralı siparişten ${ad} çıkar`, (u) => yaz('siparis.kalem-cikar', { siparis_id: t.id, ilac_id: u.id })));
  }
  if ((g = bul(`\\b(?:siparis|taslag|taslak)\\w* ${SAYI} (?:tane |adet |kutu )?(.+?) (?:ekle|yaz|koy)\\w*$`))) {
    const [, n, soz] = g;
    return taslakIle((t) => urunIle(soz, (ad) => `siparişe ${n} adet ${ad} ekle`, (u) => yaz('siparis.urun-ekle', { siparis_id: t.id, ilac_id: u.id, istenen_adet: sayiOku(n) })));
  }
  if ((g = bul(`(?<![\\w.,])${SAYI} (?:tane |adet |kutu )?(.+?) siparis (?:et|ver|gec|yap)\\w*$`))) {
    const [firma, ...fazla] = firmaBul(m);
    const soz = g[2].replace(firma?.kelime.k ?? /$^/, ' ');
    if (!firma || fazla.length) return sor('Siparişi hangi firmaya hazırlayayım? Firmanın adını da yazın.', null, 'siparisler');
    return urunIle(soz, (ad) => `${firma.ad} firmasından ${g[1]} adet ${ad} sipariş et`, (u) => yaz('siparis.taslak-olustur', { tedarikci_id: firma.id, kalemler: [{ ilac_id: u.id, istenen_adet: sayiOku(g[1]) }] }));
  }

  // ---- Araçla yapılamayan ama sık istenenler: yarım iş yapılmaz, doğru ekran açılır ----
  if (/\btransfer\w* (?:et|yap|gonder|olustur|baslat)\w*$/.test(d)) return sor('Şube transferini asistanla başlatamam. Transferler ekranında “Taslak oluştur” ile hazırlayın; gönderim ve teslim orada onaylanır.', null, 'transferler');
  if (/\bdepoya iade\b.*\b(?:et|yap|hazirla|olustur)\w*$/.test(d)) return sor('Depo iadesini asistanla oluşturamam. Depoya İade ekranında ürünü seçip iade belgesini hazırlayın.', null, 'depo-iade');
  if (/\biade (?:al|et|yap|baslat)\w*$/.test(d)) return sor('Satış iadesini asistanla yapamam; iade edilecek satışı ve ürünü sizin seçmeniz gerekir. İadeler ekranında “İade Başlat” düğmesini kullanın.', null, 'iadeler');
  if (/\bsayim\w* (?:baslat|ac|bitir|tamamla|kapat)\w*$/.test(d)) return sor(user.rol === 'kasiyer' ? 'Sayım başlatmaya yetkiniz yok. Bunu eczacı ya da yönetici yapar.' : 'Sayımı asistanla açıp kapatamam. Stok Sayımı ekranında “Yeni sayım başlat” düğmesini kullanın.', null, 'sayim');
  if (/(?:urun|ilac|olan|stok|musteri|fatura|satis|tedarikci|bunlar|hepsi)\w* (?:.* )?(?:sil|kaldir|temizle)\w*$/.test(d)) return sor('Kayıt silmeyi asistanla yapamam; geri alınamaz. İlgili ekranda kaydı kendiniz seçip silebilirsiniz.', null, /fatura/.test(d) ? 'faturalar' : /musteri/.test(d) ? 'musteriler' : 'ilaclar');
  if (/^(?:.* )?(?:yeni |bir |bi )(?:urun|ilac)(?: kart\w*| kayd\w*)? (?:ekle|ac|olustur|kaydet|tanimla)\w*$|^(?:urun|ilac)(?: kart\w*)? (?:ekle|ac|olustur|tanimla)\w*$/.test(d)) return sor('Yeni ürün kartını asistandan açamam; barkodu, fiyatı ve vergisi birlikte girilmelidir. İlaçlar ekranında “Yeni” düğmesini kullanın.', null, 'ilaclar');
  if (/\bvardiya\w* (?:ekle|yaz|degistir|sil)\w*$/.test(d)) return sor('Vardiya çizelgesini asistanla değiştiremem. Vardiya ekranından düzenleyin.', null, 'vardiya');

  // ---- Ürün ve stok ----
  // "majeziği b5 rafına koy"
  if ((g = bul('^(.+?) ([a-z]{1,2}-?\\d{1,4}[a-z]?) (?:raf\\w*|nolu rafa|y?[ae]) (?:koy|tasi|al|kaldir|yerlestir)\\w*$'))) {
    const raf = asilGrup(g, 2).toLocaleUpperCase('tr-TR');
    return urunIle(g[1], (ad) => `${ad} rafını ${raf} yap`, (u) => yaz('urun.raf-degistir', { ilac_id: u.id, raf_konumu: raf }));
  }
  if ((g = bul(`^(.*?) ?\\braf\\w*(?: yer\\w*)? ([a-z]{0,3}[- ]?\\d{0,4}[a-z]?) (?:${YAP}|tasi|koy|kaydir)(.*)$`)) && g[2].trim()) {
    const raf = asilGrup(g, 2).trim().toLocaleUpperCase('tr-TR').replace(/\s/g, '');
    return urunIle(g[1], (ad) => `${ad} rafını ${raf} yap`, (u) => yaz('urun.raf-degistir', { ilac_id: u.id, raf_konumu: raf }, !g[3].trim()));
  }
  if ((g = bul(`^(.*?) ?\\bkritik (?:stok|stog|seviye|esig|esik|duzey)\\w* (\\d{1,6}) ?(?:e|a|ye|ya)? ?(?:${YAP}|cikar|dusur|indir)$`)) && !(/(?:cikar|dusur|indir)$/.test(d) && !/\d ?(?:e|a|ye|ya) \S+$/.test(d))) return urunIle(g[1], (ad) => `${ad} kritik stoğunu ${g[2]} yap`, (u) => yaz('urun.kritik-stok-degistir', { ilac_id: u.id, kritik_stok: Number(g[2]) }));
  if ((g = goreliFiyat())) return g;
  if ((g = bul(`^(.*?) ?\\b(alis |maliyet )?fiyat\\w* ${TUTAR}(?: ?${LIRA})? ?(?:e|a|ye|ya)? ?(?:${YAP}|oldu)$`))) {
    const fiyat = paraCoz(g[3]);
    if (!(fiyat >= 0)) return sor('Fiyat sıfırdan küçük olamaz. Yeni fiyatı kontrol edin.');
    return urunIle(g[1], (ad) => `${ad} ${g[2] ? 'alış ' : ''}fiyatını ${g[3]} yap`, (u) => (g[2] ? yaz('urun.alis-fiyati-degistir', { ilac_id: u.id, alis_fiyati: fiyat }) : yaz('urun.fiyat-degistir', { ilac_id: u.id, satis_fiyati: fiyat })));
  }
  // "parol fiyat 45": yazılsın mı, soruluyor mu belli değil.
  if ((g = bul(`^(.+?) (?:satis )?fiyat\\w* ${TUTAR}(?: ?${LIRA})?$`)) && erisir('urun.fiyat-degistir')) {
    const cumle = (ad) => `${ad} fiyatını ${g[2]} yap`;
    return urunIle(g[1], cumle, (u) => sor(`${u.ad} için kayıtlı satış fiyatı ${lira(u.satis_fiyati ?? 0)}. Değiştirmek mi istiyorsunuz?`, [[`Fiyatı ${lira(paraCoz(g[2]))} yap`, cumle(u.ad)], ['Fiyatı göster', `${u.ad} fiyatı`]]));
  }
  if ((g = bul(`^(.+?) (?:adini|ismini) (.+?) (?:yap|olsun|olarak degistir|degistir)$`))) { const ad = buyuk(asilGrup(g, 2)); return urunIle(g[1], (u) => `${u} adını ${ad} yap`, (u) => yaz('urun.ad-degistir', { ilac_id: u.id, ad })); }
  if ((g = bul('^(.+?) barkod\\w* (\\d{8,14}) (?:yap|olsun|degistir)$'))) return urunIle(g[1], (ad) => `${ad} barkodunu ${g[2]} yap`, (u) => {
    const baska = db.prepare('SELECT ad FROM ilaclar WHERE barkod = ? AND id <> ?').get(g[2], u.id);
    return baska && erisir('urun.barkod-degistir') ? sor(`${g[2]} barkodu ${baska.ad} ürününde kayıtlı; bir barkod iki üründe olamaz. Hiçbir kaydı değiştirmedim.`, null, 'ilaclar') : yaz('urun.barkod-degistir', { ilac_id: u.id, barkod: g[2] });
  });
  if ((g = bul('^(.+?) kategori\\w* (.+?) (?:yap|olsun)$'))) { const kategori = buyuk(asilGrup(g, 2)); return urunIle(g[1], (ad) => `${ad} kategorisini ${kategori} yap`, (u) => yaz('urun.kategori-degistir', { ilac_id: u.id, kategori })); }
  if ((g = bul(`^(.*?)(?:icin )?(?<![\\w.,])${SAYI} (?:tane |adet )?(?:raf )?etiket\\w* (?:bas|yazdir|cikar|kuyruga)\\w*$`))) return urunIle(g[1], (ad) => `${ad} için ${g[2]} etiket bas`, (u) => yaz('etiket.kuyruga-ekle', { ilac_id: u.id, adet: sayiOku(g[2]) }));

  // Birimsiz ya da alansız söyleniş yalnız ürün adı kesin bulunursa ele alınır.
  const kesinUrun = (soz) => { const { satirlar, kalan } = urunSec(user, soz.replace(DOLGU, ' ').replace(/\s+/g, ' ').trim()); return satirlar.length && !kalan.length && !satirlar[0].yakin; };
  // "ventolini 120ye çek": birimi yazılmışsa fiyattır; yazılmamışsa fiyat mı stok mu olduğu sorulur.
  if (!ALAN_SOZU.test(d) && (g = bul(`^(.+?) (?<![\\w.,])${TUTAR}( ?${LIRA})? ?(?:e|a|ye|ya)? (?:cek|cikar|cikart|getir|yap|olsun)[a-z]{0,6}$`)) && kesinUrun(g[1])) {
    if (!erisir('urun.fiyat-degistir')) return YETKI_YOK;
    return urunIle(g[1], (ad) => `${ad} fiyatını ${g[2]} lira yap`, (u) => (g[3] ? yaz('urun.fiyat-degistir', { ilac_id: u.id, satis_fiyati: paraCoz(g[2]) })
      : sor(`${u.ad}: ${g[2]} yeni satış fiyatı mı, stok adedi mi?`, [[`Fiyatı ${lira(paraCoz(g[2]))} yap`, `${u.ad} fiyatını ${g[2]} lira yap`], ...(/^\d{1,6}$/.test(g[2]) ? [[`Stoğu ${g[2]} yap`, `${u.ad} stoğunu ${g[2]} yap`]] : [])])));
  }
  // "calpole 5 tane ekle": stok girişi de sipariş de olabilir.
  if (!ALAN_SOZU.test(d) && (g = bul(`^(.+?) ${SAYI} (?:tane |adet |kutu )?ekle[a-z]{0,4}$`)) && kesinUrun(g[1])) {
    const yerler = [['stok.duzelt', 'Stoğa ekle', (ad) => `${ad} stoğuna ${g[2]} adet ekle`], ['siparis.urun-ekle', 'Sipariş taslağına ekle', (ad) => `siparişe ${g[2]} adet ${ad} ekle`]].filter(([ad]) => erisir(ad));
    if (!yerler.length) return YETKI_YOK;
    return urunIle(g[1], (ad) => `${ad} ${g[2]} adet ekle`, (u) => sor(`${u.ad}: ${g[2]} adet nereye eklensin?`, yerler.map(([, etiket, cumle]) => [etiket, cumle(u.ad)])));
  }

  const NEDEN = [['Kırıldı', 'kırıldı'], ['Sayım farkı', 'sayım farkı'], ['Kayıp', 'kayıp']];
  const STOK = /\b(?:sto[kg]|aded)\w*/g;
  if (/\bsto[kg]/.test(d) && /%|\byuzde\b|\blira|\btl\b/.test(d)) return sor('Stok değişikliğini adetle yazın, örneğin “… stoğunu 12 yap”.');
  if ((g = bul(`^(.+?) (\\d{1,6}|${SAYI.slice(1, -1)}) (?:tane |adet |kutu )?(dus|eksilt|azalt|artir|arttir|ekle|cikar)(?:[a-z]{0,4})?(?:[ ,:]+(.+))?$`)) && (!/^(?:ekle|cikar)/.test(g[3]) || /\bsto[kg]/.test(g[1]))) {
    const [, ham, n, is] = g;
    const soz = ham.replace(STOK, ' ');
    const adet = (/^\d+$/.test(n) ? Number(n) : sayiOku(n)) * (/^(?:art|ekle)/.test(is) ? 1 : -1);
    const neden = g[4] && asilGrup(g, 4);
    return urunIle(soz, (ad) => `${ad} stoğundan ${n} adet ${is} ${neden ?? ''}`.trim(), (u) => {
      if (u.stok + adet < 0) return sor(`${u.ad} stokta ${u.stok} adet; ${n} adet düşülemez.`);
      if (!neden) return sor(`${u.ad}: ${u.stok} → ${u.stok + adet}. Nedenini de yazın ya da seçin:`, NEDEN.map(([e, x]) => [e, `${u.ad} stoğundan ${n} adet ${is} ${x}`]));
      return yaz('stok.duzelt', { ilac_id: u.id, yeni_stok: u.stok + adet, neden: buyuk(neden) });
    });
  }
  const sayimda = bul('^sayim\\w* (.+?) (-?\\d{1,7}) (?:yaz|gir|yap|olsun|say)\\w*$');
  // "3 değil 5 tane var": doğru sayı söylenmiştir. "Stoğunu sıfırla": yeni adet 0'dır.
  const duzeltilen = akis.sayim ? bul('^(.+?) (?:sto[kg]\\w* )?(\\d{1,6}) (?:tane|adet|kutu)(?: (?:var|olacak|olsun|yap))?(?:[ ,:]+(.+))?$') : null;
  const sifir = bul('^(.+?) sto[kg]\\w* sifirla()\\w{0,4}(?:[ ,:]+(.+))?$');
  if ((g = sayimda ?? duzeltilen ?? sifir ?? bul(`^(?:(.+?) )?(?:sto[kg]\\w*|aded\\w*) (-?\\d{1,7}) ?(?:(?:e|a|ye|ya)? ?(?:${YAP})|(?:e|a|ye|ya) (?:dusur|indir|cikar|yukselt)\\w*)(?:[ ,:]+(.+))?$`))) {
    const yeni = Number(g[2]);
    if (yeni < 0) return sor('Stok sıfırın altına düşürülemez. Raftaki gerçek adedi yazın.');
    const neden = sayimda ? 'Sayım farkı' : g[3] && buyuk(asilGrup(g, 3));
    return urunIle(g[1] ?? '', (ad) => (sayimda ? `sayımda ${ad} ${yeni} yaz` : `${ad} stoğunu ${yeni} yap ${neden ?? ''}`.trim()), (u) => (neden ? yaz('stok.duzelt', { ilac_id: u.id, yeni_stok: yeni, neden })
      : sor(`${u.ad}: ${u.stok} → ${yeni}. Nedenini de yazın ya da seçin:`, NEDEN.map(([e, x]) => [e, `${u.ad} stoğunu ${yeni} yap ${x}`]))));
  }
  return null;
}

const ALAN_SOZU = /\b(?:sto[kg]|fiyat|raf|kritik|barkod|kategori|siparis|tasla[kg]|etiket|gorev|not|hedef|kasa|fatura|vade|tahsil|borc|veresiye|gider|masraf|kampanya|odeme|havale|eft|nobet|vardiya|musteri|telefon|numara|dolap|derece|senet)\w*/;
const odemeYolu = (d) => (/\bnakit|kasadan|elden/.test(d) ? 'nakit' : /\bhavale|\beft|banka/.test(d) ? 'havale' : /\bkart|kredi/.test(d) ? 'kredi_karti' : null);

module.exports = { yazmaAnla, tarihDenetimi };
