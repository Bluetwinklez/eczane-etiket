const { createHash, randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { db } = require('../db');
const { findUserById } = require('../auth');
const { kaydiOlustur, girdiDogrula, hata } = require('./aracKaydi');
const { musteriAdlari, metniGizle } = require('../kisiselVeriMaske');
const { izinleriOku } = require('./izinler');

const DAKIKA = 60_000;
const ONAY_SURESI = 5 * DAKIKA;
const ISTEK_SINIRI = 30;
const ONAY_SINIRI = 20;
const TOPLAM_ONAY_SINIRI = 4000;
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

function planImzasi({ surum, hedef, fark, once, sonra }) {
  return createHash('sha256').update(JSON.stringify([surum, hedef, fark, once, sonra])).digest('base64');
}

function aracAkisiOlustur({ kayit = kaydiOlustur(), saat = Date.now, toplamSinir = TOPLAM_ONAY_SINIRI } = {}) {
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

  const sahip = ({ user, alan = '', oturum = '' }) => JSON.stringify([alan, user.id, user.sube_id, oturum]);

  function calistir(baglam, ad, girdi, kaynak = kayit) {
    const arac = kaynak.eris(baglam.user, ad);
    girdiDogrula(arac.girdi, girdi);
    if (arac.tur === 'okuma' || arac.tur === 'gezinme') return { sonuc: arac.calistir(baglam, girdi) };
    if (!baglam.user.sube_id) hata(403, 'İşlem için bir şubeye bağlı olmalısınız.');
    const olusturma = saat();
    temizle(olusturma);
    if (onaylar.size >= toplamSinir) hata(409, 'Onay kapasitesi dolu. Biraz sonra tekrar deneyin.');
    const kullanici = sahip(baglam);
    const kotaKullanicisi = JSON.stringify([baglam.alan ?? '', baglam.user.id]);
    let bekleyen = 0;
    for (const o of onaylar.values()) {
      if (o.kotaKullanicisi === kotaKullanicisi && o.bitis > olusturma && o.durum === 'onay bekliyor') bekleyen++;
    }
    if (bekleyen >= ONAY_SINIRI) hata(409, 'En fazla 20 işlem onay bekleyebilir.');
    kisiselAlanlariDogrula(girdi);
    const plan = arac.onizle(baglam, girdi);
    const { fark, once, sonra, hedef } = plan;
    const onayKimligi = randomUUID();
    const bitis = olusturma + ONAY_SURESI;
    onaylar.set(onayKimligi, {
      kullanici, kotaKullanicisi, rol: baglam.user.rol, yetkiSurumu: baglam.user.yetki_surumu,
      ad, kaynak, izinSurumu: izinleriOku(baglam.user.sube_id).surum, girdi: structuredClone(girdi), plan: planImzasi(plan),
      bitis, durum: 'onay bekliyor'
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
    if (gruplar.size >= toplamSinir) {
      for (const kimlik of kimlikler) vazgec(baglam, kimlik);
      hata(409, 'Onay kapasitesi dolu. Biraz sonra tekrar deneyin.');
    }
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
    const hazirlanan = islemler.map(([kimlik, onay]) => ({ kimlik, onay }));
    hazirlanan.sort((a, b) => Number(a.onay.ad === 'fatura.onaylandi-yap') - Number(b.onay.ad === 'fatura.onaylandi-yap'));
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const { kimlik } of hazirlanan) onayiBul(baglam, kimlik);
      const user = findUserById(baglam.user.id);
      if (!user?.aktif || user.sube_id !== baglam.user.sube_id || user.rol !== baglam.user.rol ||
          hazirlanan.some(({ onay }) => onay.rol !== user.rol || onay.yetkiSurumu !== user.yetki_surumu)) {
        hata(403, 'Bu işlem için yetkiniz yok');
      }
      const { surum } = izinleriOku(user.sube_id);
      if (hazirlanan.some(({ onay }) => onay.izinSurumu !== surum)) {
        for (const { onay } of hazirlanan) sonlandir(onay, 'reddedildi');
        hata(409, 'Asistan izinleri değişti. İşlemi yeniden önizleyin.');
      }
      for (const islem of hazirlanan) islem.arac = islem.onay.kaynak.eris(user, islem.onay.ad);
      baglam = { ...baglam, user };
      // Çift tıklama ve yeniden denemeler aynı bekleyen işlemi tekrar çalıştıramaz.
      for (const { onay } of hazirlanan) onay.durum = 'reddedildi';
      for (const islem of hazirlanan) {
        const { onay, arac } = islem;
        islem.plan = yenidenOku(baglam, onay, arac);
        if (planImzasi(islem.plan) !== onay.plan) hata(409, DEGISIKLIK);
      }
      const sonuclar = hazirlanan.map(({ kimlik, onay, arac, plan: ilkPlan }, sira) => {
        const plan = sira === 0 ? ilkPlan : yenidenOku(baglam, onay, arac);
        const { hedef, fark, once, sonra } = ilkPlan;
        if (!isDeepStrictEqual([plan.hedef, plan.fark, plan.once, plan.sonra], [hedef, fark, once, sonra])) hata(409, DEGISIKLIK);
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
      if (db.isTransaction) db.exec('ROLLBACK');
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

