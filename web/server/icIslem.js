// Bir isteğin bütün yazmaları tek dış işlemde toplanır (mobileIdempotency.js). Rotalar kendi BEGIN/COMMIT/ROLLBACK
// komutlarını değiştirmeden kullanır: dış işlem açıkken bunlar iç kayıt noktasına çevrilir, kesin kayıt dış işlemle olur.
// Kapsam yalnız eşzamanlı çalışan fn süresince açıktır; araya başka istek giremez, await'ten sonrası kapsam dışıdır.
const KOMUT = /^\s*(BEGIN|COMMIT|ROLLBACK)(?:\s+(?:IMMEDIATE|DEFERRED|EXCLUSIVE))?\s*;?\s*$/i;
const NOKTA = /(?:^|;)\s*(SAVEPOINT|RELEASE)\b/gi;

let kapsam = null;

function exec(vt, sql) {
  const komut = KOMUT.exec(sql)?.[1].toUpperCase();
  if (!komut) {
    vt.exec(sql);
    for (const [, ad] of sql.matchAll(NOKTA)) kapsam.derinlik += ad.toUpperCase() === 'SAVEPOINT' ? 1 : -1;
    return;
  }
  if (komut === 'BEGIN') {
    // Rotanın kendi işlemi zaten açıksa SQLite'in olağan hatası döner
    if (kapsam.derinlik) return vt.exec(sql);
    vt.exec('SAVEPOINT ic_islem');
    kapsam.derinlik = 1;
    return;
  }
  if (!kapsam.derinlik) throw new Error(`cannot ${komut.toLowerCase()} - no transaction is active`);
  vt.exec(komut === 'COMMIT' ? 'RELEASE ic_islem' : 'ROLLBACK TO ic_islem; RELEASE ic_islem');
  kapsam.derinlik = 0;
}

// fn'i dış işlemin içinde çalıştırır; kesinleştirmek ya da geri almak çağırana kalır.
// acikKaldi: fn kendi açtığı işlemi kapatmadan döndü.
function disIslem(vt, fn) {
  if (kapsam) throw new Error('Dış işlem zaten açık');
  vt.exec('BEGIN IMMEDIATE');
  kapsam = { derinlik: 0 };
  try {
    fn();
    return { acikKaldi: kapsam.derinlik > 0 };
  } finally {
    kapsam = null;
  }
}

module.exports = {
  disIslem,
  exec,
  acikMi: () => kapsam !== null,
  icIslemAcikMi: (vt) => vt.isTransaction && kapsam.derinlik > 0
};
