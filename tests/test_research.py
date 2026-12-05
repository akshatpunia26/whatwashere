"""Tests for the research data and the georeferenced map files.

Run from the repo root:  pytest tests/test_research.py
These cover the same ground as scripts/validate_research.py, but as separate pytest cases so
a failure points at one rule. Needs pandas and shapely (see requirements.txt).
"""
import json
from pathlib import Path

import pandas as pd
import pytest
from shapely.geometry import Point, Polygon, box

ROOT = Path(__file__).resolve().parents[1]
BUILDINGS = ROOT / "research" / "historical_buildings.csv"
MAPS = ROOT / "public" / "maps"

LAND_USE = {"residential", "commercial", "industrial", "civic", "education",
            "religious", "transportation", "vacant"}
STATUS = {"survived", "converted", "demolished", "unverified"}
HOBOKEN = box(-74.046, 40.733, -74.020, 40.762)  # lon_min, lat_min, lon_max, lat_max


@pytest.fixture(scope="module")
def buildings():
    df = pd.read_csv(BUILDINGS, dtype=str, keep_default_na=False)
    df["lat"] = pd.to_numeric(df["lat"], errors="coerce")
    df["lon"] = pd.to_numeric(df["lon"], errors="coerce")
    return df


def load_map(name):
    return json.loads((MAPS / f"{name}.json").read_text())


# ---------- historical_buildings.csv ----------

def test_building_ids_unique(buildings):
    assert not buildings["record_id"].duplicated().any()


def test_building_ids_match_era(buildings):
    ok = buildings.apply(lambda r: r["record_id"].startswith(f"HB-{r['era_year']}-"), axis=1)
    assert ok.all(), buildings.loc[~ok, "record_id"].tolist()


def test_building_vocabulary(buildings):
    assert buildings["land_use"].isin(LAND_USE).all()
    assert buildings["status_today"].isin(STATUS).all()
    assert buildings["era_year"].isin(["1891", "1951"]).all()


def test_building_sources_are_loc_links(buildings):
    assert buildings["source_url"].str.startswith("https://www.loc.gov/resource/").all()


def test_buildings_inside_hoboken(buildings):
    assert buildings[["lat", "lon"]].notna().all().all()
    outside = [rid for rid, lon, lat in zip(buildings["record_id"], buildings["lon"], buildings["lat"])
               if not HOBOKEN.contains(Point(lon, lat))]
    assert outside == []


# ---------- public/maps/*.json ----------

@pytest.mark.parametrize("name, pages", [("1891", 56), ("later", None)])
def test_map_items_are_valid_annotations(name, pages):
    items = load_map(name)["items"]
    if pages is not None:
        assert len(items) == pages            # every page of the 1891 atlas is placed
    assert len({i["id"] for i in items}) == len(items)
    for item in items:
        assert item["type"] == "Annotation" and item["motivation"] == "georeferencing"
        assert item["body"]["transformation"]["type"] in {"helmert", "polynomial"}
        assert len(item["body"]["features"]) >= 2   # Allmaps needs at least 2 control points


@pytest.mark.parametrize("name", ["1891", "later"])
def test_map_control_points_and_masks(name):
    for item in load_map(name)["items"]:
        for f in item["body"]["features"]:
            lon, lat = f["geometry"]["coordinates"]
            assert HOBOKEN.buffer(0.01).contains(Point(lon, lat)), item["label"]
        source = item["target"]["source"]
        svg = item["target"]["selector"]["value"]
        points = [tuple(map(float, p.split(","))) for p in svg.split('points="')[1].split('"')[0].split()]
        mask = Polygon(points)
        assert mask.area > 0, item["label"]
        minx, miny, maxx, maxy = mask.bounds
        assert minx >= -5 and miny >= -5 and maxx <= source["width"] + 5 and maxy <= source["height"] + 5, item["label"]
