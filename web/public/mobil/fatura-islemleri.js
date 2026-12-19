/* global module */
(function (global) {
  'use strict';

  const YETKILI_ROLLER = ['admin', 'eczaci'];

  // Fatura ayrıntısında hangi işlemlerin gösterileceği. Kasiyer ve diğer roller hiçbirini görmez;
  // asıl yetki yine sunucuda denetlenir.
  function islemler(veri, rol) {
    if (!veri || !YETKILI_ROLLER.includes(rol) || veri.durum === 'okunuyor') return [];
    const liste = [];
    const iptal = Boolean(veri.iptal_tarihi);
    const stoktaMi = Boolean(veri.mal_kabul_id);
    const carideMi = Boolean(veri.tedarikci_hareket_id) && !veri.ters_islem_hareket_id;
    const cariTuru = veri.belge_turu || veri.belge_tipi || 'alis';
    if (!iptal && !carideMi && !veri.cari && veri.durum === 'onaylandi' && (veri.toplam || 0) !== 0 && cariTuru !== 'satis') {
      liste.push({
        k: 'cari', ad: 'Cariye işle', baslik: 'Cariye işle',
        aciklama: 'Fatura tutarı tedarikçinin hesabına borç olarak yazılır.',
        adres: `/api/faturalar/${veri.id}/tedarikci-hesabina-isle`, gerekce: false, tamam: 'Cariye işlendi'
      });
    }
    if (stoktaMi || veri.bagli_mal_kabul_id) {
      liste.push({
        k: 'geri-al', ad: 'Stok girişini geri al', baslik: 'Stok girişini geri al',
        aciklama: 'Faturayla girilen stok ve bağlı tedarikçi borcu ters kayıtla geri alınır.',
        adres: `/api/faturalar/${veri.id}/stok-girisini-geri-al`, gerekce: true, tehlike: true, tamam: 'Stok girişi geri alındı'
      });
    }
    if (!iptal && !stoktaMi && !carideMi) {
      liste.push({
        k: 'iptal', ad: 'İptal et', baslik: 'Faturayı iptal et',
        aciklama: 'Fatura iptal edilir; belge silinmez, iptal gerekçesiyle saklanır.',
        adres: `/api/faturalar/${veri.id}/iptal`, gerekce: true, tehlike: true, tamam: 'Fatura iptal edildi'
      });
    }
    return liste;
  }

  // Ağ zaman aşımında yeniden denenen stoğa alma aynı kaydı döndürsün diye istek başına bir kez üretilir.
  function teslimAnahtari(kripto = global.crypto) {
    const bayt = new Uint8Array(16);
    kripto.getRandomValues(bayt);
    return Array.from(bayt, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function cariOzeti(veri, { esc, para, tarih }) {
    const bakiye = Number(veri.bakiye) || 0;
    const etiket = bakiye > 0.005 ? 'Borcunuz' : bakiye < -0.005 ? 'Alacağınız' : 'Bakiye';
    const hareketler = (veri.hareketler || []).slice(0, 15);
    const satirlar = hareketler.map((h) => {
      const odeme = h.tip === 'odeme';
      const ad = odeme ? 'Ödeme' : h.hareket_turu === 'iade' ? 'İade' : 'Fatura';
      return `<li class="ft-cari-satir"><div><b>${esc(ad)}</b>${h.belge_no ? ` · ${esc(h.belge_no)}` : ''}
        <small>${esc(tarih(h.belge_tarihi || h.tarih))}${!odeme && h.vade_tarihi ? ` · vade ${esc(tarih(h.vade_tarihi))}` : ''}</small></div>
        <strong>${odeme ? '−' : ''}${esc(para(Math.abs(Number(h.tutar) || 0)))}</strong></li>`;
    }).join('');
    return `<div class="kart bg-krem ft-cari-ozet"><h2>${esc(veri.tedarikci?.firma_adi || 'Depo')}</h2>
      <div class="tutar">${esc(para(Math.abs(bakiye)))}</div><div class="fark">${etiket}</div></div>
      <h3 class="bolum-baslik">Son hareketler</h3>
      ${satirlar ? `<ul class="ft-cari-liste">${satirlar}</ul>` : '<p class="alt-yazi">Henüz hareket yok.</p>'}
      <p class="alt-yazi">Ödeme girişi ve düzenleme bilgisayardan yapılır.</p>`;
  }

  global.FaturaIslemleri = { islemler, teslimAnahtari, cariOzeti, YETKILI_ROLLER };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.FaturaIslemleri;
})(typeof window !== 'undefined' ? window : globalThis);
