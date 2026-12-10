/* global SayfaIsleri */
(function () {
  const RAPORLAR = {
    satis: {
      baslik: WebDil.t("Satış Raporu (Gün/Hafta/Ay)"),
      periyot: true,
      tarih: true,
      kolonlar: [
        { alan: 'donem', baslik: WebDil.t("Dönem") },
        { alan: 'satis_adedi', baslik: WebDil.t("Satış Adedi") },
        { alan: 'toplam_ciro', baslik: WebDil.t("Toplam Ciro"), tl: true }
      ]
    },
    'en-cok-satan': {
      baslik: WebDil.t("En Çok Satan İlaçlar"),
      tarih: true,
      kolonlar: [
        { alan: 'ilac_adi', baslik: WebDil.t("İlaç") },
        { alan: 'toplam_adet', baslik: WebDil.t("Satılan Adet") },
        { alan: 'toplam_ciro', baslik: WebDil.t("Toplam Ciro"), tl: true }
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
        { alan: 'toplam_satis', baslik: WebDil.t("Toplam Satış"), tl: true },
        { alan: 'toplam_iade', baslik: WebDil.t("İade"), tl: true },
        { alan: 'toplam_maliyet', baslik: WebDil.t("Mal Maliyeti"), tl: true },
        { alan: 'kar', baslik: WebDil.t("Brüt Kâr"), tl: true },
        { alan: 'toplam_gider', baslik: WebDil.t("İşletme Gideri"), tl: true },
        { alan: 'net_kar', baslik: WebDil.t("Net Kâr"), tl: true }
      ]
    },
    'urun-kar': {
      baslik: WebDil.t("Ürün Bazında Kâr (zararına satılanlar üstte)"),
      tarih: true,
      kolonlar: [
        { alan: 'ilac_adi', baslik: WebDil.t("Ürün") },
        { alan: 'adet', baslik: WebDil.t("Adet") },
        { alan: 'ciro', baslik: WebDil.t("Ciro"), tl: true },
        { alan: 'maliyet', baslik: WebDil.t("Maliyet"), tl: true },
        { alan: 'kar', baslik: 'Kâr', tl: true },
        { alan: 'marj', baslik: WebDil.t("Marj %") },
        { alan: 'durum', baslik: WebDil.t("Durum") }
      ]
    },
    'depo-kar': {
      baslik: WebDil.t("Depo Bazında Kâr"),
      tarih: true,
      kolonlar: [
        { alan: 'depo', baslik: WebDil.t("Depo") },
        { alan: 'urun_sayisi', baslik: WebDil.t("Ürün") },
        { alan: 'satilan_adet', baslik: WebDil.t("Satılan Adet") },
        { alan: 'ciro', baslik: WebDil.t("Ciro"), tl: true },
        { alan: 'maliyet', baslik: WebDil.t("Maliyet"), tl: true },
        { alan: 'kar', baslik: 'Kâr', tl: true },
        { alan: 'marj', baslik: WebDil.t("Marj %") }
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
        { alan: 'adet', baslik: WebDil.t("Adet") },
        { alan: 'ciro', baslik: WebDil.t("Ciro"), tl: true },
        { alan: 'pay', baslik: WebDil.t("Pay (%)") },
        { alan: 'kumulatif_pay', baslik: WebDil.t("Kümülatif (%)") },
        { alan: 'brut_kar', baslik: WebDil.t("Brüt Kâr"), tl: true }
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
        { alan: 'satis_id', baslik: WebDil.t("Satış No") },
        { alan: 'urunler', baslik: WebDil.t("Ürünler") },
        { alan: 'toplam_tutar', baslik: WebDil.t("Tutar"), tl: true },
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
        { alan: 'toplam_adet', baslik: WebDil.t("Ürün Adedi") },
        { alan: 'toplam_indirim', baslik: WebDil.t("Verilen İndirim"), tl: true },
        { alan: 'net_ciro', baslik: WebDil.t("Net Ciro"), tl: true },
        { alan: 'brut_kar', baslik: WebDil.t("Brüt Kâr"), tl: true }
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
        { alan: 'satis_degeri', baslik: WebDil.t("Satış Değeri"), tl: true }
      ]
    },
    'urun-tipi': {
      baslik: WebDil.t("Ürün Tipi Bazında Satış"),
      tarih: true,
      kolonlar: [
        { alan: 'urun_tipi_adi', baslik: WebDil.t("Ürün Tipi") },
        { alan: 'toplam_adet', baslik: WebDil.t("Satılan Adet") },
        { alan: 'toplam_ciro', baslik: WebDil.t("Ciro"), tl: true },
        { alan: 'ciro_payi', baslik: WebDil.t("Ciro Payı (%)") },
        { alan: 'brut_kar', baslik: WebDil.t("Brüt Kâr"), tl: true }
      ]
    },
    'personel-performans': {
      baslik: WebDil.t("Personel Satış Performansı"),
      tarih: true,
      kolonlar: [
        { alan: 'personel', baslik: WebDil.t("Personel") },
        { alan: 'rol', baslik: WebDil.t("Rol") },
        { alan: 'satis_adedi', baslik: WebDil.t("Satış Adedi") },
        { alan: 'toplam_ciro', baslik: WebDil.t("Toplam Ciro"), tl: true },
        { alan: 'ortalama_sepet', baslik: WebDil.t("Ortalama Sepet"), tl: true },
        { alan: 'sepet_kalem', baslik: WebDil.t("Sepet Başına Ürün") },
        { alan: 'brut_kar', baslik: WebDil.t("Brüt Kâr"), tl: true },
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
    const tarihAlani = /(?:tarih|skt|son_satis|son_alim)/.test(kolon.alan);
    return UI.esc(tarihAlani && WebDil.dil === 'en' ? UI.tarih(deger) : deger ?? '-');
  }

  async function raporGoster(container, tip) {
    const tanim = RAPORLAR[tip];
    const sorgu = queryOlustur(container);
    const adres = `/api/raporlar/${tip}?${sorgu}`;
    const rows = await Api.get(adres);
    const tbody = container.querySelector('#rapor-tbody');
    container.querySelector('#rapor-thead').innerHTML =
      '<tr>' + tanim.kolonlar.map((k) => `<th${k.tl ? ' class="num"' : ''}>${k.baslik}</th>`).join('') + '</tr>';

    tbody.innerHTML = rows.length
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

    sorgu.set('format', 'csv');
    container.querySelector('#rapor-csv').href = `/api/raporlar/${tip}?${sorgu}`;
    sorgu.set('format', 'pdf');
    container.querySelector('#rapor-pdf').href = `/api/raporlar/${tip}?${sorgu}`;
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
    async render(container) {
      container.innerHTML = `
        <div class="card">
          <div class="toolbar">
            <div>
              <label for="rapor-tip">${WebDil.t("Rapor Tipi")}</label>
              <select id="rapor-tip">
                ${Object.entries(RAPORLAR).map(([key, r]) => `<option value="${key}">${r.baslik}</option>`).join('')}
              </select>
            </div>
            <div class="form-grid" id="rapor-filtreler" style="margin:0"></div>
            <div class="spacer"></div>
            <button id="rapor-goruntule">${WebDil.t("Görüntüle")}</button>
            <a id="rapor-csv" class="dugme secondary" download>${WebDil.t("CSV İndir")}</a>
            <a id="rapor-pdf" class="dugme secondary" download>${WebDil.t("PDF İndir")}</a>
          </div>
          <table>
            <thead id="rapor-thead"></thead>
            <tbody id="rapor-tbody"></tbody>
          </table>
        </div>
      `;

      const tipSelect = container.querySelector('#rapor-tip');
      const goster = () => SayfaIsleri.izle(container, () => raporGoster(container, tipSelect.value))
        .catch((err) => UI.toast(err.message, 'error'));
      filtreAlanlariCiz(container, tipSelect.value);
      await raporGoster(container, tipSelect.value);

      tipSelect.addEventListener('change', () => {
        filtreAlanlariCiz(container, tipSelect.value);
        goster();
      });
      container.querySelector('#rapor-goruntule').addEventListener('click', goster);
    }
  };

  Views.raporlar = view;
})();
