window.AsistanPenceresi = {
  baslat(menuSayfalari) {
    const bul = (id) => document.getElementById('asistan-' + id);
    const kok = bul('pencere');
    const panel = bul('panel');
    const ac = bul('ac');
    const kapat = bul('kapat');
    const metin = bul('metin');
    const liste = bul('mesajlar');
    const durum = bul('durum');
    const palet = bul('palet');
    const gonder = bul('gonder');
    const sayfalar = new Set(menuSayfalari);
    const baglantiYok = "Yapay zekâ bağlantısı kurulmamış. Yönetici, Ayarlar'dan Claude anahtarını girebilir.";
    const yanitYok = 'Yanıt alınamadı. Biraz sonra tekrar deneyin.';
    let mesajlar = [];
    let etkin = false;
    let yaziyor = false;
    let konusma = 0;
    let durumIstegi = 0;

    for (const oge of [ac, kapat, metin, liste]) {
      oge.setAttribute('aria-label', WebDil.t(oge.getAttribute('aria-label')));
    }

    function guncelle() {
      gonder.disabled = !etkin || yaziyor || !metin.value.trim();
    }

    function baglantiGoster(varMi) {
      etkin = varMi;
      palet.hidden = varMi;
      durum.textContent = WebDil.t(varMi ? '' : baglantiYok);
      guncelle();
    }

    async function baglantiKontrolEt() {
      const istek = ++durumIstegi;
      if (!navigator.onLine) return baglantiGoster(false);
      if (!yaziyor) durum.textContent = WebDil.t('Bağlantı kontrol ediliyor…');
      try {
        const sonuc = await Api.get('/api/asistan/durum?pencere=1');
        if (istek === durumIstegi && !yaziyor) baglantiGoster(sonuc.etkin === true);
      } catch {
        if (istek === durumIstegi && !yaziyor) baglantiGoster(false);
      }
    }

    function pencereyiGoster(acik) {
      panel.hidden = !acik;
      ac.setAttribute('aria-expanded', String(acik));
      if (acik) {
        metin.focus();
        baglantiKontrolEt();
      } else {
        ac.focus();
      }
    }

    function mesajEkle(rol, icerik, sayfa) {
      const satir = document.createElement('div');
      satir.className = 'asistan-mesaj';
      satir.dataset.rol = rol;
      const yazar = document.createElement('strong');
      yazar.textContent = WebDil.t(rol === 'kullanici' ? 'Siz' : 'Asistan');
      const govde = document.createElement('p');
      govde.textContent = icerik;
      satir.append(yazar, govde);
      if (rol === 'asistan' && sayfalar.has(sayfa)) {
        const hedef = document.createElement('button');
        hedef.type = 'button';
        hedef.className = 'ez-dugme ez-dugme--ikincil';
        hedef.textContent = WebDil.t('Sayfayı aç');
        hedef.addEventListener('click', () => { location.hash = sayfa; });
        satir.append(hedef);
      }
      liste.append(satir);
      liste.scrollTop = liste.scrollHeight;
      return satir;
    }

    async function mesajGonder() {
      const soru = metin.value.trim();
      if (!soru || !etkin || yaziyor || document.getElementById('ekran-kilidi')) return;
      const istekKonusmasi = konusma;
      const kullaniciMesaji = { rol: 'kullanici', metin: soru };
      const satir = mesajEkle('kullanici', soru);
      metin.value = '';
      yaziyor = true;
      durum.textContent = WebDil.t('Asistan yazıyor…');
      guncelle();
      try {
        const { yanit, sayfa } = await Api.post('/api/asistan', { pencere: true, mesajlar: [...mesajlar, kullaniciMesaji].slice(-19) });
        if (istekKonusmasi !== konusma) return;
        if (typeof yanit !== 'string' || !yanit.trim()) throw new Error(yanitYok);
        mesajlar = [...mesajlar, kullaniciMesaji, { rol: 'asistan', metin: yanit }].slice(-18);
        mesajEkle('asistan', yanit, sayfa);
        durum.textContent = etkin ? '' : WebDil.t(baglantiYok);
      } catch (err) {
        if (istekKonusmasi !== konusma) return;
        satir.remove();
        if (!metin.value) metin.value = soru;
        if (err.data?.kapali || !navigator.onLine || err.message === 'Sunucuya ulaşılamıyor; bağlantıyı kontrol edin') baglantiGoster(false);
        else durum.textContent = err.status && WebDil.dil === 'tr' ? err.message : WebDil.t(yanitYok);
      } finally {
        if (istekKonusmasi === konusma) {
          yaziyor = false;
          guncelle();
        }
      }
    }

    function temizle() {
      konusma++;
      mesajlar = [];
      yaziyor = false;
      liste.replaceChildren();
      metin.value = '';
      durum.textContent = palet.hidden ? '' : WebDil.t(baglantiYok);
      guncelle();
    }

    ac.addEventListener('click', () => pencereyiGoster(panel.hidden));
    kapat.addEventListener('click', () => pencereyiGoster(false));
    bul('yeni').addEventListener('click', () => {
      temizle();
      metin.focus();
      baglantiKontrolEt();
    });
    palet.addEventListener('click', () => {
      pencereyiGoster(false);
      CommandPalette.ac();
    });
    metin.addEventListener('input', guncelle);
    metin.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      mesajGonder();
    });
    bul('form').addEventListener('submit', (e) => {
      e.preventDefault();
      mesajGonder();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !panel.hidden &&
          !document.querySelector('dialog[open], [aria-modal="true"]:not([hidden]), .modal-backdrop')) {
        e.preventDefault();
        pencereyiGoster(false);
      }
    });
    window.addEventListener('offline', () => {
      durumIstegi++;
      baglantiGoster(false);
    });
    window.addEventListener('online', () => { if (!panel.hidden) baglantiKontrolEt(); });
    window.addEventListener('pagehide', temizle);
    kok.hidden = false;
  }
};
