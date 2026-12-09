(function () {
  function yazmaYetkisiVar(ctx) {
    return ctx.user.rol === 'admin' || ctx.user.rol === 'eczaci';
  }

  function uyariTablosu(baslik, rows) {
    if (!rows.length) {
      return `<div class="card"><h3>${baslik}</h3><div class="empty-state">Uyarı bulunmuyor</div></div>`;
    }
    const satirlar = rows
      .map(
        (r) => `<tr>
          <td>${UI.esc(r.ad)}${r.parti_id ? ` <span class="badge muted">Parti ${UI.esc(r.parti_no || '#' + r.parti_id)}</span>` : ''}</td>
          <td class="num">${r.stok}</td>
          <td class="num">${r.kritik_stok}</td>
          <td>${r.skt ? UI.esc(UI.tarih(r.skt)) + (r.durum === 'sona_ermis' ? ' <span class="badge danger">Sona erdi</span>' : ' <span class="badge warn">Yaklaşıyor</span>') : '-'}</td>
        </tr>`
      )
      .join('');
    return `
      <div class="card">
        <h3>${baslik} (${rows.length})</h3>
        <table class="mobil-dar">
          <thead><tr><th>İlaç</th><th class="num">Stok</th><th class="num">Kritik Sınır</th><th>SKT</th></tr></thead>
          <tbody>${satirlar}</tbody>
        </table>
      </div>
    `;
  }

  const view = {
    async render(container, ctx) {
      const uyarilar = await Api.get('/api/ilaclar/uyarilar?limit=100');

      const formHtml = yazmaYetkisiVar(ctx)
        ? `
        <div class="card">
          <h3>Stok Hareketi Ekle</h3>
          <form id="stok-form">
            <div><label>Karekod Okut <span style="color:var(--text-muted);font-weight:400">(ürün, parti ve SKT otomatik dolar)</span></label><input id="stok-karekod" placeholder="Karekodu okutun ve Enter'a basın" /></div>
            <div class="form-grid">
              <div>
                <label>İlaç</label>
                ${window.UrunSecici.html({ name: 'ilac_id' })}
              </div>
              <div>
                <label>Hareket Tipi</label>
                <select name="tip">
                  <option value="giris">Giriş (stok ekle)</option>
                  <option value="cikis">Çıkış (stok düş)</option>
                </select>
              </div>
              <div><label>Adet</label><input name="adet" type="number" min="1" required /></div>
              <div><label>Açıklama</label><input name="aciklama" placeholder="örn. Tedarikçi sevkiyatı" /></div>
              <div class="giris-alani"><label>Parti / Lot No</label><input name="parti_no" placeholder="örn. LOT2026A" /></div>
              <div class="giris-alani"><label>Son Kullanma Tarihi</label><input name="skt" type="date" /></div>
            </div>
            <p class="form-ipucu giris-alani">Çıkışlarda stok, SKT'si en yakın partiden düşülür (FEFO).</p>
            <button type="submit">Kaydet</button>
          </form>
        </div>
      `
        : '';

      container.innerHTML = `
        ${formHtml}
        <div id="stok-uyarilar">
        ${uyariTablosu('Kritik Stok Uyarıları', uyarilar.kritik_stok)}
        ${uyariTablosu('Son Kullanma Tarihi Uyarıları', uyarilar.skt_yaklasan)}</div>
      `;

      let offset = 0;
      container.insertAdjacentHTML('beforeend', '<button type="button" class="secondary" id="stok-devam">Sonraki uyarılar</button> <button type="button" class="secondary" id="stok-once">Önceki uyarılar</button>');
      const ileri = container.querySelector('#stok-devam');
      const geri = container.querySelector('#stok-once');
      const dugmeler = (veri) => {
        ileri.disabled = veri.kritik_stok.length < 100 && veri.skt_yaklasan.length < 100;
        geri.disabled = offset === 0;
      };
      dugmeler(uyarilar);
      const sayfa = async (adim) => {
        ileri.disabled = geri.disabled = true;
        try {
          const sonraki = Math.max(0, offset + adim);
          const veri = await Api.get('/api/ilaclar/uyarilar?limit=100&offset=' + sonraki);
          container.querySelector('#stok-uyarilar').innerHTML = uyariTablosu('Kritik Stok Uyarıları', veri.kritik_stok) +
            uyariTablosu('Son Kullanma Tarihi Uyarıları', veri.skt_yaklasan);
          offset = sonraki;
          dugmeler(veri);
        } catch (err) {
          UI.toast(err.message, 'error');
          dugmeler(uyarilar);
        }
      };
      ileri.onclick = () => sayfa(100);
      geri.onclick = () => sayfa(-100);
      window.UrunSecici.kur(container);
      if (yazmaYetkisiVar(ctx)) {
        const stokForm = document.getElementById('stok-form');
        const girisAlanlariniGuncelle = () => {
          const giris = stokForm.querySelector('[name="tip"]').value === 'giris';
          stokForm.querySelectorAll('.giris-alani').forEach((el) => {
            el.hidden = !giris;
          });
        };
        stokForm.querySelector('[name="tip"]').addEventListener('change', girisAlanlariniGuncelle);
        girisAlanlariniGuncelle();

        document.getElementById('stok-karekod').addEventListener('keydown', async (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const metin = e.target.value;
          if (!metin.trim()) return;
          try {
            const sonuc = await UI.karekodSorgula(metin);
            if (!sonuc.ilac) {
              UI.toast(`Karekoddaki ürün kayıtlı değil (barkod ${sonuc.karekod.barkod})`, 'error');
              return;
            }
            window.UrunSecici.bagla(stokForm.querySelector('[data-urun-secici]')).sec(sonuc.ilac);
            stokForm.querySelector('[name="tip"]').value = 'giris';
            girisAlanlariniGuncelle();
            stokForm.querySelector('[name="parti_no"]').value = sonuc.karekod.parti_no || '';
            stokForm.querySelector('[name="skt"]').value = sonuc.karekod.skt || '';
            const adet = stokForm.querySelector('[name="adet"]');
            if (!adet.value) adet.value = '1';
            e.target.value = '';
            UI.toast(`${sonuc.ilac.ad} seçildi${sonuc.skt_gecmis ? ' — DİKKAT: SKT geçmiş!' : ''}`, sonuc.skt_gecmis ? 'error' : 'success');
            adet.focus();
            adet.select();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });

        stokForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          try {
            await Api.post(`/api/ilaclar/${fd.get('ilac_id')}/stok`, {
              tip: fd.get('tip'),
              adet: Number(fd.get('adet')),
              aciklama: fd.get('aciklama') || null,
              parti_no: fd.get('tip') === 'giris' ? fd.get('parti_no') || null : undefined,
              skt: fd.get('tip') === 'giris' ? fd.get('skt') || null : undefined
            });
            UI.toast('Stok hareketi kaydedildi', 'success');
            view.render(container, ctx);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      }
    }
  };

  Views.stok = view;
})();
