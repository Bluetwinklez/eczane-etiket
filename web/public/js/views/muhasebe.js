/* global SayfaIsleri, module */
(function () {
  const SEKMELER = [
    ['ozet', 'Özet'],
    ['gunluk', 'Günlük kazanç'],
    ['faturalar', 'Alış faturaları'],
    ['kasa', 'Kasa raporu']
  ];
  const KATEGORI = { kira: 'Kira', fatura: 'Fatura', maas: 'Maaş', vergi: 'Vergi', tedarik: 'Tedarik (mal alımı)', diger: 'Diğer' };
  const IADE_NEDEN_ADI = {
    hasarli_urun: 'Hasarlı ürün',
    yanlis_urun: 'Yanlış ürün',
    eksik_hatali_teslimat: 'Eksik veya hatalı teslimat',
    skt: 'Son kullanma tarihi',
    fiyat_uyusmazligi: 'Fiyat uyuşmazlığı',
    fazla_gonderim: 'Fazla gönderim',
    diger: 'Diğer'
  };

  const TABLO = {
    gunluk: [
      ['tarih', 'Tarih'], ['satis_adedi', 'Satış', 'adet'], ['brut_hasilat', 'Brüt hasılat'], ['iade_tutari', 'İade'],
      ['net_hasilat', 'Net hasılat'], ['maliyet', 'Maliyet'], ['brut_kar', 'Brüt kâr'], ['gider', 'Gider'], ['net_kar', 'Net kâr'], ['maliyeti_eksik', 'Maliyeti eksik satış', 'adet']
    ],
    faturalar: [
      ['tarih', 'Tarih'], ['tur', 'Tür', 'metin'], ['firma_adi', 'Firma', 'metin'], ['belge_no', 'Belge no', 'metin'],
      ['vade_tarihi', 'Vade', 'metin'], ['tutar', 'Tutar'], ['kalan', 'Kalan'], ['durum', 'Durum', 'metin']
    ],
    kasa: [
      ['tarih', 'Tarih'], ['nakit', 'Nakit'], ['kart', 'Kart'], ['sgk', 'SGK'], ['veresiye', 'Veresiye'], ['hediye_ceki', 'Hediye çeki'], ['ozel_sigorta', 'Özel sigorta'], ['doviz', 'Döviz (TL)'], ['tahsilat', 'Tahsilat'], ['tahsilat_havale', 'Tahsilatın havale/EFT kısmı'], ['tahsilat_cek', 'Tahsilatın çek/senet kısmı'], ['cek_satis', 'Çek satışı'],
      ['iade', 'İade'], ['kasa_giris', 'Kasa giriş'], ['kasa_cikis', 'Kasa çıkış'], ['beklenen_nakit', 'Beklenen nakit'], ['kasa_farki', 'Kasa farkı']
    ]
  };

  function faturaTabloHtml(satirlar) {
    if (!satirlar.length) return '<div class="table-wrap"><table class="ek-tablo"><tbody><tr><td class="empty-state">Bu dönemde kayıt yok</td></tr></tbody></table></div>';
    const baglanti = (s) => {
      const parcalar = [];
      if (s.fatura_id) parcalar.push(`<a class="badge ok" href="#faturalar?fatura=${Number(s.fatura_id)}" title="İlgili faturayı aç">Fatura #${Number(s.fatura_id)}</a>`);
      if (s.kaynak_fatura_id) parcalar.push(`<a class="badge muted" href="#faturalar?fatura=${Number(s.kaynak_fatura_id)}" title="Kaynak alış faturasını aç">Kaynak #${Number(s.kaynak_fatura_id)}</a>`);
      if (s.iade_nedeni) parcalar.push(`<span class="badge warn">${UI.esc(IADE_NEDEN_ADI[s.iade_nedeni] || s.iade_nedeni)}</span>`);
      if (s.ters_hareket_id) parcalar.push(`<span class="badge muted">↺ Ters kayıt (#${Number(s.ters_hareket_id)})</span>`);
      return parcalar.length ? parcalar.join(' ') : '<span class="form-ipucu">—</span>';
    };
    const tutarHucre = (s) => {
      const ana = s.tutar == null ? '-' : UI.tl(s.tutar);
      const ek = s.kdv_haric != null || s.kdv != null
        ? `<br><small class="form-ipucu">${s.kdv_haric != null ? `Matrah ${UI.tl(s.kdv_haric)}` : ''}${s.kdv_haric != null && s.kdv != null ? ' · ' : ''}${s.kdv != null ? `KDV ${UI.tl(s.kdv)}` : ''}</small>`
        : '';
      return ana + ek;
    };
    const tersDugme = (s) => (!s.ters_hareket_id && s.id ? `<button type="button" class="secondary" data-mh-ters="${Number(s.id)}" title="Hareketi silmeden ters kayıtla düzelt">↺ Ters kayıt</button>` : '');
    return `<div class="table-wrap"><table class="ek-tablo">
      <thead><tr><th>Tarih</th><th>Tür</th><th>Firma</th><th>Belge no</th><th>Vade</th><th class="num">Tutar</th><th class="num">Kalan</th><th>Kaynak / Bağlantı</th><th>Durum</th><th></th></tr></thead>
      <tbody>${satirlar.map((s) => `<tr>
        <td data-et="Tarih">${UI.esc(s.tarih || '-')}</td>
        <td data-et="Tür">${UI.esc(s.tur || '-')}</td>
        <td data-et="Firma">${UI.esc(s.firma_adi || '-')}</td>
        <td data-et="Belge no">${UI.esc(s.belge_no || '-')}</td>
        <td data-et="Vade">${UI.esc(s.vade_tarihi || '-')}</td>
        <td class="num" data-et="Tutar">${tutarHucre(s)}</td>
        <td class="num" data-et="Kalan">${s.kalan == null ? '-' : UI.tl(s.kalan)}</td>
        <td data-et="Kaynak">${baglanti(s)}</td>
        <td data-et="Durum">${UI.esc(s.durum || '-')}</td>
        <td data-et="">${tersDugme(s)}</td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  // Fark kapanış anındaki sayıma göredir; "Beklenen nakit" sütunu sonradan yapılan satışı da içerir
  function sonrasiNotu(nakit) {
    if (!nakit) return '';
    const metin = WebDil.t(nakit > 0
      ? 'Kapanıştan sonra kasaya {tutar} nakit girdi. Fark kapanış anına göredir; bu nakit sonraki kapanışta sayılır.'
      : 'Kapanıştan sonra kasadan {tutar} nakit çıktı. Fark kapanış anına göredir; bu tutar sonraki kapanışta düşülür.', { tutar: UI.tl(Math.abs(nakit)) });
    return `<small class="form-ipucu kasa-sonrasi-not" style="display:block;min-width:220px;white-space:normal">${UI.esc(metin)}</small>`;
  }

  function tabloHtml(kolonlar, satirlar) {
    const hucre = (v, k, s) => {
      if (k[2] === 'metin' || k[0] === 'tarih') return UI.esc(v == null || v === '' ? '-' : String(v));
      if (k[2] === 'adet') return v;
      return (v == null ? '-' : UI.tl(v)) + (k[0] === 'kasa_farki' ? sonrasiNotu(s.kapanis_sonrasi_nakit) : '');
    };
    const sayisal = (k) => (k[2] === 'metin' || k[0] === 'tarih' ? '' : ' class="num"');
    return `<table>
      <thead><tr>${kolonlar.map((k) => `<th${sayisal(k)}>${k[1]}</th>`).join('')}</tr></thead>
      <tbody>${
        satirlar.length
          ? satirlar.map((s) => `<tr>${kolonlar.map((k) => `<td${sayisal(k)}>${hucre(s[k[0]], k, s)}</td>`).join('')}</tr>`).join('')
          : `<tr><td colspan="${kolonlar.length}" class="empty-state">Bu dönemde kayıt yok</td></tr>`
      }</tbody></table>`;
  }

  function ozetHtml(o) {
    const kat = Object.entries(o.kategoriler || {})
      .map(([k, v]) => `<tr><td>${KATEGORI[k] || k}</td><td class="num">${UI.tl(v)}</td></tr>`)
      .join('');
    const satir = (etiket, deger, kalin) => `<tr${kalin ? ' style="font-weight:600"' : ''}><td>${etiket}</td><td class="num">${UI.tl(deger)}</td></tr>`;
    return `
      <div class="stat-row">
        <div class="stat-tile c-mint"><div class="label">Net hasılat (ciro)</div><div class="value">${UI.tl(o.net_hasilat)}</div></div>
        <div class="stat-tile c-rose"><div class="label">İşletme gideri</div><div class="value">${UI.tl(o.isletme_giderleri)}</div></div>
        <div class="stat-tile c-lilac"><div class="label">Net kâr (${UI.yuzde(o.net_marj)})</div><div class="value">${UI.tl(o.net_kar)}</div></div>
        <div class="stat-tile c-amber"><div class="label">Alış faturaları</div><div class="value">${UI.tl(o.alis_faturalari)}</div></div>
      </div>
      <div class="card-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px">
        <div class="card"><h3>Kazanç</h3><table><tbody>
          ${satir('Brüt hasılat (' + o.satis_adedi + ' satış)', o.brut_hasilat)}
          ${satir('− Müşteri iadeleri (' + o.iade_adedi + ')', o.iade_tutari)}
          ${satir('Net hasılat (ciro)', o.net_hasilat, true)}
          ${satir('− Satılan malın maliyeti', o.maliyet)}
          ${o.maliyeti_eksik ? satir('Maliyeti eksik ' + o.maliyeti_eksik + ' satışın cirosu (kâra katılmadı)', o.maliyetsiz_ciro) : ''}
          ${satir('Brüt kâr (' + UI.yuzde(o.brut_marj) + ')', o.brut_kar, true)}
          ${satir('− İşletme giderleri', o.isletme_giderleri)}
          ${satir('Net kâr', o.net_kar, true)}
        </tbody></table></div>
        <div class="card"><h3>Giderler</h3><table><tbody>${kat || '<tr><td class="empty-state">Gider yok</td></tr>'}</tbody></table>
          <p class="hint" style="margin-top:8px">Mal alımı (tedarik) giderleri maliyette zaten sayıldığı için kâra ayrıca yansıtılmaz.</p></div>
        <div class="card"><h3>Alış ve borç</h3><table><tbody>
          ${satir('Alış faturaları (' + o.alis_fatura_adedi + ')', o.alis_faturalari)}
          ${satir('− Alış iadeleri', o.alis_iadeleri)}
          ${satir('Net alış', o.net_alis, true)}
          ${satir('Tedarikçiye yapılan ödemeler', o.tedarikci_odemeleri)}
          ${satir('Güncel tedarikçi borcu', o.tedarikci_borcu, true)}
          ${satir('Vadesi geçmiş borç', o.vadesi_gecmis_borc)}
          ${satir('Veresiye alacağı', o.veresiye_alacagi)}
          ${satir('SGK alacağı (ciroya eklenmez)', o.sgk_alacagi)}
          ${satir('Dönemde gelen SGK ödemesi', o.sgk_gelen_odeme)}
        </tbody></table></div>
      </div>`;
  }

  async function paketPenceresi(ay) {
    const kolonlar = await Api.get('/api/muhasebe/aylik-paket/kolonlar');
    const anahtar = 'eczanem:muhasebe-kolonlari';
    let profiller = {};
    try { profiller = JSON.parse(localStorage.getItem(anahtar) || '{}') || {}; } catch { /* Varsayilan kolonlar. */ }
    const modal = UI.openModal(`
      <h3>Aylık muhasebe paketi</h3>
      <form data-paket>
        <div class="form-grid">
          <label>Ay <input type="month" name="ay" required value="${UI.esc(ay)}" /></label>
          <label>Sütun profili <select name="profil"><option value="genel">Genel</option>
            <option value="logo">Logo eşlemesi</option><option value="luca">Luca eşlemesi</option><option value="mikro">Mikro eşlemesi</option></select></label>
        </div>
        <section data-esleme hidden>
          <label>Excel dosyası <select name="dosya">${Object.keys(kolonlar).map((ad) => `<option value="${ad}">${ad}.xlsx</option>`).join('')}</select></label>
          <p class="form-ipucu">Sol taraf Eczam alanı, sağ taraf aktarım başlığıdır. Satır sırası Excel sütun sırasını belirler. Yeni eşlemeyi para ve tarih biçimleriyle birlikte muhasebe programında doğrulayın.</p>
          <label>Sütun eşlemesi <textarea name="kolonlar" rows="8" spellcheck="false"></textarea></label>
          <button type="button" class="secondary" data-profil-kaydet>Bu dosyanın eşlemesini kaydet</button>
        </section>
        <div class="modal-actions"><button type="submit">ZIP indir</button></div>
      </form>`);
    const f = modal.querySelector('[data-paket]');
    const { profil, dosya } = f.elements;
    const alan = f.elements.kolonlar;
    const profilCiz = () => {
      f.querySelector('[data-esleme]').hidden = profil.value === 'genel';
      const secimler = profiller[profil.value]?.[dosya.value] || kolonlar[dosya.value];
      alan.value = secimler.map(([k, ad]) => k + ' | ' + ad).join('\n');
    };
    profil.addEventListener('change', profilCiz);
    dosya.addEventListener('change', profilCiz);
    profilCiz();
    const kolonEsle = () => {
      const izinli = new Set(kolonlar[dosya.value].map(([k]) => k));
      const esleme = alan.value.split('\n').filter((x) => x.trim()).map((satir) => satir.split('|').map((x) => x.trim()));
      if (!esleme.length || new Set(esleme.map(([k]) => k)).size !== esleme.length ||
        esleme.some(([k, ad, diger]) => !izinli.has(k) || !ad || ad.length > 80 || diger !== undefined)) {
        throw new Error('Her satıra benzersiz bir Eczam alanı ve bir sütun başlığı girin.');
      }
      return esleme;
    };
    f.querySelector('[data-profil-kaydet]').addEventListener('click', () => {
      try {
        profiller[profil.value] = { ...profiller[profil.value], [dosya.value]: kolonEsle() };
        localStorage.setItem(anahtar, JSON.stringify(profiller));
        UI.toast('Sütun eşlemesi kaydedildi', 'success');
      } catch (err) { UI.toast(err.message, 'error'); }
    });
    f.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const dugme = f.querySelector('[type=submit]');
      dugme.disabled = true;
      try {
        const esleme = profil.value === 'genel' ? {} : { ...profiller[profil.value], [dosya.value]: kolonEsle() };
        const ay = f.elements.ay.value;
        const r = await fetch('/api/muhasebe/aylik-paket', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ay, esleme })
        });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Muhasebe paketi hazırlanamadı');
        const adres = URL.createObjectURL(await r.blob());
        const a = document.createElement('a');
        a.href = adres;
        a.download = `eczam-muhasebe-${ay}.zip`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(adres), 1000);
      } catch (err) {
        UI.toast(err.message, 'error');
      } finally {
        dugme.disabled = false;
      }
    }));
  }

  const view = {
    async render(container, ctx) {
      const bugun = new Date();
      const yonetici = ctx && ctx.user && ctx.user.rol === 'admin';
      const yerel = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      let sekme = 'ozet';

      container.innerHTML = `
        <div class="toolbar">
          <input id="mh-bas" style="width:auto" type="date" aria-label="${WebDil.t('Başlangıç tarihi')}" value="${yerel(new Date(bugun.getFullYear(), bugun.getMonth(), 1))}" />
          <input id="mh-bit" style="width:auto" type="date" aria-label="${WebDil.t('Bitiş tarihi')}" value="${yerel(bugun)}" />
          <button id="mh-filtre" class="secondary">Göster</button>
          <div class="sayfa-ustu-eylem"><details class="satir-menu islem-menu" id="mh-diger" data-kaydirirken-konumla><summary>${WebDil.t('Diğer')}</summary><div class="satir-menu-liste">
            <a class="dugme secondary" id="mh-csv" download>CSV olarak aktar</a>
            <a class="dugme secondary" id="mh-pdf" download>PDF olarak aktar</a>
            ${yonetici ? '<a class="dugme secondary" id="mh-ozet-pdf" download>Geçen ayın tek sayfalık özeti (PDF)</a>' : ''}
            <button type="button" class="secondary" id="mh-alis-iade">Alış iadesi gir</button>
            <button type="button" class="secondary" id="mh-kilit" title="Muhasebeye kapatılan dönemin kayıtları değiştirilemez">Dönem kilidi</button>
            <button type="button" class="secondary" data-sabitle>${WebDil.t('Üste sabitle')}</button>
          </div></details>
          <button id="mh-paket">Aylık paket</button></div>
        </div>
        <p class="form-ipucu" id="mh-kilit-durum"></p>
        <div class="toolbar" id="mh-sekmeler">
          ${SEKMELER.map(([k, e]) => `<button class="secondary" data-sekme="${k}">${e}</button>`).join('')}
        </div>
        <div id="mh-icerik"></div>`;

      const sorgu = () => `baslangic=${document.getElementById('mh-bas').value}&bitis=${document.getElementById('mh-bit').value}`;

      // Sunucu yalnız yöneticiye açar (app.js: requireRole('admin')); önceki ay Sistem ekranıyla aynı kaynaktan okunur
      if (yonetici) {
        Api.get('/api/aylik-rapor/ayar').then((ayar) => {
          const a = document.getElementById('mh-ozet-pdf');
          if (a) a.href = `/api/aylik-rapor/pdf?tur=ozet&ay=${encodeURIComponent(ayar.onceki_ay)}`;
        }).catch(() => {});
      }

      const yenile = async () => {
        document.querySelectorAll('#mh-sekmeler button').forEach((b) => b.classList.toggle('active', b.dataset.sekme === sekme));
        document.getElementById('mh-csv').href = `/api/muhasebe/${sekme}?${sorgu()}&format=csv`;
        document.getElementById('mh-pdf').href = `/api/muhasebe/${sekme}?${sorgu()}&format=pdf`;
        const hedef = document.getElementById('mh-icerik');
        try {
          const veri = await Api.get(`/api/muhasebe/${sekme}?${sorgu()}`);
          hedef.innerHTML = sekme === 'ozet' ? ozetHtml(veri) : `<div class="card">${sekme === 'faturalar' ? faturaTabloHtml(veri) : tabloHtml(TABLO[sekme], veri)}</div>`;
        } catch (err) {
          hedef.innerHTML = `<div class="card empty-state">${UI.esc(err.message)}</div>`;
        }
      };

      document.getElementById('mh-sekmeler').addEventListener('click', (e) => {
        const b = e.target.closest('button[data-sekme]');
        if (!b) return;
        sekme = b.dataset.sekme;
        yenile();
      });
      document.getElementById('mh-filtre').addEventListener('click', yenile);
      document.getElementById('mh-icerik').addEventListener('click', UI.kilitli((e) => {
        const btn = e.target.closest('[data-mh-ters]');
        if (!btn) return;
        const hareketId = Number(btn.dataset.mhTers);
        const modal = UI.openModal(`
          <h3>Cari hareket ters kaydı</h3>
          <p class="hint">Hareket silinmez; ters yönde düzeltme kaydı oluşturulur. Kilitli dönem ve kapanmış tahsisli kayıtlar korunur.</p>
          <form id="mh-ters-form">
            <label for="mh-ters-gerekce">Düzeltme gerekçesi</label>
            <input id="mh-ters-gerekce" name="gerekce" required maxlength="300" placeholder="Örn: Yanlış tutar veya mükerrer hareket" />
            <div class="modal-actions">
              <button type="button" class="secondary" data-action="kapat">Vazgeç</button>
              <button type="submit">Ters kayıt oluştur</button>
            </div>
          </form>`);
        modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
        modal.querySelector('#mh-ters-form').addEventListener('submit', UI.kilitli(async (ev) => {
          ev.preventDefault();
          const gerekce = modal.querySelector('#mh-ters-gerekce').value.trim();
          if (!gerekce) return;
          const submit = modal.querySelector('button[type="submit"]');
          submit.disabled = true;
          try {
            await Api.post(`/api/muhasebe/hareket/${hareketId}/ters-islem`, { gerekce });
            UI.toast('Ters kayıt oluşturuldu', 'success');
            UI.closeModal(modal);
            yenile();
          } catch (err) {
            submit.disabled = false;
            UI.toast(err.message, 'error');
          }
        }));
      }));

      // Donem kilidi: kilit tarihine kadarki giderler, tedarikci hareketleri, cek/senet ve alis faturalari degistirilemez
      const kilitDurumu = async () => {
        const { tarih } = await Api.get('/api/ayarlar/donem-kilidi');
        const yer = document.getElementById('mh-kilit-durum');
        if (yer) yer.textContent = tarih ? `${UI.tarih(tarih)} tarihine kadarki dönem kilitli: o güne kadarki giderler, tedarikçi hareketleri, çek/senet ve alış faturaları değiştirilemez.` : '';
        return tarih;
      };
      kilitDurumu().catch(() => {});
      const ustMenu = SayfaIsleri.ustEylem?.(container) || container;
      ustMenu.querySelector('#mh-kilit').addEventListener('click', UI.kilitli(async () => {
        const tarih = await kilitDurumu().catch(() => null);
        const dun = yerel(new Date(Date.now() - 86400000));
        const modal = UI.openModal(`
          <h3>Dönem kilidi</h3>
          <p class="hint">Muhasebeciye teslim ettiğiniz dönemi kilitleyin: seçtiğiniz güne kadar (o gün dahil) giderler, tedarikçi cari hareketleri, çek/senet ve alış faturaları eklenemez, değiştirilemez, silinemez. Satış ve mal kabul bugüne yazıldığı için etkilenmez.</p>
          <form id="mh-kilit-form">
            <div class="form-grid"><div><label for="mh-kilit-tarih">Kilit tarihi</label><input id="mh-kilit-tarih" name="tarih" type="date" max="${dun}" value="${tarih || ''}" ${yonetici ? 'required' : 'disabled'} /></div></div>
            ${yonetici ? '' : '<p class="form-ipucu">Kilidi yalnızca yönetici değiştirebilir.</p>'}
            <div class="modal-actions">
              <button type="button" class="secondary" data-action="kapat">Kapat</button>
              ${yonetici && tarih ? '<button type="button" class="secondary" id="mh-kilit-kaldir">Kilidi kaldır</button>' : ''}
              ${yonetici ? '<button type="submit">Kaydet</button>' : ''}
            </div>
          </form>`);
        const kaydet = async (deger) => {
          try {
            await Api.put('/api/ayarlar/donem-kilidi', { tarih: deger });
            UI.toast(deger ? 'Dönem kilitlendi' : 'Dönem kilidi kaldırıldı', 'success');
            UI.closeModal(modal);
            kilitDurumu().catch(() => {});
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        };
        modal.querySelector('[data-action=kapat]').addEventListener('click', () => UI.closeModal(modal));
        modal.querySelector('#mh-kilit-kaldir')?.addEventListener('click', UI.kilitli(() => kaydet(null)));
        modal.querySelector('#mh-kilit-form').addEventListener('submit', UI.kilitli((e) => {
          e.preventDefault();
          kaydet(e.target.tarih.value);
        }));
      }));

      ustMenu.querySelector('#mh-paket').addEventListener('click', () => {
        paketPenceresi(container.querySelector('#mh-bas').value.slice(0, 7)).catch((err) => UI.toast(err.message, 'error'));
      });

      ustMenu.querySelector('#mh-alis-iade').addEventListener('click', UI.kilitli(async () => {
        const tedarikciler = await Api.get('/api/tedarikciler');
        const modal = UI.openModal(`
          <h3>Alış iadesi</h3>
          <p class="hint">Depoya iade ettiğiniz mal veya iade faturası. Tedarikçi borcunuzdan düşer; ödeme sayılmaz.</p>
          <form id="mh-iade-form">
            <div class="form-grid">
              <div><label for="mh-iade-tedarikci">Tedarikçi</label><select id="mh-iade-tedarikci" name="tedarikci_id" required>${tedarikciler.map((t) => `<option value="${t.id}">${UI.esc(t.firma_adi)}</option>`).join('')}</select></div>
              <div><label for="mh-iade-tutar">Tutar (TL)</label><input id="mh-iade-tutar" name="tutar" type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" min="0.01" required /></div>
              <div><label for="mh-iade-nedeni">İade nedeni</label><select id="mh-iade-nedeni" name="iade_nedeni"><option value="">Seçin…</option>${Object.entries(IADE_NEDEN_ADI).map(([k, ad]) => `<option value="${k}">${ad}</option>`).join('')}</select></div>
              <div><label for="mh-iade-kaynak">Kaynak fatura ID (isteğe bağlı)</label><input id="mh-iade-kaynak" name="kaynak_fatura_id" type="number" min="1" step="1" placeholder="Orijinal alış faturası ID" /></div>
              <div><label for="mh-iade-belge">Belge no</label><input id="mh-iade-belge" name="belge_no" /></div>
              <div><label for="mh-iade-tarih">Tarih</label><input id="mh-iade-tarih" name="belge_tarihi" type="date" value="${yerel(new Date())}" /></div>
              <div><label for="mh-iade-kdv-haric">KDV hariç (isteğe bağlı)</label><input id="mh-iade-kdv-haric" name="kdv_haric" type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" min="0" /></div>
              <div><label for="mh-iade-kdv">KDV (isteğe bağlı)</label><input id="mh-iade-kdv" name="kdv" type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" min="0" /></div>
            </div>
            <div><label for="mh-iade-aciklama">Açıklama</label><input id="mh-iade-aciklama" name="aciklama" /></div>
            <div class="modal-actions">
              <button type="button" class="secondary" data-action="kapat">Vazgeç</button>
              <button type="submit">Kaydet</button>
            </div>
          </form>`);
        modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
        modal.querySelector('#mh-iade-form').addEventListener('submit', UI.kilitli(async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          try {
            await Api.post('/api/muhasebe/alis-iadesi', {
              tedarikci_id: Number(fd.get('tedarikci_id')),
              tutar: Number(fd.get('tutar')),
              iade_nedeni: fd.get('iade_nedeni') || undefined,
              kaynak_fatura_id: fd.get('kaynak_fatura_id') ? Number(fd.get('kaynak_fatura_id')) : undefined,
              kdv_haric: fd.get('kdv_haric') ? Number(fd.get('kdv_haric')) : undefined,
              kdv: fd.get('kdv') ? Number(fd.get('kdv')) : undefined,
              belge_no: fd.get('belge_no') || null,
              belge_tarihi: fd.get('belge_tarihi') || null,
              aciklama: fd.get('aciklama') || null
            });
            UI.toast('Alış iadesi kaydedildi', 'success');
            UI.closeModal(modal);
            yenile();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
      }));

      await yenile();
    }
  };

  if (typeof Views !== 'undefined') Views.muhasebe = view;
  if (typeof module === 'object' && module.exports) {
    module.exports = { IADE_NEDEN_ADI, faturaTabloHtml };
  }
})();
