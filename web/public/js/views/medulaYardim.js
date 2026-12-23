(function () {
  // Medula bağlantısının iki ekranında da kullanılan parçalar: sorun raporu penceresi ve "ilk kez deneyin" listesi
  const t = (s, d) => UI.esc(WebDil.t(s, d));

  // Rapor önce ekranda okunur; kaydetmek kullanıcının işidir. Hiçbir yere gönderilmez.
  function raporGoster({ ad, metin }) {
    const m = UI.openModal(`<div class="modal-genis"><h3>${t('Sorun raporu')}</h3>
      <p class="form-ipucu">${t('Raporda hasta, reçete, tutar, kullanıcı adı, şifre ve eczane kodu yoktur. Yine de kaydetmeden önce okuyun. Eczam raporu hiçbir yere göndermez.')}</p>
      <label for="medula-rapor">${t('Rapor metni')}</label><textarea id="medula-rapor" rows="16" readonly style="width:100%;font-family:monospace">${UI.esc(metin)}</textarea>
      <div class="modal-actions"><button type="button" class="secondary" data-kapat>${t('Kapat')}</button><button type="button" data-kaydet>${t('Dosyaya kaydet')}</button></div></div>`);
    m.addEventListener('click', (e) => {
      if (e.target.closest('[data-kapat]')) return UI.closeModal(m);
      if (!e.target.closest('[data-kaydet]')) return;
      const url = URL.createObjectURL(new Blob([metin], { type: 'text/plain;charset=utf-8' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: ad });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  const REHBER = {
    servis: ['Bağlantıyı "Canlı" yapın, "kendiliğinden al" kutusunu boş bırakın.', '"Bağlantıyı sına" düğmesine basın. Bir adımda durursa altında ne yapacağınız yazar.',
      'Az reçeteli, bitmiş bir gün seçip "Önizle (kaydetmez)" düğmesine basın.', 'Reçete sayısını, numaraları, ilaç adetlerini ve tutarları Medula ekranıyla karşılaştırın.',
      'Hepsi aynıysa o tek gün için "Reçeteleri al" düğmesine basın. Satış ve stok bu adımda değişir.', 'Birkaç gün elle alıp sorun görmezseniz "kendiliğinden al" kutusunu açın.'],
    sayfa: ['Reçete Oku ekranında bağlantı oluşturun ve Tampermonkey betiğini yeniden kopyalayın.', 'Medula\'da kısa bir dönemin fatura ya da kesinti sayfasını açıp gönderin.',
      'Burada önizleyin. Sütunları, satır sayısını ve toplamı Medula ekranıyla karşılaştırın.', 'Başlıklar tanınmadıysa sütunları elle seçin.', 'Önce tek satır kaydedip kaydı açın ve kontrol edin; doğruysa kalanını kaydedin.']
  };
  const GERI = {
    servis: 'Yanlış alınan reçete: İadeler ekranında o satışı iade edin; stok geri gelir. Program Medula\'daki reçeteye dokunmaz.',
    sayfa: 'Yanlış kaydedilen fatura: faturayı açıp iptal edin. Yanlış kesinti: kesintiyi açıp geri alın. Medula\'daki kayıt değişmez.'
  };
  const rehber = (tur) => `<details data-rehber><summary>${t("Medula'yı ilk kez deneyin")}</summary>
    <p class="form-ipucu">${t('Bu bağlantı gerçek bir Medula hesabında henüz denenmedi. Aşağıdaki sırayı izleyin; sayılar tutmazsa kaydetmeyin.')}</p>
    <ol>${REHBER[tur].map((x) => `<li>${t(x)}</li>`).join('')}</ol>
    <p>${t(GERI[tur])}</p><p class="form-ipucu">${t('Takılırsanız "Sorun raporu" düğmesiyle rapor çıkarın.')}</p></details>`;

  Views.medulaYardim = { raporGoster, rehber };
})();
