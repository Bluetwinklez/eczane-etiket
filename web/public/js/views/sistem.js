/* global SayfaIsleri */
// Sistem durumu (yonetici): surum, calisma suresi, veritabani boyutu, tablo kayit
// sayilari, son otomatik yedek ve aktif oturumlar.
(function () {
  function boyutYaz(bayt) {
    if (bayt >= 1024 * 1024) return (bayt / 1024 / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' MB';
    return Math.round(bayt / 1024).toLocaleString('tr-TR') + ' KB';
  }
  function sureYaz(sn) {
    const g = Math.floor(sn / 86400);
    const s = Math.floor((sn % 86400) / 3600);
    const d = Math.floor((sn % 3600) / 60);
    return [g && `${g} gün`, s && `${s} sa`, `${d} dk`].filter(Boolean).join(' ');
  }

  // Yapay zeka (Eczam Asistan) baglantisi: yonetici Anthropic API anahtarini buraya bir kez yapistirir
  async function aiKartiCiz() {
    const kart = document.getElementById('ai-kart');
    if (!kart) return;
    let b;
    try {
      b = await Api.get('/api/asistan/baglanti');
    } catch {
      return; // yonetici degilse kart gosterilmez
    }
    kart.hidden = false;
    const AD = { anthropic: 'Anthropic (Claude)', openai: 'OpenAI (ChatGPT)' };
    const rozet = b.bagli ? `<span class="badge ok">Bağlı · ${AD[b.saglayici] || ''}</span>` : '<span class="badge muted">Bağlı değil</span>';
    const kaynak = b.kaynak === 'ortam' ? ' · sunucu ortam değişkeninden' : b.kaynak === 'panel' ? ' · bu panelden girildi' : '';
    const secili = b.saglayici || 'anthropic';
    const ADIMLAR = {
      anthropic: `<li><a href="https://console.anthropic.com" target="_blank" rel="noopener">console.anthropic.com</a> adresinde hesap açın (claude.ai hesabından ayrıdır).</li>
        <li><b>Billing</b> bölümünden kredi yükleyin. Kullandıkça ödenir. Claude <b>Max</b> veya <b>Team</b> aboneliğinizin aylık API kredisini claude.ai → Ayarlar → Faturalandırma'dan bu hesaba bağlayabilirsiniz; <b>Pro</b> aboneliği kullanılamaz.</li>
        <li><b>Settings → API Keys → Create Key</b> ile anahtar oluşturup kopyalayın.</li>`,
      openai: `<li><a href="https://platform.openai.com" target="_blank" rel="noopener">platform.openai.com</a> adresinde hesap açın. ChatGPT Plus/Pro üyeliği API'yi <b>kapsamaz</b>; bu ayrı ve kullandıkça ödenen bir hesaptır.</li>
        <li><b>Billing</b> bölümünden kredi yükleyin.</li>
        <li><b>API keys → Create new secret key</b> ile anahtar oluşturup kopyalayın. Model alanını boş bırakırsanız hesabınızdaki uygun GPT modeli otomatik seçilir.</li>`
    };
    kart.innerHTML = `
      <h3>Yapay Zeka Bağlantısı (Eczam Asistan) ${rozet}</h3>
      ${b.bagli ? `<p class="form-ipucu">Anahtar: <code>${UI.esc(b.iz || '')}</code>${b.model ? ` · model: <code>${UI.esc(b.model)}</code>` : ''}${kaynak}. Anahtarın kendisi hiçbir ekranda gösterilmez; yedeklere ve buluta gitmez.</p>` : ''}
      ${
        b.degistirilebilir
          ? `<div class="form-grid">
              <div><label>Sağlayıcı</label><select id="ai-saglayici">
                <option value="anthropic" ${secili === 'anthropic' ? 'selected' : ''}>Anthropic (Claude)</option>
                <option value="openai" ${secili === 'openai' ? 'selected' : ''}>OpenAI (ChatGPT)</option></select></div>
              <div id="ai-model-alan" ${secili === 'openai' ? '' : 'hidden'}><label>Model (isteğe bağlı)</label><input id="ai-model" placeholder="otomatik" value="${UI.esc(b.saglayici === 'openai' && b.model ? b.model : '')}" /></div>
              <div style="grid-column:1/-1"><label>API anahtarı</label>
                <input id="ai-anahtar" type="password" autocomplete="off" spellcheck="false" placeholder="${secili === 'openai' ? 'sk-proj-...' : 'sk-ant-...'}" /></div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
              <button id="ai-bagla">${b.bagli ? 'Anahtarı değiştir' : 'Bağla'}</button>
              ${b.bagli ? '<button class="secondary" id="ai-kaldir">Bağlantıyı kaldır</button>' : ''}
            </div>
            <details style="margin-top:12px" ${b.bagli ? '' : 'open'}><summary><b>Anahtar nasıl alınır?</b></summary>
              <ol class="form-ipucu" id="ai-adimlar" style="margin:8px 0 0 18px;padding:0;line-height:1.6">${ADIMLAR[secili]}
                <li>Anahtarı yukarıya yapıştırıp <b>Bağla</b>'ya basın. Anahtar önce sağlayıcıya doğrulatılır, sonra yalnızca bu sunucuda saklanır.</li></ol></details>`
          : ''
      }
      ${b.bagli ? '<div id="ai-toplu" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)"></div>' : ''}
      <p class="form-ipucu" style="margin-top:10px">Asistan çalışanların sorularını ve yanıt için gereken stok/satış özetlerini seçilen sağlayıcıya gönderir; müşteri/hasta kişisel verisi gönderilmez. Kasiyerler kâr ve maliyet rakamlarını göremez.</p>`;
    if (b.bagli) {
      const kutu = kart.querySelector('#ai-toplu');
      const container = kart.closest('main');
      const d = await topluDurumuAl(kutu);
      if (d) {
        topluCiz(container, kutu, d);
        if (d.calisiyor) SayfaIsleri.izle(container, () => topluSonucuBekle(container, kutu));
      }
    }
    const saglayiciSec = document.getElementById('ai-saglayici');
    if (saglayiciSec)
      saglayiciSec.addEventListener('change', () => {
        const v = saglayiciSec.value;
        document.getElementById('ai-model-alan').hidden = v !== 'openai';
        document.getElementById('ai-anahtar').placeholder = v === 'openai' ? 'sk-proj-...' : 'sk-ant-...';
        document.getElementById('ai-adimlar').innerHTML = ADIMLAR[v] + '<li>Anahtarı yukarıya yapıştırıp <b>Bağla</b>\'ya basın. Anahtar önce sağlayıcıya doğrulatılır, sonra yalnızca bu sunucuda saklanır.</li>';
      });
    const bagla = document.getElementById('ai-bagla');
    if (bagla)
      bagla.addEventListener('click', async () => {
        const anahtar = document.getElementById('ai-anahtar').value.trim();
        if (!anahtar) return UI.toast('Önce anahtarı yapıştırın', 'error');
        bagla.disabled = true;
        bagla.textContent = 'Doğrulanıyor…';
        try {
          await Api.put('/api/asistan/baglanti', { anahtar, saglayici: document.getElementById('ai-saglayici').value, model: document.getElementById('ai-model').value.trim() });
          UI.toast('Yapay zeka bağlandı. Eczam Asistan artık kullanılabilir.', 'success');
          aiKartiCiz();
        } catch (err) {
          UI.toast(err.message, 'error');
          bagla.disabled = false;
          bagla.textContent = b.bagli ? 'Anahtarı değiştir' : 'Bağla';
        }
      });
    const kaldir = document.getElementById('ai-kaldir');
    if (kaldir)
      kaldir.addEventListener('click', async () => {
        if (!(await UI.confirmSil('Yapay zeka bağlantısı kaldırılsın mı? Eczam Asistan kapanır.'))) return;
        try {
          await Api.del('/api/asistan/baglanti');
          UI.toast('Bağlantı kaldırıldı', 'success');
          aiKartiCiz();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
  }

  async function saklamaKartiCiz(kart) {
    async function yenile() {
      const veri = await Api.get('/api/musteriler/kvkk/saklama');
      kart.innerHTML = `<h3>Kişisel veri saklama süresi</h3>
        <form data-saklama-form class="toolbar">
          <label>Son işlemden sonra (yıl) <input type="number" min="0" max="100" step="1" name="yil" required value="${veri.yil}" style="width:100px" /></label>
          <button type="submit">Süreyi kaydet</button>
        </form>
        <p class="form-ipucu">0, süreye göre listelemeyi kapatır. Süresi dolan kartlar kendiliğinden değiştirilmez.</p>
        <ul>${veri.satirlar.map((m) => `<li><label><input type="checkbox" style="width:auto" data-saklama-id="${m.id}" /> ${UI.esc(m.ad_soyad)} · ${UI.esc(m.son_islem)}</label></li>`).join('')}</ul>
        ${veri.devam ? '<p class="form-ipucu">İlk 100 kayıt gösteriliyor.</p>' : ''}
        ${veri.satirlar.length ? '<button type="button" data-saklama-anonim class="danger">Seçilenleri anonimleştir</button>' : '<p>Listelenecek kayıt yok.</p>'}`;
      kart.querySelector('[data-saklama-form]').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await Api.put('/api/musteriler/kvkk/saklama', { yil: Number(e.target.elements.yil.value) });
          UI.toast('Saklama süresi kaydedildi', 'success');
          await yenile();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
      kart.querySelector('[data-saklama-anonim]')?.addEventListener('click', async () => {
        const idler = [...kart.querySelectorAll('[data-saklama-id]:checked')].map((x) => Number(x.dataset.saklamaId));
        if (!idler.length) return UI.toast('En az bir kayıt seçin.', 'error');
        if (!(await UI.confirmSil(`${idler.length} müşteri kartı anonimleştirilsin mi?`))) return;
        try {
          const sonuc = await Api.post('/api/musteriler/kvkk/saklama/anonimlestir', { idler });
          UI.toast(`${sonuc.anonimlestirilen} kart anonimleştirildi`, 'success');
          await yenile();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
    }
    await yenile();
  }

  async function faturaKlasoruKarti(kart) {
    const ayar = await Api.get('/api/faturalar/klasor');
    if (!kart.isConnected) return;
    kart.innerHTML = `<h3>Gelen e-Fatura klasörü</h3>
      <form data-fatura-klasor class="toolbar">
        <label>Sunucudaki klasör <input name="yol" value="${UI.esc(ayar.yol)}" placeholder="Klasörün tam yolu" /></label>
        <button type="submit">Kaydet</button>
        ${ayar.aktif ? '<button type="button" class="secondary" data-klasor-tara>Şimdi tara</button>' : ''}
      </form>
      <p class="form-ipucu">XML ve ZIP dosyaları her dakika taranır. Boş bırakırsanız bu ayar kapanır.</p>
      ${ayar.son ? `<p>Son tarama ${UI.tarih(ayar.son.tarih)} · ${ayar.son.alinan} alındı, ${ayar.son.tekrar} tekrar, ${ayar.son.hatali} hatalı, ${ayar.son.bekleyen} bekliyor.</p>` : ''}
      ${ayar.son?.hata ? `<p class="form-ipucu">${UI.esc(ayar.son.hata)}</p>` : ''}`;
    kart.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await Api.put('/api/faturalar/klasor', { yol: e.target.elements.yol.value });
        UI.toast('Fatura klasörü ayarı kaydedildi', 'success');
        await faturaKlasoruKarti(kart);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });
    kart.querySelector('[data-klasor-tara]')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const sonuc = await Api.post('/api/faturalar/klasor/tara');
        UI.toast(sonuc.hata || 'Fatura klasörü tarandı', sonuc.hata ? 'error' : 'success');
        await faturaKlasoruKarti(kart);
      } catch (err) {
        UI.toast(err.message, 'error');
        e.target.disabled = false;
      }
    });
  }

  // Yedek sagligi: son yedegin yasi, dosyanin okunabilirligi, bulut kopyasi, disk alani
  async function yedekSaglikCiz() {
    const kart = document.getElementById('yedek-saglik');
    if (!kart) return;
    let y;
    try {
      y = await Api.get('/api/sistem/yedek-saglik');
    } catch {
      kart.hidden = true;
      return;
    }
    const R = { iyi: ['ok', 'Sağlıklı'], uyari: ['warn', 'Dikkat'], kritik: ['danger', 'Sorun var'] }[y.durum];
    const satir = (ok, metin) => `<li>${ok === true ? '✅' : ok === false ? '❌' : '⚠️'} ${metin}</li>`;
    const test = y.son_geri_yukleme_testi;
    const gun = test ? Math.max(0, Math.floor((Date.now() - Date.parse(test.zaman)) / 86400000)) : 0;
    const testZamani = gun ? `${gun} gün önce` : 'bugün';
    kart.innerHTML = `<h3>Yedek sağlığı <span class="badge ${R[0]}">${R[1]}</span></h3>
      <ul style="list-style:none;padding:0;margin:0;line-height:1.9">
        ${satir(y.yerel_sifreli ? true : null, UI.esc(WebDil.t(y.yerel_sifreli ? 'Yerel yedek şifrelemesi açık' : 'Yerel yedek şifrelemesi kapalı. Sunucuda ECZAM_YEDEK_SIFRESI tanımlayın.')))}
        ${y.disk_sifreli == null ? '' : satir(y.disk_sifreli ? true : null, UI.esc(WebDil.t(y.disk_sifreli ? 'Sunucu diski şifreli (BitLocker açık)' : 'Sunucu diski şifreli değil. Bilgisayar çalınırsa hasta bilgileri okunabilir; Windows\'ta BitLocker\'ı açın.')))}
        ${satir(y.otomatik_acik, y.otomatik_acik ? 'Otomatik yedek açık (günde bir)' : 'Otomatik yedek kapalı (ECZANEM_OTOMATIK_YEDEK=0)')}
        ${satir(y.son ? (y.yas_saat <= 26 ? true : null) : false, y.son ? `Son yedek ${y.yas_saat} saat önce · ${(y.son.boyut / 1048576).toFixed(1)} MB · toplam ${y.yedek_sayisi} yedek` : 'Henüz yedek yok')}
        ${y.son ? satir(y.gecerli, y.gecerli ? `Son yedek dosyası okunabiliyor (${(y.kayit_sayisi || 0).toLocaleString('tr-TR')} kayıt)` : UI.esc(y.dogrulama_hatasi || `Eksik tablolar: ${y.eksik_tablolar.join(', ')}`)) : ''}
        ${test ? satir(test.basarili, `Son geri yükleme testi: ${testZamani} · ${test.basarili ? `${test.kayit_sayisi.toLocaleString('tr-TR')} kayıt` : UI.esc(test.hata)} <small>(${UI.esc(test.dosya)})</small>`) : satir(null, 'Son geri yükleme testi: Henüz yapılmadı')}
        ${satir(y.bulut.aktif ? true : null, y.bulut.aktif ? `Bulut kopyası açık${y.bulut.son ? ` · son: ${UI.tarih(y.bulut.son)}` : ''}` : 'Bulut kopyası kapalı — bilgisayar bozulursa yedekler de gider')}
        ${y.bos_alan_bayt !== null ? satir(y.bos_alan_bayt > 1073741824 ? true : null, `Yedek diskinde boş alan: ${(y.bos_alan_bayt / 1073741824).toFixed(1)} GB`) : ''}
        ${y.hata ? satir(false, `Son yedekleme hatası (${UI.tarih(y.hata.zaman)}): ${UI.esc(y.hata.mesaj)}`) : ''}
      </ul>
      <div style="display:flex;gap:8px;margin-top:10px"><button id="ys-simdi">Şimdi yedek al</button><button id="ys-test" class="secondary" ${y.son ? '' : 'disabled'}>Şimdi test et</button><a class="dugme secondary" href="#yedekleme">Yedekleme ayarları</a></div>`;
    kart.querySelector('#ys-test').addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const sonuc = await Api.post('/api/sistem/yedek-saglik/test');
        UI.toast(sonuc.basarili ? 'Geri yükleme testi başarılı' : sonuc.hata, sonuc.basarili ? 'success' : 'error');
        await yedekSaglikCiz();
      } catch (err) {
        UI.toast(err.message, 'error');
        e.target.disabled = false;
      }
    });
    kart.querySelector('#ys-simdi').addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        await Api.post('/api/yedekleme/otomatik/simdi');
        UI.toast('Yedek alındı', 'success');
        yedekSaglikCiz();
      } catch (err) {
        UI.toast(err.message, 'error');
        e.target.disabled = false;
      }
    });
  }

  // Urun bilgilerini (kullanim, uyarilar, oneriler) en cok satanlardan baslayarak toplu hazirlama
  async function topluDurumuAl(kutu) {
    try {
      return await Api.get('/api/urun-rehberi/toplu/durum');
    } catch {
      kutu.hidden = true;
      return null;
    }
  }

  async function topluSonucuBekle(container, kutu) {
    while (kutu.isConnected) {
      const d = await topluDurumuAl(kutu);
      if (!d || !kutu.isConnected) return false;
      topluCiz(container, kutu, d);
      if (!d.calisiyor) return !d.hatali && !d.son_hata;
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    return false;
  }

  function topluCiz(container, kutu, d) {
    const yuzde = d.toplam ? Math.round(((d.tamamlanan + d.hatali) / d.toplam) * 100) : 0;
    kutu.innerHTML = `<b>Ürün bilgilerini toplu hazırla</b>
      <p class="form-ipucu" style="margin:4px 0 8px">Ürün kartlarındaki "ne işe yarar, nasıl kullanılır, uyarılar, satış önerileri" bölümü, en çok satanlardan başlayarak hazırlanır. Bilgisi eksik ürün: <b>${d.eksik}</b>. Her ürün için sağlayıcıya bir istek gider (ücretlidir).</p>
      ${
        d.calisiyor
          ? `<div style="height:8px;border-radius:99px;background:var(--surface-2);overflow:hidden"><div style="height:100%;width:${yuzde}%;background:var(--btn-bg);transition:width .4s"></div></div>
             <p class="form-ipucu">${d.tamamlanan} / ${d.toplam} hazır${d.hatali ? ` · ${d.hatali} hata` : ''}</p><button class="secondary" id="toplu-durdur">Durdur</button>`
          : `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select id="toplu-adet" style="width:auto">${[20, 50, 100, 200].map((n) => `<option value="${n}" ${n === 50 ? 'selected' : ''}>${n} ürün</option>`).join('')}</select>
             <button id="toplu-basla" ${d.eksik ? '' : 'disabled'}>Hazırlamayı başlat</button></div>
             ${d.bitis ? `<p class="form-ipucu">Son çalışma: ${d.tamamlanan} hazırlandı${d.hatali ? `, ${d.hatali} hata` : ''}${d.son_hata ? ` (son hata: ${UI.esc(d.son_hata)})` : ''}.</p>` : ''}`
      }`;
    const basla = kutu.querySelector('#toplu-basla');
    if (basla)
      basla.addEventListener('click', async () => {
        basla.disabled = true;
        try {
          await SayfaIsleri.izle(container, async () => {
            await Api.post('/api/urun-rehberi/toplu', { adet: Number(kutu.querySelector('#toplu-adet').value) });
            return topluSonucuBekle(container, kutu);
          });
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          basla.disabled = false;
        }
      });
    const durdur = kutu.querySelector('#toplu-durdur');
    if (durdur) durdur.addEventListener('click', async () => {
      try {
        await Api.post('/api/urun-rehberi/toplu/durdur');
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });
  }

  async function aylikRaporAyarlariniCiz(kutu) {
    const ayar = await Api.get('/api/aylik-rapor/ayar');
    const durum = { gonderildi: 'Gönderildi', simule: 'SMTP yapılandırılmadı', hata: 'Gönderim başarısız', gonderiliyor: 'Gönderim bekleniyor' };
    kutu.innerHTML = `<h3>Aylık yönetici raporu</h3>
      <p class="form-ipucu">Ayın ilk günü önceki ayın raporu bu şube için hazırlanır. Otomatik gönderim seçilirse PDF yönetici adresine iletilir.</p>
      <form>
        <div class="form-grid">
          <div><label for="aylik-adres">Yönetici e-posta adresi</label><input id="aylik-adres" name="adres" type="email" value="${UI.esc(ayar.adres)}" /></div>
          <div><label for="aylik-saat">Gönderim saati</label><input id="aylik-saat" name="saat" type="time" value="${UI.esc(ayar.saat)}" required /></div>
          <div><label><input type="checkbox" name="aktif" ${ayar.aktif ? 'checked' : ''} /> Aylık otomatik gönderim</label></div>
        </div>
        <div class="toolbar" style="margin-top:8px">
          <button type="submit">Rapor ayarını kaydet</button>
          <a class="dugme secondary" href="/api/aylik-rapor/pdf?ay=${UI.esc(ayar.onceki_ay)}" download>Önceki ayın PDF’ini indir</a>
          <span class="form-ipucu">${ayar.son_gonderim
            ? UI.esc(ayar.son_gonderim.ay + ' · ' + durum[ayar.son_gonderim.durum])
            : (ayar.smtp ? '' : 'PDF indirilebilir. E-posta için SMTP ayarı gerekir.')}</span>
        </div>
      </form>`;
    kutu.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      try {
        await Api.put('/api/aylik-rapor/ayar', { adres: f.adres.value, saat: f.saat.value, aktif: f.aktif.checked });
        UI.toast('Aylık rapor ayarı kaydedildi', 'success');
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });
  }

  const view = {
    async render(container) {
      const d = await Api.get('/api/sistem/durum');
      const yedekYasi = d.son_yedek ? Math.floor((Date.now() - new Date(d.son_yedek.tarih).getTime()) / 3600000) : null;
      container.innerHTML = `
        <div class="stat-row">
          <div class="stat-tile c-mint"><div class="label">Sürüm</div><div class="value">v${UI.esc(d.surum)}</div></div>
          <div class="stat-tile"><div class="label">Çalışma Süresi</div><div class="value">${sureYaz(d.calisma_suresi_sn)}</div></div>
          <div class="stat-tile"><div class="label">Veritabanı</div><div class="value">${boyutYaz(d.veritabani.boyut_bayt)}</div></div>
          <div class="stat-tile ${yedekYasi === null || yedekYasi > 26 ? 'c-rose' : ''}"><div class="label">Son Otomatik Yedek</div>
            <div class="value" style="font-size:20px">${d.son_yedek ? `${yedekYasi} saat önce` : 'Yok'}</div></div>
        </div>
        <div class="card">
          <h3>Sunucu</h3>
          <table><tbody>
            <tr><td>Node.js</td><td>${UI.esc(d.node)} (${UI.esc(d.platform)})</td></tr>
            <tr><td>Sunucu saati</td><td>${new Date(d.sunucu_saati).toLocaleString('tr-TR')}</td></tr>
            <tr><td>Veritabanı dosyası</td><td>${UI.esc(d.veritabani.yol)} · ${d.veritabani.toplam_kayit.toLocaleString('tr-TR')} kayıt</td></tr>
            <tr><td>Aktif oturum</td><td>${d.aktif_oturum}</td></tr>
            <tr><td>Yedek dosyası</td><td>${d.yedek_sayisi} adet${d.son_yedek ? ` · son: ${UI.esc(d.son_yedek.dosya)} (${boyutYaz(d.son_yedek.boyut)})` : ''}</td></tr>
            <tr><td>E-posta (SMTP)</td><td>${d.smtp ? '<span class="badge ok">Yapılandırıldı</span>' : '<span class="badge muted">Yok — e-postalar simüle edilir</span>'}</td></tr>
            <tr><td>SMS</td><td>${d.sms ? `<span class="badge ok">${d.sms === 'netgsm' ? 'Netgsm' : 'SMS servisi'}</span> <input id="sms-test-no" placeholder="05xx..." style="width:130px" /> <button type="button" class="secondary" id="sms-test-btn">Test SMS</button>` : '<span class="badge muted">Yok — SMS\'ler simüle edilir (.env: SMS_SAGLAYICI=netgsm, NETGSM_KULLANICI, NETGSM_SIFRE, NETGSM_BASLIK)</span>'}</td></tr>
          </tbody></table>
          ${yedekYasi === null || yedekYasi > 26 ? '<p class="form-ipucu">Son 26 saatte otomatik yedek alınmamış. <a href="#yedekleme">Yedekleme</a> sayfasından şimdi yedek alabilirsiniz.</p>' : ''}
        </div>
        <div class="card" id="https-kart"></div>
        <div class="card" id="iki-adim-politika" hidden>
          <h3>Giriş güvenliği</h3>
          <label><input type="checkbox" id="iki-adim-zorunlu" style="width:auto" /> Yöneticiler için iki adımlı giriş zorunlu</label>
          <button type="button" id="iki-adim-politika-kaydet">Kaydet</button>
        </div>
        <div class="card" id="kvkk-saklama"></div>
        <div class="card" id="fatura-klasoru"></div>
        <div class="card" id="yedek-saglik"></div>
        <div class="card" id="ai-kart" hidden></div>
        <div class="card" id="gs-kart">
          <h3>Gün sonu özeti e-postası</h3>
          <p class="form-ipucu">Her akşam ayarlanan saatte günün hasılatı, kârı, kasa dağılımı, en çok satanlar ve dikkat gerektiren işler e-postayla gönderilir${d.smtp ? '' : ' (SMTP ayarlanmadığı için şu an yalnızca önizleme yapılabilir; .env dosyasına SMTP_HOST, SMTP_USER, SMTP_PASS girin)'}.</p>
          <div class="form-grid">
            <div><label>E-posta adresi</label><input id="gs-adres" placeholder="ornek@eposta.com" /></div>
            <div><label>Gönderim saati</label><input id="gs-saat" type="time" /></div>
            <div style="align-self:end"><label style="font-weight:400"><input type="checkbox" id="gs-aktif" style="width:auto" /> Her gün otomatik gönder</label></div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
            <button id="gs-kaydet">Kaydet</button><button class="secondary" id="gs-onizle">Bugünün özetini göster</button><button class="secondary" id="gs-gonder">Şimdi gönder</button>
            <span id="gs-son" class="form-ipucu" style="margin:0;align-self:center"></span>
          </div>
          <div id="gs-onizleme" style="margin-top:12px"></div>
        </div>
        <div class="card" id="aylik-rapor-kart"></div>
        <div class="card">
          <h3>Tablolar</h3>
          <table><thead><tr><th>Tablo</th><th class="num">Kayıt</th></tr></thead><tbody>
            ${d.tablolar.map((t) => `<tr><td><code>${UI.esc(t.tablo)}</code></td><td class="num">${t.kayit.toLocaleString('tr-TR')}</td></tr>`).join('')}
          </tbody></table>
        </div>`;

      Api.get('/api/sistem/https').then((h) => {
        const kart = container.querySelector('#https-kart');
        if (!kart) return;
        kart.innerHTML = `<h3>Güvenli bağlantı (HTTPS)</h3>
          ${!h.aktif ? `<p><span class="badge muted">Kapalı</span> ${h.hata ? UI.esc(h.hata) : 'Bu sunucuda HTTPS kapalı (ECZAM_HTTPS=0 ya da bulut sunucusu).'}</p>` : `
          <p>${h.simdi_https ? '<span class="badge ok">Bu sayfa güvenli bağlantıyla açık</span>' : '<span class="badge warn">Bu sayfa şifresiz (HTTP) açık</span>'}
            ${h.ozel_sertifika ? ' · Kendi sertifikanız kullanılıyor' : ''} · Sertifika bitişi: ${UI.esc(String(h.bitis).slice(0, 10))}</p>
          <p><label>Eski adresle (http) açılan sayfalar:
            <select id="https-yonlendirme" style="width:auto">
              <option value="yerel" ${h.yonlendirme === 'yerel' ? 'selected' : ''}>Yalnızca bu bilgisayarda güvenli adrese geçsin</option>
              <option value="hepsi" ${h.yonlendirme === 'hepsi' ? 'selected' : ''}>Tüm cihazlarda güvenli adrese geçsin (önce sertifikayı her cihaza kurun)</option>
              <option value="kapali" ${h.yonlendirme === 'kapali' ? 'selected' : ''}>Geçmesin</option>
            </select></label></p>
          ${h.adresler.length ? `<p>Diğer bilgisayar ve telefonlardan şu adreslerle girin:<br>${h.adresler.map((a) => `<code>${UI.esc(a)}</code>`).join(' · ')}</p>` : ''}
          ${h.ca_indirilebilir ? `<p>Tarayıcı "güvenli değil" uyarısı vermesin diye <b>eczane sertifikasını</b> her cihaza bir kez kurun:
            <a class="hap-link" href="/eczam-ca.crt" download>Eczane sertifikasını indir</a></p>
          <details><summary>Cihaza kurulum adımları</summary>
            <ul class="form-ipucu">
              <li><b>Windows:</b> İndirilen dosyaya çift tıklayın → Sertifika Yükle → Yerel Makine → "Tüm sertifikaları aşağıdaki depolama alanına yerleştir" → <i>Güvenilen Kök Sertifika Yetkilileri</i> → Son. Tarayıcıyı kapatıp açın.</li>
              <li><b>Android:</b> Ayarlar → Güvenlik → Şifreleme ve kimlik bilgileri → Sertifika yükle → <i>CA sertifikası</i> → dosyayı seçin.</li>
              <li><b>iPhone/iPad:</b> Dosyayı Safari ile indirin → Ayarlar'da "Profil indirildi" → Yükle. Sonra Ayarlar → Genel → Hakkında → Sertifika Güven Ayarları → "Eczam Yerel Sertifika Yetkilisi"ni açın.</li>
              <li>Kurarken parmak izini karşılaştırın (SHA-256): <code style="word-break:break-all">${UI.esc(h.ca_parmak_izi || '')}</code></li>
            </ul>
            <p class="form-ipucu">Bu sertifika yalnızca bu eczanenin sunucusu için üretildi. Eczam telefon uygulaması eski adresle (http) çalışmaya devam eder.</p>
          </details>` : ''}`}`;
        kart.querySelector('#https-yonlendirme')?.addEventListener('change', async (e) => {
          try {
            await Api.put('/api/sistem/https', { yonlendirme: e.target.value });
            UI.toast('Yönlendirme ayarı kaydedildi', 'success');
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      }).catch(() => {});
      container.querySelector('#sms-test-btn')?.addEventListener('click', async () => {
        try {
          await Api.post('/api/sistem/sms-test', { telefon: container.querySelector('#sms-test-no').value });
          UI.toast('Test SMS gönderildi', 'success');
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
      const politika = container.querySelector('#iki-adim-politika');
      const zorunlu = politika.querySelector('#iki-adim-zorunlu');
      Api.get('/api/sistem/iki-adim-politikasi').then((ayar) => {
        zorunlu.checked = ayar.zorunlu;
        politika.hidden = false;
      }).catch((err) => UI.toast(err.message, 'error'));
      politika.querySelector('#iki-adim-politika-kaydet').addEventListener('click', async () => {
        try {
          await Api.put('/api/sistem/iki-adim-politikasi', { zorunlu: zorunlu.checked });
          UI.toast('İki adımlı giriş ayarı kaydedildi', 'success');
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
      aiKartiCiz();
      saklamaKartiCiz(container.querySelector('#kvkk-saklama')).catch((err) => UI.toast(err.message, 'error'));
      yedekSaglikCiz();
      faturaKlasoruKarti(container.querySelector('#fatura-klasoru')).catch((err) => UI.toast(err.message, 'error'));
      await aylikRaporAyarlariniCiz(container.querySelector('#aylik-rapor-kart'));
      const gs = await Api.get('/api/gun-sonu/ayar');
      document.getElementById('gs-adres').value = gs.adres || '';
      document.getElementById('gs-saat').value = gs.saat || '21:00';
      document.getElementById('gs-aktif').checked = gs.aktif;
      const DURUM = { gonderildi: 'gönderildi', simule: 'simüle edildi (SMTP yok)', hata: 'hata' };
      document.getElementById('gs-son').textContent = gs.son_gonderim ? `Son: ${gs.son_gonderim} · ${DURUM[gs.son_durum] || ''}` : '';
      document.getElementById('gs-kaydet').addEventListener('click', async () => {
        try {
          await Api.put('/api/gun-sonu/ayar', { adres: document.getElementById('gs-adres').value, saat: document.getElementById('gs-saat').value, aktif: document.getElementById('gs-aktif').checked });
          UI.toast('Gün sonu özeti ayarı kaydedildi', 'success');
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
      document.getElementById('gs-onizle').addEventListener('click', async () => {
        try {
          const o = await Api.get('/api/gun-sonu/onizleme');
          // E-posta HTML'i sunucuda kacislanarak uretilir; ayri bir cercevede gosterilir
          const cerceve = document.createElement('iframe');
          cerceve.setAttribute('sandbox', '');
          cerceve.style.cssText = 'width:100%;height:420px;border:1px solid var(--border);border-radius:10px;background:#fff';
          cerceve.srcdoc = `<p style="font:13px Arial;color:#555">Konu: ${o.konu.replace(/[<>&]/g, '')}</p>${o.html}`;
          const hedef = document.getElementById('gs-onizleme');
          hedef.innerHTML = '';
          hedef.appendChild(cerceve);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
      document.getElementById('gs-gonder').addEventListener('click', async () => {
        try {
          const r = await Api.post('/api/gun-sonu/gonder', { adres: document.getElementById('gs-adres').value });
          UI.toast(r.durum === 'gonderildi' ? 'Özet e-postayla gönderildi' : r.mesaj || 'Gönderilemedi', r.durum === 'gonderildi' ? 'success' : 'error');
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
    }
  };

  window.Views = window.Views || {};
  window.Views.sistem = view;
})();
