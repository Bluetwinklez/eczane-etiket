// Yalnız OCR uygulama dosyaları indirilir; belge ve kamera görüntüsü önbelleğe girmez.
(function () {
  function bagla(alan) {
    const dugme = alan.querySelector('button');
    const durum = alan.querySelector('[role="status"]');
    const hata = alan.querySelector('[role="alert"]');
    const ilerleme = alan.querySelector('progress');
    let mesgul = false;
    // Service worker yoksa (iPhone uygulaması, http bağlantı) dosya saklanamaz: düğme ve hata yerine tek cümle kalır
    function yerineNot() {
      dugme.hidden = true;
      durum.hidden = false;
      ilerleme.hidden = true;
      hata.hidden = true;
      durum.textContent = 'Fotoğraflar gönderilince bilgisayarda okunur.';
    }
    const boyut = (bayt) => `${(bayt / (1024 * 1024)).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
    function goster(bilgi) {
      hata.hidden = bilgi.durum !== 'hata';
      ilerleme.hidden = bilgi.durum !== 'indiriliyor';
      dugme.disabled = bilgi.durum === 'indiriliyor';
      dugme.textContent = bilgi.durum === 'hazir' ? 'Yeniden kontrol et' : 'Çevrimdışına hazırla';
      if (bilgi.durum === 'hazir') durum.textContent = `Çevrimdışı OCR hazır · ${boyut(bilgi.bayt)}. Yerel okuma bağlantı olmadan kullanılabilir; gönderim için bağlantı gerekir.`;
      else if (bilgi.durum === 'indiriliyor') {
        durum.textContent = `İndiriliyor: ${bilgi.adet} / ${bilgi.toplam} dosya · ${boyut(bilgi.bayt)}`;
        ilerleme.max = bilgi.toplam;
        ilerleme.value = bilgi.adet;
      } else if (bilgi.durum === 'hata') {
        durum.textContent = 'Çevrimdışı OCR hazır değil.';
        hata.textContent = bilgi.kod === 'kota'
          ? 'Cihazda yeterli depolama alanı yok. Yer açıp yeniden deneyin.'
          : 'OCR dosyaları indirilemedi. Bağlantıyı kontrol edip yeniden deneyin.';
      } else durum.textContent = 'Bu cihazda metin okuma dosyalarını bağlantı varken indirin. Güncellemeden sonra yeniden hazırlayın.';
    }
    async function calisanaBaglan() {
      const sw = navigator.serviceWorker;
      if (sw.controller) return sw.controller;
      return new Promise((tamam, reddet) => {
        const son = () => {
          if (!sw.controller) return;
          clearTimeout(sure);
          sw.removeEventListener('controllerchange', son);
          tamam(sw.controller);
        };
        const sure = setTimeout(() => {
          sw.removeEventListener('controllerchange', son);
          reddet(new Error('destek'));
        }, 15000);
        sw.addEventListener('controllerchange', son);
        son();
      });
    }
    async function sorgula(tur) {
      if (mesgul) return;
      mesgul = true;
      dugme.disabled = true;
      try {
        const sw = await calisanaBaglan();
        await new Promise((tamam, reddet) => {
          const kanal = new MessageChannel();
          let sure;
          const kapat = () => { clearTimeout(sure); kanal.port1.close(); };
          const zamanla = () => {
            clearTimeout(sure);
            sure = setTimeout(() => { kapat(); reddet(new Error('indirme')); }, 120000);
          };
          kanal.port1.onmessage = ({ data }) => {
            goster(data);
            if (data.durum === 'indiriliyor' && tur === 'ocr-hazirla') zamanla();
            else { kapat(); tamam(); }
          };
          zamanla();
          sw.postMessage({ tur }, [kanal.port2]);
        });
      } catch (e) {
        if (e.message === 'destek') yerineNot();
        else goster({ durum: 'hata', kod: e.message });
      } finally { mesgul = false; dugme.disabled = false; }
    }
    if (!navigator.serviceWorker) return yerineNot();
    dugme.addEventListener('click', () => sorgula('ocr-hazirla'));
    goster({ durum: 'eksik' });
    void sorgula('ocr-durum');
  }
  window.FaturaCevrimdisi = { bagla };
})();
