/* global module */
// Telefonda fatura satırını katalogdaki ürüne bağlama ve fatura başlığını düzeltme.
// Kayıt web ekranıyla aynı uçlardan yapılır; öğrenme, revizyon ve kilit kuralları sunucudadır.
(function (global) {
  'use strict';

  const BASLIK_ALANLARI = [
    ['tedarikci_ad', 'Tedarikçi adı', 'type="text" maxlength="200" list="ft-baslik-tedarikciler" autocomplete="off"', true],
    ['tedarikci_vkn', 'VKN / TCKN', 'type="text" inputmode="numeric" maxlength="11" autocomplete="off"', true],
    ['fatura_no', 'Fatura no', 'type="text" maxlength="40" autocomplete="off"', true],
    ['tarih', 'Tarih', 'type="date"'],
    ['vade_tarihi', 'Vade tarihi', 'type="date"'],
    ['kdv_haric', 'KDV hariç toplam', 'type="text" inputmode="decimal" data-sayi="2" data-eksi'],
    ['kdv', 'KDV toplamı', 'type="text" inputmode="decimal" data-sayi="2" data-eksi'],
    ['toplam', 'Ödenecek toplam', 'type="text" inputmode="decimal" data-sayi="2" data-eksi'],
    ['para_birimi', 'Para birimi', 'type="text" maxlength="3" autocapitalize="characters" autocomplete="off"'],
    ['notlar', 'Not', 'type="text" maxlength="300"', true]
  ];
  const metin = (v) => (v === null || v === undefined ? '' : String(v));

  // Web ekranındaki kilitle aynı: stoğa (kısmen de olsa) alınan, cariye işlenen ya da iptal edilen fatura salt okunurdur.
  function duzenlenebilirMi(veri) {
    return Boolean(veri) && !veri.mal_kabul_id && !veri.bagli_mal_kabul_id
      && !(veri.tedarikci_hareket_id && !veri.ters_islem_hareket_id) && !veri.iptal_tarihi && veri.durum !== 'okunuyor';
  }

  const eslesmeyenler = (kalemler) => (kalemler || []).filter((k) => !k.ilac_id);

  function stokEngeliMetni(satirlar) {
    const adlar = satirlar.slice(0, 3).map((s) => s.ad || 'Adsız satır').join(', ') + (satirlar.length > 3 ? ` ve ${satirlar.length - 3} satır daha` : '');
    return `${satirlar.length} satır katalogla eşleşmedi (${adlar}). Bu satırlarda “Ürünle eşleştir” düğmesine basıp ürünü seçin, sonra stoğa alın.`;
  }

  // Yalnız değişen alanlar gönderilir; telefonda görünmeyen alanlar sunucuda olduğu gibi kalır.
  function baslikDegisiklikleri(veri, degerler) {
    const govde = {};
    for (const [alan] of BASLIK_ALANLARI) {
      if (degerler[alan] === undefined) continue;
      const yeni = metin(degerler[alan]).trim();
      if (yeni !== metin(veri[alan]).trim()) govde[alan] = yeni;
    }
    // Vade günü iki tarihten türetilir: tarihlerden biri değişince eskisi kalmasın, sunucu yeniden hesaplasın.
    const vade = govde.vade_tarihi ?? metin(veri.vade_tarihi);
    if (govde.vade_tarihi !== undefined || (govde.tarih !== undefined && vade)) govde.vade_gunu = null;
    return govde;
  }

  function satirOnerileri(kontrol, sira) {
    const katalog = (kontrol?.maddeler || []).find((m) => m.kod === 'katalog');
    return (katalog?.satirlar || []).find((s) => s.sira === sira) || null;
  }

  function kartHtml(kalem, esc, duzenlenebilir) {
    if (!kalem.ilac_id) {
      return `<p class="ft-kalem-uyari">Katalogdaki bir ürüne bağlı değil</p>
        ${duzenlenebilir ? `<div class="ft-kalem-islem"><button type="button" class="hap siyah ft-esle-ac" data-esle="${esc(kalem.sira)}">Ürünle eşleştir</button></div>` : ''}`;
    }
    const barkodla = kalem.ilac_kaynak === 'barkod';
    return `<p class="ft-esle-not"><span>Bağlı ürün:</span> <strong>${esc(kalem.katalog_ad || '')}</strong></p>
      ${duzenlenebilir && barkodla ? '<p class="ft-esle-not">Barkodla bağlandı. Yanlışsa satırın barkodunu düzeltin.</p>' : ''}
      ${duzenlenebilir && !barkodla ? `<div class="ft-kalem-islem"><button type="button" class="hap" data-esle="${esc(kalem.sira)}">Ürünü değiştir</button><button type="button" class="hap" data-esle-kaldir="${esc(kalem.sira)}">Eşleşmeyi kaldır</button></div>` : ''}`;
  }

  // Sunucunun kayıt uyarıları ve birbirini tutmayan başlık alanları
  function uyarilarHtml(veri, esc) {
    const liste = [...new Set([
      ...(veri.uyarilar || []),
      ...(veri.tutarsiz_alanlar || []).filter((t) => !t.kalem_sira).map((t) => t.mesaj)
    ])];
    return liste.length ? `<p class="ft-kalem-uyari">Kontrol edin</p><ul class="ft-kalem-uyarilar">${liste.map((u) => `<li>${esc(u)}</li>`).join('')}</ul>` : '';
  }

  // Fatura penceresinin üstüne açılan küçük pencere; kapanınca açan düğmeye döner.
  function pencereAc({ pencere, acici, baslik, icerik, kapandi, esc }) {
    const d = document.createElement('dialog');
    d.className = 'ft-kalem-pencere ft-islem-onay ft-esle-pencere';
    d.setAttribute('aria-labelledby', 'ft-esle-baslik');
    d.innerHTML = `<div class="ft-kalem-pencere-ust"><h2 id="ft-esle-baslik">${esc(baslik)}</h2><button type="button" class="hap" data-esle-vazgec>Vazgeç</button></div>
      <p class="ft-kalem-uyari ft-esle-hata" role="alert" hidden></p>${icerik}`;
    const hata = d.querySelector('.ft-esle-hata');
    let mesgul = false;
    const p = {
      kok: d,
      acikMi: () => d.isConnected && d.open,
      mesgulMu: () => mesgul,
      mesgulYap(v) {
        mesgul = v;
        for (const el of d.querySelectorAll('button, input, select')) el.disabled = v;
      },
      hataYaz(m) {
        // Dizi verilirse her satır ayrı yazılır
        hata.replaceChildren(...[m || ''].flat().flatMap((x, i) => (i ? [document.createElement('br'), x] : [x])));
        hata.hidden = !m;
        if (m) hata.scrollIntoView({ block: 'nearest' });
      },
      kapat() { if (d.open) d.close(); }
    };
    d.addEventListener('cancel', (e) => { if (mesgul) e.preventDefault(); });
    d.addEventListener('close', () => {
      kapandi?.();
      d.remove();
      if (acici?.isConnected && !acici.disabled) acici.focus();
      else if (!pencere.contains(document.activeElement)) pencere.querySelector('.ft-kalem-pencere-ust button')?.focus();
    }, { once: true });
    d.querySelector('[data-esle-vazgec]').addEventListener('click', () => { if (!mesgul) d.close(); });
    pencere.appendChild(d);
    d.showModal();
    return p;
  }

  // Kaydı yapar; başarıda pencere kapanır, hata burada görünür. Revizyon çakışmasında yazı alanı olan pencere açık kalır
  // (cakisti), diğerleri kapanır ve çakışmayı fatura penceresi bildirir.
  async function kaydedipKapat(p, is, hataMesaji, cakisti) {
    p.mesgulYap(true);
    p.hataYaz('');
    try {
      await is();
      p.kapat();
    } catch (err) {
      p.mesgulYap(false);
      if (err?.kod === 'revizyon_cakismasi') return cakisti ? cakisti(hataMesaji(err)) : p.kapat();
      p.hataYaz(hataMesaji(err));
    }
  }

  // kaydet(ilacId): bağlantıyı yazar; hatada fırlatır. urunAra: uygulamanın ortak arama ve kamera kutusu.
  function eslestirmeAc({ pencere, acici, fatura, kalem, esc, para, get, post, urunAra, kamerayiKapat, kaydet, hataMesaji }) {
    const p = pencereAc({
      pencere, acici, esc, baslik: 'Ürünle eşleştir', kapandi: kamerayiKapat,
      icerik: `<p><span>${esc(kalem.sira)}.</span> <strong>${esc(kalem.urun_adi || '')}</strong>${kalem.barkod ? `<br /><small>${esc(kalem.barkod)}</small>` : ''}</p>
        <div class="ft-esle-oneriler" aria-live="polite"></div>
        <h3>Ürün ara</h3><div class="ft-esle-ara"></div><div class="ft-esle-yeni"></div>`
    });
    const oneriAlani = p.kok.querySelector('.ft-esle-oneriler');
    const yeniAlani = p.kok.querySelector('.ft-esle-yeni');
    // sor: adı satıra benzemeyen ürün yanlış dokunuş olabilir; bağlamadan önce bir kez sorulur
    const sec = async (ilacId, sor = true) => {
      if (p.mesgulMu() || !p.acikMi()) return;
      kamerayiKapat();
      if (sor) {
        p.mesgulYap(true);
        p.hataYaz('');
        let uyum;
        try {
          uyum = await get(`/api/faturalar/yardim/urun-uyum?${new URLSearchParams({ ilac_id: ilacId, ad: kalem.urun_adi || '', barkod: kalem.barkod || '' })}`);
        } catch (err) {
          p.mesgulYap(false);
          return p.hataYaz(hataMesaji(err));
        }
        p.mesgulYap(false);
        if (!p.acikMi()) return;
        if (!uyum.benziyor && !global.confirm(`Faturada "${kalem.urun_adi}" yazıyor, seçtiğiniz ürün "${uyum.katalog_ad}". Yine de bağlansın mı?`)) return;
      }
      await kaydedipKapat(p, () => kaydet(ilacId), hataMesaji);
    };
    const urunDugmesi = (o, alt) => `<button type="button" class="satir" data-esle-sec="${esc(o.id)}"><span class="ad">${esc(o.ad)}${alt ? `<small>${esc(alt)}</small>` : ''}</span><span class="rozet yesil">Seç</span></button>`;
    p.kok.addEventListener('click', (e) => {
      const b = e.target.closest('[data-esle-sec]');
      if (b) sec(Number(b.dataset.esleSec));
    });
    urunAra(p.kok.querySelector('.ft-esle-ara'), (u) => sec(u.id), (t) => yeniUrunFormu(t, true));

    const yeniUrunFormu = (t, odaklan = false) => {
      // Web'deki "TİTCK'dan kataloğa ekle" ile aynı alanlar: satış fiyatı sorulur, alış satırdaki KDV dahil birim fiyattır.
      // Katalog fiyatları TL'dir; dövizli faturanın birim fiyatı alış olarak yazılmaz.
      const alis = fatura.para_birimi === 'TRY' ? kalem.maliyet?.net_birim_dahil ?? null : null;
      yeniAlani.innerHTML = `<form class="ft-esle-form"><p><span>Katalogda yok, ilaç listesinde var:</span> <strong>${esc(t.ad)}</strong><br /><small>${esc(t.barkod)}</small></p>
        <p class="ft-esle-not">Barkodu kutuyla karşılaştırın.</p>
        ${alis !== null ? `<p class="ft-esle-not"><span>Alış fiyatı:</span> <span>${esc(para(alis))}</span></p>` : ''}
        <label class="ft-kalem-alan"><span>Satış fiyatı (TL)</span><input name="satis_fiyati" type="text" inputmode="decimal" data-sayi="2" required value="${esc(global.SayiOku.yaz(kalem.psf || t.satis_fiyati || null))}" /></label>
        <div class="ft-kalem-form-dugmeler"><button type="submit" class="hap">Kataloğa ekle ve bağla</button></div></form>`;
      if (odaklan) {
        yeniAlani.scrollIntoView({ block: 'nearest' });
        yeniAlani.querySelector('input').focus();
      }
      yeniAlani.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        if (p.mesgulMu()) return;
        const fiyat = global.SayiOku.alan(e.target.elements.satis_fiyati);
        if (!(fiyat >= 0)) return p.hataYaz('Geçerli bir tutar girin');
        p.mesgulYap(true);
        p.hataYaz('');
        let urun;
        try {
          urun = await post('/api/titck/urune-ekle', { barkod: t.barkod, satis_fiyati: fiyat, alis_fiyati: alis });
        } catch (err) {
          p.mesgulYap(false);
          return p.hataYaz(hataMesaji(err));
        }
        // Bağlama başarısız olursa ürün ikinci kez eklenmesin: form yerine seçilebilir ürün kalır.
        yeniAlani.innerHTML = urunDugmesi(urun, 'Kataloğa eklendi');
        p.mesgulYap(false);
        await sec(urun.id, false);
      });
    };

    const onerileriYukle = async () => {
      if (kalem.ilac_id) return;
      oneriAlani.innerHTML = '<p class="ft-esle-not">Öneriler yükleniyor…</p>';
      const barkod = String(kalem.barkod || '').replace(/\D/g, '');
      const [kontrol, katalog] = await Promise.all([
        get(`/api/faturalar/${fatura.id}/kontrol`).catch(() => null),
        barkod ? get(`/api/faturalar/yardim/urun?barkod=${encodeURIComponent(barkod)}`).catch(() => null) : null
      ]);
      if (!p.acikMi()) return;
      const s = satirOnerileri(kontrol, kalem.sira);
      const ayniBarkod = katalog?.urun;
      const oneriler = (s?.oneriler || []).filter((o) => o.id !== ayniBarkod?.id);
      const farkli = s?.farkli_adaylar || [];
      oneriAlani.innerHTML = `${ayniBarkod || oneriler.length ? `<h3>Öneriler</h3>${ayniBarkod ? urunDugmesi(ayniBarkod, 'Barkodu aynı') : ''}${oneriler.map((o) => urunDugmesi(o, o.gerekce)).join('')}`
        : `<p class="ft-esle-not">${kontrol ? 'Öneri yok. Ürünü arayın ya da barkodunu okutun.' : 'Öneriler yüklenemedi. Ürünü arayın ya da barkodunu okutun.'}</p>`}
        ${farkli.length ? `<ul class="ft-esle-farkli">${farkli.map((o) => `<li>${esc(o.ad)}: ${esc(o.gerekce || '')}</li>`).join('')}</ul>` : ''}`;
      if (p.mesgulMu()) p.mesgulYap(true);
      if (!barkod && !oneriler.length) {
        // Barkodu okunamayan satır: ad, doz ve kutu içeriğiyle bütün ilaç listesinde aranır
        const d = await get(`/api/faturalar/yardim/yeni-urun?${new URLSearchParams({ ad: kalem.urun_adi || '', barkod: '' })}`).catch(() => null);
        if (!d || !p.acikMi() || p.mesgulMu() || yeniAlani.childElementCount) return;
        if (d.kesin) return yeniUrunFormu(d.kesin);
        if (!d.adaylar.length) return;
        yeniAlani.innerHTML = `<h3>İlaç listesinde olası ürünler</h3>${d.adaylar.map((a, i) => `<button type="button" class="satir" data-aday="${i}"><span class="ad">${esc(a.ad)}<small>${esc(a.barkod)}</small></span><span class="rozet">Yeni</span></button>`).join('')}`;
        yeniAlani.querySelectorAll('[data-aday]').forEach((b) => b.addEventListener('click', () => yeniUrunFormu(d.adaylar[Number(b.dataset.aday)], true)));
        return;
      }
      if (!barkod || !katalog || ayniBarkod) return;
      const titck = await get(`/api/titck/barkod/${barkod.padStart(13, '0').slice(-13)}`).catch(() => null);
      if (titck && !titck.katalogda && p.acikMi() && !p.mesgulMu()) yeniUrunFormu(titck);
    };
    onerileriYukle();
  }

  // kaydet(govde): değişen başlık alanlarını yazar; hatada fırlatır. guncelOku(): çakışmadan sonra yeniden yüklenen fatura.
  function baslikAc({ pencere, acici, veri, guncelOku, esc, get, kaydet, hataMesaji }) {
    const p = pencereAc({
      pencere, acici, esc, baslik: 'Fatura bilgileri',
      icerik: `${veri.durum === 'onaylandi' ? '<p class="ft-kalem-uyari">Bu fatura onaylı. Değişiklik kaydedilince yeniden onaylamanız gerekir.</p>' : ''}
        <form class="ft-esle-form"><div class="ft-kalem-form-grid">${BASLIK_ALANLARI.map(([alan, etiket, ozellik, tam]) =>
    `<label class="ft-kalem-alan${tam ? ' ft-kalem-tam' : ''}"><span>${etiket}</span><input name="${alan}" ${ozellik} value="${esc(ozellik.includes('data-sayi') ? global.SayiOku.yaz(veri[alan]) : metin(veri[alan]))}" /></label>`).join('')}</div>
        <datalist id="ft-baslik-tedarikciler"></datalist>
        <div class="ft-kalem-form-dugmeler"><button type="submit" class="hap siyah">Kaydet</button></div></form>`
    });
    const form = p.kok.querySelector('form');
    // Fatura başka yerde değişti: dokunulmayan alan güncellenir, yazılan korunur; kullanıcı kontrol edip yeniden kaydeder.
    const cakismayiYaz = (mesaj) => {
      const yeni = guncelOku();
      if (yeni.revizyon === veri.revizyon) return p.hataYaz(mesaj);
      if (!duzenlenebilirMi(yeni)) return p.hataYaz('Fatura başka yerde işlendi, artık değiştirilemez. Yazdıklarınız kaydedilmedi; gerekiyorsa not alın.');
      const satirlar = [];
      for (const [alan, etiket, ozellik] of BASLIK_ALANLARI) {
        if (metin(veri[alan]) === metin(yeni[alan])) continue;
        const goster = (v) => (ozellik.includes('data-sayi') ? global.SayiOku.yaz(v) : metin(v));
        const girdi = form.elements[alan];
        const yazildi = girdi.value !== girdi.defaultValue && girdi.value !== goster(yeni[alan]);
        satirlar.push(`${etiket}: ${goster(veri[alan]) || '(boş)'} → ${goster(yeni[alan]) || '(boş)'}${yazildi ? ' (sizin yazdığınız korundu)' : ''}`);
        const deger = yazildi ? girdi.value : goster(yeni[alan]);
        girdi.defaultValue = goster(yeni[alan]);
        girdi.value = deger;
      }
      veri = yeni;
      p.hataYaz(['Fatura başka yerde değişti. Yazdıklarınız duruyor; kontrol edip yeniden kaydedin.', ...satirlar]);
    };
    get('/api/faturalar/yardim/tedarikciler').then((liste) => {
      if (!p.acikMi()) return;
      p.kok.querySelector('datalist').innerHTML = liste.map((t) => `<option value="${esc(t.ad)}"></option>`).join('');
      // Listeden seçilen tedarikçinin numarası, VKN boşsa dolar
      form.elements.tedarikci_ad.addEventListener('change', () => {
        const t = liste.find((x) => x.ad === form.elements.tedarikci_ad.value.trim());
        const vkn = form.elements.tedarikci_vkn;
        if (!t?.vkn || vkn.value.trim()) return;
        vkn.value = t.vkn;
        // Doğrudan bu kutuya geçildiyse dolan numara seçilir: yazılan numara sonuna eklenmez, yerine geçer
        const sec = () => { if (global.document.activeElement === vkn && vkn.value === t.vkn) vkn.select(); };
        vkn.addEventListener('focus', () => { sec(); setTimeout(sec, 0); }, { once: true });
      });
    }).catch(() => { /* öneri listesi yoksa alan elle yazılır */ });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (p.mesgulMu()) return;
      const degerler = {};
      for (const [alan, etiket, ozellik] of BASLIK_ALANLARI) {
        const girdi = form.elements[alan];
        if (!ozellik.includes('data-sayi')) degerler[alan] = girdi.value;
        else {
          const n = global.SayiOku.alan(girdi);
          if (Number.isNaN(n)) return p.hataYaz(`Sayı okunamadı: ${etiket}`);
          degerler[alan] = metin(n);
        }
      }
      const govde = baslikDegisiklikleri(veri, degerler);
      if (!Object.keys(govde).length) return p.hataYaz('Değişiklik yapmadınız.');
      await kaydedipKapat(p, () => kaydet(govde), hataMesaji, cakismayiYaz);
    });
  }

  // Borcun yazılacağı tedarikçi: kayıtlı kart ya da faturadaki bilgilerle yeni kart. gonder(secim) hatada fırlatır.
  function tedarikciSecAc({ pencere, acici, bilgi, esc, gonder, hataMesaji }) {
    const kartlar = bilgi.kartlar || [];
    const grup = (ad, liste) => (liste.length ? `<optgroup label="${ad}">${liste.map((k) => `<option value="${esc(k.id)}">${esc(k.firma_adi)}${k.vergi_no ? ` · ${esc(k.vergi_no)}` : ''}</option>`).join('')}</optgroup>` : '');
    const p = pencereAc({
      pencere, acici, esc, baslik: 'Tedarikçiyi seçin',
      icerik: `<p>Ürünler stoğa girerken borç da yazılır. Borç hangi tedarikçinin?</p>
        <p class="ft-esle-not"><span>Faturada yazan</span>: <strong>${esc(bilgi.ad || '—')}</strong> · <span>Vergi no</span>: <strong>${esc(bilgi.vkn || '—')}</strong></p>
        <form class="ft-esle-form" novalidate>
          <label class="ft-kalem-alan"><span>Tedarikçi</span><select name="kart"><option value="">Seçin…</option>
            ${grup('Vergi numarası aynı', kartlar.filter((k) => k.ayni_vkn))}${grup('Adı benziyor', kartlar.filter((k) => !k.ayni_vkn && k.benzer))}${grup('Tüm tedarikçiler', kartlar.filter((k) => !k.ayni_vkn && !k.benzer))}
            <option value="yeni">+ Yeni tedarikçi aç</option></select></label>
          <label class="ft-ocr-secim" data-ts-vkn hidden><input type="checkbox" name="vkn_ekle" /> <span>Faturadaki vergi numarasını bu karta da ekle</span></label>
          <p class="ft-kalem-uyari" data-ts-farkli hidden>Dikkat: bu kartın vergi numarası faturadakinden farklı.</p>
          <div data-ts-yeni hidden>
            <label class="ft-kalem-alan"><span>Firma adı</span><input name="firma_adi" maxlength="200" value="${esc(bilgi.ad || '')}" /></label>
            <label class="ft-kalem-alan"><span>Vergi no</span><input name="vergi_no" inputmode="numeric" maxlength="11" value="${esc(bilgi.vkn || '')}" /></label>
          </div>
          <div class="ft-kalem-form-dugmeler"><button type="submit" class="hap siyah">Borcu bu tedarikçiye yaz</button></div></form>`
    });
    const form = p.kok.querySelector('form');
    const secili = () => kartlar.find((k) => String(k.id) === form.elements.kart.value);
    form.elements.kart.addEventListener('change', () => {
      const k = secili();
      const eklenebilir = Boolean(k && bilgi.vkn && !k.vergi_no && !bilgi.ayni_vkn);
      p.kok.querySelector('[data-ts-vkn]').hidden = !eklenebilir;
      if (!eklenebilir) form.elements.vkn_ekle.checked = false;
      p.kok.querySelector('[data-ts-farkli]').hidden = !(k && bilgi.vkn && k.vergi_no && k.vergi_no !== bilgi.vkn);
      p.kok.querySelector('[data-ts-yeni]').hidden = form.elements.kart.value !== 'yeni';
      p.hataYaz('');
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (p.mesgulMu()) return;
      let secim;
      if (form.elements.kart.value === 'yeni') {
        const firma_adi = form.elements.firma_adi.value.trim();
        const vergi_no = form.elements.vergi_no.value.trim();
        if (!firma_adi) return p.hataYaz('Firma adını yazın.');
        if (vergi_no && !/^\d{10,11}$/.test(vergi_no)) return p.hataYaz('Vergi/TC kimlik no 10 veya 11 haneli olmalı');
        secim = { yeni: { firma_adi, vergi_no: vergi_no || null } };
      } else {
        const k = secili();
        if (!k) return p.hataYaz('Listeden bir tedarikçi seçin.');
        secim = { id: k.id, ...(form.elements.vkn_ekle.checked ? { vkn_ekle: true } : {}) };
      }
      await kaydedipKapat(p, () => gonder(secim), hataMesaji);
    });
    form.elements.kart.focus();
  }

  // Peşin faturanın parası nereden çıktı: 'kasa', 'banka' ya da 'sonra'; vazgeçilirse null. bilgi: { tutar, kasa_kapali }
  function pesinKaynakAc({ pencere, acici, bilgi, esc, para }) {
    return new Promise((bitir) => {
      let secilen = null;
      const p = pencereAc({
        pencere, acici, esc, baslik: 'Nasıl ödendi?', kapandi: () => bitir(secilen),
        icerik: `<p><span>Peşin fatura</span>: <strong>${esc(para(bilgi.tutar))}</strong></p>
          <p class="ft-esle-not">${bilgi.kasa_kapali ? 'Bugünün kasası kapatıldığı için kasadan nakit seçilemez.'
    : 'Kasadan nakit seçerseniz bugünün kasasından düşer. Kasaya elle çıkış girdiyseniz seçmeyin; para iki kez düşer.'}</p>
          <div class="ft-kalem-form-dugmeler">${bilgi.kasa_kapali ? '' : '<button type="button" class="hap" data-pesin="kasa">Kasadan nakit</button>'}
            <button type="button" class="hap" data-pesin="banka">Banka/kart</button>
            <button type="button" class="hap siyah" data-pesin="sonra">Sonra belirteceğim</button></div>`
      });
      p.kok.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pesin]');
        if (!b) return;
        secilen = b.dataset.pesin;
        p.kapat();
      });
      p.kok.querySelector('[data-pesin="sonra"]').focus();
    });
  }

  // Birim yazmayan fatura: true hepsi kutu, false kullanıcı kendi yazacak; vazgeçilirse null. bilgi: { satirlar, hepsi, supheli }
  function birimSorAc({ pencere, acici, bilgi, esc }) {
    return new Promise((bitir) => {
      let secilen = null;
      const p = pencereAc({
        pencere, acici, esc, baslik: 'Birim yazmıyor', kapandi: () => bitir(secilen),
        icerik: `<p>${bilgi.hepsi ? 'Faturada birim yazmıyor. Miktarlar kutu mu?' : `Birim yazmayan satırlar: ${esc(bilgi.satirlar.join(', '))}. Bu satırlardaki miktarlar kutu mu?`}</p>
          ${bilgi.supheli.length ? `<p class="ft-esle-not">Birim fiyatı PSF’den yüksek satırlar: ${esc(bilgi.supheli.join(', '))}. Koli olabilir, kutu sayılmaz; birimini kendiniz yazın.</p>` : ''}
          <div class="ft-kalem-form-dugmeler"><button type="button" class="hap" data-birim="0">Hayır, kendim yazacağım</button>
            <button type="button" class="hap siyah" data-birim="1">Evet, hepsi kutu</button></div>`
      });
      p.kok.addEventListener('click', (e) => {
        const b = e.target.closest('[data-birim]');
        if (!b) return;
        secilen = b.dataset.birim === '1';
        p.kapat();
      });
      p.kok.querySelector('[data-birim="1"]').focus();
    });
  }

  // Faturada yazan birimin adı: karton, koli çarpanını kullanır ama ekranda karton yazar
  const birimAdi = (s) => (/^(KARTON|CARTON)/i.test(s.koli.birim || '') ? 'karton' : s.koli.tur);
  const KUTU_SORUSU = { koli: 'Koli içinde kaç kutu?', paket: 'Paket içinde kaç kutu?', karton: 'Karton içinde kaç kutu?' };

  // Koli/paket satırında kutu adedi bilinmiyorsa sorulur; stok girişi kaydedilince bu depo ve ürün için hatırlanır. Tamamı yazıldıysa true,
  // vazgeçilirse false. satirlar: mal kabul önizlemesinin çarpanı boş satırları. kaydet(satir, adet) hatada fırlatır.
  function koliSorAc({ pencere, acici, satirlar, esc, kaydet, hataMesaji }) {
    return new Promise((bitir) => {
      let tamam = false;
      const adlar = new Set(satirlar.map(birimAdi));
      const p = pencereAc({
        pencere, acici, esc, baslik: adlar.size === 1 ? KUTU_SORUSU[[...adlar][0]] : 'Kaç kutu olduğunu yazın', kapandi: () => bitir(tamam),
        icerik: `<form class="ft-esle-form" novalidate>${satirlar.map((s, i) => `<label class="ft-kalem-alan"><span>${esc(s.ad)}: 1 ${esc(birimAdi(s))} = kaç kutu?</span><input name="k${i}" inputmode="numeric" maxlength="5" autocomplete="off" /></label>`).join('')}
          <div class="ft-kalem-form-dugmeler"><button type="submit" class="hap siyah">Kaydet ve stoğa al</button></div></form>`
      });
      const form = p.kok.querySelector('form');
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (p.mesgulMu()) return;
        const adetler = satirlar.map((_, i) => Number(form.elements[`k${i}`].value.trim()));
        if (!adetler.every((n) => Number.isInteger(n) && n >= 1 && n <= 10000)) return p.hataYaz('Kutu adedini 1 ile 10.000 arasında tam sayı yazın.');
        await kaydedipKapat(p, async () => {
          for (const [i, s] of satirlar.entries()) await kaydet(s, adetler[i]);
          tamam = true;
        }, hataMesaji);
      });
      form.elements.k0.focus();
    });
  }

  // Satır formunda miktar, fiyat, iskonto ya da KDV oranı değişince tutar ve KDV yeniden hesaplanır.
  // Kullanıcının yazdığı tutar korunur; o zaman fark formda hemen görünür.
  function kalemHesabiBagla(form, para) {
    const y2 = (n) => Math.round(Number((n * 100).toPrecision(12))) / 100;
    const oku = (ad) => global.SayiOku.alan(form.elements[ad]);
    const yazildi = {};
    const ilk = Object.fromEntries(['miktar', 'birim_fiyat', 'iskonto_orani', 'tutar'].map((ad) => [ad, oku(ad)]));
    let iskontoFiyatta = global.SayiOku.iskontoFiyatta(ilk);
    const not = form.querySelector('[data-kalem-fark]');
    const yaz = (ad, n) => {
      form.elements[ad].value = global.SayiOku.yaz(n);
      const okunan = form.elements[ad].nextElementSibling;
      if (okunan?.classList.contains('sayi-okunan')) okunan.hidden = true;
    };
    form.addEventListener('input', (e) => {
      const ad = e.target.name;
      if (ad === 'tutar' || ad === 'kdv_tutari') yazildi[ad] = e.target.value.trim() !== '';
      if (ad === 'birim_fiyat' || ad === 'iskonto_orani') iskontoFiyatta = false;
      const [miktar, fiyat, iskonto, oran] = ['miktar', 'birim_fiyat', 'iskonto_orani', 'kdv_orani'].map(oku);
      const hesap = miktar === null || fiyat === null ? NaN : y2(miktar * fiyat * (1 - (iskontoFiyatta ? 0 : iskonto || 0) / 100));
      if (['miktar', 'birim_fiyat', 'iskonto_orani', 'tutar'].includes(ad) && !yazildi.tutar && Number.isFinite(hesap)) yaz('tutar', hesap);
      const tutar = oku('tutar');
      if (['miktar', 'birim_fiyat', 'iskonto_orani', 'tutar', 'kdv_orani', 'kdv_tutari'].includes(ad) && !yazildi.kdv_tutari
        && oran !== null && tutar !== null && Number.isFinite(tutar * oran)) yaz('kdv_tutari', y2((tutar * oran) / 100));
      const farkli = yazildi.tutar && Number.isFinite(hesap) && Number.isFinite(tutar) && Math.abs(tutar - hesap) >= 0.015;
      not.hidden = !farkli;
      not.textContent = farkli ? `Tutar uyuşmuyor. Miktar × fiyat: ${para(hesap)}` : '';
    });
  }

  global.FaturaEslestirme = {
    kalemHesabiBagla,
    tedarikciSecAc, pesinKaynakAc, birimSorAc, koliSorAc,
    duzenlenebilirMi, eslesmeyenler, stokEngeliMetni, baslikDegisiklikleri, satirOnerileri, kartHtml, uyarilarHtml, eslestirmeAc, baslikAc
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.FaturaEslestirme;
})(typeof window !== 'undefined' ? window : globalThis);
