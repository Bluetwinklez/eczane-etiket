const express = require('express');
const { iptalsizSatis, iptalsizIade } = require('../satisIptali');
const { db } = require('../db');
const { sqlSaatFarki, yerelSimdi, yerelGun } = require('../zaman');
const { netCiro } = require('../netCiro');

const router = express.Router();

const yuvarla = (n) => Math.round((n || 0) * 100) / 100;
const gunStr = (d) => d.toISOString().slice(0, 10);
function gunEkle(tarih, gun) {
  const d = new Date(tarih + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + gun);
  return gunStr(d);
}
const AY_KISA = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const GUN_KISA = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];

// Donem araliklari yerel (Turkiye) takvimine gore: [baslangic, bitis] dahil, YYYY-MM-DD
function aralik(donem) {
  const bugun = gunStr(yerelSimdi());
  if (donem === 'hafta') return { bas: gunEkle(bugun, -6), bit: bugun, onceBas: gunEkle(bugun, -13), onceBit: gunEkle(bugun, -7) };
  if (donem === 'ay') {
    const bas = bugun.slice(0, 8) + '01';
    const oncekiAyBas = gunEkle(bas, -1).slice(0, 8) + '01';
    // Gecen ayin ayni gunune kadar kiyas (yarim ayi tam ayla kiyaslamamak icin)
    const gunSayisi = Number(bugun.slice(8, 10));
    const oncekiAySon = gunEkle(bas, -1);
    const onceBit = gunEkle(oncekiAyBas, gunSayisi - 1) > oncekiAySon ? oncekiAySon : gunEkle(oncekiAyBas, gunSayisi - 1);
    return { bas, bit: bugun, onceBas: oncekiAyBas, onceBit };
  }
  return { bas: bugun, bit: bugun, onceBas: gunEkle(bugun, -1), onceBit: gunEkle(bugun, -1) };
}

function ciroOzeti(subeId, bas, bit) {
  const fark = sqlSaatFarki();
  const s = db
    .prepare(
      `SELECT COUNT(*) AS adet, COALESCE(SUM(toplam_tutar), 0) AS toplam FROM satislar
       WHERE ${iptalsizSatis()} AND sube_id = ? AND date(tarih, ?) BETWEEN ? AND ?`
    )
    .get(subeId, fark, bas, bit);
  // Receteli/recetesiz ayrimi satis geneli indirim ve puan dusulmus tutarla: ikisinin toplami satis toplamina esit olur
  const k = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN i.receteli = 1 OR i.recete_turu IS NOT NULL THEN ${netCiro()} END), 0) AS receteli,
              COALESCE(SUM(CASE WHEN i.receteli = 0 AND i.recete_turu IS NULL THEN ${netCiro()} END), 0) AS recetesiz
       FROM satis_kalemleri sk JOIN satislar sa ON sa.id = sk.satis_id JOIN ilaclar i ON i.id = sk.ilac_id
       WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ? AND date(sa.tarih, ?) BETWEEN ? AND ?`
    )
    .get(subeId, fark, bas, bit);
  // Donemde yapilan iadeler (gun sonu raporundaki "Iade" ile ayni): net = satis - iade
  const iade = db
    .prepare(`SELECT COALESCE(SUM(toplam_tutar), 0) AS t FROM iadeler WHERE ${iptalsizIade()} AND sube_id = ? AND date(tarih, ?) BETWEEN ? AND ?`)
    .get(subeId, fark, bas, bit).t;
  return {
    adet: s.adet,
    toplam: yuvarla(s.toplam),
    receteli: yuvarla(k.receteli),
    recetesiz: yuvarla(k.recetesiz),
    iade: yuvarla(iade),
    net: yuvarla(s.toplam - iade)
  };
}

// Cubuk grafik serisi: gun -> son 7 gun, hafta -> son 8 hafta, ay -> son 6 ay
function seri(subeId, donem) {
  const fark = sqlSaatFarki();
  const bugun = gunStr(yerelSimdi());
  const toplam = db.prepare(
    `SELECT COALESCE(SUM(toplam_tutar), 0) AS t FROM satislar WHERE ${iptalsizSatis()} AND sube_id = ? AND date(tarih, ?) BETWEEN ? AND ?`
  );
  const dilimler = [];
  if (donem === 'ay') {
    for (let i = 5; i >= 0; i--) {
      const d = new Date(bugun.slice(0, 8) + '01T00:00:00Z');
      d.setUTCMonth(d.getUTCMonth() - i);
      const bas = gunStr(d);
      const son = new Date(d);
      son.setUTCMonth(son.getUTCMonth() + 1);
      son.setUTCDate(0);
      dilimler.push({ etiket: AY_KISA[d.getUTCMonth()], bas, bit: gunStr(son) });
    }
  } else if (donem === 'hafta') {
    for (let i = 7; i >= 0; i--) {
      const bit = gunEkle(bugun, -7 * i);
      const bas = gunEkle(bit, -6);
      dilimler.push({ etiket: `${Number(bas.slice(8))}/${Number(bas.slice(5, 7))}`, bas, bit });
    }
  } else {
    for (let i = 6; i >= 0; i--) {
      const g = gunEkle(bugun, -i);
      dilimler.push({ etiket: GUN_KISA[new Date(g + 'T12:00:00Z').getUTCDay()], bas: g, bit: g });
    }
  }
  return dilimler.map((d) => ({ etiket: d.etiket, bas: d.bas, bit: d.bit, toplam: yuvarla(toplam.get(subeId, fark, d.bas, d.bit).t) }));
}

router.get('/ozet', (req, res) => {
  const donem = ['gun', 'hafta', 'ay'].includes(req.query.donem) ? req.query.donem : 'gun';
  const subeId = req.user.sube_id;
  const a = aralik(donem);
  const simdi = ciroOzeti(subeId, a.bas, a.bit);
  const once = ciroOzeti(subeId, a.onceBas, a.onceBit);

  const subeler =
    req.user.rol === 'admin'
      ? db.prepare('SELECT id, ad FROM subeler ORDER BY id').all()
      : db.prepare('SELECT id, ad FROM subeler WHERE id = ?').all(subeId);
  const subeKartlari = subeler.map((s) => {
    const x = ciroOzeti(s.id, a.bas, a.bit);
    const y = ciroOzeti(s.id, a.onceBas, a.onceBit);
    return { id: s.id, ad: s.ad, toplam: x.toplam, fark: yuvarla(x.toplam - y.toplam) };
  });

  const korSayim = !['admin', 'eczaci'].includes(req.user.rol) &&
    Boolean(db.prepare("SELECT 1 FROM sayimlar WHERE sube_id = ? AND durum = 'acik' LIMIT 1").get(subeId));
  const populer = db
    .prepare(
      `SELECT i.id, i.ad, i.barkod, i.kategori, i.etken_madde, i.receteli, i.satis_fiyati, i.kritik_stok, i.raf_konumu, i.gebelik_uyari, i.gorsel_surum,
              COALESCE(st.stok, 0) AS stok, SUM(sk.adet) AS satilan
       FROM satis_kalemleri sk JOIN satislar sa ON sa.id = sk.satis_id JOIN ilaclar i ON i.id = sk.ilac_id
       LEFT JOIN ilac_stok st ON st.ilac_id = i.id AND st.sube_id = ?
       WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ? AND sa.tarih >= datetime('now', '-30 days')
       GROUP BY i.id ORDER BY satilan DESC LIMIT 6`
    )
    .all(subeId, subeId);
  if (korSayim) {
    for (const p of populer) delete p.stok;
  }

  res.json({
    donem,
    aralik: a,
    ...simdi,
    onceki: once,
    kritik_stok: korSayim ? null : db
      .prepare(
        `SELECT COUNT(*) AS c FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
         WHERE COALESCE(s.stok, 0) <= i.kritik_stok`
      )
      .get(subeId).c,
    skt_yakin: db
      .prepare(
        "SELECT COUNT(*) AS c FROM ilac_partileri WHERE sube_id = ? AND miktar > 0 AND skt IS NOT NULL AND skt <= date(?, '+30 days')"
      )
      .get(subeId, yerelGun()).c,
    seri: seri(subeId, donem),
    subeler: subeKartlari,
    // Ana sayfadaki "Popüler ürünler": son 30 gunde en cok satan 6 urun (urun kartini acmaya yetecek alanlarla)
    populer
  });
});

// iPhone Safari guvenli baglanti (HTTPS) kurulum kilavuzu: yerel CA indirme yolu ve SHA-256 parmak izi.
router.get('/sertifika', (req, res) => {
  const d = require('../tls').durum();
  const indirilebilir = Boolean(d.ca_indirilebilir);
  res.set('Cache-Control', 'no-store').json({
    aktif: Boolean(d.aktif),
    ozel_sertifika: Boolean(d.ozel_sertifika),
    ca_indirilebilir: indirilebilir,
    ca_parmak_izi: indirilebilir ? (d.ca_parmak_izi || null) : null,
    indirme_yolu: indirilebilir ? '/eczam-ca.crt' : null,
    https_port: d.port || null,
    simdi_https: Boolean(req.secure)
  });
});

module.exports = router;
module.exports.aralik = aralik;
