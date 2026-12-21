const { stokKiyasla } = require('./itsStokKiyas');

// Bu modül yalnız SELECT yapar; ağır okuma işçisinin salt okunur bağlantısıyla çalışır.
function olasiNedenler(db, subeId) {
  const sonuc = new Map();
  const ekle = (sql, params, neden, link) => {
    for (const { ilac_id } of db.prepare(sql).iterate(...params)) {
      if (!sonuc.has(ilac_id)) sonuc.set(ilac_id, { neden, link });
    }
  };
  // Bildirim sayısı, kutu sayısından azsa kısmi bildirimi de yakala. Medula satışları hariç.
  ekle(`SELECT k.ilac_id FROM satislar s JOIN satis_kalemleri k ON k.satis_id = s.id
    JOIN ilaclar i ON i.id = k.ilac_id
    WHERE s.sube_id = ? AND s.sgk_recete = 0
    AND k.adet - COALESCE((SELECT SUM(ik.adet) FROM iade_kalemleri ik JOIN iadeler ia ON ia.id = ik.iade_id
      WHERE ia.sube_id = s.sube_id AND ik.satis_kalem_id = k.id), 0) >
      (SELECT COUNT(*) FROM its_bildirimleri b WHERE b.sube_id = s.sube_id AND b.satis_id = s.id
       AND ltrim(b.gtin, '0') = ltrim(i.barkod, '0') AND b.tip = 'satis' AND b.durum = 'gonderildi'
       AND b.deneme_kaydi = 0 AND b.belirsiz = 0)
    GROUP BY k.ilac_id`, [subeId], 'Satış var ama satış bildirimi yok/başarısız', '#kamu-baglanti');
  ekle(`SELECT k.ilac_id FROM mal_kabulleri m JOIN mal_kabul_kalemleri k ON k.mal_kabul_id = m.id
    WHERE m.sube_id = ? AND m.geri_alma_tarihi IS NULL AND k.adet + k.mf >
      (SELECT COUNT(*) FROM karekod_hareketleri h JOIN its_bildirimleri b ON b.karekod_hareket_id = h.id
       AND b.sube_id = h.sube_id WHERE h.sube_id = m.sube_id AND h.mal_kabul_kalem_id = k.id
       AND b.tip = 'alim' AND b.durum = 'gonderildi' AND b.deneme_kaydi = 0 AND b.belirsiz = 0)
    GROUP BY k.ilac_id`, [subeId], 'Mal kabul var ama alım bildirimi yok', '#mal-kabul');
  ekle('SELECT DISTINCT ilac_id FROM emanetler WHERE sube_id = ?', [subeId], 'Emanet kaydı var', '#emanetler');
  ekle(`SELECT DISTINCT k.ilac_id FROM transferler t JOIN transfer_kalemleri k ON k.transfer_id = t.id
    WHERE (t.kaynak_sube_id = ? OR t.hedef_sube_id = ?) AND t.durum != 'iptal'`, [subeId, subeId], 'Transfer kaydı var', '#transferler');
  ekle(`SELECT DISTINCT k.ilac_id FROM iadeler i JOIN iade_kalemleri k ON k.iade_id = i.id
    WHERE i.sube_id = ?`, [subeId], 'İade kaydı var', '#iadeler');
  return sonuc;
}

function sabahKiyasla(db, { subeId, gun }) {
  const ayar = db.prepare('SELECT liste, liste_tarihi FROM its_sabah_ayar WHERE sube_id = ?').get(subeId);
  if (!ayar?.liste) throw new Error('Kaydedilmiş İTS stok listesi yok. Stok eşitleme sekmesinden liste kaydedin.');
  const toplam = new Map(JSON.parse(ayar.liste));
  const kiyas = stokKiyasla(db, subeId, { toplam, gecersiz: 0 });
  const onceki = db.prepare("SELECT id FROM its_sabah_kosular WHERE sube_id = ? AND durum = 'tamam' ORDER BY id DESC LIMIT 1").get(subeId);
  const eski = new Map(onceki ? db.prepare("SELECT * FROM its_sabah_farklar WHERE sube_id = ? AND kosu_id = ? AND durum != 'kapandi'")
    .all(subeId, onceki.id).map((s) => [s.gtin, s]) : []);
  const nedenler = olasiNedenler(db, subeId);
  const satirlar = [];
  const yas = (ilk) => Math.max(0, Math.round((Date.parse(gun) - Date.parse(ilk)) / 86400000));
  for (const s of kiyas.satirlar) {
    if (s.fark === 0) continue;
    const e = eski.get(s.gtin);
    const ilk = e?.ilk_gun || gun;
    satirlar.push({ ...s, kontrollu: ['kirmizi', 'yesil'].includes(s.recete_turu) ? 1 : 0,
      durum: e ? 'devam' : 'yeni', ilk_gun: ilk, yas: yas(ilk),
      ...(nedenler.get(s.ilac_id) || { neden: 'Neden bulunamadı', link: '#its?sekme=esitleme' }) });
    eski.delete(s.gtin);
  }
  const guncel = new Map(kiyas.satirlar.map((s) => [s.gtin, s]));
  for (const e of eski.values()) {
    // Kapanan satırın miktarları da bu kontrolün anlık görüntüsünden gelir.
    const s = guncel.get(e.gtin);
    satirlar.push({ ...e, its_adet: s?.its_adet ?? 0, sistem_adet: s?.sistem_adet ?? 0, fark: 0,
      durum: 'kapandi', yas: yas(e.ilk_gun) });
  }
  return { satirlar, toplam: kiyas.ozet.toplam, liste_tarihi: ayar.liste_tarihi };
}

module.exports = { sabahKiyasla, olasiNedenler };
