// Sunucunun yapay zekâ istemcisi (fatura okuma, ürün rehberi). Anahtar değişince yeniden kurulur.
const { anahtarBilgisi } = require('./asistanAnahtar');

let istemci = null;
let istemciIzi;

function varsayilanIstemci() {
  const { anahtar, saglayici } = anahtarBilgisi();
  const iz = `${saglayici}:${anahtar}`;
  if (!istemci || istemciIzi !== iz) {
    const Sdk = saglayici === 'openai' ? require('openai') : require('@anthropic-ai/sdk');
    istemci = new Sdk(anahtar ? { apiKey: anahtar } : {});
    istemciIzi = iz;
  }
  return istemci;
}

module.exports = { varsayilanIstemci };
