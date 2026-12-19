const { db, ayarOku, verifyPassword } = require('./db');

const MIN_SIFRE_UZUNLUGU = 8;
const SAHTE_TUZ = '00'.repeat(16);
const SAHTE_OZET = '00'.repeat(64);

function findUserByUsername(kullaniciAdi) {
  return db.prepare('SELECT * FROM kullanicilar WHERE kullanici_adi = ?').get(kullaniciAdi);
}

function findUserById(id) {
  return db.prepare('SELECT * FROM kullanicilar WHERE id = ?').get(id);
}

function toPublicUser(user) {
  if (!user) return null;
  const publicUser = { ...user };
  delete publicUser.sifre_hash;
  delete publicUser.sifre_salt;
  delete publicUser.yetki_surumu;
  delete publicUser.totp_sirri;
  delete publicUser.totp_yedek;
  delete publicUser.totp_son_adim;
  publicUser.totp_aktif = Boolean(user.totp_aktif);
  return publicUser;
}

function login(kullaniciAdi, sifre) {
  const user = findUserByUsername(kullaniciAdi);
  if (!user || !user.aktif) {
    // Olmayan hesapta da ayni sure harcanir; yanit suresi kullanici adinin varligini ele vermesin
    verifyPassword(String(sifre), SAHTE_TUZ, SAHTE_OZET);
    return null;
  }
  if (!verifyPassword(sifre, user.sifre_salt, user.sifre_hash)) return null;
  return user;
}

function sifreKuraliHatasi(sifre) {
  if (typeof sifre !== 'string' || sifre.length < MIN_SIFRE_UZUNLUGU) {
    return `Şifre en az ${MIN_SIFRE_UZUNLUGU} karakter olmalıdır`;
  }
  if (!/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(sifre) || !/\d/.test(sifre)) {
    return 'Şifre en az bir harf ve bir rakam içermelidir';
  }
  return null;
}

function yoneticiIkiAdimZorunlu(user) {
  return user.rol === 'admin' && ayarOku('yonetici_iki_adim_zorunlu') === '1';
}

function oturumYanit(user) {
  return { user: { ...toPublicUser(user), iki_adim_kurulum_gerekli: yoneticiIkiAdimZorunlu(user) && !user.totp_aktif } };
}

function oturumKullanicisiniYukle(req, res) {
  if (!req.session || !req.session.userId) {
    res.status(401).json({ error: 'Oturum açmanız gerekiyor' });
    return null;
  }
  const user = findUserById(req.session.userId);
  if (!user || !user.aktif) {
    res.status(401).json({ error: 'Oturum geçersiz' });
    return null;
  }
  if (yoneticiIkiAdimZorunlu(user) && user.totp_aktif && !req.session.ikiAdimDogrulandi) {
    res.status(401).json({ error: 'İki adımlı doğrulamayı tamamlamak için yeniden giriş yapın.' });
    return null;
  }
  return user;
}

// Sifre degistirme zorunlulugu olan kullaniciyi da kabul eder; yalnizca
// /api/auth/me ve /api/auth/sifre-degistir gibi uclar icin.
function requireOturum(req, res, next) {
  const user = oturumKullanicisiniYukle(req, res);
  if (!user) return;
  req.user = user;
  next();
}

function requireLogin(req, res, next) {
  const user = oturumKullanicisiniYukle(req, res);
  if (!user) return;
  if (user.sifre_degistirilmeli) {
    return res.status(403).json({ error: 'Devam etmeden önce şifrenizi değiştirmelisiniz', kod: 'SIFRE_DEGISTIRILMELI' });
  }
  if (yoneticiIkiAdimZorunlu(user) && !user.totp_aktif) {
    return res.status(403).json({ error: 'İki adımlı giriş kurulumu gerekli', kod: 'IKI_ADIM_KURULUM' });
  }
  if (req.session.kilitli) return res.status(423).json({ error: 'Ekran kilitli', kod: 'EKRAN_KILITLI' });
  req.user = user;
  next();
}

function rolUygunMu(user, roller) {
  return Boolean(user && roller.includes(user.rol));
}

function requireRole(...roller) {
  return (req, res, next) => {
    if (!rolUygunMu(req.user, roller)) {
      return res.status(403).json({ error: 'Bu işlem için yetkiniz yok' });
    }
    next();
  };
}

module.exports = {
  findUserByUsername,
  findUserById,
  toPublicUser,
  oturumYanit,
  yoneticiIkiAdimZorunlu,
  login,
  requireLogin,
  requireOturum,
  requireRole,
  rolUygunMu,
  sifreKuraliHatasi,
  MIN_SIFRE_UZUNLUGU
};
