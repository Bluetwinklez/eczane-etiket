// Eczam Mobil kabugu: eczanedeki Eczam sunucusunu yerel agda kendisi bulur, dogrular, kaydeder
// ve uygulamayi ona acar. Bulamazsa (ya da internetteki bir sunucu icin) adres elle girilir.
// Adres cihazda saklanir (localStorage).
(() => {
  'use strict';
  const ANAHTAR = 'eczanem:sunucu';
  const PORT = 3000;
  const HTTPS_PORT = 3443;
  // Derleme sırasında hazirla.js tarafından ayarlanır.
  const DOGRUDAN_DEMO = false;
  // Turkiye'deki modemlerin yaygin yerel aglari; en yaygin olan once taranir
  const AGLAR = [
    '192.168.1', '192.168.0', '192.168.2', '192.168.3', '192.168.4', '192.168.5',
    '192.168.10', '192.168.11', '192.168.100', '192.168.88', '192.168.178',
    '10.0.0', '10.0.1', '10.10.10', '172.16.0',
    // Telefon/bilgisayar paylasimli erisim noktalari (Android, Windows, iPhone)
    '192.168.43', '192.168.137', '172.20.10',
  ];
  // Herkese acik demo sunucusu (ornek veriler); render.yaml ile kurulur
  const DEMO_ADRES = 'https://eczam-demo.onrender.com';
  const ESZAMANLI = 64;
  const YOKLAMA_MS = 1200;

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
  const aciklama = $('#aciklama');
  const demoDugme = $('#demo');

  const oku = () => {
    try {
      return localStorage.getItem(ANAHTAR) || '';
    } catch (e) {
      return '';
    }
  };
  const yaz = (v) => {
    try {
      if (v) localStorage.setItem(ANAHTAR, v);
      else localStorage.removeItem(ANAHTAR);
    } catch (e) {}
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
  async function yokla(adres, ms) {
    const kontrol = new AbortController();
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
    }
  }
  const dogrula = async (adres) => Boolean(await yokla(adres, 8000));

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
  window.EczamBaglan = { adresiHazirla, yerelAdresMi, agAdresleri, agiTara, guvenliAday, AGLAR, DEMO_ADRES };

  function ac(adres) {
    window.location.replace(adres + '/mobil/');
  }
  function kaydetVeAc(adres) {
    yaz(adres);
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
      b.addEventListener('click', () => { yeniIslem(); kaydetVeAc(hedef); });
      bulunanListe.appendChild(b);
    }
  }

  let islem = 0;
  function yeniIslem() {
    islem += 1;
    dugme.disabled = false;
    dugme.textContent = 'Bağlan';
    demoDugme.disabled = false;
    return islem;
  }
  function elleGirisGoster(deger) {
    yeniIslem();
    arama.hidden = true;
    bulunanlar.hidden = true;
    tekrarDugme.hidden = true;
    elleDugme.hidden = true;
    form.hidden = false;
    aciklama.textContent = 'Eczanenizin Eczam sunucu adresini yazın. Adresi eczane bilgisayarındaki Eczam ekranında ya da yöneticinizden öğrenebilirsiniz.';
    if (deger) adresInput.value = deger;
  }

  async function aramayiBaslat({ yeniden = 0 } = {}) {
    const kimlik = yeniIslem();
    hata('');
    form.hidden = true;
    bulunanlar.hidden = true;
    tekrarDugme.hidden = true;
    elleDugme.hidden = false;
    arama.hidden = false;
    aramaMetin.textContent = 'Eczanedeki Eczam aranıyor…';
    const basla = Date.now();
    const sonuclar = await agiTara({
      iptal: () => kimlik !== islem,
      ilerleme: ({ ag, sira, toplam }) => {
        aramaAyrinti.textContent = `${ag}.x ağı taranıyor`;
        aramaCubuk.style.width = `${Math.round(((sira + 1) / toplam) * 100)}%`;
      },
    });
    if (kimlik !== islem) return;
    arama.hidden = true;
    // Ayni sunucu birden cok kez donmesin
    const tekil = [...new Map(sonuclar.map((s) => [s.adres, s])).values()];
    // Daha once bir sunucu kayitliysa yeni bulunan adres sorulmadan kaydedilmez:
    // agdaki baska bir cihaz kendini Eczam gibi gosterip sahte giris ekrani acamasin
    const oncekiKayit = oku();
    if (tekil.length === 1 && !oncekiKayit) {
      aramaMetin.textContent = 'Bulundu';
      return kaydetVeAc(tekil[0].adres);
    }
    if (tekil.length >= 1) {
      elleDugme.hidden = false;
      bulunanlar.hidden = false;
      bulunanListe.textContent = '';
      if (oncekiKayit) {
        const uyari = document.createElement('p');
        uyari.textContent = 'Kayıtlı sunucuya ulaşılamadı. Aşağıdaki adres sizin eczanenizin mi? Emin değilseniz dokunmayın.';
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
    // Hic yanit yok ve tarama cok kisa surduyse iOS "Yerel Ag" izni henuz verilmemistir: biraz bekleyip yeniden dene
    if (Date.now() - basla < 4000 && yeniden < 3) {
      aramaMetin.textContent = 'Yerel ağ izni bekleniyor…';
      arama.hidden = false;
      setTimeout(() => kimlik === islem && aramayiBaslat({ yeniden: yeniden + 1 }), 3000);
      return;
    }
    hata('Eczanedeki Eczam bulunamadı. Telefonun eczanenin Wi-Fi ağına bağlı olduğundan, Eczam\'ın bilgisayarda açık olduğundan ve "Yerel Ağ" iznini verdiğinizden emin olun (Ayarlar › Eczam › Yerel Ağ).');
    tekrarDugme.hidden = false;
    elleDugme.hidden = false;
  }

  elleDugme.addEventListener('click', () => elleGirisGoster(''));

  // Demo: adres yazmadan ornek verili sunucuya baglanir. Ucretsiz sunucu uykudaysa uyanmasi ~1 dk surer.
  demoDugme.addEventListener('click', async () => {
    const kimlik = yeniIslem();
    hata('');
    form.hidden = true;
    bulunanlar.hidden = true;
    tekrarDugme.hidden = true;
    demoDugme.disabled = true;
    arama.hidden = false;
    elleDugme.hidden = false;
    aramaMetin.textContent = 'Demo açılıyor…';
    aramaAyrinti.textContent = 'Demo sunucusu uykudaysa açılması bir dakika kadar sürebilir.';
    aramaCubuk.style.width = '100%';
    const tamam = await yokla(DEMO_ADRES, 75000);
    if (kimlik !== islem) return;
    demoDugme.disabled = false;
    if (tamam) return kaydetVeAc(DEMO_ADRES);
    arama.hidden = true;
    hata('Demo sunucusuna ulaşılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.');
    tekrarDugme.hidden = false;
    elleDugme.hidden = false;
  });
  tekrarDugme.addEventListener('click', () => aramayiBaslat());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hata('');
    const s = adresiHazirla(adresInput.value);
    if (s.hata) return hata(s.hata);
    const kimlik = yeniIslem();
    dugme.disabled = true;
    dugme.textContent = 'Bağlanılıyor…';
    const tamam = guvenliAday(s.adres) ? await yerelYokla(s.adres, 2500, yokla, () => kimlik !== islem) : await yokla(s.adres, 8000);
    if (kimlik !== islem) return;
    dugme.disabled = false;
    dugme.textContent = 'Bağlan';
    if (!tamam) return hata('Bu adreste bir Eczam sunucusu bulunamadı. Adresi ve internet bağlantınızı kontrol edin.');
    kaydetVeAc(tamam.adres);
  });

  // Kayitli sunucu varsa dogrudan ac; "?degistir=1" ile adres ekrani gosterilir
  const parametre = new URLSearchParams(location.search);
  const hamKayit = oku();
  const kayitli = hamKayit ? adresiHazirla(hamKayit).adres || '' : '';
  if (hamKayit && !kayitli) yaz('');
  if (parametre.get('degistir') === '1') {
    yaz('');
    aramayiBaslat();
  } else if (DOGRUDAN_DEMO) {
    // Do not overwrite the pharmacy address or wait for LAN/health checks.
    window.location.replace(DEMO_ADRES + '/mobil/?demo=1');
  } else if (kayitli) {
    const kimlik = yeniIslem();
    elleDugme.hidden = false;
    aciklama.textContent = 'Eczanenizin sunucusuna bağlanılıyor…';
    (async () => {
      const https = guvenliAday(kayitli);
      if (https) {
        const guvenli = await yokla(https, 2500);
        if (kimlik !== islem) return;
        if (guvenli) return guvenliGecisOner(guvenli.adres, kayitli);
      }
      const tamam = await dogrula(kayitli);
      if (kimlik !== islem) return;
      if (tamam) return ac(kayitli);
      let host = '';
      try {
        host = new URL(kayitli).hostname;
      } catch (e) {}
      // Yerel sunucunun adresi degismis olabilir (modem yeni IP vermis): agda yeniden ara
      if (yerelAdresMi(host)) {
        aramayiBaslat();
      } else {
        elleGirisGoster(kayitli);
        hata('Kayıtlı sunucuya ulaşılamıyor. İnternet bağlantınızı kontrol edin ya da adresi değiştirin.');
      }
      // Cevrimdisiyken de uygulama onbellekten acilabilsin
      const yine = document.createElement('button');
      yine.type = 'button';
      yine.className = 'ikincil';
      yine.textContent = 'Yine de aç (çevrimdışı)';
      yine.addEventListener('click', () => { yeniIslem(); ac(kayitli); });
      $('#kutu').appendChild(yine);
    })();
  } else {
    aramayiBaslat();
  }

  const gizlilik = $('#gizlilik');
  if (kayitli) {
    gizlilik.hidden = false;
    gizlilik.href = kayitli + '/gizlilik.html';
  }
})();
