/* exported Api */
const Api = (function () {
  async function request(method, url, body) {
    const opts = {
      method,
      headers: {},
      credentials: 'same-origin'
    };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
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

    if (res.status === 204) return null;

    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();

    if (res.status === 401) {
      if (!girisSayfasindaMi) window.location.href = 'login.html';
      throw new Error((data && data.error) || 'Oturum sona erdi');
    }

    if (res.status === 403 && data && ['SIFRE_DEGISTIRILMELI', 'IKI_ADIM_KURULUM'].includes(data.kod)) {
      if (!girisSayfasindaMi) window.location.href = 'login.html';
      throw new Error(data.error);
    }

    if (!res.ok) {
      const message = (data && data.error) || 'Bir hata oluştu';
      const err = new Error(message);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  return {
    get: (url) => request('GET', url),
    post: (url, body) => request('POST', url, body),
    put: (url, body) => request('PUT', url, body),
    del: (url) => request('DELETE', url),
    downloadUrl: (url) => url
  };
})();
