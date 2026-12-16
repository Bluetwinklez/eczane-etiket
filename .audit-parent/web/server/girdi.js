// Istek govdesindeki sayi ve para alanlari icin ortak denetim.
// Number() tek basina yetmez: '' ve null 0'a, [5] 5'e, true 1'e doner; bos ya da bozuk deger sessizce kabul edilirdi.
const tutarOku = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN);

// Kullaniciya gosterilen para metni: 24,90 TL
const tlMetni = (n) => `${(Math.round(Number(n || 0) * 100) / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;

// Serbest metin alani: yalnizca metin kabul edilir (nesne "[object Object]" olarak kaydedilmesin)
const metinOku = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : null);

module.exports = { tutarOku, tlMetni, metinOku };
