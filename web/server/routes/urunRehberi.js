// Urun rehberi API: herkes okur; yoksa yapay zekayla olusturulur; eczaci/yonetici duzeltir ve yeniler.
const express = require('express');
const { iptalsizSatis } = require('../satisIptali');
const { db, dbContext } = require('../db');
const { arkaIs } = require('../yazmaKilidi');
const { requireRole } = require('../auth');
const { asistanEtkinMi } = require('../asistan');
const R = require('../urunRehberi');
const GC = require('../geriCagirma');
const { yerelGun } = require('../zaman');

const router = express.Router();
const yonetici = requireRole('admin', 'eczaci');

// Ayni urun icin ayni anda tek uretim (cift dokunma, birden fazla cihaz)
const suruyor = new Map();

// Yapay zeka uretimi ucretlidir: kullanici basina gunluk sinir (kasiyer daha dusuk)
const GUNLUK_SINIR = { kasiyer: 20 };
const GUNLUK_VARSAYILAN = 200;
const gunlukSayac = new Map();
function gunlukHakVar(kullanici) {
  const gun = require('../zaman').yerelGun();
  const kayit = gunlukSayac.get(kullanici.id);
  if (!kayit || kayit.gun !== gun) {
    if (gunlukSayac.size > 5000) gunlukSayac.clear();
    gunlukSayac.set(kullanici.id, { gun, n: 1 });
    return true;
  }
  if (kayit.n >= (GUNLUK_SINIR[kullanici.rol] ?? GUNLUK_VARSAYILAN)) return false;
  kayit.n += 1;
  return true;
}

function ilacGetir(id) {
  return db
    .prepare(
      `SELECT i.id, i.ad, i.etken_madde, i.kategori, i.uretici, i.urun_tipi, i.receteli, i.recete_turu, i.gebelik_uyari, i.min_yas, i.yasli_uyari,
              b.endikasyon, b.atc_kodu, b.kub_url, b.kt_url
       FROM ilaclar i LEFT JOIN ilac_bilgi b ON b.ilac_id = i.id WHERE i.id = ?`
    )
    .get(Number(id));
}
const kayitGetir = (id) => db.prepare('SELECT * FROM urun_rehberi WHERE ilac_id = ?').get(Number(id));
function yanit(req, ilac, kayit) {
  const rehber = kayit ? JSON.parse(kayit.veri) : null;
  return {
    ilac_id: ilac.id,
    bilgi: { endikasyon: ilac.endikasyon, atc_kodu: ilac.atc_kodu, kub_url: ilac.kub_url, kt_url: ilac.kt_url, gebelik_uyari: ilac.gebelik_uyari, min_yas: ilac.min_yas, yasli_uyari: Boolean(ilac.yasli_uyari), receteli: Boolean(ilac.receteli) },
    rehber: rehber ? { ...rehber, birlikte_onerilebilir: R.katalogEslestir(rehber, ilac.id, req.user.sube_id) } : null,
    kaynak: kayit ? kayit.kaynak : null,
    olusturan: kayit ? kayit.olusturan : null,
    guncelleme: kayit ? kayit.guncelleme : null,
    yapay_zeka: asistanEtkinMi(),
    duzenleyebilir: ['admin', 'eczaci'].includes(req.user.rol)
  };
}

// ---- Kasa: sepetteki urunler icin "hastaya sorun" ve "birlikte onerin" kartlari ----
router.post('/sepet', (req, res) => {
  const ids = [...new Set((Array.isArray(req.body && req.body.ilac_ids) ? req.body.ilac_ids : []).map(Number).filter(Boolean))].slice(0, 50);
  const getir = db.prepare('SELECT r.veri, i.id, i.ad FROM urun_rehberi r JOIN ilaclar i ON i.id = r.ilac_id WHERE r.ilac_id = ?');
  const sonuc = [];
  const bugun = yerelGun();
  for (const id of ids) {
    const r = getir.get(id);
    if (!r) continue;
    const v = JSON.parse(r.veri);
    const oneriler = R.katalogEslestir(v, id, req.user.sube_id)
      .map((b) => ({ ...b, urunler: b.urunler.filter((u) => u.stok > 0 && !ids.includes(u.id) && !GC.oneriEngeli(req.user.sube_id, u, bugun)).slice(0, 2) }))
      .filter((b) => b.urunler.length)
      .slice(0, 3);
    sonuc.push({ ilac_id: id, ad: r.ad, hastaya_sorun: (v.hastaya_sorun || []).slice(0, 3), ne_zaman: v.ne_zaman || null, kullanim: (v.kullanim || []).slice(0, 2), oneriler });
  }
  res.json(sonuc);
});

// ---- Satis sonrasi hastaya kullanim notu (WhatsApp / SMS / paylasim) ----
router.get('/hasta-notu/:satisId', (req, res) => {
  const satis = db.prepare('SELECT s.id, s.sube_id, m.ad_soyad, m.telefon FROM satislar s LEFT JOIN musteriler m ON m.id = s.musteri_id WHERE s.id = ?').get(Number(req.params.satisId));
  if (!satis || (req.user.rol !== 'admin' && satis.sube_id !== req.user.sube_id)) return res.status(404).json({ error: 'Satış bulunamadı' });
  const kalemler = db.prepare('SELECT sk.ilac_id, sk.ilac_adi, sk.kullanim, r.veri FROM satis_kalemleri sk LEFT JOIN urun_rehberi r ON r.ilac_id = sk.ilac_id WHERE sk.satis_id = ? ORDER BY sk.id').all(satis.id);
  const bolumler = [];
  for (const k of kalemler) {
    const v = k.veri ? JSON.parse(k.veri) : null;
    const satirlar = [];
    if (k.kullanim) satirlar.push(`Kullanım: ${k.kullanim}`);
    else if (v && v.kullanim.length) satirlar.push(`Kullanım: ${v.kullanim.slice(0, 2).join('; ')}`);
    if (v && v.ne_zaman) satirlar.push(`Ne zaman: ${v.ne_zaman}`);
    if (v && v.dikkat.length) satirlar.push(`Dikkat: ${v.dikkat[0]}`);
    if (v && v.saklama) satirlar.push(`Saklama: ${v.saklama}`);
    if (satirlar.length) bolumler.push(`💊 ${k.ilac_adi}\n${satirlar.map((x) => `• ${x}`).join('\n')}`);
  }
  if (!bolumler.length) return res.status(404).json({ error: 'Bu satıştaki ürünler için kullanım bilgisi yok. Ürün kartlarında "Kullanım ve öneriler" bölümünü oluşturun ya da kasada kullanım talimatı yazın.' });
  const ad = satis.ad_soyad ? ` ${satis.ad_soyad.split(' ')[0]}` : '';
  const metin = `Merhaba${ad}, eczanemizden aldığınız ürünlerin kullanım bilgileri:\n\n${bolumler.join('\n\n')}\n\nBu bilgiler genel bilgilendirme amaçlıdır; kullanma talimatını okuyun, sorularınız için bize ulaşın. Sağlıklı günler dileriz.`;
  res.json({ metin, telefon: satis.telefon || null, musteri: satis.ad_soyad || null, urun_sayisi: bolumler.length });
});

// ---- Toplu olusturma: en cok satan, rehberi olmayan urunler arka planda hazirlanir ----
const toplu = { calisiyor: false, toplam: 0, tamamlanan: 0, hatali: 0, son_hata: null, baslangic: null, bitis: null, durdur: false };
router.get('/toplu/durum', yonetici, (req, res) => res.json({ ...toplu, durdur: undefined, eksik: eksikSayisi() }));
function eksikSayisi() {
  return db.prepare("SELECT COUNT(*) AS n FROM ilaclar i WHERE NOT EXISTS (SELECT 1 FROM urun_rehberi r WHERE r.ilac_id = i.id)").get().n;
}
router.post('/toplu', yonetici, (req, res) => {
  if (process.env.ECZAM_DEMO === '1') return res.status(403).json({ error: 'Deneme sürümünde toplu oluşturma kapalı' });
  if (toplu.calisiyor) return res.status(409).json({ error: 'Toplu oluşturma zaten sürüyor' });
  if (!asistanEtkinMi()) return res.status(503).json({ error: 'Yapay zeka bağlı değil. Sistem → Yapay Zeka Bağlantısı bölümünden bağlayın.' });
  const adet = Math.min(200, Math.max(1, Number(req.body && req.body.adet) || 50));
  // Son 90 gunde en cok satanlar once; satisi olmayanlar sonra (ada gore)
  const liste = db
    .prepare(
      `SELECT i.id, i.ad, i.etken_madde, i.kategori, i.uretici, i.urun_tipi, i.receteli, i.recete_turu, b.endikasyon, b.atc_kodu,
              COALESCE((SELECT SUM(sk.adet) FROM satis_kalemleri sk JOIN satislar s ON s.id = sk.satis_id WHERE sk.ilac_id = i.id AND ${iptalsizSatis('s')} AND s.tarih >= datetime('now', '-90 days')), 0) AS satilan
       FROM ilaclar i LEFT JOIN ilac_bilgi b ON b.ilac_id = i.id
       WHERE NOT EXISTS (SELECT 1 FROM urun_rehberi r WHERE r.ilac_id = i.id)
       ORDER BY satilan DESC, i.ad LIMIT ?`
    )
    .all(adet);
  if (!liste.length) return res.status(400).json({ error: 'Bilgisi eksik ürün kalmadı' });
  Object.assign(toplu, { calisiyor: true, toplam: liste.length, tamamlanan: 0, hatali: 0, son_hata: null, baslangic: new Date().toISOString(), bitis: null, durdur: false });
  const uret = req.app.locals.rehberUretici || ((i) => R.yapayZekaIleOlustur(i));
  const kullaniciId = req.user.id;
  // Istek baglamindan bagimsiz calissin (ana veritabani)
  dbContext.exit(() => {
    const kuyruk = [...liste];
    const isci = async () => {
      while (kuyruk.length && !toplu.durdur) {
        const ilac = kuyruk.shift();
        try {
          await arkaIs(async () => {
            const { veri, olusturan } = await uret(ilac);
            db.prepare(
              `INSERT INTO urun_rehberi (ilac_id, veri, kaynak, olusturan, guncelleyen_id, guncelleme) VALUES (?, ?, 'yapay-zeka', ?, ?, datetime('now'))
               ON CONFLICT(ilac_id) DO NOTHING`
            ).run(ilac.id, JSON.stringify(R.normalize(veri)), olusturan, kullaniciId);
          }, { bekle: true });
          toplu.tamamlanan += 1;
        } catch (err) {
          toplu.hatali += 1;
          toplu.son_hata = `${ilac.ad}: ${err.kullanici ? err.message : err.status === 401 ? 'anahtar geçersiz' : /credit|quota|billing/i.test(String(err.message)) ? 'kredi bitti' : 'oluşturulamadı'}`;
          // Anahtar/kredi sorununda devam etmenin anlami yok
          if (err.status === 401 || /credit|quota|billing/i.test(String(err.message))) toplu.durdur = true;
        }
      }
    };
    Promise.all([isci(), isci()]).finally(() => {
      Object.assign(toplu, { calisiyor: false, bitis: new Date().toISOString() });
      require('../push').pushGonder('urun_bilgisi', { kullanici: kullaniciId }).catch(() => {});
    });
  });
  res.status(202).json({ toplam: liste.length });
});
router.post('/toplu/durdur', yonetici, (req, res) => {
  toplu.durdur = true;
  res.json({ ok: true });
});

router.get('/:id', (req, res) => {
  const ilac = ilacGetir(req.params.id);
  if (!ilac) return res.status(404).json({ error: 'Ürün bulunamadı' });
  res.json(yanit(req, ilac, kayitGetir(ilac.id)));
});

// Olustur: rehberi olmayan urunde herkes; var olani yenilemek yalnizca eczaci/yonetici
router.post('/:id/olustur', async (req, res) => {
  const ilac = ilacGetir(req.params.id);
  if (!ilac) return res.status(404).json({ error: 'Ürün bulunamadı' });
  const mevcut = kayitGetir(ilac.id);
  if (mevcut && !['admin', 'eczaci'].includes(req.user.rol)) return res.status(403).json({ error: 'Bilgiyi yalnızca eczacı yenileyebilir' });
  if (!asistanEtkinMi()) return res.status(503).json({ error: 'Yapay zeka bağlı değil. Sistem → Yapay Zeka Bağlantısı bölümünden bağlayın ya da bilgileri elle girin.' });
  if (!gunlukHakVar(req.user)) return res.status(429).json({ error: 'Bugünkü yapay zeka üretim sınırına ulaşıldı. Yarın tekrar deneyin.' });
  try {
    if (!suruyor.has(ilac.id)) {
      const uret = req.app.locals.rehberUretici || ((i) => R.yapayZekaIleOlustur(i));
      suruyor.set(ilac.id, Promise.resolve().then(() => uret(ilac)).finally(() => suruyor.delete(ilac.id)));
    }
    const { veri, olusturan } = await suruyor.get(ilac.id);
    db.prepare(
      `INSERT INTO urun_rehberi (ilac_id, veri, kaynak, olusturan, guncelleyen_id, guncelleme) VALUES (?, ?, 'yapay-zeka', ?, ?, datetime('now'))
       ON CONFLICT(ilac_id) DO UPDATE SET veri = excluded.veri, kaynak = 'yapay-zeka', olusturan = excluded.olusturan, guncelleyen_id = excluded.guncelleyen_id, guncelleme = excluded.guncelleme`
    ).run(ilac.id, JSON.stringify(R.normalize(veri)), olusturan, req.user.id);
    res.json(yanit(req, ilac, kayitGetir(ilac.id)));
  } catch (err) {
    console.error('Urun rehberi olusturulamadi', ilac.id, err.status || '', err.message);
    const mesaj = err.kullanici ? err.message : err.status === 401 ? 'Yapay zeka anahtarı geçersiz.' : /credit|quota|billing/i.test(String(err.message)) ? 'Yapay zeka hesabında kredi kalmadı.' : 'Ürün bilgisi şu an oluşturulamadı; biraz sonra yeniden deneyin.';
    res.status(err.kullanici ? 422 : 502).json({ error: mesaj });
  }
});

// Eczaci duzeltmesi (tum rehber gonderilir)
router.put('/:id', yonetici, (req, res) => {
  const ilac = ilacGetir(req.params.id);
  if (!ilac) return res.status(404).json({ error: 'Ürün bulunamadı' });
  const veri = R.normalize(req.body || {});
  if (R.bosMu(veri)) return res.status(400).json({ error: 'En az özet ya da bir bölüm doldurulmalı' });
  db.prepare(
    `INSERT INTO urun_rehberi (ilac_id, veri, kaynak, olusturan, guncelleyen_id, guncelleme) VALUES (?, ?, 'eczaci', ?, ?, datetime('now'))
     ON CONFLICT(ilac_id) DO UPDATE SET veri = excluded.veri, kaynak = 'eczaci', olusturan = excluded.olusturan, guncelleyen_id = excluded.guncelleyen_id, guncelleme = excluded.guncelleme`
  ).run(ilac.id, JSON.stringify(veri), req.user.ad_soyad || req.user.kullanici_adi || 'Eczacı', req.user.id);
  res.json(yanit(req, ilac, kayitGetir(ilac.id)));
});

router.delete('/:id', yonetici, (req, res) => {
  db.prepare('DELETE FROM urun_rehberi WHERE ilac_id = ?').run(Number(req.params.id));
  res.status(204).end();
});

module.exports = router;
