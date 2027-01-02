/* global SayfaIsleri */
(function () {

  const DURUM = {
    acik: '<span class="badge warn">Açık</span>',
    tamamlandi: '<span class="badge ok">Tamamlandı</span>',
    iptal: '<span class="badge muted">İptal</span>'
  };

  function farkHucre(u) {
    if (u.fark == null) return '<span class="badge muted">Sayılmadı</span>';
    // Urun sayildiktan sonra satis ya da giris olduysa fark buna gore duzeltilmistir; kullaniciya gosterilir
    const sonra = u.sonraki ? ` <small class="muted" title="Bu ürün sayıldıktan sonraki satış ve girişler farka dahil edildi">sayımdan sonra ${u.sonraki > 0 ? '+' : ''}${Number(u.sonraki)}</small>` : '';
    if (u.fark === 0) return '<span class="badge ok">Eşit</span>' + sonra;
    return `<span class="badge ${u.fark > 0 ? 'warn' : 'danger'}">${u.fark > 0 ? '+' : ''}${u.fark}</span>` + sonra;
  }

  function kapsamMetni(kapsam) {
    if (!kapsam) return 'Tüm ürünler';
    if (kapsam.kategori) return `Kategori: ${UI.esc(kapsam.kategori)}`;
    if (kapsam.urun_tipi) return UI.esc(UI.URUN_TIPLERI[kapsam.urun_tipi] || kapsam.urun_tipi);
    return 'Tüm ürünler';
  }

  // Telefonla karekod raf sayımı: bölümler canlı izlenir, sonuç sistem stoğuyla karşılaştırılır,
  // satıra tıklanınca okunan seri/SKT/parti görünür ve adet gerekçeyle düzeltilir.
  const RAF_SEKMELERI = [
    ['tumu', 'Sayılan'],
    ['esit', 'Eşit'],
    ['eksik', 'Eksik'],
    ['fazla', 'Fazla'],
    ['sistemde_yok', 'Sistemde yok'],
    ['sayilmayan', 'Hiç sayılmayan'],
    ['yeniden_sayim', 'Yeniden sayım']
  ];
  const KONTROL_DURUMU_ROZETI = {
    normal: '<span class="badge ok">✓ Normal</span>',
    yeniden_sayim: '<span class="badge warn">↻ Yeniden sayım</span>',
    kontrol_bekliyor: '<span class="badge danger">! Kontrol bekliyor</span>',
    ikinci_sayim_acik: '<span class="badge warn">◷ 2. sayım açık</span>',
    ikinci_sayim_tamam: '<span class="badge warn">⇄ 2. sayım incele</span>',
    ikinci_sayim_onayli: '<span class="badge ok">✓ 2. sayım onaylı</span>',
    sayilmadi: '<span class="badge muted">○ Sayılmadı</span>'
  };
  const IKINCI_UYUM_ROZETI = {
    bekliyor: '<span class="badge muted">◷ Bekliyor</span>',
    ikisi_de_esit: '<span class="badge ok">✓ 1. ve 2. eşit (sistemle uyumlu)</span>',
    sistemle_esit: '<span class="badge ok">✓ 2. sayım sistemle eşit</span>',
    birinci_ile_esit: '<span class="badge warn">═ 1. sayımla eşit (fark doğrulandı)</span>',
    farkli: '<span class="badge danger">! 1. ve 2. sayım farklı</span>'
  };
  const SKT_FARK_ANAHTAR = 'eczam:sayim-skt-fark-analiz';
  function sktFarkAcikMi() {
    try { return localStorage.getItem(SKT_FARK_ANAHTAR) !== '0'; } catch { return true; }
  }
  function sktFarkAyarla(acik) {
    try { localStorage.setItem(SKT_FARK_ANAHTAR, acik ? '1' : '0'); } catch { /* Depolama kapalı olabilir. */ }
  }
  function sktSinifRozeti(sinif, etiket) {
    if (sinif === 'gecmis') return `<span class="badge danger">✕ ${UI.esc(etiket || 'Geçmiş')}</span>`;
    if (sinif === 'belirsiz') return `<span class="badge danger">? ${UI.esc(etiket || 'Belirlenemeyen')}</span>`;
    if (String(sinif).endsWith('_ustu')) return `<span class="badge ok">✓ ${UI.esc(etiket)}</span>`;
    return `<span class="badge warn">◷ ${UI.esc(etiket)}</span>`;
  }
  const BOLUM_DURUMU = {
    atanmis: '<span class="badge warn">Atandı</span>',
    acik: '<span class="badge warn">Okunuyor</span>',
    duraklatildi: '<span class="badge muted">Duraklatıldı</span>',
    bitti: '<span class="badge ok">Bitti</span>',
    iptal: '<span class="badge danger">İptal</span>',
    cevrimdisi_bekleyen: '<span class="badge warn">Eşleşme bekliyor</span>'
  };
  const SKT_ROZETI = { gecmis: '<span class="badge danger">SKT geçmiş</span>', yakin: '<span class="badge warn">SKT yakın</span>', belirsiz: '<span class="badge danger">SKT belirsiz</span>' };
  const CANLI_TAKIP_ANAHTAR = 'eczam:sayim-canli-takip';
  const BAGLANTI_ROZETI = {
    aktif: '<span class="badge ok">● Aktif</span>',
    yavas: '<span class="badge warn">◐ Yavaş</span>',
    kopuk: '<span class="badge danger">✕ Bağlantı koptu</span>',
    kayip: '<span class="badge danger">! Kayıp</span>',
    arizali: '<span class="badge danger">! Arızalı</span>',
    ayrildi: '<span class="badge muted">○ Ayrıldı</span>'
  };
  const GONDERIM_ROZETI = {
    hazir: '<span class="badge ok">✓ Güncel</span>',
    gonderiliyor: '<span class="badge warn">↻ Gönderiliyor</span>',
    bekliyor: '<span class="badge warn">◷ Bekliyor</span>',
    hata: '<span class="badge danger">! Hata</span>',
    cevrimdisi: '<span class="badge danger">○ Çevrimdışı</span>'
  };
  function sureBicimle(saniye) {
    const s = Math.max(0, Math.floor(Number(saniye) || 0));
    const saat = Math.floor(s / 3600);
    const dk = Math.floor((s % 3600) / 60);
    const sn = s % 60;
    const iki = (n) => String(n).padStart(2, '0');
    return saat > 0 ? `${saat}:${iki(dk)}:${iki(sn)}` : `${iki(dk)}:${iki(sn)}`;
  }
  function canliTakipAcikMi() {
    try { return localStorage.getItem(CANLI_TAKIP_ANAHTAR) !== '0'; } catch { return true; }
  }
  function canliTakipAyarla(acik) {
    try { localStorage.setItem(CANLI_TAKIP_ANAHTAR, acik ? '1' : '0'); } catch { /* Depolama kapalı olabilir. */ }
  }

  function rafIzle(container, sayim, ozetiYenile) {
    const kutu = container.querySelector('#sayim-raf');
    if (!kutu) return;
    let sekme = 'tumu';
    let veri = null;
    let canliVeri = null;
    let canliMod = 'yoklama'; // 'sse' | 'yoklama' | 'kapali'
    let canliAcik = canliTakipAcikMi();
    let gelismisAnalizAcik = sktFarkAcikMi();
    let ikinciVeri = null;
    let sktVeri = null;
    let sktEsiklerMetin = '30, 60, 90, 180';
    let sktSinifFiltre = 'tumu';
    let sktArama = '';
    let kaynak = null;
    let sseYenidenTimer = null;
    let sureTimer = null;
    let sonSureTaban = 0;
    let sonSureAlimMs = Date.now();
    let sonSurum = null;
    let cekirdekRef = null;
    // Telefondan gelen okutma ya da ikinci sayım kararı üstteki başlık özetinde de görünür
    function baslikKontrol() {
      if (sayim.durum !== 'acik' || !kutu.isConnected || !veri?.ozet) return;
      if (['sayilan_urun', 'fazla', 'eksik'].some((k) => sayim.ozet?.[k] !== undefined && sayim.ozet[k] !== veri.ozet[k])) ozetiYenile().catch(() => {});
    }

    function sseKapat() {
      if (kaynak) {
        try { kaynak.close(); } catch { /* Kapanmış olabilir. */ }
        kaynak = null;
      }
      if (sseYenidenTimer) {
        clearTimeout(sseYenidenTimer);
        sseYenidenTimer = null;
      }
    }
    function sureGuncelle() {
      if (!kutu.isConnected) {
        if (sureTimer) { clearInterval(sureTimer); sureTimer = null; }
        sseKapat();
        return;
      }
      const el = kutu.querySelector('#sayim-sure-deger');
      if (!el || sayim.durum !== 'acik' || !canliVeri) return;
      const gecen = Math.floor((Date.now() - sonSureAlimMs) / 1000);
      el.textContent = sureBicimle(sonSureTaban + gecen);
    }
    function canliVeriIsle(yeni) {
      if (!yeni || !kutu.isConnected) return;
      canliVeri = yeni;
      sonSureTaban = yeni.sayim?.sure_saniye ?? 0;
      sonSureAlimMs = Date.now();
      const yeniSurum = yeni.sayim?.surum ?? null;
      if (cekirdekRef && veri) ciz(cekirdekRef);
      if (sonSurum !== null && yeniSurum !== null && yeniSurum !== sonSurum) {
        sonSurum = yeniSurum;
        yukleSonuc().catch(() => {});
      } else if (sonSurum === null) {
        sonSurum = yeniSurum;
      }
    }
    function sseBaslat() {
      sseKapat();
      if (!canliAcik || sayim.durum !== 'acik' || !kutu.isConnected || typeof EventSource !== 'function') {
        canliMod = canliAcik ? 'yoklama' : 'kapali';
        return;
      }
      try {
        const es = new EventSource(`/api/raf-sayim/${sayim.id}/canli-akis`);
        kaynak = es;
        es.addEventListener('open', () => {
          if (kaynak !== es || !kutu.isConnected) return;
          canliMod = 'sse';
          const badge = kutu.querySelector('#sayim-canli-mod');
          if (badge) badge.textContent = '● Canlı akış (SSE)';
        });
        es.addEventListener('durum', (ev) => {
          if (kaynak !== es || !kutu.isConnected) return;
          canliMod = 'sse';
          try { canliVeriIsle(JSON.parse(ev.data)); } catch { /* Geçersiz JSON yoksayılır. */ }
        });
        es.onerror = () => {
          if (kaynak !== es) return;
          sseKapat();
          canliMod = 'yoklama';
          const badge = kutu.querySelector('#sayim-canli-mod');
          if (badge) badge.textContent = '◐ Kontrollü sorgulama';
          if (kutu.isConnected && canliAcik && sayim.durum === 'acik') {
            sseYenidenTimer = setTimeout(() => sseBaslat(), 30000);
          }
        };
      } catch {
        canliMod = 'yoklama';
      }
    }
    async function yukleSktVeIkinci() {
      if (!gelismisAnalizAcik || veri?.skt_fark_analizi_acik === false) {
        sktVeri = null;
        ikinciVeri = null;
        return;
      }
      const qs = new URLSearchParams({ esikler: sktEsiklerMetin.replace(/\s+/g, '') });
      if (sktSinifFiltre && sktSinifFiltre !== 'tumu') qs.set('sinif', sktSinifFiltre);
      if (sktArama.trim()) qs.set('q', sktArama.trim());
      const [skt, ikinci] = await Promise.all([
        Api.get(`/api/raf-sayim/${sayim.id}/skt-raporu?${qs}`).catch(() => null),
        Api.get(`/api/raf-sayim/${sayim.id}/ikinci-sayim`).catch(() => null)
      ]);
      sktVeri = skt;
      ikinciVeri = ikinci;
    }
    async function yukleSonuc() {
      const [sonuc] = await Promise.all([
        SayfaIsleri.istek(container, () => Api.get(`/api/raf-sayim/${sayim.id}/sonuc?durum=${sekme}&limit=200`)),
        import('/mobil/raf-sayim-cekirdek.js')
      ]);
      veri = sonuc;
      baslikKontrol();
      cekirdekRef = globalThis.EczamRafSayimCekirdek;
      await yukleSktVeIkinci();
      if (kutu.isConnected) ciz(cekirdekRef);
    }
    async function yukle() {
      const istekler = [
        SayfaIsleri.istek(container, () => Api.get(`/api/raf-sayim/${sayim.id}/sonuc?durum=${sekme}&limit=200`)),
        import('/mobil/raf-sayim-cekirdek.js')
      ];
      if (canliAcik) {
        istekler.push(Api.get(`/api/raf-sayim/${sayim.id}/canli`).catch(() => null));
      }
      const [sonuc, , canli] = await Promise.all(istekler);
      veri = sonuc;
      baslikKontrol();
      cekirdekRef = globalThis.EczamRafSayimCekirdek;
      if (canli) {
        canliVeri = canli;
        sonSureTaban = canli.sayim?.sure_saniye ?? 0;
        sonSureAlimMs = Date.now();
        sonSurum = canli.sayim?.surum ?? sonSurum;
      }
      await yukleSktVeIkinci();
      if (kutu.isConnected) ciz(cekirdekRef);
    }
    function canliPanelHtml() {
      if (!canliAcik || !canliVeri) return '';
      const { ozet: co, cihazlar: ci = [], cakismalar = [] } = canliVeri;
      const sureMetni = sureBicimle(sonSureTaban + (sayim.durum === 'acik' ? Math.floor((Date.now() - sonSureAlimMs) / 1000) : 0));
      return `
        <div id="sayim-canli-panel" style="margin:10px 0">
          ${cakismalar.length ? `<div class="badge danger" role="alert" style="display:block;margin-bottom:8px;white-space:normal">! Aynı rafa birden fazla çalışan girdi: ${cakismalar.map((c) => `"${UI.esc(c.raf)}" (${c.bolumler.map((b) => UI.esc([b.kullanici_adi || 'Çalışan', b.cihaz_adi || b.cihaz_id].filter(Boolean).join(' · '))).join(' / ')})`).join(' · ')}</div>` : ''}
          <div class="stat-row" style="margin-bottom:10px">
            <div class="stat-tile"><div class="label">Toplam Kutu</div><div class="value">${co.toplam_kutu}</div><small class="muted">✓ ${co.onayli_kutu} onaylı · ◷ ${co.bekleyen_kutu} bekleyen</small></div>
            <div class="stat-tile"><div class="label">Benzersiz Ürün</div><div class="value">${co.benzersiz_urun}</div><small class="muted">Sayılan farklı ürün</small></div>
            <div class="stat-tile"><div class="label">Raflar</div><div class="value">${co.tamamlanan_raf} / ${co.toplam_raf}</div><small class="muted">${co.acik_raf} açık · ${co.tamamlanan_raf} tamamlandı</small></div>
            <div class="stat-tile"><div class="label">Kontrol Gereken</div><div class="value">${co.kontrol_sayisi}</div><small class="muted">Açık inceleme kaydı</small></div>
            <div class="stat-tile"><div class="label">Aktif Cihaz</div><div class="value">${co.aktif_cihaz}</div><small class="muted">${co.kopuk_cihaz ? `! ${co.kopuk_cihaz} bağlantı koptu` : 'Tüm cihazlar bağlı'}</small></div>
            <div class="stat-tile"><div class="label">Sayım Süresi</div><div class="value" id="sayim-sure-deger">${sureMetni}</div><small class="muted">${sayim.durum === 'acik' ? 'Devam ediyor' : 'Tamamlandı'}</small></div>
          </div>
          ${ci.length ? `
            <h4 style="margin:8px 0 4px">Cihazlar ve gönderim durumu (${ci.length})</h4>
            <div class="tablo-kaydir"><table>
              <thead><tr><th>Çalışan</th><th>Cihaz</th><th>Raf</th><th class="num">Onaylı</th><th class="num">Bekleyen</th><th>Gönderim</th><th>Bağlantı</th><th>Son bağlantı</th><th>Son senkron</th></tr></thead>
              <tbody>${ci.map((c) => `<tr>
                <td>${UI.esc(c.kullanici_adi || '-')}</td>
                <td>${UI.esc(c.cihaz_adi || c.cihaz_id)}</td>
                <td>${UI.esc(c.aktif_raf_adi || '-')}</td>
                <td class="num">${c.onayli}</td>
                <td class="num">${c.bekleyen}</td>
                <td>${GONDERIM_ROZETI[c.gonderim_durumu] || UI.esc(c.gonderim_durumu)}${c.son_hata ? ` <small class="muted" title="${UI.esc(c.son_hata)}">${UI.esc(c.son_hata)}</small>` : ''}</td>
                <td>${BAGLANTI_ROZETI[c.baglanti_durumu] || UI.esc(c.baglanti_durumu)}</td>
                <td>${c.son_baglanti ? UI.tarih(c.son_baglanti) : '-'}</td>
                <td>${c.son_senkron ? UI.tarih(c.son_senkron) : '-'}</td>
              </tr>`).join('')}</tbody>
            </table></div>` : ''}
        </div>`;
    }
    function ikinciSayimHtml() {
      if (!gelismisAnalizAcik || veri?.skt_fark_analizi_acik === false) return '';
      const kor = Boolean(veri?.kor);
      const liste = ikinciVeri?.satirlar || [];
      const farkliVar = !kor && sayim.durum === 'acik' && ((veri?.ozet?.eksik || 0) + (veri?.ozet?.fazla || 0) > 0);
      if (!liste.length && !farkliVar) return '';
      return `
        <div id="sayim-ikinci-panel" style="margin:14px 0;padding-top:10px;border-top:1px solid var(--border, #ddd)">
          <div class="toolbar">
            <h4 style="margin:0">İkinci Sayım (Yalnız Fark Çıkan Ürünler)</h4>
            <div class="spacer"></div>
            ${farkliVar ? '<button type="button" class="secondary" id="raf-ikinci-baslat">Farklı Ürünlere 2. Sayım Başlat</button>' : ''}
          </div>
          ${liste.length ? `
            <p class="form-ipucu" style="margin:4px 0 8px">İkinci sayım birinci sayıma eklenmez; iki sonuç yan yana karşılaştırılır.</p>
            ${sayim.durum === 'acik' && liste.some((r) => r.yeniden_sayim) ? `<p id="raf-ikinci-uyari" class="form-ipucu" style="margin:4px 0 8px">${UI.esc(WebDil.t('↻ işaretli üründe iki okutma arasında stok değişti; bu ikinci sayım kullanılamaz. Ürünün bütün kutularını yeniden sayıp adedi girin ya da ikinci sayımı yeniden başlatın.'))}</p>` : ''}
            <div class="tablo-kaydir"><table>
              <thead><tr>
                <th>Ürün</th><th>Raf</th>
                ${kor ? '<th class="num">2. Sayım</th><th>Durum</th><th>İşlem</th>'
                  : '<th class="num">Sistem</th><th class="num">1. Sayım</th><th class="num">2. Sayım</th><th class="num">2. − 1.</th><th class="num">2. Fark</th><th class="num">Maliyet Farkı</th><th>Uyum</th><th>İşlem</th>'}
              </tr></thead>
              <tbody>${liste.map((r) => `<tr>
                <td>${UI.esc(r.ad)}${r.yeniden_sayim ? ` <span class="badge warn">${UI.esc(WebDil.t('↻ Yeniden sayın'))}</span>` : ''}</td>
                <td>${UI.esc((r.raflar || []).join(', ') || '-')}</td>
                ${kor ? `<td class="num">${r.girildi ? r.ikinci_sayilan : '-'}</td><td>${UI.esc(r.durum)}</td>
                  <td class="actions-col">${sayim.durum === 'acik' && r.durum === 'acik'
                    ? `<button type="button" class="secondary" data-ikinci-gir="${r.ilac_id}">Adet gir</button>` : '-'}</td>`
                  : `<td class="num">${r.sistem_stok}</td>
                    <td class="num">${r.birinci_sayim}</td>
                    <td class="num"><strong>${r.girildi ? r.ikinci_sayim : '-'}</strong></td>
                    <td class="num">${!r.girildi ? '-' : r.tur_farki > 0 ? `+${r.tur_farki}` : r.tur_farki}</td>
                    <td class="num">${!r.girildi ? '-' : r.ikinci_fark > 0 ? `+${r.ikinci_fark}` : r.ikinci_fark}</td>
                    <td class="num">${r.girildi ? UI.tl(r.ikinci_maliyet_farki) : '-'}</td>
                    <td>${IKINCI_UYUM_ROZETI[r.uyum] || UI.esc(r.uyum)}</td>
                    <td class="actions-col">
                      ${sayim.durum === 'acik' && r.durum === 'acik'
                        ? `<button type="button" class="secondary" data-ikinci-gir="${r.ilac_id}">2. Sayım Gir</button>` : ''}
                      ${sayim.durum === 'acik' && (r.durum === 'acik' || r.durum === 'tamamlandi')
                        ? ` ${r.yeniden_sayim
                            ? `<button type="button" class="secondary" data-ikinci-yeniden="${r.ilac_id}">${UI.esc(WebDil.t('2. Sayımı Yeniden Başlat'))}</button>`
                            : r.girildi ? `<button type="button" class="secondary" data-ikinci-karar="ikinci" data-ikinci-ilac="${r.ilac_id}">2. Sayımı Esas Al</button>` : ''}
                            <button type="button" class="secondary" data-ikinci-karar="birinci" data-ikinci-ilac="${r.ilac_id}">1. Sayımı Koru</button>`
                        : `<span class="badge muted">${r.karar === 'ikinci' ? '2. sayım esas alındı' : r.karar === 'birinci' ? '1. sayım korundu' : UI.esc(r.durum)}</span>`}
                    </td>`}
              </tr>`).join('')}</tbody>
            </table></div>` : '<p class="form-ipucu">Henüz ikinci sayım başlatılmadı.</p>'}
        </div>`;
    }
    function sktRaporuHtml() {
      if (!gelismisAnalizAcik || veri?.skt_fark_analizi_acik === false || !sktVeri) return '';
      const { ozet: so, satirlar: sktSatirlar = [], disa_aktarabilir: disaAktar } = sktVeri;
      const qs = new URLSearchParams({ esikler: sktEsiklerMetin.replace(/\s+/g, '') });
      if (sktSinifFiltre && sktSinifFiltre !== 'tumu') qs.set('sinif', sktSinifFiltre);
      if (sktArama.trim()) qs.set('q', sktArama.trim());
      const pdfUrl = `/api/raf-sayim/${sayim.id}/skt-raporu?format=pdf&${qs}`;
      const xlsxUrl = `/api/raf-sayim/${sayim.id}/skt-raporu?format=xlsx&${qs}`;
      return `
        <div id="sayim-skt-rapor" style="margin:14px 0;padding-top:10px;border-top:1px solid var(--border, #ddd)">
          <div class="toolbar">
            <h4 style="margin:0">SKT Raporu (${so.toplam_kutu} tekil kutu · ${so.toplam_grup} grup)</h4>
            <div class="spacer"></div>
            <label for="skt-esikler-girdi" class="form-ipucu" style="margin:0">Gün eşikleri:</label>
            <input id="skt-esikler-girdi" type="text" value="${UI.esc(sktEsiklerMetin)}" style="width:140px" aria-label="SKT gün eşikleri">
            <button type="button" class="secondary" id="skt-esik-uygula">Uygula</button>
            ${disaAktar ? `<a class="hap-link" href="${pdfUrl}" id="skt-pdf-indir">PDF İndir</a>
              <a class="hap-link" href="${xlsxUrl}" id="skt-excel-indir">Excel İndir</a>` : ''}
          </div>
          <div class="toolbar" role="tablist" aria-label="SKT aralıkları" style="margin:6px 0">
            <button type="button" role="tab" aria-selected="${sktSinifFiltre === 'tumu'}" class="secondary${sktSinifFiltre === 'tumu' ? ' active' : ''}" data-skt-sinif="tumu">Tümü (${so.toplam_kutu})</button>
            ${(so.araliklar || []).map((a) => `<button type="button" role="tab" aria-selected="${sktSinifFiltre === a.kod}" class="secondary${sktSinifFiltre === a.kod ? ' active' : ''}" data-skt-sinif="${UI.esc(a.kod)}">${UI.esc(a.etiket)} (${a.kutu})</button>`).join('')}
            <div class="spacer"></div>
            <input id="skt-rapor-ara" type="search" value="${UI.esc(sktArama)}" placeholder="Ürün, raf, parti ara..." aria-label="${WebDil.t('Ürün, raf, parti ara')}" style="width:190px">
          </div>
          <div class="tablo-kaydir"><table>
            <thead><tr><th>Ürün</th><th>Raf</th><th>Parti</th><th>Şube</th><th>SKT</th><th class="num">Kalan Gün</th><th>Durum</th><th class="num">Adet</th></tr></thead>
            <tbody>${sktSatirlar.length ? sktSatirlar.map((s) => `<tr>
              <td>${UI.esc(s.urun_adi)}</td>
              <td>${UI.esc(s.raf || '-')}</td>
              <td>${UI.esc(s.parti || '-')}</td>
              <td>${UI.esc(s.sube || '-')}</td>
              <td>${UI.esc((s.skt && UI.tarih(s.skt)) || (s.ham_skt ? `${s.ham_skt} (geçersiz)` : 'Belirlenemeyen'))}</td>
              <td class="num">${s.kalan_gun == null ? '-' : s.kalan_gun}</td>
              <td>${sktSinifRozeti(s.sinif, s.sinif_etiket)}</td>
              <td class="num"><strong>${s.adet}</strong></td>
            </tr>`).join('') : '<tr><td colspan="8" class="empty-state">Bu aralıkta kutu bulunamadı</td></tr>'}</tbody>
          </table></div>
        </div>`;
    }
    function ciz(cekirdek) {
      const { ozet, bolumler, satirlar, toplam, engeller = [], kontroller = [], kor = false } = veri;
      const sayaclar = cekirdek.sunucuSayaclari(veri);
      const sayacMetni = Object.entries(cekirdek.SAYAC_DURUMLARI)
        .map(([durum, { ad }]) => `${ad} ${sayaclar[durum] ?? '—'}`).join(' · ');
      const okumaVar = bolumler.length || ozet.sayilan_kutu || ozet.sistemde_yok || kontroller.length || (canliVeri?.cihazlar?.length > 0);
      kutu.hidden = !okumaVar;
      if (!okumaVar) return;
      const sayilar = {
        tumu: ozet.sayilan_urun,
        esit: ozet.esit,
        eksik: ozet.eksik,
        fazla: ozet.fazla,
        sistemde_yok: ozet.sistemde_yok,
        sayilmayan: ozet.sayilmayan,
        yeniden_sayim: ozet.yeniden_sayim ?? 0
      };
      const gorunenSekmeler = RAF_SEKMELERI.filter(([k]) => {
        if (kor && !['tumu', 'sistemde_yok'].includes(k)) return false;
        if (k === 'sayilmayan' && sayim.durum !== 'acik') return false;
        if (k === 'yeniden_sayim' && (!gelismisAnalizAcik || veri.skt_fark_analizi_acik === false)) return false;
        return true;
      });
      const modMetni = !canliAcik ? 'Klasik görünüm' : canliMod === 'sse' ? '● Canlı akış (SSE)' : '◐ Kontrollü sorgulama';
      const detayliTablo = gelismisAnalizAcik && veri.skt_fark_analizi_acik !== false;
      kutu.innerHTML = `
        <div class="toolbar"><h3 style="margin:0">Raf sayımı (telefon)</h3><span class="form-ipucu" style="margin:0">${sayacMetni}</span>
          <div class="spacer"></div>
          ${veri.skt_fark_analizi_acik !== false ? `<button type="button" class="secondary" id="raf-analiz-anahtar" aria-pressed="${gelismisAnalizAcik}">${gelismisAnalizAcik ? 'SKT & Fark Analizi: Açık' : 'SKT & Fark Analizi: Kapalı'}</button>` : ''}
          <button type="button" class="secondary" id="raf-canli-anahtar" aria-pressed="${canliAcik}">${canliAcik ? 'Canlı takip: Açık' : 'Canlı takip: Kapalı'}</button>
          ${!kor ? '<button type="button" class="secondary" id="raf-gecmis">İşlem geçmişi</button>' : ''}
          ${sayim.durum === 'acik' ? `<span class="form-ipucu" id="sayim-canli-mod" style="margin:0" role="status">${modMetni}</span>` : ''}</div>
        ${canliPanelHtml()}
        ${engeller.length ? `<div class="badge warn" style="display:block;margin-bottom:8px;white-space:normal">${engeller.map((e) => UI.esc(e.mesaj)).join(' · ')}</div>` : ''}
        ${veri.skt_inceleme ? `<p class="badge warn">${WebDil.t('Stok onayından önce SKT uyarılarını inceleyin.')}</p>` : ''}
        ${bolumler.length ? `<h4 style="margin:8px 0 4px">Raflar (${bolumler.length})</h4><div class="tablo-kaydir"><table><thead><tr><th>Raf / bölüm</th><th>Sayan</th><th>Cihaz</th><th class="num">Onaylı</th><th class="num">Bekleyen</th><th class="num">Kontrol</th><th>Durum</th><th>Son senkron</th><th></th></tr></thead><tbody>${bolumler.map((b) => `<tr>
          <td>${UI.esc(b.ad)}</td><td>${UI.esc(b.kullanici_adi || b.atanan_adi || '-')}</td><td>${UI.esc(b.cihaz_adi || b.cihaz_id || '-')}</td><td class="num">${b.onayli ?? b.okunan}</td><td class="num">${b.bekleyen_sayisi ?? 0}</td><td class="num">${b.kontrol_sayisi ?? 0}</td><td>${BOLUM_DURUMU[b.durum] || UI.esc(b.durum)}</td><td>${b.son_senkron_zamani ? UI.tarih(b.son_senkron_zamani) : (b.son_okuma ? UI.tarih(b.son_okuma) : '-')}</td>
          <td class="actions-col">${!kor && sayim.durum === 'acik' && b.durum === 'cevrimdisi_bekleyen' ? `<button type="button" class="secondary" data-raf-esle="${b.id}">Eşleştir</button>` : ''}${!kor && sayim.durum === 'acik' && b.durum !== 'iptal' && b.durum !== 'bitti' ? ` <button type="button" class="danger secondary" data-raf-iptal="${b.id}">İptal / Yeniden ata</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
        ${kontroller.length && sayim.durum === 'acik' ? `<div style="margin:8px 0"><strong>Açık kontrol kayıtları (${kontroller.length})</strong><ul>${kontroller.map((k) => `<li>${UI.esc(k.aciklama || k.tur)}${k.ilac_adi ? ` (${UI.esc(k.ilac_adi)})` : ''} <button type="button" class="secondary" data-kontrol-coz="${k.id}">Gerekçeyle çöz</button></li>`).join('')}</ul></div>` : ''}
        <div class="toolbar" role="tablist" aria-label="Karşılaştırma">${gorunenSekmeler.map(([k, ad]) => `<button type="button" role="tab" aria-selected="${k === sekme}" class="secondary${k === sekme ? ' active' : ''}" data-raf-sekme="${k}">${ad} (${sayilar[k] ?? 0})</button>`).join('')}</div>
        <div class="tablo-kaydir"><table><thead><tr>${sekme === 'sistemde_yok'
          ? '<th>Kod</th><th>Katalogdaki ad</th><th>Neden</th><th class="num">Kutu</th><th>En yakın SKT</th>'
          : kor
            ? '<th>Ürün</th><th class="num">Fiziksel Sayım</th><th>Raf</th><th>Parti</th><th>Okuma</th><th>SKT</th>'
            : detayliTablo
              ? '<th>Ürün</th><th class="num">Sistem</th><th class="num">Fiziksel Sayım</th><th class="num">Net Hareket</th><th>Fark</th><th class="num">Eksik</th><th class="num">Fazla</th><th>Raf</th><th>Parti</th><th>SKT</th><th class="num">Maliyet Farkı</th><th>Kontrol Durumu</th>'
              : '<th>Ürün</th><th class="num">Sistem</th><th class="num">Sayılan</th><th>Fark</th><th>Okuma</th><th>SKT</th>'
        }</tr></thead>
        <tbody>${satirlar.length ? satirlar.map((u) => sekme === 'sistemde_yok'
          ? `<tr><td>${UI.esc(u.kod)}</td><td>${UI.esc(u.katalog_adi || '-')}</td><td>${cekirdek.KONTROL_NEDENLERI[u.neden] || cekirdek.SAYAC_DURUMLARI.kontrol.ad}</td><td class="num">${u.adet}</td><td>${UI.esc(u.en_yakin_skt ? UI.tarih(u.en_yakin_skt) : '-')}</td></tr>`
          : kor
            ? `<tr data-raf-urun="${u.id}" style="cursor:pointer" tabindex="0"><td>${UI.esc(u.ad)}</td><td class="num">${u.sayilan ?? '-'}</td><td>${UI.esc((u.raflar || []).join(', ') || '-')}</td><td>${UI.esc((u.partiler || []).join(', ') || '-')}</td><td>${u.seri_adet || 0} seri${u.seri_yok_adet ? ` · <span class="badge muted">${u.seri_yok_adet} seri numarasız</span>` : ''}</td><td>${SKT_ROZETI[u.skt_durumu] || UI.esc(u.en_yakin_skt ? UI.tarih(u.en_yakin_skt) : '-')}</td></tr>`
            : detayliTablo
              ? `<tr data-raf-urun="${u.id}" style="cursor:pointer" tabindex="0">
                  <td>${UI.esc(u.ad)}${u.duzeltme ? ' <span class="badge muted">elle düzeltildi</span>' : ''}</td>
                  <td class="num">${u.sistem_stok}</td>
                  <td class="num">${u.sayilan ?? '-'}<br><small>${u.seri_adet || 0} seri</small></td>
                  <td class="num">${u.sonraki ? (u.sonraki > 0 ? `+${u.sonraki}` : u.sonraki) : '0'}</td>
                  <td>${farkHucre(u)}</td>
                  <td class="num">${u.eksik || 0}</td>
                  <td class="num">${u.fazla || 0}</td>
                  <td>${UI.esc(u.raf_ozeti || '-')}</td>
                  <td>${UI.esc(u.parti_ozeti || '-')}</td>
                  <td>${u.skt_grubu ? sktSinifRozeti(u.skt_grubu.kod, u.en_yakin_skt ? UI.tarih(u.en_yakin_skt) : u.skt_grubu.etiket) : (SKT_ROZETI[u.skt_durumu] || UI.esc(u.en_yakin_skt ? UI.tarih(u.en_yakin_skt) : '-'))}</td>
                  <td class="num">${u.maliyet_farki != null ? UI.tl(u.maliyet_farki) : '-'}</td>
                  <td>${KONTROL_DURUMU_ROZETI[u.kontrol_durumu] || UI.esc(u.kontrol_durumu || 'normal')}</td>
                </tr>`
              : `<tr data-raf-urun="${u.id}" style="cursor:pointer" tabindex="0"><td>${UI.esc(u.ad)}${u.yeniden_sayim ? ' <span class="badge warn">Yeniden sayım</span>' : ''}</td><td class="num">${u.sistem_stok}</td><td class="num">${u.sayilan ?? '-'}</td><td>${farkHucre(u)}</td>
                  <td>${u.seri_adet || 0} seri${u.seri_yok_adet ? ` · <span class="badge muted">${u.seri_yok_adet} seri numarasız</span>` : ''}${u.duzeltme ? ' · <span class="badge muted">elle düzeltildi</span>' : ''}</td><td>${SKT_ROZETI[u.skt_durumu] || UI.esc(u.en_yakin_skt ? UI.tarih(u.en_yakin_skt) : '-')}</td></tr>`).join('')
          : `<tr><td colspan="${detayliTablo && !kor && sekme !== 'sistemde_yok' ? 12 : 6}" class="empty-state">Bu listede ürün yok</td></tr>`}</tbody></table></div>
        ${toplam > satirlar.length ? `<p class="form-ipucu">İlk ${satirlar.length} / ${toplam} satır gösteriliyor.</p>` : ''}
        ${ikinciSayimHtml()}
        ${sktRaporuHtml()}`;
      kutu.querySelector('#raf-analiz-anahtar')?.addEventListener('click', () => {
        gelismisAnalizAcik = !gelismisAnalizAcik;
        sktFarkAyarla(gelismisAnalizAcik);
        if (!gelismisAnalizAcik && sekme === 'yeniden_sayim') sekme = 'tumu';
        yukle().catch((err) => UI.toast(err.message, 'error'));
      });
      kutu.querySelector('#raf-ikinci-baslat')?.addEventListener('click', UI.kilitli(async () => {
        try {
          const r = await Api.post(`/api/raf-sayim/${sayim.id}/ikinci-sayim/baslat`, {});
          UI.toast(`${r.eklenen} farklı ürün için ikinci sayım başlatıldı`, 'success');
          await yukle();
        } catch (err) { UI.toast(err.message, 'error'); }
      }));
      kutu.querySelectorAll('[data-ikinci-gir]').forEach((b) => b.addEventListener('click', UI.kilitli(async () => {
        const girilen = await UI.sor('İkinci sayım fiziksel adedini girin (birinci sayıma eklenmez):');
        if (girilen === null || girilen.trim() === '') return;
        const adet = SayiAlani.sorulan(girilen, 0);
        if (adet === null) return;
        if (!Number.isInteger(adet) || adet < 0) return UI.toast('Geçerli bir tam sayı girin', 'error');
        try {
          await Api.post(`/api/raf-sayim/${sayim.id}/ikinci-sayim/okumalar`, {
            ilac_id: Number(b.dataset.ikinciGir), sayilan: adet, tamamla: true
          });
          UI.toast('İkinci sayım kaydedildi', 'success');
          await yukle();
        } catch (err) { UI.toast(err.message, 'error'); }
      })));
      kutu.querySelectorAll('[data-ikinci-yeniden]').forEach((b) => b.addEventListener('click', UI.kilitli(async () => {
        try {
          await Api.post(`/api/raf-sayim/${sayim.id}/ikinci-sayim/baslat`, { ilac_idler: [Number(b.dataset.ikinciYeniden)] });
          UI.toast(WebDil.t('İkinci sayım yeniden başlatıldı; ürünün bütün kutularını sayın'), 'success');
          await yukle();
        } catch (err) { UI.toast(err.message, 'error'); }
      })));
      kutu.querySelectorAll('[data-ikinci-karar]').forEach((b) => b.addEventListener('click', UI.kilitli(async () => {
        const karar = b.dataset.ikinciKarar;
        const ilacId = Number(b.dataset.ikinciIlac);
        const gerekce = await UI.sor(`${karar === 'ikinci' ? '2. sayımı esas alma' : '1. sayımı koruma'} gerekçesini yazın (en az 3 karakter):`);
        if (!gerekce || gerekce.trim().length < 3) return;
        try {
          await Api.post(`/api/raf-sayim/${sayim.id}/ikinci-sayim/${ilacId}/karar`, { karar, gerekce: gerekce.trim() });
          UI.toast(karar === 'ikinci' ? 'İkinci sayım esas alındı' : 'Birinci sayım korundu', 'success');
          await yukle();
        } catch (err) {
          UI.toast(err.message, 'error');
          if (err.data?.kod === 'YENIDEN_SAYIM_GEREKLI') await yukle().catch(() => {});
        }
      })));
      kutu.querySelector('#skt-esik-uygula')?.addEventListener('click', () => {
        const girdi = kutu.querySelector('#skt-esikler-girdi')?.value || '30, 60, 90, 180';
        sktEsiklerMetin = girdi.trim() || '30, 60, 90, 180';
        sktSinifFiltre = 'tumu';
        yukleSktVeIkinci().then(() => { if (cekirdekRef && kutu.isConnected) ciz(cekirdekRef); }).catch((err) => UI.toast(err.message, 'error'));
      });
      kutu.querySelectorAll('[data-skt-sinif]').forEach((b) => b.addEventListener('click', () => {
        sktSinifFiltre = b.dataset.sktSinif;
        yukleSktVeIkinci().then(() => { if (cekirdekRef && kutu.isConnected) ciz(cekirdekRef); }).catch((err) => UI.toast(err.message, 'error'));
      }));
      kutu.querySelector('#skt-rapor-ara')?.addEventListener('change', (e) => {
        sktArama = e.target.value || '';
        yukleSktVeIkinci().then(() => { if (cekirdekRef && kutu.isConnected) ciz(cekirdekRef); }).catch((err) => UI.toast(err.message, 'error'));
      });
      kutu.querySelector('#raf-canli-anahtar')?.addEventListener('click', () => {
        canliAcik = !canliAcik;
        canliTakipAyarla(canliAcik);
        if (canliAcik) {
          sseBaslat();
          yukle().catch(() => {});
        } else {
          sseKapat();
          canliMod = 'kapali';
          if (cekirdekRef) ciz(cekirdekRef);
        }
      });
      kutu.querySelector('#raf-gecmis')?.addEventListener('click', async () => {
        try {
          const { gecmis } = await Api.get(`/api/raf-sayim/${sayim.id}/gecmis`);
          const modal = UI.openModal(`<h3>Sayım #${sayim.id} İşlem Geçmişi</h3>
            ${gecmis.length ? `<div class="tablo-kaydir" style="max-height:360px"><table><thead><tr><th>Zaman</th><th>İşlem</th><th>Yapan</th><th>Raf</th><th>Önceki → Yeni</th><th>Neden</th><th>Onaylayan</th></tr></thead><tbody>${gecmis.map((g) => `<tr>
              <td>${UI.tarih(g.zaman)}</td><td>${UI.esc(g.islem)}</td><td>${UI.esc(g.kullanici_adi || '-')}</td><td>${UI.esc(g.bolum_adi || '-')}</td>
              <td>${g.onceki_miktar != null || g.yeni_miktar != null ? `${g.onceki_miktar ?? '-'} → ${g.yeni_miktar ?? '-'}` : '-'}</td>
              <td>${UI.esc(g.neden || '-')}</td><td>${UI.esc(g.onaylayan_adi || '-')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty-state">Henüz işlem kaydı yok</p>'}
            <div class="modal-actions"><button type="button" class="secondary" data-kapat>Kapat</button></div>`);
          modal.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(modal));
        } catch (err) { UI.toast(err.message, 'error'); }
      });
      kutu.querySelectorAll('[data-raf-iptal]').forEach((b) => b.addEventListener('click', UI.kilitli(async () => {
        const gerekce = await UI.sor('Kayıp/arızalı cihaz veya iptal gerekçesini yazın (en az 3 karakter):');
        if (!gerekce || gerekce.trim().length < 3) return;
        try {
          await Api.post(`/api/raf-sayim/${sayim.id}/raflar/${b.dataset.rafIptal}/iptal-et`, { gerekce: gerekce.trim(), yeniden_ata: true });
          UI.toast('Raf iptal edildi ve yeniden sayım atandı', 'success');
          await yukle();
        } catch (err) { UI.toast(err.message, 'error'); }
      })));
      kutu.querySelectorAll('[data-raf-esle]').forEach((b) => b.addEventListener('click', UI.kilitli(async () => {
        const gerekce = await UI.sor('Çevrimdışı taslağı eşleştirme gerekçesini yazın (en az 3 karakter):');
        if (!gerekce || gerekce.trim().length < 3) return;
        try {
          await Api.post(`/api/raf-sayim/${sayim.id}/raflar/${b.dataset.rafEsle}/esle`, { gerekce: gerekce.trim(), durum: 'bitti' });
          UI.toast('Taslak eşleştirildi', 'success');
          await yukle();
        } catch (err) { UI.toast(err.message, 'error'); }
      })));
      kutu.querySelectorAll('[data-kontrol-coz]').forEach((b) => b.addEventListener('click', UI.kilitli(async () => {
        const gerekce = await UI.sor('Kontrol kaydının çözüm gerekçesini yazın (en az 3 karakter):');
        if (!gerekce || gerekce.trim().length < 3) return;
        try {
          await Api.post(`/api/raf-sayim/${sayim.id}/kontroller/${b.dataset.kontrolCoz}/coz`, { gerekce: gerekce.trim() });
          UI.toast('Kontrol kaydı çözüldü', 'success');
          await yukle();
        } catch (err) { UI.toast(err.message, 'error'); }
      })));
      kutu.querySelectorAll('[data-raf-sekme]').forEach((b) => b.addEventListener('click', () => {
        sekme = b.dataset.rafSekme;
        yukle().catch((err) => UI.toast(err.message, 'error'));
      }));
      kutu.querySelectorAll('[data-raf-urun]').forEach((tr) => {
        const ac = () => urunAyrintisi(Number(tr.dataset.rafUrun));
        tr.addEventListener('click', ac);
        tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') ac(); });
      });
    }
    async function urunAyrintisi(ilacId) {
      let d;
      try { d = await Api.get(`/api/raf-sayim/${sayim.id}/urun/${ilacId}`); } catch (err) { return UI.toast(err.message, 'error'); }
      const modal = UI.openModal(`<h3>${UI.esc(d.urun.ad)}</h3>
        <p class="form-ipucu">${d.urun.sistem_stok !== undefined ? `Sistem ${d.urun.sistem_stok} · ` : ''}Sayılan ${d.urun.sayilan ?? 0} · ${UI.esc(d.urun.barkod || '')}</p>
        ${d.seriler.length ? `<div class="tablo-kaydir" style="max-height:260px"><table><thead><tr><th>Seri no</th><th>SKT</th><th>Parti</th><th>Bölüm</th><th>Sayan</th></tr></thead><tbody>${d.seriler.map((k) => `<tr>
          <td>${UI.esc(k.seri_no)}</td><td>${UI.esc(k.skt ? UI.tarih(k.skt) : '-')} ${SKT_ROZETI[k.skt_durumu] || ''}</td><td>${UI.esc(k.parti_no || '-')}</td><td>${UI.esc(k.bolum_adi || '-')}</td><td>${UI.esc(k.kullanici_adi || '-')}</td></tr>`).join('')}</tbody></table></div>` : ''}
        ${d.seri_yok.length ? `<p>Seri numarasız okuma: ${d.seri_yok.length}</p>` : ''}
        ${d.duzeltmeler.length ? `<p><strong>Elle düzeltmeler</strong></p><ul>${d.duzeltmeler.map((x) => `<li>${x.onceki ?? '-'} → ${x.yeni}: ${UI.esc(x.gerekce)} (${UI.esc(x.kullanici_adi || '-')}, ${UI.tarih(x.zaman)})</li>`).join('')}</ul>` : ''}
        ${d.duzeltilebilir ? `<form id="raf-duzelt" class="form-grid"><div><label for="raf-d-adet">Doğru adet</label><input id="raf-d-adet" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="0" max="1000000" required value="${d.urun.sayilan ?? ''}"></div>
          <div><label for="raf-d-gerekce">Gerekçe</label><input id="raf-d-gerekce" minlength="3" maxlength="300" required placeholder="örn. Arka rafta koli"></div>
          <div class="form-actions"><button type="button" class="secondary" data-kapat>Kapat</button><button type="submit">Adedi düzelt</button></div></form>`
          : '<div class="modal-actions"><button type="button" class="secondary" data-kapat>Kapat</button></div>'}`);
      modal.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(modal));
      modal.querySelector('#raf-duzelt')?.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        try {
          await Api.post(`/api/raf-sayim/${sayim.id}/duzeltme`, {
            ilac_id: ilacId, sayilan: Number(modal.querySelector('#raf-d-adet').value), gerekce: modal.querySelector('#raf-d-gerekce').value.trim()
          });
          UI.closeModal(modal);
          UI.toast('Adet düzeltildi', 'success');
          await yukle();
        } catch (err) { UI.toast(err.message, 'error'); }
      }));
    }
    // Açık sayımda önce SSE canlı akış açılır; bağlantı koparsa kontrollü sorgulamaya (5s/30s) düşer.
    // SSE aktifken de cihaz kopukluk eşikleri için 15 saniyede bir hafif tazeleme yapılır.
    (async () => {
      try { await yukle(); } catch (err) { UI.toast(err.message, 'error'); return; }
      if (sayim.durum === 'acik' && kutu.isConnected) {
        if (canliAcik) sseBaslat();
        sureTimer = setInterval(sureGuncelle, 1000);
      }
      while (sayim.durum === 'acik' && kutu.isConnected) {
        const onBekle = canliAcik && canliMod === 'sse' ? 15000 : 5000;
        await SayfaIsleri.yoklamaBekle(onBekle, 30000);
        if (!kutu.isConnected) {
          sseKapat();
          if (sureTimer) { clearInterval(sureTimer); sureTimer = null; }
          return;
        }
        try { await yukle(); } catch { /* Bir sonraki turda yeniden denenir. */ }
      }
      sseKapat();
      if (sureTimer) { clearInterval(sureTimer); sureTimer = null; }
    })();
  }

  async function sayimiAc(container, id) {
    const kaydetZamanlayicilari = new Map();
    const s = await Api.get(`/api/sayimlar/${id}?limit=100`);
    const acik = s.durum === 'acik';
    const kor = Boolean(s.kor);
    container.innerHTML = `
      <div class="toolbar">
        <button class="secondary" id="sayim-geri">← Sayımlar</button>
        <h3 style="margin:0">Sayım #${s.id} ${DURUM[s.durum]}</h3>
        <span class="form-ipucu" style="margin:0">${kapsamMetni(s.kapsam)} · ${UI.tarih(s.baslangic)}</span>
        <div class="spacer"></div>
        ${!kor && s.durum !== 'iptal' ? `<details class="satir-menu islem-menu" id="sayim-rapor" data-kaydirirken-konumla><summary>${WebDil.t('Sonuç raporu')}</summary><div class="satir-menu-liste">
          <a class="dugme secondary" href="/api/raf-sayim/${s.id}/sonuc-raporu?format=pdf" download>${WebDil.t('PDF indir')}</a>
          <a class="dugme secondary" href="/api/raf-sayim/${s.id}/sonuc-raporu?format=xlsx" download>${WebDil.t('Excel indir')}</a>
        </div></details>` : ''}
        ${acik && !kor ? '<button class="danger" id="sayim-iptal">İptal Et</button><button id="sayim-tamamla">Farkları Onayla ve Stoğu Güncelle</button>' : ''}
      </div>
      ${s.durum === 'tamamlandi' && s.onay_zamani ? `<p class="form-ipucu">Onaylayan: ${UI.esc(s.onaylayan_adi || '-')} · ${UI.tarih(s.onay_zamani)}</p>` : ''}
      <div class="stat-row" id="sayim-ozet"></div>
      <div class="card" id="sayim-raf" hidden></div>
      ${
        acik
          ? `<div class="card">
              <div class="form-grid">
                <div class="span-2"><label for="sayim-barkod">Barkod / Karekod Okut (her okutma +1)</label><input id="sayim-barkod" placeholder="Okutun ve Enter" autofocus /></div>
                <div class="span-2"><label for="sayim-ara">Listede Ara</label><input id="sayim-ara" placeholder="Ürün adı..." /></div>
              </div>
            </div>`
          : ''
      }
      <div class="card">
        <table>
          <thead><tr><th>Ürün</th><th>Barkod</th>${kor ? '' : '<th class="num">Sistem Stoğu</th>'}<th class="num">Sayılan</th>${kor ? '' : '<th>Fark</th><th class="num">Fark Değeri</th>'}</tr></thead>
          <tbody id="sayim-tbody"></tbody>
        </table>
        <div class="toolbar"><button class="secondary" id="sayim-once">Önceki</button><span id="sayim-sayfa" role="status"></span><button class="secondary" id="sayim-sonra">Sonraki</button></div>
      </div>
      ${s.durum !== 'iptal' ? `<div class="card">
        <label for="sayim-its-dosya">${WebDil.t('İTS stok dosyasıyla karşılaştır')}</label>
        <div class="toolbar"><input type="file" id="sayim-its-dosya" accept=".csv,.txt,.tsv,text/csv,text/plain">
        <button type="button" class="secondary" id="sayim-its-karsilastir">${WebDil.t('Karşılaştır')}</button></div>
        <div id="sayim-its-sonuc"></div>
        <details id="sayim-uts" ${s.uts_listesi_var ? 'open' : ''}><summary>${WebDil.t('Tıbbi cihazları ÜTS stok dosyasıyla karşılaştır')}</summary>
          <p class="form-ipucu">${WebDil.t('CSV dosyasında başlık satırı, ürün numarası ve seri ya da lot numarası olmalı.')}</p>
          <div class="toolbar"><input type="file" id="sayim-uts-dosya" aria-label="${WebDil.t('ÜTS stok dosyası')}" accept=".csv,.txt,.tsv,text/csv,text/plain">
          <button type="button" class="secondary" id="sayim-uts-karsilastir">${WebDil.t('Karşılaştır')}</button></div>
          <div id="sayim-uts-sonuc"></div>
        </details>
      </div>` : ''}
    `;

    SayfaIsleri.ustEylem?.(container);
    const itsSonuc = container.querySelector('#sayim-its-sonuc');
    const itsUrl = `/api/sayimlar/${s.id}/its-karsilastir`;
    function itsSonucuCiz(veri) {
      if (!itsSonuc?.isConnected) return;
      const gruplar = { eslesen: 'Eşleşen', rafta_var: 'Rafta var, İTS’de yok', its_var: 'İTS’de var, rafta yok' };
      const esc = (v) => UI.esc(v || '—');
      itsSonuc.innerHTML = `
        <p>${WebDil.t('Karşılaştırma İTS bildirimi oluşturmaz.')}</p>
        ${veri.kapsam_disi ? `<p>${WebDil.t('Sayım kapsamı dışında kalan kutular')} ${veri.kapsam_disi}</p>` : ''}
        ${veri.tibbi_cihaz ? `<p>${WebDil.t('{n} tıbbi cihaz kutusu İTS’de aranmadı; ÜTS dosyasıyla karşılaştırın.', { n: veri.tibbi_cihaz })}</p>` : ''}
        <p><a class="hap-link" href="${itsUrl}?format=csv">${WebDil.t('CSV indir')}</a>
          <a class="hap-link" href="#kamu-baglanti" data-its-elle>${WebDil.t('Elle bildirim formunu aç')}</a></p>
        ${Object.entries(gruplar).map(([alan, etiket]) => `<details ${alan === 'eslesen' ? '' : 'open'}>
          <summary>${WebDil.t(etiket)} · ${veri[alan].length}</summary>
          <div class="tablo-kaydir"><table><thead><tr><th>${WebDil.t('Ürün')}</th><th>GTIN</th><th>${WebDil.t('Seri no')}</th></tr></thead>
          <tbody>${veri[alan].slice(0, 100).map((k) => `<tr><td>${esc(k.ilac_adi)}</td><td>${esc(k.gtin)}</td><td>${esc(k.seri_no)}</td></tr>`).join('')}</tbody></table></div>
          ${veri[alan].length > 100 ? `<p>${WebDil.t('Tüm kutular CSV dosyasında yer alır.')}</p>` : ''}
        </details>`).join('')}`;
      itsSonuc.querySelector('[data-its-elle]').addEventListener('click', () => {
        try { sessionStorage.setItem('eczam:its-elle', '1'); } catch { /* Depolama kapali olabilir. */ }
      });
    }
    container.querySelector('#sayim-its-karsilastir')?.addEventListener('click', UI.kilitli(async (e) => {
      const dugme = e.currentTarget;
      const dosya = container.querySelector('#sayim-its-dosya').files[0];
      if (!dosya || dosya.size > 7 * 1024 * 1024) return UI.toast('En fazla 7 MB büyüklüğünde bir İTS dosyası seçin', 'error');
      dugme.disabled = true;
      try { itsSonucuCiz(await Api.post(itsUrl, { metin: await dosya.text() })); }
      catch (err) { UI.toast(err.message, 'error'); }
      finally { dugme.disabled = false; }
    }));
    const utsSonuc = container.querySelector('#sayim-uts-sonuc');
    const utsUrl = `/api/sayimlar/${s.id}/uts-karsilastir`;
    function utsSonucuCiz(veri) {
      if (!utsSonuc?.isConnected) return;
      const gruplar = {
        adet_farkli: 'Adet farklı', skt_farkli: 'SKT farklı', sayimda_var: 'Sayımda var, ÜTS’de yok', uts_var: 'ÜTS’de var, sayımda yok',
        lot_okunmadi: 'Lot numarası okunmadı', eslesen: 'Eşleşen'
      };
      const esc = (v) => UI.esc(v || '—');
      const tarihler = (v) => (v ? v.split(', ').map((g) => UI.tarih(g)).join(', ') : '—');
      const satirNotu = (k) => [
        k.urun_duzeyi && WebDil.t('Lot okunmadı, yalnız ürün toplamı karşılaştırıldı'),
        k.urun_duzeyi && WebDil.t('ÜTS’deki lot/seri: {lotlar}', { lotlar: k.uts_lot }),
        k.urun_uts != null && (!k.urun_duzeyi || k.urun_sayilan !== k.sayilan) && WebDil.t('Ürün toplamı: sayılan {n}, ÜTS {m}', { n: k.urun_sayilan, m: k.urun_uts })
      ].filter(Boolean).map((metin) => `<br><small>${UI.esc(metin)}</small>`).join('');
      const notlar = [
        [veri.eslesen.filter((k) => k.urun_duzeyi).length, 'Eşleşen {n} üründe lot okunmadı; yalnız ürün toplamı karşılaştırıldı.'],
        [veri.kapsam_disi, 'Sayım kapsamı dışında kalan ÜTS kaydı: {n}'],
        [veri.bilinmeyen, '{n} kutu katalogda olmadığı ya da kapsam dışı kaldığı için karşılaştırılmadı.'],
        [veri.gtin_disi, 'Ürün numarası barkod olmayan {n} ÜTS kaydı karşılaştırılmadı.']
      ].filter(([n]) => n);
      utsSonuc.innerHTML = `
        <p>${WebDil.t('Karşılaştırma ÜTS bildirimi oluşturmaz.')}</p>
        ${notlar.map(([n, metin]) => `<p>${WebDil.t(metin, { n })}</p>`).join('')}
        <p><a class="hap-link" href="${utsUrl}?format=csv">${WebDil.t('CSV indir')}</a></p>
        ${Object.entries(gruplar).filter(([alan]) => alan !== 'lot_okunmadi' || veri[alan].length).map(([alan, etiket]) => `<details ${alan === 'eslesen' || !veri[alan].length ? '' : 'open'}>
          <summary>${WebDil.t(etiket)} · ${veri[alan].length}</summary>
          <div class="tablo-kaydir"><table><thead><tr><th>${WebDil.t('Ürün')}</th><th>${WebDil.t('Seri / Lot')}</th><th class="num">${WebDil.t('Sayılan')}</th><th class="num">${WebDil.t('ÜTS adedi')}</th><th>${WebDil.t('Sayılan SKT')}</th><th>${WebDil.t('ÜTS SKT')}</th></tr></thead>
          <tbody>${veri[alan].slice(0, 100).map((k) => `<tr><td>${esc(k.ilac_adi)}<br><small>${esc(k.gtin)}</small>${satirNotu(k)}</td><td>${esc([k.seri_no, k.parti_no].filter(Boolean).join(' / '))}</td><td class="num">${k.sayilan}</td><td class="num">${k.uts_adet ?? '—'}</td><td>${tarihler(k.skt)}</td><td>${tarihler(k.uts_skt)}</td></tr>`).join('')}</tbody></table></div>
          ${veri[alan].length > 100 ? `<p>${WebDil.t('Tüm kayıtlar CSV dosyasında yer alır.')}</p>` : ''}
        </details>`).join('')}`;
    }
    container.querySelector('#sayim-uts-karsilastir')?.addEventListener('click', UI.kilitli(async (e) => {
      const dugme = e.currentTarget;
      const dosya = container.querySelector('#sayim-uts-dosya').files[0];
      if (!dosya || dosya.size > 7 * 1024 * 1024) return UI.toast(WebDil.t('En fazla 7 MB büyüklüğünde bir ÜTS dosyası seçin'), 'error');
      dugme.disabled = true;
      try {
        // Excel'in Türkçe CSV'si UTF-8 değildir; başlıklar bozulursa sütunlar tanınmaz
        const ham = await dosya.arrayBuffer();
        let metin;
        try { metin = new TextDecoder('utf-8', { fatal: true }).decode(ham); } catch { metin = new TextDecoder('windows-1254').decode(ham); }
        utsSonucuCiz(await Api.post(utsUrl, { metin }));
      } catch (err) { UI.toast(err.message, 'error'); }
      finally { dugme.disabled = false; }
    }));
    if (s.uts_listesi_var && utsSonuc) Api.get(utsUrl).then(utsSonucuCiz).catch((err) => UI.toast(err.message, 'error'));

    if (s.its_listesi_var && itsSonuc) Api.get(itsUrl).then(itsSonucuCiz).catch((err) => UI.toast(err.message, 'error'));

    const ozetCiz = () => {
      const { sayilan_urun, toplam_urun, fazla, eksik, fark_degeri } = s.ozet;
      document.getElementById('sayim-ozet').innerHTML = kor
        ? `<div class="stat-tile"><div class="label">Sayılan Ürün</div><div class="value">${sayilan_urun} / ${toplam_urun}</div></div>`
        : `
        <div class="stat-tile"><div class="label">Sayılan Ürün</div><div class="value">${sayilan_urun} / ${toplam_urun}</div></div>
        <div class="stat-tile"><div class="label">Fazla Çıkan</div><div class="value">${fazla}</div></div>
        <div class="stat-tile"><div class="label">Eksik Çıkan</div><div class="value">${eksik}</div></div>
        <div class="stat-tile"><div class="label">Net Fark (alış)</div><div class="value">${UI.tl(fark_degeri)}</div></div>`;
    };

    const yenidenRozeti = (u) => acik && u.yeniden_sayim
      ? `<span class="badge warn" style="white-space:normal">! Yeniden sayın${u.yeniden_sayim_nedeni ? ': ' + UI.esc(u.yeniden_sayim_nedeni) : ''}. Bütün raflardaki toplamı yazın.</span>` : '';
    const tabloCiz = () => {
      const satirlar = s.urunler;
      document.getElementById('sayim-tbody').innerHTML = satirlar.length
        ? satirlar
            .map(
              (u) => `<tr data-satir="${u.id}">
                <td>${UI.esc(u.ad)}<div class="sayim-yeniden">${yenidenRozeti(u)}</div></td>
                <td>${UI.esc(u.barkod || '-')}</td>
                ${kor ? '' : `<td class="num">${s.durum === 'tamamlandi' ? u.kapanis_stok : u.sistem_stok}</td>`}
                <td class="num">${
                  acik
                    ? `<input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="0" max="1000000" class="sayim-adet" aria-label="${UI.esc(WebDil.t('{ad} sayılan adet', { ad: u.ad }))}" data-ilac="${u.id}" value="${u.sayilan ?? ''}" style="width:90px" />`
                    : u.sayilan
                }</td>
                ${kor ? '' : `<td class="sayim-fark">${farkHucre(u)}</td><td class="num sayim-deger">${u.fark ? UI.tl(u.fark * u.alis_fiyati) : '-'}</td>`}
              </tr>`
            )
            .join('')
        : `<tr><td colspan="${kor ? 3 : 6}" class="empty-state">Ürün yok</td></tr>`;
    };

    const satiriGuncelle = (u, r, eklendi = false) => {
      u.sayilan = r.sayilan;
      u.yeniden_sayim = r.yeniden_sayim ? 1 : 0;
      if (!u.yeniden_sayim) u.yeniden_sayim_nedeni = null;
      // Elle yazilan adet o anki rafi gosterir: sonraki hareket sifirdan baslar. Ustune eklenen okumada korunur.
      const tr = container.querySelector(`tr[data-satir="${u.id}"]`);
      if (!kor) {
        if (!eklendi) u.sonraki = 0;
        u.fark = u.sayilan == null ? null : Math.max(0, u.sayilan + (u.sonraki || 0)) - u.sistem_stok;
        if (tr) {
          tr.querySelector('.sayim-fark').innerHTML = farkHucre(u);
          tr.querySelector('.sayim-deger').textContent = u.fark ? UI.tl(u.fark * u.alis_fiyati) : '-';
        }
      }
      if (tr) {
        tr.querySelector('.sayim-yeniden').innerHTML = yenidenRozeti(u);
        const inp = tr.querySelector('.sayim-adet');
        if (inp && document.activeElement !== inp) inp.value = u.sayilan ?? '';
      }
    };

    ozetCiz();
    tabloCiz();
    rafIzle(container, s, () => ozetiYenile());

    const tbody = container.querySelector('#sayim-tbody');
    const geri = container.querySelector('#sayim-once');
    const ileri = container.querySelector('#sayim-sonra');
    const sayfa = container.querySelector('#sayim-sayfa');
    const ara = container.querySelector('#sayim-ara');
    let offset = 0;
    let istek = 0;
    let aramaTimer;
    function sayfayiGoster() {
      geri.disabled = offset === 0;
      ileri.disabled = offset + 100 >= s.toplam;
      sayfa.textContent = s.toplam ? `${offset + 1}–${Math.min(offset + 100, s.toplam)} / ${s.toplam}` : '0 ürün';
    }
    async function yukle(yeniOffset) {
      const numara = ++istek;
      const query = new URLSearchParams({ limit: '100', offset: String(yeniOffset), q: ara?.value || '' });
      try {
        const veri = await Api.get(`/api/sayimlar/${s.id}?` + query);
        if (numara !== istek || !tbody.isConnected) return;
        Object.assign(s, veri);
        offset = yeniOffset;
        tabloCiz();
        ozetCiz();
        sayfayiGoster();
      } catch (err) { UI.toast(err.message, 'error'); }
    }
    async function ozetiYenile() {
      const { ozet } = await SayfaIsleri.istek(container, () => Api.get(`/api/sayimlar/${s.id}?limit=1`));
      if (!tbody.isConnected) return;
      s.ozet = ozet;
      ozetCiz();
    }
    geri.onclick = () => yukle(offset - 100);
    ileri.onclick = () => yukle(offset + 100);
    sayfayiGoster();

    document.getElementById('sayim-geri').addEventListener('click', () => rotayiRenderEt());
    if (!acik) return;
    ara.oninput = () => {
      clearTimeout(aramaTimer);
      aramaTimer = setTimeout(() => yukle(0), 180);
    };
    tbody.addEventListener('input', (e) => {
      if (!e.target.classList.contains('sayim-adet')) return;
      const ilacId = Number(e.target.dataset.ilac);
      const u = s.urunler.find((x) => x.id === ilacId);
      const deger = e.target.value === '' ? null : Number(e.target.value);
      kaydetZamanlayicilari.get(ilacId)?.();
      if (SayiAlani.hatali(e.target)) return; // "1." bitmemiş ya da okunamayan yazım: boş ya da yanlış adet kaydedilmez
      SayfaIsleri.izle(container, async () => {
        const kaydet = await new Promise((resolve) => {
          const zaman = setTimeout(() => {
            kaydetZamanlayicilari.delete(ilacId);
            resolve(true);
          }, 300);
          kaydetZamanlayicilari.set(ilacId, () => {
            clearTimeout(zaman);
            resolve(false);
          });
        });
        if (!kaydet) return false;
        const r = await SayfaIsleri.istek(container, () => Api.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: ilacId, sayilan: deger }));
        if (tbody.isConnected) satiriGuncelle(u, r);
        await ozetiYenile();
      }).catch((err) => UI.toast(err.message, 'error'));
    });

    document.getElementById('sayim-barkod').addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const kod = e.target.value.trim();
      e.target.value = '';
      if (!kod) return;
      try {
        await import('/mobil/gs1.js');
        if (globalThis.EczamGS1.karekodMu(kod)) {
          const r = await Api.put(`/api/sayimlar/${s.id}/karekod`, { karekodlar: [kod] });
          const k = r.sonuclar[0];
          const satir = s.urunler.find((x) => x.id === k.ilac_id);
          if (satir && tbody.isConnected) {
            satiriGuncelle(satir, k, true);
          }
          if (k.yeniden_sayim) await yukle(offset);
          else await ozetiYenile();
          if (s.its_listesi_var || itsSonuc?.querySelector('a')) itsSonucuCiz(await Api.get(itsUrl));
          if (utsSonuc?.querySelector('a')) utsSonucuCiz(await Api.get(utsUrl));
          if (k.yeniden_sayim) return UI.toast(k.yeniden_sayim_mesaji, 'error');
          UI.toast(k.zaten_sayildi ? 'Bu kutu zaten sayıldı' : `${k.ilac_adi}: ${k.sayilan}`, k.zaten_sayildi ? '' : 'success');
          return;
        }
        const { satirlar: [urun] } = await Api.get('/api/ilaclar/ara?limit=1&barkod=' + encodeURIComponent(kod));
        if (!urun) {
          UI.toast(`Bu barkod sayım listesinde yok: ${kod}`, 'error');
          return;
        }
        const r = await Api.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: urun.id, sayilan: 1, arti: true });
        const satir = s.urunler.find((x) => x.id === urun.id);
        if (satir && tbody.isConnected) {
          satiriGuncelle(satir, r, true);
        }
        if (r.yeniden_sayim) {
          UI.toast(r.yeniden_sayim_mesaji, 'error');
          return await yukle(offset);
        }
        await ozetiYenile();
        UI.toast(`${urun.ad}: ${r.sayilan}`, 'success');
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });

    document.getElementById('sayim-tamamla')?.addEventListener('click', UI.kilitli(async () => {
      if (SayiAlani.engel(tbody)) return;
      const { sayilan_urun, fazla, eksik } = s.ozet;
      const mesaj = WebDil.t('{sayilan} ürün sayıldı, {fark} üründe fark var. Stoklar sayılan adetlere göre düzeltilecek (sayımdan sonraki satış ve girişler hesaba katılır) ve her fark "sayım farkı" hareketi olarak kaydedilecek. Onaylıyor musunuz?', {
        sayilan: sayilan_urun, fark: fazla + eksik
      });
      try {
        const son = await Api.get(`/api/sayimlar/${s.id}?limit=1`);
        const skt = son.skt_inceleme === true;
        const uyari = skt ? WebDil.t('SKT uyarılarını ve kullanılabilir adetleri kontrol ederek stok farklarını onaylayın.') + ' ' : '';
        const geriCagirma = (son.geri_cagirma || []).map((u) => u + ' ').join('');
        if (!(await UI.onay(geriCagirma + uyari + mesaj, { tehlikeli: true }))) return;
        await Api.post(`/api/sayimlar/${s.id}/tamamla`, { skt_incelendi: skt, surum: son.surum });
        UI.toast('Sayım onaylandı, stoklar düzeltildi', 'success');
        sayimiAc(container, s.id);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    document.getElementById('sayim-iptal')?.addEventListener('click', UI.kilitli(async () => {
      if (!(await UI.onay('Sayım iptal edilsin mi? Stoklara dokunulmaz.'))) return;
      await Api.post(`/api/sayimlar/${s.id}/iptal`, {});
      rotayiRenderEt();
    }));
  }

  const view = {
    async render(container) {
      const [sayimlar, kategoriler] = await Promise.all([Api.get('/api/sayimlar'), Api.get('/api/ilaclar/filtreler')]);
      const acik = sayimlar.find((s) => s.durum === 'acik');
      container.innerHTML = `
        ${acik
          ? `<p>Açık bir sayım var (#${acik.id}). <button data-ac="${acik.id}">Devam Et</button></p>`
          : '<div class="sayfa-ustu-eylem"><button type="button" data-form-ac="sayim-panel">Yeni Sayım</button></div>'}
        <p class="form-ipucu">Sayım tamamlanınca yalnızca sayılan ürünlerin stoğu düzeltilir. Fazlalar "sayım" partisi olarak girer, eksikler SKT'si en yakın partiden düşer.</p>
        <div class="card">
          <h3>Geçmiş Sayımlar</h3>
          <table>
            <thead><tr><th>No</th><th>Başlangıç</th><th>Durum</th><th>Kapsam</th><th class="num">Sayılan</th><th class="num">Farklı</th><th class="num">Fark Değeri</th><th>Sayan</th><th></th></tr></thead>
            <tbody>${
              sayimlar.length
                ? sayimlar
                    .map(
                      (s) => `<tr>
                        <td>#${s.id}</td>
                        <td>${UI.tarih(s.baslangic)}</td>
                        <td>${DURUM[s.durum]}</td>
                        <td>${kapsamMetni(s.kapsam ? JSON.parse(s.kapsam) : null)}</td>
                        <td class="num">${s.sayilan_urun}</td>
                        <td class="num">${s.durum === 'tamamlandi' ? s.farkli_urun : '-'}</td>
                        <td class="num">${s.durum === 'tamamlandi' ? UI.tl(s.fark_degeri) : '-'}</td>
                        <td>${UI.esc(s.kullanici_adi || '-')}</td>
                        <td class="actions-col"><button class="secondary" data-ac="${s.id}">${s.durum === 'acik' ? 'Devam Et' : 'Görüntüle'}</button></td>
                      </tr>`
                    )
                    .join('')
                : '<tr><td colspan="9" class="empty-state">Henüz sayım yapılmadı</td></tr>'
            }</tbody>
          </table>
        </div>
        ${acik ? '' : `<section class="form-panel" id="sayim-panel" data-baslik="Yeni Sayım" hidden>
          <form id="sayim-form" class="form-grid">
            <div>
              <label for="sayim-kapsam">Kapsam</label>
              <select id="sayim-kapsam" name="kapsam">
                <option value="">Tüm ürünler</option>
                <optgroup label="Ürün tipi">
                  ${Object.entries(UI.URUN_TIPLERI).map(([v, l]) => `<option value="tip:${v}">${l}</option>`).join('')}
                </optgroup>
                <optgroup label="Kategori">
                  ${kategoriler.map((k) => `<option value="kat:${UI.esc(k)}">${UI.esc(k)}</option>`).join('')}
                </optgroup>
              </select>
            </div>
            <div><label for="sayim-tur">${WebDil.t('Sayım türü')}</label><select id="sayim-tur" name="tur"><option value="adet">${WebDil.t('Adet')}</option><option value="karekod">${WebDil.t('Seri numaralı sayım')}</option></select></div>
            <div class="span-full"><label for="sayim-aciklama">Açıklama</label><input id="sayim-aciklama" name="aciklama" placeholder="örn. Yıl sonu sayımı" /></div>
            <div class="form-actions"><button type="submit">Sayımı Başlat</button></div>
          </form>
        </section>`}
      `;
      const ustMenu = SayfaIsleri.ustEylem?.(container) || container;
      const yeni = ustMenu.querySelector('[data-form-ac="sayim-panel"]');
      const panel = container.querySelector('#sayim-panel');
      if (panel) {
        panel.addEventListener('form-panel:acildi', () => yeni?.classList.add('secondary'));
        panel.addEventListener('form-panel:kapandi', () => yeni?.classList.remove('secondary'));
      }
      const form = document.getElementById('sayim-form');
      if (form) {
        form.addEventListener('submit', UI.kilitli(async (e) => {
          e.preventDefault();
          const kapsam = form.kapsam.value;
          const govde = { aciklama: form.aciklama.value || null, tur: form.tur.value };
          if (kapsam.startsWith('tip:')) govde.urun_tipi = kapsam.slice(4);
          if (kapsam.startsWith('kat:')) govde.kategori = kapsam.slice(4);
          try {
            const s = await Api.post('/api/sayimlar', govde);
            window.FormPanel?.kapat(form);
            sayimiAc(container, s.id);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
      }
      container.querySelectorAll('button[data-ac]').forEach((b) =>
        b.addEventListener('click', () => sayimiAc(container, Number(b.dataset.ac)))
      );
    }
  };

  Views.sayim = view;
})();
