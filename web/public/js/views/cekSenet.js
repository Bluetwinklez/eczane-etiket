/* global SayfaIsleri */
(function () {
  const DURUM = {
    portfoyde: 'Portföyde', tahsil_edildi: 'Tahsil edildi', odendi: 'Ödendi',
    ciro_edildi: 'Ciro edildi', karsiliksiz: 'Karşılıksız', iade: 'İade'
  };
  const SONRAKI = {
    alinan: ['tahsil_edildi', 'ciro_edildi', 'karsiliksiz', 'iade'],
    verilen: ['odendi', 'karsiliksiz', 'iade']
  };

  const SECENEK = { karsiliksiz: 'Karşılıksız çıktı', iade: 'İade / iptal' };
  const tedarikciSecenekleri = (liste, bos, secili) => `<option value="">${WebDil.t(bos)}</option>${liste.map((t) => `<option value="${t.id}" ${t.id === secili ? 'selected' : ''}>${UI.esc(t.firma_adi)}</option>`).join('')}`;

  // Aynı tutarda elle girilmiş ödeme varsa sunucu yazmadan sorar; kararı kullanıcı verir. Vazgeçilirse null döner
  async function benzeriSor(gonder) {
    try {
      return await gonder({});
    } catch (err) {
      if (err.data?.kod !== 'benzer_odeme') throw err;
      const onay = await UI.onay(err.message, { baslik: WebDil.t('Aynı ödeme olabilir'), onayMetni: WebDil.t('Ayrı ödeme, sürdür'), tehlikeli: true });
      return onay ? gonder({ benzer_onay: true }) : null;
    }
  }

  function hesapSatirlari(b) {
    const satir = (h, etiket) => (h ? `<br><small>${WebDil.t(etiket)} ${UI.esc(h.ad)}${h.geri_alindi ? ` (${WebDil.t('hesap kaydı geri alındı')})` : ''}</small>` : '');
    return satir(b.hesap_musteri, 'Borcu düşen müşteri:') + satir(b.hesap_tedarikci, 'Borcumuz düşen tedarikçi:');
  }

  // Pencere: gönderim başarılı olunca kapanır; ret nedeni pencerede kalır
  function formPenceresi(baslik, govde, dugme, gonder) {
    const modal = UI.openModal(`<form><h3>${WebDil.t(baslik)}</h3>${govde}<p class="form-ipucu" role="alert" data-mesaj></p>
      <div class="modal-actions"><button type="button" class="secondary" data-kapat>${WebDil.t('Vazgeç')}</button><button type="submit">${WebDil.t(dugme)}</button></div></form>`);
    modal.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const mesaj = modal.querySelector('[data-mesaj]');
      mesaj.textContent = '';
      try {
        if (await gonder(modal)) UI.closeModal(modal);
      } catch (err) {
        mesaj.textContent = err.message;
      }
    }));
    return modal;
  }

  const belgeOzeti = (b) => `<p>${UI.esc(b.taraf)} · <b>${UI.tl(b.tutar)}</b> · ${WebDil.t('Vade')} ${UI.tarih(b.vade_tarihi)}</p>`;

  function ciroAc(b, tedarikciler, bitti) {
    formPenceresi('Çek / senedi ciro et', `${belgeOzeti(b)}
      <p data-ciro-risk><strong>${WebDil.t('Belge karşılıksız çıkarsa tedarikçi parayı sizden isteyebilir; o zaman hem tedarikçiye borcunuz hem müşterinin borcu yeniden açılır.')}</strong></p>
      <label for="cs-ciro-tedarikci">${WebDil.t('Ciro edilen tedarikçi (isteğe bağlı)')}</label>
      <select id="cs-ciro-tedarikci">${tedarikciSecenekleri(tedarikciler, 'Hesaba işlenmesin')}</select>`, 'Ciro et', async (modal) => {
      const id = modal.querySelector('#cs-ciro-tedarikci').value;
      const r = await benzeriSor((ek) => Api.put(`/api/cek-senet/${b.id}/durum`, { durum: 'ciro_edildi', ...(id ? { tedarikci_id: Number(id) } : {}), ...ek }));
      if (r) bitti('Durum güncellendi');
      return r;
    });
  }

  function hesabaIsleAc(b, tedarikciler, bitti) {
    const taraflar = b.islenebilir;
    const modal = formPenceresi('Çek / senedi hesaba işle', `${belgeOzeti(b)}
      <p class="form-ipucu">${WebDil.t('Borç bugünün tarihiyle belge tutarı kadar düşer. Aynı ödemeyi daha önce elle girdiyseniz yeniden işlemeyin.')}</p>
      <div ${taraflar.length > 1 ? '' : 'hidden'}><label for="cs-isle-taraf">${WebDil.t('İşlenecek hesap')}</label>
        <select id="cs-isle-taraf">${taraflar.map((t) => `<option value="${t}">${WebDil.t(t === 'musteri' ? 'Müşterinin borcu' : 'Tedarikçiye borcumuz')}</option>`).join('')}</select></div>
      <div data-taraf="musteri"><label for="cs-isle-musteri-ara">${WebDil.t('Müşteri')}</label>${window.UrunSecici.html({ id: 'cs-isle-musteri', musteri: true, gerekli: false })}</div>
      <div data-taraf="tedarikci"><label for="cs-isle-tedarikci">${WebDil.t('Tedarikçi')}</label>
        <select id="cs-isle-tedarikci">${tedarikciSecenekleri(tedarikciler, 'Seçin', b.yon === 'verilen' ? b.tedarikci_id || tedarikciler.find((t) => t.firma_adi === b.taraf)?.id : null)}</select></div>`, 'Hesaba işle', async () => {
      const taraf = secim.value;
      const id = Number(modal.querySelector('#cs-isle-' + taraf).value);
      if (!id) throw new Error(WebDil.t('Listeden bir hesap seçin'));
      const r = await benzeriSor((ek) => Api.post(`/api/cek-senet/${b.id}/hesaba-isle`, { [taraf + '_id']: id, ...ek }));
      if (r) bitti('Hesaba işlendi');
      return r;
    });
    window.UrunSecici.bagla(modal.querySelector('[data-urun-secici]'));
    const secim = modal.querySelector('#cs-isle-taraf');
    const goster = () => modal.querySelectorAll('[data-taraf]').forEach((el) => { el.hidden = el.dataset.taraf !== secim.value; });
    secim.addEventListener('change', goster);
    goster();
  }

  function ozetKart(baslik, o) {
    return `<div class="stat-tile">
      <div class="label">${baslik}</div>
      <div class="value">${UI.tl(o.toplam)}</div><small>${o.adet} belge</small>
      <p class="form-ipucu">Vadesi geçen: <b style="color:${o.vadesi_gecen ? 'var(--danger)' : 'inherit'}">${UI.tl(o.vadesi_gecen)}</b></p>
      <p class="form-ipucu">7 gün içinde: <b>${UI.tl(o.yedi_gun)}</b></p>
      <p class="form-ipucu">Ortalama vade: <b>${o.ortalama_vade ? `${UI.tarih(o.ortalama_vade.tarih)} (${o.ortalama_vade.gun} gün)` : '-'}</b></p>
    </div>`;
  }

  const view = {
    async render(container) {
      const tedarikciler = await Api.get('/api/tedarikciler').catch(() => []);
      container.innerHTML = `
        <div class="sayfa-ustu-eylem"><button type="button" data-form-ac="cs-yeni">Yeni Çek / Senet</button></div>
        <div id="cs-ozet" class="stat-row"></div>
        <div class="card">
          <div class="toolbar"><h3>Belgeler</h3><div class="spacer"></div>
            <select id="cs-filtre" aria-label="${WebDil.t('Belge durumu filtresi')}"><option value="acik">Yalnızca portföyde</option><option value="">Tümü</option></select>
          </div>
          <p id="cs-liste-mesaj" class="form-ipucu" role="alert"></p>
          <div class="tablo-kaydir"><table><thead><tr><th>Vade</th><th>Tür</th><th>Yön</th><th>Kimden / Kime</th><th>No</th><th class="num">Tutar</th><th>Durum</th><th></th></tr></thead>
          <tbody id="cs-tbody"></tbody></table></div>
        </div>
        <section class="form-panel" id="cs-yeni" data-baslik="Yeni Çek / Senet" hidden>
          <form id="cs-form" class="form-grid">
            <div><label for="cs-tur">Tür</label><select id="cs-tur" name="tur"><option value="cek">Çek</option><option value="senet">Senet</option></select></div>
            <div><label for="cs-yon">Yön</label><select id="cs-yon" name="yon"><option value="verilen">Verilen (depoya / firmaya)</option><option value="alinan">Alınan (hastadan / kurumdan)</option></select></div>
            <div class="span-full" data-hesap="verilen"><label for="cs-tedarikci">${WebDil.t('Hangi tedarikçiye borcumuzdan düşsün? (isteğe bağlı)')}</label><select id="cs-tedarikci">${tedarikciSecenekleri(tedarikciler, 'Hesaba işlenmesin')}</select></div>
            <div class="span-full" data-hesap="alinan" hidden><label for="cs-musteri-ara">${WebDil.t('Hangi müşterinin borcundan düşsün? (isteğe bağlı)')}</label>${window.UrunSecici.html({ id: 'cs-musteri', musteri: true, gerekli: false })}</div>
            <div><label for="cs-taraf">Kimden / Kime</label><input id="cs-taraf" name="taraf" list="cs-taraflar" required maxlength="200" />
              <datalist id="cs-taraflar">${tedarikciler.map((t) => `<option value="${UI.esc(t.firma_adi)}">`).join('')}</datalist></div>
            <div><label for="cs-tutar">Tutar (TL)</label><input id="cs-tutar" name="tutar" type="text" inputmode="decimal" data-sayi-alan="2" min="0.01" step="0.01" required /></div>
            <div><label for="cs-vade">Vade tarihi</label><input id="cs-vade" name="vade_tarihi" type="date" required /></div>
            <div><label for="cs-duzenleme">Düzenleme tarihi</label><input id="cs-duzenleme" name="duzenleme_tarihi" type="date" /></div>
            <div><label for="cs-belge-no">Çek / senet no</label><input id="cs-belge-no" name="belge_no" maxlength="60" /></div>
            <div><label for="cs-banka">Banka</label><input id="cs-banka" name="banka" maxlength="100" /></div>
            <div class="span-full"><label for="cs-aciklama">Not</label><input id="cs-aciklama" name="aciklama" maxlength="500" /></div>
            <div class="form-actions"><button type="submit">Kaydet</button></div>
          </form>
          <p class="form-ipucu">${WebDil.t('Hesap seçerseniz borç belge tutarı kadar düşer; kasaya ve karta eklenmez. Karşılıksız çıkar ya da iade edilirse borç yeniden açılır. Seçmezseniz yalnız bu listede tutulur.')}</p>
          <p id="cs-form-mesaj" class="form-ipucu" role="alert"></p>
        </section>`;
      SayfaIsleri.ustEylem?.(container);

      const form = container.querySelector('#cs-form');
      const filtre = container.querySelector('#cs-filtre');
      const taraf = form.querySelector('#cs-taraf');
      const yon = form.querySelector('#cs-yon');
      const tedarikciSecimi = form.querySelector('#cs-tedarikci');
      const musteriSecici = window.UrunSecici.bagla(form.querySelector('[data-urun-secici]'));
      const yonDegisti = () => form.querySelectorAll('[data-hesap]').forEach((el) => { el.hidden = el.dataset.hesap !== yon.value; });
      yon.addEventListener('change', yonDegisti);
      form.addEventListener('reset', () => setTimeout(yonDegisti));
      // Hesap seçilince boş ad kutusu doldurulur; elle yazılan ad değişmez
      let sonAd = '';
      const adiDoldur = (ad) => {
        if (!ad || (taraf.value && taraf.value !== sonAd)) return;
        taraf.value = ad;
        sonAd = ad;
      };
      tedarikciSecimi.addEventListener('change', () => adiDoldur(tedarikciler.find((t) => t.id === Number(tedarikciSecimi.value))?.firma_adi));
      form.querySelector('#cs-musteri').addEventListener('change', () => adiDoldur(musteriSecici.urun()?.ad_soyad));

      const listeMesaji = (metin) => {
        const el = container.querySelector('#cs-liste-mesaj');
        if (el) el.textContent = metin;
      };
      const bitti = (metin) => {
        listeMesaji('');
        UI.toast(WebDil.t(metin), 'success');
        yenile().catch((err) => UI.toast(err.message, 'error'));
      };
      // Hesaba işlenmiş belgede karşılıksız ve iade borcu yeniden açar: önce hangi hesapların açılacağı sorulur
      async function durumDegistir(b, durum) {
        const acilacak = ['karsiliksiz', 'iade'].includes(durum) ? [b.hesap_musteri, b.hesap_tedarikci].filter((h) => h && !h.geri_alindi) : [];
        if (acilacak.length) {
          const soru = WebDil.t(durum === 'karsiliksiz' ? 'Çek / senet karşılıksız sayılsın mı?' : 'Çek / senet iade edilmiş sayılsın mı?');
          const onay = await UI.onay(`${soru} ${WebDil.t('Hesaba işlenen borç bugünün tarihiyle yeniden açılır:')} ${acilacak.map((h) => h.ad).join(', ')} · ${UI.tl(b.tutar)}`,
            { onayMetni: WebDil.t('Borcu yeniden aç'), tehlikeli: true });
          if (!onay) return;
        }
        try {
          await Api.put(`/api/cek-senet/${b.id}/durum`, { durum });
          bitti('Durum güncellendi');
        } catch (err) {
          listeMesaji(err.message);
        }
      }

      const yenile = async () => {
        const { belgeler, ozet } = await Api.get('/api/cek-senet' + (filtre.value ? '?durum=' + filtre.value : ''));
        const ozetKutu = container.querySelector('#cs-ozet');
        if (!ozetKutu) return;
        ozetKutu.innerHTML = ozetKart('Verdiğimiz (ödeyeceğimiz)', ozet.verilen) + ozetKart('Aldığımız (tahsil edeceğimiz)', ozet.alinan);
        container.querySelector('#cs-tbody').innerHTML = belgeler.length
          ? belgeler
              .map((b) => {
                const gecti = b.durum === 'portfoyde' && b.kalan_gun < 0;
                const yakin = b.durum === 'portfoyde' && b.kalan_gun >= 0 && b.kalan_gun <= 7;
                const renk = gecti ? 'color:var(--danger);font-weight:600' : yakin ? 'color:var(--warning);font-weight:600' : '';
                const secenek = b.durum === 'portfoyde'
                  ? `<select data-cs-durum="${b.id}" aria-label="${UI.esc(b.taraf)} ${WebDil.t('durum işlemi')}"><option value="">İşlem…</option>${SONRAKI[b.yon].map((d) => `<option value="${d}">${WebDil.t(SECENEK[d] || DURUM[d])}</option>`).join('')}</select>`
                  : `<button type="button" class="secondary" data-cs-geri="${b.id}">Portföye al</button>${b.durum === 'ciro_edildi' ? ` <button type="button" class="secondary" data-cs-karsiliksiz="${b.id}">${WebDil.t('Karşılıksız çıktı')}</button>` : ''}`;
                const isleDugmesi = b.islenebilir.length ? ` <button type="button" class="secondary" data-cs-isle="${b.id}">${WebDil.t('Hesaba işle')}</button>` : '';
                return `<tr><td style="${renk}">${UI.tarih(b.vade_tarihi)}${b.durum === 'portfoyde' ? `<br><small>${gecti ? `${-b.kalan_gun} gün geçti` : `${b.kalan_gun} gün kaldı`}</small>` : ''}</td>
                  <td>${b.tur === 'cek' ? 'Çek' : 'Senet'}</td><td>${b.yon === 'alinan' ? 'Alınan' : 'Verilen'}</td>
                  <td>${UI.esc(b.taraf)}${b.banka ? `<br><small>${UI.esc(b.banka)}</small>` : ''}${hesapSatirlari(b)}</td><td>${UI.esc(b.belge_no || '')}</td>
                  <td class="num">${UI.tl(b.tutar)}</td><td>${DURUM[b.durum]}${b.durum_tarihi ? `<br><small>${UI.tarih(b.durum_tarihi)}</small>` : ''}</td>
                  <td class="actions-col">${secenek}${isleDugmesi}</td></tr>`;
              })
              .join('')
          : '<tr><td colspan="8" class="empty-state">Kayıt yok</td></tr>';
        const bul = (id) => belgeler.find((b) => b.id === Number(id));
        container.querySelectorAll('[data-cs-isle]').forEach((btn) => btn.addEventListener('click', () => hesabaIsleAc(bul(btn.dataset.csIsle), tedarikciler, bitti)));
        container.querySelectorAll('[data-cs-karsiliksiz]').forEach((btn) => btn.addEventListener('click', UI.kilitli(() => durumDegistir(bul(btn.dataset.csKarsiliksiz), 'karsiliksiz'))));
        container.querySelectorAll('[data-cs-durum]').forEach((sel) =>
          sel.addEventListener('change', UI.kilitli(async () => {
            const durum = sel.value;
            if (!durum) return;
            sel.value = '';
            const b = bul(sel.dataset.csDurum);
            if (durum === 'ciro_edildi') ciroAc(b, tedarikciler, bitti);
            else await durumDegistir(b, durum);
          }))
        );
        container.querySelectorAll('[data-cs-geri]').forEach((btn) =>
          btn.addEventListener('click', UI.kilitli(() => durumDegistir(bul(btn.dataset.csGeri), 'portfoyde')))
        );
      };
      filtre.addEventListener('change', () => yenile().catch((err) => UI.toast(err.message, 'error')));
      form.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const veri = Object.fromEntries(new FormData(form).entries());
        const hesapId = Number(form.querySelector(veri.yon === 'alinan' ? '#cs-musteri' : '#cs-tedarikci').value);
        if (hesapId) veri[veri.yon === 'alinan' ? 'musteri_id' : 'tedarikci_id'] = hesapId;
        const mesaj = container.querySelector('#cs-form-mesaj');
        mesaj.textContent = '';
        try {
          if (!(await benzeriSor((ek) => Api.post('/api/cek-senet', { ...veri, ...ek })))) return;
          UI.toast('Kaydedildi', 'success');
          form.reset();
          window.FormPanel?.kapat(form);
          sonAd = '';
          yenile();
        } catch (err) {
          // Neden işlenmediği okunana kadar ekranda kalır
          mesaj.textContent = err.message;
        }
      }));
      await yenile();
    }
  };

  Views.cekSenet = view;
})();
