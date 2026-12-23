(function () {
  // SGK alacak ekranlarının ortak parçaları ve ödeme/mahsup penceresi (banka mutabakatı da kullanır)
  const U = '/api/sgk-alacak';
  const t = (s, d) => UI.esc(WebDil.t(String(s ?? ''), d));
  const tl = (k) => (k === null || k === undefined ? '—' : UI.tl(k / 100));
  const num = (k, sinif = '') => `<td class="num${sinif ? ' ' + sinif : ''}">${tl(k)}</td>`;
  const kurus = (m) => Math.round(Number(m) * 100);

  function tablo(basliklar, satirlar, { bos = 'Kayıt yok', alt = '' } = {}) {
    if (!satirlar.length) return `<p class="empty-state">${t(bos)}</p>`;
    // Başlık "#" ile başlıyorsa sayı sütunudur; "_" ile başlayan başlık çevrilmiş/hazır metindir
    return `<div class="tablo-kaydir" tabindex="0" role="region" aria-label="${t('Tablo')}"><table><thead><tr>${basliklar.map((b) => `<th${b[0] === '#' ? ' class="num"' : ''}>${t(b.replace(/^#/, ''))}</th>`).join('')}</tr></thead>
      <tbody>${satirlar.join('')}</tbody>${alt ? `<tfoot>${alt}</tfoot>` : ''}</table></div>`;
  }
  // Tutar ve oran kutuları: sayiAlani.js okur ("1.000" bindir)
  const SAYI = { tutar: 'type="text" inputmode="decimal" data-sayi-alan="2" step="0.01"', oran: 'type="text" inputmode="decimal" data-sayi-alan="2"', adet: 'type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0"' };
  let alanNo = 0;
  function alan(ad, etiket, deger, { tip = 'text', secenekler, ek = '', ipucu } = {}) {
    const id = `sgk-a-${++alanNo}`;
    const v = UI.esc(deger ?? '');
    const giris = secenekler
      ? `<select id="${id}" name="${ad}" ${ek}>${secenekler.map(([k, a]) => `<option value="${UI.esc(k)}" ${String(k) === String(deger ?? '') ? 'selected' : ''}>${t(a)}</option>`).join('')}</select>`
      : tip === 'textarea' ? `<textarea id="${id}" name="${ad}" ${ek}>${v}</textarea>`
        : `<input id="${id}" name="${ad}" ${SAYI[tip] || `type="${tip}"`} value="${v}" ${ek}>`;
    return `<div><label for="${id}">${t(etiket)}</label>${giris}${ipucu ? `<small class="form-ipucu">${t(ipucu)}</small>` : ''}</div>`;
  }
  function pencere(html, { genis = false, yazdir = false } = {}) {
    const m = UI.openModal(`<div class="${[genis && 'modal-genis', yazdir && 'yazdirilabilir'].filter(Boolean).join(' ')}">${html}</div>`);
    m.addEventListener('click', (e) => { if (e.target.closest('[data-kapat]')) UI.closeModal(m); });
    return m;
  }
  const dugmeler = (metin) => `<div class="modal-actions"><button type="button" class="secondary" data-kapat>${t('Vazgeç')}</button><button type="submit">${t(metin)}</button></div>`;
  // Çift tıklama ikinci isteği göndermez; hata pencerede kalır, girilenler silinmez
  function gonder(m, is) {
    const f = m.querySelector('form');
    f.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const b = f.querySelector('[type=submit]');
      if (b.disabled) return;
      b.disabled = true;
      try {
        await is(Object.fromEntries(new FormData(f)), f);
        UI.closeModal(m);
      } catch (err) {
        UI.toast(err.message, 'error');
        b.disabled = false;
      }
    }));
  }
  async function satisAc(id) {
    try {
      const s = await Api.get('/api/satislar/' + encodeURIComponent(id));
      pencere(`<h3>${t('Satış')} #${UI.esc(s.id)}</h3><p>${UI.tarih(s.tarih)} · ${UI.tl(s.toplam_tutar)}${s.recete_no ? ` · ${t('Reçete no')}: ${UI.esc(s.recete_no)}` : ''}</p>
        <ul>${s.kalemler.map((k) => `<li>${UI.esc(k.ilac_adi)} × ${UI.esc(k.adet)}</li>`).join('')}</ul>
        <div class="modal-actions"><button type="button" class="secondary" data-kapat>${t('Kapat')}</button></div>`);
    } catch (err) { UI.toast(err.message, 'error'); }
  }
  const faturaAdi = (f) => `${UI.esc(f.donem)} · ${t(f.grup_adi)}${f.dokum_no ? ` · ${UI.esc(f.dokum_no)}` : ''}${f.tur === 'ek' || f.tur_adi === 'Ek fatura' ? ` · ${t('Ek fatura')}` : ''}`;

  // hareket: banka hareketi önerisi (tutar ve tarih bankadan gelir, değiştirilmez)
  async function odemeAc({ hareketId, faturaId, kesintiId, mahsup = false, odeme, kaydedildi }) {
    let acik;
    let oneri = null;
    try {
      if (hareketId) oneri = await Api.get(`${U}/banka/${hareketId}`);
      const v = await Api.get(U);
      acik = v.donemler.flatMap((d) => d.gruplar.flatMap((g) => g.faturalar.map((f) => ({ ...f, donem: d.donem, grup_adi: g.grup_adi }))))
        .filter((f) => !['taslak', 'kapandi', 'iptal'].includes(f.durum_kodu) && f.kalan_kurus !== 0).map((f) => ({ fatura_id: f.id, ad: faturaAdi(f), kurus: f.kalan_kurus, beklenen: f.beklenen_gun }));
      if (!mahsup) {
        const k = await Api.get(`${U}/kesinti-raporu`);
        acik.push(...k.satirlar.filter((x) => x.iade_bekleyen_kurus > 0 || x.id === kesintiId).map((x) => ({
          fatura_id: x.fatura_id, kesinti_id: x.id, kurus: x.iade_bekleyen_kurus || x.tutar_kurus - x.iade_kurus,
          ad: `${t('Geri ödenen kesinti')} · ${faturaAdi(x)} · ${UI.esc(x.neden || x.tur_adi)}` })));
      }
    } catch (err) { UI.toast(err.message, 'error'); return; }
    const sabit = oneri ? oneri.tutar_kurus : odeme ? odeme.bosta_kurus : null;
    const secili = (a) => (kesintiId ? a.kesinti_id === kesintiId : faturaId ? a.fatura_id === faturaId && !a.kesinti_id : false);
    const baslik = oneri ? 'Gelen paradan SGK ödemesi' : odeme ? 'Ödemeyi faturalara dağıt' : mahsup ? 'Mahsup kaydı' : 'SGK ödemesi ekle';
    const m = pencere(`<h3>${t(baslik)}</h3><form>
      ${oneri ? `<p><b>${tl(sabit)}</b> · ${UI.tarih(oneri.hareket.tarih)}<br><small>${UI.esc(oneri.hareket.aciklama || '')}</small></p>` : odeme ? `<p>${t('Dağıtılmamış tutar')}: <b>${tl(sabit)}</b></p>`
        : `<div class="form-grid">${mahsup ? '' : alan('tutar', 'Hesaba gelen tutar (TL)', '', { tip: 'tutar', ek: 'min="0.01" required' })}
          ${alan('tarih', mahsup ? 'Mahsup tarihi' : 'Ödeme tarihi', UI.bugun(), { tip: 'date', ek: `max="${UI.bugun()}" required` })}
          ${mahsup ? '' : alan('yontem', 'Yöntem', 'banka', { secenekler: [['banka', 'Banka'], ['diger', 'Diğer']] })}
          ${alan('referans', 'Referans (isteğe bağlı)', '', { ek: 'maxlength="60"' })}</div>`}
      ${mahsup ? `<p class="form-ipucu">${t('Eksi ek faturayı artı faturadan düşün. Seçilen tutarların toplamı sıfır olmalı.')}</p>` : ''}
      ${oneri ? `<div data-oneriler>${oneri.oneriler.length > 1 || oneri.kesildi ? `<p class="form-ipucu" role="status">${t('Tutara uyan birden çok seçenek var. Hiçbiri kendiliğinden seçilmedi; doğru olanı siz seçin.')}</p>`
        : oneri.oneriler.length ? '' : `<p class="form-ipucu" role="status">${t('Tutara kuruşu kuruşuna uyan fatura bulunamadı. Faturaları ve tutarları elle seçin.')}</p>`}
        ${oneri.oneriler.map((o, i) => `<button type="button" class="secondary" data-oneri="${i}">${t('Seçenek {no}', { no: i + 1 })}: ${o.map((x) => acik.find((a) => a.fatura_id === x.fatura_id && !a.kesinti_id)?.ad || '').join(' + ')}</button>`).join(' ')}</div>` : ''}
      ${tablo(['Seç', 'Fatura', 'Beklenen gün', '#Açık tutar', '#Dağıtılacak (TL)'], acik.map((a, i) => `<tr><td><input type="checkbox" data-sec="${i}" aria-label="${a.ad}" ${secili(a) ? 'checked' : ''}></td>
        <td>${a.ad}</td><td>${a.beklenen ? UI.tarih(a.beklenen) : '—'}</td>${num(a.kurus)}<td class="num"><input type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" data-tutar="${i}" aria-label="${t('Dağıtılacak tutar')} · ${a.ad}" value="${(a.kurus / 100).toFixed(2)}" ${secili(a) ? '' : 'disabled'}></td></tr>`), { bos: 'Açık SGK faturası yok. Ödeme dağıtılmadan kaydedilir.' })}
      <p role="status" data-toplam></p>${dugmeler('Kaydet')}</form>`, { genis: true });
    const f = m.querySelector('form');
    const secimler = () => [...f.querySelectorAll('[data-sec]:checked')].map((c) => {
      const a = acik[c.dataset.sec];
      return { fatura_id: a.fatura_id, ...(a.kesinti_id ? { kesinti_id: a.kesinti_id } : {}), k: kurus(f.querySelector(`[data-tutar="${c.dataset.sec}"]`).value) };
    });
    const tazele = () => {
      const top = secimler().reduce((s, x) => s + (x.k || 0), 0);
      const gelen = sabit ?? (mahsup ? 0 : kurus(f.elements.tutar.value || 0));
      f.querySelector('[data-toplam]').textContent = `${WebDil.t('Dağıtılan')}: ${tl(top)}` + (gelen !== top ? ` · ${WebDil.t(gelen > top ? 'Dağıtılmadan kalan' : 'Fazla dağıtılan')}: ${tl(Math.abs(gelen - top))}` : '');
    };
    const sec = (i, acikMi, k) => {
      f.querySelector(`[data-sec="${i}"]`).checked = acikMi;
      const g = f.querySelector(`[data-tutar="${i}"]`);
      g.disabled = !acikMi;
      if (k !== undefined) g.value = (k / 100).toFixed(2);
    };
    const oneriSec = (i) => {
      acik.forEach((a, n) => { const o = oneri.oneriler[i].find((x) => x.fatura_id === a.fatura_id && !a.kesinti_id); sec(n, Boolean(o), o?.tutar_kurus); });
      f.querySelectorAll('[data-oneri]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.oneri) === i)));
      tazele();
    };
    f.addEventListener('input', (e) => { if (e.target.dataset.sec !== undefined) sec(e.target.dataset.sec, e.target.checked); tazele(); });
    f.addEventListener('click', (e) => { const b = e.target.closest('[data-oneri]'); if (b) oneriSec(Number(b.dataset.oneri)); });
    if (oneri?.tek_oneri) oneriSec(0);
    tazele();
    // Aynı pencerenin yeniden gönderilmesi ikinci ödeme oluşturmaz
    const anahtar = `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    gonder(m, async (d) => {
      const dagitim = secimler().map(({ k, ...x }) => ({ ...x, tutar: k / 100 }));
      if (hareketId) await Api.post(`${U}/banka/${hareketId}`, { dagitim });
      else if (odeme) await Api.post(`${U}/odemeler/${odeme.id}/dagit`, { dagitim });
      else await Api.post(`${U}/odemeler`, { ...d, yontem: mahsup ? 'mahsup' : d.yontem, tutar: mahsup ? undefined : d.tutar, istek_anahtari: anahtar, dagitim });
      UI.toast(WebDil.t('Kaydedildi'), 'success');
      await kaydedildi?.();
    });
  }

  Views.sgkOdeme = { U, t, tl, num, tablo, alan, pencere, dugmeler, gonder, satisAc, faturaAdi, odemeAc };
})();
