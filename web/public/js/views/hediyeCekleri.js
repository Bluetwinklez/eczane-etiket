/* global SayfaIsleri */
(function () {
  // Hediye cekleri: satis (para kasaya girer, ciro degil), liste, yazdirma, iptal (kullanilmamis cek)
  const view = {
    // Çek kâğıdı: İadeler sayfası da kullanır
    yazdir(c) {
      const pencere = UI.openModal(`<div id="hc-fis" class="yazdirilabilir" style="text-align:center;padding:10px">
          <h3>${WebDil.t('Hediye Çeki')}</h3>
          <div style="font-size:28px;font-weight:700">${UI.tl(c.tutar)}</div>
          <div>${Barkod.svg(c.kod, { yukseklik: 44 })}</div>
          <div style="font-size:18px;letter-spacing:1px"><b>${UI.esc(c.kod)}</b></div>
          ${c.alici_adi ? `<div class="form-ipucu">${UI.esc(c.alici_adi)}</div>` : ''}
          ${c.son_kullanma ? `<div class="form-ipucu">Son kullanma: ${UI.tarih(c.son_kullanma)}</div>` : c.iadeden ? `<div class="form-ipucu">${WebDil.t('Süresiz (son kullanma tarihi yok)')}</div>` : ''}
        </div>
        <div class="modal-actions no-print"><button type="button" class="secondary" data-action="kapat">Kapat</button><button type="button" data-action="yazdir">Yazdır</button></div>`);
      pencere.querySelector('[data-action=kapat]').addEventListener('click', () => UI.closeModal(pencere));
      pencere.querySelector('[data-action=yazdir]').addEventListener('click', () => window.print());
    },
    async render(container, ctx) {
      const rol = ctx && ctx.user ? ctx.user.rol : '';
      const yonetici = rol === 'admin' || rol === 'eczaci';
      container.innerHTML = `
        <div class="sayfa-ustu-eylem"><button type="button" data-form-ac="hc-panel">Hediye çeki sat</button></div>
        <div id="hc-yeni"></div>
        ${yonetici ? `<div class="stat-row" id="hc-ozet">
          <div class="stat-tile"><div class="label">Açık bakiye</div><div class="value" id="hc-bakiye"></div></div>
          <div class="stat-tile"><div class="label">Açık çek sayısı</div><div class="value" id="hc-adet"></div></div>
        </div>
        <div class="card">
          <h3>Hediye çekleri</h3>
          <div class="tablo-kaydir"><table><thead><tr><th>Kod</th><th>Tarih</th><th>Alıcı</th><th class="num">Tutar</th><th class="num">Kalan</th><th>Durum</th><th></th></tr></thead><tbody id="hc-liste"></tbody></table></div>
        </div>` : ''}
        <section class="form-panel" id="hc-panel" data-baslik="Hediye çeki sat" hidden>
          <form id="hc-form" class="form-grid">
            <div><label for="hc-tutar">Tutar (TL)</label><input id="hc-tutar" name="tutar" type="text" inputmode="decimal" data-sayi-alan="2" min="1" step="0.01" required /></div>
            <div><label for="hc-odeme">Ödeme</label><select id="hc-odeme" name="odeme_tipi"><option value="nakit">Nakit</option><option value="kredi_karti">Kredi kartı</option></select></div>
            <div class="span-full"><label for="hc-alici">Alıcı / not (isteğe bağlı)</label><input id="hc-alici" name="alici_adi" maxlength="100" /></div>
            <div><label for="hc-skt">Son kullanma (isteğe bağlı)</label><input id="hc-skt" name="son_kullanma" type="date" min="${UI.bugun()}" /></div>
            <div class="form-actions"><button type="submit">Çeki oluştur</button></div>
          </form>
          <details class="yardim"><summary>Nasıl kullanılır?</summary><p class="form-ipucu">Çek satışı ciroya sayılmaz; alınan para kasaya (nakit) ya da POS'a (kart) girer. Çek kasada kullanılınca satışın cirosu olur. Kasada "Hediye çeki" alanına kodu yazıp uygulayın.</p></details>
        </section>
      `;
      SayfaIsleri.ustEylem?.(container);

      const { yazdir } = view;

      const listeYukle = async () => {
        if (!yonetici) return;
        const d = await Api.get('/api/hediye-cekleri');
        container.querySelector('#hc-bakiye').textContent = UI.tl(d.acik_bakiye);
        container.querySelector('#hc-adet').textContent = d.acik_adet;
        container.querySelector('#hc-liste').innerHTML = d.cekler.length
          ? d.cekler
              .map(
                (c) => `<tr>
                  <td><b>${UI.esc(c.kod)}</b>${c.iadeden ? `<br /><small>${WebDil.t('İadede verildi')}${c.son_kullanma ? '' : ` · ${WebDil.t('Süresiz')}`}</small>` : ''}</td><td>${UI.tarih(c.olusturma)}</td><td>${UI.esc(c.alici_adi || '-')}</td>
                  <td class="num">${UI.tl(c.tutar)}</td><td class="num">${UI.tl(c.bakiye)}</td>
                  <td>${c.durum === 'iptal' ? '<span class="badge muted">İptal</span>' : c.bakiye > 0 ? '<span class="badge ok">Aktif</span>' : '<span class="badge muted">Kullanıldı</span>'}</td>
                  <td class="actions-col"><button type="button" class="secondary" data-yazdir="${c.id}">Yazdır</button>${rol === 'admin' && c.durum === 'aktif' && c.bakiye === c.tutar ? ` <button type="button" class="danger" data-iptal="${c.id}">İptal</button>` : ''}</td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="7" class="empty-state">Henüz hediye çeki yok</td></tr>';
        container.querySelector('#hc-liste').onclick = UI.kilitli(async (e) => {
          const y = e.target.closest('[data-yazdir]');
          if (y) return yazdir(d.cekler.find((c) => c.id === Number(y.dataset.yazdir)));
          const i = e.target.closest('[data-iptal]');
          if (!i) return;
          if (!(await UI.onay('Çek iptal edilsin mi? Çekin parası müşteriye geri verilir ve bugünün kasasından düşülür.', { onayMetni: 'Çeki iptal et', tehlikeli: true }))) return;
          try {
            await Api.post(`/api/hediye-cekleri/${i.dataset.iptal}/iptal`, {});
            UI.toast('Hediye çeki iptal edildi', 'success');
            listeYukle();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      };

      container.querySelector('#hc-form').addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const b = e.target.querySelector('button[type=submit]');
        if (b.disabled) return;
        b.disabled = true;
        const fd = new FormData(e.target);
        try {
          const c = await Api.post('/api/hediye-cekleri', { tutar: Number(fd.get('tutar')), odeme_tipi: fd.get('odeme_tipi'), alici_adi: fd.get('alici_adi') || null, son_kullanma: fd.get('son_kullanma') || null });
          UI.toast(`Hediye çeki oluşturuldu: ${c.kod}`, 'success');
          container.querySelector('#hc-yeni').innerHTML = `<div class="card" id="hc-yeni-kart">Yeni çek: <b>${UI.esc(c.kod)}</b> · ${UI.tl(c.tutar)} <button type="button" class="secondary" id="hc-yeni-yazdir">Yazdır</button></div>`;
          container.querySelector('#hc-yeni-yazdir').addEventListener('click', () => yazdir(c));
          e.target.reset();
          window.FormPanel?.kapat(e.target);
          listeYukle();
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          b.disabled = false;
        }
      }));
      if (!yonetici) window.FormPanel?.ac(container.querySelector('#hc-panel'));
      await listeYukle();
    }
  };
  Views.hediyeCekleri = view;
})();
