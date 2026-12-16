const { sqlSaatFarki, yerelSimdi, yerelGunUtcBaslangic, yerelGunUtcAraligi } = require('./zaman');

function panelOzeti(baglanti, { subeId }) {
  const fark = sqlSaatFarki();
  const simdi = yerelSimdi();
  const gunOnce = (n) => {
    const d = new Date(simdi.getTime());
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  };

  const gun13Bas = yerelGunUtcBaslangic(gunOnce(13));
  const gunlukSatirlar = baglanti
    .prepare(
      `SELECT date(tarih, ?) AS gun, SUM(toplam_tutar) AS toplam, COUNT(*) AS adet
       FROM satislar WHERE sube_id = ? AND tarih >= ? GROUP BY gun`
    )
    .all(fark, subeId, gun13Bas);
  const gunHaritasi = Object.fromEntries(gunlukSatirlar.map((r) => [r.gun, r]));
  const gunluk = [];
  for (let i = 13; i >= 0; i--) {
    const gun = gunOnce(i);
    const r = gunHaritasi[gun];
    gunluk.push({ gun, toplam: r ? Math.round(r.toplam * 100) / 100 : 0, adet: r ? r.adet : 0 });
  }

  // Kategori karsilastirmasi: son 30 gun / onceki 30 gun (yarim ay ile tam ayi kiyaslamamak icin)
  const son30Bas = yerelGunUtcBaslangic(gunOnce(29));
  const onceki30Bas = yerelGunUtcBaslangic(gunOnce(59));
  // Şube ve tarih diziniyle satışları daralt, ardından satış diziniyle kalemleri bul.
  const kategoriSatirlari = baglanti
    .prepare(
      `SELECT COALESCE(NULLIF(TRIM(i.kategori), ''), 'Diğer') AS kategori,
              SUM(CASE WHEN sa.tarih >= ? THEN sk.ara_toplam ELSE 0 END) AS son_30,
              SUM(CASE WHEN sa.tarih < ? THEN sk.ara_toplam ELSE 0 END) AS onceki_30
       FROM satislar sa
       CROSS JOIN satis_kalemleri sk ON sk.satis_id = sa.id
       JOIN ilaclar i ON i.id = sk.ilac_id
       WHERE sa.sube_id = ? AND sa.tarih >= ?
       GROUP BY 1 ORDER BY son_30 DESC, onceki_30 DESC`
    )
    .all(son30Bas, son30Bas, subeId, onceki30Bas);
  // Radar okunakli kalsin diye en fazla 6 eksen: ilk 5 kategori + "Diğer"
  let kategoriler = kategoriSatirlari;
  if (kategoriSatirlari.length > 6) {
    const kalan = kategoriSatirlari.slice(5);
    kategoriler = kategoriSatirlari.slice(0, 5).concat({
      kategori: 'Diğer',
      son_30: kalan.reduce((t, r) => t + r.son_30, 0),
      onceki_30: kalan.reduce((t, r) => t + r.onceki_30, 0)
    });
  }
  kategoriler = kategoriler.map((k) => ({
    kategori: k.kategori,
    son_30: Math.round(k.son_30 * 100) / 100,
    onceki_30: Math.round(k.onceki_30 * 100) / 100
  }));

  const sonSatislar = baglanti
    .prepare(
      `SELECT sa.id, sa.tarih, sa.toplam_tutar, sa.odeme_tipi, m.ad_soyad AS musteri_adi,
              (SELECT COUNT(*) FROM satis_kalemleri WHERE satis_id = sa.id) AS kalem_sayisi,
              (SELECT ilac_adi FROM satis_kalemleri WHERE satis_id = sa.id ORDER BY id LIMIT 1) AS ilk_urun
       FROM satislar sa LEFT JOIN musteriler m ON m.id = sa.musteri_id
       WHERE sa.sube_id = ? ORDER BY sa.tarih DESC, sa.id DESC LIMIT 6`
    )
    .all(subeId);

  // Gosterge paneli: bugunun saatlik cirosu (yerel saat), son 12 ay ve son 7 gunun en cok satani
  const { bas: bugunBas, bit: bugunBit } = yerelGunUtcAraligi(gunOnce(0));
  const saatHaritasi = Object.fromEntries(
    baglanti
      .prepare(
        `SELECT CAST(strftime('%H', tarih, ?) AS INTEGER) AS saat, SUM(toplam_tutar) AS toplam, COUNT(*) AS adet
         FROM satislar WHERE sube_id = ? AND tarih >= ? AND tarih < ? GROUP BY saat`
      )
      .all(fark, subeId, bugunBas, bugunBit)
      .map((r) => [r.saat, r])
  );
  const saatlik = [];
  for (let saat = 8; saat <= 22; saat++) {
    const r = saatHaritasi[saat];
    saatlik.push({ saat, toplam: r ? Math.round(r.toplam * 100) / 100 : 0, adet: r ? r.adet : 0 });
  }

  const aySorgu = baglanti.prepare(
    'SELECT COALESCE(SUM(toplam_tutar), 0) AS toplam, COUNT(*) AS adet FROM satislar WHERE sube_id = ? AND tarih >= ? AND tarih < ?'
  );
  const aylik = [];
  for (let i = 11; i >= 0; i--) {
    const basGun = new Date(Date.UTC(simdi.getUTCFullYear(), simdi.getUTCMonth() - i, 1)).toISOString().slice(0, 10);
    const bitGun = new Date(Date.UTC(simdi.getUTCFullYear(), simdi.getUTCMonth() - i + 1, 1)).toISOString().slice(0, 10);
    const r = aySorgu.get(subeId, yerelGunUtcBaslangic(basGun), yerelGunUtcBaslangic(bitGun));
    aylik.push({ ay: basGun.slice(0, 7), toplam: Math.round(r.toplam * 100) / 100, adet: r.adet });
  }

  const yildizBas = yerelGunUtcBaslangic(gunOnce(6));
  const yildiz =
    baglanti
      .prepare(
        `SELECT sk.ilac_id, MAX(sk.ilac_adi) AS ad, i.kategori, SUM(sk.adet) AS adet, ROUND(SUM(sk.ara_toplam), 2) AS ciro
         FROM satislar sa CROSS JOIN satis_kalemleri sk ON sk.satis_id = sa.id LEFT JOIN ilaclar i ON i.id = sk.ilac_id
         WHERE sa.sube_id = ? AND sa.tarih >= ? GROUP BY sk.ilac_id ORDER BY adet DESC, ciro DESC LIMIT 1`
      )
      .get(subeId, yildizBas) || null;

  return { gunluk, kategoriler, son_satislar: sonSatislar, saatlik, aylik, yildiz };
}

module.exports = panelOzeti;
