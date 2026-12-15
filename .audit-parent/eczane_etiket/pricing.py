"""İlaç Fiyatlandırma, SGK Katılım Payı ve Finansal Hesaplama Motoru.

Türkiye İlaç Fiyat Kararnamesi ve SGK SUT kurallarına göre:
- Perakende Satış Fiyatı (PSF ₺)
- SGK Karşılanan Tutar
- Hasta Katılım Payı (Çalışan %20, Emekli %10, Raporlu %0)
- İlaç Fiyat Farkı
hesaplamalarını otomatik olarak yapar.
"""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Dict, List, Optional

from .metin import tr_fold

_KURUS = Decimal("0.01")
_KDV_RATE = Decimal("0.10")

# Türkiye'de yaygın ilaçların yaklaşık kamu / perakende referans fiyatları (₺)
SAMPLE_DRUG_PRICES: Dict[str, float] = {
    "parol": 72.50,
    "augmentin": 185.00,
    "apranax": 115.00,
    "arveles": 98.00,
    "majezik": 110.00,
    "coraspin": 48.00,
    "nexium": 165.00,
    "pantpas": 140.00,
    "lansor": 135.00,
    "delix": 112.00,
    "beloc": 95.00,
    "norvasc": 125.00,
    "lipitor": 210.00,
    "crestor": 230.00,
    "diaformin": 88.00,
    "glifor": 85.00,
    "ventolin": 92.00,
    "atarax": 68.00,
    "aerius": 130.00,
    "zyrtec": 118.00,
    "calpol": 82.00,
    "dolven": 88.00,
}

DEFAULT_UNIT_PRICE = 95.0


def _to_decimal(value) -> Optional[Decimal]:
    if value is None or isinstance(value, bool):
        return None
    try:
        dec = value if isinstance(value, Decimal) else Decimal(str(value).strip())
    except (InvalidOperation, ValueError, TypeError):
        return None
    if not dec.is_finite():
        return None
    return dec


def _kurus(value: Decimal) -> Decimal:
    return value.quantize(_KURUS, rounding=ROUND_HALF_UP)


def _parse_qty(item: dict) -> int:
    for key in ("quantity", "copies"):
        raw = _to_decimal(item.get(key))
        if raw is not None and raw >= 1:
            return int(raw)
    return 1


def get_drug_retail_price(drug_name: str) -> float:
    """İlaç adına göre yaklaşık perakende satış fiyatını (₺) döner."""
    d_low = tr_fold(drug_name)
    for key, price in SAMPLE_DRUG_PRICES.items():
        if key in d_low:
            return price
    return DEFAULT_UNIT_PRICE


def calculate_prescription_financials(
    items: Optional[List[dict]] = None,
    patient_status: str = "calisan",  # "calisan" (%20), "emekli" (%10), "raporlu" (%0), "ucretli" (%100)
    retail_price: Optional[float] = None,
    sgk_covered_price: Optional[float] = None,
    category: Optional[str] = None,
) -> dict:
    """Reçetedeki veya sepetteki ilaçların finansal dökümünü çıkarır.
    
    Hem toplu ilaç listesi (items) hem de tekil reçete fiyatı (retail_price, sgk_covered_price)
    ile çağrılabilir.
    """
    rate_map = {
        "calisan": Decimal("0.20"),
        "sgk_employee": Decimal("0.20"),
        "emekli": Decimal("0.10"),
        "sgk_retiree": Decimal("0.10"),
        "raporlu": Decimal("0.00"),
        "sgk_chronic": Decimal("0.00"),
        "ucretli": Decimal("1.00"),
        "private": Decimal("1.00"),
    }

    # Tekil fiyat parametreleri ile çağrıldıysa
    if retail_price is not None:
        cat_key = tr_fold(category or patient_status)
        copay_rate = rate_map.get(cat_key, Decimal("0.20"))
        retail_dec = _to_decimal(retail_price)
        if retail_dec is None or retail_dec < 0:
            retail_dec = Decimal("0")
        if sgk_covered_price is None:
            covered_dec = retail_dec
        else:
            covered_raw = _to_decimal(sgk_covered_price)
            if covered_raw is None or covered_raw < 0:
                covered_dec = Decimal("0")
            else:
                covered_dec = min(retail_dec, covered_raw)
        copay_amount = _kurus(covered_dec * copay_rate)
        price_diff = _kurus(max(Decimal("0"), retail_dec - covered_dec))
        total_payable = _kurus(copay_amount + price_diff)
        sgk_payable = _kurus(covered_dec - copay_amount)
        kdv_amount = _kurus(retail_dec * _KDV_RATE)
        return {
            "retail_price": float(retail_dec),
            "sgk_covered_price": float(covered_dec),
            "patient_copay_ratio": float(copay_rate),
            "patient_copay_amount": float(copay_amount),
            "price_difference": float(price_diff),
            "patient_total_payable": float(total_payable),
            "sgk_payable": float(sgk_payable),
            "kdv_amount": float(kdv_amount),
            "patient_status": category or patient_status,
        }

    items = items or []
    total_retail = Decimal("0")
    item_breakdown = []
    copay_rate = rate_map.get(tr_fold(patient_status), Decimal("0.20"))

    for item in items:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or item.get("drug_name") or "İlaç").strip() or "İlaç"
        qty = _parse_qty(item)
        parsed_price = _to_decimal(item.get("price"))
        if parsed_price is None or parsed_price <= 0:
            unit_price_dec = Decimal(str(get_drug_retail_price(name)))
        else:
            unit_price_dec = parsed_price
        line_total_dec = _kurus(unit_price_dec * qty)
        total_retail += line_total_dec

        patient_share = _kurus(line_total_dec * copay_rate)
        sgk_share = _kurus(line_total_dec - patient_share)

        item_breakdown.append({
            "name": name,
            "quantity": qty,
            "unit_price": float(unit_price_dec),
            "line_total": float(line_total_dec),
            "patient_share": float(patient_share),
            "sgk_share": float(sgk_share),
        })

    patient_total = _kurus(total_retail * copay_rate)
    sgk_total = _kurus(total_retail - patient_total)
    kdv_amount = _kurus(total_retail * _KDV_RATE)  # %10 İlaç KDV'si

    return {
        "total_retail": float(_kurus(total_retail)),
        "patient_total": float(patient_total),
        "sgk_total": float(sgk_total),
        "kdv_amount": float(kdv_amount),
        "patient_status": patient_status,
        "copay_percentage": int(copay_rate * 100),
        "items": item_breakdown,
    }
