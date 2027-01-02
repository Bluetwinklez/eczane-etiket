(function () {
  // SGK Alacakları: dönem × grup tablosu, beklenen ödemenin dökümü, kesintiler, fark, takvim ve ödemeler.
  // Altında Mali Kalemler kartı durur; Medula'dan aktarma sgkAktar.js, ödeme penceresi sgkOdeme.js içindedir.
  const O = Views.sgkOdeme;
  const { U, t, tl, num, tablo, alan, pencere, dugmeler, gonder, satisAc, faturaAdi, odemeAc } = O;
  const SEKMELER = [['alacak', 'Alacaklar'], ['dokum', 'Beklenen ödeme'], ['kesinti', 'Kesintiler'], ['fark', 'Fark raporu'], ['takvim', 'Ödeme takvimi'], ['odeme', 'Ödemeler'], ['aktar', "Medula'dan aktar"], ['ayar', 'Ayarlar']];
  const SINIF = { taslak: 'muted', teslim: 'warn', kismen: 'warn', odendi: 'ok', kalansiz: 'ok', fazla: 'danger', kapandi: 'muted', iptal: 'muted' };
  const ITIRAZ = { yok: ['İtiraz edilmedi', 'warn'], edildi: ['İtiraz edildi', 'warn'], kabul: ['Kabul edildi', 'ok'], ret: ['Reddedildi', 'danger'], kismen_iade: ['Kısmen geri ödendi', 'ok'], iade_edildi: ['Geri ödendi', 'ok'], geri_alindi: ['Geri alındı', 'muted'] };
  const YONTEM = { banka: 'Banka', mahsup: 'Mahsup', diger: 'Diğer' };
  const ADIM_ALANI = { brut: 'brut_kurus', indirim: 'indirim_kurus', katilim: 'katilim_kurus', hizmet: 'hizmet_kurus', kdv: 'kdv_kurus', odenen: 'odenen_kurus', kalan: 'kalan_kurus' };
  const GECMIS = { eklendi: 'Eklendi', duzeltildi: 'Düzeltildi', medula: "Medula'dan güncellendi", durum: 'Durum değişti', kesinti: 'Kesinti eklendi', kesinti_geri: 'Kesinti geri alındı', itiraz: 'İtiraz güncellendi' };
  const rozet = ([ad, sinif]) => `<span class="badge ${sinif}">${t(ad)}</span>`;
  const faturaRozet = (f) => rozet([f.durum_adi, SINIF[f.durum_kodu]]) + (f.gecikmis ? ` <span class="badge danger">${t('{gun} gün gecikti', { gun: f.gecikme_gun })}</span>` : '');
  const beklenenGun = (f) => (f.beklenen_gun ? UI.tarih(f.beklenen_gun) : '—');
  const cikti = (ad, sorgu = '') => `<p>${[['pdf', 'PDF indir'], ['xlsx', 'Excel indir'], ['csv', 'CSV indir']].map(([f, m]) => `<a class="hap-link" href="${U}/cikti/${ad}?format=${f}${sorgu}">${t(m)}</a>`).join(' ')}</p>`;
  const kutu = (ad, deger, sinif = '') => `<div class="stat-tile ${sinif}"><div class="label">${t(ad)}</div><div class="value">${deger}</div></div>`;
  const oncekiAy = () => { const d = new Date(UI.bugun().slice(0, 7) + '-15T12:00:00'); d.setMonth(d.getMonth() - 1); return UI.bugun(d).slice(0, 7); };

  Views.sgkAlacak = {
    async render(container, ctx) {
      const admin = ctx?.user?.rol === 'admin';
      const sorgu = ctx?.sorgu;
      let sekme = SEKMELER.some(([k]) => k === sorgu?.get('sekme')) ? sorgu.get('sekme') : 'alacak';
      let donem = /^20\d\d-(0[1-9]|1[0-2])$/.test(sorgu?.get('donem') || '') ? sorgu.get('donem') : null;
      const suz = { bas: '', bit: '', tur: '', grup: '' };
      let veri;
      container.innerHTML = `<div class="card" id="sgk-alacak"><div data-ozet></div>
        <div class="sekmeler" role="tablist" aria-label="${t('SGK Alacakları')}">${SEKMELER.map(([k, ad]) => `<button type="button" role="tab" id="sgk-s-${k}" aria-controls="sgk-panel" class="sekme" data-sekme="${k}">${t(ad)}</button>`).join('')}</div>
        <div id="sgk-panel" role="tabpanel" tabindex="-1"></div></div>
        <h2>${t('SGK Mali Kalemler')}</h2><div data-mali></div>`;
      const kap = container.querySelector('#sgk-panel');
      const mali = Views.sgkMali.render(container.querySelector('[data-mali]'));

      async function yukle() {
        veri = await Api.get(U);
        if (!container.isConnected) return;
        const o = veri.ozet;
        container.querySelector('[data-ozet]').innerHTML = `<div class="stat-row">
          ${kutu("SGK'dan beklenen (net)", tl(o.acik_net_kurus))}${kutu('Günü geçen', tl(o.gecikmis_kurus), o.gecikmis_kurus ? 'c-rose' : '')}
          ${kutu('Sıradaki ödeme', o.siradaki ? `${tl(o.siradaki.kurus)}<br><small>${UI.tarih(o.siradaki.gun)}</small>` : '—')}${kutu('Taslak (alacağa sayılmaz)', tl(o.taslak_kurus))}</div>
          ${o.bosta_kurus ? `<p role="status">${t('Faturaya dağıtılmamış SGK ödemesi var')}: <b>${tl(o.bosta_kurus)}</b></p>` : ''}`;
        await panel();
      }
      let sira = 0;
      async function panel() {
        container.querySelectorAll('[data-sekme]').forEach((b) => {
          const s = b.dataset.sekme === sekme;
          b.classList.toggle('aktif', s);
          b.setAttribute('aria-selected', String(s));
          b.tabIndex = s ? 0 : -1;
        });
        kap.setAttribute('aria-labelledby', 'sgk-s-' + sekme);
        kap.onclick = kap.onchange = kap.onsubmit = null;
        const no = ++sira;
        try {
          await PANELLER[sekme](() => no === sira && kap.isConnected);
        } catch (err) {
          if (no === sira && kap.isConnected) kap.innerHTML = `<p role="alert">${UI.esc(err.message)}</p><button type="button" class="secondary" data-yeniden>${t('Yeniden dene')}</button>`;
          kap.querySelector('[data-yeniden]')?.addEventListener('click', panel);
        }
      }

      const tarihUyarisi = () => (veri.ayar.odeme_gun === null ? `<p class="form-ipucu">${t('Ödeme günü ayarlanmadığı için beklenen tarih gösterilmiyor. Ayarlar sekmesinden kendi sözleşmenize göre girin ya da faturaya elle yazın.')}</p>` : '');

      const PANELLER = {
        async alacak() {
          const satirlar = veri.donemler.flatMap((d) => [
            ...d.gruplar.flatMap((g) => g.faturalar.map((f, i) => `<tr><td>${i ? '' : `<button type="button" class="secondary" data-dokum="${d.donem}">${UI.esc(d.donem)}</button>`}</td>
              <td><button type="button" class="secondary" data-fatura="${f.id}">${t(g.grup_adi)} · ${t(f.tur_adi)}${f.dokum_no ? ' · ' + UI.esc(f.dokum_no) : ''}</button></td>
              ${num(f.odenecek_kurus)}${num(f.etkin_kesinti_kurus)}${num(f.odenen_kurus)}${num(f.kalan_kurus)}<td>${beklenenGun(f)}</td><td>${faturaRozet(f)}</td></tr>`)),
            `<tr><td colspan="2"><b>${UI.esc(d.donem)} ${t('toplamı')}</b></td>${['kesilen_kurus', 'kesinti_kurus', 'odenen_kurus', 'kalan_kurus'].map((a) => `<td class="num"><b>${tl(d[a])}</b></td>`).join('')}<td></td><td></td></tr>`]);
          kap.innerHTML = `<div class="toolbar"><button type="button" data-yeni>${t('Fatura ekle')}</button><button type="button" class="secondary" data-ode>${t('Ödeme ekle')}</button>
            <button type="button" class="secondary" data-aktar>${t("Medula'dan aktar")}</button></div>${tarihUyarisi()}
            ${tablo(['Dönem', 'Fatura', '#Kesilen', '#Kesinti', '#Ödenen', '#Kalan', 'Beklenen gün', 'Durum'], satirlar, { bos: "Henüz SGK faturası yok. Medula'dan aktarın, elle ekleyin ya da kapattığınız SGK döneminden taslak oluşturun." })}
            ${satirlar.length ? `${cikti('alacaklar')}<h3>${t('Alacak yaşı')}</h3>${tablo(['Süre', '#Fatura', '#Tutar'], veri.yaslandirma.map((y) => `<tr><td>${t(y.ad)}</td><td class="num">${y.adet}</td>${num(y.kurus)}</tr>`))}` : ''}
            <details class="yardim"><summary>${t('Bu ekran nasıl kullanılır?')}</summary><ol>
              <li>${t("SGK dönemini kapatın ve fatura taslaklarını oluşturun ya da Medula fatura sayfasını aktarın.")}</li>
              <li>${t('Fatura teslim edilince durumunu "Teslim edildi" yapın. Taslak fatura alacak sayılmaz.')}</li>
              <li>${t('Kesinti sayfasını aktarın ya da kesintiyi elle ekleyin. İtiraz edip etmediğinizi işaretleyin.')}</li>
              <li>${t('Para bankaya gelince Banka Mutabakatı ekranında "SGK ödemesi" ile faturalara dağıtın.')}</li>
              <li>${t('Fark raporunda açıklanamayan tutar kalırsa Medula ekranıyla karşılaştırın; program neden uydurmaz.')}</li></ol></details>`;
          kap.onclick = (e) => {
            const b = e.target.closest('button');
            if (!b) return;
            if (b.dataset.fatura) return faturaAc(b.dataset.fatura);
            if (b.dataset.dokum) { donem = b.dataset.dokum; return git('dokum'); }
            if (b.dataset.yeni !== undefined) return faturaFormu();
            if (b.dataset.ode !== undefined) return odemeAc({ kaydedildi: yukle });
            if (b.dataset.aktar !== undefined) return git('aktar');
          };
        },

        async dokum(gecerli) {
          donem ||= veri.donemler[0]?.donem || oncekiAy();
          const v = await Api.get(`${U}/dokum/${donem}`);
          if (!gecerli()) return;
          kap.innerHTML = `<div class="toolbar"><div><label for="sgk-d-donem">${t('Fatura dönemi')}</label><input id="sgk-d-donem" class="ay-secici" type="month" value="${donem}" max="${UI.bugun().slice(0, 7)}"></div>
              <button type="button" class="secondary" data-gruplar>${t('Reçete grupları')}</button>
              <button type="button" class="secondary" data-yazdir>${t('Yazdır')}</button></div>
            <p class="form-ipucu">${t('Her satırın adına basınca o tutarı oluşturan fatura, kesinti ya da reçeteler açılır. Kayıtla açıklanamayan tutar ayrı satırda gösterilir.')}</p>
            ${v.gruplar.length ? `<div class="stat-row">${kutu('Bu dönemden beklenen', tl(v.toplam.beklenen_kurus))}${kutu('Ödenen', tl(v.toplam.odenen_kurus))}${kutu('Kalan', tl(v.toplam.kalan_kurus))}${kutu('Günü geçen', tl(v.toplam.gecikmis_kurus), v.toplam.gecikmis_kurus ? 'c-rose' : '')}</div>` : `<p class="empty-state">${t('Bu dönemde fatura ya da icmale dahil reçete yok')}</p>`}
            ${v.gruplar.map((g, gi) => `<section><h3>${t(g.grup_adi)} ${g.gecikmis_kurus ? rozet(['Günü geçti', 'danger']) : g.beklenen_gun ? `<small>${t('Beklenen gün')}: ${UI.tarih(g.beklenen_gun)}</small>` : ''}</h3>
              ${g.kaynak === 'recete' ? `<p class="form-ipucu">${t("Fatura henüz girilmedi. Tutarlar Eczam'daki Medula reçetelerinden hesaplandı.")}</p>` : g.taslak ? `<p class="form-ipucu">${t('Taslak fatura var; teslim edilmeden alacak sayılmaz.')}</p>` : ''}
              ${tablo(['Adım', '#Fatura', "#Eczam'daki reçeteler"], g.adimlar.map((a, ai) => `<tr${a.kod === 'adim_farki' ? ' class="sgk-fark"' : ''}><td>${a.isaret === -1 ? '− ' : a.isaret === 1 ? '+ ' : a.ara ? '= ' : ''}${a.kayitlar.length ? `<button type="button" class="secondary" data-adim="${gi}:${ai}">${t(a.ad)}</button>` : t(a.ad)}${a.eksik ? `<br><small>${t('Bazı faturalarda bu tutar yazılı değil')}</small>` : ''}</td>
                <td class="num">${a.ara ? `<b>${tl(a.kurus)}</b>` : tl(a.kurus)}</td><td class="num">${a.eczam_kurus === null ? '' : tl(a.eczam_kurus)}</td></tr>`))}
              <p><button type="button" class="secondary" data-karsilastir="${UI.esc(g.grup)}">${t('Reçeteleri karşılaştır')}</button></p></section>`).join('')}
            ${v.emekli_katilim ? `<h3>${t('Emekli ilaç katılım payı')}</h3><p>${t('Yatırılması gereken')}: <b>${tl(v.emekli_katilim.gereken_kurus)}</b> · ${t('Yatırılan')}: <b>${tl(v.emekli_katilim.yatirilan_kurus)}</b></p>` : ''}
            ${v.dahil_olmayan_recete ? `<p class="form-ipucu">${t('İcmale dahil olmayan {n} reçete toplama katılmadı.', { n: v.dahil_olmayan_recete })} <a href="#sgk-donem">${t('SGK Dönem Kapanışı')}</a></p>` : ''}`;
          kap.onchange = (e) => { if (e.target.id === 'sgk-d-donem' && e.target.value) { donem = e.target.value; panel(); } };
          kap.onclick = (e) => {
            const b = e.target.closest('button');
            if (b?.dataset.karsilastir) return receteAc(donem, b.dataset.karsilastir);
            if (b?.dataset.gruplar !== undefined) return grupAc(donem);
            if (b?.dataset.adim) { const [g, a] = b.dataset.adim.split(':'); return adimAc(v.gruplar[g], v.gruplar[g].adimlar[a]); }
            if (b?.dataset.yazdir !== undefined) {
              pencere(`<h3>${t('Beklenen SGK ödemesi')} · ${UI.esc(donem)}</h3>${v.gruplar.map((g) => `<h4>${t(g.grup_adi)}</h4><table><tbody>${g.adimlar.map((a) => `<tr><td>${t(a.ad)}</td>${num(a.kurus)}</tr>`).join('')}</tbody></table>`).join('')}
                <p>${t('Toplam beklenen')}: <b>${tl(v.toplam.beklenen_kurus)}</b> · ${t('Kalan')}: <b>${tl(v.toplam.kalan_kurus)}</b></p><div class="modal-actions"><button type="button" class="secondary" data-kapat>${t('Kapat')}</button></div>`, { genis: true, yazdir: true });
              window.print();
            }
          };
        },

        async kesinti(gecerli) {
          const s = new URLSearchParams(Object.entries(suz).filter(([, d]) => d)).toString();
          const v = await Api.get(`${U}/kesinti-raporu${s ? '?' + s : ''}`);
          if (!gecerli()) return;
          const T = v.toplam;
          kap.innerHTML = `<form class="toolbar" data-suz>${alan('bas', 'İlk tarih', suz.bas, { tip: 'date' })}${alan('bit', 'Son tarih', suz.bit, { tip: 'date' })}
              ${alan('tur', 'Kesinti türü', suz.tur, { secenekler: [['', 'Hepsi'], ...Object.entries(veri.kesinti_turleri)] })}${alan('grup', 'Grup', suz.grup, { secenekler: [['', 'Hepsi'], ...veri.ayar.gruplar.map((g) => [g.kod, g.ad])] })}
              <div class="form-actions"><button type="submit">${t('Göster')}</button></div></form>
            <div class="stat-row">${kutu('Kesinti', tl(T.kesinti_kurus))}${kutu('Geri ödenen', tl(T.iade_kurus))}${kutu('Geri ödenmesi beklenen', tl(T.iade_bekleyen_kurus))}${kutu('Net kesinti', tl(T.net_kurus))}</div>
            ${tablo(['Tarih', 'Kesinti', 'Fatura', 'Reçete no', '#Tutar', '#Net', 'İtiraz'], v.satirlar.map((k) => `<tr><td>${UI.tarih(k.tarih)}</td><td><button type="button" class="secondary" data-kesinti="${k.id}">${t(k.tur_adi)}</button>${k.neden ? `<br><small>${UI.esc(k.neden)}</small>` : ''}</td>
              <td>${faturaAdi(k)}</td><td>${k.recete_no ? UI.esc(k.recete_no) : '—'}</td>${num(k.tutar_kurus)}${num(k.etkin_kurus)}<td>${rozet(ITIRAZ[k.durum_kodu])}${k.itiraz_son_gun ? `<br><small>${t('İtiraz için son gün')}: ${UI.tarih(k.itiraz_son_gun)}</small>` : ''}</td></tr>`), { bos: 'Kesinti kaydı yok' })}
            ${v.satirlar.length ? `${cikti('kesintiler', s ? '&' + UI.esc(s) : '')}
              <h3>${t('Türe göre')}</h3>${tablo(['Tür', '#Adet', '#Kesinti', '#Geri ödenen', '#Net'], v.turler.map((x) => `<tr><td>${t(x.tur_adi)}</td><td class="num">${x.adet}</td>${num(x.kesinti_kurus)}${num(x.iade_kurus)}${num(x.net_kurus)}</tr>`))}
              <h3>${t('Aylara göre')}</h3>${tablo(['Ay', 'Tür', '#Adet', '#Kesinti', '#Net'], v.aylar.map((x) => `<tr><td>${UI.esc(x.ay)}</td><td>${t(x.tur_adi)}</td><td class="num">${x.adet}</td>${num(x.kesinti_kurus)}${num(x.net_kurus)}</tr>`))}
              <h3>${t('Tekrar eden nedenler')}</h3>${tablo(['Neden', '#Adet', '#Kesinti', '#Net'], v.tekrar_eden.map((x) => `<tr><td>${UI.esc(x.neden)}</td><td class="num">${x.adet}</td>${num(x.kesinti_kurus)}${num(x.net_kurus)}</tr>`), { bos: 'Aynı nedenle birden çok kesinti yok' })}
              <h3>${t('Faturadaki payı')}</h3>${tablo(['Fatura', '#Fatura tutarı', '#Kesinti', '#Pay'], v.faturalar.map((x) => `<tr><td><button type="button" class="secondary" data-fatura="${x.fatura_id}">${faturaAdi(x)}</button></td>${num(x.odenecek_kurus)}${num(x.kesinti_kurus)}<td class="num">${x.oran === null ? '—' : '%' + UI.esc(x.oran.toLocaleString(WebDil.yerel))}</td></tr>`))}` : ''}`;
          kap.onsubmit = (e) => { e.preventDefault(); Object.assign(suz, Object.fromEntries(new FormData(e.target))); panel(); };
          kap.onclick = (e) => {
            const b = e.target.closest('button');
            if (b?.dataset.kesinti) return kesintiAc(v.satirlar.find((k) => k.id === Number(b.dataset.kesinti)));
            if (b?.dataset.fatura) return faturaAc(b.dataset.fatura);
          };
        },

        async fark(gecerli) {
          const v = await Api.get(`${U}/fark-raporu`);
          if (!gecerli()) return;
          const A = ['beklenen_kurus', 'odenen_kurus', 'fark_kurus', 'kesinti_kurus', 'iade_bekleyen_kurus', 'bekleyen_kurus', 'aciklanamayan_kurus'];
          kap.innerHTML = `<p class="form-ipucu">${t('Beklenen − ödenen = kesinti + geri ödenmesi beklenen + ödemesi beklenen + açıklanamayan. Açıklanamayan tutar için kayıtlarda bir neden bulunamadı.')}</p>
            ${tablo(['Fatura', '#Beklenen', '#Ödenen', '#Fark', '#Kesinti', '#Geri ödenmesi beklenen', '#Ödemesi beklenen', '#Açıklanamayan', 'Medula ile fark'], v.satirlar.map((f) => `<tr><td><button type="button" class="secondary" data-fatura="${f.id}">${faturaAdi(f)}</button></td>${A.map((a) => (a === 'aciklanamayan_kurus' && f[a] ? `<td class="num"><span class="badge danger">${tl(f[a])}</span></td>` : num(f[a]))).join('')}
              <td>${[f.medula_odeme_farki_kurus ? `${t('Ödenen')}: ${tl(f.medula_odeme_farki_kurus)}` : '', f.medula_kesinti_farki_kurus ? `${t('Kesinti')}: ${tl(f.medula_kesinti_farki_kurus)}` : ''].filter(Boolean).join('<br>') || '—'}</td></tr>`),
              { bos: 'Teslim edilmiş SGK faturası yok', alt: `<tr><th>${t('Toplam')}</th>${A.map((a) => `<th class="num">${tl(v.toplam[a])}</th>`).join('')}<th></th></tr>` })}
            ${v.satirlar.length ? cikti('fark') : ''}`;
          kap.onclick = (e) => { const b = e.target.closest('[data-fatura]'); if (b) faturaAc(b.dataset.fatura); };
        },

        async takvim(gecerli) {
          const v = await Api.get(`${U}/takvim`);
          if (!gecerli()) return;
          const liste = (l) => `<ul>${l.map((f) => `<li><button type="button" class="secondary" data-fatura="${f.id}">${faturaAdi(f)}</button> ${tl(f.tutar_kurus)}${f.gecikme_gun ? ` · ${t('{gun} gün gecikti', { gun: f.gecikme_gun })}` : ''}</li>`).join('')}</ul>`;
          kap.innerHTML = `${tarihUyarisi()}<div class="stat-row">${kutu('Günü belli gelecek ödemeler', tl(v.toplam_kurus))}${kutu('Günü geçen', tl(v.gecikmis.toplam_kurus), v.gecikmis.toplam_kurus ? 'c-rose' : '')}${kutu('Günü belli olmayan', tl(v.tarihsiz.toplam_kurus))}</div>
            ${v.gecikmis.faturalar.length ? `<h3>${t('Günü geçen')}</h3>${liste(v.gecikmis.faturalar)}` : ''}
            ${v.aylar.map((a) => `<h3>${UI.esc(new Intl.DateTimeFormat(WebDil.yerel, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(a.ay + '-01T00:00:00Z')))} · ${tl(a.toplam_kurus)}</h3>${a.gunler.map((g) => `<h4>${UI.tarih(g.gun)} · ${tl(g.toplam_kurus)}</h4>${liste(g.faturalar)}`).join('')}`).join('')}
            ${v.tarihsiz.faturalar.length ? `<h3>${t('Günü belli olmayan')}</h3>${liste(v.tarihsiz.faturalar)}` : ''}
            ${v.aylar.length || v.gecikmis.faturalar.length || v.tarihsiz.faturalar.length ? cikti('takvim') : `<p class="empty-state">${t('Beklenen SGK ödemesi yok')}</p>`}`;
          kap.onclick = (e) => { const b = e.target.closest('[data-fatura]'); if (b) faturaAc(b.dataset.fatura); };
        },

        async odeme(gecerli) {
          const l = await Api.get(`${U}/odemeler`);
          if (!gecerli()) return;
          kap.innerHTML = `<div class="toolbar"><button type="button" data-ode>${t('Ödeme ekle')}</button><button type="button" class="secondary" data-mahsup>${t('Mahsup kaydı')}</button></div>
            ${tablo(['Tarih', 'Yöntem', '#Tutar', 'Faturalar', '#Dağıtılmamış', ''], l.map((o) => `<tr><td>${UI.tarih(o.tarih)}</td><td>${t(YONTEM[o.yontem])}${o.aciklama ? `<br><small>${UI.esc(o.aciklama)}</small>` : ''}</td>${num(o.tutar_kurus)}
              <td>${o.dagitimlar.map((d) => `<button type="button" class="secondary" data-fatura="${d.fatura_id}">${UI.esc(d.donem)} · ${t(veri.ayar.gruplar.find((g) => g.kod === d.grup)?.ad || d.grup)}</button> ${tl(d.tutar_kurus)}${d.kesinti_id ? ` (${t('kesinti geri ödemesi')})` : ''}`).join('<br>') || '—'}</td>${num(o.geri_alindi ? 0 : o.bosta_kurus)}
              <td>${o.geri_alindi ? rozet(ITIRAZ.geri_alindi) : `${o.bosta_kurus > 0 ? `<button type="button" class="secondary" data-dagit="${o.id}">${t('Dağıt')}</button> ` : ''}<button type="button" class="danger" data-geri="${o.id}">${t('Geri al')}</button>`}</td></tr>`), { bos: 'SGK ödemesi kaydı yok' })}`;
          kap.onclick = (e) => {
            const b = e.target.closest('button');
            if (!b) return;
            if (b.dataset.fatura) return faturaAc(b.dataset.fatura);
            if (b.dataset.ode !== undefined) return odemeAc({ kaydedildi: yukle });
            if (b.dataset.mahsup !== undefined) return odemeAc({ mahsup: true, kaydedildi: yukle });
            if (b.dataset.dagit) return odemeAc({ odeme: l.find((o) => o.id === Number(b.dataset.dagit)), kaydedildi: yukle });
            if (b.dataset.geri) return gerekceliYaz('Ödeme geri alınsın mı?', 'Ters kayıt yazılır; banka hareketi yeniden bekleyene döner.', (gerekce) => Api.post(`${U}/odemeler/${b.dataset.geri}/geri-al`, { gerekce }));
          };
        },

        async aktar() {
          await Views.sgkAktar.render(kap, { veri, yenile: async (r) => {
            sekme = r.tur === 'kesinti' ? 'kesinti' : r.tur === 'emekli' ? 'dokum' : 'alacak';
            await yukle();
          } });
        },

        async ayar() {
          const a = veri.ayar;
          const kapali = admin ? '' : 'disabled';
          kap.innerHTML = `<form>${admin ? '' : `<p class="form-ipucu">${t('Bu ayarları yalnız yönetici değiştirebilir.')}</p>`}
            <p class="form-ipucu">${t('Boş bırakılan süre için tarih gösterilmez. Süreleri yürürlükteki sözleşmenize göre siz girin; program varsayılan süre önermez.')}</p>
            <div class="form-grid">${alan('odeme_ay', 'Ödeme, dönemden kaç ay sonra', a.odeme_ay, { tip: 'number', ek: `min="0" max="12" ${kapali}` })}${alan('odeme_gun', 'Ödeme günü (ayın kaçı)', a.odeme_gun, { tip: 'number', ek: `min="1" max="31" ${kapali}` })}
              ${alan('son_teslim_gun', 'Son teslim günü (geçilirse ödeme bir ay kayar)', a.son_teslim_gun, { tip: 'number', ek: `min="1" max="31" ${kapali}` })}${alan('itiraz_gun', 'İtiraz süresi (gün)', a.itiraz_gun, { tip: 'number', ek: `min="1" max="365" ${kapali}` })}
              ${alan('indirim_kdv', 'Ek fatura: indirim KDV oranı (%)', a.indirim_kdv, { tip: 'oran', ek: `min="0" max="100" step="0.01" required ${kapali}` })}${alan('hizmet_kdv', 'Ek fatura: hizmet bedeli KDV oranı (%)', a.hizmet_kdv, { tip: 'oran', ek: `min="0" max="100" step="0.01" required ${kapali}` })}</div>
            ${alan('gruplar', 'Fatura grupları (her satıra "kod = ad")', a.gruplar.map((g) => `${g.kod} = ${g.ad}`).join('\n'), { tip: 'textarea', ek: `rows="8" ${kapali}` })}
            ${admin ? `<button type="submit">${t('Kaydet')}</button>` : ''}</form>`;
          kap.onsubmit = UI.kilitli(async (e) => {
            e.preventDefault();
            const d = Object.fromEntries(new FormData(e.target));
            d.gruplar = d.gruplar.split('\n').filter((s) => s.trim()).map((s) => { const [kod, ...ad] = s.split('='); return { kod: kod.trim(), ad: ad.join('=').trim() }; });
            try { await Api.put(`${U}/ayar`, d); UI.toast(WebDil.t('Kaydedildi'), 'success'); await yukle(); } catch (err) { UI.toast(err.message, 'error'); }
          });
        }
      };

      function git(k) { sekme = k; return panel(); }
      function gerekceliYaz(baslik, aciklama, is) {
        return new Promise((coz) => {
          const m = pencere(`<h3>${t(baslik)}</h3><p>${t(aciklama)}</p><form>${alan('gerekce', 'Gerekçe', '', { ek: 'maxlength="300" required' })}${dugmeler('Onayla')}</form>`);
          gonder(m, async (d) => { await is(d.gerekce); UI.toast(WebDil.t('Kaydedildi'), 'success'); await yukle(); coz(true); });
        });
      }

      // ---- Dökümdeki bir tutarın dayanağı ----
      async function adimAc(g, a) {
        const idler = new Set(a.kayitlar.filter((k) => k.tip === 'fatura').map((k) => k.id));
        const kes = new Set(a.kayitlar.filter((k) => k.tip === 'kesinti').map((k) => k.id));
        const sutun = ADIM_ALANI[a.kod] || 'odenecek_kurus';
        const faturalar = g.faturalar.filter((f) => idler.has(f.id));
        const receteSutun = a.kod === 'fatura' ? 'odenecek_kurus' : sutun;
        let receteler = [];
        let kesintiler = [];
        let faturaKayitlari = [];
        try {
          if (a.kayitlar.some((k) => k.tip === 'receteler')) receteler = (await Api.get(`${U}/receteler/${donem}?grup=${encodeURIComponent(g.grup)}`)).receteler.filter((r) => r.dahil);
          if (kes.size) kesintiler = (await Api.get(`${U}/kesinti-raporu`)).satirlar.filter((k) => kes.has(k.id));
          if (a.kod === 'odenen') faturaKayitlari = (await Promise.all(faturalar.map((f) => Api.get(`${U}/faturalar/${f.id}`)))).flatMap((f) => f.odemeler.map((o) => ({ ...o, ad: faturaAdi(f) })));
        } catch (err) { UI.toast(err.message, 'error'); return; }
        const m = pencere(`<h3>${t(g.grup_adi)} · ${t(a.ad)}</h3><p>${tl(a.kurus)}</p>
          ${faturalar.length ? `<h4>${t('Faturalar')}</h4>${tablo(['Fatura', '#Tutar'], faturalar.map((f) => `<tr><td><button type="button" class="secondary" data-fatura="${f.id}">${faturaAdi(f)}</button></td>${num(f[sutun])}</tr>`))}` : ''}
          ${faturaKayitlari.length ? `<h4>${t('Ödemeler')}</h4>${tablo(['Tarih', 'Fatura', '#Tutar'], faturaKayitlari.map((o) => `<tr><td>${UI.tarih(o.tarih)}</td><td>${o.ad}</td>${num(o.tutar_kurus)}</tr>`))}` : ''}
          ${kesintiler.length ? `<h4>${t('Kesintiler')}</h4>${tablo(['Tarih', 'Kesinti', 'Reçete no', '#Net'], kesintiler.map((k) => `<tr><td>${UI.tarih(k.tarih)}</td><td><button type="button" class="secondary" data-kesinti="${k.id}">${t(k.tur_adi)}</button> ${UI.esc(k.neden || '')}</td><td>${UI.esc(k.recete_no || '—')}</td>${num(k.etkin_kurus)}</tr>`))}` : ''}
          ${receteler.length ? `<h4>${t("Eczam'daki reçeteler")} (${receteler.length}) · ${tl(receteler.reduce((s, r) => s + (r[receteSutun] || 0), 0))}</h4>${receteTablosu(receteler, receteSutun)}` : ''}
          <div class="modal-actions"><button type="button" class="secondary" data-kapat>${t('Kapat')}</button></div>`, { genis: true });
        m.addEventListener('click', (e) => {
          const b = e.target.closest('button');
          if (b?.dataset.satis) satisAc(b.dataset.satis);
          if (b?.dataset.fatura) { UI.closeModal(m); faturaAc(b.dataset.fatura); }
          if (b?.dataset.kesinti) { UI.closeModal(m); kesintiAc(kesintiler.find((k) => k.id === Number(b.dataset.kesinti))); }
        });
      }
      const receteDugme = (r) => (r.satis_id ? `<button type="button" class="secondary" data-satis="${r.satis_id}">${UI.esc(r.recete_no)}</button>` : UI.esc(r.recete_no));
      const receteTablosu = (l, sutun) => tablo(['Reçete no', 'Alım tarihi', '#Tutar'], l.map((r) => `<tr><td>${receteDugme(r)}</td><td>${r.alim_tarihi ? UI.tarih(r.alim_tarihi) : '—'}</td>${num(r[sutun])}</tr>`));
      async function receteAc(d, grup) {
        let v;
        try { v = await Api.get(`${U}/receteler/${d}?grup=${encodeURIComponent(grup)}`); } catch (err) { UI.toast(err.message, 'error'); return; }
        const m = pencere(`<h3>${t('Reçete karşılaştırması')} · ${UI.esc(d)}</h3>
          ${tablo(['', "Eczam'daki reçeteler", "Medula'daki fatura"], [`<tr><td>${t('Reçete sayısı')}</td><td>${v.eczam.adet}</td><td>${v.medula.recete_sayisi ?? '—'}</td></tr>`, `<tr><td>${t('Ödenecek')}</td><td>${tl(v.eczam.odenecek_kurus)}</td><td>${tl(v.medula.odenecek_kurus)}</td></tr>`, `<tr><td>${t('Fark')}</td><td></td><td><b>${tl(v.fark_kurus)}</b></td></tr>`])}
          <p class="form-ipucu">${t("Eczam A ve B grubunu kayıtlardan ayırır. C ve diğer grupları \"Reçete grupları\" listesinden siz seçersiniz.")}</p>
          ${v.medula_listesi ? `<h4>${t("Medula'da var, Eczam'da yok")}</h4>${tablo(['Reçete no', '#Medula tutarı'], v.eczamda_yok.map((r) => `<tr><td>${UI.esc(r.recete_no)}</td>${num(r.medula_kurus)}</tr>`), { bos: 'Yok' })}
            <h4>${t("Eczam'da var, Medula listesinde yok")}</h4>${v.medulada_yok.length ? receteTablosu(v.medulada_yok, 'odenecek_kurus') : `<p>${t('Yok')}</p>`}
            <h4>${t('Tutarı farklı olanlar')}</h4>${tablo(['Reçete no', '#Medula tutarı', '#Eczam reçete toplamı', '#Eczam ödenecek'], v.farkli.map((r) => `<tr><td>${receteDugme(r)}</td>${num(r.medula_kurus)}${num(r.brut_kurus)}${num(r.odenecek_kurus)}</tr>`), { bos: 'Yok' })}`
            : `<p class="form-ipucu">${t("Reçete reçete karşılaştırmak için Medula'daki fatura reçete listesini \"Medula'dan aktar\" sekmesinden alın. Şimdilik yalnız toplamlar karşılaştırıldı.")}</p>`}
          <div class="modal-actions"><button type="button" class="secondary" data-kapat>${t('Kapat')}</button></div>`, { genis: true });
        m.addEventListener('click', (e) => { const b = e.target.closest('[data-satis]'); if (b) satisAc(b.dataset.satis); });
      }

      // ---- Reçete grupları: bir ya da birkaç reçetenin grubu elle seçilir ya da otomatiğe döndürülür ----
      async function grupAc(d) {
        const oku = () => Api.get(`${U}/receteler/${d}`);
        let v;
        try { v = await oku(); } catch (err) { UI.toast(err.message, 'error'); return; }
        const m = pencere(`<h3 tabindex="-1">${t('Reçete grupları')} · ${UI.esc(d)}</h3>
          <p class="form-ipucu">${t('A ve B grubu kayıtlardan otomatik ayrılır. C ve diğer grupları siz seçin. Seçiminiz ana sayfadaki toplamlarda, dökümde, taslaklarda ve karşılaştırmada kullanılır.')}</p>
          ${v.kapali ? `<p role="status">${t('Bu SGK dönemi kapalı. Grubu değiştirmek için yönetici SGK Dönem Kapanışı ekranından dönemi yeniden açsın.')}</p>`
            : v.receteler.length ? `<div class="toolbar">${alan('grup', 'Seçilenlerin grubu', v.gruplar[0]?.kod, { secenekler: v.gruplar.map((g) => [g.kod, g.ad]) })}
              <button type="button" data-ata>${t('Gruba ata')}</button><button type="button" class="secondary" data-oto>${t('Otomatiğe döndür')}</button></div>
              <label><input type="checkbox" data-hepsi> ${t('Tümünü seç')}</label>` : ''}
          <div data-liste></div>
          <div class="modal-actions"><button type="button" class="secondary" data-kapat>${t('Kapat')}</button></div>`, { genis: true });
        const ciz = () => {
          m.querySelector('[data-liste]').innerHTML = tablo(['Seç', 'Reçete no', 'Alım tarihi', '#Ödenecek', 'Grup'], v.receteler.map((r) => `<tr>
            <td>${v.kapali ? '' : `<input type="checkbox" data-no="${UI.esc(r.recete_no)}" aria-label="${t('Reçete {no} seç', { no: r.recete_no })}">`}</td>
            <td>${receteDugme(r)}</td><td>${r.alim_tarihi ? UI.tarih(r.alim_tarihi) : '—'}</td>${num(r.odenecek_kurus)}
            <td>${t(r.grup_adi)}${r.elle ? ` <span class="badge muted">${t('Elle seçildi')}</span>` : ''}${r.oneri && !v.kapali
              ? `<br><button type="button" class="secondary" data-oneri="${UI.esc(r.recete_no)}">${t('Medula faturasında {grup}: kabul et', { grup: WebDil.t(r.oneri.grup_adi) })}</button>` : ''}</td></tr>`), { bos: 'Bu dönemde reçete yok' });
        };
        const yaz = async (nolar, grup) => {
          if (!nolar.length) return UI.toast(WebDil.t('En az bir reçete seçin'), 'error');
          try {
            await Api.put(`${U}/receteler/${d}/grup`, { recete_nolar: nolar, grup });
            v = await oku();
            ciz();
            const hepsi = m.querySelector('[data-hepsi]');
            if (hepsi) hepsi.checked = false;
            m.querySelector('h3').focus();
            UI.toast(WebDil.t('Kaydedildi'), 'success');
            await yukle();
          } catch (err) { UI.toast(err.message, 'error'); }
        };
        const secilenler = () => [...m.querySelectorAll('[data-no]:checked')].map((c) => c.dataset.no);
        // İşaret kutuları yazılmış veri sayılmaz: pencere sormadan kapanır
        m.addEventListener('change', (e) => {
          delete m.dataset.yazildi;
          if (e.target.matches('[data-hepsi]')) m.querySelectorAll('[data-no]').forEach((c) => { c.checked = e.target.checked; });
        });
        m.addEventListener('input', () => { delete m.dataset.yazildi; });
        m.addEventListener('click', UI.kilitli((e) => {
          const b = e.target.closest('button');
          if (!b) return;
          if (b.dataset.satis) return satisAc(b.dataset.satis);
          if (b.dataset.ata !== undefined) return yaz(secilenler(), m.querySelector('select').value);
          if (b.dataset.oto !== undefined) return yaz(secilenler(), null);
          if (b.dataset.oneri) return yaz([b.dataset.oneri], v.receteler.find((r) => r.recete_no === b.dataset.oneri).oneri.grup);
        }));
        ciz();
      }

      // ---- Fatura ----
      async function faturaAc(id) {
        let f;
        try { f = await Api.get(`${U}/faturalar/${id}`); } catch (err) { UI.toast(err.message, 'error'); return; }
        const satir = (ad, k) => (k === null ? '' : `<tr><td>${t(ad)}</td>${num(k)}</tr>`);
        const eskiYeni = (a, x) => (x === null ? '—' : a.endsWith('_kurus') ? tl(x) : a === 'durum' ? t(veri.durumlar[x] || x) : a === 'itiraz' ? t(ITIRAZ[x]?.[0] || x) : UI.esc(x));
        const degisim = (d) => (d ? Object.entries(d).map(([a, [e, y]]) => `${t(veri.alan_adlari[a] || a)}: ${eskiYeni(a, e)} → ${eskiYeni(a, y)}`).join('<br>') : '');
        const izlenen = f.durum === 'teslim';
        const m = pencere(`<h3>${faturaAdi(f)}</h3><p>${faturaRozet(f)} ${f.efatura_no ? ` · ${t('e-Fatura no')}: ${UI.esc(f.efatura_no)}` : ''}</p>
          <p>${[['Fatura tarihi', f.fatura_tarihi], ['Teslim tarihi', f.teslim_tarihi], ['Beklenen gün', f.beklenen_gun]].map(([a, d]) => `${t(a)}: ${d ? UI.tarih(d) : '—'}`).join(' · ')} · ${t('Reçete sayısı')}: ${f.recete_sayisi ?? '—'}</p>
          <table><tbody>${satir('Reçete toplamı', f.brut_kurus)}${satir('Eczane indirimi', f.indirim_kurus)}${satir('Katılım payı', f.katilim_kurus)}${satir('Hizmet bedeli', f.hizmet_kurus)}${satir('KDV', f.kdv_kurus)}
            ${satir('Ödenecek', f.odenecek_kurus)}${satir('Net kesinti', f.etkin_kesinti_kurus)}${satir('Ödenen', f.odenen_kurus)}<tr><td><b>${t('Kalan')}</b></td><td class="num"><b data-kalan>${tl(f.kalan_kurus)}</b></td></tr>
            ${satir("Medula'da görünen ödenen", f.medula_odenen_kurus)}${satir("Medula'da görünen kesinti", f.medula_kesinti_kurus)}</tbody></table>
          ${f.notlar ? `<p>${UI.esc(f.notlar)}</p>` : ''}
          <div class="toolbar">${['taslak', 'teslim'].includes(f.durum) ? `<button type="button" class="secondary" data-is="duzelt">${t('Düzelt')}</button>` : ''}
            ${f.durum === 'taslak' ? `<button type="button" data-is="teslim">${t('Teslim edildi')}</button>` : ''}
            ${izlenen && f.kalan_kurus !== 0 ? `<button type="button" data-is="ode">${t(f.kalan_kurus > 0 ? 'Ödeme ekle' : 'Mahsup et')}</button>` : ''}${izlenen ? `<button type="button" class="secondary" data-is="kesinti">${t('Kesinti ekle')}</button><button type="button" class="secondary" data-is="kapandi">${t('Faturayı kapat')}</button>` : ''}
            ${f.durum === 'kapandi' ? `<button type="button" class="secondary" data-is="ac">${t('Yeniden aç')}</button>` : ''}${['taslak', 'teslim'].includes(f.durum) ? `<button type="button" class="danger" data-is="iptal">${t('İptal et')}</button>` : ''}
            <button type="button" class="secondary" data-is="recete">${t('Dönemin reçeteleri')}</button><button type="button" class="secondary" data-is="yazdir">${t('Yazdır')}</button></div>
          <h4>${t('Kesintiler')}</h4>${tablo(['Tarih', 'Kesinti', '#Tutar', '#Net', 'İtiraz'], f.kesintiler.filter((k) => !k.ters_kesinti_id).map((k) => `<tr><td>${UI.tarih(k.tarih)}</td><td><button type="button" class="secondary" data-kesinti="${k.id}">${t(k.tur_adi)}</button> ${UI.esc(k.neden || '')}</td>${num(k.tutar_kurus)}${num(k.etkin_kurus)}<td>${rozet(ITIRAZ[k.durum_kodu])}</td></tr>`), { bos: 'Kesinti yok' })}
          <h4>${t('Ödemeler')}</h4>${tablo(['Tarih', 'Yöntem', '#Tutar'], f.odemeler.map((o) => `<tr><td>${UI.tarih(o.tarih)}</td><td>${t(YONTEM[o.yontem])}${o.kesinti_id ? ` · ${t('kesinti geri ödemesi')}` : ''}${o.geri_alindi || o.ters_odeme_id ? ` · ${t('Geri alındı')}` : ''}</td>${num(o.tutar_kurus)}</tr>`), { bos: 'Ödeme yok' })}
          <details><summary>${t('Değişiklik geçmişi')}</summary>${tablo(['Zaman', 'İşlem', 'Değişiklik', 'Kullanıcı'], f.gecmis.map((g) => `<tr><td>${UI.tarih(g.zaman)}</td><td>${t(GECMIS[g.islem] || g.islem)}</td><td>${degisim(g.degisim)}${g.gerekce ? `<br><small>${UI.esc(g.gerekce)}</small>` : ''}</td><td>${UI.esc(g.kullanici || '—')}</td></tr>`))}</details>
          <div class="modal-actions"><button type="button" class="secondary" data-kapat>${t('Kapat')}</button></div>`, { genis: true, yazdir: true });
        m.addEventListener('click', async (e) => {
          const b = e.target.closest('button');
          if (b?.dataset.kesinti) { UI.closeModal(m); return kesintiAc({ ...f.kesintiler.find((k) => k.id === Number(b.dataset.kesinti)), donem: f.donem, grup_adi: f.grup_adi, dokum_no: f.dokum_no }); }
          const is = b?.dataset.is;
          if (!is) return;
          if (is === 'yazdir') return window.print();
          if (is === 'recete') return receteAc(f.donem, f.grup);
          UI.closeModal(m);
          const durum = (d, ek) => Api.post(`${U}/faturalar/${f.id}/durum`, { durum: d, surum: f.surum, ...ek });
          if (is === 'duzelt') return faturaFormu(f);
          if (is === 'ode') return odemeAc({ faturaId: f.id, mahsup: f.kalan_kurus < 0, kaydedildi: yukle });
          if (is === 'kesinti') return kesintiFormu(f);
          if (is === 'iptal') return gerekceliYaz('Fatura iptal edilsin mi?', 'Kayıt silinmez, iptal olarak kalır ve toplamlara katılmaz.', (gerekce) => durum('iptal', { gerekce }));
          if (is === 'ac') return gerekceliYaz('Fatura yeniden açılsın mı?', 'Kalan tutar yeniden beklenen alacağa eklenir.', (gerekce) => durum('teslim', { gerekce }));
          if (is === 'kapandi' && f.kalan_kurus !== 0) return gerekceliYaz('Kalan tutarla kapatılsın mı?', 'Kalan tutar artık beklenmez ama fark raporunda görünmeye devam eder.', (gerekce) => durum('kapandi', { gerekce }));
          if (is === 'kapandi') { try { await durum('kapandi'); await yukle(); } catch (err) { UI.toast(err.message, 'error'); } return; }
          const p = pencere(`<h3>${t('Fatura teslim edildi')}</h3><form><div class="form-grid">${alan('teslim_tarihi', 'Teslim tarihi', f.teslim_tarihi || UI.bugun(), { tip: 'date', ek: `max="${UI.bugun()}" required` })}${alan('efatura_no', 'e-Fatura no', f.efatura_no, { ek: 'maxlength="50"' })}</div>${dugmeler('Kaydet')}</form>`);
          gonder(p, async (d) => { await durum('teslim', d); await yukle(); });
        });
      }

      function faturaFormu(f) {
        const k = (a) => (f && f[a] !== null ? (f[a] / 100).toFixed(2) : '');
        const g = (n) => ({ tip: 'tutar', ek: n || '' });
        const m = pencere(`<h3>${t(f ? 'SGK faturasını düzelt' : 'SGK faturası ekle')}</h3><form><div class="form-grid">
            ${alan('donem', 'Fatura dönemi', f?.donem || oncekiAy(), { tip: 'month', ek: `max="${UI.bugun().slice(0, 7)}" required` })}${alan('grup', 'Grup', f?.grup || '', { secenekler: [['', 'Seçin'], ...veri.ayar.gruplar.map((x) => [x.kod, x.ad])], ek: 'required' })}
            ${alan('tur', 'Tür', f?.tur || 'ana', { secenekler: Object.entries(veri.turler) })}${f ? '' : alan('durum', 'Durum', 'teslim', { secenekler: [['teslim', 'Teslim edildi'], ['taslak', 'Taslak']] })}
            ${alan('dokum_no', 'Döküm / evrak no', f?.dokum_no, { ek: 'maxlength="50"' })}${alan('efatura_no', 'e-Fatura no', f?.efatura_no, { ek: 'maxlength="50"' })}
            ${alan('fatura_tarihi', 'Fatura tarihi', f?.fatura_tarihi, { tip: 'date' })}${alan('teslim_tarihi', 'Teslim tarihi', f?.teslim_tarihi, { tip: 'date' })}${alan('beklenen_tarih', 'Beklenen ödeme günü (elle)', f?.beklenen_tarih, { tip: 'date' })}
            ${alan('recete_sayisi', 'Reçete sayısı', f?.recete_sayisi, { tip: 'adet', ek: 'min="0" step="1"' })}${alan('brut', 'Reçete toplamı', k('brut_kurus'), g())}${alan('indirim', 'Eczane indirimi', k('indirim_kurus'), g())}
            ${alan('katilim', 'Katılım payı', k('katilim_kurus'), g())}${alan('hizmet', 'Hizmet bedeli', k('hizmet_kurus'), g())}${alan('kdv', 'KDV', k('kdv_kurus'), g())}${alan('odenecek', 'Ödenecek (TL)', k('odenecek_kurus'), g('required'))}</div>
          <p class="form-ipucu">${t("Ek faturada SGK'ya geri ödenecek tutarı eksi yazın.")}</p>
          <div data-ek hidden><button type="button" class="secondary" data-hesapla>${t('Ek fatura tutarını hesapla')}</button> <small>${t('İndirim ve hizmet bedeline ayarlardaki KDV oranları (%{i} ve %{h}) eklenir; oranları kontrol edin.', { i: veri.ayar.indirim_kdv, h: veri.ayar.hizmet_kdv })}</small></div>
          ${alan('notlar', 'Not (hasta bilgisi yazmayın)', f?.notlar, { ek: 'maxlength="500"' })}${f ? alan('gerekce', 'Düzeltme gerekçesi', '', { ek: 'maxlength="300"', ipucu: 'Teslim edilmiş faturanın tutarı değişiyorsa zorunludur.' }) : ''}${dugmeler('Kaydet')}</form>`, { genis: true });
        const form = m.querySelector('form');
        const ekGoster = () => { m.querySelector('[data-ek]').hidden = form.elements.tur.value !== 'ek'; };
        let oranli = false;
        form.elements.tur.addEventListener('change', ekGoster);
        ekGoster();
        m.querySelector('[data-hesapla]').addEventListener('click', () => {
          const s = (a) => Math.round(Number(form.elements[a].value || 0) * 100);
          const kdv = Math.round((s('indirim') * veri.ayar.indirim_kdv) / 100) + Math.round((s('hizmet') * veri.ayar.hizmet_kdv) / 100);
          form.elements.kdv.value = (kdv / 100).toFixed(2);
          form.elements.odenecek.value = ((s('indirim') + s('hizmet') + kdv) / 100).toFixed(2);
          oranli = true;
        });
        gonder(m, async (d) => {
          const ek = oranli ? { indirim_kdv: veri.ayar.indirim_kdv, hizmet_kdv: veri.ayar.hizmet_kdv } : { indirim_kdv: f?.indirim_kdv ?? null, hizmet_kdv: f?.hizmet_kdv ?? null };
          if (f) await Api.put(`${U}/faturalar/${f.id}`, { ...d, ...ek, surum: f.surum, medula_odenen: k('medula_odenen_kurus'), medula_kesinti: k('medula_kesinti_kurus') });
          else await Api.post(`${U}/faturalar`, { ...d, ...ek });
          UI.toast(WebDil.t('Kaydedildi'), 'success');
          await yukle();
        });
      }

      // ---- Kesinti ----
      function kesintiFormu(f) {
        const m = pencere(`<h3>${t('Kesinti ekle')} · ${faturaAdi(f)}</h3><form><div class="form-grid">${alan('tur', 'Kesinti türü', 'recete', { secenekler: Object.entries(veri.kesinti_turleri) })}${alan('tutar', 'Kesinti tutarı (TL)', '', { tip: 'tutar', ek: 'min="0.01" required' })}
          ${alan('tarih', 'Kesinti tarihi', UI.bugun(), { tip: 'date', ek: `max="${UI.bugun()}" required` })}${alan('recete_no', 'Reçete no (isteğe bağlı)', '', { ek: 'maxlength="50"' })}</div>${alan('neden', 'Neden (hasta bilgisi yazmayın)', '', { ek: 'maxlength="300"' })}${dugmeler('Kaydet')}</form>`);
        gonder(m, async (d) => { await Api.post(`${U}/faturalar/${f.id}/kesintiler`, d); UI.toast(WebDil.t('Kaydedildi'), 'success'); await yukle(); });
      }
      function kesintiAc(k) {
        if (!k) return;
        const acik = k.durum_kodu !== 'geri_alindi';
        const m = pencere(`<h3>${t(k.tur_adi)} · ${tl(k.tutar_kurus)}</h3><p>${UI.tarih(k.tarih)} · ${faturaAdi(k)} ${rozet(ITIRAZ[k.durum_kodu])}</p>
          <p>${t('Neden')}: ${UI.esc(k.neden || '—')}<br>${t('Reçete no')}: ${k.satis_id ? `<button type="button" class="secondary" data-is="satis">${UI.esc(k.recete_no)}</button>` : UI.esc(k.recete_no || '—')}<br>
            ${t('Kabul edilen')}: ${tl(k.kabul_kurus)} · ${t('Geri ödenen')}: ${tl(k.iade_kurus)} · ${t('Net kesinti')}: <b>${tl(k.etkin_kurus)}</b></p>
          ${acik ? `<form><h4>${t('İtiraz takibi')}</h4><div class="form-grid">${alan('itiraz', 'Durum', k.itiraz, { secenekler: [['yok', 'İtiraz edilmedi'], ['edildi', 'İtiraz edildi'], ['kabul', 'Kabul edildi'], ['ret', 'Reddedildi']] })}${alan('itiraz_tarihi', 'İtiraz tarihi', k.itiraz_tarihi, { tip: 'date', ek: `max="${UI.bugun()}"` })}
            ${alan('itiraz_sonuc_tarihi', 'Sonuç tarihi', k.itiraz_sonuc_tarihi, { tip: 'date', ek: `max="${UI.bugun()}"` })}${alan('kabul', 'Kabul edilen tutar (TL)', ((k.kabul_kurus || k.tutar_kurus) / 100).toFixed(2), { tip: 'tutar', ek: 'min="0.01"' })}</div>${alan('itiraz_notu', 'İtiraz notu', k.itiraz_notu, { ek: 'maxlength="300"' })}
            <div class="toolbar">${k.iade_kurus < k.tutar_kurus ? `<button type="button" class="secondary" data-is="iade">${t('Geri ödeme geldi')}</button>` : ''}<button type="button" class="danger" data-is="geri">${t('Kesintiyi geri al')}</button></div>${dugmeler('İtirazı kaydet')}</form>`
            : `<div class="modal-actions"><button type="button" class="secondary" data-kapat>${t('Kapat')}</button></div>`}`);
        const form = m.querySelector('form');
        if (form) {
          const goster = () => {
            const d = form.elements.itiraz.value;
            for (const [a, g] of [['itiraz_tarihi', d !== 'yok'], ['itiraz_sonuc_tarihi', ['kabul', 'ret'].includes(d)], ['kabul', d === 'kabul']]) { form.elements[a].closest('div').hidden = !g; form.elements[a].required = g; }
          };
          form.elements.itiraz.addEventListener('change', goster);
          goster();
          gonder(m, async (d) => { await Api.put(`${U}/kesintiler/${k.id}/itiraz`, { ...d, surum: k.surum }); UI.toast(WebDil.t('Kaydedildi'), 'success'); await yukle(); });
        }
        m.addEventListener('click', (e) => {
          const is = e.target.closest('[data-is]')?.dataset.is;
          if (is === 'satis') return satisAc(k.satis_id);
          if (is === 'iade') { UI.closeModal(m); return odemeAc({ kesintiId: k.id, kaydedildi: yukle }); }
          if (is === 'geri') { UI.closeModal(m); return gerekceliYaz('Kesinti geri alınsın mı?', 'Yanlış girilen kesinti içindir. SGK parayı geri ödediyse "Geri ödeme geldi" düğmesini kullanın.', (gerekce) => Api.post(`${U}/kesintiler/${k.id}/geri-al`, { gerekce })); }
        });
      }

      const sekmeler = container.querySelector('[role=tablist]');
      sekmeler.addEventListener('click', (e) => { const b = e.target.closest('[data-sekme]'); if (b) git(b.dataset.sekme); });
      sekmeler.addEventListener('keydown', (e) => {
        const yon = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!yon) return;
        e.preventDefault();
        const i = (SEKMELER.findIndex(([k]) => k === sekme) + yon + SEKMELER.length) % SEKMELER.length;
        git(SEKMELER[i][0]);
        sekmeler.querySelector(`[data-sekme="${SEKMELER[i][0]}"]`).focus();
      });
      try { await yukle(); } catch (err) { kap.innerHTML = `<p role="alert">${UI.esc(err.message)}</p>`; }
      await mali;
      if (sorgu?.get('fatura')) await faturaAc(sorgu.get('fatura'));
    }
  };
})();
