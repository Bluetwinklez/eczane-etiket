const express = require('express');
const { db, hashPassword } = require('../db');
const { toPublicUser, sifreKuraliHatasi } = require('../auth');

const router = express.Router();

router.get('/', (req, res) => {
  const rows = db.prepare('SELECT * FROM kullanicilar ORDER BY ad_soyad').all();
  res.json(rows.map(toPublicUser));
});

router.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM kullanicilar WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
  res.json(toPublicUser(row));
});

// Sube kimligini dogrular: bos ise varsayilan, dolu ise var olan bir sube olmali
function subeCoz(deger, varsayilan) {
  if (deger == null || deger === '') return { id: varsayilan ?? null };
  const id = Number(deger);
  if ((typeof deger !== 'number' && typeof deger !== 'string') || !Number.isInteger(id) || id < 1 ||
      !db.prepare('SELECT 1 FROM subeler WHERE id = ?').get(id)) {
    return { hata: 'Seçilen şube bulunamadı' };
  }
  return { id };
}

// Yalnız harf büyüklüğü ya da baş/son boşlukla ayrılan adlar aynı sayılır. İki küçültme birlikte bakılır:
// Türkçe kural "ŞÜKRÜ"/"Şükrü" çiftini, genel kural "ADMIN"/"admin" çiftini yakalar.
function ayniAd(a, b) {
  const [x, y] = [a, b].map((s) => String(s).trim().normalize('NFC'));
  const genel = (s) => s.toLowerCase().replace(/\u0307/g, '');
  return x.toLocaleLowerCase('tr-TR') === y.toLocaleLowerCase('tr-TR') || genel(x) === genel(y);
}

router.post('/', (req, res) => {
  const { kullanici_adi, sifre, ad_soyad, rol, sube_id } = req.body;
  if ([kullanici_adi, sifre, ad_soyad].some((v) => v != null && typeof v !== 'string') ||
      (typeof ad_soyad === 'string' && ad_soyad.trim().length > 120) || (typeof kullanici_adi === 'string' && kullanici_adi.trim().length > 60)) {
    return res.status(400).json({ error: 'Kullanıcı adı, şifre ve ad soyad metin olmalı (ad soyad en fazla 120 karakter)' });
  }
  if (!kullanici_adi?.trim() || !sifre || !ad_soyad?.trim() || !rol) {
    return res.status(400).json({ error: 'Kullanıcı adı, şifre, ad soyad ve rol zorunludur' });
  }
  if (!['admin', 'eczaci', 'kasiyer'].includes(rol)) {
    return res.status(400).json({ error: 'Geçersiz rol' });
  }
  const kuralHatasi = sifreKuraliHatasi(sifre);
  if (kuralHatasi) return res.status(400).json({ error: kuralHatasi });
  // Sube secilmediyse kullanici, ekleyen yoneticinin subesine baglanir (subesiz kullanici satis yapamaz)
  const sube = subeCoz(sube_id, req.user.sube_id);
  if (sube.hata) return res.status(400).json({ error: sube.hata });

  if (db.prepare('SELECT kullanici_adi FROM kullanicilar').all().some((u) => ayniAd(u.kullanici_adi, kullanici_adi))) {
    return res.status(409).json({ error: 'Bu kullanıcı adı zaten kayıtlı' });
  }

  try {
    const { hash, salt } = hashPassword(sifre);
    const info = db
      .prepare(
        `INSERT INTO kullanicilar (kullanici_adi, sifre_hash, sifre_salt, ad_soyad, rol, sube_id, sifre_degistirilmeli)
         VALUES (?, ?, ?, ?, ?, ?, 1)`
      )
      .run(kullanici_adi.trim(), hash, salt, ad_soyad.trim(), rol, sube.id);
    const created = db.prepare('SELECT * FROM kullanicilar WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json(toPublicUser(created));
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Bu kullanıcı adı zaten kayıtlı' });
    }
    res.status(500).json({ error: 'Kullanıcı oluşturulamadı' });
  }
});

router.put('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM kullanicilar WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Kullanıcı bulunamadı' });

  const { ad_soyad, rol, sube_id, aktif, sifre } = req.body;
  if ((ad_soyad != null && (typeof ad_soyad !== 'string' || ad_soyad.trim().length > 120)) || (sifre != null && typeof sifre !== 'string')) {
    return res.status(400).json({ error: 'Ad soyad ve şifre metin olmalı (ad soyad en fazla 120 karakter)' });
  }
  if (!ad_soyad?.trim() || !rol) return res.status(400).json({ error: 'Ad soyad ve rol zorunludur' });
  if (!['admin', 'eczaci', 'kasiyer'].includes(rol)) {
    return res.status(400).json({ error: 'Geçersiz rol' });
  }
  if (aktif != null && typeof aktif !== 'boolean') return res.status(400).json({ error: 'Aktif alanı evet ya da hayır olmalı' });
  // Sube gonderilmediyse mevcut sube korunur (eskiden ad degistirilince sube siliniyordu)
  const sube = subeCoz(sube_id, existing.sube_id);
  if (sube.hata) return res.status(400).json({ error: sube.hata });
  if (existing.id === req.user.id && aktif === false) {
    return res.status(400).json({ error: 'Kendi hesabınızı pasif hale getiremezsiniz' });
  }
  if (sifre) {
    const kuralHatasi = sifreKuraliHatasi(sifre);
    if (kuralHatasi) return res.status(400).json({ error: kuralHatasi });
  }
  // Sistemde en az bir aktif yonetici kalmali (yoksa kimse kullanici/yedek yonetemez)
  if (existing.rol === 'admin' && existing.aktif && (rol !== 'admin' || aktif === false) &&
      db.prepare("SELECT COUNT(*) AS n FROM kullanicilar WHERE rol = 'admin' AND aktif = 1 AND id != ?").get(existing.id).n === 0) {
    return res.status(409).json({ error: 'Son aktif yöneticinin rolü değiştirilemez veya pasif yapılamaz' });
  }

  db.prepare('UPDATE kullanicilar SET ad_soyad=?, rol=?, sube_id=?, aktif=? WHERE id=?').run(
    ad_soyad.trim(),
    rol,
    sube.id,
    aktif == null ? existing.aktif : Number(aktif),
    req.params.id
  );

  if (sifre) {
    const { hash, salt } = hashPassword(sifre);
    // Yonetici tarafindan sifirlanan sifre ilk giriste kullanici tarafindan degistirilmeli
    db.prepare('UPDATE kullanicilar SET sifre_hash=?, sifre_salt=?, sifre_degistirilmeli=1 WHERE id=?').run(
      hash,
      salt,
      req.params.id
    );
    // Sifresi sifirlanan kullanicinin acik oturumlari kapanir (sifre ele gecirildiyse eski oturum surmesin)
    if (existing.id !== req.user.id) req.sessionStore.kullaniciOturumlariniSil(existing.id, null, req.session.demoSpace);
  }

  const updated = db.prepare('SELECT * FROM kullanicilar WHERE id = ?').get(req.params.id);
  res.json(toPublicUser(updated));
});

router.delete('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM kullanicilar WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
  if (existing.id === req.user.id) {
    return res.status(400).json({ error: 'Kendi hesabınızı silemezsiniz' });
  }
  // Satis yapmis kullanici silinirse satislarin kimin yaptigi bilgisi kaybolur (personel raporlari bozulur)
  const satis = db.prepare('SELECT COUNT(*) AS n FROM satislar WHERE kullanici_id = ?').get(existing.id).n;
  if (satis) {
    return res.status(409).json({ error: `Bu kullanıcının ${satis} satış kaydı var. Silmek yerine pasif yapın; satış geçmişi korunur ve kullanıcı giriş yapamaz.` });
  }
  req.sessionStore.kullaniciOturumlariniSil(existing.id, null, req.session.demoSpace);
  db.prepare('DELETE FROM kullanicilar WHERE id = ?').run(req.params.id);
  res.status(204).end();
});

router.delete('/:id/oturumlar', (req, res) => {
  const hedef = db.prepare('SELECT id FROM kullanicilar WHERE id = ?').get(req.params.id);
  if (!hedef) return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
  if (hedef.id === req.user.id) return res.status(400).json({ error: 'Kendi oturumlarınızı kullanıcı menüsünden kapatın' });
  const kapatilan = req.sessionStore.kullaniciOturumlariniSil(hedef.id, null, req.session.demoSpace);
  res.json({ kapatilan });
});

// Telefonunu kaybeden calisanin iki adimli dogrulamasini yonetici sifirlar
router.post('/:id/iki-adim-sifirla', (req, res) => {
  const u = db.prepare('SELECT id FROM kullanicilar WHERE id = ?').get(req.params.id);
  if (!u) return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
  db.prepare('UPDATE kullanicilar SET totp_sirri = NULL, totp_aktif = 0, totp_yedek = NULL, totp_son_adim = NULL WHERE id = ?').run(u.id);
  req.sessionStore.kullaniciOturumlariniSil(u.id, null, req.session.demoSpace);
  res.json({ ok: true });
});

module.exports = router;
