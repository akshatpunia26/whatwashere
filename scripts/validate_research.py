"""Check the research files before they are loaded into the app (run from the folder above scripts/).

    python scripts/validate_research.py          (needs numpy, pandas, shapely)

pandas  - loads the CSVs and runs the column checks on whole columns at once.
Shapely - does the spatial checks:
  1. every record lies inside a Hoboken bounding box;
  2. records read from 1891 sheet 8R fall inside that sheet's corrected map area on the ground
     (the mask polygon from corrected_sheet.json pushed through the fitted transform);
  3. the same records, sent back onto the 1891 scan, land inside the mask (round trip).
"""
import json, math, sys
from pathlib import Path
import numpy as np
import pandas as pd
from shapely.geometry import Point, Polygon, box
from shapely.affinity import affine_transform

R = Path(__file__).resolve().parents[1] / "research"
LAND_USE = {"residential", "commercial", "industrial", "civic", "education",
            "religious", "transportation", "vacant"}
STATUS = {"survived", "converted", "demolished", "unverified"}
HOBOKEN = box(-74.046, 40.733, -74.020, 40.762)        # lon_min, lat_min, lon_max, lat_max
problems = []

# ---------- 1. table checks with pandas ----------
df = pd.read_csv(R / "historical_buildings.csv", dtype=str, keep_default_na=False)
df["lat"] = pd.to_numeric(df["lat"], errors="coerce")
df["lon"] = pd.to_numeric(df["lon"], errors="coerce")

def flag(mask, message):
    """Add one problem line for every row where mask is True."""
    for rid in df.loc[mask, "record_id"]:
        problems.append(f"{rid}: {message}")

flag(df["record_id"].duplicated(keep=False), "duplicate record_id")
flag(~df["land_use"].isin(LAND_USE), "land_use not in the agreed list")
flag(~df["status_today"].isin(STATUS), "status_today not in the agreed list")
flag(~df["era_year"].isin(["1891", "1951"]), "era_year must be 1891 or 1951")
flag(df["lat"].isna() | df["lon"].isna(), "missing or non-numeric lat/lon")
flag(~df["source_url"].str.startswith("https://www.loc.gov/resource/"), "source_url is not an LOC resource link")
flag(~df.apply(lambda r: r["record_id"].startswith(f"HB-{r['era_year']}-"), axis=1), "record_id does not match era_year")

# ---------- 2. inside Hoboken (Shapely) ----------
df["geometry"] = [Point(lon, lat) if pd.notna(lat) else None for lon, lat in zip(df["lon"], df["lat"])]
flag(~df["geometry"].apply(lambda g: g is not None and HOBOKEN.contains(g)), "outside Hoboken")

# ---------- 3. corrected sheet 8R (Shapely) ----------
ann = json.loads((R / "georeferencing" / "corrected_sheet.json").read_text())
lat0, lon0 = 40.745, -74.03                               # same local projection as fit_georeference.py
kx, ky = math.cos(math.radians(lat0)) * 111320, 110540
to_m = lambda lon, lat: ((lon - lon0) * kx, (lat - lat0) * ky)

# rebuild the affine fit from the six GCPs stored in the JSON
P = np.array([[*f["properties"]["resourceCoords"], 1.0] for f in ann["body"]["features"]])
G = np.array([to_m(*f["geometry"]["coordinates"]) for f in ann["body"]["features"]])
coef, *_ = np.linalg.lstsq(P, G, rcond=None)
pixel_to_ground = [coef[0, 0], coef[1, 0], coef[0, 1], coef[1, 1], coef[2, 0], coef[2, 1]]

# the inverse transform (ground -> pixel), for the round trip
A = np.array([[coef[0, 0], coef[1, 0]], [coef[0, 1], coef[1, 1]]])
Ainv = np.linalg.inv(A)
t = -Ainv @ coef[2]
ground_to_pixel = [Ainv[0, 0], Ainv[0, 1], Ainv[1, 0], Ainv[1, 1], t[0], t[1]]

svg = ann["target"]["selector"]["value"]
mask_px = Polygon([tuple(map(float, p.split(","))) for p in svg.split('points="')[1].split('"')[0].split()])
footprint = affine_transform(mask_px, pixel_to_ground)    # the sheet's map area on the ground, in metres
if not footprint.is_valid:
    problems.append("corrected sheet footprint polygon is invalid")

on_8r = df[df["sanborn_sheet"] == "8R"]
print(f"Records on 1891 sheet 8R ({len(on_8r)}) - on the ground and back on the scan:")
for _, r in on_8r.iterrows():
    ground = Point(to_m(r["lon"], r["lat"]))
    pixel = affine_transform(ground, ground_to_pixel)
    on_ground = footprint.contains(ground)
    on_scan = mask_px.contains(pixel)
    edge_m = footprint.exterior.distance(ground)
    print(f"  {r['record_id']:12s} {r['address_historical'][:36]:36s} "
          f"pixel ({pixel.x:5.0f}, {pixel.y:5.0f})  {edge_m:5.1f} m from sheet edge  "
          f"{'ok' if on_ground and on_scan else 'OUTSIDE'}")
    if not (on_ground and on_scan):
        problems.append(f"{r['record_id']}: falls outside corrected sheet 8R")

# ---------- 4. inventory ----------
inv = pd.read_csv(R / "sheet_inventory.csv")
if not 3 <= len(inv) <= 5:
    problems.append("sheet_inventory should list 3-5 sheets")
if inv["issue_id"].duplicated().any():
    problems.append("duplicate issue_id in sheet_inventory")

print(f"\n{len(df)} building records, {len(inv)} inventory rows, "
      f"sheet 8R footprint {footprint.area / 1e4:.2f} ha")
print("PASS" if not problems else "FAIL:\n  " + "\n  ".join(problems))
sys.exit(1 if problems else 0)
