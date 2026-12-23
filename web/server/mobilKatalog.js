const { db, ayarOku } = require('./db');
const { telefonKampanyalari } = require('./kampanyalar');

const URUN = `i.id, i.ad, i.barkod, i.satis_fiyati, i.raf_konumu, i.kritik_stok, i.etken_madde,
  i.kategori, i.receteli, i.recete_turu, i.urun_tipi, i.guncelleme, COALESCE(s.stok, 0) AS stok`;
const STOK = 'LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?';
const sayi = (v) => typeof v === 'string' && /^\d{1,16}$/.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : null;

module.exports = function mobilKatalog(req, res) {
  res.set('Cache-Control', 'no-store');
  const { sube_id: sube } = req.user;
  const seri = ayarOku('katalog_seri');
  const { ust } = db.prepare('SELECT COALESCE(MAX(sira), 0) AS ust FROM katalog_degisiklikleri').get();
  const limit = Math.min(Math.max(sayi(req.query.limit) ?? 500, 1), 800);
  if (req.query.tam === '1') {
    const sayfa = sayi(req.query.son_id) ?? 0;
    const baslangic = sayi(req.query.sonra) ?? ust;
    if (sayfa && (req.query.seri !== seri || baslangic > ust)) return res.json({ yenile: true });
    const urunler = db.prepare(`SELECT ${URUN} FROM ilaclar i ${STOK} WHERE i.id > ? ORDER BY i.id LIMIT ?`)
      .all(sube, sayfa, limit + 1);
    const devam = urunler.length > limit;
    if (devam) urunler.pop();
    return res.json({ seri, sonra: baslangic, son_id: urunler.at(-1)?.id ?? sayfa, urunler, devam, silinenler: [] });
  }
  let sonra = sayi(req.query.sonra);
  const zaman = typeof req.query.sonra === 'string' ? Date.parse(req.query.sonra) : NaN;
  if (sonra === null && /^\d{4}-\d{2}-\d{2}T/.test(req.query.sonra || '') && Number.isFinite(zaman)) {
    sonra = db.prepare('SELECT COALESCE(MAX(sira), 0) AS sira FROM katalog_degisiklikleri WHERE zaman < ?')
      .get(new Date(zaman).toISOString()).sira;
  }
  if (sonra === null || sonra > ust || (req.query.seri && req.query.seri !== seri)) return res.json({ yenile: true });
  const degisenler = db.prepare(`SELECT sira, ilac_id FROM katalog_degisiklikleri
    WHERE sira > ? AND (sube_id IS NULL OR sube_id = ?) ORDER BY sira LIMIT ?`).all(sonra, sube, limit + 1);
  const devam = degisenler.length > limit;
  if (devam) degisenler.pop();
  const idler = [...new Set(degisenler.map((d) => d.ilac_id))];
  const urunler = idler.length ? db.prepare(`SELECT ${URUN} FROM ilaclar i ${STOK}
    WHERE i.id IN (${idler.map(() => '?').join(',')})`).all(sube, ...idler) : [];
  const bulunan = new Set(urunler.map((u) => u.id));
  res.json({ seri, sonra: devam ? degisenler.at(-1).sira : ust, urunler, devam, silinenler: idler.filter((id) => !bulunan.has(id)),
    ...(devam ? {} : { kampanyalar: telefonKampanyalari(sube) }) });
};
