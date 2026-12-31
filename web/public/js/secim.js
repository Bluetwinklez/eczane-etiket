// Sayfalar arasi urun secimi: "Sepete ekle" (kasa ekranina tasir) ve "Karsilastir" listesi (en fazla 4 urun).
// sessionStorage yoksa (gizli pencere vb.) yalnizca bellekte tutulur.
(function () {
  const bellek = {};
  const oku = (k) => {
    try {
      return JSON.parse(sessionStorage.getItem(k) || 'null');
    } catch {
      return bellek[k] || null;
    }
  };
  const yaz = (k, v) => {
    bellek[k] = v;
    try {
      sessionStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* bellekte kalir */
    }
  };
  // Kasa zaten ekrandaysa adres değişmez, sayfaya haber verilir
  const kasayaGit = () => {
    if (/^#satis(?:\?|$)/.test(location.hash)) document.getElementById('content')?.dispatchEvent(new CustomEvent('eczam:sepet-geldi'));
    else location.hash = '#satis';
  };
  window.EczamSecim = {
    receteGonder(recete) {
      bellek.recete = recete;
      location.hash = '#satis';
    },
    receteBekliyor: () => Boolean(bellek.recete),
    receteAl() {
      const recete = bellek.recete;
      delete bellek.recete;
      return recete;
    },
    sepeteGonder(idler) {
      const liste = (oku('eczam:sepete-ekle') || []).concat(idler.map(Number));
      yaz('eczam:sepete-ekle', liste);
      kasayaGit();
    },
    // Hızlı satış sepeti bütün taşınır. paket: { oku(), alindi() }; kasa sepeti kurunca alindi() eski sepeti siler.
    // Yalnız bellekte: müşteri bilgisi sessionStorage'a yazılmaz.
    hizliSepetiGonder(paket) {
      bellek.hizliSepet = paket;
      kasayaGit();
    },
    hizliSepet: () => bellek.hizliSepet || null,
    hizliSepetiBirak() {
      delete bellek.hizliSepet;
    },
    sepetBekleyenleriAl() {
      const l = oku('eczam:sepete-ekle') || [];
      yaz('eczam:sepete-ekle', []);
      return l;
    },
    karsilastirmaListesi: () => oku('eczam:karsilastir') || [],
    karsilastirmayaEkle(idler) {
      const l = window.EczamSecim.karsilastirmaListesi();
      for (const id of idler.map(Number)) if (!l.includes(id)) l.push(id);
      const sonuc = l.slice(-4);
      yaz('eczam:karsilastir', sonuc);
      return sonuc;
    },
    karsilastirmadanCikar(id) {
      yaz('eczam:karsilastir', window.EczamSecim.karsilastirmaListesi().filter((x) => x !== Number(id)));
    }
  };
})();
