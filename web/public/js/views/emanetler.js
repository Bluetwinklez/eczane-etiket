/* global SayfaIsleri */
(function () {
  // Acik emanet icin karsi eczaneye tek tikla WhatsApp / SMS (hazir metin; eczaci gozden gecirip gonderir)
  function emanetIletisi(e) {
    if (!e.telefon || !window.EczamWA) return '';
    const mesaj = window.EczamWA.SABLONLAR.emanet({ ad: e.karsi_eczane, ilac: e.ilac_adi, adet: e.acik_adet, tarih: e.tarih, yon: e.yon });
    return window.EczamWA.dugme(e.telefon, mesaj) + window.EczamWA.smsDugme(e.telefon, mesaj);
  }

  // Kapatma adımları: tarih, kullanıcı, adet
  function adimlar(e) {
    if (!e.adimlar.length) return '';
    const olay = (a) => a.sekil === 'mahsup' ? '{adet} kutu mahsup edildi' : e.yon === 'alinan' ? '{adet} kutu geri verildi' : '{adet} kutu geri geldi';
    return `<ul class="em-adimlar" aria-label="${WebDil.t('Kapatma geçmişi')}">${e.adimlar.map((a) =>
      `<li><small>${UI.tarih(a.tarih)} · ${UI.esc(a.kullanici || '-')} · ${UI.esc(WebDil.t(olay(a), { adet: a.adet }))}</small></li>`).join('')}</ul>`;
  }

  // Açık kutuların tamamını ya da bir kısmını kapatır: karekodsuz kutular adetle, karekodlular okutularak
  function kapatmaPenceresi(e, sekil, yenile) {
    const mahsup = sekil === 'mahsup';
    const karekodlu = !mahsup && e.acik_karekodlu;
    const modal = UI.openModal(`<h3>${UI.esc(WebDil.t(mahsup ? 'Mahsup edilen kutular' : e.yon === 'alinan' ? 'Geri verilen kutular' : 'Geri gelen kutular'))}</h3>
      <p>${UI.esc(e.karsi_eczane)} · ${UI.esc(e.ilac_adi)} · ${e.acik_adet} ${WebDil.t('kutu açık')}</p>
      <form>
        ${e.acik_karekodsuz ? `<label>${WebDil.t(e.karekod_sayisi ? 'Karekodsuz kutu adedi' : 'Kutu adedi')}
          <input name="adet" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="${karekodlu ? 0 : 1}" max="${e.acik_karekodsuz}" value="${karekodlu ? 0 : e.acik_karekodsuz}" required /></label>` : ''}
        ${karekodlu ? `<label>${WebDil.t('Kutu karekodları (her satıra bir kutu)')}<textarea name="kodlar" rows="6"${e.acik_karekodsuz ? '' : ' required'}></textarea></label>` : ''}
        <p class="form-ipucu">${WebDil.t(mahsup ? 'Mahsupta stoğa dokunulmaz.' : 'Yazdığınız kadar kutu stoğa işlenir; kalanı açık kalır.')}</p>
        <div class="modal-actions">
          ${mahsup && e.acik_karekodlu ? `<button type="button" class="secondary" data-tumu>${WebDil.t('Karekodlular dahil tümünü mahsup et')}</button>` : ''}
          <button type="submit">${WebDil.t(mahsup ? 'Mahsubu kaydet' : 'İadeyi kaydet')}</button>
        </div>
      </form>`);
    const gonder = async (yol, govde) => {
      try {
        const r = await UI.stogaGonder(`/api/emanetler/${e.id}/${yol}`, govde);
        if (!r) return;
        UI.closeModal(modal);
        UI.toast(WebDil.t('Emanet kaydı güncellendi'), 'success');
        for (const u of r.uyarilar || []) UI.toast(u, 'warning');
        await yenile();
      } catch (err) { UI.toast(err.message, 'error'); }
    };
    modal.querySelector('form').addEventListener('submit', UI.kilitli(async (ce) => {
      ce.preventDefault();
      const { adet, kodlar } = ce.target.elements;
      const govde = { sekil };
      if (Number(adet?.value)) govde.adet = Number(adet.value);
      if (kodlar) govde.karekodlar = kodlar.value.split(/\r?\n/).map((k) => k.trim()).filter(Boolean);
      await gonder('kismi-kapat', govde);
    }));
    modal.querySelector('[data-tumu]')?.addEventListener('click', UI.kilitli(() => gonder('kapat', { sekil: 'mahsup' })));
  }

  const view = {
    async render(container) {
      container.innerHTML = `
        <div class="sayfa-ustu-eylem"><button type="button" data-form-ac="em-panel">Yeni Emanet Kaydı</button></div>
        <div class="card">
          <h3>Eczane Bazında Açık Emanetler</h3>
          <table><thead><tr><th>Eczane</th><th class="num">Bizim Borcumuz</th><th class="num">Alacağımız</th><th>Mutabakat</th></tr></thead><tbody id="em-ozet"></tbody></table>
        </div>
        <div class="card">
          <h3>Emanet Defteri</h3>
          <table><thead><tr><th>Tarih</th><th>Yön</th><th>Eczane</th><th>Ürün</th><th class="num">Adet</th><th>Durum</th><th>Not</th><th></th></tr></thead><tbody id="em-tbody"></tbody></table>
        </div>
        <section class="form-panel" id="em-panel" data-baslik="Yeni Emanet Kaydı" hidden>
          <h3 id="em-form-baslik" hidden>Yeni Emanet Kaydı</h3>
          <form id="em-form" class="form-grid" aria-labelledby="em-form-baslik">
            <div class="span-full"><label for="em-yon">Yön</label><select id="em-yon" name="yon"><option value="alinan">Başka eczaneden aldık</option><option value="verilen">Başka eczaneye verdik</option></select></div>
            <div><label for="em-karsi-eczane">Karşı Eczane</label><input id="em-karsi-eczane" name="karsi_eczane" list="em-eczaneler" required /><datalist id="em-eczaneler"></datalist></div>
            <div><label for="em-karsi-gln">${WebDil.t('Karşı eczane GLN')}</label><input id="em-karsi-gln" name="karsi_gln" maxlength="13" inputmode="numeric" /></div>
            <div class="span-full"><label for="em-karekodlar">${WebDil.t('Kutu karekodları (her satıra bir kutu)')}</label><textarea id="em-karekodlar" name="karekodlar" rows="3"></textarea><label class="checkbox-label"><input type="checkbox" name="karekodsuz_kalan" /> ${WebDil.t('Okutulmayan kutular karekodsuz')}</label></div>
            <div><label for="em-telefon">Telefon</label><input id="em-telefon" name="telefon" /></div>
            <div class="span-full"><label>Ürün</label>${window.UrunSecici.html({ name: 'ilac_id' })}</div>
            <div><label for="em-adet">Adet</label><input id="em-adet" name="adet" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" max="1000000" value="1" required /></div>
            <div><label for="em-notlar">Not</label><input id="em-notlar" name="notlar" /></div>
            <div class="form-actions"><button type="submit">Kaydet</button></div>
          </form>
          <details class="yardim"><summary>Nasıl kullanılır?</summary><p class="form-ipucu">Alınan emanet stoğa girer, verilen emanet stoktan düşer. Kapatırken "Geri verdik" / "Geri geldi" seçilirse yazılan adet kadar stok ters işlenir; "Mahsup" (para veya başka ürünle kapandı) seçilirse stoğa dokunulmaz. Kalan kutular açık kalır.</p></details>
        </section>
      `;
      SayfaIsleri.ustEylem?.(container);

      let kayitlar = [];
      const yenile = async () => {
        const { emanetler, eczaneler } = await Api.get('/api/emanetler');
        kayitlar = emanetler;
        document.getElementById('em-eczaneler').innerHTML = [...new Set(emanetler.map((e) => e.karsi_eczane))].map((a) => `<option value="${UI.esc(a)}">`).join('');
        document.getElementById('em-ozet').innerHTML = eczaneler.length
          ? eczaneler
              .map(
                (o) => `<tr><td>${UI.esc(o.karsi_eczane)}</td>
                  <td class="num">${o.alinan_adet ? WebDil.t('{adet} kutu · {tutar}', { adet: o.alinan_adet, tutar: UI.tl(o.borc_degeri) }) : '-'}</td>
                  <td class="num">${o.verilen_adet ? WebDil.t('{adet} kutu · {tutar}', { adet: o.verilen_adet, tutar: UI.tl(o.alacak_degeri) }) : '-'}</td>
                  <td><a href="/api/emanetler/mutabakat?eczane=${encodeURIComponent(o.karsi_eczane)}" download>PDF</a> · <a href="/api/emanetler/mutabakat?format=csv&eczane=${encodeURIComponent(o.karsi_eczane)}" download>Excel</a></td></tr>`
              )
              .join('')
          : `<tr><td colspan="4" class="empty-state">${WebDil.t('Açık emanet yok')}</td></tr>`;
        document.getElementById('em-tbody').innerHTML = emanetler.length
          ? emanetler
              .map(
                (e) => `<tr>
                  <td>${UI.tarih(e.tarih)}</td>
                  <td>${e.yon === 'alinan' ? '<span class="badge warn">Alınan</span>' : '<span class="badge muted">Verilen</span>'}</td>
                  <td>${UI.esc(e.karsi_eczane)}${e.telefon ? `<br><small>${UI.esc(e.telefon)}</small>` : ''}${e.karsi_gln ? `<br><small>GLN ${UI.esc(e.karsi_gln)} · ${UI.esc(WebDil.t(({ bekliyor: 'Yanıt bekliyor', kabul: 'Kabul kaydedildi', ret: 'Ret kaydedildi' })[e.kabul_durumu]))}</small>` : ''}</td>
                  <td>${UI.esc(e.ilac_adi)}</td>
                  <td class="num">${e.adet}${e.durum === 'acik' && (e.karekod_sayisi || e.acik_adet < e.adet) ? ` · ${e.acik_adet} ${WebDil.t('kutu açık')}` : ''}</td>
                  <td>${e.durum === 'acik' ? '<span class="badge danger">Açık</span>' : `<span class="badge ok">Kapandı</span> <small>${WebDil.t(e.kapanis_sekli === 'mahsup' ? 'mahsup' : 'ürün iadesi')}</small>`}${adimlar(e)}</td>
                  <td>${UI.esc(e.notlar || '')}</td>
                  <td class="actions-col">${
                    e.durum === 'acik'
                      ? `<button class="secondary" data-kapat="${e.id}" data-sekil="urun_iade">${e.yon === 'alinan' ? 'Geri verdik' : 'Geri geldi'}</button>
                         <button class="secondary" data-kapat="${e.id}" data-sekil="mahsup">Mahsup</button>
                         ${e.karsi_gln ? `<button class="secondary" data-karsi="${e.id}">${WebDil.t('Karşı taraf yanıtını kaydet')}</button>` : ''}
                         ${emanetIletisi(e)}`
                      : ''
                  }</td>
                </tr>`
              )
              .join('')
          : `<tr><td colspan="8" class="empty-state">${WebDil.t('Kayıt yok')}</td></tr>`;
      };

      window.UrunSecici.kur(container);
      document.getElementById('em-form').addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          const govde = {
            yon: fd.get('yon'),
            karsi_eczane: fd.get('karsi_eczane'),
            telefon: fd.get('telefon') || null,
            ilac_id: Number(fd.get('ilac_id')),
            adet: Number(fd.get('adet')),
            karsi_gln: fd.get('karsi_gln'),
            karekodsuz_kalan: fd.has('karekodsuz_kalan'),
            karekodlar: String(fd.get('karekodlar') || '').split(/\r?\n/).map((k) => k.trim()).filter(Boolean),
            notlar: fd.get('notlar') || null
          };
          let r;
          try {
            r = await UI.stogaGonder('/api/emanetler', govde);
          } catch (err) {
            if (err.data?.kod !== 'miadi_gecmis') throw err;
            if (!(await UI.onay(`${err.message}. Miadı geçmiş kutular da gönderilsin mi?`))) return;
            r = await UI.stogaGonder('/api/emanetler', { ...govde, miadi_gecmis_dahil: true });
          }
          if (!r) return;
          if (r.onizleme) return UI.toast('Deneme önizlemesi hazır');
          UI.toast('Emanet kaydedildi, stok güncellendi', 'success');
          for (const u of r.uyarilar || []) UI.toast(u, 'warning');
          e.target.reset();
          window.FormPanel?.kapat(e.target);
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
        const kayit = kayitlar.find((x) => x.id === Number(b.dataset.kapat));
        if (!kayit) return;
        if (b.dataset.sekil !== 'mahsup' || kayit.acik_karekodsuz) return kapatmaPenceresi(kayit, b.dataset.sekil, yenile);
        if (!(await UI.onay('Emanet mahsup edilerek kapatılsın mı? (stoğa dokunulmaz)'))) return;
        try {
          await Api.post(`/api/emanetler/${b.dataset.kapat}/kapat`, { sekil: b.dataset.sekil });
          UI.toast('Emanet kapatıldı', 'success');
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
