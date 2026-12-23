/* global SayfaIsleri */
(function () {
  let liste = [];
  let kategoriler = [];

  const DURUM_ROZETI = {
    aktif: '<span class="badge ok">Aktif</span>',
    planlandi: '<span class="badge warn">Planlandı</span>',
    sona_erdi: '<span class="badge muted">Sona erdi</span>',
    pasif: '<span class="badge muted">Pasif</span>'
  };

  function yazmaYetkisiVar(ctx) {
    return ctx.user.rol === 'admin' || ctx.user.rol === 'eczaci';
  }

  function kuralMetni(k) {
    return k.tip === 'yuzde' ? `%${k.indirim_yuzdesi} indirim` : `${k.al_adet} al ${k.ode_adet} öde`;
  }

  function tarihAraligi(k) {
    if (!k.baslangic && !k.bitis) return 'Süresiz';
    return `${UI.tarih(k.baslangic)} → ${UI.tarih(k.bitis)}`;
  }

  function hedefDegerAlani(hedefTip, deger) {
    if (hedefTip === 'tumu') return '<p class="form-ipucu">Tüm reçetesiz ürünlere uygulanır.</p>';
    if (hedefTip === 'urun') {
      return `<label>Ürün</label>${window.UrunSecici.html({ name: 'hedef_deger', filtre: 'recetesiz' })}`;
    }
    if (hedefTip === 'urun_tipi') {
      return `<label>Ürün Tipi</label><select name="hedef_deger">
        ${Object.entries(UI.URUN_TIPLERI)
          .map(([v, l]) => `<option value="${v}" ${deger === v ? 'selected' : ''}>${l}</option>`)
          .join('')}
      </select>`;
    }
    return `<label>Kategori</label><input name="hedef_deger" list="kampanya-kategoriler" required value="${UI.esc(deger || '')}" />
      <datalist id="kampanya-kategoriler">${kategoriler.map((k) => `<option value="${UI.esc(k)}">`).join('')}</datalist>`;
  }

  function formHtml(k) {
    const x = k || { tip: 'yuzde', hedef_tip: 'urun_tipi', hedef_deger: 'dermokozmetik', aktif: 1 };
    return `
      <h3>${k ? 'Kampanya Düzenle' : 'Yeni Kampanya'}</h3>
      <form id="kampanya-form">
        <div><label>Kampanya Adı</label><input name="ad" required value="${UI.esc(x.ad || '')}" placeholder="örn. Dermokozmetik %15" /></div>
        <div class="form-grid">
          <div>
            <label>Kampanya Tipi</label>
            <select name="tip">
              <option value="yuzde" ${x.tip === 'yuzde' ? 'selected' : ''}>Yüzde indirim</option>
              <option value="x_al_y_ode" ${x.tip === 'x_al_y_ode' ? 'selected' : ''}>X al Y öde</option>
            </select>
          </div>
          <div class="tip-yuzde"><label>İndirim (%)</label><input name="indirim_yuzdesi" type="text" inputmode="decimal" data-sayi-alan="1" min="1" max="90" step="0.5" value="${x.indirim_yuzdesi ?? 10}" /></div>
          <div class="tip-xy"><label>Al (adet)</label><input name="al_adet" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="2" max="20" value="${x.al_adet ?? 3}" /></div>
          <div class="tip-xy"><label>Öde (adet)</label><input name="ode_adet" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" max="19" value="${x.ode_adet ?? 2}" /></div>
          <div>
            <label>Hedef</label>
            <select name="hedef_tip">
              <option value="urun_tipi" ${x.hedef_tip === 'urun_tipi' ? 'selected' : ''}>Ürün tipi</option>
              <option value="kategori" ${x.hedef_tip === 'kategori' ? 'selected' : ''}>Kategori</option>
              <option value="urun" ${x.hedef_tip === 'urun' ? 'selected' : ''}>Tek ürün</option>
              <option value="tumu" ${x.hedef_tip === 'tumu' ? 'selected' : ''}>Tüm reçetesiz ürünler</option>
            </select>
          </div>
          <div id="hedef-deger-alani">${hedefDegerAlani(x.hedef_tip, x.hedef_deger)}</div>
          <div><label>Başlangıç</label><input name="baslangic" type="date" value="${x.baslangic || ''}" /></div>
          <div><label>Bitiş</label><input name="bitis" type="date" value="${x.bitis || ''}" /></div>
        </div>
        <div><label><input type="checkbox" name="aktif" style="width:auto" ${x.aktif ? 'checked' : ''} /> Aktif</label></div>
        <p class="form-ipucu">Reçeteli ilaçlara kampanya uygulanmaz. Bir üründe birden fazla kampanya geçerliyse en yüksek indirim seçilir.</p>
        <div class="modal-actions">
          <button type="button" class="secondary" data-action="kapat">Vazgeç</button>
          <button type="submit">Kaydet</button>
        </div>
      </form>
    `;
  }

  function formuBagla(modal, kampanya, onKaydedildi) {
    const form = modal.querySelector('#kampanya-form');
    window.UrunSecici.kur(form);
    if (kampanya?.hedef_tip === 'urun') {
      window.UrunSecici.bagla(form.querySelector('[data-urun-secici]')).sec({
        id: Number(kampanya.hedef_deger), ad: kampanya.hedef_urun_adi || kampanya.hedef_adi
      });
    }
    const tipAlanlariniGuncelle = () => {
      const yuzde = form.tip.value === 'yuzde';
      form.querySelectorAll('.tip-yuzde').forEach((el) => (el.hidden = !yuzde));
      form.querySelectorAll('.tip-xy').forEach((el) => (el.hidden = yuzde));
    };
    form.tip.addEventListener('change', tipAlanlariniGuncelle);
    tipAlanlariniGuncelle();
    form.hedef_tip.addEventListener('change', () => {
      modal.querySelector('#hedef-deger-alani').innerHTML = hedefDegerAlani(form.hedef_tip.value, '');
      window.UrunSecici.kur(form);
    });

    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    form.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const veri = {
        ad: fd.get('ad'),
        tip: fd.get('tip'),
        hedef_tip: fd.get('hedef_tip'),
        hedef_deger: fd.get('hedef_deger'),
        indirim_yuzdesi: Number(fd.get('indirim_yuzdesi')),
        al_adet: Number(fd.get('al_adet')),
        ode_adet: Number(fd.get('ode_adet')),
        baslangic: fd.get('baslangic') || null,
        bitis: fd.get('bitis') || null,
        aktif: form.aktif.checked
      };
      try {
        if (kampanya) {
          await Api.put(`/api/kampanyalar/${kampanya.id}`, veri);
          UI.toast('Kampanya güncellendi', 'success');
        } else {
          await Api.post('/api/kampanyalar', veri);
          UI.toast('Kampanya oluşturuldu', 'success');
        }
        UI.closeModal(modal);
        onKaydedildi();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  const view = {
    async render(container, ctx) {
      const yazabilir = yazmaYetkisiVar(ctx);
      container.innerHTML = `
        <div class="toolbar">
          <p class="form-ipucu" style="margin:0">Aktif kampanyalar POS ekranında sepete otomatik uygulanır.</p>
          ${yazabilir ? '<div class="sayfa-ustu-eylem"><button id="yeni-kampanya-btn">Yeni kampanya</button></div>' : ''}
        </div>
        <div class="stat-row" id="kampanya-ozet"></div>
        ${yazabilir ? '<div class="card" id="skt-oneri-kart"></div>' : ''}
        <div class="card">
          <table>
            <thead><tr><th>Kampanya</th><th>Kural</th><th>Hedef</th><th>Tarih</th><th>Durum</th><th class="num">Kullanım</th><th class="num">Verilen İndirim</th><th></th></tr></thead>
            <tbody id="kampanya-tbody"></tbody>
          </table>
        </div>
      `;

      const yenile = async () => {
        [liste, kategoriler] = await Promise.all([Api.get('/api/kampanyalar'), Api.get('/api/ilaclar/filtreler')]);
        const aktifSayi = liste.filter((k) => k.durum === 'aktif').length;
        const toplamIndirim = liste.reduce((t, k) => t + k.toplam_indirim, 0);
        document.getElementById('kampanya-ozet').innerHTML = `
          <div class="stat-tile c-mint"><div class="label">Aktif Kampanya</div><div class="value">${aktifSayi}</div></div>
          <div class="stat-tile c-lilac"><div class="label">Planlanan</div><div class="value">${liste.filter((k) => k.durum === 'planlandi').length}</div></div>
          <div class="stat-tile c-rose"><div class="label">Toplam Verilen İndirim</div><div class="value">${UI.tl(toplamIndirim)}</div></div>
        `;
        document.getElementById('kampanya-tbody').innerHTML = liste.length
          ? liste
              .map(
                (k) => `<tr>
                  <td>${UI.esc(k.ad)}</td>
                  <td>${kuralMetni(k)}</td>
                  <td>${UI.esc(k.hedef_adi)}</td>
                  <td>${tarihAraligi(k)}</td>
                  <td>${DURUM_ROZETI[k.durum] || k.durum}</td>
                  <td class="num">${k.kullanim_sayisi}</td>
                  <td class="num">${UI.tl(k.toplam_indirim)}</td>
                  <td class="actions-col">${
                    yazabilir
                      ? `${k.skt_tarihi
                          ? (k.durum === 'aktif' ? `<a class="dugme secondary" href="/?skt-etiketi=${k.id}#etiketler">Raf etiketi</a>` : '')
                          : `<button class="secondary" data-action="duzenle" data-id="${k.id}">Düzenle</button>`}
                         <button class="danger" data-action="sil" data-id="${k.id}">Sil</button>`
                      : ''
                  }</td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="8" class="empty-state">Henüz kampanya yok</td></tr>';
      };

      if (yazabilir) {
        const ustMenu = SayfaIsleri.ustEylem?.(container) || container;
        ustMenu.querySelector('#yeni-kampanya-btn').addEventListener('click', () => {
          const modal = UI.openModal(formHtml(null));
          formuBagla(modal, null, yenile);
        });
      }

      container.addEventListener('click', UI.kilitli(async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const kampanya = liste.find((k) => k.id === Number(btn.dataset.id));
        if (!kampanya) return;
        if (btn.dataset.action === 'duzenle') {
          const modal = UI.openModal(formHtml(kampanya));
          formuBagla(modal, kampanya, yenile);
        } else if (btn.dataset.action === 'sil') {
          if (!(await UI.confirmSil(`"${kampanya.ad}" kampanyası silinsin mi?`))) return;
          try {
            await Api.del(`/api/kampanyalar/${kampanya.id}`);
            UI.toast('Kampanya silindi', 'success');
            yenile();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }
      }));

      // SKT'si yaklasan urunler icin tek tikla indirim kampanyasi
      const onerileriYukle = async (offset = 0) => {
        const kart = document.getElementById('skt-oneri-kart');
        if (!kart) return;
        const limit = 100;
        const { satirlar: liste, devam } = await Api.get(`/api/kampanyalar/skt-onerileri?limit=${limit}&offset=${offset}`);
        kart.innerHTML = `
          <h3>⏳ Miadı Yaklaşan Ürünler İçin İndirim Önerisi</h3>
          ${
            liste.length
              ? `<table><thead><tr><th>Ürün</th><th>SKT</th><th class="num">Kalan</th><th class="num">Stok</th><th class="num">Önerilen</th><th></th></tr></thead><tbody>
                  ${liste
                    .map(
                      (o) => `<tr><td>${UI.esc(o.ad)}</td><td>${UI.tarih(o.skt)}</td><td class="num">${o.kalan_gun} gün</td><td class="num">${o.miktar}</td>
                        <td class="num"><input type="text" inputmode="decimal" role="spinbutton" data-sayi-alan="1" class="skt-yuzde" data-ilac="${o.ilac_id}" min="1" max="90" value="${o.onerilen_yuzde}" style="width:70px" /> %</td>
                        <td class="actions-col"><button type="button" data-skt-kampanya="${o.ilac_id}">Kampanya Oluştur</button></td></tr>`
                    )
                    .join('')}</tbody></table>
                 <p class="form-ipucu">İndirim, gösterilen SKT’li partilerde ve bu şubede geçerlidir. SKT’den 7 gün önce veya parti stoğu bitince sona erer.</p>`
              : '<p class="form-ipucu" style="margin:0">Kampanyaya uygun, SKT’sine 7–60 gün kalmış reçetesiz ürün yok.</p>'
          }
          ${offset || devam ? `<div class="toolbar">
            <button type="button" data-skt-sayfa="${offset - limit}" ${offset ? '' : 'disabled'}>Önceki</button>
            <button type="button" data-skt-sayfa="${offset + limit}" ${devam ? '' : 'disabled'}>Sonraki</button>
          </div>` : ''}`;
        kart.querySelectorAll('[data-skt-sayfa]').forEach(btn => {
          btn.addEventListener('click', () => onerileriYukle(Number(btn.dataset.sktSayfa)).catch(err => UI.toast(err.message, 'error')));
        });
        kart.querySelectorAll('[data-skt-kampanya]').forEach((b) =>
          b.addEventListener('click', UI.kilitli(async () => {
            if (SayiAlani.engel(b.closest('tr'))) return;
            const o = liste.find((x) => x.ilac_id === Number(b.dataset.sktKampanya));
            const yuzde = Number(kart.querySelector(`.skt-yuzde[data-ilac="${o.ilac_id}"]`).value);
            try {
              b.disabled = true;
              const kampanya = await Api.post('/api/kampanyalar/skt', {
                ilac_id: o.ilac_id, indirim_yuzdesi: yuzde, skt: o.skt
              });
              const modal = UI.openModal(`<h3>Kampanya oluşturuldu</h3>
                <a class="dugme" href="/?skt-etiketi=${kampanya.id}#etiketler">Raf etiketini önizle</a>`);
              modal.querySelector('a').focus();
              await Promise.all([yenile(), onerileriYukle()]);
            } catch (err) {
              b.disabled = false;
              UI.toast(err.message, 'error');
            }
          }))
        );
      };

      await Promise.all([yenile(), onerileriYukle().catch(() => {})]);
    }
  };

  Views.kampanyalar = view;
})();
