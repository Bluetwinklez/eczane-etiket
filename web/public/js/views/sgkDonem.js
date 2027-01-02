(function () {
  const t = (metin) => UI.esc(WebDil.t(metin));
  const durumlar = { acik: 'Açık', kontrol: 'Kontrol gerekli', kapandi: 'Kapalı' };

  Views.sgkDonem = {
    async render(container, ctx) {
      const admin = ctx?.user?.rol === 'admin';
      const donem = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit' }).format(new Date());
      container.innerHTML = `<div class="card">
        <div class="toolbar">
          <label for="sgk-ay">${t('Dönem')}</label>
          <input id="sgk-ay" class="ay-secici" type="month" value="${donem}" max="${donem}">
          <span id="sgk-durum-alani"></span>
        </div>
        <div id="sgk-icerik"></div>
      </div>`;
      const ay = container.querySelector('#sgk-ay');
      const durumAlani = container.querySelector('#sgk-durum-alani');
      const icerik = container.querySelector('#sgk-icerik');

      // Kapanan dönemin reçetelerinden grup başına SGK alacağı taslağı; onaysız yazılmaz
      async function taslakSor() {
        const url = '/api/sgk-alacak/taslak/' + encodeURIComponent(ay.value);
        try {
          const o = await Api.get(url);
          const yeni = o.gruplar.filter((g) => !g.mevcut && g.tanimli);
          if (!yeni.length) return UI.toast(WebDil.t('Bu dönemin fatura kayıtları zaten var'));
          const onay = await UI.onay(yeni.map((g) => `${WebDil.t(g.grup_adi)}: ${g.adet} ${WebDil.t('reçete')} · ${UI.tl(g.odenecek_kurus / 100)}`).join('\n') + '\n\n' + WebDil.t('C grubu ve özel gruplar kayıtlardan ayrılamaz; "Diğer" altındaki tutarı Medula dökümüyle karşılaştırın.'),
            { baslik: 'Fatura taslakları oluşturulsun mu?', onayMetni: 'Taslakları oluştur' });
          if (!onay) return;
          const r = await Api.post(url, {});
          UI.toast(WebDil.t('{n} taslak oluşturuldu', { n: r.eklenen.length }), 'success');
        } catch (err) { UI.toast(err.message, 'error'); }
      }

      async function yukle() {
        if (!ay.value) return;
        const url = '/api/sgk-donem/' + encodeURIComponent(ay.value);
        try {
          const v = await Api.get(url);
          if (!icerik.isConnected || v.donem !== ay.value) return;
          const kapali = v.durum === 'kapandi';
          const sutunlar = [
            ['Reçete sayısı', v.ozet.recete_sayisi],
            ['Toplam', UI.tl(v.ozet.toplam)],
            ['Ödenecek', UI.tl(v.ozet.odenecek)],
            ['Katılım payı', UI.tl(v.ozet.katilim_payi)],
            ['Eczane indirimi', UI.tl(v.ozet.eczane_indirimi)]
          ];
          const alanlar = [
            ['unvan', 'Alıcı unvanı', 'span-2'],
            ['kimlik', 'Alıcı VKN', ''],
            ['kdv', 'Uygulanacak KDV oranı (%)', ''],
            ['adres', 'Adres', 'span-2'],
            ['ilce', 'İlçe', ''],
            ['il', 'İl', '']
          ];
          durumAlani.innerHTML = `<span class="badge sgk-durum ${kapali ? 'ok' : v.uyarilar.length ? 'warn' : 'muted'}">${t(durumlar[v.durum])}</span>`;
          icerik.innerHTML = `
            <div class="stat-row">
              ${sutunlar.map(([etiket, deger]) => `<div class="stat-tile"><div class="label">${t(etiket)}</div><div class="value">${UI.esc(deger)}</div></div>`).join('')}
            </div>
            <div class="form-actions">
              <a class="dugme secondary" href="${url}/icmal?format=pdf">${t('İcmal indir (PDF)')}</a>
              <a class="dugme secondary" href="${url}/icmal?format=csv">${t('İcmal indir (CSV)')}</a>
              ${kapali ? `<button type="button" class="secondary" data-taslak>${t('Fatura taslaklarını oluştur')}</button>` : ''}
              ${kapali && v.alici ? `<a class="dugme secondary" href="${url}/fatura-taslak">${t('Fatura taslağı (XML)')}</a>` : ''}
              ${kapali ? `<a class="hap-link" href="#sgk-mali">${t('SGK Alacakları')}</a>` : ''}
            </div>
            ${v.gerekce ? `<p><b>${t('Son karar gerekçesi')}</b> ${UI.esc(v.gerekce)}</p>` : ''}
            ${(!kapali && v.ozet.recete_sayisi) || (kapali && admin) ? `
              ${kapali || v.uyarilar.length ? `<div class="form-grid"><label class="span-full" for="sgk-gerekce">${t('Gerekçe')}<textarea id="sgk-gerekce" maxlength="500"></textarea></label></div>` : ''}
              <div class="form-actions"><button type="button" id="sgk-karar">${t(kapali ? 'Dönemi yeniden aç' : 'Dönemi kapat')}</button></div>` : ''}
            ${admin ? `<details><summary>${t('SGK fatura alıcısı')}</summary>
              <form id="sgk-alici" class="form-grid">${alanlar.map(([ad, etiket, sinif]) => `<label${sinif ? ` class="${sinif}"` : ''}>${t(etiket)}<input name="${ad}" value="${UI.esc(v.alici?.[ad] ?? '')}" required></label>`).join('')}
              <div class="form-actions span-full"><button type="submit" class="secondary">${t('Kaydet')}</button></div></form></details>` : ''}
            <h3>${t('Reçeteler ve uyarılar')}</h3>
            ${v.receteler.length ? `<div class="tablo-kaydir"><table><thead><tr><th>${t('Reçete no')}</th><th>${t('Alım tarihi')}</th><th>${t('Ödenecek')}</th><th>${t('İcmal durumu')}</th><th>${t('Uyarılar')}</th></tr></thead>
              <tbody>${v.receteler.map((r) => `<tr><td>${r.satis_id ? `<button type="button" class="secondary" data-satis="${r.satis_id}">${UI.esc(r.recete_no)}</button>` : UI.esc(r.recete_no)}</td>
                <td>${r.alim_tarihi ? UI.esc(UI.tarih(r.alim_tarihi)) : '—'}</td><td>${UI.tl(r.odenecek)}</td>
                <td>${r.dahil ? t('İcmale dahil') : r.nedenler.map(t).join(' · ')}</td>
                <td>${v.uyarilar.filter((u) => u.recete_id === r.id).map((u) => t(u.metin)).join(' · ') || '—'}</td></tr>`).join('')}</tbody>
              </table></div>` : `<p class="empty-state">${t('Bu dönemde Medula reçetesi yok')}</p>`}`;

          icerik.querySelector('[data-taslak]')?.addEventListener('click', taslakSor);
          icerik.querySelector('#sgk-karar')?.addEventListener('click', UI.kilitli(async (e) => {
            e.currentTarget.disabled = true;
            try {
              const gerekce = icerik.querySelector('#sgk-gerekce')?.value ?? '';
              await Api.post(url + (kapali ? '/ac' : '/kapat'), { gerekce, zorla: Boolean(v.uyarilar.length && gerekce.trim()) });
              await yukle();
              if (!kapali) await taslakSor();
            } catch (err) {
              UI.toast(err.message, 'error');
              const dugme = icerik.querySelector('#sgk-karar');
              if (dugme) dugme.disabled = false;
            }
          }));
          icerik.querySelector('#sgk-alici')?.addEventListener('submit', UI.kilitli(async (e) => {
            e.preventDefault();
            try {
              await Api.put(url + '/alici', Object.fromEntries(new FormData(e.currentTarget)));
              await yukle();
            } catch (err) { UI.toast(err.message, 'error'); }
          }));
          icerik.querySelectorAll('[data-satis]').forEach((dugme) => dugme.addEventListener('click', async () => {
            try {
              const s = await Api.get('/api/satislar/' + encodeURIComponent(dugme.dataset.satis));
              if (!icerik.isConnected) return;
              const modal = UI.openModal(`<h3>${t('Satış')} #${s.id}</h3><p>${UI.tl(s.toplam_tutar)}</p>
                <ul>${s.kalemler.map((k) => `<li>${UI.esc(k.ilac_adi)} × ${k.adet}</li>`).join('')}</ul>
                <button type="button" class="secondary">${t('Kapat')}</button>`);
              modal.querySelector('button').addEventListener('click', () => UI.closeModal(modal));
            } catch (err) { UI.toast(err.message, 'error'); }
          }));
        } catch (err) {
          if (icerik.isConnected) {
            durumAlani.innerHTML = '';
            icerik.textContent = err.message;
          }
        }
      }
      ay.addEventListener('change', yukle);
      await yukle();
    }
  };
})();
