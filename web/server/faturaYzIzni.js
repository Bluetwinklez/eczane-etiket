// Faturaları yapay zekâ ile okuma için şube bazında kalıcı izin (eczacı kararı). Yönetici bir kez açar ya da kapatır;
// açıkken belge başına onay sorulmaz. Kim, ne zaman açtı/kapattı: ayar değişikliği olarak işlem kaydına yazılır
// (db.js ayarYaz) ve ayar değerinde de tutulur. Bozuk ya da okunamayan değer izni açmaz.
const { ayarOku, ayarYaz } = require('./db');

const anahtar = (subeId) => `fatura_yz_kalici_izin:${subeId}`;
const subeGecerli = (subeId) => Number.isSafeInteger(subeId) && subeId > 0;

function kaliciIzinOku(subeId) {
  const kapali = { acik: false, kullanici_adi: null, tarih: null };
  if (!subeGecerli(subeId)) return kapali;
  const ham = ayarOku(anahtar(subeId));
  if (ham === null) return kapali;
  try {
    const v = JSON.parse(ham);
    return {
      acik: v?.acik === true,
      kullanici_adi: typeof v?.kullanici_adi === 'string' ? v.kullanici_adi : null,
      tarih: typeof v?.tarih === 'string' ? v.tarih : null
    };
  } catch {
    return kapali;
  }
}

const kaliciIzinAcikMi = (subeId) => kaliciIzinOku(subeId).acik;

// Aynı değer yeniden yazılmaz (kayıttaki açan kişi ve tarih korunur)
function kaliciIzinYaz(subeId, acik, kullanici) {
  if (!subeGecerli(subeId)) throw Object.assign(new Error('Etkin şube gerekli'), { status: 403 });
  const once = kaliciIzinOku(subeId);
  if (once.acik === acik && once.tarih) return once;
  ayarYaz(anahtar(subeId), JSON.stringify({
    acik, kullanici_id: kullanici?.id ?? null, kullanici_adi: kullanici?.kullanici_adi ?? null, tarih: new Date().toISOString()
  }));
  return kaliciIzinOku(subeId);
}

module.exports = { kaliciIzinOku, kaliciIzinAcikMi, kaliciIzinYaz };
