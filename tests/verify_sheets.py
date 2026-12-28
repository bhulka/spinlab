"""Validate structure, referential integrity, and formula compatibility of generated SpinLab v2 workbooks."""
from pathlib import Path
import re
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parent.parent
EXPECTED_SHEETS = [
    "Instrukce_Gemini", "Profil", "Cíle", "Katalog", "Plány", "Příprava",
    "Tréninky", "Hodnocení", "Problémy", "Statistiky",
    "Volná_ID", "Nové_záznamy", "Archiv_zápisů", "_ID_Výpočet",
]


def verify_workbook(path: Path, expect_pilot: bool):
    wb = load_workbook(path, data_only=False)
    assert wb.sheetnames == EXPECTED_SHEETS, f"Sheets mismatch in {path.name}: {wb.sheetnames}"

    # Verify hidden calc sheet
    assert wb["_ID_Výpočet"].sheet_state == "hidden"

    # Verify no Excel-365-only _xlfn or Google-only formulas
    for ws in wb.worksheets:
        for row in ws.iter_rows(values_only=True):
            for val in row:
                if isinstance(val, str) and val.startswith("="):
                    assert "_xlfn." not in val, f"Unsupported _xlfn formula in {ws.title}: {val}"
                    assert "ARRAYFORMULA" not in val, f"Google-only ARRAYFORMULA in {ws.title}: {val}"
                    assert "REGEXEXTRACT" not in val, f"Google-only REGEXEXTRACT in {ws.title}: {val}"

    # Verify Volná_ID formulas
    ws_id = wb["Volná_ID"]
    assert ws_id["D2"].value == '="P"&TEXT($C2+1,"0000")'
    assert ws_id["D3"].value == '="TR"&TEXT($C3+1,"0000")'
    assert ws_id["D4"].value == '="H"&TEXT($C4+1,"0000")'
    assert ws_id["D5"].value == '="PR"&TEXT($C5+1,"0000")'

    # Verify catalog & plans consistency
    katalog_codes = {r[0] for r in wb["Katalog"].iter_rows(min_row=2, values_only=True) if r[0]}
    assert len(katalog_codes) == 27
    block_ids = {r[0] for r in wb["Plány"].iter_rows(min_row=2, values_only=True) if r[0]}
    assert len(block_ids) == 41

    # Verify pilot vs clean history
    tr_ids = [r[0] for r in wb["Tréninky"].iter_rows(min_row=2, values_only=True) if r[0]]
    hod_rows = [r for r in wb["Hodnocení"].iter_rows(min_row=2, values_only=True) if r[0]]
    pr_rows = [r for r in wb["Problémy"].iter_rows(min_row=2, values_only=True) if r[0]]
    prep_rows = [r for r in wb["Příprava"].iter_rows(min_row=2, values_only=True) if r[0]]

    if expect_pilot:
        assert tr_ids == ["TR0001", "TR0002", "TR0003", "TR0004", "TR0005", "TR0006"]
        assert len(hod_rows) == 11
        assert len(pr_rows) == 2
        assert len(prep_rows) == 1
        # Check referential integrity of ratings & problems
        for h in hod_rows:
            assert re.match(r"^H\d{4}$", h[0])
            assert h[1] in tr_ids, f"Rating {h[0]} references missing training {h[1]}"
            assert h[3] in katalog_codes, f"Rating {h[0]} references unknown topic {h[3]}"
            assert isinstance(h[4], str) and h[4].startswith("=IF("), f"Rating {h[0]} missing VLOOKUP formula"
        for pr in pr_rows:
            assert re.match(r"^PR\d{4}$", pr[0])
            assert pr[1] in tr_ids
            assert pr[3] in katalog_codes
            for blk in [b.strip() for b in pr[9].split(",") if b.strip()]:
                assert blk in block_ids, f"Problem {pr[0]} references unknown drill {blk}"
    else:
        assert tr_ids == []
        assert hod_rows == []
        assert pr_rows == []
        assert prep_rows == []

    # Verify Nové_záznamy has exact 19 headers A..S and is clean/empty
    new_headers = [c.value for c in wb["Nové_záznamy"][1]]
    assert len(new_headers) == 19
    assert new_headers[0] == "Akce" and new_headers[1] == "Typ" and new_headers[18] == "Stav_zpracování"
    assert wb["Nové_záznamy"].max_row == 1

    print(f"OK: {path.name} passed all checks (pilot={expect_pilot})")


def main():
    verify_workbook(ROOT / "sheets" / "SpinLab_v2_Pilot.xlsx", expect_pilot=True)
    verify_workbook(ROOT / "sheets" / "SpinLab_v2_Ostry.xlsx", expect_pilot=False)


if __name__ == "__main__":
    main()
