/* global SayfaIsleri */
(function () {

  function formHtml(m, adresEtiketi = false) {
    const x = m || {};
    const kapsam = x.acik_riza_kapsami || '';
    return `
      <h3>${m ? 'Müşteri Düzenle' : 'Yeni Müşteri'}</h3>
      <form id="musteri-form">
        <div class="form-grid">
          <div><label>Ad Soyad</label><input name="ad_soyad" required value="${UI.esc(x.ad_soyad || '')}" /></div>
          <div><label>Telefon</label><input name="telefon" value="${UI.esc(x.telefon || '')}" /></div>
          <div><label>E-posta</label><input name="email" type="email" value="${UI.esc(x.email || '')}" /></div>
          <div><label>TC No</label><input name="tc_no" value="${UI.esc(x.tc_no || '')}" ${x.tc_kayitli ? 'disabled placeholder="Kayıtlı (gizli)"' : ''} /></div>
          <div><label>Veresiye Limiti (TL)</label><input name="veresiye_limiti" type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" min="0" placeholder="Boş = limitsiz" value="${x.veresiye_limiti ?? ''}" /></div>
          <div><label>Doğum Tarihi</label><input name="dogum_tarihi" type="date" value="${x.dogum_tarihi || ''}" title="Yaşa bağlı ilaç uyarıları ve doğum günü listesi için" /></div>
          <div>
            <label>Gebelik / Emzirme</label>
            <select name="gebelik_durumu" title="Kasada gebelikte riskli ilaçlar için uyarı verilir">
              <option value="">Yok</option>
              <option value="gebe" ${x.gebelik_durumu === 'gebe' ? 'selected' : ''}>Gebe</option>
              <option value="emziren" ${x.gebelik_durumu === 'emziren' ? 'selected' : ''}>Emziriyor</option>
            </select>
          </div>
        </div>
        <div><label>Adres</label><textarea name="adres" rows="2">${UI.esc(x.adres || '')}</textarea></div>
        ${adresEtiketi && x.id && x.adres ? `<div><a class="hap-link" href="/api/musteriler/${x.id}/adres-etiketi?format=termal">${WebDil.t('Adres etiketi (termal)')}</a>
          <a class="hap-link" href="/api/musteriler/${x.id}/adres-etiketi?format=a4">${WebDil.t('Adres etiketi (A4)')}</a></div>` : ''}

        <div>
          <label>Sağlık Notu <span style="color:var(--text-muted);font-weight:400">(alerji, kronik hastalık, dikkat edilmesi gereken ilaçlar)</span></label>
          <textarea name="saglik_notu" rows="2" placeholder="örn. Penisilin alerjisi, tip 2 diyabet">${UI.esc(x.saglik_notu || '')}</textarea>
        </div>
        <div><label><input type="checkbox" name="ileti_izni" style="width:auto" ${x.ileti_izni ? 'checked' : ''} /> Kampanya SMS / e-posta almayı kabul ediyor (ticari ileti onayı - İYS)</label></div>
        <fieldset>
          <legend>Kişisel veri tercihleri</legend>
          <a href="/kvkk-aydinlatma.html" target="_blank" rel="noopener">Aydınlatma metnini aç / yazdır</a>
          <label><input type="checkbox" name="riza_saglik" style="width:auto" ${kapsam.includes('"saglik"') ? 'checked' : ''} /> Sağlık verisi için açık rıza alındı</label>
          <label><input type="checkbox" name="riza_iletisim" style="width:auto" ${kapsam.includes('"iletisim"') ? 'checked' : ''} /> Kampanya iletişimi için açık rıza alındı</label>
          <label>Rızanın alındığı yöntem
            <select name="riza_kaynagi">
              <option value="">Seçin</option>
              ${[['sozlu', 'Sözlü'], ['yazili', 'Yazılı'], ['dijital', 'Dijital']].map(([k, ad]) =>
                `<option value="${k}" ${x.riza_kaynagi === k ? 'selected' : ''}>${ad}</option>`).join('')}
            </select>
          </label>
          <p class="form-ipucu" data-riza-ipucu>Sağlık notu ve gebelik bilgisi eklemek için sağlık verisi rızası gerekli.</p>
        </fieldset>
        <div class="modal-actions">
          <button type="button" class="secondary" data-action="kapat">Vazgeç</button>
          <button type="submit">Kaydet</button>
        </div>
      </form>
    `;
  }

  // Form açıldığındaki değerler "onceki" olarak gider; başka pencerede değişen kart sessizce geri yazılmaz (409 KAYIT_DEGISTI)
  const CAKISMA_ALANLARI = ['ad_soyad', 'telefon', 'email', 'tc_no', 'adres', 'saglik_notu', 'veresiye_limiti', 'ileti_izni', 'dogum_tarihi',
    'gebelik_durumu', 'acik_riza_kapsami', 'riza_kaynagi'];
  const oncekiDegerler = (m) => Object.fromEntries(CAKISMA_ALANLARI.filter((a) => Object.hasOwn(m, a)).map((a) => [a, m[a] ?? null]));

  function formuBagla(modal, musteri, onKaydedildi) {
    const onceki = musteri ? oncekiDegerler(musteri) : null;
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    const form = modal.querySelector('#musteri-form');
    const saglikRizasiGuncelle = () => {
      const izin = form.elements.riza_saglik.checked;
      form.elements.saglik_notu.readOnly = !izin;
      form.elements.gebelik_durumu.disabled = !izin;
      form.querySelector('[data-riza-ipucu]').hidden = izin;
      form.elements.riza_kaynagi.required = izin || form.elements.riza_iletisim.checked;
    };
    form.elements.riza_saglik.addEventListener('change', saglikRizasiGuncelle);
    form.elements.riza_iletisim.addEventListener('change', saglikRizasiGuncelle);
    saglikRizasiGuncelle();
    form.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const veri = {
        ad_soyad: fd.get('ad_soyad'),
        telefon: fd.get('telefon') || null,
        email: fd.get('email') || null,
        tc_no: fd.get('tc_no') || null,
        adres: fd.get('adres') || null,
        acik_riza_kapsami: [fd.has('riza_saglik') ? 'saglik' : '', fd.has('riza_iletisim') ? 'iletisim' : ''].filter(Boolean),
        riza_kaynagi: fd.get('riza_kaynagi') || null,
        veresiye_limiti: fd.get('veresiye_limiti') === '' ? null : Number(fd.get('veresiye_limiti')),
        ileti_izni: e.target.querySelector('[name="ileti_izni"]').checked,
        dogum_tarihi: fd.get('dogum_tarihi') || null
      };
      if (fd.has('riza_saglik')) {
        veri.saglik_notu = fd.get('saglik_notu') || null;
        veri.gebelik_durumu = fd.get('gebelik_durumu') || null;
      }
      try {
        if (musteri) {
          await Api.put(`/api/musteriler/${musteri.id}`, { ...veri, onceki });
          UI.toast('Müşteri güncellendi', 'success');
        } else {
          await Api.post('/api/musteriler', veri);
          UI.toast('Müşteri eklendi', 'success');
        }
        UI.closeModal(modal);
        onKaydedildi();
      } catch (err) {
        if (musteri && err.status === 409 && err.data?.kod === 'KAYIT_DEGISTI') {
          const rizalar = [['saglik', 'Sağlık verisi'], ['iletisim', 'Kampanya iletişimi']];
          const var_ = (v, k) => String(v || '').includes(`"${k}"`);
          await UI.kayitCakismasi(form, musteri, err.data, { acik_riza_kapsami: {
            metin: (v) => rizalar.filter(([k]) => var_(v, k)).map(([, ad]) => WebDil.t(ad)).join(', ') || WebDil.t('(boş)'),
            yaz: (d) => rizalar.forEach(([k]) => {
              const kutu = form.elements['riza_' + k];
              if (kutu.checked === var_(d.onceki, k)) kutu.checked = var_(d.guncel, k);
            })
          } });
          saglikRizasiGuncelle();
          Object.assign(onceki, oncekiDegerler(musteri));
          onKaydedildi();
          return;
        }
        UI.toast(err.message, 'error');
      }
    }));
  }

  function veriTalebiGoster(m, yenile) {
    const yol = `/api/musteriler/kvkk/${m.id}`;
    const modal = UI.openModal(`
      <h3>Kişisel veri talebi</h3>
      <p>${UI.esc(m.ad_soyad)}</p>
      <form method="post" action="${yol}/disa-aktar/json">
        <button type="submit" class="secondary">JSON indir</button>
        <button type="submit" class="secondary" formaction="${yol}/disa-aktar/pdf">PDF indir</button>
      </form>
      <p>Anonimleştirme müşteri kartındaki kimlik, iletişim ve sağlık notlarını kaldırır. Hasta raporları ve rapor belgeleri silinir. Geçmiş satış ve reçete kayıtları saklanır.</p>
      <div class="modal-actions"><button type="button" class="danger" data-anonim ${m.anonimlestirme_tarihi ? 'disabled' : ''}>Kartı anonimleştir</button></div>
    `);
    modal.querySelector('[data-anonim]').addEventListener('click', UI.kilitli(async () => {
      if (!(await UI.onay(WebDil.t('Müşteri kartı anonimleştirilsin mi? Hasta raporları ve rapor belgeleri silinir. Geçmiş satış ve reçete kayıtları saklanır.'), { onayMetni: 'Anonimleştir', tehlikeli: true }))) return;
      try {
        await Api.post(`${yol}/anonimlestir`, {});
        UI.closeModal(modal);
        UI.toast('Müşteri kartı anonimleştirildi', 'success');
        await yenile();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  function aydinlatmaGoster(m) {
    const url = new URL('/kvkk-aydinlatma.html', location.origin).href;
    const mesaj = `Eczanemizin kişisel verilerin işlenmesine ilişkin aydınlatma metni: ${url}`;
    const numara = EczamWA.numara(m.telefon);
    UI.openModal(`<h3>Aydınlatma metni</h3>
      <div class="modal-actions">
        <a class="dugme secondary" href="/kvkk-aydinlatma.html" target="_blank" rel="noopener">Aç / yazdır</a>
        ${EczamWA.dugme(m.telefon, mesaj)}
        ${numara ? `<a class="dugme secondary" href="sms:+${numara}?body=${encodeURIComponent(mesaj)}">SMS</a>` : ''}
      </div>`);
  }

  async function kullanimKartiGoster(m) {
    const k = await Api.get(`/api/musteriler/${m.id}/kullanim-karti`);
    const tcMaskeli = k.musteri.tc_no ? k.musteri.tc_no.slice(0, 3) + '*****' + k.musteri.tc_no.slice(-3) : k.musteri.tc_kayitli ? '***********' : '-';
    const uyarilar = [
      ...k.alerji.map((a) => `<div class="kart-uyari"><b>Alerji:</b> ${UI.esc(a.urun)} (${UI.esc(a.madde)}) — sağlık notunda "${UI.esc(a.eslesen)}" geçiyor</div>`),
      ...k.etkilesimler.map((e) => `<div class="kart-uyari"><b>Etkileşim (${e.seviye}):</b> ${UI.esc(e.urun_a)} + ${UI.esc(e.urun_b)} — ${UI.esc(e.aciklama)}</div>`),
      ...k.mukerrer.map((x) => `<div class="kart-uyari"><b>Aynı etken madde:</b> ${UI.esc(x.urun_a)} ve ${UI.esc(x.urun_b)} (${UI.esc(x.madde)})</div>`)
    ];
    const modal = UI.openModal(`
      <div class="kullanim-karti yazdirilabilir">
        <h2 class="modal-genis">İlaç Kullanım Kartı</h2>
        <p><b>${UI.esc(k.musteri.ad_soyad)}</b> · TC: ${tcMaskeli} · ${UI.tarih(k.tarih)}</p>
        ${k.musteri.saglik_notu ? `<p><b>Sağlık notu:</b> ${UI.esc(k.musteri.saglik_notu)}</p>` : ''}
        <table>
          <thead><tr><th>İlaç</th><th>Etken Madde</th><th>Nasıl Kullanılır</th><th>Son Alım</th></tr></thead>
          <tbody>${
            k.ilaclar.length
              ? k.ilaclar
                  .map(
                    (i) => `<tr><td>${UI.esc(i.ad)}</td><td>${UI.esc(i.etken_madde || '-')}</td>
                      <td>${i.kullanim ? `<b>${UI.esc(i.kullanim)}</b>` : '<span style="color:var(--text-muted)">Hekiminizin/eczacınızın önerdiği şekilde</span>'}</td>
                      <td>${UI.tarih(i.son_alim).slice(0, 10)}</td></tr>`
                  )
                  .join('')
              : `<tr><td colspan="4" class="empty-state">Son ${k.gun} günde ilaç alımı yok</td></tr>`
          }</tbody>
        </table>
        ${uyarilar.join('')}
        <p class="form-ipucu">Bu kart son ${k.gun} günde eczanemizden alınan ilaçlara göre hazırlanmıştır. Sorularınız için eczacınıza danışın.</p>
      </div>
      <div class="modal-actions"><button class="secondary" data-action="yazdir">Yazdır</button><button data-action="kapat">Kapat</button></div>
    `);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('[data-action="yazdir"]').addEventListener('click', () => window.print());
  }

  async function satisGecmisiGoster(m) {
    const satislar = await Api.get(`/api/musteriler/${m.id}/satislar`);
    const satirlar = satislar.length
      ? satislar.map((s) => `<tr><td>${UI.tarih(s.tarih)}</td><td>${s.odeme_tipi}${s.iptal_tarihi ? ` <span class="badge danger">${WebDil.t('İptal')}</span>` : ''}</td><td class="num">${UI.tl(s.toplam_tutar)}</td></tr>`).join('')
      : '<tr><td colspan="3" class="empty-state">Satış kaydı yok</td></tr>';

    const modal = UI.openModal(`
      <h3>${UI.esc(m.ad_soyad)} - Satış Geçmişi</h3>
      <table><thead><tr><th>Tarih</th><th>Ödeme</th><th class="num">Tutar</th></tr></thead>
      <tbody>${satirlar}</tbody></table>
      <section id="musteri-eski-satis" hidden></section>
      <div class="modal-actions"><button data-action="kapat">Kapat</button></div>
    `);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    if (['admin', 'eczaci'].includes(CURRENT_USER?.rol)) await eskiSatislariGoster(modal.querySelector('#musteri-eski-satis'), m.id);
  }

  // Eski programdan alınan satışlar (veri taşıma); kayıt yoksa bölüm hiç görünmez
  async function eskiSatislariGoster(kutu, id, sayfa = 1) {
    let r;
    try {
      r = await Api.get(`/api/musteriler/${id}/gecmis-satis?sayfa=${sayfa}`);
    } catch (err) {
      kutu.hidden = false;
      kutu.innerHTML = `<p class="form-ipucu" role="status">${UI.esc(err.message)}</p>`;
      return;
    }
    if (!r.toplam) return;
    kutu.hidden = false;
    kutu.innerHTML = `<h4 style="margin:16px 0 4px">${WebDil.t('Eski programdan alınan satışlar')}</h4>
      <p class="form-ipucu">${WebDil.t('Yalnız bilgi içindir; bakiyeye, ciroya ve raporlara girmez.')} ${UI.esc(WebDil.t('{n} satır · sayfa {s} / {t}', { n: r.toplam.toLocaleString('tr-TR'), s: r.sayfa, t: r.sayfa_sayisi }))}</p>
      <div class="tablo-kaydir" role="region" tabindex="0" aria-label="${UI.esc(WebDil.t('Eski programdan alınan satışlar'))}"><table>
        <thead><tr><th>${WebDil.t('Tarih')}</th><th>${WebDil.t('Ürün')}</th><th class="num">${WebDil.t('Adet')}</th><th class="num">${WebDil.t('Tutar')}</th><th>${WebDil.t('Ödeme')}</th><th>${WebDil.t('Fiş no')}</th></tr></thead>
        <tbody>${r.satirlar.map((s) => `<tr><td>${UI.tarih(s.tarih)}</td><td>${UI.esc(s.ilac_adi || s.urun_adi || s.barkod)}</td><td class="num">${s.adet}</td><td class="num">${s.tutar_kurus === null ? '—' : UI.tl(s.tutar_kurus / 100)}</td><td>${UI.esc(s.odeme_tipi || '—')}</td><td>${UI.esc(s.fis_no || '—')}</td></tr>`).join('')}</tbody>
      </table></div>
      ${r.sayfa_sayisi > 1 ? `<div class="toolbar" style="margin-top:6px"><button type="button" class="secondary" data-eski-sayfa="${r.sayfa - 1}" ${r.sayfa <= 1 ? 'disabled' : ''}>${WebDil.t('Önceki')}</button><button type="button" class="secondary" data-eski-sayfa="${r.sayfa + 1}" ${r.sayfa >= r.sayfa_sayisi ? 'disabled' : ''}>${WebDil.t('Sonraki')}</button></div>` : ''}`;
    kutu.querySelectorAll('[data-eski-sayfa]').forEach((b) => b.addEventListener('click', UI.kilitli(() => eskiSatislariGoster(kutu, id, Number(b.dataset.eskiSayfa)))));
  }

  async function ortakHesaplar() {
    const modal = UI.openModal(`<h3>${WebDil.t('Aile ve kurum hesapları')}</h3>
      <form id="grup-olustur" class="form-grid">
        <label>${WebDil.t('Grup adı')}<input name="ad" maxlength="120" required></label>
        <label>${WebDil.t('Tür')}<select name="tur"><option value="aile">${WebDil.t('Aile')}</option><option value="kurum">${WebDil.t('Kurum')}</option></select></label>
        <label>${WebDil.t('Ortak veresiye limiti')}<input name="limit" type="text" inputmode="decimal" data-sayi-alan="2" min="0" step=".01"></label>
        <button type="submit">${WebDil.t('Grup oluştur')}</button>
      </form>
      <label>${WebDil.t('Ortak hesap seçin')}<select id="grup-sec"></select></label>
      <div id="grup-detay"></div>
      <button type="button" class="secondary" data-kapat>${WebDil.t('Kapat')}</button>`);
    const sec = modal.querySelector('#grup-sec');
    const detay = modal.querySelector('#grup-detay');

    async function detayYukle() {
      detay.innerHTML = '';
      if (!sec.value) return;
      const url = '/api/musteri-gruplari/' + encodeURIComponent(sec.value);
      const g = await Api.get(url);
      if (!detay.isConnected || sec.value !== String(g.id)) return;
      detay.innerHTML = `<p>${WebDil.t('Ortak bakiye')} <b>${UI.tl(g.bakiye)}</b>
        ${g.limit == null ? '' : ' · ' + WebDil.t('Limit') + ' ' + UI.tl(g.limit)}</p>
        <ul>${g.uyeler.map((u) => `<li>${UI.esc(u.ad_soyad)} · ${UI.tl(u.bakiye)}
          <button type="button" class="secondary" data-uye-cikar="${u.id}">${WebDil.t('Üyeliği kaldır')}</button></li>`).join('')}</ul>
        <form data-ara><label>${WebDil.t('Üye ara')}<input name="q" minlength="2" required></label><button>${WebDil.t('Ara')}</button></form>
        <div data-uyeler></div>
        <div data-kasa-uyari hidden></div>
        ${g.bakiye > 0 ? `<form data-tahsilat class="form-grid">
          <label>${WebDil.t('Tutar')}<input type="text" inputmode="decimal" data-sayi-alan="2" name="tutar" min=".01" max="${g.bakiye}" step=".01" required></label>
          <label>${WebDil.t('Ödeme tipi')}<select name="odeme_tipi"><option value="nakit">${WebDil.t('Nakit')}</option><option value="kredi_karti">${WebDil.t('Kredi kartı')}</option><option value="havale">${WebDil.t('Havale/EFT')}</option></select></label>
          <button type="submit">${WebDil.t('Ortak hesaptan tahsil et')}</button></form>
          <p class="form-ipucu">${WebDil.t('Yanlış tahsilatı Veresiye Defteri’nde üyelerden birinin hesabından geri alın; bütün üyelerdeki payı birlikte geri alınır.')}</p>` : ''}`;
      if (g.bakiye > 0) UI.kasaUyarisiYukle?.(detay.querySelector('[data-kasa-uyari]'));
      detay.querySelector('[data-ara]').addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const alan = detay.querySelector('[data-uyeler]');
        try {
          const liste = await Api.get('/api/musteriler?' + new URLSearchParams({ q: e.currentTarget.q.value.trim(), limit: 20, secici: 1, haric_grup: g.id }));
          if (!alan.isConnected) return;
          alan.innerHTML = liste.map((m) =>
            `<p>${UI.esc(m.ad_soyad)} <button class="secondary" type="button" data-ekle="${m.id}">${WebDil.t('Üye ekle')}</button></p>`).join('');
          alan.querySelectorAll('[data-ekle]').forEach((b) => b.addEventListener('click', UI.kilitli(async () => {
            try { await Api.put(url + '/uyeler/' + b.dataset.ekle, {}); await detayYukle(); }
            catch (err) { UI.toast(err.message, 'error'); }
          })));
        } catch (err) { UI.toast(err.message, 'error'); }
      }));
      detay.querySelectorAll('[data-uye-cikar]').forEach((b) => b.addEventListener('click', UI.kilitli(async () => {
        try { await Api.del(url + '/uyeler/' + b.dataset.uyeCikar); await detayYukle(); }
        catch (err) { UI.toast(err.message, 'error'); }
      })));
      detay.querySelector('[data-tahsilat]')?.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        const b = f.querySelector('button');
        b.disabled = true;
        try {
          await Api.post(url + '/tahsilat', Object.fromEntries(new FormData(f)));
          UI.toast('Ortak hesap tahsilatı kaydedildi', 'success');
          await detayYukle();
        } catch (err) { UI.toast(err.message, 'error'); }
        finally { b.disabled = false; }
      }));
    }

    async function gruplariYukle(id) {
      const gruplar = await Api.get('/api/musteri-gruplari');
      sec.innerHTML = '<option value="">—</option>' + gruplar.map((g) => `<option value="${g.id}">${UI.esc(g.ad)}</option>`).join('');
      if (id) sec.value = String(id);
      await detayYukle();
    }
    modal.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(modal));
    sec.addEventListener('change', () => detayYukle().catch((err) => UI.toast(err.message, 'error')));
    modal.querySelector('#grup-olustur').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      try {
        const g = await Api.post('/api/musteri-gruplari', Object.fromEntries(new FormData(f)));
        f.reset();
        await gruplariYukle(g.id);
      } catch (err) { UI.toast(err.message, 'error'); }
    }));
    await gruplariYukle();
  }

  const view = {
    async render(container, ctx) {
      let liste = [];
      let offset = 0;
      let surum = '';
      let istek = 0;
      const SAYFA_BOYUTU = 100;
      container.innerHTML = `
        <div class="toolbar">
          <input id="musteri-ara" placeholder="Müşteri ara..." style="max-width:320px" />
          <select id="musteri-sirala" aria-label="Müşteri sıralaması">
            <option value="ad">Ad (A–Z)</option><option value="ad_ters">Ad (Z–A)</option><option value="puan">Puana göre</option>
          </select>
          <div class="sayfa-ustu-eylem"><details class="satir-menu islem-menu" id="musteri-diger" data-kaydirirken-konumla><summary>${WebDil.t('Diğer')}</summary><div class="satir-menu-liste">
          ${ctx && ['admin', 'eczaci'].includes(ctx.user.rol) ? '<button class="secondary" id="cift-kayit-btn">Çift kayıtları birleştir</button>' : ''}
          ${ctx && ['admin', 'eczaci'].includes(ctx.user.rol) ? '<a class="dugme secondary" href="/api/musteriler/disa-aktar" download>CSV olarak aktar</a>' : ''}
          ${ctx && ['admin', 'eczaci'].includes(ctx.user.rol) ? `<button class="secondary" id="musteri-gruplari-btn">${WebDil.t('Aile ve kurum hesapları')}</button>` : ''}
            ${ctx && ctx.user.rol === 'admin' ? '<button class="secondary" id="sadakat-ayar-btn">Puan ayarları</button>' : ''}
            <button type="button" class="secondary" data-sabitle>${WebDil.t('Üste sabitle')}</button>
          </div></details>
          <button id="yeni-musteri-btn">Yeni müşteri</button>
          </div>
        </div>
        <div class="musteri-ust">
          <div class="card" id="segment-kart"></div>
          <div class="card" id="dogum-kart"></div>
        </div>
        <div class="card">
          <table class="musteri-tablo mobil-dar">
            <thead><tr><th>Ad Soyad</th><th>Segment</th><th>Telefon</th><th>E-posta</th><th class="num">Puan</th><th></th></tr></thead>
            <tbody id="musteri-tbody"></tbody>
          </table>
          <div class="toolbar">
            <span id="musteri-aralik" aria-live="polite"></span>
            <button class="secondary" type="button" id="musteri-sonraki" disabled>Daha fazla göster</button>
          </div>
        </div>
      `;
      const arama = container.querySelector('#musteri-ara');
      const sonraki = container.querySelector('#musteri-sonraki');
      const sirala = container.querySelector('#musteri-sirala');

      const ustMenu = SayfaIsleri.ustEylem?.(container) || container;
      ustMenu.querySelector('#musteri-gruplari-btn')?.addEventListener('click', () => ortakHesaplar().catch((err) => UI.toast(err.message, 'error')));
      // Segmentler: hangi musteri sadik, hangisi kaybedilmek uzere; tiklayinca liste filtrelenir
      const SEGMENT_RENK = { sadik: 'ok', yeni: 'ok', risk: 'warn', kayip: 'danger', ara: 'muted', hic: 'muted' };
      let segmentFiltre = null;
      let segmentOzeti = {};
      const segmentleriCiz = () => {
        container.querySelector('#segment-kart').innerHTML = `
          <div class="kart-bas"><h3>Müşteri Segmentleri</h3>${segmentFiltre ? '<button type="button" class="secondary" data-segment="">Filtreyi kaldır</button>' : ''}</div>
          <div class="segment-cipler">${Object.entries(segmentOzeti)
            .filter(([, v]) => v.sayi > 0)
            .map(([k, v]) => `<button type="button" class="segment-cip ${segmentFiltre === k ? 'aktif' : ''}" data-segment="${k}"><span class="badge ${SEGMENT_RENK[k]}">${v.sayi}</span> ${v.ad}</button>`)
            .join('')}</div>
          <p class="form-ipucu" style="margin-bottom:0">Sadık: son 45 günde alışveriş ve 6 ayda 4+ alım · Kaybedilmek üzere: 45-120 gündür gelmeyen · Kayıp: 120+ gün.</p>`;
      };
      const segmentleriYukle = async () => {
        const { ozet } = await Api.kisaSureli('/api/musteriler/segmentler?ozet=1');
        segmentOzeti = ozet;
        segmentleriCiz();
      };
      const dogumGunleriniYukle = async () => {
        const liste = await Api.kisaSureli('/api/musteriler/dogum-gunleri?gun=7');
        container.querySelector('#dogum-kart').innerHTML = `
          <h3>Yaklaşan Doğum Günleri</h3>
          ${
            liste.length
              ? `<ul class="dogum-liste">${liste
                  .map(
                    (m) => `<li><span><b>${UI.esc(m.ad_soyad)}</b> <small>${m.kalan_gun === 0 ? 'bugün' : m.kalan_gun + ' gün sonra'} · ${m.yeni_yas} yaş</small></span>
                      ${m.ileti_izni && m.telefon ? `<button type="button" class="secondary" data-kutla="${m.id}">Kutla (SMS)</button>` : '<small class="form-ipucu">ileti izni yok</small>'}</li>`
                  )
                  .join('')}</ul>`
              : '<p class="form-ipucu" style="margin:0">Önümüzdeki 7 günde doğum günü yok. Müşteri kartına doğum tarihi ekleyebilirsiniz.</p>'
          }`;
      };
      container.addEventListener('click', UI.kilitli(async (e) => {
        const seg = e.target.closest('[data-segment]');
        if (seg) {
          segmentFiltre = seg.dataset.segment || null;
          segmentleriCiz();
          await yenile();
          return;
        }
        const kutla = e.target.closest('[data-kutla]');
        if (kutla) {
          try {
            const b = await Api.post(`/api/musteriler/${kutla.dataset.kutla}/dogum-gunu-mesaji`, {});
            const gitti = b.durum === 'gonderildi';
            UI.toast(gitti ? 'Kutlama mesajı gönderildi' : b.durum === 'hata' ? 'Mesaj gönderilemedi.' : 'Mesaj gönderilmedi; yalnızca deneme olarak kaydedildi.', gitti ? 'success' : b.durum === 'hata' ? 'error' : 'warning');
            kutla.disabled = gitti;
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }
      }));

      let timer;
      const yenile = async (q = arama.value, devam = false) => {
        clearTimeout(timer);
        const sira = ++istek;
        const baslangic = devam ? offset : 0;
        const oncekiDurum = sonraki.disabled;
        sonraki.disabled = true;
        const params = new URLSearchParams({ q, limit: SAYFA_BOYUTU, offset: baslangic, surum: devam ? surum : '', segmentler: '1', sayfali: '1', sirala: sirala.value });
        if (segmentFiltre) params.set('segment', segmentFiltre);
        let veri;
        try {
          veri = await Api.get('/api/musteriler?' + params);
        } catch (err) {
          if (sira === istek) {
            if (devam) sonraki.disabled = oncekiDurum;
            UI.toast(err.message, 'error');
          }
          return;
        }
        if (sira !== istek || !sonraki.isConnected) return;
        const { satirlar, toplam } = veri;
        devam = devam && !veri.yenilendi;
        surum = veri.surum;
        offset = (devam ? baslangic : 0) + satirlar.length;
        liste = devam ? liste.concat(satirlar) : satirlar;
        sonraki.disabled = offset >= toplam || !satirlar.length;
        container.querySelector('#musteri-aralik').textContent = `${offset} / ${toplam}`;
        const tbody = container.querySelector('#musteri-tbody');
        const html = satirlar.length
          ? satirlar
              .map(
                (m) => `<tr>
                  <td>${UI.esc(m.ad_soyad)} ${m.saglik_notu_var ? '<span class="badge danger">Sağlık Notu</span>' : ''}</td>
                  <td>${m.segment ? `<span class="badge ${SEGMENT_RENK[m.segment]}" title="${m.son_alim ? 'Son alım: ' + UI.esc(m.son_alim.slice(0, 10)) : ''}">${m.segment_adi}</span>` : '-'}</td>
                  <td>${UI.esc(m.telefon || '-')}</td>
                  <td>${UI.esc(m.email || '-')}</td>
                  <td class="num">${m.puan ? `<span class="badge ok">${m.puan}</span>` : '-'}</td>
                  <td class="actions-col">
                    <button class="secondary" data-action="kart" data-id="${m.id}">Kullanım Kartı</button>
                    <button class="secondary" data-action="gecmis" data-id="${m.id}">Satış Geçmişi</button>
                    <details class="satir-menu" data-kaydirirken-konumla><summary class="dugme secondary">${WebDil.t('Diğer')}</summary><div class="satir-menu-liste">
                    <button class="secondary" data-action="takip" data-id="${m.id}">Takip</button>
                    ${EczamWA.dugme(m.telefon, '')}
                    <button class="secondary" data-action="aydinlatma" data-id="${m.id}">Aydınlatma</button>
                    ${m.anonimlestirme_tarihi ? '' : `<button class="secondary" data-action="duzenle" data-id="${m.id}">Düzenle</button>`}
                    ${ctx.user.rol === 'admin' ? `<button class="secondary" data-action="kvkk" data-id="${m.id}">Veri talebi</button>` : ''}
                    ${ctx.user.rol === 'admin' && !m.anonimlestirme_tarihi ? `<button class="danger" data-action="sil" data-id="${m.id}">Sil</button>` : ''}
                    </div></details>
                  </td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="6" class="empty-state">Kayıt bulunamadı</td></tr>';
        if (!devam) tbody.innerHTML = html;
        else if (satirlar.length) tbody.insertAdjacentHTML('beforeend', html);
      };

      arama.addEventListener('input', () => {
        istek++;
        clearTimeout(timer);
        sonraki.disabled = true;
        timer = setTimeout(() => yenile(), 250);
      });
      sirala.addEventListener('change', () => yenile());
      sonraki.addEventListener('click', () => yenile(arama.value, true));

      ustMenu.querySelector('#sadakat-ayar-btn')?.addEventListener('click', UI.kilitli(async () => {
        const a = await Api.get('/api/musteriler/sadakat/ayarlar');
        const modal = UI.openModal(`
          <h3>Sadakat Puanı Ayarları</h3>
          <form id="sadakat-form">
            <div class="form-grid">
              <div><label>1 TL alışverişte kazanılan puan</label><input name="kazanim_orani" type="text" inputmode="decimal" data-sayi-alan="1" data-kesin step="0.1" min="0" value="${a.kazanim_orani}" /></div>
              <div><label>1 puanın değeri (TL)</label><input name="puan_degeri" type="text" inputmode="decimal" data-sayi-alan="3" data-kesin step="0.001" min="0.001" value="${a.puan_degeri}" /></div>
            </div>
            <label><input type="checkbox" name="aktif" style="width:auto" ${a.aktif ? 'checked' : ''} /> Puan sistemi açık</label>
            <p class="form-ipucu">Reçeteli ilaçlar ve SGK satışları puan kazandırmaz, puanla ödenemez. Varsayılan: 1 TL = 1 puan, 100 puan = 1 TL (%1).</p>
            <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Vazgeç</button><button type="submit">Kaydet</button></div>
          </form>`);
        modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
        modal.querySelector('#sadakat-form').addEventListener('submit', UI.kilitli(async (e) => {
          e.preventDefault();
          const f = e.target;
          try {
            await Api.put('/api/musteriler/sadakat/ayarlar', { kazanim_orani: Number(f.kazanim_orani.value), puan_degeri: Number(f.puan_degeri.value), aktif: f.aktif.checked });
            UI.toast('Puan ayarları kaydedildi', 'success');
            UI.closeModal(modal);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
      }));

      // Ayni kisinin iki karti: satis, veresiye, puan ve raporlari tek kartta toplanir
      ustMenu.querySelector('#cift-kayit-btn')?.addEventListener('click', UI.kilitli(async () => {
        const modal = UI.openModal('<h3 class="modal-genis">Çift kayıtlar</h3><div id="ck-govde">Aranıyor…</div><div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Kapat</button></div>');
        modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
        const ciz = async () => {
          const gruplar = await Api.get('/api/musteriler/cift-kayitlar');
          const govde = modal.querySelector('#ck-govde');
          if (!govde) return;
          govde.innerHTML = gruplar.length
            ? `<p class="form-ipucu">Kalacak kartı seçin; diğer kartın satışları, veresiyesi, puanı, raporları ve ölçümleri ona taşınır, boş alanları doldurulur, eski kart silinir.</p>
              ${gruplar.map((g, gi) => `<div class="card" style="margin:8px 0"><b>${UI.esc(g.neden)}</b>
                <table><tbody>${g.musteriler.map((m, i) => `<tr><td><input type="radio" name="ck-${gi}" value="${m.id}" ${i === 0 ? 'checked' : ''} style="width:auto" /></td>
                  <td>${UI.esc(m.ad_soyad)}</td><td>${UI.esc(m.telefon || '')}</td><td>${UI.esc(m.tc_no || (m.tc_kayitli ? 'Kayıtlı' : ''))}</td><td>${m.satis_sayisi} satış</td><td><small>#${m.id}</small></td></tr>`).join('')}</tbody></table>
                <button type="button" data-ck-grup="${gi}">Seçilen kartta birleştir</button></div>`).join('')}`
            : '<p>Çift kayıt bulunamadı</p>';
          govde.querySelectorAll('[data-ck-grup]').forEach((b) =>
            b.addEventListener('click', UI.kilitli(async () => {
              const g = gruplar[Number(b.dataset.ckGrup)];
              const hedef = Number(govde.querySelector(`input[name="ck-${b.dataset.ckGrup}"]:checked`).value);
              const kaynaklar = g.musteriler.filter((m) => m.id !== hedef);
              const mesaj = WebDil.t('{kaynak} kartı #{hedef} ile birleştirilecek ve silinecek. Devam edilsin mi?', {
                kaynak: kaynaklar.map((m) => m.ad_soyad).join(', '), hedef
              });
              if (!(await UI.onay(mesaj, { onayMetni: 'Kartları birleştir', tehlikeli: true }))) return;
              try {
                for (const k of kaynaklar) await Api.post(`/api/musteriler/${hedef}/birlestir`, { kaynak_id: k.id });
                UI.toast('Kartlar birleştirildi', 'success');
              } catch (err) {
                UI.toast(err.message, 'error');
              }
              // Üç kartlı grupta biri birleşip diğeri reddedilebilir: liste her durumda yenilenir
              await ciz().catch((err) => UI.toast(err.message, 'error'));
              yenile(document.getElementById('musteri-ara')?.value || '');
            }))
          );
        };
        ciz().catch((err) => UI.toast(err.message, 'error'));
      }));

      ustMenu.querySelector('#yeni-musteri-btn').addEventListener('click', () => {
        const modal = UI.openModal(formHtml(null));
        formuBagla(modal, null, () => yenile(document.getElementById('musteri-ara').value));
      });

      container.addEventListener('click', UI.kilitli(async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const id = Number(btn.dataset.id);
        const m = liste.find((x) => x.id === id);

        if (btn.dataset.action === 'kvkk') {
          veriTalebiGoster(m, () => yenile(container.querySelector('#musteri-ara').value));
          return;
        }
        if (btn.dataset.action === 'aydinlatma') {
          aydinlatmaGoster(m);
          return;
        }
        if (btn.dataset.action === 'kart') {
          kullanimKartiGoster(m);
          return;
        }
        if (btn.dataset.action === 'duzenle') {
          // Listede kart ayrıntısı yoktur; form tek kişinin güncel kaydıyla açılır
          let kart;
          try {
            kart = await Api.get(`/api/musteriler/${id}`);
          } catch (err) {
            return UI.toast(err.message, 'error');
          }
          if (!container.isConnected) return;
          const modal = SayfaIsleri.pencereAc(container, formHtml(kart, ['admin', 'eczaci'].includes(ctx.user.rol)));
          formuBagla(modal, kart, () => yenile(document.getElementById('musteri-ara').value));
        } else if (btn.dataset.action === 'takip') {
          try {
            sessionStorage.setItem('eczam:takip-musteri', String(btn.dataset.id));
          } catch {
            /* secim olmadan acilir */
          }
          location.hash = '#hasta-takip';
        } else if (btn.dataset.action === 'gecmis') {
          satisGecmisiGoster(m);
        } else if (btn.dataset.action === 'sil') {
          if (!(await UI.confirmSil(`"${m.ad_soyad}" silinsin mi?`))) return;
          try {
            await Api.del(`/api/musteriler/${id}`);
            UI.toast('Müşteri silindi', 'success');
            yenile(document.getElementById('musteri-ara').value);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }
      }));

      const seed = UI.aramaSeedOku();
      if (seed) arama.value = seed;
      await Promise.all([segmentleriYukle(), dogumGunleriniYukle()]).catch(() => {});
      await yenile();
    }
  };

  Views.musteriler = view;
})();
