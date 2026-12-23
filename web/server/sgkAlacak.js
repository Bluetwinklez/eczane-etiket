// SGK alacak defteri: SGK'ya kesilen fatura, ek fatura, kesinti ve gelen ödeme. Bütün tutarlar kuruş tamsayısıdır.
//   açık kalan = ödenecek − etkin kesinti − dağıtılan ödeme
//   etkin kesinti = kesinti − (itirazı kabul edilen tutar ile geri ödenen tutarın büyüğü)
// Kesinti sonradan geri ödenirse para aynı kesintiye bağlı dağıtım olarak yazılır: kesinti azalır, ödenen artar.
// Eksi ek fatura (SGK'ya borç) aynı ödemenin içinde ya da "mahsup" kaydıyla (toplamı 0) düşülür.
// Bu defter alacağın takibidir; satış cirosuna ve kâra hiçbir tutar eklemez (satış, satıldığı gün ciroya girmiştir).
const crypto = require('node:crypto');
const { db, ayarOku, ayarYaz } = require('./db');
const { kurus: kurusBuyuk } = require('./faturaMaliyet');
const { yerelGun, gecerliGun } = require('./zaman');
const { kilitliMi, kilitTarihi } = require('./donemKilidi');
const { metniGizle, musteriAdlari } = require('./kisiselVeriMaske');
const { nesneOku } = require('./ayarJson');

const EN_BUYUK = 1e11; // 1 milyar TL
const TURLER = { ana: 'Ana fatura', ek: 'Ek fatura', kan: 'Kan ürünü', diger: 'Diğer' };
const KESINTI_TURLERI = {
  recete: 'Reçete kesintisi', icra: 'İcra', avans: 'Avans artığı', prim_vergi: 'Prim / vergi borcu', diger: 'Diğer'
};
const VARSAYILAN_GRUPLAR = [
  ['A', 'A grubu'], ['B', 'B grubu'], ['C', 'C grubu'], ['yurtdisi', 'Yurtdışı SSK'],
  ['tibbi', 'Tıbbi malzeme'], ['kan', 'Kan ürünü'], ['diger', 'Diğer']
].map(([kod, ad]) => ({ kod, ad }));
const DURUMLAR = {
  taslak: 'Taslak', teslim: 'Teslim edildi', kismen: 'Kısmen ödendi', odendi: 'Ödendi', kalansiz: 'Kalan yok',
  fazla: 'Fazla ödendi / mahsup edilecek', kapandi: 'Kapatıldı', iptal: 'İptal'
};
const TUTAR_ALANLARI = {
  brut_kurus: ['brut', 'Reçete toplamı'], indirim_kurus: ['indirim', 'Eczane indirimi'], katilim_kurus: ['katilim', 'Katılım payı'],
  hizmet_kurus: ['hizmet', 'Hizmet bedeli'], kdv_kurus: ['kdv', 'KDV'], odenecek_kurus: ['odenecek', 'Ödenecek'],
  medula_odenen_kurus: ['medula_odenen', "Medula'da görünen ödenen"], medula_kesinti_kurus: ['medula_kesinti', "Medula'da görünen kesinti"]
};

const hata = (status, mesaj, ek) => Object.assign(new Error(mesaj), { status, sgkHata: true, ek });
const tl = (k) => (k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL';

function islem(calis) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const sonuc = calis();
    db.exec('COMMIT');
    return sonuc;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function tutarKurus(deger, ad, { bos = false, eksi = false, sifir = true } = {}) {
  if (deger === undefined || deger === null || deger === '') {
    if (bos) return null;
    throw hata(400, `${ad} girin`);
  }
  const b = kurusBuyuk(deger);
  const n = b === null ? NaN : Number(b);
  if (!Number.isSafeInteger(n) || Math.abs(n) > EN_BUYUK || (!eksi && n < 0) || (!sifir && n === 0)) throw hata(400, `${ad} geçersiz`);
  return n;
}

function metin(deger, ad, en = 200) {
  if (deger === undefined || deger === null || deger === '') return null;
  if (typeof deger !== 'string') throw hata(400, `${ad} metin olmalı`);
  // Defterde hasta bilgisi tutulmaz: TC, telefon ve kayıtlı müşteri adları yazılırken gizlenir.
  return metniGizle(deger.trim(), musteriAdlari()).slice(0, en) || null;
}
function belgeNo(deger, ad) {
  if (deger === undefined || deger === null || deger === '') return null;
  if (typeof deger !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} ./_-]{0,49}$/u.test(deger.trim())) throw hata(400, `${ad} geçersiz`);
  if (/^[1-9]\d{10}$/.test(deger.trim())) throw hata(400, `${ad} 11 haneli olamaz (TC kimlik no yazılmamalı)`);
  return deger.trim();
}
function gun(deger, ad, { bos = false, gelecek = false } = {}) {
  if (deger === undefined || deger === null || deger === '') {
    if (bos) return null;
    throw hata(400, `${ad} girin`);
  }
  if (!gecerliGun(deger) || deger < '2000-01-01') throw hata(400, `${ad} geçersiz`);
  if (!gelecek && deger > yerelGun()) throw hata(400, `${ad} bugünden sonra olamaz`);
  return deger;
}
const donemGecerli = (d) => typeof d === 'string' && /^(20\d{2})-(0[1-9]|1[0-2])$/.test(d);
function kilitDenetle(...gunler) {
  if (gunler.some(kilitliMi)) {
    throw hata(409, `${kilitTarihi().split('-').reverse().join('.')} tarihine kadarki dönem kilitli. Daha sonraki bir tarih kullanın ya da yönetici dönem kilidini geri alsın.`,
      { donem_kilidi: kilitTarihi() });
  }
}

// ---- Ayarlar: ödeme günü ve itiraz süresi boş gelir; kullanıcı girmeden tarih gösterilmez ----
const AYAR_ANAHTARI = 'sgk_alacak:';
const VARSAYILAN_AYAR = { odeme_ay: null, odeme_gun: null, son_teslim_gun: null, itiraz_gun: null, indirim_kdv: 10, hizmet_kdv: 20, gruplar: VARSAYILAN_GRUPLAR };
const TAMSAYI_AYAR = { odeme_ay: [0, 12, 'Ödeme ayı'], odeme_gun: [1, 31, 'Ödeme günü'], son_teslim_gun: [1, 31, 'Son teslim günü'], itiraz_gun: [1, 365, 'İtiraz süresi'] };

function ayarDogrula(b) {
  const s = {};
  for (const [k, [en, cok, ad]] of Object.entries(TAMSAYI_AYAR)) {
    if (b[k] === null || b[k] === undefined || b[k] === '') { s[k] = null; continue; }
    const n = typeof b[k] === 'number' || typeof b[k] === 'string' ? Number(b[k]) : NaN;
    if (!Number.isInteger(n) || n < en || n > cok) throw hata(400, `${ad} ${en}-${cok} arasında olmalı`);
    s[k] = n;
  }
  if ((s.odeme_ay === null) !== (s.odeme_gun === null)) throw hata(400, 'Ödeme ayı ile ödeme gününü birlikte girin ya da ikisini de boş bırakın');
  for (const [k, ad] of [['indirim_kdv', 'İndirim KDV oranı'], ['hizmet_kdv', 'Hizmet bedeli KDV oranı']]) s[k] = oran(b[k] ?? VARSAYILAN_AYAR[k], ad);
  const gruplar = b.gruplar ?? VARSAYILAN_GRUPLAR;
  if (!Array.isArray(gruplar) || !gruplar.length || gruplar.length > 30) throw hata(400, 'En az bir, en çok 30 fatura grubu olmalı');
  const gorulen = new Set();
  s.gruplar = gruplar.map((g) => {
    const kod = typeof g?.kod === 'string' ? g.kod.trim() : '';
    const ad = typeof g?.ad === 'string' ? g.ad.trim() : '';
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(kod) || !ad || ad.length > 40 || gorulen.has(kod)) throw hata(400, 'Grup kodu (harf/rakam) ve adı girin; kodlar farklı olmalı');
    gorulen.add(kod);
    return { kod, ad };
  });
  if (!gorulen.has('diger')) s.gruplar.push({ kod: 'diger', ad: 'Diğer' });
  return s;
}
function oran(v, ad) {
  const n = typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 100 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-9) throw hata(400, `${ad} 0-100 arasında olmalı`);
  return n;
}
function ayarGetir(sube) {
  try {
    return ayarDogrula({ ...VARSAYILAN_AYAR, ...nesneOku(ayarOku(AYAR_ANAHTARI + sube)) });
  } catch {
    return ayarDogrula(VARSAYILAN_AYAR);
  }
}
function ayarKaydet(sube, b) {
  const s = ayarDogrula(b);
  const kalan = new Set(s.gruplar.map((g) => g.kod));
  const kullanilan = db.prepare("SELECT DISTINCT grup FROM sgk_faturalari WHERE sube_id = ? AND durum <> 'iptal'").all(sube).map((r) => r.grup).filter((g) => !kalan.has(g));
  if (kullanilan.length) throw hata(409, `Faturası olan grup kaldırılamaz: ${kullanilan.join(', ')}`);
  const secili = db.prepare('SELECT DISTINCT grup FROM sgk_recete_gruplari WHERE sube_id = ?').all(sube).map((r) => r.grup).filter((g) => !kalan.has(g));
  if (secili.length) throw hata(409, `Elle reçete atanmış grup kaldırılamaz: ${secili.join(', ')}`);
  ayarYaz(AYAR_ANAHTARI + sube, JSON.stringify(s));
  return s;
}

// ---- Tarihler ----
function ayEkle(donem, ay) {
  const [y, m] = donem.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + ay, 1)).toISOString().slice(0, 7);
}
function ayGunu(donem, g) {
  const [y, m] = donem.split('-').map(Number);
  return `${donem}-${String(Math.min(g, new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(2, '0')}`;
}
const donemSonu = (donem) => ayGunu(donem, 31);
function gunEkle(g, n) {
  return new Date(Date.parse(g + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
}
function beklenenGun(f, ayar) {
  if (f.beklenen_tarih) return f.beklenen_tarih;
  if (ayar.odeme_ay === null || ayar.odeme_gun === null) return null;
  // Geç teslim edilen fatura bir sonraki ödeme dönemine kalır
  const gec = ayar.son_teslim_gun !== null && f.teslim_tarihi && f.teslim_tarihi > ayGunu(ayEkle(f.donem, 1), ayar.son_teslim_gun);
  return ayGunu(ayEkle(f.donem, ayar.odeme_ay + (gec ? 1 : 0)), ayar.odeme_gun);
}

// ---- Okuma: bakiye her zaman kayıtlardan hesaplanır ----
function kesintiHesapla(k, ayar, bugun) {
  const geriAlindi = k.ters_id !== null || k.ters_kesinti_id !== null;
  const etkin = geriAlindi ? 0 : k.tutar_kurus - Math.max(k.kabul_kurus, k.iade_kurus);
  const itirazSon = !geriAlindi && k.itiraz === 'yok' && etkin > 0 && ayar.itiraz_gun !== null ? gunEkle(k.tarih, ayar.itiraz_gun) : null;
  const durum = geriAlindi ? 'geri_alindi' : k.iade_kurus >= k.tutar_kurus ? 'iade_edildi' : k.iade_kurus > 0 ? 'kismen_iade' : k.itiraz;
  return {
    ...k, tur_adi: KESINTI_TURLERI[k.tur] || k.tur, geri_alindi: geriAlindi, etkin_kurus: etkin,
    iade_bekleyen_kurus: geriAlindi ? 0 : Math.max(0, k.kabul_kurus - k.iade_kurus),
    durum_kodu: durum, itiraz_son_gun: itirazSon, itiraz_kalan_gun: itirazSon ? Math.round((Date.parse(itirazSon) - Date.parse(bugun)) / 86400000) : null
  };
}

const KESINTI_SQL = `SELECT k.*, t.id AS ters_id,
    COALESCE((SELECT SUM(d.tutar_kurus) FROM sgk_odeme_dagitimlari d WHERE d.kesinti_id = k.id), 0) AS iade_kurus
  FROM sgk_kesintileri k LEFT JOIN sgk_kesintileri t ON t.ters_kesinti_id = k.id`;

function kesintiler(sube, { faturaId } = {}, ayar = ayarGetir(sube)) {
  const bugun = yerelGun();
  const satirlar = faturaId
    ? db.prepare(`${KESINTI_SQL} WHERE k.sube_id = ? AND k.fatura_id = ? ORDER BY k.tarih, k.id`).all(sube, faturaId)
    : db.prepare(`${KESINTI_SQL} WHERE k.sube_id = ? ORDER BY k.tarih, k.id`).all(sube);
  return satirlar.map((k) => kesintiHesapla(k, ayar, bugun));
}

function faturaHesapla(f, kesintiListesi, odenen, ayar, bugun) {
  const kesinti = kesintiListesi.reduce((t, k) => t + (k.geri_alindi ? 0 : k.tutar_kurus), 0);
  const etkin = kesintiListesi.reduce((t, k) => t + k.etkin_kurus, 0);
  const iade = kesintiListesi.reduce((t, k) => t + (k.geri_alindi ? 0 : k.iade_kurus), 0);
  const kalan = f.odenecek_kurus - etkin - odenen;
  const izlenen = f.durum === 'teslim';
  const beklenen = beklenenGun(f, ayar);
  let kod = f.durum;
  if (izlenen) {
    if (kalan === 0) kod = odenen === 0 ? 'kalansiz' : 'odendi';
    else if (Math.sign(kalan) !== Math.sign(f.odenecek_kurus)) kod = 'fazla';
    else kod = odenen !== 0 || etkin !== 0 ? 'kismen' : 'teslim';
  }
  return {
    ...f, tur_adi: TURLER[f.tur], grup_adi: ayar.gruplar.find((g) => g.kod === f.grup)?.ad || f.grup,
    kesinti_kurus: kesinti, etkin_kesinti_kurus: etkin, iade_kurus: iade, odenen_kurus: odenen, kalan_kurus: kalan,
    // Taslak henüz alacak değildir; kapatılan faturada kalan artık beklenmez
    acik_kurus: izlenen ? kalan : 0,
    iade_bekleyen_kurus: izlenen ? kesintiListesi.reduce((t, k) => t + k.iade_bekleyen_kurus, 0) : 0,
    beklenen_gun: beklenen, gecikmis: izlenen && kalan > 0 && beklenen !== null && beklenen < bugun,
    gecikme_gun: izlenen && kalan > 0 && beklenen !== null && beklenen < bugun ? Math.round((Date.parse(bugun) - Date.parse(beklenen)) / 86400000) : 0,
    durum_kodu: kod, durum_adi: DURUMLAR[kod]
  };
}

function faturalar(sube, { iptal = false, id } = {}, ayar = ayarGetir(sube)) {
  const bugun = yerelGun();
  const satirlar = db.prepare(`SELECT * FROM sgk_faturalari WHERE sube_id = ?${id ? ' AND id = ?' : ''}${iptal ? '' : " AND durum <> 'iptal'"} ORDER BY donem DESC, grup, id`)
    .all(...(id ? [sube, id] : [sube]));
  const kes = Map.groupBy(kesintiler(sube, { faturaId: id }, ayar), (k) => k.fatura_id);
  const odenen = new Map(db.prepare(`SELECT fatura_id, SUM(tutar_kurus) AS t FROM sgk_odeme_dagitimlari WHERE sube_id = ?${id ? ' AND fatura_id = ?' : ''} GROUP BY fatura_id`)
    .all(...(id ? [sube, id] : [sube])).map((r) => [r.fatura_id, r.t]));
  return satirlar.map((f) => faturaHesapla(f, kes.get(f.id) || [], odenen.get(f.id) || 0, ayar, bugun));
}

function faturaGetir(sube, id) {
  const n = Number(id);
  const f = Number.isSafeInteger(n) && n > 0 ? faturalar(sube, { iptal: true, id: n })[0] : null;
  if (!f) throw hata(404, 'SGK faturası bulunamadı');
  return f;
}

function odemeler(sube, { id } = {}) {
  const satirlar = db.prepare(`SELECT o.*, t.id AS ters_id FROM sgk_odemeleri o LEFT JOIN sgk_odemeleri t ON t.ters_odeme_id = o.id
    WHERE o.sube_id = ?${id ? ' AND o.id = ?' : ''} ORDER BY o.tarih DESC, o.id DESC`).all(...(id ? [sube, id] : [sube]));
  const dag = Map.groupBy(db.prepare(`SELECT d.*, f.donem, f.grup, f.tur, f.dokum_no FROM sgk_odeme_dagitimlari d JOIN sgk_faturalari f ON f.id = d.fatura_id
    WHERE d.sube_id = ?${id ? ' AND d.odeme_id = ?' : ''} ORDER BY d.id`).all(...(id ? [sube, id] : [sube])), (d) => d.odeme_id);
  return satirlar.map((satir) => {
    const o = { ...satir };
    delete o.istek_anahtari;
    delete o.istek_ozeti;
    const dagitimlar = (dag.get(o.id) || []).map((d) => ({ ...d }));
    const dagitilan = dagitimlar.reduce((t, d) => t + d.tutar_kurus, 0);
    return { ...o, dagitimlar, dagitilan_kurus: dagitilan, bosta_kurus: o.tutar_kurus - dagitilan, geri_alindi: o.ters_id !== null || o.ters_odeme_id !== null };
  });
}
function odemeGetir(sube, id) {
  const n = Number(id);
  const o = Number.isSafeInteger(n) && n > 0 ? odemeler(sube, { id: n })[0] : null;
  if (!o) throw hata(404, 'Ödeme bulunamadı');
  return o;
}

function detay(sube, id) {
  const f = faturaGetir(sube, id);
  return {
    ...f,
    kesintiler: kesintiler(sube, { faturaId: f.id }),
    odemeler: db.prepare(`SELECT d.id, d.odeme_id, d.kesinti_id, d.tutar_kurus, o.tarih, o.yontem, o.referans, o.aciklama, o.ters_odeme_id,
        EXISTS (SELECT 1 FROM sgk_odemeleri t WHERE t.ters_odeme_id = o.id) AS geri_alindi
      FROM sgk_odeme_dagitimlari d JOIN sgk_odemeleri o ON o.id = d.odeme_id WHERE d.sube_id = ? AND d.fatura_id = ? ORDER BY o.tarih, d.id`).all(sube, f.id),
    gecmis: db.prepare(`SELECT g.id, g.islem, g.degisim, g.gerekce, g.zaman, k.ad_soyad AS kullanici FROM sgk_fatura_gecmisi g
      LEFT JOIN kullanicilar k ON k.id = g.kullanici_id WHERE g.sube_id = ? AND g.fatura_id = ? ORDER BY g.id`).all(sube, f.id)
      .map((g) => ({ ...g, degisim: g.degisim ? JSON.parse(g.degisim) : null }))
  };
}

// ---- Yazma ----
function gecmisYaz(sube, faturaId, kullanici, islemAdi, { degisim = null, gerekce = null, kesintiId = null } = {}) {
  db.prepare('INSERT INTO sgk_fatura_gecmisi (sube_id, fatura_id, kesinti_id, islem, degisim, gerekce, kullanici_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(sube, faturaId, kesintiId, islemAdi, degisim ? JSON.stringify(degisim) : null, gerekce, kullanici);
}

function faturaGovdesi(sube, b, ayar = ayarGetir(sube)) {
  if (!b || typeof b !== 'object') throw hata(400, 'Fatura bilgisi eksik');
  if (!donemGecerli(b.donem) || b.donem > yerelGun().slice(0, 7)) throw hata(400, 'Geçerli bir dönem seçin (YYYY-AA)');
  if (!ayar.gruplar.some((g) => g.kod === b.grup)) throw hata(400, 'Fatura grubunu seçin');
  const tur = b.tur ?? 'ana';
  if (!Object.hasOwn(TURLER, tur)) throw hata(400, 'Fatura türü geçersiz');
  const s = { donem: b.donem, grup: b.grup, tur, dokum_no: belgeNo(b.dokum_no, 'Döküm / evrak no'), efatura_no: belgeNo(b.efatura_no, 'e-Fatura no') };
  s.fatura_tarihi = gun(b.fatura_tarihi, 'Fatura tarihi', { bos: true });
  s.teslim_tarihi = gun(b.teslim_tarihi, 'Teslim tarihi', { bos: true });
  s.beklenen_tarih = gun(b.beklenen_tarih, 'Beklenen ödeme günü', { bos: true, gelecek: true });
  if (s.teslim_tarihi && s.fatura_tarihi && s.teslim_tarihi < s.fatura_tarihi) throw hata(400, 'Teslim tarihi fatura tarihinden önce olamaz');
  s.recete_sayisi = null;
  if (b.recete_sayisi !== undefined && b.recete_sayisi !== null && b.recete_sayisi !== '') {
    s.recete_sayisi = typeof b.recete_sayisi === 'number' || typeof b.recete_sayisi === 'string' ? Number(b.recete_sayisi) : NaN;
    if (!Number.isInteger(s.recete_sayisi) || s.recete_sayisi < 0 || s.recete_sayisi > 1000000) throw hata(400, 'Reçete sayısı geçersiz');
  }
  for (const [alan, [kisa, ad]] of Object.entries(TUTAR_ALANLARI)) {
    // Yalnız ek faturada tutarlar eksi olabilir (SGK'ya geri borç)
    s[alan] = tutarKurus(b[kisa], ad, { bos: alan !== 'odenecek_kurus', eksi: tur === 'ek' });
  }
  s.indirim_kdv = b.indirim_kdv === undefined || b.indirim_kdv === null || b.indirim_kdv === '' ? null : oran(b.indirim_kdv, 'İndirim KDV oranı');
  s.hizmet_kdv = b.hizmet_kdv === undefined || b.hizmet_kdv === null || b.hizmet_kdv === '' ? null : oran(b.hizmet_kdv, 'Hizmet bedeli KDV oranı');
  s.notlar = metin(b.notlar, 'Not', 500);
  return s;
}
const FATURA_SUTUNLARI = ['donem', 'grup', 'tur', 'dokum_no', 'efatura_no', 'fatura_tarihi', 'teslim_tarihi', 'beklenen_tarih', 'recete_sayisi',
  ...Object.keys(TUTAR_ALANLARI), 'indirim_kdv', 'hizmet_kdv', 'notlar'];
const kilitGunu = (f) => f.fatura_tarihi || donemSonu(f.donem);

function dokumTekMi(sube, dokumNo, haric = 0) {
  if (dokumNo && db.prepare("SELECT 1 FROM sgk_faturalari WHERE sube_id = ? AND dokum_no = ? AND durum <> 'iptal' AND id <> ?").get(sube, dokumNo, haric)) {
    throw hata(409, 'Bu döküm / evrak numarası başka bir SGK faturasında kayıtlı');
  }
}

function faturaYaz(sube, kullanici, b, { kaynak = 'elle', durum = 'taslak' } = {}) {
  const s = faturaGovdesi(sube, b);
  if (!['taslak', 'teslim'].includes(durum)) throw hata(400, 'Fatura durumu geçersiz');
  kilitDenetle(kilitGunu(s));
  dokumTekMi(sube, s.dokum_no);
  const id = Number(db.prepare(`INSERT INTO sgk_faturalari (sube_id, durum, kaynak, kullanici_id, ${FATURA_SUTUNLARI.join(', ')})
    VALUES (?, ?, ?, ?, ${FATURA_SUTUNLARI.map(() => '?').join(', ')})`).run(sube, durum, kaynak, kullanici, ...FATURA_SUTUNLARI.map((a) => s[a])).lastInsertRowid);
  gecmisYaz(sube, id, kullanici, 'eklendi');
  return id;
}
const faturaEkle = (sube, kullanici, b) => islem(() => faturaYaz(sube, kullanici, b, { durum: b?.durum || 'taslak' }));

function degisiklikYaz(sube, kullanici, eski, yeni, { gerekce = null, islemAdi = 'duzeltildi' } = {}) {
  const degisim = Object.fromEntries(FATURA_SUTUNLARI.filter((a) => (eski[a] ?? null) !== (yeni[a] ?? null)).map((a) => [a, [eski[a] ?? null, yeni[a] ?? null]]));
  if (!Object.keys(degisim).length) return false;
  kilitDenetle(kilitGunu(eski), kilitGunu(yeni));
  dokumTekMi(sube, yeni.dokum_no, eski.id);
  if (Object.hasOwn(degisim, 'odenecek_kurus')) {
    if (eski.odenen_kurus !== 0 && Math.sign(yeni.odenecek_kurus) !== Math.sign(eski.odenecek_kurus)) throw hata(409, 'Ödemesi olan faturanın tutarı artıdan eksiye (ya da tersine) çevrilemez');
    if (eski.kesinti_kurus > Math.max(0, yeni.odenecek_kurus)) throw hata(409, 'Yeni tutar, faturaya yazılmış kesintiden küçük; önce kesintiyi geri alın');
  }
  db.prepare(`UPDATE sgk_faturalari SET ${FATURA_SUTUNLARI.map((a) => a + ' = ?').join(', ')}, surum = surum + 1, guncelleme = datetime('now') WHERE id = ? AND sube_id = ?`)
    .run(...FATURA_SUTUNLARI.map((a) => yeni[a]), eski.id, sube);
  gecmisYaz(sube, eski.id, kullanici, islemAdi, { degisim, gerekce });
  return true;
}
function surumDenetle(kayit, surum) {
  if (Number(surum) !== kayit.surum) throw hata(409, 'Kayıt bu arada değişti; sayfayı yenileyip yeniden deneyin', { guncel_surum: kayit.surum });
}
function faturaDuzelt(sube, kullanici, id, b) {
  return islem(() => {
    const eski = faturaGetir(sube, id);
    if (!['taslak', 'teslim'].includes(eski.durum)) throw hata(409, 'Kapatılmış ya da iptal edilmiş fatura düzeltilemez; önce yeniden açın');
    surumDenetle(eski, b?.surum);
    const gerekce = metin(b.gerekce, 'Gerekçe', 300);
    const yeni = faturaGovdesi(sube, b);
    if (eski.durum === 'teslim' && yeni.odenecek_kurus !== eski.odenecek_kurus && !gerekce) throw hata(400, 'Teslim edilmiş faturanın tutarını değiştirmek için gerekçe yazın');
    degisiklikYaz(sube, kullanici, eski, yeni, { gerekce });
    return eski.id;
  });
}

function durumYaz(sube, kullanici, f, hedef, gerekce) {
  db.prepare("UPDATE sgk_faturalari SET durum = ?, surum = surum + 1, guncelleme = datetime('now') WHERE id = ? AND sube_id = ?").run(hedef, f.id, sube);
  gecmisYaz(sube, f.id, kullanici, 'durum', { degisim: { durum: [f.durum, hedef] }, gerekce });
}
function durumDegistir(sube, kullanici, id, b) {
  return islem(() => {
    const f = faturaGetir(sube, id);
    surumDenetle(f, b?.surum);
    const hedef = b.durum;
    const gerekce = metin(b.gerekce, 'Gerekçe', 300);
    const izin = { taslak: ['teslim', 'iptal'], teslim: ['taslak', 'kapandi', 'iptal'], kapandi: ['teslim'], iptal: [] };
    if (!izin[f.durum].includes(hedef)) throw hata(409, `"${DURUMLAR[f.durum]}" durumundaki fatura bu duruma geçirilemez`);
    const hareketVar = db.prepare('SELECT 1 FROM sgk_odeme_dagitimlari WHERE fatura_id = ? GROUP BY fatura_id HAVING SUM(tutar_kurus) <> 0').get(f.id) || f.kesinti_kurus !== 0;
    if (['taslak', 'iptal'].includes(hedef) && hareketVar) throw hata(409, 'Faturanın kesintisi ya da ödemesi var; önce onları geri alın');
    if (hedef === 'iptal') kilitDenetle(kilitGunu(f));
    if ((hedef === 'iptal' || (hedef === 'kapandi' && f.kalan_kurus !== 0) || f.durum === 'kapandi') && !gerekce) throw hata(400, 'Gerekçe yazın');
    let teslim = f.teslim_tarihi;
    if (hedef === 'teslim' && f.durum === 'taslak') {
      teslim = gun(b.teslim_tarihi ?? teslim ?? yerelGun(), 'Teslim tarihi');
      if (f.fatura_tarihi && teslim < f.fatura_tarihi) throw hata(400, 'Teslim tarihi fatura tarihinden önce olamaz');
      if (b.efatura_no) db.prepare('UPDATE sgk_faturalari SET efatura_no = ? WHERE id = ?').run(belgeNo(b.efatura_no, 'e-Fatura no'), f.id);
    }
    db.prepare("UPDATE sgk_faturalari SET durum = ?, teslim_tarihi = ?, surum = surum + 1, guncelleme = datetime('now') WHERE id = ? AND sube_id = ?").run(hedef, teslim, f.id, sube);
    gecmisYaz(sube, f.id, kullanici, 'durum', { degisim: { durum: [f.durum, hedef], ...(hedef === 'kapandi' ? { kalan_kurus: [f.kalan_kurus, f.kalan_kurus] } : {}) }, gerekce });
    return f.id;
  });
}

function kesintiYaz(sube, kullanici, faturaId, b, { kaynak = 'elle', anahtar = null } = {}) {
  const f = faturaGetir(sube, faturaId);
  if (f.durum !== 'teslim') throw hata(409, 'Kesinti yalnız teslim edilmiş faturaya yazılır');
  if (!Object.hasOwn(KESINTI_TURLERI, b?.tur)) throw hata(400, 'Kesinti türünü seçin');
  const tutar = tutarKurus(b.tutar, 'Kesinti tutarı', { sifir: false });
  const tarih = gun(b.tarih, 'Kesinti tarihi');
  kilitDenetle(tarih);
  if (f.kesinti_kurus + tutar > Math.max(0, f.odenecek_kurus)) throw hata(400, `Kesintiler faturanın ödenecek tutarını (${tl(f.odenecek_kurus)}) aşıyor`);
  const id = Number(db.prepare(`INSERT INTO sgk_kesintileri (sube_id, fatura_id, tur, neden, tutar_kurus, tarih, recete_no, kaynak, anahtar, kullanici_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(sube, f.id, b.tur, metin(b.neden, 'Neden', 300), tutar, tarih, belgeNo(b.recete_no, 'Reçete no'), kaynak, anahtar, kullanici).lastInsertRowid);
  gecmisYaz(sube, f.id, kullanici, 'kesinti', { kesintiId: id, degisim: { tutar_kurus: [null, tutar] } });
  return id;
}
const kesintiEkle = (sube, kullanici, faturaId, b) => islem(() => kesintiYaz(sube, kullanici, faturaId, b));

function kesintiGetir(sube, id) {
  const n = Number(id);
  const k = Number.isSafeInteger(n) && n > 0 ? db.prepare(`${KESINTI_SQL} WHERE k.sube_id = ? AND k.id = ?`).get(sube, n) : null;
  if (!k) throw hata(404, 'Kesinti bulunamadı');
  return kesintiHesapla(k, ayarGetir(sube), yerelGun());
}
function kesintiTersYaz(sube, kullanici, id, gerekceHam) {
  const k = kesintiGetir(sube, id);
  if (k.geri_alindi) throw hata(409, 'Bu kesinti zaten geri alınmış');
  if (faturaGetir(sube, k.fatura_id).durum === 'kapandi') throw hata(409, 'Fatura kapatılmış; önce yeniden açın');
  if (k.iade_kurus !== 0) throw hata(409, 'Bu kesintiye geri ödeme yazılmış; önce o ödemeyi geri alın');
  const gerekce = metin(gerekceHam, 'Gerekçe', 300);
  if (!gerekce) throw hata(400, 'Geri alma gerekçesi yazın');
  db.prepare(`INSERT INTO sgk_kesintileri (sube_id, fatura_id, tur, neden, tutar_kurus, tarih, recete_no, ters_kesinti_id, kaynak, kullanici_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(sube, k.fatura_id, k.tur, 'Geri alındı: ' + gerekce, -k.tutar_kurus, yerelGun(), k.recete_no, k.id, k.kaynak, kullanici);
  gecmisYaz(sube, k.fatura_id, kullanici, 'kesinti_geri', { kesintiId: k.id, gerekce, degisim: { tutar_kurus: [k.tutar_kurus, null] } });
  return k;
}
const kesintiTers = (sube, kullanici, id, b) => islem(() => kesintiTersYaz(sube, kullanici, id, b?.gerekce));

function itirazYaz(sube, kullanici, id, b) {
  return islem(() => {
    const k = kesintiGetir(sube, id);
    if (k.geri_alindi) throw hata(409, 'Geri alınmış kesintide itiraz izlenmez');
    surumDenetle(k, b?.surum);
    const durum = b.itiraz;
    if (!['yok', 'edildi', 'kabul', 'ret'].includes(durum)) throw hata(400, 'İtiraz durumunu seçin');
    const itirazTarihi = durum === 'yok' ? null : gun(b.itiraz_tarihi, 'İtiraz tarihi');
    const sonucTarihi = ['kabul', 'ret'].includes(durum) ? gun(b.itiraz_sonuc_tarihi, 'Sonuç tarihi') : null;
    if (itirazTarihi && itirazTarihi < k.tarih) throw hata(400, 'İtiraz tarihi kesinti tarihinden önce olamaz');
    if (sonucTarihi && sonucTarihi < itirazTarihi) throw hata(400, 'Sonuç tarihi itiraz tarihinden önce olamaz');
    const kabul = durum === 'kabul' ? tutarKurus(b.kabul ?? k.tutar_kurus / 100, 'Kabul edilen tutar', { sifir: false }) : 0;
    if (kabul > k.tutar_kurus) throw hata(400, 'Kabul edilen tutar kesintiden büyük olamaz');
    if (kabul !== k.kabul_kurus) kilitDenetle(sonucTarihi || k.itiraz_sonuc_tarihi || yerelGun());
    db.prepare(`UPDATE sgk_kesintileri SET itiraz = ?, itiraz_tarihi = ?, itiraz_sonuc_tarihi = ?, itiraz_notu = ?, kabul_kurus = ?, surum = surum + 1 WHERE id = ? AND sube_id = ?`)
      .run(durum, itirazTarihi, sonucTarihi, metin(b.itiraz_notu, 'İtiraz notu', 300), kabul, k.id, sube);
    gecmisYaz(sube, k.fatura_id, kullanici, 'itiraz', { kesintiId: k.id, degisim: { itiraz: [k.itiraz, durum], kabul_kurus: [k.kabul_kurus, kabul] } });
    return k.id;
  });
}

// dagitim: [{ fatura_id, tutar, kesinti_id? }]. Tutar, faturanın açık kalanıyla aynı işaretli ve ondan büyük olamaz.
function dagitimYaz(sube, odemeId, ham, bosta) {
  if (!Array.isArray(ham) || ham.length > 100) throw hata(400, 'Dağıtım listesi geçersiz');
  const gorulen = new Set();
  let toplam = 0;
  // Önce eksi (mahsup edilecek) satırlar yazılır; sıra sonucu değiştirmez, yalnız denetim kolaylaşır
  for (const d of ham) {
    const tutar = tutarKurus(d?.tutar, 'Dağıtılan tutar', { eksi: true, sifir: false });
    const anahtar = `${d.fatura_id}:${d.kesinti_id ?? ''}`;
    if (gorulen.has(anahtar)) throw hata(400, 'Aynı fatura dağıtımda iki kez yazılmış');
    gorulen.add(anahtar);
    const f = faturaGetir(sube, d.fatura_id);
    const ad = `${f.donem} ${f.grup_adi}${f.dokum_no ? ' · ' + f.dokum_no : ''}`;
    if (f.durum !== 'teslim') throw hata(409, `${ad}: ödeme yalnız teslim edilmiş faturaya dağıtılır`);
    let kesintiId = null;
    if (d.kesinti_id !== undefined && d.kesinti_id !== null) {
      const k = kesintiGetir(sube, d.kesinti_id);
      if (k.fatura_id !== f.id || k.geri_alindi) throw hata(400, 'Geri ödeme seçilen kesintiye yazılamaz');
      if (tutar < 0 || tutar > k.tutar_kurus - k.iade_kurus) throw hata(400, `Geri ödeme, kesintinin kalanından (${tl(k.tutar_kurus - k.iade_kurus)}) büyük olamaz`);
      kesintiId = k.id;
    } else if (f.kalan_kurus === 0 || Math.sign(tutar) !== Math.sign(f.kalan_kurus) || Math.abs(tutar) > Math.abs(f.kalan_kurus)) {
      throw hata(400, `${ad}: dağıtılan tutar açık kalandan (${tl(f.kalan_kurus)}) fazla ya da ters işaretli olamaz`);
    }
    db.prepare('INSERT INTO sgk_odeme_dagitimlari (sube_id, odeme_id, fatura_id, kesinti_id, tutar_kurus) VALUES (?, ?, ?, ?, ?)').run(sube, odemeId, f.id, kesintiId, tutar);
    toplam += tutar;
  }
  if (toplam > bosta) throw hata(400, `Dağıtılan toplam (${tl(toplam)}) ödeme tutarını (${tl(bosta)}) aşıyor`);
  return toplam;
}

function odemeYaz(sube, kullanici, b, { bankaHareketId = null } = {}) {
  const yontem = b?.yontem ?? 'banka';
  if (!['banka', 'mahsup', 'diger'].includes(yontem)) throw hata(400, 'Ödeme yöntemi geçersiz');
  const mahsup = yontem === 'mahsup';
  const tutar = mahsup ? 0 : tutarKurus(b.tutar, 'Ödeme tutarı', { sifir: false });
  const tarih = gun(b.tarih, 'Ödeme tarihi');
  const anahtar = b.istek_anahtari === undefined || b.istek_anahtari === null ? null : b.istek_anahtari;
  if (anahtar !== null && (typeof anahtar !== 'string' || !/^[A-Za-z0-9._-]{8,100}$/.test(anahtar))) throw hata(400, 'İşlem anahtarı geçersiz');
  const dagitim = b.dagitim ?? [];
  const ozetMetni = crypto.createHash('sha256').update(JSON.stringify([yontem, tutar, tarih, b.referans ?? null, b.aciklama ?? null, bankaHareketId, dagitim])).digest('hex');
  if (anahtar) {
    const onceki = db.prepare('SELECT id, istek_ozeti FROM sgk_odemeleri WHERE sube_id = ? AND istek_anahtari = ?').get(sube, anahtar);
    if (onceki) {
      if (onceki.istek_ozeti !== ozetMetni) throw hata(409, 'İşlem anahtarı farklı bir ödeme için kullanılmış');
      return { id: onceki.id, tekrar: true };
    }
  }
  kilitDenetle(tarih);
  const id = Number(db.prepare(`INSERT INTO sgk_odemeleri (sube_id, tarih, tutar_kurus, yontem, referans, aciklama, banka_hareket_id, istek_anahtari, istek_ozeti, kullanici_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(sube, tarih, tutar, yontem, metin(b.referans, 'Referans', 60), metin(b.aciklama, 'Açıklama', 300), bankaHareketId, anahtar, ozetMetni, kullanici).lastInsertRowid);
  const toplam = dagitimYaz(sube, id, dagitim, tutar);
  if (mahsup && (dagitim.length < 2 || toplam !== 0)) throw hata(400, 'Mahsupta artı ve eksi tutarların toplamı sıfır olmalı');
  return { id, tekrar: false };
}
const odemeEkle = (sube, kullanici, b) => islem(() => odemeYaz(sube, kullanici, b));

function odemeDagit(sube, id, b) {
  return islem(() => {
    const o = odemeGetir(sube, id);
    if (o.geri_alindi) throw hata(409, 'Geri alınmış ödeme dağıtılamaz');
    if (!Array.isArray(b?.dagitim) || !b.dagitim.length) throw hata(400, 'Dağıtılacak fatura seçin');
    kilitDenetle(o.tarih);
    dagitimYaz(sube, o.id, b.dagitim, o.bosta_kurus);
    return o.id;
  });
}

function odemeTers(sube, kullanici, id, b) {
  return islem(() => {
    const o = odemeGetir(sube, id);
    if (o.geri_alindi) throw hata(409, 'Bu ödeme zaten geri alınmış');
    const gerekce = metin(b?.gerekce, 'Gerekçe', 300);
    if (!gerekce) throw hata(400, 'Geri alma gerekçesi yazın');
    // Kapatılmış faturanın tutarı sessizce değişmesin
    for (const d of o.dagitimlar) if (faturaGetir(sube, d.fatura_id).durum === 'kapandi') throw hata(409, 'Ödeme kapatılmış bir faturaya dağıtılmış; önce faturayı yeniden açın');
    const ters = Number(db.prepare(`INSERT INTO sgk_odemeleri (sube_id, tarih, tutar_kurus, yontem, referans, aciklama, ters_odeme_id, kullanici_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(sube, yerelGun(), -o.tutar_kurus, o.yontem, o.referans, 'Geri alındı: ' + gerekce, o.id, kullanici).lastInsertRowid);
    const yaz = db.prepare('INSERT INTO sgk_odeme_dagitimlari (sube_id, odeme_id, fatura_id, kesinti_id, tutar_kurus) VALUES (?, ?, ?, ?, ?)');
    for (const d of o.dagitimlar) yaz.run(sube, ters, d.fatura_id, d.kesinti_id, -d.tutar_kurus);
    // Bu ödemeyle eşleşen banka hareketi yeniden bekleyene döner
    db.prepare("UPDATE banka_hareketleri SET durum = 'bekliyor', eslesme_tip = NULL, eslesme_ref = NULL, eslesme_notu = NULL WHERE sube_id = ? AND eslesme_tip = 'sgk_odeme' AND eslesme_ref = ?").run(sube, String(o.id));
    return ters;
  });
}

// ---- Banka: gelen paraya kuruşu kuruşuna uyan fatura birleşimleri (hiçbiri kendiliğinden yazılmaz) ----
function birlesimler(acik, hedef, { enCok = 10, enUzun = 6, adim = 200000 } = {}) {
  const liste = acik.filter((f) => f.acik_kurus !== 0).sort((a, b) => (a.beklenen_gun || a.donem).localeCompare(b.beklenen_gun || b.donem) || a.id - b.id).slice(0, 40);
  const n = liste.length;
  const artiKalan = new Array(n + 1).fill(0);
  const eksiKalan = new Array(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    artiKalan[i] = artiKalan[i + 1] + Math.max(0, liste[i].acik_kurus);
    eksiKalan[i] = eksiKalan[i + 1] + Math.min(0, liste[i].acik_kurus);
  }
  const bulunan = [];
  let sayac = 0;
  let kesildi = acik.length > 40 && liste.length === 40;
  const ara = (i, kalan, secilen) => {
    if (bulunan.length > enCok) return;
    if (++sayac > adim) { kesildi = true; return; }
    if (kalan === 0 && secilen.length) { bulunan.push([...secilen]); return; }
    if (i >= n || secilen.length >= enUzun || kalan > artiKalan[i] || kalan < eksiKalan[i]) return;
    secilen.push(liste[i]);
    ara(i + 1, kalan - liste[i].acik_kurus, secilen);
    secilen.pop();
    ara(i + 1, kalan, secilen);
  };
  if (hedef > 0) ara(0, hedef, []);
  if (bulunan.length > enCok) { bulunan.length = enCok; kesildi = true; }
  return { birlesimler: bulunan.sort((a, b) => a.length - b.length), kesildi };
}

function bankaHareketi(sube, id) {
  const h = db.prepare('SELECT * FROM banka_hareketleri WHERE id = ? AND sube_id = ?').get(Number(id) || 0, sube);
  if (!h) throw hata(404, 'Hareket bulunamadı');
  if (h.durum !== 'bekliyor') throw hata(409, 'Hareket zaten kapatılmış; önce geri alın');
  if (!(h.tutar > 0)) throw hata(400, 'SGK ödemesi yalnız hesaba giren paradan oluşturulur');
  const onceki = db.prepare(`SELECT o.id FROM sgk_odemeleri o WHERE o.sube_id = ? AND o.banka_hareket_id = ? AND o.ters_odeme_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM sgk_odemeleri t WHERE t.ters_odeme_id = o.id)`).get(sube, h.id);
  if (onceki) throw hata(409, 'Bu hareketten SGK ödemesi zaten oluşturulmuş; "Eşleştir" listesinden seçin ya da önce o ödemeyi geri alın');
  return h;
}
function bankaOnerisi(sube, id) {
  const h = bankaHareketi(sube, id);
  const hedef = Number(kurusBuyuk(h.tutar));
  const acik = faturalar(sube).filter((f) => f.acik_kurus !== 0);
  const { birlesimler: b, kesildi } = birlesimler(acik, hedef);
  return { hareket: h, tutar_kurus: hedef, acik, oneriler: b.map((l) => l.map((f) => ({ fatura_id: f.id, tutar_kurus: f.acik_kurus }))), tek_oneri: b.length === 1 && !kesildi, kesildi };
}
function bankadanOdeme(sube, kullanici, id, b) {
  return islem(() => {
    const h = bankaHareketi(sube, id);
    const { id: odemeId } = odemeYaz(sube, kullanici, { tutar: h.tutar, tarih: h.tarih, yontem: 'banka', referans: h.referans?.slice(0, 60), aciklama: h.aciklama, dagitim: b?.dagitim }, { bankaHareketId: h.id });
    db.prepare("UPDATE banka_hareketleri SET durum = 'eslesti', eslesme_tip = 'sgk_odeme', eslesme_ref = ?, eslesme_notu = ?, kullanici_id = ? WHERE id = ?")
      .run(String(odemeId), `SGK ödemesi · ${(b?.dagitim || []).length} fatura`, kullanici, h.id);
    return odemeId;
  });
}
// Banka mutabakatı "Eşleştir" listesi: elle girilmiş, geri alınmamış SGK ödemeleri
function bankaAdaylari(sube, bas, bit, tutar) {
  return db.prepare(`SELECT o.id, o.tarih, o.tutar_kurus, COALESCE(o.referans, o.aciklama, '') AS metin FROM sgk_odemeleri o
    WHERE o.sube_id = ? AND o.tarih BETWEEN ? AND ? AND o.tutar_kurus = ? AND o.yontem = 'banka' AND o.ters_odeme_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM sgk_odemeleri t WHERE t.ters_odeme_id = o.id)`).all(sube, bas, bit, Number(kurusBuyuk(tutar)));
}

module.exports = {
  TURLER, KESINTI_TURLERI, DURUMLAR, TUTAR_ALANLARI, FATURA_SUTUNLARI, hata, tl, islem, donemGecerli, donemSonu, ayEkle, gunEkle, beklenenGun, oran,
  ayarGetir, ayarKaydet, faturalar, faturaGetir, detay, kesintiler, odemeler, odemeGetir, faturaGovdesi, faturaYaz, faturaEkle, faturaDuzelt,
  degisiklikYaz, durumYaz, durumDegistir, kesintiYaz, kesintiEkle, kesintiTersYaz, kesintiTers, itirazYaz, odemeEkle, odemeDagit, odemeTers,
  birlesimler, bankaOnerisi, bankadanOdeme, bankaAdaylari
};
