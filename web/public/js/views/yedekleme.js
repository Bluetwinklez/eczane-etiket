/* global SayfaIsleri */
(function () {
  const view = {
    async render(container) {
      container.innerHTML = `
        <div class="card">
          <h3>Veritabanını Dışa Aktar</h3>
          <p style="color:var(--text-muted);font-size:13px">${WebDil.t('Yerel yedek şifrelemesi açıksa .eczam, kapalıysa JSON dosyası indirilir.')}</p>
          <a href="/api/yedekleme/export" download="eczanem-yedek.json"><button type="button">Yedeği İndir</button></a>
        </div>
        <div class="card">
          <h3>Otomatik Günlük Yedekler</h3>
          <p><label><input type="checkbox" id="yedek-belgeler" style="width:auto" disabled> ${WebDil.t('Reçete ve rapor belgelerini yedeğe dahil et')}</label></p>
          <p class="form-ipucu">${WebDil.t('Belgeler dahil edilmezse belge klasörünü ayrıca yedekleyin.')}</p>
          <p class="form-ipucu" id="oto-ayar">Yerel yedek ayarları yükleniyor…</p>
          <button class="secondary" id="oto-simdi">Şimdi Yedek Al</button>
          <table style="margin-top:10px"><thead><tr><th>Dosya</th><th>Tarih</th><th class="num">Boyut</th><th></th></tr></thead><tbody id="oto-liste"></tbody></table>
        </div>
        <div class="card">
          <h3>Bulut Yedeği (OneDrive / Google Drive / Dropbox)</h3>
          <p class="form-ipucu">Günlük yedeğin şifreli bir kopyası bilgisayardaki bulut eşitleme klasörüne yazılır; OneDrive / Google Drive / Dropbox programı onu buluta taşır. Bilgisayar bozulsa bile yedek bulutta kalır. Şifre bu bilgisayarda saklanır, yedeğin içine yazılmaz — <b>şifreyi bir yere not edin</b>, geri yüklerken gerekir.</p>
          <div class="form-grid">
            <div style="grid-column:1/-1"><label for="bu-klasor">Klasör</label><input id="bu-klasor" placeholder="C:\\Users\\Ad\\OneDrive\\Eczam Yedekleri" /><div id="bu-adaylar" style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap"></div></div>
            <div><label for="bu-sifre">Yedek şifresi</label><input id="bu-sifre" type="password" autocomplete="new-password" placeholder="En az 8 karakter" /><small id="bu-sifre-durum" class="form-ipucu"></small></div>
            <div><label for="bu-sakla">Saklanacak yedek</label><input id="bu-sakla" type="number" min="1" max="3650" /></div>
            <div style="align-self:end"><label style="font-weight:400"><input type="checkbox" id="bu-aktif" style="width:auto" /> Bulut yedeği açık</label></div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button id="bu-kaydet">Kaydet</button><button class="secondary" id="bu-simdi">Şimdi yedek al ve buluta yaz</button><span id="bu-son" class="form-ipucu" style="align-self:center;margin:0"></span></div>
          <div id="bu-dosyalar" style="margin-top:8px"></div>
        </div>
        <div class="card">
          <h3>Yedekten Geri Yükle</h3>
          <p style="color:var(--danger);font-size:13px">Dikkat: bu işlem mevcut tüm verinin üzerine yazar ve geri alınamaz.</p>
          <input type="file" id="yedek-dosya" accept=".json,.gz,.eczam,application/json" aria-label="${WebDil.t('Yedek dosyası')}" />
          <input type="password" id="yedek-sifre" placeholder="Şifreli (.eczam) yedekse şifresi" aria-label="${WebDil.t('Yedek şifresi')}" autocomplete="off" style="margin-top:8px;max-width:320px" />
          <button id="yedek-yukle-btn" class="danger" style="margin-top:10px">Yedeği Geri Yükle</button>
          <p id="yedek-yukle-sonuc" role="status" hidden></p>
        </div>
      `;

      const belgeAyari = container.querySelector('#yedek-belgeler');
      Api.get('/api/belgeler/yedek-ayari').then((v) => {
        if (!belgeAyari.isConnected) return;
        belgeAyari.checked = v.dahil;
        belgeAyari.disabled = false;
      }).catch((err) => UI.toast(err.message, 'error'));
      belgeAyari.addEventListener('change', UI.kilitli(async () => {
        belgeAyari.disabled = true;
        try { await Api.put('/api/belgeler/yedek-ayari', { dahil: belgeAyari.checked }); }
        catch (err) { belgeAyari.checked = !belgeAyari.checked; UI.toast(err.message, 'error'); }
        finally { belgeAyari.disabled = false; }
      }));
      const otoAyar = container.querySelector('#oto-ayar');
      Api.get('/api/yedekleme/otomatik/ayar').then((ayar) => {
        const durum = ayar.aktif ? 'Sunucu çalışırken günlük yedek alınır.' : 'Otomatik yedek kapalı. Elle yedek alabilirsiniz.';
        otoAyar.textContent = `${durum} Son ${ayar.sakla} yedek ${ayar.klasor} klasöründe saklanır. Ortam ayarlarını değiştirdikten sonra sunucuyu yeniden başlatın.`;
      }).catch(() => { otoAyar.textContent = 'Yerel yedek ayarları okunamadı.'; });
      const otoYenile = async () => {
        const liste = await Api.get('/api/yedekleme/otomatik');
        const hedef = container.querySelector('#oto-liste');
        hedef.innerHTML = liste.length
          ? liste
              .map(
                (y) => `<tr><td>${UI.esc(y.dosya)}</td><td>${UI.tarih(y.tarih)}</td><td class="num">${(y.boyut / 1024).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} KB</td>
                  <td class="actions-col"><a href="/api/yedekleme/otomatik/${encodeURIComponent(y.dosya)}" download><button class="secondary" type="button">İndir</button></a></td></tr>`
              )
              .join('')
          : '<tr><td colspan="4" class="empty-state">Henüz otomatik yedek yok</td></tr>';
      };
      container.querySelector('#oto-simdi').addEventListener('click', UI.kilitli(async () => {
        try {
          await SayfaIsleri.izle(container, async () => {
            const r = await Api.post('/api/yedekleme/otomatik/simdi', {});
            UI.toast(`Yedek alındı: ${r.dosya}`, 'success');
            await otoYenile();
          });
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      otoYenile();

      const yukleBtn = container.querySelector('#yedek-yukle-btn');
      const sonuc = container.querySelector('#yedek-yukle-sonuc');
      yukleBtn.addEventListener('click', async () => {
        const dosyaInput = container.querySelector('#yedek-dosya');
        const dosya = dosyaInput.files[0];
        if (!dosya) {
          UI.toast('Lütfen bir yedek dosyası seçin', 'error');
          return;
        }
        // Sunucu sınırı (import-dosya): büyük dosya boşuna gönderilmez
        if (dosya.size > 300 * 1024 * 1024) {
          sonuc.textContent = WebDil.t('Bu yedek 300 MB’tan büyük, ekrandan geri yüklenemiyor. Eski bilgisayar çalışıyorsa Yedekleme ekranında “Reçete ve rapor belgelerini yedeğe dahil et” seçeneğini kapatıp yeni bir yedek alın. Belgeler o yedekte olmaz; eski bilgisayardaki web\\data klasörünü saklayın.');
          sonuc.hidden = false;
          return;
        }
        if (!(await UI.onay('Mevcut tüm veri yedekteki veriyle değiştirilecek. Önce yedek kontrol edilir ve mevcut verinin güvenlik yedeği alınır. Devam edilsin mi?', { onayMetni: 'Geri yükle', tehlikeli: true }))) return;

        yukleBtn.disabled = true;
        sonuc.hidden = true;
        try {
          await SayfaIsleri.izle(container, async () => {
            const sifre = container.querySelector('#yedek-sifre');
            const yanit = await fetch('/api/yedekleme/import-dosya', {
              method: 'POST',
              headers: { 'Content-Type': 'application/octet-stream', ...(sifre.value ? { 'X-Yedek-Sifre': encodeURIComponent(sifre.value) } : {}) },
              body: dosya
            });
            const v = await yanit.json();
            if (!yanit.ok) throw new Error(v.error || 'Geri yüklenemedi');
            sonuc.textContent = `Yedek geri yüklendi (${v.satir_sayisi} kayıt). Önceki veri güvenlik yedeğinde: ${v.guvenlik_yedegi}`;
            sonuc.hidden = false;
            sifre.value = '';
            dosyaInput.value = '';
            UI.toast(sonuc.textContent, 'success');
          });
        } catch (err) {
          UI.toast(err.message || 'Dosya okunamadı', 'error');
        } finally {
          yukleBtn.disabled = false;
        }
      });

      const buluCiz = async () => {
        const b = await Api.get('/api/yedekleme/bulut');
        if (!container.isConnected) return;
        container.querySelector('#bu-klasor').value = b.klasor || '';
        container.querySelector('#bu-sakla').value = b.sakla || 30;
        container.querySelector('#bu-aktif').checked = b.aktif;
        container.querySelector('#bu-sifre-durum').textContent = b.sifre_var ? 'Şifre kayıtlı (değiştirmek için yenisini yazın)' : 'Şifre yok: yedek şifresiz (gzip) yazılır';
        container.querySelector('#bu-adaylar').innerHTML = b.adaylar.length
          ? `<span class="form-ipucu" style="margin:0">Bulunan klasörler:</span>${b.adaylar.map((a) => `<button type="button" class="secondary" data-klasor="${UI.esc(a.yol)}">${UI.esc(a.ad)}</button>`).join('')}`
          : '<span class="form-ipucu" style="margin:0">Bu bilgisayarda OneDrive / Google Drive / Dropbox klasörü bulunamadı; programını kurup klasör yolunu yazın.</span>';
        container.querySelector('#bu-son').textContent = b.son ? `Son: ${UI.tarih(b.son.tarih)} · ${b.son.durum === 'tamam' ? b.son.dosya : 'HATA: ' + b.son.mesaj}` : '';
        container.querySelector('#bu-dosyalar').innerHTML = b.dosyalar.length
          ? `<small class="form-ipucu">Klasördeki yedekler: ${b.dosyalar.map((d) => `${UI.esc(d.dosya)} (${Math.round(d.boyut / 1024).toLocaleString('tr-TR')} KB)`).join(', ')}</small>`
          : '';
      };
      container.querySelector('#bu-adaylar').addEventListener('click', (e) => {
        const k = e.target.closest('[data-klasor]');
        if (k) container.querySelector('#bu-klasor').value = k.dataset.klasor;
      });
      container.querySelector('#bu-kaydet').addEventListener('click', UI.kilitli(async () => {
        try {
          const govde = { klasor: container.querySelector('#bu-klasor').value, sakla: container.querySelector('#bu-sakla').value, aktif: container.querySelector('#bu-aktif').checked };
          const sifre = container.querySelector('#bu-sifre').value;
          if (sifre) govde.sifre = sifre;
          await Api.put('/api/yedekleme/bulut', govde);
          container.querySelector('#bu-sifre').value = '';
          UI.toast('Bulut yedeği ayarı kaydedildi', 'success');
          buluCiz();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      container.querySelector('#bu-simdi').addEventListener('click', UI.kilitli(async () => {
        try {
          const r = await Api.post('/api/yedekleme/otomatik/simdi', {});
          if (!r.bulut) UI.toast('Yerel yedek alındı; bulut yedeği kapalı', 'error');
          else if (r.bulut.durum === 'tamam') UI.toast(`Buluta yazıldı: ${r.bulut.dosya}`, 'success');
          else UI.toast('Bulut kopyası yazılamadı: ' + r.bulut.mesaj, 'error');
          otoYenile();
          buluCiz();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      buluCiz();
    }
  };

  Views.yedekleme = view;
})();
