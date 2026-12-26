// Eczam Mobil kabuğu: QR ile bağlantı, kayıtlı bilgisayarı yeniden bulma ve elle bağlantı.
(() => {
  'use strict';
  const ANAHTAR = 'eczanem:sunucu';
  const BILGISAYAR = 'eczanem:sunucu-bilgisayar';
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
  const hataBaslik = $('#hata-baslik');
  const hataOzet = $('#hata-ozet');
  const hataNedenler = $('#hata-nedenler');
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
  const qrDugme = $('#qr-oku');
  const qrKamera = $('#qr-kamera');
  const qrVideo = qrKamera.querySelector('video');
  const cihaz = window.EczamCihaz;
  let okuyucu;
  let qrSira = 0;

  const oku = () => {
    try {
      return localStorage.getItem(ANAHTAR) || '';
    } catch (e) {
      return '';
    }
  };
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

  const SEBEP_KISA_AD = {
    yerel_ag: 'yerel_ag_izni',
    ayni_ag: 'ayni_ag_degil',
    kapali: 'eczam_kapali',
    duvar: 'guvenlik_duvari',
    sertifika: 'sertifika_guvenilmiyor',
  };

  function hataMetniCikar(err) {
    if (!err) return { ham: '', tr: '' };
    const ham = typeof err === 'string'
      ? err
      : [err.name, err.code, err.message, err.cause?.code, err.cause?.message].filter(Boolean).join(' ');
    return { ham, tr: ham.toLocaleLowerCase('tr-TR') };
  }

  function kesinTani(kod, ozet) {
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
    const sebepKod = SEBEP_KISA_AD[bilgi.sebep] || bilgi.sebep;
    if (sebepKod && BAGLANTI_SEBEPLERI[sebepKod]) {
      return kesinTani(sebepKod, 'Bağlantı bu nedenle kurulamadı.');
    }
    const metin = hataMetniCikar(bilgi.hata);
    const httpsMetin = hataMetniCikar(bilgi.httpsHata);
    const adres = String(bilgi.adres || '');
    const httpsMi = /^https:/i.test(adres);
    const cevrimici = bilgi.cevrimici !== undefined
      ? bilgi.cevrimici
      : (typeof navigator === 'undefined' ? true : navigator.onLine !== false);

    const sertifikaDesen = /cert|ssl|tls|pkix|handshake|untrusted|sec_error|err_cert|kcfstreamerrordomainssl|bad_cert/i;
    if (sertifikaDesen.test(metin.ham) || /sertifika/.test(metin.tr) ||
      (httpsMi && (sertifikaDesen.test(httpsMetin.ham) || /sertifika/.test(httpsMetin.tr)))) {
      return kesinTani('sertifika_guvenilmiyor', 'Sunucu sertifikası bu cihazda güvenilir bulunmadı.');
    }
    if (/local network|eperm|operation not permitted|not permitted|local_network/i.test(metin.ham) ||
      /yerel ağ|yerel ag/.test(metin.tr)) {
      return kesinTani('yerel_ag_izni', 'Telefon yerel ağdaki cihazlara erişime izin vermiyor.');
    }
    if (cevrimici === false ||
      /offline|enetunreach|ehostunreach|no route to host|err_internet_disconnected|err_address_unreachable|err_network_changed/i.test(metin.ham) ||
      /çevrimdışı/.test(metin.tr)) {
      return kesinTani('ayni_ag_degil', 'Telefon eczane ağına bağlı görünmüyor.');
    }
    if (/econnrefused|connection refused|err_connection_refused|could not connect to the server/i.test(metin.ham) ||
      bilgi.uygulamaUyumsuz === true ||
      bilgi.durum === 502 || bilgi.durum === 503 || bilgi.durum === 504) {
      return kesinTani('eczam_kapali', 'Bu adreste çalışan bir Eczam sunucusu yanıt vermedi.');
    }
    if (/firewall|err_blocked|blocked by|eacces/i.test(metin.ham) ||
      /güvenlik duvar|guvenlik duvar/.test(metin.tr)) {
      return kesinTani('guvenlik_duvari', 'Bilgisayardaki güvenlik duvarı bağlantıyı engelliyor.');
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
    } else if (bilgi.baglam === 'kesif') {
      sira = ['yerel_ag_izni', 'ayni_ag_degil', 'eczam_kapali', 'guvenlik_duvari', 'sertifika_guvenilmiyor'];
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

  const hata = (m) => {
    if (!m) {
      if (hataBaslik) hataBaslik.textContent = '';
      if (hataOzet) { hataOzet.textContent = ''; hataOzet.hidden = true; }
      if (hataNedenler) { hataNedenler.textContent = ''; hataNedenler.hidden = true; }
      if (!hataBaslik) hataKutu.textContent = '';
      hataKutu.hidden = true;
      return;
    }
    if (typeof m === 'string') {
      if (hataBaslik) {
        hataBaslik.textContent = m;
        if (hataOzet) { hataOzet.textContent = ''; hataOzet.hidden = true; }
        if (hataNedenler) { hataNedenler.textContent = ''; hataNedenler.hidden = true; }
      } else {
        hataKutu.textContent = m;
      }
      hataKutu.hidden = false;
      return;
    }
    if (hataBaslik) {
      hataBaslik.textContent = m.baslik || '';
      if (hataOzet) {
        hataOzet.textContent = m.ozet || '';
        hataOzet.hidden = !m.ozet;
      }
      if (hataNedenler) {
        hataNedenler.textContent = '';
        for (const neden of m.nedenler || []) {
          const li = document.createElement('li');
          li.className = 'hata-neden';
          const baslik = document.createElement('strong');
          baslik.className = 'hata-neden-baslik';
          baslik.textContent = neden.baslik;
          const adim = document.createElement('p');
          adim.className = 'hata-neden-adim';
          adim.textContent = neden.adim;
          li.appendChild(baslik);
          li.appendChild(adim);
          hataNedenler.appendChild(li);
        }
        hataNedenler.hidden = !(m.nedenler && m.nedenler.length);
      }
    } else {
      hataKutu.textContent = m.kisaMesaj || m.baslik || '';
    }
    hataKutu.hidden = false;
  };

  // Yerel ag: localhost, 10.x, 172.16-31.x, 192.168.x, *.local
  function yerelAdresMi(host) {
    if (host === 'localhost' || /\.local$/i.test(host)) return true;
    if (/^\[f[cd][a-f0-9]{2}:[a-f0-9:]+\]$/i.test(host)) return true;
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
  async function yokla(adres, ms, signal, hataKaydet, kod) {
    if (signal?.aborted) return null;
    const kontrol = new AbortController();
    let zamanAsimi = false;
    const iptal = () => kontrol.abort();
    signal?.addEventListener('abort', iptal, { once: true });
    const zaman = setTimeout(() => { zamanAsimi = true; kontrol.abort(); }, ms);
    try {
      const r = await fetch(adres + '/api/health' + (kod ? '?telefon=' + kod : ''), {
        signal: kontrol.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        headers: { 'Accept': 'application/json' },
      });
      const j = await r.json().catch(() => null);
      if (!r.ok) {
        hataKaydet?.({ adres, durum: r.status });
        return null;
      }
      if (!j || j.ok !== true) {
        hataKaydet?.({ adres, durum: r.status, uygulamaUyumsuz: true });
        return null;
      }
      // Eski sunucular yalnizca { ok: true } doner; yeni sunucular kendini tanitir
      if (j.uygulama && j.uygulama !== 'eczam') {
        hataKaydet?.({ adres, durum: r.status, uygulamaUyumsuz: true });
        return null;
      }
      return { adres, ad: typeof j.ad === 'string' ? j.ad : '', bilgisayar: j.bilgisayar, kimlik: j.kimlik, imza: j.imza, kod };
    } catch (e) {
      if (!signal?.aborted) hataKaydet?.({ adres, hata: e, zamanAsimi });
      return null;
    } finally {
      clearTimeout(zaman);
      signal?.removeEventListener('abort', iptal);
    }
  }

  const kimlikGecerli = (kimlik) => typeof kimlik === 'string' && /^[\w-]{87}$/.test(kimlik);
  const adGecerli = (ad) => typeof ad === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,62})(?:\.[a-z0-9][a-z0-9-]{0,62})*$/i.test(ad) && ad.length <= 253;
  const ayniAd = (a, b) => adGecerli(a) && a.toLowerCase() === b.toLowerCase();
  function qrCoz(metin) {
    try {
      const icerik = JSON.parse(metin);
      if (!Array.isArray(icerik) || icerik.length !== 4 || icerik[0] !== 'eczam-1') return null;
      const [, hamAdres, bilgisayar, kimlik] = icerik;
      const url = new URL(hamAdres);
      const gecerli = url.protocol === 'https:' || (url.protocol === 'http:' && yerelAdresMi(url.hostname));
      return gecerli && url.origin === hamAdres && adGecerli(bilgisayar) && kimlikGecerli(kimlik)
        ? { adres: url.origin, bilgisayar, kimlik } : null;
    } catch { return null; }
  }

  async function imzaliYokla(adres, ms, signal, beklenen, hataKaydet) {
    if (!cihaz || signal.aborted) return null;
    const kod = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
    const sonuc = await yokla(adres, ms, signal, hataKaydet, kod);
    if (!sonuc || !adGecerli(sonuc.bilgisayar) || !kimlikGecerli(sonuc.kimlik) || typeof sonuc.imza !== 'string') return null;
    if (beklenen && (!ayniAd(sonuc.bilgisayar, beklenen.bilgisayar) || sonuc.kimlik !== beklenen.kimlik)) return null;
    return await cihaz.istek('dogrula', sonuc).catch(() => false) && !signal.aborted ? sonuc : null;
  }

  async function yeniAdresiBul(kayit, signal, { yoklaAday = imzaliYokla, kopru = cihaz } = {}) {
    const onceki = new URL(kayit.adres);
    const adlar = kayit.bilgisayar.includes('.') ? [kayit.bilgisayar] : [kayit.bilgisayar + '.local', kayit.bilgisayar];
    const aday = (ad) => {
      const url = new URL(onceki);
      url.hostname = ad;
      return url.origin;
    };
    const denenen = new Set();
    async function dene(adres, ms = YOKLAMA_MS) {
      if (denenen.has(adres) || signal.aborted) return null;
      denenen.add(adres);
      return yoklaAday(adres, ms, signal, kayit);
    }
    const dns = await Promise.all(adlar.filter((ad) => onceki.protocol === 'https:' || /\.local$/i.test(ad))
      .map((ad) => dene(aday(ad), 1800)));
    const dogrudan = dns.find(Boolean);
    if (dogrudan || signal.aborted) return dogrudan || null;
    const adiCoz = (ad) => kopru?.istek('coz', { ad }).catch(() => []) ?? Promise.resolve([]);
    // Sistem DNS çözümlemesi uzun sürerse yerel ağ taraması beklemez.
    const cozum = new Promise((coz) => {
      const zaman = setTimeout(() => coz([]), 900);
      Promise.all(adlar.map(adiCoz)).then((liste) => { clearTimeout(zaman); coz(liste.flat()); });
    });
    const [ipler, arayuzler] = await Promise.all([cozum, kopru?.istek('aglar').catch(() => []) ?? []]);
    const ozelIpv4 = (ip) => typeof ip === 'string' && /^[\d.]+$/.test(ip) && yerelAdresMi(ip) && !ip.startsWith('127.');
    const cozulmus = (await Promise.all(ipler.filter(ozelIpv4).map((ip) => dene(aday(ip))))).find(Boolean);
    if (cozulmus || signal.aborted) return cozulmus || null;
    const aglar = [...new Set([...arayuzler, onceki.hostname].filter(ozelIpv4).map((ip) => ip.split('.').slice(0, 3).join('.')))];
    let bulunan = null;
    for (const ag of aglar) {
      let sira = 1;
      await Promise.all(Array.from({ length: ESZAMANLI }, async () => {
        while (!bulunan && !signal.aborted && sira <= 254) {
          const sonuc = await dene(aday(ag + '.' + sira++), 650);
          bulunan ||= sonuc;
        }
      }));
      if (bulunan || signal.aborted) break;
    }
    return bulunan;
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
  window.EczamBaglan = { adresiHazirla, yerelAdresMi, agAdresleri, agiTara, guvenliAday, baglantiSebebiCoz, qrCoz, yeniAdresiBul, BAGLANTI_SEBEPLERI, AGLAR, ESKI_DEMO, olcumler };

  let geciliyor = false;
  function ac(adres, hedef = '') {
    yeniIslem();
    geciliyor = true;
    olc('webview_gecisi', 0);
    window.location.replace(adres + '/mobil/' + hedef);
  }
  async function kaydetVeAc(adres, kanit, signal) {
    if (kanit) {
      if (signal?.aborted) return;
      if (!await cihaz.istek('bagla', kanit).catch(() => false)) {
        if (!signal?.aborted) kurtarmaGoster('Bilgisayarın bağlantısı telefona kaydedilemedi.');
        return;
      }
    } else if (cihaz) {
      if (adres === kayitli && bilgisayarOku()) return kurtarmaGoster('Kayıtlı bilgisayar doğrulanamadı. Güncel QR kodunu okutun.');
      await cihaz.istek('ayir').catch(() => {});
    }
    if (signal?.aborted) return;
    try {
      if (kanit) localStorage.setItem(BILGISAYAR, JSON.stringify({ adres, bilgisayar: kanit.bilgisayar, kimlik: kanit.kimlik }));
      else if (adres !== kayitli) localStorage.removeItem(BILGISAYAR);
    } catch {
      if (kanit) {
        await cihaz.istek('ayir').catch(() => {});
        return kurtarmaGoster('Bilgisayar adı telefona kaydedilemedi. Cihaz depolamasını kontrol edin.');
      }
    }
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
  let sonAdres = '';
  function yeniIslem(asama) {
    kamerayiKapat();
    islem?.abort();
    clearTimeout(zaman);
    islem = new AbortController();
    dugme.disabled = false;
    dugme.textContent = 'Bağlan';
    if (asama) {
      const basla = simdi();
      zaman = setTimeout(() => {
        olc(asama, simdi() - basla);
        kurtarmaGoster({ baglam: asama === 'yerel_ag_kesfi' ? 'kesif' : sonDeneme, adres: sonAdres, zamanAsimi: true });
      }, ACILIS_MS);
    }
    return islem.signal;
  }
  function secenekleriGoster() {
    tekrarDugme.hidden = false;
    kayitliDugme.hidden = !kayitli;
    taslakDugme.hidden = !kayitli;
  }
  function kurtarmaGoster(bilgi) {
    yeniIslem();
    arama.hidden = true;
    bulunanlar.hidden = true;
    form.hidden = true;
    elleDugme.hidden = false;
    agDugme.hidden = true;
    secenekleriGoster();
    aciklama.textContent = 'Bağlantıyı yeniden deneyebilir veya sunucu seçebilirsiniz.';
    const tani = typeof bilgi === 'string' ? bilgi : baglantiSebebiCoz(bilgi);
    hata(tani);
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

  function qrSecenekleri() {
    yeniIslem();
    arama.hidden = true;
    bulunanlar.hidden = true;
    form.hidden = true;
    elleDugme.hidden = false;
    agDugme.hidden = false;
    secenekleriGoster();
    tekrarDugme.hidden = true;
    aciklama.textContent = 'Bilgisayarda Eczam → Telefonu Bağla ekranını açın. Telefonu aynı Wi-Fi ağına bağlayın.';
  }

  function kamerayiKapat() {
    qrSira++;
    okuyucu?.reset();
    okuyucu = null;
    qrVideo.srcObject?.getTracks().forEach((iz) => iz.stop());
    qrVideo.srcObject = null;
    qrVideo.hidden = true;
    qrKamera.hidden = true;
    qrDugme.disabled = false;
  }
  let zxing;
  function qrOkuyucuyuYukle() {
    if (window.ZXing) return Promise.resolve(window.ZXing);
    return zxing ??= new Promise((coz, reddet) => {
      const betik = document.createElement('script');
      betik.src = 'zxing.min.js';
      betik.onload = () => coz(window.ZXing);
      betik.onerror = () => { betik.remove(); reddet(new Error('QR okuyucu yüklenemedi.')); };
      document.head.appendChild(betik);
    }).catch((err) => { zxing = null; throw err; });
  }
  async function qrBaglan(metin) {
    const kayit = qrCoz(metin);
    if (!kayit) {
      kamerayiKapat();
      return hata('Eczam’daki Telefonu Bağla ekranında gösterilen QR kodunu okutun.');
    }
    sonDeneme = 'qr';
    const signal = yeniIslem('sunucu_baglantisi');
    sonAdres = kayit.adres;
    arama.hidden = false;
    aramaMetin.textContent = 'QR kodundaki bilgisayar doğrulanıyor…';
    let sonHata = null;
    const tamam = await imzaliYokla(kayit.adres, 4000, signal, kayit, (b) => { sonHata = b; }) || await yeniAdresiBul(kayit, signal);
    if (signal.aborted) return;
    if (!tamam && sonHata) return kurtarmaGoster({ baglam: 'qr', ...sonHata });
    if (!tamam) return kurtarmaGoster('QR kodundaki bilgisayara ulaşılamadı. Aynı Wi-Fi ağına bağlanıp güncel kodu okutun.');
    return kaydetVeAc(tamam.adres, tamam, signal);
  }
  qrDugme.addEventListener('click', async () => {
    qrSecenekleri();
    hata('');
    const no = qrSira;
    qrDugme.disabled = true;
    try {
      const cap = window.Capacitor;
      const platform = cap?.getPlatform?.();
      const tarayici = (platform === 'android' || platform === 'ios') && cap.Plugins?.CapacitorBarcodeScanner;
      if (tarayici?.scanBarcode) {
        const secenek = { hint: 11, cameraDirection: 1, scanOrientation: 1 };
        if (platform === 'android') secenek.android = { scanningLibrary: 'zxing' };
        const { ScanResult } = await tarayici.scanBarcode(secenek);
        if (no === qrSira && ScanResult) await qrBaglan(ScanResult);
        return;
      }
      const ZXing = await qrOkuyucuyuYukle();
      if (no !== qrSira) return;
      qrKamera.hidden = false;
      if (!navigator.mediaDevices?.getUserMedia) return;
      qrVideo.hidden = false;
      const tarama = okuyucu = new ZXing.BrowserQRCodeReader();
      await tarama.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } }, audio: false }, qrVideo, (sonuc) => {
        if (no === qrSira && sonuc) qrBaglan(sonuc.getText());
      });
      if (no !== qrSira) tarama.reset();
    } catch (err) {
      if (no === qrSira && !/cancel/i.test(err.message || '')) {
        kamerayiKapat();
        qrKamera.hidden = false;
        hata('Canlı kamera açılamadı. QR kodunun fotoğrafını çekebilir veya kamera iznini kontrol edebilirsiniz.');
      }
    } finally {
      if (no === qrSira) qrDugme.disabled = !qrKamera.hidden;
    }
  });
  $('#qr-kapat').addEventListener('click', kamerayiKapat);
  $('#qr-fotograf').addEventListener('change', async (olay) => {
    const girdi = olay.currentTarget;
    const secilen = girdi.files[0];
    girdi.value = '';
    if (!secilen) return;
    const no = qrSira;
    const url = URL.createObjectURL(secilen);
    try {
      const ZXing = await qrOkuyucuyuYukle();
      const resim = document.createElement('img');
      resim.src = url;
      const sonuc = await new ZXing.BrowserQRCodeReader().decodeFromImageElement(resim);
      if (no === qrSira) await qrBaglan(sonuc.getText());
    } catch {
      if (no === qrSira) hata('Fotoğrafta QR kodu okunamadı. Kamerayı koda yaklaştırıp yeniden çekin.');
    } finally { URL.revokeObjectURL(url); }
  });
  window.addEventListener?.('pagehide', kamerayiKapat);

  async function aramayiBaslat() {
    sonDeneme = 'kesif';
    sonAdres = '';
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
    let kesifHatasi = null;
    const hataKaydet = (b) => {
      if (!kesifHatasi || (baglantiSebebiCoz({ ...b, baglam: 'kesif' }).kesin && !baglantiSebebiCoz({ ...kesifHatasi, baglam: 'kesif' }).kesin)) {
        kesifHatasi = b;
      }
    };
    const sonuclar = await agiTara({
      aglar: [...AGLAR.slice(baslangicSirasi), ...AGLAR.slice(0, baslangicSirasi)],
      iptal: () => signal.aborted,
      yoklayici: (adres, ms) => yokla(adres, ms, signal, hataKaydet),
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
      const imzali = await imzaliYokla(tekil[0].adres, 1800, signal);
      return kaydetVeAc(tekil[0].adres, imzali, signal);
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
        b.addEventListener('click', async () => {
          const signal = yeniIslem('sunucu_baglantisi');
          const imzali = await imzaliYokla(s.adres, 1800, signal);
          return kaydetVeAc(s.adres, imzali, signal);
        });
        bulunanListe.appendChild(b);
      }
      return;
    }
    kurtarmaGoster({ baglam: 'kesif', hata: kesifHatasi?.hata, zamanAsimi: Boolean(kesifHatasi?.zamanAsimi) });
  }

  elleDugme.addEventListener('click', () => {
    hata('');
    elleGirisGoster(kayitli);
    adresInput.focus?.();
  });

  tekrarDugme.addEventListener('click', () => {
    if (sonDeneme === 'kayitli') kayitliSunucuyaBaglan();
    else if (sonDeneme === 'elle') form.requestSubmit();
    else if (sonDeneme === 'qr') qrDugme.click();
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
    sonAdres = s.adres;
    const signal = yeniIslem('sunucu_baglantisi');
    tekrarDugme.hidden = true;
    dugme.disabled = true;
    dugme.textContent = 'Bağlanılıyor…';
    const basla = simdi();
    let sonHata = null;
    let httpsHata = null;
    const hataKaydet = (b) => {
      if (b.adres !== s.adres && /^https:/i.test(b.adres)) httpsHata = b;
      else sonHata = b;
    };
    const yoklayici = (adres, ms) => yokla(adres, ms, signal, hataKaydet);
    const tamam = guvenliAday(s.adres) ? await yerelYokla(s.adres, 2500, yoklayici, () => signal.aborted) : await yoklayici(s.adres, 8000);
    if (signal.aborted) return;
    baglantiOlc(basla, tamam?.adres || s.adres);
    if (!tamam) {
      return kurtarmaGoster({
        baglam: 'elle',
        adres: s.adres,
        hata: sonHata?.hata,
        zamanAsimi: Boolean(sonHata?.zamanAsimi),
        durum: sonHata?.durum,
        uygulamaUyumsuz: Boolean(sonHata?.uygulamaUyumsuz),
        httpsHata: httpsHata?.hata,
      });
    }
    const imzali = await imzaliYokla(tamam.adres, 1800, signal);
    return kaydetVeAc(tamam.adres, imzali, signal);
  });

  // Kayitli sunucu varsa dogrudan ac; "?degistir=1" ile adres ekrani gosterilir
  const parametre = new URLSearchParams(location.search);
  const hamKayit = oku();
  let kayitli = bilgisayarOku()?.adres || (hamKayit ? adresiHazirla(hamKayit).adres || '' : '');
  if (ESKI_DEMO.test(kayitli)) kayitli = '';
  if (hamKayit && !kayitli) {
    try { localStorage.removeItem(ANAHTAR); } catch { /* Tarama yine yapılabilir. */ }
  }
  function bilgisayarOku() {
    try {
      const kayit = JSON.parse(localStorage.getItem(BILGISAYAR));
      return kayit ? qrCoz(JSON.stringify(['eczam-1', kayit.adres, kayit.bilgisayar, kayit.kimlik])) : null;
    } catch { return null; }
  }
  let sonDeneme = 'kesif';
  async function kayitliSunucuyaBaglan() {
    if (!kayitli) return;
    sonDeneme = 'kayitli';
    sonAdres = kayitli;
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
    const bilgisayar = bilgisayarOku();
    if (bilgisayar) {
      const eski = await imzaliYokla(kayitli, 1800, signal, bilgisayar);
      if (!eski && !signal.aborted) aramaMetin.textContent = `${bilgisayar.bilgisayar} yeniden aranıyor…`;
      const tamam = eski || await yeniAdresiBul(bilgisayar, signal);
      if (signal.aborted) return;
      baglantiOlc(basla, tamam?.adres || kayitli);
      if (tamam) return kaydetVeAc(tamam.adres, tamam, signal);
      return kurtarmaGoster({ baglam: 'kayitli', adres: kayitli, zamanAsimi: true });
    }
    const imzali = cihaz && await imzaliYokla(kayitli, 1800, signal);
    if (signal.aborted) return;
    if (imzali) return kaydetVeAc(imzali.adres, imzali, signal);
    let sonHata = null;
    let httpsHata = null;
    const https = guvenliAday(kayitli);
    const guvenli = https && await yokla(https, 2500, signal, (b) => { httpsHata = b; });
    if (signal.aborted) return;
    const tamam = guvenli || await yokla(kayitli, 8000, signal, (b) => { sonHata = b; });
    if (signal.aborted) return;
    clearTimeout(zaman);
    baglantiOlc(basla, tamam?.adres || kayitli);
    if (guvenli) return guvenliGecisOner(guvenli.adres, kayitli);
    if (tamam) return ac(kayitli);
    kurtarmaGoster({
      baglam: 'kayitli',
      adres: kayitli,
      hata: sonHata?.hata,
      zamanAsimi: Boolean(sonHata?.zamanAsimi),
      durum: sonHata?.durum,
      uygulamaUyumsuz: Boolean(sonHata?.uygulamaUyumsuz),
      httpsHata: httpsHata?.hata,
    });
  }
  if (parametre.get('kurtarma') === '1') {
    sonDeneme = kayitli ? 'kayitli' : 'kesif';
    kurtarmaGoster({
      baglam: 'kurtarma',
      adres: kayitli,
      zamanAsimi: true,
      sebep: parametre.get('sebep') || '',
    });
  } else if (parametre.get('degistir') === '1') {
    qrSecenekleri();
  } else if (kayitli) {
    kayitliSunucuyaBaglan();
  } else {
    qrSecenekleri();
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
