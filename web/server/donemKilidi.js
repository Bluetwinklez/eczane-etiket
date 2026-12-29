// Donem kilidi: muhasebeye kapatilan donemin (kilit tarihi dahil, o gune kadar) kayitlari sonradan
// eklenemez, degistirilemez, silinemez. Yalnizca yonetici kilit tarihini ileri ya da geri alabilir.
// Kapsam: giderler, tedarikci cari hareketleri, cek/senet, alis faturasi duzeltme/silme.
// Mal kabul ve satis bugune yazildigi icin etkilenmez (gec gelen faturanin stoga girmesi engellenmez).
const { ayarOku, ayarYaz } = require('./db');
const { yerelGun } = require('./zaman');

const ANAHTAR = 'donem_kilidi';
const GUN = /^\d{4}-\d{2}-\d{2}$/;

function kilitTarihi() {
  const v = ayarOku(ANAHTAR);
  return typeof v === 'string' && GUN.test(v) ? v : null;
}

// gun: YYYY-AA-GG (ya da tarih-saat; ilk 10 karakter kullanilir)
function kilitliMi(gun) {
  const kilit = kilitTarihi();
  const g = typeof gun === 'string' ? gun.slice(0, 10) : '';
  return Boolean(kilit && GUN.test(g) && g <= kilit);
}

const mesaj = () =>
  `${kilitTarihi().split('-').reverse().join('.')} tarihine kadarki dönem kilitli (muhasebeye kapatıldı). ` +
  'Bu tarihten sonraki bir tarih kullanın ya da yönetici dönem kilidini geri alsın.';

// Gunlerden biri kilitliyse hata metni ve kilit tarihi, degilse null (yaniti yazmayan ortak kayit islevleri icin)
const kilitHatasi = (...gunler) => (gunler.some(kilitliMi) ? { hata: mesaj(), donem_kilidi: kilitTarihi() } : null);

// Gunlerden biri kilitliyse 409 yazar ve true doner (cagiran hemen return eder)
function kilitliyseReddet(res, ...gunler) {
  const kilit = kilitHatasi(...gunler);
  if (!kilit) return false;
  res.status(409).json({ error: kilit.hata, donem_kilidi: kilit.donem_kilidi });
  return true;
}

function kilitAyarla(tarih) {
  if (tarih === null || tarih === '') {
    ayarYaz(ANAHTAR, '');
    return null;
  }
  if (typeof tarih !== 'string' || !GUN.test(tarih) || Number.isNaN(Date.parse(tarih + 'T00:00:00Z')) || new Date(tarih + 'T00:00:00Z').toISOString().slice(0, 10) !== tarih) {
    throw Object.assign(new Error('Kilit tarihi geçersiz'), { status: 400 });
  }
  // Bugun ve sonrasi kilitlenemez: gunun satis ve kasa islemleri surer
  if (tarih >= yerelGun()) throw Object.assign(new Error('Dönem kilidi en geç dünün tarihi olabilir'), { status: 400 });
  ayarYaz(ANAHTAR, tarih);
  return tarih;
}

// Ekranda kapalı düğmenin yanında yazılan neden; dönem açıksa null
const kilitNedeni = (tarih) => (kilitliMi(tarih) ? `Dönem kilitli (${kilitTarihi().split('-').reverse().join('.')}): bu fatura işlenemez.` : null);

module.exports = { kilitNedeni, kilitTarihi, kilitliMi, kilitHatasi, kilitliyseReddet, kilitAyarla };
