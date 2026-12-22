(function () {
  // SGK web servisi bağlantısının durum kartı: sınama, son hata, sıradaki deneme, eksik günler ve sorun raporu
  const t = (s, d) => UI.esc(WebDil.t(String(s ?? ''), d));
  const an = (iso) => (iso ? UI.esc(WebDil.tarih(new Date(iso), true)) : '—');
  const MOD = { kapali: 'Kapalı', deneme: 'Deneme (bağlanmadan)', test: 'SGK test sunucusu', canli: 'Canlı' };
  const ADIM = { tamam: ['Tamam', 'ok'], hata: ['Durdu', 'danger'], belirsiz: ['Anlaşılamadı', 'warn'], bekliyor: ['Bakılmadı', 'muted'] };
  const IS = { suruyor: 'Sürüyor', bitti: 'Bitti', iptal: 'Durduruldu', durdu: 'Hata nedeniyle durdu' };

  const satir = (ad, deger) => `<tr><th scope="row">${t(ad)}</th><td>${deger}</td></tr>`;
  const hataHtml = (h) => `<span class="badge danger">${t(h.baslik)}</span><br>${t(h.ne_yapmali)}${h.sgk_mesaji ? `<br><small>${t("SGK'nın mesajı")}: ${UI.esc(h.sgk_mesaji)}</small>` : ''}`;

  function isHtml(is) {
    if (!is) return '';
    const surer = is.durum === 'suruyor' && !is.yarim;
    return `<div role="status"><p>${t('Eksik günler')}: <b>${t(is.yarim ? 'Yarım kaldı' : IS[is.durum])}</b> · ${t('{sira} / {toplam} gün', { sira: is.sira, toplam: is.gunler.length })} · ${t('{okunan} reçete okundu, {yeni} yeni satış, {hatali} yazılamadı', is)}</p>
      <progress max="${is.gunler.length}" value="${is.sira}" aria-label="${t('Eksik günler')}"></progress>
      ${is.hata ? `<p>${hataHtml(is.hata)}</p>` : ''}
      ${surer ? `<button type="button" class="secondary" data-eksik-durdur>${t('Durdur')}</button>` : is.sira < is.gunler.length ? `<button type="button" class="secondary" data-eksik-surdur>${t('Kaldığı yerden sürdür')}</button>` : ''}</div>`;
  }
  function sinamaHtml(r) {
    return `<div role="status"><h4>${t(r.basarili ? 'Bağlantı çalışıyor' : 'Bağlantı kurulamadı')}</h4>
      <ol>${r.adimlar.map((a) => `<li>${t(a.ad)}: <span class="badge ${ADIM[a.durum][1]}">${t(ADIM[a.durum][0])}</span>${a.aciklama ? ` <small>${t(a.aciklama)}</small>` : ''}</li>`).join('')}</ol>
      ${r.basarili ? '' : `<p>${hataHtml(r)}</p>`}${r.uyarilar.map((u) => `<p><span class="badge warn">${t('Dikkat')}</span> ${t(u)}</p>`).join('')}</div>`;
  }
  function html(m, sinama) {
    const d = m.takip;
    const eksik = d.eksik_gunler;
    return `<h3>${t('Bağlantı durumu')}</h3>
      <table class="medula-durum"><tbody>
        ${satir('Ayarlar', d.eksik_ayar.length ? `<span class="badge warn">${t('Eksik')}</span> ${d.eksik_ayar.map((x) => t(x)).join(', ')}` : `<span class="badge ok">${t('Tamam')}</span>`)}
        ${satir('Bağlantı', `${t(MOD[m.mod])}${m.mod === 'canli' ? '' : ` · ${t('satış ve stok yazılmaz')}`}`)}
        ${satir('Son başarılı alma', d.son_basarili ? `${an(d.son_basarili.zaman)} (${t('{gun} günü', { gun: UI.tarih(d.son_basarili.gun) })})` : t('Henüz yok'))}
        ${satir('Son hata', d.hata ? `${an(d.hata.zaman)}<br>${hataHtml(d.hata)}` : t('Yok'))}
        ${satir('Sıradaki kendiliğinden deneme', d.durduruldu ? `<span class="badge danger">${t('Durduruldu')}</span> ${t('Ayar değişince ya da siz yeniden deneyip başarılı olunca sürer.')}` : d.sonraki_deneme ? `${an(d.sonraki_deneme)} ${t('ya da biraz sonrası')}` : t('Kapalı'))}
        ${m.mod === 'canli' ? satir('Alınmamış günler', eksik.length ? `<span class="badge warn">${t('{n} gün', { n: eksik.length })}</span><details><summary>${t('Günleri göster')}</summary><ul>${eksik.map((e) => `<li>${UI.tarih(e.gun)}: ${t(e.neden)}</li>`).join('')}</ul></details>` : t('Yok')) : ''}
        ${d.hatali_receteler.length ? satir('Yazılamayan reçeteler', `<ul>${d.hatali_receteler.map((h) => `<li>${UI.tarih(h.gun)} · <b>${UI.esc(h.recete_no)}</b>: ${UI.esc(h.hata)}</li>`).join('')}</ul>`) : ''}
      </tbody></table>
      <div class="toolbar" style="margin-top:8px"><button type="button" data-sina>${t('Bağlantıyı sına')}</button><button type="button" class="secondary" data-rapor>${t('Sorun raporu')}</button></div>
      <div data-sinama>${sinama ? sinamaHtml(sinama) : ''}</div>
      ${m.mod === 'canli' ? `<form data-eksik class="form-grid" style="margin-top:8px">
        <div><label for="md-eksik-bas">${t('İlk gün')}</label><input type="date" id="md-eksik-bas" name="bas" required max="${UI.bugun()}" value="${UI.esc(eksik[0]?.gun || UI.bugun())}"></div>
        <div><label for="md-eksik-bit">${t('Son gün')}</label><input type="date" id="md-eksik-bit" name="bit" required max="${UI.bugun()}" value="${UI.esc(eksik.at(-1)?.gun || UI.bugun())}"></div>
        <div style="align-self:end"><button type="submit">${t('Eksik günleri al')}</button></div></form>
        <p class="form-ipucu">${t('Alınan reçeteler satış olarak yazılır ve stoktan düşer. Zaten alınmış reçete ikinci kez yazılmaz; işi istediğiniz an durdurabilirsiniz.')}</p>` : ''}
      <div data-is>${isHtml(d.is)}</div>
      ${Views.medulaYardim.rehber('servis')}`;
  }

  // yenilendi: eksik gün işi bitince reçete listesini tazelemek için
  Views.medulaDurum = {
    bagla(kap, m, yenilendi) {
      let sinama = null;
      const hataVer = (err) => UI.toast(err.message, 'error');
      const ciz = (yeni) => { kap.innerHTML = html(yeni, sinama); };
      const yenile = async () => {
        const d = (await Api.get('/api/kamu/durum')).medula;
        if (kap.isConnected) ciz(d);
        return d;
      };
      let izleniyor = false;
      async function izle() {
        if (izleniyor) return;
        izleniyor = true;
        try {
          while (kap.isConnected) {
            const { is } = (await Api.get('/api/kamu/durum')).medula.takip;
            const kutu = kap.querySelector('[data-is]');
            if (!kutu) return;
            if (is?.durum !== 'suruyor' || is.yarim) { await yenile(); await yenilendi(); return; }
            // Odak düğmedeyken yeniden çizim klavye kullanıcısını düşürmesin
            const odak = kutu.contains(document.activeElement);
            kutu.innerHTML = isHtml(is);
            if (odak) kutu.querySelector('button')?.focus();
            await new Promise((r) => setTimeout(r, 2000));
          }
        } catch (err) { hataVer(err); } finally { izleniyor = false; }
      }
      // UI.kilitli geldiğinde aşağıdaki dört düğme onunla sarılmalı; sunucu ikinci isteği zaten 409 ile reddeder
      const sina = async (b) => {
        b.disabled = true;
        kap.querySelector('[data-sinama]').innerHTML = `<p role="status">${t('Sınanıyor… Bu işlem bir dakikaya kadar sürebilir.')}</p>`;
        try { sinama = await Api.post('/api/kamu/medula/sina'); } catch (err) { hataVer(err); }
        await yenile();
        kap.querySelector('[data-sina]')?.focus();
      };
      const isBaslat = async (yol, govde) => { await Api.post('/api/kamu/medula/eksik' + yol, govde); await yenile(); izle(); };
      kap.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        const is = b.dataset.sina !== undefined ? sina(b) : b.dataset.rapor !== undefined ? Api.get('/api/kamu/medula/rapor').then(Views.medulaYardim.raporGoster)
          : b.dataset.eksikSurdur !== undefined ? isBaslat('/surdur') : b.dataset.eksikDurdur !== undefined ? Api.post('/api/kamu/medula/eksik/durdur').then(() => izle()) : null;
        is?.catch(hataVer);
      };
      kap.onsubmit = (e) => {
        e.preventDefault();
        isBaslat('', Object.fromEntries(new FormData(e.target))).catch(hataVer);
      };
      ciz(m);
      if (m.takip.is?.durum === 'suruyor' && !m.takip.is.yarim) izle();
      return yenile;
    }
  };
})();
