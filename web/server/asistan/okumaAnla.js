// Sorunun kayıtlı bir okuma aracına kesin karşılığını bulur. Emin değilse null döner; o zaman eski yerel eşleştirici ya da model yanıtlar.
const { GENIS } = require('./genisOkuma');
const { urunAra, yazimFarki } = require('./aracKaydi');
const { sonUrun } = require('./urunSec');
const { yerelGun } = require('../zaman');
const { duz, kesmesiz, donemCoz, gunEkle, kisiBul, firmaBul, sayilariCevir } = require('./dil');

// Sık geçen konu kelimeleri: bir harfi yanlış yazılmışsa düzeltilir ("hareketlrini", "kampnya").
const KONU = ['hareketlerini', 'hareketleri', 'muadili', 'kampanya', 'kampanyalar', 'emanette', 'emanetler', 'nobet', 'nobetler', 'vardiya', 'transfer', 'hatirlatma', 'bildirim', 'bildirimler',
  'sicaklik', 'veresiye', 'giderler', 'gorevlerim', 'gorevler', 'satilmayan', 'sigorta', 'banka', 'bankada', 'hedef', 'hedefe', 'recete', 'fatura', 'faturalar', 'siparis', 'personel', 'kapanis', 'karsilastir'];
const ESKI_ONCE = new Set(['gider.ozet', 'rapor.kar', 'rapor.zam', 'satis.liste', 'tedarikci.bilgi']);
const DOLGU = /\b(?:bana|bi|bir|su|bu|o|ne|neler|nedir|var|varmi|mi|mu|kac|tane|adet|kutu|goster|goster(?:ir|sene)|listele|soyle|bak|ver|bul|kadar|zaman|icin|ile|ve|de|da|en|son|cok|peki|urunun|ilacin|urun|ilac|olan|hangi|hangileri|nerede|nerde)\b/g;
const temiz = (s) => s.replace(DOLGU, ' ').replace(/[?!.,]/g, ' ').replace(/\s+/g, ' ').trim();
const duzelt = (d) => d.split(' ').map((k) => (k.length < 5 || KONU.includes(k) ? k : KONU.find((x) => x.length >= 5 && x[0] === k[0] && Math.abs(x.length - k.length) <= 1 && yazimFarki(k, x, 1) <= 1) ?? k)).join(' ');
const sor = (yanit, secenekler, sayfa) => ({ yanit, secenekler: secenekler?.map(([etiket, soru]) => ({ etiket, soru })), sayfa });

function varsayilanDonem(ad) {
  const n = yerelGun();
  return ad === 'bugun' ? { baslangic: n, bitis: n } : ad === 'son_90' ? { baslangic: gunEkle(n, -89), bitis: n } : { baslangic: n.slice(0, 8) + '01', bitis: n };
}

// Müşteri soruları: yalnız bu ekranda yanıtlanır, dış hizmete gitmez.
function kisiSorusu(user, m, d) {
  const rakam = m.replace(/[\s.()-]/g, '');
  const kimlik = /(?<!\d)[1-9]\d{10}(?!\d)/.exec(rakam)?.[0];
  const telefon = /(?<!\d)(?:\+?90)?0?5\d{9}(?!\d)/.exec(rakam)?.[0];
  if (kimlik && !/^90/.test(kimlik) && /\b(?:tc|kimin|kim|hasta|recete|musteri)\w*/.test(d)) return { ad: 'musteri.ara', girdi: { sorgu: kimlik } };
  if (telefon && /\b(?:kimin|kim|numara|musteri|ara|tel)\w*/.test(d)) return { ad: 'musteri.ara', girdi: { sorgu: /(?:\+?90[\s.-]?)?\(?0?5\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}/.exec(m)?.[0] ?? telefon } };
  const konu = [
    [/\bborc\w*|\bveresiye\w*|\bhesab\w*|\bbakiye\w*/, 'veresiye.hesap'],
    [/\b(?:ilac\w*|urun\w*|ne)\b.*(?:kullan|al(?:mis|iyo|di)|satin)|\baldi(?:gi|klari)\w*|\brecete\w*/, 'musteri.aldiklari'],
    [/\btel(?:efon\w*)?\b|\bnumara\w*|\bkart\w*|\bbilgi\w*|\bpuan\w*|\badres\w*/, 'musteri.bilgi'],
  ].find(([desen]) => desen.test(d));
  if (!konu || /\bkac (?:kisi|musteri)|\bolan(?:lar)? kim/.test(d)) return null;
  const { tam, adaylar } = kisiBul(m);
  if (!tam.length && !adaylar.length) return null;
  if (!tam.length && firmaBul(m).length) return null;
  if (tam.length === 1) return { ad: konu[1], girdi: { musteri_id: tam[0].id } };
  if (tam.length > 1) return { cok: tam.slice(0, 5).map((k) => ({ ad: konu[1], girdi: { musteri_id: k.id } })) };
  const SONEK = { 'veresiye.hesap': 'borcu ne', 'musteri.aldiklari': 'hangi ilaçları almış', 'musteri.bilgi': 'telefonu ne' }[konu[1]];
  // Tek aday olsa bile yalnız ön ad yazıldıysa kişi tahmin edilmez.
  return sor('Hangi müşteri?', adaylar.slice(0, 5).map((k) => [k.ad, `${k.ad} ${SONEK}`]), 'musteriler');
}

function ozelSoru(user, m, d, donem, onceki) {
  let g;
  const dn = donem && aralik(donem);
  if (/\b(?:hava|yagmur|sicak mi|kar yag)\w*/.test(d) && /\b(?:nasil|olcak|olacak|durumu|yagacak|yagcak)\b/.test(d) && !/dolap/.test(d)) return sor('Hava durumu bilgisi programda yok. Eczanenin stok, satış, fatura ve görev kayıtlarını sorabilirsiniz.');
  // Başka şube: asistan yalnız oturumun şubesini okur; öteki şubenin rakamı hiçbir yanıtta geçmez.
  if ((g = /\b(tum|butun|diger|oteki|baska|her|hepsi|[a-z]+) sube(?:ler\w*|si\w*|de\w*|nin|ye)?\b/.exec(d)) && !/^(?:bu|bizim|kendi|hangi|kac|yeni|bir|toplam|ve|ile)$/.test(g[1])) {
    const kendi = duz(require('../db').db.prepare('SELECT ad FROM subeler WHERE id = ?').get(user.sube_id)?.ad ?? '').split(' ');
    if (!kendi.includes(g[1])) return sor('Yalnız oturumunuzun açık olduğu şubenin kayıtlarını okuyabilirim. Öteki şube için üst menüden o şubeye geçin ya da şube ekranlarını kullanın.', null, 'subeler');
  }
  if (/\bzam gun\w*/.test(d)) return sor('Zam günü hazırlık listesi kendi ekranında tutulur; ürünleri ve etiketleri oradan hazırlayabilirsiniz.', null, 'zam-gunu');
  const giderSoru = duzelt(donem?.kalan ?? d);
  if (/\bgider\w* topla|\btoplam gider|\bne kadar gider/.test(d) || /^(?:gider|masraf)(?:l[ae]r\w*|im\w*|i|imiz)?$/.test(temiz(giderSoru.replace(/\b(?:benim|bizim|toplam\w*|durum\w*)\b/g, ' ')))
    || (/\b(?:kira|elektrik|dogalgaz|internet|maas|vergi|kargo)\w*/.test(d) && /\b(?:ne kadar|kac (?:lira|para|tl))\b/.test(d) && /\bode(?:dik|dim|mis)/.test(d))) {
    const ay = (donem?.baslangic ?? yerelGun()).slice(0, 7);
    // Gider toplamı ay olarak tutulur; başka bir dönem sorulduysa rakamın ay toplamı olduğu yazılır.
    const tamAy = !donem || (donem.baslangic.endsWith('-01') && donem.bitis.slice(0, 7) === ay && / ay$|^\p{L}+ \d{4}$/u.test(donem.etiket));
    return { ad: 'gider.ozet', girdi: { ay }, etiket: tamAy ? donem?.etiket : undefined, ...(!tamAy && { ek: ' Giderler ay olarak toplanır; bu, ayın tamamının toplamıdır.' }) };
  }
  // "selçuğa ne sipariş verdik": firmanın son siparişinin içeriği.
  if (/\bsiparis\w*/.test(d) && /\b(?:ver|gec|et)(?:dik|dim|mistik|mistim|misiz|digimiz|digim|tik|tigimiz|tim)\w*|\bverilen\b/.test(d) && !/\bkac\b/.test(d)) {
    const firmalar = firmaBul(m);
    if (firmalar.length === 1) {
      const s = require('../db').db.prepare('SELECT id FROM siparisler WHERE sube_id = ? AND tedarikci_id = ? ORDER BY id DESC LIMIT 1').get(user.sube_id, firmalar[0].id);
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
  if (/\bfatura\w*|\bvade\w*/.test(d) && !/\bkac|\bne kadar/.test(d) && (g = (kesmesiz(m).match(/[\p{L}\d-]+/gu) ?? []).find((k) => k.length >= 4 && /\d/.test(k) && !/^20\d\d$/.test(k)))) {
    const no = duz(g).toUpperCase();
    const f = require('../db').db.prepare("SELECT id FROM faturalar WHERE sube_id = ? AND fatura_no IS NOT NULL AND (UPPER(fatura_no) = ? OR ? LIKE UPPER(fatura_no) || '%') ORDER BY id DESC LIMIT 1").get(user.sube_id, no, no);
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

function okumaAnla(user, metin, onceki = []) {
  const m = sayilariCevir(metin).replace(/[?!.]+$/, '');
  const donem = donemCoz(m);
  const tamD = duzelt(duz(m));
  const kisi = kisiSorusu(user, m, tamD);
  if (kisi) return { ...kisi, once: true };
  const ozel = ozelSoru(user, m, tamD, donem, onceki);
  // eski: şube toplamlarının hazır yanıtı varsa o kullanılır; yoksa buraya dönülür.
  if (ozel) return { ...ozel, once: !ozel.eski };
  const d = donem ? duzelt(donem.kalan) : tamD;

  // Yalnız dönem söylendi ("peki geçen yıl"): önceki geniş okumanın dönemi değişir.
  if (donem && !temiz(d) && onceki.length) {
    for (const eski of onceki) {
      const x = okumaAnla(user, eski, []);
      if (x?.ad === 'gider.ozet') return okumaAnla(user, `${metin} giderler`, []);
      if (x?.ad && !x.once && GENIS.get(x.ad).donem) return { ...x, girdi: { ...x.girdi, baslangic: donem.baslangic, bitis: donem.bitis }, once: true };
      if (temiz(duz(eski))) break;
    }
  }
  // 90 günden eski ya da uzun satış soruları ayrı araçtan okunur.
  if (donem && !donem.ileri && /\b(?:sat|ciro|kazan)\w*/.test(d) && donem.baslangic < gunEkle(yerelGun(), -89) && !/kar\b/.test(d)) return { ad: 'satis.uzun-donem', girdi: aralik(donem), once: true };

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
  return null;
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
