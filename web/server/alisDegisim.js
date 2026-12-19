'use strict';

// Fatura paketi 12: iki dönem arasındaki kesinleşmiş net alış farkını nedenlerine ayırır (şartname 24).
// Toplamlar alisDonemi ile aynı belge kümesinden gelir. Her belge tutarı tek bir kovaya girer; böylece
// bileşenler ile açıklanamayan fark toplandığında iki dönemin gerçek farkı kuruşu kuruşuna çıkar.
// İskonto, mal fazlası, tedarikçi ve kampanya ayrımı birim maliyet etkisinin alt kırılımıdır, toplama ayrıca girmez.
const { db } = require('./db');
const { alisDonemi } = require('./alisDonem');
const { alisSatirlari } = require('./alisGecmisi');
const { kurus, para, satirMaliyeti, adetOlcekle, bolYuvarla } = require('./faturaMaliyet');
const { gecerliGun } = require('./zaman');
const { donemKampanyaOzeti } = require('./tedarikKampanyasi');

const PARCA = 400;
const URUN_LISTESI = 20;
const EN_UZUN_GUN = 92;
const GIDER_TURLERI = new Set(['genel_gider', 'hizmet']);
const TR_SIRALA = new Intl.Collator('tr');

const BILESENLER = [
  ['miktar', 'Miktar etkisi', 'İki dönemde de alınan ürünlerde adet değişimi: (q2 − q1) × p1'],
  ['birim_maliyet', 'Birim maliyet etkisi', 'İki dönemde de alınan ürünlerde birim maliyet değişimi: q2 × (p2 − p1)'],
  ['yeni_urun', 'Yeni alınan ürünler', 'Önceki dönemde alınmayan ürünlerin bu dönemki tutarı'],
  ['cikan_urun', 'Artık alınmayan ürünler', 'Bu dönemde alınmayan ürünlerin önceki dönem tutarı'],
  ['urune_baglanmamis', 'Ürüne bağlanmamış fatura satırları', 'Kataloğa eşlenmemiş satırların KDV hariç tutar değişimi'],
  ['iade', 'İade etkisi', 'İade belgelerinin KDV hariç tutar değişimi'],
  ['fiyat_farki', 'Fiyat farkı etkisi', 'Fiyat farkı belgelerinin KDV hariç tutar değişimi'],
  ['gider_belgesi', 'Gider ve hizmet belgeleri', 'Alış toplamına giren genel gider ve hizmet belgelerinin KDV hariç değişimi'],
  ['kdv', 'KDV değişimi', 'Belgelerdeki KDV tutarlarının değişimi'],
  ['eski_mal_kabul', 'Faturasız eski mal kabul kayıtları', 'Vergi ayrımı bilinmeyen eski kayıtların toplam değişimi']
];
const ACIKLANAMAYAN = {
  baslik_satir_farki: 'Belge KDV hariç toplamı ile ürün satırları arasındaki fark (eksik ya da eşleşmeyen satır, belge altı iskonto)',
  vergi_artigi: 'Belge toplamı ile KDV hariç tutar + KDV arasındaki fark',
  dogrulanamayan_belge: 'KDV hariç tutarı ya da KDV’si kayıtlı olmayan belgeler'
};

const yuzde = (fark, taban) => (taban !== null && taban > 0n ? Number(bolYuvarla(fark * 10_000n, taban)) / 100 : null);
const yon = (n) => (n > 0n ? 'artirdi' : n < 0n ? 'azaltti' : 'etkisiz');
const ekle = (m, k, n) => m.set(k, (m.get(k) ?? 0n) + n);

function gunEkle(gun, n) {
  const d = new Date(gun + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function ayAraligi(ay) {
  const [y, m] = ay.split('-').map(Number);
  const bas = new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10);
  const bit = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { bas, bit };
}

function oncekiAy(ay) {
  const [y, m] = ay.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}

// Dönemler: { guncel: {bas, bit}, onceki: {bas, bit} }. Ağır sorgu sınırı için her dönem en çok 92 gün.
function aralikDenetle({ guncel, onceki }) {
  for (const a of [guncel, onceki]) {
    if (!a || !gecerliGun(a.bas) || !gecerliGun(a.bit) || a.bas > a.bit) return 'Dönem başlangıç ve bitiş günlerini kontrol edin.';
    if (gunEkle(a.bas, EN_UZUN_GUN - 1) < a.bit) return `Bir dönem en çok ${EN_UZUN_GUN} gün olabilir.`;
  }
  if (onceki.bit >= guncel.bas) return 'Önceki dönem güncel dönemden önce bitmeli.';
  return null;
}

function bosKova(kod) {
  return {
    para_birimi: kod, toplam: 0n, kdv: 0n, iade: 0n, fiyat_farki: 0n, gider_belgesi: 0n, eski_mal_kabul: 0n,
    urune_baglanmamis: 0n, baslik_satir_farki: 0n, vergi_artigi: 0n, dogrulanamayan_belge: 0n, belge: 0,
    urunler: new Map()
  };
}

function kalemleriOku(idler) {
  const satirlar = [];
  for (let i = 0; i < idler.length; i += PARCA) {
    const parca = idler.slice(i, i + PARCA);
    satirlar.push(...db.prepare(`SELECT id, fatura_id, ilac_id, miktar, mf, birim_fiyat, iskonto_orani, tutar, kdv_orani, kdv_tutari
      FROM fatura_kalemleri WHERE fatura_id IN (${parca.map(() => '?').join(',')})`).all(...parca));
  }
  return satirlar;
}

// Bir dönemin belge ve ürün kovaları. Eksik tutar sıfır sayılmaz: toplam bilinmiyorsa kova null olur.
function donemKovalari(subeId, aralik) {
  const donem = alisDonemi(subeId, { ...aralik, belgeler: true });
  const kovalar = new Map();
  const kova = (kod) => {
    if (!kovalar.has(kod)) kovalar.set(kod, bosKova(kod));
    return kovalar.get(kod);
  };
  const alisMatrahi = new Map();
  for (const b of donem.belgeler) {
    const k = kova(b.para_birimi);
    const { kdv_haric: matrah, kdv, toplam } = b.tutarlar;
    k.belge += 1;
    if (toplam === null || k.toplam === null) { k.toplam = null; continue; }
    k.toplam += toplam;
    if (b.kaynak === 'mal_kabul') { k.eski_mal_kabul += toplam; continue; }
    if (matrah === null || kdv === null) { k.dogrulanamayan_belge += toplam; continue; }
    k.kdv += kdv;
    k.vergi_artigi += toplam - matrah - kdv;
    if (GIDER_TURLERI.has(b.belge_turu)) k.gider_belgesi += matrah;
    else if (b.belge_tipi === 'iade') k.iade += matrah;
    else if (b.belge_tipi === 'fiyat_farki') k.fiyat_farki += matrah;
    else alisMatrahi.set(b.id, { kova: k, matrah });
  }

  // Satır ayrımı: ürün satırları Paket 11'in eşdeğer ürün gruplarıyla, diğer satırlar ürüne bağlanmamış olarak.
  const idler = [...alisMatrahi.keys()];
  const kalemler = new Map(kalemleriOku(idler).map((k) => [k.id, k]));
  const satirToplami = new Map();
  const urunSatiri = new Set();
  const { satirlar } = alisSatirlari(db, subeId, { bas: aralik.bas, bit: aralik.bit, vergi: 'haric' });
  for (const s of satirlar) {
    const belge = s.kaynak === 'fatura' && alisMatrahi.get(s.belge_id);
    if (!belge || belge.kova.para_birimi !== s.para_birimi) continue;
    urunSatiri.add(s.satir_id);
    ekle(satirToplami, s.belge_id, s.tutar);
    const kalem = kalemler.get(s.satir_id);
    const m = satirMaliyeti({ ...kalem, para_birimi: s.para_birimi });
    const brut = kurus(m.brut_tutar);
    const adet = adetOlcekle(kalem.miktar);
    let u = belge.kova.urunler.get(s.grup);
    if (!u) {
      u = { ad: s.ad, ilac_id: s.ilac_id, q: 0n, tutar: 0n, adet: 0n, brut: 0n, depolar: new Set() };
      belge.kova.urunler.set(s.grup, u);
    }
    u.q += s.gelen;
    u.tutar += s.tutar;
    u.adet = u.adet === null || adet === null ? null : u.adet + adet;
    u.brut = u.brut === null || brut === null || brut <= 0n ? null : u.brut + brut;
    u.depolar.add(s.depo_anahtar);
  }
  for (const k of kalemler.values()) {
    if (urunSatiri.has(k.id) || k.ilac_id !== null) continue;
    const belge = alisMatrahi.get(k.fatura_id);
    const tutar = kurus(satirMaliyeti({ ...k, para_birimi: belge.kova.para_birimi }).tutar);
    if (tutar === null) continue;
    belge.kova.urune_baglanmamis += tutar;
    ekle(satirToplami, k.fatura_id, tutar);
  }
  for (const [id, { kova: k, matrah }] of alisMatrahi) k.baslik_satir_farki += matrah - (satirToplami.get(id) ?? 0n);
  return { kovalar, kontrol_bekliyor: donem.kontrol_bekliyor, onaysiz: donem.onaysiz.length, haric: donem.haric.length };
}

// Birim maliyet etkisinin alt kırılımı: p = liste fiyatı × net/brüt oranı × ücretli/gelen adet oranı.
// Son halka kalan olarak hesaplanır; üç parça birim maliyet etkisine kuruşu kuruşuna eşittir.
function birimAltKirilimi(u1, u2, birimEtki) {
  if (u1.brut === null || u2.brut === null || !u1.adet || !u2.adet) return null;
  const s = (n) => Number(n);
  const L1 = s(u1.brut) / s(u1.adet);
  const L2 = s(u2.brut) / s(u2.adet);
  const k1 = s(u1.tutar) / s(u1.brut);
  const k2 = s(u2.tutar) / s(u2.brut);
  const r1 = s(u1.adet) / s(u1.q);
  const q2 = s(u2.q);
  const liste = BigInt(Math.round(q2 * (L2 - L1) * k1 * r1));
  const iskonto = BigInt(Math.round(q2 * L2 * (k2 - k1) * r1));
  return { liste, iskonto, mf: birimEtki - liste - iskonto };
}

function urunEtkileri(onceki, guncel) {
  const t = { miktar: 0n, birim_maliyet: 0n, yeni_urun: 0n, cikan_urun: 0n };
  const alt = { liste_fiyati: 0n, iskonto: 0n, mal_fazlasi: 0n, belirlenemeyen: 0n };
  const tedarikci = { tutar: 0n, urun: 0 };
  const urunler = [];
  const sayilar = { ortak: 0, yeni: 0, cikan: 0 };
  const birimFiyat = (u) => para(bolYuvarla(u.tutar * 100_000_000n, u.q));
  const adet = (q) => Number(q) / 1e8;
  for (const anahtar of new Set([...onceki.keys(), ...guncel.keys()])) {
    const u1 = onceki.get(anahtar);
    const u2 = guncel.get(anahtar);
    const u = u1 ?? u2;
    const satir = { ad: u.ad, ilac_id: u.ilac_id, q1: u1 ? adet(u1.q) : null, p1: u1 ? birimFiyat(u1) : null,
      q2: u2 ? adet(u2.q) : null, p2: u2 ? birimFiyat(u2) : null, tutar1: u1 ? para(u1.tutar) : null, tutar2: u2 ? para(u2.tutar) : null };
    let fark;
    if (u1 && u2) {
      sayilar.ortak += 1;
      const miktar = bolYuvarla((u2.q - u1.q) * u1.tutar, u1.q);
      const birim = u2.tutar - u1.tutar - miktar;
      t.miktar += miktar;
      t.birim_maliyet += birim;
      const k = birimAltKirilimi(u1, u2, birim);
      if (k) {
        alt.liste_fiyati += k.liste;
        alt.iskonto += k.iskonto;
        alt.mal_fazlasi += k.mf;
      } else alt.belirlenemeyen += birim;
      const depoDegisti = [...u2.depolar].some((d) => !u1.depolar.has(d)) || [...u1.depolar].some((d) => !u2.depolar.has(d));
      if (depoDegisti) { tedarikci.tutar += birim; tedarikci.urun += 1; }
      Object.assign(satir, { tur: 'ortak', miktar_etkisi: para(miktar), birim_maliyet_etkisi: para(birim), tedarikci_degisti: depoDegisti });
      fark = u2.tutar - u1.tutar;
    } else if (u2) {
      sayilar.yeni += 1;
      t.yeni_urun += u2.tutar;
      Object.assign(satir, { tur: 'yeni' });
      fark = u2.tutar;
    } else {
      sayilar.cikan += 1;
      t.cikan_urun -= u1.tutar;
      Object.assign(satir, { tur: 'cikan' });
      fark = -u1.tutar;
    }
    satir.fark = para(fark);
    urunler.push({ satir, mutlak: fark < 0n ? -fark : fark });
  }
  urunler.sort((a, b) => (a.mutlak === b.mutlak ? TR_SIRALA.compare(a.satir.ad, b.satir.ad) : a.mutlak > b.mutlak ? -1 : 1));
  return { toplamlar: t, alt, tedarikci, sayilar, urunler: urunler.slice(0, URUN_LISTESI).map((u) => u.satir) };
}

function bilesenMetni(ad, tutar, kod) {
  const metin = para(tutar < 0n ? -tutar : tutar).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (tutar === 0n) return `${ad}: değişim yok.`;
  return `${ad} alışı ${metin} ${kod} ${tutar > 0n ? 'artırdı' : 'azalttı'}.`;
}

function paraKarsilastir(kod, k1, k2) {
  const onceki = k1 ?? bosKova(kod);
  const guncel = k2 ?? bosKova(kod);
  const temel = {
    para_birimi: kod,
    onceki_toplam: para(onceki.toplam),
    guncel_toplam: para(guncel.toplam),
    onceki_belge: onceki.belge,
    guncel_belge: guncel.belge
  };
  if (onceki.toplam === null || guncel.toplam === null) {
    return { ...temel, hesaplanabilir: false, toplam_fark: null, degisim_yuzde: null,
      neden: 'Dönemlerden birinde tutarı eksik belge var; fark hesaplanmadı. Belgeleri tamamlayın.' };
  }
  const fark = guncel.toplam - onceki.toplam;
  const u = urunEtkileri(onceki.urunler, guncel.urunler);
  const degerler = { ...u.toplamlar };
  for (const alan of ['urune_baglanmamis', 'iade', 'fiyat_farki', 'gider_belgesi', 'kdv', 'eski_mal_kabul']) {
    degerler[alan] = guncel[alan] - onceki[alan];
  }
  const bilesenler = BILESENLER.map(([kodu, ad, aciklama]) => ({
    kod: kodu, ad, aciklama, tutar: para(degerler[kodu]), yon: yon(degerler[kodu]), metin: bilesenMetni(ad, degerler[kodu], kod)
  }));
  const aciklanan = Object.values(degerler).reduce((a, b) => a + b, 0n);
  const aciklanamayan = fark - aciklanan;
  const nedenler = Object.entries(ACIKLANAMAYAN).map(([kodu, aciklama]) => ({
    kod: kodu, aciklama, tutar: para(guncel[kodu] - onceki[kodu])
  })).filter((n) => n.tutar !== 0);
  return {
    ...temel,
    hesaplanabilir: true,
    toplam_fark: para(fark),
    yon: yon(fark),
    // Önceki dönem sıfır ya da eksiyse yüzde anlamsızdır, üretilmez.
    degisim_yuzde: yuzde(fark, onceki.toplam),
    bilesenler,
    aciklanamayan: { tutar: para(aciklanamayan), yon: yon(aciklanamayan), nedenler },
    alt_kirilim: {
      not: 'Bu tutarlar birim maliyet etkisinin içindedir; toplama ayrıca eklenmez.',
      birim_maliyet: {
        liste_fiyati: para(u.alt.liste_fiyati),
        iskonto: para(u.alt.iskonto),
        mal_fazlasi: para(u.alt.mal_fazlasi),
        belirlenemeyen: para(u.alt.belirlenemeyen)
      },
      tedarikci_degisen_urunler: { tutar: para(u.tedarikci.tutar), urun_sayisi: u.tedarikci.urun }
    },
    urun_sayilari: u.sayilar,
    urunler: u.urunler
  };
}

// Gider kayıtları alış toplamının dışındadır. Onaylı faturaya bağlı gider alışta sayıldığı için burada ayrıca alınmaz.
function giderDonemi(subeId, { bas, bit }) {
  const satirlar = db.prepare(`SELECT g.kategori, g.alt_kategori, g.tutar,
      (g.kaynak_fatura_id IS NOT NULL AND f.durum = 'onaylandi') AS alista
    FROM giderler g LEFT JOIN faturalar f ON f.id = g.kaynak_fatura_id AND f.sube_id = g.sube_id
    WHERE g.sube_id = ? AND g.kategori <> 'tedarik' AND substr(g.tarih, 1, 10) BETWEEN ? AND ?`).all(subeId, bas, bit);
  const kategoriler = new Map();
  let toplam = 0n;
  let alistaSayilan = 0n;
  for (const g of satirlar) {
    const t = kurus(g.tutar);
    if (g.alista) { alistaSayilan += t; continue; }
    toplam += t;
    ekle(kategoriler, g.alt_kategori || g.kategori, t);
  }
  return { toplam, kategoriler, alistaSayilan };
}

function giderKarsilastir(subeId, onceki, guncel) {
  const g1 = giderDonemi(subeId, onceki);
  const g2 = giderDonemi(subeId, guncel);
  const kategoriler = [...new Set([...g1.kategoriler.keys(), ...g2.kategoriler.keys()])].map((kod) => {
    const a = g1.kategoriler.get(kod) ?? 0n;
    const b = g2.kategoriler.get(kod) ?? 0n;
    return { kod, onceki: para(a), guncel: para(b), fark: para(b - a), yon: yon(b - a) };
  }).sort((a, b) => Math.abs(b.fark) - Math.abs(a.fark) || TR_SIRALA.compare(a.kod, b.kod));
  return {
    para_birimi: 'TRY',
    onceki_toplam: para(g1.toplam), guncel_toplam: para(g2.toplam), toplam_fark: para(g2.toplam - g1.toplam),
    yon: yon(g2.toplam - g1.toplam), degisim_yuzde: yuzde(g2.toplam - g1.toplam, g1.toplam),
    kategoriler,
    alista_sayilan: { onceki: para(g1.alistaSayilan), guncel: para(g2.alistaSayilan),
      not: 'Onaylı faturaya bağlı giderler alış toplamında sayıldığı için burada tekrar sayılmaz.' },
    ham: { onceki: g1.toplam, guncel: g2.toplam }
  };
}

function kampanyaKaybi(subeId, onceki, guncel) {
  const a = donemKampanyaOzeti(subeId, onceki.bas, onceki.bit);
  const b = donemKampanyaOzeti(subeId, guncel.bas, guncel.bit);
  return {
    para_birimi: 'TRY',
    onceki_kesin_kayip: a.kesin_kayip,
    guncel_kesin_kayip: b.kesin_kayip,
    fark: para(kurus(b.kesin_kayip) - kurus(a.kesin_kayip)),
    not: 'Doğrulanmış kampanya koşuluna göre kaçırılan iskonto ve mal fazlası. Birim maliyet etkisinin içindedir; toplama ayrıca eklenmez.'
  };
}

function harcamaDegisimi(subeId, { guncel, onceki }) {
  const hata = aralikDenetle({ guncel, onceki });
  if (hata) return { hata };
  const d1 = donemKovalari(subeId, onceki);
  const d2 = donemKovalari(subeId, guncel);
  const kodlar = [...new Set([...d1.kovalar.keys(), ...d2.kovalar.keys()])].sort((a, b) => a.localeCompare(b));
  const para_birimleri = kodlar.map((kod) => paraKarsilastir(kod, d1.kovalar.get(kod), d2.kovalar.get(kod)));
  const gider = giderKarsilastir(subeId, onceki, guncel);
  const { ham, ...giderler } = gider;
  // Belgesi olmayan dönem gerçekten sıfırdır; tutarı eksik belge varsa toplam null kalır.
  const tlToplam = (d) => (d.kovalar.has('TRY') ? d.kovalar.get('TRY').toplam : 0n);
  const tl = { onceki: tlToplam(d1), guncel: tlToplam(d2) };
  const toplamBilinir = tl.onceki !== null && tl.guncel !== null;
  const harcama1 = toplamBilinir ? tl.onceki + ham.onceki : null;
  const harcama2 = toplamBilinir ? tl.guncel + ham.guncel : null;
  return {
    onceki, guncel,
    onceki_donem: { kontrol_bekliyor: d1.kontrol_bekliyor, onaysiz_belge: d1.onaysiz, haric_belge: d1.haric, bos: d1.kovalar.size === 0 },
    guncel_donem: { kontrol_bekliyor: d2.kontrol_bekliyor, onaysiz_belge: d2.onaysiz, haric_belge: d2.haric, bos: d2.kovalar.size === 0 },
    para_birimleri,
    giderler,
    toplam_harcama: {
      para_birimi: 'TRY',
      onceki: para(harcama1), guncel: para(harcama2),
      fark: toplamBilinir ? para(harcama2 - harcama1) : null,
      degisim_yuzde: toplamBilinir ? yuzde(harcama2 - harcama1, harcama1) : null,
      not: 'TL kesinleşmiş net alış ile alışa girmeyen gider kayıtlarının toplamıdır.'
    },
    kampanya_kaybi: kampanyaKaybi(subeId, onceki, guncel),
    yontem: 'Ortak ürünlerde q = faturadaki ücretli + bedelsiz adet, p = KDV hariç satır tutarı / q. Onaysız belgeler hesaba girmez.'
  };
}

function ayDegisimi(subeId, ay, oncekiAyDegeri = oncekiAy(ay)) {
  return { ay, onceki_ay: oncekiAyDegeri, ...harcamaDegisimi(subeId, { guncel: ayAraligi(ay), onceki: ayAraligi(oncekiAyDegeri) }) };
}

module.exports = { harcamaDegisimi, ayDegisimi, oncekiAy, ayAraligi, giderDonemi, EN_UZUN_GUN };
