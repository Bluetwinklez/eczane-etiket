const crypto = require('node:crypto');
const { db } = require('./db');
const { requireLogin } = require('./auth');
const { disIslem } = require('./icIslem');

// Para, stok ya da kişi kaydı yazan uçlar. Aynı Idempotency-Key ile gelen ikinci istek yeniden yazılmaz, ilk yanıt döner.
// Buraya yalnız yanıtını await etmeden res.json ile veren uçlar eklenir; gövdesini kendisi okuyan (ham dosya) uçlar eklenmez.
const KORUNAN = new RegExp(`^/api/(?:${[
  'satislar(?:/bekleyen(?:/N/geri-al)?)?', 'iadeler(?:/iptal/N)?', 'e-arsiv/satis/N',
  'hediye-cekleri(?:/N/iptal)?', 'veresiye(?:/N/(?:tahsilat|plan|acilis-duzelt)|/tahsilat/N/geri-al)', 'ozel-sigorta/kurumlar(?:/N/tahsilat)?',
  'musteriler(?:/N/birlestir)?', 'musteri-gruplari(?:/N/tahsilat)?', 'takip/(?:raporlar|olcumler)',
  'kasa-kapanislari(?:/hareketler)?', 'giderler(?:/faturadan)?', 'cek-senet(?:/N/hesaba-isle)?',
  'tedarikciler(?:/kampanyalar|/N/(?:hareketler|avans-dagit))?', 'muhasebe/(?:alis-iadesi|hareket/N/ters-islem)',
  'banka/(?:hesaplar(?:/N/(?:ekstre|otomatik))?|hareketler/N/(?:eslestir|acikla|geri-al|kayit))',
  'sgk-alacak/(?:taslak/[0-9-]+|faturalar(?:/N/(?:durum|kesintiler))?|kesintiler/N/geri-al|odemeler(?:/N/(?:dagit|geri-al))?|banka/N)',
  'ilaclar(?:/ice-aktar|/toplu-fiyat|/N/stok)?', 'titck/urune-ekle', 'fiyat-listesi/(?:uygula|planla|ileri|geri-al)', 'kampanyalar(?:/skt)?',
  'mal-kabul(?:/psf-guncelle|/satis-fiyatlari|/N/(?:faturaya-bagla|geri-al))?', 'siparisler(?:/oneri|/N/kapat)?',
  'faturalar(?:/elle|/N/(?:tedarikci-hesabina-isle|iptal|ters-islem|stok-girisini-geri-al))',
  'emanetler(?:/N/(?:kismi-kapat|kapat))?', 'transferler(?:/N/(?:teslim-al|iptal|eksik-coz))?', 'depo-iade(?:/N/geri-al)?',
  'sayimlar(?:/N/(?:tamamla|iptal))?', 'kalite/(?:sicaklik|imhalar(?:/N/geri-al)?|geri-cagirmalar(?:/N/kapat|/gozden-gecir)?)', 'kamu/(?:medula/karar|its/bildirim)',
  'istekler', 'gorevler', 'vardiyalar/notlar', 'subeler'
].join('|').replaceAll('/N', '/\\d+')})$`);
const KORUNAN_PUT = /^\/api\/sayimlar\/\d+\/kalemler$/;

// Eski yanıtlar birikmesin: her 200 kayıtta bir, son 10.000 istekten eskiler silinir. Fatura yüklemenin kendi kimlikleri kalır.
const SAKLANAN = 10000;
function eskileriSil(sonSatir) {
  if (sonSatir % 200 === 0) db.prepare("DELETE FROM mobil_istekler WHERE rowid <= ? AND anahtar NOT LIKE 'fatura:%'").run(sonSatir - SAKLANAN);
}

module.exports = function mobileIdempotency(req, res, next) {
  const anahtar = req.get('Idempotency-Key');
  const korunan = req.method === 'POST' ? KORUNAN.test(req.path) && !req.body?.onizleme : req.method === 'PUT' && KORUNAN_PUT.test(req.path);
  if (!anahtar || !korunan) return next();
  if (!/^[a-zA-Z0-9._-]{1,128}$/.test(anahtar)) return res.status(400).json({ error: 'Geçersiz işlem kimliği' });
  requireLogin(req, res, () => {
    const ozet = crypto.createHash('sha256').update(req.method + req.originalUrl + JSON.stringify(req.body)).digest('hex');
    const onceki = db.prepare('SELECT * FROM mobil_istekler WHERE kullanici_id=? AND anahtar=?').get(req.user.id, anahtar);
    if (onceki) {
      if (onceki.ozet !== ozet) return res.status(409).json({ error: 'İşlem kimliği farklı bir kayıt için kullanılmış' });
      res.set('Idempotency-Replayed', 'true');
      return res.status(onceki.durum).json(JSON.parse(onceki.yanit));
    }

    // Kayıt ve işlem kimliği tek işlemde yazılır; yanıt ancak kesin kayıttan sonra gönderilir.
    const json = res.json;
    let cevap = null;
    res.json = (govde) => {
      cevap = { durum: res.statusCode, govde };
      return res;
    };
    Object.defineProperty(res, 'headersSent', { configurable: true, get: () => cevap !== null });
    const birak = () => {
      res.json = json;
      delete res.headersSent;
    };
    try {
      const { acikKaldi } = disIslem(db, next);
      birak();
      if (acikKaldi) throw new Error('Rota açtığı işlemi kapatmadan döndü');
      if ((cevap?.durum ?? res.statusCode) >= 400) db.exec('ROLLBACK');
      else {
        if (cevap) {
          eskileriSil(Number(db.prepare('INSERT INTO mobil_istekler (kullanici_id,anahtar,ozet,durum,yanit) VALUES (?,?,?,?,?)')
            .run(req.user.id, anahtar, ozet, cevap.durum, JSON.stringify(cevap.govde) ?? 'null').lastInsertRowid));
        }
        db.exec('COMMIT');
      }
    } catch (err) {
      birak();
      if (db.isTransaction) db.exec('ROLLBACK');
      return next(err);
    }
    if (cevap) res.status(cevap.durum).json(cevap.govde);
  });
};
