"""Add the newly georeferenced Sanborn pages to the app's map files.

    python scripts/merge_remaining_sheets.py          (run fit_remaining_sheets.py first)

Edits public/maps/1891.json and public/maps/later.json in place:
  * adds every page in research/georeferencing/remaining_sheets/ except those in SKIP;
  * replaces mapsnap's annotation for pages marked "replaces" in remaining_sheets_gcps.json
    (1891 1R, 3L and 28R) and for 1891 8R (corrected_sheet_chronoscope.json, Nov 15);
  * updates the page-level metadata (placed / unplaced counts and lists).
Formatting is kept identical to the original files (2-space JSON), so a git diff shows only
the sheets that changed. Run it once: running it again replaces the same items, it does not duplicate them.
"""
import json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GEO = ROOT / "research" / "georeferencing"
FILES = {"1891": ROOT / "public/maps/1891.json", "1951": ROOT / "public/maps/later.json"}

# Pages fitted but not added to the app, with the reason (kept in research/ for later work).
SKIP = {
    "1951-0009": "Its one control point (north end of Castle Point Ter) disagrees by ~70 m with sheet 10, "
                 "whose Hudson St line matches the real street within 1 m. Needs a better control point.",
}

def page_key(source_id):
    m = re.search(r"_(1891|1951)-(\d{4}[A-Za-z]?)$", source_id)
    return f"{m.group(1)}-{m.group(2)}"

def main():
    spec = json.loads((GEO / "remaining_sheets_gcps.json").read_text())
    new = {}
    for f in sorted((GEO / "remaining_sheets").glob("*.json")):
        page = f.stem
        if page in SKIP:
            continue
        ann = json.loads(f.read_text())
        if spec.get(page, {}).get("panel"):
            ann["label"] += f" [{spec[page]['panel']}]"
            ann["id"] += f"-panel{spec[page]['panel']}"
            ann["target"]["id"] += f"-panel{spec[page]['panel']}"
        new[page] = (ann, "replaces" in spec.get(page, {}))
    # corrected 1891 sheet 8R from the Nov 15 research
    c8 = json.loads((GEO / "corrected_sheet_chronoscope.json").read_text())
    c8["id"] = c8["target"]["source"]["id"] + "/georef-local"
    c8["target"]["id"] = c8["target"]["source"]["id"] + "/selector-local"
    c8["label"] = "Hudson Co., New-Jersey | 1891 | sanborn05511_007 p8R"
    c8["metadata"] = [{"label": "confidence", "value": "0.93"},
                      {"label": "confidence_model", "value": "manual-gcps-check-points"},
                      {"label": "placement", "value": "6 street-centre intersections matched to OpenStreetMap; affine"},
                      {"label": "error_m", "value": "1.4"}]
    new["1891-0008R"] = (c8, True)

    for year, path in FILES.items():
        page_doc = json.loads(path.read_text(encoding="utf-8"))
        items = page_doc["items"]
        mine = {p: a for p, (a, rep) in new.items() if p.startswith(year)}
        replace = {p for p, (a, rep) in new.items() if p.startswith(year) and rep}
        kept, removed = [], []
        for it in items:
            key = page_key(it["target"]["source"]["id"])
            is_mine = it.get("id", "").endswith(("/georef-local", "-panel1"))
            if key in replace or (key in mine and is_mine and it["id"] == mine[key]["id"]):
                removed.append(key)
                continue
            kept.append(it)
        kept.extend(mine[p] for p in sorted(mine))
        kept.sort(key=lambda it: (int(re.search(r"-(\d{4})", it["target"]["source"]["id"]).group(1)),
                                  it["target"]["source"]["id"], it.get("label", "")))
        page_doc["items"] = kept

        md = {m["label"]: m for m in page_doc["metadata"]}
        before = {page_key(it["target"]["source"]["id"]) for it in items}
        after = {page_key(it["target"]["source"]["id"]) for it in kept}
        def listed_key(entry):                            # "p21R (tier 3, ...)" -> "1891-0021R"; "p53__1" -> "1951-0053"
            code = entry.split()[0][1:].split("_")[0]
            num, suffix = re.match(r"(\d+)(\D*)", code).groups()
            return f"{year}-{int(num):04d}{suffix}"
        if "unplaced pages" in md:
            entries = [e for e in md["unplaced pages"]["value"].split("; ") if e.strip()]
            md["unplaced pages"]["value"] = "; ".join(e for e in entries if listed_key(e) not in after)
        if "placed" in md and "unplaced" in md:            # count from the items (the old counts were stale)
            md["placed"]["value"] = str(len(after))
            md["unplaced"]["value"] = str(int(md["pages"]["value"]) - len(after))
        note = {"label": "manual additions",
                "value": "2026-11-28, What Was Here research (scripts/fit_remaining_sheets.py): "
                         + ", ".join(sorted(p.split("-")[1] for p in mine))
                         + ". Replaced mapsnap fits: " + (", ".join(sorted(p.split("-")[1] for p in replace)) or "none") + "."}
        page_doc["metadata"] = [m for m in page_doc["metadata"] if m["label"] != "manual additions"] + [note]
        path.write_text(json.dumps(page_doc, indent=2) + "\n", encoding="utf-8")
        print(f"{path.relative_to(ROOT)}: {len(items)} -> {len(kept)} sheets; added {len(mine) - len(replace)}, replaced {len(replace)}")
    for p, why in SKIP.items():
        print(f"not added: {p} - {why}")

if __name__ == "__main__":
    main()
