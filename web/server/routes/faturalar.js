// Fatura arsivi (yalnizca eczaci/yonetici): telefonla taranan faturalar ve e-fatura XML'leri.
// Fotograflar yapay zeka bagliysa arka planda okunur; sonuc tabloya yazilir ve web panelinde duzeltilebilir.
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { db } = require('../db');
const { dosyadanFatura } = require('../eFatura');
const { qrCoz, normalize, kontrolEt, yapayZekaIleOku } = require('../faturaOku');
const { asistanEtkinMi } = require('../asistan');
const { turBul } = require('../urunGorsel');
const { xlsxYaz } = require('../xlsxYaz');

const router = express.Router();
const EN_FAZLA_SAYFA = 6;
const SAYFA_SINIRI = 4 * 1024 * 1024;

function klasor(id) {
  const kok = process.env.ECZAM_FATURA_KLASORU
    || (process.env.ECZANEM_DB_PATH === ':memory:' ? path.join(os.tmpdir(), `eczam-fatura-${process.pid}`)
      : path.join(process.env.ECZANEM_DB_PATH ? path.dirname(process.env.ECZANEM_DB_PATH) : path.join(__dirname, '..', '..', 'data'), 'fatura-gorselleri'));
  return path.join(kok, String(Number(id)));
}
const TUR = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
function sayfalar(id) {
  const k = klasor(id);
  if (!fs.existsSync(k)) return [];
  return fs
    .readdirSync(k)
    .filter((d) => /^\d+\.(jpg|png|webp)$/.test(d))
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
    .map((d) => ({ yol: path.join(k, d), tur: TUR[d.split('.')[1]] }));
}

const faturaGetir = (id, subeId) => db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(id, subeId);
const kalemlerGetir = (id) => db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(id);

// Barkodu katalogdaki urunle eslestir (mal kabul ve stok icin)
const barkodlaIlac = db.prepare('SELECT id FROM ilaclar WHERE barkod = ?');
function kalemleriYaz(faturaId, kalemler) {
  db.prepare('DELETE FROM fatura_kalemleri WHERE fatura_id = ?').run(faturaId);
  const ekle = db.prepare(
    `INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, mf, birim, birim_fiyat, iskonto_orani, kdv_orani, kdv_tutari, tutar, ilac_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  kalemler.forEach((k, i) => {
    const ilac = k.barkod ? barkodlaIlac.get(k.barkod) : null;
    ekle.run(faturaId, i + 1, k.urun_adi, k.barkod, k.miktar, k.mf || null, k.birim, k.birim_fiyat, k.iskonto_orani, k.kdv_orani, k.kdv_tutari, k.tutar, ilac ? ilac.id : null);
  });
}
function basligiYaz(id, b, ek = {}) {
  const alanlar = { ...b, ...ek, guncelleme: new Date().toISOString().slice(0, 19).replace('T', ' ') };
  const izinli = ['tedarikci_ad', 'tedarikci_vkn', 'fatura_no', 'tarih', 'ettn', 'para_birimi', 'kdv_haric', 'iskonto', 'kdv', 'toplam', 'notlar', 'durum', 'okuyan', 'uyarilar', 'hata', 'guncelleme'];
  const set = Object.keys(alanlar).filter((k) => izinli.includes(k));
  if (!set.length) return;
  db.prepare(`UPDATE faturalar SET ${set.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...set.map((k) => (alanlar[k] === undefined ? null : alanlar[k])), id);
}

// Arka planda yapay zekayla oku (istek hemen doner; ekran durumu yoklar)
async function okut(app, id) {
  const f = db.prepare('SELECT * FROM faturalar WHERE id = ?').get(id);
  if (!f) return;
  const qr = f.qr_veri ? qrCoz(f.qr_veri) : null;
  try {
    const gorseller = sayfalar(id).map((s) => ({ tur: s.tur, veri: fs.readFileSync(s.yol) }));
    const okuyucu = app.locals.faturaOkuyucu || ((g) => yapayZekaIleOku(g));
    const { veri, okuyan } = await okuyucu({ gorseller, qr });
    db.exec('BEGIN');
    try {
      kalemleriYaz(id, veri.kalemler);
      const uyarilar = kontrolEt(veri);
      basligiYaz(id, veri.baslik, { durum: uyarilar.length ? 'kontrol' : 'okundu', okuyan, uyarilar: uyarilar.length ? JSON.stringify(uyarilar) : null, hata: null });
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } catch (err) {
    console.error('Fatura okuma hatasi', id, err.status || '', err.message);
    const mesaj = err.kullanici ? err.message : err.status === 401 ? 'Yapay zeka anahtarı geçersiz.' : /credit|quota/i.test(String(err.message)) ? 'Yapay zeka hesabında kredi kalmadı.' : 'Fatura okunamadı; yeniden okumayı deneyin veya satırları elle girin.';
    basligiYaz(id, {}, { durum: 'hata', hata: mesaj });
  }
}

// ---- Telefondan taranan fatura: { sayfalar: ["data:image/jpeg;base64,...", ...], qr: "..." } ----
router.post('/', express.json({ limit: '30mb' }), (req, res) => {
  const ham = Array.isArray(req.body && req.body.sayfalar) ? req.body.sayfalar : [];
  if (!ham.length) return res.status(400).json({ error: 'En az bir sayfa fotoğrafı gönderin' });
  if (ham.length > EN_FAZLA_SAYFA) return res.status(400).json({ error: `En fazla ${EN_FAZLA_SAYFA} sayfa gönderilebilir` });
  const resimler = [];
  for (const d of ham) {
    const m = typeof d === 'string' && d.match(/^data:image\/[a-z]+;base64,([A-Za-z0-9+/=]+)$/);
    const veri = m ? Buffer.from(m[1], 'base64') : null;
    const uzanti = veri && turBul(veri);
    if (!uzanti) return res.status(415).json({ error: 'Sayfalar JPEG, PNG veya WebP fotoğraf olmalı' });
    if (veri.length > SAYFA_SINIRI) return res.status(413).json({ error: 'Sayfa fotoğrafı çok büyük' });
    resimler.push({ veri, uzanti });
  }
  const qrMetin = typeof req.body.qr === 'string' ? req.body.qr.slice(0, 4000) : null;
  const qr = qrCoz(qrMetin);
  const yz = asistanEtkinMi();
  const id = Number(
    db
      .prepare(`INSERT INTO faturalar (sube_id, kullanici_id, kaynak, durum, sayfa_sayisi, qr_veri) VALUES (?, ?, 'foto', ?, ?, ?)`)
      .run(req.user.sube_id, req.user.id, yz ? 'okunuyor' : 'bekliyor', resimler.length, qr ? qrMetin : null).lastInsertRowid
  );
  const k = klasor(id);
  fs.mkdirSync(k, { recursive: true });
  resimler.forEach((r, i) => fs.writeFileSync(path.join(k, `${i + 1}.${r.uzanti}`), r.veri));
  if (qr) basligiYaz(id, normalize({ kalemler: [] }, qr).baslik);
  if (yz) setImmediate(() => okut(req.app, id));
  else basligiYaz(id, {}, { uyarilar: JSON.stringify(['Yapay zeka bağlı değil: kalemleri elle girin ya da Sistem → Yapay Zeka Bağlantısı bölümünden bağlayıp "Yeniden oku"ya basın.']) });
  res.status(201).json({ id, durum: yz ? 'okunuyor' : 'bekliyor', qr: Boolean(qr) });
});

// ---- e-Fatura / e-Arsiv XML (ya da zip) yukleme: birebir dogru veri ----
router.post('/xml', express.raw({ type: () => true, limit: '20mb' }), (req, res) => {
  let f;
  try {
    f = dosyadanFatura(req.body);
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Fatura dosyası okunamadı' });
  }
  const b = f.fatura || {};
  const kalemler = (f.satirlar || []).map((s) => ({
    urun_adi: s.ad || 'Ürün',
    barkod: s.barkod || null,
    miktar: s.adet ?? null,
    mf: s.mf || null,
    birim: s.birim || null,
    birim_fiyat: s.liste_fiyati || s.birim_fiyat_kdv_haric || null,
    iskonto_orani: s.iskonto && s.liste_fiyati && s.adet ? Math.round((s.iskonto / (s.liste_fiyati * s.adet)) * 10000) / 100 : null,
    kdv_orani: s.kdv_orani ?? null,
    kdv_tutari: s.kdv_tutari ?? null,
    tutar: s.tutar ?? null
  }));
  const veri = normalize({
    tedarikci_ad: b.tedarikci && b.tedarikci.ad,
    tedarikci_vkn: b.tedarikci && b.tedarikci.vkn,
    fatura_no: b.no,
    tarih: b.tarih,
    ettn: b.ettn,
    para_birimi: b.para,
    kdv_haric: b.kdv_haric,
    kdv: b.kdv,
    toplam: b.odenecek,
    kalemler
  });
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kullanici_id, kaynak, durum) VALUES (?, ?, 'xml', 'okundu')`).run(req.user.sube_id, req.user.id).lastInsertRowid);
  db.exec('BEGIN');
  try {
    kalemleriYaz(id, veri.kalemler);
    const uyarilar = [...(f.uyarilar || []), ...kontrolEt(veri).filter((u) => !/okunamadı/.test(u))];
    basligiYaz(id, veri.baslik, { okuyan: 'e-fatura', uyarilar: uyarilar.length ? JSON.stringify(uyarilar) : null, durum: uyarilar.length ? 'kontrol' : 'okundu' });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.status(201).json({ id, durum: 'okundu' });
});

function listeSorgusu(req) {
  const kosul = ['sube_id = ?'];
  const p = [req.user.sube_id];
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.bas || ''))) (kosul.push("COALESCE(tarih, date(olusturma)) >= ?"), p.push(req.query.bas));
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.bit || ''))) (kosul.push("COALESCE(tarih, date(olusturma)) <= ?"), p.push(req.query.bit));
  const q = String(req.query.q || '').trim();
  if (q) (kosul.push('(tedarikci_ad LIKE ? OR fatura_no LIKE ? OR tedarikci_vkn LIKE ?)'), p.push(`%${q}%`, `%${q}%`, `%${q}%`));
  return { where: kosul.join(' AND '), p };
}

router.get('/', (req, res) => {
  const { where, p } = listeSorgusu(req);
  const satirlar = db
    .prepare(
      `SELECT f.id, f.kaynak, f.durum, f.tedarikci_ad, f.fatura_no, f.tarih, f.kdv_haric, f.kdv, f.toplam, f.para_birimi, f.sayfa_sayisi, f.olusturma,
              (SELECT COUNT(*) FROM fatura_kalemleri k WHERE k.fatura_id = f.id) AS kalem_sayisi
       FROM faturalar f WHERE ${where} ORDER BY COALESCE(f.tarih, date(f.olusturma)) DESC, f.id DESC LIMIT 500`
    )
    .all(...p);
  res.json(satirlar);
});

// Donem Excel'i: "Faturalar" ozeti + "Kalemler" (her satir faturasiyla)
router.get('/excel', (req, res) => {
  const { where, p } = listeSorgusu(req);
  const faturalar = db.prepare(`SELECT * FROM faturalar WHERE ${where} ORDER BY COALESCE(tarih, date(olusturma)), id`).all(...p);
  const kalemSorgu = db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira');
  const ozet = [['Tarih', 'Fatura No', 'Tedarikçi', 'VKN', 'ETTN', 'KDV Hariç', 'İskonto', 'KDV', 'Toplam', 'Para Birimi', 'Kalem Sayısı', 'Kaynak', 'Durum']];
  const kalemler = [['Tarih', 'Fatura No', 'Tedarikçi', 'Sıra', 'Ürün', 'Barkod', 'Miktar', 'MF', 'Birim', 'Birim Fiyat', 'İskonto %', 'KDV %', 'KDV Tutarı', 'Tutar (KDV Hariç)', 'Tutar (KDV Dahil)']];
  for (const f of faturalar) {
    const ks = kalemSorgu.all(f.id);
    ozet.push([f.tarih, f.fatura_no, f.tedarikci_ad, f.tedarikci_vkn, f.ettn, f.kdv_haric, f.iskonto, f.kdv, f.toplam, f.para_birimi, ks.length, f.kaynak, f.durum]);
    for (const k of ks) kalemler.push([f.tarih, f.fatura_no, f.tedarikci_ad, k.sira, k.urun_adi, k.barkod, k.miktar, k.mf, k.birim, k.birim_fiyat, k.iskonto_orani, k.kdv_orani, k.kdv_tutari, k.tutar, k.tutar !== null ? Math.round(((k.tutar || 0) + (k.kdv_tutari || 0)) * 100) / 100 : null]);
  }
  const ad = `faturalar-${req.query.bas || 'tum'}-${req.query.bit || new Date().toISOString().slice(0, 10)}.xlsx`.replace(/[^\w.-]/g, '');
  res.set('Content-Disposition', `attachment; filename="${ad}"`);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(
    xlsxYaz([
      { ad: 'Faturalar', satirlar: ozet, genislikler: [12, 20, 34, 14, 38, 14, 12, 12, 14, 8, 8, 8, 10] },
      { ad: 'Kalemler', satirlar: kalemler, genislikler: [12, 20, 30, 6, 42, 16, 9, 6, 10, 12, 9, 7, 12, 16, 16] }
    ])
  );
});

router.get('/:id', (req, res) => {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  res.json({ ...f, uyarilar: f.uyarilar ? JSON.parse(f.uyarilar) : [], qr: Boolean(f.qr_veri), qr_veri: undefined, kalemler: kalemlerGetir(f.id) });
});

router.get('/:id/sayfa/:n', (req, res) => {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  const s = f && sayfalar(f.id)[Number(req.params.n) - 1];
  if (!s) return res.status(404).json({ error: 'Sayfa bulunamadı' });
  res.set('Cache-Control', 'private, max-age=86400');
  res.type(s.tur).sendFile(s.yol);
});

router.get('/:id/excel', (req, res) => {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  const ks = kalemlerGetir(f.id);
  const bilgi = [
    ['Alan', 'Değer'],
    ['Tedarikçi', f.tedarikci_ad], ['VKN', f.tedarikci_vkn], ['Fatura No', f.fatura_no], ['Tarih', f.tarih], ['ETTN', f.ettn],
    ['KDV Hariç', f.kdv_haric], ['İskonto', f.iskonto], ['KDV', f.kdv], ['Toplam', f.toplam], ['Para Birimi', f.para_birimi]
  ];
  const tablo = [['Sıra', 'Ürün', 'Barkod', 'Miktar', 'MF', 'Birim', 'Birim Fiyat', 'İskonto %', 'KDV %', 'KDV Tutarı', 'Tutar (KDV Hariç)', 'Tutar (KDV Dahil)']];
  for (const k of ks) tablo.push([k.sira, k.urun_adi, k.barkod, k.miktar, k.mf, k.birim, k.birim_fiyat, k.iskonto_orani, k.kdv_orani, k.kdv_tutari, k.tutar, k.tutar !== null ? Math.round(((k.tutar || 0) + (k.kdv_tutari || 0)) * 100) / 100 : null]);
  const ad = `fatura-${f.fatura_no || f.id}.xlsx`.replace(/[^\w.-]/g, '');
  res.set('Content-Disposition', `attachment; filename="${ad}"`);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(
    xlsxYaz([
      { ad: 'Kalemler', satirlar: tablo, genislikler: [6, 44, 16, 9, 6, 10, 12, 9, 7, 12, 16, 16] },
      { ad: 'Fatura', satirlar: bilgi, genislikler: [16, 44] }
    ])
  );
});

// Kullanici duzeltmeleri: baslik + kalemlerin tamami
router.put('/:id', (req, res) => {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  const b = req.body || {};
  if (b.kalemler !== undefined && !Array.isArray(b.kalemler)) return res.status(400).json({ error: 'Kalemler liste olmalı' });
  const veri = normalize({ ...f, ...b, kalemler: b.kalemler !== undefined ? b.kalemler : kalemlerGetir(f.id).map((k) => ({ ...k })) });
  if (b.tarih && !veri.baslik.tarih) return res.status(400).json({ error: 'Tarih YYYY-AA-GG biçiminde olmalı' });
  db.exec('BEGIN');
  try {
    if (b.kalemler !== undefined) kalemleriYaz(f.id, veri.kalemler);
    const uyarilar = kontrolEt(veri);
    basligiYaz(f.id, veri.baslik, { durum: b.onayla ? 'onaylandi' : uyarilar.length ? 'kontrol' : 'okundu', uyarilar: uyarilar.length ? JSON.stringify(uyarilar) : null, hata: null });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.json({ ok: true });
});

router.post('/:id/yeniden-oku', (req, res) => {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  if (f.kaynak !== 'foto' || !sayfalar(f.id).length) return res.status(400).json({ error: 'Bu faturanın fotoğrafı yok' });
  if (!asistanEtkinMi()) return res.status(503).json({ error: 'Yapay zeka bağlı değil. Sistem → Yapay Zeka Bağlantısı bölümünden bağlayın.' });
  basligiYaz(f.id, {}, { durum: 'okunuyor', hata: null });
  setImmediate(() => okut(req.app, f.id));
  res.status(202).json({ durum: 'okunuyor' });
});

router.delete('/:id', (req, res) => {
  const f = faturaGetir(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  db.prepare('DELETE FROM faturalar WHERE id = ?').run(f.id);
  fs.rmSync(klasor(f.id), { recursive: true, force: true });
  res.status(204).end();
});

module.exports = router;
