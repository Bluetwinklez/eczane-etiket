// Eczam Mobil — tek dosyalik istemci: hash yonlendirme, ekranlar, tarama, cevrimdisi kuyruk.
(() => {
  'use strict';

  window.webkit?.messageHandlers?.eczamAcilis?.postMessage({ asama: 'mobil_js_baslangici', ms: performance.now() });

  // ---------- Yardimcilar ----------
  const YEREL = (window.EczamDil && window.EczamDil.yerel) || 'tr-TR';
  const $ = (s, k = document) => k.querySelector(s);
  const esc = (m) => String(m ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ondalik = (n) => (Number(n) || 0).toLocaleString(YEREL, { maximumFractionDigits: 2 });
  // Masaüstüyle aynı yazılış: Türkçe "114,70 TL", İngilizce "TRY 114.70"
  const ingilizce = !YEREL.startsWith('tr');
  const PARA = new Intl.NumberFormat(YEREL, ingilizce ? { style: 'currency', currency: 'TRY', currencyDisplay: 'code' } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const tl = (n) => PARA.format(Math.abs(Number(n) || 0) < 0.005 ? 0 : Number(n)) + (ingilizce ? '' : ' TL');
  const tlKisa = (n) => {
    n = Number(n) || 0;
    const kisa = n >= 1000 ? (n / 1000).toLocaleString(YEREL, { maximumFractionDigits: 1 }) + (ingilizce ? 'K' : 'B') : Math.round(n).toLocaleString(YEREL);
    return ingilizce ? 'TRY ' + kisa : kisa + ' TL';
  };
  const baslar = (ad) => String(ad || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toLocaleUpperCase('tr-TR')).join('');
  const yerel = (key, varsayilan) => {
    try {
      const v = localStorage.getItem(key);
      return v === null ? varsayilan : JSON.parse(v);
    } catch {
      return varsayilan;
    }
  };
  const yerelYaz = (key, v) => {
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch { /* İsteğe bağlı işlem başarısız olduğunda akış devam eder. */ }
  };

  const sistemTemasi = window.matchMedia?.('(prefers-color-scheme: dark)');
  const temaAnahtari = 'eczanem-tema';
  function mobilTemaOku() {
    try {
      const kayit = localStorage.getItem(temaAnahtari);
      if (kayit === 'light' || kayit === 'dark') return kayit;
    } catch { /* Cihaz teması kullanılır. */ }
    return 'sistem';
  }
  function mobilTemaUygula() {
    const tema = mobilTemaOku();
    const koyu = tema === 'dark' || (tema === 'sistem' && sistemTemasi?.matches);
    document.documentElement.setAttribute('data-theme', koyu ? 'dark' : 'light');
    const asistan = document.body.classList.contains('ai-zemin');
    const renk = koyu ? (asistan ? '#0f2236' : '#0c1622') : (asistan ? '#dceefc' : '#eaf3fa');
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', renk));
  }
  sistemTemasi?.addEventListener?.('change', mobilTemaUygula);
  mobilTemaUygula();

  const IKON = {
    arti: '<path d="M12 5v14M5 12h14"/>',
    ileri: '<path d="m9 5 7 7-7 7"/>',
    ok: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
    yardim: '<circle cx="12" cy="12" r="9"/><path d="M9.3 9a2.8 2.8 0 1 1 4 2.5c-.8.4-1.3 1.1-1.3 2M12 17h.01"/>',
    bulut: '<path d="M7 18a4 4 0 0 1-.5-8 6 6 0 0 1 11-1 4.5 4.5 0 0 1-.5 9H7Z"/><path d="m9 13 2 2 4-4"/>',
    uyari: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 4h.01"/>',
    not: '<path d="M13 20H5V4h14v10l-6 6Zm0 0v-6h6M8 8h8M8 11h5"/>',
    ev: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-6h4v6"/>',
    grafik: '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
    tara: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M7 12h10"/>',
    kutu: '<path d="M21 8 12 3 3 8v8l9 5 9-5Z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/>',
    zil: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/>',
    geri: '<path d="m15 6-6 6 6 6"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h10"/>',
    ara: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    kapat: '<path d="M6 6l12 12M18 6 6 18"/>',
    sepet: '<path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L21 8H6"/><circle cx="9" cy="20" r="1.2"/><circle cx="18" cy="20" r="1.2"/>',
    kisi: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.6.8 2.6 2.6 3 5.2"/>',
    liste: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2"/>',
    kasa: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/><circle cx="12" cy="14.5" r="2"/>',
    iade: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    hesap: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h2M12 11h2M16 11h0M8 15h2M12 15h2M8 18h8"/>',
    kamyon: '<path d="M2 6h11v10H2zM13 10h4l3 3v3h-7"/><circle cx="6" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>',
    kamera: '<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11H3V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.5"/>',
    galeri: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9.5" r="1.6"/><path d="m4 18 5-5 4 4 3-3 4 4"/>',
    fatura: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h4"/>',
    siparis: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
    ai: '<path d="M12 3.5 13.6 8a2 2 0 0 0 1.2 1.2L19.5 11l-4.7 1.7a2 2 0 0 0-1.2 1.2L12 18.5l-1.6-4.6a2 2 0 0 0-1.2-1.2L4.5 11l4.7-1.8A2 2 0 0 0 10.4 8Z"/><path d="M19 3v3M17.5 4.5h3M5 17v3M3.5 18.5h3"/>',
    gonder: '<path d="M4 12 20 4l-6 16-2.5-6.5Z"/><path d="m11.5 13.5 3-3"/>',
    raf: '<path d="M4 3v18M20 3v18M4 9h16M4 15h16"/><path d="M7 9V6h3v3M13 15v-3h4v3"/>',
    ampul: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3Z"/>',
    fener: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/>',
    klavye: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M8 16h8"/>',
    duraklat: '<path d="M9 5v14M15 5v14"/>',
    devam: '<path d="m7 5 12 7-12 7V5Z"/>',
    onay: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.3 2.3 4.8-5"/>',
    ses: '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/>',
    sessiz: '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="m22 9-6 6M16 9l6 6"/>',
    kirp: '<path d="M6 2v16h16M2 6h16v16"/>',
    dondur: '<path d="M20 12a8 8 0 1 1-2.5-5.8M20 3v5h-5"/>',
    odak: '<circle cx="12" cy="12" r="3"/><path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/>'
  };
  const svg = (ad) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IKON[ad]}</svg>`;

  // Eczaci maskotu (referans tasarimdaki karakterin sade karsiligi)
  const MASKOT = `<svg viewBox="0 0 200 220" role="img" aria-label="Eczacı maskotu">
    <rect x="62" y="108" width="76" height="100" rx="18" fill="#fff" stroke="#111" stroke-width="5"/>
    <path d="M100 108v100" stroke="#111" stroke-width="4"/>
    <rect x="86" y="118" width="28" height="30" rx="6" fill="#8fd3e8" stroke="#111" stroke-width="4"/>
    <circle cx="100" cy="64" r="38" fill="#f6d2b0" stroke="#111" stroke-width="5"/>
    <path d="M64 56c4-26 68-26 72 0-14-10-58-10-72 0Z" fill="#3b2a1d" stroke="#111" stroke-width="4"/>
    <rect x="68" y="56" width="30" height="18" rx="7" fill="#111"/><rect x="102" y="56" width="30" height="18" rx="7" fill="#111"/>
    <path d="M86 84q14 12 28 0" fill="none" stroke="#111" stroke-width="5" stroke-linecap="round"/>
    <path d="M62 126 30 96M138 126l32-30" stroke="#111" stroke-width="16" stroke-linecap="round"/>
    <path d="M62 126 30 96M138 126l32-30" stroke="#fff" stroke-width="8" stroke-linecap="round"/>
    <circle cx="26" cy="90" r="9" fill="#f6d2b0" stroke="#111" stroke-width="4"/><circle cx="174" cy="90" r="9" fill="#f6d2b0" stroke="#111" stroke-width="4"/>
  </svg>`;
  // Ilac sisesi (urun kartlari ve vitrin icin, ozgun cizim)
  const SISE = `<svg viewBox="0 0 120 150" aria-hidden="true">
    <defs><linearGradient id="sg-cam" x1="0" x2="1"><stop offset="0" stop-color="#1d6fc4"/><stop offset=".45" stop-color="#4aa3ef"/><stop offset="1" stop-color="#1d6fc4"/></linearGradient>
    <linearGradient id="sg-kapak" x1="0" x2="1"><stop offset="0" stop-color="#e9eef4"/><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="#d5dde6"/></linearGradient></defs>
    <rect x="34" y="8" width="52" height="26" rx="7" fill="url(#sg-kapak)"/><rect x="30" y="32" width="60" height="8" rx="3" fill="#cfd8e2"/>
    <rect x="22" y="38" width="76" height="104" rx="18" fill="url(#sg-cam)"/>
    <rect x="26" y="66" width="68" height="48" rx="6" fill="#fff"/><rect x="34" y="76" width="40" height="7" rx="3.5" fill="#2f8fe6"/>
    <rect x="34" y="89" width="52" height="4" rx="2" fill="#c7d6e5"/><rect x="34" y="98" width="30" height="4" rx="2" fill="#c7d6e5"/>
    <path d="M40 46c-4 8-5 60-1 84" stroke="#fff" stroke-opacity=".35" stroke-width="5" fill="none" stroke-linecap="round"/>
  </svg>`;
  // Yapay zeka asistani maskotu (ozgun: yuvarlak ekranli kafa, iki goz, arti rozet)
  const AI_MASKOT = `<svg viewBox="0 0 160 150" aria-hidden="true">
    <defs><linearGradient id="mk-cerceve" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7cd3f7"/><stop offset=".5" stop-color="#8b7cf6"/><stop offset="1" stop-color="#f59ad0"/></linearGradient>
    <radialGradient id="mk-ekran" cx=".4" cy=".35" r=".8"><stop offset="0" stop-color="#2b3550"/><stop offset="1" stop-color="#0c1222"/></radialGradient></defs>
    <path d="M26 64c0-30 22-46 54-46s54 16 54 46-20 50-54 50c-8 0-15-1-21-3l-19 15 4-22C33 96 26 82 26 64Z" fill="url(#mk-cerceve)"/>
    <path d="M36 64c0-23 17-36 44-36s44 13 44 36-17 40-44 40-44-17-44-40Z" fill="url(#mk-ekran)"/>
    <rect x="58" y="50" width="14" height="28" rx="7" fill="#e9f6ff"/><rect x="88" y="50" width="14" height="28" rx="7" fill="#e9f6ff"/>
    <path d="M52 40c8-5 17-7 28-7" stroke="#fff" stroke-opacity=".25" stroke-width="5" fill="none" stroke-linecap="round"/>
    <circle cx="132" cy="26" r="17" fill="#fff"/><path d="M132 16v20M122 26h20" stroke="#4cc9a6" stroke-width="7" stroke-linecap="round"/>
  </svg>`;

  // ---------- API ----------
  const oturum = { kullanici: null };
  const oturumTemizle = [];
  function oturumuKapat() {
    oturum.kullanici = null;
    try { localStorage.removeItem('eczanem:kullanici'); } catch { /* Depolama devre dışı olabilir. */ }
    girisPerdesi?.kapat();
    return Promise.allSettled(oturumTemizle.map((temizle) => temizle()));
  }

  // ---------- Oturum bitti, ekranda yarım iş var ----------
  // Yazılanlar yalnızca bellekte (ekranda) kalır, diske yazılmaz; giriş ekranı üzerine açılır. Aynı kullanıcı, şube ve rol
  // girerse ekran geri gelir, başkası girerse uygulama yeniden yüklenir. Hiçbir kayıt kendiliğinden yeniden gönderilmez.
  let girisPerdesi = null;
  const yarimIsler = []; // ekranda alan olmayan yarım işler (sepet, çekilen fatura sayfaları)
  const yazilanAlanlar = new Set();
  const alanDegisti = (a) => (/^(checkbox|radio)$/.test(a.type) ? a.checked !== a.defaultChecked
    : a.tagName === 'SELECT' ? !a.selectedOptions[0]?.defaultSelected && a.selectedIndex !== Math.max(0, [...a.options].findIndex((o) => o.defaultSelected))
      : a.value !== a.defaultValue);
  for (const olay of ['input', 'change']) document.addEventListener(olay, (e) => {
    const a = e.target;
    if (!a.matches?.('input, select, textarea') || /^(password|search|file)$/.test(a.type) || a.inputMode === 'search' || a.closest('.giris')) return;
    for (const x of yazilanAlanlar) if (!x.isConnected) yazilanAlanlar.delete(x);
    yazilanAlanlar.add(a);
  }, true);
  const yarimIsVar = () => Boolean(oturum.kullanici) && ([...yazilanAlanlar].some((a) => a.isConnected && alanDegisti(a)) || yarimIsler.some((f) => f()));

  function girisPerdesiAc() {
    const kim = oturum.kullanici;
    const kok = document.createElement('dialog');
    kok.className = 'giris-perdesi';
    kok.setAttribute('aria-label', 'Yeniden giriş');
    const kapat = () => {
      girisPerdesi = null;
      kok.remove();
    };
    kok.addEventListener('cancel', (e) => e.preventDefault());
    kok.addEventListener('close', () => { if (kok.isConnected) kok.showModal(); });
    girisPerdesi = {
      kok, kapat,
      async girildi(user) {
        const ayni = oturum.kullanici === kim && ['id', 'sube_id', 'rol'].every((a) => user[a] === kim[a]);
        if (ayni && !user.sifre_degistirilmeli && !user.iki_adim_kurulum_gerekli) {
          oturumNo++;
          Object.assign(kim, user);
          kapat();
          return toast('Giriş yapıldı, yazdıklarınız duruyor. Kaydetmek için yeniden deneyin.');
        }
        uyg.replaceChildren();
        document.querySelectorAll('.perde, dialog:not(.giris-perdesi)').forEach((p) => p.remove());
        await oturumuKapat();
        history.replaceState(null, '', '#/ozet');
        location.reload();
      }
    };
    document.body.appendChild(kok);
    girisEkrani(null, false, girisPerdesi);
    kok.showModal();
  }
  // true: yarım iş ekranda duruyor, giriş onun üzerinde. false: oturum kapandı, giriş ekranına gidiliyor.
  function oturumBitti(yonlensin = true) {
    if (girisPerdesi) return true;
    if (yarimIsVar()) {
      girisPerdesiAc();
      return true;
    }
    oturumuKapat();
    if (yonlensin && location.hash !== '#/giris') location.hash = '#/giris';
    return false;
  }
  let cevrimiciMi = navigator.onLine;
  let sunucuYanitVerdi = false;

  // Kisisel/saglik verisi (hasta kartlari, veresiye) telefonda kalici saklanmaz; diger onbellek 3 gunle sinirli
  const HASSAS_ONBELLEK = /^\/api\/(musteriler|musteri-gruplari|veresiye|takip|hatirlatmalar)(\/|\?|$)/;
  const ONBELLEK_OMRU = 3 * 24 * 3600 * 1000;
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('onb:') && HASSAS_ONBELLEK.test(key.slice(4))) localStorage.removeItem(key);
  }

  const BAGLANTI_SEBEPLERI = {
    yerel_ag_izni: {
      kod: 'yerel_ag_izni',
      baslik: 'Yerel Ağ izni kapalı',
      adim: 'Telefonun Ayarlar › Eczam › Yerel Ağ iznini açın ve yeniden deneyin.',
    },
    ayni_ag_degil: {
      kod: 'ayni_ag_degil',
      baslik: 'Aynı ağda değilsiniz',
      adim: 'Telefonu eczane bilgisayarının bağlı olduğu Wi-Fi ağına bağlayın; mobil veriyi veya misafir Wi-Fi’yi kapatın.',
    },
    eczam_kapali: {
      kod: 'eczam_kapali',
      baslik: 'Bilgisayarda Eczam kapalı',
      adim: 'Eczane bilgisayarında Eczam programını açın ve çalışır durumda olduğunu kontrol edin.',
    },
    guvenlik_duvari: {
      kod: 'guvenlik_duvari',
      baslik: 'Güvenlik duvarı engelliyor',
      adim: 'Eczane bilgisayarında Eczam › Telefonu Bağla ekranından güvenlik duvarı kuralını kontrol edin (TCP 3000/3443 portlarına izin verin, Wi-Fi profilini Özel yapın).',
    },
    sertifika_guvenilmiyor: {
      kod: 'sertifika_guvenilmiyor',
      baslik: 'Sertifika güvenilmiyor',
      adim: 'Eczane bilgisayarındaki yerel Eczam sertifikasını telefona yükleyip güvenin (iOS: Ayarlar › Genel › Hakkında › Sertifika Güven Ayarları) veya yerel ağda HTTP (http://…:3000) adresiyle bağlanın.',
    },
  };

  function baglantiHataMetni(err) {
    if (!err) return { ham: '', tr: '' };
    const ham = typeof err === 'string'
      ? err
      : [err.name, err.code, err.message, err.cause?.code, err.cause?.message].filter(Boolean).join(' ');
    return { ham, tr: ham.toLocaleLowerCase('tr-TR') };
  }

  function baglantiKesinTani(kod, ozet) {
    const neden = BAGLANTI_SEBEPLERI[kod];
    return {
      kesin: true,
      kod: neden.kod,
      baslik: neden.baslik,
      ozet,
      nedenler: [neden],
      kisaMesaj: `${neden.baslik}. ${neden.adim}`,
    };
  }

  function baglantiSebebiCoz(bilgi = {}) {
    if (bilgi.sebep && BAGLANTI_SEBEPLERI[bilgi.sebep]) {
      return baglantiKesinTani(bilgi.sebep, 'Bağlantı bu nedenle kurulamadı.');
    }
    const metin = baglantiHataMetni(bilgi.hata);
    const httpsMi = /^https:/i.test(String(bilgi.adres || ''));
    const cevrimici = bilgi.cevrimici !== undefined
      ? bilgi.cevrimici
      : (typeof navigator === 'undefined' ? true : navigator.onLine !== false);

    if (/cert|ssl|tls|pkix|handshake|untrusted|sec_error|err_cert|kcfstreamerrordomainssl|bad_cert/i.test(metin.ham) ||
      /sertifika/.test(metin.tr)) {
      return baglantiKesinTani('sertifika_guvenilmiyor', 'Sunucu sertifikası bu cihazda güvenilir bulunmadı.');
    }
    if (/local network|eperm|operation not permitted|not permitted|local_network/i.test(metin.ham) ||
      /yerel ağ|yerel ag/.test(metin.tr)) {
      return baglantiKesinTani('yerel_ag_izni', 'Telefon yerel ağdaki cihazlara erişime izin vermiyor.');
    }
    if (cevrimici === false ||
      /offline|enetunreach|ehostunreach|no route to host|err_internet_disconnected|err_address_unreachable|err_network_changed/i.test(metin.ham) ||
      /çevrimdışı/.test(metin.tr)) {
      return baglantiKesinTani('ayni_ag_degil', 'Telefon eczane ağına bağlı görünmüyor.');
    }
    if (/econnrefused|connection refused|err_connection_refused|could not connect to the server/i.test(metin.ham) ||
      bilgi.durum === 502 || bilgi.durum === 503 || bilgi.durum === 504) {
      return baglantiKesinTani('eczam_kapali', 'Eczane bilgisayarındaki Eczam sunucusu yanıt vermedi.');
    }
    if (/firewall|err_blocked|blocked by|eacces/i.test(metin.ham) ||
      /güvenlik duvar|guvenlik duvar/.test(metin.tr)) {
      return baglantiKesinTani('guvenlik_duvari', 'Bilgisayardaki güvenlik duvarı bağlantıyı engelliyor.');
    }

    const zamanAsimi = Boolean(bilgi.zamanAsimi) ||
      /timeout|timed out|etimedout/i.test(metin.ham) ||
      /zaman aşım|zaman asim/.test(metin.tr);
    let sira;
    if (httpsMi) {
      sira = zamanAsimi
        ? ['guvenlik_duvari', 'ayni_ag_degil', 'eczam_kapali', 'sertifika_guvenilmiyor', 'yerel_ag_izni']
        : ['sertifika_guvenilmiyor', 'eczam_kapali', 'guvenlik_duvari', 'ayni_ag_degil', 'yerel_ag_izni'];
    } else if (zamanAsimi) {
      sira = ['guvenlik_duvari', 'ayni_ag_degil', 'eczam_kapali', 'yerel_ag_izni', 'sertifika_guvenilmiyor'];
    } else {
      sira = ['eczam_kapali', 'ayni_ag_degil', 'guvenlik_duvari', 'yerel_ag_izni', 'sertifika_guvenilmiyor'];
    }
    const nedenler = sira.map((k) => BAGLANTI_SEBEPLERI[k]);
    return {
      kesin: false,
      kod: 'belirsiz',
      baslik: 'Bağlantı kurulamadı — olası sebepler',
      ozet: 'Kesin sebep otomatik anlaşılamadı. Aşağıdaki adımları sırayla kontrol edin:',
      nedenler,
      kisaMesaj: `Bağlantı kurulamadı. Olası sebepler: ${nedenler.map((n) => n.baslik).join(', ')}.`,
    };
  }

  // Yanıtı bilinmeyen aynı kayıt aynı işlem kimliğiyle yeniden gider: sunucu ikinci kez yazmaz
  // (server/mobileIdempotency.js). Kesin yanıt gelince kimlik bırakılır; sonraki kayıt yenidir.
  const bekleyenKimlikler = new Map();
  let oturumNo = 0; // aynı kullanıcı yeniden girince artar: önceki oturumdan kalan 401 yanıtı yok sayılır
  function kayitKimligi(imza) {
    const onceki = bekleyenKimlikler.get(imza);
    if (onceki && Date.now() - onceki.zaman < 5 * 60000) return onceki.id;
    const id = mobilIslemKimligi();
    bekleyenKimlikler.set(imza, { id, zaman: Date.now() });
    return id;
  }

  async function api(yontem, url, govde, { onbellek = false, istekId } = {}) {
    const istekOturumu = oturum.kullanici;
    const istekOturumNo = oturumNo;
    if (onbellek && HASSAS_ONBELLEK.test(url)) onbellek = false;
    const secenek = { method: yontem, headers: {}, credentials: 'same-origin' };
    const imza = yontem === 'POST' && !istekId ? url + ' ' + JSON.stringify(govde) : null;
    if (imza) istekId = kayitKimligi(imza);
    if (istekId) secenek.headers['Idempotency-Key'] = istekId;
    if (govde !== undefined) {
      secenek.headers['Content-Type'] = 'application/json';
      secenek.body = JSON.stringify(govde);
    }
    let res;
    const kontrol = new AbortController();
    secenek.signal = kontrol.signal;
    let zamanAsimi = false;
    const zaman = setTimeout(() => { zamanAsimi = true; kontrol.abort(); }, 15000);
    try {
      res = await fetch(url, secenek);
    } catch (yakalanan) {
      cevrimiciMi = false;
      sunucuYanitVerdi = false;
      if (yontem === 'GET' && onbellek) {
        const kayit = yerel('onb:' + url, null);
        if (kayit && Date.now() - kayit.zaman > ONBELLEK_OMRU) localStorage.removeItem('onb:' + url);
        else if (kayit) {
          // Dizi ise dizi olarak don (liste ekranlari Array bekler); nesneyse isaretle
          if (Array.isArray(kayit.veri)) {
            const dizi = [...kayit.veri];
            dizi.__onbellekten = kayit.zaman;
            return dizi;
          }
          return { ...kayit.veri, __onbellekten: kayit.zaman };
        }
      }
      const tani = baglantiSebebiCoz({
        hata: yakalanan,
        zamanAsimi,
        adres: location.origin,
        cevrimici: navigator.onLine,
      });
      const hata = new Error(tani.kisaMesaj);
      hata.cevrimdisi = true;
      hata.baglantiTani = tani;
      throw hata;
    } finally { clearTimeout(zaman); }
    if (res.ok && !cevrimiciMi) queueMicrotask(() => { kuyruguBosalt().catch(() => {}); katalogGuncelle(true); });
    cevrimiciMi = true;
    sunucuYanitVerdi = true;
    const tur = res.headers.get('content-type') || '';
    const veri = res.status === 204 ? null : tur.includes('json') ? await res.json() : await res.text();
    if (imza && res.status < 500) bekleyenKimlikler.delete(imza);
    if (res.status === 401 && !url.includes('/api/auth/login')) {
      // Oturum kontrolünün sonucunu yönlendirici işler; ayrıca hash değişirse giriş iki kez açılır.
      if (istekOturumu === oturum.kullanici && istekOturumNo === oturumNo) oturumBitti(url !== '/api/auth/me');
      const hata = new Error('Oturum sona erdi'); hata.durum = 401; throw hata;
    }
    if (res.status === 403 && veri?.kod === 'IKI_ADIM_KURULUM') location.href = '../login.html?mobil=1';
    if (!res.ok) {
      const h = new Error((veri && veri.error) || 'Bir hata oluştu');
      h.durum = res.status;
      h.kod = veri && veri.kod;
      // Sunucu yanıtı da taşınır: işleyiciler err.data.kod / err.status ya da err.kod / err.durum okuyabilir
      h.status = res.status;
      h.data = veri;
      throw h;
    }
    if (yontem === 'GET' && onbellek) yerelYaz('onb:' + url, { zaman: Date.now(), veri });
    return veri;
  }
  const get = (u, o) => api('GET', u, undefined, o);
  const post = (u, b) => api('POST', u, b);
  const put = (u, b) => api('PUT', u, b);

  const katalogSahibi = () => oturum.kullanici && `${oturum.kullanici.id}:${oturum.kullanici.sube_id}`;
  let katalogSonDeneme = 0;
  function katalogGuncelle(simdi = false) {
    if (!oturum.kullanici || !cevrimiciMi || (!simdi && Date.now() - katalogSonDeneme < 30_000)) return;
    katalogSonDeneme = Date.now();
    window.EczamKatalog.esitle(katalogSahibi(), get).catch(() => {});
  }

  async function katalogdaAra(q, { filtre = '', limit = 80, offset = 0, surum } = {}) {
    if (cevrimiciMi && navigator.onLine) {
      const params = new URLSearchParams({ q, filtre, limit: String(limit), offset: String(offset) });
      if (surum !== undefined) params.set('surum', surum);
      try {
        return await get('/api/ilaclar/ara?' + params);
      } catch (err) {
        if (!err.cevrimdisi) throw err;
      }
    }
    const yerelAra = (baslangic) => window.EczamKatalog.ara(katalogSahibi(), { q, filtre, limit, offset: baslangic });
    const veri = await yerelAra(offset);
    if (surum === undefined) return veri;
    const yerelSurum = 'yerel:' + veri.__onbellekten;
    if (!offset || surum === yerelSurum) return { ...veri, surum: yerelSurum };
    const ilk = await yerelAra(0);
    return { ...ilk, surum: 'yerel:' + ilk.__onbellekten, yenilendi: true };
  }

  // Gün kasası kapatıldıysa satış, iade ve tahsilat ekranında tek satır. Durum ekrana girerken bir kez sorulur.
  const KAPANIS_DURUMU = '/api/kasa-kapanislari/durum';
  // Bağlantı yokken: bugün sorulmuş son bilgi. Bilinmiyorsa false; kuyruk gönderilince sunucu yine bildirir.
  function kasaKapaliydi() {
    const kayit = yerel('onb:' + KAPANIS_DURUMU, null);
    return Boolean(kayit?.veri?.kapali) && turkiyeGunu(kayit.zaman) === turkiyeGunu();
  }
  async function kapanisUyarisi(yer, kapali) {
    if (kapali) yerelYaz('onb:' + KAPANIS_DURUMU, { zaman: Date.now(), veri: { kapali: true } });
    if (!yer) return;
    const acik = kapali ?? await get(KAPANIS_DURUMU, { onbellek: true }).then((d) => (d.__onbellekten ? kasaKapaliydi() : d.kapali), () => false);
    yer.textContent = acik ? 'Bugünün kasası kapatıldı; bu işlem kapanışa girmedi' : '';
    yer.hidden = !acik;
  }

  // Sunucunun günü: telefonun saat dilimi farklı olsa da kampanya ve kasa günü Türkiye'ye göredir
  const turkiyeGunu = (zaman = Date.now()) => new Date(zaman + 3 * 3600000).toISOString().slice(0, 10);

  // gosterilenKurus: ekranda müşteriye söylenen tutar. kuyrukId: satış ekranında yeniden açılan bekleyen kayıt.
  async function mobilSatis(govde, kalemler, { gosterilenKurus, kuyrukId } = {}) {
    if (cevrimiciMi && navigator.onLine) {
      try {
        return await post('/api/satislar', govde);
      } catch (e) {
        // Yanıtı gelmeyen ilk deneme sunucuya ulaşmış: aynı sepet, aynı satış
        if (e.kod !== 'satis_kayitli' || !e.data.ayni || e.data.iptal) throw e;
        return { ...e.data.satis, kasa_kapali: e.data.kasa_kapali, tekrar: true };
      }
    }
    if (govde.indirim_yuzdesi) throw new Error('İndirimli satış için sunucu bağlantısı gerekir.');
    if (govde.musteri_id || govde.odeme_tipi !== 'nakit' || kalemler.some((k) => k.ilac.receteli || k.ilac.recete_turu)) {
      throw new Error('Çevrimdışı satış yalnızca reçetesiz ürünlerle, müşteri seçilmeden ve nakit olarak kuyruğa alınabilir.');
    }
    const fiyatsiz = kalemler.find((k) => !(Number(k.ilac.satis_fiyati) > 0));
    if (fiyatsiz) throw new Error(`Satış fiyatı tanımlı değil: ${fiyatsiz.ilac.ad}. Önce ürün kartından fiyat girin.`);
    const liste = await window.EczamKatalog.kampanyalar(katalogSahibi()).catch(() => null);
    if (!liste) throw new Error('Kampanya bilgisi bu telefona henüz inmedi; doğru tutar bilinmiyor. Bağlantı gerekir, parayı almayın.');
    const { sabit, skt } = window.KampanyaHesap.gundekiler(liste, turkiyeGunu());
    const sktUrunu = kalemler.find((k) => skt.some((x) => window.KampanyaHesap.uygunMu(x, k.ilac)));
    if (sktUrunu) throw new Error(`${sktUrunu.ilac.ad}: indirimi partideki kutu sayısına bağlı. Bağlantı gerekir, parayı almayın.`);
    const tutar = Math.round(window.KampanyaHesap.sepet(kalemler, 0, sabit).toplam_tutar * 100);
    if (gosterilenKurus !== undefined && gosterilenKurus !== tutar) {
      throw Object.assign(new Error(`Kampanya nedeniyle tutar ${tl(tutar / 100)} oldu. Müşteriye bu tutarı söyleyip yeniden dokunun.`), { kod: 'tutar_yenilendi' });
    }
    const s = await kuyruklaGonder('POST', '/api/satislar', { ...govde, cevrimdisi_tutari_kurus: tutar, cevrimdisi_gunu: turkiyeGunu() }, 'Çevrimdışı nakit satış', {
      satis: { tutar_kurus: tutar, kalemler: kalemler.map((k) => ({ ad: k.ilac.ad, adet: k.adet })) }, yerine: kuyrukId
    });
    return s.kuyrukta ? { ...s, tutar_kurus: tutar, kasa_kapali: kasaKapaliydi() } : s;
  }

  // ---------- Gorunur sekme yoklamasi ----------
  // Telefon arka plandayken ya da ekran kapaliyken hicbir yoklama calismaz (pil ve ag). Sekme
  // tekrar gorunur olunca bekleme sifirlanir ve tek bir tazeleme hemen yapilir; oturumun bitmesi
  // de bu ilk istekle (401) anlasilir. bekle(n): n. ardisik turdan once beklenecek ms (artan aralik).
  // etkin(): false ise zamanlayici kurulmaz; canli(): false ise yoklayici kalici olarak kapanir.
  function gorunurYoklama({ calis, bekle, etkin = () => true, canli = () => true }) {
    let zaman = null;
    let deneme = 0;
    let kosuyor = false;
    let bitti = false;
    const sustur = () => { clearTimeout(zaman); zaman = null; };
    function durdur() {
      bitti = true;
      sustur();
      document.removeEventListener('visibilitychange', gorunurluk);
    }
    function planla() {
      sustur();
      if (bitti || document.hidden) return;
      if (!canli()) return durdur();
      if (etkin()) zaman = setTimeout(kos, bekle(deneme++));
    }
    async function kos() {
      zaman = null;
      if (bitti || document.hidden || kosuyor) return;
      if (!canli()) return durdur();
      if (!etkin()) return;
      kosuyor = true;
      try { await calis(); } catch { /* Sonraki turda yeniden denenir. */ } finally { kosuyor = false; }
    }
    function gorunurluk() {
      if (document.hidden) return sustur();
      if (bitti) return;
      if (!canli()) return durdur();
      deneme = 0;
      kos();
    }
    document.addEventListener('visibilitychange', gorunurluk);
    return { planla, durdur, sifirla: () => { deneme = 0; } };
  }

  // ---------- Cevrimdisi kuyruk (sayim, istek, sicaklik) ----------
  const KUYRUK = 'eczanem:kuyruk';
  function mobilIslemKimligi() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const baytlar = crypto.getRandomValues(new Uint8Array(16));
    baytlar[6] = (baytlar[6] & 15) | 64;
    baytlar[8] = (baytlar[8] & 63) | 128;
    const onaltilik = Array.from(baytlar, (n) => n.toString(16).padStart(2, '0')).join('');
    return [onaltilik.slice(0, 8), onaltilik.slice(8, 12), onaltilik.slice(12, 16), onaltilik.slice(16, 20), onaltilik.slice(20)].join('-');
  }
  let kuyrukPlanla = () => {}; // asagida kuyruk yoklamasi kurulunca baglanir
  let cihazKuyrugu = null;
  let cihazYazilari = Promise.resolve();
  let bagliKurulum = null;
  const kuyrukOku = () => cihazKuyrugu ?? yerel(KUYRUK, []);
  let kuyrukIslemi = null;
  async function cihazKuyrugunuAc() {
    const cihaz = window.EczamCihaz;
    if (!cihaz || !(bagliKurulum = await cihaz.kimlik())) return;
    const onceki = yerel(KUYRUK, []);
    const kayitlar = await cihaz.depo.oku('kuyruk', 'genel') || [];
    const bilinen = new Set(kayitlar.map((oge) => oge.id));
    const birlesik = [...kayitlar, ...onceki.filter((oge) => !bilinen.has(oge.id))];
    if (onceki.length) {
      await cihaz.depo.yaz('kuyruk', 'genel', birlesik);
      localStorage.removeItem(KUYRUK);
    }
    cihazKuyrugu = birlesik;
  }
  function kuyrukKaydet(degistir) {
    if (cihazKuyrugu) {
      const yaz = cihazYazilari.then(async () => {
        const k = degistir(cihazKuyrugu);
        await window.EczamCihaz.depo.yaz('kuyruk', 'genel', k);
        cihazKuyrugu = k;
        kuyrukPlanla();
      });
      cihazYazilari = yaz.catch(() => {});
      return yaz;
    }
    localStorage.setItem(KUYRUK, JSON.stringify(degistir(kuyrukOku())));
    kuyrukPlanla();
  }
  async function kuyruklaGonder(yontem, url, govde, aciklama, { satis, yerine } = {}) {
    const id = mobilIslemKimligi();
    const oge = { id, yontem, url, govde, aciklama, zaman: Date.now(), kullaniciId: oturum.kullanici.id, subeId: oturum.kullanici.sube_id, ...(satis ? { satis } : {}) };
    // Satış ekranında yeniden açılan kaydın yerine geçer: eskisi aynı yazmada çıkar, ikisi birden gitmez
    const yaz = kuyrukKaydet((k) => [...k.filter((x) => !yerine || x.id !== yerine), oge]);
    if (yaz) await yaz;
    const sonuclar = await kuyruguBosalt();
    const kalan = kuyrukOku().find((x) => x.id === id);
    if (kalan) toast(kalan.hata || 'Kayıt cihazda saklandı; bağlantı geldiğinde tekrar gönderilecek');
    return kalan ? { kuyrukta: true, id } : (sonuclar?.get(id) || {});
  }
  // Açık "kuyruğa alındı" penceresi sunucunun yanıtını buradan öğrenir. ret: kayıt reddedildiyse nedeni
  const kuyrukDurumu = (id) => {
    const oge = kuyrukOku().find((x) => x.id === id);
    return oge ? { ret: kuyrukReddi(oge) ? oge.hata : '', yeniKurus: oge.ret?.kod === 'tutar_degisti' ? oge.ret.yeni_tutar_kurus : undefined } : null;
  };
  const kuyrukHaberi = (id, yanit) => globalThis.document?.dispatchEvent(new CustomEvent('eczam:kuyruk-yaniti', { detail: { id, yanit } }));
  const kuyrukKaydiSil = async (id) => { await kuyrukKaydet((k) => k.filter((x) => x.id !== id)); kuyrukRozeti(); };
  function aktifKuyrukOgesiMi(oge) {
    const u = oturum.kullanici;
    if (!u || !oge) return false;
    if (oge.kullaniciId !== u.id) return false;
    if (oge.subeId != null && u.sube_id != null && oge.subeId !== u.sube_id) return false;
    return true;
  }
  // Sunucunun kabul etmediği kayıt. Bağlantı ya da oturum bekleyen kayıt ret sayılmaz.
  const kuyrukReddi = (oge) => Boolean(oge.hata && (!oge.yeniden || oge.sunucuHatasi));
  function kuyruguBosalt() {
    if (kuyrukIslemi) return kuyrukIslemi;
    if (!oturum.kullanici || !cevrimiciMi) return Promise.resolve();
    kuyrukIslemi = (async () => {
      if (bagliKurulum && !await sunucuErisiminiDogrula()) return;
      let gonderilen = 0;
      const sonuclar = new Map();
      const geriCagrilan = [];
      const kapanisSonrasi = [];
      let yeniRet = 0;
      for (const oge of kuyrukOku()) {
        // Başka hesap veya başka şubeye ait kayıtlar otomatik gönderilmez.
        if (!aktifKuyrukOgesiMi(oge)) continue;
        try {
          const yanit = await api(oge.yontem, oge.url, oge.govde, { istekId: String(oge.id) });
          sonuclar.set(oge.id, yanit);
          if (oge.url === '/api/satislar') geriCagrilan.push(...(yanit?.uyarilar || []).filter((u) => ['satildi', 'miat_gecmis', 'karekod', 'ciddi_etkilesim'].includes(u.tur)));
          if (oge.url === '/api/satislar' && yanit?.kasa_kapali) kapanisSonrasi.push(Number(yanit.toplam_tutar) || 0);
          await kuyrukKaydet((k) => k.filter((x) => x.id !== oge.id));
          gonderilen++;
          kuyrukHaberi(oge.id, yanit);
        } catch (e) {
          await kuyrukKaydet((k) => k.map((x) => x.id === oge.id ? {
            ...x, hata: e.message, sonDeneme: Date.now(), yeniden: Boolean(e.cevrimdisi || e.durum === 401 || e.durum === 429 || e.durum >= 500),
            sunucuHatasi: e.durum >= 500 || undefined,
            ret: e.kod ? { kod: e.kod, ayni: e.data?.ayni, iptal: e.data?.iptal, satis: e.data?.satis, yeni_tutar_kurus: e.data?.yeni_tutar_kurus } : undefined
          } : x));
          kuyrukHaberi(oge.id);
          if (!kuyrukReddi(oge) && kuyrukOku().some((x) => x.id === oge.id && kuyrukReddi(x))) yeniRet++;
          if (e.cevrimdisi || !oturum.kullanici || e.durum === 429 || e.durum >= 500) break;
        }
      }
      if (yeniRet) toast(`${yeniRet} kayıt kabul edilmedi; ana ekrandan inceleyin`);
      else if (gonderilen) toast(`${gonderilen} bekleyen kayıt gönderildi`);
      if (kapanisSonrasi.length) {
        kapanisUyarisi($('#hs-kapanis'), true);
        sayfaAc(`<h2>Kasa kapanışına girmeyen satış</h2>
          <div class="hata-kutu" role="alert">Bugünün kasası kapatıldı; bu işlem kapanışa girmedi</div>
          <div class="satir"><div class="ad">Kuyruktan gönderilen satış</div><b>${kapanisSonrasi.length}</b></div>
          <div class="satir"><div class="ad">Toplam</div><b>${tl(kapanisSonrasi.reduce((t, n) => t + n, 0))}</b></div>`);
      }
      // Çevrimdışıyken satılmış geri çağrılan, miadı geçmiş, karekodu sorunlu ya da ciddi uyarılı kutu: kapatılana kadar ekranda durur
      const hepsi = (tur) => geriCagrilan.every((u) => u.tur === tur);
      if (geriCagrilan.length) sayfaAc(`<h2>${hepsi('satildi') ? 'Geri çağrılan kutu satılmış' : hepsi('ciddi_etkilesim') ? 'Satışta kayıtlı ciddi uyarı var' : 'Satılan kutuyu kontrol edin'}</h2>${geriCagrilan.map((u) => `<div class="hata-kutu" role="alert">${esc(u.mesaj)}</div>`).join('')}${hepsi('ciddi_etkilesim') ? '' : '<p class="alt-yazi">Görevler ekranına da yazıldı.</p>'}`);
      kuyrukRozeti();
      return sonuclar;
    })().finally(() => { kuyrukIslemi = null; });
    return kuyrukIslemi;
  }
  function cihazVerileriniTemizle({ bekleyenleriKoru = false } = {}) {
    katalogSonDeneme = 0;
    window.EczamKatalog.temizle().catch(() => {});
    if (!bekleyenleriKoru) window.EczamRafSayimCekirdek?.depoTemizle();
    if (!bekleyenleriKoru && cihazKuyrugu) kuyrukKaydet(() => []).catch(() => {});
    const korunan = bekleyenleriKoru
      ? ['eczanem:dil', 'eczanem:sunucu', 'eczanem:kuyruk', 'eczanem:raf-bekleyen']
      : ['eczanem:dil', 'eczanem:sunucu'];
    for (const key of Object.keys(localStorage)) {
      if (bekleyenleriKoru && key.startsWith('eczanem:raf-taslak:')) continue;
      if (key.startsWith('onb:') || (key.startsWith('eczanem:') && !korunan.includes(key))) localStorage.removeItem(key);
    }
  }
  function kuyrukRozeti() {
    const r = $('#kuyruk-rozet');
    const n = kuyrukOku().filter(aktifKuyrukOgesiMi).length;
    if (r) {
      r.textContent = n;
      r.hidden = n === 0;
    }
    const yer = $('#kuyruk-ret');
    if (yer) yer.innerHTML = retUyarisi();
  }

  // ---------- Kabul edilmeyen kayıtlar: ana ekranda kalıcı uyarı ve ayrıntı ----------
  const ODEME_ADI = { nakit: 'Nakit', kredi_karti: 'Kart', veresiye: 'Veresiye' };
  const satisKaydiMi = (oge) => oge.url === '/api/satislar';
  function retUyarisi() {
    const retler = kuyrukOku().filter((x) => aktifKuyrukOgesiMi(x) && kuyrukReddi(x));
    if (!retler.length) return '';
    const satislar = retler.filter(satisKaydiMi);
    const kurus = satislar.reduce((t, x) => t + (Number(x.govde?.cevrimdisi_tutari_kurus) || 0), 0);
    return `<div class="hata-kutu" role="alert">
      ${satislar.length ? `<p style="margin:0">Kaydedilemeyen çevrimdışı satış</p><p style="margin:4px 0">${satislar.length} satış · ${tl(kurus / 100)}</p>` : ''}
      ${retler.length > satislar.length ? `<p style="margin:0 0 4px">Kaydedilemeyen diğer kayıt: ${retler.length - satislar.length}</p>` : ''}
      <button type="button" class="hap" data-ret-ac style="width:100%;margin-top:6px">İncele</button></div>`;
  }
  // Eski sürümün kaydında ürün adı yoktur; telefondaki katalogdan bulunur
  async function kuyrukKalemleri(oge) {
    if (oge.satis?.kalemler) return oge.satis.kalemler;
    return Promise.all((oge.govde?.kalemler || []).map(async (k) => {
      const u = await window.EczamKatalog.urun(katalogSahibi(), Number(k.ilac_id)).catch(() => null);
      return { ad: u?.ad || `Ürün no ${k.ilac_id}`, adet: k.adet };
    }));
  }
  const satirYaz = (ad, deger) => `<div class="satir"><div class="ad">${ad}</div><b>${deger}</b></div>`;
  function retAyrintisi(oge) {
    const r = oge.ret || {};
    const kurus = oge.govde?.cevrimdisi_tutari_kurus;
    if (r.kod === 'tutar_degisti' && Number.isFinite(r.yeni_tutar_kurus)) {
      return satirYaz('Bugünkü tutar', tl(r.yeni_tutar_kurus / 100)) + satirYaz('Fark', tl((r.yeni_tutar_kurus - kurus) / 100)) +
        '<p class="alt-yazi">Müşteri eski tutarı ödedi; başka tutar kendiliğinden yazılmaz. Satış ekranında açarsanız bugünkü tutarla kaydedilir, fark kasada görünür.</p>';
    }
    if (r.kod === 'satis_kayitli' && r.satis) {
      return satirYaz('Bu sepetin önceki denemesi', `Fiş no #${Number(r.satis.id)}`) + satirYaz('Kayıtlı tutar', tl(r.satis.toplam_tutar)) + satirYaz('Ödeme', ODEME_ADI[r.satis.odeme_tipi] || '—') +
        r.satis.kalemler.map((k) => `<p class="alt-yazi" style="margin:2px 0">${Number(k.adet)} × ${esc(k.ad)}</p>`).join('') +
        `<p class="alt-yazi">${r.iptal ? 'Önceki deneme sonradan iptal edilmiş. Bu satış yapıldıysa ayrı satış olarak gönderin.'
          : r.ayni ? 'Satış zaten yazılmış; yalnız tutarı farklı. Farkı kontrol edip bu kaydı silin.'
            : 'Sepet önceki denemeden sonra değiştirilmiş. Müşteri yalnız bu sepeti aldıysa önceki satışı bilgisayardan iptal edin, sonra bunu ayrı satış olarak gönderin. Önceki satış doğruysa bu kaydı silin.'}</p>`;
    }
    return '';
  }
  async function bekleyenleriAc() {
    const kendi = kuyrukOku().filter(aktifKuyrukOgesiMi).sort((a, b) => kuyrukReddi(b) - kuyrukReddi(a));
    const kalemler = await Promise.all(kendi.map((x) => (satisKaydiMi(x) ? kuyrukKalemleri(x) : [])));
    const yenidenAyri = (x) => x.ret?.kod === 'satis_kayitli' && (x.ret.iptal || !x.ret.ayni);
    const perde = sayfaAc(`<h2>Bekleyen kayıtlar</h2>${kendi.map((x, i) => `<div class="kart" data-kayit="${esc(x.id)}"><strong>${esc(x.aciklama)}</strong>
      <p class="alt-yazi" style="margin:4px 0">${new Date(x.zaman).toLocaleString(YEREL, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>
      ${kalemler[i].map((k) => `<div class="satir"><div class="ad">${esc(k.ad)}</div><b>${Number(k.adet)} adet</b></div>`).join('')}
      ${satisKaydiMi(x) ? satirYaz('Müşteriden alınan', tl((Number(x.govde?.cevrimdisi_tutari_kurus) || 0) / 100)) : ''}
      ${kuyrukReddi(x) ? `<div class="hata-kutu" style="margin-top:8px">${esc(x.hata)}</div>${retAyrintisi(x)}` : `<p>${esc(x.hata || 'Gönderim bekliyor')}</p>`}
      <div style="display:grid;gap:8px">
        ${kuyrukReddi(x) ? '<button type="button" class="hap" data-kayit-dene>Yeniden dene</button>' : ''}
        ${yenidenAyri(x) ? '<button type="button" class="hap" data-kayit-ayri>Ayrı satış olarak gönder</button>' : ''}
        ${satisKaydiMi(x) && kuyrukReddi(x) ? '<button type="button" class="hap" data-kayit-sepet>Ürünleri satış ekranında aç</button>' : ''}
        <button type="button" class="hap" data-kayit-sil>Cihazdan sil</button>
      </div></div>`).join('')}`);
    const bitti = () => {
      perde.remove();
      kuyrukRozeti();
      if (location.hash.startsWith('#/profil')) profilEkrani();
    };
    const gonder = async (id) => {
      const ulasildi = await sunucuErisiminiDogrula();
      if (ulasildi) await kuyruguBosalt();
      bitti();
      if (!ulasildi) return toast('Bilgisayara ulaşılamıyor; kayıt telefonda duruyor');
      if (kuyrukOku().some((x) => x.id === id && kuyrukReddi(x))) {
        await bekleyenleriAc();
        toast('Kayıt yine kabul edilmedi');
      }
    };
    // Önce süren gönderim biter: silinen ya da kimliği değişen kayıt o sırada gidiyor olmasın
    const kaydet = async (degistir) => {
      if (kuyrukIslemi) await kuyrukIslemi;
      try { await kuyrukKaydet(degistir); return true; }
      catch { toast('Kayıt telefonda güncellenemedi'); return false; }
    };
    perde.querySelectorAll('[data-kayit]').forEach((kart) => {
      const oge = kendi.find((x) => String(x.id) === kart.dataset.kayit);
      const bagla = (secici, is) => {
        const d = $(secici, kart);
        if (d) d.onclick = async () => {
          d.disabled = true;
          try { await is(); } catch (e) { toast(e.message); } finally { d.disabled = false; }
        };
      };
      bagla('[data-kayit-dene]', () => gonder(oge.id));
      bagla('[data-kayit-ayri]', async () => {
        if (!window.confirm('Bu sepet önceki satıştan ayrı, ikinci bir satış olarak yazılsın mı?')) return;
        const yeni = { id: mobilIslemKimligi(), aktarim: mobilIslemKimligi() };
        if (await kaydet((k) => k.map((x) => (x.id === oge.id
          ? { ...x, id: yeni.id, govde: { ...x.govde, yerel_aktarim_id: yeni.aktarim }, hata: undefined, ret: undefined } : x)))) await gonder(yeni.id);
      });
      bagla('[data-kayit-sepet]', () => window.EczamSepet.kayittanAc(oge));
      bagla('[data-kayit-sil]', async () => {
        if (!window.confirm(satisKaydiMi(oge)
          ? 'Bu satış kaydı telefondan kalıcı olarak silinsin mi? Satış ciroya, kasaya ve stoğa yazılmaz.'
          : 'Bu bekleyen kayıt cihazdan kalıcı olarak silinsin mi?')) return;
        if (await kaydet((k) => k.filter((x) => x.id !== oge.id))) bitti();
      });
    });
  }
  document.addEventListener('click', (e) => { if (e.target.closest?.('[data-ret-ac]')) bekleyenleriAc(); });
  let sunucuYoklamasi;
  function sunucuErisiminiDogrula() {
    return sunucuYoklamasi ??= sunucuYokla().finally(() => { sunucuYoklamasi = null; });
  }
  async function sunucuYokla() {
    try {
      const kod = bagliKurulum && Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
      const r = await fetch('/api/health' + (kod ? '?telefon=' + kod : ''), { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      const saglik = r.ok ? await r.json() : null;
      if (saglik?.ok !== true || saglik.uygulama !== 'eczam' || (kod && (
        saglik.kimlik !== bagliKurulum ||
        !await window.EczamCihaz.istek('dogrula', { kimlik: saglik.kimlik, imza: saglik.imza, kod })
      ))) {
        cevrimiciMi = false;
        sunucuYanitVerdi = false;
        return false;
      }
      cevrimiciMi = true;
      sunucuYanitVerdi = true;
      return true;
    } catch {
      cevrimiciMi = false;
      sunucuYanitVerdi = false;
      return false;
    }
  }
  window.addEventListener('online', () => {
    // Ağ arayüzü açıldığında sunucudan gerçek yanıt almadan "bağlı" sayma.
    sunucuYanitVerdi = false;
    sunucuErisiminiDogrula().then((ok) => {
      if (!ok) {
        yenidenBaglanmayiDene();
        return;
      }
      kuyrukYoklama.sifirla();
      kuyruguBosalt().catch(() => {});
      katalogGuncelle(true);
      if (bagliKurulum && oturum.kullanici) oturumHazir.forEach((hazir) => hazir());
    });
  });
  window.addEventListener('offline', () => {
    cevrimiciMi = false;
    sunucuYanitVerdi = false;
  });
  // Wi-Fi acik ama bilgisayar kapaliyken 'online' olayi gelmez: bekleyen kayit varsa
  // dakikada bir sunucuyu yoklar, ulasinca kuyrugu gonderir. Ulasilamazsa aralik 5 dakikaya kadar
  // uzar; gorunmeyen sekmede hic yoklamaz, gorununce hemen dener.
  const baglantiEkraniUygun = () => !location.hash || /^#\/(?:ozet|profil)(?:\?|$)/.test(location.hash);
  function yenidenBaglanmayiDene() {
    if (!bagliKurulum || document.hidden || !navigator.onLine || !baglantiEkraniUygun()) return;
    // Düzenleme ekranından çıkmadan bekleyen kaydı kaydetmeye izin ver.
    const alan = 'eczam:son-baglanti-denemesi';
    try {
      const simdi = Date.now();
      if (simdi - Number(sessionStorage.getItem(alan)) < 120000) return;
      sessionStorage.setItem(alan, String(simdi));
    } catch { return; }
    baglantiKabugunuAc('yeniden=1');
  }
  const kuyrukBekliyor = () => Boolean(oturum.kullanici) && (
    (bagliKurulum && baglantiEkraniUygun()) || kuyrukOku().some((x) => aktifKuyrukOgesiMi(x) && (!x.hata || x.yeniden))
  );
  const kuyrukYoklama = gorunurYoklama({
    etkin: kuyrukBekliyor,
    bekle: (n) => Math.min(60000 * 2 ** Math.min(n, 3), 300000),
    calis: async () => {
      try {
        if (kuyrukIslemi) return;
        if (bagliKurulum || !cevrimiciMi || !sunucuYanitVerdi) {
          if (!await sunucuErisiminiDogrula()) {
            yenidenBaglanmayiDene();
            return;
          }
        }
        kuyrukYoklama.sifirla();
        await kuyruguBosalt();
      } catch { /* Cihazdaki kayıt, sunucu onayı ve kalıcı güncelleme tamamlanınca silinir. */ }
      finally { kuyrukYoklama.planla(); }
    }
  });
  kuyrukPlanla = kuyrukYoklama.planla;

  // ---------- Toast / sheet ----------
  let toastZ;
  function toastKapat() {
    clearTimeout(toastZ);
    const t = $('.toast');
    if (t) t.hidden = true;
  }

  // Kısa bildirim ana düğme şeridini örtmez; şerit sonradan çizilirse yeri yeniden seçilir
  function toastYeri() { $('.toast')?.classList.toggle('yukari', Boolean($('main .alt-eylem'))); }
  function toast(m) {
    let t = $('.toast');
    if (!t) {
      t = document.createElement('div');
      t.className = 'toast';
      t.setAttribute('role', 'status');
      document.body.appendChild(t);
    }
    t.textContent = m;
    toastYeri();
    t.classList.toggle('ustte', Boolean($('.perde:not(.kapaniyor)')));
    t.hidden = false;
    clearTimeout(toastZ);
    toastZ = setTimeout(() => (t.hidden = true), 2600);
  }
  // Alt sayfa en ustteyken asagi cekilince kapanir (iOS'taki gibi)
  function asagiKaydirinKapat(perde, sayfa) {
    let bas = null;
    let fark = 0;
    sayfa.addEventListener('touchstart', (e) => {
      bas = sayfa.scrollTop <= 0 ? e.touches[0].clientY : null;
      fark = 0;
      sayfa.style.transition = 'none';
    }, { passive: true });
    sayfa.addEventListener('touchmove', (e) => {
      if (bas === null) return;
      fark = e.touches[0].clientY - bas;
      if (fark <= 0 || sayfa.scrollTop > 0) {
        fark = 0;
        sayfa.style.transform = '';
        return;
      }
      e.preventDefault();
      sayfa.style.transform = `translateY(${fark}px)`;
    }, { passive: false });
    sayfa.addEventListener('touchend', () => {
      if (bas === null) return;
      bas = null;
      sayfa.style.transition = 'transform var(--normal) var(--giris-egrisi)';
      if (fark > 110) {
        sayfaKapat(perde); // parmağın bıraktığı yerden aşağı iner
      } else sayfa.style.transform = '';
    });
  }

  // Kullanıcı kapatınca sayfa aşağı iner, odak açan düğmeye döner. Koddan perde.remove() ise hemen kaldırır.
  function sayfaKapat(perde) {
    if (!perde || perde.classList.contains('kapaniyor')) return;
    const { acan } = perde;
    const kaldir = () => {
      perde.remove();
      if (acan?.isConnected && !document.querySelector('.perde')) acan.focus({ preventScroll: true });
    };
    const ms = sure('--normal');
    if (!ms) return kaldir();
    const sayfa = perde.querySelector('.sayfa');
    sayfa.style.transition = '';
    void sayfa.offsetWidth;
    perde.classList.add('kapaniyor');
    perde.inert = true; // inerken klavye eski pencerenin formuna yazmasın
    sayfa.style.transform = 'translateY(100%)';
    setTimeout(kaldir, ms);
  }
  const acikSayfa = () => [...document.querySelectorAll('.perde:not(.kapaniyor)')].at(-1);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.querySelector('dialog[open]') && acikSayfa()) sayfaKapat(acikSayfa());
  });
  // Telefonun Geri hareketi önce açık pencereyi kapatır. Pencere açılırken aynı adrese bir ara kayıt eklenir;
  // pencere başka yolla kapandıysa o kayıt Geri'ye basınca kendiliğinden atlanır.
  let durakta = null; // ara kayıttayken adresi
  const geriDurak = () => { if (!history.state?.pencere) history.pushState({ pencere: true }, '', location.href); durakta = location.href; };
  // Açık sekmeye yeniden dokunmak yeni kayıt açmaz, başa döner
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a || a.target || a.href !== location.href || e.defaultPrevented) return;
    e.preventDefault();
    window.scrollTo(0, 0);
  });
  window.addEventListener('hashchange', () => { durakta = history.state?.pencere ? location.href : null; });
  window.addEventListener('popstate', () => {
    if (location.href !== durakta || history.state?.pencere) return;
    durakta = null;
    const pencere = [...document.querySelectorAll('dialog[open]')].at(-1);
    if (pencere) {
      // Kayıt sürüyorsa pencere kapanmaz; bir sonraki Geri yine pencereye gelsin
      if (pencere.dispatchEvent(new Event('cancel', { cancelable: true }))) pencere.close();
      if (pencere.open || document.querySelector('dialog[open]')) geriDurak();
    } else if (acikSayfa()) {
      sayfaKapat(acikSayfa());
      if (acikSayfa()) geriDurak();
    } else history.back();
  });
  function sayfaAc(html, { animasyon = true } = {}) {
    toastKapat();
    document.querySelectorAll('.perde.kapaniyor').forEach((p) => p.remove());
    const perde = document.createElement('div');
    perde.className = 'perde';
    perde.acan = document.activeElement;
    perde.innerHTML = `<div class="sayfa${animasyon ? '' : ' sayfa-aninda'}" role="dialog" aria-modal="true" tabindex="-1"><div class="tutamak"></div><button type="button" class="sayfa-kapat" aria-label="Kapat">×</button>${html}</div>`;
    // Icerik sonradan degisse de kapat dugmesi calisir
    perde.addEventListener('click', (e) => { if (e.target === perde || e.target.closest('.sayfa-kapat')) sayfaKapat(perde); });
    asagiKaydirinKapat(perde, perde.querySelector('.sayfa'));
    document.body.appendChild(perde);
    perde.querySelector('.sayfa').focus({ preventScroll: true });
    geriDurak();
    return perde;
  }

  // ---------- Duzen (iskelet) ----------
  const uyg = $('#uygulama');
  // Telefonun yazı büyütmesi (Android'de 2 kata kadar) genişliği değiştirmez. Çok büyük yazıda satırlar alt alta
  // iner; alt menü ve grafik etiketleri telefonların kendi alt menüsü gibi 1,1 katta kalır.
  const yaziOlcusu = document.createElement('i');
  yaziOlcusu.id = 'yazi-olcusu';
  yaziOlcusu.setAttribute('aria-hidden', 'true');
  yaziOlcusu.textContent = '0000000000';
  document.body.appendChild(yaziOlcusu);
  function yaziyaUy() {
    const kagit = document.createElement('canvas').getContext('2d');
    if (!kagit) return;
    kagit.font = '20px monospace';
    const kat = yaziOlcusu.getBoundingClientRect().width / kagit.measureText(yaziOlcusu.textContent).width || 1;
    document.documentElement.classList.toggle('buyuk-yazi', kat >= 1.45);
    document.documentElement.style.setProperty('--yazi-siki', kat > 1.1 ? (1.1 / kat).toFixed(3) : 1);
  }
  yaziyaUy();
  window.addEventListener('resize', yaziyaUy);
  const gezinme = $('#alt-gezinme');
  let ekranNo = 0;
  function ekranGuncelligi(yukleme = null) {
    const no = ekranNo;
    const hash = location.hash;
    const kisi = oturum.kullanici;
    return () => no === ekranNo && hash === location.hash && kisi === oturum.kullanici && (!yukleme || yukleme.isConnected);
  }
  // YYYY-AA-GG gün yazısı GG.AA.YYYY olarak gösterilir; saklanan değer değişmez
  const gunYaz = (t) => (t ? String(t).slice(0, 10).split('-').reverse().join('.') : '—');
  const karekodMenuAcik = yerel('eczam:karekod-menu', true) !== false;
  const SEKMELER = [
    { k: 'ozet', ad: 'Ana Sayfa', ikon: 'ev' },
    { k: 'urunler', ad: 'Ürünler', ikon: 'kutu' },
    { k: 'tara', ad: 'Tara', ikon: 'tara' },
    { k: 'bildirim', ad: 'Bildirim', ikon: 'zil' },
    { k: 'asistan', ad: 'Asistan', ikon: 'ai', sinif: 'ai' }
  ];
  let bildirimSayisi = 0;
  // Faturayı görebilen kişide bildirim sekmesinin yerinde Faturalar durur; bildirimler o zaman üstteki zilden açılır
  const faturaSekmesiVar = () => ['admin', 'eczaci'].includes(oturum.kullanici?.rol);
  const sekmeler = () => SEKMELER.map((s) => s.k === 'bildirim' && faturaSekmesiVar() ? { k: 'faturalar', ad: 'Faturalar', ikon: 'fatura' } : s);
  const zilDugmesi = () => `<a class="yuvarlak zil" href="#/bildirim" aria-label="Bildirimler">${svg('zil')}</a>`;
  // Rozet sayisi tek yerden tazelenir: surerken ikinci istek acilmaz, 15 sn icinde tekrar sorulmaz.
  // Bildirim ekrani da ayni istegi kullanir (rozetSayisiniYaz). Gorunur olunca bayatsa tazelenir.
  const ROZET_ARALIK = 15_000;
  let rozetSon = 0;
  let rozetIstegi = null;
  let aktifEkran = 'ozet';
  // Rozet: bildirim merkezi sayıları + okunmamış fatura bildirimleri (telefon bildirimi izni olmasa da)
  const rozetToplami = (d) => (Number(d?.toplam) || 0) + (Number(d?.fatura?.okunmamis) || 0);
  function rozetSayisiniYaz(toplam) {
    rozetSon = Date.now();
    if (toplam !== bildirimSayisi) {
      bildirimSayisi = toplam;
      return true;
    }
    return false;
  }
  function rozetTazele({ zorla = false } = {}) {
    if (rozetIstegi || !oturum.kullanici) return;
    if (!zorla && Date.now() - rozetSon < ROZET_ARALIK) return;
    rozetSon = Date.now();
    const ekran = aktifEkran;
    rozetIstegi = get('/api/bildirim-merkezi')
      .then((d) => {
        if (rozetSayisiniYaz(rozetToplami(d)) && aktifEkran === ekran && ekran !== 'bildirim') gezinmeCiz(ekran);
      })
      .catch(() => {})
      .finally(() => { rozetIstegi = null; });
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && oturum.kullanici) rozetTazele();
  });
  // Ozet ekranindaki islemler, sik kullanilan once (yetkili: yalnizca yonetici/eczaci). Ilk 7'si gorunur, gerisi "Tümü" ile acilir.
  // Günlük kasa işleri (günün kasası, iade, gün sonu) ilk sıradadır: "Tümü"ne basmadan açılır.
  // Yeni satis (#/hizli-satis) ve satis grafigi (#/satis) ayni ekranda kendi yerinde oldugu icin listede yok.
  const HIZLI_ISLEMLER = [
    { k: 'fatura-tara', ad: 'Fatura tara', ikon: 'fatura', yetkili: true },
    { k: 'kasa', ad: 'Günün kasası', ikon: 'kasa' },
    { k: 'iade', ad: 'İade', ikon: 'iade', yetkili: true },
    { k: 'gun-sonu', ad: 'Gün sonu', ikon: 'grafik', yetkili: true },
    { k: 'musteriler', ad: 'Müşteriler', ikon: 'kisi' },
    { k: 'mal-kabul', ad: 'Mal kabul', ikon: 'kamyon', yetkili: true },
    { k: 'siparisler', ad: 'Siparişler', ikon: 'siparis', yetkili: true },
    { k: 'raf-sayim', ad: 'Raf sayımı', ikon: 'raf' },
    { k: 'gorevler', ad: 'Görevler', ikon: 'liste' },
    { k: 'hatirlatma', ad: 'Hatırlatma', ikon: 'zil' },
    { k: 'muhasebe', ad: 'Muhasebe', ikon: 'hesap', yetkili: true },
    { k: 'depo-cari', ad: 'Depo cari', ikon: 'hesap', yetkili: true },
    { k: 'oneri', ad: 'Öneriler', ikon: 'ampul' }
  ];

  // Alt menu bir kez kurulur, sonra yalnizca aktif sekme ve rozet guncellenir
  function gezinmeCiz(aktif) {
    gezinme.hidden = false;
    const liste = sekmeler();
    const kurulum = liste.map((s) => s.k).join();
    if (gezinme.dataset.kurulum !== kurulum) {
      gezinme.dataset.kurulum = kurulum;
      gezinme.innerHTML =
        '<span class="gosterge" aria-hidden="true"></span>' +
        liste.map((s) => `<a href="#/${s.k}" data-sekme="${s.k}" class="${s.sinif || ''}" aria-label="${s.ad}">${svg(s.ikon)}<span>${s.ad}</span></a>`).join('');
    }
    let aktifA = null;
    gezinme.querySelectorAll('a[data-sekme]').forEach((a) => {
      const secili = a.dataset.sekme === aktif;
      a.classList.toggle('aktif', secili);
      if (secili) {
        a.setAttribute('aria-current', 'page');
        aktifA = a;
      } else a.removeAttribute('aria-current');
    });
    document.querySelectorAll('.zil, #alt-gezinme [data-sekme=bildirim]').forEach((a) => {
      a.querySelector('.sayi')?.remove();
      const ad = a.matches('.zil') ? 'Bildirimler' : 'Bildirim';
      const sayi = bildirimSayisi > 99 ? '99+' : bildirimSayisi;
      // Görünen sayı okunan adda da geçer
      a.setAttribute('aria-label', sayi ? `${ad}, ${sayi} yeni` : ad);
      if (sayi) a.insertAdjacentHTML('beforeend', `<b class="sayi">${sayi}</b>`);
    });
    // Zemin etkin sekmenin içine taşınır: yer ölçmeye gerek kalmaz
    const gosterge = gezinme.querySelector('.gosterge');
    gosterge.classList.toggle('gizli', !aktifA);
    if (aktifA && gosterge.parentElement !== aktifA) aktifA.prepend(gosterge);
  }

  // ---------- Ekran geçişi ve kaldığı yer ----------
  // Derine inince sağdan kısa kayar, geri dönünce tersi; ana sekmeler arasında yalnız belirir. Yeni dokunuş geçişi keser.
  // Süreler mobil.css'teki değişkenlerden bir kez okunur; her geçişte okumak yavaş telefonu bekletir
  const azHareket = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let sureler = null;
  azHareket?.addEventListener?.('change', () => { sureler = null; });
  const sure = (ad) => {
    if (!sureler) {
      const s = getComputedStyle(document.documentElement);
      sureler = Object.fromEntries(['--hizli', '--normal', '--yavas'].map((x) => [x, parseFloat(s.getPropertyValue(x)) || 0]));
      sureler.egri = s.getPropertyValue('--giris-egrisi').trim() || 'ease-out';
    }
    return sureler[ad];
  };
  const KONUM = new Map(); // adres -> son kaydırma
  const gezilen = [];
  let geriBasildi = false;
  let beklenenKonum = null;
  let gecis = null;
  try { history.scrollRestoration = 'manual'; } catch { /* Eski tarayıcı kendi bilir. */ }
  document.addEventListener('touchstart', () => {}, { passive: true }); // iPhone'da :active ancak böyle çalışır
  document.addEventListener('click', (e) => { geriBasildi = Boolean(e.target.closest?.('#uygulama a[aria-label="Geri"]')); }, true);
  let kaydirildi = true; // yerinde duran sayfa başa sarılmaz: boşuna yerleşim hesabı yapılmaz
  window.addEventListener('scroll', () => { kaydirildi = true; if (!beklenenKonum && gezilen.length) KONUM.set(gezilen.at(-1), window.scrollY); }, { passive: true });
  for (const olay of ['touchstart', 'wheel', 'keydown']) window.addEventListener(olay, () => { beklenenKonum = null; }, { passive: true });
  function ekranGecisi() {
    const adres = location.hash || '#/ozet';
    const once = gezilen.at(-1);
    if (once === adres) return;
    const sekmeMi = (h) => sekmeler().some((s) => '#/' + s.k === h);
    const geri = geriBasildi || gezilen.at(-2) === adres;
    geriBasildi = false;
    if (geri) {
      while (gezilen.length && gezilen.at(-1) !== adres) gezilen.pop();
      if (!gezilen.length) gezilen.push(adres);
    } else gezilen.push(adres);
    if (gezilen.length > 50) gezilen.shift();
    const y = geri ? KONUM.get(adres) || 0 : 0;
    if (!geri) KONUM.delete(adres);
    beklenenKonum = y > 0 ? { adres, y, son: Date.now() + 4000 } : null;
    gecis?.cancel();
    const sekme = sekmeMi(adres) && sekmeMi(once);
    const ms = sure(sekme ? '--hizli' : '--yavas');
    if (!once || !ms || !uyg.animate) return;
    document.body.classList.add('gecis');
    const x = sekme ? 0 : geri ? -28 : 28;
    gecis = uyg.animate([{ opacity: 0, transform: x ? `translateX(${x}px)` : 'none' }, { opacity: 1, transform: 'none' }],
      { duration: ms, easing: sureler.egri });
    const bitti = gecis;
    bitti.onfinish = bitti.oncancel = () => { if (gecis === bitti) { gecis = null; document.body.classList.remove('gecis'); } };
  }
  // Geri dönülen ekran, içeriği yeterince uzayınca eski yerine kaydırılır
  function konumaDon() {
    if (!beklenenKonum) return;
    if (beklenenKonum.adres !== (location.hash || '#/ozet') || Date.now() > beklenenKonum.son) return void (beklenenKonum = null);
    if (document.documentElement.scrollHeight - window.innerHeight < beklenenKonum.y) return;
    window.scrollTo(0, beklenenKonum.y);
    beklenenKonum = null;
  }
  if ('ResizeObserver' in window) new ResizeObserver(konumaDon).observe(uyg);
  // Eklenen ya da durumu değişen satır kısa süre belirginleşir
  function vurgula(el) {
    if (!el) return;
    el.classList.remove('degisti');
    void el.offsetWidth;
    el.classList.add('degisti');
    setTimeout(() => el.classList.remove('degisti'), 1000);
  }

  function selamMetni() {
    const saat = new Date().getHours();
    return saat < 6 ? 'İyi geceler' : saat < 12 ? 'Günaydın' : saat < 18 ? 'İyi günler' : 'İyi akşamlar';
  }
  function cerceve(baslik, aktif, icerik, { geri = false, selam = false, karekod = false, tamEkranKamera = false, rafOzeti = false } = {}) {
    document.body.classList.toggle('ai-zemin', aktif === 'asistan');
    document.body.classList.toggle('karekod-zemin', karekod);
    document.body.classList.toggle('kamera-tam-ekran', tamEkranKamera);
    mobilTemaUygula();
    // Fatura adresleri (tarama dahil) Faturalar sekmesine bağlıdır: sekme seçili kalır, Geri listeye döner
    const faturaAdresi = faturaSekmesiVar() && /^#\/fatura(lar|-tara)(\?|$)/.test(location.hash);
    if (faturaAdresi) {
      aktif = 'faturalar';
      if (geri === true) geri = '#/faturalar';
    }
    if (tamEkranKamera || rafOzeti) {
      uyg.innerHTML = `<main${tamEkranKamera ? ' class="ekran-giris rs-tam-main"' : ''}>${icerik}</main>`;
      gezinme.hidden = true;
      window.scrollTo(0, 0);
      return;
    }
    // Alttaki ana düğme şeridi: sınıfla bilinir, her değişiklikte bütün sayfa taranmaz
    const seritli = icerik.includes('class="alt-eylem');
    const kisi = oturum.kullanici || {};
    // Profil düğmelerinde aria-label yok: görünen harfler ve ad okunan adda kalır
    const avatar = `<a class="yuvarlak avatar" href="#/profil"><span class="gizli-yazi">Profil </span>${esc(baslar(kisi.ad_soyad))}</a>`;
    uyg.innerHTML = `
      ${
        karekod
          ? `<header class="km-ust"><a class="km-marka" href="#/ozet" aria-label="Eczam ana sayfa"><img src="../img/logo-isaret.svg" alt="" />Eczam</a>
             <span id="km-baglanti" role="status"></span>${faturaSekmesiVar() ? zilDugmesi() : ''}</header>`
          : selam
          ? `<header class="ust-bar selam-bar">
        <a class="selam" href="#/profil"><span class="gizli-yazi">Profil </span><span class="yuvarlak avatar">${esc(baslar(kisi.ad_soyad))}</span><span><small>${selamMetni()}</small><b>${esc(kisi.ad_soyad || '')}</b></span></a>
        ${faturaSekmesiVar() ? zilDugmesi() : ''}
      </header>`
          : `<header class="ust-bar${geri ? '' : ' ana-baslik'}">
        ${geri ? `<a class="yuvarlak" href="${typeof geri === 'string' ? geri : karekodMenuAcik && aktif === 'tara' ? '#/tara' : '#/ozet'}" aria-label="Geri">${svg('geri')}</a>` : ''}
        <h1>${esc(baslik)}</h1>
        ${faturaSekmesiVar() && aktif !== 'bildirim' ? zilDugmesi() : avatar}
      </header>`
      }
      <main class="ekran-giris${seritli ? ' seritli' : ''}">${icerik}</main>`;
    gezinmeCiz(aktif);
    if (kaydirildi) window.scrollTo(0, 0);
    kaydirildi = false;
    konumaDon();
  }

  const hataKutusu = (e) => {
    const tani = e && (e.baglantiTani || (Array.isArray(e.nedenler) ? e : null));
    if (tani && Array.isArray(tani.nedenler) && tani.nedenler.length) {
      const maddeler = tani.nedenler.map((n) =>
        `<li class="hata-neden"><strong class="hata-neden-baslik">${esc(n.baslik)}</strong><p class="hata-neden-adim">${esc(n.adim)}</p></li>`
      ).join('');
      return `<div class="hata-kutu hata-kutu-tani" role="alert">` +
        `<p class="hata-baslik">${esc(tani.baslik)}</p>` +
        (tani.ozet ? `<p class="hata-ozet">${esc(tani.ozet)}</p>` : '') +
        `<ul class="hata-nedenler">${maddeler}</ul>` +
        `</div>`;
    }
    return `<div class="hata-kutu" role="alert">${esc(e?.message ?? e)}</div>`;
  };
  const cevrimdisiNot = (veri) =>
    veri && veri.__onbellekten ? `<div class="hata-kutu" style="background:var(--sari)">Çevrimdışı: ${new Date(veri.__onbellekten).toLocaleString(YEREL)} tarihli kayıt gösteriliyor.</div>` : '';

  // ---------- Ekran: giris ----------
  const CIHAZ_ANAHTARI = 'eczam:cihaz-anahtar';
  let cihazGirisKaydi = null;
  async function cihazGirisKaydet(degisiklik) {
    if (!cihazGirisKaydi) return;
    const kayit = { ...cihazGirisKaydi, ...degisiklik };
    await window.EczamCihaz.depo.yaz('cihaz', 'giris', kayit);
    cihazGirisKaydi = kayit;
  }
  const uygulamaIcinde = () => Boolean(window.Capacitor?.getPlatform?.() && window.Capacitor.getPlatform() !== 'web') || /Ecza(nem|m)App\//.test(navigator.userAgent);
  function baglantiKabugunuAc(sorgu) {
    const kabuk = window.Capacitor?.getPlatform?.() === 'android' || /Android/.test(navigator.userAgent) ? 'https://localhost' : 'capacitor://localhost';
    location.replace(kabuk + '/index.html?' + sorgu);
  }
  // perde: yarım işin üzerinde açılan giriş (girisPerdesiAc); yoksa giriş bütün ekrandır
  function girisEkrani(mesaj, sifreDegis, perde) {
    return girisCiz(mesaj, sifreDegis, perde, perde ? (s) => perde.kok.querySelector(s) : $);
  }
  function girisCiz(mesaj, sifreDegis, perde, $) {
    if (!perde) {
      document.body.classList.remove('karekod-zemin');
      gezinme.hidden = true;
      document.body.classList.remove('ai-zemin');
    }
    if (sifreDegis) {
      uyg.innerHTML = `<div class="giris ekran-giris">
        <div class="logo-kutu"><img src="../img/logo-isaret.svg" alt="" /></div>
        <h1 class="dev-baslik">Yeni şifre belirleyin</h1>
        <p class="alt-yazi">Güvenliğiniz için devam etmeden şifrenizi değiştirmelisiniz (en az 8 karakter, harf ve rakam).</p>
        <div id="giris-hata"></div>
        <form id="sifre-form">
          <label class="etiket" for="mevcut">Mevcut şifre</label><input class="alan" id="mevcut" type="password" autocomplete="current-password" required />
          <label class="etiket" for="yeni" style="margin-top:12px">Yeni şifre</label><input class="alan" id="yeni" type="password" autocomplete="new-password" minlength="8" required />
          <button class="hap siyah" style="margin-top:18px" type="submit">Şifreyi Değiştir</button>
        </form></div>`;
      $('#sifre-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await post('/api/auth/sifre-degistir', { mevcut_sifre: $('#mevcut').value, yeni_sifre: $('#yeni').value });
          const me = await get('/api/auth/me');
          oturum.kullanici = me.user;
          toast('Şifre değiştirildi');
          if (me.user.iki_adim_kurulum_gerekli) { location.href = '../login.html?mobil=1'; return; }
          location.hash = '#/ozet';
        } catch (err) {
          $('#giris-hata').innerHTML = hataKutusu(err);
        }
      });
      return;
    }
    (perde ? perde.kok : uyg).innerHTML = `<div class="giris ekran-giris">
      <div class="logo-kutu"><img src="../img/logo-isaret.svg" alt="" /></div>
      <h1 class="dev-baslik">${perde ? 'Oturum kapandı' : 'Eczam<br />Mobil'}</h1>
      <p class="alt-yazi">${perde ? 'Yeniden girin, yazdıklarınız duruyor. Başka kullanıcı girerse silinir.' : 'Eczanenizi cebinizden izleyin.'}</p>
      <div id="giris-hata">${mesaj ? hataKutusu(typeof mesaj === 'string' ? { message: mesaj } : mesaj) : ''}</div>
      <div id="eslesme" class="eslesme" aria-live="polite" hidden></div>
      <form id="giris-form" hidden>
        <label class="etiket" for="kad">Kullanıcı adı</label><input class="alan" id="kad" autocomplete="username" autocapitalize="none" required />
        <label class="etiket" for="sif" style="margin-top:12px">Şifre</label><input class="alan" id="sif" type="password" autocomplete="current-password" required />
        <div id="kod-alan" hidden><label class="etiket" for="kod" style="margin-top:12px">Doğrulama kodu</label><input class="alan" id="kod" inputmode="numeric" autocomplete="one-time-code" maxlength="9" placeholder="6 haneli kod" /></div>
        <button class="hap siyah" style="margin-top:18px" type="submit">Giriş Yap</button>
      </form>
      <button class="eslesme-gecis" id="sifre-ile" type="button" hidden>Kullanıcı adı ve şifreyle gir</button></div>`;
    // Kullanici az once "Cikis yap" dediyse telefon kendiliginden yeniden girmez
    let cikisYapildi = false;
    try {
      cikisYapildi = sessionStorage.getItem('eczam:cikis') === '1' || Boolean(cihazGirisKaydi?.cikis);
      sessionStorage.removeItem('eczam:cikis');
    } catch { /* İsteğe bağlı işlem başarısız olduğunda akış devam eder. */ }
    const form = $('#giris-form');
    const eslesmeKutu = $('#eslesme');
    const sifreIle = $('#sifre-ile');
    let elleGiris = false;
    sifreIle.hidden = false;
    const formuGoster = () => { form.hidden = false; sifreIle.hidden = true; };
    sifreIle.onclick = () => {
      elleGiris = true;
      eslesmeDurdur();
      eslesmeKutu.hidden = true;
      formuGoster();
      $('#kad').focus();
    };
    async function girisYap() {
      const dugme = form.querySelector('button');
      if (dugme.disabled) return;
      dugme.disabled = true;
      try {
        const kodGoster = !$('#kod-alan').hidden;
        const r = await post('/api/auth/login', { kullanici_adi: $('#kad').value.trim(), sifre: $('#sif').value, kod: kodGoster ? $('#kod').value.trim() : undefined });
        istegiGeriCek();
        if (perde) {
          await cihazGirisKaydet({ cikis: false }).catch(() => {});
          return await perde.girildi(r.user);
        }
        oturum.kullanici = r.user;
        await cihazGirisKaydet({ cikis: false }).catch(() => {});
        if (r.user.sifre_degistirilmeli) return girisEkrani(null, true);
        if (r.user.iki_adim_kurulum_gerekli) { location.href = '../login.html?mobil=1'; return; }
        location.hash = '#/ozet';
      } catch (err) {
        formuGoster();
        dugme.disabled = false;
        // Iki adimli dogrulama: kod alani acilir
        if (err.kod === 'IKI_ADIM') {
          const ilk = $('#kod-alan').hidden;
          $('#kod-alan').hidden = false;
          $('#kod').focus();
          $('#giris-hata').innerHTML = ilk ? '' : hataKutusu(err);
          return;
        }
        $('#giris-hata').innerHTML = hataKutusu(err);
      }
    }
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      girisYap();
    });

    // Sifresiz giris: telefon bilgisayara eslesir. Telefon bir anahtar uretir, bilgisayarda oturumu acik kullanici
    // ekrandaki kodu "Izin ver" ile onaylar; sonra telefon o hesapla sifre sormadan girer (bkz. server/mobilEslesme.js).
    let yoklama = null;
    let eslesmeNo = 0;
    function eslesmeDurdur() { eslesmeNo++; yoklama?.durdur(); yoklama = null; }
    let sonIstek = null; // { anahtar, soz }: bu ekranın gönderdiği eşleşme isteği
    const anahtarOku = () => { try { return cihazGirisKaydi?.deger ?? localStorage.getItem(CIHAZ_ANAHTARI) ?? ''; } catch { return ''; } };
    const anahtarYaz = async (v) => {
      try {
        if (cihazGirisKaydi) await cihazGirisKaydet({ deger: v });
        else if (v) localStorage.setItem(CIHAZ_ANAHTARI, v);
        else localStorage.removeItem(CIHAZ_ANAHTARI);
      } catch { /* Depolama kapalıysa şifreyle girilir. */ }
    };
    function yeniAnahtar() {
      const b = new Uint8Array(32);
      crypto.getRandomValues(b);
      return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    const cihazAdi = () => {
      const ua = navigator.userAgent;
      return /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android telefon' : 'Telefon';
    };
    async function istek(url, govde) {
      const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(govde), keepalive: true });
      return { durum: r.status, veri: await r.json().catch(() => null) };
    }
    // Şifreyle girilince telefonun bekleyen isteği bilgisayarda sorulmaz. Anahtar saklı kalır; onaylı telefon etkilenmez.
    async function istegiGeriCek() {
      const anahtar = sonIstek?.anahtar || anahtarOku();
      if (!anahtar) return;
      try {
        await sonIstek?.soz; // Yanıtı beklenen istek geri çekmeden sonra kaydedilmesin
      } catch { /* İstek ulaşmamış olabilir; yine de geri çekilir. */ }
      await istek('/api/mobil-eslesme/geri-cek', { anahtar }).catch(() => {});
    }
    function eslesmeGoster(html) {
      eslesmeKutu.hidden = false;
      eslesmeKutu.innerHTML = html;
      sifreIle.hidden = !form.hidden;
    }
    const kodBicim = (k) => esc(String(k).replace(/^(\d{3})(\d{3})$/, '$1 $2'));
    async function eslesmeBaslat({ yeniden = false } = {}) {
      eslesmeDurdur();
      const no = eslesmeNo;
      const guncel = () => no === eslesmeNo && !elleGiris && document.body.contains(form);
      let anahtar = yeniden ? '' : anahtarOku();
      eslesmeGoster('<p class="alt-yazi">Eczane bilgisayarına bağlanılıyor…</p>');
      try {
        if (anahtar) {
          const r = await istek('/api/auth/cihaz-giris', { anahtar });
          if (!guncel()) return;
          if (r.durum === 200) return girisTamam(r.veri);
          if (r.durum === 202) return onayBekle(anahtar, r.veri.kod);
          if (r.durum === 403 && r.veri?.kod === 'HESAP_KURULUMU') {
            eslesmeKutu.hidden = true;
            $('#giris-hata').innerHTML = hataKutusu({ message: r.veri.error });
            return formuGoster();
          }
          if (r.durum === 403 && r.veri?.kod === 'CIHAZ_REDDEDILDI') {
            await anahtarYaz('');
            if (!guncel()) return;
            eslesmeGoster(`<p class="alt-yazi">Bu telefon bilgisayarda reddedildi.</p><button class="hap" id="eslesme-yeniden" type="button">Yeniden iste</button>`);
            $('#eslesme-yeniden').onclick = () => eslesmeBaslat({ yeniden: true });
            return;
          }
          // Eslesme kaldirilmis ya da istegin suresi dolmus: yeni istek
          await anahtarYaz('');
          if (!guncel()) return;
        }
        anahtar = yeniAnahtar();
        sonIstek = { anahtar, soz: istek('/api/mobil-eslesme/istek', { anahtar, ad: cihazAdi() }) };
        const r = await sonIstek.soz;
        // Bu sırada şifre formuna geçilse de anahtar saklanır; yoksa istek sahipsiz kalır ve her açılışta yenisi eklenir
        if (r.durum === 201 && document.body.contains(form)) await anahtarYaz(anahtar);
        if (!guncel()) return;
        if (r.durum !== 201) {
          // Internetteki sunucu ya da eslestirme kapali: yalnizca sifreyle giris
          eslesmeKutu.hidden = true;
          if (r.durum === 429) $('#giris-hata').innerHTML = hataKutusu({ message: r.veri?.error || 'Biraz sonra tekrar deneyin' });
          return formuGoster();
        }
        onayBekle(anahtar, r.veri.kod);
      } catch (err) {
        if (!guncel()) return;
        eslesmeKutu.hidden = true;
        if (typeof baglantiSebebiCoz === 'function') {
          const tani = baglantiSebebiCoz({ hata: err, adres: location.origin, cevrimici: navigator.onLine });
          $('#giris-hata').innerHTML = hataKutusu({ message: tani.baslik, baglantiTani: tani });
        }
        formuGoster();
      }
    }
    function onayBekle(anahtar, kod) {
      eslesmeGoster(`<p class="eslesme-baslik">Bilgisayarda onaylayın</p>
        <p class="alt-yazi">Eczane bilgisayarındaki Eczam'da "Telefon bağlanmak istiyor" penceresi açılır. Kod aynıysa <b>İzin ver</b>'e basın. Telefon, orada oturumu açık kullanıcının hesabıyla açılır.</p>
        <p class="eslesme-kod" aria-label="Eşleştirme kodu">${kodBicim(kod)}</p>
        <p class="alt-yazi eslesme-bekle">Onay bekleniyor…</p>`);
      // Gorunmeyen sekmede sormaz; ilk iki dakika 2 sn, sonra 5 sn aralikla sorar.
      const bu = gorunurYoklama({
        canli: () => yoklama === bu && document.body.contains(eslesmeKutu),
        bekle: (n) => (n < 60 ? 2000 : 5000),
        calis: async () => {
          try {
            const r = await istek('/api/auth/cihaz-giris', { anahtar });
            if (!document.body.contains(eslesmeKutu) || yoklama !== bu) return;
            if (r.durum === 200) return girisTamam(r.veri);
            if (r.durum !== 202) return eslesmeBaslat();
          } catch { /* Bağlantı koptu: bir sonraki denemede yeniden sorulur. */ }
          bu.planla();
        }
      });
      yoklama = bu;
      bu.planla();
    }
    function girisTamam(veri) {
      eslesmeDurdur();
      if (perde) {
        cihazGirisKaydet({ cikis: false }).catch(() => {});
        return perde.girildi(veri.user);
      }
      oturum.kullanici = veri.user;
      cihazGirisKaydet({ cikis: false }).catch(() => {});
      // Ayni adresteyse hashchange olmaz: yonlendirici elle cagrilir
      if (location.hash === '#/ozet') yonlendir();
      else location.hash = '#/ozet';
    }

    fetch('/api/health', { cache: 'no-store' })
      .then((r) => r.json())
      .catch(() => null)
      .then((h) => {
        if (elleGiris || !document.body.contains(form)) return;
        if (h && h.demo) {
          // Demo sunucusu kaldirildi: uygulamadaysa eczanenin bilgisayarini aramaya don
          if (uygulamaIcinde()) {
            const kabuk = window.Capacitor?.getPlatform?.() === 'android' ? 'https://localhost' : 'capacitor://localhost';
            location.replace(kabuk + '/index.html?degistir=1');
            return;
          }
          return formuGoster();
        }
        if (cikisYapildi || mesaj) {
          formuGoster();
          if (anahtarOku()) {
            eslesmeGoster('<button class="hap" id="eslesme-tekrar" type="button">Bu telefonla otomatik gir</button>');
            sifreIle.hidden = true;
            $('#eslesme-tekrar').onclick = () => { form.hidden = true; eslesmeBaslat(); };
          }
          return;
        }
        eslesmeBaslat();
      });
  }

  // ---------- Ekran: ozet ----------
  let donem = yerel('eczanem:donem', 'gun');
  const FARK_METNI = { gun: 'dünden', hafta: 'önceki 7 günden', ay: 'geçen ayın aynı gününden' };
  function farkMetni(simdi, once, donemAdi) {
    const f = simdi - once;
    if (!once && !simdi) return 'Henüz satış yok';
    return `${f >= 0 ? '+' : '−'}${tl(Math.abs(f))} ${f >= 0 ? 'fazla' : 'az'}, ${FARK_METNI[donemAdi]}`;
  }
  const DONEM_BASLIK = { gun: 'Bugünün cirosu', hafta: 'Son 7 günün cirosu', ay: 'Bu ayın cirosu' };
  // Urun izgarasi kutusu (ana sayfa populer urunler)
  // Urun gorseli yok; kategoriye gore sise rengi degisir (ayni kategori hep ayni renk)
  const siseRenk = (u) => {
    const k = String(u.kategori || u.ad || '');
    let h = 0;
    for (const c of k) h = (h * 31 + c.charCodeAt(0)) % 997;
    return [0, 150, 250, 300, 35, 110][h % 6];
  };
  const renkliSise = (u) => SISE.replace('<svg', `<svg style="filter:hue-rotate(${siseRenk(u)}deg)"`);
  // Eczanenin cektigi fotograf varsa onu, yoksa kategoriye gore renkli sise cizimini goster
  const urunGorseli = (u) =>
    u && u.gorsel_surum
      ? `<img class="urun-foto" src="/api/ilaclar/${Number(u.id)}/gorsel?v=${Number(u.gorsel_surum)}" alt="" loading="lazy" decoding="async" />`
      : renkliSise(u || {});
  // Fotografi telefonda kucult (en uzun kenar 800 px, JPEG) ve sunucuya yukle
  async function fotografYukle(ilac, dosya) {
    const bmp = await createImageBitmap(dosya, { imageOrientation: 'from-image' }).catch(() => null);
    if (!bmp) throw new Error('Fotoğraf okunamadı');
    const olcek = Math.min(1, 800 / Math.max(bmp.width, bmp.height));
    const tuval = document.createElement('canvas');
    tuval.width = Math.round(bmp.width * olcek);
    tuval.height = Math.round(bmp.height * olcek);
    tuval.getContext('2d').drawImage(bmp, 0, 0, tuval.width, tuval.height);
    const blob = await new Promise((r) => tuval.toBlob(r, 'image/jpeg', 0.82));
    const res = await fetch(`/api/ilaclar/${Number(ilac.id)}/gorsel`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
    const v = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(v.error || 'Fotoğraf yüklenemedi');
    ilac.gorsel_surum = v.gorsel_surum;
    return v.gorsel_surum;
  }
  const urunKutu = (u, i) => `<button class="urun-kutu" type="button" data-urun="${i}">
      <div class="gorsel">${urunGorseli(u)}${u.receteli ? '<span class="rozet sari">Reçeteli</span>' : u.stok != null && u.stok <= 0 ? '<span class="rozet kirmizi">Stok yok</span>' : ''}</div>
      <div class="ad">${esc(u.ad)}</div>
      <div class="alt"><span class="fiyat">${tl(u.satis_fiyati)}</span><span class="stok">${stokYazisi(u, (n) => `${n} adet`)}</span></div>
    </button>`;
  async function ozetEkrani() {
    const kisi = oturum.kullanici;
    if (!kisi) return;
    const ret = () => `<div id="kuyruk-ret">${retUyarisi()}</div>`;
    cerceve('Eczane Özeti', 'ozet', ret() + '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>', { selam: true });
    const yukleme = uyg.querySelector('main');
    const guncel = () => oturum.kullanici === kisi && yukleme.isConnected;
    let d;
    try {
      d = await get('/api/mobil/ozet?donem=' + donem, { onbellek: true });
    } catch (e) {
      if (guncel()) cerceve('Eczane Özeti', 'ozet', ret() + hataKutusu(e), { selam: true });
      return;
    }
    if (!guncel()) return;
    const islemler = HIZLI_ISLEMLER.filter((x) => !x.yetkili || ['admin', 'eczaci'].includes(kisi.rol));
    cerceve(
      'Eczane Özeti',
      'ozet',
      `${ret()}${cevrimdisiNot(d)}
      <div class="arama-satir">
        <a class="arama" href="#/urunler?ara=1">${svg('ara')}<span>İlaç, barkod veya etken madde ara</span></a>
        <a class="yuvarlak" href="#/tara" aria-label="Barkod tara">${svg('tara')}</a>
      </div>
      <section class="vitrin">
        <div class="vitrin-ust"><h2>${DONEM_BASLIK[donem]}</h2>${donemSecici()}</div>
        <div class="tutar">${tl(d.net)}</div>
        <div class="fark">${d.adet} satış · ${esc(farkMetni(d.net, d.onceki.net ?? d.onceki.toplam, d.donem))}</div>
        ${ciroDokumu(d)}
        <a class="vitrin-bag" href="#/satis"><span>Satış ayrıntıları</span>${svg('ileri')}</a>
      </section>
      <nav class="islem-izgara" aria-label="İşlemler">${islemler
        .map((x, i) => `<a class="islem" href="#/${x.k}" ${islemler.length > 8 && i > 6 ? 'hidden' : ''}><span class="islem-ikon">${svg(x.ikon)}</span><span class="islem-ad">${x.ad}</span></a>`)
        .join('')}${islemler.length > 8 ? `<button type="button" class="islem" id="o-tumu" aria-expanded="false"><span class="islem-ikon">${svg('menu')}</span><span class="islem-ad">Tümü</span></button>` : ''}</nav>
      <div class="kart-ikili">
        <a class="kart kart-dokun ${d.kritik_stok > 0 ? 'bg-sari' : ''}" href="#/urunler?filtre=kritik"><h2>Kritik stok</h2><div class="tutar">${d.kritik_stok ?? '—'}</div><div class="fark">${d.kritik_stok == null ? 'Sayım sürüyor' : 'ürün azaldı'}</div></a>
        <a class="kart kart-dokun ${d.skt_yakin > 0 ? 'bg-sari' : ''}" href="#/urunler?filtre=skt"><h2>SKT uyarısı</h2><div class="tutar">${d.skt_yakin}</div><div class="fark">parti 30 gün içinde</div></a>
      </div>
      <div class="alt-eylem"><a class="hap siyah" href="#/hizli-satis">${svg('sepet')}<span>Yeni satış</span></a></div>`,
      { selam: true }
    );
    donemBagla(ozetEkrani);
    const tumu = $('#o-tumu');
    if (tumu) tumu.onclick = () => {
      const ac = tumu.getAttribute('aria-expanded') !== 'true';
      uyg.querySelectorAll('a.islem').forEach((a, i) => { a.hidden = !ac && i > 6; });
      tumu.setAttribute('aria-expanded', ac);
      $('.islem-ad', tumu).textContent = ac ? 'Daha az' : 'Tümü';
    };
  }
  // Ciro = satış − iade; iade varsa ikisi de yazılır
  const ciroDokumu = (d) => (d.iade > 0 ? `<div class="fark">Satış ${tl(d.toplam)} · İade ${tl(d.iade)}</div>` : '');
  const donemSecici = () => `<div class="donem-sec" role="group" aria-label="Dönem">${[['gun', 'Bugün'], ['hafta', 'Hafta'], ['ay', 'Ay']]
    .map(([k, a]) => `<button type="button" data-donem="${k}" aria-pressed="${donem === k}">${a}</button>`).join('')}</div>`;
  const donemBagla = (yenile) => uyg.querySelectorAll('[data-donem]').forEach((b) => (b.onclick = () => {
    donem = b.dataset.donem;
    yerelYaz('eczanem:donem', donem);
    yenile();
  }));

  // ---------- Ekran: stok ve satis (grafik) ----------
  async function satisEkrani() {
    cerceve('Stok & Satış', 'satis', '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>', { geri: true });
    const guncel = ekranGuncelligi($('main', uyg));
    let d;
    try {
      d = await get('/api/mobil/ozet?donem=' + donem, { onbellek: true });
    } catch (e) {
      if (guncel()) cerceve('Stok & Satış', 'satis', hataKutusu(e), { geri: true });
      return;
    }
    if (!guncel()) return;
    const hedef = await get('/api/hedefler/aktif', { onbellek: true }).catch(() => null);
    if (!guncel()) return;
    const populer = Array.isArray(d.populer) ? d.populer : [];
    const maks = Math.max(1, ...d.seri.map((s) => s.toplam));
    let secili = d.seri.length - 1;
    const BG = ['bg-turuncu', 'bg-pembe', 'bg-mavi', 'bg-sari'];
    cerceve(
      'Stok & Satış',
      'satis',
      `${cevrimdisiNot(d)}
      <section class="kart bg-mor" aria-label="Ciro grafiği">
        <div class="vitrin-ust"><h2>${DONEM_BASLIK[donem]}</h2>${donemSecici()}</div>
        <div class="tutar" id="g-tutar">${tl(d.net)}</div>
        ${ciroDokumu(d)}
        <div class="grafik" id="grafik">${d.seri
          .map(
            (s, i) => `<div class="cubuk-kolon"><button class="cubuk ${i === secili ? 'secili' : ''}" data-i="${i}" aria-label="${esc(s.etiket)}: ${tl(s.toplam)}">
              <span class="dolu" style="height:${Math.max(4, (s.toplam / maks) * 100)}%"></span><span class="balon" ${i === secili ? '' : 'hidden'}>${tlKisa(s.toplam)}</span></button>
              <span class="cubuk-etiket">${esc(s.etiket)}</span></div>`
          )
          .join('')}</div>
      </section>
      <div class="kart liste-kart">
        <div class="satir"><div class="ad">Reçeteli ilaçlar</div><b>${tl(d.receteli)}</b></div>
        <div class="satir"><div class="ad">Reçetesiz ürünler</div><b>${tl(d.recetesiz)}</b></div>
        ${hedef && hedef.hedef ? `<div class="satir"><div class="ad">Aylık hedef · %${Math.round(hedef.yuzde)}<small>${tl(hedef.gerceklesen)} / ${tl(hedef.hedef)}${hedef.gunluk_gereken ? ` · günde ${tl(hedef.gunluk_gereken)} gerekli` : ''}</small>
          <span class="hedef-cubuk"><i style="width:${Math.min(100, hedef.yuzde)}%"></i></span></div></div>` : ''}
      </div>
      <h2 style="font-family:var(--font-baslik);margin:20px 4px 10px">Şubeler</h2>
      <div class="kart-ikili">${d.subeler
        .map(
          (s, i) => `<div class="kart ${BG[i % BG.length]}"><h2 style="font-size:16px">${esc(s.ad)}</h2><div class="tutar" style="font-size:24px">${tl(s.toplam)}</div>
            <div class="fark">${s.fark >= 0 ? '+' : '−'}${tl(Math.abs(s.fark))}</div></div>`
        )
        .join('')}</div>
      <div class="bolum"><h3>Popüler ürünler (son 30 gün)</h3></div>
      ${populer.length ? `<div class="urun-izgara">${populer.map(urunKutu).join('')}</div>` : '<div class="bos-kart">Son 30 günde satış yok</div>'}`,
      { geri: true }
    );
    uyg.querySelectorAll('[data-urun]').forEach((b) => (b.onclick = () => urunKarti(populer[Number(b.dataset.urun)])));
    donemBagla(satisEkrani);
    $('#grafik').addEventListener('click', (e) => {
      const c = e.target.closest('.cubuk');
      if (!c) return;
      secili = Number(c.dataset.i);
      uyg.querySelectorAll('.cubuk').forEach((x, i) => {
        x.classList.toggle('secili', i === secili);
        $('.balon', x).hidden = i !== secili;
      });
    });
  }

  // ---------- Urun karti (sheet) ----------
  // ---------- Urun rehberi (ne icin kullanilir, nasil kullanilir, uyarilar, oneriler) ----------
  const REHBER_BOLUMLER = [
    ['ne_icin', '💊', 'Ne için kullanılır?', true],
    ['kullanim', '📋', 'Nasıl kullanılır?', true],
    ['nasil_etki_eder', '⚙️', 'Nasıl etki eder?'],
    ['dikkat', '⚠️', 'Dikkat edilecekler'],
    ['yan_etkiler', '🤒', 'Yan etkiler'],
    ['kimler_kullanmamali', '🚫', 'Kimler kullanmamalı?'],
    ['etkilesimler', '🔄', 'Etkileşimler'],
    ['ozel', '🤰', 'Gebelik, çocuk ve yaşlılar'],
    ['saklama', '🧊', 'Saklama'],
    ['eczaci_onerileri', '👩‍⚕️', 'Eczacı önerileri'],
    ['hastaya_sorun', '❓', 'Satıştan önce hastaya sorun'],
    ['birlikte', '🛍️', 'Birlikte önerilebilir'],
    ['sss', '💬', 'Sık sorulan sorular']
  ];
  const KAYNAK_ADI = { 'yapay-zeka': 'Yapay zeka ile hazırlandı', eczaci: 'Eczacı tarafından düzenlendi', ornek: 'Örnek içerik' };
  const maddeler = (l, sinif = '') => (l && l.length ? `<ul class="rehber-liste ${sinif}">${l.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
  const paragraf = (m) => (m ? `<p>${esc(m)}</p>` : '');
  function rehberBolumIcerik(k, r) {
    switch (k) {
      case 'kullanim':
        return maddeler(r.kullanim) + (r.ne_zaman ? `<p class="rehber-not">🕒 ${esc(r.ne_zaman)}</p>` : '');
      case 'nasil_etki_eder':
        return paragraf(r.nasil_etki_eder);
      case 'dikkat':
        return maddeler(r.dikkat) + (r.ne_zaman_doktora ? `<p class="rehber-not uyari">🩺 ${esc(r.ne_zaman_doktora)}</p>` : '');
      case 'yan_etkiler':
        return (r.yan_etkiler_sik.length ? `<small class="rehber-alt">Sık görülen</small>${maddeler(r.yan_etkiler_sik)}` : '') + (r.yan_etkiler_ciddi.length ? `<small class="rehber-alt kirmizi">Hemen doktora başvurun</small>${maddeler(r.yan_etkiler_ciddi, 'ciddi')}` : '');
      case 'ozel':
        return (r.gebelik_emzirme ? `<small class="rehber-alt">Gebelik ve emzirme</small>${paragraf(r.gebelik_emzirme)}` : '') + (r.cocuk_yasli ? `<small class="rehber-alt">Çocuk ve yaşlılar</small>${paragraf(r.cocuk_yasli)}` : '');
      case 'saklama':
        return paragraf(r.saklama);
      case 'birlikte':
        return r.birlikte_onerilebilir
          .map(
            (b) => `<div class="rehber-oneri"><b>${esc(b.urun)}</b><small>${esc(b.neden || '')}</small>${b.urunler
              .map((u) => `<button type="button" class="satir" data-urun="${u.id}"><div class="ad">${esc(u.ad)}<small>${tl(u.satis_fiyati)}${u.raf_konumu ? ' · ' + esc(u.raf_konumu) : ''}</small></div><span class="rozet ${u.stok == null ? '' : u.stok > 0 ? 'yesil' : 'kirmizi'}">${stokYazisi(u, (n) => (n > 0 ? 'Stokta' : 'Yok'))}</span></button>`)
              .join('')}</div>`
          )
          .join('');
      case 'sss':
        return r.sik_sorulan.map((q) => `<div class="rehber-sss"><b>${esc(q.soru)}</b><p>${esc(q.cevap)}</p></div>`).join('');
      default:
        return maddeler(r[k]);
    }
  }
  // Hastaya gonderilecek sade metin (WhatsApp, SMS vb. paylasim)
  function hastaMetni(ilac, r) {
    const b = (baslik, l) => (l && l.length ? `\n${baslik}\n${l.map((x) => `• ${x}`).join('\n')}` : '');
    return `${ilac.ad}\n${r.ozet || ''}${b('Nasıl kullanılır:', r.kullanim)}${r.ne_zaman ? `\n🕒 ${r.ne_zaman}` : ''}${b('Dikkat:', r.dikkat)}${r.ne_zaman_doktora ? `\n🩺 ${r.ne_zaman_doktora}` : ''}${r.saklama ? `\nSaklama: ${r.saklama}` : ''}\n\nBu bilgiler genel bilgilendirme amaçlıdır; kullanma talimatını okuyun, sorularınız için eczacınıza danışın.`;
  }
  async function rehberOlustur(ilac) {
    // Uretim 10-40 sn surebilir: genel 15 sn sinirli api() yerine uzun zaman asimli istek
    const kontrol = new AbortController();
    const zaman = setTimeout(() => kontrol.abort(), 120000);
    try {
      const res = await fetch(`/api/urun-rehberi/${ilac.id}/olustur`, { method: 'POST', credentials: 'same-origin', signal: kontrol.signal });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Ürün bilgisi oluşturulamadı');
      return d;
    } catch (e) {
      throw e.name === 'AbortError' || e instanceof TypeError ? new Error('Bağlantı koptu; yeniden deneyin') : e;
    } finally {
      clearTimeout(zaman);
    }
  }
  function rehberCiz(kutu, ilac, perde, d) {
    const r = d.rehber;
    const cipler = [
      d.bilgi.receteli ? '<span class="rozet sari">Reçeteli</span>' : '<span class="rozet yesil">Reçetesiz</span>',
      d.bilgi.min_yas ? `<span class="rozet">${d.bilgi.min_yas}+ yaş</span>` : '',
      d.bilgi.gebelik_uyari ? `<span class="rozet kirmizi">Gebelik: ${d.bilgi.gebelik_uyari === 'kontrendike' ? 'kullanılmaz' : 'dikkat'}</span>` : '',
      d.bilgi.yasli_uyari ? '<span class="rozet sari">Yaşlılarda dikkat</span>' : '',
      d.bilgi.atc_kodu ? `<span class="rozet">ATC ${esc(d.bilgi.atc_kodu)}</span>` : ''
    ].join('');
    const resmi = [d.bilgi.kt_url && `<a class="hap" href="${esc(d.bilgi.kt_url)}" target="_blank" rel="noopener">📄 Kullanma talimatı</a>`, d.bilgi.kub_url && `<a class="hap" href="${esc(d.bilgi.kub_url)}" target="_blank" rel="noopener">📑 KÜB</a>`].filter(Boolean).join('');
    if (!r) {
      kutu.innerHTML = `<h3>Ürün bilgisi</h3><div class="rehber-cipler">${cipler}</div>
        ${d.bilgi.endikasyon ? `<div class="kart rehber-ozet"><small>Endikasyon</small><p>${esc(d.bilgi.endikasyon)}</p></div>` : ''}
        <div class="kart rehber-bos">
          <p>Bu ürün için ne işe yaradığı, nasıl kullanılacağı, yan etkileri ve satış önerileri henüz hazırlanmadı.</p>
          ${d.yapay_zeka ? '<button type="button" class="hap rehber-olustur" id="r-olustur">✨ Ürün bilgisini oluştur</button>' : '<small>Yapay zeka bağlı değil. Eczacı web panelinden bilgileri girebilir ya da Sistem → Yapay Zeka Bağlantısı ile bağlayabilir.</small>'}
        </div>${resmi ? `<div class="rehber-dugmeler">${resmi}</div>` : ''}`;
    } else {
      const bolumler = REHBER_BOLUMLER.map(([k, ikon, baslik, acik]) => [k, ikon, baslik, acik, rehberBolumIcerik(k, r)])
        .filter((b) => b[4])
        .map(([, ikon, baslik, acik, icerik]) => `<details class="rehber-bolum"${acik ? ' open' : ''}><summary><span class="rehber-ikon" aria-hidden="true">${ikon}</span>${baslik}</summary><div class="rehber-icerik">${icerik}</div></details>`)
        .join('');
      kutu.innerHTML = `<h3>Ürün bilgisi</h3><div class="rehber-cipler">${cipler}</div>
        ${r.ozet ? `<div class="kart rehber-ozet"><p>${esc(r.ozet)}</p></div>` : ''}
        <div class="kart liste-kart rehber-bolumler">${bolumler}</div>
        <div class="rehber-dugmeler">
          <button type="button" class="hap" id="r-paylas">Hastaya gönder</button>${resmi}
          ${d.duzenleyebilir && d.yapay_zeka ? '<button type="button" class="hap" id="r-olustur">↻ Yeniden oluştur</button>' : ''}
        </div>
        <p class="rehber-uyari">Bilgilendirme amaçlıdır; kesin bilgi için kullanma talimatı ve KÜB esas alınır. ${esc(KAYNAK_ADI[d.kaynak] || '')}${d.guncelleme ? ` · ${esc(String(d.guncelleme).slice(0, 10).split('-').reverse().join('.'))}` : ''}</p>`;
      $('#r-paylas', kutu).onclick = async () => {
        const text = hastaMetni(ilac, r);
        try {
          if (paylasimVar()) await paylas({ title: ilac.ad, text });
          else {
            await metniKopyala(text);
            toast('Kopyalandı; mesaja yapıştırabilirsiniz');
          }
        } catch (e) {
          if (e && e.name !== 'AbortError') toast('Paylaşılamadı');
        }
      };
      kutu.querySelectorAll('[data-urun]').forEach((b) =>
        b.addEventListener('click', async () => {
          try {
            const u = await get(`/api/ilaclar/${b.dataset.urun}`);
            perde.remove();
            urunKarti(u);
          } catch (e) {
            toast(e.message);
          }
        })
      );
    }
    const olustur = $('#r-olustur', kutu);
    if (olustur)
      olustur.onclick = async () => {
        olustur.disabled = true;
        olustur.innerHTML = '<span class="rehber-donen" aria-hidden="true"></span> Hazırlanıyor… (yarım dakika sürebilir)';
        try {
          const yeni = await rehberOlustur(ilac);
          if (kutu.isConnected) rehberCiz(kutu, ilac, perde, yeni);
        } catch (e) {
          toast(e.message);
          olustur.disabled = false;
          olustur.textContent = '✨ Yeniden dene';
        }
      };
  }
  async function rehberYukle(ilac, perde) {
    const kutu = $('#u-rehber', perde);
    if (!kutu) return;
    try {
      const d = await get(`/api/urun-rehberi/${ilac.id}`, { onbellek: true });
      if (kutu.isConnected) rehberCiz(kutu, ilac, perde, d);
    } catch {
      kutu.innerHTML = '';
    }
  }

  // ek: kart karekod okutularak açıldıysa kutunun bilgisi; sepete kutunun kendisi eklenir
  function urunKarti(ilac, ek = null) {
    const hizHtml = (analiz) => {
      if (!analiz) return '';
      const en = Math.max(1, ...analiz.haftalik);
      const bar = analiz.haftalik
        .map((h) => `<div title="${h}" style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:2px"><small style="font-weight:700">${h}</small><div style="width:100%;height:${Math.max(4, Math.round((h / en) * 44))}px;background:linear-gradient(180deg,#7cc0f5,var(--ana));border-radius:8px"></div></div>`)
        .join('');
      return `<h3>Satış hızı</h3>
        <div class="satir"><div class="ad">Son 30 günde ${analiz.son_30_gun_satis} adet<small>günde ~${ondalik(analiz.gunluk_ortalama)} adet${analiz.yetecek_gun !== null ? ` · stok ~${analiz.yetecek_gun} gün yeter` : ' · satış yok'}</small></div></div>
        <div style="display:flex;gap:8px;align-items:flex-end;height:70px;margin:6px 0 2px" role="img" aria-label="Haftalık satış">${bar}</div>
        <small style="color:var(--gri);font-weight:600">Son 4 hafta (eskiden yeniye)</small>`;
    };
    const sepetVar = Boolean(window.EczamSepet);
    let adet = 1;
    const stokEtiket = ilac.stok <= 0 ? 'Stok yok' : ilac.stok <= ilac.kritik_stok ? 'Kritik stok' : 'Stokta';
    const perde = sayfaAc(`
      <div class="urun-gorsel${ilac.gorsel_surum ? ' foto-var' : ''}">${urunGorseli(ilac)}<span class="rozet ${stokRengi(ilac)}">${stokYazisi(ilac, (n) => `${stokEtiket} · ${n}`)}</span>${
        ['admin', 'eczaci'].includes(oturum.kullanici && oturum.kullanici.rol)
          ? `<label class="foto-dugme" title="Fotoğraf çek veya yükle"><span>${ilac.gorsel_surum ? 'Değiştir' : 'Fotoğraf ekle'}</span><input type="file" accept="image/*" capture="environment" id="u-foto" hidden /></label>`
          : ''
      }</div>
      <div class="urun-ust"><h2>${esc(ilac.ad)}</h2>${
        sepetVar
          ? `<div class="adet-secici" role="group" aria-label="Adet"><button type="button" id="u-eksi" aria-label="Azalt">−</button><b id="u-adet">1</b><button type="button" id="u-arti" aria-label="Arttır">+</button></div>`
          : ''
      }</div>
      <p class="alt-yazi" style="margin:4px 0 12px">${esc(ilac.etken_madde || ilac.kategori || '')}</p>
      <div class="kart liste-kart" style="margin-bottom:6px">
      <div class="satir"><div class="ad">Raf<small>${esc(ilac.raf_konumu || 'Belirtilmemiş')}</small></div></div>
      <div class="satir"><div class="ad">Barkod<small>${esc(ilac.barkod || '—')}</small></div></div>
      ${ilac.receteli ? '<div class="satir"><div class="ad">Reçeteli ilaç</div><span class="rozet sari">Reçete</span></div>' : ''}
      ${ilac.gebelik_uyari ? `<div class="satir"><div class="ad">Gebelik/emzirme<small>${ilac.gebelik_uyari === 'kontrendike' ? 'Kontrendike' : 'Dikkatli kullanılmalı'}</small></div><span class="rozet kirmizi">Uyarı</span></div>` : ''}
      </div>
      <div id="u-ayrintilar"></div>
      <div id="u-rehber" class="rehber"><div class="yukleniyor">Ürün bilgisi yükleniyor…</div></div>
      <button class="hap" id="u-istek" style="width:100%;min-height:44px;margin-top:14px">İstek defterine ekle</button>
      ${
        sepetVar
          ? `<div class="satin-al satin-al-alt"><div><small>Toplam fiyat</small><b id="u-toplam">${tl(ilac.satis_fiyati)}</b></div><button class="hap siyah" id="u-sepet">Sepete ekle</button></div>`
          : ''
      }`);
    const ayrintilar = $('#u-ayrintilar', perde);
    if (ilac.stok != null) get(`/api/ilaclar/${ilac.id}/analiz`, { onbellek: true }).then((analiz) => {
      if (ayrintilar.isConnected && Array.isArray(analiz?.haftalik)) ayrintilar.insertAdjacentHTML('afterbegin', hizHtml(analiz));
    }).catch(() => {});
    get(`/api/ilaclar/${ilac.id}/partiler`, { onbellek: true }).then((partiler) => {
      if (!ayrintilar.isConnected || !partiler.length) return;
      ayrintilar.insertAdjacentHTML('beforeend', `<h3>Partiler</h3>${partiler
        .filter((p) => p.miktar == null || p.miktar > 0)
        .map((p) => `<div class="satir"><div class="ad">${esc(p.parti_no || 'Partisiz')}<small>SKT ${esc(gunYaz(p.skt))}</small></div><span class="rozet">${p.miktar == null ? 'Sayım sürüyor' : `${p.miktar} adet`}</span></div>`).join('')}`);
    }).catch(() => {});
    if (ilac.etken_madde) {
      get(`/api/ilaclar/${ilac.id}/muadiller`).then((muadil) => {
        if (!ayrintilar.isConnected || !muadil.length) return;
        ayrintilar.insertAdjacentHTML('beforeend', `<h3>Aynı etken madde yazılı ürünler</h3><p class="alt-yazi"><span>Doz ve biçimi karşılaştırın.</span> <span>Muadil değişimi reçete ve hekim kuralına uygun olmalıdır.</span></p>${muadil.slice(0, 6)
          .map((m) => `<div class="satir"><div class="ad">${esc(m.ad)}<small>${tl(m.satis_fiyati)}${m.raf_konumu ? ' · ' + esc(m.raf_konumu) : ''}</small>${m.engel ? `<small><b>${m.engel === 'geri_cagirma' ? 'Geri çağrılan parti: ayırın, satmayın' : 'Yalnız tarihi geçmiş kutu var: satmayın'}</b></small>` : ''}</div><span class="rozet ${m.stok == null ? '' : m.stok > 0 && !m.engel ? 'yesil' : 'kirmizi'}">${stokYazisi(m)}</span></div>`).join('')}`);
      }).catch(() => {});
    }
    rehberYukle(ilac, perde);
    const fotoGirdi = $('#u-foto', perde);
    if (fotoGirdi)
      fotoGirdi.onchange = async () => {
        const dosya = fotoGirdi.files && fotoGirdi.files[0];
        if (!dosya) return;
        try {
          toast('Fotoğraf yükleniyor…');
          await fotografYukle(ilac, dosya);
          const alan = $('.urun-gorsel', perde);
          alan.classList.add('foto-var');
          const eski = alan.querySelector('svg, img');
          if (eski) eski.outerHTML = urunGorseli(ilac);
          toast('Fotoğraf kaydedildi');
        } catch (e) {
          toast(e.message);
        }
      };
    $('#u-istek', perde).onclick = async () => {
      const kisi = window.prompt('Müşteri adı (istek defteri için):');
      if (!kisi) return;
      try {
        const r = await kuyruklaGonder('POST', '/api/istekler', { musteri_adi: kisi, ilac_id: ilac.id, adet: 1 }, `İstek: ${ilac.ad}`);
        if (!r.kuyrukta) toast('İstek defterine eklendi');
        perde.remove();
      } catch (e) {
        toast(e.message);
      }
    };
    const sepetDugme = $('#u-sepet', perde);
    if (sepetDugme)
      sepetDugme.onclick = () => {
        window.EczamSepet.ekle(ilac, adet, ek);
        perde.remove();
      };
    const adetYaz = (n) => {
      adet = Math.max(1, Math.min(999, n));
      $('#u-adet', perde).textContent = adet;
      $('#u-toplam', perde).textContent = tl(ilac.satis_fiyati * adet);
    };
    if (sepetVar) {
      $('#u-eksi', perde).onclick = () => adetYaz(adet - 1);
      $('#u-arti', perde).onclick = () => adetYaz(adet + 1);
    }
  }

  // ---------- Ekran: urunler ----------
  async function urunlerEkrani(sorgu) {
    const filtre = (sorgu && sorgu.get('filtre')) || '';
    cerceve('Ürünler', 'urunler', `<input class="alan" id="u-ara" type="search" placeholder="Ürün, barkod veya etken madde ara" aria-label="Ara" autocomplete="off" />
      <div class="cipler" role="group" aria-label="Süzgeç" style="margin-top:10px">${[['', 'Tümü'], ['kritik', 'Kritik stok'], ['skt', 'SKT yakın']]
        .map(([k, a]) => `<button class="hap ${filtre === k ? 'secili' : ''}" data-filtre="${k}">${a}</button>`)
        .join('')}</div>
      <p id="u-durum" class="alt-yazi liste-durum" role="status"></p><section class="kart" id="u-liste" style="padding:8px 18px"><div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div></section><button class="hap" id="u-daha" hidden>Daha fazla göster</button><section class="kart" id="u-rehber" style="padding:8px 18px" hidden></section>`);
    const arama = $('#u-ara');
    const hedef = $('#u-liste');
    const durum = $('#u-durum');
    const daha = $('#u-daha');
    let liste = [];
    let toplam = 0;
    let surum = '';
    let istek = 0;
    let zaman;

    async function yukle(devam = false) {
      const numara = ++istek;
      const q = arama.value.trim();
      const offset = devam ? liste.length : 0;
      daha.disabled = true;
      try {
        const veri = await katalogdaAra(q, { filtre, offset, surum: devam ? surum : '' });
        if (numara !== istek || !hedef.isConnected) return;
        devam = devam && !veri.yenilendi;
        surum = veri.surum;
        liste = devam ? liste.concat(veri.satirlar) : veri.satirlar;
        toplam = veri.toplam;
        durum.textContent = liste.length < toplam ? `${toplam} ürün · ${liste.length} gösteriliyor` : `${toplam} ürün`;
        durum.textContent += veri.__onbellekten ? ' · Çevrimdışı katalog' : '';
        hedef.innerHTML = liste.length
          ? liste.map(i => `<button class="satir" data-id="${i.id}">
              <div class="ad">${esc(i.ad)}<small>${tl(i.satis_fiyati)}${i.raf_konumu ? ' · ' + esc(i.raf_konumu) : ''}</small></div>
              <span class="rozet ${stokRengi(i)}">${stokYazisi(i)}</span></button>`).join('')
          : `<div class="bos">${MASKOT}<p>Sonuç bulunamadı</p></div>`;
        if (!devam) void listedeAra(q, numara);
      } catch (err) {
        if (numara !== istek || !hedef.isConnected) return;
        durum.textContent = `Veriler güncellenemedi: ${err.message}`;
        if (!devam) {
          liste = [];
          toplam = 0;
          hedef.innerHTML = hataKutusu(err);
        }
      } finally {
        if (numara === istek && hedef.isConnected) {
          daha.hidden = liste.length >= toplam;
          daha.disabled = false;
        }
      }
    }
    // Eczanede kayıtlı olmayan ilaç da aynı kutudan bulunur
    async function listedeAra(q, numara) {
      const kutu = $('#u-rehber');
      const bulunan = q.length < 2 || filtre ? [] : (await get('/api/titck/ara?aktif=1&q=' + encodeURIComponent(q)).catch(() => [])).filter((t) => !t.katalogda).slice(0, 20);
      if (numara !== istek || !kutu?.isConnected) return;
      kutu.hidden = !bulunan.length;
      kutu.innerHTML = bulunan.length ? `<h2 class="alt-yazi">Bütün ilaç listesinde</h2>${bulunan.map((t) => `<div class="satir"><div class="ad">${esc(t.ad)}<small>${esc(t.barkod)}${t.satis_fiyati ? ' · ' + tl(t.satis_fiyati) : ''}</small></div></div>`).join('')}` : '';
    }
    arama.addEventListener('input', () => {
      clearTimeout(zaman);
      istek++;
      daha.disabled = true;
      zaman = setTimeout(() => yukle(), 220);
    });
    if (sorgu && sorgu.get('ara') === '1') arama.focus();
    const acilacak = sorgu && sorgu.get('urun') ? kayitNo(sorgu.get('urun')) : null;
    if (acilacak) {
      // Bildirimden acilis bir kezdir: adres sadelesir
      history.replaceState(null, '', '#/urunler');
      get(`/api/ilaclar/${acilacak}`).then((ilac) => {
        if (hedef.isConnected) urunKarti(ilac);
      }).catch((e) => toast(e.message));
    }
    daha.onclick = () => yukle(true);
    uyg.querySelectorAll('[data-filtre]').forEach((b) => b.addEventListener('click', () => (location.hash = '#/urunler' + (b.dataset.filtre ? '?filtre=' + b.dataset.filtre : ''))));
    hedef.addEventListener('click', (e) => {
      const b = e.target.closest('[data-id]');
      if (b) urunKarti(liste.find((i) => i.id === Number(b.dataset.id)));
    });
    await yukle();
  }

  const androidEklenti = (ad) => window.Capacitor?.getPlatform?.() === 'android' ? window.Capacitor.Plugins?.[ad] : null;
  const yerlesikEklenti = (ad) => {
    const platform = window.Capacitor?.getPlatform?.();
    return platform === 'android' || platform === 'ios' ? window.Capacitor.Plugins?.[ad] : null;
  };
  // Uygulama içinde sırasıyla denenir: yanıt veren Capacitor eklentisi, eşleşmiş bilgisayara açık cihaz kanalı
  // (EczamCihaz), tarayıcının kendisi. Yeni uygulama köprüyü sunucu sayfasına kapatır (iPhone'da window.eczamKanal
  // bunu bildirir); eski iPhone uygulamasında http sayfasında eklentiler görünür ama çağrılar yanıtsız kalır. Bu yüzden köprü bir kez yoklanır ve her yerel çağrının süresi vardır.
  function sureli(soz, sureMs) {
    let zaman;
    return Promise.race([
      soz,
      new Promise((_, reddet) => { zaman = setTimeout(() => reddet(new Error('Telefon yanıt vermedi')), sureMs); })
    ]).finally(() => clearTimeout(zaman));
  }
  let kopru;
  const kopruYanitliyor = () => kopru ??= (async () => {
    if (window.eczamKanal) return false;
    const eklenti = yerlesikEklenti('Share');
    return eklenti?.canShare ? sureli(eklenti.canShare(), 1500).then(() => true, () => false) : true;
  })();
  // Eski uygulama bu işi tanımaz (Android hata, iPhone null döner); yanıt yoksa sonraki istekte yeniden sorulur.
  let kanal = null;
  async function kanalYetenegi(ad) {
    kanal ??= await window.EczamCihaz?.istek('cihaz-durum', {}, 5000).catch(() => null) || null;
    return kanal?.[ad] === true;
  }
  function paylasimVar() {
    return Boolean(navigator.share || yerlesikEklenti('Share') || window.EczamCihaz);
  }
  // yedek: paylaşım menüsü hiç olmayan eski uygulamada yapılacak iş; verilmezse metin kopyalanır
  async function paylas(veri, yedek = null) {
    // iPhone'da güvenli sayfada tarayıcının paylaşımı, dokunuş hakkı düşmeden hemen açılır
    if (navigator.share && !androidEklenti('Share')) return navigator.share(veri);
    const eklenti = yerlesikEklenti('Share');
    if (eklenti && await kopruYanitliyor()) return sureli(eklenti.share(veri), 180000);
    if (await kanalYetenegi('paylas')) {
      const paket = { metin: veri.text, ...(veri.title ? { baslik: String(veri.title).slice(0, 200) } : {}) };
      const sonuc = await window.EczamCihaz.istek('paylas', paket, 10000).catch(() => null);
      if (sonuc?.durum === 'tamam' || sonuc?.durum === 'mesgul') return;
    } else if (yedek) return yedek();
    await metniKopyala(veri.text);
    toast('Paylaşım menüsü açılamadı; metin kopyalandı.');
  }
  // Pano arayüzü http adresinde yoktur; o zaman eski kopyalama komutu kullanılır
  async function metniKopyala(metin) {
    if (navigator.clipboard?.writeText) {
      // Uygulama içi sayfa panoyu reddedebilir; o zaman da eski komut denenir
      try { return await navigator.clipboard.writeText(metin); } catch { /* aşağıda */ }
    }
    const kutu = document.createElement('textarea');
    kutu.value = metin;
    kutu.readOnly = true;
    kutu.style.cssText = 'position:fixed;top:0;opacity:0;font-size:16px';
    (document.querySelector('.perde .sayfa') || document.body).appendChild(kutu);
    kutu.select();
    const oldu = document.execCommand('copy');
    kutu.remove();
    if (!oldu) throw new Error('Kopyalanamadı; metni seçip kopyalayabilirsiniz.');
  }
  async function whatsAppAc(url) {
    const eklenti = androidEklenti('Browser');
    try {
      if (eklenti) await eklenti.open({ url });
      else window.open(url, '_blank', 'noopener,noreferrer');
      return true;
    } catch {
      toast('Bağlantı açılamadı');
      return false;
    }
  }

  // Kör sayım açıkken sunucu kasiyere stok göndermez; yerine bu yazı görünür
  function stokYazisi(u, yaz = (n) => String(n)) {
    return u.stok == null ? 'Sayım sürüyor' : yaz(u.stok);
  }
  function stokRengi(u) {
    return u.stok == null ? '' : u.stok <= 0 ? 'kirmizi' : u.stok <= u.kritik_stok ? 'sari' : 'yesil';
  }

  // Kamera: telefonun kendi barkod okuyucusu; okunan metni, vazgeçilirse boş metin döner. Yoksa null.
  async function yerelTarayici() {
    const eklenti = yerlesikEklenti('CapacitorBarcodeScanner');
    const acilmadi = 'Kamera açılamadı. Barkodu elle yazabilirsiniz.';
    const izinYok = 'Kamera izni kapalı. Telefonun Ayarlar bölümünden Eczam için kamerayı açın ya da barkodu elle yazın.';
    if (eklenti?.scanBarcode && await kopruYanitliyor()) {
      return async () => {
        const secenek = { hint: 17, cameraDirection: 1, scanOrientation: 1 };
        if (window.Capacitor?.getPlatform?.() === 'android') secenek.android = { scanningLibrary: 'zxing' };
        try {
          return (await sureli(eklenti.scanBarcode(secenek), 180000)).ScanResult || '';
        } catch (err) {
          if (/cancel/i.test(err.message || '')) return '';
          throw new Error(/0007$/.test(err.code || '') ? izinYok : acilmadi, { cause: err });
        }
      };
    }
    if (!await kanalYetenegi('tara')) return null;
    return async () => {
      const sonuc = await window.EczamCihaz.istek('tara', {}, 180000).catch(() => null);
      if (sonuc?.durum === 'tamam') return sonuc.metin;
      if (sonuc?.durum === 'iptal' || sonuc?.durum === 'mesgul') return '';
      throw new Error({ izin: izinYok, 'kamera-yok': 'Bu cihazda kamera kullanılamıyor. Barkodu elle yazabilirsiniz.' }[sonuc?.durum] || acilmadi);
    };
  }

  // kamera: kapsayici eleman, okundu(metin): her okumada cagrilir. Donus: durdurma fonksiyonu (kamera yoksa null).
  async function kameraBaslat(kamera, okundu) {
    const tara = await yerelTarayici();
    if (tara) {
      if (!kamera.isConnected) return null;
      kamera.classList.remove('kapali');
      kamera.innerHTML = '<button type="button" class="hap" data-yerlesik-tara>Barkod tara</button>';
      const dugme = kamera.querySelector('[data-yerlesik-tara]');
      let kapali = false;
      dugme.onclick = async () => {
        dugme.disabled = true;
        try {
          const metin = await tara();
          if (!kapali && kamera.isConnected && metin) await okundu(metin);
        } catch (err) {
          if (!kapali) toast(err.message);
        } finally {
          dugme.disabled = false;
        }
      };
      return () => { kapali = true; dugme.onclick = null; };
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.ZXing) {
      kamera.innerHTML = window.EczamCihaz && window.isSecureContext === false
        ? '<div>Barkod taramak için Eczam uygulamasını güncelleyip bilgisayarın QR koduyla bağlanın veya barkodu elle yazın.</div>'
        : window.isSecureContext === false
        ? '<div>Tarayıcı kamerası güvenli (HTTPS) bağlantı gerektirir. iPhone Safari için Profil ekranından Eczam sertifikasını kurabilir veya barkodu elle yazabilirsiniz.</div>'
        : '<div>Bu cihazda kamera kullanılamıyor. Barkodu elle yazabilirsiniz.</div>';
      return null;
    }
    let okuyucu;
    let observer;
    let stopped = false;
    const durdur = () => {
      stopped = true;
      if (observer) observer.disconnect();
      if (okuyucu) okuyucu.reset();
    };
    try {
      const ipuclari = new Map();
      ipuclari.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.EAN_13, ZXing.BarcodeFormat.EAN_8, ZXing.BarcodeFormat.CODE_128, ZXing.BarcodeFormat.QR_CODE, ZXing.BarcodeFormat.DATA_MATRIX]);
      ipuclari.set(ZXing.DecodeHintType.TRY_HARDER, true);
      okuyucu = new ZXing.BrowserMultiFormatReader(ipuclari, 200);
      kamera.className = 'kamera';
      kamera.innerHTML = '<video playsinline muted></video><div class="cerceve"></div><div class="tarama-cizgi"></div><div class="kamera-mesaj">Kodu sabit tutun; küçük kodlar için yakınlaştırın.</div><div class="kamera-araclar"><button type="button" class="hap" data-flash hidden>Fener aç</button><label hidden>Yakınlaştır <input type="range" data-zoom aria-label="Kamera yakınlaştırma" /></label></div>';
      const video = $('video', kamera);
      // Stop even if navigation happens while the permission dialog is still open.
      observer = new MutationObserver(() => { if (!kamera.isConnected) durdur(); });
      observer.observe(document.body, { childList: true, subtree: true });
      let previous = '', last = 0;
      await okuyucu.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }, video, (sonuc) => {
        if (stopped || !kamera.isConnected || !sonuc) return;
        const text = sonuc.getText();
        if (!text || (text === previous && Date.now() - last < 2500)) return;
        previous = text; last = Date.now();
        Promise.resolve(okundu(text)).catch((err) => toast(err.message));
      });
      if (stopped || !kamera.isConnected) { durdur(); return null; }
      const track = video.srcObject && video.srcObject.getVideoTracks()[0];
      const caps = track && track.getCapabilities ? track.getCapabilities() : {};
      const flash = $('[data-flash]', kamera);
      let lit = false;
      if (caps.torch && track.applyConstraints) {
        flash.hidden = false;
        flash.onclick = async () => {
          try { await track.applyConstraints({ advanced: [{ torch: !lit }] }); lit = !lit; flash.textContent = lit ? 'Fener kapat' : 'Fener aç'; }
          catch { toast('Fener bu kamerada kullanılamıyor'); }
        };
      }
      const zoom = $('[data-zoom]', kamera);
      if (caps.zoom && caps.zoom.max > caps.zoom.min && track.applyConstraints) {
        zoom.parentElement.hidden = false;
        zoom.min = caps.zoom.min; zoom.max = caps.zoom.max; zoom.step = caps.zoom.step || 0.1;
        zoom.value = track.getSettings().zoom || caps.zoom.min;
        zoom.onchange = async () => {
          try { await track.applyConstraints({ advanced: [{ zoom: Number(zoom.value) }] }); }
          catch { toast('Yakınlaştırma uygulanamadı'); }
        };
      }
      return durdur;
    } catch (e) {
      durdur();
      if (!kamera.isConnected) return null;
      kamera.className = 'kamera kapali';
      kamera.innerHTML = `<div>Kamera açılamadı (${esc(e.name === 'NotAllowedError' ? 'izin verilmedi' : e.message)}). Barkodu elle yazabilirsiniz.</div>`;
      return null;
    }
  }

  // Tarama ayarlarındaki titreşim anahtarına uyar; iPhone web sayfasında titreşim vermez
  function titre(desen) {
    try {
      const ayar = JSON.parse(localStorage.getItem('eczam:karekod-tarama') || '{}');
      if (ayar.titresim !== false && !ayar.sessiz) navigator.vibrate?.(desen);
    } catch { /* Titreşimsiz sürer. */ }
  }
  // ---------- Tarama ----------
  let tarayici = null; // { dur() }
  function taramayiDurdur() {
    if (tarayici) tarayici.dur();
    tarayici = null;
  }
  // GS1 karekod tanıma sunucuyla ortak dosyadadır (gs1.js)
  const karekodMu = (t) => window.EczamGS1.karekodMu(t);

  // satis: bağlantı yokken karekod telefonda çözülür ve ürün indirilmiş katalogdan bulunur. Geri çağırma ve seri geçmişi
  // telefonda yoktur; bilgisayar satışı alınca bakar. Sorgu ekranı bu yüzden bağlantısız yanıt vermez.
  async function barkodCoz(metin, { satis = false } = {}) {
    const t = String(metin).trim();
    if (karekodMu(t)) {
      if (!satis || (cevrimiciMi && navigator.onLine)) {
        try {
          const r = await get('/api/ilaclar/karekod?kod=' + encodeURIComponent(t));
          return { ilac: r.ilac, ek: { ...r, ham: t } };
        } catch (e) {
          if (!satis || !e.cevrimdisi) throw e;
        }
      }
      const karekod = window.EczamGS1.karekodCoz(t);
      if (!karekod) throw new Error('Karekod okunamadı');
      const { satirlar } = await katalogdaAra(karekod.barkod);
      const ilac = satirlar.find((i) => i.barkod === karekod.barkod || i.barkod === karekod.gtin) || null;
      return { ilac, ek: { karekod, ham: t, skt_gecmis: Boolean(karekod.skt && karekod.skt < turkiyeGunu()) } };
    }
    const { satirlar: liste } = await katalogdaAra(t);
    const tam = liste.find((i) => i.barkod === t) || (liste.length === 1 ? liste[0] : null);
    return { ilac: tam, ek: null, liste };
  }

  async function taraEkrani(params) {
    taramayiDurdur();
    const secim = params?.get('mod');
    const islem = secim === 'sorgu' || secim === 'notlar';
    cerceve(
      islem ? (secim === 'sorgu' ? 'Ürün sorgula' : 'Notlar’a aktar') : 'Tara',
      'tara',
      `${islem ? '' : '<div class="cipler"><button class="hap secili" data-mod="notlar">Notlar</button><button class="hap" data-mod="sorgu">Sorgu</button><a class="hap" href="#/raf-sayim">Raf sayımı</a></div>'}
      <div class="kamera kapali" id="kamera"><div>Kamera hazırlanıyor…</div></div>
      <form id="elle-form" style="display:flex;gap:10px">
        <input class="alan" id="elle" inputmode="search" placeholder="Barkod yazın veya karekod yapıştırın" aria-label="Barkod" autocomplete="off" />
        <button class="yuvarlak" style="background:var(--yesil);width:56px;height:56px" type="submit" aria-label="Ara">${svg('ara')}</button>
      </form>
      <div class="tara-alt"><button class="hap" id="qr-toplu">Toplu okumayı aç</button><button class="hap" id="qr-liste" hidden>Okunan kodlar (0)</button></div>
      <div id="sayim-bilgi"></div>`,
      { geri: islem }
    );
    const kameraAlani = $('#kamera');
    let mod = secim === 'sorgu' ? 'sorgu' : 'notlar';
    let sonOkunan = '';
    let sonZaman = 0;

    // Raf sayımı ayrı ekrandadır (#/raf-sayim): çoklu okuma, raf/bölüm taslağı ve karşılaştırma orada
    const modGuncelle = () => {
      uyg.querySelectorAll('[data-mod]').forEach((b) => b.classList.toggle('secili', b.dataset.mod === mod));
      $('#qr-toplu').hidden = mod !== 'notlar';
      $('#sayim-bilgi').innerHTML = mod === 'notlar' ? '<p class="alt-yazi">Okunan kod Eczam’a kaydedilmez; paylaşım menüsünden Notlar’a gönderilir.</p>' : '';
    };
    uyg.querySelectorAll('[data-mod]').forEach((b) =>
      b.addEventListener('click', () => {
        mod = b.dataset.mod;
        modGuncelle();
      })
    );

    modGuncelle();
    let toplu = false;
    const kodlar = new Set();
    $('#qr-toplu').onclick = () => { toplu = !toplu; $('#qr-toplu').textContent = toplu ? 'Tekli okumaya geç' : 'Toplu okumayı aç'; };
    $('#qr-liste').onclick = () => notlariGoster([...kodlar].join('\n'));
    let notAcik = false;
    const notlariGoster = (metin) => {
        notAcik = true;
        const perde = sayfaAc(`<h2>Okunan kodlar</h2><textarea class="alan" id="qr-metin" readonly></textarea>
          <p>Paylaşım menüsünden Notlar’ı seçin. Kodlar yalnızca bu ekranda tutulur.</p><button class="hap siyah" id="qr-paylas">Notlar’a gönder</button>
          <button class="hap" id="qr-kopyala">Kopyala</button><button class="hap" id="qr-devam">Yeni kod oku</button><button class="hap" id="qr-temizle">Listeyi temizle</button>`);
        $('#qr-metin', perde).value = metin;
        $('#qr-paylas', perde).hidden = !paylasimVar();
        const observer = new MutationObserver(() => { if (!perde.isConnected) { notAcik = false; observer.disconnect(); } });
        observer.observe(document.body, { childList: true });
        $('#qr-devam', perde).onclick = () => { perde.remove(); notAcik = false; };
        $('#qr-temizle', perde).onclick = () => { kodlar.clear(); $('#qr-liste').hidden = true; perde.remove(); notAcik = false; };
        $('#qr-paylas', perde).onclick = async () => {
          try {
            if (!paylasimVar()) return toast('Paylaşım desteklenmiyor. Kodu kopyalayıp Notlar’a yapıştırın.');
            await paylas({ text: metin });
          } catch (e) { if (e.name !== 'AbortError') toast('Paylaşılamadı. Kodu kopyalayabilirsiniz.'); }
        };
        $('#qr-kopyala', perde).onclick = async () => {
          try { await metniKopyala(metin); toast('Kod kopyalandı'); }
          catch { $('#qr-metin', perde).select(); toast('Seçili metni kopyalayın'); }
        };
    };
    const okundu = async (metin) => {
      if (notAcik) return;
      if (mod === 'notlar') {
        if (toplu) {
          if (kodlar.has(metin)) return;
          if (kodlar.size >= 500) return toast('500 kod sınırına ulaşıldı. Listeyi paylaşın ve temizleyin.');
          kodlar.add(metin);
          $('#qr-liste').hidden = false;
          $('#qr-liste').textContent = `Okunan kodlar (${kodlar.size})`;
          titre(40);
        } else notlariGoster(metin);
        return;
      }
      const simdi = Date.now();
      if (metin === sonOkunan && simdi - sonZaman < 2500) return;
      sonOkunan = metin;
      sonZaman = simdi;
      titre(40);
      try {
        const { ilac, ek, liste } = await barkodCoz(metin);
        if (!kameraAlani.isConnected) return;
        if (!ilac) {
          if (liste && liste.length) {
            const perde = sayfaAc(`<h2 style="font-family:var(--font-baslik)">Eşleşenler</h2>${liste
              .slice(0, 8)
              .map((i) => `<button class="satir" data-id="${i.id}"><div class="ad">${esc(i.ad)}<small>${tl(i.satis_fiyati)}</small></div><span class="rozet">${stokYazisi(i)}</span></button>`)
              .join('')}`);
            perde.addEventListener('click', (e) => {
              const b = e.target.closest('[data-id]');
              if (b) {
                perde.remove();
                urunKarti(liste.find((i) => i.id === Number(b.dataset.id)));
              }
            });
          } else toast('Ürün bulunamadı');
          return;
        }
        if (islem && ek?.karekod) {
          sayfaAc(`<h2>${esc(ilac.ad)}</h2><div class="satir"><div class="ad">Stok <b>${esc(stokYazisi(ilac))}</b>
            <small>Parti ${esc(ek.karekod.parti_no || '—')} · SKT ${esc(gunYaz(ek.karekod.skt))}</small></div></div>${ek.geri_cagirma ? '<div class="hata-kutu" role="alert">Bu parti geri çağrıldı. Satılamaz, kutuyu ayırın!</div>' : ''}`);
        } else urunKarti(ilac, ek);
      } catch (e) {
        toast(e.message);
      }
    };

    $('#elle-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = $('#elle').value.trim();
      if (v) {
        sonOkunan = '';
        okundu(v);
        $('#elle').value = '';
      }
    });

    // Kamera: yerel zxing (EAN-13, Code 128, QR, GS1 DataMatrix) — iOS WebView dahil her yerde calisir
    const dur = await kameraBaslat(kameraAlani, okundu);
    if (dur && kameraAlani.isConnected) tarayici = { dur };
    else dur?.();
  }

  // ---------- Ekran: yapay zeka asistani ----------
  // Sohbet sadece aynı kişi, şube ve yetkiyle bu oturumun belleğinde yaşar.
  let aiGecmis = [];
  let aiSahip = '';
  let aiKapat = null;
  // Masaüstü ekran adı -> telefondaki karşılığı; karşılığı olmayan ekran için düğme çıkmaz.
  const AI_SAYFALAR = { ilaclar: '#/urunler', siparisler: '#/siparisler', faturalar: '#/faturalar', satis: '#/satis' };
  const saatYaz = (t) => new Date(t).toLocaleTimeString(YEREL, { hour: '2-digit', minute: '2-digit' });
  function asistanEkrani() {
    const kisi = oturum.kullanici;
    const sahip = JSON.stringify([kisi.id, kisi.sube_id, kisi.rol, kisi.yetki_surumu]);
    if (sahip !== aiSahip) aiGecmis = [];
    aiSahip = sahip;
    const yonetici = ['admin', 'eczaci'].includes(kisi.rol);
    const { anla, bicim, komut } = window.EczamSohbet;
    const secimler = [
      ['grafik', 'Satış özeti', 'Bugünün satış özeti'],
      ...(yonetici ? [['fatura', 'Fatura özeti', 'Fatura özeti']] : [['kutu', 'Stok durumu', 'Stok durumu']]),
      ['uyari', 'Kritik stok', 'Kritik stok'], ['kutu', 'Miadı yaklaşanlar', 'Miadı yaklaşanlar']
    ];
    const secenekler = () => `<div class="ai-secimler">${secimler.map(([ikon, ad, soru]) =>
      `<button type="button" data-oneri="${esc(soru)}">${svg(ikon)}<span>${esc(ad)}</span></button>`).join('')}</div>`;
    cerceve('Eczam Asistan', 'asistan',
      `<div class="ai-ekran">
        <div class="ai-cubuk"><span>${svg('onay')} Eczam · Değişiklik onayınızla yapılır</span>
          <button type="button" id="ai-yeni">${svg('arti')} Yeni sohbet</button></div>
        <div class="ai-sohbet" id="ai-sohbet" role="log" aria-label="Sohbet" aria-live="polite" tabindex="0"></div>
        <div class="ai-kutu">
          <form id="ai-form">
            <button class="ai-mikrofon" type="button" id="ai-mik" aria-label="Sesli sor">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5M9 22h6"/></svg>
            </button>
            <textarea id="ai-metin" rows="1" maxlength="2000" enterkeyhint="send" placeholder="Bir soru yazın…" aria-label="Asistana soru"></textarea>
            <button class="ai-gonder" type="submit" aria-label="Gönder" disabled>${svg('gonder')}</button>
          </form>
        </div>
      </div>`, { geri: true });
    const sohbet = $('#ai-sohbet');
    const metin = $('#ai-metin');
    const yeni = $('#ai-yeni');
    const guncel = ekranGuncelligi(sohbet);
    let bekliyor = false;
    let saglayici = '';
    let serbest = false;
    let dinleyici = null;
    let sesliMod = false;
    let istekNo = 0;
    let onayBaglami;
    let kararVar = false;
    let sonRapor = aiGecmis.at(-1)?.rapor;
    const sinir = () => {
      const v = window.visualViewport;
      const h = Math.round(v?.height || window.innerHeight);
      uyg.style.setProperty('--ai-y', Math.round(v?.offsetTop || 0) + 'px');
      uyg.style.setProperty('--ai-h', h + 'px');
      document.body.classList.toggle('ai-dar', h < 480 || (v && window.innerHeight - h > 100));
    };
    const boyut = () => {
      metin.style.height = 'auto';
      metin.style.height = Math.min(104, metin.scrollHeight) + 'px';
      $('#ai-form .ai-gonder').disabled = bekliyor || !metin.value.trim();
      $('#ai-mik').disabled = bekliyor;
    };
    sinir();
    window.addEventListener('resize', sinir);
    window.visualViewport?.addEventListener('resize', sinir);
    window.visualViewport?.addEventListener('scroll', sinir);
    const durdur = () => {
      istekNo++;
      if (dinleyici) {
        dinleyici.onresult = dinleyici.onerror = dinleyici.onend = null;
        dinleyici.abort?.();
        dinleyici = null;
      }
      window.speechSynthesis?.cancel();
      sesliMod = false;
    };
    aiKapat = () => {
      durdur();
      window.removeEventListener('resize', sinir);
      window.visualViewport?.removeEventListener('resize', sinir);
      window.visualViewport?.removeEventListener('scroll', sinir);
      document.body.classList.remove('ai-dar');
      uyg.style.removeProperty('--ai-y');
      uyg.style.removeProperty('--ai-h');
      if (bekliyor && aiGecmis.at(-1)?.rol === 'kullanici') aiGecmis.pop();
      aiKapat = null;
    };
    const eylemler = m => {
      if (m.yardim) return secenekler();
      const r = m.rapor;
      const secim = (m.secenekler || []).map((s) => (s.soru
        ? `<button type="button" data-oneri="${esc(s.soru)}" data-etiket="${esc(s.etiket)}">${esc(s.etiket)}</button>`
        : AI_SAYFALAR[s.sayfa] ? `<a href="${AI_SAYFALAR[s.sayfa]}">${esc(s.etiket)}</a>` : '')).join('') +
        (AI_SAYFALAR[m.sayfa] ? `<a href="${AI_SAYFALAR[m.sayfa]}">Ekranı aç</a>` : '');
      if (!r) return secim && `<div class="ai-eylemler">${secim}</div>`;
      const btn = (s, ad) => `<button type="button" data-oneri="${esc(s)}">${esc(ad)}</button>`;
      const aralik = r.tur === 'stok'
        ? btn('Kritik stok', 'Kritik stok') + btn('Miadı yaklaşanlar', 'Miadı yaklaşanlar')
        : [1, 7, 30].filter(n => n !== r.gun).map(n => btn(komut(r.tur, n), n === 1 ? 'Bugün' : `Son ${n} gün`)).join('');
      const fatura = r.tur === 'fatura' && yonetici ? '<a href="#/faturalar">Faturaları aç</a>' : '';
      const yorum = saglayici && !m.yorum && !r.eksik && !r.bos
        ? `<button type="button" data-yorum="${esc(komut(r.tur, r.gun))}">${svg('ai')} ${saglayici} ile yorumla</button>` : '';
      return `<div class="ai-eylemler">${aralik}${fatura}${yorum}</div>`;
    };
    // Değişiklik kartı: eski → yeni; kayıt ancak dokununca değişir. Durum mesajın içinde tutulur, yeniden çizimde kaybolmaz.
    const kartlar = (m, i) => {
      const fark = (o) => `<strong>${esc([o.ozet, o.hedef].filter(Boolean).join(' · '))}</strong>
        <ul>${(o.fark || []).map((f) => `<li>${esc(f.alan)}: ${esc(f.once)} → ${esc(f.sonra)}</li>`).join('')}</ul>`;
      const geri = (o, j, tur) => (o.islemNo ? `<button type="button" data-geri="${i}:${tur}:${j}"${o.geriIstendi ? ' disabled' : ''}>Geri al</button>` : '');
      const yapilan = (m.tamamlananlar || []).map((o, j) => `<li>${fark(o)}${geri(o, j, 't')}</li>`).join('');
      const bekleyen = (m.onaylar || []).filter((o) => !o.durum).length;
      const satir = (m.onaylar || []).map((o, j) => `<li>${fark(o)}
        ${[o.uyari, ...(o.uyarilar || [])].filter(Boolean).map((u) => `<p class="ai-uyari">${esc(u)}</p>`).join('')}
        ${o.durum ? `<p>${esc(o.durum)}</p>${geri(o, j, 'o')}` : m.onaylar.length > 1 ? `<button type="button" data-karar="${i}:${j}">Bunu çıkar</button>` : ''}</li>`).join('');
      return (yapilan ? `<section class="ai-onay" aria-label="Yapılan işlemler"><ul>${yapilan}</ul></section>` : '') +
        (satir ? `<section class="ai-onay" aria-label="İşlem onayı"><ul>${satir}</ul>
          ${bekleyen ? `<div class="ai-eylemler"><button type="button" data-onayla="${i}"${kararVar ? ' disabled' : ''}>${m.onaylar.length > 1 ? 'Hepsini onayla' : 'Onayla'}</button>
            ${m.onaylar.length > 1 ? '' : `<button type="button" data-karar="${i}:0">Vazgeç</button>`}</div><p>Kart 5 dakika geçerlidir.</p>` : ''}
          <p role="status">${esc(m.kartSonucu || '')}</p></section>` : '') +
        (m.redler?.length ? `<p class="ai-uyari">${esc(m.redler.join(' '))}</p>` : '');
    };
    const ciz = (sona = false) => {
      if (!guncel()) return;
      yeni.disabled = !aiGecmis.length;
      boyut();
      if (!aiGecmis.length) {
        sohbet.innerHTML = `<div class="ai-karsilama">
          <div class="ai-maskot">${AI_MASKOT}</div>
          <h2>Bugün neye bakalım?</h2>
          <p>Bir rapor seçin veya “Parol stokta var mı?” gibi bir soru sorun.</p>
          ${secenekler()}
          <p class="ai-gizlilik">${serbest ? 'Eczam’ın yanıtlayamadığı sorular yapay zekâ hizmetine gönderilir. Hasta bilgisi yazmayın.'
            : 'Raporlar Eczam’da hazırlanır. Dış yorum için yalnızca özet paylaşılır. Hasta bilgisi yazmayın.'}</p>
        </div>`;
        return;
      }
      const once = sohbet.scrollTop;
      sohbet.innerHTML = aiGecmis.map((m, i) => m.rol === 'kullanici'
        ? `<div class="balon kullanici">${esc(m.metin)}</div>`
        : `<article class="balon asistan${m.hata ? ' ai-hata' : ''}">
            <div class="ai-kaynak">${svg('ai')} ${esc(m.yorum || (m.kaynak === 'yapay_zeka' ? 'Yapay zekâ hizmeti' : 'Eczam'))}<span class="saat">${saatYaz(m.zaman)}</span></div>
            <div class="ai-yanit">${m.urunler?.length ? esc(m.metin) : bicim(m.metin, esc)}</div>
            ${m.uyari ? `<p class="ai-uyari">${esc(m.uyari)}</p>` : ''}
            ${m.urunler?.length ? `<div class="ai-urunler">${m.urunler.map((u, j) =>
              `<button type="button" data-ai-urun="${i}:${j}">${urunGorseli(u)}${esc(u.ad)}<small>${tl(u.satis_fiyati)} · ${stokYazisi(u, (n) => `${n} adet`)}</small></button>`).join('')}</div>` : ''}
            ${kartlar(m, i)}
            ${i === aiGecmis.length - 1 ? eylemler(m) : ''}
          </article>`).join('') +
        (bekliyor ? '<div class="balon asistan yaziyor" role="status" aria-label="Yanıt hazırlanıyor"><span></span><span></span><span></span></div>' : '');
      const son = sohbet.lastElementChild;
      sohbet.scrollTop = sona ? Math.min(sohbet.scrollHeight, son.offsetTop - 6) : once;
    };
    get('/api/asistan/durum').then(d => {
      if (!guncel()) return;
      serbest = d.serbest === true;
      if (serbest && !aiGecmis.length) ciz();
      if (!d.etkin) return;
      saglayici = { anthropic: 'Claude', openai: 'ChatGPT' }[d.saglayici] || '';
      if (aiGecmis.at(-1)?.rapor) ciz();
    }).catch(() => { /* Yerel sorgular sağlayıcıya bağlı değildir. */ });
    // Sesli yanit: soru sesle sorulduysa cevap da okunur (Turkce ses varsa)
    const oku = (yazi) => {
      if (!window.speechSynthesis) return;
      try {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(String(yazi).replace(/[*_#`]/g, '').slice(0, 600));
        u.lang = 'tr-TR';
        const ses = speechSynthesis.getVoices().find((v) => /^tr/i.test(v.lang));
        if (ses) u.voice = ses;
        speechSynthesis.speak(u);
      } catch { /* ses yoksa sessiz */ }
    };
    async function yanitla(soru, yorum, dugme) {
      const niyet = anla(soru, sonRapor);
      if (niyet.yardim) return { metin: 'Merhaba! Hangi bilgiye bakayım?', yardim: true };
      if (niyet.acikla) {
        if (!sonRapor) return { metin: 'Hangi konuyu açıklayayım?', yardim: true };
        const r = sonRapor;
        let yanit;
        if (r.tur === 'fatura') {
          if (r.bos) yanit = 'Bu tarih aralığında kayıt yok. Daha uzun bir dönem seçebilirsiniz.';
          else if (r.eksik) yanit = 'Bazı tutarlar eksik veya gösterilemiyor. Faturaları açıp toplamları kontrol edin.';
          else yanit = 'Bu tutar alış faturalarının toplamı. Ödenmemiş borcu görmek için “Hangi depoya ne kadar borcum var?” diye sorun.';
        } else if (r.tur === 'stok') yanit = 'Kritik stok, miktarı belirlenen eşiğe düşen ürünleri gösterir. Listeden hangi ürünlerin azaldığını görebilirsiniz.';
        else yanit = 'Ciro, bu rapora giren satışlardan iadeler düşülmüş tutardır. Tahmini kâr hesaplanırken ürün maliyeti de düşülür.';
        return { metin: yanit, rapor: r };
      }
      if (niyet.urun) {
        const { satirlar, toplam } = await get('/api/ilaclar/ara?' + new URLSearchParams({ q: niyet.urun, limit: 4 }));
        // Yazım yanlışı ve ekli adlar Eczam sunucusunda aranır.
        if (!satirlar.length) return sor(soru, soru, '', dugme);
        const u = satirlar[0];
        if (toplam > 1 || satirlar.length > 1) return { metin: 'Hangi ürünü arıyorsunuz?', urunler: satirlar };
        return { metin: `${u.ad} · ${stokYazisi(u, (n) => (n <= 0 ? 'Stokta yok' : `${n} adet`))}${u.raf_konumu ? ' · Raf ' + u.raf_konumu : ''}${u.stok > 0 && u.stok <= u.kritik_stok ? ' · Kritik stok' : ''}`, urunler: [u] };
      }
      return sor(soru, niyet.komut, yorum, dugme);
    }
    // Yazılan soruda önceki mesajlar Eczam sunucusuna gider ("fiyatı ne?" hangi ürünü soruyor). Düğme ve dış yorum kendi başına yeterlidir.
    // Dış hizmete yalnız serbest sohbet açıkken yazılmış, serbest işaretli mesajlar verilebilir.
    async function sor(soru, komutMetni, yorum, dugme) {
      const isaret = serbest && !yorum ? { serbest: true } : {};
      const gecmis = yorum || dugme ? [] : aiGecmis.slice(0, -1).filter((m) => !m.hata && m.metin).slice(-12)
        .map((m) => ({ rol: m.rol, metin: (m.soru || m.metin).slice(0, 2000), ...(m.serbest && { serbest: true }) }));
      while (gecmis.length && gecmis[0].rol !== 'kullanici') gecmis.shift();
      const r = await post('/api/asistan', { mobilYerel: !yorum, ...isaret, ...(!yorum && { onayDestekli: true, ...(onayBaglami && { onayBaglami }) }), mesajlar: [...gecmis, { rol: 'kullanici', metin: komutMetni, ...isaret }] });
      if (r.netlestir && !r.secenekler?.length) return { metin: 'Hangi bilgiye bakayım? Bir konu seçebilir veya ürünün stok durumunu sorabilirsiniz.', yardim: true };
      if (r.grupKimligi) onayBaglami = r.grupKimligi;
      if (r.kartlarKapandi) for (const m of aiGecmis) for (const o of m.onaylar || []) o.durum ||= 'Vazgeçildi';
      // Dış yorum kısmi satış özetinden yazılır; ilk satır bunu söyler.
      const kismi = yorum && sonRapor?.tur === 'satis' ? 'Kısmi satış rakamı: müşteriye bağlı, reçeteli ve veresiye satışlar hariç.\n' : '';
      return { metin: kismi + r.yanit, urunler: r.urunler, rapor: yorum ? sonRapor : r.rapor, yorum,
        secenekler: r.secenekler, sayfa: r.sayfa, uyari: r.uyari, kaynak: r.kaynak,
        onaylar: r.onaylar, grupKimligi: r.grupKimligi, tamamlananlar: r.tamamlananlar, redler: r.redler };
    }
    async function kararVer(m, eylem, o) {
      if (kararVar) return;
      kararVar = true;
      m.kartSonucu = '';
      ciz();
      const secilen = o ? [o] : m.onaylar.filter((x) => !x.durum);
      try {
        const onayKimligi = o || m.onaylar.length === 1 ? secilen[0].onayKimligi : m.grupKimligi;
        const v = await post('/api/asistan/' + eylem, { onayKimligi });
        for (const x of secilen) {
          x.durum = eylem === 'onayla' ? 'Yapıldı' : 'Vazgeçildi';
          x.islemNo = eylem === 'onayla' ? (v.islemler ? v.islemler.find((y) => y.onayKimligi === x.onayKimligi)?.islemNo : v.islemNo) : undefined;
        }
      } catch (e) {
        m.kartSonucu = e.cevrimdisi ? 'İşlemin sonucu alınamadı. Bağlantı gelince kaydı ilgili ekrandan kontrol edin.' : e.message;
        if ([403, 404, 409].includes(e.status)) for (const x of secilen) x.durum = 'İşlem kapandı';
      } finally {
        kararVar = false;
        ciz();
      }
    }
    async function geriAl(o) {
      o.geriIstendi = true;
      try {
        const kart = await post('/api/asistan/geri-al', { islemNo: o.islemNo });
        aiGecmis.push({ rol: 'asistan', zaman: Date.now(), kaynak: 'yerel', metin: 'Geri almak için onaylayın.', onaylar: [kart] });
      } catch (e) {
        aiGecmis.push({ rol: 'asistan', zaman: Date.now(), hata: true, metin: e.cevrimdisi ? 'Eczam’a ulaşılamıyor. Bağlantıyı kontrol edip tekrar deneyin.' : e.message });
      }
      if (guncel()) ciz(true);
    }
    async function gonder(soru, yorum = '', etiket = '') {
      soru = String(soru || '').trim();
      if (!soru || bekliyor || !guncel()) return;
      const no = ++istekNo;
      const sesli = sesliMod;
      sesliMod = false;
      aiGecmis.push({ rol: 'kullanici', metin: yorum ? soru + ' · ' + yorum + ' yorumu' : etiket || soru, soru, serbest });
      bekliyor = true;
      if (metin.value.trim() === soru) metin.value = '';
      ciz(true);
      let sonuc;
      try {
        sonuc = await yanitla(soru, yorum, Boolean(etiket));
      } catch (e) {
        sonuc = { hata: true, metin: e.cevrimdisi ? 'Eczam’a ulaşılamıyor. Bağlantıyı kontrol edip tekrar deneyin.' : e.message };
      }
      if (no !== istekNo || !guncel()) return;
      const altta = sohbet.scrollHeight - sohbet.clientHeight - sohbet.scrollTop < 64;
      sonRapor = sonuc.rapor;
      aiGecmis.push({ rol: 'asistan', zaman: Date.now(), serbest, ...sonuc });
      if (aiGecmis.length > 40) aiGecmis.splice(0, 2);
      bekliyor = false;
      if (sonuc.hata && !metin.value && !yorum) metin.value = soru;
      ciz(altta);
      if (sesli) oku(sonuc.metin);
    }
    yeni.onclick = () => {
      durdur();
      aiGecmis = [];
      onayBaglami = undefined;
      sonRapor = null;
      bekliyor = false;
      metin.value = '';
      $('#ai-mik').classList.remove('dinliyor');
      ciz();
    };
    sohbet.onclick = async e => {
      const b = e.target.closest('button');
      if (!b || bekliyor) return;
      if (b.dataset.oneri) return gonder(b.dataset.oneri, '', b.dataset.etiket || b.dataset.oneri);
      if (b.dataset.yorum && saglayici) {
        if (window.confirm(`${saglayici} ile yorum almak için raporun güncel sayısal özeti dış hizmete gönderilecek. Devam edilsin mi?`)) {
          return gonder(b.dataset.yorum, saglayici);
        }
        return;
      }
      if (b.dataset.onayla) return e.isTrusted && kararVer(aiGecmis[b.dataset.onayla], 'onayla');
      if (b.dataset.karar) {
        const [i, j] = b.dataset.karar.split(':');
        return kararVer(aiGecmis[i], 'vazgec', aiGecmis[i].onaylar[j]);
      }
      if (b.dataset.geri) {
        const [i, tur, j] = b.dataset.geri.split(':');
        return geriAl(aiGecmis[i][tur === 'o' ? 'onaylar' : 'tamamlananlar'][j]);
      }
      if (!b.dataset.aiUrun) return;
      const [i, j] = b.dataset.aiUrun.split(':').map(Number);
      try {
        const urun = await get('/api/ilaclar/' + aiGecmis[i].urunler[j].id);
        if (guncel() && b.isConnected) urunKarti(urun);
      } catch (hata) { if (guncel()) toast(hata.message); }
    };
    // Mikrofon: tarayicinin konusma tanima ozelligi; yoksa klavyedeki dikte tusuna yonlendirilir
    const Tanima = window.SpeechRecognition || window.webkitSpeechRecognition;
    $('#ai-mik').addEventListener('click', () => {
      const dugme = $('#ai-mik');
      if (!Tanima) {
        metin.focus();
        return toast('Bu cihazda doğrudan sesli giriş yok; klavyedeki 🎤 (dikte) tuşuyla konuşabilirsiniz');
      }
      if (dinleyici) return dinleyici.stop();
      dinleyici = new Tanima();
      dinleyici.lang = 'tr-TR';
      dinleyici.interimResults = true;
      dinleyici.maxAlternatives = 1;
      dugme.classList.add('dinliyor');
      dinleyici.onresult = (e) => {
        const son = e.results[e.results.length - 1];
        metin.value = [...e.results].map((r) => r[0].transcript).join(' ');
        boyut();
        if (son.isFinal) {
          sesliMod = true;
          gonder(metin.value);
        }
      };
      dinleyici.onerror = (e) => toast(e.error === 'not-allowed' ? 'Mikrofon izni verilmedi' : 'Ses anlaşılamadı, tekrar deneyin');
      dinleyici.onend = () => {
        dugme.classList.remove('dinliyor');
        dinleyici = null;
      };
      try {
        dinleyici.start();
      } catch {
        dugme.classList.remove('dinliyor');
        dinleyici = null;
      }
    });
    $('#ai-form').addEventListener('submit', (e) => {
      e.preventDefault();
      gonder(metin.value);
    });
    metin.addEventListener('keydown', (e) => {
      if (!e.isComposing && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        gonder(metin.value);
      }
    });
    metin.addEventListener('input', boyut);
    ciz(true);
  }

  // ---------- Ekran: bildirimler ----------
  const SEVIYE_RENK = { danger: 'bg-mercan', warn: 'bg-sari', info: 'bg-mavi', ok: 'bg-yesil' };
  async function bildirimEkrani() {
    cerceve('Bildirimler', 'bildirim', '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>');
    const guncel = ekranGuncelligi($('main', uyg));
    let d;
    try {
      d = await get('/api/bildirim-merkezi', { onbellek: true });
    } catch (e) {
      if (guncel()) cerceve('Bildirimler', 'bildirim', hataKutusu(e));
      return;
    }
    if (!guncel()) return;
    rozetSayisiniYaz(rozetToplami(d));
    const fb = d.fatura && Array.isArray(d.fatura.olaylar) ? d.fatura : { okunmamis: 0, olaylar: [] };
    cerceve(
      'Bildirimler',
      'bildirim',
      `${cevrimdisiNot(d)}
      ${
        d.ogeler.length || fb.olaylar.length
          ? d.ogeler
              .map(
                (o) => `<div class="kart bildirim-kart ${SEVIYE_RENK[o.seviye] || 'bg-krem'}"><div style="display:flex;gap:12px;align-items:center">
                  <div style="flex:1;min-width:0;overflow-wrap:anywhere"><h2 style="font-size:17px;margin:0 0 2px">${esc(o.baslik)}</h2><div style="font-weight:600;font-size:13.5px">${esc(o.aciklama)}</div></div>
                  <span class="rozet" style="font-size:16px">${o.sayi}</span></div></div>`
              )
              .join('')
          : `<div class="bos">${MASKOT}<p>Her şey yolunda! Bekleyen uyarı yok.</p></div>`
      }
      ${fb.olaylar.length ? `<section id="fb-liste" style="margin-top:8px">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0"><h2 style="font-size:18px;margin:0;flex:1 1 auto;min-width:0">Fatura bildirimleri</h2>
        ${fb.okunmamis && !d.__onbellekten ? '<button class="hap" id="fb-hepsi">Tümünü okundu say</button>' : ''}</div>
        ${fb.olaylar.map((o) => `<div class="kart ${o.durum === 'cozuldu' ? 'bg-yesil' : SEVIYE_RENK[o.seviye] || 'bg-krem'} bildirim-kart">
          <h2 style="font-size:16px;margin:0 0 2px">${o.okundu ? '' : '• '}${esc(o.baslik)}</h2>
          <div style="font-weight:600;font-size:13.5px">${esc(o.aciklama)}</div>
          ${o.cozum ? `<div style="font-size:13px;margin-top:4px">${esc(o.cozum)}</div>` : ''}
          ${o.okundu || d.__onbellekten ? '' : `<button class="hap" style="margin-top:8px" data-fb-okundu="${Number(o.id)}">Okundu</button>`}
        </div>`).join('')}</section>` : ''}
      <div class="alt-eylem"><button class="hap siyah" id="sicaklik-ac">Soğuk zincir ölçümü gir</button></div>`
    );
    const okunduGonder = async (adres) => {
      try {
        await post(adres, {});
        bildirimEkrani();
      } catch (err) {
        toast(err.message);
      }
    };
    uyg.querySelectorAll('[data-fb-okundu]').forEach((b) => (b.onclick = () => okunduGonder(`/api/bildirim-merkezi/fatura/${Number(b.dataset.fbOkundu)}/okundu`)));
    const hepsi = $('#fb-hepsi');
    if (hepsi) hepsi.onclick = () => okunduGonder('/api/bildirim-merkezi/fatura/okundu');
    $('#sicaklik-ac').addEventListener('click', () => {
      const perde = sayfaAc(`<h2 style="font-family:var(--font-baslik);margin:0 0 12px">Soğuk zincir ölçümü</h2>
        <form id="sic-form"><label class="etiket" for="sic-d">Dolap</label><input class="alan" id="sic-d" value="Buzdolabı" />
        <label class="etiket" for="sic-t" style="margin-top:12px">Sıcaklık (°C)</label><input class="alan" id="sic-t" type="number" step="0.1" inputmode="decimal" required />
        <p class="alt-yazi" style="margin-top:10px">Kabul edilen aralık 2–8 °C.</p>
        <button class="hap siyah" type="submit">Kaydet</button></form>`);
      $('#sic-form', perde).addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const r = await kuyruklaGonder('POST', '/api/kalite/sicaklik', { dolap: $('#sic-d', perde).value, sicaklik: Number($('#sic-t', perde).value) }, 'Sıcaklık ölçümü');
          perde.remove();
          toast(r.kuyrukta ? 'Sıraya alındı' : r.aralik_disi ? `Dikkat: ${r.sicaklik} °C aralık dışında!` : 'Ölçüm kaydedildi');
          if (!r.kuyrukta) bildirimEkrani();
        } catch (err) {
          toast(err.message);
        }
      });
    });
  }

  const PUSH_CIHAZ = 'eczanem:push-cihaz';
  // Android'de sunucu sayfasına Capacitor köprüsü gelmez, iPhone'da kapalıdır (eski uygulamada yalnız http sayfasında); kabuk aynı işlemleri
  // cihaz kanalından verir (MainActivity, AppDelegate). Arayüz PushNotifications eklentisiyle aynıdır.
  const kanalDinleyicileri = {};
  const kanalPush = {
    durum: () => window.EczamCihaz.istek('bildirim-durum'),
    checkPermissions: async () => ({ receive: (await kanalPush.durum())?.izin }),
    requestPermissions: async () => ({ receive: await window.EczamCihaz.istek('bildirim-izin', {}, 90000) }),
    addListener: async (ad, f) => {
      kanalDinleyicileri[ad] = f;
      return { remove: async () => { delete kanalDinleyicileri[ad]; } };
    },
    register: async () => {
      let value;
      try { value = await window.EczamCihaz.istek('bildirim-kaydet'); } catch { /* Aşağıda kayıt hatası bildirilir. */ }
      if (value) kanalDinleyicileri.registration?.({ value });
      else kanalDinleyicileri.registrationError?.({});
    },
    unregister: () => window.EczamCihaz.istek('bildirim-kapat')
  };
  const androidKabugu = () => /EczamDepo\//.test(navigator.userAgent) && Boolean(window.EczamCihaz);
  const pushEklenti = () => {
    if (androidKabugu()) return kanalPush;
    if (window.Capacitor?.getPlatform?.() !== 'ios') return null;
    const kanalGerek = window.eczamKanal || location.protocol === 'http:';
    return kanalGerek && window.EczamCihaz ? kanalPush : window.Capacitor.Plugins?.PushNotifications;
  };
  const pushAyarAdresi = () => '/api/bildirim-cihazlari' + (androidKabugu() ? '?platform=android' : '');
  let pushIslemi;
  let pushKisi;
  const PUSH_BASLIK = {
    gun_sonu: 'Gün sonu özeti', kritik_stok: 'Kritik stok', sicaklik: 'Soğuk zincir uyarısı', fatura: 'Fatura okuma',
    urun_bilgisi: 'Toplu ürün bilgisi', ilac_hatirlatma: 'İlaç hatırlatmaları', fatura_bildirimi: 'Fatura bildirimleri'
  };

  // Fatura bildirimi tercihleri: hangi türler ve vade için kaç gün önce. Telefon izninden bağımsızdır.
  const VADE_ESIK_AD = { 15: '15 gün önce', 7: '7 gün önce', 3: '3 gün önce', 1: '1 gün önce', 0: 'Vade günü' };
  async function faturaTercihProfili(hedef) {
    const t = await get('/api/bildirim-merkezi/fatura/tercihler');
    if (!hedef.isConnected || !t.turler.length) return;
    hedef.hidden = false;
    const vadeVar = t.turler.some((x) => x.kod === 'vade_yaklasiyor');
    hedef.innerHTML = `<summary>Fatura bildirimleri</summary>
      <form data-fatura-tercih>
        ${t.turler.map((x) => `<label class="satir"><span>${esc(x.ad)}</span><input type="checkbox" name="tur" value="${esc(x.kod)}" ${x.acik ? 'checked' : ''} /></label>`).join('')}
        ${vadeVar ? `<p class="alt-yazi" style="margin:10px 0 4px">Vade hatırlatması</p>
          ${t.vade_secenekleri.map((e) => `<label class="satir"><span>${VADE_ESIK_AD[e] || e}</span><input type="checkbox" name="esik" value="${Number(e)}" ${t.vade_esikleri.includes(e) ? 'checked' : ''} /></label>`).join('')}` : ''}
        <button class="hap" type="submit">Bildirim tercihlerini kaydet</button>
      </form>`;
    hedef.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const kutular = [...e.target.querySelectorAll('input')];
      const govde = { turler: Object.fromEntries(kutular.filter((b) => b.name === 'tur').map((b) => [b.value, b.checked])) };
      if (vadeVar) govde.vade_esikleri = kutular.filter((b) => b.name === 'esik' && b.checked).map((b) => Number(b.value));
      try {
        await put('/api/bildirim-merkezi/fatura/tercihler', govde);
        toast('Bildirim tercihleri kaydedildi');
      } catch (err) { toast(err.message); }
    };
  }
  const cevirPush = (metin) => window.EczamDil?.t(metin) || metin;

  function pushKaydol(izinSor = false) {
    const eklenti = pushEklenti();
    const kim = oturum.kullanici?.id;
    if (!kim || !eklenti) return Promise.resolve(false);
    if (pushIslemi) return pushIslemi;
    pushIslemi = (async () => {
      const ayar = await get(pushAyarAdresi());
      if (!ayar.aktif) return false;
      // Firebase yapılandırması olmayan Android derlemesinde kayıt istenmez.
      if (eklenti === kanalPush && !(await eklenti.durum().catch(() => null))?.kullanilabilir) return false;
      let izin = await eklenti.checkPermissions();
      if (izinSor && izin.receive === 'prompt') izin = await eklenti.requestPermissions();
      if (izin.receive !== 'granted') {
        if (izinSor) throw new Error(cevirPush(androidKabugu() ? 'Bildirim iznini telefonun Ayarlar bölümünden açın.' : 'Bildirim iznini iPhone Ayarları’ndan açın.'));
        return false;
      }
      let dinleyici;
      let hataDinleyici;
      let sure;
      try {
        const sonuc = await new Promise((resolve, reject) => {
          sure = setTimeout(() => reject(new Error(cevirPush('Telefon bildirimi kaydedilemedi.'))), 12000);
          (async () => {
            dinleyici = await eklenti.addListener('registration', resolve);
            hataDinleyici = await eklenti.addListener('registrationError', () => reject(new Error(cevirPush('Telefon bildirimi kaydedilemedi.'))));
            await eklenti.register();
          })().catch(reject);
        });
        if (oturum.kullanici?.id !== kim) return false;
        await post('/api/bildirim-cihazlari', { platform: androidKabugu() ? 'android' : 'ios', belirtec: sonuc.value });
        yerelYaz(PUSH_CIHAZ, { belirtec: sonuc.value, kullanici: kim });
        pushKisi = kim;
        return true;
      } finally {
        clearTimeout(sure);
        await Promise.allSettled([dinleyici?.remove(), hataDinleyici?.remove()]);
      }
    })().finally(() => { pushIslemi = null; });
    return pushIslemi;
  }

  async function pushKapat() {
    if (!pushEklenti()) return;
    if (pushIslemi) await pushIslemi.catch(() => {});
    const cihaz = yerel(PUSH_CIHAZ, null);
    try {
      if (cihaz?.belirtec) await post('/api/bildirim-cihazlari/kapat', { belirtec: cihaz.belirtec, ...(androidKabugu() ? { platform: 'android' } : {}) });
    } finally {
      if (cihaz) await pushEklenti().unregister().catch(() => {});
      yerelYaz(PUSH_CIHAZ, null);
      pushKisi = null;
    }
  }

  async function pushProfili(hedef) {
    if (!pushEklenti()) return;
    const android = androidKabugu();
    const kanaldan = pushEklenti() === kanalPush;
    // null: eşleşmemiş ya da eski kabuk; kullanilabilir=false: Firebase yapılandırması olmayan derleme.
    const durum = kanaldan ? await kanalPush.durum().catch(() => null) : null;
    const ayar = await get(pushAyarAdresi());
    if (!hedef.isConnected) return;
    if (!android && !ayar.aktif) return;
    if (kanaldan && (!durum?.kullanilabilir || !ayar.aktif)) {
      const neden = durum?.kullanilabilir ? 'Bu bilgisayarda Android telefon bildirimi henüz kurulmamış.'
        : durum ? 'Bu uygulama sürümünde telefon bildirimi yok.'
          : 'Telefon bildirimi için uygulamayı güncelleyin ve bilgisayarın QR koduyla bağlanın.';
      hedef.hidden = false;
      hedef.innerHTML = `<summary>Telefon bildirimleri</summary><p class="alt-yazi">${neden}</p>`;
      return;
    }
    const bagli = yerel(PUSH_CIHAZ, null)?.kullanici === oturum.kullanici?.id;
    hedef.hidden = false;
    hedef.innerHTML = `<summary>Telefon bildirimleri</summary>
      <form data-push-tercihleri>
        ${Object.entries(PUSH_BASLIK).filter(([k]) => oturum.kullanici.rol !== 'kasiyer' || k === 'kritik_stok')
          .map(([k, baslik]) => `<label class="satir"><span>${baslik}</span><input type="checkbox" name="${k}" ${ayar.tercihler[k] ? 'checked' : ''} /></label>`).join('')}
        <button class="hap" type="submit">Bildirim tercihlerini kaydet</button>
      </form>
      <button class="hap" type="button" data-push-cihaz>${android ? (bagli ? 'Bu telefonda bildirimleri kapat' : 'Bu telefonda bildirimleri aç') : bagli ? 'Bu iPhone’da bildirimleri kapat' : 'Bu iPhone’da bildirimleri aç'}</button>`;
    hedef.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const tercihler = Object.fromEntries([...e.target.querySelectorAll('input')].map((b) => [b.name, b.checked]));
        await put('/api/bildirim-cihazlari/tercihler', tercihler);
        toast('Bildirim tercihleri kaydedildi');
      } catch (err) { toast(err.message); }
    };
    hedef.querySelector('[data-push-cihaz]').onclick = async (e) => {
      e.target.disabled = true;
      try {
        if (bagli) await pushKapat();
        else if (!await pushKaydol(true)) return;
        await pushProfili(hedef);
      } catch (err) { toast(err.message); }
      finally { e.target.disabled = false; }
    };
  }

  function sertifikaKilavuzuAc(veri) {
    const yol = veri.indirme_yolu || '/eczam-ca.crt';
    const tamAdres = (location.origin && location.origin !== 'null' ? location.origin : '') + yol;
    const parmakIzi = veri.ca_parmak_izi || '';
    const perde = sayfaAc(
      `<h2 style="font-family:var(--font-baslik);margin:0 0 8px">iPhone Safari güvenli bağlantı</h2>
      <p class="alt-yazi" style="margin:0 0 12px">Safari’de güvenli bağlantı (HTTPS) ve tarayıcı kamerası için Eczam yerel sertifikasını iPhone’a bir kez kurun.</p>
      <ol class="sertifika-adimlar">
        <li>Aşağıdaki <code>/eczam-ca.crt</code> adresini iPhone’da <strong>Safari</strong> ile açın ve <strong>İzin Ver</strong>’e dokunun.</li>
        <li><strong>Ayarlar → Genel → VPN ve Aygıt Yönetimi</strong> (veya Ayarlar üstünde <strong>Profil İndirildi</strong>) → <strong>Eczam Yerel Sertifika Yetkilisi</strong> → <strong>Yükle</strong>.</li>
        <li>Yükleme ekranında <strong>Daha Fazla Bilgi</strong> bölümündeki <strong>SHA-256</strong> parmak izini aşağıdaki değerle karşılaştırın.</li>
        <li><strong>Ayarlar → Genel → Hakkında → Sertifika Güven Ayarları</strong> → <strong>Eczam Yerel Sertifika Yetkilisi</strong> anahtarını açın.</li>
      </ol>
      ${parmakIzi ? `<div class="sertifika-kutu">
        <div class="etiket" style="margin:0 0 4px">Doğrulanacak parmak izi (SHA-256)</div>
        <code class="sertifika-kod" id="p-sertifika-parmak-izi">${esc(parmakIzi)}</code>
      </div>` : ''}
      <div class="sertifika-kutu">
        <div class="etiket" style="margin:0 0 4px">Safari indirme adresi</div>
        <code class="sertifika-kod">${esc(tamAdres)}</code>
      </div>
      <div class="sertifika-eylemler">
        <a class="hap siyah" style="text-align:center;text-decoration:none" href="${esc(yol)}" target="_blank" rel="noopener noreferrer" download>Sertifikayı indir (/eczam-ca.crt)</a>
        ${parmakIzi ? '<button type="button" class="hap" id="p-parmak-kopyala">Parmak izini kopyala</button>' : ''}
        <button type="button" class="hap" id="p-sertifika-adres-kopyala">İndirme adresini kopyala</button>
      </div>`
    );
    const kopyala = async (metin, mesaj) => {
      try {
        await metniKopyala(metin);
        toast(mesaj);
      } catch {
        toast('Kopyalanamadı; metni seçip kopyalayabilirsiniz.');
      }
    };
    const pDugme = $('#p-parmak-kopyala', perde);
    if (pDugme) pDugme.onclick = () => kopyala(parmakIzi, 'Parmak izi kopyalandı');
    const aDugme = $('#p-sertifika-adres-kopyala', perde);
    if (aDugme) aDugme.onclick = () => kopyala(tamAdres, 'Sertifika adresi kopyalandı');
  }

  async function sertifikaProfili(hedef) {
    // Safari sertifikası uygulamanın içinde işe yaramaz; yalnız tarayıcıda gösterilir
    if (!hedef || androidKabugu() || ['ios', 'android'].includes(window.Capacitor?.getPlatform?.())) return;
    const veri = await get('/api/mobil/sertifika');
    if (!hedef.isConnected || !veri?.ca_indirilebilir) return;
    hedef.hidden = false;
    hedef.innerHTML = `<div class="satir">
      <div class="ad">iPhone Safari sertifikası<small>Güvenli bağlantı (HTTPS)</small></div>
      <span class="rozet ${veri.simdi_https ? 'yesil' : 'sari'}">${veri.simdi_https ? 'HTTPS' : 'HTTP'}</span>
    </div>
    <button type="button" class="satir" id="p-sertifika-ac"><span class="ad">Kurulum adımları ve parmak izi</span>${svg('ileri')}</button>`;
    $('#p-sertifika-ac', hedef).onclick = () => sertifikaKilavuzuAc(veri);
  }

  // ---------- Ekran: profil ----------
  async function profilEkrani() {
    cerceve('Profil', 'profil', '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>', { geri: true });
    const guncel = ekranGuncelligi($('main', uyg));
    const u = oturum.kullanici;
    const bekleyen = kuyrukOku().filter(aktifKuyrukOgesiMi);
    const rafBekleyenler = await window.EczamRafSayimOturum?.bekleyenTaslaklar?.().catch(() => []) || [];
    if (!guncel()) return;
    const rafBekleyenToplam = rafBekleyenler.reduce((t, x) => t + x.bekleyen, 0);
    const toplamBekleyen = bekleyen.length + rafBekleyenToplam;
    const bagli = cevrimiciMi && sunucuYanitVerdi;
    const baglantiMetni = !cevrimiciMi ? 'Çevrimdışı' : bagli ? 'Sunucuya bağlı' : 'Sunucu yanıtı doğrulanmadı';
    cerceve(
      'Profil',
      'profil',
      `<section class="kart liste-kart">
        <div class="satir"><span class="yuvarlak avatar" aria-hidden="true">${esc(baslar(u.ad_soyad))}</span><div class="ad">${esc(u.ad_soyad)}<small>${esc(u.rol)} · ${esc(u.kullanici_adi)}</small></div></div>
        <div class="satir"><div class="ad">Bağlantı</div><span class="${bagli ? 'say' : cevrimiciMi ? 'rozet sari' : 'rozet kirmizi'}">${baglantiMetni}</span></div>
        <div class="satir"><div class="ad">Bekleyen kayıtlar<small>Bağlantı gelince gönderilir${rafBekleyenToplam ? ` · Raf sayımı: ${rafBekleyenToplam}` : ''}</small></div><span class="${toplamBekleyen ? 'rozet sari' : 'say'}" id="kuyruk-rozet">${toplamBekleyen}</span></div>
        ${bekleyen.length ? '<button class="hap siyah" id="p-gonder">Bekleyenleri şimdi gönder</button><button class="hap" id="p-bekleyen">Bekleyen kayıtları incele</button>' : ''}
        ${rafBekleyenToplam ? '<a class="hap" href="#/raf-sayim">Bekleyen raf taslaklarını incele</a>' : ''}
        ${bagliKurulum && !bagli ? '<button class="hap" id="p-yeniden-baglan">Bilgisayara yeniden bağlan</button>' : ''}
      </section>
      <section class="kart liste-kart">
        <label class="satir"><span class="ad">Tema</span><select id="p-tema" class="alan">
          <option value="sistem">Cihaz teması</option><option value="light">Aydınlık</option><option value="dark">Karanlık</option>
        </select></label>
        <div class="satir"><div class="ad">Dil</div><div class="cipler" role="group" aria-label="Dil"><button class="hap ${window.EczamDil && EczamDil.dil === 'tr' ? 'secili' : ''}" data-dil="tr">Türkçe</button><button class="hap ${window.EczamDil && EczamDil.dil === 'en' ? 'secili' : ''}" data-dil="en">English</button></div></div>
        <label class="satir"><span class="ad">Karekod menüsü</span><input type="checkbox" id="p-karekod-menu" ${karekodMenuAcik ? 'checked' : ''} /></label>
      </section>
      <details class="kart liste-kart ek-secenek profil-bolum" id="p-push" hidden></details>
      <details class="kart liste-kart ek-secenek profil-bolum" id="p-fatura-bildirim" hidden></details>
      <section class="kart liste-kart profil-bolum" id="p-hesap" aria-label="Hesap ve uygulama">
        <div id="p-sertifika" hidden></div>
        <button type="button" class="satir" id="p-sifre"><span class="ad">Şifremi değiştir</span>${svg('ileri')}</button>
        ${(window.Capacitor?.getPlatform?.() === 'android' || /Ecza(nem|m)App\//.test(navigator.userAgent)) ? `<button type="button" class="satir" id="p-sunucu"><span class="ad">Sunucuyu değiştir</span>${svg('ileri')}</button>` : ''}
        <a class="satir" href="/gizlilik.html"><span class="ad">Gizlilik politikası</span>${svg('ileri')}</a>
        <button type="button" class="satir" id="p-sil"><span class="ad">Hesabım ve veri silme</span>${svg('ileri')}</button>
      </section>
      <section class="kart liste-kart profil-bolum"><button type="button" class="satir" id="p-cikis"><span class="ad">Çıkış yap</span></button></section>
      <p class="alt-yazi profil-surum">Eczam Mobil 1.0</p>`,
      { geri: true }
    );
    sertifikaProfili($('#p-sertifika')).catch(() => {});
    pushProfili($('#p-push')).catch(() => {});
    faturaTercihProfili($('#p-fatura-bildirim')).catch(() => {});
    uyg.querySelectorAll('[data-dil]').forEach((b) => (b.onclick = () => window.EczamDil && EczamDil.ayarla(b.dataset.dil)));
    const temaSecimi = $('#p-tema');
    temaSecimi.value = mobilTemaOku();
    temaSecimi.onchange = () => {
      try { localStorage.setItem(temaAnahtari, temaSecimi.value); }
      catch { toast('Tema tercihi kaydedilemedi'); }
      mobilTemaUygula();
    };
    $('#p-karekod-menu').onchange = (e) => {
      yerelYaz('eczam:karekod-menu', e.target.checked);
      if (yerel('eczam:karekod-menu', true) === e.target.checked) location.reload();
      else {
        e.target.checked = karekodMenuAcik;
        toast('Karekod menüsü tercihi kaydedilemedi');
      }
    };
    const g = $('#p-gonder');
    if (g) g.onclick = async () => { await kuyruguBosalt(); profilEkrani(); };
    const incele = $('#p-bekleyen');
    if (incele) incele.onclick = bekleyenleriAc;
    async function cikisTamamla({ bekleyenleriKoru = true } = {}) {
      if (kuyrukIslemi) await kuyrukIslemi;
      taramayiDurdur();
      oturumuKapat();
      await pushKapat().catch(() => {});
      try { await post('/api/auth/logout'); } catch { /* İsteğe bağlı işlem başarısız olduğunda akış devam eder. */ }
      await cihazGirisKaydet({ cikis: true }).catch(() => {});
      cihazVerileriniTemizle({ bekleyenleriKoru });
      try { sessionStorage.setItem('eczam:cikis', '1'); } catch { /* İsteğe bağlı işlem başarısız olduğunda akış devam eder. */ }
      window.location.replace(location.pathname + '#/giris');
    }
    $('#p-cikis').onclick = async () => {
      const kendiKuyruk = kuyrukOku().filter(aktifKuyrukOgesiMi);
      const rafBekleyen = await window.EczamRafSayimOturum?.bekleyenTaslaklar?.().catch(() => []) || [];
      const rafAdet = rafBekleyen.reduce((t, x) => t + x.bekleyen, 0);
      if (!kendiKuyruk.length && !rafAdet) {
        await cikisTamamla({ bekleyenleriKoru: true });
        return;
      }
      const rafListesi = rafBekleyen.length
        ? `<div class="kart liste-kart">${rafBekleyen.map((x) => `<div class="satir"><div class="ad">${esc(x.bolumAdi)}<small>Sayım #${x.sayimId}</small></div><span class="rozet sari">${x.bekleyen} bekleyen</span></div>`).join('')}</div>`
        : '';
      const perde = sayfaAc(`<h2 style="font-family:var(--font-baslik);margin:0 0 8px">Gönderilmemiş kayıtlar var</h2>
        <p class="alt-yazi" style="margin:0 0 12px">${kendiKuyruk.length ? `${kendiKuyruk.length} genel işlem` : ''}${kendiKuyruk.length && rafAdet ? ' ve ' : ''}${rafAdet ? `${rafAdet} raf sayımı okuması` : ''} henüz sunucuya ulaşmadı. Kayıtlarınız silinmeden ne yapmak istersiniz?</p>
        ${rafListesi}
        <p class="alt-yazi" style="margin:0 0 12px">Telefonda saklayarak çıkarsanız bu kayıtlar yalnız sizin hesabınız ve şubenizle tekrar giriş yapıldığında görünür.</p>
        <div style="display:grid;gap:10px">
          <button type="button" class="hap siyah" id="p-cikis-gonder">Şimdi gönder ve çık</button>
          <button type="button" class="hap" id="p-cikis-sakla">Kayıtları telefonda saklayarak çık</button>
          ${rafBekleyen.length ? '<button type="button" class="hap" id="p-cikis-incele">Raf taslaklarını incele</button>' : ''}
          <button type="button" class="hap" id="p-cikis-iptal">İptal</button>
        </div>`);
      $('#p-cikis-iptal', perde).onclick = () => perde.remove();
      const inceleDugme = $('#p-cikis-incele', perde);
      if (inceleDugme) inceleDugme.onclick = () => {
        perde.remove();
        location.hash = '#/raf-sayim';
      };
      $('#p-cikis-sakla', perde).onclick = async () => {
        perde.remove();
        await cikisTamamla({ bekleyenleriKoru: true });
      };
      $('#p-cikis-gonder', perde).onclick = async (ev) => {
        const d = ev.currentTarget;
        d.disabled = true;
        if (kendiKuyruk.length) await kuyruguBosalt().catch(() => {});
        if (rafAdet) await window.EczamRafSayimOturum?.bekleyenleriGonder?.().catch(() => {});
        const kalanKuyruk = kuyrukOku().filter(aktifKuyrukOgesiMi).length;
        const kalanRaf = (await window.EczamRafSayimOturum?.bekleyenTaslaklar?.().catch(() => []) || []).reduce((t, x) => t + x.bekleyen, 0);
        if (!kalanKuyruk && !kalanRaf) {
          perde.remove();
          await cikisTamamla({ bekleyenleriKoru: true });
          return;
        }
        d.disabled = false;
        toast('Bazı kayıtlar sunucuya gönderilemedi; telefonda saklanıyor');
      };
    };
    const sunucuDugme = $('#p-sunucu');
    const yenidenBaglan = $('#p-yeniden-baglan');
    if (yenidenBaglan) yenidenBaglan.onclick = () => baglantiKabugunuAc('yeniden=1');
    if (sunucuDugme) {
      // Yerel bağlantı ekranı eski adresi yeni sunucu seçilene kadar saklar.
      sunucuDugme.onclick = async () => {
        const metin = androidKabugu() ? 'Sunucu seçim ekranı açılsın mı? Bu telefondaki sunucu bildirimleri kapatılır.'
          : 'Sunucu seçim ekranı açılsın mı? Bu iPhone’daki sunucu bildirimleri kapatılır.';
        if (window.confirm(window.EczamDil?.t(metin) || metin)) {
          await pushKapat().catch(() => {});
          const kabuk = window.Capacitor?.getPlatform?.() === 'android' ? 'https://localhost' : 'capacitor://localhost';
          location.href = kabuk + '/index.html?degistir=1';
        }
      };
    }
    $('#p-sifre').onclick = () => {
      const perde = sayfaAc(`<h2 style="font-family:var(--font-baslik);margin:0 0 12px">Şifre değiştir</h2>
        <form id="ps-form"><label class="etiket" for="ps-m">Mevcut şifre</label><input class="alan" id="ps-m" type="password" autocomplete="current-password" required />
        <label class="etiket" for="ps-y" style="margin-top:12px">Yeni şifre</label><input class="alan" id="ps-y" type="password" autocomplete="new-password" minlength="8" required />
        <button class="hap siyah" style="margin-top:16px" type="submit">Değiştir</button></form>`);
      $('#ps-form', perde).addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await post('/api/auth/sifre-degistir', { mevcut_sifre: $('#ps-m', perde).value, yeni_sifre: $('#ps-y', perde).value });
          perde.remove();
          toast('Şifre değiştirildi');
        } catch (err) {
          toast(err.message);
        }
      });
    };
    $('#p-sil').onclick = () => {
      const perde = sayfaAc(`<h2>Hesap ve veri silme</h2>
        <p>Hesabınız ve giriş bilgileriniz kalıcı olarak silinir, tüm cihazlardaki oturumlar kapanır. İşletmenin satış ve stok kayıtları korunur; hesabınıza olan kullanıcı bağlantıları kaldırılır. Son yöneticiyseniz önce başka bir yönetici oluşturmalısınız.</p>
        <form id="sil-form"><label for="sil-sifre">Mevcut şifre</label>
        <input class="alan" id="sil-sifre" type="password" autocomplete="current-password" required />
        <button class="hap siyah" type="submit">Hesabımı kalıcı olarak sil</button></form>
        <a href="/gizlilik.html">Gizlilik politikasını oku</a>`);
      $('#sil-form', perde).onsubmit = async (e) => {
        e.preventDefault();
        if (!window.confirm('Hesabınız kalıcı olarak silinsin mi? Bu işlem geri alınamaz.')) return;
        const button = $('button[type="submit"]', perde);
        button.disabled = true;
        try {
          await post('/api/auth/hesabi-sil', { sifre: $('#sil-sifre', perde).value });
          await cihazGirisKaydet({ deger: '', cikis: true }).catch(() => {});
          cihazVerileriniTemizle();
          oturumuKapat();
          perde.remove();
          location.hash = '#/giris';
          toast('Hesabınız silindi');
        } catch (err) { toast(err.message); button.disabled = false; }
      };
    };
  }

  // ---------- Bildirime dokunus ----------
  // Bildirim yalniz tur ve kayit numarasi tasir. Adres bildirimden alinmaz: bilinen tur uygulamanin kendi ekranina
  // eslenir; digerleri bildirim listesine duser. Kayit normal oturumlu istekle sorulur (sube ve yetki sunucuda).
  const faturaHedefi = { denetim: (id) => `/api/faturalar/${id}?kalemler=gerektiginde`, rota: (id) => `#/fatura-tara?fatura=${id}` };
  const BILDIRIM_HEDEFLERI = {
    fatura: faturaHedefi,
    fatura_hata: faturaHedefi,
    fatura_bildirimi: faturaHedefi,
    kritik_stok: { denetim: (id) => `/api/ilaclar/${id}`, rota: (id) => `#/urunler?urun=${id}` },
    gun_sonu: { kayitsiz: true, denetim: () => '/api/gun-sonu/onizleme', rota: () => '#/gun-sonu' }
  };
  // Telefonda son oturum acan kullanici: oturum kapaliyken bekleyen hedef baska kullaniciya acilmaz
  const BILDIRIM_KISI = 'eczam:bildirim-kisi';
  let bildirimHedefi = null;
  let bildirimNo = 0;
  let acilisMesaji = '';
  const kayitNo = (v) => (/^[1-9]\d{0,14}$/.test(String(v)) ? Number(v) : null);
  function bildirimeDokunuldu(veri) {
    bildirimNo++;
    bildirimHedefi = { tur: String(veri?.tur), kayit: kayitNo(veri?.kayit), kisi: oturum.kullanici?.id ?? yerel(BILDIRIM_KISI, null) };
    bildirimHedefineGit();
  }
  function bildirimRotasi(rota) {
    if (location.hash === rota) yonlendir();
    else location.hash = rota;
  }
  async function bildirimHedefineGit() {
    const hedef = bildirimHedefi;
    const kisi = oturum.kullanici;
    if (!hedef || !kisi || kisi.sifre_degistirilmeli || kisi.iki_adim_kurulum_gerekli) return;
    bildirimHedefi = null;
    if (hedef.kisi && hedef.kisi !== kisi.id) return;
    const no = bildirimNo;
    const tanim = Object.hasOwn(BILDIRIM_HEDEFLERI, hedef.tur) ? BILDIRIM_HEDEFLERI[hedef.tur] : null;
    let rota = '#/bildirim';
    let mesaj = '';
    if (tanim && (tanim.kayitsiz || hedef.kayit)) {
      try {
        await get(tanim.denetim(hedef.kayit));
        rota = tanim.rota(hedef.kayit);
      } catch (e) {
        // Oturum dusmus: get() giris ekranina goturur, hedef giristen sonra acilir
        if (e.durum === 401) {
          if (no === bildirimNo) bildirimHedefi = { ...hedef, kisi: kisi.id };
          return;
        }
        mesaj = e.cevrimdisi ? 'Bağlantı yok; bildirimin kaydı açılamadı.' : 'Bu kayıt açılamadı: silinmiş olabilir ya da yetkiniz yok.';
      }
    }
    if (no !== bildirimNo || oturum.kullanici !== kisi) return;
    // Acik fatura penceresi kendi "Kapat" dugmesiyle kapatilir; kayit suruyorsa kapanmaz ve ekran degismez
    const pencere = document.querySelector('dialog.ft-kalem-pencere[open]');
    pencere?.querySelector('.ft-kalem-pencere-ust button')?.click();
    if (pencere?.open) return toast('İşlem sürüyor; bitince bildirimlerden açın.');
    acilisMesaji = mesaj;
    bildirimRotasi(rota);
  }
  if (pushEklenti()) {
    Promise.resolve(pushEklenti().addListener('pushNotificationActionPerformed', (olay) => {
      bildirimeDokunuldu(olay?.notification?.data);
    })).catch(() => {});
  }
  // Kabuk dokunulan bildirimi cihaz kanalindan bir kez verir; eski kabuk bu istegi reddeder.
  if (pushEklenti() === kanalPush) {
    const sor = async () => {
      const veri = await window.EczamCihaz.istek('bildirim-hedef').catch(() => null);
      if (veri?.tur) bildirimeDokunuldu(veri);
    };
    window.addEventListener('eczam-bildirim', sor);
    sor();
  }

  const EKRANLAR = {
    ozet: ozetEkrani, satis: satisEkrani, urunler: urunlerEkrani, bildirim: bildirimEkrani, profil: profilEkrani, asistan: asistanEkrani,
    tara: (params) => karekodMenuAcik ? EKRANLAR.karekod(params) : taraEkrani(params),
    'tara-islem': taraEkrani
  };
  // Islem ekranlari (mobil-islemler.js) cekirdegin yardimcilariyla kaydolur
  const ekranTemizle = [() => aiKapat?.()];
  oturumTemizle.push(() => {
    aiKapat?.();
    aiGecmis = [];
    aiSahip = '';
    $('#ai-sohbet')?.replaceChildren();
  });
  const oturumHazir = [];
  let sonHazirOturum;
  const cekirdekYardimcilari = { gorunurYoklama, $, esc, tl, svg, get, post, put, katalogdaAra, mobilSatis, mobilIslemKimligi, turkiyeGunu, kuyrukKaydiSil, kuyrukDurumu, katalogKampanyalari: () => window.EczamKatalog.kampanyalar(katalogSahibi()).catch(() => null), katalogUrunu: (id) => window.EczamKatalog.urun(katalogSahibi(), id).catch(() => null), kapanisUyarisi, kuyruklaGonder, toast, toastYeri, sayfaAc, cerceve, hataKutusu, cevrimdisiNot, oturum, oturumTemizle, oturumHazir, oturumuKapat, oturumBitti, yarimIsler, sunucuErisiminiDogrula, bagliKurulumMu: () => Boolean(bagliKurulum), sunucuBagliMi: () => Boolean(cevrimiciMi && sunucuYanitVerdi), uyg, urunKarti, barkodCoz, kameraBaslat, yerelTarayici, paylasimVar, paylas, metniKopyala, vurgula, titre, geriDurak, whatsAppAc, yerel, yerelYaz, ekranTemizle, ekranGuncelligi, karekodMenuAcik };
  if (typeof window.EczamEklenti === 'function') Object.assign(EKRANLAR, window.EczamEklenti(cekirdekYardimcilari));
  // Faturalar sekmesi (faturalar.js)
  if (typeof window.EczamFaturalar === 'function') Object.assign(EKRANLAR, window.EczamFaturalar(cekirdekYardimcilari));
  // Karekodla raf sayımı (raf-sayim.js): giriş, kamera ve sonuç ekranları
  if (typeof window.EczamRafSayim === 'function') Object.assign(EKRANLAR, window.EczamRafSayim(cekirdekYardimcilari));
  async function yonlendir() {
    if (girisPerdesi) {
      // Giriş yapılmadan başka adrese geçildi (geri tuşu): yarım iş bırakılır
      oturumuKapat();
      if (location.hash !== '#/giris') { location.hash = '#/giris'; return; }
    }
    const no = ++ekranNo;
    const hash = location.hash;
    const secimGuncel = () => no === ekranNo && hash === location.hash;
    taramayiDurdur();
    ekranTemizle.forEach((f) => f());
    toastKapat();
    document.querySelectorAll('.perde').forEach((p) => p.remove());
    ekranGecisi();
    const [yol, sorgu] = location.hash.replace(/^#\/?/, '').split('?');
    const ad = yol === 'karekod' ? 'tara' : yol || 'ozet';
    if (ad === 'giris') return girisEkrani();
    if (!oturum.kullanici) {
      try {
        const me = await get('/api/auth/me');
        if (!secimGuncel()) return;
        if (me.user.sifre_degistirilmeli) {
          oturum.kullanici = me.user;
          return girisEkrani(null, true);
        }
        oturum.kullanici = me.user;
      } catch (e) {
        if (!secimGuncel()) return;
        if (e.cevrimdisi) {
          // Cevrimdisi iken son bilinen kullaniciyla onbellekteki ekranlar acilabilsin
          const son = yerel('eczanem:kullanici', null);
          if (son) oturum.kullanici = son;
          else return girisEkrani(e.baglantiTani || baglantiSebebiCoz({ hata: e, adres: location.origin, cevrimici: navigator.onLine }));
        } else return girisEkrani();
      }
    }
    if (oturum.kullanici.iki_adim_kurulum_gerekli) { location.href = '../login.html?mobil=1'; return; }
    yerelYaz('eczanem:kullanici', oturum.kullanici);
    yerelYaz(BILDIRIM_KISI, oturum.kullanici.id);
    if (pushKisi !== oturum.kullanici.id && yerel(PUSH_CIHAZ, null)?.kullanici === oturum.kullanici.id) pushKaydol().catch(() => {});
    kuyruguBosalt().catch(() => {});
    kuyrukPlanla();
    if (bagliKurulum && sonHazirOturum !== oturum.kullanici) {
      sonHazirOturum = oturum.kullanici;
      window.EczamRafSayimOturum?.bekleyenleriPlanla?.();
      oturumHazir.forEach((hazir) => hazir());
    }
    if (cevrimiciMi) surumDenetle();
    katalogGuncelle();
    (EKRANLAR[ad] || ozetEkrani)(new URLSearchParams(sorgu || ''));
    if (acilisMesaji) { toast(acilisMesaji); acilisMesaji = ''; }
    bildirimHedefineGit();
    // Bildirim rozeti icin sayiyi arka planda tazele (ekran basina degil, en cok 15 sn'de bir)
    aktifEkran = ad;
    if (ad !== 'bildirim') rozetTazele();
  }
  // Sunucu güncellenince: servis çalışanı (önbellek) yenilenir ve kısa "Eczam güncellendi" bildirimi gösterilir.
  // Telefondan güncelleme başlatılamaz; yalnızca bilgi verilir. Metinler textContent ile yazılır (toast).
  let surumDenetlendi = false;
  async function surumDenetle() {
    if (surumDenetlendi) return;
    surumDenetlendi = true;
    try {
      const s = await get('/api/sistem/surum');
      const surum = String(s && s.surum || '');
      if (!/^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(surum)) return;
      const anahtar = 'eczam:mobil-surum';
      const onceki = localStorage.getItem(anahtar);
      localStorage.setItem(anahtar, surum);
      if (!onceki || onceki === surum || !/^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(onceki)) return;
      if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration('/mobil/').then((r) => r && r.update()).catch(() => {});
      const liste = await get('/api/sistem/yenilikler?sonra=' + encodeURIComponent(onceki)).catch(() => []);
      const ilk = Array.isArray(liste) && liste[0] && Array.isArray(liste[0].maddeler) && liste[0].maddeler[0] ? String(liste[0].maddeler[0].baslik || '').slice(0, 140) : '';
      toast(`Eczam güncellendi (v${surum})${ilk ? ' — neler yeni: ' + ilk : ''}`);
    } catch { /* bilgi bildirimi uygulamayı engellemez */ }
  }

  function mobilBaslat() {
    window.addEventListener('hashchange', yonlendir);
    yonlendir();
  }
  async function cihazVerileriniAc() {
    await cihazKuyrugunuAc();
    if (!bagliKurulum) return;
    const cihaz = window.EczamCihaz.depo;
    const onceki = localStorage.getItem(CIHAZ_ANAHTARI);
    cihazGirisKaydi = await cihaz.oku('cihaz', 'giris');
    if (!cihazGirisKaydi) {
      cihazGirisKaydi = { deger: onceki || '', cikis: sessionStorage.getItem('eczam:cikis') === '1' };
      if (onceki || cihazGirisKaydi.cikis) await cihaz.yaz('cihaz', 'giris', cihazGirisKaydi);
    }
    if (onceki) localStorage.removeItem(CIHAZ_ANAHTARI);
  }
  if (window.EczamCihaz) cihazVerileriniAc().then(mobilBaslat).catch(() => {
    uyg.innerHTML = '<main><p role="alert">Cihazdaki bekleyen kayıtlar açılamadı.</p><button type="button" class="hap">Yeniden dene</button></main>';
    uyg.querySelector('button').onclick = () => location.reload();
  });
  else mobilBaslat();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('/mobil/sw.js', { scope: '/mobil/' }).catch(() => {});
  }
})();
