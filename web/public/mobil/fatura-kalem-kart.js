(function (global) {
  'use strict';

  function kart(kalem, { esc, ondalik, para, tarih, duzenlenebilir = false, belgeSayfasi, eslesme = '' }) {
    const { sira, urun_adi, barkod, miktar, birim, mf, kdv_orani, tutar, parti_no, skt, guven, koli, mf_belirsiz, uyari_bayraklari = [] } = kalem;
    const uyarilar = uyari_bayraklari.filter((bayrak) => bayrak.metin);
    const kontrol = guven === 'orta' || guven === 'dusuk' || uyarilar.length > 0;
    const alanlar = [
      Number.isFinite(miktar) && `<div><dt>Miktar</dt><dd>${esc(ondalik(miktar))}${/^(koli|paket)$/i.test(birim || '') || birim === 'KOLİ' ? ` ${esc(birim)}` : ''}</dd></div>`,
      mf > 0 && `<div><dt>Mal fazlası</dt><dd>+${esc(ondalik(mf))}</dd></div>`,
      mf_belirsiz && '<div data-mf-belirsiz><dt>Mal fazlası</dt><dd>? <span>(okunamadı)</span></dd></div>',
      Number.isFinite(kdv_orani) && `<div><dt>KDV</dt><dd>%${esc(ondalik(kdv_orani))}</dd></div>`,
      parti_no && `<div><dt>Parti</dt><dd>${esc(parti_no)}</dd></div>`,
      skt && `<div><dt>SKT</dt><dd>${esc(tarih(skt))}</dd></div>`
    ].filter(Boolean).join('');

    return `<li class="ft-kalem-kart" data-kontrol="${kontrol || (eslesme && !kalem.ilac_id) ? 1 : 0}" data-kalem-sira="${esc(sira ?? '')}">
      <h3>${sira ? `<span>#${esc(sira)} </span>` : ''}${esc(urun_adi || 'Adsız ürün')}</h3>
      ${barkod ? `<p class="ft-kalem-barkod">${esc(barkod)}</p>` : ''}
      ${alanlar ? `<dl class="ft-kalem-ozet">${alanlar}</dl>` : ''}
      ${koli?.onceki_kayittan ? `<p class="ft-esle-not" data-koli-notu>1 ${esc(koli.tur)} = ${esc(ondalik(koli.kutu_adedi))} kutu, önceki kayıttan</p>` : ''}
      ${Number.isFinite(tutar) ? `<p>Satır tutarı <strong>${esc(para(tutar))}</strong></p>` : ''}
      ${kontrol ? `<p class="ft-kalem-uyari">Kontrol gerekli</p>` : ''}
      ${uyarilar.length ? `<ul class="ft-kalem-uyarilar" aria-label="Satır uyarıları">${uyarilar.map((bayrak) => `<li>${esc(bayrak.metin)}</li>`).join('')}</ul>` : ''}
      ${eslesme}
      ${belgeSayfasi ? `<button type="button" class="hap" data-kalem-belge="${esc(belgeSayfasi)}">Belgeyi göster</button>` : ''}
      ${duzenlenebilir ? `<div class="ft-kalem-islem"><button type="button" class="hap ft-kalem-duzenle" data-duzenle="${esc(sira ?? '')}">Düzenle</button><button type="button" class="hap ft-kalem-sil" data-sil="${esc(sira ?? '')}">Sil</button></div>` : ''}
    </li>`;
  }

  function revizyonKalemleri(kalemler, esc) {
    const alanlar = {
      urun_adi: 'Ürün', barkod: 'Barkod', miktar: 'Miktar', mf: 'Mal fazlası', birim: 'Birim',
      birim_fiyat: 'Birim fiyat', iskonto_orani: 'İskonto %', kdv_orani: 'KDV %', kdv_tutari: 'KDV tutarı',
      tutar: 'Tutar', parti_no: 'Parti no', skt: 'SKT'
    };
    if (!kalemler.length) return '<p>Kalem yok.</p>';
    return `<ol>${kalemler.map((kalem) => `<li class="ft-kalem-kart"><dl class="ft-kalem-ozet">${Object.entries(alanlar)
      .filter(([alan]) => kalem[alan] !== null && kalem[alan] !== undefined && kalem[alan] !== '')
      .map(([alan, etiket]) => `<div><dt>${etiket}</dt><dd>${esc(alan === 'iskonto_orani' ? String(kalem[alan]).replace('.', ',') : kalem[alan])}</dd></div>`).join('')}</dl></li>`).join('')}</ol>`;
  }

  global.FaturaKalemKart = { kart, revizyonKalemleri };
})(window);
