(function () {
  try {
    var tema = localStorage.getItem('eczanem-tema');
    var sistemKoyu = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (tema === 'dark' || (tema === 'sistem' && sistemKoyu)) {
      document.documentElement.setAttribute('data-theme', 'dark');
    }
    // Cam tasarim varsayilan; Gorunum Ayarlari'ndan Klasik secilebilir
    if (localStorage.getItem('eczanem-tasarim') !== 'klasik') document.documentElement.setAttribute('data-tasarim', 'cam');
    // Renk: mavi (varsayilan, mobil ile ayni) / turuncu
    if (localStorage.getItem('eczanem-renk') !== 'turuncu') document.documentElement.setAttribute('data-renk', 'mavi');
    if (localStorage.getItem('eczanem-kenar') === 'dar') document.documentElement.setAttribute('data-kenar', 'dar');
    var yazi = localStorage.getItem('eczanem-yazi');
    if (yazi === 'kucuk' || yazi === 'buyuk') document.documentElement.setAttribute('data-yazi', yazi);
  } catch {
    // Depolama erisimi yoksa varsayilan gorunum kullanilir.
  }
})();
