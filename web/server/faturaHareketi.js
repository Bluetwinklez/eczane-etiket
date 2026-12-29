const { db } = require('./db');
const { kurus, para } = require('./faturaMaliyet');
const { yerelGun, GUN_DENETIMI } = require('./zaman');
const { faturaNoAnahtari } = require('./faturaKimligi');
const { kilitliMi, kilitTarihi } = require('./donemKilidi');

const ESKI_BELGE_TIPLERI = ['alis', 'iade', 'fiyat_farki'];
const EK_BELGE_TURLERI = ['irsaliye', 'genel_gider', 'hizmet'];
const TUM_BELGE_TURLERI = [...ESKI_BELGE_TIPLERI, ...EK_BELGE_TURLERI];

const BELGE_ADI = {
  alis: 'Alış faturası',
  iade: 'İade faturası',
  fiyat_farki: 'Fiyat farkı faturası',
  irsaliye: 'İrsaliye',
  genel_gider: 'Genel gider faturası',
  hizmet: 'Hizmet faturası'
};

const BELGE_KISA = {
  alis: 'Alış',
  iade: 'İade',
  fiyat_farki: 'Fiyat farkı',
  irsaliye: 'İrsaliye',
  genel_gider: 'Genel gider',
  hizmet: 'Hizmet'
};

const IADE_NEDENLERI = [
  'hasarli_urun',
  'yanlis_urun',
  'eksik_hatali_teslimat',
  'skt',
  'fiyat_uyusmazligi',
  'fazla_gonderim',
  'diger'
];

const IADE_NEDEN_ADI = {
  hasarli_urun: 'Hasarlı ürün',
  yanlis_urun: 'Yanlış ürün',
  eksik_hatali_teslimat: 'Eksik veya hatalı teslimat',
  skt: 'Son kullanma tarihi',
  fiyat_uyusmazligi: 'Fiyat uyuşmazlığı',
  fazla_gonderim: 'Fazla gönderim',
  diger: 'Diğer'
};

const FIYAT_FARKI_YONLERI = ['borc_artiran', 'borc_azaltan'];
const MIKTAR_OLCEK = 10000;
const MUTLAK_BIGINT = (n) => (n < 0n ? -n : n);
const y2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const olcekle = (n) => Math.round((Number(n) || 0) * MIKTAR_OLCEK);
const olcekten = (n) => Math.round((n / MIKTAR_OLCEK) * 10000) / 10000;

function belgeTuruOku(fatura) {
  if (!fatura) return 'alis';
  if (TUM_BELGE_TURLERI.includes(fatura.belge_turu)) return fatura.belge_turu;
  if (TUM_BELGE_TURLERI.includes(fatura.belge_tipi)) return fatura.belge_tipi;
  return 'alis';
}

function belgeTuruCoz(girdi = {}, mevcut = null) {
  const tipVar = girdi.belge_tipi !== undefined;
  const turVar = girdi.belge_turu !== undefined;
  if (!tipVar && !turVar) {
    const mevcutTur = belgeTuruOku(mevcut);
    return {
      belge_tipi: ESKI_BELGE_TIPLERI.includes(mevcutTur) ? mevcutTur : 'alis',
      belge_turu: mevcutTur
    };
  }
  if (tipVar && (typeof girdi.belge_tipi !== 'string' || !TUM_BELGE_TURLERI.includes(girdi.belge_tipi))) {
    return { hata: 'Belge tipi geçersiz' };
  }
  if (turVar && (typeof girdi.belge_turu !== 'string' || !TUM_BELGE_TURLERI.includes(girdi.belge_turu))) {
    return { hata: 'Belge türü geçersiz' };
  }
  if (tipVar && turVar) {
    const uyumlu = girdi.belge_tipi === girdi.belge_turu
      || (girdi.belge_tipi === 'alis' && EK_BELGE_TURLERI.includes(girdi.belge_turu));
    if (!uyumlu) return { hata: 'Belge tipi ve belge türü birbiriyle uyuşmuyor' };
  }
  const tur = turVar ? girdi.belge_turu : girdi.belge_tipi;
  return {
    belge_tipi: ESKI_BELGE_TIPLERI.includes(tur) ? tur : 'alis',
    belge_turu: tur
  };
}

function stogaAlinabilirMi(fatura) {
  const tur = belgeTuruOku(fatura);
  if (tur === 'alis') return { izinli: true, belge_turu: tur };
  if (tur === 'iade') {
    return {
      izinli: false,
      kod: 'iade_faturasi',
      hata: 'Bu bir iade faturası; stoğa alınmaz. Ürünleri depoya geri gönderdiyseniz "Depoya İade" ekranından işleyin.'
    };
  }
  if (tur === 'fiyat_farki') {
    return {
      izinli: false,
      kod: 'fiyat_farki_faturasi',
      hata: 'Bu bir fiyat farkı faturası; mal gelmediği için stoğa alınmaz. Borcu Tedarikçiler ekranında fatura olarak işleyin.'
    };
  }
  if (tur === 'irsaliye') {
    return {
      izinli: false,
      kod: 'irsaliye_stoga_alinmaz',
      hata: 'İrsaliye mal alış faturası değildir; doğrudan mal stok girişi olarak işlenemez.'
    };
  }
  if (tur === 'hizmet') {
    return {
      izinli: false,
      kod: 'hizmet_stoga_alinmaz',
      hata: 'Hizmet faturası mal stok girişi olarak stoğa alınmaz; tedarikçi cari hesabına işleyin.'
    };
  }
  return {
    izinli: false,
    kod: 'genel_gider_stoga_alinmaz',
    hata: 'Genel gider faturası mal stok girişi olarak stoğa alınmaz.'
  };
}

function cariyeIslenebilirMi(fatura) {
  if (fatura && fatura.para_birimi !== 'TRY') return {
    izinli: false, kod: 'fatura_doviz',
    hata: 'Dövizli veya para birimi belirsiz fatura tedarikçi hesabına işlenemez. Tedarikçi borcu yalnız TL ile işlenir.'
  };
  const tur = belgeTuruOku(fatura);
  if (tur === 'alis') {
    return {
      izinli: false,
      kod: 'fiyat_farki_degil',
      hata: 'Alış faturası bu yolla işlenmez; alış faturası stoğa alınarak işlenir'
    };
  }
  if (tur === 'irsaliye') {
    return {
      izinli: false,
      kod: 'irsaliye_cariye_islenmez',
      hata: 'İrsaliye mali borç belgesi değildir; tedarikçi cari hesabına işlenemez.'
    };
  }
  return { izinli: true, belge_turu: tur };
}

function iadeNedeniCoz(deger) {
  if (deger === undefined || deger === null || deger === '') return { neden: null };
  if (typeof deger !== 'string' || !IADE_NEDENLERI.includes(deger)) {
    return { hata: 'İade nedeni geçersiz' };
  }
  return { neden: deger };
}

function opsiyonelTutarKurus(deger, ad) {
  if (deger === undefined) return { var: false, deger: null };
  if (deger === null || deger === '') return { var: true, deger: null };
  if (typeof deger !== 'number' && typeof deger !== 'string') return { hata: `${ad} geçerli bir tutar olmalı` };
  const k = kurus(deger);
  if (k === null || MUTLAK_BIGINT(k) > 100000000000n) return { hata: `${ad} geçerli bir tutar olmalı` };
  return { var: true, deger: k };
}

function fiyatFarkiCoz(girdi = {}, mevcut = null, belgeTuru = 'alis') {
  const yonVar = girdi.fiyat_farki_yonu !== undefined;
  const matrahOku = opsiyonelTutarKurus(girdi.fiyat_farki_matrah, 'Fiyat farkı matrahı');
  if (matrahOku.hata) return { hata: matrahOku.hata };
  const kdvOku = opsiyonelTutarKurus(girdi.fiyat_farki_kdv, 'Fiyat farkı KDV tutarı');
  if (kdvOku.hata) return { hata: kdvOku.hata };
  const toplamOku = opsiyonelTutarKurus(girdi.fiyat_farki_toplam, 'Fiyat farkı toplamı');
  if (toplamOku.hata) return { hata: toplamOku.hata };

  if (belgeTuru !== 'fiyat_farki') {
    if ((yonVar && girdi.fiyat_farki_yonu !== null && girdi.fiyat_farki_yonu !== '')
      || (matrahOku.var && matrahOku.deger !== null)
      || (kdvOku.var && kdvOku.deger !== null)
      || (toplamOku.var && toplamOku.deger !== null)) {
      return { hata: 'Fiyat farkı alanları yalnızca fiyat farkı belgelerinde kullanılabilir' };
    }
    return {
      fiyat_farki_yonu: null,
      fiyat_farki_matrah: null,
      fiyat_farki_kdv: null,
      fiyat_farki_toplam: null
    };
  }

  let yon = null;
  if (yonVar && girdi.fiyat_farki_yonu !== null && girdi.fiyat_farki_yonu !== '') {
    if (typeof girdi.fiyat_farki_yonu !== 'string' || !FIYAT_FARKI_YONLERI.includes(girdi.fiyat_farki_yonu)) {
      return { hata: 'Fiyat farkı yönü "borc_artiran" veya "borc_azaltan" olmalıdır' };
    }
    yon = girdi.fiyat_farki_yonu;
  }

  const hamMatrah = matrahOku.var ? matrahOku.deger : kurus(girdi.kdv_haric !== undefined ? girdi.kdv_haric : mevcut?.fiyat_farki_matrah ?? mevcut?.kdv_haric);
  const hamKdv = kdvOku.var ? kdvOku.deger : kurus(girdi.kdv !== undefined ? girdi.kdv : mevcut?.fiyat_farki_kdv ?? mevcut?.kdv);
  let hamToplam = toplamOku.var ? toplamOku.deger : kurus(girdi.toplam !== undefined ? girdi.toplam : mevcut?.fiyat_farki_toplam ?? mevcut?.toplam);

  if (!yon) {
    const isaretKaynagi = hamToplam ?? hamMatrah ?? hamKdv;
    if (isaretKaynagi !== null && isaretKaynagi < 0n) yon = 'borc_azaltan';
    else if (mevcut?.fiyat_farki_yonu && FIYAT_FARKI_YONLERI.includes(mevcut.fiyat_farki_yonu)) yon = mevcut.fiyat_farki_yonu;
    else yon = 'borc_artiran';
  }

  const absMatrah = hamMatrah === null ? null : MUTLAK_BIGINT(hamMatrah);
  const absKdv = hamKdv === null ? null : MUTLAK_BIGINT(hamKdv);
  let absToplam = hamToplam === null ? null : MUTLAK_BIGINT(hamToplam);

  if (absToplam === null && absMatrah !== null && absKdv !== null) {
    absToplam = absMatrah + absKdv;
  }
  if (absMatrah !== null && absKdv !== null && absToplam !== null) {
    const fark = MUTLAK_BIGINT(absMatrah + absKdv - absToplam);
    if (fark > 1n) {
      return { hata: 'Fiyat farkı matrah ve KDV toplamı belge toplamıyla uyuşmuyor' };
    }
  }

  const isaret = yon === 'borc_azaltan' ? -1n : 1n;
  const matrah = absMatrah === null ? null : para(isaret * absMatrah);
  const kdv = absKdv === null ? null : para(isaret * absKdv);
  const toplam = absToplam === null ? null : para(isaret * absToplam);

  return {
    fiyat_farki_yonu: yon,
    fiyat_farki_matrah: matrah,
    fiyat_farki_kdv: kdv,
    fiyat_farki_toplam: toplam,
    kdv_haric: matrah,
    kdv,
    toplam
  };
}

function kaynakFaturaDogrula(subeId, faturaId, kaynakFaturaId, belgeTuru) {
  if (kaynakFaturaId === undefined || kaynakFaturaId === null || kaynakFaturaId === '') {
    return { kaynak_fatura_id: null };
  }
  if (!['iade', 'fiyat_farki'].includes(belgeTuru)) {
    return { durum: 400, hata: 'Orijinal belge bağlantısı yalnızca iade veya fiyat farkı belgelerinde kullanılabilir' };
  }
  const hedefId = Number(kaynakFaturaId);
  if (!Number.isSafeInteger(hedefId) || hedefId <= 0) {
    return { durum: 400, hata: 'Orijinal fatura kimliği geçersiz' };
  }
  if (faturaId && hedefId === faturaId) {
    return { durum: 400, hata: 'Belge kendisine bağlanamaz' };
  }
  const kaynak = db.prepare('SELECT id, sube_id, belge_tipi, belge_turu, iptal_tarihi FROM faturalar WHERE id = ? AND sube_id = ?').get(hedefId, subeId);
  if (!kaynak) {
    return { durum: 404, hata: 'Bağlanacak orijinal alış faturası bulunamadı' };
  }
  if (kaynak.iptal_tarihi) {
    return { durum: 409, kod: 'kaynak_fatura_iptal', hata: 'İptal edilmiş bir alış faturasına bağlantı kurulamaz' };
  }
  if (belgeTuruOku(kaynak) !== 'alis') {
    return { durum: 400, hata: 'Orijinal belge normal alış faturası olmalıdır' };
  }
  return { kaynak_fatura_id: kaynak.id };
}

function iadeKalemleriniDogrula(subeId, faturaId, belgeTuru, kaynakFaturaId, kalemler = []) {
  const istenenler = new Map();
  let cikarilanKaynakFaturaId = kaynakFaturaId ?? null;

  for (let i = 0; i < kalemler.length; i++) {
    const k = kalemler[i] || {};
    const satirNo = i + 1;
    const nedenSonuc = iadeNedeniCoz(k.iade_nedeni);
    if (nedenSonuc.hata) return { durum: 400, hata: `${satirNo}. satır: ${nedenSonuc.hata}` };
    if (nedenSonuc.neden && belgeTuru !== 'iade') {
      return { durum: 400, hata: `${satirNo}. satır: İade nedeni yalnızca iade faturalarında kullanılabilir` };
    }
    if (k.kaynak_kalem_id === undefined || k.kaynak_kalem_id === null || k.kaynak_kalem_id === '') continue;
    if (!['iade', 'fiyat_farki'].includes(belgeTuru)) {
      return { durum: 400, hata: `${satirNo}. satır: Orijinal satır bağlantısı yalnızca iade veya fiyat farkı belgelerinde kullanılabilir` };
    }
    const hedefKalemId = Number(k.kaynak_kalem_id);
    if (!Number.isSafeInteger(hedefKalemId) || hedefKalemId <= 0) {
      return { durum: 400, hata: `${satirNo}. satır: Orijinal satır kimliği geçersiz` };
    }
    const orijinal = db.prepare(
      `SELECT k.id, k.fatura_id, k.urun_adi, k.miktar, k.mf, f.sube_id, f.belge_tipi, f.belge_turu, f.iptal_tarihi
       FROM fatura_kalemleri k JOIN faturalar f ON f.id = k.fatura_id
       WHERE k.id = ? AND f.sube_id = ?`
    ).get(hedefKalemId, subeId);
    if (!orijinal) {
      return { durum: 404, hata: `${satirNo}. satır: Bağlanacak orijinal fatura satırı bulunamadı` };
    }
    if (orijinal.iptal_tarihi) {
      return { durum: 409, kod: 'kaynak_fatura_iptal', hata: `${satirNo}. satır: İptal edilmiş alış faturasının satırına bağlanamaz` };
    }
    if (belgeTuruOku(orijinal) !== 'alis') {
      return { durum: 400, hata: `${satirNo}. satır: Orijinal satır normal alış faturasına ait olmalıdır` };
    }
    if (faturaId && orijinal.fatura_id === faturaId) {
      return { durum: 400, hata: `${satirNo}. satır: Belge kendi satırına bağlanamaz` };
    }
    if (cikarilanKaynakFaturaId !== null && orijinal.fatura_id !== cikarilanKaynakFaturaId) {
      return { durum: 400, hata: `${satirNo}. satır: Orijinal satır seçilen kaynak alış faturasına ait değil` };
    }
    if (cikarilanKaynakFaturaId === null) cikarilanKaynakFaturaId = orijinal.fatura_id;

    if (belgeTuru === 'iade') {
      const miktarOlcek = olcekle((Number(k.miktar) || 0) + (Number(k.mf) || 0));
      if (miktarOlcek <= 0) {
        return { durum: 400, hata: `${satirNo}. satır: İade miktarı sıfırdan büyük olmalıdır` };
      }
      const onceki = istenenler.get(hedefKalemId) || { orijinal, toplamOlcek: 0 };
      onceki.toplamOlcek += miktarOlcek;
      istenenler.set(hedefKalemId, onceki);
    }
  }

  if (belgeTuru === 'iade' && istenenler.size > 0) {
    const oncekiIadeSorgu = db.prepare(
      `SELECT COALESCE(SUM(COALESCE(k.miktar, 0) + COALESCE(k.mf, 0)), 0) AS toplam
       FROM fatura_kalemleri k JOIN faturalar f ON f.id = k.fatura_id
       WHERE f.sube_id = ? AND f.iptal_tarihi IS NULL
         AND COALESCE(f.belge_turu, f.belge_tipi, 'alis') = 'iade'
         AND f.id <> ?
         AND k.kaynak_kalem_id = ?`
    );
    for (const [hedefKalemId, kayit] of istenenler.entries()) {
      const orijinalOlcek = olcekle((Number(kayit.orijinal.miktar) || 0) + (Number(kayit.orijinal.mf) || 0));
      const oncekiIade = oncekiIadeSorgu.get(subeId, faturaId || 0, hedefKalemId).toplam;
      const oncekiOlcek = olcekle(oncekiIade);
      const kalanOlcek = Math.max(0, orijinalOlcek - oncekiOlcek);
      if (oncekiOlcek + kayit.toplamOlcek > orijinalOlcek) {
        return {
          durum: 409,
          kod: 'fazla_iade',
          hata: `"${kayit.orijinal.urun_adi}" satırı için fazla iade reddedildi (kalan en fazla ${olcekten(kalanOlcek)}, istenen ${olcekten(kayit.toplamOlcek)}).`,
          detay: {
            kaynak_kalem_id: hedefKalemId,
            orijinal_miktar: olcekten(orijinalOlcek),
            onceki_iade: olcekten(oncekiOlcek),
            kalan_miktar: olcekten(kalanOlcek),
            istenen_miktar: olcekten(kayit.toplamOlcek)
          }
        };
      }
    }
  }

  return { ok: true, kaynak_fatura_id: cikarilanKaynakFaturaId };
}

function iadeOzeti(fatura, kalemler = []) {
  if (!fatura || belgeTuruOku(fatura) !== 'iade') return null;
  const toplamMiktar = olcekten(
    kalemler.reduce((t, k) => t + olcekle((Number(k.miktar) || 0) + (Number(k.mf) || 0)), 0)
  );
  const toplamKurus = kurus(fatura.toplam);
  const kdvHaricKurus = kurus(fatura.kdv_haric);
  const kdvKurus = kurus(fatura.kdv);
  return {
    kaynak_fatura_id: fatura.kaynak_fatura_id ?? null,
    iade_nedeni: fatura.iade_nedeni ?? null,
    iade_nedeni_adi: fatura.iade_nedeni ? IADE_NEDEN_ADI[fatura.iade_nedeni] || fatura.iade_nedeni : null,
    miktar: toplamMiktar,
    kdv_haric: kdvHaricKurus === null ? null : para(MUTLAK_BIGINT(kdvHaricKurus)),
    kdv: kdvKurus === null ? null : para(MUTLAK_BIGINT(kdvKurus)),
    toplam: toplamKurus === null ? null : para(MUTLAK_BIGINT(toplamKurus)),
    cari_etkisi: toplamKurus === null ? null : para(-MUTLAK_BIGINT(toplamKurus)),
    gercek_odeme: false
  };
}

function aktifOdemeTahsisiVarMi(subeId, tedarikciId, hareketId) {
  return db.prepare(
    `SELECT t.odeme_id, t.tutar_kurus
     FROM tedarikci_odeme_tahsisleri t
     WHERE t.sube_id = ? AND t.tedarikci_id = ? AND (t.fatura_hareket_id = ? OR t.odeme_id = ?)
       AND NOT EXISTS (
         SELECT 1 FROM tedarikci_hareketleri r
         WHERE r.sube_id = t.sube_id AND r.ters_odeme_id = t.odeme_id
       )
     LIMIT 1`
  ).get(subeId, tedarikciId, hareketId, hareketId) || null;
}

// h takma adlı tedarikçi hareketinin ters kaydı yok (kendisi de ters kayıt değil)
const TERSLENMEMIS = `h.ters_hareket_id IS NULL AND h.ters_odeme_id IS NULL AND NOT EXISTS (
  SELECT 1 FROM tedarikci_hareketleri r WHERE r.sube_id = h.sube_id AND (r.ters_hareket_id = h.id OR r.ters_odeme_id = h.id))`;

// Aynı depoya aynı belge numarasıyla borçtan düşülmüş, geri alınmamış iade (Depoya İade ekranı ya da iade faturası)
const belgeNoSade = (no) => String(no ?? '').replace(/\s+/g, '').toUpperCase().replace(/İ/g, 'I');
function ayniIadeHareketi(subeId, tedarikciId, belgeNo) {
  const no = belgeNoSade(belgeNo);
  if (!no) return null;
  return db.prepare(`SELECT h.id, h.tutar, h.belge_no, h.belge_tarihi, h.fatura_id FROM tedarikci_hareketleri h
    WHERE h.sube_id = ? AND h.tedarikci_id = ? AND h.tip = 'odeme' AND h.odeme_sekli = 'iade' AND h.belge_no IS NOT NULL
      AND ${TERSLENMEMIS} ORDER BY h.id`).all(subeId, tedarikciId).find((h) => belgeNoSade(h.belge_no) === no) || null;
}

// Aynı depoya aynı fatura numarasıyla yazılmış, geri alınmamış borç (onaylı fatura, mal kabul ya da elle giriş)
// yalnizElle: mal kabule ya da faturaya bağlı olmayan, cari ekranında elle yazılmış borçlar
function ayniFaturaBorcu(subeId, tedarikciId, belgeNo, { yalnizElle = false } = {}) {
  const no = faturaNoAnahtari(belgeNo);
  if (!no) return null;
  const satirlar = db.prepare(`SELECT h.tutar, h.belge_no, h.belge_tarihi FROM tedarikci_hareketleri h
    WHERE h.sube_id = ? AND h.tedarikci_id = ? AND h.tip = 'fatura' AND h.belge_no IS NOT NULL AND ${TERSLENMEMIS}
      ${yalnizElle ? `AND h.tutar > 0 AND h.mal_kabul_id IS NULL AND h.fatura_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM faturalar f WHERE f.sube_id = h.sube_id AND f.tedarikci_hareket_id = h.id)` : ''} ORDER BY h.id`)
    .iterate(subeId, tedarikciId);
  for (const h of satirlar) if (faturaNoAnahtari(h.belge_no) === no) return h;
  return null;
}

// kaynakKilidiSerbest: asıl satır kilitli dönemdeyse de yalnız bugüne ters kayıt yazılır (kilitli dönemin tutarı değişmez)
function cariTersKayitOlustur({ hareket, subeId, kullanici, gerekce, faturaId = null, tersAnahtar, kaynakTarihFallback = null, kaynakKilidiSerbest = false }) {
  if (!hareket || hareket.sube_id !== subeId) {
    return { durum: 404, kod: 'cari_hareket_yok', hata: 'Bağlı tedarikçi hareketi bulunamadı.' };
  }
  if (hareket.ters_hareket_id || hareket.ters_odeme_id) {
    return { durum: 409, kod: 'ters_kayit_terslenemez', hata: 'Ters kayıt hareketi yeniden terslenemez.' };
  }
  if (hareket.cek_senet_id) {
    return { durum: 409, kod: 'cek_senet', hata: 'Bu ödeme çek/senet kaydından geldi; Çek / Senet ekranından geri alın.' };
  }
  const mevcutTers = db.prepare(
    'SELECT id FROM tedarikci_hareketleri WHERE sube_id = ? AND (ters_hareket_id = ? OR ters_odeme_id = ? OR (? IS NOT NULL AND belge_anahtari = ?)) LIMIT 1'
  ).get(subeId, hareket.id, hareket.id, tersAnahtar ?? null, tersAnahtar ?? null);
  if (mevcutTers) {
    return {
      durum: 409,
      kod: 'ters_islem_zaten_uygulandi',
      hata: 'Bu hareket için ters kayıt daha önce oluşturuldu; ikinci kez uygulanamaz.',
      ters_hareket_id: mevcutTers.id
    };
  }
  const belgeTarihi = yerelGun();
  const adayTarih = [hareket.belge_tarihi, kaynakTarihFallback, String(hareket.tarih || '').slice(0, 10)]
    .find((t) => GUN_DENETIMI.test(String(t || '')));
  const kaynakTarih = adayTarih || null;
  for (const tarih of [kaynakKilidiSerbest ? null : kaynakTarih, belgeTarihi]) {
    if (!tarih) continue;
    if (kilitliMi(tarih)) {
      const kilit = kilitTarihi();
      return {
        durum: 409,
        kod: 'donem_kilitli',
        donem_kilidi: kilit,
        hata: `${kilit.split('-').reverse().join('.')} tarihine kadarki dönem kilitli — ters kayıt oluşturulamaz.`
      };
    }
  }
  // Faturayla birlikte otomatik yazılan peşin ödeme borçla birlikte geri alınır (elle yapılan ödemeler dokunulmaz)
  const pesinGeri = hareket.tip === 'fatura' ? require('./odemeSekliServis').pesinOdemeGeriAl({ hareketId: hareket.id, subeId, kullaniciId: kullanici?.id ?? null }) : null;
  if (pesinGeri?.hata) return { durum: 409, ...pesinGeri };
  const tahsis = aktifOdemeTahsisiVarMi(subeId, hareket.tedarikci_id, hareket.id);
  if (tahsis) {
    return {
      durum: 409,
      kod: 'kapanmis_cari_kayit',
      hata: 'Bu cari kayıt aktif bir ödeme tahsisine bağlı; önce ilgili ödemeyi geri alın.',
      odeme_id: tahsis.odeme_id
    };
  }
  // Kasadan yapılan ödemenin kasa çıkışı da geri alınır
  const kasaEngeli = require('./depoKasaCikisi').geriAl(hareket.id, subeId);
  if (kasaEngeli) return { durum: 409, ...kasaEngeli };

  // İade hareketi cariDonem'de -|tutar| etki eder; ters kaydı tip='fatura' ve +|tutar| olarak tam sıfırlar.
  // Fiyat farkı ve diğer fatura hareketleri tip='fatura' ve -tutar olarak tam sıfırlar.
  const tutar = y2(hareket.tutar);
  const tersTutar = hareket.odeme_sekli === 'iade' || hareket.tip === 'odeme'
    ? Math.abs(tutar)
    : y2(-tutar);
  const tersKdvHaric = hareket.kdv_haric != null ? y2(-hareket.kdv_haric) : null;
  const tersKdv = hareket.kdv != null ? y2(-hareket.kdv) : null;
  const hedefFaturaId = faturaId ?? hareket.fatura_id ?? null;
  const etiket = hedefFaturaId ? `Ters işlem (Fatura #${hedefFaturaId})` : `Ters işlem (Hareket #${hareket.id})`;
  const aciklama = `${etiket}: ${gerekce}`.slice(0, 300);

  const tersHareketId = Number(db.prepare(
    `INSERT INTO tedarikci_hareketleri (
       tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, vade_tarihi,
       aciklama, kullanici_id, belge_anahtari, fatura_id, kaynak_fatura_id, ters_hareket_id, kdv_haric, kdv
     ) VALUES (?, ?, 'fatura', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    hareket.tedarikci_id,
    subeId,
    tersTutar,
    hareket.belge_no,
    belgeTarihi,
    hareket.vade_tarihi,
    aciklama,
    kullanici?.id ?? null,
    tersAnahtar ?? `ters:hareket:${hareket.id}`,
    hedefFaturaId,
    hareket.kaynak_fatura_id ?? null,
    hareket.id,
    tersKdvHaric,
    tersKdv
  ).lastInsertRowid);

  return { ok: true, tersHareketId, tersTutar, belgeTarihi };
}

module.exports = {
  TERSLENMEMIS,
  ayniIadeHareketi,
  ayniFaturaBorcu,
  belgeNoSade,
  ESKI_BELGE_TIPLERI,
  EK_BELGE_TURLERI,
  TUM_BELGE_TURLERI,
  BELGE_ADI,
  BELGE_KISA,
  IADE_NEDENLERI,
  IADE_NEDEN_ADI,
  FIYAT_FARKI_YONLERI,
  belgeTuruOku,
  belgeTuruCoz,
  stogaAlinabilirMi,
  cariyeIslenebilirMi,
  iadeNedeniCoz,
  fiyatFarkiCoz,
  kaynakFaturaDogrula,
  iadeKalemleriniDogrula,
  iadeOzeti,
  aktifOdemeTahsisiVarMi,
  cariTersKayitOlustur
};
