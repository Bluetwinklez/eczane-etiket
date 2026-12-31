/* global SayfaIsleri */
(function () {
  let sepet = [];
  let sepetCiziliyor = false;
  let sepetKarekod = []; // okutulan karekodlar: { kod, ilac_id }
  let seciliSatirIdx = 0;
  let sonAramaSonuclari = [];
  // Kisayol dinleyicisi sayfa omruna baglanir; modul duzeyinde kapanis tutulmaz (son POS ekranini bellekte tutardi).
  const kisayolKaldiricilari = new WeakMap();
  let onizlemeSayaci = 0;
  let etkilesimSayaci = 0;
  let sonEtkilesim = null;
  let aktifKampanyalar = [];
  const tamBarkodDeseni = /^(?:\d{8}|\d{12,14})$/;
  let yonetimYetkisi = false;

  // Stokta olmayan ya da bulunamayan ürün için kasadan tek tıkla yapılacaklar. Odağı almaz; art arda okutma sürer.
  function urunEylemi({ mesaj, ad, ilacId = null, barkod = null }) {
    const kutu = document.getElementById('pos-eylem');
    if (!kutu) return;
    const dugme = (eylem, etiket) => `<button type="button" class="satis-dugme satis-dugme--ikincil satis-dugme--kucuk" data-eylem="${eylem}">${etiket}</button>`;
    kutu.innerHTML = `<span>${UI.esc(mesaj)}</span>${barkod && yonetimYetkisi ? dugme('yeni', WebDil.t('Yeni ürün ekle')) : ''}${dugme('eksik', WebDil.t('Eksik defterine ekle'))}`;
    kutu.urun = { ad, ilacId, barkod };
    kutu.hidden = false;
  }

  // Fatura maliyetindeki gibi ondalık metni ölçekle, ardından kuruşa yuvarla.
  function paraOlcekle(deger, basamak = 2) {
    const metin = String(deger).trim();
    const eslesme = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(metin);
    if (metin.length > 80 || !eslesme || !(eslesme[2] || eslesme[3])) return 0n;
    const [, isaret, tam, kesir = '', us = '0'] = eslesme;
    if (Math.abs(Number(us)) > 100) return 0n;
    const katsayi = BigInt(tam + kesir);
    const kayma = Number(us) + basamak - kesir.length;
    const bolen = kayma < 0 ? 10n ** BigInt(-kayma) : 1n;
    const sonuc = kayma >= 0 ? katsayi * 10n ** BigInt(kayma) : (katsayi + bolen / 2n) / bolen;
    return isaret === '-' ? -sonuc : sonuc;
  }

  const kurusTl = (kurus) => UI.tl(Number(kurus) / 100);

  function enterIsaretle(zaman) {
    performance.clearMarks('pos-enter');
    performance.clearMarks('pos-sepet-mutasyonu');
    performance.clearMeasures('pos-enter-sepet');
    performance.mark('pos-enter', { startTime: zaman });
  }

  function sepetAraToplam() {
    return sepet.reduce((sum, k) => sum + k.adet * k.satis_fiyati, 0);
  }

  function indirimDurumuOku() {
    const el = document.getElementById('pos-indirim');
    if (!el) return { yuzde: 0, limit: 100, asim: false };
    const limit = el.max === '' ? 100 : Number(el.max);
    const ham = el.value === '' ? 0 : Number(el.value);
    const asim = Number.isFinite(ham) && ham > limit;
    const yuzde = Number.isFinite(ham) ? Math.min(100, Math.max(0, ham)) : 0;
    return { yuzde, limit, asim };
  }

  function indirimYuzdesiOku() {
    return indirimDurumuOku().yuzde;
  }

  function indirimDurumunuGuncelle() {
    const el = document.getElementById('pos-indirim');
    const uyari = document.getElementById('pos-indirim-uyari');
    if (!el) return { yuzde: 0, limit: 100, asim: false };
    const durum = indirimDurumuOku();
    const hatali = durum.asim || SayiAlani.hatali(el);
    el.classList.toggle('indirim-hatali', hatali);
    el.setAttribute('aria-invalid', hatali ? 'true' : 'false');
    if (uyari) {
      uyari.hidden = !durum.asim;
      uyari.textContent = durum.asim ? `Bu rol için en çok %${durum.limit} indirim` : '';
    }
    return durum;
  }

  function seciliSatirGuncelle() {
    const ozet = document.getElementById('pos-secili-satir');
    if (ozet) ozet.textContent = sepet.length ? `${WebDil.t('Seçili satır')}: #${seciliSatirIdx + 1}` : '';
    const tbody = document.getElementById('sepet-liste');
    if (!tbody) return;
    tbody.querySelectorAll('tr.cart-item').forEach((tr) => {
      tr.classList.toggle('secili', Number(tr.dataset.idx) === seciliSatirIdx);
    });
  }

  // Urun basina okutulan karekod sayisi sepetteki adedi gecemez: adet azalinca (eksi dugmesi, yazilan adet,
  // geri alinan bekleyen sepet) en son okutulan seri listeden cikar ve kasiyere soylenir.
  function karekodlariAdedeKirp() {
    const izin = new Map();
    for (const s of sepet) izin.set(s.ilac_id, (izin.get(s.ilac_id) || 0) + (Number(s.adet) || 0));
    const sayac = new Map();
    const cikarilan = [];
    sepetKarekod = sepetKarekod.filter((k) => {
      const n = (sayac.get(k.ilac_id) || 0) + 1;
      sayac.set(k.ilac_id, n);
      if (n <= (izin.get(k.ilac_id) || 0)) return true;
      cikarilan.push(k);
      return false;
    });
    for (const k of cikarilan.slice().reverse()) {
      const ad = sepet.find((s) => s.ilac_id === k.ilac_id)?.ad || 'Ürün';
      UI.toast(`${ad}: adet azaldığı için son okutulan karekod${k.seri_no ? ` (seri ${k.seri_no})` : ''} çıkarıldı`, 'warning');
    }
    return cikarilan.length;
  }

  function karekodRozetiniGuncelle() {
    const rozet = document.getElementById('pos-karekod-rozet');
    if (!rozet) return;
    const gecerli = sepetKarekod.filter((k) => sepet.some((s) => s.ilac_id === k.ilac_id));
    rozet.hidden = gecerli.length === 0;
    if (gecerli.length > 0) {
      rozet.textContent = `${gecerli.length} ${WebDil.t('Karekod Okutuldu')}`;
    }
  }

  // kirpmadan: adet kutusuna yazılırken ara değerler (12 -> 1 -> 13) okutulan seriyi silmesin; kırpma değer kesinleşince yapılır
  function sepetiCiz({ kirpmadan = false } = {}) {
    if (!kirpmadan) karekodlariAdedeKirp();
    const liste = document.getElementById('sepet-liste');
    if (!sepet.length) seciliSatirIdx = 0;
    else if (seciliSatirIdx >= sepet.length) seciliSatirIdx = sepet.length - 1;
    else if (seciliSatirIdx < 0) seciliSatirIdx = 0;

    const toplamKutu = sepet.reduce((sum, k) => sum + (Number(k.adet) || 0), 0);
    const sepetOzet = document.getElementById('pos-sepet-ozet');
    if (sepetOzet) {
      sepetOzet.textContent = `(${sepet.length} ${WebDil.t('kalem')} · ${toplamKutu} ${WebDil.t('kutu')})`;
    }

    sepetCiziliyor = true; // innerHTML yenilenirken tarayıcının eski alana gönderdiği change/focusout olayları yok sayılır
    liste.innerHTML = sepet.length
      ? sepet
          .map((k, idx) => {
            const karekodSayi = sepetKarekod.filter((x) => x.ilac_id === k.ilac_id).length;
            const satirTutar = Math.round(k.adet * k.satis_fiyati * 100) / 100;
            const receteEtiket = k.recete_turu && UI.RECETE_TURLERI?.[k.recete_turu]
              ? `<span class="satis-rozet satis-rozet--uyari">${UI.esc(UI.RECETE_TURLERI[k.recete_turu])}</span>`
              : '';
            return `
        <tr class="cart-item${idx === seciliSatirIdx ? ' secili' : ''}" data-idx="${UI.esc(idx)}">
          <td class="orta sayisal">${UI.esc(idx + 1)}</td>
          <td>
            <div class="name">
              <span class="urun-ad">${UI.esc(k.ad)}</span>
              <span class="urun-alt">
                ${k.barkod ? `<span class="sayisal">${UI.esc(k.barkod)}</span>` : ''}
                ${k.raf_konumu ? `<span class="raf-etiket">${UI.esc(k.raf_konumu)}</span>` : ''}
                ${karekodSayi > 0 ? `<span class="satis-rozet satis-rozet--basari">${WebDil.t('İTS Okutuldu')}${karekodSayi > 1 ? ` ×${UI.esc(karekodSayi)}` : ''}</span>` : ''}
                ${receteEtiket}
                ${k.urun_tipi && k.urun_tipi !== 'ilac' ? `<span class="satis-rozet satis-rozet--mor">${UI.esc(k.urun_tipi)}</span>` : ''}
                <span class="kampanya-etiketi" data-ilac="${UI.esc(k.ilac_id)}"></span>
              </span>
              ${['ilac', 'takviye'].includes(k.urun_tipi || 'ilac') ? `<input class="sepet-kullanim" data-idx="${UI.esc(idx)}" placeholder="${WebDil.t('Kullanım (örn. Günde 2x1 tok)')}" value="${UI.esc(k.kullanim || '')}" aria-label="${WebDil.t('Kullanım')} · ${UI.esc(k.ad)}" />` : ''}
            </div>
          </td>
          <td class="orta">
            <div class="adet-kontrol">
              <button type="button" class="adet-btn" data-action="azalt" data-idx="${UI.esc(idx)}" aria-label="${WebDil.t('Azalt')} · ${UI.esc(k.ad)}">−</button>
              <input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" max="${UI.esc(k.mevcutStok)}" value="${UI.esc(k.adet)}" data-idx="${UI.esc(idx)}" class="sepet-adet" aria-label="${WebDil.t('Adet')} · ${UI.esc(k.ad)}" />
              <button type="button" class="adet-btn" data-action="artir" data-idx="${UI.esc(idx)}" aria-label="${WebDil.t('Artır')} · ${UI.esc(k.ad)}">+</button>
            </div>
          </td>
          <td class="sayi">${UI.esc(UI.tl(k.satis_fiyati))}</td>
          <td class="sayi tutar-guclu">${UI.esc(UI.tl(satirTutar))}</td>
          <td class="orta">
            <div class="satir-eylem">
              <button type="button" class="ikon-kucuk" data-action="muadil" data-idx="${UI.esc(idx)}" title="${WebDil.t('Aynı etken madde yazılı ürünler (F7)')}" aria-label="${WebDil.t('Aynı etken madde')} · ${UI.esc(k.ad)}">⇄</button>
              <button type="button" class="ikon-kucuk ikon-kucuk--sil" data-action="cikar" data-idx="${UI.esc(idx)}" title="${WebDil.t('Satırı sil')}" aria-label="${WebDil.t('Sil')} · ${UI.esc(k.ad)}">×</button>
            </div>
          </td>
        </tr>`;
          })
          .join('')
      : `<tr><td colspan="6" class="empty-state">${WebDil.t('Sepet boş')}</td></tr>`;
    sepetCiziliyor = false;
    if (onayliSepet !== sepetImzasi()) onayliSepet = null;

    seciliSatirGuncelle();
    karekodRozetiniGuncelle();

    const araToplam = sepetAraToplam();
    const { yuzde } = indirimDurumunuGuncelle();
    const indirimTutari = Math.round(araToplam * (yuzde / 100) * 100) / 100;
    toplamlariYaz({ ara_toplam: araToplam, kampanya_indirimi: 0, indirim_tutari: indirimTutari, toplam_tutar: araToplam - indirimTutari });
    recetePaneliniGuncelle();
    onizlemeGuncelle();
    etkilesimKontrolEt();
    oneriGuncelle();
  }

  // Urun rehberinden kasa kartlari: satistan once hastaya sorulacaklar ve birlikte onerilebilecek stoktaki urunler
  let oneriSayaci = 0;
  let oneriIste;
  function oneriGuncelle() {
    const panel = document.getElementById('pos-oneriler');
    if (!panel) return;
    // Adet değişince ürünler aynı kalır: aynı liste yeniden sorulmaz
    const anahtar = sepet.map((k) => k.ilac_id).join();
    if (panel.anahtar === anahtar) return;
    panel.anahtar = anahtar;
    oneriSayaci += 1;
    if (!sepet.length) panel.innerHTML = '';
    else (oneriIste ??= UI.seyrek(oneriYukle, 3000))();
  }
  async function oneriYukle() {
    const panel = document.getElementById('pos-oneriler');
    if (!panel || !sepet.length) return;
    const sayac = oneriSayaci;
    let liste;
    let skt;
    try {
      [liste, skt] = await Promise.all([
        Api.post('/api/urun-rehberi/sepet', { ilac_ids: sepet.map((k) => k.ilac_id) }),
        Api.post('/api/oneriler/sepet', { ilac_ids: sepet.map((k) => k.ilac_id) }).catch(() => [])
      ]);
    } catch {
      if (sayac === oneriSayaci) panel.anahtar = null;
      return;
    }
    if (sayac !== oneriSayaci) return;
    liste = liste.filter((u) => u.hastaya_sorun.length || u.oneriler.length || u.ne_zaman);
    if (!liste.length && !skt.length) {
      panel.innerHTML = '';
      return;
    }
    const acik = panel.dataset.kapali !== '1';
    panel.innerHTML = `<details class="pos-oneri" ${acik ? 'open' : ''}><summary>${WebDil.t("Satış önerileri")} <span class="badge muted">${UI.esc(liste.length + skt.length)}</span></summary>
      ${window.EczamSktKart ? window.EczamSktKart(skt) : ''}
      ${liste
        .map(
          (u) => `<div class="pos-oneri-urun"><b>${UI.esc(u.ad)}</b>
            ${u.ne_zaman ? `<div class="form-ipucu">${UI.esc(u.ne_zaman)}</div>` : ''}
            ${u.hastaya_sorun.length ? `<div class="pos-oneri-baslik">${WebDil.t("Hastaya sorun")}</div><ul>${u.hastaya_sorun.map((x) => `<li>${UI.esc(x)}</li>`).join('')}</ul>` : ''}
            ${
              u.oneriler.length
                ? `<div class="pos-oneri-baslik">${WebDil.t("Birlikte önerin")}</div><div class="pos-oneri-cipler">${u.oneriler
                    .map((o) => o.urunler.map((x) => `<button type="button" class="secondary" data-oneri-ekle="${UI.esc(x.id)}" title="${UI.esc(o.neden || o.urun)}">+ ${UI.esc(x.ad)} <small>${UI.esc(UI.tl(x.satis_fiyati))}</small></button>`).join(''))
                    .join('')}</div>`
                : ''
            }</div>`
        )
        .join('')}</details>`;
    panel.querySelector('details').addEventListener('toggle', (e) => (panel.dataset.kapali = e.target.open ? '' : '1'));
    panel.querySelectorAll('[data-karsilastir]').forEach((b) =>
      b.addEventListener('click', () => window.EczamKarsilastir(b.dataset.yerine, b.dataset.karsilastir, (alt, degistir) => {
        const eskiId = Number(b.dataset.yerine);
        const eski = sepet.find((x) => x.ilac_id === eskiId);
        const adet = (eski?.adet || 0) + (sepet.find((x) => x.ilac_id === alt.id)?.adet || 0);
        if (degistir && !eski) return;
        // Kısmen değiştirilmez: kutu yetmiyorsa sepet olduğu gibi kalır
        if (degistir && adet > alt.satilabilir) return UI.toast(WebDil.t('{ad}: satılabilir {n} kutu var. Sepet değiştirilmedi.', { ad: alt.ad, n: alt.satilabilir }), 'error');
        const okutulmus = sepetKarekod.some((x) => x.ilac_id === eskiId);
        // Diğer ürün eklenemediyse (stok ya da fiyat yok) sepetteki ürün çıkmaz
        if (!sepeteEkle(alt)) return;
        const k = sepet.find((x) => x.ilac_id === alt.id);
        k.oneri = true;
        if (!degistir) return;
        k.adet = adet;
        sepet = sepet.filter((x) => x.ilac_id !== eskiId);
        sepetKarekod = sepetKarekod.filter((x) => x.ilac_id !== eskiId);
        seciliSatirIdx = sepet.indexOf(k);
        sepetiCiz();
        if (okutulmus) UI.toast(WebDil.t('Eski ürünün okutulan kutuları sepetten çıktı. Yeni kutuları okutun.'), 'warning');
      }).catch((err) => UI.toast(err.message, 'error')))
    );
    panel.querySelectorAll('[data-oneri-ekle]').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          const ilac = await Api.get(`/api/ilaclar/${b.dataset.oneriEkle}`);
          sepeteEkle(ilac);
          const k = sepet.find((x) => x.ilac_id === ilac.id);
          if (k) k.oneri = true;
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      })
    );
  }

  // Satis sonrasi kullanim notunu hastaya WhatsApp'tan gonder (numara yoksa elle girilir / kopyalanir)
  async function hastaNotuGonder(satisId) {
    let not;
    try {
      not = await Api.get(`/api/urun-rehberi/hasta-notu/${satisId}`);
    } catch (err) {
      return UI.toast(err.message, 'error');
    }
    const m = UI.openModal(`
      <h3 class="modal-genis">${WebDil.t("Hastaya kullanım notu")}</h3>
      <div class="form-grid"><div><label>${WebDil.t("Telefon")}</label><input id="hn-tel" type="tel" value="${UI.esc(not.telefon || '')}" placeholder="05xx xxx xx xx" /></div></div>
      <label style="margin-top:8px">${WebDil.t("Mesaj")}</label><textarea id="hn-metin" rows="12">${UI.esc(not.metin)}</textarea>
      <div class="modal-actions"><button class="secondary" data-action="kapat">${WebDil.t("Kapat")}</button><button class="secondary" id="hn-kopya">${WebDil.t("Kopyala")}</button><button id="hn-wa">${WebDil.t("WhatsApp'ta aç")}</button></div>`);
    m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
    m.querySelector('#hn-kopya').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(m.querySelector('#hn-metin').value);
        UI.toast(WebDil.t("Kopyalandı"), 'success');
      } catch {
        UI.toast(WebDil.t("Kopyalanamadı"), 'error');
      }
    });
    m.querySelector('#hn-wa').addEventListener('click', () => {
      const link = window.EczamWA && EczamWA.link(m.querySelector('#hn-tel').value, m.querySelector('#hn-metin').value);
      if (!link) return UI.toast(WebDil.t("Geçerli bir telefon numarası girin"), 'error');
      window.open(link, '_blank', 'noopener');
      UI.closeModal(m);
    });
  }

  const SEVIYE_ETIKETI = { ciddi: 'Ciddi', orta: 'Orta', hafif: 'Hafif' };

  // Sepetteki urunler (ve secili musterinin son 90 gunluk alimlari) arasindaki etkilesimler
  let etkilesimIste;
  function etkilesimKontrolEt() {
    const panel = document.getElementById('pos-etkilesim');
    if (!panel) return;
    const anahtar = `${document.getElementById('pos-musteri')?.value || ''}:${sepet.map((k) => k.ilac_id).join()}`;
    if (sepet.length && panel.anahtar === anahtar) return;
    panel.anahtar = anahtar;
    etkilesimSayaci += 1;
    if (sepet.length === 0) {
      sonEtkilesim = null;
      panel.innerHTML = '';
      return;
    }
    (etkilesimIste ??= UI.seyrek(etkilesimYukle, 1000))();
  }
  async function etkilesimYukle() {
    const panel = document.getElementById('pos-etkilesim');
    if (!panel || sepet.length === 0) return;
    const sayac = etkilesimSayaci;
    const musteriId = document.getElementById('pos-musteri')?.value || null;
    try {
      const sonuc = await Api.post('/api/etkilesimler/kontrol', {
        ilac_ids: sepet.map((k) => k.ilac_id),
        musteri_id: musteriId ? Number(musteriId) : null
      });
      if (sayac !== etkilesimSayaci) return;
      sonEtkilesim = { ...sonuc, anahtar: `${musteriId || ''}:${sepet.map((k) => k.ilac_id).join()}` };
      const satirlar = [
        ...(sonuc.hasta || []).map(
          (h) => `<div class="etkilesim ${UI.esc(h.seviye)}"><b>${{ gebelik: 'Gebelik/emzirme', yas: 'Yaş sınırı', yasli: 'İleri yaş', doz: 'Çocuk dozu' }[h.tur]}:</b> ${UI.esc(h.urun)} — ${UI.esc(h.mesaj)}</div>`
        ),
        ...sonuc.alerji.map(
          (a) => `<div class="etkilesim ciddi"><b>${WebDil.t("Alerji/sağlık notu:")}</b> ${UI.esc(a.urun)} (${UI.esc(a.madde)}) — müşteri notunda "${UI.esc(a.eslesen)}" geçiyor.</div>`
        ),
        ...sonuc.etkilesimler.map(
          (e) => `<div class="etkilesim ${UI.esc(e.seviye)}"><b>${UI.esc(SEVIYE_ETIKETI[e.seviye])} etkileşim:</b> ${UI.esc(e.urun_a)} + ${UI.esc(e.urun_b)}${
            e.kaynak === 'gecmis' ? ' <small>(müşterinin son 90 gün alımı)</small>' : ''
          }<br /><small>${UI.esc(e.aciklama)}</small></div>`
        ),
        ...sonuc.mukerrer.map(
          (m) => `<div class="etkilesim orta"><b>${WebDil.t("Mükerrer etken madde:")}</b> ${UI.esc(m.urun_a)} ve ${UI.esc(m.urun_b)} aynı maddeyi (${UI.esc(m.madde)}) içeriyor${
            m.kaynak === 'gecmis' ? ' <small>(son 90 gün alımı)</small>' : ''
          }.</div>`
        )
      ];
      panel.innerHTML = satirlar.length
        ? satirlar.join('') + '<p class="form-ipucu">Uyarılar sınırlı bir örnek veri setine dayanır; eczacı değerlendirmesinin yerini tutmaz.</p>'
        : '';
    } catch {
      // Karar sunucudadır (ciddi uyarıda satışı durdurur); sepet yeniden cizilince tekrar sorulur
      if (sayac !== etkilesimSayaci) return;
      panel.anahtar = null;
      panel.innerHTML = `<p class="form-ipucu">${WebDil.t('Etkileşim kontrolü tamamlanamadı')}</p>`;
    }
  }

  let sonToplam = 0;
  // Hediye ceki: kasada kodla uygulanir; satisin tamami ya da bir kismi cekle odenir (ciro degismez)
  let hediyeCek = null;
  // Ciddi uyarıya verilen "evet" yalnız o sepet ve müşteri içindir
  let onayliSepet = null;
  const etkilesimAnahtari = () => `${document.getElementById('pos-musteri')?.value || ''}:${sepet.map((k) => k.ilac_id).join()}`;
  const sepetImzasi = () => `${document.getElementById('pos-musteri')?.value || ''}:${sepet.map((k) => `${k.ilac_id}x${k.adet}`).join()}`;
  const cekTutari = () => (hediyeCek ? Math.round(Math.min(hediyeCek.bakiye, sonToplam) * 100) / 100 : 0);
  // Anlasmali ozel sigorta: kurum payi hastanin odeyecegi tutardan duser (ciro degismez)
  let sigortaKurumlari = [];
  const sigortaTutari = () => {
    const kurum = document.getElementById('pos-sigorta-kurum');
    if (!kurum || !kurum.value) return 0;
    const t = Math.round((Number(document.getElementById('pos-sigorta-tutar').value) || 0) * 100) / 100;
    return Math.max(0, Math.min(t, Math.round((sonToplam - cekTutari()) * 100) / 100));
  };
  const odenecekTutar = () => Math.round((sonToplam - cekTutari() - sigortaTutari()) * 100) / 100;
  // Dovizli nakit: alinan tutar secilen dovizdedir, para ustu TL hesaplanir
  let dovizKurlari = {};
  const secilenDoviz = () => {
    const sel = document.getElementById('pos-doviz-cins');
    const cins = sel ? sel.value : '';
    return cins && dovizKurlari[cins] ? { cins, kur: dovizKurlari[cins].kur } : null;
  };
  function sigortaBilgisiCiz() {
    const bilgi = document.getElementById('pos-sigorta-bilgi');
    if (bilgi) bilgi.innerHTML = sigortaTutari() > 0 ? `${WebDil.t("Kurum payı")} <b>${UI.esc(UI.tl(sigortaTutari()))}</b> · ${WebDil.t("hastanın ödeyeceği")} <b>${UI.esc(UI.tl(odenecekTutar()))}</b>` : '';
  }
  // Alınan nakit (döviz seçiliyse TL karşılığı), kuruş; kutu boşsa null
  function alinanTlKurus() {
    const ham = document.getElementById('pos-nakit-alinan').value;
    const alinan = Number(ham);
    if (ham === '' || !Number.isFinite(alinan) || alinan <= 0) return null;
    const dv = secilenDoviz();
    const alinanKurus = paraOlcekle(ham);
    return dv ? (alinanKurus * paraOlcekle(dv.kur, 8) + 50_000_000n) / 100_000_000n : alinanKurus;
  }

  function cekBilgisiCiz() {
    // Çek bölümü kapalıyken de tutarın neden düştüğü özette görünür
    const satir = document.getElementById('pos-cek-satiri');
    if (satir) {
      satir.hidden = !hediyeCek;
      document.getElementById('pos-cek-tutari').textContent = (cekTutari() > 0 ? '-' : '') + UI.tl(cekTutari());
    }
    const bilgi = document.getElementById('pos-cek-bilgi');
    if (!bilgi) return;
    bilgi.innerHTML = hediyeCek
      ? `${UI.esc(hediyeCek.kod)}: çekten <b>${UI.esc(UI.tl(cekTutari()))}</b> · kalan ödeme <b>${UI.esc(UI.tl(odenecekTutar()))}</b> <button type="button" class="secondary" id="pos-cek-kaldir">Kaldır</button>`
      : '';
  }

  // Sepette receteli urun varsa recete paneli acilir; ozel receteli (kirmizi/yesil/mor/turuncu)
  // urun varsa recete turu ona gore secilir ve kontrollu ilaclar icin uyari gosterilir
  function recetePaneliniGuncelle() {
    const panel = document.getElementById('pos-recete-panel');
    if (!panel) return;
    const receteli = sepet.some((k) => k.receteli);
    const ozel = sepet.find((k) => k.recete_turu);
    panel.hidden = !(receteli || document.getElementById('pos-recete').checked);
    const turSel = document.getElementById('pos-recete-turu');
    if (ozel && turSel.dataset.otomatik !== ozel.recete_turu) {
      turSel.value = ozel.recete_turu;
      turSel.dataset.otomatik = ozel.recete_turu;
    }
    const kontrollu = sepet.filter((k) => ['kirmizi', 'yesil'].includes(k.recete_turu));
    document.getElementById('pos-recete-uyari').innerHTML = kontrollu.length
      ? `<b style="color:var(--danger)">Kontrollü ilaç: ${kontrollu.map((k) => UI.esc(k.ad)).join(', ')}</b> — reçete no, doktor ve hasta TC zorunlu.`
      : 'Reçete bilgisi isteğe bağlıdır; reçete raporuna yansır.';
  }

  function karmaGuncelle() {
    const kutu = document.getElementById('pos-karma');
    if (!kutu) return;
    kutu.hidden = document.getElementById('pos-odeme').value !== 'karma';
    const nakit = Number(document.getElementById('pos-karma-nakit').value) || 0;
    const kart = Math.round((odenecekTutar() - nakit) * 100) / 100;
    const el = document.getElementById('pos-karma-kart');
    el.textContent = UI.tl(Math.max(0, kart));
    el.style.color = kart < 0 ? 'var(--danger)' : '';
    // Büyük kutu müşteriden alınacak tutardır: çek ve kurum payı düşülür (kayıt ve ciro değişmez)
    document.getElementById('sepet-toplam').textContent = UI.tl(odenecekTutar());
    paraUstuGuncelle();
  }

  // Tamamla düğmesi neyi onayladığını söyler: seçili ödeme türü ve tutar
  function tamamlaYaz() {
    const yazi = document.getElementById('pos-tamamla-yazi');
    if (!yazi) return;
    const tur = document.querySelector(`[data-odeme-sec="${document.getElementById('pos-odeme').value}"]`)?.firstChild.textContent.trim();
    yazi.textContent = sepet.length && tur ? `${WebDil.t('Tamamla')} · ${tur} · ${UI.tl(odenecekTutar())}` : WebDil.t('Satışı Tamamla');
  }

  // Nakit odemede "Alinan -> Para ustu": gercek sepet toplamiyla hesaplanir (satisa yazilmaz, kasiyere yardimdir)
  function paraUstuGuncelle() {
    const kutu = document.getElementById('pos-nakit');
    if (!kutu) return;
    kutu.hidden = document.getElementById('pos-odeme').value !== 'nakit' || !(odenecekTutar() > 0);
    tamamlaYaz();
    cekBilgisiCiz();
    sigortaBilgisiCiz();
    const sonuc = document.getElementById('pos-para-ustu');
    const alinanTl = alinanTlKurus();
    if (alinanTl === null) {
      sonuc.textContent = '';
      sonuc.className = 'para-ustu para-ustu--bos';
      return;
    }
    const dv = secilenDoviz();
    const alinan = Number(document.getElementById('pos-nakit-alinan').value);
    const fark = alinanTl - paraOlcekle(odenecekTutar());
    sonuc.className = fark >= 0n ? 'para-ustu' : 'para-ustu para-ustu--eksik';
    if (dv) {
      sonuc.textContent = `${alinan} ${dv.cins} = ${kurusTl(alinanTl)} (kur ${dv.kur}) · ` + (fark >= 0n ? `Para üstü: ${kurusTl(fark)}` : `Eksik: ${kurusTl(-fark)}`);
      return;
    }
    sonuc.textContent = fark >= 0n ? `Para üstü: ${kurusTl(fark)}` : `Eksik: ${kurusTl(-fark)}`;
  }

  // Musteri ekrani (ikinci monitor / tablet): sepet ve toplam canli gonderilir; kisisel bilgi gonderilmez
  let ekranKanali = null;
  try {
    ekranKanali = 'BroadcastChannel' in window ? new BroadcastChannel('eczam-musteri-ekrani') : null;
  } catch {
    ekranKanali = null;
  }
  let ekranZamanlayici = null;
  let ekranSonGonderim = -Infinity;
  let ekranSonDurum = '';
  let tesekkurZamani = 0;
  function musteriEkraninaGonder(durum) {
    clearTimeout(ekranZamanlayici);
    const govde = JSON.stringify(durum);
    if (govde === ekranSonDurum) return;
    ekranSonDurum = govde;
    ekranSonGonderim = performance.now();
    if (ekranKanali) ekranKanali.postMessage(durum);
    const olmadi = () => { if (ekranSonDurum === govde) ekranSonDurum = ''; };
    fetch('/api/musteri-ekrani', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: govde }).then((r) => { if (!r.ok) olmadi(); }, olmadi);
  }
  function musteriEkraniGuncelle(h) {
    clearTimeout(ekranZamanlayici);
    ekranZamanlayici = setTimeout(() => {
      // Sayfa terk edilmiş olabilir: bildirim yine gider (müşteri ekranı son durumu görsün) ama
      // hiçbir sayfaya bağlanmaz; sonraki sayfanın "işlem bitti" işi sanılıp o sayfayı saklatmaz.
      // Satis bitince sepet bosalir; tesekkur ekrani birkac saniye kalsin
      if (!sepet.length && Date.now() - tesekkurZamani < 8000) return;
      SayfaIsleri.baglantisiz(() => musteriEkraninaGonder({
        durum: sepet.length ? 'sepet' : 'bos',
        kalemler: sepet.map((k) => ({ ad: k.ad, adet: k.adet, tutar: Math.round(k.satis_fiyati * k.adet * 100) / 100 })),
        ara_toplam: h.ara_toplam,
        indirim: Math.round(((h.kampanya_indirimi || 0) + (h.indirim_tutari || 0) + (h.puan_indirimi || 0)) * 100) / 100,
        toplam: h.toplam_tutar
      }));
    }, Math.max(150, ekranSonGonderim + 1500 - performance.now())); // art arda okutmada istekler birleşir
  }

  function toplamlariYaz(h) {
    sonToplam = h.toplam_tutar;
    musteriEkraniGuncelle(h);
    karmaGuncelle();
    document.getElementById('pos-ara-toplam').textContent = UI.tl(h.ara_toplam);
    const kampanyaSatiri = document.getElementById('pos-kampanya-satiri');
    kampanyaSatiri.hidden = !(h.kampanya_indirimi > 0);
    document.getElementById('pos-kampanya-tutari').textContent = '-' + UI.tl(h.kampanya_indirimi);
    // Indirim yokken "-0,00 TL" yerine "0,00 TL"
    const indirimTutari = document.getElementById('pos-indirim-tutari');
    indirimTutari.textContent = (h.indirim_tutari > 0 ? '-' : '') + UI.tl(h.indirim_tutari);
    indirimTutari.className = h.indirim_tutari > 0 ? 'ozet-deger indirim-var' : 'ozet-deger';
    const puanSatiri = document.getElementById('pos-puan-satiri');
    puanSatiri.hidden = !(h.puan_indirimi > 0);
    document.getElementById('pos-puan-tutari').textContent = '-' + UI.tl(h.puan_indirimi || 0);
    const kazan = document.getElementById('pos-kazanilacak');
    kazan.hidden = !(h.kazanilacak_puan > 0);
    kazan.textContent = `Bu alışverişte kazanılacak puan: ${h.kazanilacak_puan || 0}`;
    const puanKutu = document.getElementById('pos-puan');
    if (h.puan_bakiyesi != null) {
      puanKutu.hidden = false;
      document.getElementById('pos-puan-bakiye').textContent = `(bakiye ${h.puan_bakiyesi})`;
      document.getElementById('pos-puan-kullan').max = h.puan_bakiyesi;
    } else {
      puanKutu.hidden = true;
    }
    sepetCubugunuGuncelle(h.toplam_tutar);
  }

  // Telefonda sepet ekranin altinda kalir: urun eklenince altta kac kalem ve toplam gorunur, dokununca sepete iner
  function sepetCubugunuGuncelle(toplam) {
    const cubuk = document.getElementById('pos-sepet-cubuk');
    if (!cubuk) return;
    const adet = sepet.reduce((t, k) => t + (Number(k.adet) || 0), 0);
    cubuk.hidden = !sepet.length;
    cubuk.querySelector('.pos-sepet-cubuk-adet').textContent = String(adet);
    cubuk.querySelector('.pos-sepet-cubuk-tutar').textContent = UI.tl(toplam);
  }

  // Kampanya indirimlerini sunucudaki ayni hesapla gosterir; eski yanitlar yok sayilir
  let onizlemeIste;
  function onizlemeGuncelle() {
    onizlemeSayaci += 1;
    if (sepet.length) (onizlemeIste ??= UI.seyrek(onizlemeYukle, 1500))();
  }
  async function onizlemeYukle() {
    if (sepet.length === 0 || !document.getElementById('sepet-toplam')) return;
    const sayac = onizlemeSayaci;
    try {
      const h = await Api.post('/api/satislar/onizleme', {
        kalemler: sepet.map((k) => ({ ilac_id: k.ilac_id, adet: k.adet })),
        indirim_yuzdesi: indirimYuzdesiOku(),
        musteri_id: document.getElementById('pos-musteri').value || null,
        puan_kullan: Number(document.getElementById('pos-puan-kullan').value) || 0,
        odeme_tipi: document.getElementById('pos-odeme').value,
        sgk_recete: document.getElementById('pos-recete').checked
      });
      if (h.puan_hatasi) UI.toast(h.puan_hatasi, 'error');
      if (sayac !== onizlemeSayaci || !document.getElementById('sepet-toplam')) return;
      h.kalemler.forEach((k) => {
        const el = document.querySelector(`.kampanya-etiketi[data-ilac="${k.ilac_id}"]`);
        if (el) {
          el.innerHTML = k.kampanya_adi
            ? `<span class="badge ok">${UI.esc(k.kampanya_adi)}: -${UI.esc(UI.tl(k.kalem_indirimi))}</span>`
            : '';
        }
      });
      toplamlariYaz(h);
    } catch {
      // Onizleme hatasi satisi engellemez; satis sirasinda sunucu yine dogrular
    }
  }

  // Satistaki ilaclar icin kutuya yapistirilacak kullanim etiketleri (A4 etiket kagidi ya da 50x30 mm termal)
  // Kullanim etiketleri penceresi: views/kullanimEtiketleri.js
  const kullanimEtiketleriAc = (satisId) => window.KullanimEtiketleriAc(satisId);

  function aramaListesiniGoster(acik) {
    const liste = document.querySelector('.satis-arama-sar');
    if (liste) liste.hidden = !acik;
  }

  const kalemYap = (ilac) => ({
    ilac_id: ilac.id,
    ad: ilac.ad,
    barkod: ilac.barkod || null,
    raf_konumu: ilac.raf_konumu || null,
    etken_madde: ilac.etken_madde || null,
    satis_fiyati: ilac.satis_fiyati,
    adet: 1,
    mevcutStok: ilac.stok,
    receteli: ilac.receteli,
    recete_turu: ilac.recete_turu || null,
    urun_tipi: ilac.urun_tipi || 'ilac',
    kullanim: ''
  });

  // İlaç kartı, kategori gezgini ve karşılaştırmadan "Sepete ekle" ile gelen ürünler
  async function bekleyenleriEkle() {
    for (const id of window.EczamSecim ? window.EczamSecim.sepetBekleyenleriAl() : []) {
      try {
        sepeteEkle(await Api.get('/api/ilaclar/' + id));
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }
  }

  // Yarım sepetiyle saklanan kasa yeniden çizilmez: gelen ürün bu sepete hemen girer, sonraki müşterinin sepetine kalmaz
  function saklananKasayaGelenler(container) {
    if (!container.hizliSepetGeldi) return; // çizim sürüyor, sonunda alınır
    container.hizliSepetGeldi();
    if (!container.satisSuruyorMu()) bekleyenleriEkle(); // süren satışın sepetine ürün girmez
    if (window.EczamSecim?.receteBekliyor()) UI.toast(WebDil.t('Reçete, bu sepet bitince ya da askıya alınınca açılacak.'), 'warning');
  }

  // Hızlı satıştan gelen sepet; kasadaki sepette zaten okutulmuş kutular (tekrar) adediyle birlikte çıkarılır
  function hizliSepetiOku(paket) {
    const gelen = paket.oku();
    if (!gelen) return null;
    const kasada = paket.kasadakiKodlar || new Set();
    const tekrar = gelen.karekodlar.filter((k) => kasada.has(k.kod));
    const kalemler = gelen.kalemler
      .map((k) => ({ ...k, adet: k.adet - tekrar.filter((x) => x.ilac_id === k.ilac.id).length }))
      .filter((k) => k.adet > 0);
    return { ...gelen, kalemler, karekodlar: gelen.karekodlar.filter((k) => !kasada.has(k.kod)), tekrar };
  }

  function sepeteEkle(ilac, enterZamani) {
    const fiyat = Number(ilac && ilac.satis_fiyati);
    if (!Number.isFinite(fiyat) || fiyat <= 0) {
      UI.toast(`${ilac ? ilac.ad : WebDil.t('Ürün')}: ${WebDil.t('Satış fiyatı tanımlı değil; önce ürün kartından fiyat girin.')}`, 'error');
      return false;
    }
    const mevcut = sepet.find((k) => k.ilac_id === ilac.id);
    if (mevcut) {
      if (!(mevcut.adet < ilac.stok)) {
        UI.toast(`${ilac.ad}: ${WebDil.t('stokta')} ${ilac.stok} ${WebDil.t('adet var; sepete eklenmedi.')}`, 'error');
        return false;
      }
      mevcut.adet += 1;
    } else {
      if (ilac.stok <= 0) {
        UI.toast(WebDil.t("Bu ilacın stoğu yok"), 'error');
        urunEylemi({ mesaj: `${ilac.ad}: ${WebDil.t('stokta yok')}`, ad: ilac.ad, ilacId: ilac.id });
        return false;
      }
      sepet.push(kalemYap(ilac));
      seciliSatirIdx = sepet.length - 1;
    }
    sepetiCiz();
    // Ürün eklenince arama sonuçları kapanır; sepet ve müşteri alanı kaydırmadan görünür
    aramaListesiniGoster(false);
    if (enterZamani !== undefined) {
      performance.clearMarks('pos-sepet-mutasyonu');
      performance.clearMeasures('pos-enter-sepet');
      const mutasyon = performance.mark('pos-sepet-mutasyonu');
      performance.measure('pos-enter-sepet', { start: enterZamani, end: mutasyon.startTime });
    }
    return true;
  }

  // Okutulan kutudan daha once miadi dolacak bir parti stokta varsa (FEFO) eczaciya sorulur
  async function yakinPartiOnayi(ilac, karekod, kasaAcikMi) {
    if (!karekod || !karekod.skt) return true;
    const partiler = await Api.get(`/api/ilaclar/${ilac.id}/partiler`).catch(() => []);
    if (!kasaAcikMi()) return false;
    const yakin = (Array.isArray(partiler) ? partiler : []).find(
      (p) => p.skt && p.skt < karekod.skt && Number(p.miktar) > 0 && (!karekod.parti_no || p.parti_no !== karekod.parti_no)
    );
    if (!yakin) return true;
    const okutulan = WebDil.t("{urun}: okutulan kutunun SKT'si {tarih}.", { urun: ilac.ad, tarih: UI.tarih(karekod.skt) });
    const parti = yakin.parti_no ? WebDil.t('Parti {no}, ', { no: yakin.parti_no }) : '';
    const stok = WebDil.t("Stokta SKT'si daha yakın parti var: {parti}SKT {tarih} ({adet} kutu).", {
      parti, tarih: UI.tarih(yakin.skt), adet: yakin.miktar
    });
    return UI.onay(okutulan + '\n' + stok + '\n\n' + WebDil.t('Yine de bu kutuyu satmak istiyor musunuz?'), { tehlikeli: true });
  }

  // Karekod okutulunca urunu sepete ekler; SKT'si gecmis kutunun satisini engeller
  async function karekodIleEkle(metin, enterZamani, kasaAcikMi) {
    try {
      if (!kasaAcikMi()) return;
      const sonuc = await UI.karekodSorgula(metin);
      if (!kasaAcikMi()) return;
      if (sonuc.seri_durum === 'satis') {
        UI.toast(`${sonuc.ilac ? sonuc.ilac.ad : 'Ürün'}: seri ${sonuc.karekod.seri_no} daha önce satılmış görünüyor!`, 'error');
        return;
      }
      if (sepetKarekod.some((k) => k.kod === metin.trim())) {
        UI.toast(WebDil.t("Bu karekod sepete zaten eklendi"), 'error');
        return;
      }
      if (!sonuc.ilac) {
        UI.toast(`Karekoddaki ürün kayıtlı değil (barkod ${sonuc.karekod.barkod})`, 'error');
        return;
      }
      if (sonuc.skt_gecmis) {
        UI.toast(`${sonuc.ilac.ad}: kutunun SKT'si geçmiş (${UI.tarih(sonuc.karekod.skt)}). Satılamaz!`, 'error');
        return;
      }
      if (sonuc.geri_cagirma) {
        UI.toast(WebDil.t('{urun}: {parti} partisi geri çağrıldı. Satılamaz, kutuyu ayırın!', { urun: sonuc.ilac.ad, parti: sonuc.karekod.parti_no }), 'error');
        return;
      }
      if (!(await yakinPartiOnayi(sonuc.ilac, sonuc.karekod, kasaAcikMi))) return;
      if (!kasaAcikMi() || !sepeteEkle(sonuc.ilac, enterZamani)) return;
      if (sonuc.karekod.seri_no) {
        sepetKarekod.push({ kod: metin.trim(), ilac_id: sonuc.ilac.id, seri_no: sonuc.karekod.seri_no });
        sepetiCiz();
      }
      const bilgi = [sonuc.karekod.parti_no && `Parti ${sonuc.karekod.parti_no}`, sonuc.karekod.skt && `SKT ${UI.tarih(sonuc.karekod.skt)}`]
        .filter(Boolean)
        .join(' · ');
      UI.toast(`${sonuc.ilac.ad} eklendi${bilgi ? ' — ' + bilgi : ''}`, 'success');
    } catch (err) {
      if (kasaAcikMi()) UI.toast(err.message, 'error');
    }
  }

  // Stokta olmayan veya secili urun icin ayni etken maddeli muadilleri listeler
  async function muadilleriGoster(ilacId, ilacBilgi) {
    const ilac = ilacBilgi || sonAramaSonuclari.find((i) => i.id === ilacId) || sepet.find((k) => k.ilac_id === ilacId);
    try {
      const liste = await Api.get(`/api/ilaclar/${ilacId}/muadiller`);
      const modal = UI.openModal(`
        <h3>${WebDil.t("Aynı etken madde yazılı ürünler")}</h3>
        <p class="form-ipucu">${UI.esc(ilac ? ilac.ad : '')} — etken madde: <b>${UI.esc(ilac ? ilac.etken_madde : '')}</b></p>
        <p class="form-ipucu">${WebDil.t("Doz ve biçimi karşılaştırın.")} ${WebDil.t("Muadil değişimi reçete ve hekim kuralına uygun olmalıdır.")}</p>
        ${
          liste.length
            ? `<table><thead><tr><th>${WebDil.t("Ürün")}</th><th class="num">${WebDil.t("Stok")}</th><th class="num">${WebDil.t("Fiyat")}</th><th></th></tr></thead><tbody>
              ${liste
                .map(
                  (m) => `<tr><td>${UI.esc(m.ad)}${m.raf_konumu ? ` <span class="badge muted">${UI.esc(m.raf_konumu)}</span>` : ''}</td>
                    <td class="num">${UI.esc(m.stok)}</td><td class="num">${UI.esc(UI.tl(m.satis_fiyati))}</td>
                    <td class="actions-col">${m.engel ? `<span class="badge danger">${window.EczamEngelYazisi(m)}</span>` : m.stok > 0 ? `<button data-ekle="${UI.esc(m.id)}">${WebDil.t("Sepete ekle")}</button>` : `<span class="badge danger">${WebDil.t("Stok yok")}</span>`}</td></tr>`
                )
                .join('')}</tbody></table>`
            : `<div class="empty-state">${WebDil.t("Aynı etken maddeye sahip başka ürün kayıtlı değil.")}</div>`
        }
        <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${WebDil.t("Kapat")}</button></div>
      `);
      modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
      modal.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ekle]');
        if (!btn) return;
        const m = liste.find((x) => x.id === Number(btn.dataset.ekle));
        if (!sepeteEkle(m)) return;
        UI.closeModal(modal);
        UI.toast(`${m.ad} sepete eklendi`, 'success');
      });
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  function aramaSonuclariniCiz(tbody, sonuclar) {
    sonAramaSonuclari = sonuclar;
    if (sonuclar.length || !sepet.length) aramaListesiniGoster(true);
    tbody.innerHTML = sonuclar.length
      ? sonuclar
          .map(
            (i) => `<tr data-id="${UI.esc(i.id)}">
              <td><button type="button" class="secondary pos-urun-sec">${UI.esc(i.ad)}</button>${i.raf_konumu ? ` <span class="badge muted" title="${WebDil.t("Raf konumu")}">${UI.esc(i.raf_konumu)}</span>` : ''}${
                i.stok <= 0 && i.etken_madde ? ` <button type="button" class="secondary muadil-btn" data-muadil="${UI.esc(i.id)}">${WebDil.t("Aynı etken madde")}</button>` : ''
              }</td>
              <td>${UI.esc(i.barkod || '-')}</td>
              <td class="num">${UI.esc(i.stok)}</td>
              <td class="num">${UI.esc(UI.tl(i.satis_fiyati))}</td>
            </tr>`
          )
          .join('')
      : `<tr><td colspan="4" class="empty-state">${WebDil.t("Aramak için ilaç adı veya barkod yazın")}</td></tr>`;
  }

  const view = {
    async render(container, ctx) {
      yonetimYetkisi = ['admin', 'eczaci'].includes(ctx?.user?.rol);
      SayfaIsleri.taslak(container, () => sepet.length > 0);
      if (!container.satisDinleniyor) {
        container.satisDinleniyor = true;
        // Sayfadan ayrılınca bekleyen sorgular düşer; dönünce son sepetle yeniden sorulur
        container.addEventListener('eczam:sepet-geldi', () => saklananKasayaGelenler(container));
        container.addEventListener('eczam:sayfa-gosterildi', () => {
          saklananKasayaGelenler(container);
          if (!sepet.length || !document.getElementById('sepet-toplam')) return;
          document.getElementById('pos-etkilesim').anahtar = document.getElementById('pos-oneriler').anahtar = null;
          onizlemeGuncelle();
          etkilesimKontrolEt();
          oneriGuncelle();
        });
      }
      container.hizliSepetGeldi = null; // çizim sürerken gelen sepet çizimin sonunda alınır
      let ayarlar;
      let hizliUrunler;
      [aktifKampanyalar, ayarlar, hizliUrunler] = await Promise.all([
        Api.get('/api/kampanyalar/aktif').catch(() => []),
        Api.get('/api/ayarlar').catch(() => ({ kasiyer_indirim_limiti: 100, yuklenemedi: true })),
        Api.get('/api/ilaclar?hizli=1&limit=100').catch(() => [])
      ]);
      const indirimLimiti = CURRENT_USER.rol === 'kasiyer' ? ayarlar.kasiyer_indirim_limiti : 100;
      sepet = [];
      sepetKarekod = [];
      hediyeCek = null;
      onayliSepet = null;
      [sigortaKurumlari, dovizKurlari] = await Promise.all([
        Api.kisaSureli('/api/ozel-sigorta/kurumlar').catch(() => []),
        Api.kisaSureli('/api/ayarlar/doviz-kurlari').then((d) => d.kurlar || {}).catch(() => ({}))
      ]);
      // Bu arada baska sayfaya gecildiyse (or. satis sonrasi yeniden cizim) eski kasa ekrani cizilmez:
      // asagidaki document.getElementById cagrilari yeni sayfada bos doner
      if (!container.isConnected) return;
      const dovizler = Object.keys(dovizKurlari).filter((c) => dovizKurlari[c]);

      container.innerHTML = `
        <button type="button" id="pos-sepet-cubuk" class="pos-sepet-cubuk" hidden aria-label="${WebDil.t("Sepete git")}">
          ${Ikon.svg('satis')}<span>${WebDil.t("Sepet")}</span><span class="pos-sepet-cubuk-adet badge">0</span><b class="pos-sepet-cubuk-tutar"></b>
        </button>
        <div class="satis-ekran">
          <div class="satis-izgara">
            <!-- Sol Bölüm: Arama, sepet, isteğe bağlı hasta ve reçete bilgileri -->
            <section class="satis-sol" aria-label="${WebDil.t('Barkod okuma ve satış sepeti')}">
              <div id="pos-kasa-uyari" hidden></div>
              <div id="pos-saat-uyari" hidden></div>
              <div class="satis-kart satis-ust-kutu">
                <div class="satis-tur-serit">
                  <div class="segman" role="tablist" aria-label="${WebDil.t('Satış türü')}">
                    <button type="button" class="segman-oge aktif" role="tab" aria-selected="true" data-satis-tur="perakende">${WebDil.t('Perakende')}</button>
                    <button type="button" class="segman-oge" role="tab" aria-selected="false" data-satis-tur="sgk">${WebDil.t('SGK Reçete')}</button>
                    <button type="button" class="segman-oge" role="tab" aria-selected="false" data-satis-tur="ozel_sigorta">${WebDil.t('Özel Sigorta')}</button>
                    <button type="button" class="segman-oge" role="tab" aria-selected="false" data-satis-tur="veresiye">${WebDil.t('Veresiye')}</button>
                  </div>
                  <div class="satis-ust-sag">
                    <span id="pos-karekod-rozet" class="satis-rozet satis-rozet--basari" hidden></span>
                    <button type="button" class="satis-dugme satis-dugme--ikincil satis-dugme--kucuk" id="pos-bekleyenler">${WebDil.t('Bekleyenler')} <span class="badge muted" id="pos-bekleyen-sayi">0</span></button>
                    <a href="#recete-oku" class="satis-dugme satis-dugme--ikincil satis-dugme--kucuk" title="${WebDil.t('Reçete fotoğrafından ürünleri sepete ekle')}">${WebDil.t('Reçete oku')}</a>
                    <button type="button" class="satis-dugme satis-dugme--ikincil satis-dugme--kucuk" id="pos-musteri-ekrani" title="${WebDil.t('İkinci monitör ya da tabletteki müşteri ekranı')}">${WebDil.t('Müşteri ekranı')}</button>
                  </div>
                </div>

                <div class="barkod-bar">
                  <div class="barkod-girdi-sar">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6v12M7 6v12M11 6v12M14 6v12M18 6v12M21 6v12"/></svg>
                    <input id="pos-arama" class="barkod-girdi" aria-label="${WebDil.dil === 'en' ? 'Search for a product' : 'Ürün ara'}" placeholder="${UI.esc(WebDil.t('Barkod / karekod okutun veya ilaç adı, etken madde yazın...'))}" autofocus />
                    <span class="barkod-durum">F2 · Karekod</span>
                  </div>
                  <button type="button" id="pos-ekle-btn" class="satis-dugme satis-dugme--barkod">${WebDil.t('Ekle')}</button>
                  ${
                    hizliUrunler.length
                      ? `<button type="button" id="pos-hizli-toggle" class="satis-dugme satis-dugme--ikincil satis-dugme--barkod" aria-expanded="true" aria-controls="pos-hizli-kutu">${WebDil.t('Hızlı Ürünler')}</button>`
                      : ''
                  }
                </div>

                <div id="pos-eylem" class="pos-eylem" role="status" hidden></div>

                <div class="satis-arama-sar">
                  <table class="satis-arama-tablo">
                    <thead><tr><th>${WebDil.t('Ad')}</th><th>${WebDil.t('Barkod')}</th><th class="num">${WebDil.t('Stok')}</th><th class="num">${WebDil.t('Fiyat')}</th></tr></thead>
                    <tbody id="arama-tbody" class="pos-search-results"></tbody>
                  </table>
                </div>
              </div>

              <!-- Sepet Tablosu -->
              <div id="pos-etkilesim" role="region" aria-label="Etkileşim uyarıları" aria-live="polite"></div>
              <div id="pos-sepet" class="satis-kart sepet-kart pos-sepet">
                <div class="satis-kart-baslik">
                  <h2>${WebDil.t('Sepet')} <span id="pos-sepet-ozet" class="satis-kart-alt">(0 ${WebDil.t('kalem')} · 0 ${WebDil.t('kutu')})</span></h2>
                  <div class="satis-ust-sag">
                    ${
                      aktifKampanyalar.length
                        ? `<span class="satis-rozet satis-rozet--mavi">${aktifKampanyalar.map((k) => UI.esc(k.ad)).join(' · ')}</span>`
                        : ''
                    }
                    <span id="pos-secili-satir" class="satis-kart-alt"></span>
                  </div>
                </div>
                <div class="sepet-tablo-sar">
                  <table class="satis-sepet-tablo">
                    <thead>
                      <tr>
                        <th class="orta" style="width:38px">#</th>
                        <th>${WebDil.t('İlaç / Ürün Adı')}</th>
                        <th class="orta" style="width:116px">${WebDil.t('Adet')}</th>
                        <th class="sayi" style="width:108px">${WebDil.t('Birim Fiyat')}</th>
                        <th class="sayi" style="width:112px">${WebDil.t('Tutar')}</th>
                        <th class="orta" style="width:82px">${WebDil.t('İşlem')}</th>
                      </tr>
                    </thead>
                    <tbody id="sepet-liste"></tbody>
                  </table>
                </div>
                <div class="sepet-alt-alan">
                  <div id="pos-oneriler"></div>
                </div>
              </div>
              <div class="recete-kutu" role="group" aria-label="${WebDil.t('Hasta ve reçete bilgileri')}">
                <div class="recete-ust-satir">
                  <div class="recete-alan">
                    <label for="pos-musteri-ara">${WebDil.t('Hasta / Müşteri (opsiyonel)')}</label>
                    <div class="musteri-secim">
                      ${window.UrunSecici.html({ id: 'pos-musteri', musteri: true, gerekli: false })}
                      <button type="button" class="secondary" id="pos-musteri-ekle" title="${WebDil.t('Yeni müşteri ekle')}" aria-label="${WebDil.t('Yeni müşteri ekle')}">+</button>
                    </div>
                    <div id="pos-saglik-uyarisi"></div>
                  </div>
                  <div class="recete-alan">
                    <label class="satis-recete-onay"><input type="checkbox" id="pos-recete" /> ${WebDil.t('Reçeteli / SGK işlemi')}</label>
                  </div>
                  <div class="recete-alan" id="pos-puan" hidden>
                    <label for="pos-puan-kullan">${WebDil.t('Puan Kullan')} <span class="form-ipucu" id="pos-puan-bakiye"></span></label>
                    <div style="display:flex;gap:6px"><input id="pos-puan-kullan" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="0" step="1" value="0" /><button type="button" class="secondary" id="pos-puan-tumu">${WebDil.t('Tümü')}</button></div>
                  </div>
                </div>
                <div class="recete-panel" id="pos-recete-panel" hidden>
                  <div id="pos-recete-uyari" class="form-ipucu" style="margin-top:0"></div>
                  <div class="satis-recete-izgara">
                    <div><label for="pos-recete-no">${WebDil.t('Reçete No')}</label><input id="pos-recete-no" /></div>
                    <div><label for="pos-recete-turu">${WebDil.t('Reçete Türü')}</label><select id="pos-recete-turu">${Object.entries(UI.RECETE_TURLERI).map(([v, l]) => `<option value="${UI.esc(v)}">${UI.esc(l)}</option>`).join('')}</select></div>
                    <div><label for="pos-doktor">${WebDil.t('Doktor')}</label><input id="pos-doktor" /></div>
                    <div><label for="pos-recete-tarihi">${WebDil.t('Reçete Tarihi')}</label><input id="pos-recete-tarihi" type="date" /></div>
                    <div><label for="pos-hasta-tc">${WebDil.t('Hasta TC')}</label><input id="pos-hasta-tc" maxlength="11" placeholder="Müşteri seçiliyse kaydındaki TC" /></div>
                  </div>
                </div>
              </div>

                ${
                  hizliUrunler.length
                    ? `<div id="pos-hizli-kutu" class="satis-hizli-kutu">
                        <div class="hizli-tuslar" role="group" aria-label="${WebDil.t('Hızlı ürünler')}">${hizliUrunler
                          .slice(0, 12)
                          .map((u) => `<button type="button" class="hizli-tus" data-hizli="${UI.esc(u.id)}" ${u.stok <= 0 ? 'disabled title="Stok yok"' : ''}><b>${UI.esc(u.ad)}</b><span>${UI.esc(UI.tl(u.satis_fiyati))}</span></button>`)
                          .join('')}</div>
                      </div>`
                    : ''
                }

            </section>

            <!-- Sağ Bölüm: Tahsilat Paneli -->
            <aside class="satis-kart odeme-panel" aria-label="${WebDil.t('Toplam ve tahsilat')}">
              <div class="satis-kart-baslik">
                <h2>${WebDil.t('Tahsilat')}</h2>
                <span id="pos-tahsilat-rozet" class="satis-rozet satis-rozet--mavi">${WebDil.t('Perakende')}</span>
              </div>

              <div class="odeme-govde">
                <div class="ozet-satirlar">
                  <div class="ozet-satir">
                    <span>${WebDil.t('Ara Toplam')}</span>
                    <span id="pos-ara-toplam" class="ozet-deger">${WebDil.t('0,00 TL')}</span>
                  </div>
                  <div class="ozet-satir ozet-satir--basari" id="pos-kampanya-satiri" hidden>
                    <span>${WebDil.t('Kampanya İndirimi')}</span>
                    <span id="pos-kampanya-tutari" class="ozet-deger">${WebDil.t('-0,00 TL')}</span>
                  </div>
                  <div class="ozet-satir ozet-satir--indirim">
                    <span>${WebDil.t('İndirim')}</span>
                    <span id="pos-indirim-tutari" class="ozet-deger">${UI.esc(UI.tl(0))}</span>
                  </div>
                  <div class="ozet-satir ozet-satir--basari" id="pos-puan-satiri" hidden>
                    <span>${WebDil.t('Puan İndirimi')}</span>
                    <span id="pos-puan-tutari" class="ozet-deger">${WebDil.t('-0,00 TL')}</span>
                  </div>
                  <div class="ozet-satir ozet-satir--basari" id="pos-cek-satiri" hidden>
                    <span>${WebDil.t('Hediye çeki')}</span>
                    <span id="pos-cek-tutari" class="ozet-deger"></span>
                  </div>
                  <p class="form-ipucu" id="pos-kazanilacak" hidden style="margin:0"></p>
                  <div class="ozet-indirim-satir">
                    <label for="pos-indirim">${WebDil.t('İndirim (%)')}</label>
                    <input id="pos-indirim" type="text" inputmode="decimal" role="spinbutton" data-sayi-alan="2" min="0" max="${UI.esc(indirimLimiti)}" step="1" value="0" aria-describedby="pos-indirim-uyari" title="${indirimLimiti < 100 ? `Kasiyer indirim limiti: %${UI.esc(indirimLimiti)}` : ''}" />
                    <div class="pos-indirim-cipler" role="group" aria-label="Hızlı indirim">
                      <button type="button" class="secondary" data-indirim-sec="0">Yok</button>
                      ${!ayarlar.yuklenemedi && Number.isFinite(Number(ayarlar.kasiyer_indirim_limiti)) && Number(ayarlar.kasiyer_indirim_limiti) > 0 && Number(ayarlar.kasiyer_indirim_limiti) <= indirimLimiti ? `<button type="button" class="secondary" data-indirim-sec="${UI.esc(ayarlar.kasiyer_indirim_limiti)}">%${UI.esc(ayarlar.kasiyer_indirim_limiti)} · Sınır</button>` : ''}
                    </div>
                  </div>
                  <p id="pos-indirim-uyari" class="indirim-uyari" role="alert" hidden></p>

                </div>

                <div>
                  <span class="satis-kart-alt" style="display:block;margin-bottom:6px">${WebDil.t('Ödeme Yöntemi')}</span>
                  <div class="odeme-secenekleri" role="radiogroup" aria-label="${WebDil.t('Ödeme yöntemi')}">
                    <button type="button" class="odeme-sec aktif" role="radio" aria-checked="true" data-odeme-sec="nakit" aria-keyshortcuts="Alt+1">${WebDil.t('Nakit')} <span class="satis-kisayol">(Alt+1)</span></button>
                    <button type="button" class="odeme-sec" role="radio" aria-checked="false" data-odeme-sec="kredi_karti" aria-keyshortcuts="F12">${WebDil.t('Kredi Kartı')} <span class="satis-kisayol">(F12)</span></button>
                    <button type="button" class="odeme-sec" role="radio" aria-checked="false" data-odeme-sec="karma" aria-keyshortcuts="Alt+2">${WebDil.t('Parçalı Ödeme')} <span class="satis-kisayol">(Alt+2)</span></button>
                    <button type="button" class="odeme-sec" role="radio" aria-checked="false" data-odeme-sec="veresiye" aria-keyshortcuts="F11">${WebDil.t('Veresiye')} <span class="satis-kisayol">(F11)</span></button>
                    <button type="button" class="odeme-sec" role="radio" aria-checked="false" data-odeme-sec="sgk" aria-keyshortcuts="Alt+3">SGK <span class="satis-kisayol">(Alt+3)</span></button>
                  </div>
                  <div class="odeme-tip-sec" hidden>
                    <label for="pos-odeme">${WebDil.t('Ödeme Tipi')}</label>
                    <select id="pos-odeme">
                      <option value="nakit">${WebDil.t('Nakit')}</option>
                      <option value="kredi_karti">${WebDil.t('Kredi Kartı')}</option>
                      <option value="sgk">SGK</option>
                      <option value="veresiye">${WebDil.t('Veresiye (Cari Hesap)')}</option>
                      <option value="karma">${WebDil.t('Nakit + Kart (bölünmüş)')}</option>
                    </select>
                  </div>
                </div>

                <div id="pos-karma" class="nakit-hesap" hidden>
                  <label for="pos-karma-nakit">${WebDil.t('Nakit Alınan')}</label>
                  <input id="pos-karma-nakit" type="text" inputmode="decimal" data-sayi-alan="2" min="0" step="0.01" placeholder="0,00" />
                  <p class="form-ipucu" style="margin:0">${WebDil.t('Karttan:')} <b id="pos-karma-kart">${WebDil.t('0,00 TL')}</b></p>
                </div>

                <div class="odeme-yan-islemler">
                ${sigortaKurumlari.length ? `<details id="pos-sigorta" class="satis-ek-detay"><summary>${WebDil.t('Özel sigorta')}</summary>
                  <label for="pos-sigorta-kurum" style="margin-top:6px">${WebDil.t('Kurum')}</label>
                  <select id="pos-sigorta-kurum"><option value="">—</option>${sigortaKurumlari.map((k) => `<option value="${UI.esc(k.id)}">${UI.esc(k.ad)}</option>`).join('')}</select>
                  <div style="display:flex;gap:6px;margin-top:6px"><input id="pos-sigorta-tutar" type="text" inputmode="decimal" data-sayi-alan="2" min="0" step="0.01" placeholder="${WebDil.t('Kurum payı (TL)')}" aria-label="${WebDil.t('Kurum payı (TL)')}" /><input id="pos-sigorta-provizyon" placeholder="${WebDil.t('Provizyon no')}" aria-label="${WebDil.t('Provizyon no')}" maxlength="50" /></div>
                  <p class="form-ipucu" id="pos-sigorta-bilgi" aria-live="polite" style="margin:4px 0 0"></p>
                </details>` : ''}

                <details id="pos-cek" class="satis-ek-detay"><summary>${WebDil.t('Hediye çeki')}</summary>
                  <div style="display:flex;gap:6px;margin-top:6px"><input id="pos-cek-kod" placeholder="HC-XXXX-XXXX" autocomplete="off" aria-label="${WebDil.t('Hediye çeki kodu')}" /><button type="button" class="secondary" id="pos-cek-uygula">${WebDil.t('Uygula')}</button></div>
                  <p class="form-ipucu" id="pos-cek-bilgi" aria-live="polite" style="margin:4px 0 0"></p>
                </details>
                <div class="odeme-ikincil-satir">
                  <button type="button" id="pos-beklet" class="satis-dugme satis-dugme--ikincil satis-dugme--kucuk" title="${WebDil.t('Sepeti beklet (F8)')}">${WebDil.t('Sepeti askıya al')} <span class="satis-kisayol">(F8)</span></button>
                  <button type="button" id="pos-iptal" class="satis-dugme satis-dugme--tehlike-acik satis-dugme--kucuk" title="${WebDil.t('Sepeti temizle (F3)')}">${WebDil.t('İptal et')} <span class="satis-kisayol">(F3)</span></button>
                </div>
                </div>
              </div>

              <div class="odeme-alt">
                <div id="pos-nakit" class="pos-nakit nakit-hesap" hidden>
                  ${dovizler.length ? `<select id="pos-doviz-cins" aria-label="${WebDil.t('Para birimi')}"><option value="">TL</option>${dovizler.map((c) => `<option value="${UI.esc(c)}">${UI.esc(c)} (kur ${UI.esc(dovizKurlari[c].kur)})</option>`).join('')}</select>` : ''}
                  <div class="nakit-satir">
                    <div class="nakit-kutu">
                      <label for="pos-nakit-alinan">${WebDil.t('Nakit Alınan')}</label>
                      <input id="pos-nakit-alinan" type="text" inputmode="decimal" data-sayi-alan="2" min="0" step="0.01" placeholder="0,00" />
                    </div>
                    <div class="nakit-kutu">
                      <span class="nakit-etiket">${WebDil.t('Para Üstü')}</span>
                      <p class="para-ustu para-ustu--bos" id="pos-para-ustu" aria-live="polite"></p>
                    </div>
                  </div>
                  <div class="banknot-cipler" role="group" aria-label="${WebDil.t('Hızlı tutar seçimi')}">
                    <button type="button" class="banknot" data-banknot="tam" title="Tam tutar (TL)">${WebDil.t('Tam')}</button>
                    <button type="button" class="banknot" data-banknot="200">200 ₺</button>
                    <button type="button" class="banknot" data-banknot="500">500 ₺</button>
                    <button type="button" class="banknot" data-banknot="1000">1.000 ₺</button>
                  </div>
                </div>

                <div class="odeme-sonuc">
                  <div class="net-toplam-kutu">
                    <span>${WebDil.t('Tahsil edilecek')}</span>
                    <strong id="sepet-toplam">${WebDil.t('0,00 TL')}</strong>
                  </div>
                  <button type="button" id="pos-tamamla" class="satis-dugme satis-dugme--buyuk" title="Ctrl+Enter" aria-keyshortcuts="Control+Enter"><span id="pos-tamamla-yazi">${WebDil.t('Satışı Tamamla')}</span></button>
                </div>
              </div>
            </aside>
          </div>

          <!-- Kısayol çubuğu: yalnız ekranda düğmesi olmayan işlemler; F3, F5, F8, F11, F12 ve Ctrl+Enter tuşları çalışmayı sürdürür -->
          <footer class="f-cubuk" aria-label="${WebDil.t('Klavye kısayolları')}">
            <button type="button" class="f-tus" data-ftus="F1"><kbd>F1</kbd> ${WebDil.t('Yardım')}</button>
            <button type="button" class="f-tus" data-ftus="F2"><kbd>F2</kbd> ${WebDil.t('Barkod Odağı')}</button>
            <button type="button" class="f-tus" data-ftus="F7"><kbd>F7</kbd> ${WebDil.t('Aynı etken madde')}</button>
          </footer>
        </div>
      `;
      UI.kasaUyarisi?.(container.querySelector('#pos-kasa-uyari'), ayarlar.kasa_kapali);
      UI.saatUyarisi?.(container.querySelector('#pos-saat-uyari'), ayarlar.saat_geride);

      sepetiCiz();
      const musteriInput = container.querySelector('#pos-musteri');
      const musteriSecici = window.UrunSecici.bagla(musteriInput.closest('[data-urun-secici]'));
      const aramaTablosu = container.querySelector('#arama-tbody');
      aramaSonuclariniCiz(aramaTablosu, []);
      await bekleyenleriEkle();

      let aktarim = null;
      const recete = window.EczamSecim?.receteAl?.();
      if (recete) {
        aktarim = recete.aktarim;
        document.getElementById('pos-recete').checked = true;
        document.getElementById('pos-recete-no').value = recete.no || '';
        for (const row of recete.rows) {
          try {
            const product = await Api.get('/api/ilaclar/' + row.id);
            if (product.stok < row.adet || sepet.some(k => k.ilac_id === row.id)) {
              UI.toast(product.ad + ' sepete eklenmedi. Stok ve tekrarlanan satırı kontrol edin.', 'error');
              continue;
            }
            if (!sepeteEkle(product)) continue;
            Object.assign(sepet.find(k => k.ilac_id === row.id), {adet: row.adet, kullanim: row.kullanim});
          } catch (err) { UI.toast(err.message, 'error'); }
        }
        sepetiCiz();
      }
      let aramaTimer;
      let arama = { q: '' };
      let karekodKuyrugu;
      const aramaInput = container.querySelector('#pos-arama');
      const kasaAcikMi = () => document.getElementById('pos-arama') === aramaInput;
      const guncelAramaMi = (istek) => istek === arama && kasaAcikMi() && aramaInput.value.trim() === istek.q;
      const ara = (istek) => {
        if (!guncelAramaMi(istek)) return [];
        // Kasa sadece ilk sayfayı çizer. Varsayılan 100 satırla toplam sayımını atla.
        const getir = (params) => Api.get('/api/ilaclar?' + new URLSearchParams(params));
        const metinAra = () => getir({ q: istek.q });
        istek.sonuc ??= (tamBarkodDeseni.test(istek.q)
          ? getir({ q: '', barkod: istek.q }).then((satirlar) =>
            satirlar.length || !guncelAramaMi(istek) ? satirlar : metinAra())
          : metinAra()).then((satirlar) => {
          if (!guncelAramaMi(istek)) return [];
          aramaSonuclariniCiz(aramaTablosu, satirlar);
          return satirlar;
        }).catch((err) => {
          istek.sonuc = null;
          if (guncelAramaMi(istek)) UI.toast(err.message, 'error');
          return [];
        });
        return istek.sonuc;
      };
      // Düz barkod: yanıt gelmeden sonraki kod okutulsa da bu ürün eklenir. Tam barkod bulunmazsa metin
      // sonuçları gösterilir; okutulan kod yerine benzer ürün eklenmez, bulunamayan kod söylenir.
      async function barkodIleEkle(q, istek, enterZamani) {
        let satirlar = await ara(istek);
        if (!guncelAramaMi(istek) && kasaAcikMi() && satirlar[0]?.barkod !== q) {
          try {
            satirlar = await Api.get('/api/ilaclar?' + new URLSearchParams({ q: '', barkod: q }));
          } catch (err) {
            UI.toast(`${q}: ${err.message}`, 'error');
            return;
          }
        }
        if (!kasaAcikMi()) return;
        if (satirlar[0]?.barkod === q) sepeteEkle(satirlar[0], enterZamani);
        else if (!satirlar.length && istek.sonuc !== null) {
          UI.toast(`${WebDil.t('Barkod bulunamadı, sepete eklenmedi')}: ${q}`, 'error');
          urunEylemi({ mesaj: `${WebDil.t('Barkod bulunamadı')}: ${q}`, ad: `Barkod ${q}`, barkod: q });
        }
      }
      function aramayiSifirla(q) {
        clearTimeout(aramaTimer);
        arama = { q };
        sonAramaSonuclari = [];
        aramaTablosu.replaceChildren();
      }
      aramaInput.addEventListener('input', () => {
        const q = aramaInput.value.trim();
        aramayiSifirla(q);
        if (!q) aramaSonuclariniCiz(aramaTablosu, []);
        else if (!UI.karekodaBenziyor(q)) {
          const istek = arama;
          aramaTimer = setTimeout(() => ara(istek), 80);
        }
      });
      aramaInput.addEventListener('keydown', async (e) => {
        if (e.key !== 'Enter' || e.ctrlKey || e.isComposing) return;
        const q = aramaInput.value.trim();
        if (!q) return;
        e.preventDefault();
        if (arama.q !== q) aramayiSifirla(q);
        const istek = arama;
        if (istek.enterBekliyor || e.repeat) return;
        clearTimeout(aramaTimer);
        enterIsaretle(e.timeStamp);
        // Okutmalar tek sırada işlenir: yeni okutma öncekini iptal etmez, sıra bitmeden satış tamamlanmaz.
        const sirayaAl = async (is) => {
          const tamamla = container.querySelector('#pos-tamamla');
          tamamla.disabled = true;
          const siradaki = Promise.resolve(karekodKuyrugu).then(is);
          karekodKuyrugu = siradaki;
          try {
            await siradaki;
          } finally {
            if (karekodKuyrugu === siradaki) {
              karekodKuyrugu = undefined;
              tamamla.disabled = false;
            }
          }
        };
        if (UI.karekodaBenziyor(q)) {
          aramaInput.value = '';
          aramayiSifirla('');
          aramaSonuclariniCiz(aramaTablosu, []);
          await sirayaAl(() => karekodIleEkle(q, e.timeStamp, kasaAcikMi));
          return;
        }
        // Yazı seçili kalır: okuyucu sonraki kodu bunun üstüne yazar, kodlar birbirine eklenmez.
        aramaInput.select();
        if (tamBarkodDeseni.test(q)) {
          istek.enterBekliyor = true;
          try {
            await sirayaAl(() => barkodIleEkle(q, istek, e.timeStamp));
          } finally {
            istek.enterBekliyor = false;
          }
          return;
        }
        istek.enterBekliyor = true;
        try {
          const [ilk] = await ara(istek);
          if (ilk && guncelAramaMi(istek)) sepeteEkle(ilk, e.timeStamp);
          else if (!ilk && guncelAramaMi(istek) && istek.sonuc !== null) urunEylemi({ mesaj: `${WebDil.t('Ürün bulunamadı')}: ${q}`, ad: q.slice(0, 200) });
        } finally {
          istek.enterBekliyor = false;
        }
      });

      // Kayıt ya da pencere bitince okuyucu yeniden arama kutusuna yazar
      const aramayaDon = () => { if (kasaAcikMi()) aramaInput.focus({ preventScroll: true }); };

      async function yeniUrunPenceresi({ barkod }) {
        const titck = await Api.get('/api/titck/barkod/' + encodeURIComponent(barkod)).catch(() => null);
        if (!kasaAcikMi()) return;
        const modal = UI.openModal(`
          <h3>${WebDil.t('Yeni ürün ekle')}</h3>
          <form id="pos-yeni-urun">
            ${titck ? `<p class="form-ipucu">${WebDil.t('Ürün adı TİTCK listesinden dolduruldu.')}</p>` : ''}
            <div class="form-grid">
              <div><label>${WebDil.t('Barkod')}<input name="barkod" value="${UI.esc(barkod)}" readonly /></label></div>
              <div><label>${WebDil.t('Ürün adı')}<input name="ad" value="${UI.esc(titck?.ad || '')}" maxlength="200" required /></label></div>
              <div><label>${WebDil.t('Satış fiyatı (TL)')}<input name="satis_fiyati" type="text" inputmode="decimal" data-sayi-alan="2" min="0.01" step="0.01" required /></label></div>
              <div><label>${WebDil.t('Raftaki adet')}<input name="stok" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" step="1" value="1" required /></label></div>
            </div>
            <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${WebDil.t('Vazgeç')}</button><button type="submit">${WebDil.t('Ekle ve sepete at')}</button></div>
          </form>`, { ilkOdak: titck ? '[name="satis_fiyati"]' : '[name="ad"]', kapaninca: aramayaDon });
        modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
        modal.querySelector('form').addEventListener('submit', UI.kilitli(async (e) => {
          const f = e.target.elements;
          const ad = f.ad.value.trim();
          const fiyat = Number(f.satis_fiyati.value);
          const adet = Number(f.stok.value);
          try {
            let id;
            if (titck && !titck.katalogda && ad === titck.ad) {
              id = (await Api.post('/api/titck/urune-ekle', { barkod, satis_fiyati: fiyat })).id;
              await Api.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet, aciklama: 'Kasadan yeni ürün' });
            } else {
              id = (await Api.post('/api/ilaclar', { ad, barkod, satis_fiyati: fiyat, stok: adet })).id;
            }
            const urun = await Api.get('/api/ilaclar/' + id);
            UI.closeModal(modal);
            SayfaIsleri.yayinla({ tur: 'ilac' });
            document.getElementById('pos-eylem').hidden = true;
            if (sepeteEkle(urun)) UI.toast(`${urun.ad} ${WebDil.t('eklendi ve sepete atıldı')}`, 'success');
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
      }

      const eylemKutusu = container.querySelector('#pos-eylem');
      eylemKutusu.addEventListener('click', UI.kilitli(async (e) => {
        const eylem = e.target.closest('[data-eylem]')?.dataset.eylem;
        if (!eylem) return;
        const urun = eylemKutusu.urun;
        aramayaDon();
        if (eylem === 'yeni') return yeniUrunPenceresi(urun);
        const musteriId = musteriInput.value;
        try {
          await Api.post('/api/istekler', {
            ilac_id: urun.ilacId,
            urun_adi: urun.ad,
            ...(musteriId ? { musteri_id: Number(musteriId) } : { musteri_adi: 'Kasadan eksik' })
          });
          if (eylemKutusu.urun === urun) eylemKutusu.hidden = true;
          UI.toast(`${urun.ad}: ${WebDil.t('eksik defterine eklendi')}`, 'success');
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));

      container.querySelectorAll('[data-hizli]').forEach((b) =>
        b.addEventListener('click', () => {
          const u = hizliUrunler.find((x) => x.id === Number(b.dataset.hizli));
          if (u) sepeteEkle(u);
        })
      );

      // Kasadan cikmadan hizli musteri kaydi: ad ve telefon yeterli
      document.getElementById('pos-musteri-ekle').addEventListener('click', UI.kilitli(() => {
        const modal = UI.openModal(`
          <h3>${WebDil.t("Hızlı Müşteri Ekle")}</h3>
          <form id="hizli-musteri-form">
            <div class="form-grid">
              <div><label>${WebDil.t("Ad Soyad")}</label><input name="ad_soyad" required autofocus /></div>
              <div><label>${WebDil.t("Telefon")}</label><input name="telefon" inputmode="tel" /></div>
            </div>
            <div><label><input type="checkbox" name="ileti_izni" style="width:auto" /> ${WebDil.t("Kampanya SMS'i almayı kabul ediyor (İYS)")}</label></div>
            <p class="form-ipucu">Diğer bilgiler (doğum tarihi, sağlık notu) sonradan Müşteriler sayfasından eklenebilir.</p>
            <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${WebDil.t("Vazgeç")}</button><button type="submit">${WebDil.t("Kaydet ve Seç")}</button></div>
          </form>`);
        modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
        modal.querySelector('#hizli-musteri-form').addEventListener('submit', UI.kilitli(async (e) => {
          e.preventDefault();
          const f = e.target;
          try {
            const m = await Api.post('/api/musteriler', { ad_soyad: f.ad_soyad.value, telefon: f.telefon.value || null, ileti_izni: f.ileti_izni.checked });
            musteriSecici.sec(m);
            UI.closeModal(modal);
            UI.toast(`${m.ad_soyad} eklendi ve seçildi`, 'success');
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
      }));

      aramaTablosu.addEventListener('click', (e) => {
        const muadilBtn = e.target.closest('[data-muadil]');
        if (muadilBtn) {
          muadilleriGoster(Number(muadilBtn.dataset.muadil));
          return;
        }
        const tr = e.target.closest('tr[data-id]');
        if (!tr) return;
        const ilac = sonAramaSonuclari.find((i) => i.id === Number(tr.dataset.id));
        if (!ilac) return;
        sepeteEkle(ilac);
        // Fareyle seçince okuyucu yeniden arama kutusuna yazsın; dokunmatikte ekran klavyesi açılmasın
        if (window.matchMedia('(pointer: fine)').matches) {
          aramaInput.focus({ preventScroll: true });
          aramaInput.select();
        }
      });

      document.getElementById('pos-sepet-cubuk').addEventListener('click', () => {
        document.getElementById('pos-sepet')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      });

      const odemeArayuzunuEsitle = () => {
        const odeme = document.getElementById('pos-odeme').value;
        tamamlaYaz();
        const receteAcik = document.getElementById('pos-recete').checked;
        const sigortaAcik = Boolean(document.getElementById('pos-sigorta')?.open && document.getElementById('pos-sigorta-kurum')?.value);
        container.querySelectorAll('.odeme-sec[data-odeme-sec]').forEach((b) => {
          const aktif = b.dataset.odemeSec === odeme;
          b.classList.toggle('aktif', aktif);
          b.setAttribute('aria-checked', String(aktif));
          b.tabIndex = aktif ? 0 : -1;
        });
        const aktifTur = receteAcik || odeme === 'sgk'
          ? 'sgk'
          : odeme === 'veresiye'
            ? 'veresiye'
            : sigortaAcik
              ? 'ozel_sigorta'
              : 'perakende';
        container.querySelectorAll('.segman-oge[data-satis-tur]').forEach((b) => {
          const aktif = b.dataset.satisTur === aktifTur;
          b.classList.toggle('aktif', aktif);
          b.setAttribute('aria-selected', String(aktif));
        });
        const rozet = document.getElementById('pos-tahsilat-rozet');
        if (rozet) {
          const etiketler = {
            sgk: WebDil.t('SGK Reçete'),
            veresiye: WebDil.t('Veresiye'),
            karma: WebDil.t('Parçalı Ödeme'),
            kredi_karti: WebDil.t('Kredi Kartı'),
            nakit: receteAcik ? WebDil.t('SGK + Nakit') : WebDil.t('Perakende')
          };
          rozet.textContent = etiketler[odeme] || WebDil.t('Perakende');
        }
      };

      container.querySelector('#pos-ekle-btn')?.addEventListener('click', () => {
        aramaInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      });

      container.querySelector('#pos-hizli-toggle')?.addEventListener('click', (e) => {
        const kutu = document.getElementById('pos-hizli-kutu');
        if (!kutu) return;
        kutu.hidden = !kutu.hidden;
        e.currentTarget.setAttribute('aria-expanded', String(!kutu.hidden));
      });

      container.querySelectorAll('.segman-oge[data-satis-tur]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tur = btn.dataset.satisTur;
          const odemeEl = document.getElementById('pos-odeme');
          const receteEl = document.getElementById('pos-recete');
          if (tur === 'perakende') {
            receteEl.checked = false;
            if (odemeEl.value === 'sgk' || odemeEl.value === 'veresiye') odemeEl.value = 'nakit';
          } else if (tur === 'sgk') {
            receteEl.checked = true;
            odemeEl.value = 'sgk';
          } else if (tur === 'veresiye') {
            odemeEl.value = 'veresiye';
          } else if (tur === 'ozel_sigorta') {
            const sig = document.getElementById('pos-sigorta');
            if (sig) {
              sig.open = true;
              document.getElementById('pos-sigorta-kurum')?.focus();
            } else {
              UI.toast(WebDil.t('Tanımlı özel sigorta kurumu yok'), 'error');
            }
          }
          recetePaneliniGuncelle();
          karmaGuncelle();
          odemeArayuzunuEsitle();
          onizlemeGuncelle();
        });
      });

      container.querySelectorAll('.odeme-sec[data-odeme-sec]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const odemeEl = document.getElementById('pos-odeme');
          odemeEl.value = btn.dataset.odemeSec;
          odemeEl.dispatchEvent(new Event('change', { bubbles: true }));
        });
      });
      container.querySelector('.odeme-secenekleri').addEventListener('keydown', (e) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const dugmeler = [...container.querySelectorAll('.odeme-sec[data-odeme-sec]')];
        const mevcut = dugmeler.indexOf(e.target);
        const adim = ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1;
        const idx = e.key === 'Home' ? 0 : e.key === 'End' ? dugmeler.length - 1 : (mevcut + adim + dugmeler.length) % dugmeler.length;
        dugmeler[idx].focus();
        dugmeler[idx].click();
      });

      container.querySelectorAll('.banknot[data-banknot]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const inp = document.getElementById('pos-nakit-alinan');
          if (!inp) return;
          const doviz = document.getElementById('pos-doviz-cins');
          if (doviz) doviz.value = '';
          const val = btn.dataset.banknot === 'tam' ? odenecekTutar().toFixed(2) : btn.dataset.banknot;
          inp.value = val;
          paraUstuGuncelle();
        });
      });

      document.getElementById('sepet-liste').addEventListener('input', (e) => {
        if (e.target.classList.contains('sepet-kullanim')) {
          sepet[Number(e.target.dataset.idx)].kullanim = e.target.value;
          return;
        }
        if (!e.target.classList.contains('sepet-adet')) return;
        const idx = Number(e.target.dataset.idx);
        if (e.target.value === '') return; // silip yeniden yazarken 1'e dönmesin; boş bırakılırsa çıkışta eski adet gelir
        let val = Number(e.target.value) || 1;
        val = Math.max(1, Math.min(val, sepet[idx].mevcutStok));
        sepet[idx].adet = val;
        sepetiCiz({ kirpmadan: true });
        // Liste yeniden çizildi: yazmaya devam edebilmek için odak yeni adet kutusuna döner
        const yeniKutu = document.querySelector(`#sepet-liste .sepet-adet[data-idx="${idx}"]`);
        if (yeniKutu) {
          yeniKutu.focus();
          yeniKutu.setSelectionRange(yeniKutu.value.length, yeniKutu.value.length);
        }
      });
      // Yazılan adet alandan çıkınca kesinleşir; ara değerler (12 -> 1 -> 13) okutulan seriyi silmez. Satış gönderilirken de kırpılır.
      document.getElementById('sepet-liste').addEventListener('focusout', (e) => {
        if (sepetCiziliyor || !e.target.classList?.contains('sepet-adet')) return;
        if (SayiAlani.hatali(e.target)) return; // okunamayan yazım kırmızı kalır, eski adet sessizce geri gelmez
        if (karekodlariAdedeKirp() || e.target.value === '') sepetiCiz({ kirpmadan: true });
      });

      document.getElementById('sepet-liste').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (btn) {
          const idx = Number(btn.dataset.idx);
          const kalem = sepet[idx];
          if (!kalem) return;
          if (btn.dataset.action === 'cikar') {
            sepet.splice(idx, 1);
            sepetKarekod = sepetKarekod.filter((k) => sepet.some((s) => s.ilac_id === k.ilac_id));
            sepetiCiz();
          } else if (btn.dataset.action === 'azalt') {
            if (kalem.adet > 1) {
              kalem.adet -= 1;
              sepetiCiz();
            }
          } else if (btn.dataset.action === 'artir') {
            if (kalem.adet < kalem.mevcutStok) {
              kalem.adet += 1;
              sepetiCiz();
            } else {
              UI.toast(WebDil.t('Stok sınırına ulaşıldı'), 'error');
            }
          } else if (btn.dataset.action === 'muadil') {
            muadilleriGoster(kalem.ilac_id, kalem);
          }
          return;
        }
        const tr = e.target.closest('tr.cart-item[data-idx]');
        if (tr) {
          seciliSatirIdx = Number(tr.dataset.idx);
          seciliSatirGuncelle();
        }
      });

      document.getElementById('pos-indirim').addEventListener('input', () => sepetiCiz());
      container.querySelectorAll('[data-indirim-sec]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const inp = document.getElementById('pos-indirim');
          inp.value = Math.min(Number(inp.max), Math.max(0, Number(btn.dataset.indirimSec)));
          inp.dispatchEvent(new Event('input', { bubbles: true }));
        });
      });
      document.getElementById('pos-odeme').addEventListener('change', () => {
        karmaGuncelle();
        odemeArayuzunuEsitle();
        onizlemeGuncelle();
      });
      document.getElementById('pos-recete').addEventListener('change', () => {
        recetePaneliniGuncelle();
        odemeArayuzunuEsitle();
        onizlemeGuncelle();
      });
      odemeArayuzunuEsitle();
      let puanZamanlayici;
      document.getElementById('pos-puan-kullan').addEventListener('input', () => {
        clearTimeout(puanZamanlayici);
        puanZamanlayici = setTimeout(onizlemeGuncelle, 250);
      });
      document.getElementById('pos-puan-tumu').addEventListener('click', () => {
        const inp = document.getElementById('pos-puan-kullan');
        inp.value = inp.max || 0;
        onizlemeGuncelle();
      });
      document.getElementById('pos-karma-nakit').addEventListener('input', karmaGuncelle);
      const cekUygula = async () => {
        const kod = document.getElementById('pos-cek-kod').value.trim();
        if (!kod) return;
        try {
          hediyeCek = await Api.get(`/api/hediye-cekleri/kod/${encodeURIComponent(kod)}`);
          UI.toast(`${WebDil.t("Hediye çeki bakiyesi")}: ${UI.tl(hediyeCek.bakiye)}`, 'success');
        } catch (err) {
          hediyeCek = null;
          UI.toast(err.message, 'error');
        }
        paraUstuGuncelle();
        karmaGuncelle();
      };
      document.getElementById('pos-cek-uygula').addEventListener('click', cekUygula);
      document.getElementById('pos-cek-kod').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          cekUygula();
        }
      });
      document.getElementById('pos-cek-bilgi').addEventListener('click', (e) => {
        if (e.target.id !== 'pos-cek-kaldir') return;
        hediyeCek = null;
        document.getElementById('pos-cek-kod').value = '';
        paraUstuGuncelle();
        karmaGuncelle();
      });
      document.getElementById('pos-nakit-alinan').addEventListener('input', paraUstuGuncelle);
      document.getElementById('pos-doviz-cins')?.addEventListener('change', paraUstuGuncelle);
      const sigortaGuncelle = () => {
        sigortaBilgisiCiz();
        paraUstuGuncelle();
        karmaGuncelle();
        odemeArayuzunuEsitle();
      };
      document.getElementById('pos-sigorta-kurum')?.addEventListener('change', sigortaGuncelle);
      document.getElementById('pos-sigorta-tutar')?.addEventListener('input', sigortaGuncelle);

      musteriInput.addEventListener('change', async () => {
        const id = musteriInput.value;
        document.getElementById('pos-puan-kullan').value = 0;
        onayliSepet = null;
        onizlemeGuncelle();
        const uyariDiv = document.getElementById('pos-saglik-uyarisi');
        etkilesimKontrolEt();
        uyariDiv.innerHTML = '';
        if (id) {
          const detay = await Api.get('/api/musteriler/' + id).catch(() => null);
          if (!detay || !musteriInput.isConnected || musteriInput.value !== id) return;
          if (detay.saglik_notu) uyariDiv.innerHTML = `<p style="background:var(--danger-soft);color:var(--danger);padding:8px 10px;border-radius:var(--radius-sm);font-size:12px;margin-top:6px">${UI.esc(detay.saglik_notu)}</p>`;
          if (detay.veresiye_bakiyesi > 0 || detay.veresiye_limiti != null) {
            uyariDiv.insertAdjacentHTML(
              'beforeend',
              `<p class="pos-cari-bilgi">${WebDil.t("Veresiye borcu:")} <b>${UI.esc(UI.tl(detay.veresiye_bakiyesi))}</b>${
                detay.veresiye_limiti != null ? ` · Limit: ${UI.esc(UI.tl(detay.veresiye_limiti))}` : ''
              }${detay.veresiye_bakiyesi > 0 ? ` <button type="button" class="satis-dugme satis-dugme--ikincil satis-dugme--kucuk" data-tahsilat>${WebDil.t('Tahsilat al')}</button>` : ''}</p>`
            );
            uyariDiv.querySelector('[data-tahsilat]')?.addEventListener('click', UI.kilitli(async () => {
              try {
                await window.sayfaBetiginiYukle('veresiye');
                if (!kasaAcikMi()) return;
                await window.VeresiyeHesabi(id, () => musteriInput.dispatchEvent(new Event('change')), yonetimYetkisi,
                  { tahsilattaKapat: true, kapaninca: aramayaDon });
              } catch (err) {
                UI.toast(err.message, 'error');
              }
            }));
          }
        }
      });

      async function fiyatlariYenile() {
        await Promise.all(sepet.map(async (k) => {
          const urun = await Api.get('/api/ilaclar/' + k.ilac_id).catch(() => null);
          if (urun) Object.assign(k, { satis_fiyati: urun.satis_fiyati, mevcutStok: urun.stok });
        }));
        if (!kasaAcikMi()) return;
        sepetiCiz();
        await onizlemeIste?.hemen(3000);
      }

      let satisSuruyor = false;
      const tamamlaDugmesi = document.getElementById('pos-tamamla');
      tamamlaDugmesi.addEventListener('click', UI.kilitli(async () => {
        if (satisSuruyor || karekodKuyrugu) return;
        satisSuruyor = true;
        tamamlaDugmesi.disabled = true;
        tamamlaDugmesi.setAttribute('aria-busy', 'true');
        try {
          if (sepet.length === 0) {
            UI.toast(WebDil.t("Sepet boş"), 'error');
            return;
          }
          if (SayiAlani.engel(container)) return;
          const indirimDurumu = indirimDurumunuGuncelle();
          if (indirimDurumu.asim) {
            UI.toast(`Bu rol için en çok %${indirimDurumu.limit} indirim`, 'error');
            document.getElementById('pos-indirim')?.focus();
            return;
          }
          // Tahsil edilecek tutarın basıldığı andaki hali
          const gorulen = Math.round(odenecekTutar() * 100);
          // Bekleyen uyarı ve toplam sorgusu varsa kısa süre beklenir; yanıt gelmese de satış sürer
          await Promise.all([etkilesimIste?.hemen(1500), onizlemeIste?.hemen(1500)]);
          // Bekleyen kampanya ya da puan hesabı tutarı düşürdüyse ekrandaki yeni tutar gider; yükseldiyse sunucu satışı durdurur
          const gosterilen = Math.min(gorulen, Math.round(odenecekTutar() * 100));
          const musteriId = document.getElementById('pos-musteri').value;
          const odemeTipi = document.getElementById('pos-odeme').value;
          // Yazılan nakit tutardan azsa satış durur; kutu boşsa sorulmaz
          const alinanTl = odemeTipi === 'nakit' ? alinanTlKurus() : null;
          const eksik = alinanTl === null ? 0n : paraOlcekle(odenecekTutar()) - alinanTl;
          if (eksik > 0n) {
            UI.toast(WebDil.t('{tutar} eksik', { tutar: kurusTl(eksik) }), 'error');
            document.getElementById('pos-nakit-alinan').focus();
            return;
          }
          const imza = sepetImzasi();
          if (onayliSepet !== imza && sonEtkilesim?.anahtar === etkilesimAnahtari() && window.EczamSatisOnayi.ciddiVar(sonEtkilesim)) {
            if (!(await window.EczamSatisOnayi.ciddiSor(sonEtkilesim))) return;
            onayliSepet = imza;
          }
          let odemeler;
          if (odemeTipi === 'karma') {
            const nakit = Math.round((Number(document.getElementById('pos-karma-nakit').value) || 0) * 100) / 100;
            const kart = Math.round((odenecekTutar() - nakit) * 100) / 100;
            if (nakit <= 0 || kart <= 0) {
              UI.toast(WebDil.t("Bölünmüş ödemede nakit tutarı 0 ile toplam arasında olmalı"), 'error');
              document.getElementById('pos-karma-nakit').focus();
              return;
            }
            odemeler = [
              { odeme_tipi: 'nakit', tutar: nakit },
              { odeme_tipi: 'kredi_karti', tutar: kart }
            ];
          }
          if (odemeTipi === 'veresiye' && !musteriId) {
            UI.toast(WebDil.t("Veresiye satış için müşteri seçin"), 'error');
            document.getElementById('pos-musteri-ara').focus();
            return;
          }
          const sgkRecete = document.getElementById('pos-recete').checked;

          let govde;
          try {
            window.OkutmaYonlendirici?.beklet();
            govde = {
              gosterilen_toplam_kurus: gosterilen,
              ...(onayliSepet === imza ? { ciddi_etkilesim_onayi: true } : {}),
              yerel_aktarim_id: aktarim,
              musteri_id: musteriId || null,
              odeme_tipi: odemeTipi,
              sgk_recete: sgkRecete,
              indirim_yuzdesi: indirimYuzdesiOku(),
              odemeler,
              ...(hediyeCek ? { hediye_ceki_kodu: hediyeCek.kod, hediye_ceki_tutari: cekTutari() } : {}),
              ...(sigortaTutari() > 0
                ? { sigorta_kurum_id: Number(document.getElementById('pos-sigorta-kurum').value), sigorta_tutari: sigortaTutari(), sigorta_provizyon: document.getElementById('pos-sigorta-provizyon').value.trim() || null }
                : {}),
              ...(odemeTipi === 'nakit' && secilenDoviz() && Number(document.getElementById('pos-nakit-alinan').value) > 0
                ? { doviz: { cins: secilenDoviz().cins, tutar: Number(document.getElementById('pos-nakit-alinan').value) } }
                : {}),
              puan_kullan: Number(document.getElementById('pos-puan-kullan').value) || 0,
              ...(document.getElementById('pos-recete-panel').hidden
                ? {}
                : {
                    recete_no: document.getElementById('pos-recete-no').value || null,
                    recete_turu: document.getElementById('pos-recete-turu').value || null,
                    doktor_adi: document.getElementById('pos-doktor').value || null,
                    recete_tarihi: document.getElementById('pos-recete-tarihi').value || null,
                    hasta_tc: document.getElementById('pos-hasta-tc').value || null
                  }),
              karekodlar: (karekodlariAdedeKirp(), sepetKarekod.filter((k) => sepet.some((s) => s.ilac_id === k.ilac_id)).map((k) => k.kod)),
              kalemler: sepet.map((k) => ({ ilac_id: k.ilac_id, adet: k.adet, kullanim: k.kullanim || null, oneri: k.oneri ? 1 : undefined }))
            };
            let satis;
            try {
              satis = await Api.post('/api/satislar', govde);
            } catch (err) {
              if (err.data?.kod !== 'ciddi_etkilesim') throw err;
              if (!(await window.EczamSatisOnayi.ciddiSor(err.data))) {
                window.OkutmaYonlendirici?.sonuncuyuBirak();
                return;
              }
              onayliSepet = imza;
              satis = await Api.post('/api/satislar', { ...govde, ciddi_etkilesim_onayi: true });
            }
            onayliSepet = null;
            sepetKarekod = [];
            UI.kasaUyarisi?.(container.querySelector('#pos-kasa-uyari'), satis.kasa_kapali);

            const uyariMetni = satis.kritik_stok_uyarisi.length
              ? '<p style="color:var(--warning)">Uyarı: ' +
                satis.kritik_stok_uyarisi.map((u) => `${UI.esc(u.ad)} (kalan: ${UI.esc(u.kalan_stok)})`).join(', ') +
                ' kritik stok seviyesinde.</p>'
              : '';

            const geriCagirmaMetni = (satis.uyarilar || []).map((u) => `<p class="satis-geri-cagirma" role="alert"><span class="badge danger">${WebDil.t('Geri çağırma')}</span> ${UI.esc(u.mesaj)}</p>`).join('');

            const modal = SayfaIsleri.pencereAc(container, `
              ${geriCagirmaMetni}
              <div id="fis-icerik">
                <h3>Satış Tamamlandı #${UI.esc(satis.id)}</h3>
                ${window.SatisFisi.govde(satis)}
                ${uyariMetni}
                ${satis.kasa_kapali ? `<p class="pos-cari-bilgi">${UI.esc(UI.kasaMetni())}</p>` : ''}
              </div>
              <div class="modal-actions" style="flex-wrap:wrap"><button class="secondary" data-action="not">${WebDil.t("Kullanım notu gönder")}</button><button class="secondary" data-action="fatura">${WebDil.t("e-Arşiv fatura")}</button><button class="secondary" data-action="etiket">${WebDil.t("Kullanım etiketi")}</button>${['admin', 'eczaci'].includes(ctx?.user?.rol) ? `<button class="secondary" data-action="belgeler">${WebDil.t('Belgeler')}</button>` : ''}<button class="secondary" data-action="yazdir">${WebDil.t("Fiş Yazdır")}</button><button data-action="kapat">${WebDil.t("Tamam")}</button></div>
            `, { ilkOdak: '[data-action="kapat"]', kapaninca: () => { if (window.matchMedia('(pointer: fine)').matches) window.OkutmaYonlendirici?.kutu()?.focus({ preventScroll: true }); } });
            modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
            modal.querySelector('[data-action="belgeler"]')?.addEventListener('click', () => {
              UI.closeModal(modal);
              window.EczamBelgeler.ac('recete', satis.id);
            });
            modal.querySelector('[data-action="yazdir"]').addEventListener('click', () => window.print());
            modal.querySelector('[data-action="not"]').addEventListener('click', () => hastaNotuGonder(satis.id));
            modal.querySelector('[data-action="fatura"]').addEventListener('click', async () => {
              UI.closeModal(modal);
              try {
                const musteri = satis.musteri_id ? await Api.get('/api/musteriler/' + satis.musteri_id) : null;
                await EczamEArsiv.faturaAc(satis.id, musteri);
              } catch (err) {
                UI.toast(err.message, 'error');
              }
            });
            modal.querySelector('[data-action="etiket"]').addEventListener('click', () => {
              UI.closeModal(modal);
              kullanimEtiketleriAc(satis.id);
            });

            tesekkurZamani = Date.now();
            musteriEkraninaGonder({ durum: 'tesekkur', kalemler: [], toplam: satis.toplam_tutar });
            UI.toast(WebDil.t("Satış tamamlandı"), 'success');
            await SayfaIsleri.izle(container, () => view.render(container, ctx), false);
          } catch (err) {
            // Satış olmadıysa beklerken okutulan kod eski sepete eklenmez; kutuda yazılı kalır
            window.OkutmaYonlendirici?.sonuncuyuBirak();
            // Kurum payı ya da çek yeni tutarı aşarsa sunucu tutardan önce 400 döner: fiyatlar yine yenilenir
            const tutarDegisti = err.data?.kod === 'tutar_degisti';
            if (tutarDegisti || (err.status === 400 && (govde?.hediye_ceki_kodu || govde?.sigorta_kurum_id))) {
              await fiyatlariYenile();
              const yeni = err.data?.yeni_tutar_kurus ?? Math.round(odenecekTutar() * 100);
              if (tutarDegisti || yeni !== gosterilen) {
                const karma = govde.odeme_tipi === 'karma';
                // Parçalar eski tutara göre girildi: yeniden sorulur
                if (karma) {
                  document.getElementById('pos-karma-nakit').value = '';
                  karmaGuncelle();
                }
                window.EczamSatisOnayi.tutarDegisti(gosterilen, yeni, karma ? 'Nakit tutarını yeniden yazın.' : '');
                return;
              }
            }
            UI.toast(err.message, 'error');
          }
        } finally {
          satisSuruyor = false;
          tamamlaDugmesi.disabled = false;
          tamamlaDugmesi.removeAttribute('aria-busy');
        }
      }));

      const bekleyenSayisiniGuncelle = async () => {
        const liste = await Api.get('/api/satislar/bekleyen').catch(() => []);
        const el = document.getElementById('pos-bekleyen-sayi');
        if (el) {
          el.textContent = liste.length;
          el.className = 'badge ' + (liste.length ? 'warn' : 'muted');
        }
        return liste;
      };
      bekleyenSayisiniGuncelle();

      // Ana sayfadaki "Satışa ürün ekle" kutusundan seçilen ürünler sepete bir kez aktarılır
      // (fiyat ve stok satış sırasında sunucuda yine doğrulanır)
      try {
        const ham = sessionStorage.getItem('eczam-satisa-ekle');
        if (ham) {
          sessionStorage.removeItem('eczam-satisa-ekle');
          const liste = JSON.parse(ham);
          if (Array.isArray(liste)) {
            for (const u of liste.slice(0, 50)) {
              if (!u || !Number.isInteger(u.id) || typeof u.ad !== 'string') continue;
              const adet = Math.min(99, Math.max(1, Number.parseInt(u.adet, 10) || 1));
              for (let i = 0; i < adet; i++) sepeteEkle({ ...u, satis_fiyati: Number(u.satis_fiyati) || 0, stok: Number(u.stok) || 0 });
            }
          }
        }
      } catch { /* Bozuk kayit yok sayilir */ }

      document.getElementById('pos-musteri-ekrani').addEventListener('click', async () => {
        let a;
        try {
          a = await Api.get('/api/musteri-ekrani/anahtar');
        } catch (err) {
          return UI.toast('Müşteri ekranını yönetici ya da eczacı kurar: ' + err.message, 'error');
        }
        const adres = `${location.origin}/musteri-ekrani.html#${a.anahtar}`;
        const modal = UI.openModal(`
          <h3 style="margin-top:0">${WebDil.t("Müşteri ekranı")}</h3>
          <p>İkinci monitör için <b>${WebDil.t("Bu bilgisayarda aç")}</b> deyin ve açılan pencereyi müşteriye dönük ekrana taşıyıp tam ekran yapın (F11). Tezgâhtaki tablette ise aşağıdaki adresi açın (tablet aynı ağda olmalı; adresteki <i>localhost</i> yerine bu bilgisayarın ağ adresi yazılır).</p>
          <input id="me-adres" readonly value="${UI.esc(adres)}" style="width:100%" />
          <p class="form-ipucu">Ekranda yalnızca ürünler ve tutar görünür; müşteri adı gösterilmez. Adres gizlidir; değiştirmek için "Yeni adres" deyin (eski ekranlar kapanır).</p>
          <div class="modal-actions"><button class="secondary" data-a="yeni">${WebDil.t("Yeni adres")}</button><button class="secondary" data-a="kopyala">${WebDil.t("Adresi kopyala")}</button><button data-a="ac">${WebDil.t("Bu bilgisayarda aç")}</button></div>`);
        modal.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-a]');
          if (!b) return;
          if (b.dataset.a === 'ac') window.open(modal.querySelector('#me-adres').value, 'eczam-musteri-ekrani', 'popup,width=1024,height=700');
          if (b.dataset.a === 'kopyala') {
            try {
              await navigator.clipboard.writeText(modal.querySelector('#me-adres').value);
              UI.toast(WebDil.t("Adres kopyalandı"), 'success');
            } catch {
              modal.querySelector('#me-adres').select();
            }
          }
          if (b.dataset.a === 'yeni') {
            const y = await Api.get('/api/musteri-ekrani/anahtar?yenile=1');
            modal.querySelector('#me-adres').value = `${location.origin}/musteri-ekrani.html#${y.anahtar}`;
          }
        });
      });

      const sepetiAskiyaYaz = (etiket) => Api.post('/api/satislar/bekleyen', {
        etiket,
        veri: {
          sepet,
          karekodlar: (karekodlariAdedeKirp(), sepetKarekod.filter((k) => sepet.some((s) => s.ilac_id === k.ilac_id))),
          yerel_aktarim_id: aktarim,
          recete_no: document.getElementById('pos-recete-no').value,
          recete_turu: document.getElementById('pos-recete-turu').value,
          doktor_adi: document.getElementById('pos-doktor').value,
          recete_tarihi: document.getElementById('pos-recete-tarihi').value,
          // Bekleyenleri bütün kasalar okur: TC yazılmaz, sepet açılınca yeniden istenir
          hasta_tc_istenir: Boolean(document.getElementById('pos-hasta-tc').value),
          musteri_id: document.getElementById('pos-musteri').value || null,
          odeme_tipi: document.getElementById('pos-odeme').value,
          indirim_yuzdesi: indirimYuzdesiOku(),
          puan_kullan: Number(document.getElementById('pos-puan-kullan').value) || 0,
          sgk_recete: document.getElementById('pos-recete').checked,
          hediye_ceki_kodu: hediyeCek?.kod || null,
          sigorta: document.getElementById('pos-sigorta-kurum')?.value
            ? {
                kurum_id: document.getElementById('pos-sigorta-kurum').value,
                tutar: document.getElementById('pos-sigorta-tutar').value,
                provizyon: document.getElementById('pos-sigorta-provizyon').value
              }
            : null
        }
      });

      // Sepete ait her alan boşalır; sonraki sepete müşteri, çek, reçete, ödeme ya da alınan nakit kalmaz
      const kasayiBosalt = () => {
        sepet = [];
        sepetKarekod = [];
        aktarim = null; // yeni sepet eskisinin kaydı sanılmasın
        hediyeCek = null;
        onayliSepet = null;
        for (const id of ['pos-recete-no', 'pos-doktor', 'pos-recete-tarihi', 'pos-hasta-tc', 'pos-cek-kod', 'pos-nakit-alinan', 'pos-karma-nakit',
          'pos-doviz-cins', 'pos-sigorta-kurum', 'pos-sigorta-tutar', 'pos-sigorta-provizyon', 'pos-arama']) {
          const alan = document.getElementById(id);
          if (alan) alan.value = '';
        }
        const tur = document.getElementById('pos-recete-turu');
        tur.selectedIndex = 0;
        delete tur.dataset.otomatik;
        document.getElementById('pos-recete').checked = false;
        document.getElementById('pos-odeme').value = 'nakit';
        document.getElementById('pos-indirim').value = 0;
        const sigorta = document.getElementById('pos-sigorta');
        if (sigorta) sigorta.open = false;
        document.getElementById('pos-eylem').hidden = true;
        aramayiSifirla('');
        aramaSonuclariniCiz(aramaTablosu, []);
        musteriSecici.sec(null); // puanı ve sağlık uyarısını da siler
      };

      // Önce boşaltılır, sonra yalnız bekleyen sepetin kendi bilgisi yüklenir. Eski kayıtta olmayan alan boş kalır.
      const bekleyeniKur = (veri, musteri, cek) => {
        const yaz = (id, deger) => { document.getElementById(id).value = deger || ''; };
        kasayiBosalt();
        sepet = veri.sepet;
        sepetKarekod = Array.isArray(veri.karekodlar) ? veri.karekodlar : [];
        aktarim = veri.yerel_aktarim_id || null;
        yaz('pos-recete-no', veri.recete_no);
        yaz('pos-doktor', veri.doktor_adi);
        yaz('pos-recete-tarihi', veri.recete_tarihi);
        if (veri.recete_turu) {
          const tur = document.getElementById('pos-recete-turu');
          tur.value = veri.recete_turu;
          // Kasiyerin seçtiği tür, üründen gelen türle yeniden ezilmez
          tur.dataset.otomatik = sepet.find((k) => k.recete_turu)?.recete_turu || '';
        }
        musteriSecici.sec(musteri);
        if (musteri) document.getElementById('pos-puan-kullan').value = veri.puan_kullan || 0;
        document.getElementById('pos-odeme').value = veri.odeme_tipi || 'nakit';
        document.getElementById('pos-indirim').value = veri.indirim_yuzdesi || 0;
        document.getElementById('pos-recete').checked = Boolean(veri.sgk_recete);
        hediyeCek = cek;
        yaz('pos-cek-kod', cek?.kod);
        const kurum = document.getElementById('pos-sigorta-kurum');
        if (veri.sigorta && kurum) {
          kurum.value = veri.sigorta.kurum_id;
          if (kurum.value) {
            document.getElementById('pos-sigorta').open = true;
            yaz('pos-sigorta-tutar', veri.sigorta.tutar);
            yaz('pos-sigorta-provizyon', veri.sigorta.provizyon);
          }
        }
        sepetiCiz();
        aramaListesiniGoster(false);
        odemeArayuzunuEsitle();
        if (veri.sigorta && !kurum?.value) UI.toast(WebDil.t('Sepetteki sigorta kurumu artık listede yok. Kurum payı uygulanmadı.'), 'warning');
        if (veri.hasta_tc_istenir) UI.toast(WebDil.t('Hasta TC bekleyen sepette saklanmaz. Yeniden yazın.'), 'warning');
      };

      const sepetiBeklet = async () => {
        if (!sepet.length) {
          UI.toast(WebDil.t("Sepet boş"), 'error');
          return;
        }
        const musteriAdi = musteriSecici.urun()?.ad_soyad || '';
        if (SayiAlani.engel(container)) return;
        const etiket = await UI.sor('Bekleyen sepet için kısa not (örn. müşteri adı):', { varsayilan: musteriAdi });
        if (etiket === null) return;
        try {
          await sepetiAskiyaYaz(etiket);
          UI.toast(WebDil.t("Sepet bekletildi"), 'success');
          view.render(container, ctx);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      };

      document.getElementById('pos-beklet').addEventListener('click', UI.kilitli(sepetiBeklet));
      document.getElementById('pos-bekleyenler').addEventListener('click', UI.kilitli(async () => {
        const liste = await bekleyenSayisiniGuncelle();
        const modal = UI.openModal(`
          <h3>${WebDil.t("Bekleyen Sepetler")}</h3>
          ${
            liste.length
              ? `<table><thead><tr><th>${WebDil.t("Not")}</th><th>${WebDil.t("Ürünler")}</th><th>${WebDil.t("Kasiyer")}</th><th>${WebDil.t("Saat")}</th><th></th></tr></thead><tbody>${liste
                  .map(
                    (b) => `<tr><td>${UI.esc(b.etiket || '-')}</td>
                      <td>${b.veri.sepet.map((k) => `${UI.esc(k.ad)} ×${UI.esc(k.adet)}`).join(', ')}</td>
                      <td>${UI.esc(b.kullanici_adi || '-')}</td><td>${UI.esc(UI.tarih(b.tarih).slice(11))}</td>
                      <td class="actions-col"><button data-geri="${UI.esc(b.id)}">${WebDil.t("Geri Al")}</button><button class="danger secondary" data-sil="${UI.esc(b.id)}">${WebDil.t("Sil")}</button></td></tr>`
                  )
                  .join('')}</tbody></table>`
              : `<div class="empty-state">${WebDil.t("Bekleyen sepet yok")}</div>`
          }
          <div class="modal-actions"><button class="secondary" data-action="kapat">${WebDil.t("Kapat")}</button></div>`);
        modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
        modal.addEventListener('click', UI.kilitli(async (e) => {
          const geri = e.target.closest('[data-geri]');
          const sil = e.target.closest('[data-sil]');
          if (geri) {
            // Süren satış bitince kasa yeniden çizilir, açılan sepet kaybolurdu
            if (satisSuruyor || karekodKuyrugu) return UI.toast(WebDil.t('Kasada işlem sürüyor. Bitince yeniden deneyin.'), 'warning');
            geri.disabled = true;
            try {
              if (sepet.length && !(await UI.onay('Mevcut sepet silinecek. Devam edilsin mi? (Önce bekletmek için Vazgeç deyin)', { tehlikeli: true }))) return;
              const { musteri_id: musteriId, hediye_ceki_kodu: cekKodu } = liste.find((b) => String(b.id) === geri.dataset.geri)?.veri || {};
              // Geri alma isteği bekleyen sepeti siler. Önce müşteri bilgisini ve çekin bugünkü durumunu yükle.
              const musteri = musteriId ? await Api.get('/api/musteriler/' + encodeURIComponent(musteriId)).catch((err) => {
                if (err.status === 404) return null;
                throw err;
              }) : null;
              let cekHatasi = null;
              const cek = cekKodu ? await Api.get('/api/hediye-cekleri/kod/' + encodeURIComponent(cekKodu)).catch((err) => {
                if (![404, 409].includes(err.status)) throw err;
                cekHatasi = err.message;
                return null;
              }) : null;
              if (!geri.isConnected || !musteriInput.isConnected) return;
              const veri = await Api.post(`/api/satislar/bekleyen/${geri.dataset.geri}/geri-al`, {});
              UI.closeModal(modal);
              bekleyeniKur(veri, musteri, cek);
              bekleyenSayisiniGuncelle();
              UI.toast(WebDil.t("Sepet geri alındı"), 'success');
              if (cekHatasi) UI.toast(WebDil.t('{neden}. Çek bu sepete uygulanmadı.', { neden: WebDil.t(cekHatasi) }), 'error');
            } catch (err) {
              UI.toast(err.message, 'error');
            } finally {
              geri.disabled = false;
            }
          } else if (sil) {
            if (!(await UI.confirmSil('Bekleyen sepet silinsin mi?'))) return;
            await Api.del(`/api/satislar/bekleyen/${sil.dataset.sil}`);
            sil.closest('tr').remove();
            bekleyenSayisiniGuncelle();
          }
        }));
      }));

      const sepetiTemizle = async () => {
        if (sepet.length && !(await UI.onay(WebDil.t('Sepetteki tüm ürünler temizlensin mi?'), { tehlikeli: true }))) return;
        kasayiBosalt();
        sepetiCiz();
        odemeArayuzunuEsitle();
        aramaInput.focus();
      };
      document.getElementById('pos-iptal')?.addEventListener('click', sepetiTemizle);

      const ftusIsle = (tus) => {
        if (tus === 'F1') {
          document.getElementById('kisayol-btn')?.click();
        } else if (tus === 'F2' || tus === 'F5') {
          document.getElementById('pos-arama')?.focus();
        } else if (tus === 'F3') {
          sepetiTemizle();
        } else if (tus === 'F7') {
          const secili = sepet[seciliSatirIdx] || sepet[0];
          if (secili) muadilleriGoster(secili.ilac_id, secili);
          else UI.toast(WebDil.t('Aynı etken maddeli ürün aramak için sepete ürün ekleyin'), 'error');
        } else if (tus === 'F8') {
          document.getElementById('pos-beklet')?.click();
        } else if (tus === 'F11') {
          const odemeEl = document.getElementById('pos-odeme');
          if (odemeEl) {
            odemeEl.value = 'veresiye';
            odemeEl.dispatchEvent(new Event('change', { bubbles: true }));
          }
        } else if (tus === 'F12') {
          const odemeEl = document.getElementById('pos-odeme');
          if (odemeEl) {
            odemeEl.value = 'kredi_karti';
            odemeEl.dispatchEvent(new Event('change', { bubbles: true }));
          }
        } else if (tus === 'tamamla') {
          document.getElementById('pos-tamamla')?.click();
        }
      };

      container.querySelectorAll('.f-tus[data-ftus]').forEach((btn) => {
        btn.addEventListener('click', () => ftusIsle(btn.dataset.ftus));
      });

      // Hızlı satıştan gelen sepet boş kasaya olduğu gibi kurulur; ancak ondan sonra eskisi silinir
      const hizliSepetiKur = () => {
        const paket = window.EczamSecim?.hizliSepet();
        const gelen = paket && hizliSepetiOku(paket);
        window.EczamSecim?.hizliSepetiBirak();
        if (!gelen?.kalemler.length) return;
        sepet = gelen.kalemler.map((k) => ({ ...kalemYap(k.ilac), adet: k.adet, kullanim: k.kullanim || '', ...(k.oneri ? { oneri: true } : {}) }));
        sepetKarekod = gelen.karekodlar;
        aktarim = gelen.aktarim;
        musteriSecici.sec(gelen.musteri);
        document.getElementById('pos-odeme').value = gelen.odeme;
        for (const [id, alan] of [['pos-recete-no', 'recete_no'], ['pos-doktor', 'doktor_adi'], ['pos-hasta-tc', 'hasta_tc'], ['pos-recete-tarihi', 'recete_tarihi']]) {
          document.getElementById(id).value = gelen.recete[alan] || '';
        }
        sepetiCiz();
        odemeArayuzunuEsitle();
        paket.alindi();
        if (gelen.tekrar.length) UI.toast(WebDil.t('{adet} kutu askıya alınan sepette okutulmuştu, ikinci kez eklenmedi.', { adet: gelen.tekrar.length }), 'warning');
      };
      // Kasada sepet varsa üstüne yazılmaz, birleştirilmez: sorulur, "evet" denirse kasadaki askıya alınır
      const hizliSepetGeldi = async () => {
        const paket = window.EczamSecim?.hizliSepet();
        if (!paket || paket.soruluyor) return;
        const vazgec = (mesaj) => {
          window.EczamSecim.hizliSepetiBirak();
          UI.toast(WebDil.t(mesaj), 'warning');
        };
        if (satisSuruyor || karekodKuyrugu) return vazgec('Kasada işlem sürüyor. Hızlı satıştaki sepet duruyor (F9).');
        paket.soruluyor = true;
        try {
          if (sepet.length) {
            paket.kasadakiKodlar = new Set(sepetKarekod.map((k) => k.kod));
            if (!hizliSepetiOku(paket)?.kalemler.length) return vazgec('Bu kutu kasadaki sepette zaten var, ikinci kez eklenmedi.');
            const evet = await UI.onay(WebDil.t('Kasada tamamlanmamış bir sepet var. O sepet askıya alınsın, hızlı satıştaki sepet açılsın mı?'),
              { onayMetni: 'Askıya al ve aç', vazgecMetni: 'Kasadaki kalsın' });
            if (window.EczamSecim.hizliSepet() !== paket) return; // bu arada hızlı satış yeniden açıldı
            if (!evet || !kasaAcikMi()) return vazgec('Hızlı satıştaki sepet duruyor (F9).');
            if (satisSuruyor || karekodKuyrugu) return vazgec('Kasada işlem sürüyor. Hızlı satıştaki sepet duruyor (F9).');
            if (SayiAlani.engel(container)) return window.EczamSecim.hizliSepetiBirak();
            await sepetiAskiyaYaz(musteriSecici.urun()?.ad_soyad || WebDil.t('Kasadaki sepet'));
          }
          paket.soruluyor = false; // çizim sırasında kasaya ürün eklenirse yeniden sorulur
          await view.render(container, ctx);
        } catch (err) {
          window.EczamSecim.hizliSepetiBirak();
          UI.toast(err.message, 'error');
        } finally {
          paket.soruluyor = false;
        }
      };
      container.satisSuruyorMu = () => satisSuruyor;
      container.hizliSepetGeldi = hizliSepetGeldi;
      bekleyenleriEkle(); // çizim sürerken gönderilen ürün
      if (sepet.length) hizliSepetGeldi();
      else hizliSepetiKur();

      kisayolKaldiricilari.get(container)?.();
      const genelKisayolDinleyici = (e) => {
        if (location.hash !== '#satis') return;
        if (e.repeat || e.isComposing || document.querySelector('.modal-backdrop, .hs-perde:not([inert])')) return;
        if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && ['Digit1', 'Digit2', 'Digit3'].includes(e.code)) {
          e.preventDefault();
          const odemeler = { Digit1: 'nakit', Digit2: 'karma', Digit3: 'sgk' };
          container.querySelector(`[data-odeme-sec="${odemeler[e.code]}"]`)?.click();
          return;
        }
        if (e.key === 'F1') {
          e.preventDefault();
          ftusIsle('F1');
        } else if (e.key === 'F2') {
          e.preventDefault();
          ftusIsle('F2');
        } else if (e.key === 'F3') {
          e.preventDefault();
          ftusIsle('F3');
        } else if (e.key === 'F5') {
          e.preventDefault();
          ftusIsle('F5');
        } else if (e.key === 'F7') {
          e.preventDefault();
          ftusIsle('F7');
        } else if (e.key === 'F8') {
          e.preventDefault();
          ftusIsle('F8');
        } else if (e.key === 'F11') {
          e.preventDefault();
          ftusIsle('F11');
        } else if (e.key === 'F12') {
          e.preventDefault();
          ftusIsle('F12');
        } else if (e.key === 'Enter' && e.ctrlKey) {
          e.preventDefault();
          ftusIsle('tamamla');
        }
      };
      kisayolKaldiricilari.set(container, SayfaIsleri.belgeDinleyicisi(container, 'keydown', genelKisayolDinleyici));
    }
  };

  Views.satis = view;
})();
