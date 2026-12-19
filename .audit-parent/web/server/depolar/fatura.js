const { ayarOku, ayarYaz } = require('../db');
const { yerelGun } = require('../zaman');

// Canli adaptorler resmi sozlesme ve onayli hedef dogrulandiktan sonra burada tanimlanir.
const resmiServisler = Object.freeze({});
const anahtar = (sube, depo) => `depo-fatura:${sube}:${depo}`;
class DepoFaturaHatasi extends Error {}

function depoServisleri(testServisleri) {
  return { ...resmiServisler, ...(process.env.NODE_ENV === 'test' ? testServisleri : {}) };
}
function durum(sube, id, testServisleri) {
  const kayit = ayarOku(anahtar(sube, id));
  // Bozuk kayitta baglanti kapali sayilir
  const okunan = require('../ayarJson').nesneOku(kayit);
  const a = ['kapali', 'deneme', 'canli'].includes(okunan.mod) ? { ...okunan, servis: typeof okunan.servis === 'string' ? okunan.servis : '' } : { mod: 'kapali', servis: '' };
  const servisler = process.env.ECZAM_DEMO === '1' ? [] : Object.keys(depoServisleri(testServisleri));
  const canli_hazir = a.mod === 'canli' && servisler.includes(a.servis);
  const etkin = a.mod === 'canli' && !canli_hazir ? { mod: 'kapali', servis: '' } : a;
  return { ...etkin, servisler, canli_hazir };
}
function ayarla(sube, id, mod, servis, testServisleri) {
  if (mod === 'canli' && (process.env.ECZAM_DEMO === '1' || !Object.hasOwn(depoServisleri(testServisleri), servis))) {
    throw new DepoFaturaHatasi('Doğrulanmış canlı depo bağlantısı henüz tanımlı değil');
  }
  ayarYaz(anahtar(sube, id), JSON.stringify({ mod, servis: mod === 'canli' ? servis : '' }));
}

function aralikGecerliMi(bas, bit) {
  if (typeof bas !== 'string' || typeof bit !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(bas) || !/^\d{4}-\d{2}-\d{2}$/.test(bit)) return false;
  const b = new Date(bas + 'T00:00:00Z');
  const s = new Date(bit + 'T00:00:00Z');
  return !Number.isNaN(+b) && !Number.isNaN(+s) && b.toISOString().slice(0, 10) === bas && s.toISOString().slice(0, 10) === bit &&
    bas <= bit && bit <= yerelGun() && s - b < 31 * 86400000;
}

function denemeOnizle(tarih) {
  return { onizleme: true, eklenen: [], zaten_var: 0, hatalar: [], belgeler: [
    { fatura_no: 'DENEME-001', tarih, toplam: 120.5, para_birimi: 'TRY' }
  ] };
}

async function faturalariGetir({ subeId, id, servis, baslangic, bitis }, testServisleri) {
  const servisler = depoServisleri(testServisleri);
  const adaptor = Object.hasOwn(servisler, servis) ? servisler[servis] : null;
  if (!adaptor?.faturalariGetir) throw new DepoFaturaHatasi('Canlı depo bağlantısı kurulmamış');
  const signal = AbortSignal.timeout(20000);
  try {
    const dosyalar = await adaptor.faturalariGetir({ subeId, tedarikciId: id, baslangic, bitis, signal });
    if (!Array.isArray(dosyalar) || dosyalar.length > 100 ||
        dosyalar.some((b) => !Buffer.isBuffer(b) || !b.length || b.length > 5 * 1024 * 1024) ||
        dosyalar.reduce((t, b) => t + b.length, 0) > 25 * 1024 * 1024) throw new DepoFaturaHatasi('Depo fatura listesi geçersiz veya çok büyük');
    return dosyalar;
  } catch (err) {
    if (err instanceof DepoFaturaHatasi) throw err;
    throw new DepoFaturaHatasi(signal.aborted ? 'Depo fatura isteği zaman aşımına uğradı' : 'Depodan fatura alınamadı');
  }
}

module.exports = { DepoFaturaHatasi, durum, ayarla, aralikGecerliMi, denemeOnizle, faturalariGetir };
