/* global SayfaIsleri */
(function () {
  // Anlasmali ozel/tamamlayici sigorta kurumlari: kurum tanimi, alacak, satis dokumu (CSV) ve kurumdan gelen odeme
  const DURUM = { odendi: ['ok', 'Ödendi'], kismen: ['warn', 'Kısmen'], acik: ['muted', 'Açık'], yok: ['muted', 'Borç yok'] };
  const DILIMLER = [['gelmemis', 'Vadesi gelmemiş'], ['g1_30', '1-30 gün'], ['g31_60', '31-60 gün'], ['g61_90', '61-90 gün'], ['g90', '90 günden fazla']];
  const durumRozeti = (d) => (DURUM[d] ? `<span class="badge ${DURUM[d][0]}">${DURUM[d][1]}</span>` : '-');

  // Ekleme ve duzenleme ayni alanlari kullanir; on: kimlik oneki
  const kurumAlanlari = (on, k = {}) => `
    <div class="span-2"><label for="${on}-ad">Kurum adı</label><input id="${on}-ad" name="ad" maxlength="120" value="${UI.esc(k.ad || '')}" required /></div>
    <div><label for="${on}-vkn">Vergi no (isteğe bağlı)</label><input id="${on}-vkn" name="vergi_no" inputmode="numeric" maxlength="11" value="${UI.esc(k.vergi_no || '')}" /></div>
    <div><label for="${on}-vade">Ödeme vadesi (gün)</label><input id="${on}-vade" name="odeme_vadesi_gun" type="number" min="0" max="365" step="1" value="${UI.esc(k.odeme_vadesi_gun ?? '')}" /></div>`;

  // Kurumun vade durumu: geciken tutar, en eski acik satis ve yaslandirma
  const vadeBlogu = (k) => {
    const e = k.en_eski;
    return `<section class="os-vade-kurum">
      <h4 data-veri>${UI.esc(k.ad)}</h4>
      ${k.yaslandirma
        ? `<div><span>Geciken</span>: <b class="os-geciken">${UI.tl(k.geciken)}</b></div>`
        : `<div class="form-ipucu">Ödeme vadesi girilmediği için geciken tutar ve vade dağılımı hesaplanmaz.</div>
           <button type="button" class="secondary" data-vade-gir="${k.id}">Vade girin</button>`}
      <div class="os-en-eski">${e
        ? UI.esc(WebDil.t('En eski açık satış: #{no}, {tarih}, kalan {tutar}', { no: e.satis_id, tarih: UI.tarih(e.gun), tutar: UI.tl(e.kalan) }))
        : '<span>Açık satış yok.</span>'}</div>
      ${k.yaslandirma
        ? `<div class="toolbar">${DILIMLER.map(([alan, ad]) => `<span data-dilim="${alan}"><span class="form-ipucu">${ad}</span> <b>${UI.tl(k.yaslandirma[alan])}</b></span>`).join('')}</div>`
        : ''}
      ${k.fazla_odeme > 0 ? `<div><span>Satışlardan fazla ödeme</span>: <b>${UI.tl(k.fazla_odeme)}</b></div>` : ''}
    </section>`;
  };

  const view = {
    async render(container, ctx) {
      const admin = ctx && ctx.user && ctx.user.rol === 'admin';
      container.innerHTML = `
        <div class="sayfa-ustu-eylem"><button type="button" data-form-ac="os-panel">Kurum ekle</button></div>
        <div class="stat-row">
          <div class="stat-tile"><div class="label">Toplam alacak</div><div class="value" id="os-toplam"></div></div>
          <div class="stat-tile"><div class="label">Kurum sayısı</div><div class="value" id="os-adet"></div></div>
        </div>
        <div class="card">
          <h3>Kurumlar ve alacak</h3>
          <div class="tablo-kaydir"><table><thead><tr><th>Kurum</th><th class="num">Satış</th><th class="num">Kurum payı</th><th class="num">İade</th><th class="num">Tahsil edilen</th><th class="num">Alacak</th><th>Durum</th><th></th></tr></thead><tbody id="os-liste"></tbody></table></div>
        </div>
        <div class="card">
          <h3>Vade durumu</h3>
          <p class="form-ipucu">Kurumdan gelen ödemeler en eski satıştan başlayarak düşülür; iade edilen tutar borçtan çıkar.</p>
          <div id="os-vade-durumu"></div>
        </div>
        <div id="os-detay"></div>
        <section class="form-panel" id="os-panel" data-baslik="Kurum ekle" hidden>
          <form id="os-form" class="form-grid">
            ${kurumAlanlari('os')}
            <div class="form-actions"><button type="submit">Ekle</button></div>
          </form>
          <details class="yardim"><summary>Nasıl kullanılır?</summary><p class="form-ipucu">Kasada "Özel sigorta" alanından kurum seçilip kurum payı girilir; hasta yalnızca kalanını öder. Kurum payı ciroya dahildir, kasaya girmez; kurumdan alacak olarak burada izlenir.</p></details>
        </section>
      `;
      SayfaIsleri.ustEylem?.(container);

      let veri = { kurumlar: [] };
      let acikDetay = null;
      const yukle = async () => {
        veri = await Api.get('/api/ozel-sigorta');
        container.querySelector('#os-toplam').textContent = UI.tl(veri.toplam_alacak);
        container.querySelector('#os-adet').textContent = veri.kurumlar.length;
        container.querySelector('#os-liste').innerHTML = veri.kurumlar.length
          ? veri.kurumlar
              .map(
                (k) => `<tr>
                  <td><b>${UI.esc(k.ad)}</b>${k.vergi_no ? `<div class="form-ipucu">VKN ${UI.esc(k.vergi_no)}</div>` : ''}</td>
                  <td class="num">${k.satis_adedi}</td><td class="num">${UI.tl(k.kurum_payi)}</td><td class="num">${UI.tl(k.iade)}</td>
                  <td class="num">${UI.tl(k.tahsilat)}</td><td class="num"><b>${UI.tl(k.alacak)}</b></td>
                  <td>${k.aktif ? '<span class="badge ok">Aktif</span>' : '<span class="badge muted">Pasif</span>'}</td>
                  <td class="actions-col"><button type="button" class="secondary" data-detay="${k.id}">Döküm</button> <button type="button" class="secondary" data-tahsilat="${k.id}">Ödeme gir</button> <button type="button" class="secondary" data-duzenle="${k.id}">Düzenle</button> <button type="button" class="secondary" data-durum="${k.id}">${k.aktif ? 'Pasif yap' : 'Aktif yap'}</button></td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="8" class="empty-state">Henüz anlaşmalı kurum yok</td></tr>';
        container.querySelector('#os-vade-durumu').innerHTML = veri.kurumlar.length
          ? veri.kurumlar.map(vadeBlogu).join('')
          : '<p class="empty-state">Henüz anlaşmalı kurum yok</p>';
      };

      const detayGoster = async (id, kaydir = true) => {
        const bas = container.querySelector('#os-bas')?.value || '';
        const bit = container.querySelector('#os-bit')?.value || '';
        const q = `bas=${encodeURIComponent(bas)}&bit=${encodeURIComponent(bit)}`;
        const [d, tahsilatlar] = await Promise.all([Api.get(`/api/ozel-sigorta/kurumlar/${id}/satislar?${q}`), Api.get(`/api/ozel-sigorta/kurumlar/${id}/tahsilatlar`)]);
        const kutu = container.querySelector('#os-detay');
        acikDetay = id;
        kutu.innerHTML = `<div class="card">
            <div class="kart-bas"><h3>${UI.esc(d.kurum.ad)} — satış dökümü</h3><span class="form-ipucu">Net: <b>${UI.tl(d.toplam)}</b></span></div>
            <div class="toolbar">
              <div><label for="os-bas">Başlangıç</label><input id="os-bas" type="date" value="${UI.esc(bas)}" /></div>
              <div><label for="os-bit">Bitiş</label><input id="os-bit" type="date" value="${UI.esc(bit)}" /></div>
              <div class="form-actions"><button type="button" class="secondary" id="os-filtre">Göster</button><a class="dugme secondary" id="os-csv" href="/api/ozel-sigorta/kurumlar/${id}/satislar?${q}&format=csv" download>CSV indir</a></div>
            </div>
            <div class="tablo-kaydir"><table><thead><tr><th>Tarih</th><th>Satış</th><th>Provizyon</th><th>Hasta</th><th class="num">Satış tutarı</th><th class="num">Kurum payı</th><th class="num">İade</th><th class="num">Net</th><th>Vade tarihi</th><th>Durum</th></tr></thead><tbody>
              ${d.satislar.length ? d.satislar.map((r) => `<tr><td>${UI.esc(r.gun)}</td><td>#${r.id}</td><td>${UI.esc(r.provizyon || '-')}</td><td>${UI.esc(r.hasta || '-')}</td><td class="num">${UI.tl(r.toplam_tutar)}</td><td class="num">${UI.tl(r.kurum_payi)}</td><td class="num">${UI.tl(r.iade)}</td><td class="num">${UI.tl(r.net)}</td><td>${r.vade_tarihi ? UI.tarih(r.vade_tarihi) : '-'}</td><td>${durumRozeti(r.durum)}</td></tr>`).join('') : '<tr><td colspan="10" class="empty-state">Bu aralıkta satış yok</td></tr>'}
            </tbody></table></div>
            <h4>Kurumdan gelen ödemeler</h4>
            <div class="tablo-kaydir"><table><thead><tr><th>Tarih</th><th>Açıklama</th><th class="num">Tutar</th><th></th></tr></thead><tbody id="os-tahsilatlar">
              ${tahsilatlar.length ? tahsilatlar.map((t) => `<tr><td>${UI.esc(UI.tarih(t.tarih))}</td><td>${UI.esc(t.aciklama || '-')}</td><td class="num">${UI.tl(t.tutar)}</td><td>${admin ? `<button type="button" class="danger" data-tahsilat-sil="${t.id}">Sil</button>` : ''}</td></tr>`).join('') : '<tr><td colspan="4" class="empty-state">Ödeme kaydı yok</td></tr>'}
            </tbody></table></div>
          </div>`;
        kutu.querySelector('#os-filtre').onclick = () => detayGoster(id);
        kutu.querySelector('#os-tahsilatlar').onclick = UI.kilitli(async (e) => {
          const b = e.target.closest('[data-tahsilat-sil]');
          if (!b || !(await UI.confirmSil('Ödeme kaydı silinsin mi? Kurumun alacağı yeniden artar.'))) return;
          try {
            await Api.del(`/api/ozel-sigorta/tahsilat/${b.dataset.tahsilatSil}`);
            UI.toast('Ödeme kaydı silindi', 'success');
            await yukle();
            await detayGoster(id);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
        if (kaydir) kutu.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };

      // Acik dokumdeki vade ve durum, degisiklikten hemen sonra yenilenir
      const yenile = async (id) => {
        await yukle();
        if (acikDetay === id) await detayGoster(id, false);
      };

      const duzenleAc = (id, odak) => {
        const k = veri.kurumlar.find((x) => x.id === id);
        const m = UI.openModal(`<h3>Kurumu düzenle</h3>
          <form id="os-d-form" class="form-grid">
            ${kurumAlanlari('os-d', k)}
            <div class="span-full"><label><input type="checkbox" name="aktif"${k.aktif ? ' checked' : ''} /> <span>Aktif (kasada seçilebilir)</span></label></div>
            <div class="form-actions"><button type="button" class="secondary" data-action="kapat">Vazgeç</button><button type="submit">Kaydet</button></div>
          </form>`, { ilkOdak: odak });
        m.querySelector('[data-action=kapat]').onclick = () => UI.closeModal(m);
        m.querySelector('#os-d-form').onsubmit = UI.kilitli(async (e) => {
          e.preventDefault();
          const f = e.target;
          try {
            await Api.put(`/api/ozel-sigorta/kurumlar/${id}`, { ad: f.ad.value, vergi_no: f.vergi_no.value, odeme_vadesi_gun: f.odeme_vadesi_gun.value, aktif: f.aktif.checked });
            UI.closeModal(m);
            UI.toast('Kurum güncellendi', 'success');
            await yenile(id);
            container.querySelector(`[data-duzenle="${id}"]`)?.focus();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      };

      container.querySelector('#os-vade-durumu').onclick = (e) => {
        const d = e.target.closest('[data-vade-gir]');
        if (d) duzenleAc(Number(d.dataset.vadeGir), '#os-d-vade');
      };

      const tahsilatAc = (k) => {
        const m = UI.openModal(`<h3>${UI.esc(k.ad)} — ödeme gir</h3>
          <form id="os-t-form" class="form-grid">
            <div><label for="os-t-tutar">Tutar (TL)</label><input id="os-t-tutar" name="tutar" type="text" inputmode="decimal" data-sayi-alan="2" min="0.01" step="0.01" value="${k.alacak > 0 ? k.alacak : ''}" required /></div>
            <div><label for="os-t-tarih">Tarih</label><input id="os-t-tarih" name="tarih" type="date" value="${UI.bugun()}" max="${UI.bugun()}" required /></div>
            <div class="span-full"><label for="os-t-aciklama">Açıklama</label><input id="os-t-aciklama" name="aciklama" maxlength="200" placeholder="Ör. havale, dekont no" /></div>
            <div class="form-actions"><button type="button" class="secondary" data-action="kapat">Vazgeç</button><button type="submit">Kaydet</button></div>
          </form>
          <p class="form-ipucu">Kurumdan gelen ödeme kasaya girmez (genelde bankaya gelir); yalnızca kurumun alacağını kapatır.</p>`);
        m.querySelector('[data-action=kapat]').onclick = () => UI.closeModal(m);
        m.querySelector('#os-t-form').onsubmit = UI.kilitli(async (e) => {
          e.preventDefault();
          const f = e.target;
          try {
            const yol = `/api/ozel-sigorta/kurumlar/${k.id}/tahsilat`;
            const govde = { tutar: Number(f.tutar.value), tarih: f.tarih.value, aciklama: f.aciklama.value, fazla_sor: true };
            try {
              await Api.post(yol, govde);
            } catch (err) {
              if (err.data?.kod !== 'alacak_asimi') throw err;
              const soru = WebDil.t('Girilen ödeme {tutar}, kurumun alacağı {alacak}. Ödeme alacaktan {fazla} fazla. Yine de kaydedilsin mi?', {
                tutar: UI.tl(err.data.tutar), alacak: UI.tl(err.data.alacak), fazla: UI.tl(err.data.fazla)
              });
              if (!(await UI.onay(soru, { onayMetni: 'Yine de kaydet', tehlikeli: true }))) return;
              await Api.post(yol, { ...govde, fazla_onay: true });
            }
            UI.closeModal(m);
            UI.toast('Ödeme kaydedildi', 'success');
            await yenile(k.id);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      };

      container.querySelector('#os-liste').onclick = UI.kilitli(async (e) => {
        const d = e.target.closest('[data-detay]');
        if (d) return detayGoster(Number(d.dataset.detay));
        const t = e.target.closest('[data-tahsilat]');
        if (t) return tahsilatAc(veri.kurumlar.find((k) => k.id === Number(t.dataset.tahsilat)));
        const g = e.target.closest('[data-duzenle]');
        if (g) return duzenleAc(Number(g.dataset.duzenle));
        const a = e.target.closest('[data-durum]');
        if (!a) return;
        const k = veri.kurumlar.find((x) => x.id === Number(a.dataset.durum));
        try {
          await Api.put(`/api/ozel-sigorta/kurumlar/${k.id}`, { aktif: !k.aktif });
          await yukle();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });

      container.querySelector('#os-form').addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const f = e.target;
        try {
          await Api.post('/api/ozel-sigorta/kurumlar', { ad: f.ad.value, vergi_no: f.vergi_no.value, odeme_vadesi_gun: f.odeme_vadesi_gun.value });
          f.reset();
          window.FormPanel?.kapat(f);
          UI.toast('Kurum eklendi', 'success');
          await yukle();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));

      await yukle();
    }
  };
  window.Views = window.Views || {};
  window.Views.ozelSigorta = view;
})();
