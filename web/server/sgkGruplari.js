// SGK recete gruplari (A / B / C): eczanenin SGK'ya donem sonunda ayri ayri faturaladigi recete gruplari.
//
// Kural (SGK - Turk Eczacilari Birligi protokolu 3.7 ve SGK "saglik hizmeti sunucularinin faturalarinin
// incelenmesine" iliskin usul; eczaci odalarinin fatura teslim duyurulari):
//  - A grubu: yatan hasta (gunubirlik tedavi dahil) receteleri ve saglik raporuna dayanan ilac iceren receteler.
//  - C grubu: mevzuata gore ayri faturalanan receteler (kan urunleri, sirali dagitim, Medula'da ayri fatura edilenler).
//  - B grubu: A ve C disinda kalan, raporlu ilac icermeyen ayaktan hasta receteleri.
//
// DOGRULANMADI: kural kamuya acik kaynaklardan yazildi; eczaci kendi Medula fatura dokumuyle karsilastirmali.
// Sistemde yatan hasta, kan urunu ve sirali dagitim bilgisi tutulmaz: bu yuzden C grubu ayirt edilemez (null doner)
// ve bunlar B'ye duser. Raporlu bilgisi iki kayittan gelir: Recete Kontrol kaydindaki "rapor var" isareti ve
// musterinin Hasta Takibi'ndeki suresi icinde olan, adi satilan ilaclardan biriyle eslesen raporu.
// Sonuc "kayitlara gore"dir; Medula'nin fatura dokumu degildir.
const { iptalsizSatis } = require('./satisIptali');
const { db } = require('./db');
const { sqlYerelGun } = require('./zaman');

const katla = (s) => String(s || '').toLocaleLowerCase('tr-TR').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i');
const ilkKelime = (s) => katla(s).split(/[^a-z0-9]+/).find((k) => k.length >= 3) || '';

function raporluMu(satis, kalemler, kontrolRaporlu, raporlar) {
  if (satis.recete_no && kontrolRaporlu.has(satis.recete_no)) return true;
  if (!satis.musteri_id) return false;
  const gun = satis.gun;
  const adlar = kalemler.map((k) => katla(k.ilac_adi));
  return raporlar.some((r) => {
    if (r.musteri_id !== satis.musteri_id) return false;
    if ((r.baslangic && r.baslangic > gun) || (r.bitis && r.bitis < gun)) return false;
    const anahtar = ilkKelime(r.ilac);
    return anahtar ? adlar.some((a) => a.includes(anahtar)) : false;
  });
}

// bas / bit: yerel takvim gunu (YYYY-AA-GG). Donus: { A, B, C, toplam, medula } (C ayirt edilemedigi icin null)
// ayrinti verilirse (Map) her satışın grubu da yazılır: satis_id -> 'A' | 'B'
function sgkGruplari(subeId, bas, bit, ayrinti = null) {
  const gunIfadesi = sqlYerelGun('sa.tarih');
  const satislar = db
    .prepare(
      `SELECT sa.id, sa.recete_no, sa.musteri_id, sa.toplam_tutar, ${gunIfadesi} AS gun,
              m.id AS medula_id, m.toplam AS medula_toplam,
              (SELECT COALESCE(SUM(i.toplam_tutar), 0) FROM iadeler i WHERE i.satis_id = sa.id AND i.satis_iptali = 0) AS iade_tutari
         FROM satislar sa
         LEFT JOIN medula_receteler m ON m.satis_id = sa.id AND m.silindi = 0
        WHERE sa.sube_id = ? AND ${iptalsizSatis('sa')} AND sa.recete_no IS NOT NULL AND TRIM(sa.recete_no) <> ''
          AND ${gunIfadesi} BETWEEN ? AND ?
          AND (SELECT COALESCE(SUM(ik.adet), 0) FROM iade_kalemleri ik JOIN iadeler i ON i.id = ik.iade_id WHERE i.satis_id = sa.id)
            < (SELECT COALESCE(SUM(sk.adet), 1) FROM satis_kalemleri sk WHERE sk.satis_id = sa.id)`
    )
    .all(subeId, bas, bit);
  const sonuc = { A: { adet: 0, tutar: 0 }, B: { adet: 0, tutar: 0 }, C: null, toplam: { adet: 0, tutar: 0 }, medula: 0 };
  if (!satislar.length) return sonuc;

  const receteNolari = [...new Set(satislar.map((s) => s.recete_no))];
  const kontrolRaporlu = new Set(
    db
      .prepare(
        `SELECT recete_no FROM recete_kontrolleri
          WHERE sube_id = ? AND recete_no IN (${receteNolari.map(() => '?').join(',')})
            AND json_valid(rapor) AND json_extract(rapor, '$.var') = 1`
      )
      .all(subeId, ...receteNolari)
      .map((r) => r.recete_no)
  );
  const musteriler = [...new Set(satislar.map((s) => s.musteri_id).filter(Boolean))];
  const raporlar = musteriler.length
    ? db
        .prepare(`SELECT musteri_id, ilac, baslangic, bitis FROM hasta_raporlari WHERE musteri_id IN (${musteriler.map(() => '?').join(',')})`)
        .all(...musteriler)
    : [];
  const kalemSorgu = db.prepare('SELECT ilac_adi FROM satis_kalemleri WHERE satis_id = ?');

  for (const s of satislar) {
    const tutar = s.medula_id != null && Number.isFinite(s.medula_toplam) ? s.medula_toplam : Math.max(0, (Number(s.toplam_tutar) || 0) - s.iade_tutari);
    const grup = raporluMu(s, kalemSorgu.all(s.id), kontrolRaporlu, raporlar) ? 'A' : 'B';
    ayrinti?.set(s.id, grup);
    sonuc[grup].adet += 1;
    sonuc[grup].tutar += tutar;
    sonuc.toplam.adet += 1;
    sonuc.toplam.tutar += tutar;
    if (s.medula_id != null) sonuc.medula += 1;
  }
  for (const g of [sonuc.A, sonuc.B, sonuc.toplam]) g.tutar = Math.round(g.tutar * 100) / 100;
  return sonuc;
}

module.exports = { sgkGruplari };
