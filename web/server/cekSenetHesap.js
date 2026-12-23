// Çek/senedin cari hesaba işlenmesi. Alınan belge müşterinin borcunu (cari_hareketler), verilen ya da ciro edilen belge
// tedarikçiye borcumuzu (tedarikci_hareketleri) düşürür. Bağ hesap satırındaki cek_senet_id'dir; belge satırında tutar yoktur.
// Karşılıksız, iade ve portföye alma asıl satırı silmez, bugüne ters satır yazar: kilitli ya da kapanmış günün toplamı değişmez.
// Bütün işlevler çağıranın açtığı işlem içinde çalışır; engel varsa CekHatasi fırlatır, çağıran işlemi geri alır.
const { db } = require('./db');
const { sqlYerelGun, yerelGun } = require('./zaman');
const { CEK_ODEMESI, gecerliTahsilat, devirOdemesiDegil, musteriBakiyesi, yuvarla } = require('./cari');

const BENZER_GUN = 15;
const gunMetni = (g) => g.split('-').reverse().join('.');
const tl = (n) => `${Number(n).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
const turAdi = (b) => (b.tur === 'cek' ? 'Çek' : 'Senet');
// Kişi adı ve belge numarası hesap satırına yazılmaz (anonimleştirmeden sonra başka tabloda kalmasın)
const satirMetni = (b) => `${turAdi(b)} #${b.id} · vade ${gunMetni(b.vade_tarihi)}`;

class CekHatasi extends Error {
  constructor(status, mesaj, ek) {
    super(mesaj);
    this.status = status;
    this.govde = { error: mesaj, ...ek };
  }
}

// Belgenin bir taraftaki son asıl hesap satırı; ters: satır geri alınmış
const SON = {
  musteri: `SELECT h.*, m.ad_soyad AS ad, t.id AS ters_id FROM cari_hareketler h JOIN musteriler m ON m.id = h.musteri_id
    LEFT JOIN cari_hareketler t ON t.ters_hareket_id = h.id WHERE h.cek_senet_id = ? AND h.ters_hareket_id IS NULL ORDER BY h.id DESC LIMIT 1`,
  tedarikci: `SELECT h.*, d.firma_adi AS ad, t.id AS ters_id FROM tedarikci_hareketleri h JOIN tedarikciler d ON d.id = h.tedarikci_id
    LEFT JOIN tedarikci_hareketleri t ON t.ters_odeme_id = h.id WHERE h.cek_senet_id = ? AND h.ters_odeme_id IS NULL ORDER BY h.id DESC LIMIT 1`
};
const sonKayit = (taraf, belgeId) => db.prepare(SON[taraf]).get(belgeId) || null;
const etkinKayit = (taraf, belgeId) => {
  const k = sonKayit(taraf, belgeId);
  return k && !k.ters_id ? k : null;
};
const hesabaIslenmisMi = (belgeId) => Boolean(sonKayit('musteri', belgeId) || sonKayit('tedarikci', belgeId));

// Müşteri satırı günün tahsilat toplamına girer; kapanış kaydı sonradan değişmediği için kapanmış güne yazılmaz
function kasaAcikOlmali(subeId) {
  if (db.prepare('SELECT 1 FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?').get(subeId, yerelGun())) {
    throw new CekHatasi(409, 'Bugünün kasası kapatılmış; müşteri hesabına çek/senet kaydı yazılamaz. Bu işlemi yarın yapın.', { kod: 'kasa_kapali' });
  }
}

// Aynı kişiye yakın tarihte, aynı tutarda elle girilmiş ve geri alınmamış ödeme
function benzerOdemeler(taraf, hesapId, belge) {
  const gunler = [...new Set([belge.kayit_gunu, belge.duzenleme_tarihi, belge.durum_tarihi, belge.vade_tarihi, yerelGun()].filter(Boolean).map((g) => g.slice(0, 10)))];
  const satirlar = taraf === 'musteri'
    ? db.prepare(`SELECT ${sqlYerelGun('c.tarih')} AS tarih, c.tutar, c.odeme_tipi AS odeme FROM cari_hareketler c
        WHERE c.musteri_id = ? AND ABS(c.tutar - ?) < 0.005 AND c.odeme_tipi IS NOT NULL AND c.cek_senet_id IS NULL AND ${gecerliTahsilat('c')} ORDER BY c.id DESC`)
      .all(hesapId, belge.tutar)
    : db.prepare(`SELECT COALESCE(h.belge_tarihi, ${sqlYerelGun('h.tarih')}) AS tarih, h.tutar, h.odeme_sekli AS odeme FROM tedarikci_hareketleri h
        WHERE h.tedarikci_id = ? AND h.sube_id = ? AND ABS(h.tutar - ?) < 0.005 AND h.tip = 'odeme' AND h.cek_senet_id IS NULL
          AND ${devirOdemesiDegil('h')} AND COALESCE(h.odeme_sekli, '') <> 'iade' AND h.ters_odeme_id IS NULL AND h.ters_hareket_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri x WHERE x.ters_odeme_id = h.id OR x.ters_hareket_id = h.id) ORDER BY h.id DESC`)
      .all(hesapId, belge.sube_id, belge.tutar);
  const yakin = (g) => gunler.some((x) => Math.abs(Date.parse(x) - Date.parse(g)) <= BENZER_GUN * 86400000);
  return satirlar.filter((s) => yakin(s.tarih)).slice(0, 5);
}

function benzerSor(taraf, hesapId, belge, onay) {
  if (onay) return;
  const benzer = benzerOdemeler(taraf, hesapId, belge);
  if (!benzer.length) return;
  throw new CekHatasi(409, `Bu hesaba yakın tarihte aynı tutarda ödeme zaten girilmiş: ${benzer.map((b) => `${gunMetni(b.tarih)} · ${tl(b.tutar)}`).join(', ')}. ` +
    'Aynı para ise yeniden işlemeyin; ayrı bir ödemeyse onaylayıp sürdürün.', { kod: 'benzer_odeme', benzer });
}

function zatenIslendi(taraf, belgeId) {
  if (etkinKayit(taraf, belgeId)) {
    throw new CekHatasi(409, 'Bu çek/senet zaten hesaba işlenmiş. Kişi ya da tutar yanlışsa "İade" ile hesap kaydını düzeltip belgeyi yeniden girin.', { kod: 'zaten_islendi' });
  }
}

function musteriyeIsle(belge, musteriId, kullaniciId, benzerOnay) {
  const musteri = db.prepare('SELECT id, anonimlestirme_tarihi FROM musteriler WHERE id = ?').get(musteriId);
  if (!musteri) throw new CekHatasi(404, 'Müşteri bulunamadı');
  zatenIslendi('musteri', belge.id);
  if (musteri.anonimlestirme_tarihi) throw new CekHatasi(409, 'Müşteri kartı anonimleştirilmiş; hesabına çek/senet işlenemez.', { kod: 'anonim' });
  kasaAcikOlmali(belge.sube_id);
  benzerSor('musteri', musteriId, belge, benzerOnay);
  const bakiye = musteriBakiyesi(musteriId);
  if (Math.round(belge.tutar * 100) > Math.round(bakiye * 100)) {
    throw new CekHatasi(409, `Belge tutarı (${tl(belge.tutar)}) müşterinin borcundan (${tl(Math.max(0, bakiye))}) fazla; hesaba işlenmedi. ` +
      'Belgeyi hesap seçmeden kaydedebilirsiniz.', { kod: 'borctan_fazla' });
  }
  db.prepare(`INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, odeme_tipi, aciklama, kullanici_id, cek_senet_id)
    VALUES (?, ?, 'tahsilat', ?, ?, ?, ?, ?)`).run(musteriId, belge.sube_id, yuvarla(belge.tutar), CEK_ODEMESI, satirMetni(belge), kullaniciId, belge.id);
}

function tedarikciyeIsle(belge, tedarikciId, kullaniciId, benzerOnay) {
  if (!db.prepare('SELECT 1 FROM tedarikciler WHERE id = ?').get(tedarikciId)) throw new CekHatasi(404, 'Tedarikçi bulunamadı');
  zatenIslendi('tedarikci', belge.id);
  benzerSor('tedarikci', tedarikciId, belge, benzerOnay);
  db.prepare(`INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, odeme_sekli, aciklama, kullanici_id, cek_senet_id)
    VALUES (?, ?, 'odeme', ?, ?, ?, ?, ?, ?, ?)`).run(tedarikciId, belge.sube_id, yuvarla(belge.tutar), belge.yon === 'verilen' ? belge.belge_no : null,
    yerelGun(), belge.tur, `${satirMetni(belge)}${belge.yon === 'alinan' ? ' (ciro)' : ''}`, kullaniciId, belge.id);
}

function musteriyiAc(belge, neden, kullaniciId) {
  const k = etkinKayit('musteri', belge.id);
  if (!k) return;
  kasaAcikOlmali(k.sube_id);
  db.prepare(`INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, odeme_tipi, aciklama, kullanici_id, ters_hareket_id, cek_senet_id)
    VALUES (?, ?, 'borc', ?, ?, ?, ?, ?, ?)`).run(k.musteri_id, k.sube_id, k.tutar, CEK_ODEMESI, `${satirMetni(belge)} · ${neden}`, kullaniciId, k.id, belge.id);
}

function tedarikciyiAc(belge, neden, kullaniciId) {
  const k = etkinKayit('tedarikci', belge.id);
  if (!k) return;
  db.prepare(`INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, odeme_sekli, aciklama, kullanici_id, ters_odeme_id, cek_senet_id)
    VALUES (?, ?, 'odeme', ?, ?, ?, 'geri_alma', ?, ?, ?, ?)`)
    .run(k.tedarikci_id, k.sube_id, -k.tutar, k.belge_no, yerelGun(), `${satirMetni(belge)} · ${neden}`, kullaniciId, k.id, belge.id);
}

// Durum değişince hesap: tahsil/ödeme yeni satır yazmaz. ciroId: ciro edilen tedarikçi (seçilmişse)
function durumaGoreIsle(belge, durum, { ciroId, benzerOnay, kullaniciId }) {
  if (durum === 'karsiliksiz' || durum === 'iade') {
    const neden = durum === 'karsiliksiz' ? 'karşılıksız çıktı' : 'iade edildi';
    musteriyiAc(belge, neden, kullaniciId);
    tedarikciyiAc(belge, neden, kullaniciId);
  } else if (durum === 'ciro_edildi' && ciroId) {
    tedarikciyeIsle(belge, ciroId, kullaniciId, benzerOnay);
  } else if (durum === 'portfoyde') {
    if (belge.durum === 'ciro_edildi') return tedarikciyiAc(belge, 'ciro geri alındı', kullaniciId);
    if (belge.durum !== 'karsiliksiz' && belge.durum !== 'iade') return;
    // Belge yeniden geçerli: önceden işlendiği hesaba yeniden yazılır (ciro yinelenmez)
    const taraf = belge.yon === 'alinan' ? 'musteri' : 'tedarikci';
    const k = sonKayit(taraf, belge.id);
    if (!k) return;
    if (taraf === 'musteri') musteriyeIsle(belge, k.musteri_id, kullaniciId, true);
    else tedarikciyeIsle(belge, k.tedarikci_id, kullaniciId, true);
  }
}

// Belgenin hangi tarafı "Hesaba işle" ile işlenebilir
function islenebilir(belge, musteriIslendi, tedarikciIslendi) {
  if (belge.durum === 'karsiliksiz' || belge.durum === 'iade') return [];
  return [
    ...(belge.yon === 'alinan' && !musteriIslendi ? ['musteri'] : []),
    ...((belge.yon === 'verilen' || belge.durum === 'ciro_edildi') && !tedarikciIslendi ? ['tedarikci'] : [])
  ];
}

// Liste için: belgelerin işlendiği hesaplar (son satır), geri alınmışsa geri_alindi
function hesapBilgisi(subeId, belgeler) {
  const oku = (sql) => new Map(db.prepare(sql).all(subeId).map((r) => [r.belge, { id: r.id, ad: r.ad, geri_alindi: r.ters_id !== null }]));
  const musteri = oku(`SELECT h.cek_senet_id AS belge, m.id, m.ad_soyad AS ad, t.id AS ters_id FROM cari_hareketler h JOIN musteriler m ON m.id = h.musteri_id
    LEFT JOIN cari_hareketler t ON t.ters_hareket_id = h.id WHERE h.sube_id = ? AND h.cek_senet_id IS NOT NULL AND h.ters_hareket_id IS NULL ORDER BY h.id`);
  const tedarikci = oku(`SELECT h.cek_senet_id AS belge, d.id, d.firma_adi AS ad, t.id AS ters_id FROM tedarikci_hareketleri h JOIN tedarikciler d ON d.id = h.tedarikci_id
    LEFT JOIN tedarikci_hareketleri t ON t.ters_odeme_id = h.id WHERE h.sube_id = ? AND h.cek_senet_id IS NOT NULL AND h.ters_odeme_id IS NULL ORDER BY h.id`);
  return belgeler.map((b) => {
    const [m, t] = [musteri.get(b.id) || null, tedarikci.get(b.id) || null];
    return { ...b, hesap_musteri: m, hesap_tedarikci: t, islenebilir: islenebilir(b, m && !m.geri_alindi, t && !t.geri_alindi) };
  });
}

module.exports = { CekHatasi, musteriyeIsle, tedarikciyeIsle, durumaGoreIsle, hesabaIslenmisMi, hesapBilgisi };
