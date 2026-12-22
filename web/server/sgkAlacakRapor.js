// SGK alacak raporları: beklenen ödemenin adım adım dökümü, kesinti çözümlemesi, beklenen/ödenen farkı ve ödeme takvimi.
// Her sayı kayıtlardan hesaplanır. Kayıtla açıklanamayan fark "açıklanamayan" olarak gösterilir; neden tahmin edilmez.
const { db } = require('./db');
const { yerelGun, sqlYerelGun } = require('./zaman');
const S = require('./sgkAlacak');
const { trFold } = require('./bankaEkstre');
const { kilitliMi, kilitTarihi } = require('./donemKilidi');

const kurus = (n) => Math.round((Number(n) || 0) * 100);
const topla = (liste, alan) => liste.reduce((t, x) => t + (x[alan] || 0), 0);

// ---- Eczam'daki reçeteler: dönem hesabı SGK Dönem Kapanışı ekranınındır, grup ayrımı ana sayfadaki kuralla (elle seçim varsa onunla) yapılır ----
function eczamReceteleri(sube, donem) {
  const { gorunum } = require('./routes/sgkDonem');
  const { sgkGruplari, grupSecimleri } = require('./sgkGruplari');
  const veri = gorunum(sube, donem);
  const satislar = veri.receteler.map((r) => r.satis_id).filter(Boolean);
  const gunler = satislar.length
    ? db.prepare(`SELECT MIN(${sqlYerelGun('tarih')}) AS bas, MAX(${sqlYerelGun('tarih')}) AS bit FROM satislar WHERE sube_id = ? AND id IN (SELECT value FROM json_each(?))`).get(sube, JSON.stringify(satislar))
    : null;
  const grup = new Map();
  if (gunler?.bas) sgkGruplari(sube, gunler.bas, gunler.bit, grup);
  const secimler = grupSecimleri(sube);
  return {
    durum: veri.durum,
    receteler: veri.receteler.map((r) => ({
      id: r.id, recete_no: r.recete_no, alim_tarihi: r.alim_tarihi, satis_id: r.satis_id, dahil: r.dahil, nedenler: r.nedenler,
      grup: secimler.get(r.recete_no) ?? (grup.get(r.satis_id) || 'diger'), otomatik_grup: grup.get(r.satis_id) || 'diger', elle: secimler.has(r.recete_no), brut_kurus: kurus(r.toplam), indirim_kurus: kurus(r.eczane_indirimi),
      katilim_kurus: kurus(r.katilim_payi), odenecek_kurus: kurus(r.odenecek)
    }))
  };
}

const receteToplami = (liste) => ({
  adet: liste.length, brut_kurus: topla(liste, 'brut_kurus'), indirim_kurus: topla(liste, 'indirim_kurus'),
  katilim_kurus: topla(liste, 'katilim_kurus'), odenecek_kurus: topla(liste, 'odenecek_kurus')
});

// Reçete toplamından beklenen ödemeye: her adım dayandığı kayıtları da taşır
function grupDokumu(grup, faturalar, receteler, kesintiler) {
  const ana = faturalar.filter((f) => f.tur !== 'ek');
  const ek = faturalar.filter((f) => f.tur === 'ek');
  const eczam = receteler.length ? receteToplami(receteler) : null;
  const faturadan = ana.length > 0;
  const adimlar = [];
  const kayit = (l) => l.map((f) => ({ tip: 'fatura', id: f.id }));
  const receteKaydi = eczam ? [{ tip: 'receteler', adet: eczam.adet }] : [];
  const adim = (kod, ad, isaret, alan) => {
    const bilinen = ana.filter((f) => f[alan] !== null);
    const eczamTutar = eczam && Object.hasOwn(eczam, alan) ? eczam[alan] : null;
    adimlar.push({
      kod, ad, isaret, kurus: faturadan ? (bilinen.length ? topla(bilinen, alan) : null) : eczamTutar, eczam_kurus: eczamTutar,
      eksik: faturadan && bilinen.length < ana.length, kayitlar: [...kayit(bilinen), ...(eczamTutar !== null ? receteKaydi : [])]
    });
  };
  adim('brut', 'Reçete toplamı', 1, 'brut_kurus');
  adim('indirim', 'Eczane indirimi', -1, 'indirim_kurus');
  adim('katilim', 'Katılım payı', -1, 'katilim_kurus');
  adim('hizmet', 'Reçete / hizmet bedeli', 1, 'hizmet_kurus');
  const hesaplanan = adimlar.reduce((t, a) => t + a.isaret * (a.kurus || 0), 0);
  const yazili = faturadan ? topla(ana, 'odenecek_kurus') : eczam?.odenecek_kurus ?? 0;
  const fark = yazili - hesaplanan;
  if (fark !== 0) {
    adimlar.push({ kod: 'adim_farki', ad: 'Adımlarla açıklanamayan tutar', isaret: 1, kurus: fark, eczam_kurus: null,
      eksik: adimlar.some((a) => a.eksik || a.kurus === null), kayitlar: kayit(ana) });
  }
  adimlar.push({ kod: 'fatura', ad: faturadan ? 'Fatura tutarı (yazılı ödenecek)' : "Eczam'daki reçetelerin ödeneceği (fatura girilmedi)", ara: true,
    kurus: yazili, eczam_kurus: eczam?.odenecek_kurus ?? null, eksik: false, kayitlar: [...kayit(ana), ...receteKaydi] });
  const kdv = ana.filter((f) => f.kdv_kurus !== null);
  if (kdv.length) adimlar.push({ kod: 'kdv', ad: 'Faturadaki KDV (bilgi; toplama eklenmez)', bilgi: true, kurus: topla(kdv, 'kdv_kurus'), eczam_kurus: null, eksik: kdv.length < ana.length, kayitlar: kayit(kdv) });
  const arti = ek.filter((f) => f.odenecek_kurus > 0);
  const eksi = ek.filter((f) => f.odenecek_kurus < 0);
  if (arti.length) adimlar.push({ kod: 'ek_arti', ad: 'Ek fatura (alacak)', isaret: 1, kurus: topla(arti, 'odenecek_kurus'), eczam_kurus: null, eksik: false, kayitlar: kayit(arti) });
  if (eksi.length) adimlar.push({ kod: 'ek_eksi', ad: 'Eksi ek fatura (mahsup edilecek)', isaret: -1, kurus: -topla(eksi, 'odenecek_kurus'), eczam_kurus: null, eksik: false, kayitlar: kayit(eksi) });
  const etkin = kesintiler.filter((k) => k.etkin_kurus > 0);
  const kesinti = topla(etkin, 'etkin_kurus');
  if (kesinti) adimlar.push({ kod: 'kesinti', ad: 'Bilinen kesintiler', isaret: -1, kurus: kesinti, eczam_kurus: null, eksik: false, kayitlar: etkin.map((k) => ({ tip: 'kesinti', id: k.id })) });
  const beklenen = yazili + topla(ek, 'odenecek_kurus') - kesinti;
  adimlar.push({ kod: 'beklenen', ad: "SGK'nın ödemesi beklenen", ara: true, kurus: beklenen, eczam_kurus: null, eksik: false, kayitlar: kayit(faturalar) });
  const odenen = topla(faturalar, 'odenen_kurus');
  if (odenen) adimlar.push({ kod: 'odenen', ad: 'Ödenen', isaret: -1, kurus: odenen, eczam_kurus: null, eksik: false, kayitlar: [{ tip: 'odeme' }, ...kayit(faturalar.filter((f) => f.odenen_kurus !== 0))] });
  adimlar.push({ kod: 'kalan', ad: 'Kalan', ara: true, kurus: beklenen - odenen, eczam_kurus: null, eksik: false, kayitlar: kayit(faturalar.filter((f) => f.kalan_kurus !== 0)) });
  return {
    grup: grup.kod, grup_adi: grup.ad, kaynak: faturadan ? 'fatura' : 'recete', faturalar, eczam, adimlar,
    beklenen_kurus: beklenen, odenen_kurus: odenen, kalan_kurus: beklenen - odenen,
    acik_kurus: topla(faturalar, 'acik_kurus'), taslak: faturalar.some((f) => f.durum === 'taslak'),
    gecikmis_kurus: topla(faturalar.filter((f) => f.gecikmis), 'acik_kurus'),
    beklenen_gun: faturalar.filter((f) => f.acik_kurus > 0 && f.beklenen_gun).map((f) => f.beklenen_gun).sort()[0] || null
  };
}

function dokum(sube, donem) {
  const ayar = S.ayarGetir(sube);
  const faturalar = S.faturalar(sube, {}, ayar).filter((f) => f.donem === donem);
  const { receteler, durum } = eczamReceteleri(sube, donem);
  const dahil = receteler.filter((r) => r.dahil);
  const kes = S.kesintiler(sube, {}, ayar);
  const gruplar = [];
  for (const g of ayar.gruplar) {
    const f = faturalar.filter((x) => x.grup === g.kod);
    const r = dahil.filter((x) => x.grup === g.kod);
    if (!f.length && !r.length) continue;
    const idler = new Set(f.map((x) => x.id));
    gruplar.push(grupDokumu(g, f, r, kes.filter((k) => idler.has(k.fatura_id))));
  }
  const emekli = db.prepare('SELECT gereken_kurus, yatirilan_kurus, guncelleme FROM sgk_emekli_katilim WHERE sube_id = ? AND donem = ?').get(sube, donem) || null;
  return {
    donem, sgk_donem_durumu: durum, gruplar, emekli_katilim: emekli, dahil_olmayan_recete: receteler.length - dahil.length,
    toplam: { beklenen_kurus: topla(gruplar, 'beklenen_kurus'), odenen_kurus: topla(gruplar, 'odenen_kurus'), kalan_kurus: topla(gruplar, 'kalan_kurus'), gecikmis_kurus: topla(gruplar, 'gecikmis_kurus') }
  };
}

// ---- Elle grup seçimi ----
const ayinSonGunu = (donem) => new Date(Date.UTC(Number(donem.slice(0, 4)), Number(donem.slice(5, 7)), 0)).toISOString().slice(0, 10);

// recete_nolar: dönemin listesinden bir ya da birkaç reçete; grup: fatura grubu kodu, null = otomatiğe dön
function receteGrubuSec(sube, kullanici, donem, b) {
  const nolar = b?.recete_nolar;
  if (!Array.isArray(nolar) || !nolar.length || nolar.length > 5000 || nolar.some((n) => typeof n !== 'string' || !n)) throw S.hata(400, 'En az bir reçete seçin');
  const grup = b.grup;
  if (grup !== null && !S.ayarGetir(sube).gruplar.some((g) => g.kod === grup)) throw S.hata(400, 'Fatura grubu geçersiz');
  return S.islem(() => {
    const { receteler, durum } = eczamReceteleri(sube, donem);
    const kapali = () => S.hata(409, 'Bu reçetenin SGK dönemi kapalı. Grubu değiştirmek için yönetici SGK Dönem Kapanışı ekranından dönemi yeniden açsın.');
    if (durum === 'kapandi') throw kapali();
    const hepsi = new Map(receteler.map((r) => [r.recete_no, r]));
    const secilen = [...new Set(nolar)];
    if (secilen.some((n) => !hepsi.has(n))) throw S.hata(404, 'Reçete bu dönemin listesinde bulunamadı');
    const json = JSON.stringify(secilen);
    if (db.prepare(`SELECT 1 FROM medula_receteler m JOIN sgk_donemleri d ON d.id = m.donem_id AND d.durum = 'kapandi'
      WHERE m.sube_id = ? AND m.recete_no IN (SELECT value FROM json_each(?))`).get(sube, json)) throw kapali();
    const satisGunu = db.prepare(`SELECT ${sqlYerelGun('tarih')} AS g FROM satislar WHERE sube_id = ? AND id = ?`);
    for (const n of secilen) {
      const r = hepsi.get(n);
      const gunler = [r.alim_tarihi, r.satis_id ? satisGunu.get(sube, r.satis_id)?.g : null].filter(Boolean);
      if ((gunler.length ? gunler : [ayinSonGunu(donem)]).some(kilitliMi)) {
        throw S.hata(409, `${kilitTarihi().split('-').reverse().join('.')} tarihine kadarki dönem kilitli. Yönetici dönem kilidini geri alsın.`, { donem_kilidi: kilitTarihi() });
      }
    }
    if (grup === null) {
      db.prepare('DELETE FROM sgk_recete_gruplari WHERE sube_id = ? AND recete_no IN (SELECT value FROM json_each(?))').run(sube, json);
    } else {
      const yaz = db.prepare(`INSERT INTO sgk_recete_gruplari (sube_id, recete_no, grup, kullanici_id) VALUES (?, ?, ?, ?)
        ON CONFLICT(sube_id, recete_no) DO UPDATE SET grup = excluded.grup, kullanici_id = excluded.kullanici_id, guncelleme = datetime('now')`);
      for (const n of secilen) yaz.run(sube, n, grup, kullanici);
    }
    return { degisen: secilen.length };
  });
}

// Eczam reçeteleri ile Medula fatura detayındaki reçete listesi. Medula listesi alınmadıysa yalnız toplam karşılaştırılır.
function receteKarsilastir(sube, donem, grup) {
  const ayar = S.ayarGetir(sube);
  if (grup && !ayar.gruplar.some((g) => g.kod === grup)) throw S.hata(400, 'Fatura grubu geçersiz');
  const { receteler, durum } = eczamReceteleri(sube, donem);
  const faturalar = S.faturalar(sube, {}, ayar).filter((f) => f.donem === donem && f.tur !== 'ek');
  const medula = faturalar.length
    ? db.prepare('SELECT fatura_id, recete_no, tutar_kurus FROM sgk_fatura_receteleri WHERE sube_id = ? AND fatura_id IN (SELECT value FROM json_each(?)) ORDER BY id').all(sube, JSON.stringify(faturalar.map((f) => f.id)))
    : [];
  const secili = new Set(faturalar.filter((f) => !grup || f.grup === grup).map((f) => f.id));
  const bizim = receteler.filter((r) => !grup || r.grup === grup);
  const hepsi = new Map(receteler.map((r) => [r.recete_no, r]));
  const medulaNo = new Set(medula.map((m) => m.recete_no));
  // Medula listesi reçeteyi başka grubun faturasında gösteriyorsa öneri; birden çok grupta görünüyorsa öneri yok
  const faturaById = new Map(faturalar.map((f) => [f.id, f]));
  const medulaGruplari = new Map();
  for (const m of medula) {
    const g = faturaById.get(m.fatura_id).grup;
    medulaGruplari.set(m.recete_no, (medulaGruplari.get(m.recete_no) || new Set()).add(g));
  }
  const oneri = (r) => {
    const [g, ...fazla] = medulaGruplari.get(r.recete_no) || [];
    return g && !fazla.length && g !== r.grup ? { grup: g, grup_adi: ayar.gruplar.find((x) => x.kod === g)?.ad || g } : null;
  };
  const listeli = medula.some((m) => secili.has(m.fatura_id));
  const eczamdaYok = [];
  const farkli = [];
  for (const m of medula.filter((x) => secili.has(x.fatura_id))) {
    const r = hepsi.get(m.recete_no);
    if (!r) eczamdaYok.push({ recete_no: m.recete_no, medula_kurus: m.tutar_kurus });
    // Medula listesindeki tutarın brüt mü ödenecek mi olduğu bilinmez: ikisine de uymuyorsa farklı sayılır
    else if (m.tutar_kurus !== null && m.tutar_kurus !== r.brut_kurus && m.tutar_kurus !== r.odenecek_kurus) {
      farkli.push({ recete_no: m.recete_no, satis_id: r.satis_id, medula_kurus: m.tutar_kurus, brut_kurus: r.brut_kurus, odenecek_kurus: r.odenecek_kurus });
    }
  }
  const fSecili = faturalar.filter((f) => secili.has(f.id));
  const dahil = bizim.filter((r) => r.dahil);
  return {
    donem, grup: grup || null, kapali: durum === 'kapandi', gruplar: ayar.gruplar,
    receteler: bizim.map((r) => ({ ...r, grup_adi: ayar.gruplar.find((g) => g.kod === r.grup)?.ad || r.grup, oneri: oneri(r) })), eczam: receteToplami(dahil), medula_listesi: listeli,
    medula: { recete_sayisi: fSecili.some((f) => f.recete_sayisi !== null) ? topla(fSecili, 'recete_sayisi') : null, odenecek_kurus: fSecili.length ? topla(fSecili, 'odenecek_kurus') : null },
    fark_kurus: fSecili.length ? topla(fSecili, 'odenecek_kurus') - topla(dahil, 'odenecek_kurus') : null,
    eczamda_yok: eczamdaYok, farkli, medulada_yok: listeli ? dahil.filter((r) => !medulaNo.has(r.recete_no)) : []
  };
}

// ---- Kesinti çözümlemesi ----
function kesintiRaporu(sube, { bas = '0000-01-01', bit = '9999-12-31', tur, grup } = {}) {
  const ayar = S.ayarGetir(sube);
  const faturalar = new Map(S.faturalar(sube, { iptal: true }, ayar).map((f) => [f.id, f]));
  const receteBul = db.prepare('SELECT satis_id, odenecek FROM medula_receteler WHERE sube_id = ? AND recete_no = ?');
  const satisBul = db.prepare('SELECT id FROM satislar WHERE sube_id = ? AND recete_no = ? ORDER BY id DESC LIMIT 1');
  const satirlar = S.kesintiler(sube, {}, ayar)
    .filter((k) => !k.geri_alindi && k.tarih >= bas && k.tarih <= bit && (!tur || k.tur === tur) && (!grup || faturalar.get(k.fatura_id).grup === grup))
    .map((k) => {
      const f = faturalar.get(k.fatura_id);
      const r = k.recete_no ? receteBul.get(sube, k.recete_no) : null;
      return { ...k, donem: f.donem, grup: f.grup, grup_adi: f.grup_adi, dokum_no: f.dokum_no, fatura_odenecek_kurus: f.odenecek_kurus,
        satis_id: r?.satis_id ?? (k.recete_no ? satisBul.get(sube, k.recete_no)?.id ?? null : null), recete_odenecek_kurus: r ? kurus(r.odenecek) : null };
    }).sort((a, b) => b.tarih.localeCompare(a.tarih) || b.id - a.id);
  const grupla = (anahtar, ek) => [...Map.groupBy(satirlar, anahtar)].map(([k, l]) => ({
    ...ek(k, l), adet: l.length, kesinti_kurus: topla(l, 'tutar_kurus'), iade_kurus: topla(l, 'iade_kurus'), net_kurus: topla(l, 'etkin_kurus') }));
  const oran = (parca, tam) => (tam > 0 ? Math.round((parca * 10000) / tam) / 100 : null);
  return {
    satirlar,
    toplam: { adet: satirlar.length, kesinti_kurus: topla(satirlar, 'tutar_kurus'), kabul_kurus: topla(satirlar, 'kabul_kurus'), iade_kurus: topla(satirlar, 'iade_kurus'),
      iade_bekleyen_kurus: topla(satirlar, 'iade_bekleyen_kurus'), net_kurus: topla(satirlar, 'etkin_kurus') },
    turler: grupla((k) => k.tur, (k) => ({ tur: k, tur_adi: S.KESINTI_TURLERI[k] || k })).sort((a, b) => b.kesinti_kurus - a.kesinti_kurus),
    aylar: grupla((k) => `${k.tarih.slice(0, 7)}|${k.tur}`, (k) => ({ ay: k.slice(0, 7), tur: k.slice(8), tur_adi: S.KESINTI_TURLERI[k.slice(8)] || k.slice(8) })).sort((a, b) => b.ay.localeCompare(a.ay) || b.kesinti_kurus - a.kesinti_kurus),
    faturalar: grupla((k) => k.fatura_id, (k, l) => ({ fatura_id: k, donem: l[0].donem, grup_adi: l[0].grup_adi, dokum_no: l[0].dokum_no, odenecek_kurus: l[0].fatura_odenecek_kurus, oran: oran(topla(l, 'tutar_kurus'), l[0].fatura_odenecek_kurus) }))
      .sort((a, b) => (b.oran ?? 0) - (a.oran ?? 0)),
    // Aynı neden: harf büyüklüğü, noktalama ve içindeki sayılar farklı olsa da aynı sayılır
    tekrar_eden: grupla((k) => trFold(k.neden || '').replace(/\d+/g, '#').replace(/[^a-z#]+/g, ' ').trim(), (k, l) => ({ anahtar: k, neden: l[0].neden, kesinti_idler: l.map((x) => x.id) }))
      .filter((n) => n.anahtar && n.adet > 1).sort((a, b) => b.adet - a.adet || b.kesinti_kurus - a.kesinti_kurus)
  };
}

// beklenen − ödenen = kesinti + geri ödenmesi beklenen + ödemesi beklenen + açıklanamayan
function farkRaporu(sube, { bas = '0000-01', bit = '9999-12' } = {}) {
  const satirlar = S.faturalar(sube).filter((f) => f.durum !== 'taslak' && f.donem >= bas && f.donem <= bit).map((f) => {
    const fark = f.odenecek_kurus - f.odenen_kurus;
    const iadeBekleyen = f.iade_bekleyen_kurus;
    const kalan = fark - f.etkin_kesinti_kurus - iadeBekleyen;
    // Hiç ödeme gelmemiş açık faturanın kalanı fark değil, beklenen ödemedir
    const bekliyor = f.durum === 'teslim' && f.odenen_kurus === 0 && f.medula_odenen_kurus === null;
    return {
      id: f.id, donem: f.donem, grup_adi: f.grup_adi, tur_adi: f.tur_adi, dokum_no: f.dokum_no, durum_adi: f.durum_adi, beklenen_gun: f.beklenen_gun,
      beklenen_kurus: f.odenecek_kurus, odenen_kurus: f.odenen_kurus, fark_kurus: fark, kesinti_kurus: f.etkin_kesinti_kurus, iade_bekleyen_kurus: iadeBekleyen,
      bekleyen_kurus: bekliyor ? kalan : 0, aciklanamayan_kurus: bekliyor ? 0 : kalan,
      medula_odenen_kurus: f.medula_odenen_kurus, medula_kesinti_kurus: f.medula_kesinti_kurus,
      medula_odeme_farki_kurus: f.medula_odenen_kurus === null ? null : f.medula_odenen_kurus - f.odenen_kurus,
      medula_kesinti_farki_kurus: f.medula_kesinti_kurus === null ? null : f.medula_kesinti_kurus - f.kesinti_kurus
    };
  });
  const alanlar = ['beklenen_kurus', 'odenen_kurus', 'fark_kurus', 'kesinti_kurus', 'iade_bekleyen_kurus', 'bekleyen_kurus', 'aciklanamayan_kurus'];
  return { satirlar, toplam: Object.fromEntries(alanlar.map((a) => [a, topla(satirlar, a)])) };
}

// ---- Takvim, yaşlandırma ve özet ----
function takvim(liste, bugun = yerelGun()) {
  const acik = liste.filter((f) => f.acik_kurus !== 0);
  const ozetle = (l) => ({ toplam_kurus: topla(l, 'acik_kurus'), faturalar: l.map((f) => ({ id: f.id, donem: f.donem, grup_adi: f.grup_adi, tur_adi: f.tur_adi, dokum_no: f.dokum_no, tutar_kurus: f.acik_kurus, beklenen_gun: f.beklenen_gun, gecikme_gun: f.gecikme_gun })) });
  const ileri = acik.filter((f) => f.beklenen_gun && f.beklenen_gun >= bugun);
  const aylar = [...Map.groupBy(ileri, (f) => f.beklenen_gun.slice(0, 7))].sort(([a], [b]) => a.localeCompare(b)).map(([ay, l]) => ({
    ay, toplam_kurus: topla(l, 'acik_kurus'), gunler: [...Map.groupBy(l, (f) => f.beklenen_gun)].sort(([a], [b]) => a.localeCompare(b)).map(([g, x]) => ({ gun: g, ...ozetle(x) })) }));
  return { aylar, toplam_kurus: topla(ileri, 'acik_kurus'), gecikmis: ozetle(acik.filter((f) => f.beklenen_gun && f.beklenen_gun < bugun)), tarihsiz: ozetle(acik.filter((f) => !f.beklenen_gun)) };
}

const KOVALAR = [['gelmedi', 'Günü gelmedi'], ['g30', '1-30 gün geçti'], ['g60', '31-60 gün geçti'], ['g90', '61-90 gün geçti'], ['g90ustu', '90 günden fazla geçti'], ['tarihsiz', 'Beklenen günü yok']];
function yaslandirma(liste) {
  const t = Object.fromEntries(KOVALAR.map(([k]) => [k, { adet: 0, kurus: 0 }]));
  for (const f of liste.filter((x) => x.acik_kurus > 0)) {
    const g = f.gecikme_gun;
    const k = !f.beklenen_gun ? 'tarihsiz' : g === 0 ? 'gelmedi' : g <= 30 ? 'g30' : g <= 60 ? 'g60' : g <= 90 ? 'g90' : 'g90ustu';
    t[k].adet++;
    t[k].kurus += f.acik_kurus;
  }
  return KOVALAR.map(([kod, ad]) => ({ kod, ad, ...t[kod] }));
}

function ozet(sube, liste = S.faturalar(sube)) {
  const bugun = yerelGun();
  const otuz = yerelGun(30);
  const acik = liste.filter((f) => f.acik_kurus !== 0);
  const arti = acik.filter((f) => f.acik_kurus > 0);
  const gecikmis = arti.filter((f) => f.gecikmis);
  const ileri = acik.filter((f) => f.beklenen_gun && f.beklenen_gun >= bugun);
  const siradaki = ileri.map((f) => f.beklenen_gun).sort()[0] || null;
  const taslak = liste.filter((f) => f.durum === 'taslak');
  return {
    fatura_adedi: liste.length, acik_net_kurus: topla(acik, 'acik_kurus'), acik_alacak_kurus: topla(arti, 'acik_kurus'), acik_adet: arti.length,
    mahsup_kurus: topla(acik.filter((f) => f.acik_kurus < 0), 'acik_kurus'), gecikmis_kurus: topla(gecikmis, 'acik_kurus'), gecikmis_adet: gecikmis.length,
    otuz_gun_kurus: topla(ileri.filter((f) => f.beklenen_gun <= otuz), 'acik_kurus'),
    siradaki: siradaki ? { gun: siradaki, kurus: topla(ileri.filter((f) => f.beklenen_gun === siradaki), 'acik_kurus') } : null,
    tarihsiz_kurus: topla(arti.filter((f) => !f.beklenen_gun), 'acik_kurus'), taslak_adet: taslak.length, taslak_kurus: topla(taslak, 'odenecek_kurus'),
    iade_bekleyen_kurus: topla(liste, 'iade_bekleyen_kurus'),
    bosta_kurus: db.prepare(`SELECT COALESCE((SELECT SUM(tutar_kurus) FROM sgk_odemeleri WHERE sube_id = ?), 0) - COALESCE((SELECT SUM(tutar_kurus) FROM sgk_odeme_dagitimlari WHERE sube_id = ?), 0) AS b`).get(sube, sube).b
  };
}

// Bildirim merkezi sayıları. Defter boşsa tek sorguyla döner.
function bildirimSayilari(sube) {
  if (!db.prepare('SELECT 1 FROM sgk_faturalari WHERE sube_id = ? LIMIT 1').get(sube)) return null;
  const liste = S.faturalar(sube);
  const kes = S.kesintiler(sube).filter((k) => !k.geri_alindi && k.itiraz === 'yok' && k.etkin_kurus > 0);
  const yedi = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 19).replace('T', ' ');
  return {
    gecikmis: liste.filter((f) => f.gecikmis).length, yeni_kesinti: kes.filter((k) => k.olusturma >= yedi).length,
    itiraz_yakin: kes.filter((k) => k.itiraz_kalan_gun !== null && k.itiraz_kalan_gun >= 0 && k.itiraz_kalan_gun <= 7).length,
    ek_kesilmedi: liste.filter((f) => f.tur === 'ek' && f.durum === 'taslak' && f.odenecek_kurus > 0 && !f.efatura_no).length
  };
}

// Belirli bir ay içinde gelen SGK ödemesi ve yazılan kesinti (muhasebe özeti ve aylık rapor; ciroya eklenmez)
function donemHareketi(sube, bas, bit) {
  return {
    odeme_kurus: db.prepare('SELECT COALESCE(SUM(tutar_kurus), 0) AS t FROM sgk_odemeleri WHERE sube_id = ? AND tarih BETWEEN ? AND ?').get(sube, bas, bit).t,
    kesinti_kurus: db.prepare('SELECT COALESCE(SUM(tutar_kurus), 0) AS t FROM sgk_kesintileri WHERE sube_id = ? AND tarih BETWEEN ? AND ?').get(sube, bas, bit).t
  };
}

function donemTablosu(liste) {
  return [...Map.groupBy(liste, (f) => f.donem)].sort(([a], [b]) => b.localeCompare(a)).map(([donem, l]) => ({
    donem, gruplar: [...Map.groupBy(l, (f) => f.grup)].map(([grup, x]) => ({
      grup, grup_adi: x[0].grup_adi, kesilen_kurus: topla(x, 'odenecek_kurus'), kesinti_kurus: topla(x, 'etkin_kesinti_kurus'), odenen_kurus: topla(x, 'odenen_kurus'),
      kalan_kurus: topla(x, 'kalan_kurus'), acik_kurus: topla(x, 'acik_kurus'), gecikmis: x.some((f) => f.gecikmis),
      beklenen_gun: x.filter((f) => f.acik_kurus > 0 && f.beklenen_gun).map((f) => f.beklenen_gun).sort()[0] || null,
      faturalar: x.map((f) => ({ id: f.id, tur_adi: f.tur_adi, dokum_no: f.dokum_no, durum_kodu: f.durum_kodu, durum_adi: f.durum_adi, odenecek_kurus: f.odenecek_kurus, etkin_kesinti_kurus: f.etkin_kesinti_kurus, odenen_kurus: f.odenen_kurus, kalan_kurus: f.kalan_kurus, beklenen_gun: f.beklenen_gun, gecikmis: f.gecikmis, gecikme_gun: f.gecikme_gun, surum: f.surum })) })),
    kesilen_kurus: topla(l, 'odenecek_kurus'), kesinti_kurus: topla(l, 'etkin_kesinti_kurus'), odenen_kurus: topla(l, 'odenen_kurus'), kalan_kurus: topla(l, 'kalan_kurus')
  }));
}

// ---- Kapatılan SGK döneminden fatura taslağı: grup başına, reçetelerde yazan tutarlarla ----
function taslakOnizle(sube, donem) {
  const { receteler, durum } = eczamReceteleri(sube, donem);
  const ayar = S.ayarGetir(sube);
  const mevcut = S.faturalar(sube, {}, ayar).filter((f) => f.donem === donem && f.tur === 'ana');
  const gruplar = [...Map.groupBy(receteler.filter((r) => r.dahil), (r) => r.grup)].map(([grup, l]) => ({
    grup, grup_adi: ayar.gruplar.find((g) => g.kod === grup)?.ad || grup, ...receteToplami(l), mevcut: mevcut.some((f) => f.grup === grup), tanimli: ayar.gruplar.some((g) => g.kod === grup) }));
  return { donem, kapali: durum === 'kapandi', gruplar };
}
function taslakOlustur(sube, kullanici, donem) {
  return S.islem(() => {
    const o = taslakOnizle(sube, donem);
    if (!o.kapali) throw S.hata(409, 'Fatura taslağı için önce SGK dönemini kapatın');
    const eklenen = [];
    for (const g of o.gruplar.filter((x) => !x.mevcut && x.tanimli)) {
      eklenen.push(S.faturaYaz(sube, kullanici, { donem, grup: g.grup, tur: 'ana', recete_sayisi: g.adet, brut: g.brut_kurus / 100, indirim: g.indirim_kurus / 100,
        katilim: g.katilim_kurus / 100, odenecek: g.odenecek_kurus / 100 }, { kaynak: 'donem' }));
    }
    return { eklenen, atlanan: o.gruplar.filter((x) => x.mevcut).length };
  });
}

module.exports = { eczamReceteleri, receteGrubuSec, dokum, receteKarsilastir, kesintiRaporu, farkRaporu, takvim, yaslandirma, ozet, bildirimSayilari, donemHareketi, donemTablosu, taslakOnizle, taslakOlustur };
