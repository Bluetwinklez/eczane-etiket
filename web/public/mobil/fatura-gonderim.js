(function (global) {
  'use strict';

  function gonder(govde, anahtar, { signal, ilerleme, yuklendi } = {}) {
    return new Promise((coz, reddet) => {
      const iptalHatasi = () => new DOMException('Fatura gönderimi durdu.', 'AbortError');
      if (signal?.aborted) {
        reddet(iptalHatasi());
        return;
      }

      const xhr = new global.XMLHttpRequest();
      const iptalEt = () => xhr.abort();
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
        if (olay.lengthComputable && olay.total > 0) ilerleme?.(Math.min(100, Math.round(100 * olay.loaded / olay.total)));
      });
      xhr.upload.addEventListener('load', () => yuklendi?.());
      xhr.open('POST', '/api/faturalar', true);
      xhr.timeout = 90000;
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

  global.FaturaGonderim = { gonder };
})(window);
