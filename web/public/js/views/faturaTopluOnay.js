// Fatura listesinde toplu onay. Her fatura sırayla, tek tek onayın kullandığı PUT /api/faturalar/:id yolundan geçer;
// kontrol listesi maddesi hiçbir zaman kendiliğinden işaretlenmez. Paralel istek yoktur.
/* global module, SayfaIsleri */
(function () {
  const ONAYLANABILIR = ['okundu', 'kontrol', 'bekliyor'];
  const ROLLER = ['admin', 'eczaci'];
  const t = (metin, degerler) => (typeof WebDil === 'undefined'
    ? metin.replace(/\{(\w+)\}/g, (e, ad) => degerler?.[ad] ?? e)
    : WebDil.t(metin, degerler));

  const secilebilirMi = (x) => Boolean(x) && !x.iptal_tarihi && !x.mal_kabul_id && !x.mukerrer_fatura_id &&
    !(x.tedarikci_hareket_id && !x.ters_islem_hareket_id) && ONAYLANABILIR.includes(x.durum) && x.kalem_sayisi > 0;

  const ozetBilgi = (x) => ({
    id: x.id, revizyon: x.revizyon, tur: x.belge_turu || x.belge_tipi,
    ad: [x.fatura_no || `#${x.id}`, x.tedarikci_ad].filter(Boolean).join(' · '),
    kurus: Math.round((Number(x.toplam) || 0) * 100), para: x.para_birimi || 'TRY'
  });

  // Para birimleri ayrı toplanır (kuruş tamsayısı); iade faturası listedeki net toplam gibi düşülür.
  function toplamlar(secimler) {
    const harita = new Map();
    for (const s of secimler) harita.set(s.para, (harita.get(s.para) || 0) + (s.tur === 'iade' ? -s.kurus : s.kurus));
    return [...harita].map(([para, kurus]) => ({ para, kurus }));
  }
  const paraYazisi = ({ para, kurus }) =>
    `${(kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${para === 'TRY' ? 'TL' : para}`;
  const toplamYazisi = (secimler) => toplamlar(secimler).map(paraYazisi).join(' · ');

  const uyariListesi = (u) => {
    if (Array.isArray(u)) return u;
    try {
      const liste = JSON.parse(u || '[]');
      return Array.isArray(liste) ? liste : [];
    } catch {
      return [];
    }
  };

  const stokYazisi = (r) => [t('{adet} adet · Mal kabul #{no}', { adet: r.stok_adedi, no: r.mal_kabul_id }),
    r.alis_fiyati_bekleyen?.length && t('{n} ürünün katalogdaki alış fiyatı değişmedi', { n: r.alis_fiyati_bekleyen.length })].filter(Boolean).join('. ');

  // birim: { sor, kutu } — birim yazmayan fatura bir kez sorulur, yanıt bütün seçim için geçerlidir
  async function birFatura(api, secim, stok, birim = {}) {
    const yol = `/api/faturalar/${secim.id}`;
    const sonuc = (tur, neden = '') => ({ id: secim.id, ad: secim.ad, tur, neden });
    const degisti = () => sonuc('degisti', t('Seçildikten sonra başka biri değiştirmiş; üzerine yazılmadı.'));
    let yaziliyor = false;
    try {
      const f = await api.get(yol);
      if (f.revizyon !== secim.revizyon || f.iptal_tarihi || f.mal_kabul_id || !ONAYLANABILIR.includes(f.durum)) return degisti();
      const uyarilar = uyariListesi(f.uyarilar);
      if (f.durum === 'kontrol' || uyarilar.length) {
        return sonuc('elle', uyarilar.slice(0, 2).join(' ') || t('Fatura "Kontrol et" durumunda.'));
      }
      const k = await api.get(`${yol}/kontrol`);
      const nedenler = k.maddeler.filter((m) => m.sorun).map((m) => m.sorun_baslik || m.baslik);
      if (k.kesin_adaylar?.length) nedenler.push(t('Aynı fatura daha önce kayıtlı görünüyor.'));
      if (k.olasi_adaylar?.length) nedenler.push(t('Benzer bir fatura var (olası tekrar).'));
      if (nedenler.length) return sonuc('elle', nedenler.join('; '));
      yaziliyor = true;
      const r = await api.put(yol, { onayla: true, otomatik_stok: stok, kontrol_onay: [], revizyon: secim.revizyon, ...(birim.sor ? { birim_sor: true, birim_kutu: birim.kutu } : {}) });
      if (r.mal_kabul_id) return sonuc('stok', stokYazisi(r));
      if (r.stok_bekleme_nedeni) return { ...sonuc('bekliyor', r.stok_bekleme_nedeni), kod: r.stok_bekleme_kodu, revizyon: r.revizyon };
      return sonuc('onay');
    } catch (err) {
      if (err.data?.kod === 'revizyon_cakismasi') return degisti();
      if (err.data?.kod === 'birim_bos' && birim.sor && birim.kutu === undefined) {
        birim.kutu = Boolean(await birim.sor());
        return birFatura(api, secim, stok, birim);
      }
      if (Array.isArray(err.data?.maddeler)) {
        return sonuc('elle', err.data.maddeler.filter((m) => m.sorun).map((m) => m.sorun_baslik || m.baslik).join('; ') || err.message);
      }
      // Dakikalık istek sınırı: istek işlenmedi, bekleyip aynı faturayı yeniden denemek güvenlidir
      if (err.status === 429) return { ...sonuc('hata', err.message), sinir: true };
      // Yazma isteğinin yanıtı hiç gelmediyse onaylanmış olabilir; "onaylanmadı" denmez.
      return sonuc('hata', yaziliyor && !err.status ? `${err.message}. ${t('Sonuç alınamadı; faturayı açıp durumuna bakın.')}` : err.message);
    }
  }

  // Sırayla çalışır. Durdurulunca süren fatura biter, kalanlar "calismadi" olarak döner; bir hata diğerlerini durdurmaz.
  async function calistir(api, secimler, { stok = false, iptalMi = () => false, ilerleme = () => {}, birimSor, bekle = (ms) => new Promise((coz) => setTimeout(coz, ms)) } = {}) {
    const sonuclar = [];
    const birim = { sor: birimSor };
    for (const [i, secim] of secimler.entries()) {
      if (iptalMi()) {
        sonuclar.push({ id: secim.id, ad: secim.ad, tur: 'calismadi', neden: t('Durdurulduğu için işlenmedi.') });
        continue;
      }
      ilerleme({ sira: i + 1, toplam: secimler.length, ad: secim.ad });
      let s = await birFatura(api, secim, stok, birim);
      for (let deneme = 0; s.sinir && deneme < 14 && !iptalMi(); deneme++) {
        await bekle(5000);
        s = await birFatura(api, secim, stok, birim);
      }
      delete s.sinir;
      sonuclar.push(s);
    }
    return sonuclar;
  }

  const ETIKET = {
    stok: ['ok', 'Stoğa alındı'], onay: ['ok', 'Onaylandı'], bekliyor: ['warn', 'Onaylandı, stok bekliyor'],
    elle: ['warn', 'Elle kontrol gerekiyor'], degisti: ['warn', 'Değişmiş, atlandı'], hata: ['danger', 'Hata'], calismadi: ['muted', 'İşlenmedi']
  };

  const durumOku = (view) => (view.topluOnay ||= { anahtar: '', secili: new Map(), stok: false, calisiyor: false, iptal: false, ilerleme: null, sonuclar: null });

  // Liste her çizildiğinde çağrılır: satırlara seçim kutusu, tablonun üstüne toplu onay çubuğu eklenir.
  function bagla({ view, kart, liste, anahtar, faturayiAc, yenile }) {
    if (!ROLLER.includes(view.kullanici?.rol)) return;
    const d = durumOku(view);
    if (d.anahtar !== anahtar) {
      d.anahtar = anahtar;
      if (!d.calisiyor) d.secili.clear();
    }
    const uygun = new Map(liste.filter(secilebilirMi).map((x) => [x.id, ozetBilgi(x)]));
    if (!d.calisiyor) {
      const dusen = [...d.secili.keys()].filter((id) => !uygun.has(id));
      for (const id of dusen) d.secili.delete(id);
      if (dusen.length) UI.toast(t('{n} seçili fatura artık onaylanabilir durumda değil; seçimden çıkarıldı.', { n: dusen.length }), 'warning');
    }
    const belge = kart.ownerDocument;
    for (const [id, bilgi] of uygun) {
      const yer = kart.querySelector(`tr[data-id="${id}"] .fa-fatura-kimlik`);
      if (!yer) continue;
      const etiket = belge.createElement('label');
      etiket.className = 'fa-secim-kutu';
      etiket.innerHTML = `<input type="checkbox" data-toplu="${id}" data-sayfa-gecisi aria-label="${UI.esc(t('Toplu onay için seç: {ad}', { ad: bilgi.ad }))}" />`;
      etiket.addEventListener('click', (e) => e.stopPropagation());
      etiket.querySelector('input').addEventListener('change', (e) => {
        // Seçildiği andaki revizyon saklanır: sonradan değişen fatura onaylanmaz.
        if (e.target.checked) d.secili.set(id, bilgi);
        else d.secili.delete(id);
        ciz();
      });
      yer.prepend(etiket);
    }
    const cubuk = belge.createElement('div');
    cubuk.className = 'fa-secim-cubugu';
    kart.querySelector('.fa-calisma-baslik').after(cubuk);

    function ciz() {
      if (!cubuk.isConnected) return d.ciz !== ciz ? d.ciz?.() : undefined;
      for (const kutu of kart.querySelectorAll('[data-toplu]')) {
        kutu.checked = d.secili.has(Number(kutu.dataset.toplu));
        kutu.disabled = d.calisiyor;
      }
      const odak = cubuk.contains(belge.activeElement) ? belge.activeElement.id : '';
      const secimler = [...d.secili.values()];
      const hepsi = uygun.size > 0 && [...uygun.keys()].every((id) => d.secili.has(id));
      let html = '';
      if (d.calisiyor) {
        const i = d.ilerleme;
        html = `<p class="fa-secim-ilerleme" role="status">${i ? UI.esc(t('{sira} / {toplam} işleniyor: {ad}', i)) : UI.esc(t('Onayınız bekleniyor…'))}${d.iptal ? ` · ${UI.esc(t('Bu fatura bitince duracak.'))}` : ''}</p>
          ${i ? `<button type="button" class="secondary" id="fa-secim-durdur" ${d.iptal ? 'disabled' : ''}>${UI.esc(t('Durdur'))}</button>` : ''}`;
      } else if (uygun.size) {
        html = `<label class="fa-secim-etiket"><input type="checkbox" id="fa-secim-hepsi" data-sayfa-gecisi ${hepsi ? 'checked' : ''} /> ${UI.esc(t('Bu sayfadakileri seç'))}</label>
          <span role="status">${secimler.length ? `<b>${UI.esc(t('{n} fatura seçildi', { n: secimler.length }))}</b> · ${UI.esc(toplamYazisi(secimler))}` : ''}</span>
          <label class="fa-secim-etiket"><input type="checkbox" id="fa-secim-stok" data-sayfa-gecisi ${d.stok ? 'checked' : ''} /> ${UI.esc(t('Onaylanınca stoğa al'))}</label>
          <button type="button" id="fa-secim-onayla" ${secimler.length ? '' : 'disabled'}>${UI.esc(t('Seçilenleri onayla'))}</button>`;
      }
      if (d.sonuclar && !d.calisiyor) {
        const say = (...turler) => d.sonuclar.filter((s) => turler.includes(s.tur)).length;
        html += `<section class="fa-secim-sonuc" aria-label="${UI.esc(t('Toplu onay sonucu'))}">
          <p role="status"><b>${UI.esc(t('Toplu onay bitti: {onay} onaylandı ({stok} stoğa alındı), {kalan} onaylanmadı.', { onay: say('onay', 'stok', 'bekliyor'), stok: say('stok'), kalan: say('elle', 'degisti', 'hata', 'calismadi') }))}</b></p>
          <ul>${d.sonuclar.map((s) => `<li data-sonuc="${s.tur}"><span class="badge ${ETIKET[s.tur][0]}">${UI.esc(t(ETIKET[s.tur][1]))}</span> <b>${UI.esc(s.ad)}</b>${s.neden ? ` <span>${UI.esc(s.neden)}</span>` : ''} ${s.tur === 'bekliyor' && s.kod === 'tedarikci_secin' ? `<button type="button" data-stok-tedarikci="${s.id}" aria-label="${UI.esc(t('Tedarikçi seç: {ad}', { ad: s.ad }))}">${UI.esc(t('Tedarikçi seç'))}</button> ` : ''}<button type="button" class="secondary" data-toplu-ac="${s.id}" aria-label="${UI.esc(t('Faturayı aç: {ad}', { ad: s.ad }))}">${UI.esc(t('Faturayı aç'))}</button></li>`).join('')}</ul>
          <button type="button" class="secondary" id="fa-secim-kapat">${UI.esc(t('Sonuçları kapat'))}</button></section>`;
      }
      cubuk.innerHTML = html;
      cubuk.hidden = !html;
      cubuk.querySelector('#fa-secim-hepsi')?.addEventListener('change', (e) => {
        if (e.target.checked) for (const [id, bilgi] of uygun) d.secili.set(id, d.secili.get(id) || bilgi);
        else d.secili.clear();
        ciz();
      });
      cubuk.querySelector('#fa-secim-stok')?.addEventListener('change', (e) => { d.stok = e.target.checked; });
      cubuk.querySelector('#fa-secim-onayla')?.addEventListener('click', baslat);
      cubuk.querySelector('#fa-secim-durdur')?.addEventListener('click', () => { d.iptal = true; ciz(); });
      cubuk.querySelector('#fa-secim-kapat')?.addEventListener('click', () => { d.sonuclar = null; ciz(); });
      for (const b of cubuk.querySelectorAll('[data-toplu-ac]')) b.addEventListener('click', () => faturayiAc(Number(b.dataset.topluAc)));
      const bul = (id) => d.sonuclar?.find((s) => s.id === id);
      window.TedarikciSecimi?.stokNotuBagla(cubuk, (id) => bul(id).revizyon, (r, id) => {
        // Sonuç satırı yerinde güncellenir; kalan faturaların düğmeleri durur
        const s = bul(id);
        if (s) Object.assign(s, r.mal_kabul_id
          ? { tur: 'stok', neden: stokYazisi(r), kod: undefined }
          : { neden: r.stok_bekleme_nedeni || '', kod: r.stok_bekleme_kodu, revizyon: r.revizyon });
        d.ciz();
        d.yenile();
      });
      if (odak) cubuk.querySelector(`#${odak}`)?.focus();
    }

    async function baslat() {
      if (d.calisiyor || !d.secili.size) return; // çift tıklama ikinci bir tur başlatmaz
      d.calisiyor = true;
      d.iptal = false;
      d.ilerleme = null;
      const secimler = [...d.secili.values()];
      const stok = d.stok;
      const ayrilmaUyarisi = (e) => { e.preventDefault(); e.returnValue = ''; };
      try {
        ciz();
        const onaylandi = await UI.onay(
          `${t('{n} fatura sırayla tek tek onaylanacak.', { n: secimler.length })}\n${t('Toplam: {tutar}', { tutar: toplamYazisi(secimler) })}\n${t(stok ? 'Stoğa alma: Evet, onaylanan alış faturaları stoğa alınacak.' : 'Stoğa alma: Hayır, yalnız onaylanacak.')}\n${t('Elle kontrol isteyen faturalar onaylanmaz.')}`,
          { baslik: t('Seçilenleri onayla'), onayMetni: t('Onayla') });
        if (!onaylandi) return;
        d.sonuclar = null;
        window.addEventListener('beforeunload', ayrilmaUyarisi);
        const calis = () => calistir(Api, secimler, {
          stok,
          iptalMi: () => d.iptal,
          birimSor: () => UI.onay(t('Seçilen faturalarda birim yazmıyor. Miktarlar kutu mu?\nBirimi yazan satırlar değişmez. Birim fiyatı PSF’den yüksek satır kutu sayılmaz.'),
            { baslik: 'Birim yazmıyor', onayMetni: 'Evet, hepsi kutu', vazgecMetni: 'Hayır, kendim yazacağım' }),
          ilerleme: (i) => { d.ilerleme = i; d.ciz(); }
        });
        // Sayfadan ayrılınca komşu işler gibi: sayfa saklanır, iş sürer, bitince bildirilir.
        d.sonuclar = await (view.kok && typeof SayfaIsleri !== 'undefined' ? SayfaIsleri.izle(view.kok, calis) : calis());
        d.secili.clear();
      } finally {
        window.removeEventListener('beforeunload', ayrilmaUyarisi);
        d.calisiyor = false;
        d.ilerleme = null;
        d.ciz();
        if (d.sonuclar) d.yenile();
      }
    }

    d.ciz = ciz;
    d.yenile = yenile;
    ciz();
  }

  const disari = { secilebilirMi, ozetBilgi, toplamlar, toplamYazisi, birFatura, calistir, bagla };
  if (typeof module !== 'undefined' && module.exports) module.exports = disari;
  if (typeof window !== 'undefined') window.FaturaTopluOnay = disari;
})();
