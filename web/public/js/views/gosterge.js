// Gosterge (Ana Sayfa — Eczam v15 Final: Titan PMR Kanban Tahtasi × Yeni TEBEOS / Botanik Seridi):
// Gercek API verileriyle calisan canli Banko & Recete Tahtasi, interaktif sag mufettis,
// canli nakit para ustu hesaplayici, ClearRx 50x30mm termal etiket ve alt Medula/donanim seridi.
(function () {
  const esc = (s) => UI.esc(s == null ? '' : String(s));
  const ODEME = { nakit: 'Nakit', kredi_karti: 'Kart', sgk: 'SGK', veresiye: 'Veresiye', karma: 'Karma' };

  let globalBaglandi = false;
  function globalKisayollariBagla() {
    if (globalBaglandi) return;
    globalBaglandi = true;

    const topAra = document.getElementById('ez-top-search');
    if (topAra) {
      topAra.addEventListener('click', () => {
        const cpBtn = document.getElementById('cp-ac-btn');
        if (cpBtn) cpBtn.click();
      });
    }

    const hizliTema = document.getElementById('ez-hizli-tema');
    if (hizliTema) {
      hizliTema.addEventListener('click', () => {
        const temaBtn = document.getElementById('tema-btn');
        if (temaBtn) temaBtn.click();
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const rota = {
        F2: '#satis',
        F3: '#recete-kontrol',
        F4: '#faturalar',
        F5: '#emanetler',
        F6: '#veresiye',
        F10: '#kullanim-etiketleri'
      }[e.key];
      if (rota) {
        e.preventDefault();
        location.hash = rota;
      }
    });
  }

  function basHarf(ad) {
    return String(ad || 'EZ')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0].toLocaleUpperCase('tr-TR'))
      .join('');
  }

  function formatSaat(tarihStr) {
    if (!tarihStr) return '—';
    const d = new Date(String(tarihStr).replace(' ', 'T'));
    if (Number.isNaN(d.getTime())) return String(tarihStr).slice(11, 16) || '—';
    return d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  }

  function formatTarih(tarihStr) {
    if (!tarihStr) return '—';
    const d = new Date(String(tarihStr).replace(' ', 'T'));
    if (Number.isNaN(d.getTime())) return String(tarihStr).slice(0, 10);
    return d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  async function render(container) {
    globalKisayollariBagla();
    container.innerHTML = '<div class="gst gst-yukleniyor"><div class="gst-donen" role="status" aria-label="Yükleniyor"></div></div>';

    const bugun = new Date();
    const ayStr = `${bugun.getFullYear()}-${String(bugun.getMonth() + 1).padStart(2, '0')}`;
    const yonetici = CURRENT_USER.rol === 'admin' || CURRENT_USER.rol === 'eczaci';

    const [ozet, uyarilar, emanetler, recete, sonSatislar, gorevler, nobetler, faturalar, kamuDurum, sensorler] = await Promise.all([
      Api.get('/api/satislar/panel-ozet').catch(() => ({ gunluk: [{ toplam: 0, adet: 0 }], saatlik: [], aylik: [], yildiz: null })),
      Api.get('/api/ilaclar/uyarilar').catch(() => ({ kritik_stok: [], skt_yaklasan: [] })),
      Api.get('/api/emanetler?durum=acik').catch(() => []),
      Api.get('/api/recete-kontrol/ozet').catch(() => null),
      Api.get('/api/satislar?limit=6').catch(() => []),
      Api.get('/api/gorevler?durum=bekliyor').catch(() => []),
      Api.get('/api/nobetler?ay=' + ayStr).catch(() => []),
      yonetici ? Api.get('/api/faturalar?limit=4').catch(() => []) : Promise.resolve([]),
      yonetici ? Api.get('/api/kamu/durum').catch(() => null) : Promise.resolve(null),
      yonetici ? Api.get('/api/kalite/sensorler').catch(() => null) : Promise.resolve(null)
    ]);

    // Sol menu canli sistem durumu
    let kamuMetin = 'Medula · İTS · ÖKC';
    const sbKamu = document.getElementById('sb-kamu-durum');
    const sbKamuNokta = document.getElementById('sb-kamu-nokta');
    if (kamuDurum && typeof kamuDurum === 'object') {
      const aktif = [kamuDurum.medula && 'Medula', kamuDurum.its && 'İTS', kamuDurum.uts && 'ÜTS'].filter(Boolean);
      kamuMetin = aktif.length ? `${aktif.join(' · ')} bağlı` : 'Medula · İTS (Çevrimdışı)';
      if (sbKamu) sbKamu.textContent = kamuMetin;
      if (sbKamuNokta) sbKamuNokta.style.background = aktif.length ? 'var(--ez-dot)' : 'var(--ez-warn)';
    } else if (sbKamu) {
      sbKamu.textContent = kamuMetin;
    }

    let sogukMetin = 'Sensör yok';
    const sbSoguk = document.getElementById('sb-soguk-zincir');
    const sbSogukNokta = document.getElementById('sb-soguk-nokta');
    const sListe = Array.isArray(sensorler) ? sensorler : (sensorler && Array.isArray(sensorler.sensorler) ? sensorler.sensorler : []);
    const aktifSensor = sListe.find((s) => s.son_sicaklik != null || s.sicaklik != null);
    if (aktifSensor) {
      const derece = Number(aktifSensor.son_sicaklik ?? aktifSensor.sicaklik);
      const aralikDisi = derece < 2 || derece > 8;
      sogukMetin = `${derece.toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} °C`;
      if (sbSoguk) sbSoguk.textContent = `${sogukMetin} Soğuk Zincir`;
      if (sbSogukNokta) sbSogukNokta.style.background = aralikDisi ? 'var(--ez-crit)' : 'var(--ez-dot)';
    } else if (sbSoguk) {
      sbSoguk.textContent = 'Soğuk Zincir · Sensör yok';
      if (sbSogukNokta) sbSogukNokta.style.background = 'var(--ez-meta)';
    }

    const gunluk = Array.isArray(ozet.gunluk) && ozet.gunluk.length ? ozet.gunluk : [{ toplam: 0, adet: 0 }];
    const buGun = gunluk[gunluk.length - 1] || { toplam: 0, adet: 0 };
    const dun = gunluk[gunluk.length - 2] || { toplam: 0, adet: 0 };
    const ciroDegisim = dun.toplam > 0 ? Math.round(((buGun.toplam - dun.toplam) / dun.toplam) * 100) : null;

    const kritikListe = Array.isArray(uyarilar.kritik_stok) ? uyarilar.kritik_stok : [];
    const sktListe = Array.isArray(uyarilar.skt_yaklasan) ? uyarilar.skt_yaklasan : [];
    const emanetListe = Array.isArray(emanetler) ? emanetler : [];
    const satisListe = Array.isArray(sonSatislar) ? sonSatislar : (sonSatislar && Array.isArray(sonSatislar.satislar) ? sonSatislar.satislar : []);
    const gorevListe = Array.isArray(gorevler) ? gorevler : [];
    const nobetListe = Array.isArray(nobetler) ? nobetler : [];
    const faturaListe = Array.isArray(faturalar) ? faturalar : (faturalar && Array.isArray(faturalar.faturalar) ? faturalar.faturalar : []);

    const bugunIso = bugun.toISOString().slice(0, 10);
    const siradakiNobet = nobetListe.find((n) => n.tarih >= bugunIso);
    const receteBekleyen = recete ? (Number(recete.bekleyen || 0) + Number(recete.bakilacak || 0)) : 0;
    const receteToplam = recete ? Number(recete.toplam || 0) : 0;
    const sorumlusu = basHarf(CURRENT_USER.ad_soyad || CURRENT_USER.kullanici_adi);

    // Tahta kartlarini gercek verilerden derle
    const kartlar = [];
    satisListe.slice(0, 4).forEach((s) => {
      kartlar.push({
        id: 'satis-' + s.id,
        sutun: 'gelen',
        tur: s.recete_no ? 'e-RX' : 'SATIŞ',
        ad: s.musteri_ad || `Fiş #${s.id}`,
        adet: Number(s.kalem_sayisi || 1),
        ozet: `${s.kalem_sayisi || 1} kalem · ${ODEME[s.odeme_yontemi] || s.odeme_yontemi || 'Nakit'}`,
        etiketler: [
          [s.recete_no ? '#SGK' : '#POS', 'b'],
          ['#İTS', 'g']
        ],
        zaman: formatSaat(s.tarih || s.olusturma_tarihi),
        tutar: Number(s.toplam || s.net_toplam || 0),
        altBilgi: `Fiş #${s.id} · ${ODEME[s.odeme_yontemi] || 'Nakit'} · ${formatSaat(s.tarih || s.olusturma_tarihi)}`,
        href: '#satis',
        not: s.aciklama || 'Satış kaydı doğrulandı · Termal etiket hazır.'
      });
    });

    gorevListe.slice(0, 4).forEach((gv) => {
      kartlar.push({
        id: 'gorev-' + gv.id,
        sutun: 'kontrol',
        tur: gv.oncelik === 'yuksek' ? 'ACİL' : 'GÖREV',
        ad: gv.baslik || 'Eczane Görevi',
        adet: 1,
        ozet: gv.aciklama || 'Banko kontrolü bekliyor',
        etiketler: [[gv.oncelik === 'yuksek' ? '#ACİL' : '#KONTROL', gv.oncelik === 'yuksek' ? 'r' : 'a']],
        zaman: gv.son_tarih ? formatTarih(gv.son_tarih) : 'Bugün',
        tutar: 0,
        altBilgi: `Öncelik: ${gv.oncelik || 'normal'} · Görev #${gv.id}`,
        href: '#gorevler',
        acil: gv.oncelik === 'yuksek',
        not: gv.aciklama || 'Görevler ekranından tamamlanabilir.'
      });
    });

    emanetListe.slice(0, 2).forEach((em) => {
      kartlar.push({
        id: 'emanet-' + em.id,
        sutun: 'emanet',
        altGrup: 'emanet',
        tur: 'EMANET',
        ad: em.musteri_ad || em.hasta_adi || 'Hasta Emaneti',
        adet: Number(em.miktar || 1),
        ozet: `${em.ilac_ad || em.urun_adi || 'İlaç'} · ${em.telefon || 'Telefon yok'}`,
        etiketler: [['#EMANET', 'g'], ['WhatsApp / SMS →', 'b']],
        zaman: formatTarih(em.tarih || em.olusturma_tarihi),
        tutar: Number(em.tutar || 0),
        altBilgi: `Emanet #${em.id} · ${em.miktar || 1} adet`,
        href: '#emanetler',
        not: `${em.ilac_ad || 'Ürün'} teslim veya reçete bağlantısı bekliyor.`
      });
    });

    faturaListe.slice(0, 1).forEach((f) => {
      kartlar.push({
        id: 'fatura-' + f.id,
        sutun: 'emanet',
        altGrup: 'depo',
        tur: 'FATURA',
        ad: f.tedarikci_ad || `Fatura #${f.fatura_no || f.id}`,
        adet: Number(f.kalem_sayisi || 1),
        ozet: `${f.fatura_no || '#' + f.id} · ${UI.tl(f.toplam_tutar || f.toplam || 0)}`,
        etiketler: [['#E-FATURA', 'b'], ['#İTSALIM', 'g']],
        zaman: formatTarih(f.tarih || f.fatura_tarihi),
        tutar: Number(f.toplam_tutar || f.toplam || 0),
        altBilgi: `Alış Faturası · ${f.fatura_no || f.id}`,
        href: '#mal-kabul',
        not: 'Karekod mal kabulde İTS alım bildirimi otomatik gönderilir.'
      });
    });

    sktListe.slice(0, 1).forEach((x) => {
      kartlar.push({
        id: 'skt-' + x.id,
        sutun: 'emanet',
        altGrup: 'depo',
        tur: 'SKT',
        ad: x.ad || 'Yaklaşan Miad',
        adet: Number(x.stok || 1),
        ozet: `SKT: ${formatTarih(x.skt)} · Stok: ${x.stok ?? 0} kutu`,
        etiketler: [['#YAKINMİAD', 'r'], ['#DEPOİADE', 'a']],
        zaman: formatTarih(x.skt),
        tutar: Number((x.stok || 1) * (x.satis_fiyati || 0)),
        altBilgi: `Miad Uyarısı · ${x.barkod || ''}`,
        href: '#depo-iade',
        acil: true,
        not: 'FEFO önceliği veya depo iade işlemi önerilir.'
      });
    });

    let seciliId = kartlar[0] ? kartlar[0].id : null;
    let aktifFiltre = 'tumu';
    let seciliOdeme = 'Nakit';

    const kartHtml = (k) => `
      <div class="v15-card ${k.id === seciliId ? 'selected' : ''} ${k.acil ? 'urgent' : ''}" data-kid="${esc(k.id)}">
        <div class="v15-ctop">
          <div class="v15-cwho">
            <span class="v15-ctype">${esc(k.tur)}</span>
            <span class="v15-cna">${esc(k.ad)}</span>
          </div>
          <span class="v15-cnum ${k.acil ? 'r' : k.tur === 'EMANET' ? 'g' : ''}">${esc(k.adet)}</span>
        </div>
        <div class="v15-cdesc">${esc(k.ozet)}</div>
        <div class="v15-cfoot">
          <div class="v15-tags">${k.etiketler.map(([t, c]) => `<span class="v15-tag ${c}">${esc(t)}</span>`).join('')}</div>
          <span class="v15-time"><span class="v15-asgn">${esc(sorumlusu)}</span>${esc(k.zaman)}</span>
        </div>
      </div>`;

    const bosKart = (mesaj, href, etiket) => `
      <a class="v15-card" href="${href}" style="text-decoration:none;opacity:.82;">
        <div class="v15-cdesc">${esc(mesaj)}</div>
        <div class="v15-cfoot"><span class="v15-tag b">${esc(etiket)}</span></div>
      </a>`;

    const sutunCiz = (filtre) => {
      const gorunen = (sutun, altGrup) =>
        kartlar.filter((k) => {
          if (k.sutun !== sutun) return false;
          if (altGrup && k.altGrup !== altGrup) return false;
          if (filtre === 'emanet' && k.sutun !== 'emanet') return false;
          if (filtre === 'acil' && !k.acil) return false;
          return true;
        });

      const s1 = gorunen('gelen');
      const s2 = gorunen('kontrol');
      const s3a = gorunen('emanet', 'emanet');
      const s3b = gorunen('emanet', 'depo');

      return `
        <div class="v15-col">
          <div class="v15-chead"><span class="v15-cname">Gelen / Banko</span><span class="v15-ccnt">${s1.length}</span></div>
          <div class="v15-csub"><span>Son işlemler &amp; reçeteler</span><span class="mono">${s1.length}</span></div>
          ${s1.length ? s1.map(kartHtml).join('') : bosKart('Henüz banko işlemi yok.', '#satis', '+ Yeni Satış (F2)')}
        </div>

        <div class="v15-col">
          <div class="v15-chead"><span class="v15-cname">SUT &amp; Görev Kontrol</span><span class="v15-ccnt">${s2.length + receteBekleyen}</span></div>
          <div class="v15-csub"><span>Bekleyen kontroller</span><span class="mono">${s2.length}</span></div>
          ${receteBekleyen ? bosKart(`${receteBekleyen} reçete SUT/Medula kontrolü bekliyor (Bu ay toplam ${receteToplam}).`, '#recete-kontrol', '#SUTİNCELE →') : ''}
          ${s2.length ? s2.map(kartHtml).join('') : bosKart('Bekleyen görev yok.', '#gorevler', '+ Görev Ekle')}
        </div>

        <div class="v15-col">
          <div class="v15-chead"><span class="v15-cname">Emanet, Depo &amp; SKT</span><span class="v15-ccnt">${s3a.length + s3b.length}</span></div>
          <div class="v15-csub"><span>Emanetler</span><span class="mono">${emanetListe.length}</span></div>
          ${s3a.length ? s3a.map(kartHtml).join('') : bosKart('Açık emanet kaydı yok.', '#emanetler', 'Emanetler →')}
          <div class="v15-csub" style="margin-top:4px;"><span>Depo &amp; Miad Uyarıları</span><span class="mono">${sktListe.length + kritikListe.length}</span></div>
          ${s3b.length ? s3b.map(kartHtml).join('') : bosKart('Yaklaşan SKT veya bekleyen fatura yok.', '#mal-kabul', 'Mal Kabul →')}
        </div>`;
    };

    const mufettisHtml = () => {
      const k = kartlar.find((x) => x.id === seciliId) || {
        ad: 'Yeni Banko İşlemi',
        tur: 'POS',
        altBilgi: `Kasa 1 · ${CURRENT_USER.ad_soyad || 'Eczacı'}`,
        ozet: 'Hızlı satış veya reçete girişi başlatın.',
        tutar: buGun.toplam || 0,
        href: '#satis',
        not: 'F2 ile satış, F3 ile Medula reçete kontrol, F10 ile etiket stüdyosunu açabilirsiniz.'
      };
      const netTutar = Number(k.tutar) || 0;
      const varsayilanAlinan = netTutar > 0 ? Math.ceil(netTutar / 10) * 10 : 0;
      const paraUstu = Math.max(0, varsayilanAlinan - netTutar);

      return `
        <div class="v15-ins-head">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span class="v15-ins-name">${esc(k.ad)}</span>
            <div style="display:flex;gap:5px;align-items:center;">
              <span class="v15-tag g">${esc(k.tur)}</span>
              <a class="v15-sbtn" href="#musteriler" style="height:24px;padding:0 8px;font-size:10.5px;">Geçmiş</a>
            </div>
          </div>
          <div class="v15-ins-sub mono">${esc(k.altBilgi)}</div>
        </div>

        <div class="v15-ins-item">
          <div class="v15-ins-item-top">
            <span>${esc(k.ozet)}</span>
            <span class="mono">${UI.tl(netTutar)}</span>
          </div>
          <div class="v15-ins-item-sub">
            <span>İTS / Stok durumu güncel</span>
            <a href="${k.href}" style="color:var(--ez-accent);font-weight:700;text-decoration:none;">Detaya Git →</a>
          </div>
        </div>

        <a class="v15-otc" href="#satis">
          <span>+ Ek ürün (OTC) veya 2D karekod ekle...</span>
          <span class="ez-kbd">F2</span>
        </a>

        <div style="padding:8px 11px;border-radius:9px;background:var(--ez-warn-soft);color:var(--ez-warn);font-size:11.5px;font-weight:600;line-height:1.35;">
          ${esc(k.not)}
        </div>

        <div class="v15-paybox">
          <div class="v15-pbr"><span>Bugünkü Kasa / İşlem</span><b>${UI.tl(buGun.toplam || 0)} · ${buGun.adet || 0} fiş</b></div>
          <div class="v15-pbnet">
            <span style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--ez-muted);">Seçili Tutar</span>
            <strong class="mono">${UI.tl(netTutar)}</strong>
          </div>
        </div>

        <div class="v15-pseg">
          ${['Nakit', 'Kart', 'Parçalı', 'Veresiye']
            .map((o) => `<button type="button" class="v15-psb ${o === seciliOdeme ? 'active' : ''}" data-odeme="${o}">${o}</button>`)
            .join('')}
        </div>

        <div class="v15-change">
          <span>Alınan: <input id="v15-alinan" type="number" step="1" min="0" value="${varsayilanAlinan}" /> ₺</span>
          <span>Para Üstü: <b id="v15-para-ustu" style="color:var(--ez-green-fg);">${UI.tl(paraUstu)}</b></span>
        </div>

        <a href="#kullanim-etiketleri" style="text-decoration:none;">
          <div class="v15-thermal">
            <div class="v15-th-top"><span>${esc(k.ad.toLocaleUpperCase('tr-TR'))}</span><span>TOK · 50×30</span></div>
            <div class="v15-th-slots" aria-hidden="true">
              <div class="v15-th-s"><small>SABAH</small><strong>1</strong></div>
              <div class="v15-th-s off"><small>ÖĞLE</small><strong>—</strong></div>
              <div class="v15-th-s"><small>AKŞAM</small><strong>1</strong></div>
              <div class="v15-th-s off"><small>GECE</small><strong>—</strong></div>
            </div>
            <div class="v15-th-bars" aria-hidden="true"></div>
            <div class="v15-th-foot"><span>ECZAM ETİKET</span><span class="mono">50×30MM TERMAL</span></div>
          </div>
        </a>

        <div style="display:flex;flex-direction:column;gap:7px;">
          <a class="v15-f12" href="#satis">Satış &amp; ÖKC Fiş Kes <span style="font-family:monospace;font-size:10.5px;padding:2px 6px;border-radius:4px;background:rgba(255,255,255,0.22);">F2</span></a>
          <div class="v15-srow">
            <a class="v15-sbtn" href="#kullanim-etiketleri">Etiket (F10)</a>
            <a class="v15-sbtn" href="#emanetler">Emanet</a>
            <a class="v15-sbtn" href="#veresiye">Veresiye</a>
          </div>
        </div>`;
    };

    const deltaTxt = ciroDegisim == null ? '' : `<span style="color:${ciroDegisim >= 0 ? 'var(--ez-green-fg)' : 'var(--ez-crit)'};font-weight:700;">${ciroDegisim >= 0 ? '+' : ''}%${Math.abs(ciroDegisim)}</span>`;

    container.innerHTML = `
      <div class="v15-wrap">
        <!-- Yeni TEBEOS / Botanik Hizli Modul Seridi -->
        <nav class="v15-ribbon" aria-label="Hızlı eczane modülleri">
          <a class="v15-tool active" href="#anasayfa"><span>Reçete Tahtası</span></a>
          <a class="v15-tool" href="#satis"><span>Nakit Satış <span class="tk">F2</span></span></a>
          <a class="v15-tool" href="#recete-kontrol"><span>Medula <span class="tk">F3</span></span></a>
          <a class="v15-tool" href="#faturalar">${faturaListe.length ? `<span class="v15-cnt">${faturaListe.length}</span>` : ''}<span>E-Fatura <span class="tk">F4</span></span></a>
          <a class="v15-tool" href="#emanetler">${emanetListe.length ? `<span class="v15-cnt a">${emanetListe.length}</span>` : ''}<span>Emanet <span class="tk">F5</span></span></a>
          <a class="v15-tool" href="#veresiye"><span>Veresiye <span class="tk">F6</span></span></a>
          <a class="v15-tool" href="#mal-kabul"><span>Mal Kabul</span></a>
          <a class="v15-tool" href="#its"><span>İTS Doğrula</span></a>
          <a class="v15-tool" href="#kullanim-etiketleri"><span>Etiket <span class="tk">F10</span></span></a>
          <a class="v15-tool" href="#ilaclar"><span>İlaç &amp; Stok</span></a>
        </nav>

        <!-- Ana 2 Sutun: Titan Kanban + Sag Mufettis -->
        <div class="v15-main">
          <section class="v15-board">
            <div class="v15-bhead">
              <div class="v15-bh-l">
                <h2 class="v15-title">Banko &amp; Reçete Tahtası</h2>
                <div class="v15-stats">
                  <span>Kasa: <b>${UI.tl(buGun.toplam || 0)}</b> ${deltaTxt}</span>
                  <span>Bugün: <b>${buGun.adet || 0} işlem</b></span>
                  <span>Kontrol: <b>${receteBekleyen} reçete</b></span>
                </div>
              </div>
              <div class="v15-filters">
                <button type="button" class="v15-fpill active" data-filtre="tumu">Tümü (${kartlar.length})</button>
                <button type="button" class="v15-fpill" data-filtre="acil">Acil &amp; SKT</button>
                <button type="button" class="v15-fpill" data-filtre="emanet">Emanet &amp; Depo</button>
              </div>
            </div>

            <div class="v15-cols" id="v15-cols">
              ${sutunCiz(aktifFiltre)}
            </div>
          </section>

          <aside class="v15-ins" id="v15-ins">
            ${mufettisHtml()}
          </aside>
        </div>

        <!-- Alt Yeni TEBEOS Durum Seridi -->
        <footer class="v15-footer">
          <div class="v15-fg">
            <span><span class="sb-nokta" style="display:inline-block;margin-right:6px;"></span><b>${esc(kamuMetin)}</b></span>
            <span>Bu Ay Reçete: <b>${receteToplam}</b></span>
            <span>Kritik Stok: <b>${kritikListe.length}</b></span>
          </div>
          <div class="v15-fg">
            <span>Günlük Kasa: <b>${UI.tl(buGun.toplam || 0)}</b></span>
            <span>Emanet: <b>${emanetListe.length}</b></span>
            <span>Miad (&lt;30g): <b style="color:var(--ez-crit);">${sktListe.length}</b></span>
            <span>Soğuk Zincir: <b>${esc(sogukMetin)}</b></span>
            <span>Nöbet: <b>${siradakiNobet ? formatTarih(siradakiNobet.tarih) : 'Planlı yok'}</b></span>
          </div>
        </footer>
      </div>
    `;

    function mufettisBagla() {
      const ins = container.querySelector('#v15-ins');
      ins.querySelectorAll('.v15-psb').forEach((b) => {
        b.addEventListener('click', () => {
          seciliOdeme = b.dataset.odeme;
          ins.querySelectorAll('.v15-psb').forEach((x) => x.classList.toggle('active', x === b));
        });
      });
      const alinanInput = ins.querySelector('#v15-alinan');
      const ustuEl = ins.querySelector('#v15-para-ustu');
      if (alinanInput && ustuEl) {
        alinanInput.addEventListener('input', () => {
          const k = kartlar.find((x) => x.id === seciliId);
          const net = Number((k && k.tutar) || 0);
          const alinan = Number(alinanInput.value) || 0;
          ustuEl.textContent = UI.tl(Math.max(0, alinan - net));
        });
      }
    }

    function kartlariBagla() {
      container.querySelectorAll('.v15-card[data-kid]').forEach((el) => {
        el.addEventListener('click', () => {
          seciliId = el.dataset.kid;
          container.querySelectorAll('.v15-card[data-kid]').forEach((c) => c.classList.toggle('selected', c.dataset.kid === seciliId));
          container.querySelector('#v15-ins').innerHTML = mufettisHtml();
          mufettisBagla();
        });
      });
    }

    container.querySelectorAll('.v15-fpill').forEach((btn) => {
      btn.addEventListener('click', () => {
        aktifFiltre = btn.dataset.filtre;
        container.querySelectorAll('.v15-fpill').forEach((x) => x.classList.toggle('active', x === btn));
        container.querySelector('#v15-cols').innerHTML = sutunCiz(aktifFiltre);
        kartlariBagla();
      });
    });

    kartlariBagla();
    mufettisBagla();
  }

  window.EczamGosterge = { render };
})();
