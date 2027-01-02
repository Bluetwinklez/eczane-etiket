const { db } = require('./db');
const { kurus, para, paraBirimi, satirMaliyeti } = require('./faturaMaliyet');
const { gecerliGun, sqlYerelGun } = require('./zaman');

const ONAYLI = 'onaylandi';
const ALANLAR = ['kdv_haric', 'kdv', 'toplam'];
const MUTLAK = (n) => n < 0n ? -n : n;
const topla = (a, b) => a === null || b === null ? null : a + b;

function donemKosulu(tarih, kayit, bas, bit) {
  // Tarihsiz belgeler kayıt gününde yalnızca kontrol listesine çıkar.
  const gun = `CASE WHEN date(${tarih}, '+0 days') = ${tarih} THEN ${tarih} ELSE ${sqlYerelGun(kayit)} END`;
  const p = [];
  const kosul = [];
  if (gecerliGun(bas)) { kosul.push(`${gun} >= ?`); p.push(bas); }
  if (gecerliGun(bit)) { kosul.push(`${gun} <= ?`); p.push(bit); }
  return { kosul: kosul.length ? ' AND ' + kosul.join(' AND ') : '', p };
}

function vknNo(vkn, no) {
  const vergiNo = vkn?.trim();
  const faturaNo = no?.trim().toLocaleLowerCase('tr-TR');
  return /^\d{10,11}$/.test(vergiNo) && faturaNo ? vergiNo + ':' + faturaNo : null;
}

function eskiKabuller(sube, bas, bit) {
  const { kosul, p } = donemKosulu('m.fatura_tarihi', 'm.tarih', bas, bit);
  const kabuller = db.prepare(`SELECT m.id, m.fatura_id, m.fatura_no, m.fatura_tarihi AS tarih,
      m.toplam_tutar AS toplam, t.vergi_no, t.firma_adi AS tedarikci_ad,
      f.para_birimi AS fatura_parasi, f.durum AS fatura_durumu,
      f.tedarikci_vkn AS bagli_vkn, f.fatura_no AS bagli_no
    FROM mal_kabulleri m LEFT JOIN tedarikciler t ON t.id = m.tedarikci_id
    LEFT JOIN faturalar f ON f.sube_id = m.sube_id AND f.id = m.fatura_id
    WHERE m.sube_id = ? AND m.geri_alma_tarihi IS NULL${kosul} ORDER BY m.id`).all(sube, ...p);
  if (!kabuller.length) return [];

  // Bağ ve belge kimliği dönem filtresinden önce değerlendirilir.
  const tersBaglar = new Map();
  const onayliKimlikler = new Set();
  for (const f of db.prepare(`SELECT durum, mal_kabul_id, belge_tipi, tedarikci_vkn, fatura_no, para_birimi
    FROM faturalar WHERE sube_id = ? AND (mal_kabul_id IS NOT NULL OR durum = 'onaylandi') AND COALESCE(belge_turu, belge_tipi) <> 'irsaliye'
    ORDER BY id`).all(sube)) {
    if (f.mal_kabul_id && (!tersBaglar.has(f.mal_kabul_id) || f.durum === ONAYLI)) {
      tersBaglar.set(f.mal_kabul_id, f);
    }
    const kimlik = vknNo(f.tedarikci_vkn, f.fatura_no);
    if (kimlik && f.durum === ONAYLI && f.belge_tipi === 'alis') onayliKimlikler.add(kimlik);
  }
  const sonuc = [];
  for (const m of kabuller) {
    const ters = tersBaglar.get(m.id);
    if (m.fatura_durumu === ONAYLI || ters?.durum === ONAYLI) continue;
    const bagliKimlik = vknNo(m.bagli_vkn, m.bagli_no) ?? vknNo(ters?.tedarikci_vkn, ters?.fatura_no);
    const kimlik = bagliKimlik ?? vknNo(m.vergi_no, m.fatura_no);
    if (onayliKimlikler.has(kimlik)) continue;
    const paraKod = m.fatura_id !== null ? m.fatura_parasi : ters ? ters.para_birimi : 'TRY';
    sonuc.push({ ...m, kaynak: 'mal_kabul', belge_tipi: 'alis', para_birimi: paraKod });
  }
  return sonuc;
}

function belgeTutarlari(belge) {
  const tutarlar = Object.fromEntries(ALANLAR.map((alan) => [alan, kurus(belge[alan])]));
  const yon = belge.belge_tipi === 'iade' ||
    (belge.belge_tipi === 'fiyat_farki' && (tutarlar.toplam || tutarlar.kdv_haric || tutarlar.kdv) < 0n) ? -1n : 1n;
  if (belge.belge_tipi !== 'alis') {
    for (const alan of ALANLAR) {
      if (tutarlar[alan] !== null) tutarlar[alan] = yon * MUTLAK(tutarlar[alan]);
    }
  }
  return { tutarlar, yon };
}

function kdvGrubuEkle(gruplar, oran, matrah, kdv) {
  const onceki = gruplar.get(oran) || { oran, matrah: 0n, kdv: 0n };
  gruplar.set(oran, { oran, matrah: topla(onceki.matrah, matrah), kdv: topla(onceki.kdv, kdv) });
}

function kdvGruplariniIsle(gruplar, belge, kalemler, tutarlar, yon) {
  const satirlar = kalemler.map((k) => {
    const m = satirMaliyeti({ ...k, para_birimi: belge.para_birimi });
    return { oran: m.kdv_orani, matrah: kurus(m.tutar), kdv: kurus(m.kdv_tutari) };
  });
  const toplam = (alan) => satirlar.reduce((t, s) => t + (s[alan] ?? 0n), 0n);
  // Bazı iade ve fark belgelerinde başlık ve satırlar farklı işaretle saklanır.
  const isaret = (alan) => belge.belge_tipi === 'alis' ? 1n : yon * (toplam(alan) < 0n ? -1n : 1n);
  const matrahIsareti = isaret('matrah');
  const kdvIsareti = isaret('kdv');
  let bilinenMatrah = 0n;
  let bilinenKdv = 0n;
  for (const s of satirlar) {
    if (s.oran === null) continue;
    const matrah = s.matrah === null ? null : s.matrah * matrahIsareti;
    const kdv = s.kdv === null ? null : s.kdv * kdvIsareti;
    kdvGrubuEkle(gruplar, s.oran, matrah, kdv);
    bilinenMatrah += matrah ?? 0n;
    bilinenKdv += kdv ?? 0n;
  }
  // Başlık ile oranı bilinen satırlar arasındaki farkın hangi orana ait olduğu bilinmiyor.
  const kalanMatrah = topla(tutarlar.kdv_haric, -bilinenMatrah);
  const kalanKdv = topla(tutarlar.kdv, -bilinenKdv);
  if (kalanMatrah !== 0n || kalanKdv !== 0n) kdvGrubuEkle(gruplar, null, kalanMatrah, kalanKdv);
  return kalanMatrah !== 0n || kalanKdv !== 0n || satirlar.some((s) => s.oran === null || s.matrah === null || s.kdv === null);
}

function belgeOzeti(b, kod) {
  return { id: b.id, kaynak: b.kaynak, durum: b.durum, belge_tipi: b.belge_tipi,
    fatura_no: b.fatura_no, tedarikci_ad: b.tedarikci_ad, tarih: b.tarih, para_birimi: kod, toplam: para(kurus(b.toplam)) };
}

// belgeler: true ise kesinleşmiş toplama giren her belgenin işaretli kuruş tutarları da döner (Paket 12 iç kullanımı).
function alisDonemi(sube, { bas, bit, faturaSuzgeci, belgeler = false } = {}) {
  const { kosul, p } = donemKosulu('tarih', 'olusturma', bas, bit);
  // faturaSuzgeci, liste rotasının parametreli sorgusundan gelir. Belge aramalarında kapsam listedeki faturalardır.
  const filtre = faturaSuzgeci || { where: 'sube_id = ?', p: [sube] };
  const faturalar = db.prepare(`SELECT id, 'fatura' AS kaynak, durum, belge_tipi, belge_turu, fatura_no, tedarikci_ad,
        tarih, para_birimi, kdv_haric, kdv, toplam, iptal_tarihi, odeme_sekli
      FROM faturalar WHERE (${filtre.where})${kosul} ORDER BY id`).all(...filtre.p, ...p);
  const kabuller = faturaSuzgeci ? [] : eskiKabuller(sube, bas, bit);
  const kalemSorgu = db.prepare(`SELECT miktar, mf, birim_fiyat, iskonto_orani, tutar, kdv_orani, kdv_tutari
    FROM fatura_kalemleri WHERE fatura_id = ?`);
  const paraGruplari = new Map();
  const onaysiz = [];
  const haric = [];
  // İptal edilen belge onay beklemez; irsaliyenin tutarı faturasıyla gelir. İkisi de toplama girmez, dönemi bekletmez.
  const kapsamDisi = [];
  const dahilBelgeler = [];
  let eksik = false;
  for (const b of [...faturalar, ...kabuller]) {
    const kod = paraBirimi(b.para_birimi);
    const disi = b.iptal_tarihi ? 'iptal' : b.belge_turu === 'irsaliye' && b.durum === ONAYLI ? 'irsaliye' : null;
    if (disi) {
      kapsamDisi.push({ ...belgeOzeti(b, kod), neden: disi });
      continue;
    }
    if (b.kaynak === 'fatura' && b.durum !== ONAYLI) {
      onaysiz.push(belgeOzeti(b, kod));
      continue;
    }
    const neden = !gecerliGun(b.tarih) ? 'tarih' : kod === null ? 'para_birimi' : null;
    if (neden) {
      haric.push({ ...belgeOzeti(b, kod), neden });
      continue;
    }
    if (!paraGruplari.has(kod)) {
      paraGruplari.set(kod, { para_birimi: kod, adet: 0, alis_adet: 0, mal_kabul_adet: 0,
        kdv_haric: 0n, kdv: 0n, toplam: 0n, iade_toplam: 0n, fiyat_farki_toplam: 0n, odeme: { pesin: 0n, haftalik: 0n, vadeli: 0n, belirsiz: 0n }, kdv_gruplari: new Map() });
    }
    const g = paraGruplari.get(kod);
    const { tutarlar, yon } = belgeTutarlari(b);
    if (belgeler) {
      dahilBelgeler.push({ id: b.id, kaynak: b.kaynak, belge_tipi: b.belge_tipi, belge_turu: b.belge_turu ?? null, para_birimi: kod, tutarlar });
    }
    g.adet++;
    if (b.kaynak === 'mal_kabul') g.mal_kabul_adet++;
    else if (b.belge_tipi === 'alis') g.alis_adet++;
    for (const alan of ALANLAR) g[alan] = topla(g[alan], tutarlar[alan]);
    const sekil = b.odeme_sekli in g.odeme ? b.odeme_sekli : 'belirsiz';
    g.odeme[sekil] = topla(g.odeme[sekil], tutarlar.toplam);
    if (b.belge_tipi === 'iade') g.iade_toplam = topla(g.iade_toplam, tutarlar.toplam === null ? null : -tutarlar.toplam);
    if (b.belge_tipi === 'fiyat_farki') g.fiyat_farki_toplam = topla(g.fiyat_farki_toplam, tutarlar.toplam);
    const kalemler = b.kaynak === 'fatura' ? kalemSorgu.all(b.id) : [];
    const eksikKdv = kdvGruplariniIsle(g.kdv_gruplari, b, kalemler, tutarlar, yon);
    eksik ||= eksikKdv || tutarlar.toplam === null;
  }
  const para_birimleri = [...paraGruplari.values()].sort((a, b) => a.para_birimi.localeCompare(b.para_birimi)).map((g) => ({
    ...g, kdv_haric: para(g.kdv_haric), kdv: para(g.kdv), toplam: para(g.toplam),
    odeme: Object.fromEntries(Object.entries(g.odeme).map(([k, v]) => [k, para(v)])),
    iade_toplam: para(g.iade_toplam), fiyat_farki_toplam: para(g.fiyat_farki_toplam),
    kdv_gruplari: [...g.kdv_gruplari.values()].sort((a, b) => (a.oran ?? Infinity) - (b.oran ?? Infinity))
      .map(({ oran, matrah, kdv }) => ({ oran, matrah: para(matrah), kdv: para(kdv) }))
  }));
  const sonuc = { para_birimleri, onaysiz, haric, kontrol_bekliyor: eksik || onaysiz.length > 0 || haric.length > 0 };
  if (belgeler) Object.assign(sonuc, { belgeler: dahilBelgeler, kapsam_disi: kapsamDisi });
  return sonuc;
}

module.exports = { alisDonemi };
