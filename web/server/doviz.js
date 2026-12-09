// Dovizli nakit tahsilat: kurlar (yonetici elle girer ya da TCMB efektif alis kurundan alir),
// satista dovizin TL karsiligi ve para ustu hesabi.
const { ayarOku, ayarYaz } = require('./db');

const CINSLER = ['USD', 'EUR', 'GBP'];
const ANAHTAR = 'doviz_kurlari';
const y2 = (n) => Math.round(n * 100) / 100;
const y4 = (n) => Math.round(n * 10000) / 10000;

function kurlarOku() {
  let ham;
  try {
    ham = JSON.parse(ayarOku(ANAHTAR) || '{}') || {};
  } catch {
    ham = {};
  }
  const sonuc = {};
  for (const c of CINSLER) {
    const k = ham[c];
    sonuc[c] = k && Number(k.kur) > 0 ? { kur: Number(k.kur), guncelleme: k.guncelleme || null, kaynak: k.kaynak || 'elle' } : null;
  }
  return sonuc;
}

// kurlar: { USD: 34.5, EUR: null, ... }; null ya da '' o dovizi kapatir
function kurlarYaz(kurlar, kaynak = 'elle') {
  const mevcut = kurlarOku();
  const zaman = new Date().toISOString();
  for (const [c, v] of Object.entries(kurlar || {})) {
    if (!CINSLER.includes(c)) return { hata: `Bilinmeyen döviz: ${c}` };
    if (v === null || v === '') {
      mevcut[c] = null;
      continue;
    }
    const kur = Number(v);
    if (!Number.isFinite(kur) || kur <= 0 || kur > 10000) return { hata: `${c} kuru 0 ile 10.000 arasında olmalı` };
    mevcut[c] = { kur: y4(kur), guncelleme: zaman, kaynak };
  }
  ayarYaz(ANAHTAR, JSON.stringify(mevcut));
  return { kurlar: mevcut };
}

// TCMB gunluk kur dosyasi (today.xml): efektif alis (BanknoteBuying), yoksa doviz alis (ForexBuying)
function tcmbAyristir(xml) {
  const sonuc = {};
  for (const c of CINSLER) {
    const blok = new RegExp(`<Currency[^>]*CurrencyCode="${c}"[^>]*>([\\s\\S]*?)</Currency>`).exec(String(xml || ''));
    if (!blok) continue;
    const al = (etiket) => {
      const m = new RegExp(`<${etiket}>\\s*([0-9.,]+)\\s*</${etiket}>`).exec(blok[1]);
      return m ? Number(m[1].replace(',', '.')) : NaN;
    };
    const birim = Number((/<Unit>\s*(\d+)\s*<\/Unit>/.exec(blok[1]) || [])[1]) || 1;
    const kur = [al('BanknoteBuying'), al('ForexBuying')].find((n) => Number.isFinite(n) && n > 0);
    if (kur) sonuc[c] = y4(kur / birim);
  }
  return sonuc;
}

let fetchFn = (...a) => fetch(...a);
async function tcmbdenAl() {
  const yanit = await fetchFn('https://www.tcmb.gov.tr/kurlar/today.xml', { signal: AbortSignal.timeout(10000) });
  if (!yanit.ok) throw new Error(`TCMB yanıtı: ${yanit.status}`);
  const kurlar = tcmbAyristir(await yanit.text());
  if (!Object.keys(kurlar).length) throw new Error('TCMB dosyasında kur bulunamadı');
  return kurlarYaz(kurlar, 'tcmb');
}

// Satista doviz: { cins, tutar } -> { cins, tutar, kur, tl } ya da { hata }
function dovizHesapla(cins, tutarHam, odenecek) {
  if (!CINSLER.includes(cins)) return { hata: 'Geçersiz döviz cinsi' };
  const tutar = y2(Number(tutarHam));
  if (!(tutar > 0) || tutar > 1000000) return { hata: 'Döviz tutarı geçersiz' };
  const k = kurlarOku()[cins];
  if (!k) return { hata: `${cins} için kur tanımlı değil; yönetici kur girmeli` };
  const tl = y2(tutar * k.kur);
  if (tl + 0.009 < odenecek) return { hata: `${tutar} ${cins} (${tl.toFixed(2)} TL) ödenecek tutardan (${odenecek.toFixed(2)} TL) az` };
  return { cins, tutar, kur: k.kur, tl, para_ustu: y2(tl - odenecek) };
}

module.exports = { CINSLER, kurlarOku, kurlarYaz, tcmbAyristir, tcmbdenAl, dovizHesapla, _setFetch: (f) => (fetchFn = f) };
