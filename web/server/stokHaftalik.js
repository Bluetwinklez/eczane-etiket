// Haftalik stok uyarisi: bu hafta YENI "bitecek / tukenen" ve "SKT riskli" olan urunler.
// Haftada bir (ilk istendiginde) Stok Analizi'nden (son 30 gun) liste alinir, onceki haftanin listesiyle
// karsilastirilir ve ayarlarda saklanir; ayni hafta icinde tekrar hesaplanmaz. Bildirim merkezinde gosterilir.
const { ayarOku, ayarYaz } = require('./db');
const { stokAnalizi } = require('./stokAnalizi');
const { yerelGun } = require('./zaman');

// Haftanin pazartesi gunu (YYYY-MM-DD)
function haftaBasi(gun) {
  const d = new Date(gun + 'T00:00:00Z');
  const fark = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - fark);
  return d.toISOString().slice(0, 10);
}

const anahtar = (subeId) => 'stok_haftalik:' + subeId;

function oku(subeId) {
  try {
    const v = JSON.parse(ayarOku(anahtar(subeId)) || 'null');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

const idListesi = (v) => (Array.isArray(v) ? v.filter((x) => Number.isSafeInteger(x)) : []);

function haftalikStok(subeId, bugun = yerelGun()) {
  const hafta = haftaBasi(bugun);
  const kayit = oku(subeId);
  if (kayit && kayit.hafta === hafta) return kayit;
  const v = stokAnalizi(subeId, 30, bugun);
  const bitecek = v.urunler.filter((u) => u.etiketler.includes('bitecek') || u.etiketler.includes('tukendi')).map((u) => u.id);
  const skt = v.urunler.filter((u) => u.etiketler.includes('skt_riskli')).map((u) => u.id);
  const oncekiB = new Set(kayit ? idListesi(kayit.bitecek) : []);
  const oncekiS = new Set(kayit ? idListesi(kayit.skt) : []);
  const ad = new Map(v.urunler.map((u) => [u.id, u.ad]));
  const yeniB = bitecek.filter((id) => !oncekiB.has(id));
  const yeniS = skt.filter((id) => !oncekiS.has(id));
  const yeni = {
    hafta,
    bitecek,
    skt,
    yeni_bitecek: yeniB.length,
    yeni_skt: yeniS.length,
    // Bildirimde ilk birkac urunun adi gosterilir
    ornek: [...yeniB, ...yeniS].slice(0, 3).map((id) => ad.get(id)).filter(Boolean)
  };
  ayarYaz(anahtar(subeId), JSON.stringify(yeni));
  return yeni;
}

module.exports = { haftalikStok, haftaBasi };
