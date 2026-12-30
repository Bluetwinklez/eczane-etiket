/* global SayfaIsleri */
(function () {
  let liste = [];
  let subeler = [];

  function subeAdi(id) {
    const s = subeler.find((x) => x.id === id);
    return s ? s.ad : '-';
  }

  function formHtml(k) {
    const x = k || {};
    return `
      <h3>${k ? 'Kullanıcı Düzenle' : 'Yeni Kullanıcı'}</h3>
      <form id="kullanici-form">
        <div class="form-grid">
          ${k ? '' : '<div><label for="kul-kullanici-adi">Kullanıcı Adı</label><input id="kul-kullanici-adi" name="kullanici_adi" required /></div>'}
          <div><label for="kul-ad-soyad">Ad Soyad</label><input id="kul-ad-soyad" name="ad_soyad" required value="${UI.esc(x.ad_soyad || '')}" /></div>
          <div>
            <label for="kul-rol">Rol</label>
            <select id="kul-rol" name="rol" required>
              <option value="admin" ${x.rol === 'admin' ? 'selected' : ''}>Admin</option>
              <option value="eczaci" ${x.rol === 'eczaci' ? 'selected' : ''}>Eczacı</option>
              <option value="kasiyer" ${x.rol === 'kasiyer' ? 'selected' : ''}>Kasiyer</option>
            </select>
          </div>
          <div>
            <label for="kul-sube">Şube</label>
            <select id="kul-sube" name="sube_id">
              ${subeler.map((s) => `<option value="${s.id}" ${x.sube_id === s.id ? 'selected' : ''}>${UI.esc(s.ad)}</option>`).join('')}
            </select>
          </div>
          <div><label for="kul-sifre">${k ? 'Yeni Şifre (opsiyonel)' : 'Şifre'}</label><input id="kul-sifre" name="sifre" type="password" ${k ? '' : 'required'} minlength="8" /></div>
        </div>
        ${k ? `<label><input type="checkbox" name="aktif" style="width:auto" ${x.aktif ? 'checked' : ''} /> Aktif</label>` : ''}
        <div class="modal-actions">
          <button type="button" class="secondary" data-action="kapat">Vazgeç</button>
          <button type="submit">Kaydet</button>
        </div>
      </form>
    `;
  }

  function formuBagla(modal, kullanici, onKaydedildi) {
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('#kullanici-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        if (kullanici) {
          await Api.put(`/api/kullanicilar/${kullanici.id}`, {
            ad_soyad: fd.get('ad_soyad'),
            rol: fd.get('rol'),
            sube_id: fd.get('sube_id') || null,
            aktif: e.target.querySelector('[name="aktif"]').checked,
            sifre: fd.get('sifre') || undefined
          });
          UI.toast('Kullanıcı güncellendi', 'success');
        } else {
          await Api.post('/api/kullanicilar', {
            kullanici_adi: fd.get('kullanici_adi'),
            sifre: fd.get('sifre'),
            ad_soyad: fd.get('ad_soyad'),
            rol: fd.get('rol'),
            sube_id: fd.get('sube_id') || null
          });
          UI.toast('Kullanıcı eklendi', 'success');
        }
        UI.closeModal(modal);
        onKaydedildi();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  const view = {
    async render(container, ctx) {
      let ayarlar;
      let doviz;
      [liste, subeler, ayarlar, doviz] = await Promise.all([Api.get('/api/kullanicilar'), Api.get('/api/subeler'), Api.get('/api/ayarlar'), Api.get('/api/ayarlar/doviz-kurlari').catch(() => null)]);

      container.innerHTML = `
        <div class="sayfa-ustu-eylem"><button id="yeni-kullanici-btn">Yeni kullanıcı</button></div>
        <div class="card">
          <table>
            <thead><tr><th>Kullanıcı Adı</th><th>Ad Soyad</th><th>Rol</th><th>Şube</th><th>Durum</th><th></th></tr></thead>
            <tbody>
              ${liste
                .map(
                  (k) => `<tr>
                    <td>${UI.esc(k.kullanici_adi)}</td>
                    <td>${UI.esc(k.ad_soyad)}</td>
                    <td>${k.rol}</td>
                    <td>${UI.esc(subeAdi(k.sube_id))}</td>
                    <td>${k.aktif ? '<span class="badge ok">Aktif</span>' : '<span class="badge muted">Pasif</span>'}</td>
                    <td class="actions-col">
                      <button class="secondary" data-action="duzenle" data-id="${k.id}">Düzenle</button>
                      ${k.id !== ctx.user.id ? `<button class="secondary" data-action="oturumlari-kapat" data-id="${k.id}">Oturumları kapat</button>` : ''}
                      ${k.totp_aktif && k.id !== ctx.user.id ? `<button class="secondary" data-action="iki-adim" data-id="${k.id}" title="Telefonunu kaybeden kullanıcının iki adımlı girişini kapatır">2 adımı sıfırla</button>` : ''}
                      ${k.id !== ctx.user.id ? `<button class="danger" data-action="sil" data-id="${k.id}">Sil</button>` : ''}
                    </td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
        <div class="card">
          <h3>Yetki Ayarları</h3>
          <form id="ayar-form" class="form-grid">
            <div><label for="ayar-kasiyer-indirim">Kasiyerin uygulayabileceği en yüksek indirim (%)</label><input id="ayar-kasiyer-indirim" name="kasiyer_indirim_limiti" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="0" max="100" step="1" value="${ayarlar.kasiyer_indirim_limiti}" /></div>
            <div><label for="ayar-kasiyer-cikis">Kasiyerin bir günde kasadan yazabileceği en çok çıkış (TL)</label><input id="ayar-kasiyer-cikis" name="kasiyer_kasa_cikis_limiti" type="text" inputmode="decimal" data-sayi-alan="2" min="0" max="1000000000" value="${ayarlar.kasiyer_kasa_cikis_limiti}" /></div>
            <div style="align-self:end"><label style="display:flex;gap:8px;align-items:center;font-weight:normal"><input name="kor_kapanis" type="checkbox" style="width:auto" ${ayarlar.kor_kapanis ? 'checked' : ''} /> Kör kasa kapanışı</label></div>
            <div style="align-self:end"><button type="submit">Kaydet</button></div>
          </form>
          <p class="form-ipucu">Kampanya indirimleri bu limitten etkilenmez; limit yalnızca kasada elle girilen sepet indirimine uygulanır.</p>
          <p class="form-ipucu">Kasiyerin aynı gün yazdığı kasa çıkışları toplanır. 0 yazarsanız kasiyer kasadan çıkış yazamaz. Eczacı ve yönetici için sınır yoktur.</p>
          <p class="form-ipucu">Kör kasa kapanışı açıkken kasiyer, kasadaki nakdi saymadan önce sistemin beklediği tutarı ve sonradan farkı görmez; X raporunu açamaz. Fark eczacı ve yöneticiye görünür.</p>
        </div>
      `;

      // Dovizli tahsilat kurlari (kasada nakit odemede doviz secilebilir)
      if (doviz && ctx.user.rol === 'admin') {
        const kart = document.createElement('div');
        kart.className = 'card';
        const ciz = (d) => {
          kart.innerHTML = `<h3>Döviz kurları</h3>
            <form id="doviz-form" class="form-grid">
              ${d.cinsler.map((c) => `<div><label for="doviz-${c}">${c} (1 ${c} = ? TL)</label><input id="doviz-${c}" name="${c}" type="text" inputmode="decimal" data-sayi-alan="4" data-kesin min="0" step="0.0001" value="${d.kurlar[c] ? d.kurlar[c].kur : ''}" placeholder="Kapalı" />${d.kurlar[c] && d.kurlar[c].guncelleme ? `<small class="form-ipucu">${d.kurlar[c].kaynak === 'tcmb' ? 'TCMB' : 'Elle'} · ${UI.tarih(d.kurlar[c].guncelleme)}</small>` : ''}</div>`).join('')}
              <div style="align-self:end;display:flex;gap:6px"><button type="submit">Kaydet</button><button type="button" class="secondary" id="doviz-tcmb">TCMB'den al</button></div>
            </form>
            <p class="form-ipucu">Kur girilen döviz kasada nakit ödemede seçilebilir; para üstü TL verilir. Boş bırakılan döviz kapalıdır. TCMB'den alınan kur efektif alış kurudur.</p>`;
          kart.querySelector('#doviz-form').onsubmit = UI.kilitli(async (e) => {
            e.preventDefault();
            const kurlar = Object.fromEntries(d.cinsler.map((c) => [c, e.target[c].value === '' ? null : Number(e.target[c].value)]));
            try {
              ciz(await Api.put('/api/ayarlar/doviz-kurlari', { kurlar }));
              UI.toast('Döviz kurları kaydedildi', 'success');
            } catch (err) {
              UI.toast(err.message, 'error');
            }
          });
          kart.querySelector('#doviz-tcmb').onclick = UI.kilitli(async () => {
            try {
              ciz(await Api.post('/api/ayarlar/doviz-kurlari/tcmb', {}));
              UI.toast("Kurlar TCMB'den alındı", 'success');
            } catch (err) {
              UI.toast(err.message, 'error');
            }
          });
        };
        ciz(doviz);
        container.appendChild(kart);
      }

      document.getElementById('ayar-form').addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        try {
          await Api.put('/api/ayarlar', { kasiyer_indirim_limiti: e.target.kasiyer_indirim_limiti.value, kasiyer_kasa_cikis_limiti: e.target.kasiyer_kasa_cikis_limiti.value, kor_kapanis: e.target.kor_kapanis.checked });
          UI.toast('Ayarlar kaydedildi', 'success');
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));

      const ustMenu = SayfaIsleri.ustEylem?.(container) || container;
      ustMenu.querySelector('#yeni-kullanici-btn').addEventListener('click', () => {
        const modal = UI.openModal(formHtml(null));
        formuBagla(modal, null, () => rotayiRenderEt());
      });

      container.addEventListener('click', UI.kilitli(async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        if (btn.dataset.action === 'oturumlari-kapat') {
          if (!(await UI.onay('Bu kullanıcının tüm açık oturumları kapatılsın mı?', { onayMetni: 'Oturumları kapat', tehlikeli: true }))) return;
          try {
            const sonuc = await Api.del(`/api/kullanicilar/${btn.dataset.id}/oturumlar`);
            UI.toast(`${sonuc.kapatilan} oturum kapatıldı`, 'success');
          } catch (err) {
            UI.toast(err.message, 'error');
          }
          return;
        }
        if (btn.dataset.action === 'iki-adim') {
          if (!(await UI.onay('Bu kullanıcının iki adımlı girişi sıfırlanıp açık oturumları kapatılsın mı?', { onayMetni: 'İki adımlı girişi sıfırla', tehlikeli: true }))) return;
          try {
            await Api.post(`/api/kullanicilar/${btn.dataset.id}/iki-adim-sifirla`);
            UI.toast('İki adımlı giriş sıfırlandı', 'success');
            rotayiRenderEt();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
          return;
        }
        const id = Number(btn.dataset.id);
        const k = liste.find((x) => x.id === id);

        if (btn.dataset.action === 'duzenle') {
          const modal = UI.openModal(formHtml(k));
          formuBagla(modal, k, () => rotayiRenderEt());
        } else if (btn.dataset.action === 'sil') {
          if (!(await UI.confirmSil(`"${k.ad_soyad}" kullanıcısı silinsin mi?`))) return;
          try {
            await Api.del(`/api/kullanicilar/${id}`);
            UI.toast('Kullanıcı silindi', 'success');
            rotayiRenderEt();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }
      }));
    }
  };

  Views.kullanicilar = view;
})();
