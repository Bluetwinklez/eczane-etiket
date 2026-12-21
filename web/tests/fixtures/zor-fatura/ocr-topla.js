// Yalnız görevdeki sentetik görseller: OCR metnini test fikstürü olarak toplar; web/ içinden çalıştırılır.
const fs = require('node:fs');
const path = require('node:path');
const { gorselleriMaskele } = require('../../../server/faturaKisiselMaske');
const hedef = __dirname;
(async () => {
  for (const dosya of process.argv.slice(2)) {
    const r = await gorselleriMaskele([{ tur: 'image/jpeg', veri: fs.readFileSync(dosya) }]);
    const ad = path.basename(dosya, '.jpg');
    fs.writeFileSync(path.join(hedef, `${ad}.txt`), r.metin || '');
    console.log(ad, r.metin);
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
