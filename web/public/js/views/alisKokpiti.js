(() => {
  const esc = (v) => UI.esc(String(v ?? ''));
  const sayi = (v) => v == null ? 'Bilinmiyor' : Number(v).toLocaleString('tr-TR', { maximumFractionDigits: 4 });
  const para = (v, kod) => v == null ? 'Hesaplanamadı' : `${Number(v).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${!kod || kod === 'TRY' ? 'TL' : kod}`;
  const tarih = (v) => v ? UI.tarih(v) : 'Tarih yok';
  const mfBelirsiz = (f, k) => k.mf_belirsiz || (f.uyarilar || []).some((u) => String(u).startsWith(k.sira + '. satır ') && String(u).includes('MF belirsiz'));
  const adimlar = (f) => `<ol class="ak-adimlar" aria-label="Faturanın ilerlemesi">
    <li>${['okundu', 'kontrol', 'onaylandi'].includes(f.durum) ? 'Okundu' : 'Okuma bekliyor'}</li>
    <li>Kontrol ${esc(f.kontrol.tamam)}/${esc(f.kontrol.toplam)}</li>
    <li>Karekod sayımı ${esc(sayi(f.sayim.tamam))}/${esc(sayi(f.sayim.toplam))}</li>
    <li>${f.mal_kabul_id ? 'Stoğa alındı' : 'Stok girişi bekliyor'}</li></ol>`;

  function kampanyaFormu(alan, tedarikciId, fatura, mevcut, yenile) {
    const k = mevcut || {};
    const girdi = (ad, baslik, tip = 'text', ek = '') => `<div><label for="ak-${esc(ad)}">${esc(baslik)}</label>
      <input id="ak-${esc(ad)}" name="${esc(ad)}" type="${esc(tip)}" value="${esc(k[ad])}" ${ek} /></div>`;
    alan.innerHTML = `<form id="ak-kampanya-form"><h4>${mevcut ? 'Kampanyayı düzenle' : 'Kampanya ekle'}</h4>
      <div class="form-grid">
      ${girdi('ad', 'Kampanya adı', 'text', 'required maxlength="200"')}
      <div><label for="ak-tur">Kampanya türü</label><select id="ak-tur" name="tur">
        <option value="mf">Mal fazlası</option><option value="yuzde_iskonto">Yüzde iskonto</option><option value="tutar_ustu_indirim">Tutar üzeri indirim</option></select></div>
      ${girdi('baslangic', 'Başlangıç', 'date', 'required')}${girdi('bitis', 'Bitiş', 'date', 'required')}
      </div><div class="form-grid" data-tur="mf">
      ${girdi('baz_adet', 'Ücretli adet', 'text', 'inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" max="100000" step="1"')}
      ${girdi('mf_adet', 'Bedelsiz adet', 'text', 'inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" max="100000" step="1"')}</div>
      <div data-tur="yuzde_iskonto">${girdi('iskonto_orani', 'İskonto (%)', 'text', 'inputmode="decimal" data-sayi-alan="4" data-kesin min="0.0001" max="99.9999" step="0.0001"')}</div>
      <div class="form-grid" data-tur="tutar_ustu_indirim">${girdi('esik_tutar', 'Tutar eşiği (TL)', 'text', 'inputmode="decimal" data-sayi-alan="2"')}${girdi('indirim_tutari', 'İndirim tutarı (TL)', 'text', 'inputmode="decimal" data-sayi-alan="2"')}</div>
      <fieldset><legend>Ürünler</legend><p>MF için en az bir ürün seçin. İskontoda boş seçim bütün ürünlere uygulanır.</p>
      <div class="ak-urun-secimi">${fatura.kalemler.filter((s) => s.ilac_id || s.barkod).map((s, i) => `<label><input type="checkbox" name="urun" value="${esc(i)}" /> ${esc(s.urun_adi)} · ${esc(s.barkod)}</label>`).join('')}</div>
      <label for="ak-barkodlar">Diğer ürünlerin barkodları (her satıra bir tane)</label><textarea id="ak-barkodlar" rows="3"></textarea></fieldset>
      <div class="form-grid"><div><label for="ak-dogrulama">Koşul doğrulaması</label><select id="ak-dogrulama" name="dogrulama"><option value="dogrulanmadi">Doğrulanmadı</option><option value="sozlesme">Sözleşmeyle doğrulandı</option></select></div>
      ${girdi('dogrulama_belgesi', 'Sözleşme veya yazı bilgisi', 'text', 'maxlength="300"')}</div>
      <label for="ak-notlar">Not</label><textarea id="ak-notlar" name="notlar" maxlength="1000">${esc(k.notlar)}</textarea>
      <p role="alert" class="ak-form-hata"></p><div class="ak-eylemler form-actions"><button type="submit">Kampanyayı kaydet</button><button type="button" class="secondary" data-vazgec>Vazgeç</button></div></form>`;
    const form = alan.querySelector('form');
    form.elements.tur.value = k.tur || 'mf';
    form.elements.dogrulama.value = k.dogrulama || 'dogrulanmadi';
    const adaylar = fatura.kalemler.filter((s) => s.ilac_id || s.barkod);
    const secilenler = k.urunler || [];
    const uyuyor = (u, s) => u.ilac_id ? u.ilac_id === s.ilac_id : u.barkod === s.barkod;
    for (const cb of form.querySelectorAll('[name="urun"]')) cb.checked = secilenler.some((u) => uyuyor(u, adaylar[Number(cb.value)]));
    // Faturada olmayan ürünler de düzenlemede korunur; katalog kimlikleri tarayıcıya yazdırılmaz.
    const disarida = secilenler.filter((u) => !adaylar.some((s) => uyuyor(u, s)));
    form.querySelector('#ak-barkodlar').value = disarida.filter((u) => u.barkod).map((u) => u.barkod).join('\n');
    const turGoster = () => {
      for (const bolum of form.querySelectorAll('[data-tur]')) {
        bolum.hidden = bolum.dataset.tur !== form.elements.tur.value;
        for (const input of bolum.querySelectorAll('input')) input.required = !bolum.hidden;
      }
    };
    form.elements.tur.addEventListener('change', turGoster);
    turGoster();
    form.querySelector('[data-vazgec]').addEventListener('click', () => { alan.replaceChildren(); alan.parentElement.querySelector('[data-ekle]')?.focus(); });
    form.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const dugme = form.querySelector('[type="submit"]');
      dugme.disabled = true;
      const veri = Object.fromEntries(new FormData(form));
      const urunler = [...form.querySelectorAll('[name="urun"]:checked')].map((cb) => {
        const s = adaylar[Number(cb.value)];
        return { ilac_id: s.ilac_id || null, barkod: s.barkod || null };
      });
      urunler.push(...disarida.filter((u) => !u.barkod));
      urunler.push(...form.querySelector('#ak-barkodlar').value.split(/\s+/).filter(Boolean).map((barkod) => ({ barkod })));
      Object.assign(veri, { urunler, tedarikci_id: tedarikciId, revizyon: k.revizyon });
      delete veri.urun;
      try {
        if (mevcut) await Api.put('/api/tedarikciler/kampanyalar/' + k.id, veri);
        else await Api.post('/api/tedarikciler/kampanyalar', veri);
        await yenile();
      } catch (err) { form.querySelector('.ak-form-hata').textContent = err.message; }
      finally { dugme.disabled = false; }
    }));
    form.elements.ad.focus();
  }

  Views.alisKokpiti = {
    async render(container) {
      container.innerHTML = `<div id="alis-kokpiti"><div class="ak-eylemler"><button type="button" class="secondary" id="ak-yenile">Yenile</button></div>
        <p>Bugünün ve stok girişi açık alış faturaları. Karekod sayısı kaydedilmiş mal kabullerden gelir; kaydedilmemiş sayım burada görünmez.</p>
        <p id="ak-durum" role="status"></p><div class="ak-yerlesim"><section aria-label="Alış faturaları"><div id="ak-liste"></div>
        <button type="button" class="secondary" id="ak-devam" hidden>Sonraki faturalar</button><div id="ak-ayrinti" aria-live="polite"></div></section>
        <aside id="ak-sag" aria-label="Tedarikçi alış bilgileri"></aside></div></div>`;
      const liste = container.querySelector('#ak-liste');
      const ayrinti = container.querySelector('#ak-ayrinti');
      const sag = container.querySelector('#ak-sag');
      const durum = container.querySelector('#ak-durum');
      const devam = container.querySelector('#ak-devam');
      let sonraki = null, bugun, secili = null, nesil = 0, listeNesli = 0;
      const oneriIstekleri = new Map();
      const kartlar = new Map();
      function sagDurum(metin, faturaId) {
        sag.innerHTML = `<section class="card"><h3>Tedarikçi alış bilgileri</h3><p>${esc(metin)}</p><a class="dugme secondary" href="${esc(faturaId ? '#faturalar?fatura=' + encodeURIComponent(faturaId) : '#tedarikciler')}">${faturaId ? 'Faturada tedarikçiyi kontrol et' : 'Tedarikçileri aç'}</a></section>`;
      }
      sagDurum('Bir fatura seçin.');

      async function faturaSec(kart) {
        secili = kart;
        const istek = ++nesil;
        liste.querySelectorAll('[data-fatura]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.fatura) === kart.id)));
        ayrinti.textContent = 'Fatura yükleniyor…';
        sagDurum('Tedarikçi bilgileri yükleniyor…', kart.id);
        try {
          const f = await Api.get('/api/faturalar/' + kart.id);
          const kontrol = await Api.get('/api/faturalar/' + kart.id + '/kontrol');
          if (istek !== nesil) return;
          kart.kontrol = { tamam: kontrol.maddeler.filter((m) => !m.sorun || kontrol.onay?.isaretlenen?.includes(m.kod)).length, toplam: kontrol.maddeler.length };
          liste.querySelector(`[data-fatura="${CSS.escape(String(kart.id))}"] .ak-adimlar`)?.replaceWith(document.createRange().createContextualFragment(adimlar(kart)));
          ayrinti.innerHTML = `<section class="card"><h3>${esc(f.fatura_no || 'Fatura numarası yok')}</h3>
            <div class="ak-eylemler"><a class="dugme secondary" href="#faturalar?fatura=${esc(f.id)}">Faturayı aç</a>
            <button type="button" class="secondary" id="ak-sayim">Mal kabul sayımını aç</button>
            <button type="button" class="secondary" id="ak-stok" ${f.durum !== 'onaylandi' || f.mal_kabul_id || !f.kalemler.length ? 'disabled' : ''}>Stok girişini aç</button></div>
            ${f.durum !== 'onaylandi' && !f.mal_kabul_id ? '<p>Stok girişinden önce faturayı açıp kontrol listesini tamamlayarak onaylayın.</p>' : ''}
            <div class="tablo-kaydir" tabindex="0" role="region" aria-label="Fatura kalemleri"><table><thead><tr><th>Ürün</th><th>Adet</th><th>MF</th><th>KDV hariç birim maliyet</th><th>KDV dahil birim maliyet</th><th>Son alışa göre değişim</th></tr></thead><tbody>
            ${f.kalemler.map((k) => `<tr><td>${esc(k.urun_adi)}</td>
            <td>${esc(sayi(k.miktar))}</td><td>${mfBelirsiz(f, k) ? '? <span class="badge warn">MF belirsiz</span>' : esc(sayi(k.mf ?? 0))}</td><td>${esc(para(k.maliyet?.birim_maliyet_haric, f.para_birimi))}</td><td>${esc(para(k.maliyet?.birim_maliyet_dahil, f.para_birimi))}</td>
            <td>${esc(k.gecmis_maliyet?.degisim_yuzde == null ? 'Eşdeğer alış geçmişi yok' : sayi(k.gecmis_maliyet.degisim_yuzde) + '% · ' + tarih(k.gecmis_maliyet.onceki_tarih))}</td></tr>`).join('')}</tbody></table></div>
            <h4>Onaydan önce kontrol listesi</h4><p>Kontrolleri faturayı açarak tamamlayın.</p><ul>${kontrol.maddeler.map((m) => `<li><span aria-hidden="true">${m.sorun ? '!' : '✓'}</span> <strong>${esc((m.sorun ? m.sorun_baslik : null) || m.baslik || m.kod)}</strong> · ${m.sorun ? (kontrol.onay?.isaretlenen?.includes(m.kod) ? 'Gözden geçirildi' : 'Kontrol bekliyor') : 'Uygun'}<ul>${(m.detay || []).map((d) => `<li>${esc(d)}</li>`).join('')}</ul></li>`).join('')}</ul></section>`;
          ayrinti.querySelector('#ak-sayim').addEventListener('click', () => { location.hash = '#mal-kabul?psf=' + encodeURIComponent(f.id); });
          ayrinti.querySelector('#ak-stok').addEventListener('click', () => { location.hash = '#mal-kabul?psf=' + encodeURIComponent(f.id); });
          await tedarikciGoster(kart, f, istek);
        } catch (err) {
          if (istek !== nesil) return;
          ayrinti.textContent = err.message;
          sagDurum('Fatura bilgileri alınamadı.', kart.id);
        }
      }

      async function tedarikciGoster(kart, f, istek) {
        if (!kart.tedarikci_id) { sagDurum('Tedarikçi vergi numarası kayıtla eşleşmiyor. Faturayı açıp tedarikçi bilgisini kontrol edin.', f.id); return; }
        const id = kart.tedarikci_id;
        sag.innerHTML = `<section class="card"><h3>${esc(f.tedarikci_ad)} · Aktif kampanyalar</h3><div id="ak-kampanyalar"></div><button type="button" class="secondary" data-ekle>Kampanya ekle</button><div id="ak-form-alani"></div></section>
          <section class="card"><h3>Bu faturanın kampanya karşılaştırması</h3><div id="ak-mf"></div></section>
          <section class="card"><h3>Bu tedarikçiden alış önerisi</h3><div id="ak-oneriler">Öneriler yükleniyor…</div></section>`;
        const kampanyalar = sag.querySelector('#ak-kampanyalar');
        const formAlani = sag.querySelector('#ak-form-alani');
        const mf = sag.querySelector('#ak-mf');
        const oneriAlani = sag.querySelector('#ak-oneriler');
        const degisince = async () => {
          if (istek !== nesil) return;
          await faturaSec(kart);
          if (secili?.id === kart.id) sag.querySelector('[data-ekle]')?.focus();
        };
        const kampanyaYenile = async () => {
          try {
            const liste = await Api.get('/api/tedarikciler/kampanyalar?' + new URLSearchParams({ tedarikci_id: id, tarih: bugun }));
            const kiyas = await Api.get('/api/tedarikciler/kampanyalar/fatura/' + f.id);
            if (istek !== nesil) return;
            formAlani.replaceChildren();
            kampanyalar.innerHTML = liste.length ? liste.map((k, i) => `<article class="ak-kampanya"><h4>${esc(k.ad)}</h4><p>${esc(k.kosul)} · ${esc(tarih(k.baslangic))} – ${esc(tarih(k.bitis))} · ${k.dogrulama === 'sozlesme' ? 'Sözleşmeyle doğrulandı' : 'Doğrulanmadı'}</p>
              <div class="ak-eylemler"><button type="button" class="secondary" data-duzenle="${esc(i)}">Düzenle</button><button type="button" class="secondary" data-bitir="${esc(i)}">Sonlandır</button></div></article>`).join('') : '<p>Bugün geçerli aktif kampanya yok.</p>';
            const farklar = kiyas.farklar.filter((x) => x.tur === 'mf');
            mf.innerHTML = `<p>Yalnızca girilmiş kampanya koşulu ve faturanın tarihindeki bilgiler karşılaştırılır.</p>${kiyas.neden ? `<p>${esc(kiyas.neden)}</p>` : ''}
              ${farklar.map((x) => `<p>${esc(x.urun_adi)} · ${esc(x.kosul)}: ${esc(x.veri_eksik ? 'Faturada MF bilgisi eksik; karşılaştırma belirsiz.' : 'Bu faturada gelen MF, kampanyaya göre ' + sayi(x.eksik_adet) + ' adet eksik görünüyor.')} Beklenen: ${esc(sayi(x.beklenen_mf))}, gelen: ${esc(sayi(x.faturalanan_mf))}. ${x.kesin ? 'Koşul sözleşmeyle doğrulandı.' : 'Koşul doğrulanmadı.'}</p>`).join('')}
              ${kiyas.cakisanlar.map((x) => `<p>${esc(x.mesaj)}</p>`).join('')}${kiyas.notlar.map((x) => `<p>${esc(x)}</p>`).join('')}
              ${!farklar.length && !kiyas.cakisanlar.length && !kiyas.notlar.length && !kiyas.neden ? '<p>Girilen koşullara göre MF eksiği bulunmadı.</p>' : ''}`;
            kampanyalar.querySelectorAll('[data-duzenle]').forEach((b) => b.addEventListener('click', () => kampanyaFormu(formAlani, id, f, liste[Number(b.dataset.duzenle)], degisince)));
            kampanyalar.querySelectorAll('[data-bitir]').forEach((b) => b.addEventListener('click', UI.kilitli(async () => {
              if (!(await UI.onay('Bu kampanya sonlandırılsın mı? Geçmiş kayıt saklanır.'))) return;
              b.disabled = true;
              try { await Api.del('/api/tedarikciler/kampanyalar/' + liste[Number(b.dataset.bitir)].id); await degisince(); }
              catch (err) { UI.toast(err.message, 'error'); b.disabled = false; }
            })));
          } catch (err) { if (istek === nesil) kampanyalar.textContent = err.message; }
        };
        sag.querySelector('[data-ekle]').addEventListener('click', () => kampanyaFormu(formAlani, id, f, null, degisince));
        await kampanyaYenile();
        try {
          if (!oneriIstekleri.has(id)) oneriIstekleri.set(id, Api.get('/api/siparisler/alis-onerileri?tedarikci_id=' + encodeURIComponent(id)).catch((err) => { oneriIstekleri.delete(id); throw err; }));
          const oneri = await oneriIstekleri.get(id);
          if (istek !== nesil) return;
          const grup = oneri.gruplar.find((g) => g.tedarikci_id === id);
          oneriAlani.innerHTML = `<p>${esc(oneri.uyari)}</p>${grup ? `<ul>${grup.kalemler.map((k) => `<li>${esc(k.ad)} · ${esc(sayi(k.istenen_adet))} adet${(k.gerekce || []).map((g) => `<p>${esc(g)}</p>`).join('')}</li>`).join('')}</ul><button type="button" class="secondary" id="ak-siparis">Sipariş taslağı aç</button>` : '<p>Bu tedarikçi için alış önerisi yok.</p>'}`;
          oneriAlani.querySelector('#ak-siparis')?.addEventListener('click', () => { location.hash = '#siparisler?alis_tedarikci=' + encodeURIComponent(id); });
        } catch (err) { if (istek === nesil) oneriAlani.textContent = err.message; }
      }

      async function yukle(ekle = false) {
        const istek = ++listeNesli;
        if (!ekle) nesil++;
        devam.disabled = true;
        durum.textContent = 'Faturalar yükleniyor…';
        try {
          const veri = await Api.get('/api/faturalar/alis-kokpiti' + (ekle && sonraki ? '?once=' + encodeURIComponent(sonraki) : ''));
          if (istek !== listeNesli) return;
          bugun = veri.bugun;
          sonraki = veri.sonraki;
          if (!ekle) { kartlar.clear(); liste.replaceChildren(); oneriIstekleri.clear(); }
          for (const f of veri.kayitlar) {
            kartlar.set(f.id, f);
            liste.insertAdjacentHTML('beforeend', `<button type="button" class="secondary ak-fatura" data-fatura="${esc(f.id)}" aria-pressed="false"><strong>${esc(f.tedarikci_ad || 'Tedarikçi bilgisi eksik')}</strong><span>${esc(f.fatura_no || 'Fatura numarası yok')} · ${esc(tarih(f.tarih))}</span>${adimlar(f)}</button>`);
          }
          devam.hidden = !sonraki;
          durum.textContent = kartlar.size ? 'Fatura seçerek ayrıntıları açın.' : 'Bugünün veya stok girişi açık alış faturası yok.';
          if (!ekle) {
            const ilk = kartlar.get(secili?.id) || kartlar.values().next().value;
            if (ilk) await faturaSec(ilk);
            else { secili = null; ayrinti.replaceChildren(); sagDurum('Bir fatura seçin.'); }
          }
        } catch (err) { if (istek === listeNesli) durum.textContent = err.message; }
        finally { devam.disabled = false; }
      }
      liste.addEventListener('click', (e) => { const b = e.target.closest('[data-fatura]'); if (b) faturaSec(kartlar.get(Number(b.dataset.fatura))); });
      devam.addEventListener('click', () => yukle(true));
      container.querySelector('#ak-yenile').addEventListener('click', () => yukle());
      container.addEventListener('eczam:sayfa-gosterildi', () => yukle());
      await yukle();
    }
  };
})();
