const { createHash, randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { db } = require('../db');
const { findUserById } = require('../auth');
const { kaydiOlustur, girdiDogrula, hata } = require('./aracKaydi');
const { musteriAdlari, metniGizle } = require('../kisiselVeriMaske');
const { izinleriOku, yetkiOku, tamYetkiliMi } = require('./izinler');
const { islemde } = require('./islem');
const { sqlYerelGun, yerelGun } = require('../zaman');

const DAKIKA = 60_000;
const ONAY_SURESI = 5 * DAKIKA;
const ISTEK_SINIRI = 30;
const ONAY_SINIRI = 20;
const TOPLAM_ONAY_SINIRI = 4000;
const DEGISIKLIK = 'Kayıt değişti, yeniden deneyin.';
const SONRADAN = 'Kayıt sonradan değişti; geri alınmadı.';
const KILIT = /kapatılmış|kilitli|kilidi/i;

function sonlandir(onay, durum) {
  onay.durum = durum;
  delete onay.girdi;
  delete onay.plan;
}

const SIRADAN_NEDEN = /(?<![\p{L}\d])(?:müşteri|hasta)(?:miz)? (?:(?:almaktan|satıştan|üründen|ürünü|ürünleri|parasını|kartını|fikrini|geri|hiç|sonradan) )*(?:vazgeçti|vazgecti|istemedi|almadı|beğenmedi|ödemedi|ödeyemedi|gelmedi|caydı|değiştirdi|iade etti|getirdi|verdi)(?![\p{L}\d])/giu;

function kisiselAlanlariDogrula(arac, { baslik, aciklama, notlar, raf_konumu, metin, neden, gerekce, not_metni }) {
  if (arac.kisisel) return;
  // "müşteri vazgeçti" kimseyi anlatmaz; satış iptalinin sıradan nedenidir. Kişi adı, TC ya da telefon içeren neden yine reddedilir.
  if (arac.ad === 'satis.iptal' && typeof neden === 'string') neden = neden.replace(SIRADAN_NEDEN, ' ');
  const alanlar = [baslik, aciklama, notlar, raf_konumu, metin, neden, gerekce, not_metni].filter((x) => typeof x === 'string' && x);
  if (!alanlar.length) return;
  const adlar = musteriAdlari();
  if (alanlar.some((metin) => metniGizle(metin, adlar) !== metin ||
      /\[(?:HASTA|TC|TELEFON|E-POSTA|IBAN)\]|\bhasta|\bmüşteri|\breçete|\bveresiye/iu.test(metin.toLocaleLowerCase('tr-TR')))) {
    hata(400, 'Bu işlemde hasta veya müşteri bilgisi kullanılamaz.');
  }
}

// Kim, ne zaman, hangi alan, eski ve yeni değer. Müşteri kartı ve veresiye araçlarında (kisisel) kişisel değer yazılmaz.
function onayiKaydet({ user, ip }, arac, { hedef, fark, geri }, id, otomatik) {
  const adlar = musteriAdlari();
  const gizle = (metin) => metniGizle(String(metin ?? ''), adlar);
  const kayitHedefi = arac.kisisel ? `${arac.kisisel} #${id ?? '—'}` : gizle(hedef).slice(0, 300);
  const satirlar = arac.kisisel ? null : (fark || []).map((f) => ({ alan: f.alan, once: gizle(f.once), sonra: gizle(f.sonra) }));
  db.prepare(`
    INSERT INTO islem_kayitlari (kullanici_id, kullanici_adi, sube_id, yontem, yol, kaynak, kayit_id, durum_kodu, detay, ip)
    VALUES (?, ?, ?, 'POST', '/api/asistan/onayla', 'asistan', ?, 200, ?, ?)
  `).run(user.id, user.kullanici_adi ?? null, user.sube_id, id ?? null, JSON.stringify({
    arac: arac.ad,
    islem: otomatik ? `asistan yaptı, ${user.kullanici_adi ?? user.id} için sormadan (${otomatik})`
      : `asistan yaptı, ${user.kullanici_adi ?? user.id} onayladı`,
    hedef: kayitHedefi, ...(satirlar && { fark: satirlar })
  }), ip ?? null);
  // Kayıtta gizlenen değer (firma telefonu) geri alınırken karşılaştırılamaz; gerçek yeni değer ters işlemin yanında durur.
  const yeni = satirlar?.some((s, i) => s.sonra !== String(fark[i].sonra ?? '')) ? fark.map((f) => f.sonra) : undefined;
  const kayit = db.prepare(`INSERT INTO asistan_islemleri (sube_id, kullanici_id, arac, hedef, fark, geri, otomatik) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(user.sube_id, user.id, arac.ad, kayitHedefi, satirlar && JSON.stringify(satirlar), geri && !arac.kisisel ? JSON.stringify({ ...geri, yeni }) : null, otomatik ? 1 : 0);
  return Number(kayit.lastInsertRowid);
}

// "Borç: -37.520,00 TL" okunmaz: borç sıfırdır, fazlası fazla ödemedir. Yalnız kartın yazısı değişir; işlem ve denetimi aynıdır.
const eksiBorc = (v) => (typeof v === 'string' && /^[-−]\s?[\d.,]*[1-9]/.test(v) ? `0,00 TL (${v.replace(/^[-−]\s?/, '')} fazla ödeme)` : v);
// Bugüne yazılan para ve kasa kartlarında gün görünür: cümledeki başka bir gün anlaşılamadıysa kullanıcı burada fark eder.
// Yalnız kartın yazısıdır; onaylanan girdi, kayıt ve geri alma denetimi değişmez.
const BUGUNE_YAZAN = new Set(['odeme.ekle', 'veresiye.tahsilat', 'kasa.kapat', 'satis.iptal']);
const gunuYaz = (ad, fark, gun) => (BUGUNE_YAZAN.has(ad) ? [...(fark ?? []), { alan: 'Tarih', once: '—', sonra: `bugün (${gun.split('-').reverse().join('.')})` }] : fark);
// Kart gece yarısından önce açılıp sonra onaylanırsa para, kartta yazan günden başka bir güne yazılırdı.
const gunuGecti = ({ ad, gun, girdi }) => (BUGUNE_YAZAN.has(ad) || (ad === 'gider.ekle' && !girdi?.tarih)) && gun !== yerelGun();
const GUN_DEGISTI = 'Kart açıldıktan sonra gün değişti; işlem kartta yazan güne yazılamaz. Hiçbir kayıt değişmedi. Kapatılan kart yerine isteğinizi yeniden yazıp yeni kart açın.';
const borcuYaz = (fark) => fark?.map((f) => (f.alan === 'Borç' ? { ...f, once: eksiBorc(f.once), sonra: eksiBorc(f.sonra) } : f));

function planImzasi({ surum, hedef, fark, once, sonra }) {
  return createHash('sha256').update(JSON.stringify([surum, hedef, fark, once, sonra])).digest('base64');
}

function aracAkisiOlustur({ kayit = kaydiOlustur(), saat = () => Date.now(), toplamSinir = TOPLAM_ONAY_SINIRI } = {}) {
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

  function calistir(baglam, ad, girdi, kaynak = kayit, { geriNo = null, denetle } = {}) {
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
    kisiselAlanlariDogrula(arac, girdi);
    const gun = yerelGun();
    const plan = arac.onizle(geriNo ? { ...baglam, geriNo } : baglam, girdi);
    denetle?.(plan);
    const { fark, once, sonra, hedef } = plan;
    if (fark?.length && fark.every((f) => f.once != null && f.once === f.sonra)) hata(409, `Kayıt zaten böyle: ${fark.map((f) => `${f.alan} ${f.sonra}`).join(', ')}. Değişiklik yapılmadı.`);
    const onayKimligi = randomUUID();
    const bitis = olusturma + ONAY_SURESI;
    onaylar.set(onayKimligi, {
      kullanici, kotaKullanicisi, rol: baglam.user.rol, yetkiSurumu: baglam.user.yetki_surumu,
      ad, kaynak, izinSurumu: izinleriOku(baglam.user.sube_id).surum, girdi: structuredClone(girdi), plan: planImzasi(plan), geriNo, gun,
      bitis, durum: 'onay bekliyor'
    });
    return structuredClone({ onayGerekli: true, onayKimligi, ozet: arac.baslik, bitis, hedef, fark: gunuYaz(ad, borcuYaz(fark), gun), once, sonra,
      ...(plan.uyari && { uyari: plan.uyari }), ...(plan.uyarilar?.length && { uyarilar: plan.uyarilar }) });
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

  const bekleyenler = (baglam) => [...onaylar.values()].filter((o) => o.kullanici === sahip(baglam) && o.durum === 'onay bekliyor');
  // "Vazgeçtim": kullanıcının bekleyen bütün kartları kapanır. Yeni değişiklik cümlesinde yalnız yeni kartlar (haric) açık kalır.
  function hepsindenVazgec(baglam, haric = []) {
    const yeni = new Set(haric.map((kimlik) => onaylar.get(kimlik)));
    const acik = bekleyenler(baglam).filter((o) => !yeni.has(o));
    for (const onay of acik) sonlandir(onay, 'reddedildi');
    return acik.length;
  }

  function yenidenOku(baglam, onay, arac) {
    girdiDogrula(arac.girdi, onay.girdi);
    kisiselAlanlariDogrula(arac, onay.girdi);
    try {
      return arac.onizle({ ...baglam, geriNo: onay.geriNo }, onay.girdi);
    } catch (err) {
      // Dönem kilidi gibi gerçek neden kullanıcıya söylenir; öbür durumlarda kayıt önizlemeden sonra değişmiştir
      if ([400, 404, 409].includes(err.status)) hata(409, KILIT.test(err.message) ? err.message : DEGISIKLIK);
      throw err;
    }
  }

  function onaylariUygula(baglam, islemler, otomatik = false) {
    const hazirlanan = islemler.map(([kimlik, onay]) => ({ kimlik, onay }));
    hazirlanan.sort((a, b) => Number(a.onay.ad === 'fatura.onaylandi-yap') - Number(b.onay.ad === 'fatura.onaylandi-yap'));
    try {
      const sonuclar = islemde(() => {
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
        if (hazirlanan.some(({ onay }) => gunuGecti(onay))) hata(409, GUN_DEGISTI);
        for (const islem of hazirlanan) {
          const { onay, arac } = islem;
          islem.plan = yenidenOku(baglam, onay, arac);
          if (planImzasi(islem.plan) !== onay.plan) hata(409, DEGISIKLIK);
        }
        return hazirlanan.map(({ kimlik, onay, arac, plan: ilkPlan }, sira) => {
          const plan = sira === 0 ? ilkPlan : yenidenOku(baglam, onay, arac);
          const { hedef, fark, once, sonra } = ilkPlan;
          if (!isDeepStrictEqual([plan.hedef, plan.fark, plan.once, plan.sonra], [hedef, fark, once, sonra])) hata(409, DEGISIKLIK);
          const sonuc = arac.calistir({ ...baglam, geriNo: onay.geriNo }, plan);
          const geri = onay.geriNo ? null : arac.geri?.(plan, sonuc) ?? null;
          const islemNo = onayiKaydet(baglam, arac, { ...plan, geri }, plan.id ?? sonuc?.id ?? sonuc?.ilac_id, otomatik);
          if (onay.geriNo && !db.prepare("UPDATE asistan_islemleri SET durum = 'geri_alindi' WHERE id = ? AND durum = 'yapildi'").run(onay.geriNo).changes) {
            hata(409, 'Bu işlem zaten geri alındı.');
          }
          return { onayKimligi: kimlik, ad: onay.ad, sonuc, sayfa: arac.sayfa, ...(geri && { islemNo }) };
        });
      });
      for (const { onay, arac } of hazirlanan) {
        sonlandir(onay, 'onaylandı');
        onay.ozet = arac.baslik;
      }
      return sonuclar;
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

  // Yöneticinin açtığı "Küçük düzeltmeleri sormadan yap": yalnız geri alınabilen, para ve stok dışı araçlar.
  // Çağıran yalnız kullanıcının kendi cümlesinden yerelde çözülen işlemi verir; hizmetin önerdiği işlem buraya gelmez.
  const sormadanYapilirMi = ({ user }, ad, kaynak) => kaynak.eris(user, ad).kucuk === true && yetkiOku(user.sube_id).mod === 'kucuk';
  function sormadanUygula(baglam, ad, girdi, kaynak = kayit) {
    if (!sormadanYapilirMi(baglam, ad, kaynak)) hata(403, 'Bu işlem onaysız yapılamaz.');
    const kart = calistir(baglam, ad, girdi, kaynak);
    // Olağan dışı bir değer ya da başka bir uyarı varsa kart gösterilir.
    if (kart.uyari || kart.uyarilar?.length) return kart;
    const [sonuc] = onaylariUygula(baglam, [[kart.onayKimligi, onayiBul(baglam, kart.onayKimligi)]], 'küçük düzeltme');
    return { ozet: kart.ozet, hedef: kart.hedef, fark: kart.fark, sayfa: sonuc.sayfa, islemNo: sonuc.islemNo };
  }

  // Tam yetki: hazırlanan kartlar kullanıcıya sorulmadan, aynı denetimlerden geçerek tek işlemde uygulanır.
  function tamYetkiyleUygula(baglam, kimlikler) {
    if (!tamYetkiliMi(baglam.user)) hata(403, 'Bu işlem onaysız yapılamaz.');
    return onaylariUygula(baglam, kimlikler.map((kimlik) => [kimlik, onayiBul(baglam, kimlik)]), 'tam yetki');
  }

  const islemSatiri = ({ id, arac, hedef, fark, geri, durum, otomatik, tarih, kullanici_id }) =>
    ({ id, arac, hedef, fark: fark ? JSON.parse(fark) : [], geriAlinabilir: Boolean(geri) && durum === 'yapildi', durum, otomatik: otomatik === 1, tarih, kullanici_id });
  // Yönetici şubesinin, diğerleri yalnız kendi yaptırdığı işleri görür ve geri alır.
  function sonIslemler({ user }, { gun, limit = 10 } = {}) {
    return db.prepare(`SELECT * FROM asistan_islemleri WHERE sube_id = ? AND (? = 1 OR kullanici_id = ?) AND durum = 'yapildi'
      AND (? IS NULL OR ${sqlYerelGun('tarih')} = ?) ORDER BY id DESC LIMIT ?`)
      .all(user.sube_id, user.rol === 'admin' ? 1 : 0, user.id, gun ?? null, gun ?? null, limit).map(islemSatiri);
  }

  // Sıradaki geri alma: geri almanın kendi kaydı atlanır. Son iş geri alınamıyorsa ondan önceki iş habersiz seçilmez, ayrıca döner.
  function siradakiGeriAlma({ user }) {
    const satirlar = db.prepare(`SELECT s.* FROM asistan_islemleri s WHERE s.sube_id = ? AND (? = 1 OR s.kullanici_id = ?) AND s.durum = 'yapildi'
      AND NOT (s.geri IS NULL AND EXISTS (SELECT 1 FROM asistan_islemleri o WHERE o.sube_id = s.sube_id AND o.id < s.id AND o.durum = 'geri_alindi' AND o.hedef = s.hedef AND json_extract(o.geri, '$.ad') = s.arac))
      ORDER BY s.id DESC LIMIT 50`).all(user.sube_id, user.rol === 'admin' ? 1 : 0, user.id).map(islemSatiri);
    return { son: satirlar[0], alinabilir: satirlar.find((s) => s.geriAlinabilir) };
  }

  // Ters işlem de aynı onay kartından geçer. Kayıttaki "yeni" değer hâlâ yerindeyse hazırlanır.
  function geriAl(baglam, islemNo, kaynak = kayit) {
    const { user } = baglam;
    const satir = db.prepare('SELECT * FROM asistan_islemleri WHERE id = ? AND sube_id = ?').get(islemNo, user.sube_id);
    if (!satir || (satir.kullanici_id !== user.id && user.rol !== 'admin')) hata(404, 'Geri alınacak işlem bulunamadı.');
    if (satir.durum !== 'yapildi') hata(409, 'Bu işlem zaten geri alındı.');
    if (!satir.geri) hata(409, 'Bu işlem asistandan geri alınamaz; ilgili ekrandan düzeltin.');
    // Aynı kaydın sonraki düzeltmesi dururken eskisi geri alınmaz; sıra söylenir.
    const sonraki = db.prepare("SELECT id FROM asistan_islemleri WHERE sube_id = ? AND arac = ? AND hedef = ? AND id > ? AND durum = 'yapildi' AND geri IS NOT NULL ORDER BY id DESC LIMIT 1")
      .get(user.sube_id, satir.arac, satir.hedef, satir.id);
    const SIRA = sonraki && `Bu kayıtta daha sonra yapılmış ${sonraki.id} numaralı işlem duruyor. Geri alma sondan başa doğru yapılır: önce “${sonraki.id} numaralı işlemi geri al” yazın.`;
    if (SIRA && satir.arac === 'stok.duzelt') hata(409, SIRA);
    const { ad, girdi, yeni } = JSON.parse(satir.geri);
    const yapilan = JSON.parse(satir.fark || '[]').map((y, i) => (yeni ? { alan: y.alan, sonra: yeni[i] } : y));
    const denetle = ({ fark = [] }) => {
      // Neden satırı kaydın alanı değildir; geri alınca başka bir neden yazılır.
      const ayni = yapilan.filter((y) => y.alan !== 'Neden').every((y) => fark.some((f) => f.alan === y.alan && f.once === y.sonra) || (y.sonra === '—' || y.once === y.sonra));
      if (!ayni) hata(409, SIRA ?? SONRADAN);
    };
    try {
      return { ...calistir(baglam, ad, girdi, kaynak, { geriNo: satir.id, denetle }), geriAlma: true };
    } catch (err) {
      if ([400, 404].includes(err.status)) hata(409, SIRA ?? SONRADAN);
      throw err;
    }
  }

  return { listele: kayit.listele, sinirla, calistir, onayla, vazgec, bekleyenler, hepsindenVazgec, grupOlustur, durumlar, sormadanYapilirMi, sormadanUygula, tamYetkiyleUygula, sonIslemler, siradakiGeriAlma, geriAl };
}

module.exports = { aracAkisiOlustur };

