// Satis saatleri DB'de UTC tutulur. Saat bazli analiz ve ay sinirlari icin
// yerel saat farki kullanilir (Turkiye UTC+3, yaz saati uygulanmiyor).
function saatFarki() {
  const n = Number(process.env.ECZANEM_SAAT_FARKI ?? 3);
  return Number.isInteger(n) && n >= -12 && n <= 14 ? n : 3;
}

// SQLite tarih fonksiyonlarina verilecek degistirici, orn. '+3 hours'
function sqlSaatFarki() {
  const n = saatFarki();
  return `${n >= 0 ? '+' : ''}${n} hours`;
}

function yerelSimdi() {
  return new Date(Date.now() + saatFarki() * 3600000);
}

// Tarih alanları (SKT, vade) zaten takvim günüdür. Bu ifade yalnızca UTC zaman damgaları içindir.
function sqlYerelGun(alan) {
  return `date(${alan}, '${sqlSaatFarki()}')`;
}

function yerelGun(gunFarki = 0) {
  const tarih = yerelSimdi();
  tarih.setUTCDate(tarih.getUTCDate() + gunFarki);
  return tarih.toISOString().slice(0, 10);
}

// YYYY-AA-GG biciminde ve takvimde gercekten var olan bir gun mu? ("2026-13-45" ya da "2026-02-30" degildir)
function gecerliGun(metin) {
  if (typeof metin !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(metin)) return false;
  const t = new Date(metin + 'T00:00:00Z');
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === metin;
}
// Duzenli ifade gibi kullanilir (GUN_DENETIMI.test(deger)): yalnizca bicime degil takvime de bakar
const GUN_DENETIMI = Object.freeze({ test: gecerliGun });

module.exports = { saatFarki, sqlSaatFarki, yerelSimdi, sqlYerelGun, yerelGun, gecerliGun, GUN_DENETIMI };
