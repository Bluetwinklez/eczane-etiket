// Eczam Mobil — karekodla raf sayımı ekranları. mobil.js'ten ÖNCE yüklenir ve window.EczamRafSayim(M) ile
// Karekod menüsünü ve mevcut raf seçimi, kamera ve sonuç ekranlarını kaydeder.
// Okumalar önce telefondaki taslağa yazılır (raf-sayim-cekirdek.js), bağlantı varken hemen, yoksa sonra gönderilir.
window.EczamRafSayim = (M) => {
  'use strict';
  const { $, esc, get, post, toast, sayfaAc, cerceve, hataKutusu, oturum, yerelYaz, tl } = M;
  const C = window.EczamRafSayimCekirdek;
  const T = window.EczamRafTarayici;
  const GS1 = window.EczamGS1;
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
  const BOLUM_DURUM = { atanmis: 'Atandı', acik: 'Okunuyor', duraklatildi: 'Duraklatıldı', bitti: 'Bitti', iptal: 'İptal', cevrimdisi_bekleyen: 'Eşleşme bekliyor' };
  const SKT_ROZET = { gecmis: ['kirmizi', 'SKT geçmiş'], yakin: ['sari', 'SKT yakın'], belirsiz: ['kirmizi', 'SKT belirsiz'] };
  const SKT_INCELEME = 'SKT uyarılarını ve kullanılabilir adetleri kontrol ederek stok farklarını onaylayın.';
  const cevir = (metin) => window.EczamDil?.t(metin) || metin;
  const sayacMetni = (o, durumlar = Object.keys(C.SAYAC_DURUMLARI)) =>
    durumlar.map((durum) => `${cevir(C.SAYAC_DURUMLARI[durum].ad)} ${o[durum] ?? '—'}`).join(' · ');
  const taslagiYaz = (t) => {
    const bas = performance.now();
    return C.taslakKaydet(t, depo().yaz, { kalici: depo().kalici !== false }).finally(() => {
      olcum.ekle('yerel_kayit', performance.now() - bas);
    });
  };
  const yerelKontroller = (t) => t.okumalar.filter((o) => o.yerel_kontrol || o.sonuc?.durum === 'skt_belirsiz');
  const olcum = C.olcumOlustur();
  window.EczamRafPerformans = {
    ozet: () => ({ ...olcum.ozet(), kamera: kamera?.olcumler?.() || null }),
    sifirla: () => olcum.sifirla()
  };

  let kamera = null;
  let menuTemizle = () => {};
  let rafEtiketleriAcik = true;
  let ozetAnahtari = null;
  let aktif = null; // { taslak, guncelle, esitlePlanla, cevreTemizle, onlineOldu, offlineOldu }
  const kamerayiKapat = () => {
    if (kamera) kamera.dur();
    kamera = null;
  };
  const aktifTemizle = () => {
    kamerayiKapat();
    if (typeof document !== 'undefined' && document.body?.classList) document.body.classList.remove('kamera-tam-ekran');
    if (aktif?.cevreTemizle) aktif.cevreTemizle();
    aktif = null;
  };
  M.ekranTemizle.push(aktifTemizle);
  M.ekranTemizle.push(() => menuTemizle());
  window.addEventListener('online', () => {
    if (aktif?.onlineOldu) aktif.onlineOldu();
    for (const plan of arkaPlan.values()) {
      plan.sifirla();
      plan.planla(0);
    }
    bekleyenleriPlanla();
  });
  function bekleyenleriPlanla() {
    return taslaklar().then((liste) => {
      const [ekran, sorgu] = location.hash.split('?');
      const acikAnahtar = ekran === '#/raf-sayim-tara' ? new URLSearchParams(sorgu).get('t') : null;
      for (const t of liste) if (t.anahtar !== acikAnahtar && t.anahtar !== ozetAnahtari) arkaPlaniBaslat(t);
    }).catch(() => {});
  }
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
      const bas = performance.now();
      const yanit = await post(`/api/raf-sayim/${taslak.sayim_id}/${yol}`, govde);
      olcum.ekle('sunucu_' + yol, performance.now() - bas);
      sunucuYaniti = true;
      return yanit;
    };
    const is = (async () => {
      if (M.bagliKurulumMu?.() && !await M.sunucuErisiminiDogrula()) {
        throw Object.assign(new Error('Kayıtlı bilgisayara ulaşılamadı.'), { cevrimdisi: true });
      }
      return C.esitle(taslak, {
        kapsam: () => aktifKapsam(taslak.sayim_id, taslak.bolum?.istemci_id),
        gonder: (govde) => istek('okumalar', govde),
        kapat: (govde) => istek('bolum-kapat', govde),
        kaydet
      });
    })().then((gonderilen) => ({ gonderilen, sunucuYaniti }), (hata) => ({ hata, sunucuYaniti }))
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

  // Ürün adı: önce telefondaki katalog (çevrimdışı da çalışır), sonra sunucu yanıtı.
  // Aynı GTIN için eşzamanlı istekler birleştirilir; önbellek boyutu belleği korumak için sınırlıdır.
  const AD_ONBELLEK_SINIRI = 2000;
  const adlar = new Map();
  const adIstekleri = new Map();
  const etiketOnbellek = new Map();
  const etiketIstekleri = new Map();
  M.oturumTemizle?.push(() => {
    aktifTemizle();
    menuTemizle();
    for (const anahtar of arkaPlan.keys()) arkaPlaniDurdur(anahtar);
    adlar.clear();
    adIstekleri.clear();
    etiketOnbellek.clear();
    etiketIstekleri.clear();
    yerelYaz('eczanem:raf-bekleyen', 0);
  });
  window.EczamRafSayimOturum = {
    bekleyenleriPlanla,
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
        if (!r.hata && !o.bekleyen && t.bolum.gonderilen_durum === 'bitti' && !t.bolum.kontrol_dogrula && !yerelKontroller(t).length) {
          await depo().sil(t.anahtar).catch(() => {});
        }
        kalan += o.bekleyen;
      }
      await bekleyenSayisiniYaz().catch(() => {});
      return { kalan };
    }
  };
  async function yereldeAdBul(gtin) {
    if (!gtin) return null;
    if (adlar.has(gtin)) return adlar.get(gtin);
    if (adIstekleri.has(gtin)) return adIstekleri.get(gtin);
    const bas = performance.now();
    const istek = (async () => {
      let ad = null;
      try {
        const r = await window.EczamKatalog.ara(sahip(), { q: gtin, limit: 10 });
        const u = (r.satirlar || []).find((x) => window.EczamGS1.gtinAnahtar(x.barkod) === gtin);
        ad = u ? u.ad : null;
      } catch { /* Katalog henüz inmemiş olabilir. */ }
      if (adlar.size >= AD_ONBELLEK_SINIRI) {
        const ilk = adlar.keys().next().value;
        adlar.delete(ilk);
      }
      adlar.set(gtin, ad);
      olcum.ekle('urun_sorgu', performance.now() - bas);
      return ad;
    })().finally(() => { adIstekleri.delete(gtin); });
    adIstekleri.set(gtin, istek);
    return istek;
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
        : `<a class="hap secili" href="#/raf-sayim-tara?t=${encodeURIComponent(t.anahtar)}&gorunum=eski">Devam et</a>`;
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
        const rafAd = $('#rs-bolum').value.trim();
        const cakisan = bolumler.find((b) => ['atanmis', 'acik', 'duraklatildi'].includes(b.durum)
          && rafAdiKarsilastir(b.ad) === rafAdiKarsilastir(rafAd)
          && ((b.kullanici_id != null && b.kullanici_id !== oturum.kullanici?.id)
            || (b.cihaz_id && b.cihaz_id !== M.yerel(KM_CIHAZ, null))));
        if (cakisan) {
          const kisi = cakisan.kullanici_adi || cakisan.atanan_adi || cevir('Başka bir çalışan');
          toast(`! "${cakisan.ad}" — ${kisi} ${cevir('bu rafta sayım yapıyor.')}`);
          return;
        }
        const taslak = C.yeniTaslak({
          sahip: sahip(),
          kullaniciId: oturum.kullanici.id,
          subeId: oturum.kullanici.sube_id,
          sayimId: s.id,
          bolumAdi: rafAd
        });
        try {
          taslak.bolum.cihaz_id = cihazKimligi();
          taslak.bolum.cihaz_adi = cihazAdi();
        } catch { /* Eski tarayıcı depolaması cihaz kimliğini saklayamayabilir. */ }
        await taslagiYaz(taslak);
        location.hash = '#/raf-sayim-tara?t=' + encodeURIComponent(taslak.anahtar) + '&gorunum=eski';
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

  // ---------- Karekod menüsü ----------
  const KM_AYAR = 'eczam:karekod-tarama';
  const EK_AYARLAR = {
    taramaGecmisi: 'Raf tarama geçmişi', sonOn: 'Son okutulan 10 kutu', yanlisRaf: 'Yanlış raf uyarısı',
    eksikRaf: 'Raf bazlı eksik ürün listesi', sktRaf: 'Raf bazlı SKT raporu', kalanRaf: 'Kalan raf sayısı',
    rafYuzde: 'Tamamlanan raf yüzdesi', kalanSure: 'Tahmini kalan süre', calisan: 'Çalışan bazlı ilerleme',
    gunluk: 'Günlük sayım raporu', excel: 'Excel çıktısı', pdf: 'PDF çıktısı', kurtarma: 'Yarım kalan sayımı kurtarma',
    otomatikTaslak: 'Otomatik ek taslak kaydı', analiz: 'Uyarlanır kamera analizi',
    geriBildirim: 'Ses ve titreşim özelleştirme', solEl: 'Sol elle kullanım', yuksekKontrast: 'Yüksek kontrastlı kamera',
    saglik: 'Bağlantı ve cihaz sağlığı', manuelKontrol: 'Okunamayan kutular için kontrol listesi',
    stok: 'Sayım öncesi ve sonrası stok', hizliSayim: 'Hızlı yeniden sayım'
  };
  const KM_CIHAZ = 'eczam:raf-cihazi';
  function cihazKimligi() {
    const cihaz = M.yerel(KM_CIHAZ, null) || C.yeniKimlik();
    yerelYaz(KM_CIHAZ, cihaz);
    if (M.yerel(KM_CIHAZ, null) !== cihaz) throw new Error('Telefon kimliği kaydedilemedi.');
    return cihaz;
  }
  function cihazAdi() {
    const ua = String(navigator.userAgent || '');
    if (/iPhone/i.test(ua)) return 'iPhone';
    if (/iPad/i.test(ua)) return 'iPad';
    if (/Android/i.test(ua)) return 'Android';
    return 'Telefon';
  }
  const kmMetin = (m) => esc(cevir(m));
  const kmIkon = (ad) => M.svg?.(ad) || '';
  const kmYol = (ekran, secim = '') => '#/tara?ekran=' + ekran + (secim ? '&raf=' + encodeURIComponent(secim) : '');
  const rafKimligi = (r) => r.sayim_id + ':' + (r.istemci_id ?? r.bolum.istemci_id);
  const taslakYolu = (t) => '#/raf-sayim-tara?t=' + encodeURIComponent(t.anahtar);
  const rafOzetYolu = (t) => kmYol('ozet', rafKimligi(t));
  const rafAdiKarsilastir = (ad) => ad.trim().normalize('NFC').toLocaleLowerCase('tr-TR');
  const kmRafTarihi = (zaman) => new Date(zaman).toLocaleString(YEREL, { dateStyle: 'short', timeStyle: 'short' });
  const kmDugme = (yol, ad, ikon, sinif = '') => `<a href="${esc(yol)}" class="km-dugme ${sinif}">${kmIkon(ikon)}<span>${kmMetin(ad)}</span></a>`;
  const kmSatir = (yol, ad, alt, ikon, sinif = '') => `<a href="${esc(yol)}" class="km-satir">
    <span class="km-simge ${sinif}">${kmIkon(ikon)}</span><span><strong>${kmMetin(ad)}</strong>${alt ? `<small>${esc(alt)}</small>` : ''}</span>${kmIkon('ileri')}</a>`;
  const KM_KUTU = `<svg class="km-kutu" viewBox="0 0 130 130" aria-hidden="true">
    <defs><linearGradient id="km-kutu-on" x2="1" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#dde7fa"/></linearGradient>
      <linearGradient id="km-kutu-yan" x2="0" y2="1"><stop stop-color="#dbe4f4"/><stop offset="1" stop-color="#9eb4d3"/></linearGradient></defs>
    <g transform="rotate(-10 65 65)"><path d="M12 44 43 28l28 7v55l-31 16-28-9Z" fill="#0caaa0"/>
      <path d="M12 44 43 28l28 7-31 17Z" fill="#8de3e2"/>
      <path d="m59 23 34-12 22 10v62L81 95l-22-10Z" fill="#b6b8f4"/><path d="m59 23 34-12 22 10-34 13Z" fill="#fff"/>
      <path d="m29 49 57-18 24 10v62l-57 17-24-10Z" fill="url(#km-kutu-yan)"/>
      <path d="m29 49 57-18 24 10-57 17Z" fill="#fff"/><path d="m53 58 57-17v62l-57 17Z" fill="url(#km-kutu-on)"/>
      <path d="m29 94 24 10v8l-24-10Z" fill="#007c80"/><path d="m53 104 57-17v8l-57 17Z" fill="#16a99e"/>
      <path d="m36 63 10 4m-10 1 10 4m-10 1 7 3" stroke="#687e9e" stroke-width="2" fill="none" stroke-linecap="round"/>
      <g transform="matrix(2.4 -.72 0 2.4 65 66)" fill="#152336">
        <path d="M0 0h1v13h12v1H0zM2 0h1v1H2zm2 0h1v1H4zm2 0h1v1H6zm2 0h1v1H8zm2 0h1v1h-1zm2 0h1v1h-1zM12 2h1v1h-1zm0 2h1v1h-1zm0 2h1v1h-1zm0 2h1v1h-1zm0 2h1v1h-1zm0 2h1v1h-1z"/>
        <path d="M2 2h3v2H4v2H2zm4 0h2v1h3v2H7V4H6zM5 5h2v2H5zm4 1h2v3H9zM2 8h2v3H2zm3 0h3v2H7v2H5zm4 2h2v2H9zM2 12h2v1H2z"/>
      </g></g>
    <path d="M17 35V23a4 4 0 0 1 4-4h12m64 0h12a4 4 0 0 1 4 4v12m0 57v12a4 4 0 0 1-4 4H97m-64 0H21a4 4 0 0 1-4-4V92" stroke="#fff" stroke-width="3" stroke-linecap="round" fill="none"/>
  </svg>`;

  function menuRaflari(yerelTaslaklar, sunucuRaflari, bilgi) {
    const raflar = new Map(sunucuRaflari.map((r) => [rafKimligi(r), { ...r, sonKayit: Date.parse(r.guncelleme?.replace(' ', 'T') + 'Z') }]));
    for (const t of yerelTaslaklar) {
      const anahtar = rafKimligi(t);
      const sunucu = raflar.get(anahtar);
      const sayac = C.ozet(t);
      const sunucuBolumu = bilgi?.sayim?.id === t.sayim_id && bilgi.bolumler?.find((r) => r.istemci_id === t.bolum.istemci_id);
      const sayimKapali = t.kapali || sunucuBolumu?.durum === 'iptal' || (bilgi && bilgi.sayim?.id !== t.sayim_id);
      const durum = sunucu?.durum === 'bitti' || t.bolum.gonderilen_durum === 'bitti' ? 'bitti'
        : sayimKapali ? 'kapali' : t.bolum.durum === 'bitti' ? 'teslim_bekliyor' : t.bolum.durum;
      raflar.set(anahtar, {
        ...sunucu, ...sayac, taslak: t, sayim_id: t.sayim_id, istemci_id: t.bolum.istemci_id, ad: t.bolum.ad,
        raf_etiketi_id: sunucuBolumu?.raf_etiketi_id ?? sunucu?.raf_etiketi_id ?? t.bolum.raf_etiketi_id,
        durum, sonKayit: t.guncelleme
      });
    }
    return [...raflar.values()].sort((a, b) => (b.sonKayit || 0) - (a.sonKayit || 0));
  }

  const rafDevamEdebilir = (r) => r.taslak && ['acik', 'duraklatildi'].includes(r.durum);
  const rafDurumu = (r) => ({
    bitti: 'Tamamlandı', kapali: 'Sayım kapanmış', teslim_bekliyor: 'Gönderim bekliyor', acik: r.taslak ? 'Yarım kalan taslak' : 'Açık'
  })[r.durum] || BOLUM_DURUM[r.durum] || 'Açık';
  const rozetMetni = (s) => cevir('N onaylı · M bekliyor').replace('N', s.onayli ?? '—').replace('M', s.bekleyen ?? (s.durum === 'bitti' ? 0 : '—'));

  async function menuEkrani(params = new URLSearchParams()) {
    const ekran = params.get('ekran') || 'menu';
    const basliklar = { menu: 'Karekod', raflar: 'Raflarım', yeni: 'Yeni raf', baslat: 'Yeni sayım başlat', katil: 'Açık sayıma katıl',
      ozet: 'Raf özeti', gecmis: 'Sayım geçmişi', skt: 'Yaklaşan SKT listesi', kontroller: 'Kontrol bekleyen ürünler', ayarlar: 'Tarama ayarları',
      gunluk: 'Günlük sayım raporu', ilerleme: 'Sayım ilerlemesi', kurtarma: 'Yarım kalan sayımı kurtarma' };
    const baslik = basliklar[ekran] || basliklar.menu;
    cerceve(baslik, 'tara', `<div class="km-baslik">
      ${ekran === 'menu' ? '' : `<a href="#/tara" class="km-yuvarlak" aria-label="${kmMetin('Geri')}">${kmIkon('geri')}</a>`}
      <h1>${kmMetin(baslik)}</h1><button id="km-yardim" class="km-yuvarlak" type="button" aria-label="${kmMetin('Yardım')}">${kmIkon('yardim')}</button>
    </div><div id="km-icerik"><p class="km-kart" role="status">${kmMetin('Yükleniyor…')}</p></div>`, { karekod: true });
    const kutu = $('#km-icerik');
    const ag = $('#km-baglanti');
    const ek = rafEkleri();
    if (ag) ag.hidden = !ek('saglik');
    const oturumKapsami = sahip();
    let kapandi = false;
    let yoklamaSirasi = 0;
    const canli = () => !kapandi && kutu.isConnected && sahip() === oturumKapsami;
    const baglantiYaz = (metin, bagli = false) => {
      if (!canli() || !ag || !ek('saglik')) return;
      ag.innerHTML = `<span class="${bagli ? 'km-bagli' : 'km-bekliyor'}">${kmIkon(bagli ? 'bulut' : 'uyari')}${kmMetin(metin)}</span>`;
    };
    const baglantiKontrol = async () => {
      const sira = ++yoklamaSirasi;
      const bagli = navigator.onLine && await M.sunucuErisiminiDogrula();
      if (sira !== yoklamaSirasi) return;
      baglantiYaz(bagli ? 'Bağlı' : navigator.onLine ? 'Sunucuya ulaşılamıyor' : 'Çevrimdışı', bagli);
    };
    baglantiYaz('Bağlantı kontrol ediliyor');
    const yoklama = M.gorunurYoklama({ canli, bekle: () => 15000, calis: async () => {
      await baglantiKontrol();
      yoklama.planla();
    } });
    window.addEventListener('online', baglantiKontrol);
    window.addEventListener('offline', baglantiKontrol);
    menuTemizle = () => {
      kapandi = true;
      yoklama.durdur();
      window.removeEventListener('online', baglantiKontrol);
      window.removeEventListener('offline', baglantiKontrol);
    };
    const agSonucu = baglantiKontrol();
    yoklama.planla();
    $('#km-yardim').onclick = () => sayfaAc(`<h2>${kmMetin('Karekod yardımı')}</h2>
      <p>${kmMetin('Sayım için bir raf açın veya kaydedilen taslağa dönün. Ürün sorgusu ve Notlar’a aktarma ayrı işlemlerdir.')}</p>`);

    if (ekran === 'ayarlar') return menuAyarlari(kutu);
    const [bilgi, sunucuRaflari, yerelTaslaklar] = await Promise.all([
      get('/api/raf-sayim/acik').catch(() => null), get('/api/raf-sayim/raflarim').catch(() => []), taslaklar(), agSonucu
    ]);
    if (!canli()) return;
    if (bilgi) rafEtiketleriAcik = bilgi.raf_etiketi_acik !== false;
    const raflar = menuRaflari(yerelTaslaklar, sunucuRaflari, bilgi);
    const acikSayim = bilgi?.sayim;
    const yetkili = bilgi?.yetki?.baslatabilir ?? ['admin', 'eczaci'].includes(oturum.kullanici?.rol);
    const devam = raflar.find((r) => rafDevamEdebilir(r) && (!bilgi || acikSayim?.id === r.sayim_id));
    const biten = raflar.find((r) => r.durum === 'bitti');
    const raf = devam || (!acikSayim ? biten : null);
    const acikRaflar = raflar.filter((r) => r.durum !== 'bitti' && r.durum !== 'kapali' && (r.sayim_durumu ?? 'acik') === 'acik' &&
      (!bilgi || acikSayim?.id === r.sayim_id));
    const sayimEylemi = yetkili ? 'Yeni sayım başlat' : 'Açık sayıma katıl';
    const sayimYolu = kmYol(yetkili ? 'baslat' : 'katil');
    const ilerlemeAcik = ['kalanRaf', 'rafYuzde', 'kalanSure'].some(ek) || (yetkili && ek('calisan'));

    if (ekran === 'menu') {
      const birincil = devam
        ? kmDugme(taslakYolu(devam.taslak), 'Taramaya devam et', 'tara', 'km-birincil')
        : kmDugme(acikSayim ? kmYol(yetkili ? 'yeni' : 'katil') : sayimYolu, acikSayim && yetkili ? 'Yeni raf' : sayimEylemi, 'ok', 'km-birincil');
      const rafAdedi = cevir('N açık raf · M tamamlandı').replace('N', acikRaflar.length).replace('M', raflar.filter((r) => r.durum === 'bitti').length);
      kutu.innerHTML = `<section class="km-hero">${KM_KUTU}<div class="km-hero-metin">
        <p class="km-ust-etiket"><span aria-hidden="true">●</span> ${kmMetin(devam || acikSayim ? 'DEVAM EDEN SAYIM' : biten ? 'RAF TAMAMLANDI' : 'RAF SAYIMI')}</p>
        <h2>${esc(raf?.ad || acikSayim?.aciklama || cevir(bilgi ? 'Açık sayım yok' : 'Sayım bilgisi alınamadı'))}</h2>
        <p>${raf ? esc(rozetMetni(raf)) : kmMetin(acikSayim ? 'Taramak için bir raf seçin.' : yetkili ? 'Kutuları raflara göre sayın.' : 'Sayımı eczacı başlatır.')}</p>
        </div>${birincil}</section>
        <div class="km-ikili">${kmDugme(kmYol('yeni'), 'Yeni raf', 'arti')}${kmDugme(raf ? kmYol('ozet', rafKimligi(raf)) : kmYol('raflar'), 'Raf özeti', 'grafik')}</div>
        <h2 class="km-diger">${kmMetin('Diğer işlemler')}</h2>
        <div class="km-grup">
          ${kmSatir('#/tara-islem?mod=sorgu', 'Ürün sorgula', cevir('Stok, parti ve son kullanma tarihi'), 'ara')}
          ${kmSatir('#/tara-islem?mod=notlar', 'Notlar’a aktar', cevir('Kodları sayım dışında topla'), 'not', 'km-mor')}
          ${kmSatir(kmYol('raflar'), 'Raflarım', bilgi || raflar.length ? rafAdedi : '', 'liste', 'km-yesil')}
        </div><details class="km-grup km-ekislemler"><summary>${kmMetin('Daha fazla işlem')}</summary>
          ${kmSatir(kmYol('gecmis'), 'Sayım geçmişi', '', 'liste')}
          ${kmSatir(kmYol('skt'), 'Yaklaşan SKT listesi', '', 'kutu', 'km-sari')}
          ${kmSatir(kmYol('kontroller'), 'Kontrol bekleyen ürünler', '', 'uyari', 'km-sari')}
          ${yetkili && acikSayim && (ek('stok') || ek('hizliSayim')) ?
            kmSatir('#/raf-sayim-sonuc?id=' + acikSayim.id, 'Sayım sonuçları', '', 'grafik') : ''}
          ${acikSayim && ilerlemeAcik ? kmSatir(kmYol('ilerleme'), 'Sayım ilerlemesi', '', 'grafik') : ''}
          ${yetkili && ek('gunluk') ? kmSatir(kmYol('gunluk'), EK_AYARLAR.gunluk, '', 'liste') : ''}
          ${ek('kurtarma') && (devam || acikRaflar.some((r) => r.durum === 'teslim_bekliyor')) ?
            kmSatir(kmYol('kurtarma'), EK_AYARLAR.kurtarma, '', 'raf') : ''}
          ${kmSatir(kmYol('ayarlar'), 'Tarama ayarları', '', 'tara', 'km-mor')}
        </details>`;
      return;
    }

    if (ekran === 'gunluk' || ekran === 'ilerleme' || ekran === 'kurtarma') {
      if (ekran === 'gunluk' && yetkili && ek('gunluk')) gunlukRaporuAc(kutu, canli, ek);
      else if (ekran === 'ilerleme' && acikSayim && ilerlemeAcik) await ilerlemeGoster(kutu, canli, acikSayim.id, ek, yetkili);
      else if (ekran === 'kurtarma' && ek('kurtarma')) {
        const kurtarilacak = acikRaflar.filter((r) => rafDevamEdebilir(r) || r.durum === 'teslim_bekliyor');
        kutu.innerHTML = kurtarilacak.map((r) => kmSatir(
          r.durum === 'teslim_bekliyor' ? kmYol('ozet', rafKimligi(r)) : taslakYolu(r.taslak),
          r.ad, [rozetMetni(r), rafZaman(r.sonKayit)].join(' · '), 'raf'
        )).join('') || `<p class="km-kart">${kmMetin('Kurtarılacak taslak yok.')}</p>`;
      } else kutu.innerHTML = `<p class="km-kart">${kmMetin('Bu görünüm kullanılamıyor.')}</p>`;
      return;
    }

    if (ekran === 'raflar') {
      kutu.innerHTML = `<div class="km-grup">${raflar.length ? raflar.map((r) => kmSatir(kmYol('ozet', rafKimligi(r)) + '&geri=raflar', r.ad,
        [cevir(rafDurumu(r)), rozetMetni(r), r.taslak && yerelTaslaklar.length > 1 ? cevir('Son kayıt') + ' ' + kmRafTarihi(r.sonKayit) : ''].filter(Boolean).join(' · '),
        r.durum === 'bitti' ? 'liste' : 'raf', r.durum === 'bitti' ? 'km-yesil' : '')).join('') : `<p class="km-kart">${kmMetin('Henüz kayıtlı raf yok.')}</p>`}</div>
        ${kmDugme(kmYol('yeni'), 'Yeni raf', 'arti', 'km-ayri')}`;
      return;
    }

    if (ekran === 'ozet') {
      const secilen = raflar.find((r) => rafKimligi(r) === params.get('raf'));
      if (!secilen) {
        kutu.innerHTML = `<p class="km-kart">${kmMetin('Raf bulunamadı.')}</p>${kmDugme(kmYol('raflar'), 'Raflarım', 'liste')}`;
        return;
      }
      menuTemizle();
      return rafOzetiEkrani(secilen, params, acikSayim?.id === secilen.sayim_id);
    }

    if (ekran === 'gecmis' || ekran === 'skt' || ekran === 'kontroller') {
      await menuListesi(kutu, ekran, acikSayim, raflar, canli);
      return;
    }

    if (ekran === 'baslat' && yetkili && bilgi && !acikSayim) {
      kutu.innerHTML = `<form id="km-baslat" class="km-kart"><label for="km-aciklama">${kmMetin('Açıklama')}</label>
        <input id="km-aciklama" class="alan" maxlength="200" autocomplete="off" />
        <button class="km-dugme" type="submit">${kmMetin('Yeni sayım başlat')}</button></form>`;
      $('#km-baslat').onsubmit = async (e) => {
        e.preventDefault();
        const dugme = e.submitter;
        if (dugme) dugme.disabled = true;
        try {
          await post('/api/sayimlar', { tur: 'karekod', aciklama: $('#km-aciklama').value.trim() || 'Raf sayımı' });
          if (canli()) location.hash = kmYol('yeni');
        } catch (err) {
          if (canli()) toast(err.message);
        } finally {
          if (dugme) dugme.disabled = false;
        }
      };
      return;
    }

    if (!acikSayim) {
      kutu.innerHTML = `<p class="km-kart">${kmMetin(!bilgi ? 'Sayım bilgisi alınamadı' : yetkili ? 'Açık sayım yok' : 'Sayımı eczacı başlatır.')}
        </p>${yetkili && bilgi ? kmDugme(sayimYolu, sayimEylemi, 'arti') : '<button type="button" id="km-yenile" class="km-dugme">' + kmMetin('Yeniden dene') + '</button>'}`;
      const yenile = $('#km-yenile');
      if (yenile) yenile.onclick = () => { menuTemizle(); menuEkrani(params); };
      return;
    }

    if (ekran === 'katil') {
      kutu.innerHTML = `<div class="km-kart"><h2>${esc(acikSayim.aciklama || cevir('Raf sayımı'))}</h2>
        <button type="button" id="km-katil" class="km-dugme">${kmMetin('Açık sayıma katıl')}</button>
        ${kmDugme(kmYol('raflar'), 'Raflarım', 'liste')}</div>`;
      $('#km-katil').onclick = async (e) => {
        const dugme = e.currentTarget;
        dugme.disabled = true;
        try {
          await post(`/api/raf-sayim/${acikSayim.id}/cihaz-katil`, { cihaz_id: cihazKimligi(), cihaz_adi: cihazAdi() });
          if (canli()) location.hash = kmYol(acikRaflar.length ? 'raflar' : 'yeni');
        } catch (err) {
          if (canli()) toast(cevir(err.message));
        } finally {
          dugme.disabled = false;
        }
      };
      return;
    }
    yeniRafFormu(kutu, acikSayim, params, raflar, sunucuRaflari, bilgi.bolumler, canli, rafEtiketleriAcik);
  }

  async function menuListesi(kutu, ekran, sayim, raflar, canli) {
    const satir = (ad, alt) => `<div class="km-kart km-kayit"><strong>${esc(ad)}</strong><small>${esc(alt)}</small></div>`;
    try {
      if (ekran === 'gecmis') {
        const gecmis = await get('/api/raf-sayim/gecmis');
        if (!canli()) return;
        kutu.innerHTML = `<div class="km-grup">${gecmis.map((s) => kmSatir('#/raf-sayim-sonuc?id=' + s.id,
          s.aciklama || cevir('Sayım') + ' #' + s.id,
          cevir(s.durum === 'tamamlandi' ? 'Tamamlandı' : 'İptal') + ' · ' + tarihKisa(s.bitis || s.baslangic), 'liste')).join('') ||
          `<p class="km-kart">${kmMetin('Henüz sayım geçmişi yok.')}</p>`}</div>`;
        return;
      }
      const id = sayim?.id ?? raflar.find((r) => r.durum === 'bitti')?.sayim_id;
      const veri = id ? await get(`/api/raf-sayim/${id}/menu-listeleri`) : { skt: [], kontroller: [] };
      if (!canli()) return;
      const yerel = ekran === 'kontroller' ? raflar.filter((r) => r.taslak && (!id || r.sayim_id === id)).flatMap((r) =>
        yerelKontroller(r.taslak).filter((o) => o.yerel_kontrol).map((o) => satir(r.ad, cevir(C.KONTROL_NEDENLERI[o.sonuc?.durum] || 'Kontrol')))) : [];
      const kayitlar = ekran === 'skt'
        ? veri.skt.map((s) => satir(s.ad, [s.raf, s.parti_no, tarihKisa(s.skt), s.adet + ' ' + cevir('kutu')].filter(Boolean).join(' · ')))
        : veri.kontroller.map((k) => satir(k.ilac_adi || k.bolum_adi || cevir('Kontrol'), k.aciklama || ''));
      kutu.innerHTML = [...kayitlar, ...yerel].join('') || `<p class="km-kart">${kmMetin('Bu listede ürün yok')}</p>`;
    } catch (err) {
      if (canli()) kutu.innerHTML = hataKutusu(err);
    }
  }

  const taramaAyari = () => M.yerel?.(KM_AYAR, {}) || {};
  const rafEkleri = (ayar = taramaAyari()) => (ad) => M.karekodMenuAcik !== false && C.rafEkOzellikAcik(ayar, ad);
  const belgeBaglantilari = (yol, qs, ek) => [
    ['xlsx', 'excel'], ['pdf', 'pdf']
  ].filter(([, ad]) => ek(ad)).map(([format, ad]) =>
    kmDugme(yol + '?' + new URLSearchParams({ ...qs, format }), EK_AYARLAR[ad], 'gonder')).join('');

  function gunlukRaporuAc(kutu, canli, ek) {
    const yol = '/api/raf-sayim/gunluk-rapor';
    kutu.innerHTML = `<form class="km-kart km-ayar" id="km-gun-form">
      <label for="km-gun">${kmMetin('Rapor günü')}</label>
      <input class="alan" type="date" id="km-gun" required>
      <button class="km-dugme" type="submit">${kmMetin('Raporu göster')}</button>
      </form><div id="km-gun-sonuc" aria-live="polite"></div>`;
    const tarih = $('#km-gun', kutu);
    const sonuc = $('#km-gun-sonuc', kutu);
    let sira = 0;
    const yukle = async (gun) => {
      const istek = ++sira;
      try {
        const v = await get(yol + (gun ? '?' + new URLSearchParams({ gun }) : ''));
        if (!canli() || istek !== sira) return;
        tarih.value = v.gun;
        sonuc.innerHTML = `<div class="km-ikili">${belgeBaglantilari(yol, { gun: v.gun }, ek)}</div>` +
          (v.satirlar.map((s) => `<div class="km-kart km-kayit"><strong>${esc(s.raf)} · #${s.sayim_id}</strong>
            <small>${esc(s.calisan)} · ${kmMetin('Onaylı kutu')} ${s.onayli} · ${kmMetin('Tamamlanan raf')} ${s.tamamlanan}</small></div>`).join('')
          || `<p class="km-kart">${kmMetin('Bu gün için sayım kaydı yok.')}</p>`);
      } catch (e) {
        if (canli() && istek === sira) sonuc.innerHTML = hataKutusu(e);
      }
    };
    $('#km-gun-form', kutu).onsubmit = (e) => { e.preventDefault(); yukle(tarih.value); };
    yukle();
  }

  async function ilerlemeGoster(kutu, canli, id, ek, yetkili) {
    const yenile = async () => {
      try {
        const v = await get(`/api/raf-sayim/${id}/ilerleme`);
        if (!canli()) return;
        const sure = v.kalan_saniye == null ? '—' : `${Math.ceil(v.kalan_saniye / 60)} ${cevir('dakika')}`;
        kutu.innerHTML = `<div class="km-kart"><dl class="ro-bilgi">
          ${ek('kalanRaf') ? rafBilgiSatiri(EK_AYARLAR.kalanRaf, v.kalan_raf) : ''}
          ${ek('rafYuzde') ? rafBilgiSatiri(EK_AYARLAR.rafYuzde, v.tamamlanan_yuzde == null ? '—' : '%' + v.tamamlanan_yuzde) : ''}
          ${ek('kalanSure') ? rafBilgiSatiri(EK_AYARLAR.kalanSure, sure) : ''}</dl></div>
          ${yetkili && ek('calisan') ? `<h2 class="km-diger">${kmMetin(EK_AYARLAR.calisan)}</h2>
            ${v.calisanlar.map((s) => `<div class="km-kart km-kayit"><strong>${esc(s.ad)}</strong>
              <small>${kmMetin('Onaylı kutu')} ${s.onayli} · ${kmMetin('Tamamlanan raf')} ${s.tamamlanan}</small></div>`).join('')
          || `<p class="km-kart">${kmMetin('Henüz ilerleme kaydı yok.')}</p>`}` : ''}`;
      } catch (e) {
        if (canli()) kutu.innerHTML = hataKutusu(e);
      }
    };
    const oncekiTemizle = menuTemizle;
    const yoklama = M.gorunurYoklama({ canli, bekle: () => 15000, calis: async () => {
      await yenile();
      yoklama.planla();
    } });
    menuTemizle = () => { yoklama.durdur(); oncekiTemizle(); };
    await yenile();
    yoklama.planla();
  }

  function menuAyarlari(kutu) {
    const ayar = taramaAyari();
    const mod = ['coklu', 'tekli', 'manuel'].includes(ayar.mod) ? ayar.mod : 'coklu';
    const ek = rafEkleri(ayar);
    const sec = (id, ad, deger, secenekler) => `<label for="${id}">${kmMetin(ad)}</label>
      <select id="${id}" class="alan">${secenekler.map(([v, m]) =>
        `<option value="${v}" ${v === deger ? 'selected' : ''}>${kmMetin(m)}</option>`).join('')}</select>`;
    kutu.innerHTML = `<div class="km-kart km-ayar">
      <label><input id="km-sessiz" type="checkbox" ${ayar.sessiz ? 'checked' : ''}/> ${kmMetin('Sessiz mod')}</label>
      <label><input id="km-ses" type="checkbox" ${ayar.ses !== false ? 'checked' : ''}/> ${kmMetin('Tarama sesi')}</label>
      <label><input id="km-titresim" type="checkbox" ${ayar.titresim !== false ? 'checked' : ''}/> ${kmMetin('Tarama titreşimi')}</label>
      <label for="km-mod">${kmMetin('Varsayılan tarama modu')}</label>
      <select id="km-mod" class="alan">
        <option value="coklu" ${mod === 'coklu' ? 'selected' : ''}>${kmMetin('Çoklu tarama')}</option>
        <option value="tekli" ${mod === 'tekli' ? 'selected' : ''}>${kmMetin('Tekli tarama')}</option>
        <option value="manuel" ${mod === 'manuel' ? 'selected' : ''}>${kmMetin('Manuel tarama')}</option>
      </select>
      ${sec('km-analiz-hizi', 'Kamera analiz hızı', ayar.analizHizi || 'otomatik',
        [['otomatik', 'Otomatik'], ['hizli', 'Hızlı'], ['tasarruf', 'Pil tasarrufu']])}
      ${sec('km-ses-seviye', 'Ses düzeyi', ayar.sesSeviyesi || 'normal',
        [['hafif', 'Hafif'], ['normal', 'Normal'], ['guclu', 'Güçlü']])}
      ${sec('km-titresim-desen', 'Titreşim deseni', ayar.titresimDeseni || 'durum',
        [['durum', 'Duruma göre'], ['kisa', 'Tek kısa titreşim']])}
    </div><details class="km-kart km-ayar" open><summary>${kmMetin('Ek özellikler')}</summary>
      ${Object.entries(EK_AYARLAR).map(([id, ad]) => `<label>
        <input type="checkbox" data-raf-ek="${id}" ${ek(id) ? 'checked' : ''}> ${kmMetin(ad)}</label>`).join('')}
    </details>`;
    const sessiz = $('#km-sessiz');
    const ses = $('#km-ses');
    const titresim = $('#km-titresim');
    const modSec = $('#km-mod');
    const kaydet = () => yerelYaz(KM_AYAR, { ...ayar, sessiz: sessiz.checked, ses: ses.checked, titresim: titresim.checked, mod: modSec.value,
      analizHizi: $('#km-analiz-hizi').value, sesSeviyesi: $('#km-ses-seviye').value, titresimDeseni: $('#km-titresim-desen').value,
      ekstralar: Object.fromEntries([...kutu.querySelectorAll('[data-raf-ek]')].map((b) => [b.dataset.rafEk, b.checked]))
    });
    sessiz.onchange = ses.onchange = titresim.onchange = modSec.onchange = kaydet;
    kutu.querySelectorAll('[data-raf-ek], #km-analiz-hizi, #km-ses-seviye, #km-titresim-desen').forEach((alan) => {
      alan.onchange = kaydet;
    });
  }

  function rafEtiketiGetir(id) {
    const kayit = etiketOnbellek.get(id);
    if (kayit && Date.now() - kayit.zaman < 30000) return Promise.resolve(kayit.veri);
    if (etiketIstekleri.has(id)) return etiketIstekleri.get(id);
    const istek = get('/api/raf-sayim/etiketler/' + encodeURIComponent(id))
      .then((veri) => {
        etiketOnbellek.set(id, { zaman: Date.now(), veri });
        return veri;
      })
      .finally(() => { etiketIstekleri.delete(id); });
    etiketIstekleri.set(id, istek);
    return istek;
  }

  function yeniRafFormu(kutu, sayim, params, raflar, sunucuRaflari, bolumler, canli, etiketAcik) {
    const secilen = raflar.find((r) => r.sayim_id === sayim.id && rafKimligi(r) === params.get('raf'));
    kutu.innerHTML = `<form id="km-yeni" class="km-kart">
      <label for="km-raf-ad">${kmMetin(etiketAcik ? 'Raf adı veya etiket kodu' : 'Raf veya bölüm adı')}</label>
      <input class="alan" id="km-raf-ad" maxlength="80" required autocomplete="off" value="${esc(secilen?.ad || '')}"/>
      ${etiketAcik ? `<button class="km-dugme" id="km-etiket" type="button">${kmIkon('tara')}${kmMetin('Raf etiketini okut')}</button>
        <div id="km-etiket-kamera" class="kamera kapali" hidden></div>` : ''}
      <button class="km-dugme" type="submit">${kmMetin('Rafı aç ve tara')}</button>
      <p id="km-raf-uyari" role="alert" hidden></p>
    </form>`;
    const form = $('#km-yeni');
    const girdi = $('#km-raf-ad');
    const kameraAlani = $('#km-etiket-kamera');
    const etiket = $('#km-etiket');
    const gonder = $('button[type="submit"]', form);
    const uyari = $('#km-raf-uyari');
    const uyariYaz = (mesaj) => { uyari.hidden = !mesaj; uyari.textContent = cevir(mesaj); };
    let durdur = null;
    let etiketOkundu = false;
    let bekliyor = false;
    const kameraKapat = () => { durdur?.(); durdur = null; };
    const oncekiTemizlik = menuTemizle;
    menuTemizle = () => { kameraKapat(); oncekiTemizlik(); };
    if (etiket) etiket.onclick = async () => {
      etiket.disabled = true;
      etiketOkundu = false;
      kameraAlani.hidden = false;
      const dur = await M.kameraBaslat(kameraAlani, async (kod) => {
        if (!canli() || etiketOkundu) return;
        const id = GS1.rafEtiketiCoz(kod);
        const eskiAd = /^raf:\s*(.+)$/i.exec(String(kod).trim())?.[1]?.trim();
        if (!id && (!eskiAd || !rafAdiGecerli(eskiAd) || GS1.karekodMu(eskiAd) || GS1.barkodMu(eskiAd))) {
          uyariYaz('Raf etiketi okunamadı. Raf adını elle girebilirsiniz.');
          return;
        }
        etiketOkundu = true;
        kameraKapat();
        kameraAlani.hidden = true;
        etiket.disabled = false;
        if (id) return rafAc('', id);
        girdi.value = eskiAd;
        uyariYaz('');
        girdi.focus();
      });
      if (!canli() || etiketOkundu) dur?.();
      else durdur = dur;
      if (canli() && !dur) etiket.disabled = false;
    };
    async function rafAc(ad, etiketId) {
      if (bekliyor) return;
      if (!etiketId && (!rafAdiGecerli(ad) || GS1.rafEtiketiMi(ad))) return uyariYaz('Geçerli bir raf adı veya etiket kodu girin.');
      bekliyor = gonder.disabled = true;
      if (etiket) etiket.disabled = true;
      uyariYaz('');
      try {
        if (etiketId) {
          const kayit = await rafEtiketiGetir(etiketId);
          if (!canli()) return;
          ad = girdi.value = kayit.ad;
        }
        const rafBul = (liste) => (etiketId && liste.find((r) => r.durum !== 'iptal' && r.raf_etiketi_id === etiketId)) ||
          liste.find((r) => r.durum !== 'iptal' && (!etiketId || !r.raf_etiketi_id) && rafAdiKarsilastir(r.ad) === rafAdiKarsilastir(ad));
        const taslaklarSon = await taslaklar();
        if (!canli()) return;
        const mevcut = rafBul(menuRaflari(taslaklarSon, sunucuRaflari, { sayim, bolumler }).filter((r) => r.sayim_id === sayim.id));
        const sunucuRaf = rafBul(bolumler);
        const cihaz = cihazKimligi();
        const baskaCalisan = sunucuRaf && ((sunucuRaf.cihaz_id && sunucuRaf.cihaz_id !== cihaz)
          || (sunucuRaf.kullanici_id != null && sunucuRaf.kullanici_id !== oturum.kullanici?.id)
          || (sunucuRaf.atanan_kullanici_id != null && sunucuRaf.atanan_kullanici_id !== oturum.kullanici?.id));
        if (baskaCalisan) {
          const kisi = sunucuRaf.kullanici_adi || sunucuRaf.atanan_adi;
          const detay = [kisi, sunucuRaf.cihaz_adi].filter(Boolean).join(' · ');
          return uyariYaz(detay
            ? `! "${sunucuRaf.ad}" — ${detay} ${cevir('bu rafta sayım yapıyor.')}`
            : 'Bu raf başka bir telefonda açık veya o telefona atanmış.');
        }
        if (mevcut?.taslak) {
          if (etiketId && rafDevamEdebilir(mevcut)) {
            mevcut.taslak.bolum.raf_etiketi_id = etiketId;
            mevcut.taslak.bolum.ad = ad;
            await taslagiYaz(mevcut.taslak);
            if (!canli()) return;
          }
          location.hash = rafDevamEdebilir(mevcut) ? taslakYolu(mevcut.taslak) : kmYol('ozet', rafKimligi(mevcut));
          return;
        }
        if (sunucuRaf && (!mevcut || sunucuRaf.okunan || !['atanmis', 'acik', 'duraklatildi'].includes(sunucuRaf.durum))) {
          if (mevcut) location.hash = kmYol('ozet', rafKimligi(mevcut));
          else uyariYaz('Bu raf sayımda zaten var.');
          return;
        }
        const t = C.yeniTaslak({ sahip: sahip(), sayimId: sayim.id, bolumAdi: etiketId ? ad : (sunucuRaf?.ad || ad), kimlik: sunucuRaf?.istemci_id });
        if (etiketId) t.bolum.raf_etiketi_id = etiketId;
        t.bolum.cihaz_id = cihaz;
        t.bolum.cihaz_adi = cihazAdi();
        t.bolum.raf_ac = true;
        await taslagiYaz(t);
        if (!canli()) return;
        const { hata } = await esitle(t);
        if (['RAF_BASKA_CIHAZ', 'RAF_ZATEN_VAR'].includes(hata?.kod)) await depo().sil(t.anahtar);
        if (!canli()) return;
        if (hata) throw hata;
        location.hash = taslakYolu(t);
      } catch (err) {
        if (canli()) uyariYaz(err.message);
      } finally {
        bekliyor = gonder.disabled = false;
        if (etiket && !durdur) etiket.disabled = false;
      }
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      const ad = girdi.value.trim();
      return rafAc(ad, etiketAcik ? GS1.rafEtiketiCoz(ad) : null);
    };
    const okutulan = params.get('etiket');
    if (etiketAcik && GS1.rafEtiketiKimligiGecerli(okutulan)) rafAc('', okutulan);
  }

  function rafAdiGecerli(ad) {
    return ad.length > 0 && ad.length <= 80 && !ad.includes('://') &&
      !Array.from(ad).some((harf) => harf.charCodeAt(0) < 32 || harf.charCodeAt(0) === 127);
  }

  const RAF_FILTRELERI = {
    tumu: 'Tümü', onayli: 'Onaylanan', bekleyen: 'Bekleyen', tekrar: 'Tekrar', sistemde_yok: 'Sistemde olmayan',
    skt_yakin: 'SKT yaklaşan', skt_gecmis: 'SKT geçmiş', serisiz: 'Serisiz', kontrol: 'Kontrol bekleyen'
  };
  const rafDugme = (id, metin, ikon = '', sinif = '') =>
    `<button id="${id}" type="button" class="ro-dugme ${sinif}">${ikon ? kmIkon(ikon) : ''}<span>${kmMetin(metin)}</span></button>`;
  const rafBilgiSatiri = (etiket, deger) => `<div><dt>${kmMetin(etiket)}</dt><dd>${esc(deger ?? '—')}</dd></div>`;
  const rafZaman = (v) => v ? kmRafTarihi(typeof v === 'string' && v.includes(' ') ? v.replace(' ', 'T') + 'Z' : v) : '—';

  function rafPerde(baslik, icerik) {
    const odak = document.activeElement;
    const perde = sayfaAc(`<h2 id="ro-perde-baslik">${esc(baslik)}</h2>${icerik}`);
    perde.classList.add('ro-perde');
    const diyalog = $('[role="dialog"]', perde);
    diyalog.setAttribute('aria-labelledby', 'ro-perde-baslik');
    const kapat = $('.sayfa-kapat', perde);
    kapat.setAttribute('aria-label', cevir('Kapat'));
    kapat.focus();
    perde.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') perde.remove();
      if (e.key !== 'Tab') return;
      const alanlar = diyalog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea');
      const ilk = alanlar[0];
      const son = alanlar[alanlar.length - 1];
      if ((e.shiftKey && document.activeElement === ilk) || (!e.shiftKey && document.activeElement === son)) {
        e.preventDefault();
        (e.shiftKey ? son : ilk).focus();
      }
    });
    const gozlem = new MutationObserver(() => {
      if (perde.isConnected) return;
      gozlem.disconnect();
      if (odak?.isConnected && !$('.perde')) odak.focus();
    });
    gozlem.observe(document.body, { childList: true });
    return perde;
  }

  function taramaKayitlariniAc(baslik, okumalar, sonOn = false) {
    const kayitlar = C.rafTaramaKayitlari(okumalar, { limit: sonOn ? 10 : Infinity, tekrar: !sonOn });
    const perde = rafPerde(cevir(baslik), `<div id="raf-okuma-gecmisi"></div>`);
    const kutu = $('#raf-okuma-gecmisi', perde);
    let gorunen = 0;
    const sayfaEkle = () => {
      kutu.querySelector('button')?.remove();
      const parca = kayitlar.slice(gorunen, gorunen + 50);
      gorunen += parca.length;
      kutu.insertAdjacentHTML('beforeend', parca.map((s) => `<div class="km-kart km-kayit">
        <strong>${esc(s.ilac_adi || s.gtin || cevir('İncelenecek karekod'))}</strong>
        <small>${esc([cevir(C.SAYAC_DURUMLARI[s.durum]?.ad || (s.durum === 'incelendi' ? 'İncelendi' : 'Bekleyen')),
          rafZaman(s.zaman), s.parti_no, s.skt && tarihKisa(s.skt)].filter(Boolean).join(' · '))}</small></div>`).join(''));
      if (gorunen < kayitlar.length) {
        kutu.insertAdjacentHTML('beforeend', rafDugme('ro-gecmis-daha', 'Daha fazla', 'liste'));
        $('#ro-gecmis-daha', kutu).onclick = sayfaEkle;
      }
    };
    if (kayitlar.length) sayfaEkle();
    else kutu.textContent = cevir('Bu rafta tarama kaydı yok.');
  }

  function gerekceFormu(baslik, ek, eylem, gonder) {
    const perde = rafPerde(cevir(baslik), `${ek}<form class="ro-gerekce">
      <label for="ro-gerekce">${kmMetin('Gerekçe')}</label>
      <textarea class="alan" id="ro-gerekce" minlength="3" maxlength="300" required></textarea>
      <button class="ro-dugme ro-birincil" type="submit">${kmMetin(eylem)}</button></form>`);
    const form = $('form', perde);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const gerekce = $('#ro-gerekce', perde).value.trim();
      if (gerekce.length < 3) return toast(cevir('Gerekçe en az 3 karakter olmalı'));
      const dugme = $('button[type="submit"]', form);
      dugme.disabled = true;
      try {
        await gonder(gerekce, perde);
        perde.remove();
      } catch (err) {
        toast(err.message);
        dugme.disabled = false;
      }
    };
    return perde;
  }

  function adetAlani(etiket, deger, min, max) {
    return `<label for="ro-adet">${kmMetin(etiket)}</label><div class="ro-adet">${rafDugme('ro-azalt', '−')}
      <input class="alan" type="text" inputmode="numeric" data-sayi="0" id="ro-adet" value="${deger}" data-min="${min}" data-max="${max}" autocomplete="off" required />
      ${rafDugme('ro-artir', '+')}</div>`;
  }

  // Adet kutusu: "1.000" bin okunur; tam sayı ve sınır içinde değilse NaN ve kutuda uyarı
  function adetOku(girdi, min = Number(girdi.dataset.min), max = Number(girdi.dataset.max)) {
    const n = window.SayiOku.alan(girdi);
    const uygun = n !== null && n >= min && n <= max;
    girdi.setCustomValidity(uygun ? '' : cevir('Geçerli bir adet girin'));
    if (!uygun) girdi.reportValidity();
    else girdi.addEventListener('input', () => girdi.setCustomValidity(''), { once: true });
    return uygun ? n : NaN;
  }

  function adetDugmeleriniBagla(perde) {
    const girdi = $('#ro-adet', perde);
    for (const [id, ad, fark] of [['ro-azalt', 'Adedi azalt', -1], ['ro-artir', 'Adedi artır', 1]]) {
      const dugme = $('#' + id, perde);
      dugme.setAttribute('aria-label', cevir(ad));
      dugme.onclick = () => {
        const min = Number(girdi.dataset.min);
        const simdiki = window.SayiOku.alan(girdi);
        const hedef = Number.isFinite(simdiki) ? simdiki + fark : min;
        girdi.setCustomValidity('');
        girdi.value = Math.max(min, Math.min(Number(girdi.dataset.max), hedef));
      };
    }
    return girdi;
  }

  async function rafOzetiEkrani(raf, params, acikSayim) {
    const hedef = location.hash;
    const oturumKapsami = sahip();
    const yetkili = ['admin', 'eczaci'].includes(oturum.kullanici?.rol);
    const ek = rafEkleri();
    const api = `/api/raf-sayim/${raf.sayim_id}`;
    let taslak = raf.taslak;
    let sunucu = null;
    let bagli = false;
    let mesgul = false;
    let yenileme = 0;
    let kapanisPerdesi;
    let filtre = 'tumu';
    let gorunenler = [];
    const sonIcerik = new WeakMap();
    const anahtar = taslak?.anahtar;
    ozetAnahtari = anahtar;
    await arkaPlaniDurdur(anahtar);
    if (anahtar) taslak = await depo().oku(anahtar).catch(() => null) || taslak;
    if (hedef !== location.hash || sahip() !== oturumKapsami) {
      if (ozetAnahtari === anahtar) ozetAnahtari = null;
      return;
    }

    const geri = params.get('geri') === 'raflar' ? kmYol('raflar') : '#/tara';
    const arama = 'Ürün, barkod, seri veya parti ara';
    cerceve('Raf özeti', 'tara', `<section class="ro-ekran" aria-labelledby="ro-baslik">
      <header class="ro-baslik">
        <a class="ro-geri" href="${esc(geri)}" aria-label="${kmMetin('Geri')}">${kmIkon('geri')}</a>
        <div><h1 id="ro-baslik">${kmMetin('Raf özeti')}</h1><p>${esc(raf.ad)}</p></div>
        <span id="ro-ag" role="status"></span>
      </header>
      <div class="ro-icerik">
        <div class="ro-sayaclar">${Object.entries(C.SAYAC_DURUMLARI).map(([k, { ad, simge }]) =>
          `<button type="button" data-raf-sayac="${k}" aria-pressed="false">
            <span aria-hidden="true">${simge}</span><strong>—</strong><small>${kmMetin(ad)}</small></button>`).join('')}</div>
        <h2>${kmMetin('Sayılan ürünler')}</h2>
        <div class="ro-suz">
          <input class="alan" id="ro-ara" type="search" placeholder="${kmMetin(arama)}" aria-label="${kmMetin(arama)}" />
          <label for="ro-filtre">${kmMetin('Filtre')}</label>
          <select class="alan" id="ro-filtre">${Object.entries(RAF_FILTRELERI).map(([k, ad]) =>
            `<option value="${k}">${kmMetin(ad)}</option>`).join('')}</select>
        </div>
        <div id="ro-bekleyen"></div><p id="ro-mesaj" role="status"></p>
        <div class="ro-liste" id="ro-liste" role="list" aria-label="${kmMetin('Sayılan ürünler')}"></div>
        ${yetkili ? rafDugme('ro-gecmis', 'İşlem geçmişi', 'liste') : ''}
        ${ek('taramaGecmisi') ? rafDugme('ro-tarama-gecmisi', EK_AYARLAR.taramaGecmisi, 'liste') : ''}
        ${ek('sonOn') ? rafDugme('ro-son-on', EK_AYARLAR.sonOn, 'liste') : ''}
        ${ek('eksikRaf') && yetkili ? rafDugme('ro-eksikler', EK_AYARLAR.eksikRaf, 'liste') : ''}
        ${ek('sktRaf') ? rafDugme('ro-skt-raporu', EK_AYARLAR.sktRaf, 'kutu') : ''}
        ${ek('manuelKontrol') && taslak ? rafDugme('ro-manuel', EK_AYARLAR.manuelKontrol, 'not') : ''}
      </div><footer class="ro-alt" id="ro-alt"></footer>
    </section>`, { karekod: true, rafOzeti: true });
    const kok = $('.ro-ekran');
    const icerikAlani = $('.ro-icerik', kok);
    const canli = () => kok.isConnected && hedef === location.hash && sahip() === oturumKapsami;
    const durum = () => taslak?.bolum.gonderilen_durum === 'bitti' ? 'bitti' : sunucu?.durum || raf.durum;
    const sayimAcik = () => sunucu ? sunucu.sayim_durumu === 'acik' : acikSayim;
    const taslakAcik = () => taslak && !taslak.kapali && ['acik', 'duraklatildi'].includes(taslak.bolum.durum) &&
      !['bitti', 'iptal', 'kapali'].includes(durum()) && (!sunucu || sayimAcik());
    let ozetOnbellek = null;
    const ozet = () => {
      const imza = `${taslak?.guncelleme || 0}:${taslak?.okumalar?.length || 0}:${taslak?.yerel_tekrar || 0}`;
      if (ozetOnbellek && ozetOnbellek.imza === imza && ozetOnbellek.sunucu === sunucu) return ozetOnbellek.veri;
      const bas = performance.now();
      const veri = C.rafOzeti(taslak, sunucu);
      olcum.ekle('liste_ozet', performance.now() - bas);
      ozetOnbellek = { imza, sunucu, veri };
      return veri;
    };
    const tarama = () => taslak ? taslakYolu(taslak) + '&geri=ozet' : kmYol('yeni', rafKimligi(raf));
    const altMetin = (s) => [
      s.doz, s.parti_no && cevir('Parti') + ' ' + s.parti_no, s.skt && 'SKT ' + tarihKisa(s.skt)
    ].filter(Boolean).join(' · ');
    const uyarilar = (s) => [
      s.filtreler.has('kontrol') && 'Kontrol bekleyen',
      s.filtreler.has('sistemde_yok') && 'Sistemde olmayan',
      s.filtreler.has('bekleyen') && 'Bekleyen',
      s.filtreler.has('tekrar') && 'Tekrar',
      s.filtreler.has('serisiz') && 'Serisiz',
      SKT_ROZET[s.skt_durumu]?.[1]
    ].filter(Boolean);
    const satirAdi = (s) => s.ad || s.gtin || cevir(s.tekrar ? 'Sayıma eklenmeyen tekrar' : 'İncelenecek karekod');
    function icerigiYaz(dugum, html) {
      if (sonIcerik.get(dugum) === html) return;
      dugum.innerHTML = html;
      sonIcerik.set(dugum, html);
    }
    const SANAL_ESIK = 60;
    const SANAL_SATIR_YUKSEKLIK = 72;
    const SANAL_TAMPON = 10;
    let sanalAralik = '';
    const satirHtml = (s, i) => `<button class="ro-satir" role="listitem" type="button" data-raf-satir="${i}">
      <span class="km-simge">${kmIkon('kutu')}</span><span><strong>${esc(satirAdi(s))}</strong>
        ${altMetin(s) ? `<small>${esc(altMetin(s))}</small>` : ''}
        ${uyarilar(s).length ? `<small class="ro-uyari">${esc(uyarilar(s).map(cevir).join(' · '))}</small>` : ''}</span>
      <span><b>${s.tekrar ?? s.adet}</b> <small>${kmMetin(s.tekrar || filtre === 'tekrar' ? 'Tekrar' : 'Kutu')}</small></span>${kmIkon('ileri')}</button>`;
    function sanalPencereCiz(zorla = false) {
      const listeKutusu = $('#ro-liste', kok);
      if (!listeKutusu) return;
      listeKutusu.dataset.toplam = String(gorunenler.length);
      if (!gorunenler.length) {
        sanalAralik = '';
        icerigiYaz(listeKutusu, `<p>${kmMetin('Bu filtreye uygun okuma yok.')}</p>`);
        return;
      }
      if (gorunenler.length <= SANAL_ESIK) {
        sanalAralik = '';
        icerigiYaz(listeKutusu, gorunenler.map((s, i) => satirHtml(s, i)).join(''));
        return;
      }
      const kaydirma = Math.max(0, (icerikAlani?.scrollTop || 0) - (listeKutusu.offsetTop || 0));
      const gorunumYukseklik = icerikAlani?.clientHeight || 600;
      const baslangic = Math.max(0, Math.floor(kaydirma / SANAL_SATIR_YUKSEKLIK) - SANAL_TAMPON);
      const gorunenAdet = Math.ceil(gorunumYukseklik / SANAL_SATIR_YUKSEKLIK) + SANAL_TAMPON * 2;
      const bitis = Math.min(gorunenler.length, baslangic + gorunenAdet);
      const anahtarAralik = `${baslangic}:${bitis}:${gorunenler.length}`;
      if (!zorla && anahtarAralik === sanalAralik) return;
      sanalAralik = anahtarAralik;
      const ustBosluk = baslangic * SANAL_SATIR_YUKSEKLIK;
      const altBosluk = Math.max(0, (gorunenler.length - bitis) * SANAL_SATIR_YUKSEKLIK);
      const parcalar = [];
      if (ustBosluk > 0) parcalar.push(`<div class="ro-sanal-bosluk" aria-hidden="true" style="height:${ustBosluk}px"></div>`);
      for (let i = baslangic; i < bitis; i++) parcalar.push(satirHtml(gorunenler[i], i));
      if (altBosluk > 0) parcalar.push(`<div class="ro-sanal-bosluk" aria-hidden="true" style="height:${altBosluk}px"></div>`);
      icerigiYaz(listeKutusu, parcalar.join(''));
    }
    function listeyiCiz(satirlar = ozet().satirlar) {
      const bas = performance.now();
      gorunenler = C.rafSatirlariniSuz(satirlar, filtre, $('#ro-ara', kok).value);
      sanalPencereCiz(true);
      olcum.ekle('liste_cizim', performance.now() - bas);
    }
    function filtrele(k) {
      filtre = k;
      $('#ro-filtre', kok).value = k;
      kok.querySelectorAll('[data-raf-sayac]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.rafSayac === k)));
      listeyiCiz();
    }
    function ciz() {
      if (!canli()) return;
      const { sayac, satirlar } = ozet();
      const agMetni = bagli ? 'Bağlı' : navigator.onLine ? 'Bağlantı doğrulanamadı' : 'Çevrimdışı';
      icerigiYaz($('#ro-ag', kok), `${kmIkon(bagli ? 'bulut' : 'uyari')}<small>${kmMetin(agMetni)}</small>`);
      kok.querySelectorAll('[data-raf-sayac]').forEach((b) => {
        const alan = $('strong', b);
        const adet = taslak || sunucu ? String(sayac[b.dataset.rafSayac]) : '—';
        if (alan.textContent !== adet) alan.textContent = adet;
      });
      icerigiYaz($('#ro-bekleyen', kok), sayac.bekleyen ? rafDugme('ro-gonder',
        cevir('N kutu gönderilmeyi bekliyor · Şimdi gönder').replace('N', sayac.bekleyen), 'gonder', 'ro-gonder') : '');
      const mesaj = cevir(durum() === 'bitti' ? 'Raf tamamlandı' :
        taslak?.bolum.durum === 'bitti' ? 'Raf kapanışı için sunucu onayı bekleniyor' :
          !taslak && !sunucu ? 'Raf kayıtları alınamadı' : '');
      if ($('#ro-mesaj', kok).textContent !== mesaj) $('#ro-mesaj', kok).textContent = mesaj;
      const rafAcilabilir = !taslak && sayimAcik() && !raf.okunan && ['acik', 'atanmis', 'duraklatildi'].includes(durum());
      icerigiYaz($('#ro-alt', kok), `
        ${taslakAcik() || rafAcilabilir ? kmDugme(tarama(), 'Tara', 'tara') : ''}
        ${taslakAcik() ? rafDugme('ro-bitir', 'Rafı bitir', 'onay', 'ro-birincil') : ''}
        ${taslak?.bolum.durum === 'bitti' && durum() !== 'bitti' ? rafDugme('ro-kapanis-tekrar', 'Tekrar dene', 'gonder') : ''}
        ${durum() === 'bitti' || (!taslakAcik() && !rafAcilabilir && taslak?.bolum.durum !== 'bitti') ?
          kmDugme('#/raf-sayim-sonuc?id=' + raf.sayim_id, 'Sayım sonuçları', 'grafik') : ''}`);
      listeyiCiz(satirlar);
      if (kapanisPerdesi?.isConnected) kapanisiCiz();
    }
    async function yenile() {
      const sira = ++yenileme;
      const yanit = navigator.onLine ? await get(`${api}/raflar/${encodeURIComponent(raf.istemci_id)}/ozet`).catch(() => null) : null;
      if (!canli() || sira !== yenileme) return;
      bagli = Boolean(yanit);
      if (yanit) sunucu = yanit;
      ciz();
    }
    async function gonder() {
      if (!navigator.onLine) throw new Error(cevir('Çevrimdışı'));
      if (!taslak) return;
      await taslagiYaz(taslak);
      const { hata } = await esitle(taslak);
      if (hata) throw hata;
    }
    async function islemYap(islem) {
      if (!canli() || mesgul) throw new Error(cevir('Raf işlemi sürüyor'));
      mesgul = true;
      try {
        await islem();
      } finally {
        mesgul = false;
        if (canli()) await yenile();
      }
    }
    function kapanisiCiz() {
      const { sayac } = ozet();
      const govde = $('#ro-kapanis-govde', kapanisPerdesi);
      const bitirilebilir = taslakAcik() && bagli && !sayac.bekleyen && !sayac.kontrol;
      const manuelBekleyen = ek('manuelKontrol') ? taslak?.manuel_kontroller?.filter((k) => !k.tamam).length : 0;
      icerigiYaz(govde, `<p>${esc(raf.ad)} · ${esc(cevir('N onaylı kutu').replace('N', sayac.onayli))}</p>
        <dl class="ro-bilgi">${rafBilgiSatiri('Bekleyen kutu', sayac.bekleyen)}
          ${rafBilgiSatiri('Sayıma eklenmeyen tekrar', sayac.tekrar)}${rafBilgiSatiri('İncelenecek kod', sayac.kontrol)}
          ${manuelBekleyen ? rafBilgiSatiri('Açık manuel kontroller', manuelBekleyen) : ''}</dl>
        <p class="ro-kapanis-not">${kmMetin(sayac.bekleyen ? 'Bekleyenleri gönder. Sunucu onayı gelince rafı kontrol et.' :
          sayac.kontrol ? 'Rafı bitirmeden önce açık kontrolleri inceleyin.' :
            bagli ? 'Raf bitince stok değişmez.' : 'Rafı bitirmek için sunucuya bağlanın.')}</p>
        ${sayac.bekleyen ? rafDugme('ro-kapanis-gonder', 'Bekleyenleri gönder', 'gonder', 'ro-birincil') : ''}
        ${manuelBekleyen ? rafDugme('ro-kapanis-manuel', EK_AYARLAR.manuelKontrol, 'not') : ''}
        ${bitirilebilir ? rafDugme('ro-kapanis-bitir', 'Rafı bitir', 'onay', 'ro-birincil') : ''}
        ${rafDugme('ro-kapanis-kal', 'Sayımda kal')}`);
      $('#ro-kapanis-kal', govde).onclick = () => kapanisPerdesi.remove();
      const gonderBtn = $('#ro-kapanis-gonder', govde);
      if (gonderBtn) gonderBtn.onclick = () => dugmeIslemi(gonderBtn, gonder);
      const manuelBtn = manuelBekleyen && $('#ro-kapanis-manuel', govde);
      if (manuelBtn) manuelBtn.onclick = () => { kapanisPerdesi.remove(); manuelKontrolAc(); };
      const bitir = $('#ro-kapanis-bitir', govde);
      if (bitir) bitir.onclick = () => dugmeIslemi(bitir, async () => {
        if (!taslakAcik() || !bagli || ozet().sayac.bekleyen || ozet().sayac.kontrol) return;
        taslak.bolum.kontrol_dogrula = true;
        taslak.bolum.durum = 'bitti';
        try {
          await taslagiYaz(taslak);
        } catch (e) {
          taslak.bolum.durum = taslak.bolum.gonderilen_durum === 'duraklatildi' ? 'duraklatildi' : 'acik';
          throw e;
        }
        await gonder();
        kapanisPerdesi.remove();
        toast(cevir('Raf tamamlandı'));
      });
    }
    async function dugmeIslemi(dugme, islem) {
      dugme.disabled = true;
      try { await islemYap(islem); } catch (e) { toast(e.message); }
      finally { dugme.disabled = false; }
    }
    function kapanisAc() {
      kapanisPerdesi = rafPerde(cevir('Kapanış kontrolü'), '<div id="ro-kapanis-govde"></div>');
      kapanisiCiz();
    }
    function incelemeAc(o) {
      const { kontrol } = o;
      const kararlar = { incele: 'Yetkiliye bırak', yeniden_sayildi: 'Yeniden sayıldı', yoksayildi: 'Sayıma alma' };
      gerekceFormu('Gerekçeli inceleme', `<p>${esc(kontrol?.aciklama || cevir(C.KONTROL_NEDENLERI[o.neden] || 'İncelenecek kod'))}</p>
        ${yetkili ? `<label for="ro-karar">${kmMetin('Karar')}</label><select class="alan" id="ro-karar">${Object.entries(kararlar).map(([k, metin]) =>
          `<option value="${k}">${kmMetin(metin)}</option>`).join('')}</select>` : ''}`,
      yetkili ? 'Kaydet' : 'Yetkiliye bırak', (gerekce, perde) => islemYap(async () => {
        if (!navigator.onLine) throw new Error(cevir('Çevrimdışı'));
        let kontrolId = kontrol?.id;
        if (!kontrolId && taslak) {
          const yerel = taslak.okumalar.find((x) => x.id === o.id);
          if (yerel?.yerel_kontrol) C.yerelKontroluKuyrukla(taslak, yerel);
          await gonder();
          await yenile();
          kontrolId = sunucu?.kontroller.find((k) => k.okuma_id === o.id)?.id;
        }
        if (!kontrolId) throw new Error(cevir('Kontrol kaydı bulunamadı'));
        const karar = $('#ro-karar', perde)?.value || 'incele';
        await post(`${api}/kontroller/${kontrolId}/${karar === 'incele' ? 'incele' : 'coz'}`, { gerekce, karar });
      }));
    }
    function kutuAyrintisi(s) {
      const ilac = yetkili && sayimAcik() && !s.filtreler.has('bekleyen') && s.okumalar.find((o) => o.durum === 'onayli' && o.ilac_id);
      const duzeltilebilir = ilac && (raf.id || taslak?.bolum.sunucu_id);
      const perde = rafPerde(satirAdi(s), `<p>${esc(altMetin(s))}</p>
        ${duzeltilebilir ? rafDugme('ro-adet-duzelt', 'Sayım toplamını düzelt') : ''}
        ${s.okumalar.map((o, i) => {
        const d = C.SAYAC_DURUMLARI[o.durum];
        const rafUyarisi = ek('yanlisRaf') && (o.raf_uyarisi || o.sonuc?.raf_uyarisi);
        const geriAlinabilir = (taslakAcik() && o.durum === 'bekleyen') ||
          (yetkili && sayimAcik() && o.durum === 'onayli' && o.ilac_id && !o.id.startsWith('seri:'));
        return `<section class="ro-kutu-detay"><h3>${d ? `${d.simge} ${kmMetin(d.ad)}` : kmMetin('İncelendi')}</h3>
          <dl class="ro-bilgi">${rafBilgiSatiri('Seri', o.seri_no)}${rafBilgiSatiri('GTIN / Barkod', o.gtin || s.gtin)}
          ${yetkili ? `${rafBilgiSatiri('İşlem kimliği', o.id)}${rafBilgiSatiri('Sayım', o.sayim_id ?? raf.sayim_id)}
            ${rafBilgiSatiri('Şube', o.sube_id ?? taslak?.sube_id)}${rafBilgiSatiri('Raf', raf.ad)}
            ${rafBilgiSatiri('Kullanıcı', o.kullanici_id ?? taslak?.kullanici_id)}${rafBilgiSatiri('Cihaz', o.cihaz_id ?? taslak?.bolum.cihaz_id)}
            ${rafBilgiSatiri('Okuma zamanı', rafZaman(o.okuma_zamani))}${rafBilgiSatiri('Sunucuya ulaşma zamanı', rafZaman(o.sunucu_zamani))}` : ''}
          </dl>
          ${rafUyarisi ? `<p>! ${kmMetin('Yanlış raftaki ürün')} · ${kmMetin('Beklenen raf')} ${esc(rafUyarisi.beklenen_raf)}</p>` : ''}
          ${o.kontrol?.aciklama || C.KONTROL_NEDENLERI[o.neden] ? `<p>${esc(o.kontrol?.aciklama || cevir(C.KONTROL_NEDENLERI[o.neden]))}</p>` : ''}
          ${o.kontrol?.inceleme ? `<p>${kmMetin('Yetkiliye iletildi')} · ${esc(o.kontrol.inceleme)}</p>` : ''}
          ${o.durum === 'kontrol' && taslakAcik() ? rafDugme('ro-yeniden-' + i, 'Yeniden okut', 'tara') : ''}
          ${o.durum === 'kontrol' && (sayimAcik() || taslakAcik()) ? rafDugme('ro-incele-' + i, 'Gerekçeli inceleme') : ''}
          ${geriAlinabilir ? rafDugme('ro-geri-al-' + i, 'Bu okumayı gerekçeli geri al', 'iade') : ''}</section>`;
      }).join('')}`);
      if (duzeltilebilir) $('#ro-adet-duzelt', perde).onclick = async (e) => {
        const dugme = e.currentTarget;
        dugme.disabled = true;
        try {
          const veri = await get(`${api}/urun/${ilac.ilac_id}`);
          if (!canli() || !perde.isConnected || !veri.duzeltilebilir) return;
          const onceki = veri.urun.sayilan ?? null;
          perde.remove();
          const duzeltme = gerekceFormu('Sayım toplamını düzelt',
            `<p>${esc(satirAdi(s))}</p>${adetAlani('Sayım toplamı', onceki ?? 0, 0, 1000000)}`, 'Adedi düzelt',
            (gerekce, formPerdesi) => islemYap(async () => {
              const girdi = $('#ro-adet', formPerdesi);
              const sayilan = adetOku(girdi);
              if (Number.isNaN(sayilan)) throw new Error(cevir('Geçerli bir adet girin'));
              await post(`${api}/duzeltme`, {
                ilac_id: ilac.ilac_id, bolum_id: raf.id || taslak.bolum.sunucu_id,
                sayilan, beklenen_sayilan: onceki, gerekce
              });
              toast(cevir('Adet düzeltildi'));
            }));
          adetDugmeleriniBagla(duzeltme);
        } catch (err) {
          toast(err.message);
        } finally {
          dugme.disabled = false;
        }
      };
      s.okumalar.forEach((o, i) => {
        const yeniden = $('#ro-yeniden-' + i, perde);
        if (yeniden) yeniden.onclick = () => dugmeIslemi(yeniden, async () => {
          const yerel = taslak.okumalar.find((x) => x.id === o.id);
          if (yerel?.yerel_kontrol) {
            C.yerelKontroluKuyrukla(taslak, yerel);
            await taslagiYaz(taslak);
          }
          if (canli()) location.hash = tarama() +
            (/^[A-Za-z0-9._-]{8,64}$/.test(o.id) ? '&inceleme=' + encodeURIComponent(o.id) : '');
        });
        const incele = $('#ro-incele-' + i, perde);
        if (incele) incele.onclick = () => { perde.remove(); incelemeAc(o); };
        const geriAl = $('#ro-geri-al-' + i, perde);
        if (geriAl) geriAl.onclick = () => {
          perde.remove();
          gerekceFormu('Bu okumayı gerekçeli geri al', `<p>${esc(satirAdi(s))}</p>`, 'Geri al', (gerekce) => islemYap(async () => {
            if (o.durum === 'onayli') {
              await post(`${api}/geri-al`, { ilac_id: o.ilac_id, okuma_id: o.id, bolum_id: raf.id || taslak?.bolum.sunucu_id, gerekce });
            }
            if (taslak?.okumalar.some((x) => x.id === o.id)) {
              const r = C.okumaGeriAl(taslak, o.id, { gerekce, sunucuOnayli: o.durum === 'onayli' });
              if (r.durum === 'gonderim_bekleniyor') throw new Error(cevir('Geri almadan önce bekleyen kutuları gönderin'));
              await taslagiYaz(taslak);
              await bekleyenSayisiniYaz();
            }
          }));
        };
      });
    }
    function gecmisiAc() {
      const eylemler = { geri_al: 'Geri alındı', kontrol_coz: 'İncelendi', duzeltme: 'Elle düzeltildi' };
      const kayitlar = (sunucu?.gecmis || []).map((g) => ({
        ...g.detay, zaman: g.zaman, gerekce: g.neden, eylem: g.detay?.karar === 'incele' ? 'Yetkiliye iletildi' : eylemler[g.islem],
        kullanici_id: g.detay?.kullanici_id || g.kullanici_id, onceki: g.onceki_miktar, yeni: g.yeni_miktar
      })).concat((taslak?.geri_almalar || []).filter((g) => !g.sunucu_onayli || !sunucu)
        .map((g) => ({ ...g, eylem: 'Geri alındı', kullanici_id: taslak.kullanici_id })));
      rafPerde(cevir('İşlem geçmişi'), kayitlar.length ? kayitlar.reverse().map((g) => `<section class="ro-kutu-detay">
        <h3>${kmMetin(g.eylem)}</h3><p>${esc(g.gerekce)}</p><dl class="ro-bilgi">
          ${rafBilgiSatiri('Zaman', rafZaman(g.zaman))}${rafBilgiSatiri('Kullanıcı', g.kullanici_id)}
          ${g.yeni != null ? rafBilgiSatiri('Sayım toplamı', `${g.onceki ?? '—'} → ${g.yeni}`) : ''}
          ${g.okuma_id ? `${rafBilgiSatiri('İşlem kimliği', g.okuma_id)}${rafBilgiSatiri('GTIN / Barkod', g.gtin)}
            ${rafBilgiSatiri('Seri', g.seri_no)}${rafBilgiSatiri('Parti', g.parti_no)}${rafBilgiSatiri('SKT', tarihKisa(g.skt))}
            ${rafBilgiSatiri('Cihaz', g.cihaz_id)}${rafBilgiSatiri('Okuma zamanı', rafZaman(g.okuma_zamani))}
            ${rafBilgiSatiri('Sunucuya ulaşma zamanı', rafZaman(g.sunucu_zamani))}` : ''}
        </dl></section>`).join('') : `<p>${kmMetin('Bu rafta işlem geçmişi yok.')}</p>`);
    }
    async function rafRaporuAc(skt) {
      const baslik = EK_AYARLAR[skt ? 'sktRaf' : 'eksikRaf'];
      const perde = rafPerde(cevir(baslik), `<div id="ro-rapor" role="status">${kmMetin('Yükleniyor…')}</div>`);
      const kutu = $('#ro-rapor', perde);
      const qs = { raf_id: raf.istemci_id };
      const yol = `${api}/skt-raporu`;
      try {
        const yanit = await get(skt ? yol + '?' + new URLSearchParams(qs)
          : `${api}/raflar/${encodeURIComponent(raf.istemci_id)}/eksikler`);
        if (!canli() || !perde.isConnected) return;
        const belgeler = skt && yetkili && yanit.disa_aktarabilir ? belgeBaglantilari(yol, qs, ek) : '';
        kutu.innerHTML = (belgeler ? `<div class="km-ikili">${belgeler}</div>` : '') +
          (yanit.satirlar.map((s) => `<div class="km-kart km-kayit"><strong>${esc(skt ? s.urun_adi : s.ad)}</strong>
            <small>${esc(skt ? [s.parti, tarihKisa(s.skt), s.sinif_etiket, `${s.adet} ${cevir('kutu')}`].filter(Boolean).join(' · ') : s.barkod)}</small></div>`).join('')
          || `<p>${kmMetin('Bu listede ürün yok')}</p>`);
      } catch (e) {
        if (canli() && perde.isConnected) kutu.innerHTML = hataKutusu(e);
      }
    }

    function manuelKontrolAc() {
      if (!taslak) return;
      const perde = rafPerde(cevir(EK_AYARLAR.manuelKontrol), `<div id="ro-manuel-liste"></div>
        ${taslakAcik() ? `<form id="ro-manuel-form" class="km-ayar">
          <label for="ro-manuel-not">${kmMetin('Kutu açıklaması')}</label>
          <input class="alan" id="ro-manuel-not" maxlength="160" required autocomplete="off"
            value="${esc(ek('otomatikTaslak') ? taslak.manuel_kontrol_taslagi || '' : '')}">
          <button class="km-dugme" type="submit">${kmMetin('Kontrol ekle')}</button>
        </form>` : ''}<p id="ro-manuel-durum" role="status"></p>`);
      const liste = $('#ro-manuel-liste', perde);
      const form = $('#ro-manuel-form', perde);
      const not = $('#ro-manuel-not', perde);
      const durumAlani = $('#ro-manuel-durum', perde);
      let yazim = Promise.resolve();
      const yaz = (degistir) => {
        const islem = yazim.then(async () => {
          if (!canli() || !taslakAcik()) return;
          const oncekiListe = taslak.manuel_kontroller;
          const oncekiNot = taslak.manuel_kontrol_taslagi;
          degistir();
          try {
            await taslagiYaz(taslak);
            durumAlani.textContent = cevir('Telefona kaydedildi');
          } catch (e) {
            taslak.manuel_kontroller = oncekiListe;
            taslak.manuel_kontrol_taslagi = oncekiNot;
            durumAlani.textContent = e.message;
            throw e;
          }
        });
        yazim = islem.catch(() => {});
        return islem;
      };
      const ciz = () => {
        liste.innerHTML = (taslak.manuel_kontroller || []).map((k) =>
          `<label class="km-kart km-manuel-satir"><input type="checkbox" value="${esc(k.id)}" ${k.tamam ? 'checked' : ''}
            ${form ? '' : 'disabled'}>${esc(k.not)}</label>`).join('') || `<p>${kmMetin('Henüz manuel kontrol yok.')}</p>`;
      };
      liste.onchange = (e) => {
        const b = e.target;
        if (!b.matches('input[type="checkbox"]')) return;
        const tamam = b.checked;
        yaz(() => { taslak.manuel_kontroller = taslak.manuel_kontroller.map((k) => k.id === b.value ? { ...k, tamam } : k); })
          .catch(() => { b.checked = !tamam; });
      };
      if (form) {
        if (ek('otomatikTaslak')) not.oninput = () => {
          const metin = not.value;
          yaz(() => { taslak.manuel_kontrol_taslagi = metin; }).catch(() => {});
        };
        form.onsubmit = async (e) => {
          e.preventDefault();
          const metin = not.value.trim();
          if (!metin) return;
          const dugme = e.submitter || $('button', form);
          dugme.disabled = true;
          not.disabled = true;
          try {
            await yaz(() => {
              const onceki = taslak.manuel_kontroller || [];
              if (onceki.length >= 100) throw new Error(cevir('Bir rafta en fazla 100 manuel kontrol olabilir.'));
              taslak.manuel_kontroller = [...onceki, { id: C.yeniKimlik(), not: metin, tamam: false }];
              taslak.manuel_kontrol_taslagi = '';
            });
            not.value = '';
            ciz();
          } catch (err) { durumAlani.textContent = err.message; }
          finally { dugme.disabled = false; not.disabled = false; }
        };
      }
      ciz();
    }

    const yoklama = M.gorunurYoklama({ canli, bekle: () => 15000, calis: async () => {
      if (durum() === 'bitti' && sunucu) return;
      if (!mesgul) await yenile();
      if (durum() !== 'bitti' || !sunucu) yoklama.planla();
    } });
    const agDegisti = () => { if (!mesgul) yenile(); };
    let kaydirmaCer = 0;
    const kaydirildi = () => {
      if (gorunenler.length <= SANAL_ESIK || kaydirmaCer) return;
      const cizPencere = () => {
        kaydirmaCer = 0;
        if (canli()) sanalPencereCiz(false);
      };
      if (typeof requestAnimationFrame === 'function') kaydirmaCer = requestAnimationFrame(cizPencere);
      else cizPencere();
    };
    const klavyeGuncelle = () => {
      const vv = window.visualViewport;
      if (!vv || !kok.isConnected) return;
      const yukseklik = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      kok.style.setProperty('--klavye-yukseklik', yukseklik > 60 ? `${yukseklik}px` : '0px');
      kok.classList.toggle('klavye-acik', yukseklik > 60);
    };
    icerikAlani?.addEventListener('scroll', kaydirildi, { passive: true });
    window.visualViewport?.addEventListener('resize', klavyeGuncelle);
    window.addEventListener('online', agDegisti);
    window.addEventListener('offline', agDegisti);
    let araZaman = null;
    menuTemizle = () => {
      if (ozetAnahtari === anahtar) ozetAnahtari = null;
      if (kaydirmaCer && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(kaydirmaCer);
      clearTimeout(araZaman);
      yoklama.durdur();
      icerikAlani?.removeEventListener('scroll', kaydirildi);
      window.visualViewport?.removeEventListener('resize', klavyeGuncelle);
      window.removeEventListener('online', agDegisti);
      window.removeEventListener('offline', agDegisti);
    };
    kok.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.rafSayac) filtrele(b.dataset.rafSayac === filtre ? 'tumu' : b.dataset.rafSayac);
      if (b.dataset.rafSatir != null) kutuAyrintisi(gorunenler[Number(b.dataset.rafSatir)]);
      if (b.id === 'ro-gonder' || b.id === 'ro-kapanis-tekrar') dugmeIslemi(b, gonder);
      if (b.id === 'ro-bitir') kapanisAc();
      if (b.id === 'ro-gecmis') gecmisiAc();
      if (b.id === 'ro-tarama-gecmisi' || b.id === 'ro-son-on') {
        const sonOn = b.id === 'ro-son-on';
        taramaKayitlariniAc(EK_AYARLAR[sonOn ? 'sonOn' : 'taramaGecmisi'], ozet().satirlar.flatMap((s) => s.okumalar), sonOn);
      }
      if (b.id === 'ro-eksikler' || b.id === 'ro-skt-raporu') rafRaporuAc(b.id === 'ro-skt-raporu');
      if (b.id === 'ro-manuel') manuelKontrolAc();
    };
    $('#ro-ara', kok).oninput = () => {
      clearTimeout(araZaman);
      if (ozet().satirlar.length <= SANAL_ESIK) {
        listeyiCiz();
      } else {
        araZaman = setTimeout(() => { if (canli()) listeyiCiz(); }, 120);
      }
    };
    $('#ro-filtre', kok).onchange = (e) => filtrele(e.target.value);
    ciz();
    await yenile();
    if (canli() && taslakAcik() && params.get('kapanis') === '1') kapanisAc();
    else if (canli() && ek('manuelKontrol') && params.get('manuel') === '1') manuelKontrolAc();
    yoklama.planla();
  }

  // ---------- Ekran 2: kamera ----------
  const TARAMA_MODLARI = Object.freeze({
    coklu: 'Çoklu tarama',
    tekli: 'Tekli tarama',
    manuel: 'Manuel tarama'
  });
  const CERCEVE_DURUMLARI = Object.freeze({
    ...C.SAYAC_DURUMLARI,
    skt_uyari: { ad: 'SKT uyarısı', simge: '△', renk: '#f97316' }
  });

  function sonKarti(okuma, tekrar = false, { taslak = null, tamEkran = false } = {}) {
    const kutu = $('#rs-son');
    if (!kutu) return;
    if (!okuma) {
      kutu.dataset.durum = '';
      kutu.dataset.tekrar = 'false';
      kutu.dataset.okuma = '';
      kutu.innerHTML = tamEkran
        ? `<div class="rs-son-govde"><div class="rs-son-durum"><span aria-hidden="true">◎</span> ${kmMetin('Tarama hazır')}</div>
            <div class="rs-son-ad">${kmMetin('Kodları çerçeveye getirin')}</div>
            <div class="rs-son-ek">${kmMetin('Raftaki kutuları birlikte gösterebilirsiniz; her kutu bir kez sayılır.')}</div></div>`
        : `<div class="rs-son-ad">${kmMetin('Kodları çerçeveye getirin')}</div>
            <div class="rs-son-ek">${kmMetin('Raftaki kutuları birlikte gösterebilirsiniz; her kutu bir kez sayılır. Seri numarası olmayan kutuları tek tek okutun.')}</div>`;
      return;
    }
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
    const raftaOnayli = taslak ? C.raftaOnayliAdet(taslak, okuma) : null;
    const rozetler = [`<span class="rozet ${sinif}"><span aria-hidden="true">${simge}</span> ${cevir(durumAdi)} · ${cevir(metin)}</span>`];
    if (okuma.seri_yok) rozetler.push(`<span class="rozet">${kmMetin('Seri numarasız')}</span>`);
    const skt = SKT_ROZET[okuma.skt_durumu];
    if (skt) rozetler.push(`<span class="rozet ${skt[0]}">${cevir(skt[1])}</span>`);
    const rafUyarisi = okuma.sonuc?.raf_uyarisi;
    if (rafUyarisi && rafEkleri()('yanlisRaf')) rozetler.push(`<span class="rozet sari"><span aria-hidden="true">!</span>
      ${kmMetin('Yanlış raftaki ürün')} · ${kmMetin('Beklenen raf')} ${esc(rafUyarisi.beklenen_raf)}</span>`);
    const ekParcalar = [
      okuma.skt ? 'SKT ' + tarihKisa(okuma.skt) : null,
      okuma.parti_no ? 'Parti ' + esc(okuma.parti_no) : null,
      raftaOnayli != null ? cevir('Rafta N onaylı').replace('N', raftaOnayli) : (okuma.seri_no ? 'Seri ' + esc(okuma.seri_no) : null)
    ].filter(Boolean);
    const ek = ekParcalar.join(' · ');
    kutu.dataset.durum = durum;
    kutu.dataset.tekrar = String(tekrar);
    kutu.dataset.okuma = okuma.id;
    const icerik = tamEkran
      ? `<div class="rs-son-govde">
          <div class="rs-son-durum rs-durum-${durum}"><span aria-hidden="true">${simge}</span> ${cevir(durumAdi)} · ${cevir(metin)}</div>
          <div class="rs-son-ad">${esc(ad)}</div>
          <div class="rs-son-ek">${ek || '&nbsp;'}</div>
          ${rozetler.length > 1 ? `<div class="rs-rozetler">${rozetler.slice(1).join('')}</div>` : ''}
        </div><span class="rs-son-ok" aria-hidden="true">${kmIkon('ileri')}</span>`
      : `<div class="rs-son-ad">${esc(ad)}</div><div class="rs-son-ek">${ek || '&nbsp;'}</div><div class="rs-rozetler">${rozetler.join('')}</div>`;
    if (kutu.innerHTML !== icerik) kutu.innerHTML = icerik;
  }

  const kameraSayaclari = (tamEkran = false) => tamEkran
    ? `<div class="rs-sayac rs-cam-kart" role="status" aria-atomic="true">
        ${['onayli', 'bekleyen', 'tekrar'].map((durum) => {
          const { ad, simge } = C.SAYAC_DURUMLARI[durum];
          return `<div class="rs-sayac-hucre rs-sayac-${durum}"><span class="rs-sayac-num"><span class="rs-simge-${durum}" aria-hidden="true">${simge}</span><b id="${durum === 'onayli' ? 'rs-adet' : 'rs-' + durum}">0</b></span><small>${cevir(ad)}</small></div>`;
        }).join('')}
        <div class="rs-sayac-hucre rs-sayac-kontrol" id="rs-kontrol-kutu" hidden><span class="rs-sayac-num"><span class="rs-simge-kontrol" aria-hidden="true">${C.SAYAC_DURUMLARI.kontrol.simge}</span><b id="rs-kontrol">0</b></span><small>${cevir(C.SAYAC_DURUMLARI.kontrol.ad)}</small></div>
      </div>`
    : `<div class="rs-sayac" role="status" aria-atomic="true">${Object.entries(C.SAYAC_DURUMLARI).map(([durum, { ad, simge }]) =>
        `<div><span><span aria-hidden="true">${simge}</span> ${cevir(ad)}</span><b id="${durum === 'onayli' ? 'rs-adet' : 'rs-' + durum}">0</b></div>`).join('')}</div>`;

  function kameraHatasi(e, { elleAc = null, tekTek = null } = {}) {
    const yer = $('#rs-kamera');
    if (!yer) return;
    const tur = T.hataSinifla(e);
    const metin = {
      izin: `<b>${kmMetin('Kamera izni verilmedi.')}</b><ul class="rs-adimlar">
          <li>iPhone: Ayarlar › Eczam › Kamera'yı açın.</li>
          <li>Android: Ayarlar › Uygulamalar › Eczam › İzinler › Kamera › İzin ver.</li>
          <li>Tarayıcıda: adres çubuğundaki kilit simgesinden kamera iznini açın.</li></ul>`,
      yok: `<b>${kmMetin('Bu cihazda kullanılabilir kamera bulunamadı.')}</b>`,
      mesgul: `<b>${kmMetin('Kamera başka bir uygulamada açık.')}</b> ${kmMetin('O uygulamayı kapatıp tekrar deneyin.')}`,
      guvensiz: tekTek ? `<b>${kmMetin('Kutuları tek tek okutabilirsiniz.')}</b> ${kmMetin('Bu bağlantıda sürekli açık kamera kullanılamaz.')}`
        : `<b>${kmMetin('Kamera yalnız güvenli bağlantıda açılır.')}</b> ${kmMetin('Eczam uygulamasını ya da https adresini kullanın.')}`,
      diger: `<b>${kmMetin('Kamera açılamadı.')}</b> ${esc(e && e.message)}`
    }[tur];
    yer.classList.add('kapali');
    yer.innerHTML = `<div class="rs-kamera-hata" role="alert">${metin}<p>${kmMetin('Bu arada kodları elle girebilirsiniz.')}</p>
      <div class="rs-kamera-hata-dugmeler">
        ${tekTek ? `<button type="button" class="hap siyah" id="rs-kamera-tek">${kmMetin('Barkod tara')}</button>`
          : `<button type="button" class="hap siyah" id="rs-kamera-tekrar">${kmMetin('Tekrar dene')}</button>`}
        ${elleAc ? `<button type="button" class="hap" id="rs-kamera-elle">${kmMetin('Elle giriş')}</button>` : ''}
      </div></div>`;
    if (tekTek) {
      $('#rs-kamera-tek').onclick = async (olay) => {
        const dugme = olay.currentTarget;
        dugme.disabled = true;
        try {
          const metin = await tekTek();
          if (metin && dugme.isConnected) aktif?.tekOku(metin);
        } catch (hata) { toast(cevir(hata.message)); } finally { dugme.disabled = false; }
      };
    } else $('#rs-kamera-tekrar').onclick = () => aktif && aktif.kameraAc();
    const elleBtn = $('#rs-kamera-elle');
    if (elleBtn && elleAc) elleBtn.onclick = () => elleAc();
  }

  async function taraEkrani(params) {
    aktifTemizle();
    const anahtar = params.get('t') || '';
    const tamEkran = M.karekodMenuAcik !== false && params.get('gorunum') !== 'eski';
    const hedef = location.hash;
    await arkaPlaniDurdur(anahtar);
    const taslak = anahtar ? await depo().oku(anahtar).catch(() => null) : null;
    if (location.hash !== hedef) return;
    if (!taslak || !C.taslakKapsamaUygunMu(taslak, aktifKapsam())) {
      location.hash = tamEkran ? '#/tara' : '#/raf-sayim';
      return;
    }
    if (taslak.kapali) {
      toast('Bu sayım kapanmış');
      location.hash = tamEkran ? '#/tara' : '#/raf-sayim';
      return;
    }
    if (taslak.bolum.durum === 'bitti') {
      location.hash = tamEkran ? rafOzetYolu(taslak)
        : C.esitlemeBekliyor(taslak) ? '#/raf-sayim' : '#/raf-sayim-sonuc?id=' + taslak.sayim_id;
      return;
    }
    if (taslak.bolum.raf_ac && !taslak.bolum.sunucu_id) {
      const { hata } = await esitle(taslak);
      if (location.hash !== hedef || !C.taslakKapsamaUygunMu(taslak, aktifKapsam())) return;
      if (hata || !taslak.bolum.sunucu_id) {
        if (['RAF_BASKA_CIHAZ', 'RAF_ZATEN_VAR'].includes(hata?.kod) && !taslak.okumalar.length) await depo().sil(taslak.anahtar);
        if (location.hash !== hedef) return;
        toast(cevir(hata?.message || 'Sayım bilgisi alınamadı'));
        location.hash = kmYol('raflar');
        return;
      }
    }
    const ayar = taramaAyari();
    const ek = rafEkleri(ayar);
    const geriBildirim = {
      ses: ayar.ses !== false,
      titresim: ayar.titresim !== false,
      sessiz: Boolean(ayar.sessiz),
      ...(ek('geriBildirim') ? { sesSeviyesi: ayar.sesSeviyesi, titresimDeseni: ayar.titresimDeseni } : {})
    };
    let taramaModu = ['coklu', 'tekli', 'manuel'].includes(ayar.mod) ? ayar.mod : 'coklu';
    const ayariSakla = () => yerelYaz(KM_AYAR, { ...ayar, sessiz: geriBildirim.sessiz, mod: taramaModu });

    if (tamEkran) {
      cerceve('Raf sayımı', 'tara', `<section class="rs-ekran rs-tam${ek('solEl') ? ' rs-sol-el' : ''}${ek('yuksekKontrast') ? ' rs-yuksek-kontrast' : ''}" aria-label="${kmMetin('Raf sayımı kamerası')}">
        <div class="rs-kamera rs-tam-kamera" id="rs-kamera">
          <div class="rs-kamera-mesaj" id="rs-kamera-mesaj">${kmMetin('Kamera hazırlanıyor…')}</div>
          <div class="rs-odak-halka" id="rs-odak-halka" hidden aria-hidden="true"></div>
        </div>
        <div class="rs-tam-ust">
          <div class="rs-ust rs-tam-bar">
            <a class="rs-yuvarlak" id="rs-geri-menu" href="${params.get('geri') === 'ozet' ? rafOzetYolu(taslak) : '#/tara'}"
              aria-label="${kmMetin(params.get('geri') === 'ozet' ? 'Raf özeti' : 'Karekod menüsü')}">${kmIkon('geri')}</a>
            <div class="rs-tam-baslik">
              <b id="rs-raf-adi">${esc(taslak.bolum.ad)}</b>
              <small><span id="rs-mod-etiket">${kmMetin(TARAMA_MODLARI[taramaModu])}</span> · <span class="rs-ag" id="rs-ag" role="status" aria-live="polite"></span></small>
            </div>
            <div class="rs-tam-sag">
              <button type="button" class="rs-yuvarlak" id="rs-fener" aria-label="${kmMetin('Fener')}" aria-pressed="false" hidden>${kmIkon('fener')}</button>
              <button type="button" class="rs-yuvarlak" id="rs-sessiz" aria-label="${kmMetin(geriBildirim.sessiz ? 'Sesi aç' : 'Sessiz mod')}" aria-pressed="${geriBildirim.sessiz}">${kmIkon(geriBildirim.sessiz ? 'sessiz' : 'ses')}</button>
            </div>
          </div>
          ${kameraSayaclari(true)}
          ${ek('saglik') ? '<div class="rs-saglik" id="rs-saglik" role="status"></div>' : ''}
          <div class="rs-uyari" id="rs-uyari" role="status" aria-live="polite" hidden></div>
          <div class="kart rs-kayit-hata" id="rs-kayit-hata" role="alert" hidden></div>
        </div>
        <div class="rs-tam-alt">
          <div class="rs-zoom" id="rs-zoom" hidden role="group" aria-label="${kmMetin('Yakınlaştırma')}"></div>
          <div class="rs-arac-cubuk">
            <button type="button" class="rs-yuvarlak" id="rs-geri-al" aria-label="${kmMetin('Son işlemi geri al')}">${kmIkon('iade')}</button>
            <div class="rs-arac-orta">
              <button type="button" class="rs-mod-hap" id="rs-mod-dugme">${kmIkon('odak')}<span>${kmMetin(TARAMA_MODLARI[taramaModu])}</span></button>
              <button type="button" class="rs-mod-hap rs-manuel-btn" id="rs-manuel-tara" ${taramaModu === 'manuel' ? '' : 'hidden'}>${kmMetin('Şimdi tara')}</button>
              ${ek('manuelKontrol') ? `<a class="rs-yuvarlak" href="${rafOzetYolu(taslak)}&amp;manuel=1"
                aria-label="${kmMetin(EK_AYARLAR.manuelKontrol)}">${kmIkon('not')}</a>` : ''}
            </div>
            <button type="button" class="rs-yuvarlak" id="rs-elle-ac" aria-label="${kmMetin('Elle giriş')}">${kmIkon('klavye')}</button>
          </div>
          <div class="rs-son rs-cam-kart" id="rs-son" role="button" tabindex="0" aria-label="${kmMetin('Son okunan ürün ayrıntısı')}"></div>
          <div class="rs-sayaclar" id="rs-sayaclar"></div>
          <div class="rs-alt-cubuk">
            <a class="rs-yan-dugme" id="rs-liste-git" href="${rafOzetYolu(taslak)}">${kmIkon('liste')}<span>${kmMetin('Liste')}</span></a>
            <button type="button" class="rs-duraklat-ana" id="rs-duraklat">${kmIkon('duraklat')}<span>${kmMetin('Duraklat')}</span></button>
            <button type="button" class="rs-yan-dugme" id="rs-bitir">${kmIkon('onay')}<span>${kmMetin('Rafı bitir')}</span></button>
          </div>
        </div>
      </section>`, { tamEkranKamera: true });
    } else {
      cerceve('Raf sayımı', 'tara', `<section class="rs-ekran" aria-label="Raf sayımı kamerası">
        <div class="rs-ust"><div><b>${esc(taslak.bolum.ad)}</b><small>Sayım #${taslak.sayim_id}</small></div><span class="rs-ag" id="rs-ag" role="status" aria-live="polite"></span></div>
        ${kameraSayaclari(false)}
        <div class="kart rs-kayit-hata" id="rs-kayit-hata" role="alert" hidden></div>
        <div class="rs-kamera" id="rs-kamera">
          <div class="rs-kamera-mesaj" id="rs-kamera-mesaj">Kamera hazırlanıyor…</div>
          <div class="rs-arac"><button type="button" class="hap" id="rs-fener" hidden>Fener</button><button type="button" class="hap" id="rs-odak" hidden>Odakla</button></div>
        </div>
        <div class="kart rs-son" id="rs-son" role="status" aria-live="polite"></div>
        <div class="rs-sayaclar" id="rs-sayaclar"></div>
        <form id="rs-elle" class="rs-elle"><input class="alan" id="rs-elle-kod" placeholder="Karekod veya barkodu elle girin" aria-label="Elle kod" autocomplete="off" />
          <button class="hap" type="submit">Ekle</button></form>
        <div class="rs-dugmeler"><button type="button" class="hap" id="rs-duraklat">Duraklat</button><button type="button" class="hap rs-bitir" id="rs-bitir">Bitir ve kaydet</button></div>
        <a class="rs-geri" href="#/raf-sayim">Taslaklara dön</a>
      </section>`, { geri: true });
    }
    if (!geriBildirim.sessiz && geriBildirim.ses) document.addEventListener('pointerdown', T.sesHazirla, { once: true });
    const bildir = (tur) => T.bildir(tur, geriBildirim);
    const ekranKoku = $('.rs-ekran');
    const ekranSahibi = sahip();
    const canli = () => ekranKoku.isConnected && sahip() === ekranSahibi;
    const kameraMesaji = (metin) => {
      const m = $('#rs-kamera-mesaj');
      if (!m) return;
      m.hidden = !metin;
      if (metin) m.textContent = metin;
    };
    const kaliteUyariGoster = (bilgi) => {
      const u = $('#rs-uyari');
      if (!u) return;
      if (!bilgi || duraklatildi) {
        u.hidden = true;
        u.textContent = '';
        return;
      }
      u.hidden = false;
      u.innerHTML = `<span aria-hidden="true">${esc(bilgi.simge)}</span> ${esc(cevir(bilgi.metin))}`;
    };

    // Kalıcı yazım: üst üste okumalar tek yazıma toplanır, sıra korunur.
    // Yazma başarısız olursa veya kalıcı depo yoksa tarama güvenli durdurulur.
    let yaziliyor = null;
    let sonrakiYazim = null;
    let kayitHatasi = depo().kalici === false ? Object.assign(new Error('Telefonda kalıcı depolama kullanılamıyor'), { kod: 'KALICI_DEPO_YOK' }) : null;
    let kayitDurduruldu = Boolean(kayitHatasi);
    let duraklatildi = false;
    let arkaPlanaGecti = false;
    let sunucuDurumu = !navigator.onLine ? 'yanit_yok' : (M.sunucuBagliMi?.() ? 'bagli' : 'belirsiz');

    const taramayiKilitle = (kilitli) => {
      const elleGirdi = $('#rs-elle-kod');
      const elleDugme = $('#rs-elle button[type="submit"]');
      const elleAc = $('#rs-elle-ac');
      const duraklatDugme = $('#rs-duraklat');
      const geriAlDugme = $('#rs-geri-al');
      if (elleGirdi) elleGirdi.disabled = kilitli;
      if (elleDugme) elleDugme.disabled = kilitli;
      if (elleAc) elleAc.disabled = kilitli;
      if (duraklatDugme) duraklatDugme.disabled = kilitli;
      if (geriAlDugme) geriAlDugme.disabled = kilitli;
    };

    const kayitHatasiGoster = (o = C.ozet(taslak)) => {
      const kutu = $('#rs-kayit-hata');
      if (!kutu) return;
      if (!kayitHatasi) {
        if (!kutu.hidden) {
          kutu.hidden = true;
          kutu.innerHTML = '';
        }
        taramayiKilitle(false);
        return;
      }
      const sinif = C.depoHataSinifla(kayitHatasi);
      const bekleyenYazim = o.okundu;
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

    let sonSayaclarHtml = null;
    const guncelle = () => {
      if (!canli()) return;
      const o = C.ozet(taslak);
      for (const durum of Object.keys(C.SAYAC_DURUMLARI)) {
        const adet = $(durum === 'onayli' ? '#rs-adet' : '#rs-' + durum);
        if (adet && adet.textContent !== String(o[durum])) adet.textContent = o[durum];
      }
      const kontrolKutu = $('#rs-kontrol-kutu');
      if (kontrolKutu) kontrolKutu.hidden = o.kontrol <= 0;
      const cip = (n, metin, sinif = '') => (n ? `<span class="rozet ${sinif}">${cevir(metin)} ${n}</span>` : '');
      const sayaclarHtml = [
        cip(o.seri_yok, 'Seri numarasız'), cip(o.skt_gecmis, 'SKT geçmiş', 'kirmizi'), cip(o.skt_yakin, 'SKT yakın', 'sari')
      ].join('');
      if (sayaclarHtml !== sonSayaclarHtml) {
        sonSayaclarHtml = sayaclarHtml;
        $('#rs-sayaclar').innerHTML = sayaclarHtml;
      }
      const ag = $('#rs-ag');
      let agMetin;
      let agDurum;
      if (kayitHatasi || depo().kalici === false) {
        agMetin = cevir(depo().kalici === false ? 'Telefona kalıcı kayıt yok' : 'Telefona kaydedilemedi');
        agDurum = 'hata';
      } else if (o.okundu) {
        agMetin = cevir('Telefona kaydediliyor');
        agDurum = 'gonderiliyor';
      } else if (o.bekleyen) {
        if (!navigator.onLine) {
          agMetin = cevir('Çevrimdışı · telefonda');
          agDurum = 'cevrimdisi';
        } else if (sunucuDurumu === 'yanit_yok') {
          agMetin = cevir('Sunucu yanıt vermiyor · telefonda');
          agDurum = 'cevrimdisi';
        } else if (sunucuDurumu === 'bagli') {
          agMetin = cevir('Sunucu onayı bekleniyor');
          agDurum = 'gonderiliyor';
        } else {
          agMetin = cevir('Sunucu yanıtı bekleniyor');
          agDurum = 'belirsiz';
        }
      } else if (taslak.bolum.durum === 'bitti' && C.esitlemeBekliyor(taslak)) {
        agMetin = cevir('Raf kapanışı için sunucu onayı bekleniyor');
        agDurum = !navigator.onLine ? 'cevrimdisi' : 'gonderiliyor';
      } else if (!navigator.onLine || sunucuDurumu === 'yanit_yok') {
        agMetin = cevir('Sunucu yanıt vermiyor');
        agDurum = 'cevrimdisi';
      } else {
        agMetin = cevir(tamEkran ? 'Bağlı' : 'Bekleyen kutu yok');
        agDurum = 'tamam';
      }
      if (ag.textContent !== agMetin) ag.textContent = agMetin;
      if (ag.dataset.durum !== agDurum) ag.dataset.durum = agDurum;
      const saglik = $('#rs-saglik');
      if (saglik) {
        const durumlar = [
          sunucuDurumu === 'bagli' && navigator.onLine ? '✓ ' + cevir('Sunucu yanıt verdi') : '○ ' + cevir('Sunucu bağlantısı doğrulanmadı'),
          kamera?.saglik?.() ? '✓ ' + cevir('Kamera hazır') : '○ ' + cevir('Kamera hazır değil'),
          kayitDurduruldu ? '! ' + cevir('Yerel kayıt hatası') : ''
        ].filter(Boolean);
        const metin = durumlar.join(' · ');
        if (saglik.textContent !== metin) saglik.textContent = metin;
      }
      kayitHatasiGoster(o);
      if (tamEkran) {
        const rafBasligi = $('#rs-raf-adi');
        if (rafBasligi && rafBasligi.textContent !== taslak.bolum.ad) rafBasligi.textContent = taslak.bolum.ad;
      }
      const son = $('#rs-son');
      const sonOkuma = (son && son.dataset.okuma && C.okumaBul(taslak, son.dataset.okuma))
        || taslak.okumalar[taslak.okumalar.length - 1] || null;
      sonKarti(sonOkuma, Boolean(sonOkuma && son?.dataset.okuma === sonOkuma.id && son.dataset.tekrar === 'true'), { taslak, tamEkran });
    };

    let esYaziliyor = false;
    let sonCakismaMesaji = '';
    const cihazDurumuBildir = (gonderimDurumu = null, sonHata = null) => {
      if (!canli() || !navigator.onLine) return;
      let cihazId = taslak.bolum.cihaz_id;
      if (!cihazId) {
        try { cihazId = cihazKimligi(); taslak.bolum.cihaz_id = cihazId; } catch { return; }
      }
      const o = C.ozet(taslak);
      const durum = gonderimDurumu || (o.bekleyen > 0 ? (esYaziliyor ? 'gonderiliyor' : 'bekliyor') : 'hazir');
      post(`/api/raf-sayim/${taslak.sayim_id}/cihaz-durum`, {
        cihaz_id: cihazId,
        cihaz_adi: taslak.bolum.cihaz_adi || cihazAdi(),
        bolum_istemci_id: taslak.bolum.istemci_id,
        bekleyen_sayisi: o.bekleyen,
        gonderim_durumu: durum,
        ...(sonHata ? { son_hata: String(sonHata).slice(0, 160) } : {})
      }).then(() => {
        if (!ek('saglik') || !canli() || !navigator.onLine) return;
        sunucuDurumu = 'bagli';
        guncelle();
      }).catch(() => {});
    };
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
          if (!r.hata.cevrimdisi) {
            toast(r.hata.message);
            cihazDurumuBildir('hata', r.hata.message);
          }
        } else if (r.sunucuYaniti) {
          sunucuDurumu = 'bagli';
          const cakisma = (taslak.bolum.son_uyarilar || []).find((u) => u.kod === 'AYNI_RAF_CAKISMA');
          if (cakisma && cakisma.mesaj !== sonCakismaMesaji) {
            sonCakismaMesaji = cakisma.mesaj;
            kaliteUyariGoster({ simge: '!', metin: cakisma.mesaj });
            toast(`! ${cakisma.mesaj}`);
          }
        }
        if (taslak.kapali) {
          toast('Sayım kapanmış; bu taslaktaki okumalar gönderilemedi');
          location.hash = tamEkran ? '#/tara' : '#/raf-sayim';
          return;
        }
        let paketBildirim = null;
        for (const x of taslak.okumalar) {
          if (!x.sonuc || once.has(x.id)) continue;
          const durum = C.kutuDurumu(x);
          const tur = durum === 'onayli' ? 'yeni' : durum === 'tekrar' ? 'zaten' : 'uyari';
          if (tur === 'uyari' || (tur === 'yeni' && paketBildirim !== 'uyari') || !paketBildirim) paketBildirim = tur;
        }
        if (paketBildirim) bildir(paketBildirim);
        const yanlisRaf = ek('yanlisRaf') && taslak.okumalar.find((x) => !once.has(x.id) && x.sonuc?.raf_uyarisi);
        if (yanlisRaf) toast(`! ${cevir(EK_AYARLAR.yanlisRaf)} · ${cevir('Beklenen raf')} ${yanlisRaf.sonuc.raf_uyarisi.beklenen_raf}`);
        const yenidenSay = taslak.okumalar.find((x) => !once.has(x.id) && x.sonuc?.yeniden_sayim_mesaji);
        if (yenidenSay) {
          kaliteUyariGoster({ simge: '!', metin: yenidenSay.sonuc.yeniden_sayim_mesaji });
          toast(`! ${yenidenSay.sonuc.yeniden_sayim_mesaji}`);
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
      if ((durum === 'onayli' || durum === 'okundu' || durum === 'kaydedildi') &&
          (o.skt_durumu === 'yakin' || o.skt_durumu === 'gecmis')) {
        return 'skt_uyari';
      }
      return durum === 'okundu' || durum === 'kaydedildi' ? 'bekleyen' : durum;
    };
    let adetPerdesi;
    let sonSerisiz;
    const incelemeId = params.get('inceleme');
    let rafEtiketiAraniyor = false;
    let sonRafEtiketi = null;
    let buRafEtiketi = taslak.bolum.raf_etiketi_id;
    async function etiketleRafDegistir(id) {
      rafEtiketiAraniyor = true;
      const kapsam = sahip();
      try {
        const raf = await rafEtiketiGetir(id);
        if (!canli() || sahip() !== kapsam || location.hash !== hedef || duraklatildi) return;
        if (rafAdiKarsilastir(raf.ad) === rafAdiKarsilastir(taslak.bolum.ad)) {
          buRafEtiketi = id;
          return;
        }
        kamerayiKapat();
        await kaydet();
        if (!canli() || sahip() !== kapsam || location.hash !== hedef) return;
        arkaPlaniBaslat(taslak);
        location.hash = kmYol('yeni') + '&etiket=' + encodeURIComponent(id);
      } catch (err) {
        if (canli() && sahip() === kapsam && location.hash === hedef) {
          if (err.kod === 'RAF_ETIKETI_KAPALI') rafEtiketleriAcik = false;
          else toast(cevir(err.message));
        }
      } finally {
        rafEtiketiAraniyor = false;
      }
    }
    function yeniOkumayiGoster(okumalar) {
      const liste = Array.isArray(okumalar) ? okumalar : [okumalar];
      const son = liste[liste.length - 1];
      if (!son) return;
      sonKarti(son, false, { taslak, tamEkran });
      yereldeAdBul(son.gtin).then((ad) => {
        if (!canli() || kayitDurduruldu || !ad) return;
        let yazildi = false;
        for (const o of liste) if (C.okumaAdiYaz(taslak, o, ad)) yazildi = true;
        if (yazildi) kaydet().catch(() => {});
      });
      kaydet().catch(() => {});
      esitlePlanla();
      guncelle();
    }

    function adetDogrulamaAc(ham) {
      adetPerdesi = rafPerde(cevir('Serisiz kutu adedini doğrula'), `<p>${kmMetin('Barkod')} · ${esc(ham)}</p>
        <form class="ro-gerekce">
          ${adetAlani('Adet', 1, 1, C.ELLE_ADET_SINIRI)}
          <button class="ro-dugme ro-birincil" type="submit">${kmMetin('Adedi onayla')}</button>
        </form>`);
      const perde = adetPerdesi;
      const girdi = adetDugmeleriniBagla(perde);
      $('form', perde).onsubmit = (e) => {
        e.preventDefault();
        if (!canli() || kayitDurduruldu) return;
        const adet = adetOku(girdi);
        if (Number.isNaN(adet)) return;
        const okumalar = C.serisizAdetEkle(taslak, ham, adet);
        if (!okumalar.length) return;
        yeniOkumayiGoster(okumalar);
        perde.remove();
      };
    }

    const isle = (metinler, { elle = false } = {}) => {
      const simdi = Date.now();
      const engelli = adetPerdesi?.isConnected;
      if (engelli && metinler.includes(sonSerisiz?.ham)) sonSerisiz.zaman = simdi;
      if (engelli || kayitDurduruldu || taslak.bolum.durum === 'bitti') return metinler.map(() => 'yoksay');
      if (tamEkran && rafEtiketleriAcik) {
        const etiketler = new Set(metinler.filter(GS1.rafEtiketiMi));
        const diger = [...etiketler].find((kod) => !buRafEtiketi || GS1.rafEtiketiCoz(kod) !== buRafEtiketi);
        if (diger && !rafEtiketiAraniyor && (elle || sonRafEtiketi?.kod !== diger || simdi - sonRafEtiketi.zaman >= 2500)) {
          sonRafEtiketi = { kod: diger, zaman: simdi };
          const id = GS1.rafEtiketiCoz(diger);
          if (etiketler.size > 1) toast(cevir('Bir seferde yalnız bir raf etiketi okutun.'));
          else if (id) etiketleRafDegistir(id);
          else if (elle) toast(cevir('Raf etiketi okunamadı. Raf adını elle girebilirsiniz.'));
        }
        // Başka raf etiketiyle aynı karedeki kutuları önceki rafa yazma.
        if (diger || rafEtiketiAraniyor) return metinler.map(() => 'yoksay');
      }
      let adetIstegi;
      let sonGosterilen = null;
      let sonTekrar = false;
      let degisti = false;
      let esitleGerekli = false;
      let bildirimTuru = null;
      const yeniOkumalar = [];
      const bas = performance.now();
      const durumlar = metinler.map((metin) => {
        const r = C.okumaEkle(taslak, metin, { elle, simdi, adetDogrula: tamEkran,
          yenidenOkumaId: tamEkran && /^[A-Za-z0-9._-]{8,64}$/.test(incelemeId || '') ? incelemeId : null });
        if (r.durum === 'adet_gerekli') {
          const ayni = sonSerisiz?.ham === metin && simdi - sonSerisiz.zaman < C.SERISIZ_BEKLEME;
          if (ayni) sonSerisiz.zaman = simdi;
          if (elle || !ayni) adetIstegi ??= metin;
          return 'yoksay';
        }
        if (r.durum === 'kontrol') {
          if (r.yeni) {
            sonGosterilen = r.okuma;
            sonTekrar = false;
            degisti = true;
            bildirimTuru = 'uyari';
          }
          return 'kontrol';
        }
        if (r.durum === 'yeni') {
          sonGosterilen = r.okuma;
          sonTekrar = false;
          degisti = true;
          esitleGerekli = true;
          yeniOkumalar.push(r.okuma);
          return kameraDurumu(r.okuma);
        }
        if (r.durum === 'zaten') {
          if (r.bildir) {
            sonGosterilen = r.okuma;
            sonTekrar = true;
            degisti = true;
            if (!bildirimTuru) bildirimTuru = 'zaten';
            return 'tekrar';
          }
          return kameraDurumu(r.okuma);
        }
        if (r.durum === 'bekle') return 'yoksay';
        if (r.durum === 'raf_etiketi') return 'yoksay';
        if (r.durum === 'bozuk') {
          if (elle) toast('Karekod okunamadı; kodu kontrol edin');
          return 'kontrol';
        }
        if (elle) toast('Bu kod ilaç karekodu ya da barkodu değil');
        return 'yoksay';
      });
      if (degisti) {
        if (sonGosterilen) sonKarti(sonGosterilen, sonTekrar, { taslak, tamEkran });
        if (bildirimTuru) bildir(bildirimTuru);
        for (const o of yeniOkumalar) {
          yereldeAdBul(o.gtin).then((ad) => {
            if (canli() && !kayitDurduruldu && C.okumaAdiYaz(taslak, o, ad)) {
              kaydet().catch(() => {});
            }
          });
        }
        kaydet().catch(() => {});
        if (esitleGerekli) esitlePlanla();
        guncelle();
        olcum.ekle('geri_bildirim', performance.now() - bas);
      }
      if (adetIstegi) {
        sonSerisiz = { ham: adetIstegi, zaman: simdi };
        adetDogrulamaAc(adetIstegi);
      }
      return durumlar;
    };

    function elleGirisAc() {
      if (kayitDurduruldu) return;
      const perde = sayfaAc(`<h2>${kmMetin('Elle giriş')}</h2>
        <p class="rs-alt">${kmMetin('Karekod veya barkodu yapıştırın ya da yazın.')}</p>
        <form id="rs-elle-modal" class="rs-elle-modal">
          <input class="alan" id="rs-elle-modal-kod" placeholder="${kmMetin('Karekod veya barkodu elle girin')}" aria-label="${kmMetin('Elle kod')}" autocomplete="off" required />
          <button class="hap siyah" type="submit">${kmMetin('Ekle')}</button>
        </form>`);
      const girdi = $('#rs-elle-modal-kod', perde);
      girdi?.focus();
      const form = $('#rs-elle-modal', perde);
      if (form) form.onsubmit = (e) => {
        e.preventDefault();
        const v = girdi.value.trim();
        if (!v) return;
        isle([v], { elle: true });
        girdi.value = '';
        perde.remove();
      };
    }

    function sonIslemiGeriAl(hedefOkuma = null) {
      if (kayitDurduruldu) return;
      const okuma = hedefOkuma || taslak.okumalar[taslak.okumalar.length - 1];
      if (!okuma) return toast(cevir('Geri alınacak okuma yok'));
      const ad = okuma.sonuc?.ilac_adi || okuma.ilac_adi || okuma.gtin || cevir('İncelenecek karekod');
      const sunucuda = Boolean(okuma.gonderildi && okuma.sonuc && !okuma.yerel_kontrol);
      const yetkili = ['admin', 'eczaci'].includes(oturum.kullanici?.rol);
      if (sunucuda && !yetkili) {
        return toast(cevir('Onaylanmış kutuyu yalnızca yetkili geri alabilir'));
      }
      const perde = sayfaAc(`<h2>${kmMetin('Son işlemi geri al')}</h2>
        <p class="rs-alt">${esc(ad)}${okuma.parti_no ? ' · Parti ' + esc(okuma.parti_no) : ''}${okuma.seri_no ? ' · Seri ' + esc(okuma.seri_no) : ''}</p>
        <form id="rs-geri-al-form">
          <label class="etiket" for="rs-geri-gerekce">${kmMetin('Gerekçe')}</label>
          <input class="alan" id="rs-geri-gerekce" minlength="3" maxlength="300" required placeholder="${kmMetin('ör. Yanlış raftan okutuldu')}" autocomplete="off" />
          <button class="hap siyah" type="submit" style="margin-top:12px">${kmMetin('Geri al')}</button>
        </form>`);
      const girdi = $('#rs-geri-gerekce', perde);
      girdi?.focus();
      $('#rs-geri-al-form', perde).onsubmit = async (e) => {
        e.preventDefault();
        const gerekce = girdi.value.trim();
        if (gerekce.length < 3) return toast(cevir('Geri alma gerekçesi en az 3 karakter olmalı'));
        const dugme = $('button[type="submit"]', perde);
        dugme.disabled = true;
        try {
          if (sunucuda) {
            const ilacId = okuma.sonuc?.ilac_id;
            if (!ilacId) throw new Error(cevir('Onaylanmış kutu bilgisi eksik'));
            await post(`/api/raf-sayim/${taslak.sayim_id}/geri-al`, {
              ilac_id: ilacId, okuma_id: okuma.id, bolum_id: taslak.bolum.sunucu_id, gerekce
            });
            C.okumaGeriAl(taslak, okuma.id, { gerekce, sunucuOnayli: true });
          } else {
            const sonuc = C.okumaGeriAl(taslak, okuma.id, { gerekce });
            if (sonuc.durum === 'gonderim_bekleniyor') throw new Error(cevir('Geri almadan önce bekleyen kutuları gönderin'));
            if (sonuc.durum !== 'yerel_geri_alindi') throw new Error(cevir('Okuma geri alınamadı'));
          }
          await kaydet();
          perde.remove();
          guncelle();
          toast(cevir('İşlem geri alındı'));
        } catch (err) {
          toast(err.message);
          dugme.disabled = false;
        }
      };
    }

    function sonOkumaAyrintisi() {
      const son = $('#rs-son');
      const okuma = son?.dataset.okuma && C.okumaBul(taslak, son.dataset.okuma);
      if (!okuma) return;
      const ad = okuma.sonuc?.ilac_adi || okuma.ilac_adi || (okuma.gtin ? 'GTIN ' + okuma.gtin : cevir('İncelenecek karekod'));
      const durum = C.kutuDurumu(okuma);
      const { ad: durumAdi, simge } = C.SAYAC_DURUMLARI[durum] || C.SAYAC_DURUMLARI.bekleyen;
      const skt = SKT_ROZET[okuma.skt_durumu];
      const raftaOnayli = C.raftaOnayliAdet(taslak, okuma);
      const perde = sayfaAc(`<h2>${esc(ad)}</h2>
        <div class="kart liste-kart">
          <div class="satir"><div class="ad">${kmMetin('Durum')}</div><b><span aria-hidden="true">${simge}</span> ${esc(cevir(durumAdi))}</b></div>
          <div class="satir"><div class="ad">${kmMetin('Bu raftaki onaylı adet')}</div><b>${raftaOnayli}</b></div>
          ${okuma.parti_no ? `<div class="satir"><div class="ad">Parti</div><b>${esc(okuma.parti_no)}</b></div>` : ''}
          ${okuma.skt ? `<div class="satir"><div class="ad">SKT</div><b>${esc(tarihKisa(okuma.skt))}${skt ? ' · ' + esc(cevir(skt[1])) : ''}</b></div>` : ''}
          ${okuma.seri_no ? `<div class="satir"><div class="ad">Seri</div><b>${esc(okuma.seri_no)}</b></div>` : ''}
          ${okuma.gtin ? `<div class="satir"><div class="ad">GTIN / Barkod</div><b>${esc(okuma.gtin)}</b></div>` : ''}
        </div>
        ${ek('sonOn') ? rafDugme('rs-son-on', EK_AYARLAR.sonOn, 'liste') : ''}
        <button type="button" class="hap" id="rs-ayrinti-geri-al" style="margin-top:12px;width:100%">${kmMetin('Bu okumayı gerekçeli geri al')}</button>`);
      const sonOn = $('#rs-son-on', perde);
      if (sonOn) sonOn.onclick = () => {
        perde.remove();
        taramaKayitlariniAc(EK_AYARLAR.sonOn, C.rafOzeti(taslak).satirlar.flatMap((s) => s.okumalar), true);
      };
      const btn = $('#rs-ayrinti-geri-al', perde);
      if (btn) btn.onclick = () => { perde.remove(); sonIslemiGeriAl(okuma); };
    }

    function zoomArayuzuKur(k) {
      const kutu = $('#rs-zoom');
      if (!kutu) return;
      if (!k.yakinlastirma) {
        kutu.hidden = true;
        kutu.innerHTML = '';
        return;
      }
      const { min, max } = k.yakinlastirma;
      const secenekler = [1, 1.5, 2, 3].filter((v) => v >= min && v <= max);
      if (!secenekler.includes(min)) secenekler.unshift(Number(min.toFixed(1)));
      const benzersiz = [...new Set(secenekler)].slice(0, 4);
      if (benzersiz.length < 2) {
        kutu.hidden = true;
        return;
      }
      const mevcut = k.yakinlastirma.mevcut();
      kutu.hidden = false;
      kutu.innerHTML = benzersiz.map((v) => {
        const secili = Math.abs(v - mevcut) < 0.15;
        return `<button type="button" class="rs-zoom-hap ${secili ? 'secili' : ''}" aria-pressed="${secili}" data-zoom="${v}">${v}×</button>`;
      }).join('');
      kutu.querySelectorAll('[data-zoom]').forEach((b) => (b.onclick = async () => {
        try {
          const yeni = await k.yakinlastirma.ayarla(Number(b.dataset.zoom));
          kutu.querySelectorAll('[data-zoom]').forEach((x) => {
            const secili = Math.abs(Number(x.dataset.zoom) - yeni) < 0.15;
            x.classList.toggle('secili', secili);
            x.setAttribute('aria-pressed', String(secili));
          });
        } catch { toast(cevir('Yakınlaştırma bu kamerada kullanılamıyor')); }
      }));
    }

    async function kameraAc() {
      kamerayiKapat();
      if (kayitDurduruldu || taslak.bolum.durum === 'bitti') return;
      const yer = $('#rs-kamera');
      if (!yer) return;
      yer.classList.remove('kapali');
      yer.querySelector('.rs-kamera-hata')?.remove();
      if (!$('#rs-kamera-mesaj', yer)) {
        yer.innerHTML = tamEkran
          ? `<div class="rs-kamera-mesaj" id="rs-kamera-mesaj">${kmMetin('Kamera hazırlanıyor…')}</div>
             <div class="rs-odak-halka" id="rs-odak-halka" hidden aria-hidden="true"></div>`
          : `<div class="rs-kamera-mesaj" id="rs-kamera-mesaj">Kamera hazırlanıyor…</div>
             <div class="rs-arac"><button type="button" class="hap" id="rs-fener" hidden>Fener</button><button type="button" class="hap" id="rs-odak" hidden>Odakla</button></div>`;
        guncelle();
      }
      try {
        const k = await T.baslat(yer, {
          okundu: (liste) => isle(liste),
          durumlar: CERCEVE_DURUMLARI,
          mod: taramaModu,
          analizHizi: ayar.analizHizi,
          uyarlanirAnaliz: !tamEkran || ek('analiz'),
          yuksekKontrast: tamEkran && ek('yuksekKontrast'),
          uyari: tamEkran ? kaliteUyariGoster : null
        });
        if (!k) return;
        if (!yer.isConnected || duraklatildi || kayitDurduruldu || taslak.bolum.durum === 'bitti') {
          k.dur();
          return;
        }
        kamera = k;
        guncelle();
        kameraMesaji('');
        yer.dataset.motor = k.motor;
        const fener = $('#rs-fener');
        if (fener) {
          if (k.fener) {
            fener.hidden = false;
            fener.classList.remove('secili');
            fener.setAttribute('aria-pressed', 'false');
            fener.onclick = async () => {
              try {
                const acik = await k.fener();
                fener.classList.toggle('secili', acik);
                fener.setAttribute('aria-pressed', String(acik));
              } catch { toast('Fener bu kamerada kullanılamıyor'); }
            };
          } else {
            fener.hidden = true;
          }
        }
        const odak = $('#rs-odak');
        if (odak) {
          if (k.odakla) {
            odak.hidden = false;
            odak.onclick = () => k.odakla().catch(() => toast('Odaklama bu kamerada desteklenmiyor'));
          } else {
            odak.hidden = true;
          }
        }
        if (tamEkran) zoomArayuzuKur(k);
        // Dokunarak odaklama (yalnız destekleyen cihazlarda)
        yer.onclick = (e) => {
          if (!kamera || !kamera.odakla || duraklatildi) return;
          if (e.target.closest('button, a, input')) return;
          const rect = yer.getBoundingClientRect ? yer.getBoundingClientRect() : null;
          const nx = rect && rect.width ? (e.clientX - rect.left) / rect.width : 0.5;
          const ny = rect && rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
          kamera.odakla(nx, ny).then(() => {
            const halka = $('#rs-odak-halka');
            if (!halka || !rect) return;
            halka.style.left = `${e.clientX - rect.left}px`;
            halka.style.top = `${e.clientY - rect.top}px`;
            halka.hidden = false;
            clearTimeout(halka._t);
            halka._t = setTimeout(() => { halka.hidden = true; }, 750);
          }).catch(() => {});
        };
      } catch (e) {
        const tekTek = T.hataSinifla(e) === 'guvensiz' ? await M.yerelTarayici?.() : null;
        if ($('#rs-kamera')) kameraHatasi(e, { elleAc: tamEkran ? elleGirisAc : null, tekTek });
        guncelle();
      }
    }

    // Ani kapanma, arama gelmesi, ekran kilidi veya arka plana geçmede kamera ve feneri kapat, kaynakları bırak;
    // geri dönünce aynı raf ve sayımla devam et.
    const acilKaydet = () => {
      const ekKayit = !tamEkran || ek('otomatikTaslak');
      if ((sonrakiYazim || (ekKayit && C.ozet(taslak).okundu > 0)) && !kayitDurduruldu) kaydet().catch(() => {});
    };
    const arkaPlanaAl = () => {
      acilKaydet();
      if (kamera) {
        arkaPlanaGecti = true;
        kamerayiKapat();
        const fener = $('#rs-fener');
        if (fener) { fener.classList.remove('secili'); fener.setAttribute('aria-pressed', 'false'); }
      }
    };
    const onPlanaDon = () => {
      if (!canli()) return;
      if (C.esitlemeBekliyor(taslak)) esitlePlanla(0);
      if (arkaPlanaGecti && !duraklatildi && !kayitDurduruldu && taslak.bolum.durum !== 'bitti') {
        arkaPlanaGecti = false;
        kameraAc();
      }
    };
    const gorunurlukDegisti = () => {
      if (document.visibilityState === 'hidden') arkaPlanaAl();
      else onPlanaDon();
    };
    const pencereGosterildi = () => onPlanaDon();
    document.addEventListener('visibilitychange', gorunurlukDegisti);
    window.addEventListener('pagehide', arkaPlanaAl);
    window.addEventListener('pageshow', pencereGosterildi);
    window.addEventListener('blur', arkaPlanaAl);
    window.addEventListener('focus', onPlanaDon);

    const nabizTimer = setInterval(() => {
      if (!arkaPlanaGecti && !duraklatildi && document.visibilityState === 'visible' && navigator.onLine) cihazDurumuBildir();
      if (ek('saglik')) guncelle();
    }, 15000);
    aktif = {
      taslak,
      esitlePlanla,
      kameraAc,
      tekOku: (metin) => isle([metin]),
      onlineOldu: () => {
        sunucuDurumu = 'belirsiz';
        guncelle();
        esZaman.sifirla();
        esitlePlanla(0);
        cihazDurumuBildir('gonderiliyor');
      },
      offlineOldu: () => {
        sunucuDurumu = 'yanit_yok';
        guncelle();
      },
      cevreTemizle: () => {
        clearInterval(nabizTimer);
        esZaman.durdur();
        document.removeEventListener('visibilitychange', gorunurlukDegisti);
        window.removeEventListener('pagehide', arkaPlanaAl);
        window.removeEventListener('pageshow', pencereGosterildi);
        window.removeEventListener('blur', arkaPlanaAl);
        window.removeEventListener('focus', onPlanaDon);
      }
    };
    if (taslak.bolum.durum !== 'acik') taslak.bolum.durum = 'acik';
    guncelle();
    if (!kayitDurduruldu) {
      esitlePlanla(0);
      cihazDurumuBildir();
      kameraAc();
    } else {
      kameraMesaji(cevir('Telefona kalıcı kayıt yok'));
    }

    const elleForm = $('#rs-elle');
    if (elleForm) elleForm.onsubmit = (e) => {
      e.preventDefault();
      if (kayitDurduruldu) return;
      const girdi = $('#rs-elle-kod');
      const v = girdi.value.trim();
      if (!v) return;
      isle([v], { elle: true });
      girdi.value = '';
    };
    const elleAcBtn = $('#rs-elle-ac');
    if (elleAcBtn) elleAcBtn.onclick = elleGirisAc;
    const geriAlBtn = $('#rs-geri-al');
    if (geriAlBtn) geriAlBtn.onclick = () => sonIslemiGeriAl();
    const sonKutu = $('#rs-son');
    if (tamEkran && sonKutu) {
      sonKutu.onclick = sonOkumaAyrintisi;
      sonKutu.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sonOkumaAyrintisi(); } };
    }
    const sessizBtn = $('#rs-sessiz');
    if (sessizBtn) sessizBtn.onclick = () => {
      geriBildirim.sessiz = !geriBildirim.sessiz;
      ayariSakla();
      sessizBtn.setAttribute('aria-pressed', String(geriBildirim.sessiz));
      sessizBtn.setAttribute('aria-label', cevir(geriBildirim.sessiz ? 'Sesi aç' : 'Sessiz mod'));
      sessizBtn.innerHTML = kmIkon(geriBildirim.sessiz ? 'sessiz' : 'ses');
      if (!geriBildirim.sessiz && geriBildirim.ses) T.sesHazirla();
      toast(cevir(geriBildirim.sessiz ? 'Sessiz mod açık' : 'Ses ve titreşim açık'));
    };
    const modDugme = $('#rs-mod-dugme');
    const manuelBtn = $('#rs-manuel-tara');
    if (modDugme) modDugme.onclick = () => {
      const sira = ['coklu', 'tekli', 'manuel'];
      taramaModu = sira[(sira.indexOf(taramaModu) + 1) % sira.length];
      ayariSakla();
      kamera?.modAyarla(taramaModu);
      const etiket = cevir(TARAMA_MODLARI[taramaModu]);
      const ustEtiket = $('#rs-mod-etiket');
      if (ustEtiket) ustEtiket.textContent = etiket;
      const span = $('span', modDugme);
      if (span) span.textContent = etiket;
      if (manuelBtn) manuelBtn.hidden = taramaModu !== 'manuel';
    };
    if (manuelBtn) manuelBtn.onclick = () => {
      if (!kamera || duraklatildi) return;
      kamera.simdiTara().catch(() => {});
    };
    $('#rs-duraklat').onclick = () => {
      if (kayitDurduruldu || taslak.bolum.durum === 'bitti') return;
      duraklatildi = !duraklatildi;
      const dugme = $('#rs-duraklat');
      if (duraklatildi) {
        kamerayiKapat();
        kaliteUyariGoster(null);
        taslak.bolum.durum = 'duraklatildi';
        if (tamEkran) {
          dugme.innerHTML = `${kmIkon('devam')}<span>${kmMetin('Devam et')}</span>`;
          dugme.classList.add('devam');
        } else {
          dugme.textContent = 'Devam et';
        }
        $('#rs-kamera').classList.add('duraklatildi');
        kameraMesaji(cevir('Duraklatıldı'));
      } else {
        taslak.bolum.durum = 'acik';
        if (tamEkran) {
          dugme.innerHTML = `${kmIkon('duraklat')}<span>${kmMetin('Duraklat')}</span>`;
          dugme.classList.remove('devam');
        } else {
          dugme.textContent = 'Duraklat';
        }
        $('#rs-kamera').classList.remove('duraklatildi');
        kameraMesaji(cevir('Kamera hazırlanıyor…'));
        kameraAc();
      }
      kaydet().catch(() => {});
      esitlePlanla(0);
    };
    async function ozeteGit(yol) {
      kamerayiKapat();
      try { await kaydet(); } catch {
        return;
      }
      if (canli()) location.hash = yol;
    }
    const liste = $('#rs-liste-git');
    if (tamEkran && liste) liste.onclick = (e) => {
      e.preventDefault();
      ozeteGit(rafOzetYolu(taslak));
    };
    const geriMenu = $('#rs-geri-menu');
    if (tamEkran && geriMenu && params.get('geri') === 'ozet') geriMenu.onclick = (e) => {
      e.preventDefault();
      ozeteGit(rafOzetYolu(taslak));
    };
    $('#rs-bitir').onclick = async () => {
      if (tamEkran) return ozeteGit(rafOzetYolu(taslak) + '&kapanis=1');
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
      location.hash = tamEkran ? kmYol('raflar') : '#/raf-sayim';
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
    const ek = rafEkleri();
    const oturumKapsami = sahip();
    const kontroller = (await taslaklar()).filter((t) => t.sayim_id === id).flatMap((t) =>
      yerelKontroller(t).map((o) => ({ raf: t.bolum.ad, gtin: o.gtin, neden: C.KONTROL_NEDENLERI[o.sonuc?.durum] })));
    cerceve('Sayım sonucu', 'tara', '<div id="rs-sonuc"><div class="bos-kart">Yükleniyor…</div></div>', { geri: true });
    const kutu = $('#rs-sonuc');
    const canli = () => kutu.isConnected && oturumKapsami === sahip();

    function stokKarsilastirmaAc() {
      const perde = rafPerde(cevir(EK_AYARLAR.stok), `<div id="rs-stok-satirlari"></div>
        ${rafDugme('rs-stok-daha', 'Daha fazla', 'liste')}<p id="rs-stok-durum" role="status"></p>`);
      const liste = $('#rs-stok-satirlari', perde);
      const daha = $('#rs-stok-daha', perde);
      const durumAlani = $('#rs-stok-durum', perde);
      let offset = 0;
      const sonraki = async () => {
        daha.disabled = true;
        durumAlani.textContent = cevir('Yükleniyor…');
        try {
          const v = await get(`/api/raf-sayim/${id}/stok-karsilastirma?offset=${offset}`);
          if (!canli() || !perde.isConnected) return;
          liste.insertAdjacentHTML('beforeend', v.satirlar.map((s) => `<div class="km-kart km-kayit">
            <strong>${esc(s.ad)}</strong><dl class="ro-bilgi">
              ${rafBilgiSatiri('Sayım başındaki stok', s.once)}${rafBilgiSatiri('Sayılan adet', s.sayilan)}
              ${rafBilgiSatiri('Onaydan sonraki stok', s.sonra)}</dl></div>`).join(''));
          offset += v.satirlar.length;
          daha.hidden = !v.daha;
          durumAlani.textContent = offset ? '' : cevir('Bu listede ürün yok');
        } catch (e) {
          if (canli() && perde.isConnected) durumAlani.textContent = e.message;
        } finally { daha.disabled = false; }
      };
      daha.onclick = sonraki;
      sonraki();
    }

    let istek = 0;
    async function yukle(ekle = false) {
      const no = ++istek; // geç gelen eski yanıt yeni listeyi silmez
      const offset = ekle ? satirlar.length : 0;
      try {
        const r = await get(`/api/raf-sayim/${id}/sonuc?` + new URLSearchParams({ durum, q, limit: '100', offset: String(offset) }));
        if (!canli() || no !== istek) return;
        veri = r;
        satirlar = ekle ? satirlar.concat(r.satirlar) : r.satirlar;
        ciz();
      } catch (e) {
        if (canli() && no === istek) kutu.innerHTML = hataKutusu(e.cevrimdisi ? new Error('Sonuç listesi için bağlantı gerekir.') : e);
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
        ${!kor && ek('stok') && veri.stok_karsilastirma_acik && sayim.tur === 'karekod' ?
    rafDugme('rs-stok-karsilastirma', EK_AYARLAR.stok, 'grafik') : ''}
        <div class="cipler" role="tablist" aria-label="Sonuç türü">${sekmeler.map(([k, ad, n]) => `<button type="button" role="tab" class="hap ${k === durum ? 'secili' : ''}" aria-selected="${k === durum}" data-sekme="${k}">${ad} <b>${n}</b></button>`).join('')}</div>
        <input class="alan" id="rs-ara" type="search" placeholder="Ürün adı veya barkod" aria-label="Sonuçlarda ara" value="${esc(q)}" autocomplete="off" />
        <div class="kart liste-kart rs-liste" id="rs-liste">${satirlar.length
          ? satirlar.map((s) => (durum === 'sistemde_yok' ? yokSatiri(s) : urunSatiri(s, kor))).join('')
          : '<div class="bos-kart">Bu listede ürün yok</div>'}</div>
        ${satirlar.length < veri.toplam ? `<button type="button" class="hap" id="rs-daha">Daha fazla (${veri.toplam - satirlar.length})</button>` : ''}
        ${acik && !kor ? `<div class="kart rs-onay"><p>${acikBolum ? `<b>${acikBolum} bölüm hâlâ teslim edilmedi.</b> ` : ''}Onaylayınca yalnız sayılan ürünlerin stoğu düzeltilir; her fark "sayım farkı" hareketi olarak kaydedilir. Sayılmayan ürünlere dokunulmaz.</p>
            ${engeller.length ? `<ul class="rs-alt">${engeller.map((e) => `<li>${esc(e.mesaj)}</li>`).join('')}</ul>` : ''}
            ${(veri.kontroller || []).map((k) => `<div class="km-kart km-kayit"><strong>${esc(k.ilac_adi || k.kod || cevir('Kontrol'))}</strong>
              <small>${esc([k.bolum_adi, k.aciklama].filter(Boolean).join(' · '))}</small>
              <button type="button" class="ro-dugme" data-kontrol-coz="${k.id}">${cevir('Gerekçeyle çöz')}</button></div>`).join('')}
            ${veri.skt_inceleme ? `<p class="rozet sari">${cevir('Stok onayından önce SKT uyarılarını inceleyin.')}</p>` : ''}
            ${(veri.geri_cagirma || []).map((u) => `<p class="rs-alt" role="status"><b>${esc(u)}</b></p>`).join('')}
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
      const stok = $('#rs-stok-karsilastirma');
      if (stok) stok.onclick = stokKarsilastirmaAc;
      kutu.querySelectorAll('[data-urun]').forEach((b) => (b.onclick = () => urunAyrintisi(Number(b.dataset.urun))));
      kutu.querySelectorAll('[data-kod]').forEach((b) => (b.onclick = () => kodAyrintisi(b.dataset.kod)));
      // Raf ekranındaki "Gerekçeli inceleme" raf bitince açılamayabilir; aynı uç buradan da çağrılır
      kutu.querySelectorAll('[data-kontrol-coz]').forEach((b) => (b.onclick = () =>
        gerekceFormu('Gerekçeyle çöz', '', 'Kaydet', async (gerekce) => {
          await post(`/api/raf-sayim/${id}/kontroller/${b.dataset.kontrolCoz}/coz`, { gerekce });
          toast(cevir('Kontrol kaydı çözüldü'));
          await yukle();
        })));
      const onay = $('#rs-onayla');
      if (onay) onay.onclick = async () => {
        const bekleyen = (await taslaklar()).filter((t) => t.sayim_id === id && !t.kapali).reduce((n, t) => n + C.ozet(t).bekleyen, 0);
        const mesaj = `${ozet.sayilan_urun} ürün sayıldı: ${ozet.eksik} eksik, ${ozet.fazla} fazla.${bekleyen ? ` Bu telefonda gönderilmemiş ${bekleyen} okuma var.` : ''} Stoklar sayılan adetlere göre düzeltilecek. Onaylıyor musunuz?`;
        const uyari = veri.skt_inceleme ? cevir(SKT_INCELEME) + ' ' : '';
        const geriCagirma = (veri.geri_cagirma || []).map((u) => u + ' ').join('');
        if (!window.confirm(geriCagirma + uyari + mesaj)) return;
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
      if (!canli()) return;
      const satir = satirlar.find((s) => s.id === ilacId);
      const hizliSayim = d.duzeltilebilir && ek('hizliSayim') && veri.skt_fark_analizi_acik !== false &&
        C.hizliYenidenSayimUygun(satir);
      const perde = sayfaAc(`<h2 style="font-family:var(--font-baslik)">${esc(d.urun.ad)}</h2>
        <p class="rs-alt">Sayılan ${d.urun.sayilan ?? 0}${d.urun.sistem_stok != null ? ' · Sistem ' + d.urun.sistem_stok : ''} · ${esc(d.urun.barkod || '')}</p>
        ${d.seriler.length ? `<h3>Okunan kutular (${d.seriler.length})</h3><div class="kart liste-kart rs-seriler">${d.seriler.map((s) => {
          const skt = SKT_ROZET[s.skt_durumu];
          return `<div class="satir"><div class="ad">Seri ${esc(s.seri_no)}<small>Parti ${esc(s.parti_no || '—')} · ${esc(s.bolum_adi || 'Bölümsüz')} · SKT ${esc(tarihKisa(s.skt))}</small></div>${skt ? `<span class="rozet ${skt[0]}">${cevir(skt[1])}</span>` : ''}</div>`;
        }).join('')}</div>` : ''}
        ${d.seri_yok.length ? `<p class="rs-alt">Seri numarasız okuma: ${d.seri_yok.length} (barkod ${esc(d.seri_yok[0].barkod)})</p>` : ''}
        ${d.duzeltmeler.length ? `<h3>Elle düzeltmeler</h3><div class="kart liste-kart">${d.duzeltmeler.map((x) => `<div class="satir"><div class="ad">${x.onceki ?? '—'} → ${x.yeni}<small>${esc(x.gerekce)} · ${esc(x.kullanici_adi || '')}</small></div></div>`).join('')}</div>` : ''}
        ${hizliSayim ? rafDugme('rs-hizli-sayim', EK_AYARLAR.hizliSayim, 'tara') : ''}
        ${d.duzeltilebilir ? `<form id="rs-duzelt"><label class="etiket" for="rs-d-adet">Doğru adet</label>
          <input class="alan" id="rs-d-adet" type="text" data-sayi="0" inputmode="numeric" autocomplete="off" required value="${d.urun.sayilan ?? ''}" />
          <label class="etiket" for="rs-d-gerekce" style="margin-top:10px">Gerekçe</label>
          <input class="alan" id="rs-d-gerekce" minlength="3" maxlength="300" required placeholder="ör. Arka rafta 2 kutu daha var" autocomplete="off" />
          <button class="hap siyah" type="submit" style="margin-top:12px">Adedi düzelt</button></form>` : ''}`);
      const hizli = $('#rs-hizli-sayim', perde);
      if (hizli) hizli.onclick = () => {
        perde.remove();
        hizliSayimAc(satir);
      };
      const form = $('#rs-duzelt', perde);
      if (form) form.onsubmit = async (e) => {
        e.preventDefault();
        const sayilan = adetOku($('#rs-d-adet', perde), 0, 1000000);
        if (Number.isNaN(sayilan)) return;
        try {
          await post(`/api/raf-sayim/${id}/duzeltme`, { ilac_id: ilacId, sayilan, gerekce: $('#rs-d-gerekce', perde).value.trim() });
          perde.remove();
          toast('Adet düzeltildi');
          yukle();
        } catch (err) {
          toast(err.message);
        }
      };
    }

    function hizliSayimAc(satir) {
      const yol = `/api/raf-sayim/${id}/ikinci-sayim`;
      const perde = rafPerde(cevir(EK_AYARLAR.hizliSayim), `<p>${esc(satir.ad)}</p>
        <form class="km-ayar" id="rs-hizli-form"><label for="rs-hizli-adet">${kmMetin('İkinci sayım adedi')}</label>
          <input class="alan" id="rs-hizli-adet" type="text" data-sayi="0" inputmode="numeric" autocomplete="off" required>
          <button type="submit" class="ro-dugme">${kmMetin('İkinci sayımı kaydet')}</button>
        </form><p role="status" id="rs-hizli-durum"></p>`);
      let baslatildi = satir.ikinci_sayim_durum === 'acik';
      $('#rs-hizli-form', perde).onsubmit = async (e) => {
        e.preventDefault();
        const dugme = e.submitter || $('button[type="submit"]', perde);
        const adet = adetOku($('#rs-hizli-adet', perde), 0, 1000000);
        if (Number.isNaN(adet)) return;
        dugme.disabled = true;
        try {
          if (!baslatildi) {
            await post(yol + '/baslat', { ilac_idler: [satir.id] });
            baslatildi = true;
          }
          if (!canli() || !perde.isConnected) return;
          await post(yol + '/okumalar', { ilac_id: satir.id, sayilan: adet, tamamla: true });
          if (!canli()) return;
          perde.remove();
          toast(cevir('İkinci sayım incelemeye hazır.'));
          yukle();
        } catch (err) {
          if (canli() && perde.isConnected) $('#rs-hizli-durum', perde).textContent = err.message;
        } finally { dugme.disabled = false; }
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

  return { karekod: menuEkrani, 'raf-sayim': girisEkrani, 'raf-sayim-tara': taraEkrani, 'raf-sayim-sonuc': sonucEkrani };
};
