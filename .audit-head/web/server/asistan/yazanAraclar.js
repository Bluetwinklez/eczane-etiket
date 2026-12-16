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
const para = (tutar) => tutar == null ? null : tutar.toLocaleString('tr-TR', { maximumFractionDigits: 20 }) + ' TL';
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

function yazanAraclar({ yaz, sema, metin, adet, kimlik, hata, YONETIM, TUMU }) {
  const faturaId = kimlik('Fatura numarası');
  const urunId = kimlik('Ürün numarası');
  const siparisId = kimlik('Sipariş numarası');
  const secim = (description, tablo) => ({ type: 'string', enum: Object.keys(tablo), description });
  const yazma = (ad, baslik, aciklama, roller, sema, sayfa, onizle, uygula, { palet = false } = {}) => ({
    ...yaz(ad, baslik, aciklama, roller, sema, onizle, uygula), sayfa, pencereyeOzel: !palet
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
          hedef: [fatura.fatura_no, '#' + fatura.id, fatura.tedarikci_ad, toplam].filter(Boolean).join(' · ') };
      }),
      (baglam, plan) => rotaCagir(faturaGuncelle, baglam, plan.id, plan.govde));
  }

  function urun(ad, baslik, alan, etiket, kural, bicim = (x) => x) {
    return yazma('urun.' + ad, baslik, 'Ürün numarasını kullan.', YONETIM,
      sema({ ilac_id: urunId, [alan]: kural }), 'ilaclar',
      (baglam, girdi) => {
        if (!baglam.user.sube_id || db.prepare('SELECT 1 FROM subeler WHERE id <> ? LIMIT 1').get(baglam.user.sube_id)) {
          hata(403, 'Ortak ürün kataloğu birden fazla şubeyi etkilediği için asistanla düzenlenemez.');
        }
        const govde = { [alan]: girdi[alan] };
        return rotaCagir(ilacGuncelle, baglam, girdi.ilac_id, govde, (once, sonra) => ({
          id: once.id, hedef: `${once.ad} · #${once.id}`, surum: once, govde,
          fark: [fark(etiket, bicim(once[alan]), bicim(sonra[alan]))]
        }));
      },
      (baglam, plan) => rotaCagir(ilacGuncelle, baglam, plan.id, plan.govde));
  }

  return [
    fatura('vade-degistir', 'Fatura vadesini değiştir', 'vade_tarihi', 'Vade', metin('Tarih (YYYY-AA-GG)', 10), tarih),
    fatura('belge-tipi-degistir', 'Fatura belge tipini değiştir', 'belge_tipi', 'Belge tipi', secim('Belge tipi', BELGE), (x) => BELGE[x]),
    fatura('not-ekle', 'Faturaya not ekle', 'notlar', 'Not', metin('Eklenecek not', 300), undefined,
      ({ notlar }, f) => ({ notlar: [f.notlar, notlar.trim()].filter(Boolean).join('\n') })),
    fatura('onaylandi-yap', 'Faturayı onaylandı durumuna al', 'durum', 'Durum', null, (x) => DURUM[x],
      () => ({ onayla: true })),
    urun('kritik-stok-degistir', 'Ürünün kritik stok düzeyini değiştir', 'kritik_stok', 'Kritik stok',
      { ...adet('Kritik stok düzeyi', URUN_SINIRLARI.EN_BUYUK_ADET), minimum: 0 }),
    urun('raf-degistir', 'Ürünün raf yerini değiştir', 'raf_konumu', 'Raf yeri', { ...metin('Raf yeri (boş metin rafı kaldırır)', 40), minLength: 0 }),
    urun('fiyat-degistir', 'Ürünün satış fiyatını değiştir', 'satis_fiyati', 'Satış fiyatı',
      { type: 'number', minimum: 0, maximum: URUN_SINIRLARI.EN_YUKSEK_FIYAT, description: 'Satış fiyatı (TL)' }, para),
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
      ({ user }, plan) => gorevEkle(user, plan), { palet: true })
  ];
}

module.exports = { yazanAraclar, fark, tarih, para };
