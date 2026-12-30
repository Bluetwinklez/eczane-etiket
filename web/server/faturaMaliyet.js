'use strict';

// Para tutarları kuruş, birim fiyatlar, adetler ve oranlar sekiz ondalıkla tutulur.
const OLCEK = 100_000_000n;
const YUZDE = OLCEK * 100n;
// Adet × fiyat çarpımında on altı hane kalır. Satır toplamı bir kez kuruşa yuvarlanır.
const KURUS_FARKI = OLCEK * OLCEK / 100n;
// Satır satır yuvarlanan tutarlar belge toplamından sapabilir. Onay kontrolü ve iskonto dağıtımı aynı payı kullanır.
const TOPLAM_PAYI_KURUS = 100n;

function bolYuvarla(tutar, bolen) {
  if (tutar < 0n) return -bolYuvarla(-tutar, bolen);
  return (tutar + bolen / 2n) / bolen;
}

function olcekle(deger, basamak) {
  if (typeof deger !== 'number' && typeof deger !== 'string') return null;
  const metin = String(deger).trim();
  if (metin.length > 80) return null;
  const eslesme = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(metin);
  if (!eslesme || !(eslesme[2] || eslesme[3])) return null;
  const [, isaret, tam, kesir = '', us = '0'] = eslesme;
  if (Math.abs(Number(us)) > 100) return null;
  const katsayi = BigInt(isaret + (tam + kesir));
  const kayma = Number(us) + basamak - kesir.length;
  return kayma >= 0 ? katsayi * 10n ** BigInt(kayma) : bolYuvarla(katsayi, 10n ** BigInt(-kayma));
}

const kurus = (deger) => olcekle(deger, 2);
const adetOlcekle = (deger) => olcekle(deger, 8);
const sayi = (deger) => deger === null ? null : Number(deger) / Number(OLCEK);
const para = (deger) => deger === null ? null : Number(deger) / 100;
const topla = (a, b) => a === null || b === null ? null : a + b;
// Türkçe yazılışlar ve simgeler ISO koduna çevrilir: "TL" yazılı fatura dövizli sayılmasın
const PARA_YAZILISI = new Map([['TL', 'TRY'], ['TRL', 'TRY'], ['YTL', 'TRY'], ['₺', 'TRY'], ['TÜRK LİRASI', 'TRY'], ['LİRA', 'TRY'],
  ['$', 'USD'], ['DOLAR', 'USD'], ['€', 'EUR'], ['EURO', 'EUR'], ['AVRO', 'EUR'], ['£', 'GBP'], ['STERLİN', 'GBP']]);
const paraKoduCoz = (deger) => {
  const yazi = String(deger ?? '').trim().replace(/\.$/, '').toLocaleUpperCase('tr-TR');
  const kod = PARA_YAZILISI.get(yazi) || yazi.replace(/İ/g, 'I');
  return /^[A-Z]{3}$/.test(kod) ? kod : null;
};
const paraBirimi = (deger) => typeof deger === 'string' && /^[a-z]{3}$/i.test(deger.trim()) ? deger.trim().toUpperCase() : null;
const oran = (deger) => {
  const n = olcekle(deger, 8);
  return n !== null && n >= 0n && n <= YUZDE ? n : null;
};

function satirIskontosu(brut, kalem) {
  const adimlar = kalem.iskontolar ?? [
    ...(kalem.iskonto_orani == null ? [] : [{ oran: kalem.iskonto_orani }]),
    ...(kalem.iskonto_tutari == null ? [] : [{ tutar: kalem.iskonto_tutari }])
  ];
  const kalanlar = [];
  let kalan = brut;
  let iskonto = 0n;
  for (const adim of adimlar) {
    const tutar = kurus(adim.tutar);
    const yuzde = oran(adim.oran);
    if (kalan === null || (tutar === null && yuzde === null)) return { kalan: null, kalanlar, iskonto: null };
    const indirim = tutar === null ? bolYuvarla(kalan * yuzde, YUZDE) : tutar * KURUS_FARKI;
    if (kalan >= 0n && (indirim < 0n || (!adim.masraf && indirim > kalan))) return { kalan: null, kalanlar, iskonto: null };
    if (adim.masraf) {
      kalan += indirim;
      continue;
    }
    kalan -= indirim;
    iskonto += indirim;
    kalanlar.push(para(bolYuvarla(kalan, KURUS_FARKI)));
  }
  return { kalan, kalanlar, iskonto: kalan === null ? null : iskonto };
}

function taban(kalem, belgeParasi) {
  const adet = olcekle(kalem.miktar, 8);
  const mf = olcekle(kalem.mf ?? 0, 8);
  const fiyat = olcekle(kalem.birim_fiyat, 8);
  const bazAdet = kalem.fiyat_baz_adet === undefined ? OLCEK : olcekle(kalem.fiyat_baz_adet, 8);
  const fiyatVar = fiyat !== null && bazAdet > 0n;
  const listeBirimFiyati = fiyatVar ? bolYuvarla(fiyat * OLCEK, bazAdet) : null;
  const brut = adet !== null && adet >= 0n && fiyatVar ? bolYuvarla(adet * fiyat * OLCEK, bazAdet) : null;
  const { kalan, kalanlar, iskonto } = satirIskontosu(brut, kalem);
  const hesaplanan = kalan === null ? null : bolYuvarla(kalan, KURUS_FARKI);
  const bildirilen = kurus(kalem.tutar);
  const net = bildirilen ?? hesaplanan;
  const kdvOrani = oran(kalem.kdv_orani);
  const bildirilenKdv = kurus(kalem.kdv_tutari);
  const kdv = bildirilenKdv ?? (net === null || kdvOrani === null ? null : bolYuvarla(net * kdvOrani, YUZDE));
  const gelen = adet === null || adet < 0n || mf === null || mf < 0n ? null : adet + mf;
  return { adet, mf, gelen, brut, listeBirimFiyati, kalan, kalanlar, iskonto, hesaplanan, bildirilen, net, kdv, kdvOrani, paraBirimi: paraBirimi(kalem.para_birimi ?? belgeParasi) };
}

function birim(tutar, adet) {
  if (tutar === null || adet === null || adet <= 0n) return null;
  return sayi(bolYuvarla(tutar * OLCEK * OLCEK, adet * 100n));
}

function sonuc(s, indirim = 0n, navlun = 0n) {
  const fark = topla(indirim === null ? null : -indirim, navlun);
  const net = topla(s.net, fark);
  // Belge paylarını satırın KDV oranıyla vergilendir, belgedeki satır KDV'sini koru.
  let kdvFarki = null;
  if (fark === 0n) kdvFarki = 0n;
  else if (net !== null && s.kdvOrani !== null) {
    kdvFarki = bolYuvarla(net * s.kdvOrani, YUZDE) - bolYuvarla(s.net * s.kdvOrani, YUZDE);
  }
  const kdv = topla(s.kdv, kdvFarki);
  const dahil = topla(net, kdv);
  const iskonto = s.iskonto;
  const satir = {
    para_birimi: s.paraBirimi,
    ucretli_adet: sayi(s.adet), mf_adet: sayi(s.mf), gelen_adet: sayi(s.gelen),
    liste_birim_fiyati: sayi(s.listeBirimFiyati),
    brut_tutar: s.brut === null ? null : para(bolYuvarla(s.brut, KURUS_FARKI)),
    iskonto_tutari: iskonto === null ? null : para(bolYuvarla(iskonto, KURUS_FARKI)),
    iskonto_orani: iskonto !== null && s.brut > 0n ? sayi(bolYuvarla(iskonto * YUZDE, s.brut)) : null,
    iskonto_adimlari: s.kalanlar,
    bildirilen_tutar: para(s.bildirilen), hesaplanan_tutar: para(s.hesaplanan),
    belge_iskontosu: para(indirim), navlun: para(navlun),
    tutar: para(net), kdv_orani: sayi(s.kdvOrani), kdv_tutari: para(kdv), kdv_dahil: para(dahil),
    net_birim_haric: birim(net, s.adet), net_birim_dahil: birim(dahil, s.adet),
    birim_maliyet_haric: birim(net, s.gelen), birim_maliyet_dahil: birim(dahil, s.gelen)
  };
  const eksikAlanlar = ['para_birimi', 'gelen_adet', 'brut_tutar', 'hesaplanan_tutar', 'tutar', 'kdv_tutari'].filter((alan) => satir[alan] === null);
  return { satir: { ...satir, eksik: eksikAlanlar.length > 0, eksik_alanlar: eksikAlanlar }, net, kdv, dahil };
}

// En büyük küsurat öncelikli, eşitlikte belge sırası. Dağıtımın toplamı girdiyle aynıdır.
function dagit(tutar, satirlar, sinirli) {
  if (tutar === 0n) return satirlar.map(() => 0n);
  const toplam = satirlar.reduce((t, s) => topla(t, s.net), 0n);
  if (tutar === null || tutar < 0n || toplam === null || toplam <= 0n || (sinirli && tutar > toplam) || satirlar.some((s) => s.net < 0n)) return satirlar.map(() => null);
  const paylar = satirlar.map((s, i) => {
    const agirlik = tutar * s.net;
    return { i, pay: agirlik / toplam, kalan: agirlik % toplam };
  });
  const eksik = tutar - paylar.reduce((t, s) => t + s.pay, 0n);
  const paySirasi = [...paylar].sort((a, b) => a.kalan === b.kalan ? a.i - b.i : a.kalan > b.kalan ? -1 : 1);
  for (const s of paySirasi.slice(0, Number(eksik))) s.pay += 1n;
  return paylar.map((s) => s.pay);
}

function belgeMaliyeti(kalemler, belge = {}) {
  const satirlar = kalemler.map((k) => taban(k, belge.para_birimi));
  const gruplar = new Map();
  satirlar.forEach((s, i) => {
    if (!gruplar.has(s.paraBirimi)) gruplar.set(s.paraBirimi, []);
    gruplar.get(s.paraBirimi).push(i);
  });
  const sonuclar = [];
  const toplamlar = [];
  for (const [kod, indisler] of gruplar) {
    const grup = indisler.map((i) => satirlar[i]);
    const belgeGrubu = kod !== null && kod === paraBirimi(belge.para_birimi);
    const indirimler = dagit(belgeGrubu ? kurus(belge.belge_iskontosu === undefined ? 0 : belge.belge_iskontosu) : 0n, grup, true);
    const navlunlar = dagit(belgeGrubu ? kurus(belge.navlun === undefined ? 0 : belge.navlun) : 0n, grup, false);
    const hesaplar = grup.map((s, i) => sonuc(s, indirimler[i], navlunlar[i]));
    indisler.forEach((i, j) => { sonuclar[i] = hesaplar[j].satir; });
    const toplam = (alan) => para(kod === null ? null : hesaplar.reduce((t, h) => topla(t, h[alan]), 0n));
    toplamlar.push({ para_birimi: kod, kdv_haric: toplam('net'), kdv: toplam('kdv'), kdv_dahil: toplam('dahil') });
  }
  return { satirlar: sonuclar, toplamlar };
}

const uzaklik = (a, b) => a > b ? a - b : b - a;

// Toplam iskonto satır tutarlarında var mı? 'once': satırlar iskontodan önceki, 'sonra': iskontodan sonraki tutarlarla yazılı.
// Kanıt KDV hariç toplamdır; o boşsa genel toplam ve KDV'ye bakılır. İkisini ayıran bir tutar yoksa tahmin edilmez, null döner.
function iskontoKonumu(fatura, kalemler) {
  const girdi = kalemler.map((k) => ({ ...k, para_birimi: fatura.para_birimi }));
  const ham = girdi.map((k) => sonuc(taban(k)).satir);
  const indirim = kurus(fatura.iskonto);
  const toplam = (satirlar, alan) => satirlar.reduce((t, s) => topla(t, kurus(s[alan])), 0n);
  const net = toplam(ham, 'tutar');
  if (indirim === null || indirim <= 0n || net === null) return null;
  const yakinOlan = (once, sonra, beklenen) => {
    const [a, b] = [once, sonra].map((x) => (x === null ? null : uzaklik(x, beklenen)));
    if (a !== null && a <= TOPLAM_PAYI_KURUS && (b === null || a < b)) return 'once';
    return b !== null && b <= TOPLAM_PAYI_KURUS && (a === null || b < a) ? 'sonra' : null;
  };
  const [belgeKdv, belgeToplam] = [kurus(fatura.kdv), kurus(fatura.toplam)];
  const matrah = kurus(fatura.kdv_haric) ?? (belgeKdv === null || belgeToplam === null ? null : belgeToplam - belgeKdv);
  if (matrah !== null) return yakinOlan(net - indirim, net, matrah);
  const kdv = toplam(ham, 'kdv_tutari');
  const kdvSonra = toplam(belgeMaliyeti(girdi, { para_birimi: fatura.para_birimi, belge_iskontosu: fatura.iskonto }).satirlar, 'kdv_tutari');
  if (belgeToplam !== null) return yakinOlan(topla(net - indirim, kdvSonra), topla(net, kdv), belgeToplam);
  // Yalnız KDV yazılıysa iki sonuç birbirinden açıkça ayrılmalı ve satır KDV'leri satır tutarlarıyla uyuşmalıdır
  if (belgeKdv === null || kdv === null || kdvSonra === null || uzaklik(kdv, kdvSonra) <= 2n * TOPLAM_PAYI_KURUS) return null;
  const orandan = toplam(girdi.map((k) => sonuc(taban({ ...k, kdv_tutari: null })).satir), 'kdv_tutari');
  return orandan === null || uzaklik(orandan, kdv) > TOPLAM_PAYI_KURUS ? null : yakinOlan(kdvSonra, kdv, belgeKdv);
}

// Kayıtlı faturanın satır maliyetleri. Belge altı iskontosu satır tutarlarında yoksa satırlara dağıtılır.
// `iskonto` alanı satır iskontolarının toplamı da olabilir; dağıtım yalnız belge toplamları bunu doğrularsa yapılır (iskontoKonumu).
// kalemler, faturanın bütün satırları olmalıdır.
function faturaSatirMaliyetleri(fatura, kalemler) {
  const girdi = kalemler.map((k) => ({ ...k, para_birimi: fatura.para_birimi }));
  const ham = girdi.map((k) => sonuc(taban(k)).satir);
  if (fatura.kaynak === 'xml' || iskontoKonumu(fatura, kalemler) !== 'once') return ham;
  const toplam = (satirlar, alan) => satirlar.reduce((t, s) => topla(t, kurus(s[alan])), 0n);
  const dagitilan = belgeMaliyeti(girdi, { para_birimi: fatura.para_birimi, belge_iskontosu: fatura.iskonto }).satirlar;
  const kdv = toplam(dagitilan, 'kdv_tutari');
  if (kdv === null) return ham;
  // Satır KDV'leri iskontodan sonraki tutarla yazılmışsa ikinci kez azaltılmaz.
  const belgeKdv = kurus(fatura.kdv);
  if (belgeKdv === null || uzaklik(kdv, belgeKdv) <= uzaklik(toplam(ham, 'kdv_tutari'), belgeKdv)) return dagitilan;
  return dagitilan.map((s, i) => ({ ...sonuc(taban({ ...girdi[i], tutar: s.tutar, kdv_tutari: ham[i].kdv_tutari })).satir, belge_iskontosu: s.belge_iskontosu }));
}

// Geçmiş alış sorguları satırları tek tek okur; belge altı iskontosu olan faturanın satırına net tutarı yazar.
function belgeIskontosuUygulayici(baglanti) {
  const belgeler = new Map();
  return (r) => {
    if (!(r.belge_iskontosu > 0) || r.belge_kaynagi === 'xml') return r;
    if (!belgeler.has(r.belge_id)) {
      const fatura = baglanti.prepare('SELECT kaynak, para_birimi, iskonto, kdv_haric, kdv, toplam FROM faturalar WHERE id = ?').get(r.belge_id);
      const kalemler = baglanti.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira, id').all(r.belge_id);
      const maliyetler = faturaSatirMaliyetleri(fatura, kalemler);
      belgeler.set(r.belge_id, new Map(kalemler.map((k, i) => [k.id, maliyetler[i]])));
    }
    const m = belgeler.get(r.belge_id).get(r.satir_id);
    return m?.belge_iskontosu > 0 ? { ...r, tutar: m.tutar, kdv_tutari: m.kdv_tutari } : r;
  };
}

function eskiNetBirim(kalem) {
  const s = taban({ ...kalem, kdv_orani: kalem.kdv_orani ?? 0 });
  const net = olcekle(kalem.tutar, 16) ?? s.kalan;
  if (net === null || s.adet === null || s.adet <= 0n) return { haric: null, dahil: null };
  const kdv = olcekle(kalem.kdv_tutari, 16) ?? (s.kdvOrani === null ? null : bolYuvarla(net * s.kdvOrani, YUZDE));
  const yuvarla = (tutar) => {
    if (tutar === null) return null;
    const pay = tutar * 100n;
    const bolen = s.adet * OLCEK;
    const kurus = pay / bolen + (2n * (pay % bolen) >= bolen ? 1n : 2n * (pay % bolen) < -bolen ? -1n : 0n);
    return kurus === 0n && pay < 0n ? -0 : para(kurus);
  };
  return { haric: yuvarla(net), dahil: yuvarla(topla(net, kdv)) };
}

// Fiyatlar KDV dahil yazılmış ama KDV hariç sanılmış olabilir mi? Yalnız uyarı içindir, değer çevrilmez. İki iz aranır:
// satır tutarlarının toplamı KDV hariç toplama değil KDV dahil toplama eşittir ya da her satırda miktar × fiyat, tutarın KDV'li hâlidir.
function fiyatlarKdvDahilOlabilir(baslik, kalemler) {
  const kdv = kurus(baslik.kdv);
  const toplam = kurus(baslik.toplam);
  if (!kalemler.length || !(kdv > 0n)) return false;
  const yakin = (a, b, pay) => (a > b ? a - b : b - a) <= pay;
  const satirlar = kalemler.map((k) => satirMaliyeti(k));
  const tutarlar = satirlar.map((s) => kurus(s.tutar));
  if (tutarlar.includes(null)) return false;
  const pay = BigInt(kalemler.length + 1);
  const net = tutarlar.reduce((t, x) => t + x, 0n);
  if (toplam !== null && kdv > 2n * pay && yakin(net, toplam, pay) && !yakin(net, kurus(baslik.kdv_haric) ?? toplam - kdv, pay)) return true;
  const kdvli = satirlar.filter((s) => s.kdv_orani > 0 && s.bildirilen_tutar > 0);
  return kdvli.length > 0 && kdvli.every((s) => {
    const [hesap, tutar] = [kurus(s.hesaplanan_tutar), kurus(s.bildirilen_tutar)];
    return hesap !== null && !yakin(hesap, tutar, 2n) && yakin(hesap, bolYuvarla(tutar * (YUZDE + oran(s.kdv_orani)), YUZDE), 2n);
  });
}

const satirMaliyeti = (kalem) => sonuc(taban(kalem)).satir;

module.exports = {
  satirMaliyeti, fiyatlarKdvDahilOlabilir, belgeMaliyeti, eskiNetBirim,
  iskontoKonumu, faturaSatirMaliyetleri, belgeIskontosuUygulayici, TOPLAM_PAYI_KURUS,
  kurus, para, paraBirimi, paraKoduCoz, adetOlcekle, birim, bolYuvarla
};
