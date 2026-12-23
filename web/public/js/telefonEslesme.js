/* exported TelefonEslesme */
// Telefon eslestirme (bilgisayar tarafi): telefon yerel agdan baglanmak isteyince bu bilgisayarda oturumu acik
// kullaniciya "Telefon baglanmak istiyor" penceresi acilir. Kod telefondakiyle ayniysa "Izin ver" denir; telefon
// bu kullanicinin hesabiyla sifresiz acilir. Bekleyen istekler 4 saniyede bir (sayfa gorunurken) sorulur.
const TelefonEslesme = (function () {
  const ARALIK_MS = 4000;
  const gosterilen = new Set();
  let acikPencere = null;
  let zamanlayici = null;

  const kodBicim = (k) => String(k).replace(/^(\d{3})(\d{3})$/, '$1 $2');

  function pencereAc(istek, kullanici) {
    gosterilen.add(istek.id);
    acikPencere = UI.openModal(`
      <h3>Telefon bağlanmak istiyor</h3>
      <p><b>${UI.esc(istek.ad)}</b>${istek.ip ? ` · ${UI.esc(istek.ip)}` : ''}</p>
      <p class="eslesme-pc-kod" aria-label="Eşleştirme kodu">${UI.esc(kodBicim(istek.kod))}</p>
      <p>Telefonda gördüğünüz kod bununla aynıysa izin verin. Telefon <b>${UI.esc(kullanici?.ad_soyad || kullanici?.kullanici_adi || 'bu hesap')}</b> hesabıyla şifre sormadan açılır.
      Kod farklıysa ya da bu isteği siz başlatmadıysanız reddedin.</p>
      <p class="muted">Bağlı telefonları "Açık oturumlarım" penceresinden kaldırabilirsiniz.</p>
      <div class="modal-actions">
        <button type="button" class="secondary" data-eslesme="reddet">Reddet</button>
        <button type="button" data-eslesme="onayla">İzin ver</button>
      </div>`);
    acikPencere.dataset.eslesmeId = String(istek.id);
    acikPencere.addEventListener('click', UI.kilitli(async (e) => {
      const d = e.target.closest('[data-eslesme]');
      if (!d) return;
      d.disabled = true;
      try {
        await Api.post(`/api/mobil-eslesme/${istek.id}/${d.dataset.eslesme}`);
        UI.toast(d.dataset.eslesme === 'onayla' ? 'Telefon bağlandı' : 'İstek reddedildi', 'success');
      } catch (err) {
        UI.toast(err.message, 'error');
      }
      kapat();
    }));
  }

  function kapat() {
    if (acikPencere) UI.closeModal(acikPencere);
    acikPencere = null;
  }

  async function yokla(kullanici) {
    if (document.hidden) return;
    let liste;
    try {
      liste = await Api.get('/api/mobil-eslesme/bekleyen');
    } catch {
      return;
    }
    if (!Array.isArray(liste)) return;
    // Baska bilgisayarda karar verildiyse ya da suresi dolduysa acik pencere kapanir
    if (acikPencere && !liste.some((x) => String(x.id) === acikPencere.dataset.eslesmeId)) kapat();
    if (acikPencere || document.querySelector('.modal-backdrop')) return;
    const yeni = liste.find((x) => !gosterilen.has(x.id));
    if (yeni) pencereAc(yeni, kullanici);
  }

  function baslat(kullanici) {
    if (zamanlayici) return;
    yokla(kullanici);
    zamanlayici = setInterval(() => yokla(kullanici), ARALIK_MS);
  }

  // "Acik oturumlarim" penceresinin altinda bagli telefonlar
  async function cihazTablosu() {
    let liste;
    try {
      liste = await Api.get('/api/mobil-eslesme/cihazlar');
    } catch {
      return '';
    }
    if (!liste.length) return '<h3>Bağlı telefonlar</h3><p class="muted">Şifresiz bağlanan telefon yok.</p>';
    return `<h3>Bağlı telefonlar</h3>
      <table><thead><tr><th>Telefon</th><th>Hesap</th><th>Son giriş</th><th></th></tr></thead>
      <tbody>${liste.map((c) => `<tr>
        <td>${UI.esc(c.ad)}${c.ip ? ` · ${UI.esc(c.ip)}` : ''}</td>
        <td>${UI.esc(c.kullanici_ad || '')}</td>
        <td>${c.son_kullanim ? UI.tarih(c.son_kullanim) : 'Henüz yok'}</td>
        <td><button type="button" class="secondary" data-telefon="${c.id}">Kaldır</button></td>
      </tr>`).join('')}</tbody></table>`;
  }

  async function cihazKaldir(dugme) {
    if (!(await UI.onay('Bu telefon kaldırılsın mı? Yeniden bağlanmak için bilgisayarda tekrar onay gerekir.', { onayMetni: 'Telefonu kaldır', tehlikeli: true }))) return;
    try {
      await Api.del('/api/mobil-eslesme/cihazlar/' + encodeURIComponent(dugme.dataset.telefon));
      dugme.closest('tr').remove();
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  return { baslat, cihazTablosu, cihazKaldir };
})();
