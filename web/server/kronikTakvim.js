const { yerelGun, sqlYerelGun } = require('./zaman');
const GUN_MS = 86400000;
const gunEkle = (gun, adet) => {
  const tarih = new Date(Date.parse(gun + 'T00:00:00Z') + adet * GUN_MS);
  if (!Number.isFinite(tarih.getTime())) return null;
  const sonuc = tarih.toISOString().split('T')[0];
  return /^\d{4}-\d{2}-\d{2}$/.test(sonuc) ? sonuc : null;
};

// Yalnız açıkça kaydedilmiş birim sayıları kullanılır; ilaç adından doz çıkarılmaz.
function sureHesapla({ gunluk_birim, kutu_birim, kutu_gun, adet, alim_sayisi, ilk_alim, son_alim }) {
  if (gunluk_birim > 0 && kutu_birim > 0) return { gun: Math.ceil(adet * kutu_birim / gunluk_birim), yontem: 'doz' };
  if (kutu_gun > 0) return { gun: adet * kutu_gun, yontem: 'kutu günü' };
  if (alim_sayisi >= 3) {
    const gun = Math.round((Date.parse(son_alim) - Date.parse(ilk_alim)) / GUN_MS / (alim_sayisi - 1));
    if (gun > 0) return { gun, yontem: 'alış aralığından tahmin' };
  }
  return null;
}

// bitisTahminleri'nin takvim okuması: geçmiş taraması yalnız ağır okuma işçisinde çağrılır.
function tahminler(baglanti, subeId, filtre) {
  if (!Number.isSafeInteger(subeId) || subeId <= 0) return [];
  const bugun = filtre.bugun || yerelGun();
  const p = [subeId];
  const ek = [];
  if (filtre.musteriId) { ek.push('sa.musteri_id = ?'); p.push(filtre.musteriId); }
  if (filtre.ilacId) { ek.push('sk.ilac_id = ?'); p.push(filtre.ilacId); }
  // Tam iade edilmiş alışlar aralığa katılmaz. İptal edilen satış mevcut akışta iade edilir.
  // Aynı günün kalemleri tek alış sayılır; kısmi iadede yalnız net kutu kullanılır.
  const satirlar = baglanti.prepare(`
    WITH kalemler AS MATERIALIZED (
      SELECT sa.musteri_id, sk.ilac_id, sk.id, sk.adet, ${sqlYerelGun('sa.tarih')} AS gun
      FROM satislar sa JOIN satis_kalemleri sk ON sk.satis_id = sa.id
      JOIN ilaclar i ON i.id = sk.ilac_id AND i.urun_tipi = 'ilac'
      WHERE sa.sube_id = ? AND sa.musteri_id IS NOT NULL ${ek.length ? 'AND ' + ek.join(' AND ') : ''}
    ), iadeler_net AS (
      SELECT ik.satis_kalem_id, SUM(ik.adet) AS adet
      FROM iade_kalemleri ik JOIN kalemler k ON k.id = ik.satis_kalem_id
      JOIN iadeler ia ON ia.id = ik.iade_id AND ia.sube_id = ?
      GROUP BY ik.satis_kalem_id
    ), gunler AS (
      SELECT k.musteri_id, k.ilac_id, k.gun, SUM(MAX(0, k.adet - COALESCE(ia.adet, 0))) AS net_adet
      FROM kalemler k LEFT JOIN iadeler_net ia ON ia.satis_kalem_id = k.id
      GROUP BY k.musteri_id, k.ilac_id, k.gun HAVING net_adet > 0
    ), gecmis AS (
      SELECT *, COUNT(*) OVER w AS alim_sayisi, MIN(gun) OVER w AS ilk_alim,
        MAX(gun) OVER w AS son_alim
      FROM gunler WINDOW w AS (PARTITION BY musteri_id, ilac_id)
    )
    SELECT g.*, g.net_adet AS adet, m.ad_soyad, m.telefon, m.email, m.ileti_izni, i.ad AS ilac_adi, i.kutu_gun,
      COALESCE(s.stok, 0) AS stok, t.gunluk_birim, t.kutu_birim, t.erteleme_tarihi, t.birakildi
    FROM gecmis g JOIN musteriler m ON m.id = g.musteri_id JOIN ilaclar i ON i.id = g.ilac_id
    LEFT JOIN ilac_stok s ON s.ilac_id = g.ilac_id AND s.sube_id = ?
    LEFT JOIN ilac_takipleri t ON t.musteri_id = g.musteri_id AND t.ilac_id = g.ilac_id AND t.sube_id = ?
    WHERE g.gun = g.son_alim AND m.anonimlestirme_tarihi IS NULL
  `).all(...p, subeId, subeId, subeId);
  const raporlar = baglanti.prepare('SELECT musteri_id, ilac, MAX(bitis) AS bitis FROM hasta_raporlari WHERE sube_id = ? GROUP BY musteri_id, ilac').all(subeId);
  const raporMap = new Map(raporlar.map((r) => [`${r.musteri_id}:${String(r.ilac || '').trim().toLocaleLowerCase('tr-TR')}`, r.bitis]));
  const hatirlatmalar = baglanti.prepare('SELECT musteri_id, ilac_id, bitis_tarihi, tarih FROM ilac_hatirlatmalari WHERE sube_id = ?').all(subeId);
  const hatMap = new Map(hatirlatmalar.map((r) => [`${r.musteri_id}:${r.ilac_id}:${r.bitis_tarihi}`, r.tarih]));
  return satirlar.flatMap((r) => {
    if (!filtre.durumDahil && (r.birakildi || r.erteleme_tarihi > bugun)) return [];
    const sure = sureHesapla(r);
    if (!sure) return [];
    const bitis = gunEkle(r.son_alim, sure.gun);
    if (!bitis) return [];
    return [{ ...r, ileti_izni: Boolean(r.ileti_izni), bitis_tarihi: bitis, tahmin_yontemi: sure.yontem,
      kalan_gun: Math.round((Date.parse(bitis) - Date.parse(bugun)) / GUN_MS),
      rapor_bitisi: raporMap.get(`${r.musteri_id}:${r.ilac_adi.trim().toLocaleLowerCase('tr-TR')}`) || null,
      hatirlatildi: hatMap.get(`${r.musteri_id}:${r.ilac_id}:${bitis}`) || null }];
  }).sort((a, b) => a.bitis_tarihi.localeCompare(b.bitis_tarihi) || a.musteri_id - b.musteri_id || a.ilac_id - b.ilac_id);
}

function ozetle(liste, bugun, hatirlatilanlar = []) {
  const hafta = liste.filter((r) => r.kalan_gun >= 0 && r.kalan_gun < 7);
  const ayBasi = bugun.slice(0, 7) + '-01';
  const oncekiAyBasi = gunEkle(ayBasi, -1).slice(0, 7) + '-01';
  return {
    bu_hafta_hasta: new Set(hafta.map((r) => r.musteri_id)).size,
    bu_hafta_ilac: hafta.length,
    stokta_olmayan: new Set(liste.filter((r) => r.stok <= 0).map((r) => r.ilac_id)).size,
    bugun_hatirlatilan: new Set(hatirlatilanlar.map((r) => r.musteri_id)).size,
    gecen_ay_gelmeyen: new Set(liste.filter((r) => r.kalan_gun < -7 && r.bitis_tarihi >= oncekiAyBasi && r.bitis_tarihi < ayBasi).map((r) => r.musteri_id)).size
  };
}

function takvim(baglanti, { subeId, bugun = yerelGun(), kapsam = 'duzenli' }) {
  const tahminler = require('./adayListeleri').bitisTahminleri(baglanti, subeId, { takvim: true, bugun });
  const liste = kapsam === 'tumu' ? tahminler : tahminler.filter((r) => r.alim_sayisi >= 2 || (r.gunluk_birim > 0 && r.kutu_birim > 0));
  const takipler = new Set(liste.map((r) => `${r.musteri_id}:${r.ilac_id}`));
  const hatirlatilanlar = baglanti.prepare(`SELECT musteri_id, ilac_id FROM ilac_hatirlatmalari WHERE sube_id = ? AND ${sqlYerelGun('tarih')} = ?`).all(subeId, bugun)
    .filter((r) => takipler.has(`${r.musteri_id}:${r.ilac_id}`));
  const gunler = Array.from({ length: 7 }, (_, i) => {
    const tarih = gunEkle(bugun, i);
    const satirlar = liste.filter((r) => r.bitis_tarihi === tarih);
    return { tarih, ilac: satirlar.length, stoksuz: satirlar.filter((r) => r.stok <= 0).length };
  });
  return { bugun, kapsam: kapsam === 'tumu' ? 'tumu' : 'duzenli', ozet: ozetle(liste, bugun, hatirlatilanlar), gunler, liste: liste.map((r) => ({ ...r, gelmedi: r.kalan_gun < -7 })) };
}

module.exports = { tahminler, takvim, sureHesapla, ozetle, gunEkle };
