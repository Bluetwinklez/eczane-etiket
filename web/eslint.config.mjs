import js from '@eslint/js';
import globals from 'globals';

const sharedScripts = {
  'api.js': 'Api',
  'app.js': ['CURRENT_USER', 'rotayiRenderEt'],
  'ui.js': 'UI',
  'web-dil.js': 'WebDil',
  'sayiAlani.js': 'SayiAlani',
  'ikonlar.js': 'Ikon',
  'views/anasayfa.js': 'AnaSayfaView',
  'sistemAraclari.js': ['SistemAraclari', 'SurumNotlari', 'Guncelleme'],
  'bildirimMerkezi.js': 'BildirimMerkezi',
  'telefonEslesme.js': 'TelefonEslesme'
};

export default [
  { ignores: ['public/mobil/vendor/**'] },
  js.configs.recommended,
  {
    files: ['server/**/*.js', 'scripts/**/*.js', 'tests/**/*.js', 'e2e/**/*.js', 'e2e/**/*.cjs', 'playwright.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node }
  },
  {
    files: ['public/js/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        ...globals.browser,
        Views: 'readonly',
        CommandPalette: 'readonly',
        Barkod: 'readonly',
        EczamSecim: 'readonly',
        EczamWA: 'readonly',
        Hesap: 'readonly',
        EczamEArsiv: 'readonly',
        ZXing: 'readonly'
      }
    }
  },
  ...Object.entries(sharedScripts).map(([file, names]) => ({
    files: ['public/js/**/*.js'],
    ignores: [`public/js/${file}`],
    languageOptions: { globals: Object.fromEntries([names].flat().map((name) => [name, 'readonly'])) }
  })),
  {
    files: ['public/mobil/**/*.js'],
    ignores: ['public/mobil/sw.js', 'public/mobil/raf-sayim-worker.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, EczamDil: 'readonly', ZXing: 'readonly' }
    }
  },
  {
    files: ['public/js/{barkod,hesap,kullanimEtiketi,whatsapp}.js', 'public/mobil/mobil-dil.js'],
    languageOptions: { globals: { module: 'readonly' } }
  },
  {
    files: ['public/mobil/raf-sayim-worker.js'],
    languageOptions: { sourceType: 'script', globals: globals.worker }
  },
  {
    files: ['public/mobil/sw.js'],
    languageOptions: { sourceType: 'script', globals: globals.serviceworker }
  }
];
