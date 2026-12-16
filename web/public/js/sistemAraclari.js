/* exported SistemAraclari, SurumNotlari */
// Kullanim araclari: gorunum ayarlari (tema, yazi boyutu), ekran kilidi,
// baglanti koptu bandi ve klavye kisayollari yardim penceresi.
const SistemAraclari = (() => {
  const ANAHTAR = { tema: 'eczanem-tema', yazi: 'eczanem-yazi', kilit: 'eczanem-kilit-dk', kilitli: 'eczanem-kilitli', tasarim: 'eczanem-tasarim', kenar: 'eczanem-kenar' };
  const oku = (k, v) => {
    try {
      return localStorage.getItem(k) ?? v;
    } catch {
      return v;
    }
  };
  const yaz = (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch { /* İsteğe bağlı işlem başarısız olduğunda akış devam eder. */ }
  };
  let kullanici = null;

  // ---- Gorunum: tema (aydinlik / karanlik / sistem) ve yazi boyutu ----
  const sistemKoyu = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function temaUygula() {
    const mod = oku(ANAHTAR.tema, 'light');
    const koyu = mod === 'dark' || (mod === 'sistem' && sistemKoyu && sistemKoyu.matches);
    if (koyu) document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
  }
  if (sistemKoyu && sistemKoyu.addEventListener) sistemKoyu.addEventListener('change', temaUygula);

  // Tasarim: cam (varsayilan) / klasik; cam tasarimda yan menu daraltilabilir
  function tasarimUygula() {
    if (oku(ANAHTAR.tasarim, 'cam') === 'klasik') document.documentElement.removeAttribute('data-tasarim');
    else document.documentElement.setAttribute('data-tasarim', 'cam');
    // Renk secenegi kaldirildi (v15 gorunumu tek renk paletiyle calisir); eski "turuncu" kaydi maviye doner
    document.documentElement.setAttribute('data-renk', 'mavi');
    if (oku(ANAHTAR.kenar, 'genis') === 'dar') document.documentElement.setAttribute('data-kenar', 'dar');
    else document.documentElement.removeAttribute('data-kenar');
    const btn = document.getElementById('kenar-btn');
    if (btn) {
      const dar = oku(ANAHTAR.kenar, 'genis') === 'dar';
      btn.setAttribute('aria-label', dar ? 'Menüyü genişlet' : 'Menüyü daralt');
      btn.setAttribute('aria-expanded', String(!dar));
      const yazi = btn.querySelector('span');
      if (yazi) yazi.textContent = dar ? 'Genişlet' : 'Daralt';
    }
  }
  function kenarDegistir() {
    yaz(ANAHTAR.kenar, oku(ANAHTAR.kenar, 'genis') === 'dar' ? 'genis' : 'dar');
    tasarimUygula();
    // Kayan secim hapinin yeri yeni genislige gore yeniden hesaplansin
    window.dispatchEvent(new Event('resize'));
    setTimeout(() => window.dispatchEvent(new Event('resize')), 340);
  }

  function yaziUygula() {
    const boyut = oku(ANAHTAR.yazi, 'normal');
    if (boyut === 'normal') document.documentElement.removeAttribute('data-yazi');
    else document.documentElement.setAttribute('data-yazi', boyut);
  }

  function gorunumAc() {
    const tema = oku(ANAHTAR.tema, 'light');
    const tasarim = oku(ANAHTAR.tasarim, 'cam');
    const yazi = oku(ANAHTAR.yazi, 'normal');
    const kilit = oku(ANAHTAR.kilit, '15');
    const secenek = (ad, deger, secili, etiket) =>
      `<label class="secim-kart"><input type="radio" name="${ad}" value="${deger}" ${secili === deger ? 'checked' : ''} /><span>${etiket}</span></label>`;
    const modal = UI.openModal(`
      <h3>Görünüm Ayarları</h3>
      <form id="gorunum-form">
        <label>Tasarım</label>
        <div class="secim-grup">${secenek('tasarim', 'cam', tasarim, '✦ Cam')}${secenek('tasarim', 'klasik', tasarim, '▦ Klasik')}</div>
        <label style="margin-top:14px">Tema</label>
        <div class="secim-grup">${secenek('tema', 'light', tema, '☀️ Aydınlık')}${secenek('tema', 'dark', tema, '🌙 Karanlık')}${secenek('tema', 'sistem', tema, '💻 Sistem')}</div>
        <label style="margin-top:14px">Yazı boyutu</label>
        <div class="secim-grup">${secenek('yazi', 'kucuk', yazi, '<small>Aa</small> Küçük')}${secenek('yazi', 'normal', yazi, 'Aa Normal')}${secenek('yazi', 'buyuk', yazi, '<b>Aa</b> Büyük')}</div>
        <label style="margin-top:14px" for="kilit-dk">Boşta kalınca ekranı kilitle</label>
        <select id="kilit-dk" name="kilit">
          ${[['0', 'Kapalı'], ['5', '5 dakika'], ['10', '10 dakika'], ['15', '15 dakika'], ['30', '30 dakika']]
            .map(([v, a]) => `<option value="${v}" ${kilit === v ? 'selected' : ''}>${a}</option>`)
            .join('')}
        </select>
        <p class="form-ipucu">Ayarlar bu cihaza kaydedilir. Ekranı istediğiniz an Ctrl+Shift+L ile kilitleyebilirsiniz.</p>
        <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Kapat</button></div>
      </form>`);
    const form = modal.querySelector('#gorunum-form');
    form.addEventListener('change', () => {
      yaz(ANAHTAR.tema, form.tema.value);
      yaz(ANAHTAR.tasarim, form.tasarim.value);
      tasarimUygula();
      yaz(ANAHTAR.yazi, form.yazi.value);
      yaz(ANAHTAR.kilit, form.kilit.value);
      temaUygula();
      yaziUygula();
      bostaSayaciniKur();
      window.dispatchEvent(new Event('eczanem:tema'));
    });
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
  }

  // ---- Ekran kilidi ----
  let bostaZamanlayici = null;
  function kilitliMi() {
    try {
      return sessionStorage.getItem(ANAHTAR.kilitli) === '1';
    } catch {
      return Boolean(document.getElementById('ekran-kilidi'));
    }
  }
  // Kilit oturumundur, sekmenin degil: sunucu kilitliyken diger sekmeler de kilit ekranini gosterir,
  // biri acinca digerleri de acilir (localStorage "storage" olayiyla).
  const KILIT_DURUMU = 'eczam:kilit-durumu';
  function kilitle({ yerel = false } = {}) {
    if (!kullanici || document.getElementById('ekran-kilidi')) return;
    try {
      sessionStorage.setItem(ANAHTAR.kilitli, '1');
    } catch { /* İsteğe bağlı işlem başarısız olduğunda akış devam eder. */ }
    // Kilit sunucuda da tutulur; yeni sekme acmak kilidi asmaz
    if (!yerel) {
      Api.post('/api/auth/kilitle').catch(() => {});
      yaz(KILIT_DURUMU, 'kilitli:' + Date.now());
    }
    window.CommandPalette?.kapat();
    document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove());
    const katman = document.createElement('div');
    katman.id = 'ekran-kilidi';
    katman.className = 'ekran-kilidi';
    katman.setAttribute('role', 'dialog');
    katman.setAttribute('aria-modal', 'true');
    katman.setAttribute('aria-label', 'Ekran kilitli');
    katman.innerHTML = `
      <form class="kilit-kart" id="kilit-form" autocomplete="off">
        ${Ikon.logo()}
        <span class="avatar kilit-avatar">${UI.esc(AnaSayfaView.basHarfler(kullanici.ad_soyad))}</span>
        <h2>${UI.esc(kullanici.ad_soyad)}</h2>
        <p>Ekran kilitlendi. Devam etmek için şifrenizi girin.</p>
        <input type="password" name="sifre" placeholder="Şifre" autocomplete="current-password" required />
        <div class="kilit-hata" id="kilit-hata" hidden></div>
        <button type="submit">Kilidi Aç</button>
        <button type="button" class="kilit-cikis" id="kilit-cikis">Farklı kullanıcıyla giriş</button>
      </form>`;
    document.body.appendChild(katman);
    const form = katman.querySelector('#kilit-form');
    form.sifre.focus();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const hata = katman.querySelector('#kilit-hata');
      try {
        await Api.post('/api/auth/kilit-ac', { sifre: form.sifre.value });
        kilidiAc();
      } catch (err) {
        hata.textContent = err.message;
        hata.hidden = false;
        form.sifre.value = '';
        form.sifre.focus();
        if (/yeniden giriş/.test(err.message)) setTimeout(cikisYap, 1200);
      }
    });
    katman.querySelector('#kilit-cikis').addEventListener('click', cikisYap);
  }
  function kilidiAc({ yerel = false } = {}) {
    try {
      sessionStorage.removeItem(ANAHTAR.kilitli);
    } catch { /* İsteğe bağlı işlem başarısız olduğunda akış devam eder. */ }
    if (!yerel) yaz(KILIT_DURUMU, 'acik:' + Date.now());
    const katman = document.getElementById('ekran-kilidi');
    if (katman) katman.remove();
    // Sayfa kilitliyken acildiysa veriler yuklenememistir; yeniden yukle
    if (kullanici && kullanici.kilitli) return window.location.reload();
    bostaSayaciniKur();
  }
  async function cikisYap() {
    try {
      sessionStorage.removeItem(ANAHTAR.kilitli);
      await Api.post('/api/auth/logout');
    } catch { /* İsteğe bağlı işlem başarısız olduğunda akış devam eder. */ }
    window.location.href = 'login.html';
  }
  // Bosta kalma butun sekmelerde birlikte sayilir: kullanici bir sekmede calisirken arkadaki sekmenin
  // sayaci dolup sunucudaki oturumu (dolayisiyla calisilan sekmeyi de) kilitlemesin.
  const SON_ETKINLIK = 'eczam:son-etkinlik';
  let sonEtkinlikYazimi = 0;
  function etkinlikOldu() {
    if (kilitliMi()) return;
    bostaSayaciniKur();
    const simdi = Date.now();
    if (simdi - sonEtkinlikYazimi < 5000) return;
    sonEtkinlikYazimi = simdi;
    yaz(SON_ETKINLIK, String(simdi));
  }
  function bostaSayaciniKur() {
    clearTimeout(bostaZamanlayici);
    const dk = Number(oku(ANAHTAR.kilit, '15'));
    if (!dk || document.getElementById('ekran-kilidi')) return;
    const doldu = () => {
      // Diger sekmedeki son etkinlik henuz bostalik suresini doldurmadiysa kalan sure kadar beklenir
      const kalan = Number(oku(SON_ETKINLIK, '0')) + dk * 60 * 1000 - Date.now();
      if (kalan > 1000) bostaZamanlayici = setTimeout(doldu, kalan);
      else kilitle();
    };
    bostaZamanlayici = setTimeout(doldu, dk * 60 * 1000);
  }

  // ---- Baglanti koptu bandi ----
  let bant = null;
  let saglikZamanlayici = null;
  function baglantiDurumu(varMi) {
    if (varMi) {
      if (bant) {
        bant.remove();
        bant = null;
        clearInterval(saglikZamanlayici);
        UI.toast('Sunucu bağlantısı geri geldi', 'success');
      }
      return;
    }
    if (bant) return;
    bant = document.createElement('div');
    bant.className = 'baglanti-bandi';
    bant.setAttribute('role', 'alert');
    bant.innerHTML = '<span class="nokta"></span> Sunucuya ulaşılamıyor. Yaptığınız işlemler kaydedilmeyebilir; bağlantı yeniden deneniyor…';
    document.body.appendChild(bant);
    clearInterval(saglikZamanlayici);
    saglikZamanlayici = setInterval(async () => {
      try {
        const r = await fetch('/api/health', { cache: 'no-store' });
        if (r.ok) baglantiDurumu(true);
      } catch { /* İsteğe bağlı işlem başarısız olduğunda akış devam eder. */ }
    }, 5000);
  }

  // ---- Klavye kisayollari ----
  const KISAYOLLAR = [
    ['Ctrl + K', 'Hızlı arama / komut paleti'],
    ['F2', 'Kasada ürün aramaya odaklan'],
    ['Enter', 'Kasada ilk arama sonucunu sepete ekle'],
    ['Ctrl + Enter', 'Satışı tamamla'],
    ['F8', 'Sepeti beklet'],
    ['F9', 'Hızlı satış penceresini aç veya kapat'],
    ['↑ / ↓', 'Hızlı satış arama sonuçlarında gezin'],
    ['Tab / Shift + Tab', 'Kasa ve pencere denetimleri arasında ilerle veya geri git'],
    ['Ctrl + Shift + L', 'Ekranı kilitle'],
    ['Esc', 'Açık pencereyi / menüyü kapat'],
    ['?', 'Bu yardım penceresi']
  ];
  function kisayollariGoster() {
    if (document.querySelector('.kisayol-tablo')) return;
    const modal = UI.openModal(`
      <h3>Klavye Kısayolları</h3>
      <table class="kisayol-tablo"><tbody>
        ${KISAYOLLAR.map(([t, a]) => `<tr><td>${t.split(' + ').map((x) => `<kbd>${x}</kbd>`).join(' + ')}</td><td>${a}</td></tr>`).join('')}
      </tbody></table>
      <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Kapat</button></div>`);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
  }
  function yaziAlanindaMi(el) {
    return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  }

  function baslat(user) {
    kullanici = user;
    temaUygula();
    yaziUygula();
    tasarimUygula();
    const kenarBtn = document.getElementById('kenar-btn');
    if (kenarBtn) kenarBtn.addEventListener('click', kenarDegistir);
    window.addEventListener('eczanem:baglanti', (e) => baglantiDurumu(e.detail.var));
    window.addEventListener('offline', () => baglantiDurumu(false));
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((t) => document.addEventListener(t, etkinlikOldu, { passive: true }));
    window.addEventListener('storage', (e) => {
      if (e.key === SON_ETKINLIK && !kilitliMi()) bostaSayaciniKur();
      else if (e.key === KILIT_DURUMU && e.newValue?.startsWith('kilitli:')) kilitle({ yerel: true });
      else if (e.key === KILIT_DURUMU && e.newValue?.startsWith('acik:') && document.getElementById('ekran-kilidi')) kilidiAc({ yerel: true });
    });
    // Sunucu oturumu baska sekmede kilitlendi (423): bu sekme de kilit ekranini gosterir
    window.addEventListener('eczanem:ekran-kilitli', () => kilitle({ yerel: true }));
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.shiftKey && (e.key === 'L' || e.key === 'l')) {
        e.preventDefault();
        kilitle();
      } else if (e.key === '?' && !yaziAlanindaMi(document.activeElement) && !kilitliMi()) {
        e.preventDefault();
        kisayollariGoster();
      } else if (e.key === 'Escape' && !e.defaultPrevented) {
        const acik = document.querySelectorAll('.modal-backdrop');
        if (acik.length && !kilitliMi()) UI.closeModal(acik[acik.length - 1]);
      }
    });
    if (kilitliMi() || (kullanici && kullanici.kilitli)) kilitle();
    else bostaSayaciniKur();
  }

  return { baslat, gorunumAc, kilitle, kisayollariGoster, temaUygula, tasarimUygula, kenarDegistir };
})();

// "Bu sürümde ne değişti" penceresi: güncellemeden sonra girişte bir kez açılır.
// Metinler sunucudan düz metin gelir ve yalnızca textContent ile yazılır.
const SurumNotlari = (() => {
  const anahtar = (kullanici) => 'eczam:son-gorulen-surum:' + (kullanici?.id ?? kullanici?.kullanici_adi ?? '');
  const oku = (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  };
  const yaz = (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch { /* Kayıt yazılamazsa pencere bir sonraki girişte yine açılır. */ }
  };
  const SURUM = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;
  const karsilastir = (a, b) => {
    const x = a.split('.').map(Number);
    const y = b.split('.').map(Number);
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
  };
  const eleman = (etiket, metin, sinif) => {
    const e = document.createElement(etiket);
    if (metin !== undefined) e.textContent = metin;
    if (sinif) e.className = sinif;
    return e;
  };

  function maddeCiz(madde) {
    const li = eleman('li');
    const kalin = typeof madde.kalin === 'string' && String(madde.baslik).startsWith(madde.kalin) ? madde.kalin : '';
    if (kalin) li.append(eleman('strong', kalin), document.createTextNode(String(madde.baslik).slice(kalin.length)));
    else li.textContent = String(madde.baslik);
    if (Array.isArray(madde.alt) && madde.alt.length) {
      const alt = eleman('ul');
      alt.style.margin = '4px 0 0';
      for (const a of madde.alt) alt.append(eleman('li', String(a)));
      li.append(alt);
    }
    return li;
  }

  function pencereAc(liste, kapaninca) {
    const perde = UI.openModal(`
      <h3>${UI.esc(WebDil.t('Bu sürümde ne değişti'))}</h3>
      <div class="surum-notlari" style="max-height:60vh;overflow-y:auto;overflow-wrap:anywhere"></div>
      <div class="modal-actions"><button type="button" data-surum-tamam>${UI.esc(WebDil.t('Tamam'))}</button></div>
    `, { rol: 'dialog', ilkOdak: '[data-surum-tamam]', kapaninca });
    const alan = perde.querySelector('.surum-notlari');
    for (const s of liste) {
      const bolum = eleman('section');
      bolum.append(eleman('h4', 'v' + s.surum));
      const ul = eleman('ul');
      ul.style.paddingLeft = '20px';
      for (const m of s.maddeler || []) ul.append(maddeCiz(m));
      bolum.append(ul);
      alan.append(bolum);
    }
    perde.querySelector('[data-surum-tamam]').addEventListener('click', () => UI.closeModal(perde));
    return perde;
  }

  // Sistem sayfasındaki bağlantı: son sürümlerin notlarını her zaman gösterir.
  async function goster() {
    const liste = await Api.get('/api/sistem/yenilikler').catch(() => []);
    if (!Array.isArray(liste) || !liste.length) {
      UI.toast(WebDil.t('Sürüm notu bulunamadı'), 'error');
      return;
    }
    pencereAc(liste);
  }

  async function baslat(kullanici) {
    try {
      const { surum } = await Api.get('/api/sistem/surum');
      if (!SURUM.test(String(surum))) return;
      const k = anahtar(kullanici);
      const gorulen = oku(k);
      if (gorulen === null) {
        yaz(k, surum); // İlk kurulum: eski notları göstermenin anlamı yok.
        return;
      }
      if (!SURUM.test(gorulen) || karsilastir(gorulen, surum) >= 0) return;
      const liste = await Api.get('/api/sistem/yenilikler?sonra=' + encodeURIComponent(gorulen));
      if (!Array.isArray(liste) || !liste.length) {
        yaz(k, surum);
        return;
      }
      // Sayfa değişimi pencereleri kapanış işlemi çalıştırmadan kaldırabilir; bu yüzden açılır açılmaz
      // kaydedilir ve pencere bir daha çıkmaz. Kapanışta aynı değer yeniden yazılır.
      yaz(k, surum);
      pencereAc(liste, () => yaz(k, surum));
    } catch { /* Sürüm notları açılışı engellemez. */ }
  }

  return { baslat, goster, karsilastir };
})();
