const { db } = require('../db');
const { URUN_SINIRLARI } = require('../sabitler');
const { faturaGuncelle } = require('../routes/faturalar');
const { ilacGuncelle } = require('../routes/ilaclar');
const { siparisHazirla, siparisEkle, taslakGetir } = require('../routes/siparisler');
const { gorevHazirla, gorevEkle } = require('../routes/gorevler');

const BELGE = { alis: 'Alış', iade: 'İade', fiyat_farki: 'Fiyat farkı' };
const DURUM = { onaylandi: 'Onaylandı', okundu: 'Okundu', kontrol: 'Kontrol gerekli', hata: 'Hata', bekliyor: 'Bekliyor' };
const ONCELIK = { dusuk: 'Düşük', orta: 'Orta', yuksek: 'Yüksek' };
const FATURA_ALANLARI = {
  tedarikci_ad: 'Tedarikçi', tedarikci_vkn: 'VKN', fatura_no: 'Fatura numarası',
  tarih: 'Fatura tarihi', vade_tarihi: 'Vade', ettn: 'ETTN', para_birimi: 'Para birimi',
  kdv_haric: 'KDV hariç tutar', iskonto: 'İskonto', kdv: 'KDV', toplam: 'Toplam', notlar: 'Not'
};
const tarih = (gun) => gun?.split('-').reverse().join('.');
const para = (tutar) => tutar == null ? null : tutar.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 20 }) + ' TL';
const fark = (alan, once, sonra) => ({ alan, once: String(once ?? '—'), sonra: String(sonra ?? '—') });

// Yalnızca bu modüldeki izinli alanlarla, eşzamanlı HTTP işleyicilerini çağırır.
function rotaCagir(isleyici, { user }, id, body, onizle) {
  let durum = 200;
  const res = {
    set() { return this; },
    status(kod) { durum = kod; return this; },
    json(veri) {
      if (durum >= 400) throw Object.assign(new Error(veri.error), { status: durum });
      return veri;
    }
  };
  return isleyici({ user, params: { id }, body }, res, onizle);
}

// Tutar bir anda üç katına çıkıyor ya da üçte birine iniyorsa kartta yazıyla uyarılır (1.250 yerine 12,50 gibi yanlışlar).
const olaganDisi = (once, sonra) => (once > 0 && sonra >= 0 && (sonra >= once * 3 || sonra <= once / 3)
  ? `Olağan dışı değişim: ${para(once)} yerine ${para(sonra)} yazılacak. Tutarı kontrol edin.` : undefined);

// Adet için aynı uyarı: on katı, onda biri ya da çok büyük bir sıçrama (3 yerine 300, 14 yerine 0).
const adetUyarisi = (once, sonra, ad = 'stok') => {
  const eski = once ?? 0;
  const farkAdet = Math.abs(sonra - eski);
  const uzak = (eski > 0 && sonra >= eski * 10 && farkAdet >= 10) || (eski >= 5 && sonra <= eski / 10) || farkAdet >= 500 || (eski === 0 && sonra >= 50);
  return uzak ? `Olağan dışı değişim: ${ad} ${eski.toLocaleString('tr-TR')} iken ${sonra.toLocaleString('tr-TR')} olacak. Adedi kontrol edin.` : undefined;
};

function yazanAraclar({ yaz, sema, metin, adet, kimlik, hata, YONETIM, TUMU }) {
  const faturaId = kimlik('Fatura numarası');
  const urunId = kimlik('Ürün numarası');
  const siparisId = kimlik('Sipariş numarası');
  const secim = (description, tablo) => ({ type: 'string', enum: Object.keys(tablo), description });
  const yazma = (ad, baslik, aciklama, roller, sema, sayfa, onizle, uygula, { palet = false, kucuk = false, geri } = {}) => ({
    ...yaz(ad, baslik, aciklama, roller, sema, onizle, uygula), sayfa, pencereyeOzel: !palet, kucuk, geri
  });

  function fatura(ad, baslik, alan, etiket, kural, bicim = (x) => x, govde = (girdi) => ({ [alan]: girdi[alan] })) {
    return yazma('fatura.' + ad, baslik, 'Fatura numarasını kullan.', YONETIM,
      sema({ fatura_id: faturaId, ...(kural && { [alan]: kural }) }), 'faturalar',
      (baglam, girdi) => rotaCagir(faturaGuncelle, baglam, girdi.fatura_id, (f) => govde(girdi, f), (plan) => {
        const { fatura, kalemler, sonraki } = plan;
        if (alan === 'durum' && fatura.durum === 'onaylandi') hata(409, 'Fatura zaten onaylı.');
        const satirlar = [fark(etiket, bicim(fatura[alan]), bicim(sonraki[alan]))];
        if (alan !== 'durum' && fatura.durum !== sonraki.durum) {
          satirlar.push(fark('Durum', DURUM[fatura.durum], DURUM[sonraki.durum]));
        }
        for (const [digerAlan, ad] of Object.entries(FATURA_ALANLARI)) {
          if (digerAlan !== alan && fatura[digerAlan] !== sonraki[digerAlan]) {
            satirlar.push(fark(ad, fatura[digerAlan], sonraki[digerAlan]));
          }
        }
        if (alan !== 'durum' && fatura.onay_kontrol) satirlar.push(fark('Kontrol onayı', 'Kayıtlı', 'Kaldırılacak'));
        const toplam = fatura.toplam == null ? null
          : `${fatura.toplam.toLocaleString('tr-TR', { maximumFractionDigits: 20 })} ${fatura.para_birimi || 'TRY'}`;
        return { ...plan, id: fatura.id, govde: { ...plan.govde, revizyon: fatura.revizyon }, surum: [fatura, kalemler], fark: satirlar,
          uyari: alan === 'toplam' ? olaganDisi(fatura.toplam, sonraki.toplam) : undefined,
          hedef: [fatura.fatura_no, '#' + fatura.id, fatura.tedarikci_ad, toplam].filter(Boolean).join(' · ') };
      }),
      (baglam, plan) => rotaCagir(faturaGuncelle, baglam, plan.id, plan.govde),
      // Başka alanı da değiştiren (durumu kontrole alan) ya da sona ekleyen işlem tek adımda güvenle geri alınamaz
      { geri: ({ id, fark: satirlar, surum: [f] }) => (kural && alan !== 'notlar' && satirlar.length === 1 && f[alan] != null
        ? { ad: 'fatura.' + ad, girdi: { fatura_id: id, [alan]: f[alan] } } : null) });
  }

  function urun(ad, baslik, alan, etiket, kural, bicim = (x) => x, kucuk = false) {
    return yazma('urun.' + ad, baslik, 'Ürün numarasını kullan.', YONETIM,
      sema({ ilac_id: urunId, [alan]: kural }), 'ilaclar',
      (baglam, girdi) => {
        if (!baglam.user.sube_id || db.prepare('SELECT 1 FROM subeler WHERE id <> ? LIMIT 1').get(baglam.user.sube_id)) {
          hata(403, 'Ortak ürün kataloğu birden fazla şubeyi etkilediği için asistanla düzenlenemez.');
        }
        const govde = { [alan]: girdi[alan] };
        return rotaCagir(ilacGuncelle, baglam, girdi.ilac_id, govde, (once, sonra) => ({
          id: once.id, hedef: `${once.ad} · #${once.id}`, surum: once, govde,
          uyari: bicim === para ? olaganDisi(once[alan], sonra[alan]) : alan === 'kritik_stok' ? adetUyarisi(once[alan], sonra[alan], 'kritik stok') : undefined,
          fark: [fark(etiket, bicim(once[alan]), bicim(sonra[alan]))]
        }));
      },
      (baglam, plan) => rotaCagir(ilacGuncelle, baglam, plan.id, plan.govde),
      { kucuk, geri: ({ id, surum }) => (surum[alan] == null && kural.minLength !== 0 ? null
        : { ad: 'urun.' + ad, girdi: { ilac_id: id, [alan]: surum[alan] ?? '' } }) });
  }

  return [
    fatura('vade-degistir', 'Fatura vadesini değiştir', 'vade_tarihi', 'Vade', metin('Tarih (YYYY-AA-GG)', 10), tarih),
    fatura('no-degistir', 'Fatura numarasını değiştir', 'fatura_no', 'Fatura numarası', metin('Fatura numarası', 60)),
    fatura('tarih-degistir', 'Fatura tarihini değiştir', 'tarih', 'Fatura tarihi', metin('Tarih (YYYY-AA-GG)', 10), tarih),
    fatura('toplam-degistir', 'Fatura toplamını değiştir', 'toplam', 'Toplam',
      { type: 'number', minimum: 0, maximum: 1e9, description: 'Genel toplam' }, para),
    fatura('belge-tipi-degistir', 'Fatura belge tipini değiştir', 'belge_tipi', 'Belge tipi', secim('Belge tipi', BELGE), (x) => BELGE[x]),
    fatura('not-ekle', 'Faturaya not ekle', 'notlar', 'Not', metin('Eklenecek not', 300), undefined,
      ({ notlar }, f) => ({ notlar: [f.notlar, notlar.trim()].filter(Boolean).join('\n') })),
    fatura('onaylandi-yap', 'Faturayı onaylandı durumuna al', 'durum', 'Durum', null, (x) => DURUM[x],
      () => ({ onayla: true })),
    urun('kritik-stok-degistir', 'Ürünün kritik stok düzeyini değiştir', 'kritik_stok', 'Kritik stok',
      { ...adet('Kritik stok düzeyi', URUN_SINIRLARI.EN_BUYUK_ADET), minimum: 0 }, undefined, true),
    urun('raf-degistir', 'Ürünün raf yerini değiştir', 'raf_konumu', 'Raf yeri', { ...metin('Raf yeri (boş metin rafı kaldırır)', 40), minLength: 0 }, undefined, true),
    urun('fiyat-degistir', 'Ürünün satış fiyatını değiştir', 'satis_fiyati', 'Satış fiyatı',
      { type: 'number', minimum: 0, maximum: URUN_SINIRLARI.EN_YUKSEK_FIYAT, description: 'Satış fiyatı (TL)' }, para),
    urun('ad-degistir', 'Ürünün adını değiştir', 'ad', 'Ürün adı', metin('Ürün adı', 200)),
    urun('barkod-degistir', 'Ürünün barkodunu değiştir', 'barkod', 'Barkod', metin('Barkod', 50)),
    urun('alis-fiyati-degistir', 'Ürünün alış fiyatını değiştir', 'alis_fiyati', 'Alış fiyatı',
      { type: 'number', minimum: 0, maximum: URUN_SINIRLARI.EN_YUKSEK_FIYAT, description: 'Alış fiyatı (TL)' }, para),
    urun('kategori-degistir', 'Ürünün kategorisini değiştir', 'kategori', 'Kategori', metin('Kategori', 100)),
    yazma('siparis.taslak-olustur', 'Taslak sipariş oluştur', 'Tedarikçiyi ve ürünlerin adetlerini belirt.', YONETIM,
      sema({
        tedarikci_id: kimlik('Tedarikçi numarası'),
        kalemler: { type: 'array', minItems: 1, maxItems: 100, description: 'Sipariş kalemleri',
          items: sema({ ilac_id: urunId, istenen_adet: adet('Adet', URUN_SINIRLARI.EN_BUYUK_ADET) }) }
      }), 'siparisler',
      (_baglam, girdi) => {
        const plan = siparisHazirla(girdi);
        if (plan.hata) hata(plan.kod, plan.hata);
        return { ...plan, surum: [plan.tedarikci, plan.kalemler], hedef: plan.tedarikci.firma_adi,
          fark: [fark('Tedarikçi', null, plan.tedarikci.firma_adi),
            ...plan.kalemler.map(({ ilac, adet, fiyat }) => fark(ilac.ad, null, `${adet} adet × ${para(fiyat) ?? '—'}`))] };
      },
      ({ user }, plan) => ({ id: siparisEkle(user, plan) })),
    yazma('siparis.kalem-cikar', 'Taslak siparişten kalem çıkar', 'Taslak sipariş numarasını ve ürün numarasını kullan.', YONETIM,
      sema({ siparis_id: siparisId, ilac_id: urunId }), 'siparisler',
      ({ user }, { siparis_id, ilac_id }) => {
        const taslak = taslakGetir(user.sube_id, siparis_id);
        if (taslak.hata) hata(taslak.kod, taslak.hata);
        const kalemler = taslak.kalemler.filter((k) => k.ilac_id === ilac_id);
        if (!kalemler.length) hata(404, 'Ürün sipariş taslağında bulunamadı');
        if (kalemler.length === taslak.kalemler.length) hata(400, 'Taslak siparişte en az bir kalem kalmalı');
        return { id: siparis_id, ilac_id, hedef: '#' + siparis_id, surum: taslak,
          fark: kalemler.map((kalem) => fark(kalem.ilac_adi, kalem.istenen_adet, 0)) };
      },
      (_baglam, { id, ilac_id }) => {
        db.prepare('DELETE FROM siparis_kalemleri WHERE siparis_id = ? AND ilac_id = ?').run(id, ilac_id);
        return { id };
      }),
    yazma('gorev.ekle', 'Görev ekle', 'Hasta bilgisi içermeyen bir eczane içi görev oluştur.', TUMU,
      sema({ baslik: metin('Görev başlığı', 200),
        aciklama: metin('Açıklama', 2000), oncelik: secim('Öncelik', ONCELIK) }, ['baslik']), 'gorevler',
      ({ user }, girdi) => {
        const plan = gorevHazirla(user, girdi);
        if (plan.hata) hata(400, plan.hata);
        return { ...plan, fark: [fark('Başlık', null, plan.baslik), fark('Öncelik', null, ONCELIK[plan.oncelik]),
          ...(plan.aciklama ? [fark('Açıklama', null, plan.aciklama)] : [])] };
      },
      ({ user }, plan) => gorevEkle(user, plan), { palet: true, kucuk: true, geri: (_plan, { id }) => ({ ad: 'gorev.sil', girdi: { gorev_id: id } }) })
  ];
}

module.exports = { yazanAraclar, fark, tarih, para, olaganDisi, adetUyarisi };
