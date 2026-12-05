"""Fit and validate the corrected georeference for 1891 Sanborn Sheet 8 (right page).

Run:  python scripts/fit_georeference.py      (needs numpy, pandas, shapely)
Writes research/georeferencing/corrected_sheet.json (Library of Congress IIIF target),
       research/georeferencing/corrected_sheet_chronoscope.json (same image service the
       prototype's maps/1891.json already uses) and research/georeferencing/gcp_validation.csv.

Pixel coordinates were read on the 1421 x 2038 px copy of the sheet
(cdn.chronoscope.io, same image the prototype uses) at street-centre intersections.
Ground coordinates are OpenStreetMap street-centreline intersection nodes
(api.openstreetmap.org, downloaded 15 Nov 2026).
"""
import json, math
from pathlib import Path
import numpy as np
import pandas as pd
from shapely.geometry import Point, Polygon
from shapely.affinity import affine_transform

ROOT = Path(__file__).resolve().parents[1] / "research" / "georeferencing"
ROOT.mkdir(parents=True, exist_ok=True)

LAT0, LON0 = 40.745, -74.03                      # local projection origin
KX = math.cos(math.radians(LAT0)) * 111320       # metres per degree lon
KY = 110540                                      # metres per degree lat
to_m = lambda lon, lat: np.array([(lon - LON0) * KX, (lat - LAT0) * KY])

# name, (x, y) on the 1421x2038 image, (lon, lat) from OSM, role
POINTS = [
    ("Garden St & 4th St",            (478, 150),  (-74.031494, 40.741585), "GCP"),
    ("Garden St & 5th St",            (1010, 149), (-74.031190, 40.742520), "GCP"),
    ("Washington St & 4th St",        (478, 893),  (-74.029739, 40.741277), "GCP"),
    ("Washington St & 5th St",        (1012, 892), (-74.029456, 40.742199), "GCP"),
    ("River St & 4th St",             (478, 1768), (-74.027644, 40.740906), "GCP"),
    ("River St (River Ter) & 5th St", (1012, 1767),(-74.027378, 40.741852), "GCP"),
    ("Bloomfield St & 4th St",        (478, 545),  (-74.030549, 40.741415), "check"),
    ("Bloomfield St & 5th St",        (1012, 544), (-74.030264, 40.742346), "check"),
    ("Hudson St & 4th St",            (478, 1357), (-74.028656, 40.741084), "check"),
    ("Hudson St & 5th St",            (1012, 1355),(-74.028362, 40.742010), "check"),
]
# current mapsnap fit for this page (from the prototype's maps/1891.json): 2 GCPs, helmert
OLD_GCPS = [((481, 1765), (-74.027644, 40.740906)), ((1017, 1765), (-74.027378, 40.741852))]

# image sizes: prototype copy vs Library of Congress master
SMALL = (1421, 2038)
LOC = (5683, 8149)
FX, FY = LOC[0] / SMALL[0], LOC[1] / SMALL[1]
MASK_SMALL = [(5, 105), (1050, 105), (1050, 1820), (5, 1820)]   # map area kept

def fit_affine(pts):
    """Least-squares affine fit, pixel -> local metres.

    Returns the 6 numbers Shapely's affine_transform expects, [a, b, d, e, xoff, yoff]:
        X = a*x + b*y + xoff
        Y = d*x + e*y + yoff
    """
    A = np.array([[x, y, 1.0] for _, (x, y), _, _ in pts])
    G = np.array([to_m(*ll) for _, _, ll, _ in pts])
    coef, *_ = np.linalg.lstsq(A, G, rcond=None)      # coef has shape (3, 2)
    return [coef[0, 0], coef[1, 0], coef[0, 1], coef[1, 1], coef[2, 0], coef[2, 1]]

def apply(matrix, pixel):
    """Move one pixel position onto the ground with a Shapely affine matrix."""
    return affine_transform(Point(pixel), matrix)

def fit_helmert(g):
    (p1, l1), (p2, l2) = g
    m1, m2 = to_m(*l1), to_m(*l2)
    a = complex(p2[0] - p1[0], -(p2[1] - p1[1]))   # flip y: image y points down
    s = complex(*(m2 - m1)) / a
    def f(p):
        z = complex(p[0] - p1[0], -(p[1] - p1[1])) * s
        return Point(m1[0] + z.real, m1[1] + z.imag)
    return f

gcps = [p for p in POINTS if p[3] == "GCP"]
new_matrix, old_f = fit_affine(gcps), fit_helmert(OLD_GCPS)

# one row per point; Shapely's Point.distance gives the error in metres
df = pd.DataFrame(POINTS, columns=["point", "pixel", "lonlat", "role"])
df["img_x_1421"] = df["pixel"].str[0]
df["img_y_2038"] = df["pixel"].str[1]
df["img_x_loc"] = (df["img_x_1421"] * FX).round(1)
df["img_y_loc"] = (df["img_y_2038"] * FY).round(1)
df["lon"] = df["lonlat"].str[0]
df["lat"] = df["lonlat"].str[1]
truth = [Point(*to_m(lon, lat)) for lon, lat in df["lonlat"]]
df["error_before_m"] = [round(old_f(p).distance(t), 2) for p, t in zip(df["pixel"], truth)]
df["error_after_m"] = [round(apply(new_matrix, p).distance(t), 2) for p, t in zip(df["pixel"], truth)]
df = df[["point", "role", "img_x_1421", "img_y_2038", "img_x_loc", "img_y_loc",
         "lon", "lat", "error_before_m", "error_after_m"]]
df.to_csv(ROOT / "gcp_validation.csv", index=False)

rms = lambda s: round(float(np.sqrt((s ** 2).mean())), 2)
summary = {
    "before_rms_all_m": rms(df["error_before_m"]),
    "before_max_m": float(df["error_before_m"].max()),
    "after_rms_gcp_m": rms(df.loc[df.role == "GCP", "error_after_m"]),
    "after_rms_check_m": rms(df.loc[df.role == "check", "error_after_m"]),
    "after_max_m": float(df["error_after_m"].max()),
}

# the kept map area, as a Shapely polygon on the page and on the ground
mask_px = Polygon(MASK_SMALL)
footprint = affine_transform(mask_px, new_matrix)
summary["footprint_area_ha"] = round(footprint.area / 1e4, 2)
summary["footprint_is_valid"] = footprint.is_valid

def annotation(service_id, service_type, size, scale):
    sx, sy = scale
    pts = " ".join(f"{round(x*sx)},{round(y*sy)}" for x, y in MASK_SMALL)
    return {
        "type": "Annotation",
        "@context": ["http://iiif.io/api/extension/georef/1/context.json",
                     "http://iiif.io/api/presentation/3/context.json"],
        "label": "Hudson Co., New-Jersey | 1891 | sanborn05511_007 sheet 8 (right page) | manual correction",
        "metadata": [
            {"label": "atlas", "value": "Sanborn-Perris Map Co., Hudson County vol. 7 (Hoboken), 1891"},
            {"label": "loc_item", "value": "https://www.loc.gov/item/sanborn05511_007/"},
            {"label": "loc_image", "value": "https://www.loc.gov/resource/g3814hm.g3814hm_g05511189107/?sp=18"},
            {"label": "gcps", "value": "6 street-centre intersections (Garden, Washington, River x 4th, 5th)"},
            {"label": "ground_truth", "value": "OpenStreetMap street-centreline nodes (ODbL)"},
            {"label": "rms_gcp_m", "value": str(summary["after_rms_gcp_m"])},
            {"label": "rms_check_m", "value": str(summary["after_rms_check_m"])},
            {"label": "replaces", "value": "mapsnap corpus-v2.2 fit p8R (2 GCPs on River St, helmert, confidence 0.69)"},
        ],
        "created": "2026-11-15T00:00:00Z",
        "motivation": "georeferencing",
        "target": {
            "type": "SpecificResource",
            "source": {"id": service_id, "type": service_type, "width": size[0], "height": size[1]},
            "selector": {"type": "SvgSelector",
                         "value": f'<svg width="{size[0]}" height="{size[1]}"><polygon points="{pts}" /></svg>'},
        },
        "body": {
            "type": "FeatureCollection",
            "transformation": {"type": "polynomial", "options": {"order": 1}},
            "features": [
                {"type": "Feature",
                 "properties": {"resourceCoords": [round(p[0] * sx, 1), round(p[1] * sy, 1)],
                                "name": name},
                 "geometry": {"type": "Point", "coordinates": [ll[0], ll[1]]}}
                for name, p, ll, _ in gcps],
        },
    }

loc_id = "https://tile.loc.gov/image-services/iiif/service:gmd:gmd381m:g3814m:g3814hm:g3814hm_g05511189107:05511_07_1891-0008R"
chr_id = "https://cdn.chronoscope.io/mapsnap/service:gmd:gmd381m:g3814m:g3814hm:g3814hm_g05511189107:05511_07_1891-0008L".replace("0008L", "0008R")
json.dump(annotation(loc_id, "ImageService2", LOC, (FX, FY)),
          open(ROOT / "corrected_sheet.json", "w"), indent=2)
json.dump(annotation(chr_id, "ImageService3", SMALL, (1.0, 1.0)),
          open(ROOT / "corrected_sheet_chronoscope.json", "w"), indent=2)
print(json.dumps(summary, indent=2))
