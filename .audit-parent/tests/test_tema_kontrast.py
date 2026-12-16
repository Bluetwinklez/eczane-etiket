import re

import pytest

from eczane_etiket import theme


@pytest.mark.parametrize("anahtar", theme.THEMES)
def test_tema_paletinin_kontrasti(anahtar):
    palet = theme.THEMES[anahtar]
    ciftler = [
        (palet[yazi], palet[zemin])
        for yazi in ("text_primary", "text_muted")
        for zemin in ("bg_app", "bg_card")
    ]
    ciftler.extend(theme.BUTTON_COLORS[anahtar].values())
    if anahtar == "dark":
        ciftler.append((palet.get("primary_fg", palet["primary"]), palet["bg_card"]))
    for yazi, zemin in ciftler:
        assert re.fullmatch(r"#[0-9a-fA-F]{6}", yazi)
        assert re.fullmatch(r"#[0-9a-fA-F]{6}", zemin)
        assert theme.contrast_ratio(yazi, zemin) >= 4.5, (anahtar, yazi, zemin)
