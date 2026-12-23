(function () {
  // Acik emanet icin karsi eczaneye tek tikla WhatsApp / SMS (hazir metin; eczaci gozden gecirip gonderir)
  function emanetIletisi(e) {
    if (!e.telefon || !window.EczamWA) return '';
    const mesaj = window.EczamWA.SABLONLAR.emanet({ ad: e.karsi_eczane, ilac: e.ilac_adi, adet: e.adet, tarih: e.tarih, yon: e.yon });
    return window.EczamWA.dugme(e.telefon, mesaj) + window.EczamWA.smsDugme(e.telefon, mesaj);
  }

  const view = {
    async render(container) {
      container.innerHTML = `
        <div class="card">
          <h3>Yeni Emanet Kaydı</h3>
          <form id="em-form" class="form-grid">
            <div><label for="em-yon">Yön</label><select id="em-yon" name="yon"><option value="alinan">Alınan (başka eczaneden aldık)</option><option value="verilen">Verilen (başka eczaneye verdik)</option></select></div>
            <div><label for="em-karsi-eczane">Karşı Eczane</label><input id="em-karsi-eczane" name="karsi_eczane" list="em-eczaneler" required /><datalist id="em-eczaneler"></datalist></div>
            <div><label for="em-karsi-gln">${WebDil.t('Karşı eczane GLN')}</label><input id="em-karsi-gln" name="karsi_gln" maxlength="13" inputmode="numeric" /></div>
            <div><label for="em-karekodlar">${WebDil.t('Kutu karekodları (her satıra bir kutu)')}</label><textarea id="em-karekodlar" name="karekodlar" rows="3"></textarea></div>
            <div><label for="em-telefon">Telefon</label><input id="em-telefon" name="telefon" /></div>
            <div><label>Ürün</label>${window.UrunSecici.html({ name: 'ilac_id' })}</div>
            <div><label for="em-adet">Adet</label><input id="em-adet" name="adet" type="number" min="1" max="1000000" value="1" required /></div>
            <div><label for="em-notlar">Not</label><input id="em-notlar" name="notlar" /></div>
            <div><button type="submit">Kaydet</button></div>
          </form>
          <p class="form-ipucu">Alınan emanet stoğa girer, verilen emanet stoktan düşer. Kapatırken "ürün olarak iade" seçilirse stok ters işlenir; "mahsup" (para veya başka ürünle kapandı) seçilirse stoğa dokunulmaz.</p>
        </div>
        <div class="card">
          <h3>Eczane Bazında Açık Emanetler</h3>
          <table><thead><tr><th>Eczane</th><th class="num">Bizim Borcumuz</th><th class="num">Alacağımız</th><th>Mutabakat</th></tr></thead><tbody id="em-ozet"></tbody></table>
        </div>
        <div class="card">
          <h3>Emanet Defteri</h3>
          <table><thead><tr><th>Tarih</th><th>Yön</th><th>Eczane</th><th>Ürün</th><th class="num">Adet</th><th>Durum</th><th>Not</th><th></th></tr></thead><tbody id="em-tbody"></tbody></table>
        </div>
      `;

      const yenile = async () => {
        const { emanetler, eczaneler } = await Api.get('/api/emanetler');
        document.getElementById('em-eczaneler').innerHTML = [...new Set(emanetler.map((e) => e.karsi_eczane))].map((a) => `<option value="${UI.esc(a)}">`).join('');
        document.getElementById('em-ozet').innerHTML = eczaneler.length
          ? eczaneler
              .map(
                (o) => `<tr><td>${UI.esc(o.karsi_eczane)}</td>
                  <td class="num">${o.alinan_adet ? `${o.alinan_adet} kutu · ${UI.tl(o.borc_degeri)}` : '-'}</td>
                  <td class="num">${o.verilen_adet ? `${o.verilen_adet} kutu · ${UI.tl(o.alacak_degeri)}` : '-'}</td>
                  <td><a href="/api/emanetler/mutabakat?eczane=${encodeURIComponent(o.karsi_eczane)}" download>PDF</a> · <a href="/api/emanetler/mutabakat?format=csv&eczane=${encodeURIComponent(o.karsi_eczane)}" download>Excel</a></td></tr>`
              )
              .join('')
          : '<tr><td colspan="4" class="empty-state">Açık emanet yok</td></tr>';
        document.getElementById('em-tbody').innerHTML = emanetler.length
          ? emanetler
              .map(
                (e) => `<tr>
                  <td>${UI.tarih(e.tarih)}</td>
                  <td>${e.yon === 'alinan' ? '<span class="badge warn">Alınan</span>' : '<span class="badge muted">Verilen</span>'}</td>
                  <td>${UI.esc(e.karsi_eczane)}${e.telefon ? `<br><small>${UI.esc(e.telefon)}</small>` : ''}${e.karsi_gln ? `<br><small>GLN ${UI.esc(e.karsi_gln)} · ${UI.esc(WebDil.t(({ bekliyor: 'Yanıt bekliyor', kabul: 'Kabul kaydedildi', ret: 'Ret kaydedildi' })[e.kabul_durumu]))}</small>` : ''}</td>
                  <td>${UI.esc(e.ilac_adi)}</td>
                  <td class="num">${e.adet}${e.karekod_sayisi && e.durum === 'acik' ? ` · ${e.adet - e.iade_adedi} ${WebDil.t('kutu açık')}` : ''}</td>
                  <td>${e.durum === 'acik' ? '<span class="badge danger">Açık</span>' : `<span class="badge ok">Kapandı</span> <small>${e.kapanis_sekli === 'mahsup' ? 'mahsup' : 'ürün iadesi'}</small>`}</td>
                  <td>${UI.esc(e.notlar || '')}</td>
                  <td class="actions-col">${
                    e.durum === 'acik'
                      ? `<button class="secondary" data-kapat="${e.id}" data-sekil="${e.karekod_sayisi ? 'karekod' : 'urun_iade'}">${e.yon === 'alinan' ? 'Geri verdik' : 'Geri geldi'}</button>
                         <button class="secondary" data-kapat="${e.id}" data-sekil="mahsup">Mahsup</button>
                         ${e.karsi_gln ? `<button class="secondary" data-karsi="${e.id}">${WebDil.t('Karşı taraf yanıtını kaydet')}</button>` : ''}
                         ${emanetIletisi(e)}`
                      : ''
                  }</td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="8" class="empty-state">Kayıt yok</td></tr>';
      };

      window.UrunSecici.kur(container);
      document.getElementById('em-form').addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          const r = await UI.stogaGonder('/api/emanetler', {
            yon: fd.get('yon'),
            karsi_eczane: fd.get('karsi_eczane'),
            telefon: fd.get('telefon') || null,
            ilac_id: Number(fd.get('ilac_id')),
            adet: Number(fd.get('adet')),
            karsi_gln: fd.get('karsi_gln'),
            karekodlar: String(fd.get('karekodlar') || '').split(/\r?\n/).map((k) => k.trim()).filter(Boolean),
            notlar: fd.get('notlar') || null
          });
          if (!r) return;
          if (r.onizleme) return UI.toast('Deneme önizlemesi hazır');
          UI.toast('Emanet kaydedildi, stok güncellendi', 'success');
          for (const u of r.uyarilar || []) UI.toast(u, 'warning');
          e.target.reset();
          yenile();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      container.addEventListener('click', UI.kilitli(async (e) => {
        const karsi = e.target.closest('[data-karsi]');
        if (karsi) {
          const modal = UI.openModal(`<h3>${WebDil.t('Karşı taraf yanıtını kaydet')}</h3>
            <p>${WebDil.t('Yalnızca karşı eczaneden aldığınız yanıtı işaretleyin.')}</p>
            <button type="button" data-yanit="kabul">${WebDil.t('Kabul')}</button>
            <button type="button" class="secondary" data-yanit="ret">${WebDil.t('Ret')}</button>`);
          modal.querySelectorAll('[data-yanit]').forEach((btn) => btn.addEventListener('click', UI.kilitli(async () => {
            try {
              await Api.put(`/api/emanetler/${karsi.dataset.karsi}/kabul`, { durum: btn.dataset.yanit });
              UI.closeModal(modal);
              await yenile();
            } catch (err) { UI.toast(err.message, 'error'); }
          })));
          return;
        }
        const b = e.target.closest('[data-kapat]');
        if (!b) return;
        if (b.dataset.sekil === 'karekod') {
          const modal = UI.openModal(`<h3>${WebDil.t('İade edilen kutuları okutun')}</h3>
            <form><label>${WebDil.t('Kutu karekodları (her satıra bir kutu)')}<textarea name="kodlar" rows="6" required></textarea></label>
            <button type="submit">${WebDil.t('İadeyi kaydet')}</button></form>`);
          modal.querySelector('form').addEventListener('submit', UI.kilitli(async (ce) => {
            ce.preventDefault();
            try {
              const karekodlar = ce.currentTarget.kodlar.value.split(/\r?\n/).map((k) => k.trim()).filter(Boolean);
              if (!(await UI.stogaGonder(`/api/emanetler/${b.dataset.kapat}/kismi-kapat`, { karekodlar }))) return;
              UI.closeModal(modal);
              await yenile();
            } catch (err) { UI.toast(err.message, 'error'); }
          }));
          return;
        }
        const metin = b.dataset.sekil === 'mahsup' ? 'Emanet mahsup edilerek kapatılsın mı? (stoğa dokunulmaz)' : 'Emanet ürün iadesiyle kapatılsın mı? (stok güncellenir)';
        if (!(await UI.onay(metin))) return;
        try {
          const r = await Api.post(`/api/emanetler/${b.dataset.kapat}/kapat`, { sekil: b.dataset.sekil });
          UI.toast('Emanet kapatıldı', 'success');
          for (const u of r.uyarilar || []) UI.toast(u, 'warning');
          yenile();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      await yenile();
    }
  };

  Views.emanetler = view;
})();
