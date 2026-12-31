const { db, ayarOku } = require('./db');
const { yerelGun } = require('./zaman');
const { raporGruplariniSakla } = require('./sgkGruplari');

const RIZA_KAPSAMLARI = ['saglik', 'iletisim'];
const RIZA_KAYNAKLARI = ['sozlu', 'yazili', 'dijital'];

function rizaHazirla(govde, mevcut = {}) {
  let onceki = [];
  try {
    const sakli = JSON.parse(mevcut.acik_riza_kapsami || '[]');
    if (Array.isArray(sakli)) onceki = sakli;
  } catch {
    // Eski veya bozuk kayitta riza varsayilmaz.
  }
  const degisiklik = Object.hasOwn(govde, 'acik_riza_kapsami');
  const kapsam = degisiklik ? govde.acik_riza_kapsami : onceki;
  if (!Array.isArray(kapsam) || kapsam.length > RIZA_KAPSAMLARI.length || kapsam.some((k) => !RIZA_KAPSAMLARI.includes(k))) {
    return { hata: 'Geçersiz açık rıza kapsamı' };
  }
  const duzenli = RIZA_KAPSAMLARI.filter((k) => kapsam.includes(k));
  const kaynak = kapsam.length ? govde.riza_kaynagi ?? mevcut.riza_kaynagi : null;
  if (kapsam.length && !RIZA_KAYNAKLARI.includes(kaynak)) return { hata: 'Açık rızanın alındığı yöntemi seçin' };
  const ayni = JSON.stringify(duzenli) === JSON.stringify(onceki) && kaynak === mevcut.riza_kaynagi;
  const saglikDegisti = ['saglik_notu', 'gebelik_durumu'].some((alan) =>
    govde[alan] && govde[alan] !== mevcut[alan]
  );
  if (!duzenli.includes('saglik') && saglikDegisti) {
    return { hata: 'Sağlık notu veya gebelik bilgisi eklemek için sağlık verisi açık rızası gerekli.' };
  }
  return {
    kapsam: duzenli.length ? JSON.stringify(duzenli) : null,
    tarih: duzenli.length ? (ayni ? mevcut.acik_riza_tarihi : new Date().toISOString()) : null,
    kaynak
  };
}

const MUSTERI_TABLOLARI = [
  'bildirimler', 'cari_hareketler', 'ilac_hatirlatmalari', 'puan_hareketleri',
  'istekler', 'hasta_raporlari', 'musteri_olcumleri'
];

function musteriVerisi(musteri) {
  const { id, tc_no: tc } = musteri;
  const satislar = db.prepare(
    'SELECT * FROM satislar WHERE musteri_id = ? OR hasta_tc = ? ORDER BY id'
  ).all(id, tc || null);
  const satisSecimi = 'SELECT id FROM satislar WHERE musteri_id = ? OR hasta_tc = ?';
  const tablolar = { musteri, satislar };
  tablolar.gecmis_satislar = require('./gecmisSatis').musteriKayitlari(id);
  tablolar.ilac_takipleri = db.prepare('SELECT * FROM ilac_takipleri WHERE musteri_id = ? ORDER BY sube_id, ilac_id').all(id);
  for (const tablo of MUSTERI_TABLOLARI) {
    tablolar[tablo] = db.prepare(`SELECT * FROM ${tablo} WHERE musteri_id = ? ORDER BY id`).all(id);
  }
  for (const tablo of ['satis_kalemleri', 'satis_odemeleri', 'iadeler', 'e_arsiv_faturalari']) {
    tablolar[tablo] = db.prepare(`SELECT * FROM ${tablo} WHERE satis_id IN (${satisSecimi}) ORDER BY id`).all(id, tc || null);
  }
  // SGK kesintisinde hasta adı tutulmaz; hastanın reçete numarasına yazılan kesinti kopyaya girer
  tablolar.sgk_kesintileri = db.prepare(`SELECT * FROM sgk_kesintileri WHERE recete_no IN (
    SELECT recete_no FROM satislar WHERE (musteri_id = ? OR hasta_tc = ?) AND recete_no IS NOT NULL) ORDER BY id`).all(id, tc || null);
  tablolar.sgk_recete_gruplari = db.prepare(`SELECT * FROM sgk_recete_gruplari WHERE recete_no IN (
    SELECT recete_no FROM satislar WHERE (musteri_id = ? OR hasta_tc = ?) AND recete_no IS NOT NULL) ORDER BY id`).all(id, tc || null);
  // Musteriye bagli cek/senet (taraf adi, belge no, banka, tutar) de kisisel veri kopyasina girer
  tablolar.cek_senetler = db.prepare('SELECT * FROM cek_senetler WHERE musteri_id = ? ORDER BY id').all(id);
  tablolar.bekleyen_sepetler = db.prepare(
    "SELECT id, etiket, veri, tarih FROM bekleyen_sepetler WHERE json_valid(veri) AND CAST(json_extract(veri, '$.musteri_id') AS TEXT) = ?"
  ).all(String(id));
  tablolar.iade_kalemleri = db.prepare(
    `SELECT * FROM iade_kalemleri WHERE iade_id IN
      (SELECT id FROM iadeler WHERE satis_id IN (${satisSecimi})) ORDER BY id`
  ).all(id, tc || null);
  for (const kayit of Object.values(tablolar).flat()) {
    for (const alan of ['alis_fiyati', 'birim_maliyet', 'kullanici_id']) delete kayit[alan];
  }
  return tablolar;
}

function saklamaYili() {
  const sayi = Number(ayarOku('kvkk_saklama_yili') || 0);
  return Number.isInteger(sayi) && sayi >= 0 && sayi <= 100 ? sayi : 0;
}

function saklamaAdaylari(limit = 100) {
  const yil = saklamaYili();
  if (!yil) return [];
  const tarih = yerelGun();
  return db.prepare(
    `WITH etkinlik AS (
       SELECT m.id, m.ad_soyad, MAX(
         date(m.olusturma_tarihi),
         COALESCE(date(m.kvkk_guncelleme), ''),
         COALESCE((SELECT MAX(date(s.tarih)) FROM satislar s WHERE s.musteri_id = m.id), ''),
         COALESCE((SELECT MAX(g.tarih) FROM gecmis_satislar g WHERE g.musteri_id = m.id), ''),
         ${MUSTERI_TABLOLARI.map(t => `COALESCE((SELECT MAX(date(r.tarih)) FROM ${t} r WHERE r.musteri_id = m.id), '')`).join(',\n         ')},
         -- Vadesi gelmemis ya da yeni islem gormus cek/senet de etkinliktir: bu musteri saklama suresi dolmus sayilmaz
         COALESCE((SELECT MAX(MAX(date(c.olusturma), COALESCE(date(c.vade_tarihi), ''), COALESCE(date(c.durum_tarihi), '')))
           FROM cek_senetler c WHERE c.musteri_id = m.id), '')
       ) AS son_islem
       FROM musteriler m WHERE m.anonimlestirme_tarihi IS NULL
     )
     SELECT * FROM etkinlik WHERE son_islem <= date(?, ?)
     ORDER BY son_islem, id LIMIT ?`
  ).all(tarih, `-${yil} years`, limit);
}

// Tekrar gelen istek icin saklanan yanitlarda kisinin bilgisi kalmaz; islem kimligi durur, tekrar gelen istek yine yazilmaz.
function yanitlardanSil(id, kisi) {
  const izler = [kisi.ad_soyad, kisi.tc_no, kisi.telefon, kisi.email].filter((v) => typeof v === 'string' && v.trim().length > 2)
    .map((v) => JSON.stringify(v).slice(1, -1));
  db.prepare(`UPDATE mobil_istekler SET yanit = json_object('id', CASE WHEN json_type(yanit) = 'object' THEN json_extract(yanit, '$.id') END)
    WHERE anahtar NOT LIKE 'fatura:%' AND json_valid(yanit) AND ((json_type(yanit) = 'object' AND json_extract(yanit, '$.musteri_id') = ?)
      ${izler.map(() => 'OR instr(yanit, ?) > 0').join(' ')})`).run(id, ...izler);
}

// Serbest metinde kisi adi gecen yerler degisir; buyuk/kucuk harf Turkce kurala gore karsilastirilir.
function adiDegistir(metin, adlar, yeni) {
  let sonuc = metin;
  for (const ad of adlar) {
    const aranan = String(ad || '').trim().toLocaleLowerCase('tr');
    if (typeof sonuc !== 'string' || aranan.length < 3) continue;
    for (let i = sonuc.toLocaleLowerCase('tr').indexOf(aranan); i >= 0; i = sonuc.toLocaleLowerCase('tr').indexOf(aranan, i + yeni.length)) {
      sonuc = sonuc.slice(0, i) + yeni + sonuc.slice(i + aranan.length);
    }
  }
  return sonuc;
}

// Musteriye karttan ya da cari hesap satirindan bagli cek/senette taraf adi kalmaz; tutar ve tarihler degismez.
function cekAdlariniSil(id, kisiAdi, yeni) {
  const belgeler = db.prepare(`SELECT id, taraf, aciklama, belge_no, banka FROM cek_senetler WHERE musteri_id = ?
    OR id IN (SELECT cek_senet_id FROM cari_hareketler WHERE musteri_id = ? AND cek_senet_id IS NOT NULL)`).all(id, id);
  const guncelle = db.prepare('UPDATE cek_senetler SET taraf = ?, aciklama = ?, belge_no = ?, banka = ? WHERE id = ?');
  for (const b of belgeler) {
    const adlar = [kisiAdi, b.taraf];
    guncelle.run(yeni, ...['aciklama', 'belge_no', 'banka'].map((alan) => adiDegistir(b[alan], adlar, yeni)), b.id);
  }
  return belgeler;
}

// Eski islem kayitlarinda (yeni kayitlar kisisel veriyi hic tutmaz, islemKaydi.js) anonimlestirilen musterilere
// baglanan satirlarin ayrintisi silinir. Baglanti: kayit kimligi ya da adresi, musteri_id, tam ad ya da TC
// (buyuk/kucuk harf Turkce kurala gore; baska bir sozcugun ya da sayinin parcasi degil). Tek gecis yapilir.
function islemAyrintilariniSil({ musteriIdleri, izler, kayitlar, yollar }) {
  if (!musteriIdleri.length) return;
  const desenler = [...new Set(izler.map((v) => String(v || '').trim()).filter((v) => v.length > 2))]
    .map((v) => JSON.stringify(v).slice(1, -1).toLocaleLowerCase('tr').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const izDeseni = desenler.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${desenler.join('|')})(?![\\p{L}\\p{N}])`, 'u') : null;
  const musteriDeseni = new RegExp(`"musteri_id":"?(?:${musteriIdleri.map(Number).join('|')})(?![0-9])`);
  const sil = [];
  for (const k of db.prepare('SELECT id, kaynak, kayit_id, yol, detay FROM islem_kayitlari WHERE detay IS NOT NULL').iterate()) {
    if (kayitlar.has(`${k.kaynak}:${k.kayit_id}`) || yollar.has(k.yol) || musteriDeseni.test(k.detay) ||
        izDeseni?.test(k.detay.toLocaleLowerCase('tr'))) sil.push(k.id);
  }
  const guncelle = db.prepare('UPDATE islem_kayitlari SET detay = NULL WHERE id = ?');
  for (const id of sil) guncelle.run(id);
}

// Finansal kayitlar ve fatura/recete baglantilari korunur.
function anonimlestir(idler) {
  const belgeDosyalari = require('./belgeDosyalari');
  const geriAlmalari = [];
  db.exec('BEGIN IMMEDIATE');
  let sayi = 0;
  const iz = { musteriIdleri: [], izler: [], kayitlar: new Set(), yollar: new Set() };
  try {
    for (const id of idler) {
      const kisi = db.prepare('SELECT ad_soyad, tc_no, telefon, email FROM musteriler WHERE id = ?').get(id);
      const tc = kisi?.tc_no ?? null;
      const { changes } = db.prepare(
        `UPDATE musteriler SET ad_soyad = ?, telefon = NULL, email = NULL, tc_no = NULL, adres = NULL, grup_id = NULL,
          saglik_notu = NULL, dogum_tarihi = NULL, gebelik_durumu = NULL, ileti_izni = 0,
          acik_riza_tarihi = NULL, acik_riza_kapsami = NULL, riza_kaynagi = NULL,
          anonimlestirme_tarihi = datetime('now') WHERE id = ? AND anonimlestirme_tarihi IS NULL`
      ).run(`Silinmiş müşteri #${id}`, id);
      if (!changes) continue;
      yanitlardanSil(id, kisi);
      const cekler = cekAdlariniSil(id, kisi.ad_soyad, `Silinmiş müşteri #${id}`);
      const istekleri = db.prepare('SELECT id, musteri_adi FROM istekler WHERE musteri_id = ?').all(id);
      const satisIdleri = db.prepare('SELECT id FROM satislar WHERE musteri_id = ? OR hasta_tc = ?').all(id, tc).map((r) => r.id);
      iz.musteriIdleri.push(id);
      iz.izler.push(kisi.ad_soyad, tc, ...cekler.map((c) => c.taraf), ...istekleri.map((i) => i.musteri_adi));
      // veresiye adresindeki kimlik müşterinindir
      for (const [kaynak, idler] of [['musteriler', [id]], ['veresiye', [id]], ['satislar', satisIdleri],
        ['cek-senet', cekler.map((c) => c.id)], ['istekler', istekleri.map((i) => i.id)]]) {
        for (const kayitId of idler) iz.kayitlar.add(`${kaynak}:${kayitId}`);
      }
      for (const satisId of satisIdleri) iz.yollar.add(`/api/e-arsiv/satis/${satisId}`);
      const belgeler = db.prepare(`SELECT b.* FROM belgeler b
        WHERE b.satis_id IN (SELECT id FROM satislar WHERE musteri_id = ? OR hasta_tc = ?)
           OR b.hasta_rapor_id IN (SELECT id FROM hasta_raporlari WHERE musteri_id = ?)`).all(id, tc, id);
      geriAlmalari.push(belgeDosyalari.kaldir(belgeler));
      for (const b of belgeler) db.prepare('DELETE FROM belgeler WHERE id = ?').run(b.id);
      // Tani, ilac ve doktor bilgisi tasiyan hasta raporlari saklanmaz; satis ve recete kayitlari kalir.
      // Raporlar silinince SGK grup toplamlari kaymasin: yalniz grup kodu saklanir.
      raporGruplariniSakla(id);
      db.prepare('DELETE FROM hasta_raporlari WHERE musteri_id = ?').run(id);
      for (const tablo of ['bildirimler', 'ilac_hatirlatmalari', 'ilac_takipleri', 'musteri_olcumleri']) {
        db.prepare(`DELETE FROM ${tablo} WHERE musteri_id = ?`).run(id);
      }
      db.prepare(
        'UPDATE istekler SET musteri_adi = NULL, telefon = NULL, notlar = NULL WHERE musteri_id = ?'
      ).run(id);
      db.prepare(
        `UPDATE bekleyen_sepetler SET etiket = NULL, veri = json_remove(veri, '$.musteri_id', '$.recete_no', '$.doktor_adi', '$.recete_tarihi', '$.hediye_ceki_kodu', '$.sigorta', '$.yerel_aktarim_id')
         WHERE json_valid(veri) AND CAST(json_extract(veri, '$.musteri_id') AS TEXT) = ?`
      ).run(String(id));
      require('./gecmisSatis').musteriBaginiSil(id);
      sayi++;
    }
    islemAyrintilariniSil(iz);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    for (const g of geriAlmalari.reverse()) g.geriAl();
    throw err;
  }
  for (const g of geriAlmalari) g.tamamla();
  return sayi;
}

module.exports = { rizaHazirla, musteriVerisi, anonimlestir, saklamaYili, saklamaAdaylari };
