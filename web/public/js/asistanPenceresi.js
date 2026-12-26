window.AsistanPenceresi = {
  baslat(menuSayfalari) {
    const bul = (id) => document.getElementById('asistan-' + id);
    const kok = bul('pencere');
    const panel = bul('panel');
    const ac = bul('ac');
    const kapat = bul('kapat');
    const metin = bul('metin');
    const liste = bul('mesajlar');
    const durum = bul('durum');
    const palet = bul('palet');
    const gonder = bul('gonder');
    const oneriler = bul('oneriler');
    const sayfalar = new Set(menuSayfalari);
    const baglantiYok = "Yapay zekâ bağlantısı kurulmamış. Yönetici, Ayarlar'dan Claude anahtarını girebilir.";
    const yerelMesaji = 'Yerel mod: Stok, satış özeti ve izinli işlemler dış yapay zekâya bağlanmadan kullanılabilir.';
    const serbestMesaji = 'Serbest sohbet açık: bu bilgisayarda yanıtlanamayan sorular yapay zekâ hizmetine gider. Hasta bilgisi yazmayın.';
    const yanitYok = 'Yanıt alınamadı. Biraz sonra tekrar deneyin.';
    const kopukMesaji = 'Eczam’a ulaşılamıyor. Bağlantıyı kontrol edip tekrar deneyin.';
    let mesajlar = [];
    let etkin = false;
    // Bağlantı koptu: anahtar ya da yetki durumu bilinmez, bu yüzden Gönder açık kalır ve gönderirken yeniden sorulur.
    let kopuk = false;
    let yerelKip = false;
    let serbest = false;
    let yaziyor = false;
    let konusma = 0;
    let durumIstegi = 0;
    let onayBaglami;
    const kartZamanlayicilari = new Set();
    const acikKartlar = new Set();

    for (const oge of [ac, kapat, metin, liste, oneriler]) {
      oge.setAttribute('aria-label', WebDil.t(oge.getAttribute('aria-label')));
    }

    function guncelle() {
      gonder.disabled = !(etkin || kopuk) || yaziyor || !metin.value.trim();
      oneriler.hidden = !etkin || liste.childElementCount > 0;
    }

    const baglantiMetni = () => WebDil.t(serbest ? serbestMesaji : yerelKip ? yerelMesaji : etkin ? '' : baglantiYok);

    function kopuklukGoster() {
      kopuk = true;
      durum.textContent = WebDil.t(kopukMesaji);
      guncelle();
    }

    function baglantiGoster(disBaglantiVar, yerelVar = false, serbestAcik = false) {
      kopuk = false;
      serbest = serbestAcik;
      yerelKip = !disBaglantiVar && yerelVar;
      etkin = disBaglantiVar || yerelVar;
      durum.textContent = baglantiMetni();
      guncelle();
    }

    async function baglantiKontrolEt() {
      const istek = ++durumIstegi;
      if (!navigator.onLine) return kopuklukGoster();
      if (!yaziyor) durum.textContent = WebDil.t('Bağlantı kontrol ediliyor…');
      try {
        const sonuc = await Api.get('/api/asistan/durum?pencere=1');
        if (istek === durumIstegi && !yaziyor) baglantiGoster(sonuc.etkin === true, sonuc.yerel === true, sonuc.serbest === true);
      } catch {
        if (istek === durumIstegi && !yaziyor) kopuklukGoster();
      }
    }

    function pencereyiGoster(acik) {
      panel.hidden = !acik;
      ac.setAttribute('aria-expanded', String(acik));
      if (acik) {
        metin.focus();
        baglantiKontrolEt();
      } else {
        ac.focus();
      }
    }

    function mesajEkle(rol, icerik, sayfa, kaynak) {
      const satir = document.createElement('div');
      satir.className = 'asistan-mesaj';
      satir.dataset.rol = rol;
      const yazar = document.createElement('strong');
      yazar.textContent = WebDil.t(rol === 'kullanici' ? 'Siz' : 'Asistan');
      const govde = document.createElement('p');
      govde.textContent = icerik;
      if (kaynak) {
        const etiket = document.createElement('span');
        etiket.className = 'asistan-kaynak';
        etiket.textContent = WebDil.t(kaynak === 'yapay_zeka' ? 'Yapay zekâ hizmeti' : 'Bu bilgisayar');
        yazar.append(' ', etiket);
      }
      satir.append(yazar, govde);
      if (rol === 'asistan' && sayfalar.has(sayfa)) {
        const hedef = document.createElement('button');
        hedef.type = 'button';
        hedef.className = 'ez-dugme ez-dugme--ikincil';
        hedef.textContent = WebDil.t('Sayfayı aç');
        hedef.addEventListener('click', () => { location.hash = sayfa; });
        satir.append(hedef);
      }
      liste.append(satir);
      liste.scrollTop = liste.scrollHeight;
      return satir;
    }

    function dugme(metin, islev, ikincil = true) {
      const oge = document.createElement('button');
      oge.type = 'button';
      oge.className = 'ez-dugme' + (ikincil ? ' ez-dugme--ikincil' : '');
      oge.textContent = WebDil.t(metin);
      oge.addEventListener('click', islev);
      return oge;
    }

    // Tıklanabilir seçenekler: soruyu gönderir ya da ekranı açar.
    function secenekEkle(hedef, secenekler) {
      for (const { etiket, soru, sayfa } of secenekler) {
        if (soru) hedef.append(dugme(etiket, () => soruGonder(soru, WebDil.t(etiket))));
        else if (sayfalar.has(sayfa)) hedef.append(dugme(etiket, () => { location.hash = sayfa; }));
      }
    }

    function tabloEkle(mesaj, { basliklar, satirlar }) {
      const kutu = document.createElement('div');
      kutu.className = 'asistan-tablo';
      kutu.tabIndex = 0;
      kutu.setAttribute('role', 'region');
      kutu.setAttribute('aria-label', WebDil.t('Yanıt tablosu'));
      const tablo = document.createElement('table');
      const bas = tablo.createTHead().insertRow();
      for (const b of basliklar) {
        const th = document.createElement('th');
        th.scope = 'col';
        th.textContent = WebDil.t(b);
        bas.append(th);
      }
      const govde = tablo.createTBody();
      for (const s of satirlar) {
        const satir = govde.insertRow();
        for (const h of s) satir.insertCell().textContent = h;
      }
      kutu.append(tablo);
      mesaj.classList.add('genis');
      mesaj.querySelector('p').after(kutu);
    }

    function yanitEkleri(mesaj, { tablo, secenekler, uyari, ipucu }) {
      if (tablo) tabloEkle(mesaj, tablo);
      if (uyari) {
        const p = document.createElement('p');
        p.className = 'asistan-uyari';
        p.textContent = WebDil.t(uyari);
        mesaj.append(p);
      }
      if (secenekler?.length) {
        const kutu = document.createElement('div');
        kutu.className = 'asistan-secenekler';
        kutu.setAttribute('role', 'group');
        kutu.setAttribute('aria-label', WebDil.t('Seçenekler'));
        secenekEkle(kutu, secenekler);
        mesaj.append(kutu);
      }
      if (ipucu) {
        const p = document.createElement('p');
        p.className = 'asistan-ipucu';
        p.textContent = WebDil.t(ipucu.metin);
        mesaj.append(p);
        if (sayfalar.has(ipucu.sayfa)) mesaj.append(dugme('Ayarları aç', () => { location.hash = ipucu.sayfa + (ipucu.bolum ? `?bolum=${ipucu.bolum}` : ''); }));
      }
    }

    // Ters işlem de onay kartıyla gelir; kayıt sonradan değiştiyse sunucunun nedeni gösterilir.
    function geriAlDugmesi(mesaj, islemNo) {
      const oge = dugme('Geri al', async () => {
        if (oge.disabled || document.getElementById('ekran-kilidi')) return;
        oge.disabled = true;
        try {
          const kart = await Api.post('/api/asistan/geri-al', { islemNo });
          if (mesaj.isConnected) onayKartiEkle(mesaj, [kart], undefined, kart.sunucuZamani);
        } catch (err) {
          if (!mesaj.isConnected) return;
          const p = document.createElement('p');
          p.setAttribute('role', 'alert');
          p.textContent = WebDil.t(err.message);
          mesaj.append(p);
          oge.disabled = err.status === 404 || err.status === 409;
        }
      });
      return oge;
    }

    // "Küçük düzeltmeleri sormadan yap" açıkken yapılmış işler: eski ve yeni değer, yanında geri alma.
    function yapilanlariEkle(mesaj, yapilanlar) {
      if (!yapilanlar?.length) return;
      const kutu = document.createElement('section');
      kutu.className = 'asistan-onay';
      kutu.setAttribute('aria-label', WebDil.t('Yapılan işlemler'));
      for (const { ozet, hedef, fark = [], islemNo } of yapilanlar) {
        const p = document.createElement('p');
        p.textContent = `${[WebDil.t(ozet), hedef].filter(Boolean).join(' · ')} (${fark.map((f) => `${WebDil.t(f.alan)}: ${f.once} → ${f.sonra}`).join('; ')})`;
        kutu.append(p);
        if (islemNo) kutu.append(geriAlDugmesi(mesaj, islemNo));
      }
      mesaj.append(kutu);
    }

    function onayKartiEkle(mesaj, onaylar, grupKimligi, sunucuZamani) {
      if (!Array.isArray(onaylar) || !onaylar.length) return;
      const kart = document.createElement('section');
      kart.className = 'asistan-onay';
      kart.setAttribute('aria-label', WebDil.t('İşlem onayı'));
      const sonuc = document.createElement('p');
      sonuc.setAttribute('role', 'status');
      sonuc.tabIndex = -1;
      const islemler = document.createElement('ul');
      const eylemler = document.createElement('div');
      eylemler.className = 'asistan-onay-eylemleri';
      const sayfaDugmeleri = new Set();
      const coklu = onaylar.length > 1;
      const zamanFarki = performance.now() - (sunucuZamani ?? Date.now());
      let istekVar = false;
      let zamanlayici;

      const satirlar = onaylar.map((onay) => {
        const satir = document.createElement('li');
        const baslik = document.createElement('strong');
        baslik.textContent = [WebDil.t(onay.ozet), onay.hedef].filter(Boolean).join(' · ');
        const farklar = document.createElement('ul');
        for (const { alan, once, sonra } of onay.fark ?? []) {
          const fark = document.createElement('li');
          fark.textContent = `${WebDil.t(alan)}: ${once} → ${sonra}`;
          farklar.append(fark);
        }
        const uyariMetni = [onay.uyari, ...(onay.uyarilar ?? [])].filter(Boolean).map((u) => WebDil.t(u)).join('\n');
        const sure = document.createElement('p');
        const kaldir = coklu ? dugme('Bunu çıkar', () => karar('vazgec', onay.onayKimligi)) : null;
        if (kaldir) kaldir.setAttribute('aria-label', `${WebDil.t('Bunu çıkar')} · ${baslik.textContent}`);
        satir.append(baslik, farklar);
        if (uyariMetni) {
          const p = document.createElement('p');
          p.className = 'asistan-uyari';
          p.textContent = uyariMetni;
          satir.append(p);
        }
        satir.append(sure);
        if (kaldir) satir.append(kaldir);
        islemler.append(satir);
        return { ...onay, sure, kaldir, durum: '' };
      });
      const onayla = dugme(coklu ? 'Hepsini onayla' : 'Onayla',
        (olay) => {
          if (olay.isTrusted) karar('onayla', coklu ? grupKimligi : satirlar[0].onayKimligi);
        }, false);
      const vazgec = coklu ? null : dugme('Vazgeç', () => karar('vazgec', satirlar[0].onayKimligi));
      eylemler.append(onayla);
      if (vazgec) eylemler.append(vazgec);
      kart.append(islemler, eylemler, sonuc);
      mesaj.append(kart);

      function guncelleKart() {
        let bekleyen = 0;
        for (const satir of satirlar) {
          const saniye = Math.max(0, Math.ceil((satir.bitis + zamanFarki - performance.now()) / 1000));
          if (!saniye && !istekVar && !satir.durum) satir.durum = 'Süresi doldu';
          if (!satir.durum) bekleyen++;
          const kalan = `${Math.floor(saniye / 60)}:${String(saniye % 60).padStart(2, '0')}`;
          // Sonuç kartın altında bir kez yazar; satırda yalnız ötekilerden ayrılan durum kalır.
          satir.sure.hidden = satir.durum === 'Yapıldı' || (!coklu && satir.durum === 'Vazgeçildi');
          satir.sure.textContent = satir.sure.hidden ? '' : satir.durum ? WebDil.t(satir.durum) : `${WebDil.t('Kalan süre')} ${kalan}`;
          if (satir.kaldir) {
            satir.kaldir.hidden = Boolean(satir.durum);
            satir.kaldir.disabled = istekVar;
          }
        }
        onayla.hidden = !bekleyen;
        onayla.disabled = istekVar || satirlar.some((satir) => satir.durum === 'Süresi doldu');
        if (vazgec) {
          vazgec.hidden = !bekleyen;
          vazgec.disabled = istekVar;
        }
        if (!bekleyen) {
          clearInterval(zamanlayici);
          kartZamanlayicilari.delete(zamanlayici);
        }
      }

      async function karar(eylem, onayKimligi) {
        if (istekVar || document.getElementById('ekran-kilidi')) return;
        const odakKartta = kart.contains(document.activeElement);
        istekVar = true;
        sonuc.textContent = '';
        guncelleKart();
        try {
          const veri = await Api.post('/api/asistan/' + eylem, { onayKimligi });
          if (!kart.isConnected) return;
          const onaylandi = eylem === 'onayla';
          const islenen = veri.islemler || [{ onayKimligi, sayfa: veri.sayfa, islemNo: veri.islemNo }];
          for (const { onayKimligi: id, sayfa, islemNo } of islenen) {
            const satir = satirlar.find((satir) => satir.onayKimligi === id);
            if (!satir) continue;
            satir.durum = onaylandi ? 'Yapıldı' : 'Vazgeçildi';
            if (onaylandi && islemNo) eylemler.append(geriAlDugmesi(mesaj, islemNo));
            if (onaylandi && sayfalar.has(sayfa) && !sayfaDugmeleri.has(sayfa)) {
              sayfaDugmeleri.add(sayfa);
              eylemler.append(dugme('Sayfayı aç', () => { location.hash = sayfa; }));
            }
          }
          sonuc.textContent = WebDil.t(onaylandi ? 'Yapıldı' : 'Vazgeçildi');
        } catch (err) {
          if (!kart.isConnected) return;
          sonuc.textContent = err.status ? WebDil.t(err.message) : WebDil.t('İşlemin sonucu alınamadı.');
          if ([403, 404, 409].includes(err.status)) {
            for (const satir of satirlar) {
              if (!satir.durum && (onayKimligi === grupKimligi || satir.onayKimligi === onayKimligi)) satir.durum = 'İşlem kapandı';
            }
          }
        } finally {
          if (kart.isConnected) {
            istekVar = false;
            guncelleKart();
            if (odakKartta && document.activeElement === document.body) sonuc.focus();
          }
        }
      }

      zamanlayici = setInterval(guncelleKart, 1000);
      kartZamanlayicilari.add(zamanlayici);
      // Yenisi gelince ya da "vazgeç" yazılınca kapanır; tek satırlı kartta sonuç yine altta yazar.
      acikKartlar.add({ kart, kapat: () => {
        const bekleyen = satirlar.filter((s) => !s.durum);
        for (const s of bekleyen) s.durum = 'Vazgeçildi';
        if (!coklu && bekleyen.length) sonuc.textContent = WebDil.t('Vazgeçildi');
        guncelleKart();
      } });
      guncelleKart();
      liste.scrollTop = liste.scrollHeight;
    }

    // Fatura paketi 28: sunucunun kurduğu finans kartı. Rakamlar yalnız buradan gösterilir; model metni kartı değiştirmez.
    const paraYaz = (deger, birim) => {
      if (deger === null || deger === undefined) return WebDil.t('Hesaplanamadı');
      if (birim === 'yuzde') return '%' + deger.toLocaleString('tr-TR', { maximumFractionDigits: 2 });
      if (birim === 'adet') return deger.toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' ' + WebDil.t('adet');
      if (birim === 'gun') return deger.toLocaleString('tr-TR') + ' ' + WebDil.t('gün');
      return deger.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + (birim === 'TRY' ? 'TL' : birim);
    };
    function finansKartiEkle(mesaj, kart) {
      if (!kart || kart.tur !== 'finans' || !Array.isArray(kart.ozet)) return;
      const kutu = document.createElement('section');
      kutu.className = 'asistan-onay asistan-finans';
      kutu.setAttribute('aria-label', kart.baslik);
      const yaz = (etiket, metin) => {
        const p = document.createElement('p');
        p.textContent = `${WebDil.t(etiket)}: ${metin}`;
        return p;
      };
      const baslik = document.createElement('strong');
      baslik.textContent = kart.baslik;
      kutu.append(baslik, yaz('Dönem', kart.donem.etiket), yaz('Şube', kart.sube.ad ?? String(kart.sube.id)));
      if (kart.filtreler.length) kutu.append(yaz('Filtreler', kart.filtreler.map((f) => `${f.alan}: ${f.deger}`).join('; ')));
      const satirlar = document.createElement('ul');
      for (const s of kart.ozet) {
        const li = document.createElement('li');
        li.textContent = `${s.etiket}: ${paraYaz(s.deger, s.birim)}`;
        satirlar.append(li);
      }
      if (kart.ozet.length) kutu.append(satirlar);
      if (kart.liste.length) {
        const sirali = document.createElement('ol');
        for (const s of kart.liste) {
          const li = document.createElement('li');
          li.textContent = s.ad + (Object.hasOwn(s, 'deger') ? ' — ' + paraYaz(s.deger, s.birim) : '') + (s.ek ? ` (${s.ek})` : '');
          sirali.append(li);
        }
        kutu.append(sirali);
        if (kart.liste_toplam > kart.liste.length) kutu.append(yaz('Toplam kayıt', String(kart.liste_toplam)));
      }
      const k = kart.kaynak;
      kutu.append(yaz('Kaynak', `${k.hesap} · ${k.referans}`));
      const eylemler = document.createElement('div');
      eylemler.className = 'asistan-onay-eylemleri';
      // Kayıt bağlantısı: kaydın bulunduğu ekranı açar; düğme metni belge numarası ya da kayıt adıdır.
      for (const kayit of kart.kayitlar) {
        if (!sayfalar.has(kayit.sayfa)) continue;
        const d = dugme(kayit.etiket, () => { location.hash = kayit.sayfa; });
        d.title = WebDil.t('Sayfayı aç');
        d.dataset.kayit = `${kayit.tur}:${kayit.id}`;
        eylemler.append(d);
      }
      for (const { etiket, url } of kart.indir || []) {
        if (typeof url !== 'string' || !url.startsWith('/api/aylik-rapor/alis/cikti?')) continue;
        const a = document.createElement('a');
        a.href = url;
        a.className = 'ez-dugme ez-dugme--ikincil';
        a.textContent = WebDil.t(etiket);
        a.setAttribute('download', '');
        eylemler.append(a);
      }
      if (eylemler.childElementCount) kutu.append(eylemler);
      mesaj.append(kutu);
      liste.scrollTop = liste.scrollHeight;
    }

    const mesajGonder = () => soruGonder(metin.value.trim());

    // etiket: düğmeyle sorulan soruda kullanıcının gördüğü yazı; sunucuya soru metni gider.
    async function soruGonder(soru, etiket) {
      if (!soru || !(etkin || kopuk) || yaziyor || document.getElementById('ekran-kilidi')) return;
      const istekKonusmasi = konusma;
      if (kopuk) {
        // Kopukken izinler değişmiş olabilir: önce durum okunur, soru ancak ondan sonra gider. Yazılan metin kutuda kalır.
        yaziyor = true;
        guncelle();
        durum.textContent = WebDil.t('Bağlantı kontrol ediliyor…');
        const sonuc = await Api.get('/api/asistan/durum?pencere=1').catch(() => null);
        if (istekKonusmasi !== konusma) return;
        yaziyor = false;
        if (!sonuc) return kopuklukGoster();
        baglantiGoster(sonuc.etkin === true, sonuc.yerel === true, sonuc.serbest === true);
        if (!etkin) return;
      }
      // İşaretsiz geçmiş dış hizmete verilmez: yalnız serbest sohbet açıkken yazılanlar işaretlenir.
      const isaret = serbest ? { serbest: true } : {};
      const kullaniciMesaji = { rol: 'kullanici', metin: soru, ...isaret };
      const satir = mesajEkle('kullanici', etiket || soru);
      if (!etiket) metin.value = '';
      yaziyor = true;
      durum.textContent = WebDil.t('Asistan yazıyor…');
      guncelle();
      try {
        const cevap = await Api.post('/api/asistan', {
          pencere: true, ...(yerelKip && !serbest && { yerel: true }),
          mesajlar: [...mesajlar, kullaniciMesaji].slice(-19), ...(onayBaglami && { onayBaglami })
        });
        const { yanit, sayfa, onaylar, grupKimligi, sunucuZamani, redler, kart } = cevap;
        if (istekKonusmasi !== konusma) return;
        if (typeof yanit !== 'string' || !yanit.trim()) throw new Error(yanitYok);
        mesajlar = [...mesajlar, kullaniciMesaji, { rol: 'asistan', metin: yanit, ...isaret }].slice(-18);
        const asistanMesaji = mesajEkle('asistan', WebDil.t(yanit), sayfa, cevap.kaynak);
        yanitEkleri(asistanMesaji, cevap);
        if (cevap.kartlarKapandi) {
          for (const k of acikKartlar) k.kapat();
          acikKartlar.clear();
        }
        yapilanlariEkle(asistanMesaji, cevap.tamamlananlar);
        onayKartiEkle(asistanMesaji, onaylar, grupKimligi, sunucuZamani);
        finansKartiEkle(asistanMesaji, kart);
        if (grupKimligi) onayBaglami = grupKimligi;
        if (redler?.length) {
          const uyari = document.createElement('p');
          uyari.textContent = redler.join('\n');
          asistanMesaji.append(uyari);
        }
        // Ekrana sığmayan yanıt başından okunur; onay kartında düğmeler görünür kalır.
        if (!onaylar?.length && asistanMesaji.offsetHeight > liste.clientHeight) {
          liste.scrollTop += asistanMesaji.getBoundingClientRect().top - liste.getBoundingClientRect().top - 8;
        } else liste.scrollTop = liste.scrollHeight;
        durum.textContent = baglantiMetni();
      } catch (err) {
        if (istekKonusmasi !== konusma) return;
        satir.remove();
        if (!metin.value && !etiket) metin.value = soru;
        if (!navigator.onLine || err.message === 'Sunucuya ulaşılamıyor; bağlantıyı kontrol edin') kopuklukGoster();
        else if (err.status === 429 && err.data?.disKotaDoldu === true) {
          baglantiGoster(false, true);
          durum.textContent = WebDil.t('Dış yapay zekâ kotası doldu. Sorunuzu yerel modda yeniden gönderebilirsiniz.');
        }
        else if (err.data?.kapali) baglantiGoster(false, true);
        else durum.textContent = err.status && WebDil.dil === 'tr' ? err.message : WebDil.t(yanitYok);
      } finally {
        if (istekKonusmasi === konusma) {
          yaziyor = false;
          guncelle();
        }
      }
    }

    function temizle() {
      konusma++;
      onayBaglami = undefined;
      mesajlar = [];
      yaziyor = false;
      for (const zamanlayici of kartZamanlayicilari) clearInterval(zamanlayici);
      kartZamanlayicilari.clear();
      acikKartlar.clear();
      liste.replaceChildren();
      metin.value = '';
      durum.textContent = baglantiMetni();
      guncelle();
    }

    secenekEkle(oneriler, ['Bugün kaç satış yaptık?', 'Kritik stok', 'Miadı yaklaşanlar'].map((soru) => ({ etiket: soru, soru })));
    metin.placeholder = WebDil.t('Örneğin: parol var mı');
    ac.addEventListener('click', () => pencereyiGoster(panel.hidden));
    kapat.addEventListener('click', () => pencereyiGoster(false));
    bul('yeni').addEventListener('click', () => {
      temizle();
      metin.focus();
      baglantiKontrolEt();
    });
    palet.addEventListener('click', () => {
      pencereyiGoster(false);
      CommandPalette.ac();
    });
    metin.addEventListener('input', guncelle);
    metin.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      mesajGonder();
    });
    bul('form').addEventListener('submit', (e) => {
      e.preventDefault();
      mesajGonder();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !panel.hidden &&
          !document.querySelector('dialog[open], [aria-modal="true"]:not([hidden]), .modal-backdrop')) {
        e.preventDefault();
        pencereyiGoster(false);
      }
    });
    window.addEventListener('offline', () => {
      durumIstegi++;
      if (!yaziyor) kopuklukGoster();
    });
    window.addEventListener('online', () => { if (!panel.hidden) baglantiKontrolEt(); });
    window.addEventListener('pagehide', temizle);
    kok.hidden = false;
  }
};
