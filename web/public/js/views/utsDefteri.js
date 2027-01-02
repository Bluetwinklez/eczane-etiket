(function () {
  // ÜTS bildirim defteri: medikal urun satislari; ÜTS'de bildirim yapildiktan sonra lot/seri ile isaretlenir
  const view = {
    async render(container) {
      let durum = 'bekliyor';
      container.innerHTML = `
        <div class="card">
          <div class="kart-bas">
            <h3>ÜTS bildirim defteri</h3>
            <span class="form-ipucu" id="uts-ozet"></span>
          </div>
          <p class="form-ipucu">Ürün tipi "Medikal Ürün" olan ürünlerin satışları burada listelenir. Program ÜTS'ye kendisi bağlanmaz: listeyi CSV olarak alın, ÜTS'de "tüketiciye verme" bildirimini yapın, sonra satırı lot/seri numarasıyla "bildirildi" olarak işaretleyin. Bildirim gerektirmeyen ürünler için "Gerekmez" seçin. İade edilen adet listeden düşer.</p>
          <div class="toolbar">
            <div><label for="uts-bas">Başlangıç</label><input id="uts-bas" type="date" /></div>
            <div><label for="uts-bit">Bitiş</label><input id="uts-bit" type="date" /></div>
            <div id="uts-sekmeler">
              <button type="button" class="secondary" data-durum="bekliyor">Bekleyen</button>
              <button type="button" class="secondary" data-durum="bildirildi">Bildirilen</button>
              <button type="button" class="secondary" data-durum="gerekmez">Gerekmez</button>
            </div>
            <button type="button" class="secondary" id="uts-filtre">Göster</button>
            <a class="dugme secondary" id="uts-csv" href="/api/uts/csv" download>CSV indir</a>
          </div>
          <div class="tablo-kaydir">
            <table>
              <thead>
                <tr>
                  <th>Tarih</th>
                  <th>Ürün</th>
                  <th>Barkod</th>
                  <th class="num">Adet</th>
                  <th>Alıcı</th>
                  <th>Lot / Seri</th>
                  <th>İşlem</th>
                </tr>
              </thead>
              <tbody id="uts-liste"></tbody>
            </table>
          </div>
        </div>`;

      let satirlar = [];
      const sorgu = () => {
        const bas = container.querySelector('#uts-bas').value;
        const bit = container.querySelector('#uts-bit').value;
        return `durum=${durum}&bas=${encodeURIComponent(bas)}&bit=${encodeURIComponent(bit)}`;
      };
      const yukle = async () => {
        container.querySelectorAll('#uts-sekmeler [data-durum]').forEach((b) => {
          const secili = b.dataset.durum === durum;
          b.classList.toggle('active', secili);
          b.setAttribute('aria-pressed', String(secili));
        });
        container.querySelector('#uts-csv').href = `/api/uts/csv?${sorgu()}`;
        const d = await Api.get(`/api/uts?${sorgu()}`);
        satirlar = d.satirlar;
        container.querySelector('#uts-ozet').textContent = `Bekleyen: ${d.bekleyen}`;
        container.querySelector('#uts-liste').innerHTML = satirlar.length
          ? satirlar
              .map(
                (r) => `<tr>
                  <td>${UI.tarih(r.gun)}<div class="form-ipucu">Satış #${r.satis_id}</div></td>
                  <td>${UI.esc(r.ilac_adi)}</td>
                  <td>${UI.esc(r.barkod || '-')}</td>
                  <td class="num">${r.net_adet}${r.net_adet !== r.adet ? ` <span class="form-ipucu">/ ${r.adet}</span>` : ''}</td>
                  <td>${UI.esc(r.musteri || '-')}${r.tc ? `<div class="form-ipucu">${UI.esc(r.tc)}</div>` : ''}</td>
                  <td>${UI.esc([r.lot, r.seri].filter(Boolean).join(' / ') || '-')}${r.uts_no ? `<div class="form-ipucu">ÜTS ${UI.esc(r.uts_no)}</div>` : ''}</td>
                  <td>${
                    r.durum === 'bekliyor'
                      ? `<button type="button" class="secondary" data-isaret="${r.kalem_id}">Bildirildi</button> <button type="button" class="secondary" data-gerekmez="${r.kalem_id}">Gerekmez</button>`
                      : `<button type="button" class="secondary" data-geri="${r.kalem_id}">Geri al</button>`
                  }</td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="7" class="empty-state">Kayıt yok</td></tr>';
      };

      const isaretAc = (r) => {
        const m = UI.openModal(`<h3>ÜTS bildirimi: ${UI.esc(r.ilac_adi)}</h3>
          <form id="uts-form" class="form-grid">
            <div><label for="uts-lot">Lot no</label><input id="uts-lot" name="lot" maxlength="40" value="${UI.esc(r.lot || '')}" /></div>
            <div><label for="uts-seri">Seri no</label><input id="uts-seri" name="seri" maxlength="40" value="${UI.esc(r.seri || '')}" /></div>
            <div><label for="uts-no">ÜTS bildirim no (isteğe bağlı)</label><input id="uts-no" name="uts_no" maxlength="60" /></div>
            <div><label for="uts-not">Not</label><input id="uts-not" name="notlar" maxlength="200" /></div>
            <div class="modal-actions span-full">
              <button type="button" class="secondary" data-action="kapat">Vazgeç</button>
              <button type="submit">Bildirildi olarak kaydet</button>
            </div>
          </form>`);
        m.querySelector('[data-action=kapat]').onclick = () => UI.closeModal(m);
        m.querySelector('form').onsubmit = UI.kilitli(async (e) => {
          e.preventDefault();
          const f = e.target;
          try {
            await Api.put(`/api/uts/${r.kalem_id}`, { durum: 'bildirildi', lot: f.lot.value, seri: f.seri.value, uts_no: f.uts_no.value, notlar: f.notlar.value });
            UI.closeModal(m);
            UI.toast('Bildirildi olarak işaretlendi', 'success');
            await yukle();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      };

      container.querySelector('#uts-liste').onclick = UI.kilitli(async (e) => {
        const i = e.target.closest('[data-isaret]');
        if (i) return isaretAc(satirlar.find((r) => r.kalem_id === Number(i.dataset.isaret)));
        const g = e.target.closest('[data-gerekmez]');
        const geri = e.target.closest('[data-geri]');
        if (!g && !geri) return;
        try {
          await Api.put(`/api/uts/${(g || geri).dataset.gerekmez || (g || geri).dataset.geri}`, { durum: g ? 'gerekmez' : 'bekliyor' });
          await yukle();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
      container.querySelector('#uts-sekmeler').onclick = (e) => {
        const b = e.target.closest('[data-durum]');
        if (!b) return;
        durum = b.dataset.durum;
        yukle();
      };
      container.querySelector('#uts-filtre').onclick = yukle;
      await yukle();
    }
  };
  window.Views = window.Views || {};
  window.Views.utsDefteri = view;
})();
