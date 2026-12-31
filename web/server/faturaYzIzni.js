// Faturaları yapay zekâ ile okuma ayarı (şube bazında). Sahip kararı 2026-12-31: anahtar bağlıysa hiçbir kutu
// işaretlenmeden fotoğraf doğrudan yapay zekâya gider; kayıt yoksa açık ve doğrudandır. Yönetici Sistem sayfasından
// kapatabilir ya da maskelemeyi seçebilir; yazılmış seçim korunur. Açıkken belge başına onay sorulmaz. Kim, ne zaman açtı/kapattı: ayar değişikliği olarak işlem kaydına yazılır
// (db.js ayarYaz) ve ayar değerinde de tutulur. Bozuk ya da okunamayan değer izni açmaz.
// dogrudan: fotoğraf maskelenmeden ve önce yerel okuma yapılmadan gider (sahip kararı 2026-12-31: yerel okuma eski
// bilgisayarda yavaş). Bu alanı taşımayan eski "açık" kayıtlar da doğrudan sayılır; açık false maskeleme seçimidir.
const { ayarOku, ayarYaz } = require('./db');

const anahtar = (subeId) => `fatura_yz_kalici_izin:${subeId}`;
const subeGecerli = (subeId) => Number.isSafeInteger(subeId) && subeId > 0;

function kaliciIzinOku(subeId) {
  const kapali = { acik: false, dogrudan: false, kullanici_adi: null, tarih: null };
  if (!subeGecerli(subeId)) return kapali;
  const ham = ayarOku(anahtar(subeId));
  if (ham === null) return { ...kapali, acik: true, dogrudan: true };
  try {
    const v = JSON.parse(ham);
    return {
      acik: v?.acik === true,
      dogrudan: v?.acik === true && v?.dogrudan !== false,
      kullanici_adi: typeof v?.kullanici_adi === 'string' ? v.kullanici_adi : null,
      tarih: typeof v?.tarih === 'string' ? v.tarih : null
    };
  } catch {
    return kapali;
  }
}

const kaliciIzinAcikMi = (subeId) => kaliciIzinOku(subeId).acik;

// Aynı değer yeniden yazılmaz (kayıttaki açan kişi ve tarih korunur)
function kaliciIzinYaz(subeId, acik, kullanici, dogrudan = false) {
  if (!subeGecerli(subeId)) throw Object.assign(new Error('Etkin şube gerekli'), { status: 403 });
  const once = kaliciIzinOku(subeId);
  if (once.acik === acik && once.dogrudan === (acik && dogrudan) && once.tarih) return once;
  ayarYaz(anahtar(subeId), JSON.stringify({
    acik, dogrudan: acik && dogrudan, kullanici_id: kullanici?.id ?? null, kullanici_adi: kullanici?.kullanici_adi ?? null, tarih: new Date().toISOString()
  }));
  return kaliciIzinOku(subeId);
}

module.exports = { kaliciIzinOku, kaliciIzinAcikMi, kaliciIzinYaz };
