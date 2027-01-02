(function () {
  // Medula'dan aktar: gelen sayfa, yapıştırılan metin ya da dosya → ön izleme → onay
  const { U, t, tl, tablo, alan } = Views.sgkOdeme;
  const PARA = new Set(['brut', 'indirim', 'katilim', 'hizmet', 'kdv', 'odenecek', 'odenen', 'kesinti', 'tutar', 'recete_tutari', 'gereken', 'yatirilan']);
  const TARIH = new Set(['fatura_tarihi', 'teslim_tarihi', 'tarih']);
  const EYLEM = { yeni: ['Yeni', 'ok'], degisti: ['Değişti', 'warn'], ayni: ['Değişiklik yok', 'muted'], engelli: ['Yazılamaz', 'danger'] };
  const GOSTERILEN = 300;

  const base64 = (dosya) => new Promise((coz, reddet) => {
    const o = new FileReader();
    o.onload = () => coz(String(o.result).split(',')[1] || '');
    o.onerror = () => reddet(new Error(WebDil.t('Dosya okunamadı')));
    o.readAsDataURL(dosya);
  });

  const saat = (iso) => UI.esc(WebDil.tarih(new Date(iso), true));
  function eslesmeHtml(e) {
    const p = [e.var ? `<span class="badge ok">${t('Eşleştirme geçerli')}</span> ${t('{saat} saatine kadar', { saat: WebDil.tarih(new Date(e.bitis), true) })}`
      : `<span class="badge warn">${t('Eşleştirme yok ya da süresi doldu')}</span> <a href="#recete-oku">${t('Reçete Oku ekranında yeni bağlantı oluşturun')}</a>`];
    if (e.var) p.push(`${t('Son gelen')}: ${e.son ? saat(e.son) : t('henüz yok')}`);
    if (e.son) p.push(`${t('Betik sürümü')}: ${UI.esc(e.betik || WebDil.t('1.1 ya da daha eski'))}`);
    return `<p data-eslesme>${p.join(' · ')}${e.betik_eski ? `<br><span class="badge danger">${t('Betik eski')}</span> ${t('Eczam {n} sürümünü bekliyor. Tampermonkey kodunu yeniden kopyalayın.', { n: e.beklenen_betik })}` : ''}</p>`;
  }
  // Sayfalanmış listenin gelen sayfaları: kaçı geldi, hangi aralık eksik
  function listelerHtml(gelen) {
    const gruplar = Map.groupBy ? Map.groupBy(gelen.filter((g) => g.liste && g.bas), (g) => g.liste) : new Map();
    return [...gruplar.values()].filter((l) => l[0].toplam > l[0].bit - l[0].bas + 1).map((l) => {
      const sirali = [...l].sort((a, b) => a.bas - b.bas);
      const eksik = [];
      let sira = 1;
      for (const s of sirali) { if (s.bas > sira) eksik.push(`${sira}-${s.bas - 1}`); sira = Math.max(sira, s.bit + 1); }
      if (sira <= sirali[0].toplam) eksik.push(`${sira}-${sirali[0].toplam}`);
      return `<p data-liste><b>${UI.esc(sirali[0].baslik || WebDil.t('Medula sayfası'))}</b> · ${t('{n} sayfa geldi, toplam {toplam} kayıt', { n: l.length, toplam: sirali[0].toplam })}
        ${eksik.length ? `<br><span class="badge warn">${t('Eksik')}</span> ${UI.esc(eksik.join(', '))}` : ` <span class="badge ok">${t('Tamam')}</span>`}
        <button type="button" class="secondary" data-liste-onizle="${UI.esc(sirali.map((s) => s.id).join(' '))}">${t('Listeyi birlikte önizle')}</button></p>`;
    }).join('');
  }

  Views.sgkAktar = {
    async render(kap, { veri, yenile }) {
      let gelen = [];
      let es = null;
      try { [gelen, es] = await Promise.all([Api.get('/api/medula-kopru/gelen?tur=sayfa'), Api.get('/api/medula-kopru/durum')]); } catch { /* Köprü kapalıysa metin ve dosya yolu açık kalır. */ }
      if (!kap.isConnected) return;
      kap.innerHTML = `<h3>${t("Medula'dan aktar")}</h3>
        <p class="form-ipucu">${t('Medula ekranında fatura, kesinti ya da ek fatura sayfasını açıp "Fatura/ödeme sayfasını Eczam\'a gönder" düğmesine basın. Düğme yoksa Tampermonkey kodunu yeniden kopyalayın. İsterseniz sayfadaki metni yapıştırın ya da kaydettiğiniz dosyayı seçin.')}</p>
        ${es ? eslesmeHtml(es) : ''}
        <div data-gelen>${listelerHtml(gelen)}${gelen.length ? gelen.map((g) => `<p style="overflow-wrap:anywhere"><label style="font-weight:400"><input type="checkbox" data-birlestir="${UI.esc(g.id)}" style="width:auto"> ${UI.tarih(g.tarih)} · ${UI.esc(g.baslik || WebDil.t('Medula sayfası'))}${g.bas ? ` · ${g.bas}-${g.bit}${g.toplam ? ` / ${g.toplam}` : ''}` : ` · ${t('{n} satır', { n: g.satir })}`}${g.elle ? ` · ${t('başlıkları tanınmadı')}` : ''}</label>
            <button type="button" class="secondary" data-kopru="${UI.esc(g.id)}">${t('Önizle')}</button> <button type="button" class="danger" data-kaldir="${UI.esc(g.id)}">${t('Listeden kaldır')}</button></p>`).join('') + (gelen.length > 1 ? `<button type="button" class="secondary" data-birlikte disabled>${t('Seçilen sayfaları birlikte önizle')}</button> ` : '') : `<p class="empty-state">${t('Bekleyen Medula sayfası yok. Gönderilen sayfa 8 saat bekler.')}</p>`}
          <button type="button" class="secondary" data-gelen-yenile>${t('Gelenleri yenile')}</button></div>
        <form data-metin><label for="sgk-metin">${t('Medula sayfasından kopyalanan metin')}</label><textarea id="sgk-metin" rows="4"></textarea><button type="submit" class="secondary">${t('Metni önizle')}</button></form>
        <form data-dosya><label for="sgk-dosya">${t('Dosya (kaydedilmiş sayfa, PDF, Excel ya da CSV; en çok 6 MB)')}</label><input id="sgk-dosya" type="file" accept=".html,.htm,.pdf,.xls,.xlsx,.csv,.txt" required><button type="submit" class="secondary">${t('Dosyayı önizle')}</button></form>
        ${Views.medulaYardim.rehber('sayfa')}
        <div data-onizleme></div>`;
      const alanEl = kap.querySelector('[data-onizleme]');
      const faturalar = veri.donemler.flatMap((d) => d.gruplar.flatMap((g) => g.faturalar.map((f) => [f.id, `${d.donem} · ${WebDil.t(g.grup_adi)} · ${WebDil.t(f.tur_adi)}${f.dokum_no ? ' · ' + f.dokum_no : ''}`])));
      let istek = null;
      let on = null;
      let sira = 0;

      const deger = (ad, a) => (a.deger === null ? `<span class="badge danger">${UI.esc(a.ham)}</span>` : PARA.has(ad) ? tl(a.deger) : TARIH.has(ad) ? UI.tarih(a.deger)
        : ad === 'grup' ? t(veri.ayar.gruplar.find((g) => g.kod === a.deger)?.ad || a.deger) : ad === 'kesinti_turu' ? t(veri.kesinti_turleri[a.deger]) : UI.esc(a.deger));
      const degisimDeger = (d, x) => (x === null || x === undefined ? '—' : d.alan.endsWith('_kurus') ? tl(x) : t(x));

      function ciz() {
        const alanlar = [...new Set(on.satirlar.flatMap((s) => Object.keys(s.alanlar)))];
        const oranli = on.satirlar.some((s) => s.hesap?.oranli);
        const elleSatir = (s) => {
          const p = [];
          const eksik = (a) => !s.alanlar[a] || s.alanlar[a].deger === null || s.alanlar[a].etiket === 'Elle seçildi';
          if (['fatura', 'ek'].includes(on.tur)) {
            if (eksik('donem')) p.push(alan('donem', 'Dönem', s.alanlar.donem?.deger, { tip: 'month', ek: `data-duzelt="${s.no}"` }));
            if (eksik('grup')) p.push(alan('grup', 'Grup', s.alanlar.grup?.deger, { secenekler: [['', 'Seçin'], ...veri.ayar.gruplar.map((g) => [g.kod, g.ad])], ek: `data-duzelt="${s.no}"` }));
          }
          if (on.tur === 'kesinti') p.push(alan('kesinti_turu', 'Kesinti türü', s.alanlar.kesinti_turu?.deger || 'diger', { secenekler: Object.entries(veri.kesinti_turleri), ek: `data-duzelt="${s.no}"` }));
          if (s.fatura_sec || istek.duzeltme?.[s.no]?.fatura_id) p.push(alan('fatura_id', 'Fatura', istek.duzeltme?.[s.no]?.fatura_id, { secenekler: [['', 'Seçin'], ...faturalar], ek: `data-duzelt="${s.no}"` }));
          return p.join('');
        };
        alanEl.innerHTML = `<h3 tabindex="-1">${t('Önizleme')}: ${t(on.tur_adi || 'Sayfa türü seçilmedi')}</h3>
          <p><button type="button" class="secondary" data-rapor>${t('Sorun raporu')}</button></p>
          <p class="form-ipucu">${t('Henüz hiçbir şey kaydedilmedi. Her tutarın hangi başlıktan okunduğunu ve toplamları kontrol edin.')}${on.gizlenen ? ' ' + t('Kişisel bilgi sütunları okunmadı.') : ''}</p>
          <div class="form-grid">${alan('tur', 'Sayfa türü', on.tur || '', { secenekler: [['', 'Seçin'], ...Object.entries(on.sayfa_turleri)], ek: 'data-tur' })}
          ${on.tur === 'detay' ? alan('fatura_id', 'Reçetelerin faturası', istek.fatura_id || '', { secenekler: [['', 'Sayfadaki döküm no ile bul'], ...faturalar], ek: 'data-fatura' }) : ''}
          ${oranli ? alan('indirim', 'İndirim KDV oranı (%)', on.oranlar.indirim, { tip: 'oran', ek: 'data-oran min="0" max="100" step="0.01"' }) + alan('hizmet', 'Hizmet bedeli KDV oranı (%)', on.oranlar.hizmet, { tip: 'oran', ek: 'data-oran min="0" max="100" step="0.01"' }) : ''}</div>
          ${on.uyarilar.length ? `<ul class="form-ipucu" role="alert">${on.uyarilar.map((u) => `<li>${t(u)}</li>`).join('')}</ul>` : ''}
          ${on.kontroller.length ? tablo(['Kontrol', '#Sayfadaki toplam', '#Okunan', 'Sonuç'], on.kontroller.map((k) => `<tr><td>${t(k.ad)}</td><td class="num">${k.adet ? k.beklenen : tl(k.beklenen)}</td><td class="num">${k.adet ? k.hesaplanan : tl(k.hesaplanan)}</td><td><span class="badge ${k.tutuyor ? 'ok' : 'danger'}">${t(k.tutuyor ? 'Tutuyor' : 'Tutmuyor')}</span></td></tr>`)) : ''}
          ${on.sutunlar.length ? `<details ${on.sutunlar.some((c) => !c.alan && !c.gizli) ? 'open' : ''}><summary>${t('Sütun eşlemesi')}${on.hatirlandi ? ` · ${t('önceki seçiminiz kullanıldı')}` : ''}</summary>
            ${on.hatirlandi ? `<p><button type="button" class="danger" data-esleme-sil>${t('Hatırlanan seçimi sıfırla')}</button></p>` : ''}
            ${tablo(['Medula başlığı', 'Örnek satırlar', 'Eczam alanı'], on.sutunlar.map((c) => `<tr><td>${UI.esc(c.baslik)}${c.sorun ? `<br><small>${UI.esc(c.sorun)}</small>` : ''}</td><td>${(c.ornekler || [c.ornek]).map(UI.esc).join('<br>')}</td><td>${c.gizli ? t('Okunmadı') : `<select data-sutun="${c.i}" aria-label="${t('Eczam alanı')}: ${UI.esc(c.baslik)}"><option value="">${t('Kullanma')}</option>${on.alan_secenekleri.map((a) => `<option value="${a.kod}" ${a.kod === c.alan ? 'selected' : ''}>${t(a.ad)}</option>`).join('')}</select>`}</td></tr>`))}</details>` : ''}
          ${on.satirlar.length ? `<p><label><input type="checkbox" data-hepsi> ${t('Yazılabilen satırların hepsini seç')}</label></p>
            ${tablo(['Seç', 'Durum', ...alanlar.map((a) => (PARA.has(a) ? '#' : '') + (on.alan_adlari[a] || a)), 'Açıklama'], on.satirlar.slice(0, GOSTERILEN).map((s) => {
              const [ad, sinif] = EYLEM[s.eylem] || ['—', 'muted'];
              const secilir = ['yeni', 'degisti'].includes(s.eylem);
              return `<tr><td>${secilir ? `<input type="checkbox" data-satir="${s.no}" aria-label="${t('Satır {no}', { no: s.no + 1 })}" ${s.secili ? 'checked' : ''}>` : ''}</td><td><span class="badge ${sinif}">${t(ad)}</span></td>
                ${alanlar.map((a) => `<td class="${PARA.has(a) ? 'num' : ''}">${s.alanlar[a] ? `${deger(a, s.alanlar[a])}<br><small>${t(s.alanlar[a].etiket)}</small>` : '—'}</td>`).join('')}
                <td>${[...(s.degisim || []).map((d) => `${t(d.ad)}: ${degisimDeger(d, d.eski)} → <b>${degisimDeger(d, d.yeni)}</b>`),
                  ...(s.hesap?.oranli ? [`${t('KDV')}: ${tl(s.hesap.kdv_kurus)} · ${t('Ödenecek')}: <b>${tl(s.hesap.odenecek_kurus)}</b>`] : []),
                  ...s.farklar.map((f) => `<span class="badge danger">${t(f.ad)}</span> ${tl(f.beklenen)} ≠ ${tl(f.yazan)}`),
                  ...[...new Set([s.engel, s.dikkat, ...s.sorunlar].filter(Boolean))].map((x) => t(x))].join('<br>')}${elleSatir(s)}</td></tr>`;
            }))}
            ${on.satirlar.length > GOSTERILEN ? `<p class="form-ipucu">${t('İlk {n} satır gösteriliyor; seçim bütün satırları kapsar. Toplam: {toplam}', { n: GOSTERILEN, toplam: on.satirlar.length })}</p>` : ''}
            ${on.uyumsuz ? `<p><label><input type="checkbox" data-onay="uyumsuzluk_onayi"> ${t('Tutmayan toplamı ya da okunamayan alanı Medula ekranıyla karşılaştırdım')}</label></p>` : ''}
            ${oranli ? `<p><label><input type="checkbox" data-onay="oran_onayi"> ${t('KDV oranlarını kontrol ettim')}</label></p>` : ''}
            <button type="button" data-aktar></button>` : ''}`;
        sayiYaz();
      }
      const secilen = () => on.satirlar.filter((s) => s.secili).map((s) => s.no);
      function sayiYaz() {
        const b = alanEl.querySelector('[data-aktar]');
        if (!b) return;
        b.textContent = WebDil.t('Seçilen {n} satırı kaydet', { n: secilen().length });
        b.disabled = !secilen().length || [...alanEl.querySelectorAll('[data-onay]')].some((c) => !c.checked);
      }
      async function oku(yeni, odak = false) {
        istek = yeni;
        const no = ++sira;
        try {
          const v = await Api.post(U + '/oku', istek);
          if (no !== sira || !kap.isConnected) return;
          on = v;
          on.satirlar.forEach((s) => { s.secili = s.onerilen; });
          ciz();
          if (odak) alanEl.querySelector('h3').focus();
        } catch (err) {
          if (no === sira) UI.toast(err.message, 'error');
        }
      }
      kap.onsubmit = UI.kilitli(async (e) => {
        e.preventDefault();
        if (e.target.dataset.metin !== undefined) return oku({ metin: kap.querySelector('#sgk-metin').value }, true);
        const d = kap.querySelector('#sgk-dosya').files[0];
        if (!d) return;
        if (d.size > 6 * 1024 * 1024) return UI.toast(WebDil.t('Dosya 6 MB sınırını aşıyor'), 'error');
        try { await oku({ dosya: { ad: d.name, veri: await base64(d) } }, true); } catch (err) { UI.toast(err.message, 'error'); }
      });
      kap.onchange = (e) => {
        const h = e.target;
        if (h.dataset.tur !== undefined) return oku({ ...istek, tur: h.value || undefined, esleme: undefined, duzeltme: undefined });
        if (h.dataset.fatura !== undefined) return oku({ ...istek, fatura_id: Number(h.value) || undefined });
        if (h.dataset.oran !== undefined) return oku({ ...istek, oranlar: { ...on.oranlar, [h.name]: h.value } });
        if (h.dataset.sutun !== undefined) {
          const esleme = Object.fromEntries([...alanEl.querySelectorAll('[data-sutun]')].map((s) => [on.sutunlar[s.dataset.sutun].anahtar, s.value]));
          // Aynı alan iki sütundan okunmaz: yeni seçim eskisinin yerine geçer
          for (const k of Object.keys(esleme)) if (h.value && k !== on.sutunlar[h.dataset.sutun].anahtar && esleme[k] === h.value) esleme[k] = '';
          return oku({ ...istek, tur: on.tur, esleme });
        }
        if (h.dataset.duzelt !== undefined) {
          const n = h.dataset.duzelt;
          return oku({ ...istek, tur: on.tur, duzeltme: { ...istek.duzeltme, [n]: { ...istek.duzeltme?.[n], [h.name]: h.name === 'fatura_id' ? Number(h.value) || undefined : h.value } } });
        }
        if (h.dataset.satir !== undefined) on.satirlar[h.dataset.satir].secili = h.checked;
        if (h.dataset.birlestir !== undefined) { kap.querySelector('[data-birlikte]')?.toggleAttribute('disabled', birlesecek().length < 2); return; }
        if (h.dataset.hepsi !== undefined) {
          on.satirlar.forEach((s) => { s.secili = h.checked && ['yeni', 'degisti'].includes(s.eylem); });
          alanEl.querySelectorAll('[data-satir]').forEach((c) => { c.checked = on.satirlar[c.dataset.satir].secili; });
        }
        if (on) sayiYaz();
      };
      const birlesecek = () => [...kap.querySelectorAll('[data-birlestir]:checked')].map((c) => c.dataset.birlestir);
      const bastan = () => Views.sgkAktar.render(kap, { veri, yenile });
      const dene = (is) => is.catch((err) => UI.toast(err.message, 'error'));
      kap.onclick = UI.kilitli(async (e) => {
        const d = e.target.closest('button')?.dataset;
        if (d?.birlikte !== undefined) return oku({ kopru_idler: birlesecek() }, true);
        if (d?.listeOnizle) return oku({ kopru_idler: d.listeOnizle.split(' ') }, true);
        if (d?.kaldir) return dene(Api.del('/api/medula-kopru/gelen/' + d.kaldir).then(bastan));
        if (d?.rapor !== undefined) return dene(Api.post(U + '/rapor', istek).then(Views.medulaYardim.raporGoster));
        if (d?.eslemeSil !== undefined) return dene(Api.del(`${U}/esleme/${on.imza}`).then(() => oku({ ...istek, esleme: undefined }, true)));
        const k = e.target.closest('[data-kopru]');
        if (k) return oku({ kopru_id: k.dataset.kopru }, true);
        if (e.target.closest('[data-gelen-yenile]')) return Views.sgkAktar.render(kap, { veri, yenile });
        const a = e.target.closest('[data-aktar]');
        if (!a || a.disabled) return;
        a.disabled = true;
        try {
          const onaylar = Object.fromEntries([...alanEl.querySelectorAll('[data-onay]')].map((c) => [c.dataset.onay, c.checked]));
          const r = await Api.post(U + '/aktar', { ...istek, ...onaylar, secilen: secilen(), ozet: on.ozet });
          UI.toast(WebDil.t('{yeni} yeni, {degisti} değişen kayıt yazıldı', r), 'success');
          await yenile(r);
        } catch (err) {
          UI.toast(err.message, 'error');
          a.disabled = false;
          if (err.status === 409) await oku(istek);
        }
      });
    }
  };
})();
