// SQLite lower() ASCII icin calisir. Turkce buyuk harfleri once donustur.
const sqlTurkceKucuk = (alan) => {
  const harfler = [['I', 'ı'], ['İ', 'i'], ['Ç', 'ç'], ['Ğ', 'ğ'], ['Ö', 'ö'], ['Ş', 'ş'], ['Ü', 'ü']];
  return `lower(${harfler.reduce((ifade, [a, b]) => `replace(${ifade}, '${a}', '${b}')`, alan)})`;
};
const sqlKatalogMetni = (tablo) => sqlTurkceKucuk(['ad', 'barkod', 'kategori', 'etken_madde']
  .map(alan => `COALESCE(${tablo}.${alan}, '')`).join(' || char(31) || '));


// SQLite LIKE yalnız A-Z harflerinde büyük/küçük ayrımını yok sayar: "şifa" aramasi "ŞİFA"yı bulmaz.
// GLOB kalıbında her harf Türkçe ve Türkçesiz yazılışlarıyla eşlenir; %, _, * ve ? düz karakter sayılır.
const HARF_KUMELERI = ['cCçÇ', 'gGğĞ', 'iIıİ', 'oOöÖ', 'sSşŞ', 'uUüÜ'];
const globKalibi = (aranan) => `*${[...String(aranan).normalize('NFC').replace(/\u0307/g, '')].map((h) => {
  if ('*?['.includes(h)) return `[${h}]`;
  const kume = HARF_KUMELERI.find((k) => k.includes(h));
  if (kume) return `[${kume}]`;
  const [kucuk, buyuk] = [h.toLowerCase(), h.toUpperCase()];
  return kucuk === buyuk || kucuk.length !== h.length || buyuk.length !== h.length ? h : `[${kucuk}${buyuk}]`;
}).join('')}*`;

// Türk alfabesine göre sıralama anahtarı: ç c'den, ş s'den hemen sonra gelir ("~" bütün harflerden büyüktür)
const sqlTurkceSira = (alan) => [['ç', 'c~'], ['ğ', 'g~'], ['ı', 'h~'], ['ö', 'o~'], ['ş', 's~'], ['ü', 'u~']]
  .reduce((ifade, [a, b]) => `replace(${ifade}, '${a}', '${b}')`, sqlTurkceKucuk(alan));

module.exports = { sqlTurkceKucuk, sqlKatalogMetni, globKalibi, sqlTurkceSira };
