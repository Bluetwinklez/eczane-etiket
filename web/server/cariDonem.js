const { db } = require('./db');
const { kurus, para, paraBirimi } = require('./faturaMaliyet');
const { gecerliGun, sqlYerelGun, yerelGun } = require('./zaman');

const pozitif = (n) => n > 0n ? n : 0n;
const enAz = (a, b) => a < b ? a : b;
const tutarlariCevir = (satir) => Object.fromEntries(Object.entries(satir)
  .map(([alan, deger]) => [alan, typeof deger === 'bigint' ? para(deger) : deger]));

function cariDonemOku({ baslangic = '', bitis = '' }) {
  const bugun = yerelGun();
  const bas = baslangic === '' ? bugun.slice(0, 8) + '01' : baslangic;
  const bit = bitis === '' ? bugun : bitis;
  if (!gecerliGun(bas) || !gecerliGun(bit)) return { hata: 'Tarihler YYYY-AA-GG biçiminde olmalı' };
  if (bas > bit) return { hata: 'Başlangıç tarihi bitişten sonra olamaz' };
  return { bas, bit };
}

function hareketGunu(h) {
  return gecerliGun(h.belge_tarihi) ? h.belge_tarihi : h.kayit_gunu;
}

function cariHareketleri(sube, tedarikciId = null) {
  const kosullar = [];
  const parametreler = [];
  if (sube !== undefined) { kosullar.push('h.sube_id = ?'); parametreler.push(sube); }
  if (tedarikciId != null) { kosullar.push('h.tedarikci_id = ?'); parametreler.push(tedarikciId); }
  const where = kosullar.length ? 'WHERE ' + kosullar.join(' AND ') : '';
  // Doğrudan cari bağlantısı (fiyat farkı) ve iki yönde saklanan mal kabul bağlantısı.
  return db.prepare(`WITH cari_bag AS (
      SELECT sube_id, tedarikci_hareket_id, MIN(id) AS fatura_id FROM faturalar
      WHERE tedarikci_hareket_id IS NOT NULL GROUP BY sube_id, tedarikci_hareket_id
    ), kabul_bag AS (
      SELECT sube_id, mal_kabul_id, COALESCE(MIN(CASE WHEN durum = 'onaylandi' THEN id END), MIN(id)) AS fatura_id
      FROM faturalar WHERE mal_kabul_id IS NOT NULL GROUP BY sube_id, mal_kabul_id
    )
    SELECT h.*, t.firma_adi, k.ad_soyad AS kullanici_adi, ${sqlYerelGun('h.tarih')} AS kayit_gunu,
      f.id AS bagli_id, f.para_birimi AS belge_parasi, f.belge_tipi
    FROM tedarikci_hareketleri h
    JOIN tedarikciler t ON t.id = h.tedarikci_id
    LEFT JOIN kullanicilar k ON k.id = h.kullanici_id
    LEFT JOIN mal_kabulleri m ON m.id = h.mal_kabul_id AND m.sube_id = h.sube_id
    LEFT JOIN cari_bag c ON c.sube_id = h.sube_id AND c.tedarikci_hareket_id = h.id
    LEFT JOIN kabul_bag b ON b.sube_id = h.sube_id AND b.mal_kabul_id = m.id
    LEFT JOIN faturalar f ON f.sube_id = h.sube_id AND f.id = COALESCE(c.fatura_id, m.fatura_id, b.fatura_id)
    ${where} ORDER BY h.tarih, h.id`).all(...parametreler).map((h) => {
    const { bagli_id, belge_parasi, belge_tipi, ...hareket } = h;
    let tur = hareket.tip === 'fatura' ? 'yeni_borc' : 'odeme';
    if (hareket.odeme_sekli === 'iade') tur = 'iade';
    else if (belge_tipi === 'fiyat_farki' || hareket.aciklama === 'Veri taşıma: devir bakiyesi') tur = 'duzeltme';
    return { ...hareket, hareket_turu: tur, hareket_gunu: hareketGunu(hareket),
      para_birimi: bagli_id === null ? 'TRY' : paraBirimi(belge_parasi) };
  });
}

function isaretliTutar(h) {
  const tutar = kurus(h.tutar);
  if (tutar === null) return null;
  if (h.hareket_turu === 'iade') return -pozitif(tutar) - pozitif(-tutar);
  return h.tip === 'fatura' ? tutar : -tutar;
}

function bosDonem() {
  return {
    acilis_bakiyesi: 0n, acilis_borcu: 0n, acilis_avansi: 0n, acilis_alacagi: 0n,
    yeni_borc: 0n, fatura_adedi: 0, iade: 0n, duzeltme: 0n, odeme: 0n,
    kapanis_bakiyesi: 0n, kapanis_borcu: 0n, kapanis_avansi: 0n, kapanis_alacagi: 0n
  };
}

function bakiyeKaydet(donem, alan, bakiye, avans, alacak) {
  donem[alan + '_bakiyesi'] = bakiye;
  donem[alan + '_borcu'] = pozitif(bakiye);
  donem[alan + '_avansi'] = avans;
  donem[alan + '_alacagi'] = alacak;
}

function cariDonemi(sube, { bas, bit }, hareketler = cariHareketleri(sube)) {
  const tedarikciler = new Map();
  const haric = [];
  const sirali = [...hareketler].sort((a, b) => (a.hareket_gunu || '').localeCompare(b.hareket_gunu || '') || a.id - b.id);
  const { net: tersNet, atla: tersAtla } = tersKayitNetleri(hareketler);
  const belgeler = new Map();
  for (const h of sirali) {
    if (h.hareket_gunu > bit) continue;
    const tutar = isaretliTutar(h);
    const neden = !h.hareket_gunu ? 'tarih' : !h.para_birimi ? 'para_birimi' : tutar === null ? 'tutar' : null;
    if (neden) {
      haric.push({ id: h.id, tedarikci_id: h.tedarikci_id, hareket_gunu: h.hareket_gunu, neden });
      continue;
    }
    const anahtar = `${h.tedarikci_id}:${h.para_birimi}`;
    if (!tedarikciler.has(anahtar)) {
      tedarikciler.set(anahtar, { tedarikci_id: h.tedarikci_id, firma_adi: h.firma_adi,
        para_birimi: h.para_birimi, ...bosDonem() });
    }
    const d = tedarikciler.get(anahtar);
    const bakiye = d.kapanis_bakiyesi + tutar;
    let { kapanis_avansi: avans, kapanis_alacagi: alacak } = d;
    if (tutar > 0n) {
      // Yeni borç önce devreden belge alacağını, ardından kalan avansı tüketir.
      const kullanilan = enAz(alacak, tutar);
      alacak -= kullanilan;
      avans = pozitif(avans - (tutar - kullanilan));
    } else {
      const fazla = pozitif(-bakiye) - pozitif(-d.kapanis_bakiyesi);
      if (h.hareket_turu === 'odeme') avans += fazla;
      else alacak += fazla;
    }
    bakiyeKaydet(d, 'kapanis', bakiye, avans, alacak);
    if (h.hareket_gunu < bas) {
      bakiyeKaydet(d, 'acilis', bakiye, avans, alacak);
    } else {
      d[h.hareket_turu] += ['odeme', 'iade'].includes(h.hareket_turu) ? -tutar : tutar;
      // Fatura adedi belge sayısıdır: ters kayıt ve geri alınıp yeniden girilen stok girişi ayrı satır ama aynı belge
      if (h.hareket_turu === 'yeni_borc' && !tersAtla.has(h.id) && netIsaretliTutar(h, tersNet) !== 0n) {
        const anahtar = `${h.tedarikci_id}:${h.para_birimi}`;
        if (!belgeler.has(anahtar)) belgeler.set(anahtar, new Set());
        belgeler.get(anahtar).add(h.belge_anahtari || `hareket:${h.id}`);
      }
    }
  }
  for (const d of tedarikciler.values()) d.fatura_adedi = belgeler.get(`${d.tedarikci_id}:${d.para_birimi}`)?.size ?? 0;
  const paraGruplari = new Map();
  const satirlar = [...tedarikciler.values()].sort((a, b) => a.tedarikci_id - b.tedarikci_id ||
    a.para_birimi.localeCompare(b.para_birimi));
  for (const satir of satirlar) {
    const kod = satir.para_birimi;
    if (!paraGruplari.has(kod)) paraGruplari.set(kod, { para_birimi: kod, ...bosDonem() });
    const grup = paraGruplari.get(kod);
    for (const alan of Object.keys(grup)) {
      if (alan !== 'para_birimi') grup[alan] += satir[alan];
    }
  }
  return { sube_id: sube, baslangic: bas, bitis: bit, kontrol_bekliyor: haric.length > 0, haric,
    tedarikciler: satirlar.map(tutarlariCevir),
    para_birimleri: [...paraGruplari.values()].sort((a, b) => a.para_birimi.localeCompare(b.para_birimi)).map(tutarlariCevir) };
}

// Ters kayıt (ters_hareket_id) yalnızca kendi asıl hareketini kapatır; başka belgeler için mahsup havuzuna girmez.
// Asıl hareket listede yoksa (ör. tarih süzgeci) ters kayıt sıradan hareket gibi kalır.
function tersKayitNetleri(hareketler) {
  const idler = new Set(hareketler.map((h) => h.id));
  const net = new Map();
  const atla = new Set();
  for (const h of hareketler) {
    const tutar = isaretliTutar(h);
    if (!h.ters_hareket_id || !idler.has(h.ters_hareket_id) || tutar === null) continue;
    atla.add(h.id);
    net.set(h.ters_hareket_id, (net.get(h.ters_hareket_id) || 0n) + tutar);
  }
  return { net, atla };
}

// Asıl hareketin ters kayıtlardan sonra kalan işaretli etkisi; tamamen ya da fazlasıyla terslenmişse 0.
function netIsaretliTutar(h, net) {
  const tutar = isaretliTutar(h);
  if (tutar === null || !net.has(h.id)) return tutar;
  const kalan = tutar + net.get(h.id);
  return kalan === 0n || (kalan > 0n) !== (tutar > 0n) ? 0n : kalan;
}

// Eski vade sırası korunur. Mahsup her tedarikçinin aynı şube ve para birimindeki hareketlerine uygulanır.
function acikCariFaturalari(hareketler) {
  const gruplar = new Map();
  const { net, atla } = tersKayitNetleri(hareketler);
  for (const h of hareketler) {
    if (atla.has(h.id)) continue;
    const tutar = netIsaretliTutar(h, net);
    if (!h.para_birimi || tutar === null || tutar === 0n) continue;
    const anahtar = `${h.sube_id}:${h.tedarikci_id}:${h.para_birimi}`;
    if (!gruplar.has(anahtar)) gruplar.set(anahtar, { faturalar: [], mahsup: 0n });
    const g = gruplar.get(anahtar);
    if (h.tip === 'fatura' && tutar > 0n) g.faturalar.push({ h, tutar });
    else g.mahsup -= tutar;
  }
  const vade = (h) => h.vade_tarihi || h.hareket_gunu || '';
  const acik = [];
  for (const g of gruplar.values()) {
    g.faturalar.sort((a, b) => vade(a.h).localeCompare(vade(b.h)) || a.h.id - b.h.id);
    for (const { h, tutar } of g.faturalar) {
      const mahsup = enAz(pozitif(g.mahsup), tutar);
      g.mahsup -= mahsup;
      if (tutar > mahsup) acik.push({ ...h, kalan: para(tutar - mahsup) });
    }
  }
  return acik.sort((a, b) => vade(a).localeCompare(vade(b)) || a.id - b.id);
}

function cariBakiye(tedarikciId, subeId, hareketler = cariHareketleri(subeId, tedarikciId)) {
  return para(hareketler.filter((h) => h.para_birimi === 'TRY')
    .reduce((toplam, h) => toplam + (isaretliTutar(h) ?? 0n), 0n));
}

function cariRaporSatirlari(donem) {
  const etiketler = [
    ['acilis_bakiyesi', 'Dönem başı bakiyesi'], ['acilis_borcu', 'Dönem başı borcu'],
    ['yeni_borc', 'Yeni borç'], ['iade', 'Cari iadeler'], ['duzeltme', 'Cari düzeltmeler'], ['odeme', 'Gerçek ödemeler'],
    ['kapanis_bakiyesi', 'Dönem sonu bakiyesi'], ['kapanis_borcu', 'Dönem sonu borcu'],
    ['kapanis_avansi', 'Dönem sonu avansı'], ['kapanis_alacagi', 'Dönem sonu alacağı']
  ];
  return donem.para_birimleri.flatMap((g) => etiketler.map(([alan, etiket]) =>
    ({ kalem: `${etiket} (${g.para_birimi})`, tutar: g[alan], para_birimi: g.para_birimi })));
}

module.exports = { cariDonemOku, cariDonemi, cariHareketleri, acikCariFaturalari, cariBakiye, hareketGunu, cariRaporSatirlari,
  tersKayitNetleri, netIsaretliTutar };
