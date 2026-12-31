/* global SayfaIsleri */
(function () {
  const BETIK_SURUMU = typeof document !== 'undefined' && document.currentScript?.src ? new URL(document.currentScript.src).search : '';
  let panelYukleniyor = null;
  function panelModulu() {
    if (window.FaturaPanel) return Promise.resolve(window.FaturaPanel);
    if (!panelYukleniyor) {
      panelYukleniyor = new Promise((coz, reddet) => {
        const s = document.createElement('script');
        s.src = `js/views/faturaPanel.js${BETIK_SURUMU}`;
        s.onload = () => (window.FaturaPanel ? coz(window.FaturaPanel) : reddet(new Error('Ay sonu alış raporu yüklenemedi.')));
        s.onerror = () => {
          panelYukleniyor = null;
          s.remove();
          reddet(new Error('Ay sonu alış raporu yüklenemedi; bağlantıyı kontrol edin.'));
        };
        document.head.appendChild(s);
      });
    }
    return panelYukleniyor;
  }

  // Maliyeti girilmemiş satışın kârı bilinmez: kâr sütununa katılmaz, burada sayılır
  const EKSIK = { alan: 'maliyeti_eksik', baslik: WebDil.t("Maliyeti eksik satış") };
  const RAPORLAR = {
    'alis-grafikleri': {
      baslik: WebDil.t('Tedarikçi ve Maliyet Grafikleri'),
      alisGrafikleri: true
    },
    'alis-ozeti': {
      baslik: WebDil.t("Ay Sonu Alış Özeti"),
      alisOzeti: true
    },
    satis: {
      baslik: WebDil.t("Satış Raporu (Gün/Hafta/Ay)"),
      periyot: true,
      tarih: true,
      kolonlar: [
        { alan: 'donem', baslik: WebDil.t("Dönem") },
        { alan: 'satis_adedi', baslik: WebDil.t("Satış Adedi") },
        { alan: 'satis_tutari', baslik: WebDil.t("Satış Tutarı"), tl: true },
        { alan: 'iade_tutari', baslik: WebDil.t("İade"), tl: true },
        { alan: 'toplam_ciro', baslik: WebDil.t("Ciro"), tl: true }
      ]
    },
    'en-cok-satan': {
      baslik: WebDil.t("En Çok Satan İlaçlar"),
      tarih: true,
      kolonlar: [
        { alan: 'ilac_adi', baslik: WebDil.t("İlaç") },
        { alan: 'satilan_adet', baslik: WebDil.t("Satılan Adet") },
        { alan: 'iade_adet', baslik: WebDil.t("İade Adedi") },
        { alan: 'toplam_adet', baslik: WebDil.t("Net Adet") },
        { alan: 'toplam_ciro', baslik: WebDil.t("Ciro"), tl: true }
      ]
    },
    'kritik-stok-skt': {
      baslik: WebDil.t("Kritik Stok ve SKT Raporu"),
      kolonlar: [
        { alan: 'ad', baslik: WebDil.t("İlaç") },
        { alan: 'stok', baslik: WebDil.t("Stok") },
        { alan: 'kritik_stok', baslik: WebDil.t("Kritik Sınır") },
        { alan: 'skt', baslik: WebDil.t("SKT") }
      ]
    },
    'kar-zarar': {
      baslik: WebDil.t("Kâr-Zarar Raporu"),
      tarih: true,
      kolonlar: [
        { alan: 'tarih', baslik: WebDil.t("Tarih") },
        { alan: 'toplam_satis', baslik: WebDil.t("Satış Tutarı"), tl: true },
        { alan: 'toplam_iade', baslik: WebDil.t("İade"), tl: true },
        { alan: 'ciro', baslik: WebDil.t("Ciro"), tl: true },
        { alan: 'toplam_maliyet', baslik: WebDil.t("Mal Maliyeti"), tl: true },
        { alan: 'kar', baslik: WebDil.t("Brüt Kâr"), tl: true },
        { alan: 'toplam_gider', baslik: WebDil.t("İşletme Gideri"), tl: true },
        { alan: 'net_kar', baslik: WebDil.t("Net Kâr"), tl: true },
        EKSIK
      ]
    },
    'urun-kar': {
      baslik: WebDil.t("Ürün Bazında Kâr (zararına satılanlar üstte)"),
      tarih: true,
      kolonlar: [
        { alan: 'ilac_adi', baslik: WebDil.t("Ürün") },
        { alan: 'adet', baslik: WebDil.t("Net Adet") },
        { alan: 'ciro', baslik: WebDil.t("Ciro"), tl: true },
        { alan: 'maliyet', baslik: WebDil.t("Maliyet"), tl: true },
        { alan: 'kar', baslik: 'Kâr', tl: true },
        { alan: 'marj', baslik: WebDil.t("Marj %") },
        { alan: 'durum', baslik: WebDil.t("Durum") },
        EKSIK
      ]
    },
    'depo-kar': {
      baslik: WebDil.t("Depo Bazında Kâr"),
      aciklama: WebDil.t('Hesaplama yöntemi: Her satış satırı, satış tarihinden önceki en son mal kabul kaydının deposuna bağlanır; satış öncesi mal kabulü olmayan ürünler "Depo bilinmiyor" altında toplanır.'),
      tarih: true,
      kolonlar: [
        { alan: 'depo', baslik: WebDil.t("Depo") },
        { alan: 'urun_sayisi', baslik: WebDil.t("Ürün") },
        { alan: 'satilan_adet', baslik: WebDil.t("Satılan Adet") },
        { alan: 'ciro', baslik: WebDil.t("Ciro"), tl: true },
        { alan: 'maliyet', baslik: WebDil.t("Maliyet"), tl: true },
        { alan: 'kar', baslik: 'Kâr', tl: true },
        { alan: 'marj', baslik: WebDil.t("Marj %") },
        EKSIK
      ]
    },
    'recete-sgk': {
      baslik: WebDil.t("Reçete/SGK İşlem Raporu"),
      tarih: true,
      kolonlar: [
        { alan: 'id', baslik: WebDil.t("Satış No") },
        { alan: 'tarih', baslik: WebDil.t("Tarih") },
        { alan: 'musteri_adi', baslik: WebDil.t("Müşteri") },
        { alan: 'recete_no', baslik: WebDil.t("Reçete No") },
        { alan: 'recete_turu', baslik: WebDil.t("Tür") },
        { alan: 'doktor_adi', baslik: WebDil.t("Doktor") },
        { alan: 'toplam_tutar', baslik: WebDil.t("Tutar"), tl: true }
      ]
    },
    'kontrollu-ilac': {
      baslik: WebDil.t("Kontrollü İlaç Defteri (kırmızı/yeşil reçete)"),
      tarih: true,
      kolonlar: [
        { alan: 'tarih', baslik: WebDil.t("Tarih") },
        { alan: 'ilac_adi', baslik: WebDil.t("İlaç") },
        { alan: 'recete_rengi', baslik: WebDil.t("Reçete") },
        { alan: 'giris', baslik: WebDil.t("Giriş") },
        { alan: 'cikis', baslik: WebDil.t("Çıkış") },
        { alan: 'bakiye', baslik: WebDil.t("Bakiye") },
        { alan: 'recete_no', baslik: WebDil.t("Reçete No") },
        { alan: 'doktor', baslik: WebDil.t("Doktor") },
        { alan: 'hasta', baslik: WebDil.t("Hasta") },
        { alan: 'hasta_tc', baslik: WebDil.t("Hasta TC") },
        { alan: 'aciklama', baslik: WebDil.t("Açıklama") }
      ]
    },
    'recete-defteri': {
      baslik: WebDil.t("Reçete Kayıt Defteri"),
      tarih: true,
      kolonlar: [
        { alan: 'sira', baslik: WebDil.t("Sıra") },
        { alan: 'tarih', baslik: WebDil.t("Tarih") },
        { alan: 'recete_no', baslik: WebDil.t("Reçete No") },
        { alan: 'recete_turu', baslik: WebDil.t("Tür") },
        { alan: 'hasta', baslik: WebDil.t("Hasta") },
        { alan: 'hasta_tc', baslik: WebDil.t("Hasta TC") },
        { alan: 'doktor', baslik: WebDil.t("Doktor") },
        { alan: 'ilaclar', baslik: WebDil.t("İlaçlar") },
        { alan: 'tutar', baslik: WebDil.t("Tutar"), tl: true }
      ]
    },
    'doktor-bazinda': {
      baslik: WebDil.t("Doktor Bazında Reçete Raporu"),
      tarih: true,
      kolonlar: [
        { alan: 'doktor', baslik: WebDil.t("Doktor") },
        { alan: 'recete_sayisi', baslik: WebDil.t("Reçete") },
        { alan: 'ciro', baslik: WebDil.t("Ciro"), tl: true },
        { alan: 'son_recete', baslik: WebDil.t("Son Reçete") },
        { alan: 'en_cok_yazilan', baslik: WebDil.t("En Çok Yazılan") }
      ]
    },
    'olu-stok': {
      baslik: WebDil.t("Ölü Stok (90 gündür satılmayan)"),
      kolonlar: [
        { alan: 'ad', baslik: WebDil.t("Ürün") },
        { alan: 'kategori', baslik: WebDil.t("Kategori") },
        { alan: 'stok', baslik: WebDil.t("Stok") },
        { alan: 'son_satis', baslik: WebDil.t("Son Satış") },
        { alan: 'en_yakin_skt', baslik: WebDil.t("En Yakın SKT") },
        { alan: 'bagli_sermaye', baslik: WebDil.t("Bağlı Sermaye"), tl: true }
      ]
    },
    abc: {
      baslik: WebDil.t("ABC Analizi (ciro payına göre)"),
      tarih: true,
      kolonlar: [
        { alan: 'sinif', baslik: WebDil.t("Sınıf") },
        { alan: 'ad', baslik: WebDil.t("Ürün") },
        { alan: 'adet', baslik: WebDil.t("Net Adet") },
        { alan: 'ciro', baslik: WebDil.t("Ciro"), tl: true },
        { alan: 'pay', baslik: WebDil.t("Pay (%)") },
        { alan: 'kumulatif_pay', baslik: WebDil.t("Kümülatif (%)") },
        { alan: 'brut_kar', baslik: WebDil.t("Brüt Kâr"), tl: true },
        EKSIK
      ]
    },
    'stok-yaslandirma': {
      baslik: WebDil.t("Stok Yaşlandırma (raf bekleme süresi)"),
      kolonlar: [
        { alan: 'dilim', baslik: WebDil.t("Dilim") },
        { alan: 'ad', baslik: WebDil.t("Ürün") },
        { alan: 'parti_no', baslik: WebDil.t("Parti") },
        { alan: 'giris_tarihi', baslik: WebDil.t("Giriş") },
        { alan: 'bekleme_gun', baslik: WebDil.t("Bekleme (gün)") },
        { alan: 'miktar', baslik: WebDil.t("Adet") },
        { alan: 'maliyet', baslik: WebDil.t("Maliyet"), tl: true },
        { alan: 'skt', baslik: WebDil.t("SKT") }
      ]
    },
    'tedarikci-alim': {
      baslik: WebDil.t("Tedarikçi Bazında Alım"),
      tarih: true,
      kolonlar: [
        { alan: 'tedarikci', baslik: WebDil.t("Tedarikçi") },
        { alan: 'fatura_sayisi', baslik: WebDil.t("Fatura") },
        { alan: 'kutu', baslik: WebDil.t("Kutu") },
        { alan: 'mf', baslik: WebDil.t("MF (bedelsiz)") },
        { alan: 'mf_orani', baslik: WebDil.t("MF Oranı (%)") },
        { alan: 'tutar', baslik: WebDil.t("Alım Tutarı"), tl: true }
      ]
    },
    'tedarikci-fiyat': {
      baslik: WebDil.t("Tedarikçi Fiyat Karşılaştırma"),
      kolonlar: [
        { alan: 'ilac_adi', baslik: WebDil.t("Ürün") },
        { alan: 'tedarikci', baslik: WebDil.t("Tedarikçi") },
        { alan: 'son_maliyet', baslik: WebDil.t("Son Birim Maliyet"), tl: true },
        { alan: 'ortalama_maliyet', baslik: WebDil.t("Ortalama"), tl: true },
        { alan: 'fark_yuzde', baslik: WebDil.t("En Ucuzdan Fark (%)") },
        { alan: 'en_ucuz', baslik: WebDil.t("En Ucuz") },
        { alan: 'alim_sayisi', baslik: WebDil.t("Alım Sayısı") },
        { alan: 'son_alim', baslik: WebDil.t("Son Alım") }
      ]
    },
    iadeler: {
      baslik: WebDil.t("İade Raporu"),
      tarih: true,
      kolonlar: [
        { alan: 'id', baslik: WebDil.t("İade No") },
        { alan: 'tarih', baslik: WebDil.t("Tarih") },
        { alan: 'tur', baslik: WebDil.t("Tür") },
        { alan: 'satis_id', baslik: WebDil.t("Satış No") },
        { alan: 'urunler', baslik: WebDil.t("Ürünler") },
        { alan: 'toplam_tutar', baslik: WebDil.t("Tutar"), tl: true },
        { alan: 'nakit_iade', baslik: WebDil.t("Veresiyeden Nakit Verilen"), tl: true },
        { alan: 'hediye_ceki_nakit', baslik: WebDil.t("Hediye Çekinden Nakit Verilen"), tl: true },
        { alan: 'stoga_alindi', baslik: WebDil.t("Stoğa Alındı") },
        { alan: 'neden', baslik: WebDil.t("Neden") }
      ]
    },
    'kampanya-performansi': {
      baslik: WebDil.t("Kampanya Performansı"),
      tarih: true,
      kolonlar: [
        { alan: 'kampanya_adi', baslik: WebDil.t("Kampanya") },
        { alan: 'satis_adedi', baslik: WebDil.t("Satış Adedi") },
        { alan: 'toplam_adet', baslik: WebDil.t("Satılan Adet") },
        { alan: 'toplam_indirim', baslik: WebDil.t("Verilen İndirim"), tl: true },
        { alan: 'net_ciro', baslik: WebDil.t("Ciro"), tl: true },
        { alan: 'brut_kar', baslik: WebDil.t("Brüt Kâr"), tl: true },
        EKSIK
      ]
    },
    'parti-skt': {
      baslik: WebDil.t("Parti Bazlı SKT Raporu (180 gün)"),
      kolonlar: [
        { alan: 'ilac_adi', baslik: WebDil.t("Ürün") },
        { alan: 'parti_no', baslik: WebDil.t("Parti No") },
        { alan: 'sube_adi', baslik: WebDil.t("Şube") },
        { alan: 'skt', baslik: WebDil.t("SKT") },
        { alan: 'kalan_gun', baslik: WebDil.t("Kalan Gün") },
        { alan: 'miktar', baslik: WebDil.t("Miktar") },
        { alan: 'alis_degeri', baslik: WebDil.t("Alış Değeri"), tl: true }
      ]
    },
    envanter: {
      baslik: WebDil.t('Tarihli Envanter'),
      envanter: true,
      kolonlar: [
        { alan: 'urun', baslik: WebDil.t('Ürün') },
        { alan: 'barkod', baslik: WebDil.t('Barkod') },
        { alan: 'stok', baslik: WebDil.t('Stok adedi') },
        { alan: 'birim_maliyet', baslik: WebDil.t('Birim Maliyet'), tl: true },
        { alan: 'toplam_deger', baslik: WebDil.t('Toplam değer'), tl: true },
        { alan: 'maliyet_dayanagi', baslik: WebDil.t('Maliyet dayanağı'), cevir: true },
        { alan: 'stok_dayanagi', baslik: WebDil.t('Stok dayanağı'), cevir: true }
      ]
    },
    'stok-degeri': {
      baslik: WebDil.t("Stok Değeri Raporu"),
      kolonlar: [
        { alan: 'kategori', baslik: WebDil.t("Kategori") },
        { alan: 'urun_cesidi', baslik: WebDil.t("Ürün Çeşidi") },
        { alan: 'toplam_adet', baslik: WebDil.t("Toplam Adet") },
        { alan: 'alis_degeri', baslik: WebDil.t("Alış Değeri"), tl: true },
        { alan: 'satis_degeri', baslik: WebDil.t("Satış Değeri"), tl: true },
        { alan: 'maliyeti_eksik', baslik: WebDil.t("Maliyeti eksik ürün") }
      ]
    },
    'urun-tipi': {
      baslik: WebDil.t("Ürün Tipi Bazında Satış"),
      tarih: true,
      kolonlar: [
        { alan: 'urun_tipi_adi', baslik: WebDil.t("Ürün Tipi") },
        { alan: 'toplam_adet', baslik: WebDil.t("Net Adet") },
        { alan: 'toplam_ciro', baslik: WebDil.t("Ciro"), tl: true },
        { alan: 'ciro_payi', baslik: WebDil.t("Ciro Payı (%)") },
        { alan: 'brut_kar', baslik: WebDil.t("Brüt Kâr"), tl: true },
        EKSIK
      ]
    },
    'personel-performans': {
      baslik: WebDil.t("Personel Satış Performansı"),
      tarih: true,
      kolonlar: [
        { alan: 'personel', baslik: WebDil.t("Personel") },
        { alan: 'rol', baslik: WebDil.t("Rol") },
        { alan: 'satis_adedi', baslik: WebDil.t("Satış Adedi") },
        { alan: 'toplam_ciro', baslik: WebDil.t("Ciro"), tl: true },
        { alan: 'ortalama_sepet', baslik: WebDil.t("Ortalama Sepet"), tl: true },
        { alan: 'sepet_kalem', baslik: WebDil.t("Sepet Başına Ürün") },
        { alan: 'brut_kar', baslik: WebDil.t("Brüt Kâr"), tl: true },
        EKSIK,
        { alan: 'oneri_adedi', baslik: WebDil.t("Öneriden Satılan") },
        { alan: 'oneri_cirosu', baslik: WebDil.t("Öneri Cirosu"), tl: true }
      ]
    }
  };

  function filtreleriOku(container) {
    return {
      periyot: container.querySelector('#rapor-periyot')?.value,
      baslangic: container.querySelector('#rapor-baslangic')?.value,
      bitis: container.querySelector('#rapor-bitis')?.value,
      tarih: container.querySelector('#rapor-envanter-tarih')?.value,
      yontem: container.querySelector('#rapor-envanter-yontem')?.value
    };
  }

  function queryOlustur(container) {
    const f = filtreleriOku(container);
    const params = new URLSearchParams();
    if (f.periyot) params.set('periyot', f.periyot);
    if (f.baslangic) params.set('baslangic', f.baslangic);
    if (f.bitis) params.set('bitis', f.bitis);
    if (f.tarih) params.set('tarih', f.tarih);
    if (f.yontem) params.set('yontem', f.yontem);
    return params;
  }

  function hucre(kolon, deger) {
    if (kolon.cevir) return UI.esc(WebDil.t(deger));
    if (kolon.tl) return deger == null ? '—' : UI.tl(deger);
    // Haftalık dönem: "pazartesi – pazar"
    const hafta = typeof deger === 'string' && /^(\d{4}-\d{2}-\d{2}) – (\d{4}-\d{2}-\d{2})$/.exec(deger);
    if (hafta) return UI.esc(`${UI.tarih(hafta[1])} – ${UI.tarih(hafta[2])}`);
    if (typeof deger === 'string' && /^\d{4}-\d{2}-\d{2}([ T]|$)/.test(deger)) return UI.esc(UI.tarih(deger));
    if (typeof deger === 'number' && Number.isFinite(deger)) {
      if (/(?:^|_)id$/.test(kolon.alan)) return UI.esc(String(deger));
      const temiz = Object.is(deger, -0) || Math.abs(deger) < 1e-9 ? 0 : deger;
      return UI.esc(temiz.toLocaleString(WebDil.yerel, { maximumFractionDigits: 2 }));
    }
    if (['Hiç satılmadı', 'Belirtilmemiş', 'Maliyeti eksik'].includes(deger)) return UI.esc(WebDil.t(deger));
    const tarihAlani = /(?:tarih|skt|son_satis|son_alim)/.test(kolon.alan);
    return UI.esc(tarihAlani && WebDil.dil === 'en' ? UI.tarih(deger) : deger ?? '-');
  }

  async function raporGoster(container, tip, sayfa, guncelMi = () => true) {
    const tanim = RAPORLAR[tip];
    const sorgu = sayfa?.filtreler || queryOlustur(container);
    const param = new URLSearchParams(sorgu);
    if (sayfa) {
      param.set('limit', '100');
      param.set('offset', sayfa.offset);
      param.set('surum', sayfa.surum);
      param.set('q', sayfa.q);
      param.set('sirala', sayfa.sira);
    }
    const veri = await Api.get(`/api/raporlar/${tip}?${param}`);
    const tbody = container.querySelector('#rapor-tbody');
    if (!guncelMi() || !tbody?.isConnected) return null;
    const rows = sayfa ? veri.satirlar : veri;
    // Tarih kutuları bilgisayarın diline göre yazar; gösterilen dönem programın biçimiyle de yazılır
    const aralik = container.querySelector('#rapor-aralik');
    const bas = param.get('baslangic');
    const bit = param.get('bitis');
    aralik.hidden = !bas && !bit;
    aralik.textContent = aralik.hidden ? '' : WebDil.t('Gösterilen dönem: {ilk} – {son}', { ilk: bas ? UI.tarih(bas) : '…', son: bit ? UI.tarih(bit) : '…' });
    container.querySelector('#rapor-thead').innerHTML =
      '<tr>' + tanim.kolonlar.map((k) => `<th${k.tl ? ' class="num"' : ''}>${k.baslik}</th>`).join('') + '</tr>';

    const html = rows.length
      ? rows
          .map(
            (r) =>
              '<tr>' +
              tanim.kolonlar
                .map((k) => `<td${k.tl ? ' class="num"' : ''}>${hucre(k, r[k.alan])}</td>`)
                .join('') +
              '</tr>'
          )
          .join('')
      : `<tr><td colspan="${tanim.kolonlar.length}" class="empty-state">${WebDil.t("Kayıt bulunamadı")}</td></tr>`;
    const offset = veri.yenilendi ? 0 : sayfa?.offset;
    if (!offset) tbody.innerHTML = html;
    else if (rows.length) tbody.insertAdjacentHTML('beforeend', html);
    const cikti = new URLSearchParams(sorgu);

    cikti.set('format', 'csv');
    container.querySelector('#rapor-csv').href = `/api/raporlar/${tip}?${cikti}`;
    cikti.set('format', 'pdf');
    container.querySelector('#rapor-pdf').href = `/api/raporlar/${tip}?${cikti}`;
    return sayfa ? { offset: offset + rows.length, surum: veri.surum, toplam: veri.toplam, devam: Boolean(rows.length) } : null;
  }

  function filtreAlanlariCiz(container, tip) {
    const tanim = RAPORLAR[tip];
    const alan = container.querySelector('#rapor-filtreler');
    let html = '';
    if (tanim.periyot) {
      html += `
        <div>
          <label for="rapor-periyot">${WebDil.t("Periyot")}</label>
          <select id="rapor-periyot">
            <option value="gunluk">${WebDil.t("Günlük")}</option>
            <option value="haftalik">${WebDil.t("Haftalık")}</option>
            <option value="aylik">${WebDil.t("Aylık")}</option>
          </select>
        </div>`;
    }
    if (tanim.tarih) {
      html += `
        <div><label for="rapor-baslangic">${WebDil.t("Başlangıç")}</label><input type="date" id="rapor-baslangic" /></div>
        <div><label for="rapor-bitis">${WebDil.t("Bitiş")}</label><input type="date" id="rapor-bitis" /></div>`;
    }
    if (tanim.envanter) {
      const bugun = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date());
      html += `<div><label for="rapor-envanter-tarih">${WebDil.t('Envanter tarihi')}</label>
        <input type="date" id="rapor-envanter-tarih" value="${bugun}" max="${bugun}"></div>
        <div><label for="rapor-envanter-yontem">${WebDil.t('Maliyet yöntemi')}</label>
        <select id="rapor-envanter-yontem"><option value="son_alis">${WebDil.t('Son alış')}</option>
        <option value="agirlikli_ortalama">${WebDil.t('Alış miktarı ağırlıklı ortalama')}</option></select></div>`;
    }
    alan.innerHTML = html;
  }

  const view = {
    async render(container, ctx) {
      const sorgu = ctx?.sorgu;
      const ilkTip = sorgu?.get?.('tip') && Object.hasOwn(RAPORLAR, sorgu.get('tip')) ? sorgu.get('tip') : 'satis';
      const alisSecim = sorgu?.get?.('tip') === 'alis-ozeti'
        ? {
          suzgec: sorgu.get('suzgec') || (sorgu.get('ay') ? 'ay' : 'bu_ay'),
          ay: sorgu.get('ay') || '',
          bas: sorgu.get('bas') || '',
          bit: sorgu.get('bit') || '',
          canli: sorgu.get('canli') === '1'
        }
        : {};
      if (sorgu?.get?.('tip')) history.replaceState(null, '', '#raporlar');

      container.innerHTML = `
        <div class="card">
          <div class="toolbar">
            <div>
              <label for="rapor-tip">${WebDil.t("Rapor Tipi")}</label>
              <select id="rapor-tip">
                ${Object.entries(RAPORLAR).map(([key, r]) => `<option value="${key}"${key === ilkTip ? ' selected' : ''}>${r.baslik}</option>`).join('')}
              </select>
            </div>
            <div class="form-grid" id="rapor-filtreler" style="margin:0"></div>
            <div class="spacer"></div>
            <button id="rapor-goruntule">${WebDil.t("Görüntüle")}</button>
            <a id="rapor-csv" class="dugme secondary" download>${WebDil.t("CSV İndir")}</a>
            <a id="rapor-pdf" class="dugme secondary" download>${WebDil.t("PDF İndir")}</a>
          </div>
          <div id="abc-filtreler" hidden>
            <div class="toolbar">
              <input id="abc-ara" type="search" placeholder="Ürün ya da barkod ara" aria-label="ABC raporunda ara">
              <select id="abc-sirala" aria-label="ABC raporu sıralaması">
                <option value="">Ciroya göre</option><option value="ad">Ad (A–Z)</option>
                <option value="ad_ters">Ad (Z–A)</option><option value="adet">Adede göre</option>
              </select>
            </div>
          </div>
          <div id="rapor-alis-ozeti" hidden></div>
          <p id="rapor-aciklama" class="form-ipucu" hidden style="margin:6px 0 10px"></p>
          <p id="rapor-aralik" class="form-ipucu" hidden style="margin:6px 0 10px"></p>
          <table id="rapor-tablo">
            <thead id="rapor-thead"></thead>
            <tbody id="rapor-tbody"></tbody>
          </table>
          <div id="abc-sayfa" hidden><div class="toolbar">
            <span id="abc-toplam" role="status"></span>
            <button id="abc-devam" class="secondary" type="button" disabled>Daha fazla göster</button>
          </div></div>
        </div>
      `;

      const tipSelect = container.querySelector('#rapor-tip');
      const ara = container.querySelector('#abc-ara');
      const sirala = container.querySelector('#abc-sirala');
      const daha = container.querySelector('#abc-devam');
      const alisAlan = container.querySelector('#rapor-alis-ozeti');
      const aciklamaEl = container.querySelector('#rapor-aciklama');
      const tabloEl = container.querySelector('#rapor-tablo');
      const gorBtn = container.querySelector('#rapor-goruntule');
      const csvBtn = container.querySelector('#rapor-csv');
      const pdfBtn = container.querySelector('#rapor-pdf');
      let offset = 0;
      let surum = '';
      let filtreler;
      let istek = 0;
      let zaman;
      const goster = async (devam = false) => {
        clearTimeout(zaman);
        const no = ++istek;
        const tip = tipSelect.value;
        const { alisOzeti, alisGrafikleri, aciklama } = RAPORLAR[tip];
        const ozelRapor = alisOzeti || alisGrafikleri;
        alisAlan.hidden = !ozelRapor;
        if (aciklamaEl) {
          aciklamaEl.textContent = aciklama || '';
          aciklamaEl.hidden = Boolean(ozelRapor) || !aciklama;
        }
        tabloEl.hidden = Boolean(ozelRapor);
        container.querySelector('#rapor-aralik').hidden = true;
        gorBtn.hidden = Boolean(ozelRapor);
        csvBtn.hidden = Boolean(ozelRapor);
        pdfBtn.hidden = Boolean(ozelRapor);
        alisAlan.replaceChildren();
        if (ozelRapor) {
          container.querySelector('#abc-filtreler').hidden = true;
          container.querySelector('#abc-sayfa').hidden = true;
          const govde = alisAlan.appendChild(document.createElement('div'));
          try {
            if (alisGrafikleri) {
              await import(`./faturaAnalizleri.js${BETIK_SURUMU}`);
              if (no === istek && govde.isConnected) window.FaturaAnalizleri.ciz(govde, { admin: ctx?.user?.rol === 'admin', sorgu });
              return;
            }
            const FP = await panelModulu();
            if (no !== istek || !govde.isConnected) return;
            await FP.alisRaporuCiz(govde, {
              admin: ctx?.user?.rol === 'admin',
              baglam: 'raporlar',
              ...alisSecim
            });
            if (no === istek && govde.isConnected) {
              const grafik = document.createElement('button');
              grafik.type = 'button';
              grafik.className = 'secondary';
              grafik.textContent = WebDil.t('Tedarikçi ve Maliyet Grafikleri');
              grafik.addEventListener('click', () => {
                tipSelect.value = 'alis-grafikleri';
                tipSelect.dispatchEvent(new Event('change'));
                tipSelect.focus();
              });
              govde.prepend(grafik);
            }
          } catch (err) {
            if (no === istek) UI.toast(err.message, 'error');
          }
          return;
        }
        const abc = tip === 'abc';
        const oncekiDurum = daha.disabled;
        daha.disabled = true;
        if (!devam) filtreler = queryOlustur(container);
        const sayfa = abc ? { offset: devam ? offset : 0, surum: devam ? surum : '', q: ara.value, sira: sirala.value, filtreler } : null;
        try {
          const sonuc = await SayfaIsleri.izle(container, () => raporGoster(container, tip, sayfa, () => no === istek));
          if (!sonuc || no !== istek) return;
          offset = sonuc.offset;
          surum = sonuc.surum;
          daha.disabled = !sonuc.devam || offset >= sonuc.toplam;
          container.querySelector('#abc-toplam').textContent = `${offset} / ${sonuc.toplam}`;
        } catch (err) {
          if (no === istek) {
            if (devam) daha.disabled = oncekiDurum;
            UI.toast(err.message, 'error');
          }
        }
      };
      filtreAlanlariCiz(container, tipSelect.value);
      await goster();

      tipSelect.addEventListener('change', () => {
        filtreAlanlariCiz(container, tipSelect.value);
        container.querySelector('#abc-filtreler').hidden = tipSelect.value !== 'abc';
        container.querySelector('#abc-sayfa').hidden = tipSelect.value !== 'abc';
        goster();
      });
      container.querySelector('#rapor-goruntule').addEventListener('click', () => goster());
      ara.addEventListener('input', () => {
        istek++;
        daha.disabled = true;
        clearTimeout(zaman);
        zaman = setTimeout(goster, 250);
      });
      sirala.addEventListener('change', () => goster());
      daha.addEventListener('click', () => goster(true));
    }
  };

  Views.raporlar = view;
})();
