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

// Yumuşayan son harf de tanınır: "aralığa", "ocağın".
const AY_ADI = AYLAR.map((a) => a.replace(/k$/, '[kg]')).join('|');
const AY = `(${AY_ADI})`;
const ayNo = (soz) => AYLAR.indexOf(soz.replace(/g$/, 'k'));
const SAYI = `(\\d{1,4}|${Object.keys(SAYILAR).join('|')})`;
const sayiOku = (s) => SAYILAR[s] ?? Number(s);
const GUN_ADI = '(pazartesi|pazar|sali|carsamba|persembe|cumartesi|cuma)';
const EK = '(?:[a-z]{0,6})';

const TARIH = `\\d{1,2}[./-]\\d{1,2}[./-]20\\d\\d|20\\d\\d-\\d\\d-\\d\\d|\\d{1,2} (?:${AY_ADI})[a-z]{0,6}(?: 20\\d\\d)?`;
const ARASI = '(?: ?(?:arasi[a-z]{0,8}|kadar[a-z]{0,3}))?';
const BERI = '(?:beri|bu yana|itibaren|sonra(?:ki|si)?|bu ?gune(?: (?:kadar|dek))?)';
// Yıl yazılmadan ters sırada söylenen uçlar ("15 aralık – 4 aralık"): yıl sonunu aşan aralık ("20 aralık – 5 ocak") daha kısaysa sıra doğrudur.
const tersMi = ([a1, g1], [a2, g2]) => { const fark = (a1 - a2) * 30.5 + g1 - g2; return fark > 0 && fark < 183; };

// Dönüş: { baslangic, bitis, etiket, ileri?, kalan } ya da null. kalan: dönem sözleri çıkarılmış düz metin.
function donemCoz(metin) {
  const d = duz(kesmesiz(metin)).replace(/\bgectigimiz\b/g, 'gecen');
  if (gecersizTarih(metin)) return null;
  const n = yerelGun();
  const [yil, ay] = n.split('-').map(Number);
  const hafta = gunEkle(n, -((haftaGunu(n) + 6) % 7));
  const ayAraligi = (y, a, etiket) => ({ baslangic: ayGunu(y, a, 1), bitis: ayGunu(y, a + 1, 0), etiket });
  const tek = (gun, etiket) => ({ baslangic: gun, bitis: gun, etiket });
  const yazili = (a, b) => ({ baslangic: a, bitis: b > n ? n : b, etiket: `${trGun(a)} – ${trGun(b > n ? n : b)}`, yazili: true });
  // Yılı yazılmayan tarih bugünden önceki en yakın gündür; yıl uçlardan birinde yazılıysa öteki de ondan bulunur.
  const iki = (a, b) => {
    const [y1, y2] = [a, b].map((t) => /20\d\d/.exec(t)?.[0]);
    const [u1, u2] = [a, b].map((t) => { const g = new RegExp(`(\\d{1,2}) ${AY}`).exec(t); return g && [ayNo(g[2]), Number(g[1])]; });
    if (!(y1 && y2) && u1 && u2 && tersMi(u1, u2)) return iki(...[b, a].map((t) => `${t.replace(/ ?20\d\d/, '')} ${y1 ?? y2 ?? ''}`.trim()));
    let bas = gunCoz(y1 || !y2 ? a : `${a} ${y2}`);
    if (!bas) return null;
    let son = gunCoz(y2 ? b : `${b} ${bas.slice(0, 4)}`);
    if (son && son < bas && !(y1 && y2)) [bas, son] = y1 || !y2 ? [bas, gunCoz(`${b} ${Number(bas.slice(0, 4)) + 1}`)] : [gunCoz(`${a} ${Number(y2) - 1}`), son];
    if (!bas || !son || bas > n) return null;
    return bas <= son ? yazili(bas, son) : yazili(son, bas);
  };
  const oGun = (gun) => gun && gun <= n && { ...tek(gun, trGun(gun)), yazili: true };
  const kurallar = [
    [`(${TARIH}) ?(?:ile|ve|-|–)? ?(${TARIH})${ARASI}`, ([, a, b]) => iki(a, b)],
    [`(\\d{1,2})(?: ?(?:-|–) ?|[a-z]{0,5} (?:ile |ve )?)(\\d{1,2}) ${AY}[a-z]{0,6}(?: (20\\d\\d))?${ARASI}`, ([soz, a, b, c, y = '']) => (/-|–|arasi|kadar| ile |(?:den|dan|ten|tan) /.test(soz) ? iki(`${a} ${c} ${y}`.trim(), `${b} ${c} ${y}`.trim()) : null)],
    [`${AY}[iu]n (\\d{1,2})[a-z]{0,5} (?:ile |ve )?(\\d{1,2})[a-z]{0,5}${ARASI}`, ([, c, a, b]) => iki(`${a} ${c}`, `${b} ${c}`)],
    [`${AY}[a-z]{0,6}(?: (20\\d\\d))? ?(?:ile |ve |-|–)? ?${AY}[a-z]{0,6}(?: (20\\d\\d))?${ARASI}`, ([soz, a, y1, b, y2]) => {
      let [i, j] = [ayNo(a), ayNo(b)];
      if (!/-|–|arasi|kadar|[dt]an /.test(soz) && !(/ ve /.test(soz) && Math.abs(i - j) === 1)) return null;
      if (!(y1 && y2) && tersMi([i, 1], [j, 1])) [i, j] = [j, i];
      const son = Number(y2 ?? (y1 ? Number(y1) + (j < i) : j <= ay - 1 ? yil : yil - 1));
      const bas = Number(y1 ?? (j < i ? son - 1 : son));
      return bas * 12 + i <= son * 12 + j && ayGunu(bas, i, 1) <= n ? yazili(ayGunu(bas, i, 1), ayGunu(son, j + 1, 0)) : null;
    }],
    [`(${TARIH}) ${BERI}`, ([, a]) => { const g = gunCoz(a); return g && g <= n ? yazili(g, n) : null; }],
    [`${AY}[dt][ae]n ${BERI}`, ([, a]) => { const i = ayNo(a); return yazili(ayGunu(i <= ay - 1 ? yil : yil - 1, i, 1), n); }],
    [`(?:yil|sene) ?basi(?:ndan)? ${BERI}|(?:yil|sene)nin basi(?:ndan)? ${BERI}`, () => yazili(`${yil}-01-01`, n)],
    [`ay ?basi(?:ndan)? ${BERI}|ayin basi(?:ndan)? ${BERI}`, () => ({ ...ayAraligi(yil, ay - 1, 'Bu ay'), bitis: n })],
    ['(?:gecen|onceki) (?:sene|yil)[a-z]{0,4} (?:bugun|bu gun)[a-z]{0,3}|(?:bir|1) (?:sene|yil) once(?:ki)? (?:bugun|bu gun)[a-z]{0,3}', () => oGun(ayGunu(yil - 1, ay - 1, Number(n.slice(8))))],
    [`(?:gecen|onceki) (?:sene|yil)[a-z]{0,4} (\\d{1,2}) ${AY}[a-z]{0,6}`, ([, g, a]) => oGun(gunCoz(`${g} ${a} ${yil - 1}`))],
    [`(\\d{1,2}[./-]\\d{1,2}[./-]20\\d\\d|20\\d\\d-\\d\\d-\\d\\d|\\d{1,2} (?:${AY_ADI})[a-z]{0,6} 20\\d\\d)[a-z]{0,5}`, ([, a]) => oGun(gunCoz(a))],
    [`(?:gecen|onceki) ${GUN_ADI}(?:[a-z]{0,4})(?: gun[a-z]{0,4})?`, ([, g]) => oGun(gunEkle(n, -(((haftaGunu(n) - GUNLER.indexOf(g) + 6) % 7) + 1)))],
    [`(?:onumuzdeki|gelecek|ileriki) ${SAYI} (gun|hafta|ay|yil)${EK}|${SAYI} (gun|hafta|ay|yil)${EK} (?:icinde|sonrasina kadar)`, ([, a, b, c, e]) => {
      const adet = sayiOku(a ?? c) * { gun: 1, hafta: 7, ay: 30, yil: 365 }[b ?? e];
      return { baslangic: n, bitis: gunEkle(n, adet), etiket: `Önümüzdeki ${adet} gün`, ileri: adet };
    }],
    ['(?:onumuzdeki|gelecek) (?:hafta|7 gun)(?!\\s*sonu)', () => ({ baslangic: gunEkle(hafta, 7), bitis: gunEkle(hafta, 13), etiket: 'Gelecek hafta', ileri: 7 })],
    ['(?:onumuzdeki|gelecek) ay', () => ({ ...ayAraligi(yil, ay, 'Gelecek ay'), ileri: 60 })],
    [`(?:gecen|onceki) (?:sene|yil)${EK} ${AY}${EK}|${AY}${EK} (?:gecen|onceki) (?:sene|yil)`, ([, a, b]) => {
      const i = ayNo(a ?? b);
      return ayAraligi(yil - 1, i, `${AYLAR_TR[i]} ${yil - 1}`);
    }],
    [`${AY}${EK} (20\\d\\d)|(20\\d\\d) ${AY}${EK}`, ([, a, y1, y2, b]) => {
      const i = ayNo(a ?? b);
      return ayAraligi(Number(y1 ?? y2), i, `${AYLAR_TR[i]} ${y1 ?? y2}`);
    }],
    ['(20\\d\\d)(?: ?(?:yil|sene)[a-z]{0,6}|[a-z]{0,3})?(?= (?:ciro|sati|sat|gider|masraf|kar|rapor|ne kadar|toplam|kac|en cok|alis)|$)', ([soz, y]) => (Number(y) > yil || (soz === y && d !== y && d.endsWith(y)) ? null
      : { baslangic: `${y}-01-01`, bitis: Number(y) === yil ? n : `${y}-12-31`, etiket: y })],
    ['(?:gecen|onceki) (?:sene|yil)[a-z]{0,4}', () => ({ baslangic: `${yil - 1}-01-01`, bitis: `${yil - 1}-12-31`, etiket: String(yil - 1) })],
    ['bu (?:sene|yil)[a-z]{0,4}', () => ({ baslangic: `${yil}-01-01`, bitis: n, etiket: String(yil) })],
    ['dunden onceki gun|evvelsi gun|evvelki gun|onceki gun', () => ({ ...tek(gunEkle(n, -2), 'Önceki gün'), yazili: true })],
    ['bugun[a-z]{0,3}|bu gun(?:ku|un)?', () => tek(n, 'Bugün')],
    ['dun(?:ku|un|den|e)?', () => tek(gunEkle(n, -1), 'Dün')],
    ['yarin(?:ki)?', () => ({ ...tek(gunEkle(n, 1), 'Yarın'), ileri: 1 })],
    ['bu hafta(?:ki|nin)?', () => ({ baslangic: hafta, bitis: n, etiket: 'Bu hafta', haftaSonu: gunEkle(hafta, 6) })],
    ['(?:gecen|onceki) hafta(?:ki|nin)?', () => ({ baslangic: gunEkle(hafta, -7), bitis: gunEkle(hafta, -1), etiket: 'Geçen hafta' })],
    ['bu ay(?:ki|in)?', () => ({ ...ayAraligi(yil, ay - 1, 'Bu ay'), bitis: n })],
    ['(?:gecen|onceki) ay(?:ki|in)?', () => ayAraligi(yil, ay - 2, 'Geçen ay')],
    ['son ay(?:ki|in)?', () => ({ ...ayAraligi(yil, ay - 1, 'Bu ay'), bitis: n })],
    ['son hafta(?:ki|nin)?', () => ({ baslangic: gunEkle(n, -6), bitis: n, etiket: 'Son 7 gün' })],
    [`(?:son|gecen) ${SAYI} (gun|hafta|ay|yil)${EK}`, ([, a, b]) => {
      const adet = sayiOku(a) * { gun: 1, hafta: 7, ay: 30, yil: 365 }[b];
      return { baslangic: gunEkle(n, 1 - adet), bitis: n, etiket: `Son ${adet} gün` };
    }],
    [`(\\d{1,2}) ${AY}${EK}`, ([, g, a]) => {
      const i = ayNo(a);
      const gun = [yil, yil - 1].map((y) => ayGunu(y, i, Number(g))).find((x) => x <= n);
      return Number(g) >= 1 && Number(gun.slice(8)) === Number(g) ? tek(gun, `${g} ${AYLAR_TR[i]}`) : null;
    }],
    [`${AY}(?:ta|te|da|de|in|un|taki|teki|daki|deki|ayi|ayinda)?(?: ayi(?:nda(?:ki)?|nin)?)?`, ([, a]) => {
      const i = ayNo(a);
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
  // "3 gün önce", "ayın 25'i": yazma cümlesindeki gün sözleri okumada da geçerlidir.
  const [t, ...fazla] = tarihSozleri(d).filter((x) => x.gun && !x.ileri && !new RegExp(`^${GUN_ADI}`).test(x.soz));
  return t && !fazla.length ? { ...oGun(t.gun), kalan: (d.slice(0, t.bas) + ' ' + d.slice(t.son)).replace(/\s+/g, ' ').trim() } : null;
}

// Nöbet, hedef gibi geleceği de olan kayıtların dönemi: yılı yazılmayan ay ya da gün, bugüne en yakın olanıdır. yalnizIleri: geçmiş ay alınmaz.
function yakinDonem(metin, { yalnizIleri = false } = {}) {
  const donem = donemCoz(metin);
  if (!donem) return null;
  const d = duz(kesmesiz(metin));
  const n = yerelGun();
  if (donem.etiket === 'Bu ay') return { ...donem, bitis: ayGunu(Number(n.slice(0, 4)), Number(n.slice(5, 7)), 0) };
  if (donem.haftaSonu) return { ...donem, bitis: donem.haftaSonu };
  const g = new RegExp(`(?<![a-z0-9])(?:(\\d{1,2}) )?${AY}(?![a-z]*[a-z0-9]* ?20\\d\\d)`).exec(d);
  if (!g || donem.ileri || donem.yazili || /\b(?:gecen|onceki)\b/.test(d)) return donem;
  const [yil, ay] = n.split('-').map(Number);
  const i = ayNo(g[2]);
  const uzak = (y) => Math.abs((y - yil) * 12 + i - (ay - 1));
  const y = i >= ay - 1 ? (yalnizIleri || uzak(yil) <= uzak(yil - 1) ? yil : yil - 1) : yalnizIleri || uzak(yil + 1) <= uzak(yil) ? yil + 1 : yil;
  const gun = g[1] ? ayGunu(y, i, Number(g[1])) : null;
  if (gun && Number(gun.slice(8)) !== Number(g[1])) return donem;
  return { baslangic: gun ?? ayGunu(y, i, 1), bitis: gun ?? ayGunu(y, i + 1, 0), etiket: `${g[1] ? g[1] + ' ' : ''}${AYLAR_TR[i]} ${y}`, kalan: donem.kalan };
}

// Çizelge soruları ("salı günü nöbet kimde", "yılbaşında kim çalışıyor"): geçmiş denmedikçe yaklaşan gün sorulur.
function yaklasanDonem(metin) {
  const d = duz(kesmesiz(metin));
  const n = yerelGun();
  const [yil, ay, g] = n.split('-').map(Number);
  const hafta = gunEkle(n, -((haftaGunu(n) + 6) % 7));
  const gun = (t) => ({ baslangic: t, bitis: t, etiket: trGun(t) });
  if (/\byil ?basi (?:gece|aksam)/.test(d)) return gun(`${yil}-12-31`);
  if (/\byil ?basi|\byeni yil/.test(d)) return gun(ay === 1 && g === 1 ? n : `${yil + 1}-01-01`);
  if (/\bbu (?:gece|aksam)\b/.test(d)) return gun(n);
  if (/\b(?:gecen|gectigimiz|onceki|gelecek|onumuzdeki)\b/.test(d)) return yakinDonem(metin);
  if (/\bhafta ?sonu/.test(d)) return { baslangic: gunEkle(hafta, 5), bitis: gunEkle(hafta, 6), etiket: `${trGun(gunEkle(hafta, 5))} – ${trGun(gunEkle(hafta, 6))}` };
  if (/\bhafta(?:nin|lik)\b/.test(d)) return { baslangic: hafta, bitis: gunEkle(hafta, 6), etiket: 'Bu hafta' };
  if (new RegExp(`\\b\\d{1,2} (?:${AY_ADI})|20\\d\\d`).test(d)) return yakinDonem(metin);
  if (new RegExp(`(?<![a-z])${GUN_ADI}(?:y?[ai]|n[ai]|nin|ya)?(?![a-z])`).test(d)) return gun(gunCoz(metin, { ileri: true }));
  const [t] = tarihSozleri(metin).filter((x) => x.gun);
  return yakinDonem(metin) ?? (t ? gun(t.gun) : null);
}

// Yazma cümlesindeki tek gün: "15 ocağa", "pazara", "yarına", "15.01.2027". ileri: geçmişte kalan tarih gelecek yıla alınır.
function gunCoz(metin, { ileri = false } = {}) {
  const d = duz(kesmesiz(metin));
  const n = yerelGun();
  const yil = Number(n.slice(0, 4));
  const tam = /(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](20\d\d)(?!\d)/.exec(d);
  const iso = /(?<!\d)(20\d\d-\d{2}-\d{2})(?!\d)/.exec(d)?.[1] ?? (tam && `${tam[3]}-${tam[2].padStart(2, '0')}-${tam[1].padStart(2, '0')}`);
  if (iso) return gecerliGun(iso) ? iso : null;
  const ayAdi = new RegExp(`(?<!\\d)(\\d{1,2}) (${AY_ADI})[a-z]{0,6}(?: (20\\d\\d))?`).exec(d);
  if (ayAdi) {
    const i = ayNo(ayAdi[2]);
    const kur = (y) => ayGunu(y, i, Number(ayAdi[1]));
    let gun = kur(ayAdi[3] ? Number(ayAdi[3]) : yil);
    if (!ayAdi[3] && ileri && gun < n) gun = kur(yil + 1);
    if (!ayAdi[3] && !ileri && gun > n) gun = kur(yil - 1);
    return Number(gun.slice(8)) === Number(ayAdi[1]) ? gun : null;
  }
  // "geçen ayın 10'una", "bu ayın 28'i", "gelecek ayın 3'ü"
  const ayin = /\b(gecen|onceki|bu|gelecek|onumuzdeki)? ?ayin (\d{1,2})(?!\d)/.exec(d);
  if (ayin) {
    const gun = ayGunu(yil, Number(n.slice(5, 7)) - 1 + ({ gecen: -1, onceki: -1, gelecek: 1, onumuzdeki: 1 }[ayin[1]] ?? 0), Number(ayin[2]));
    return Number(gun.slice(8)) === Number(ayin[2]) ? gun : null;
  }
  if (/\bevvel[sk]i (?:gun|aksam|sabah|gece|ogle)|\bonceki gun/.test(d)) return gunEkle(n, -2);
  if (/\bbugun/.test(d)) return n;
  if (/\bdun(?:k[iu]|e)?\b/.test(d)) return gunEkle(n, -1);
  if (/\byarin/.test(d)) return gunEkle(n, 1);
  const ad = new RegExp(`(?<![a-z])${GUN_ADI}(?:y?[ai]|n[ai]|nin|ya|gunu(?:ne)?)?(?![a-z])`).exec(d);
  if (ad) {
    const fark = (GUNLER.indexOf(ad[1]) - haftaGunu(n) + 7) % 7;
    return gunEkle(n, ileri ? fark : fark ? fark - 7 : 0);
  }
  return null;
}

// Cümledeki bütün tarih, gün ve dönem sözleri ("bugün" dışında). Yazma cümlesi tek bir geçmiş güne bağlanamıyorsa kayıt açılmaz.
// gun: sözün gösterdiği tek gün; boşsa söz bir günü göstermez. gecersiz: böyle bir gün yoktur. ileri: gün daha gelmemiştir.
const YER_EKI = '(?:[dt][ae](?:ki|n|yken)?|[iu]n(?:[dt]?[ae]n?|ki)?|[iu]|y?[ae]|ayi[a-z]{0,6})?';
const GUN_SOZU = 'tarih|gun|kasa|aksam|sabah|itibar';
const BIRIMLI = 'tl|lira|kurus|kr|mg|ml|gr?|mcg|iu|cc|cm|mm|kg|lt|tane|adet|kutu|puan|yuzde|derece';
function tarihSozleri(metin) {
  const n = yerelGun();
  const [yil, ay] = n.split('-').map(Number);
  const ayda = (y, a, g) => { const gun = ayGunu(y, a, g); return Number(gun.slice(8)) === g ? { gun } : { gecersiz: true }; };
  const yaziyla = (g, a, y) => {
    if (y) return ayda(Number(y), a, g);
    const bu = ayda(yil, a, g);
    // Yılı yazılmayan ve yakında gelecek olan gün geçen yılın sayılmaz: 26 Aralık'ta "28 aralık" iki gün sonradır.
    return bu.gun > gunEkle(n, 183) || (bu.gecersiz && a === 1 && g === 29) ? ayda(yil - 1, a, g)
      // Aralık'ta söylenen "5 ocak" on bir ay öncesi de on gün sonrası da olabilir: yıl sorulur.
      : bu.gun < gunEkle(n, -300) ? {} : bu;
  };
  // "24.12 kasası", "05.12 tarihinde" gündür; "12.50 lira", "1.5 mg", "fiyatı 12.10 yap" değildir. Tutar ayrıca yazılmış bir para işinde öbür sayı da gündür.
  const paraIsi = /\bode\w*|\btahsil\w*|\bkasa\w*|\bgider\w*|\bmasraf\w*|\b(?:havale|eft)\b|\byatir\w*|\bgonder\w*/.test(duz(metin));
  const kurallar = [
    ['(20\\d\\d)-(\\d\\d)-(\\d\\d)[a-z]{0,5}', ([, y, a, g]) => (Number(a) > 12 || !Number(a) ? { gecersiz: true } : ayda(Number(y), Number(a) - 1, Number(g)))],
    ['(\\d{1,2})([./-])(\\d{1,2})\\2(20\\d\\d|\\d\\d)[a-z]{0,5}', ([, g, , a, y]) => (Number(a) > 12 || !Number(a) ? { gecersiz: true } : ayda(Number(y.padStart(4, '20')), Number(a) - 1, Number(g)))],
    [`(0?[1-9]|[12]\\d|3[01])\\.(0[1-9]|1[0-2])(?: (?:gun|tarih)[a-z]{0,6}|(?= ?(?:${GUN_SOZU})[a-z]*(?![a-z\\d]))| ?[dt][ae](?:ki|n|yken)?${paraIsi ? '|(?=[ ,].*\\d ?(?:tl|lira))' : ''})`, ([, g, a]) => yaziyla(Number(g), Number(a) - 1)],
    [`(0[1-9])\\.(0[1-9]|1[0-2])(?! ?(?:${BIRIMLI}|yap|olsun|olacak)[a-z]*(?![a-z]))`, ([, g, a]) => yaziyla(Number(g), Number(a) - 1)],
    ['(\\d{1,2})(?:[./](\\d{1,2})[dt][ae](?:ki|n)?|/(\\d{1,2}))', ([, g, a, b]) => (Number(a ?? b) > 12 || !Number(a ?? b) ? { gecersiz: true } : yaziyla(Number(g), Number(a ?? b) - 1))],
    [`(\\d{1,2}) ${AY}[a-z]{0,6}(?: (20\\d\\d)[a-z]{0,3})?(?: gun[a-z]{0,4})?`, ([, g, a, y]) => yaziyla(Number(g), ayNo(a), y)],
    ['(?:(gecen|gectigimiz|onceki|bu|gelecek|onumuzdeki) )?ayin (\\d{1,2})(?: ?[a-z]{1,6})?', ([, k, g]) => ayda(yil, ay - 1 + ({ gecen: -1, gectigimiz: -1, onceki: -1, gelecek: 1, onumuzdeki: 1 }[k] ?? 0), Number(g))],
    ['(\\d{1,2}) ?(?:s?[iu]|[iu]?nc[iu]s[iu])n[dt][ae](?:ki|n)?', ([, g]) => ayda(yil, ay - 1, Number(g))],
    [`${SAYI} gun (?:once|evvel)[a-z]{0,3}`, ([, k]) => ({ gun: gunEkle(n, -sayiOku(k)) })],
    [`${SAYI} gun sonra[a-z]{0,3}`, ([, k]) => ({ gun: gunEkle(n, sayiOku(k)) })],
    [`(?:bir ?kac|${SAYI}) (?:gun|hafta|ay|yil|sene)[a-z]{0,3} (?:once|evvel|sonra)[a-z]{0,3}`, () => ({})],
    ['dunden onceki (?:gun|aksam|sabah|gece|ogle)[a-z]{0,4}|evvel[sk]i(?:si)? (?:gun|aksam|sabah|gece|ogle)[a-z]{0,5}|onceki gun[a-z]{0,4}', () => ({ gun: gunEkle(n, -2) })],
    [`(?:gecen|gectigimiz|onceki|evvelki) ${GUN_ADI}(?: gun[a-z]{0,4}|[a-z]{0,4})?`, ([, g]) => ({ gun: gunEkle(n, -(((haftaGunu(n) - GUNLER.indexOf(g) + 6) % 7) + 1)) })],
    [`(?:gecen|gectigimiz|onceki|evvel[sk]i|gelecek|onumuzdeki|oteki|obur|ertesi) (?:${SAYI} )?(?:gun|hafta|ay|yil|sene|aksam|gece|sabah|${AY_ADI}|${GUN_ADI})[a-z]{0,6}`, () => ({})],
    ['dun(?:k[iu](?:n[a-z]{0,3})?|un|den|e)?(?: (?:sabah|aksam|gece|oglen)[a-z]{0,4})?', () => ({ gun: gunEkle(n, -1) })],
    ['yarin(?:ki|dan|a|in)?', () => ({ gun: gunEkle(n, 1) })],
    ['(?:ay|hafta|yil|sene)(?:in|nin)? ?(?:bas|son|orta)[a-z]{1,7}|haftaya|bu (?:hafta|ay|yil|sene)(?:ki|nin|in)?|gecenlerde|20\\d\\d ?(?:yil[a-z]{0,5}|[dt][ae](?:ki|n)?)', () => ({})],
    // Hangi güne denk geldiği yazılmayan dönemler. Eksiz "Bayram", "Ramazan" kişi ya da firma adı olabilir.
    ['(?:(?:ramazan|kurban|seker) )?bayram(?:(?:[iu]n)?da(?:ki|n|yken)?|in (?:ilk|son|\\w+nc[iu])[a-z ]{0,8}|(?:[iu]n)?dan (?:once|sonra)[a-z]{0,3}| (?:once|sonra|gun|tatil|arife|ert)[a-z]{0,6})|(?:ramazan|tatil|arife|kandil)[dt][ae](?:ki|n|yken)?|(?:ramazan ay|arife gun)[a-z]{0,5}|(?:(?:ilk|son)?bahar)da(?:ki|n)?|o gun(?:ku|un)?', () => ({})],
    [`${GUN_ADI}(?:leri)?(?: gun[a-z]{0,4}|y?[ai]|n[ai]|nin|ya|[dt][ae]n?|ki)?`, ([, g]) => ({ gun: gunEkle(n, -((haftaGunu(n) - GUNLER.indexOf(g) + 7) % 7)) })],
    [`${AY}${YER_EKI}(?: ayi[a-z]{0,6})?(?: 20\\d\\d)?`, () => ({})],
  ];
  let d = duz(kesmesiz(metin));
  const bulunan = [];
  for (const [desen, kur] of kurallar) {
    d = d.replace(new RegExp(`(?<![a-z\\d.,/-])(?:${desen})(?![a-z\\d])`, 'g'), (soz, ...g) => {
      bulunan.push({ soz, bas: g.find((x) => typeof x === 'number'), ...kur([soz, ...g]) });
      return ' '.repeat(soz.length);
    });
  }
  return bulunan.map((t) => ({ ...t, son: t.bas + t.soz.length, ...(t.gun > n && { ileri: true }) })).sort((a, b) => a.bas - b.bas);
}
// "31 şubat", "32.12.2026": başka bir döneme çevrilmez, olmadığı söylenir.
const gecersizTarih = (metin) => { const t = tarihSozleri(metin).find((x) => x.gecersiz && !/^\d+[./]\d+$/.test(x.soz)); return t ? kesmesiz(metin).slice(t.bas, t.son) : null; };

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

// Sorgu her çağrıda hazırlanır: modül yüklenirken hazırlanan sorgu ilk isteğin veritabanına bağlı kalır; deneme alanlarında başka alanın verisi okunurdu.
const sorgu = (sql) => ({ get: (...p) => db.prepare(sql).get(...p), all: (...p) => db.prepare(sql).all(...p) });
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

// ---- Yazıyla sayı ----
const BIRLER = { bir: 1, iki: 2, uc: 3, dort: 4, dord: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9 };
const ONLAR = { on: 10, yirmi: 20, otuz: 30, kirk: 40, elli: 50, altmis: 60, yetmis: 70, seksen: 80, doksan: 90 };
const BIRIM = /^(?:tl|lira|kurus|tane|adet|kutu)/;
// "bes" → { n: 5 }, "elliye" → { n: 50, ek: 'ye' }. Yalnız yönelme eki tanınır ("elliye çek"); "ona" kişidir.
function sayiKelimesi(k) {
  for (const ek of ['', 'ye', 'ya', 'e', 'a']) {
    if (!k.endsWith(ek)) continue;
    const g = ek ? k.slice(0, -ek.length) : k;
    const tur = BIRLER[g] ? 'bir' : ONLAR[g] ? 'on' : g === 'yuz' || g === 'bin' ? g : null;
    if (tur && !(ek && g === 'on')) return { tur, n: BIRLER[g] ?? ONLAR[g] ?? 0, ek };
  }
  return null;
}
// "bin iki yüz elli" → "1250", "kırk beş buçuk" → "45,5", "12 bin 480" → "12480", "45 lira 50 kuruş" → "45,50 lira".
// Tek başına küçük sayı ("yedi", "yüz") ürün adında ya da başka anlamda olabilir: yalnız yanındaki söz sayı olduğunu gösteriyorsa çevrilir.
function sayilariCevir(ham) {
  const metin = kesmesiz(ham).replace(/(?<![\p{L}\d])yar[ıi]m (bin|milyon)(?![\p{L}\d])/giu, (_t, b) => (/^b/i.test(b) ? '500' : '500000'));
  const kelimeler = [...metin.matchAll(/\S+/g)].map(([ham]) => ({ ham, k: duz(ham).replace(/[?!.,;:]+$/, ''), son: /[?!.,;:]*$/.exec(ham)[0] }));
  const cikti = [];
  for (let i = 0; i < kelimeler.length;) {
    let [toplam, grup, sira, j, ek, bin, yazi, rakam] = [0, 0, 4, i, '', false, 0, false];
    for (; j < kelimeler.length && !ek && (j === i || !kelimeler[j - 1].son); j++) {
      const { k, son } = kelimeler[j];
      if (/^\d{1,3}(?:,\d)?$/.test(k)) {
        // Rakam yalnız "12 bin 480" biçiminde sayıya katılır; "parol 500 yirmi" iki ayrı sayıdır.
        if (!(j === i ? !son && /^bin(?:e)?$/.test(kelimeler[j + 1]?.k ?? '') : bin && rakam && sira === 4)) break;
        [grup, sira, rakam] = [Number(k.replace(',', '.')), 0, true];
        continue;
      }
      const s = sayiKelimesi(k);
      if (!s || (s.tur === 'bin' && (bin || (!grup && j > i))) || (s.tur === 'yuz' && sira < 4 && !(sira === 1 && grup > 1 && grup < 10)) || (s.tur === 'on' && sira <= 2) || (s.tur === 'bir' && sira <= 1)) break;
      if (s.tur === 'bin') [toplam, grup, sira, bin] = [(grup || 1) * 1000, 0, 4, true];
      else if (s.tur === 'yuz') [grup, sira] = [(grup || 1) * 100, 3];
      else [grup, sira] = [grup + s.n, s.tur === 'on' ? 2 : 1];
      yazi++;
      ek = s.ek;
    }
    const { k, ham } = kelimeler[i];
    const sonraki = kelimeler[j - 1]?.son ? '' : kelimeler[j]?.k ?? '';
    const tek = j - i === 1 ? sayiKelimesi(k) : null;
    const acik = tek && ((tek.tur === 'on' && tek.n > 10 && !tek.ek) || (tek.tur === 'bin' && !tek.ek) || (tek.n !== 1 && BIRIM.test(sonraki) && !sayiKelimesi(kelimeler[i - 1]?.k ?? '')) || sonraki === 'bucuk'
      || kelimeler[i - 1]?.k === 'yuzde' || ((tek.tur === 'yuz' || tek.ek) && /^(?:yap|olsun|cek|indir|cikar|dusur|yukselt)/.test(sonraki)));
    // "Yüz Temizleme Jeli" gibi bir ürün adı sayı değildir.
    const urunAdi = kelimeler[j - 1]?.k === 'yuz' && /^(?:krem|mask|temiz|jel|losyon|tonik|bakim|serum|nem|hav)/.test(sonraki);
    if (yazi && !urunAdi && (j - i > 1 || acik)) {
      let n = toplam + grup;
      if (sonraki === 'bucuk' && !ek) { n += 0.5; j++; }
      cikti.push(String(n).replace('.', ',') + ek + kelimeler[j - 1].son);
      i = j;
    } else if (/^\d+$/.test(k) && !kelimeler[i].son && kelimeler[i + 1]?.k === 'bucuk') {
      cikti.push(k + ',5' + kelimeler[i + 1].son);
      i += 2;
    } else {
      cikti.push(ham);
      i++;
    }
  }
  return cikti.join(' ').replace(/(?<![\d.,])(\d[\d.]*) ?(lira|tl) (\d{1,2}) ?kuru[sş]\S*/gi, (_t, a, b, k) => a + ',' + k.padStart(2, '0') + ' ' + b)
    // "iki buçuk bin" ve "3 milyon": çarpan sayının içine alınır.
    .replace(/(?<![\d.,])(\d{1,3}(?:,\d)?) (1000|milyon)(?![\d.,\p{L}])/giu, (t, a, b) => (b === '1000' && !a.includes(',') ? t : String(Math.round(Number(a.replace(',', '.')) * (b === '1000' ? 1000 : 1e6)))));
}

// ---- Olumsuzluk ----
// Değişiklik eylemlerinin kökleri; "değiştiril", "düşür", "kapat" gibi türemişleri de tanınır.
const EYLEM = '(?:yap|et|ed|ol|degis|guncelle|duzelt|duzenle|ayarla|cek|yaz|gir|al|getir|ekle|sil|kaldir|cikar|kaydet|kayded|olustur|ac|kapa|kur|birak|koy|tasi|kaydir|indir|dus|azal|eksil|art|onayla|bagla|isle|isaretle|say'
  + '|tamamla|bitir|bit|ertele|gonder|ver|bas|baslat|dokun|elle|tahsil|ode|uygula|hazirla|temizle|sifirla|cevir|gec|yuksel|zamlan)(?:[iu]?[ln]|[dt][iu]r|t|[iu]r)?(?:[iu]l)?';
const EMIR_EKI = '(?:y[iu]n(?:[iu]z)?|s[iu]n(?:l[ae]r)?|y[ae]l[iu]m|y[ae]y[iu]m|y[iu]m|y[ae]k|yiver[a-z]*|s[ae][kmn]?|s[ae]n[ae])';
const KESIN_OLUMSUZ = new RegExp('\\b' + EYLEM + 'm[ae]' + EMIR_EKI + '\\b|\\bistem(?:iyo\\w*|em|eyiz)\\b|\\b(?:gerek|geregi|luzum|ihtiyac) (?:yok|kalmadi)\\b|^sakin\\b|\\bsakin(?: ha)?$|\\b(?:kalsin|dursun|vazgectim|vazgectik|bosver)\\b');
const BELKI_OLUMSUZ = new RegExp('\\b(?!odem[ae]m\\b)' + EYLEM + 'm(?:[iu]yo[a-z]*|[iu]y?c[ae][a-z]*|[ae]y[ae]c[ae][a-z]*|[ae]m|[ae]z[a-z]*|[ae]y[iu]z|[ae]d[iu][mk]?|[ae]d[ae]n)\\b');
// Yalın "-ma/-me" eylemin adı da olabilir: "silme işlemi", "satış iptal etme nasıl yapılır", "fiyat değiştirme". "Ödeme" hep addır.
const YALIN = new RegExp('\\b(?!odeme\\b)' + EYLEM + 'm[ae]\\b( \\S+)?', 'g');
const AD_OLARAK = /^ (?:islem|nasil|nere|yetki|ekran|neden|sebep|sebeb|sayfa|hakk|icin|konu|kisim|kismi|yolu|dugme|tusu|menu|gunu|tarih|zaman|sure|kural|limit|sinir|bildir|kayd|kayit|liste|var)/;
// Belirli bir kayda söylenen emir: önünde değer ya da "-i/-in" ekli bir söz vardır ("rafını değiştirme", "15 numaralı … iptal etme").
const BELIRLI = /\d|\b(?!(?:yeni|eski|iki|hangi|simdi|musteri|tedarikci|kisi|gibi|belki|cunku|butun|bugun|icin|uzun|yirmi)\b)[a-z]{3,}(?:[iu]|[iu]n)\b/;
// Yazılacak metnin içi komut değildir: "görev ekle: dolabı açık bırakma", "ilacı verme diye not yaz".
const komutKismi = (d) => d.replace(/^(.*?\b(?:gorev|not|notu) (?:ekle|yaz|birak|kaydet|al|ac|olustur)(?!m[ae])[a-z]{0,3})\b[: ,].*$/, '$1').replace(/^.* diye (?=(?:(?:bi|bir|yeni) )*(?:gorev|not)\b)/, '');

// 'kesin': değişiklik istenmediği açık. 'ad': cümle yalın "-ma" ile bitiyor ("fiyat değiştirme", "ödeme yapma"). 'belki': olumsuz bir söz var ama soru ya da anlatım da olabilir. null: olumsuzluk yok.
function olumsuzluk(metin) {
  const d = komutKismi(duz(kesmesiz(metin)).replace(/[!?.]+$/, '').replace(/\s*[,;]\s*/g, ' , ').replace(/\s+/g, ' ').trim());
  if (KESIN_OLUMSUZ.test(d)) return 'kesin';
  let belki = false;
  for (const m of d.matchAll(YALIN)) {
    if (m[1] && AD_OLARAK.test(m[1])) continue;
    if (BELIRLI.test(d.slice(0, m.index))) return 'kesin';
    belki ||= !m[1];
  }
  if (BELKI_OLUMSUZ.test(d)) return /\d/.test(d) ? 'kesin' : 'belki';
  return belki ? 'ad' : null;
}

// Yalnız vazgeçme anlatan cümle ("yok boşver", "gerek yok kalsın", "tamam iptal edelim"): içinde ürün, kayıt ya da değer adı geçmez.
const VAZGECME = '(?:vazgec(?:tim|tik|iyor\\w*|elim|sek|ildi)?|bos ?ver(?:in|elim|dim)?|(?:gerek|geregi|luzum|ihtiyac)\\w* (?:yok|kalmadi)(?:mis)?|kalsin|dursun|istem(?:iyor\\w*|em|eyiz)|yapm(?:a|ayin|ayalim|iyor\\w*|icam|icaz|ayacagim)|iptal(?: et\\w*| ed\\w*| olsun)?|sakin|unut(?:un)?(?: gitsin)?|onaylam(?:a(?:di[mk]|yin|yiz|z)?|iyor\\w*|icam|ayacagim|am))';
const VAZGECME_DOLGU = '(?:yok|yoo|hayir|tamam|neyse|peki|evet|ya|yav|abi|hocam|simdilik|artik|ben|biz|onu|bunu|onlari|bunlari|ondan|bundan|hepsi\\w{0,3}|kart\\w{0,6}|degisikli\\w{0,6}|islem\\w{0,6}|boyle|oyle|bile|hic|da|de|ama|zaten|lutfen|simdi|yanlis (?:oldu|yazdim)|o zaman)';
const YALNIZ_VAZGECME = new RegExp(`^(?:${VAZGECME_DOLGU} )*${VAZGECME}(?: (?:${VAZGECME}|${VAZGECME_DOLGU}))*$`);
const vazgecmeMi = (metin) => YALNIZ_VAZGECME.test(duz(kesmesiz(metin)).replace(/[^a-z\d ]+/g, ' ').replace(/\s+/g, ' ').trim());
// Uzun cümlenin içinde de vazgeçildiği kesin olan sözler: "fiyat kartından vazgeçtim", "parolün rafı kalsın istemiyorum".
const VAZGECILDI = /\b(?:vazgectim|vazgectik|bos ?ver|istemiyorum|istemiyoruz|(?:gerek|luzum) (?:yok|kalmadi))\b/;
const vazgecildi = (metin) => VAZGECILDI.test(komutKismi(duz(kesmesiz(metin)))) && !retDegilMi(metin);

// Bekleyen kart varken söylenen ret. Kartı kapatmak hiçbir kaydı değiştirmez; bu yüzden kısa her olumsuz söz ret sayılır.
const RET_BASI = /^(?:(?:ya|yav|aman|abi|hocam|neyse|tamam|peki) )*(?:hayir|yok|yoo+|olmaz|olmasin|istemem|istemiyoru\w|reddet\w*|reddedi\w*|sakin|dur)(?! satan)(?![a-z\d])/;
const RET_SOZU = `(?:${VAZGECME}|hayir|yok|yoo+|olma(?:z|sin|di)|ist[ie]mi?yo\\w*|dur|bekle|cayd\\w*|begenmedi\\w|redd?et\\w*|reddedi\\w*|(?:onu |bunu |karti )?(?:sil|kapat|kaldir)(?: gitsin)?|geri cek\\w*|(?:yanlis|hatali|ters)\\w*(?: (?:oldu|olmus|anladin|yazdim))?|dogru degil|o(?:yle)? degil|uygun degil|(?:fikrimi|kararimi) degis\\w*)`;
const RET_CUMLESI = new RegExp(`^(?:(?:${VAZGECME_DOLGU}|bu|o|bana|sen|bir|sey) )*${RET_SOZU}(?: (?:${RET_SOZU}|${VAZGECME_DOLGU}|bu|o|bana|sen|bir|sey))*$`);
const SORU_SOZU = /\b(?:m[iu](?:yi[mz]|sin)?|ne|neden|niye|nasil|kac|hangi\w*|nere\w*|kim\w*)\b/;
// "Gerek yok demedim": söylenen ret geri alınmıştır.
const retDegilMi = (metin) => /\bvazgecme(?:di[mk]|m)\b/.test(duz(kesmesiz(metin))) || (/\bdeme(?:di[mk]|m|yiz|z)\b|\bdemiyoru[mz]\b/.test(duz(kesmesiz(metin))) && /\b(?:hayir|yok|olmaz|iptal|vazgec\w*|istemi\w*|kalsin)\b/.test(duz(kesmesiz(metin))));
// En çok bir harf eksik, fazla ya da yanlış; ya da yan yana iki harf yer değiştirmiş.
function birHarfFarkli(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const kalan = (k, m) => a.slice(i + k) === b.slice(i + m);
  return kalan(1, 1) || kalan(1, 0) || kalan(0, 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && kalan(2, 2));
}
// 'ret': cümle yalnız ret. 'baslar': retle başlayıp devam ediyor ("hayır, 5 yap"); kart kapanır, kalanı ayrıca okunur.
function retMi(metin) {
  if (retDegilMi(metin)) return null;
  const d = duz(kesmesiz(metin)).replace(/[^a-z\d?]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\bvaz gec/g, 'vazgec').split(' ').map((k) => (['vazgectim', 'vazgectik', 'vazgeciyorum', 'vazgec'].some((v) => birHarfFarkli(k, v)) ? 'vazgectim' : k)).join(' ');
  if (d.includes('?') || SORU_SOZU.test(d)) return null;
  if (RET_CUMLESI.test(d) || (d.split(' ').length <= 6 && !/\d/.test(d) && /\bvazgectim\b/.test(d))) return 'ret';
  if (!RET_BASI.test(d)) return null;
  return d.split(' ').length <= 4 && !/\d/.test(d) ? 'ret' : 'baslar';
}

// Yazılı onay: 'onay' açıkça onaylar, 'olumlu' yalnız kart beklerken onay anlamına gelir ("evet", "tamam", "yap").
const ONAY_SOZU = '(?:onayla(?:yin|dim|dik|yalim|r misin|mak istiyorum)?|onayliyoru[mz]|onay(?: ver(?:iyorum|dim|iyoruz|dik))?|onayli|hepsini (?:yap|uygula))';
const OLUMLU_SOZ = '(?:evet|tamam(?:dir)?|ta?mm|olur|ok(?:ey|ay|e)?|peki|kabul(?: ed\\w*)?|yap(?:in|alim|abilirsin)?|uygula(?:yin|yalim)?|kaydet|devam(?: et)?|aynen(?: oyle)?|(?:cok )?dogru|gonder|olsun|yapilsin|uygulansin|hadi|haydi)';
const ONAY_DOLGU = '(?:hepsi\\w{0,3}|bun(?:u|lari)|onu|onlari|kart\\w{0,6}|degisikli\\w{0,6}|islem\\w{0,6}|lutfen|hemen|simdi|ben|biz|bence|o zaman|abi|hocam|ya|artik|gitsin|de|da)';
const ONAY_CUMLESI = new RegExp(`^(?:${ONAY_DOLGU} )*(?:${ONAY_SOZU}|${OLUMLU_SOZ})(?: (?:${ONAY_SOZU}|${OLUMLU_SOZ}|${ONAY_DOLGU}))*$`);
const ACIK_ONAY = new RegExp(`\\b${ONAY_SOZU}\\b`);
function onayMi(metin) {
  const d = duz(kesmesiz(metin)).replace(/[^a-z\d]+/g, ' ').trim();
  if (retMi(metin) || !ONAY_CUMLESI.test(d)) return null;
  return ACIK_ONAY.test(d) ? 'onay' : 'olumlu';
}

// Aynı sorunun gündelik söylenişi, eşleştiricilerin bildiği söze çevrilir. Yalnız soru kalıpları; dışarı giden metni değiştirmez.
const PARA = '(?:ne kadar|kac (?:para|lira|tl))';
const GUNLUK = [[/\bfiat/g, 'fiyat'], [new RegExp(`\\b${PARA}(?:lik)? (?:is yap|satis (?:ol|yap))\\w*`), 'ne kadar sattik'],
  [new RegExp(`\\bnakit\\w* ${PARA} (?:gir|gel)\\w*|\\b${PARA} nakit (?:gir|gel)\\w*`), 'nakit ne kadar sattik'],
  [/\bkaca sat(?:i(?:yo|l)|ar)\w*/, 'fiyati ne'], [/\bkaca (?:gel(?:iyo|di|ir)|mal ol|al(?:iyo|di|ir))\w*/, 'alis fiyati ne'],
  [/\bvadesi (?:gelen|dolan|gelecek|dolacak) odeme\w*(?: (?:var ?mi|neler?|hangileri|kac\w*))?$/, 'odemeler']];
function gunlukSoru(metin) {
  const d = duz(kesmesiz(metin)).replace(/[.!?\s]+$/, '');
  const yeni = GUNLUK.reduce((s, [desen, yerine]) => s.replace(desen, yerine), d);
  return yeni === d ? metin : yeni;
}

module.exports = { sorgu, gunlukSoru, vazgecmeMi, vazgecildi, retMi, retDegilMi, onayMi, sayilariCevir, olumsuzluk, AYLAR, AYLAR_TR, duz, kesmesiz, paraCoz, donemCoz, yakinDonem, yaklasanDonem, gunCoz, tarihSozleri, gecersizTarih, gunEkle, trGun, adDizini, adlariBul, ekli, adKelimeleri, kelimeAyir, kisiBul, firmaBul, sayiOku, SAYI, GUN_ADI, musteriler };
