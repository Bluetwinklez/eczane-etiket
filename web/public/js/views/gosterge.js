/* global SayfaIsleri */
// Günün özeti ve ayrıntılı banko tahtası.
(function () {
  const esc = (s) => UI.esc(s == null ? '' : String(s));
  const ODEME = { nakit: 'Nakit', kredi_karti: 'Kart', sgk: 'SGK', veresiye: 'Veresiye', karma: 'Parçalı' };
  const yoneticiMi = () => CURRENT_USER.rol === 'admin' || CURRENT_USER.rol === 'eczaci';

  const ozetSayi = (n) => n == null ? '—' : Number(n).toLocaleString('tr-TR');
  // Dövizli belge kendi parasıyla yazılır
  const belgeTutari = (n, kod) => {
    if (!kod || kod === 'TRY') return UI.tl(n);
    try { return new Intl.NumberFormat('tr-TR', { style: 'currency', currency: kod }).format(Number(n)); } catch { return `${ozetSayi(n)} ${kod}`; }
  };
  const ozetBos = (metin) => `<p class="operasyon-bos">${metin}</p>`;

  function ozetPaneli(baslik, govde, baglanti = '', slot = '') {
    return `<section class="card operasyon-panel">
      <header class="operasyon-panel-baslik"><h3>${baslik}</h3>${baglanti}</header>
      <div${slot ? ` data-slot="${slot}"` : ''}>${govde}</div>
    </section>`;
  }

  function saatlikSatis(saatler) {
    if (!Array.isArray(saatler)) return ozetBos('Saatlik satış bilgisi yüklenemedi.');
    if (!saatler.some((s) => s.adet || s.toplam)) return ozetBos('Bugün henüz satış kaydı yok.');
    const maks = Math.max(1, ...saatler.map((s) => s.toplam));
    return `<ol class="ozet-saatler" aria-label="Saatlere göre ciro">
      ${saatler.map(({ saat, toplam, adet }) => {
        const etiket = String(saat).padStart(2, '0') + ':00';
        const bilgi = `${etiket} · ${UI.tl(toplam)} · ${ozetSayi(adet)} satış`;
        return `<li title="${esc(bilgi)}">
          <span class="ozet-sutun" aria-hidden="true" style="--satis-orani:${Math.max(0, toplam / maks * 100)}%"></span>
          <span class="operasyon-yalniz-okuyucu">${esc(bilgi)}</span>
          <span class="ozet-saat" aria-hidden="true">${saat % 3 === 0 ? etiket.slice(0, 2) : ''}</span>
        </li>`;
      }).join('')}
    </ol>`;
  }

  function tahsilatListesi(tahsilat) {
    if (!tahsilat) return ozetBos('Ödeme dağılımı kullanılamıyor.');
    const adlar = { ...ODEME, karma: 'Karma', hediye_ceki: 'Hediye çeki', ozel_sigorta: 'Özel sigorta' };
    const dagilim = Object.entries(tahsilat).filter(([, tutar]) => tutar !== 0);
    if (!dagilim.length) return ozetBos('Bugün henüz ödeme kaydı yok.');
    const toplam = dagilim.reduce((birikim, [, tutar]) => birikim + Math.abs(tutar), 0);
    return `<ul class="operasyon-liste ozet-tahsilat">${dagilim.map(([tip, tutar]) => `<li>
      <span>${esc(adlar[tip] || tip)}</span><strong>${UI.tl(tutar)}</strong>
      <span class="ozet-tahsilat-cizgi" aria-hidden="true"><span style="width:${Math.abs(tutar) / toplam * 100}%"></span></span>
    </li>`).join('')}</ul><p class="form-ipucu">Bugünkü satışların tutarıdır; iadeler düşülmemiştir.</p>`;
  }

  function stokUyarilari(uyarilar) {
    if (!Array.isArray(uyarilar?.kritik_ornekler) || !Array.isArray(uyarilar?.miat_ornekleri)) {
      return ozetBos('Stok uyarıları yüklenemedi.');
    }
    const kritik = uyarilar.kritik_ornekler.map((r) => `<li>
      <span><strong>${esc(r.ad)}</strong><small class="operasyon-meta">Stok ${ozetSayi(r.stok)} / Min ${ozetSayi(r.kritik_stok)}</small></span>
      <a class="badge danger" href="#ilaclar?filtre=kritik">${r.stok <= 0 ? 'Stok dışı' : 'Kritik stok'}</a>
    </li>`);
    const miat = uyarilar.miat_ornekleri.map((r) => {
      const dolmus = r.durum === 'sona_ermis';
      return `<li><span><strong>${esc(r.ad)}</strong><small class="operasyon-meta">${esc(gun(r.skt))}${r.parti_no ? ` · Parti ${esc(r.parti_no)}` : ''}</small></span>
        <a class="badge ${dolmus ? 'danger' : 'warn'}" href="#ilaclar?filtre=${dolmus ? 'miadi_dolmus' : 'miadi_yaklasan'}">${dolmus ? 'Miadı dolmuş' : 'Miadı yakın'}</a></li>`;
    });
    return kritik.length || miat.length
      ? `<ul class="operasyon-liste">${kritik.join('')}${miat.join('')}</ul>`
      : ozetBos('Acil stok veya miat uyarısı yok.');
  }

  const VAKITLER = [
    ['sabah', 'SABAH', 'sabah'], ['ogle', 'ÖĞLE', 'ogle|oglen'],
    ['aksam', 'AKŞAM', 'aksam'], ['gece', 'GECE', 'gece|yatmadan once']
  ];
  const OLUMSUZ = /\b(?:degil\w*|kacinin\w*|sakin|\w+(?:mayin|meyin|mamali|memeli|maz|mez)(?:iz)?)\b/;
  const MIKTAR = '1/2|yarim|\\d+(?:[.,]\\d+)?';
  const BIRIM = 'tablet|kapsul|damla|ml|mg|puf|olcek|sase';
  const VAKIT = VAKITLER.map(([, , kalip]) => kalip).join('|');
  const KISA_DOZ = new RegExp(`^\\s*(?:gunde\\s+)?\\d+\\s*[x×*]\\s*(?:${MIKTAR})`);
  const ORTAK_DOZ = new RegExp(`^\\s*gunde\\s+\\d+\\s+kez\\s+(?:${MIKTAR})`);
  const KISA_ACLIK = new RegExp(`^(?:\\s*(?:${BIRIM})\\b)?(?:[\\s,/-]+(?:${VAKIT})\\b)*[\\s,/-]+(?:ac|tok)\\b`);

  function etiketOnizlemeHtml(kullanim) {
    const metin = String(kullanim || '').toLocaleLowerCase('tr-TR').normalize('NFD')
      .replace(/\p{M}/gu, '').replace(/ı/g, 'i').replace(/\s+/g, ' ').trim();
    const parcalar = metin.split(/([!?]+|(?<!\d)\.|\.(?!\d))/);
    const acliklar = new Set();
    for (let i = 0; i < parcalar.length; i += 2) {
      const cumle = parcalar[i];
      const kisa = cumle.match(KISA_DOZ);
      const kisaAclik = kisa && KISA_ACLIK.test(cumle.slice(kisa[0].length));
      const ac = /\b(?:ac karna|ac karnina|yemekten once)\b/.test(cumle) || (kisaAclik && /\bac\b/.test(cumle));
      const tok = /\b(?:tok karna|tok karnina|yemekten sonra|yemekle birlikte)\b/.test(cumle) || (kisaAclik && /\btok\b/.test(cumle));
      if (ac || tok) {
        if (OLUMSUZ.test(cumle) || parcalar[i + 1]?.includes('?')) acliklar.add('belirsiz');
        if (ac) acliklar.add('AÇ KARNINA');
        if (tok) acliklar.add('TOK KARNINA');
      }
    }
    const aclik = acliklar.size === 1 ? [...acliklar][0] : '—';

    // Vakit belirtilmemişse, günlük sıklığı sabah/akşam gibi kutulara dağıtma.
    const cizelge = {};
    if (!OLUMSUZ.test(metin)) {
      const ilkCumle = parcalar[0];
      const ortakDoz = ilkCumle.match(KISA_DOZ) || ilkCumle.match(ORTAK_DOZ);
      const vakitler = VAKITLER.filter(([, , kalip]) => new RegExp(`\\b(?:${kalip})\\b`).test(ilkCumle));
      if (ortakDoz && vakitler.length && !/\d/.test(ilkCumle.slice(ortakDoz[0].length))) {
        Object.assign(cizelge, window.KullanimEtiketi.dozCizelgesi(`${ortakDoz[0].replace('gunde', 'günde')} ${vakitler.map(([, ad]) => ad).join(' ')}`));
      } else {
        for (const [anahtar, , kalip] of VAKITLER) {
          const dozlar = [...metin.matchAll(new RegExp(`(?:^|[,;.!?]\\s*)\\s*(?:${kalip})\\s+(${MIKTAR})(?:\\s+(?:${BIRIM}))?\\s*(?=$|[,;!?]|\\.(?!\\d))`, 'g'))];
          if (dozlar.length === 1) cizelge[anahtar] = /1\/2|yarim/.test(dozlar[0][1]) ? '½' : dozlar[0][1].replace('.', ',');
        }
      }
    }

    return `<div class="v15-th-top"><span>Aç / tok</span><strong class="v15-th-aclik">${aclik}</strong></div>
      <div class="v15-th-slots" role="group" aria-label="4 vakit doz çizelgesi">
        ${VAKITLER.map(([anahtar, ad]) => `<div class="v15-th-s"><small>${ad}</small><strong>${esc(cizelge[anahtar] || '—')}</strong></div>`).join('')}
      </div>`;
  }

  async function etiketOnizle(onizleme, satisId) {
    const veri = await Api.get(`/api/satislar/${satisId}/kullanim-etiketleri`).catch(() => null);
    if (!onizleme || onizleme.isConnected === false) return;
    const kalemler = (veri?.kalemler || []).filter((k) => ['ilac', 'takviye', null, undefined].includes(k.urun_tipi));
    if (!kalemler.length) return;
    const kalemSecimi = kalemler.length > 1
      ? `<label>Satış kalemi<select class="v15-th-kalem">${kalemler.map((k, i) => `<option value="${i}">${esc(k.ilac_adi)}</option>`).join('')}</select></label>`
      : `<strong>${esc(kalemler[0].ilac_adi)}</strong>`;
    onizleme.innerHTML = `${kalemSecimi}<div class="v15-th-veri">${etiketOnizlemeHtml(kalemler[0].kullanim)}</div>`;
    const secim = onizleme.querySelector('.v15-th-kalem');
    if (secim) secim.addEventListener('change', () => {
      onizleme.querySelector('.v15-th-veri').innerHTML = etiketOnizlemeHtml(kalemler[Number(secim.value)]?.kullanim);
    });
  }

  // Ana sayfa kisayollari yalnizca ana sayfa acikken calisir; F5 (sayfayi yenile) hic yakalanmaz.
  const anaSayfadaMi = () => ['', '#', '#anasayfa'].includes(location.hash.split('?')[0]);
  function kisayolRotasi(tus) {
    const rota = { F3: '#recete-kontrol', F6: '#veresiye' };
    if (yoneticiMi()) rota.F4 = '#faturalar';
    return Object.hasOwn(rota, tus) ? rota[tus] : null;
  }

  // Ana sayfada secili satis: F10 ve "Kullanim etiketi" dugmesi bu satisin etiket penceresini acar
  let seciliSatisId = null;
  const etiketAc = (id) => {
    if (id && typeof window.KullanimEtiketleriAc === 'function') window.KullanimEtiketleriAc(id);
  };

  let globalBaglandi = false;
  function globalKisayollariBagla() {
    if (globalBaglandi) return;
    globalBaglandi = true;

    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !anaSayfadaMi()) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'F10') {
        if (!seciliSatisId || document.querySelector('.modal-backdrop, .modal')) return;
        e.preventDefault();
        etiketAc(seciliSatisId);
        return;
      }
      const rota = kisayolRotasi(e.key);
      if (!rota) return;
      e.preventDefault();
      location.hash = rota;
    });
  }

  function basHarf(ad) {
    return String(ad || '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0].toLocaleUpperCase('tr-TR'))
      .join('');
  }

  // UI.tarih saatli degeri yerel saate cevirir: "GG.AA.YYYY SS:DD"
  const saat = (t) => {
    const s = UI.tarih(t);
    return /\d{2}:\d{2}$/.test(s) ? s.slice(-5) : '—';
  };
  const gun = (t) => (t ? UI.tarih(String(t).slice(0, 10)) : '—');

  // Durum ucu ayarları döndürür. Canlı modda bağlantının doğrulandığı bilgisi gelmez.
  function servisDurumu(ad, d, tamam) {
    if (!d || typeof d !== 'object') return { metin: `${ad}: bilinmiyor`, sinif: 'gri' };
    if (d.mod === 'canli' && tamam) return { metin: `${ad}: bağlantı doğrulanmadı`, sinif: 'gri' };
    if (d.mod === 'deneme') return { metin: `${ad}: deneme modu`, sinif: 'sari' };
    if (d.mod === 'canli') return { metin: `${ad}: ayarlanmadı`, sinif: 'gri' };
    return { metin: `${ad}: kapalı`, sinif: 'gri' };
  }
  function kamuOzeti(kamu) {
    if (!kamu || typeof kamu !== 'object') return null;
    const m = servisDurumu('Medula', kamu.medula, Boolean(kamu.medula && kamu.medula.hazir === true));
    const i = servisDurumu('İTS', kamu.its, Boolean(kamu.its && kamu.its.kimlik_var && !(kamu.its.eksik_adres || []).length));
    const sinif = m.sinif === 'sari' || i.sinif === 'sari' ? 'sari' : 'gri';
    return { metin: `${m.metin} · ${i.metin}`, sinif };
  }
  function sogukOzeti(sicaklik) {
    if (!sicaklik) return { metin: 'Soğuk zincir: bilinmiyor', sinif: 'gri' };
    const son = sicaklik && Array.isArray(sicaklik.kayitlar) ? sicaklik.kayitlar[0] : null;
    if (!son || !Number.isFinite(Number(son.sicaklik))) return { metin: 'Soğuk zincir: ölçüm yok', sinif: 'gri' };
    const d = Number(son.sicaklik);
    const min = sicaklik.aralik ? Number(sicaklik.aralik.min) : 2;
    const max = sicaklik.aralik ? Number(sicaklik.aralik.max) : 8;
    return {
      metin: `Soğuk zincir: ${d.toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} °C (${saat(son.tarih)})`,
      sinif: d < min || d > max ? 'kirmizi' : 'yesil'
    };
  }

  // Üst menüdeki durum paneli ve ana sayfanın alt şeridi aynı kaynaktan beslenir;
  // eszamanli cagrilar ayni istegi paylasir.
  let aktifSistemDurumu = null;
  function sistemDurumu() {
    if (aktifSistemDurumu) return aktifSistemDurumu;
    aktifSistemDurumu = (async () => {
      const [kamu, sicaklik] = await Promise.all([
        yoneticiMi() ? Api.get('/api/kamu/durum').catch(() => null) : Promise.resolve(null),
        Api.get('/api/kalite/sicaklik?gun=7&limit=1').catch(() => null)
      ]);
      const durum = {
        kamu: yoneticiMi() ? kamuOzeti(kamu || {}) : null,
        soguk: sogukOzeti(sicaklik)
      };
      const yaz = (satirId, noktaId, metinId, bilgi) => {
        const satir = document.getElementById(satirId);
        if (!satir) return;
        satir.hidden = !bilgi;
        if (!bilgi) return;
        document.getElementById(metinId).textContent = bilgi.metin;
        document.getElementById(noktaId).className = 'sb-nokta ' + bilgi.sinif;
      };
      yaz('sb-kamu-satir', 'sb-kamu-nokta', 'sb-kamu-durum', durum.kamu);
      yaz('sb-soguk-satir', 'sb-soguk-nokta', 'sb-soguk-zincir', durum.soguk);
      const ozet = document.getElementById('sb-ozet');
      if (ozet && durum.kamu) {
        ozet.textContent = durum.kamu.metin;
        ozet.title = durum.kamu.metin;
      }
      return durum;
    })().finally(() => {
      aktifSistemDurumu = null;
    });
    return aktifSistemDurumu;
  }

  // SGK alacak defteri: açık tutar, günü geçen ve sıradaki ödeme. Defter boşsa çizilmez.
  function sgkAlacakSeridi(o) {
    if (!o || !o.fatura_adedi) return '';
    const k = (n) => UI.tl(n / 100);
    return `<div class="v15-sgk" role="group" aria-label="SGK alacakları"><div class="v15-fg"><a class="v15-sgk-baslik" href="#sgk-mali">SGK alacakları</a>
      <span>Beklenen: <b>${k(o.acik_net_kurus)}</b></span>${o.gecikmis_kurus ? `<span>Günü geçen: <b>${k(o.gecikmis_kurus)}</b></span>` : ''}
      <span>Sıradaki: <b>${o.siradaki ? `${UI.tarih(o.siradaki.gun)} · ${k(o.siradaki.kurus)}` : '—'}</b></span></div>
      <div class="v15-fg"><a href="#sgk-mali?sekme=takvim">Beklenen tahsilatlar</a></div></div>`;
  }

  // SGK recete gruplari (A/B/C), bugun ve bu ay. Kayitlara gore hesaplanir; Medula fatura dokumu degildir.
  // C grubu (kan urunu, sirali dagitim) kayitlarda ayirt edilemez: eczaci elle secmediyse "—" gosterilir, sayi uydurulmaz.
  function sgkSeridi(sgk) {
    if (!sgk || !sgk.bugun || !sgk.ay) return '';
    const g = (o) => (o ? `<b>${esc(o.adet)}</b> · ${UI.tl(o.tutar)}` : '<b title="Kan ürünü ve sıralı dağıtım kayıtlarda ayırt edilemiyor">—</b>');
    const satir = (ad, d) => `<span class="v15-sgk-donem">${ad}:</span>
      <span>A ${g(d.A)}</span><span>B ${g(d.B)}</span><span>C ${g(d.C)}</span>${(d.diger || []).map((x) => `<span>${esc(x.ad)} ${g(x)}</span>`).join('')}`;
    return `<div class="v15-sgk" role="group" aria-label="SGK reçete grupları">
      <div class="v15-fg"><span class="v15-sgk-baslik">SGK reçete grupları</span>${satir('Bugün', sgk.bugun)}</div>
      <div class="v15-fg">${satir('Bu ay', sgk.ay)}<small class="v15-sgk-not">kayıtlara göre (Medula değil)</small></div>
    </div>`;
  }

  function stokSatiri(stok) {
    if (!stok || !(stok.bitecek || stok.skt_riskli || stok.satmayan)) return '';
    return `<li class="gst-stok"><span class="gst-gorev-ikon ${stok.bitecek ? 'yuksek' : ''}" aria-hidden="true">${Ikon.svg('stok')}</span>
      <div><small>Stok durumu · son 30 gün</small><b><a href="#stok-analizi">Bitecek / tükenen: ${esc(stok.bitecek)}</a></b>
      <span>${esc(stok.skt_riskli)} ürün SKT riskli (${UI.tl(stok.skt_risk_deger)}) · ${esc(stok.satmayan)} ürün satmıyor</span></div></li>`;
  }
  function receteSatiri(recete) {
    if (!recete || !recete.toplam) return '';
    const bakilacak = Number(recete.bekleyen || 0) + Number(recete.bakilacak || 0);
    return `<li class="gst-recete"><span class="gst-gorev-ikon ${bakilacak ? 'yuksek' : ''}" aria-hidden="true">℞</span>
      <div><small>Reçete kontrol · bu ay</small><b><a href="#recete-kontrol">Bakılacak reçete: ${bakilacak}</a></b>
      <span>${esc(recete.toplam)} reçete · ${esc(recete.hatali)} hatalı · ${esc(recete.incele)} incele · ${esc(recete.bekleyen)} bekliyor</span></div></li>`;
  }

  // Escape ve "/" dinleyicileri ana sayfanin yasam dongusune baglidir: sayfa kabugu (SayfaIsleri)
  // sayfadan cikinca kaldirir, saklanan sayfa geri gelince yeniden baglar. Ayni kutuda yeniden
  // cizimde oncekiler hemen kaldirilir; kapanislar eski paneli ve tahtayi bellekte tutmaz.
  let dinleyiciKaldiricilar = [];
  function belgeDinleyicileriniKaldir() {
    const kaldiricilar = dinleyiciKaldiricilar;
    dinleyiciKaldiricilar = [];
    kaldiricilar.forEach((kaldir) => kaldir());
  }
  function belgeDinleyicileriniBagla(container, dinleyiciler) {
    belgeDinleyicileriniKaldir();
    dinleyiciKaldiricilar = dinleyiciler.map((dinleyici) => {
      if (typeof SayfaIsleri !== 'undefined' && SayfaIsleri.belgeDinleyicisi) {
        return SayfaIsleri.belgeDinleyicisi(container, 'keydown', dinleyici);
      }
      document.addEventListener('keydown', dinleyici);
      return () => document.removeEventListener('keydown', dinleyici);
    });
  }

  let renderSayaci = 0;

  // Günün özeti ile banko tahtası (#anasayfa?pano=banko) birlikte çizilir; hangisinin görüneceğini kutunun data-pano değeri seçer
  async function render(container) {
    globalKisayollariBagla();
    belgeDinleyicileriniKaldir();
    seciliSatisId = null;
    const buRender = ++renderSayaci;
    const aktifMi = () => buRender === renderSayaci && container.isConnected !== false;
    container.innerHTML = '<div class="gst gst-yukleniyor"><div class="gst-donen" role="status" aria-label="Yükleniyor"></div></div>';

    const bugun = new Date();
    const ayStr = `${bugun.getFullYear()}-${String(bugun.getMonth() + 1).padStart(2, '0')}`;
    const bugunIso = `${bugun.getFullYear()}-${String(bugun.getMonth() + 1).padStart(2, '0')}-${String(bugun.getDate()).padStart(2, '0')}`;
    const yonetici = yoneticiMi();

    // Ilk KPI yalnizca satis ve ilac ozetlerini bekler; diger kartlar bagimsiz yuklenir.
    const ozetP = Api.get('/api/satislar/panel-ozet').catch(() => null);
    const uyarilarP = Api.get('/api/ilaclar/ozet?skt_ornek=1').catch(() => null);

    let ilkCizildi = false;
    const veri = {
      emanetListe: [],
      emanetYuklendi: !yonetici,
      recete: null,
      receteYuklendi: false,
      satisListe: [],
      satisYuklendi: false,
      gorevListe: [],
      gorevYuklendi: false,
      nobetListe: [],
      nobetYuklendi: false,
      faturaBekleyen: [],
      faturaHatali: [],
      faturaErisim: false,
      faturaYuklendi: !yonetici,
      satisErisim: false,
      hedef: null,
      hedefYuklendi: false,
      stok: null,
      stokYuklendi: !yonetici,
      odeme: null,
      odemeYuklendi: !yonetici,
      durum: { kamu: null, soguk: null },
      sgk: null
    };

    let kartlar = [];
    let seciliId = null;
    let aktifFiltre = 'tumu';
    let aramaMetni = '';
    let tahtaYenile = () => {};
    let islemleriYenile = () => {};
    let yapilacakYenile = () => {};
    let hedefYenile = () => {};
    let faturaSeritYenile = () => {};
    let emanetSeritYenile = () => {};
    let receteBilgiYenile = () => {};
    let nobetYenile = () => {};
    let durumYenile = () => {};
    let sgkYenile = () => {};

    const kartlariKur = (uyarilar) => {
      const yeni = [];
      veri.satisListe.forEach((s) => {
        const kalem = Number(s.kalem_sayisi) || 0;
        const odeme = ODEME[s.odeme_tipi] || s.odeme_tipi || '—';
        yeni.push({
          iptal: Boolean(s.iptal_tarihi),
          id: 'satis-' + s.id, sutun: 'gelen', satis: true, satisId: s.id,
          tur: s.recete_no || s.sgk_recete ? 'Reçete' : 'Satış',
          ad: s.musteri_adi || `Fiş #${s.id}`,
          adet: kalem,
          ozet: `${s.iptal_tarihi ? WebDil.t('İptal') + ' · ' : ''}${kalem} kalem · ${odeme}`,
          etiketler: s.recete_no ? [['#REÇETE', 'b']] : [],
          kisi: s.satan_kullanici || '',
          zaman: saat(s.tarih),
          tarih: s.tarih,
          tutar: Number(s.toplam_tutar) || 0,
          altBilgi: `Fiş #${s.id} · ${odeme} · ${UI.tarih(s.tarih)}`,
          odeme,
          href: yonetici ? '#raporlar' : '#kasa-kapanisi'
        });
      });
      veri.gorevListe.slice(0, 4).forEach((gv) => {
        const acil = gv.oncelik === 'yuksek';
        yeni.push({
          id: 'gorev-' + gv.id, sutun: 'kontrol', acil,
          tur: acil ? 'ACİL' : 'GÖREV',
          ad: gv.baslik || 'Görev',
          adet: 1,
          ozet: gv.aciklama || '',
          etiketler: [[acil ? '#ACİL' : '#GÖREV', acil ? 'r' : 'a']],
          kisi: gv.atanan_adi || '',
          zaman: gv.son_tarih ? gun(gv.son_tarih) : '',
          altBilgi: `Görev #${gv.id}${gv.atanan_adi ? ' · ' + gv.atanan_adi : ''}`,
          href: '#gorevler'
        });
      });
      veri.emanetListe.slice(0, 2).forEach((em) => {
        yeni.push({
          id: 'emanet-' + em.id, sutun: 'emanet', altGrup: 'emanet',
          tur: 'EMANET',
          ad: em.karsi_eczane || 'Emanet',
          adet: Number(em.acik_adet ?? em.adet) || 0,
          ozet: `${em.ilac_adi || 'İlaç'} · ${em.yon === 'verilen' ? 'verildi' : 'alındı'}${em.telefon ? ' · ' + em.telefon : ''}`,
          etiketler: [['#EMANET', 'g']],
          kisi: em.kaydeden || '',
          zaman: gun(em.tarih),
          altBilgi: `Emanet #${em.id} · ${em.acik_adet ?? em.adet} adet`,
          href: '#emanetler',
          iletisim: em.telefon && window.EczamWA
            ? window.EczamWA.dugme(em.telefon, window.EczamWA.SABLONLAR.emanet({ ad: em.karsi_eczane, ilac: em.ilac_adi, adet: em.acik_adet ?? em.adet, tarih: em.tarih, yon: em.yon }))
              + window.EczamWA.smsDugme(em.telefon, window.EczamWA.SABLONLAR.emanet({ ad: em.karsi_eczane, ilac: em.ilac_adi, adet: em.acik_adet ?? em.adet, tarih: em.tarih, yon: em.yon }))
            : ''
        });
      });
      const faturaKarti = (f, hatali) => ({
        id: 'fatura-' + f.id, sutun: 'emanet', altGrup: 'depo', acil: hatali,
        tur: 'FATURA',
        ad: f.tedarikci_ad || `Fatura #${f.fatura_no || f.id}`,
        adet: Number(f.kalem_sayisi) || 0,
        ozet: `${f.fatura_no || '#' + f.id} · ${hatali ? 'okunamadı' : 'onay bekliyor'}`,
        etiketler: [['#FATURA', 'b']],
        zaman: gun(f.tarih || f.olusturma),
        tutar: Number(f.toplam) || 0,
        altBilgi: hatali ? 'Alış faturası okunamadı; yeniden okutun ya da elle girin' : `Alış faturası · ${f.fatura_no || f.id}`,
        href: hatali ? '#faturalar?durum=hata' : '#faturalar?durum=onay_bekleyen'
      });
      veri.faturaHatali.slice(0, 2).forEach((f) => yeni.push(faturaKarti(f, true)));
      veri.faturaBekleyen.slice(0, 3).forEach((f) => yeni.push(faturaKarti(f, false)));
      const x = uyarilar?.skt_ornek;
      if (x) {
        yeni.push({
          id: 'skt-' + x.parti_id, sutun: 'emanet', altGrup: 'depo', acil: true,
          tur: 'SKT',
          ad: x.ad || 'Yaklaşan SKT',
          adet: Number(x.stok) || 0,
          ozet: `SKT: ${gun(x.skt)} · Stok: ${x.stok ?? 0} kutu${x.parti_no ? ' · Parti ' + x.parti_no : ''}`,
          etiketler: [[x.durum === 'sona_ermis' ? '#SKT GEÇTİ' : '#SKT YAKIN', 'r']],
          zaman: gun(x.skt),
          altBilgi: 'SKT uyarısı',
          href: yonetici ? '#depo-iade' : '#ilaclar'
        });
      }
      kartlar = yeni;
    };

    const destekIzle = (soz, uygula) => {
      soz.then((yanit) => {
        if (!aktifMi()) return;
        uygula(yanit);
      });
    };

    // Destek kartlari paralel baslar ama ilk KPI cizimini bekletmez.
    destekIzle(Api.get('/api/satislar?limit=6').catch(() => null), (sonSatislar) => {
      veri.satisListe = Array.isArray(sonSatislar) ? sonSatislar.slice(0, 6) : [];
      veri.satisErisim = Array.isArray(sonSatislar);
      veri.satisYuklendi = true;
      if (ilkCizildi) {
        tahtaYenile();
        islemleriYenile();
      }
    });
    destekIzle(Api.get('/api/gorevler?durum=bekliyor').catch(() => []), (gorevler) => {
      veri.gorevListe = Array.isArray(gorevler) ? gorevler : [];
      veri.gorevYuklendi = true;
      if (ilkCizildi) {
        tahtaYenile();
        yapilacakYenile();
      }
    });
    destekIzle(Api.get('/api/recete-kontrol/ozet').catch(() => null), (recete) => {
      veri.recete = recete;
      veri.receteYuklendi = true;
      if (ilkCizildi) {
        tahtaYenile();
        yapilacakYenile();
        receteBilgiYenile();
      }
    });
    destekIzle(Api.get('/api/hedefler/aktif').catch(() => null), (hedef) => {
      veri.hedef = hedef;
      veri.hedefYuklendi = true;
      if (ilkCizildi) hedefYenile();
    });
    destekIzle(Api.get('/api/nobetler?ay=' + ayStr).catch(() => []), (nobetler) => {
      veri.nobetListe = Array.isArray(nobetler) ? nobetler : [];
      veri.nobetYuklendi = true;
      if (ilkCizildi) nobetYenile();
    });
    destekIzle(sistemDurumu().catch(() => ({ kamu: null, soguk: null })), (durum) => {
      veri.durum = durum || { kamu: null, soguk: null };
      if (ilkCizildi) durumYenile();
    });
    if (yonetici) {
      destekIzle(Api.get('/api/emanetler').catch(() => []), (emanetler) => {
        // /api/emanetler { emanetler: [...] } dondurur (eski surumler dizi dondurur)
        const emanetHam = Array.isArray(emanetler) ? emanetler : emanetler && Array.isArray(emanetler.emanetler) ? emanetler.emanetler : [];
        veri.emanetListe = emanetHam.filter((e) => e.durum === 'acik');
        veri.emanetYuklendi = true;
        if (ilkCizildi) {
          tahtaYenile();
          emanetSeritYenile();
        }
      });
      // Onay bekleyen (en eskisi once) ve okunamayan alis faturalari: sunucu suzgeciyle, tarih sinirsiz
      destekIzle(
        Promise.all([
          Api.get('/api/faturalar?durum=onay_bekleyen&sirala=tarih&yon=artan').catch(() => null),
          Api.get('/api/faturalar?durum=hata&sirala=tarih&yon=artan').catch(() => null)
        ]),
        (faturalar) => {
          const [bekleyen, hatali] = Array.isArray(faturalar) && faturalar.length === 2
            ? faturalar.map((x) => (Array.isArray(x) ? x : []))
            : [[], []];
          veri.faturaBekleyen = bekleyen;
          veri.faturaHatali = hatali;
          veri.faturaErisim = Array.isArray(faturalar[0]);
          veri.faturaYuklendi = true;
          if (ilkCizildi) {
            tahtaYenile();
            faturaSeritYenile();
          }
        }
      );
      destekIzle(Api.get('/api/faturalar/odeme-takvimi?ozet=1').catch(() => null), (odeme) => {
        veri.odeme = odeme;
        veri.odemeYuklendi = true;
        if (ilkCizildi) slotYenile('ozet-odemeler', odemelerHtml);
      });
      destekIzle(Api.get('/api/stok-analizi/ozet').catch(() => null), (stok) => {
        veri.stok = stok;
        veri.stokYuklendi = true;
        if (ilkCizildi) yapilacakYenile();
      });
      destekIzle(Api.get('/api/satislar/sgk-gruplari').catch(() => null), (sgk) => {
        veri.sgk = sgk;
        if (ilkCizildi) sgkYenile();
      });
      destekIzle(Api.get('/api/sgk-alacak/ozet').catch(() => null), (alacak) => {
        veri.sgkAlacak = alacak;
        if (ilkCizildi) sgkYenile();
      });
    }

    const [ozet, uyarilar] = await Promise.all([ozetP, uyarilarP]);
    if (!aktifMi()) return;

    const gunluk = ozet && Array.isArray(ozet.gunluk) && ozet.gunluk.length ? ozet.gunluk : [{ toplam: 0, adet: 0 }];
    const buGun = gunluk[gunluk.length - 1] || { toplam: 0, adet: 0 };
    const dun = gunluk[gunluk.length - 2] || { toplam: 0, adet: 0 };
    const degisim = (a, b) => (b > 0 ? Math.round(((a - b) / b) * 1000) / 10 : null);
    const ciroDegisim = degisim(buGun.toplam, dun.toplam);
    const adetDegisim = degisim(buGun.adet, dun.adet);

    const kritikSayi = uyarilar?.kritik_stok ?? 0;
    const sktSayi = uyarilar?.skt_yaklasan ?? 0;
    const faturaSayisi = () => veri.faturaBekleyen.length; // bağlantının açtığı listeyle ve menü rozetiyle aynı sayı
    const receteBekleyenSayisi = () => (veri.recete ? Number(veri.recete.bekleyen || 0) + Number(veri.recete.bakilacak || 0) : 0);
    const receteToplamSayisi = () => (veri.recete ? Number(veri.recete.toplam || 0) : 0);
    const siradakiNobet = () => veri.nobetListe.find((n) => n.tarih >= bugunIso);

    kartlariKur(uyarilar);

    const islemlerHtml = () => {
      if (!veri.satisYuklendi) return ozetBos('Yükleniyor…');
      const iadeler = (ozet?.son_iadeler || []).map((iade) => ({
        id: iade.id,
        ad: `Fiş #${iade.satis_id}`,
        tur: 'İADE',
        tarih: iade.tarih,
        kisi: iade.kullanici_adi,
        odeme: ODEME[iade.odeme_tipi] || iade.odeme_tipi,
        tutar: -Math.abs(iade.toplam_tutar)
      }));
      const zaman = (k) => String(k.tarih || '').replace('T', ' ');
      const islemler = [...kartlar.filter((k) => k.satis), ...iadeler]
        .sort((a, b) => zaman(b).localeCompare(zaman(a))).slice(0, 7);
      if (!islemler.length) return ozetBos(veri.satisErisim ? 'Henüz işlem kaydı yok.' : 'Son işlemler yüklenemedi.');
      return `<div class="operasyon-tablo-kapsayici"><table class="operasyon-tablo">
        <thead><tr><th>Tarih / Saat</th><th>İşlem</th><th>Fiş / Müşteri</th><th>İşlemi yapan</th><th>Ödeme</th><th class="num">Tutar</th><th>Durum</th></tr></thead>
        <tbody>${islemler.map((k) => `<tr>
          <td class="nowrap">${esc(k.tarih ? UI.tarih(k.tarih) : '—')}</td>
          <td><span class="badge ${k.satis ? 'operasyon-mavi' : 'danger'}">${esc(k.tur)}</span></td>
          <td>${k.satis ? `<button type="button" class="secondary ozet-islem" data-ozet-kart="${esc(k.id)}" aria-controls="v15-ins">${esc(k.ad)}</button>`
            : `<a href="#iadeler">${esc(k.ad)}</a>`}</td>
          <td>${esc(k.kisi || '—')}</td><td>${esc(k.odeme || '—')}</td><td class="num"><strong>${UI.tl(k.tutar)}</strong></td>
          <td>${k.iptal ? `<span class="badge danger">${WebDil.t('İptal')}</span>` : k.satis ? '<span class="badge ok">Kaydedildi</span>' : '<span class="badge danger">İade alındı</span>'}</td>
        </tr>`).join('')}</tbody></table></div>`;
    };
    const onayHtml = () => {
      if (!veri.faturaYuklendi) return ozetBos('Yükleniyor…');
      if (!veri.faturaErisim) return ozetBos('Bekleyen faturalar yüklenemedi.');
      if (!veri.faturaBekleyen.length) return ozetBos('Onay bekleyen fatura yok.');
      return `<ul class="operasyon-liste">${veri.faturaBekleyen.slice(0, 3).map((f) => `<li>
        <a class="ozet-satir-link" href="#faturalar?fatura=${Number(f.id)}"><strong>${esc(f.tedarikci_ad || 'Tedarikçi yazılmamış')}</strong><small class="operasyon-meta">${esc(f.fatura_no || '#' + f.id)} · ${esc(gun(f.tarih || f.olusturma))}</small></a>
        ${f.toplam == null ? '<small class="operasyon-meta">Tutar girilmemiş</small>' : `<strong>${esc(belgeTutari(f.toplam, f.para_birimi))}</strong>`}
      </li>`).join('')}</ul>`;
    };
    const odemelerHtml = () => {
      if (!veri.odemeYuklendi) return ozetBos('Yükleniyor…');
      if (!veri.odeme) return ozetBos('Ödeme takvimi yüklenemedi.');
      const gecikmis = veri.odeme.gecikmis?.kayitlar || [];
      const kayitlar = [...gecikmis, ...(veri.odeme.yaklasan?.kayitlar || [])];
      if (!kayitlar.length) return ozetBos('Geciken ya da 3 gün içinde ödenecek borç yok.');
      return `<ul class="operasyon-liste">${kayitlar.slice(0, 3).map((k, i) => `<li>
        <span><strong>${esc(k.firma_adi || 'Tedarikçi yazılmamış')}</strong><small class="operasyon-meta">${i < gecikmis.length ? '<b class="v15-kritik">Gecikti</b> · ' : ''}${esc(gun(k.vade))}</small></span>
        <strong>${esc(belgeTutari(k.kalan, k.para_birimi))}</strong>
      </li>`).join('')}</ul>`;
    };
    const hizliIslemlerHtml = () => {
      const n = siradakiNobet();
      return `<div class="ozet-hizli-islemler">
        <a href="#ilaclar?filtre=miadi_yaklasan"><strong>Miat Kontrolü</strong>${uyarilar?.miadi_yaklasan == null ? '' : `<small>${ozetSayi(uyarilar.miadi_yaklasan)} ürün</small>`}</a>
        ${yonetici ? `<a href="#faturalar?durum=onay_bekleyen"><strong>Fatura Onayla</strong>${veri.faturaErisim ? `<small>${ozetSayi(veri.faturaBekleyen.length)} fatura</small>` : ''}</a>
        <a href="#siparisler"><strong>Depo Siparişi</strong>${uyarilar?.kritik_stok == null ? '' : `<small>${ozetSayi(kritikSayi)} kritik ürün</small>`}</a>
        <a href="#giderler?yeni=1"><strong>Gider ekle</strong></a>`
        : '<a href="#recete-oku"><strong>Reçete Oku</strong></a>'}
        <a href="#kasa-kapanisi?kapat=1"><strong>Kasayı kapat</strong></a>
      </div>
      <a class="ozet-nobet" href="#nobetler">Sıradaki nöbet <strong>${n ? esc(gun(n.tarih)) : veri.nobetYuklendi ? 'Kayıt yok' : '…'}</strong></a>`;
    };

    const kartHtml = (k) => `
      <button type="button" class="v15-card secondary ${k.id === seciliId ? 'selected' : ''} ${k.acil ? 'urgent' : ''}" data-kid="${esc(k.id)}" aria-pressed="${k.id === seciliId}">
        <span class="v15-ctop">
          <span class="v15-cwho"><span class="v15-ctype">${esc(k.tur)}</span><span class="v15-cna">${esc(k.ad)}</span></span>
          <span class="v15-cnum ${k.acil ? 'r' : k.tur === 'EMANET' ? 'g' : ''}">${esc(k.adet)}</span>
        </span>
        ${k.ozet ? `<span class="v15-cdesc">${esc(k.ozet)}</span>` : ''}
        <span class="v15-cfoot">
          <span class="v15-tags">${k.etiketler.map(([t, c]) => `<span class="v15-tag ${c}">${esc(t)}</span>`).join('')}</span>
          <span class="v15-time">${k.kisi ? `<span class="v15-asgn" title="${esc(k.kisi)}">${esc(basHarf(k.kisi))}</span>` : ''}${esc(k.zaman)}</span>
        </span>
      </button>`;

    const bosKart = (mesaj, href, etiket) => `
      <a class="v15-card v15-bos" href="${href}">
        <span class="v15-cdesc">${esc(mesaj)}</span>
        ${etiket ? `<span class="v15-cfoot"><span class="v15-tag b">${esc(etiket)}</span></span>` : ''}
      </a>`;

    const sutunCiz = (filtre, q) => {
      const qNorm = String(q || '').trim().toLocaleLowerCase('tr-TR');
      const bosSonuc = (mesaj, href, etiket) => qNorm
        ? '<p class="gst-bos">Aramayla eşleşen kayıt yok.</p>'
        : bosKart(mesaj, href, etiket);
      const gorunen = (sutun, altGrup) =>
        kartlar.filter((k) => {
          if (k.sutun !== sutun) return false;
          if (altGrup && k.altGrup !== altGrup) return false;
          if (filtre === 'emanet' && k.sutun !== 'emanet') return false;
          if (filtre === 'acil' && !k.acil) return false;
          if (qNorm) {
            const hay = `${k.ad || ''} ${k.ozet || ''} ${k.tur || ''} ${k.altBilgi || ''}`.toLocaleLowerCase('tr-TR');
            if (!hay.includes(qNorm)) return false;
          }
          return true;
        });
      const s1 = gorunen('gelen');
      const s2 = gorunen('kontrol');
      const s3a = gorunen('emanet', 'emanet');
      const s3b = gorunen('emanet', 'depo');
      const receteBekleyen = receteBekleyenSayisi();
      const receteToplam = receteToplamSayisi();
      return `
        <div class="v15-col" data-sutun="gelen">
          <div class="v15-chead"><span class="v15-cname">Son satışlar</span><span class="v15-ccnt">${s1.length}</span></div>
          ${s1.length ? s1.map(kartHtml).join('') : veri.satisYuklendi ? bosSonuc('Henüz satış yok.', '#satis', '+ Yeni satış (F2)') : '<p class="gst-bos">Yükleniyor…</p>'}
        </div>
        <div class="v15-col" data-sutun="kontrol">
          <div class="v15-chead"><span class="v15-cname">Kontrol &amp; görevler</span><span class="v15-ccnt">${s2.length + (receteBekleyen ? 1 : 0)}</span></div>
          ${receteBekleyen ? bosKart(`${receteBekleyen} reçete kontrol bekliyor (bu ay toplam ${receteToplam}).`, '#recete-kontrol', 'Reçete Kontrol →') : ''}
          ${s2.length ? s2.map(kartHtml).join('') : veri.gorevYuklendi ? bosSonuc('Bekleyen görev yok.', '#gorevler', '+ Görev ekle') : '<p class="gst-bos">Yükleniyor…</p>'}
        </div>
        <div class="v15-col" data-sutun="hazir">
          <div class="v15-chead"><span class="v15-cname">${yonetici ? 'Emanet, fatura &amp; SKT' : 'SKT uyarıları'}</span><span class="v15-ccnt">${s3a.length + s3b.length}</span></div>
          ${yonetici ? `<div class="v15-csub"><span>Açık emanetler</span><span class="mono">${veri.emanetListe.length}</span></div>
          ${s3a.length ? s3a.map(kartHtml).join('') : veri.emanetYuklendi ? bosSonuc('Açık emanet kaydı yok.', '#emanetler', 'Emanetler →') : '<p class="gst-bos">Yükleniyor…</p>'}
          <div class="v15-csub v15-csub-ara"><span>Fatura &amp; SKT</span><span class="mono">${faturaSayisi() + sktSayi}</span></div>` : ''}
          ${s3b.length ? s3b.map(kartHtml).join('') : veri.faturaYuklendi ? bosSonuc(yonetici ? 'Onay bekleyen fatura veya yaklaşan SKT yok.' : 'Yaklaşan SKT yok.', yonetici ? '#faturalar?durum=onay_bekleyen' : '#ilaclar', yonetici ? 'Faturalar →' : '') : '<p class="gst-bos">Yükleniyor…</p>'}
        </div>`;
    };

    // Sag panel: secili kartin ayrintisi; kart secili degilse gunun kasasi
    const kapatDugmesi = '<button type="button" class="secondary v15-ins-kapat" aria-label="Ayrıntıyı kapat">✕</button>';
    const mufettisHtml = () => {
      const k = kartlar.find((x) => x.id === seciliId);
      const altButonlar = `
        <div class="v15-eylemler">
          <a class="v15-f12" href="#satis">Satışa git <span class="v15-f12-k">F2</span></a>
          <div class="v15-srow">
            ${yonetici ? '<a class="v15-sbtn" href="#emanetler">Emanet</a>' : ''}
            <a class="v15-sbtn" href="#veresiye">Veresiye</a>
            <a class="v15-sbtn" href="#gorevler">Görevler</a>
          </div>
        </div>`;
      if (!k) {
        return `
          <div class="v15-ins-head"><div class="v15-ins-ust"><span class="v15-ins-name">Bugünkü kasa</span>${kapatDugmesi}</div>
            <div class="v15-ins-sub">Ayrıntı için tahtadan bir kart seçin.</div></div>
          <div class="v15-paybox">
            <div class="v15-pbr"><span>Satış adedi</span><b>${ozet ? `${ozetSayi(buGun.adet)} fiş` : '—'}</b></div>
            <div class="v15-pbnet"><span class="v15-pbnet-baslik">Ciro</span><strong class="mono">${ozet ? UI.tl(buGun.toplam) : '—'}</strong></div>
          </div>
          ${altButonlar}`;
      }
      return `
        <div class="v15-ins-head">
          <div class="v15-ins-ust"><span class="v15-ins-name">${esc(k.ad)}</span><span class="v15-ins-sag"><span class="v15-tag g">${esc(k.tur)}</span>${kapatDugmesi}</span></div>
          <div class="v15-ins-sub mono">${esc(k.altBilgi)}</div>
        </div>
        <div class="v15-ins-item">
          <div class="v15-ins-item-top"><span>${esc(k.ozet || k.ad)}</span>${k.tutar != null ? `<span class="mono">${UI.tl(k.tutar)}</span>` : ''}</div>
          <div class="v15-ins-item-sub"><span>${k.kisi ? (k.satis ? 'Satan: ' : 'Sorumlu: ') + esc(k.kisi) : ''}</span><a class="v15-detay" href="${k.href}">Detaya git →</a></div>
        </div>
        ${k.satis ? `<div class="v15-paybox">
          <div class="v15-pbr"><span>Ödeme</span><b>${esc(k.odeme)}</b></div>
          <div class="v15-pbnet"><span class="v15-pbnet-baslik">Tutar</span><strong class="mono">${UI.tl(k.tutar)}</strong></div>
        </div>
        <div class="v15-thermal">
          ${etiketOnizlemeHtml()}
        </div>
        <button type="button" class="secondary v15-etiket-ac" data-satis="${k.satisId}">Kullanım etiketi <span class="v15-f12-k">F10</span></button>
        <button type="button" class="secondary" data-fis-goster="${k.satisId}">Fişi göster</button>` : ''}
        ${k.iletisim ? `<div class="v15-iletisim">${k.iletisim}</div>` : ''}
        ${altButonlar}`;
    };

    const degisimRozet = (v) =>
      v == null ? '<small class="gst-not">dün satış yok</small>' : `<small class="gst-not ${v >= 0 ? 'artis' : 'azalis'}">${v >= 0 ? '▲' : '▼'} %${Math.abs(v).toLocaleString('tr-TR')} düne göre</small>`;
    const kpi = (baslik, deger, alt, ad = '') => `<div class="stat-tile v15-kpi"${ad ? ` data-kpi="${ad}"` : ''}><span class="label v15-kpi-baslik">${baslik}</span><b class="value v15-kpi-deger">${deger}</b>${alt}</div>`;
    const ozetKpi = (baslik, deger, alt, ton) => `<article class="stat-tile operasyon-kpi" data-ton="${ton}">
      <h3 class="label">${baslik}</h3><strong class="value">${deger}</strong><small>${alt}</small>
    </article>`;
    const hedefIcerigi = () => {
      if (!veri.hedefYuklendi) return `<span class="label v15-kpi-baslik">Aylık hedef</span><b class="value v15-kpi-deger">…</b><small class="gst-not">Yükleniyor…</small>`;
      const hedefOran = veri.hedef && veri.hedef.hedef ? veri.hedef.gerceklesen / veri.hedef.hedef : null;
      return `<span class="label v15-kpi-baslik">Aylık hedef</span><b class="value v15-kpi-deger">${hedefOran == null ? 'Hedef yok' : '%' + Math.round(hedefOran * 100)}</b>${
        hedefOran == null
          ? `<small class="gst-not">${yonetici ? '<a href="#analiz">Hedef belirle</a>' : 'Yönetici belirler'}</small>`
          : `<small class="gst-not">${UI.tl(veri.hedef.gerceklesen)} / ${UI.tl(veri.hedef.hedef)}</small>`
      }`;
    };
    const yapilacaklarHtml = () => {
      const satirlari = `${receteSatiri(veri.recete)}${stokSatiri(veri.stok)}${
        veri.gorevListe.length
          ? veri.gorevListe.slice(0, 4).map((gv) => `<li><span class="gst-gorev-ikon ${esc(gv.oncelik)}" aria-hidden="true">${gv.oncelik === 'yuksek' ? '!' : '✓'}</span>
              <div><small>${gv.oncelik === 'yuksek' ? 'Yüksek öncelik' : gv.oncelik === 'dusuk' ? 'Düşük öncelik' : 'Görev'}</small><b>${esc(gv.baslik)}</b>${gv.aciklama ? `<span>${esc(gv.aciklama)}</span>` : ''}</div></li>`).join('')
          : ''
      }`;
      if (satirlari) return satirlari;
      return veri.gorevYuklendi && veri.receteYuklendi && veri.stokYuklendi
        ? '<li class="gst-bos">Bekleyen görev yok</li>'
        : '<li class="gst-bos">Yükleniyor…</li>';
    };

    const kamu = veri.durum.kamu;
    const soguk = veri.durum.soguk;
    const faturaAdet = faturaSayisi();
    const nobet = siradakiNobet();

    container.innerHTML = `
      <div class="v15-wrap">
        <div class="pano-ozet">
        <section class="stat-row operasyon-kpiler" aria-label="Günün temel göstergeleri">
          ${ozetKpi('Bugünkü Satış', ozet ? UI.tl(buGun.toplam) : '—', ozet ? `${ozetSayi(buGun.adet)} satış` : 'Satış özeti yüklenemedi', 'mavi')}
          ${ozetKpi('Reçete Sayısı', ozetSayi(ozet?.bugun_recete), 'Bugünkü satışlara kayıtlı reçeteler', 'yesil')}
          ${ozetKpi('Kritik Stok', ozetSayi(uyarilar?.kritik_stok), '<a href="#ilaclar?filtre=kritik">Kritik ürünleri gör</a>', 'tehlike')}
          ${ozetKpi('Miadı Yaklaşan', ozetSayi(uyarilar?.miadi_yaklasan), '<a href="#ilaclar?filtre=miadi_yaklasan">90 gün içinde</a>', 'uyari')}
        </section>
        <nav class="ozet-hizli" data-slot="ozet-hizli" aria-label="Hızlı İşlemler">${hizliIslemlerHtml()}</nav>
        <div class="ozet-ana-izgara">
          <div class="ozet-uyarilar">
            ${ozetPaneli('Acil Stok ve Miat Uyarıları', stokUyarilari(uyarilar), '<a href="#ilaclar">Stok listesi</a>')}
            ${yonetici ? ozetPaneli('Onay Bekleyen Faturalar', onayHtml(), '<a href="#faturalar?durum=onay_bekleyen">Tümünü gör</a>', 'ozet-faturalar') : ''}
            ${yonetici ? ozetPaneli('Vadesi Gelen Ödemeler', odemelerHtml(), '<a href="#faturalar?sekme=odemeler">Ödemeler</a>', 'ozet-odemeler') : ''}
          </div>
          ${ozetPaneli('Son İşlemler', islemlerHtml(), `<a href="${yonetici ? '#raporlar' : '#kasa-kapanisi'}">${yonetici ? 'Raporlar' : 'Kasa kapanışı'}</a>`, 'ozet-islemler')}
        </div>
        ${ozet && !Number(buGun.adet) && !Number(buGun.toplam) ? '' : `<div class="ozet-alt-izgara">
          ${ozetPaneli('Saatlik Satış Dağılımı', saatlikSatis(ozet?.saatlik_tam))}
          ${ozetPaneli('Tahsilat Kırılımı', tahsilatListesi(ozet?.tahsilat))}
        </div>`}
        </div>
        <div class="pano-banko">
        <nav class="v15-ribbon" aria-label="Hızlı modüller">
          <a class="v15-tool" href="#anasayfa"><span>← Günün özeti</span></a>
          <a class="v15-tool" href="#satis"><span>Satış <span class="tk">F2</span></span></a>
          <a class="v15-tool" href="#recete-kontrol"><span>Reçete Kontrol <span class="tk">F3</span></span></a>
          ${yonetici ? `<a class="v15-tool" data-ribbon="faturalar" href="#faturalar${faturaAdet ? '?durum=onay_bekleyen' : ''}">${faturaAdet ? `<span class="v15-cnt">${faturaAdet}</span>` : ''}<span>Faturalar <span class="tk">F4</span></span></a>` : ''}
          ${yonetici ? `<a class="v15-tool" data-ribbon="emanetler" href="#emanetler">${veri.emanetListe.length ? `<span class="v15-cnt a">${veri.emanetListe.length}</span>` : ''}<span>Emanet</span></a>` : ''}
          <a class="v15-tool" href="#veresiye"><span>Veresiye <span class="tk">F6</span></span></a>
          ${yonetici ? '<a class="v15-tool" href="#mal-kabul"><span>Mal Kabul</span></a><a class="v15-tool" href="#its"><span>İTS Defteri</span></a>' : ''}
          <a class="v15-tool" href="#ilaclar"><span>İlaç &amp; Stok</span></a>
        </nav>

        <details class="card v15-ozet" open>
          <summary>Banko özeti ve yapılacaklar</summary>
          <div class="v15-ozet-govde">
            <div class="stat-row v15-kpiler">
              ${kpi('Bugünkü ciro', ozet ? UI.tl(buGun.toplam) : '—', ozet ? degisimRozet(ciroDegisim) : '', 'ciro')}
              ${kpi('Satış', ozet ? `${ozetSayi(buGun.adet)} <small>adet</small>` : '—', ozet ? degisimRozet(adetDegisim) : '', 'satis')}
              <div class="stat-tile v15-kpi" data-kpi="hedef">${hedefIcerigi()}</div>
              ${kpi('Stok uyarıları', uyarilar ? ozetSayi(kritikSayi + sktSayi) : '—', uyarilar
                ? `<small class="gst-not"><a href="#ilaclar?filtre=kritik">${kritikSayi} kritik stok</a> · <a href="${yonetici ? '#depo-iade' : '#ilaclar'}">${sktSayi} SKT yakın</a></small>`
                : '', 'stok')}
            </div>
            <div class="v15-yapilacak">
              <div class="gst-bolum-baslik"><h3>Yapılacaklar</h3><a href="#gorevler">tümü</a></div>
              <ul class="gst-gorevler" data-slot="yapilacak">${yapilacaklarHtml()}</ul>
            </div>
          </div>
        </details>

        <div class="v15-main">
          <section class="v15-board" aria-label="Banko tahtası">
            <div class="v15-bhead">
              <div class="v15-bh-l">
                <h2 class="v15-title">Banko tahtası</h2>
                <div class="v15-stats">
                  <span>Kasa: <b>${ozet ? UI.tl(buGun.toplam) : '—'}</b></span>
                  <span>Bugün: <b>${ozet ? `${ozetSayi(buGun.adet)} satış` : '—'}</b></span>
                  <span data-stat="recete">Kontrol: <b>${receteBekleyenSayisi()} reçete</b></span>
                </div>
              </div>
              <div class="v16-toolbar">
                <div class="v16-search">
                  <input id="v16-board-ara" type="search" placeholder="Tahtada ara..." aria-label="Tahtada ara" />
                  <span class="ez-kbd">/</span>
                </div>
                <div class="v15-filters">
                  <button type="button" class="v15-fpill active" data-filtre="tumu" aria-pressed="true">Tümü (${kartlar.length})</button>
                  <button type="button" class="v15-fpill" data-filtre="acil" aria-pressed="false">Acil &amp; SKT</button>
                  ${yonetici ? '<button type="button" class="v15-fpill" data-filtre="emanet" aria-pressed="false">Emanet &amp; fatura</button>' : ''}
                </div>
              </div>
            </div>
            <form class="v15-hizli" id="v15-hizli" role="search" aria-label="Satışa ürün ekle">
              <input id="v15-urun-ara" type="search" autocomplete="off" placeholder="+ Satışa ürün ekle: barkod ya da ürün adı" aria-label="Satışa eklenecek ürün: barkod ya da ürün adı" />
              <div id="v15-urun-sonuc" class="v15-urun-sonuc" hidden></div>
              <div id="v15-hizli-sepet" class="v15-hizli-sepet" aria-live="polite" hidden></div>
            </form>
            <div class="v15-cols" id="v15-cols">${sutunCiz(aktifFiltre, aramaMetni)}</div>
          </section>

          <aside class="v15-ins" id="v15-ins" aria-label="Seçili kart"></aside>
        </div>

        <div data-slot="sgk">${sgkSeridi(veri.sgk)}${sgkAlacakSeridi(veri.sgkAlacak)}</div>
        <footer class="v15-footer" aria-label="Durum şeridi">
          <div class="v15-fg">
            <span data-footer="kamu">${kamu ? `<span class="v15-kamu"><span class="sb-nokta ${kamu.sinif}"></span><b>${esc(kamu.metin)}</b></span>` : ''}</span>
            <span data-footer="recete">Bu ay reçete: <b>${receteToplamSayisi()}</b></span>
            <span>Kritik stok: <b>${ozetSayi(uyarilar?.kritik_stok)}</b></span>
          </div>
          <div class="v15-fg">
            <span>Günlük kasa: <b>${ozet ? UI.tl(buGun.toplam) : '—'}</b></span>
            ${yonetici ? `<span data-footer="emanet">Açık emanet: <b>${veri.emanetListe.length}</b></span>` : ''}
            <span>SKT (&lt;30 gün): <b class="v15-kritik">${ozetSayi(uyarilar?.skt_yaklasan)}</b></span>
            <span data-footer="soguk">${soguk ? `<span class="v15-soguk"><span class="sb-nokta ${soguk.sinif}"></span>${esc(soguk.metin)}</span>` : ''}</span>
            <span data-footer="nobet">Nöbet: <b>${nobet ? gun(nobet.tarih) : veri.nobetYuklendi ? 'planlı yok' : '…'}</b></span>
          </div>
        </footer>
        </div>
      </div>
    `;

    // Gunun ozetinde ve 1440 pikselden dar ekranda sag panel, karta tiklayinca sagdan acilan cekmecedir (kapat dugmesi ve Esc)
    const panel = container.querySelector('#v15-ins');
    const cekmeceMi = () => container.dataset?.pano === 'ozet' || window.matchMedia('(max-width: 1439px)').matches;
    let acanKart = null;
    const cekmeceKapat = () => {
      if (!panel.classList.contains('acik')) return;
      panel.classList.remove('acik');
      if (acanKart && document.body.contains(acanKart)) acanKart.focus();
    };
    const paneliCiz = () => {
      panel.innerHTML = mufettisHtml();
      const k = kartlar.find((x) => x.id === seciliId);
      seciliSatisId = k && k.satis ? k.satisId : null;
      panel.querySelector('.v15-ins-kapat').addEventListener('click', cekmeceKapat);
      const etiketDugmesi = panel.querySelector('.v15-etiket-ac');
      if (etiketDugmesi) etiketDugmesi.addEventListener('click', () => etiketAc(Number(etiketDugmesi.dataset.satis)));
      if (seciliSatisId) etiketOnizle(panel.querySelector('.v15-thermal'), seciliSatisId);
    };
    paneliCiz();
    const escDinle = (e) => {
      if (panel.isConnected === false) return belgeDinleyicileriniKaldir();
      if (e.key === 'Escape' && panel.classList.contains('acik')) cekmeceKapat();
    };
    const kartlariBagla = (icinden = container, secici = '.v15-card[data-kid]') => {
      icinden.querySelectorAll(secici).forEach((el) => {
        el.addEventListener('click', () => {
          const id = el.dataset.kid || el.dataset.ozetKart;
          const ayni = seciliId === id;
          seciliId = ayni && !cekmeceMi() && !el.dataset.ozetKart ? null : id;
          container.querySelectorAll('.v15-card[data-kid]').forEach((c) => {
            c.classList.toggle('selected', c.dataset.kid === seciliId);
            c.setAttribute('aria-pressed', String(c.dataset.kid === seciliId));
          });
          paneliCiz();
          if (cekmeceMi()) {
            acanKart = el;
            panel.classList.add('acik');
            panel.querySelector('.v15-ins-kapat').focus();
          } else if (el.dataset.ozetKart) {
            panel.setAttribute('tabindex', '-1');
            panel.focus();
          }
        });
      });
    };
    const slotYenile = (ad, html) => {
      const slot = container.querySelector(`[data-slot="${ad}"]`);
      if (slot) slot.innerHTML = html();
      return slot;
    };
    const sonIslemleriBagla = (slot) => {
      if (slot) kartlariBagla(slot, '[data-ozet-kart]');
    };
    tahtaYenile = () => {
      kartlariKur(uyarilar);
      const sutunKutu = container.querySelector('#v15-cols');
      if (sutunKutu) sutunKutu.innerHTML = sutunCiz(aktifFiltre, aramaMetni);
      const tumuDugme = container.querySelector('.v15-fpill[data-filtre="tumu"]');
      if (tumuDugme) tumuDugme.textContent = `Tümü (${kartlar.length})`;
      kartlariBagla();
    };
    islemleriYenile = () => sonIslemleriBagla(slotYenile('ozet-islemler', islemlerHtml));
    yapilacakYenile = () => {
      const liste = container.querySelector('[data-slot="yapilacak"]');
      if (liste) liste.innerHTML = yapilacaklarHtml();
    };
    hedefYenile = () => {
      const kutu = container.querySelector('[data-kpi="hedef"]');
      if (kutu) kutu.innerHTML = hedefIcerigi();
    };
    faturaSeritYenile = () => {
      slotYenile('ozet-faturalar', onayHtml);
      slotYenile('ozet-hizli', hizliIslemlerHtml);
      const link = container.querySelector('[data-ribbon="faturalar"]');
      if (!link) return;
      const sayi = faturaSayisi();
      link.setAttribute('href', `#faturalar${sayi ? '?durum=onay_bekleyen' : ''}`);
      link.innerHTML = `${sayi ? `<span class="v15-cnt">${sayi}</span>` : ''}<span>Faturalar <span class="tk">F4</span></span>`;
    };
    emanetSeritYenile = () => {
      const link = container.querySelector('[data-ribbon="emanetler"]');
      if (link) {
        link.innerHTML = `${veri.emanetListe.length ? `<span class="v15-cnt a">${veri.emanetListe.length}</span>` : ''}<span>Emanet</span>`;
      }
      const alt = container.querySelector('[data-footer="emanet"]');
      if (alt) alt.innerHTML = `Açık emanet: <b>${veri.emanetListe.length}</b>`;
    };
    receteBilgiYenile = () => {
      const ust = container.querySelector('[data-stat="recete"]');
      if (ust) ust.innerHTML = `Kontrol: <b>${receteBekleyenSayisi()} reçete</b>`;
      const alt = container.querySelector('[data-footer="recete"]');
      if (alt) alt.innerHTML = `Bu ay reçete: <b>${receteToplamSayisi()}</b>`;
    };
    nobetYenile = () => {
      slotYenile('ozet-hizli', hizliIslemlerHtml);
      const alt = container.querySelector('[data-footer="nobet"]');
      if (!alt) return;
      const n = siradakiNobet();
      alt.innerHTML = `Nöbet: <b>${n ? gun(n.tarih) : 'planlı yok'}</b>`;
    };
    durumYenile = () => {
      const k = veri.durum.kamu;
      const s = veri.durum.soguk;
      const kamuEl = container.querySelector('[data-footer="kamu"]');
      if (kamuEl) kamuEl.innerHTML = k ? `<span class="v15-kamu"><span class="sb-nokta ${k.sinif}"></span><b>${esc(k.metin)}</b></span>` : '';
      const sogukEl = container.querySelector('[data-footer="soguk"]');
      if (sogukEl) sogukEl.innerHTML = s ? `<span class="v15-soguk"><span class="sb-nokta ${s.sinif}"></span>${esc(s.metin)}</span>` : '';
    };
    sgkYenile = () => {
      const slot = container.querySelector('[data-slot="sgk"]');
      if (slot) slot.innerHTML = sgkSeridi(veri.sgk) + sgkAlacakSeridi(veri.sgkAlacak);
    };

    container.querySelectorAll('.v15-fpill').forEach((btn) => {
      btn.addEventListener('click', () => {
        aktifFiltre = btn.dataset.filtre;
        container.querySelectorAll('.v15-fpill').forEach((x) => {
          x.classList.toggle('active', x === btn);
          x.setAttribute('aria-pressed', String(x === btn));
        });
        tahtaYenile();
      });
    });
    const tahtaAra = container.querySelector('#v16-board-ara');
    if (tahtaAra) {
      tahtaAra.addEventListener('input', () => {
        aramaMetni = tahtaAra.value;
        tahtaYenile();
      });
    }
    const slashDinle = (e) => {
      if (panel.isConnected === false) return belgeDinleyicileriniKaldir();
      if (e.key !== '/' || e.ctrlKey || e.altKey || e.metaKey) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (tahtaAra && tahtaAra.offsetParent !== null) {
        e.preventDefault();
        tahtaAra.focus();
      }
    };
    belgeDinleyicileriniBagla(container, [escDinle, slashDinle]);
    kartlariBagla();
    sonIslemleriBagla(container.querySelector('[data-slot="ozet-islemler"]'));
    hizliSatisBagla(container);
    ilkCizildi = true;
  }

  // Ana sayfadan hizli satis hazirligi: urun barkod ya da adla bulunur, liste sessionStorage ile
  // Satis ekranindaki sepete aktarilir. "Alinan" tutar girilince para ustu gercek toplamla hesaplanir.
  const HIZLI_ANAHTAR = 'eczam-satisa-ekle';
  const hizliListe = () => {
    try {
      const l = JSON.parse(sessionStorage.getItem(HIZLI_ANAHTAR) || '[]');
      return Array.isArray(l) ? l.filter((u) => u && Number.isInteger(u.id)) : [];
    } catch {
      return [];
    }
  };
  const hizliKaydet = (liste) => {
    try {
      if (liste.length) sessionStorage.setItem(HIZLI_ANAHTAR, JSON.stringify(liste));
      else sessionStorage.removeItem(HIZLI_ANAHTAR);
    } catch { /* Depolama yoksa liste yalnizca bu ekranda kalir */ }
  };
  const kurus = (n) => Math.round((Number(n) || 0) * 100) / 100;
  function hizliOzet(liste, alinan) {
    const toplam = kurus(liste.reduce((t, u) => t + (Number(u.satis_fiyati) || 0) * (Number(u.adet) || 1), 0));
    const al = Number(alinan);
    if (!Number.isFinite(al) || al <= 0) return { toplam, paraUstu: null, eksik: null };
    return al >= toplam ? { toplam, paraUstu: kurus(al - toplam), eksik: null } : { toplam, paraUstu: null, eksik: kurus(toplam - al) };
  }

  function hizliSatisBagla(container) {
    const form = container.querySelector('#v15-hizli');
    if (!form) return;
    const girdi = form.querySelector('#v15-urun-ara');
    const sonucKutu = form.querySelector('#v15-urun-sonuc');
    const sepetKutu = form.querySelector('#v15-hizli-sepet');
    let sonuclar = [];
    let zamanlayici = null;
    let istekNo = 0;
    let alinan = '';

    const sepetCiz = () => {
      const liste = hizliListe();
      sepetKutu.hidden = !liste.length;
      if (!liste.length) return void (sepetKutu.innerHTML = '');
      const o = hizliOzet(liste, alinan);
      sepetKutu.innerHTML = `
        <ul class="v15-hizli-liste">${liste.map((u, i) => `<li><span>${esc(u.ad)}${u.adet > 1 ? ` × ${u.adet}` : ''}</span><span class="mono">${UI.tl(kurus(u.satis_fiyati * (u.adet || 1)))}</span>
          <button type="button" class="secondary v15-hizli-sil" data-sil="${i}" aria-label="${esc(u.ad)} listeden çıkar">✕</button></li>`).join('')}</ul>
        <div class="v15-hizli-alt">
          <span>Toplam: <b class="mono" id="v15-hizli-toplam">${UI.tl(o.toplam)}</b></span>
          <label>Alınan: <input id="v15-hizli-alinan" type="text" inputmode="decimal" data-sayi-alan="2" min="0" step="0.01" value="${esc(alinan)}" /> ₺</label>
          <span id="v15-hizli-ustu">${o.paraUstu != null ? `Para üstü: <b class="mono">${UI.tl(o.paraUstu)}</b>` : o.eksik != null ? `Eksik: <b class="mono v15-kritik">${UI.tl(o.eksik)}</b>` : ''}</span>
          <a class="v15-f12 v15-hizli-git" href="#satis">Satışa aktar <span class="v15-f12-k">F2</span></a>
        </div>
        <div class="v16-bills" role="group" aria-label="Hızlı banknot seçimi">
          <button type="button" class="v16-bill" data-banknot="${o.toplam}">Tam</button>
          <button type="button" class="v16-bill" data-banknot="50">50₺</button>
          <button type="button" class="v16-bill" data-banknot="100">100₺</button>
          <button type="button" class="v16-bill" data-banknot="200">200₺</button>
        </div>`;
      sepetKutu.querySelectorAll('[data-sil]').forEach((b) => b.addEventListener('click', () => {
        const l = hizliListe();
        l.splice(Number(b.dataset.sil), 1);
        hizliKaydet(l);
        sepetCiz();
      }));
      const alinanGirdi = sepetKutu.querySelector('#v15-hizli-alinan');
      const ustuGuncelle = () => {
        alinan = alinanGirdi.value;
        const y = hizliOzet(hizliListe(), alinan);
        sepetKutu.querySelector('#v15-hizli-ustu').innerHTML = y.paraUstu != null ? `Para üstü: <b class="mono">${UI.tl(y.paraUstu)}</b>`
          : y.eksik != null ? `Eksik: <b class="mono v15-kritik">${UI.tl(y.eksik)}</b>` : '';
      };
      alinanGirdi.addEventListener('input', ustuGuncelle);
      sepetKutu.querySelectorAll('.v16-bill').forEach((b) => b.addEventListener('click', () => {
        alinanGirdi.value = b.dataset.banknot;
        ustuGuncelle();
      }));
    };

    const ekle = (u) => {
      if (!u) return;
      if (!(Number(u.stok) > 0)) return UI.toast(`${u.ad}: stokta yok`, 'error');
      const l = hizliListe();
      const var_ = l.find((x) => x.id === u.id);
      if (var_) var_.adet = Math.min(Number(u.stok), (var_.adet || 1) + 1);
      else l.push({ id: u.id, ad: u.ad, satis_fiyati: Number(u.satis_fiyati) || 0, stok: Number(u.stok) || 0, receteli: u.receteli, recete_turu: u.recete_turu || null, urun_tipi: u.urun_tipi || 'ilac', adet: 1 });
      hizliKaydet(l);
      girdi.value = '';
      sonucKutu.hidden = true;
      sonuclar = [];
      sepetCiz();
      girdi.focus();
    };

    const ara = async () => {
      const q = girdi.value.trim();
      const no = ++istekNo;
      if (q.length < 2) {
        sonucKutu.hidden = true;
        return;
      }
      const satirlar = await Api.get('/api/ilaclar?q=' + encodeURIComponent(q) + '&limit=6').catch(() => []);
      if (no !== istekNo) return; // eski yanit yeni aramanin ustune yazmasin
      sonuclar = Array.isArray(satirlar) ? satirlar : [];
      sonucKutu.hidden = false;
      sonucKutu.innerHTML = sonuclar.length
        ? sonuclar.map((u, i) => `<button type="button" class="secondary v15-urun" data-i="${i}"><span>${esc(u.ad)}</span><span class="mono">${UI.tl(u.satis_fiyati)} · stok ${esc(u.stok)}</span></button>`).join('')
        : '<div class="v15-urun-yok">Ürün bulunamadı</div>';
      sonucKutu.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => ekle(sonuclar[Number(b.dataset.i)])));
    };

    girdi.addEventListener('input', () => {
      clearTimeout(zamanlayici);
      zamanlayici = setTimeout(ara, 250);
    });
    // Enter (barkod okuyucu da Enter gonderir) arama kutusunda yakalanir: formda "Alinan" kutusu da olunca
    // tarayici formu kendiliginden gondermez
    form.addEventListener('submit', (e) => e.preventDefault());
    girdi.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      clearTimeout(zamanlayici);
      await ara();
      const q = girdi.value.trim();
      // Barkod okutuldu ya da tek sonuc: dogrudan eklenir
      const tam = sonuclar.find((u) => u.barkod && u.barkod === q);
      if (tam) ekle(tam);
      else if (sonuclar.length === 1) ekle(sonuclar[0]);
    });
    sepetCiz();
  }

  window.EczamGosterge = { render, sistemDurumu, kisayolRotasi, kamuOzeti, sogukOzeti, hizliOzet };
})();
