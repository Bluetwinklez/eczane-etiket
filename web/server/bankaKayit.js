// Banka hareketinden eksik kaydın oluşturulması: hesaptan çıkan para için gider ya da tedarikçi ödemesi açılır ve
// hareket aynı işlemde bu kayıtla eşleşir. Gider ve tedarikçi ödemesi kendi ekranlarının kayıt işlevleriyle yazılır.
// Kaydın hangi hareketten doğduğu mevcut alanlarda durur: giderler.kaynak_ref = "banka:<hareket>",
// tedarikci_hareketleri.istek_anahtari = "banka-<hareket>-<sıra>".
const { db } = require('./db');
const BM = require('./bankaMutabakat');
const { kilitHatasi } = require('./donemKilidi');
const { hareketIslemi } = require('./odemeTahsis');
const { giderHazirla, giderEkle, giderSil, giderOnerisi } = require('./routes/giderler');
const { hareketHazirla, hareketYaz, hareketGeriAl } = require('./routes/tedarikciler');

const hata = (status, mesaj, ek = {}) => Object.assign(new Error(mesaj), { status, ek });
const benzerAnahtari = (a) => `${a.tip}:${a.ref}`;

// Karşılaştırma için: büyük harf, Türkçe harf farkı ve noktalama yok
const katla = (m) => String(m || '').toLocaleUpperCase('tr-TR').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]+/g, ' ').trim();
// Dekont ve tarih gibi değişen sayılar çıkarılınca aynı kalan hareket yazısı
const sabitYazi = (m) => katla(m).split(' ').filter((k) => k && !/\d/.test(k)).join(' ');
// Firma adında ayırt edici olmayan sözcükler
const GENEL = new Set(['ECZA', 'DEPO', 'DEPOSU', 'DEPOLARI', 'ECZACI', 'ECZACILIK', 'ECZACILAR', 'ECZANE', 'ILAC', 'ILACLARI', 'SAGLIK', 'MEDIKAL', 'KOZMETIK', 'URUNLERI',
  'SANAYI', 'SAN', 'TICARET', 'TIC', 'LIMITED', 'LTD', 'STI', 'SIRKETI', 'ANONIM', 'KOOPERATIFI', 'KOOP', 'DAGITIM', 'PAZARLAMA', 'HIZMETLERI', 'ODEME', 'HAVALE', 'EFT', 'FAST', 'BANKA', 'BANKASI']);

function hareketOku(subeId, id) {
  const h = db.prepare('SELECT * FROM banka_hareketleri WHERE id = ? AND sube_id = ?').get(id, subeId);
  if (!h) throw hata(404, 'Hareket bulunamadı');
  return h;
}

function cikisOku(subeId, id) {
  const h = hareketOku(subeId, id);
  if (h.durum !== 'bekliyor') throw hata(409, 'Hareket zaten kapatılmış; önce geri alın');
  if (!(h.tutar < 0)) throw hata(400, 'Gider ve tedarikçi ödemesi yalnız hesaptan çıkan paradan oluşturulur');
  const onceki = hareketinKaydi(h);
  if (onceki) {
    throw hata(409, `Bu hareketten daha önce kayıt oluşturulmuş (${onceki.etiket}); "Eşleştir" listesinden seçin ya da önce o kaydı ${onceki.tip === 'gider' ? 'silin' : 'geri alın'}`, { kod: 'kayit_var' });
  }
  return h;
}

// Hareketten doğmuş, hâlâ geçerli kayıt (geri alınan ödeme sayılmaz)
function hareketinKaydi(h) {
  const g = db.prepare('SELECT id, kategori, aciklama, tutar, tarih FROM giderler WHERE sube_id = ? AND kaynak_ref = ?').get(h.sube_id, `banka:${h.id}`);
  if (g) return { tip: 'gider', id: g.id, gun: g.tarih, tutar: g.tutar, etiket: `Gider · ${g.aciklama || g.kategori}` };
  const o = db.prepare(`SELECT h.id, h.tutar, h.belge_tarihi, t.firma_adi FROM tedarikci_hareketleri h JOIN tedarikciler t ON t.id = h.tedarikci_id
    WHERE h.sube_id = ? AND h.istek_anahtari LIKE ? AND ${BM.tersKayitsiz('h')} ORDER BY h.id DESC LIMIT 1`).get(h.sube_id, `banka-${h.id}-%`);
  return o ? { tip: 'tedarikci_odeme', id: o.id, gun: o.belge_tarihi, tutar: o.tutar, etiket: `Tedarikçi ödemesi · ${o.firma_adi}` } : null;
}

// Aynı yazılı son eşleşmede seçilen kategori ya da tedarikçi; yalnız öneridir
function gecmisSecim(h) {
  const yazi = sabitYazi(h.aciklama);
  if (yazi.length < 4) return null;
  const onceki = db.prepare(`SELECT id, aciklama, eslesme_tip, eslesme_ref FROM banka_hareketleri
    WHERE sube_id = ? AND id <> ? AND durum = 'eslesti' AND eslesme_tip IN ('gider', 'tedarikci_odeme') AND tutar < 0
    ORDER BY tarih DESC, id DESC LIMIT 500`).all(h.sube_id, h.id).find((x) => sabitYazi(x.aciklama) === yazi);
  if (!onceki) return null;
  if (onceki.eslesme_tip === 'gider') {
    const g = db.prepare('SELECT kategori, alt_kategori, gider_tipi FROM giderler WHERE id = ? AND sube_id = ?').get(onceki.eslesme_ref, h.sube_id);
    return g ? { tur: 'gider', gider: { ...g, kaynak: 'gecmis' } } : null;
  }
  const o = db.prepare('SELECT tedarikci_id FROM tedarikci_hareketleri WHERE id = ? AND sube_id = ?').get(onceki.eslesme_ref, h.sube_id);
  return o ? { tur: 'tedarikci_odeme', tedarikci: { id: o.tedarikci_id, kaynak: 'gecmis' } } : null;
}

// Firma adının ayırt edici sözcüklerinin tamamı hareket yazısında geçiyorsa; birden çok firma eşit uyuyorsa öneri yok
function tedarikciAra(aciklama, tedarikciler) {
  const sozcukler = new Set(katla(aciklama).split(' '));
  let enIyi = null;
  let esit = false;
  for (const t of tedarikciler) {
    const ad = [...new Set(katla(t.firma_adi).split(' '))].filter((k) => k.length >= 3 && !GENEL.has(k));
    if (!ad.length || !ad.every((k) => sozcukler.has(k))) continue;
    if (enIyi && ad.length === enIyi.puan) esit = true;
    if (!enIyi || ad.length > enIyi.puan) {
      enIyi = { id: t.id, puan: ad.length };
      esit = false;
    }
  }
  return enIyi && !esit ? { id: enIyi.id, kaynak: 'ad' } : null;
}

function kayitOnerisi(subeId, id) {
  const h = cikisOku(subeId, id);
  const tedarikciler = db.prepare('SELECT id, firma_adi FROM tedarikciler ORDER BY firma_adi COLLATE NOCASE, id').all();
  const gecmis = gecmisSecim(h);
  const tedarikci = gecmis?.tedarikci || tedarikciAra(h.aciklama, tedarikciler);
  let gider = gecmis?.gider || null;
  if (!gider) {
    const o = giderOnerisi({ sube_id: subeId, tedarikci_ad: h.aciklama }, []);
    if (o.kaynak === 'anahtar') gider = { kategori: o.kategori, alt_kategori: o.alt_kategori, gider_tipi: o.gider_tipi, kaynak: 'anahtar' };
  }
  return {
    hareket: { id: h.id, tarih: h.tarih, tutar: Math.abs(h.tutar), aciklama: h.aciklama || '', referans: h.referans },
    tur: gecmis?.tur || (tedarikci ? 'tedarikci_odeme' : gider ? 'gider' : null),
    gider, tedarikci, tedarikciler,
    benzerler: BM.benzerler(subeId, h),
    kilit: kilitHatasi(h.tarih)?.hata || null
  };
}

function kayitOlustur(kullanici, id, govde) {
  const b = govde && typeof govde === 'object' && !Array.isArray(govde) ? govde : {};
  if (!['gider', 'tedarikci_odeme'].includes(b.tur)) throw hata(400, 'Kayıt türünü seçin: gider ya da tedarikçi ödemesi');
  return hareketIslemi(() => {
    const h = cikisOku(kullanici.sube_id, id);
    const kilit = kilitHatasi(h.tarih);
    if (kilit) throw hata(409, kilit.hata, { donem_kilidi: kilit.donem_kilidi });
    // Kullanıcı yalnız gördüğü benzer kayıtları onaylamış sayılır; sonradan eklenen yeniden sorulur
    const onaylanan = new Set(Array.isArray(b.onaylanan_benzerler) ? b.onaylanan_benzerler.map(String) : []);
    const benzerler = BM.benzerler(kullanici.sube_id, h);
    if (benzerler.some((a) => !onaylanan.has(benzerAnahtari(a)))) {
      throw hata(409, 'Aynı tutarda, yakın tarihli kayıt var. Onunla eşleştirin ya da bunun ayrı bir ödeme olduğunu onaylayın.', { kod: 'benzer_kayit', benzerler });
    }
    // Tutar ve tarih istekten değil, banka hareketinden gelir
    const tutar = Math.abs(h.tutar);
    let ref;
    let uyari;
    if (b.tur === 'gider') {
      const { gider, hata: mesaj } = giderHazirla(kullanici.sube_id, {
        kategori: b.kategori, alt_kategori: b.alt_kategori, gider_tipi: b.gider_tipi, aciklama: b.aciklama, tutar, tarih: h.tarih
      });
      if (mesaj) throw hata(400, mesaj);
      ref = giderEkle({ ...gider, kaynak_ref: `banka:${h.id}` }).id;
    } else {
      const t = Number.isSafeInteger(b.tedarikci_id) ? db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(b.tedarikci_id) : null;
      if (!t) throw hata(400, 'Tedarikçi seçin');
      const sira = db.prepare('SELECT COUNT(*) AS n FROM tedarikci_hareketleri WHERE sube_id = ? AND istek_anahtari LIKE ?').get(h.sube_id, `banka-${h.id}-%`).n + 1;
      const veri = hareketHazirla(t, {
        tip: 'odeme', tutar, belge_tarihi: h.tarih, odeme_sekli: 'havale', belge_no: h.referans?.slice(0, 60), aciklama: b.aciklama,
        tahsisler: [], otomatik_dagit: true, istek_anahtari: `banka-${h.id}-${sira}`
      });
      if (veri.hata) throw hata(400, veri.hata);
      const sonuc = hareketYaz(t, veri, kullanici);
      if (sonuc.hata) throw hata(409, sonuc.hata, { donem_kilidi: sonuc.donem_kilidi });
      // Cari ekranındaki gibi: açık borcu aşan ödeme sorulmadan avans yazılmaz
      if (sonuc.ek.borcu_asti && b.avans_onay !== true) {
        throw hata(409, 'Ödeme bu tedarikçinin açık borcunu aşıyor', { kod: 'avans', acik_borc: sonuc.ek.acik_borc, avans_tutari: sonuc.ek.avans_tutari });
      }
      ref = Number(sonuc.id);
      uyari = sonuc.ek.uyari;
    }
    const aday = BM.adaylar(kullanici.sube_id, h).find((a) => a.tip === b.tur && a.ref === String(ref));
    if (!aday || !BM.eslesmeYaz(h.id, aday, kullanici.id)) throw new Error('Oluşturulan kayıt banka hareketiyle eşleşmedi');
    return { hareket: hareketOku(kullanici.sube_id, h.id), kayit: { tip: b.tur, id: ref }, uyari };
  });
}

// Eşleşme geri alınırken bu hareketten oluşturulmuş kaydın durumu: kaldırılabilir mi, kaldırılamıyorsa neden
function geriAlmaBilgisi(kullanici, h) {
  const kayit = h.durum === 'eslesti' ? hareketinKaydi(h) : null;
  if (!kayit || kayit.tip !== h.eslesme_tip || String(kayit.id) !== h.eslesme_ref) return { olusturulan: null };
  let neden = kilitHatasi(kayit.gun)?.hata || null;
  if (kayit.tip === 'tedarikci_odeme' && kullanici.rol !== 'admin') neden = 'Tedarikçi ödemesini yalnız yönetici geri alabilir.';
  else if (kayit.tip === 'gider' && db.prepare('SELECT kaynak_fatura_id FROM giderler WHERE id = ?').get(kayit.id).kaynak_fatura_id) {
    neden = 'Bu gider bir faturaya bağlı; Giderler ekranından silin.';
  }
  return { olusturulan: { tip: kayit.tip, id: kayit.id, etiket: kayit.etiket, tutar: kayit.tutar, tarih: kayit.gun, kaldirilabilir: !neden, neden } };
}

function eslesmeyiGeriAl(kullanici, id, govde) {
  const b = govde || {};
  return hareketIslemi(() => {
    const h = hareketOku(kullanici.sube_id, id);
    const { olusturulan: o } = geriAlmaBilgisi(kullanici, h);
    const kaldir = b.kaydi_kaldir === true;
    if (kaldir) {
      if (!o || b.kayit !== `${o.tip}:${o.id}`) throw hata(409, 'Eşleşme bu arada değişmiş; listeyi yenileyin');
      if (!o.kaldirilabilir) throw hata(o.tip === 'tedarikci_odeme' && kullanici.rol !== 'admin' ? 403 : 409, o.neden);
    }
    // Önce eşleşme çözülür: kaydın kaldırılması "kayıt silindi" notu bırakmaz
    db.prepare("UPDATE banka_hareketleri SET durum = 'bekliyor', eslesme_tip = NULL, eslesme_ref = NULL, eslesme_notu = NULL WHERE id = ?").run(h.id);
    if (kaldir && o.tip === 'gider') giderSil({ id: o.id, sube_id: h.sube_id });
    else if (kaldir) {
      const sonuc = hareketGeriAl(o.id, kullanici);
      if (sonuc.hata) throw hata(sonuc.durum, sonuc.hata);
    }
    return hareketOku(kullanici.sube_id, h.id);
  });
}

module.exports = { kayitOnerisi, kayitOlustur, geriAlmaBilgisi, eslesmeyiGeriAl, tedarikciAra, sabitYazi };
