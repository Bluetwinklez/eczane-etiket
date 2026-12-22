// Tek sunuculu banko kurulumu. Eşleştirme (yalnız anahtarın özeti) ve onay bekleyen fatura sayfaları ayarlar tablosunda
// işletim durumu olarak durur: yeniden başlatınca kaybolmaz, süresi dolunca silinir, JSON yedeğine girmez ve yedekten dönünce temizlenir.
// Reçete metni hasta bilgisi taşıdığı için bilerek yalnız bellekte tutulur.
const express = require('express');
const crypto = require('node:crypto');
const { db, dbContext, ayarOku, ayarYaz } = require('../db');
const { requireLogin, requireRole, findUserById } = require('../auth');
const router = express.Router();
const origins = new Set(['https://medeczane.sgk.gov.tr', 'https://medula.sgk.gov.tr']);
const inbox = new Map();
const hour = 3600000;
const SAYFA_SURESI = 8 * hour;
const BETIK_SURUMU = '1.2'; // eczane_etiket/medula_userscript.user.js ile aynı olmalı (testle denetlenir)
const digest = value => crypto.createHash('sha256').update(value).digest('hex');

// ---- Kalıcı küçük kayıtlar: es:<anahtar özeti>, sayfa:<id>, parca:<kullanıcı>-<gönderim>-p<no> ----
const ON = 'medula_kopru:';
const sil = ad => db.prepare('DELETE FROM ayarlar WHERE anahtar = ?').run(ON + ad);
const yaz = (ad, kayit) => ayarYaz(ON + ad, JSON.stringify(kayit));
function getir(ad) {
  try {
    const k = JSON.parse(ayarOku(ON + ad) || 'null');
    return k && k.until > Date.now() ? k : null;
  } catch { return null; }
}
function listele(tur) {
  return db.prepare('SELECT anahtar FROM ayarlar WHERE anahtar >= ? AND anahtar < ?').all(ON + tur, ON + tur + '\uffff')
    .map(({ anahtar }) => [anahtar.slice(ON.length + tur.length), getir(anahtar.slice(ON.length))]).filter(([, k]) => k);
}
const sayfalar = () => listele('sayfa:').sort(([, x], [, y]) => x.sira - y.sira);

function cleanup() {
  for (const [id, item] of inbox) if (item.until <= Date.now()) inbox.delete(id);
  db.prepare(`DELETE FROM ayarlar WHERE anahtar >= ? AND anahtar < ? AND (NOT json_valid(deger) OR COALESCE(json_extract(CASE WHEN json_valid(deger) THEN deger ELSE '{}' END, '$.until'), 0) <= ?)`).run(ON, ON + '\uffff', Date.now());
}
// Modül bir isteğin içinde yüklenebilir: zamanlayıcı o isteğin değil, asıl veritabanıyla çalışır ve hatası programı durdurmaz
dbContext.exit(() => setInterval(() => {
  try { cleanup(); } catch (err) { console.error('Medula köprüsü temizlenemedi', err.message); }
}, 60000).unref());
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (process.env.ECZAM_DEMO === '1') return res.status(403).json({ error: 'Demo sunucusunda reçete köprüsü kapalı.' });
  cleanup();
  next();
});
router.use('/aktar', (req, res, next) => {
  const origin = req.get('Origin');
  if (!origins.has(origin)) return res.sendStatus(403);
  res.vary('Origin');
  res.set('Access-Control-Allow-Origin', origin);
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Headers', 'Content-Type, X-Medula-Key');
    res.set('Access-Control-Allow-Methods', 'POST');
    return res.sendStatus(204);
  }
  next();
});
// Betik her yanıtta nedeni (kod) ve beklenen sürümü alır; ekranda ne yazacağına kendisi karar verir
const ret = (res, durum, kod, ek = {}) => res.status(durum).json({ kod, beklenen_betik: BETIK_SURUMU, ...ek });
const surumOku = b => (typeof b === 'string' && /^\d{1,3}\.\d{1,3}$/.test(b) ? b : null);
router.post('/aktar', (req, res) => {
  const ad = 'es:' + digest(req.get('X-Medula-Key') || '');
  const pair = getir(ad);
  if (!pair) return ret(res, 403, 'eslesme');
  const user = findUserById(pair.owner);
  if (!user?.aktif || user.sifre_degistirilmeli || user.sube_id !== pair.branch || !['admin','eczaci'].includes(user.rol)) return ret(res, 403, 'kullanici');
  yaz(ad, { ...pair, betik: surumOku(req.body?.betik), son: new Date().toISOString() });
  if (req.body?.sayfa !== undefined) return sayfaAktar(req, res, user);
  const text = req.body?.metin;
  if (typeof text !== 'string' || text.trim().length < 3) return ret(res, 400, 'bos');
  if (text.length > 20000) return ret(res, 400, 'uzun');
  const own = [...inbox.values()].filter(row => row.owner === user.id && row.branch === user.sube_id);
  if (own.some(row => row.text === text)) return ret(res, 200, 'bekliyor');
  if (own.length >= 20 || inbox.size >= 500) return ret(res, 429, 'dolu');
  inbox.set(crypto.randomUUID(), { owner: user.id, branch: user.sube_id, text, until: Date.now() + hour });
  return ret(res, 201, 'alindi');
});
// Fatura/kesinti/ödeme sayfası: reçete kutusundan ayrı tutulur. Kişisel sütunlar kaydedilmeden burada da atılır.
const LISTE_SINIRI = 5; // kullanıcı başına bekleyen liste; sayfalanmış bir listenin bütün sayfaları tek liste sayılır
const LISTE_SAYFASI = 40;
const PARCA_SINIRI = 40;
const BOYUT_SINIRI = 4 * 1024 * 1024;
function sayfaAktar(req, res, user) {
  let sayfa;
  try { sayfa = require('../medulaSayfaOku').saklanacakSayfa(req.body.sayfa); } catch { return ret(res, 400, 'bozuk'); }
  if (req.body.parca !== undefined) {
    const p = req.body.parca;
    const tam = n => Number.isSafeInteger(n) && n >= 1 && n <= PARCA_SINIRI;
    if (!p || !/^[a-f0-9]{16,64}$/.test(p.kimlik) || !tam(p.adet) || !tam(p.no) || p.no > p.adet) return ret(res, 400, 'bozuk');
    const on = `parca:${user.id}-`;
    const parcaAdi = no => `${on}${p.kimlik}-p${no}`;
    // Yarım kalmış önceki gönderim yer tutmaz
    for (const [ad] of listele(on)) if (!ad.startsWith(p.kimlik)) sil(on + ad);
    yaz(parcaAdi(p.no), { until: Date.now() + 10 * 60000, sayfa });
    const parcalar = Array.from({ length: p.adet }, (_, i) => getir(parcaAdi(i + 1)));
    const alinan = parcalar.filter(Boolean).length;
    if (alinan < p.adet) return ret(res, 202, 'parca', { alinan, adet: p.adet });
    sayfa = require('../medulaSayfaOku').parcalariBirlestir(parcalar.map(x => x.sayfa));
    for (let i = 1; i <= p.adet; i++) sil(parcaAdi(i));
  }
  if (!sayfa.tablolar.length && !sayfa.alanlar.length) return ret(res, 400, 'taninmadi');
  const metin = JSON.stringify(sayfa);
  if (metin.length > BOYUT_SINIRI) return ret(res, 413, 'uzun');
  const ozet = digest(metin);
  const hepsi = sayfalar();
  const own = hepsi.filter(([, row]) => row.owner === user.id && row.branch === user.sube_id);
  if (own.some(([, row]) => row.ozet === ozet)) return ret(res, 200, 'bekliyor');
  const g = sayfa.sayfalama;
  // Aynı listenin sayfaları: başlıklar, etiketli alanlar ve toplam kayıt sayısı aynı
  const liste = g?.toplam ? digest(JSON.stringify([sayfa.baslik, sayfa.alanlar, sayfa.tablolar.map(t => t.satirlar[0]), g.toplam])).slice(0, 16) : null;
  const ayniListe = liste ? own.filter(([, row]) => row.liste === liste) : [];
  // Aynı aralık yeniden gönderildiyse yenisi geçerlidir
  for (const [id, row] of ayniListe) if (g.bas && row.sayfa.sayfalama.bas === g.bas && row.sayfa.sayfalama.bit === g.bit) sil('sayfa:' + id);
  if (ayniListe.length >= LISTE_SAYFASI) return ret(res, 429, 'dolu');
  if (!ayniListe.length) {
    // Kutu dolunca kullanıcının en eski listesi düşer; toplam sınır başka kullanıcının sayfasını silmez
    const listeler = [...new Set(own.map(([id, row]) => row.liste || id))];
    if (listeler.length >= LISTE_SINIRI) { for (const [id, row] of own) if ((row.liste || id) === listeler[0]) sil('sayfa:' + id); }
    else if (hepsi.length >= 200) return ret(res, 429, 'dolu');
  }
  yaz('sayfa:' + crypto.randomUUID(), { owner: user.id, branch: user.sube_id, sayfa, ozet, liste, betik: surumOku(req.body.betik), sira: Math.max(0, ...hepsi.map(([, row]) => row.sira)) + 1, tarih: new Date().toISOString(), until: Date.now() + SAYFA_SURESI });
  return ret(res, 201, 'alindi', { sayfalama: g || null });
}
function sayfaKaydi(id, user) {
  if (!/^[0-9a-f-]{36}$/.test(String(id))) return null;
  const row = getir('sayfa:' + id);
  return row && row.owner === user.id && row.branch === user.sube_id ? row : null;
}
router.use(requireLogin, requireRole('admin','eczaci'));
const eslesmesi = user => listele('es:').filter(([, p]) => p.owner === user.id);
router.post('/esle', (req, res) => {
  for (const [ad] of eslesmesi(req.user)) sil('es:' + ad);
  const key = crypto.randomBytes(32).toString('hex');
  yaz('es:' + digest(key), {owner:req.user.id, branch:req.user.sube_id, until:Date.now()+8*hour});
  res.json({key});
});
function eslesmeDurumu(user) {
  const p = eslesmesi(user).find(([, x]) => x.branch === user.sube_id)?.[1];
  // Sürüm bildirmeyen betik 1.1 ya da daha eskidir
  return { var: Boolean(p), bitis: p ? new Date(p.until).toISOString() : null, son: p?.son || null, betik: p?.betik || null, beklenen_betik: BETIK_SURUMU, betik_eski: Boolean(p?.son && p.betik !== BETIK_SURUMU) };
}
router.get('/durum', (req, res) => res.json(eslesmeDurumu(req.user)));
router.get('/gelen', (req, res) => {
  const benim = row => row.owner === req.user.id && row.branch === req.user.sube_id;
  if (req.query.tur === 'sayfa') {
    return res.json(sayfalar().filter(([, row]) => benim(row)).map(([id, row]) => ({ id, tarih: row.tarih, bitis: new Date(row.until).toISOString(), baslik: row.sayfa.baslik.slice(0, 120), liste: row.liste,
      ...(row.sayfa.sayfalama || {}), satir: Math.max(0, ...row.sayfa.tablolar.map(t => t.satirlar.length - 1)), elle: Boolean(row.sayfa.elle) })));
  }
  res.json([...inbox].filter(([, row]) => benim(row)).map(([id, row]) => ({ id, tarih: new Date(row.until - hour).toISOString() })));
});
router.post('/gelen/:id/ac', (req, res) => {
  const sayfa = sayfaKaydi(req.params.id, req.user);
  if (sayfa) return res.json({ sayfa: sayfa.sayfa });
  const row = inbox.get(req.params.id);
  if (!row || row.owner !== req.user.id || row.branch !== req.user.sube_id) return res.sendStatus(404);
  res.json({metin:row.text});
});
router.delete('/gelen/:id', (req,res) => {
  if (sayfaKaydi(req.params.id, req.user)) { sil('sayfa:' + req.params.id); return res.sendStatus(204); }
  const row = inbox.get(req.params.id);
  if (!row || row.owner !== req.user.id || row.branch !== req.user.sube_id) return res.sendStatus(404);
  inbox.delete(req.params.id);
  res.sendStatus(204);
});
module.exports = router;
module.exports.BETIK_SURUMU = BETIK_SURUMU;
module.exports.eslesmeDurumu = eslesmeDurumu;
module.exports.sayfaAl = (id, user) => sayfaKaydi(id, user)?.sayfa || null;
module.exports.sayfaSil = (id, user) => { if (sayfaKaydi(id, user)) sil('sayfa:' + id); };
