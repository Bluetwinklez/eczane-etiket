// Veri taşıma analizinin ağır kısmı: dosyayı tablolara ayırır, özetini, silinmiş/pasif satır sayımını ve
// bellek boyutunu hesaplar. agirIsci'de çalışır; büyük dosya kasaları dondurmaz. Veritabanına bakmaz.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { dosyadanTablolar } = require('./veriOkuyucu');
const { tabloOzeti } = require('./veriTasima');
const { bayrakOnerileri } = require('./tabloOneri');
const { yazici, satirlari } = require('./tabloDisk');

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
// disk: büyük satış/hareket tablolarının satırlarının yazılacağı geçici dosyanın yolu (tabloDisk.js).
function coz({ veri, yol, ad, derinlik = 0, yukleme = false, disk = null }) {
  // İşçiye giden Buffer düz Uint8Array olarak gelir
  const buf = yol ? fs.readFileSync(yol) : Buffer.from(veri.buffer, veri.byteOffset, veri.byteLength);
  const { tablolar, uyarilar } = dosyadanTablolar(buf, ad, derinlik, { tipli: true });
  const ozet = yukleme ? createHash('sha256').update(buf).digest('hex') : null;
  for (const [i, t] of tablolar.entries()) {
    if (disk && t.tum) {
      const y = yazici(`${disk}.${i}`);
      try {
        for (const s of t.tum) y.yaz(t.basliklar.map((_, k) => s[k] ?? null));
      } finally {
        t.disk = y.bitir();
      }
    }
    t.dosya_ozeti = ozet || tabloOzeti(t.disk ? { ...t, satirlar: satirlari(t) } : t);
  }
  return {
    tablolar, uyarilar, dosyaOzeti: ozet,
    bayraklar: tablolar.map((t) => (t.yalniz_onizleme ? [] : bayrakOnerileri(t))),
    baytlar: tablolar.map(tabloBayti)
  };
}

const EN_AZ_DISK_BOYU = 200 * 1024; // 20.000 satır, sıkıştırılmış dosyada bile bundan büyüktür
// İstek iş parçacığından çağrılır: çözme işçide yapılır, sayılmış değerler tablolara geri takılır.
async function dosyaCoz(veri, secenek) {
  const { geciciAc, geciciSil } = require('./sqlYedekIsleri');
  const boy = veri.yol ? fs.statSync(veri.yol, { throwIfNoEntry: false })?.size : veri.veri?.length;
  const disk = boy > EN_AZ_DISK_BOYU ? geciciAc() : null;
  let r;
  try {
    r = await require('./agirIs').calistir('veriDosyaCoz', { ...veri, disk }, secenek);
  } finally {
    if (disk && !r?.tablolar.some((t) => t.disk)) geciciSil(disk);
  }
  r.tablolar.forEach((t, i) => {
    Object.defineProperty(t, 'bayraklar', { value: r.bayraklar[i], configurable: true });
    if (t.bayt === undefined) Object.defineProperty(t, 'bayt', { value: r.baytlar[i] });
  });
  return r;
}

module.exports = { coz, dosyaCoz, tabloBayti };
