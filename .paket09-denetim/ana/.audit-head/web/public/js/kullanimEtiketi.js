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
