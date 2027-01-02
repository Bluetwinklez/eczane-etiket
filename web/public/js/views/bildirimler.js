(function () {
  const DURUM_ROZETI = {
    gonderildi: '<span class="badge ok">Gönderildi</span>',
    simule: '<span class="badge muted">Simüle</span>',
    hata: '<span class="badge danger">Hata</span>',
    bekliyor: '<span class="badge warn">Bekliyor</span>'
  };

  const view = {
    // Hiçbir şey gitmediyse ya da bir kısmı gitmediyse başarı bildirimi gösterilmez
    gonderimOzeti(sonuc) {
      const giden = sonuc.gonderildi || 0;
      const gitmeyen = (sonuc.simule || 0) + (sonuc.hata || 0);
      return gitmeyen || !giden
        ? { mesaj: `${giden} mesaj gönderildi, ${gitmeyen} mesaj gönderilmedi`, tur: 'warning' }
        : { mesaj: `${giden} müşteriye gönderildi`, tur: 'success' };
    },

    tekliOzet(durum) {
      if (durum === 'gonderildi') return { mesaj: 'Mesaj gönderildi', tur: 'success' };
      if (durum === 'hata') return { mesaj: 'Mesaj gönderilemedi.', tur: 'error' };
      return { mesaj: 'Mesaj gönderilmedi; yalnızca deneme olarak kaydedildi.', tur: 'warning' };
    },

    async render(container) {
      const segmentler = await Api.get('/api/bildirimler/toplu/segmentler');

      container.innerHTML = `
        <div class="card">
          <h3>Bildirim Geçmişi</h3>
          <table>
            <thead><tr><th>Tarih</th><th>Müşteri</th><th>Kanal</th><th>Mesaj</th><th>Durum</th></tr></thead>
            <tbody id="bildirim-tbody"></tbody>
          </table>
        </div>
        <section class="card">
          <h3>Toplu Mesaj</h3>
          <p class="form-ipucu">Yalnızca müşteri kartında <b>ticari ileti onayı (İYS)</b> işaretli olan ve telefonu/e-postası kayıtlı müşterilere gönderilir. Mesajda {ad} ve {adsoyad} kullanılabilir.</p>
          <form id="toplu-form" class="form-grid">
            <div><label for="toplu-segment">Alıcı Grubu</label><select id="toplu-segment" name="segment">${segmentler.map((s) => `<option value="${s.kod}">${UI.esc(WebDil.t(s.ad))}</option>`).join('')}</select></div>
            <div><label for="toplu-kanal">Kanal</label><select id="toplu-kanal" name="kanal"><option value="sms">SMS</option><option value="email">E-posta</option></select></div>
            <div class="span-2"><label for="toplu-mesaj">Mesaj <span class="form-ipucu" id="toplu-sayac"></span></label><textarea id="toplu-mesaj" name="mesaj" rows="2" placeholder="Merhaba {ad}, dermokozmetik ürünlerde %15 indirim başladı!"></textarea></div>
            <div class="form-actions"><button type="button" class="secondary" id="toplu-onizle">Önizle</button> <button type="submit" class="secondary" id="toplu-gonder" disabled>Gönder</button></div>
          </form>
          <div id="toplu-sonuc"></div>
        </section>
        <section class="card">
          <h3>Müşteriye Hatırlatma Gönder</h3>
          <p class="form-ipucu">
            E-posta gönderimi sunucuda SMTP ayarı (SMTP_HOST/SMTP_USER/SMTP_PASS) tanımlıysa gerçekleşir;
            aksi halde ve SMS kanalında mesaj "simüle" olarak kayda geçer.
          </p>
          <form id="bildirim-form">
            <div class="form-grid">
              <div>
                <label>Müşteri</label>
                ${window.UrunSecici.html({ name: 'musteri_id', musteri: true })}
              </div>
              <div>
                <label for="bildirim-kanal">Kanal</label>
                <select id="bildirim-kanal" name="kanal">
                  <option value="email">E-posta</option>
                  <option value="sms">SMS</option>
                </select>
              </div>
              <div class="span-2"><label for="bildirim-mesaj">Mesaj</label><textarea id="bildirim-mesaj" name="mesaj" rows="2" required placeholder="örn. İlacınız hazır, eczaneden teslim alabilirsiniz."></textarea></div>
              <div class="form-actions"><button type="submit">Gönder</button></div>
            </div>
          </form>
        </section>
      `;

      window.UrunSecici.kur(container);
      const yenile = async () => {
        const rows = await Api.get('/api/bildirimler');
        document.getElementById('bildirim-tbody').innerHTML = rows.length
          ? rows
              .map(
                (b) => `<tr>
                  <td>${UI.tarih(b.tarih)}</td>
                  <td>${UI.esc(b.musteri_adi || '-')}</td>
                  <td>${b.kanal}</td>
                  <td>${UI.esc(b.mesaj)}</td>
                  <td>${DURUM_ROZETI[b.durum] || b.durum}</td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="5" class="empty-state">Bildirim kaydı yok</td></tr>';
      };

      document.getElementById('bildirim-form').addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          const bildirim = await Api.post('/api/bildirimler', {
            musteri_id: Number(fd.get('musteri_id')),
            kanal: fd.get('kanal'),
            mesaj: fd.get('mesaj')
          });
          const ozet = view.tekliOzet(bildirim.durum);
          UI.toast(ozet.mesaj, ozet.tur);
          e.target.reset();
          yenile();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));

      await yenile();

      const tf = document.getElementById('toplu-form');
      const tGonder = document.getElementById('toplu-gonder');
      // Toplu mesaji sunucu yalnizca yonetici ve eczaciya izin verir; kasiyer formu doldurup 403 almasin
      if (typeof CURRENT_USER !== 'undefined' && CURRENT_USER && CURRENT_USER.rol === 'kasiyer') {
        tf.querySelectorAll('select, textarea, button').forEach((el) => (el.disabled = true));
        document.getElementById('toplu-sonuc').innerHTML = '<p class="form-ipucu">Toplu mesajı yalnızca eczacı ya da yönetici gönderebilir.</p>';
      }
      const govde = (onizleme) => ({ segment: tf.segment.value, kanal: tf.kanal.value, mesaj: tf.mesaj.value, onizleme });
      tf.addEventListener('input', () => {
        tGonder.disabled = true;
        const n = tf.mesaj.value.length;
        document.getElementById('toplu-sayac').textContent = tf.kanal.value === 'sms' ? `${n} karakter · ${Math.ceil(n / 153) || 1} SMS` : `${n} karakter`;
      });
      document.getElementById('toplu-onizle').addEventListener('click', UI.kilitli(async () => {
        try {
          const r = await Api.post('/api/bildirimler/toplu', govde(true));
          document.getElementById('toplu-sonuc').innerHTML = `<p><b>${r.alici_sayisi}</b> alıcı${r.ornek_alicilar.length ? ': ' + r.ornek_alicilar.map(UI.esc).join(', ') + (r.alici_sayisi > 5 ? '…' : '') : ''}</p>
            <p class="form-ipucu">Örnek mesaj: “${UI.esc(r.ornek_mesaj)}”</p>`;
          tGonder.disabled = r.alici_sayisi === 0;
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      tf.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        if (!(await UI.onay('Mesaj gruptaki tüm onaylı müşterilere gönderilecek. Emin misiniz?'))) return;
        try {
          const r = await Api.post('/api/bildirimler/toplu', govde(false));
          const ozet = view.gonderimOzeti(r.sonuc);
          UI.toast(ozet.mesaj, ozet.tur);
          view.render(container);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
    }
  };

  Views.bildirimler = view;
})();
