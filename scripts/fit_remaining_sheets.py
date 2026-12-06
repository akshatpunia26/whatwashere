"""Georeference the Sanborn pages that mapsnap left unplaced or placed badly.

    python scripts/fit_remaining_sheets.py            (needs numpy, pandas)

Input : research/georeferencing/remaining_sheets_gcps.json
        one entry per page: image size, mask polygon (map area to keep) and control points
        [name, pixel x, pixel y, lon, lat]. Pixels are on the 1420-1430 x 2038 px images the
        app already uses (cdn.chronoscope.io); lon/lat are OpenStreetMap street-centreline
        intersections.
Output: research/georeferencing/remaining_sheets/<page>.json  one Georeference Annotation per page
        research/georeferencing/remaining_sheets_report.csv   accuracy per page

Accuracy is reported as a leave-one-out error: each control point is predicted from a fit
that leaves that point out, so the number shows how far off a random spot on the sheet is
likely to be, not just how well the fit matches its own points.
"""
import json, math
from pathlib import Path
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
GEO = ROOT / "research" / "georeferencing"
OUT = GEO / "remaining_sheets"

LAT0, LON0 = 40.745, -74.03
KX, KY = math.cos(math.radians(LAT0)) * 111320, 110540
to_m = lambda lon, lat: np.array([(lon - LON0) * KX, (lat - LAT0) * KY])

ATLAS = {"1891": ("g3814hm_g05511189107", "sanborn05511_007"),
         "1951": ("g3814hm_g05511195107", "sanborn05511_034")}

def source_id(page):
    year = page[:4]
    return (f"https://cdn.chronoscope.io/mapsnap/service:gmd:gmd381m:g3814m:g3814hm:"
            f"{ATLAS[year][0]}:05511_07_{page.split(':')[0]}")

# Later (1906-1951) atlas at 50 ft to the inch: median scale and rotation of the 31 sheets that
# mapsnap placed with confidence >= 0.97 (IQR 0.2049-0.2073 m/px and -13.21..-12.82 degrees).
LATER_SCALE, LATER_ROTATION = 0.2060, -13.06

def fit(px, gm, model, fixed=None):
    """Least-squares fit pixel -> metres. Returns a predict function and scale (m/px)."""
    x, y = px[:, 0], -px[:, 1]                      # flip y: image y points down
    if model == "fixed":                            # scale and rotation held at the atlas values;
        sc, rot = fixed                             # only the position is fitted (needs 1+ point)
        a, b = sc * math.cos(math.radians(rot)), sc * math.sin(math.radians(rot))
        c, d = (gm - np.column_stack([a * x - b * y, b * x + a * y])).mean(0)
        f = lambda p: np.column_stack([a * p[:, 0] + b * p[:, 1] + c, b * p[:, 0] - a * p[:, 1] + d])
        return f, sc, rot
    if model == "helmert":                          # X = a x - b y + c ; Y = b x + a y + d
        A = np.zeros((2 * len(x), 4)); rhs = gm.reshape(-1)
        A[0::2] = np.column_stack([x, -y, np.ones_like(x), np.zeros_like(x)])
        A[1::2] = np.column_stack([y, x, np.zeros_like(x), np.ones_like(x)])
        a, b, c, d = np.linalg.lstsq(A, rhs, rcond=None)[0]
        f = lambda p: np.column_stack([a * p[:, 0] + b * p[:, 1] + c, b * p[:, 0] - a * p[:, 1] + d])
        return f, math.hypot(a, b), math.degrees(math.atan2(b, a))
    A = np.column_stack([px, np.ones(len(px))])     # affine
    coef = np.linalg.lstsq(A, gm, rcond=None)[0]
    f = lambda p: np.column_stack([p, np.ones(len(p))]) @ coef
    return f, math.sqrt(abs(np.linalg.det(coef[:2]))), math.degrees(math.atan2(coef[0, 1], coef[0, 0]))

def spread_ok(px):
    """True when the control points cover the sheet in both directions (affine is safe)."""
    s = np.linalg.svd(px - px.mean(0), compute_uv=False)
    return len(px) >= 5 and s[1] / s[0] > 0.35

def annotation(page, e, model, stats, f=None):
    w, h = e["size"]
    if model == "fixed":
        # Allmaps needs 2+ points for a helmert fit, so write the fitted placement as the four mask
        # corners; the street crossings actually measured are listed in the metadata.
        corners = np.array(e["mask"][:4], float)
        g = f(corners)
        feats = [[f"mask corner {i+1} (fitted)", float(x), float(y), round(gx / KX + LON0, 7), round(gy / KY + LAT0, 7)]
                 for i, ((x, y), (gx, gy)) in enumerate(zip(corners, g))]
    else:
        feats = e["points"]
    poly = " ".join(f"{x},{y}" for x, y in e["mask"])
    atlas_year, pg = page[:4], page.split("-")[1]
    label_pg = "p" + pg.lstrip("0") if atlas_year == "1891" else "p" + pg.lstrip("0")
    return {
        "id": source_id(page) + "/georef-local",
        "type": "Annotation",
        "@context": ["http://iiif.io/api/extension/georef/1/context.json",
                     "http://iiif.io/api/presentation/3/context.json"],
        "label": f"Hudson Co., New-Jersey | {atlas_year} | {ATLAS[atlas_year][1]} {label_pg}",
        "metadata": [
            {"label": "confidence", "value": f"{stats['confidence']:.2f}"},
            {"label": "confidence_model", "value": "manual-gcps-leave-one-out"},
            {"label": "placement", "value": (f"chained to {e['chain']['from']} (no streets on this sheet); offset measured on a shared feature"
                                             if "chain" in e else
                                             f"{len(e['points'])} street-centre intersections matched to OpenStreetMap; {model}")},
            {"label": "error_m", "value": f"{stats['loo_rms_m']:.1f}"},
        ] + ([{"label": "measured_crossings", "value": "; ".join(p[0] for p in e["points"])},
              {"label": "fixed_scale_rotation", "value": f"{stats['scale']:.4f} m/px, {stats['rot']:.2f} deg (atlas median)"}]
             if model == "fixed" else []) + [
        ] + ([{"label": "note", "value": e["note"]}] if e.get("note") else []),
        "motivation": "georeferencing",
        "target": {
            "id": source_id(page) + "/selector-local",
            "type": "SpecificResource",
            "source": {"id": source_id(page), "type": "ImageService3", "width": w, "height": h},
            "selector": {"type": "SvgSelector", "value": f'<svg><polygon points="{poly}" /></svg>'},
        },
        "body": {
            "type": "FeatureCollection",
            "transformation": {"type": "helmert"} if model in ("helmert", "fixed") else {"type": "polynomial", "options": {"order": 1}},
            "features": [{"type": "Feature",
                          "properties": {"resourceCoords": [p[1], p[2]], "name": p[0]},
                          "geometry": {"type": "Point", "coordinates": [p[3], p[4]]}}
                         for p in feats],
        },
    }

def chained_points(e, fits):
    """Pier sheets with no streets: reuse the neighbour's fit, shifted by the offset measured
    on a feature both sheets show (same atlas, so same scale and rotation)."""
    ch = e["chain"]
    f_nb, _ = fits[ch["from"]]
    pts = []
    for (x, y), name in zip(e["mask"], ["mask corner 1", "mask corner 2", "mask corner 3", "mask corner 4"]):
        g = f_nb(np.array([[x + ch["dx"], y + ch["dy"]]], float))[0]
        lon, lat = g[0] / KX + LON0, g[1] / KY + LAT0
        pts.append([f"{name} (via {ch['from']})", x, y, round(lon, 7), round(lat, 7)])
    return pts

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    spec = json.loads((GEO / "remaining_sheets_gcps.json").read_text())
    rows, fits = [], {}
    def depth(k):                                                    # neighbours first
        return 0 if "chain" not in spec[k] else 1 + depth(spec[k]["chain"]["from"])
    order = sorted(spec, key=depth)
    for page in order:
        e = spec[page]
        if "chain" in e:
            e["points"] = chained_points(e, fits)
        pts = e["points"]
        px = np.array([[p[1], p[2]] for p in pts], float)
        gm = np.array([to_m(p[3], p[4]) for p in pts])
        model = e.get("model") or ("affine" if spread_ok(px) else "helmert")
        fixed = (e.get("scale", LATER_SCALE), e.get("rotation", LATER_ROTATION)) if model == "fixed" else None
        f, scale, rot = fit(px, gm, model, fixed)
        fits[page] = (f, model)
        resid = np.hypot(*(f(px) - gm).T)
        loo = []
        need = {"helmert": 3, "affine": 4, "fixed": 2}[model]
        if len(pts) >= need and "chain" not in e:
            for i in range(len(pts)):
                keep = np.arange(len(pts)) != i
                fi, *_ = fit(px[keep], gm[keep], model, fixed)
                loo.append(float(np.hypot(*(fi(px[i:i+1]) - gm[i]).ravel())))
        loo_rms = math.sqrt(np.mean(np.square(loo))) if loo else float("nan")
        worst = max(range(len(loo)), key=lambda i: loo[i]) if loo else None
        conf = max(0.05, min(0.99, 1 - (loo_rms if loo else 15) / 20))
        if "chain" in e:
            conf = min(conf, 0.2)
        stats = {"loo_rms_m": loo_rms if loo else float("nan"), "confidence": conf, "scale": scale, "rot": rot}
        (OUT / f"{page.replace(':', '_')}.json").write_text(json.dumps(annotation(page, e, model, stats, f), indent=2))
        method = (f"chained from {e['chain']['from']} (shared features)" if "chain" in e else
                  "street crossings + atlas scale/rotation" if model == "fixed" else "street crossings")
        rows.append({"page": page, "method": method, "model": model,
                     "street_crossings": 0 if "chain" in e else len(pts),
                     "scale_m_per_px": round(scale, 4), "rotation_deg": round(rot, 1),
                     "fit_rms_m": round(float(np.sqrt(np.mean(resid ** 2))), 2),
                     "loo_rms_m": round(loo_rms, 2) if loo else None,
                     "worst_point": pts[worst][0] if worst is not None else "",
                     "worst_loo_m": round(loo[worst], 2) if worst is not None else None,
                     "confidence": round(conf, 2), "note": e.get("note", "")})
    df = pd.DataFrame(rows)
    df.to_csv(GEO / "remaining_sheets_report.csv", index=False)
    with pd.option_context("display.width", 200, "display.max_colwidth", 38):
        print(df.drop(columns=["note"]).to_string(index=False))

if __name__ == "__main__":
    main()
