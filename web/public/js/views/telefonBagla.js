(function () {
  'use strict';

  const PROFILLER = { Public: 'Ortak', Private: 'Özel', Domain: 'Etki alanı', DomainAuthenticated: 'Etki alanı' };
  let qrBetigi;

  function qrYukle() {
    if (window.ZXing?.BrowserQRCodeSvgWriter) return Promise.resolve();
    if (!qrBetigi) {
      qrBetigi = new Promise((resolve, reject) => {
        const betik = document.createElement('script');
        betik.src = 'mobil/vendor/zxing.min.js';
        betik.onload = resolve;
        betik.onerror = () => {
          betik.remove();
          reject(new Error('QR kodu yüklenemedi.'));
        };
        document.head.appendChild(betik);
      }).catch((err) => {
        qrBetigi = null;
        throw err;
      });
    }
    return qrBetigi;
  }

  function adresleriGoster(alan, durum) {
    const adresler = durum.aglar.flatMap((ag) => ag.adresler);
    if (!adresler.length) {
      alan.textContent = durum.agOkunamadi
        ? 'Eczam bilgisayarın ağ adreslerini okuyamadı. Ağ erişim izinlerini kontrol edip yeniden deneyin.'
        : 'Yerel ağda dinleyen bir Eczam adresi bulunamadı. Aşağıdaki denetim sonuçlarını inceleyin.';
      return;
    }
    const httpYonlenir = durum.httpsYonlendirme === 'hepsi';
    const ilkAdres = adresler.find((a) => httpYonlenir ? a.sertifikaUyumlu : a.tur === 'http') || adresler[0];
    alan.innerHTML = `
      <ul class="telefon-bagla-adresler">
        ${durum.aglar.filter((ag) => ag.adresler.length).map((ag) => `
          <li><strong>${UI.esc(ag.ad)}</strong>
            <ul>${ag.adresler.map((a) => `<li><code>${UI.esc(a.adres)}</code>
              ${a.tur === 'https' && !a.sertifikaUyumlu ? ' · Bu IP sertifikada yok.' : ''}</li>`).join('')}</ul>
          </li>`).join('')}
      </ul>
      <label for="telefon-bagla-adres">QR kodunun adresi</label>
      <select id="telefon-bagla-adres">${adresler.map((a, i) => `
        <option value="${i}" ${a === ilkAdres ? 'selected' : ''}>${UI.esc(a.adres)}</option>`).join('')}</select>
      <p class="form-ipucu" id="telefon-bagla-qr-not" role="status"></p>
      <div id="telefon-bagla-qr"></div>`;

    const secim = alan.querySelector('#telefon-bagla-adres');
    const kare = alan.querySelector('#telefon-bagla-qr');
    const not = alan.querySelector('#telefon-bagla-qr-not');
    async function qrCiz() {
      const a = adresler[Number(secim.value)];
      not.textContent = a.tur === 'https'
        ? (a.sertifikaUyumlu ? 'HTTPS için telefonun eczane sertifikasına güvenmesi gerekir. Kurulum adımları aşağıda ve Sistem Durumu ekranında.' :
          'Bu IP sertifikada yok. Sertifika hatası alırsanız başka bir adres seçin veya Eczam’ı yeniden başlatıp tekrar denetleyin.')
        : (httpYonlenir ? 'Bu adres tarayıcıda HTTPS’ye yönlendirilir. Telefonun eczane sertifikasına güvenmesi gerekir.' :
          'HTTP şifrelenmez. Bu adresi yalnızca güvendiğiniz eczane ağında kullanın.');
      const url = a.adres + '/mobil/#/giris';
      const baglanti = document.createElement('a');
      baglanti.href = url;
      baglanti.textContent = 'Telefon giriş adresini aç';
      kare.replaceChildren(baglanti);
      try {
        await qrYukle();
        if (!baglanti.isConnected) return;
        const icerik = durum.kimlik ? JSON.stringify(['eczam-1', new URL(a.adres).origin, durum.bilgisayar, durum.kimlik]) : url;
        const svg = new ZXing.BrowserQRCodeSvgWriter().write(icerik, 240, 240);
        svg.setAttribute('viewBox', '0 0 240 240');
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', 'Telefonla eşleştirme QR kodu');
        kare.prepend(svg);
      } catch {
        if (baglanti.isConnected) baglanti.textContent = 'QR kodu çizilemedi. Telefon giriş adresini aç';
      }
    }
    secim.addEventListener('change', qrCiz);
    qrCiz();
  }

  function denetimiGoster(alan, { dinleme, aglar, agOkunamadi, wifi, guvenlikDuvari, windowsDestegi }) {
    const profiller = guvenlikDuvari.profiller;
    const portlar = new Set(Object.values(dinleme).filter(Boolean));
    const ortakWifi = wifi?.some((ag) => ag.profil === 'Public');
    const bilinmeyenWifi = wifi?.some((ag) => !Object.hasOwn(PROFILLER, ag.profil));
    const wifiAyar = 'Windows Ayarlar → Ağ ve İnternet → Wi-Fi → bağlı ağın özellikleri. Yalnızca güvendiğiniz eczane ağında Özel profili seçin.';
    alan.innerHTML = `
      <h3>Sunucu dinleyicileri</h3>
      <ul>${Object.entries(dinleme).map(([tur, port]) => `
        <li><strong>${tur.toLocaleUpperCase('tr-TR')}</strong> · ${port ? `TCP ${port} portunda dinliyor.` : 'Dinlemiyor.'}</li>`).join('')}</ul>
      ${!dinleme.http ? '<p>Eczam’ı eczane bilgisayarında yeniden başlatın ve açılışta port hatası olup olmadığını kontrol edin.</p>' : ''}
      ${!dinleme.https ? '<p>HTTPS ayarını ve açılış hatalarını <a href="#sistem?bolum=guvenlik">Sistem Durumu</a> ekranında kontrol edin.</p>' : ''}
      ${!agOkunamadi && portlar.size && !aglar.some((ag) => ag.adresler.length)
        ? '<p>Dinleyici yerel ağ adreslerinden erişime açık görünmüyor. Ağ bağlantısını kontrol edip Eczam’ı yeniden başlatın.</p>' : ''}
      <h3>Ağ adresleri</h3>
      <p>${agOkunamadi ? 'Ağ adresleri denetlenemedi.' : aglar.length + ' ağ adresi bulundu.'}</p>
      ${aglar.length > 1 ? '<p>Birden fazla adres varsa telefonla aynı ağa bağlı ağ kartının adresini seçin.</p>' : ''}
      ${!agOkunamadi && !aglar.length ? '<p>Bilgisayarı Wi-Fi veya Ethernet ile eczane ağına bağlayın ve yeniden denetleyin.</p>' : ''}
      <h3>Wi-Fi ağ profili</h3>
      ${wifi?.length ? `<ul>${wifi.map((ag) => `<li>${UI.esc(ag.ad)} · ${PROFILLER[ag.profil] || 'Belirlenemedi'}</li>`).join('')}</ul>`
        : `<p>${wifi ? 'Bağlı Wi-Fi bulunamadı. Ethernet kullanıyorsanız telefonu aynı yerel ağın Wi-Fi ağına bağlayın.' :
          'Wi-Fi profili belirlenemedi.'}</p>`}
      ${windowsDestegi && (!wifi || ortakWifi || bilinmeyenWifi) ? `<p>${wifiAyar}</p>` : ''}
      <h3>Güvenlik duvarı</h3>
      <p>${guvenlikDuvari.kuralVar === null ? 'Eczam kuralı denetlenemedi.' :
        (guvenlikDuvari.kuralVar ? 'Eczam kuralı bulundu.' : 'Eczam kuralı bulunamadı.')}</p>
      ${profiller ? `<ul>${Object.entries(profiller).map(([profil, portlar]) =>
        `<li><strong>${PROFILLER[profil]}</strong> · ${portlar.length ? `İzinli TCP portları ${portlar.join(', ')}` : 'Dinleyen Eczam portlarına izin yok.'}</li>`
      ).join('')}</ul>` : ''}
      ${profiller && portlar.size > profiller.Public.length
        ? '<p><strong>Ortak ağda Eczam kuralı bağlantı için gereken tüm dinleme portlarına izin vermiyor.</strong></p>' : ''}
      ${windowsDestegi && (!profiller || !guvenlikDuvari.kuralVar ||
        Object.values(profiller).some((izinler) => izinler.length < portlar.size))
        ? '<p>Windows Defender Güvenlik Duvarı → Gelişmiş ayarlar → Gelen Kuralları altında Eczam kuralını kontrol edin. Eksikse kurulum klasöründeki <code>eczam-guvenlik-duvari.bat</code> dosyasını yönetici olarak çalıştırın.</p>' : ''}
      ${!windowsDestegi ? '<p>İşletim sisteminizin güvenlik duvarında dinleyen Eczam portlarına yerel ağdan izin verildiğini kontrol edin.</p>' : ''}
      <p class="form-ipucu">Telefon erişimini doğrulamak için seçtiğiniz adresi telefonda açın. Misafir ağları cihazlar arası bağlantıyı engelleyebilir.</p>`;
  }

  function sertifikaKilavuzuGoster(alan, sertifika) {
    if (!sertifika?.caIndirilebilir) {
      alan.hidden = true;
      alan.replaceChildren();
      return;
    }
    const yol = sertifika.indirmeYolu || '/eczam-ca.crt';
    alan.hidden = false;
    alan.innerHTML = `
      <h2 id="telefon-bagla-sertifika-baslik">iPhone’da Safari için güvenli bağlantı (sertifika)</h2>
      <p class="form-ipucu">Safari’de güvenli (HTTPS) bağlantı ve tarayıcı kamerası için Eczam yerel sertifikasını iPhone’a bir kez kurun.</p>
      <p><a class="hap-link" href="${UI.esc(yol)}" download>Eczam sertifikasını indir (${UI.esc(yol)})</a></p>
      <ol>
        <li>iPhone’da <strong>Safari</strong> ile bilgisayarın adresinin sonuna <code>${UI.esc(yol)}</code> ekleyerek açın ve <strong>İzin Ver</strong>’e dokunun.</li>
        <li><strong>Ayarlar → Genel → VPN ve Aygıt Yönetimi</strong> (veya Ayarlar üstünde <strong>Profil İndirildi</strong>) → <strong>Eczam Yerel Sertifika Yetkilisi</strong> → <strong>Yükle</strong>.</li>
        <li>Yüklerken <strong>Daha Fazla Bilgi</strong> bölümündeki <strong>SHA-256</strong> parmak izini aşağıdaki değerle karşılaştırın.</li>
        <li><strong>Ayarlar → Genel → Hakkında → Sertifika Güven Ayarları</strong> → <strong>Eczam Yerel Sertifika Yetkilisi</strong> anahtarını açın.</li>
      </ol>
      ${sertifika.caParmakIzi ? `<p><strong>Doğrulanacak parmak izi (SHA-256):</strong><br><code class="telefon-bagla-parmak-izi">${UI.esc(sertifika.caParmakIzi)}</code></p>` : ''}`;
  }

  window.Views = window.Views || {};
  window.Views.telefonBagla = {
    async render(container) {
      container.innerHTML = `
        <div class="telefon-bagla">
          <section class="card" aria-labelledby="telefon-bagla-baslik">
            <h2 id="telefon-bagla-baslik">Bağlantıyı kurun</h2>
            <ol>
              <li>Telefonu, Eczam bilgisayarıyla aynı yerel Wi-Fi ağına bağlayın. iPhone’da Eczam için Yerel Ağ izni istenirse izin verin.</li>
              <li>Eczam Mobil’de <strong>Bağlantı QR kodunu okut</strong> düğmesine basın ve aşağıdaki QR kodunu okutun.</li>
              <li>Telefondaki eşleştirme kodunu bilgisayarda açılan penceredeki kodla karşılaştırın. Aynıysa <strong>İzin ver</strong> düğmesine basın.</li>
            </ol>
            <h3>Bilgisayarın bağlantı adresleri</h3>
            <div id="telefon-bagla-adresler"></div>
          </section>
          <section class="card" id="telefon-bagla-sertifika" aria-labelledby="telefon-bagla-sertifika-baslik" hidden></section>
          <section class="card" aria-labelledby="telefon-bagla-denetim-baslik">
            <h2 id="telefon-bagla-denetim-baslik">Bağlantı denetimi</h2>
            <button type="button" class="secondary">Yeniden denetle</button>
            <p role="status" id="telefon-bagla-durum"></p>
            <div id="telefon-bagla-denetim"></div>
          </section>
        </div>`;
      const dugme = container.querySelector('button');
      const durum = container.querySelector('#telefon-bagla-durum');
      const adresler = container.querySelector('#telefon-bagla-adresler');
      const sertifika = container.querySelector('#telefon-bagla-sertifika');
      const denetim = container.querySelector('#telefon-bagla-denetim');
      async function yenile() {
        dugme.disabled = true;
        durum.textContent = 'Bağlantı denetleniyor…';
        adresler.replaceChildren();
        sertifika.hidden = true;
        sertifika.replaceChildren();
        denetim.replaceChildren();
        try {
          const sonuc = await Api.get('/api/sistem/telefon-baglanti');
          if (!container.isConnected) return;
          adresleriGoster(adresler, sonuc);
          sertifikaKilavuzuGoster(sertifika, sonuc.sertifika);
          denetimiGoster(denetim, sonuc);
          durum.textContent = 'Denetim güncellendi.';
        } catch (err) {
          durum.textContent = err.message;
        } finally {
          dugme.disabled = false;
        }
      }
      dugme.addEventListener('click', yenile);
      await yenile();
    }
  };
})();
