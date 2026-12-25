// Telefon eslestirme uclari (bkz. server/mobilEslesme.js)
const express = require('express');
const { requireLogin, requireOturum } = require('../auth');
const E = require('../mobilEslesme');

// Istek yalnizca yerel agdan (eczanenin Wi-Fi'si) gelebilir; internetten acilan sunucuda kimse istek yigamaz
const yerelIp = (ip) => {
  const a = String(ip || '').replace(/^::ffff:/, '');
  if (a === '::1' || /^127\./.test(a) || /^10\./.test(a) || /^192\.168\./.test(a)) return true;
  if (/^(fc|fd)[0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a)) return true;
  const m = /^172\.(\d+)\./.exec(a);
  return Boolean(m && Number(m[1]) >= 16 && Number(m[1]) <= 31);
};

const acik = express.Router();
acik.post('/istek', (req, res) => {
  if (process.env.ECZAM_DEMO === '1') return res.status(404).json({ error: 'Bu sunucuda telefon eşleştirme yok' });
  if (!yerelIp(req.ip)) return res.status(403).json({ error: 'Telefon eşleştirme yalnızca eczanenin yerel ağından yapılabilir' });
  const { anahtar, ad } = req.body || {};
  const r = E.istekOlustur({ anahtar, ad, ip: req.ip });
  if (r.hata) return res.status(r.durum).json({ error: r.hata });
  res.status(201).json({ kod: r.kod, gecerlilik_dk: E.ISTEK_OMRU_DK });
});

const oturumlu = express.Router();
// Şifresini değiştirmesi ya da iki adımlı girişi kurması istenen kullanıcı da isteğini geri alabilir.
// Oturum aranır: girmemiş biri istek açıp geri alarak bekleyen istek sınırını aşamaz.
oturumlu.post('/geri-cek', requireOturum, (req, res) => {
  E.istekGeriCek(req.body?.anahtar);
  res.json({ ok: true });
});
oturumlu.use(requireLogin);
oturumlu.get('/bekleyen', (req, res) => res.json(E.bekleyenler()));
const kimlik = (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Geçersiz kayıt' });
    return null;
  }
  return id;
};
for (const [yol, onay] of [['onayla', true], ['reddet', false]]) {
  oturumlu.post(`/:id/${yol}`, (req, res) => {
    const id = kimlik(req, res);
    if (!id) return;
    if (!E.karar(id, req.user, onay, Boolean(req.session.ikiAdimDogrulandi))) {
      return res.status(404).json({ error: 'Bekleyen istek bulunamadı (süresi dolmuş ya da karar verilmiş olabilir)' });
    }
    res.json({ ok: true });
  });
}
oturumlu.get('/cihazlar', (req, res) => res.json(E.cihazlar(req.user)));
oturumlu.delete('/cihazlar/:id', (req, res) => {
  const id = kimlik(req, res);
  if (!id) return;
  if (!E.cihazSil(id, req.user)) return res.status(404).json({ error: 'Cihaz bulunamadı' });
  res.json({ ok: true });
});

module.exports = { acik, oturumlu, yerelIp };
