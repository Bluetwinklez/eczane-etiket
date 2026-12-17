// Eczam Mobil — ZXing çoklu karekod çözümleme Web Worker'ı.
// Kamera karesinin parlaklık verisini ana iş parçacığını dondurmadan çözer; kareleri saklamaz veya göndermez.
/* global importScripts, self */
'use strict';
importScripts('/mobil/vendor/zxing.min.js', '/mobil/raf-sayim-tarayici.js');

const okuyucu = self.EczamRafTarayici.okuyucuKur(self.ZXing);
const onbellek = [];

self.onmessage = (e) => {
  const { id, parlaklik, genislik, yukseklik, ekBolgeler, mod } = e.data || {};
  try {
    const veri = new Uint8ClampedArray(parlaklik);
    const sonuclar = self.EczamRafTarayici.cokluCoz(
      self.ZXing, okuyucu, veri, genislik, yukseklik,
      { ekBolgeler: ekBolgeler || [], mod: mod || 'coklu', onbellek, cokOlcekli: true }
    );
    self.postMessage({ id, sonuclar });
  } catch (err) {
    self.postMessage({ id, hata: (err && err.message) || 'Çözme hatası' });
  }
};
