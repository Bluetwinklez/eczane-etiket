(function () {
  const DURUM = {
    portfoyde: 'Portföyde', tahsil_edildi: 'Tahsil edildi', odendi: 'Ödendi',
    ciro_edildi: 'Ciro edildi', karsiliksiz: 'Karşılıksız', iade: 'İade'
  };
  const SONRAKI = {
    alinan: ['tahsil_edildi', 'ciro_edildi', 'karsiliksiz', 'iade'],
    verilen: ['odendi', 'karsiliksiz', 'iade']
  };

  function ozetKart(baslik, o) {
    return `<div class="card" style="flex:1;min-width:240px">
      <h3>${baslik}</h3>
      <p style="margin:4px 0"><b>${UI.tl(o.toplam)}</b> · ${o.adet} belge</p>
      <p class="form-ipucu" style="margin:2px 0">Vadesi geçen: <b style="color:${o.vadesi_gecen ? 'var(--danger)' : 'inherit'}">${UI.tl(o.vadesi_gecen)}</b></p>
      <p class="form-ipucu" style="margin:2px 0">7 gün içinde: <b>${UI.tl(o.yedi_gun)}</b></p>
      <p class="form-ipucu" style="margin:2px 0">Ortalama vade: <b>${o.ortalama_vade ? `${UI.tarih(o.ortalama_vade.tarih)} (${o.ortalama_vade.gun} gün)` : '-'}</b></p>
    </div>`;
  }

  const view = {
    async render(container) {
      const tedarikciler = await Api.get('/api/tedarikciler').catch(() => []);
      container.innerHTML = `
        <div class="card">
          <h3>Yeni Çek / Senet</h3>
          <form id="cs-form" class="form-grid">
            <div><label for="cs-tur">Tür</label><select id="cs-tur" name="tur"><option value="cek">Çek</option><option value="senet">Senet</option></select></div>
            <div><label for="cs-yon">Yön</label><select id="cs-yon" name="yon"><option value="verilen">Verilen (depoya / firmaya)</option><option value="alinan">Alınan (hastadan / kurumdan)</option></select></div>
            <div><label for="cs-taraf">Kimden / Kime</label><input id="cs-taraf" name="taraf" list="cs-taraflar" required maxlength="200" />
              <datalist id="cs-taraflar">${tedarikciler.map((t) => `<option value="${UI.esc(t.firma_adi)}">`).join('')}</datalist></div>
            <div><label for="cs-tutar">Tutar (TL)</label><input id="cs-tutar" name="tutar" type="number" min="0.01" step="0.01" required /></div>
            <div><label for="cs-vade">Vade tarihi</label><input id="cs-vade" name="vade_tarihi" type="date" required /></div>
            <div><label for="cs-duzenleme">Düzenleme tarihi</label><input id="cs-duzenleme" name="duzenleme_tarihi" type="date" /></div>
            <div><label for="cs-belge-no">Çek / senet no</label><input id="cs-belge-no" name="belge_no" maxlength="60" /></div>
            <div><label for="cs-banka">Banka</label><input id="cs-banka" name="banka" maxlength="100" /></div>
            <div><label for="cs-aciklama">Not</label><input id="cs-aciklama" name="aciklama" maxlength="500" /></div>
            <div><button type="submit">Kaydet</button></div>
          </form>
        </div>
        <div id="cs-ozet" style="display:flex;gap:12px;flex-wrap:wrap;margin:12px 0"></div>
        <div class="card">
          <div class="toolbar"><h3 style="margin:0">Belgeler</h3><div class="spacer"></div>
            <select id="cs-filtre" aria-label="${WebDil.t('Belge durumu filtresi')}"><option value="acik">Yalnızca portföyde</option><option value="">Tümü</option></select>
          </div>
          <div class="tablo-kaydir"><table><thead><tr><th>Vade</th><th>Tür</th><th>Yön</th><th>Kimden / Kime</th><th>No</th><th class="num">Tutar</th><th>Durum</th><th></th></tr></thead>
          <tbody id="cs-tbody"></tbody></table></div>
        </div>`;

      const form = container.querySelector('#cs-form');
      const filtre = container.querySelector('#cs-filtre');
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
                  ? `<select data-cs-durum="${b.id}" aria-label="${UI.esc(b.taraf)} ${WebDil.t('durum işlemi')}"><option value="">İşlem…</option>${SONRAKI[b.yon].map((d) => `<option value="${d}">${DURUM[d]}</option>`).join('')}</select>`
                  : `<button type="button" class="secondary" data-cs-geri="${b.id}">Portföye al</button>`;
                return `<tr><td style="${renk}">${UI.tarih(b.vade_tarihi)}${b.durum === 'portfoyde' ? `<br><small>${gecti ? `${-b.kalan_gun} gün geçti` : `${b.kalan_gun} gün kaldı`}</small>` : ''}</td>
                  <td>${b.tur === 'cek' ? 'Çek' : 'Senet'}</td><td>${b.yon === 'alinan' ? 'Alınan' : 'Verilen'}</td>
                  <td>${UI.esc(b.taraf)}${b.banka ? `<br><small>${UI.esc(b.banka)}</small>` : ''}</td><td>${UI.esc(b.belge_no || '')}</td>
                  <td class="num">${UI.tl(b.tutar)}</td><td>${DURUM[b.durum]}${b.durum_tarihi ? `<br><small>${UI.tarih(b.durum_tarihi)}</small>` : ''}</td>
                  <td class="actions-col">${secenek}</td></tr>`;
              })
              .join('')
          : '<tr><td colspan="8" class="empty-state">Kayıt yok</td></tr>';
        container.querySelectorAll('[data-cs-durum]').forEach((sel) =>
          sel.addEventListener('change', UI.kilitli(async () => {
            if (!sel.value) return;
            try {
              await Api.put(`/api/cek-senet/${sel.dataset.csDurum}/durum`, { durum: sel.value });
              UI.toast('Durum güncellendi', 'success');
              yenile();
            } catch (err) {
              UI.toast(err.message, 'error');
            }
          }))
        );
        container.querySelectorAll('[data-cs-geri]').forEach((btn) =>
          btn.addEventListener('click', UI.kilitli(async () => {
            try {
              await Api.put(`/api/cek-senet/${btn.dataset.csGeri}/durum`, { durum: 'portfoyde' });
              yenile();
            } catch (err) {
              UI.toast(err.message, 'error');
            }
          }))
        );
      };
      filtre.addEventListener('change', () => yenile().catch((err) => UI.toast(err.message, 'error')));
      form.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const veri = Object.fromEntries(new FormData(form).entries());
        const ted = tedarikciler.find((t) => t.firma_adi === veri.taraf);
        if (ted) veri.tedarikci_id = ted.id;
        try {
          await Api.post('/api/cek-senet', veri);
          UI.toast('Kaydedildi', 'success');
          form.reset();
          yenile();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      await yenile();
    }
  };

  Views.cekSenet = view;
})();
