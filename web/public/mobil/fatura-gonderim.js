(function (global) {
  'use strict';

  // Toplam süre değil ilerlemesiz geçen süre sınırlanır: yavaş ağda süren yükleme yarıda kesilip hep baştan başlamaz
  const ILERLEMESIZ_MS = 90000;

  function istekGonder(yontem, adres, govde, anahtar, { signal, ilerleme, yuklendi } = {}) {
    return new Promise((coz, reddet) => {
      const iptalHatasi = () => new DOMException('Fatura gönderimi durdu.', 'AbortError');
      if (signal?.aborted) {
        reddet(iptalHatasi());
        return;
      }

      const xhr = new global.XMLHttpRequest();
      const iptalEt = () => xhr.abort();
      const bas = Date.now();
      // timeout gönderimin başından sayılır; her ilerlemede ileri alınır
      const sureyiYenile = () => { xhr.timeout = Date.now() - bas + ILERLEMESIZ_MS; };
      xhr.addEventListener('loadend', () => signal?.removeEventListener('abort', iptalEt));
      xhr.addEventListener('abort', () => reddet(iptalHatasi()));
      xhr.addEventListener('timeout', () => reddet(iptalHatasi()));
      xhr.addEventListener('error', () => reddet(new TypeError('Fatura gönderilemedi.')));
      xhr.addEventListener('load', () => coz({
        status: xhr.status,
        ok: xhr.status >= 200 && xhr.status < 300,
        async json() { return JSON.parse(xhr.responseText); }
      }));
      xhr.upload.addEventListener('progress', (olay) => {
        sureyiYenile();
        if (olay.lengthComputable && olay.total > 0) ilerleme?.(Math.min(100, Math.round(100 * olay.loaded / olay.total)));
      });
      xhr.upload.addEventListener('load', () => {
        sureyiYenile();
        yuklendi?.();
      });
      xhr.open(yontem, adres, true);
      xhr.timeout = ILERLEMESIZ_MS;
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.setRequestHeader('Idempotency-Key', anahtar);
      const govdeMetni = JSON.stringify(govde);
      signal?.addEventListener('abort', iptalEt, { once: true });
      try {
        xhr.send(govdeMetni);
      } catch (hata) {
        signal?.removeEventListener('abort', iptalEt);
        reddet(hata);
      }
    });
  }

  function anahtarOlustur() {
    return Array.from(global.crypto.getRandomValues(new Uint8Array(16)), (bayt) => bayt.toString(16).padStart(2, '0')).join('');
  }

  const gonder = (govde, anahtar, secenekler) => istekGonder('POST', '/api/faturalar', govde, anahtar, secenekler);
  async function kalemleriGonder(id, govde, anahtar, signal) {
    const res = await istekGonder('PUT', `/api/faturalar/${id}`, govde, anahtar, { signal });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(data?.error || 'Kalemler kaydedilemedi.'), { durum: res.status, data });
    if (!Number.isSafeInteger(data?.revizyon)) throw new TypeError('Kalem kaydı doğrulanamadı.');
    return data;
  }
  global.FaturaGonderim = { gonder, anahtarOlustur, kalemleriGonder };
})(window);
