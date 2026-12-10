const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { db } = require('../db');
const { kaydiOlustur, girdiDogrula, hata } = require('./aracKaydi');

const DAKIKA = 60_000;
const ONAY_SURESI = 5 * DAKIKA;
const ISTEK_SINIRI = 30;

function aracAkisiOlustur({ kayit = kaydiOlustur(), saat = Date.now } = {}) {
  const onaylar = new Map();
  const istekler = new Map();
  let sonTemizlik = -Infinity;

  function temizle(simdi) {
    if (simdi - sonTemizlik < DAKIKA) return;
    sonTemizlik = simdi;
    for (const [id, o] of onaylar) if (o.bitis <= simdi) onaylar.delete(id);
    for (const [id, zamanlar] of istekler) if (zamanlar.at(-1) <= simdi - DAKIKA) istekler.delete(id);
  }

  function sinirla({ user, alan }) {
    const simdi = saat();
    temizle(simdi);
    const anahtar = `${alan}:${user.id}`;
    const zamanlar = (istekler.get(anahtar) || []).filter((t) => t > simdi - DAKIKA);
    if (zamanlar.length >= ISTEK_SINIRI) return Math.ceil((zamanlar[0] + DAKIKA - simdi) / 1000);
    zamanlar.push(simdi);
    istekler.set(anahtar, zamanlar);
    return 0;
  }

  function calistir(baglam, ad, girdi) {
    const arac = kayit.eris(baglam.user, ad);
    girdiDogrula(arac.girdi, girdi);
    if (arac.tur === 'okuma' || arac.tur === 'gezinme') return { sonuc: arac.calistir(baglam, girdi) };
    const { once, sonra } = arac.onizle(baglam, girdi);
    const onayKimligi = randomUUID();
    onaylar.set(onayKimligi, {
      kullanici: baglam.user.id, sube: baglam.user.sube_id, alan: baglam.alan,
      ad, girdi: structuredClone(girdi), once, sonra, bitis: saat() + ONAY_SURESI
    });
    return { onayGerekli: true, onayKimligi, ozet: arac.baslik, once, sonra };
  }

  function onayla(baglam, kimlik) {
    const onay = onaylar.get(kimlik);
    const { user, alan } = baglam;
    if (!onay || onay.kullanici !== user.id || onay.sube !== user.sube_id || onay.alan !== alan || onay.bitis <= saat()) {
      hata(404, 'Geçerli bir onay bulunamadı');
    }
    const arac = kayit.eris(user, onay.ad);
    girdiDogrula(arac.girdi, onay.girdi);

    // Tüket, yeniden oku ve aynı işlemde uygula.
    onaylar.delete(kimlik);
    db.exec('BEGIN IMMEDIATE');
    try {
      const plan = arac.onizle(baglam, onay.girdi);
      if (!isDeepStrictEqual(plan.once, onay.once) || !isDeepStrictEqual(plan.sonra, onay.sonra)) {
        hata(409, 'Veriler değişti. Yeni bir önizleme alın');
      }
      const sonuc = arac.calistir(baglam, plan);
      db.exec('COMMIT');
      return { ad: onay.ad, sonuc };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  return { listele: kayit.listele, sinirla, calistir, onayla };
}

module.exports = { aracAkisiOlustur };

