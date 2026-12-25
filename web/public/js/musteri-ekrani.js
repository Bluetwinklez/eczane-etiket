(function () {
  var anahtar = decodeURIComponent((location.hash || '').slice(1));
  var tl = function (n) { return Number(n || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL'; };
  var esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
  var icerik = document.getElementById('icerik');
  var alt = document.getElementById('alt');
  var bosTimer = null;
  // Sunucu 5 saniyede bir nabiz yollar. 15 saniye (3 nabiz) hicbir sey gelmezse baglanti kopmus sayilir:
  // ekranda eski sepet kalmaz. Tek geciken ya da kopan istek ekrani degistirmez.
  var SESSIZLIK_MS = 15000;
  var nobet = null;
  var kaynak = null;
  var kopuk = false;
  setInterval(function () { document.getElementById('saat').textContent = new Date().toLocaleString('tr-TR', { weekday: 'long', hour: '2-digit', minute: '2-digit' }); }, 1000);

  function bekle(baslik, metin) {
    alt.hidden = true;
    document.getElementById('ara').textContent = '';
    document.getElementById('toplam').textContent = '';
    icerik.innerHTML = '<div class="ortada"><div><h1>' + esc(baslik) + '</h1><p>' + esc(metin) + '</p></div></div>';
  }
  function ciz(d) {
    if (d.sube) document.getElementById('sube').textContent = d.sube;
    clearTimeout(bosTimer);
    if (d.durum === 'tesekkur') {
      bekle('Teşekkür ederiz', 'Ödenen tutar ' + tl(d.toplam) + ' · Sağlıklı günler dileriz');
      bosTimer = setTimeout(function () { bekle('Hoş geldiniz', d.sube || ''); }, 10000);
      return;
    }
    if (!d.kalemler || !d.kalemler.length) return bekle('Hoş geldiniz', d.sube || '');
    icerik.innerHTML = d.kalemler.slice(-12).map(function (k) {
      return '<div class="satir"><span>' + esc(k.ad) + '</span><span class="adet">× ' + k.adet + '</span><span class="tutar">' + tl(k.tutar) + '</span></div>';
    }).join('');
    document.getElementById('ara').textContent = d.indirim > 0 ? 'Ara toplam ' + tl(d.ara_toplam) + ' · İndirim −' + tl(d.indirim) : d.kalemler.length + ' ürün';
    document.getElementById('toplam').textContent = tl(d.toplam);
    alt.hidden = false;
  }

  if (!anahtar) {
    icerik.innerHTML = '<div class="ortada"><div><h1 class="hata">Ekran anahtarı yok</h1><p>Bu sayfayı kasadaki "Müşteri ekranı" düğmesinden açın.</p></div></div>';
    return;
  }
  function nobetKur() {
    clearTimeout(nobet);
    nobet = setTimeout(koptu, SESSIZLIK_MS);
  }
  function canli() {
    kopuk = false;
    nobetKur();
  }
  function koptu() {
    if (!kopuk) {
      kopuk = true;
      clearTimeout(bosTimer);
      bekle('Bağlantı bekleniyor', '');
    }
    baglan(); // sessizce olmus baglanti kendiliginden hata vermez: yenisi acilir
  }
  function baglan() {
    if (kaynak) kaynak.close();
    kaynak = new EventSource('/api/musteri-ekrani/akis?anahtar=' + encodeURIComponent(anahtar));
    kaynak.onmessage = function (e) { canli(); try { ciz(JSON.parse(e.data)); } catch { /* bozuk mesaj atlanir */ } };
    kaynak.addEventListener('nabiz', function () { if (!kopuk) nobetKur(); });
    kaynak.onerror = function () {
      if (kaynak.readyState !== 2) return; // tarayici kendisi yeniden dener; uzarsa nobet devreye girer
      kopuk = true;
      clearTimeout(bosTimer);
      bekle('Bağlantı kurulamadı', 'Ekran anahtarı geçersiz olabilir; kasadan yeniden açın.');
    };
    nobetKur();
  }
  // Ayni bilgisayarda (ikinci monitor) kasa sekmesinden aninda gelir; baglanti kopukken sepet yazilmaz
  if ('BroadcastChannel' in window) new BroadcastChannel('eczam-musteri-ekrani').onmessage = function (e) { if (!kopuk) ciz(e.data); };
  baglan();
})();
