// Satistan sonra kutulara yapistirilan kullanim etiketleri penceresi (satis ve hizli satis ekranlari acar).
(function () {
  const BOYUT_ANAHTARI = 'eczanem-etiket-boyutu';
  async function kullanimEtiketleriAc(satisId) {
    let v;
    try {
      v = await Api.get(`/api/satislar/${satisId}/kullanim-etiketleri`);
    } catch (err) {
      return UI.toast(err.message, 'error');
    }
    const KE = window.KullanimEtiketi;
    const labelText = v.yerel_aktarim_id ? (text => String(text || '').trim()) : KE.kullanimMetni;
    const kalemler = v.kalemler.filter((k) => ['ilac', 'takviye', null, undefined].includes(k.urun_tipi));
    const tarih = new Date(v.tarih.replace(' ', 'T')).toLocaleDateString('tr-TR');
    const modal = UI.openModal(`
      <div class="modal-genis">
        <h3 style="margin-top:0">${WebDil.t("Kullanım etiketleri")}</h3>
        <div class="form-grid" style="margin-bottom:8px">
          <div><label>${WebDil.t("Etiket")}</label><select id="ke-boyut"><option value="a4">${WebDil.t("A4 etiket kâğıdı (3×8, 70×37 mm)")}</option><option value="termal">${WebDil.t("Termal etiket 50×30 mm")}</option></select></div>
          <div><label>${WebDil.t("Hasta adı")}</label><input id="ke-hasta" value="${UI.esc(v.musteri_adi || '')}" placeholder="${WebDil.t("İsteğe bağlı")}" /></div>
          <div><label class="ke-cizelge-sec"><input type="checkbox" id="ke-cizelge" checked style="width:auto" /> ${WebDil.t("4 bölmeli doz çizelgesi")}</label></div>
        </div>
        <table><thead><tr><th></th><th>${WebDil.t("İlaç")}</th><th>${WebDil.t("Kullanım")}</th><th class="num">${WebDil.t("Etiket")}</th></tr></thead><tbody>
          ${kalemler
            .map(
              (k, i) => `<tr><td><input type="checkbox" class="ke-sec" data-i="${i}" ${k.kullanim ? 'checked' : ''} style="width:auto" /></td><td>${UI.esc(k.ilac_adi)}</td>
                <td><input class="ke-kullanim" data-i="${i}" value="${UI.esc(labelText(k.kullanim, k.ilac_adi))}" placeholder="${WebDil.t("Örn. 2x1 tok")}" /></td>
                <td class="num"><input type="number" class="ke-adet" data-i="${i}" min="1" max="10" value="${k.adet}" style="width:60px" /></td></tr>`
            )
            .join('') || `<tr><td colspan="4" class="empty-state">${WebDil.t("Etiket basılacak ilaç yok")}</td></tr>`}
        </tbody></table>
        <p class="form-ipucu">"2x1 tok", "3x5 ml", "1x1 sabah aç 7 gün" gibi kısaltmalar etikette açık cümleye çevrilir.</p>
        <div id="ke-sayfa" class="yazdirilabilir"></div>
      </div>
      <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${WebDil.t("Kapat")}</button><button type="button" class="secondary" data-action="masaustu">${WebDil.t("Masaüstüne kopyala")}</button><button type="button" data-action="yazdir">${WebDil.t("Yazdır")}</button></div>`);
    const boyutSecimi = modal.querySelector('#ke-boyut');
    try { if (localStorage.getItem(BOYUT_ANAHTARI) === 'termal') boyutSecimi.value = 'termal'; }
    catch { /* A4 varsayılanı kullanılır. */ }
    const ciz = () => {
      const boyut = boyutSecimi.value;
      const etiketler = [];
      modal.querySelectorAll('.ke-sec:checked').forEach((cb) => {
        const i = cb.dataset.i;
        const k = kalemler[Number(i)];
        const kullanim = labelText(modal.querySelector(`.ke-kullanim[data-i="${i}"]`).value, k.ilac_adi);
        const adet = Math.min(10, Math.max(1, Number(modal.querySelector(`.ke-adet[data-i="${i}"]`).value) || 1));
        for (let n = 0; n < adet; n++) etiketler.push(KE.etiketHtml({ ilac: k.ilac_adi, kullanim, hasta: modal.querySelector('#ke-hasta').value.trim(), tarih, eczane: v.sube_adi || '', telefon: v.sube_telefon, cizelge: modal.querySelector('#ke-cizelge').checked ? KE.dozCizelgesi(kullanim) : null }));
      });
      const sayfa = modal.querySelector('#ke-sayfa');
      sayfa.className = `yazdirilabilir kullanim-etiketleri ke-${boyut}`;
      sayfa.innerHTML = etiketler.join('') || `<p class="form-ipucu">${WebDil.t("Etiket seçin.")}</p>`;
    };
    modal.addEventListener('input', ciz);
    modal.addEventListener('change', (e) => {
      if (e.target === boyutSecimi) {
        try { localStorage.setItem(BOYUT_ANAHTARI, boyutSecimi.value); }
        catch { /* Seçim bu pencere için uygulanır. */ }
      }
      if (e.target.classList.contains('ke-kullanim')) e.target.value = labelText(e.target.value, kalemler[Number(e.target.dataset.i)].ilac_adi);
      ciz();
    });
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('[data-action="masaustu"]').onclick = async () => {
      const lines = [...modal.querySelectorAll('.ke-sec:checked')].map(cb => {
        const i = Number(cb.dataset.i);
        const note = modal.querySelector(`.ke-kullanim[data-i="${i}"]`).value;
        const count = modal.querySelector(`.ke-adet[data-i="${i}"]`).value;
        return {ad: kalemler[i].ilac_adi, kullanim: note, adet: Number(count)};
      });
      if (!lines.length) return UI.toast(WebDil.t("Etiket seçin"), 'error');
      if (lines.some(k => !Number.isInteger(k.adet) || k.adet < 1 || k.adet > 10)) return UI.toast(WebDil.t("Etiket adedi 1–10 olmalı."), 'error');
      const text = 'ECZAM-ETIKET/1\n' + JSON.stringify(lines);
      try {
        await navigator.clipboard.writeText(text);
        UI.toast('Etiket satırları kopyalandı. Masaüstünde Ctrl+M ile önizleyin.', 'success');
      } catch { await UI.sor('Masaüstüne aktarmak için seçili etiket satırlarını kopyalayın.', { varsayilan: text }); }
    };
    modal.querySelector('[data-action="yazdir"]').addEventListener('click', () => {
      if (!modal.querySelector('.ke-sec:checked')) return UI.toast(WebDil.t("Etiket seçin"), 'error');
      // Termal yazicida her etiket ayri sayfa: gecici @page boyutu
      const stil = document.createElement('link');
      stil.rel = 'stylesheet';
      stil.href = modal.querySelector('#ke-boyut').value === 'termal' ? 'css/yazdir-termal.css' : 'css/yazdir-a4.css';
      const yazdir = () => {
        window.print();
        setTimeout(() => stil.remove(), 1000);
      };
      stil.onload = yazdir;
      stil.onerror = yazdir;
      document.head.appendChild(stil);
    });
    ciz();
  }
  window.KullanimEtiketleriAc = kullanimEtiketleriAc;
})();
