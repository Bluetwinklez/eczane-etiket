const { yerelGun, sqlYerelGun } = require('../zaman');
const express = require('express');
const { db } = require('../db');
const { partiGiris } = require('../partiler');
const { gtinAnahtar, kodlariCoz, seriDurumu, transferKutusu, hareketYaz } = require('../its');
const { dosyadanFatura } = require('../eFatura');
const { satirMaliyeti, faturaSatirMaliyetleri, kurus, para, bolYuvarla } = require('../faturaMaliyet');
const { stogaAlinabilirMi, TERSLENMEMIS } = require('../faturaHareketi');
const { subeErisimi } = require('../subeErisim');
const { sadelestir } = require('../ilacBilgi');
const { belgeAdaylari, belgeAnahtari, ozetle } = require('../faturaKimligi');
const { faturaYetki, baslikKontrolu, revizyonOku, sayfaOnbellekBasliklari, gerekceOku, anlikGoruntu, revizyonArtir, olayKaydet } = require('../faturaGecmisi');
const { malKabulGeriAl } = require('../malKabulGeriAl');
const { adaylariBul, faturayaBagla } = require('../malKabulBaglama');
const { kabulBorcuYaz } = require('../malKabulBorc');
const FT = require('../faturaTedarikcisi');
const { alisFiyatiKarari, satirKurusu, teslimFiyatlari, bekleyenleriYaz } = require('../alisFiyati');
const { elleTutarsizSatir } = require('../faturaKontrol');
const KOLI = require('../koliCarpani');
const { faturadanOgren } = require('../listeFiyati');
const SKT = require('../sktUyari');

const Rehber = require('../ilacRehberi');

const router = express.Router();
const listedeBul = (barkod) => {
  const t = Rehber.bul(barkod);
  return t && { barkod: t.barkod, ad: t.ad, durum: t.durum };
};
const TARIH = require('../zaman').GUN_DENETIMI;
const BINLIK_METIN = /^[1-9]\d{0,2}(\.\d{3})+$/;
const { EN_BUYUK_ADET } = require('../sabitler').URUN_SINIRLARI;
const { iskontoFiyatta } = require('../../public/mobil/sayi-oku.js');
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const pozitifTamSayi = (v) => {
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  if (typeof v === 'string' && !v.trim()) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

function yuvarla(n) {
  return Math.round(n * 100) / 100;
}

function psfUyarisi(psf, ilac) {
  const eski = kurus(ilac?.satis_fiyati), yeni = kurus(psf);
  if (eski === null || eski < 0n || yeni === null || yeni <= 0n || yeni > 1_000_000_000n) return null;
  const fark = yeni - eski;
  if (fark >= -1n && fark <= 1n) return null;
  return { ilac_id: ilac.id, ad: ilac.ad, eski_fiyat: para(eski), yeni_fiyat: para(yeni),
    degisim_yuzde: eski > 0n ? para(bolYuvarla(fark * 10000n, eski)) : null };
}

function psfUyarilari(faturaId) {
  return faturaSatirlari(faturaId).flatMap((k) => {
    const ilac = db.prepare('SELECT id, ad, satis_fiyati FROM ilaclar WHERE id = ?').get(k.eslesen_id);
    const uyari = psfUyarisi(k.psf, ilac);
    return uyari ? [{ ...uyari, fatura_id: faturaId, fatura_kalem_id: k.id }] : [];
  });
}

router.get('/psf-uyarilari/:faturaId', faturaYetki('goruntule'), (req, res) => {
  sayfaOnbellekBasliklari(res);
  const f = db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(pozitifTamSayi(req.params.faturaId) || 0, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  res.json(f.para_birimi === 'TRY' && !f.iptal_tarihi && stogaAlinabilirMi(f).izinli ? psfUyarilari(f.id) : []);
});

// PSF yalnızca kayıtlı belgeden alınır; istemci fiyat veya ürün seçemez.
router.post('/psf-guncelle', faturaYetki('stok_aktar'), baslikKontrolu, (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const faturaId = pozitifTamSayi(req.body.fatura_id), kalemId = pozitifTamSayi(req.body.fatura_kalem_id);
  const eski = kurus(req.body.eski_fiyat), beklenen = kurus(req.body.yeni_fiyat);
  if (!faturaId || !kalemId || eski === null || beklenen === null) return res.status(400).json({ error: 'PSF bilgisi geçersiz' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const f = db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, req.user.sube_id);
    if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
    if (f.iptal_tarihi || !stogaAlinabilirMi(f).izinli || f.para_birimi !== 'TRY') return res.status(409).json({ error: 'PSF yalnızca geçerli TL alış faturasından güncellenebilir' });
    const k = faturaSatirlari(f.id).find((s) => s.id === kalemId);
    const ilac = k && db.prepare('SELECT id, ad, satis_fiyati FROM ilaclar WHERE id = ?').get(k.eslesen_id);
    if (!ilac) return res.status(404).json({ error: 'Eşleşmiş fatura satırı bulunamadı' });
    if (kurus(ilac.satis_fiyati) !== eski || kurus(k.psf) !== beklenen) return res.status(409).json({ error: 'Fiyat veya fatura satırı değişti; önizlemeyi yeniden açın' });
    const uyari = psfUyarisi(k.psf, ilac);
    if (!uyari) return res.status(409).json({ error: 'Güncellenecek PSF farkı yok' });
    db.prepare('UPDATE ilaclar SET satis_fiyati = ? WHERE id = ?').run(uyari.yeni_fiyat, ilac.id);
    db.prepare('INSERT INTO fiyat_gecmisi (ilac_id, eski_fiyat, yeni_fiyat) VALUES (?, ?, ?)').run(ilac.id, ilac.satis_fiyati, uyari.yeni_fiyat);
    olayKaydet({ faturaId: f.id, subeId: f.sube_id, revizyon: f.revizyon, islemTuru: 'psf_guncelle', kullanici: req.user,
      faturaNo: f.fatura_no, gerekce: 'Fatura PSF’si kullanıcı isteğiyle kataloğa uygulandı',
      onceki: { ilac_id: ilac.id, fatura_kalem_id: k.id, satis_fiyati: ilac.satis_fiyati },
      sonraki: { ilac_id: ilac.id, fatura_kalem_id: k.id, satis_fiyati: uyari.yeni_fiyat } });
    db.exec('COMMIT');
    res.json({ ok: true, ...uyari });
  } catch {
    res.status(500).json({ error: 'PSF güncellenemedi' });
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
});

// Otomatik stok girişinde katalogda eski kalan alış fiyatları kullanıcı isteyince yazılır
router.post('/alis-fiyati-uygula', faturaYetki('stok_aktar'), baslikKontrolu, (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const faturaId = pozitifTamSayi(req.body.fatura_id);
  if (!faturaId) return res.status(400).json({ error: 'Fatura bilgisi geçersiz' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const f = db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, req.user.sube_id);
    if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
    const { soru, degisen } = bekleyenleriYaz(f.id, f.sube_id, req.body.alis_dususu_onay);
    if (soru) return res.status(409).json(soru);
    const fiyatlar = (alan) => degisen.map((a) => ({ ilac_id: a.ilac_id, ad: a.ad, alis_fiyati: a[alan] }));
    if (degisen.length) olayKaydet({ faturaId: f.id, subeId: f.sube_id, revizyon: f.revizyon, islemTuru: 'alis_fiyati_uygula', kullanici: req.user,
      faturaNo: f.fatura_no, gerekce: 'Faturadaki alış fiyatları kullanıcı isteğiyle kataloğa yazıldı',
      onceki: { alis_fiyatlari: fiyatlar('eski') }, sonraki: { alis_fiyatlari: fiyatlar('yeni') } });
    db.exec('COMMIT');
    res.json({ ok: true, degisen: degisen.map(({ ilac_id, ad, eski, yeni }) => ({ ilac_id, ad, eski, yeni })) });
  } catch {
    res.status(500).json({ error: 'Alış fiyatları yazılamadı' });
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
});

// Teslim edilmiş ücretli kutuların fatura borcundaki birikimli payı. Maliyet tercihi ve MF borcu değiştirmez.
// Birikimli payların farkı alınır; parçalı teslimde yuvarlama kaybı oluşmaz ve tamamında başlık toplamı korunur.
function faturaBorcPayi(fatura, kalemler, teslimler) {
  const toplam = kurus(fatura?.toplam);
  if (toplam === null || toplam < 0n || !kalemler.length) return null;
  if (toplam === 0n) return 0n;
  if (kalemler.every((k) => teslimler.get(k.id).adet >= k.adet)) return toplam;
  let agirlik = 0n, teslim = 0n;
  for (const k of kalemler) {
    if (!k.adet) continue;
    const tutar = kurus(satirMaliyeti({ ...k, kdv_orani: k.kdv_orani ?? 0 }).kdv_dahil);
    if (tutar === null || tutar < 0n) return null;
    agirlik += tutar;
    teslim += bolYuvarla(tutar * BigInt(teslimler.get(k.id).adet), BigInt(k.adet));
  }
  return agirlik > 0n ? bolYuvarla(toplam * teslim, agirlik) : null;
}

function kabulGetir(id) {
  const k = db
    .prepare(
      `SELECT mk.*, t.firma_adi AS tedarikci_adi, u.ad_soyad AS kullanici_adi
       FROM mal_kabulleri mk
       LEFT JOIN tedarikciler t ON t.id = mk.tedarikci_id
       LEFT JOIN kullanicilar u ON u.id = mk.kullanici_id
       WHERE mk.id = ?`
    )
    .get(id);
  if (!k) return null;
  k.sonradan_baglandi = Boolean(k.baglama_verisi);
  delete k.baglama_verisi;
  k.kalemler = db
    .prepare(
      `SELECT mkk.*, i.ad AS ilac_adi FROM mal_kabul_kalemleri mkk JOIN ilaclar i ON i.id = mkk.ilac_id
       WHERE mkk.mal_kabul_id = ? ORDER BY mkk.id`
    )
    .all(id);
  return k;
}

router.get('/', faturaYetki('goruntule'), (req, res) => {
  let sql = `
    SELECT mk.*, t.firma_adi AS tedarikci_adi, u.ad_soyad AS kullanici_adi,
           (SELECT COUNT(*) FROM mal_kabul_kalemleri WHERE mal_kabul_id = mk.id) AS kalem_sayisi,
           (SELECT SUM(adet + mf) FROM mal_kabul_kalemleri WHERE mal_kabul_id = mk.id) AS toplam_adet
    FROM mal_kabulleri mk
    LEFT JOIN tedarikciler t ON t.id = mk.tedarikci_id
    LEFT JOIN kullanicilar u ON u.id = mk.kullanici_id
    WHERE 1=1`;
  const subeId = req.user.rol === 'admin' && req.query.sube_id ? Number(req.query.sube_id) : req.user.sube_id;
  sql += ' AND mk.sube_id = ?';
  const params = [subeId];
  sql += ' ORDER BY mk.id DESC LIMIT 200';
  res.json(db.prepare(sql).all(...params).map((k) => ({ ...k, baglama_verisi: undefined, sonradan_baglandi: Boolean(k.baglama_verisi) })));
});

// Kısa miat uyarı sınırı (ay, şube başına)
router.get('/skt-uyari', faturaYetki('goruntule'), (req, res) => res.json({ ay: SKT.ayOku(req.user.sube_id), varsayilan: SKT.VARSAYILAN_AY }));
router.put('/skt-uyari', faturaYetki('stok_aktar'), baslikKontrolu, (req, res) => {
  const ay = duzNesneMi(req.body) && req.body.ay !== '' && req.body.ay !== null ? Number(req.body.ay) : NaN;
  if (!SKT.ayGecerli(ay)) return res.status(400).json({ error: `SKT uyarısı 0 ile ${SKT.EN_COK_AY} ay arasında tam sayı olmalı` });
  SKT.ayYaz(req.user.sube_id, ay);
  res.json({ ay, varsayilan: SKT.VARSAYILAN_AY });
});

// "1 koli = N kutu": stok girişi kaydedilince depo + ürün + birim başına hatırlanır; o zamana kadar bekler. Kayıtlı faturada depo ve birim faturadan okunur. kutu_adedi null: siler.
router.put('/koli-carpani', faturaYetki('stok_aktar'), baslikKontrolu, (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const b = req.body;
  const ilacId = pozitifTamSayi(b.ilac_id);
  if (!ilacId || !db.prepare('SELECT 1 FROM ilaclar WHERE id = ?').get(ilacId)) return res.status(400).json({ error: 'Ürün geçersiz' });
  const kutuAdedi = b.kutu_adedi === null ? null : pozitifTamSayi(b.kutu_adedi);
  if (b.kutu_adedi !== null && !KOLI.carpanGecerli(kutuAdedi)) return res.status(400).json({ error: `Kutu adedi 1 ile ${KOLI.EN_BUYUK_CARPAN.toLocaleString('tr-TR')} arasında tam sayı olmalı` });
  let fatura = { tedarikci_vkn: b.tedarikci_vkn, tedarikci_ad: b.tedarikci_ad, fatura_no: b.fatura_no, ettn: b.ettn };
  let birimAdi = b.birim;
  if (b.fatura_id != null) {
    fatura = db.prepare('SELECT id, mal_kabul_id, tedarikci_vkn, tedarikci_ad FROM faturalar WHERE id = ? AND sube_id = ?').get(pozitifTamSayi(b.fatura_id) || 0, req.user.sube_id);
    const kalem = fatura && db.prepare('SELECT id, birim FROM fatura_kalemleri WHERE id = ? AND fatura_id = ?').get(pozitifTamSayi(b.fatura_kalem_id) || 0, fatura.id);
    if (!kalem) return res.status(404).json({ error: 'Fatura satırı bulunamadı' });
    if (KOLI.satirKilitli(fatura, kalem.id)) return res.status(409).json({ error: 'Bu satır stoğa alınmış; kutu adedi değiştirilemez. Yanlışsa önce stok girişini geri alın.', kod: 'koli_satiri_kilitli' });
    birimAdi = kalem.birim;
  }
  const tur = typeof birimAdi === 'string' ? KOLI.koliTuru(birimAdi) : null;
  if (!tur) return res.status(400).json({ error: 'Bu satırın birimi koli ya da paket değil' });
  if ([fatura.tedarikci_vkn, fatura.tedarikci_ad, fatura.fatura_no, fatura.ettn].some((v) => v != null && typeof v !== 'string')
    || !KOLI.carpanBeklet({ subeId: req.user.sube_id, fatura, ilacId, tur, kutuAdedi, kullaniciId: req.user.id })) {
    return res.status(400).json({ error: 'Faturanın tedarikçisi yazılı değil; koli bilgisi kaydedilemedi' });
  }
  res.json({ ok: true, ilac_id: ilacId, birim: tur, kutu_adedi: kutuAdedi });
});

// Depo her kutuyu "paket" yazıyorsa bütün ürünlerinde 1 paket = 1 kutu sayılır. Yalnız paket ve yalnız 1; koli için yoktur.
router.put('/paket-varsayilani', faturaYetki('stok_aktar'), baslikKontrolu, (req, res) => {
  const b = req.body;
  if (!duzNesneMi(b) || typeof b.acik !== 'boolean') return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  if ((b.birim !== undefined && KOLI.koliTuru(b.birim) !== 'paket') || (b.kutu_adedi !== undefined && b.kutu_adedi !== 1)) {
    return res.status(400).json({ error: 'Depo geneli kayıt yalnız "1 paket = 1 kutu" için yapılabilir' });
  }
  const fatura = b.fatura_id == null ? { tedarikci_vkn: b.tedarikci_vkn, tedarikci_ad: b.tedarikci_ad }
    : db.prepare('SELECT tedarikci_vkn, tedarikci_ad FROM faturalar WHERE id = ? AND sube_id = ?').get(pozitifTamSayi(b.fatura_id) || 0, req.user.sube_id);
  if (!fatura) return res.status(404).json({ error: 'Fatura bulunamadı' });
  if ([fatura.tedarikci_vkn, fatura.tedarikci_ad].some((v) => v != null && typeof v !== 'string')
    || !KOLI.paketVarsayilaniYaz({ subeId: req.user.sube_id, fatura, acik: b.acik, kullaniciId: req.user.id })) {
    return res.status(400).json({ error: 'Faturanın tedarikçisi yazılı değil; paket bilgisi kaydedilemedi' });
  }
  res.json({ ok: true, acik: b.acik });
});

// Faturasız girilmiş malı sonradan gelen faturaya bağlama: adaylar ve bağlama
router.get('/faturasiz-adaylar', faturaYetki('stok_aktar'), (req, res) => {
  sayfaOnbellekBasliklari(res);
  const { kod, veri } = adaylariBul(pozitifTamSayi(req.query.fatura_id) || 0, req.user.sube_id);
  res.status(kod).json(veri);
});

router.post('/:id/faturaya-bagla', faturaYetki('stok_aktar'), baslikKontrolu, (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const kabulId = pozitifTamSayi(req.params.id);
  const faturaId = pozitifTamSayi(req.body.fatura_id);
  if (!kabulId || !faturaId) return res.status(400).json({ error: 'Giriş ya da fatura geçersiz' });
  let tedarikciId = req.body.tedarikci_id == null || req.body.tedarikci_id === '' ? null : pozitifTamSayi(req.body.tedarikci_id);
  if (req.body.tedarikci_id != null && req.body.tedarikci_id !== '' && !tedarikciId) return res.status(400).json({ error: 'Tedarikçi geçersiz' });
  const rev = revizyonOku(req, req.body);
  if (rev.hata) return res.status(400).json({ error: rev.hata });
  db.exec('BEGIN IMMEDIATE');
  try {
    const bagliOlmayan = db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, req.user.sube_id);
    const onceki = anlikGoruntu(bagliOlmayan);
    if (req.body.tedarikci_secimi != null && bagliOlmayan) {
      const secilen = FT.secimUygula(req.body.tedarikci_secimi, bagliOlmayan);
      if (secilen.hata) return res.status(secilen.durum).json(secilen.hata);
      tedarikciId = secilen.id;
    }
    const { kod, veri } = faturayaBagla({
      kabulId, faturaId, subeId: req.user.sube_id, kullanici: req.user, revizyon: rev.revizyon, tedarikciId,
      alisGuncelle: req.body.alis_fiyati_guncelle !== false, dususOnay: req.body.alis_dususu_onay, fazlaOnay: req.body.fazla_onay === true,
      mukerrerOnay: req.body.mukerrer_onay === true
    });
    if (kod !== 200 || veri.tekrar) return res.status(kod).json(veri);
    const f = db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, req.user.sube_id);
    const art = revizyonArtir(f.id, f.sube_id, f.revizyon);
    olayKaydet({ faturaId: f.id, subeId: f.sube_id, revizyon: art.revizyon, islemTuru: 'girise_bagla', kullanici: req.user, faturaNo: f.fatura_no,
      gerekce: `Daha önce girilen mal kabul #${kabulId} bu faturaya bağlandı`, onceki, sonraki: anlikGoruntu(f) });
    db.exec('COMMIT');
    res.json({ ...veri, fiyat_onerileri: fiyatOnerileri([], veri.degisen_fiyatlar), degisen_fiyatlar: undefined, revizyon: art.revizyon });
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
});

// e-Fatura (UBL-TR XML veya XML iceren ZIP): mal kabul formunu doldurmak icin onizleme
router.post('/e-fatura', faturaYetki('stok_aktar'), express.raw({ type: () => true, limit: '10mb' }), (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Dosya gönderilmedi' });
  let sonuc;
  try {
    sonuc = dosyadanFatura(req.body);
  } catch (err) {
    return res.status(400).json({ error: 'e-Fatura okunamadı: ' + err.message });
  }
  if (sonuc.fatura.para !== 'TRY') return res.status(409).json({
    error: 'Dövizli veya para birimi belirsiz fatura stoğa alınamaz. Stok maliyeti, alış fiyatı ve tedarikçi borcu yalnız TL ile işlenir.', kod: 'fatura_doviz'
  });
  res.json(onizlemeHazirla(sonuc, req.user.sube_id));
});

// Fatura gelmeden stoğa girilmiş aynı mal: aynı depo (iki taraftan biri boşsa da), aynı ürün ve toplam kutular, son 60 gün.
const FATURASIZ_KABUL_GUNU = 60;
function faturasizKabulBul(subeId, tedarikciId, kalemler) {
  const topla = (liste) => {
    const m = new Map();
    for (const k of liste) if (k.adet + k.mf > 0) m.set(k.ilac_id, (m.get(k.ilac_id) || 0) + k.adet + k.mf);
    return m;
  };
  const gelen = topla(kalemler);
  if (gelen.has(null)) {
    gelen.delete(null);
    return gelen.size ? eskiSiparisTeslimi(subeId, tedarikciId, gelen) : null;
  }
  if (!gelen.size) return null;
  const adaylar = db.prepare(`SELECT id, ${sqlYerelGun('tarih')} AS gun FROM mal_kabulleri
    WHERE sube_id = ? AND fatura_id IS NULL AND geri_alma_tarihi IS NULL AND ${sqlYerelGun('tarih')} >= ?
      AND (? IS NULL OR tedarikci_id IS NULL OR tedarikci_id = ?) ORDER BY id DESC`)
    .all(subeId, yerelGun(-FATURASIZ_KABUL_GUNU), tedarikciId, tedarikciId);
  const oku = db.prepare('SELECT ilac_id, adet, mf FROM mal_kabul_kalemleri WHERE mal_kabul_id = ?');
  const bulunan = adaylar.find((mk) => {
    const eski = topla(oku.all(mk.id));
    return eski.size === gelen.size && [...eski].every(([id, adet]) => gelen.get(id) === adet);
  });
  if (!bulunan) return eskiSiparisTeslimi(subeId, tedarikciId, gelen);
  return { id: bulunan.id, tarih: bulunan.gun, tam: true, uyari: `Bu ürünler ${bulunan.gun.split('-').reverse().join('.')} tarihinde faturasız mal kabul #${bulunan.id} ile stoğa girmiş görünüyor. Fatura da stoğa alınırsa aynı mal ve borcu iki kez yazılır.` };
}

// Eski sürümde siparişten doğrudan stoğa eklenen mal: mal kabul kaydı olmadığı için faturaya bağlanamaz, yalnız uyarılır.
// Siparişin bütün ürünleri faturada varsa döner; tam: ürünler ve toplam kutular birebir aynı.
function eskiSiparisTeslimi(subeId, tedarikciId, gelen) {
  const oku = db.prepare('SELECT ilac_id, SUM(teslim_alinan) AS adet FROM siparis_kalemleri WHERE siparis_id = ? AND teslim_alinan > 0 GROUP BY ilac_id');
  let bulunan = null;
  for (const s of db.prepare(`SELECT s.id, ${sqlYerelGun('s.teslim_tarihi')} AS gun FROM siparisler s
    WHERE s.sube_id = ? AND s.durum = 'teslim_alindi' AND ${sqlYerelGun('s.teslim_tarihi')} >= ? AND (? IS NULL OR s.tedarikci_id = ?)
      AND NOT EXISTS (SELECT 1 FROM mal_kabulleri m WHERE m.siparis_id = s.id) ORDER BY s.id DESC`)
    .all(subeId, yerelGun(-FATURASIZ_KABUL_GUNU), tedarikciId, tedarikciId)) {
    const kalemler = oku.all(s.id);
    if (!kalemler.length || !kalemler.every((k) => gelen.has(k.ilac_id))) continue;
    const tam = kalemler.length === gelen.size && kalemler.every((k) => gelen.get(k.ilac_id) === k.adet);
    if (tam || !bulunan) bulunan = { ...s, tam };
    if (tam) break;
  }
  return bulunan && { id: null, siparis_id: bulunan.id, tarih: bulunan.gun, tam: bulunan.tam, uyari: `Bu ürünler ${bulunan.gun.split('-').reverse().join('.')} tarihinde sipariş #${bulunan.id} teslim alınırken stoğa eklenmiş görünüyor. Fatura da stoğa alınırsa aynı mal iki kez stoğa girer. Mal o siparişin malıysa faturayı stoğa almayın, borcu tedarikçi hesabına yazın.` };
}

// e-Fatura ya da taranan faturadan gelen satirlari katalog, tedarikci ve mukerrer kontrolune gore hazirlar
function onizlemeHazirla({ fatura, satirlar, uyarilar }, subeId, faturaId = null) {
  // Tedarikci: once vergi no, sonra ad benzerligi (ilk iki kelime)
  const tedarikciler = db.prepare('SELECT id, firma_adi, vergi_no FROM tedarikciler').all();
  const vkn = (fatura.tedarikci.vkn || '').replace(/\D/g, '');
  // İki vergi numarası da yazılı ve farklıysa ad benzese de başka firmadır
  const vknOku = (t) => String(t.vergi_no || '').replace(/\D/g, '');
  const adAnahtar = sadelestir(fatura.tedarikci.ad).split(' ').slice(0, 2).join(' ');
  // Aynı numara birden çok karttaysa hiçbiri kendiliğinden seçilmez
  const ayniVkn = vkn ? tedarikciler.filter((t) => vknOku(t) === vkn) : [];
  const ted = ayniVkn.length > 1 ? null :
    ayniVkn[0] ||
    (adAnahtar && tedarikciler.filter((t) => !vkn || !vknOku(t) || vknOku(t) === vkn).find((t) => sadelestir(t.firma_adi).startsWith(adAnahtar) || adAnahtar.startsWith(sadelestir(t.firma_adi)))) ||
    null;
  fatura.tedarikci.eslesen = ted ? { id: ted.id, firma_adi: ted.firma_adi, vkn_ile: Boolean(ayniVkn.length) } : null;
  if (!faturaId) {
    const { kesin } = belgeAdaylari(subeId, {
      ettn: fatura.ettn, fatura_no: fatura.no, tarih: fatura.tarih, toplam: fatura.odenecek,
      tedarikci_vkn: vkn, para_birimi: fatura.para
    });
    if (kesin.length === 1) faturaId = kesin[0].kayit.id;
  }

  const mukerrer = fatura.no
    ? db.prepare('SELECT id, tarih FROM mal_kabulleri WHERE sube_id = ? AND fatura_no = ? AND geri_alma_tarihi IS NULL AND (? IS NULL OR tedarikci_id = ?)').get(subeId, fatura.no, ted ? ted.id : null, ted ? ted.id : null)
    : null;
  if (mukerrer) uyarilar.unshift(`Bu fatura (${fatura.no}) daha önce mal kabul #${mukerrer.id} ile işlenmiş.`);

  const katalog = db.prepare('SELECT id, ad, barkod, alis_fiyati, satis_fiyati FROM ilaclar').all();
  const kimlikle = new Map(katalog.map((i) => [i.id, i]));
  const barkodla = new Map(katalog.filter((i) => i.barkod).map((i) => [gtinAnahtar(i.barkod), i]));
  const adla = new Map(katalog.map((i) => [sadelestir(i.ad), i]));
  const kayitliSatirlar = faturaId ? new Map(faturaSatirlari(faturaId).map((k) => [k.id, k])) : new Map();
  for (const s of satirlar) {
    const kayitli = kayitliSatirlar.get(s.fatura_kalem_id);
    if (kayitli) s.psf = kayitli.psf;
    const onayliEslesme = kimlikle.get(s.ilac_id);
    const ilac = onayliEslesme || (s.barkod && barkodla.get(gtinAnahtar(s.barkod))) || adla.get(sadelestir(s.ad)) || null;
    s.ilac_id = ilac ? ilac.id : null;
    s.ilac_adi = ilac ? ilac.ad : null;
    s.eslesme = ilac ? (onayliEslesme || (s.barkod && barkodla.get(gtinAnahtar(s.barkod))) ? 'barkod' : 'ad') : null;
    KOLI.onizlemeyiCevir(s, { subeId, fatura: { id: faturaId || null, tedarikci_vkn: fatura.tedarikci.vkn, tedarikci_ad: fatura.tedarikci.ad, fatura_no: fatura.no, ettn: fatura.ettn }, koli: kayitli?.koli });
    s.onceki_alis = ilac ? ilac.alis_fiyati : null;
    s.satis_fiyati = ilac ? ilac.satis_fiyati : null;
    s.psf_uyarisi = fatura.para === 'TRY' ? psfUyarisi(s.psf, ilac) : null;
    s.titck = !ilac && s.barkod ? listedeBul(s.barkod) : null;
  }
  const faturasiz = faturasizKabulBul(subeId, ted?.id ?? null, satirlar.map((s) => ({
    ilac_id: s.ilac_id, adet: Math.max(0, s.adet - (s.teslim?.adet || 0)), mf: Math.max(0, (s.mf || 0) - (s.teslim?.mf || 0))
  })));
  if (faturasiz) uyarilar.unshift(faturasiz.uyari);
  return { fatura, satirlar, uyarilar, mukerrer: mukerrer ? mukerrer.id : null, faturasiz_kabul: faturasiz?.id ? { id: faturasiz.id, tarih: faturasiz.tarih } : null, fatura_id: faturaId,
    paket_varsayilani: KOLI.paketVarsayilani(subeId, { tedarikci_vkn: fatura.tedarikci.vkn, tedarikci_ad: fatura.tedarikci.ad }), ozet: { satir: satirlar.length, eslesen: satirlar.filter((s) => s.ilac_id).length } };
}

// Katalog alış fiyatı değişen her ürün; %1'den fazla değişende satış fiyatı önerisi de (mevcut kâr marjını korur).
// yazilan: bu girişin katalogda değiştirdiği fiyatlar; katalog güncellenmediyse null, o zaman yalnız öneri döner.
function fiyatOnerileri(hazir, yazilan) {
  if (yazilan) return yazilan.map(({ ilac_id: id, ad, eski, yeni, satis }) => {
    const oran = eski > 0 ? (yeni - eski) / eski : null;
    return {
      ilac_id: id, ad, eski_alis: eski, yeni_alis: yeni, degisim_yuzde: oran === null ? null : yuvarla(oran * 100), satis_fiyati: satis,
      onerilen_satis: oran !== null && Math.abs(oran) >= 0.01 && satis > 0 ? Math.max(yeni, Math.round(((satis * yeni) / eski) * 2) / 2) : null
    };
  });
  const goruldu = new Set();
  const sonuc = [];
  for (const k of hazir) {
    if (goruldu.has(k.ilac.id)) continue;
    goruldu.add(k.ilac.id);
    const eski = Number(k.ilac.alis_fiyati) || 0;
    const yeni = k.birim;
    if (!(eski > 0) || !(yeni > 0) || Math.abs(yeni - eski) / eski < 0.01) continue;
    const satis = Number(k.ilac.satis_fiyati) || 0;
    // Marj korunur, fiyat 0,50 TL'ye yuvarlanir
    const onerilen = satis > 0 ? Math.max(yeni, Math.round(((satis * yeni) / eski) * 2) / 2) : null;
    sonuc.push({ ilac_id: k.ilac.id, ad: k.ilac.ad, eski_alis: eski, yeni_alis: yeni, degisim_yuzde: yuvarla(((yeni - eski) / eski) * 100), satis_fiyati: satis, onerilen_satis: onerilen });
  }
  return sonuc;
}

// Onerilen satis fiyatlarini uygula (fiyat gecmisine yazilir)
router.post('/satis-fiyatlari', faturaYetki('stok_aktar'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const liste = Array.isArray(req.body.fiyatlar) ? req.body.fiyatlar : [];
  if (!liste.length) return res.status(400).json({ error: 'Güncellenecek fiyat yok' });
  const bul = db.prepare('SELECT id, satis_fiyati FROM ilaclar WHERE id = ?');
  const guncelle = db.prepare('UPDATE ilaclar SET satis_fiyati = ? WHERE id = ?');
  const gecmis = db.prepare('INSERT INTO fiyat_gecmisi (ilac_id, eski_fiyat, yeni_fiyat) VALUES (?, ?, ?)');
  for (const f of liste) {
    if (!duzNesneMi(f)) return res.status(400).json({ error: 'Satış fiyatı geçersiz' });
    const ilacId = pozitifTamSayi(f.ilac_id);
    if (!ilacId) return res.status(400).json({ error: 'Ürün geçersiz' });
    const fiyat = Number(f.satis_fiyati);
    if (!bul.get(ilacId)) return res.status(404).json({ error: `Ürün bulunamadı: ${ilacId}` });
    if (!Number.isFinite(fiyat) || fiyat <= 0 || fiyat > 1e7) return res.status(400).json({ error: 'Satış fiyatı geçersiz' });
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    let adet = 0;
    for (const f of liste) {
      const u = bul.get(Number(f.ilac_id));
      const fiyat = yuvarla(Number(f.satis_fiyati));
      if (fiyat === u.satis_fiyati) continue;
      guncelle.run(fiyat, u.id);
      gecmis.run(u.id, u.satis_fiyati, fiyat);
      adet += 1;
    }
    db.exec('COMMIT');
    res.json({ guncellenen: adet });
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Fiyatlar güncellenemedi' });
  }
});

function faturaSatirlari(id, secilen = null) {
  return KOLI.satirlariCevir(id, db.prepare(`SELECT k.*, COALESCE(k.ilac_id, (SELECT mkk.ilac_id
    FROM mal_kabul_kalemleri mkk JOIN mal_kabulleri mk ON mk.id = mkk.mal_kabul_id
    WHERE mkk.fatura_kalem_id = k.id AND mk.fatura_id = k.fatura_id AND mk.sube_id = f.sube_id AND mk.geri_alma_tarihi IS NULL
    ORDER BY mkk.id LIMIT 1), (SELECT i.id FROM ilaclar i
    WHERE ltrim(i.barkod, '0') = ltrim(k.barkod, '0') ORDER BY i.id LIMIT 1)) AS eslesen_id
    FROM fatura_kalemleri k JOIN faturalar f ON f.id = k.fatura_id WHERE k.fatura_id = ? ORDER BY k.sira, k.id`).all(id).map((k) => ({
    ...k, adet: Math.max(0, Math.round(k.miktar || 0)), mf: Math.max(0, Math.round(k.mf || 0))
  })), secilen);
}

function faturaUrunleri(satirlar, fatura) {
  const urunler = new Map();
  const maliyetler = fatura ? faturaSatirMaliyetleri(fatura, satirlar.map((k) => ({ ...k, kdv_orani: k.kdv_orani ?? 0 }))) : [];
  for (const [i, k] of satirlar.entries()) {
    const anahtar = k.eslesen_id ?? `satir:${k.id}`;
    const u = urunler.get(anahtar) || { ilac_id: k.eslesen_id, ilac_adi: k.urun_adi, adet: 0, mf: 0, fatura_adedi: 0, net: 0, iskonto: 0, fiyat_var: true, satir_ids: [] };
    const { adet, mf } = k;
    u.satir_ids.push(k.id);
    const net = maliyetler[i].kdv_dahil;
    u.adet += adet;
    u.mf += mf;
    u.fatura_adedi += adet + mf;
    u.fiyat_var &&= !adet || net !== null;
    u.net += net || 0;
    const isk = k.iskonto_orani || 0;
    u.iskonto += (k.birim_fiyat || 0) * adet * (iskontoFiyatta(k) ? isk / (100 - isk) : isk / 100);
    urunler.set(anahtar, u);
  }
  return urunler;
}

function faturaTeslimleri(faturaId, satirlar) {
  const satir = new Map();
  const urun = new Map();
  const rows = db.prepare(`SELECT k.ilac_id, k.fatura_kalem_id, k.adet, k.mf, k.parti_no, k.skt
    FROM mal_kabul_kalemleri k JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id
    JOIN faturalar f ON f.id = mk.fatura_id AND f.sube_id = mk.sube_id
    WHERE mk.fatura_id = ? AND mk.geri_alma_tarihi IS NULL ORDER BY k.id`).all(faturaId);
  for (const k of satirlar) satir.set(k.id, { adet: 0, mf: 0 });
  const eski = [];
  for (const k of rows) {
    const bagli = satir.get(k.fatura_kalem_id);
    if (bagli) {
      bagli.adet += k.adet;
      bagli.mf += k.mf;
    } else {
      eski.push(k);
    }
    const toplam = urun.get(k.ilac_id) || { adet: 0, mf: 0 };
    urun.set(k.ilac_id, { adet: toplam.adet + k.adet, mf: toplam.mf + k.mf });
  }
  // Bağlantısız eski teslimleri önce partiye, kalanları belge sırasına göre say.
  const urunSatirlari = Map.groupBy(satirlar, (k) => k.eslesen_id);
  for (const partiyle of [true, false]) {
    for (const k of eski) {
      for (const f of urunSatirlari.get(k.ilac_id) || []) {
        if ((!k.adet && !k.mf) || (partiyle && !partiEslesiyor(f, k.parti_no, k.skt))) continue;
        const teslim = satir.get(f.id);
        for (const alan of ['adet', 'mf']) {
          const pay = Math.min(k[alan], Math.max(0, f[alan] - teslim[alan]));
          teslim[alan] += pay;
          k[alan] -= pay;
        }
      }
    }
  }
  return { satir, urun };
}

const kartSkt = (ilac) => (TARIH.test(ilac.skt || '') ? ilac.skt : null);

function partiEslesiyor(satir, partiNo, skt) {
  return partiNo && satir.parti_no === partiNo && (!satir.skt || satir.skt === skt);
}

router.get('/uclu', faturaYetki('goruntule'), (req, res) => {
  const fatura = req.query.fatura_id ? db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?')
    .get(Number(req.query.fatura_id) || 0, req.user.sube_id) : null;
  if (req.query.fatura_id && !fatura) return res.status(404).json({ error: 'Fatura bulunamadı' });
  const siparisId = req.query.siparis_id || fatura?.siparis_id;
  const siparis = siparisId ? db.prepare('SELECT * FROM siparisler WHERE id = ?').get(Number(siparisId) || 0) : null;
  if ((!siparisId && !fatura) || (siparisId && !subeErisimi(req, siparis))) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  if (siparis && fatura && fatura.sube_id !== siparis.sube_id) return res.status(404).json({ error: 'Fatura bulunamadı' });
  if (fatura?.siparis_id && fatura.siparis_id !== siparis?.id) return res.status(409).json({ error: 'Fatura başka bir siparişe bağlı' });
  const siparisUrunleri = siparis ? db.prepare(`SELECT ilac_id, MIN(ilac_adi) AS ilac_adi, SUM(istenen_adet) AS siparis_adedi,
    SUM(teslim_alinan) AS teslim_adedi, SUM(istenen_adet * tahmini_birim_fiyat) / SUM(istenen_adet) AS siparis_birim_fiyati
    FROM siparis_kalemleri WHERE siparis_id = ? GROUP BY ilac_id`).all(siparis.id) : [];
  const satirlar = fatura ? faturaSatirlari(fatura.id) : [];
  const urunler = faturaUrunleri(satirlar, fatura);
  const faturadanTeslim = fatura ? faturaTeslimleri(fatura.id, satirlar).urun : new Map();
  const siparistenTeslim = new Map(siparis ? db.prepare(`SELECT k.ilac_id, MIN(i.ad) AS ilac_adi, SUM(k.adet) AS adet, SUM(k.mf) AS mf
    FROM mal_kabul_kalemleri k JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id JOIN ilaclar i ON i.id = k.ilac_id
    WHERE mk.siparis_id = ? AND mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL GROUP BY k.ilac_id`).all(siparis.id, siparis.sube_id).map((k) => [k.ilac_id, k]) : []);
  const siparisMap = new Map(siparisUrunleri.map((k) => [k.ilac_id, k]));
  const anahtarlar = new Set([...siparisMap.keys(), ...urunler.keys(), ...siparistenTeslim.keys()]);
  const kalemler = Array.from(anahtarlar, (anahtar) => {
    const s = siparisMap.get(anahtar);
    const f = urunler.get(anahtar);
    const faturaTeslim = faturadanTeslim.get(anahtar) || { adet: 0, mf: 0 };
    const siparisTeslim = siparistenTeslim.get(anahtar);
    const teslim = { adet: Math.max(s?.teslim_adedi || 0, siparisTeslim?.adet || 0), mf: siparisTeslim?.mf || 0 };
    const beklenen = { adet: f?.adet || 0, mf: f?.mf || 0 };
    const eksik = { adet: Math.max(0, beklenen.adet - faturaTeslim.adet), mf: Math.max(0, beklenen.mf - faturaTeslim.mf) };
    const fazla = { adet: Math.max(0, faturaTeslim.adet - beklenen.adet), mf: Math.max(0, faturaTeslim.mf - beklenen.mf) };
    const istenen = s?.siparis_adedi || 0;
    const siparisEksik = Math.max(0, istenen - teslim.adet);
    const siparisFazla = siparis ? Math.max(0, teslim.adet - istenen) : 0;
    const kalan = Math.max(siparisEksik, eksik.adet) + eksik.mf;
    const faturaFiyati = f?.fiyat_var && f.fatura_adedi > 0 ? yuvarla(f.net / f.fatura_adedi) : null;
    const siparisFiyati = s?.siparis_birim_fiyati == null ? null : yuvarla(s.siparis_birim_fiyati);
    const fiyatFarki = siparisFiyati !== null && faturaFiyati !== null && fatura.para_birimi === 'TRY' ? yuvarla(faturaFiyati - siparisFiyati) : null;
    const yuzde = siparisFiyati > 0 && fiyatFarki !== null ? yuvarla((fiyatFarki * 100) / siparisFiyati) : null;
    const farklar = [];
    if (siparis && !s) farklar.push('siparis_disi');
    if (kalan) farklar.push('eksik');
    if (siparisFazla || fazla.adet || fazla.mf) farklar.push('fazla');
    if (fiyatFarki) farklar.push('fiyat_farki');
    const fiziksel = siparis ? teslim : faturaTeslim;
    return {
      ilac_id: s?.ilac_id ?? f?.ilac_id ?? siparisTeslim?.ilac_id ?? null,
      ilac_adi: s?.ilac_adi ?? f?.ilac_adi ?? siparisTeslim.ilac_adi,
      fatura_kalem_ids: f?.satir_ids || [],
      siparis_adedi: istenen, fatura_adedi: fatura ? (f?.fatura_adedi || 0) : null,
      teslim_adedi: fiziksel.adet + fiziksel.mf, teslim: fiziksel, kalan,
      siparis_eksik: siparisEksik, siparis_fazla: siparisFazla,
      fatura_beklenen: fatura ? beklenen : null, fatura_teslim: faturaTeslim, fatura_eksik: eksik, fatura_fazla: fazla,
      siparis_birim_fiyati: siparisFiyati, fatura_net_birim_fiyati: faturaFiyati, fatura_iskontosu: f ? yuvarla(f.iskonto) : null,
      fiyat_farki: fiyatFarki, fiyat_farki_yuzde: yuzde, farklar: farklar.length ? farklar : ['tamam']
    };
  });
  res.json({ siparis_id: siparis?.id ?? null, fatura_id: fatura?.id ?? null, durum: siparis?.durum ?? null, kalemler });
});

router.get('/:id', faturaYetki('goruntule'), (req, res) => {
  const k = kabulGetir(req.params.id);
  if (!subeErisimi(req, k)) {
    return res.status(404).json({ error: 'Mal kabul bulunamadı' });
  }
  res.json(k);
});

function kabulKaydet(req) {
  if (!db.isTransaction) throw new Error('Mal kabul için açık işlem gerekli');
  const yanit = (kod, veri) => ({ kod, veri });
  if (!duzNesneMi(req.body)) return yanit(400, { error: 'Geçersiz istek gövdesi' });
  const { fatura_no, fatura_tarihi } = req.body;
  const metinMi = (v) => v == null || typeof v === 'string' || typeof v === 'number';
  if (!metinMi(fatura_no) || !metinMi(req.body.tedarikci_vkn) || !metinMi(req.body.tedarikci_ad) || (fatura_tarihi != null && typeof fatura_tarihi !== 'string')) return yanit(400, { error: 'Fatura bilgisi geçersiz' });
  if (req.body.fiyat_farki_notu != null && typeof req.body.fiyat_farki_notu !== 'string') return yanit(400, { error: 'Fiyat farkı notu geçersiz' });
  let tedarikci_id = req.body.tedarikci_id == null || req.body.tedarikci_id === '' ? null : pozitifTamSayi(req.body.tedarikci_id);
  if (req.body.tedarikci_id != null && req.body.tedarikci_id !== '' && !tedarikci_id) return yanit(400, { error: 'Tedarikçi geçersiz' });
  let faturaId = req.body.fatura_id == null || req.body.fatura_id === '' ? null : pozitifTamSayi(req.body.fatura_id);
  if (req.body.fatura_id != null && req.body.fatura_id !== '' && !faturaId) return yanit(400, { error: 'Fatura geçersiz' });
  const siparisGirdisi = req.body.siparis_id == null || req.body.siparis_id === '' ? null : pozitifTamSayi(req.body.siparis_id);
  if (req.body.siparis_id != null && req.body.siparis_id !== '' && !siparisGirdisi) return yanit(400, { error: 'Sipariş geçersiz' });
  const alisGuncelle = req.body.alis_fiyati_guncelle !== false;
  const odenecekGirdisi = req.body.fatura_odenecek;
  const odenecekKurusu = kurus(odenecekGirdisi);
  if (odenecekGirdisi != null && (odenecekKurusu === null || odenecekKurusu < 0n || odenecekKurusu > 100_000_000_000_000n)) {
    return yanit(400, { error: 'Faturanın ödenecek tutarı geçersiz' });
  }
  const subeId = req.user.sube_id;
  let fatura = faturaId ? db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId) : null;
  if (faturaId && !fatura) return yanit(404, { error: 'Fatura bulunamadı' });
  const siparisTedarikcisi = siparisGirdisi && db.prepare('SELECT tedarikci_id FROM siparisler WHERE id = ? AND sube_id = ?')
    .get(siparisGirdisi, subeId)?.tedarikci_id;
  const tedVkn = db.prepare('SELECT vergi_no FROM tedarikciler WHERE id = ?').get(tedarikci_id || siparisTedarikcisi || null)?.vergi_no;
  const girdiBasligi = { tedarikci_vkn: tedVkn || req.body.tedarikci_vkn, fatura_no, tarih: fatura_tarihi };
  const eskiBelgeAnahtari = belgeAnahtari(subeId, null, girdiBasligi);
  if (!fatura && eskiBelgeAnahtari) {
    const { olasi } = belgeAdaylari(subeId, girdiBasligi);
    const ayni = olasi.filter(({ kayit }) => belgeAnahtari(subeId, null, kayit) === eskiBelgeAnahtari);
    if (ayni.length > 1) return yanit(409, { error: 'Bu alım birden çok faturayla eşleşiyor. Faturayı arşivden seçin.', kod: 'olasi_mukerrer' });
    if (ayni.length === 1) {
      faturaId = ayni[0].kayit.id;
      fatura = db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId);
    }
  }
  // Aynı teslim isteği anahtarıyla yeniden deneme (ağ zaman aşımı): ikinci kayıt açılmaz, ilk başarılı sonuç döner
  if (fatura && typeof req.body.teslim_istek_anahtari === 'string' && /^[a-f0-9]{32}$/.test(req.body.teslim_istek_anahtari)) {
    const ayniIstek = db.prepare(`SELECT id FROM mal_kabulleri WHERE sube_id = ? AND fatura_id = ? AND teslim_istek_anahtari = ?
      AND geri_alma_tarihi IS NULL ORDER BY id LIMIT 1`).get(subeId, fatura.id, req.body.teslim_istek_anahtari);
    if (ayniIstek) return yanit(200, { ...kabulGetir(ayniIstek.id), tekrar: true });
  }
  if (fatura?.mal_kabul_id) return yanit(409, { error: `Bu fatura zaten mal kabul #${fatura.mal_kabul_id} ile stoğa alındı` });
  if (fatura?.iptal_tarihi) return yanit(409, { error: 'İptal edilmiş fatura stoğa alınamaz.', kod: 'fatura_iptal' });
  if (fatura && belgeAdaylari(subeId, fatura, { haricId: fatura.id }).kesin.length) {
    return yanit(409, { error: 'Bu belge başka bir faturayla eşleşiyor.', kod: 'kesin_mukerrer' });
  }
  // Arşivde kaydı olmadan aktarılan e-Fatura (ödenecek tutarı bellidir) da borcunu yazacak tedarikçiyi ister
  const belge = fatura || (odenecekKurusu > 0n ? { tedarikci_ad: req.body.tedarikci_ad, tedarikci_vkn: req.body.tedarikci_vkn, toplam: para(odenecekKurusu) } : null);
  if (belge && req.body.tedarikci_secimi != null) {
    const secilen = FT.secimUygula(req.body.tedarikci_secimi, belge);
    if (secilen.hata) return yanit(secilen.durum, secilen.hata);
    tedarikci_id = secilen.id;
  }
  const stokIzni = stogaAlinabilirMi(fatura);
  if (!stokIzni.izinli) return yanit(409, { error: stokIzni.hata, kod: stokIzni.kod });
  if (fatura) {
    const tutarsiz = elleTutarsizSatir(fatura, db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(fatura.id));
    if (tutarsiz) return yanit(409, { error: tutarsiz, kod: 'satir_tutarsiz' });
  }
  if (fatura && fatura.para_birimi !== 'TRY') return yanit(409, {
    error: 'Dövizli veya para birimi belirsiz fatura stoğa alınamaz. Stok maliyeti, alış fiyatı ve tedarikçi borcu yalnız TL ile işlenir.', kod: 'fatura_doviz'
  });
  if (fatura) {
    const [matrah, kdv, genel] = [fatura.kdv_haric, fatura.kdv, fatura.toplam].map(kurus);
    if (matrah !== null && kdv !== null && genel !== null) {
      const fark = matrah + kdv - genel;
      if (fark > 1n || fark < -1n) return yanit(409, {
        error: 'Faturanın KDV hariç toplamı ve KDV tutarı genel toplamla uyuşmuyor.', kod: 'fatura_toplam_uyusmazligi'
      });
    }
  }

  const siparisId = siparisGirdisi || fatura?.siparis_id;
  const siparis = siparisId ? db.prepare('SELECT * FROM siparisler WHERE id = ?').get(siparisId) : null;
  if (siparisId && (!subeErisimi(req, siparis) || siparis.sube_id !== subeId)) return yanit(404, { error: 'Sipariş bulunamadı' });
  // Eski sürüm ücretli miktar dolunca siparişi kapatabiliyordu. O faturanın kalan teslimi alınabilir.
  const eskiKapanis = siparis?.durum === 'teslim_alindi' && fatura?.siparis_id === siparis.id
    && db.prepare('SELECT 1 FROM mal_kabulleri WHERE fatura_id = ? AND siparis_id = ? AND geri_alma_tarihi IS NULL LIMIT 1').get(fatura.id, siparis.id);
  if (siparis && !eskiKapanis && !['beklemede', 'gonderildi', 'kismi_teslim'].includes(siparis.durum)) {
    return yanit(400, { error: 'Sipariş zaten sonuçlanmış' });
  }
  if (fatura?.siparis_id && fatura.siparis_id !== siparis?.id) return yanit(409, { error: 'Fatura başka bir siparişe bağlı' });
  if (siparis && tedarikci_id && Number(tedarikci_id) !== siparis.tedarikci_id) {
    return yanit(400, { error: 'Tedarikçi sipariş ile eşleşmiyor' });
  }
  if (tedarikci_id && !db.prepare('SELECT id FROM tedarikciler WHERE id = ?').get(tedarikci_id)) {
    return yanit(400, { error: 'Tedarikçi bulunamadı' });
  }
  if (fatura_tarihi && !TARIH.test(fatura_tarihi)) return yanit(400, { error: 'Fatura tarihi geçersiz' });
  // Faturada yazan vade (e-Fatura ya da Alis Faturalari ekrani) tedarikcinin varsayilan vade gununden once gelir
  const vadeGirdisi = req.body.vade_tarihi;
  if (vadeGirdisi != null && vadeGirdisi !== '' && !(typeof vadeGirdisi === 'string' && TARIH.test(vadeGirdisi))) return yanit(400, { error: 'Vade tarihi geçersiz' });
  const faturaVadesi = (typeof vadeGirdisi === 'string' && vadeGirdisi) || (fatura?.vade_tarihi && TARIH.test(fatura.vade_tarihi) ? fatura.vade_tarihi : null);
  if (fatura && fatura.durum !== 'onaylandi') return yanit(409, { error: 'Stoğa almadan önce faturayı onaylayın.', kod: 'fatura_onaysiz' });

  const girdiKalemleri = Array.isArray(req.body.kalemler) ? req.body.kalemler.filter(duzNesneMi) : [];
  const faturaKalemleri = fatura ? faturaSatirlari(fatura.id, new Map(girdiKalemleri.map((k) => [pozitifTamSayi(k.fatura_kalem_id), pozitifTamSayi(k.ilac_id)]))) : [];
  // Koli/paket satırı kutuya çevrilmeden stoğa girmez; ekrandaki çarpan başka sekmede değişmişse de durulur
  for (const f of faturaKalemleri) {
    const k = f.koli && girdiKalemleri.find((x) => (x.fatura_kalem_id != null ? pozitifTamSayi(x.fatura_kalem_id) === f.id : pozitifTamSayi(x.ilac_id) === f.eslesen_id));
    if (!k) continue;
    if (!f.koli.carpan) return yanit(409, { error: KOLI.eksikMetni(f), kod: 'koli_carpani_gerekli', fatura_kalem_id: f.id });
    if (k.koli_carpani != null && Number(k.koli_carpani) !== f.koli.carpan) {
      return yanit(409, { error: `${f.urun_adi}: 1 ${f.koli.tur} için kayıtlı kutu adedi ${f.koli.carpan} olmuş. Faturayı yeniden açıp kontrol edin.`, kod: 'koli_carpani_degisti', fatura_kalem_id: f.id });
    }
  }
  const bagliFatura = Boolean(faturaKalemleri.length || (siparis && fatura));
  const istekAnahtari = bagliFatura ? req.body.teslim_istek_anahtari ?? null : null;
  if (istekAnahtari !== null && (typeof istekAnahtari !== 'string' || !/^[a-f0-9]{32}$/.test(istekAnahtari))) {
    return yanit(400, { error: 'Teslim isteği anahtarı geçersiz' });
  }
  const oncekiKabul = fatura && db.prepare(`SELECT tedarikci_id FROM mal_kabulleri
    WHERE sube_id = ? AND fatura_id = ? AND tedarikci_id IS NOT NULL AND geri_alma_tarihi IS NULL ORDER BY id LIMIT 1`).get(subeId, fatura.id);
  // Fatura yukarıda kullanıcının şubesinden okunur. Ad benzerliği cari eşleştirmesi için yeterli değildir.
  const tedarikciId = tedarikci_id || siparis?.tedarikci_id || oncekiKabul?.tedarikci_id
    || FT.tekEslesen(belge)?.id || null;
  if (oncekiKabul && oncekiKabul.tedarikci_id !== tedarikciId) {
    return yanit(409, { error: 'Tedarikçi önceki teslimle eşleşmiyor' });
  }
  const teslimler = bagliFatura ? faturaTeslimleri(fatura.id, faturaKalemleri).satir : new Map();
  const oncekiBorcPayi = bagliFatura ? faturaBorcPayi(fatura, faturaKalemleri, teslimler) : null;
  const faturaKalemMap = new Map(faturaKalemleri.map((k) => [k.id, k]));
  const urunSatirlari = Map.groupBy(faturaKalemleri, (k) => k.eslesen_id);
  const faturaFarkiNotu = String(req.body.fiyat_farki_notu || '').trim().slice(0, 500);
  const kalemler = Array.isArray(req.body.kalemler) ? req.body.kalemler : [];
  if (!kalemler.length) return yanit(400, { error: 'En az bir kalem girin' });
  const hazir = [];
  const seriler = new Set();
  for (const k of kalemler) {
    if (!duzNesneMi(k)) return yanit(400, { error: 'Geçersiz kalem' });
    const ilacId = pozitifTamSayi(k.ilac_id);
    if (!ilacId) return yanit(400, { error: 'Ürün geçersiz' });
    if ((k.skt != null && typeof k.skt !== 'string') || !(k.parti_no == null || typeof k.parti_no === 'string' || typeof k.parti_no === 'number') || String(k.parti_no ?? '').length > 100) {
      return yanit(400, { error: 'Parti no ya da SKT geçersiz' });
    }
    const ilac = db.prepare('SELECT id, ad, barkod, alis_fiyati, satis_fiyati, skt FROM ilaclar WHERE id = ?').get(ilacId);
    if (!ilac) return yanit(404, { error: `Ürün bulunamadı: ${ilacId}` });
    const adet = Number(k.adet);
    const mf = Number(k.mf || 0);
    // Boş fiyat 0 sayılıp maliyetsiz girmesin; "1.000" gibi metin bin de bir de olabilir. Bedelsiz kutuda 0 açıkça gönderilir.
    const alisBos = k.alis_fiyati === null || (typeof k.alis_fiyati === 'string' && !k.alis_fiyati.trim());
    const ucretli = adet > 0 && Boolean(tedarikciId || fatura || siparis || odenecekGirdisi != null);
    if (alisBos && ucretli) return yanit(400, { error: `${ilac.ad}: ücretli kutular için alış fiyatını girin` });
    const alis = alisBos || (typeof k.alis_fiyati === 'number' || (typeof k.alis_fiyati === 'string' && !BINLIK_METIN.test(k.alis_fiyati.trim()))) ? Number(k.alis_fiyati) : NaN;
    // Ust sinir: adet kutusuna barkod okutulursa (13 haneli sayi) stok trilyonlara cikmasin
    if (!Number.isInteger(adet) || adet < 0 || adet > EN_BUYUK_ADET || (!adet && !mf)) {
      if (Number.isNaN(adet)) return yanit(400, { error: `${ilac.ad}: adet sayı olmalı` });
      if (Number.isFinite(adet) && adet > 0 && !Number.isInteger(adet)) return yanit(400, { error: `${ilac.ad}: adet tam sayı olmalı (kesirli adet girilemez)` });
      return yanit(400, { error: `${ilac.ad}: adet geçersiz (en fazla ${EN_BUYUK_ADET.toLocaleString('tr-TR')})` });
    }
    if (Number.isFinite(mf) && mf > 0 && !Number.isInteger(mf)) return yanit(400, { error: `${ilac.ad}: mal fazlası tam sayı olmalı (kesirli adet girilemez)` });
    if (!Number.isInteger(mf) || mf < 0 || mf > EN_BUYUK_ADET) return yanit(400, { error: `${ilac.ad}: mal fazlası geçersiz` });
    if (!Number.isFinite(alis) || alis < 0 || alis > 1e7) return yanit(400, { error: `${ilac.ad}: alış fiyatı geçersiz` });
    if (k.skt && !TARIH.test(k.skt)) return yanit(400, { error: `${ilac.ad}: SKT geçersiz` });
    // Karekodlu kutular: seri no urunle eslesmeli, zaten stokta olan kutu tekrar girilemez
    const kc = kodlariCoz(k.karekodlar);
    if (kc.hata) return yanit(400, { error: `${ilac.ad}: ${kc.hata}` });
    const ortakAlan = (alan) => kc.kayitlar.every((kod) => kod[alan] === kc.kayitlar[0]?.[alan]) ? kc.kayitlar[0]?.[alan] : null;
    const partiNo = String(k.parti_no || ortakAlan('parti_no') || '').trim() || null;
    const skt = k.skt || ortakAlan('skt') || null;
    for (const kod of kc.kayitlar) {
      if (gtinAnahtar(kod.gtin) !== gtinAnahtar(ilac.barkod)) {
        return yanit(400, { error: `${ilac.ad}: karekod (seri ${kod.seri_no}) başka bir ürüne ait` });
      }
      const seri = JSON.stringify([gtinAnahtar(kod.gtin), kod.seri_no]);
      if (seriler.has(seri)) return yanit(400, { error: 'Aynı kutu birden fazla okutuldu' });
      seriler.add(seri);
      const transferde = transferKutusu(kod.gtin, kod.seri_no);
      if (transferde && transferde.durum !== 'kayip') return yanit(409, { error: `${ilac.ad}: ${transferde.metin}; mal kabulle alınamaz` });
      if (['giris', 'iade'].includes(seriDurumu(kod.gtin, kod.seri_no))) {
        return yanit(409, { error: `${ilac.ad}: seri ${kod.seri_no} zaten stokta görünüyor` });
      }
      if (fatura && db.prepare(`SELECT 1 FROM karekod_hareketleri kh JOIN mal_kabulleri mk ON mk.id = kh.mal_kabul_id
        WHERE mk.fatura_id = ? AND kh.ilac_id = ? AND kh.seri_no = ? AND kh.tip = 'giris' LIMIT 1`).get(fatura.id, ilac.id, kod.seri_no)) {
        return yanit(409, { error: `${ilac.ad}: seri ${kod.seri_no} bu faturada daha önce teslim alındı` });
      }
      if (fatura && ((kod.parti_no && kod.parti_no !== partiNo) || (kod.skt && kod.skt !== skt))) {
        return yanit(400, { error: `${ilac.ad}: farklı parti veya SKT için ayrı teslim satırı girin` });
      }
    }
    if (kc.kayitlar.length > adet + mf) return yanit(400, { error: `${ilac.ad}: karekod sayısı gelen adetten fazla` });
    if (siparis && kc.kayitlar.length && kc.kayitlar.length !== adet + mf) {
      return yanit(400, { error: `${ilac.ad}: karekod sayısı teslim adediyle eşleşmiyor` });
    }
    let faturaKalemi = null;
    if (bagliFatura || k.fatura_kalem_id != null) {
      const sigar = (f) => {
        const onceki = teslimler.get(f.id);
        return onceki.adet + adet <= f.adet && onceki.mf + mf <= f.mf;
      };
      const adaylar = urunSatirlari.get(ilac.id) || [];
      const partiAdaylari = adaylar.filter((f) => partiEslesiyor(f, partiNo, skt));
      const uygun = (partiAdaylari.length ? partiAdaylari : adaylar).filter(sigar);
      const tamEslesen = uygun.find((f) => {
        const onceki = teslimler.get(f.id);
        return (f.parti_no || null) === partiNo && (f.skt || null) === skt && f.adet - onceki.adet === adet && f.mf - onceki.mf === mf;
      });
      const f = k.fatura_kalem_id != null ? faturaKalemMap.get(pozitifTamSayi(k.fatura_kalem_id))
        : uygun.length === 1 ? uygun[0] : tamEslesen;
      if (k.fatura_kalem_id == null && adaylar.length && !f) {
        const error = uygun.length ? 'Teslimatı fatura satırıyla eşleştirin' : 'Faturada kalan miktar aşıldı. Fazla kutuyu faturasız mal kabul olarak girin.';
        return yanit(409, { error: `${ilac.ad}: ${error}` });
      }
      if (!f) return yanit(400, { error: `${ilac.ad}: ürün faturada bulunamadı` });
      if (f.eslesen_id && f.eslesen_id !== ilac.id) return yanit(400, { error: `${ilac.ad}: ürün fatura satırıyla eşleşmiyor` });
      // Miktarı okunamayan ücretli satırdan yalnız mal fazlası girerse kalan kutular sessizce kaybolur
      if (!(f.miktar > 0) && f.tutar > 0) return yanit(409, { error: `${ilac.ad}: miktar faturada yazmıyor. Önce faturada miktarı yazın.`, kod: 'fatura_miktari_bos' });
      if (!sigar(f)) return yanit(409, { error: `${ilac.ad}: faturada kalan miktar aşıldı. Fazla kutuyu faturasız mal kabul olarak girin.` });
      const onceki = teslimler.get(f.id);
      teslimler.set(f.id, { adet: onceki.adet + adet, mf: onceki.mf + mf });
      faturaKalemi = f;
    }
    const tutarKurus = satirKurusu(alis, adet);
    hazir.push({
      ilac, adet, mf, alis, tutarKurus,
      birim: para(bolYuvarla(tutarKurus, BigInt(adet + mf))),
      parti_no: partiNo ?? (k.parti_no == null ? faturaKalemi?.parti_no ?? null : null),
      skt: skt ?? (k.skt == null ? faturaKalemi?.skt ?? null : null) ?? (req.body.skt_bos_onay === true ? kartSkt(ilac) : null),
      karekodlar: kc.kayitlar, faturaKalemId: faturaKalemi?.id ?? null
    });
  }
  // Tutar kuruş tamsayısıyla toplanır (float toplama kuruş kaydırabilir)
  let toplamKurus = hazir.reduce((t, k) => t + k.tutarKurus, 0n);
  // Fatura borcu KDV dahil ödenecek tutardan gelir; girilen alış fiyatları yalnızca maliyettir.
  if (fatura && kurus(fatura.toplam) !== null && kurus(fatura.toplam) >= 0n) {
    // Teslim miktarı yerine geri alınmamış borçları say: ödeme şekli teslimler arasında değişse de toplam borç faturayı aşmaz.
    const yazilan = require('../odemeSekliServis').faturaBorclari(fatura).reduce((t, h) => t + kurus(h.tutar), 0n);
    if (fatura.odeme_sekli === 'pesin') {
      // Peşin faturanın tamamı ödenmiştir: ilk teslimde tam borç + ödeme, kalan teslimlerde ek borç yok.
      // İlk teslim geri alınıp yeniden girilince ödeme de yeniden yazılır.
      toplamKurus = kurus(fatura.toplam) - yazilan;
      if (toplamKurus < 0n) return yanit(409, { error: 'Faturaya yazılmış borç ödenecek tutarı aşıyor; cari kayıtlarını kontrol edin.' });
    } else {
      const yeniBorcPayi = bagliFatura ? faturaBorcPayi(fatura, faturaKalemleri, teslimler) : kurus(fatura.toplam);
      if (yeniBorcPayi === null || (bagliFatura && oncekiBorcPayi === null)) {
        return yanit(409, { error: 'Faturanın teslim tutarı hesaplanamadı; satır tutarlarını kontrol edin.' });
      }
      toplamKurus = yeniBorcPayi > yazilan ? yeniBorcPayi - yazilan : 0n;
    }
  } else if (!fatura && odenecekGirdisi != null) {
    toplamKurus = odenecekKurusu;
  }
  // Alış faturasının borcu yazılmadan malı stoğa girmez; tedarikçi ekranda seçilir
  if (belge && !tedarikciId && toplamKurus > 0n) return yanit(409, FT.secimIste(belge));
  const toplam = para(toplamKurus);
  const belgeNo = String(fatura?.fatura_no || fatura_no || '').trim() || null;
  const belgeTarihi = fatura?.tarih || fatura_tarihi || null;
  const belgeBasligi = {
    tedarikci_vkn: fatura?.tedarikci_vkn || tedVkn || (tedarikciId && db.prepare('SELECT vergi_no FROM tedarikciler WHERE id = ?').get(tedarikciId)?.vergi_no) || req.body.tedarikci_vkn,
    fatura_no: belgeNo, tarih: belgeTarihi
  };
  const anahtar = belgeAnahtari(subeId, fatura, belgeBasligi);
  const eskiAnahtar = belgeAnahtari(subeId, null, belgeBasligi);
  const eskiTeslimOzeti = bagliFatura ? ozetle(hazir.map((k) => JSON.stringify([
    k.ilac.id, k.adet, k.mf, String(k.parti_no ?? ''), k.skt, k.karekodlar.map((kod) => kod.seri_no).sort()
  ])).sort()) : null;
  const teslimOzeti = bagliFatura ? ozetle(hazir.map((k) => JSON.stringify([
    k.faturaKalemId, k.ilac.id, k.adet, k.mf, String(k.parti_no ?? ''), k.skt, k.karekodlar.map((kod) => kod.seri_no).sort()
  ])).sort()) : null;
  if (anahtar) {
    const onceki = db.prepare(`SELECT id FROM mal_kabulleri
      WHERE sube_id = ? AND (belge_anahtari = ? OR fatura_id = ?) AND geri_alma_tarihi IS NULL
        AND (? IS NULL OR fatura_id IS NOT ? OR siparis_id IS NOT ? OR teslim_istek_anahtari = ?
          OR ((? IS NULL OR teslim_istek_anahtari IS NULL) AND teslim_ozeti IN (?, ?)))
      ORDER BY id LIMIT 1`).get(subeId, anahtar, faturaId, teslimOzeti, faturaId, siparisId ?? null, istekAnahtari, istekAnahtari, teslimOzeti, eskiTeslimOzeti);
    // Faturaya yazılan mal kabul borcu (kısmi teslimin önceki parçası) mükerrer sayılmaz; yalnızca doğrudan cari kaydı sayılır
    // Ters kaydı olan cari hareket kapanmıştır, engel olmaz
    const cari = db.prepare(`SELECT h.id FROM tedarikci_hareketleri h
      WHERE h.sube_id = ? AND h.mal_kabul_id IS NULL AND (h.id = ? OR (h.belge_anahtari = ? AND h.tip = 'fatura')) AND ${TERSLENMEMIS} LIMIT 1`)
      .get(subeId, fatura?.tedarikci_hareket_id ?? -1, anahtar);
    if (onceki || cari) return yanit(409, { error: 'Bu belge daha önce stok veya cari hesaba işlendi.', kod: 'kesin_mukerrer' });
  }
  if (eskiAnahtar) {
    const eskiKabuller = db.prepare(`SELECT m.belge_anahtari, m.fatura_no, m.fatura_tarihi AS tarih, t.vergi_no AS tedarikci_vkn
      FROM mal_kabulleri m LEFT JOIN tedarikciler t ON t.id = m.tedarikci_id
      WHERE m.sube_id = ? AND m.fatura_id IS NULL AND m.fatura_tarihi = ? AND m.geri_alma_tarihi IS NULL`).all(subeId, belgeTarihi);
    if (eskiKabuller.some((k) => (k.belge_anahtari || belgeAnahtari(subeId, null, k)) === eskiAnahtar)) {
      return yanit(409, { error: 'Bu belge daha önce stoğa işlendi.', kod: 'kesin_mukerrer' });
    }
  }

  // Siparise bagli olmayan ayni fatura numarasi (ayni tedarikci) ikinci kez islenmez; eczaci "yine de kaydet" derse islenir
  if (!siparis && belgeNo && req.body.mukerrer_onay !== true) {
    const onceki = db
      .prepare(`SELECT id, fatura_id, fatura_tarihi AS tarih FROM mal_kabulleri WHERE sube_id = ? AND fatura_no = ?
        AND geri_alma_tarihi IS NULL AND (? IS NULL OR tedarikci_id IS NULL OR tedarikci_id = ?) ORDER BY id`)
      .all(subeId, belgeNo, tedarikciId, tedarikciId)
      .find((k) => !(faturaId && k.fatura_id && k.fatura_id !== faturaId)
        && !(bagliFatura && k.fatura_id === faturaId)
        && !(belgeTarihi && k.tarih && belgeTarihi !== k.tarih));
    if (onceki) {
      return yanit(409, { error: `Bu fatura (${belgeNo}) daha önce mal kabul #${onceki.id} ile stoğa işlenmiş. Aynı ürünler ikinci kez stoğa girer.`, mukerrer: onceki.id });
    }
  }
  // SKT boş bırakıldıysa karttaki eski tarih sessizce yazılmaz: ekran başındaki kullanıcıya sorulur, yoksa SKT'siz girer
  const sktsiz = [...new Map(hazir.filter((k) => !k.skt && kartSkt(k.ilac)).map((k) => [k.ilac.id, { ilac_id: k.ilac.id, ad: k.ilac.ad, skt: k.ilac.skt }])).values()];
  if (sktsiz.length && req.body.skt_bos_sor === true && typeof req.body.skt_bos_onay !== 'boolean') {
    return yanit(409, { error: `Son kullanma tarihi girilmedi: ${sktsiz.map((k) => `${k.ad} (ürün kartındaki tarih ${k.skt.split('-').reverse().join('.')})`).join(', ')}.`, kod: 'skt_bos', urunler: sktsiz });
  }
  const sktAy = SKT.ayOku(subeId);
  const sktListesi = (durum) => hazir.filter((k) => SKT.sktDurumu(k.skt, sktAy) === durum).map((k) => ({ ilac_id: k.ilac.id, ad: k.ilac.ad, skt: k.skt }));
  const gecmisSkt = sktListesi('gecmis');
  if (gecmisSkt.length && req.body.skt_gecmis_onay !== true) {
    return yanit(409, { error: `Son kullanma tarihi geçmiş ürün var: ${gecmisSkt.map((k) => `${k.ad} (${k.skt.split('-').reverse().join('.')})`).join(', ')}.`, kod: 'skt_gecmis', urunler: gecmisSkt });
  }
  if (req.body.geri_cagirma_onay !== true) {
    const uyari = require('../geriCagirma').girisUyarisi(subeId, hazir.map((k) => ({
      ilac_id: k.ilac.id, ad: k.ilac.ad, partiler: [k.parti_no, ...k.karekodlar.map((kod) => kod.parti_no)]
    })));
    if (uyari) return yanit(409, uyari);
  }
  // Fatura (ya da e-Fatura dosyası) stoğa alınırken aynı mal daha önce faturasız girilmişse eczacı açıkça onaylamalı
  if ((fatura || odenecekKurusu !== null) && req.body.faturasiz_kabul_onay !== true) {
    const faturasiz = faturasizKabulBul(subeId, tedarikciId, hazir.map((k) => ({ ilac_id: k.ilac.id, adet: k.adet, mf: k.mf })));
    if (faturasiz?.tam) return yanit(409, { error: faturasiz.uyari, kod: 'faturasiz_kabul_var', faturasiz_kabul: faturasiz.id, tarih: faturasiz.tarih });
  }
  const elleBorc = toplam > 0 ? require('../odemeSekliServis').elleBorcDenetle({ fatura, belgeNo, tedarikciId, subeId, istek: req.body }) : null;
  if (elleBorc) return yanit(elleBorc.kod, elleBorc.veri);
  // Peşin faturanın ödemesi borçla birlikte yazılacak: para kasadan mı çıktı, ekran başındaki kullanıcıya sorulur
  const pesinSorusu = tedarikciId ? require('../odemeSekliServis').pesinKaynakDenetle({ fatura, tutar: toplam, subeId, istek: req.body }) : null;
  if (pesinSorusu) return yanit(pesinSorusu.kod, pesinSorusu.veri);
  try {
    const siparisKalemleri = siparis ? db.prepare('SELECT * FROM siparis_kalemleri WHERE siparis_id = ? ORDER BY id').all(siparis.id) : [];
    const teslimYaz = db.prepare('UPDATE siparis_kalemleri SET teslim_alinan = ? WHERE id = ?');
    const kabulId = Number(
      db
        .prepare(
          `INSERT INTO mal_kabulleri (sube_id, tedarikci_id, siparis_id, fatura_no, fatura_tarihi, toplam_tutar, kullanici_id, fatura_id, belge_anahtari, teslim_ozeti, teslim_istek_anahtari)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(subeId, tedarikciId, siparis?.id ?? null, belgeNo, belgeTarihi, toplam, req.user.id, faturaId, anahtar, teslimOzeti, istekAnahtari)
        .lastInsertRowid
    );
    const kalemEkle = db.prepare(
      `INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet, parti_no, skt, siparis_kalem_id, fatura_kalem_id, parti_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const yeniFiyatlar = new Map();
    for (const k of hazir) {
      const giren = k.adet + k.mf;
      let kalan = k.adet;
      let siparisKalemId = null;
      for (const kalem of siparisKalemleri) {
        if (!kalan || kalem.ilac_id !== k.ilac.id || kalem.teslim_alinan >= kalem.istenen_adet) continue;
        const pay = Math.min(kalan, kalem.istenen_adet - kalem.teslim_alinan);
        kalem.teslim_alinan += pay;
        teslimYaz.run(kalem.teslim_alinan, kalem.id);
        siparisKalemId ??= kalem.id;
        kalan -= pay;
      }
      db.prepare(
        `INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)
         ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = stok + excluded.stok`
      ).run(k.ilac.id, subeId, giren);
      const partiId = partiGiris(k.ilac.id, subeId, giren, { parti_no: k.parti_no, skt: k.skt, kaynak: `mal kabul #${kabulId}`, karttanSkt: false });
      const { lastInsertRowid: kalemId } = kalemEkle.run(kabulId, k.ilac.id, k.adet, k.mf, k.alis, k.birim, k.parti_no, k.skt, siparisKalemId, k.faturaKalemId, partiId);
      db.prepare('INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama, belge_anahtari) VALUES (?, ?, ?, ?, ?, ?)').run(
        k.ilac.id,
        subeId,
        'giris',
        giren,
        `Mal kabul #${kabulId}${belgeNo ? ` (fatura ${belgeNo})` : ''}${k.mf ? ` ${k.adet}+${k.mf} MF` : ''}`,
        anahtar
      );
      for (const kod of k.karekodlar) {
        hareketYaz({ subeId, tip: 'giris', k: kod, ilacId: k.ilac.id, malKabulId: kabulId, kullaniciId: req.user.id });
        db.prepare(`UPDATE karekod_hareketleri SET mal_kabul_kalem_id = ?
          WHERE mal_kabul_id = ? AND ilac_id = ? AND gtin = ? AND seri_no = ?`).run(kalemId, kabulId, k.ilac.id, kod.gtin, kod.seri_no);
      }
      // Kar hesaplari icin urunun alis fiyati MF dahil gercek birim maliyete cekilir
      if (alisGuncelle && !bagliFatura && k.adet && k.birim > 0) yeniFiyatlar.set(k.ilac.id, k.birim);
    }
    if (alisGuncelle && bagliFatura) {
      const urunler = new Set(hazir.map((k) => k.ilac.id));
      for (const [ilacId, yeni] of teslimFiyatlari(faturaId, subeId)) if (urunler.has(ilacId)) yeniFiyatlar.set(ilacId, yeni);
    }
    const fiyatKarari = alisFiyatiKarari([...yeniFiyatlar].map(([id, yeni]) => {
      const { ilac } = hazir.find((k) => k.ilac.id === id);
      return { ilac_id: id, ad: ilac.ad, eski: Number(ilac.alis_fiyati) || 0, yeni, satis: Number(ilac.satis_fiyati) || 0 };
    }), req.body.alis_dususu_onay);
    if (fiyatKarari.soru) return yanit(409, fiyatKarari.soru);
    const alisYaz = db.prepare('UPDATE ilaclar SET alis_fiyati = ? WHERE id = ?');
    for (const a of fiyatKarari.yaz) alisYaz.run(a.yeni, a.ilac_id);
    // Stok girişi geri alınırsa alış fiyatı eski hâline dönebilsin (hazir'daki fiyat bu kabulden önceki katalog fiyatıdır)
    const fiyatIzi = db.prepare(`UPDATE mal_kabul_kalemleri SET onceki_alis_fiyati = ?,
      yazilan_alis_fiyati = (SELECT alis_fiyati FROM ilaclar WHERE id = ilac_id) WHERE mal_kabul_id = ? AND ilac_id = ?`);
    for (const { ilac_id: ilacId } of fiyatKarari.yaz) fiyatIzi.run(hazir.find((k) => k.ilac.id === ilacId).ilac.alis_fiyati, kabulId, ilacId);
    // e-faturadan gelen vergi no, tedarikci kaydinda yoksa eklenir (sonraki faturalarda otomatik eslesir)
    const vknYeni = String(req.body.tedarikci_vkn || '').replace(/\D/g, '');
    if (tedarikci_id && /^\d{10,11}$/.test(vknYeni)) {
      db.prepare("UPDATE tedarikciler SET vergi_no = ? WHERE id = ? AND (vergi_no IS NULL OR vergi_no = '')").run(vknYeni, tedarikci_id);
    }
    const carpanYaz = db.prepare('UPDATE fatura_kalemleri SET birim_carpani = ? WHERE id = ?');
    for (const id of new Set(hazir.map((k) => k.faturaKalemId))) {
      const koli = faturaKalemMap.get(id)?.koli;
      if (koli) carpanYaz.run(koli.carpan, id);
    }
    KOLI.carpanlariKesinlestir({ subeId, kabulId, kullaniciId: req.user.id, ilacIdleri: hazir.map((k) => k.ilac.id),
      fatura: fatura || { tedarikci_vkn: req.body.tedarikci_vkn, tedarikci_ad: typeof req.body.tedarikci_ad === 'string' ? req.body.tedarikci_ad : null, fatura_no: req.body.fatura_no } });
    if (faturaId) {
      const faturaTamam = faturaKalemleri.every((f) => {
        const gelen = teslimler.get(f.id);
        return gelen.adet >= f.adet && gelen.mf >= f.mf;
      });
      db.prepare(`UPDATE faturalar SET siparis_id = ?, mal_kabul_id = ?,
        notlar = CASE WHEN ? = '' THEN notlar ELSE trim(COALESCE(notlar || char(10), '') || ?) END WHERE id = ? AND sube_id = ?`)
        .run(siparis?.id ?? null, faturaTamam ? kabulId : null, faturaFarkiNotu, faturaFarkiNotu, faturaId, subeId);
      faturadanOgren(faturaId);
    }
    if (siparis) {
      const eksikFatura = db.prepare(`SELECT 1 FROM faturalar f
        WHERE f.siparis_id = ? AND f.mal_kabul_id IS NULL AND f.iptal_tarihi IS NULL
        AND EXISTS (SELECT 1 FROM mal_kabulleri mk WHERE mk.fatura_id = f.id AND mk.geri_alma_tarihi IS NULL) LIMIT 1`).get(siparis.id);
      const tamam = !eksikFatura && siparisKalemleri.every((k) => k.teslim_alinan >= k.istenen_adet);
      db.prepare("UPDATE siparisler SET durum = ?, teslim_tarihi = CASE WHEN ? THEN datetime('now') ELSE NULL END WHERE id = ?")
        .run(tamam ? 'teslim_alindi' : 'kismi_teslim', Number(tamam), siparis.id);
    }
    // Faturali mal kabul tedarikci cari hesabina borc olarak islenir
    const borcId = kabulBorcuYaz({ kabulId, faturaId, tedarikciId, subeId, kullaniciId: req.user.id, tutar: toplam, belgeNo, belgeTarihi, faturaVadesi, anahtar, pesinKaynak: req.body.pesin_kaynak });
    const kasadan = borcId && require('../odemeSekliServis').pesinKasadanMi(subeId, borcId);
    return yanit(201, { ...kabulGetir(kabulId), ...(kasadan ? { pesin_kasadan: true } : {}), fiyat_onerileri: fiyatOnerileri(hazir, alisGuncelle ? fiyatKarari.degisen : null), psf_uyarilari: faturaId ? psfUyarilari(faturaId) : [], skt_uyarilari: sktListesi('yakin') });
  } catch (err) {
    // Günlüğe yalnızca hata türü ve kodu yazılır; ileti metni kişisel veri içerebileceği için yazılmaz
    console.error('[mal-kabul] kayıt hatası:', err?.name || 'Error', err?.code || err?.errcode || '-');
    return yanit(500, { error: 'Mal kabul kaydedilemedi' });
  }
}

router.post('/', faturaYetki('stok_aktar'), (req, res) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const { kod, veri } = kabulKaydet(req);
    if (kod === 201) db.exec('COMMIT');
    res.status(kod).json(veri);
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
});

// Stok girişini geri alma (mal kabul iptali): stok ve tedarikçi borcu ters kayıtla eski hâline döner, kayıt silinmez
router.post('/:id/geri-al', faturaYetki('stok_aktar'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const ger = gerekceOku(req.body, { zorunlu: true });
  if (ger.hata) return res.status(400).json({ error: ger.hata.replace('İşlem gerekçesi', 'Geri alma nedeni') });
  const kabulId = pozitifTamSayi(req.params.id);
  if (!kabulId) return res.status(404).json({ error: 'Mal kabul bulunamadı' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const { kod, veri } = kabulGeriAlVeIsle({ kabulId, subeId: req.user.sube_id, kullanici: req.user, neden: ger.gerekce });
    if (kod === 200) db.exec('COMMIT');
    res.status(kod).json(veri);
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
});

// Mal kabulü geri alır ve bağlı faturaya revizyon + olay kaydı yazar (açık işlem içinde)
function kabulGeriAlVeIsle({ kabulId, subeId, kullanici, neden }) {
  const k = db.prepare('SELECT fatura_id FROM mal_kabulleri WHERE id = ? AND sube_id = ?').get(kabulId, subeId);
  const fatura = k?.fatura_id ? db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(k.fatura_id, subeId) : null;
  const onceki = fatura ? anlikGoruntu(fatura) : null;
  const sonuc = malKabulGeriAl({ kabulId, subeId, kullanici, neden });
  if (sonuc.kod !== 200 || !fatura) return sonuc;
  const art = revizyonArtir(fatura.id, subeId, fatura.revizyon);
  if (!art.ok) return { kod: 409, veri: { error: 'Fatura aynı anda değiştirildi; tekrar deneyin.', kod: 'revizyon_cakismasi' } };
  const guncel = db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(fatura.id, subeId);
  olayKaydet({
    faturaId: fatura.id, subeId, revizyon: art.revizyon, islemTuru: sonuc.veri.baglanti_kaldirildi ? 'giris_baglantisi_kaldir' : 'stok_geri_al', kullanici,
    faturaNo: fatura.fatura_no, gerekce: neden, onceki, sonraki: anlikGoruntu(guncel)
  });
  return { kod: 200, veri: { ...sonuc.veri, revizyon: art.revizyon } };
}

module.exports = router;
module.exports.kabulGeriAlVeIsle = kabulGeriAlVeIsle;
module.exports.kabulKaydet = kabulKaydet;
Object.assign(module.exports, { faturaSatirlari, faturaTeslimleri, faturaBorcPayi, partiEslesiyor });
module.exports.onizlemeHazirla = onizlemeHazirla;
module.exports.psfUyarisi = psfUyarisi;
module.exports.psfUyarilari = psfUyarilari;
module.exports.faturaOnizlemeTeslimleri = (id) => {
  const satirlar = faturaSatirlari(id);
  const { satir } = faturaTeslimleri(id, satirlar);
  return new Map(satirlar.map((k) => [k.id, { ilac_id: k.eslesen_id, teslim: satir.get(k.id), ...(k.koli ? { koli_carpani: k.koli.carpan } : {}) }]));
};
