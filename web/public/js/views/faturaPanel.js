// Satın alma kontrol paneli, işlevli sekmeler ve ortak Ay Sonu Alış Özeti bileşeni (Paket 23).
// Saf veri sözleşmesi ve filtre/kart kurulum işlevleri Node testlerinde require ile,
// tarayıcıda window.FaturaPanel üzerinden faturalar.js, raporlar.js ve tedarikciler.js tarafından kullanılır.
/* global module */
(function (kok) {
  const HARIC_NEDENI = {
    onaysiz: 'Onay bekliyor', iptal: 'İptal edildi', okunamadi: 'Okunamadı', irsaliye: 'İrsaliye, tutarı faturasında', tarih: 'Tarihi okunamadı', para_birimi: 'Para birimi okunamadı',
    cari_tarih: 'Tarihi okunamadı', cari_para_birimi: 'Para birimi okunamadı', cari_tutar: 'Tutarı yazılmamış'
  };
  const haricNedeni = (kod) => (HARIC_NEDENI[kod] && typeof WebDil !== 'undefined' ? WebDil.t(HARIC_NEDENI[kod]) : HARIC_NEDENI[kod] || kod);
  const esc = (v) => {
    if (typeof UI !== 'undefined' && typeof UI.esc === 'function') return UI.esc(v);
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  const tlBicim = (n, kod = 'TRY') => {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return 'Hesaplanamadı';
    const num = Number(n);
    if (kod === 'TRY') {
      if (typeof UI !== 'undefined' && typeof UI.tl === 'function') return UI.tl(num);
      return `${num.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₺`;
    }
    try {
      return new Intl.NumberFormat('tr-TR', { style: 'currency', currency: kod }).format(num);
    } catch {
      return `${num.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${String(kod).replace(/[^\p{L}]/gu, "").slice(0, 3)}`; // kod elle yazılabilir; HTML olarak basılamaz
    }
  };

  const sayiBicim = (n) => {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return 'Hesaplanamadı';
    return Number(n).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
  };

  const raporKimlikNo = (k) => {
    if (typeof k === 'string') return k;
    if (k && typeof k === 'object' && typeof k.no === 'string') return k.no;
    return '';
  };

  const tarihBicim = (s) => {
    if (!s) return '—';
    if (typeof UI !== 'undefined' && typeof UI.tarih === 'function') return UI.tarih(s);
    const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}.${m[2]}.${m[1]}` : String(s);
  };

  const SUZGECLER = [
    ['bu_ay', 'Bu ay'],
    ['gecen_ay', 'Geçen ay'],
    ['bugun', 'Bugün'],
    ['dun', 'Dün'],
    ['bu_hafta', 'Bu hafta'],
    ['gecen_hafta', 'Geçen hafta'],
    ['son_30_gun', 'Son 30 gün'],
    ['son_90_gun', 'Son 90 gün'],
    ['son_6_ay', 'Son 6 ay'],
    ['bu_yil', 'Bu yıl'],
    ['gecen_yil', 'Geçen yıl'],
    ['ozel', 'Özel tarih aralığı']
  ];

  const SEKMELER = [
    ['liste', 'Faturalar'],
    ['onay', 'Onay Bekleyenler'],
    ['kalemler', 'Ürün Kalemleri'],
    ['tedarikciler', 'Tedarikçiler'],
    ['fiyat', 'Fiyat Geçmişi'],
    ['odemeler', 'Ödemeler ve Vadeler'],
    ['iadeler', '↩ İadeler'],
    ['eksik', 'Eksik Teslimatlar'],
    ['analizler', 'Analizler'],
    ['raporlar', 'Ay Sonu Raporu'],
    ['arsiv', 'Arşiv'],
    ['kuyruk', 'Çoklu belge'],
    ['depo', 'Depo karşılaştırma'],
    ['ekstre', 'Ekstre karşılaştır']
  ];

  const VADE_ARALIKLARI = [
    ['gecikmis', 'Gecikmiş'],
    ['bugun', 'Bugün'],
    ['yarin', 'Yarın'],
    ['7', 'Önümüzdeki 7 gün'],
    ['15', 'Önümüzdeki 15 gün'],
    ['30', 'Önümüzdeki 30 gün'],
    ['tumu', 'Bütün açık borçlar']
  ];

  function yerelBugun(simdi = new Date()) {
    if (typeof UI !== 'undefined' && typeof UI.bugun === 'function') return UI.bugun(simdi);
    const t = new Date(simdi.getTime() - simdi.getTimezoneOffset() * 60000);
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
  }

  function ayAraligi(bugunStr) {
    const g = /^\d{4}-\d{2}-\d{2}$/.test(String(bugunStr || ''))
      ? String(bugunStr)
      : yerelBugun();
    const [y, m] = g.slice(0, 7).split('-').map(Number);
    const sonGun = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return {
      bas: `${g.slice(0, 7)}-01`,
      bit: `${g.slice(0, 7)}-${String(sonGun).padStart(2, '0')}`
    };
  }

  function trySatiri(liste) {
    if (!Array.isArray(liste) || !liste.length) return null;
    return liste.find((x) => x.para_birimi === 'TRY') || liste[0];
  }

  function kontrolSayisi(rapor, kod) {
    const oge = (rapor?.f_kontrol || []).find((x) => x.kod === kod);
    return oge ? Number(oge.adet || 0) : null;
  }

  // Ortak veri sözleşmesinden 4 öncelikli + 8 açılabilir kart üretir.
  // Onaysız belgeler kesinleşmiş net alışa (bu_ay_net_alis, bugunku_alis) ASLA girmez; ayrı uyarı/kartta görünür.
  function kartlariKur({ rapor = null, ayOzet = null, bugunOzet = null, vade = null, bugun = '', admin = true } = {}) {
    const gun = /^\d{4}-\d{2}-\d{2}$/.test(String(bugun || ''))
      ? String(bugun)
      : rapor?.donem?.referans_gun || yerelBugun();
    const ay = rapor?.donem?.bas && rapor?.donem?.bit
      ? { bas: rapor.donem.bas, bit: rapor.donem.bit }
      : ayAraligi(gun);

    const aGenel = trySatiri(rapor?.a_genel);
    const kesAy = trySatiri(ayOzet?.kesinlesmis_alis?.para_birimleri);
    const kesBugun = trySatiri(bugunOzet?.kesinlesmis_alis?.para_birimleri);
    const paraKod = aGenel?.para_birimi || kesAy?.para_birimi || 'TRY';
    // Kutunun tutarı başka kaynaktan geliyorsa o kaydın para birimiyle yazılır (yalnız dövizli kayıt varken TL denmez)
    const birim = (x) => (rapor ? paraKod : x?.para_birimi || paraKod);
    const cokluDoviz = (rapor?.a_genel?.length || ayOzet?.kesinlesmis_alis?.para_birimleri?.length || 0) > 1;

    // Onaysız belgeler: raporda haric_belgeler, yoksa kesinlesmis_alis.onaysiz veya ayOzet.onay_bekleyen
    const haricOnaysizListe = rapor
      ? (rapor.haric_belgeler || []).filter((h) => h.neden === 'onaysiz')
      : (ayOzet?.kesinlesmis_alis?.onaysiz || []);
    const onaysizAdet = rapor
      ? (kontrolSayisi(rapor, 'onay_bekleyen') ?? haricOnaysizListe.length)
      : Number(ayOzet?.onay_bekleyen ?? haricOnaysizListe.length ?? 0);
    // Farklı para birimleri toplanmaz: her biri ayrı yazılır (TL önce)
    const onaysizPara = new Map();
    for (const x of haricOnaysizListe) {
      if (x.toplam == null) continue;
      const kod = x.para_birimi || 'TRY';
      onaysizPara.set(kod, (onaysizPara.get(kod) || 0) + Math.round(Number(x.toplam) * 100));
    }
    const onaysizTutar = (onaysizPara.get(paraKod) || 0) / 100;
    const onaysizYazi = [...onaysizPara].filter(([, k]) => k > 0)
      .sort(([a], [b]) => (a !== 'TRY') - (b !== 'TRY') || a.localeCompare(b)).map(([kod, k]) => tlBicim(k / 100, kod)).join(' + ');

    // 1. Bu ayki net alış (yalnız kesinleşmiş; onaysız 900 TL dışarıda!)
    const buAyNetHam = rapor
      ? (aGenel ? aGenel.toplam : 0)
      : (ayOzet?.kesinlesmis_alis ? (kesAy ? kesAy.toplam : 0) : null);
    const buAyAltParca = [];
    if (onaysizAdet > 0) {
      buAyAltParca.push(`${onaysizAdet} onaysız${onaysizYazi ? ` (${onaysizYazi})` : ''} hariç`);
    } else {
      buAyAltParca.push('Yalnız kesinleşmiş belgeler');
    }
    if (cokluDoviz) buAyAltParca.push('diğer dövizler raporda');

    // 2. Onay bekleyen faturalar
    const onayAlt = onaysizAdet > 0
      ? (onaysizYazi ? `${onaysizYazi} net alışa dahil değil` : 'Onaylanmadan toplama girmez')
      : 'Bekleyen fatura yok';

    // 3. Bu ay kesinleşen alışların ödeme şekli. Peşin ve haftalık dışında kalan tutar alt satırda yazar; hiçbir tutar gizlenmez.
    const odemeBilgisi = kesAy?.odeme || null;
    const odemeler = odemeBilgisi || (ayOzet?.kesinlesmis_alis ? { pesin: 0, haftalik: 0, vadeli: 0, belirsiz: 0 } : { pesin: null, haftalik: null, vadeli: null, belirsiz: null });
    const odemeKod = kesAy?.para_birimi || 'TRY';
    const odemeAlt = [['Vadeli', odemeler.vadeli], ['Ödeme şekli seçilmemiş', odemeler.belirsiz]]
      .filter(([, n]) => n).map(([ad, n]) => `${ad} ${tlBicim(n, odemeKod)}`).join(' · ') || 'Bu ay onaylanan faturalar';

    // 4. Vadesi geçmiş borçlar
    const gecikmisVadeTry = trySatiri(vade?.gecikmisToplamlar);
    const vadesiGecmisHam = rapor
      ? (aGenel ? aGenel.vadesi_gecmis_borc : 0)
      : (vade ? Number(gecikmisVadeTry?.tutar ?? 0) : null);

    // 5. Bugünkü alış (yalnız kesinleşmiş!)
    const bugunHam = bugunOzet?.kesinlesmis_alis
      ? (kesBugun ? kesBugun.toplam : 0)
      : null;

    // 6. Toplam fatura sayısı (kesinleşmiş)
    const faturaSayisiHam = rapor
      ? (rapor.a_genel || []).reduce((t, g) => t + Number(g.belge_adedi || 0), 0)
      : (ayOzet?.kesinlesmis_alis
        ? (ayOzet.kesinlesmis_alis.para_birimleri || []).reduce((t, g) => t + Number(g.adet || 0), 0)
        : null);

    // 7. Toplam ürün adedi (ücretli + bedelsiz, eksikse null)
    const urunUcretli = rapor?.b_urun?.toplam_ucretli_adet ?? null;
    const urunBedelsiz = rapor?.b_urun?.toplam_bedelsiz_adet ?? null;
    const urunNetHam = rapor
      ? (rapor.b_urun?.net_miktar ?? null)
      : null;
    const urunAlt = rapor && urunUcretli !== null
      ? `Ücretli ${sayiBicim(urunUcretli)} · MF ${sayiBicim(urunBedelsiz ?? 0)}`
      : (rapor ? 'Adedi eksik satır var' : 'Yönetici raporunda');

    // 8. Toplam iskonto
    const iskontoHam = rapor
      ? (aGenel ? aGenel.iskonto : 0)
      : null;

    // 9. Toplam KDV
    const kdvHam = rapor
      ? (aGenel ? aGenel.kdv : 0)
      : (ayOzet?.kesinlesmis_alis ? (kesAy ? kesAy.kdv : 0) : null);

    // 10. Eksik teslimatlar
    const eksikHam = rapor ? (kontrolSayisi(rapor, 'eksik_teslimat') ?? 0) : null;

    // 11. Kontrol edilmesi gereken faturalar
    const kontrolHam = rapor
      ? (kontrolSayisi(rapor, 'okunamayan') || 0) + (kontrolSayisi(rapor, 'onay_bekleyen') || 0) + (kontrolSayisi(rapor, 'eksik_teslimat') || 0) + (kontrolSayisi(rapor, 'tekrarlanan') || 0) + (kontrolSayisi(rapor, 'ekstre_farki') || 0)
      : (ayOzet ? Number(ayOzet.onay_bekleyen || 0) + Number(ayOzet.okunamayan || 0) : null);

    // 12. Geçen aya göre değişim
    const degisimP = trySatiri(rapor?.degisim?.para_birimleri);
    let degisimMetin = 'Hesaplanamadı';
    let degisimHam = null;
    let degisimAlt = 'Önceki dönem verisi bekleniyor';
    let degisimTon = '';
    if (degisimP) {
      if (!degisimP.hesaplanabilir) {
        degisimMetin = 'Hesaplanamadı';
        degisimAlt = 'Tutarı eksik belge var';
        degisimTon = 'warn';
      } else {
        degisimHam = degisimP.toplam_fark;
        const isaret = degisimHam > 0 ? '+' : degisimHam < 0 ? '−' : '';
        degisimMetin = `${isaret}${tlBicim(Math.abs(degisimHam), degisimP.para_birimi)}`;
        degisimAlt = degisimP.degisim_yuzde === null
          ? 'Önceki dönem sıfır (yüzde yok)'
          : `${degisimP.degisim_yuzde > 0 ? '+' : degisimP.degisim_yuzde < 0 ? '−' : ''}%${Math.abs(Number(degisimP.degisim_yuzde)).toLocaleString('tr-TR', { maximumFractionDigits: 2 })} (${rapor.degisim.onceki_ay} → ${rapor.donem.ay || 'bu ay'})`;
        degisimTon = degisimHam > 0 ? 'warn' : degisimHam < 0 ? 'ok' : '';
      }
    }

    const oncelikli = [
      {
        kod: 'bu_ay_net_alis',
        etiket: 'Bu ayki net alış',
        deger: tlBicim(buAyNetHam, paraKod),
        hamDeger: buAyNetHam,
        alt: buAyAltParca.join(' · '),
        ton: buAyNetHam === null ? 'warn' : 'ok',
        hedef: { sekme: 'liste', filtre: { bas: ay.bas, bit: ay.bit, durum: '', tip: '', tedarikci: '', q: '' } }
      },
      {
        kod: 'onay_bekleyen',
        etiket: 'Onay bekleyen faturalar',
        deger: sayiBicim(onaysizAdet),
        hamDeger: onaysizAdet,
        alt: onayAlt,
        ton: onaysizAdet > 0 ? 'warn' : 'ok',
        hedef: { sekme: 'onay', filtre: { bas: '', bit: '', durum: 'onay_bekleyen', tip: '', tedarikci: '', q: '' } }
      },
      {
        kod: 'odeme_sekli',
        etiket: 'Bu ayki peşin ve haftalık',
        satirlar: [['Peşin', tlBicim(odemeler.pesin, odemeKod)], ['Haftalık', tlBicim(odemeler.haftalik, odemeKod)]],
        deger: `Peşin ${tlBicim(odemeler.pesin, odemeKod)}, Haftalık ${tlBicim(odemeler.haftalik, odemeKod)}`,
        hamDeger: odemeler,
        alt: odemeAlt,
        ton: 'info',
        hedef: { sekme: 'liste', filtre: { bas: ay.bas, bit: ay.bit, durum: '', tip: '', tedarikci: '', q: '' } }
      },
      {
        kod: 'vadesi_gecmis',
        etiket: 'Vadesi geçmiş borçlar',
        deger: tlBicim(vadesiGecmisHam, birim(gecikmisVadeTry)),
        hamDeger: vadesiGecmisHam,
        alt: vadesiGecmisHam > 0 ? 'Öncelikli ödeme kontrolü' : 'Gecikmiş borç yok',
        ton: vadesiGecmisHam > 0 ? 'danger' : 'ok',
        hedef: { sekme: 'odemeler', vadeAralik: 'gecikmis' }
      }
    ];

    const diger = [
      {
        kod: 'bugunku_alis',
        etiket: 'Bugünkü alış',
        deger: tlBicim(bugunHam, kesBugun?.para_birimi || paraKod),
        hamDeger: bugunHam,
        alt: `${tarihBicim(gun)} · kesinleşmiş`,
        ton: '',
        hedef: { sekme: 'liste', filtre: { bas: gun, bit: gun, durum: '', tip: '', tedarikci: '', q: '' } }
      },
      {
        kod: 'toplam_fatura',
        etiket: 'Toplam fatura sayısı',
        deger: sayiBicim(faturaSayisiHam),
        hamDeger: faturaSayisiHam,
        alt: 'Bu ay kesinleşmiş belge',
        ton: '',
        hedef: { sekme: 'liste', filtre: { bas: ay.bas, bit: ay.bit, durum: '', tip: '', tedarikci: '', q: '' } }
      },
      {
        kod: 'toplam_urun_adedi',
        etiket: 'Toplam ürün adedi',
        deger: sayiBicim(urunNetHam),
        hamDeger: urunNetHam,
        alt: urunAlt,
        ton: '',
        hedef: { sekme: 'kalemler' }
      },
      {
        kod: 'toplam_iskonto',
        etiket: 'Toplam iskonto',
        deger: tlBicim(iskontoHam, paraKod),
        hamDeger: iskontoHam,
        alt: iskontoHam === null ? (rapor ? 'Satır fiyatı eksik belge var' : 'Yönetici raporunda') : 'Kesinleşmiş alış iskontosu',
        ton: iskontoHam > 0 ? 'ok' : '',
        hedef: { sekme: 'liste', filtre: { bas: ay.bas, bit: ay.bit, durum: '', tip: 'alis', tedarikci: '', q: '' } }
      },
      {
        kod: 'toplam_kdv',
        etiket: 'Toplam KDV',
        deger: tlBicim(kdvHam, paraKod),
        hamDeger: kdvHam,
        alt: 'Kesinleşmiş dönem KDV',
        ton: '',
        hedef: admin
          ? { sekme: 'raporlar', bolum: 'kdv' }
          : { sekme: 'liste', filtre: { bas: ay.bas, bit: ay.bit, durum: '', tip: '', tedarikci: '', q: '' } }
      },
      {
        kod: 'eksik_teslimat',
        etiket: 'Eksik teslimatlar',
        deger: sayiBicim(eksikHam),
        hamDeger: eksikHam,
        alt: eksikHam > 0 ? 'Teslim eksiği olan fatura' : 'Eksik teslimat yok',
        ton: eksikHam > 0 ? 'warn' : 'ok',
        hedef: { sekme: 'eksik' }
      },
      {
        kod: 'kontrol_gerekli',
        etiket: 'Kontrol edilmesi gereken faturalar',
        deger: sayiBicim(kontrolHam),
        hamDeger: kontrolHam,
        alt: kontrolHam > 0 ? 'İnceleme bekleyen kayıtlar' : 'Kontrol bekleyen yok',
        ton: kontrolHam > 0 ? 'warn' : 'ok',
        hedef: { sekme: 'liste', filtre: { bas: '', bit: '', durum: 'kontrol', tip: '', tedarikci: '', q: '' } }
      },
      {
        kod: 'gecen_aya_degisim',
        etiket: 'Geçen aya göre değişim',
        deger: degisimMetin,
        hamDeger: degisimHam,
        alt: degisimAlt,
        ton: degisimTon,
        hedef: { sekme: 'analizler', bolum: 'degisim' }
      }
    ];

    return {
      oncelikli,
      diger,
      haricOnaysiz: { adet: onaysizAdet, tutar: onaysizTutar },
      durum: rapor?.durum || (onaysizAdet > 0 ? 'kontrol_bekliyor' : 'kesin'),
      raporKimligi: raporKimlikNo(rapor?.rapor_kimligi) || null
    };
  }

  // Kart tıklanınca hedef sekme ve liste filtresini hesaplar; sıralama tercihini korur.
  function kartHedefiUygula(hedef, mevcutFiltre = {}) {
    const temel = {
      bas: mevcutFiltre.bas || '',
      bit: mevcutFiltre.bit || '',
      q: mevcutFiltre.q || '',
      durum: mevcutFiltre.durum || '',
      tip: mevcutFiltre.tip || '',
      tedarikci: mevcutFiltre.tedarikci || '',
      sirala: mevcutFiltre.sirala || 'tarih',
      yon: mevcutFiltre.yon || 'azalan'
    };
    const yeniFiltre = hedef?.filtre ? { ...temel, ...hedef.filtre } : temel;
    return {
      sekme: hedef?.sekme || 'liste',
      filtre: yeniFiltre,
      vadeAralik: hedef?.vadeAralik || null,
      bolum: hedef?.bolum || null
    };
  }

  // Sekme değişiminde ortak filtre bağlamını düzenler.
  function sekmeFiltresi(sekme, mevcutFiltre = {}) {
    const f = {
      bas: mevcutFiltre.bas || '',
      bit: mevcutFiltre.bit || '',
      q: mevcutFiltre.q || '',
      durum: mevcutFiltre.durum || '',
      tip: mevcutFiltre.tip || '',
      tedarikci: mevcutFiltre.tedarikci || '',
      sirala: mevcutFiltre.sirala || 'tarih',
      yon: mevcutFiltre.yon || 'azalan'
    };
    if (sekme === 'onay') return { ...f, bas: '', bit: '', durum: 'onay_bekleyen', tip: '' };
    if (sekme === 'iadeler') return { ...f, bas: '', bit: '', durum: '', tip: 'iade' };
    return f;
  }

  // Ay Sonu Alış Özeti ve çıktıları (PDF/XLSX/CSV/Yazdır/ZIP) için ortak sorgu parametresi üretir.
  function raporSorgusu({ suzgec = 'bu_ay', ay = '', bas = '', bit = '', canli = false } = {}) {
    const p = new URLSearchParams();
    if (suzgec === 'ay' && ay) {
      p.set('ay', ay);
    } else if (suzgec === 'ozel') {
      p.set('suzgec', 'ozel');
      if (bas) p.set('bas', bas);
      if (bit) p.set('bit', bit);
    } else if (suzgec) {
      p.set('suzgec', suzgec);
    }
    if (canli) p.set('canli', '1');
    return p;
  }

  const TON_STIL = {
    ok: 'border-left:4px solid var(--success)',
    warn: 'border-left:4px solid var(--warning)',
    danger: 'border-left:4px solid var(--danger)',
    info: 'border-left:4px solid var(--btn-bg)',
    '': 'border-left:4px solid var(--border-soft)'
  };

  function kartHtml(k, birincil) {
    const stil = TON_STIL[k.ton || ''] || TON_STIL[''];
    const degerRenk = k.ton === 'danger' ? 'color:var(--danger)' : k.ton === 'warn' ? 'color:var(--warning)' : k.ton === 'ok' ? 'color:var(--success)' : '';
    return `<button type="button" class="card fa-panel-kart" data-fa-kart="${esc(k.kod)}"
      style="margin:0;text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:4px;padding:${birincil ? '12px 14px' : '10px 12px'};background:var(--surface);color:var(--text);border:1px solid var(--border-soft);${stil};width:100%;min-width:0">
      <span class="form-ipucu" style="font-size:12px;font-weight:600">${esc(k.etiket)}</span>
      ${k.satirlar ? k.satirlar.map(([ad, tutar]) => `<span style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><span>${esc(ad)}</span> <strong>${esc(tutar)}</strong></span>`).join('')
        : `<strong style="font-size:${birincil ? '20px' : '17px'};line-height:1.2;${degerRenk}">${esc(k.deger)}</strong>`}
      <small class="form-ipucu" style="font-size:11px;white-space:normal;overflow-wrap:anywhere">${esc(k.alt)}</small>
    </button>`;
  }

  // ---- Satın alma kontrol paneli (4 öncelikli kart + açılabilir 8 gösterge) ----
  function panelCiz(container, panelVerisi, { acik = false, onToggle, onKartTikla } = {}) {
    if (!container) return;
    const tumKartlar = [...panelVerisi.oncelikli, ...panelVerisi.diger];
    container.innerHTML = `
      <section class="fa-panel-bolum" aria-label="Satın alma özeti" style="margin-bottom:12px">
        <div class="fa-panel-oncelikli" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;margin-bottom:8px">
          ${panelVerisi.oncelikli.map((k) => kartHtml(k, true)).join('')}
        </div>
        <details class="card" id="fa-panel-diger" style="margin:0;padding:8px 12px"${acik ? ' open' : ''}>
          <summary style="cursor:pointer;font-weight:600;font-size:13px">Diğer göstergeler (${panelVerisi.diger.length}) · tıklayarak ilgili kayıtları aç</summary>
          <div class="fa-panel-diger-izgara" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-top:10px">
            ${panelVerisi.diger.map((k) => kartHtml(k, false)).join('')}
          </div>
        </details>
      </section>`;

    const det = container.querySelector('#fa-panel-diger');
    if (det && onToggle) det.addEventListener('toggle', () => onToggle(det.open));
    container.querySelectorAll('[data-fa-kart]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kart = tumKartlar.find((k) => k.kod === btn.dataset.faKart);
        if (kart && onKartTikla) onKartTikla(kart);
      });
    });
  }

  function panelIskeletCiz(container) {
    if (!container) return;
    container.innerHTML = `
      <section class="fa-panel-bolum" aria-label="Satın alma özeti yükleniyor" style="margin-bottom:12px">
        <div class="fa-panel-oncelikli" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px">
          ${['Bu ayki net alış', 'Onay bekleyen faturalar', 'Bu ayki peşin ve haftalık', 'Vadesi geçmiş borçlar'].map((ad) => `
            <div class="card" style="margin:0;padding:12px 14px;border-left:4px solid var(--border-soft)">
              <span class="form-ipucu" style="font-size:12px;font-weight:600">${esc(ad)}</span>
              <div class="form-ipucu" style="margin-top:6px">Yükleniyor…</div>
            </div>`).join('')}
        </div>
      </section>`;
  }

  // ---- Ortak Ay Sonu Alış Özeti (Faturalar -> Ay Sonu Raporu ve Raporlar -> Ay Sonu Alış Özeti) ----
  async function alisRaporuCiz(container, secenekler = {}) {
    const admin = secenekler.admin !== false;
    if (!admin) {
      container.innerHTML = `<div class="card"><p class="form-ipucu">Ay Sonu Alış Özeti ve finansal dönem çıktıları yönetici yetkisi gerektirir.</p></div>`;
      return;
    }
    const durum = {
      suzgec: secenekler.suzgec || (secenekler.ay ? 'ay' : 'bu_ay'),
      ay: secenekler.ay || '',
      bas: secenekler.bas || '',
      bit: secenekler.bit || '',
      canli: Boolean(secenekler.canli),
      bolum: secenekler.bolum || null
    };
    const baglam = secenekler.baglam || 'faturalar'; // 'faturalar' | 'raporlar'
    const faturaAc = secenekler.faturaAc || ((id) => { location.hash = `faturalar?fatura=${id}`; });
    const tedarikciAc = secenekler.tedarikciAc || ((ad) => { location.hash = `faturalar?tedarikci=${encodeURIComponent(ad)}`; });

    let istekNo = 0;
    let arsivAylar = [];
    try {
      const ars = await Api.get('/api/aylik-rapor/alis/arsiv');
      arsivAylar = Array.isArray(ars) ? ars : (ars?.aylar || []);
    } catch {
      /* arşiv listesi alınamazsa yalnız dönem süzgeçleri gösterilir */
    }
    if (!container.isConnected) return;

    const cev = (metin, degerler) => (typeof WebDil !== 'undefined' ? WebDil.t(metin, degerler) : metin.replace(/\{(\w+)\}/g, (m, ad) => degerler?.[ad] ?? m));
    const ayAdi = (ay) => {
      const m = /^(\d{4})-(\d{2})$/.exec(ay || '');
      return m ? new Intl.DateTimeFormat(typeof WebDil !== 'undefined' ? WebDil.yerel : 'tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1))) : ay;
    };
    // Sıfır sönük yazılır; hesaplanamayan tutar sıfır sayılmaz
    const paraHtml = (n, kod) => `<span${Number(n) === 0 && n !== null && n !== undefined ? ' class="fa-rapor-sifir"' : ''}>${tlBicim(n, kod)}</span>`;
    // Para birimleri hiçbir yerde toplanmaz; yalnız TL öne alınır
    const tlOnce = (liste) => [...liste].sort((a, b) => Number(b.para_birimi === 'TRY') - Number(a.para_birimi === 'TRY'));
    const bolumHtml = (ad, baslik, ozet, govde, { acik = false, rozet = '' } = {}) => `
        <details class="card fa-rapor-bolum" id="fa-rapor-${ad}"${acik ? ' open' : ''}>
          <summary><h4>${cev(baslik)}</h4>${rozet}<span class="fa-rapor-ozet">${ozet}</span></summary>
          <div class="fa-rapor-govde">${govde}</div>
        </details>`;
    const bosHtml = (ad, metin) => `<p class="card fa-rapor-bolum fa-rapor-bos" id="fa-rapor-${ad}">${cev(metin)}</p>`;

    const karsiBaglanti = () => {
      const p = raporSorgusu(durum);
      if (baglam === 'faturalar') {
        p.set('tip', 'alis-ozeti');
        return `<a href="#raporlar?${esc(p.toString())}">Raporlar ekranında aç</a>`;
      }
      p.set('sekme', 'raporlar');
      return `<a href="#faturalar?${esc(p.toString())}">Faturalar ekranında aç</a>`;
    };

    const ciktiHtml = () => {
      const adres = (ek) => {
        const q = raporSorgusu(durum);
        for (const [k, v] of Object.entries(ek)) q.set(k, v);
        return `/api/aylik-rapor/alis/cikti?${esc(q.toString())}`;
      };
      const indir = (ad, ek) => `<a class="dugme secondary" href="${adres(ek)}" download>${ad}</a>`;
      return `<details class="satir-menu islem-menu" id="fa-rapor-indir" data-kaydirirken-konumla><summary>İndir</summary><div class="satir-menu-liste">
            ${indir('Özet PDF', { bicim: 'pdf', tur: 'yonetici' })}
            ${indir('Ayrıntılı PDF', { bicim: 'pdf', tur: 'ayrintili' })}
            ${indir('Excel', { bicim: 'xlsx' })}
            ${indir('CSV', { bicim: 'csv', tablo: 'genel' })}
            <button type="button" class="secondary" id="fa-rapor-zip">Muhasebe Paketi (ZIP)</button>
          </div></details>
          <a class="dugme secondary" id="fa-rapor-yazdir" href="${adres({ bicim: 'yazdir' })}" target="_blank" rel="noopener">Yazdır</a>`;
    };

    const genelHtml = (r) => {
      const gruplar = tlOnce(r.a_genel);
      // Belge yoksa ve her tutar sıfırsa gösterilecek bir şey yoktur; null (hesaplanamadı) boş sayılmaz
      const dolu = (g) => g.belge_adedi > 0 || ['brut_alis', 'iskonto', 'kdv_haric', 'kdv', 'toplam', 'iade', 'fiyat_farki', 'genel_gider', 'odeme',
        'donem_basi_borc', 'donem_sonu_borc', 'vadesi_gecmis_borc', 'yaklasan_odeme'].some((a) => g[a] === null || Number(g[a]));
      if (!gruplar.some(dolu)) return bosHtml('genel', 'Bu dönemde kesinleşmiş alış veya cari hareketi yok.');
      const rakam = (etiket, n, kod, { not = '', ton = '' } = {}) => `<div class="fa-rapor-rakam${ton && Number(n) > 0 ? ` ${ton}` : ''}">
              <dt>${cev(etiket)}</dt><dd>${paraHtml(n, kod)}</dd>${not ? `<dd class="fa-rapor-not">${not}</dd>` : ''}</div>`;
      const ayrinti = [
        ['Belge', (g) => String(g.belge_adedi)], ['Brüt alış', 'brut_alis'], ['İskonto', 'iskonto'], ['KDV hariç net alış', 'kdv_haric'],
        ['İade', 'iade'], ['Fiyat farkı', 'fiyat_farki'], ['Genel gider', 'genel_gider'], ['Dönem başı borç', 'donem_basi_borc'],
        ['7 gün içinde ödenecek', 'yaklasan_odeme']
      ];
      return `<section class="card" id="fa-rapor-genel" aria-label="${cev('Dönemin özeti')}">
          ${gruplar.map((g) => `<div class="fa-rapor-para">
            ${gruplar.length > 1 ? `<h4>${g.para_birimi === 'TRY' ? cev('Türk lirası') : esc(g.para_birimi)}</h4>` : ''}
            <dl class="fa-rapor-rakamlar">
              ${rakam('Alış (KDV dahil)', g.toplam, g.para_birimi, { not: cev('{n} belge', { n: g.belge_adedi }) })}
              ${rakam('KDV', g.kdv, g.para_birimi)}
              ${rakam('Ödeme', g.odeme, g.para_birimi)}
              ${rakam('Dönem sonu borç', g.donem_sonu_borc, g.para_birimi)}
              ${rakam('Vadesi geçmiş borç', g.vadesi_gecmis_borc, g.para_birimi, { ton: 'gecikmis' })}
            </dl></div>`).join('')}
          <details id="fa-rapor-genel-ayrinti"><summary>${cev('Diğer tutarlar')}</summary>
            <div class="tablo-kaydir"><table class="fa-rapor-dar">
              ${gruplar.length > 1 ? `<thead><tr><td></td>${gruplar.map((g) => `<th scope="col" class="num">${g.para_birimi === 'TRY' ? 'TL' : esc(g.para_birimi)}</th>`).join('')}</tr></thead>` : ''}
              <tbody>${ayrinti.map(([ad, a]) => `<tr><th scope="row">${cev(ad)}</th>${gruplar.map((g) => `<td class="num">${typeof a === 'function' ? a(g) : paraHtml(g[a], g.para_birimi)}</td>`).join('')}</tr>`).join('')}</tbody>
            </table></div></details>
        </section>`;
    };

    const kontrolHtml = (r) => {
      const acik = r.f_kontrol.filter((k) => k.adet > 0);
      const tamam = r.f_kontrol.filter((k) => !(k.adet > 0));
      const haric = r.haric_belgeler || [];
      if (!acik.length && !haric.length) return bosHtml('kontrol', 'Kontrol edilmesi gereken kayıt yok.');
      // Ödenmemiş fatura ve yaklaşan vade olağandır (sunucudaki özetle aynı ayrım); tek başına bölümü açmaz
      const sorunlu = acik.some((k) => k.kod !== 'odenmemis' && k.kod !== 'yaklasan_vade');
      const kayitDugmeleri = (k) => {
        const belgeler = new Map();
        for (const x of k.kayitlar || []) {
          const fid = x.kaynak === 'fatura' ? x.id : x.fatura_id;
          if (fid && !belgeler.get(fid)) belgeler.set(fid, x.fatura_no || '');
        }
        const hepsi = [...belgeler];
        return hepsi.slice(0, 5).map(([fid, no]) => `<button type="button" class="secondary" data-rapor-fatura="${Number(fid)}">${no ? esc(no) : `#${Number(fid)}`}</button>`).join('') +
          (hepsi.length > 5 ? `<span class="fa-rapor-ozet">${cev('ve {n} belge daha', { n: hepsi.length - 5 })}</span>` : '');
      };
      const govde = `${acik.length ? `<ul class="fa-rapor-kontroller">${acik.map((k) => `<li>
              <span class="badge ${k.onem === 'yuksek' ? 'danger' : 'warn'}">${k.adet}</span>
              <span class="fa-rapor-kontrol-ad">${esc(cev(k.baslik))}</span>
              <span class="fa-rapor-belgeler">${kayitDugmeleri(k)}</span></li>`).join('')}</ul>` : ''}
          ${tamam.length ? `<details class="fa-rapor-alt"><summary>${cev('{n} kontrolde sorun yok', { n: tamam.length })}</summary><p class="form-ipucu">${tamam.map((k) => esc(cev(k.baslik))).join(' · ')}</p></details>` : ''}
          ${haric.length ? `<details class="fa-rapor-alt"><summary>${cev('Toplama girmeyen belgeler ({n})', { n: haric.length })}</summary>
            <div class="tablo-kaydir"><table><thead><tr><th>Belge</th><th>Tedarikçi</th><th>Tarih</th><th>Neden</th><th class="num">Tutar</th><th></th></tr></thead><tbody>
              ${haric.map((h) => `<tr><td>${esc(h.fatura_no || `#${h.id}`)}</td><td>${esc(h.tedarikci_ad || '—')}</td><td>${esc(tarihBicim(h.tarih))}</td>
                <td>${esc(haricNedeni(h.neden))}</td><td class="num">${h.toplam !== null && h.toplam !== undefined ? tlBicim(h.toplam, h.para_birimi || 'TRY') : '—'}</td>
                <td>${h.kaynak === 'fatura' ? `<button type="button" class="secondary" data-rapor-fatura="${h.id}">Aç</button>` : ''}</td></tr>`).join('')}
            </tbody></table></div></details>` : ''}`;
      return bolumHtml('kontrol', 'Kontrol edilmesi gerekenler', acik.length ? cev('{n} konu', { n: acik.length }) : '', govde, { acik: sorunlu });
    };

    const urunHtml = (b) => {
      if (!b.farkli_urun && !b.en_yuksek_tutarli?.length) return bosHtml('urun', 'Bu dönemde alınan ürün yok.');
      return bolumHtml('urun', 'Alınan ürünler', cev('{n} farklı ürün', { n: sayiBicim(b.farkli_urun) }), `
          <p class="form-ipucu">${[['Ücretli', b.toplam_ucretli_adet], ['Bedelsiz (MF)', b.toplam_bedelsiz_adet], ['İade', b.toplam_iade_adet], ['Net miktar', b.net_miktar]]
            .map(([ad, n]) => `${cev(ad)}: <b>${sayiBicim(n)}</b>`).join(' · ')}</p>
          ${b.en_yuksek_tutarli?.length ? `<div class="tablo-kaydir"><table><thead><tr>
            <th>Ürün</th><th class="num">Ücretli</th><th class="num">MF</th><th class="num">Birim maliyet (KDV hariç)</th><th class="num">Tutar (KDV hariç)</th><th>Belge</th>
          </tr></thead><tbody>${b.en_yuksek_tutarli.map((u) => `<tr>
            <td>${esc(u.ad)}</td><td class="num">${sayiBicim(u.ucretli_adet)}</td><td class="num">${sayiBicim(u.bedelsiz_adet)}</td>
            <td class="num">${tlBicim(u.birim_maliyet_kdv_haric, u.para_birimi)}</td><td class="num"><b>${tlBicim(u.tutar_kdv_haric, u.para_birimi)}</b></td>
            <td>${(u.belgeler || []).slice(0, 2).map((x) => `<button type="button" class="secondary" data-rapor-fatura="${x.id}">#${x.id}</button>`).join(' ')}</td>
          </tr>`).join('')}</tbody></table></div>` : ''}`);
    };

    const tedarikciHtml = (liste) => (!liste.length ? bosHtml('tedarikci', 'Bu dönemde tedarikçi hareketi yok.')
      : bolumHtml('tedarikci', 'Tedarikçiler', cev('{n} tedarikçi', { n: new Set(liste.map((t) => t.anahtar ?? t.tedarikci)).size }), `
          <div class="tablo-kaydir"><table><thead><tr>
            <th>Tedarikçi</th><th class="num">Belge</th><th class="num">Alış (KDV dahil)</th>
            <th class="num">İade</th><th class="num">Ödeme</th><th class="num">Kalan borç</th><th class="num">Eksik teslim</th><th></th>
          </tr></thead><tbody>${liste.map((t) => `<tr>
            <td><b>${esc(t.tedarikci)}</b></td><td class="num">${t.belge_adedi}</td>
            <td class="num">${paraHtml(t.toplam, t.para_birimi)}</td><td class="num">${paraHtml(t.iade, t.para_birimi)}</td>
            <td class="num">${paraHtml(t.odeme, t.para_birimi)}</td><td class="num"><b>${paraHtml(t.kalan_borc, t.para_birimi)}</b></td>
            <td class="num">${t.eksik_teslimat ? `<b>${t.eksik_teslimat}</b>` : '<span class="fa-rapor-sifir">0</span>'}</td>
            <td><button type="button" class="secondary" data-rapor-tedarikci="${esc(t.tedarikci)}">Faturaları aç</button></td>
          </tr>`).join('')}</tbody></table></div>`));

    const kdvHtml = (liste) => {
      if (!liste.length) return bosHtml('kdv', 'Bu dönemde KDV kaydı yok.');
      const gruplar = tlOnce(liste);
      return bolumHtml('kdv', 'KDV dökümü', gruplar.map((k) => tlBicim(k.kdv, k.para_birimi)).join(' · '), gruplar.map((k) => `
          <div class="fa-rapor-para">${gruplar.length > 1 ? `<h5>${k.para_birimi === 'TRY' ? cev('Türk lirası') : esc(k.para_birimi)}</h5>` : ''}
            <div class="tablo-kaydir"><table class="fa-rapor-dar"><thead><tr><th scope="col">KDV oranı</th><th scope="col" class="num">Matrah</th><th scope="col" class="num">KDV</th></tr></thead><tbody>
              ${(k.gruplar || []).map((g) => `<tr><td>${g.oran === null || g.oran === undefined ? cev('Oranı okunamayan') : `%${sayiBicim(g.oran)}`}</td><td class="num">${tlBicim(g.matrah, k.para_birimi)}</td><td class="num">${tlBicim(g.kdv, k.para_birimi)}</td></tr>`).join('')}
              <tr><td><b>${cev('Toplam')}</b></td><td class="num"><b>${tlBicim(k.kdv_haric, k.para_birimi)}</b></td><td class="num"><b>${tlBicim(k.kdv, k.para_birimi)}</b></td></tr>
            </tbody></table></div>
            <p class="form-ipucu">${cev('İadelerin KDV etkisi')}: ${tlBicim(k.iade_kdv_etkisi, k.para_birimi)} · ${cev('Fiyat farkının KDV etkisi')}: ${tlBicim(k.fiyat_farki_kdv_etkisi, k.para_birimi)}</p>
          </div>`).join(''));
    };

    const islemHtml = (e) => {
      const satirlar = [['Yüklenen belge', e.yuklenen_belge], ['Okunan fatura', e.okunan_fatura], ['Onaylanan fatura', e.onaylanan_fatura], ['Elle düzeltilen fatura', e.duzeltilen_fatura],
        ['Stoğa işlenen ürün', e.stoga_islenen_urun], ['Ödeme kaydı', e.odeme_adedi], ['Çözülen uyuşmazlık', e.cozulen_uyusmazlik]];
      if (!satirlar.some(([, n]) => n)) return bosHtml('islemler', 'Bu dönemde belge işlemi yok.');
      return bolumHtml('islemler', 'Yapılan işlemler', cev('{n} belge yüklendi', { n: e.yuklenen_belge ?? 0 }), `
          <div class="tablo-kaydir"><table class="fa-rapor-dar"><tbody>${satirlar.map(([ad, n]) => `<tr><th scope="row">${cev(ad)}</th><td class="num">${n ? `<b>${n}</b>` : '<span class="fa-rapor-sifir">0</span>'}</td></tr>`).join('')}</tbody></table></div>`);
    };

    const paketIndir = async (dugme, r) => {
      dugme.disabled = true;
      UI.toast(cev('Muhasebe paketi hazırlanıyor…'));
      try {
        const govde = { suzgec: durum.suzgec };
        if (durum.suzgec === 'ay' && durum.ay) govde.ay = durum.ay;
        if (durum.suzgec === 'ozel') { govde.bas = durum.bas; govde.bit = durum.bit; }
        if (durum.canli) govde.canli = '1';
        const res = await fetch('/api/aylik-rapor/alis/paket', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(govde)
        });
        if (!res.ok) {
          const err = await res.json().catch(() => null);
          throw new Error(err?.error || 'Muhasebe paketi hazırlanamadı');
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `muhasebe-paketi-${r.donem.ay || r.donem.bas}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (err) {
        UI.toast(err.message, 'error');
      } finally {
        if (dugme.isConnected) dugme.disabled = false;
      }
    };

    const guncelle = async () => {
      const no = ++istekNo;
      const icerik = container.querySelector('#fa-rapor-icerik');
      if (!icerik) return;
      const ciktiEl = container.querySelector('#fa-rapor-cikti');
      const kimlikEl = container.querySelector('#fa-rapor-kimlik');
      // Yeni dönem gelene kadar eski dönemin dosyası indirilemesin
      ciktiEl.replaceChildren();
      kimlikEl.hidden = true;
      container.querySelector('#fa-rapor-karsi').innerHTML = karsiBaglanti();
      icerik.innerHTML = '<div class="empty-state">Ay Sonu Alış Özeti hesaplanıyor…</div>';
      const p = raporSorgusu(durum);
      let yanit;
      try {
        yanit = await Api.get(`/api/aylik-rapor/alis?${p.toString()}`);
      } catch (err) {
        if (no === istekNo && icerik.isConnected) {
          icerik.innerHTML = `<div class="card fa-rapor-hata" role="alert">${esc(err.message || 'Rapor yüklenemedi')}</div>`;
        }
        return;
      }
      if (no !== istekNo || !icerik.isConnected) return;

      const r = yanit.rapor;
      const kimlik = raporKimlikNo(yanit.rapor_kimligi);
      const arsivden = yanit.kaynak === 'arsiv';
      const kaynakMetni = arsivden ? cev('Kapanışta saklanan rapor · sürüm {n}', { n: yanit.surum?.surum || 1 }) : cev('Şu anki kayıtlardan hesaplandı');
      ciktiEl.innerHTML = ciktiHtml();
      kimlikEl.hidden = !kimlik;
      kimlikEl.querySelector('code').textContent = kimlik;
      container.querySelector('#fa-rapor-kaynak').textContent = kaynakMetni;

      icerik.innerHTML = `
        <div class="fa-rapor-baslik">
          <b>${esc(tarihBicim(r.donem.bas))} – ${esc(tarihBicim(r.donem.bit))}</b>
          ${r.durum === 'kesin' ? `<span>${cev('Kesin')}</span>` : `<span class="badge warn">${cev('Kontrol bekliyor')}</span>`}
          ${arsivden || durum.canli ? `<span>${kaynakMetni}</span>` : ''}
        </div>
        ${yanit.arsivle_fark ? `<p class="fa-rapor-fark"><b>${cev('Saklanan raporla fark')}:</b> ${esc(yanit.arsivle_fark.metin)}</p>` : ''}
        ${genelHtml(r)}
        ${kontrolHtml(r)}
        ${tedarikciHtml(r.c_tedarikci)}
        ${urunHtml(r.b_urun)}
        ${kdvHtml(r.d_kdv)}
        ${islemHtml(r.e_islemler)}
        ${r.yonetici_ozeti?.maddeler?.length ? bolumHtml('yazili', 'Yazılı özet', '', `<ul>${r.yonetici_ozeti.maddeler.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`) : ''}`;

      icerik.querySelectorAll('[data-rapor-fatura]').forEach((b) =>
        b.addEventListener('click', () => faturaAc(Number(b.dataset.raporFatura)))
      );
      icerik.querySelectorAll('[data-rapor-tedarikci]').forEach((b) =>
        b.addEventListener('click', () => tedarikciAc(b.dataset.raporTedarikci))
      );
      ciktiEl.querySelector('#fa-rapor-zip').addEventListener('click', (e) => paketIndir(e.currentTarget, r));

      if (durum.bolum) {
        const hedefEl = icerik.querySelector(`#fa-rapor-${durum.bolum}`);
        if (hedefEl) {
          if (hedefEl.matches('details')) hedefEl.open = true;
          hedefEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        durum.bolum = null;
      }
    };

    container.innerHTML = `
      <div id="fa-rapor-bar">
          <div>
            <label for="fa-rapor-suzgec">Dönem</label>
            <select id="fa-rapor-suzgec">
              ${SUZGECLER.map(([k, ad]) => `<option value="${k}"${durum.suzgec === k ? ' selected' : ''}>${ad}</option>`).join('')}
              ${arsivAylar.length ? `<option value="ay"${durum.suzgec === 'ay' ? ' selected' : ''}>Kapanmış ay seç…</option>` : ''}
            </select>
          </div>
          <div id="fa-rapor-ay-kutu"${durum.suzgec === 'ay' ? '' : ' hidden'}>
            <label for="fa-rapor-ay">Kapanmış ay</label>
            <select id="fa-rapor-ay">
              ${arsivAylar.map((x) => {
                const ay = typeof x === 'string' ? x : x.ay;
                return `<option value="${esc(ay)}"${durum.ay === ay ? ' selected' : ''}>${esc(ayAdi(ay))}</option>`;
              }).join('')}
            </select>
          </div>
          <div id="fa-rapor-ozel-bas"${durum.suzgec === 'ozel' ? '' : ' hidden'}>
            <label for="fa-rapor-bas">Başlangıç</label><input id="fa-rapor-bas" type="date" value="${esc(durum.bas)}" />
          </div>
          <div id="fa-rapor-ozel-bit"${durum.suzgec === 'ozel' ? '' : ' hidden'}>
            <label for="fa-rapor-bit">Bitiş</label><input id="fa-rapor-bit" type="date" value="${esc(durum.bit)}" />
          </div>
          <button type="button" id="fa-rapor-getir"${durum.suzgec === 'ozel' ? '' : ' hidden'}>Göster</button>
          <span id="fa-rapor-cikti"></span>
      </div>
      <div id="fa-rapor-icerik"></div>
      <details class="card fa-rapor-bolum" id="fa-rapor-bilgi">
        <summary><h4>Rapor bilgisi</h4></summary>
        <div class="fa-rapor-govde">
          <p id="fa-rapor-kaynak"></p>
          <p id="fa-rapor-kimlik" hidden><span>Rapor numarası:</span> <code></code><br /><small class="form-ipucu">PDF, Excel ve yazdırılan kâğıtta aynı numara varsa rakamlar bu ekranla aynıdır.</small></p>
          <label class="fa-rapor-canli"><input type="checkbox" id="fa-rapor-canli"${durum.canli ? ' checked' : ''} aria-describedby="fa-rapor-canli-not" /> <span>Kapanmış ayı şu anki kayıtlarla yeniden hesapla</span></label>
          <p class="form-ipucu" id="fa-rapor-canli-not">İşaretli değilse kapanmış ay, kapanışta saklanan rakamlarla gösterilir. Saklanan rapor değişmez.</p>
          <p id="fa-rapor-karsi"></p>
        </div>
      </details>`;

    const suzgecEl = container.querySelector('#fa-rapor-suzgec');
    const ayKutu = container.querySelector('#fa-rapor-ay-kutu');
    const ayEl = container.querySelector('#fa-rapor-ay');
    const basKutu = container.querySelector('#fa-rapor-ozel-bas');
    const bitKutu = container.querySelector('#fa-rapor-ozel-bit');
    const basEl = container.querySelector('#fa-rapor-bas');
    const bitEl = container.querySelector('#fa-rapor-bit');
    const canliEl = container.querySelector('#fa-rapor-canli');
    const getirEl = container.querySelector('#fa-rapor-getir');

    const alanlariAyarla = () => {
      durum.suzgec = suzgecEl.value;
      ayKutu.hidden = durum.suzgec !== 'ay';
      basKutu.hidden = bitKutu.hidden = getirEl.hidden = durum.suzgec !== 'ozel';
      if (durum.suzgec === 'ay' && !durum.ay && ayEl?.value) durum.ay = ayEl.value;
      if (durum.suzgec === 'ozel' && (!durum.bas || !durum.bit)) {
        const a = ayAraligi(UI.bugun());
        durum.bas = durum.bas || a.bas;
        durum.bit = durum.bit || a.bit;
        basEl.value = durum.bas;
        bitEl.value = durum.bit;
      }
    };
    suzgecEl.addEventListener('change', () => { alanlariAyarla(); guncelle(); });
    ayEl?.addEventListener('change', () => { durum.ay = ayEl.value; guncelle(); });
    canliEl.addEventListener('change', () => { durum.canli = canliEl.checked; guncelle(); });
    // Tarih elle yazılırken yarım tarihle hesaplanmasın: özel aralık "Göster" ile uygulanır
    getirEl.addEventListener('click', () => {
      durum.bas = basEl.value;
      durum.bit = bitEl.value;
      guncelle();
    });

    await guncelle();
  }

  // ---- Ürün Kalemleri sekmesi ----
  async function kalemlerCiz(container, { bas, bit, faturaAc } = {}) {
    container.innerHTML = '<div class="card"><div class="empty-state">Ürün kalemleri yükleniyor…</div></div>';
    try {
      const qs = new URLSearchParams();
      if (bas) qs.set('bas', bas);
      if (bit) qs.set('bit', bit);
      qs.set('limit', '500');
      const d = await Api.get(`/api/faturalar/alis-gecmisi/depo-kiyasi?${qs.toString()}`);
      if (!container.isConnected) return;
      const urunler = d.urunler || [];
      // KDV oranı farklı alışlar ayrı ortalanır; aynı adlı satırlar oranıyla ayırt edilir
      const ayniAd = new Map();
      for (const u of urunler) ayniAd.set(u.ad, (ayniAd.get(u.ad) || 0) + 1);
      container.innerHTML = `
        <div class="card" id="fa-kalemler-sekme">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
            <h3 style="margin:0;flex:1">Ürün Kalemleri (Gerçekleşmiş Alışlar)</h3>
            <small class="form-ipucu">Yalnız onaylı alış faturaları · Geçmiş alış maliyetidir, güncel teklif değildir.</small>
          </div>
          ${urunler.length ? `<div class="tablo-kaydir"><table><thead><tr>
            <th>Ürün</th><th>Para</th><th class="num">Depo</th><th class="num">En Düşük Ort.</th><th class="num">En Yüksek Ort.</th><th class="num">Olası Tasarruf</th><th>Son Belge</th>
          </tr></thead><tbody>${urunler.map((u) => {
            const sonDepo = u.depolar?.[0];
            return `<tr>
              <td><b>${esc(u.ad)}</b>${ayniAd.get(u.ad) > 1 && u.kdv_orani != null ? ` <small class="form-ipucu">KDV %${sayiBicim(u.kdv_orani)}</small>` : ''}</td><td>${esc(u.para_birimi || 'TRY')}</td><td class="num">${u.depolar?.length || 0}</td>
              <td class="num">${tlBicim(u.en_dusuk_ortalama, u.para_birimi || 'TRY')}</td>
              <td class="num">${tlBicim(u.en_yuksek_ortalama, u.para_birimi || 'TRY')}</td>
              <td class="num">${u.olasi_tasarruf > 0 ? tlBicim(u.olasi_tasarruf, u.para_birimi || 'TRY') : '—'}</td>
              <td>${sonDepo?.son_baglanti?.fatura_id ? `<button type="button" class="secondary" data-ac-fatura="${sonDepo.son_baglanti.fatura_id}">#${sonDepo.son_baglanti.fatura_id}</button>` : '—'}</td>
            </tr>`;
          }).join('')}</tbody></table></div>${d.toplam_urun > urunler.length ? `<p class="form-ipucu">${WebDil.t('İlk {n} ürün gösteriliyor; hepsi {t} ürün. Tarih aralığını daraltın.', { n: urunler.length, t: d.toplam_urun })}</p>` : ''}` : '<p class="form-ipucu">Bu dönemde onaylı ürün alış satırı bulunamadı.</p>'}
        </div>`;
      container.querySelectorAll('[data-ac-fatura]').forEach((b) =>
        b.addEventListener('click', () => faturaAc && faturaAc(Number(b.dataset.acFatura)))
      );
    } catch (err) {
      if (container.isConnected) container.innerHTML = `<div class="card" role="alert">${esc(err.message)}</div>`;
    }
  }

  // ---- Tedarikçiler sekmesi ----
  async function tedarikcilerSekmesiCiz(container, { tedarikciFiltrele } = {}) {
    container.innerHTML = '<div class="card"><div class="empty-state">Tedarikçiler yükleniyor…</div></div>';
    try {
      const [tedarikciler, ozet] = await Promise.all([
        Api.get('/api/tedarikciler'),
        Api.get('/api/faturalar/ozet?kayitli=1')
      ]);
      if (!container.isConnected) return;
      const faturaHarita = new Map((ozet.kayitli_tedarikciler || []).map((t) => [t.id, t]));
      container.innerHTML = `
        <div class="card" id="fa-tedarikciler-sekme">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
            <h3 style="margin:0;flex:1">Tedarikçiler</h3>
            <a class="dugme secondary" href="#tedarikciler">Cari Hesaplar ve Vadeler →</a>
          </div>
          ${tedarikciler.length ? `<div class="tablo-kaydir"><table><thead><tr>
            <th>Tedarikçi</th><th>Vade</th><th class="num">Fatura Sayısı</th><th class="num">Toplam (TL)</th><th>İşlem</th>
          </tr></thead><tbody>${tedarikciler.map((t) => {
            const f = faturaHarita.get(t.id);
            return `<tr>
              <td><b>${esc(t.firma_adi)}</b></td><td>${t.vade_gun ?? 30} gün</td>
              <td class="num">${f ? f.adet : 0}</td><td class="num">${f ? tlBicim(f.toplam) : '—'}</td>
              <td>
                <button type="button" class="secondary" data-ted-filtre="${esc(t.firma_adi)}">Faturaları süz</button>
                <a class="dugme secondary" href="#tedarikciler?q=${encodeURIComponent(t.firma_adi)}">Cari</a>
              </td>
            </tr>`;
          }).join('')}</tbody></table></div>` : '<p class="form-ipucu">Kayıtlı tedarikçi yok.</p>'}
        </div>`;
      container.querySelectorAll('[data-ted-filtre]').forEach((b) =>
        b.addEventListener('click', () => tedarikciFiltrele && tedarikciFiltrele(b.dataset.tedFiltre))
      );
    } catch (err) {
      if (container.isConnected) container.innerHTML = `<div class="card" role="alert">${esc(err.message)}</div>`;
    }
  }

  // ---- Fiyat Geçmişi sekmesi ----
  async function fiyatGecmisiCiz(container, { bas, bit, faturaAc } = {}) {
    container.innerHTML = '<div class="card"><div class="empty-state">Fiyat geçmişi yükleniyor…</div></div>';
    try {
      const qs = new URLSearchParams();
      if (bas) qs.set('bas', bas);
      if (bit) qs.set('bit', bit);
      const d = await Api.get(`/api/faturalar/alis-gecmisi/donem?${qs.toString()}`);
      if (!container.isConnected) return;
      const satirlar = (liste) => liste.length ? `<div class="tablo-kaydir"><table><thead><tr>
        <th>Ürün</th><th class="num">Önceki</th><th class="num">Son</th><th class="num">Değişim</th><th>Tarih</th><th>Belge</th>
      </tr></thead><tbody>${liste.slice(0, 25).map((x) => `<tr>
        <td><b>${esc(x.ad)}</b></td>
        <td class="num">${tlBicim(x.onceki_maliyet, x.para_birimi || 'TRY')}</td>
        <td class="num"><b>${tlBicim(x.son_maliyet, x.para_birimi || 'TRY')}</b></td>
        <td class="num"><span class="badge ${x.degisim_yuzde > 0 ? 'danger' : 'ok'}">${x.degisim_yuzde > 0 ? '+' : ''}%${sayiBicim(x.degisim_yuzde)}</span></td>
        <td>${esc(tarihBicim(x.son_tarih))}</td>
        <td>${x.baglanti?.fatura_id ? `<button type="button" class="secondary" data-ac-fatura="${x.baglanti.fatura_id}">#${x.baglanti.fatura_id}</button>` : '—'}</td>
      </tr>`).join('')}</tbody></table></div>` : '<p class="form-ipucu">Kayıt yok.</p>';

      container.innerHTML = `
        <div class="card" id="fa-fiyat-sekme" style="margin-bottom:12px">
          <p class="form-ipucu" style="margin-top:0">${esc(d.uyari || 'Değerler gerçekleşmiş geçmiş alış maliyetidir; güncel teklif değildir.')} · Zam eşiği: <b>%${sayiBicim(d.esik_yuzde ?? 15)}</b></p>
          <h4 style="margin:8px 0">En Çok Zamlananlar (${d.en_cok_zamlanan?.length || 0})</h4>
          ${satirlar(d.en_cok_zamlanan || [])}
          <h4 style="margin:14px 0 8px">Fiyatı Düşenler (${d.en_cok_dusen?.length || 0})</h4>
          ${satirlar(d.en_cok_dusen || [])}
        </div>`;
      container.querySelectorAll('[data-ac-fatura]').forEach((b) =>
        b.addEventListener('click', () => faturaAc && faturaAc(Number(b.dataset.acFatura)))
      );
    } catch (err) {
      if (container.isConnected) container.innerHTML = `<div class="card" role="alert">${esc(err.message)}</div>`;
    }
  }

  // ---- Ödeme takvimi (haftalık görünüm; para birimleri ayrı gösterilir) ----
  const ODEME_ROZET = { pesin: ['ok', 'Peşin'], vadeli: ['warn', 'Vadeli'], haftalik: ['operasyon-mavi', 'Haftalık'], belirsiz: ['muted', 'Belirsiz'] };
  const odemeRozetiHtml = (sekli) => {
    const [sinif, ad] = ODEME_ROZET[sekli] || ODEME_ROZET.belirsiz;
    return `<span class="badge ${sinif}">${ad}</span>`;
  };
  const gunAy = (s) => {
    const m = String(s || '').match(/^\d{4}-(\d{2})-(\d{2})/);
    return m ? `${m[2]}.${m[1]}` : '—';
  };
  const toplamlarHtml = (liste) => {
    const parcalar = (liste || []).filter((g) => Number(g.kurus) !== 0 || Number(g.tutar) !== 0).map((g) => tlBicim(g.tutar, g.para_birimi));
    return parcalar.length ? esc(parcalar.join(' · ')) : '—';
  };
  const takvimKayitTablosu = (kayitlar) => (kayitlar?.length
    ? `<div class="tablo-kaydir"><table><thead><tr><th>Tedarikçi</th><th>Belge no</th><th>Vade</th><th>Ödeme şekli</th><th class="num">Kalan</th></tr></thead><tbody>
        ${kayitlar.map((k) => `<tr><td>${esc(k.firma_adi || '—')}</td><td>${esc(k.belge_no || '—')}</td>
          <td>${esc(tarihBicim(k.vade))}${k.gecikmis ? ' <span class="badge danger">Gecikti</span>' : ''}</td>
          <td>${odemeRozetiHtml(k.odeme_sekli)}</td>
          <td class="num"><b>${tlBicim(k.kalan, k.para_birimi || 'TRY')}</b></td></tr>`).join('')}
      </tbody></table></div>`
    : '');
  async function odemeTakvimiCiz(el) {
    el.innerHTML = '<p class="form-ipucu">Ödeme takvimi yükleniyor…</p>';
    let t;
    try {
      t = await Api.get('/api/faturalar/odeme-takvimi');
    } catch (err) {
      if (el.isConnected && (err.status === 403 || err.data?.status === 403)) el.innerHTML = "";
      else if (el.isConnected) el.innerHTML = `<p class="form-ipucu" role="alert">Ödeme takvimi yüklenemedi: ${esc(err.message)}</p>`;
      return;
    }
    if (!el.isConnected) return;
    const gecikmis = t.gecikmis || { kayitlar: [], toplamlar: [] };
    // Ödemesi olmayan haftalar alt alta boş kart açmaz, tek satırda yazılır
    const doluHafta = (h) => h.kayitlar?.length || h.haftalik_depolar?.length;
    const bosHaftalar = (t.haftalar || []).filter((h) => !doluHafta(h)).map((h) => `${gunAy(h.bas)} – ${gunAy(h.bit)}`);
    const haftalar = (t.haftalar || []).map((h, i) => {
      if (!doluHafta(h)) return '';
      const depolar = (h.haftalik_depolar || []).map((d) => `<li>${esc(d.firma_adi || '—')} · ${esc(d.odeme_gunu_adi || '')} · ${esc(d.adet)} adet · <b>${toplamlarHtml(d.toplamlar)}</b></li>`).join('');
      return `<section class="card" style="margin-top:10px">
        <h4 style="margin:0 0 6px">${esc(gunAy(h.bas))} – ${esc(gunAy(h.bit))}${h.bu_hafta || i === 0 ? ' <span class="badge ok">Bu hafta</span>' : ''}
          <small class="form-ipucu" style="margin-left:8px">Toplam: ${toplamlarHtml(h.toplamlar)}</small></h4>
        ${h.kayitlar?.length ? takvimKayitTablosu(h.kayitlar) : '<p class="form-ipucu">Ödeme yok</p>'}
        ${depolar ? `<h5 style="margin:10px 0 4px">Haftalık ödemeli depolar</h5><ul class="fa-takvim-depolar">${depolar}</ul>` : ''}
      </section>`;
    }).join('');
    el.innerHTML = `<div class="card" id="fa-odeme-takvimi-kart">
        <h3 style="margin-top:0">Ödeme takvimi</h3>
        ${gecikmis.kayitlar?.length ? `<section class="card" style="border-left:4px solid var(--danger)">
          <h4 style="margin:0 0 6px"><span class="badge danger">Gecikmiş</span> <small class="form-ipucu" style="margin-left:8px">Toplam: ${toplamlarHtml(gecikmis.toplamlar)}</small></h4>
          ${takvimKayitTablosu(gecikmis.kayitlar)}</section>` : '<p class="form-ipucu">Gecikmiş ödeme yok.</p>'}
        ${haftalar}
        ${bosHaftalar.length ? `<p class="form-ipucu" style="margin-top:10px">${WebDil.t('Ödeme olmayan haftalar')}: ${esc(bosHaftalar.join(', '))}</p>` : ''}
        ${t.vadesiz?.adet ? `<p class="form-ipucu" style="margin-top:10px">Vadesi belirsiz ${esc(t.vadesiz.adet)} belge var · ${toplamlarHtml(t.vadesiz.toplamlar)}</p>` : ''}
      </div>`;
  }

  // ---- Ödemeler ve Vadeler sekmesi ----
  async function odemelerCiz(container, { vadeAralik = '30' } = {}) {
    let secili = vadeAralik || '30';
    let istek = 0;
    container.innerHTML = `
      <div id="fa-borcsuz"></div>
      <div class="card" id="fa-odemeler-sekme">
        <div class="toolbar">
          <label>Vade aralığı
            <select id="fa-vade-aralik">${VADE_ARALIKLARI.map(([k, ad]) => `<option value="${k}"${secili === k ? ' selected' : ''}>${ad}</option>`).join('')}</select>
          </label>
          <span class="spacer"></span>
          <a class="dugme secondary" id="fa-ted-vade-link" href="#tedarikciler?vade=${encodeURIComponent(secili)}">Tedarikçilerde Ödeme Kaydet →</a>
        </div>
        <div id="fa-vade-sonuc" aria-live="polite">Yükleniyor…</div>
      </div>
      <div id="fa-odeme-takvimi" style="margin-top:12px"></div>`;
    odemeTakvimiCiz(container.querySelector('#fa-odeme-takvimi')).catch(() => {});
    const sel = container.querySelector('#fa-vade-aralik');
    const sonuc = container.querySelector('#fa-vade-sonuc');
    const link = container.querySelector('#fa-ted-vade-link');

    const yukle = async () => {
      const no = ++istek;
      secili = sel.value;
      link.href = `#tedarikciler?vade=${encodeURIComponent(secili)}`;
      sonuc.textContent = 'Yükleniyor…';
      try {
        const v = await Api.get('/api/tedarikciler/vadeler/liste?aralik=' + encodeURIComponent(secili));
        if (no !== istek || !sonuc.isConnected) return;
        if (!v.liste?.length) {
          sonuc.innerHTML = '<p class="form-ipucu">Bu aralıkta açık ödeme yok.</p>';
          return;
        }
        const toplam = (v.toplamlar || []).map((g) => tlBicim(g.tutar, g.para_birimi)).join(' · ');
        sonuc.innerHTML = `<p style="margin-top:0">Toplam açık tutar: <b>${esc(toplam)}</b> (${v.liste.length} belge)</p>
          <div class="tablo-kaydir"><table><thead><tr><th>Vade</th><th>Tedarikçi</th><th>Belge</th><th class="num">Kalan</th></tr></thead><tbody>
            ${v.liste.map((f) => `<tr>
              <td>${esc(tarihBicim(f.vade))} ${f.gecikmis ? '<span class="badge danger">Gecikti</span>' : ''}</td>
              <td>${esc(f.firma_adi)}</td><td>${esc(f.belge_no || f.aciklama || `Belge #${f.id}`)}</td>
              <td class="num"><b>${tlBicim(f.kalan, f.para_birimi)}</b></td>
            </tr>`).join('')}
          </tbody></table></div>`;
      } catch (err) {
        if (no === istek && sonuc.isConnected) sonuc.textContent = err.message;
      }
    };
    sel.addEventListener('change', yukle);
    window.TedarikciSecimi.borcsuzKartiCiz(container.querySelector('#fa-borcsuz'), yukle);
    await yukle();
  }

  // ---- Eksik Teslimatlar sekmesi ----
  async function eksikTeslimatCiz(container, { admin = true, faturaAc } = {}) {
    container.innerHTML = '<div class="card"><div class="empty-state">Eksik teslimatlar kontrol ediliyor…</div></div>';
    try {
      const liste = [];
      if (admin) {
        const y = await Api.get('/api/aylik-rapor/alis?suzgec=son_90_gun');
        const eksik = (y.rapor?.f_kontrol || []).find((k) => k.kod === 'eksik_teslimat');
        if (eksik?.kayitlar?.length) liste.push(...eksik.kayitlar);
      }
      const stogaAlinmamis = await Api.get('/api/faturalar?durum=onaylandi');
      if (!container.isConnected) return;
      container.innerHTML = `
        <div class="card" id="fa-eksik-sekme">
          <h3 style="margin-top:0">Eksik Teslimatlar ve Stoğa Alınmamış Faturalar</h3>
          ${liste.length ? `<h4>Eksik Teslimat Tespit Edilenler (${liste.length})</h4>
            <div class="tablo-kaydir" style="margin-bottom:12px"><table><thead><tr><th>Fatura</th><th>Tedarikçi</th><th>Detay</th><th></th></tr></thead><tbody>
              ${liste.map((x) => `<tr><td>${esc(x.fatura_no || `#${x.id}`)}</td><td>${esc(x.tedarikci_ad || x.tedarikci || '—')}</td>
                <td>${esc(x.neden || (x.eksik_adet ? `${x.eksik_adet} adet eksik` : 'Eksik teslimat'))}</td>
                <td><button type="button" class="secondary" data-ac-fatura="${x.id}">Aç</button></td></tr>`).join('')}
            </tbody></table></div>` : '<p class="form-ipucu">Son 90 günde eksik teslimat kaydı yok.</p>'}
          <h4>Onaylandı · Stoğa Alınmamış (${stogaAlinmamis.length})</h4>
          ${stogaAlinmamis.length ? `<div class="tablo-kaydir"><table><thead><tr><th>Tarih</th><th>Tedarikçi</th><th>Fatura No</th><th class="num">Toplam</th><th></th></tr></thead><tbody>
            ${stogaAlinmamis.map((f) => `<tr><td>${esc(f.tarih ? tarihBicim(f.tarih) : typeof WebDil !== 'undefined' ? WebDil.t('tarih okunamadı') : 'tarih okunamadı')}</td><td>${esc(f.tedarikci_ad || '—')}</td>
              <td>${esc(f.fatura_no || '—')}</td><td class="num">${f.toplam != null ? tlBicim(f.toplam, f.para_birimi || 'TRY') : '—'}</td>
              <td><button type="button" class="secondary" data-ac-fatura="${f.id}">Aç</button></td></tr>`).join('')}
          </tbody></table></div>` : '<p class="form-ipucu">Stoğa alınmayı bekleyen onaylı fatura yok.</p>'}
        </div>`;
      container.querySelectorAll('[data-ac-fatura]').forEach((b) =>
        b.addEventListener('click', () => faturaAc && faturaAc(Number(b.dataset.acFatura)))
      );
    } catch (err) {
      if (container.isConnected) container.innerHTML = `<div class="card" role="alert">${esc(err.message)}</div>`;
    }
  }

  // ---- Analizler sekmesi ----
  async function analizlerCiz(container, { admin = true, depoAc } = {}) {
    container.innerHTML = '<div class="card"><div class="empty-state">Analizler yükleniyor…</div></div>';
    try {
      const [degisim, stok] = await Promise.all([
        admin ? Api.get('/api/aylik-rapor/harcama-degisimi').catch(() => null) : Promise.resolve(null),
        Api.get('/api/raporlar/alis-stok-analizi?limit=20').catch(() => null)
      ]);
      if (!container.isConnected) return;
      const degisimP = trySatiri(degisim?.para_birimleri);
      container.innerHTML = `
        <div class="card" id="fa-analizler-sekme" style="margin-bottom:12px">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
            <h3 style="margin:0;flex:1">Harcama Değişimi ve Stok Analizi</h3>
            <button type="button" class="secondary" id="fa-analiz-depo">Depo Karşılaştırma</button>
          </div>
          ${degisimP ? `<h4>Geçen Aya Göre Değişim (${esc(degisim.onceki_ay)} → ${esc(degisim.ay)})</h4>
            <p class="form-ipucu">Önceki: <b>${tlBicim(degisimP.onceki_toplam, degisimP.para_birimi)}</b> · Güncel: <b>${tlBicim(degisimP.guncel_toplam, degisimP.para_birimi)}</b>
              · Fark: <b>${degisimP.hesaplanabilir ? tlBicim(degisimP.toplam_fark, degisimP.para_birimi) : 'Hesaplanamadı'}</b></p>
            ${degisimP.bilesenler?.length ? `<div class="tablo-kaydir"><table><thead><tr><th>Bileşen</th><th class="num">Etki</th></tr></thead><tbody>
              ${degisimP.bilesenler.map((b) => `<tr><td>${esc(b.ad)}</td><td class="num">${tlBicim(b.tutar, degisimP.para_birimi)}</td></tr>`).join('')}
            </tbody></table></div>` : ''}` : '<p class="form-ipucu">Harcama değişimi analizi yönetici yetkisiyle tamamlanmış veya güncel dönem verisi üzerinden görünür.</p>'}
          ${stok?.ozet ? `<h4 style="margin-top:14px">Stok ve Kârlılık Özeti</h4>
            <p class="form-ipucu">İncelenen ürün: <b>${stok.ozet.urun_sayisi ?? 0}</b> · Fazla stok: <b>${stok.ozet.etiket_sayilari?.fazla_stok ?? 0}</b> ·
              Yetersiz stok: <b>${stok.ozet.etiket_sayilari?.yetersiz_stok ?? 0}</b> ·
              Zararına satılan: <b>${stok.ozet.etiket_sayilari?.zararina ?? 0}</b></p>` : ''}
        </div>`;
      container.querySelector('#fa-analiz-depo')?.addEventListener('click', () => depoAc && depoAc());
    } catch (err) {
      if (container.isConnected) container.innerHTML = `<div class="card" role="alert">${esc(err.message)}</div>`;
    }
  }

  // ---- Arşiv sekmesi ----
  async function arsivCiz(container, { admin = true, raporAc, donemFiltrele } = {}) {
    container.innerHTML = '<div class="card"><div class="empty-state">Arşiv yükleniyor…</div></div>';
    try {
      const [arsiv, aylik] = await Promise.all([
        admin ? Api.get('/api/aylik-rapor/alis/arsiv').catch(() => []) : Promise.resolve([]),
        Api.get(`/api/faturalar/aylik?yil=${new Date().getFullYear()}`).catch(() => null)
      ]);
      if (!container.isConnected) return;
      const aylar = Array.isArray(arsiv) ? arsiv : (arsiv?.aylar || []);
      container.innerHTML = `
        <div class="card" id="fa-arsiv-sekme">
          <h3 style="margin-top:0">Dönem Arşivi ve Kapanış Sürümleri</h3>
          ${aylar.length ? `<div class="tablo-kaydir" style="margin-bottom:12px"><table><thead><tr>
            <th>Dönem</th><th class="num">Sürüm</th><th>Durum</th><th>İşlem</th>
          </tr></thead><tbody>${aylar.map((a) => `<tr>
            <td><b>${esc(a.ay)}</b></td><td class="num">v${a.son_surum ?? a.surum ?? 1}</td>
            <td><span class="badge ${a.durum === 'kesin' ? 'ok' : 'warn'}">${a.durum === 'kesin' ? 'Kesin' : 'Kontrol bekliyor'}</span></td>
            <td>
              <button type="button" class="secondary" data-arsiv-rapor="${esc(a.ay)}">Raporu aç</button>
              <button type="button" class="secondary" data-arsiv-liste="${esc(a.ay)}">Faturaları süz</button>
            </td>
          </tr>`).join('')}</tbody></table></div>` : '<p class="form-ipucu">Henüz arşivlenmiş kapanış raporu yok.</p>'}
          ${aylik?.tedarikciler?.length ? `<h4>${aylik.yil} Yılı Tedarikçi Arşivi (${new Set(aylik.tedarikciler.map((t) => t.vkn || t.ad)).size} tedarikçi)</h4>
            <p class="form-ipucu">Yıllık toplam: <b>${aylik.toplamlar.map((t) => esc(tlBicim(t.toplam, t.para_birimi))).join(' · ')}</b></p>` : ''}
        </div>`;
      container.querySelectorAll('[data-arsiv-rapor]').forEach((b) =>
        b.addEventListener('click', () => raporAc && raporAc(b.dataset.arsivRapor))
      );
      container.querySelectorAll('[data-arsiv-liste]').forEach((b) =>
        b.addEventListener('click', () => {
          const a = ayAraligi(`${b.dataset.arsivListe}-01`);
          if (donemFiltrele) donemFiltrele(a.bas, a.bit);
        })
      );
    } catch (err) {
      if (container.isConnected) container.innerHTML = `<div class="card" role="alert">${esc(err.message)}</div>`;
    }
  }

  const FaturaPanel = {
    SUZGECLER,
    SEKMELER,
    VADE_ARALIKLARI,
    ayAraligi,
    trySatiri,
    kartlariKur,
    kartHedefiUygula,
    sekmeFiltresi,
    raporSorgusu,
    raporKimlikNo,
    panelCiz,
    panelIskeletCiz,
    alisRaporuCiz,
    kalemlerCiz,
    tedarikcilerSekmesiCiz,
    fiyatGecmisiCiz,
    odemelerCiz,
    eksikTeslimatCiz,
    analizlerCiz,
    arsivCiz
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = FaturaPanel;
  else kok.FaturaPanel = FaturaPanel;
})(typeof window !== 'undefined' ? window : globalThis);
