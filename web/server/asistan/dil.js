// Serbest yazılmış cümleden dönem, tutar, kişi ve firma çıkaran ortak işlevler. Metin bu bilgisayardan çıkmaz.
const { db } = require('../db');
const { yerelGun, gecerliGun } = require('../zaman');

const AYLAR = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik'];
const AYLAR_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const GUNLER = ['pazar', 'pazartesi', 'sali', 'carsamba', 'persembe', 'cuma', 'cumartesi'];
const SAYILAR = { bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10, onbes: 15, yirmi: 20, otuz: 30 };

// Türkçe harfsiz ve küçük; uzunluk korunur, böylece bulunan yer asıl metinden de kesilebilir.
const duz = (s) => [...String(s)].map((h) => {
  const k = h.toLocaleLowerCase('tr-TR').normalize('NFD').replace(/\p{M}/gu, '').replace('ı', 'i');
  return k.length === h.length ? k : h.length === 1 ? (k[0] ?? h) : h;
}).join('');
// "Parol'ün" -> "Parolün": kesme işareti kelimeyi bölmez.
const kesmesiz = (s) => String(s).normalize('NFC').replace(/(?<=[\p{L}\d])['’`´](?=\p{L})/gu, '').replace(/\s+/g, ' ').trim();

// "1.250" bin iki yüz elli, "45,5" kırk beş buçuk, "1.250,75" ikisi birden.
function paraCoz(metin) {
  const s = String(metin).trim();
  if (/^-?\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
  if (/^-?\d+(?:[.,]\d{1,2})?$/.test(s)) return Number(s.replace(',', '.'));
  return NaN;
}

const gunEkle = (gun, n) => new Date(Date.parse(gun + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const ayGunu = (yil, ay, gun) => new Date(Date.UTC(yil, ay, gun)).toISOString().slice(0, 10);
const haftaGunu = (gun) => new Date(gun + 'T00:00:00Z').getUTCDay();
const trGun = (g) => g.split('-').reverse().join('.');

const AY = `(${AYLAR.join('|')})`;
const SAYI = `(\\d{1,4}|${Object.keys(SAYILAR).join('|')})`;
const sayiOku = (s) => SAYILAR[s] ?? Number(s);
const GUN_ADI = '(pazartesi|pazar|sali|carsamba|persembe|cumartesi|cuma)';
const EK = '(?:[a-z]{0,6})';

// Dönüş: { baslangic, bitis, etiket, ileri?, kalan } ya da null. kalan: dönem sözleri çıkarılmış düz metin.
function donemCoz(metin) {
  const d = duz(kesmesiz(metin));
  const n = yerelGun();
  const [yil, ay] = n.split('-').map(Number);
  const hafta = gunEkle(n, -((haftaGunu(n) + 6) % 7));
  const ayAraligi = (y, a, etiket) => ({ baslangic: ayGunu(y, a, 1), bitis: ayGunu(y, a + 1, 0), etiket });
  const tek = (gun, etiket) => ({ baslangic: gun, bitis: gun, etiket });
  const kurallar = [
    [`(?:onumuzdeki|gelecek|ileriki) ${SAYI} (gun|hafta|ay|yil)${EK}|${SAYI} (gun|hafta|ay|yil)${EK} (?:icinde|sonrasina kadar)`, ([, a, b, c, e]) => {
      const adet = sayiOku(a ?? c) * { gun: 1, hafta: 7, ay: 30, yil: 365 }[b ?? e];
      return { baslangic: n, bitis: gunEkle(n, adet), etiket: `Önümüzdeki ${adet} gün`, ileri: adet };
    }],
    ['(?:onumuzdeki|gelecek) (?:hafta|7 gun)(?!\\s*sonu)', () => ({ baslangic: gunEkle(hafta, 7), bitis: gunEkle(hafta, 13), etiket: 'Gelecek hafta', ileri: 7 })],
    ['(?:onumuzdeki|gelecek) ay', () => ({ ...ayAraligi(yil, ay, 'Gelecek ay'), ileri: 60 })],
    [`(?:gecen|onceki) (?:sene|yil)${EK} ${AY}${EK}|${AY}${EK} (?:gecen|onceki) (?:sene|yil)`, ([, a, b]) => {
      const i = AYLAR.indexOf(a ?? b);
      return ayAraligi(yil - 1, i, `${AYLAR_TR[i]} ${yil - 1}`);
    }],
    [`${AY}${EK} (20\\d\\d)|(20\\d\\d) ${AY}${EK}`, ([, a, y1, y2, b]) => {
      const i = AYLAR.indexOf(a ?? b);
      return ayAraligi(Number(y1 ?? y2), i, `${AYLAR_TR[i]} ${y1 ?? y2}`);
    }],
    ['(?:gecen|onceki) (?:sene|yil)[a-z]{0,4}', () => ({ baslangic: `${yil - 1}-01-01`, bitis: `${yil - 1}-12-31`, etiket: String(yil - 1) })],
    ['bu (?:sene|yil)[a-z]{0,4}', () => ({ baslangic: `${yil}-01-01`, bitis: n, etiket: String(yil) })],
    ['evvelsi gun|evvelki gun|onceki gun|dunden onceki gun', () => tek(gunEkle(n, -2), 'Önceki gün')],
    ['bugun[a-z]{0,3}|bu gun(?:ku|un)?', () => tek(n, 'Bugün')],
    ['dun(?:ku|un|den|e)?', () => tek(gunEkle(n, -1), 'Dün')],
    ['yarin(?:ki)?', () => ({ ...tek(gunEkle(n, 1), 'Yarın'), ileri: 1 })],
    ['bu hafta(?:ki|nin)?', () => ({ baslangic: hafta, bitis: n, etiket: 'Bu hafta', haftaSonu: gunEkle(hafta, 6) })],
    ['(?:gecen|onceki) hafta(?:ki|nin)?', () => ({ baslangic: gunEkle(hafta, -7), bitis: gunEkle(hafta, -1), etiket: 'Geçen hafta' })],
    ['bu ay(?:ki|in)?', () => ({ ...ayAraligi(yil, ay - 1, 'Bu ay'), bitis: n })],
    ['(?:gecen|onceki) ay(?:ki|in)?', () => ayAraligi(yil, ay - 2, 'Geçen ay')],
    [`(?:son|gecen) ${SAYI} (gun|hafta|ay|yil)${EK}`, ([, a, b]) => {
      const adet = sayiOku(a) * { gun: 1, hafta: 7, ay: 30, yil: 365 }[b];
      return { baslangic: gunEkle(n, 1 - adet), bitis: n, etiket: `Son ${adet} gün` };
    }],
    [`(\\d{1,2}) ${AY}${EK}`, ([, g, a]) => {
      const i = AYLAR.indexOf(a);
      const gun = [yil, yil - 1].map((y) => ayGunu(y, i, Number(g))).find((x) => x <= n);
      return Number(g) >= 1 && Number(gun.slice(8)) === Number(g) ? tek(gun, `${g} ${AYLAR_TR[i]}`) : null;
    }],
    [`${AY}(?:ta|te|da|de|in|un|taki|teki|daki|deki|ayi|ayinda)?(?: ayi(?:nda|nin)?)?`, ([, a]) => {
      const i = AYLAR.indexOf(a);
      const y = i <= ay - 1 ? yil : yil - 1;
      const aralik = ayAraligi(y, i, `${AYLAR_TR[i]} ${y}`);
      return { ...aralik, bitis: aralik.bitis > n ? n : aralik.bitis };
    }],
  ];
  for (const [desen, kur] of kurallar) {
    const m = new RegExp(`(?<![a-z0-9])(?:${desen})(?![a-z0-9])`).exec(d);
    const sonuc = m && kur(m);
    if (sonuc) return { ...sonuc, kalan: (d.slice(0, m.index) + ' ' + d.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim() };
  }
  return null;
}

// Yazma cümlesindeki tek gün: "15 ocağa", "pazara", "yarına", "15.01.2027". ileri: geçmişte kalan tarih gelecek yıla alınır.
function gunCoz(metin, { ileri = false } = {}) {
  const d = duz(kesmesiz(metin));
  const n = yerelGun();
  const yil = Number(n.slice(0, 4));
  const tam = /(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](20\d\d)(?!\d)/.exec(d);
  const iso = /(?<!\d)(20\d\d-\d{2}-\d{2})(?!\d)/.exec(d)?.[1] ?? (tam && `${tam[3]}-${tam[2].padStart(2, '0')}-${tam[1].padStart(2, '0')}`);
  if (iso) return gecerliGun(iso) ? iso : null;
  const ayAdi = new RegExp(`(?<!\\d)(\\d{1,2}) (${AYLAR.map((a) => a.replace(/k$/, '[kg]')).join('|')})[a-z]{0,6}(?: (20\\d\\d))?`).exec(d);
  if (ayAdi) {
    const i = AYLAR.indexOf(ayAdi[2].replace(/g$/, 'k'));
    const kur = (y) => ayGunu(y, i, Number(ayAdi[1]));
    let gun = kur(ayAdi[3] ? Number(ayAdi[3]) : yil);
    if (!ayAdi[3] && ileri && gun < n) gun = kur(yil + 1);
    if (!ayAdi[3] && !ileri && gun > n) gun = kur(yil - 1);
    return Number(gun.slice(8)) === Number(ayAdi[1]) ? gun : null;
  }
  if (/\bevvelsi gun|\bonceki gun/.test(d)) return gunEkle(n, -2);
  if (/\bbugun/.test(d)) return n;
  if (/\bdun(?:ku|e)?\b/.test(d)) return gunEkle(n, -1);
  if (/\byarin/.test(d)) return gunEkle(n, 1);
  const ad = new RegExp(`(?<![a-z])${GUN_ADI}(?:y?[ai]|n[ai]|nin|ya|gunu(?:ne)?)?(?![a-z])`).exec(d);
  if (ad) {
    const fark = (GUNLER.indexOf(ad[1]) - haftaGunu(n) + 7) % 7;
    return gunEkle(n, ileri ? fark : fark ? fark - 7 : 0);
  }
  return null;
}

// Son kelimeye gelebilen ekler: "demirin", "yılmaza", "yılmazdan", "ayşenin", "selçuğa"
const KISI_EKI = '(?:y?[iu]|n?[iu]n|s?[iu]n[ae]|y?[ae]|n?[dt][ae]n?|y?l[ae]|l[ae]r[a-z]{0,6}|gil[a-z]{0,6}|ki)?';
const kelimeAyir = (metin) => [...duz(metin).matchAll(/[a-z0-9]+/g)].map((m) => ({ k: m[0], bas: m.index, son: m.index + m[0].length }));
const adKelimeleri = (ad) => duz(String(ad).normalize('NFC')).match(/[a-z]+/g) ?? [];
const ekli = (kelime, ad) => kelime.startsWith(ad) && new RegExp(`^${KISI_EKI}$`).test(kelime.slice(ad.length));

// İlk kelimeye göre dizin; uzun ad önce denenir. Çok sayıda metin taranırken bir kez kurulur.
function adDizini(kayitlar) {
  const ilkler = new Map();
  for (const kayit of kayitlar) {
    const k = adKelimeleri(kayit.ad);
    if (k.length < 2 || k.join('').length < 5) continue;
    if (!ilkler.has(k[0])) ilkler.set(k[0], []);
    ilkler.get(k[0]).push({ ...kayit, k });
  }
  for (const liste of ilkler.values()) liste.sort((a, b) => b.k.length - a.k.length);
  return ilkler;
}

// Adı metinde baştan sona geçen kayıtları yerleriyle bulur.
function adlariBul(metin, ilkler) {
  const kelimeler = kelimeAyir(metin);
  const bulunan = [];
  for (let i = 0; i < kelimeler.length; i++) {
    const uygun = (ilkler.get(kelimeler[i].k) ?? []).filter(({ k }) => k.every((ad, j) => {
      const kelime = kelimeler[i + j]?.k;
      return kelime && (j === k.length - 1 ? ekli(kelime, ad) : kelime === ad);
    }));
    if (!uygun.length) continue;
    const uzun = uygun.filter((u) => u.k.length === uygun[0].k.length);
    const son = kelimeler[i + uygun[0].k.length - 1];
    bulunan.push({ kayitlar: uzun, bas: kelimeler[i].bas, son: son.bas + uzun[0].k.at(-1).length, ekSonu: son.son });
    i += uygun[0].k.length - 1;
  }
  return bulunan;
}

const musteriler = () => db.prepare("SELECT id, ad_soyad AS ad FROM musteriler WHERE anonimlestirme_tarihi IS NULL AND ad_soyad <> ''").all();

// Dönüş: { tam: [{ id, ad }...], adaylar: [...] }. adaylar: yalnız adı ya da soyadı yazılmış, seçtirilecek kişiler.
function kisiBul(metin) {
  const hepsi = musteriler();
  const bulunan = adlariBul(metin, adDizini(hepsi));
  if (bulunan.length) {
    return bulunan.every((b) => b.kayitlar.length === 1) ? { tam: bulunan.map((b) => b.kayitlar[0]), adaylar: [], bulunan }
      : { tam: [], adaylar: bulunan.flatMap((b) => b.kayitlar), bulunan };
  }
  const kelimeler = kelimeAyir(metin).filter(({ k }) => k.length >= 3);
  const adaylar = hepsi.filter(({ ad }) => adKelimeleri(ad).slice(0, 4).some((a) => a.length >= 3 && kelimeler.some(({ k }) => ekli(k, a))));
  return { tam: [], adaylar, bulunan };
}

// Firma adının ilk kelimesi yeter: "selçuktan", "selcuga". Yumuşayan son harf (k/ğ) de kabul edilir.
function firmaBul(metin) {
  const kelimeler = kelimeAyir(metin).filter(({ k }) => k.length >= 4);
  const uyan = (ad) => kelimeler.find(({ k }) => ekli(k, ad) || (/[kp]$/.test(ad) && ekli(k, ad.slice(0, -1) + { k: 'g', p: 'b' }[ad.at(-1)])));
  return db.prepare('SELECT id, firma_adi AS ad, telefon, yetkili FROM tedarikciler').all().flatMap((t) => {
    const [ilk = ''] = adKelimeleri(t.ad);
    const kelime = ilk.length >= 4 && uyan(ilk);
    return kelime ? [{ ...t, kelime }] : [];
  });
}

module.exports = { AYLAR, AYLAR_TR, duz, kesmesiz, paraCoz, donemCoz, gunCoz, gunEkle, trGun, adDizini, adlariBul, adKelimeleri, kelimeAyir, kisiBul, firmaBul, sayiOku, SAYI, musteriler };
