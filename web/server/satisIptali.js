// Satış iptalinin rapor koşulu tek yerde tutulur. İptal edilen satış (satislar.iptal_tarihi dolu) ve onu geri çeviren
// iade satırı (iadeler.satis_iptali = 1) toplamlara birlikte girmez; biri sayılıp öteki sayılmazsa tutarlar kayar.
// ad: sorgudaki tablo takma adı (yoksa boş).
const alan = (ad, sutun) => (ad ? `${ad}.${sutun}` : sutun);
const iptalsizSatis = (ad) => `${alan(ad, 'iptal_tarihi')} IS NULL`;
const iptalsizIade = (ad) => `${alan(ad, 'satis_iptali')} = 0`;

module.exports = { iptalsizSatis, iptalsizIade };
