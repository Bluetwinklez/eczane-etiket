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

// ISO zaman damgalarını önce dizinle daralt. Geniş sınırlar, T ayracını ve saat dilimi
// eki olan eski kayıtları korur. Kesin yerel günü SQLite hesaplar.
// Parametreler: iki uçta (bas, bit, bas, bit); tek uçta (sinir, sinir).
function sqlDizinliYerelGunAraligi(alan, { bas = true, bit = true } = {}) {
  if (bas && bit) {
    return `${alan} BETWEEN COALESCE(date(?, '-2 days'), '') AND COALESCE(date(?, '+3 days'), ':')
    AND ${sqlYerelGun(alan)} BETWEEN ? AND ?`;
  }
  if (bas) {
    return `${alan} >= COALESCE(date(?, '-2 days'), '')
    AND ${sqlYerelGun(alan)} >= ?`;
  }
  if (bit) {
    return `${alan} <= COALESCE(date(?, '+3 days'), ':')
    AND ${sqlYerelGun(alan)} <= ?`;
  }
  throw new RangeError('En az bir tarih sınırı gerekli');
}

// Fatura tarihi bugünden en çok bu kadar gün ileride olabilir (fotoğraf okuması ve elle giriş)
const FATURA_ILERI_GUN = 31;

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

const GUN_MS = 86400000;
const SAAT_MS = 3600000;

function utcDamga(ms) {
  return new Date(ms).toISOString().replace('T', ' ').split('.')[0];
}

// Veritabanındaki UTC zaman damgasını (YYYY-AA-GG SS:DD[:ss]) yerel saate çevirir; dosyaya yazılan tarihler içindir.
// Saati olmayan günler, metinler ve sayılar olduğu gibi döner.
function yerelDamga(deger) {
  const m = typeof deger === 'string' && /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?(?:\.\d+)?Z?$/.exec(deger);
  const ms = m ? Date.parse(`${m[1]}T${m[2]}${m[3] || ':00'}Z`) : NaN;
  return Number.isNaN(ms) ? deger : utcDamga(ms + saatFarki() * SAAT_MS).slice(0, m[3] ? 19 : 16);
}
const yerelDamgaliSatir = (satir) => Object.fromEntries(Object.entries(satir).map(([alan, deger]) => [alan, yerelDamga(deger)]));

// Yerel takvim gununun (YYYY-AA-GG) UTC baslangici: [bas, bit) yari acik araliginin alt siniri.
// SQLite'taki `date(tarih, '+3 hours') >= '2026-05-10'` yerine `tarih >= '2026-05-09 21:00:00'`
// kullanarak (sube_id, tarih) dizininde aralik taramasi saglar.
function yerelGunUtcBaslangic(gun, gunEkle = 0) {
  if (!gecerliGun(gun)) throw new RangeError(`Geçersiz gün: ${gun}`);
  const ms = Date.parse(`${gun}T00:00:00Z`) + gunEkle * GUN_MS - saatFarki() * SAAT_MS;
  return utcDamga(ms);
}

// Yerel takvim gununun (YYYY-AA-GG) haric UTC ust siniri (`tarih < bit`).
function yerelGunUtcBitis(gun) {
  return yerelGunUtcBaslangic(gun, 1);
}

// Tek yerel gun ya da [basGun, bitGun] kapali yerel gun araligi icin [bas, bit) yari acik UTC siniri.
function yerelGunUtcAraligi(basGun, bitGun = basGun) {
  return {
    bas: yerelGunUtcBaslangic(basGun),
    bit: yerelGunUtcBitis(bitGun)
  };
}

// Tek bir UTC zaman damgasının yerel takvim günü (sqlYerelGun'un JS karşılığı); okunamazsa damganın ilk on hanesi
function damgaYerelGun(damga) {
  if (!damga) return '';
  const ms = Date.parse(String(damga).replace(' ', 'T').replace(/(T[\d:.]+)$/, '$1Z'));
  return Number.isNaN(ms) ? String(damga).slice(0, 10) : new Date(ms + saatFarki() * SAAT_MS).toISOString().slice(0, 10);
}

module.exports = {
  damgaYerelGun,
  saatFarki,
  sqlSaatFarki,
  yerelSimdi,
  sqlYerelGun,
  sqlDizinliYerelGunAraligi,
  FATURA_ILERI_GUN,
  yerelGun,
  yerelDamga,
  yerelDamgaliSatir,
  gecerliGun,
  GUN_DENETIMI,
  yerelGunUtcBaslangic,
  yerelGunUtcBitis,
  yerelGunUtcAraligi
};
