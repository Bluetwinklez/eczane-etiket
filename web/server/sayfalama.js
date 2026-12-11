const { createHash } = require('node:crypto');

function sayfaIstendi(sorgu) {
  return sorgu.limit !== undefined || sorgu.offset !== undefined;
}

function sayfaSinirlari(sorgu) {
  const limit = Number(sorgu.limit ?? 100);
  const offset = Number(sorgu.offset ?? 0);
  return {
    limit: Number.isSafeInteger(limit) ? Math.max(1, Math.min(100, limit)) : 100,
    offset: Number.isSafeInteger(offset) ? Math.max(0, offset) : 0
  };
}

function tutarliSayfa(sorgu, listeKimligi, sinirlar = sayfaSinirlari(sorgu)) {
  if (typeof sorgu.surum !== 'string') return sinirlar;
  const surum = createHash('sha256').update(JSON.stringify(listeKimligi())).digest('base64url');
  // Liste değiştiğinde eski ofset artık aynı satırı göstermeyebilir.
  const yenilendi = sinirlar.offset > 0 && sorgu.surum !== surum;
  return { ...sinirlar, offset: yenilendi ? 0 : sinirlar.offset, surum, yenilendi };
}

function sayfaBilgisi({ surum, yenilendi }) {
  return surum === undefined ? {} : { surum, yenilendi };
}

function aramaMetni(sorgu) {
  return typeof sorgu.q === 'string' ? sorgu.q.trim().slice(0, 120).toLocaleLowerCase('tr-TR') : '';
}

function diziSayfasi(rows, { limit, offset }) {
  return { satirlar: rows.slice(offset, offset + limit), toplam: rows.length };
}

function sirala(rows, alan, tur) {
  rows.sort((a, b) => {
    const x = a[alan];
    const y = b[alan];
    const fark = typeof x === 'string' && typeof y === 'string' ? x.localeCompare(y, 'tr') : (x ?? Infinity) - (y ?? Infinity);
    return fark * tur || 0;
  });
  return rows;
}

module.exports = { sayfaIstendi, sayfaSinirlari, tutarliSayfa, sayfaBilgisi, aramaMetni, diziSayfasi, sirala };
