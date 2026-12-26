// Recete Kontrol: ilac bazinda rapor / tani / doz / yas-cinsiyet kontrolu (karar destegi).
(function () {
  const esc = (s) => UI.esc(s == null ? '' : s);
  const SONUC = {
    hata_yok: { ad: 'Hata bulunamadı', sinif: 'ok' },
    incele: { ad: 'İncele', sinif: 'warn' },
    hatali: { ad: 'Hatalı', sinif: 'danger' }
  };
  // Recete turu rengi (kataloga bagli ilaclardan): kirmizi, mor, turuncu, yesil; normal recetede rozet yok
  const RENK = { kirmizi: 'Kırmızı reçete', mor: 'Mor reçete', turuncu: 'Turuncu reçete', yesil: 'Yeşil reçete' };
  const renkRozeti = (t) => (Object.hasOwn(RENK, t) ? `<span class="badge recete-${t}">${RENK[t]}</span>` : '');
  // Tek tikla muadil karsilastirma: ayni etken maddeli urunler stok ve fiyatiyla
  async function muadilAc(ilacId, ad) {
    const liste = await Api.get(`/api/ilaclar/${ilacId}/muadiller`);
    UI.openModal(`<h3>${esc(ad)} — muadiller</h3>
      <p class="form-ipucu">Aynı etken maddeli ürünler. Muadil değişimi reçete ve hekim kuralına uygun olmalıdır.</p>
      ${liste.length
        ? `<div class="tablo-kaydir"><table><thead><tr><th>Ürün</th><th class="num">Stok</th><th class="num">Fiyat</th><th class="num">Fark</th></tr></thead><tbody>
          ${liste.map((m) => `<tr><td>${esc(m.ad)}</td><td class="num">${esc(m.stok)}</td><td class="num">${UI.tl(m.satis_fiyati)}</td><td class="num">${liste[0] ? UI.tl(m.satis_fiyati - liste[0].satis_fiyati) : ''}</td></tr>`).join('')}
          </tbody></table></div>`
        : '<div class="empty-state">Katalogda aynı etken maddeli başka ürün yok.</div>'}
      <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Kapat</button></div>`);
  }
  const rozet = (s, elle) =>
    s ? `<span class="badge ${SONUC[s].sinif}">${SONUC[s].ad}${elle ? ' (elle)' : ''}</span>` : '<span class="badge muted">Bekliyor</span>';
  const SAYACLAR = [
    ['', 'Toplam', 'toplam'],
    ['bekleyen', 'Bekleyen', 'bekleyen'],
    ['hatali', 'Hatalı', 'hatali'],
    ['incele', 'İncele', 'incele'],
    ['hata_yok', 'Hata bulunamadı', 'hata_yok'],
    ['kontrol_edilmedi', 'Elle bakılmadı', null],
    ['kendim', 'Kendim kontrol ettim', 'kendim']
  ];

  let durum = { suzgec: '', q: '', liste: [], secili: null, kalemler: [], yazabilir: false, secimler: new Set(), atla: true };
  let kok;

  const $ = (s) => kok.querySelector(s);

  async function listeYukle() {
    const p = new URLSearchParams();
    if (durum.suzgec) p.set('durum', durum.suzgec);
    if (durum.q) p.set('q', durum.q);
    let d;
    try {
      d = await Api.get('/api/recete-kontrol?' + p);
    } catch (err) {
      $('#rk-liste').innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      return;
    }
    durum.liste = d.liste;
    durum.secimler = new Set([...durum.secimler].filter((id) => d.liste.some((r) => r.id === id)));
    $('#rk-sayaclar').innerHTML = SAYACLAR.map(([k, ad, alan]) => {
      const n = alan ? d.sayac[alan] : d.sayac.toplam - d.sayac.bekleyen - d.sayac.kendim;
      return `<button type="button" class="card rk-sayac${durum.suzgec === k ? ' secili' : ''}" data-suz="${k}" aria-pressed="${durum.suzgec === k}" style="margin:0;padding:14px;text-align:left;cursor:pointer;border-radius:var(--radius-lg);background:var(--surface);color:var(--text);font-weight:400${durum.suzgec === k ? ';outline:2px solid var(--primary)' : ''}">
        <small class="form-ipucu">${ad}</small><h2 style="margin:4px 0 0">${Math.max(0, n)}</h2></button>`;
    }).join('');
    $('#rk-kisiler').innerHTML = d.kisiler.length
      ? `<small class="form-ipucu">Son 30 günde "kendim kontrol ettim" diyenler: ${d.kisiler.map((k) => `${esc(k.kisi)} (${k.adet})`).join(', ')}</small>`
      : '';
    $('#rk-liste').innerHTML = d.liste.length
      ? `<div class="tablo-kaydir"><table><thead><tr><th><input type="checkbox" id="rk-hepsi" aria-label="Tümünü seç" /></th><th>Reçete no</th><th>Tarih</th><th>İlaçlar</th><th>Sonuç</th><th>Kontrol</th><th>Eklenme</th></tr></thead><tbody>
        ${d.liste
          .map(
            (r) => `<tr data-id="${r.id}" tabindex="0" style="cursor:pointer"${durum.secili && durum.secili.id === r.id ? ' class="fa-secili"' : ''}>
            <td><input type="checkbox" class="rk-sec" value="${r.id}" ${durum.secimler.has(r.id) ? 'checked' : ''} aria-label="${esc(r.recete_no || '#' + r.id)} seç" /></td>
            <td>${esc(r.recete_no || '—')} ${renkRozeti(r.recete_turu)}</td><td>${r.recete_tarihi ? UI.tarih(r.recete_tarihi) : '—'}</td>
            <td>${r.ilaclar.length ? esc(r.ilaclar.slice(0, 3).join(', ')) + (r.ilaclar.length > 3 ? ` <small class="form-ipucu">+${r.ilaclar.length - 3} ilaç daha</small>` : '') : '<small class="form-ipucu">İlaç girilmedi</small>'}</td>
            <td>${rozet(r.sonuc, r.elle)}${r.sorunlu ? ` <small class="form-ipucu">${r.sorunlu} ilaç</small>` : ''}</td>
            <td>${r.kendim_kontrol ? '<span class="badge ok">✔ Bakıldı</span>' : ''}</td><td>${UI.tarih(r.olusturma)}</td></tr>`
          )
          .join('')}</tbody></table></div>
        <div class="toolbar" style="margin:8px 0 0;flex-wrap:wrap">
          <button type="button" class="secondary" id="rk-toplu" ${durum.secimler.size ? '' : 'disabled'}>Seçilenleri kontrol et (<span id="rk-secim-sayi">${durum.secimler.size}</span>)</button>
          <label style="display:flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="rk-atla" ${durum.atla ? 'checked' : ''} /> "Kendim kontrol ettim" denenleri atla</label>
          ${d.sayac.bekleyen ? `<button type="button" class="secondary" id="rk-medula" title="Bekleyen numaraların ilaçlarını Medula'dan (ya da daha önce alınmış reçetelerden) doldurur">Bekleyenleri Medula'dan doldur (${d.sayac.bekleyen})</button>` : ''}
        </div>${d.fazla ? `<p class="form-ipucu">İlk ${d.sinir} kayıt gösteriliyor; aramayı daraltın.</p>` : ''}`
      : '<div class="empty-state">Bu süzgece uyan reçete yok.</div>';
  }

  // ---- Form ----
  function kalemleriCiz() {
    $('#rk-kalemler').innerHTML = durum.kalemler.length
      ? durum.kalemler
          .map(
            (k, i) => `<div class="form-grid rk-kalem" data-i="${i}" style="align-items:end;margin-bottom:6px">
            <div><label for="rk-kalem-ad-${i}">İlaç</label><input id="rk-kalem-ad-${i}" data-alan="ad" value="${esc(k.ad)}" maxlength="200" required /></div>
            <div><label for="rk-kalem-etken-${i}">Etken madde</label><input id="rk-kalem-etken-${i}" data-alan="etken_madde" value="${esc(k.etken_madde || '')}" maxlength="200" placeholder="Bilinmiyorsa boş" /></div>
            <div><label for="rk-kalem-kullanim-${i}">Kullanım</label><input id="rk-kalem-kullanim-${i}" data-alan="kullanim" value="${esc(k.kullanim || '')}" maxlength="100" placeholder="ör. 2x1" /></div>
            <div><label for="rk-kalem-doz-${i}">Günlük doz (mg)</label><input id="rk-kalem-doz-${i}" data-alan="gunluk_doz" type="text" inputmode="decimal" data-sayi-alan="4" data-kesin min="0" step="any" value="${k.gunluk_doz ?? ''}" placeholder="Boşsa hesaplanır" /></div>
            <div><button type="button" class="secondary" data-kalem-sil="${i}" aria-label="${esc(k.ad)} ilacını çıkar">✕</button></div>
          </div>`
          )
          .join('')
      : '<p class="form-ipucu">İlaç ekleyin: listeden seçin ya da adını yazın.</p>';
  }

  function formOku() {
    kok.querySelectorAll('.rk-kalem').forEach((satir) => {
      const k = durum.kalemler[Number(satir.dataset.i)];
      satir.querySelectorAll('[data-alan]').forEach((inp) => {
        const v = inp.value.trim();
        k[inp.dataset.alan] = inp.dataset.alan === 'gunluk_doz' ? (v === '' ? null : Number(v)) : v || null;
      });
    });
    const f = $('#rk-form');
    const v = (n) => f.elements[n].value.trim();
    return {
      recete_no: v('recete_no') || null,
      recete_tarihi: v('recete_tarihi') || null,
      hasta_yas: v('hasta_yas') === '' ? null : Number(v('hasta_yas')),
      hasta_cinsiyet: v('hasta_cinsiyet') || null,
      tanilar: v('tanilar'),
      rapor: { var: f.elements.rapor_var.checked, bitis: v('rapor_bitis') || null, brans: v('rapor_brans') || null, tanilar: v('rapor_tanilar') },
      kagit: window.ReceteKagit.oku(f),
      kalemler: durum.kalemler.map((k) => ({ ilac_id: k.ilac_id || null, ad: k.ad, etken_madde: k.etken_madde || null, kullanim: k.kullanim || null, gunluk_doz: k.gunluk_doz ?? null }))
    };
  }

  function formDoldur(r) {
    const f = $('#rk-form');
    f.reset();
    f.elements.recete_no.value = (r && r.recete_no) || '';
    f.elements.recete_tarihi.value = (r && r.recete_tarihi) || UI.bugun();
    f.elements.hasta_yas.value = r && r.hasta_yas != null ? r.hasta_yas : '';
    f.elements.hasta_cinsiyet.value = (r && r.hasta_cinsiyet) || '';
    f.elements.tanilar.value = r ? (r.tanilar || []).join(', ') : '';
    const rp = (r && r.rapor) || {};
    f.elements.rapor_var.checked = !!rp.var;
    f.elements.rapor_bitis.value = rp.bitis || '';
    f.elements.rapor_brans.value = rp.brans || '';
    f.elements.rapor_tanilar.value = (rp.tanilar || []).join(', ');
    window.ReceteKagit.doldur(f, r && r.kagit);
    durum.kalemler = r ? (r.kalemler || []).map((k) => ({ ilac_id: k.ilac_id, ad: k.ad, etken_madde: k.etken_madde, kullanim: k.kullanim, gunluk_doz: k.gunluk_doz })) : [];
    kalemleriCiz();
    $('#rk-form-baslik').textContent = r && r.id ? `Reçete ${r.recete_no || '#' + r.id} — bilgileri düzenle` : 'Yeni reçete kontrolü';
  }

  // ---- Sonuc ----
  function sonucMetni(r) {
    const satir = [`Reçete ${r.recete_no || '#' + r.id}: ${r.sonuc ? SONUC[r.sonuc].ad : 'Bekliyor'}`];
    for (const n of r.recete_nedenleri) satir.push(`- ${n.metin}`);
    for (const k of r.kalemler) {
      const s = k.elle_sonuc || k.sonuc;
      satir.push(`${k.ad}: ${SONUC[s].ad}${k.elle_sonuc ? ' (elle)' : ''}`);
      for (const n of k.nedenler) satir.push(`  - ${n.metin}`);
    }
    satir.push('Karar desteğidir; resmi SGK kararı değildir.');
    return satir.join('\n');
  }

  function sonucCiz(r) {
    durum.secili = r;
    const el = $('#rk-sonuc');
    if (!r) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const sira = durum.liste.findIndex((x) => x.id === r.id);
    el.innerHTML = `
      <div class="toolbar" style="margin:0 0 8px;flex-wrap:wrap">
        <h3 style="margin:0;flex:1">Reçete ${esc(r.recete_no || '#' + r.id)} ${renkRozeti(r.recete_turu)} ${rozet(r.sonuc, !!r.elle_sonuc)}</h3>
        <button type="button" class="secondary" data-git="-1" ${sira <= 0 ? 'disabled' : ''} aria-label="Önceki reçete">◀ Önceki</button>
        <button type="button" class="secondary" data-git="1" ${sira < 0 || sira >= durum.liste.length - 1 ? 'disabled' : ''} aria-label="Sonraki reçete">Sonraki ▶</button>
      </div>
      ${r.elle_sonuc ? `<p class="form-ipucu">Otomatik sonuç: ${SONUC[r.oto_sonuc].ad}. Elle değiştirilen ilaçların yanında “(elle)” yazar.</p>` : ''}
      ${r.recete_nedenleri.map((n) => `<div class="etkilesim ${n.seviye === 'bilgi' ? 'hafif' : 'orta'}">${esc(n.metin)}</div>`).join('')}
      ${(r.skt_uyarilari || []).map((u) => `<div class="etkilesim ${u.gecmis ? 'yuksek' : 'orta'} rk-skt">SKT: ${esc(u.ad)} — stoktaki ${u.parti_no ? 'parti ' + esc(u.parti_no) + ', ' : ''}${esc(u.miktar)} kutunun SKT'si ${UI.tarih(u.skt)}${u.gecmis ? ' (geçmiş, verilmez)' : '; önce bu parti verilir'}.</div>`).join('')}
      ${
        r.kalemler.length
          ? `<div class="tablo-kaydir"><table><thead><tr><th>İlaç</th><th>Sonuç</th><th>Neden</th><th>Elle sonuç</th></tr></thead><tbody>
          ${r.kalemler
            .map(
              (k, i) => `<tr><td>${esc(k.ad)}${k.ilac_id ? ` <button type="button" class="secondary rk-muadil" data-muadil="${k.ilac_id}" aria-label="${esc(k.ad)} muadillerini karşılaştır">Muadiller</button>` : ''}${k.etken_madde ? `<br><small class="form-ipucu">${esc(k.etken_madde)}</small>` : ''}${k.hesaplanan_doz != null ? `<br><small class="form-ipucu">Hesaplanan günlük doz: ${k.hesaplanan_doz}</small>` : ''}</td>
              <td>${rozet(k.elle_sonuc || k.sonuc, !!k.elle_sonuc)}</td>
              <td><ul style="margin:0;padding-left:18px">${k.nedenler.map((n) => `<li>${esc(n.metin)}${n.kural_ad ? ` <small class="form-ipucu">(${esc(n.kural_ad)})</small>` : ''}</li>`).join('')}</ul>
                ${k.elle_sonuc ? `<small class="form-ipucu">Elle: ${esc(k.elle_kim || '')} ${k.elle_zaman ? UI.tarih(k.elle_zaman) : ''}</small>` : ''}</td>
              <td><select data-elle="${i}" aria-label="${esc(k.ad)} için elle sonuç">
                <option value="">Otomatik (${SONUC[k.sonuc].ad})</option>
                ${Object.entries(SONUC).map(([v, s]) => `<option value="${v}" ${k.elle_sonuc === v ? 'selected' : ''}>${s.ad}</option>`).join('')}
              </select></td></tr>`
            )
            .join('')}</tbody></table></div>`
          : '<div class="empty-state">Bu reçeteye henüz ilaç girilmedi. Yukarıdaki formdan ilaçları ekleyip "Kontrol et ve kaydet"e basın.</div>'
      }
      <div class="toolbar" style="margin:10px 0;flex-wrap:wrap">
        <label style="display:flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="rk-kendim" ${r.kendim_kontrol ? 'checked' : ''} ${r.oto_sonuc ? '' : 'disabled'} /> Kendim kontrol ettim</label>
        ${r.kendim_kontrol ? `<small class="form-ipucu">${esc(r.kontrol_eden || '')} · ${UI.tarih(r.kontrol_zamani)}</small>` : ''}
        <button type="button" class="secondary" id="rk-yeniden" ${r.oto_sonuc ? '' : 'disabled'}>Güncel kurallarla yeniden kontrol</button>
        <button type="button" class="secondary" id="rk-gorev">Bu reçeteden görev oluştur</button>
        <button type="button" class="secondary" id="rk-kopyala">Sonucu kopyala</button>
        <button type="button" class="secondary" id="rk-yazdir">Yazdır</button>
        ${durum.yazabilir ? '<button type="button" class="secondary" id="rk-sil">Sil</button>' : ''}
      </div>
      <h4 style="margin:8px 0 4px">Notlar</h4>
      ${r.notlar.length ? `<ul style="margin:0 0 8px;padding-left:18px">${r.notlar.map((n) => `<li>${esc(n.metin)} <small class="form-ipucu">— ${esc(n.yazan || 'Silinmiş kullanıcı')}, ${UI.tarih(n.zaman)}</small></li>`).join('')}</ul>` : '<p class="form-ipucu">Not yok.</p>'}
      <form id="rk-not-form" class="toolbar" style="margin:0">
        <input name="metin" maxlength="1000" placeholder="Not ekle (ör. doktor aranacak, rapor bekleniyor)" aria-label="Not" required style="flex:1" />
        <button type="submit" class="secondary">Not ekle</button>
      </form>
      <p class="form-ipucu">Kayıt: ${esc(r.olusturan || '')} · ${UI.tarih(r.olusturma)}</p>
      ${r.kalemler.length ? '<h4 style="margin:12px 0 4px">Çapraz satış</h4><div id="rk-capraz"></div>' : ''}`;
    if (r.kalemler.length) window.CaprazSatis.receteIcin(el.querySelector('#rk-capraz'), r);
    kok.querySelectorAll('#rk-liste tr[data-id]').forEach((tr) => tr.classList.toggle('fa-secili', Number(tr.dataset.id) === r.id));
  }

  async function ac(id) {
    try {
      const r = await Api.get(`/api/recete-kontrol/${id}`);
      formDoldur(r);
      sonucCiz(r);
      $('#rk-sonuc').scrollIntoView({ block: 'nearest' });
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  function yazdir(r) {
    const w = window.open('', '_blank', 'width=720,height=900');
    if (!w) return UI.toast('Açılır pencere engellendi', 'error');
    const satirlar = r.kalemler
      .map((k) => `<tr><td>${esc(k.ad)}</td><td>${SONUC[k.elle_sonuc || k.sonuc].ad}${k.elle_sonuc ? ' (elle)' : ''}</td><td>${k.nedenler.map((n) => esc(n.metin)).join('<br>')}</td></tr>`)
      .join('');
    w.document.write(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>Reçete ${esc(r.recete_no || r.id)}</title><link rel="stylesheet" href="${new URL('css/rehber-yazdir.css', location.href).href}"></head><body>
      <h1>Reçete kontrolü ${esc(r.recete_no || '#' + r.id)}</h1>
      <p><b>Sonuç: ${r.sonuc ? SONUC[r.sonuc].ad : 'Bekliyor'}</b>${r.recete_tarihi ? ' · Reçete tarihi: ' + esc(r.recete_tarihi) : ''}${r.tanilar.length ? ' · Tanılar: ' + esc(r.tanilar.join(', ')) : ''}</p>
      ${r.recete_nedenleri.map((n) => `<p>${esc(n.metin)}</p>`).join('')}
      <table border="1" cellpadding="4" cellspacing="0"><thead><tr><th>İlaç</th><th>Sonuç</th><th>Neden</th></tr></thead><tbody>${satirlar}</tbody></table>
      ${r.notlar.length ? `<h3>Notlar</h3><ul>${r.notlar.map((n) => `<li>${esc(n.metin)} — ${esc(n.yazan || '')}</li>`).join('')}</ul>` : ''}
      <p><small>Bu sonuç eczacıya yardımcı olmak içindir; resmi SGK kararı değildir. Kurallar eczacı tarafından doğrulanmalıdır.</small></p></body></html>`);
    let yazildi = false;
    const bas = () => {
      if (!yazildi) {
        yazildi = true;
        w.print();
      }
    };
    w.addEventListener('load', bas);
    setTimeout(bas, 1500);
    w.document.close();
  }

  // ---- Kurallar ----
  async function kurallariCiz() {
    const el = $('#rk-kurallar');
    let d;
    try {
      d = await Api.get('/api/recete-kontrol/kurallar');
    } catch (err) {
      el.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      return;
    }
    const y = durum.yazabilir;
    durum.kurallar = d.kurallar;
    el.innerHTML = `
      <h4 style="margin:0 0 6px">Genel kontroller</h4>
      <div class="tablo-kaydir"><table><thead><tr><th>Kontrol</th><th>Ne yapar?</th><th>Kapatırsam ne olur?</th><th>Açık</th></tr></thead><tbody>
      ${Object.entries(d.ek_kontroller)
        .map(([k, e]) => `<tr><td>${esc(e.ad)}</td><td>${esc(e.aciklama)}</td><td><small>${esc(e.kapatilinca)}</small></td>
          <td><input type="checkbox" data-ayar="${k}" ${d.ayar[k] ? 'checked' : ''} ${y ? '' : 'disabled'} aria-label="${esc(e.ad)} açık" /></td></tr>`)
        .join('')}</tbody></table></div>
      <label style="display:flex;gap:6px;align-items:center;margin:8px 0">Reçete geçerlilik süresi (iş günü):
        <input type="number" id="rk-gun" min="1" max="60" step="1" value="${d.ayar.recete_gecerlilik_is_gunu}" style="width:80px" ${y ? '' : 'disabled'} /></label>
      <h4 style="margin:12px 0 6px">İlaç kuralları</h4>
      <div class="tablo-kaydir"><table><thead><tr><th>Kural</th><th>Etken madde</th><th>Rapor / branş</th><th>Tanı</th><th>En yüksek doz</th><th>Yaş / cinsiyet</th><th>Kaynak</th><th>Açık</th>${y ? '<th></th>' : ''}</tr></thead><tbody>
      ${d.kurallar
        .map(
          (k) => `<tr${k.aktif ? '' : ' style="opacity:.6"'}><td>${esc(k.ad)}${k.aciklama ? `<br><small class="form-ipucu">${esc(k.aciklama)}</small>` : ''}</td><td>${esc(k.anahtar)}</td>
          <td>${k.rapor_gerekli ? 'Rapor gerekli' : '—'}${k.branslar ? `<br><small>${esc(k.branslar)}</small>` : ''}</td><td>${esc(k.icd || '—')}</td>
          <td>${k.max_gunluk_doz != null ? `${k.max_gunluk_doz} ${esc(k.doz_birimi || 'mg')}` : '—'}</td>
          <td>${[k.min_yas != null ? `≥${k.min_yas}` : '', k.max_yas != null ? `≤${k.max_yas}` : '', k.cinsiyet === 'K' ? 'kadın' : k.cinsiyet === 'E' ? 'erkek' : ''].filter(Boolean).join(' ') || '—'}</td>
          <td>${k.kaynak === 'baslangic' ? `<span class="badge warn">Hazır · doğrulanmadı</span>${k.duzenlendi ? ' <span class="badge muted">düzeltildi</span>' : ''}` : '<span class="badge muted">Eczacı</span>'}</td>
          <td><input type="checkbox" data-kural-ac="${k.id}" ${k.aktif ? 'checked' : ''} ${y ? '' : 'disabled'} aria-label="${esc(k.ad)} açık" /></td>
          ${y ? `<td><button type="button" class="secondary" data-kural-duzenle="${k.id}">Düzenle</button>${k.kaynak === 'eczaci' ? ` <button type="button" class="secondary" data-kural-sil="${k.id}">Sil</button>` : ''}</td>` : ''}</tr>`
        )
        .join('')}</tbody></table></div>
      ${
        y
          ? `<form id="rk-kural-form" class="form-grid" style="margin-top:10px">
          <input type="hidden" name="id" />
          <div><label for="rk-kural-ad">Kural adı</label><input id="rk-kural-ad" name="ad" maxlength="100" required /></div>
          <div><label for="rk-kural-anahtar">Etken madde(ler)</label><input id="rk-kural-anahtar" name="anahtar" maxlength="300" required placeholder="virgülle: sitagliptin, vildagliptin" /></div>
          <div><label><input type="checkbox" name="rapor_gerekli" /> Rapor gerekli</label></div>
          <div><label for="rk-kural-branslar">Raporu yazabilen branşlar</label><input id="rk-kural-branslar" name="branslar" maxlength="500" placeholder="virgülle" /></div>
          <div><label for="rk-kural-icd">ICD-10 başlangıçları</label><input id="rk-kural-icd" name="icd" maxlength="300" placeholder="ör. E11, J45" /></div>
          <div><label for="rk-kural-doz">En yüksek günlük doz</label><input id="rk-kural-doz" name="max_gunluk_doz" type="text" inputmode="decimal" data-sayi-alan="4" data-kesin min="0" step="any" /></div>
          <div><label for="rk-kural-birim">Doz birimi</label><input id="rk-kural-birim" name="doz_birimi" maxlength="20" placeholder="mg" /></div>
          <div><label for="rk-kural-min-yas">En az yaş</label><input id="rk-kural-min-yas" name="min_yas" type="number" min="0" max="130" step="1" /></div>
          <div><label for="rk-kural-max-yas">En fazla yaş</label><input id="rk-kural-max-yas" name="max_yas" type="number" min="0" max="130" step="1" /></div>
          <div><label for="rk-kural-cinsiyet">Cinsiyet</label><select id="rk-kural-cinsiyet" name="cinsiyet"><option value="">Hepsi</option><option value="K">Kadın</option><option value="E">Erkek</option></select></div>
          <div style="grid-column:1/-1"><label for="rk-kural-aciklama">Açıklama / kaynak</label><input id="rk-kural-aciklama" name="aciklama" maxlength="1000" placeholder="SUT maddesi, KÜB ya da kendi notunuz" /></div>
          <div><button type="submit" id="rk-kural-kaydet">+ Kural ekle</button> <button type="reset" class="secondary">Temizle</button></div>
        </form>`
          : '<p class="form-ipucu">Kuralları yalnızca eczacı ve yönetici değiştirebilir.</p>'
      }`;
  }

  function kuralFormDoldur(k) {
    const f = $('#rk-kural-form');
    f.elements.id.value = k.id;
    for (const a of ['ad', 'anahtar', 'branslar', 'icd', 'max_gunluk_doz', 'doz_birimi', 'min_yas', 'max_yas', 'cinsiyet', 'aciklama']) f.elements[a].value = k[a] ?? '';
    f.elements.rapor_gerekli.checked = !!k.rapor_gerekli;
    $('#rk-kural-kaydet').textContent = 'Kuralı kaydet';
    f.scrollIntoView({ block: 'nearest' });
  }

  async function olayBagla() {
    kok.addEventListener('click', UI.kilitli(async (e) => {
      if (e.target.matches('input[type=checkbox]')) return;
      const t = e.target.closest('button, tr[data-id]');
      if (!t) return;
      if (t.dataset.muadil) {
        e.stopPropagation();
        const kalem = durum.secili && durum.secili.kalemler.find((k) => String(k.ilac_id) === t.dataset.muadil);
        return muadilAc(Number(t.dataset.muadil), kalem ? kalem.ad : '').catch((err) => UI.toast(err.message, 'error'));
      }
      try {
        if (t.dataset.suz != null) {
          durum.suzgec = t.dataset.suz;
          await listeYukle();
        } else if (t.matches('tr[data-id]')) await ac(Number(t.dataset.id));
        else if (t.dataset.git) {
          const i = durum.liste.findIndex((x) => x.id === durum.secili.id) + Number(t.dataset.git);
          if (durum.liste[i]) await ac(durum.liste[i].id);
        } else if (t.dataset.kalemSil != null) {
          formOku();
          durum.kalemler.splice(Number(t.dataset.kalemSil), 1);
          kalemleriCiz();
        } else if (t.id === 'rk-ilac-ekle') {
          if (SayiAlani.engel(kok)) return;
          formOku();
          const u = window.UrunSecici.al($('#rk-ilac'));
          const ad = $('#rk-serbest').value.trim();
          if (u) durum.kalemler.push({ ilac_id: u.id, ad: u.ad, etken_madde: u.etken_madde || null });
          else if (ad) durum.kalemler.push({ ad });
          else return UI.toast('Listeden bir ilaç seçin ya da adını yazın', 'error');
          $('#rk-serbest').value = '';
          kalemleriCiz();
        } else if (t.id === 'rk-yeni') {
          formDoldur(null);
          sonucCiz(null);
          $('#rk-form').elements.recete_no.focus();
        } else if (t.id === 'rk-metin-doldur') {
          if (SayiAlani.engel(kok)) return;
          const metin = $('#rk-metin').value;
          const d = await Api.post('/api/recete-oku', { metin });
          formOku();
          const f = $('#rk-form');
          if (d.recete_no && !f.elements.recete_no.value) f.elements.recete_no.value = d.recete_no;
          if (d.tanilar.length) f.elements.tanilar.value = [...new Set([...f.elements.tanilar.value.split(/[\s,;]+/).filter(Boolean), ...d.tanilar])].join(', ');
          for (const k of d.kalemler) {
            const a = k.adaylar[0];
            durum.kalemler.push({ ilac_id: a.id || null, ad: a.ad, kullanim: k.kullanim || null });
          }
          kalemleriCiz();
          UI.toast(`${d.kalemler.length} ilaç eklendi${d.eslesmeyen.length ? `; ${d.eslesmeyen.length} satır tanınmadı` : ''}`);
        } else if (t.id === 'rk-numaralar') {
          const d = await Api.post('/api/recete-kontrol/liste', { metin: $('#rk-numara-metin').value });
          UI.toast(`${d.eklenen.length} reçete listeye eklendi${d.atlanan.length ? `, ${d.atlanan.length} zaten vardı` : ''}`);
          $('#rk-numara-metin').value = '';
          durum.suzgec = 'bekleyen';
          await listeYukle();
        } else if (t.id === 'rk-medula') {
          t.disabled = true;
          const d = await Api.post('/api/recete-kontrol/medula-doldur', {});
          const parca = [`${d.doldurulan.length} reçete dolduruldu ve kontrol edildi`];
          if (d.bulunamayan.length) parca.push(`${d.bulunamayan.length} reçete bulunamadı`);
          if (d.hatali.length) parca.push(`${d.hatali.length} reçete okunamadı`);
          UI.toast(parca.join(', ') + (d.uyari ? '. ' + d.uyari : ''), d.doldurulan.length ? 'success' : 'info');
          await listeYukle();
        } else if (t.id === 'rk-toplu') {
          t.disabled = true;
          const d = await Api.post('/api/recete-kontrol/toplu', { ids: [...durum.secimler], atla: durum.atla });
          const parca = [`${d.kontrol_edilen} reçete kontrol edildi`];
          if (d.atlanan) parca.push(`${d.atlanan} atlandı`);
          if (d.ilacsiz) parca.push(`${d.ilacsiz} reçetenin ilacı girilmemiş`);
          UI.toast(parca.join(', '));
          durum.secimler.clear();
          await listeYukle();
          if (durum.secili && Object.hasOwn(d.sonuclar, durum.secili.id)) sonucCiz(await Api.get(`/api/recete-kontrol/${durum.secili.id}`));
        } else if (t.id === 'rk-yeniden') sonucCiz(await Api.post(`/api/recete-kontrol/${durum.secili.id}/yeniden`));
        else if (t.id === 'rk-gorev') await gorevAc(durum.secili);
        else if (t.id === 'rk-kopyala') {
          await navigator.clipboard.writeText(sonucMetni(durum.secili));
          UI.toast('Sonuç panoya kopyalandı');
        } else if (t.id === 'rk-yazdir') yazdir(durum.secili);
        else if (t.id === 'rk-sil') {
          if (!(await UI.confirmSil('Bu reçete kontrol kaydı silinsin mi?'))) return;
          await Api.del(`/api/recete-kontrol/${durum.secili.id}`);
          formDoldur(null);
          sonucCiz(null);
          await listeYukle();
        } else if (t.dataset.kuralDuzenle) kuralFormDoldur(durum.kurallar.find((k) => k.id === Number(t.dataset.kuralDuzenle)));
        else if (t.dataset.kuralSil) {
          if (!(await UI.confirmSil('Bu kural silinsin mi?'))) return;
          await Api.del(`/api/recete-kontrol/kurallar/${t.dataset.kuralSil}`);
          await kurallariCiz();
        }
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    kok.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('tr[data-id]')) ac(Number(e.target.dataset.id));
    });
    kok.addEventListener('change', UI.kilitli(async (e) => {
      const t = e.target;
      if (t.classList.contains('rk-sec') || t.id === 'rk-hepsi' || t.id === 'rk-atla') {
        if (t.id === 'rk-atla') durum.atla = t.checked;
        else if (t.id === 'rk-hepsi') {
          kok.querySelectorAll('.rk-sec').forEach((c) => {
            c.checked = t.checked;
            if (t.checked) durum.secimler.add(Number(c.value));
            else durum.secimler.delete(Number(c.value));
          });
        } else if (t.checked) durum.secimler.add(Number(t.value));
        else durum.secimler.delete(Number(t.value));
        const b = $('#rk-toplu');
        if (b) b.disabled = !durum.secimler.size;
        const n = $('#rk-secim-sayi');
        if (n) n.textContent = durum.secimler.size;
        return;
      }
      try {
        if (t.dataset.elle != null) sonucCiz(await Api.put(`/api/recete-kontrol/${durum.secili.id}/sonuc`, { kalem: Number(t.dataset.elle), sonuc: t.value || null }));
        else if (t.id === 'rk-kendim') sonucCiz(await Api.post(`/api/recete-kontrol/${durum.secili.id}/kendim`, { deger: t.checked }));
        else if (t.dataset.ayar) await Api.put('/api/recete-kontrol/ayar', { [t.dataset.ayar]: t.checked });
        else if (t.id === 'rk-gun') await Api.put('/api/recete-kontrol/ayar', { recete_gecerlilik_is_gunu: Number(t.value) });
        else if (t.dataset.kuralAc) {
          await Api.put(`/api/recete-kontrol/kurallar/${t.dataset.kuralAc}`, { aktif: t.checked });
          await kurallariCiz();
        } else return;
        if (t.dataset.elle != null || t.id === 'rk-kendim') await listeYukle();
      } catch (err) {
        UI.toast(err.message, 'error');
        if (t.dataset.ayar || t.id === 'rk-gun') await kurallariCiz();
      }
    }));
    kok.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const f = e.target;
      // form.id yerine getAttribute: formda adi "id" olan alan varsa form.id o alani dondurur (kural formu hic kaydetmiyordu)
      const fid = f.getAttribute('id');
      try {
        if (fid === 'rk-form') {
          const g = formOku();
          if (!g.kalemler.length) return UI.toast('En az bir ilaç ekleyin', 'error');
          const duzenle = durum.secili && durum.secili.id;
          const r = duzenle ? await Api.put(`/api/recete-kontrol/${duzenle}`, g) : await Api.post('/api/recete-kontrol', g);
          await listeYukle();
          formDoldur(r);
          sonucCiz(r);
          UI.toast(`Sonuç: ${SONUC[r.sonuc].ad}`);
        } else if (fid === 'rk-not-form') {
          await Api.post(`/api/recete-kontrol/${durum.secili.id}/not`, { metin: f.elements.metin.value });
          sonucCiz(await Api.get(`/api/recete-kontrol/${durum.secili.id}`));
        } else if (fid === 'rk-kural-form') {
          const v = (n) => f.elements[n].value.trim();
          const sayi = (n) => (v(n) === '' ? null : Number(v(n)));
          const govde = {
            ad: v('ad'), anahtar: v('anahtar'), rapor_gerekli: f.elements.rapor_gerekli.checked, branslar: v('branslar') || null, icd: v('icd') || null,
            max_gunluk_doz: sayi('max_gunluk_doz'), doz_birimi: v('doz_birimi') || null, min_yas: sayi('min_yas'), max_yas: sayi('max_yas'),
            cinsiyet: v('cinsiyet') || null, aciklama: v('aciklama') || null
          };
          const id = f.elements.id.value;
          if (id) {
            const eski = durum.kurallar.find((k) => k.id === Number(id));
            govde.aktif = !!(eski && eski.aktif);
            await Api.put(`/api/recete-kontrol/kurallar/${id}`, govde);
          } else await Api.post('/api/recete-kontrol/kurallar', govde);
          UI.toast('Kural kaydedildi');
          await kurallariCiz();
        }
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    kok.addEventListener('reset', (e) => {
      if (e.target.getAttribute('id') === 'rk-kural-form') {
        e.target.elements.id.value = '';
        $('#rk-kural-kaydet').textContent = '+ Kural ekle';
      }
    });
    let zaman;
    kok.addEventListener('input', (e) => {
      if (e.target.id !== 'rk-ara') return;
      clearTimeout(zaman);
      zaman = setTimeout(() => {
        durum.q = e.target.value.trim();
        listeYukle();
      }, 300);
    });
  }

  // ---- Bu receteden gorev: etiket (SGK ret, Doktor aranacak...), atanan kisi ve kisa not secilir ----
  async function gorevAc(r) {
    const [etiketler, ekip] = await Promise.all([Api.get('/api/gorevler/etiketler'), Api.get('/api/gorevler/ekip')]);
    const m = UI.openModal(`
      <h3>Reçete ${esc(r.recete_no || '#' + r.id)} için görev</h3>
      <p class="form-ipucu">Başlık ve açıklamaya sorunlu ilaçlar ve nedenleri yazılır.</p>
      <form id="rk-gorev-form">
        <div><label>Etiketler</label><div style="display:flex;gap:10px;flex-wrap:wrap">
          ${Object.entries(etiketler).map(([k, ad]) => `<label style="display:flex;gap:4px;align-items:center;margin:0"><input type="checkbox" name="etiket" value="${k}" style="width:auto" /> ${esc(ad)}</label>`).join('')}
        </div></div>
        <div class="form-grid">
          <div><label for="rk-gorev-atanan">Atanan kişi</label><select id="rk-gorev-atanan" name="atanan"><option value="">- Atanmadı -</option>${ekip.map((u) => `<option value="${u.id}">${esc(u.ad_soyad)}</option>`).join('')}</select></div>
          <div><label for="rk-gorev-oncelik">Öncelik</label><select id="rk-gorev-oncelik" name="oncelik"><option value="">Otomatik</option><option value="dusuk">Düşük</option><option value="orta">Orta</option><option value="yuksek">Yüksek</option></select></div>
        </div>
        <div><label for="rk-gorev-not">Not (isteğe bağlı)</label><input id="rk-gorev-not" name="not" maxlength="500" placeholder="ör. Hasta öğleden sonra gelecek" /></div>
        <div class="modal-actions"><button type="button" class="secondary" data-kapat>Vazgeç</button><button type="submit">Görevi oluştur</button></div>
      </form>`);
    m.querySelector('[data-kapat]').addEventListener('click', () => UI.closeModal(m));
    m.querySelector('#rk-gorev-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        await Api.post(`/api/recete-kontrol/${r.id}/gorev`, {
          etiketler: [...f.querySelectorAll('[name=etiket]:checked')].map((c) => c.value),
          atanan_kullanici_id: f.elements.atanan.value ? Number(f.elements.atanan.value) : null,
          oncelik: f.elements.oncelik.value || null,
          not: f.elements.not.value.trim() || null
        });
        UI.closeModal(m);
        UI.toast('Görev oluşturuldu (Görevler sayfasında)', 'success');
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  // ---- Basvuru: Medula uyarilari ve "hangi brans hangi raporu yazar" (dogrulanmamis, duzenlenebilir) ----
  async function basvuruCiz() {
    const el = $('#rk-basvuru');
    const cizimDurumu = durum;
    const istek = ++durum.bvIstek;
    const d = await Api.get(`/api/recete-kontrol/basvuru?tur=${durum.bvTur}&q=${encodeURIComponent(durum.bvQ)}`);
    if (durum !== cizimDurumu || istek !== durum.bvIstek || !el.isConnected) return;
    durum.bvKayitlar = d.kayitlar;
    const y = durum.yazabilir;
    const kayit = (k) => `<div style="padding:10px 0;border-bottom:1px solid var(--border)">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          ${k.dogrulandi ? '<span class="badge ok">Doğrulandı</span>' : '<span class="badge warn">Doğrulanmadı</span>'}
          ${k.kod ? `<span class="badge muted">${esc(k.kod)}</span>` : ''}
          <b style="flex:1;min-width:180px">${esc(k.baslik)}</b>
          ${y ? `<button type="button" class="secondary" data-bv-duzenle="${k.id}">Düzenle</button>` : ''}
          ${y && k.kaynak === 'eczaci' ? `<button type="button" class="secondary" data-bv-sil="${k.id}">Sil</button>` : ''}
        </div>
        ${k.metin ? `<div style="margin-top:4px">${esc(k.metin)}</div>` : ''}
        <small class="form-ipucu">${k.kaynak === 'baslangic' ? 'Hazır gelen kayıt' : 'Eczanenin eklediği kayıt'}${k.guncelleyen ? ` · son düzenleyen: ${esc(k.guncelleyen)} (${UI.tarih(k.guncelleme)})` : ''}</small>
      </div>`;
    if (!el.querySelector('#rk-bv-ara')) el.innerHTML = `
      <p class="form-ipucu" style="margin-top:0">Bu sayfalar genel bilgiden yazıldı; <b>resmi SGK metni değildir</b>. Medula'da gördüğünüz kodu ve mesajı yazıp, kontrol ettiğiniz kaydı "Doğruladım" diye işaretleyin.</p>
      <div class="toolbar" style="margin:0 0 8px;flex-wrap:wrap">
        ${Object.entries(d.turler)
          .map(([tur, ad]) => `<button type="button" class="secondary" data-bv-tur="${esc(tur)}">${esc(ad)}</button>`)
          .join('')}
        <input type="search" id="rk-bv-ara" placeholder="Ara (ör. rapor, doz, kardiyoloji)" aria-label="Başvuruda ara" maxlength="50" style="flex:1;min-width:160px" />
      </div>
      <div id="rk-bv-liste"></div><div id="rk-bv-form-yeri"></div>`;
    el.querySelectorAll('[data-bv-tur]').forEach((dugme) => {
      const secili = dugme.dataset.bvTur === durum.bvTur;
      dugme.setAttribute('aria-pressed', String(secili));
      dugme.style.outline = secili ? '2px solid var(--primary)' : '';
    });
    el.querySelector('#rk-bv-liste').innerHTML = d.kayitlar.map(kayit).join('') || '<div class="empty-state">Bu aramaya uyan kayıt yok.</div>';
    const formYeri = el.querySelector('#rk-bv-form-yeri');
    if (y && formYeri.dataset.tur !== durum.bvTur) {
      formYeri.dataset.tur = durum.bvTur;
      formYeri.innerHTML = `<form id="rk-bv-form" class="form-grid" style="margin-top:12px">
          <input type="hidden" name="id" />
          <div><label for="rk-bv-kod">Kod (isteğe bağlı)</label><input id="rk-bv-kod" name="kod" maxlength="30" placeholder="${durum.bvTur === 'medula_uyari' ? "Medula'daki uyarı kodu" : 'ör. SUT maddesi'}" /></div>
          <div style="grid-column:span 2"><label for="rk-bv-baslik">Başlık</label><input id="rk-bv-baslik" name="baslik" maxlength="200" required placeholder="${durum.bvTur === 'medula_uyari' ? 'Medula mesajı' : 'İlaç ya da ilaç grubu'}" /></div>
          <div style="grid-column:1/-1"><label for="rk-bv-metin">${durum.bvTur === 'medula_uyari' ? 'Ne kontrol edilir' : 'Raporu yazabilen branşlar ve koşullar'}</label><textarea id="rk-bv-metin" name="metin" rows="3" maxlength="2000"></textarea></div>
          <div><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="dogrulandi" style="width:auto" /> Doğruladım (resmi metinle karşılaştırdım)</label></div>
          <div><button type="submit" id="rk-bv-kaydet">+ Kayıt ekle</button> <button type="reset" class="secondary">Temizle</button></div>
        </form>`;
    }
  }

  function basvuruBagla() {
    const kart = $('#rk-basvuru-kart');
    const sayfaDurumu = durum;
    kart.addEventListener('toggle', () => {
      if (kart.open && !durum.bvYuklendi) {
        durum.bvYuklendi = true;
        basvuruCiz().catch((err) => UI.toast(err.message, 'error'));
      }
    });
    kart.addEventListener('click', UI.kilitli(async (e) => {
      const t = e.target.closest('button');
      if (!t) return;
      try {
        if (t.dataset.bvTur) {
          durum.bvTur = t.dataset.bvTur;
          await basvuruCiz();
        } else if (t.dataset.bvDuzenle) {
          const k = durum.bvKayitlar.find((x) => x.id === Number(t.dataset.bvDuzenle));
          const f = $('#rk-bv-form');
          if (!k || !f) return;
          f.elements.id.value = k.id;
          f.elements.kod.value = k.kod || '';
          f.elements.baslik.value = k.baslik;
          f.elements.metin.value = k.metin || '';
          f.elements.dogrulandi.checked = !!k.dogrulandi;
          $('#rk-bv-kaydet').textContent = 'Değişikliği kaydet';
          f.elements.baslik.focus();
        } else if (t.dataset.bvSil) {
          if (!(await UI.confirmSil('Bu kayıt silinsin mi?'))) return;
          await Api.del(`/api/recete-kontrol/basvuru/${t.dataset.bvSil}`);
          await basvuruCiz();
        }
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    kart.addEventListener('submit', UI.kilitli(async (e) => {
      if (e.target.getAttribute('id') !== 'rk-bv-form') return;
      e.preventDefault();
      e.stopPropagation();
      const f = e.target;
      const govde = { tur: f.parentElement.dataset.tur, kod: f.elements.kod.value.trim() || null, baslik: f.elements.baslik.value.trim(), metin: f.elements.metin.value.trim() || null, dogrulandi: f.elements.dogrulandi.checked };
      try {
        if (f.elements.id.value) await Api.put(`/api/recete-kontrol/basvuru/${f.elements.id.value}`, govde);
        else await Api.post('/api/recete-kontrol/basvuru', govde);
        f.reset();
        UI.toast('Kayıt kaydedildi', 'success');
        await basvuruCiz();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    kart.addEventListener('reset', (e) => {
      if (e.target.getAttribute('id') !== 'rk-bv-form') return;
      e.target.elements.id.value = '';
      e.target.querySelector('#rk-bv-kaydet').textContent = '+ Kayıt ekle';
    });
    let zaman;
    kart.addEventListener('input', (e) => {
      if (e.target.id !== 'rk-bv-ara') return;
      durum.bvQ = e.target.value.trim();
      durum.bvIstek++;
      clearTimeout(zaman);
      zaman = setTimeout(() => {
        if (durum === sayfaDurumu && kart.isConnected) basvuruCiz().catch((err) => UI.toast(err.message, 'error'));
      }, 300);
    });
  }

  const view = {
    async render(container, ctx) {
      kok = container;
      durum = { suzgec: '', q: '', liste: [], secili: null, kalemler: [], yazabilir: ctx.user.rol === 'admin' || ctx.user.rol === 'eczaci', kurallar: [], secimler: new Set(), atla: true, bvTur: 'medula_uyari', bvQ: '', bvKayitlar: [], bvYuklendi: false, bvIstek: 0 };
      container.innerHTML = `
        <div class="card" style="border-left:4px solid var(--warning)">
          <p style="margin:0;font-size:13px">Reçete kontrolü <b>karar desteğidir, resmi SGK kararı değildir</b>. Hazır gelen kurallar genel bilgiden yazılmıştır ve
          <b>doğrulanmamıştır</b>; kullanmadan önce güncel SUT metni ve kısa ürün bilgisiyle karşılaştırıp düzeltin. Canlı Medula bağlantısı burada denenmemiştir.</p>
        </div>
        <div id="rk-sayaclar" class="kpi-satir" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:6px"></div>
        <div id="rk-kisiler" style="margin-bottom:10px"></div>
        <div class="card">
          <div class="toolbar" style="margin:0 0 10px;flex-wrap:wrap">
            <h3 style="margin:0;flex:1">Reçeteler</h3>
            <input type="search" id="rk-ara" placeholder="Reçete no ya da ilaç ara" aria-label="Reçete ara" maxlength="50" />
            <button type="button" id="rk-yeni">+ Yeni reçete</button>
          </div>
          <details style="margin-bottom:10px"><summary>Reçete numaralarını yapıştırarak iş listesi oluştur</summary>
            <textarea id="rk-numara-metin" rows="3" maxlength="20000" style="width:100%;margin-top:6px" aria-label="Reçete numaraları" placeholder="WhatsApp ya da Excel'den kopyaladığınız reçete numaraları (6-8 harf ve rakam)"></textarea>
            <button type="button" class="secondary" id="rk-numaralar">Listeye ekle</button>
          </details>
          <div id="rk-liste"></div>
        </div>
        <div class="card">
          <h3 id="rk-form-baslik" style="margin-top:0">Yeni reçete kontrolü</h3>
          <details style="margin-bottom:10px"><summary>Reçete metninden doldur (yapıştır ya da Reçete Oku'dan kopyala)</summary>
            <textarea id="rk-metin" rows="4" maxlength="20000" style="width:100%;margin-top:6px" aria-label="Reçete metni"></textarea>
            <button type="button" class="secondary" id="rk-metin-doldur">İlaçları ve tanıları al</button>
          </details>
          <form id="rk-form">
            <div class="form-grid">
              <div><label for="rk-recete-no">Reçete no</label><input id="rk-recete-no" name="recete_no" maxlength="20" /></div>
              <div><label for="rk-recete-tarihi">Reçete tarihi</label><input id="rk-recete-tarihi" name="recete_tarihi" type="date" /></div>
              <div><label for="rk-hasta-yas">Hasta yaşı</label><input id="rk-hasta-yas" name="hasta_yas" type="number" min="0" max="130" step="1" /></div>
              <div><label for="rk-hasta-cinsiyet">Cinsiyet</label><select id="rk-hasta-cinsiyet" name="hasta_cinsiyet"><option value="">Belirtilmedi</option><option value="K">Kadın</option><option value="E">Erkek</option></select></div>
              <div style="grid-column:1/-1"><label for="rk-tanilar">Reçete tanıları (ICD-10)</label><input id="rk-tanilar" name="tanilar" maxlength="200" placeholder="ör. I10, E11.9" /></div>
              <div><label><input type="checkbox" name="rapor_var" /> Raporlu</label></div>
              <div><label for="rk-rapor-bitis">Rapor bitiş tarihi</label><input id="rk-rapor-bitis" name="rapor_bitis" type="date" /></div>
              <div><label for="rk-rapor-brans">Raporu yazan branş</label><input id="rk-rapor-brans" name="rapor_brans" maxlength="100" placeholder="ör. Kardiyoloji" /></div>
              <div><label for="rk-rapor-tanilar">Rapor tanıları</label><input id="rk-rapor-tanilar" name="rapor_tanilar" maxlength="200" placeholder="ör. E11" /></div>
            </div>
            ${window.ReceteYardim.araHtml()}
            ${window.ReceteKagit.html()}
            <h4 style="margin:12px 0 6px">İlaçlar</h4>
            <div id="rk-kalemler"></div>
            <div class="toolbar" style="margin:6px 0 12px;flex-wrap:wrap">
              ${window.UrunSecici.html({ id: 'rk-ilac', gerekli: false })}
              <input id="rk-serbest" maxlength="200" placeholder="ya da ilaç adını yazın" aria-label="İlaç adı" />
              <button type="button" class="secondary" id="rk-ilac-ekle">İlaç ekle</button>
            </div>
            <button type="submit">Kontrol et ve kaydet</button>
          </form>
        </div>
        <div class="card" id="rk-sonuc" hidden></div>
        <details class="card"><summary><b>Kurallar ve genel kontroller</b></summary><div id="rk-kurallar" style="margin-top:10px"></div></details>
        <details class="card" id="rk-cs-form-kart"><summary><b>Reçetesiz müşteri için öneri</b></summary><div id="rk-cs-form" style="margin-top:10px"></div></details>
        <details class="card" id="rk-cs-kural-kart"><summary><b>Çapraz satış kuralları</b></summary><div id="rk-cs-kurallar" style="margin-top:10px"></div></details>
        <details class="card" id="rk-basvuru-kart"><summary><b>Başvuru: Medula uyarıları ve hangi branş hangi raporu yazar</b></summary><div id="rk-basvuru" style="margin-top:10px"></div></details>
        ${window.ReceteYardim.kartlarHtml()}`;
      window.UrunSecici.kur(container);
      window.ReceteKagit.bagla($('#rk-form'));
      window.ReceteYardim.araBagla($('#rk-form'));
      window.ReceteYardim.kartlarBagla(container, durum.yazabilir);
      formDoldur(null);
      await olayBagla();
      basvuruBagla();
      // Capraz satis kartlari acilinca yuklenir
      const csForm = $('#rk-cs-form-kart');
      csForm.addEventListener('toggle', () => {
        if (csForm.open && !csForm.dataset.yuklendi) {
          csForm.dataset.yuklendi = '1';
          window.CaprazSatis.formCiz($('#rk-cs-form')).catch((err) => UI.toast(err.message, 'error'));
        }
      });
      const csKural = $('#rk-cs-kural-kart');
      window.CaprazSatis.kurallarBagla($('#rk-cs-kurallar'), durum.yazabilir);
      csKural.addEventListener('toggle', () => {
        if (csKural.open && !csKural.dataset.yuklendi) {
          csKural.dataset.yuklendi = '1';
          window.CaprazSatis.kurallarCiz($('#rk-cs-kurallar'), durum.yazabilir).catch((err) => UI.toast(err.message, 'error'));
        }
      });
      await Promise.all([listeYukle(), kurallariCiz()]);
    }
  };

  Views.receteKontrol = view;
})();
