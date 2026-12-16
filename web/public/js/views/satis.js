/* global SayfaIsleri */
(function () {
  const BARKOD_DESEN = /^\d{6,20}$/;
  const ARAMA_DEBOUNCE_MS = 60;
  const ARAMA_LIMIT = 25;
  const SEPET_YAN_IS_DEBOUNCE_MS = 250;

  let sepet = [];
  let sepetKarekod = []; // okutulan karekodlar: { kod, ilac_id }
  let sonAramaSonuclari = [];
  let sonAramaSorgusu = '';
  let aramaSira = 0;
  let aramaIptal = null;
  let sepetYanIsTimer = null;
  let bekleyenEnterIsareti = false;
  let genelKisayolDinleyici = null;
  let onizlemeSayaci = 0;
  let etkilesimSayaci = 0;
  let sonEtkilesim = null;
  let aktifKampanyalar = [];

  function isaretKoy(ad) {
    try {
      if (typeof performance !== 'undefined' && typeof performance.mark === 'function') performance.mark(ad);
    } catch { /* performans API yoksa yoksay */ }
  }

  function olcumKoy(ad, baslangic, bitis) {
    try {
      if (typeof performance !== 'undefined' && typeof performance.measure === 'function') performance.measure(ad, baslangic, bitis);
    } catch { /* eksik isaret veya eski ortam */ }
  }

  function enterIsaretiBaslat() {
    bekleyenEnterIsareti = true;
    isaretKoy('eczam:pos-enter');
  }

  function sepetMutasyonuIsaretle() {
    if (!bekleyenEnterIsareti) return;
    bekleyenEnterIsareti = false;
    isaretKoy('eczam:pos-sepet-mutasyon');
    olcumKoy('eczam:pos-barkod-ekle', 'eczam:pos-enter', 'eczam:pos-sepet-mutasyon');
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        isaretKoy('eczam:pos-sepet-paint');
        olcumKoy('eczam:pos-barkod-paint', 'eczam:pos-enter', 'eczam:pos-sepet-paint');
      });
    }
  }

  function aramaIsteginiIptalEt() {
    if (aramaIptal) {
      aramaIptal.abort();
      aramaIptal = null;
    }
  }

  async function aramaGetir(url, signal) {
    if (typeof fetch !== 'function') return Api.get(url);
    let res;
    try {
      res = await fetch(url, { method: 'GET', headers: {}, credentials: 'same-origin', signal });
    } catch (err) {
      if (err && err.name === 'AbortError') return null;
      window.dispatchEvent(new CustomEvent('eczanem:baglanti', { detail: { var: false } }));
      throw new Error('Sunucuya ulaşılamıyor; bağlantıyı kontrol edin', { cause: err });
    }
    window.dispatchEvent(new CustomEvent('eczanem:baglanti', { detail: { var: true } }));
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();
    if (res.status === 401) {
      if (!location.pathname.endsWith('login.html')) window.location.href = 'login.html';
      throw new Error((data && data.error) || 'Oturum sona erdi');
    }
    if (res.status === 403 && data && ['SIFRE_DEGISTIRILMELI', 'IKI_ADIM_KURULUM'].includes(data.kod)) {
      if (!location.pathname.endsWith('login.html')) window.location.href = 'login.html';
      throw new Error(data.error);
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || 'Bir hata oluştu');
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function sepetYanIsleriPlanla() {
    clearTimeout(sepetYanIsTimer);
    if (!sepet.length) {
      onizlemeGuncelle();
      etkilesimKontrolEt();
      oneriGuncelle();
      return;
    }
    sepetYanIsTimer = setTimeout(() => {
      onizlemeGuncelle();
      etkilesimKontrolEt();
      oneriGuncelle();
    }, SEPET_YAN_IS_DEBOUNCE_MS);
  }

  function sepetAraToplam() {
    return sepet.reduce((sum, k) => sum + k.adet * k.satis_fiyati, 0);
  }

  function indirimYuzdesiOku() {
    const el = document.getElementById('pos-indirim');
    if (!el) return 0;
    const ust = el.max === '' ? 100 : Number(el.max);
    return Math.min(ust, Math.max(0, Number(el.value) || 0));
  }

  function sepetSatirHtml(k, idx) {
    return `
        <div class="cart-item">
          <div class="name">${UI.esc(k.ad)}<br /><small>${UI.tl(k.satis_fiyati)} / adet</small><div class="kampanya-etiketi" data-ilac="${k.ilac_id}"></div>
            ${['ilac', 'takviye'].includes(k.urun_tipi || 'ilac') ? `<input class="sepet-kullanim" data-idx="${idx}" placeholder="${WebDil.t("Kullanım (örn. Günde 2x1 tok)")}" value="${UI.esc(k.kullanim || '')}" />` : ''}</div>
          <input type="number" min="1" max="${k.mevcutStok}" value="${k.adet}" data-idx="${idx}" class="sepet-adet" aria-label="${WebDil.t('Adet')} · ${UI.esc(k.ad)}" />
          <button class="secondary" data-action="cikar" data-idx="${idx}">${WebDil.t("Sil")}</button>
        </div>`;
  }

  function sepetOzetiniGuncelle() {
    const araToplam = sepetAraToplam();
    const yuzde = indirimYuzdesiOku();
    const indirimTutari = Math.round(araToplam * (yuzde / 100) * 100) / 100;
    toplamlariYaz({ ara_toplam: araToplam, kampanya_indirimi: 0, indirim_tutari: indirimTutari, toplam_tutar: araToplam - indirimTutari });
    recetePaneliniGuncelle();
    sepetYanIsleriPlanla();
  }

  function sepetiCiz() {
    const liste = document.getElementById('sepet-liste');
    liste.innerHTML = sepet.length
      ? sepet.map((k, idx) => sepetSatirHtml(k, idx)).join('')
      : `<div class="empty-state">${WebDil.t("Sepet boş")}</div>`;
    sepetOzetiniGuncelle();
  }

  // Urun rehberinden kasa kartlari: satistan once hastaya sorulacaklar ve birlikte onerilebilecek stoktaki urunler
  let oneriSayaci = 0;
  async function oneriGuncelle() {
    const panel = document.getElementById('pos-oneriler');
    if (!panel) return;
    const sayac = ++oneriSayaci;
    if (!sepet.length) {
      panel.innerHTML = '';
      return;
    }
    let liste;
    let skt;
    try {
      [liste, skt] = await Promise.all([
        Api.post('/api/urun-rehberi/sepet', { ilac_ids: sepet.map((k) => k.ilac_id) }),
        Api.post('/api/oneriler/sepet', { ilac_ids: sepet.map((k) => k.ilac_id) }).catch(() => [])
      ]);
    } catch {
      return;
    }
    if (sayac !== oneriSayaci) return;
    liste = liste.filter((u) => u.hastaya_sorun.length || u.oneriler.length || u.ne_zaman);
    if (!liste.length && !skt.length) {
      panel.innerHTML = '';
      return;
    }
    const acik = panel.dataset.kapali !== '1';
    panel.innerHTML = `<details class="pos-oneri" ${acik ? 'open' : ''}><summary>${WebDil.t("Satış önerileri")} <span class="badge muted">${liste.length + skt.length}</span></summary>
      ${window.EczamSktKart ? window.EczamSktKart(skt) : ''}
      ${liste
        .map(
          (u) => `<div class="pos-oneri-urun"><b>${UI.esc(u.ad)}</b>
            ${u.ne_zaman ? `<div class="form-ipucu">🕒 ${UI.esc(u.ne_zaman)}</div>` : ''}
            ${u.hastaya_sorun.length ? `<div class="pos-oneri-baslik">${WebDil.t("Hastaya sorun")}</div><ul>${u.hastaya_sorun.map((x) => `<li>${UI.esc(x)}</li>`).join('')}</ul>` : ''}
            ${
              u.oneriler.length
                ? `<div class="pos-oneri-baslik">${WebDil.t("Birlikte önerin")}</div><div class="pos-oneri-cipler">${u.oneriler
                    .map((o) => o.urunler.map((x) => `<button type="button" class="secondary" data-oneri-ekle="${x.id}" title="${UI.esc(o.neden || o.urun)}">+ ${UI.esc(x.ad)} <small>${UI.tl(x.satis_fiyati)}</small></button>`).join(''))
                    .join('')}</div>`
                : ''
            }</div>`
        )
        .join('')}</details>`;
    panel.querySelector('details').addEventListener('toggle', (e) => (panel.dataset.kapali = e.target.open ? '' : '1'));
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
  async function etkilesimKontrolEt() {
    const panel = document.getElementById('pos-etkilesim');
    if (!panel) return;
    const sayac = ++etkilesimSayaci;
    const musteriId = document.getElementById('pos-musteri')?.value || null;
    if (sepet.length === 0) {
      sonEtkilesim = null;
      panel.innerHTML = '';
      return;
    }
    try {
      const sonuc = await Api.post('/api/etkilesimler/kontrol', {
        ilac_ids: sepet.map((k) => k.ilac_id),
        musteri_id: musteriId ? Number(musteriId) : null
      });
      if (sayac !== etkilesimSayaci) return;
      sonEtkilesim = sonuc;
      const satirlar = [
        ...(sonuc.hasta || []).map(
          (h) => `<div class="etkilesim ${h.seviye}"><b>${{ gebelik: 'Gebelik/emzirme', yas: 'Yaş sınırı', yasli: 'İleri yaş', doz: 'Çocuk dozu' }[h.tur]}:</b> ${UI.esc(h.urun)} — ${UI.esc(h.mesaj)}</div>`
        ),
        ...sonuc.alerji.map(
          (a) => `<div class="etkilesim ciddi"><b>${WebDil.t("Alerji/sağlık notu:")}</b> ${UI.esc(a.urun)} (${UI.esc(a.madde)}) — müşteri notunda "${UI.esc(a.eslesen)}" geçiyor.</div>`
        ),
        ...sonuc.etkilesimler.map(
          (e) => `<div class="etkilesim ${e.seviye}"><b>${SEVIYE_ETIKETI[e.seviye]} etkileşim:</b> ${UI.esc(e.urun_a)} + ${UI.esc(e.urun_b)}${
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
      // Etkilesim kontrolu satisi engellemez
    }
  }

  let sonToplam = 0;
  // Hediye ceki: kasada kodla uygulanir; satisin tamami ya da bir kismi cekle odenir (ciro degismez)
  let hediyeCek = null;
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
  function cekBilgisiCiz() {
    const bilgi = document.getElementById('pos-cek-bilgi');
    if (!bilgi) return;
    bilgi.innerHTML = hediyeCek
      ? `${UI.esc(hediyeCek.kod)}: çekten <b>${UI.tl(cekTutari())}</b> · kalan ödeme <b>${UI.tl(odenecekTutar())}</b> <button type="button" class="secondary" id="pos-cek-kaldir">Kaldır</button>`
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
    paraUstuGuncelle();
  }

  // Nakit odemede "Alinan -> Para ustu": gercek sepet toplamiyla hesaplanir (satisa yazilmaz, kasiyere yardimdir)
  function paraUstuGuncelle() {
    const kutu = document.getElementById('pos-nakit');
    if (!kutu) return;
    kutu.hidden = document.getElementById('pos-odeme').value !== 'nakit' || !(odenecekTutar() > 0);
    cekBilgisiCiz();
    const ham = document.getElementById('pos-nakit-alinan').value;
    const sonuc = document.getElementById('pos-para-ustu');
    const alinan = Number(ham);
    if (ham === '' || !Number.isFinite(alinan) || alinan <= 0) {
      sonuc.textContent = '';
      return;
    }
    const dv = secilenDoviz();
    const alinanTl = dv ? Math.round(alinan * dv.kur * 100) / 100 : alinan;
    const fark = Math.round((alinanTl - odenecekTutar()) * 100) / 100;
    if (dv) {
      sonuc.innerHTML = `${alinan} ${dv.cins} = <b>${UI.tl(alinanTl)}</b> (kur ${dv.kur}) · ` + (fark >= 0 ? `${WebDil.t("Para üstü")}: <b>${UI.tl(fark)}</b>` : `${WebDil.t("Eksik")}: <b style="color:var(--danger)">${UI.tl(-fark)}</b>`);
      return;
    }
    sonuc.innerHTML = fark >= 0 ? `${WebDil.t("Para üstü")}: <b>${UI.tl(fark)}</b>` : `${WebDil.t("Eksik")}: <b style="color:var(--danger)">${UI.tl(-fark)}</b>`;
  }

  // Musteri ekrani (ikinci monitor / tablet): sepet ve toplam canli gonderilir; kisisel bilgi gonderilmez
  let ekranKanali = null;
  try {
    ekranKanali = 'BroadcastChannel' in window ? new BroadcastChannel('eczam-musteri-ekrani') : null;
  } catch {
    ekranKanali = null;
  }
  let ekranZamanlayici = null;
  let tesekkurZamani = 0;
  function musteriEkraninaGonder(durum) {
    if (ekranKanali) ekranKanali.postMessage(durum);
    fetch('/api/musteri-ekrani', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(durum) }).catch(() => {});
  }
  function musteriEkraniGuncelle(h) {
    clearTimeout(ekranZamanlayici);
    ekranZamanlayici = setTimeout(() => {
      // Satis bitince sepet bosalir; tesekkur ekrani birkac saniye kalsin
      if (!sepet.length && Date.now() - tesekkurZamani < 8000) return;
      musteriEkraninaGonder({
        durum: sepet.length ? 'sepet' : 'bos',
        kalemler: sepet.map((k) => ({ ad: k.ad, adet: k.adet, tutar: Math.round(k.satis_fiyati * k.adet * 100) / 100 })),
        ara_toplam: h.ara_toplam,
        indirim: Math.round(((h.kampanya_indirimi || 0) + (h.indirim_tutari || 0) + (h.puan_indirimi || 0)) * 100) / 100,
        toplam: h.toplam_tutar
      });
    }, 250);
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
    document.getElementById('pos-indirim-tutari').textContent = (h.indirim_tutari > 0 ? '-' : '') + UI.tl(h.indirim_tutari);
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
    document.getElementById('sepet-toplam').textContent = UI.tl(h.toplam_tutar);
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
  async function onizlemeGuncelle() {
    if (sepet.length === 0) return;
    const sayac = ++onizlemeSayaci;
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
            ? `<span class="badge ok">🏷️ ${UI.esc(k.kampanya_adi)}: -${UI.tl(k.kalem_indirimi)}</span>`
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

  function sepeteEkle(ilac) {
    const liste = document.getElementById('sepet-liste');
    const idx = sepet.findIndex((k) => k.ilac_id === ilac.id);
    if (idx !== -1) {
      const mevcut = sepet[idx];
      if (mevcut.adet >= ilac.stok) {
        bekleyenEnterIsareti = false;
        return false;
      }
      mevcut.adet += 1;
      const adetInput = liste && liste.querySelector(`.sepet-adet[data-idx="${idx}"]`);
      if (adetInput) {
        adetInput.value = String(mevcut.adet);
        sepetOzetiniGuncelle();
      } else {
        sepetiCiz();
      }
    } else {
      if (ilac.stok <= 0) {
        bekleyenEnterIsareti = false;
        UI.toast(WebDil.t("Bu ilacın stoğu yok"), 'error');
        return false;
      }
      const yeni = {
        ilac_id: ilac.id,
        ad: ilac.ad,
        satis_fiyati: ilac.satis_fiyati,
        adet: 1,
        mevcutStok: ilac.stok,
        receteli: ilac.receteli,
        recete_turu: ilac.recete_turu || null,
        urun_tipi: ilac.urun_tipi || 'ilac',
        kullanim: ''
      };
      sepet.push(yeni);
      if (liste && sepet.length > 1 && liste.querySelector('.cart-item')) {
        liste.insertAdjacentHTML('beforeend', sepetSatirHtml(yeni, sepet.length - 1));
        sepetOzetiniGuncelle();
      } else {
        sepetiCiz();
      }
    }
    sepetMutasyonuIsaretle();
    return true;
  }

  // Okutulan kutudan daha once miadi dolacak bir parti stokta varsa (FEFO) eczaciya sorulur
  async function yakinPartiOnayi(ilac, karekod) {
    if (!karekod || !karekod.skt) return true;
    const partiler = await Api.get(`/api/ilaclar/${ilac.id}/partiler`).catch(() => []);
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
  async function karekodIleEkle(metin) {
    try {
      const sonuc = await UI.karekodSorgula(metin);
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
      if (!(await yakinPartiOnayi(sonuc.ilac, sonuc.karekod))) return;
      sepeteEkle(sonuc.ilac);
      if (sonuc.karekod.seri_no) sepetKarekod.push({ kod: metin.trim(), ilac_id: sonuc.ilac.id });
      const bilgi = [sonuc.karekod.parti_no && `Parti ${sonuc.karekod.parti_no}`, sonuc.karekod.skt && `SKT ${UI.tarih(sonuc.karekod.skt)}`]
        .filter(Boolean)
        .join(' · ');
      UI.toast(`${sonuc.ilac.ad} eklendi${bilgi ? ' — ' + bilgi : ''}`, 'success');
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  // Stokta olmayan urun icin ayni etken maddeli muadilleri listeler
  async function muadilleriGoster(ilacId) {
    const ilac = sonAramaSonuclari.find((i) => i.id === ilacId);
    try {
      const liste = await Api.get(`/api/ilaclar/${ilacId}/muadiller`);
      const modal = UI.openModal(`
        <h3>${WebDil.t("Muadil Ürünler")}</h3>
        <p class="form-ipucu">${UI.esc(ilac ? ilac.ad : '')} — etken madde: <b>${UI.esc(ilac ? ilac.etken_madde : '')}</b>. Muadil değişimi reçete ve hekim kuralına uygun olmalıdır.</p>
        ${
          liste.length
            ? `<table><thead><tr><th>${WebDil.t("Ürün")}</th><th class="num">${WebDil.t("Stok")}</th><th class="num">${WebDil.t("Fiyat")}</th><th></th></tr></thead><tbody>
              ${liste
                .map(
                  (m) => `<tr><td>${UI.esc(m.ad)}${m.raf_konumu ? ` <span class="badge muted">📍 ${UI.esc(m.raf_konumu)}</span>` : ''}</td>
                    <td class="num">${m.stok}</td><td class="num">${UI.tl(m.satis_fiyati)}</td>
                    <td class="actions-col">${m.stok > 0 ? `<button data-ekle="${m.id}">${WebDil.t("Sepete ekle")}</button>` : `<span class="badge danger">${WebDil.t("Stok yok")}</span>`}</td></tr>`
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
        sepeteEkle(m);
        UI.closeModal(modal);
        UI.toast(`${m.ad} sepete eklendi`, 'success');
      });
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  async function aramaSonuclariniCiz(q, { barkodOncelik = false } = {}) {
    const tbody = document.getElementById('arama-tbody');
    const arama = document.getElementById('pos-arama');
    aramaIsteginiIptalEt();
    const sira = ++aramaSira;
    if (!q) {
      sonAramaSonuclari = [];
      sonAramaSorgusu = '';
      if (tbody && tbody.isConnected) {
        tbody.innerHTML = `<tr><td colspan="4" class="empty-state">${WebDil.t("Aramak için ilaç adı veya barkod yazın")}</td></tr>`;
      }
      return [];
    }
    const denetleyici = typeof AbortController === 'function' ? new AbortController() : null;
    aramaIptal = denetleyici;
    const signal = denetleyici ? denetleyici.signal : undefined;
    let sonuclar = null;
    if (barkodOncelik && BARKOD_DESEN.test(q)) {
      const tam = await aramaGetir('/api/ilaclar/ara?' + new URLSearchParams({ barkod: q, limit: 1 }), signal);
      if (tam === null || sira !== aramaSira) return [];
      if (tam.satirlar && tam.satirlar.length) sonuclar = tam.satirlar;
    }
    if (!sonuclar) {
      const veri = await aramaGetir('/api/ilaclar/ara?' + new URLSearchParams({ q, limit: ARAMA_LIMIT }), signal);
      if (veri === null || sira !== aramaSira) return [];
      sonuclar = veri.satirlar || [];
    }
    if (aramaIptal === denetleyici) aramaIptal = null;
    if (!tbody || !tbody.isConnected || arama.value.trim() !== q) return [];
    sonAramaSonuclari = sonuclar;
    sonAramaSorgusu = q;
    tbody.innerHTML = sonuclar.length
      ? sonuclar
          .map(
            (i) => `<tr data-id="${i.id}">
              <td><button type="button" class="secondary pos-urun-sec">${UI.esc(i.ad)}</button>${i.raf_konumu ? ` <span class="badge muted" title="${WebDil.t("Raf konumu")}">📍 ${UI.esc(i.raf_konumu)}</span>` : ''}${
                i.stok <= 0 && i.etken_madde ? ` <button type="button" class="secondary muadil-btn" data-muadil="${i.id}">${WebDil.t("Muadil bul")}</button>` : ''
              }</td>
              <td>${UI.esc(i.barkod || '-')}</td>
              <td class="num">${i.stok}</td>
              <td class="num">${UI.tl(i.satis_fiyati)}</td>
            </tr>`
          )
          .join('')
      : `<tr><td colspan="4" class="empty-state">${WebDil.t("Aramak için ilaç adı veya barkod yazın")}</td></tr>`;
    isaretKoy('eczam:pos-arama-sonuc');
    olcumKoy('eczam:pos-arama', 'eczam:pos-arama-girdi', 'eczam:pos-arama-sonuc');
    return sonuclar;
  }

  const view = {
    async render(container, ctx) {
      SayfaIsleri.taslak(container, () => sepet.length > 0);
      let ayarlar;
      let hizliUrunler;
      [aktifKampanyalar, ayarlar, hizliUrunler] = await Promise.all([
        Api.get('/api/kampanyalar/aktif').catch(() => []),
        Api.get('/api/ayarlar').catch(() => ({ kasiyer_indirim_limiti: 100 })),
        Api.get('/api/ilaclar?hizli=1&limit=100').catch(() => [])
      ]);
      const indirimLimiti = CURRENT_USER.rol === 'kasiyer' ? ayarlar.kasiyer_indirim_limiti : 100;
      sepet = [];
      sepetKarekod = [];
      hediyeCek = null;
      [sigortaKurumlari, dovizKurlari] = await Promise.all([
        Api.get('/api/ozel-sigorta/kurumlar').catch(() => []),
        Api.get('/api/ayarlar/doviz-kurlari').then((d) => d.kurlar || {}).catch(() => ({}))
      ]);
      // Bu arada baska sayfaya gecildiyse (or. satis sonrasi yeniden cizim) eski kasa ekrani cizilmez:
      // asagidaki document.getElementById cagrilari yeni sayfada bos doner
      if (!container.isConnected) return;
      const dovizler = Object.keys(dovizKurlari).filter((c) => dovizKurlari[c]);

      container.innerHTML = `
        <button type="button" id="pos-sepet-cubuk" class="pos-sepet-cubuk" hidden aria-label="${WebDil.t("Sepete git")}">
          ${Ikon.svg('satis')}<span>${WebDil.t("Sepet")}</span><span class="pos-sepet-cubuk-adet badge">0</span><b class="pos-sepet-cubuk-tutar"></b>
        </button>
        <div class="pos-layout">
          <div>
            <div class="card">
              ${
                hizliUrunler.length
                  ? `<div class="hizli-tuslar" role="group" aria-label="${WebDil.t("Hızlı ürünler")}">${hizliUrunler
                      .slice(0, 12)
                      .map((u) => `<button type="button" class="hizli-tus" data-hizli="${u.id}" ${u.stok <= 0 ? 'disabled title="Stok yok"' : ''}><b>${UI.esc(u.ad)}</b><span>${UI.tl(u.satis_fiyati)}</span></button>`)
                      .join('')}</div>`
                  : ''
              }
              <div style="display:flex;gap:8px;align-items:center">
                <input id="pos-arama" aria-label="${WebDil.dil === 'en' ? 'Search for a product' : 'Ürün ara'}" placeholder="${WebDil.t("İlaç adı, barkod veya karekod okutun...")}" autofocus style="flex:1" />
                <a href="#recete-oku" title="${WebDil.t("Reçete fotoğrafından ürünleri sepete ekle")}"><button type="button" class="secondary">${WebDil.t("Reçete oku")}</button></a>
              </div>
              <table style="margin-top:12px">
                <thead><tr><th>${WebDil.t("Ad")}</th><th>${WebDil.t("Barkod")}</th><th class="num">${WebDil.t("Stok")}</th><th class="num">${WebDil.t("Fiyat")}</th></tr></thead>
                <tbody id="arama-tbody" class="pos-search-results"></tbody>
              </table>
            </div>
          </div>
          <div>
            <div class="card">
              <div class="toolbar" style="margin:0 0 6px">
                <h3 style="margin:0">${WebDil.t("Sepet")}</h3>
                <div class="spacer"></div>
                <button class="secondary" id="pos-beklet" title="${WebDil.t("Sepeti beklet (F8)")}">${WebDil.t("Beklet")}</button>
                <button class="secondary" id="pos-bekleyenler">${WebDil.t("Bekleyenler")} <span class="badge muted" id="pos-bekleyen-sayi">0</span></button>
                <button class="secondary" id="pos-musteri-ekrani" title="${WebDil.t("İkinci monitör ya da tabletteki müşteri ekranı")}">${WebDil.t("Müşteri ekranı")}</button>
              </div>
              ${
                aktifKampanyalar.length
                  ? `<div class="pos-kampanyalar">🏷️ Aktif kampanyalar: ${aktifKampanyalar.map((k) => UI.esc(k.ad)).join(' · ')}</div>`
                  : ''
              }
              <div id="sepet-liste"></div>
              <div class="form-grid" style="margin-top:10px">
                <div>
                  <label for="pos-musteri-ara">${WebDil.t("Müşteri (opsiyonel)")}</label>
                  <div class="musteri-secim">
                    ${window.UrunSecici.html({ id: 'pos-musteri', musteri: true, gerekli: false })}
                    <button type="button" class="secondary" id="pos-musteri-ekle" title="${WebDil.t("Yeni müşteri ekle")}" aria-label="${WebDil.t("Yeni müşteri ekle")}">+</button>
                  </div>
                  <div id="pos-saglik-uyarisi"></div>
                  <div id="pos-puan" hidden style="margin-top:6px">
                    <label for="pos-puan-kullan">${WebDil.t("Puan Kullan")} <span class="form-ipucu" id="pos-puan-bakiye"></span></label>
                    <div style="display:flex;gap:6px"><input id="pos-puan-kullan" type="number" min="0" step="1" value="0" /><button type="button" class="secondary" id="pos-puan-tumu">${WebDil.t("Tümü")}</button></div>
                  </div>
                </div>
                <div>
                  <label for="pos-odeme">${WebDil.t("Ödeme Tipi")}</label>
                  <select id="pos-odeme">
                    <option value="nakit">${WebDil.t("Nakit")}</option>
                    <option value="kredi_karti">${WebDil.t("Kredi Kartı")}</option>
                    <option value="sgk">SGK</option>
                    <option value="veresiye">${WebDil.t("Veresiye (Cari Hesap)")}</option>
                    <option value="karma">${WebDil.t("Nakit + Kart (bölünmüş)")}</option>
                  </select>
                  <div id="pos-nakit" class="pos-nakit" hidden>
                    <label for="pos-nakit-alinan">${WebDil.t("Nakit Alınan")}</label>
                    ${dovizler.length ? `<select id="pos-doviz-cins" aria-label="${WebDil.t("Para birimi")}" style="margin-bottom:4px"><option value="">TL</option>${dovizler.map((c) => `<option value="${c}">${c} (kur ${dovizKurlari[c].kur})</option>`).join('')}</select>` : ''}
                    <input id="pos-nakit-alinan" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0,00" />
                    <p class="form-ipucu" id="pos-para-ustu" aria-live="polite"></p>
                  </div>
                  ${sigortaKurumlari.length ? `<details id="pos-sigorta" style="margin-top:6px"><summary>${WebDil.t("Özel sigorta")}</summary>
                    <label for="pos-sigorta-kurum">${WebDil.t("Kurum")}</label>
                    <select id="pos-sigorta-kurum"><option value="">—</option>${sigortaKurumlari.map((k) => `<option value="${k.id}">${UI.esc(k.ad)}</option>`).join('')}</select>
                    <div style="display:flex;gap:6px;margin-top:4px"><input id="pos-sigorta-tutar" type="number" min="0" step="0.01" inputmode="decimal" placeholder="${WebDil.t("Kurum payı (TL)")}" aria-label="${WebDil.t("Kurum payı (TL)")}" /><input id="pos-sigorta-provizyon" placeholder="${WebDil.t("Provizyon no")}" aria-label="${WebDil.t("Provizyon no")}" maxlength="50" /></div>
                    <p class="form-ipucu" id="pos-sigorta-bilgi" aria-live="polite" style="margin:4px 0 0"></p>
                  </details>` : ''}
                  <details id="pos-cek" style="margin-top:6px"><summary>${WebDil.t("Hediye çeki")}</summary>
                    <div style="display:flex;gap:6px;margin-top:4px"><input id="pos-cek-kod" placeholder="HC-XXXX-XXXX" autocomplete="off" aria-label="${WebDil.t("Hediye çeki kodu")}" /><button type="button" class="secondary" id="pos-cek-uygula">${WebDil.t("Uygula")}</button></div>
                    <p class="form-ipucu" id="pos-cek-bilgi" aria-live="polite" style="margin:4px 0 0"></p>
                  </details>
                  <div id="pos-karma" hidden style="margin-top:6px">
                    <label>${WebDil.t("Nakit Alınan")}</label>
                    <input id="pos-karma-nakit" type="number" min="0" step="0.01" placeholder="0,00" />
                    <p class="form-ipucu" style="margin:4px 0 0">${WebDil.t("Karttan:")} <b id="pos-karma-kart">${WebDil.t("0,00 TL")}</b></p>
                  </div>
                </div>
                <div>
                  <label for="pos-indirim">${WebDil.t("İndirim (%)")}</label>
                  <input id="pos-indirim" type="number" min="0" max="${indirimLimiti}" step="1" value="0" title="${indirimLimiti < 100 ? `Kasiyer indirim limiti: %${indirimLimiti}` : ''}" />
                </div>
              </div>
              <div id="pos-etkilesim"></div>
              <div id="pos-oneriler"></div>
              <div class="cart-total" style="font-size:14px;font-weight:400;padding:6px 0;border-top:none">
                <span>${WebDil.t("Ara Toplam")}</span><span id="pos-ara-toplam">${WebDil.t("0,00 TL")}</span>
              </div>
              <div class="cart-total" id="pos-kampanya-satiri" hidden style="font-size:14px;font-weight:400;padding:0 0 6px;border-top:none;color:var(--success)">
                <span>${WebDil.t("Kampanya İndirimi")}</span><span id="pos-kampanya-tutari">${WebDil.t("-0,00 TL")}</span>
              </div>
              <div class="cart-total" style="font-size:14px;font-weight:400;padding:0 0 6px;border-top:none;color:var(--danger)">
                <span>${WebDil.t("İndirim")}</span><span id="pos-indirim-tutari">${UI.tl(0)}</span>
              </div>
              <div class="cart-total" id="pos-puan-satiri" hidden style="font-size:14px;font-weight:400;padding:0 0 6px;border-top:none;color:var(--success)">
                <span>${WebDil.t("Puan İndirimi")}</span><span id="pos-puan-tutari">${WebDil.t("-0,00 TL")}</span>
              </div>
              <p class="form-ipucu" id="pos-kazanilacak" hidden style="margin:0 0 6px"></p>
              <div class="cart-total"><span>${WebDil.t("Toplam")}</span><span id="sepet-toplam">${WebDil.t("0,00 TL")}</span></div>
              <label><input type="checkbox" id="pos-recete" style="width:auto" /> ${WebDil.t("Reçeteli / SGK işlemi")}</label>
              <div class="recete-panel" id="pos-recete-panel" hidden>
                <div id="pos-recete-uyari" class="form-ipucu" style="margin-top:0"></div>
                <div class="form-grid">
                  <div><label for="pos-recete-no">${WebDil.t("Reçete No")}</label><input id="pos-recete-no" /></div>
                  <div><label for="pos-recete-turu">${WebDil.t("Reçete Türü")}</label><select id="pos-recete-turu">${Object.entries(UI.RECETE_TURLERI).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
                  <div><label for="pos-doktor">${WebDil.t("Doktor")}</label><input id="pos-doktor" /></div>
                  <div><label for="pos-recete-tarihi">${WebDil.t("Reçete Tarihi")}</label><input id="pos-recete-tarihi" type="date" /></div>
                  <div><label for="pos-hasta-tc">${WebDil.t("Hasta TC")}</label><input id="pos-hasta-tc" maxlength="11" placeholder="Müşteri seçiliyse kaydındaki TC" /></div>
                </div>
              </div>
              <button id="pos-tamamla" style="width:100%;margin-top:14px;padding:12px">${WebDil.t("Satışı Tamamla")}</button>
              <p style="color:var(--text-muted);font-size:11px;margin-top:8px">
                Kısayollar: <b>F2</b> aramaya odaklan · arama kutusunda <b>Enter</b> ilk sonucu sepete ekler · <b>Ctrl+Enter</b> satışı tamamlar · <b>F8</b> sepeti beklet
              </p>
            </div>
          </div>
        </div>
      `;

      sepetiCiz();
      const musteriInput = container.querySelector('#pos-musteri');
      const musteriSecici = window.UrunSecici.bagla(musteriInput.closest('[data-urun-secici]'));
      aramaSonuclariniCiz('');
      // Ilac karti / kategori gezgininden "Sepete ekle" ile gelen urunler
      for (const id of window.EczamSecim ? window.EczamSecim.sepetBekleyenleriAl() : []) {
        try {
          sepeteEkle(await Api.get('/api/ilaclar/' + id));
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }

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
            sepeteEkle(product);
            Object.assign(sepet.find(k => k.ilac_id === row.id), {adet: row.adet, kullanim: row.kullanim});
          } catch (err) { UI.toast(err.message, 'error'); }
        }
        sepetiCiz();
      }
      let aramaTimer;
      const aramaInput = document.getElementById('pos-arama');
      aramaInput.addEventListener('input', (e) => {
        clearTimeout(aramaTimer);
        aramaIsteginiIptalEt();
        aramaSira += 1;
        sonAramaSonuclari = [];
        sonAramaSorgusu = '';
        document.getElementById('arama-tbody').replaceChildren();
        isaretKoy('eczam:pos-arama-girdi');
        // Karekod okutuluyorsa okuyucunun Enter'ini bekle, ara sonuc listesi gosterme
        if (UI.karekodaBenziyor(e.target.value)) return;
        const q = e.target.value.trim();
        if (!q) {
          aramaSonuclariniCiz('');
          return;
        }
        aramaTimer = setTimeout(
          () => aramaSonuclariniCiz(q, { barkodOncelik: BARKOD_DESEN.test(q) }).catch((err) => UI.toast(err.message, 'error')),
          ARAMA_DEBOUNCE_MS
        );
      });
      aramaInput.addEventListener('keydown', async (e) => {
        if (e.key !== 'Enter') return;
        if (UI.karekodaBenziyor(aramaInput.value)) {
          e.preventDefault();
          clearTimeout(aramaTimer);
          aramaIsteginiIptalEt();
          enterIsaretiBaslat();
          await karekodIleEkle(aramaInput.value);
          bekleyenEnterIsareti = false;
          aramaInput.value = '';
          if (aramaInput.isConnected && document.activeElement !== aramaInput) aramaInput.focus();
          return;
        }
        const q = aramaInput.value.trim();
        if (!q) return;
        e.preventDefault();
        clearTimeout(aramaTimer);
        enterIsaretiBaslat();
        try {
          const [ilk] = sonAramaSorgusu === q && sonAramaSonuclari.length
            ? sonAramaSonuclari
            : await aramaSonuclariniCiz(q, { barkodOncelik: true });
          if (ilk) sepeteEkle(ilk);
          else bekleyenEnterIsareti = false;
        } catch (err) {
          bekleyenEnterIsareti = false;
          UI.toast(err.message, 'error');
        }
        if (aramaInput.isConnected && document.activeElement !== aramaInput) aramaInput.focus();
      });

      container.querySelectorAll('[data-hizli]').forEach((b) =>
        b.addEventListener('click', () => {
          const u = hizliUrunler.find((x) => x.id === Number(b.dataset.hizli));
          if (u) sepeteEkle(u);
        })
      );

      // Kasadan cikmadan hizli musteri kaydi: ad ve telefon yeterli
      document.getElementById('pos-musteri-ekle').addEventListener('click', () => {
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
        modal.querySelector('#hizli-musteri-form').addEventListener('submit', async (e) => {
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
        });
      });

      document.getElementById('arama-tbody').addEventListener('click', (e) => {
        const muadilBtn = e.target.closest('[data-muadil]');
        if (muadilBtn) {
          muadilleriGoster(Number(muadilBtn.dataset.muadil));
          return;
        }
        const tr = e.target.closest('tr[data-id]');
        if (!tr) return;
        const ilac = sonAramaSonuclari.find((i) => i.id === Number(tr.dataset.id));
        if (ilac) sepeteEkle(ilac);
      });

      document.getElementById('pos-sepet-cubuk').addEventListener('click', () => {
        document.getElementById('sepet-liste').closest('.card').scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
      document.getElementById('sepet-liste').addEventListener('input', (e) => {
        if (e.target.classList.contains('sepet-kullanim')) {
          sepet[Number(e.target.dataset.idx)].kullanim = e.target.value;
          return;
        }
        if (!e.target.classList.contains('sepet-adet')) return;
        const idx = Number(e.target.dataset.idx);
        let val = Number(e.target.value) || 1;
        val = Math.max(1, Math.min(val, sepet[idx].mevcutStok));
        sepet[idx].adet = val;
        sepetiCiz();
      });

      document.getElementById('sepet-liste').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action="cikar"]');
        if (!btn) return;
        sepet.splice(Number(btn.dataset.idx), 1);
        sepetiCiz();
      });

      document.getElementById('pos-indirim').addEventListener('input', () => sepetiCiz());
      document.getElementById('pos-odeme').addEventListener('change', () => {
        karmaGuncelle();
        onizlemeGuncelle();
      });
      document.getElementById('pos-recete').addEventListener('change', () => {
        recetePaneliniGuncelle();
        onizlemeGuncelle();
      });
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
        const bilgi = document.getElementById('pos-sigorta-bilgi');
        if (bilgi) bilgi.innerHTML = sigortaTutari() > 0 ? `${WebDil.t("Kurum payı")} <b>${UI.tl(sigortaTutari())}</b> · ${WebDil.t("hastanın ödeyeceği")} <b>${UI.tl(odenecekTutar())}</b>` : '';
        paraUstuGuncelle();
        karmaGuncelle();
      };
      document.getElementById('pos-sigorta-kurum')?.addEventListener('change', sigortaGuncelle);
      document.getElementById('pos-sigorta-tutar')?.addEventListener('input', sigortaGuncelle);

      musteriInput.addEventListener('change', async () => {
        const id = musteriInput.value;
        document.getElementById('pos-puan-kullan').value = 0;
        onizlemeGuncelle();
        const uyariDiv = document.getElementById('pos-saglik-uyarisi');
        etkilesimKontrolEt();
        uyariDiv.innerHTML = '';
        if (id) {
          const detay = await Api.get('/api/musteriler/' + id).catch(() => null);
          if (!detay || !musteriInput.isConnected || musteriInput.value !== id) return;
          if (detay.saglik_notu) uyariDiv.innerHTML = `<p style="background:var(--danger-soft);color:var(--danger);padding:8px 10px;border-radius:var(--radius-sm);font-size:12px;margin-top:6px">⚕ ${UI.esc(detay.saglik_notu)}</p>`;
          if (detay.veresiye_bakiyesi > 0 || detay.veresiye_limiti != null) {
            uyariDiv.insertAdjacentHTML(
              'beforeend',
              `<p class="pos-cari-bilgi">${WebDil.t("Veresiye borcu:")} <b>${UI.tl(detay.veresiye_bakiyesi)}</b>${
                detay.veresiye_limiti != null ? ` · Limit: ${UI.tl(detay.veresiye_limiti)}` : ''
              }</p>`
            );
          }
        }
      });

      document.getElementById('pos-tamamla').addEventListener('click', async () => {
        if (sepet.length === 0) {
          UI.toast(WebDil.t("Sepet boş"), 'error');
          return;
        }
        const musteriId = document.getElementById('pos-musteri').value;
        const odemeTipi = document.getElementById('pos-odeme').value;
        if (
          sonEtkilesim &&
          (sonEtkilesim.alerji.length ||
            sonEtkilesim.etkilesimler.some((x) => x.seviye === 'ciddi') ||
            (sonEtkilesim.hasta || []).some((x) => x.seviye === 'ciddi'))
        ) {
          const onay = await UI.onay(
            'Sepette CİDDİ etkileşim, alerji, gebelik veya yaş uyarısı var. Eczacı değerlendirmesini yaptıysanız satışa devam etmek istiyor musunuz?',
            { tehlikeli: true }
          );
          if (!onay) return;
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

        try {
          const satis = await Api.post('/api/satislar', {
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
            karekodlar: sepetKarekod.filter((k) => sepet.some((s) => s.ilac_id === k.ilac_id)).map((k) => k.kod),
            kalemler: sepet.map((k) => ({ ilac_id: k.ilac_id, adet: k.adet, kullanim: k.kullanim || null, oneri: k.oneri ? 1 : undefined }))
          });
          sepetKarekod = [];

          const uyariMetni = satis.kritik_stok_uyarisi.length
            ? '<p style="color:var(--warning)">Uyarı: ' +
              satis.kritik_stok_uyarisi.map((u) => `${UI.esc(u.ad)} (kalan: ${u.kalan_stok})`).join(', ') +
              ' kritik stok seviyesinde.</p>'
            : '';

          const indirimSatiri =
            satis.indirim_tutari > 0 || satis.kampanya_indirimi > 0 || satis.puan_indirimi > 0
              ? `<div class="cart-total" style="font-size:13px;font-weight:400;padding:4px 0;border-top:none">
                   <span>${WebDil.t("Ara Toplam")}</span><span>${UI.tl(satis.ara_toplam)}</span>
                 </div>
                 ${
                   satis.kampanya_indirimi > 0
                     ? `<div class="cart-total" style="font-size:13px;font-weight:400;padding:0 0 4px;border-top:none;color:var(--success)">
                          <span>${WebDil.t("Kampanya İndirimi")}</span><span>-${UI.tl(satis.kampanya_indirimi)}</span>
                        </div>`
                     : ''
                 }
                 ${
                   satis.indirim_tutari > 0
                     ? `<div class="cart-total" style="font-size:13px;font-weight:400;padding:0 0 4px;border-top:none;color:var(--danger)">
                          <span>${WebDil.t("İndirim")}</span><span>-${UI.tl(satis.indirim_tutari)}</span>
                        </div>`
                     : ''
                 }
                 ${
                   satis.puan_indirimi > 0
                     ? `<div class="cart-total" style="font-size:13px;font-weight:400;padding:0 0 4px;border-top:none;color:var(--success)">
                          <span>Puan (${satis.kullanilan_puan})</span><span>-${UI.tl(satis.puan_indirimi)}</span>
                        </div>`
                     : ''
                 }`
              : '';

          const modal = SayfaIsleri.pencereAc(container, `
            <div id="fis-icerik">
              <h3>Satış Tamamlandı #${satis.id}</h3>
              <p style="color:var(--text-muted);font-size:12px">${UI.tarih(satis.tarih)}</p>
              <table>
                <thead><tr><th>${WebDil.t("Ürün")}</th><th class="num">${WebDil.t("Adet")}</th><th class="num">${WebDil.t("Tutar")}</th></tr></thead>
                <tbody>
                  ${satis.kalemler
                    .map(
                      (k) => `<tr><td>${UI.esc(k.ilac_adi)}${
                        k.kampanya_adi ? `<br /><small style="color:var(--success)">${UI.esc(k.kampanya_adi)} (-${UI.tl(k.kalem_indirimi)})</small>` : ''
                      }</td><td class="num">${k.adet}</td><td class="num">${UI.tl(k.birim_fiyat * k.adet)}</td></tr>`
                    )
                    .join('')}
                </tbody>
              </table>
              ${indirimSatiri}
              <div class="cart-total"><span>${WebDil.t("Toplam")}</span><span>${UI.tl(satis.toplam_tutar)}</span></div>
              ${
                satis.odemeler && satis.odemeler.length
                  ? `<p class="form-ipucu">Ödeme: ${satis.odemeler.map((o) => `${o.odeme_tipi === 'nakit' ? 'Nakit' : 'Kart'} ${UI.tl(o.tutar)}`).join(' + ')}</p>`
                  : ''
              }
              ${satis.sigorta_tutari > 0 ? `<p class="form-ipucu">${WebDil.t("Özel sigorta kurum payı")}: <b>${UI.tl(satis.sigorta_tutari)}</b>${satis.sigorta_provizyon ? ` · ${WebDil.t("Provizyon")} ${UI.esc(satis.sigorta_provizyon)}` : ''}</p>` : ''}
              ${satis.doviz_cinsi ? `<p class="form-ipucu">${WebDil.t("Döviz alındı")}: <b>${satis.doviz_tutari} ${satis.doviz_cinsi}</b> (${UI.tl(satis.doviz_tl)}) · ${WebDil.t("Para üstü")} <b>${UI.tl(satis.doviz_para_ustu)}</b></p>` : ''}
              ${satis.hediye_ceki_tutari > 0 ? `<p class="form-ipucu">${WebDil.t("Hediye çekiyle ödenen")}: <b>${UI.tl(satis.hediye_ceki_tutari)}</b></p>` : ''}
              ${satis.kazanilan_puan > 0 ? `<p class="form-ipucu">${WebDil.t("Kazanılan puan:")} <b>${satis.kazanilan_puan}</b></p>` : ''}
              ${uyariMetni}
            </div>
            <div class="modal-actions" style="flex-wrap:wrap"><button class="secondary" data-action="not">${WebDil.t("Kullanım notu gönder")}</button><button class="secondary" data-action="fatura">${WebDil.t("e-Arşiv fatura")}</button><button class="secondary" data-action="etiket">${WebDil.t("Kullanım etiketi")}</button>${['admin', 'eczaci'].includes(ctx?.user?.rol) ? `<button class="secondary" data-action="belgeler">${WebDil.t('Belgeler')}</button>` : ''}<button class="secondary" data-action="yazdir">${WebDil.t("Fiş Yazdır")}</button><button data-action="kapat">${WebDil.t("Tamam")}</button></div>
          `);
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
          UI.toast(err.message, 'error');
        }
      });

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

      const sepetiBeklet = async () => {
        if (!sepet.length) {
          UI.toast(WebDil.t("Sepet boş"), 'error');
          return;
        }
        const musteriSel = document.getElementById('pos-musteri');
        const musteriAdi = musteriSecici.urun()?.ad_soyad || '';
        const etiket = await UI.sor('Bekleyen sepet için kısa not (örn. müşteri adı):', { varsayilan: musteriAdi });
        if (etiket === null) return;
        try {
          await Api.post('/api/satislar/bekleyen', {
            etiket,
            veri: {
              sepet,
              yerel_aktarim_id: aktarim,
              recete_no: document.getElementById('pos-recete-no').value,
              musteri_id: musteriSel.value || null,
              odeme_tipi: document.getElementById('pos-odeme').value,
              indirim_yuzdesi: indirimYuzdesiOku(),
              sgk_recete: document.getElementById('pos-recete').checked
            }
          });
          UI.toast(WebDil.t("Sepet bekletildi"), 'success');
          view.render(container, ctx);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      };

      document.getElementById('pos-beklet').addEventListener('click', sepetiBeklet);
      document.getElementById('pos-bekleyenler').addEventListener('click', async () => {
        const liste = await bekleyenSayisiniGuncelle();
        const modal = UI.openModal(`
          <h3>${WebDil.t("Bekleyen Sepetler")}</h3>
          ${
            liste.length
              ? `<table><thead><tr><th>${WebDil.t("Not")}</th><th>${WebDil.t("Ürünler")}</th><th>${WebDil.t("Kasiyer")}</th><th>${WebDil.t("Saat")}</th><th></th></tr></thead><tbody>${liste
                  .map(
                    (b) => `<tr><td>${UI.esc(b.etiket || '-')}</td>
                      <td>${b.veri.sepet.map((k) => `${UI.esc(k.ad)} ×${k.adet}`).join(', ')}</td>
                      <td>${UI.esc(b.kullanici_adi || '-')}</td><td>${UI.tarih(b.tarih).slice(11)}</td>
                      <td class="actions-col"><button data-geri="${b.id}">${WebDil.t("Geri Al")}</button><button class="danger secondary" data-sil="${b.id}">${WebDil.t("Sil")}</button></td></tr>`
                  )
                  .join('')}</tbody></table>`
              : `<div class="empty-state">${WebDil.t("Bekleyen sepet yok")}</div>`
          }
          <div class="modal-actions"><button class="secondary" data-action="kapat">${WebDil.t("Kapat")}</button></div>`);
        modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
        modal.addEventListener('click', async (e) => {
          const geri = e.target.closest('[data-geri]');
          const sil = e.target.closest('[data-sil]');
          if (geri) {
            geri.disabled = true;
            try {
              if (sepet.length && !(await UI.onay('Mevcut sepet silinecek. Devam edilsin mi? (Önce bekletmek için Vazgeç deyin)', { tehlikeli: true }))) return;
              const musteriId = liste.find((b) => String(b.id) === geri.dataset.geri)?.veri.musteri_id;
              // Geri alma isteği bekleyen sepeti siler. Önce müşteri bilgisini yükle.
              const musteri = musteriId ? await Api.get('/api/musteriler/' + encodeURIComponent(musteriId)).catch((err) => {
                if (err.status === 404) return null;
                throw err;
              }) : null;
              if (!geri.isConnected || !musteriInput.isConnected) return;
              const veri = await Api.post(`/api/satislar/bekleyen/${geri.dataset.geri}/geri-al`, {});
              UI.closeModal(modal);
              sepet = veri.sepet;
              aktarim = veri.yerel_aktarim_id || null;
              document.getElementById('pos-recete-no').value = veri.recete_no || '';
              musteriSecici.sec(musteri);
              document.getElementById('pos-odeme').value = veri.odeme_tipi || 'nakit';
              document.getElementById('pos-indirim').value = veri.indirim_yuzdesi || 0;
              document.getElementById('pos-recete').checked = Boolean(veri.sgk_recete);
              sepetiCiz();
              bekleyenSayisiniGuncelle();
              UI.toast(WebDil.t("Sepet geri alındı"), 'success');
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
        });
      });

      if (genelKisayolDinleyici) document.removeEventListener('keydown', genelKisayolDinleyici);
      genelKisayolDinleyici = (e) => {
        if (location.hash !== '#satis') return;
        if (e.key === 'F2') {
          e.preventDefault();
          document.getElementById('pos-arama')?.focus();
        } else if (e.key === 'F8') {
          e.preventDefault();
          document.getElementById('pos-beklet')?.click();
        } else if (e.key === 'Enter' && e.ctrlKey) {
          e.preventDefault();
          document.getElementById('pos-tamamla')?.click();
        }
      };
      document.addEventListener('keydown', genelKisayolDinleyici);
    }
  };

  Views.satis = view;
})();
