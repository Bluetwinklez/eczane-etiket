// SQLite lower() ASCII icin calisir. Turkce buyuk harfleri once donustur.
const sqlTurkceKucuk = (alan) => {
  const harfler = [['I', 'ı'], ['İ', 'i'], ['Ç', 'ç'], ['Ğ', 'ğ'], ['Ö', 'ö'], ['Ş', 'ş'], ['Ü', 'ü']];
  return `lower(${harfler.reduce((ifade, [a, b]) => `replace(${ifade}, '${a}', '${b}')`, alan)})`;
};
const sqlKatalogMetni = (tablo) => sqlTurkceKucuk(['ad', 'barkod', 'kategori', 'etken_madde']
  .map(alan => `COALESCE(${tablo}.${alan}, '')`).join(' || char(31) || '));

module.exports = { sqlTurkceKucuk, sqlKatalogMetni };
