'use strict';

// Geçmiş gerçekleşmiş alış maliyetleri (Paket 11).
// Kaynaklar: onaylı, iptal edilmemiş alış faturalarının katalog eşleşmeli satırları ve onaylı faturaya
// bağlanmamış eski mal kabul satırları. Bağlı mal kabuller (bölünmüş teslimatlar dahil) faturanın satırı
// üzerinden bir kez sayılır. Onaysız belgeler, iadeler, fiyat farkları, tarihsiz ve maliyeti eksik satırlar
// kıyasa girmez; dışarıda kalanlar sayılarıyla döner. Bu değerler güncel teklif değildir.
const { kurus, para, adetOlcekle, birim, bolYuvarla, satirMaliyeti, faturaSatirMaliyetleri, belgeIskontosuUygulayici, paraBirimi } = require('./faturaMaliyet');
const { yerelGun, gecerliGun, sqlYerelGun } = require('./zaman');
const { koliTuru, satirCarpani } = require('./koliCarpani');

const OLCEK = 100_000_000n;
const PARCA = 400;
const VARSAYILAN_ESIK = 15;
const KIYAS_LIMIT = 50;
const KIYAS_EN_COK_LIMIT = 500;
const LISTE_BOYU = 20;
const EN_UZUN_ARALIK_GUN = 731;
const GECMIS_UYARISI = 'Geçmiş gerçekleşmiş alış maliyetidir; güncel depo teklifi değildir.';
const TR_SIRALA = new Intl.Collator('tr');
// Katalog birimiyle aynı sayılan birim kodları. Diğerleri (koli, paket...) ayrı kıyas grubudur.
const KATALOG_BIRIMLERI = new Set(['', 'adet', 'ad', 'ad.', 'c62', 'niu', 'h87', 'kutu', 'kt', 'box', 'bx']);
const PENCERELER = [['son_30_gun', 30, 'gun'], ['son_90_gun', 90, 'gun'], ['son_6_ay', 6, 'ay'], ['son_12_ay', 12, 'ay']];

const y2 = (n) => Math.round(n * 100) / 100;
const katla = (s) => String(s ?? '').toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();
const barkodNormal = (b) => String(b ?? '').replace(/\D/g, '').replace(/^0+/, '');
const birimNormal = (b) => {
  const k = katla(b);
  return KATALOG_BIRIMLERI.has(k) ? 'adet' : k;
};

function esikOku(deger, varsayilan = VARSAYILAN_ESIK) {
  if (deger === undefined || deger === null || deger === '') return varsayilan;
  const n = Number(deger);
  return Number.isFinite(n) && n >= 0 && n <= 1000 ? n : varsayilan;
}

const vergiOku = (v) => (v === 'haric' ? 'haric' : 'dahil');

function gunKaydir(gun, miktar, birimTuru) {
  const t = new Date(gun + 'T00:00:00Z');
  if (birimTuru === 'ay') {
    const gunNo = t.getUTCDate();
    t.setUTCDate(1);
    t.setUTCMonth(t.getUTCMonth() - miktar);
    const sonGun = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    t.setUTCDate(Math.min(gunNo, sonGun));
  } else {
    t.setUTCDate(t.getUTCDate() - miktar);
  }
  return t.toISOString().slice(0, 10);
}

// Para gösterimi: tam sayıysa küsuratsız, değilse iki hane (85 TL, 93,50 TL).
function paraMetni(deger, kod) {
  const tam = Number.isInteger(deger);
  const metin = deger.toLocaleString('tr-TR', { minimumFractionDigits: tam ? 0 : 2, maximumFractionDigits: 2 });
  return `${metin} ${kod === 'TRY' ? 'TL' : kod}`;
}
const yuzdeMetni = (n) => '%' + Math.abs(n).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const degisimYuzde = (eski, yeni) => (eski > 0 && yeni !== null ? y2(((yeni - eski) / eski) * 100) : null);

// Son alış ile yeni maliyeti karşılaştırır; eşik ayarlanabilir, eksik veride değerlendirme üretmez.
function zamUyarisi(onceki, yeni, { esik = VARSAYILAN_ESIK, paraKodu = 'TRY' } = {}) {
  if (!(onceki > 0) || yeni === null || yeni === undefined || !Number.isFinite(yeni)) {
    return { onceki: onceki ?? null, yeni: yeni ?? null, degisim_yuzde: null, esik, esik_asildi: false, mesaj: null, neden: 'yetersiz_veri' };
  }
  const yuzde = degisimYuzde(onceki, yeni);
  const artis = yuzde > 0;
  const mesaj = yuzde === 0 ? null : `Bu ürünün son alış maliyeti ${paraMetni(onceki, paraKodu)} idi. `
    + `Yeni faturada ${paraMetni(yeni, paraKodu)} olarak görünüyor. Maliyet ${artis ? 'artışı' : 'düşüşü'} ${yuzdeMetni(yuzde)}.`;
  return { onceki, yeni, degisim_yuzde: yuzde, esik, esik_asildi: artis && yuzde >= esik, mesaj, neden: null };
}

// Ürün kimliği bazlı sorgular için kısmi dizin. Açılışı yavaşlatmamak için ilk kullanımda kurulur.
function dizinHazirla(baglanti) {
  try {
    baglanti.exec('CREATE INDEX IF NOT EXISTS idx_fatura_kalemleri_ilac ON fatura_kalemleri (ilac_id) WHERE ilac_id IS NOT NULL');
  } catch { /* salt okunur bağlantıda dizinsiz sorgu yine doğru sonuç verir */ }
}

function parcala(liste) {
  if (!liste) return [null];
  const temiz = [...new Set(liste.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
  const parcalar = [];
  for (let i = 0; i < temiz.length; i += PARCA) parcalar.push(temiz.slice(i, i + PARCA));
  return parcalar;
}

function faturaSorgusu(ilaclar, aralik) {
  const p = [];
  let ek = '';
  if (ilaclar) { ek += ` AND k.ilac_id IN (${ilaclar.map(() => '?').join(',')})`; p.push(...ilaclar); }
  if (aralik.bas) { ek += ' AND f.tarih >= ?'; p.push(aralik.bas); }
  if (aralik.bit) { ek += ' AND f.tarih <= ?'; p.push(aralik.bit); }
  if (aralik.haricFatura) { ek += ' AND f.id <> ?'; p.push(aralik.haricFatura); }
  return {
    sql: `SELECT 'fatura' AS kaynak, f.id AS belge_id, k.id AS satir_id, k.ilac_id, i.ad, i.barkod AS katalog_barkod,
        k.barkod, k.birim, k.birim_carpani, f.para_birimi, k.miktar, k.mf, k.birim_fiyat, k.iskonto_orani, k.kdv_orani, k.kdv_tutari, k.tutar,
        NULL AS alis_fiyati, CASE WHEN date(f.tarih, '+0 days') = f.tarih THEN f.tarih END AS tarih,
        f.tedarikci_vkn AS vkn, f.tedarikci_ad AS depo_ad, f.fatura_no AS belge_no,
        f.iskonto AS belge_iskontosu, f.kaynak AS belge_kaynagi
      FROM faturalar f JOIN fatura_kalemleri k ON k.fatura_id = f.id JOIN ilaclar i ON i.id = k.ilac_id
      WHERE f.sube_id = ? AND f.durum = 'onaylandi' AND f.iptal_tarihi IS NULL
        AND COALESCE(NULLIF(f.belge_turu, ''), f.belge_tipi, 'alis') = 'alis'${ek}`,
    p
  };
}

function malKabulSorgusu(ilaclar, aralik) {
  const gun = `CASE WHEN date(mk.fatura_tarihi, '+0 days') = mk.fatura_tarihi THEN mk.fatura_tarihi ELSE ${sqlYerelGun('mk.tarih')} END`;
  const p = [];
  let ek = '';
  if (ilaclar) { ek += ` AND mkk.ilac_id IN (${ilaclar.map(() => '?').join(',')})`; p.push(...ilaclar); }
  if (aralik.bas) { ek += ` AND ${gun} >= ?`; p.push(aralik.bas); }
  if (aralik.bit) { ek += ` AND ${gun} <= ?`; p.push(aralik.bit); }
  if (aralik.haricMalKabul) { ek += ' AND mk.id <> ?'; p.push(aralik.haricMalKabul); }
  return {
    sql: `SELECT 'mal_kabul' AS kaynak, mk.id AS belge_id, mkk.id AS satir_id, mkk.ilac_id, i.ad, i.barkod AS katalog_barkod,
        NULL AS barkod, NULL AS birim,
        COALESCE(bf.para_birimi, (SELECT x.para_birimi FROM faturalar x WHERE x.sube_id = mk.sube_id
          AND x.durum IN ('bekliyor', 'okunuyor', 'okundu', 'kontrol', 'hata', 'onaylandi') AND x.mal_kabul_id = mk.id LIMIT 1), 'TRY') AS para_birimi,
        mkk.adet AS miktar, mkk.mf, NULL AS birim_fiyat, NULL AS iskonto_orani, NULL AS kdv_orani, NULL AS kdv_tutari, NULL AS tutar,
        mkk.alis_fiyati, ${gun} AS tarih, t.vergi_no AS vkn, t.firma_adi AS depo_ad, mk.fatura_no AS belge_no
      FROM mal_kabul_kalemleri mkk JOIN mal_kabulleri mk ON mk.id = mkk.mal_kabul_id JOIN ilaclar i ON i.id = mkk.ilac_id
      LEFT JOIN tedarikciler t ON t.id = mk.tedarikci_id
      LEFT JOIN faturalar bf ON bf.id = mk.fatura_id AND bf.sube_id = mk.sube_id
      WHERE mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL${ek}
        AND NOT (bf.durum IS 'onaylandi' AND bf.iptal_tarihi IS NULL)
        AND NOT EXISTS (SELECT 1 FROM faturalar x WHERE x.sube_id = mk.sube_id AND x.durum = 'onaylandi'
          AND x.mal_kabul_id = mk.id AND x.iptal_tarihi IS NULL)`,
    p
  };
}

function depoKimligi(r) {
  const vkn = String(r.vkn ?? '').replace(/\D/g, '');
  if (/^\d{10,11}$/.test(vkn)) return { anahtar: 'vkn:' + vkn, ad: r.depo_ad?.trim() || vkn };
  const ad = katla(r.depo_ad);
  return ad ? { anahtar: 'ad:' + ad, ad: r.depo_ad.trim() } : { anahtar: 'belirtilmemis', ad: 'Belirtilmemiş' };
}

function satirBaglantisi(r) {
  return r.kaynak === 'fatura'
    ? { tur: 'fatura', fatura_id: r.belge_id, kalem_id: r.satir_id, api: `/api/faturalar/${r.belge_id}` }
    : { tur: 'mal_kabul', mal_kabul_id: r.belge_id, kalem_id: r.satir_id, api: `/api/mal-kabul/${r.belge_id}` };
}

// Ham satırı ortak maliyet biçimine getirir. Eksik veride null döner, sıfır kabul edilmez.
function satirCoz(r, vergi) {
  const paraKodu = paraBirimi(r.para_birimi);
  // Çarpanı bilinen koli kutuya çevrilir ve kutu alışlarıyla kıyaslanır; bilinmeyen koli kendi biriminde kalır
  const carpan = koliTuru(r.birim) ? r.birim_carpani || null : null;
  const kutu = carpan ?? 1;
  const adet = adetOlcekle(Number(r.miktar) * kutu);
  const mf = adetOlcekle(Number(r.mf ?? 0) * kutu);
  if (!paraKodu) return { neden: 'para_birimi' };
  if (adet === null || mf === null || adet <= 0n || mf < 0n) return { neden: 'eksik_maliyet' };
  const gelen = adet + mf;
  let tutar;
  let vergiBazi;
  let kdvOrani = null;
  if (r.kaynak === 'mal_kabul') {
    // Eski mal kabulde yalnızca kayıtlı alış fiyatı var; vergi bazı bilinmediği için kendi grubunda kalır.
    const fiyat = kurus(r.alis_fiyati);
    if (fiyat === null || fiyat < 0n) return { neden: 'eksik_maliyet' };
    tutar = bolYuvarla(fiyat * adet, OLCEK);
    vergiBazi = 'eski_kayit';
  } else {
    const m = satirMaliyeti({ ...r, para_birimi: paraKodu });
    const deger = vergi === 'haric' ? m.tutar : m.kdv_dahil;
    if (deger === null || deger === undefined) return { neden: 'eksik_maliyet' };
    tutar = kurus(deger);
    if (tutar === null || tutar < 0n) return { neden: 'eksik_maliyet' };
    vergiBazi = vergi === 'haric' ? 'kdv_haric' : 'kdv_dahil';
    kdvOrani = m.kdv_orani;
    if (vergi !== 'haric' && kdvOrani === null) return { neden: 'vergi_bazi' };
  }
  const satirBarkod = barkodNormal(r.barkod);
  const katalogBarkod = barkodNormal(r.katalog_barkod);
  const ambalaj = satirBarkod && katalogBarkod && satirBarkod !== katalogBarkod ? satirBarkod : katalogBarkod || 'katalog';
  const birimKodu = carpan ? 'adet' : birimNormal(r.birim);
  const vergiAnahtari = vergiBazi === 'kdv_dahil' ? `kdv_dahil:${kdvOrani}` : vergiBazi;
  const depo = depoKimligi(r);
  return {
    kaynak: r.kaynak,
    belge_id: r.belge_id,
    satir_id: r.satir_id,
    ilac_id: r.ilac_id,
    ad: r.ad,
    grup: [r.ilac_id, ambalaj, birimKodu, paraKodu, vergiAnahtari].join('|'),
    ambalaj,
    ambalaj_dogrulandi: Boolean(satirBarkod && satirBarkod === katalogBarkod),
    birim: birimKodu,
    para_birimi: paraKodu,
    vergi_bazi: vergiBazi,
    kdv_orani: kdvOrani,
    tarih: r.tarih,
    depo_anahtar: depo.anahtar,
    depo: depo.ad,
    belge_no: r.belge_no ?? null,
    adet: Number(r.miktar) * kutu,
    mf: Number(r.mf ?? 0) * kutu,
    gelen,
    tutar,
    birim_maliyet: birim(tutar, gelen),
    baglanti: satirBaglantisi(r)
  };
}

// Aynı gün: önce eski mal kabul, sonra fatura; aynı kaynakta belge ve satır kimliği sırası.
const satirSirasi = (a, b) => (a.tarih < b.tarih ? -1 : a.tarih > b.tarih ? 1 : 0)
  || (a.kaynak === b.kaynak ? 0 : a.kaynak === 'mal_kabul' ? -1 : 1)
  || a.belge_id - b.belge_id || a.satir_id - b.satir_id;

// Eşdeğer gerçekleşmiş alış satırlarını toplu sorgular.
function alisSatirlari(baglanti, subeId, { ilacIdler = null, bas = null, bit = null, vergi = 'dahil', haricFatura = null, haricMalKabul = null } = {}) {
  dizinHazirla(baglanti);
  const aralik = { bas: gecerliGun(bas) ? bas : null, bit: gecerliGun(bit) ? bit : null, haricFatura, haricMalKabul };
  const iskontoUygula = belgeIskontosuUygulayici(baglanti);
  const satirlar = [];
  const kapsamDisi = { tarihsiz: 0, eksik_maliyet: 0, para_birimi: 0, vergi_bazi: 0 };
  for (const parca of parcala(ilacIdler)) {
    for (const s of [faturaSorgusu(parca, aralik), malKabulSorgusu(parca, aralik)]) {
      for (const r of baglanti.prepare(s.sql).all(subeId, ...s.p)) {
        if (!gecerliGun(r.tarih)) { kapsamDisi.tarihsiz += 1; continue; }
        const c = satirCoz(iskontoUygula(r), vergi);
        if (c.neden) { kapsamDisi[c.neden] += 1; continue; }
        satirlar.push(c);
      }
    }
  }
  satirlar.sort(satirSirasi);
  return { satirlar, kapsam_disi: kapsamDisi };
}

function noktaGorunumu(s) {
  return {
    tarih: s.tarih,
    birim_maliyet: s.birim_maliyet,
    adet: s.adet,
    mf: s.mf,
    tutar: para(s.tutar),
    depo: s.depo,
    belge_no: s.belge_no,
    kaynak: s.kaynak,
    baglanti: s.baglanti
  };
}

function gruplaraAyir(satirlar) {
  const gruplar = new Map();
  for (const s of satirlar) {
    let g = gruplar.get(s.grup);
    if (!g) {
      g = { anahtar: s.grup, ilac_id: s.ilac_id, ad: s.ad, ambalaj: s.ambalaj, birim: s.birim, para_birimi: s.para_birimi, vergi_bazi: s.vergi_bazi, kdv_orani: s.kdv_orani, satirlar: [] };
      gruplar.set(s.grup, g);
    }
    g.satirlar.push(s);
  }
  return [...gruplar.values()];
}

function pencereDegisimi(noktalar, bugun, miktar, tur) {
  const bas = gunKaydir(bugun, miktar, tur);
  const icerde = noktalar.filter((n) => n.tarih >= bas && n.tarih <= bugun);
  if (!icerde.length) return { baslangic: bas, alim: 0, referans: null, son: null, degisim_yuzde: null, neden: 'pencerede_alis_yok' };
  const once = noktalar.filter((n) => n.tarih < bas);
  const referans = once.length ? once[once.length - 1] : icerde[0];
  const son = icerde[icerde.length - 1];
  if (referans === son) return { baslangic: bas, alim: icerde.length, referans: referans.birim_maliyet, son: son.birim_maliyet, degisim_yuzde: null, neden: 'yetersiz_veri' };
  return {
    baslangic: bas,
    alim: icerde.length,
    referans: referans.birim_maliyet,
    referans_tarih: referans.tarih,
    son: son.birim_maliyet,
    son_tarih: son.tarih,
    degisim_yuzde: degisimYuzde(referans.birim_maliyet, son.birim_maliyet),
    neden: null
  };
}

// Bir grubun istatistikleri: ilk, son, en düşük, en yüksek, basit ve ağırlıklı ortalama, pencereler.
function grupOzeti(g, { bugun, esik }) {
  const n = g.satirlar;
  let tutar = 0n;
  let gelen = 0n;
  let enDusuk = n[0];
  let enYuksek = n[0];
  let toplamBirim = 0;
  for (const s of n) {
    tutar += s.tutar;
    gelen += s.gelen;
    toplamBirim += s.birim_maliyet;
    if (s.birim_maliyet < enDusuk.birim_maliyet) enDusuk = s;
    if (s.birim_maliyet > enYuksek.birim_maliyet) enYuksek = s;
  }
  const ilk = n[0];
  const son = n[n.length - 1];
  const onceki = n.length > 1 ? n[n.length - 2] : null;
  const ozet = (s) => ({ birim_maliyet: s.birim_maliyet, tarih: s.tarih, depo: s.depo, baglanti: s.baglanti });
  return {
    anahtar: g.anahtar,
    ilac_id: g.ilac_id,
    ad: g.ad,
    ambalaj: g.ambalaj,
    birim: g.birim,
    para_birimi: g.para_birimi,
    vergi_bazi: g.vergi_bazi,
    kdv_orani: g.kdv_orani,
    alim_sayisi: n.length,
    toplam_gelen: Number(gelen) / Number(OLCEK),
    toplam_tutar: para(tutar),
    veri_tarihi: son.tarih,
    ilk: ozet(ilk),
    son: ozet(son),
    en_dusuk: ozet(enDusuk),
    en_yuksek: ozet(enYuksek),
    ortalama: y2(toplamBirim / n.length),
    agirlikli_ortalama: birim(tutar, gelen),
    pencereler: Object.fromEntries(PENCERELER.map(([ad, miktar, tur]) => [ad, pencereDegisimi(n, bugun, miktar, tur)])),
    son_degisim: zamUyarisi(onceki?.birim_maliyet ?? null, son.birim_maliyet, { esik, paraKodu: g.para_birimi }),
    satin_alma_notu: satinAlmaNotu(n, bugun, g.para_birimi),
    noktalar: n.map(noktaGorunumu)
  };
}

// Son 90 günde aynı eşdeğer üründe son alınan depodan daha düşük ortalamayla alım yapılmışsa not üretir.
function satinAlmaNotu(n, bugun, paraKodu) {
  const bas = gunKaydir(bugun, 90, 'gun');
  const depolar = new Map();
  for (const s of n) {
    if (s.tarih < bas || s.tarih > bugun) continue;
    const d = depolar.get(s.depo_anahtar) || { depo: s.depo, tutar: 0n, gelen: 0n, alim: 0 };
    d.tutar += s.tutar;
    d.gelen += s.gelen;
    d.alim += 1;
    depolar.set(s.depo_anahtar, d);
  }
  const son = n[n.length - 1];
  const sonDepo = depolar.get(son.depo_anahtar);
  if (!sonDepo || depolar.size < 2) return null;
  let enIyi = null;
  for (const [anahtar, d] of depolar) {
    if (anahtar === son.depo_anahtar) continue;
    if (!enIyi || d.tutar * enIyi.gelen < enIyi.tutar * d.gelen) enIyi = d;
  }
  if (!(enIyi.tutar * sonDepo.gelen < sonDepo.tutar * enIyi.gelen)) return null;
  const sonOrt = birim(sonDepo.tutar, sonDepo.gelen);
  const iyiOrt = birim(enIyi.tutar, enIyi.gelen);
  return {
    depo: enIyi.depo,
    ortalama: iyiOrt,
    son_depo: sonDepo.depo,
    son_depo_ortalama: sonOrt,
    fark_yuzde: degisimYuzde(iyiOrt, sonOrt),
    mesaj: `Bu ürün son 90 günde ${enIyi.depo} deposundan ${paraMetni(iyiOrt, paraKodu)} ortalama maliyetle alınmış; `
      + `son alınan ${sonDepo.depo} deposunun ortalaması ${paraMetni(sonOrt, paraKodu)}. ${GECMIS_UYARISI}`
  };
}

function fiyatGecmisi(baglanti, subeId, ilacId, { bugun = yerelGun(), vergi = 'dahil', esik = VARSAYILAN_ESIK } = {}) {
  const v = vergiOku(vergi);
  const { satirlar, kapsam_disi } = alisSatirlari(baglanti, subeId, { ilacIdler: [ilacId], bit: bugun, vergi: v });
  const gruplar = gruplaraAyir(satirlar)
    .map((g) => grupOzeti(g, { bugun, esik }))
    .sort((a, b) => (a.veri_tarihi < b.veri_tarihi ? 1 : a.veri_tarihi > b.veri_tarihi ? -1 : b.alim_sayisi - a.alim_sayisi));
  return {
    ilac_id: Number(ilacId),
    vergi_bazi: v === 'haric' ? 'kdv_haric' : 'kdv_dahil',
    bugun,
    esik,
    veri_tarihi: gruplar.reduce((t, g) => (t && t > g.veri_tarihi ? t : g.veri_tarihi), null),
    gruplar,
    kapsam_disi,
    uyari: GECMIS_UYARISI
  };
}

// Faturadaki satırların aynı eşdeğer gruptaki son alışla kıyası (belgenin kendisi hariç, belge gününe kadar).
function faturaSatirKiyasi(baglanti, fatura, kalemler, { vergi = 'dahil', esik = VARSAYILAN_ESIK } = {}) {
  const sonuc = new Map();
  const ilaclar = [...new Set(kalemler.map((k) => k.ilac_id).filter(Boolean))];
  const tarih = gecerliGun(fatura?.tarih) ? fatura.tarih : null;
  if (!ilaclar.length || !tarih) return sonuc;
  const v = vergiOku(vergi);
  const { satirlar } = alisSatirlari(baglanti, fatura.sube_id, {
    ilacIdler: ilaclar, bit: tarih, vergi: v, haricFatura: fatura.id, haricMalKabul: fatura.mal_kabul_id ?? null
  });
  const sonlar = new Map();
  for (const s of satirlar) sonlar.set(s.grup, s);
  const katalogSorgusu = baglanti.prepare('SELECT barkod FROM ilaclar WHERE id = ?');
  const katalog = new Map(ilaclar.map((id) => [id, katalogSorgusu.get(id)?.barkod ?? null]));
  const maliyetler = faturaSatirMaliyetleri(fatura, kalemler);
  for (const [i, k] of kalemler.entries()) {
    if (!k.ilac_id) continue;
    const iskontolu = maliyetler[i].belge_iskontosu > 0 ? { tutar: maliyetler[i].tutar, kdv_tutari: maliyetler[i].kdv_tutari } : {};
    const c = satirCoz({
      ...k, ...iskontolu, birim_carpani: satirCarpani(fatura, k), kaynak: 'fatura', belge_id: fatura.id, satir_id: k.id, katalog_barkod: katalog.get(k.ilac_id),
      para_birimi: fatura.para_birimi, tarih, vkn: fatura.tedarikci_vkn, depo_ad: fatura.tedarikci_ad, belge_no: fatura.fatura_no
    }, v);
    if (c.neden) { sonuc.set(k.id, { neden: c.neden === 'eksik_maliyet' ? 'yetersiz_veri' : c.neden }); continue; }
    const onceki = sonlar.get(c.grup);
    if (!onceki) { sonuc.set(k.id, { neden: 'esdeger_gecmis_yok', yeni: c.birim_maliyet }); continue; }
    sonuc.set(k.id, {
      ...zamUyarisi(onceki.birim_maliyet, c.birim_maliyet, { esik, paraKodu: c.para_birimi }),
      vergi_bazi: c.vergi_bazi,
      onceki_tarih: onceki.tarih,
      onceki_depo: onceki.depo,
      onceki_baglanti: onceki.baglanti,
      depo_degisti: onceki.depo_anahtar !== c.depo_anahtar
    });
  }
  return sonuc;
}

function aralikOku(sorgu = {}, bugun = yerelGun()) {
  const bit = gecerliGun(sorgu.bit) ? sorgu.bit : bugun;
  let bas = gecerliGun(sorgu.bas) ? sorgu.bas : gunKaydir(bit, 12, 'ay');
  if (bas > bit) return { hata: 'Başlangıç tarihi bitişten sonra olamaz' };
  if ((Date.parse(bit) - Date.parse(bas)) / 86400000 > EN_UZUN_ARALIK_GUN) bas = gunKaydir(bit, EN_UZUN_ARALIK_GUN, 'gun');
  return { bas, bit };
}

function sayiSecenegi(deger, varsayilan, enCok) {
  const n = Number(deger);
  return Number.isInteger(n) && n > 0 ? Math.min(n, enCok) : varsayilan;
}

// İki depo ortalaması arasındaki fark (miktar adet için): miktar × (tA/gA − tB/gB), kuruşla.
function miktarFarki(a, b, miktar) {
  return bolYuvarla(miktar * (a.tutar * b.gelen - b.tutar * a.gelen), a.gelen * b.gelen);
}

// Depolar arası eşdeğer maliyet kıyası ve listeler.
function depoKiyasi(baglanti, subeId, sorgu = {}) {
  const bugun = gecerliGun(sorgu.bugun) ? sorgu.bugun : yerelGun();
  const aralik = aralikOku(sorgu, bugun);
  if (aralik.hata) return { hata: aralik.hata };
  const vergi = vergiOku(sorgu.vergi);
  const esik = esikOku(sorgu.esik);
  const miktarSayi = Number(sorgu.miktar ?? 100);
  const miktar = adetOlcekle(Number.isFinite(miktarSayi) && miktarSayi > 0 && miktarSayi <= 1e6 ? miktarSayi : 100);
  const limit = sayiSecenegi(sorgu.limit, KIYAS_LIMIT, KIYAS_EN_COK_LIMIT);
  const ilacIdler = sorgu.ilac_id === undefined ? null : String(sorgu.ilac_id).split(',');
  const { satirlar, kapsam_disi } = alisSatirlari(baglanti, subeId, { ...aralik, vergi, ilacIdler });

  const urunler = [];
  const aylik = new Map();
  const depoOzeti = new Map();
  const pahaliAlimlar = [];
  for (const g of gruplaraAyir(satirlar)) {
    const depolar = new Map();
    const aylar = new Map();
    for (const s of g.satirlar) {
      const d = depolar.get(s.depo_anahtar) || { anahtar: s.depo_anahtar, depo: s.depo, alim: 0, tutar: 0n, gelen: 0n, en_dusuk: Infinity, son: null };
      d.alim += 1;
      d.tutar += s.tutar;
      d.gelen += s.gelen;
      d.en_dusuk = Math.min(d.en_dusuk, s.birim_maliyet);
      d.son = s;
      depolar.set(s.depo_anahtar, d);
      const ay = s.tarih.slice(0, 7);
      if (!aylar.has(ay)) aylar.set(ay, new Map());
      const ad = aylar.get(ay).get(s.depo_anahtar) || { tutar: 0n, gelen: 0n };
      ad.tutar += s.tutar;
      ad.gelen += s.gelen;
      aylar.get(ay).set(s.depo_anahtar, ad);
    }
    const sirali = [...depolar.values()].sort((a, b) => {
      const fark = a.tutar * b.gelen - b.tutar * a.gelen;
      return fark < 0n ? -1 : fark > 0n ? 1 : TR_SIRALA.compare(a.depo, b.depo);
    });
    const enUcuz = sirali[0];
    const enPahali = sirali[sirali.length - 1];
    const enUcuzOrt = birim(enUcuz.tutar, enUcuz.gelen);
    // Gerçekleşen alımların en düşük ortalamalı depodan yapılsaydı farkı
    let tasarruf = 0n;
    if (sirali.length > 1) {
      for (const d of sirali.slice(1)) tasarruf += d.tutar - bolYuvarla(enUcuz.tutar * d.gelen, enUcuz.gelen);
    }
    for (const [ay, ayDepolari] of aylar) {
      if (ayDepolari.size < 2) continue;
      const ds = [...ayDepolari.values()];
      const min = ds.reduce((m, d) => (d.tutar * m.gelen < m.tutar * d.gelen ? d : m));
      let ayTasarruf = 0n;
      for (const d of ds) if (d !== min) ayTasarruf += d.tutar - bolYuvarla(min.tutar * d.gelen, min.gelen);
      const anahtar = ay + '|' + g.para_birimi;
      const a = aylik.get(anahtar) || { ay, para_birimi: g.para_birimi, tasarruf: 0n, urun: 0 };
      a.tasarruf += ayTasarruf;
      a.urun += 1;
      aylik.set(anahtar, a);
    }
    for (const d of sirali) {
      const anahtar = d.anahtar + '|' + g.para_birimi;
      const o = depoOzeti.get(anahtar) || { depo: d.depo, para_birimi: g.para_birimi, urun: 0, kiyasli_urun: 0, en_ucuz: 0, en_pahali: 0, tutar: 0n, fazla_odeme: 0n };
      o.urun += 1;
      o.tutar += d.tutar;
      if (sirali.length > 1) {
        o.kiyasli_urun += 1;
        if (d === enUcuz) o.en_ucuz += 1;
        if (d === enPahali) o.en_pahali += 1;
        if (d !== enUcuz) o.fazla_odeme += d.tutar - bolYuvarla(enUcuz.tutar * d.gelen, enUcuz.gelen);
      }
      depoOzeti.set(anahtar, o);
    }
    if (sirali.length > 1) {
      for (const s of g.satirlar) {
        if (s.birim_maliyet > enUcuzOrt) {
          pahaliAlimlar.push({ ad: g.ad, ilac_id: g.ilac_id, para_birimi: g.para_birimi, depo: s.depo, tarih: s.tarih, birim_maliyet: s.birim_maliyet, en_dusuk_ortalama: enUcuzOrt, fark_yuzde: degisimYuzde(enUcuzOrt, s.birim_maliyet), baglanti: s.baglanti });
        }
      }
    }
    const depoGorunumu = sirali.map((d) => ({
      depo: d.depo,
      alim: d.alim,
      gelen: Number(d.gelen) / Number(OLCEK),
      tutar: para(d.tutar),
      ortalama: birim(d.tutar, d.gelen),
      en_dusuk: d.en_dusuk,
      son_maliyet: d.son.birim_maliyet,
      son_tarih: d.son.tarih,
      son_baglanti: d.son.baglanti,
      en_ucuza_gore_fark: d === enUcuz ? 0 : para(miktarFarki(d, enUcuz, miktar))
    }));
    urunler.push({
      anahtar: g.anahtar,
      ilac_id: g.ilac_id,
      ad: g.ad,
      ambalaj: g.ambalaj,
      birim: g.birim,
      para_birimi: g.para_birimi,
      vergi_bazi: g.vergi_bazi,
      kdv_orani: g.kdv_orani,
      depo_sayisi: sirali.length,
      veri_tarihi: g.satirlar[g.satirlar.length - 1].tarih,
      en_dusuk_depo: enUcuz.depo,
      en_dusuk_ortalama: enUcuzOrt,
      en_yuksek_depo: enPahali.depo,
      en_yuksek_ortalama: birim(enPahali.tutar, enPahali.gelen),
      fark_yuzde: sirali.length > 1 ? degisimYuzde(enUcuzOrt, birim(enPahali.tutar, enPahali.gelen)) : null,
      miktar_farki: sirali.length > 1 ? para(miktarFarki(enPahali, enUcuz, miktar)) : null,
      olasi_tasarruf: para(tasarruf),
      _tasarruf: tasarruf,
      depolar: depoGorunumu
    });
  }
  const kiyasli = urunler.filter((u) => u.depo_sayisi > 1);
  const paraSirasi = (a, b) => (a.para_birimi === b.para_birimi ? 0 : a.para_birimi === 'TRY' ? -1 : b.para_birimi === 'TRY' ? 1 : a.para_birimi < b.para_birimi ? -1 : 1);
  const temiz = (u) => {
    const kopya = { ...u };
    delete kopya._tasarruf;
    delete kopya.depolar;
    return kopya;
  };
  urunler.sort((a, b) => paraSirasi(a, b) || (b._tasarruf > a._tasarruf ? 1 : b._tasarruf < a._tasarruf ? -1 : 0) || TR_SIRALA.compare(a.ad, b.ad));
  const toplamSayfa = Math.max(1, Math.ceil(urunler.length / limit));
  const sayfa = Math.min(sayiSecenegi(sorgu.sayfa, 1, toplamSayfa), toplamSayfa);
  const toplamlar = new Map();
  for (const u of kiyasli) toplamlar.set(u.para_birimi, (toplamlar.get(u.para_birimi) ?? 0n) + u._tasarruf);
  return {
    donem: aralik,
    vergi_bazi: vergi === 'haric' ? 'kdv_haric' : 'kdv_dahil',
    miktar: Number(miktar) / Number(OLCEK),
    esik,
    veri_tarihi: satirlar.length ? satirlar[satirlar.length - 1].tarih : null,
    toplam_urun: urunler.length,
    kiyasli_urun: kiyasli.length,
    sayfa,
    limit,
    toplam_sayfa: toplamSayfa,
    urunler: urunler.slice((sayfa - 1) * limit, sayfa * limit).map((u) => {
      const kopya = { ...u };
      delete kopya._tasarruf;
      return kopya;
    }),
    toplam_tasarruf: [...toplamlar].map(([kod, t]) => ({ para_birimi: kod, tutar: para(t) })),
    listeler: {
      en_uygun: kiyasli.slice().sort((a, b) => TR_SIRALA.compare(a.ad, b.ad)).slice(0, LISTE_BOYU)
        .map((u) => ({ ad: u.ad, ilac_id: u.ilac_id, para_birimi: u.para_birimi, depo: u.en_dusuk_depo, ortalama: u.en_dusuk_ortalama, veri_tarihi: u.veri_tarihi })),
      en_pahali_alimlar: pahaliAlimlar.sort((a, b) => paraSirasi(a, b) || b.fark_yuzde - a.fark_yuzde).slice(0, LISTE_BOYU),
      en_yuksek_fark: kiyasli.slice().sort((a, b) => b.fark_yuzde - a.fark_yuzde).slice(0, LISTE_BOYU).map(temiz),
      en_cok_tasarruf: kiyasli.slice().sort((a, b) => paraSirasi(a, b) || (b._tasarruf > a._tasarruf ? 1 : b._tasarruf < a._tasarruf ? -1 : 0)).slice(0, LISTE_BOYU).map(temiz),
      depolar: [...depoOzeti.values()].map((o) => ({ ...o, tutar: para(o.tutar), fazla_odeme: para(o.fazla_odeme) }))
        .sort((a, b) => paraSirasi(a, b) || b.tutar - a.tutar),
      aylik_tasarruf: [...aylik.values()].map((a) => ({ ...a, tasarruf: para(a.tasarruf) }))
        .sort((a, b) => (a.ay < b.ay ? -1 : a.ay > b.ay ? 1 : paraSirasi(a, b)))
    },
    kapsam_disi,
    uyari: GECMIS_UYARISI
  };
}

// Dönem içindeki son maliyetin dönem öncesi son maliyetle kıyası: zamlananlar, düşenler, ilk kez/tekrar alınanlar.
function donemMaliyetDegisimleri(baglanti, subeId, sorgu = {}) {
  const bugun = gecerliGun(sorgu.bugun) ? sorgu.bugun : yerelGun();
  const aralik = aralikOku(sorgu, bugun);
  if (aralik.hata) return { hata: aralik.hata };
  const vergi = vergiOku(sorgu.vergi);
  const esik = esikOku(sorgu.esik);
  const { satirlar, kapsam_disi } = alisSatirlari(baglanti, subeId, { bit: aralik.bit, vergi });
  const zamlanan = [];
  const dusen = [];
  const ilkKez = [];
  const tekrar = [];
  const olaganDisi = [];
  for (const g of gruplaraAyir(satirlar)) {
    const icerde = g.satirlar.filter((s) => s.tarih >= aralik.bas);
    if (!icerde.length) continue;
    const once = g.satirlar.filter((s) => s.tarih < aralik.bas);
    const son = icerde[icerde.length - 1];
    const temel = { ad: g.ad, ilac_id: g.ilac_id, ambalaj: g.ambalaj, birim: g.birim, para_birimi: g.para_birimi, vergi_bazi: g.vergi_bazi, son_maliyet: son.birim_maliyet, son_tarih: son.tarih, depo: son.depo, baglanti: son.baglanti };
    if (!once.length) { ilkKez.push(temel); continue; }
    const ref = once[once.length - 1];
    const u = zamUyarisi(ref.birim_maliyet, son.birim_maliyet, { esik, paraKodu: g.para_birimi });
    const satir = { ...temel, onceki_maliyet: ref.birim_maliyet, onceki_tarih: ref.tarih, onceki_depo: ref.depo, onceki_baglanti: ref.baglanti, degisim_yuzde: u.degisim_yuzde, mesaj: u.mesaj };
    tekrar.push(satir);
    if (u.degisim_yuzde > 0) zamlanan.push(satir);
    if (u.degisim_yuzde < 0) dusen.push(satir);
    if (u.degisim_yuzde !== null && Math.abs(u.degisim_yuzde) >= esik) olaganDisi.push(satir);
  }
  const ada = (a, b) => TR_SIRALA.compare(a.ad, b.ad);
  return {
    donem: aralik,
    vergi_bazi: vergi === 'haric' ? 'kdv_haric' : 'kdv_dahil',
    esik,
    en_cok_zamlanan: zamlanan.sort((a, b) => b.degisim_yuzde - a.degisim_yuzde).slice(0, LISTE_BOYU),
    en_cok_dusen: dusen.sort((a, b) => a.degisim_yuzde - b.degisim_yuzde).slice(0, LISTE_BOYU),
    olagan_disi: olaganDisi.sort((a, b) => Math.abs(b.degisim_yuzde) - Math.abs(a.degisim_yuzde)),
    ilk_kez_alinan: ilkKez.sort(ada),
    tekrar_alinan_sayisi: tekrar.length,
    kapsam_disi,
    uyari: GECMIS_UYARISI
  };
}

// Tedarikçi fiyat uygunluğu: aynı eşdeğer üründe en az iki depodan alım olan gruplarda depo ortalamasının
// en düşük ortalamaya farkı. Yeterli kıyas yoksa değerlendirme üretilmez.
const EN_AZ_KIYAS = 3;
function tedarikciFiyatUygunlugu(baglanti, subeId, tedarikci, sorgu = {}) {
  const bugun = gecerliGun(sorgu.bugun) ? sorgu.bugun : yerelGun();
  const donem = aralikOku(sorgu, bugun);
  if (donem.hata) return donem;
  const vergi = vergiOku(sorgu.vergi);
  const vkn = String(tedarikci.vergi_no ?? '').replace(/\D/g, '');
  const anahtar = /^\d{10,11}$/.test(vkn) ? 'vkn:' + vkn : 'ad:' + katla(tedarikci.firma_adi);
  const { satirlar } = alisSatirlari(baglanti, subeId, { ...donem, vergi });
  const gruplar = gruplaraAyir(satirlar);
  let kiyas = 0;
  let enUcuz = 0;
  const farklar = [];
  for (const g of gruplar) {
    const depolar = new Map();
    for (const s of g.satirlar) {
      const d = depolar.get(s.depo_anahtar) || { tutar: 0n, gelen: 0n };
      d.tutar += s.tutar;
      d.gelen += s.gelen;
      depolar.set(s.depo_anahtar, d);
    }
    const bu = depolar.get(anahtar);
    if (!bu || depolar.size < 2) continue;
    const min = [...depolar.values()].reduce((m, d) => (d.tutar * m.gelen < m.tutar * d.gelen ? d : m));
    kiyas += 1;
    if (bu.tutar * min.gelen <= min.tutar * bu.gelen) enUcuz += 1;
    farklar.push(degisimYuzde(birim(min.tutar, min.gelen), birim(bu.tutar, bu.gelen)));
  }
  const yeterli = kiyas >= EN_AZ_KIYAS;
  return {
    donem,
    vergi_bazi: vergi === 'haric' ? 'kdv_haric' : 'kdv_dahil',
    kiyasli_urun: kiyas,
    en_az_kiyas: EN_AZ_KIYAS,
    yeterli_veri: yeterli,
    en_ucuz_oldugu_urun: yeterli ? enUcuz : null,
    en_ucuz_orani: yeterli ? y2((enUcuz / kiyas) * 100) : null,
    ortalama_fark_yuzde: yeterli ? y2(farklar.reduce((t, f) => t + f, 0) / farklar.length) : null,
    uyari: yeterli ? GECMIS_UYARISI : 'Yeterli karşılaştırılabilir alış yok; değerlendirme üretilmedi.'
  };
}

module.exports = {
  VARSAYILAN_ESIK,
  GECMIS_UYARISI,
  esikOku,
  zamUyarisi,
  alisSatirlari,
  fiyatGecmisi,
  faturaSatirKiyasi,
  depoKiyasi,
  donemMaliyetDegisimleri,
  tedarikciFiyatUygunlugu
};
