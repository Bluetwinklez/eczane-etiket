(function () {
  const DURUM_METNI = {
    guncel: ['Program güncel', 'ok'],
    yeni_surum_var: ['Yeni sürüm var: “Eczam Güncelle” kısayolunu açın (masaüstünde ya da Başlat menüsünde)', 'warn'],
    kontrol_edilemedi: ['Güncelleme kontrol edilemedi', 'muted'],
    bilinmiyor: ['Güncelleme durumu bilinmiyor', 'muted']
  };

  // Yeni teslim notunu en üste ekleyin ve arşive taşınan kayda dağıtılan commit'i yazın.
  const UYGULAMA_GUNCELLEMELERI = [
    {
      surum: '1.14.45',
      tarih: '2026-12-13',
      baslik: 'OCR’da alt satıra düşen parti ve SKT',
      ozet: 'Fatura kaleminin hemen altında ayrı satıra düşen etiketli parti ve son kullanma tarihi bilgisi kaleme bağlanıyor.'
    },
    {
      surum: '1.14.45',
      tarih: '2026-12-13',
      teslim: '#359',
      commit: '16e29e2',
      baslik: 'OCR’da ay/yıl biçimli son kullanma tarihi',
      ozet: 'Faturada yalnızca ay ve yıl olarak yazılan son kullanma tarihleri okunup kaleme işleniyor.'
    },
    {
      surum: '1.14.45',
      tarih: '2026-12-13',
      teslim: '#357',
      commit: 'c689324',
      baslik: 'OCR’da alt satıra düşen VKN',
      ozet: 'Etiketinin alt satırına kayan vergi kimlik numarası (VKN) fatura bilgisinden okunabiliyor.'
    },
    {
      surum: '1.14.45',
      tarih: '2026-12-13',
      teslim: '#356',
      commit: 'a6f3a00',
      baslik: 'OCR’da alt satıra düşen fatura no ve tarih',
      ozet: 'Etiketlerinin hemen altında ayrı satıra düşen fatura numarası ve fatura tarihi otomatik tanınıyor.'
    },
    {
      surum: '1.14.45',
      tarih: '2026-12-13',
      teslim: '#355',
      commit: '0f206a7',
      baslik: 'OCR’da alt satıra düşen fatura toplamları',
      ozet: 'Başlığının alt satırına düşen ara toplam, KDV ve genel toplam tutarları okunabiliyor.'
    },
    {
      surum: '1.14.45',
      tarih: '2026-12-13',
      teslim: '#354',
      commit: '3d4d410',
      baslik: 'Barkodsuz OCR satırlarında sondaki yüzdeler',
      ozet: 'Barkod bulunmayan fatura kalemi satırlarının sonundaki iskonto ve KDV yüzdeleri ayrıştırılıyor.'
    },
    {
      surum: '1.14.45',
      tarih: '2026-12-13',
      teslim: '#353',
      commit: '701b236',
      baslik: 'OCR fatura satırlarında sondaki yüzdeler',
      ozet: 'Fatura kalemi satırlarının sonunda yer alan iskonto ve KDV yüzdeleri doğru alanlara aktarılıyor.'
    },
    {
      surum: '1.14.45',
      tarih: '2026-12-13',
      teslim: '#352',
      commit: '923ef75',
      baslik: 'Mobil fatura düzenleme ve onay sırası',
      ozet: 'Mobilde bir fatura kalemi düzenlenirken veya kaydedilirken onay bekler. Onay sürerken kalemler düzenlemeye kapanır.'
    },
    {
      surum: '1.14.45',
      tarih: '2026-12-13',
      teslim: '#351',
      commit: '336d136',
      baslik: 'Mobilde fatura onayı',
      ozet: 'Faturayı, gerekli kontrolleri tamamlayarak doğrudan Kalemleri incele penceresinden onaylayabilirsiniz.'
    },
    {
      surum: '1.14.45',
      tarih: '2026-12-12',
      teslim: '#350',
      commit: '3efaebd',
      baslik: 'Mobilde fatura kalemi düzenleme',
      ozet: 'Ürün adı, barkod, miktar, fiyat ve KDV bilgileri mobil fatura kalemi kartından düzenlenebiliyor.'
    },
    {
      surum: '1.14.45',
      tarih: '2026-12-12',
      teslim: '#349',
      commit: '5bef0f9',
      baslik: 'Destek ekranında Uygulama Güncellemeleri kartı',
      ozet: 'Bu ekranda sürüm geçmişini okuyabilirsiniz. Fatura kalemleri yalnızca ürün, birim, fiyat, iskonto, KDV ve varsa parti/SKT bilgileri uyumlu olduğunda birleştirilir.'
    },
    {
      surum: '1.14.45',
      tarih: '2026-12-12',
      teslim: '#347–#348',
      commit: '8281d46',
      baslik: 'Kalem gezintisi ve satır bölme/birleştirme',
      ozet: 'Enter ile kalem gezintisi ve satır bölme/birleştirme akışları eklendi.'
    },
    {
      surum: '1.14.45',
      tarih: '2026-12-12',
      teslim: '#340–#346',
      commit: '823dd91',
      baslik: 'Mobil taslak önizleme, web koruma ve OCR/baskı iyileştirmeleri',
      ozet: 'Mobil taslak önizleme, web çift yükleme/kayıt koruması, OCR kısa tarihler ve masaüstü taslak/baskı iyileştirmeleri teslim edildi.'
    }
  ];

  function guncellemeOgesiHtml(g, index, baslikEtiketi) {
    const baslik = `<${baslikEtiketi} style="margin:0;font-size:${baslikEtiketi === 'h4' ? '1em' : '0.96em'}">${UI.esc(g.baslik)}</${baslikEtiketi}>`;
    return `
      <li style="padding:10px 12px;border:1px solid var(--border, rgba(128,128,128,0.25));border-radius:8px" data-guncelleme-index="${index}">
        <article>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:6px">
            ${baslik}
            <span class="badge ok">v${UI.esc(g.surum)}</span>
            <time datetime="${UI.esc(g.tarih)}" class="badge muted">${UI.esc(g.tarih)}</time>
            ${g.teslim ? `<span class="badge muted">${UI.esc(g.teslim)}</span>` : ''}
            ${g.commit ? `<span class="badge muted" data-commit="${UI.esc(g.commit)}">${UI.esc(g.commit)}</span>` : ''}
          </div>
          <p style="margin:0;color:var(--text-muted)">${UI.esc(g.ozet)}</p>
        </article>
      </li>`;
  }

  function guncellemelerKartiHtml() {
    const [sonTeslim, ...oncekiTeslimler] = UYGULAMA_GUNCELLEMELERI;
    const sonHtml = sonTeslim
      ? `<ol id="ds-son-teslim" style="list-style:none;padding:0;margin:12px 0 0;display:grid;gap:10px">${guncellemeOgesiHtml(sonTeslim, 0, 'h4')}</ol>`
      : '';
    const oncekiHtml = oncekiTeslimler.length
      ? `
        <h4 id="ds-onceki-baslik" style="margin:14px 0 8px;font-size:0.95em;color:var(--text-muted)">Önceki teslimler</h4>
        <ol id="ds-onceki-teslimler" aria-labelledby="ds-onceki-baslik" style="list-style:none;padding:0;margin:0;display:grid;gap:10px">
          ${oncekiTeslimler.map((g, i) => guncellemeOgesiHtml(g, i + 1, 'h5')).join('')}
        </ol>`
      : '';
    return `
      <section class="card" style="margin-top:16px" id="ds-guncellemeler" aria-labelledby="ds-guncellemeler-baslik">
        <h3 id="ds-guncellemeler-baslik" style="margin-top:0">Uygulama Güncellemeleri</h3>
        <p id="ds-calisan-commit" class="form-ipucu" hidden></p>
        ${sonHtml}
        ${oncekiHtml}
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

      const surum = await Api.get('/api/sistem/surum').catch(() => ({}));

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
