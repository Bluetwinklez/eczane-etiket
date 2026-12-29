/* global SayfaIsleri */
(function () {
  let liste = [];
  let tedarikciler = [];
  let oneriler = [];
  let mevsimsel = { urunler: [], kategoriler: [], sezonlar: [] };

  const DURUM_ROZETI = {
    beklemede: '<span class="badge warn">Beklemede</span>',
    gonderildi: '<span class="badge muted">Gönderildi</span>',
    kismi_teslim: '<span class="badge warn">Kısmi teslim</span>',
    teslim_alindi: '<span class="badge ok">Teslim Alındı</span>',
    iptal: '<span class="badge danger">İptal</span>'
  };

  function yeniSiparisModalGoster(onKaydedildi, ekler = []) {
    // Mevsimsel tahminden secilenler: akilli oneride olmayanlar listeye eklenir, hepsi isaretli gelir
    const ekIdler = new Set(ekler.map((e) => e.id));
    const satirlar = oneriler.map((o) => ({ ...o, secili: ekIdler.has(o.ilac_id) }));
    for (const e of ekler) {
      const var_ = satirlar.find((o) => o.ilac_id === e.id);
      if (var_) var_.onerilen_adet = Math.max(var_.onerilen_adet, e.oneri);
      else satirlar.push({ ilac_id: e.id, ad: e.ad, stok: e.stok, son_satis: e.son_satis, yetecek_gun: null, onerilen_adet: Math.max(1, e.oneri), neden: 'mevsimsel', secili: true });
    }
    const modal = UI.openModal(`
      <h3>Yeni Sipariş Oluştur</h3>
      <div class="form-grid">
        <div>
          <label>Tedarikçi</label>
          <select id="sp-tedarikci">
            ${tedarikciler.map((t) => `<option value="${t.id}">${UI.esc(t.firma_adi)}</option>`).join('')}
          </select>
        </div>
      </div>
      <p style="color:var(--text-muted);font-size:13px">Kritik stok altındaki veya son 30 günün satış hızına göre 7 günden önce bitecek ürünler önerildi. Önerilen adet stoğu 30 günlük ihtiyaca tamamlar.</p>
      <table>
        <thead><tr><th></th><th>İlaç</th><th class="num">Stok</th><th class="num">30 Gün Satış</th><th class="num">Yeter</th><th class="num">Sipariş Adedi</th></tr></thead>
        <tbody id="sp-oneri-tbody">
          ${satirlar
            .map(
              (o) => `<tr>
                <td><input type="checkbox" class="sp-sec" data-id="${o.ilac_id}" style="width:auto" ${o.secili ? 'checked' : ''} /></td>
                <td>${UI.esc(o.ad)} ${o.neden === 'mevsimsel' ? '<span class="badge muted">Mevsimsel</span>' : o.neden === 'hizli_tukeniyor' ? '<span class="badge warn">Hızlı tükeniyor</span>' : '<span class="badge danger">Kritik</span>'}</td>
                <td class="num">${o.stok}</td>
                <td class="num">${o.son_satis}</td>
                <td class="num">${o.yetecek_gun === null ? '-' : o.yetecek_gun + ' gün'}</td>
                <td class="num"><input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" class="sp-adet" data-id="${o.ilac_id}" min="1" value="${o.onerilen_adet}" style="width:80px" /></td>
              </tr>`
            )
            .join('') || '<tr><td colspan="6" class="empty-state">Sipariş önerisi yok</td></tr>'}
        </tbody>
      </table>
      <div><label>Not (opsiyonel)</label><textarea id="sp-not" rows="2"></textarea></div>
      <div class="modal-actions">
        <button type="button" class="secondary" data-action="kapat">Vazgeç</button>
        <button type="button" data-action="olustur">Siparişi Oluştur</button>
      </div>
    `);

    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('[data-action="olustur"]').addEventListener('click', UI.kilitli(async () => {
      if (SayiAlani.engel(modal)) return;
      const kalemler = [];
      modal.querySelectorAll('.sp-sec:checked').forEach((cb) => {
        const id = Number(cb.dataset.id);
        const adetInput = modal.querySelector(`.sp-adet[data-id="${id}"]`);
        kalemler.push({ ilac_id: id, istenen_adet: Number(adetInput.value) });
      });
      if (kalemler.length === 0) {
        UI.toast('En az bir ilaç seçin', 'error');
        return;
      }
      try {
        await Api.post('/api/siparisler', {
          tedarikci_id: Number(modal.querySelector('#sp-tedarikci').value),
          notlar: modal.querySelector('#sp-not').value || null,
          kalemler
        });
        UI.toast('Sipariş oluşturuldu', 'success');
        UI.closeModal(modal);
        onKaydedildi();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  async function detayGoster(container, siparis) {
    const detay = await Api.get(`/api/siparisler/${siparis.id}`);
    // Teslim alinabilir sipariste her kalem icin parti no / SKT girilebilir
    const teslimAlinabilir = detay.durum === 'beklemede' || detay.durum === 'gonderildi';
    const satirlar = detay.kalemler
      .map(
        (k) => `<tr><td>${UI.esc(k.ilac_adi)}</td><td class="num">${k.istenen_adet}</td><td class="num">${k.teslim_alinan}</td><td class="num">${UI.tl(k.tahmini_birim_fiyat)}</td><td class="num">${UI.tl(k.istenen_adet * k.tahmini_birim_fiyat)}</td>${
          teslimAlinabilir
            ? `<td><input class="sp-parti" data-kalem="${k.id}" placeholder="Parti/Lot" style="min-width:90px" /></td><td><input class="sp-skt" data-kalem="${k.id}" type="date" /></td>`
            : ''
        }</tr>`
      )
      .join('');
    const toplam = detay.kalemler.reduce((s, k) => s + k.istenen_adet * k.tahmini_birim_fiyat, 0);

    const aksiyonlar = [];
    if (detay.durum === 'beklemede') aksiyonlar.push('<button data-action="gonderildi">Gönderildi Olarak İşaretle</button>');
    if (detay.durum === 'beklemede' || detay.durum === 'gonderildi')
      aksiyonlar.push('<button data-action="teslim_alindi">Teslim Alındı (Stoğa Ekle)</button>');
    if (detay.durum === 'kismi_teslim') aksiyonlar.push('<label>Kapatma gerekçesi <select id="sp-kapatma"><option value="">Seçin</option><option value="depo_gonderemedi">Depo gönderemedi</option><option value="iptal">İptal</option></select></label><button class="danger" data-action="kismi-kapat">Açık miktarı kapat</button>');
    if (detay.durum === 'beklemede') aksiyonlar.push('<button class="danger" data-action="iptal">İptal Et</button>');

    const modal = SayfaIsleri.pencereAc(container, `
      <h3 class="modal-genis">Sipariş #${detay.id} — ${DURUM_ROZETI[detay.durum]}</h3>
      <p style="color:var(--text-muted);font-size:13px">${UI.esc(detay.notlar || '')}</p>
      <table>
        <thead><tr><th>İlaç</th><th class="num">Adet</th><th class="num">Teslim alınan</th><th class="num">Birim Fiyat</th><th class="num">Tutar</th>${
          teslimAlinabilir ? '<th>Parti No</th><th>SKT</th>' : ''
        }</tr></thead>
        <tbody>${satirlar}</tbody>
      </table>
      ${teslimAlinabilir ? '<p class="form-ipucu">Parti No ve SKT boş bırakılırsa ilacın varsayılan SKT\'si kullanılır.</p>' : ''}
      <div class="cart-total"><span>Tahmini Toplam</span><span>${UI.tl(toplam)}</span></div>
      <div class="sp-gonder"><span class="form-ipucu">Depoya gönder:</span><a class="hap-link" href="/api/siparisler/${detay.id}/form" target="_blank" rel="noopener">Sipariş formu (PDF) ${Ikon.svg('ok')}</a><a class="hap-link" href="/api/siparisler/${detay.id}/csv" download title="Depo B2B portalındaki dosyadan sipariş ekranına yüklenir (barkod + adet)">Depo dosyası (CSV)</a>${detay.durum !== 'iptal' ? `<button class="secondary" data-action="eposta" title="${UI.esc(detay.tedarikci_email || 'Tedarikçide e-posta yok')}">E-postayla gönder</button>` : ''}</div>
      <div class="modal-actions">${aksiyonlar.join('')}<button class="secondary" data-action="kapat">Kapat</button></div>
    `);

    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    const epostaBtn = modal.querySelector('[data-action="eposta"]');
    if (epostaBtn)
      epostaBtn.addEventListener('click', UI.kilitli(async () => {
        let adres = detay.tedarikci_email || '';
        if (!adres) {
          const mesaj = WebDil.t('{firma} için e-posta adresi:', { firma: detay.firma_adi || WebDil.t('Tedarikçi') });
          adres = (await UI.sor(mesaj) || '').trim();
          if (!adres) return;
        }
        epostaBtn.disabled = true;
        try {
          const r = await Api.post(`/api/siparisler/${detay.id}/eposta`, { adres });
          if (r.durum === 'gonderildi') {
            UI.toast(`Sipariş ${r.adres} adresine gönderildi`, 'success');
            UI.closeModal(modal);
            await view.render(container);
          } else {
            // SMTP ayarli degil: e-posta programinda hazir taslak acilir; CSV elle eklenir
            window.location.href = r.mailto;
            UI.toast('E-posta programında taslak açıldı. "Depo dosyası (CSV)"yı indirip ekleyebilirsiniz.', 'info');
          }
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          epostaBtn.disabled = false;
        }
      }));
    modal.querySelector('[data-action="kismi-kapat"]')?.addEventListener('click', UI.kilitli(async () => {
      try {
        await Api.post(`/api/siparisler/${detay.id}/kapat`, { gerekce: modal.querySelector('#sp-kapatma').value });
        UI.closeModal(modal);
        UI.toast('Sipariş durumu güncellendi', 'success');
        await view.render(container);
      } catch (err) { UI.toast(err.message, 'error'); }
    }));
    ['gonderildi', 'teslim_alindi', 'iptal'].forEach((durum) => {
      const btn = modal.querySelector(`[data-action="${durum}"]`);
      if (!btn) return;
      btn.addEventListener('click', UI.kilitli(async () => {
        try {
          const govde = { durum };
          if (durum === 'teslim_alindi') {
            govde.partiler = {};
            govde.skt_bos_sor = true;
            detay.kalemler.forEach((k) => {
              const partiNo = modal.querySelector(`.sp-parti[data-kalem="${k.id}"]`).value.trim();
              const skt = modal.querySelector(`.sp-skt[data-kalem="${k.id}"]`).value;
              if (partiNo || skt) govde.partiler[k.id] = { parti_no: partiNo || null, skt: skt || null };
            });
          }
          let r;
          while (!r) {
            try {
              r = await Api.put(`/api/siparisler/${detay.id}/durum`, govde);
            } catch (err) {
              if (err.data?.kod === 'siparis_stokta' && !govde.mal_kabul_id) {
                if (await UI.onay(`${err.message} Sipariş bu girişe bağlansın mı? Stok değişmez.`)) govde.mal_kabul_id = err.data.mal_kabul_id;
                else if (await UI.onay('Bu ayrı bir teslimat mı? Onaylarsanız ürünler stoğa ayrıca eklenir.', { tehlikeli: true })) govde.ayri_mal_onay = true;
                else return;
              } else if (err.data?.kod === 'skt_bos' && govde.skt_bos_onay === undefined) {
                const karar = await UI.sktBosSor(err.message);
                if (karar === null) return;
                govde.skt_bos_onay = karar;
              } else if (err.data?.kod === 'skt_gecmis' && !govde.skt_gecmis_onay && await UI.onay(`${err.message} Yine de stoğa eklensin mi?`, { tehlikeli: true })) {
                govde.skt_gecmis_onay = true;
              } else if (err.data?.kod === 'geri_cagirma' && !govde.geri_cagirma_onay && await UI.onay(`${err.message} Yine de stoğa eklensin mi?`, { tehlikeli: true })) {
                govde.geri_cagirma_onay = true;
              } else throw err;
            }
          }
          UI.toast(r.baglandi ? `Sipariş mal kabul #${r.mal_kabul_id} girişine bağlandı, stok değişmedi.` : r.mal_kabul_id ? `Stoğa eklendi (mal kabul #${r.mal_kabul_id}). Fatura gelince bu girişe bağlayın.` : 'Sipariş durumu güncellendi', 'success');
          UI.closeModal(modal);
          await view.render(container);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
    });
  }

  // Bitmek uzere olan urunler, en ucuza alinan depoya gore gruplanmis taslak siparisler
  // stok: Stok Analizi'nden gelen secim { gun: analiz donemi, ids: [] } (bos ids = bitecek / tukenenler); gun burada hedef gun olur
  async function otomatikSiparis(container, tedarikciler, gun = 7, stok = null, zam = null, alis = null) {
    let v, depolar;
    const adres = alis ? '/api/siparisler/alis-onerileri?tedarikci_id=' + encodeURIComponent(alis) : zam ? '/api/zam-gunu/taslak?' + zam : stok
      ? `/api/stok-analizi/siparis-onerisi?gun=${stok.gun}&hedef=${gun}${stok.ids && stok.ids.length ? '&ids=' + stok.ids.join(',') : ''}`
      : `/api/siparisler/oneri?gun=${gun}`;
    try {
      [v, depolar] = await Promise.all([Api.get(adres), Api.get('/api/siparisler/depolar')]);
    } catch (err) {
      return UI.toast(err.message, 'error');
    }
    if (alis) v.gruplar = v.gruplar.map((g) => ({ ...g, tutar: null, kalemler: g.kalemler.map((k) => ({ ...k, yetecek_gun: k.hiz.yeterlilik_gun, alternatifler: [] })) }));
    const esc = (v) => UI.esc(String(v ?? ''));
    const canliDepolar = new Set(depolar.filter((d) => d.fiyat_stok).map((d) => d.id));
    const tedSecenek = (sec) => `<option value="">— depo seçin —</option>${tedarikciler.map((t) => `<option value="${esc(t.id)}" ${sec === t.id ? 'selected' : ''}>${UI.esc(t.firma_adi)}</option>`).join('')}`;
    const m = SayfaIsleri.pencereAc(container, `
      <h3 class="modal-genis">Otomatik sipariş listesi</h3>
      ${
        alis
          ? `<p>${esc(v.uyari)} Adetleri ve tedarikçiyi kontrol edip taslağı onaylayın. Güncel teklif yoksa fiyat boş kalır; kayıt sırasında mevcut katalog alış fiyatı kullanılır.</p>`
          : zam
          ? '<p>Zam günü hazırlığının nakit sınırına göre hesaplanan adetleri. Önizlemeyi inceleyin, depoyu ve grubu seçip onaylayın. Adetleri değiştirirseniz nakit sınırını yeniden kontrol edin. Son kullanma uyarıları hazırlık ekranındadır.</p>'
          : stok
          ? `<p class="form-ipucu" style="margin-top:0">Stok Analizi'nden (son ${stok.gun} günün satış hızı) ${stok.ids && stok.ids.length ? 'seçilen' : 'bitecek ve tükenen'} ürünler; <select id="os-gun" style="width:auto;display:inline-block">${v.hedefler.map((g) => `<option value="${g}" ${g === v.hedef ? 'selected' : ''}>${g} gün</option>`).join('')}</select> yetecek kadar önerildi (eldeki stok ve yoldaki siparişler düşüldü). Her ürün son 6 ayda <b>en ucuza aldığınız depoya</b> göre gruplandı.</p>`
          : `<p class="form-ipucu" style="margin-top:0">Satış hızına göre <select id="os-gun" style="width:auto;display:inline-block">${[3, 7, 14, 30].map((g) => `<option value="${g}" ${g === v.gun ? 'selected' : ''}>${g} gün</option>`).join('')}</select> içinde bitecek ürünler, 30 günlük ihtiyaç kadar önerildi. Yoldaki (bekleyen) siparişler düşüldü. Her ürün son 6 ayda <b>en ucuza aldığınız depoya</b> göre gruplandı.</p>`
      }
      ${
        v.gruplar.length
          ? v.gruplar
              .map(
                (g, gi) => `<div class="card" style="margin:0 0 10px" data-grup="${esc(gi)}">
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><label style="margin:0;flex:1"><input type="checkbox" class="os-grup" data-g="${esc(gi)}" style="width:auto" ${g.tedarikci_id ? 'checked' : ''} /> <b>${UI.esc(g.tedarikci)}</b></label>
                <select class="os-ted" aria-label="Sipariş deposu" data-g="${esc(gi)}" style="width:auto">${tedSecenek(g.tedarikci_id)}</select><b class="os-tutar">${g.tutar == null ? 'Tutar hesaplanmadı' : esc(UI.tl(g.tutar))}</b>
                <button type="button" class="secondary" data-depo-fiyat ${canliDepolar.has(g.tedarikci_id) ? '' : 'hidden'}>Depodan canlı fiyat/stok sor</button></div>
              <div data-depo-sonuc></div>
              <div class="tablo-kaydir"><table><thead><tr><th></th><th>Ürün</th><th class="num">Stok</th><th class="num">Yeter</th><th class="num">Yolda</th><th class="num">Adet</th><th class="num">Birim</th><th>Diğer depolar</th></tr></thead><tbody>
              ${g.kalemler
                .map(
                  (k, ki) => `<tr><td><input type="checkbox" class="os-kalem" aria-label="Ürünü siparişe ekle" data-g="${esc(gi)}" data-k="${esc(ki)}" checked style="width:auto" /></td><td>${UI.esc(k.ad)}</td><td class="num">${esc(k.stok)}</td><td class="num">${esc(k.yetecek_gun)} gün</td><td class="num">${esc(k.yolda || '-')}</td>
                    <td class="num"><input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" class="os-adet" aria-label="Sipariş adedi" data-g="${esc(gi)}" data-k="${esc(ki)}" value="${esc(k.istenen_adet)}" style="width:70px" /></td><td class="num">${k.tahmini_birim_fiyat == null ? 'Fiyat girilmedi' : esc(UI.tl(k.tahmini_birim_fiyat))}</td>
                    <td><small class="form-ipucu">${k.alternatifler.map((a) => `${UI.esc(a.tedarikci)} ${a.fark_yuzde !== null ? `+%${a.fark_yuzde.toLocaleString('tr-TR')}` : ''}`).join(' · ') || '-'}</small></td></tr>`
                )
                .join('')}</tbody></table></div></div>`
              )
              .join('')
          : '<div class="empty-state">Yakında bitecek ürün yok</div>'
      }
      <div class="modal-actions"><button class="secondary" data-action="kapat">Kapat</button>${v.gruplar.length ? '<button id="os-olustur">Seçilenleri taslak sipariş yap</button>' : ''}</div>`);
    m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
    m.querySelector('#os-gun')?.addEventListener('change', (e) => {
      UI.closeModal(m);
      otomatikSiparis(container, tedarikciler, Number(e.target.value), stok);
    });
    for (const grup of m.querySelectorAll('[data-grup]')) {
      const secim = grup.querySelector('.os-ted');
      const dugme = grup.querySelector('[data-depo-fiyat]');
      const hedef = grup.querySelector('[data-depo-sonuc]');
      const g = v.gruplar[Number(grup.dataset.grup)];
      const grupKutusu = grup.querySelector('.os-grup');
      const kutular = [...grup.querySelectorAll('.os-kalem')];
      const adetler = [...grup.querySelectorAll('.os-adet')];
      const toplamYaz = () => {
        if (g.tutar == null) return;
        const toplam = g.kalemler.reduce((t, k, i) => t + (kutular[i].checked ? (Number(adetler[i].value) || 0) * (k.tahmini_birim_fiyat || 0) : 0), 0);
        grup.querySelector('.os-tutar').textContent = UI.tl(Math.round(toplam * 100) / 100);
      };
      // Depo seçiliyken işaretlenen ürün grubunu da siparişe katar; hiç ürün kalmazsa grup çıkar
      const grubuIsaretle = () => { grupKutusu.checked = Boolean(secim.value) && kutular.some((x) => x.checked); };
      grup.addEventListener('input', (e) => { if (e.target.matches('.os-adet')) toplamYaz(); });
      grup.addEventListener('change', (e) => {
        if (e.target.matches('.os-kalem')) {
          if (e.target.checked && secim.value) grupKutusu.checked = true;
          else if (!kutular.some((x) => x.checked)) grupKutusu.checked = false;
        }
        if (e.target.matches('.os-kalem, .os-adet')) toplamYaz();
      });
      secim.addEventListener('change', () => {
        if (secim.value) grubuIsaretle();
        dugme.hidden = !canliDepolar.has(Number(secim.value));
        hedef.replaceChildren();
      });
      dugme.addEventListener('click', UI.kilitli(async () => {
        const id = Number(secim.value);
        const idler = [...grup.querySelectorAll('.os-kalem:checked')].map((x) => g.kalemler[Number(x.dataset.k)].ilac_id);
        if (!idler.length) return UI.toast('Önce sorgulanacak ürünleri seçin.', 'error');
        dugme.disabled = true;
        try {
          const teklifler = [];
          for (let i = 0; i < idler.length; i += 100) {
            teklifler.push(...await Api.post(`/api/siparisler/depolar/${id}/fiyat-stok`, { ilac_idler: idler.slice(i, i + 100) }));
          }
          if (id !== Number(secim.value) || !hedef.isConnected) return;
          const adlar = new Map(g.kalemler.map((x) => [x.ilac_id, x.ad]));
          hedef.innerHTML = teklifler.length ? `<ul>${teklifler.map((x) => `<li>${UI.esc(adlar.get(x.ilac_id))} · ${x.fiyat === null ? 'Fiyat yok' : UI.tl(x.fiyat)} · ${x.stok === null ? 'Stok bilgisi yok' : x.stok + ' stokta'}</li>`).join('')}</ul>`
            : '<p class="form-ipucu">Depodan fiyat veya stok sonucu alınamadı.</p>';
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          dugme.disabled = false;
        }
      }));
    }
    const olustur = m.querySelector('#os-olustur');
    if (olustur)
      olustur.addEventListener('click', UI.kilitli(async () => {
        if (SayiAlani.engel(m)) return;
        const gruplar = v.gruplar
          .map((g, gi) => ({
            secili: m.querySelector(`.os-grup[data-g="${gi}"]`).checked,
            tedarikci_id: Number(m.querySelector(`.os-ted[data-g="${gi}"]`).value) || null,
            kalemler: g.kalemler
              .map((k, ki) => ({ ilac_id: k.ilac_id, tahmini_birim_fiyat: k.tahmini_birim_fiyat, istenen_adet: Number(m.querySelector(`.os-adet[data-g="${gi}"][data-k="${ki}"]`).value), secili: m.querySelector(`.os-kalem[data-g="${gi}"][data-k="${ki}"]`).checked }))
              .filter((k) => k.secili && k.istenen_adet > 0)
          }))
          .filter((g) => g.secili && g.kalemler.length);
        if (gruplar.some((g) => !g.tedarikci_id)) return UI.toast('Seçili her grup için depo seçin', 'error');
        if (!gruplar.length) return UI.toast('Seçili ürün yok', 'error');
        try {
          const r = await Api.post('/api/siparisler/oneri', { gruplar });
          UI.toast(`${r.siparisler.length} taslak sipariş oluşturuldu`, 'success');
          UI.closeModal(m);
          view.render(container);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
  }

  const view = {
    async render(container, ctx) {
      [liste, tedarikciler, oneriler, mevsimsel] = await Promise.all([
        Api.get('/api/siparisler'),
        Api.get('/api/tedarikciler'),
        Api.get('/api/siparisler/oneriler'),
        Api.get('/api/siparisler/mevsimsel?gun=30').catch(() => ({ urunler: [], kategoriler: [], sezonlar: [] }))
      ]);
      const KAYNAK = { gecen_yil: 'geçen yıl aynı dönem', takvim: 'sezon takvimi' };

      container.innerHTML = `
        ${
          oneriler.length
            ? `<div class="card" style="border-left:4px solid var(--warning)">
                <h3>${oneriler.length} ürün için sipariş önerisi var</h3>
                <p style="color:var(--text-muted);font-size:13px;margin:0">Yeni sipariş oluştururken bu ilaçlar otomatik önerilecek.</p>
              </div>`
            : ''
        }
        <div class="card" id="mev-kart">
          <h3 style="margin-top:0">Mevsimsel tahmin — önümüzdeki 30 gün</h3>
          <p class="form-ipucu" style="margin-top:0">${mevsimsel.sezonlar.length ? `Bu dönemin sezonu: <b>${mevsimsel.sezonlar.map(UI.esc).join(', ')}</b>. ` : ''}Son 30 günlük satış, geçen yılın aynı döneminde görülen artışla (yoksa sezon takvimiyle) çarpılır; stoğu yetmeyecek ürünler önerilir.</p>
          ${mevsimsel.kategoriler.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">${mevsimsel.kategoriler.slice(0, 8).map((k) => `<span class="badge ${k.degisim > 10 ? 'warn' : k.degisim < -10 ? 'muted' : 'ok'}">${UI.esc(k.kategori)} ${k.degisim == null ? 'yeni' : (k.degisim > 0 ? '+' : '') + k.degisim.toLocaleString('tr-TR') + '%'}</span>`).join('')}</div>` : ''}
          ${
            mevsimsel.urunler.length
              ? `<div class="tablo-kaydir" style="max-height:45vh;overflow-y:auto"><table><thead><tr><th></th><th>Ürün</th><th class="num">Stok</th><th class="num">Son 30 gün</th><th class="num">Çarpan</th><th class="num">Tahmin</th><th class="num">Öneri</th><th>Dayanak</th></tr></thead><tbody>
                ${mevsimsel.urunler.slice(0, 60).map((u) => `<tr><td><input type="checkbox" class="mev-sec" value="${u.id}" ${u.oneri > 0 ? 'checked' : ''} style="width:auto" /></td><td>${UI.esc(u.ad)}${u.sezon ? `<br><small class="form-ipucu">${UI.esc(u.sezon)}</small>` : ''}</td><td class="num">${u.stok}</td><td class="num">${u.son_satis}</td><td class="num">×${u.carpan.toLocaleString('tr-TR')}</td><td class="num">${u.tahmin}</td><td class="num"><b>${u.oneri}</b></td><td><small>${KAYNAK[u.kaynak] || '-'}${u.kaynak === 'gecen_yil' ? ` (${u.gecen_yil_onceki} → ${u.gecen_yil_sonraki})` : ''}</small></td></tr>`).join('')}
                </tbody></table></div>
                <div style="margin-top:8px"><button id="mev-siparis">Seçilenlerle sipariş oluştur</button></div>`
              : '<p class="form-ipucu" style="margin:0">Bu dönem için belirgin bir mevsimsel artış beklenmiyor.</p>'
          }
        </div>
        <div class="toolbar">
          <div class="spacer"></div>
          <button class="secondary" id="oto-siparis-btn">Otomatik sipariş listesi</button>
          <div class="sayfa-ustu-eylem"><button id="yeni-siparis-btn">Yeni sipariş</button></div>
        </div>
        <div class="card">
          <table>
            <thead><tr><th>Sipariş No</th><th>Tedarikçi</th><th class="num">Kalem Sayısı</th><th>Durum</th><th>Tarih</th><th></th></tr></thead>
            <tbody id="siparis-tbody"></tbody>
          </table>
        </div>
      `;

      // Yenileme yanıtı, kullanıcı başka sayfaya geçtikten sonra gelebilir; öğeler belgede değil bu sayfada aranır.
      const tbody = container.querySelector('#siparis-tbody');
      tbody.innerHTML = liste.length
        ? liste
            .map(
              (s) => `<tr data-id="${s.id}" style="cursor:pointer">
                <td>#${s.id}</td>
                <td>${UI.esc(s.tedarikci_adi || '-')}</td>
                <td class="num">${s.kalem_sayisi}</td>
                <td>${DURUM_ROZETI[s.durum] || s.durum}</td>
                <td>${UI.tarih(s.olusturma_tarihi)}</td>
                <td class="actions-col"><button class="secondary" data-action="detay" data-id="${s.id}">Detay</button></td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="6" class="empty-state">Henüz sipariş oluşturulmadı</td></tr>';

      const ustMenu = SayfaIsleri.ustEylem?.(container) || container;
      ustMenu.querySelector('#yeni-siparis-btn').addEventListener('click', () => {
        if (tedarikciler.length === 0) {
          UI.toast('Önce bir tedarikçi ekleyin', 'error');
          return;
        }
        yeniSiparisModalGoster(() => view.render(container));
      });
      container.querySelector('#oto-siparis-btn').addEventListener('click', () => otomatikSiparis(container, tedarikciler));
      const zamTaslaginiAc = async () => {
        if (container.isConnected === false) return;
        const zamSecim = sessionStorage.getItem('eczam:zam-siparis');
        sessionStorage.removeItem('eczam:zam-siparis');
        if (zamSecim) await otomatikSiparis(container, tedarikciler, 84, null, zamSecim);
      };
      container.addEventListener('eczam:sayfa-gosterildi', zamTaslaginiAc);
      await zamTaslaginiAc();
      const alisTaslaginiAc = async () => {
        if (container.isConnected === false) return;
        const id = Number(new URLSearchParams(location.hash.split('?')[1] || '').get('alis_tedarikci'));
        if (!Number.isSafeInteger(id) || id <= 0) return;
        history.replaceState(history.state, '', '#siparisler');
        await otomatikSiparis(container, tedarikciler, 30, null, null, id);
      };
      container.addEventListener('eczam:sayfa-gosterildi', alisTaslaginiAc);
      if (ctx?.sorgu?.has('alis_tedarikci')) await alisTaslaginiAc();
      // Stok Analizi'nden "sipariş önerisi" ile gelindiyse pencere o urunlerle acilir
      let stokSecim;
      try {
        stokSecim = JSON.parse(sessionStorage.getItem('eczam:stok-siparis') || 'null');
        sessionStorage.removeItem('eczam:stok-siparis');
      } catch {
        stokSecim = null;
      }
      if (stokSecim && Number.isInteger(stokSecim.gun)) otomatikSiparis(container, tedarikciler, 30, { gun: stokSecim.gun, ids: Array.isArray(stokSecim.ids) ? stokSecim.ids.filter(Number.isInteger).slice(0, 500) : [] });

      // Takvim yalnız ürünü aktarır; hasta bilgisi siparişe ve tarayıcı deposuna girmez.
      let kronikSecim;
      try {
        kronikSecim = JSON.parse(sessionStorage.getItem('eczam:kronik-siparis') || 'null');
        sessionStorage.removeItem('eczam:kronik-siparis');
      } catch { kronikSecim = null; }
      if (kronikSecim && Number.isSafeInteger(kronikSecim.id) && kronikSecim.id > 0 && typeof kronikSecim.ad === 'string' && Number.isSafeInteger(kronikSecim.stok)) {
        if (tedarikciler.length) yeniSiparisModalGoster(() => view.render(container), [{ ...kronikSecim, oneri: 1, son_satis: '—' }]);
        else UI.toast('Önce bir tedarikçi ekleyin', 'error');
      }

      const mevBtn = container.querySelector('#mev-siparis');
      if (mevBtn) {
        mevBtn.addEventListener('click', () => {
          if (tedarikciler.length === 0) return UI.toast('Önce bir tedarikçi ekleyin', 'error');
          const idler = new Set([...container.querySelectorAll('.mev-sec:checked')].map((c) => Number(c.value)));
          const secilen = mevsimsel.urunler.filter((u) => idler.has(u.id));
          if (!secilen.length) return UI.toast('Ürün seçin', 'error');
          yeniSiparisModalGoster(() => view.render(container), secilen);
        });
      }

      tbody.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-action="detay"]');
        const tr = e.target.closest('tr[data-id]');
        if (!btn && !tr) return;
        const id = Number((btn || tr).dataset.id);
        const siparis = liste.find((s) => s.id === id);
        if (siparis) SayfaIsleri.izle(container, () => detayGoster(container, siparis), false)
          .catch((err) => UI.toast(err.message, 'error'));
      });
    }
  };

  Views.siparisler = view;
})();
