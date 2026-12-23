// Depoya iade ve imha listelerinin ortak "Geri al" penceresi ve "Geri alındı" bilgisi
(function () {
  const TURLER = {
    iade: { yol: (id) => `/api/depo-iade/${id}/geri-al`, baslik: 'Depoya iadeyi geri al', bitti: 'Depoya iade geri alındı' },
    imha: { yol: (id) => `/api/kalite/imhalar/${id}/geri-al`, baslik: 'İmhayı geri al', bitti: 'İmha geri alındı' }
  };
  const CARI = {
    yazilacak: 'Depo hesabına bugünün tarihiyle {tutar} ters kayıt yazılır; eski kayıt değişmez.',
    zaten_ters: 'Bu iadenin depo hesabındaki kaydı daha önce geri alınmış; hesaba yeni kayıt yazılmaz.',
    kayit_yok: 'Bu iadenin depo hesabındaki kaydı bulunamadı; hesaba kayıt yazılmaz. Depo hesabını kontrol edin.'
  };
  const ITS_DURUM = {
    gonderildi: "İTS'ye bildirildi",
    belirsiz: "İTS'ye ulaşmış olabilir",
    kuyrukta: 'gönderim sırasında bekliyor'
  };

  function itsUyarisi(kutular) {
    const genel = WebDil.t("Program İTS'ye bir şey göndermez. Bu kutular için İTS bildirimi yapıldıysa bildirimi ayrıca iptal etmeniz gerekir.");
    if (!kutular.length) return `<p id="sg-its">${genel}</p>`;
    return `<div id="sg-its"><p><b>${WebDil.t('Dikkat:')}</b> ${genel}</p>
      <ul>${kutular.map((k) => `<li style="overflow-wrap:anywhere">${UI.esc(k.ad)} · ${WebDil.t('seri no')} ${UI.esc(k.seri_no)} · ${WebDil.t(ITS_DURUM[k.durum])}</li>`).join('')}</ul></div>`;
  }

  async function ac(tur, id, bitince) {
    const t = TURLER[tur];
    let d;
    try {
      d = await Api.get(t.yol(id));
    } catch (err) {
      return UI.toast(err.message, 'error');
    }
    const baslik = `<h3>${WebDil.t(t.baslik)} — #${d.id}</h3>
      <ul>${d.kalemler.map((k) => `<li style="overflow-wrap:anywhere">${UI.esc(k.ad)} · ${k.adet} ${WebDil.t('kutu')} · ${WebDil.t('Parti')} ${UI.esc(k.parti_no || '-')} · ${WebDil.t('SKT')} ${UI.tarih(k.skt)}</li>`).join('')}</ul>`;
    if (d.engel) {
      const m = UI.openModal(`${baslik}<p role="alert">${UI.esc(WebDil.t(d.engel.error))}</p>
        <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${WebDil.t('Kapat')}</button></div>`);
      m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
      return;
    }
    const modal = UI.openModal(`${baslik}
      <p>${WebDil.t('Kutular çıktıkları partiye geri eklenir. Kutuların elinizde olduğunu kontrol edin; stoğu elle düzelttiyseniz geri almayın, stok iki kez artar.')}</p>
      ${CARI[d.cari] ? `<p>${WebDil.t(CARI[d.cari], { tutar: UI.tl(d.tutar) })}</p>` : ''}
      ${itsUyarisi(d.its_kutulari)}
      <form id="sg-form">
        <label for="sg-neden">${WebDil.t('Geri alma nedeni (zorunlu)')}</label>
        <input id="sg-neden" name="neden" minlength="3" maxlength="300" required aria-describedby="sg-its" autocomplete="off" />
        <div class="modal-actions">
          <button type="button" class="secondary" data-action="kapat">${WebDil.t('Vazgeç')}</button>
          <button type="submit" class="danger">${WebDil.t('Geri al')}</button>
        </div>
      </form>`, { ilkOdak: '#sg-neden' });
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('#sg-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const dugme = e.target.querySelector('[type="submit"]');
      if (dugme.disabled) return;
      dugme.disabled = true;
      try {
        await Api.post(t.yol(id), { neden: modal.querySelector('#sg-neden').value.trim() });
        UI.closeModal(modal);
        UI.toast(WebDil.t(t.bitti), 'success');
        await bitince();
      } catch (err) {
        dugme.disabled = false;
        UI.toast(WebDil.t(err.message), 'error');
      }
    }));
  }

  // Liste satırı: geri alınmamışsa düğme, alınmışsa tarih, kişi ve neden
  const dugme = (tur, k) => (k.geri_alma_tarihi ? '' : `<button type="button" class="secondary" data-geri-al="${tur}" data-kayit="${Number(k.id)}">${WebDil.t('Geri al')}</button>`);
  const bilgi = (k) => (k.geri_alma_tarihi
    ? `<div><span class="badge muted">${WebDil.t('Geri alındı')}</span> <small>${UI.tarih(k.geri_alma_tarihi)} · ${UI.esc(k.geri_alan_adi || '-')} · ${UI.esc(k.geri_alma_nedeni || '')}</small></div>`
    : '');

  window.StokCikisiGeriAl = { ac, dugme, bilgi };
})();
