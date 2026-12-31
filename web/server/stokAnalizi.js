// Stok Analizi sayfasi: hangi urun cok gidiyor, hangisi gitmiyor, hangisi bitecek, hangi partinin
// miadi satilmadan dolacak. Adet, ciro, kar ve satis hizi donemin NET satisindandir: iadeler Urun kari raporuyla
// ayni kuralla dusulur (stoga alinmayanin maliyeti kardan geri gelmez). Tahminler gecmis hiza dayanir, kesin degildir.
const { iptalsizSatis, iptalsizIade } = require('./satisIptali');
const { db } = require('./db');
const { netCiro } = require('./netCiro');
const { sqlYerelGun } = require('./zaman');
const { cagrilanPartiKimlikleri } = require('./geriCagirma');

const DONEMLER = [30, 60, 90, 180, 365];
const BITECEK_GUN = 7; // stok bu kadar gunden az yetiyorsa "bitecek"
const YAVAS_GUN = 180; // stok bundan uzun yetiyorsa "yavas"
const SKT_UFUK = 180; // SKT listesine girecek partiler: miadi gecmis ya da bu kadar gun icinde dolacak

const y2 = (n) => Math.round(n * 100) / 100;
const gunFarki = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

function donemSatis(subeId, basKayma, bitKayma) {
  // Donem [now-bas, now-bit): bit 0 ise bugun dahil
  const sart = `sa.sube_id = ? AND sa.tarih >= datetime('now', ?) ${bitKayma ? "AND sa.tarih < datetime('now', ?)" : ''}`;
  const p = [subeId, `-${basKayma} days`, ...(bitKayma ? [`-${bitKayma} days`] : [])];
  const satis = db
    .prepare(
      `SELECT sk.ilac_id, SUM(sk.adet) AS adet, SUM(${netCiro()}) AS ciro, SUM(${netCiro()} - sk.alis_fiyati * sk.adet) AS kar
       FROM satis_kalemleri sk JOIN satislar sa ON sa.id = sk.satis_id WHERE ${iptalsizSatis('sa')} AND ${sart} GROUP BY sk.ilac_id`
    )
    .all(...p);
  const iadeSart = sart.replace(/sa\./g, 'ia.');
  const iade = db
    .prepare(
      `SELECT ik.ilac_id, SUM(ik.adet) AS adet, SUM(ik.tutar) AS tutar,
              SUM(CASE WHEN ia.stoga_alindi = 1 THEN ik.alis_fiyati * ik.adet ELSE 0 END) AS geri_maliyet
       FROM iade_kalemleri ik JOIN iadeler ia ON ia.id = ik.iade_id
       WHERE ${iptalsizIade('ia')} AND ${iadeSart} GROUP BY ik.ilac_id`
    )
    .all(...p);
  const m = new Map();
  for (const r of satis) m.set(r.ilac_id, { adet: r.adet, ciro: r.ciro || 0, kar: r.kar || 0 });
  for (const r of iade) {
    const v = m.get(r.ilac_id) || { adet: 0, ciro: 0, kar: 0 };
    v.adet -= r.adet;
    v.ciro -= r.tutar;
    v.kar -= r.tutar - r.geri_maliyet;
    m.set(r.ilac_id, v);
  }
  for (const v of m.values()) v.adet = Math.max(0, v.adet);
  return m;
}

// Partileri en yakin SKT'den baslayarak (FEFO) gunluk hizla satarsak her partiden ne kadari miadi dolmadan satilir
function sktRiski(partiler, gunluk, bugun) {
  let onceki = 0; // daha once satilacak partilerin tuketecegi gun sayisi (adet olarak)
  return partiler.map((p) => {
    const kalan = p.skt ? gunFarki(bugun, p.skt) : null;
    let satilabilir;
    if (kalan === null) satilabilir = p.miktar;
    else if (kalan < 0) satilabilir = 0;
    else {
      const kapasite = Math.max(0, gunluk * kalan - onceki);
      satilabilir = Math.min(p.miktar, Math.floor(kapasite));
    }
    onceki += satilabilir;
    return { ...p, kalan_gun: kalan, satilabilir, risk: p.miktar - satilabilir };
  });
}

function stokAnalizi(subeId, gun, bugun) {
  const simdi = donemSatis(subeId, gun, 0);
  const once = donemSatis(subeId, gun * 2, gun);
  // Gecen yilin ayni donemi (mevsimsel urunler): [bugun - 365 - gun, bugun - 365)
  const gecenYil = donemSatis(subeId, 365 + gun, 365);
  const sonSatis = new Map(
    db
      .prepare(
        `SELECT sk.ilac_id, MAX(${sqlYerelGun('sa.tarih')}) AS gun FROM satis_kalemleri sk JOIN satislar sa ON sa.id = sk.satis_id
         WHERE sa.sube_id = ? AND ${iptalsizSatis('sa')} GROUP BY sk.ilac_id`
      )
      .all(subeId)
      .map((r) => [r.ilac_id, r.gun])
  );
  const partiler = new Map();
  for (const p of db
    .prepare('SELECT id, ilac_id, parti_no, skt, miktar FROM ilac_partileri WHERE sube_id = ? AND miktar > 0 ORDER BY (skt IS NULL), skt, id')
    .all(subeId)) {
    if (!partiler.has(p.ilac_id)) partiler.set(p.ilac_id, []);
    partiler.get(p.ilac_id).push(p);
  }
  const urunler = db
    .prepare(
      `SELECT i.id, i.ad, i.barkod, i.kategori, i.alis_fiyati, i.satis_fiyati, COALESCE(s.stok, 0) AS stok
       FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?`
    )
    .all(subeId);

  const sonuc = [];
  const sktListe = [];
  const cagrilan = new Set(cagrilanPartiKimlikleri(subeId));
  for (const u of urunler) {
    const v = simdi.get(u.id) || { adet: 0, ciro: 0, kar: 0 };
    const o = once.get(u.id) || { adet: 0 };
    const gy = gecenYil.get(u.id) || { adet: 0 };
    if (u.stok <= 0 && !v.adet && !v.ciro && !o.adet && !gy.adet) continue;
    const gunluk = v.adet / gun;
    const yetecek = gunluk > 0 ? Math.floor(Math.max(0, u.stok) / gunluk) : null;
    const risk = sktRiski(partiler.get(u.id) || [], gunluk, bugun);
    // Risk yalnizca yakinda (SKT_UFUK gun icinde) miadi dolacak ya da dolmus partilerden sayilir; uzak SKT'li
    // satmayan urun zaten "satmayan" olarak gorunur
    const riskAdet = risk.filter((p) => p.kalan_gun !== null && p.kalan_gun <= SKT_UFUK).reduce((t, p) => t + p.risk, 0);
    const gecmisAdet = risk.filter((p) => p.kalan_gun !== null && p.kalan_gun < 0).reduce((t, p) => t + p.miktar, 0);
    const enYakin = risk.find((p) => p.skt);
    for (const p of risk) {
      if (p.kalan_gun === null || p.kalan_gun > SKT_UFUK) continue;
      let oneri;
      if (p.kalan_gun >= 0 && cagrilan.has(p.id)) oneri = 'Geri çağrılan parti: ayırın, satmayın';
      else if (p.kalan_gun < 0) oneri = 'Miadı geçti: satıştan çekin, imha ya da depoya iade';
      else if (p.risk > 0 && p.kalan_gun <= 90) oneri = 'Satış hızıyla yetişmez: depoya iade, şube transferi ya da indirim';
      else if (p.risk > 0) oneri = 'Satış hızıyla tamamı satılamaz: kampanya düşünün, sipariş vermeyin';
      else oneri = 'Satış hızıyla yetişir: önce bu partiyi verin (FEFO)';
      sktListe.push({
        ilac_id: u.id, ad: u.ad, parti_no: p.parti_no, skt: p.skt, kalan_gun: p.kalan_gun, miktar: p.miktar,
        satilabilir: p.satilabilir, risk: p.risk, risk_deger: y2(p.risk * (u.alis_fiyati || 0)), oneri
      });
    }
    sonuc.push({
      id: u.id,
      ad: u.ad,
      barkod: u.barkod,
      kategori: u.kategori,
      stok: u.stok,
      alis_fiyati: u.alis_fiyati,
      stok_degeri: y2(Math.max(0, u.stok) * (u.alis_fiyati || 0)),
      adet: v.adet,
      onceki_adet: o.adet,
      degisim: o.adet ? Math.round(((v.adet - o.adet) / o.adet) * 100) : null,
      gecen_yil_adet: gy.adet,
      gecen_yil_degisim: gy.adet ? Math.round(((v.adet - gy.adet) / gy.adet) * 100) : null,
      ciro: y2(v.ciro),
      kar: y2(v.kar),
      gunluk: y2(gunluk),
      yetecek_gun: yetecek,
      son_satis: sonSatis.get(u.id) || null,
      satilmayan_gun: sonSatis.get(u.id) ? gunFarki(sonSatis.get(u.id), bugun) : null,
      en_yakin_skt: enYakin ? enYakin.skt : null,
      skt_risk_adet: riskAdet,
      skt_risk_deger: y2(riskAdet * (u.alis_fiyati || 0)),
      miadi_gecmis: gecmisAdet
    });
  }

  // ABC: donem cirosuna gore (kumulatif %80 A, %95 B, kalani C; satisi olmayan "-")
  const satan = sonuc.filter((u) => u.ciro > 0).sort((a, b) => b.ciro - a.ciro);
  const toplamCiro = satan.reduce((t, u) => t + u.ciro, 0);
  let kum = 0;
  for (const u of satan) {
    u.abc = kum < 80 ? 'A' : kum < 95 ? 'B' : 'C';
    kum += toplamCiro ? (u.ciro / toplamCiro) * 100 : 0;
  }
  // Cok satan: adede gore ilk %10 (en az 5 urun) — satisi olanlar arasinda
  const adetSira = sonuc.filter((u) => u.adet > 0).sort((a, b) => b.adet - a.adet || b.ciro - a.ciro);
  const cokSatan = new Set(adetSira.slice(0, Math.max(5, Math.ceil(adetSira.length / 10))).map((u) => u.id));
  adetSira.forEach((u, i) => (u.sira = i + 1));

  for (const u of sonuc) {
    u.abc = u.abc || '-';
    const etiket = [];
    if (u.miadi_gecmis > 0) etiket.push('miadi_gecmis');
    if (u.skt_risk_adet > u.miadi_gecmis) etiket.push('skt_riskli');
    if (u.stok > 0 && !u.adet) etiket.push('satmayan');
    if (u.adet > 0 && u.stok <= 0) etiket.push('tukendi');
    else if (u.yetecek_gun !== null && u.yetecek_gun < BITECEK_GUN) etiket.push('bitecek');
    if (cokSatan.has(u.id)) etiket.push('cok_satan');
    if (u.yetecek_gun !== null && u.yetecek_gun > YAVAS_GUN) etiket.push('yavas');
    if (u.degisim !== null && u.degisim >= 50 && u.adet >= 5) etiket.push('yukselen');
    if (u.degisim !== null && u.degisim <= -50 && u.onceki_adet >= 5) etiket.push('dusen');
    // Gecen yil bu donemde en az iki kati satmis (mevsimsel): stok ve sipariste hatirlatma
    if (u.gecen_yil_adet >= 5 && u.gecen_yil_adet >= 2 * u.adet) etiket.push('gecen_yil_yuksek');
    u.etiketler = etiket;
  }
  sonuc.sort((a, b) => b.adet - a.adet || b.stok_degeri - a.stok_degeri || a.ad.localeCompare(b.ad, 'tr'));
  sktListe.sort((a, b) => a.kalan_gun - b.kalan_gun || b.risk_deger - a.risk_deger);

  const say = (e) => sonuc.filter((u) => u.etiketler.includes(e)).length;
  const topla = (f, s = sonuc) => y2(s.reduce((t, u) => t + (u[f] || 0), 0));
  const satmayan = sonuc.filter((u) => u.etiketler.includes('satmayan'));
  const ozet = {
    gun,
    urun: sonuc.length,
    stok_degeri: topla('stok_degeri'),
    ciro: topla('ciro'),
    kar: topla('kar'),
    satilan_adet: sonuc.reduce((t, u) => t + u.adet, 0),
    gecen_yil_satilan: sonuc.reduce((t, u) => t + u.gecen_yil_adet, 0),
    gecen_yil_yuksek: say('gecen_yil_yuksek'),
    cok_satan: say('cok_satan'),
    satmayan: satmayan.length,
    satmayan_deger: topla('stok_degeri', satmayan),
    bitecek: say('bitecek') + say('tukendi'),
    yavas: say('yavas'),
    skt_riskli: say('skt_riskli'),
    skt_risk_deger: topla('skt_risk_deger'),
    miadi_gecmis: say('miadi_gecmis'),
    ilk10_pay: toplamCiro ? Math.round((satan.slice(0, 10).reduce((t, u) => t + u.ciro, 0) / toplamCiro) * 1000) / 10 : 0
  };
  // Kategori ve tedarikci (urunun en son alindigi depo, bu subede) bazinda toplamlar
  const sonDepo = new Map(
    db
      .prepare(
        `WITH son_alim AS (
           SELECT mkk.ilac_id, MAX(mk.id) AS mal_kabul_id
           FROM mal_kabulleri mk JOIN mal_kabul_kalemleri mkk ON mkk.mal_kabul_id = mk.id
           WHERE mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL
           GROUP BY mkk.ilac_id
         )
         SELECT sa.ilac_id, COALESCE(t.firma_adi, 'Belirtilmemiş') AS tedarikci
         FROM son_alim sa
         JOIN mal_kabulleri mk ON mk.id = sa.mal_kabul_id
         LEFT JOIN tedarikciler t ON t.id = mk.tedarikci_id`
      )
      .all(subeId)
      .map((r) => [r.ilac_id, r.tedarikci])
  );
  const grupla = (anahtarFn) => {
    const m = new Map();
    for (const u of sonuc) {
      const a = anahtarFn(u);
      if (!m.has(a)) m.set(a, { ad: a, urun: 0, adet: 0, ciro: 0, kar: 0, stok_degeri: 0, satmayan: 0, satmayan_deger: 0, bitecek: 0, skt_risk_deger: 0 });
      const g = m.get(a);
      g.urun++;
      g.adet += u.adet;
      g.ciro = y2(g.ciro + u.ciro);
      g.kar = y2(g.kar + u.kar);
      g.stok_degeri = y2(g.stok_degeri + u.stok_degeri);
      g.skt_risk_deger = y2(g.skt_risk_deger + u.skt_risk_deger);
      if (u.etiketler.includes('satmayan')) {
        g.satmayan++;
        g.satmayan_deger = y2(g.satmayan_deger + u.stok_degeri);
      }
      if (u.etiketler.includes('bitecek') || u.etiketler.includes('tukendi')) g.bitecek++;
    }
    return [...m.values()].sort((a, b) => b.ciro - a.ciro || b.stok_degeri - a.stok_degeri || a.ad.localeCompare(b.ad, 'tr'));
  };
  for (const u of sonuc) u.tedarikci = sonDepo.get(u.id) || null;
  const kategoriler = grupla((u) => (u.kategori && String(u.kategori).trim()) || 'Kategorisiz');
  const tedarikciler = grupla((u) => u.tedarikci || 'Alım kaydı yok');

  return { ozet, urunler: sonuc, skt: sktListe, kategoriler, tedarikciler, esikler: { bitecek: BITECEK_GUN, yavas: YAVAS_GUN, skt_ufuk: SKT_UFUK } };
}

module.exports = { stokAnalizi, sktRiski, DONEMLER };
