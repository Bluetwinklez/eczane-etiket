// Eczam Mobil — Faturalar sekmesi: liste, arama, durum seçimi. mobil-islemler.js'ten sonra, mobil.js'ten önce yüklenir.
// Tarama (#/fatura-tara) ve fatura ayrıntısı mobil-islemler.js'tedir; burada yalnız açılır.
window.EczamFaturalar = (M) => {
  'use strict';
  const { $, esc, get, svg, cerceve, hataKutusu, oturum, uyg, toast, gorunurYoklama } = M;
  const SAYFA = 30;
  const SUZGECLER = [
    ['', 'Tümü', ''],
    ['kontrol', 'Kontrol bekleyen', 'durum=onay_bekleyen'],
    ['odenmemis', 'Ödenmemiş', 'odeme_durumu=odenmemis_vadeli'],
    ['stokta', 'Stoğa alınan', 'durum=stokta']
  ];
  const BOS_METIN = {
    kontrol: 'Kontrol bekleyen fatura yok.', odenmemis: 'Ödenmemiş fatura yok.', stokta: 'Stoğa alınmış fatura yok.'
  };
  const DURUM_RENK = { bekliyor: 'sari', kontrol: 'sari', hata: 'kirmizi', onaylandi: 'yesil' };
  const tarih = (t) => (t ? String(t).slice(0, 10).split('-').reverse().join('.') : '—');
  const yetkili = () => ['admin', 'eczaci'].includes(oturum.kullanici?.rol);

  // Tarama ekranından ya da başka sekmeden dönünce aynı yer açılır; yalnız aynı kişi ve şube için, bellekte
  const yeniDurum = (sahip) => ({ sahip, suzgec: '', q: '', liste: [], nedenler: {}, imlec: null, sayilar: {}, kaydirma: 0, yuklendi: false });
  let durum = yeniDurum('');
  let yoklama = null;
  let donunce = null;
  M.ekranTemizle.push(() => {
    yoklama?.durdur();
    yoklama = null;
    document.removeEventListener('visibilitychange', donunce);
  });
  M.oturumTemizle.push(() => { durum = yeniDurum(''); });

  const imza = (f) => [f.durum, f.mal_kabul_id, f.toplam, f.odeme_durumu, f.kalan].join('|');
  const BASLIKLAR = ['Borca işlenenler', 'Henüz borca işlenmeyenler'];
  const grup = (f) => (f.borca_islendi ? 0 : 1);
  // "Ödenmemiş" listesi iki başlık altında durur: kesin borç ile henüz hesaba yazılmamış belge karışmaz
  const baslik = (f) => {
    if (f.borca_islendi === undefined) return '';
    const onceki = durum.liste[durum.liste.indexOf(f) - 1];
    return onceki && grup(onceki) === grup(f) ? '' : `<h3 class="bolum-baslik fl-grup">${BASLIKLAR[grup(f)]}</h3>`;
  };
  const nedenNotu = (id) => {
    const neden = window.FaturaIslemleri.stokNedeni(durum.nedenler[id] || {});
    return neden ? `<small class="ft-stok-neden" data-stok-notu>${esc(neden)}</small>` : '';
  };
  function satir(f) {
    const asil = window.FaturaIslemleri.mukerrerFaturaId(f);
    const no = f.fatura_no || `#${Number(f.id)}`;
    const [ad, renk] = asil ? ['Mükerrer', 'sari'] : f.mal_kabul_id ? ['Stokta', 'yesil']
      : [window.FaturaIslemleri.FATURA_DURUM[f.durum] || f.durum, DURUM_RENK[f.durum] || ''];
    const neden = asil || f.mal_kabul_id ? '' : nedenNotu(f.id);
    const tutar = f.toplam == null || asil ? '' : `${f.belge_tipi === 'iade' ? '−' : ''}${M.faturaParaBirimli(f.toplam, f.para_birimi)}`;
    const resim = f.sayfa_sayisi
      ? `<button type="button" class="fl-resim" data-fatura="${Number(f.id)}" aria-label="Fatura görüntüsünü aç"><img src="${esc(M.faturaSayfaUrl(f, 1))}" alt="" loading="lazy" decoding="async" /></button>`
      : `<span class="fl-resim" aria-hidden="true">${svg('fatura')}</span>`;
    // Ödenmemiş süzgecinde kalan borç yazılır; bir kısmı ödendiyse belge tutarı altında kalır
    const sag = f.kalan == null || asil ? `<b>${esc(tutar)}</b>`
      : `<b>Kalan ${esc(M.faturaParaBirimli(f.kalan, f.kalan_para_birimi))}</b>${f.kalan !== f.toplam ? `<small>Tutar ${esc(tutar)}</small>` : ''}`;
    return `${baslik(f)}<div class="fl-satir">${resim}<button type="button" class="fl-ac" data-ft-kalem="${Number(asil || f.id)}" data-sira-id="${Number(f.id)}">
        <span class="fl-ad"><b>${esc(asil ? 'Mükerrer belge' : f.tedarikci_ad || 'Fatura')}</b><small class="ft-no">${esc(asil ? `Asıl fatura #${asil}` : no)}</small>
          <small>${esc(window.FaturaIslemleri.belgeGunu(f, tarih))}${f.vade_tarihi ? ` · <span>vade ${esc(tarih(f.vade_tarihi))}</span>` : ''}</small>
          ${f.hafiza_kalem ? `<small class="ft-hafiza">${Number(f.hafiza_kalem)} ürün önceki faturadan</small>` : ''}${neden}</span>
        <span class="fl-sag">${sag}${f.belge_tipi === 'iade' ? '<span class="rozet sari ft-iade">İade</span>' : ''}<span class="rozet ${renk}">${esc(ad)}</span></span></button></div>`;
  }

  async function faturalarEkrani(sorgu) {
    if (!yetkili()) return cerceve('Faturalar', 'ozet', hataKutusu({ message: 'Bu ekran eczacı ve yöneticiler içindir.' }), { geri: true });
    const { id, sube_id } = oturum.kullanici;
    const sahip = `${id}:${sube_id}`;
    if (durum.sahip !== sahip) durum = yeniDurum(sahip);
    const d = durum;
    // Dönüşte önce yalnız görünen satırlar çizilir, gerisi ilk boyamadan sonra eklenir: yavaş telefon beklemez
    const donus = d.yuklendi && d.liste.length > 0;
    const ilk = donus ? Math.ceil((d.kaydirma + window.innerHeight - 200) / 88) + 1 : 0;
    cerceve('Faturalar', 'faturalar', `
      <input class="alan" id="fl-ara" type="search" placeholder="Depo, fatura no veya ürün ara" aria-label="Fatura ara" autocomplete="off" />
      <div class="cipler fl-suzgec" role="group" aria-label="Fatura durumu">${SUZGECLER.map(([k, ad]) =>
        `<button type="button" class="hap" data-suzgec="${k}"><span>${ad}</span><b></b></button>`).join('')}</div>
      <div id="fl-durum" role="status"></div>
      <div id="ft-odeme-ozet" hidden></div>
      <div id="fl-kalan" class="kart bg-krem" hidden></div>
      <section class="kart liste-kart" id="fl-liste" aria-label="Faturalar"${ilk && d.boy ? ` style="min-height:${Number(d.boy)}px"` : ''}>${ilk ? d.liste.slice(0, ilk).map(satir).join('') : '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>'}</section>
      <button type="button" class="hap" id="fl-daha" hidden>Daha fazla göster</button>
      <div class="alt-eylem"><a class="hap siyah" id="fl-ekle" href="#/fatura-tara">${svg('arti')}<span>Fatura ekle</span></a></div>`);
    const ara = $('#fl-ara');
    const kutu = $('#fl-liste');
    const bilgi = $('#fl-durum');
    const daha = $('#fl-daha');
    const etkin = () => durum === d && kutu.isConnected;
    let istek = 0;
    let yukleniyor = false;
    let zaman;
    ara.value = d.q;

    const adres = (ek) => '/api/faturalar?' + new URLSearchParams({ sayfali: 1, ...ek, ...(d.q ? { q: d.q } : {}) }) +
      (d.suzgec ? '&' + SUZGECLER.find(([k]) => k === d.suzgec)[2] : '');
    const suzgecCiz = () => uyg.querySelectorAll('[data-suzgec]').forEach((b) => {
      const secili = b.dataset.suzgec === d.suzgec;
      b.classList.toggle('secili', secili);
      b.setAttribute('aria-pressed', secili);
      const n = d.sayilar[b.dataset.suzgec];
      $('b', b).textContent = Number.isInteger(n) ? n : '';
    });
    const paralar = (l) => (l || []).map((t) => M.faturaParaBirimli(t.tutar, t.para_birimi)).join(' + ');
    // Liste toplamı belge tutarları değil kalan borçlardır
    const kalanCiz = () => {
      const kap = $('#fl-kalan');
      const k = d.suzgec === 'odenmemis' ? d.kalan : null;
      kap.hidden = !k?.toplamlar.length;
      kap.innerHTML = kap.hidden ? '' : `<div>Kalan toplam <b>${esc(paralar(k.toplamlar))}</b></div>
        ${k.islenen.length ? `<small>Borca işlenenlerde kalan ${esc(paralar(k.islenen))}</small>` : ''}
        ${k.islenmeyen.length ? `<small>Henüz borca işlenmeyenlerde kalan ${esc(paralar(k.islenmeyen))}</small>` : ''}`;
    };
    const ciz = () => {
      kutu.innerHTML = d.liste.length ? d.liste.map(satir).join('')
        : `<div class="bos"><p>${d.q ? 'Aramaya uyan fatura yok.' : BOS_METIN[d.suzgec] || 'Henüz fatura yok'}</p>
            ${d.q || d.suzgec ? '<button type="button" class="hap" data-temizle>Tüm faturaları göster</button>' : '<p class="alt-yazi">Aşağıdaki “Fatura ekle” ile ilk faturanızı çekin.</p>'}</div>`;
      daha.hidden = !d.imlec;
    };
    // Kalan satırlar küçük parçalarla eklenir: yavaş telefonda dokunuş beklemez
    let kalan;
    const kalaniCiz = () => new Promise((bitti) => {
      const dilim = () => {
        const n = kutu.querySelectorAll('.fl-satir').length;
        if (etkin() && n && n < d.liste.length) {
          kutu.insertAdjacentHTML('beforeend', d.liste.slice(n, n + 8).map(satir).join(''));
          return setTimeout(dilim, 16);
        }
        kutu.style.minHeight = '';
        bitti();
      };
      setTimeout(dilim, 32);
    });
    const hataGoster = (e) => {
      // Ekranda liste varken hata onu silmez: ne gösterildiği söylenir
      if (d.liste.length) {
        bilgi.innerHTML = `<div class="hata-kutu fl-hata"><span>${e.cevrimdisi ? 'Bağlantı yok; son yüklenen liste gösteriliyor.' : esc(e.message)}</span> <button type="button" class="hap" data-tekrar>Tekrar dene</button></div>`;
      } else kutu.innerHTML = `${hataKutusu(e)}<button type="button" class="hap" data-tekrar>Tekrar dene</button>`;
    };

    // Sayılar aramaya göre; liste beklemez. Sayılamazsa düğmeler sayısız kalır.
    async function sayilariYukle(no) {
      for (const [k, , suzgec] of [SUZGECLER[0], SUZGECLER[1], SUZGECLER[2]]) {
        const p = [d.q ? 'q=' + encodeURIComponent(d.q) : '', suzgec].filter(Boolean).join('&');
        const o = await get('/api/faturalar/ozet' + (p ? '?' + p : '')).catch(() => null);
        if (no !== istek || !etkin()) return;
        if (!o) continue;
        d.sayilar[k] = o.adet;
        if (!k) d.sayilar.stokta = o.stokta;
        if (k === 'odenmemis') { d.kalan = o.kalan; kalanCiz(); }
        suzgecCiz();
      }
    }
    // "Stoğa alınmadı" nedenleri ağır hesaplanır: liste beklemez, gelince yalnız değişen satırın notu yenilenir
    async function nedenleriYukle(no) {
      const idler = window.FaturaIslemleri.nedenSorulacaklar(d.liste);
      for (let i = 0; i < idler.length; i += 100) {
        const parca = idler.slice(i, i + 100);
        const yeni = await get('/api/faturalar/stok-nedenleri?idler=' + parca.join(',')).catch(() => null);
        if (no !== istek || !etkin() || !yeni) return;
        for (const id of parca) {
          const eski = nedenNotu(id);
          d.nedenler[id] = yeni[id];
          if (nedenNotu(id) === eski) continue;
          const ad = $(`[data-sira-id="${Number(id)}"] .fl-ad`, kutu);
          if (!ad || window.FaturaIslemleri.mukerrerFaturaId(d.liste.find((f) => f.id === id))) continue;
          $('[data-stok-notu]', ad)?.remove();
          ad.insertAdjacentHTML('beforeend', nedenNotu(id));
        }
      }
    }
    // hedef: dönüşte ve tazelemede en az bu kadar satır yeniden okunur, yer kaybolmaz
    async function yukle({ devam = false, hedef = SAYFA, sayilar = !devam } = {}) {
      if (d.suzgec === 'odenmemis') hedef = 1000;
      const no = ++istek;
      yukleniyor = true;
      daha.disabled = true;
      try {
        let liste = devam ? d.liste : [];
        let imlec = devam ? d.imlec : null;
        let kayitli;
        do {
          const v = await get(adres({ limit: Math.min(100, Math.max(SAYFA, hedef - liste.length)), ...(imlec ? { imlec } : {}) }), { onbellek: !devam && !d.q });
          if (no !== istek || !etkin()) return;
          liste = liste.concat(v.kayitlar);
          imlec = v.sonraki_imlec;
          kayitli ??= v.__onbellekten;
        } while (imlec && !devam && liste.length < hedef);
        // Gruplar bölünmesin diye ödenmemişler sıralanır (sıralama kararlıdır: grup içinde tarih sırası kalır)
        if (d.suzgec === 'odenmemis') liste = [...liste].sort((a, b) => grup(a) - grup(b));
        const onceki = d.yuklendi && !devam ? new Map(d.liste.map((x) => [x.id, imza(x)])) : null;
        const aramaAyni = d.sonArama === d.q + '|' + d.suzgec;
        // Değişmeyen liste yeniden çizilmez, devamı yalnız sona eklenir: yavaş telefon takılmaz
        await kalan;
        if (no !== istek || !etkin()) return;
        const cizili = kutu.querySelectorAll('.fl-satir').length;
        const eklenen = devam && cizili > 0 && cizili === d.liste.length ? liste.slice(cizili) : null;
        const ayni = Boolean(onceki) && cizili === liste.length && cizili > 0 && JSON.stringify(d.liste) === JSON.stringify(liste);
        Object.assign(d, { liste, imlec, yuklendi: true, sonArama: d.q + '|' + d.suzgec });
        if (eklenen) kutu.insertAdjacentHTML('beforeend', eklenen.map(satir).join(''));
        else if (!ayni) ciz();
        daha.hidden = !d.imlec;
        // Yalnız yeni gelen ya da durumu değişen satır belirginleşir
        if (onceki?.size && aramaAyni) for (const x of liste.slice(0, onceki.size + 3)) {
          if (onceki.get(x.id) !== imza(x)) M.vurgula($(`[data-sira-id="${Number(x.id)}"]`, kutu)?.closest('.fl-satir'));
        }
        bilgi.innerHTML = kayitli ? M.cevrimdisiNot({ __onbellekten: kayitli }) : '';
        if (sayilar && !kayitli) sayilariYukle(no);
        if (!kayitli) nedenleriYukle(no);
      } catch (e) {
        if (no === istek && etkin()) hataGoster(e);
      } finally {
        if (no === istek && etkin()) {
          yukleniyor = false;
          daha.disabled = false;
          yoklama?.planla();
        }
      }
    }
    const tazele = () => (etkin() ? yukle({ hedef: Math.max(SAYFA, d.liste.length) }) : undefined);
    const bastan = () => {
      Object.assign(d, { liste: [], imlec: null, kaydirma: 0, boy: 0, kalan: null });
      kalanCiz();
      daha.hidden = true;
      bilgi.innerHTML = '';
      kutu.innerHTML = '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>';
      window.scrollTo(0, 0);
      return yukle();
    };
    // Yaklaşan ve gecikmiş ödemelerin toplamı "Ödenmemiş" seçilince listenin üstünde durur
    const odemeOzeti = async () => {
      const kap = $('#ft-odeme-ozet');
      kap.hidden = true;
      if (d.suzgec !== 'odenmemis') return;
      await M.odemeOzetiniCiz(kap);
      if (d.suzgec !== 'odenmemis') kap.hidden = true;
    };
    const suzgecSec = (k) => { d.suzgec = k; suzgecCiz(); odemeOzeti(); bastan(); };

    uyg.querySelectorAll('[data-suzgec]').forEach((b) => (b.onclick = () => b.dataset.suzgec !== d.suzgec && suzgecSec(b.dataset.suzgec)));
    ara.addEventListener('input', () => {
      clearTimeout(zaman);
      zaman = setTimeout(() => {
        if (!etkin() || d.q === ara.value.trim()) return;
        d.q = ara.value.trim();
        bastan();
      }, 250);
    });
    daha.onclick = () => yukle({ devam: true });
    $('main', uyg).addEventListener('click', async (e) => {
      if (e.target.closest('[data-tekrar]')) return tazele();
      if (e.target.closest('[data-temizle]')) { d.q = ara.value = ''; return suzgecSec(''); }
      const resim = e.target.closest('button[data-fatura]');
      if (resim) {
        M.faturaGoruntule(d.liste.find((f) => f.id === Number(resim.dataset.fatura)), resim, kutu);
        return M.geriDurak();
      }
      const ac = e.target.closest('[data-ft-kalem]');
      if (!ac) return;
      const kayit = d.liste.find((f) => f.id === Number(ac.dataset.siraId));
      const hedef = Number(ac.dataset.ftKalem);
      const ayni = hedef === kayit?.id;
      ayrintiAc({ id: hedef, fatura_no: ayni && kayit.fatura_no || `Fatura #${hedef}`,
        ...(ayni ? { revizyon: kayit.revizyon, mal_kabul_id: kayit.mal_kabul_id } : {}) }, ac);
    });
    async function ayrintiAc(f, dugme) {
      try {
        await M.faturaAyrintisi(f, dugme, kutu, tazele, M.geriDurak);
      } catch (e) { toast(e.message); }
    }

    // Aşağı inince devamı kendiliğinden gelir; düğme, gözlemci olmayan ya da hata alan telefon için kalır
    if ('IntersectionObserver' in window) {
      const gozcu = new IntersectionObserver((g) => {
        if (!kutu.isConnected) return gozcu.disconnect();
        if (g.some((x) => x.isIntersecting) && d.imlec && !yukleniyor) yukle({ devam: true });
      }, { rootMargin: '500px' });
      gozcu.observe(daha);
    }
    const kaydir = () => {
      if (!etkin()) return window.removeEventListener('scroll', kaydir);
      d.kaydirma = window.scrollY;
      d.boy = kutu.offsetHeight; // dönüşte kalan satırlar çizilene kadar yer tutar
    };

    // Okunmakta olan fatura varken durum kendiliğinden yenilenir; ekran gizliyken sorulmaz
    yoklama = gorunurYoklama({
      canli: etkin,
      etkin: () => d.liste.some((f) => f.durum === 'okunuyor') && !document.querySelector('dialog[open]'),
      bekle: (n) => (n < 3 ? 5000 : n < 8 ? 10000 : n < 20 ? 30000 : 60000),
      calis: () => (yukleniyor ? undefined : yukle({ hedef: Math.max(SAYFA, d.liste.length), sayilar: false }))
    });

    // Ekrana dönünce başka cihazda yapılan onay ve ödeme görünür
    // (Okunan fatura varken yoklama zaten tazeler; iki kez sorulmaz)
    donunce = () => { if (!document.hidden && etkin() && !d.liste.some((f) => f.durum === 'okunuyor') && !document.querySelector('dialog[open]')) tazele(); };
    document.addEventListener('visibilitychange', donunce);

    suzgecCiz();
    odemeOzeti();
    kalanCiz();
    if (donus) {
      daha.hidden = !d.imlec;
      if (d.kaydirma > 0) window.scrollTo(0, d.kaydirma);
      kalan = kalaniCiz();
    }
    window.addEventListener('scroll', kaydir, { passive: true });
    const acilacak = Number(sorgu?.get('fatura'));
    if (Number.isSafeInteger(acilacak) && acilacak > 0) {
      history.replaceState(null, '', '#/faturalar');
      ayrintiAc({ id: acilacak, fatura_no: `Fatura #${acilacak}` }, kutu);
    }
    await yukle({ hedef: Math.max(SAYFA, donus ? d.liste.length : 0) });
  }

  return { faturalar: faturalarEkrani };
};
