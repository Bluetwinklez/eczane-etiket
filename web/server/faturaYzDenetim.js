// Yapay zekânın okuduğu başlık yazılmadan önce denetlenir: kendi sağlamasını tutturmayan vergi numarası faturaya girmez,
// fotoğrafta net seçilemeyen alanlar kullanıcıya sorulur.
const { db } = require('./db');
const { vknGecerli } = require('./faturaMetinCoz');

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
  return yakin.length === 1 ? null : 'Tedarikçinin vergi numarası yanlış okundu, boş bırakıldı; kâğıttan yazın.';
}

// Modelin "net göremedim" dediği dolu alanlar; fatura tarihi yoksa vade de karşılaştırılamaz
function netlikUyarilari(baslik, kalemler, eminDegil) {
  const alanlar = new Set((Array.isArray(eminDegil) ? eminDegil : []).filter((a) => Object.hasOwn(ALAN, a)));
  if (!baslik.tarih) alanlar.add('vade_tarihi');
  const sor = Object.keys(ALAN).filter((a) => alanlar.has(a) && (a === 'kalemler' ? kalemler.length : baslik[a] !== null && baslik[a] !== undefined));
  return sor.length ? [`Fotoğrafta net değil, kâğıtla karşılaştırın: ${sor.map((a) => ALAN[a].toLocaleLowerCase('tr-TR').replace('kdv', 'KDV')).join(', ')}.`] : [];
}

module.exports = { ALANLAR: Object.keys(ALAN), vknDenetle, netlikUyarilari };
