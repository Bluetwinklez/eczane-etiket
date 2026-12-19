// İstemci verilmeden yapılan okuma, gerçek istemciyi kurabilmeli (ağa çıkılmaz)
const test = require('node:test');
const assert = require('node:assert');

process.env.ECZANEM_DB_PATH = ':memory:';
process.env.ANTHROPIC_API_KEY = 'sk-ant-sentetik-anahtar-deneme-000000';

test('fatura okuma, istemci verilmeden sağlayıcı istemcisini kurup çağırır', async () => {
  const Anthropic = require('@anthropic-ai/sdk');
  const { yapayZekaIleOku } = require('../server/faturaOku');
  const { varsayilanIstemci } = require('../server/yzIstemci');
  const istemci = varsayilanIstemci();
  assert.ok(istemci instanceof (Anthropic.default || Anthropic));
  let cagrildi = false;
  istemci.beta.messages.create = async () => {
    cagrildi = true;
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ tedarikci_ad: 'Sentetik Depo', kalemler: [] }) }] };
  };
  await yapayZekaIleOku({ gorseller: [{ maskeli: true, tur: 'image/jpeg', veri: Buffer.from('sentetik') }] });
  assert.ok(cagrildi);
});

test('yanıt şeması sağlayıcının birleşik tür sınırını (16) aşmaz', async () => {
  const { yapayZekaIleOku } = require('../server/faturaOku');
  let sema;
  await yapayZekaIleOku({
    gorseller: [{ maskeli: true, tur: 'image/jpeg', veri: Buffer.from('sentetik') }],
    client: { beta: { messages: { create: async (istek) => {
      sema = istek.output_config.format.schema;
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"kalemler":[]}' }] };
    } } } }
  });
  assert.ok((JSON.stringify(sema).match(/"anyOf"/g) || []).length <= 16);
});
