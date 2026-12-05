(function () {
  var anahtar = decodeURIComponent((location.hash || '').slice(1));
  var tl = function (n) { return Number(n || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL'; };
  var esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
  var icerik = document.getElementById('icerik');
  var alt = document.getElementById('alt');
  var bosTimer = null;
  setInterval(function () { document.getElementById('saat').textContent = new Date().toLocaleString('tr-TR', { weekday: 'long', hour: '2-digit', minute: '2-digit' }); }, 1000);

  function bekle(baslik, metin) {
    alt.hidden = true;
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
  // Ayni bilgisayarda (ikinci monitor) kasa sekmesinden aninda gelir
  if ('BroadcastChannel' in window) new BroadcastChannel('eczam-musteri-ekrani').onmessage = function (e) { ciz(e.data); };
  var kaynak = new EventSource('/api/musteri-ekrani/akis?anahtar=' + encodeURIComponent(anahtar));
  kaynak.onmessage = function (e) { try { ciz(JSON.parse(e.data)); } catch { /* bozuk mesaj atlanir */ } };
  kaynak.onerror = function () { if (kaynak.readyState === 2) bekle('Bağlantı kurulamadı', 'Ekran anahtarı geçersiz olabilir; kasadan yeniden açın.'); };
})();
