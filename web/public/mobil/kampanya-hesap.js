/* global module */
// Kampanya kuralı tek yerde durur: kasada sunucu (server/kampanyalar.js), bağlantı yokken telefon aynı kodla hesaplar.
(function (global) {
  'use strict';

  const yuvarla = (n) => Math.round(n * 100) / 100;

  // Receteli ilaclarin fiyati mevzuatla belirlenir; kampanyalar onlara uygulanmaz.
  function uygunMu(kampanya, ilac) {
    if (ilac.receteli) return false;
    switch (kampanya.hedef_tip) {
      case 'tumu':
        return true;
      case 'urun':
        return Number(kampanya.hedef_deger) === ilac.id;
      case 'kategori':
        return (
          !!ilac.kategori &&
          ilac.kategori.toLocaleLowerCase('tr-TR') === String(kampanya.hedef_deger || '').toLocaleLowerCase('tr-TR')
        );
      case 'urun_tipi':
        return (ilac.urun_tipi || 'ilac') === kampanya.hedef_deger;
      default:
        return false;
    }
  }

  function indirimi(kampanya, birimFiyat, adet) {
    if (kampanya.tip === 'yuzde') {
      return yuvarla(birimFiyat * Math.min(adet, kampanya.skt_adet ?? adet) * (Number(kampanya.indirim_yuzdesi) / 100));
    }
    if (kampanya.tip === 'x_al_y_ode') {
      const al = Number(kampanya.al_adet);
      const ode = Number(kampanya.ode_adet);
      if (!(al > ode && ode >= 1)) return 0;
      const bedava = Math.floor(adet / al) * (al - ode);
      return yuvarla(bedava * birimFiyat);
    }
    return 0;
  }

  // Her kalem icin en yuksek indirimi saglayan tek kampanya secilir (kampanyalar birlesmez).
  function enIyi(ilac, adet, kampanyalar) {
    let secilen = null;
    let indirim = 0;
    for (const k of kampanyalar) {
      if (!uygunMu(k, ilac)) continue;
      const adayAdet = Math.max(0, adet - (k.skt_oncesi_adet || 0));
      const tutar = indirimi(k, ilac.satis_fiyati, adayAdet);
      if (tutar > indirim) {
        indirim = tutar;
        secilen = k;
      }
    }
    return { kampanya: secilen, indirim };
  }

  // Sepetin tamamini hesaplar: kalem bazli kampanya indirimi, ardindan satis
  // geneline uygulanan yuzde indirim.
  function sepet(hazirlanmis, indirimYuzdesi, kampanyalar) {
    const kalemler = hazirlanmis.map(({ ilac, adet }) => {
      const brut = yuvarla(ilac.satis_fiyati * adet);
      const { kampanya, indirim } = enIyi(ilac, adet, kampanyalar);
      return {
        ilac,
        adet,
        brut,
        kalem_indirimi: indirim,
        net: yuvarla(brut - indirim),
        kampanya_id: kampanya ? kampanya.id : null,
        kampanya_adi: kampanya ? kampanya.ad : null
      };
    });
    const araToplam = yuvarla(kalemler.reduce((t, k) => t + k.brut, 0));
    const kampanyaIndirimiToplam = yuvarla(kalemler.reduce((t, k) => t + k.kalem_indirimi, 0));
    const indirimTutari = yuvarla((araToplam - kampanyaIndirimiToplam) * (indirimYuzdesi / 100));
    return {
      kalemler,
      ara_toplam: araToplam,
      kampanya_indirimi: kampanyaIndirimiToplam,
      indirim_tutari: indirimTutari,
      toplam_tutar: yuvarla(araToplam - kampanyaIndirimiToplam - indirimTutari)
    };
  }

  // Telefondaki listede sonradan başlayacak kampanyalar da bulunur; o gün geçerli olanlar seçilir.
  // SKT kampanyasının indirimi partide kalan kutuya bağlıdır: bağlantı yokken hesaplanamaz (skt).
  function gundekiler(kampanyalar, gun) {
    const gecerli = kampanyalar.filter((k) => (!k.baslangic || k.baslangic <= gun) && (!k.bitis || k.bitis >= gun));
    return { sabit: gecerli.filter((k) => !k.skt), skt: gecerli.filter((k) => k.skt) };
  }

  const api = { uygunMu, indirimi, sepet, gundekiler };
  global.KampanyaHesap = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
