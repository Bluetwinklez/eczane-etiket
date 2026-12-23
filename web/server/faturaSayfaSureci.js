// Fatura sayfası OCR'ının ayrı süreci (faturaSayfaIsi başlatır). Bellek yetmezse ya da OCR çökerse yalnız bu süreç ölür;
// sunucu, kasa ve satış sürer. Veritabanı açılmaz, ağa bağlanılmaz; sayfalar yalnız ana süreçten gelir ve oraya döner.
'use strict';
const os = require('node:os');
const { iscide } = require('./faturaSayfaIsi');

// Kasa bilgisayarında satış önce gelir
try {
  os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
} catch { /* öncelik değişmese de okuma çalışır */ }

// Ana süreç kapandıysa (zorla durdurma dahil) bu süreç kalmaz; kalırsa güncelleme node.exe'yi değiştiremez
process.on('disconnect', () => process.exit(0));
process.on('message', async ({ id, veri }) => {
  try {
    process.send({ id, sonuc: await iscide(veri) });
  } catch (err) {
    process.send({ id, hata: err?.message || String(err) });
  }
});
