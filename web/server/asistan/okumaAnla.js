// Sorunun kayıtlı bir okuma aracına kesin karşılığını bulur. Emin değilse null döner; o zaman eski yerel eşleştirici ya da model yanıtlar.
const { GENIS } = require('./genisOkuma');
const { urunAra, yazimFarki } = require('./aracKaydi');
const { sonUrun } = require('./urunSec');
const { yerelGun } = require('../zaman');
const { db } = require('../db');
const { giderSorusu } = require('./giderSorusu');
const { duz, kesmesiz, donemCoz, yakinDonem, yaklasanDonem, gunEkle, kisiBul, firmaBul, sayilariCevir } = require('./dil');

// Sık geçen konu kelimeleri: bir harfi yanlış yazılmışsa düzeltilir ("hareketlrini", "kampnya").
const KONU = ['hareketlerini', 'hareketleri', 'muadili', 'kampanya', 'kampanyalar', 'emanette', 'emanetler', 'nobet', 'nobetler', 'vardiya', 'transfer', 'hatirlatma', 'bildirim', 'bildirimler',
  'sicaklik', 'veresiye', 'gider', 'gideri', 'giderler', 'masraf', 'masraflar', 'gorevlerim', 'gorevler', 'satilmayan', 'sigorta', 'banka', 'bankada', 'hedef', 'hedefe', 'recete', 'fatura', 'faturalar', 'siparis', 'personel', 'kapanis', 'karsilastir'];
const ESKI_ONCE = new Set(['gider.ozet', 'rapor.kar', 'rapor.zam', 'satis.liste', 'tedarikci.bilgi']);
const DOLGU = /\b(?:bana|bi|bir|su|bu|o|ne|neler|nedir|var|varmi|mi|mu|kac|tane|adet|kutu|goster|goster(?:ir|sene)|listele|soyle|bak|ver|bul|kadar|zaman|icin|ile|ve|de|da|en|son|cok|peki|urunun|ilacin|urun|ilac|olan|hangi|hangileri|nerede|nerde)\b/g;
const temiz = (s) => s.replace(DOLGU, ' ').replace(/[?!.,]/g, ' ').replace(/\s+/g, ' ').trim();
// Kısa gider yazımları yalnız bilinen eksik harflerle düzeltilir; giden/gide/gelir gerçek sözcüklerdir.
const GIDER_YAZIMI = new Map([['gder', 'gider'], ['gidr', 'gider'], ['gier', 'gider'], ['gidrler', 'giderler']]);
const duzelt = (d) => d.split(' ').map((k) => GIDER_YAZIMI.get(k) ?? (k.length < 5 || KONU.includes(k) ? k : KONU.find((x) => !x.startsWith('gider') && x.length >= 5 && x[0] === k[0] && Math.abs(x.length - k.length) <= 1 && yazimFarki(k, x, 1) <= 1) ?? k)).join(' ');
const sor = (yanit, secenekler, sayfa) => ({ yanit, secenekler: secenekler?.map(([etiket, soru]) => ({ etiket, soru })), sayfa });

function varsayilanDonem(ad) {
  const n = yerelGun();
  return ad === 'bugun' ? { baslangic: n, bitis: n } : ad === 'son_90' ? { baslangic: gunEkle(n, -89), bitis: n } : { baslangic: n.slice(0, 8) + '01', bitis: n };
}

// Müşteri soruları: yalnız bu ekranda yanıtlanır, dış hizmete gitmez.
const musteriTelefonlari = () => db.prepare("SELECT telefon FROM musteriler WHERE telefon IS NOT NULL AND telefon <> ''").all().map((r) => r.telefon);
function kisiSorusu(user, m, d) {
  const rakam = m.replace(/[\s.()-]/g, '');
  const kimlik = /(?<!\d)[1-9]\d{10}(?!\d)/.exec(rakam)?.[0];
  const telefon = /(?<!\d)(?:\+?90)?0?5\d{9}(?!\d)/.exec(rakam)?.[0];
  if (kimlik && !/^90/.test(kimlik) && /\b(?:tc|kimin|kim|hasta|recete|musteri)\w*/.test(d)) return { ad: 'musteri.ara', girdi: { sorgu: kimlik } };
  if (telefon && /\b(?:kimin|kim|numara|musteri|ara|tel)\w*/.test(d)) {
    // Kayıttaki yazım farklı olabilir ("0532 111 22 33", "+90532…"): rakamlar karşılaştırılır, arama kayıttaki yazımla yapılır.
    const kayitli = musteriTelefonlari().find((t) => t.replace(/\D/g, '').slice(-10) === telefon.slice(-10));
    return { ad: 'musteri.ara', girdi: { sorgu: kayitli ?? telefon } };
  }
  const konu = [
    [/\bborc\w*|\bveresiye\w*|\bhesab\w*|\bbakiye\w*/, 'veresiye.hesap'],
    [/\b(?:ilac\w*|urun\w*|ne)\b.*(?:kullan|al(?:mis|iyo|di)|satin)|\baldi(?:gi|klari)\w*|\brecete\w*/, 'musteri.aldiklari'],
    [/\btel(?:efon\w*)?\b|\bnumara\w*|\bkart\w*|\bbilgi\w*|\bpuan\w*|\badres\w*/, 'musteri.bilgi'],
  ].find(([desen]) => desen.test(d));
  if (!konu || /\bkac (?:kisi|musteri)|\bolan(?:lar)? kim/.test(d)) return null;
  const { tam, adaylar } = kisiBul(m);
  if (!tam.length && !adaylar.length) return null;
  if (!tam.length && firmaBul(m).length) return null;
  // "Ayşe Yılmaz geçen ay ne aldı": yalnız o dönem.
  const donem = konu[1] === 'musteri.aldiklari' ? donemCoz(m) : null;
  if (tam.length === 1) return { ad: konu[1], girdi: { musteri_id: tam[0].id, ...(donem && aralik(donem)) }, etiket: donem?.etiket };
  if (tam.length > 1) return { cok: tam.slice(0, 5).map((k) => ({ ad: konu[1], girdi: { musteri_id: k.id } })) };
  const SONEK = { 'veresiye.hesap': 'borcu ne', 'musteri.aldiklari': 'hangi ilaçları almış', 'musteri.bilgi': 'telefonu ne' }[konu[1]];
  // Tek aday olsa bile yalnız ön ad yazıldıysa kişi tahmin edilmez.
  return sor('Hangi müşteri?', adaylar.slice(0, 5).map((k) => [k.ad, `${k.ad} ${SONEK}`]), 'musteriler');
}

// Gider sorusunda dönem ve soru sözleri çıkınca kalan: tür ("kargo") ya da kişi. Boşsa bütün giderler soruluyordur.
const GIDER_KOKU = /^(kira|elektri[kg]|su|dogalgaz|internet|telefon|maas|avans|vergi|stopaj|kargo|muhasebe|sigorta|temizlik|yemek|kirtasiye|benzin|fatura)(?:y?[iae]|lar[ia]?|ler[ie]?|n[ia]|s[iu]n?[iae]?|mizi?|miza?|y?[iu]n|[iu]n[iu]n)?$/;
const GIDER_COZUMLEME = /\b(?:gore|karsilastir\w*|art\w*|azal\w*|dagil\w*|ortalama\w*|yuksek|buyuk|fazla|kalem\w*|tur\w*|kategori\w*|gelir\w*|ciro\w*|satis\w*|kar\w*|onay\w*|liste\w*|kayit\w*|dokum\w*|sabit|degisken)\b/;
const giderKalani = (s) => temiz(s.replace(/\bsu (?=(?:gider|masraf|fatura|para))/g, 'suya ').replace(/\bne kadar\w*/g, ' ').replace(/\bkac (?:bin|1000)\b/g, 'kac').replace(/dogal gaz/g, 'dogalgaz')
  .replace(/\b(?:gider\w*|masraf\w*|harca\w*|kac\w*|para\w*|lira\w*|tl|bin|ode\w*|yaz\w*|yap\w*|et(?:tik|tim|mis\w*)|ol(?:du|mus|an)\w*|tut(?:tu|mus|ar)\w*|git(?:ti|mis)\w*|gir(?:di|dik|dim|mis)\w*|kaydet\w*|toplam\w*|durum\w*|biz\w*|ben\w*|eczane\w*|dukkan\w*|ucret\w*|bedel\w*|icin|kadar\w*|genel|butun|tum|sadece|yalniz\w*|simdiye|lutfen|acaba|peki)\b/g, ' ').replace(/\b(\S+) fatura\w*/g, '$1').replace(/^[\s'’]+/, ''));

function ozelSoru(user, m, d, donem, onceki) {
  let g;
  const dn = donem && aralik(donem);
  if (/\b(?:hava|yagmur|sicak mi|kar yag)\w*/.test(d) && /\b(?:nasil|olcak|olacak|durumu|yagacak|yagcak)\b/.test(d) && !/dolap/.test(d)) return sor('Hava durumu bilgisi programda yok. Eczanenin stok, satış, fatura ve görev kayıtlarını sorabilirsiniz.');
  // Başka şube: asistan yalnız oturumun şubesini okur; öteki şubenin rakamı hiçbir yanıtta geçmez.
  if ((g = /\b(tum|butun|diger|oteki|baska|her|hepsi|[a-z]+) sube(?:ler\w*|si\w*|de\w*|nin|ye)?\b/.exec(d)) && !/^(?:bu|bizim|kendi|hangi|kac|yeni|bir|toplam|ve|ile)$/.test(g[1])) {
    const kendi = duz(db.prepare('SELECT ad FROM subeler WHERE id = ?').get(user.sube_id)?.ad ?? '').split(' ');
    if (!kendi.includes(g[1])) return sor('Yalnız oturumunuzun açık olduğu şubenin kayıtlarını okuyabilirim. Öteki şube için üst menüden o şubeye geçin ya da şube ekranlarını kullanın.', null, 'subeler');
  }
  if (/\bzam gun\w*/.test(d)) return sor('Zam günü hazırlık listesi kendi ekranında tutulur; ürünleri ve etiketleri oradan hazırlayabilirsiniz.', null, 'zam-gunu');
  // En büyük gider ve iki dönemin karşılaştırması: ayın toplamı bunların yanıtı değildir.
  const ozelGider = giderSorusu(d, donem, { kalani: giderKalani, turu: (kalan) => GIDER_KOKU.exec(kalan)?.[1].replace(/g$/, 'k') });
  if (ozelGider) return ozelGider;
  const giderSoru = duzelt(donem?.kalan ?? d);
  const giderTuru = giderKalani(giderSoru);
  const giderSozu = /\b(?:gider|masraf|harcad[iu][mk]|harcam[iu]s[iu][mz])\w*/.test(d);
  // "Hasan Öztürk ne kadar harcadı" müşterinin alışverişidir; eczanenin gideri onun yerine söylenmez.
  if (/\bne kadar|\bkac (?:para|lira|tl)/.test(d) && (/\bharca(?:di|mis|r|yor)(?:lar)?\b/.test(d) || (/\bharca/.test(d) && kisiBul(m).tam.length)) && giderTuru) {
    const kisi = kisiBul(m).tam;
    return sor('Bir müşterinin toplam harcamasını buradan hesaplayamıyorum; eczanenin gider toplamı da bunun yerine geçmez. Aldığı ürünleri gösterebilirim.', kisi.length === 1 ? [[`${kisi[0].ad} · aldıkları`, `${kisi[0].ad} ${donem?.etiket ?? ''} hangi ilaçları almış`.replace(/ +/g, ' ')]] : null, 'musteriler');
  }
  // "kargo gideri bu ay", "elektriğe ne kadar gider yazdık": yalnız o türün giderleri toplanır.
  const turKoku = giderTuru && GIDER_KOKU.exec(giderTuru)?.[1].replace(/g$/, 'k');
  const TUTAR_SORUSU = /\bne kadar|\bkac(?:ti)?\b|\btoplam/;
  if (giderSozu && turKoku && !donem?.ileri) return { giderAra: { soz: turKoku, ...aralik(donem ?? varsayilanDonem('bu_ay')), etiket: donem?.etiket ?? 'Bu ay' } };
  if (giderSozu && giderTuru && TUTAR_SORUSU.test(d) && !GIDER_COZUMLEME.test(giderTuru)) return sor(`Sorduğunuz gider için ayrı bir rakam bulamadım; bütün giderlerin toplamını onun yerine söylemiyorum. Gideri türüyle sorun, örneğin “bu ay kargo gideri ne kadar”.`, null, 'giderler');
  if ((giderSozu && !giderTuru && TUTAR_SORUSU.test(d)) || /\bgider\w* topla|\btoplam gider|\b(?:ne kadar|kac (?:para|lira|tl)) (?:gider|masraf|harca)|\b(?:gider|masraf)\w* (?:yap|et|ol)(?:tik|tim|mis|du|tu|ti)\w*/.test(d) || /^(?:gider|masraf)(?:l[ae]r\w*|im\w*|i|imiz)?$/.test(temiz(giderSoru.replace(/\b(?:benim|bizim|toplam\w*|durum\w*)\b/g, ' ')))
    || (/\b(?:kira|elektrik|dogalgaz|internet|maas|vergi|kargo)\w*/.test(d) && /\b(?:ne kadar|kac (?:lira|para|tl))\b/.test(d) && /\bode(?:dik|dim|mis)/.test(d))) {
    const ay = (donem?.baslangic ?? yerelGun()).slice(0, 7);
    // Hazır toplam yalnız ayın tamamı içindir; başka her dönemin giderleri gün gün toplanır.
    const tamAy = !donem || (donem.baslangic.endsWith('-01') && donem.bitis.slice(0, 7) === ay && / ay$|^\p{L}+ \d{4}$/u.test(donem.etiket));
    if (!tamAy && !donem.ileri) return { giderAra: { ...aralik(donem), etiket: donem.etiket } };
    return { ad: 'gider.ozet', girdi: { ay }, etiket: donem?.etiket };
  }
  // "selçuğa ne sipariş verdik": firmanın son siparişinin içeriği.
  if (/\bsiparis\w*/.test(d) && /\b(?:ver|gec|et)(?:dik|dim|mistik|mistim|misiz|digimiz|digim|tik|tigimiz|tim)\w*|\bverilen\b/.test(d) && !/\bkac\b/.test(d)) {
    const firmalar = firmaBul(m);
    if (firmalar.length === 1) {
      const s = db.prepare('SELECT id FROM siparisler WHERE sube_id = ? AND tedarikci_id = ? ORDER BY id DESC LIMIT 1').get(user.sube_id, firmalar[0].id);
      return s ? { ad: 'siparis.detay', girdi: { siparis_id: s.id }, ek: ' Bu firmaya verilen en son sipariştir.' } : { ad: 'siparis.liste', girdi: {}, ek: ` ${firmalar[0].ad} için kayıtlı sipariş yok.` };
    }
  }
  if (/\bkdv\b/.test(d) && /\b(?:kac|ne|orani|yuzde)\w*/.test(d) && !/fatura|donem|\bay\b|odedi/.test(d)) return sor('KDV oranı ürüne göre değişir; ben oran söylemem. Bir ürünün programa yazılmış KDV oranı, Stok ve Miat ekranındaki ürün kartında yazar.', null, 'ilaclar');
  if (/\betkiles\w*/.test(d)) {
    const urunler = d.replace(/\betkiles\w*|\bile\b|\bilac\w*|\bbirlikte\b/g, ' ').split(/\s+/).filter((k) => k.length >= 4).map((k) => urunAra(user, k)[0]).filter(Boolean);
    return { ad: 'urun.etkilesim', girdi: {}, etkilesim: urunler };
  }
  if ((g = /\b([a-z]\d{2}(?:\.\d{1,2})?)\b/.exec(d)) && /\bicd\w*|\btani kod/.test(d)) return { ad: 'urun.icd', girdi: { sorgu: g[1].toUpperCase() } };
  if (/hediye cek|cekin\w*de|ceki kod/.test(d) && (g = /\b([a-z]+[-]?\d+[a-z\d-]*|\d{4,})\b/.exec(d))) return { ad: 'satis.hediye-ceki', girdi: { kod: g[1].toUpperCase() } };
  if (/\biptal\b.*\bsatis|\bsatis\w* .*\biptal/.test(d) && /\bvar ?mi|\bkac|\bhangi|\bedilen|\bliste|\bne/.test(d)) return { ad: 'satis.liste', girdi: dn ?? varsayilanDonem('bugun'), iptal: true, eski: true };
  if (/\biade\b/.test(d) && /\bkac|\bne kadar|\bvar ?mi|\baldik/.test(d) && !/depo|fatura/.test(d)) return { ad: 'iade.liste', girdi: dn ?? varsayilanDonem('bu_ay'), eski: true };
  if (/\btaslak siparis\w* .*(?:ne|icin|goster|var)|\btaslakta\w* ne/.test(d)) return { taslakIcerik: true };
  if (/\bveresiye\w* .*(?:toplam|ne kadar|kac(?! (?:kisi|musteri)))|\btoplam veresiye|\balaca\w* .*veresiye/.test(d)) return { ad: 'veresiye.liste', girdi: {}, eski: true };
  if (/\bciro\w*|\bsatis\w*/.test(d) && /\balis\w*/.test(d) && /karsilastir|fark|yan yana|kiyasla/.test(d)) return { cok: [{ ad: 'satis.uzun-donem', girdi: dn ?? varsayilanDonem('bu_ay') }], alis: true };
  if (/\bexcel\w*|\bcsv\b|\bpdf\w* (?:ver|indir|yap|olarak)/.test(d)) return sor('Listeyi buradan dosya olarak veremem. İlgili ekranı açıp oradaki indirme düğmesini kullanın; satış ve stok raporlarının dosyası Raporlar ekranındadır.', null, 'raporlar');
  if (/\brapor\w* .*\b(?:hazirla|cikar)\w*|\bmuhasebeci\w*/.test(d) && !/\bkac|\bne kadar/.test(d)) {
    const s = dn ?? varsayilanDonem('bu_ay');
    return { ad: 'rapor.muhasebe', girdi: s, ek: ' Raporun dosyasını Aylık Rapor bölümünden indirip muhasebecinize siz iletebilirsiniz.', sayfa: 'raporlar' };
  }
  if (/\bdiyabet|\btansiyon|\bkolesterol|\bagri kesici|\bantibiyotik/.test(d) && /\braf|\bnerede|\bnerde|\bvar ?mi/.test(d)) return sor('Ürünleri hastalığa göre süzemiyorum. Ürünün ya da etken maddenin adını yazarsanız rafını ve stoğunu söylerim.', null, 'ilaclar');
  // "sel2026001 faturasını bul", "f5 faturasını özetle"
  if (/\bfatura\w*|\bvade\w*/.test(d) && (!/\bkac|\bne kadar/.test(d) || /\b[a-z]+\d/.test(d)) && (g = (kesmesiz(m).match(/[\p{L}\d-]+/gu) ?? []).find((k) => k.length >= 4 && /\d/.test(k) && !/^20\d\d$/.test(k)))) {
    const no = duz(g).toUpperCase();
    const f = db.prepare("SELECT id FROM faturalar WHERE sube_id = ? AND fatura_no IS NOT NULL AND (UPPER(fatura_no) = ? OR ? LIKE UPPER(fatura_no) || '%') ORDER BY id DESC LIMIT 1").get(user.sube_id, no, no);
    if (f) return { ad: 'fatura.detay', girdi: { fatura_id: f.id } };
    if (/\bfatura/.test(d) && !/lira|\btl\b/.test(d)) return sor(`“${g}” numaralı bir fatura bulamadım. Numarayı kontrol edin ya da Faturalar ekranında arayın.`, null, 'faturalar');
  }
  if (/\bfatura\w*/.test(d) && (g = /(\d[\d.]*(?:,\d{1,2})?) ?(?:tl|lira)/.exec(d))) return { tutarliFatura: require('./dil').paraCoz(g[1]) };
  // "en acili hangisi" → "onu göster", "ilkini aç"
  if (/^(?:peki )?(?:onu|bunu|ilkini|birincisini|en acilini) (?:goster|ac|getir)\w*$/.test(d)) return { ilki: onceki };
  if ((g = /^(.+?) (barkod\w*|etken madde\w*)(?: no\w*| numara\w*)? ?(?:ne|nedir|kac|goster|soyle|yaz)?$/.exec(d)) && temiz(g[1])) {
    return { urunKarti: temiz(g[1]), alan: g[2].startsWith('barkod') ? 'barkod' : 'etken_madde' };
  }
  if ((g = /^(.+?) (?:recetesiz|receteli|receteyle) ?m[iı]\w*(?: satil\w*)?$/.exec(d)) && temiz(g[1])) return { urunKarti: temiz(g[1]), alan: 'receteli' };
  if (/\bnot\w*\b/.test(d) && /\bne yaz|\boku\b|\bgoster/.test(d) && !/vardiya|fatura/.test(d)) return { urunNotu: temiz(d.replace(/\bn[iu]n\b|\b[iu]n\b|\bnot\w*|\byaziyo\w*|\byazili|\boku/g, ' ')) };
  return null;
}

// Cümlede adı geçen ürünler; benzer yazım, etken madde ya da kategori rastlantısı sayılmaz.
const SORU_SOZU = /\b(?:sat\w*|ciro\w*|kac\w*|para\w*|lira\w*|tl|ne|kadar|kar|kari\w*|karim\w*|et(?:tik|tim|mis\w*)|yap(?:ti|tik|tim|mis\w*)|kazan\w*|toplam\w*|kampanya\w*|indirim\w*|ol(?:du|mus)\w*|bugun\w*|gecti|gitti|cikti|adedi|kalem\w*|musteri\w*|kisi\w*|nakit\w*|kart\w*|gun\w*|hafta\w*|bizim|hic|urunler\w*)\b/g;
function adiGecenUrunler(user, k) {
  const soz = temiz(k.replace(SORU_SOZU, ' ')).replace(/\b(\d+)(?:[dt]en|[dt]an|[dt]e|[dt]a|y?[iu]n?|y?[ea])\b/g, '$1');
  if (soz.length < 3) return [];
  const uyan = (x) => adiUyan(urunAra(user, x), x).filter((r) => !r.yakin);
  return [uyan(soz), ...soz.split(' ').filter((x) => x.length >= 4).map(uyan)].find((x) => x.length) ?? [];
}

// Sık sorulan ama tek araçla yanıtlanmayan ya da dönemi, ürünü, firması ayrıca okunması gereken sorular.
function kalipSoru(user, m, d, donem) {
  const k = donem ? duzelt(donem.kalan) : d;
  const urunlu = (isle, soru) => {
    const u = adiGecenUrunler(user, k);
    if (!u.length) return null;
    return u.length > 1 ? sor('Hangi ürün?', u.slice(0, 5).map((x) => [x.ad, soru(x.ad)]), 'ilaclar') : isle(u[0]);
  };
  const donemSozu = donem?.etiket ?? '';
  // "calpolden dün ne kadar kâr ettik": ürünün kendi kârı.
  if (/\b(?:kar|kari|karimiz|karliligi)\b/.test(k) && !/\b(?:hangi\w*|en|marj\w*|oran\w*)\b/.test(k)) {
    const y = urunlu((u) => ({ urunKari: { ad: u.ad, ...aralik(donem ?? varsayilanDonem('bu_ay')), etiket: donem?.etiket } }), (ad) => `${ad} ${donemSozu} ne kadar kâr ettik`);
    if (y) return y;
    if (donem?.yazili) return { ad: 'rapor.kar', girdi: aralik(donem), etiket: donem.etiket };
  }
  // "bu ay calpol cirosu ne kadar": ürünün kendi cirosu; satılan adet onun yerine geçmez.
  if (/\bciro\w*/.test(k) && !/\b(?:hangi\w*|en|hedef\w*|kart\w*|nakit\w*)\b/.test(k) && !donem?.ileri) {
    const y = urunlu((u) => ({ urunKari: { ad: u.ad, ciro: true, ...aralik(donem ?? varsayilanDonem('bu_ay')), etiket: donem?.etiket } }), (ad) => `${ad} ${donemSozu} cirosu ne kadar`);
    if (y) return y;
  }
  // "dün kaç tane calpol sattık": sayı sözü ile fiilin arasında ürün adı var.
  if (/\bkac (?:tane |adet |kutu )?(?!sat)\w+.* (?:sat(?:t|il)\w*|gitti|cikti)|\bsat\w*|\bciro\w*/.test(k) && /\bkac\b|\bne kadar\b|\bciro/.test(k) && !/\b(?:kaca|en cok|kart\w*|nakit\w*|musteri\w*|fiyat\w*)\b/.test(k) && !donem?.ileri) {
    const y = urunlu((u) => ({ ad: 'satis.urun-adedi', girdi: { ilac_id: u.id, ...aralik(donem ?? varsayilanDonem('bu_ay')) }, urun: u.ad, etiket: donem?.etiket }), (ad) => `${ad} ${donemSozu} kaç tane sattık`);
    if (y) return y;
  }
  // "kirayı ödedik mi", "elektriğe ne kadar ödedik": gider kaydı aranır; firma ve fatura ödemesi değildir.
  let g = /\b(kira|elektri[kg]|su|dogal ?gaz|internet|telefon|maas|vergi|kargo|muhasebe|sigorta|temizlik|yemek)(?:y?[iae]|lar[ia]?|n[ia]|s[iu]n[ia]?|mizi?|miza?)?(?: (?:fatura|para|ucret)\w*)? (?:(?:ne kadar|kac (?:para|lira|tl)) )?(?:ode(?:dik|dim|mis\w*|ndi|nmis)|yat(?:ir(?:dik|dim)|ti))(?: ?m[iu]\w*)?$/.exec(k);
  if (g && !firmaBul(m).length) return { giderAra: { soz: g[1].replace(/g$/, 'k'), ...aralik(donem ?? varsayilanDonem('bu_ay')), etiket: donem?.etiket ?? 'Bu ay' } };
  // "bu ay ne kadar ödeme yaptık": firmalara yapılmış ödemeler; yaklaşan vadeler değildir.
  if (/\bodeme\w* (?:\w+ )?(?:yap(?:tik|tim|ildi|mis\w*)|et(?:tik|tim))\b|\byap(?:ilan|tigim\w*) odeme\w*|\b(?:ne kadar|kac (?:lira|para|tl)) ode(?:dik|dim|mis\w*)\b/.test(k) && !/\b(?:kart\w*|nakit\w*|musteri\w*|tahsil\w*|vade\w*|fatura\w*|gider\w*)\b/.test(k)) {
    const firmalar = firmaBul(m);
    if (firmalar.length > 1) return sor('Hangi firma?', firmalar.slice(0, 5).map((f) => [f.ad, `${f.ad} ${donemSozu} ne kadar ödedik`]), 'tedarikciler');
    const ad = temiz((firmalar[0] ? k.replace(firmalar[0].kelime.k, ' ') : k).replace(/\b(?:odeme\w*|ode(?:dik|dim|mis\w*)|yap\w*|et(?:tik|tim)|kac|lira|para|tl|toplam\w*|biz|firma\w*|depo\w*|ecza\w*|liste\w*)\b/g, ' '));
    if (!ad) return { odemeler: { firma: firmalar[0], ...aralik(donem ?? varsayilanDonem('bu_ay')), etiket: donem?.etiket ?? 'Bu ay' } };
  }
  // "calpol siparişi nerede kaldı": ürünün geçtiği siparişler.
  if (/\bsiparis\w*/.test(k) && /\b(?:nerede|nerde|ne durumda|geldi|gelmis|ne zaman|var ?mi|verdik|kaldi)\b/.test(k) && !firmaBul(m).length) {
    const y = urunlu((u) => ({ urunSiparisi: { id: u.id, ad: u.ad } }), (ad) => `${ad} siparişi nerede kaldı`);
    if (y) return y;
  }
  // "son gelen fatura kimden", "alliancedan en son ne aldık", "en son hangi fatura geldi"
  if (/\b(?:(?:en )?son|en yeni) (?:gelen |giren |alinan )?fatura(?:yi|miz|si)?\b(?!lar)|\ben son (?:hangi |ne )?fatura|\ben son (?:ne|hangi urun\w*) (?:al(?:dik|dim|mis\w*)|geldi)/.test(k) && !/\b(?:odenen|odedi\w*|vade\w*|\d+)\b/.test(k)) {
    const firmalar = firmaBul(m);
    if (firmalar.length > 1) return sor('Hangi firma?', firmalar.slice(0, 5).map((f) => [f.ad, `${f.ad} son gelen fatura`]), 'tedarikciler');
    // Kayıtlı olmayan firma adı yok sayılıp başka firmanın faturası gösterilmez.
    const ad = temiz(k.replace(/\b(?:en|son|yeni|gelen|giren|alinan|fatura\w*|hangi\w*|urun\w*|ne|kimden|kimin|kim|al(?:dik|dim|mis\w*)|geldi|gelmis|firma\w*|depo\w*|bize|biz|goster|ac|nedir|kac\w*|kadar|tutar\w*|lira\w*|para\w*|tl|icinde|var|neler)\b/g, ' '));
    if (!firmalar.length && ad.length > 2) return adiGecenUrunler(user, ad).length ? null : { yanit: `“${ad}” adında kayıtlı firma bulamadım. Firmanın kayıttaki adını yazın.`, sayfa: 'tedarikciler' };
    return firmalar.length || /\bfatura/.test(k) ? { sonFatura: { firma: firmalar[0]?.ad } } : null;
  }
  // "ocak nöbetleri", "3 ocak nöbeti kimde": liste sorulan döneme süzülür.
  if (/\bnobet\w*/.test(d) && !/\bgecmis\b/.test(d)) {
    const y = yaklasanDonem(m);
    if (y) return { ad: 'nobet.liste', girdi: aralik(y), etiket: y.etiket };
  }
  if (GENIS.get('rapor.hedef-durumu').anla.test(d)) {
    const ay = yakinDonem(m)?.baslangic.slice(0, 7);
    if (ay && ay !== yerelGun().slice(0, 7)) return { hedefAy: ay };
  }
  if (GENIS.get('vardiya.liste').anla.test(d) && !/\bnot/.test(d)) {
    const y = yaklasanDonem(m);
    if (y) return { ad: 'vardiya.liste', girdi: { tarih: y.baslangic, ...(y.bitis !== y.baslangic && { bitis: y.bitis }) }, etiket: y.etiket };
  }
  // "calpolde kampanya var mı": ürünün kendisine ya da kategorisine açılmış kampanya.
  if (/\bkampanya\w*|\bindirim\w*/.test(k) && /\bvar ?mi|\bne\b|\bhangi|\bkac/.test(k)) {
    const y = urunlu((u) => ({ urunKampanyasi: { id: u.id, ad: u.ad } }), (ad) => `${ad} için kampanya var mı`);
    if (y) return y;
  }
  if (/\bhangi (?:urun|ilac)\w* .*(?:indirim|kampanya)|\b(?:indirim|kampanya)(?:de|li|da|daki|deki|li olan)? (?:olan )?(?:urun|ilac)\w*/.test(k)) return { ad: 'satis.kampanyalar', girdi: {} };
  g = /^(?:bizim |bizdeki |eczanedeki |stoktaki )?en (pahali|ucuz) (?:(\d{1,2}) )?(?:urun\w*|ilac\w*)(?: (?:ne|nedir|hangisi|kac\w*|goster|listele))*$/.exec(k)
    ?? /^(?:satis )?fiyati en (yuksek|pahali|dusuk|ucuz) (?:olan )?(?:(\d{1,2}) )?(?:urun\w*|ilac\w*)(?: (?:ne|nedir|hangisi|kac\w*|goster|listele))*$/.exec(k);
  if (g) return { ucFiyat: { pahali: /^(?:pahali|yuksek)$/.test(g[1]), adet: Math.min(25, Math.max(1, Number(g[2]) || 5)) } };
  return null;
}

// Yalnız ürün sıralaması: personel, saat, kategori gibi başka bir söz geçiyorsa eşleşmez.
const SIRALAMA_SOZU = /^(?:en|cok|sat(?:an|ilan|ti|mis)\w*|urun\w*|ilac\w*|ne|neler|nedir|hangi(?:si|leri)?|listele|goster|soyle|biz\w*|tane|liste\w*|\d{1,2}|on|yirmi)$/;
const urunSiralamasiMi = (d) => /\ben cok\b/.test(d) && /\bsat/.test(d) && temiz(d).split(' ').every((k) => !k || SIRALAMA_SOZU.test(k));

function okumaAnla(user, metin, onceki = []) {
  const m = sayilariCevir(metin).replace(/[?!.]+$/, '');
  const tamD = duzelt(duz(m));
  // Dönem çıkarılınca kalan metin de aynı yazım düzeltmelerini taşımalı.
  const donem = donemCoz(tamD);
  const kisi = kisiSorusu(user, m, tamD);
  if (kisi) return { ...kisi, once: true };
  const ek = kalipSoru(user, m, tamD, donem);
  if (ek) return { ...ek, once: true };
  if (/\b(?:lavabo|banyo|su) gideri (?:tikan\w*|ak\w*)|\b(?:iyi|kotu|hizli|yavas) gider\b/.test(tamD)) return { yanit: 'Buradaki “gider” bir masraf kaydı anlamında değil. Programdaki gider kayıtlarını dönem ve tür belirterek sorabilirsiniz.', once: true };
  const ozel = ozelSoru(user, m, tamD, donem, onceki);
  // eski: şube toplamlarının hazır yanıtı varsa o kullanılır; yoksa buraya dönülür.
  if (ozel) return { ...ozel, once: !ozel.eski };
  const d = donem ? duzelt(donem.kalan) : tamD;

  // Yalnız dönem söylendi ("peki geçen yıl"): önceki geniş okumanın dönemi değişir.
  if (donem && !temiz(d) && onceki.length) {
    for (const eski of onceki) {
      const x = okumaAnla(user, eski, []);
      if (x?.enBuyukGider || x?.giderKiyasi) return okumaAnla(user, `${metin} ${x.giderKiyasi ? 'gider arttı mı' : `en ${x.enBuyukGider.az ? 'küçük' : 'büyük'} ${x.enBuyukGider.soz || ''} gider`}`, []);
      if (x?.ad === 'gider.ozet') return okumaAnla(user, `${metin} giderler`, []);
      if (x?.ad && !x.once && GENIS.get(x.ad).donem) return { ...x, girdi: { ...x.girdi, baslangic: donem.baslangic, bitis: donem.bitis }, once: true };
      if (temiz(duz(eski))) break;
    }
  }
  // 90 günden eski ya da uzun satış soruları ayrı araçtan okunur.
  const satisSorusu = donem && !donem.ileri && /\b(?:sat|ciro|kazan)\w*/.test(d) && !/kar\b/.test(d);
  const uzunDonem = () => ({ ad: 'satis.uzun-donem', girdi: aralik(donem), once: true });
  // "bu yıl en çok satan ürün": dönem toplamı değil ürün sıralaması istenir (kısa dönemleri hazır özet karşılar).
  if (satisSorusu && donem.baslangic === `${yerelGun().slice(0, 4)}-01-01` && /^20\d\d$/.test(donem.etiket) && urunSiralamasiMi(d)) {
    const adet = Math.min(25, Math.max(1, Number(/\d+/.exec(d)?.[0]) || 10));
    return { ad: 'satis.en-cok', girdi: { ...aralik(donem), adet }, etiket: donem.etiket, once: true };
  }
  if (satisSorusu && (donem.yazili || donem.baslangic < gunEkle(yerelGun(), -89))) return uzunDonem();

  const uyan = [...GENIS.values()].filter((t) => t.anla?.test(tamD) && (!t.kosul || t.kosul(donem)));
  for (const t of uyan.sort((a, b) => agirlik(b, tamD) - agirlik(a, tamD))) {
    // Kalıp kelime ortasında biterse eki de çıkarılır (“sattık” → “tık” ürün adı sanılmasın).
    const kalan = temiz(d.replace(new RegExp(`(?:${t.anla.source})[a-z]*`), ' '));
    const girdi = { ...t.hazirla?.(donem), ...(t.donem && aralik(donem ?? varsayilanDonem(t.donem))) };
    if (t.urun) {
      const urunler = kalan.length >= 3 ? adiUyan(urunAra(user, kalan), kalan) : [];
      const tek = urunler.length ? urunler : kalan.split(' ').filter((k) => k.length >= 4).map((k) => adiUyan(urunAra(user, k), k).filter((r) => !r.yakin)).find((x) => x.length)
        // “Bugün ne kadar sattık” ürün adı yoksa bütün satışları sorar; önceki ürüne bağlanmaz.
        ?? (/ne kadar sat/.test(d) ? [] : oncekiUrun(user, onceki, kalan));
      if (!tek.length) continue;
      if (tek.length > 1) return { ...sor('Hangi ürün?', tek.slice(0, 5).map((u) => [u.ad, metinDegistir(m, u.ad, t)]), t.sayfa), once: true };
      girdi.ilac_id = tek[0].id;
      return { ad: t.ad, girdi, urun: tek[0].ad, etiket: donem?.etiket, once: true };
    }
    if (t.firma) {
      const [f] = firmaBul(m);
      if (!f) continue;
      return { ad: t.ad, girdi: { sorgu: f.ad }, once: true };
    }
    if (t.ad === 'satis.en-cok') { const n = /\d+/.exec(d)?.[0]; girdi.adet = Math.min(25, Math.max(1, Number(n) || 10)); }
    if (t.ad === 'vardiya.liste') girdi.tarih = donem?.baslangic ?? yerelGun();
    if ((t.zorunlu ?? []).some((a) => girdi[a] === undefined) || t.musteri || t.sorgu === 'zorunlu') continue;
    return { ad: t.ad, girdi, etiket: donem?.etiket, once: !ESKI_ONCE.has(t.ad) };
  }
  // Adıyla söylenen yıl ("bu yıl", "2027") ve yılı söylenen ay ("geçen sene aralıkta", "Aralık 2026") yılın ilk aylarında
  // 90 günden yakındır: başka araç karşılamazsa yine uzun dönemden okunur.
  const yiliSoylenen = donem && (/^20\d\d$/.test(donem.etiket) || / 20\d\d$/.test(donem.etiket) && /\b(?:gecen|onceki) (?:yil|sene)|\b20\d\d\b/.test(tamD));
  return satisSorusu && yiliSoylenen ? uzunDonem() : null;
}

const aralik = ({ baslangic, bitis }) => ({ baslangic, bitis });
const agirlik = (t, d) => (t.anla.exec(d)?.[0].length ?? 0) + (t.urun ? 5 : 0);
const SONEK = { 'stok.hareketler': 'stok hareketleri', 'urun.muadil': 'muadili var mı', 'stok.partiler': 'partileri', 'urun.fiyat-gecmisi': 'fiyat geçmişi', 'stok.yeterlik': 'kaç gün yeter', 'satis.urun-adedi': 'kaç tane sattı' };
const metinDegistir = (_m, ad, t) => `${ad} ${SONEK[t.ad] ?? t.baslik}`;
// Etken madde ya da kategoriden gelen rastlantı ürün sayılmaz: yazılan kelime üründe ad ya da barkod olarak geçmeli.
// Ekli yazım da uyar ("arvelesin").
const adiUyan = (satirlar, soz) => satirlar.filter((r) => {
  const ad = duz(`${r.ad} ${r.barkod ?? ''}`);
  return r.yakin || soz.split(' ').some((k) => k.length >= 3 && (ad.includes(k) || ad.split(' ').some((x) => x.length >= 3 && k.startsWith(x.length >= 5 ? x.slice(0, -1) : x))));
});
function oncekiUrun(user, onceki, kalan) {
  return kalan ? [] : sonUrun(user, onceki);
}

// Yalnız firma adı yazılan takip ("hedefe", "peki nevzata"): önceki firma sorusu yeni firmayla sorulur. Önceki cümle soru değilse birleştirilmez.
function takipCumlesi(metin, onceki) {
  const [firma, ...fazla] = firmaBul(metin);
  if (!firma || fazla.length || duz(kesmesiz(metin)).replace(firma.kelime.k, ' ').replace(/\b(?:peki|ya|ecza\w*|deposu\w*|ne|kadar)\b|[?!.,]/g, ' ').trim()) return metin;
  for (const eski of onceki) {
    const [once, ...baska] = firmaBul(eski);
    if (!once || baska.length) continue;
    const d = duz(eski);
    if (/\d/.test(d) || !/\b(?:ne|kac|hangi|var|borc)\w*/.test(d) || !d.includes(once.kelime.k)) return metin;
    const bas = d.indexOf(once.kelime.k);
    const kalan = eski.slice(bas + once.kelime.k.length).replace(/^\s*(?:ecza\S*|deposu\S*)(?:\s+deposu\S*)?/i, '');
    return `${eski.slice(0, bas)}${firma.ad}${kalan}`;
  }
  return metin;
}

module.exports = { okumaAnla, takipCumlesi };
