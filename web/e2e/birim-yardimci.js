// Birim sütunu olmayan sentetik alış faturası (masaüstü ve telefon testleri ortak kullanır)
const ekle = (db, sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
const gtin = (ilk12) => ilk12 + ((10 - ([...ilk12].reduce((t, r, i) => t + Number(r) * (i % 2 ? 3 : 1), 0) % 10)) % 10);

function faturaEkle(db, no, durum = 'okundu') {
  const barkod = gtin(`86901${no.replace(/\D/g, '').padStart(7, '0')}`);
  const urun = ekle(db, 'INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 110, 150)', `Birim ${no}`, barkod);
  if (!db.prepare("SELECT 1 FROM tedarikciler WHERE vergi_no = '7700000102'").get()) ekle(db, "INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Birimsiz Depo', '7700000102')");
  const id = ekle(db, `INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'xml', ?, 'Birimsiz Depo', '7700000102', ?, date('now', '+3 hours'), 'TRY', 300, 30, 330)`, durum, no);
  ekle(db, `INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, ilac_id, miktar, birim, birim_fiyat, psf, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, ?, ?, ?, 3, NULL, 100, 150, 300, 10, 30)`, id, `Birim ${no}`, barkod, urun);
  return { id, urun };
}
const durumu = (db, { id, urun }) => ({
  durum: db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum,
  birim: db.prepare('SELECT birim FROM fatura_kalemleri WHERE fatura_id = ?').get(id).birim,
  stok: db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok || 0
});
module.exports = { faturaEkle, durumu };
