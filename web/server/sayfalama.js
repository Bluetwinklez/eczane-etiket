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

function aramaMetni(sorgu) {
  return typeof sorgu.q === 'string' ? sorgu.q.trim().slice(0, 120).toLocaleLowerCase('tr-TR') : '';
}

function diziSayfasi(rows, { limit, offset }) {
  return { satirlar: rows.slice(offset, offset + limit), toplam: rows.length };
}

function sirala(rows, alan, tur, kimlik = 'id') {
  rows.sort((a, b) => {
    const x = a[alan];
    const y = b[alan];
    const fark = typeof x === 'string' && typeof y === 'string' ? x.localeCompare(y, 'tr') : (x ?? Infinity) - (y ?? Infinity);
    return fark * tur || (a[kimlik] - b[kimlik]);
  });
  return rows;
}

module.exports = { sayfaIstendi, sayfaSinirlari, aramaMetni, diziSayfasi, sirala };
