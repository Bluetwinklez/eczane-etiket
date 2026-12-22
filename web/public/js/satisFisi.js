/* exported SatisFisi */
// Satış fişi: satış anında ve geçmiş satışta aynı düzen. Geçmiş satış "KOPYA" diye açılır.
const SatisFisi = (() => {
  const satir = (etiket, deger, renk) => `<div class="cart-total" style="font-size:13px;font-weight:400;padding:0 0 4px;border-top:none${renk ? `;color:var(--${renk})` : ''}">
    <span>${etiket}</span><span>${deger}</span></div>`;

  // satis: POST /api/satislar yanıtı ya da GET /api/satislar/:id
  function govde(satis) {
    const indirim = satis.indirim_tutari > 0 || satis.kampanya_indirimi > 0 || satis.puan_indirimi > 0
      ? [
        satir(WebDil.t('Ara Toplam'), UI.esc(UI.tl(satis.ara_toplam))),
        satis.kampanya_indirimi > 0 ? satir(WebDil.t('Kampanya İndirimi'), `-${UI.esc(UI.tl(satis.kampanya_indirimi))}`, 'success') : '',
        satis.indirim_tutari > 0 ? satir(WebDil.t('İndirim'), `-${UI.esc(UI.tl(satis.indirim_tutari))}`, 'danger') : '',
        satis.puan_indirimi > 0 ? satir(`Puan (${UI.esc(satis.kullanilan_puan)})`, `-${UI.esc(UI.tl(satis.puan_indirimi))}`, 'success') : ''
      ].join('')
      : '';
    return `
      <p style="color:var(--text-muted);font-size:12px">${UI.esc(UI.tarih(satis.tarih))}</p>
      <table>
        <thead><tr><th>${WebDil.t('Ürün')}</th><th class="num">${WebDil.t('Adet')}</th><th class="num">${WebDil.t('Tutar')}</th></tr></thead>
        <tbody>
          ${satis.kalemler.map((k) => `<tr><td>${UI.esc(k.ilac_adi)}${
            k.kampanya_adi ? `<br /><small style="color:var(--success)">${UI.esc(k.kampanya_adi)} (-${UI.esc(UI.tl(k.kalem_indirimi))})</small>` : ''
          }</td><td class="num">${UI.esc(k.adet)}</td><td class="num">${UI.esc(UI.tl(k.birim_fiyat * k.adet))}</td></tr>`).join('')}
        </tbody>
      </table>
      ${indirim}
      <div class="cart-total"><span>${WebDil.t('Toplam')}</span><span>${UI.esc(UI.tl(satis.toplam_tutar))}</span></div>
      ${satis.odemeler && satis.odemeler.length
        ? `<p class="form-ipucu">Ödeme: ${satis.odemeler.map((o) => `${o.odeme_tipi === 'nakit' ? 'Nakit' : 'Kart'} ${UI.esc(UI.tl(o.tutar))}`).join(' + ')}</p>`
        : ''}
      ${satis.sigorta_tutari > 0 ? `<p class="form-ipucu">${WebDil.t('Özel sigorta kurum payı')}: <b>${UI.esc(UI.tl(satis.sigorta_tutari))}</b>${satis.sigorta_provizyon ? ` · ${WebDil.t('Provizyon')} ${UI.esc(satis.sigorta_provizyon)}` : ''}</p>` : ''}
      ${satis.doviz_cinsi ? `<p class="form-ipucu">${WebDil.t('Döviz alındı')}: <b>${UI.esc(satis.doviz_tutari)} ${UI.esc(satis.doviz_cinsi)}</b>${satis.doviz_tl != null ? ` (${UI.esc(UI.tl(satis.doviz_tl))}) · ${WebDil.t('Para üstü')} <b>${UI.esc(UI.tl(satis.doviz_para_ustu))}</b>` : ''}</p>` : ''}
      ${satis.hediye_ceki_tutari > 0 ? `<p class="form-ipucu">${WebDil.t('Hediye çekiyle ödenen')}: <b>${UI.esc(UI.tl(satis.hediye_ceki_tutari))}</b></p>` : ''}
      ${satis.kazanilan_puan > 0 ? `<p class="form-ipucu">${WebDil.t('Kazanılan puan:')} <b>${UI.esc(satis.kazanilan_puan)}</b></p>` : ''}`;
  }

  async function goster(satisId) {
    let satis;
    try {
      satis = await Api.get('/api/satislar/' + Number(satisId));
    } catch (err) {
      UI.toast(err.message, 'error');
      return;
    }
    const modal = UI.openModal(`
      <div id="fis-icerik">
        <h3>${WebDil.t('Satış Fişi')} #${UI.esc(satis.id)}</h3>
        <p style="margin:0"><b>${WebDil.t('KOPYA — mali belge değildir')}</b></p>
        ${satis.iptal_tarihi ? `<p class="fis-iptal">İPTAL · ${UI.esc(UI.tarih(satis.iptal_tarihi))}</p>` : ''}
        ${govde(satis)}
      </div>
      <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${WebDil.t('Kapat')}</button><button type="button" data-action="yazdir">${WebDil.t('Fiş Yazdır')}</button></div>`);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('[data-action="yazdir"]').addEventListener('click', () => window.print());
  }

  // Satış listelerindeki "Fiş" düğmeleri (data-fis-goster)
  document.addEventListener('click', (e) => {
    const dugme = e.target.closest?.('[data-fis-goster]');
    if (dugme) UI.tekSefer(dugme, () => goster(dugme.dataset.fisGoster));
  });

  return { govde, goster };
})();
