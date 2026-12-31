// Elle hesap: 622,00 borcun 200,00'ü ödendi (kalan 422,00); 300,00 TL ve 622,00 EUR belge henüz borca işlenmedi.
// Kalan toplam: 422 + 300 = 722,00 TL; ayrıca 622,00 EUR.
module.exports = (db) => {
  const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  const fatura = (no, toplam, para, hareket = null) => {
    const id = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam, tedarikci_hareket_id)
      VALUES (1, 'elle', 'okundu', 'Kalan Deposu', ?, date('now', 'localtime'), ?, ?, 0, ?, ?)`, no, para, toplam, toplam, hareket);
    ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
      VALUES (?, 1, 'DENEME URUN', 1, 'KUTU', ?, ?, 0, 0)`, id, toplam, toplam);
    return id;
  };
  const ted = ekle("INSERT INTO tedarikciler (firma_adi) VALUES ('Kalan Deposu')");
  const borc = ekle("INSERT INTO tedarikci_hareketleri (sube_id, tedarikci_id, tip, tutar, belge_no, belge_tarihi) VALUES (1, ?, 'fatura', 622, 'KLN-1', date('now', 'localtime'))", ted);
  ekle("INSERT INTO tedarikci_hareketleri (sube_id, tedarikci_id, tip, tutar, tahsis_verisi) VALUES (1, ?, 'odeme', 200, ?)", ted,
    JSON.stringify([{ fatura_hareket_id: borc, tutar_kurus: 20000 }]));
  return { odenen: fatura('KLN-1', 622, 'TRY', borc), bekleyen: fatura('KLN-2', 300, 'TRY'), avro: fatura('KLN-3', 622, 'EUR') };
};
