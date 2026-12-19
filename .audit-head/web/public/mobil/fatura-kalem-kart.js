(function (global) {
  'use strict';

  function kart(kalem, { esc, ondalik, para, tarih, duzenlenebilir = false }) {
    const { sira, urun_adi, barkod, miktar, mf, kdv_orani, tutar, parti_no, skt, guven, uyari_bayraklari = [] } = kalem;
    const uyarilar = uyari_bayraklari.filter((bayrak) => bayrak.metin);
    const kontrol = guven === 'orta' || guven === 'dusuk' || uyarilar.length > 0;
    const alanlar = [
      Number.isFinite(miktar) && `<div><dt>Miktar</dt><dd>${esc(ondalik(miktar))}</dd></div>`,
      mf > 0 && `<div><dt>Mal fazlası</dt><dd>+${esc(ondalik(mf))}</dd></div>`,
      Number.isFinite(kdv_orani) && `<div><dt>KDV</dt><dd>%${esc(ondalik(kdv_orani))}</dd></div>`,
      parti_no && `<div><dt>Parti</dt><dd>${esc(parti_no)}</dd></div>`,
      skt && `<div><dt>SKT</dt><dd>${esc(tarih(skt))}</dd></div>`
    ].filter(Boolean).join('');

    return `<li class="ft-kalem-kart" data-kontrol="${kontrol ? 1 : 0}" data-kalem-sira="${esc(sira ?? '')}">
      <h3>${sira ? `<span>#${esc(sira)} </span>` : ''}${esc(urun_adi || 'Adsız ürün')}</h3>
      ${barkod ? `<p class="ft-kalem-barkod">${esc(barkod)}</p>` : ''}
      ${alanlar ? `<dl class="ft-kalem-ozet">${alanlar}</dl>` : ''}
      ${Number.isFinite(tutar) ? `<p>Satır tutarı <strong>${esc(para(tutar))}</strong></p>` : ''}
      ${kontrol ? `<p class="ft-kalem-uyari">Kontrol gerekli</p>` : ''}
      ${uyarilar.length ? `<ul class="ft-kalem-uyarilar" aria-label="Satır uyarıları">${uyarilar.map((bayrak) => `<li>${esc(bayrak.metin)}</li>`).join('')}</ul>` : ''}
      ${duzenlenebilir ? `<div class="ft-kalem-islem"><button type="button" class="hap ft-kalem-duzenle" data-duzenle="${esc(sira ?? '')}">Düzenle</button><button type="button" class="hap ft-kalem-sil" data-sil="${esc(sira ?? '')}">Sil</button></div>` : ''}
    </li>`;
  }

  global.FaturaKalemKart = { kart };
})(window);
