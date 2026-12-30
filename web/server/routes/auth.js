const express = require('express');
const { db, hashPassword, verifyPassword } = require('../db');
const { login, oturumYanit, yoneticiIkiAdimZorunlu, requireOturum, requireLogin, sifreKuraliHatasi } = require('../auth');
const sinirlayici = require('../girisSinirlayici');
const { demoHesabiMi } = require('../demo');
const { telefonBaglantiAcikMi } = require('../telefonBaglanti');
const T = require('../totp');
const eslesme = require('../mobilEslesme');

const router = express.Router();

// Ilk kurulumda olusturulan hesaplarin sifreleri belgelerde yazili oldugu icin herkesce bilinir.
// Sunucu yerel agdaki tum cihazlara acik dinledigi icin, sifre degistirilene kadar bu sifrelerle
// yalnizca sunucunun calistigi bilgisayardan giris yapilabilir.
const VARSAYILAN_SIFRELER = { admin: 'admin123', eczaci: 'eczaci123', kasiyer: 'kasiyer123' };
const YEREL_ADRESLER = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
// Adres satirindaki ad da yerel olmali: baska bir alan adini 127.0.0.1'e ceviren sayfa (DNS rebinding) bu kurali gecemesin
const YEREL_ADLAR = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const varsayilanSifreyleUzaktanGiris = (req, user, sifre) =>
  Boolean(user.sifre_degistirilmeli) && VARSAYILAN_SIFRELER[user.kullanici_adi] === sifre &&
  !(YEREL_ADRESLER.has(req.ip) && YEREL_ADLAR.has(String(req.hostname || '').toLowerCase()));

// Mevcut sifreyi soran uclar da kaba kuvvete karsi sinirlanir (ekran kilidindeki kuralla ayni)
function sifreKontrol(req, sifre) {
  const anahtar = 'sifre:' + req.user.kullanici_adi;
  if (sinirlayici.kilitliMi(req.ip, anahtar) > 0) return 'kilitli';
  if (typeof sifre !== 'string' || !sifre || !verifyPassword(sifre, req.user.sifre_salt, req.user.sifre_hash)) {
    sinirlayici.basarisizKaydet(req.ip, anahtar);
    return 'hatali';
  }
  sinirlayici.sifirla(req.ip, anahtar);
  return 'tamam';
}
// Kayitli yedek kod listesi bozuksa (elle degistirilmis veri, eski yedek) bos sayilir: giris ve ayar ekrani 500 vermesin
function yedekKodListesi(user) {
  try {
    const liste = JSON.parse(user.totp_yedek || '[]');
    return Array.isArray(liste) ? liste.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
const COK_DENEME = { error: 'Çok fazla hatalı deneme. 15 dakika sonra tekrar deneyin.' };
const SIFRE_TAZE_MS = 10 * 60 * 1000;

router.post('/login', (req, res) => {
  const { kullanici_adi, sifre } = req.body;
  if (!kullanici_adi || !sifre) {
    return res.status(400).json({ error: 'Kullanıcı adı ve şifre gerekli' });
  }
  if (typeof kullanici_adi !== 'string' || typeof sifre !== 'string' || kullanici_adi.length > 100 || sifre.length > 1000) {
    return res.status(400).json({ error: 'Kullanıcı adı veya şifre geçersiz' });
  }

  const ip = req.ip;
  const kalanSaniye = sinirlayici.kilitliMi(ip, kullanici_adi);
  if (kalanSaniye > 0) {
    res.setHeader('Retry-After', String(kalanSaniye));
    return res.status(429).json({
      error: `Çok fazla başarısız deneme. ${Math.ceil(kalanSaniye / 60)} dakika sonra tekrar deneyin.`
    });
  }

  const user = login(kullanici_adi, sifre);
  if (!user) {
    sinirlayici.basarisizKaydet(ip, kullanici_adi);
    return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı' });
  }

  if (varsayilanSifreyleUzaktanGiris(req, user, sifre)) {
    return res.status(403).json({
      error: 'Varsayılan şifreyle ilk giriş yalnızca sunucunun çalıştığı bilgisayardan yapılabilir. Önce o bilgisayarda giriş yapıp şifreyi değiştirin.'
    });
  }

  // Iki adimli dogrulama: sifre dogruysa ikinci adimda uygulama kodu ya da yedek kod istenir
  if (user.totp_aktif) {
    const kod = String(req.body.kod || '').trim();
    if (!kod) return res.status(401).json({ error: 'Doğrulama uygulamasındaki 6 haneli kodu girin', kod: 'IKI_ADIM', iki_adim: true });
    // Ayni 6 haneli kod (gozle gorulup tekrar girilse bile) ikinci kez kabul edilmez
    const adim = T.dogrulaAdim(user.totp_sirri, kod);
    let gecti = false;
    if (adim !== null && (user.totp_son_adim == null || adim > user.totp_son_adim)) {
      const r = db.prepare('UPDATE kullanicilar SET totp_son_adim = ? WHERE id = ? AND (totp_son_adim IS NULL OR totp_son_adim < ?)').run(adim, user.id, adim);
      gecti = r.changes === 1;
    }
    if (!gecti && /^[A-Za-z2-7]{4}-?[A-Za-z2-7]{4}$/.test(kod)) {
      const yedek = yedekKodListesi(user);
      const oz = T.kodOzeti(kod);
      if (yedek.includes(oz)) {
        gecti = true;
        db.prepare('UPDATE kullanicilar SET totp_yedek = ? WHERE id = ?').run(JSON.stringify(yedek.filter((x) => x !== oz)), user.id);
      }
    }
    if (!gecti) {
      sinirlayici.basarisizKaydet(ip, kullanici_adi);
      // Kod dogru ama daha once kullanilmis: kullanici yanlis yazdigini sanmasin
      const hata = adim !== null ? 'Bu kod az önce kullanıldı. Uygulamada yeni kod çıkınca onu girin.' : 'Doğrulama kodu hatalı';
      return res.status(401).json({ error: hata, kod: 'IKI_ADIM', iki_adim: true });
    }
  }

  sinirlayici.sifirla(ip, kullanici_adi);
  // Oturum sabitleme (session fixation) saldirisina karsi yeni oturum kimligi
  const demoSpace = req.session.demoSpace;
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Oturum oluşturulamadı' });
    if (demoSpace) req.session.demoSpace = demoSpace;
    req.session.userId = user.id;
    req.session.ikiAdimDogrulandi = Boolean(user.totp_aktif);
    req.session.sifreZamani = Date.now();
    req.session.oturumCihazi = { tarayici: (req.get('user-agent') || '').slice(0, 250), ip: req.ip };
    res.json(oturumYanit(user));
  });
});

// Self-service deletion requires the current password and preserves business records.
router.post('/hesabi-sil', requireLogin, (req, res, next) => {
  if (demoHesabiMi(req.user)) return res.status(403).json({ error: 'Demo hesabı silinemez' });
  const silKontrol = sifreKontrol(req, req.body.sifre);
  if (silKontrol === 'kilitli') return res.status(429).json(COK_DENEME);
  if (silKontrol !== 'tamam') return res.status(400).json({ error: 'Mevcut şifre hatalı' });
  if (req.user.rol === 'admin' && db.prepare("SELECT COUNT(*) AS n FROM kullanicilar WHERE rol='admin' AND aktif=1 AND id != ?").get(req.user.id).n === 0) {
    return res.status(409).json({ error: 'Önce başka bir aktif yönetici oluşturun; son yönetici silinemez.' });
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const quote = (v) => '"' + v.replace(/"/g, '""') + '"';
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    for (const { name } of tables) {
      for (const fk of db.prepare(`PRAGMA foreign_key_list(${quote(name)})`).all()) {
        if (fk.table !== 'kullanicilar' || fk.on_delete === 'CASCADE') continue;
        db.prepare(`UPDATE ${quote(name)} SET ${quote(fk.from)} = NULL WHERE ${quote(fk.from)} = ?`).run(req.user.id);
      }
    }
    db.prepare('DELETE FROM kullanicilar WHERE id = ?').run(req.user.id);
    req.sessionStore.kullaniciOturumlariniSil(req.user.id, req.sessionID, req.session.demoSpace);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    return next(err);
  }
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('eczanem.sid');
    res.status(204).end();
  });
});

// Eslesmis telefon sifre sormadan girer (bkz. server/mobilEslesme.js). Normal, 8 saatlik bir oturum acilir;
// hassas islemler (sifre isteyen uclar) yine sifre ister.
router.post('/cihaz-giris', (req, res) => {
  const durum = eslesme.anahtarDurumu((req.body || {}).anahtar);
  if (durum.bekliyor) return res.status(202).json({ bekliyor: true, kod: durum.kod });
  if (durum.reddedildi) return res.status(403).json({ error: 'Bu telefon bilgisayarda reddedildi', kod: 'CIHAZ_REDDEDILDI' });
  if (durum.yok) return res.status(401).json({ error: 'Bu telefon eşleşmemiş', kod: 'CIHAZ_YOK' });
  const user = db.prepare('SELECT * FROM kullanicilar WHERE id = ?').get(durum.cihaz.kullanici_id);
  if (!user || !user.aktif) return res.status(401).json({ error: 'Hesap kapalı', kod: 'CIHAZ_YOK' });
  if (user.sifre_degistirilmeli || (yoneticiIkiAdimZorunlu(user) && !user.totp_aktif)) {
    return res.status(403).json({ error: 'Önce bilgisayarda giriş yapıp hesap kurulumunu tamamlayın', kod: 'HESAP_KURULUMU' });
  }
  if (user.totp_aktif && yoneticiIkiAdimZorunlu(user) && !durum.cihaz.iki_adim) {
    return res.status(403).json({ error: 'Bu telefonu iki adımlı doğrulamayla açılmış bir oturumdan onaylayın', kod: 'CIHAZ_YOK' });
  }
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Oturum oluşturulamadı' });
    req.session.userId = user.id;
    req.session.ikiAdimDogrulandi = Boolean(durum.cihaz.iki_adim);
    req.session.oturumCihazi = { tarayici: (req.get('user-agent') || '').slice(0, 250), ip: req.ip, telefon: durum.cihaz.ad };
    res.json(oturumYanit(user));
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('eczanem.sid');
    res.status(204).end();
  });
});

router.get('/me', (req, res, next) => {
  if (req.query.yoklama === '1') {
    res.set('Cache-Control', 'no-store');
    if (!req.session?.userId) return res.status(204).end();
  }
  return requireOturum(req, res, next);
}, (req, res) => {
  const yanit = oturumYanit(req.user);
  if (yanit && yanit.user) yanit.user.kilitli = Boolean(req.session.kilitli);
  if (yanit?.user) yanit.user.telefon_bagla = req.user.rol === 'admin' && telefonBaglantiAcikMi();
  res.json(yanit);
});

// Ekran kilidi sunucuda da tutulur: kilitliyken yeni sekme ya da dogrudan istek veriye ulasamaz
router.post('/kilitle', requireOturum, (req, res) => {
  req.session.kilitli = true;
  res.json({ ok: true });
});

router.get('/oturumlar', requireLogin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  const oturumlar = req.sessionStore.kullaniciOturumlari(req.user.id, req.session.demoSpace);
  res.json(oturumlar.map(({ sid, kod, oturum }) => ({
    kod, mevcut: sid === req.sessionID,
    tarayici: oturum.oturumCihazi?.tarayici || null,
    ip: oturum.oturumCihazi?.ip || null,
    son_etkinlik: oturum.sonEtkinlik || null
  })).sort((a, b) => Number(b.mevcut) - Number(a.mevcut) || b.son_etkinlik - a.son_etkinlik));
});

router.delete('/oturumlar', requireLogin, (req, res) => {
  req.sessionStore.kullaniciOturumlariniSil(req.user.id, null, req.session.demoSpace);
  res.clearCookie('eczanem.sid');
  res.status(204).end();
});

router.delete('/oturumlar/:kod', requireLogin, (req, res) => {
  const kayit = req.sessionStore.kullaniciOturumlari(req.user.id, req.session.demoSpace)
    .find(({ kod }) => kod === req.params.kod);
  if (!kayit) return res.status(404).json({ error: 'Oturum bulunamadı' });
  req.sessionStore.kullaniciOturumlariniSil(req.user.id, null, req.session.demoSpace, kayit.kod);
  if (kayit.sid === req.sessionID) res.clearCookie('eczanem.sid');
  res.status(204).end();
});

// Ekran kilidini acmak icin mevcut kullanicinin sifresi dogrulanir (oturum yenilenmez).
// Basarisiz denemeler giris sinirlayicisina sayilir; kilitlenen hesap icin istemci cikis yapar.
router.post('/kilit-ac', requireOturum, (req, res) => {
  const anahtar = 'kilit:' + req.user.kullanici_adi;
  const kalanSaniye = sinirlayici.kilitliMi(req.ip, anahtar);
  if (kalanSaniye > 0) return res.status(429).json({ error: 'Çok fazla hatalı deneme; yeniden giriş yapın.' });
  if (!req.body.sifre || !verifyPassword(String(req.body.sifre), req.user.sifre_salt, req.user.sifre_hash)) {
    sinirlayici.basarisizKaydet(req.ip, anahtar);
    return res.status(400).json({ error: 'Şifre hatalı' });
  }
  sinirlayici.sifirla(req.ip, anahtar);
  delete req.session.kilitli;
  req.session.sifreZamani = Date.now();
  res.json({ ok: true });
});

// ---- Iki adimli dogrulama ayarlari (kendi hesabi) ----
router.get('/iki-adim', requireOturum, (req, res) => {
  res.json({ aktif: Boolean(req.user.totp_aktif), yedek_kalan: req.user.totp_aktif ? yedekKodListesi(req.user).length : 0 });
});
// Yeni sir uretilir; dogrulanana kadar yalnizca oturumda tutulur
router.post('/iki-adim/baslat', requireOturum, (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (demoHesabiMi(req.user)) return res.status(403).json({ error: 'Demo hesabında kullanılamaz' });
  if (req.user.totp_aktif) return res.status(409).json({ error: 'İki adımlı giriş zaten etkin' });
  // Sifre yakin zamanda girilmediyse yeniden sorulur: acik birakilan oturumdan baskasi kendi telefonunu baglayamasin
  if (Date.now() - (req.session.sifreZamani || 0) > SIFRE_TAZE_MS) {
    const k = sifreKontrol(req, req.body && req.body.sifre);
    if (k === 'kilitli') return res.status(429).json(COK_DENEME);
    if (k !== 'tamam') return res.status(403).json({ error: 'Devam etmek için şifrenizi girin', kod: 'SIFRE_GEREKLI' });
    req.session.sifreZamani = Date.now();
  }
  const sir = T.yeniSir();
  req.session.totpBekleyen = sir;
  res.json({ sir, otpauth: T.otpauth(sir, req.user.kullanici_adi) });
});
router.post('/iki-adim/etkinlestir', requireOturum, (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (req.user.totp_aktif) return res.status(409).json({ error: 'İki adımlı giriş zaten etkin' });
  const sir = req.session.totpBekleyen;
  if (!sir) return res.status(400).json({ error: 'Önce kurulumu başlatın' });
  const adim = T.dogrulaAdim(sir, req.body && req.body.kod);
  if (adim === null) return res.status(400).json({ error: 'Kod doğrulanamadı; telefonun saatinin doğru olduğundan emin olun' });
  const yedek = T.yedekKodlar();
  db.prepare('UPDATE kullanicilar SET totp_sirri = ?, totp_aktif = 1, totp_yedek = ?, totp_son_adim = ? WHERE id = ?').run(sir, JSON.stringify(yedek.map(T.kodOzeti)), adim, req.user.id);
  delete req.session.totpBekleyen;
  req.session.ikiAdimDogrulandi = true;
  req.sessionStore.kullaniciOturumlariniSil(req.user.id, req.sessionID, req.session.demoSpace);
  res.json({ aktif: true, yedek_kodlar: yedek });
});
router.post('/iki-adim/kapat', requireOturum, (req, res) => {
  if (yoneticiIkiAdimZorunlu(req.user)) return res.status(403).json({ error: 'Yöneticiler için iki adımlı giriş zorunlu' });
  const kapatKontrol = sifreKontrol(req, (req.body || {}).sifre);
  if (kapatKontrol === 'kilitli') return res.status(429).json(COK_DENEME);
  if (kapatKontrol !== 'tamam') return res.status(400).json({ error: 'Şifre hatalı' });
  db.prepare('UPDATE kullanicilar SET totp_sirri = NULL, totp_aktif = 0, totp_yedek = NULL, totp_son_adim = NULL WHERE id = ?').run(req.user.id);
  res.json({ aktif: false });
});

router.post('/sifre-degistir', requireOturum, (req, res) => {
  if (demoHesabiMi(req.user)) return res.status(403).json({ error: 'Demo hesabının şifresi değiştirilemez' });
  const { mevcut_sifre, yeni_sifre } = req.body;
  const degistirKontrol = sifreKontrol(req, mevcut_sifre);
  if (degistirKontrol === 'kilitli') return res.status(429).json(COK_DENEME);
  if (degistirKontrol !== 'tamam') return res.status(400).json({ error: 'Mevcut şifre hatalı' });
  const kuralHatasi = sifreKuraliHatasi(yeni_sifre);
  if (kuralHatasi) return res.status(400).json({ error: kuralHatasi });
  if (yeni_sifre === mevcut_sifre) {
    return res.status(400).json({ error: 'Yeni şifre mevcut şifreyle aynı olamaz' });
  }

  const { hash, salt } = hashPassword(yeni_sifre);
  db.prepare('UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0 WHERE id = ?').run(
    hash,
    salt,
    req.user.id
  );

  // Diger cihazlardaki oturumlari sonlandir; mevcut oturum acik kalir.
  if (req.sessionStore && typeof req.sessionStore.kullaniciOturumlariniSil === 'function') {
    req.sessionStore.kullaniciOturumlariniSil(req.user.id, req.sessionID, req.session.demoSpace);
  }

  const guncel = db.prepare('SELECT * FROM kullanicilar WHERE id = ?').get(req.user.id);
  res.json(oturumYanit(guncel));
});

module.exports = router;
