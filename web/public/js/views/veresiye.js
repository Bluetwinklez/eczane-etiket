(function () {

  const HAREKET_ETIKETI = {
    borc: '<span class="badge danger">Borç</span>',
    tahsilat: '<span class="badge ok">Tahsilat</span>',
    iade: '<span class="badge muted">İade</span>'
  };

  const ODEME_ADI = { nakit: 'nakit', kredi_karti: 'kart', havale: 'havale/EFT', cek_senet: 'Çek/senet' };

  function hareketSatiri(h) {
    // Bilgi satırı: borcu aşan iade nakit verildi, bakiye değişmedi
    const nakitIade = h.tip === 'nakit_iade';
    const ters = h.ters_hareket_id;
    const etiket = ters ? `<span class="badge warn">${WebDil.t('Geri alma')}</span>` : h.acilis_duzeltme ? `<span class="badge muted">${WebDil.t('Açılış düzeltmesi')}</span>` : nakitIade ? `<span class="badge muted">${WebDil.t('Nakit iade')}</span>` : HAREKET_ETIKETI[h.tip] || UI.esc(h.tip);
    const islem = h.geri_alinabilir
      ? `<button type="button" class="secondary" data-tahsilat-geri-al="${h.id}">${WebDil.t('Geri al')}</button>`
      : h.geri_alindi ? `<span class="badge muted">${WebDil.t('Geri alındı')}</span>` : '';
    return `<tr${h.id ? ` data-hareket="${h.id}"` : ''}>
      <td>${UI.tarih(h.tarih)}</td>
      <td>${etiket}</td>
      <td>${UI.esc(h.aciklama || '-')}${h.odeme_tipi ? ` <small>(${UI.esc(WebDil.t(ODEME_ADI[h.odeme_tipi] || h.odeme_tipi))})</small>` : ''}</td>
      <td class="num ${nakitIade ? '' : h.tip === 'borc' ? 'tutar-borc' : 'tutar-alacak'}">${nakitIade ? '' : h.tip === 'borc' ? '+' : '-'}${UI.tl(h.tutar)}</td>
      <td class="num">${UI.tl(h.bakiye)}</td>
      <td>${UI.esc(h.kullanici_adi || '-')}</td>
      <td class="actions-col">${islem}</td>
    </tr>`;
  }

  const TAKSIT_ETIKETI = {
    odendi: '<span class="badge ok">Ödendi</span>',
    kismi: '<span class="badge warn">Kısmi</span>',
    gecikti: '<span class="badge danger">Gecikti</span>',
    bekliyor: '<span class="badge muted">Bekliyor</span>'
  };

  function ayaEkle(ay) {
    const d = new Date();
    d.setMonth(d.getMonth() + ay);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function planBolumu(d, yonetici) {
    if (d.planlar.length) {
      const uyari = d.planlar.length > 1
        ? `<p class="badge warn" style="display:block;white-space:normal">${WebDil.t('Bu müşterinin {n} açık ödeme planı var. Alınan ödeme önce eski plana sayılır; istemediğiniz planı iptal edin.', { n: d.planlar.length })}</p>`
        : '';
      // Plan bittikten sonra açılış borcu azaltılıp eski tahsilat geri alınırsa taksitler borcu aşabilir
      const kalan = d.planlar.reduce((t, p) => t + Math.round(p.kalan * 100), 0);
      const fazla = kalan > 0 && kalan > Math.round(d.bakiye * 100) ? `<p class="badge warn" data-plan-fazla style="display:block;white-space:normal">${WebDil.t('Planda kalan taksitler müşterinin borcundan ({tutar}) fazla. Planı iptal edip güncel borca göre yeniden yapın.', { tutar: UI.tl(Math.max(0, d.bakiye)) })}</p>` : '';
      return `<div id="plan-bolumu">${uyari}${fazla}${d.planlar.map((p) => planKarti(p, yonetici)).join('')}</div>`;
    }
    if (!(d.bakiye > 0) || !yonetici) return '';
    return `<form id="plan-form" class="card" style="margin:12px 0">
        <h3 style="margin-bottom:8px">Taksitlendir</h3>
        <div class="form-grid">
          <div><label>Tutar (TL)</label><input name="toplam" type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" min="2" max="${d.bakiye}" value="${d.bakiye}" required /></div>
          <div><label>Taksit sayısı</label><input name="taksit_sayisi" type="number" min="2" max="24" step="1" value="3" required /></div>
          <div><label>İlk vade</label><input name="ilk_vade" type="date" value="${ayaEkle(1)}" required /></div>
          <div><label>Not</label><input name="notlar" maxlength="300" placeholder="opsiyonel" /></div>
        </div>
        <p class="form-ipucu">Taksitler her ay aynı gün vadelenir; kuruş farkı son taksite eklenir.</p>
        <button type="submit">Planı Oluştur</button>
      </form>`;
  }

  function planKarti(p, yonetici) {
    const satirlar = p.taksitler
      .map(
        (t) => `<tr>
          <td>${t.sira}</td>
          <td>${UI.tarih(t.vade)}</td>
          <td class="num">${UI.tl(t.tutar)}</td>
          <td class="num">${UI.tl(t.odenen)}</td>
          <td>${TAKSIT_ETIKETI[t.durum] || t.durum}</td>
        </tr>`
      )
      .join('');
    return `<div class="card" style="margin:12px 0">
        <h3 style="margin-bottom:8px">Ödeme Planı — ${p.taksit_sayisi} taksit</h3>
        <p class="form-ipucu">Plan tutarı ${UI.tl(p.toplam)} · ödenen ${UI.tl(p.odenen)} · kalan ${UI.tl(p.kalan)}${
          p.geciken_taksit ? ` · <b>${p.geciken_taksit} taksit gecikmiş (${UI.tl(p.geciken_tutar)})</b>` : ''
        }${p.tamamlandi ? ' · <b>Plan tamamlandı</b>' : ''}</p>
        <div class="tablo-kaydir"><table>
          <thead><tr><th>#</th><th>Vade</th><th class="num">Taksit</th><th class="num">Ödenen</th><th>Durum</th></tr></thead>
          <tbody>${satirlar}</tbody>
        </table></div>
        <p class="form-ipucu">Plandan sonra alınan tahsilatlar ve iadeler en eski taksitten başlayarak düşülür.${p.notlar ? ' Not: ' + UI.esc(p.notlar) : ''}</p>
        ${yonetici ? `<button type="button" class="secondary" data-action="plan-iptal" data-plan="${p.id}">Planı İptal Et</button>` : ''}
      </div>`;
  }

  function gecikmeRozeti(m) {
    if (m.bakiye <= 0) return '<span class="badge ok">Kapalı</span>';
    if (m.bekleyen_gun > 60) return `<span class="badge danger">${m.bekleyen_gun} gün</span>`;
    if (m.bekleyen_gun > 30) return `<span class="badge warn">${m.bekleyen_gun} gün</span>`;
    return `<span class="badge muted">${m.bekleyen_gun} gün</span>`;
  }

  // Borç eksiye düşerse müşterinin alacağı olarak yazılır
  const borcMetni = (kurus) => (kurus < 0 ? `${UI.tl(-kurus / 100)} (${WebDil.t('müşteri alacaklı')})` : UI.tl(kurus / 100));

  // Eski programdan yanlış taşınan açılış borcu: yönetici doğru tutarı yazar, fark hesaba ayrı satır olarak işlenir
  function acilisDuzeltPenceresi(d, sonra) {
    const kr = (n) => Math.round(n * 100);
    let acilis = kr(d.acilis_borcu);
    let borc = kr(d.bakiye);
    const planKalan = d.planlar.filter((p) => !p.tamamlandi).reduce((t, p) => t + kr(p.kalan), 0);
    const pencere = UI.openModal(`
      <h3>${WebDil.t('Açılış borcunu düzelt')}</h3>
      <p class="form-ipucu">${WebDil.t('Eski programdan yanlış gelen açılış borcu içindir. Eski satır silinmez; fark hesaba ayrı satır olarak yazılır. Kasa ve tahsilat toplamları değişmez.')}</p>
      <form id="acilis-form">
        <div class="form-grid">
          <div><label for="acilis-dogru">${WebDil.t('Doğru açılış borcu (TL)')}</label><input id="acilis-dogru" name="dogru_tutar" type="text" inputmode="decimal" data-sayi-alan="2" min="-100000000" max="100000000" step="any" aria-describedby="acilis-ipucu" required /></div>
          <div><label for="acilis-neden">${WebDil.t('Düzeltme nedeni')}</label><input id="acilis-neden" name="neden" minlength="3" maxlength="200" required /></div>
        </div>
        <p id="acilis-ipucu" class="form-ipucu">${WebDil.t('Borcu yoksa 0 yazın. Müşteri alacaklıysa tutarın başına eksi (-) koyun.')}</p>
        <div class="tablo-kaydir"><table id="acilis-ozet"><tbody>
          <tr><th scope="row">${WebDil.t('Şimdiki açılış borcu')}</th><td class="num" data-ozet="eski"></td></tr>
          <tr><th scope="row">${WebDil.t('Yeni açılış borcu')}</th><td class="num" data-ozet="yeni"></td></tr>
          <tr><th scope="row">${WebDil.t('Fark')}</th><td class="num" data-ozet="fark"></td></tr>
          <tr><th scope="row">${WebDil.t('Düzeltmeden sonraki güncel borç')}</th><td class="num" data-ozet="borc"></td></tr>
        </tbody></table></div>
        <p id="acilis-plan" class="form-ipucu" role="status"></p>
        <p id="acilis-mesaj" class="form-ipucu" role="alert"></p>
        <div class="modal-actions">
          <button type="button" class="secondary" data-action="vazgec">${WebDil.t('Vazgeç')}</button>
          <button type="submit">${WebDil.t('Düzeltmeyi kaydet')}</button>
        </div>
      </form>`, { ilkOdak: '#acilis-dogru' });
    const form = pencere.querySelector('#acilis-form');
    const kaydet = form.querySelector('button[type="submit"]');
    const mesaj = form.querySelector('#acilis-mesaj');
    const yaz = (ad, metin) => { form.querySelector(`[data-ozet="${ad}"]`).textContent = metin; };
    const ozetle = () => {
      const deger = form.elements.dogru_tutar.value;
      const yeni = deger === '' ? null : kr(Number(deger));
      const fark = yeni === null ? 0 : yeni - acilis;
      yaz('eski', borcMetni(acilis));
      yaz('yeni', yeni === null ? '-' : borcMetni(yeni));
      yaz('fark', yeni === null ? '-' : `${fark > 0 ? '+' : fark < 0 ? '-' : ''}${UI.tl(Math.abs(fark) / 100)}`);
      yaz('borc', yeni === null ? '-' : borcMetni(borc + fark));
      form.querySelector('#acilis-plan').textContent = !planKalan || !fark ? ''
        : fark < 0 && planKalan > borc + fark
          ? WebDil.t('Ödeme planında kalan {tutar}, yeni borçtan fazla olur. Önce ödeme planını iptal edin, sonra açılış borcunu düzeltin.', { tutar: UI.tl(planKalan / 100) })
          : WebDil.t('Ödeme planı ve taksitleri değişmez.');
    };
    form.addEventListener('input', () => {
      mesaj.textContent = '';
      ozetle();
    });
    ozetle();
    form.querySelector('[data-action="vazgec"]').addEventListener('click', () => UI.closeModal(pencere));
    form.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      if (kaydet.disabled) return;
      kaydet.disabled = true;
      mesaj.textContent = '';
      try {
        const sonuc = await Api.post(`/api/veresiye/${d.musteri.id}/acilis-duzelt`, {
          dogru_tutar: Number(form.elements.dogru_tutar.value), gorulen_tutar: acilis / 100, neden: form.elements.neden.value.trim()
        });
        UI.toast(`${WebDil.t('Açılış borcu düzeltildi. Güncel borç:')} ${borcMetni(kr(sonuc.bakiye))}`, 'success');
        UI.closeModal(pencere);
        sonra();
      } catch (err) {
        if (err.data?.kod === 'acilis_degisti') {
          acilis = kr(err.data.acilis);
          borc = kr(err.data.bakiye);
          ozetle();
        }
        mesaj.textContent = err.message;
      } finally {
        kaydet.disabled = false;
      }
    }));
  }

  async function detayGoster(musteriId, onDegisti, yonetici, secenek = {}) {
    const d = await Api.get(`/api/veresiye/${musteriId}`);
    const satirlar = d.hareketler.length
      ? d.hareketler.map(hareketSatiri).join('')
      : '<tr><td colspan="7" class="empty-state">Hareket yok</td></tr>';

    const modal = UI.openModal(`
      <h3 class="modal-genis">Cari Hesap — ${UI.esc(d.musteri.ad_soyad)}</h3>
      <div class="stat-row">
        <div class="stat-tile c-rose"><div class="label">Güncel Borç</div><div class="value">${UI.tl(d.bakiye)}</div></div>
        <div class="stat-tile c-lilac"><div class="label">Limit</div><div class="value">${d.musteri.veresiye_limiti != null ? UI.tl(d.musteri.veresiye_limiti) : 'Limitsiz'}</div></div>
      </div>
      ${
        d.bakiye > 0
          ? `<form id="tahsilat-form" class="card" style="margin:12px 0">
              <h3 style="margin-bottom:8px">Tahsilat Al</h3>
              <div data-kasa-uyari hidden></div>
              <div class="form-grid">
                <div><label>Tutar (TL)</label><input name="tutar" type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" min="0.01" max="${d.bakiye}" value="${d.bakiye}" required /></div>
                <div><label for="tahsilat-odeme">Ödeme</label><select id="tahsilat-odeme" name="odeme_tipi"><option value="nakit">Nakit</option><option value="kredi_karti">Kredi Kartı</option><option value="havale">${WebDil.t('Havale/EFT')}</option></select></div>
                <div><label>Açıklama</label><input name="aciklama" placeholder="opsiyonel" /></div>
              </div>
              <p class="form-ipucu">${WebDil.t('Havale/EFT borcu düşer, kasadaki nakde eklenmez.')}</p>
              <button type="submit">Tahsil Et</button>
            </form>`
          : ''
      }
      ${planBolumu(d, yonetici)}
      ${d.acilis_borcu == null ? '' : `<p><button type="button" class="secondary" data-action="acilis-duzelt">${WebDil.t('Açılış borcunu düzelt')}</button></p>`}
      <p id="tahsilat-geri-al-mesaj" class="form-ipucu" role="alert"></p>
      <div class="tablo-kaydir">
        <table id="cari-hareketler">
          <thead><tr><th>Tarih</th><th>İşlem</th><th>Açıklama</th><th class="num">Tutar</th><th class="num">Bakiye</th><th>Kullanıcı</th><th></th></tr></thead>
          <tbody>${satirlar}</tbody>
        </table>
      </div>
      <form id="ekstre-form" class="card" style="margin:12px 0">
        <h3 style="margin-bottom:8px">${WebDil.t('Veresiye ekstresi')}</h3>
        <div class="form-grid">
          <label>${WebDil.t('Başlangıç')}<input name="baslangic" type="date" value="${UI.bugun().slice(0, 8)}01" required /></label>
          <label>${WebDil.t('Bitiş')}<input name="bitis" type="date" value="${UI.bugun()}" required /></label>
        </div>
        <p id="ekstre-ozet" class="form-ipucu" role="status"></p>
        <div class="modal-actions" style="flex-wrap:wrap">
          <button type="submit" data-bicim="yazdir">${WebDil.t('Yazdırma görünümü')}</button>
          <button type="submit" class="secondary" data-bicim="pdf">PDF</button>
          <button type="submit" class="secondary" data-bicim="xlsx">Excel</button>
        </div>
      </form>
      <div class="modal-actions"><button class="secondary" data-action="kapat">Kapat</button></div>
    `, { kapaninca: secenek.kapaninca });
    const ekstreForm = modal.querySelector('#ekstre-form');
    const ekstreYolu = (bicim) => `/api/veresiye/${musteriId}/ekstre?` + new URLSearchParams({
      baslangic: ekstreForm.elements.baslangic.value, bitis: ekstreForm.elements.bitis.value, ...(bicim ? { bicim } : {})
    });
    let ekstreSira = 0;
    const ekstreOzeti = async () => {
      const sira = ++ekstreSira;
      const alan = ekstreForm.querySelector('#ekstre-ozet');
      let metin;
      try {
        const e = await Api.get(ekstreYolu());
        metin = `${WebDil.t('Açılış')} ${UI.tl(e.acilis_bakiyesi)} · ${WebDil.t('Borç')} ${UI.tl(e.toplam_borc)} · ${WebDil.t('Tahsilat ve iade')} ${UI.tl(e.toplam_alacak)} · ${WebDil.t('Kapanış')} ${UI.tl(e.kapanis_bakiyesi)}`;
      } catch (err) {
        metin = err.message;
      }
      if (sira === ekstreSira) alan.textContent = metin;
    };
    ekstreForm.addEventListener('change', ekstreOzeti);
    ekstreForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (ekstreForm.elements.baslangic.value > ekstreForm.elements.bitis.value) return UI.toast(WebDil.t('Başlangıç tarihi bitişten sonra olamaz'), 'error');
      window.open(ekstreYolu(e.submitter?.dataset.bicim || 'yazdir'), '_blank', 'noopener');
    });
    ekstreOzeti();
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('[data-action="acilis-duzelt"]')?.addEventListener('click', () => acilisDuzeltPenceresi(d, () => {
      UI.closeModal(modal);
      onDegisti();
      detayGoster(musteriId, onDegisti, yonetici, secenek);
    }));
    modal.querySelector('#cari-hareketler').addEventListener('click', UI.kilitli(async (e) => {
      const btn = e.target.closest('[data-tahsilat-geri-al]');
      if (!btn) return;
      const h = d.hareketler.find((x) => x.id === Number(btn.dataset.tahsilatGeriAl));
      const soru = h.toplu
        ? `${WebDil.t('Bu ödeme ortak hesaptan alındı; bütün üyelerdeki payları birlikte geri alınır.')} ${WebDil.t('Toplam')}: ${UI.tl(h.toplu.tutar)} (${h.toplu.adet} ${WebDil.t('kişi')}).`
        : `${WebDil.t('Bu tahsilat geri alınsın mı?')} ${UI.tl(h.tutar)}.`;
      if (!(await UI.onay(`${soru} ${WebDil.t('Borç yeniden açılır; iki satır da hesapta görünür.')}`, { onayMetni: WebDil.t('Tahsilatı geri al'), tehlikeli: true }))) return;
      const mesaj = modal.querySelector('#tahsilat-geri-al-mesaj');
      mesaj.textContent = '';
      try {
        const sonuc = await Api.post(`/api/veresiye/tahsilat/${h.id}/geri-al`, {});
        UI.toast(`${WebDil.t('Tahsilat geri alındı. Güncel borç:')} ${UI.tl(sonuc.bakiye)}${sonuc.cozulen_banka_eslesmesi ? ' · ' + WebDil.t('Banka eşleşmesi yeniden bekliyor') : ''}`, 'success');
        UI.closeModal(modal);
        onDegisti();
        detayGoster(musteriId, onDegisti, yonetici, secenek);
      } catch (err) {
        // Neden geri alınamadığı ve ne yapılacağı okunana kadar ekranda kalır
        mesaj.textContent = err.message;
        mesaj.scrollIntoView({ block: 'center' });
      }
    }));
    const planForm = modal.querySelector('#plan-form');
    if (planForm) {
      planForm.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const btn = planForm.querySelector('button[type="submit"]');
        if (btn.disabled) return;
        const fd = new FormData(planForm);
        btn.disabled = true;
        try {
          const p = await Api.post(`/api/veresiye/${musteriId}/plan`, {
            toplam: Number(fd.get('toplam')),
            taksit_sayisi: Number(fd.get('taksit_sayisi')),
            ilk_vade: fd.get('ilk_vade'),
            notlar: fd.get('notlar') || null
          });
          UI.toast(`Ödeme planı oluşturuldu: ${p.taksit_sayisi} taksit`, 'success');
          UI.closeModal(modal);
          onDegisti();
          detayGoster(musteriId, onDegisti, yonetici);
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      }));
    }
    for (const iptalBtn of modal.querySelectorAll('[data-action="plan-iptal"]')) {
      iptalBtn.addEventListener('click', UI.kilitli(async () => {
        if (!(await UI.onay('Ödeme planı iptal edilsin mi? Müşterinin borcu değişmez.', { onayMetni: 'Planı iptal et', tehlikeli: true }))) return;
        try {
          await Api.del(`/api/veresiye/plan/${iptalBtn.dataset.plan}`);
          UI.toast('Ödeme planı iptal edildi', 'success');
          UI.closeModal(modal);
          onDegisti();
          detayGoster(musteriId, onDegisti, yonetici);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
    }
    const form = modal.querySelector('#tahsilat-form');
    if (form) {
      UI.kasaUyarisiYukle?.(form.querySelector('[data-kasa-uyari]'));
      const gonder = form.querySelector('button[type="submit"]');
      let sonIstek;
      form.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        if (gonder.disabled) return;
        const fd = new FormData(form);
        const veri = {
          tutar: Number(fd.get('tutar')),
          odeme_tipi: fd.get('odeme_tipi'),
          aciklama: fd.get('aciklama') || null
        };
        const ozet = JSON.stringify(veri);
        if (sonIstek?.ozet !== ozet) {
          const baytlar = crypto.getRandomValues(new Uint8Array(16));
          sonIstek = { ozet, id: Array.from(baytlar, (b) => b.toString(16).padStart(2, '0')).join('') };
        }
        gonder.disabled = true;
        try {
          const sonuc = await Api.post(`/api/veresiye/${musteriId}/tahsilat`, { ...veri, istek_id: sonIstek.id });
          UI.toast(`Tahsilat alındı. Kalan borç: ${UI.tl(sonuc.bakiye)}`, 'success');
          UI.closeModal(modal);
          onDegisti();
          if (!secenek.tahsilattaKapat) detayGoster(musteriId, onDegisti, yonetici);
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          gonder.disabled = false;
        }
      }));
    }
  }

  function taksitRozeti(plan) {
    if (!plan) return '-';
    if (plan.geciken_taksit) return `<span class="badge danger">${plan.geciken_taksit} gecikti · ${UI.tl(plan.geciken_tutar)}</span>`;
    if (plan.sonraki_taksit) return `<span class="badge muted">${UI.tarih(plan.sonraki_taksit.vade)} · ${UI.tl(plan.sonraki_taksit.kalan)}</span>`;
    return '<span class="badge ok">Tamamlandı</span>';
  }

  const view = {
    async render(container, ctx) {
      let veri = { musteriler: [], ozet: {} };
      const rol = ctx && ctx.user ? ctx.user.rol : '';
      const yonetici = rol === 'admin' || rol === 'eczaci';
      container.innerHTML = `
        <div class="toolbar">
          <input id="veresiye-ara" placeholder="Müşteri ara..." style="max-width:280px" />
          <label style="display:flex;align-items:center;gap:6px;margin:0"><input type="checkbox" id="veresiye-tumu" style="width:auto" /> Kapanmış hesapları da göster</label>
          <div class="spacer"></div>
        </div>
        <div class="stat-row" id="veresiye-ozet"></div>
        <div class="card">
          <table class="veresiye-tablo mobil-dar">
            <thead><tr><th>Müşteri</th><th>Telefon</th><th class="num">Borç</th><th class="num">Limit</th><th>Bekleyen</th><th>Taksit</th><th>Son Hareket</th><th></th></tr></thead>
            <tbody id="veresiye-tbody"></tbody>
          </table>
          <p class="form-ipucu">Taksit: ödeme planı olan müşterinin geciken taksiti ya da bir sonraki vadesi. Bekleyen: son tahsilattan (yoksa ilk borçtan) bu yana geçen gün. Veresiye satış POS ekranında "Veresiye" ödeme tipiyle yapılır.</p>
        </div>
      `;

      // Sunucudaki müşteri araması gibi: her kelime adda geçmeli, Türkçe harfsiz yazım da bulur
      const adUyar = (ad, q) => {
        const sade = (s) => String(s).toLocaleLowerCase('tr-TR').normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i');
        const metin = sade(ad);
        return sade(q).split(/\s+/).every((kelime) => metin.includes(kelime));
      };

      const telefonUyar = (telefon, q) => {
        const rakam = q.replace(/\D/g, '').replace(/^(90|0)/, '');
        return rakam.length >= 3 && /^[\d\s()+./-]+$/.test(q) && String(telefon || '').replace(/\D/g, '').includes(rakam);
      };

      // Ad ve numara birlikte ("şükrü 0532"): numara kayıttaki yazılışıyla, tam numara her yazılışla
      const ikisiUyar = (m, q) => {
        const numara = (k) => /^[\d()+./-]+$/.test(k);
        const kelimeler = q.split(/\s+/);
        const adlar = kelimeler.filter((k) => !numara(k));
        const parca = kelimeler.filter(numara).join(' ');
        const rakam = parca.replace(/\D/g, '').length;
        if (!adlar.length || rakam < 3 || !adUyar(m.ad_soyad, adlar.join(' '))) return false;
        return String(m.telefon || '').includes(parca) || (rakam >= 10 && telefonUyar(m.telefon, parca));
      };

      const ciz = () => {
        const q = container.querySelector('#veresiye-ara').value.trim();
        const liste = veri.musteriler.filter((m) => adUyar(m.ad_soyad, q) || telefonUyar(m.telefon, q) || ikisiUyar(m, q));
        container.querySelector('#veresiye-tbody').innerHTML = liste.length
          ? liste
              .map(
                (m) => `<tr>
                  <td>${UI.esc(m.ad_soyad)} ${m.limit_asimi ? '<span class="badge danger">Limit aşıldı</span>' : ''}</td>
                  <td>${UI.esc(m.telefon || '-')}</td>
                  <td class="num"><b>${UI.tl(m.bakiye)}</b></td>
                  <td class="num">${m.veresiye_limiti != null ? UI.tl(m.veresiye_limiti) : '-'}</td>
                  <td>${gecikmeRozeti(m)}</td>
                  <td>${taksitRozeti(m.plan)}</td>
                  <td>${UI.tarih(m.son_hareket)}</td>
                  <td class="actions-col"><button class="secondary" data-musteri="${m.id}">Hesap / Tahsilat</button> ${m.bakiye > 0 ? EczamWA.dugme(m.telefon, EczamWA.SABLONLAR.bakiye({ ad: m.ad_soyad, tutar: UI.tl(m.bakiye) })) : ''}</td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="8" class="empty-state">Açık veresiye hesabı yok</td></tr>';
      };

      const yenile = async () => {
        const tumu = container.querySelector('#veresiye-tumu').checked;
        veri = await Api.get('/api/veresiye' + (tumu ? '?tumu=1' : ''));
        const o = veri.ozet;
        container.querySelector('#veresiye-ozet').innerHTML = `
          <div class="stat-tile c-rose"><div class="label">Toplam Alacak</div><div class="value">${UI.tl(o.toplam_alacak)}</div></div>
          <div class="stat-tile c-lilac"><div class="label">Borçlu Müşteri</div><div class="value">${o.borclu_musteri}</div></div>
          <div class="stat-tile c-amber"><div class="label">30 Günü Geçen</div><div class="value">${o.otuz_gun_ustu}</div></div>
          <div class="stat-tile c-rose"><div class="label">Taksiti Geciken</div><div class="value">${o.geciken_taksitli || 0}</div></div>
          <div class="stat-tile c-mint"><div class="label">Bu Ay Tahsilat</div><div class="value">${UI.tl(o.bu_ay_tahsilat)}</div></div>
        `;
        ciz();
      };

      container.querySelector('#veresiye-ara').addEventListener('input', ciz);
      container.querySelector('#veresiye-tumu').addEventListener('change', yenile);
      container.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-musteri]');
        if (btn) detayGoster(Number(btn.dataset.musteri), yenile, yonetici);
      });

      await yenile();
    }
  };

  Views.veresiye = view;
  // Satış ekranındaki "Tahsilat al" aynı cari hesap penceresini açar
  window.VeresiyeHesabi = detayGoster;
})();
