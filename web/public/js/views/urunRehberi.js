// Ilac kartindaki "Kullanım ve öneriler" sekmesi: urun rehberini gosterir, yapay zekayla olusturur,
// eczacinin duzenlemesine ve hastaya bilgi notu yazdirmasina izin verir.
(function () {
  const BOLUMLER = [
    ['ne_icin', WebDil.t("💊 Ne için kullanılır?"), 'liste'],
    ['kullanim', WebDil.t("📋 Nasıl kullanılır?"), 'liste'],
    ['ne_zaman', WebDil.t("🕒 Ne zaman alınır?"), 'metin'],
    ['nasil_etki_eder', WebDil.t("⚙️ Nasıl etki eder?"), 'metin'],
    ['dikkat', WebDil.t("⚠️ Dikkat edilecekler"), 'liste'],
    ['ne_zaman_doktora', WebDil.t("🩺 Ne zaman doktora gidilmeli?"), 'metin'],
    ['yan_etkiler_sik', WebDil.t("🤒 Sık görülen yan etkiler"), 'liste'],
    ['yan_etkiler_ciddi', WebDil.t("🚨 Hemen doktora başvurulacak belirtiler"), 'liste'],
    ['kimler_kullanmamali', WebDil.t("🚫 Kimler kullanmamalı?"), 'liste'],
    ['etkilesimler', WebDil.t("🔄 Etkileşimler"), 'liste'],
    ['gebelik_emzirme', WebDil.t("🤰 Gebelik ve emzirme"), 'metin'],
    ['cocuk_yasli', WebDil.t("👶 Çocuk ve yaşlılar"), 'metin'],
    ['saklama', WebDil.t("🧊 Saklama"), 'metin'],
    ['eczaci_onerileri', WebDil.t("👩‍⚕️ Eczacı önerileri"), 'liste'],
    ['hastaya_sorun', WebDil.t("❓ Satıştan önce hastaya sorun"), 'liste']
  ];
  const KAYNAK = { 'yapay-zeka': WebDil.t("Yapay zeka ile hazırlandı"), eczaci: WebDil.t("Eczacı tarafından düzenlendi"), ornek: WebDil.t("Örnek içerik") };
  const esc = (m) => UI.esc(m == null ? '' : String(m));

  function okumaHtml(d) {
    const r = d.rehber;
    const kart = (baslik, icerik, ek = '') => `<div class="card" style="margin:0;${ek}"><b style="display:block;margin-bottom:6px">${baslik}</b>${icerik}</div>`;
    const kutular = BOLUMLER.filter(([a, , t]) => (t === 'liste' ? r[a].length : r[a]))
      .map(([a, baslik, t]) =>
        kart(baslik, t === 'liste' ? `<ul style="margin:0;padding-left:18px">${r[a].map((x) => `<li style="margin:3px 0">${esc(x)}</li>`).join('')}</ul>` : `<p style="margin:0">${esc(r[a])}</p>`, a === 'yan_etkiler_ciddi' ? 'border-left:4px solid var(--danger)' : a === 'dikkat' ? 'border-left:4px solid var(--warning)' : '')
      );
    if (r.birlikte_onerilebilir.length)
      kutular.push(
        kart(
          WebDil.t("🛍️ Birlikte önerilebilir"),
          r.birlikte_onerilebilir
            .map((b) => `<div style="margin-bottom:8px"><b>${esc(b.urun)}</b> <span class="form-ipucu">${esc(b.neden)}</span>${b.urunler.length ? `<div>${b.urunler.map((u) => `<a class="hap-link" href="#" data-kart-ac="${u.id}">${esc(u.ad)}</a> <span class="badge ${u.stok > 0 ? 'ok' : 'danger'}">${u.stok}</span>`).join(' · ')}</div>` : ''}</div>`)
            .join('')
        )
      );
    if (r.sik_sorulan.length) kutular.push(kart(WebDil.t("💬 Sık sorulan sorular"), r.sik_sorulan.map((q) => `<p style="margin:0 0 8px"><b>${esc(q.soru)}</b><br>${esc(q.cevap)}</p>`).join('')));
    return `
      ${r.ozet ? `<div class="card" style="margin:0 0 12px;font-size:15px;font-weight:600;background:var(--surface-2)">${esc(r.ozet)}</div>` : ''}
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px">${kutular.join('')}</div>
      <p class="form-ipucu" style="margin-top:12px">${WebDil.t("Bilgilendirme amaçlıdır; kesin bilgi için KÜB / kullanma talimatı esas alınır.")} ${esc(KAYNAK[d.kaynak] || '')}${d.olusturan ? ` (${esc(d.olusturan)})` : ''}${d.guncelleme ? ` · ${esc(UI.tarih ? UI.tarih(d.guncelleme) : d.guncelleme)}` : ''}</p>`;
  }

  function formHtml(r) {
    const alan = ([a, baslik, t]) =>
      `<div style="grid-column:${t === 'liste' ? 'span 1' : 'span 1'}"><label>${baslik}${t === 'liste' ? ` <small class="form-ipucu">${WebDil.t("(her satır bir madde)")}</small>` : ''}</label><textarea name="${a}" rows="${t === 'liste' ? 4 : 2}">${esc(t === 'liste' ? r[a].join('\n') : r[a] || '')}</textarea></div>`;
    return `<form id="rh-form">
      <label>${WebDil.t("Özet (hastaya anlatır gibi 1-2 cümle)")}</label><textarea name="ozet" rows="2">${esc(r.ozet || '')}</textarea>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px;margin-top:10px">${BOLUMLER.map(alan).join('')}
        <div><label>${WebDil.t("🛍️ Birlikte önerilebilir")} <small class="form-ipucu">${WebDil.t("(Ürün | neden | katalogda arama kelimesi)")}</small></label><textarea name="birlikte" rows="4">${esc(r.birlikte_onerilebilir.map((b) => [b.urun, b.neden || '', b.arama || ''].join(' | ')).join('\n'))}</textarea></div>
        <div><label>${WebDil.t("💬 Sık sorulan sorular")} <small class="form-ipucu">${WebDil.t("(Soru | cevap)")}</small></label><textarea name="sss" rows="4">${esc(r.sik_sorulan.map((q) => `${q.soru} | ${q.cevap}`).join('\n'))}</textarea></div>
      </div>
      <div class="modal-actions" style="justify-content:flex-start"><button type="submit">${WebDil.t("Kaydet")}</button><button type="button" class="secondary" id="rh-vazgec">${WebDil.t("Vazgeç")}</button></div>
    </form>`;
  }

  function formOku(form) {
    const v = Object.fromEntries(new FormData(form));
    const satirlar = (m) => String(m || '').split('\n').map((x) => x.trim()).filter(Boolean);
    const r = { ozet: v.ozet };
    for (const [a, , t] of BOLUMLER) r[a] = t === 'liste' ? satirlar(v[a]) : v[a];
    r.birlikte_onerilebilir = satirlar(v.birlikte).map((s) => {
      const [urun, neden, arama] = s.split('|').map((x) => x.trim());
      return { urun, neden: neden || null, arama: arama || (urun || '').split(/\s+/)[0] || null };
    });
    r.sik_sorulan = satirlar(v.sss).map((s) => {
      const i = s.indexOf('|');
      return { soru: s.slice(0, i).trim(), cevap: s.slice(i + 1).trim() };
    });
    return r;
  }

  // Hastaya verilecek bilgi notu (yazdir)
  function yazdir(ad, r) {
    const l = (b, x) => (x && x.length ? `<h3>${b}</h3><ul>${x.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : '');
    const p = (b, x) => (x ? `<h3>${b}</h3><p>${esc(x)}</p>` : '');
    const w = window.open('', '_blank', 'width=720,height=900');
    if (!w) return UI.toast(WebDil.t("Açılır pencere engellendi"), 'error');
    w.document.write(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${esc(ad)}</title><link rel="stylesheet" href="${new URL('css/rehber-yazdir.css', location.href).href}"></head><body>
      <h1>${esc(ad)}</h1><p><b>${esc(r.ozet || '')}</b></p>${l('Nasıl kullanılır?', r.kullanim)}${p('Ne zaman alınır?', r.ne_zaman)}${l('Dikkat edilecekler', r.dikkat)}${l('Hemen doktora başvurun', r.yan_etkiler_ciddi)}${p('Ne zaman doktora gidilmeli?', r.ne_zaman_doktora)}${p('Saklama', r.saklama)}
      <p><small>${WebDil.t("Bu not genel bilgilendirme amaçlıdır. Kullanma talimatını okuyun; sorularınız için eczacınıza danışın.")}</small></p></body></html>`);
    // Stil dosyasi yuklenince yazdir (yuklenmezse de bekletme)
    let yazildi = false;
    const bas = () => { if (!yazildi) { yazildi = true; w.print(); } };
    w.addEventListener('load', bas);
    setTimeout(bas, 1500);
    w.document.close();
  }

  async function ciz(hedef, ilac, yazma) {
    hedef.innerHTML = `<div class="empty-state">${WebDil.t("Yükleniyor…")}</div>`;
    let d;
    try {
      d = await Api.get(`/api/urun-rehberi/${ilac.id}`);
    } catch (err) {
      hedef.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      return;
    }
    const bos = { ozet: '', birlikte_onerilebilir: [], sik_sorulan: [] };
    BOLUMLER.forEach(([a, , t]) => (bos[a] = t === 'liste' ? [] : ''));
    const goster = (duzen = false) => {
      const r = d.rehber;
      hedef.innerHTML = `
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px">
          <span style="flex:1" class="form-ipucu">${d.bilgi.endikasyon ? `Kayıtlı endikasyon: ${esc(d.bilgi.endikasyon)}` : ''}</span>
          ${r && !duzen ? `<button class="secondary" id="rh-yazdir">${WebDil.t("🖨 Hastaya bilgi notu")}</button>` : ''}
          ${yazma && !duzen ? `<button class="secondary" id="rh-duzenle">${r ? '✏️ Düzenle' : '✍️ Elle gir'}</button>` : ''}
          ${d.yapay_zeka && !duzen && (!r || yazma) ? `<button id="rh-olustur">${r ? '↻ Yapay zekayla yenile' : '✨ Yapay zekayla oluştur'}</button>` : ''}
          ${r && yazma && !duzen ? `<button class="secondary" id="rh-sil" title="${WebDil.t("Rehberi sil")}">${WebDil.t("Sil")}</button>` : ''}
        </div>
        ${duzen ? formHtml(r || bos) : r ? okumaHtml(d) : `<div class="empty-state">Bu ürün için kullanım bilgisi ve öneriler henüz hazırlanmadı.${d.yapay_zeka ? ' "Yapay zekayla oluştur" ile birkaç saniyede hazırlanır.' : ' Yapay zeka bağlı değil; bilgileri elle girebilir ya da Sistem → Yapay Zeka Bağlantısı bölümünden bağlayabilirsiniz.'}</div>`}`;
      const b = (id, fn) => {
        const el = hedef.querySelector(id);
        if (el) el.addEventListener('click', fn);
      };
      b('#rh-yazdir', () => yazdir(ilac.ad, r));
      b('#rh-duzenle', () => goster(true));
      b('#rh-vazgec', () => goster(false));
      b('#rh-sil', async () => {
        if (!(await UI.confirmSil(WebDil.t("Ürün rehberi silinsin mi?")))) return;
        await Api.del(`/api/urun-rehberi/${ilac.id}`).catch((err) => UI.toast(err.message, 'error'));
        ciz(hedef, ilac, yazma);
      });
      b('#rh-olustur', async (e) => {
        if (r && d.kaynak === 'eczaci' && !(await UI.onay(WebDil.t("Eczacı düzenlemesi yapay zeka çıktısıyla değiştirilecek. Devam edilsin mi?"), { onayMetni: 'Rehberi yeniden oluştur', tehlikeli: true }))) return;
        e.target.disabled = true;
        e.target.textContent = 'Hazırlanıyor… (yarım dakika sürebilir)';
        try {
          d = await Api.post(`/api/urun-rehberi/${ilac.id}/olustur`);
          UI.toast(WebDil.t("Ürün bilgisi hazırlandı"), 'success');
          goster(false);
        } catch (err) {
          UI.toast(err.message, 'error');
          e.target.disabled = false;
          e.target.textContent = '✨ Yeniden dene';
        }
      });
      const form = hedef.querySelector('#rh-form');
      if (form)
        form.addEventListener('submit', UI.kilitli(async (e) => {
          e.preventDefault();
          try {
            d = await Api.put(`/api/urun-rehberi/${ilac.id}`, formOku(form));
            UI.toast(WebDil.t("Kaydedildi"), 'success');
            goster(false);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
      hedef.querySelectorAll('[data-kart-ac]').forEach((a) =>
        a.addEventListener('click', (e) => {
          e.preventDefault();
          window.IlacKartiAc(Number(a.dataset.kartAc));
          if (location.hash === '#ilac-karti') window.dispatchEvent(new HashChangeEvent('hashchange'));
        })
      );
    };
    goster(false);
  }

  window.UrunRehberiWeb = { ciz };
})();
