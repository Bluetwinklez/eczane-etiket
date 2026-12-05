// Kaba kuvvet sifre denemelerine karsi: ayni IP + kullanici adi icin
// PENCERE_MS icinde MAKS_DENEME basarisiz girisden sonra gecici kilit. Ayrica hesap bazinda
// (IP'den bagimsiz) HESAP_MAKS_DENEME: farkli adreslerden dagitik denemeler de durur.
const MAKS_DENEME = 5;
const HESAP_MAKS_DENEME = 20;
const PENCERE_MS = 15 * 60 * 1000;

const denemeler = new Map();

function anahtar(ip, kullaniciAdi) {
  return `${ip}|${String(kullaniciAdi).slice(0, 100).toLowerCase()}`;
}

const hesapAnahtari = (kullaniciAdi) => `hesap|${String(kullaniciAdi).slice(0, 100).toLowerCase()}`;

function kalan(k, sinir) {
  const kayit = denemeler.get(k);
  if (!kayit) return 0;
  if (Date.now() - kayit.ilk > PENCERE_MS) {
    denemeler.delete(k);
    return 0;
  }
  if (kayit.sayi < sinir) return 0;
  return Math.ceil((kayit.ilk + PENCERE_MS - Date.now()) / 1000);
}

function kilitliMi(ip, kullaniciAdi) {
  return Math.max(kalan(anahtar(ip, kullaniciAdi), MAKS_DENEME), kalan(hesapAnahtari(kullaniciAdi), HESAP_MAKS_DENEME));
}

function say(k) {
  const kayit = denemeler.get(k);
  if (!kayit || Date.now() - kayit.ilk > PENCERE_MS) {
    // Bellek sinirsiz buyumesin (cok sayida farkli kullanici adi denenirse)
    if (denemeler.size >= 50000) denemeler.delete(denemeler.keys().next().value);
    denemeler.set(k, { sayi: 1, ilk: Date.now() });
  } else {
    kayit.sayi += 1;
  }
}

function basarisizKaydet(ip, kullaniciAdi) {
  say(anahtar(ip, kullaniciAdi));
  say(hesapAnahtari(kullaniciAdi));
}

function sifirla(ip, kullaniciAdi) {
  denemeler.delete(anahtar(ip, kullaniciAdi));
  denemeler.delete(hesapAnahtari(kullaniciAdi));
}

const temizlik = setInterval(() => {
  const simdi = Date.now();
  for (const [k, kayit] of denemeler) {
    if (simdi - kayit.ilk > PENCERE_MS) denemeler.delete(k);
  }
}, PENCERE_MS);
temizlik.unref();

module.exports = { kilitliMi, basarisizKaydet, sifirla, MAKS_DENEME, HESAP_MAKS_DENEME };
