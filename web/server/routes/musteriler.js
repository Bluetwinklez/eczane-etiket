const { iptalsizSatis } = require('../satisIptali');
const { yerelGun, yerelSimdi } = require('../zaman');
const express = require('express');
const { servisYaniti, yanitla } = require('../servis');
const { db } = require('../db');
const { musteriAramaKosulu, sqlTurkceSira } = require('../aramaMetni');
const { musteriBakiyesi } = require('../cari');
const sadakat = require('../sadakat');
const { requireRole } = require('../auth');
const { bildirimGonder } = require('../bildirim');
const agirIs = require('../agirIs');
const { musteriSegmentleriHesapla, MUSTERI_SEGMENT_ADLARI } = agirIs;
const { etkilesimleriBul, alerjiKontrol } = require('../etkilesim');
const { subeErisimi } = require('../subeErisim');
const { sayfaIstendi, sayfaSinirlari, tutarliSayfa, sayfaBilgisi, aramaMetni, diziSayfasi, sirala } = require('../sayfalama');

function limitOku(deger) {
  if (deger === undefined || deger === null || deger === '') return null;
  const n = Number(deger);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

const router = express.Router();

// Telefon ve e-posta baştaki/sondaki boşluk olmadan saklanır; boş kalan alan null olur
const kirp = (v) => (typeof v === 'string' ? v.trim() : v) || null;

// Kasiyer musteri TC kimlik numarasini gormez; yalnizca kayitli olup olmadigini bilir
function tcGizle(req, m) {
  if (!m || req.user.rol !== 'kasiyer') return m;
  return { ...m, tc_no: null, tc_kayitli: Boolean(m.tc_no) };
}

router.get('/', (req, res) => {
  const q = String(req.query.q || '').trim();
  const zarflanmis = req.query.sayfali === '1';
  const sayfali = zarflanmis || sayfaIstendi(req.query);
  const secici = sayfali && req.query.secici === '1';
  const kosullar = [];
  const params = [];
  if (q) {
    const arama = musteriAramaKosulu(q, { tcArama: req.user.rol !== 'kasiyer' });
    kosullar.push(arama.sql);
    params.push(...arama.degerler);
  }
  const segment = req.query.segment;
  let seg;
  if (sayfali && typeof segment === 'string' && Object.hasOwn(SEGMENT_ADLARI, segment)) {
    seg = musteriSegmentleri().filter((m) => m.segment === segment);
    kosullar.push('m.id IN (SELECT value FROM json_each(?))');
    params.push(JSON.stringify(seg.map((m) => m.id)));
  }
  if (secici && typeof req.query.haric_grup === 'string') {
    const grup = Number(req.query.haric_grup);
    if (Number.isSafeInteger(grup) && grup > 0) {
      const kayit = ['admin', 'eczaci'].includes(req.user.rol)
        && db.prepare('SELECT sube_id FROM musteri_gruplari WHERE id = ?').get(grup);
      if (!subeErisimi(req, kayit)) return res.status(404).json({ error: 'Müşteri grubu bulunamadı' });
      kosullar.push('m.grup_id IS NOT ?');
      params.push(grup);
    }
  }
  const where = kosullar.length ? 'WHERE ' + kosullar.join(' AND ') : '';
  const puan = 'COALESCE((SELECT SUM(puan) FROM puan_hareketleri p WHERE p.musteri_id = m.id), 0)';
  // SQLite ikili sıralaması Ç, İ, Ö, Ş'yi Z'den sonraya atar
  const ad = sqlTurkceSira('m.ad_soyad');
  const siralar = { ad_ters: `${ad} DESC`, puan: `${puan} DESC, ${ad}` };
  const sira = !secici && typeof req.query.sirala === 'string' && Object.hasOwn(siralar, req.query.sirala)
    ? siralar[req.query.sirala] : ad;
  const kaynak = `FROM musteriler m ${where}`;
  const sirali = `${kaynak} ORDER BY ${sira}, m.id`;
  let idler;
  const sayfa = zarflanmis ? tutarliSayfa(req.query, () => {
    idler = db.prepare(`SELECT m.id ${sirali}`).all(...params).map((m) => m.id);
    return idler;
  }) : sayfaSinirlari(req.query);
  const toplam = zarflanmis ? idler?.length ?? db.prepare(`SELECT COUNT(*) AS n ${kaynak}`).get(...params).n : null;
  if (sayfali) {
    params.push(sayfa.limit, sayfa.offset);
  }
  const bitir = (satirlar) => res.json(zarflanmis ? { satirlar, toplam, ...sayfaBilgisi(sayfa) } : satirlar);
  if (secici) {
    return bitir(db.prepare(`SELECT m.id, m.ad_soyad, m.telefon ${sirali} LIMIT ? OFFSET ?`).all(...params));
  }
  // Liste yalnız ekranda görünen alanları taşır; adres, TC, sağlık notu kişi açılınca GET /:id ile gelir.
  // Masaüstü listesi (segmentler=1) ayrıca e-posta, "sağlık notu var" işareti ve anonim kart durumunu gösterir.
  const masaustu = sayfali && req.query.segmentler === '1';
  const rows = db.prepare(`
    SELECT m.id, m.ad_soyad, m.telefon,
           ${masaustu ? "m.email, m.anonimlestirme_tarihi, COALESCE(m.saglik_notu, '') <> '' AS saglik_notu_var," : ''}
           ${puan} AS puan ${sirali} ${sayfali ? 'LIMIT ? OFFSET ?' : ''}
  `).all(...params);
  if (!masaustu || !rows.length) return bitir(rows);

  const harita = new Map((seg || musteriSegmentleri(rows.map((m) => m.id))).map((m) => [m.id, m]));
  bitir(rows.map((m) => {
    const { segment, segment_adi, son_alim } = harita.get(m.id);
    return { ...m, segment, segment_adi, son_alim };
  }));
});

// Musteri listesini Excel uyumlu CSV olarak indirir (yonetici/eczaci).
// Dosya salt okunur iscide uretilir; istemci baglantiyi kapatirsa is iptal edilir.
router.get('/disa-aktar', requireRole('admin', 'eczaci'), async (req, res, next) => {
  const iptal = new AbortController();
  const baglantiKapandi = () => {
    if (!res.writableEnded) iptal.abort();
  };
  res.once('close', baglantiKapandi);
  try {
    const govde = await agirIs.calistir('musteriCsv', {}, { signal: iptal.signal });
    if (res.writableEnded || iptal.signal.aborted) return;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="musteriler.csv"');
    res.send(govde);
  } catch (err) {
    if (iptal.signal.aborted || err.code === 'ABORT_ERR') return;
    next(err);
  } finally {
    res.off('close', baglantiKapandi);
  }
});

// RFM benzeri musteri segmentleri: son alim, sikligi ve harcamaya gore (hesap agirIs.js icinde, CSV iscisiyle ortak)
const SEGMENT_ADLARI = MUSTERI_SEGMENT_ADLARI;
function musteriSegmentleri(idler) {
  return musteriSegmentleriHesapla(db, idler);
}

router.get('/segmentler', (req, res) => {
  const liste = musteriSegmentleri();
  const ozet = {};
  for (const k of Object.keys(SEGMENT_ADLARI)) ozet[k] = { ad: SEGMENT_ADLARI[k], sayi: 0 };
  for (const m of liste) ozet[m.segment].sayi += 1;
  if (req.query.ozet === '1') return res.json({ ozet });
  if (!sayfaIstendi(req.query)) return res.json({ ozet, musteriler: liste });
  const q = aramaMetni(req.query);
  let bulunan = null;
  if (q) {
    const arama = musteriAramaKosulu(q);
    bulunan = new Set(db.prepare(`SELECT m.id FROM musteriler m WHERE ${arama.sql}`).all(...arama.degerler).map((m) => m.id));
  }
  const uyan = liste.filter((m) => (!bulunan || bulunan.has(m.id)) &&
    (!req.query.segment || m.segment === req.query.segment));
  if (req.query.sirala === 'ad' || req.query.sirala === 'ad_ters') sirala(uyan, 'ad_soyad', req.query.sirala === 'ad' ? 1 : -1);
  const sayfa = tutarliSayfa(req.query, () => uyan.map((m) => m.id));
  const { satirlar, toplam } = diziSayfasi(uyan, sayfa);
  res.json({ ozet, musteriler: satirlar, toplam, ...sayfaBilgisi(sayfa) });
});

// Onumuzdeki N gun icinde dogum gunu olan musteriler (yil sonu gecisi dahil)
function yaklasanDogumGunleri(gun) {
  const bugun = yerelSimdi();
  bugun.setUTCHours(0, 0, 0, 0);
  return db
    .prepare('SELECT id, ad_soyad, telefon, dogum_tarihi, ileti_izni FROM musteriler WHERE dogum_tarihi IS NOT NULL')
    .all()
    .map((m) => {
      const [y, a, g] = m.dogum_tarihi.split('-').map(Number);
      let sonraki = new Date(Date.UTC(bugun.getUTCFullYear(), a - 1, g));
      if (sonraki < bugun) sonraki = new Date(Date.UTC(bugun.getUTCFullYear() + 1, a - 1, g));
      const kalan = Math.round((sonraki - bugun) / 86400000);
      return { ...m, kalan_gun: kalan, yeni_yas: sonraki.getUTCFullYear() - y };
    })
    .filter((m) => m.kalan_gun <= gun)
    .sort((x, z) => x.kalan_gun - z.kalan_gun || x.ad_soyad.localeCompare(z.ad_soyad, 'tr'));
}

router.get('/dogum-gunleri', (req, res) => {
  const istenen = req.query.gun === undefined || req.query.gun === '' ? 7 : Number(req.query.gun);
  const gun = Number.isFinite(istenen) ? Math.min(Math.max(Math.floor(istenen), 0), 60) : 7;
  res.json(yaklasanDogumGunleri(gun));
});

router.post('/:id/dogum-gunu-mesaji', async (req, res) => {
  const m = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(req.params.id);
  if (!m) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  if (!m.ileti_izni) return res.status(409).json({ error: 'Müşterinin ileti izni (İYS) yok' });
  if (!m.telefon) return res.status(400).json({ error: 'Müşterinin telefonu yok' });
  const ad = m.ad_soyad.split(/\s+/)[0];
  const mesaj = String(req.body.mesaj || '').trim() || `Sevgili ${ad}, doğum gününüzü kutlar sağlıklı nice yıllar dileriz. — Eczanemiz`;
  const b = await bildirimGonder(m, 'sms', mesaj.slice(0, 480));
  res.status(201).json(b);
});

// Sadakat puani ayarlari (herkes okur, yalnizca admin degistirir)
router.get('/sadakat/ayarlar', (req, res) => res.json(sadakat.ayarlar()));
router.put('/sadakat/ayarlar', requireRole('admin'), (req, res) => {
  const { kazanim_orani, puan_degeri, aktif = true } = req.body;
  const sayi = (v) => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN;
  const kazanim = sayi(kazanim_orani);
  const deger = sayi(puan_degeri);
  if (!(kazanim >= 0 && kazanim <= 100) || !(deger > 0 && deger <= 10)) {
    return res.status(400).json({ error: 'Kazanım oranı 0-100, puan değeri 0-10 TL arasında olmalı' });
  }
  if (typeof aktif !== 'boolean') return res.status(400).json({ error: 'Sadakat durumu geçersiz' });
  res.json(sadakat.ayarlariKaydet({ kazanim_orani: kazanim, puan_degeri: deger, aktif }));
});

// Hasta ilac kullanim karti: son `gun` gunde alinan ilaclar, son kullanim talimati,
// aralarindaki etkilesimler ve saglik notundaki alerjiler
router.get('/:id/kullanim-karti', (req, res) => {
  const musteri = db.prepare('SELECT id, ad_soyad, tc_no, telefon, saglik_notu FROM musteriler WHERE id = ?').get(req.params.id);
  if (!musteri) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  const gun = Math.min(365, Math.max(7, Number(req.query.gun) || 90));
  const ilaclar = db
    .prepare(
      `SELECT i.id, i.ad, i.etken_madde, i.receteli, i.recete_turu,
              MAX(sa.tarih) AS son_alim, SUM(sk.adet) AS toplam_adet,
              (SELECT sk2.kullanim FROM satis_kalemleri sk2 JOIN satislar sa2 ON sa2.id = sk2.satis_id
                WHERE sa2.musteri_id = sa.musteri_id AND ${iptalsizSatis('sa2')} AND sk2.ilac_id = i.id AND sk2.kullanim IS NOT NULL
                ORDER BY sa2.tarih DESC, sk2.id DESC LIMIT 1) AS kullanim
       FROM satis_kalemleri sk
       JOIN satislar sa ON sa.id = sk.satis_id
       JOIN ilaclar i ON i.id = sk.ilac_id
       WHERE sa.musteri_id = ? AND ${iptalsizSatis('sa')} AND sa.tarih >= datetime('now', ?) AND i.urun_tipi IN ('ilac', 'takviye')
       GROUP BY i.id ORDER BY son_alim DESC`
    )
    .all(musteri.id, `-${gun} days`);
  const { etkilesimler, mukerrer } = etkilesimleriBul(ilaclar.map((i) => ({ ...i, kaynak: 'sepet' })));
  const alerji = alerjiKontrol(musteri.saglik_notu, ilaclar);
  res.json({ musteri: tcGizle(req, musteri), gun, ilaclar, etkilesimler, mukerrer, alerji, tarih: yerelGun() });
});

router.get('/:id/puan', (req, res) => {
  const hareketler = db
    .prepare('SELECT * FROM puan_hareketleri WHERE musteri_id = ? ORDER BY id DESC LIMIT 200')
    .all(req.params.id);
  res.json({ bakiye: sadakat.puanBakiyesi(Number(req.params.id)), hareketler });
});

// ---- Cift kayitlar ve kart birlestirme ----
const telefonAnahtari = (t) => String(t || '').replace(/\D/g, '').slice(-10);
const adAnahtari = (a) => String(a || '').toLocaleUpperCase('tr-TR').replace(/\s+/g, ' ').trim();

// Ayni TC, ayni telefon ya da ayni ad + dogum tarihi olan kartlar
router.get('/cift-kayitlar', requireRole('admin', 'eczaci'), (req, res) => {
  const kartlar = db
    .prepare(
      `SELECT m.id, m.ad_soyad, m.telefon, m.tc_no, m.dogum_tarihi, m.olusturma_tarihi,
              (SELECT COUNT(*) FROM satislar s WHERE s.musteri_id = m.id) AS satis_sayisi
       FROM musteriler m WHERE m.anonimlestirme_tarihi IS NULL ORDER BY m.id`
    )
    .all();
  const gruplar = [];
  const goruldu = new Set();
  const ekle = (neden, anahtar) => {
    const harita = new Map();
    for (const k of kartlar) {
      const a = anahtar(k);
      if (!a) continue;
      if (!harita.has(a)) harita.set(a, []);
      harita.get(a).push(k);
    }
    for (const liste of harita.values()) {
      if (liste.length < 2) continue;
      const imza = liste.map((k) => k.id).join(',');
      if (goruldu.has(imza)) continue;
      goruldu.add(imza);
      gruplar.push({ neden, musteriler: liste });
    }
  };
  ekle('Aynı TC kimlik no', (k) => (/^\d{11}$/.test(String(k.tc_no || '').trim()) ? String(k.tc_no).trim() : null));
  ekle('Aynı telefon', (k) => {
    const t = telefonAnahtari(k.telefon);
    return t.length === 10 ? t : null;
  });
  ekle('Aynı ad ve doğum tarihi', (k) => (k.dogum_tarihi ? adAnahtari(k.ad_soyad) + '|' + k.dogum_tarihi : null));
  ekle('Aynı ad soyad', (k) => {
    const a = adAnahtari(k.ad_soyad);
    return a.includes(' ') ? a : null;
  });
  res.json(gruplar.slice(0, 200));
});

// kaynak kartin tum kayitlari (satis, veresiye, puan, rapor, olcum...) hedef karta tasinir, kaynak silinir
router.post('/:id/birlestir', requireRole('admin', 'eczaci'), (req, res) => {
  const hedef = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(req.params.id);
  const kaynak = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(Number(req.body && req.body.kaynak_id));
  if (!hedef || !kaynak) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  if (hedef.id === kaynak.id) return res.status(400).json({ error: 'Kart kendisiyle birleştirilemez' });
  if (hedef.anonimlestirme_tarihi || kaynak.anonimlestirme_tarihi) {
    return res.status(409).json({ error: 'Anonimleştirilmiş kart birleştirilemez' });
  }
  if (hedef.grup_id && kaynak.grup_id && hedef.grup_id !== kaynak.grup_id) {
    return res.status(409).json({ error: 'Farklı gruplardaki kartları birleştirmeden önce grup üyeliğini düzeltin' });
  }
  if (req.user.rol !== 'admin' && [hedef.grup_id, kaynak.grup_id].filter(Boolean).some((id) =>
    !db.prepare('SELECT 1 FROM musteri_gruplari WHERE id = ? AND sube_id = ?').get(id, req.user.sube_id))) {
    return res.status(404).json({ error: 'Müşteri grubu bulunamadı' });
  }
  const hedefTc = String(hedef.tc_no || '').trim();
  const kaynakTc = String(kaynak.tc_no || '').trim();
  if (hedefTc && kaynakTc && hedefTc !== kaynakTc) {
    return res.status(409).json({ error: 'İki kartın TC kimlik numarası farklı; aynı kişi olmayabilir' });
  }
  // Bir müşterinin tek bitmemiş planı olur; iki planın hangisinin süreceğine kullanıcı karar verir
  const OP = require('../odemePlani');
  const [hedefPlanlari, kaynakPlanlari] = [OP.musteriPlanlari(hedef.id), OP.musteriPlanlari(kaynak.id)];
  const [hedefPlan, kaynakPlan] = [hedefPlanlari, kaynakPlanlari].map((l) => l.filter((p) => !p.tamamlandi));
  if (hedefPlan.length && kaynakPlan.length) {
    return res.status(409).json({
      error: `${hedef.ad_soyad} (#${hedef.id}) ve ${kaynak.ad_soyad} (#${kaynak.id}) kartlarının ikisinde de bitmemiş ödeme planı var. Önce Veresiye Defteri'nde birinin Hesap / Tahsilat penceresinden "Planı İptal Et" ile planını kapatın, sonra kartları birleştirin.`,
      kod: 'iki_odeme_plani'
    });
  }
  const tablolar = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => t.name);
  const tasinan = {};
  db.exec('BEGIN IMMEDIATE');
  try {
    // Bitmiş plan açık planla (ikisi de bittiyse kalan kartınkiyle) yan yana aktif kalmasın
    if (!hedefPlan.length && kaynakPlan.length) OP.planlariKapat(hedef.id);
    else if (hedefPlanlari.length) OP.planlariKapat(kaynak.id);
    OP.oburKartiPlanDisiYaz(hedef.id, kaynak.id);
    for (const tablo of tablolar) {
      for (const fk of db.prepare(`PRAGMA foreign_key_list("${tablo}")`).all()) {
        if (fk.table !== 'musteriler') continue;
        // UNIQUE cakisan satirlar (ornegin ayni donemin hatirlatmasi) hedefte zaten var; kopyasi silinir
        const n = db.prepare(`UPDATE OR IGNORE "${tablo}" SET "${fk.from}" = ? WHERE "${fk.from}" = ?`).run(hedef.id, kaynak.id).changes;
        db.prepare(`DELETE FROM "${tablo}" WHERE "${fk.from}" = ?`).run(kaynak.id);
        if (n) tasinan[tablo] = (tasinan[tablo] || 0) + n;
      }
    }
    // Hedefte bos olan alanlar kaynaktan tamamlanir; saglik notlari birlestirilir
    const doldur = ['telefon', 'email', 'tc_no', 'adres', 'dogum_tarihi', 'gebelik_durumu', 'veresiye_limiti', 'grup_id'];
    const alan = {};
    for (const k of doldur) if ((hedef[k] == null || hedef[k] === '') && kaynak[k] != null && kaynak[k] !== '') alan[k] = kaynak[k];
    if (kaynak.saglik_notu && kaynak.saglik_notu !== hedef.saglik_notu) {
      alan.saglik_notu = [hedef.saglik_notu, kaynak.saglik_notu].filter(Boolean).join('\n');
    }
    if (!hedef.acik_riza_tarihi && kaynak.acik_riza_tarihi) {
      Object.assign(alan, { acik_riza_tarihi: kaynak.acik_riza_tarihi, acik_riza_kapsami: kaynak.acik_riza_kapsami, riza_kaynagi: kaynak.riza_kaynagi, ileti_izni: kaynak.ileti_izni });
    }
    // Once kaynak silinir: TC gibi benzersiz alanlar hedefe tasinabilsin
    db.prepare('DELETE FROM musteriler WHERE id = ?').run(kaynak.id);
    const kolonlar = Object.keys(alan);
    if (kolonlar.length) db.prepare(`UPDATE musteriler SET ${kolonlar.map((k) => k + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(alan), hedef.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.json({ musteri: db.prepare('SELECT * FROM musteriler WHERE id = ?').get(hedef.id), tasinan });
});

router.get('/:id/adres-etiketi', requireRole('admin', 'eczaci'), (req, res) => {
  const m = db.prepare('SELECT ad_soyad, adres FROM musteriler WHERE id = ? AND anonimlestirme_tarihi IS NULL').get(req.params.id);
  if (!m) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  if (!m.adres?.trim()) return res.status(400).json({ error: 'Müşteri kartında adres yok' });
  const format = req.query.format || 'termal';
  if (!['termal', 'a4'].includes(format)) return res.status(400).json({ error: 'Etiket biçimi termal veya A4 olmalı' });
  const PDFDocument = require('pdfkit');
  const path = require('node:path');
  const doc = new PDFDocument({ size: format === 'a4' ? 'A4' : [170, 113], margin: format === 'a4' ? 36 : 8 });
  doc.registerFont('govde', path.join(__dirname, '..', 'fonts', 'DejaVuSans.ttf'));
  const dar = format === 'termal';
  const alici = doc.font('govde').fontSize(dar ? 9 : 16);
  const genislik = doc.page.width - 2 * doc.page.margins.left;
  const metin = m.ad_soyad.trim() + '\n' + m.adres.trim();
  if (dar && alici.heightOfString(metin, { width: genislik }) > doc.page.height - 2 * doc.page.margins.top) {
    doc.end();
    return res.status(400).json({ error: 'Adres termal etikete sığmıyor. A4 biçimini kullanın.' });
  }
  res.set('Cache-Control', 'no-store');
  res.attachment('adres-etiketi.pdf').type('application/pdf');
  doc.pipe(res);
  alici.text(metin, { width: genislik });
  doc.end();
});

router.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  res.json({ ...tcGizle(req, row), veresiye_bakiyesi: musteriBakiyesi(row.id), puan: sadakat.puanBakiyesi(row.id) });
});

router.get('/:id/satislar', (req, res) => {
  const musteri = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(req.params.id);
  if (!musteri) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  // Satis listesindeki kurallarla ayni: yonetici disindakiler yalnizca kendi subesini gorur,
  // kasiyer hasta TC ve recete bilgisini gormez
  const yonetici = req.user.rol === 'admin';
  const satislar = db
    .prepare(`SELECT * FROM satislar WHERE musteri_id = ?${yonetici ? '' : ' AND sube_id = ?'} ORDER BY tarih DESC`)
    .all(...(yonetici ? [req.params.id] : [req.params.id, req.user.sube_id]));
  if (req.user.rol === 'kasiyer') {
    for (const s of satislar) for (const alan of ['hasta_tc', 'recete_no', 'recete_turu', 'recete_tarihi', 'doktor_adi']) delete s[alan];
  }
  res.json(satislar);
});

// Eski programdan alınan satışlar. İlaç geçmişi sağlık bilgisidir: kasiyer göremez, eczacı yalnız kendi şubesini görür.
router.get('/:id/gecmis-satis', requireRole('admin', 'eczaci'), (req, res) => {
  const musteri = db.prepare('SELECT id FROM musteriler WHERE id = ?').get(req.params.id);
  if (!musteri) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  res.set('Cache-Control', 'no-store').json(require('../gecmisSatis').musteriSatislari(musteri.id, req.user.rol === 'admin' ? null : req.user.sube_id || -1, req.query.sayfa));
});

const { rizaHazirla } = require('../kvkk');
const { degisenAlanlar } = require('../kayitCakismasi');
const GEBELIK_DURUMLARI = ['gebe', 'emziren'];
function hastaAlanlariHatasi(govde) {
  const t = govde.dogum_tarihi;
  if (t && (!require('../zaman').gecerliGun(t) || t > yerelGun())) return 'Doğum tarihi geçersiz';
  if (govde.gebelik_durumu && !GEBELIK_DURUMLARI.includes(govde.gebelik_durumu)) return 'Geçersiz gebelik durumu';
  return null;
}
function telefonGecerliMi(deger) {
  const metin = String(deger || '').trim();
  let rakamlar = metin.replace(/\D/g, '');
  if (metin.startsWith('+90') && rakamlar.startsWith('90')) rakamlar = rakamlar.slice(2);
  else if (rakamlar.startsWith('0090')) rakamlar = rakamlar.slice(4);
  else if (rakamlar.startsWith('90') && rakamlar.length > 10) rakamlar = rakamlar.slice(2);
  if (rakamlar.startsWith('0')) rakamlar = rakamlar.slice(1);
  return rakamlar.length >= 10;
}

// Riza ve kart alanlari ayni SQL islemiyle kaydedilir.
function musteriAlanlari(govde, mevcut = {}) {
  const { ad_soyad } = govde;
  if (typeof ad_soyad !== 'string' || !ad_soyad.trim()) return { hata: 'Ad soyad zorunludur' };
  const hastaHatasi = hastaAlanlariHatasi(govde);
  if (hastaHatasi) return { hata: hastaHatasi };
  const limit = 'veresiye_limiti' in govde ? limitOku(govde.veresiye_limiti) : mevcut.veresiye_limiti ?? null;
  if (Number.isNaN(limit)) return { hata: 'Geçersiz veresiye limiti' };
  // Metin alanlari: tur ve uzunluk (kart ekranlari ve etiketler tasmasin, sayi/nesne yazilmasin)
  if (ad_soyad.trim().length > 120) return { hata: 'Ad soyad en fazla 120 karakter olabilir' };
  for (const [alan, ad, sinir] of [['telefon', 'Telefon', 40], ['email', 'E-posta', 200], ['adres', 'Adres', 500], ['saglik_notu', 'Sağlık notu', 2000]]) {
    const v = govde[alan];
    if (v == null || v === '') continue;
    if (typeof v !== 'string' || v.length > sinir) return { hata: `${ad} en fazla ${sinir} karakterlik metin olmalı` };
  }
  if (govde.email?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(govde.email.trim())) return { hata: 'E-posta adresi geçersiz' };
  const telefon = typeof govde.telefon === 'string' ? govde.telefon.trim() : '';
  if (telefon && telefon !== String(mevcut.telefon ?? '').trim() && !telefonGecerliMi(telefon)) {
    return { hata: 'Telefon numarası en az 10 haneli olmalı' };
  }
  // TC: yalnizca yeni girilen ya da degistirilen deger denetlenir (baska programdan gelmis eski kayit duzenlenebilsin).
  // Gecersiz TC'li karta sonradan satis yapilamiyordu; ayni TC ile ikinci kart da acilamaz.
  let tc = govde.tc_no;
  if (typeof tc === 'number' && Number.isSafeInteger(tc)) tc = String(tc);
  if (tc != null && tc !== '') {
    if (typeof tc !== 'string') return { hata: 'TC kimlik no 11 haneli olmalı' };
    tc = tc.trim();
    if (tc !== String(mevcut.tc_no ?? '')) {
      if (!/^[1-9][0-9]{10}$/.test(tc)) return { hata: 'TC kimlik no 11 haneli olmalı (0 ile başlayamaz)' };
      const ayni = db.prepare('SELECT id, ad_soyad FROM musteriler WHERE tc_no = ? AND id != ?').get(tc, mevcut.id ?? 0);
      if (ayni) return { hata: `Bu TC kimlik no ile kayıtlı bir kart var: ${ayni.ad_soyad}. Yeni kart açmak yerine o kartı kullanın.`, kod: 409 };
    }
  }
  const riza = rizaHazirla(govde, mevcut);
  if (riza.hata) return riza;
  return {
    veri: {
      ad_soyad: ad_soyad.trim(),
      telefon: kirp(govde.telefon),
      email: kirp(govde.email),
      tc_no: tc || null,
      adres: govde.adres || null,
      saglik_notu: 'saglik_notu' in govde ? govde.saglik_notu || null : mevcut.saglik_notu ?? null,
      veresiye_limiti: limit,
      ileti_izni: 'ileti_izni' in govde ? Number(Boolean(govde.ileti_izni)) : mevcut.ileti_izni ?? 0,
      dogum_tarihi: 'dogum_tarihi' in govde ? govde.dogum_tarihi || null : mevcut.dogum_tarihi ?? null,
      gebelik_durumu: 'gebelik_durumu' in govde ? govde.gebelik_durumu || null : mevcut.gebelik_durumu ?? null,
      acik_riza_tarihi: riza.tarih,
      acik_riza_kapsami: riza.kapsam,
      riza_kaynagi: riza.kaynak,
      kvkk_guncelleme: new Date().toISOString()
    }
  };
}

function musteriEkle(user, govde) {
  const { veri, hata, kod } = musteriAlanlari(govde);
  if (hata) return servisYaniti(kod || 400, { error: hata });
  const kolonlar = Object.keys(veri);
  const info = db.prepare(`INSERT INTO musteriler (${kolonlar.join(', ')}) VALUES (${kolonlar.map(() => '?').join(', ')})`)
    .run(...Object.values(veri));
  return servisYaniti(201, tcGizle({ user }, db.prepare('SELECT * FROM musteriler WHERE id = ?').get(info.lastInsertRowid)));
}

router.post('/', (req, res) => yanitla(res, musteriEkle(req.user, req.body)));

const CAKISMA_ALANLARI = {
  ad_soyad: { baslik: 'Ad soyad' }, telefon: { baslik: 'Telefon' }, email: { baslik: 'E-posta' }, tc_no: { baslik: 'TC no' },
  adres: { baslik: 'Adres' }, saglik_notu: { baslik: 'Sağlık notu' }, veresiye_limiti: { baslik: 'Veresiye limiti', tur: 'sayi' },
  ileti_izni: { baslik: 'Kampanya iletisi onayı', tur: 'evet_hayir' }, dogum_tarihi: { baslik: 'Doğum tarihi' },
  gebelik_durumu: { baslik: 'Gebelik / emzirme' }, acik_riza_kapsami: { baslik: 'Açık rıza' }, riza_kaynagi: { baslik: 'Rızanın alındığı yöntem' }
};

function musteriGuncelle(user, id, govde) {
  const existing = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(id);
  if (!existing) return servisYaniti(404, { error: 'Müşteri bulunamadı' });
  if (existing.anonimlestirme_tarihi) return servisYaniti(409, { error: 'Anonimleştirilen müşteri kartı düzenlenemez.' });
  // Başka pencerede yapılan değişiklik eski formla geri yazılmaz (kayitCakismasi.js). Kasiyer TC'yi görmez: ona sorulmaz.
  const degisen = degisenAlanlar(CAKISMA_ALANLARI, existing, govde?.onceki)
    .filter((d) => d.alan !== 'tc_no' || user.rol !== 'kasiyer');
  if (degisen.length) {
    return servisYaniti(409, {
      error: 'Bu müşteri kartı siz düzenlerken başka bir sekmede ya da kullanıcı tarafından değiştirildi.',
      kod: 'KAYIT_DEGISTI', degisen, guncel: tcGizle({ user }, existing)
    });
  }
  const { veri, hata, kod } = musteriAlanlari(govde, existing);
  if (hata) return servisYaniti(kod || 400, { error: hata });
  // Veresiye limitini yalnizca eczaci/yonetici degistirir (kasiyer kendi satisi icin limiti kaldiramasin)
  if (user.rol === 'kasiyer' && (veri.veresiye_limiti ?? null) !== (existing.veresiye_limiti ?? null)) {
    return servisYaniti(403, { error: 'Veresiye limitini yalnızca eczacı veya yönetici değiştirebilir' });
  }
  // Kasiyer kayitli TC'yi goremedigi icin degistiremez ve silemez (formdan bos gelir)
  if (user.rol === 'kasiyer' && existing.tc_no) veri.tc_no = existing.tc_no;
  const kolonlar = Object.keys(veri);
  db.prepare(`UPDATE musteriler SET ${kolonlar.map((k) => k + ' = ?').join(', ')} WHERE id = ?`)
    .run(...Object.values(veri), existing.id);
  return servisYaniti(200, tcGizle({ user }, db.prepare('SELECT * FROM musteriler WHERE id = ?').get(existing.id)));
}

router.put('/:id', (req, res) => yanitla(res, musteriGuncelle(req.user, req.params.id, req.body)));

router.delete('/:id', requireRole('admin'), (req, res) => {
  const existing = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  if (Math.abs(musteriBakiyesi(existing.id)) > 0.001) {
    return res.status(400).json({ error: 'Veresiye bakiyesi olan müşteri silinemez' });
  }
  const korunan = db.prepare(
    `SELECT id FROM satislar WHERE musteri_id = ? UNION ALL
     SELECT id FROM hasta_raporlari WHERE musteri_id = ? UNION ALL
     SELECT id FROM cari_hareketler WHERE musteri_id = ? LIMIT 1`
  ).get(existing.id, existing.id, existing.id);
  if (korunan) return res.status(409).json({ error: 'Bu kartta korunan kayıtlar var. Veri talebi ekranından anonimleştirin.' });
  db.prepare('DELETE FROM musteriler WHERE id = ?').run(req.params.id);
  res.status(204).end();
});

module.exports = router;
module.exports.yaklasanDogumGunleri = yaklasanDogumGunleri;
module.exports.servis = { musteriEkle, musteriGuncelle };
