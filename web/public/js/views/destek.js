(function () {
  const DURUM_METNI = {
    guncel: ['Program güncel', 'ok'],
    yeni_surum_var: ['Yeni sürüm var. Yönetici üst menüdeki “Yeni sürüm” düğmesinden ya da Sistem Durumu > Güncelleme bölümünden “Şimdi güncelle” ile kurabilir; program önce yedek alır, dosyayı doğrular ve kendiliğinden yeniden açılır. Verileriniz korunur', 'warn'],
    kontrol_edilemedi: ['Güncelleme kontrol edilemedi', 'muted'],
    bilinmiyor: ['Güncelleme durumu bilinmiyor', 'muted']
  };

  // Sürüm notları CHANGELOG.md'den gelir (/api/sistem/yenilikler); en yeni sürüm "son teslim" kartıdır.
  function maddeHtml(m) {
    const alt = (m.alt || []).length
      ? `<ul style="margin:4px 0 0;padding-left:18px">${m.alt.map((a) => `<li>${UI.esc(a)}</li>`).join('')}</ul>`
      : '';
    return `<li>${UI.esc(m.baslik)}${alt}</li>`;
  }

  function surumOgesiHtml(g, baslikEtiketi) {
    return `
      <li style="padding:10px 12px;border:1px solid var(--border, rgba(128,128,128,0.25));border-radius:8px" data-surum="${UI.esc(g.surum)}">
        <article>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:6px">
            <${baslikEtiketi} style="margin:0;font-size:${baslikEtiketi === 'h4' ? '1em' : '0.96em'}">Sürüm ${UI.esc(g.surum)}</${baslikEtiketi}>
            <span class="badge ok">v${UI.esc(g.surum)}</span>
          </div>
          <ul style="margin:0;padding-left:18px;color:var(--text-muted)">${(g.maddeler || []).map(maddeHtml).join('')}</ul>
        </article>
      </li>`;
  }

  function guncellemelerIcerikHtml(liste) {
    const [sonTeslim, ...oncekiTeslimler] = Array.isArray(liste) ? liste : [];
    if (!sonTeslim) return '<p class="form-ipucu">Sürüm notu bulunamadı.</p>';
    const sonHtml = `<ol id="ds-son-teslim" style="list-style:none;padding:0;margin:12px 0 0;display:grid;gap:10px">${surumOgesiHtml(sonTeslim, 'h4')}</ol>`;
    const oncekiHtml = oncekiTeslimler.length
      ? `
        <details><summary id="ds-onceki-baslik" style="margin:14px 0 8px">Önceki sürümler (${oncekiTeslimler.length})</summary>
        <ol id="ds-onceki-teslimler" aria-labelledby="ds-onceki-baslik" style="list-style:none;padding:0;margin:0;display:grid;gap:10px">
          ${oncekiTeslimler.map((g) => surumOgesiHtml(g, 'h5')).join('')}
        </ol></details>`
      : '';
    return sonHtml + oncekiHtml;
  }

  function guncellemelerKartiHtml() {
    return `
      <section class="card" style="margin-top:16px" id="ds-guncellemeler" aria-labelledby="ds-guncellemeler-baslik">
        <h3 id="ds-guncellemeler-baslik" style="margin-top:0">Uygulama Güncellemeleri</h3>
        <p id="ds-calisan-commit" class="form-ipucu" hidden></p>
        <div id="ds-guncelleme-icerik"><span class="form-ipucu">Sürüm notları yükleniyor…</span></div>
      </section>`;
  }

  function kopyala(metin, alan) {
    // http ile yerel agdan acildiginda panoya yazma izni olmayabilir; o zaman metin secilip eski yontem denenir
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(metin);
    alan.focus();
    alan.select();
    return document.execCommand('copy') ? Promise.resolve() : Promise.reject(new Error('Kopyalanamadı'));
  }

  const view = {
    async render(container, ctx) {
      const yonetici = ['admin', 'eczaci'].includes(ctx.user.rol);
      container.innerHTML = `
        <div class="card">
          <h3 style="margin-top:0">Bir sorun mu var?</h3>
          <p class="form-ipucu">Ne yaparken ne olduğunu kısaca yazın, sonra <b>Raporu kopyala</b>'ya basın ve kopyalanan metni destek sohbetine yapıştırın. Rapor; program sürümünü, son hataları ve hangi sayfada olduğunuzu içerir. Şifre ve müşteri bilgisi eklenmez.</p>
          <label for="ds-anlat">Sorunu anlatın</label>
          <textarea id="ds-anlat" rows="4" placeholder="Örn. Satış ekranında karekod okutunca ‘…’ uyarısı çıktı, satış tamamlanmadı."></textarea>
          <div class="modal-actions"><button id="ds-kopyala">Raporu kopyala</button></div>
          <textarea id="ds-rapor" rows="12" readonly aria-label="${WebDil.t('Oluşturulan hata raporu')}" style="font-family:monospace;font-size:12px;margin-top:10px"></textarea>
        </div>
        ${guncellemelerKartiHtml()}
        <div class="card" style="margin-top:16px" id="ds-surum"><span class="form-ipucu">Sürüm bilgisi yükleniyor…</span></div>`;

      const [surum, yenilikler] = await Promise.all([
        Api.get('/api/sistem/surum').catch(() => ({})),
        Api.get('/api/sistem/yenilikler').catch(() => [])
      ]);
      const icerik = container.querySelector('#ds-guncelleme-icerik');
      if (icerik) icerik.innerHTML = guncellemelerIcerikHtml(yenilikler);

      const calisanCommit = container.querySelector('#ds-calisan-commit');
      if (surum.kisa && calisanCommit) {
        calisanCommit.textContent = `Çalışan commit: ${surum.kisa}`;
        calisanCommit.hidden = false;
      }
      const [rapor, guncelleme] = yonetici
        ? await Promise.all([Api.get('/api/sistem/hata-raporu').catch(() => null), Api.get('/api/sistem/guncelleme').catch(() => null)])
        : [null, null];

      const d = guncelleme && DURUM_METNI[guncelleme.durum];
      container.querySelector('#ds-surum').innerHTML = `
        <h3 style="margin-top:0">Program</h3>
        <table><tbody>
          <tr><td style="color:var(--text-muted);width:34%">Sürüm</td><td>${UI.esc(surum.surum || '-')}${surum.kisa ? ` <span class="badge muted">${UI.esc(surum.kisa)}</span>` : ''}</td></tr>
          <tr><td style="color:var(--text-muted)">Node.js</td><td>${UI.esc(surum.node || '-')} · ${UI.esc(surum.platform || '')}</td></tr>
          ${d ? `<tr><td style="color:var(--text-muted)">Güncelleme</td><td><span class="badge ${d[1]}">${UI.esc(d[0])}</span>${guncelleme.uzak && guncelleme.durum === 'yeni_surum_var'
            ? `<br><small class="form-ipucu">${guncelleme.uzak.etiket ? 'Yayın: ' + UI.esc(guncelleme.uzak.etiket)
              : 'Son değişiklik: ' + UI.esc(guncelleme.uzak.mesaj || '')}</small>`
            : guncelleme.aciklama ? `<br><small class="form-ipucu">${UI.esc(guncelleme.aciklama)}</small>` : ''}</td></tr>` : ''}
          ${rapor ? `<tr><td style="color:var(--text-muted)">Kayıtlı hata</td><td>${rapor.hatalar.length ? `son ${rapor.hatalar.length} kayıt rapora eklenir` : 'yok'}</td></tr>` : ''}
        </tbody></table>`;

      const raporOlustur = () => {
        const satirlar = [
          '=== ECZAM HATA RAPORU ===',
          `Zaman: ${new Date().toLocaleString('tr-TR')}`,
          `Sürüm: ${surum.surum || '-'} (${surum.kisa || 'commit yok'}) · Node ${surum.node || '-'} · ${surum.platform || ''}`,
          `Kullanıcı rolü: ${ctx.user.rol} · Tarayıcı: ${navigator.userAgent}`,
          guncelleme ? `Güncelleme: ${guncelleme.durum}${guncelleme.uzak ? ` (GitHub ${guncelleme.uzak.etiket || guncelleme.uzak.kisa})` : ''}` : null,
          '',
          '--- Kullanıcının anlattığı ---',
          container.querySelector('#ds-anlat').value.trim() || '(boş)',
          '',
          '--- Bu oturumdaki tarayıcı hataları ---',
          ...(window.EczamHatalar ? window.EczamHatalar.liste() : []).map((h) => `${h.zaman} ${h.sayfa} ${h.mesaj}${h.yigin ? ' @ ' + h.yigin : ''}`),
          '',
          '--- Sunucu hata günlüğü (son kayıtlar) ---',
          ...(rapor ? rapor.hatalar.map((h) => `${h.zaman} [${h.kaynak}] ${h.yol || h.sayfa || ''} ${h.mesaj}${h.yigin ? ' @ ' + h.yigin : ''}`) : ['(yalnızca eczacı/yönetici görür)'])
        ].filter((s) => s !== null);
        return satirlar.join('\n');
      };
      const alan = container.querySelector('#ds-rapor');
      alan.value = raporOlustur();
      container.querySelector('#ds-anlat').addEventListener('input', () => (alan.value = raporOlustur()));
      container.querySelector('#ds-kopyala').addEventListener('click', async () => {
        alan.value = raporOlustur();
        try {
          await kopyala(alan.value, alan);
          UI.toast('Rapor kopyalandı; destek sohbetine yapıştırın', 'success');
        } catch {
          alan.focus();
          alan.select();
          UI.toast('Otomatik kopyalanamadı; seçili metni Ctrl+C ile kopyalayın', 'error');
        }
      });
    }
  };

  Views.destek = view;
})();
