(function () {
  async function ac(tur, kayitId) {
    const url = '/api/belgeler?' + new URLSearchParams({ tur, kayit_id: kayitId });
    const modal = UI.openModal(`
      <h3>${WebDil.t('Belgeler')}</h3>
      <div id="belge-liste"></div>
      <form>
        <label>${WebDil.t('JPEG, PNG veya PDF belge')}<input name="dosya" type="file" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" required></label>
        <div class="modal-actions"><button type="button" class="secondary" data-kapat>${WebDil.t('Kapat')}</button>
          <button type="submit">${WebDil.t('Belge ekle')}</button></div>
      </form>`);
    const liste = modal.querySelector('#belge-liste');
    async function yenile() {
      const kayitlar = await Api.get(url);
      if (!liste.isConnected) return;
      liste.innerHTML = kayitlar.length ? '<ul>' + kayitlar.map((b) => `<li>
        <a href="/api/belgeler/${b.id}" download>${UI.esc(b.dosya_adi)}</a>
        <small>${Math.ceil(b.boyut / 1024)} KB</small> <button class="secondary" type="button" data-sil="${b.id}">${WebDil.t('Sil')}</button>
      </li>`).join('') + '</ul>' : `<p class="empty-state">${WebDil.t('Henüz belge yok')}</p>`;
    }
    modal.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(modal));
    liste.addEventListener('click', UI.kilitli(async (e) => {
      const b = e.target.closest('[data-sil]');
      if (!b || !await UI.confirmSil('Belge silinsin mi?')) return;
      try { await Api.del('/api/belgeler/' + b.dataset.sil); await yenile(); }
      catch (err) { UI.toast(err.message, 'error'); }
    }));
    modal.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const dosya = form.dosya.files[0];
      if (!dosya || dosya.size > 10 * 1024 * 1024) return UI.toast('En fazla 10 MB belge yükleyin', 'error');
      const dugme = form.querySelector('[type="submit"]');
      dugme.disabled = true;
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Dosya-Adi': encodeURIComponent(dosya.name) }, body: dosya });
        if (!r.ok) {
          const body = await r.json().catch(() => ({}));
          throw new Error(body.error || 'Belge yüklenemedi');
        }
        form.reset();
        await yenile();
      } catch (err) { UI.toast(err.message, 'error'); }
      finally { dugme.disabled = false; }
    });
    try { await yenile(); }
    catch (err) { UI.toast(err.message, 'error'); }
  }
  window.EczamBelgeler = { ac };
})();
