from functools import lru_cache
from pathlib import Path
import json

from dash import ALL, MATCH, Dash, Input, Output, State, ctx, dcc, html, no_update
from flask import abort, jsonify, request, send_from_directory
from shapely import from_wkt
from shapely.geometry import Point, mapping

from dashboard.atlas_sheet import mercator_latitude
from dashboard.history import CLASS_NAMES, ERAS, HistoryExplorer


root = Path(__file__).resolve().parents[1]
explorer = HistoryExplorer(root)
app = Dash(__name__, title="What Was Here? · Hoboken", external_stylesheets=[
    "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
])
app.config.suppress_callback_exceptions = True
server = app.server

ERA_LABELS = {"1891": "1891", "1951": "c. 1951", "today": "Today"}
ARCHIVES = {
    "1891": "https://www.loc.gov/item/sanborn05511_007/",
    "1951": "https://www.loc.gov/item/sanborn05511_034/",
}
DEFAULT_LOT = "202-1"
MAP_KEY = "https://guides.loc.gov/fire-insurance-maps/sanborn-interpreting"
TOUR_STOPS = json.loads((root / "public/data/history-tour.json").read_text())
STORIES = [{**explorer.stories[stop["id"]], **stop} for stop in TOUR_STOPS if stop["id"] in explorer.stories]
STORIES_BY_ID = {story["id"]: story for story in STORIES}
STORY_EXTRAS = json.loads((root / "public/data/story-extras.json").read_text())
# The last four numbers are left, top, width, and height in pixels.
CROPS = {
    "HB-1891-101": ("1891", "0008L", 1416, 1090, 493, 290, 213),
    "HB-1951-101": ("1951", "0017", 1428, 90, 1450, 304, 213),
    "HB-1891-122": ("1891", "0009L", 1416, 994, 1148, 330, 265),
    "HB-1951-108": ("1951", "0018", 1415, 630, 822, 305, 241),
}


@server.route("/maps/<path:name>")
def maps(name):
    return send_from_directory(root / "public" / "maps", name)


@server.route("/atlas-data/<path:name>")
def atlas_data(name):
    return send_from_directory(root / "public" / "data", name)


@server.route("/stories/<path:name>")
def story_photo(name):
    return send_from_directory(root / "public" / "stories", name)


def lot_label(row):
    address = row["PROP_LOC"]
    return address.title() if address else f"Block {row['PCLBLOCK']}, Lot {row['PCLLOT']}"


def written_eras(key):
    eras = {record["era_year"] for record in explorer.by_lot.get(key, [])}
    if explorer.transcribed_1891.get(key):
        eras.add("1891")
    return sorted(eras)


@lru_cache(maxsize=1)
def point_records():
    markers = []
    for _, row in explorer.lots.dropna(subset=["LAT", "LON"]).iterrows():
        key = row["key"]
        outline_eras = [era for era in ERAS[:2] if key in explorer.regions[era]]
        markers.append({
            "key": key,
            "name": lot_label(row),
            "lat": row["LAT"],
            "lon": row["LON"],
            "has_1891_outline": "1891" in outline_eras,
            "outline_eras": outline_eras,
            "eras": written_eras(key),
        })

    # A lot can show up on a scan even if we haven't written a reading for it.
    points = [Point(row["lon"], mercator_latitude(row["lat"])) for row in markers]
    for era, index in explorer.sheet_index.items():
        point_indexes, _ = index.query(points, predicate="covered_by")
        for position in set(point_indexes):
            markers[position].setdefault("scans", []).append(era)
    return markers


@server.route("/atlas/parcel-points")
def parcel_points():
    return jsonify(point_records())


@lru_cache(maxsize=2)
def outline_features(era):
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": mapping(from_wkt(row["geometry_wkt"])),
                "properties": {
                    "id": row["region_id"],
                    "lots": row["modern_lot_candidates"].split("|") if row["modern_lot_candidates"] else [],
                },
            }
            for row in explorer.outlines[era].values()
        ],
    }


@server.route("/atlas/<era>-outlines")
def atlas_outlines(era):
    if era not in explorer.outlines:
        abort(404)
    return jsonify(outline_features(era))


@server.route("/atlas/<era>-outlines/<region_id>")
def outline_evidence(era, region_id):
    if era not in explorer.outlines:
        abort(404)
    row = explorer.outlines[era].get(region_id)
    if row is None:
        abort(404)
    labels = [
        label for label in explorer.atlas_labels[era].get(row["sheet"], [])
        if region_id in label["region_candidates"].split("|")
    ]
    labels.sort(key=lambda label: (
        label["type_hint"] != "possible use or place label", -float(label["ocr_confidence"]),
    ))
    lots = [explorer.lot(key) for key in row["modern_lot_candidates"].split("|") if key]
    return jsonify({
        "sheet": row["sheet"].lstrip("0"),
        "tint": row["tint_guess"].replace("_", "/"),
        "material_hint": row["material_hint"],
        "source_url": row["source_url"],
        "crop_url": original_atlas_crop(row, era),
        "labels": list(dict.fromkeys(label["text"] for label in labels))[:8],
        "lots": [{"key": lot["key"], "name": lot_label(lot)} for lot in lots if lot is not None],
    })


def scan_image(src, sheet_width, region, caption, description, location=None):
    x, y, width, height = region
    # Slide the full image behind the frame to show just this part of the scan.
    content = [html.Img(
        src=src, alt=description,
        style={"width": f"{sheet_width / width:.3%}", "left": f"{-x / width:.3%}",
               "top": f"{-y / height:.3%}"},
    )]
    if location:
        left, top = location
        content.append(html.Span(
            className="scan-location", style={"left": f"{left:.2%}", "top": f"{top:.2%}"},
            title="Approximate position of the modern parcel point",
        ))
    return html.Figure([
        html.Div(content, className="scan-crop", style={"aspectRatio": f"{width} / {height}"}),
        html.Figcaption(caption),
    ], className="scan-evidence")


def scan_crop(record):
    crop = CROPS.get(record["record_id"])
    if crop is None:
        return None
    year, sheet, sheet_width, x, y, width, height = crop
    image = (
        "https://cdn.chronoscope.io/mapsnap/"
        f"service:gmd:gmd381m:g3814m:g3814hm:g3814hm_g05511{year}07:"
        f"05511_07_{year}-{sheet}/full/max/0/default.jpg"
    )
    return scan_image(image, sheet_width, (x, y, width, height), "Building detail on the original map",
                      f"Sanborn scan showing {record['place_name'].lower()}")


def timeline_options(key):
    point = explorer.point(key)
    rows = explorer.by_lot.get(key, [])
    options = []
    for era in ERAS:
        matching = [record for record in rows if record["era_year"] == era]
        if era == "today":
            record = explorer.lot(key)
            subtitle = "Parcel record"
            if record is not None:
                subtitle = CLASS_NAMES.get(record["PROP_CLASS"], subtitle)
        elif matching:
            subtitle = matching[0]["place_name"]
        elif era == "1891" and explorer.transcribed_1891.get(key):
            subtitle = explorer.transcribed_1891[key][0]["name"]
        else:
            subtitle = "Scan only" if explorer.covering_sheets(point, era) else "No aligned scan"
        options.append({
            "label": html.Span([html.Strong(ERA_LABELS[era]), html.Span(subtitle)], className="era-label"),
            "value": era,
        })
    return options


def reading(record):
    stories = record["stories"]
    if stories == "0":
        stories = ""
    image = scan_crop(record)
    facts = [
        ("Use", record["land_use"].capitalize()),
        ("Construction", record["construction"].capitalize()),
        ("Stories", stories),
        ("Location in the historical record", record["address_historical"]),
    ]
    basis = record["location_basis"].lower()
    nearby = any(word in basis for word in ("near ", "approximate"))
    return html.Article([
        html.H3(record["place_name"]),
        html.P("Historical site near this modern lot", className="reading-kind") if nearby else None,
        html.Dl([child for label, value in facts if value
                 for child in (html.Dt(label), html.Dd(value))], className="modern-details reading-facts"),
        html.P(record["notes"], className="reading-note"),
        image,
        html.Div(link("Open original map ↗", record["source_url"]), className="evidence-links"),
        html.Details([
            html.Summary("Words printed on the map"),
            html.Blockquote(record["map_labels"]),
        ], className="inline-detail") if record["map_labels"] else None,
    ], className="evidence")


def link(label, source):
    return html.A(label, href=source, target="_blank", rel="noopener noreferrer")


def coordinates_text(row):
    return f"{row['LAT']:.5f}, {row['LON']:.5f}"


def modern_details(key, row):
    records = explorer.parcels[explorer.parcels["key"] == key]
    codes = sorted(code for code in records["PROP_CLASS"].unique() if code)
    classes = ", ".join(CLASS_NAMES.get(code, code) for code in codes)
    years = sorted({int(year) for year in records["YR_CONSTR"] if year.isdigit() and int(year) > 0})
    descriptions = sorted(value for value in records["BLDG_DESC"].unique() if value)
    addresses = sorted({value.title() for value in records["PROP_LOC"] if value})
    children = [
        html.H3("New Jersey assessment"),
        html.Dl([
            html.Dt("Property class"), html.Dd(classes or "Unavailable"),
            html.Dt("Construction year"), html.Dd(", ".join(map(str, years)) or "Unavailable"),
            html.Dt("Assessment rows"), html.Dd(len(records)),
            html.Dt("Parcel point"), html.Dd(coordinates_text(row)),
        ], className="modern-details"),
    ]
    children.append(html.P("Property class is a modern tax category. “Other exempt” is class 15F. "
                           "An assessment row can describe one unit within a shared lot.", className="muted"))
    if descriptions:
        children.append(html.Details([
            html.Summary("Assessor descriptions"),
            html.P(" · ".join(descriptions)),
        ], className="inline-detail"))
    if len(addresses) > 1:
        children.append(html.Details([
            html.Summary(f"{len(addresses)} addresses listed on this lot"),
            html.P(" · ".join(addresses)),
        ], className="inline-detail"))
    return children


def candidate_details(key, era):
    candidate = explorer.candidates.get((key, era))
    if not candidate or not int(candidate["candidate_region_count"]):
        return None
    nearby = [
        html.Span(f"{candidate[column]} {label}") for column, label in (
            ("pink_candidate_count", "pink"), ("yellow_candidate_count", "yellow"),
            ("blue_green_candidate_count", "blue/green"),
        ) if int(candidate[column])
    ]
    return html.Details([
        html.Summary(f"{candidate['candidate_region_count']} nearby color regions detected"),
        html.Div(nearby, className="tags"),
        html.P(f"An automated scan of sheet {candidate['candidate_sheets']} counted patches of color around the modern point. "
               "Use the scan to check whether a patch sits inside a building. The numbers also include nearby lots and marks."),
    ], className="inline-detail")


def original_atlas_crop(row, era="1891"):
    x, y, w, h = (float(row[field]) for field in ("x_pct", "y_pct", "w_pct", "h_pct"))
    left, top = max(0, x - 4), max(0, y - 3)
    width = min(100, x + w + 4) - left
    height = min(100, y + h + 3) - top
    asset = f"service:gmd:gmd381m:g3814m:g3814hm:g3814hm_g05511{era}07:05511_07_{era}"
    bounds = f"{left:.2f},{top:.2f},{width:.2f},{height:.2f}"
    output_width = min(800, int(width * 50))
    return f"https://tile.loc.gov/image-services/iiif/{asset}-{row['sheet']}/pct:{bounds}/{output_width},/0/default.jpg"


def atlas_extraction_details(key, era, sheets):
    regions = explorer.regions[era].get(key, [])
    nearby = []
    for sheet, ((left, top, width, height), (x, y)) in sheets:
        x_pct = 100 * (left + x * width) / sheet.width
        y_pct = 100 * (top + y * height) / sheet.height
        page = sheet.number.zfill(5 if era == "1891" else 4)
        for row in explorer.atlas_labels[era].get(page, []):
            dx = float(row["x_pct"]) + float(row["w_pct"]) / 2 - x_pct
            dy = float(row["y_pct"]) + float(row["h_pct"]) / 2 - y_pct
            distance = (dx * dx + dy * dy) ** 0.5
            if distance <= 3.3:
                nearby.append((distance, row))
    labels = {}
    for _, row in sorted(nearby, key=lambda match: match[0]):
        labels.setdefault(row["text"].casefold(), row)
    if not regions and not labels:
        return None
    return html.Details([
        html.Summary("Text and color clues near this lot"),
        html.P(f"The modern point falls in {len(regions)} detected color region"
               f"{'' if len(regions) == 1 else 's'}. These are candidate outlines from the scan."),
        html.Ul([
            html.Li([html.Span(f"{row['tint_guess'].replace('_', '/').title()} · {row['material_hint']} "),
                     link(f"Sheet {row['sheet'].lstrip('0')} ↗", row["source_url"])])
            for row in regions[:8]
        ]) if regions else None,
        html.P("OCR suggestions from nearby marks. A number may refer to an address, a block, or a map symbol.") if labels else None,
        html.Ul([
            html.Li([html.Span(row["text"] + " "), link("Crop ↗", original_atlas_crop(row, era)), " · ",
                     link(f"Sheet {row['sheet'].lstrip('0')} ↗", row["source_url"])])
            for row in list(labels.values())[:12]
        ]) if labels else None,
    ], className="inline-detail")


def historical_details(key, era, row, point):
    matches = [record for record in explorer.by_lot.get(key, []) if record["era_year"] == era]
    sheets = explorer.covering_sheets(point, era)
    reviewed_rows = explorer.transcribed_1891.get(key, []) if era == "1891" else []
    if matches or reviewed_rows:
        children = [reading(record) for record in matches]
    elif sheets:
        titles = ", ".join(sheet.number for sheet, _ in sheets)
        children = [
            html.H3("Look at the old map"),
            html.P(f"The dot marks the modern lot on sheet {titles}. We haven’t written a reading for this spot yet."),
        ]
    else:
        children = [
            html.H3("Outside the aligned sheet coverage"),
            html.P("The modern address is available. Check the source atlas for neighboring sheets."),
        ]
    for reviewed in reviewed_rows:
        if any(record["place_name"].casefold() == reviewed["name"].casefold() for record in matches):
            continue
        children.append(html.Article([
            html.H3(reviewed["name"]), html.P(reviewed["notes"]),
            html.P(f"Modern reference: {reviewed['modern_reference']}"),
            html.Div([link("View the atlas sheet ↗", reviewed["source_url"]),
                      link("Check the modern reference ↗", reviewed["modern_source"])], className="evidence-links"),
        ], className="evidence"))
    for index, (sheet, (region, location)) in enumerate(sheets):
        has_curated_crop = any(record["record_id"] in CROPS and record["sanborn_sheet"] == sheet.number
                               for record in matches)
        if not has_curated_crop:
            scan = scan_image(sheet.image, sheet.width, region, f"Sheet {sheet.number} · Approximate modern parcel point",
                              "Historic scan around the modern parcel point", location)
            children.append(scan if index == 0 else html.Details([
                html.Summary(f"View overlapping sheet {sheet.number}"), scan,
            ], className="inline-detail"))
            if not matches and not reviewed_rows:
                children.append(link(f"Open full sheet {sheet.number} ↗", sheet.image))
    extraction = atlas_extraction_details(key, era, sheets)
    if extraction:
        children.append(extraction)
    if not extraction and era == "1951" and era not in explorer.extraction_sheets:
        candidate = candidate_details(key, era)
        if candidate:
            children.append(candidate)
    note = explorer.block_notes.get((row["PCLBLOCK"], era))
    if note:
        children.append(html.Details([
            html.Summary(f"Block {row['PCLBLOCK']} context"),
            html.P(note["notes"]),
        ], className="inline-detail"))
    if not sheets and not matches and not reviewed_rows:
        children.append(link("Browse the full atlas ↗", ARCHIVES[era]))
    return children


def place_identity(key):
    if key and key.startswith("block:"):
        return [html.P("Block overview", className="eyebrow"), html.H2(f"Block {key[6:]}")]
    row = explorer.lot(key)
    if row is None:
        return [html.H2("Hoboken overview"), html.P("Search an address or click a parcel to see its history.")]
    return [
        html.P(f"BLOCK {row['PCLBLOCK']}  /  LOT {row['PCLLOT']}", className="eyebrow"),
        html.H2(lot_label(row)),
        html.Button(f"← Block {row['PCLBLOCK']}", id={"type": "compare-this-block", "block": row["PCLBLOCK"]},
                    type="button", className="compare-block"),
    ]


def place_detail(key, era):
    if key and key.startswith("block:"):
        block = key[6:]
        keys = explorer.lots.index[explorer.lots["PCLBLOCK"] == block]
        checked = sum(era in written_eras(lot_key) for lot_key in keys)
        note = explorer.block_notes.get((block, era))
        return [
            html.H3(f"{len(keys)} modern lots"),
            html.P(f"{checked} lots have a written reading in {ERA_LABELS[era]}." if era != "today"
                   else "Switch years to see how many lots have a reading from the old maps."),
            html.P(note["notes"]) if note else None,
            html.P("Choose a parcel dot to see its details."),
        ]
    row = explorer.lot(key)
    if row is None:
        return [html.P("Switch eras to see how the city looks, or open the story tour to visit places from Hoboken’s history.")]
    point = explorer.point(key)
    if era == "today":
        children = modern_details(key, row)
    else:
        children = historical_details(key, era, row, point)
    nearby = explorer.nearby_stories(point)
    if nearby:
        children.append(html.Details([
            html.Summary(f"Nearby Hoboken stories ({len(nearby)})"),
            *[html.Article([html.H4(story["title"]), html.P(story["story"]),
                            link("Story source ↗", story["source_url"])]) for story in nearby],
        ], className="inline-detail"))
    return children


def scan_guide():
    return [
        html.P("Yellow often means wood frame. Pink often means brick or tile. Blue can mean concrete or block. "
               "Similar colors in both eras tell you about the mapped material; the building itself may have changed."),
        html.P("A crop keeps the original page angle. The overview rotates and fits the sheet using street crossings. "
               "Check the compass rose in the full scan. If roads drift near a seam, compare nearby intersections "
               "at lower opacity before trying to identify a building."),
        link("Library of Congress map key ↗", MAP_KEY),
    ]


def tour_setup():
    return [
        html.Div([html.H2("History tour"), html.Button("Back to map", id="tour-exit", type="button",
                                                          className="quiet-button")], className="tour-heading"),
        html.Div(id="tour-card", **{"aria-live": "polite"}),
        html.Div([
            html.Button("← Previous", id="tour-back", type="button"),
            html.Button("Next stop →", id="tour-next", type="button"),
        ], className="tour-nav"),
        html.Details([
            html.Summary(f"Choose a stop ({len(STORIES)})"),
            html.Ol([html.Li(html.Button(
                [html.Small(story["event_date"][:4]), html.Span(story["title"])],
                id={"type": "tour-jump", "index": index}, type="button",
            )) for index, story in enumerate(STORIES)], className="tour-index"),
        ], className="inline-detail"),
    ]


def story_locations(story):
    locations = STORY_EXTRAS.get(story["id"], {}).get("locations")
    if locations:
        return locations
    if story["latitude"] and story["longitude"]:
        return [{"label": story["current_address"] or story["location_as_documented"],
                 "lat": float(story["latitude"]), "lon": float(story["longitude"])}]
    return []


def tour_question(story, index):
    story_id = story["id"]
    choices = [{"label": story[f"choice_{choice.lower()}"], "value": choice} for choice in "ABC"]
    return [
        html.P(f"Stop {index + 1} of {len(STORIES)} · {story['event_date'][:4]}", className="eyebrow"),
        html.H3(story["title"]),
        html.Fieldset([
            html.Legend(story["question"]),
            dcc.RadioItems(id={"type": "tour-answer", "story": story_id},
                           options=[*choices, {"label": "Read the story", "value": "read"}],
                           inputClassName="quiz-radio"),
        ], id={"type": "tour-question", "story": story_id}, className="tour-quiz"),
        html.Div(id={"type": "tour-reveal", "story": story_id}, role="status"),
    ]


def tour_reveal(story, answer):
    correct = story["correct_choice"]
    feedback = "Correct." if answer == correct else f"The answer is {story[f'choice_{correct.lower()}']}."
    photo = STORY_EXTRAS.get(story["id"], {}).get("photo")
    locations = story_locations(story)
    return [
        html.P(feedback, className="tour-answer") if answer != "read" else None,
        html.Figure([
            html.Img(src=f"/stories/{photo['file']}", alt=photo["caption"]),
            html.Figcaption([photo["caption"], " · ", link(photo["credit"], photo["source"]),
                            " · ", link("License", photo["license"])] if photo.get("license") else
                            [photo["caption"], " · ", link(photo["credit"], photo["source"])]),
        ], className="story-photo") if photo else None,
        html.P(story["story"], className="tour-narrative"),
        html.Div([
            html.Button(f"↗ {place['label']}", type="button", className="story-stop",
                        **{"data-story-lat": place["lat"], "data-story-lon": place["lon"]})
            for place in locations
        ], className="story-stops") if locations else html.P(story["location_as_documented"], className="muted"),
        link("Read the source ↗", story["source_url"]),
    ]


def methods():
    linked_ids = {row["record_id"] for rows in explorer.by_lot.values() for row in rows}
    unmatched = [row for row in explorer.history.to_dict("records") if row["record_id"] not in linked_ids]
    return [
        html.H2("How we know"),
        html.H3("How to read a scan"),
        *scan_guide(),
        html.P("The extraction covers " + ", ".join(f"{count} pages for {ERA_LABELS[era]}"
                                                    for era, count in explorer.extraction_sheets.items()) +
               ". On a historic parcel card, scan extraction shows nearby OCR and detected color regions.")
        if explorer.extraction_sheets else None,
        html.Details([
            html.Summary("Search atlas text"),
            dcc.RadioItems(id="atlas-text-era", options=[{"label": ERA_LABELS[era], "value": era} for era in ERAS[:2]],
                           value="1891", inline=True, className="segmented"),
            html.P("Search checked labels and OCR suggestions. Open a crop to verify the text."),
            dcc.Input(id="atlas-text-search", type="search", placeholder="Try Fletcher or ferry house",
                      debounce=0.25, autoComplete="off"),
            html.Div(id="atlas-text-results", role="status"),
        ], className="inline-detail"),
        html.Ol([
            html.Li([html.Strong("Place the sheets. "), "Match labeled crossings on the scans to modern street coordinates. "
                     "Use a similarity or affine fit. Pier sheets with few surviving crossings carry more uncertainty. "
                     "The later layer is a 1906 atlas revised through April 1951, so some features predate 1951."]),
            html.Li([html.Strong("Check the fit. "), "Compare the projected crossings with known locations. "
                     "The independent check on the corrected 1891 sheet 8R improved from 6.7 m to 1.4 m RMS error."]),
            html.Li([html.Strong("Clean the parcel records. "), "Keep block and lot IDs as text so decimal IDs survive. "
                     "Group assessment rows by lot and retain the addresses listed on those rows."]),
            html.Li([html.Strong("Locate each address on the atlas. "), "Shapely checks which aligned sheet masks cover the "
                     "modern parcel point. Overlapping sheets stay visible as alternatives."]),
            html.Li([html.Strong("Read the map. "), "Record the printed name, address, use, construction, and floor count "
                     "when they can be tied to a modern lot. Color detections are saved as clues for review."]),
            html.Li([html.Strong("Read the map symbols. "), "A written reading gives details entered from the scan, "
                     "such as a school name or stories. A scan-only result shows the approximate modern location so you "
                     "can inspect the image yourself. A coverage gap means the loaded map sheets do not reach the point."]),
            html.Li([html.Strong("Compare the same lots. "), "Count a transition only where both eras give a single recorded use. "
                     "A single reading of a row of buildings can apply to several modern lots."]),
        ]),
        html.Details([
            html.Summary(f"Atlas readings without a definite modern lot ({len(unmatched)})"),
            *[html.Article([
                html.H4(f"{row['place_name']} · {ERA_LABELS[row['era_year']]}"),
                html.P(row["notes"]), link("Original Sanborn sheet ↗", row["source_url"]),
            ]) for row in unmatched],
        ], className="inline-detail"),
        html.Div([
            link("Sanborn map collection ↗", "https://www.loc.gov/collections/sanborn-maps/about-this-collection/"),
            link("NJ Office of GIS ↗", "https://www.nj.gov/njgin/edata/parcels/"),
        ], className="evidence-links"),
    ]


@server.route("/atlas/search")
def search_addresses():
    query = request.args.get("q", "").strip()[:100]
    normalized = explorer.normalize_address(query)
    if len(query) < 2 or not normalized:
        return jsonify([])

    # One lot can have more than one address in the assessment file.
    aliases = explorer.parcels.loc[
        explorer.parcels["search_name"].str.contains(normalized, regex=False, na=False)
    ].drop_duplicates(["key", "search_name"])
    if query in explorer.lots.index:
        lot = explorer.lots.loc[query]
        return jsonify([{"key": query, "label": lot_label(lot), "block": lot["PCLBLOCK"], "lot": lot["PCLLOT"]}])
    ranked = aliases.assign(
        exact=aliases["search_name"].eq(normalized),
        prefix=aliases["search_name"].str.startswith(normalized),
    ).sort_values(["exact", "prefix", "PROP_LOC"], ascending=[False, False, True], kind="stable")
    return jsonify([
        {"key": row["key"], "label": lot_label(row), "block": row["PCLBLOCK"], "lot": row["PCLLOT"]}
        for _, row in ranked.head(8).iterrows()
    ])


app.layout = html.Main([
    dcc.Store(id="selected-lot", data=DEFAULT_LOT),
    dcc.Store(id="map-pick"),
    dcc.Store(id="map-filter"),
    html.Div(id="map-sync", hidden=True),
    html.Div(id="dialog-sync", hidden=True),
    html.Div(id="tutorial-sync", hidden=True),
    html.Div(id="reset-sync", hidden=True),
    dcc.Store(id="story-step"),
    dcc.Store(id="story-point"),
    html.Div(id="search-sync", hidden=True),
    html.Div(id="place-scroll-sync", hidden=True),
    html.Div(id="tour-scroll-sync", hidden=True),
    html.Div(id="compare-block-sync", hidden=True),
    html.Header([
        html.Div([html.H1("What Was Here?"), html.Span("HOBOKEN ATLAS")], className="brand"),
        html.Div([
            html.Div([
                html.Label("Search Hoboken addresses", htmlFor="address-search", className="visually-hidden"),
                dcc.Input(id="address-search", type="text", placeholder="Find a Hoboken address",
                          autoComplete="off", maxLength=100),
                html.Button("×", id="address-clear", type="button", hidden=True,
                            **{"aria-label": "Clear and close address search"}),
            ], className="address-entry"),
            html.Div([
                html.Div(id="address-list", role="listbox", **{"aria-label": "Matching addresses"}),
                html.P(id="address-message", role="status"),
            ], id="address-matches", className="address-matches", hidden=True),
        ], className="address-area"),
        html.Div([
            html.Button("History tour", id="stories-open", type="button", className="quiet-button"),
            html.Button("?", id="methods-open", type="button", className="quiet-button", title="How we know",
                        **{"aria-label": "How we know"}),
        ], className="header-actions"),
    ], className="topbar"),
    html.Div([
        html.Section([
            html.Div([
                html.Button("Reset map", id="reset-map", type="button", className="reset-button"),
                html.Button("Use my location", id="use-my-location", type="button", className="reset-button"),
                html.Button("Start here", id="tutorial-open", type="button", className="reset-button"),
                dcc.RadioItems(id="basemap", options=[{"label": "Satellite", "value": "satellite"},
                                                       {"label": "Street", "value": "street"}],
                               value="satellite", inline=True, className="segmented"),
                html.Div([
                    html.Span(["Scan opacity ", html.Strong("80%", id="opacity-value")], className="panel-label"),
                    dcc.Slider(0, 100, 5, value=80, marks=None, id="opacity"),
                ], className="opacity-control"),
            ], className="map-top"),
            html.Div(id="atlas-map", className="atlas-map", **{"aria-label": "Interactive historic map"}),
            html.Div([
                html.Span("Opening map…", id="atlas-status", role="status"),
                html.Span(id="geo-status", role="status"),
                dcc.Checklist(id="show-extraction", options=[{"label": "Map outlines", "value": "show"}],
                              value=["show"], className="marker-filter extraction-legend"),
                dcc.Checklist(id="known-only", options=[{"label": "Written readings only", "value": "known"}],
                              value=[], className="marker-filter"),
                dcc.Checklist(id="show-nearby", options=[{"label": "Show nearby parcels", "value": "nearby"}],
                              value=[], className="marker-filter nearby-toggle"),
                html.Details([
                    html.Summary("Map key"),
                    html.Ul([
                        html.Li([html.I(className="legend-dot"), "Modern parcel point"], className="map-legend"),
                        html.Li([html.I(className="legend-dot documented"), "Checked atlas reading"], className="map-legend"),
                        html.Li([html.I(className="legend-dot extracted"), "Possible match from a scan"],
                                className="map-legend extraction-legend"),
                        html.Li([html.I(className="legend-dot selected"), "Selected parcel"], className="map-legend"),
                        html.Li([html.I(className="legend-dot block"), "Selected block"], className="map-legend"),
                    ]),
                ], className="map-key"),
            ], className="map-footer"),
        ], className="map-panel", **{"aria-label": "Hoboken atlas"}),
        html.Section([
            html.Div([
                html.Div(id="place-identity", children=place_identity(DEFAULT_LOT)),
                dcc.RadioItems(id="era", options=timeline_options(DEFAULT_LOT), value="1891",
                               className="place-timeline", inputClassName="era-radio"),
                html.Div(id="place-detail", className="place-detail", children=place_detail(DEFAULT_LOT, "1891"),
                         **{"aria-live": "polite"}),
            ], id="place-explore", className="place-stack"),
            html.Div(tour_setup(), id="tour-panel", className="tour-panel", hidden=True),
        ], className="place-card", **{"aria-label": "Selected parcel or story"}),
        html.Section([
            html.Div([
                html.H2("Compare the maps"),
                dcc.RadioItems(id="analysis-view", options=[
                    {"label": "Land use", "value": "changes"}, {"label": "Map coverage", "value": "coverage"},
                ], value="changes", className="segmented analysis-tabs", inline=True),
            ], className="compare-heading"),
            html.Details([
                html.Summary("What do these views count?"),
                html.P("Land use compares lots with one clear use in each atlas. Map coverage shows where a scan "
                       "overlaps a lot and how many of those lots also have written readings."),
            ], className="analysis-help"),
            html.Div([
                dcc.Dropdown(id="block-filter", options=sorted(explorer.lots["PCLBLOCK"].unique()),
                             placeholder="All modern blocks", className="analysis-filter"),
                dcc.Dropdown(id="use-filter", options=[{"label": value.title(), "value": value}
                                                      for value in sorted(explorer.history["land_use"].unique())],
                             placeholder="Any recorded use", className="analysis-filter"),
            ], className="compare-filters"),
            html.Div(id="comparison", className="comparison-results"),
        ], className="comparison", **{"aria-label": "Analyze parcel evidence"}),
    ], className="workspace"),
    html.Dialog([
        html.Form(html.Button("Close", type="submit", className="quiet-button"), method="dialog"),
        html.Div(methods(), className="dialog-content"),
    ], id="methods-dialog", **{"aria-label": "How we know"}),
    html.Dialog([
        html.Form(html.Button("Close", type="submit", className="quiet-button"), method="dialog"),
        html.Div([
            html.H2("Find out what was here"),
            html.Ol([
                html.Li([html.Strong("Start with an address. "), "Find an address or click a dot. Gold dots have written notes "
                         "from the selected year’s atlas. Hollow amber dots mark lots with a detected outline in the atlas you’re viewing. "
                         "Click an outline to open its scan crop and OCR candidates. Yellow ink on the scanned map is separate."]),
                html.Li([html.Strong("Switch years. "), "Choose 1891, c. 1951 or Today on the place card. "
                         "Use scan opacity to see where the old streets meet the modern ones."]),
                html.Li([html.Strong("Read what you can see. "), "Scan only means the sheet covers this point, "
                         "and there is no written note for the year. A tax class belongs to the modern record."]),
            html.Li([html.Strong("Look for change. "), "Land use compares lots with notes in both years. "
                         "Map coverage shows where each atlas reaches."]),
            ]),
            html.Button("Try 301 Bloomfield Street", id="tutorial-example", type="button", className="quiet-button"),
            html.Details([html.Summary("Read the colors and orientation"), *scan_guide()], className="inline-detail"),
        ], className="dialog-content"),
    ], id="tutorial-dialog", **{"aria-label": "How to explore the atlas"}),
])


@app.callback(
    Output("selected-lot", "data"),
    Input("map-pick", "data"),
    prevent_initial_call=True,
)
def select_lot(map_pick):
    if not map_pick:
        return no_update
    if map_pick.get("reset"):
        return None
    if map_pick.get("key") in explorer.lots.index:
        return map_pick["key"]
    if map_pick.get("block") in explorer.blocks:
        return f"block:{map_pick['block']}"
    if "lat" in map_pick and "lon" in map_pick:
        latitude, longitude = map_pick["lat"], map_pick["lon"]
        if not map_pick.get("blockOnly"):
            lot = explorer.nearby_lot(latitude, longitude)
            if lot:
                return lot
        point = Point(longitude, latitude)
        for block, geometry in explorer.blocks.items():
            if geometry.covers(point):
                return f"block:{block}"
    return no_update


@app.callback(Output("place-identity", "children"), Output("era", "options"),
              Input("selected-lot", "data"))
def render_identity(key):
    return place_identity(key), timeline_options(key)


@app.callback(Output("place-detail", "children"), Input("selected-lot", "data"), Input("era", "value"))
def render_place(key, era):
    return place_detail(key, era)


def chart_bar(label, count, maximum):
    return html.Li([
        html.Span(label),
        html.Span(html.I(style={"width": f"{count / maximum:.1%}"}), className="bar-track", **{"aria-hidden": "true"}),
        html.Strong(f"{count:,}"),
    ], className="chart-row")


def use_changes(block, use):
    changes = explorer.comparisons(block, use)
    total = sum(changes.values())
    if not total:
        return html.P("No lots in this selection have one recorded use in each atlas.")
    changed = sum(count for (old, new), count in changes.items() if old != new)
    maximum = max(changes.values())
    return [
        html.Div([
            html.Span([html.Strong(changed), " changed use"]),
            html.Span([html.Strong(total - changed), " kept the same use"]),
            html.Span([html.Strong(total), " lots compared"]),
        ], className="comparison-facts"),
        html.P("Recorded uses on the same modern lots, from 1891 to c. 1951.", className="comparison-note"),
        html.Ul([
            chart_bar(f"{old.title()} → {new.title()}", count, maximum)
            for (old, new), count in changes.most_common()
        ], className="comparison-chart", **{"aria-label": "Recorded uses in 1891 and 1951"}),

    ]


def atlas_coverage(points):
    total = len(points)
    if not total:
        return html.P("No matching parcels. Clear a filter to see atlas coverage.")
    groups = []
    for era in ERAS[:2]:
        scanned = sum(era in point.get("scans", []) for point in points)
        written = sum(era in point["eras"] for point in points)
        groups.append(html.Section([
            html.H3(ERA_LABELS[era]),
            html.Div([
                html.Div([html.Strong(f"{scanned:,} / {total:,}"), html.Span(" with an aligned scan")]),
                html.Meter(value=str(scanned), min=0, max=total,
                           **{"aria-label": f"{ERA_LABELS[era]} aligned scan coverage"}),
            ], className="coverage-meter"),
            html.P([html.Strong(f"{written:,}"), " have a written reading"], className="coverage-count"),
        ], className="coverage-group"))
    return [
        html.P(f"Coverage for {total:,} selected modern lots", className="comparison-total"),
        html.P("A scan covers a modern parcel point. A written reading records what the map shows there.",
               className="comparison-note"),
        html.Div(groups, className="coverage-grid"),
    ]


@app.callback(
    Output("comparison", "children"), Output("map-filter", "data"),
    Input("block-filter", "value"), Input("use-filter", "value"), Input("analysis-view", "value"),
    Input("selected-lot", "data"),
)
def compare(block, use, view, key=None):
    if not block and key and key.startswith("block:"):
        block = key[6:]
    keys = sorted(explorer.search(block=block, use=use).index) if block or use else None
    if view == "coverage":
        selected = set(keys) if keys is not None else None
        points = [point for point in point_records() if selected is None or point["key"] in selected]
        return atlas_coverage(points), keys
    return use_changes(block, use), keys


@app.callback(
    Output("story-step", "data"),
    Input("stories-open", "n_clicks"), Input("tour-exit", "n_clicks"),
    Input("tour-back", "n_clicks"), Input("tour-next", "n_clicks"),
    Input({"type": "tour-jump", "index": ALL}, "n_clicks"),
    Input("map-pick", "data"), State("story-step", "data"),
    prevent_initial_call=True,
)
def select_story(_open, _exit, _back, _next, _jump, map_pick, index):
    trigger = ctx.triggered_id
    if trigger == "stories-open":
        return 0 if index is None else index
    if trigger == "tour-exit":
        return None
    if trigger == "map-pick" and map_pick:
        return None
    if index is None:
        return no_update
    if isinstance(trigger, dict):
        return trigger["index"]
    if trigger == "tour-back":
        return max(0, index - 1)
    if trigger == "tour-next":
        return min(len(STORIES) - 1, index + 1)
    return no_update


@app.callback(
    Output("tour-panel", "hidden"), Output("place-explore", "hidden"), Output("tour-card", "children"),
    Output("story-point", "data"), Output("tour-back", "disabled"), Output("tour-next", "disabled"),
    Input("story-step", "data"),
)
def render_tour(index):
    if index is None:
        return True, False, [], None, True, True
    story = STORIES[index]
    location = {"id": story["id"], "locations": story_locations(story)}
    return False, True, tour_question(story, index), location, index == 0, index == len(STORIES) - 1


@app.callback(Output({"type": "tour-reveal", "story": MATCH}, "children"),
              Output({"type": "tour-question", "story": MATCH}, "hidden"),
              Input({"type": "tour-answer", "story": MATCH}, "value"),
              State({"type": "tour-answer", "story": MATCH}, "id"), prevent_initial_call=True)
def answer_story(answer, control):
    if not answer:
        return "", False
    return tour_reveal(STORIES_BY_ID[control["story"]], answer), True


app.clientside_callback(
    """function(key, filter, era, base, opacity, pointMode, story, extraction, nearby) {
        window.renderHobokenAtlas?.(key, filter, story ? "today" : era, base, opacity, pointMode.includes("known"), story, extraction.includes("show"), nearby.includes("nearby"));
        return [window.dash_clientside.no_update, opacity + "%"];
    }""",
    Output("map-sync", "children"), Output("opacity-value", "children"),
    Input("selected-lot", "data"), Input("map-filter", "data"), Input("era", "value"),
    Input("basemap", "value"), Input("opacity", "value"), Input("known-only", "value"), Input("story-point", "data"),
    Input("show-extraction", "value"), Input("show-nearby", "value"),
)


app.clientside_callback(
    """function(clicks) {
        const dialog = document.getElementById("methods-dialog");
        if (clicks && !dialog.open) dialog.showModal();
        return window.dash_clientside.no_update;
    }""",
    Output("dialog-sync", "children"), Input("methods-open", "n_clicks"),
    prevent_initial_call=True,
)


app.clientside_callback(
    """function(open, example) {
        const dialog = document.getElementById("tutorial-dialog");
        if (window.dash_clientside.callback_context.triggered_id === "tutorial-example") {
            dialog.close();
            window.dash_clientside.set_props("era", {value: "1891"});
            window.dash_clientside.set_props("map-pick", {data: {key: "202-1", time: Date.now()}});
        } else if (open && !dialog.open) {
            dialog.showModal();
        }
        return window.dash_clientside.no_update;
    }""",
    Output("tutorial-sync", "children"), Input("tutorial-open", "n_clicks"), Input("tutorial-example", "n_clicks"),
    prevent_initial_call=True,
)


app.clientside_callback(
    """function(clicks) {
        if (clicks) window.resetHobokenMap?.();
        return window.dash_clientside.no_update;
    }""",
    Output("reset-sync", "children"), Input("reset-map", "n_clicks"), prevent_initial_call=True,
)


app.clientside_callback(
    """function(detail) {
        document.getElementById("place-detail")?.scrollTo({top: 0});
        return window.dash_clientside.no_update;
    }""",
    Output("place-scroll-sync", "children"), Input("place-detail", "children"),
    prevent_initial_call=True,
)

app.clientside_callback(
    """function(key) {
        window.mountAtlasSearch?.();
        return window.dash_clientside.no_update;
    }""",
    Output("search-sync", "children"), Input("selected-lot", "data"),
)


app.clientside_callback(
    """function(clicks) {
        const id = window.dash_clientside.callback_context.triggered_id;
        if (id && clicks.some(Boolean)) {
            window.dash_clientside.set_props("map-pick", {data: {block: id.block, time: Date.now()}});
        }
        return window.dash_clientside.no_update;
    }""",
    Output("compare-block-sync", "children"), Input({"type": "compare-this-block", "block": ALL}, "n_clicks"),
    prevent_initial_call=True,
)

app.clientside_callback(
    """function(content) {
        document.getElementById("tour-panel")?.scrollTo({top: 0});
        return window.dash_clientside.no_update;
    }""",
    Output("tour-scroll-sync", "children"), Input("tour-card", "children"),
    prevent_initial_call=True,
)

@app.callback(Output("atlas-text-results", "children"),
              Input("atlas-text-search", "value"), Input("atlas-text-era", "value"))
def search_atlas_text(query, era="1891"):
    term = " ".join((query or "").casefold().split())
    if len(term) < 2:
        return []
    reviewed = [
        row for row in (explorer.reviewed_1891 if era == "1891" else [])
        if term in " ".join((row["name"], row["printed_label"], row["notes"])).casefold()
    ]
    suggestions = [
        row for rows in explorer.atlas_labels[era].values() for row in rows if term in row["text"].casefold()
    ]
    suggestions.sort(key=lambda row: (row["ocr_model"] != "Vision accurate", -float(row["ocr_confidence"])))
    seen = {}
    for row in suggestions:
        seen.setdefault((row["sheet"], row["text"].casefold()), row)
    if not reviewed and not seen:
        return html.P("No matching transcription or OCR suggestion.")
    results = [
        (row["name"], "Checked against the scan", row) for row in reviewed[:8]
    ] + [(row["text"], "OCR suggestion", row) for row in list(seen.values())[:12]]
    return html.Ul([
        html.Li([html.Strong(label), f" · {status} · ",
                 link("Crop ↗", original_atlas_crop(row, era)), " · ",
                 link(f"Sheet {row['sheet'].lstrip('0')} ↗", row["source_url"])])
        for label, status, row in results
    ])
