// İade ve fiyat farkı belgesinde kaynak alış faturası: kullanıcı kâğıtta yazan numarayı yazar ya da listeden seçer,
// kayda sunucunun iç numarası gider. Tek eşleşme yoksa bağ kurulmaz ve nedeni alanın altında yazar.
(() => {
  const t = (metin, d) => WebDil.t(metin, d);
  const esc = (s) => UI.esc(s);
  const bilgi = (x) => [x.tarih && UI.tarih(x.tarih), x.toplam !== null && x.toplam !== undefined && UI.tl(x.toplam)].filter(Boolean).join(' · ');
  const yazi = (id, no) => (id ? no || `#${id}` : '');

  function html(f) {
    const id = Number(f.kaynak_fatura_id) || null;
    return `<label for="fa-kaynak-no">${esc(t('Kaynak alış faturasının numarası'))}</label>
      <input type="hidden" name="kaynak_fatura_id" value="${id || ''}" />
      <div style="display:flex;gap:6px;align-items:center"><input id="fa-kaynak-no" list="fa-kaynak-liste" maxlength="60" autocomplete="off" aria-describedby="fa-kaynak-durum" value="${esc(yazi(id, f.kaynak_fatura_no))}" style="flex:1;min-width:90px" />${id ? `<a class="dugme secondary" href="#faturalar?fatura=${id}" title="Kaynak alış faturasını aç">Aç</a>` : ''}</div>
      <datalist id="fa-kaynak-liste"></datalist>
      <label id="fa-kaynak-secim" hidden>${esc(t('Hangi fatura?'))} <select id="fa-kaynak-sec"></select></label>
      <p class="form-ipucu" id="fa-kaynak-durum" role="status">${esc(t('İade edilen malın geldiği faturanın kâğıtta yazan numarası.'))}</p>`;
  }

  function bagla(form, f) {
    const no = form.querySelector('#fa-kaynak-no');
    if (!no) return null;
    const gizli = form.elements.kaynak_fatura_id;
    const secim = form.querySelector('#fa-kaynak-secim');
    const sec = form.querySelector('#fa-kaynak-sec');
    const durum = form.querySelector('#fa-kaynak-durum');
    const adlar = new Map([[String(f.kaynak_fatura_id || ''), no.value]]);
    let islem = null;
    let sira = 0;
    const iste = (numara) => Api.get('/api/faturalar/yardim/kaynak-fatura?' + new URLSearchParams({
      no: numara, ad: form.elements.tedarikci_ad?.value || '', vkn: form.elements.tedarikci_vkn?.value || '', haric: f.id || ''
    }));
    const soyle = (metin, hata = false) => {
      durum.textContent = metin;
      no.setAttribute('aria-invalid', String(hata));
    };
    const bagKur = (x) => {
      gizli.value = x.id;
      adlar.set(String(x.id), x.fatura_no);
      soyle(t('Bulundu: {bilgi}', { bilgi: `${x.fatura_no} · ${bilgi(x)}` }));
      // Geri al ve "kaydedilmemiş değişiklik" denetimi alanı elle değişmiş sayar
      gizli.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const coz = () => {
      const numara = no.value.trim();
      const benim = ++sira;
      secim.hidden = true;
      gizli.value = '';
      if (!numara) {
        soyle('');
        gizli.dispatchEvent(new Event('change', { bubbles: true }));
        return (islem = null);
      }
      if (!form.elements.tedarikci_ad?.value.trim() && !form.elements.tedarikci_vkn?.value.trim()) {
        soyle(t('Önce tedarikçinin adını ya da vergi numarasını yazın.'), true);
        return (islem = null);
      }
      const bu = iste(numara).then(({ adaylar, baska_tedarikci: baska }) => {
        if (benim !== sira) return;
        if (adaylar.length === 1) return bagKur(adaylar[0]);
        if (adaylar.length) {
          sec.innerHTML = `<option value="">${esc(t('Seçin…'))}</option>${adaylar.map((x) => `<option value="${Number(x.id)}">${esc(`${x.fatura_no} · ${bilgi(x)}`)}</option>`).join('')}`;
          sec.onchange = () => { const x = adaylar.find((y) => y.id === Number(sec.value)); if (x) bagKur(x); else gizli.value = ''; };
          secim.hidden = false;
          return soyle(t('Bu numarayla {n} fatura var; hangisi olduğunu seçin.', { n: adaylar.length }), true);
        }
        soyle(baska ? t('Bu numara başka bir tedarikçinin faturasında var. Tedarikçiyi ya da numarayı kontrol edin.')
          : t('Bu tedarikçinin alış faturalarında "{no}" bulunamadı. Numarayı kontrol edin ya da alanı boş bırakın.', { no: numara }), true);
      }).catch((err) => { if (benim === sira) soyle(err.message, true); }).finally(() => { if (islem === bu) islem = null; });
      return (islem = bu);
    };
    // Yazarken eski bağ hemen kalkar: arama bitmeden kaydedilse de yanlış faturaya bağlanmaz
    no.addEventListener('input', () => { sira++; gizli.value = ''; secim.hidden = true; });
    no.addEventListener('change', coz);
    no.addEventListener('focus', () => iste('').then(({ adaylar }) => {
      form.querySelector('#fa-kaynak-liste').innerHTML = adaylar.map((x) => `<option value="${esc(x.fatura_no)}">${esc(bilgi(x))}</option>`).join('');
    }).catch(() => {}));

    return {
      // Kaydetmeden önce: numara yazılı ama bağ yoksa false
      async hazir() {
        if (islem) await islem;
        else if (no.value.trim() && !gizli.value && secim.hidden) await coz();
        if (!no.value.trim() || gizli.value) return true;
        (secim.hidden ? no : sec).closest('details')?.setAttribute('open', '');
        (secim.hidden ? no : sec).focus();
        UI.toast(durum.textContent, 'error');
        return false;
      },
      // Geri al, ileri al ve korunan değişiklikler gizli alanı değiştirince görünen numara da değişir
      esitle() {
        if (secim.hidden || gizli.value) no.value = adlar.get(gizli.value) ?? yazi(gizli.value, null);
        soyle('');
      }
    };
  }

  window.KaynakFatura = { html, bagla };
})();
