// Kullanim etiketi: kisa yazimi ("2x1 tok") okunur cumleye cevirir ve kutuya yapistirilacak etiket HTML'i uretir.
// Tarayicida window.KullanimEtiketi, testlerde require ile kullanilir.
(function (kok) {
  function birimBul(ilacAdi) {
    const a = String(ilacAdi || '').toLocaleLowerCase('tr-TR');
    if (/şurup|surup|süspansiyon|suspansiyon|solüsyon|solusyon|şrp/.test(a)) return 'ölçek';
    if (/damla/.test(a)) return 'damla';
    if (/sprey|inhaler|aerosol/.test(a)) return 'puf';
    if (/saşe|sase|efervesan/.test(a)) return 'saşe';
    if (/kapsül|kapsul|kaps\b/.test(a)) return 'kapsül';
    if (/krem|pomad|merhem|jel\b|losyon/.test(a)) return null; // haricen
    if (/fitil/.test(a)) return 'fitil';
    return 'tablet';
  }

  // JS \b Turkce harflerde calismaz; kelime siniri bosluk/noktalama ile aranir
  const K = (kelime) => new RegExp(`(?:^|[\\s,.;:/-])(?:${kelime})(?=$|[\\s,.;:/-])`);
  const ZAMANLAR = [
    [K('sabah'), 'sabah'],
    [K('öğle|ogle|öğlen|oglen'), 'öğle'],
    [K('akşam|aksam'), 'akşam'],
    [K('gece|yatmadan'), 'yatmadan önce']
  ];

  function kullanimMetni(kisa, ilacAdi) {
    const ham = String(kisa || '').trim();
    if (!ham) return '';
    const s = ham.toLocaleLowerCase('tr-TR').replace(',', '.');
    const parcalar = [];
    const m = s.match(/(\d+)\s*[x×*]\s*(1\/2|yarım|yarim|\d+(?:\.\d+)?)\s*(ml|mg|damla|puf|ölçek|olcek|tablet|kapsül|kapsul)?/);
    const birim = (m && m[3] && { olcek: 'ölçek', kapsul: 'kapsül' }[m[3]]) || (m && m[3]) || birimBul(ilacAdi);
    if (m) {
      const miktar = /yar|1\/2/.test(m[2]) ? 'yarım' : String(m[2]).replace('.', ',');
      parcalar.push(birim ? `Günde ${m[1]} kez ${miktar} ${birim}` : `Günde ${m[1]} kez sürünüz`);
    }
    const zamanlar = ZAMANLAR.filter(([d]) => d.test(s)).map(([, a]) => a);
    if (zamanlar.length) parcalar.push(zamanlar.join(' - '));
    if (K('tok').test(s) || /yemekten sonra/.test(s)) parcalar.push('tok karnına');
    else if (K('aç|ac').test(s) || /yemekten önce|yemekten once/.test(s)) parcalar.push('aç karnına');
    const gun = s.match(/(\d+)\s*gün/);
    if (gun) parcalar.push(`${gun[1]} gün kullanınız`);
    if (/haricen|harici/.test(s)) parcalar.push('haricen kullanılır');
    // Taninan bir kalip yoksa yazilan metin aynen kalir
    if (!m) return ham.charAt(0).toLocaleUpperCase('tr-TR') + ham.slice(1);
    return parcalar.join(', ').replace(/^./, (c) => c.toLocaleUpperCase('tr-TR')) + '.';
  }

  // 4 bolmeli doz cizelgesi (SABAH | OGLE | AKSAM | GECE). "2x1 tok", "Günde 2 kez 1 tablet, sabah - akşam"
  // gibi metinden cikarilir. Sayi yoksa (ör. "gerektiğinde") null doner: uydurma doz yazilmaz.
  function dozCizelgesi(metin) {
    const s = String(metin || '').toLocaleLowerCase('tr-TR').replace(/,(\d)/g, '.$1');
    const m = s.match(/(\d+)\s*[x×*]\s*(1\/2|yarım|yarim|\d+(?:\.\d+)?)/) || s.match(/günde\s+(\d+)\s+kez\s+(yarım|yarim|\d+(?:\.\d+)?)/);
    if (!m) return null;
    const kez = Math.min(Number(m[1]) || 0, 12);
    const miktar = /yar|1\/2/.test(m[2]) ? '½' : String(m[2]).replace('.', ',');
    if (!kez) return null;
    const c = { sabah: '', ogle: '', aksam: '', gece: '' };
    const zaman = { sabah: K('sabah').test(s), ogle: K('öğle|ogle|öğlen|oglen').test(s), aksam: K('akşam|aksam').test(s), gece: K('gece|yatmadan').test(s) };
    if (Object.values(zaman).some(Boolean)) {
      for (const k of Object.keys(c)) if (zaman[k]) c[k] = miktar;
    } else {
      const sira = kez === 1 ? ['sabah'] : kez === 2 ? ['sabah', 'aksam'] : kez === 3 ? ['sabah', 'ogle', 'aksam'] : ['sabah', 'ogle', 'aksam', 'gece'];
      for (const k of sira) c[k] = miktar;
    }
    return c;
  }

  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function cizelgeHtml(c) {
    if (!c) return '';
    const bolmeler = [['SABAH', c.sabah], ['ÖĞLE', c.ogle], ['AKŞAM', c.aksam], ['GECE', c.gece]];
    return `<div class="ke-cizelge">${bolmeler
      .map(([ad, v]) => `<div class="ke-bolme${v ? ' dolu' : ''}"><small>${ad}</small><b>${v ? esc(v) : '—'}</b></div>`)
      .join('')}</div>`;
  }

  function etiketHtml({ ilac, kullanim, hasta, tarih, eczane, telefon, cizelge }) {
    return `<div class="kullanim-etiket">
      <div class="ke-ilac">${esc(ilac)}</div>
      <div class="ke-kullanim">${esc(kullanim)}</div>${cizelgeHtml(cizelge)}
      <div class="ke-alt">${hasta ? `<span>${esc(hasta)}</span>` : ''}<span>${esc(tarih)}</span></div>
      <div class="ke-eczane">${esc(eczane)}${telefon ? ' · ' + esc(telefon) : ''}</div>
    </div>`;
  }

  const KullanimEtiketi = { kullanimMetni, birimBul, etiketHtml, dozCizelgesi };
  if (typeof module !== 'undefined' && module.exports) module.exports = KullanimEtiketi;
  else kok.KullanimEtiketi = KullanimEtiketi;
})(typeof window !== 'undefined' ? window : globalThis);

// Satış fişi: satış anında ve geçmiş satışta aynı düzen. Geçmiş satış "KOPYA" diye açılır.
(() => {
  if (typeof document === 'undefined') return;
  const satir = (etiket, deger, renk) => `<div class="cart-total" style="font-size:13px;font-weight:400;padding:0 0 4px;border-top:none${renk ? `;color:var(--${renk})` : ''}">
    <span>${etiket}</span><span>${deger}</span></div>`;

  // satis: POST /api/satislar yanıtı ya da GET /api/satislar/:id
  function govde(satis) {
    const indirim = satis.indirim_tutari > 0 || satis.kampanya_indirimi > 0 || satis.puan_indirimi > 0
      ? [
        satir(WebDil.t('Ara Toplam'), UI.esc(UI.tl(satis.ara_toplam))),
        satis.kampanya_indirimi > 0 ? satir(WebDil.t('Kampanya İndirimi'), `-${UI.esc(UI.tl(satis.kampanya_indirimi))}`, 'success') : '',
        satis.indirim_tutari > 0 ? satir(WebDil.t('İndirim'), `-${UI.esc(UI.tl(satis.indirim_tutari))}`, 'danger') : '',
        satis.puan_indirimi > 0 ? satir(`Puan (${UI.esc(satis.kullanilan_puan)})`, `-${UI.esc(UI.tl(satis.puan_indirimi))}`, 'success') : ''
      ].join('')
      : '';
    return `
      <p style="color:var(--text-muted);font-size:12px">${UI.esc(UI.tarih(satis.tarih))}</p>
      <table>
        <thead><tr><th>${WebDil.t('Ürün')}</th><th class="num">${WebDil.t('Adet')}</th><th class="num">${WebDil.t('Tutar')}</th></tr></thead>
        <tbody>
          ${satis.kalemler.map((k) => `<tr><td>${UI.esc(k.ilac_adi)}${
            k.kampanya_adi ? `<br /><small style="color:var(--success)">${UI.esc(k.kampanya_adi)} (-${UI.esc(UI.tl(k.kalem_indirimi))})</small>` : ''
          }</td><td class="num">${UI.esc(k.adet)}</td><td class="num">${UI.esc(UI.tl(k.birim_fiyat * k.adet))}</td></tr>`).join('')}
        </tbody>
      </table>
      ${indirim}
      <div class="cart-total"><span>${WebDil.t('Toplam')}</span><span>${UI.esc(UI.tl(satis.toplam_tutar))}</span></div>
      ${satis.odemeler && satis.odemeler.length
        ? `<p class="form-ipucu">Ödeme: ${satis.odemeler.map((o) => `${o.odeme_tipi === 'nakit' ? 'Nakit' : 'Kart'} ${UI.esc(UI.tl(o.tutar))}`).join(' + ')}</p>`
        : ''}
      ${satis.sigorta_tutari > 0 ? `<p class="form-ipucu">${WebDil.t('Özel sigorta kurum payı')}: <b>${UI.esc(UI.tl(satis.sigorta_tutari))}</b>${satis.sigorta_provizyon ? ` · ${WebDil.t('Provizyon')} ${UI.esc(satis.sigorta_provizyon)}` : ''}</p>` : ''}
      ${satis.doviz_cinsi ? `<p class="form-ipucu">${WebDil.t('Döviz alındı')}: <b>${UI.esc(satis.doviz_tutari)} ${UI.esc(satis.doviz_cinsi)}</b>${satis.doviz_tl != null ? ` (${UI.esc(UI.tl(satis.doviz_tl))}) · ${WebDil.t('Para üstü')} <b>${UI.esc(UI.tl(satis.doviz_para_ustu))}</b>` : ''}</p>` : ''}
      ${satis.hediye_ceki_tutari > 0 ? `<p class="form-ipucu">${WebDil.t('Hediye çekiyle ödenen')}: <b>${UI.esc(UI.tl(satis.hediye_ceki_tutari))}</b></p>` : ''}
      ${satis.kazanilan_puan > 0 ? `<p class="form-ipucu">${WebDil.t('Kazanılan puan:')} <b>${UI.esc(satis.kazanilan_puan)}</b></p>` : ''}`;
  }

  async function goster(satisId) {
    let satis;
    try {
      satis = await Api.get('/api/satislar/' + Number(satisId));
    } catch (err) {
      UI.toast(err.message, 'error');
      return;
    }
    const modal = UI.openModal(`
      <div id="fis-icerik">
        <h3>${WebDil.t('Satış Fişi')} #${UI.esc(satis.id)}</h3>
        <p style="margin:0"><b>${WebDil.t('KOPYA — mali belge değildir')}</b></p>
        ${satis.iptal_tarihi ? `<p class="fis-iptal">İPTAL · ${UI.esc(UI.tarih(satis.iptal_tarihi))}</p>` : ''}
        ${govde(satis)}
      </div>
      <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${WebDil.t('Kapat')}</button><button type="button" data-action="yazdir">${WebDil.t('Fiş Yazdır')}</button></div>`);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('[data-action="yazdir"]').addEventListener('click', () => window.print());
  }

  window.SatisFisi = { govde, goster };

  // Satış listelerindeki "Fiş" düğmeleri (data-fis-goster)
  document.addEventListener?.('click', (e) => {
    const dugme = e.target.closest?.('[data-fis-goster]');
    if (dugme) UI.tekSefer(dugme, () => goster(dugme.dataset.fisGoster));
  });
})();
