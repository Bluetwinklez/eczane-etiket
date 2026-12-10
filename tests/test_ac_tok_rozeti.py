from unittest.mock import Mock

import pytest
from reportlab.lib.units import mm

from eczane_etiket import label_pdf


@pytest.mark.parametrize(
    ('metin', 'beklenen'),
    [
        ('Aç karnına kullanın.', 'AÇ KARNINA'),
        ('AÇ KARNA alın.', 'AÇ KARNINA'),
        ('Yemekten ÖNCE için.', 'AÇ KARNINA'),
        ('Tok karnına alın.', 'TOK KARNINA'),
        ('TOK KARNA kullanın.', 'TOK KARNINA'),
        ('YEMEKTEN SONRA için.', 'TOK KARNINA'),
        ('YEMEKLE BİRLİKTE alın.', 'TOK KARNINA'),
        ('(aç\t karnına) alın.', 'AÇ KARNINA'),
        ('AC KARNINA alın.', 'AÇ KARNINA'),
        ('Tok karnına alın. Ezmekten kaçının.', 'TOK KARNINA'),
        ('Yemekten sonra alın. Gece almayın.', 'TOK KARNINA'),
        ('Aç karnına kullanmayın.', None),
        ('Aç karnına 1.5 tablet almayın.', None),
        ('Aç karnına kullanılmamalı.', None),
        ('Tok karnına mı?', None),
        ('Yemekten önce ALMAYINIZ.', None),
        ('Yemekle birlikte içmeyin!', None),
        ('Tok karnına değil.', None),
        ('Aç karnına almaktan kaçının.', None),
        ('Yemekten sonra kullanmayınız.', None),
        ('Aç karnına\nalmayın.', None),
        ('Aç karnına değil; tok karnına alın.', None),
        ('Sabah aç karna. Akşam tok karna.', None),
        ('Yemekten önce veya yemekle birlikte.', None),
        ('Saç karnına, stok karnına, tokat, açık.', None),
        ('aç karnınayken', None),
        ('Tok', None),
        ('Günde 2×1', None),
        ('', None),
        (' \t ', None),
    ],
)
def test_ac_tok_rozeti(metin, beklenen):
    assert label_pdf.ac_tok_rozeti(metin) == beklenen


@pytest.mark.parametrize(('talimat', 'rozet'), [
    ('Yemekle birlikte alın.', 'TOK KARNINA'),
    ('Aç karnına kullanmayın.', None),
])
def test_termal_etiket_talimati_ve_rozeti_cizer(talimat, rozet):
    c = Mock()
    c.stringWidth.side_effect = lambda metin, _font, size: len(metin) * size / 2
    entry = label_pdf.LabelEntry(drug_name='Deneme', instructions=talimat)
    label_pdf._draw_single_label(c, 0, 0, 50 * mm, 30 * mm, {}, entry)
    yazilar = {cagri.args[2]: cagri.args[1] for cagri in c.drawString.call_args_list}
    assert label_pdf.tr_upper(talimat) in yazilar
    assert entry.instructions == talimat
    assert 'AÇ KARNINA' not in yazilar
    ayirici_y = c.line.call_args_list[0].args[1]
    assert yazilar['Deneme'] > ayirici_y > yazilar[label_pdf.tr_upper(talimat)]
    if rozet:
        assert rozet in yazilar
        c.setLineWidth.assert_any_call(0.4)
        assert c.rect.call_args_list[0].kwargs == {'fill': 1, 'stroke': 0}
        assert [cagri.args for cagri in c.setFillColorRGB.call_args_list[:2]] == [label_pdf.BLACK, label_pdf.WHITE]
    else:
        assert 'TOK KARNINA' not in yazilar
