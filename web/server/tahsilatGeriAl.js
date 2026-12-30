// Yanlış alınan veresiye tahsilatını geri alma. Asıl satır silinmez; aynı güne borcu geri açan ters satır yazılır
// (tip 'borc', ters_hareket_id = asıl satır). Ortak hesap tahsilatı üyelere bölünmüş tek ödemedir: birlikte geri alınır.
const { db } = require('./db');
const { sqlYerelGun, yerelSimdi } = require('./zaman');
const { subeErisimi } = require('./subeErisim');
const { CEK_ODEMESI, ACILIS_DUZELTME_ONEKI, gecerliTahsilat, musteriBakiyesi } = require('./cari');
const { kilitliMi, kilitTarihi } = require('./donemKilidi');
const BM = require('./bankaMutabakat');

const gunMetni = (g) => g.split('-').reverse().join('.');
const hata = (status, mesaj, ek) => ({ status, govde: { error: mesaj, ...ek } });

// Geri almaya engel varsa yanıtı, yoksa null döner. gun: tahsilatın yerel günü
function engel(satirlar, gun) {
  if (satirlar.some((s) => s.ters_id)) return hata(409, 'Bu tahsilat zaten geri alınmış. Müşterinin güncel borcunu hesap ekranından kontrol edin.', { kod: 'geri_alinmis' });
  if (satirlar.some((s) => s.anonimlestirme_tarihi)) return hata(409, 'Müşteri kartı anonimleştirilmiş; tahsilatı geri alınamaz.', { kod: 'anonim' });
  if (kilitliMi(gun)) {
    return hata(409, `${gunMetni(kilitTarihi())} tarihine kadarki dönem kilitli (muhasebeye kapatıldı); ${gunMetni(gun)} günlü tahsilat geri alınamaz. ` +
      'Muhasebecinize danışın; gerekiyorsa yönetici önce dönem kilidini geri alsın.', { kod: 'donem_kilidi', donem_kilidi: kilitTarihi() });
  }
  if (db.prepare('SELECT 1 FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?').get(satirlar[0].sube_id, gun)) {
    return hata(409, `${gunMetni(gun)} gününün kasası kapatılmış; tahsilat geri alınamaz. Kapanış kaydı sonradan değişmez. ` +
      'Yanlışlığı not alıp düzeltmeyi muhasebecinizle birlikte yapın.', { kod: 'kasa_kapali' });
  }
  // Kapatılmamış günün nakdi sonraki kapanışa eklenmişse o gün de kapanmış sayılır
  const devredilen = require('./routes/kasaKapanislari').devredildigiKapanis(satirlar[0].sube_id, gun);
  if (devredilen) {
    return hata(409, `${gunMetni(gun)} gününün nakdi ${gunMetni(devredilen)} kapanışına devredildi; tahsilat geri alınamaz. Kapanış kaydı sonradan değişmez. ` +
      'Yanlışlığı not alıp düzeltmeyi muhasebecinizle birlikte yapın.', { kod: 'kasa_kapali' });
  }
  return null;
}

function geriAl(req) {
  const secili = db.prepare("SELECT * FROM cari_hareketler WHERE id = ? AND tip = 'tahsilat'").get(req.params.id);
  if (!subeErisimi(req, secili)) return hata(404, 'Tahsilat bulunamadı');
  if (!secili.odeme_tipi && secili.aciklama?.startsWith(ACILIS_DUZELTME_ONEKI)) {
    return hata(409, 'Bu satır açılış borcu düzeltmesidir, alınmış para değildir. Yanlışsa hesap penceresinde "Açılış borcunu düzelt" ile doğru tutarı yazın.', { kod: 'acilis_duzeltme' });
  }
  // Ödeme türü olmayan satır veri taşımadan gelen devir alacağıdır, kasada alınmış tahsilat değildir
  if (!secili.odeme_tipi) return hata(409, 'Bu satır eski programdan taşınan devir bakiyesidir; tahsilat gibi geri alınamaz.', { kod: 'devir' });
  if (secili.odeme_tipi === CEK_ODEMESI) return hata(409, 'Bu satır çek/senet kaydından geldi. Karşılıksız ya da iade işlemini Çek / Senet ekranından yapın; borç kendiliğinden yeniden açılır.', { kod: 'cek_senet' });
  const satirlar = db.prepare(
    `SELECT c.*, ${sqlYerelGun('c.tarih')} AS gun, m.anonimlestirme_tarihi, t.id AS ters_id
     FROM cari_hareketler c JOIN musteriler m ON m.id = c.musteri_id LEFT JOIN cari_hareketler t ON t.ters_hareket_id = c.id
     WHERE c.id = ? OR c.toplu_tahsilat_no = ? ORDER BY c.id`
  ).all(secili.id, secili.toplu_tahsilat_no);
  const { gun } = satirlar[0];
  const red = engel(satirlar, gun);
  if (red) return red;

  const neden = typeof req.body.neden === 'string' ? req.body.neden.trim() : '';
  const zaman = yerelSimdi().toISOString().slice(0, 16).replace('T', ' ');
  const ekle = db.prepare(
    `INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, odeme_tipi, aciklama, kullanici_id, tarih, ters_hareket_id)
     VALUES (?, ?, 'borc', ?, ?, ?, ?, ?, ?)`
  );
  const tersler = satirlar.map((s) => ({
    id: Number(ekle.run(s.musteri_id, s.sube_id, s.tutar, s.odeme_tipi,
      `Tahsilat geri alındı (${gunMetni(zaman.slice(0, 10))} ${zaman.slice(11)})${neden ? ': ' + neden : ''}`,
      req.user.id, s.tarih, s.id).lastInsertRowid),
    ters_hareket_id: s.id, tutar: s.tutar
  }));
  let banka = BM.kopuklariCoz(secili.sube_id);
  if (secili.odeme_tipi === 'kredi_karti') banka += BM.posKopuguCoz(secili.sube_id, gun);
  return {
    status: 201,
    govde: {
      tersler, tutar: satirlar.reduce((t, s) => t + Math.round(s.tutar * 100), 0) / 100,
      odeme_tipi: secili.odeme_tipi, bakiye: musteriBakiyesi(secili.musteri_id), cozulen_banka_eslesmesi: banka
    }
  };
}

// Hesap ekranı için: satırın geri alınıp alınmadığı, düğmenin gösterilip gösterilmeyeceği ve ortak ödemenin toplamı
function satirBilgisi(req, hareketler) {
  const terslenen = new Set(hareketler.map((h) => h.ters_hareket_id).filter(Boolean));
  const yetkili = ['admin', 'eczaci'].includes(req.user.rol);
  const toplu = db.prepare(`SELECT COUNT(*) AS adet, SUM(tutar) AS tutar FROM cari_hareketler WHERE toplu_tahsilat_no = ? AND ${gecerliTahsilat()}`);
  return hareketler.map((h) => {
    if (h.tip !== 'tahsilat') return h;
    const geri_alinabilir = yetkili && Boolean(h.odeme_tipi) && h.odeme_tipi !== CEK_ODEMESI && !terslenen.has(h.id) && subeErisimi(req, h);
    const t = geri_alinabilir && h.toplu_tahsilat_no ? toplu.get(h.toplu_tahsilat_no) : null;
    return { ...h, geri_alindi: terslenen.has(h.id), geri_alinabilir, toplu: t && t.adet > 1 ? { adet: t.adet, tutar: Math.round(t.tutar * 100) / 100 } : null };
  });
}

module.exports = { geriAl, satirBilgisi };
