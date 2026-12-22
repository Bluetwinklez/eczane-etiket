// Yüzlerce tablolu yedekte yol gösterme: hangi tablo ürün/müşteri/tedarikçi olabilir, hangisi boş ya da
// sistem tablosudur; okunan tabloda silinmiş/pasif kaydı işaretleyen sütun hangisidir.
const V = require('./veriTasima');
const { hucreOkuyucu } = require('./veriTurleri');

const tabloAdi = (kaynak) => String(kaynak || '').split('›').pop().trim().replace(/^[^.]*\./, '');
const SISTEM = /^(?:sys|ms|dt|aspnet|temp|tmp|bak|yedek|log|efmigrationshistory|sysdiagrams)(?: |$)|^(?:sysdiagrams|dtproperties|efmigrationshistory|tmp|temp)|(?:^| )(?:log|logs|loglar|loglari|yedek|yedegi|bak|backup|old|eski|temp|tmp|gecici|migration|migrations|versiyon|version|lisans|session|oturum|yetki|yetkiler|yetkileri|menu|ayar|ayarlar|ayarlari|parametre|parametreler|kullanici|kullanicilar|sablon|sablonlar)(?: |$)/;

const HAREKET_ADI = /hareket|hrk|detay|kalem|fatura|siparis|recete|satislar|tahsilat/;

// Özet listesine onerilen (tür), oneri_nedeni ve grup ('bos' | 'sistem' | null) ekler. Yalnız veritabanı tabloları.
function tabloOnerileri(ozetler) {
  const vt = ozetler.filter((t) => t.nesne_turu);
  for (const t of vt) {
    t.grup = t.toplam_satir === 0 ? 'bos' : SISTEM.test(V.kucuk(tabloAdi(t.kaynak))) ? 'sistem' : null;
  }
  const adaylar = vt.filter((t) => !t.grup && t.toplam_satir > 0 && !t.onizleme_hatasi && t.oneri_turu)
    .map((t) => ({ ...t, tur: t.oneri_turu, eslestirme: t.oneriler[t.oneri_turu], satir_sayisi: t.toplam_satir }))
    .filter((t) => new Set(Object.values(t.eslestirme)).size >= 2 && !V.hareketListesiMi(t.basliklar) && !HAREKET_ADI.test(V.kucuk(tabloAdi(t.kaynak))));
  for (const o of V.otomatikSecim(adaylar)) {
    const t = vt.find((x) => x.id === o.id);
    const alanlar = [...new Set(Object.values(o.eslestirme))].slice(0, 5).map((a) => V.alanEtiketi(a).toLocaleLowerCase('tr-TR').replace(/^skt/, 'SKT').replace(/^tc /, 'TC '));
    t.onerilen = o.tur;
    t.oneri_nedeni = `${alanlar.join(', ')} sütunları var, ${t.toplam_satir.toLocaleString('tr-TR')} satır`;
  }
  return ozetler;
}

const SILINDI = /^(?:is|b)?(?:silindi|silinmis|silik|deleted|iptal|iptaledildi|pasif|passive)(?:mi)?$/;
const AKTIF = /^(?:is|b)?(?:aktif|active)(?:mi)?$/;
const DURUM = /^(?:kayit|kart|cari|musteri|hasta)?(?:durum|durumu|status|state)$/;
const EVET = new Set(['1', '-1', 'true', 'evet', 'e', 'x', 'y', 'yes', 's', 'd', 'p', 'silindi', 'silinmis', 'pasif', 'iptal']);
const HAYIR = new Set(['0', 'false', 'hayir', 'h', 'n', 'no', 'p', 'pasif']);
const PASIF_SOZ = new Set(['pasif', 'silindi', 'silinmis', 'iptal', 'kapali', 'passive', 'inactive', 'deleted', 'kullanim disi']);

// Dışarıda bırakılabilecek satırlar: [{ sutun, baslik, deger, etiket, adet, toplam, belirsiz }]
function bayrakOnerileri(t) {
  const oku = hucreOkuyucu(t);
  const sonuc = [];
  t.basliklar.forEach((baslik, i) => {
    const b = V.kucuk(baslik).replace(/ /g, '');
    const cins = SILINDI.test(b) ? 'silindi' : AKTIF.test(b) ? 'aktif' : DURUM.test(b) ? 'durum' : null;
    if (!cins) return;
    const sayim = new Map();
    for (const s of t.satirlar) {
      const ham = oku(s, i);
      const deger = V.bayrakDegeri(ham);
      if (!deger) continue;
      const k = sayim.get(deger);
      if (k) k.adet++;
      else if (sayim.size >= 12) return; // çok çeşitli değer: işaret sütunu değil
      else sayim.set(deger, { adet: 1, etiket: String(ham).trim().slice(0, 60) });
    }
    const degerler = [...sayim.keys()].map((d) => V.kucuk(d) || d);
    const harfli = degerler.length > 1 && degerler.every((d) => ['a', 'p'].includes(d));
    const sayisal = cins === 'durum' && sayim.size > 1 && sayim.size <= 4 && degerler.every((d) => /^\d$/.test(d));
    for (const [deger, k] of sayim) {
      const d = V.kucuk(deger) || deger;
      const uygun = cins === 'silindi' ? EVET.has(d) || deger === '-1' : cins === 'aktif' ? HAYIR.has(d) : PASIF_SOZ.has(d) || (harfli && d === 'p');
      if (uygun || sayisal) sonuc.push({ sutun: i, baslik, deger, etiket: k.etiket, adet: k.adet, toplam: t.satirlar.length, belirsiz: !uygun });
    }
  });
  return sonuc.slice(0, 12);
}

module.exports = { tabloOnerileri, bayrakOnerileri };
