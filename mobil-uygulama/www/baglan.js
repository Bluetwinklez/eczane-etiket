// Eczam Mobil kabugu: eczanedeki Eczam sunucusunu yerel agda kendisi bulur, dogrular, kaydeder
// ve uygulamayi ona acar. Bulamazsa (ya da internetteki bir sunucu icin) adres elle girilir.
// Adres cihazda saklanir (localStorage).
(() => {
  'use strict';
  const ANAHTAR = 'eczanem:sunucu';
  const PORT = 3000;
  const HTTPS_PORT = 3443;
  // Turkiye'deki modemlerin yaygin yerel aglari; en yaygin olan once taranir
  const AGLAR = [
    '192.168.1', '192.168.0', '192.168.2', '192.168.3', '192.168.4', '192.168.5',
    '192.168.10', '192.168.11', '192.168.100', '192.168.88', '192.168.178',
    '10.0.0', '10.0.1', '10.10.10', '172.16.0',
    // Telefon/bilgisayar paylasimli erisim noktalari (Android, Windows, iPhone)
    '192.168.43', '192.168.137', '172.20.10',
  ];
  // Eski surumlerdeki demo sunucusu: uygulama artik ona baglanmaz; kayitliysa silinir ve eczane aranir
  const ESKI_DEMO = /^https:\/\/eczam-demo\.onrender\.com$/;
  const ESZAMANLI = 64;
  const YOKLAMA_MS = 1200;
  const ACILIS_MS = 12_000;
  const simdi = () => window.performance?.now() ?? Date.now();
  const olcumler = [];
  const jsBaslangici = simdi();
  function olc(asama, ms) {
    const sure = Math.max(0, Math.round(ms));
    olcumler.push({ asama, ms: sure });
    window.webkit?.messageHandlers?.eczamAcilis?.postMessage({ asama, ms: sure });
  }
  function baglantiOlc(basla, adres) {
    olc('sunucu_baglantisi', simdi() - basla);
    // Cross-origin Resource Timing yalnız izin verilen evreleri verir.
    const zamanlama = window.performance?.getEntriesByName(adres + '/api/health', 'resource').at(-1);
    if (!zamanlama || zamanlama.startTime < basla) return;
    if (zamanlama.domainLookupStart > 0) olc('yoklama_dns', zamanlama.domainLookupEnd - zamanlama.domainLookupStart);
    if (zamanlama.secureConnectionStart > 0) olc('yoklama_https', zamanlama.connectEnd - zamanlama.secureConnectionStart);
  }
  olc('kabuk_js_baslangici', window.performance ? jsBaslangici : 0);

  const $ = (s) => document.querySelector(s);
  const hataKutu = $('#hata');
  const adresInput = $('#adres');
  const dugme = $('#baglan');
  const form = $('#form');
  const arama = $('#arama');
  const aramaMetin = $('#arama-metin');
  const aramaAyrinti = $('#arama-ayrinti');
  const aramaCubuk = $('#arama-cubuk');
  const bulunanlar = $('#bulunanlar');
  const bulunanListe = $('#bulunan-liste');
  const tekrarDugme = $('#tekrar-ara');
  const elleDugme = $('#elle');
  const agDugme = $('#agda-ara');
  const kayitliDugme = $('#kayitli-baglan');
  const taslakDugme = $('#taslak-ac');
  const aciklama = $('#aciklama');

  const oku = () => {
    try {
      return localStorage.getItem(ANAHTAR) || '';
    } catch (e) {
      return '';
    }
  };
  const hata = (m) => {
    hataKutu.textContent = m;
    hataKutu.hidden = !m;
  };

  // Yerel ag: localhost, 10.x, 172.16-31.x, 192.168.x, *.local
  function yerelAdresMi(host) {
    if (host === 'localhost' || /\.local$/i.test(host)) return true;
    // Match complete IPv4 addresses, never public names such as 192.168.example.com.
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
    const ip = host.split('.').map(Number);
    if (ip.some((n) => n > 255)) return false;
    return ip[0] === 127 || ip[0] === 10 ||
      (ip[0] === 192 && ip[1] === 168) ||
      (ip[0] === 172 && ip[1] >= 16 && ip[1] <= 31);
  }

  // Kullanicinin yazdigini guvenli bir kok adrese cevirir; gecersizse null + mesaj
  function adresiHazirla(ham) {
    let metin = String(ham || '').trim();
    if (!metin) return { hata: 'Sunucu adresini yazın.' };
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(metin)) {
      const hostBasi = metin.split(/[/:]/)[0];
      metin = (yerelAdresMi(hostBasi) ? 'http://' : 'https://') + metin;
    }
    let url;
    try {
      url = new URL(metin);
    } catch (e) {
      return { hata: 'Adres geçersiz görünüyor.' };
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return { hata: 'Yalnızca http(s) adresleri kullanılabilir.' };
    if (url.username || url.password) return { hata: 'Sunucu adresinde kullanıcı adı veya parola kullanılamaz.' };
    if (!url.hostname || url.hostname === '0.0.0.0' || url.hostname === '[::]') return { hata: 'Geçerli bir sunucu adresi yazın.' };
    if (url.protocol === 'http:' && !yerelAdresMi(url.hostname)) {
      return { hata: 'Güvenlik için internet üzerindeki adresler HTTPS ile başlamalıdır.' };
    }
    // Yerel adreste port yazilmadiysa Eczam'in varsayilan portu kullanilir
    if (url.protocol === 'http:' && !url.port && /^[\d.]+$/.test(url.hostname)) url.port = String(PORT);
    return { adres: url.origin };
  }

  // Taranacak adresler: verilen agin 1-254 arasi, Eczam portunda
  function agAdresleri(onek) {
    const liste = [];
    for (let i = 1; i <= 254; i++) liste.push(`http://${onek}.${i}:${PORT}`);
    return liste;
  }

  // Adreste Eczam varsa { adres, ad } doner; yoksa null
  async function yokla(adres, ms, signal) {
    if (signal?.aborted) return null;
    const kontrol = new AbortController();
    const iptal = () => kontrol.abort();
    signal?.addEventListener('abort', iptal, { once: true });
    const zaman = setTimeout(() => kontrol.abort(), ms);
    try {
      const r = await fetch(adres + '/api/health', {
        signal: kontrol.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        headers: { 'Accept': 'application/json' },
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || j.ok !== true) return null;
      // Eski sunucular yalnizca { ok: true } doner; yeni sunucular kendini tanitir
      if (j.uygulama && j.uygulama !== 'eczam') return null;
      return { adres, ad: typeof j.ad === 'string' ? j.ad : '' };
    } catch (e) {
      return null;
    } finally {
      clearTimeout(zaman);
      signal?.removeEventListener('abort', iptal);
    }
  }

  function guvenliAday(adres) {
    const url = new URL(adres);
    if (url.protocol !== 'http:' || !yerelAdresMi(url.hostname)) return null;
    return `https://${url.hostname}:${HTTPS_PORT}`;
  }

  // HTTPS kimligi ve sertifika zinciri WebView tarafindan normal sekilde dogrulanir.
  async function yerelYokla(adres, ms, yoklayici = yokla, iptal = () => false) {
    const guvenli = guvenliAday(adres);
    const tamam = guvenli && await yoklayici(guvenli, ms);
    if (iptal()) return null;
    return tamam || yoklayici(adres, ms);
  }

  // Ag(lar)i tarar; bir agda Eczam bulununca o agi bitirip durur
  async function agiTara({ aglar = AGLAR, eszamanli = ESZAMANLI, ms = YOKLAMA_MS, ilerleme = () => {}, iptal = () => false, yoklayici = yokla } = {}) {
    const bulunan = [];
    for (let a = 0; a < aglar.length; a++) {
      const adresler = agAdresleri(aglar[a]);
      let sira = 0;
      const isci = async () => {
        while (sira < adresler.length && !iptal()) {
          const adres = adresler[sira++];
          const sonuc = await yerelYokla(adres, ms, yoklayici, iptal);
          if (sonuc && !iptal()) bulunan.push(sonuc);
        }
      };
      ilerleme({ ag: aglar[a], sira: a, toplam: aglar.length });
      await Promise.all(Array.from({ length: Math.min(eszamanli, adresler.length) }, isci));
      if (iptal() || bulunan.length) break;
    }
    return bulunan;
  }

  // Testler için dışa açılır (tarayıcıda zararsız)
  window.EczamBaglan = { adresiHazirla, yerelAdresMi, agAdresleri, agiTara, guvenliAday, AGLAR, ESKI_DEMO, olcumler };

  let geciliyor = false;
  function ac(adres, hedef = '') {
    yeniIslem();
    geciliyor = true;
    olc('webview_gecisi', 0);
    window.location.replace(adres + '/mobil/' + hedef);
  }
  function kaydetVeAc(adres) {
    try { localStorage.setItem(ANAHTAR, adres); } catch { /* Bağlantı yine açılabilir. */ }
    kayitli = adres;
    ac(adres);
  }

  function guvenliGecisOner(adres, eskiAdres) {
    arama.hidden = true;
    form.hidden = true;
    bulunanlar.hidden = false;
    bulunanListe.textContent = '';
    elleDugme.hidden = false;
    aciklama.textContent = 'Kayıtlı sunucunuz doğrulanmış HTTPS üzerinden erişilebilir. Güvenli bağlantıya geçebilirsiniz.';
    for (const [hedef, etiket] of [[adres, 'HTTPS’e geç'], [eskiAdres, 'HTTP ile devam et']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ikincil';
      b.textContent = etiket;
      b.addEventListener('click', () => kaydetVeAc(hedef));
      bulunanListe.appendChild(b);
    }
  }

  let islem;
  let zaman;
  let agSirasi = 0;
  function yeniIslem(asama) {
    islem?.abort();
    clearTimeout(zaman);
    islem = new AbortController();
    dugme.disabled = false;
    dugme.textContent = 'Bağlan';
    if (asama) {
      const basla = simdi();
      zaman = setTimeout(() => {
        olc(asama, simdi() - basla);
        kurtarmaGoster('Bağlantı zamanında kurulamadı.');
      }, ACILIS_MS);
    }
    return islem.signal;
  }
  function secenekleriGoster() {
    tekrarDugme.hidden = false;
    kayitliDugme.hidden = !kayitli;
    taslakDugme.hidden = !kayitli;
  }
  function kurtarmaGoster(mesaj) {
    yeniIslem();
    arama.hidden = true;
    bulunanlar.hidden = true;
    elleDugme.hidden = false;
    agDugme.hidden = true;
    secenekleriGoster();
    aciklama.textContent = 'Bağlantıyı yeniden deneyebilir veya sunucu seçebilirsiniz.';
    hata(mesaj);
  }
  function elleGirisGoster(deger) {
    yeniIslem();
    arama.hidden = true;
    bulunanlar.hidden = true;
    elleDugme.hidden = true;
    agDugme.hidden = false;
    form.hidden = false;
    aciklama.textContent = 'Eczanenizin Eczam sunucu adresini yazın. Adresi eczane bilgisayarındaki Eczam ekranında ya da yöneticinizden öğrenebilirsiniz.';
    adresInput.value = deger;
    secenekleriGoster();
    tekrarDugme.hidden = true;
  }

  async function aramayiBaslat() {
    sonDeneme = 'kesif';
    const signal = yeniIslem('yerel_ag_kesfi');
    hata('');
    form.hidden = true;
    bulunanlar.hidden = true;
    tekrarDugme.hidden = true;
    elleDugme.hidden = false;
    agDugme.hidden = true;
    arama.hidden = false;
    aciklama.textContent = 'Eczam sunucuları yerel ağda aranıyor.';
    aramaMetin.textContent = 'Eczanedeki Eczam aranıyor…';
    aramaCubuk.style.width = '0';
    const basla = simdi();
    const baslangicSirasi = agSirasi;
    const sonuclar = await agiTara({
      aglar: [...AGLAR.slice(baslangicSirasi), ...AGLAR.slice(0, baslangicSirasi)],
      iptal: () => signal.aborted,
      yoklayici: (adres, ms) => yokla(adres, ms, signal),
      ilerleme: ({ ag, sira, toplam }) => {
        agSirasi = (baslangicSirasi + sira + 1) % toplam;
        aramaAyrinti.textContent = `${ag}.x ağı taranıyor`;
        aramaCubuk.style.width = `${Math.round(((sira + 1) / toplam) * 100)}%`;
      },
    });
    if (signal.aborted) return;
    clearTimeout(zaman);
    olc('yerel_ag_kesfi', simdi() - basla);
    arama.hidden = true;
    // Ayni sunucu birden cok kez donmesin
    const tekil = [...new Map(sonuclar.map((s) => [s.adres, s])).values()];
    // Daha once bir sunucu kayitliysa yeni bulunan adres sorulmadan kaydedilmez:
    // agdaki baska bir cihaz kendini Eczam gibi gosterip sahte giris ekrani acamasin
    const oncekiKayit = oku();
    if (tekil.length === 1 && !oncekiKayit && parametre.get('degistir') !== '1') {
      aramaMetin.textContent = 'Bulundu';
      return kaydetVeAc(tekil[0].adres);
    }
    if (tekil.length >= 1) {
      secenekleriGoster();
      elleDugme.hidden = false;
      bulunanlar.hidden = false;
      bulunanListe.textContent = '';
      if (oncekiKayit) {
        const uyari = document.createElement('p');
        uyari.textContent = 'Bağlanmadan önce adresin eczanenize ait olduğunu doğrulayın.';
        bulunanListe.appendChild(uyari);
      }
      for (const s of tekil) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ikincil';
        const guvensiz = /^https:/.test(oncekiKayit) && /^http:/.test(s.adres) ? ' (güvensiz bağlantı)' : '';
        b.textContent = `${s.ad || 'Eczam'} · ${s.adres.replace(/^https?:\/\//, '')}${guvensiz}`;
        b.addEventListener('click', () => kaydetVeAc(s.adres));
        bulunanListe.appendChild(b);
      }
      return;
    }
    kurtarmaGoster('Eczam bulunamadı. Wi-Fi bağlantısını, bilgisayarda Eczam’ın açık olduğunu ve Yerel Ağ iznini kontrol edin (Ayarlar › Eczam › Yerel Ağ).');
  }

  elleDugme.addEventListener('click', () => {
    hata('');
    elleGirisGoster(kayitli);
    adresInput.focus?.();
  });

  tekrarDugme.addEventListener('click', () => {
    if (sonDeneme === 'kayitli') kayitliSunucuyaBaglan();
    else if (sonDeneme === 'elle') form.requestSubmit();
    else aramayiBaslat();
  });
  kayitliDugme.addEventListener('click', () => kayitliSunucuyaBaglan());
  agDugme.addEventListener('click', () => aramayiBaslat());
  taslakDugme.addEventListener('click', () => { if (kayitli) ac(kayitli, '#/profil'); });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hata('');
    const s = adresiHazirla(adresInput.value);
    if (s.hata) return hata(s.hata);
    sonDeneme = 'elle';
    const signal = yeniIslem('sunucu_baglantisi');
    tekrarDugme.hidden = true;
    dugme.disabled = true;
    dugme.textContent = 'Bağlanılıyor…';
    const basla = simdi();
    const yoklayici = (adres, ms) => yokla(adres, ms, signal);
    const tamam = guvenliAday(s.adres) ? await yerelYokla(s.adres, 2500, yoklayici, () => signal.aborted) : await yoklayici(s.adres, 8000);
    if (signal.aborted) return;
    baglantiOlc(basla, tamam?.adres || s.adres);
    if (!tamam) return kurtarmaGoster('Bu adreste Eczam’a ulaşılamadı. Adresi ve bağlantınızı kontrol edin.');
    kaydetVeAc(tamam.adres);
  });

  // Kayitli sunucu varsa dogrudan ac; "?degistir=1" ile adres ekrani gosterilir
  const parametre = new URLSearchParams(location.search);
  const hamKayit = oku();
  let kayitli = hamKayit ? adresiHazirla(hamKayit).adres || '' : '';
  if (ESKI_DEMO.test(kayitli)) kayitli = '';
  if (hamKayit && !kayitli) {
    try { localStorage.removeItem(ANAHTAR); } catch { /* Tarama yine yapılabilir. */ }
  }
  let sonDeneme = 'kesif';
  async function kayitliSunucuyaBaglan() {
    if (!kayitli) return;
    sonDeneme = 'kayitli';
    const signal = yeniIslem('sunucu_baglantisi');
    hata('');
    form.hidden = true;
    bulunanlar.hidden = true;
    agDugme.hidden = true;
    elleDugme.hidden = false;
    kayitliDugme.hidden = true;
    tekrarDugme.hidden = true;
    arama.hidden = false;
    aramaMetin.textContent = 'Kayıtlı sunucu kontrol ediliyor…';
    aramaAyrinti.textContent = '';
    aramaCubuk.style.width = '0';
    aciklama.textContent = 'Eczanenizin sunucusuna bağlanılıyor…';
    const basla = simdi();
    const https = guvenliAday(kayitli);
    const guvenli = https && await yokla(https, 2500, signal);
    if (signal.aborted) return;
    const tamam = guvenli || await yokla(kayitli, 8000, signal);
    if (signal.aborted) return;
    clearTimeout(zaman);
    baglantiOlc(basla, tamam?.adres || kayitli);
    if (guvenli) return guvenliGecisOner(guvenli.adres, kayitli);
    if (tamam) return ac(kayitli);
    kurtarmaGoster('Kayıtlı sunucuya ulaşılamadı. Bağlantıyı kontrol edin veya Sunucu seç ile yerel ağı arayın.');
  }
  if (parametre.get('kurtarma') === '1') {
    sonDeneme = kayitli ? 'kayitli' : 'kesif';
    kurtarmaGoster('Uygulama ekranı zamanında açılamadı.');
  } else if (parametre.get('degistir') === '1') {
    elleGirisGoster(kayitli);
  } else if (kayitli) {
    kayitliSunucuyaBaglan();
  } else {
    aramayiBaslat();
  }

  const gizlilik = $('#gizlilik');
  if (kayitli) {
    gizlilik.hidden = false;
    gizlilik.href = kayitli + '/gizlilik.html';
  }
  olc('kabuk_js_hazir', simdi() - jsBaslangici);
  window.requestAnimationFrame?.(() => {
    window.requestAnimationFrame(() => {
      if (!geciliyor) olc('kabuk_ilk_kullanilabilir', simdi());
    });
  });
})();
