/* global SayfaIsleri */
(function () {
  const YEREL_API = '/api/veri-tasima/yerel';

  // Eczam'ın kurulu olduğu bilgisayarda klasör gezip tek yedek dosyası seçer (veri taşımadaki klasör listesiyle).
  function sunucuDosyaSecici(container, secilince) {
    const kutu = container.querySelector('#yedek-sunucu');
    const liste = container.querySelector('#yedek-sunucu-liste');
    const yazi = container.querySelector('#yedek-sunucu-secilen');
    const konumlar = [];
    let kokler = null;
    let secilen = null;
    let istek = 0;
    const goster = async () => {
      const sira = ++istek;
      const konum = konumlar.at(-1);
      let girdiler = [];
      let mesaj = '';
      liste.textContent = WebDil.t('Klasör okunuyor…');
      try {
        if (!kokler) {
          const r = await Api.get(`${YEREL_API}/secenekler`);
          if (r.destek) kokler = r.kokler.map((k) => ({ ...k, klasor: true }));
          else mesaj = r.neden;
        }
        girdiler = konum ? (await Api.post(`${YEREL_API}/klasor`, { yol: konum.yol })).girdiler : kokler || [];
      } catch (err) {
        mesaj = err.message;
      }
      if (sira !== istek) return;
      const gorunen = girdiler.filter((g) => g.klasor || /\.(?:json|gz|eczam)$/i.test(g.ad));
      liste.innerHTML = `${konum ? `<button type="button" class="secondary" data-ust>${WebDil.t('Üst klasör')}</button>
        <p style="overflow-wrap:anywhere">${UI.esc(konum.yol)}</p>` : ''}
        ${mesaj ? `<p role="status">${UI.esc(mesaj)}</p>` : gorunen.length ? '' : `<p>${WebDil.t('Bu klasörde alt klasör ya da Eczam yedeği yok.')}</p>`}
        <div style="display:grid;gap:5px;max-height:260px;overflow:auto;margin-top:8px">${gorunen.map((g, i) => `<div><button type="button" class="secondary" data-girdi="${i}" style="white-space:normal;text-align:left;max-width:100%;overflow-wrap:anywhere">${UI.esc(g.ad)}${g.klasor ? ' ›' : ''}</button></div>`).join('')}</div>`;
      liste.querySelector('[data-ust]')?.addEventListener('click', () => {
        konumlar.pop();
        goster();
      });
      liste.querySelectorAll('[data-girdi]').forEach((d) => d.addEventListener('click', () => {
        const g = gorunen[Number(d.dataset.girdi)];
        if (g.klasor) {
          konumlar.push(g);
          goster();
          return;
        }
        secilen = { klasor: konum.yol, dosya: g.ad };
        yazi.textContent = `${WebDil.t('Seçilen yedek:')} ${g.ad}`;
        yazi.hidden = false;
        secilince();
      }));
    };
    kutu.addEventListener('toggle', () => {
      if (kutu.open && !liste.childElementCount) goster();
    });
    return {
      secilen: () => secilen,
      temizle() {
        secilen = null;
        yazi.hidden = true;
      }
    };
  }

  const view = {
    async render(container) {
      container.innerHTML = `
        <div class="card">
          <h3>Veritabanını Dışa Aktar</h3>
          <p style="color:var(--text-muted);font-size:13px">${WebDil.t('Yerel yedek şifrelemesi açıksa .eczam, kapalıysa JSON dosyası indirilir.')} ${WebDil.t('Yedeğe girmeyen belge olursa indirilen dosyanın adında “dosya-eksik” yazar.')}</p>
          <a href="/api/yedekleme/export" download="eczanem-yedek.json"><button type="button">Yedeği İndir</button></a>
        </div>
        <div class="card">
          <h3>Otomatik Günlük Yedekler</h3>
          <p><label><input type="checkbox" id="yedek-belgeler" style="width:auto" disabled> ${WebDil.t('Reçete ve rapor belgelerini yedeğe dahil et')}</label></p>
          <p class="form-ipucu">${WebDil.t('Belgeler dahil edilmezse belge klasörünü ayrıca yedekleyin.')}</p>
          <p class="form-ipucu" id="oto-ayar">Yerel yedek ayarları yükleniyor…</p>
          <p id="oto-eksik" role="status" style="color:var(--danger);font-weight:600" hidden></p>
          <div id="oto-sifre" class="form-ipucu" hidden></div>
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
          <details id="yedek-sunucu" style="margin-top:10px">
            <summary>${WebDil.t('Eczam bilgisayarından seç (büyük yedekler için)')}</summary>
            <p class="form-ipucu">${WebDil.t('Yedeği Eczam’ın kurulu olduğu bilgisayarın kendi diskine kopyalayıp buradan seçin. Dosya boyutu sınırı yoktur; yalnızca tek bir kayıt ya da belge 64 MB’ı aşamaz.')}</p>
            <div id="yedek-sunucu-liste"></div>
          </details>
          <p id="yedek-sunucu-secilen" role="status" style="overflow-wrap:anywhere" hidden></p>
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
        eksigiGoster(ayar.eksik_dosya);
        const durum = ayar.aktif ? 'Sunucu çalışırken günlük yedek alınır.' : 'Otomatik yedek kapalı. Elle yedek alabilirsiniz.';
        const sifreNotu = container.querySelector('#oto-sifre');
        // Şifre yalnızca ayar dosyasında durur; burada istenmez ve gösterilmez.
        sifreNotu.innerHTML = (ayar.sifreli ? ['Yerel yedek şifrelemesi açık'] : ['Yerel yedek şifrelemesi kapalı. Açmak için Eczam’ın kurulu olduğu bilgisayarda web\\.env dosyasına ECZAM_YEDEK_SIFRESI satırını ekleyin (en az 8 karakter) ve programı yeniden başlatın.'])
          .concat('Bu şifreyi güvenli bir yere de yazın: kaybolursa şifreli yedekler bir daha açılamaz.', 'Şifreyi değiştirirseniz eski yedekler eski şifreyle açılır; eski şifreyi de saklayın.')
          .map((m) => `<p>${UI.esc(WebDil.t(m))}</p>`).join('');
        sifreNotu.hidden = false;
        otoAyar.textContent = `${durum} Son ${ayar.sakla} yedek ${ayar.klasor} klasöründe saklanır. Ortam ayarlarını değiştirdikten sonra sunucuyu yeniden başlatın.`;
      }).catch(() => { otoAyar.textContent = 'Yerel yedek ayarları okunamadı.'; });
      const eksigiGoster = (eksik) => {
        const yer = container.querySelector('#oto-eksik');
        yer.textContent = UI.yedekEksigi(eksik);
        yer.hidden = !eksik;
      };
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
            eksigiGoster(r.eksik);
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
      const dosyaInput = container.querySelector('#yedek-dosya');
      const sunucudan = sunucuDosyaSecici(container, () => { dosyaInput.value = ''; });
      dosyaInput.addEventListener('change', () => sunucudan.temizle());
      yukleBtn.addEventListener('click', async () => {
        const dosya = dosyaInput.files[0];
        const secilen = sunucudan.secilen();
        if (!dosya && !secilen) {
          UI.toast('Lütfen bir yedek dosyası seçin', 'error');
          return;
        }
        // Sunucu sınırı (import-dosya): büyük dosya boşuna gönderilmez
        if (dosya?.size > 300 * 1024 * 1024) {
          sonuc.textContent = WebDil.t('Bu yedek 300 MB’tan büyük, tarayıcıdan gönderilemez. Dosyayı Eczam’ın kurulu olduğu bilgisayara kopyalayın ve “Eczam bilgisayarından seç” bölümünden geri yükleyin. Geri yükleme bitene kadar eski bilgisayardaki web\\data klasörünü saklayın.');
          sonuc.hidden = false;
          return;
        }
        if (!(await UI.onay('Mevcut tüm veri yedekteki veriyle değiştirilecek. Önce yedek kontrol edilir ve mevcut verinin güvenlik yedeği alınır. Devam edilsin mi?', { onayMetni: 'Geri yükle', tehlikeli: true }))) return;

        yukleBtn.disabled = true;
        sonuc.hidden = !secilen;
        if (secilen) sonuc.textContent = WebDil.t('Yedek kontrol ediliyor; büyük dosyada birkaç dakika sürebilir. Bu sırada satışa devam edebilirsiniz. Son adımda program kısa süre yanıt vermez.');
        try {
          await SayfaIsleri.izle(container, async () => {
            const sifre = container.querySelector('#yedek-sifre');
            const yanit = await fetch(secilen ? '/api/yedekleme/import-sunucu' : '/api/yedekleme/import-dosya', {
              method: 'POST',
              headers: { 'Content-Type': secilen ? 'application/json' : 'application/octet-stream', ...(sifre.value ? { 'X-Yedek-Sifre': encodeURIComponent(sifre.value) } : {}) },
              body: secilen ? JSON.stringify(secilen) : dosya
            });
            const v = await yanit.json();
            if (!yanit.ok) throw new Error(v.error || 'Geri yüklenemedi');
            sunucudan.temizle();
            sonuc.textContent = `Yedek geri yüklendi (${v.satir_sayisi} kayıt). Önceki veri güvenlik yedeğinde: ${v.guvenlik_yedegi}` +
              (v.eksik_dosya ? ' ' + UI.yedekEksigi(v.eksik_dosya, 'Bu yedekte {n} dosya zaten eksikti: {belge} reçete/rapor belgesi, {fatura} fatura aslı.') : '');
            sonuc.hidden = false;
            sifre.value = '';
            dosyaInput.value = '';
            UI.toast(sonuc.textContent, 'success');
          });
        } catch (err) {
          if (secilen) sonuc.textContent = err.message;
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
        container.querySelector('#bu-son').textContent = b.son ? `Son: ${UI.tarih(b.son.tarih)} · ${b.son.durum === 'tamam' ? b.son.dosya : 'HATA: ' + b.son.mesaj}${b.son.eksik ? ' · ' + UI.yedekEksikleri({ bulut_eksik_dosya: b.son.eksik })[0] : ''}` : '';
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
          eksigiGoster(r.eksik);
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
