/* global SayfaIsleri */
(function () {
  function yazmaYetkisiVar(ctx) {
    return ctx.user.rol === 'admin' || ctx.user.rol === 'eczaci';
  }

  function uyariTablosu(baslik, rows, toplam) {
    if (!rows.length) {
      return '';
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
        <h3>${baslik} (${rows.length} / ${toplam})</h3>
        <table class="mobil-dar">
          <thead><tr><th>İlaç</th><th class="num">Stok</th><th class="num">Kritik Sınır</th><th>SKT</th></tr></thead>
          <tbody>${satirlar}</tbody>
        </table>
      </div>
    `;
  }

  const view = {
    async render(container, ctx) {
      const formHtml = yazmaYetkisiVar(ctx)
        ? `
        <section class="form-panel" id="stok-panel" data-baslik="Yeni stok hareketi" hidden>
          <form id="stok-form">
            <div><label for="stok-karekod">Karekod Okut <span style="color:var(--text-muted);font-weight:400">(ürün, parti ve SKT otomatik dolar)</span></label><input id="stok-karekod" placeholder="Karekodu okutun ve Enter'a basın" /></div>
            <div class="form-grid">
              <div class="span-full">
                <label>İlaç</label>
                ${window.UrunSecici.html({ name: 'ilac_id' })}
              </div>
              <div>
                <label for="stok-tip">Hareket Tipi</label>
                <select id="stok-tip" name="tip">
                  <option value="giris">Giriş (stok ekle)</option>
                  <option value="cikis">Çıkış (stok düş)</option>
                </select>
              </div>
              <div><label for="stok-adet">Adet</label><input id="stok-adet" name="adet" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" required /></div>
              <div class="span-full"><label for="stok-aciklama">Açıklama</label><input id="stok-aciklama" name="aciklama" placeholder="örn. Tedarikçi sevkiyatı" /></div>
              <div class="giris-alani"><label for="stok-parti">Parti / Lot No</label><input id="stok-parti" name="parti_no" placeholder="örn. LOT2026A" /></div>
              <div class="giris-alani"><label for="stok-skt">Son Kullanma Tarihi</label><input id="stok-skt" name="skt" type="date" /></div>
            </div>
            <p class="form-ipucu giris-alani">Çıkışlarda stok, SKT'si en yakın partiden düşülür (FEFO).</p>
            <div class="form-actions"><button type="submit">Kaydet</button></div>
          </form>
        </section>
      `
        : '';

      container.innerHTML = `
        ${formHtml ? `<div class="sayfa-ustu-eylem"><button type="button" data-form-ac="stok-panel">Yeni stok hareketi</button></div>` : ''}
        <div class="toolbar">
          <input type="search" id="stok-ara" aria-label="Stok uyarılarında ara" placeholder="Ürün veya barkod ara">
          <select id="stok-sirala" aria-label="Uyarı sıralaması">
            <option value="">Varsayılan sıralama</option><option value="ad">Ad (A–Z)</option>
            <option value="ad_ters">Ad (Z–A)</option><option value="stok">Stok (azdan çoğa)</option>
            <option value="stok_ters">Stok (çoktan aza)</option>
          </select>
        </div>
        <div id="stok-uyarilar"></div>
        <button type="button" class="secondary" id="stok-devam" disabled>Daha fazla göster</button>
        ${formHtml}
      `;

      const ustMenu = SayfaIsleri.ustEylem?.(container) || container;
      const yeni = ustMenu.querySelector('[data-form-ac="stok-panel"]');
      const panel = container.querySelector('#stok-panel');
      if (panel) {
        panel.addEventListener('form-panel:acildi', () => yeni?.classList.add('secondary'));
        panel.addEventListener('form-panel:kapandi', () => yeni?.classList.remove('secondary'));
      }
      let offset = 0;
      let surum = '';
      let istek = 0;
      let uyarilar;
      let zaman;
      const ara = container.querySelector('#stok-ara');
      const sirala = container.querySelector('#stok-sirala');
      const ileri = container.querySelector('#stok-devam');
      const sayfa = async (devam = false) => {
        clearTimeout(zaman);
        const no = ++istek;
        const oncekiDurum = ileri.disabled;
        ileri.disabled = true;
        try {
          const baslangic = devam ? offset : 0;
          const params = new URLSearchParams({ limit: 100, offset: baslangic, surum: devam ? surum : '', q: ara.value, sirala: sirala.value });
          const veri = await Api.get('/api/ilaclar/uyarilar?' + params);
          if (no !== istek || !ileri.isConnected) return;
          devam = devam && !veri.yenilendi;
          surum = veri.surum;
          uyarilar = devam ? {
            kritik_stok: uyarilar.kritik_stok.concat(veri.kritik_stok),
            skt_yaklasan: uyarilar.skt_yaklasan.concat(veri.skt_yaklasan)
          } : veri;
          const { toplam } = veri;
          container.querySelector('#stok-uyarilar').innerHTML = uyariTablosu('Kritik Stok Uyarıları', uyarilar.kritik_stok, toplam.kritik_stok) +
            uyariTablosu('Son Kullanma Tarihi Uyarıları', uyarilar.skt_yaklasan, toplam.skt_yaklasan) || '<p class="empty-state">Uyarı bulunmuyor</p>';
          offset = (devam ? baslangic : 0) + 100;
          ileri.disabled = offset >= Math.max(toplam.kritik_stok, toplam.skt_yaklasan);
          ileri.hidden = !toplam.kritik_stok && !toplam.skt_yaklasan;
        } catch (err) {
          if (no !== istek || !ileri.isConnected) return;
          UI.toast(err.message, 'error');
          if (devam) ileri.disabled = oncekiDurum;
        }
      };
      ileri.onclick = () => sayfa(true);
      sirala.onchange = () => sayfa();
      ara.oninput = () => {
        istek++;
        ileri.disabled = true;
        clearTimeout(zaman);
        zaman = setTimeout(sayfa, 250);
      };
      const ilkSayfa = sayfa();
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

        stokForm.addEventListener('submit', UI.kilitli(async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          try {
            if (!(await UI.stokHareketi(fd.get('ilac_id'), {
              tip: fd.get('tip'),
              adet: Number(fd.get('adet')),
              aciklama: fd.get('aciklama') || null,
              parti_no: fd.get('tip') === 'giris' ? fd.get('parti_no') || null : undefined,
              skt: fd.get('tip') === 'giris' ? fd.get('skt') || null : undefined
            }))) return;
            UI.toast('Stok hareketi kaydedildi', 'success');
            window.FormPanel?.kapat(stokForm);
            view.render(container, ctx);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
      }
      await ilkSayfa;
    }
  };

  Views.stok = view;
})();
