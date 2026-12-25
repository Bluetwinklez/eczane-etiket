// Depoya kasadan yapılan nakit ödemenin kasa çıkışı. Ödemeyle aynı işlemde yazılır ve onunla birlikte geri alınır;
// kapanmış ya da başka kapanışa devredilmiş günde elle girilen kasa hareketleri gibi reddedilir.
const { db } = require('./db');
const { sqlYerelGun } = require('./zaman');
const { kasaKapaliMi } = require('./kasaKapanisSonrasi');

const gunMetni = (g) => g.split('-').reverse().join('.');

// Engel varsa { hata, kod }, yoksa null
function yazmaEngeli(subeId) {
  return kasaKapaliMi(subeId)
    ? { hata: 'Bugünün kasası kapatıldı; kasadan çıkış yazılamaz. Para kasadan çıkmadıysa "Kasadan ödendi" kutusunu kaldırıp kaydedin.', kod: 'kasa_kapali' }
    : null;
}

function yaz({ hareketId, subeId, tutar, firma, belgeNo, kullaniciId }) {
  db.prepare("INSERT INTO kasa_hareketleri (sube_id, tip, tutar, aciklama, kullanici_id, tedarikci_hareket_id) VALUES (?, 'cikis', ?, ?, ?, ?)")
    .run(subeId, tutar, `Depo ödemesi: ${firma}${belgeNo ? ` (${belgeNo})` : ''}`.slice(0, 200), kullaniciId, hareketId);
}

const kasadanMi = (hareketId, subeId) => Boolean(db.prepare('SELECT 1 FROM kasa_hareketleri WHERE tedarikci_hareket_id = ? AND sube_id = ?').get(hareketId, subeId));

// Çağıran açık işlem içindedir. Ödemenin kasa çıkışı yoksa bir şey yapmaz; engel varsa { hata, kod } döner.
function geriAl(hareketId, subeId) {
  const h = db.prepare(`SELECT id, ${sqlYerelGun('tarih')} AS gun FROM kasa_hareketleri WHERE tedarikci_hareket_id = ? AND sube_id = ?`).get(hareketId, subeId);
  if (!h) return null;
  if (kasaKapaliMi(subeId, h.gun)) {
    return { hata: `Bu ödeme kasadan yapıldı ve ${gunMetni(h.gun)} gününün kasası kapatıldı; ödeme geri alınamaz. Kapanış kaydı sonradan değişmez.`, kod: 'kasa_kapali' };
  }
  const devredilen = require('./routes/kasaKapanislari').devredildigiKapanis(subeId, h.gun);
  if (devredilen) {
    return { hata: `Bu ödeme kasadan yapıldı ve ${gunMetni(h.gun)} gününün nakdi ${gunMetni(devredilen)} kapanışına devredildi; ödeme geri alınamaz.`, kod: 'kasa_kapali' };
  }
  db.prepare('DELETE FROM kasa_hareketleri WHERE id = ?').run(h.id);
  return null;
}

module.exports = { yazmaEngeli, yaz, kasadanMi, geriAl };
