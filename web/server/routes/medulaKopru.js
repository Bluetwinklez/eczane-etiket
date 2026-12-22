// Tek sunuculu banko kurulumu. Geçici kutular ve eşleştirmeler yedeklere girmez.
const express = require('express');
const crypto = require('node:crypto');
const { requireLogin, requireRole, findUserById } = require('../auth');
const router = express.Router();
const origins = new Set(['https://medeczane.sgk.gov.tr', 'https://medula.sgk.gov.tr']);
const pairs = new Map();
const inbox = new Map();
const hour = 3600000;
const digest = value => crypto.createHash('sha256').update(value).digest('hex');

function cleanup() {
  for (const map of [pairs, inbox]) {
    for (const [id, item] of map) if (item.until <= Date.now()) map.delete(id);
  }
}
setInterval(cleanup, 60000).unref();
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
router.post('/aktar', (req, res) => {
  const pair = pairs.get(digest(req.get('X-Medula-Key') || ''));
  const user = pair && findUserById(pair.owner);
  if (!user?.aktif || user.sifre_degistirilmeli || user.sube_id !== pair.branch || !['admin','eczaci'].includes(user.rol)) return res.sendStatus(403);
  if (req.body?.sayfa !== undefined) return sayfaAktar(req, res, user);
  const text = req.body?.metin;
  if (typeof text !== 'string' || text.trim().length < 3 || text.length > 20000) return res.sendStatus(400);
  const own = [...inbox.values()].filter(row => !row.sayfa && row.owner === user.id && row.branch === user.sube_id);
  if (own.some(row => row.text === text)) return res.sendStatus(200);
  if (own.length >= 20 || inbox.size >= 500) return res.sendStatus(429);
  inbox.set(crypto.randomUUID(), { owner: user.id, branch: user.sube_id, text, until: Date.now() + hour });
  return res.sendStatus(201);
});
// Fatura/kesinti/ödeme sayfası: reçete kutusundan ayrı tutulur. Kişisel sütunlar kaydedilmeden burada da atılır.
const SAYFA_SINIRI = 5;
function sayfaAktar(req, res, user) {
  let sayfa;
  try { sayfa = require('../medulaSayfaOku').saklanacakSayfa(req.body.sayfa); } catch { return res.sendStatus(400); }
  if (!sayfa.tablolar.length && !sayfa.alanlar.length) return res.sendStatus(400);
  const ozet = digest(JSON.stringify(sayfa));
  const own = [...inbox.entries()].filter(([, row]) => row.sayfa && row.owner === user.id && row.branch === user.sube_id);
  if (own.some(([, row]) => row.ozet === ozet)) return res.sendStatus(200);
  // Kutu dolunca kullanıcının en eski sayfası düşer; toplam sınır başka kullanıcının sayfasını silmez
  if (own.length >= SAYFA_SINIRI) inbox.delete(own[0][0]);
  else if ([...inbox.values()].filter(row => row.sayfa).length >= 50) return res.sendStatus(429);
  inbox.set(crypto.randomUUID(), { owner: user.id, branch: user.sube_id, sayfa, ozet, until: Date.now() + hour });
  return res.sendStatus(201);
}
function sayfaAl(id, user) {
  cleanup();
  const row = inbox.get(String(id));
  return row?.sayfa && row.owner === user.id && row.branch === user.sube_id ? row.sayfa : null;
}
router.use(requireLogin, requireRole('admin','eczaci'));
router.post('/esle', (req, res) => {
  for (const [id,pair] of pairs) if (pair.owner === req.user.id) pairs.delete(id);
  const key = crypto.randomBytes(32).toString('hex');
  pairs.set(digest(key), {owner:req.user.id, branch:req.user.sube_id, until:Date.now()+8*hour});
  res.json({key});
});
router.get('/gelen', (req, res) => {
  const result = [];
  const sayfalar = req.query.tur === 'sayfa';
  for (const [id,row] of inbox) {
    if (Boolean(row.sayfa) !== sayfalar) continue;
    if (row.owner === req.user.id && row.branch === req.user.sube_id) result.push({id, tarih:new Date(row.until-hour).toISOString(), ...(sayfalar && {baslik:row.sayfa.baslik.slice(0, 120)})});
  }
  res.json(result);
});
router.post('/gelen/:id/ac', (req, res) => {
  const row = inbox.get(req.params.id);
  if (!row || row.owner !== req.user.id || row.branch !== req.user.sube_id) return res.sendStatus(404);
  res.json(row.sayfa ? {sayfa:row.sayfa} : {metin:row.text});
});
router.delete('/gelen/:id', (req,res) => {
  const row = inbox.get(req.params.id);
  if (!row || row.owner !== req.user.id || row.branch !== req.user.sube_id) return res.sendStatus(404);
  inbox.delete(req.params.id);
  res.sendStatus(204);
});
module.exports = router;
module.exports.sayfaAl = sayfaAl;
module.exports.sayfaSil = (id, user) => { if (sayfaAl(id, user)) inbox.delete(String(id)); };
