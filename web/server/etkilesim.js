const { kuralUyarilari } = require('./hastaGuvenligi');
const { etkenAnahtari, etkenSesi, etkenleriAyir } = require('./etkenMadde');
const { db } = require('./db');

const SEVIYE_SIRASI = { ciddi: 0, orta: 1, hafif: 2 };

// Alerji notlarinda sinif adi gecebilir; sinifin etken maddelerine genisletilir
const ALERJI_SINIFLARI = {
  penisilin: ['amoksisilin', 'ampisilin', 'penisilin', 'benzilpenisilin'],
  nsaii: ['ibuprofen', 'diklofenak', 'naproksen', 'asetilsalisilik asit'],
  aspirin: ['asetilsalisilik asit'],
  sulfonamid: ['sulfametoksazol']
};

function normallestir(metin) {
  return String(metin || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/\s+/g, ' ')
    .trim();
}

function maddeleriAyir(etkenMadde) {
  return normallestir(etkenMadde)
    .split(/[,+;/]/)
    .map((m) => m.trim())
    .filter(Boolean);
}

function ciftAnahtari(a, b) {
  return a < b ? [a, b] : [b, a];
}

// urunler: [{ id, ad, etken_madde, kaynak }] — kaynak 'sepet' veya 'gecmis'
function etkilesimleriBul(urunler) {
  const kurallar = new Map();
  for (const k of db.prepare('SELECT * FROM etkilesimler').all()) {
    // Kural da urun gibi koke indirgenir; ayni koke dusen iki kuraldan agir olani gecerlidir
    const [a, b] = ciftAnahtari(etkenAnahtari(k.madde_a), etkenAnahtari(k.madde_b));
    if (!a || !b) continue;
    const onceki = kurallar.get(`${a}|${b}`);
    if (!onceki || SEVIYE_SIRASI[k.seviye] < SEVIYE_SIRASI[onceki.seviye]) kurallar.set(`${a}|${b}`, k);
  }

  const ogeler = [];
  for (const u of urunler) {
    for (const { ad, anahtar } of etkenleriAyir(u.etken_madde)) ogeler.push({ ...u, madde: ad, kok: anahtar });
  }

  const etkilesimler = [];
  const mukerrer = [];
  const gorulen = new Set();
  for (let i = 0; i < ogeler.length; i++) {
    for (let j = i + 1; j < ogeler.length; j++) {
      const x = ogeler[i];
      const y = ogeler[j];
      if (x.id === y.id) continue;
      // Gecmis alimlarin kendi aralarindaki etkilesimler bu satisin konusu degil
      if (x.kaynak === 'gecmis' && y.kaynak === 'gecmis') continue;

      if (x.kok === y.kok) {
        const anahtar = `m|${x.kok}|${[x.id, y.id].sort().join('-')}`;
        if (!gorulen.has(anahtar)) {
          gorulen.add(anahtar);
          mukerrer.push({ madde: x.madde, urun_a: x.ad, urun_b: y.ad, kaynak: x.kaynak === 'gecmis' || y.kaynak === 'gecmis' ? 'gecmis' : 'sepet' });
        }
        // Ayni maddenin iki tuzu icin yazilmis kural da kaybolmasin
        if (x.madde === y.madde) continue;
      }
      const [a, b] = ciftAnahtari(x.kok, y.kok);
      const kural = kurallar.get(`${a}|${b}`);
      if (!kural) continue;
      const anahtar = `e|${a}|${b}|${[x.id, y.id].sort().join('-')}`;
      if (gorulen.has(anahtar)) continue;
      gorulen.add(anahtar);
      etkilesimler.push({
        seviye: kural.seviye,
        madde_a: x.madde,
        madde_b: y.madde,
        urun_a: x.ad,
        urun_b: y.ad,
        aciklama: kural.aciklama,
        kaynak: x.kaynak === 'gecmis' || y.kaynak === 'gecmis' ? 'gecmis' : 'sepet'
      });
    }
  }
  etkilesimler.sort((p, q) => SEVIYE_SIRASI[p.seviye] - SEVIYE_SIRASI[q.seviye]);
  return { etkilesimler, mukerrer };
}

// Nottaki 1-4 sozcukluk parcalar; en kisasi once gelir ki uyarida musterinin notunda yazan sozcuk gorunsun
function notParcalari(not) {
  const sozcukler = not.match(/[\p{L}\p{M}\d]+/gu) || [];
  const parcalar = [];
  for (let n = 1; n <= 4; n++) {
    for (let i = 0; i + n <= sozcukler.length; i++) {
      const metin = sozcukler.slice(i, i + n).join(' ');
      parcalar.push({ metin, ses: etkenSesi(metin) });
    }
  }
  return parcalar;
}
// Ek almis sozcuk de tutar ("diklofenaka"); cok kisa kokler yalniz tam sozcukle eslesir
const nottaBul = (parcalar, kok) => (parcalar.find((p) => p.ses === kok || (kok.length >= 5 && p.ses.startsWith(kok))) || {}).metin;
const SINIFLAR = Object.entries(ALERJI_SINIFLARI).map(([sinif, maddeler]) => ({ sinif, ses: etkenSesi(sinif), kokler: maddeler.map((m) => etkenAnahtari(m).split(' ')) }));

// Musterinin saglik notunda urunun etken maddesi veya alerji sinifi geciyor mu?
function alerjiKontrol(saglikNotu, urunler) {
  const not = normallestir(saglikNotu);
  if (!not) return [];
  const parcalar = notParcalari(not);
  const uyarilar = [];
  for (const u of urunler) {
    for (const { ad: madde, anahtar: kok } of etkenleriAyir(u.etken_madde)) {
      let eslesen = not.includes(madde) ? madde : nottaBul(parcalar, kok);
      if (!eslesen) {
        const sozcukler = kok.split(' ');
        for (const s of SINIFLAR) {
          // Tuzu ayrica yazilan sinif uyesi de tutar: "benzatin benzilpenisilin"
          if (!s.kokler.some((k) => k.every((x) => sozcukler.includes(x)))) continue;
          eslesen = not.includes(s.sinif) ? s.sinif : nottaBul(parcalar, s.ses);
          if (eslesen) break;
        }
      }
      if (eslesen) uyarilar.push({ urun: u.ad, madde, eslesen });
    }
  }
  return uyarilar;
}

function yasHesapla(dogumTarihi, bugun = new Date()) {
  if (!dogumTarihi) return null;
  const d = new Date(dogumTarihi + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return null;
  let yas = bugun.getFullYear() - d.getFullYear();
  const ayFarki = bugun.getMonth() - d.getMonth();
  if (ayFarki < 0 || (ayFarki === 0 && bugun.getDate() < d.getDate())) yas -= 1;
  return yas;
}

const YASLI_ESIGI = 65;
// Musterinin gebelik/emzirme durumu ve yasina gore sepetteki urunler icin uyarilar.
// urunler: [{ ad, gebelik_uyari, min_yas, yasli_uyari, atc_kodu, etken_madde }]; musteri.kilo: son kilo olcumu
function hastaUyarilari(musteri, urunler, bugun = new Date()) {
  if (!musteri) return [];
  const yas = yasHesapla(musteri.dogum_tarihi, bugun);
  const durumAdi = { gebe: 'gebe', emziren: 'emziren' }[musteri.gebelik_durumu];
  const uyarilar = [];
  for (const u of urunler) {
    if (durumAdi && u.gebelik_uyari) {
      uyarilar.push({
        tur: 'gebelik',
        seviye: u.gebelik_uyari === 'kontrendike' ? 'ciddi' : 'orta',
        urun: u.ad,
        mesaj: u.gebelik_uyari === 'kontrendike'
          ? `Müşteri ${durumAdi}; bu ürün gebelik/emzirme döneminde kontrendike.`
          : `Müşteri ${durumAdi}; bu ürün gebelik/emzirme döneminde dikkatle kullanılmalı.`
      });
    }
    if (yas !== null && u.min_yas && yas < u.min_yas) {
      uyarilar.push({ tur: 'yas', seviye: 'ciddi', urun: u.ad, mesaj: `Müşteri ${yas} yaşında; ürün ${u.min_yas} yaş altı için önerilmez.` });
    }
    if (yas !== null && yas >= YASLI_ESIGI && u.yasli_uyari) {
      uyarilar.push({ tur: 'yasli', seviye: 'orta', urun: u.ad, mesaj: `Müşteri ${yas} yaşında; ürün ileri yaşta dikkat gerektirir (doz/yan etki).` });
    }
    // Elle bayrak girilmemisse etken madde / ATC sinifina gore hazir kurallar
    uyarilar.push(...kuralUyarilari({ yas, durum: durumAdi || null, kilo: musteri.kilo || null }, u, YASLI_ESIGI));
  }
  return uyarilar.sort((a, b) => SEVIYE_SIRASI[a.seviye] - SEVIYE_SIRASI[b.seviye]);
}

module.exports = { etkilesimleriBul, alerjiKontrol, hastaUyarilari, yasHesapla, maddeleriAyir, ciftAnahtari, normallestir };
