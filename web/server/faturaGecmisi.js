const { db } = require('./db');
const { rolUygunMu } = require('./auth');
const { servisYaniti, yanitla } = require('./servis');

// İşlem bazlı sunucu yetkisi (Şartname Bölüm 40)
const FATURA_YETKILERI = {
  goruntule: ['admin', 'eczaci'],
  yukle: ['admin', 'eczaci'],
  duzenle: ['admin', 'eczaci'],
  onayla: ['admin', 'eczaci'],
  iptal: ['admin', 'eczaci'],
  stok_aktar: ['admin', 'eczaci'],
  cari_isle: ['admin', 'eczaci'],
  borc_duzelt: ['admin', 'eczaci'],
  disa_aktar: ['admin', 'eczaci'],
  belge_indir: ['admin', 'eczaci'],
  yonetim: ['admin']
};

function faturaYetki(islem) {
  const roller = FATURA_YETKILERI[islem];
  if (!roller) throw new Error(`Bilinmeyen fatura yetki işlemi: ${islem}`);
  return (req, res, next) => {
    const sube = req.user && req.user.sube_id;
    if (!Number.isSafeInteger(sube) || sube <= 0 || !rolUygunMu(req.user, roller)) {
      return res.status(403).json({ error: 'Bu fatura işlemi için yetkiniz yok', kod: 'yetkisiz_islem', islem });
    }
    next();
  };
}

function revizyonMetniCoz(deger) {
  if (deger === undefined || deger === null || deger === '') return { revizyon: null };
  if (typeof deger === 'number') {
    return Number.isSafeInteger(deger) && deger >= 1 ? { revizyon: deger } : { hata: 'Revizyon bilgisi geçersiz' };
  }
  if (typeof deger !== 'string') return { hata: 'Revizyon bilgisi geçersiz' };
  const temiz = deger.trim().replace(/^W\//i, '').replace(/^"(.*)"$/, '$1').trim();
  const m = /^(?:rev-)?([1-9]\d*)$/i.exec(temiz);
  if (!m) return { hata: 'Revizyon bilgisi geçersiz' };
  const sayi = Number(m[1]);
  return Number.isSafeInteger(sayi) && sayi >= 1 ? { revizyon: sayi } : { hata: 'Revizyon bilgisi geçersiz' };
}

function revizyonOku(req, govde) {
  const ifMatch = typeof req?.get === 'function' ? req.get('If-Match') : req?.headers?.['if-match'];
  const baslik = revizyonMetniCoz(ifMatch);
  if (baslik.hata) return baslik;
  const govdeRev = govde && typeof govde === 'object' && !Array.isArray(govde) && Object.hasOwn(govde, 'revizyon')
    ? revizyonMetniCoz(govde.revizyon)
    : { revizyon: null };
  if (govdeRev.hata) return govdeRev;
  if (baslik.revizyon !== null && govdeRev.revizyon !== null && baslik.revizyon !== govdeRev.revizyon) {
    return { hata: 'İstek başlığındaki ve gövdedeki revizyon bilgileri uyuşmuyor' };
  }
  return { revizyon: govdeRev.revizyon ?? baslik.revizyon ?? null };
}

function baslikKontrolu(req, res, next) {
  const ifMatch = req.get('If-Match');
  if (ifMatch !== undefined && revizyonMetniCoz(ifMatch).hata) {
    return res.status(400).json({ error: 'If-Match başlığı geçersiz', kod: 'gecersiz_baslik' });
  }
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
    const koken = req.get('Origin') || req.get('Referer');
    const host = req.get('Host');
    if (koken && host) {
      let hedefHost;
      try {
        hedefHost = new URL(koken).host;
      } catch {
        return res.status(403).json({ error: 'İstek kaynağı geçersiz', kod: 'gecersiz_koken' });
      }
      if (hedefHost.toLowerCase() !== host.toLowerCase()) {
        return res.status(403).json({ error: 'Farklı kökenden gelen yazma isteği reddedildi', kod: 'gecersiz_koken' });
      }
    }
  }
  next();
}

function gerekceOku(govde, { zorunlu = false } = {}) {
  const ham = govde && typeof govde === 'object' && !Array.isArray(govde)
    ? (govde.gerekce !== undefined ? govde.gerekce : govde.neden)
    : undefined;
  if (ham === undefined || ham === null || ham === '') {
    return zorunlu ? { hata: 'İşlem gerekçesi en az 3 karakter olmalıdır' } : { gerekce: null };
  }
  if (typeof ham !== 'string') return { hata: 'İşlem gerekçesi metin olmalıdır' };
  const temiz = ham.trim();
  if (temiz.length > 500) return { hata: 'İşlem gerekçesi en fazla 500 karakter olabilir' };
  if (zorunlu && temiz.length < 3) return { hata: 'İşlem gerekçesi en az 3 karakter olmalıdır' };
  return { gerekce: temiz || null };
}

function sayfaOnbellekBasliklari(res) {
  res.set('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Vary', 'Cookie');
}

function etagYaz(res, revizyon) {
  if (typeof res?.set === 'function' && Number.isSafeInteger(revizyon) && revizyon >= 1) {
    res.set('ETag', `"rev-${revizyon}"`);
  }
}

const IZLENEN_BASLIK = [
  'durum', 'belge_tipi', 'tedarikci_ad', 'tedarikci_vkn', 'fatura_no', 'tarih', 'vade_tarihi',
  'ettn', 'para_birimi', 'kdv_haric', 'iskonto', 'kdv', 'toplam', 'notlar', 'odeme_sekli',
  'mal_hizmet_toplam', 'vade_gunu', 'kdv_dilimleri',
  'mal_kabul_id', 'tedarikci_hareket_id', 'ters_islem_hareket_id', 'iptal_tarihi', 'iptal_nedeni'
];

function anlikGoruntu(fatura, kalemler = null) {
  if (!fatura) return null;
  const ozet = {};
  for (const alan of IZLENEN_BASLIK) ozet[alan] = fatura[alan] ?? null;
  if (Array.isArray(kalemler)) {
    ozet.kalemler = kalemler.map((k) => ({
      id: k.id ?? null, sira: k.sira ?? null, urun_adi: k.urun_adi ?? null, barkod: k.barkod ?? null,
      miktar: k.miktar ?? null, mf: k.mf ?? null, birim: k.birim ?? null, birim_fiyat: k.birim_fiyat ?? null,
      iskonto_orani: k.iskonto_orani ?? null, kdv_orani: k.kdv_orani ?? null, kdv_tutari: k.kdv_tutari ?? null,
      tutar: k.tutar ?? null, psf: k.psf ?? null, ilac_id: k.ilac_id ?? null, parti_no: k.parti_no ?? null, skt: k.skt ?? null
    }));
  }
  return ozet;
}

function bagliMaliHareket(fatura) {
  if (!fatura) return { malKabulId: null, geriAlinanMalKabulId: null, cariHareketId: null, tersHareketId: null, aktifCari: false, bagli: false, aktifBagli: false };
  const subeId = fatura.sube_id;
  // Stok girişi geri alınmış mal kabul fatura için bağ sayılmaz (iz olarak kalır)
  const malKabulId = (fatura.mal_kabul_id && !db.prepare('SELECT 1 FROM mal_kabulleri WHERE id = ? AND geri_alma_tarihi IS NOT NULL').get(fatura.mal_kabul_id) && fatura.mal_kabul_id)
    || db.prepare('SELECT id FROM mal_kabulleri WHERE fatura_id = ? AND sube_id = ? AND geri_alma_tarihi IS NULL ORDER BY id LIMIT 1').get(fatura.id, subeId)?.id
    || null;
  const geriAlinanMalKabulId = malKabulId ? null
    : db.prepare('SELECT id FROM mal_kabulleri WHERE fatura_id = ? AND sube_id = ? AND geri_alma_tarihi IS NOT NULL ORDER BY id DESC LIMIT 1').get(fatura.id, subeId)?.id ?? null;
  // Aynı belge anahtarında birden çok hareket varsa (geri alınıp yeniden stoğa alınan fatura) terslenmemiş olan seçilir
  const terslenmemisOnce = 'ORDER BY EXISTS (SELECT 1 FROM tedarikci_hareketleri r WHERE r.ters_hareket_id = h.id), h.id LIMIT 1';
  const anahtar = `fatura:${fatura.id}`;
  const cariHareketId = (fatura.tedarikci_hareket_id && db.prepare('SELECT id FROM tedarikci_hareketleri WHERE id = ? AND sube_id = ?').get(fatura.tedarikci_hareket_id, subeId)?.id)
    || db.prepare(`SELECT h.id FROM tedarikci_hareketleri h WHERE h.sube_id = ? AND h.belge_anahtari = ? ${terslenmemisOnce}`).get(subeId, anahtar)?.id
    || (malKabulId && db.prepare(`SELECT h.id FROM tedarikci_hareketleri h WHERE h.sube_id = ? AND h.mal_kabul_id = ? ${terslenmemisOnce}`).get(subeId, malKabulId)?.id)
    || null;
  const tersHareketId = (fatura.ters_islem_hareket_id && db.prepare('SELECT id FROM tedarikci_hareketleri WHERE id = ? AND sube_id = ?').get(fatura.ters_islem_hareket_id, subeId)?.id)
    || (cariHareketId && db.prepare('SELECT id FROM tedarikci_hareketleri WHERE sube_id = ? AND ters_hareket_id = ? LIMIT 1').get(subeId, cariHareketId)?.id)
    || null;
  const aktifCari = Boolean(cariHareketId && !tersHareketId);
  return {
    malKabulId,
    geriAlinanMalKabulId,
    cariHareketId,
    tersHareketId,
    aktifCari,
    bagli: Boolean(malKabulId || cariHareketId || geriAlinanMalKabulId),
    aktifBagli: Boolean(malKabulId || aktifCari)
  };
}

function revizyonArtir(faturaId, subeId, beklenenRevizyon) {
  const sonuc = db.prepare(
    "UPDATE faturalar SET revizyon = revizyon + 1, guncelleme = datetime('now') WHERE id = ? AND sube_id = ? AND revizyon = ?"
  ).run(faturaId, subeId, beklenenRevizyon);
  if (sonuc.changes === 1) return { ok: true, revizyon: beklenenRevizyon + 1 };
  const guncel = db.prepare('SELECT revizyon FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId);
  return { ok: false, guncelRevizyon: guncel ? guncel.revizyon : null };
}

const revizyonCakismasi = (guncelRevizyon) => servisYaniti(409, {
  error: 'Fatura başka bir kullanıcı veya cihaz tarafından değiştirildi. Güncel veriyi yükleyip tekrar deneyin.',
  kod: 'revizyon_cakismasi',
  guncel_revizyon: guncelRevizyon ?? null
});
const revizyonCakismasiYaniti = (res, guncelRevizyon) => yanitla(res, revizyonCakismasi(guncelRevizyon));

function kullaniciEtiketi(kullanici) {
  if (!kullanici) return null;
  return kullanici.ad_soyad || kullanici.kullanici_adi || (kullanici.id ? String(kullanici.id) : null);
}

function gecmisOku(fatura) {
  if (!fatura || !fatura.degisiklik_gecmisi) return [];
  try {
    const liste = JSON.parse(fatura.degisiklik_gecmisi);
    return Array.isArray(liste) ? liste : [];
  } catch {
    return [];
  }
}

function tersIslemVarMi(faturaId, subeId, tersIslemAnahtari) {
  if (!tersIslemAnahtari) return false;
  const satir = db.prepare('SELECT degisiklik_gecmisi FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId);
  return gecmisOku(satir).some((o) => o && o.ters_islem_anahtari === tersIslemAnahtari);
}

function olayKaydet({ faturaId, subeId, revizyon, islemTuru, kullanici = null, faturaNo = null, gerekce = null, onceki = null, sonraki = null, tersIslemAnahtari = null }) {
  const satir = db.prepare('SELECT degisiklik_gecmisi FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId);
  if (!satir) return;
  const liste = gecmisOku(satir);
  if (tersIslemAnahtari && liste.some((o) => o && o.ters_islem_anahtari === tersIslemAnahtari)) {
    const err = new Error('UNIQUE constraint failed: fatura_gecmisi.ters_islem_anahtari');
    err.kod = 'ters_islem_zaten_uygulandi';
    throw err;
  }
  const yeniOlay = {
    id: liste.length + 1,
    fatura_id: faturaId,
    revizyon,
    islem_turu: islemTuru,
    kullanici_id: kullanici?.id ?? null,
    kullanici_adi: kullaniciEtiketi(kullanici),
    fatura_no: faturaNo ?? null,
    gerekce: gerekce ?? null,
    onceki: onceki ?? null,
    sonraki: sonraki ?? null,
    ters_islem_anahtari: tersIslemAnahtari ?? null,
    olusturma: new Date().toISOString().slice(0, 19).replace('T', ' ')
  };
  liste.push(yeniOlay);
  db.prepare('UPDATE faturalar SET degisiklik_gecmisi = ? WHERE id = ? AND sube_id = ?')
    .run(JSON.stringify(liste), faturaId, subeId);
}

function gecmisListele(faturaId, subeId, limit = 100) {
  const sinir = Number.isInteger(limit) && limit >= 1 && limit <= 200 ? limit : 100;
  const satir = db.prepare('SELECT degisiklik_gecmisi FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId);
  if (!satir) return [];
  const liste = gecmisOku(satir);
  return liste.slice(-sinir).reverse();
}

module.exports = {
  FATURA_YETKILERI,
  faturaYetki,
  baslikKontrolu,
  revizyonOku,
  gerekceOku,
  sayfaOnbellekBasliklari,
  etagYaz,
  anlikGoruntu,
  bagliMaliHareket,
  revizyonArtir,
  revizyonCakismasi,
  revizyonCakismasiYaniti,
  tersIslemVarMi,
  olayKaydet,
  gecmisListele
};
