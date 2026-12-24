// Serbest metin yerel kalır. Kısa takip sorularında sadece tanımlı rapor ve süre taşınır.
(function () {
  'use strict';
  const katla = (s) => s.trim().toLocaleLowerCase('tr-TR').normalize('NFD')
    .replace(/\p{M}/gu, '').replace(/ı/g, 'i').replace(/[?!.]+$/, '').replace(/\s+/g, ' ').trim();
  const niyetler = new Map([
    ['stok durumu', 'Stok durumu'], ['stok ozeti', 'Stok durumu'], ['stoklar nasil', 'Stok durumu'],
    ['stogu bitmek uzere olanlar', 'Kritik stok'], ['kritik stok', 'Kritik stok'],
    ['azalan urunler', 'Kritik stok'], ['kritik stoklar', 'Kritik stok'],
    ['miadi yaklasanlar', 'Miadı yaklaşanlar'], ['skt', 'Miadı yaklaşanlar'],
    ["skt'si yaklasan urunler", 'Miadı yaklaşanlar'], ['skt yaklasanlar', 'Miadı yaklaşanlar'],
    ['miadi yaklasan urunler', 'Miadı yaklaşanlar'], ['en cok satanlar', 'En çok satanlar'],
    ['bu ayki alislar', 'Bu ay ne kadar alış yaptım'], ['bu ayki faturalar', 'Bu ay ne kadar alış yaptım'],
    ['odenmemis faturalar', 'Ödenmemiş faturalarımı listele'], ['depoya borcum', 'Hangi depoya ne kadar borcum var'],
    ['bu ay ne kadar alis yaptim', 'Bu ay ne kadar alış yaptım'], ['bu ay ne oldu', 'Bu ay ne oldu']
  ]);
  function komut(tur, gun) {
    if (tur === 'stok') return 'Stok durumu';
    const ad = tur === 'satis' ? 'satış' : 'fatura';
    return gun === 1 ? (tur === 'satis' ? 'Satış özeti' : 'Fatura özeti') : `Son ${gun} gün ${ad} özeti`;
  }
  function anla(soru, onceki) {
    const k = katla(soru);
    if (/^(ney|ne|ne demek|nasil yani|anlamadim|acikla|daha kisa|ozetle|neden|niye|ne demek istedin)$/.test(k)) return { acikla: true };
    if (/^(merhaba|selam|selamlar|slm|yardim|ne yapabilirsin|neler yapabilirsin)$/.test(k)) return { yardim: true };
    if (niyetler.has(k)) return { komut: niyetler.get(k) };
    const sure = /^(?:peki )?(?:son )?([1-9]|[1-8]\d|90) gun(?:luk|un)?(?: (?:peki|olsun))?$/.exec(k);
    if (['satis', 'fatura'].includes(onceki?.tur) && (sure || k === 'bugun')) {
      return { komut: komut(onceki.tur, sure ? Number(sure[1]) : 1) };
    }
    const rapor = /^(?:(?:bugun|bugunun|bugunku|son ([1-9]|[1-8]\d|90) gun(?:un|luk)?) )?(?:(?:alis )?fatura(?:m|si|lar|lari|larim)?|kac fatura|satis(?:lar|larim|larimiz)?|ciro(?:m)?)(?: ozeti| ne kadar| kac| kac tl| nasil| var| yaptik| toplam[ıi]| ne durumda| goster)?$/.exec(k);
    if (rapor) return { komut: komut(k.includes('fatura') ? 'fatura' : 'satis', Number(rapor[1] || 1)) };
    // Genel rapor, finans veya tarih ifadesini ürün sorgusuna dönüştürme.
    if (/\b(fatura\w*|alis|satis\w*|ciro\w*|tedarikci|kritik|siparis\w*|bugun|hafta|ay|gun|odeme\w*|borc\w*|hasta\w*|recete\w*|musteri\w*|degisen|ozeti|deger\w*|iade\w*|iptal\w*|kasa|kasada\w*|veresiye\w*|alacak\w*)\b|[:;\r\n]/.test(k)) return { komut: soru };
    if (/\b(stok|stokta|stogu|fiyat|fiyati|kaca|raf|rafta|rafi|nerede|var mi|kac adet|kac tane|kaldi)\b/.test(k)) {
      const dolgu = new Set('stok stokta stogu kac tane adet kaldi var mi mu fiyati fiyat ne kadar kaca para rafi raf nerede hangi rafta lira tl acaba bizde'.split(' '));
      const ad = soru.replace(/[?!.]/g, ' ').split(/\s+/).filter(w => w && !dolgu.has(katla(w))).join(' ');
      if (ad.length >= 2 && ad.length <= 80 && /\p{L}/u.test(ad)) return { urun: ad };
    }
    return { komut: soru };
  }

  // Sadece uygulamanın ürettiği etiketler. HTML, bağlantı, stil veya öznitelik yorumlanmaz.
  function bicim(metin, esc) {
    const satirlar = String(metin).replace(/\r/g, '').split('\n').map(s => s.trim());
    const vurgu = s => esc(s).replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    const hucreler = s => s.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    const html = [];
    for (let i = 0; i < satirlar.length; i++) {
      const s = satirlar[i];
      if (!s) continue;
      if (s.includes('|') && satirlar[i + 1]?.includes('|')) {
        const basliklar = hucreler(s);
        const cizgi = hucreler(satirlar[i + 1]);
        if (basliklar.length === cizgi.length && cizgi.every(c => /^:?-{1,}:?$/.test(c)) && satirlar[i + 2]?.includes('|')) {
          i++;
          while (satirlar[i + 1]?.includes('|')) {
            const degerler = hucreler(satirlar[++i]);
            const alanlar = Array.from({ length: Math.max(degerler.length, basliklar.length) }, (_, j) =>
              `<div><dt>${vurgu(basliklar[j] || '—')}</dt><dd>${vurgu(degerler[j] || '—')}</dd></div>`);
            html.push(`<dl class="ai-tablo">${alanlar.join('')}</dl>`);
          }
          continue;
        }
      }
      if (/^#{1,6} /.test(s)) html.push(`<h3>${vurgu(s.replace(/^#+ /, ''))}</h3>`);
      else if (/^[-*•] /.test(s)) html.push(`<p class="ai-madde">${vurgu(s.slice(2))}</p>`);
      else html.push(`<p>${vurgu(s)}</p>`);
    }
    return html.join('');
  }
  window.EczamSohbet = { anla, komut, bicim };
})();
