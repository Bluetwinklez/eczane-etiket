const { yerelGun } = require('../zaman');
const express = require('express');
const path = require('path');
const fs = require('node:fs/promises');
const { createHmac, randomBytes } = require('node:crypto');
const { db, ayarOku, ayarYaz } = require('../db');
const { arkaIs } = require('../yazmaKilidi');
const { requireRole, yoneticiIkiAdimZorunlu } = require('../auth');
const { demoHesabiMi } = require('../demo');
const { TABLO_SIRASI, otomatikYedekleriListele } = require('../yedek');
const paket = require('../../package.json');
const { surumBilgisi } = require('../surum');
const guncellemeServisi = require('../guncellemeServisi');
const { yenilikler, surumGecerliMi } = require('../surumNotlari');
const { hataKaydet, sonHatalar } = require('../hataGunlugu');
const { aktarimAyarlariGecerliMi } = require('../ayarDenetimi');
const { nesneOku } = require('../ayarJson');
const { telefonBaglantiAcikMi, telefonBaglantiDurumu } = require('../telefonBaglanti');

const router = express.Router();
const BASLANGIC = Date.now();
const AKTARIM_IMZA = randomBytes(32);

function aktarilabilirAyarlariOku() {
  return {
    isletme_ayarlari: require('./ayarlar').isletmeAyarlari(),
    yedek_belgeler_dahil: require('../belgeDosyalari').yedegeDahilMi()
  };
}

function ayarIslemi(islem) {
  db.exec('SAVEPOINT ayar_islemi');
  try {
    islem();
    db.exec('RELEASE ayar_islemi');
  } catch (err) {
    db.exec('ROLLBACK TO ayar_islemi; RELEASE ayar_islemi');
    throw err;
  }
}

router.get('/ayarlar/disa-aktar', requireRole('admin'), (req, res) => {
  res.set('Cache-Control', 'no-store').attachment('eczam-ayarlar.json').json({ bicim: 1, ayarlar: aktarilabilirAyarlariOku() });
});

router.post('/ayarlar/ice-aktar', requireRole('admin'), (req, res) => {
  const { bicim, ayarlar, onay } = req.body || {};
  if (bicim !== 1 || !aktarimAyarlariGecerliMi(ayarlar)) {
    return res.status(400).json({ error: 'Ayar dosyasının biçimi, anahtarları veya değerleri geçersiz.' });
  }
  const mevcut = aktarilabilirAyarlariOku();
  const degisiklikler = Object.keys(mevcut).filter((anahtar) => Object.hasOwn(ayarlar, anahtar)).map((anahtar) => {
    const once = mevcut[anahtar];
    const sonra = anahtar === 'isletme_ayarlari' ? {
      kasiyer_indirim_limiti: ayarlar[anahtar].kasiyer_indirim_limiti,
      kor_kapanis: ayarlar[anahtar].kor_kapanis,
      // Eski surumun dosyasinda bu alan yoktur: yoneticinin koydugu sinir oldugu gibi kalir
      kasiyer_kasa_cikis_limiti: ayarlar[anahtar].kasiyer_kasa_cikis_limiti ?? once.kasiyer_kasa_cikis_limiti
    } : ayarlar[anahtar];
    return { anahtar, once, sonra };
  }).filter(({ once, sonra }) => JSON.stringify(once) !== JSON.stringify(sonra));

  const imza = createHmac('sha256', AKTARIM_IMZA).update(JSON.stringify([req.sessionID, req.user.id, degisiklikler])).digest('hex');
  res.set('Cache-Control', 'no-store');
  if (onay === undefined) return res.json({ degisiklikler, onay: imza });
  if (onay !== imza) return res.status(409).json({ error: 'Ayarlar değişti veya onay geçersiz. Önizlemeyi yeniden açın.' });
  if (demoHesabiMi(req.user)) return res.status(403).json({ error: 'Demo hesabında kullanılamaz' });

  ayarIslemi(() => {
    for (const { anahtar, sonra } of degisiklikler) {
      const deger = anahtar === 'isletme_ayarlari' ? JSON.stringify({ ...nesneOku(ayarOku(anahtar)), ...sonra }) : sonra ? '1' : '0';
      ayarYaz(anahtar, deger);
    }
  });
  res.json({ degisiklikler });
});

router.get('/ayarlar/degisiklikler', requireRole('admin'), (req, res) => {
  const satirlar = db.prepare(`SELECT tarih, kullanici_adi, kayit_id AS anahtar, detay
    FROM islem_kayitlari WHERE kaynak = 'ayar_degisikligi' AND sube_id = ? ORDER BY id DESC LIMIT 20`).all(req.user.sube_id);
  res.set('Cache-Control', 'no-store').json(satirlar.map(({ detay, ...satir }) => ({ ...satir, ...nesneOku(detay) })));
});

// Ornek verileri kaldirma: once liste, sonra onay imzasiyla silme (ornekKaldir.js)
router.get('/ornek-veri', requireRole('admin'), (req, res) => {
  res.set('Cache-Control', 'no-store').json(require('../ornekKaldir').incele(req.user.sube_id));
});

router.post('/ornek-veri/kaldir', requireRole('admin'), (req, res) => arkaIs(async () => {
  if (process.env.ECZAM_DEMO === '1' || demoHesabiMi(req.user)) return res.status(403).json({ error: 'Demo sunucusunda örnek veriler kaldırılamaz' });
  const { incele } = require('../ornekKaldir');
  const degisti = 'Liste değişti ya da onay eksik. Listeyi yeniden açın.';
  const once = incele(req.user.sube_id);
  if (!once.toplam || req.body?.onay !== once.onay) return res.status(409).json({ error: degisti });
  let yedek;
  try {
    yedek = (await require('../yedek').gunlukYedekAl({ zorla: true, bekle: true })).dosya;
  } catch (err) {
    return res.status(500).json({ error: 'Silmeden önce yedek alınamadı, hiçbir şey silinmedi: ' + err.message });
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    // Yedek alinirken bir kayit kullanilmis olabilir: kilit altinda yeniden bakilir
    const { silinecek, sayilar, onay } = incele(req.user.sube_id);
    if (onay !== req.body.onay) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: degisti });
    }
    for (const [grup, tablo] of [['urunler', 'ilaclar'], ['musteriler', 'musteriler'], ['tedarikciler', 'tedarikciler'], ['subeler', 'subeler']]) {
      const sil = db.prepare(`DELETE FROM ${tablo} WHERE id = ?`);
      for (const { id } of silinecek[grup]) sil.run(id);
    }
    // Acilista ornekler yeniden eklenmesin
    ayarYaz('ornek_veri_kaldirildi', '1');
    db.prepare(`INSERT INTO islem_kayitlari (kullanici_id, kullanici_adi, sube_id, yontem, yol, kaynak, durum_kodu, detay, ip)
      VALUES (?, ?, ?, 'DELETE', '/api/sistem/ornek-veri', 'ornek_veri', 200, ?, ?)`)
      .run(req.user.id, req.user.kullanici_adi, req.user.sube_id, JSON.stringify({ ...sayilar, yedek }), req.ip);
    db.exec('COMMIT');
    res.json({ sayilar, yedek });
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}, { bekle: true }));

router.post('/ayarlar/bildirimleri-sifirla', requireRole('admin'), (req, res) => {
  if (req.body?.onay !== true) return res.status(400).json({ error: 'Varsayılana dönmek için onay gerekli.' });
  if (demoHesabiMi(req.user)) return res.status(403).json({ error: 'Demo hesabında kullanılamaz' });
  const G = require('../gunSonuOzeti');
  const R = require('../aylikRapor');
  const sifirla = (mevcut, saat, yaz) => {
    if (!mevcut.aktif && !mevcut.adres && mevcut.saat === saat) return;
    yaz({ aktif: false, adres: '', saat });
  };
  ayarIslemi(() => {
    sifirla(G.ayarlariOku(), '21:00', G.ayarlariYaz);
    sifirla(R.ayarGetir(req.user.sube_id), '08:00', (varsayilan) => R.ayarKaydet(req.user.sube_id, varsayilan));
  });
  res.json({ ok: true });
});

// ---- Duyuru panosu: subeye ozel veya tum subelere (sube_id NULL) ----
router.get('/duyurular', (req, res) => {
  res.json(
    db
      .prepare(
        `SELECT d.*, k.ad_soyad AS yazan FROM duyurular d LEFT JOIN kullanicilar k ON k.id = d.kullanici_id
         WHERE (d.sube_id IS NULL OR d.sube_id = ?) AND (d.bitis IS NULL OR d.bitis >= ?)
         ORDER BY d.onemli DESC, d.tarih DESC LIMIT 20`
      )
      .all(req.user.sube_id, yerelGun())
  );
});

router.post('/duyurular', requireRole('admin', 'eczaci'), (req, res) => {
  const { metin, onemli = false, tum_subeler = false } = req.body;
  const baslik = typeof req.body.baslik === 'string' ? req.body.baslik.trim() : '';
  if (!baslik) return res.status(400).json({ error: 'Başlık zorunludur' });
  if (metin != null && typeof metin !== 'string') return res.status(400).json({ error: 'Duyuru metni geçersiz' });
  const bitis = req.body.bitis === '' ? null : req.body.bitis ?? null;
  if (bitis !== null && !require('../zaman').gecerliGun(bitis)) return res.status(400).json({ error: 'Bitiş tarihi geçersiz' });
  if (typeof onemli !== 'boolean') return res.status(400).json({ error: 'Önem seçimi geçersiz' });
  if (typeof tum_subeler !== 'boolean') return res.status(400).json({ error: 'Şube seçimi geçersiz' });
  // Yalnizca yonetici tum subelere duyuru yapabilir
  const subeId = tum_subeler && req.user.rol === 'admin' ? null : req.user.sube_id;
  const info = db
    .prepare('INSERT INTO duyurular (sube_id, baslik, metin, onemli, bitis, kullanici_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(subeId, baslik.slice(0, 120), metin?.trim().slice(0, 1000) || null, onemli ? 1 : 0, bitis, req.user.id);
  res.status(201).json(db.prepare('SELECT * FROM duyurular WHERE id = ?').get(info.lastInsertRowid));
});

router.delete('/duyurular/:id', requireRole('admin', 'eczaci'), (req, res) => {
  const d = db.prepare('SELECT * FROM duyurular WHERE id = ?').get(req.params.id);
  if (!d || (d.sube_id !== null && d.sube_id !== req.user.sube_id)) return res.status(404).json({ error: 'Duyuru bulunamadı' });
  if (d.sube_id === null && req.user.rol !== 'admin') return res.status(403).json({ error: 'Tüm şubelere yapılan duyuruyu yalnızca yönetici silebilir' });
  db.prepare('DELETE FROM duyurular WHERE id = ?').run(d.id);
  res.status(204).end();
});

// ---- Sistem durumu (yonetici) ----
async function veritabaniDiskBoslugu() {
  const { file } = db.prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get();
  if (!file || typeof fs.statfs !== 'function') return null;
  try {
    const { bavail, bsize, frsize } = await fs.statfs(path.dirname(file));
    return bavail * (frsize || bsize);
  } catch {
    return null;
  }
}

function sonYedekHatasiOku() {
  try {
    const hata = JSON.parse(ayarOku('son_yedek_hatasi') || 'null');
    if (typeof hata?.mesaj !== 'string' || !hata.mesaj) return null;
    const zamanMs = Date.parse(hata.zaman);
    return { zamanMs: Number.isFinite(zamanMs) ? zamanMs : null, mesaj: hata.mesaj };
  } catch {
    return null;
  }
}

function sistemSagligi() {
  const sayfa = db.prepare('PRAGMA page_count').get().page_count;
  const boyut = db.prepare('PRAGMA page_size').get().page_size;
  return { surum: paket.version, calisma_suresi_sn: Math.floor(process.uptime()), veritabani_boyutu_bayt: sayfa * boyut };
}

router.get('/olcum', requireRole('admin'), async (req, res) => {
  const { rss, heapUsed } = process.memoryUsage();
  const sayfa = db.prepare('PRAGMA page_count').get().page_count;
  const boyut = db.prepare('PRAGMA page_size').get().page_size;
  const sonYedek = Number(ayarOku('son_otomatik_yedek'));
  res.set('Cache-Control', 'no-store').json({
    calismaSuresiSn: Math.floor(process.uptime()),
    bellek: { rss, heapUsed },
    veritabaniBoyutu: sayfa * boyut,
    veritabaniKipi: db.prepare('PRAGMA journal_mode').get().journal_mode,
    surum: paket.version,
    sonBasariliYedekMs: sonYedek > 0 && Number.isFinite(new Date(sonYedek).getTime()) ? sonYedek : null,
    sonYedekHatasi: sonYedekHatasiOku(),
    bosDiskBayt: await veritabaniDiskBoslugu(),
    ...req.app.locals.olcum.ozet()
  });
});

router.get('/yavas-istekler', requireRole('admin'), (req, res) => {
  res.set('Cache-Control', 'no-store').json(req.app.locals.yavasIstek.ozet());
});

router.delete('/yavas-istekler', requireRole('admin'), (req, res) => {
  req.app.locals.yavasIstek.sifirla();
  res.status(204).end();
});

router.get('/durum', requireRole('admin'), (req, res) => {
  const sayfa = db.prepare('PRAGMA page_count').get().page_count;
  const boyut = db.prepare('PRAGMA page_size').get().page_size;
  const tablolar = TABLO_SIRASI.map((t) => ({ tablo: t, kayit: db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c }))
    .sort((a, b) => b.kayit - a.kayit);
  let yedekler;
  try {
    yedekler = otomatikYedekleriListele();
  } catch {
    yedekler = [];
  }
  res.json({
    surum: paket.version,
    commit: surumBilgisi().kisa,
    node: process.version,
    platform: process.platform,
    calisma_suresi_sn: Math.floor((Date.now() - BASLANGIC) / 1000),
    sunucu_saati: new Date().toISOString(),
    veritabani: {
      yol: process.env.ECZANEM_DB_PATH === ':memory:' ? 'bellek' : path.basename(process.env.ECZANEM_DB_PATH || 'eczane.db'),
      boyut_bayt: sayfa * boyut,
      toplam_kayit: tablolar.reduce((t, x) => t + x.kayit, 0)
    },
    tablolar,
    son_yedek: yedekler[0] || null,
    yedek_sayisi: yedekler.length,
    aktif_oturum: db.prepare("SELECT COUNT(*) AS c FROM oturumlar WHERE bitis > ? AND veri != '{}'").get(Date.now()).c,
    smtp: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
    sms: require('../bildirim').smsSaglayici()
  });
});

// SMS ayarini denemek icin tek bir test mesaji (yonetici)
router.post('/sms-test', requireRole('admin'), async (req, res) => {
  const { smsGonder, smsSaglayici } = require('../bildirim');
  if (!smsSaglayici()) return res.status(400).json({ error: 'SMS sağlayıcısı ayarlı değil (.env: SMS_SAGLAYICI)' });
  if (demoHesabiMi(req.user)) return res.status(403).json({ error: 'Demo hesabında kullanılamaz' });
  try {
    await smsGonder(req.body && req.body.telefon, 'Eczam SMS ayarı çalışıyor ✓');
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

router.get('/telefon-baglanti', requireRole('admin'), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!telefonBaglantiAcikMi()) return res.status(404).json({ error: 'Telefon bağlantısı yalnızca yerel kurulumda açık.' });
  const tls = require('../tls');
  res.json(await telefonBaglantiDurumu(req.app.locals.telefonDinleyicileri, tls.yonlendirmeModu(), tls.durum()));
});

// HTTPS durumu: adresler, sertifika bitisi, CA parmak izi (cihaza kurarken karsilastirmak icin)
router.get('/https', requireRole('admin'), (req, res) => {
  const d = require('../tls').durum();
  const adresler = d.aktif && d.adlar && d.port
    ? [...d.adlar.ip.filter((ip) => ip !== '127.0.0.1'), ...d.adlar.dns.filter((n) => n !== 'localhost')].map((h) => `https://${h}:${d.port}`)
    : [];
  res.json({ ...d, adresler, simdi_https: req.secure, yonlendirme: require('../tls').yonlendirmeModu() });
});

router.put('/https', requireRole('admin'), (req, res) => {
  if (process.env.ECZAM_HTTP_YONLENDIR === '0') {
    return res.status(409).json({ error: 'HTTPS yönlendirmesi ECZAM_HTTP_YONLENDIR=0 nedeniyle kapalı. Ortam ayarını değiştirip sunucuyu yeniden başlatın.' });
  }
  const tls = require('../tls');
  const sonra = req.body?.yonlendirme;
  const gecerli = tls.yonlendirmeAyarla(sonra);
  if (!gecerli) return res.status(400).json({ error: 'Geçersiz yönlendirme seçimi' });
  res.json({ yonlendirme: sonra });
});

router.get('/iki-adim-politikasi', requireRole('admin'), (req, res) => {
  res.json({ zorunlu: yoneticiIkiAdimZorunlu(req.user) });
});

router.put('/iki-adim-politikasi', requireRole('admin'), (req, res) => {
  const { zorunlu } = req.body;
  if (typeof zorunlu !== 'boolean') return res.status(400).json({ error: 'Geçerli bir tercih seçin' });
  if (demoHesabiMi(req.user)) return res.status(403).json({ error: 'Demo hesabında kullanılamaz' });
  if (zorunlu && !req.user.totp_aktif) return res.status(409).json({ error: 'Önce kendi hesabınızda iki adımlı girişi etkinleştirin' });
  if (zorunlu && !req.session.ikiAdimDogrulandi) return res.status(409).json({ error: 'İki adımlı kodunuzla yeniden giriş yapın' });
  ayarYaz('yonetici_iki_adim_zorunlu', zorunlu ? '1' : '0');
  res.json({ zorunlu });
});

// ---- Kurulum kontrol listesi ve yedek sagligi (yonetici) ----
router.get('/kurulum', requireRole('admin'), async (req, res) => {
  const liste = await require('../kurulum').kontroller();
  const zorunlu = liste.filter((x) => !x.istege_bagli);
  res.json({ adimlar: liste, tamamlanan: zorunlu.filter((x) => x.tamam).length, toplam: zorunlu.length });
});
router.get('/yedek-saglik', requireRole('admin'), async (req, res) => res.json(await require('../kurulum').yedekSaglik()));
router.post('/yedek-saglik/test', requireRole('admin'), async (req, res) => {
  const { otomatikYedekleriListele, yedekTestiKaydetIscide } = require('../yedek');
  const son = otomatikYedekleriListele()[0];
  if (!son) return res.status(404).json({ error: 'Test edilecek otomatik yedek bulunamadı' });
  res.json(await yedekTestiKaydetIscide(son.dosya));
});


// ---- Destek: hata raporu, tarayici hatasi kaydi, guncelleme kontrolu ----
router.get('/surum', (req, res) => res.json({ ...surumBilgisi(), node: process.version, platform: process.platform }));

// "Bu surumde ne degisti": CHANGELOG.md'den sonra=<surum>'den yeni bolumler (en cok 5). Yalniz duz metin.
router.get('/yenilikler', (req, res) => {
  const sonra = req.query.sonra;
  if (sonra !== undefined && !surumGecerliMi(sonra)) return res.status(400).json({ error: 'Geçersiz sürüm' });
  res.json(yenilikler(sonra));
});

// Tarayicida yakalanan hata (kullanici bildirmeden de kaydedilir); her istek kisa tutulur.
// Kullanici basina saatte en fazla 60 kayit: elle gonderilen yigin kayit gunlugu dondurup
// gercek sunucu hatalarini silmesin (tarayici zaten sayfa basina 10 gonderir).
const ISTEMCI_HATA_SINIRI = 60;
const istemciHataSayaci = new Map();
router.post('/istemci-hata', (req, res) => {
  const b = req.body || {};
  if (!b.mesaj) return res.status(400).json({ error: 'Mesaj gerekli' });
  const saat = Math.floor(Date.now() / 3600000);
  const sayac = istemciHataSayaci.get(req.user.id);
  if (!sayac || sayac.saat !== saat) {
    if (istemciHataSayaci.size > 5000) istemciHataSayaci.clear();
    istemciHataSayaci.set(req.user.id, { saat, sayi: 1 });
  } else if (++sayac.sayi > ISTEMCI_HATA_SINIRI) {
    return res.status(429).json({ error: 'Çok fazla hata kaydı gönderildi' });
  }
  hataKaydet('tarayici', b.mesaj, { sayfa: b.sayfa || '', yigin: b.yigin || '', kullanici: req.user.kullanici_adi });
  res.status(201).json({ ok: true });
});

router.get('/hata-raporu', requireRole('admin', 'eczaci'), (req, res) => {
  const adet = Math.min(100, Math.max(1, Number(req.query.adet) || 30));
  res.json({ ...surumBilgisi(), node: process.version, platform: process.platform, sunucu_saati: new Date().toISOString(), hatalar: sonHatalar(adet) });
});

// Güncelleme durumu önbellekten gelir (arka planda 6 saatte bir kontrol edilir); GitHub'a her istekte gidilmez.
router.get('/guncelleme', requireRole('admin', 'eczaci'), async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await guncellemeServisi.durumGetir());
});

router.post('/guncelleme/kontrol', requireRole('admin', 'eczaci'), async (req, res) => {
  await guncellemeServisi.kontrolEt({ elle: true });
  res.set('Cache-Control', 'no-store').json(await guncellemeServisi.durumGetir());
});

function ayniKokenMi(req) {
  const koken = req.get('Origin');
  let kokenHost = null;
  try {
    kokenHost = koken ? new URL(koken).host.toLowerCase() : null;
  } catch { /* geçersiz köken reddedilir */ }
  return Boolean(kokenHost) && kokenHost === String(req.get('Host') || '').toLowerCase();
}

// Otomatik / elle güncelleme seçimi ve saat penceresi: yalnız yönetici değiştirir, kayıt anında geçerli olur.
router.put('/guncelleme/otomatik', requireRole('admin'), async (req, res) => {
  if (!ayniKokenMi(req)) return res.status(403).json({ error: 'Ayar yalnızca Eczam ekranından değiştirilebilir.', kod: 'gecersiz_koken' });
  if (demoHesabiMi(req.user)) return res.status(403).json({ error: 'Demo hesabında kullanılamaz' });
  const b = req.body || {};
  try {
    guncellemeServisi.otomatikAyarKaydet({ acik: b.acik, baslangic: b.baslangic, bitis: b.bitis });
  } catch (hata) {
    if (!(hata instanceof guncellemeServisi.GuncellemeHatasi)) throw hata;
    return res.status(hata.durumKodu).json({ error: hata.message, kod: hata.kod });
  }
  res.set('Cache-Control', 'no-store').json(await guncellemeServisi.durumGetir());
});

// Tek tıkla güncelleme yalnızca yöneticinin, aynı kökenden gelen isteğiyle başlar.
router.post('/guncelleme/ertele', requireRole('admin'), async (req, res) => {
  if (!ayniKokenMi(req)) return res.status(403).json({ error: 'Güncelleme yalnızca Eczam ekranından ertelenebilir.', kod: 'gecersiz_koken' });
  if (demoHesabiMi(req.user)) return res.status(403).json({ error: 'Demo hesabında kullanılamaz' });
  try {
    guncellemeServisi.ertele();
  } catch (hata) {
    if (!(hata instanceof guncellemeServisi.GuncellemeHatasi)) throw hata;
    return res.status(hata.durumKodu).json({ error: hata.message, kod: hata.kod });
  }
  res.set('Cache-Control', 'no-store').json(await guncellemeServisi.durumGetir());
});

// Kasiyerin açık satışı da korunur. Şube ve kullanıcı gövdeden kabul edilmez.
router.post('/guncelleme/etkinlik', requireRole('admin', 'eczaci', 'kasiyer'), (req, res) => {
  if (!ayniKokenMi(req)) return res.status(403).json({ error: 'Geçersiz istek kökeni.', kod: 'gecersiz_koken' });
  try {
    guncellemeServisi.etkinlikBildir(req.body || {}, req.user);
  } catch (hata) {
    if (!(hata instanceof guncellemeServisi.GuncellemeHatasi)) throw hata;
    return res.status(hata.durumKodu).json({ error: hata.message, kod: hata.kod });
  }
  res.set('Cache-Control', 'no-store').status(204).end();
});

router.post('/guncelleme/baslat', requireRole('admin'), async (req, res) => {
  if (!ayniKokenMi(req)) {
    return res.status(403).json({ error: 'Güncelleme yalnızca Eczam ekranından başlatılabilir.', kod: 'gecersiz_koken' });
  }
  if (demoHesabiMi(req.user)) return res.status(403).json({ error: 'Demo hesabında kullanılamaz' });
  const hedef = req.body?.hedef;
  if (typeof hedef !== 'string' || !hedef.length || hedef.length > 64) return res.status(400).json({ error: 'Güncellenecek sürüm belirtilmeli.' });
  try {
    const sonuc = await guncellemeServisi.guncelle({ hedef, kullanici: req.user.kullanici_adi });
    res.status(202).json(sonuc);
  } catch (hata) {
    if (!(hata instanceof guncellemeServisi.GuncellemeHatasi)) throw hata;
    res.status(hata.durumKodu).json({ error: hata.message, kod: hata.kod });
  }
});

module.exports = router;
module.exports.sistemSagligi = sistemSagligi;
