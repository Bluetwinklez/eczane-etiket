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
// Eczaci bir recetenin grubunu SGK Alacaklari ekraninda elle sectiyse (sgk_recete_gruplari) o secim gecerlidir.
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

// Elle secilen gruplar: recete_no -> grup kodu
function grupSecimleri(subeId) {
  return new Map(db.prepare('SELECT recete_no, grup FROM sgk_recete_gruplari WHERE sube_id = ?').all(subeId).map((r) => [r.recete_no, r.grup]));
}

// bas / bit: yerel takvim gunu (YYYY-AA-GG). Donus: { A, B, C, toplam, medula } (hic C secilmediyse C null)
// A, B, C disinda elle grup secilmisse `diger: [{ kod, ad, adet, tutar }]` de doner.
// ayrinti verilirse (Map) her satışın otomatik grubu da yazılır: satis_id -> 'A' | 'B'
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
  const secimler = grupSecimleri(subeId);
  const digerleri = new Map();
  const bos = () => ({ adet: 0, tutar: 0 });

  for (const s of satislar) {
    const tutar = s.medula_id != null && Number.isFinite(s.medula_toplam) ? s.medula_toplam : Math.max(0, (Number(s.toplam_tutar) || 0) - s.iade_tutari);
    const grup = raporluMu(s, kalemSorgu.all(s.id), kontrolRaporlu, raporlar) ? 'A' : 'B';
    ayrinti?.set(s.id, grup);
    const secilen = secimler.get(s.recete_no) ?? grup;
    let kutu;
    if (['A', 'B', 'C'].includes(secilen)) kutu = sonuc[secilen] ??= bos();
    else if (!(kutu = digerleri.get(secilen))) digerleri.set(secilen, (kutu = bos()));
    kutu.adet += 1;
    kutu.tutar += tutar;
    sonuc.toplam.adet += 1;
    sonuc.toplam.tutar += tutar;
    if (s.medula_id != null) sonuc.medula += 1;
  }
  if (digerleri.size) {
    const adlar = new Map(require('./sgkAlacak').ayarGetir(subeId).gruplar.map((g) => [g.kod, g.ad]));
    sonuc.diger = [...digerleri].map(([kod, k]) => ({ kod, ad: adlar.get(kod) || kod, ...k }));
  }
  for (const g of [sonuc.A, sonuc.B, sonuc.C, ...(sonuc.diger || []), sonuc.toplam]) if (g) g.tutar = Math.round(g.tutar * 100) / 100;
  return sonuc;
}

// KVKK anonimleştirmesi hasta raporlarını silmeden önce, aynı işlem içinde çağırır: yalnız rapor yüzünden A olan
// reçetelerin grubu her şubede saklanır ki dönem toplamları B'ye kaymasın. Elle seçime dokunulmaz; sağlık bilgisi yazılmaz.
function raporGruplariniSakla(musteriId) {
  const raporlar = db.prepare('SELECT musteri_id, ilac, baslangic, bitis FROM hasta_raporlari WHERE musteri_id = ?').all(musteriId);
  if (!raporlar.length) return;
  const satislar = db
    .prepare(
      `SELECT sa.id, sa.sube_id, sa.recete_no, sa.musteri_id, ${sqlYerelGun('sa.tarih')} AS gun FROM satislar sa
        WHERE sa.musteri_id = ? AND ${iptalsizSatis('sa')} AND sa.recete_no IS NOT NULL AND TRIM(sa.recete_no) <> ''
          AND NOT EXISTS (SELECT 1 FROM recete_kontrolleri k WHERE k.sube_id = sa.sube_id AND k.recete_no = sa.recete_no
            AND json_valid(k.rapor) AND json_extract(k.rapor, '$.var') = 1)`
    )
    .all(musteriId);
  const kalemSorgu = db.prepare('SELECT ilac_adi FROM satis_kalemleri WHERE satis_id = ?');
  const yaz = db.prepare("INSERT INTO sgk_recete_gruplari (sube_id, recete_no, grup) VALUES (?, ?, 'A') ON CONFLICT(sube_id, recete_no) DO NOTHING");
  const kontrolRaporlu = new Set();
  for (const s of satislar) {
    if (raporluMu(s, kalemSorgu.all(s.id), kontrolRaporlu, raporlar)) yaz.run(s.sube_id, s.recete_no);
  }
}

module.exports = { sgkGruplari, grupSecimleri, raporGruplariniSakla };
