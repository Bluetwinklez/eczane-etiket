const { db } = require('./db');
const { ANALIZ_GUN, stokYeterlilik } = require('./stokAnaliz');
const { yerelGun } = require('./zaman');

const anahtar = (sube, ilac) => `${sube}:${ilac}`;
const hiz = (urun) => urun.son_satis / ANALIZ_GUN;

function transferOnerileri(user) {
  const subeler = db.prepare('SELECT id, ad FROM subeler ORDER BY id').all();
  if (subeler.length < 2) return [];
  const gun = yerelGun();
  const partiler = new Map(db.prepare(
    `SELECT sube_id, ilac_id,
       SUM(CASE WHEN skt IS NULL OR skt >= ? THEN miktar ELSE 0 END) AS uygun,
       MIN(CASE WHEN skt >= ? THEN skt END) AS en_yakin_skt
     FROM ilac_partileri WHERE miktar > 0 GROUP BY sube_id, ilac_id`
  ).all(gun, gun).map((r) => [anahtar(r.sube_id, r.ilac_id), r]));
  const yolda = new Map(db.prepare(
    `SELECT t.hedef_sube_id, k.ilac_id, SUM(k.adet) AS adet
     FROM transferler t JOIN transfer_kalemleri k ON k.transfer_id=t.id
     WHERE t.durum='yolda' AND (k.skt IS NULL OR k.skt >= ?)
     GROUP BY t.hedef_sube_id, k.ilac_id`
  ).all(gun).map((r) => [anahtar(r.hedef_sube_id, r.ilac_id), r.adet]));
  const analiz = new Map(subeler.map((s) => [s.id, stokYeterlilik(s.id)]));
  const ihtiyaclar = new Map();

  for (const hedef of subeler) {
    for (const urun of analiz.get(hedef.id)) {
      if (!urun.son_satis) continue;
      const key = anahtar(hedef.id, urun.ilac_id);
      const elde = Math.min(urun.stok, partiler.get(key)?.uygun ?? urun.stok);
      const etkili = elde + (yolda.get(key) || 0);
      const gun = Math.floor(Math.max(0, etkili) / hiz(urun));
      if (gun > 3) continue;
      const hedefler = ihtiyaclar.get(urun.ilac_id) || [];
      hedefler.push({ hedef, gun, kalan: Math.max(0, Math.ceil(hiz(urun) * 14) - etkili) });
      ihtiyaclar.set(urun.ilac_id, hedefler);
    }
  }

  for (const hedefler of ihtiyaclar.values()) hedefler.sort((a, b) => a.gun - b.gun || b.kalan - a.kalan);

  const gruplar = new Map();
  for (const kaynak of subeler) {
    if (user.rol !== 'admin' && kaynak.id !== user.sube_id) continue;
    for (const urun of analiz.get(kaynak.id)) {
      const hedefler = ihtiyaclar.get(urun.ilac_id);
      if (!hedefler) continue;
      const parti = partiler.get(anahtar(kaynak.id, urun.ilac_id));
      const elde = Math.min(urun.stok, parti?.uygun ?? 0);
      const gun = hiz(urun) > 0 ? Math.floor(elde / hiz(urun)) : null;
      if (!elde || gun !== null && gun < 45) continue;
      let fazla = elde - Math.max(urun.kritik_stok, Math.ceil(hiz(urun) * 45));
      if (fazla <= 0) continue;
      for (const alici of hedefler) {
        if (alici.hedef.id === kaynak.id || alici.kalan <= 0 || fazla <= 0) continue;
        const adet = Math.min(fazla, alici.kalan);
        fazla -= adet;
        alici.kalan -= adet;
        const key = `${kaynak.id}:${alici.hedef.id}`;
        if (!gruplar.has(key)) gruplar.set(key, { kaynak_sube_id: kaynak.id, kaynak_sube: kaynak.ad,
          hedef_sube_id: alici.hedef.id, hedef_sube: alici.hedef.ad, kalemler: [] });
        gruplar.get(key).kalemler.push({ ilac_id: urun.ilac_id, ad: urun.ad, adet, hedef_gun: alici.gun,
          kaynak_gun: gun, en_yakin_skt: parti?.en_yakin_skt ?? null });
      }
    }
  }
  return [...gruplar.values()].map((g) => ({ ...g, kalemler: g.kalemler.sort((a,b) => a.hedef_gun-b.hedef_gun || (a.en_yakin_skt || '9999').localeCompare(b.en_yakin_skt || '9999')).slice(0, 100) }));
}

module.exports = { transferOnerileri };
