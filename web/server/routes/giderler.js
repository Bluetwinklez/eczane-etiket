const { yerelGun, gecerliGun } = require('../zaman');
const { tutarOku } = require('../girdi');
const express = require('express');
const { servisYaniti, yanitla } = require('../servis');
const { db } = require('../db');
const { subeErisimi } = require('../subeErisim');
const { kurus, para } = require('../faturaMaliyet');
const { belgeTuruOku } = require('../faturaHareketi');

const router = express.Router();
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const tekMetin = (v) => (typeof v === 'string' ? v.trim() : '');

function resolveSubeId(req, queryValue) {
  if (req.user.rol === 'admin' && queryValue) {
    return queryValue === 'all' ? null : Number(queryValue);
  }
  return req.user.sube_id;
}

const KATEGORILER = ['kira', 'fatura', 'maas', 'vergi', 'tedarik', 'diger'];

// Ayrintili gider kategorisi -> mevcut ana kategori, onerilen sabit/degisken ve anahtar sozcukler (Paket 10).
// Ana kategori mevcut raporlar icin korunur; ayrinti alt_kategori sutununda tutulur.
const ALT_KATEGORILER = {
  elektrik: { ad: 'Elektrik', kategori: 'fatura', tip: 'degisken', anahtar: ['elektrik', 'aktif enerji', 'kwh', 'enerji bedeli'] },
  su: { ad: 'Su', kategori: 'fatura', tip: 'degisken', anahtar: ['su idaresi', 'su bedeli', 'su tüketim', 'atık su', 'kanalizasyon'] },
  dogalgaz: { ad: 'Doğalgaz', kategori: 'fatura', tip: 'degisken', anahtar: ['doğalgaz', 'doğal gaz', 'gaz dağıtım', 'gaz tüketim'] },
  internet: { ad: 'İnternet', kategori: 'fatura', tip: 'sabit', anahtar: ['internet', 'fiber', 'adsl', 'vdsl', 'genişbant', 'geniş bant'] },
  telefon: { ad: 'Telefon', kategori: 'fatura', tip: 'sabit', anahtar: ['telefon', 'gsm', 'mobil hat', 'sabit hat', 'konuşma'] },
  kira: { ad: 'Kira', kategori: 'kira', tip: 'sabit', anahtar: [' kira ', ' kirası', 'kiralama'] },
  kirtasiye: { ad: 'Kırtasiye', kategori: 'diger', tip: 'degisken', anahtar: ['kırtasiye', 'fotokopi kağıdı', 'zarf', 'klasör'] },
  temizlik: { ad: 'Temizlik', kategori: 'diger', tip: 'degisken', anahtar: ['temizlik', 'deterjan', 'dezenfektan', 'çamaşır suyu'] },
  yazilim: { ad: 'Yazılım', kategori: 'diger', tip: 'sabit', anahtar: ['yazılım', 'lisans', 'abonelik', 'bulut hizmet'] },
  teknik_servis: { ad: 'Teknik servis', kategori: 'diger', tip: 'degisken', anahtar: ['teknik servis', 'servis bedeli', 'arıza', 'kurulum'] },
  kargo: { ad: 'Kargo', kategori: 'diger', tip: 'degisken', anahtar: ['kargo', 'kurye', ' gönderi '] },
  sarf_malzemeleri: { ad: 'Sarf malzemeleri', kategori: 'diger', tip: 'degisken', anahtar: ['sarf', 'toner', 'kartuş', 'termal rulo', 'poşet'] },
  bakim_onarim: { ad: 'Bakım ve onarım', kategori: 'diger', tip: 'degisken', anahtar: ['bakım', 'onarım', 'tamir', 'tadilat'] },
  diger: { ad: 'Diğer', kategori: 'diger', tip: null, anahtar: [] }
};
const GIDER_TIPLERI = ['sabit', 'degisken'];
// Mal alisi sayilan belge turleri isletme giderine baglanamaz (cifte sayim)
const GIDER_BELGE_TURLERI = ['genel_gider', 'hizmet'];

router.get('/', (req, res) => {
  const subeId = resolveSubeId(req, tekMetin(req.query.sube_id));
  const baslangic = tekMetin(req.query.baslangic);
  const bitis = tekMetin(req.query.bitis);
  const kategori = tekMetin(req.query.kategori);

  let sql = `
    SELECT g.*, s.ad AS sube_adi
    FROM giderler g
    LEFT JOIN subeler s ON s.id = g.sube_id
    WHERE 1=1
  `;
  const params = [];
  if (subeId) {
    sql += ' AND g.sube_id = ?';
    params.push(subeId);
  }
  if (baslangic) {
    sql += ' AND g.tarih >= ?';
    params.push(baslangic);
  }
  if (bitis) {
    sql += ' AND g.tarih <= ?';
    params.push(bitis);
  }
  if (kategori) {
    sql += ' AND g.kategori = ?';
    params.push(kategori);
  }
  sql += ' ORDER BY g.tarih DESC, g.id DESC LIMIT 500';

  res.json(db.prepare(sql).all(...params));
});

const { kilitHatasi, kilitliyseReddet } = require('../donemKilidi');

function giderHazirla(subeId, girdi) {
  if (!duzNesneMi(girdi)) {
    return { hata: 'Geçersiz istek gövdesi' };
  }
  const { aciklama, tutar, tarih } = girdi;
  const ek = giderEkleri(girdi);
  if (ek.hata) return { hata: ek.hata };
  // Ayrintili kategori verilip ana kategori verilmediyse ana kategori ayrintidan cikarilir
  const kategori = girdi.kategori === undefined && ek.alt_kategori ? ALT_KATEGORILER[ek.alt_kategori].kategori : girdi.kategori;
  if (!KATEGORILER.includes(kategori)) {
    return { hata: 'Geçersiz gider kategorisi' };
  }
  if (tarih != null && tarih !== '' && (typeof tarih !== 'string' || !gecerliGun(tarih))) {
    return { hata: 'Tarih YYYY-AA-GG biçiminde, gerçek bir gün olmalı' };
  }
  const tutarSayi = Math.round(tutarOku(tutar) * 100) / 100;
  if (!Number.isFinite(tutarSayi) || tutarSayi <= 0 || tutarSayi > 1e9) {
    return { hata: 'Geçerli bir tutar girin' };
  }
  if (aciklama != null && (typeof aciklama !== 'string' || aciklama.length > 500)) {
    return { hata: 'Açıklama en fazla 500 karakterlik metin olmalı' };
  }
  const gider = { sube_id: subeId, kategori, aciklama: aciklama || null, tutar: tutarSayi, tarih: tarih || yerelGun() };
  for (const alan of ['alt_kategori', 'gider_tipi', 'kaynak_ref']) if (ek[alan] !== undefined) gider[alan] = ek[alan];
  return { gider };
}

// Istege bagli ayrinti alanlari: alt_kategori, gider_tipi ve belge kimligi (belge_vkn + belge_no)
function giderEkleri(girdi) {
  const sonuc = {};
  if (girdi.alt_kategori !== undefined && girdi.alt_kategori !== null && girdi.alt_kategori !== '') {
    if (!Object.hasOwn(ALT_KATEGORILER, girdi.alt_kategori)) return { hata: 'Geçersiz ayrıntılı gider kategorisi' };
    sonuc.alt_kategori = girdi.alt_kategori;
  } else if (girdi.alt_kategori !== undefined) sonuc.alt_kategori = null;
  if (girdi.gider_tipi !== undefined && girdi.gider_tipi !== null && girdi.gider_tipi !== '') {
    if (!GIDER_TIPLERI.includes(girdi.gider_tipi)) return { hata: 'Gider tipi sabit ya da degisken olmalı' };
    sonuc.gider_tipi = girdi.gider_tipi;
  } else if (girdi.gider_tipi !== undefined) sonuc.gider_tipi = null;
  if (girdi.belge_no !== undefined || girdi.belge_vkn !== undefined) {
    const no = typeof girdi.belge_no === 'string' || typeof girdi.belge_no === 'number' ? String(girdi.belge_no).trim() : '';
    const vkn = typeof girdi.belge_vkn === 'string' || typeof girdi.belge_vkn === 'number' ? String(girdi.belge_vkn).replace(/\D/g, '') : '';
    if (!no || no.length > 60 || !/^\d{10,11}$/.test(vkn)) return { hata: 'Belge numarası ve 10-11 haneli vergi numarası birlikte girilmeli' };
    sonuc.kaynak_ref = belgeRef(vkn, no);
  }
  return sonuc;
}

// Belge no buyuk/kucuk harf ve i/ı farkindan bagimsiz karsilastirilir ("kira" ile "KIRA" ayni belge)
const belgeRef = (vkn, no) => `belge:${vkn}:${no.toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').replace(/\s+/g, '')}`;

// Tekil kaynak referansi: once VKN + belge no (elle girilen gider ile ayni belgeyi yakalar), sonra ETTN, en son fatura kimligi
function faturaRef(f) {
  const vkn = String(f.tedarikci_vkn || '').replace(/\D/g, '');
  const no = String(f.fatura_no || '').trim();
  if (/^\d{10,11}$/.test(vkn) && no) return belgeRef(vkn, no);
  const ettn = String(f.ettn || '').trim().toLocaleLowerCase('tr-TR');
  if (ettn) return `ettn:${ettn}`;
  return `fatura:${f.id}`;
}

const ayniKaynak = (subeId, ref, faturaId = null) =>
  db.prepare('SELECT * FROM giderler WHERE (sube_id = ? AND kaynak_ref = ?) OR (? IS NOT NULL AND kaynak_fatura_id = ?) ORDER BY id LIMIT 1')
    .get(subeId, ref, faturaId, faturaId);

function giderEkle({ sube_id, kategori, aciklama, tutar, tarih, alt_kategori = null, gider_tipi = null, kaynak_fatura_id = null, kaynak_ref = null }) {
  const info = db
    .prepare('INSERT INTO giderler (sube_id, kategori, aciklama, tutar, tarih, alt_kategori, gider_tipi, kaynak_fatura_id, kaynak_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(sube_id, kategori, aciklama, tutar, tarih, alt_kategori, gider_tipi, kaynak_fatura_id, kaynak_ref);
  return db.prepare('SELECT * FROM giderler WHERE id = ?').get(info.lastInsertRowid);
}

// Basinda ve sonunda bosluk olan anahtar tam sozcuk arar ("kiraz" kira, "gonderilen havale" kargo degildir).
// Banka yazilari ve bazi belgeler Turkce harfsizdir: "KIRA" ile "Kira", "DOGALGAZ" ile "doğalgaz" ayni sayilir
const sade = (m) => String(m || '').toLocaleLowerCase('tr-TR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, ' ');

// Kategori onerisi: ayni firmanin onceki gider kaydi, yoksa belge metnindeki anahtar sozcukler.
function giderOnerisi(f, kalemler) {
  const vkn = String(f.tedarikci_vkn || '').replace(/\D/g, '');
  if (vkn) {
    const onceki = db.prepare(`SELECT g.alt_kategori, g.gider_tipi FROM giderler g JOIN faturalar f ON f.id = g.kaynak_fatura_id
      WHERE g.sube_id = ? AND f.tedarikci_vkn = ? AND g.alt_kategori IS NOT NULL AND f.id <> ? ORDER BY g.id DESC LIMIT 1`).get(f.sube_id, vkn, f.id || 0);
    if (onceki) {
      const a = ALT_KATEGORILER[onceki.alt_kategori];
      if (a) return { alt_kategori: onceki.alt_kategori, ad: a.ad, kategori: a.kategori, gider_tipi: onceki.gider_tipi ?? a.tip, kaynak: 'gecmis', neden: 'Aynı firmanın önceki gider kaydı' };
    }
  }
  const metin = ` ${sade([f.tedarikci_ad, f.notlar, ...kalemler.map((k) => k.urun_adi)].filter(Boolean).join(' '))} `;
  let enIyi = null;
  for (const [kod, a] of Object.entries(ALT_KATEGORILER)) {
    const bulunan = a.anahtar.filter((s) => metin.includes(sade(s)));
    if (bulunan.length && (!enIyi || bulunan.length > enIyi.bulunan.length)) enIyi = { kod, bulunan };
  }
  if (!enIyi) return { alt_kategori: 'diger', ad: 'Diğer', kategori: 'diger', gider_tipi: null, kaynak: 'yok', neden: 'Belge metninde kategori ipucu bulunamadı; kategoriyi seçin' };
  const a = ALT_KATEGORILER[enIyi.kod];
  return { alt_kategori: enIyi.kod, ad: a.ad, kategori: a.kategori, gider_tipi: a.tip, kaynak: 'anahtar', neden: `Belgede geçen: ${enIyi.bulunan.map((s) => s.trim()).join(', ')}` };
}

router.get('/kategoriler', (_req, res) => {
  res.json({
    ana: KATEGORILER,
    ayrintili: Object.entries(ALT_KATEGORILER).map(([kod, a]) => ({ kod, ad: a.ad, kategori: a.kategori, onerilen_tip: a.tip }))
  });
});

function giderFaturasi(req, id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return null;
  return db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(n, req.user.sube_id) || null;
}

router.get('/fatura-onerisi/:faturaId', (req, res) => {
  const f = giderFaturasi(req, req.params.faturaId);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  const kalemler = db.prepare('SELECT urun_adi FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(f.id);
  const bagli = ayniKaynak(f.sube_id, faturaRef(f), f.id);
  res.json({ fatura_id: f.id, belge_turu: belgeTuruOku(f), baglanabilir: GIDER_BELGE_TURLERI.includes(belgeTuruOku(f)), oneri: giderOnerisi(f, kalemler), bagli_gider: bagli || null });
});

// Genel gider / hizmet faturasini isletme giderine tek kayit olarak baglar.
router.post('/faturadan', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const f = giderFaturasi(req, req.body.fatura_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  if (f.iptal_tarihi) return res.status(409).json({ error: 'İptal edilmiş fatura gidere bağlanamaz', kod: 'fatura_iptal' });
  const tur = belgeTuruOku(f);
  if (!GIDER_BELGE_TURLERI.includes(tur)) {
    return res.status(409).json({ error: 'Bu belge mal alışında sayılır; işletme giderine ayrıca eklenirse iki kez hesaplanır. Yalnızca genel gider ve hizmet faturaları bağlanabilir.', kod: 'cifte_sayim' });
  }
  if (f.durum !== 'onaylandi') return res.status(409).json({ error: 'Önce faturayı onaylayın; onaysız belge gider toplamına girmez', kod: 'onay_bekliyor' });
  if ((f.para_birimi || 'TRY') !== 'TRY') return res.status(409).json({ error: 'Yalnızca TL faturalar gidere bağlanabilir', kod: 'para_birimi' });
  const tutarKurus = kurus(f.toplam);
  if (tutarKurus === null || tutarKurus <= 0n || tutarKurus > 100000000000n) return res.status(409).json({ error: 'Faturanın toplamı yok ya da geçersiz; önce toplamı düzeltin', kod: 'toplam' });
  if (typeof f.tarih !== 'string' || !gecerliGun(f.tarih)) return res.status(409).json({ error: 'Fatura tarihi yok ya da geçersiz', kod: 'tarih' });
  const ek = giderEkleri({ alt_kategori: req.body.alt_kategori, gider_tipi: req.body.gider_tipi });
  if (ek.hata) return res.status(400).json({ error: ek.hata });
  const aciklama = req.body.aciklama;
  if (aciklama != null && (typeof aciklama !== 'string' || aciklama.length > 500)) return res.status(400).json({ error: 'Açıklama en fazla 500 karakterlik metin olmalı' });
  const ref = faturaRef(f);
  const mevcut = ayniKaynak(f.sube_id, ref, f.id);
  if (mevcut) return res.json({ gider: mevcut, tekrar: true });
  if (kilitliyseReddet(res, f.tarih)) return;
  const kalemler = db.prepare('SELECT urun_adi FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(f.id);
  const oneri = giderOnerisi(f, kalemler);
  const alt = ek.alt_kategori ?? oneri.alt_kategori;
  const tip = ek.gider_tipi !== undefined ? ek.gider_tipi : req.body.alt_kategori ? ALT_KATEGORILER[alt].tip : oneri.gider_tipi;
  try {
    const gider = giderEkle({
      sube_id: f.sube_id, kategori: ALT_KATEGORILER[alt].kategori,
      aciklama: aciklama || [f.tedarikci_ad, f.fatura_no].filter(Boolean).join(' · ') || null,
      tutar: para(tutarKurus), tarih: f.tarih, alt_kategori: alt, gider_tipi: tip, kaynak_fatura_id: f.id, kaynak_ref: ref
    });
    res.status(201).json({ gider, oneri });
  } catch (e) {
    // Esszamanli ikinci istek tekil dizine takilir: mevcut kayit dondurulur
    const ayni = ayniKaynak(f.sube_id, ref, f.id);
    if (ayni) return res.json({ gider: ayni, tekrar: true });
    throw e;
  }
});

// Aylik sabit/degisken gider ozeti, onceki 3 ayla kiyas ve olagan disi artis isareti
const ARTIS_ORANI = 1.5;
const ARTIS_ASGARI_KURUS = 10000n;
function ayAraligi(ay, geri) {
  const [y, m] = ay.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 - geri, 1));
  const son = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  return { ay: d.toISOString().slice(0, 7), bas: d.toISOString().slice(0, 10), bit: son.toISOString().slice(0, 10) };
}

router.get('/ozet', (req, res) => {
  const ay = req.query.ay === undefined ? yerelGun().slice(0, 7) : req.query.ay;
  if (typeof ay !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(ay)) return res.status(400).json({ error: 'Ay YYYY-AA biçiminde olmalı' });
  const subeId = req.user.sube_id;
  const aralik = (geri) => ayAraligi(ay, geri);
  const satirlar = (a) => db.prepare(`SELECT g.id, g.kategori, g.alt_kategori, g.gider_tipi, g.tutar, g.kaynak_fatura_id
      FROM giderler g WHERE g.sube_id = ? AND g.kategori <> 'tedarik' AND substr(g.tarih, 1, 10) BETWEEN ? AND ?`).all(subeId, a.bas, a.bit);
  const anahtar = (g) => g.alt_kategori || g.kategori;
  const buAy = aralik(0);
  const gruplar = new Map();
  const tipler = { sabit: 0n, degisken: 0n, belirlenmemis: 0n };
  let toplam = 0n;
  for (const g of satirlar(buAy)) {
    const t = kurus(g.tutar) ?? 0n;
    toplam += t;
    tipler[g.gider_tipi || 'belirlenmemis'] += t;
    const k = anahtar(g);
    gruplar.set(k, (gruplar.get(k) ?? 0n) + t);
  }
  const onceki = [1, 2, 3].map((geri) => {
    const a = aralik(geri);
    const m = new Map();
    for (const g of satirlar(a)) m.set(anahtar(g), (m.get(anahtar(g)) ?? 0n) + (kurus(g.tutar) ?? 0n));
    return { ay: a.ay, gruplar: m };
  });
  const kategoriler = [...gruplar].map(([kod, t]) => {
    const gecmis = onceki.filter((o) => o.gruplar.has(kod)).map((o) => o.gruplar.get(kod));
    const yeterli = gecmis.length >= 2;
    const ort = yeterli ? gecmis.reduce((a, b) => a + b, 0n) / BigInt(gecmis.length) : null;
    const olagandisi = yeterli && ort > 0n && Number(t) > Number(ort) * ARTIS_ORANI && t - ort >= ARTIS_ASGARI_KURUS;
    return {
      kod, ad: ALT_KATEGORILER[kod]?.ad ?? kod, tutar: para(t),
      onceki_ortalama: ort === null ? null : para(ort),
      degisim_orani: ort ? Math.round(((Number(t) - Number(ort)) / Number(ort)) * 10000) / 100 : null,
      olagan_disi: olagandisi,
      karsilastirma: yeterli ? null : 'Önceki 3 ayın en az 2’sinde kayıt yok; karşılaştırma yapılmadı.'
    };
  }).sort((a, b) => b.tutar - a.tutar);
  // Gider kaydina bagli belge sonradan mal alisi turune cevrildiyse iki yerde sayilir: isaretlenir
  const cifte = db.prepare(`SELECT g.id AS gider_id, f.id AS fatura_id, f.fatura_no FROM giderler g JOIN faturalar f ON f.id = g.kaynak_fatura_id
      WHERE g.sube_id = ? AND substr(g.tarih, 1, 10) BETWEEN ? AND ?
        AND COALESCE(f.belge_turu, f.belge_tipi, 'alis') NOT IN ('genel_gider', 'hizmet') AND f.iptal_tarihi IS NULL`).all(subeId, buAy.bas, buAy.bit);
  res.json({
    ay: buAy.ay, bas: buAy.bas, bit: buAy.bit,
    toplam: para(toplam), sabit: para(tipler.sabit), degisken: para(tipler.degisken), belirlenmemis: para(tipler.belirlenmemis),
    kategoriler, onceki_aylar: onceki.map((o) => o.ay), cifte_sayim_riski: cifte
  });
});

function giderKaydet(user, govde) {
  const { gider, hata } = giderHazirla(user.sube_id, govde);
  if (hata) return servisYaniti(400, { error: hata });
  const kilit = kilitHatasi(gider.tarih);
  if (kilit) return servisYaniti(409, { error: kilit.hata, donem_kilidi: kilit.donem_kilidi });
  if (gider.kaynak_ref) {
    const mevcut = ayniKaynak(gider.sube_id, gider.kaynak_ref);
    if (mevcut) return servisYaniti(409, { error: 'Bu belge zaten gider olarak kayıtlı', kod: 'ayni_belge', gider_id: mevcut.id });
  }
  return servisYaniti(201, giderEkle(gider));
}

router.post('/', (req, res) => yanitla(res, giderKaydet(req.user, req.body)));

function giderGuncelle(user, id, govde) {
  if (!duzNesneMi(govde)) return servisYaniti(400, { error: 'Geçersiz istek gövdesi' });
  const mevcut = db.prepare('SELECT * FROM giderler WHERE id = ?').get(id);
  if (!subeErisimi({ user }, mevcut)) return servisYaniti(404, { error: 'Gider bulunamadı' });

  const { gider, hata } = giderHazirla(mevcut.sube_id, govde);
  if (hata) return servisYaniti(400, { error: hata });
  const tarih = govde.tarih || mevcut.tarih;

  // Faturaya bagli giderde tutar ve tarih belgeden gelir; yalnizca kategori ve aciklama degisir
  if (mevcut.kaynak_fatura_id && (kurus(gider.tutar) !== kurus(mevcut.tutar) || tarih !== mevcut.tarih)) {
    return servisYaniti(409, { error: 'Faturaya bağlı giderin tutarı ve tarihi faturadan gelir; faturayı düzeltin', kod: 'faturaya_bagli' });
  }
  if (gider.kaynak_ref !== undefined && gider.kaynak_ref !== mevcut.kaynak_ref) {
    if (mevcut.kaynak_fatura_id) return servisYaniti(409, { error: 'Faturaya bağlı giderin belge bilgisi değiştirilemez', kod: 'faturaya_bagli' });
    const ayni = ayniKaynak(mevcut.sube_id, gider.kaynak_ref);
    if (ayni && ayni.id !== mevcut.id) return servisYaniti(409, { error: 'Bu belge zaten gider olarak kayıtlı', kod: 'ayni_belge', gider_id: ayni.id });
  }

  const kilit = kilitHatasi(mevcut.tarih, tarih);
  if (kilit) return servisYaniti(409, { error: kilit.hata, donem_kilidi: kilit.donem_kilidi });
  // Tarih gonderilmediyse ya da bos geldiyse eski tarih korunur (eskiden bos tarih kaydediliyor,
  // gider tarih suzgecli raporlardan dusuyordu). Gonderilmeyen ayrinti alanlari korunur.
  const korunan = (alan) => (gider[alan] !== undefined ? gider[alan] : mevcut[alan]);
  db.prepare('UPDATE giderler SET kategori=?, aciklama=?, tutar=?, tarih=?, alt_kategori=?, gider_tipi=?, kaynak_ref=? WHERE id=?').run(
    gider.kategori,
    gider.aciklama,
    gider.tutar,
    tarih,
    korunan('alt_kategori'),
    korunan('gider_tipi'),
    korunan('kaynak_ref'),
    id
  );
  require('../bankaMutabakat').kopuklariCoz(mevcut.sube_id);
  return servisYaniti(200, db.prepare('SELECT * FROM giderler WHERE id = ?').get(id));
}

router.put('/:id', (req, res) => yanitla(res, giderGuncelle(req.user, req.params.id, req.body)));

// Giderin silinmesi ve banka eslesmesinin cozulmesi; donem kilidini ve islemi cagiran yonetir
function giderSil(gider) {
  db.prepare('DELETE FROM giderler WHERE id = ?').run(gider.id);
  require('../bankaMutabakat').kopuklariCoz(gider.sube_id);
}

router.delete('/:id', (req, res) => {
  const mevcut = db.prepare('SELECT * FROM giderler WHERE id = ?').get(req.params.id);
  if (!subeErisimi(req, mevcut)) return res.status(404).json({ error: 'Gider bulunamadı' });
  if (kilitliyseReddet(res, mevcut.tarih)) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    giderSil(mevcut);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.status(204).end();
});

module.exports = router;
module.exports.giderHazirla = giderHazirla;
module.exports.giderEkle = giderEkle;
module.exports.giderSil = giderSil;
module.exports.KATEGORILER = KATEGORILER;
module.exports.ALT_KATEGORILER = ALT_KATEGORILER;
module.exports.giderOnerisi = giderOnerisi;
module.exports.servis = { giderKaydet, giderGuncelle };
