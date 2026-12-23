/* exported BildirimMerkezi */
// Üst bardaki zil, sekme görünürken dakikada bir yenilenir.
const BildirimMerkezi = (function () {
  const SIMGE = { danger: '!', warn: '!', ok: '✓', info: 'i' };
  let son = { toplam: 0, ogeler: [] };
  let yerel = []; // bu bilgisayarda karar bekleyen işler (telefon bağlama); sunucu listesinden önce durur
  let yukleniyor = false;
  let bekleyenYenileme = null;
  let bildirimleriGoster;

  function paneliCiz() {
    const panel = document.getElementById('zil-panel');
    panel.innerHTML = `
      <div class="zil-baslik">Bildirim Merkezi</div>
      ${yerel.map((o, i) => `<button type="button" class="zil-oge seviye-${o.seviye}" data-zil-yerel="${i}">
          <span class="zil-simge">${SIMGE[o.seviye] || ''}</span>
          <span class="zil-metin"><b>${UI.esc(o.baslik)}</b><small>${UI.esc(o.aciklama)}</small></span>
        </button>`).join('')}${
        son.ogeler.length
          ? son.ogeler
              .map(
                (o) => `<a class="zil-oge seviye-${o.seviye}" href="${o.link}">
                  <span class="zil-simge">${SIMGE[o.seviye] || ''}</span>
                  <span class="zil-metin"><b>${UI.esc(o.baslik)}</b><small>${UI.esc(o.aciklama)}</small></span>
                  <span class="zil-adet">${o.sayi}</span>
                </a>`
              )
              .join('')
          : yerel.length ? '' : '<div class="empty-state">Her şey yolunda</div>'
      }${faturaBolumu()}`;
  }

  // Fatura bildirimleri (olay bazlı): tıklanan bildirim okundu sayılır, çözülenler "Çözüldü" notuyla görünür.
  function faturaBolumu() {
    const f = son.fatura;
    if (!f || !f.olaylar || !f.olaylar.length) return '';
    return `<div class="zil-baslik">${UI.esc(WebDil.t('Fatura bildirimleri'))}${f.okunmamis ? ` · ${f.okunmamis}` : ''}
        ${f.okunmamis ? `<button type="button" class="secondary" data-fb-hepsi style="float:right;font-size:12px">${UI.esc(WebDil.t('Tümünü okundu say'))}</button>` : ''}</div>
      ${f.olaylar.map((o) => `<a class="zil-oge seviye-${o.seviye}" href="${UI.esc(o.link)}" data-fb-id="${Number(o.id)}">
          <span class="zil-simge">${SIMGE[o.seviye] || ''}</span>
          <span class="zil-metin"><b>${o.okundu ? '' : '• '}${UI.esc(o.baslik)}</b><small>${UI.esc(o.aciklama)}${o.cozum ? `<br>${UI.esc(o.cozum)}` : ''}</small></span>
        </a>`).join('')}`;
  }

  function okunduGonder(adres) {
    if (typeof Api.post !== 'function') return;
    Api.post(adres, {}).then(() => yenile('taze')).catch(() => {});
  }

  async function yenile(tur = 'zamanli') {
    if (document.hidden) return;
    if (yukleniyor) {
      if (tur === 'taze' || (tur === 'gorunur' && !bekleyenYenileme)) bekleyenYenileme = tur;
      return;
    }
    const taze = tur === 'taze' || bekleyenYenileme === 'taze';
    bekleyenYenileme = null;
    yukleniyor = true;
    try {
      son = await Api.get(taze ? '/api/bildirim-merkezi?taze=1' : '/api/bildirim-merkezi');
    } catch {
      return;
    } finally {
      yukleniyor = false;
      if (bekleyenYenileme) void yenile(bekleyenYenileme);
    }
    rozetiYaz();
    bildirimleriGoster?.(son);
    if (!document.getElementById('zil-panel').hidden) paneliCiz();
  }

  function yerelOgeler(ogeler) {
    const degisti = ogeler.length !== yerel.length || ogeler.some((o, i) => o.aciklama !== yerel[i].aciklama);
    yerel = ogeler;
    if (!degisti) return;
    rozetiYaz();
    if (!document.getElementById('zil-panel').hidden) paneliCiz();
  }

  function rozetiYaz() {
    const rozet = document.getElementById('zil-sayi');
    const onemli = yerel.length + son.ogeler.filter((o) => o.seviye === 'danger' || o.seviye === 'warn').length;
    const adet = yerel.length + son.ogeler.length + (son.fatura?.okunmamis || 0);
    rozet.hidden = adet === 0;
    rozet.textContent = adet;
    const etiket = WebDil.t('Bildirim merkezi');
    document.getElementById('zil-btn').setAttribute('aria-label', adet ? `${etiket} · ${adet}` : etiket);
    rozet.classList.toggle('onemli', onemli > 0 || (son.fatura?.olaylar || []).some((o) => !o.okundu && o.seviye !== 'info' && o.seviye !== 'ok'));
  }

  function baslat(goster) {
    const btn = document.getElementById('zil-btn');
    const panel = document.getElementById('zil-panel');
    if (!btn) return;
    bildirimleriGoster = goster;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      panel.hidden = !panel.hidden;
      if (!panel.hidden) {
        paneliCiz();
        void yenile('taze');
      }
    });
    panel.addEventListener('click', (e) => {
      if (e.target.closest('[data-fb-hepsi]')) {
        e.preventDefault();
        e.stopPropagation();
        okunduGonder('/api/bildirim-merkezi/fatura/okundu');
        return;
      }
      const yerelOge = e.target.closest('[data-zil-yerel]');
      if (yerelOge) {
        panel.hidden = true;
        yerel[Number(yerelOge.dataset.zilYerel)]?.ac();
        return;
      }
      const fb = e.target.closest('[data-fb-id]');
      if (fb) okunduGonder(`/api/bildirim-merkezi/fatura/${Number(fb.dataset.fbId)}/okundu`);
      if (e.target.closest('a')) panel.hidden = true;
    });
    document.addEventListener('click', (e) => {
      if (!panel.hidden && !e.target.closest('.zil-kutu')) panel.hidden = true;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') panel.hidden = true;
    });
    window.addEventListener('hashchange', () => {
      panel.hidden = true;
    });
    document.addEventListener('visibilitychange', () => yenile('gorunur'));
    yenile();
    setInterval(yenile, 60_000);
  }

  return { baslat, yenile, yerelOgeler };
})();
