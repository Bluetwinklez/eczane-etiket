/* global module */
(function (global) {
  'use strict';

  const YETKILI_ROLLER = ['admin', 'eczaci'];
  const FATURA_DURUM = { bekliyor: 'Elle girilecek', okunuyor: 'Okunuyor…', okundu: 'Okundu', kontrol: 'Kontrol et', hata: 'Okunamadı', onaylandi: 'Onaylandı' };

  // Web listesiyle aynı tanım; diğer okuma hataları mükerrer sayılmaz.
  function mukerrerFaturaId(f) {
    if (f.durum !== 'hata') return null;
    const id = f.mukerrer_fatura_id ?? Number(/^Bu belge #([1-9]\d*) numaralı faturayla eşleşiyor\.$/.exec(f.hata || '')?.[1]);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  function gonderimHatasi(durum, veri) {
    if (durum === 409 && ['kesin_mukerrer', 'mukerrer'].includes(veri?.kod)) {
      const adaylar = Array.isArray(veri.adaylar) ? veri.adaylar : [];
      const id = [veri.fatura_id, ...adaylar.map((a) => a?.id)].find((n) => Number.isSafeInteger(n) && n > 0) || null;
      return { metin: `Bu belge daha önce yüklenmiş${id ? ` (Fatura #${id})` : ''}.`, faturaId: id };
    }
    const metin = typeof veri?.error === 'string' && veri.error.trim() ? veri.error : 'Fatura gönderilemedi. Tekrar deneyin.';
    return { metin, faturaId: null };
  }

  // Okunan ya da onaylanan alış faturası neden stoğa girmedi (sunucu hesaplar); engel yoksa boş metin
  function stokNedeni(f) {
    const kisa = String(f.stok_bekleme_nedeni || '').replace(/[.]$/, '');
    return kisa ? `Stoğa alınmadı: ${cumleIci(kisa)}` : '';
  }
  // Yalnız sıradan sözcüğün baş harfi küçülür; fatura numarası ve kısaltma ("SNT2026…", "KDV") olduğu gibi kalır
  const cumleIci = (metin) => (/^\p{Lu}-?\p{Ll}/u.test(metin) ? metin.charAt(0).toLocaleLowerCase('tr-TR') + metin.slice(1) : metin);

  // Yükleme anı UTC saklanır, gün Türkiye takvimine göre yazılır; okunamayan damga olduğu gibi kalır
  const yuklemeGunu = (damga) => {
    const ms = Date.parse(`${String(damga || '').slice(0, 19).replace(' ', 'T')}Z`);
    return Number.isNaN(ms) ? damga : new Date(ms + 3 * 3600000).toISOString().slice(0, 10);
  };
  // Belgede tarih yoksa yükleme günü fatura tarihi gibi gösterilmez
  const belgeGunu = (f, tarih) => (f.tarih ? tarih(f.tarih)
    : ['okundu', 'kontrol', 'onaylandi'].includes(f.durum) ? 'tarih okunamadı' : `yüklendi ${tarih(yuklemeGunu(f.olusturma))}`);

  // Nedeni sunucuya sorulacak faturalar: okunmuş ya da onaylanmış, stoğa girmemiş. Okunmakta olan fatura için istek atılmaz.
  const nedenSorulacaklar = (liste) => liste.filter((f) => !f.mal_kabul_id && !f.iptal_tarihi && ['bekliyor', 'kontrol', 'okundu', 'onaylandi'].includes(f.durum)).map((f) => f.id);

  // Otomatik stok girişinde katalogdaki alış fiyatı eski kaldıysa tek cümle; kalmadıysa boş metin
  const fiyatKaldi = (f) => (f?.alis_fiyati_bekleyen?.length ? `${f.alis_fiyati_bekleyen.length} ürünün katalogdaki alış fiyatı değişmedi` : '');

  function listeSatiri(f, { esc, tl, para = (n) => tl(n), tarih, sayfaUrl, odemeRozeti, bekleyen = false }) {
    const asilId = mukerrerFaturaId(f);
    if (asilId) return `<div class="ft-fatura-oge"><div class="satir"><div class="ad">Mükerrer belge<small>${esc(belgeGunu(f, tarih))}</small></div><span class="rozet sari">Mükerrer</span></div>
      <button type="button" class="hap" data-ft-asli="${esc(asilId)}">Mevcut faturayı aç (#${esc(asilId)})</button></div>`;
    const ozet = [f.durum === 'okunuyor' ? '' : `${esc(f.kalem_sayisi)} kalem`, f.toplam != null ? `${f.belge_tipi === 'iade' ? '−' : ''}${esc(para(f.toplam, f.para_birimi))}` : ''].filter(Boolean).join(' · ');
    return `<div class="ft-fatura-oge"><div class="satir"${f.sayfa_sayisi ? ` data-fatura="${esc(f.id)}" role="button" tabindex="0" style="cursor:pointer"` : ''}>${f.sayfa_sayisi ? `<img class="ft-kucuk" src="${esc(sayfaUrl(f, 1))}" alt="" loading="lazy" />` : ''}<div class="ad">${esc(f.tedarikci_ad || 'Fatura')}${f.fatura_no ? ` <small class="ft-no">${esc(f.fatura_no)}</small>` : ''}<small>${esc(belgeGunu(f, tarih))}${ozet ? ` · <span class="tek">${ozet}</span>` : ''}${f.mal_kabul_id ? ' · stokta' : ''}${f.hafiza_kalem ? ` · <span class="ft-hafiza" title="Bu tedarikçinin önceki faturasında elle bağlanan ürünler kendiliğinden bağlandı">${esc(f.hafiza_kalem)} ürün önceki faturadan</span>` : ''}</small>${stokNedeni(f) ? `<small data-stok-notu>${esc(stokNedeni(f))}</small>` : ''}</div>${f.belge_tipi === 'iade' ? '<span class="rozet sari ft-iade" title="İade faturası: stoğa alınmaz, toplamdan düşer">İade</span> ' : ''}${f.belge_tipi === 'fiyat_farki' ? '<span class="rozet ft-fiyat-farki" title="Fiyat farkı faturası: mal gelmez, stoğa alınmaz">Fiyat farkı</span> ' : ''}<span class="rozet">${esc(FATURA_DURUM[f.durum] || f.durum)}</span>${odemeRozeti(f)}</div>
      ${!f.kalem_sayisi && f.okuma_notu ? `<p class="alt-yazi ft-okuma-notu">${esc(f.okuma_notu)}</p>` : ''}
      ${f.kalem_sayisi > 0 || bekleyen ? `<button type="button" class="hap" data-ft-kalem="${esc(f.id)}" aria-label="${esc(f.fatura_no || f.tedarikci_ad || 'Fatura')} kalemlerini incele">Kalemleri incele</button>` : ''}</div>`;
  }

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

  function cariAdi(h) {
    if (h.ters_odeme_id) return 'Ödeme geri alma';
    if (h.ters_hareket_id) return 'Ters kayıt';
    if (h.geri_alindi) return 'Ödeme geri alındı';
    if (h.hareket_turu === 'iade') return 'İade';
    if (h.hareket_turu === 'duzeltme') return 'Düzeltme';
    return h.tip === 'odeme' ? 'Ödeme' : 'Fatura';
  }
  // Borcu azaltan satır eksi görünür. Geri alınan ödeme ve borcun ters kaydı sunucuda eksi tutarla saklanır.
  function borcuAzaltirMi(h) {
    const tutar = Number(h.tutar) || 0;
    return h.hareket_turu === 'iade' ? tutar !== 0 : h.tip === 'odeme' ? tutar > 0 : tutar < 0;
  }

  function cariOzeti(veri, { esc, para, tarih }) {
    const bakiye = Number(veri.bakiye) || 0;
    const etiket = bakiye > 0.005 ? 'Borcunuz' : bakiye < -0.005 ? 'Alacağınız' : 'Bakiye';
    const hareketler = (veri.hareketler || []).slice(0, 15);
    const satirlar = hareketler.map((h) => {
      const odeme = h.tip === 'odeme';
      return `<li class="ft-cari-satir"><div><b>${esc(cariAdi(h))}</b>${h.belge_no ? ` · ${esc(h.belge_no)}` : ''}
        <small>${esc(tarih(h.belge_tarihi || h.tarih))}${!odeme && h.vade_tarihi ? ` · vade ${esc(tarih(h.vade_tarihi))}` : ''}</small></div>
        <strong>${borcuAzaltirMi(h) ? '−' : ''}${esc(para(Math.abs(Number(h.tutar) || 0)))}</strong></li>`;
    }).join('');
    return `<div class="kart bg-krem ft-cari-ozet"><h2>${esc(veri.tedarikci?.firma_adi || 'Depo')}</h2>
      <div class="tutar">${esc(para(Math.abs(bakiye)))}</div><div class="fark">${etiket}</div></div>
      <h3 class="bolum-baslik">Son hareketler</h3>
      ${satirlar ? `<ul class="ft-cari-liste">${satirlar}</ul>` : '<p class="alt-yazi">Henüz hareket yok.</p>'}
      <p class="alt-yazi">Ödeme girişi ve düzenleme bilgisayardan yapılır.</p>`;
  }

  global.FaturaIslemleri = { FATURA_DURUM, islemler, teslimAnahtari, cariOzeti, YETKILI_ROLLER, mukerrerFaturaId, gonderimHatasi, listeSatiri, belgeGunu, stokNedeni, nedenSorulacaklar, fiyatKaldi };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.FaturaIslemleri;
})(typeof window !== 'undefined' ? window : globalThis);
