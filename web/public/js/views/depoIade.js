/* global StokCikisiGeriAl */
// Depoya iade: miadi yaklasan partiler depoya gore gruplanir; secilenler iade edilir ve iade formu yazdirilir
(function () {
  const kalanRozet = (k) =>
    (k.geri_cagirma ? `<span class="badge danger">${WebDil.t('Geri çağrıldı')}</span> ` : '') + (k.kalan_gun === null ? '-' : k.gecti
      ? `<span class="badge danger">Miadı geçti (${-k.kalan_gun} gün)</span>`
      : `<span class="badge ${k.kalan_gun <= 30 ? 'danger' : k.kalan_gun <= 90 ? 'warn' : 'muted'}">${k.kalan_gun} gün</span>`);

  async function formAc(id) {
    const d = await Api.get('/api/depo-iade/' + id);
    const modal = UI.openModal(`
      <div class="modal-genis yazdirilabilir">
        <h3 style="margin:0">İADE FORMU</h3>
        <p style="margin:4px 0 12px">No: <b>${UI.esc(d.belge_no || 'IADE-' + d.id)}</b> · Tarih: ${UI.esc(UI.tarih(d.tarih).slice(0, 10))}</p>
        ${StokCikisiGeriAl.bilgi(d)}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px">
          <div><b>İade eden</b><br>${UI.esc(d.sube_adi)}<br><small>${UI.esc(d.sube_adres || '')} ${UI.esc(d.sube_telefon || '')}</small></div>
          <div><b>Depo</b><br>${UI.esc(d.firma_adi || 'Belirtilmemiş')}<br><small>${d.vergi_no ? 'VKN ' + UI.esc(d.vergi_no) : ''} ${UI.esc(d.tedarikci_telefon || '')}</small></div>
        </div>
        <table><thead><tr><th>Ürün</th><th>Barkod</th><th>Parti</th><th>SKT</th><th class="num">Adet</th><th class="num">Birim</th><th class="num">Tutar</th></tr></thead><tbody>
          ${d.kalemler.map((k) => `<tr><td>${UI.esc(k.ad)}</td><td>${UI.esc(k.barkod || '-')}</td><td>${UI.esc(k.parti_no || '-')}</td><td>${UI.tarih(k.skt)}</td><td class="num">${k.adet}</td><td class="num">${UI.tl(k.birim_maliyet)}</td><td class="num">${UI.tl(k.tutar)}</td></tr>`).join('')}
          <tr><td colspan="6"><b>Toplam</b></td><td class="num"><b>${UI.tl(d.toplam)}</b></td></tr>
        </tbody></table>
        ${d.aciklama ? `<p>${UI.esc(d.aciklama)}</p>` : ''}
        <p class="form-ipucu">Karekodlu ürünlerin İTS iade bildirimini yapmayı unutmayın.</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:40px">
          <div>Teslim eden: ${UI.esc(d.kullanici_adi || '')}<br><br>İmza</div><div>Teslim alan (depo)<br><br>İmza</div>
        </div>
      </div>
      <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Kapat</button><button type="button" data-action="yazdir">Yazdır</button></div>`);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('[data-action="yazdir"]').addEventListener('click', () => window.print());
  }

  const view = {
    async render(container) {
      container.innerHTML = `
        <div class="toolbar">
          <label for="di-gun">Miadına</label>
          <select id="di-gun">${[60, 90, 120, 180, 365].map((g) => `<option value="${g}" ${g === 120 ? 'selected' : ''}>${g} gün</option>`).join('')}</select>
          <span>veya daha az kalan ürünler</span>
        </div>
        <div id="di-ozet"></div>
        <div id="di-gruplar"></div>
        <section class="card">
          <h3>Geçmiş iadeler</h3>
          <div id="di-gecmis"></div>
        </section>
        <details class="yardim">
          <summary>Nasıl kullanılır?</summary>
          <p class="form-ipucu">Depo, ürünün parti numarasıyla yapılan mal kabulden bulunur; yoksa son alındığı depo varsayılır.</p>
        </details>`;

      let veri = null;
      const ciz = () => {
        const depoSayisi = veri.gruplar.length;
        const partiSayisi = veri.gruplar.reduce((t, g) => t + g.kalemler.length, 0);
        const toplamTutar = veri.gruplar.reduce((t, g) => t + (Number(g.toplam) || 0), 0);
        document.getElementById('di-ozet').innerHTML = depoSayisi
          ? `<div class="stat-row">
              <div class="stat-tile"><div class="label">Depo sayısı</div><div class="value">${depoSayisi}</div></div>
              <div class="stat-tile"><div class="label">Parti sayısı</div><div class="value">${partiSayisi}</div></div>
              <div class="stat-tile"><div class="label">Toplam tutar</div><div class="value">${UI.tl(toplamTutar)}</div></div>
            </div>`
          : '';
        document.getElementById('di-gruplar').innerHTML = depoSayisi
          ? veri.gruplar
              .map(
                (g, gi) => `<section class="card">
            <h3>${UI.esc(g.tedarikci_adi)}</h3>
            <p class="form-ipucu">${g.kalemler.length} parti · <b>${UI.tl(g.toplam)}</b></p>
            <div class="tablo-kaydir">
              <table>
                <thead><tr><th><input type="checkbox" class="di-hepsi" data-g="${gi}" aria-label="${UI.esc(g.tedarikci_adi)} ${WebDil.t('tümünü seç')}" /></th><th>Ürün</th><th>Parti</th><th>SKT</th><th>Kalan</th><th class="num">Stok</th><th class="num">İade adedi</th><th class="num">Birim maliyet</th></tr></thead>
                <tbody>
                  ${g.kalemler
                    .map(
                      (k) => `<tr><td><input type="checkbox" class="di-sec" data-g="${gi}" data-parti="${k.parti_id}" aria-label="${UI.esc(k.ad)} ${WebDil.t('seç')}" /></td>
                      <td>${UI.esc(k.ad)}${k.eslesme === 'son_alis' ? ' <small class="form-ipucu" title="Parti numarasıyla mal kabul bulunamadı">(son alış deposu)</small>' : ''}</td>
                      <td>${UI.esc(k.parti_no || '-')}</td><td>${UI.tarih(k.skt)}</td><td>${kalanRozet(k)}</td><td class="num">${k.miktar}</td>
                      <td class="num"><input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" class="di-adet" data-parti="${k.parti_id}" min="1" max="${k.miktar}" value="${k.miktar}" aria-label="${UI.esc(k.ad)} ${WebDil.t('İade adedi')}" /></td>
                      <td class="num">${UI.tl(k.birim_maliyet)}</td></tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
            <div class="form-actions">
              <input class="di-belge" data-g="${gi}" placeholder="İade belge no (isteğe bağlı)" aria-label="${UI.esc(g.tedarikci_adi)} ${WebDil.t('İade belge no')}" />
              <button type="button" class="di-iade${depoSayisi === 1 ? '' : ' secondary'}" data-g="${gi}">Seçilenleri ${g.tedarikci_id ? 'bu depoya ' : ''}iade et</button>
            </div>
          </section>`
              )
              .join('')
          : '<div class="card empty-state">Bu aralıkta miadı yaklaşan stoklu parti yok.</div>';
      };
      const gecmisCiz = async () => {
        const l = await Api.get('/api/depo-iade');
        document.getElementById('di-gecmis').innerHTML = l.length
          ? `<div class="tablo-kaydir">
              <table>
                <thead><tr><th>Tarih</th><th>Depo</th><th>Belge</th><th class="num">Adet</th><th class="num">Tutar</th><th></th></tr></thead>
                <tbody>
                  ${l.map((d) => `<tr><td>${UI.tarih(d.tarih)}</td><td>${UI.esc(d.firma_adi || '-')}</td><td>${UI.esc(d.belge_no || 'IADE-' + d.id)}${StokCikisiGeriAl.bilgi(d)}</td><td class="num">${d.adet}</td><td class="num">${UI.tl(d.toplam)}</td><td><button type="button" class="secondary" data-form="${d.id}">Form</button> ${StokCikisiGeriAl.dugme('iade', d)}</td></tr>`).join('')}
                </tbody>
              </table>
            </div>`
          : '<div class="empty-state">Henüz iade yok.</div>';
      };
      const yenile = async () => {
        veri = await Api.get('/api/depo-iade/adaylar?gun=' + document.getElementById('di-gun').value);
        ciz();
      };

      document.getElementById('di-gun').addEventListener('change', yenile);
      container.addEventListener('change', (e) => {
        if (e.target.classList.contains('di-hepsi')) container.querySelectorAll(`.di-sec[data-g="${e.target.dataset.g}"]`).forEach((c) => (c.checked = e.target.checked));
      });
      const onayBekleyenler = new WeakSet();
      container.addEventListener('click', UI.kilitli(async (e) => {
        const form = e.target.closest('[data-form]');
        if (form) return formAc(Number(form.dataset.form));
        const geri = e.target.closest('[data-geri-al]');
        if (geri) return StokCikisiGeriAl.ac('iade', Number(geri.dataset.kayit), async () => { await yenile(); await gecmisCiz(); });
        const btn = e.target.closest('.di-iade');
        if (!btn || btn.disabled || onayBekleyenler.has(btn)) return;
        if (SayiAlani.engel(container)) return;
        const gi = btn.dataset.g;
        const g = veri.gruplar[Number(gi)];
        const kalemler = [...container.querySelectorAll(`.di-sec[data-g="${gi}"]:checked`)].map((c) => ({
          parti_id: Number(c.dataset.parti),
          adet: Number(container.querySelector(`.di-adet[data-parti="${c.dataset.parti}"]`).value)
        }));
        if (!kalemler.length) return UI.toast('İade edilecek partileri seçin', 'error');
        const mesaj = WebDil.t('{adet} parti {tedarikci} için iade edilecek ve stoktan düşülecek. Onaylıyor musunuz?', {
          adet: kalemler.length, tedarikci: g.tedarikci_adi
        });
        onayBekleyenler.add(btn);
        let kaydedildi = false;
        try {
          if (!(await UI.onay(mesaj, { tehlikeli: true }))) return;
          btn.disabled = true;
          const r = await Api.post('/api/depo-iade', { tedarikci_id: g.tedarikci_id, kalemler, belge_no: container.querySelector(`.di-belge[data-g="${gi}"]`).value || null });
          kaydedildi = true;
          UI.toast(`İade kaydedildi (${UI.tl(r.toplam)})`, 'success');
          await yenile();
          await gecmisCiz();
          formAc(r.id);
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          onayBekleyenler.delete(btn);
          if (!kaydedildi) btn.disabled = false;
        }
      }));
      await yenile();
      await gecmisCiz();
    }
  };
  Views.depoIade = view;
})();
