// Veri taşıma analizinin ağır kısmı: dosyayı tablolara ayırır, özetini, silinmiş/pasif satır sayımını ve
// bellek boyutunu hesaplar. agirIsci'de çalışır; büyük dosya kasaları dondurmaz. Veritabanına bakmaz.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { dosyadanTablolar } = require('./veriOkuyucu');
const { tabloOzeti } = require('./veriTasima');
const { bayrakOnerileri } = require('./tabloOneri');

// Ayrıştırılmış tablonun bellekteki yaklaşık boyutu (UTF-16 metin + hücre başına sabit pay).
function tabloBayti(t) {
  if (t.bayt !== undefined) return t.bayt;
  let n = 0;
  for (const s of t.basliklar || []) n += 2 * String(s ?? '').length + 16;
  for (const satir of t.satirlar || []) {
    n += 16;
    for (const h of Array.isArray(satir) ? satir : []) n += 16 + (typeof h === 'string' ? 2 * h.length : 8);
  }
  Object.defineProperty(t, 'bayt', { value: n });
  return n;
}

// yukleme: yüklenen dosyada tekrar aktarım denetimi dosyanın kendisinden, öbürlerinde tablo içeriğinden yapılır.
function coz({ veri, yol, ad, derinlik = 0, yukleme = false }) {
  // İşçiye giden Buffer düz Uint8Array olarak gelir
  const buf = yol ? fs.readFileSync(yol) : Buffer.from(veri.buffer, veri.byteOffset, veri.byteLength);
  const { tablolar, uyarilar } = dosyadanTablolar(buf, ad, derinlik, { tipli: true });
  const ozet = yukleme ? createHash('sha256').update(buf).digest('hex') : null;
  for (const t of tablolar) t.dosya_ozeti = ozet || tabloOzeti(t);
  return {
    tablolar, uyarilar, dosyaOzeti: ozet,
    bayraklar: tablolar.map((t) => (t.yalniz_onizleme ? [] : bayrakOnerileri(t))),
    baytlar: tablolar.map(tabloBayti)
  };
}

// İstek iş parçacığından çağrılır: çözme işçide yapılır, sayılmış değerler tablolara geri takılır.
async function dosyaCoz(veri, secenek) {
  const r = await require('./agirIs').calistir('veriDosyaCoz', veri, secenek);
  r.tablolar.forEach((t, i) => {
    Object.defineProperty(t, 'bayraklar', { value: r.bayraklar[i], configurable: true });
    if (t.bayt === undefined) Object.defineProperty(t, 'bayt', { value: r.baytlar[i] });
  });
  return r;
}

module.exports = { coz, dosyaCoz, tabloBayti };
