// Alış faturasının borcu hangi tedarikçi kartına yazılacak? Yalnız vergi numarası tek karta uyuyorsa kendiliğinden bulunur;
// ad benzerliği öneridir, kararı kullanıcı verir.
const { db } = require('./db');
const { katla } = require('./odemeSekli');

const KOD = 'tedarikci_secin';
const vknOku = (deger) => {
  const v = String(deger ?? '').replace(/\D/g, '');
  return /^\d{10,11}$/.test(v) ? v : null;
};
const vknKartlari = (vkn) => (vkn ? db.prepare('SELECT id, firma_adi FROM tedarikciler WHERE vergi_no = ? ORDER BY id').all(vkn) : []);

function tekEslesen(f) {
  const kartlar = vknKartlari(vknOku(f?.tedarikci_vkn));
  return kartlar.length === 1 ? kartlar[0] : null;
}

const cokEslesen = (f) => vknKartlari(vknOku(f?.tedarikci_vkn)).length > 1;

// Unvandaki ortak sözcükler benzerlik sayılmaz ("ecza deposu" her depoda var)
const ORTAK = new Set(['ecza', 'eczane', 'depo', 'deposu', 'depoculuk', 'ilac', 'dagitim', 'pazarlama', 'ticaret', 'tic', 'sanayi', 'san', 'anonim', 'limited', 'ltd', 'sti', 'sirketi', 'as', 'a', 's', 've']);
const sozcukler = (ad) => katla(ad).split(/[^a-z0-9]+/).filter((s) => s.length > 1 && !ORTAK.has(s));

// Seçim penceresinin verisi: kart listesi, aynı numaralı kartlar ve adı benzeyenler önce
function secenekler(f) {
  const vkn = vknOku(f.tedarikci_vkn);
  const ayni = new Set(vknKartlari(vkn).map((t) => t.id));
  const aranan = new Set(sozcukler(f.tedarikci_ad));
  const kartlar = db.prepare('SELECT id, firma_adi, vergi_no FROM tedarikciler').all().map((t) => ({
    ...t, ayni_vkn: ayni.has(t.id), benzer: sozcukler(t.firma_adi).some((s) => aranan.has(s))
  }));
  const puan = (t) => (t.ayni_vkn ? 2 : t.benzer ? 1 : 0);
  kartlar.sort((a, b) => puan(b) - puan(a) || a.firma_adi.localeCompare(b.firma_adi, 'tr'));
  return { ad: String(f.tedarikci_ad || '').trim(), vkn, ayni_vkn: ayni.size, tutar: f.toplam ?? null, kartlar };
}

function secimIste(f) {
  const bilgi = secenekler(f);
  return {
    error: bilgi.ayni_vkn > 1
      ? 'Tedarikçiyi seçin. Bu vergi numarası birden çok tedarikçi kartında kayıtlı; borç yazılmadan stoğa alınmaz.'
      : 'Tedarikçiyi seçin. Bu faturanın tedarikçi kartı bulunamadı; borç yazılmadan stoğa alınmaz.',
    kod: KOD, tedarikci: bilgi
  };
}

// Ekrandaki seçim: { id }, { id, vkn_ekle: true } ya da { yeni: { firma_adi, vergi_no } }. Açık işlem içinde çağrılır.
function secimUygula(secim, f) {
  if (!db.isTransaction) throw new Error('Tedarikçi seçimi için açık işlem gerekli');
  const hata = (error, durum = 400) => ({ hata: { error }, durum });
  if (typeof secim !== 'object' || secim === null || Array.isArray(secim)) return hata('Tedarikçi seçimi geçersiz');
  if (secim.yeni !== undefined) {
    const y = secim.yeni;
    if (typeof y !== 'object' || y === null || typeof y.firma_adi !== 'string' || !y.firma_adi.trim() || y.firma_adi.length > 200) return hata('Yeni tedarikçinin firma adını yazın');
    const yazilan = String(y.vergi_no ?? '').trim();
    const vkn = vknOku(yazilan);
    if (yazilan && !vkn) return hata('Vergi/TC kimlik no 10 veya 11 haneli olmalı');
    const var_ = vknKartlari(vkn)[0];
    if (var_) return hata(`Bu vergi numarası "${var_.firma_adi}" kartında kayıtlı; listeden onu seçin.`, 409);
    return { id: Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run(y.firma_adi.trim(), vkn).lastInsertRowid) };
  }
  if (!Number.isSafeInteger(secim.id) || secim.id <= 0) return hata('Tedarikçi seçimi geçersiz');
  const kart = db.prepare('SELECT id, vergi_no FROM tedarikciler WHERE id = ?').get(secim.id);
  if (!kart) return hata('Tedarikçi bulunamadı', 404);
  const vkn = vknOku(f.tedarikci_vkn);
  if (secim.vkn_ekle === true && vkn && !vknOku(kart.vergi_no) && !vknKartlari(vkn).length) {
    db.prepare('UPDATE tedarikciler SET vergi_no = ? WHERE id = ?').run(vkn, kart.id);
  }
  return { id: kart.id };
}

module.exports = { KOD, vknOku, tekEslesen, cokEslesen, secenekler, secimIste, secimUygula };
