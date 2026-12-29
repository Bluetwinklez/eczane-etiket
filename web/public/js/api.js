/* exported Api */
const Api = (function () {
  // Yanıtı henüz bilinmeyen aynı POST aynı işlem kimliğiyle gider: sunucu ikinci kez kaydetmez
  // (server/mobileIdempotency.js). Kesin yanıt gelince kimlik bırakılır; sonraki kayıt yenidir.
  const bekleyenler = new Map();
  function islemKimligi(imza) {
    const onceki = bekleyenler.get(imza);
    if (onceki && Date.now() - onceki.zaman < 5 * 60000) return onceki.anahtar;
    const anahtar = `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 12)}`;
    bekleyenler.set(imza, { anahtar, zaman: Date.now() });
    return anahtar;
  }

  async function request(method, url, body) {
    const imza = method === 'POST' ? url + ' ' + JSON.stringify(body) : null;
    const opts = {
      method,
      headers: {},
      credentials: 'same-origin'
    };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    if (imza) opts.headers['Idempotency-Key'] = islemKimligi(imza);
    let res;
    try {
      res = await fetch(url, opts);
    } catch {
      // Ag hatasi: sunucuya ulasilamiyor (baglanti bandi gosterilir)
      window.dispatchEvent(new CustomEvent('eczanem:baglanti', { detail: { var: false } }));
      throw new Error('Sunucuya ulaşılamıyor; bağlantıyı kontrol edin');
    }
    window.dispatchEvent(new CustomEvent('eczanem:baglanti', { detail: { var: true } }));
    const girisSayfasindaMi = location.pathname.endsWith('login.html');

    const contentType = res.headers.get('content-type') || '';
    const data = res.status === 204 ? null : contentType.includes('application/json') ? await res.json() : await res.text();
    // Gövdesi yarıda kesilen yanıt da bilinmiyor sayılır: kimlik ancak yanıt okununca bırakılır
    if (imza && res.status < 500) bekleyenler.delete(imza);
    if (res.status === 204) return null;

    if (res.status === 401) {
      // Oturum başka sekmede kapatılmış ya da süresi dolmuş olabilir: uygulama yarım işi sorabilir
      if (!girisSayfasindaMi) (api.oturumKapandi || girisSayfasinaGit)(ilkAcilisMi(url));
      throw new Error((data && data.error) || 'Oturum sona erdi');
    }

    if (res.status === 403 && data && ['SIFRE_DEGISTIRILMELI', 'IKI_ADIM_KURULUM'].includes(data.kod)) {
      if (!girisSayfasindaMi) window.location.href = 'login.html';
      throw new Error(data.error);
    }

    // Ekran başka sekmede kilitlendi: bu sekme de kilit ekranını gösterir (sistemAraclari.js)
    if (res.status === 423 && data && data.kod === 'EKRAN_KILITLI') window.dispatchEvent(new CustomEvent('eczanem:ekran-kilitli'));

    if (!res.ok) {
      const message = (data && data.error) || 'Bir hata oluştu';
      const err = new Error(message);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  // Bu sekmede oturum açılmış mı: ilk açılışta "Oturumunuz kapandı" denmez
  const OTURUM_ANAHTARI = 'eczam:oturum-acildi';
  function oturumAcildi(acik) {
    try {
      if (acik) sessionStorage.setItem(OTURUM_ANAHTARI, '1');
      else sessionStorage.removeItem(OTURUM_ANAHTARI);
    } catch { /* Depolama kapalıysa giriş sayfası nedensiz açılır. */ }
  }
  function oturumAcikMi() {
    try {
      return Boolean(sessionStorage.getItem(OTURUM_ANAHTARI));
    } catch {
      return true;
    }
  }
  function ilkAcilisMi(url) {
    try {
      return url === '/api/auth/me' && !sessionStorage.getItem(OTURUM_ANAHTARI);
    } catch {
      return url === '/api/auth/me';
    }
  }

  // Giriş sayfası nedenini gösterir; girişten sonra kalınan sayfaya dönülür.
  function girisSayfasinaGit(ilkAcilis = false) {
    try {
      if (/^#[a-z0-9-]+$/.test(location.hash)) sessionStorage.setItem('eczam:donus', location.hash);
    } catch { /* Depolama kapalıysa ana sayfaya dönülür. */ }
    window.location.href = ilkAcilis === true ? 'login.html' : 'login.html?oturum=kapandi';
  }

  // Seyrek değişen seçim listeleri (kategori, raf, sigorta kurumu, döviz kuru) her sayfa geçişinde yeniden istenmez.
  // Bu sekmeden bir kayıt yazılınca boşalır; başka bilgisayardaki değişiklik en geç bir dakikada görünür.
  const KISA_SURE_MS = 60000;
  const kisaBellek = new Map();
  function kisaSureli(url) {
    const kayit = kisaBellek.get(url);
    if (kayit && Date.now() - kayit.zaman < KISA_SURE_MS) return kayit.istek.then(structuredClone);
    const yeni = { zaman: Date.now(), istek: request('GET', url) };
    kisaBellek.set(url, yeni);
    yeni.istek.catch(() => {
      if (kisaBellek.get(url) === yeni) kisaBellek.delete(url);
    });
    return yeni.istek.then(structuredClone);
  }

  // Kullanıcının kaydı değil, açık sayfanın kendi bildirimi: listeleri değiştirmez
  const BILDIRIM = '/api/sistem/guncelleme/etkinlik';
  const yaz = (method, url, body) => request(method, url, body).finally(() => {
    if (url !== BILDIRIM) kisaBellek.clear();
  });

  const api = {
    get: (url) => request('GET', url),
    kisaSureli,
    post: (url, body) => yaz('POST', url, body),
    put: (url, body) => yaz('PUT', url, body),
    del: (url, body) => yaz('DELETE', url, body),
    downloadUrl: (url) => url,
    girisSayfasinaGit,
    oturumAcildi,
    oturumAcikMi,
    // Uygulama kabuğu atar: kaydedilmemiş iş varken kullanıcıya sorar (bkz. app.js)
    oturumKapandi: null
  };
  return api;
})();
