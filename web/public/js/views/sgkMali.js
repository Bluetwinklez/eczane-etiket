(function () {
  const t = (s) => UI.esc(WebDil.t(s));
  Views.sgkMali = {
    async render(container) {
      const ay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit' }).format(new Date());
      container.innerHTML = `<div class="card"><label for="sgk-mali-ay">${t('Dönem')}</label>
        <input type="month" id="sgk-mali-ay" class="ay-secici" value="${ay}" max="${ay}">
        <div id="sgk-mali-icerik"></div></div>`;
      const alan = container.querySelector('#sgk-mali-icerik');
      const secim = container.querySelector('#sgk-mali-ay');
      const tl = (n) => n == null ? '—' : UI.tl(n);
      const kolonlar = ['Kalem', 'Beklenen', 'Alınan', 'Fark', 'Verisi eksik reçete', 'Tahmini reçete', 'Tahsilat bildirimi'];

      async function yukle() {
        if (!secim.value) return;
        const url = '/api/sgk-mali/' + encodeURIComponent(secim.value);
        try {
          const v = await Api.get(url);
          if (!alan.isConnected || v.donem !== secim.value) return;
          alan.innerHTML = `<p class="form-ipucu">${t('Medula’da veya satış kaydında bulunmayan tutarlar eksik gösterilir. Tahmini fiyat farkı satış anındaki fiyatlardan hesaplanır.')}</p>
            <p><a class="hap-link" href="${url}?format=pdf">${t('PDF indir')}</a> <a class="hap-link" href="${url}?format=csv">${t('CSV indir')}</a></p>
            <div class="tablo-kaydir"><table><thead><tr>${kolonlar.map((k) => `<th>${t(k)}</th>`).join('')}</tr></thead>
            <tbody>${v.ozet.map((r) => `<tr><td>${t(r.ad)}</td><td>${tl(r.beklenen)}</td><td>${tl(r.alinan)}</td><td>${tl(r.fark)}</td>
              <td>${r.eksik}</td><td>${r.tahmini}</td><td><form data-kalem="${r.kod}" class="toolbar">
                <input aria-label="${t('Alınan tutar')}" name="tutar" type="text" inputmode="decimal" data-sayi-alan="2" min="0" step=".01" value="${r.alinan ?? ''}" />
                <button class="secondary">${t('Kaydet')}</button></form></td></tr>`).join('')}</tbody>
            </table></div>`;
          alan.querySelectorAll('form').forEach((f) => f.addEventListener('submit', UI.kilitli(async (e) => {
            e.preventDefault();
            const tutar = f.elements.tutar.value;
            try {
              await Api.put(url + '/tahsilat', { kalem: f.dataset.kalem, tutar: tutar === '' ? null : Number(tutar) });
              await yukle();
            } catch (err) { UI.toast(err.message, 'error'); }
          })));
        } catch (err) {
          if (alan.isConnected) alan.textContent = err.message;
        }
      }
      secim.addEventListener('change', yukle);
      await yukle();
    }
  };
})();
