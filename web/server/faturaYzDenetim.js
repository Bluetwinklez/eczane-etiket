// Yapay zekânın okuduğu başlık yazılmadan önce denetlenir: kendi sağlamasını tutturmayan vergi numarası faturaya girmez,
// fotoğrafta net seçilemeyen alanlar kullanıcıya sorulur.
const { db } = require('./db');
const { vknGecerli } = require('./faturaMetinCoz');
const { yerelGun } = require('./zaman');

const ALAN = {
  tedarikci_ad: 'Tedarikçi adı', tedarikci_vkn: 'Tedarikçi vergi numarası', fatura_no: 'Fatura numarası', tarih: 'Fatura tarihi',
  vade_tarihi: 'Vade tarihi', kdv_haric: 'KDV hariç toplam', kdv: 'KDV tutarı', toplam: 'Genel toplam', kalemler: 'Ürün satırları'
};

// Tek rakamı farklı ya da yan yana iki rakamı yer değiştirmiş numara
function yakinMi(a, b) {
  const fark = [...a].flatMap((r, i) => (r === b[i] ? [] : [i]));
  return fark.length === 1 || (fark.length === 2 && fark[1] === fark[0] + 1 && a[fark[0]] === b[fark[1]] && a[fark[1]] === b[fark[0]]);
}

// Yanlış okunan numara yalnız kayıtlı tek bir tedarikçiye uyuyorsa düzeltilir; uymuyorsa tahmin edilmez, boş kalır.
function vknDenetle(baslik, qr = null) {
  const okunan = String(baslik.tedarikci_vkn ?? '').replace(/\D/g, '');
  if (okunan.length !== 10 || String(qr?.tedarikci_vkn ?? '').replace(/\D/g, '') === okunan) return null;
  const kartlar = new Set(db.prepare("SELECT vergi_no FROM tedarikciler WHERE vergi_no IS NOT NULL AND vergi_no <> ''").all()
    .map((t) => String(t.vergi_no).replace(/\D/g, '')));
  if (kartlar.has(okunan)) return null; // kartta da böyle yazıyorsa kullanıcının kaydı geçerlidir
  const yakin = [...kartlar].filter((v) => vknGecerli(v) && yakinMi(okunan, v));
  // Yanlış numara sağlamayı rastlantıyla tutturabilir: değiştirilmez, yalnız sorulur
  if (vknGecerli(okunan)) return yakin.length ? 'Tedarikçinin vergi numarası kayıtlı bir tedarikçininkinden bir iki hane farklı; kâğıtla karşılaştırın.' : null;
  baslik.tedarikci_vkn = yakin.length === 1 ? yakin[0] : null;
  // Adı birebir aynı tek kart varsa numara ondan alınır
  const ad = String(baslik.tedarikci_ad ?? '').trim().toLocaleLowerCase('tr-TR');
  const adas = ad ? db.prepare('SELECT firma_adi, vergi_no FROM tedarikciler').all().filter((t) => t.firma_adi.trim().toLocaleLowerCase('tr-TR') === ad) : [];
  if (yakin.length !== 1 && adas.length === 1 && vknGecerli(String(adas[0].vergi_no ?? ''))) {
    baslik.tedarikci_vkn = adas[0].vergi_no;
    return null;
  }
  return yakin.length === 1 ? null : 'Tedarikçinin vergi numarası yanlış okundu, boş bırakıldı; kâğıttan yazın.';
}

const yakinTutar = (a, b) => Math.abs(a - b) <= 0.05 + 1e-9;
const sayi = (d) => (d === null || d === undefined || d === '' ? NaN : Number(d));

// Belgenin kendi hesabı: miktar × fiyat = tutar, satırlar = KDV hariç, KDV'ler = KDV, ikisi = genel toplam.
// Hepsi kuruşu kuruşuna tutuyorsa yanlış okunmuş bir tutar olamaz. Mal fazlası hesaba girmediği için kanıtlanmaz.
function hesapTutuyor(b, kalemler) {
  if (!kalemler.length || ![b.kdv_haric, b.kdv, b.toplam].every((t) => sayi(t) > 0)) return false;
  let haric = 0;
  let kdv = 0;
  for (const k of kalemler) {
    const [tutar, oran] = [sayi(k.tutar), sayi(k.kdv_orani)];
    if (sayi(k.mf) > 0 || !(tutar > 0) || !(oran >= 0)) return false;
    if (!yakinTutar(sayi(k.miktar) * sayi(k.birim_fiyat) * (1 - (sayi(k.iskonto_orani) || 0) / 100), tutar)) return false;
    haric += tutar;
    kdv += tutar * oran / 100;
  }
  return yakinTutar(haric, sayi(b.kdv_haric)) && yakinTutar(kdv, sayi(b.kdv)) && yakinTutar(haric + kdv, sayi(b.toplam));
}

// Net görülmese de doğruluğu belgeden ya da kayıttan anlaşılan alanlar faturayı bekletmez (sahip kararı 2027-01-02).
// Fatura tarihi: yılı e-Fatura numarasıyla aynıysa ve son 60 günün içindeyse kabul edilir, bilgi notu kalır; değilse sorulur. Vade stoğu ve tutarı değiştirmediği için bekletmez, bilgi notu kalır.
function kanitliAlanlar(b, kalemler) {
  if (!hesapTutuyor(b, kalemler)) return new Set();
  const alanlar = new Set(['kdv_haric', 'kdv', 'toplam', 'kalemler', 'vade_tarihi']);
  const vkn = String(b.tedarikci_vkn ?? '');
  if (vknGecerli(vkn)) {
    alanlar.add('tedarikci_vkn');
    if (db.prepare('SELECT 1 FROM tedarikciler WHERE vergi_no = ?').get(vkn)) alanlar.add('tedarikci_ad');
  }
  // e-Fatura numarası: üç harf/rakam, yıl, dokuz hane; yılı fatura tarihiyle aynı olmalı
  const no = /^[A-Z0-9]{3}(20\d{2})\d{9}$/i.exec(String(b.fatura_no ?? ''));
  const tarih = String(b.tarih ?? '');
  if (no && no[1] === tarih.slice(0, 4)) {
    alanlar.add('fatura_no');
    if (tarih >= yerelGun(-60) && tarih <= yerelGun()) alanlar.add('tarih');
  }
  return alanlar;
}

// Modelin "net göremedim" dediği dolu alanlar; fatura tarihi yoksa vade de karşılaştırılamaz.
// Yalnız kanıtı olmayanlar sorulur; kanıtlı olanlar netlikNotu ile bilgi olarak kalır.
function netlikUyarilari(baslik, kalemler, eminDegil) {
  const alanlar = new Set((Array.isArray(eminDegil) ? eminDegil : []).filter((a) => Object.hasOwn(ALAN, a)));
  if (!baslik.tarih) alanlar.add('vade_tarihi');
  let kanitli = baslik.tarih ? kanitliAlanlar(baslik, kalemler) : new Set();
  // Numara da net değilse tarihin yılına tanıklık edemez
  if (alanlar.has('tarih') && (alanlar.has('fatura_no') || !kanitli.has('tarih'))) kanitli = new Set();
  const sor = Object.keys(ALAN).filter((a) => alanlar.has(a) && !kanitli.has(a) && (a === 'kalemler' ? kalemler.length : baslik[a] !== null && baslik[a] !== undefined));
  return sor.length ? [`Fotoğrafta net değil, kâğıtla karşılaştırın: ${sor.map((a) => ALAN[a].toLocaleLowerCase('tr-TR').replace('kdv', 'KDV')).join(', ')}.`] : [];
}

function netlikNotu(baslik, kalemler, eminDegil) {
  const bakilacak = ['fatura_no', 'tedarikci_vkn', 'tarih', 'vade_tarihi'].filter((a) => (Array.isArray(eminDegil) ? eminDegil : []).includes(a) && baslik[a]);
  if (!bakilacak.length || netlikUyarilari(baslik, kalemler, eminDegil).length) return null;
  return `Bilgi: ${bakilacak.map((a) => ALAN[a].toLocaleLowerCase('tr-TR')).join(', ')} fotoğrafta tam net değildi; kâğıttan kontrol edin.`;
}

module.exports = { ALANLAR: Object.keys(ALAN), vknDenetle, netlikUyarilari, netlikNotu, hesapTutuyor };
