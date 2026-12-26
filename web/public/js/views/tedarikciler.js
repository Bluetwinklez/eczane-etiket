/* global SayfaIsleri */
(function () {
  const VARSAYILAN_ODEME = { pesin: ['ok', 'Peşin'], vadeli: ['warn', 'Vadeli'], haftalik: ['operasyon-mavi', 'Haftalık'] };
  const HAFTA_GUNLERI = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

  function formHtml(t) {
    const x = t || {};
    return `
      <h3>${t ? 'Tedarikçi Düzenle' : 'Yeni Tedarikçi'}</h3>
      <form id="tedarikci-form">
        <div class="form-grid">
          <div><label>Firma Adı</label><input name="firma_adi" required value="${UI.esc(x.firma_adi || '')}" /></div>
          <div><label>Yetkili</label><input name="yetkili" value="${UI.esc(x.yetkili || '')}" /></div>
          <div><label>Telefon</label><input name="telefon" value="${UI.esc(x.telefon || '')}" /></div>
          <div><label>E-posta</label><input name="email" type="email" value="${UI.esc(x.email || '')}" /></div>
          <div><label>Ödeme Vadesi (gün)</label><input name="vade_gun" type="number" min="0" max="365" value="${x.vade_gun ?? 30}" title="Mal kabul faturalarının vadesi bu süreyle hesaplanır" /></div>
          <div><label for="ted-odeme-sekli">Varsayılan ödeme şekli</label><select id="ted-odeme-sekli" name="varsayilan_odeme_sekli" title="Faturada ödeme şekli okunamazsa bu değer kullanılır">
            <option value="">— seçilmedi —</option>
            ${Object.entries(VARSAYILAN_ODEME).map(([k, [, ad]]) => `<option value="${k}" ${x.varsayilan_odeme_sekli === k ? 'selected' : ''}>${ad}</option>`).join('')}</select></div>
          <div id="ted-hafta-gunu-alan" ${x.varsayilan_odeme_sekli === 'haftalik' ? '' : 'hidden'}><label for="ted-hafta-gunu">Haftalık ödeme günü</label><select id="ted-hafta-gunu" name="haftalik_odeme_gunu" ${x.varsayilan_odeme_sekli === 'haftalik' ? '' : 'disabled'}>
            ${HAFTA_GUNLERI.map((ad, i) => `<option value="${i + 1}" ${Number(x.haftalik_odeme_gunu || 1) === i + 1 ? 'selected' : ''}>${ad}</option>`).join('')}</select></div>
        </div>
        <div class="modal-actions">
          <button type="button" class="secondary" data-action="kapat">Vazgeç</button>
          <button type="submit">Kaydet</button>
        </div>
      </form>
    `;
  }

  function formuBagla(modal, tedarikci, onKaydedildi) {
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    const odemeSecim = modal.querySelector('#ted-odeme-sekli');
    odemeSecim.addEventListener('change', () => {
      const haftalik = odemeSecim.value === 'haftalik';
      modal.querySelector('#ted-hafta-gunu-alan').hidden = !haftalik;
      modal.querySelector('#ted-hafta-gunu').disabled = !haftalik;
    });
    modal.querySelector('#tedarikci-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const veri = {
        firma_adi: fd.get('firma_adi'),
        yetkili: fd.get('yetkili') || null,
        telefon: fd.get('telefon') || null,
        email: fd.get('email') || null,
        vade_gun: Number(fd.get('vade_gun')) || 0,
        varsayilan_odeme_sekli: fd.get('varsayilan_odeme_sekli') || null,
        haftalik_odeme_gunu: fd.get('varsayilan_odeme_sekli') === 'haftalik' ? Number(fd.get('haftalik_odeme_gunu')) || 1 : null
      };
      try {
        if (tedarikci) {
          await Api.put(`/api/tedarikciler/${tedarikci.id}`, veri);
          UI.toast('Tedarikçi güncellendi', 'success');
        } else {
          await Api.post('/api/tedarikciler', veri);
          UI.toast('Tedarikçi eklendi', 'success');
        }
        UI.closeModal(modal);
        onKaydedildi();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  const ODEME_SEKLI = { havale: 'Havale', eft: 'EFT', nakit: 'Nakit', kredi_karti: 'Kredi kartı', cek: 'Çek', senet: 'Senet', diger: 'Diğer' };
  const VADE_ARALIKLARI = {
    bugun: 'Bugün', yarin: 'Yarın', 7: 'Önümüzdeki 7 gün', 15: 'Önümüzdeki 15 gün', 30: 'Önümüzdeki 30 gün', gecikmis: 'Gecikmiş', tumu: 'Bütün açık borçlar'
  };
  const paraGoster = (tutar, birim) => birim === 'TRY' ? UI.tl(tutar)
    : new Intl.NumberFormat('tr-TR', { style: 'currency', currency: birim }).format(tutar);
  const belgeAdi = (f) => f.belge_no || f.aciklama || `Belge #${f.id}`;

  function vadeTakvimi(liste, bugun) {
    const aylar = Map.groupBy(liste.filter((f) => f.vade), (f) => f.vade.slice(0, 7));
    const ayBicimi = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return [...aylar].map(([ay, kayitlar], i) => {
      const ilkGun = new Date(ay + '-01T00:00:00Z');
      const bosluk = (ilkGun.getUTCDay() + 6) % 7;
      const sonGun = new Date(Date.UTC(ilkGun.getUTCFullYear(), ilkGun.getUTCMonth() + 1, 0)).getUTCDate();
      const gunler = Map.groupBy(kayitlar, (f) => f.vade);
      const hucreler = Array.from({ length: sonGun }, (_, sira) => {
        const gun = sira + 1;
        const tarih = ay + '-' + String(gun).padStart(2, '0');
        const satirlar = gunler.get(tarih) || [];
        return `<div style="padding:4px;min-height:28px">
          <time datetime="${tarih}" ${tarih === bugun ? 'aria-current="date" class="badge ok"' : ''}>${gun}</time>
          ${satirlar.map((f) => `<div><b>${UI.esc(f.firma_adi)}</b><br>${UI.esc(belgeAdi(f))} · ${paraGoster(f.kalan, f.para_birimi)}</div>`).join('')}
        </div>`;
      }).join('');
      return `<details ${i === 0 ? 'open' : ''}><summary>${ayBicimi.format(ilkGun)}</summary>
        <div style="overflow-x:auto"><div style="display:grid;gap:4px;grid-template-columns:repeat(7,minmax(78px,1fr));overflow-wrap:anywhere">
          ${['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'].map((ad) => `<strong>${ad}</strong>`).join('')}
          ${'<div aria-hidden="true"></div>'.repeat(bosluk)}${hucreler}
        </div></div></details>`;
    }).join('');
  }

  // Tedarikci cari hesabi: bakiye, acik faturalar, hareketler, fatura/odeme girisi
  async function cariAc(tedarikci, admin, onDegisti) {
    const url = `/api/tedarikciler/${tedarikci.id}`;
    const ciz = async (modal) => {
      const c = await Api.get(url + '/cari');
      const bugun = c.bugun;
      const acikTryFaturalar = c.acik_faturalar.filter((f) => f.para_birimi === 'TRY');
      const tryBakiye = c.tahsis_bakiyeleri.find((g) => g.para_birimi === 'TRY') || { acik_borc: 0, avans: 0, alacak: 0 };
      const acikBorc = Number(tryBakiye.acik_borc || 0);
      modal.querySelector('#cari-icerik').innerHTML = `
        <div class="stat-row">
          <div class="stat-tile ${c.bakiye > 0 ? 'c-rose' : 'c-mint'}"><div class="label">Cari bakiye (TL)</div><div class="value">${UI.tl(c.bakiye)}</div></div>
          <div class="stat-tile"><div class="label">Açık Fatura</div><div class="value">${c.acik_faturalar.length}</div></div>
          <div class="stat-tile"><div class="label">Vade</div><div class="value">${c.tedarikci.vade_gun} gün</div></div>
        </div>
        ${c.tahsis_bakiyeleri.map((g) => `<p>Açık borç <b>${paraGoster(g.acik_borc, g.para_birimi)}</b>
          · Ödeme avansı <b>${paraGoster(g.avans, g.para_birimi)}</b>
          ${g.alacak ? `· Belge alacağı <b>${paraGoster(g.alacak, g.para_birimi)}</b>` : ''}</p>`).join('')}
        ${tryBakiye.avans > 0 && acikTryFaturalar.length ? `<div class="card" id="cari-avans-oneri" style="margin:8px 0 12px;padding:10px 12px;border-left:4px solid var(--btn-bg);display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <span style="flex:1"><b>${UI.tl(tryBakiye.avans)}</b> ödeme avansı ve <b>${UI.tl(acikBorc)}</b> açık borç var. Avansı vadesi en yakın açık faturalara otomatik dağıtabilirsiniz.</span>
          <button type="button" id="cari-avans-dagit-btn">Avansı açık faturalara dağıt</button>
        </div>` : ''}
        <form id="cari-form" class="form-grid">
          <div><label>İşlem</label><select name="tip"><option value="odeme">Ödeme yaptık</option><option value="fatura">Fatura geldi</option></select></div>
          <div><label>Tutar (TL)</label><input name="tutar" type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" min="0.01" required /></div>
          <div><label>Belge No</label><input name="belge_no" /></div>
          <div><label>Tarih</label><input name="belge_tarihi" type="date" value="${bugun}" /></div>
          <div><label>Ödeme Şekli</label><select name="odeme_sekli">${Object.entries(ODEME_SEKLI).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
          <div id="cari-kasadan" style="grid-column:1/-1" hidden>
            <label><input type="checkbox" name="kasadan" style="width:auto" aria-describedby="cari-kasadan-not" /> ${WebDil.t('Kasadan ödendi')}</label>
            <p class="form-ipucu" id="cari-kasadan-not">${WebDil.t('İşaretliyse aynı tutarda kasa çıkışı da yazılır. Bu ödemeyi Kasa Kapanışı sayfasında elle çıkış olarak girdiyseniz işareti kaldırın; yoksa para kasadan iki kez düşer. Tarihi bugün olmayan ödeme kasaya yazılmaz.')}</p>
          </div>
          <details id="cari-tahsis" style="grid-column:1/-1">
            <summary>Faturalara dağıt (TL)</summary>
            <p class="form-ipucu">Seçim yapmazsanız ödeme vadesi en yakın açık faturalara otomatik dağıtılır; artan tutar avans olarak kaydedilir.</p>
            ${acikTryFaturalar.length ? '<button type="button" class="secondary" id="cari-otomatik-dagit" style="margin-bottom:6px">Vade sırasıyla doldur</button>' : ''}
            ${acikTryFaturalar.map((f) => `<label style="display:block">
              ${UI.esc(belgeAdi(f))} · Kalan ${UI.tl(f.kalan)}
              <input data-fatura="${f.id}" type="text" inputmode="decimal" data-sayi-alan="2" min="0.01" max="${f.kalan}" step="0.01">
            </label>`).join('') || '<p class="form-ipucu">Dağıtılabilecek açık TL faturası yok.</p>'}
          </details>
          <div style="align-self:end"><button type="submit">Kaydet</button></div>
        </form>
        <h3 style="margin-top:14px">Açık Faturalar</h3>
        <table><thead><tr><th>Belge</th><th>Tarih</th><th>Vade</th><th class="num">Tutar</th><th class="num">Kalan</th></tr></thead><tbody>
          ${
            c.acik_faturalar.length
              ? c.acik_faturalar
                  .map(
                    (f) => `<tr><td>${UI.esc(belgeAdi(f))}</td><td>${UI.tarih(f.belge_tarihi)}</td>
                      <td>${UI.tarih(f.vade)} ${f.vade && f.vade < bugun ? '<span class="badge danger">Gecikti</span>' : ''}</td>
                      <td class="num">${paraGoster(f.tutar, f.para_birimi)}</td><td class="num">${paraGoster(f.kalan, f.para_birimi)}
                        ${f.odeme_durumu === 'kismi' ? '<span class="badge warn">Kısmen kapandı</span>' : ''}</td></tr>`
                  )
                  .join('')
              : '<tr><td colspan="5" class="empty-state">Açık fatura yok</td></tr>'
          }</tbody></table>
        <h3 style="margin-top:14px">Hareketler</h3>
        <table><thead><tr><th>Tarih</th><th>İşlem</th><th>Belge</th><th class="num">Tutar</th><th>Kaydeden</th>${admin ? '<th></th>' : ''}</tr></thead><tbody>
          ${
            c.hareketler.length
              ? c.hareketler
                  .map(
                    (h) => `<tr><td>${UI.esc(UI.tarih(h.hareket_gunu))}</td>
                      <td>${hareketEtiketi(h)}${h.kaynak_belirsiz ? ` <button type="button" class="secondary" data-pesin-kaynak="${h.id}">${WebDil.t('Nasıl ödendi?')}</button>` : ''}</td>
                      <td>${UI.esc(h.belge_no || h.aciklama || '-')}
                        ${h.tahsisler.map((s) => `<div>${UI.esc(s.belge_no || `Belge #${s.fatura_hareket_id}`)} · ${UI.tl(s.tutar)}</div>`).join('')}</td>
                      <td class="num">${h.para_birimi ? paraGoster(h.tutar, h.para_birimi) : '—'}</td><td>${UI.esc(h.kullanici_adi || '-')}</td>
                      ${admin ? `<td>${h.hareket_turu === 'odeme' && h.tutar > 0 && !h.geri_alindi && !h.mal_kabul_id && !h.cek_senet_id
                        ? `<button type="button" class="secondary" data-odeme-geri="${h.id}">Geri al</button>` : ''}</td>` : ''}</tr>`
                  )
                  .join('')
              : `<tr><td colspan="${admin ? 6 : 5}" class="empty-state">Hareket yok</td></tr>`
          }</tbody></table>`;
      const form = modal.querySelector('#cari-form');
      const dagitim = form.querySelector('#cari-tahsis');
      const tahsisAlanlari = [...dagitim.querySelectorAll('[data-fatura]')];
      const kaydet = form.querySelector('button[type="submit"]');
      let sonIstek;
      const otomatikDagitDugme = form.querySelector('#cari-otomatik-dagit');
      if (otomatikDagitDugme) {
        otomatikDagitDugme.addEventListener('click', () => {
          if (SayiAlani.engel(form)) return;
          let kalan = Number(form.tutar.value) || acikBorc;
          if (!form.tutar.value && acikBorc > 0) form.tutar.value = acikBorc.toFixed(2);
          for (const alan of tahsisAlanlari) {
            const maks = Number(alan.max) || 0;
            const pay = Math.max(0, Math.min(kalan, maks));
            alan.value = pay > 0 ? (Math.round(pay * 100) / 100).toFixed(2) : '';
            kalan = Math.round((kalan - pay) * 100) / 100;
          }
        });
      }
      const avansDagitDugme = modal.querySelector('#cari-avans-dagit-btn');
      if (avansDagitDugme) {
        avansDagitDugme.addEventListener('click', UI.kilitli(async () => {
          const dagitilacak = Math.min(tryBakiye.avans, acikBorc);
          if (!(await UI.onay(`Mevcut ${UI.tl(tryBakiye.avans)} ödeme avansından ${UI.tl(dagitilacak)} tutarı vadesi en yakın açık faturalara dağıtılsın mı?`, { onayMetni: 'Avansı dağıt' }))) return;
          avansDagitDugme.disabled = true;
          try {
            const r = await Api.post(url + '/avans-dagit', {});
            UI.toast(r.dagitilan > 0 ? `${UI.tl(r.dagitilan)} avans açık faturalara dağıtıldı` : 'Dağıtılacak uygun avans bulunamadı', r.dagitilan > 0 ? 'success' : 'info');
            await ciz(modal);
            await onDegisti();
          } catch (err) {
            UI.toast(err.message, 'error');
          } finally {
            avansDagitDugme.disabled = false;
          }
        }));
      }
      // Nakit ödemede kutu işaretli gelir; kasa hareketi yalnız bugüne yazılabildiği için eski tarihte kapanır.
      // Kullanıcının kendi seçimi saklanır: kutu kapanıp yeniden açılınca kaldırılan işaret geri gelmez.
      let kasadanSecimi = true;
      form.kasadan.addEventListener('change', () => { kasadanSecimi = form.kasadan.checked; });
      const kasadanAyarla = () => {
        const nakit = form.tip.value === 'odeme' && form.odeme_sekli.value === 'nakit';
        form.kasadan.disabled = !nakit || (form.belge_tarihi.value || bugun) !== bugun;
        form.kasadan.checked = !form.kasadan.disabled && kasadanSecimi;
        form.querySelector('#cari-kasadan').hidden = !nakit;
      };
      for (const ad of ['tip', 'odeme_sekli', 'belge_tarihi']) form[ad].addEventListener('change', kasadanAyarla);
      kasadanAyarla();
      form.tip.addEventListener('change', () => {
        const odeme = form.tip.value === 'odeme';
        form.odeme_sekli.disabled = !odeme;
        dagitim.hidden = !odeme;
        tahsisAlanlari.forEach((alan) => { alan.disabled = !odeme; });
      });
      form.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        if (kaydet.disabled) return;
        const veri = {
          tip: form.tip.value,
          tutar: Number(form.tutar.value),
          belge_no: form.belge_no.value || null,
          belge_tarihi: form.belge_tarihi.value || null
        };
        if (veri.tip === 'odeme') {
          veri.odeme_sekli = form.odeme_sekli.value;
          if (veri.odeme_sekli === 'nakit') veri.kasadan = form.kasadan.checked;
          if (veri.kasadan) veri.kasa_sor = true;
          veri.tahsisler = tahsisAlanlari.filter((alan) => alan.value !== '').map((alan) => ({
            fatura_hareket_id: Number(alan.dataset.fatura), tutar: Number(alan.value)
          }));
          const otomatik = veri.tahsisler.length === 0 && acikTryFaturalar.length > 0;
          if (Math.round(veri.tutar * 100) > Math.round(acikBorc * 100)) {
            const dagitilacak = veri.tahsisler.length
              ? veri.tahsisler.reduce((t, s) => t + s.tutar, 0)
              : Math.min(veri.tutar, acikBorc);
            const avans = Math.round((veri.tutar - dagitilacak) * 100) / 100;
            const mesaj = acikBorc > 0
              ? `Girilen ödeme (${UI.tl(veri.tutar)}) açık borcu (${UI.tl(acikBorc)}) aşıyor. Açık faturalara ${UI.tl(dagitilacak)} dağıtıldıktan sonra kalan ${UI.tl(avans)} ödeme avansı olarak kaydedilecek. Devam edilsin mi?`
              : `Bu tedarikçiye açık borç görünmüyor (${UI.tl(0)}). Girilen ${UI.tl(veri.tutar)} ödeme avansı olarak kaydedilecek. Devam edilsin mi?`;
            if (!(await UI.onay(mesaj, { onayMetni: 'Avans olarak kaydet', tehlikeli: true }))) return;
          }
          if (otomatik) veri.otomatik_dagit = true;
          const icerik = JSON.stringify(veri);
          if (sonIstek?.icerik !== icerik) {
            const anahtar = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
            sonIstek = { icerik, anahtar };
          }
          veri.istek_anahtari = sonIstek.anahtar;
        }
        kaydet.disabled = true;
        try {
          let yanit;
          try {
            yanit = await Api.post(url + '/hareketler', veri);
          } catch (err) {
            if (err.data?.kod === 'mukerrer_fatura_borcu') {
              const soru = `${err.message}\n\n${WebDil.t('Bu fatura zaten borç yazılmış, yine de eklensin mi?')}`;
              if (!(await UI.onay(soru, { onayMetni: 'Yine de ekle', tehlikeli: true }))) return;
              yanit = await Api.post(url + '/hareketler', { ...veri, mukerrer_onay: true });
            } else if (err.data?.kod === 'kasa_asimi') {
              const durum = WebDil.t('Kasada {kasada} görünüyor; ödenecek tutar {tutar}.', { kasada: UI.tl(err.data.kasadaki_nakit), tutar: UI.tl(err.data.tutar) });
              if (!(await UI.onay(`${durum} ${WebDil.t('Ödeme yine de kaydedilsin mi?')}`, { onayMetni: 'Yine de öde', tehlikeli: true }))) return;
              yanit = await Api.post(url + '/hareketler', { ...veri, kasa_asimi_onay: true });
            } else throw err;
          }
          UI.toast(veri.tip === 'odeme' ? (yanit?.uyari || (yanit?.kasadan ? WebDil.t('Ödeme kaydedildi, kasadan düşüldü') : 'Ödeme kaydedildi')) : 'Fatura kaydedildi', yanit?.uyari ? 'info' : 'success');
          await ciz(modal);
          await onDegisti();
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          kaydet.disabled = false;
        }
      }));
      for (const dugme of modal.querySelectorAll('[data-pesin-kaynak]')) {
        dugme.addEventListener('click', UI.kilitli(async () => {
          const h = c.hareketler.find((x) => x.id === Number(dugme.dataset.pesinKaynak));
          try {
            const kaynak = await UI.pesinKaynakSor({ tutar: h.tutar }, { sonra: false });
            if (!kaynak) return;
            const r = await Api.post(`/api/tedarikciler/hareketler/${h.id}/pesin-kaynak`, { kaynak });
            UI.toast(WebDil.t(r.kasadan ? 'Peşin ödeme kasadan düşüldü' : 'Ödeme banka/kart olarak kaydedildi'), 'success');
            await ciz(modal);
            await onDegisti();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
      }
      for (const dugme of modal.querySelectorAll('[data-odeme-geri]')) {
        dugme.addEventListener('click', UI.kilitli(async () => {
          dugme.disabled = true;
          try {
            if (!(await UI.onay('Ödeme geri alınsın mı?'))) return;
            await Api.del('/api/tedarikciler/hareketler/' + dugme.dataset.odemeGeri);
            UI.toast('Ödeme geri alındı', 'success');
            await ciz(modal);
            await onDegisti();
          } catch (err) {
            UI.toast(err.message, 'error');
          } finally {
            dugme.disabled = false;
          }
        }));
      }
    };
    const modal = UI.openModal(`
      <div class="modal-genis"><h3>${UI.esc(tedarikci.firma_adi)} — Cari Hesap</h3><div id="cari-icerik"><div class="empty-state">Yükleniyor...</div></div></div>
      <div class="modal-actions"><button type="button" class="secondary" data-action="mutabakat">${WebDil.t('Mutabakat yazısı')}</button><button type="button" class="secondary" data-action="kapat">Kapat</button></div>
    `);
    modal.querySelector('[data-action="mutabakat"]').addEventListener('click', () => {
      UI.closeModal(modal);
      mutabakatAc(tedarikci);
    });
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    try {
      await ciz(modal);
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  // Cari mutabakat yazisi: secilen gundeki bakiye, hareket ozeti ve tedarikcinin yaniti icin bos alanlar
  const MUTABAKAT_YON = { eczane_borclu: 'Eczanemiz borçlu / firmanız alacaklı', eczane_alacakli: 'Eczanemiz alacaklı / firmanız borçlu', kapali: 'Bakiye yok' };
  async function mutabakatAc(tedarikci) {
    const yaziHtml = (m) => {
      const para = (n, kod) => paraGoster(n, kod);
      return `<p style="margin:0"><b>${UI.esc(m.eczane.ad)}</b><br><small>${UI.esc(m.eczane.adres || '')} ${UI.esc(m.eczane.telefon || '')}</small></p>
        <h3 style="margin:12px 0 4px">CARİ HESAP MUTABAKAT YAZISI</h3>
        <p style="margin:0 0 10px">Düzenleme tarihi: ${UI.tarih(m.duzenleme_tarihi)} · Mutabakat tarihi: <b>${UI.tarih(m.tarih)}</b></p>
        <p style="margin:0 0 10px">Sayın <b>${UI.esc(m.tedarikci.firma_adi)}</b>${m.tedarikci.vergi_no ? ` (VKN ${UI.esc(m.tedarikci.vergi_no)})` : ''}</p>
        <p>Kayıtlarımıza göre ${UI.tarih(m.tarih)} tarihi sonundaki cari hesap bakiyeniz aşağıdadır. Kendi kayıtlarınızla karşılaştırıp sonucu bize bildirmenizi rica ederiz.</p>
        <table id="mutabakat-bakiye"><thead><tr><th>Para birimi</th><th class="num">Bakiye</th><th>Yön</th></tr></thead><tbody>
          ${m.bakiyeler.map((b) => `<tr><td>${UI.esc(b.para_birimi)}</td><td class="num"><b>${para(Math.abs(b.bakiye), b.para_birimi)}</b></td><td>${MUTABAKAT_YON[b.yon]}</td></tr>`).join('')}
        </tbody></table>
        <p style="margin:14px 0 4px"><b>Hareket özeti</b> (${UI.tarih(m.donem_baslangici)} – ${UI.tarih(m.tarih)})</p>
        ${m.bakiyeler.map((b) => `<table><thead><tr><th>${UI.esc(b.para_birimi)}</th><th class="num">Tutar</th></tr></thead><tbody>
          <tr><td>Dönem başı bakiyesi</td><td class="num">${para(b.acilis, b.para_birimi)}</td></tr>
          <tr><td>Gelen faturalar (${b.fatura_adedi} adet)</td><td class="num">${para(b.yeni_borc, b.para_birimi)}</td></tr>
          <tr><td>İadeler</td><td class="num">${para(b.iade ? -b.iade : 0, b.para_birimi)}</td></tr>
          <tr><td>Düzeltmeler</td><td class="num">${para(b.duzeltme, b.para_birimi)}</td></tr>
          <tr><td>Ödemeler</td><td class="num">${para(b.odeme ? -b.odeme : 0, b.para_birimi)}</td></tr>
          <tr><td><b>Dönem sonu bakiyesi</b></td><td class="num"><b>${para(b.bakiye, b.para_birimi)}</b></td></tr>
        </tbody></table>`).join('')}
        <p><small>Artı bakiye eczanemizin borcunu, eksi bakiye alacağını gösterir.</small></p>
        <p style="margin:16px 0 4px"><b>Firmanın yanıtı</b></p>
        <p>☐ Bakiyede mutabıkız.<br>☐ Mutabık değiliz. Kayıtlarımızdaki bakiye: ____________________ &nbsp; Para birimi: ________</p>
        <p>Açıklama: ______________________________________________________________</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:28px">
          <div>${UI.esc(m.eczane.ad)}<br>Ad soyad, tarih, kaşe ve imza<br><br><br>____________________</div>
          <div>${UI.esc(m.tedarikci.firma_adi)}<br>Ad soyad, tarih, kaşe ve imza<br><br><br>____________________</div>
        </div>`;
    };
    const modal = UI.openModal(`
      <div class="modal-genis">
        <h3>${WebDil.t('Cari mutabakat yazısı')}</h3>
        <label>${WebDil.t('Mutabakat tarihi')}<input id="mutabakat-tarih" type="date" value="${UI.bugun()}" max="${UI.bugun()}" style="display:block;max-width:200px" /></label>
        <p id="mutabakat-uyari" class="form-ipucu" role="status"></p>
        <div id="mutabakat-yazi" class="yazdirilabilir"></div>
      </div>
      <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${WebDil.t('Kapat')}</button><button type="button" data-action="yazdir" disabled>${WebDil.t('Yazdır')}</button></div>`);
    const tarih = modal.querySelector('#mutabakat-tarih');
    const yazdir = modal.querySelector('[data-action="yazdir"]');
    let sira = 0;
    const yukle = async () => {
      const bu = ++sira;
      const uyari = modal.querySelector('#mutabakat-uyari');
      const yazi = modal.querySelector('#mutabakat-yazi');
      yazdir.disabled = true;
      try {
        const m = await Api.get(`/api/tedarikciler/${tedarikci.id}/mutabakat?tarih=${encodeURIComponent(tarih.value)}`);
        if (bu !== sira) return;
        uyari.textContent = m.haric_hareket
          ? WebDil.t('{adet} hareketin tarihi, para birimi ya da tutarı belli değil; yazıdaki bakiyeye girmedi. Göndermeden önce cari hesabı kontrol edin.', { adet: m.haric_hareket })
          : '';
        yazi.innerHTML = yaziHtml(m);
        yazdir.disabled = false;
      } catch (err) {
        if (bu !== sira) return;
        yazi.innerHTML = '';
        uyari.textContent = err.message;
      }
    };
    tarih.addEventListener('change', yukle);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    yazdir.addEventListener('click', () => window.print());
    await yukle();
  }

  function hareketEtiketi(h) {
    if (h.ters_odeme_id) return `Ödeme geri alma · #${h.ters_odeme_id}`;
    if (h.ters_hareket_id) return `Ters kayıt · #${h.ters_hareket_id}`;
    if (h.geri_alindi) return '<span class="badge muted">Ödeme geri alındı</span>';
    if (h.hareket_turu === 'iade') return 'İade';
    if (h.hareket_turu === 'duzeltme') return 'Düzeltme';
    if (h.tip === 'fatura') return '<span class="badge warn">Fatura</span>';
    const sekil = ODEME_SEKLI[h.odeme_sekli];
    return `Ödeme${sekil ? ` · ${sekil}` : ''}${h.kasadan ? ` · ${WebDil.t('kasadan')}` : ''}`;
  }

  const view = {
    async render(container, { user, sorgu }) {
      let liste = [];
      const yonetici = user.rol === 'admin' || user.rol === 'eczaci';
      const vadeSorgu = sorgu?.get?.('vade');
      const ilkVade = vadeSorgu && Object.hasOwn(VADE_ARALIKLARI, vadeSorgu) ? vadeSorgu : '30';
      const qSorgu = sorgu?.get?.('q') || '';
      if (vadeSorgu || qSorgu) history.replaceState(null, '', '#tedarikciler');
      container.innerHTML = `
        ${yonetici ? `<div id="borcsuz-kart"></div><div class="card" id="vade-kart">
          <div class="kart-bas"><h3>Ödemeler ve Vadeler</h3></div>
          <div class="toolbar">
            <label>Vade aralığı <select id="vade-aralik">${['bugun', 'yarin', '7', '15', '30', 'gecikmis', 'tumu']
              .map((k) => `<option value="${k}" ${k === ilkVade ? 'selected' : ''}>${VADE_ARALIKLARI[k]}</option>`).join('')}</select></label>
            <label>Görünüm <select id="vade-gorunum"><option value="liste">Liste</option><option value="takvim">Takvim</option></select></label>
            <span class="spacer"></span>
            <a class="dugme secondary" href="#faturalar?sekme=raporlar">Ay sonu alış özeti</a>
            <a class="dugme secondary" href="#faturalar?sekme=odemeler">Fatura ödemeleri</a>
          </div>
          <div id="vade-sonuc" aria-live="polite"></div>
        </div>` : ''}
        <div class="toolbar">
          <input id="tedarikci-ara" placeholder="Tedarikçi ara..." value="${UI.esc(qSorgu)}" style="max-width:320px" />
          ${yonetici ? '<div class="sayfa-ustu-eylem"><button id="yeni-tedarikci-btn">Yeni tedarikçi</button></div>' : ''}
        </div>
        <div class="card">
          <table class="ek-tablo">
            <thead><tr><th>Firma Adı</th><th>Yetkili</th><th>Telefon</th><th>E-posta</th><th>Ödeme şekli</th><th></th></tr></thead>
            <tbody id="tedarikci-tbody"></tbody>
          </table>
        </div>
      `;

      const yenile = async (q) => {
        liste = await Api.get('/api/tedarikciler' + (q ? '?q=' + encodeURIComponent(q) : ''));
        const tbody = container.querySelector('#tedarikci-tbody');
        tbody.innerHTML = liste.length
          ? liste
              .map(
                (t) => `<tr>
                  <td data-et="Firma">${UI.esc(t.firma_adi)}</td>
                  <td data-et="Yetkili">${UI.esc(t.yetkili || '-')}</td>
                  <td data-et="Telefon">${UI.esc(t.telefon || '-')}</td>
                  <td data-et="E-posta">${UI.esc(t.email || '-')}</td>
                  <td data-et="Ödeme şekli">${VARSAYILAN_ODEME[t.varsayilan_odeme_sekli] ? `<span class="badge ${VARSAYILAN_ODEME[t.varsayilan_odeme_sekli][0]}">${VARSAYILAN_ODEME[t.varsayilan_odeme_sekli][1]}</span>${t.varsayilan_odeme_sekli === 'haftalik' && HAFTA_GUNLERI[t.haftalik_odeme_gunu - 1] ? ` <small class="form-ipucu">${HAFTA_GUNLERI[t.haftalik_odeme_gunu - 1]}</small>` : ''}` : '-'}</td>
                  <td class="actions-col" data-et="" style="flex-wrap:wrap;white-space:normal">${
                    yonetici
                      ? `<a class="dugme secondary" href="#faturalar?tedarikci=${encodeURIComponent(t.firma_adi)}">Faturalar</a>
                    <button class="secondary" data-action="cari" data-id="${t.id}">Cari Hesap</button>
                    <details class="satir-menu" data-kaydirirken-konumla><summary class="dugme secondary">${WebDil.t('Diğer')}</summary><div class="satir-menu-liste">
                    <a class="dugme secondary" href="#raporlar?tip=alis-grafikleri&amp;tedarikci=${encodeURIComponent(t.firma_adi)}&amp;tedarikci_id=${Number(t.id)}" aria-label="${UI.esc(t.firma_adi)} alış grafikleri">Alış Grafikleri</a>
                    <button class="secondary" data-action="duzenle" data-id="${t.id}">Düzenle</button>
                    <button class="danger" data-action="sil" data-id="${t.id}">Sil</button></div></details>`
                      : ''
                  }</td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="6" class="empty-state">Kayıt bulunamadı</td></tr>';
      };

      let timer;
      container.querySelector('#tedarikci-ara').addEventListener('input', (e) => {
        clearTimeout(timer);
        timer = setTimeout(() => yenile(e.target.value), 250);
      });

      const vadeAralik = container.querySelector('#vade-aralik');
      const vadeGorunum = container.querySelector('#vade-gorunum');
      const vadeSonuc = container.querySelector('#vade-sonuc');
      let vadeIstegi = 0;
      const vadeleriYukle = async () => {
        if (!yonetici) return;
        const no = ++vadeIstegi;
        vadeSonuc.textContent = 'Yükleniyor…';
        try {
          const v = await Api.get('/api/tedarikciler/vadeler/liste?aralik=' + encodeURIComponent(vadeAralik.value));
          if (no !== vadeIstegi) return;
          if (!v.liste.length) {
            vadeSonuc.textContent = 'Bu aralıkta açık ödeme yok.';
            return;
          }
          const toplam = v.toplamlar.map((g) => paraGoster(g.tutar, g.para_birimi)).join(' · ');
          vadeSonuc.innerHTML = `<p>Toplam <b>${toplam}</b></p>` + (vadeGorunum.value === 'takvim' ? vadeTakvimi(v.liste, v.bugun)
            : `<table><thead><tr><th>Vade</th><th>Tedarikçi</th><th>Belge</th><th class="num">Kalan</th></tr></thead><tbody>
                ${v.liste.map((f) => `<tr><td>${UI.tarih(f.vade)} ${f.gecikmis ? '<span class="badge danger">Gecikti</span>' : ''}</td>
                  <td>${UI.esc(f.firma_adi)}</td><td>${UI.esc(belgeAdi(f))}</td>
                  <td class="num">${paraGoster(f.kalan, f.para_birimi)}</td></tr>`).join('')}</tbody></table>`);
        } catch (err) {
          if (no === vadeIstegi) vadeSonuc.textContent = err.message;
        }
      };

      if (yonetici) {
        vadeAralik.addEventListener('change', vadeleriYukle);
        vadeGorunum.addEventListener('change', vadeleriYukle);
        const ustMenu = SayfaIsleri.ustEylem?.(container) || container;
        ustMenu.querySelector('#yeni-tedarikci-btn').addEventListener('click', () => {
          const modal = UI.openModal(formHtml(null));
          formuBagla(modal, null, () => yenile(container.querySelector('#tedarikci-ara').value));
        });
      }

      container.addEventListener('click', UI.kilitli(async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const id = Number(btn.dataset.id);
        const t = liste.find((x) => x.id === id);

        if (btn.dataset.action === 'cari') {
          cariAc(t, user.rol === 'admin', vadeleriYukle);
        } else if (btn.dataset.action === 'duzenle') {
          const modal = UI.openModal(formHtml(t));
          formuBagla(modal, t, () => yenile(container.querySelector('#tedarikci-ara').value));
        } else if (btn.dataset.action === 'sil') {
          if (!(await UI.confirmSil(`"${t.firma_adi}" silinsin mi?`))) return;
          try {
            await Api.del(`/api/tedarikciler/${id}`);
            UI.toast('Tedarikçi silindi', 'success');
            yenile(container.querySelector('#tedarikci-ara').value);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }
      }));

      if (yonetici) window.TedarikciSecimi.borcsuzKartiCiz(container.querySelector('#borcsuz-kart'), vadeleriYukle);
      await Promise.all([yenile(qSorgu || undefined), vadeleriYukle()]);
    }
  };

  Views.tedarikciler = view;
})();
