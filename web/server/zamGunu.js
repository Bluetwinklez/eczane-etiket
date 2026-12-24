'use strict';

const { kurus, adetOlcekle, bolYuvarla } = require('./faturaMaliyet');
const { gecerliGun, yerelGun, yerelGunUtcBaslangic, yerelGunUtcBitis } = require('./zaman');
const { csvTamponu } = require('./export');
const { xlsxYaz } = require('./xlsxYaz');

const SAYFA = 50;
function gunEkle(gun, adet) {
  const tarih = new Date(gun + 'T00:00:00Z');
  tarih.setUTCDate(tarih.getUTCDate() + adet);
  return tarih.toISOString().slice(0, 10);
}

function secenekler(q, hesap = true) {
  for (const v of Object.values(q)) if (typeof v !== 'string') throw new Error('Geçersiz sorgu');
  if (!gecerliGun(q.tarih)) throw new Error('Geçerli bir tarih seçin');
  const kapsam = q.kapsam || 'tumu';
  if (!['tumu', 'receteli', 'kategori'].includes(kapsam)) throw new Error('Geçersiz kapsam');
  if (kapsam === 'kategori' && (!q.kategori?.trim() || q.kategori.length > 200)) throw new Error('Kategori seçin');
  const sayfa = Number(q.sayfa || 1);
  if (!Number.isSafeInteger(sayfa) || sayfa < 1) throw new Error('Geçersiz sayfa');
  const sec = { tarih: q.tarih, kapsam, kategori: q.kategori || '', sayfa };
  if (!hesap) return sec;
  if (!/^\d{1,5}(?:[.,]\d{1,4})?$/.test(q.oran || '')) throw new Error('Beklenen artış yüzdesini yazın');
  const oran = adetOlcekle(q.oran.replace(',', '.'));
  if (oran <= 0n || oran > 10000n * 100000000n) throw new Error('Artış yüzdesi sıfırdan büyük, en fazla 10000 olmalı');
  const hafta = Number(q.hafta || 6);
  if (!Number.isInteger(hafta) || hafta < 1 || hafta > 52) throw new Error('Karşılama süresi 1 ile 52 hafta arasında olmalı');
  const nakitMetni = q.nakit?.trim() || '';
  if (nakitMetni && !/^\d{1,12}(?:[.,]\d{1,2})?$/.test(nakitMetni)) throw new Error('Nakit sınırını en fazla iki ondalıkla yazın');
  return { ...sec, oran, hafta, nakit: nakitMetni ? kurus(nakitMetni.replace(',', '.')) : null };
}

function filtre(sec) {
  if (sec.kapsam === 'receteli') return { sql: ' AND i.receteli = 1', p: [] };
  if (sec.kapsam === 'kategori') return { sql: ' AND i.kategori = ?', p: [sec.kategori] };
  return { sql: '', p: [] };
}

// JSON'da kuruşlar tamsayıdır. Hassasiyet kaybıyla sessizce yanlış tutar gösterilmez.
function tamPara(n) {
  if (n === null) return null;
  const sayi = Number(n);
  if (!Number.isSafeInteger(sayi)) throw new Error('Tutar hesaplama sınırını aşıyor; kapsamı daraltın');
  return sayi;
}
const fiyatOku = (n) => {
  const k = kurus(n);
  return k !== null && k > 0n ? k : null;
};

function degisenler(b, subeId, sec) {
  const f = filtre(sec);
  // Fiyat kataloğu ortaktır; yalnız kullanıcının şubesindeki ürünler görünür.
  return b.prepare(`SELECT i.id, i.ad, i.barkod, i.satis_fiyati, i.raf_konumu,
      MIN(g.tarih) AS ilk_degisim, MAX(g.tarih) AS son_degisim, i.kategori
    FROM ilac_stok st JOIN ilaclar i ON i.id = st.ilac_id
    JOIN fiyat_gecmisi g ON g.ilac_id = i.id
    WHERE st.sube_id = ? AND g.tarih >= ? AND g.eski_fiyat <> g.yeni_fiyat${f.sql}
    GROUP BY i.id ORDER BY i.ad COLLATE NOCASE, i.id`)
    .all(subeId, yerelGunUtcBaslangic(sec.tarih), ...f.p)
    .map((r) => ({ ...r, satis_kurus: tamPara(fiyatOku(r.satis_fiyati)) }));
}

// Fiyatı düşen ürünler: düşüş gününün başındaki şube stoğu ve o an elde görünen karekodlar.
// Stok zararı bildirimi eczacının işidir; burada yalnız kayıtlar listelenir, bildirim gönderilmez.
function dusenler(b, subeId, sec) {
  const bas = yerelGunUtcBaslangic(sec.tarih);
  const urunler = b.prepare(`WITH g AS (
      SELECT ilac_id, eski_fiyat, yeni_fiyat, tarih,
        ROW_NUMBER() OVER (PARTITION BY ilac_id ORDER BY tarih, rowid) AS ilk,
        ROW_NUMBER() OVER (PARTITION BY ilac_id ORDER BY tarih DESC, rowid DESC) AS son
      FROM fiyat_gecmisi WHERE tarih >= ?
    ), h AS (
      SELECT ilac_id, SUM(CASE WHEN tip = 'giris' THEN adet ELSE -adet END) AS net
      FROM stok_hareketleri WHERE sube_id = ? AND tarih >= ? GROUP BY ilac_id
    )
    SELECT i.id, i.ad, i.barkod, a.eski_fiyat, z.yeni_fiyat, z.tarih AS degisim, st.stok - COALESCE(h.net, 0) AS stok
    FROM g a JOIN g z ON z.ilac_id = a.ilac_id AND z.son = 1
      JOIN ilaclar i ON i.id = a.ilac_id JOIN ilac_stok st ON st.ilac_id = i.id AND st.sube_id = ?
      LEFT JOIN h ON h.ilac_id = i.id
    WHERE a.ilk = 1 AND z.yeni_fiyat < a.eski_fiyat
    ORDER BY i.ad COLLATE NOCASE, i.id`).all(bas, subeId, bas, subeId).filter((u) => u.stok > 0);
  if (!urunler.length) return [];
  const kutular = new Map();
  for (const k of b.prepare(`SELECT ilac_id, gtin, seri_no, parti_no, skt FROM (
      SELECT k.*, ROW_NUMBER() OVER (PARTITION BY ltrim(gtin, '0'), seri_no ORDER BY id DESC) AS sira
      FROM karekod_hareketleri k WHERE sube_id = ? AND tarih < ?
        AND ilac_id IN (SELECT value FROM json_each(?))
    ) WHERE sira = 1 AND tip IN ('giris', 'iade') ORDER BY skt, seri_no`)
    .all(subeId, bas, JSON.stringify(urunler.map((u) => u.id)))) {
    const { ilac_id: id, ...kutu } = k;
    if (!kutular.has(id)) kutular.set(id, []);
    kutular.get(id).push(kutu);
  }
  return urunler.map((u) => {
    const eski = fiyatOku(u.eski_fiyat), yeni = fiyatOku(u.yeni_fiyat);
    const karekodlar = kutular.get(u.id) || [];
    return { id: u.id, ad: u.ad, barkod: u.barkod, degisim: u.degisim, stok: u.stok, karekodlar,
      eski_kurus: tamPara(eski), yeni_kurus: tamPara(yeni),
      fark_kurus: eski === null || yeni === null ? null : tamPara((eski - yeni) * BigInt(u.stok)) };
  });
}

function hesapla(b, subeId, sec, bugun = yerelGun()) {
  const f = filtre(sec);
  const urunler = b.prepare(`SELECT i.id, i.ad, i.barkod, i.alis_fiyati, i.satis_fiyati, st.stok
    FROM ilac_stok st JOIN ilaclar i ON i.id = st.ilac_id WHERE st.sube_id = ?${f.sql}`)
    .all(subeId, ...f.p);
  const bas = yerelGunUtcBaslangic(gunEkle(bugun, -83));
  const bit = yerelGunUtcBitis(bugun);
  const hizlar = new Map(b.prepare(`SELECT k.ilac_id, SUM(k.adet) AS adet
    FROM satislar s JOIN satis_kalemleri k ON k.satis_id = s.id
    WHERE s.sube_id = ? AND s.tarih >= ? AND s.tarih < ? GROUP BY k.ilac_id`)
    .all(subeId, bas, bit).map((r) => [r.ilac_id, r.adet]));
  for (const r of b.prepare(`SELECT k.ilac_id, SUM(k.adet) AS adet
    FROM iadeler s JOIN iade_kalemleri k ON k.iade_id = s.id
    WHERE s.sube_id = ? AND s.stoga_alindi = 1 AND s.tarih >= ? AND s.tarih < ? GROUP BY k.ilac_id`).all(subeId, bas, bit)) {
    hizlar.set(r.ilac_id, (hizlar.get(r.ilac_id) || 0) - r.adet);
  }
  const yolda = new Map(b.prepare(`SELECT k.ilac_id, SUM(MAX(0, k.istenen_adet - k.teslim_alinan)) AS adet
    FROM siparisler s JOIN siparis_kalemleri k ON k.siparis_id = s.id
    WHERE s.sube_id = ? AND s.durum IN ('beklemede', 'gonderildi', 'kismi_teslim') GROUP BY k.ilac_id`)
    .all(subeId).map((r) => [r.ilac_id, r.adet]));
  const sktler = new Map(b.prepare(`SELECT ilac_id, MIN(skt) AS skt FROM ilac_partileri
    WHERE sube_id = ? AND miktar > 0 AND skt IS NOT NULL AND skt <> '' GROUP BY ilac_id`)
    .all(subeId).map((r) => [r.ilac_id, r.skt]));
  const artis = (k) => k === null ? null : k + bolYuvarla(k * sec.oran, 10000000000n);
  const toplam = { maliyet: 0n, satis: 0n, sonra_maliyet: 0n, sonra_satis: 0n, alis: 0n, kazanc: 0n };
  let eksikMaliyet = 0, eksikSatis = 0;
  const liste = [];
  for (const u of urunler) {
    const stok = Math.max(0, u.stok);
    const maliyet = fiyatOku(u.alis_fiyati), satis = fiyatOku(u.satis_fiyati);
    if (stok && maliyet === null) eksikMaliyet++;
    if (stok && satis === null) eksikSatis++;
    if (maliyet !== null) {
      toplam.maliyet += maliyet * BigInt(stok);
      toplam.sonra_maliyet += artis(maliyet) * BigInt(stok);
    }
    if (satis !== null) {
      toplam.satis += satis * BigInt(stok);
      toplam.sonra_satis += artis(satis) * BigInt(stok);
    }
    const net = Math.max(0, hizlar.get(u.id) || 0);
    if (net <= 0 || maliyet === null) continue;
    const acik = yolda.get(u.id) || 0;
    const ihtiyac = Math.max(0, Math.ceil(net * sec.hafta / 12) - u.stok - acik);
    if (!ihtiyac) continue;
    const skt = sktler.get(u.id) || null;
    const gun = skt && gecerliGun(skt) ? Math.max(0, Math.round((Date.parse(skt + 'T00:00:00Z') - Date.parse(bugun + 'T00:00:00Z')) / 86400000)) : null;
    liste.push({ ilac_id: u.id, ad: u.ad, barkod: u.barkod, stok: u.stok, net_satis: net,
      haftalik: net / 12, acik_siparis: acik, ihtiyac, skt, skt_kapasite: gun === null ? null : Math.floor(net * gun / 84),
      birim: maliyet, avantaj: artis(maliyet) - maliyet });
  }
  // Kuruşla çapraz çarpım: TL başına avantaj sırası yuvarlanmış oranla bozulmaz.
  liste.sort((a, c) => {
    const fark = c.avantaj * a.birim - a.avantaj * c.birim;
    return fark > 0n ? 1 : fark < 0n ? -1 : a.ilac_id - c.ilac_id;
  });
  let kalan = sec.nakit;
  const oneriler = liste.map((u) => {
    const adet = kalan === null ? u.ihtiyac : Math.min(u.ihtiyac, Number(kalan / u.birim));
    const tutar = u.birim * BigInt(adet), kazanc = u.avantaj * BigInt(adet);
    if (kalan !== null) kalan -= tutar;
    toplam.alis += tutar;
    toplam.kazanc += kazanc;
    const { birim, avantaj, ...r } = u;
    return { ...r, onerilen_adet: adet, birim_kurus: tamPara(birim), birim_kazanc_kurus: tamPara(avantaj),
      tutar_kurus: tamPara(tutar), kazanc_kurus: tamPara(kazanc),
      skt_uyari: r.skt_kapasite !== null && stokToplami(r, adet) > r.skt_kapasite };
  });
  const ozet = Object.fromEntries(Object.entries(toplam).map(([k, v]) => [k + '_kurus', tamPara(v)]));
  return { bugun, satis_baslangic: gunEkle(bugun, -83), tarih: sec.tarih, hafta: sec.hafta,
    ozet: { ...ozet, maliyet_fark_kurus: tamPara(toplam.sonra_maliyet - toplam.maliyet),
      satis_fark_kurus: tamPara(toplam.sonra_satis - toplam.satis), eksik_maliyet: eksikMaliyet, eksik_satis: eksikSatis }, oneriler };
}

function stokToplami(u, adet) { return Math.max(0, u.stok) + u.acik_siparis + adet; }
function sayfala(liste, sayfa) {
  const toplamSayfa = Math.max(1, Math.ceil(liste.length / SAYFA));
  const no = Math.min(sayfa, toplamSayfa);
  return { satirlar: liste.slice((no - 1) * SAYFA, no * SAYFA), toplam: liste.length, sayfa: no, toplam_sayfa: toplamSayfa };
}

function agirIs(b, { subeId, tur, q }) {
  if (tur === 'kategoriler') return b.prepare(`SELECT DISTINCT i.kategori FROM ilac_stok st JOIN ilaclar i ON i.id = st.ilac_id
    WHERE st.sube_id = ? AND i.kategori IS NOT NULL AND i.kategori <> '' ORDER BY i.kategori`).all(subeId).map((r) => r.kategori);
  const sec = secenekler(q, !['degisenler', 'dusenler', 'dusenlerXlsx'].includes(tur));
  if (tur === 'dusenler') return sayfala(dusenler(b, subeId, sec), sec.sayfa);
  if (tur === 'dusenlerXlsx') {
    const liste = dusenler(b, subeId, sec);
    const tl = (k) => k === null ? '' : k / 100;
    return xlsxYaz([{ ad: 'Fiyatı düşenler', satirlar: [['Ürün', 'Barkod', 'Eski fiyat (TL)', 'Yeni fiyat (TL)', 'Gün başı stok', 'Kayıtlı karekod', 'Raf fiyatı farkı (TL)'],
      ...liste.map((u) => [u.ad, u.barkod || '', tl(u.eski_kurus), tl(u.yeni_kurus), u.stok, u.karekodlar.length, tl(u.fark_kurus)])] },
    { ad: 'Karekodlar', satirlar: [['Ürün', 'GTIN', 'Seri no', 'Parti no', 'Son kullanma'],
      ...liste.flatMap((u) => u.karekodlar.map((k) => [u.ad, k.gtin, k.seri_no, k.parti_no || '', k.skt || '']))] }]);
  }
  if (tur === 'degisenler') return sayfala(degisenler(b, subeId, sec), sec.sayfa);
  const sonuc = hesapla(b, subeId, sec);
  if (tur === 'taslak') {
    return { gun: 84, gruplar: [{ tedarikci_id: null, tedarikci: 'Depo seçin', tutar: sonuc.ozet.alis_kurus / 100,
      kalemler: sonuc.oneriler.filter((u) => u.onerilen_adet > 0).map((u) => ({ ...u,
        istenen_adet: u.onerilen_adet, yolda: u.acik_siparis, yetecek_gun: u.haftalik ? Math.floor(u.stok * 7 / u.haftalik) : null,
        tahmini_birim_fiyat: u.birim_kurus / 100, alternatifler: [] })) }] };
  }
  if (tur === 'csv' || tur === 'xlsx') {
    const sutunlar = [
      ['ad', 'Ürün'], ['barkod', 'Barkod'], ['haftalik', 'Haftalık net satış'], ['stok', 'Stok'], ['acik_siparis', 'Açık sipariş'],
      ['ihtiyac', 'Sınır öncesi adet'], ['onerilen_adet', 'Önerilen adet'], ['birim_kurus', 'Alış (kuruş)'],
      ['tutar_kurus', 'Tutar (kuruş)'], ['kazanc_kurus', 'Tahmini maliyet avantajı (kuruş)'], ['skt', 'En erken son kullanma tarihi'], ['uyari', 'Uyarı']
    ].map(([alan, baslik]) => ({ alan, baslik }));
    const satirlar = sonuc.oneriler.map((u) => ({ ...u, uyari: u.skt_uyari ? 'Son kullanma tarihine kadar satılması zor' : !u.skt ? 'Son kullanma tarihi bilinmiyor' : '' }));
    if (tur === 'csv') return csvTamponu(satirlar, sutunlar);
    return xlsxYaz([{ ad: 'Zam hazırlığı', satirlar: [sutunlar.map((s) => s.baslik), ...satirlar.map((r) => sutunlar.map((s) => r[s.alan] ?? ''))] },
      { ad: 'Özet', satirlar: [['Tarih', sec.tarih], ['Artış yüzdesi', q.oran], ['Karşılama haftası', sec.hafta],
        ['Değerler kayıtlı alış ve satış fiyatlarına göredir. Eksik fiyatlar toplama katılmaz.'],
        ...Object.entries(sonuc.ozet).map(([k, v]) => [k, v])] }]);
  }
  return { ...sonuc, oneriler: sayfala(sonuc.oneriler, sec.sayfa) };
}

module.exports = { agirIs, hesapla, secenekler, degisenler, dusenler };
