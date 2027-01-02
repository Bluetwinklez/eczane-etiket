/* global SayfaIsleri */
(function () {
  const DURUM = {
    yolda: '<span class="badge warn">Yolda</span>',
    teslim_alindi: '<span class="badge ok">Teslim alındı</span>',
    iptal: '<span class="badge muted">İptal</span>'
  };

  let subeler = [];
  let kalemler = [];

  // Yenileme yanıtı, kullanıcı başka sayfaya geçtikten sonra gelebilir; öğeler belgede değil bu sayfada aranır.
  function kalemleriCiz(container) {
    const tbody = container.querySelector('#tr-kalemler');
    tbody.innerHTML = kalemler.length
      ? kalemler
          .map((k, idx) => {
            const ilac = k.ilac;
            return `<tr><td>${UI.esc(ilac.ad)}</td><td class="num">${ilac.stok}</td>
              <td class="num"><input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" max="${ilac.stok}" value="${k.adet}" data-idx="${idx}" class="tr-adet" aria-label="${UI.esc(ilac.ad)} ${WebDil.t('gönderilecek adet')}" style="width:80px" /></td>
              <td><button type="button" class="danger" data-cikar="${idx}">Sil</button></td></tr>`;
          })
          .join('')
      : '<tr><td colspan="4" class="empty-state">Ürün eklenmedi</td></tr>';
  }

  async function detayGoster(id, ctx, onDegisti) {
    const t = await Api.get(`/api/transferler/${id}`);
    const benimSubem = ctx.user.sube_id;
    const admin = ctx.user.rol === 'admin';
    const teslimAlabilir = t.durum === 'yolda' && (admin || t.hedef_sube_id === benimSubem);
    const iptalEdebilir = t.durum === 'yolda' && (admin || t.kaynak_sube_id === benimSubem);
    const modal = UI.openModal(`
      <h3 class="modal-genis">Transfer #${t.id} ${DURUM[t.durum]}</h3>
      <p class="form-ipucu">${UI.esc(t.kaynak_sube)} → ${UI.esc(t.hedef_sube)} · ${UI.tarih(t.tarih)} · Gönderen: ${UI.esc(t.gonderen || '-')}
        ${t.teslim_tarihi ? ` · ${t.durum === 'iptal' ? 'İptal' : 'Teslim'}: ${UI.tarih(t.teslim_tarihi)} (${UI.esc(t.teslim_alan || '-')})` : ''}</p>
      ${t.aciklama ? `<p>${UI.esc(t.aciklama)}</p>` : ''}
      <table><thead><tr><th>Ürün</th><th>Parti No</th><th>SKT</th><th class="num">Adet</th></tr></thead>
      <tbody>${t.kalemler.map((k) => `<tr><td>${UI.esc(k.ilac_adi)}</td><td>${UI.esc(k.parti_no || '-')}</td><td>${UI.tarih(k.skt)}</td><td class="num">${k.adet}</td></tr>`).join('')}</tbody></table>
      ${teslimAlabilir ? window.TransferEksik.teslimAlani(t) : ''}
      ${window.TransferEksik.eksikAlani(t, ctx.user)}
      <div class="modal-actions">
        ${iptalEdebilir ? '<button class="danger" data-action="iptal">İptal Et (stok geri döner)</button>' : ''}
        ${teslimAlabilir ? '<button data-action="teslim">Teslim Al</button>' : ''}
        <button class="secondary" data-action="kapat">Kapat</button>
      </div>
    `);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    const islem = async (yol, mesaj) => {
      try {
        await Api.post(`/api/transferler/${t.id}/${yol}`, {});
        UI.toast(mesaj, 'success');
        UI.closeModal(modal);
        onDegisti();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    };
    modal.querySelector('[data-action="teslim"]')?.addEventListener('click', UI.kilitli(async () => {
      if (!(await window.TransferEksik.teslimAl(modal, t))) return;
      UI.closeModal(modal);
      onDegisti();
    }));
    window.TransferEksik.teslimKur(modal, t);
    window.TransferEksik.eksikKur(modal, t, async (acikVar) => {
      UI.closeModal(modal);
      await onDegisti();
      if (acikVar) await detayGoster(id, ctx, onDegisti);
    });
    modal.querySelector('[data-action="iptal"]')?.addEventListener('click', UI.kilitli(async () => {
      if (await UI.onay('Transfer iptal edilsin mi? Ürünler gönderen şubenin stoğuna geri döner.')) await islem('iptal', 'Transfer iptal edildi');
    }));
  }

  async function onerileriGoster(kart, yenile) {
    const hedef = kart.querySelector('[data-transfer-oneri-sonuc]');
    const dugme = kart.querySelector('[data-transfer-oneri]');
    dugme.disabled = true;
    try {
      const gruplar = await Api.get('/api/transferler/oneri');
      if (!kart.isConnected) return;
      hedef.innerHTML = gruplar.length ? gruplar.map((g, i) => `<fieldset data-oneri-grup="${i}">
        <legend>${UI.esc(g.kaynak_sube)} → ${UI.esc(g.hedef_sube)}</legend>
        <table><thead><tr><th></th><th>Ürün</th><th>Alıcıya yetecek</th><th>En yakın SKT</th><th>Önerilen adet</th></tr></thead>
        <tbody>${g.kalemler.map((k, ki) => `<tr><td><input type="checkbox" style="width:auto" checked data-oneri-kalem="${ki}" aria-label="${UI.esc(k.ad)}" /></td>
          <td>${UI.esc(k.ad)}</td><td>${k.hedef_gun} gün</td><td>${k.en_yakin_skt ? UI.esc(UI.tarih(k.en_yakin_skt)) : '—'}</td><td>${k.adet}</td></tr>`).join('')}</tbody></table>
        <button type="button" class="secondary" data-oneri-taslak>Taslak oluştur</button></fieldset>`).join('')
        : '<p class="form-ipucu">Uygun stok dengeleme önerisi yok.</p>';
      hedef.querySelectorAll('[data-oneri-taslak]').forEach((b) => b.addEventListener('click', UI.kilitli(() => {
        const alan = b.closest('[data-oneri-grup]');
        const g = gruplar[Number(alan.dataset.oneriGrup)];
        const kalemler = [...alan.querySelectorAll('[data-oneri-kalem]:checked')].map((el) => g.kalemler[Number(el.dataset.oneriKalem)]);
        if (!kalemler.length) return UI.toast('En az bir ürün seçin', 'error');
        const modal = UI.openModal(`<h3>Transfer taslağı</h3>
          <p>${UI.esc(g.kaynak_sube)} → ${UI.esc(g.hedef_sube)}</p>
          <form data-oneri-form>
          <table><thead><tr><th>Ürün</th><th>Adet</th></tr></thead><tbody>
            ${kalemler.map((k,i) => `<tr><td>${UI.esc(k.ad)}</td><td><input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" max="${k.adet}" value="${k.adet}" required data-adet="${i}" aria-label="${UI.esc(k.ad)} adedi" /></td></tr>`).join('')}
          </tbody></table><div class="modal-actions"><button type="button" class="secondary" data-taslak-kapat>Vazgeç</button>
          <button type="submit">Transferi Gönder</button></div></form>`);
        modal.querySelector('[data-taslak-kapat]').addEventListener('click', () => UI.closeModal(modal));
        modal.querySelector('form').addEventListener('submit', UI.kilitli(async (e) => {
          e.preventDefault();
          const gonder = e.target.querySelector('[type=submit]');
          gonder.disabled = true;
          try {
            const satirlar = [...e.target.querySelectorAll('[data-adet]')].map((inp) => ({
              ilac_id: kalemler[Number(inp.dataset.adet)].ilac_id, adet: Number(inp.value)
            }));
            await Api.post('/api/transferler', { kaynak_sube_id: g.kaynak_sube_id, hedef_sube_id: g.hedef_sube_id, kalemler: satirlar, oneri: true });
            UI.closeModal(modal);
            UI.toast('Transfer gönderildi', 'success');
            await yenile();
          } catch (err) {
            UI.toast(err.message, 'error');
            gonder.disabled = false;
          }
        }));
      })));
    } catch (err) {
      if (kart.isConnected) UI.toast(err.message, 'error');
    } finally {
      dugme.disabled = false;
    }
  }

  const view = {
    async render(container, ctx) {
      kalemler = [];
      let liste, eksikler;
      [subeler, liste, eksikler] = await Promise.all([
        Api.get('/api/transferler/subeler'),
        Api.get('/api/transferler'),
        Api.get('/api/transferler/eksikler')
      ]);
      const hedefler = subeler.filter((s) => s.id !== ctx.user.sube_id);
      const gelen = liste.filter((t) => t.durum === 'yolda' && t.hedef_sube_id === ctx.user.sube_id);

      container.innerHTML = `
        ${hedefler.length ? `<div class="sayfa-ustu-eylem"><button type="button" data-form-ac="tr-panel">Yeni transfer</button></div>` : '<p class="empty-state">Transfer için en az iki şube olmalı.</p>'}
        ${
          gelen.length
            ? `<div class="card"><h3>Teslim bekleyen ${gelen.length} transfer var</h3>
                ${gelen.map((t) => `<button class="secondary" data-detay="${t.id}">#${t.id} · ${UI.esc(t.kaynak_sube)} · ${t.toplam_adet} adet</button>`).join(' ')}</div>`
            : ''
        }
        ${window.TransferEksik.acikListe(eksikler)}
        ${subeler.length > 1 ? `<section class="card" id="tr-oneriler">
          <div class="toolbar"><h3 style="margin:0">Önerilen transferler</h3>
            <button type="button" class="secondary" data-transfer-oneri>Önerileri göster</button></div>
          <div data-transfer-oneri-sonuc></div>
        </section>` : ''}
        <div class="card">
          <h3>Transferler</h3>
          <table>
            <thead><tr><th>No</th><th>Tarih</th><th>Gönderen → Alan</th><th>Ürünler</th><th class="num">Adet</th><th>Durum</th><th></th></tr></thead>
            <tbody>${
              liste.length
                ? liste
                    .map(
                      (t) => `<tr><td>#${t.id}</td><td>${UI.tarih(t.tarih)}</td><td>${UI.esc(t.kaynak_sube)} → ${UI.esc(t.hedef_sube)}</td>
                        <td>${UI.esc(t.urunler || '-')}</td><td class="num">${t.toplam_adet}</td><td>${DURUM[t.durum]}${t.acik_eksik ? ` <span class="badge danger">${WebDil.t('{adet} eksik', { adet: t.acik_eksik })}</span>` : ''}</td>
                        <td class="actions-col"><button class="secondary" data-detay="${t.id}">Detay</button></td></tr>`
                    )
                    .join('')
                : '<tr><td colspan="7" class="empty-state">Henüz transfer yok</td></tr>'
            }</tbody>
          </table>
        </div>
        ${hedefler.length ? `<section class="form-panel genis" id="tr-panel" data-baslik="Yeni Transfer (bu şubeden gönder)" hidden>
          <div class="form-grid">
            <div><label for="tr-hedef">Alıcı Şube</label><select id="tr-hedef">${hedefler.map((s) => `<option value="${s.id}">${UI.esc(s.ad)}</option>`).join('')}</select></div>
            <div class="span-2"><label for="tr-ilac-ara">Ürün</label>${window.UrunSecici.html({ id: 'tr-ilac', filtre: 'stokta' })}</div>
            <div class="form-actions"><button type="button" class="secondary" id="tr-ekle">+ Ekle</button></div>
          </div>
          <table><thead><tr><th>Ürün</th><th class="num">Stok</th><th class="num">Gönderilecek</th><th></th></tr></thead><tbody id="tr-kalemler"></tbody></table>
          <div><label for="tr-aciklama">Açıklama</label><input id="tr-aciklama" placeholder="örn. Merkez depodan takviye" /></div>
          <div><label for="tr-karekodlar">${WebDil.t('Kutu karekodları (isteğe bağlı, her satıra bir kutu)')}</label><textarea id="tr-karekodlar" rows="3" aria-describedby="tr-karekod-ipucu"></textarea>
            <p class="form-ipucu" id="tr-karekod-ipucu">${WebDil.t('Okutursanız ürünün bütün kutularını okutun: alıcı da okutarak teslim alır, gelmeyen kutu seri numarasıyla bilinir.')}</p></div>
          <div class="form-actions"><button id="tr-gonder">Transferi Gönder</button></div>
          <p class="form-ipucu">Gönderilen ürünler SKT'si en yakın partilerden düşer; alıcı şubeye aynı parti no ve SKT ile girer.</p>
        </section>` : ''}
      `;
      const ustMenu = SayfaIsleri.ustEylem?.(container) || container;
      const yeni = ustMenu.querySelector('[data-form-ac="tr-panel"]');
      const panel = container.querySelector('#tr-panel');
      if (panel) {
        panel.addEventListener('form-panel:acildi', () => yeni?.classList.add('secondary'));
        panel.addEventListener('form-panel:kapandi', () => yeni?.classList.remove('secondary'));
      }

      const yenile = () => view.render(container, ctx);
      const oneriler = container.querySelector('#tr-oneriler');
      oneriler?.querySelector('[data-transfer-oneri]').addEventListener('click', () => onerileriGoster(oneriler, yenile));

      container.querySelectorAll('[data-detay]').forEach((b) => b.addEventListener('click', () => detayGoster(Number(b.dataset.detay), ctx, yenile)));
      if (!hedefler.length) return;

      window.UrunSecici.kur(container);
      kalemleriCiz(container);
      container.querySelector('#tr-ekle').addEventListener('click', () => {
        const ilac = window.UrunSecici.al(container.querySelector('#tr-ilac'));
        if (!ilac) return UI.toast('Ürün seçin', 'error');
        const id = ilac.id;
        const mevcut = kalemler.find((k) => k.ilac_id === id);
        if (mevcut) mevcut.adet += 1;
        else kalemler.push({ ilac_id: id, adet: 1, ilac });
        kalemleriCiz(container);
      });
      container.querySelector('#tr-kalemler').addEventListener('input', (e) => {
        if (e.target.classList.contains('tr-adet')) kalemler[Number(e.target.dataset.idx)].adet = Number(e.target.value) || 0;
      });
      container.querySelector('#tr-kalemler').addEventListener('click', (e) => {
        const b = e.target.closest('[data-cikar]');
        if (b) {
          kalemler.splice(Number(b.dataset.cikar), 1);
          kalemleriCiz(container);
        }
      });
      container.querySelector('#tr-gonder').addEventListener('click', UI.kilitli(async () => {
        if (!kalemler.length) {
          UI.toast('Ürün ekleyin', 'error');
          return;
        }
        if (SayiAlani.engel(container.querySelector('#tr-kalemler'))) return;
        try {
          const govde = {
            hedef_sube_id: Number(container.querySelector('#tr-hedef').value),
            kalemler,
            aciklama: container.querySelector('#tr-aciklama').value || null,
            karekodlar: window.TransferEksik.kodlar(container.querySelector('#tr-karekodlar').value)
          };
          let t;
          try {
            t = await Api.post('/api/transferler', govde);
          } catch (err) {
            if (err.data?.kod !== 'miadi_gecmis') throw err;
            if (!(await UI.onay(`${err.message}. Miadı geçmiş kutular da gönderilsin mi?`))) return;
            t = await Api.post('/api/transferler', { ...govde, miadi_gecmis_dahil: true });
          }
          window.FormPanel?.kapat(container.querySelector('#tr-gonder'));
          UI.toast(`Transfer #${t.id} gönderildi`, 'success');
          yenile();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
    }
  };

  Views.transferler = view;
})();
