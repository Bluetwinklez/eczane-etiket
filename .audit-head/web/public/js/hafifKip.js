(function () {
  const anahtar = 'eczam_hafif';
  function uygula(acik) {
    if (acik) document.documentElement.setAttribute('data-hafif', '1');
    else document.documentElement.removeAttribute('data-hafif');
  }

  globalThis.EczamHafifKip = {
    ayarla(acik) {
      uygula(acik);
      try {
        if (acik) localStorage.setItem(anahtar, '1');
        else localStorage.removeItem(anahtar);
      } catch { /* Bu sayfada uygulanmaya devam eder. */ }
    },
    acikMi: () => document.documentElement.getAttribute('data-hafif') === '1'
  };
  try {
    if (localStorage.getItem(anahtar) === '1') uygula(true);
  } catch { /* Depolama kapalıysa normal görünüm kullanılır. */ }
})();
