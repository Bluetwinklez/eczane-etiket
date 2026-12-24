// İyimser eşzamanlılık: form açıldığındaki değerler (govde.onceki) kayıttakiyle tutmuyorsa başka bir sekme ya da
// kullanıcı bu arada kaydetmiştir. Eski formun tamamı onun değişikliğini sessizce geri yazmasın diye kayıt reddedilir.
// Zaman damgası yerine değer karşılaştırılır: aynı saniyedeki iki kayıt da yakalanır. "onceki" yoksa denetim yapılmaz.
const bosMu = (v) => v === undefined || v === null || v === '';

// alanlar: { alan: { baslik, tur: 'metin' | 'sayi' | 'evet_hayir', bos } }
function karsilastirilan({ tur, bos = '' }, v) {
  if (tur === 'evet_hayir') return String(Boolean(Number(v)));
  if (bosMu(v)) return bos;
  if (tur === 'sayi') return Number.isFinite(Number(v)) ? String(Math.round(Number(v) * 100) / 100) : String(v);
  return String(v).trim();
}

function degisenAlanlar(alanlar, kayit, onceki) {
  if (!onceki || typeof onceki !== 'object' || Array.isArray(onceki)) return [];
  return Object.entries(alanlar)
    .filter(([alan, tanim]) => Object.hasOwn(onceki, alan) && karsilastirilan(tanim, onceki[alan]) !== karsilastirilan(tanim, kayit[alan]))
    .map(([alan, { baslik }]) => ({ alan, baslik, onceki: onceki[alan] ?? null, guncel: kayit[alan] ?? null }));
}

module.exports = { degisenAlanlar };
