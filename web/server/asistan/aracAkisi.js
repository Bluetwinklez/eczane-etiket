const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { db } = require('../db');
const { findUserById } = require('../auth');
const { kaydiOlustur, girdiDogrula, hata } = require('./aracKaydi');
const { musteriAdlari, metniGizle } = require('../kisiselVeriMaske');

const DAKIKA = 60_000;
const ONAY_SURESI = 5 * DAKIKA;
const ISTEK_SINIRI = 30;
const ONAY_SINIRI = 20;
const DEGISIKLIK = 'Kayıt değişti, yeniden deneyin.';

function sonlandir(onay, durum) {
  onay.durum = durum;
  delete onay.girdi;
  delete onay.plan;
}

function kisiselAlanlariDogrula({ baslik, aciklama, notlar, raf_konumu }) {
  const alanlar = [baslik, aciklama, notlar, raf_konumu].filter(Boolean);
  if (!alanlar.length) return;
  const adlar = musteriAdlari();
  if (alanlar.some((metin) => metniGizle(metin, adlar) !== metin ||
      /\[(?:HASTA|TC|TELEFON|E-POSTA|IBAN)\]|\bhasta|\bmüşteri|\breçete|\bveresiye/iu.test(metin.toLocaleLowerCase('tr-TR')))) {
    hata(400, 'Bu işlemde hasta veya müşteri bilgisi kullanılamaz.');
  }
}

function onayiKaydet({ user, ip }, ad, id) {
  db.prepare(`
    INSERT INTO islem_kayitlari (kullanici_id, kullanici_adi, sube_id, yontem, yol, kaynak, kayit_id, durum_kodu, detay, ip)
    VALUES (?, ?, ?, 'POST', '/api/asistan/onayla', 'asistan', ?, 200, ?, ?)
  `).run(user.id, user.kullanici_adi ?? null, user.sube_id, id ?? null,
    JSON.stringify({ arac: ad, islem: `asistan yaptı, ${user.kullanici_adi ?? user.id} onayladı` }), ip ?? null);
}

function aracAkisiOlustur({ kayit = kaydiOlustur(), saat = Date.now } = {}) {
  const onaylar = new Map();
  const gruplar = new Map();
  const istekler = new Map();
  let sonTemizlik = -Infinity;

  function temizle(simdi) {
    if (simdi - sonTemizlik < DAKIKA) return;
    sonTemizlik = simdi;
    for (const [id, o] of onaylar) {
      if (o.bitis <= simdi && o.durum === 'onay bekliyor') sonlandir(o, 'süresi doldu');
      if (o.bitis + ONAY_SURESI <= simdi) onaylar.delete(id);
    }
    for (const [id, grup] of gruplar) if (grup.bitis + ONAY_SURESI <= simdi) gruplar.delete(id);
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

  const sahip = ({ user, alan = '' }) => JSON.stringify([alan, user.id, user.sube_id]);

  function calistir(baglam, ad, girdi, kaynak = kayit) {
    const arac = kaynak.eris(baglam.user, ad);
    girdiDogrula(arac.girdi, girdi);
    if (arac.tur === 'okuma' || arac.tur === 'gezinme') return { sonuc: arac.calistir(baglam, girdi) };
    const olusturma = saat();
    temizle(olusturma);
    const kullanici = sahip(baglam);
    const kotaKullanicisi = JSON.stringify([baglam.alan ?? '', baglam.user.id]);
    let bekleyen = 0;
    for (const o of onaylar.values()) {
      if (o.kotaKullanicisi === kotaKullanicisi && o.bitis > olusturma && o.durum === 'onay bekliyor') bekleyen++;
    }
    if (bekleyen >= ONAY_SINIRI) hata(409, 'En fazla 20 işlem onay bekleyebilir.');
    kisiselAlanlariDogrula(girdi);
    const plan = arac.onizle(baglam, girdi);
    const { surum, fark, once, sonra, hedef } = plan;
    const onayKimligi = randomUUID();
    const bitis = olusturma + ONAY_SURESI;
    onaylar.set(onayKimligi, {
      kullanici, kotaKullanicisi, ad, kaynak, girdi: structuredClone(girdi), plan: { surum, fark, once, sonra },
      olusturma, bitis, durum: 'onay bekliyor'
    });
    return structuredClone({ onayGerekli: true, onayKimligi, ozet: arac.baslik, bitis, hedef, fark, once, sonra });
  }

  function onayiBul(baglam, kimlik) {
    const onay = onaylar.get(kimlik);
    if (!onay || onay.kullanici !== sahip(baglam)) hata(404, 'Geçerli bir onay bulunamadı');
    if (onay.bitis <= saat() && onay.durum === 'onay bekliyor') sonlandir(onay, 'süresi doldu');
    if (onay.durum !== 'onay bekliyor') {
      hata(404, onay.durum === 'süresi doldu' ? 'Onayın süresi doldu.' : 'Geçerli bir onay bulunamadı');
    }
    return onay;
  }

  function grupOlustur(baglam, satirlar) {
    const kimlikler = satirlar.map((satir) => satir.onayKimligi);
    const id = randomUUID();
    const kullanici = sahip(baglam);
    gruplar.set(id, { kullanici, kimlikler, bitis: Math.max(...satirlar.map((satir) => satir.bitis)) });
    return id;
  }

  function durumlar(baglam, kimlik) {
    temizle(saat());
    const grup = gruplar.get(kimlik);
    if (!grup || grup.kullanici !== sahip(baglam)) return [];
    return grup.kimlikler.flatMap((id) => {
      const onay = onaylar.get(id);
      if (!onay) return [];
      if (onay.bitis <= saat() && onay.durum === 'onay bekliyor') sonlandir(onay, 'süresi doldu');
      return [{ durum: onay.durum, ...(onay.ozet && { sonuc: onay.ozet }) }];
    });
  }

  function vazgec(baglam, kimlik) {
    sonlandir(onayiBul(baglam, kimlik), 'reddedildi');
  }

  function yenidenOku(baglam, onay, arac) {
    girdiDogrula(arac.girdi, onay.girdi);
    kisiselAlanlariDogrula(onay.girdi);
    try {
      return arac.onizle(baglam, onay.girdi);
    } catch (err) {
      if ([400, 404, 409].includes(err.status)) hata(409, DEGISIKLIK);
      throw err;
    }
  }

  function onaylariUygula(baglam, islemler) {
    const hazirlanan = islemler.map(([kimlik, onay]) => ({ kimlik, onay, arac: onay.kaynak.eris(baglam.user, onay.ad) }));
    hazirlanan.sort((a, b) => Number(a.onay.ad === 'fatura.onaylandi-yap') - Number(b.onay.ad === 'fatura.onaylandi-yap'));
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const { kimlik } of hazirlanan) onayiBul(baglam, kimlik);
      const user = findUserById(baglam.user.id);
      if (!user?.aktif || user.sube_id !== baglam.user.sube_id) hata(403, 'Bu işlem için yetkiniz yok');
      for (const { onay } of hazirlanan) onay.kaynak.eris(user, onay.ad);
      baglam = { ...baglam, user };
      // Çift tıklama ve yeniden denemeler aynı bekleyen işlemi tekrar çalıştıramaz.
      for (const { onay } of hazirlanan) onay.durum = 'reddedildi';
      for (const islem of hazirlanan) {
        const { onay, arac } = islem;
        islem.plan = yenidenOku(baglam, onay, arac);
        for (const alan of ['surum', 'fark', 'once', 'sonra']) {
          if (!isDeepStrictEqual(islem.plan[alan], onay.plan[alan])) hata(409, DEGISIKLIK);
        }
      }
      const sonuclar = hazirlanan.map(({ kimlik, onay, arac, plan: ilkPlan }, sira) => {
        const plan = sira === 0 ? ilkPlan : yenidenOku(baglam, onay, arac);
        // Aynı faturadaki önceki satır aynı durum geçişini yaptıysa ikinci defa gösterilmez.
        const farklar = (fark) => fark?.filter((satir, sira) => sira === 0 || satir.alan !== 'Durum');
        if (!isDeepStrictEqual(farklar(plan.fark), farklar(onay.plan.fark))) {
          const oncekiDurum = onay.plan.fark?.[0];
          const simdikiDurum = plan.fark?.[0];
          if (onay.ad !== 'fatura.onaylandi-yap' || oncekiDurum?.sonra !== simdikiDurum?.sonra) hata(409, DEGISIKLIK);
        }
        const sonuc = arac.calistir(baglam, plan);
        onayiKaydet(baglam, onay.ad, plan.id ?? sonuc?.id ?? sonuc?.ilac_id);
        return { onayKimligi: kimlik, ad: onay.ad, sonuc, sayfa: arac.sayfa };
      });
      db.exec('COMMIT');
      for (const { onay, arac } of hazirlanan) {
        sonlandir(onay, 'onaylandı');
        onay.ozet = arac.baslik;
      }
      return sonuclar;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    } finally {
      for (const { onay } of hazirlanan) if (onay.durum === 'reddedildi') sonlandir(onay, 'reddedildi');
    }
  }

  function onayla(baglam, kimlik) {
    if (gruplar.has(kimlik)) return grubuOnayla(baglam, kimlik);
    return onaylariUygula(baglam, [[kimlik, onayiBul(baglam, kimlik)]])[0];
  }

  function grubuOnayla(baglam, kimlik) {
    const grup = gruplar.get(kimlik);
    if (!grup || grup.kullanici !== sahip(baglam)) hata(404, 'Geçerli bir onay bulunamadı');
    const islemler = grup.kimlikler
      .filter((id) => onaylar.get(id)?.durum !== 'reddedildi')
      .map((id) => [id, onayiBul(baglam, id)]);
    if (!islemler.length) hata(404, 'Geçerli bir onay bulunamadı');
    return onaylariUygula(baglam, islemler);
  }

  return { listele: kayit.listele, sinirla, calistir, onayla, vazgec, grupOlustur, durumlar };
}

module.exports = { aracAkisiOlustur };

