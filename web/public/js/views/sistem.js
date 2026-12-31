/* global SayfaIsleri */
// Sistem durumu (yonetici): surum, calisma suresi, veritabani boyutu, tablo kayit
// sayilari, son otomatik yedek ve aktif oturumlar.
(function () {
  const AYAR_API = '/api/sistem/ayarlar';

  function aramaKatla(metin) {
    return metin.normalize('NFC').toLocaleLowerCase('tr-TR').replace(/ı/g, 'i')
      .normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim();
  }

  const AYAR_GRUPLARI = [
    ['eczane', 'Eczane', ['isletme-kart'], [
      'İşletme ayarlarını açın. Kasiyerin uygulayabileceği en yüksek sepet indirimini yüzde olarak girip kaydedin.',
      'Kör kasa kapanışını açarsanız kasiyer, sayımı tamamlamadan sistemin beklediği tutarı göremez.',
      'Dövizle tahsilat alıyorsanız kullanacağınız kurları girin veya TCMB’den alın. Kasada kullanmadan önce gösterilen kuru kontrol edin.'
    ]],
    ['kullanicilar', 'Kullanıcılar', ['kullanicilar-kart'], [
      'Kullanıcıları açın. Her çalışan için ayrı bir hesap kullanın.',
      'Çalışanın yapacağı işe uygun rolü ve çalıştığı şubeyi seçin. Örneğin, yalnız kasada çalışan personel için Kasiyer rolünü seçin.',
      'Kaydettikten sonra hesapla giriş yapıp gerekli menülerin göründüğünü kontrol edin. Artık kullanılmayan hesapları pasife alın.'
    ]],
    ['etiket', 'Yazıcı ve Etiket', ['etiket-kart'], [
      'Raf etiketlerini açın ve yazıcıda takılı etikete uygun ölçüyü seçin.',
      'Bir ürün ekleyin. Önizlemede ürün adını, fiyatını ve barkodu kontrol edin.',
      'Önce tek etiket basın. Yazdırma penceresinde doğru yazıcıyı ve kâğıt ölçüsünü seçin. Kenarlar kesilmiyorsa toplu baskıya geçin.'
    ]],
    ['yedek', 'Yedek', ['yedek-kart', 'yedek-saglik'], [
      'Yedekleme ekranında belge ve görsellerin yedeğe dahil edilip edilmediğini kontrol edin.',
      'Şimdi yedek al düğmesiyle bir kopya oluşturun. Son yedek tarihini kontrol edin ve kopyayı güvenli bir yerde saklayın.',
      'Yedek Sağlığı bölümünde Şimdi test et düğmesiyle son yedeğin okunabildiğini sınayın. Gerçek geri yüklemeden önce mevcut verinin ayrıca yedeğini alın.'
    ]],
    ['gorunum', 'Görünüm', ['gorunum-kart', 'hafif-kart'], [
      'Görünüm ayarlarını açın. Tema, yazı boyutu ve menü tercihlerini bu tarayıcı için seçin.',
      'Ekran yavaş tepki veriyorsa Hafif kip düğmesini deneyin. Görsel efektler hemen azalır.',
      'Tercihlerinizi baştan yapmak için Görünümü varsayılana döndür düğmesini kullanın. Onay vermeden önce sıfırlamayı kontrol edin.'
    ]],
    ['bildirimler', 'Bildirimler', ['gs-kart', 'aylik-rapor-kart', 'bildirim-varsayilan'], [
      'Gün sonu özeti için alıcı adreslerini ve gönderim saatini girin. Birden çok adresi virgülle ayırın.',
      'Bugünün özetini göster düğmesiyle içeriği inceleyin. Otomatik gönderimi açmadan önce e-posta bağlantısının yapılandırıldığını kontrol edin.',
      'Bu şubenin aylık raporunu kendi kartından ayrı ayarlayın. Bildirimleri varsayılana döndür seçeneği günlük özet ve aylık rapor e-posta ayarlarını sıfırlar.'
    ]],
    ['baglantilar', 'Bağlantılar', ['kamu-kart', 'okc-kart', 'sms-kart', 'fatura-klasoru', 'fatura-eposta'], [
      'Medula ve İTS ayarlarında doğru şubeyi ve çalışma modunu seçin. Deneme sonucunu canlı bağlantı doğrulaması olarak kullanmayın.',
      'ÖKC kartında cihaz bağlantısını kontrol edin. Canlı fiş işlemi öncesinde cihaz ve kurulum yetkilisiyle doğrulayın.',
      'SMS sağlayıcısı sunucudan ayarlanır. Bağlantıyı kontrol etmek için Test SMS düğmesini, gönderim izni olan bir test numarasıyla kullanın.',
      'Fatura klasörü kullanacaksanız sunucunun okuyabileceği klasörü seçin. Önce bir örnek fatura ile kontrol edin.',
      'Faturalar e-postayla geliyorsa posta kutusunu ve izinli gönderenleri yazın. Açmadan önce Bağlantıyı dene düğmesini kullanın; gelen faturaları kontrol edip siz onaylarsınız.'
    ]],
    ['guvenlik', 'Güvenlik', ['https-kart', 'iki-adim-politika', 'kvkk-saklama', 'ekran-kilit-kart'], [
      'HTTPS kartında bağlantı durumunu inceleyin. Yönlendirmeyi değiştirmeden önce kullandığınız bilgisayar ve telefonun güvenli adrese eriştiğini kontrol edin.',
      'Yöneticiler için iki adımlı girişi zorunlu yapmadan önce doğrulama uygulamalarının ve kurtarma kodlarının hazır olduğunu doğrulayın.',
      'KVKK saklama alanını eczanenizin kayıt saklama planıyla karşılaştırın. Süreyi kısaltmadan önce hangi kayıtların etkileneceğini kontrol edin.',
      'Ortak bilgisayarda boşta ekran kilidi süresini seçin. Ayar bu tarayıcıya uygulanır.'
    ]],
    ['yapay-zeka', 'Yapay zekâ', ['ai-kart', 'asistan-izin-kart', 'asistan-serbest-kart', 'asistan-kucuk-kart', 'fatura-yz-izin-kart'], [
      'Yapay zekâ kartında bağlantı durumuna bakın. Anahtarı sunucu ortamında ayarlayın ve başkalarıyla paylaşmayın.',
      'Asistan araç izinlerinde, bu şubede her rolün hangi araçları kullanabileceğini seçip kaydedin. Bir izin değişince açık işlem önizlemelerini yeniden hazırlayın.',
      'Serbest sohbet kapalı gelir. Açmadan önce hangi bilgilerin gönderildiğini okuyun ve personele hasta bilgisi yazmamasını söyleyin.',
      'Küçük düzeltmeleri sormadan yap ayarı kapalı gelir. Açsanız da para, stok ve silme işlemleri her zaman onayınızı bekler.',
      'Faturaları yapay zekâ ile okuma iznini bu şube için bir kez açın ya da kapatın. Açıkken belge başına onay sorulmaz. "Olduğu gibi gönder" kapalıysa kişisel bilgiler önce maskelenir.'
    ]],
    ['sistem', 'Sistem', ['sistem-ozet', 'guncelleme-kart', 'sunucu-kart'], [
      'Sürümü, sunucu saatini ve son yedek tarihini kontrol edin.',
      'Güncelleme biçimini seçin. Otomatik güncelleme, yazdığınız saat aralığında kasada işlem yokken çalışır.',
      'Yenilikleri okumak için Sunucu kartındaki Sürüm notlarını göster düğmesini kullanın.'
    ]],
    ['bakim', 'Bakım', ['hiz-saglik', 'yavas-istekler', 'ayar-aktarim', 'ayar-gecmisi', 'ornek-veri-kart', 'tablo-kart'], [
      'Yavaşlama varsa Hız testini başlat düğmesini kullanın. Yavaş istekler kartıyla hangi işlemin beklettiğine bakın.',
      'Ayarları taşımak için JSON dosyasını dışa aktarın. İçe aktarırken önce ve sonra değerlerini inceleyip yalnızca beklediğiniz değişiklikleri onaylayın.',
      'Son değişiklikler bölümünden bu şubenin yakın tarihli sunucu ayarlarını ve kimin değiştirdiğini kontrol edin.'
    ]]
  ];

  // Bir seferde tek bölüm görünür (#sistem?bolum=yedek); arama yazılınca eşleşen kartlar bütün bölümlerden gelir
  function ayarGruplariniKur(container, ilkBolum) {
    let aktif = AYAR_GRUPLARI.some(([id]) => id === ilkBolum) ? ilkBolum : 'sistem';
    const alan = container.querySelector('#ayar-gruplari');
    const nav = container.querySelector('#ayar-atlama');
    const gruplar = AYAR_GRUPLARI.map(([id, baslik, kartIdleri, adimlar]) => {
      const bolum = document.createElement('section');
      bolum.id = `ayar-grup-${id}`;
      bolum.innerHTML = `<h2 tabindex="-1">${UI.esc(baslik)}</h2>
        <details class="ayar-rehber"><summary>Nasıl kullanılır?</summary>
          <ol>${adimlar.map((adim) => `<li>${UI.esc(adim)}</li>`).join('')}</ol>
        </details>`;
      const rehber = bolum.querySelector('.ayar-rehber');
      const kartlar = kartIdleri.map((kart) => container.querySelector(`#${kart}`));
      bolum.append(...kartlar);
      alan.append(bolum);
      const link = document.createElement('a');
      link.href = `#${bolum.id}`;
      link.textContent = baslik;
      link.addEventListener('click', (e) => {
        e.preventDefault();
        aktif = id;
        arama.value = '';
        suz();
        history.replaceState(history.state, '', `#sistem?bolum=${id}`);
        bolum.querySelector('h2').focus();
      });
      nav.append(link);
      return { id, baslik, bolum, rehber, kartlar, link };
    });

    const arama = container.querySelector('#ayar-arama');
    const bos = container.querySelector('#ayar-sonuc-yok');
    function suz() {
      const sorgu = aramaKatla(arama.value);
      const kelimeler = sorgu ? sorgu.split(' ') : [];
      let bulunan = 0;
      for (const { id, baslik, bolum, rehber, kartlar, link } of gruplar) {
        let eslesen = 0;
        for (const kart of kartlar) {
          const metinler = [...kart.querySelectorAll('h3, label, [data-ayar-aciklama]')].map((oge) => oge.textContent);
          const metin = aramaKatla([baslik, kart.dataset.ayarSozcukleri || '', ...metinler].join(' '));
          const eslesme = kelimeler.every((kelime) => metin.includes(kelime));
          kart.classList.toggle('ayar-suzuldu', !eslesme);
          kart.toggleAttribute('data-ayar-eslesme', Boolean(sorgu && eslesme && !kart.hidden));
          if (eslesme && !kart.hidden) eslesen++;
        }
        link.hidden = eslesen === 0;
        bolum.hidden = sorgu ? link.hidden : id !== aktif;
        if (!sorgu && id === aktif) link.setAttribute('aria-current', 'true');
        else link.removeAttribute('aria-current');
        rehber.hidden = Boolean(sorgu);
        bulunan += eslesen;
      }
      bos.hidden = bulunan !== 0;
    }
    arama.addEventListener('input', suz);
    arama.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !arama.value) return;
      e.stopPropagation();
      arama.value = '';
      suz();
    });
    const gozlemci = new MutationObserver(suz);
    for (const { kartlar } of gruplar) {
      for (const kart of kartlar) {
        gozlemci.observe(kart, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
      }
    }
    suz();
  }

  function yonlendirmeKarti(id, baslik, aciklama, adres, etiket, sozcukler = '') {
    return `<div class="card" id="${id}" data-ayar-sozcukleri="${sozcukler}"><h3>${baslik}</h3>
      <p class="form-ipucu" data-ayar-aciklama>${aciklama}</p><a class="hap-link ikincil-link" href="${adres}">${etiket}</a></div>`;
  }

  function ayarOnayi(baslik, icerik, eylem, uygula) {
    const modal = UI.openModal(`<h3>${baslik}</h3>${icerik}<div class="modal-actions">
      <button type="button" class="secondary" data-vazgec>Vazgeç</button><button type="button" data-uygula>${eylem}</button></div>`);
    modal.querySelector('[data-vazgec]').addEventListener('click', () => UI.closeModal(modal));
    const dugme = modal.querySelector('[data-uygula]');
    dugme.addEventListener('click', async () => {
      dugme.disabled = true;
      try {
        await uygula();
        if (modal.isConnected) UI.closeModal(modal);
      } catch (err) {
        UI.toast(err.message, 'error');
        dugme.disabled = false;
      }
    });
  }

  function ornekVeriAraclari(container) {
    const dugme = container.querySelector('#ornek-veri-bak');
    dugme.addEventListener('click', UI.kilitli(async () => {
      dugme.disabled = true;
      try {
        const d = await Api.get('/api/sistem/ornek-veri');
        const s = d.sayilar;
        const gruplar = [['Ürünler', d.silinecek.urunler], ['Müşteriler', d.silinecek.musteriler], ['Depolar', d.silinecek.tedarikciler], ['Şubeler', d.silinecek.subeler]];
        const silinecek = d.toplam
          ? `<p><b>Silinecek: ${s.urunler} ürün (stoklarıyla), ${s.musteriler} müşteri, ${s.tedarikciler} depo, ${s.subeler} şube.</b> Önce yedek alınır.</p>
            ${gruplar.filter(([, liste]) => liste.length).map(([ad, liste]) => `<h4>${ad}</h4><ul>${liste.map((k) => `<li>${UI.esc(k.ad)}</li>`).join('')}</ul>`).join('')}`
          : '<p>Kaldırılabilecek örnek kayıt yok.</p>';
        const kalan = d.kalan.length
          ? `<h4>Kullanılmış, kaldırılmadı</h4><ul>${d.kalan.map((k) => `<li>${UI.esc(k.tur)}: <b>${UI.esc(k.ad)}</b> — ${UI.esc(k.neden)}</li>`).join('')}</ul>` : '';
        const modal = UI.openModal(`<h3>Örnek verileri kaldır</h3><div style="max-height:55vh;overflow:auto;overflow-wrap:anywhere" tabindex="0">${silinecek}${kalan}</div>
          <div class="modal-actions"><button type="button" class="secondary" data-vazgec>Vazgeç</button>
          ${d.toplam ? `<button type="button" class="danger" data-uygula>${d.toplam} kaydı sil</button>` : ''}</div>`, { ilkOdak: '[data-vazgec]' });
        modal.querySelector('[data-vazgec]').addEventListener('click', () => UI.closeModal(modal));
        // Kaydirilabilir liste odagi almasin: varsayilan secim vazgecmek
        requestAnimationFrame(() => modal.querySelector('[data-vazgec]').focus());
        const sil = modal.querySelector('[data-uygula]');
        sil?.addEventListener('click', UI.kilitli(async () => {
          sil.disabled = true;
          try {
            const sonuc = await Api.post('/api/sistem/ornek-veri/kaldir', { onay: d.onay });
            UI.closeModal(modal);
            UI.toast(`Örnek veriler kaldırıldı. Önceki durum yedekte: ${sonuc.yedek}`, 'success');
          } catch (err) {
            UI.closeModal(modal);
            UI.toast(err.message, 'error');
          }
        }));
      } catch (err) {
        UI.toast(err.message, 'error');
      } finally {
        dugme.disabled = false;
      }
    }));
  }

  const ayarDegeriYaz = (deger) => UI.esc(typeof deger === 'boolean' ? (deger ? 'Açık' : 'Kapalı') : JSON.stringify(deger));

  async function ayarGecmisiniCiz(container) {
    const hedef = container.querySelector('#ayar-gecmis-liste');
    try {
      const kayitlar = await Api.get(`${AYAR_API}/degisiklikler`);
      hedef.innerHTML = kayitlar.length ? `<table><thead><tr><th>Tarih</th><th>Kullanıcı</th><th>Ayar</th><th>Değişiklik</th></tr></thead><tbody>
        ${kayitlar.map((k) => `<tr><td>${UI.esc(UI.tarih(k.tarih))}</td>
          <td>${UI.esc(k.kullanici_adi || 'Sistem')}</td><td><code>${UI.esc(k.anahtar)}</code></td>
          <td>${k.degisiklik ? UI.esc(k.degisiklik) : `${ayarDegeriYaz(k.once)} → ${ayarDegeriYaz(k.sonra)}`}</td></tr>`).join('')}</tbody></table>` :
        '<p class="form-ipucu">Henüz ayar değişikliği kaydı yok.</p>';
    } catch (err) {
      hedef.textContent = err.message;
    }
  }

  function ayarAktarimAraclari(container) {
    const dosya = container.querySelector('#ayar-dosyasi');
    dosya.addEventListener('change', UI.kilitli(async () => {
      const secilen = dosya.files[0];
      if (!secilen) return;
      try {
        if (secilen.size > 64 * 1024) throw new Error('Ayar dosyası en fazla 64 KB olabilir.');
        let belge;
        try { belge = JSON.parse(await secilen.text()); } catch { throw new Error('Geçerli bir JSON ayar dosyası seçin.'); }
        const aktarim = { bicim: belge?.bicim, ayarlar: belge?.ayarlar };
        const { degisiklikler, onay } = await Api.post(`${AYAR_API}/ice-aktar`, aktarim);
        if (!container.isConnected) return;
        if (!degisiklikler.length) return UI.toast('Uygulanacak ayar değişikliği yok.');
        const satirlar = degisiklikler.map(({ anahtar, once, sonra }) =>
          `<tr><th scope="row"><code>${UI.esc(anahtar)}</code></th><td>${ayarDegeriYaz(once)}</td><td>${ayarDegeriYaz(sonra)}</td></tr>`).join('');
        ayarOnayi('Ayarları içe aktarma önizlemesi', `<table><thead><tr><th>Ayar</th><th>Önce</th><th>Sonra</th></tr></thead><tbody>${satirlar}</tbody></table>`,
          'Ayarları uygula', async () => {
            await Api.post(`${AYAR_API}/ice-aktar`, { ...aktarim, onay });
            UI.toast('Ayarlar içe aktarıldı', 'success');
            await ayarGecmisiniCiz(container);
          });
      } catch (err) {
        UI.toast(err.message, 'error');
      } finally {
        dosya.value = '';
      }
    }));
  }

  function gorunumAraclari(container) {
    const kip = window.EczamHafifKip;
    const dugme = container.querySelector('#hafif-kip-dugme');
    const durumCiz = () => dugme.setAttribute('aria-pressed', String(kip.acikMi()));
    dugme.addEventListener('click', () => {
      kip.ayarla(!kip.acikMi());
      durumCiz();
    });
    container.querySelectorAll('[data-gorunum-ac]').forEach((d) => d.addEventListener('click', () => SistemAraclari.gorunumAc()));
    container.querySelector('#gorunum-sifirla').addEventListener('click', () => ayarOnayi('Görünümü varsayılana döndür',
      '<p>Tema, tasarım, menü genişliği, yazı boyutu ve hafif kip bu tarayıcıda varsayılana döner.</p>', 'Varsayılana döndür', () => {
        for (const anahtar of ['eczanem-tema', 'eczanem-tasarim', 'eczanem-kenar', 'eczanem-yazi']) localStorage.removeItem(anahtar);
        kip.ayarla(false);
        SistemAraclari.temaUygula();
        SistemAraclari.tasarimUygula();
        document.documentElement.removeAttribute('data-yazi');
        window.dispatchEvent(new Event('eczanem:tema'));
        window.dispatchEvent(new Event('resize'));
        durumCiz();
        UI.toast('Görünüm varsayılana döndü', 'success');
      }));
    durumCiz();
  }

  async function okcKartiCiz(kart, kaydedildi) {
    const ayar = await Api.get('/api/okc/ayar');
    kart.innerHTML = `<h3>ÖKC</h3>
      <p class="form-ipucu" data-ayar-aciklama>Bu şubede ödeme kaydedici cihaz ayarını kapatın veya deneme fişlerini seçin.</p>
      <p class="form-ipucu">${ayar.canli_destekleniyor ? 'Canlı kip doğrulanmış bir adaptör gerektirir.' : UI.esc(ayar.canli_mesaj)}</p>
      <label for="ayar-okc-mod">ÖKC kipi</label>
      <select id="ayar-okc-mod">
        <option value="kapali">Kapalı</option><option value="deneme">Deneme</option>
        ${ayar.mod === 'canli' ? '<option value="canli" disabled>Canlı (kayıtlı tercih)</option>' : ''}
      </select><button type="button" data-okc-kaydet>ÖKC ayarını kaydet</button>`;
    const secim = kart.querySelector('#ayar-okc-mod');
    secim.value = ayar.mod;
    const kaydet = kart.querySelector('[data-okc-kaydet]');
    kaydet.disabled = true;
    secim.addEventListener('change', () => { kaydet.disabled = secim.value === ayar.mod; });
    kaydet.addEventListener('click', UI.kilitli(async () => {
      kaydet.disabled = true;
      try {
        await Api.put('/api/okc/ayar', { mod: secim.value });
        UI.toast('ÖKC ayarı kaydedildi', 'success');
        kaydedildi();
        await okcKartiCiz(kart, kaydedildi);
      } catch (err) {
        UI.toast(err.message, 'error');
        kaydet.disabled = false;
      }
    }));
  }

  function boyutYaz(bayt) {
    if (bayt >= 1024 * 1024) return (bayt / 1024 / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' MB';
    return Math.round(bayt / 1024).toLocaleString('tr-TR') + ' KB';
  }
  function sureYaz(sn) {
    const g = Math.floor(sn / 86400);
    const s = Math.floor((sn % 86400) / 3600);
    const d = Math.floor((sn % 3600) / 60);
    return [g && `${g} gün`, s && `${s} sa`, `${d} dk`].filter(Boolean).join(' ');
  }

  const HIZ_ROTA_LISTESI = [
    ['/api/ilaclar/ozet', '?skt_ornek=1'],
    ['/api/stok-analizi/ozet', ''],
    ['/api/bildirim-merkezi', ''],
    ['/api/musteriler', '?limit=51&offset=0&segmentler=1'],
    ['/api/satislar', '?limit=6'],
    ['/api/satislar/panel-ozet', ''],
    ['/api/recete-kontrol/ozet', ''],
    ['/api/gorevler', '?durum=bekliyor'],
    ['/api/faturalar', '?durum=onay_bekleyen&sirala=tarih&yon=artan']
  ];

  async function hizTestiYap(kart) {
    const sonuclar = [];
    for (const [rota, sorgu] of HIZ_ROTA_LISTESI) {
      const sureler = [];
      for (let i = 0; i < 3; i++) {
        if (!kart.isConnected) return null;
        const baslangic = performance.now();
        try {
          const yanit = await fetch(rota + sorgu, { cache: 'no-store' });
          await yanit.arrayBuffer();
          if (yanit.ok) sureler.push(performance.now() - baslangic);
        } catch {
          // Başarısız örnek sonuç tablosunda görünür.
        }
      }
      sureler.sort((a, b) => a - b);
      sonuclar.push({ rota, basarili: sureler.length, ortancaMs: sureler.length === 3 ? sureler[1] : null });
    }
    return sonuclar;
  }

  function tarayiciOlc() {
    return {
      heapBayt: performance.memory?.usedJSHeapSize ?? null,
      betikDosyasiSayisi: document.querySelectorAll('script[src]').length,
      stilDosyasiSayisi: document.querySelectorAll('link[rel~="stylesheet"][href]').length,
      domOgeSayisi: document.querySelectorAll('*').length
    };
  }

  function olcumRaporu(d, hizTesti) {
    return {
      hizTesti,
      sunucu: {
        calismaSuresiSn: d.calismaSuresiSn,
        bellek: { rss: d.bellek.rss, heapUsed: d.bellek.heapUsed },
        veritabaniBoyutu: d.veritabaniBoyutu,
        rotalar: d.rotalar.slice(0, 10).map(({ rota, yontem, ortalamaSureMs, enUzunSureMs }) =>
          ({ rota, yontem, ortalamaSureMs, enUzunSureMs })),
        yavasIstekler: d.yavasIstekler.map(({ rota, yontem, zaman, sureMs, durumKodu }) =>
          ({ rota, yontem, zamanMs: Date.parse(zaman), sureMs, durumKodu }))
      },
      tarayici: tarayiciOlc(),
      saglik: {
        sonBasariliYedekMs: d.sonBasariliYedekMs,
        // Yedek hata metni dosya yolu veya kullanıcı adı içerebilir.
        sonYedekHatasi: d.sonYedekHatasi ? { zamanMs: d.sonYedekHatasi.zamanMs } : null,
        bosDiskBayt: d.bosDiskBayt,
        veritabaniKipi: d.veritabaniKipi,
        surum: d.surum
      }
    };
  }

  function olcumRaporuIndir(rapor) {
    const adres = URL.createObjectURL(new Blob([JSON.stringify(rapor, null, 2)], { type: 'application/json' }));
    const baglanti = document.createElement('a');
    baglanti.href = adres;
    baglanti.download = `eczam-hiz-testi-${UI.bugun()}.json`;
    baglanti.click();
    setTimeout(() => URL.revokeObjectURL(adres), 1000);
  }

  function olcumKartiCiz(kart, rapor, hata) {
    const { hizTesti, sunucu, tarayici, saglik } = rapor;
    const cihazBellek = globalThis.navigator?.deviceMemory;
    const hafifKipOner = hizTesti.some((r) => r.ortancaMs > 300) || (cihazBellek > 0 && cihazBellek <= 4);
    const mb = (bayt) => (bayt / 1024 ** 2).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' MB';
    const ms = (sure) => sure.toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' ms';
    const tarih = (zaman) => zaman == null ? 'Yok' : UI.tarih(new Date(zaman).toISOString());
    const rota = (r) => `<code>${UI.esc(r.yontem + ' ' + r.rota)}</code>`;
    const tablo = (basliklar, satirlar) => satirlar.length ? `<table>
      <thead><tr>${basliklar.map((b) => `<th>${b}</th>`).join('')}</tr></thead>
      <tbody>${satirlar.map((s) => '<tr>' + s.map((v) => `<td>${v}</td>`).join('') + '</tr>').join('')}</tbody>
    </table>` : '<p class="form-ipucu">Kayıt yok.</p>';
    const olcumSatiri = (r) => {
      if (r.ortancaMs === null) return [`<code>${UI.esc(r.rota)}</code>`, `Başarılı istek: ${r.basarili}/3`];
      const renk = r.ortancaMs > 1000 ? 'danger' : r.ortancaMs > 300 ? 'warn' : 'ok';
      return [`<code>${UI.esc(r.rota)}</code>`, `<span class="badge ${renk}">${ms(r.ortancaMs)}</span>`];
    };
    kart.innerHTML = `
      <h3>Hız testi ve sağlık</h3>
      <button type="button" data-hiz-baslat>Hız testini başlat</button>
      <button type="button" class="secondary" data-hiz-kaydet ${hizTesti.length ? '' : 'disabled'}>Sonucu kaydet</button>
      <p class="form-ipucu" role="status" data-hiz-durum data-ayar-aciklama>${hizTesti.length ? 'Hız testi tamamlandı.' : 'Her rota için üç isteğin ortanca süresi ölçülür.'}</p>
      ${hafifKipOner ? '<p class="form-ipucu" role="status" data-ayar-aciklama>Bu cihazda daha akıcı kullanım için hafif kipi deneyin.</p>' : ''}
      ${hizTesti.length ? tablo(['Rota', 'Ortanca süre'], hizTesti.map(olcumSatiri)) : ''}
      <div class="ayar-ikili"><div><h4>Sunucu</h4>
      <table><tbody>
        <tr><td>Çalışma süresi</td><td>${sureYaz(sunucu.calismaSuresiSn)} ${sunucu.calismaSuresiSn % 60} sn</td></tr>
        <tr><td>Bellek (RSS / heap)</td><td>${mb(sunucu.bellek.rss)} / ${mb(sunucu.bellek.heapUsed)}</td></tr>
        <tr><td>Veritabanı boyutu</td><td>${boyutYaz(sunucu.veritabaniBoyutu)}</td></tr>
      </tbody></table></div>
      <div><h4>Tarayıcı</h4>
      <table><tbody>
        <tr><td>Kullanılan bellek</td><td>${tarayici.heapBayt == null ? 'bu tarayıcı vermiyor' : mb(tarayici.heapBayt)}</td></tr>
        <tr><td>Betik dosyası</td><td>${tarayici.betikDosyasiSayisi}</td></tr>
        <tr><td>Stil dosyası</td><td>${tarayici.stilDosyasiSayisi}</td></tr>
        <tr><td>DOM öğesi</td><td data-hiz-dom></td></tr>
      </tbody></table></div>
      <div><h4>Sağlık</h4>
      <table><tbody>
        <tr><td>Son başarılı yedek</td><td>${tarih(saglik.sonBasariliYedekMs)}</td></tr>
        <tr><td>Son yedek hatası</td><td>${hata ? UI.esc(hata.mesaj) + (hata.zamanMs == null ? '' : ` · ${tarih(hata.zamanMs)}`) : 'Yok'}</td></tr>
        <tr><td>Veritabanı diskinde boş alan</td><td>${saglik.bosDiskBayt == null ? 'bilinmiyor' : boyutYaz(saglik.bosDiskBayt)}</td></tr>
        <tr><td>Veritabanı kipi</td><td>${UI.esc(saglik.veritabaniKipi === 'wal' ? 'WAL' : saglik.veritabaniKipi)}</td></tr>
        <tr><td>Sürüm</td><td>${UI.esc(saglik.surum)}</td></tr>
      </tbody></table></div></div>
      <details>
        <summary>Ortalamaya göre en yavaş 10 rota</summary>
        ${tablo(['Rota', 'Ortalama', 'En uzun'], sunucu.rotalar.map((r) => [rota(r), ms(r.ortalamaSureMs), ms(r.enUzunSureMs)]))}
      </details>
      <details>
        <summary>500 ms’yi geçen son istekler (${sunucu.yavasIstekler.length})</summary>
        ${tablo(['Rota', 'Zaman', 'Süre', 'HTTP'], sunucu.yavasIstekler.map((r) => [rota(r), tarih(r.zamanMs), ms(r.sureMs), r.durumKodu]))}
      </details>`;
    rapor.tarayici.domOgeSayisi = document.querySelectorAll('*').length;
    kart.querySelector('[data-hiz-dom]').textContent = rapor.tarayici.domOgeSayisi;
    kart.querySelector('[data-hiz-kaydet]').addEventListener('click', () => olcumRaporuIndir(rapor));
  }

  async function hizSaglikKarti(kart, hizTesti = []) {
    const d = await Api.get('/api/sistem/olcum');
    if (!kart.isConnected) return;
    olcumKartiCiz(kart, olcumRaporu(d, hizTesti), d.sonYedekHatasi);
    const baslat = kart.querySelector('[data-hiz-baslat]');
    const kaydet = kart.querySelector('[data-hiz-kaydet]');
    const durum = kart.querySelector('[data-hiz-durum]');
    baslat.addEventListener('click', async () => {
      baslat.disabled = kaydet.disabled = true;
      durum.textContent = 'Hız testi çalışıyor…';
      try {
        const sonuc = await hizTestiYap(kart);
        if (sonuc && kart.isConnected) await hizSaglikKarti(kart, sonuc);
      } catch (err) {
        if (kart.isConnected) {
          UI.toast(err.message, 'error');
          durum.textContent = 'Ölçüm yenilenemedi.';
        }
      } finally {
        baslat.disabled = false;
        kaydet.disabled = !hizTesti.length;
      }
    });
  }

  async function yavasIstekKarti(kart) {
    const adres = '/api/sistem/yavas-istekler';
    const { yollar, en_uzun_gecikme_ms } = await Api.get(adres);
    if (!kart.isConnected) return;
    const { t, yerel } = WebDil;
    const ms = (sure) => sure.toLocaleString(yerel, { maximumFractionDigits: 1 }) + ' ms';
    kart.innerHTML = `<h3>${t('Yavaş istekler')}</h3>
      <p class="form-ipucu"><span>${t('Olay döngüsünün en uzun gecikmesi (son 5 dakika)')}</span> <strong>${ms(en_uzun_gecikme_ms)}</strong></p>
      ${yollar.length ? `<details><summary>${t('200 ms’yi geçen istekler')} (${yollar.length})</summary><table>
        <thead><tr><th>${t('API adresi')}</th><th class="num">${t('Kaç kez')}</th><th class="num">${t('En uzun')}</th><th class="num">${t('Ortalama')}</th></tr></thead>
        <tbody>${yollar.map((r) => `<tr>
          <td><code>${UI.esc(`${r.yontem} ${r.yol}`)}</code></td>
          <td class="num">${r.adet.toLocaleString(yerel)}</td>
          <td class="num">${ms(r.en_uzun_ms)}</td><td class="num">${ms(r.ortalama_ms)}</td>
        </tr>`).join('')}</tbody>
      </table></details>` : `<p class="form-ipucu" role="status">${t("200 ms'den uzun süren istek olmadı")}</p>`}
      <button type="button" class="secondary" data-yavas-istek-sifirla>${t('Sıfırla')}</button>`;

    const sifirla = kart.querySelector('[data-yavas-istek-sifirla]');
    sifirla.addEventListener('click', UI.kilitli(async () => {
      sifirla.disabled = true;
      try {
        await Api.del(adres);
        await yavasIstekKarti(kart);
      } catch (err) {
        if (kart.isConnected) UI.toast(err.message, 'error');
      } finally {
        sifirla.disabled = false;
      }
    }));
  }

  // Yapay zeka (Eczam Asistan) baglantisi: yonetici Anthropic API anahtarini buraya bir kez yapistirir
  async function asistanIzinKarti(container) {
    const kart = container.querySelector('#asistan-izin-kart');
    const durum = kart.querySelector('[role="status"]');
    const form = kart.querySelector('form');
    const adres = '/api/asistan/izinler';
    const dugme = form.querySelector('button');
    let kutular = [];
    let ayar;
    function goster() {
      for (const kutu of kutular) kutu.checked = !ayar.kapali[kutu.dataset.rol].includes(kutu.value);
    }
    try {
      ayar = await Api.get(adres);
      for (const yer of form.querySelectorAll('[data-asistan-moduller]')) {
        yer.innerHTML = ayar.moduller.map(({ ad, etiket }) => `<tr><th scope="row">${UI.esc(etiket)}</th>${[['okuma', 'okuma'], ['yazma', 'değiştirme']].map(([tur, ne]) =>
          `<td><input type="checkbox" data-rol="${UI.esc(yer.dataset.asistanModuller)}" value="${UI.esc(ad)}.${tur}" aria-label="${UI.esc(etiket)}: ${ne}"></td>`).join('')}</tr>`).join('');
      }
      kutular = [...form.querySelectorAll('input')];
      goster();
      form.hidden = false;
      durum.textContent = '';
    } catch (err) {
      durum.textContent = err.message;
      return;
    }
    form.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const kapali = { admin: [], eczaci: [], kasiyer: [] };
      for (const kutu of kutular) if (!kutu.checked) kapali[kutu.dataset.rol].push(kutu.value);
      for (const oge of [...kutular, dugme]) oge.disabled = true;
      try {
        ayar = await Api.put(adres, { surum: ayar.surum, kapali });
        goster();
        durum.textContent = 'Asistan izinleri kaydedildi.';
        ayarGecmisiniCiz(container);
      } catch (err) {
        durum.textContent = err.message;
      } finally {
        for (const oge of [...kutular, dugme]) oge.disabled = false;
      }
    }));
  }

  // "Küçük düzeltmeleri sormadan yap": yalnız yönetici, yalnız bu şube; varsayılan kapalı.
  async function kucukDuzeltmeKarti(container) {
    const kart = container.querySelector('#asistan-kucuk-kart');
    const kutu = kart.querySelector('input');
    const durum = kart.querySelector('[role="status"]');
    const adres = '/api/asistan/kucuk-duzeltme';
    const goster = (d) => {
      kutu.checked = d.acik;
      durum.textContent = (d.acik ? 'Açık: küçük düzeltmeler onay sorulmadan yapılır' : 'Kapalı: her değişiklik için onay istenir')
        + (d.tarih ? ` (${d.kullanici_adi || 'bilinmeyen kullanıcı'}, ${UI.tarih(d.tarih)})` : '');
    };
    let ayar;
    try {
      ayar = await Api.get(adres);
    } catch {
      return; // yonetici degilse kart gizli kalir
    }
    kart.hidden = false;
    goster(ayar);
    kutu.addEventListener('change', UI.kilitli(async () => {
      kutu.disabled = true;
      try {
        ayar = await Api.put(adres, { acik: kutu.checked });
        goster(ayar);
        ayarGecmisiniCiz(container);
      } catch (err) {
        goster(ayar);
        durum.textContent = err.message;
      } finally {
        kutu.disabled = false;
      }
    }));
  }

  // Serbest sohbet izni: yalnız yönetici, yalnız bu şube. Açmadan önce ne gönderildiği sorulur; kapatma hemen geçerlidir.
  async function serbestSohbetKarti(container) {
    const kart = container.querySelector('#asistan-serbest-kart');
    const kutu = kart.querySelector('#asistan-serbest');
    const durum = kart.querySelector('#asistan-serbest-durum');
    const adres = '/api/asistan/serbest-sohbet';
    const goster = (d) => {
      kutu.checked = d.acik;
      durum.textContent = (d.acik ? 'Serbest sohbet açık' : 'Serbest sohbet kapalı; sorular bu bilgisayardan çıkmaz')
        + (d.tarih ? ` (${d.kullanici_adi || 'bilinmeyen kullanıcı'}, ${UI.tarih(d.tarih)})` : '')
        + (d.anahtarVar ? '' : '. Yapay zekâ bağlantısı kurulmadan soru gönderilmez.');
    };
    let ayar;
    try {
      ayar = await Api.get(adres);
    } catch {
      return; // yonetici degilse kart gizli kalir
    }
    kart.hidden = false;
    goster(ayar);
    kutu.addEventListener('change', UI.kilitli(async () => {
      const acik = kutu.checked;
      if (acik && !await UI.onay(
        'Gönderilir: programın yanıtlayamadığı sorunun metni, son birkaç mesaj ve yanıt için okunan ürün, stok, satış, kasa, gider, sipariş, tedarikçi, fatura ve görev bilgileri. ' +
        'Müşteri ve veresiye listeleri okunursa kişi adının yerine [KİŞİ-1] gibi bir işaret gider; borç tutarı gider. ' +
        'Gönderilmez: reçete ve hastalık bilgisi. TC kimlik no, telefon, e-posta, adres ile kayıtlı müşteri ve personel adları gizlenir. ' +
        'Programda kayıtlı olmayan bir ad tanınmayabilir; bu yüzden personel soruya hasta adı, hastalık ya da reçete bilgisi yazmamalıdır.',
        { baslik: 'Serbest sohbet açılsın mı?', onayMetni: 'Serbest sohbeti aç', vazgecMetni: 'Vazgeç' })) {
        kutu.checked = false;
        return;
      }
      kutu.disabled = true;
      try {
        ayar = await Api.put(adres, { acik });
        UI.toast(acik ? 'Serbest sohbet açıldı' : 'Serbest sohbet kapatıldı', 'success');
        goster(ayar);
        ayarGecmisiniCiz(container);
      } catch (err) {
        goster(ayar);
        durum.textContent = err.message;
      } finally {
        kutu.disabled = false;
      }
    }));
  }

  // Faturaları yapay zekâ ile okuma kalıcı izni (yalnız yönetici; şube bazında, kim ve ne zaman işlem kaydında)
  async function faturaYzIzinKarti(container) {
    const kart = container.querySelector('#fatura-yz-izin-kart');
    const kutu = kart.querySelector('#fatura-yz-izin');
    const dugme = kart.querySelector('#fatura-yz-izin-kaydet');
    const durum = kart.querySelector('#fatura-yz-izin-durum');
    const hizli = kart.querySelector('#fatura-yz-dogrudan');
    const goster = (d) => {
      const izin = d.kalici_izin;
      kutu.checked = izin.acik;
      hizli.checked = izin.dogrudan;
      hizli.disabled = !kutu.checked;
      const kim = izin.tarih ? ` (${izin.kullanici_adi || 'bilinmeyen kullanıcı'}, ${UI.tarih(izin.tarih)})` : '';
      durum.textContent = (izin.dogrudan ? 'Kalıcı izin açık; fotoğraf olduğu gibi gönderilir' : izin.acik ? 'Kalıcı izin açık' : 'Kalıcı izin kapalı; her belge için onay istenir') + kim
        + (d.yapay_zeka ? '' : '. Yapay zekâ bağlantısı kurulmadan belge gönderilmez.');
    };
    let ayar;
    try {
      ayar = await Api.get('/api/faturalar/yz-izni');
    } catch {
      return; // yonetici degilse ya da fatura yetkisi yoksa kart gizli kalir
    }
    kart.hidden = false;
    goster(ayar);
    kutu.addEventListener('change', () => { hizli.disabled = !kutu.checked; if (!kutu.checked) hizli.checked = false; });
    dugme.addEventListener('click', UI.kilitli(async () => {
      kutu.disabled = dugme.disabled = true;
      try {
        ayar = await Api.put('/api/faturalar/yz-izni', { acik: kutu.checked, dogrudan: hizli.checked });
        goster(ayar);
        UI.toast('Fatura okuma izni kaydedildi', 'success');
        ayarGecmisiniCiz(container);
      } catch (err) {
        durum.textContent = err.message;
      } finally {
        kutu.disabled = dugme.disabled = false;
      }
    }));
  }

  // Öğrenen okuma: yapay zekâ kontrolü ayarı ve depo başına öğrenme durumu (sıfırlanabilir)
  async function faturaOgrenmeKarti(container) {
    const kutu = container.querySelector('#fatura-ogrenme');
    if (!kutu) return;
    const secim = kutu.querySelector('#fatura-yz-kip');
    const dugme = kutu.querySelector('#fatura-yz-kip-kaydet');
    const liste = kutu.querySelector('#fatura-ogrenme-liste');
    const ODEME = { pesin: 'Peşin', vadeli: 'Vadeli', haftalik: 'Haftalık' };
    const ciz = (d) => {
      secim.value = d.kip;
      kutu.querySelector('#ogrenme-geri-al').hidden = !d.yedek;
      if (!d.depolar.length) {
        liste.innerHTML = '<p class="form-ipucu">Henüz öğrenilen depo yok.</p>';
        return;
      }
      liste.innerHTML = `<div class="table-wrap"><table class="table"><thead><tr><th>Depo</th><th>Durum</th><th>Uyum</th><th>Yapay zekâ / yerel</th><th>Kural</th><th>Ödeme şekli</th><th></th></tr></thead><tbody>
        ${d.depolar.map((x) => `<tr>
          <td>${UI.esc(x.ad || 'Depo')}<br><small>${UI.esc(x.vkn)}</small></td>
          <td>${x.durum === 'ogrenildi' ? '<span class="badge ok">Öğrenildi</span>' : '<span class="badge muted">Öğreniyor</span>'}<br><small>Son öğrenilme: ${UI.esc(x.ogrenilme_tarihi || 'Kayıt yok')}</small></td>
          <td>${UI.esc(x.ardisik_uyum)} / ${UI.esc(x.gereken)}</td>
          <td>${UI.esc(x.yz_cagrisi)} / ${UI.esc(x.yerel_okuma)}</td>
          <td>${UI.esc(x.etkin_kural)} / ${UI.esc(x.kural_sayisi)}</td>
          <td>${x.odeme_sekli ? `${UI.esc(ODEME[x.odeme_sekli] || x.odeme_sekli)} (${x.odeme_ogrenildi ? 'öğrenildi' : `${UI.esc(x.odeme_ardisik)}/3`})` : '—'}</td>
          <td><button type="button" class="secondary" data-ogrenme-gecmis="${UI.esc(x.vkn)}">Kurallar ve kaynaklar</button> <button type="button" class="secondary" data-ogrenme-sifirla="${UI.esc(x.vkn)}">Sıfırla</button></td>
        </tr>`).join('')}
      </tbody></table></div>`;
    };
    let veri;
    try {
      veri = await Api.get('/api/faturalar/ogrenme');
    } catch {
      kutu.hidden = true;
      return;
    }
    ciz(veri);
    const gecmis = kutu.querySelector('#ogrenme-gecmis');
    kutu.querySelector('#ogrenme-geri-al').addEventListener('click', UI.kilitli(async () => {
      if (!(await UI.onay('Son sıfırlamadan sonraki öğrenme yerine önceki durum geri yüklensin mi? Bu işlem bir kez yapılabilir.', { baslik: 'Sıfırlamayı geri al' }))) return;
      try {
        await Api.post('/api/faturalar/ogrenme-geri-al');
        gecmis.innerHTML = '';
        ciz(await Api.get('/api/faturalar/ogrenme'));
      } catch (err) { UI.toast(err.message, 'error'); }
    }));
    const gecmisCiz = async (vkn) => {
      const d = await Api.get(`/api/faturalar/ogrenme/${encodeURIComponent(vkn)}`);
      gecmis.innerHTML = `<h4>Kurallar ve kaynak faturalar</h4>${d.kurallar.length ? d.kurallar.map((k) => `<p>${UI.esc(k.anahtar)} → ${UI.esc(k.deger)} — ${k.kapali ? 'Kapalı' : k.etkin ? 'Etkin' : 'Öğreniyor'}<br>
        ${k.faturalar.map((f) => `<a href="#faturalar?fatura=${UI.esc(f.id)}">${UI.esc(f.fatura_no || '#' + f.id)}</a>`).join(' · ') || 'Kaynak fatura kaydı yok'}
        ${k.kapali ? '' : `<button type="button" class="secondary" data-kural-kapat="${UI.esc(k.id)}" data-vkn="${UI.esc(vkn)}">Kuralı kapat</button>`}</p>`).join('') : '<p>Kural kaydı yok.</p>'}`;
    };
    gecmis.addEventListener('click', UI.kilitli(async (e) => {
      const b = e.target.closest('[data-kural-kapat]');
      if (!b || !(await UI.onay('Bu kural kapatılsın mı? Depo yeniden öğrenmeye başlayacak.', { baslik: 'Kuralı kapat' }))) return;
      try {
        await Api.del(`/api/faturalar/ogrenme/${encodeURIComponent(b.dataset.vkn)}/kural/${encodeURIComponent(b.dataset.kuralKapat)}`);
        await gecmisCiz(b.dataset.vkn);
        ciz(await Api.get('/api/faturalar/ogrenme'));
      } catch (err) { UI.toast(err.message, 'error'); }
    }));
    await faturaYzKullanimKarti(kutu);
    dugme.addEventListener('click', UI.kilitli(async () => {
      secim.disabled = dugme.disabled = true;
      try {
        await Api.put('/api/faturalar/ogrenme', { kip: secim.value });
        UI.toast('Yapay zekâ kontrolü kaydedildi', 'success');
      } catch (err) {
        UI.toast(err.message, 'error');
      } finally {
        secim.disabled = dugme.disabled = false;
      }
    }));
    liste.addEventListener('click', UI.kilitli(async (e) => {
      const kaynak = e.target.closest('[data-ogrenme-gecmis]')?.dataset.ogrenmeGecmis;
      if (kaynak) {
        try { await gecmisCiz(kaynak); } catch (err) { UI.toast(err.message, 'error'); }
        return;
      }
      const vkn = e.target.closest('[data-ogrenme-sifirla]')?.dataset.ogrenmeSifirla;
      if (!vkn || !(await UI.onay('Bu depo için öğrenilen kurallar ve sayaçlar silinsin mi? Yapay zekâ yeniden sorulur.', { baslik: 'Öğrenmeyi sıfırla', onayMetni: 'Sıfırla', tehlikeli: true }))) return;
      try {
        await Api.del(`/api/faturalar/ogrenme/${encodeURIComponent(vkn)}`);
        gecmis.innerHTML = '';
        ciz(await Api.get('/api/faturalar/ogrenme'));
        UI.toast('Öğrenme sıfırlandı', 'success');
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  async function faturaYzKullanimKarti(kutu) {
    const alan = kutu.querySelector('#fatura-yz-kullanim');
    let d;
    const ciz = async () => {
      d = await Api.get('/api/faturalar/yz-kullanim');
      const maliyet = d.maliyet_kurus === null ? 'Fiyat veya kullanım bilgisi eksik; TL hesaplanmadı.' : `${(BigInt(d.maliyet_kurus) / 100n).toString()},${(BigInt(d.maliyet_kurus) % 100n).toString().padStart(2, '0')} TL`;
      alan.querySelector('[data-yz-ozet]').textContent = `${d.ay}: ${d.cagri} çağrı, bildirilen ${d.giris} giriş / ${d.cikis} çıkış tokenı. Başarısız: ${d.basarisiz}; token bildirilen başarısız: ${d.basarisiz_tokenlu}. Eksik kullanım: ${d.eksik_kullanim}. ${maliyet}`;
    };
    try { await ciz(); } catch { alan.hidden = true; return; }
    const form = alan.querySelector('form');
    const alanlar = ['giris', 'cikis', 'onbellek_okuma', 'onbellek_yazma'];
    form.elements.model.addEventListener('change', () => {
      for (const a of alanlar) form.elements[a].value = d.fiyatlar[form.elements.model.value]?.[a] || '';
    });
    form.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const b = Object.fromEntries(['model', ...alanlar].map((a) => [a, form.elements[a].value.trim()]));
      try {
        await Api.put('/api/faturalar/yz-kullanim/fiyat', b);
        await ciz();
        UI.toast('Token fiyatları kaydedildi', 'success');
      } catch (err) { UI.toast(err.message, 'error'); }
    }));
  }

  async function aiKartiCiz() {
    const kart = document.getElementById('ai-kart');
    if (!kart) return;
    let b;
    try {
      b = await Api.get('/api/asistan/baglanti');
    } catch {
      return; // yonetici degilse kart gosterilmez
    }
    kart.hidden = false;
    const AD = { anthropic: 'Anthropic', openai: 'OpenAI' };
    const rozet = b.bagli
      ? `<span class="badge ok">Bağlı · ${UI.esc(AD[b.saglayici] || b.saglayici || '')}</span>`
      : '<span class="badge muted">Dış sağlayıcı kapalı · Yerel mod</span>';
    const kaynakMetni = b.kaynak === 'ortam'
      ? 'Sunucu ortam değişkeni (öncelikli)'
      : b.kaynak === 'panel'
        ? 'Eski yerel anahtar dosyası (geçici salt okunur)'
        : 'Tanımlı dış anahtar yok (web asistanı yerel modda çalışır)';
    const gecisNotu = b.kaynak === 'panel'
      ? '<p class="form-ipucu"><b>Geçiş notu:</b> Bu sunucu önceki sürümden kalan yerel anahtar dosyasını salt okunur olarak kullanıyor. Yeni panel kaydı kapatıldı; sunucu ortam değişkenine (<code>ANTHROPIC_API_KEY</code> veya <code>OPENAI_API_KEY</code>) geçmeniz önerilir. Mevcut dosya kendiliğinden silinmez.</p>'
      : b.kaynak === 'ortam' && b.eskiDosyaVar
        ? '<p class="form-ipucu"><b>Not:</b> Sunucu ortam değişkeni öncelikli olarak kullanılıyor. Eski yerel anahtar dosyası artık kullanılmıyor; dilerseniz sunucudan elle kaldırabilirsiniz.</p>'
        : '';
    kart.innerHTML = `
      <h3>Yapay zekâ bağlantısı (Eczam Asistan) ${rozet}</h3>
      <p class="form-ipucu"><b>Kaynak:</b> ${kaynakMetni}${b.bagli && b.iz ? ` · Anahtar izi: <code>${UI.esc(b.iz)}</code>` : ''}${b.model ? ` · Model: <code>${UI.esc(b.model)}</code>` : ''}.</p>
      ${gecisNotu}
      <details style="margin-top:10px"><summary><b>Sunucu ortam değişkeniyle nasıl ayarlanır?</b></summary>
        <ol class="form-ipucu" style="margin:8px 0 0 18px;padding:0;line-height:1.6">
          <li>API anahtarları güvenlik nedeniyle artık web panelinden kaydedilmez, veritabanına ve yedeklere yazılmaz.</li>
          <li>Eczam'ın kurulu olduğu bilgisayarda kurulum klasöründeki <code>web\\.env</code> dosyasını Not Defteri ile açın. Olağan kurulumda Windows + R ile <code>notepad %LOCALAPPDATA%\\Programs\\Eczam\\web\\.env</code> yazmak yeterlidir.</li>
          <li><code>ANTHROPIC_API_KEY=</code> satırına anahtarı yazın, satır başında <code>#</code> varsa silin ve kaydedin. OpenAI için <code>OPENAI_API_KEY</code> ve isteğe bağlı <code>ECZAM_OPENAI_MODEL</code> kullanılır.</li>
          <li>Başlat menüsünden Eczam Sunucusunu Durdur'u seçip Eczam'ı yeniden açın; durum kartı kaynağı otomatik olarak <b>Sunucu ortam değişkeni</b> şeklinde gösterir.</li>
        </ol></details>
      ${b.bagli ? '<div id="ai-toplu" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)"></div>' : ''}
      <details style="margin-top:6px"><summary><b>Dışarı ne gönderilir, ne gönderilmez?</b></summary>
        <p class="form-ipucu">Serbest sohbet kapalıyken dış sağlayıcı yalnızca sunucuda oluşturulan izinli özetleri alır; soru metni gönderilmez. Kişi adı, TC kimlik no, telefon ve adres hiçbir durumda gönderilmez; reçete ve hastalık bilgisi yalnız ekranda gösterilir. Kasiyerler kâr ve maliyet rakamlarını göremez.</p></details>`;
    if (b.bagli) {
      const kutu = kart.querySelector('#ai-toplu');
      const container = kart.closest('main');
      const d = await topluDurumuAl(kutu);
      if (d) {
        topluCiz(container, kutu, d);
        if (d.calisiyor) SayfaIsleri.izle(container, () => topluSonucuBekle(container, kutu));
      }
    }
  }

  async function saklamaKartiCiz(kart) {
    async function yenile() {
      const veri = await Api.get('/api/musteriler/kvkk/saklama');
      kart.innerHTML = `<h3>Kişisel veri saklama süresi</h3>
        <form data-saklama-form class="toolbar">
          <label>Son işlemden sonra (yıl) <input type="number" min="0" max="100" step="1" name="yil" required value="${veri.yil}" style="width:100px" /></label>
          <button type="submit">Süreyi kaydet</button>
        </form>
        <p class="form-ipucu" data-ayar-aciklama>0, süreye göre listelemeyi kapatır. Süresi dolan kartlar kendiliğinden değiştirilmez.</p>
        <ul>${veri.satirlar.map((m) => `<li><label><input type="checkbox" style="width:auto" data-saklama-id="${m.id}" /> ${UI.esc(m.ad_soyad)} · ${UI.esc(m.son_islem)}</label></li>`).join('')}</ul>
        ${veri.devam ? '<p class="form-ipucu">İlk 100 kayıt gösteriliyor.</p>' : ''}
        ${veri.satirlar.length ? '<button type="button" data-saklama-anonim class="danger">Seçilenleri anonimleştir</button>' : '<p>Listelenecek kayıt yok.</p>'}`;
      kart.querySelector('[data-saklama-form]').addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        try {
          await Api.put('/api/musteriler/kvkk/saklama', { yil: Number(e.target.elements.yil.value) });
          UI.toast('Saklama süresi kaydedildi', 'success');
          await yenile();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      kart.querySelector('[data-saklama-anonim]')?.addEventListener('click', UI.kilitli(async () => {
        const idler = [...kart.querySelectorAll('[data-saklama-id]:checked')].map((x) => Number(x.dataset.saklamaId));
        if (!idler.length) return UI.toast('En az bir kayıt seçin.', 'error');
        if (!(await UI.onay(WebDil.t('{adet} müşteri kartı anonimleştirilsin mi? Hasta raporları ve rapor belgeleri silinir. Geçmiş satış ve reçete kayıtları saklanır.', { adet: idler.length }), { onayMetni: 'Anonimleştir', tehlikeli: true }))) return;
        try {
          const sonuc = await Api.post('/api/musteriler/kvkk/saklama/anonimlestir', { idler });
          UI.toast(`${sonuc.anonimlestirilen} kart anonimleştirildi`, 'success');
          await yenile();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
    }
    await yenile();
  }

  async function faturaKlasoruKarti(kart) {
    const ayar = await Api.get('/api/faturalar/klasor');
    if (!kart.isConnected) return;
    kart.innerHTML = `<h3>Gelen e-Fatura klasörü</h3>
      <form data-fatura-klasor class="toolbar">
        <label>Sunucudaki klasör <input name="yol" value="${UI.esc(ayar.yol)}" placeholder="Klasörün tam yolu" /></label>
        <button type="submit">Kaydet</button>
        ${ayar.aktif ? '<button type="button" class="secondary" data-klasor-tara>Şimdi tara</button>' : ''}
      </form>
      <p class="form-ipucu" data-ayar-aciklama>XML ve ZIP dosyaları her dakika taranır. Boş bırakırsanız bu ayar kapanır.</p>
      ${ayar.son ? `<p>Son tarama ${UI.tarih(ayar.son.tarih)} · ${ayar.son.alinan} alındı, ${ayar.son.tekrar} tekrar, ${ayar.son.hatali} hatalı, ${ayar.son.bekleyen} bekliyor.</p>` : ''}
      ${ayar.son?.desteklenmeyen ? `<p class="form-ipucu" data-klasor-desteklenmeyen>${WebDil.t('Klasörde okunmayan PDF ya da fotoğraf var:')} ${ayar.son.desteklenmeyen}. ${WebDil.t('Bunları Alış Faturaları sayfasındaki "Fatura ekle" ile yükleyin.')}</p>` : ''}
      ${ayar.son?.hata ? `<p class="form-ipucu">${UI.esc(ayar.son.hata)}</p>` : ''}`;
    kart.querySelector('form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      try {
        await Api.put('/api/faturalar/klasor', { yol: e.target.elements.yol.value });
        UI.toast('Fatura klasörü ayarı kaydedildi', 'success');
        await faturaKlasoruKarti(kart);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    kart.querySelector('[data-klasor-tara]')?.addEventListener('click', UI.kilitli(async (e) => {
      e.target.disabled = true;
      try {
        const sonuc = await Api.post('/api/faturalar/klasor/tara');
        UI.toast(sonuc.hata || 'Fatura klasörü tarandı', sonuc.hata ? 'error' : 'success');
        await faturaKlasoruKarti(kart);
      } catch (err) {
        UI.toast(err.message, 'error');
        e.target.disabled = false;
      }
    }));
  }

  // E-posta kutusundan fatura alma (sunucu: faturaEposta.js). Şifre bu ekrana girilmez; yalnız tanımlı olup olmadığı gösterilir.
  async function faturaEpostaKarti(kart) {
    const veri = await Api.get('/api/faturalar/eposta');
    if (!kart.isConnected) return;
    const t = WebDil.t;
    const a = veri.ayar;
    const baslik = `<h3 id="fatura-eposta-baslik">${t('E-postadan fatura alma')}</h3>`;
    if (veri.kapali_neden || !a) {
      kart.innerHTML = `${baslik}<p class="form-ipucu">${UI.esc(t(veri.kapali_neden || 'Bu ayarı yalnız yönetici değiştirebilir.'))}</p>`;
      return;
    }
    const SONUC = {
      alindi: ['ok', 'Alındı'], tekrar: ['muted', 'Zaten kayıtlı'], hatali: ['danger', 'Hatalı'], atlandi: ['muted', 'Atlandı'],
      kontrol: ['warn', 'Kontrol bekliyor'], isleniyor: ['muted', 'İşleniyor'], belge_yok: ['muted', 'Fatura eki yok']
    };
    const TUR = { xml: 'e-Fatura XML', pdf: 'PDF', jpg: 'JPEG', png: 'PNG', zip: 'ZIP', ileti: 'E-posta' };
    const rozet = (s) => `<span class="badge ${(SONUC[s] || SONUC.isleniyor)[0]}">${t((SONUC[s] || SONUC.isleniyor)[1])}</span>`;
    const belge = (b) => `<li>${UI.esc(t(TUR[b.tur] || 'Belge'))} ${rozet(b.sonuc)}${Number.isInteger(b.fatura_id) ? ` <a href="#faturalar?fatura=${b.fatura_id}">${t('Faturayı aç')} #${b.fatura_id}</a>` : ''}${b.neden ? ` ${UI.esc(t(b.neden))}` : ''}</li>`;
    const son = veri.son;
    kart.innerHTML = `${baslik}
      <p class="form-ipucu" data-ayar-aciklama>${t('Depoların e-postayla gönderdiği e-Fatura XML, PDF ve fotoğraf eklerini fatura listesine alır. Posta kutunuzda hiçbir şey silinmez, taşınmaz ya da okundu yapılmaz.')}</p>
      <p class="form-ipucu"><strong>${t('Gönderen adresi taklit edilebilir.')}</strong> ${t('Bu yüzden e-postadan gelen her fatura onayınızı bekler; otomatik stok girişi açık olsa bile kendiliğinden stoğa ya da borca işlenmez ve yapay zekâya kendiliğinden gönderilmez.')}</p>
      <form data-eposta-form aria-labelledby="fatura-eposta-baslik">
        <div class="form-grid">
          <label>${t('Sunucu (IMAP)')} <input name="sunucu" value="${UI.esc(a.sunucu)}" placeholder="imap.ornek.com" autocomplete="off" maxlength="253" /></label>
          <label>${t('Port (TLS)')} <input name="port" type="number" min="1" max="65535" required value="${UI.esc(a.port)}" /></label>
          <label>${t('Kullanıcı adı')} <input name="kullanici" value="${UI.esc(a.kullanici)}" autocomplete="off" maxlength="254" /></label>
          <label>${t('Posta klasörü')} <input name="klasor" required value="${UI.esc(a.klasor)}" maxlength="200" /></label>
          <label>${t('Kaç gün geriye bakılsın')} <input name="gun" type="number" min="1" max="60" required value="${UI.esc(a.gun)}" /></label>
          <label>${t('Kaç dakikada bir bakılsın')} <input name="aralik_dk" type="number" min="5" max="1440" required value="${UI.esc(a.aralik_dk)}" /></label>
        </div>
        <label>${t('İzinli gönderenler (her satıra bir adres ya da alan adı)')}
          <textarea name="izinliler" rows="3" style="width:100%" placeholder="fatura@depo-ornek.com">${UI.esc(a.izinliler.join('\n'))}</textarea></label>
        <p class="form-ipucu">${t('Alan adı yazarsanız o alan adındaki herkes izinli olur, alt alan adları olmaz. Herkesin hesap açabildiği e-posta hizmetlerinde alan adı değil tam adres yazın.')}</p>
        <p data-eposta-sifre>${t('Şifre')}: ${veri.sifre.tanimli ? `<span class="badge ok">${t('Tanımlı')}</span>` : `<span class="badge warn">${t('Tanımlı değil')}</span>`}</p>
        <p class="form-ipucu">${t('Şifre buraya yazılmaz ve programda saklanmaz. Sunucudaki web/.env dosyasına {ad}=şifre satırını ekleyip programı yeniden başlatın. Tek kutu varsa ECZAM_EPOSTA_SIFRE adı da olur. E-posta hizmetiniz ayrı bir uygulama şifresi isteyebilir.', { ad: UI.esc(veri.sifre.degisken) })}</p>
        <label><input type="checkbox" name="aktif" style="width:auto" ${a.aktif ? 'checked' : ''} /> ${t('E-postadan fatura almayı aç')}</label>
        <div class="toolbar" style="margin-top:10px">
          <button type="submit">${t('Kaydet')}</button>
          <button type="button" class="secondary" data-eposta-dene>${t('Bağlantıyı dene')}</button>
          ${veri.aktif ? `<button type="button" class="secondary" data-eposta-tara>${t('Şimdi denetle')}</button>` : ''}
        </div>
      </form>
      <p role="status" data-eposta-durum></p>
      ${son ? `<p>${t('Son denetim {tarih}: {ileti} ileti okundu, {alinan} fatura alındı, {kuyruga} belge okumaya verildi, {tekrar} tekrar, {hatali} hatalı, {bekleyen} bekliyor, {izinsiz} ileti izinli değil.', {
        tarih: UI.esc(UI.tarih(son.tarih)), ileti: son.ileti, alinan: son.alinan, kuyruga: son.kuyruga, tekrar: son.tekrar, hatali: son.hatali, bekleyen: son.bekleyen, izinsiz: son.izinsiz })}</p>` : ''}
      ${son?.hata ? `<p data-eposta-hata><span class="badge danger">${t('Sorun')}</span> ${UI.esc(t(son.hata))}${veri.sonraki ? ` ${t('Art arda {n} başarısız denetim. Sonraki deneme: {tarih}', { n: veri.ardisik_hata, tarih: UI.esc(UI.tarih(veri.sonraki)) })}` : ''}</p>` : ''}
      ${veri.iletiler.length ? `<details data-eposta-iletiler><summary>${t('Son e-postalar')} (${veri.iletiler.length})</summary><ul>
        ${veri.iletiler.map((i) => `<li style="overflow-wrap:anywhere">${UI.esc(UI.tarih(i.tarih))} · ${UI.esc(i.gonderen || '')} ${rozet(i.sonuc)}${i.belgeler.length ? `<ul>${i.belgeler.map(belge).join('')}</ul>` : ''}</li>`).join('')}
      </ul></details>` : ''}`;
    const form = kart.querySelector('form');
    const durum = kart.querySelector('[data-eposta-durum]');
    const girdi = () => ({
      aktif: form.elements.aktif.checked, sunucu: form.elements.sunucu.value, port: Number(form.elements.port.value),
      kullanici: form.elements.kullanici.value, klasor: form.elements.klasor.value, gun: Number(form.elements.gun.value),
      aralik_dk: Number(form.elements.aralik_dk.value), izinliler: form.elements.izinliler.value.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean)
    });
    // Hata formun altında kalır; yazılanlar silinmez
    const calistir = async (is) => {
      const dugmeler = [...form.querySelectorAll('button')];
      for (const d of dugmeler) d.disabled = true;
      durum.textContent = t('Bekleyin…');
      try {
        durum.textContent = await is() || '';
      } catch (err) {
        durum.textContent = t(err.message);
      } finally {
        for (const d of dugmeler) d.disabled = false;
      }
    };
    const yenile = async (mesaj) => {
      await faturaEpostaKarti(kart);
      const yeni = kart.querySelector('[data-eposta-durum]');
      if (yeni) yeni.textContent = mesaj;
    };
    form.addEventListener('submit', UI.kilitli((e) => {
      e.preventDefault();
      calistir(async () => {
        await Api.put('/api/faturalar/eposta', girdi());
        await yenile(t('E-posta ayarı kaydedildi.'));
      });
    }));
    kart.querySelector('[data-eposta-dene]').addEventListener('click', UI.kilitli(() => {
      if (!form.reportValidity()) return;
      calistir(async () => {
        const r = await Api.post('/api/faturalar/eposta/dene', girdi());
        return r.tamam ? t('Bağlantı kuruldu. Seçilen günlerde {n} ileti var; hiçbiri indirilmedi.', { n: r.ileti }) : t(r.hata);
      });
    }));
    kart.querySelector('[data-eposta-tara]')?.addEventListener('click', UI.kilitli(() => calistir(async () => {
      const r = await Api.post('/api/faturalar/eposta/tara');
      await yenile(r.hata ? '' : t('E-posta kutusu denetlendi.'));
    })));
  }

  // Yedek sagligi: son yedegin yasi, dosyanin okunabilirligi, bulut kopyasi, disk alani
  async function yedekSaglikCiz() {
    const kart = document.getElementById('yedek-saglik');
    if (!kart) return;
    let y;
    try {
      y = await Api.get('/api/sistem/yedek-saglik');
    } catch {
      kart.hidden = true;
      return;
    }
    const R = { iyi: ['ok', 'Sağlıklı'], uyari: ['warn', 'Dikkat'], kritik: ['danger', 'Sorun var'] }[y.durum];
    const satir = (ok, metin) => `<li>${ok === true ? '✓' : ok === false ? '✕' : '!'} ${metin}</li>`;
    const test = y.son_geri_yukleme_testi;
    const gun = test ? Math.max(0, Math.floor((Date.now() - Date.parse(test.zaman)) / 86400000)) : 0;
    const testZamani = gun ? `${gun} gün önce` : 'bugün';
    kart.innerHTML = `<h3>Yedek sağlığı <span class="badge ${R[0]}">${R[1]}</span></h3>
      <ul style="list-style:none;padding:0;margin:0;line-height:1.9">
        ${satir(y.yerel_sifreli ? true : null, y.yerel_sifreli ? UI.esc(WebDil.t('Yerel yedek şifrelemesi açık')) : ['Yerel yedek şifrelemesi kapalı. Açmak için Eczam’ın kurulu olduğu bilgisayarda web\\.env dosyasına ECZAM_YEDEK_SIFRESI satırını ekleyin (en az 8 karakter) ve programı yeniden başlatın.', 'Bu şifreyi güvenli bir yere de yazın: kaybolursa şifreli yedekler bir daha açılamaz.', 'Şifreyi değiştirirseniz eski yedekler eski şifreyle açılır; eski şifreyi de saklayın.'].map((m) => UI.esc(WebDil.t(m))).join(' '))}
        ${y.disk_sifreli == null ? '' : satir(y.disk_sifreli ? true : null, UI.esc(WebDil.t(y.disk_sifreli ? 'Sunucu diski şifreli (BitLocker açık)' : 'Sunucu diski şifreli değil. Bilgisayar çalınırsa hasta bilgileri okunabilir; Windows\'ta BitLocker\'ı açın.')))}
        ${satir(y.otomatik_acik, y.otomatik_acik ? 'Otomatik yedek açık (günde bir)' : 'Otomatik yedek kapalı (ECZANEM_OTOMATIK_YEDEK=0)')}
        ${satir(y.son ? (y.yas_saat <= 26 ? true : null) : false, y.son ? `Son yedek ${y.yas_saat} saat önce · ${(y.son.boyut / 1048576).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB · toplam ${y.yedek_sayisi} yedek` : 'Henüz yedek yok')}
        ${y.son ? satir(y.gecerli, y.gecerli ? `Son yedek dosyası okunabiliyor (${(y.kayit_sayisi || 0).toLocaleString('tr-TR')} kayıt)` : UI.esc(y.dogrulama_hatasi || `Eksik tablolar: ${y.eksik_tablolar.join(', ')}`)) : ''}
        ${test ? satir(test.basarili, `Son geri yükleme testi: ${testZamani} · ${test.basarili ? `${test.kayit_sayisi.toLocaleString('tr-TR')} kayıt` : UI.esc(test.hata)} <small>(${UI.esc(test.dosya)})</small>`) : satir(null, 'Son geri yükleme testi: Henüz yapılmadı')}
        ${y.son && y.durum === 'kritik' ? satir(false, `<b id="ys-saglam">${UI.esc(y.son_saglam ? WebDil.t('{tarih} tarihinden beri sağlam yedek alınmadı.', { tarih: UI.tarih(y.son_saglam) }) : WebDil.t('Elde sağlam yedek yok.'))}</b>`) : ''}
        ${y.bulut.aktif && y.bulut.son?.durum === 'hata' ? satir(false, `<span id="ys-bulut">${UI.esc(WebDil.t('Bulut kopyası alınamadı ({tarih}): {neden}', { tarih: UI.tarih(y.bulut.son.tarih), neden: y.bulut.son.mesaj || '' }))} ${UI.esc(y.bulut.son.son_basarili ? WebDil.t('Son bulut kopyası: {tarih}', { tarih: UI.tarih(y.bulut.son.son_basarili) }) : WebDil.t('Henüz hiç bulut kopyası alınmadı.'))}</span>`) : satir(y.bulut.aktif ? true : null, y.bulut.aktif ? `Bulut kopyası açık${y.bulut.son ? ` · son: ${UI.tarih(y.bulut.son.tarih)}` : ''}` : 'Bulut kopyası kapalı — bilgisayar bozulursa yedekler de gider')}
        ${y.bos_alan_bayt !== null ? satir(y.bos_alan_bayt > 1073741824 ? true : null, `Yedek diskinde boş alan: ${(y.bos_alan_bayt / 1073741824).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} GB`) : ''}
        ${UI.yedekEksikleri(y).map((m) => satir(false, `<span class="ys-eksik">${UI.esc(m)}</span>`)).join('')}
        ${y.hata ? satir(false, `Son yedekleme hatası (${UI.tarih(y.hata.zaman)}): ${UI.esc(y.hata.mesaj)}`) : ''}
      </ul>
      <div style="display:flex;gap:8px;margin-top:10px"><button id="ys-simdi">Şimdi yedek al</button><button id="ys-test" class="secondary" ${y.son ? '' : 'disabled'}>Şimdi test et</button><a class="dugme secondary" href="#yedekleme">Yedekleme ayarları</a></div>`;
    kart.querySelector('#ys-test').addEventListener('click', UI.kilitli(async (e) => {
      e.target.disabled = true;
      try {
        const sonuc = await Api.post('/api/sistem/yedek-saglik/test');
        UI.toast(sonuc.basarili ? 'Geri yükleme testi başarılı' : sonuc.hata, sonuc.basarili ? 'success' : 'error');
        await yedekSaglikCiz();
      } catch (err) {
        UI.toast(err.message, 'error');
        e.target.disabled = false;
      }
    }));
    kart.querySelector('#ys-simdi').addEventListener('click', UI.kilitli(async (e) => {
      e.target.disabled = true;
      try {
        await Api.post('/api/yedekleme/otomatik/simdi');
        UI.toast('Yedek alındı', 'success');
        yedekSaglikCiz();
      } catch (err) {
        UI.toast(err.message, 'error');
        e.target.disabled = false;
      }
    }));
  }

  // Urun bilgilerini (kullanim, uyarilar, oneriler) en cok satanlardan baslayarak toplu hazirlama
  async function topluDurumuAl(kutu) {
    try {
      return await Api.get('/api/urun-rehberi/toplu/durum');
    } catch {
      kutu.hidden = true;
      return null;
    }
  }

  async function topluSonucuBekle(container, kutu) {
    while (kutu.isConnected) {
      const d = await topluDurumuAl(kutu);
      if (!d || !kutu.isConnected) return false;
      topluCiz(container, kutu, d);
      if (!d.calisiyor) return !d.hatali && !d.son_hata;
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    return false;
  }

  function topluCiz(container, kutu, d) {
    const yuzde = d.toplam ? Math.round(((d.tamamlanan + d.hatali) / d.toplam) * 100) : 0;
    kutu.innerHTML = `<b>Ürün bilgilerini toplu hazırla</b>
      <p class="form-ipucu" style="margin:4px 0 8px">Ürün kartlarındaki "ne işe yarar, nasıl kullanılır, uyarılar, satış önerileri" bölümü, en çok satanlardan başlayarak hazırlanır. Bilgisi eksik ürün: <b>${d.eksik}</b>. Her ürün için sağlayıcıya bir istek gider (ücretlidir).</p>
      ${
        d.calisiyor
          ? `<div style="height:8px;border-radius:99px;background:var(--surface-2);overflow:hidden"><div style="height:100%;width:${yuzde}%;background:var(--btn-bg);transition:width .4s"></div></div>
             <p class="form-ipucu">${d.tamamlanan} / ${d.toplam} hazır${d.hatali ? ` · ${d.hatali} hata` : ''}</p><button class="secondary" id="toplu-durdur">Durdur</button>`
          : `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select id="toplu-adet" aria-label="${WebDil.t('Hazırlanacak ürün sayısı')}" style="width:auto">${[20, 50, 100, 200].map((n) => `<option value="${n}" ${n === 50 ? 'selected' : ''}>${n} ürün</option>`).join('')}</select>
             <button id="toplu-basla" ${d.eksik ? '' : 'disabled'}>Hazırlamayı başlat</button></div>
             ${d.bitis ? `<p class="form-ipucu">Son çalışma: ${d.tamamlanan} hazırlandı${d.hatali ? `, ${d.hatali} hata` : ''}${d.son_hata ? ` (son hata: ${UI.esc(d.son_hata)})` : ''}.</p>` : ''}`
      }`;
    const basla = kutu.querySelector('#toplu-basla');
    if (basla)
      basla.addEventListener('click', UI.kilitli(async () => {
        basla.disabled = true;
        try {
          await SayfaIsleri.izle(container, async () => {
            await Api.post('/api/urun-rehberi/toplu', { adet: Number(kutu.querySelector('#toplu-adet').value) });
            return topluSonucuBekle(container, kutu);
          });
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          basla.disabled = false;
        }
      }));
    const durdur = kutu.querySelector('#toplu-durdur');
    if (durdur) durdur.addEventListener('click', UI.kilitli(async () => {
      try {
        await Api.post('/api/urun-rehberi/toplu/durdur');
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  async function aylikRaporAyarlariniCiz(kutu) {
    const ayar = await Api.get('/api/aylik-rapor/ayar');
    const durum = { gonderildi: 'Gönderildi', simule: 'SMTP yapılandırılmadı', hata: 'Gönderim başarısız', gonderiliyor: 'Gönderim bekleniyor' };
    kutu.innerHTML = `<h3>Aylık yönetici raporu</h3>
      <p class="form-ipucu" data-ayar-aciklama>Ayın ilk günü önceki ayın raporu bu şube için hazırlanır. Otomatik gönderim seçilirse PDF yönetici adresine iletilir.</p>
      <form>
        <div class="form-grid">
          <div><label for="aylik-adres">Yönetici e-posta adresi</label><input id="aylik-adres" name="adres" type="email" value="${UI.esc(ayar.adres)}" /></div>
          <div><label for="aylik-saat">Gönderim saati</label><input id="aylik-saat" name="saat" type="time" value="${UI.esc(ayar.saat)}" required /></div>
          <div><label><input type="checkbox" name="aktif" ${ayar.aktif ? 'checked' : ''} /> Aylık otomatik gönderim</label></div>
        </div>
        <div class="toolbar" style="margin-top:8px">
          <button type="submit">Rapor ayarını kaydet</button>
          <a class="dugme secondary" href="/api/aylik-rapor/pdf?ay=${UI.esc(ayar.onceki_ay)}" download>Önceki ayın PDF’ini indir</a>
          <a class="dugme secondary" href="/api/aylik-rapor/pdf?tur=ozet&ay=${UI.esc(ayar.onceki_ay)}" download>Tek sayfalık özet</a>
          <span class="form-ipucu">${ayar.son_gonderim
            ? UI.esc(ayar.son_gonderim.ay + ' · ' + durum[ayar.son_gonderim.durum])
            : (ayar.smtp ? '' : 'PDF indirilebilir. E-posta için SMTP ayarı gerekir.')}</span>
        </div>
      </form>`;
    kutu.querySelector('form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      try {
        await Api.put('/api/aylik-rapor/ayar', { adres: f.adres.value, saat: f.saat.value, aktif: f.aktif.checked });
        UI.toast('Aylık rapor ayarı kaydedildi', 'success');
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  const view = {
    aramaKatla,
    async render(container, ctx) {
      const d = await Api.get('/api/sistem/durum');
      const yedekYasi = d.son_yedek ? Math.floor((Date.now() - new Date(d.son_yedek.tarih).getTime()) / 3600000) : null;
      container.innerHTML = `
        <div class="ayar-duzen">
          <div class="ayar-yan">
            <label for="ayar-arama" class="gizli-metin">Ayarlarda ara</label>
            <input type="search" id="ayar-arama" placeholder="Ayarlarda ara: yedek, yazıcı…" aria-controls="ayar-gruplari" />
            <nav id="ayar-atlama" aria-label="Ayar bölümleri"></nav>
          </div>
          <div class="ayar-icerik">
            <p class="card" role="status" id="ayar-sonuc-yok" hidden>Aramanıza uygun ayar bulunamadı.</p>
            <div id="ayar-gruplari"></div>
          </div>
        </div>
        ${yonlendirmeKarti('isletme-kart', 'İşletme ayarları', 'Kasiyer indirim üst sınırını, kör kasa kapanışını ve döviz kurlarını düzenleyin.', '#kullanicilar', 'İşletme ayarlarını aç', 'şube eczane kasa satış usd eur gbp')}
        ${yonlendirmeKarti('kullanicilar-kart', 'Kullanıcı ve şube yönetimi', 'Kullanıcıları, rollerini ve bağlı oldukları şubeleri düzenleyin.', '#kullanicilar', 'Kullanıcıları aç', 'yetki hesap personel')}
        ${yonlendirmeKarti('etiket-kart', 'Raf ve fiyat etiketleri', 'Etiket ölçüsünü seçin ve yazdırmak için etiket hazırlayın.', '#etiketler', 'Raf etiketlerini aç', 'barkod ölçü çıktı yazıcı')}
        ${yonlendirmeKarti('yedek-kart', 'Yedekleme tercihleri', 'Veri yedeğini yönetin ve belgelerin yedeğe eklenip eklenmeyeceğini seçin.', '#yedekleme', 'Yedeklemeyi aç', 'geri yükle yedek dosyası belge')}
        ${yonlendirmeKarti('kamu-kart', 'Medula ve İTS', 'Bağlantı seçeneklerini ve kayıtlı yapılandırma durumunu inceleyin.', '#kamu-baglanti', 'Medula ve İTS ayarlarını aç', 'sgk ilaç takip karekod')}
        <div class="card" id="okc-kart" data-ayar-sozcukleri="ödeme kaydedici cihaz pos fiş mali"><h3>ÖKC</h3>
          <p class="form-ipucu" data-okc-durum>ÖKC ayarları yükleniyor…</p>
        </div>
        <div class="card" id="sms-kart" data-ayar-sozcukleri="telefon netgsm sağlayıcı webhook mesaj"><h3>SMS</h3>
          <p class="form-ipucu" data-ayar-aciklama>SMS sağlayıcısı sunucu ortamından ayarlanır. Değişiklikten sonra sunucuyu yeniden başlatın.</p>
          ${d.sms ? '<label for="sms-test-no">Test telefon numarası</label><input id="sms-test-no" type="tel" placeholder="05xx..." /> <button type="button" class="secondary" id="sms-test-btn">Test SMS</button>' : '<p class="form-ipucu">SMS sağlayıcısı seçilmemiş.</p>'}
        </div>
        <div class="card" id="gorunum-kart" data-ayar-sozcukleri="tema renk aydınlık karanlık menü yazı tipi boyutu cam klasik">
          <h3>Tema, tasarım ve yazı boyutu</h3><p class="form-ipucu" data-ayar-aciklama>Bu tarayıcıda panelin görünümünü düzenleyin.</p>
          <button type="button" class="secondary" data-gorunum-ac>Görünüm ayarlarını aç</button>
          <button type="button" class="secondary" id="gorunum-sifirla">Görünümü varsayılana döndür</button>
        </div>
        <div class="card" id="hafif-kart" data-ayar-sozcukleri="hız performans yavaş bellek efekt animasyon">
          <h3>Hafif kip</h3><p class="form-ipucu" data-ayar-aciklama>Bu tarayıcıda görsel efektleri azaltır ve hemen uygulanır.</p>
          <button type="button" class="secondary" id="hafif-kip-dugme" aria-pressed="false">Hafif kip</button>
        </div>
        <div class="card" id="ekran-kilit-kart" data-ayar-sozcukleri="ekran boşta otomatik dakika klavye">
          <h3>Boşta ekran kilidi</h3><p class="form-ipucu" data-ayar-aciklama>Bu tarayıcıda ekranın kaç dakika sonra kilitleneceğini seçin.</p>
          <button type="button" class="secondary" data-gorunum-ac>Ekran kilidi ayarını aç</button>
        </div>
        <div class="card" id="bildirim-varsayilan" data-ayar-sozcukleri="sıfırla geri dön zamanlama eposta">
          <h3>Bildirimleri varsayılana döndür</h3><p class="form-ipucu" data-ayar-aciklama>Günlük özet ve bu şubenin aylık raporunun e-posta ayarlarını sıfırlar.</p>
          <button type="button" class="secondary" id="bildirim-sifirla">Bildirimleri varsayılana döndür</button>
        </div>
        <div class="card" id="ayar-aktarim" data-ayar-sozcukleri="json dosya yükle indir taşı aktar import export">
          <h3>Ayarları dışa ve içe aktar</h3><p class="form-ipucu" data-ayar-aciklama>İşletme ve belge yedeği tercihlerini JSON dosyasıyla aktarın.</p>
          <a class="hap-link" href="${AYAR_API}/disa-aktar" download>Ayarları dışa aktar</a>
          <label for="ayar-dosyasi">İçe aktarılacak JSON dosyası</label><input type="file" id="ayar-dosyasi" accept="application/json,.json" />
        </div>
        <div class="card" id="ayar-gecmisi" data-ayar-sozcukleri="son değişiklikler işlem kaydı geçmiş kim zaman">
          <h3>Son değişiklikler</h3><p class="form-ipucu" data-ayar-aciklama>Bu şubeye ait son 20 sunucu ayarı değişikliğini gösterir.</p>
          <div id="ayar-gecmis-liste">Kayıtlar yükleniyor…</div>
        </div>
        <div class="stat-row" id="sistem-ozet" data-ayar-sozcukleri="sürüm çalışma süresi veritabanı otomatik yedek">
          <div class="stat-tile c-mint"><div class="label">Sürüm</div><div class="value">v${UI.esc(d.surum)}</div></div>
          <div class="stat-tile"><div class="label">Çalışma Süresi</div><div class="value">${sureYaz(d.calisma_suresi_sn)}</div></div>
          <div class="stat-tile"><div class="label">Veritabanı</div><div class="value">${boyutYaz(d.veritabani.boyut_bayt)}</div></div>
          <div class="stat-tile ${yedekYasi === null || yedekYasi > 26 ? 'c-rose' : ''}"><div class="label">Son Otomatik Yedek</div>
            <div class="value" style="font-size:20px">${d.son_yedek ? `${yedekYasi} saat önce` : 'Yok'}</div></div>
        </div>
        <div class="card" id="guncelleme-kart" data-ayar-sozcukleri="güncelleme yeni sürüm indir kur geçmiş"></div>
        <div class="card" id="sunucu-kart" data-ayar-sozcukleri="sunucu sürüm node smtp eposta veritabanı">
          <h3>Sunucu</h3>
          <table><tbody>
            <tr><td>Node.js</td><td>${UI.esc(d.node)} (${UI.esc(d.platform)})</td></tr>
            <tr><td>Sunucu saati</td><td>${new Date(d.sunucu_saati).toLocaleString('tr-TR')}</td></tr>
            <tr><td>Veritabanı dosyası</td><td>${UI.esc(d.veritabani.yol)} · ${d.veritabani.toplam_kayit.toLocaleString('tr-TR')} kayıt</td></tr>
            <tr><td>Sürüm notları</td><td><button type="button" class="secondary" id="surum-notlari-ac">${WebDil.t('Sürüm notlarını göster')}</button></td></tr>
            <tr><td>Aktif oturum</td><td>${d.aktif_oturum}</td></tr>
            <tr><td>Yedek dosyası</td><td>${d.yedek_sayisi} adet${d.son_yedek ? ` · son: ${UI.esc(d.son_yedek.dosya)} (${boyutYaz(d.son_yedek.boyut)})` : ''}</td></tr>
            <tr><td>E-posta (SMTP)</td><td>${d.smtp ? '<span class="badge ok">Yapılandırıldı</span>' : '<span class="badge muted">Yok — e-postalar simüle edilir</span>'}</td></tr>
          </tbody></table>
          ${yedekYasi === null || yedekYasi > 26 ? '<p class="form-ipucu">Son 26 saatte otomatik yedek alınmamış. <a href="#yedekleme">Yedekleme</a> sayfasından şimdi yedek alabilirsiniz.</p>' : ''}
        </div>
        <div class="card" id="hiz-saglik"><h3>Hız testi ve sağlık</h3><p role="status">Ölçümler yükleniyor…</p></div>
        <div class="card" id="yavas-istekler"><h3>${WebDil.t('Yavaş istekler')}</h3><p class="form-ipucu" role="status">${WebDil.t('Yükleniyor…')}</p></div>
        <div class="card" id="https-kart"></div>
        <div class="card" id="iki-adim-politika" hidden>
          <h3>Giriş güvenliği</h3>
          <p class="form-ipucu" data-ayar-aciklama>Yönetici girişlerinde şifreye ek olarak doğrulama kodu isteyin.</p>
          <label><input type="checkbox" id="iki-adim-zorunlu" style="width:auto" /> Yöneticiler için iki adımlı giriş zorunlu</label>
          <button type="button" id="iki-adim-politika-kaydet">Kaydet</button>
        </div>
        <div class="card" id="kvkk-saklama"></div>
        <div class="card" id="fatura-klasoru"></div>
        <div class="card" id="fatura-eposta"></div>
        <div class="card" id="yedek-saglik"></div>
        <div class="card" id="ai-kart" hidden></div>
        <section class="card" id="asistan-izin-kart" aria-labelledby="asistan-izin-baslik" data-ayar-sozcukleri="yapay zeka palet yetki rol">
          <h3 id="asistan-izin-baslik">Asistan araç izinleri</h3>
          <p class="form-ipucu" data-ayar-aciklama>Yalnız bu şubede, rolün zaten yapabildiği işlemlerde geçerlidir. Ayar değişince açık önizlemeleri yeniden hazırlayın.</p>
          <form hidden>
            ${[['admin', 'Yönetici'], ['eczaci', 'Eczacı'], ['kasiyer', 'Kasiyer']].map(([rol, baslik]) => `<fieldset>
              <legend>${baslik}</legend>
              ${[['gezinme', 'Sayfa açma'], ['okuma', 'Bilgi sorgulama'], ['finans', 'Fatura ve finans soruları'], ['yazma', 'Onaylı işlem']].map(([tur, etiket]) =>
                `<label><input type="checkbox" data-rol="${rol}" value="${tur}"> ${etiket}</label>`).join('')}
              <details><summary>Bölüm bölüm aç veya kapat</summary>
                <table class="asistan-modul-tablo"><thead><tr><th scope="col">Bölüm</th><th scope="col">Okuma</th><th scope="col">Değiştirme</th></tr></thead>
                <tbody data-asistan-moduller="${rol}"></tbody></table>
              </details>
            </fieldset>`).join('')}
            <button type="submit">İzinleri kaydet</button>
          </form>
          <p role="status">İzinler yükleniyor…</p>
        </section>
        <section class="card" id="asistan-kucuk-kart" aria-labelledby="asistan-kucuk-baslik" data-ayar-sozcukleri="yapay zeka asistan onay küçük düzeltme" hidden>
          <h3 id="asistan-kucuk-baslik">Küçük düzeltmeleri sormadan yap</h3>
          <p class="form-ipucu" data-ayar-aciklama>Raf yeri, kritik stok, görev, not durumu ve nöbet günü onay kartı olmadan değişir. Para, stok ve silme işlemlerinde onay her zaman istenir.</p>
          <details class="form-ipucu"><summary>Nasıl çalışır?</summary><p data-ayar-aciklama>Asistan yalnız kullanıcının cümlesini tam anladığında sormadan yapar. Her değişiklik işlem kaydına eski ve yeni değerle yazılır, asistandan geri alınabilir. Yalnız bu şubede geçerlidir.</p></details>
          <label><input type="checkbox" id="asistan-kucuk" style="width:auto" /> Küçük düzeltmeleri sormadan yap</label>
          <p class="form-ipucu" role="status"></p>
        </section>
        <section class="card" id="asistan-serbest-kart" aria-labelledby="asistan-serbest-baslik" data-ayar-sozcukleri="yapay zeka asistan sohbet soru gizlilik" hidden>
          <h3 id="asistan-serbest-baslik">Serbest sohbet</h3>
          <p class="form-ipucu" data-ayar-aciklama>Kapalıyken soru metni dışarı çıkmaz. Açıkken yalnız bu bilgisayarda yanıtlanamayan sorular gönderilir.</p>
          <details class="form-ipucu"><summary>Ne gönderilir, ne gönderilmez?</summary><p data-ayar-aciklama>Gönderilir: soru ve yanıt için okunan ürün, firma ve fatura bilgileri. Gizlenir: kişi adı, TC kimlik no, telefon ve adres. Gönderilmez: reçete ve hastalık bilgisi. Hizmetin önerdiği değişiklik onay kartında gösterilir, siz onaylamadan kayıt değişmez. Yalnız bu şubede geçerlidir.</p></details>
          <label><input type="checkbox" id="asistan-serbest" style="width:auto" /> Serbest sohbet: sorular yapay zekâ hizmetine gönderilsin</label>
          <p class="form-ipucu" id="asistan-serbest-durum" role="status"></p>
        </section>
        <section class="card" id="fatura-yz-izin-kart" aria-labelledby="fatura-yz-izin-baslik" data-ayar-sozcukleri="yapay zeka fatura okuma izin kişisel bilgi maskeleme" hidden>
          <h3 id="fatura-yz-izin-baslik">Faturaları yapay zekâ ile oku</h3>
          <p class="form-ipucu" data-ayar-aciklama>Açıkken faturalar belge başına onay sorulmadan yapay zekâya gönderilir. "Olduğu gibi gönder" kapalıysa kişisel bilgiler önce maskelenir.</p>
          <details class="form-ipucu"><summary>Ne gönderilir, ne gönderilmez?</summary><p data-ayar-aciklama>Yüklenen, yeniden okunan ve kuyruktaki faturalar gönderilir. "Olduğu gibi gönder" kapalıyken TC kimlik no, telefon, e-posta, IBAN, kişi adı ve kişi adresi önce maskelenir; maskelenemeyen belge gönderilmez. Kapalıyken her belge için ayrı onay istenir. Kalıcı izin yalnız bu şubede geçerlidir.</p>
            <p data-ayar-aciklama>Fatura önce bilgisayarda okunur. Program emin değilse ya da depo henüz öğrenilmediyse yapay zekâya sorulur ve cevaptan öğrenilir. Bir depoda son 3 fatura tam tuttuğunda o depo için yapay zekâya sorulmaz.</p></details>
          <div id="fatura-ogrenme">
            <div class="ayar-ikili">
              <div>
                <label class="ayar-satir-ici"><input type="checkbox" id="fatura-yz-izin" style="width:auto" /> Faturaları yapay zekâ ile oku (kalıcı izin)</label>
                <label class="ayar-satir-ici"><input type="checkbox" id="fatura-yz-dogrudan" style="width:auto" /> Fotoğrafı olduğu gibi gönder (en hızlısı)</label>
                <p class="form-ipucu">Bilgisayar önce kendisi okumaz. Faturadaki TC kimlik no, kişi adı, adres ve telefon da yapay zekâ hizmetine gider.</p>
                <button type="button" id="fatura-yz-izin-kaydet">Kaydet</button>
                <p class="form-ipucu" id="fatura-yz-izin-durum" role="status"></p>
              </div>
              <div>
                <label class="ayar-satir-ici" for="fatura-yz-kip">Yapay zekâ kontrolü</label>
                <select id="fatura-yz-kip" style="width:auto">
                  <option value="emin_degilse">Yalnız emin değilse</option>
                  <option value="her_zaman">Her zaman</option>
                  <option value="kapali">Kapalı</option>
                </select>
                <button type="button" id="fatura-yz-kip-kaydet">Kaydet</button>
              </div>
            </div>
            <div id="fatura-ogrenme-liste"></div>
            <button type="button" class="secondary" id="ogrenme-geri-al" hidden>Son sıfırlamayı geri al</button>
            <div id="ogrenme-gecmis" aria-live="polite"></div>
            <section id="fatura-yz-kullanim" aria-labelledby="fatura-yz-kullanim-baslik">
              <h4 id="fatura-yz-kullanim-baslik">Aylık fatura yapay zekâ kullanımı</h4>
              <p data-yz-ozet role="status"></p>
              <p class="form-ipucu">TL tutarı, girdiğiniz fiyatlarla hesaplanan tahmindir. Sağlayıcının faturası esas alınır. Fiyatlar boş başlar; geçmiş kullanıma da güncel fiyatlar uygulanır.</p>
              <form>
                <label>Yanıttaki model adı <input name="model" required maxlength="120"></label>
                <label>Giriş tokenı başına TL <input name="giris" inputmode="decimal"></label>
                <label>Çıkış tokenı başına TL <input name="cikis" inputmode="decimal"></label>
                <label>Önbellekten okunan token başına TL <input name="onbellek_okuma" inputmode="decimal"></label>
                <label>Önbelleğe yazılan token başına TL <input name="onbellek_yazma" inputmode="decimal"></label>
                <button type="submit">Token fiyatlarını kaydet</button>
              </form>
            </section>
          </div>
        </section>
        <div class="card" id="gs-kart">
          <h3>Gün sonu özeti e-postası</h3>
          <p class="form-ipucu" data-ayar-aciklama>Her akşam ayarlanan saatte günün satış ve kasa özeti e-postayla gönderilir.${d.smtp ? '' : ' E-posta gönderimi için SMTP ayarlarını yapıp sunucuyu yeniden başlatın.'}</p>
          <div class="form-grid">
            <div><label for="gs-adres">E-posta adresi</label><input id="gs-adres" placeholder="ornek@eposta.com" /><p class="form-ipucu" data-ayar-aciklama>Birden çok alıcıyı virgülle ayırın.</p></div>
            <div><label for="gs-saat">Gönderim saati</label><input id="gs-saat" type="time" /><p class="form-ipucu" data-ayar-aciklama>Günlük özetin gönderileceği saati seçin.</p></div>
            <div style="align-self:end"><label style="font-weight:400"><input type="checkbox" id="gs-aktif" style="width:auto" /> Her gün otomatik gönder</label></div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
            <button id="gs-kaydet">Kaydet</button><button class="secondary" id="gs-onizle">Bugünün özetini göster</button><button class="secondary" id="gs-gonder">Şimdi gönder</button>
            <span id="gs-son" class="form-ipucu" style="margin:0;align-self:center"></span>
          </div>
          <div id="gs-onizleme" style="margin-top:12px"></div>
        </div>
        <div class="card" id="aylik-rapor-kart"></div>
        <div class="card" id="ornek-veri-kart" data-ayar-sozcukleri="deneme demo sil temizle ürün müşteri depo şube">
          <h3>Örnek veriler</h3><p class="form-ipucu" data-ayar-aciklama>Kurulumla gelen deneme ürünlerini, müşterileri, depoları ve şubeyi kaldırır. Yalnız hiç kullanılmamış olanlar silinir; önce liste gösterilir.</p>
          <button type="button" class="secondary" id="ornek-veri-bak">Örnek verileri kaldır</button>
        </div>
        <div class="card" id="tablo-kart">
          <h3>Tablolar</h3>
          <details><summary>Kayıt sayılarını göster (${d.tablolar.length} tablo)</summary>
          <table><thead><tr><th>Tablo</th><th class="num">Kayıt</th></tr></thead><tbody>
            ${d.tablolar.map((t) => `<tr><td><code>${UI.esc(t.tablo)}</code></td><td class="num">${t.kayit.toLocaleString('tr-TR')}</td></tr>`).join('')}
          </tbody></table></details>
        </div>`;

      ayarGruplariniKur(container, ctx?.sorgu?.get('bolum'));
      gorunumAraclari(container);
      ayarAktarimAraclari(container);
      ornekVeriAraclari(container);
      ayarGecmisiniCiz(container);
      const okc = container.querySelector('#okc-kart');
      okcKartiCiz(okc, () => ayarGecmisiniCiz(container)).catch((err) => { okc.querySelector('[data-okc-durum]').textContent = err.message; });
      const hizKart = container.querySelector('#hiz-saglik');
      hizSaglikKarti(hizKart).catch((err) => {
        if (hizKart.isConnected) hizKart.querySelector('[role="status"]').textContent = err.message;
      });
      const yavasKart = container.querySelector('#yavas-istekler');
      yavasIstekKarti(yavasKart).catch((err) => {
        if (yavasKart.isConnected) yavasKart.querySelector('[role="status"]').textContent = err.message;
      });

      container.querySelector('#surum-notlari-ac')?.addEventListener('click', () => SurumNotlari.goster());
      Guncelleme.kartCiz(container.querySelector('#guncelleme-kart'));
      Api.get('/api/sistem/https').then((h) => {
        const kart = container.querySelector('#https-kart');
        if (!kart) return;
        kart.innerHTML = `<h3>Güvenli bağlantı (HTTPS)</h3>
          <p class="form-ipucu" data-ayar-aciklama>Sunucu sertifikasını ve eski adreslerin güvenli adrese yönlendirme tercihini inceleyin.</p>
          ${CURRENT_USER.telefon_bagla ? '<p><a class="hap-link" href="#telefon-bagla">Telefonu Bağla</a></p>' : ''}
          ${!h.aktif ? `<p><span class="badge muted">Kapalı</span> ${h.hata ? UI.esc(h.hata) : 'Bu sunucuda HTTPS kapalı (ECZAM_HTTPS=0 ya da bulut sunucusu).'}</p>` : `
          <p>${h.simdi_https ? '<span class="badge ok">Bu sayfa güvenli bağlantıyla açık</span>' : '<span class="badge warn">Bu sayfa şifresiz (HTTP) açık</span>'}
            ${h.ozel_sertifika ? ' · Kendi sertifikanız kullanılıyor' : ''} · Sertifika bitişi: ${UI.esc(String(h.bitis).slice(0, 10))}</p>
          <p><label>Eski adresle (http) açılan sayfalar:
            <select id="https-yonlendirme" style="width:auto">
              <option value="yerel" ${h.yonlendirme === 'yerel' ? 'selected' : ''}>Yalnızca bu bilgisayarda güvenli adrese geçsin</option>
              <option value="hepsi" ${h.yonlendirme === 'hepsi' ? 'selected' : ''}>Tüm cihazlarda güvenli adrese geçsin (önce sertifikayı her cihaza kurun)</option>
              <option value="kapali" ${h.yonlendirme === 'kapali' ? 'selected' : ''}>Geçmesin</option>
            </select></label></p>
          ${h.adresler.length ? `<p>Diğer bilgisayar ve telefonlardan şu adreslerle girin:<br>${h.adresler.map((a) => `<code>${UI.esc(a)}</code>`).join(' · ')}</p>` : ''}
          ${h.ca_indirilebilir ? `<p>Tarayıcı "güvenli değil" uyarısı vermesin diye <b>eczane sertifikasını</b> her cihaza bir kez kurun:
            <a class="hap-link" href="/eczam-ca.crt" download>Eczane sertifikasını indir</a></p>
          <details><summary>Cihaza kurulum adımları</summary>
            <ul class="form-ipucu">
              <li><b>Windows:</b> İndirilen dosyaya çift tıklayın → Sertifika Yükle → Yerel Makine → "Tüm sertifikaları aşağıdaki depolama alanına yerleştir" → <i>Güvenilen Kök Sertifika Yetkilileri</i> → Son. Tarayıcıyı kapatıp açın.</li>
              <li><b>Android:</b> Ayarlar → Güvenlik → Şifreleme ve kimlik bilgileri → Sertifika yükle → <i>CA sertifikası</i> → dosyayı seçin.</li>
              <li><b>iPhone/iPad:</b> Dosyayı Safari ile indirin → Ayarlar'da "Profil indirildi" → Yükle. Sonra Ayarlar → Genel → Hakkında → Sertifika Güven Ayarları → "Eczam Yerel Sertifika Yetkilisi"ni açın.</li>
              <li>Kurarken parmak izini karşılaştırın (SHA-256): <code style="word-break:break-all">${UI.esc(h.ca_parmak_izi || '')}</code></li>
            </ul>
            <p class="form-ipucu">Bu sertifika yalnızca bu eczanenin sunucusu için üretildi. Eczam telefon uygulaması eski adresle (http) çalışmaya devam eder.</p>
          </details>` : ''}`}`;
        kart.querySelector('#https-yonlendirme')?.addEventListener('change', UI.kilitli(async (e) => {
          try {
            await Api.put('/api/sistem/https', { yonlendirme: e.target.value });
            UI.toast('Yönlendirme ayarı kaydedildi', 'success');
            ayarGecmisiniCiz(container);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
      }).catch(() => {});
      container.querySelector('#sms-test-btn')?.addEventListener('click', UI.kilitli(async () => {
        try {
          await Api.post('/api/sistem/sms-test', { telefon: container.querySelector('#sms-test-no').value });
          UI.toast('Test SMS gönderildi', 'success');
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      const politika = container.querySelector('#iki-adim-politika');
      const zorunlu = politika.querySelector('#iki-adim-zorunlu');
      const politikaKaydet = politika.querySelector('#iki-adim-politika-kaydet');
      let kayitliZorunlu;
      Api.get('/api/sistem/iki-adim-politikasi').then((ayar) => {
        kayitliZorunlu = zorunlu.checked = ayar.zorunlu;
        politika.hidden = false;
      }).catch((err) => UI.toast(err.message, 'error'));
      politikaKaydet.addEventListener('click', UI.kilitli(async () => {
        if (kayitliZorunlu === undefined || politikaKaydet.disabled) return;
        politikaKaydet.disabled = zorunlu.disabled = true;
        try {
          const ayar = await Api.put('/api/sistem/iki-adim-politikasi', { zorunlu: zorunlu.checked });
          kayitliZorunlu = zorunlu.checked = ayar.zorunlu;
        } catch (err) {
          zorunlu.checked = kayitliZorunlu;
          UI.toast(err.message, 'error');
          return;
        } finally {
          politikaKaydet.disabled = zorunlu.disabled = false;
        }
        UI.toast('İki adımlı giriş ayarı kaydedildi', 'success');
        ayarGecmisiniCiz(container);
      }));
      aiKartiCiz();
      asistanIzinKarti(container);
      serbestSohbetKarti(container);
      kucukDuzeltmeKarti(container);
      faturaYzIzinKarti(container);
      faturaOgrenmeKarti(container);
      saklamaKartiCiz(container.querySelector('#kvkk-saklama')).catch((err) => UI.toast(err.message, 'error'));
      yedekSaglikCiz();
      faturaKlasoruKarti(container.querySelector('#fatura-klasoru')).catch((err) => UI.toast(err.message, 'error'));
      faturaEpostaKarti(container.querySelector('#fatura-eposta')).catch((err) => UI.toast(err.message, 'error'));
      const DURUM = { gonderildi: 'gönderildi', simule: 'simüle edildi (SMTP yok)', hata: 'hata' };
      async function bildirimleriCiz() {
        const [gs] = await Promise.all([Api.get('/api/gun-sonu/ayar'), aylikRaporAyarlariniCiz(container.querySelector('#aylik-rapor-kart'))]);
        container.querySelector('#gs-adres').value = gs.adres || '';
        container.querySelector('#gs-saat').value = gs.saat || '21:00';
        container.querySelector('#gs-aktif').checked = gs.aktif;
        container.querySelector('#gs-son').textContent = gs.son_gonderim ? `Son: ${gs.son_gonderim} · ${DURUM[gs.son_durum] || ''}` : '';
      }
      container.querySelector('#bildirim-sifirla').addEventListener('click', UI.kilitli(() => ayarOnayi('Bildirimleri varsayılana döndür',
        '<p>Otomatik e-postalar kapanır, alıcı adresleri temizlenir ve saatler varsayılana döner.</p>', 'Varsayılana döndür', async () => {
          await Api.post(`${AYAR_API}/bildirimleri-sifirla`, { onay: true });
          UI.toast('Bildirimler varsayılana döndü', 'success');
          await Promise.all([bildirimleriCiz(), ayarGecmisiniCiz(container)]);
        })));
      await bildirimleriCiz();
      document.getElementById('gs-kaydet').addEventListener('click', UI.kilitli(async () => {
        try {
          await Api.put('/api/gun-sonu/ayar', { adres: document.getElementById('gs-adres').value, saat: document.getElementById('gs-saat').value, aktif: document.getElementById('gs-aktif').checked });
          UI.toast('Gün sonu özeti ayarı kaydedildi', 'success');
          ayarGecmisiniCiz(container);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      document.getElementById('gs-onizle').addEventListener('click', async () => {
        try {
          const o = await Api.get('/api/gun-sonu/onizleme');
          // E-posta HTML'i sunucuda kacislanarak uretilir; ayri bir cercevede gosterilir
          const cerceve = document.createElement('iframe');
          cerceve.setAttribute('sandbox', '');
          cerceve.style.cssText = 'width:100%;height:420px;border:1px solid var(--border);border-radius:10px;background:#fff';
          cerceve.srcdoc = `<p style="font:13px Arial;color:#555">Konu: ${o.konu.replace(/[<>&]/g, '')}</p>${o.html}`;
          const hedef = document.getElementById('gs-onizleme');
          hedef.innerHTML = '';
          hedef.appendChild(cerceve);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
      document.getElementById('gs-gonder').addEventListener('click', UI.kilitli(async () => {
        try {
          const r = await Api.post('/api/gun-sonu/gonder', { adres: document.getElementById('gs-adres').value });
          UI.toast(r.durum === 'gonderildi' ? 'Özet e-postayla gönderildi' : r.mesaj || 'Gönderilemedi', r.durum === 'gonderildi' ? 'success' : 'error');
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
    }
  };

  window.Views = window.Views || {};
  window.Views.sistem = view;
})();
