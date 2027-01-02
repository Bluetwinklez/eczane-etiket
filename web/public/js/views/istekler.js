/* global SayfaIsleri */
(function () {
  const DURUM = {
    bekliyor: '<span class="badge warn">Bekliyor</span>',
    haber_verildi: '<span class="badge muted">Haber verildi</span>',
    teslim_edildi: '<span class="badge ok">Teslim edildi</span>',
    iptal: '<span class="badge muted">İptal</span>'
  };

  const view = {
    async render(container, ctx) {
      const hastaYetkisi = ['admin', 'eczaci'].includes(ctx.user.rol);
      container.innerHTML = `
        <div class="sayfa-ustu-eylem"><button type="button" data-form-ac="ist-panel">Yeni istek / eksik kaydı</button></div>
        <div class="toolbar">
          <select id="ist-filtre" aria-label="${WebDil.t('İstek durumu filtresi')}">
            <option value="acik" selected>Açık istekler</option>
            <option value="teslim_edildi">Teslim edilenler</option>
            <option value="iptal">İptal edilenler</option>
            <option value="">Tümü</option>
          </select>
          <span class="form-ipucu" id="ist-ozet"></span>
        </div>
        <div class="card">
          <table>
            <thead><tr><th>Tarih</th><th>Müşteri</th><th>Ürün</th><th class="num">Adet</th><th>Stok</th><th>Durum</th><th>Not</th><th></th></tr></thead>
            <tbody id="ist-tbody"></tbody>
          </table>
        </div>
        ${hastaYetkisi ? '<details class="yardim"><summary>Hasta istek bağlantısı</summary><section id="ist-hasta-baglanti"></section></details>' : ''}
        <section class="form-panel" id="ist-panel" data-baslik="Yeni istek / eksik kaydı" hidden>
          <form id="ist-form" class="form-grid">
            <div class="span-full"><label>Kayıtlı Müşteri</label>${window.UrunSecici.html({ name: 'musteri_id', musteri: true, gerekli: false })}</div>
            <div class="ist-kayitsiz"><label for="ist-musteri-adi">Müşteri Adı</label><input id="ist-musteri-adi" name="musteri_adi" /></div>
            <div class="ist-kayitsiz"><label for="ist-telefon">Telefon</label><input id="ist-telefon" name="telefon" /></div>
            <div class="span-full"><label>Ürün (katalogdan)</label>${window.UrunSecici.html({ name: 'ilac_id', gerekli: false })}</div>
            <div class="span-full"><label for="ist-urun-adi">veya Ürün Adı</label><input id="ist-urun-adi" name="urun_adi" placeholder="Katalogda yoksa yazın" /></div>
            <div><label for="ist-adet">Adet</label><input id="ist-adet" name="adet" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" value="1" /></div>
            <div class="span-full"><label for="ist-notlar">Not</label><input id="ist-notlar" name="notlar" /></div>
            <div class="form-actions"><button type="submit">Kaydet</button></div>
          </form>
        </section>
      `;
      SayfaIsleri.ustEylem?.(container);

      window.UrunSecici.kur(container);

      const hastaKarti = container.querySelector('#ist-hasta-baglanti');
      const hastaBaglantiCiz = (baglanti) => {
        const url = new URL('/hasta-istek.html', location.origin);
        url.hash = baglanti || '';
        hastaKarti.innerHTML = `<div class="toolbar">
            ${baglanti ? `<a href="${UI.esc(url.href)}" target="_blank" rel="noopener noreferrer">Hasta sayfasını aç</a>
              <button type="button" class="secondary" data-hasta-baglanti="kopyala">Bağlantıyı kopyala</button>
              <button type="button" class="secondary" data-hasta-baglanti="yenile">Bağlantıyı yenile</button>
              <button type="button" class="danger" data-hasta-baglanti="kapat">Bağlantıyı kapat</button>`
              : '<button class="secondary" type="button" data-hasta-baglanti="ac">Bağlantı oluştur</button>'}
          </div>`;
        hastaKarti.querySelectorAll('[data-hasta-baglanti]').forEach((dugme) => {
          dugme.addEventListener('click', UI.kilitli(async () => {
            try {
              const eylem = dugme.dataset.hastaBaglanti;
              if (eylem === 'kopyala') {
                if (navigator.clipboard) await navigator.clipboard.writeText(url.href);
                else await UI.sor('Hasta istek bağlantısı', { varsayilan: url.href });
                return;
              }
              if (eylem === 'yenile' || eylem === 'kapat') {
                if (!(await UI.onay('Paylaşılan mevcut bağlantı kapanacak. Devam edilsin mi?', { onayMetni: 'Bağlantıyı kapat', tehlikeli: true }))) return;
              }
              const yol = '/api/istekler/hasta-baglantisi';
              if (eylem === 'kapat') {
                await Api.del(yol);
                hastaBaglantiCiz(null);
              } else {
                const sonuc = await Api.post(yol);
                hastaBaglantiCiz(sonuc.baglanti);
              }
            } catch (err) {
              UI.toast(err.message, 'error');
            }
          }));
        });
      };
      if (hastaKarti) {
        const durum = await Api.get('/api/istekler/hasta-baglantisi');
        hastaBaglantiCiz(durum.baglanti);
      }

      const form = document.getElementById('ist-form');
      const kayitsizGuncelle = () => form.querySelectorAll('.ist-kayitsiz').forEach((el) => (el.hidden = Boolean(form.musteri_id.value)));
      form.musteri_id.addEventListener('change', kayitsizGuncelle);
      kayitsizGuncelle();

      const yenile = async () => {
        const liste = await Api.get('/api/istekler?durum=' + document.getElementById('ist-filtre').value);
        const gelen = liste.filter((i) => i.stokta_var).length;
        document.getElementById('ist-ozet').innerHTML = gelen ? `<b style="color:var(--success)">${gelen} istenen ürün stokta — müşteriye haber verin</b>` : '';
        document.getElementById('ist-tbody').innerHTML = liste.length
          ? liste
              .map(
                (i) => `<tr${i.stokta_var ? ' style="background:var(--accent-mint-bg)"' : ''}>
                  <td>${UI.tarih(i.tarih)}</td>
                  <td>${UI.esc(i.musteri_adi || '-')}${i.telefon ? `<br><small>${UI.esc(i.telefon)}</small>` : ''}</td>
                  <td>${UI.esc(i.urun_adi)} ${i.kaynak === 'hasta' ? '<span class="badge muted">Hastadan</span>' : ''}</td>
                  <td class="num">${i.adet}</td>
                  <td>${i.ilac_id ? (i.stokta_var ? `<span class="badge ok">Stokta (${i.stok})</span>` : `<span class="badge muted">${i.stok}</span>`) : '<span class="badge muted">Katalogda yok</span>'}</td>
                  <td>${i.hasta_onay_zamani && i.durum === 'bekliyor' ? '<span class="badge ok">Ürün hazır</span>' : DURUM[i.durum]}</td>
                  <td>${UI.esc(i.notlar || '')}</td>
                  <td class="actions-col">${
                    ['bekliyor', 'haber_verildi'].includes(i.durum)
                      ? `${i.kaynak === 'hasta' && !i.hasta_onay_zamani && hastaYetkisi ? `<button class="secondary" type="button" data-hasta-onay="${i.id}">Ürünü hazır işaretle</button>` : ''}
                         ${(i.kaynak === 'hasta' ? i.hasta_onay_zamani : i.stokta_var) ? EczamWA.dugme(i.telefon, EczamWA.SABLONLAR.urunGeldi({ ad: i.musteri_adi || '' })) : ''}
                         ${i.musteri_id ? `<button class="secondary" data-haber="${i.id}">SMS ile haber ver</button>` : ''}
                         ${i.durum === 'bekliyor' && !i.musteri_id && (i.kaynak !== 'hasta' || i.hasta_onay_zamani) ? `<button class="secondary" data-durum="haber_verildi" data-id="${i.id}">${i.kaynak === 'hasta' ? 'Haber verildi' : 'Arandı'}</button>` : ''}
                         ${i.kaynak !== 'hasta' || i.hasta_onay_zamani ? `<button class="secondary" data-durum="teslim_edildi" data-id="${i.id}">Teslim edildi</button>` : ''}
                         <button class="danger" data-durum="iptal" data-id="${i.id}">İptal</button>`
                      : ''
                  }</td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="8" class="empty-state">Kayıt yok</td></tr>';
      };

      form.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        try {
          await Api.post('/api/istekler', {
            musteri_id: Number(fd.get('musteri_id')) || null,
            musteri_adi: fd.get('musteri_adi') || null,
            telefon: fd.get('telefon') || null,
            ilac_id: Number(fd.get('ilac_id')) || null,
            urun_adi: fd.get('urun_adi') || null,
            adet: Number(fd.get('adet')) || 1,
            notlar: fd.get('notlar') || null
          });
          UI.toast('İstek kaydedildi', 'success');
          form.reset();
          window.FormPanel?.kapat(form);
          kayitsizGuncelle();
          yenile();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      document.getElementById('ist-filtre').addEventListener('change', yenile);
      container.addEventListener('click', UI.kilitli(async (e) => {
        const haber = e.target.closest('[data-haber]');
        const durum = e.target.closest('[data-durum]');
        const hastaOnay = e.target.closest('[data-hasta-onay]');
        try {
          if (hastaOnay) {
            await Api.post(`/api/istekler/${hastaOnay.dataset.hastaOnay}/hasta-onayla`);
            await yenile();
          } else if (haber) {
            const r = await Api.post(`/api/istekler/${haber.dataset.haber}/haber-ver`, { kanal: 'sms' });
            const s = r.bildirim.durum;
            UI.toast(s === 'gonderildi' ? 'Müşteriye haber verildi' : s === 'hata' ? 'Mesaj gönderilemedi.' : 'Mesaj gönderilmedi; yalnızca deneme olarak kaydedildi.', s === 'gonderildi' ? 'success' : s === 'hata' ? 'error' : 'warning');
            yenile();
          } else if (durum) {
            await Api.put(`/api/istekler/${durum.dataset.id}/durum`, { durum: durum.dataset.durum });
            yenile();
          }
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      await yenile();
    }
  };

  Views.istekler = view;
})();
