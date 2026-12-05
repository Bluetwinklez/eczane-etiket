// Menu gruplara ayrilir; grup basliklari yalnizca gorunur ogesi olan gruplar icin cizilir
const NAV = [
  { key: 'anasayfa', label: 'Ana Sayfa', grup: '' },
  { key: 'satis', label: 'Satış (POS)', grup: 'Satış' },
  { key: 'recete-oku', label: 'Reçete Oku', grup: 'Satış' },
  { key: 'iadeler', label: 'Satış İadeleri', grup: 'Satış', roles: ['admin', 'eczaci'] },
  { key: 'kasa-kapanisi', label: 'Kasa Kapanışı', grup: 'Satış' },
  { key: 'kampanyalar', label: 'Kampanyalar', grup: 'Satış' },
  { key: 'veresiye', label: 'Veresiye Defteri', grup: 'Satış' },
  { key: 'ilaclar', label: 'İlaçlar', grup: 'Stok' },
  { key: 'stok', label: 'Stok Hareketleri', grup: 'Stok' },
  { key: 'mal-kabul', label: 'Mal Kabul', grup: 'Stok', roles: ['admin', 'eczaci'] },
  { key: 'faturalar', label: 'Alış Faturaları', grup: 'Stok', roles: ['admin', 'eczaci'] },
  { key: 'siparisler', label: 'Siparişler', grup: 'Stok', roles: ['admin', 'eczaci'] },
  { key: 'tedarikciler', label: 'Tedarikçiler', grup: 'Stok' },
  { key: 'sayim', label: 'Stok Sayımı', grup: 'Stok', roles: ['admin', 'eczaci'] },
  { key: 'transferler', label: 'Şube Transferleri', grup: 'Stok', roles: ['admin', 'eczaci'] },
  { key: 'etiketler', label: 'Raf Etiketleri', grup: 'Stok' },
  { key: 'kalite', label: 'Kalite & Soğuk Zincir', grup: 'Stok' },
  { key: 'depo-iade', label: 'Depoya İade', grup: 'Stok', roles: ['admin', 'eczaci'] },
  { key: 'musteriler', label: 'Müşteriler', grup: 'Müşteri & Eczacılık' },
  { key: 'hatirlatmalar', label: 'İlaç Hatırlatmaları', grup: 'Müşteri & Eczacılık' },
  { key: 'istekler', label: 'İstek / Eksik Defteri', grup: 'Müşteri & Eczacılık' },
  { key: 'emanetler', label: 'Emanet Defteri', grup: 'Müşteri & Eczacılık', roles: ['admin', 'eczaci'] },
  { key: 'ilac-karti', label: 'İlaç Kartı', grup: 'Stok' },
  { key: 'gezgin', label: 'Kategori Gezgini', grup: 'Stok' },
  { key: 'karsilastir', label: 'Müstahzar Karşılaştırma', grup: 'Stok' },
  { key: 'ilac-tespit', label: 'İlaç Tespit', grup: 'Müşteri & Eczacılık' },
  { key: 'hesaplamalar', label: 'Hesaplamalar', grup: 'Müşteri & Eczacılık' },
  { key: 'hasta-takip', label: 'Hasta Takibi', grup: 'Müşteri & Eczacılık' },
  { key: 'sut', label: 'SUT / ICD-10', grup: 'Müşteri & Eczacılık' },
  { key: 'its', label: 'İTS Defteri', grup: 'Müşteri & Eczacılık', roles: ['admin', 'eczaci'] },
  { key: 'etkilesimler', label: 'İlaç Etkileşimleri', grup: 'Müşteri & Eczacılık' },
  { key: 'bildirimler', label: 'Bildirimler / SMS', grup: 'Müşteri & Eczacılık' },
  { key: 'raporlar', label: 'Raporlar', grup: 'Rapor', roles: ['admin', 'eczaci'] },
  { key: 'analiz', label: 'Satış Analizi & Hedef', grup: 'Rapor' },
  { key: 'muhasebe', label: 'Muhasebe', grup: 'Rapor', roles: ['admin', 'eczaci'] },
  { key: 'e-arsiv', label: 'e-Arşiv Faturalar', grup: 'Rapor', roles: ['admin', 'eczaci'] },
  { key: 'giderler', label: 'Giderler', grup: 'Rapor', roles: ['admin', 'eczaci'] },
  { key: 'gorevler', label: 'Görevler', grup: 'Ekip' },
  { key: 'vardiya', label: 'Vardiya Çizelgesi', grup: 'Ekip' },
  { key: 'nobetler', label: 'Nöbetçi Takvimi', grup: 'Ekip' },
  { key: 'kullanicilar', label: 'Kullanıcılar', grup: 'Yönetim', roles: ['admin'] },
  { key: 'subeler', label: 'Şubeler', grup: 'Yönetim', roles: ['admin'] },
  { key: 'yedekleme', label: 'Yedekleme', grup: 'Yönetim', roles: ['admin'] },
  { key: 'veri-tasima', label: 'Veri Taşıma', grup: 'Yönetim', roles: ['admin'] },
  { key: 'islem-kaydi', label: 'İşlem Kaydı', grup: 'Yönetim', roles: ['admin'] },
  { key: 'sistem', label: 'Sistem Durumu', grup: 'Yönetim', roles: ['admin'] },
  { key: 'destek', label: 'Destek / Hata Bildir', grup: 'Yönetim' }
];

const TITLES = {
  anasayfa: 'Ana Sayfa',
  ilaclar: 'İlaçlar',
  stok: 'Stok Hareketleri',
  sayim: 'Stok Sayımı',
  transferler: 'Şubeler Arası Transfer',
  etiketler: 'Raf / Fiyat Etiketleri',
  kalite: 'Kalite: Soğuk Zincir, Geri Çağırma, İmha',
  'depo-iade': 'Depoya İade (miadı yaklaşanlar)',
  satis: 'Satış (POS)',
  'recete-oku': 'Reçete Oku (fotoğraftan)',
  iadeler: 'Satış İadeleri',
  musteriler: 'Müşteriler',
  hatirlatmalar: 'İlaç Bitiş Hatırlatmaları',
  istekler: 'İstek / Eksik Defteri',
  emanetler: 'Emanet İlaç Defteri',
  tedarikciler: 'Tedarikçiler',
  siparisler: 'Siparişler',
  'mal-kabul': 'Mal Kabul (İrsaliye / Fatura)',
  faturalar: 'Alış Faturaları (taranan + e-Fatura)',
  raporlar: 'Raporlar',
  analiz: 'Satış Analizi ve Hedef',
  'kasa-kapanisi': 'Kasa Kapanışı',
  'ilac-karti': 'İlaç Kartı',
  gezgin: 'Kategori Gezgini',
  karsilastir: 'Müstahzar Karşılaştırma',
  'ilac-tespit': 'İlaç Tespit',
  hesaplamalar: 'Hesaplamalar',
  'hasta-takip': 'Hasta Takibi (rapor ve ölçüm)',
  sut: 'SUT / ICD-10 muafiyet ve SGK listeleri',
  its: 'İTS / Karekod Defteri',
  muhasebe: 'Muhasebe',
  'e-arsiv': 'e-Arşiv Faturalar',
  giderler: 'Giderler',
  kampanyalar: 'Kampanyalar',
  veresiye: 'Veresiye Defteri',
  etkilesimler: 'İlaç Etkileşimleri',
  gorevler: 'Görevler',
  nobetler: 'Nöbetçi Takvimi',
  vardiya: 'Personel Vardiya Çizelgesi',
  bildirimler: 'Bildirimler',
  kullanicilar: 'Kullanıcılar',
  subeler: 'Şubeler',
  yedekleme: 'Yedekleme',
  'veri-tasima': 'Veri Taşıma (başka programdan aktar)',
  'islem-kaydi': 'İşlem Kaydı',
  sistem: 'Sistem Durumu',
  destek: 'Destek / Hata Bildir'
};

let CURRENT_USER = null;

function menuIcinRolUygunMu(item) {
  return !item.roles || item.roles.includes(CURRENT_USER.rol);
}

function navOlustur() {
  const nav = document.getElementById('nav');
  let sonGrup = null;
  nav.innerHTML = NAV.filter(menuIcinRolUygunMu)
    .map((item) => {
      const baslik = item.grup && item.grup !== sonGrup ? `<div class="nav-grup">${item.grup}</div>` : '';
      sonGrup = item.grup;
      return `${baslik}<a href="#${item.key}" data-key="${item.key}" title="${item.label}">${Ikon.svg(item.key)}<span>${item.label}</span></a>`;
    })
    .join('');
}

// Telefondaki alt sekme cubugu: en sik kullanilan sayfalar + tum menuyu acan dugme
const ALT_CUBUK = ['anasayfa', 'satis', 'ilaclar', 'musteriler'];
function altCubukOlustur() {
  const cubuk = document.getElementById('alt-cubuk');
  cubuk.innerHTML =
    ALT_CUBUK.map((k) => NAV.find((n) => n.key === k))
      .filter((n) => n && menuIcinRolUygunMu(n))
      .map((n) => `<a href="#${n.key}" data-key="${n.key}" aria-label="${n.label}">${Ikon.svg(n.key)}<span>${n.label}</span></a>`)
      .join('') +
    `<button type="button" class="alt-menu" id="alt-menu-btn" aria-label="Tüm menü">${Ikon.svg('menu')}</button>`;
  document.getElementById('alt-menu-btn').addEventListener('click', () => cekmeceAc(true));
}

function cekmeceAc(acik) {
  document.body.classList.toggle('cekmece-acik', acik);
  document.getElementById('menu-ac-btn').setAttribute('aria-expanded', String(acik));
}

function aktifLinkiGuncelle(key) {
  document.querySelectorAll('#alt-cubuk a').forEach((a) => a.classList.toggle('aktif', a.dataset.key === key));
  let hedef = null;
  document.querySelectorAll('#nav a').forEach((a) => {
    const aktif = a.dataset.key === key;
    if (aktif && !a.classList.contains('active')) {
      // Ikon "ziplama" animasyonu yalnizca yeni secilen ogede bir kez oynar
      a.classList.remove('yeni-aktif');
      void a.offsetWidth;
      a.classList.add('yeni-aktif');
    }
    a.classList.toggle('active', aktif);
    if (aktif) hedef = a;
  });
  if (hedef) gostergeyiTasi(hedef, true);
}

// Secili ogeyi isaretleyen hapi tasir: once eski ve yeni ogeyi kapsayacak
// kadar uzar ("uzat"), sonra yeni ogenin ustune yaylanarak oturur ("otur").
let gostergeZamanlayici = null;
function gostergeyiTasi(hedef, animasyonlu) {
  const nav = document.getElementById('nav');
  let gosterge = nav.querySelector('.nav-gosterge');
  if (!gosterge) {
    gosterge = document.createElement('div');
    gosterge.className = 'nav-gosterge';
    gosterge.setAttribute('aria-hidden', 'true');
    nav.prepend(gosterge);
  }
  if (getComputedStyle(gosterge).display === 'none') return; // mobil yerlesim
  const ust = hedef.offsetTop, boy = hedef.offsetHeight;
  const eskiUst = parseFloat(gosterge.style.top), eskiBoy = parseFloat(gosterge.style.height);
  clearTimeout(gostergeZamanlayici);

  if (!animasyonlu || !eskiBoy || eskiUst === ust) {
    delete gosterge.dataset.faz;
    gosterge.style.top = ust + 'px';
    gosterge.style.height = boy + 'px';
  } else {
    const bas = Math.min(eskiUst, ust);
    const son = Math.max(eskiUst + eskiBoy, ust + boy);
    gosterge.dataset.faz = 'uzat';
    gosterge.style.top = bas + 'px';
    gosterge.style.height = son - bas + 'px';
    gostergeZamanlayici = setTimeout(() => {
      gosterge.dataset.faz = 'otur';
      gosterge.style.top = ust + 'px';
      gosterge.style.height = boy + 'px';
    }, 150);
  }
  const navKutu = nav.getBoundingClientRect(), ogeKutu = hedef.getBoundingClientRect();
  if (ogeKutu.top < navKutu.top || ogeKutu.bottom > navKutu.bottom) hedef.scrollIntoView({ block: 'nearest' });
}

function gostergeyiYenile() {
  const aktif = document.querySelector('#nav a.active');
  if (aktif) gostergeyiTasi(aktif, false);
}

const VIEW_MAP = {
  anasayfa: AnaSayfaView,
  ilaclar: () => Views.ilaclar,
  stok: () => Views.stok,
  sayim: () => Views.sayim,
  transferler: () => Views.transferler,
  etiketler: () => Views.etiketler,
  kalite: () => Views.kalite,
  'depo-iade': () => Views.depoIade,
  satis: () => Views.satis,
  'recete-oku': () => Views.receteOku,
  iadeler: () => Views.iadeler,
  musteriler: () => Views.musteriler,
  hatirlatmalar: () => Views.hatirlatmalar,
  istekler: () => Views.istekler,
  emanetler: () => Views.emanetler,
  tedarikciler: () => Views.tedarikciler,
  siparisler: () => Views.siparisler,
  'mal-kabul': () => Views.malKabul,
  faturalar: () => Views.faturalar,
  raporlar: () => Views.raporlar,
  analiz: () => Views.analiz,
  'kasa-kapanisi': () => Views.kasaKapanisi,
  'ilac-karti': () => Views.ilacKarti,
  gezgin: () => Views.gezgin,
  karsilastir: () => Views.karsilastir,
  'ilac-tespit': () => Views.ilacTespit,
  hesaplamalar: () => Views.hesaplamalar,
  'hasta-takip': () => Views.hastaTakip,
  sut: () => Views.sut,
  its: () => Views.its,
  muhasebe: () => Views.muhasebe,
  'e-arsiv': () => Views.eArsiv,
  giderler: () => Views.giderler,
  kampanyalar: () => Views.kampanyalar,
  veresiye: () => Views.veresiye,
  etkilesimler: () => Views.etkilesimler,
  gorevler: () => Views.gorevler,
  nobetler: () => Views.nobetler,
  vardiya: () => Views.vardiya,
  bildirimler: () => Views.bildirimler,
  kullanicilar: () => Views.kullanicilar,
  subeler: () => Views.subeler,
  yedekleme: () => Views.yedekleme,
  'veri-tasima': () => Views.veriTasima,
  'islem-kaydi': () => Views.islemKaydi,
  sistem: () => Views.sistem,
  destek: () => Views.destek
};

async function rotayiRenderEt() {
  let key = (location.hash || '#anasayfa').slice(1);
  const navItem = NAV.find((n) => n.key === key);
  if (!navItem || !menuIcinRolUygunMu(navItem)) {
    key = 'anasayfa';
  }

  aktifLinkiGuncelle(key);
  document.getElementById('page-title').textContent = TITLES[key] || '';

  // Icerik alani her sayfa gecisinde yenisiyle degistirilir: gorunumlerin
  // container'a ekledigi olay dinleyicileri sayfalar arasi birikmesin
  // (aksi halde bir sayfadaki 'Sil' dugmesi onceki sayfanin kodunu da tetikler)
  // Onceki sayfada acik kalan pencereler yeni sayfanin ustunde kalmasin
  document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove());
  const eskiContent = document.getElementById('content');
  const content = eskiContent.cloneNode(false);
  eskiContent.replaceWith(content);
  const view = typeof VIEW_MAP[key] === 'function' ? VIEW_MAP[key]() : VIEW_MAP[key];
  if (!view) {
    content.innerHTML = '<div class="empty-state">Bu sayfa henüz hazır değil.</div>';
    return;
  }
  try {
    await view.render(content, { user: CURRENT_USER });
  } catch (err) {
    content.innerHTML = `<div class="empty-state">Hata: ${UI.esc(err.message)}</div>`;
  }
}

async function init() {
  try {
    const { user } = await Api.get('/api/auth/me');
    if (user.sifre_degistirilmeli || user.iki_adim_kurulum_gerekli) {
      window.location.href = 'login.html';
      return;
    }
    CURRENT_USER = user;
  } catch {
    return; // Api.get zaten login sayfasina yonlendirir
  }

  document.getElementById('user-name').textContent = CURRENT_USER.ad_soyad;
  document.getElementById('user-rol').textContent = CURRENT_USER.rol;
  document.getElementById('user-avatar').textContent = AnaSayfaView.basHarfler(CURRENT_USER.ad_soyad);
  document.getElementById('logo-yer').innerHTML = Ikon.logo();
  document.getElementById('cp-ikon').innerHTML = Ikon.svg('ara');
  document.getElementById('zil-ikon').innerHTML = Ikon.svg('zil');
  navOlustur();
  altCubukOlustur();
  const menuAcBtn = document.getElementById('menu-ac-btn');
  menuAcBtn.innerHTML = Ikon.svg('menu');
  menuAcBtn.addEventListener('click', () => cekmeceAc(!document.body.classList.contains('cekmece-acik')));
  document.getElementById('cekmece-perde').addEventListener('click', () => cekmeceAc(false));
  window.addEventListener('hashchange', () => cekmeceAc(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cekmeceAc(false); });

  // Kullanici menusu (tema, sifre, cikis): disari tiklayinca ve sayfa degisince kapanir
  const kullaniciBtn = document.getElementById('kullanici-btn');
  const kullaniciMenu = document.getElementById('kullanici-menu');
  const menuKapat = () => {
    kullaniciMenu.hidden = true;
    kullaniciBtn.setAttribute('aria-expanded', 'false');
  };
  kullaniciBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    kullaniciMenu.hidden = !kullaniciMenu.hidden;
    kullaniciBtn.setAttribute('aria-expanded', String(!kullaniciMenu.hidden));
  });
  document.addEventListener('click', (e) => {
    if (!kullaniciMenu.hidden && !kullaniciMenu.contains(e.target)) menuKapat();
  });
  window.addEventListener('hashchange', menuKapat);

  const temaBtn = document.getElementById('tema-btn');
  const temaButonMetniGuncelle = () => {
    temaBtn.innerHTML = UI.temaAktifMi() ? `${Ikon.svg('gunes')} Aydınlık Tema` : `${Ikon.svg('ay')} Karanlık Tema`;
  };
  temaButonMetniGuncelle();
  temaBtn.addEventListener('click', () => {
    UI.temaDegistir();
    temaButonMetniGuncelle();
  });
  document.getElementById('sifre-btn').insertAdjacentHTML('afterbegin', Ikon.svg('anahtar') + ' ');
  document.getElementById('gorunum-btn').insertAdjacentHTML('afterbegin', Ikon.svg('gorunum') + ' ');
  document.getElementById('kisayol-btn').insertAdjacentHTML('afterbegin', Ikon.svg('klavye') + ' ');
  document.getElementById('kilitle-btn').insertAdjacentHTML('afterbegin', Ikon.svg('kilit') + ' ');
  document.getElementById('gorunum-btn').addEventListener('click', () => {
    menuKapat();
    SistemAraclari.gorunumAc();
  });
  document.getElementById('kisayol-btn').addEventListener('click', () => {
    menuKapat();
    SistemAraclari.kisayollariGoster();
  });
  document.getElementById('kilitle-btn').addEventListener('click', () => {
    menuKapat();
    SistemAraclari.kilitle();
  });
  window.addEventListener('eczanem:tema', temaButonMetniGuncelle);
  document.getElementById('logout-btn').insertAdjacentHTML('afterbegin', Ikon.svg('cikis') + ' ');

  document.getElementById('cp-ac-btn').addEventListener('click', () => CommandPalette.ac());

  document.getElementById('sifre-btn').addEventListener('click', () => {
    menuKapat();
    const modal = UI.openModal(`
      <h3>Şifremi Değiştir</h3>
      <form id="sifre-degistir-form">
        <div><label>Mevcut şifre</label><input name="mevcut" type="password" autocomplete="current-password" required /></div>
        <div style="margin-top:10px"><label>Yeni şifre</label><input name="yeni" type="password" autocomplete="new-password" minlength="8" required /></div>
        <div style="margin-top:10px"><label>Yeni şifre (tekrar)</label><input name="yeni2" type="password" autocomplete="new-password" minlength="8" required /></div>
        <p class="sifre-kural">En az 8 karakter, en az bir harf ve bir rakam. Diğer cihazlardaki oturumlarınız kapatılır.</p>
        <div class="modal-actions">
          <button type="button" class="secondary" data-action="kapat">Vazgeç</button>
          <button type="submit">Değiştir</button>
        </div>
      </form>
    `);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('#sifre-degistir-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      if (fd.get('yeni') !== fd.get('yeni2')) {
        UI.toast('Yeni şifreler eşleşmiyor', 'error');
        return;
      }
      try {
        await Api.post('/api/auth/sifre-degistir', { mevcut_sifre: fd.get('mevcut'), yeni_sifre: fd.get('yeni') });
        UI.toast('Şifreniz değiştirildi', 'success');
        UI.closeModal(modal);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });
  });

  document.getElementById('oturumlar-btn').addEventListener('click', async () => {
    menuKapat();
    try {
      const liste = await Api.get('/api/auth/oturumlar');
      const modal = UI.openModal(`
        <h3>Açık oturumlarım</h3>
        <table><thead><tr><th>Cihaz / tarayıcı</th><th>IP</th><th>Son etkinlik</th><th></th></tr></thead>
        <tbody>${liste.map((o) => `<tr>
          <td>${UI.esc(o.tarayici || 'Bilinmiyor')}${o.mevcut ? ' · Bu cihaz' : ''}</td>
          <td>${UI.esc(o.ip || 'Bilinmiyor')}</td>
          <td>${o.son_etkinlik ? new Date(o.son_etkinlik).toLocaleString('tr-TR') : 'Bilinmiyor'}</td>
          <td><button type="button" class="secondary" data-oturum="${UI.esc(o.kod)}">Kapat</button></td>
        </tr>`).join('')}</tbody></table>
        <div class="modal-actions"><button type="button" class="danger" data-oturum="tumu">Tüm oturumları kapat</button></div>
      `);
      modal.addEventListener('click', async (e) => {
        const dugme = e.target.closest('[data-oturum]');
        if (!dugme) return;
        const kod = dugme.dataset.oturum;
        const tumu = kod === 'tumu';
        if (tumu && !(await UI.confirmSil('Bu cihaz dahil tüm oturumlarınız kapatılsın mı?'))) return;
        try {
          await Api.del('/api/auth/oturumlar' + (tumu ? '' : '/' + encodeURIComponent(kod)));
          if (tumu || liste.some((o) => o.kod === kod && o.mevcut)) window.location.href = 'login.html';
          else dugme.closest('tr').remove();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  });

  // Iki adimli dogrulama: Google/Microsoft Authenticator ile 6 haneli kod
  document.getElementById('iki-adim-btn').insertAdjacentHTML('afterbegin', Ikon.svg('kilit') + ' ');
  document.getElementById('iki-adim-btn').addEventListener('click', async () => {
    menuKapat();
    let d;
    try {
      d = await Api.get('/api/auth/iki-adim');
    } catch (err) {
      return UI.toast(err.message, 'error');
    }
    if (d.aktif) {
      const m = UI.openModal(`<h3>🔐 İki adımlı giriş açık</h3>
        <p>Girişte şifrenizden sonra doğrulama uygulamasındaki kod istenir. Kalan yedek kod: <b>${d.yedek_kalan}</b>.</p>
        <form id="ia-kapat-form"><label>Kapatmak için şifreniz</label><input name="sifre" type="password" autocomplete="current-password" required />
        <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Vazgeç</button><button type="submit" class="danger">İki adımlı girişi kapat</button></div></form>`);
      m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
      m.querySelector('#ia-kapat-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await Api.post('/api/auth/iki-adim/kapat', { sifre: new FormData(e.target).get('sifre') });
          UI.toast('İki adımlı giriş kapatıldı', 'success');
          UI.closeModal(m);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
      return;
    }
    let k;
    try {
      k = await Api.post('/api/auth/iki-adim/baslat');
    } catch (err) {
      return UI.toast(err.message, 'error');
    }
    const m = UI.openModal(`<h3 class="modal-genis">🔐 İki adımlı giriş kur</h3>
      <ol style="padding-left:18px;line-height:1.7;margin-top:0">
        <li>Telefona <b>Google Authenticator</b> ya da <b>Microsoft Authenticator</b> uygulamasını kurun.</li>
        <li>Uygulamada "+" → <b>QR kodu tara</b> ile aşağıdaki kodu okutun (ya da "kurulum anahtarı gir" ile anahtarı yazın).</li>
        <li>Uygulamanın gösterdiği 6 haneli kodu girip onaylayın.</li></ol>
      <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
        <div id="ia-qr" style="width:200px;height:200px;background:#fff;border-radius:12px;display:grid;place-items:center;padding:8px"><small class="form-ipucu">QR hazırlanıyor…</small></div>
        <div style="flex:1;min-width:200px"><label>Kurulum anahtarı</label><code style="display:block;font-size:15px;letter-spacing:1px;word-break:break-all;padding:8px;background:var(--surface-2);border-radius:8px">${k.sir.replace(/(.{4})/g, '$1 ').trim()}</code>
          <form id="ia-form" style="margin-top:10px"><label>Uygulamadaki kod</label><input name="kod" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456" required style="font-size:20px;letter-spacing:4px" />
          <div class="modal-actions" style="justify-content:flex-start"><button type="submit">Etkinleştir</button><button type="button" class="secondary" data-action="kapat">Vazgeç</button></div></form></div>
      </div>`);
    m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
    // QR: mobil arayuzdeki ZXing kutuphanesiyle (sunucuya istek gitmez)
    const qrCiz = () => {
      try {
        const svg = new ZXing.BrowserQRCodeSvgWriter().write(k.otpauth, 184, 184);
        const kutu = m.querySelector('#ia-qr');
        kutu.innerHTML = '';
        kutu.appendChild(svg);
      } catch {
        m.querySelector('#ia-qr').innerHTML = '<small class="form-ipucu">QR çizilemedi; anahtarı elle girin.</small>';
      }
    };
    if (window.ZXing) qrCiz();
    else {
      const sc = document.createElement('script');
      sc.src = 'mobil/vendor/zxing.min.js';
      sc.onload = qrCiz;
      sc.onerror = qrCiz;
      document.head.appendChild(sc);
    }
    m.querySelector('#ia-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const r = await Api.post('/api/auth/iki-adim/etkinlestir', { kod: new FormData(e.target).get('kod') });
        m.querySelector('.modal').innerHTML = `<h3>✅ İki adımlı giriş açıldı</h3>
          <p>Telefonunuzu kaybederseniz bu <b>yedek kodlarla</b> girebilirsiniz (her biri bir kez). Yazdırıp güvenli bir yerde saklayın; bir daha gösterilmez.</p>
          <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:6px;font-family:monospace;font-size:16px;padding:10px;background:var(--surface-2);border-radius:10px">${r.yedek_kodlar.map((x) => `<span>${x}</span>`).join('')}</div>
          <div class="modal-actions"><button class="secondary" id="ia-yazdir">Yazdır</button><button data-action="tamam">Kaydettim</button></div>`;
        m.querySelector('[data-action="tamam"]').addEventListener('click', () => UI.closeModal(m));
        m.querySelector('#ia-yazdir').addEventListener('click', () => window.print());
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });
  });

  document.getElementById('logout-btn').addEventListener('click', async () => {
    await Api.post('/api/auth/logout');
    window.location.href = 'login.html';
  });

  window.addEventListener('hashchange', rotayiRenderEt);
  // Yazi tipi yuklenince veya pencere boyutu degisince oge yukseklikleri degisebilir
  window.addEventListener('resize', gostergeyiYenile);
  if (document.fonts) document.fonts.ready.then(gostergeyiYenile);
  BildirimMerkezi.baslat();
  SistemAraclari.baslat(CURRENT_USER);
  rotayiRenderEt();
}

init();
