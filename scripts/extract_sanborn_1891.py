"""Pull candidate building outlines and text from the 1891 and 1951 scans.

Run from the repository with OpenCV, Pillow, pandas, Shapely and PyObjC Vision
installed. Put scans in the input folder using file names such as 0008L.jpg.
Use --fallback for the smaller copies if an archive image cannot be fetched.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from math import atan, degrees, radians, sinh
from pathlib import Path
import csv
import io
import json
import re
import sys

import cv2
import numpy as np
from PIL import Image, ImageOps
from shapely import Polygon, box, from_wkt, make_valid, points, to_wkt, union_all
from shapely.affinity import scale
from shapely.ops import transform
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from dashboard.atlas_sheet import AtlasSheet, mercator_latitude
from dashboard.repository import ParcelRepository


TINTS = {
    "pink": "brick or tile",
    "yellow": "wood frame",
    "blue_green": "blue or green tint; check the sheet key",
}
FEATURE_LABEL = re.compile(
    r"\b(SCHOOL|CHURCH|SYNAGOGUE|TEMPLE|SALOON|HOTEL|(?:FIRE|POLICE) STATION|"
    r"FACTORY|WAREHOUSE|STORE|BAKERY|BREWERY|STABLE|THEATRE|THEATER|HALL|"
    r"DEPOT|FERRY|PIER|COAL|LUMBER|FOUNDRY|MILL|HOSPITAL|IRON WORKS|"
    r"SHOP|SHOPS|BANK|LIBRARY|LAUNDRY|DWELLING|RESIDENCE|PUBLIC PARK)\b", re.I,
)
FLOOR_LABEL = re.compile(r"\b(\d{1,2}(?:[½¼¾])?)\s+STOR(?:Y|IES)\b", re.I)


def sheet_url(page):
    if page.isdigit():
        asset = "service:gmd:gmd381m:g3814m:g3814hm:g3814hm_g05511195107:05511_07_1951"
        return f"https://tile.loc.gov/image-services/iiif/{asset}-{page}/full/1200,/0/default.jpg"
    sequence = 2 * int(page[:4]) + (1 if page.endswith("L") else 2)
    return f"https://www.loc.gov/resource/g3814hm.g3814hm_g05511189107/?sp={sequence}"


def box_fields(bounds):
    left, top, right, bottom = bounds
    return {
        "x_pct": round(left * 100, 3),
        "y_pct": round(top * 100, 3),
        "w_pct": round((right - left) * 100, 3),
        "h_pct": round((bottom - top) * 100, 3),
    }


def to_ground(sheet, polygon, width, height):
    matrix = np.linalg.inv(sheet.inverse)
    pixels = np.asarray(polygon.exterior.coords) * [sheet.width / width, sheet.height / height]
    ground = Polygon(pixels @ matrix.T + sheet.origin).intersection(sheet.footprint)
    if ground.geom_type not in ("Polygon", "MultiPolygon") or ground.is_empty:
        return None
    return ground


def geographic_polygon(shape):
    def convert(x, y, z=None):
        return x, [degrees(atan(sinh(radians(value)))) for value in y]
    return transform(convert, shape)


def tint_regions(image):
    # Resize each scan to the same width before comparing the colored areas.
    height, width = image.shape[:2]
    size = (2200, round(2200 * height / width))
    sampled = cv2.resize(image, size, interpolation=cv2.INTER_AREA)
    light, a, b = cv2.split(cv2.cvtColor(sampled, cv2.COLOR_RGB2LAB))
    masks = {
        "pink": (a >= 134) & (b < 146) & (light > 76),
        "yellow": (a < 134) & (b >= 146) & (light > 123),
        "blue_green": (a <= 124) & (b <= 139) & (light > 75),
    }
    for color, selected in masks.items():
        mask = selected.astype(np.uint8)
        if color == "pink":
            mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for contour in contours:
            area = cv2.contourArea(contour)
            if not 100 <= area <= 100_000:
                continue
            _, _, box_width, box_height = cv2.boundingRect(contour)
            if min(box_width, box_height) < 8 or area / (box_width * box_height) < .23:
                continue
            vertices = cv2.approxPolyDP(contour, 1.75, True).reshape(-1, 2)
            if len(vertices) < 3:
                continue
            polygon = Polygon(vertices)
            if polygon.is_valid and polygon.area > 0:
                yield color, polygon, size


def geometry_rows(page, annotations, image, parcel_index, keys):
    sheets = [AtlasSheet(annotation) for annotation in annotations]
    rows = []
    regions = []
    for tint, polygon, (width, height) in tint_regions(image):
        parts = []
        for sheet in sheets:
            part = to_ground(sheet, polygon, width, height)
            if part is not None:
                parts.append(part)
        ground = union_all(parts) if parts else None
        if sheets and (ground is None or ground.area < 1e-10):
            continue
        identity = f"{page}-{len(rows) + 1:04}"
        x, y, right, bottom = polygon.bounds
        bounds = (x / width, y / height, right / width, bottom / height)
        matches = parcel_index.query(ground, predicate="covers") if ground is not None else ()
        rows.append({
            "region_id": identity, "sheet": page, "source_url": sheet_url(page),
            "tint_guess": tint, "material_hint": TINTS[tint],
            "modern_lot_candidates": "|".join(sorted(keys[int(i)] for i in matches)),
            "geometry_wkt": to_wkt(geographic_polygon(ground), rounding_precision=7) if ground is not None else "",
            **box_fields(bounds),
        })
        regions.append(scale(polygon, xfact=1 / width, yfact=1 / height, origin=(0, 0)))
    return rows, regions


def tile_origins(extent, window):
    last = max(0, extent - window)
    count = max(1, 1 + int(np.ceil(last / (window * .86))))
    return sorted(set(np.linspace(0, last, count).astype(int)))


def read_tile(tile, angle, accurate):
    import Vision
    from Foundation import NSData

    transformed = tile.rotate(angle, expand=True)
    stream = io.BytesIO()
    transformed.save(stream, format="JPEG", quality=88)
    payload = stream.getvalue()
    data = NSData.dataWithBytes_length_(payload, len(payload))
    handler = Vision.VNImageRequestHandler.alloc().initWithData_options_(data, {})
    request = Vision.VNRecognizeTextRequest.alloc().init()
    request.setUsesLanguageCorrection_(False)
    request.setRecognitionLanguages_(["en-US"])
    request.setMinimumTextHeight_(0.009)
    request.setRecognitionLevel_(Vision.VNRequestTextRecognitionLevelAccurate if accurate
                                 else Vision.VNRequestTextRecognitionLevelFast)
    ok, error = handler.performRequests_error_([request], None)
    if not ok:
        raise RuntimeError(str(error))
    for observation in request.results():
        candidates = observation.topCandidates_(1)
        if candidates:
            best = candidates[0]
            rect = observation.boundingBox()
            # Vision starts at the bottom of the image. Our scan coordinates start at the top.
            x, y = rect.origin.x, 1 - rect.origin.y - rect.size.height
            right, bottom = x + rect.size.width, y + rect.size.height
            if angle == 90:
                bounds = (1 - bottom, x, 1 - y, right)
            elif angle == 270:
                bounds = (y, 1 - right, bottom, 1 - x)
            elif angle == 180:
                bounds = (1 - right, 1 - bottom, 1 - x, 1 - y)
            else:
                bounds = (x, y, right, bottom)
            yield str(best.string()).strip(), float(best.confidence()), bounds


def ocr_rows(page, image, region_rows, regions, rotations, accurate, full_sheet):
    import objc

    width, height = image.size
    window = max(width, height) if full_sheet else round(width * .43)
    region_index = STRtree(regions)
    raw = []
    for top in tile_origins(height, window):
        for left in tile_origins(width, window):
            tile = image.crop((left, top, min(left + window, width), min(top + window, height)))
            if ImageOps.grayscale(tile).getextrema()[1] < 80:
                continue
            for angle in rotations:
                with objc.autorelease_pool():
                    for label, confidence, bounds in read_tile(tile, angle, accurate):
                        if not re.search(r"[\w\d]", label) or confidence < .29:
                            continue
                        x1, y1, x2, y2 = bounds
                        raw.append((label, confidence, angle, (
                            (left + x1 * tile.width) / width, (top + y1 * tile.height) / height,
                            (left + x2 * tile.width) / width, (top + y2 * tile.height) / height,
                        )))
    # Tiles overlap, so keep the strongest reading when the same label appears twice.
    groups = {}
    rows = []
    for label, confidence, angle, bounds in sorted(raw, key=lambda row: -row[1]):
        outline = box(*bounds)
        normalized = re.sub(r"[^\w]", "", label).casefold()
        prior = groups.setdefault(normalized, [])
        if any(outline.intersection(other).area > .4 * min(outline.area, other.area) for other in prior):
            continue
        prior.append(outline)
        inside = region_index.query(outline.centroid, predicate="covered_by")
        kind = "possible use or place label" if FEATURE_LABEL.search(label) else "text"
        if re.fullmatch(r"\d{1,4}[A-Za-z½¼¾]?", label):
            kind = "numeric mark"
        floors = FLOOR_LABEL.search(label)
        rows.append({
            "sheet": page, "source_url": sheet_url(page), "text": label, "type_hint": kind,
            "explicit_floor_count_hint": floors[1] if floors else "",
            "ocr_confidence": round(confidence, 2), "rotation": angle,
            "region_candidates": "|".join(region_rows[int(i)]["region_id"] for i in inside),
            **box_fields(bounds),
        })
    return sorted(rows, key=lambda row: (row["y_pct"], row["x_pct"]))


def load_page(folder, fallback, page):
    for scans in filter(None, (folder, fallback)):
        candidate = scans / f"{page}.jpg"
        if candidate.exists():
            try:
                with Image.open(candidate) as image:
                    return image.convert("RGB"), scans == folder
            except OSError:
                continue
    raise FileNotFoundError(page)


def write_rows(path, rows):
    if not rows:
        return
    stage = path.with_suffix(".tmp")
    with stage.open("w", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    stage.replace(path)


def merge_text(result, supplement):
    """Combine two OCR passes, keeping the supplemental result for overlaps."""
    groups = {}
    combined = []
    inputs = [(result, "accurate" if result["accurate"] else "fast")]
    if supplement:
        inputs.insert(0, (supplement, "accurate" if supplement["accurate"] else "fast"))
    for page, model in inputs:
        same_scan = (page["scan_width"], page["scan_height"]) == (result["scan_width"], result["scan_height"])
        for source_row in page["text"]:
            row = {**source_row, "ocr_model": f"Vision {model}"}
            if not same_scan:
                # The region IDs came from a different image size.
                row["region_candidates"] = ""
            x, y, w, h = (row[field] for field in ("x_pct", "y_pct", "w_pct", "h_pct"))
            rect = box(x, y, x + w, y + h)
            normalized = re.sub(r"[^\w]", "", row["text"]).casefold()
            if not normalized:
                continue
            prior = groups.setdefault(normalized, [])
            if any(rect.intersection(other).area > .4 * min(rect.area, other.area) for other in prior):
                continue
            prior.append(rect)
            combined.append(row)
    combined.sort(key=lambda row: (row["y_pct"], row["x_pct"]))
    for i, row in enumerate(combined, 1):
        row["token_id"] = f"{result['sheet']}-T{i:04}"
    return combined


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scans", type=Path)
    parser.add_argument("--era", choices=["1891", "1951"], default="1891")
    parser.add_argument("--fallback", type=Path)
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--rotations", nargs="+", type=int, default=[0, 90, 270])
    parser.add_argument("--sheet", nargs="+")
    parser.add_argument("--skip-ocr", action="store_true")
    parser.add_argument("--accurate", action="store_true", help="Use the slower Vision OCR model.")
    parser.add_argument("--full-sheet", action="store_true", help="Read each full page instead of overlapping tiles.")
    parser.add_argument("--supplement", type=Path, help="Merge in the checkpoints from a second OCR pass.")
    args = parser.parse_args()
    cv2.setNumThreads(1)
    args.work.mkdir(parents=True, exist_ok=True)

    atlas_file = "1891.json" if args.era == "1891" else "later.json"
    atlas = json.loads((ROOT / "public/maps" / atlas_file).read_text())["items"]
    pages = {}
    for item in atlas:
        page = item["target"]["source"]["id"].split("-")[-1]
        pages.setdefault(page, []).append(item)
    if args.era == "1951":
        for number in range(1, 57):
            pages.setdefault(f"{number:04}", [])
    parcels = ParcelRepository(ROOT / "data/hoboken_parcels.csv").load()
    parcels = parcels.dropna(subset=["LAT", "LON"]).drop_duplicates(["PCLBLOCK", "PCLLOT"])
    parcel_index = STRtree(points(parcels["LON"], parcels["LAT"].map(mercator_latitude)))
    keys = (parcels["PCLBLOCK"] + "-" + parcels["PCLLOT"]).tolist()
    rotations = [] if args.skip_ocr else args.rotations

    def extract(page):
        checkpoint = args.work / f"{page}.json"
        if checkpoint.exists():
            with checkpoint.open() as saved:
                existing = json.load(saved)
            # Skip this sheet if we already ran it with these OCR settings.
            if (
                existing["rotations"] == rotations
                and existing.get("accurate") == args.accurate
                and existing.get("full_sheet", False) == args.full_sheet
            ):
                return existing
        try:
            image, full = load_page(args.scans, args.fallback, page)
        except FileNotFoundError:
            print(f"Missing scan {page}", flush=True)
            return None
        regions, geometry = geometry_rows(page, pages[page], np.asarray(image), parcel_index, keys)
        text = []
        if not args.skip_ocr:
            text = ocr_rows(page, image, regions, geometry, rotations, args.accurate, args.full_sheet)
        for i, row in enumerate(text, 1):
            row["token_id"] = f"{page}-T{i:04}"
        result = {"sheet": page, "source_url": sheet_url(page),
                  "scan_width": image.width, "scan_height": image.height,
                  "scan_provider": "Library of Congress" if full else "Chronoscope",
                  "rotations": rotations, "accurate": args.accurate, "full_sheet": args.full_sheet,
                  "regions": regions, "text": text}
        stage = checkpoint.with_suffix(".tmp")
        stage.write_text(json.dumps(result, ensure_ascii=False))
        stage.replace(checkpoint)
        print(page, len(regions), len(text), flush=True)
        return result

    with ThreadPoolExecutor(args.workers) as workers:
        results = list(workers.map(extract, args.sheet or sorted(pages)))
    results = [result for result in results if result is not None]
    destination = args.work
    for result in results:
        extra_path = args.supplement / f"{result['sheet']}.json" if args.supplement else None
        extra = json.loads(extra_path.read_text()) if extra_path and extra_path.exists() else None
        result["text"] = merge_text(result, extra)
        result["supplemental_rotations"] = extra["rotations"] if extra else []
    regions = [row for result in results for row in result["regions"]]
    for row in regions:
        if not row["geometry_wkt"]:
            continue
        geometry = from_wkt(row["geometry_wkt"])
        if geometry.is_valid:
            continue
        repaired = make_valid(geometry)
        if repaired.geom_type == "GeometryCollection":
            repaired = union_all([part for part in repaired.geoms if part.geom_type in ("Polygon", "MultiPolygon")])
        if repaired.geom_type in ("Polygon", "MultiPolygon") and not repaired.is_empty:
            row["geometry_wkt"] = to_wkt(repaired, rounding_precision=9)
        else:
            row["geometry_wkt"] = ""
            row["modern_lot_candidates"] = ""
    write_rows(destination / f"sanborn_{args.era}_regions.csv", regions)
    write_rows(destination / f"sanborn_{args.era}_text.csv", [row for result in results for row in result["text"]])
    write_rows(destination / f"sanborn_{args.era}_sheets.csv", [{
        "sheet": result["sheet"], "source_url": result["source_url"],
        "aligned_in_app": bool(pages[result["sheet"]]),
        "scan_provider": result["scan_provider"], "scan_width": result["scan_width"], "scan_height": result["scan_height"],
        "rotations": "|".join(map(str, result["rotations"])),
        "supplemental_rotations": "|".join(map(str, result["supplemental_rotations"])),
        "tint_candidates": len(result["regions"]),
        "ocr_candidates": len(result["text"]),
    } for result in results])


if __name__ == "__main__":
    main()
