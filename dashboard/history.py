from collections import Counter, defaultdict
from pathlib import Path
import json
import re

import pandas as pd
from shapely.geometry import Point, shape
from shapely.strtree import STRtree

from dashboard.repository import ParcelRepository
from dashboard.atlas_sheet import AtlasSheet, mercator_latitude


LOT_PATTERN = re.compile(r"\b\d+(?:\.\d+)?-\d+(?:\.\d+)?\b")
ERAS = ("1891", "1951", "today")

CLASS_NAMES = {
    "1": "Vacant land", "2": "Residential", "3A": "Farm", "3B": "Qualified farm",
    "4A": "Commercial", "4B": "Industrial", "4C": "Apartments",
    "5A": "Railroad, Class I", "5B": "Railroad, Class II",
    "15A": "Public school", "15B": "Other school", "15C": "Public property",
    "15D": "Church or charitable property", "15E": "Cemetery", "15F": "Other exempt",
}


def read_table(path: Path):
    # Keep lot IDs like 19.01 and leave blank cells as empty strings.
    return pd.read_csv(path, dtype=str, keep_default_na=False)


class HistoryExplorer:
    """Select modern lots and present the historical observations tied to them."""

    def __init__(self, root: Path):
        data_folder = root / "data"
        parcels = ParcelRepository(data_folder / "hoboken_parcels.csv").load()
        parcels["key"] = parcels["PCLBLOCK"] + "-" + parcels["PCLLOT"]
        parcels["search_name"] = parcels["PROP_LOC"].map(self.normalize_address)
        self.parcels = parcels
        # Keep one row per lot for the map. Prefer a row with a street address.
        lots = parcels.assign(
            named=parcels["PROP_LOC"].ne(""),
            primary=parcels["PCLQCODE"].eq(""),
            has_position=parcels["LAT"].notna() & parcels["LON"].notna(),
        ).sort_values(["named", "primary", "has_position"], ascending=False, kind="stable")
        self.lots = lots.drop_duplicates("key").set_index("key", drop=False)
        self.blocks = {
            str(feature["properties"]["block"]): shape(feature["geometry"])
            for feature in json.loads(
                (root / "public" / "data" / "hoboken-blocks.geojson").read_text()
            )["features"]
        }
        self.history = read_table(root / "research" / "historical_buildings.csv")
        evidence_rows = read_table(data_folder / "sanborn_lot_evidence.csv").to_dict("records")
        self.candidates = {
            (f"{row['block']}-{row['lot']}", row["era"]): row for row in evidence_rows
        }
        block_rows = read_table(data_folder / "historical_blocks.csv").to_dict("records")
        self.block_notes = {
            (row["current_block"], row["era"]): row for row in block_rows
        }
        story_rows = read_table(data_folder / "hoboken_stories.csv").to_dict("records")
        self.stories = {row["id"]: row for row in story_rows if row["status"] == "playable"}
        self.story_research = [row for row in story_rows if row["status"] != "playable"]
        self.reviewed_1891 = []
        self.transcribed_1891 = defaultdict(list)
        self.regions = {era: defaultdict(list) for era in ERAS[:2]}
        self.outlines = {era: {} for era in ERAS[:2]}
        self.atlas_labels = {era: defaultdict(list) for era in ERAS[:2]}
        self.extraction_sheets = {}
        # The explorer can still open if the optional extraction tables are missing.
        reviewed = data_folder / "sanborn_1891_reviewed.csv"
        if reviewed.exists():
            self.reviewed_1891 = read_table(reviewed).to_dict("records")
            for row in self.reviewed_1891:
                if row["modern_lot"]:
                    self.transcribed_1891[row["modern_lot"]].append(row)
        for era in ERAS[:2]:
            extraction = data_folder / f"sanborn_{era}_sheets.csv"
            if extraction.exists():
                self.extraction_sheets[era] = len(read_table(extraction))
            regions = data_folder / f"sanborn_{era}_regions.csv"
            if regions.exists():
                for row in read_table(regions).to_dict("records"):
                    if row["geometry_wkt"]:
                        self.outlines[era][row["region_id"]] = row
                    for lot in row["modern_lot_candidates"].split("|"):
                        if lot:
                            self.regions[era][lot].append(row)
            labels = data_folder / f"sanborn_{era}_text.csv"
            if labels.exists():
                for row in read_table(labels).to_dict("records"):
                    if float(row["ocr_confidence"]) >= .45:
                        self.atlas_labels[era][row["sheet"]].append(row)
        self.sheets = {}
        self.sheet_index = {}
        for era, filename in (("1891", "1891.json"), ("1951", "later.json")):
            items = json.loads((root / "public" / "maps" / filename).read_text())["items"]
            sheets = [AtlasSheet(item) for item in items]
            self.sheets[era] = sheets
            self.sheet_index[era] = STRtree([sheet.footprint for sheet in sheets])

        self.by_lot = defaultdict(list)
        for row in self.history.to_dict("records"):
            for key in self.observation_lots(row):
                if key in self.lots.index:
                    self.by_lot[key].append(row)

    @staticmethod
    def normalize_address(address):
        words = re.findall(r"[A-Z0-9]+", address.upper())
        short = {"STREET": "ST", "AVENUE": "AVE", "PLACE": "PL", "ROAD": "RD"}
        return " ".join(short.get(word, word) for word in words)

    @staticmethod
    def observation_lots(row):
        reference = row["modern_parcel_block_lot"]
        if "assumed" in reference.lower() or "probable" in row["location_basis"].lower():
            return []
        lots = LOT_PATTERN.findall(reference)
        if len(lots) == 2 and " to " in reference:
            block, first = lots[0].split("-")
            end_block, last = lots[1].split("-")
            if block == end_block and first.isdigit() and last.isdigit():
                lots = [f"{block}-{i}" for i in range(int(first), int(last) + 1)]
        return list(dict.fromkeys(lots))

    def search(self, query="", block=None, use=None):
        raw_query = (query or "").strip()
        query = self.normalize_address(raw_query)
        lots = self.lots
        if query:
            keys = self.parcels.loc[self.parcels["search_name"].str.contains(
                query, regex=False
            ), "key"]
            lots = lots[lots.index.isin(keys) | (lots.index == raw_query)]
        if block:
            lots = lots[lots["PCLBLOCK"] == block]
        if use:
            keys = {key for key, rows in self.by_lot.items()
                    if any(r["land_use"] == use for r in rows)}
            lots = lots[lots.index.isin(keys)]
        if query:
            lots = lots.assign(exact=lots["search_name"].eq(query)).sort_values(
                ["exact", "PROP_LOC"], ascending=[False, True], kind="stable"
            )
        else:
            lots = lots.sort_values("PROP_LOC", kind="stable")
        return lots

    def lot(self, key):
        if not key or key not in self.lots.index:
            return None
        return self.lots.loc[key]

    def point(self, key):
        row = self.lot(key)
        if row is None or pd.isna(row["LAT"]) or pd.isna(row["LON"]):
            return None
        return Point(float(row["LON"]), float(row["LAT"]))

    def covering_sheets(self, point, era):
        if point is None:
            return []
        projected = Point(point.x, mercator_latitude(point.y))
        matches = [self.sheets[era][index] for index in
                   self.sheet_index[era].query(projected, predicate="covered_by")]
        return [(sheet, sheet.crop(projected)) for sheet in
                sorted(matches, key=lambda sheet: sheet.number)]

    def nearby_stories(self, point):
        if point is None:
            return []
        nearby = []
        for story in self.stories.values():
            if story["latitude"] and story["longitude"]:
                lat = float(story["latitude"])
                lon = float(story["longitude"])
                distance = ((point.y - lat) ** 2 + ((point.x - lon) * 0.76) ** 2) ** 0.5
                if distance <= 0.0016:
                    nearby.append((distance, story))
        return [story for _, story in sorted(nearby, key=lambda match: match[0])]

    def nearby_lot(self, latitude, longitude):
        point = Point(longitude, latitude)
        blocks = [block for block, polygon in self.blocks.items() if polygon.covers(point)]
        if not blocks:
            return None
        candidates = self.lots[self.lots["PCLBLOCK"].isin(blocks)].dropna(subset=["LAT", "LON"])
        if candidates.empty:
            return None
        distances = candidates.apply(
            lambda row: point.distance(Point(float(row["LON"]), float(row["LAT"]))), axis=1
        )
        return distances.idxmin() if distances.min() < 0.0004 else None

    def comparisons(self, block=None, use=None):
        changes = Counter()
        for key, rows in self.by_lot.items():
            if block and key.split("-")[0] != block:
                continue
            old_uses = {row["land_use"] for row in rows if row["era_year"] == "1891"}
            later_uses = {row["land_use"] for row in rows if row["era_year"] == "1951"}
            # A comparison needs one clear use in each atlas.
            if len(old_uses) != 1 or len(later_uses) != 1:
                continue
            transition = (next(iter(old_uses)), next(iter(later_uses)))
            if not use or use in transition:
                changes[transition] += 1
        return changes
