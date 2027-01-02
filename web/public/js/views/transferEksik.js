// Transferi eksik teslim alma ve eksik kutuları çözme (transferler sayfasının parçaları)
(function () {
  const SEKIL = { alicida: 'Alıcıda bulundu', gonderende: 'Gönderende kaldı', kayip: 'Kayıp' };
  const YON = { alicida: 'hedef_sube_id', gonderende: 'kaynak_sube_id', kayip: 'kaynak_sube_id' };
  const kodlar = (metin) => metin.split(/\r?\n/).map((k) => k.trim()).filter(Boolean);
  const partiMetni = (k) => `${WebDil.t('Parti')} ${UI.esc(k.parti_no || '-')} · ${WebDil.t('SKT')} ${UI.tarih(k.skt)}`;

  // ---- Teslim ----
  function teslimAlani(t) {
    const govde = t.karekodlar.length
      ? `<label for="te-kodlar">${WebDil.t('Gelen kutuların karekodları (her satıra bir kutu)')}</label>
        <textarea id="te-kodlar" rows="5" aria-describedby="te-ipucu"></textarea>
        <p id="te-sayac" role="status">${WebDil.t('{okutulan} / {toplam} kutu okutuldu', { okutulan: 0, toplam: t.karekodlar.length })}</p>
        <p class="form-ipucu" id="te-ipucu">${WebDil.t('Yalnız okutulan kutular stoğa girer; okutulmayan kutu eksik yazılır.')}</p>`
      : `${t.kalemler.map((k) => `<div style="margin-bottom:8px"><label for="te-gelen-${k.id}" style="overflow-wrap:anywhere">${UI.esc(k.ilac_adi)} · ${partiMetni(k)} · ${WebDil.t('gönderilen {adet}', { adet: k.adet })}</label>
          <input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" id="te-gelen-${k.id}" data-te-gelen="${k.id}" min="0" max="${k.adet}" step="1" value="${k.adet}" required aria-describedby="te-ipucu" style="width:110px" /></div>`).join('')}
        <p class="form-ipucu" id="te-ipucu">${WebDil.t('Eksik geldiyse gelen adedi yazın. Gelmeyen kutu stoğa girmez, bu transferde eksik olarak bekler.')}</p>`;
    return `<section id="te-teslim"><h4>${WebDil.t('Gelen kutular')}</h4>${govde}</section>`;
  }

  function teslimKur(modal, t) {
    const alan = modal.querySelector('#te-kodlar');
    alan?.addEventListener('input', () => {
      modal.querySelector('#te-sayac').textContent = WebDil.t('{okutulan} / {toplam} kutu okutuldu', { okutulan: new Set(kodlar(alan.value)).size, toplam: t.karekodlar.length });
    });
  }

  // Teslim alındıysa true döner; hata mesajı gösterilir ve pencere açık kalır
  async function teslimAl(modal, t) {
    const govde = {};
    let eksik;
    const alan = modal.querySelector('#te-kodlar');
    if (alan) {
      govde.karekodlar = [...new Set(kodlar(alan.value))];
      eksik = t.karekodlar.length - govde.karekodlar.length;
    } else {
      const alanlar = [...modal.querySelectorAll('[data-te-gelen]')];
      const bos = alanlar.find((el) => el.value.trim() === '');
      if (bos) {
        bos.focus();
        UI.toast(WebDil.t('Gelen adedi yazın; hiç gelmediyse 0 yazın'), 'error');
        return false;
      }
      govde.kalemler = alanlar.map((el) => ({ id: Number(el.dataset.teGelen), gelen: Number(el.value) }));
      eksik = t.kalemler.reduce((a, k) => a + Math.max(0, k.adet - govde.kalemler.find((g) => g.id === k.id).gelen), 0);
    }
    if (eksik > 0 && !(await UI.onay(WebDil.t('{adet} kutu eksik yazılacak ve hiçbir şubenin stoğuna girmeyecek. Teslim alınsın mı?', { adet: eksik }), { onayMetni: 'Teslim al' }))) return false;
    const yol = `/api/transferler/${t.id}/teslim-al`;
    try {
      try {
        await Api.post(yol, govde);
      } catch (err) {
        // Geri çağrılan parti: sunucu açık onay isterse sorulur
        if (err.data?.kod !== 'geri_cagirma') throw err;
        if (!(await UI.onay(`${err.message} ${WebDil.t('Yine de teslim alınsın mı?')}`, { onayMetni: 'Teslim al', tehlikeli: true }))) return false;
        await Api.post(yol, { ...govde, geri_cagirma_onay: true });
      }
    } catch (err) {
      UI.toast(WebDil.t(err.message), 'error');
      return false;
    }
    UI.toast(WebDil.t(eksik > 0 ? 'Gelen kutular stoğa eklendi, eksikler kaydedildi' : 'Transfer teslim alındı, stoğa eklendi'), 'success');
    return true;
  }

  // ---- Eksikler ----
  const secenekler = (t, user) => Object.keys(SEKIL).filter((s) => user.rol === 'admin' || t[YON[s]] === user.sube_id);

  function cozumFormu(e, izinli) {
    if (!e.kalan) return '';
    const no = e.id;
    return `<form data-te-coz="${no}" class="form-grid">
      <div><label for="te-sekil-${no}">${WebDil.t('Kutuya ne oldu?')}</label><select id="te-sekil-${no}" name="sekil">
        ${izinli.map((s) => `<option value="${s}">${WebDil.t(SEKIL[s])}</option>`).join('')}</select></div>
      ${e.kutular.length
        ? `<fieldset><legend>${WebDil.t('Kutular (seri no)')}</legend>${e.kutular.map((k) => `<label class="checkbox-label" style="overflow-wrap:anywhere"><input type="checkbox" name="kutu" value="${k.id}" style="width:auto" /> ${UI.esc(k.seri_no)}</label>`).join('')}</fieldset>`
        : `<div><label for="te-adet-${no}">${WebDil.t('Kutu adedi')}</label><input id="te-adet-${no}" name="adet" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" max="${e.kalan}" value="${e.kalan}" required /></div>`}
      <div><label for="te-neden-${no}">${WebDil.t('Neden (kayıpta zorunlu)')}</label><input id="te-neden-${no}" name="neden" maxlength="300" autocomplete="off" /></div>
      <div class="form-actions"><button class="secondary" type="submit">${WebDil.t('Kaydet')}</button></div>
    </form>`;
  }

  function eksikAlani(t, user) {
    if (!t.eksikler.length) return '';
    const izinli = secenekler(t, user);
    return `<section id="te-eksikler"><h4>${WebDil.t('Eksik gelen kutular')}</h4>
      ${t.eksikler.map((e) => `<div class="card" data-te-eksik="${e.id}">
        <p style="overflow-wrap:anywhere"><b>${UI.esc(e.ilac_adi)}</b> · ${partiMetni(e)}<br>
          ${WebDil.t('{adet} kutu eksik geldi', { adet: e.adet })} · ${UI.tarih(e.tarih)} · ${UI.esc(e.kullanici || '-')}
          ${e.kalan ? `<span class="badge danger">${WebDil.t('{adet} kutu çözüm bekliyor', { adet: e.kalan })}</span>` : `<span class="badge ok">${WebDil.t('Çözüldü')}</span>`}</p>
        ${e.cozumler.length ? `<ul>${e.cozumler.map((c) => `<li style="overflow-wrap:anywhere">${WebDil.t(SEKIL[c.sekil])}: ${c.adet} ${WebDil.t('kutu')} · ${UI.tarih(c.tarih)} · ${UI.esc(c.kullanici || '-')}${c.neden ? ` · ${UI.esc(c.neden)}` : ''}</li>`).join('')}</ul>` : ''}
        ${cozumFormu(e, izinli)}
      </div>`).join('')}</section>`;
  }

  // bitince(acikVar): kayıt yazıldı ya da ekran eskidi; çağıran pencereyi yeniler
  function eksikKur(modal, t, bitince) {
    modal.querySelectorAll('[data-te-coz]').forEach((form) => form.addEventListener('submit', UI.kilitli(async (olay) => {
      olay.preventDefault();
      const e = t.eksikler.find((x) => x.id === Number(form.dataset.teCoz));
      const { sekil, adet, neden } = form.elements;
      const govde = { eksik_id: e.id, kalan: e.kalan, sekil: sekil.value, neden: neden.value.trim() };
      if (e.kutular.length) {
        govde.karekod_idler = [...form.querySelectorAll('[name="kutu"]:checked')].map((el) => Number(el.value));
        if (!govde.karekod_idler.length) return UI.toast(WebDil.t('Kutuları seri numarasından seçin'), 'error');
      } else govde.adet = Number(adet.value);
      if (sekil.value === 'kayip') {
        if (govde.neden.length < 3) {
          neden.focus();
          return UI.toast(WebDil.t('Kayıp nedenini yazın (3-300 karakter)'), 'error');
        }
        const sayi = govde.karekod_idler?.length ?? govde.adet;
        if (!(await UI.onay(WebDil.t('{adet} kutu gönderen şubenin kaybı yazılacak. Bu kayıt geri alınamaz. Devam edilsin mi?', { adet: sayi }), { onayMetni: 'Kayıp yaz', tehlikeli: true }))) return undefined;
      }
      let guncel;
      try {
        guncel = await UI.stogaGonder(`/api/transferler/${t.id}/eksik-coz`, govde);
        if (!guncel) return undefined;
        UI.toast(WebDil.t('Eksik kutu kaydedildi'), 'success');
      } catch (err) {
        UI.toast(WebDil.t(err.message), 'error');
        if (err.data?.kod !== 'eksik_degisti') return undefined;
      }
      return bitince(!guncel || guncel.eksikler.some((x) => x.kalan));
    })));
  }

  function acikListe(eksikler) {
    if (!eksikler.length) return '';
    const toplam = eksikler.reduce((a, e) => a + e.kalan, 0);
    return `<section class="card" id="te-acik"><h3 class="badge danger">${WebDil.t('Çözüm bekleyen eksik kutular')} (${toplam})</h3>
      <ul>${eksikler.map((e) => `<li style="overflow-wrap:anywhere;margin-bottom:6px">${UI.esc(e.ilac_adi)} · ${e.kalan} ${WebDil.t('kutu')} · ${partiMetni(e)} · ${UI.esc(e.kaynak_sube)} → ${UI.esc(e.hedef_sube)} · ${UI.tarih(e.tarih)} · ${UI.esc(e.kullanici || '-')}
        <button type="button" class="secondary" data-detay="${e.transfer_id}" aria-label="${UI.esc(WebDil.t('Transfer #{no} eksiğini aç', { no: e.transfer_id }))}">#${e.transfer_id}</button></li>`).join('')}</ul></section>`;
  }

  window.TransferEksik = { teslimAlani, teslimKur, teslimAl, eksikAlani, eksikKur, acikListe, kodlar };
})();
