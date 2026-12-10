// Depo (tedarikci) cari ekstresi ile Alis Faturalari karsilastirmasi.
// Ekstre CSV/TXT: baslik satirinda Tarih ve Borc/Alacak (ya da Tutar) sutunlari, varsa Belge/Fatura No.
// Depo acisindan faturamiz "borc" (eczane borclanir), odeme ve iade "alacak" olarak yazilir.
const { satirBol, sayiCoz, tarihCoz, trFold } = require('./bankaEkstre');

const BASLIK = {
  tarih: ['belge tarihi', 'fatura tarihi', 'islem tarihi', 'tarih', 'date'],
  belge: ['fatura no', 'belge no', 'evrak no', 'fis no', 'belge numarasi', 'fatura numarasi', 'belge', 'evrak', 'invoice'],
  aciklama: ['aciklama', 'islem', 'description', 'detay'],
  borc: ['borc', 'debit'],
  alacak: ['alacak', 'credit'],
  tutar: ['tutar', 'amount']
};

function sutunBul(basliklar) {
  const k = basliklar.map((b) => trFold(b).replace(/[^a-z0-9 ]/g, '').trim());
  const bul = (adlar, haric = []) => {
    for (const ad of adlar) {
      const i = k.findIndex((b, j) => b === ad && !haric.includes(j));
      if (i >= 0) return i;
    }
    for (const ad of adlar) {
      const i = k.findIndex((b, j) => b.includes(ad) && !haric.includes(j));
      if (i >= 0) return i;
    }
    return -1;
  };
  const s = {};
  s.tarih = bul(BASLIK.tarih);
  s.belge = bul(BASLIK.belge, [s.tarih]);
  s.borc = bul(BASLIK.borc);
  s.alacak = bul(BASLIK.alacak);
  s.tutar = bul(BASLIK.tutar, [s.borc, s.alacak]);
  s.aciklama = bul(BASLIK.aciklama, [s.tarih, s.belge, s.borc, s.alacak, s.tutar]);
  return s;
}

// Fatura numarasi karsilastirmasi: bosluk, tire ve buyuk/kucuk harf farki yok sayilir
const noAnahtar = (n) => String(n || '').toLocaleUpperCase('tr-TR').replace(/[^0-9A-ZÇĞİÖŞÜ]/g, '');

// Excel tarihleri sayi olarak gelir (1900 duzeni, 1 = 1 Ocak 1900; 25569 = 1 Ocak 1970)
function excelTarihi(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 36526 || n > 73050) return null;
  return new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10);
}
// Excel okuyucusu hucreleri metin verir: "45810" gibi bes haneli (ondalikli olabilir) sayi Excel tarihidir
const tarihHucre = (v) => {
  if (typeof v === 'number') return excelTarihi(v);
  const m = typeof v === 'string' ? /^\s*(\d{5})(\.\d+)?\s*$/.exec(v) : null;
  return m ? excelTarihi(Number(m[1] + (m[2] || ''))) : tarihCoz(v);
};
// Hucre sayi ya da metin olabilir (Excel sayiyi sayi olarak verir; CSV'de "1.234,50" metindir)
const sayiHucre = (v) => (typeof v === 'number' ? (Number.isFinite(v) ? Math.round(v * 100) / 100 : null) : sayiCoz(v));

// Bir satiri (hucre dizisi) ekstre satirina cevirir; tarih ya da tutar yoksa null
function satirCoz(a, sutun) {
  const tarih = tarihHucre(a[sutun.tarih]);
  let borc = 0;
  let alacak = 0;
  if (sutun.borc >= 0 && sutun.alacak >= 0) {
    borc = Math.abs(sayiHucre(a[sutun.borc]) || 0);
    alacak = Math.abs(sayiHucre(a[sutun.alacak]) || 0);
  } else {
    const t = sayiHucre(a[sutun.tutar]) || 0;
    if (t > 0) borc = t;
    else alacak = -t;
  }
  if (!tarih || (!borc && !alacak)) return null;
  const metin = (i, sinir) => (i >= 0 && a[i] !== null && a[i] !== undefined ? String(a[i]).trim().slice(0, sinir) : '');
  return { tarih, belge_no: metin(sutun.belge, 60) || null, aciklama: metin(sutun.aciklama, 200), borc, alacak };
}

const SUTUN_YETERLI = (s) => s.tarih >= 0 && ((s.borc >= 0 && s.alacak >= 0) || s.tutar >= 0);
const EN_FAZLA_SATIR = 5000;

// Hucre satirlarindan (metin ya da Excel) ekstre: ilk 20 satirda baslik aranir
function satirlardanEkstre(hucreSatirlari) {
  let baslikNo = -1;
  let sutun = null;
  for (let i = 0; i < Math.min(20, hucreSatirlari.length) && baslikNo < 0; i++) {
    const adlar = hucreSatirlari[i].map((h) => (h === null || h === undefined ? '' : String(h)));
    if (adlar.filter(Boolean).length < 3) continue;
    const s = sutunBul(adlar);
    if (SUTUN_YETERLI(s)) {
      baslikNo = i;
      sutun = s;
    }
  }
  if (baslikNo < 0) return null;
  const sonuc = [];
  let atlanan = 0;
  for (const a of hucreSatirlari.slice(baslikNo + 1)) {
    if (!a.some((h) => h !== null && h !== undefined && String(h).trim() !== '')) continue;
    const s = satirCoz(a, sutun);
    if (!s) {
      atlanan++;
      continue;
    }
    sonuc.push(s);
    if (sonuc.length >= EN_FAZLA_SATIR) break;
  }
  return { satirlar: sonuc, atlanan };
}

const BASLIK_HATASI = 'Başlık satırı bulunamadı: "Tarih" ile "Borç" ve "Alacak" (ya da "Tutar") sütunları olmalı';

// Metin (CSV/TXT): ayirac (; sekme , |) en cok baslik bulduran olan secilir
// -> { satirlar: [{ tarih, belge_no, aciklama, borc, alacak }], atlanan } ya da { hata }
function depoEkstreAyristir(icerik) {
  const metin = String(icerik || '').replace(/^\uFEFF/, '');
  const satirlar = metin.split(/\r?\n/).filter((s) => s.trim());
  if (satirlar.length < 2) return { hata: 'Dosyada başlık ve en az bir satır olmalı' };
  for (const ayirac of [';', '\t', ',', '|']) {
    const r = satirlardanEkstre(satirlar.map((s) => satirBol(s, ayirac)));
    if (r && r.satirlar.length) return r;
  }
  return { hata: BASLIK_HATASI };
}

// Excel / HTML gibi dosyalardan okunan tablolar (veriOkuyucu): ekstre gibi gorunen ilk sayfa kullanilir
function depoEkstreTablolardan(tablolar) {
  for (const t of tablolar) {
    const r = satirlardanEkstre([t.basliklar, ...t.satirlar]);
    if (r && r.satirlar.length) return r;
  }
  return { hata: BASLIK_HATASI };
}

const gunFarki = (a, b) => Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000;

// Ekstre satirlari ile faturalar eslestirilir: once fatura no, sonra ayni tutar ve en fazla 3 gun tarih farki.
// Iade faturasi ekstrede alacak, alis ve fiyat farki borc tarafinda aranir.
function karsilastir(ekstre, faturalar) {
  const kalan = faturalar.map((f) => ({ ...f, _no: noAnahtar(f.fatura_no), _tutar: Math.round(Number(f.toplam || 0) * 100) / 100 }));
  const eslesen = [];
  const sadeceEkstrede = [];
  let odeme = 0;
  let odemeAdet = 0;
  const al = (i) => kalan.splice(i, 1)[0];
  for (const s of ekstre) {
    const iadeTarafi = s.alacak > 0;
    const tutar = iadeTarafi ? s.alacak : s.borc;
    const no = noAnahtar(s.belge_no);
    let i = no ? kalan.findIndex((f) => f._no && f._no === no) : -1;
    if (i < 0) {
      i = kalan.findIndex((f) => (f.belge_tipi === 'iade') === iadeTarafi && Math.abs(f._tutar - tutar) < 0.01 && f.tarih && gunFarki(f.tarih, s.tarih) <= 3);
    }
    if (i >= 0) {
      const f = al(i);
      const fark = Math.round(((f.belge_tipi === 'iade' ? -1 : 1) * f._tutar - (s.borc - s.alacak)) * 100) / 100;
      eslesen.push({ ekstre: s, fatura: { id: f.id, fatura_no: f.fatura_no, tarih: f.tarih, toplam: f.toplam, belge_tipi: f.belge_tipi }, fark });
    } else if (iadeTarafi && !no) {
      // Belge numarasi olmayan alacak satiri odemedir; fatura beklenmez
      odeme += s.alacak;
      odemeAdet += 1;
    } else sadeceEkstrede.push(s);
  }
  const yuvarla = (n) => Math.round(n * 100) / 100;
  return {
    eslesen,
    farkli: eslesen.filter((e) => Math.abs(e.fark) >= 0.01),
    sadece_ekstrede: sadeceEkstrede,
    sadece_bizde: kalan.map((f) => ({ id: f.id, fatura_no: f.fatura_no, tarih: f.tarih, toplam: f.toplam, belge_tipi: f.belge_tipi })),
    odeme: { adet: odemeAdet, toplam: yuvarla(odeme) },
    ozet: {
      ekstre_borc: yuvarla(ekstre.reduce((t, s) => t + s.borc, 0)),
      ekstre_alacak: yuvarla(ekstre.reduce((t, s) => t + s.alacak, 0))
    }
  };
}

module.exports = { depoEkstreAyristir, depoEkstreTablolardan, karsilastir, noAnahtar, excelTarihi };
