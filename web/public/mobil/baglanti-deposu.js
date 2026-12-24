/* global module */
((kok) => {
  'use strict';
  const ios = kok.webkit?.messageHandlers?.eczamDepo;
  const android = /EczamDepo\//.test(kok.navigator?.userAgent || '');
  let port;
  let sira = 0;
  const bekleyen = new Map();
  let portHazir;
  if (android) {
    portHazir = new Promise((coz) => {
      kok.addEventListener('message', (e) => {
        if (e.data !== 'eczam-depo' || !e.ports?.[0] || port) return;
        port = e.ports[0];
        port.onmessage = ({ data }) => {
          const { no, sonuc, hata } = JSON.parse(data);
          bekleyen.get(no)?.(hata, sonuc);
        };
        coz();
      });
    });
  }
  async function istek(islem, veri = {}, sureMs = 15000) {
    const paket = { ...veri, islem };
    if (ios) {
      let zaman;
      return Promise.race([
        ios.postMessage(paket),
        new Promise((_, reddet) => { zaman = setTimeout(() => reddet(new Error('Cihaz deposuna ulaşılamadı.')), sureMs); }),
      ]).finally(() => clearTimeout(zaman));
    }
    return new Promise((coz, reddet) => {
      const no = ++sira;
      const bitir = (hata, sonuc) => {
        clearTimeout(zaman);
        bekleyen.delete(no);
        if (hata) reddet(new Error(hata));
        else coz(sonuc);
      };
      const zaman = setTimeout(() => bitir('Cihaz deposuna ulaşılamadı.'), sureMs);
      bekleyen.set(no, bitir);
      portHazir.then(() => {
        if (!bekleyen.has(no)) return;
        try { port.postMessage(JSON.stringify({ ...paket, no })); }
        catch (e) { bitir(e.message); }
      });
    });
  }

  function depo(aktar) {
    async function kaydet(islem, veri) {
      if (await aktar(islem, veri) !== true) throw new Error('Kayıt cihaz deposuna yazılamadı.');
    }
    return {
      anahtarlar: (alan) => aktar('liste', { alan }),
      async oku(alan, anahtar) {
        const sonuc = await aktar('oku', { alan, anahtar });
        return sonuc === null ? undefined : JSON.parse(sonuc);
      },
      yaz: (alan, anahtar, deger) => kaydet('yaz', { alan, anahtar, deger: JSON.stringify(deger) }),
      sil: (alan, anahtar) => kaydet('sil', { alan, anahtar }),
    };
  }

  const dosyaAdi = (metin) => btoa(Array.from(new TextEncoder().encode(metin), (b) => String.fromCharCode(b)).join(''))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  if (typeof module === 'object' && module.exports) module.exports = { depo, dosyaAdi };
  else if (ios || android) {
    let hazir;
    kok.EczamCihaz = { istek, depo: depo(istek), dosyaAdi, kimlik: () => hazir ??= istek('kimlik') };
  }
})(globalThis);
