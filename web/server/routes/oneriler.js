const express = require('express');
const { oneriler, rolIcinSuz, sktIndirim } = require('../oneriler');
const { db } = require('../db');
const { yerelGun } = require('../zaman');

const router = express.Router();

// Akilli uyarilar: kullanicinin subesi icin stok bitis tahmini, SKT indirim onerisi, olu stok ve gun sonu ozeti
router.get('/', (req, res) => {
  res.json(rolIcinSuz(oneriler(req.user.sube_id), req.user.rol));
});

// Kasa: sepetteki urunler icin miadi yaklasan parti onceligi (FEFO) ve ayni etken maddeli,
// miadi yaklasan baska urun varsa "once bunu verin / indirimle onerin"
router.post('/sepet', (req, res) => {
  const ids = [...new Set((Array.isArray(req.body && req.body.ilac_ids) ? req.body.ilac_ids : []).map(Number).filter(Boolean))].slice(0, 50);
  if (!ids.length) return res.json([]);
  const bugun = yerelGun();
  const riskli = new Map();
  for (const r of sktIndirim(req.user.sube_id, bugun, 120)) if (r.tur === 'yaklasan' && !riskli.has(r.ilac_id)) riskli.set(r.ilac_id, r);
  const ilkParti = db.prepare(
    `SELECT parti_no, skt, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0 AND skt >= ? ORDER BY skt LIMIT 1`
  );
  // Satılabilir kutu kalmadıysa öneri yerine geçmiş parti söylenir; partisiz ya da tarihi yazılmamış stok satılabilir sayılır
  const gecmisParti = db.prepare(
    `SELECT parti_no, skt, miktar FROM ilac_partileri WHERE ilac_id = @id AND sube_id = @sube AND miktar > 0 AND skt < @bugun
       AND (SELECT SUM(miktar) FROM ilac_partileri WHERE ilac_id = @id AND sube_id = @sube AND miktar > 0 AND skt < @bugun)
         >= (SELECT stok FROM ilac_stok WHERE ilac_id = @id AND sube_id = @sube)
     ORDER BY skt LIMIT 1`
  );
  const ilac = db.prepare('SELECT id, ad, etken_madde, raf_konumu FROM ilaclar WHERE id = ?');
  const muadiller = db.prepare('SELECT id, ad, satis_fiyati, raf_konumu FROM ilaclar WHERE etken_madde = ? AND id <> ?');
  const gunFarki = (skt) => Math.round((Date.parse(skt + 'T00:00:00Z') - Date.parse(bugun + 'T00:00:00Z')) / 86400000);
  const sonuc = [];
  for (const id of ids) {
    const u = ilac.get(id);
    if (!u) continue;
    const p = ilkParti.get(id, req.user.sube_id, bugun);
    const r = riskli.get(id);
    const kart = { ilac_id: id, ad: u.ad, once_parti: null, gecmis_parti: null, indirim: null, alternatif: null };
    if (p && gunFarki(p.skt) <= 180) kart.once_parti = { parti_no: p.parti_no, skt: p.skt, kalan_gun: gunFarki(p.skt), miktar: p.miktar, raf: u.raf_konumu };
    if (!p) kart.gecmis_parti = gecmisParti.get({ id, sube: req.user.sube_id, bugun }) || null;
    if (r) kart.indirim = { yuzde: r.onerilen_indirim, indirimli_fiyat: r.indirimli_fiyat, fazla: r.fazla, kampanya_var: Boolean(r.kampanya_var) };
    // Sepetteki urun yerine miadi yaklasan muadil (ayni etken madde) once verilebilir
    if (u.etken_madde) {
      const alt = muadiller
        .all(u.etken_madde, id)
        .map((m) => ({ ...m, risk: riskli.get(m.id) }))
        .filter((m) => m.risk && !ids.includes(m.id))
        .sort((a, b) => a.risk.kalan_gun - b.risk.kalan_gun)[0];
      if (alt) kart.alternatif = { ilac_id: alt.id, ad: alt.ad, skt: alt.risk.skt, kalan_gun: alt.risk.kalan_gun, satis_fiyati: alt.satis_fiyati, onerilen_indirim: alt.risk.onerilen_indirim, indirimli_fiyat: alt.risk.indirimli_fiyat, raf: alt.raf_konumu };
    }
    if (kart.once_parti || kart.gecmis_parti || kart.indirim || kart.alternatif) sonuc.push(kart);
  }
  res.json(sonuc);
});

module.exports = router;
