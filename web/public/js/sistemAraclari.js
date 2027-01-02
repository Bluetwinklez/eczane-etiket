/* exported SistemAraclari, SurumNotlari, Guncelleme */
/* global SayfaIsleri */
// Kullanim araclari: gorunum ayarlari (tema, yazi boyutu), ekran kilidi,
// baglanti koptu bandi ve klavye kisayollari yardim penceresi.
const SistemAraclari = (() => {
  // Ekran kendiliğinden kilitlenmez; isteyen süreyi kendisi seçer. Eski 'eczanem-kilit-dk' kaydı okunmaz: tema değişince
  // kullanıcı seçmeden 15 dakika yazılıyordu.
  const ANAHTAR = { tema: 'eczanem-tema', yazi: 'eczanem-yazi', kilit: 'eczanem-bosta-kilit-dk', kilitli: 'eczanem-kilitli', tasarim: 'eczanem-tasarim' };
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

  // Tasarim: cam (varsayilan) / klasik
  function tasarimUygula() {
    if (oku(ANAHTAR.tasarim, 'cam') === 'klasik') document.documentElement.removeAttribute('data-tasarim');
    else document.documentElement.setAttribute('data-tasarim', 'cam');
    // Renk secenegi kaldirildi (v15 gorunumu tek renk paletiyle calisir); eski "turuncu" kaydi maviye doner
    document.documentElement.setAttribute('data-renk', 'mavi');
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
    const kilit = oku(ANAHTAR.kilit, '0');
    const secenek = (ad, deger, secili, etiket) =>
      `<label class="secim-kart"><input type="radio" name="${ad}" value="${deger}" ${secili === deger ? 'checked' : ''} /><span>${etiket}</span></label>`;
    const modal = UI.openModal(`
      <h3>Görünüm Ayarları</h3>
      <form id="gorunum-form">
        <label>Tasarım</label>
        <div class="secim-grup">${secenek('tasarim', 'cam', tasarim, 'Cam')}${secenek('tasarim', 'klasik', tasarim, 'Klasik')}</div>
        <label style="margin-top:14px">Tema</label>
        <div class="secim-grup">${secenek('tema', 'light', tema, 'Aydınlık')}${secenek('tema', 'dark', tema, 'Karanlık')}${secenek('tema', 'sistem', tema, 'Sistem')}</div>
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
    if (!kullanici || document.getElementById('ekran-kilidi') || document.getElementById('yeniden-giris')) return;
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
    form.addEventListener('submit', UI.kilitli(async (e) => {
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
    }));
    katman.querySelector('#kilit-cikis').addEventListener('click', UI.kilitli(cikisYap));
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
    // Açık programda kilitliyken geçilen sayfa "Hata: Ekran kilitli" ile kalmıştır; yalnız o yeniden yüklenir
    document.getElementById('sayfa-yeniden')?.click();
    bostaSayaciniKur();
  }
  // ---- Oturum bitti, sayfada yarım iş var ----
  // Sayfadan çıkılmadan yeniden giriş. Yazılanlar yalnızca bu sayfanın belleğinde kalır (hasta bilgisi olabilir, diske
  // yazılmaz) ve yalnızca aynı kullanıcıya, aynı şube ve rolle geri verilir.
  // Döner: 'devam' | 'baska' (oturumu başka kullanıcı ya da şube açtı) | 'git' (giriş sayfası istendi ya da gerekli)
  function yenidenGiris() {
    return new Promise((coz) => {
      const odak = document.activeElement;
      const katman = document.createElement('div');
      katman.id = 'yeniden-giris';
      katman.className = 'ekran-kilidi yeniden-giris';
      katman.setAttribute('role', 'alertdialog');
      katman.setAttribute('aria-modal', 'true');
      katman.setAttribute('aria-label', WebDil.t('Oturum kapandı'));
      katman.innerHTML = `
        <form class="kilit-kart" autocomplete="off">
          ${Ikon.logo()}
          <span class="avatar kilit-avatar">${UI.esc(AnaSayfaView.basHarfler(kullanici.ad_soyad))}</span>
          <h2>${UI.esc(kullanici.ad_soyad)}</h2>
          <p>${UI.esc(WebDil.t('Oturumunuz kapandı. Bu sayfada kaydedilmemiş bilgi var; şifrenizi girince kaldığınız yerden devam edersiniz.'))}</p>
          <input type="password" name="sifre" placeholder="${UI.esc(WebDil.t('Şifre'))}" aria-label="${UI.esc(WebDil.t('Şifre'))}" autocomplete="current-password" required />
          <input name="kod" placeholder="${UI.esc(WebDil.t('Doğrulama kodu'))}" aria-label="${UI.esc(WebDil.t('Doğrulama kodu'))}" inputmode="numeric" autocomplete="one-time-code" maxlength="9" hidden />
          <div class="kilit-hata" role="alert" hidden></div>
          <button type="submit">${UI.esc(WebDil.t('Giriş yap ve devam et'))}</button>
          <button type="button" class="kilit-cikis">${UI.esc(WebDil.t('Giriş sayfasına git'))}</button>
          <p>${UI.esc(WebDil.t('Giriş sayfasına giderseniz ya da başka kullanıcı girerse yazdıklarınız silinir.'))}</p>
        </form>`;
      const ortulen = [...document.body.children].filter((el) => !el.inert);
      for (const el of ortulen) el.inert = true;
      document.body.appendChild(katman);
      const form = katman.querySelector('form');
      const hata = katman.querySelector('.kilit-hata');
      let bitti = false;
      const bitir = (sonuc) => {
        if (bitti) return;
        bitti = true;
        window.removeEventListener('keydown', tus, true);
        window.removeEventListener('focus', yokla);
        document.removeEventListener('visibilitychange', yokla);
        katman.remove();
        for (const el of ortulen) el.inert = false;
        if (sonuc === 'devam') {
          kilidiAc();
          if (odak?.isConnected) odak.focus();
        }
        coz(sonuc);
      };
      const girildi = (user) => {
        if (!['id', 'sube_id', 'rol'].every((a) => user[a] === kullanici[a])) return bitir('baska');
        return bitir(user.sifre_degistirilmeli || user.iki_adim_kurulum_gerekli ? 'git' : 'devam');
      };
      // Arkadaki sayfanın klavye kısayolları (kaydet, satışı tamamla) giriş bitmeden çalışmaz
      const tus = (e) => {
        if (katman.contains(e.target)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        form.sifre.focus();
      };
      // Başka sekmede giriş yapıldıysa ya da 401 eski bir isteğe aitse oturum zaten açıktır
      const yokla = async () => {
        if (document.visibilityState === 'hidden') return;
        try {
          const r = await fetch('/api/auth/me?yoklama=1', { credentials: 'same-origin', cache: 'no-store' });
          const user = r.status === 200 ? (await r.json()).user : null;
          if (user && !user.kilitli) girildi(user);
        } catch { /* Sunucuya ulaşılamıyor; şifreyle denenir. */ }
      };
      form.addEventListener('keydown', (e) => e.stopPropagation());
      form.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        hata.hidden = true;
        try {
          const kod = form.kod.hidden ? undefined : form.kod.value.trim();
          const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kullanici_adi: kullanici.kullanici_adi, sifre: form.sifre.value, kod }) });
          const v = await r.json().catch(() => ({}));
          if (r.ok) return girildi(v.user);
          if (v.iki_adim) {
            form.kod.hidden = false;
            form.kod.focus();
            if (!kod) return;
          } else form.sifre.value = '';
          throw new Error(v.error || WebDil.t('Giriş başarısız'));
        } catch (err) {
          hata.textContent = err instanceof TypeError ? WebDil.t('Sunucuya ulaşılamıyor; bağlantıyı kontrol edin') : err.message;
          hata.hidden = false;
          (form.kod.hidden ? form.sifre : form.kod).focus();
        }
      }));
      katman.querySelector('.kilit-cikis').addEventListener('click', () => bitir('git'));
      window.addEventListener('keydown', tus, true);
      window.addEventListener('focus', yokla);
      document.addEventListener('visibilitychange', yokla);
      form.sifre.focus();
      yokla();
    });
  }
  async function cikisYap() {
    try {
      sessionStorage.removeItem(ANAHTAR.kilitli);
      await Api.post('/api/auth/logout');
      Api.oturumAcildi(false);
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
    const dk = Number(oku(ANAHTAR.kilit, '0'));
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
        if (acik.length && !kilitliMi()) {
          e.preventDefault();
          UI.vazgecSor(acik[acik.length - 1]);
        }
      }
    });
    if (kilitliMi() || (kullanici && kullanici.kilitli)) kilitle();
    else bostaSayaciniKur();
  }

  return { baslat, gorunumAc, kilitle, yenidenGiris, kisayollariGoster, temaUygula, tasarimUygula };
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

// Tek tıkla güncelleme: üst menüde "Yeni sürüm" rozeti (yönetici ve eczacı), sürüm notları penceresi,
// ilerleme / yeniden başlama ekranı ve Sistem sayfasındaki Güncelleme kartı. Sunucudan gelen her metin
// textContent ya da UI.esc ile yazılır; güncellemeyi yalnızca yönetici başlatabilir.
const Guncelleme = (() => {
  const API = '/api/sistem/guncelleme';
  const ASAMALAR = ['kontrol', 'indiriliyor', 'dogrulaniyor', 'yedek', 'kuruluyor', 'yeniden_basliyor'];
  const TUR = { sihirbaz: 'Kurulum sihirbazı', git: 'Git kurulumu', bilinmiyor: 'Bilinmiyor' };
  let kullanici = null;
  let sonDurum = null;
  let izleniyor = false;

  const yonetici = () => kullanici?.rol === 'admin';
  const gorebilir = () => ['admin', 'eczaci'].includes(kullanici?.rol);
  const eleman = (etiket, metin, sinif) => {
    const e = document.createElement(etiket);
    if (metin !== undefined && metin !== null) e.textContent = metin;
    if (sinif) e.className = sinif;
    return e;
  };
  const tarihYaz = (t) => {
    const d = new Date(t);
    return t && Number.isFinite(d.getTime()) ? d.toLocaleString('tr-TR') : '-';
  };
  const boyutYaz = (b) => (Number.isFinite(b) && b > 0 ? (b / 1048576).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' MB' : '-');
  const yeniSurumAdi = (d) => (d?.uzak ? d.uzak.etiket || d.uzak.kisa || '' : '');

  function notlarCiz(hedef, notlar) {
    hedef.replaceChildren();
    if (!Array.isArray(notlar) || !notlar.length) {
      hedef.append(eleman('p', WebDil.t('Bu sürüm için not yazılmamış.'), 'form-ipucu'));
      return;
    }
    const ul = eleman('ul');
    ul.style.paddingLeft = '20px';
    for (const m of notlar) {
      const li = eleman('li', String(m.baslik ?? ''));
      if (Array.isArray(m.alt) && m.alt.length) {
        const alt = eleman('ul');
        for (const a of m.alt) alt.append(eleman('li', String(a)));
        li.append(alt);
      }
      ul.append(li);
    }
    hedef.append(ul);
  }

  function rozetGuncelle(d) {
    sonDurum = d;
    let rozet = document.getElementById('guncelleme-rozet');
    const goster = gorebilir() && d && d.durum === 'yeni_surum_var';
    if (!goster) {
      rozet?.remove();
      return;
    }
    if (!rozet) {
      rozet = eleman('button', null, 'secondary guncelleme-rozet');
      rozet.id = 'guncelleme-rozet';
      rozet.type = 'button';
      rozet.addEventListener('click', () => pencereAc(sonDurum));
      const yer = document.querySelector('.ust-sag');
      if (!yer) return;
      yer.insertBefore(rozet, yer.querySelector('.zil-kutu'));
    }
    // Dar ekranda yalnız simge görünür; adı ekran okuyucuda kalır
    const ad = WebDil.t('Yeni sürüm');
    rozet.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/></svg><span class="guncelleme-rozet-yazi"></span>';
    rozet.querySelector('.guncelleme-rozet-yazi').textContent = ad;
    rozet.setAttribute('aria-label', ad);
    rozet.title = WebDil.t('Yeni sürüm') + ': ' + yeniSurumAdi(d);
  }

  async function durumAl() {
    const d = await Api.get(API);
    rozetGuncelle(d);
    return d;
  }

  function pencereAc(d) {
    if (!d) return;
    const perde = UI.openModal(`
      <h3 data-g-baslik></h3>
      <p class="form-ipucu" data-g-bilgi></p>
      <h4 style="margin:12px 0 4px">${UI.esc(WebDil.t('Neler yeni'))}</h4>
      <div data-g-notlar style="max-height:45vh;overflow-y:auto;overflow-wrap:anywhere"></div>
      <p class="form-ipucu" data-g-uyari></p>
      <div class="modal-actions">
        <button type="button" class="secondary" data-g-sonra>${UI.esc(WebDil.t('Sonra'))}</button>
        ${yonetici() && d.guncellenebilir ? `<button type="button" data-g-simdi>${UI.esc(WebDil.t('Şimdi güncelle'))}</button>` : ''}
      </div>`, { rol: 'dialog', ilkOdak: '[data-g-sonra]' });
    perde.querySelector('[data-g-baslik]').textContent = WebDil.t('Yeni sürüm') + ': ' + yeniSurumAdi(d);
    perde.querySelector('[data-g-bilgi]').textContent = `${WebDil.t('Kurulu sürüm')}: ${d.kurulu_surum || '-'} · ${WebDil.t('Boyut')}: ${boyutYaz(d.uzak?.boyut)} · ${tarihYaz(d.uzak?.tarih)}`;
    notlarCiz(perde.querySelector('[data-g-notlar]'), d.uzak?.notlar);
    perde.querySelector('[data-g-uyari]').textContent = yonetici()
      ? (d.guncellenebilir
        ? WebDil.t('Güncelleme önce veritabanı yedeği alır; kurulum sırasında Eczam birkaç dakika kapanır ve kendiliğinden yeniden açılır. Kasada satış yokken başlatın.')
        : (d.islem?.mesaj || WebDil.t('Bu kurulumda tek tıkla güncelleme kullanılamıyor.')))
      : WebDil.t('Güncellemeyi yönetici hesabı başlatabilir.');
    perde.querySelector('[data-g-sonra]').addEventListener('click', () => UI.closeModal(perde));
    perde.querySelector('[data-g-simdi]')?.addEventListener('click', UI.kilitli(async (e) => {
      e.target.disabled = true;
      try {
        await Api.post(API + '/baslat', { hedef: yeniSurumAdi(d) });
        UI.closeModal(perde);
        ilerlemeIzle(d);
      } catch (err) {
        e.target.disabled = false;
        UI.toast(err.message, 'error');
      }
    }));
  }

  const bekle = (ms) => new Promise((coz) => setTimeout(coz, ms));

  // Kurulum sunucuyu kapatıp yeniden açar: sunucu yeni sürümle dönünce sayfa yenilenir ve
  // "Bu sürümde ne değişti" penceresi açılır.
  async function ilerlemeIzle(d) {
    if (izleniyor) return;
    izleniyor = true;
    const onceki = await Api.get('/api/sistem/surum').catch(() => ({}));
    const imza = (s) => [s.surum, s.etiket, s.commit].join('|');
    const perde = UI.openModal(`
      <h3>${UI.esc(WebDil.t('Eczam güncelleniyor'))}</h3>
      <p data-g-asama role="status" aria-live="polite"></p>
      <progress data-g-ilerleme max="${ASAMALAR.length}" value="0" style="width:100%"></progress>
      <p class="form-ipucu">${UI.esc(WebDil.t('Bu pencereyi kapatmayın; işlem bitince sayfa kendiliğinden yenilenir.'))}</p>
      <div class="modal-actions" data-g-eylem hidden><button type="button" data-g-kapat>${UI.esc(WebDil.t('Kapat'))}</button></div>`, { rol: 'alertdialog' });
    const yaz = (metin, adim) => {
      perde.querySelector('[data-g-asama]').textContent = metin;
      if (adim >= 0) perde.querySelector('[data-g-ilerleme]').value = adim + 1;
    };
    perde.querySelector('[data-g-kapat]').addEventListener('click', () => UI.closeModal(perde));
    yaz(WebDil.t('Güncelleme başlatıldı') + ' (' + yeniSurumAdi(d) + ')', 0);
    const bitis = Date.now() + 20 * 60 * 1000;
    let kapandi = false;
    while (Date.now() < bitis) {
      await bekle(2000);
      if (!kapandi) {
        try {
          const s = await Api.get(API);
          if (s.islem?.asama === 'hata') {
            yaz(s.islem.mesaj || WebDil.t('Güncelleme durduruldu'), -1);
            perde.querySelector('[data-g-eylem]').hidden = false;
            izleniyor = false;
            rozetGuncelle(s);
            return;
          }
          if (s.islem) yaz(s.islem.mesaj, ASAMALAR.indexOf(s.islem.asama));
          if (s.islem?.asama === 'yeniden_basliyor') kapandi = true;
          continue;
        } catch {
          kapandi = true;
        }
      }
      yaz(WebDil.t('Eczam yeniden başlıyor…'), ASAMALAR.length - 1);
      try {
        const yanit = await fetch('/api/sistem/surum', { credentials: 'same-origin', cache: 'no-store' });
        if (yanit.status === 401) { location.reload(); return; }
        if (yanit.ok && imza(await yanit.json()) !== imza(onceki)) { location.reload(); return; }
      } catch { /* sunucu henüz açılmadı */ }
    }
    yaz(WebDil.t('Güncelleme uzun sürdü. Sistem Durumu sayfasındaki güncelleme geçmişine bakın.'), -1);
    perde.querySelector('[data-g-eylem]').hidden = false;
    izleniyor = false;
  }

  // Sistem sayfası: kurulu / son sürüm, son kontrol, son hata, geçmiş.
  async function kartCiz(kart) {
    if (!kart) return;
    kart.innerHTML = `<h3>${UI.esc(WebDil.t('Güncelleme'))}</h3><p class="form-ipucu" role="status">${UI.esc(WebDil.t('Yükleniyor…'))}</p>`;
    let d;
    try {
      d = await durumAl();
    } catch (err) {
      kart.querySelector('[role="status"]').textContent = err.message;
      return;
    }
    if (!kart.isConnected) return;
    const satir = (ad, deger) => `<tr><td style="color:var(--text-muted);width:34%">${UI.esc(ad)}</td><td>${UI.esc(deger ?? '-')}</td></tr>`;
    const durumMetni = { guncel: 'Program güncel', yeni_surum_var: 'Yeni sürüm var', kontrol_edilemedi: 'Kontrol edilemedi', bilinmiyor: 'Bilinmiyor' };
    const sonucMetni = { basarili: 'Başarılı', basarisiz: 'Başarısız' };
    kart.innerHTML = `
      <h3>${UI.esc(WebDil.t('Güncelleme'))}</h3>
      <p class="form-ipucu" data-ayar-aciklama>${UI.esc(WebDil.t('Eczam yeni sürümü açılışta ve 6 saatte bir kendisi denetler. Yönetici tek tıkla kurabilir; önce veritabanı yedeği alınır.'))}</p>
      <fieldset data-g-oto style="border:1px solid var(--border);border-radius:8px;padding:8px 12px;margin:8px 0">
        <legend>${UI.esc(WebDil.t('Güncelleme biçimi'))}</legend>
        <label style="display:block"><input type="radio" name="g-bicim" value="otomatik"> ${UI.esc(WebDil.t('Otomatik güncelleme'))}</label>
        <small class="form-ipucu" style="display:block;margin:0 0 6px 24px">${UI.esc(WebDil.t('Yeni sürüm, aşağıdaki saatlerde kasada işlem yokken kendiliğinden kurulur.'))}</small>
        <label style="display:block"><input type="radio" name="g-bicim" value="elle"> ${UI.esc(WebDil.t('Elle güncelleme'))}</label>
        <small class="form-ipucu" style="display:block;margin:0 0 6px 24px">${UI.esc(WebDil.t('Yalnızca “Şimdi güncelle” düğmesiyle kurulur.'))}</small>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap" data-g-pencere>
          <label for="g-bas">${UI.esc(WebDil.t('Saat aralığı'))}</label>
          <div class="g-saatler"><input type="time" id="g-bas" data-g-bas required><span aria-hidden="true">–</span><input type="time" data-g-bit required aria-label="${UI.esc(WebDil.t('Bitiş saati'))}"></div>
          <button type="button" class="secondary" data-g-pencere-kaydet>${UI.esc(WebDil.t('Saati kaydet'))}</button>
        </div>
        <p class="form-ipucu" data-g-oto-durum role="status" style="margin:6px 0 0"></p>
      </fieldset>
      <table><tbody>
        ${satir(WebDil.t('Kurulu sürüm'), d.kurulu_surum)}
        ${satir(WebDil.t('Son sürüm'), yeniSurumAdi(d) || (d.durum === 'guncel' ? d.kurulu_surum : '-'))}
        ${satir(WebDil.t('Durum'), WebDil.t(durumMetni[d.durum] || d.durum))}
        ${satir(WebDil.t('Kurulum türü'), WebDil.t(TUR[d.kurulum_turu] || TUR.bilinmiyor))}
        ${satir(WebDil.t('Son kontrol'), tarihYaz(d.son_kontrol))}
        ${satir(WebDil.t('Son hata'), d.son_hata || d.aciklama || '-')}
        ${d.islem ? satir(WebDil.t('Süren işlem'), d.islem.mesaj) : ''}
      </tbody></table>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
        <button type="button" class="secondary" data-g-kontrol>${UI.esc(WebDil.t('Şimdi kontrol et'))}</button>
        ${yonetici() && d.durum === 'yeni_surum_var' && !d.bekleyen && !['kuruluyor', 'yeniden_basliyor'].includes(d.islem?.asama) ? '<button type="button" class="secondary" data-g-ertele>30 dakika ertele</button>' : ''}
        ${d.durum === 'yeni_surum_var' ? `<button type="button" data-g-ac>${UI.esc(WebDil.t('Neler yeni / güncelle'))}</button>` : ''}
      </div>
      <h4 style="margin:14px 0 6px">${UI.esc(WebDil.t('Güncelleme geçmişi'))}</h4>
      ${d.gecmis.length ? `<table><thead><tr><th>${UI.esc(WebDil.t('Tarih'))}</th><th>${UI.esc(WebDil.t('Sürüm'))}</th><th>${UI.esc(WebDil.t('Sonuç'))}</th></tr></thead><tbody>
        ${d.gecmis.map((g) => `<tr><td>${UI.esc(tarihYaz(g.zaman))}</td><td>${UI.esc(g.eski || '?')} → ${UI.esc(g.yeni || '?')}${g.otomatik ? `<br><small class="form-ipucu">${UI.esc(WebDil.t('Otomatik'))}</small>` : ''}</td>
          <td><span class="badge ${g.sonuc === 'basarili' ? 'ok' : 'warn'}">${UI.esc(WebDil.t(sonucMetni[g.sonuc] || g.sonuc))}</span>${g.aciklama ? `<br><small class="form-ipucu">${UI.esc(g.aciklama)}</small>` : ''}</td></tr>`).join('')}
      </tbody></table>` : `<p class="form-ipucu">${UI.esc(WebDil.t('Henüz güncelleme yapılmadı.'))}</p>`}`;
    kart.querySelector('[data-g-kontrol]').addEventListener('click', UI.kilitli(async (e) => {
      e.target.disabled = true;
      try {
        rozetGuncelle(await Api.post(API + '/kontrol', {}));
        await kartCiz(kart);
      } catch (err) {
        e.target.disabled = false;
        UI.toast(err.message, 'error');
      }
    }));
    kart.querySelector('[data-g-ac]')?.addEventListener('click', () => pencereAc(d));
    kart.querySelector('[data-g-ertele]')?.addEventListener('click', UI.kilitli(async (e) => {
      e.target.disabled = true;
      try {
        rozetGuncelle(await Api.post(API + '/ertele', {}));
        await kartCiz(kart);
      } catch (err) {
        e.target.disabled = false;
        UI.toast(err.message, 'error');
      }
    }));
    otomatikCiz(kart, d);
  }

  function otomatikMetni(d) {
    const o = d.otomatik;
    if (!o) return '';
    const plan = o.sonraki_deneme ? ' Sonraki deneme (en erken): ' + tarihYaz(o.sonraki_deneme) + '.' : '';
    const erteleme = o.erteleme_bitis ? ' Erteleme bitişi: ' + tarihYaz(o.erteleme_bitis) + '.' : '';
    if (!o.acik) return WebDil.t('Elle güncelleme seçili: yeni sürüm yalnızca “Şimdi güncelle” ile kurulur.') + erteleme;
    const aralik = `${o.baslangic}–${o.bitis}`;
    if (o.engel) return WebDil.t('Otomatik güncelleme bekliyor') + ': ' + WebDil.t(o.engel.mesaj) + plan;
    if (o.erteleme_bitis) return 'Güncelleme ertelendi.' + plan;
    if (d.durum !== 'yeni_surum_var') return WebDil.t('Yeni sürüm çıktığında {aralik} arasında kendiliğinden kurulur.', { aralik });
    if (o.sonraki === 'simdi') return WebDil.t('Sonraki otomatik güncelleme: şimdi ({aralik} arasında)', { aralik });
    if (o.sonraki === 'bu_gece') return WebDil.t('Sonraki otomatik güncelleme: bu gece {aralik}', { aralik });
    return WebDil.t('Sonraki otomatik güncelleme: {aralik}', { aralik });
  }

  // Otomatik / elle seçimi: yalnız yönetici değiştirir; değişiklik hemen kaydedilir ve geçerli olur.
  function otomatikCiz(kart, d) {
    const alan = kart.querySelector('[data-g-oto]');
    if (!alan || !d.otomatik) {
      alan?.remove();
      return;
    }
    const o = d.otomatik;
    const durumYaz = (veri) => {
      const p = alan.querySelector('[data-g-oto-durum]');
      p.replaceChildren();
      if (veri.otomatik?.engel?.kod === 'durduruldu') p.append(eleman('span', WebDil.t('Dikkat'), 'badge warn'), ' ');
      p.append(otomatikMetni(veri));
    };
    for (const r of alan.querySelectorAll('input[name="g-bicim"]')) r.checked = (r.value === 'otomatik') === o.acik;
    alan.querySelector('[data-g-bas]').value = o.baslangic;
    alan.querySelector('[data-g-bit]').value = o.bitis;
    alan.querySelector('[data-g-pencere]').hidden = !o.acik;
    durumYaz(d);
    if (!yonetici()) {
      for (const g of alan.querySelectorAll('input, button')) g.disabled = true;
      alan.querySelector('[data-g-pencere-kaydet]').hidden = true;
      return;
    }
    const kaydet = async (govde) => {
      const ogeler = [...alan.querySelectorAll('input, button')];
      for (const g of ogeler) g.disabled = true;
      try {
        const yeni = await Api.put(API + '/otomatik', govde);
        rozetGuncelle(yeni);
        alan.querySelector('[data-g-pencere]').hidden = !yeni.otomatik.acik;
        durumYaz(yeni);
        UI.toast(WebDil.t('Güncelleme ayarı kaydedildi'), 'success');
      } catch (err) {
        UI.toast(err.message, 'error');
        for (const r of alan.querySelectorAll('input[name="g-bicim"]')) r.checked = (r.value === 'otomatik') === o.acik;
      } finally {
        for (const g of ogeler) g.disabled = false;
      }
    };
    for (const r of alan.querySelectorAll('input[name="g-bicim"]')) {
      r.addEventListener('change', () => {
        if (!r.checked) return;
        o.acik = r.value === 'otomatik';
        kaydet({ acik: o.acik });
      });
    }
    alan.querySelector('[data-g-pencere-kaydet]').addEventListener('click', () => {
      const baslangic = alan.querySelector('[data-g-bas]').value;
      const bitis = alan.querySelector('[data-g-bit]').value;
      if (!baslangic || !bitis || baslangic === bitis) {
        UI.toast(WebDil.t('Geçerli bir saat aralığı girin.'), 'error');
        return;
      }
      kaydet({ baslangic, bitis });
    });
  }

  function baslat(k) {
    kullanici = k;
    // Diğer ekranlara müdahale etmeden açık ve saklanmış işleri bildirir.
    // Arka plandaki sekmeler de satış bitene kadar korumayı yeniler.
    const istemci = Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, '0')).join('');
    let sonAcik = false;
    const isEkranlari = new Set(['satis', 'ilaclar', 'ilac-karti', 'mal-kabul', 'faturalar', 'sayimlar', 'raf-sayim', 'transferler']);
    const bildir = (yenile = false) => {
      const ekran = location.hash.slice(1).split('?')[0];
      const sakli = [...document.querySelectorAll('[data-sakli-sayfa]')].some((e) => isEkranlari.has(e.dataset.sakliSayfa));
      const acik = isEkranlari.has(ekran) || sakli || Boolean(document.querySelector('#hs-ara'));
      if (!acik && !sonAcik) return;
      if (!yenile && acik === sonAcik) return;
      sonAcik = acik;
      // Arka plan bildirimi sayfanın işi sayılırsa geçişte liste gereksiz saklanır.
      SayfaIsleri.baglantisiz(() => Api.post(API + '/etkinlik', { istemci, acik })).catch(() => {});
    };
    bildir();
    window.addEventListener('hashchange', () => bildir());
    new MutationObserver(() => bildir()).observe(document.body, { childList: true, subtree: true });
    setInterval(() => bildir(true), 60 * 1000);
    if (!gorebilir()) return;
    setTimeout(() => durumAl().catch(() => {}), 3000);
    // Durum sunucu önbelleğinden gelir (GitHub'a gitmez); saatte bir rozet tazelenir.
    setInterval(() => durumAl().catch(() => {}), 60 * 60 * 1000);
  }

  return { baslat, kartCiz, pencereAc, notlarCiz };
})();
