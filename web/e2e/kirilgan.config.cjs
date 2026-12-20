// Kırılganlık denetimi: --repeat-each=20 --workers=3 --retries=0.
// ECZAM_WEBKIT=1 aynı senaryoları WebKit üzerinde de çalıştırır.
const temel = require('../playwright.config');

const projeler = temel.projects
  .filter((p) => ['web', 'iPhone 13'].includes(p.name))
  .map((p) => ({
    ...p,
    testMatch: p.name === 'web'
      ? ['iki-sekme.spec.js', 'doviz-ozel-sigorta.spec.js']
      : ['mobil.spec.js']
  }));

module.exports = {
  ...temel,
  testDir: __dirname,
  grep: /ekran kilidi:|doviz ile nakit|boşta yoklama: sekme geri/,
  retries: 0,
  projects: [
    ...projeler,
    ...(process.env.ECZAM_WEBKIT === '1' ? projeler.map((p) => ({
      ...p,
      name: p.name + ' WebKit',
      use: { ...p.use, browserName: 'webkit', defaultBrowserType: 'webkit', launchOptions: {} }
    })) : [])
  ]
};
