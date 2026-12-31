// Acilir hizli satis penceresi: her sayfadan F9 ya da sag alttaki dugmeyle acilir.
// Barkod/karekod okut ya da ara -> sepet -> odeme -> satis; kasa sayfasina gitmeden.
// Sepet pencere kapansa da korunur; uzun islemler (SGK, karma odeme) icin "Tam kasada ac".
(function () {
  // Aynı etken madde yazılı ürün eşdeğer sayılmaz: iki ürün yan yana gösterilir, değiştirmek ve ikisini de vermek
  // ayrı seçimlerdir. islem(alternatif, degistir); kasa sayfası da kullanır
  window.EczamKarsilastir = async (asilId, altId, islem) => {
    const [asil, alt, liste] = await Promise.all([...[asilId, altId].map((id) => Api.get(`/api/ilaclar/${id}`)), Api.get(`/api/ilaclar/${asilId}/muadiller`)]);
    // "Değiştir" eski satırın adedini taşır: satılabilir kutu sayısını sunucu satışın kuralıyla verir
    alt.satilabilir = liste.find((x) => x.id === alt.id)?.satilabilir ?? 0;
    const urun = (baslik, i) => `<div class="skt-kart"><small>${WebDil.t(baslik)}</small><br><b>${UI.esc(i.ad)}</b><br>${WebDil.t('Etken Madde')}: ${UI.esc(i.etken_madde || '—')}<br>${WebDil.t('Satış fiyatı')}: ${UI.tl(i.satis_fiyati)} · ${WebDil.t('Stok')}: ${UI.esc(i.stok ?? '—')} · ${WebDil.t('Raf')}: ${UI.esc(i.raf_konumu || '—')}</div>`;
    const m = UI.openModal(`<h3>${WebDil.t('Doz ve biçimi karşılaştırın.')}</h3>${urun('Sepetteki', asil)}${urun('Diğer ürün', alt)}
      <div class="modal-actions"><button type="button" class="secondary" data-secim="vazgec">${WebDil.t('Vazgeç')}</button><button type="button" class="secondary" data-secim="ayrica">${WebDil.t('Ayrıca ekle')}</button><button type="button" data-secim="degistir">${WebDil.t('Değiştir')}</button></div>`);
    m.classList.add('satis-sorusu');
    // Hızlı satış penceresinin üstünde açılır (onay pencereleriyle aynı kat)
    m.style.zIndex = '2100';
    m.querySelectorAll('[data-secim]').forEach((b) => b.addEventListener('click', () => {
      UI.closeModal(m);
      if (b.dataset.secim !== 'vazgec') islem(alt, b.dataset.secim === 'degistir');
    }));
  };
  // Aynı etken madde listelerinde satılamayan ürünün ekle düğmesi yerine yazılan söz
  window.EczamEngelYazisi = (u) => u.engel ? WebDil.t(u.engel === 'geri_cagirma' ? 'Geri çağrılan parti: ayırın, satmayın' : 'Yalnız tarihi geçmiş kutu var: satmayın') : '';
  // Miadi yaklasan parti / ayni etken madde kartlari (kasa sayfasi da kullanir)
  window.EczamSktKart = (liste) =>
    (liste || [])
      .map((u) => {
        const tr = (t) => String(t || '').split('-').reverse().join('.');
        const satir = [];
        if (u.once_parti) satir.push(`<b>${UI.esc(u.ad)}</b>: önce SKT ${tr(u.once_parti.skt)} olan partiyi verin${u.once_parti.parti_no ? ` (parti ${UI.esc(u.once_parti.parti_no)})` : ''} · ${u.once_parti.kalan_gun} gün kaldı`);
        if (u.gecmis_parti) satir.push(`<b>${UI.esc(u.ad)}</b>: ${WebDil.t('stokta yalnız tarihi geçmiş parti var (SKT {skt}), satışa vermeyin', { skt: tr(u.gecmis_parti.skt) })}`);
        if (u.cagrilan) satir.push(`<b>${UI.esc(u.ad)}</b>: ${WebDil.t('stokta yalnız geri çağrılan parti ({parti}) var. Ayırın, satmayın', { parti: UI.esc(u.cagrilan.parti_no) })}`);
        if (u.indirim && !u.indirim.kampanya_var) satir.push(`Miadı yaklaşan fazla stok (${u.indirim.fazla} kutu): %${u.indirim.yuzde} indirimle ${UI.tl(u.indirim.indirimli_fiyat)} önerilebilir`);
        if (u.alternatif) satir.push(`${WebDil.t('Aynı etken madde yazılı:')} <b>${UI.esc(u.alternatif.ad)}</b> (SKT ${tr(u.alternatif.skt)}). ${WebDil.t('Doz ve biçimi karşılaştırın.')} <button type="button" class="secondary" data-karsilastir="${u.alternatif.ilac_id}" data-yerine="${u.ilac_id}" style="padding:3px 9px;font-size:12px">${WebDil.t('Karşılaştır')}</button>`);
        return `<div class="skt-kart">${satir.join('<br>')}</div>`;
      })
      .join('');
  const ODEMELER = [
    ['nakit', WebDil.t("Nakit")],
    ['kredi_karti', WebDil.t("Kart")],
    ['veresiye', WebDil.t("Veresiye")]
  ];
  const RECETE = { kirmizi: WebDil.t("Kırmızı"), yesil: WebDil.t("Yeşil"), mor: WebDil.t("Mor"), turuncu: WebDil.t("Turuncu") };
  // Satışı durduran iki 409'un pencereleri; kasa sayfası (views/satis.js) da kullanır
  const ciddiler = (liste) => (liste || []).filter((x) => x.seviye === 'ciddi');
  // Pencere açıldığı anda gövdenin son öğesidir; dokunmatik kasada düğmeler 44px olsun (style.css)
  const isaretle = (cevap) => {
    document.body.lastElementChild.classList.add('satis-sorusu');
    return cevap;
  };
  window.EczamSatisOnayi = {
    ciddiVar: (u) => Boolean(u.alerji?.length || ciddiler(u.etkilesimler).length || ciddiler(u.hasta).length),
    ciddiSor(u) {
      const satirlar = [
        ...ciddiler(u.etkilesimler).map((e) => `${e.urun_a} + ${e.urun_b}: ${e.aciklama || ''}`),
        ...(u.alerji || []).map((a) => `${a.urun}: ${WebDil.t('Alerji/sağlık notu:')} ${a.madde}`),
        ...ciddiler(u.hasta).map((h) => `${h.urun}: ${h.mesaj}`)
      ];
      const soru = WebDil.t('Sepette CİDDİ etkileşim, alerji, gebelik veya yaş uyarısı var. Eczacı değerlendirmesini yaptıysanız satışa devam etmek istiyor musunuz?');
      return isaretle(UI.onay([soru, '', ...satirlar].join('\n'), { tehlikeli: true }));
    },
    tutarDegisti(eskiKurus, yeniKurus, ek = '') {
      const mesaj = WebDil.t('Tutar değişti: {eski} yerine {yeni}. Satış yapılmadı; kontrol edip yeniden tamamlayın.', { eski: UI.tl(eskiKurus / 100), yeni: UI.tl(yeniKurus / 100) });
      return isaretle(UI.bilgi(ek ? `${mesaj} ${WebDil.t(ek)}` : mesaj, { baslik: 'Tutar değişti' }));
    }
  };
  const d = { sepet: [], karekodlar: [], musteri: null, odeme: 'nakit', recete: {}, acik: false, sonSatis: null };
  // Ciddi uyarıya verilen "evet" yalnız o sepet ve müşteri içindir
  let onayliSepet = null;
  const sepetImzasi = () => `${d.musteri ? d.musteri.id : ''}:${d.sepet.map((k) => `${k.ilac.id}x${k.adet}`).join()}`;
  // #hs-toplam'da o an yazan tutar
  let gorunenToplam = 0;
  const toplamYaz = (tutar) => {
    gorunenToplam = tutar;
    if ($('#hs-toplam')) $('#hs-toplam').textContent = UI.tl(tutar);
    // Son basılan düğme neyi onayladığını söyler: ödeme türü ve tutar
    if ($('#hs-tamamla')) $('#hs-tamamla').textContent = d.sepet.length ? `${WebDil.t('Tamamla')} · ${ODEMELER.find(([k]) => k === d.odeme)[1]} · ${UI.tl(tutar)}` : WebDil.t('Satışı tamamla');
  };
  const kurusa = (tutar) => Math.round(tutar * 100);
  const tahminiToplam = () => d.sepet.reduce((t, k) => t + k.ilac.satis_fiyati * k.adet, 0);
  let satisSuruyor = false;
  let kok = null;
  let odagiGeriVer;
  let aramaSayaci = 0;
  let onizlemeSayaci = 0;
  let uyariSayaci = 0;
  let aktarim = null;

  const $ = (s) => kok && kok.querySelector(s);
  const esc = (m) => UI.esc(m == null ? '' : String(m));
  const girisVar = () => typeof CURRENT_USER !== 'undefined' && CURRENT_USER;

  function dugmeKur() {
    if (document.getElementById('hs-fab')) return;
    const b = document.createElement('button');
    b.id = 'hs-fab';
    b.type = 'button';
    b.title = 'Hızlı satış (F9)';
    b.setAttribute('aria-label', WebDil.t("Hızlı satış penceresini aç (F9)"));
    b.innerHTML = `<span aria-hidden="true" class="hs-fab-ikon">${Ikon.svg('satis')}</span><span class="hs-fab-yazi">${WebDil.t("Hızlı satış")}</span><span class="hs-fab-sayi" hidden></span>`;
    b.addEventListener('click', ac);
    document.body.appendChild(b);
    const goster = () => {
      // Kasa sayfasinda zaten tam satis ekrani var
      b.hidden = !girisVar() || location.hash.startsWith('#satis') || location.pathname.endsWith('login.html');
    };
    window.addEventListener('hashchange', goster);
    goster();
    // Oturum ilk yüklemede /auth/me yanıtıyla açılır, adres değişmeyebilir.
    const kullaniciAlani = document.getElementById('user-name');
    if (!girisVar() && kullaniciAlani) {
      const izleyici = new MutationObserver(() => {
        goster();
        if (girisVar()) izleyici.disconnect();
      });
      izleyici.observe(kullaniciAlani, { childList: true });
    }
  }
  function sayiGuncelle() {
    const s = document.querySelector('#hs-fab .hs-fab-sayi');
    if (!s) return;
    const n = d.sepet.reduce((t, k) => t + k.adet, 0);
    s.hidden = !n;
    s.textContent = n;
  }

  function ac() {
    if (!girisVar()) return;
    if (d.acik) return $('#hs-ara') && $('#hs-ara').focus();
    d.acik = true;
    window.EczamSecim?.hizliSepetiBirak(); // tam kasanın henüz almadığı sepet burada sürer
    document.querySelectorAll('.hs-perde').forEach((p) => p.remove()); // kapanış canlandırması süren eski pencere
    kok = document.createElement('div');
    kok.className = 'hs-perde';
    kok.innerHTML = `<div class="hs-pencere" role="dialog" aria-modal="true" aria-label="${WebDil.t("Hızlı satış")}">
      <div class="hs-ust"><b>${WebDil.t("Hızlı satış")}</b><span class="form-ipucu">${WebDil.t("Barkodu okutun ya da arayın · Enter ekler · Ctrl+Enter satar · Esc kapatır")}</span><button type="button" class="secondary hs-kapat" aria-label="${WebDil.t("Kapat")}">✕</button></div>
      <div class="hs-govde">
        <div class="hs-sol">
          <div id="hs-kapanis-uyari" hidden></div>
          <div class="hs-ara-kutu"><input id="hs-ara" aria-label="${WebDil.dil === 'en' ? 'Search for a product' : 'Ürün ara'}" autocomplete="off" placeholder="${WebDil.t("Ürün adı, barkod ya da karekod…")}" /><div id="hs-sonuc" class="hs-sonuc" hidden></div></div>
          <div id="hs-sepet" class="hs-sepet"></div>
          <div id="hs-uyari"></div>
        </div>
        <div class="hs-sag">
          <label for="hs-musteri">${WebDil.t("Müşteri")}</label>
          <div class="hs-ara-kutu"><input id="hs-musteri" autocomplete="off" placeholder="${WebDil.t("Perakende (ad, telefon, TC ile ara)")}" /><div id="hs-musteri-sonuc" class="hs-sonuc" hidden></div></div>
          <div id="hs-musteri-secili"></div>
          <label style="margin-top:10px">${WebDil.t("Ödeme")}</label>
          <div class="hs-odeme" role="group" aria-label="${WebDil.t("Ödeme")}">${ODEMELER.map(([k, a]) => `<button type="button" class="secondary" data-odeme="${k}">${a}</button>`).join('')}</div>
          <div id="hs-recete"></div>
          <div class="hs-toplam"><span>${WebDil.t("Toplam")}</span><b id="hs-toplam">${WebDil.t("0,00 TL")}</b></div>
          <div id="hs-kampanya" class="form-ipucu"></div>
          <button type="button" id="hs-tamamla" class="hs-tamamla" disabled>${WebDil.t("Satışı tamamla")}</button>
          <button type="button" id="hs-kasa" class="secondary" style="width:100%;margin-top:8px">${WebDil.t("Tam kasada aç (SGK, karma ödeme…)")}</button>
          <button type="button" id="hs-bosalt" class="secondary" style="width:100%;margin-top:8px">${WebDil.t("Sepeti boşalt")}</button>
        </div>
      </div>
    </div>`;
    document.body.appendChild(kok);
    kok.addEventListener('mousedown', (e) => {
      if (e.target === kok) kapat();
    });
    $('.hs-kapat').addEventListener('click', kapat);
    $('#hs-ara').addEventListener('input', aramaYap);
    $('#hs-ara').addEventListener('keydown', aramaTus);
    $('#hs-musteri').addEventListener('input', musteriAra);
    kok.querySelectorAll('[data-odeme]').forEach((b) =>
      b.addEventListener('click', () => {
        d.odeme = b.dataset.odeme;
        ciz();
      })
    );
    $('#hs-tamamla').addEventListener('click', UI.kilitli(tamamla));
    $('#hs-bosalt').addEventListener('click', () => {
      Object.assign(d, { sepet: [], karekodlar: [], musteri: null, recete: {}, sonSatis: null });
      aktarim = null;
      ciz();
      $('#hs-ara').focus();
    });
    $('#hs-kasa').addEventListener('click', () => {
      if (!d.sepet.length) return UI.toast(WebDil.t("Sepet boş"), 'error');
      if (satisSuruyor) return;
      kapat();
      window.EczamSecim.hizliSepetiGonder({ oku: kasayaGidecek, alindi: kasaAldi });
    });
    ciz();
    UI.kasaUyarisiYukle?.($('#hs-kapanis-uyari'));
    requestAnimationFrame(() => kok && kok.classList.add('acik'));
    odagiGeriVer = UI.pencereOdagi(kok.firstElementChild, $('#hs-ara'));
  }

  // Tam kasaya giden sepetin o anki hali. Pencere yeniden açıldıysa sepet burada kalır.
  // Ciddi uyarıya verilen "evet" taşınmaz: tam kasa yeniden sorar.
  function kasayaGidecek() {
    if (d.acik || satisSuruyor || !d.sepet.length) return null;
    return {
      kalemler: d.sepet.map((k) => ({ ilac: k.ilac, adet: k.adet, kullanim: k.kullanim, oneri: k.oneri })),
      karekodlar: d.karekodlar.map((k) => ({ ...k })),
      musteri: d.musteri,
      odeme: d.odeme,
      recete: { ...d.recete },
      aktarim
    };
  }
  // Sepet ancak tam kasa kurduktan sonra silinir
  function kasaAldi() {
    Object.assign(d, { sepet: [], karekodlar: [], musteri: null, recete: {}, odeme: 'nakit' });
    aktarim = null;
    onayliSepet = null;
    sayiGuncelle();
  }

  function kapat() {
    if (!kok) return;
    const k = kok;
    kok = null;
    d.acik = false;
    k.classList.remove('acik');
    k.inert = true; // kapanış canlandırması sürerken kasa kısayolu ve okutma bu perdeye takılmaz
    odagiGeriVer?.();
    odagiGeriVer = null;
    setTimeout(() => k.remove(), 180);
    sayiGuncelle();
  }

  // ---- Urun arama / barkod ----
  let gecikme;
  const urunAra = (q, limit) => Api.get('/api/ilaclar/ara?' + new URLSearchParams({ q, limit })).then((r) => r.satirlar);

  function aramaYap() {
    clearTimeout(gecikme);
    const ara = $('#hs-ara');
    const kutu = $('#hs-sonuc');
    const q = ara.value.trim();
    const s = ++aramaSayaci;
    kutu.hidden = true;
    if (q.length < 2 || /^\d{8,}$/.test(q) || UI.karekodaBenziyor(q)) return;
    gecikme = setTimeout(async () => {
      const liste = await urunAra(q, 8).catch(() => []);
      if (s !== aramaSayaci || !kok || !ara.isConnected || ara.value.trim() !== q) return;
      kutu.hidden = false;
      kutu.innerHTML = liste.length
        ? liste
            .map(
              (u, i) => `<button type="button" class="hs-oneri${i === 0 ? ' secili' : ''}" data-i="${i}"><span>${esc(u.ad)}${u.recete_turu ? ` <span class="badge danger">${RECETE[u.recete_turu]}</span>` : ''}</span><small>${UI.tl(u.satis_fiyati)} · stok ${u.stok}${u.raf_konumu ? ' · ' + esc(u.raf_konumu) : ''}</small></button>`
            )
            .join('')
        : `<div class="form-ipucu" style="padding:8px">${WebDil.t("Ürün bulunamadı")}</div>`;
      kutu._liste = liste;
      kutu.querySelectorAll('[data-i]').forEach((b) => {
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', () => ekle(kutu._liste[Number(b.dataset.i)]));
      });
    }, 180);
  }
  async function aramaTus(e) {
    const kutu = $('#hs-sonuc');
    const butonlar = kutu ? [...kutu.querySelectorAll('[data-i]')] : [];
    const sec = butonlar.findIndex((b) => b.classList.contains('secili'));
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && butonlar.length && !kutu.hidden) {
      e.preventDefault();
      const yeni = (sec + (e.key === 'ArrowDown' ? 1 : -1) + butonlar.length) % butonlar.length;
      butonlar.forEach((b, i) => b.classList.toggle('secili', i === yeni));
      return;
    }
    if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const q = e.target.value.trim();
    if (!q) return;
    try {
      if (UI.karekodaBenziyor(q)) {
        const r = await UI.karekodSorgula(q);
        if (!r.ilac) throw new Error('Karekoddaki ürün katalogda yok');
        if (r.seri_durum === 'satis') throw new Error(`Seri ${r.karekod.seri_no} daha önce satılmış görünüyor`);
        if (r.karekod.skt && r.karekod.skt < UI.bugun()) throw new Error(`Bu kutunun miadı geçmiş (${UI.tarih(r.karekod.skt)})`);
        if (r.geri_cagirma) throw new Error(WebDil.t('{urun}: {parti} partisi geri çağrıldı. Satılamaz, kutuyu ayırın!', { urun: r.ilac.ad, parti: r.karekod.parti_no }));
        if (d.karekodlar.some((k) => k.kod === q)) throw new Error('Bu kutu zaten sepette');
        d.karekodlar.push({ kod: q, ilac_id: r.ilac.id, seri_no: r.karekod.seri_no });
        return ekle(r.ilac);
      }
      if (/^\d{8,14}$/.test(q)) {
        const { satirlar: [tamEslesme] } = await Api.get('/api/ilaclar/ara?' + new URLSearchParams({ barkod: q, limit: 1 }));
        if (tamEslesme) return ekle(tamEslesme);
        const { satirlar, toplam } = await Api.get('/api/ilaclar/ara?' + new URLSearchParams({ q, limit: 1 }));
        const u = toplam === 1 ? satirlar[0] : null;
        if (!u) throw new Error(`Barkod ${q} katalogda yok`);
        return ekle(u);
      }
      if (kutu && !kutu.hidden && kutu._liste?.length) return ekle(kutu._liste[Math.max(0, sec)]);
      if (q.length >= 2) {
        clearTimeout(gecikme);
        const s = ++aramaSayaci;
        const [urun] = await urunAra(q, 1);
        if (s === aramaSayaci && kok && $('#hs-ara') === e.target && e.target.value.trim() === q) ekle(urun);
      }
    } catch (err) {
      UI.toast(err.message, 'error');
      e.target.select();
    }
  }

  // Urun basina okutulan karekod sayisi adedi gecemez: adet azalinca en son okutulan seri cikar, kasiyere soylenir
  function karekodlariKirp() {
    const sayac = new Map();
    const cikarilan = [];
    d.karekodlar = d.karekodlar.filter((k) => {
      const n = (sayac.get(k.ilac_id) || 0) + 1;
      sayac.set(k.ilac_id, n);
      const izin = d.sepet.filter((x) => x.ilac.id === k.ilac_id).reduce((t, x) => t + x.adet, 0);
      if (n <= izin) return true;
      cikarilan.push(k);
      return false;
    });
    for (const k of cikarilan.reverse()) {
      const ad = d.sepet.find((x) => x.ilac.id === k.ilac_id)?.ilac.ad || 'Ürün';
      UI.toast(`${ad}: adet azaldığı için son okutulan karekod${k.seri_no ? ` (seri ${k.seri_no})` : ''} çıkarıldı`, 'warning');
    }
  }

  function ekle(ilac, { oneri = false } = {}) {
    if (!ilac) return;
    d.sonSatis = null;
    const k = d.sepet.find((x) => x.ilac.id === ilac.id);
    const mevcut = k ? k.adet : 0;
    if (ilac.stok !== undefined && mevcut + 1 > ilac.stok) return UI.toast(`${ilac.ad}: stokta ${ilac.stok} adet var`, 'error');
    if (k) k.adet += 1;
    else d.sepet.push({ ilac, adet: 1, kullanim: '', oneri });
    const ara = $('#hs-ara');
    if (ara) {
      ara.value = '';
      $('#hs-sonuc').hidden = true;
      ara.focus();
    }
    ciz();
  }

  // ---- Musteri ----
  let mGecikme;
  function musteriAra(e) {
    clearTimeout(mGecikme);
    const q = e.target.value.trim();
    const kutu = $('#hs-musteri-sonuc');
    kutu.hidden = true;
    if (q.length < 2) return;
    mGecikme = setTimeout(async () => {
      const liste = await Api.get('/api/musteriler?' + new URLSearchParams({ q, limit: 6 })).catch(() => []);
      if (!kok || !kutu.isConnected || e.target.value.trim() !== q) return;
      kutu.hidden = false;
      kutu.innerHTML = liste.length
        ? liste.map((m, i) => `<button type="button" class="hs-oneri" data-m="${i}"><span>${esc(m.ad_soyad)}</span><small>${esc(m.telefon || '')}${m.puan ? ` · ${m.puan} puan` : ''}</small></button>`).join('')
        : `<div class="form-ipucu" style="padding:8px">${WebDil.t("Müşteri bulunamadı")}</div>`;
      kutu.querySelectorAll('[data-m]').forEach((b) => {
        b.addEventListener('mousedown', (ev) => ev.preventDefault());
        b.addEventListener('click', () => {
          d.musteri = liste[Number(b.dataset.m)];
          kutu.hidden = true;
          e.target.value = '';
          ciz();
          $('#hs-musteri').focus();
        });
      });
    }, 200);
  }

  // ---- Cizim ----
  function ciz() {
    sayiGuncelle();
    if (onayliSepet !== sepetImzasi()) onayliSepet = null;
    if (!kok) return;
    const sepet = $('#hs-sepet');
    if (d.sonSatis) {
      const s = d.sonSatis;
      sepet.innerHTML = `<div class="hs-bitti"><div class="hs-bitti-ikon">✓</div><h3>${WebDil.t("Satış tamamlandı")}</h3><p>${WebDil.t("Fiş")} #${s.id} · <b>${UI.tl(s.toplam_tutar)}</b></p>
        ${(s.kritik_stok_uyarisi || []).length ? `<p class="form-ipucu">${WebDil.t("Kritik stok:")} ${s.kritik_stok_uyarisi.map((u) => esc(u.ad || u)).join(', ')}</p>` : ''}
        ${(s.uyarilar || []).map((u) => `<p role="alert"><span class="badge danger">${WebDil.t('Geri çağırma')}</span> ${esc(u.mesaj)}</p>`).join('')}
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap"><button type="button" class="secondary" id="hs-not">${WebDil.t("Kullanım notu gönder")}</button><button type="button" class="secondary" id="hs-etiket">${WebDil.t("Kullanım etiketi")}</button><button type="button" id="hs-yeni">${WebDil.t("Yeni satış")}</button></div></div>`;
      $('#hs-not').addEventListener('click', () => hastaNotu(s.id));
      $('#hs-etiket').addEventListener('click', () => window.KullanimEtiketleriAc && window.KullanimEtiketleriAc(s.id));
      $('#hs-yeni').addEventListener('click', () => {
        d.sonSatis = null;
        ciz();
        $('#hs-ara').focus();
      });
    } else
      sepet.innerHTML = d.sepet.length
        ? d.sepet
            .map(
              (k, i) => `<div class="hs-satir"><div class="hs-ad">${esc(k.ilac.ad)}<small>${UI.tl(k.ilac.satis_fiyati)} ${WebDil.t("/ adet")}${k.ilac.raf_konumu ? ' · raf ' + esc(k.ilac.raf_konumu) : ''}</small>
                ${['ilac', 'takviye', undefined, null].includes(k.ilac.urun_tipi) ? `<input class="hs-kullanim" data-k="${i}" placeholder="${WebDil.t("Kullanım (örn. günde 2x1 tok)")}" value="${esc(k.kullanim)}" />` : ''}</div>
                <div class="hs-adet"><button type="button" class="secondary" data-eksi="${i}" aria-label="${WebDil.t("Azalt")}">−</button><b>${k.adet}</b><button type="button" class="secondary" data-arti="${i}" aria-label="${WebDil.t("Arttır")}">+</button></div>
                <b class="hs-tutar">${UI.tl(k.ilac.satis_fiyati * k.adet)}</b><button type="button" class="hs-sil" data-sil="${i}" aria-label="${WebDil.t("Çıkar")}">✕</button></div>`
            )
            .join('')
        : `<div class="hs-bos">${WebDil.t("Sepet boş — barkodu okutun ya da ürün arayın")}</div>`;
    sepet.querySelectorAll('[data-arti]').forEach((b) =>
      b.addEventListener('click', () => {
        const k = d.sepet[Number(b.dataset.arti)];
        if (k.ilac.stok !== undefined && k.adet + 1 > k.ilac.stok) return UI.toast(`Stokta ${k.ilac.stok} adet var`, 'error');
        k.adet += 1;
        ciz();
      })
    );
    sepet.querySelectorAll('[data-eksi]').forEach((b) =>
      b.addEventListener('click', () => {
        const k = d.sepet[Number(b.dataset.eksi)];
        if (--k.adet <= 0) d.sepet.splice(Number(b.dataset.eksi), 1);
        karekodlariKirp();
        ciz();
      })
    );
    sepet.querySelectorAll('[data-sil]').forEach((b) =>
      b.addEventListener('click', () => {
        const k = d.sepet.splice(Number(b.dataset.sil), 1)[0];
        d.karekodlar = d.karekodlar.filter((x) => x.ilac_id !== k.ilac.id);
        ciz();
      })
    );
    sepet.querySelectorAll('.hs-kullanim').forEach((i) => i.addEventListener('input', () => (d.sepet[Number(i.dataset.k)].kullanim = i.value)));

    kok.querySelectorAll('[data-odeme]').forEach((b) => {
      b.classList.toggle('active', b.dataset.odeme === d.odeme);
      b.setAttribute('aria-pressed', b.dataset.odeme === d.odeme);
    });
    $('#hs-musteri-secili').innerHTML = d.musteri
      ? `<div class="hs-musteri"><span><b>${esc(d.musteri.ad_soyad)}</b>${d.musteri.puan ? ` <small class="form-ipucu">${d.musteri.puan} puan</small>` : ''}</span><button type="button" class="secondary" id="hs-musteri-kaldir">${WebDil.t("Kaldır")}</button></div>`
      : '';
    const mk = $('#hs-musteri-kaldir');
    if (mk)
      mk.addEventListener('click', () => {
        d.musteri = null;
        ciz();
      });
    // Receteli (renkli recete) urun varsa recete alanlari
    const turler = [...new Set(d.sepet.map((k) => k.ilac.recete_turu).filter(Boolean))];
    const rk = $('#hs-recete');
    if (turler.length && !d.sonSatis) {
      d.recete.recete_turu = turler[0];
      rk.innerHTML = `<div class="hs-recete"><b>${RECETE[turler[0]] || ''} reçete bilgisi</b>${turler.length > 1 ? `<div style="color:var(--danger)">${WebDil.t("Farklı renkte reçeteli ürünler aynı satışta olamaz")}</div>` : ''}
        <input data-r="recete_no" placeholder="${WebDil.t("Reçete no")}" value="${esc(d.recete.recete_no || '')}" />
        <input data-r="doktor_adi" placeholder="${WebDil.t("Doktor adı")}" value="${esc(d.recete.doktor_adi || '')}" />
        <input data-r="hasta_tc" placeholder="${WebDil.t("Hasta TC")}" inputmode="numeric" maxlength="11" value="${esc(d.recete.hasta_tc || (d.musteri && d.musteri.tc_no) || '')}" />
        <input data-r="recete_tarihi" type="date" value="${esc(d.recete.recete_tarihi || UI.bugun())}" /></div>`;
      rk.querySelectorAll('[data-r]').forEach((i) => {
        d.recete[i.dataset.r] = i.value;
        i.addEventListener('input', () => (d.recete[i.dataset.r] = i.value));
      });
      if (d.musteri && d.musteri.tc_no === undefined) tcGetir(d.musteri);
    } else {
      rk.innerHTML = '';
      d.recete = {};
    }
    $('#hs-tamamla').disabled = !d.sepet.length || Boolean(d.sonSatis);
    // Önizleme gelene kadar büyük toplam eski sepetin tutarında kalmasın
    if (d.sepet.length && !d.sonSatis) toplamYaz(tahminiToplam());
    onizle();
    uyarilar();
  }

  // Müşteri listesinde TC yoktur; yalnız renkli reçeteli satışta seçilen kişinin kartından okunur
  async function tcGetir(musteri) {
    musteri.tc_no = null;
    const kart = await Api.get('/api/musteriler/' + musteri.id).catch(() => null);
    musteri.tc_no = kart?.tc_no || null;
    const alan = $('[data-r="hasta_tc"]');
    if (d.musteri === musteri && alan && !alan.value && musteri.tc_no) d.recete.hasta_tc = alan.value = musteri.tc_no;
  }

  let onizlemeIste;
  function onizle() {
    onizlemeSayaci += 1;
    if (!d.sepet.length || d.sonSatis) {
      toplamYaz(d.sonSatis ? d.sonSatis.toplam_tutar : 0);
      if ($('#hs-kampanya')) $('#hs-kampanya').textContent = '';
      return;
    }
    (onizlemeIste ??= UI.seyrek(onizlemeYukle, 1500))();
  }
  async function onizlemeYukle() {
    if (!kok || !d.sepet.length || d.sonSatis) return;
    const s = onizlemeSayaci;
    try {
      const h = await Api.post('/api/satislar/onizleme', { kalemler: d.sepet.map((k) => ({ ilac_id: k.ilac.id, adet: k.adet })), musteri_id: d.musteri ? d.musteri.id : null });
      if (s !== onizlemeSayaci || !kok) return;
      toplamYaz(h.toplam_tutar);
      $('#hs-kampanya').textContent = h.kampanya_indirimi > 0 ? `Kampanya indirimi: −${UI.tl(h.kampanya_indirimi)}` : '';
    } catch {
      /* onizleme olmazsa tahmini toplam kalir */
    }
  }

  // Etkilesim / musteri uyarilari ve urun rehberinden kisa oneriler
  let uyariIste;
  function uyarilar() {
    const kutu = $('#hs-uyari');
    if (!kutu) return;
    // Adet değişince ürünler ve müşteri aynı kalır: aynı liste yeniden sorulmaz
    const anahtar = d.sonSatis ? '' : `${d.musteri ? d.musteri.id : ''}:${d.sepet.map((k) => k.ilac.id).join()}`;
    if (kutu.anahtar === anahtar) return;
    kutu.anahtar = anahtar;
    uyariSayaci += 1;
    if (!d.sepet.length || d.sonSatis) kutu.innerHTML = '';
    else (uyariIste ??= UI.seyrek(uyariYukle, 1500))();
  }
  async function uyariYukle() {
    const kutu = $('#hs-uyari');
    if (!kutu || !d.sepet.length || d.sonSatis) return;
    const s = uyariSayaci;
    const ids = d.sepet.map((k) => k.ilac.id);
    const [etk, oneri, skt] = await Promise.all([
      Api.post('/api/etkilesimler/kontrol', { ilac_ids: ids, musteri_id: d.musteri ? d.musteri.id : null }).catch(() => null),
      Api.post('/api/urun-rehberi/sepet', { ilac_ids: ids }).catch(() => []),
      Api.post('/api/oneriler/sepet', { ilac_ids: ids }).catch(() => [])
    ]);
    if (s !== uyariSayaci || !kok) return;
    if (!etk) kutu.anahtar = null; // yanıt gelmedi: sepet yeniden çizilince tekrar sorulur
    const satirlar = etk
      ? [
          ...etk.etkilesimler.map((e) => `<div class="etkilesim ${e.seviye}"><b>${WebDil.t("Etkileşim:")}</b> ${esc(e.urun_a)} + ${esc(e.urun_b)}${e.aciklama ? ` — ${esc(e.aciklama)}` : ''}</div>`),
          ...etk.mukerrer.map((m) => `<div class="etkilesim orta"><b>${WebDil.t("Aynı etken madde:")}</b> ${esc(m.urun_a)} ve ${esc(m.urun_b)}</div>`),
          ...etk.alerji.map((a) => `<div class="etkilesim ciddi"><b>${WebDil.t("Alerji notu:")}</b> ${esc(a.urun)} (${esc(a.madde)})</div>`),
          ...etk.hasta.map((h) => `<div class="etkilesim ${h.seviye}"><b>${WebDil.t("Hasta:")}</b> ${esc(h.urun)} — ${esc(h.mesaj)}</div>`)
        ]
      : [];
    const cipler = oneri.flatMap((u) => u.oneriler.flatMap((o) => o.urunler.map((x) => `<button type="button" class="secondary" data-oneri="${x.id}" title="${esc(o.neden || o.urun)}">+ ${esc(x.ad)} <small>${UI.tl(x.satis_fiyati)}</small></button>`)));
    const sorular = oneri.flatMap((u) => u.hastaya_sorun.slice(0, 2));
    kutu.innerHTML = `${satirlar.join('')}${window.EczamSktKart(skt)}${
      sorular.length || cipler.length
        ? `<div class="hs-oneriler">${sorular.length ? `<div><b>${WebDil.t("Hastaya sorun:")}</b> ${sorular.map(esc).join(' · ')}</div>` : ''}${cipler.length ? `<div class="hs-cipler"><b>${WebDil.t("Önerin:")}</b> ${[...new Set(cipler)].slice(0, 4).join('')}</div>` : ''}</div>`
        : ''
    }`;
    kutu.querySelectorAll('[data-karsilastir]').forEach((b) =>
      b.addEventListener('click', () => window.EczamKarsilastir(b.dataset.yerine, b.dataset.karsilastir, (alt, degistir) => {
        if (!degistir) return ekle(alt, { oneri: true });
        const eskiId = Number(b.dataset.yerine);
        const eski = d.sepet.find((x) => x.ilac.id === eskiId);
        if (!eski) return;
        const adet = eski.adet + (d.sepet.find((x) => x.ilac.id === alt.id)?.adet || 0);
        // Kısmen değiştirilmez: kutu yetmiyorsa sepet olduğu gibi kalır
        if (adet > alt.satilabilir) return UI.toast(WebDil.t('{ad}: satılabilir {n} kutu var. Sepet değiştirilmedi.', { ad: alt.ad, n: alt.satilabilir }), 'error');
        const okutulmus = d.karekodlar.some((x) => x.ilac_id === eskiId);
        ekle(alt, { oneri: true });
        const yeni = d.sepet.find((x) => x.ilac.id === alt.id);
        if (!yeni) return;
        yeni.adet = adet;
        d.sepet = d.sepet.filter((x) => x !== eski);
        d.karekodlar = d.karekodlar.filter((x) => x.ilac_id !== eskiId);
        ciz();
        if (okutulmus) UI.toast(WebDil.t('Eski ürünün okutulan kutuları sepetten çıktı. Yeni kutuları okutun.'), 'warning');
      }).catch((err) => UI.toast(err.message, 'error')))
    );
    kutu.querySelectorAll('[data-oneri]').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          ekle(await Api.get(`/api/ilaclar/${b.dataset.oneri}`), { oneri: true });
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      })
    );
  }

  async function fiyatlariYenile() {
    await Promise.all(d.sepet.map(async (k) => {
      const guncel = await Api.get(`/api/ilaclar/${k.ilac.id}`).catch(() => null);
      if (guncel) k.ilac = { ...k.ilac, ...guncel };
    }));
    ciz();
    await onizlemeIste?.hemen(3000);
  }

  async function tamamla() {
    if (!d.sepet.length || d.sonSatis || satisSuruyor) return;
    if (d.odeme === 'veresiye' && !d.musteri) return UI.toast(WebDil.t("Veresiye için müşteri seçin"), 'error');
    const btn = $('#hs-tamamla');
    btn.disabled = true;
    satisSuruyor = true;
    const gorulen = kurusa(gorunenToplam);
    await onizlemeIste?.hemen(1500);
    // Bekleyen kampanya hesabı tutarı düşürdüyse ekrandaki yeni tutar gider; yükseldiyse sunucu satışı durdurur
    const gosterilen = Math.min(gorulen, kurusa(gorunenToplam));
    const imza = sepetImzasi();
    aktarim = aktarim || (crypto.randomUUID ? crypto.randomUUID() : null);
    try {
      const recete = d.recete.recete_turu ? { ...d.recete, hasta_tc: d.recete.hasta_tc || null, recete_no: d.recete.recete_no || null, doktor_adi: d.recete.doktor_adi || null } : {};
      const govde = {
        gosterilen_toplam_kurus: gosterilen,
        ...(onayliSepet === imza ? { ciddi_etkilesim_onayi: true } : {}),
        ...(aktarim ? { yerel_aktarim_id: aktarim } : {}),
        musteri_id: d.musteri ? d.musteri.id : null,
        odeme_tipi: d.odeme,
        ...recete,
        karekodlar: (karekodlariKirp(), d.karekodlar.filter((k) => d.sepet.some((x) => x.ilac.id === k.ilac_id)).map((k) => k.kod)),
        kalemler: d.sepet.map((k) => ({ ilac_id: k.ilac.id, adet: k.adet, kullanim: k.kullanim || null, oneri: k.oneri ? 1 : undefined }))
      };
      let s;
      try {
        s = await Api.post('/api/satislar', govde);
      } catch (err) {
        if (err.data?.kod !== 'ciddi_etkilesim') throw err;
        if (!(await window.EczamSatisOnayi.ciddiSor(err.data))) {
          btn.disabled = false;
          return;
        }
        onayliSepet = imza;
        s = await Api.post('/api/satislar', { ...govde, ciddi_etkilesim_onayi: true });
      }
      aktarim = null;
      Object.assign(d, { sepet: [], karekodlar: [], musteri: null, recete: {}, sonSatis: s, odeme: 'nakit' });
      UI.toast(`Satış #${s.id} tamamlandı`, 'success');
      UI.kasaUyarisi?.($('#hs-kapanis-uyari'), s.kasa_kapali);
      ciz();
    } catch (err) {
      btn.disabled = false;
      // Yanıt gelmediyse satış yazılmış olabilir: aynı kimlik kalır ki ikinci kez kaydedilmesin
      if (err.status < 500 && !/aktarım/i.test(err.message)) aktarim = null;
      if (err.data?.kod === 'tutar_degisti') {
        await fiyatlariYenile();
        window.EczamSatisOnayi.tutarDegisti(gosterilen, err.data.yeni_tutar_kurus);
        return;
      }
      UI.toast(err.message, 'error');
    } finally {
      satisSuruyor = false;
    }
  }

  async function hastaNotu(satisId) {
    try {
      const n = await Api.get(`/api/urun-rehberi/hasta-notu/${satisId}`);
      const tel = n.telefon || await UI.sor('Hastanın telefon numarası (WhatsApp):');
      const link = tel && window.EczamWA && EczamWA.link(tel, n.metin);
      if (link) return window.open(link, '_blank', 'noopener');
      await navigator.clipboard.writeText(n.metin);
      UI.toast(WebDil.t("Not kopyalandı; mesaja yapıştırabilirsiniz"), 'success');
    } catch (err) {
      UI.toast(err.message || 'Not hazırlanamadı', 'error');
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'F9') {
      e.preventDefault();
      if (d.acik) kapat();
      else ac();
    } else if (d.acik && e.key === 'Escape') {
      if (document.querySelector('.modal-backdrop')) return;
      e.preventDefault();
      const s = $('#hs-sonuc');
      if (s && !s.hidden) s.hidden = true;
      else kapat();
    } else if (d.acik && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      tamamla();
    }
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', dugmeKur);
  else dugmeKur();

  window.EczamHizliSatis = { ac, kapat, ekle };
})();

// Satış ekranı: barkod okuyucudan gelen kodu arama kutusuna yönlendirir. Öğeleri saklamaz; her tuşta sayfadan yeniden bulur.
(function () {
  // Okutma kaybolmaz: imleç arama kutusunda değilken (menü, düğme, fiş penceresi) gelen tuşlar oraya yönlendirilir.
  // Sayfa çizilirken ya da satış kaydedilirken gelenler bekletilir, kutu hazır olunca sırayla işlenir.
  let okutmaBekliyor = false;
  let okutmaTamponu = '';
  const satistayim = () => /^#satis(?:\?|$)/.test(location.hash);
  const aramaKutusu = () => document.querySelector('#content #pos-arama');
  const acikPencere = () => [...document.querySelectorAll('.modal-backdrop, .hs-perde:not([inert]), dialog[open], #ekran-kilidi')].at(-1);
  const aramayaOdaklan = () => {
    const odakta = document.activeElement;
    if (!satistayim() || acikPencere() || !window.matchMedia('(pointer: fine)').matches) return;
    if (odakta === document.body || odakta.closest('.ust-nav, #alt-cubuk')) aramaKutusu()?.focus({ preventScroll: true });
  };
  document.addEventListener('keydown', (e) => {
    if (!satistayim() || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    if (e.key === 'Enter' ? !okutmaTamponu : e.key.length !== 1 || e.key === ' ' || e.key === '?') return;
    const kutu = aramaKutusu();
    const hazir = kutu && !okutmaBekliyor;
    if (e.target.matches?.('input:not([type="checkbox"], [type="radio"]), select, textarea, [contenteditable]') && (hazir || e.target !== kutu)) return;
    const pencere = acikPencere();
    if (pencere && !pencere.querySelector('#fis-icerik')) return;
    if (pencere) UI.closeModal(pencere);
    if (hazir) {
      // Harf, odaklanan kutuya tarayıcı tarafından yazılır
      kutu.focus({ preventScroll: true });
      kutu.select();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    okutmaTamponu += e.key === 'Enter' ? '\n' : e.key;
  }, true);
  const okutmayiBirak = () => {
    okutmaBekliyor = false;
    const kodlar = okutmaTamponu.split('\n');
    okutmaTamponu = '';
    const kutu = aramaKutusu();
    if (!satistayim() || !kutu || !kodlar.some(Boolean)) return aramayaOdaklan();
    kutu.focus({ preventScroll: true });
    kodlar.forEach((kod, i) => {
      if (!kod) return;
      kutu.value = kod;
      kutu.dispatchEvent(new Event('input', { bubbles: true }));
      if (i < kodlar.length - 1) kutu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
  };
  document.addEventListener('eczam:sayfa-gosterildi', () => aramayaOdaklan(), true);
  const view = Views.satis;
  const ciz = view.render;
  view.render = async function (...a) {
    okutmaBekliyor = true;
    try {
      return await ciz.apply(view, a);
    } finally {
      okutmayiBirak();
    }
  };

  window.OkutmaYonlendirici = {
    kutu: aramaKutusu,
    beklet() { okutmaBekliyor = true; },
    // Bekleyen kodlardan yalnız sonuncusunu kutuya yazar
    sonuncuyuBirak() {
      okutmaTamponu = okutmaTamponu.split('\n').filter(Boolean).at(-1) || '';
      okutmayiBirak();
    }
  };
})();
