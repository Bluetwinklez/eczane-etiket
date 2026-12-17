// Eczam Mobil — karekodla raf sayımı ekranları. mobil.js'ten ÖNCE yüklenir ve window.EczamRafSayim(M) ile
// üç ekran kaydeder: #/raf-sayim (sayım ve raf/bölüm seçimi), #/raf-sayim-tara (kamera), #/raf-sayim-sonuc (liste).
// Okumalar önce telefondaki taslağa yazılır (raf-sayim-cekirdek.js), bağlantı varken hemen, yoksa sonra gönderilir.
window.EczamRafSayim = (M) => {
  'use strict';
  const { $, esc, get, post, toast, sayfaAc, cerceve, hataKutusu, oturum, yerelYaz } = M;
  const C = window.EczamRafSayimCekirdek;
  const T = window.EczamRafTarayici;
  const YEREL = (window.EczamDil && window.EczamDil.yerel) || 'tr-TR';
  const depo = () => C.depo();
  const sahip = () => (oturum.kullanici ? `${oturum.kullanici.id}:${oturum.kullanici.sube_id}` : '');
  const aktifKapsam = (sayimId = null, bolumId = null) => (oturum.kullanici ? {
    sahip: sahip(),
    kullaniciId: oturum.kullanici.id,
    subeId: oturum.kullanici.sube_id,
    sayimId,
    bolumId
  } : null);
  const tarihKisa = (t) => (t ? String(t).slice(0, 10).split('-').reverse().join('.') : '—');
  const tl = (n) => (Number(n) || 0).toLocaleString(YEREL, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₺';
  const BOLUM_DURUM = { atanmis: 'Atandı', acik: 'Okunuyor', duraklatildi: 'Duraklatıldı', bitti: 'Bitti', iptal: 'İptal', cevrimdisi_bekleyen: 'Eşleşme bekliyor' };
  const SKT_ROZET = { gecmis: ['kirmizi', 'SKT geçmiş'], yakin: ['sari', 'SKT yakın'], belirsiz: ['kirmizi', 'SKT belirsiz'] };
  const SKT_INCELEME = 'SKT uyarılarını ve kullanılabilir adetleri kontrol ederek stok farklarını onaylayın.';
  const cevir = (metin) => window.EczamDil?.t(metin) || metin;
  const sayacMetni = (o, durumlar = Object.keys(C.SAYAC_DURUMLARI)) =>
    durumlar.map((durum) => `${cevir(C.SAYAC_DURUMLARI[durum].ad)} ${o[durum] ?? '—'}`).join(' · ');
  const taslagiYaz = (t) => C.taslakKaydet(t, depo().yaz, { kalici: depo().kalici !== false });
  const yerelKontroller = (t) => t.okumalar.filter((o) => o.yerel_kontrol || o.sonuc?.durum === 'skt_belirsiz');

  let kamera = null;
  let aktif = null; // { taslak, guncelle, esitlePlanla, cevreTemizle, onlineOldu, offlineOldu }
  const kamerayiKapat = () => {
    if (kamera) kamera.dur();
    kamera = null;
  };
  const aktifTemizle = () => {
    kamerayiKapat();
    if (aktif?.cevreTemizle) aktif.cevreTemizle();
    aktif = null;
  };
  M.ekranTemizle.push(aktifTemizle);
  window.addEventListener('online', () => {
    if (aktif?.onlineOldu) aktif.onlineOldu();
    for (const plan of arkaPlan.values()) {
      plan.sifirla();
      plan.planla(0);
    }
    taslaklar().then((liste) => {
      const [ekran, sorgu] = location.hash.split('?');
      const acikAnahtar = ekran === '#/raf-sayim-tara' ? new URLSearchParams(sorgu).get('t') : null;
      for (const t of liste) if (t.anahtar !== acikAnahtar) arkaPlaniBaslat(t);
    }).catch(() => {});
  });
  window.addEventListener('offline', () => {
    if (aktif?.offlineOldu) aktif.offlineOldu();
  });

  async function taslaklar() {
    const kapsam = aktifKapsam();
    if (!kapsam) return [];
    const liste = await depo().hepsi().catch(() => []);
    return liste.filter((t) => C.taslakKapsamaUygunMu(t, kapsam)).sort((a, b) => b.guncelleme - a.guncelleme);
  }
  // Çıkışta "gönderilmemiş kayıt var" uyarısı için bekleyen okuma sayısı (mobil.js profil ekranı okur)
  async function bekleyenSayisiniYaz() {
    const n = (await taslaklar()).reduce((t, x) => t + (x.kapali ? 0 : C.ozet(x).bekleyen), 0);
    yerelYaz('eczanem:raf-bekleyen', n);
    return n;
  }

  // Aynı taslak için tek gönderim: üst üste çağrılar aynı işi bekler
  const esitlemeler = new Map();
  function esitle(taslak, kaydet = taslagiYaz) {
    const kapsam = aktifKapsam(taslak.sayim_id, taslak.bolum?.istemci_id);
    if (!kapsam || !C.taslakKapsamaUygunMu(taslak, kapsam)) return Promise.resolve({ gonderilen: 0, kapsamDisi: true });
    if (esitlemeler.has(taslak.anahtar)) return esitlemeler.get(taslak.anahtar);
    let sunucuYaniti = false;
    const istek = async (yol, govde) => {
      const yanit = await post(`/api/raf-sayim/${taslak.sayim_id}/${yol}`, govde);
      sunucuYaniti = true;
      return yanit;
    };
    const is = C.esitle(taslak, {
      kapsam: () => aktifKapsam(taslak.sayim_id, taslak.bolum?.istemci_id),
      gonder: (govde) => istek('okumalar', govde),
      kapat: (govde) => istek('bolum-kapat', govde),
      kaydet
    }).then((gonderilen) => ({ gonderilen, sunucuYaniti }), (hata) => ({ hata, sunucuYaniti }))
      .finally(() => {
        esitlemeler.delete(taslak.anahtar);
        bekleyenSayisiniYaz().catch(() => {});
      });
    esitlemeler.set(taslak.anahtar, is);
    return is;
  }

  const arkaPlan = new Map();
  const yenidenDenenebilir = (e) => e && (!e.durum || [408, 425, 429].includes(e.durum) || e.durum >= 500);
  function arkaPlaniDurdur(anahtar) {
    arkaPlan.get(anahtar)?.durdur();
    arkaPlan.delete(anahtar);
    return esitlemeler.get(anahtar);
  }

  function arkaPlaniBaslat(taslak) {
    const { anahtar } = taslak;
    if (arkaPlan.has(anahtar) || !C.esitlemeBekliyor(taslak)) return;
    let calisiyor = false;
    const plan = C.gonderimZamanlayici(async () => {
      if (!navigator.onLine || calisiyor) return;
      calisiyor = true;
      try {
        await esitlemeler.get(anahtar);
        const t = await depo().oku(anahtar);
        if (arkaPlan.get(anahtar) !== plan) return;
        if (!t || !C.esitlemeBekliyor(t)) {
          arkaPlaniDurdur(anahtar);
          return;
        }
        const sonuc = await esitle(t);
        if (arkaPlan.get(anahtar) !== plan) return;
        if (C.esitlemeBekliyor(t) && yenidenDenenebilir(sonuc.hata)) {
          plan.yenidenDene();
        } else {
          arkaPlaniDurdur(anahtar);
          if (!sonuc.hata && t.bolum.gonderilen_durum === 'bitti' && location.hash === '#/raf-sayim') {
            girisEkrani().catch(() => {});
          }
        }
      } catch {
        if (arkaPlan.get(anahtar) === plan) plan.yenidenDene();
      } finally {
        calisiyor = false;
      }
    });
    arkaPlan.set(anahtar, plan);
    plan.planla(0);
  }

  // Ürün adı: önce telefondaki katalog (çevrimdışı da çalışır), sonra sunucu yanıtı
  const adlar = new Map();
  M.oturumTemizle?.push(() => {
    aktifTemizle();
    for (const anahtar of arkaPlan.keys()) arkaPlaniDurdur(anahtar);
    adlar.clear();
  });
  window.EczamRafSayimOturum = {
    bekleyenTaslaklar: async () => (await taslaklar()).filter((t) => !t.kapali && C.ozet(t).bekleyen > 0)
      .map((t) => ({ anahtar: t.anahtar, sayimId: t.sayim_id, bolumAdi: t.bolum.ad, bekleyen: C.ozet(t).bekleyen })),
    bekleyenleriGonder: async () => {
      const liste = (await taslaklar()).filter(C.esitlemeBekliyor);
      let kalan = 0;
      for (const kayit of liste) {
        await arkaPlaniDurdur(kayit.anahtar);
        const t = await depo().oku(kayit.anahtar);
        if (!t) continue;
        const r = await esitle(t);
        const o = C.ozet(t);
        if (!r.hata && !o.bekleyen && t.bolum.gonderilen_durum === 'bitti' && !yerelKontroller(t).length) {
          await depo().sil(t.anahtar).catch(() => {});
        }
        kalan += o.bekleyen;
      }
      await bekleyenSayisiniYaz().catch(() => {});
      return { kalan };
    }
  };
  async function yereldeAdBul(gtin) {
    if (adlar.has(gtin)) return adlar.get(gtin);
    let ad = null;
    try {
      const r = await window.EczamKatalog.ara(sahip(), { q: gtin, limit: 10 });
      const u = (r.satirlar || []).find((x) => window.EczamGS1.gtinAnahtar(x.barkod) === gtin);
      ad = u ? u.ad : null;
    } catch { /* Katalog henüz inmemiş olabilir. */ }
    adlar.set(gtin, ad);
    return ad;
  }

  // ---------- Ekran 1: sayım ve raf/bölüm seçimi ----------
  function taslakSatiri(t) {
    const o = C.ozet(t);
    const bitti = t.bolum.gonderilen_durum === 'bitti' && !o.bekleyen;
    const incele = bitti && yerelKontroller(t).length;
    const durum = incele ? 'Kontrol' : t.kapali ? 'Sayım kapanmış' : bitti ? 'Bitti' : t.bolum.durum === 'bitti' ? 'Gönderim bekliyor' : BOLUM_DURUM[t.bolum.durum];
    const dugme = t.kapali
      ? `<button class="hap" data-taslak-sil="${esc(t.anahtar)}">Sil</button>`
      : incele
        ? `<a class="hap" href="#/raf-sayim-sonuc?id=${t.sayim_id}">${cevir('Kontrol kayıtları')}</a>`
        : bitti
        ? `<a class="hap" href="#/raf-sayim-sonuc?id=${t.sayim_id}">Sonuç</a>`
        : t.bolum.durum === 'bitti'
        ? `<button class="hap" data-taslak-gonder="${esc(t.anahtar)}">Gönder</button>`
        : `<a class="hap secili" href="#/raf-sayim-tara?t=${encodeURIComponent(t.anahtar)}">Devam et</a>`;
    return `<div class="satir"><div class="ad">${esc(t.bolum.ad)}<small>Sayım #${t.sayim_id} · ${durum} · ${sayacMetni(o)}</small></div>${dugme}</div>`;
  }

  async function girisEkrani() {
    kamerayiKapat();
    cerceve('Raf sayımı', 'tara', '<div id="rs-giris"><div class="bos-kart">Yükleniyor…</div></div>', { geri: true });
    const kutu = $('#rs-giris');
    let bilgi = null;
    let hata = null;
    try {
      bilgi = await get('/api/raf-sayim/acik', { onbellek: true });
    } catch (e) {
      hata = e;
    }
    const yerel = await taslaklar();
    if (!kutu.isConnected) return;
    // Bekleyen okumalar arka planda gönderilir (bağlantı varsa)
    for (const t of yerel) arkaPlaniBaslat(t);
    const s = bilgi && bilgi.sayim;
    const yetki = (bilgi && bilgi.yetki) || {};
    const bolumler = (bilgi && bilgi.bolumler) || [];
    const kaliciVar = depo().kalici !== false;
    kutu.innerHTML = `
      ${!kaliciVar ? `<div class="hata-kutu" role="alert"><span aria-hidden="true">!</span> ${esc(cevir(C.depoHataSinifla({ kod: 'KALICI_DEPO_YOK' }).mesaj))}</div>` : ''}
      ${hata ? hataKutusu(hata.cevrimdisi ? new Error('Sunucuya ulaşılamıyor. Telefondaki taslaklarla okutmaya devam edebilirsiniz.') : hata) : ''}
      ${bilgi && bilgi.__onbellekten ? '<div class="hata-kutu" style="background:var(--sari)">Çevrimdışı: son bilinen sayım gösteriliyor.</div>' : ''}
      <div class="kart rs-sayim-kart">
        ${s
          ? `<h2>Sayım #${s.id}</h2><p class="rs-alt">${esc(s.aciklama || 'Açıklama yok')} · ${esc(s.kullanici_adi || '')} · ${tarihKisa(s.baslangic)}</p>
             <a class="hap" href="#/raf-sayim-sonuc?id=${s.id}">Sonuç listesi</a>`
          : bilgi
            ? yetki.baslatabilir
              ? `<h2>Açık sayım yok</h2><form id="rs-baslat"><label class="etiket" for="rs-aciklama">Açıklama</label>
                 <input class="alan" id="rs-aciklama" maxlength="200" placeholder="ör. Aralık raf sayımı" autocomplete="off" />
                 <button class="hap siyah" type="submit">Sayımı başlat</button></form>`
              : '<h2>Açık sayım yok</h2><p class="rs-alt">Sayımı eczacı başlatır. Başlayınca bu ekrandan raf raf okutabilirsiniz.</p>'
            : '<h2>Sayım bilgisi alınamadı</h2>'}
      </div>
      ${s ? `<div class="kart"><h2>Yeni raf / bölüm</h2><form id="rs-bolum-form">
          <label class="etiket" for="rs-bolum">Raf veya bölüm adı</label>
          <input class="alan" id="rs-bolum" maxlength="80" required placeholder="ör. A3 üst raf" autocomplete="off" ${kaliciVar ? '' : 'disabled'} />
          <button class="hap siyah" type="submit" ${kaliciVar ? '' : 'disabled'}>Okutmaya başla</button></form>
          <p class="rs-alt">Telefonu rafa tutun ve okuma durumunu ekrandan takip edin.${yetki.kor ? ' Sistem stoğu sayım sırasında gösterilmez.' : ''}</p></div>` : ''}
      ${yerel.length ? `<h3 class="rs-baslik">Bu telefondaki taslaklar</h3><div class="kart liste-kart">${yerel.map(taslakSatiri).join('')}</div>` : ''}
      ${bolumler.length ? `<h3 class="rs-baslik">Bölümler (tüm telefonlar)</h3><div class="kart liste-kart">${bolumler.map((b) => `<div class="satir"><div class="ad">${esc(b.ad)}<small>${esc(b.kullanici_adi || '')} · ${b.okunan} okuma</small></div><span class="rozet ${b.durum === 'bitti' ? 'yesil' : b.durum === 'duraklatildi' ? 'sari' : ''}">${BOLUM_DURUM[b.durum] || esc(b.durum)}</span></div>`).join('')}</div>` : ''}`;

    const baslat = $('#rs-baslat');
    if (baslat) baslat.onsubmit = async (e) => {
      e.preventDefault();
      const dugme = $('button[type="submit"]', baslat);
      dugme.disabled = true;
      try {
        await post('/api/sayimlar', { tur: 'karekod', aciklama: $('#rs-aciklama').value.trim() || 'Raf sayımı' });
        girisEkrani();
      } catch (err) {
        toast(err.message);
        dugme.disabled = false;
      }
    };
    const bolumForm = $('#rs-bolum-form');
    if (bolumForm) bolumForm.onsubmit = async (e) => {
      e.preventDefault();
      if (depo().kalici === false) {
        toast(cevir(C.depoHataSinifla({ kod: 'KALICI_DEPO_YOK' }).mesaj));
        return;
      }
      try {
        const taslak = C.yeniTaslak({
          sahip: sahip(),
          kullaniciId: oturum.kullanici.id,
          subeId: oturum.kullanici.sube_id,
          sayimId: s.id,
          bolumAdi: $('#rs-bolum').value
        });
        await taslagiYaz(taslak);
        location.hash = '#/raf-sayim-tara?t=' + encodeURIComponent(taslak.anahtar);
      } catch (err) {
        toast(cevir(C.depoHataSinifla(err).mesaj));
      }
    };
    kutu.querySelectorAll('[data-taslak-sil]').forEach((b) => (b.onclick = async () => {
      if (!window.confirm('Bu taslak telefondan silinsin mi? Gönderilmemiş okumalar kaybolur.')) return;
      await depo().sil(b.dataset.taslakSil);
      await bekleyenSayisiniYaz();
      girisEkrani();
    }));
    kutu.querySelectorAll('[data-taslak-gonder]').forEach((b) => (b.onclick = async () => {
      b.disabled = true;
      await arkaPlaniDurdur(b.dataset.taslakGonder);
      const t = await depo().oku(b.dataset.taslakGonder);
      if (!t) return girisEkrani();
      const r = await esitle(t);
      if (r.hata) toast(r.hata.cevrimdisi ? 'Bağlantı yok; taslak telefonda saklanıyor' : r.hata.message);
      else if (!C.ozet(t).bekleyen && t.bolum.gonderilen_durum === 'bitti' && !yerelKontroller(t).length) await depo().sil(t.anahtar);
      girisEkrani();
    }));
  }

  // ---------- Ekran 2: kamera ----------
  function sonKarti(okuma, tekrar = false) {
    const kutu = $('#rs-son');
    if (!kutu || !okuma) return;
    const sonuc = okuma.sonuc && okuma.sonuc.durum;
    const ad = (okuma.sonuc && okuma.sonuc.ilac_adi) || okuma.ilac_adi ||
      (okuma.gtin ? (okuma.seri_yok ? 'Barkod ' : 'GTIN ') + okuma.gtin : cevir('İncelenecek karekod'));
    const durum = tekrar ? 'tekrar' : C.kutuDurumu(okuma);
    const [sinif, metin] = {
      okundu: ['sari', 'Okundu · telefona kayıt bekliyor'],
      kaydedildi: ['sari', 'Telefona kaydedildi · onay bekliyor'],
      onayli: ['yesil', 'Sayıldı'],
      tekrar: ['', tekrar ? 'Zaten okundu' : 'Başka telefonda sayılmış'],
      kontrol: ['kirmizi', C.KONTROL_NEDENLERI[sonuc] || 'Kutu onayı doğrulanamadı']
    }[durum];
    const { ad: durumAdi, simge } = C.SAYAC_DURUMLARI[durum] || C.SAYAC_DURUMLARI.bekleyen;
    const rozetler = [`<span class="rozet ${sinif}"><span aria-hidden="true">${simge}</span> ${cevir(durumAdi)} · ${cevir(metin)}</span>`];
    if (okuma.seri_yok) rozetler.push('<span class="rozet">Seri numarasız</span>');
    const skt = SKT_ROZET[okuma.skt_durumu];
    if (skt) rozetler.push(`<span class="rozet ${skt[0]}">${cevir(skt[1])}</span>`);
    const ek = [okuma.skt ? 'SKT ' + tarihKisa(okuma.skt) : null, okuma.parti_no ? 'Parti ' + esc(okuma.parti_no) : null, okuma.seri_no ? 'Seri ' + esc(okuma.seri_no) : null].filter(Boolean).join(' · ');
    kutu.dataset.durum = durum;
    kutu.dataset.tekrar = String(tekrar);
    kutu.dataset.okuma = okuma.id;
    const icerik = `<div class="rs-son-ad">${esc(ad)}</div><div class="rs-son-ek">${ek || '&nbsp;'}</div><div class="rs-rozetler">${rozetler.join('')}</div>`;
    if (kutu.innerHTML !== icerik) kutu.innerHTML = icerik;
  }

  const kameraSayaclari = () => `<div class="rs-sayac" role="status" aria-atomic="true">${Object.entries(C.SAYAC_DURUMLARI).map(([durum, { ad, simge }]) =>
    `<div><span><span aria-hidden="true">${simge}</span> ${cevir(ad)}</span><b id="${durum === 'onayli' ? 'rs-adet' : 'rs-' + durum}">0</b></div>`).join('')}</div>`;

  function kameraHatasi(e) {
    const yer = $('#rs-kamera');
    if (!yer) return;
    const tur = T.hataSinifla(e);
    const metin = {
      izin: `<b>Kamera izni verilmedi.</b><ul class="rs-adimlar">
          <li>iPhone: Ayarlar › Eczam › Kamera'yı açın.</li>
          <li>Android: Ayarlar › Uygulamalar › Eczam › İzinler › Kamera › İzin ver.</li>
          <li>Tarayıcıda: adres çubuğundaki kilit simgesinden kamera iznini açın.</li></ul>`,
      yok: '<b>Bu cihazda kullanılabilir kamera bulunamadı.</b>',
      mesgul: '<b>Kamera başka bir uygulamada açık.</b> O uygulamayı kapatıp tekrar deneyin.',
      guvensiz: '<b>Kamera yalnız güvenli bağlantıda açılır.</b> Eczam uygulamasını ya da https adresini kullanın.',
      diger: `<b>Kamera açılamadı.</b> ${esc(e && e.message)}`
    }[tur];
    yer.classList.add('kapali');
    yer.innerHTML = `<div class="rs-kamera-hata" role="alert">${metin}<p>Bu arada kodları aşağıdaki kutuya elle girebilirsiniz.</p>
      <button type="button" class="hap" id="rs-kamera-tekrar">Tekrar dene</button></div>`;
    $('#rs-kamera-tekrar').onclick = () => aktif && aktif.kameraAc();
  }

  async function taraEkrani(params) {
    aktifTemizle();
    const anahtar = params.get('t') || '';
    const hedef = location.hash;
    await arkaPlaniDurdur(anahtar);
    const taslak = anahtar ? await depo().oku(anahtar).catch(() => null) : null;
    if (location.hash !== hedef) return;
    if (!taslak || !C.taslakKapsamaUygunMu(taslak, aktifKapsam())) {
      location.hash = '#/raf-sayim';
      return;
    }
    if (taslak.kapali) {
      toast('Bu sayım kapanmış');
      location.hash = '#/raf-sayim';
      return;
    }
    if (taslak.bolum.durum === 'bitti') {
      location.hash = C.esitlemeBekliyor(taslak) ? '#/raf-sayim' : '#/raf-sayim-sonuc?id=' + taslak.sayim_id;
      return;
    }
    cerceve('Raf sayımı', 'tara', `<section class="rs-ekran" aria-label="Raf sayımı kamerası">
      <div class="rs-ust"><div><b>${esc(taslak.bolum.ad)}</b><small>Sayım #${taslak.sayim_id}</small></div><span class="rs-ag" id="rs-ag" role="status" aria-live="polite"></span></div>
      ${kameraSayaclari()}
      <div class="kart rs-kayit-hata" id="rs-kayit-hata" role="alert" hidden></div>
      <div class="rs-kamera" id="rs-kamera">
        <div class="rs-kamera-mesaj" id="rs-kamera-mesaj">Kamera hazırlanıyor…</div>
        <div class="rs-arac"><button type="button" class="hap" id="rs-fener" hidden>Fener</button><button type="button" class="hap" id="rs-odak" hidden>Odakla</button></div>
      </div>
      <div class="kart rs-son" id="rs-son" role="status" aria-live="polite"><div class="rs-son-ad">Kodları çerçeveye getirin</div>
        <div class="rs-son-ek">Raftaki kutuları birlikte gösterebilirsiniz; her kutu bir kez sayılır. Seri numarası olmayan kutuları tek tek okutun.</div></div>
      <div class="rs-sayaclar" id="rs-sayaclar"></div>
      <form id="rs-elle" class="rs-elle"><input class="alan" id="rs-elle-kod" placeholder="Karekod veya barkodu elle girin" aria-label="Elle kod" autocomplete="off" />
        <button class="hap" type="submit">Ekle</button></form>
      <div class="rs-dugmeler"><button type="button" class="hap" id="rs-duraklat">Duraklat</button><button type="button" class="hap rs-bitir" id="rs-bitir">Bitir ve kaydet</button></div>
      <a class="rs-geri" href="#/raf-sayim">Taslaklara dön</a>
    </section>`, { geri: true });
    document.addEventListener('pointerdown', T.sesHazirla, { once: true });
    const ekranKoku = $('.rs-ekran');
    const canli = () => ekranKoku.isConnected;
    const kameraMesaji = (metin) => {
      const m = $('#rs-kamera-mesaj');
      if (!m) return;
      m.hidden = !metin;
      if (metin) m.textContent = metin;
    };

    // Kalıcı yazım: üst üste okumalar tek yazıma toplanır, sıra korunur.
    // Yazma başarısız olursa veya kalıcı depo yoksa tarama güvenli durdurulur.
    let yaziliyor = null;
    let sonrakiYazim = null;
    let kayitHatasi = depo().kalici === false ? Object.assign(new Error('Telefonda kalıcı depolama kullanılamıyor'), { kod: 'KALICI_DEPO_YOK' }) : null;
    let kayitDurduruldu = Boolean(kayitHatasi);
    let duraklatildi = false;
    let sunucuDurumu = !navigator.onLine ? 'yanit_yok' : (M.sunucuBagliMi?.() ? 'bagli' : 'belirsiz');

    const taramayiKilitle = (kilitli) => {
      const elleGirdi = $('#rs-elle-kod');
      const elleDugme = $('#rs-elle button[type="submit"]');
      const duraklatDugme = $('#rs-duraklat');
      if (elleGirdi) elleGirdi.disabled = kilitli;
      if (elleDugme) elleDugme.disabled = kilitli;
      if (duraklatDugme) duraklatDugme.disabled = kilitli;
    };

    const kayitHatasiGoster = () => {
      const kutu = $('#rs-kayit-hata');
      if (!kutu) return;
      if (!kayitHatasi) {
        kutu.hidden = true;
        kutu.innerHTML = '';
        taramayiKilitle(false);
        return;
      }
      const sinif = C.depoHataSinifla(kayitHatasi);
      const bekleyenYazim = C.ozet(taslak).okundu;
      const ek = bekleyenYazim ? ` ${bekleyenYazim} okuma henüz telefona kaydedilemedi.` : '';
      kutu.hidden = false;
      kutu.innerHTML = `<div class="rs-kayit-hata-metin"><span aria-hidden="true">!</span> <b>${esc(cevir('Telefona kaydedilemedi'))}</b><p>${esc(cevir(sinif.mesaj))}${esc(ek)}</p></div>
        <button type="button" class="hap siyah" id="rs-kayit-tekrar">${esc(cevir('Tekrar dene'))}</button>`;
      taramayiKilitle(true);
      const tekrar = $('#rs-kayit-tekrar', kutu);
      if (tekrar) tekrar.onclick = async () => {
        tekrar.disabled = true;
        try {
          await kaydet();
          kayitDurduruldu = false;
          kayitHatasi = null;
          guncelle();
          if (!duraklatildi) kameraAc();
          esitlePlanla(0);
        } catch {
          if (canli()) {
            tekrar.disabled = false;
            guncelle();
          }
        }
      };
    };

    const kaydet = () => {
      if (yaziliyor) {
        if (!sonrakiYazim) {
          sonrakiYazim = yaziliyor.then(() => {
            sonrakiYazim = null;
            return kaydet();
          }, (e) => {
            sonrakiYazim = null;
            throw e;
          });
        }
        return sonrakiYazim;
      }
      yaziliyor = taslagiYaz(taslak).then(() => {
        kayitHatasi = null;
        kayitDurduruldu = false;
      }).catch((e) => {
        kayitHatasi = e;
        kayitDurduruldu = true;
        kamerayiKapat();
        if (canli()) kameraMesaji(cevir('Telefona kaydedilemedi'));
        toast(cevir('Telefona kaydedilemedi') + ': ' + (e.message || ''));
        throw e;
      }).finally(() => {
        yaziliyor = null;
        guncelle();
      });
      return yaziliyor;
    };

    const guncelle = () => {
      if (!canli()) return;
      const o = C.ozet(taslak);
      for (const durum of Object.keys(C.SAYAC_DURUMLARI)) {
        const adet = $(durum === 'onayli' ? '#rs-adet' : '#rs-' + durum);
        if (adet.textContent !== String(o[durum])) adet.textContent = o[durum];
      }
      const cip = (n, metin, sinif = '') => (n ? `<span class="rozet ${sinif}">${metin} ${n}</span>` : '');
      $('#rs-sayaclar').innerHTML = [
        cip(o.seri_yok, 'Seri numarasız'), cip(o.skt_gecmis, 'SKT geçmiş', 'kirmizi'), cip(o.skt_yakin, 'SKT yakın', 'sari')
      ].join('');
      const ag = $('#rs-ag');
      if (kayitHatasi || depo().kalici === false) {
        ag.textContent = cevir(depo().kalici === false ? 'Telefona kalıcı kayıt yok' : 'Telefona kaydedilemedi');
        ag.dataset.durum = 'hata';
      } else if (o.okundu) {
        ag.textContent = cevir('Telefona kaydediliyor');
        ag.dataset.durum = 'gonderiliyor';
      } else if (o.bekleyen) {
        if (!navigator.onLine) {
          ag.textContent = cevir('Çevrimdışı · telefonda');
          ag.dataset.durum = 'cevrimdisi';
        } else if (sunucuDurumu === 'yanit_yok') {
          ag.textContent = cevir('Sunucu yanıt vermiyor · telefonda');
          ag.dataset.durum = 'cevrimdisi';
        } else if (sunucuDurumu === 'bagli') {
          ag.textContent = cevir('Sunucu onayı bekleniyor');
          ag.dataset.durum = 'gonderiliyor';
        } else {
          ag.textContent = cevir('Sunucu yanıtı bekleniyor');
          ag.dataset.durum = 'belirsiz';
        }
      } else if (taslak.bolum.durum === 'bitti' && C.esitlemeBekliyor(taslak)) {
        ag.textContent = cevir('Raf kapanışı için sunucu onayı bekleniyor');
        ag.dataset.durum = !navigator.onLine ? 'cevrimdisi' : 'gonderiliyor';
      } else if (!navigator.onLine || sunucuDurumu === 'yanit_yok') {
        ag.textContent = cevir('Sunucu yanıt vermiyor');
        ag.dataset.durum = 'cevrimdisi';
      } else {
        ag.textContent = cevir('Bekleyen kutu yok');
        ag.dataset.durum = 'tamam';
      }
      kayitHatasiGoster();
      const son = $('#rs-son');
      const sonOkuma = son && son.dataset.okuma && taslak.okumalar.find((x) => x.id === son.dataset.okuma);
      if (sonOkuma) sonKarti(sonOkuma, son.dataset.tekrar === 'true');
    };

    let esYaziliyor = false;
    const esZaman = C.gonderimZamanlayici(async () => {
      if (!canli() || kayitDurduruldu || esYaziliyor || !navigator.onLine) return;
      esYaziliyor = true;
      try {
        try { await kaydet(); } catch { return; }
        if (!canli()) return;
        const once = new Set(taslak.okumalar.filter((x) => x.sonuc).map((x) => x.id));
        const r = await esitle(taslak, kaydet);
        if (!canli()) return;
        if (r.hata) {
          if (r.hata.cevrimdisi || !r.hata.durum || r.hata.durum >= 500) sunucuDurumu = 'yanit_yok';
          else sunucuDurumu = 'bagli';
          if (!r.hata.cevrimdisi) toast(r.hata.message);
        } else if (r.sunucuYaniti) {
          sunucuDurumu = 'bagli';
        }
        if (taslak.kapali) {
          toast('Sayım kapanmış; bu taslaktaki okumalar gönderilemedi');
          location.hash = '#/raf-sayim';
          return;
        }
        for (const x of taslak.okumalar) {
          if (!x.sonuc || once.has(x.id)) continue;
          const durum = C.kutuDurumu(x);
          T.bildir(durum === 'onayli' ? 'yeni' : durum === 'tekrar' ? 'zaten' : 'uyari');
        }
        guncelle();
        if (!C.esitlemeBekliyor(taslak)) esZaman.sifirla();
        else if (yenidenDenenebilir(r.hata)) esZaman.yenidenDene();
        else if (!r.hata) esZaman.planla();
      } finally {
        esYaziliyor = false;
      }
    });
    const esitlePlanla = (bekle) => esZaman.planla(bekle);

    const kameraDurumu = (o) => {
      const durum = C.kutuDurumu(o);
      return durum === 'okundu' || durum === 'kaydedildi' ? 'bekleyen' : durum;
    };
    const isle = (metinler, { elle = false } = {}) => {
      if (kayitDurduruldu || taslak.bolum.durum === 'bitti') return metinler.map(() => 'yoksay');
      return metinler.map((metin) => {
        const r = C.okumaEkle(taslak, metin, { elle });
        if (r.durum === 'kontrol') {
          if (r.yeni) {
            sonKarti(r.okuma);
            T.bildir('uyari');
            kaydet().catch(() => {});
            guncelle();
          }
          return 'kontrol';
        }
        if (r.durum === 'yeni') {
          const o = r.okuma;
          sonKarti(o);
          yereldeAdBul(o.gtin).then((ad) => {
            if (ad && !o.ilac_adi) {
              o.ilac_adi = ad;
              if (canli() && $('#rs-son').dataset.okuma === o.id) guncelle();
            }
          });
          kaydet().catch(() => {});
          esitlePlanla();
          guncelle();
          return 'bekleyen';
        }
        if (r.durum === 'zaten') {
          if (r.bildir) {
            sonKarti(r.okuma, true);
            T.bildir('zaten');
            kaydet().catch(() => {});
            guncelle();
            return 'tekrar';
          }
          return kameraDurumu(r.okuma);
        }
        if (r.durum === 'bekle') return 'yoksay';
        if (r.durum === 'bozuk') {
          if (elle) toast('Karekod okunamadı; kodu kontrol edin');
          return 'kontrol';
        }
        if (elle) toast('Bu kod ilaç karekodu ya da barkodu değil');
        return 'yoksay';
      });
    };

    async function kameraAc() {
      kamerayiKapat();
      if (kayitDurduruldu || taslak.bolum.durum === 'bitti') return;
      const yer = $('#rs-kamera');
      if (!yer) return;
      yer.classList.remove('kapali');
      yer.querySelector('.rs-kamera-hata')?.remove();
      if (!$('#rs-kamera-mesaj', yer)) {
        yer.innerHTML = `<div class="rs-kamera-mesaj" id="rs-kamera-mesaj">Kamera hazırlanıyor…</div>
          <div class="rs-arac"><button type="button" class="hap" id="rs-fener" hidden>Fener</button><button type="button" class="hap" id="rs-odak" hidden>Odakla</button></div>`;
        guncelle();
      }
      try {
        const k = await T.baslat(yer, { okundu: (liste) => isle(liste), durumlar: C.SAYAC_DURUMLARI });
        if (!k) return;
        if (!yer.isConnected || duraklatildi || kayitDurduruldu || taslak.bolum.durum === 'bitti') {
          k.dur();
          return;
        }
        kamera = k;
        kameraMesaji('');
        yer.dataset.motor = k.motor;
        const fener = $('#rs-fener');
        if (k.fener) {
          fener.hidden = false;
          fener.onclick = async () => {
            try { fener.classList.toggle('secili', await k.fener()); } catch { toast('Fener bu kamerada kullanılamıyor'); }
          };
        }
        const odak = $('#rs-odak');
        if (k.odakla) {
          odak.hidden = false;
          odak.onclick = () => k.odakla().catch(() => toast('Odaklama bu kamerada desteklenmiyor'));
        }
      } catch (e) {
        if ($('#rs-kamera')) kameraHatasi(e);
      }
    }

    // Ani kapanma / arka plana geçmede bekleyen okumaları hemen kalıcı depoya yaz
    const acilKaydet = () => {
      if ((sonrakiYazim || C.ozet(taslak).okundu > 0) && !kayitDurduruldu) kaydet().catch(() => {});
    };
    const gorunurlukDegisti = () => {
      if (document.visibilityState === 'hidden') acilKaydet();
      else if (C.esitlemeBekliyor(taslak)) esitlePlanla(0);
    };
    document.addEventListener('visibilitychange', gorunurlukDegisti);
    window.addEventListener('pagehide', acilKaydet);

    aktif = {
      taslak,
      esitlePlanla,
      kameraAc,
      onlineOldu: () => {
        sunucuDurumu = 'belirsiz';
        guncelle();
        esZaman.sifirla();
        esitlePlanla(0);
      },
      offlineOldu: () => {
        sunucuDurumu = 'yanit_yok';
        guncelle();
      },
      cevreTemizle: () => {
        esZaman.durdur();
        document.removeEventListener('visibilitychange', gorunurlukDegisti);
        window.removeEventListener('pagehide', acilKaydet);
      }
    };
    if (taslak.bolum.durum !== 'acik') taslak.bolum.durum = 'acik';
    guncelle();
    if (!kayitDurduruldu) {
      esitlePlanla(0);
      kameraAc();
    } else {
      kameraMesaji(cevir('Telefona kalıcı kayıt yok'));
    }

    $('#rs-elle').onsubmit = (e) => {
      e.preventDefault();
      if (kayitDurduruldu) return;
      const girdi = $('#rs-elle-kod');
      const v = girdi.value.trim();
      if (!v) return;
      isle([v], { elle: true });
      girdi.value = '';
    };
    $('#rs-duraklat').onclick = () => {
      if (kayitDurduruldu || taslak.bolum.durum === 'bitti') return;
      duraklatildi = !duraklatildi;
      const dugme = $('#rs-duraklat');
      if (duraklatildi) {
        kamerayiKapat();
        taslak.bolum.durum = 'duraklatildi';
        dugme.textContent = 'Devam et';
        $('#rs-kamera').classList.add('duraklatildi');
        kameraMesaji('Duraklatıldı');
      } else {
        taslak.bolum.durum = 'acik';
        dugme.textContent = 'Duraklat';
        $('#rs-kamera').classList.remove('duraklatildi');
        kameraMesaji('Kamera hazırlanıyor…');
        kameraAc();
      }
      kaydet().catch(() => {});
      esitlePlanla(0);
    };
    $('#rs-bitir').onclick = async () => {
      const o = C.ozet(taslak);
      if (!window.confirm(`"${taslak.bolum.ad}" · ${sayacMetni(o)}. Bölüm bitirilip kaydedilsin mi?`)) return;
      kamerayiKapat();
      esZaman.durdur();
      const dugme = $('#rs-bitir');
      dugme.disabled = true;
      taslak.bolum.durum = 'bitti';
      try { await kaydet(); } catch {
        dugme.disabled = false;
        return;
      }
      const r = navigator.onLine ? await esitle(taslak, kaydet) : { hata: true };
      if (!canli()) return;
      if (!r.hata && !C.ozet(taslak).bekleyen && taslak.bolum.gonderilen_durum === 'bitti') {
        if (!yerelKontroller(taslak).length) await depo().sil(taslak.anahtar).catch(() => {});
        await bekleyenSayisiniYaz();
        toast('Bölüm kaydedildi');
        location.hash = '#/raf-sayim-sonuc?id=' + taslak.sayim_id;
        return;
      }
      toast(taslak.kapali ? 'Sayım kapanmış; okumalar gönderilemedi' : 'Raf kapanışı için sunucu onayı bekleniyor');
      location.hash = '#/raf-sayim';
    };
  }

  // ---------- Ekran 3: sonuç listesi ----------
  function farkRozeti(s) {
    if (s.fark == null) return '';
    if (s.fark === 0) return '<span class="rozet yesil">Eşit</span>';
    return s.fark < 0 ? `<span class="rozet kirmizi">${s.fark}</span>` : `<span class="rozet sari">+${s.fark}</span>`;
  }
  function urunSatiri(s, kor) {
    const ek = [
      s.sayilan == null ? `Sistem ${s.sistem_stok} · hiç okunmadı` : kor ? `Sayılan ${s.sayilan}` : `Sayılan ${s.sayilan} · Sistem ${s.sistem_stok}`,
      s.seri_yok_adet ? `${s.seri_yok_adet} seri numarasız` : null,
      s.duzeltme ? 'elle düzeltildi' : null,
      s.yeniden_sayim ? 'yeniden sayım gerekli' : null
    ].filter(Boolean).join(' · ');
    const skt = SKT_ROZET[s.skt_durumu];
    return `<button type="button" class="satir" data-urun="${s.id}"><div class="ad">${esc(s.ad)}<small>${ek}</small></div>${s.yeniden_sayim ? '<span class="rozet sari">Yeniden sayım</span>' : ''}${skt ? `<span class="rozet ${skt[0]}">${cevir(skt[1])}</span>` : ''}${kor ? `<span class="rozet">${s.sayilan}</span>` : farkRozeti(s)}</button>`;
  }
  function yokSatiri(g) {
    const neden = C.KONTROL_NEDENLERI[g.neden] || C.SAYAC_DURUMLARI.kontrol.ad;
    return `<button type="button" class="satir" data-kod="${esc(g.kod)}"><div class="ad">${g.katalog_adi ? esc(g.katalog_adi) : 'Kod ' + esc(g.kod)}<small>${neden} · ${g.seri_yok_adet ? g.seri_yok_adet + ' seri numarasız · ' : ''}${esc(g.kod)}</small></div><span class="rozet kirmizi">${g.adet} kutu</span></button>`;
  }

  async function sonucEkrani(params) {
    kamerayiKapat();
    const id = Number(params.get('id'));
    if (!Number.isSafeInteger(id) || id <= 0) {
      location.hash = '#/raf-sayim';
      return;
    }
    let durum = params.get('durum') || 'tumu';
    let q = '';
    let veri = null;
    let satirlar = [];
    const kontroller = (await taslaklar()).filter((t) => t.sayim_id === id).flatMap((t) =>
      yerelKontroller(t).map((o) => ({ raf: t.bolum.ad, gtin: o.gtin, neden: C.KONTROL_NEDENLERI[o.sonuc?.durum] })));
    cerceve('Sayım sonucu', 'tara', '<div id="rs-sonuc"><div class="bos-kart">Yükleniyor…</div></div>', { geri: true });
    const kutu = $('#rs-sonuc');

    async function yukle(ekle = false) {
      const offset = ekle ? satirlar.length : 0;
      try {
        const r = await get(`/api/raf-sayim/${id}/sonuc?` + new URLSearchParams({ durum, q, limit: '100', offset: String(offset) }));
        if (!kutu.isConnected) return;
        veri = r;
        satirlar = ekle ? satirlar.concat(r.satirlar) : r.satirlar;
        ciz();
      } catch (e) {
        if (kutu.isConnected) kutu.innerHTML = hataKutusu(e.cevrimdisi ? new Error('Sonuç listesi için bağlantı gerekir.') : e);
      }
    }

    function ciz() {
      const { sayim, ozet, kor } = veri;
      const sayaclar = C.sunucuSayaclari(veri);
      const acik = sayim.durum === 'acik';
      const sekmeler = kor
        ? [['tumu', 'Sayılan', ozet.sayilan_urun], ['sistemde_yok', 'Sistemde yok', ozet.sistemde_yok]]
        : [['tumu', 'Sayılan', ozet.sayilan_urun], ['eksik', 'Eksik', ozet.eksik], ['fazla', 'Fazla', ozet.fazla], ['esit', 'Eşit', ozet.esit],
            ['sistemde_yok', 'Sistemde yok', ozet.sistemde_yok], ...(acik ? [['sayilmayan', 'Sayılmayan', ozet.sayilmayan]] : [])];
      const acikBolum = veri.bolumler.filter((b) => b.durum !== 'bitti' && b.durum !== 'iptal').length;
      const engeller = Array.isArray(veri.engeller) ? veri.engeller : [];
      kutu.innerHTML = `
        <div class="rs-ust"><div><b>Sayım #${sayim.id}</b><small>${esc(sayim.aciklama || '')}${sayim.durum === 'tamamlandi' ? ` · Onaylandı${sayim.onaylayan_adi ? ': ' + esc(sayim.onaylayan_adi) : ''} · ${tarihKisa(sayim.onay_zamani)}` : sayim.durum === 'iptal' ? ' · İptal' : ''}</small></div></div>
        <div class="${kor ? '' : 'kart-ikili'}">
          <div class="kart"><h2>Onaylı kutu</h2><div class="tutar" id="rs-toplam-kutu">${sayaclar.onayli ?? '—'}</div>
            <div class="fark">${sayacMetni({ ...sayaclar, kontrol: (sayaclar.kontrol ?? 0) + kontroller.length }, ['bekleyen', 'tekrar', 'kontrol'])}</div></div>
          ${kor ? '' : `<div class="kart"><h2>Net fark (alış)</h2><div class="tutar">${tl(ozet.fark_degeri)}</div><div class="fark">${ozet.eksik_adet} eksik · ${ozet.fazla_adet} fazla kutu</div></div>`}
        </div>
        ${kontroller.length ? `<div class="kart"><h2>${cevir('Kontrol kayıtları')}</h2><ul>${kontroller.map(({ raf, gtin, neden }) =>
          `<li>${esc(raf)}${gtin ? ` · GTIN ${esc(gtin)}` : ''} · ${esc(cevir(neden))}</li>`).join('')}</ul></div>` : ''}
        <div class="cipler" role="tablist" aria-label="Sonuç türü">${sekmeler.map(([k, ad, n]) => `<button type="button" role="tab" class="hap ${k === durum ? 'secili' : ''}" aria-selected="${k === durum}" data-sekme="${k}">${ad} <b>${n}</b></button>`).join('')}</div>
        <input class="alan" id="rs-ara" type="search" placeholder="Ürün adı veya barkod" aria-label="Sonuçlarda ara" value="${esc(q)}" autocomplete="off" />
        <div class="kart liste-kart rs-liste" id="rs-liste">${satirlar.length
          ? satirlar.map((s) => (durum === 'sistemde_yok' ? yokSatiri(s) : urunSatiri(s, kor))).join('')
          : '<div class="bos-kart">Bu listede ürün yok</div>'}</div>
        ${satirlar.length < veri.toplam ? `<button type="button" class="hap" id="rs-daha">Daha fazla (${veri.toplam - satirlar.length})</button>` : ''}
        ${acik && !kor ? `<div class="kart rs-onay"><p>${acikBolum ? `<b>${acikBolum} bölüm hâlâ teslim edilmedi.</b> ` : ''}Onaylayınca yalnız sayılan ürünlerin stoğu düzeltilir; her fark "sayım farkı" hareketi olarak kaydedilir. Sayılmayan ürünlere dokunulmaz.</p>
            ${engeller.length ? `<ul class="rs-alt">${engeller.map((e) => `<li>${esc(e.mesaj)}</li>`).join('')}</ul>` : ''}
            ${veri.skt_inceleme ? `<p class="rozet sari">${cevir('Stok onayından önce SKT uyarılarını inceleyin.')}</p>` : ''}
            <button type="button" class="hap siyah" id="rs-onayla">Farkları onayla ve stoğu güncelle</button></div>` : ''}
        ${acik && kor ? '<p class="rs-alt">Stok farklarını eczacı onaylar.</p>' : ''}`;

      kutu.querySelectorAll('[data-sekme]').forEach((b) => (b.onclick = () => {
        durum = b.dataset.sekme;
        yukle();
      }));
      let araZaman;
      $('#rs-ara').oninput = (e) => {
        clearTimeout(araZaman);
        araZaman = setTimeout(() => {
          q = e.target.value.trim();
          yukle();
        }, 250);
      };
      const daha = $('#rs-daha');
      if (daha) daha.onclick = () => yukle(true);
      kutu.querySelectorAll('[data-urun]').forEach((b) => (b.onclick = () => urunAyrintisi(Number(b.dataset.urun))));
      kutu.querySelectorAll('[data-kod]').forEach((b) => (b.onclick = () => kodAyrintisi(b.dataset.kod)));
      const onay = $('#rs-onayla');
      if (onay) onay.onclick = async () => {
        const bekleyen = (await taslaklar()).filter((t) => t.sayim_id === id && !t.kapali).reduce((n, t) => n + C.ozet(t).bekleyen, 0);
        const mesaj = `${ozet.sayilan_urun} ürün sayıldı: ${ozet.eksik} eksik, ${ozet.fazla} fazla.${bekleyen ? ` Bu telefonda gönderilmemiş ${bekleyen} okuma var.` : ''} Stoklar sayılan adetlere göre düzeltilecek. Onaylıyor musunuz?`;
        const uyari = veri.skt_inceleme ? cevir(SKT_INCELEME) + ' ' : '';
        if (!window.confirm(uyari + mesaj)) return;
        onay.disabled = true;
        try {
          await post(`/api/sayimlar/${id}/tamamla`, { skt_incelendi: veri.skt_inceleme === true, surum: sayim.surum });
          toast('Sayım onaylandı, stoklar güncellendi');
          yukle();
        } catch (e) {
          toast(e.message);
          onay.disabled = false;
        }
      };
    }

    async function urunAyrintisi(ilacId) {
      let d;
      try {
        d = await get(`/api/raf-sayim/${id}/urun/${ilacId}`);
      } catch (e) {
        return toast(e.message);
      }
      const perde = sayfaAc(`<h2 style="font-family:var(--font-baslik)">${esc(d.urun.ad)}</h2>
        <p class="rs-alt">Sayılan ${d.urun.sayilan ?? 0}${d.urun.sistem_stok != null ? ' · Sistem ' + d.urun.sistem_stok : ''} · ${esc(d.urun.barkod || '')}</p>
        ${d.seriler.length ? `<h3>Okunan kutular (${d.seriler.length})</h3><div class="kart liste-kart rs-seriler">${d.seriler.map((s) => {
          const skt = SKT_ROZET[s.skt_durumu];
          return `<div class="satir"><div class="ad">Seri ${esc(s.seri_no)}<small>Parti ${esc(s.parti_no || '—')} · ${esc(s.bolum_adi || 'Bölümsüz')} · SKT ${esc(tarihKisa(s.skt))}</small></div>${skt ? `<span class="rozet ${skt[0]}">${cevir(skt[1])}</span>` : ''}</div>`;
        }).join('')}</div>` : ''}
        ${d.seri_yok.length ? `<p class="rs-alt">Seri numarasız okuma: ${d.seri_yok.length} (barkod ${esc(d.seri_yok[0].barkod)})</p>` : ''}
        ${d.duzeltmeler.length ? `<h3>Elle düzeltmeler</h3><div class="kart liste-kart">${d.duzeltmeler.map((x) => `<div class="satir"><div class="ad">${x.onceki ?? '—'} → ${x.yeni}<small>${esc(x.gerekce)} · ${esc(x.kullanici_adi || '')}</small></div></div>`).join('')}</div>` : ''}
        ${d.duzeltilebilir ? `<form id="rs-duzelt"><label class="etiket" for="rs-d-adet">Doğru adet</label>
          <input class="alan" id="rs-d-adet" type="number" min="0" max="1000000" inputmode="numeric" required value="${d.urun.sayilan ?? ''}" />
          <label class="etiket" for="rs-d-gerekce" style="margin-top:10px">Gerekçe</label>
          <input class="alan" id="rs-d-gerekce" minlength="3" maxlength="300" required placeholder="ör. Arka rafta 2 kutu daha var" autocomplete="off" />
          <button class="hap siyah" type="submit" style="margin-top:12px">Adedi düzelt</button></form>` : ''}`);
      const form = $('#rs-duzelt', perde);
      if (form) form.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await post(`/api/raf-sayim/${id}/duzeltme`, { ilac_id: ilacId, sayilan: Number($('#rs-d-adet', perde).value), gerekce: $('#rs-d-gerekce', perde).value.trim() });
          perde.remove();
          toast('Adet düzeltildi');
          yukle();
        } catch (err) {
          toast(err.message);
        }
      };
    }

    async function kodAyrintisi(kod) {
      try {
        const d = await get(`/api/raf-sayim/${id}/bilinmeyen/${encodeURIComponent(kod)}`);
        sayfaAc(`<h2 style="font-family:var(--font-baslik)">Kod ${esc(d.kod)}</h2>
          <p class="rs-alt">Bu kod sayımın stok listesinde yok. Ürün kataloğa eklenirse ya da kapsam doğruysa eczacı değerlendirir.</p>
          ${d.seriler.length ? `<div class="kart liste-kart">${d.seriler.map((s) => `<div class="satir"><div class="ad">Seri ${esc(s.seri_no)}<small>Parti ${esc(s.parti_no || '—')} · ${esc(s.bolum_adi || 'Bölümsüz')}</small></div><span class="rozet">SKT ${tarihKisa(s.skt)}</span></div>`).join('')}</div>` : ''}
          ${d.seri_yok.length ? `<p class="rs-alt">Seri numarasız okuma: ${d.seri_yok.length}</p>` : ''}`);
      } catch (e) {
        toast(e.message);
      }
    }

    yukle();
  }

  return { 'raf-sayim': girisEkrani, 'raf-sayim-tara': taraEkrani, 'raf-sayim-sonuc': sonucEkrani };
};
