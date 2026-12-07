# Hoboken data

Here's a short summary of the data files we have for What Was Here and what each row means.

| File | What's in it |
| --- | --- |
| [`hoboken_parcels.csv`](hoboken_parcels.csv) | These are modern property records from the New Jersey Office of GIS. There can be several condo records on the same parcel, so counting the rows can count the same lot more than once. |
| [`historical_blocks.csv`](historical_blocks.csv) | This has two summaries for what's now Block 190, one from the 1891 map and one from the later atlas revised through 1951. Dash shows these as block notes when you select a lot in that block. |
| [`hoboken_stories.csv`](hoboken_stories.csv) | This is where the local history, trivia questions, answers and sources are. Rows labeled `playable` have quiz questions ready. Some stories have coordinates for a pin and some only have a general location. |
| [`sanborn_lot_evidence.csv`](sanborn_lot_evidence.csv) | Each row is a modern lot in one of the two map eras. The color regions came from scanning the images automatically, so the counts are estimates. `observation_ids` link that lot to checked entries in the building CSV when we have them. |
| [`historical_buildings.csv`](../research/historical_buildings.csv) | These are the observations checked against the Sanborn sheets. We saved the map label and source, plus the modern lot when we could match it. |

Some things to keep in mind:

- We match property records by block and lot. Lot IDs like `11.02` are kept as text so the ID stays the same.
- If there’s nothing recorded for one year, it means we don't have a reading for that lot yet. We call a lot vacant when the map shows it that way.

## What came from the atlas scans

The 1891 atlas has 28 sheets scanned in halves. `0008L` is the left half of sheet 8. The later atlas has 56 numbered sheets. Five are still searchable as scans and have no map alignment.

| Files | What's in them |
| --- | --- |
| [1891 sheets](sanborn_1891_sheets.csv), [1951 sheets](sanborn_1951_sheets.csv) | One row per scan with the source, image size, and extraction totals. |
| [1891 text](sanborn_1891_text.csv), [1951 text](sanborn_1951_text.csv) | Text picked up by OCR and where it appears on the page. A number might be an address, a block number, or a mark on the map. |
| [1891 regions](sanborn_1891_regions.csv), [1951 regions](sanborn_1951_regions.csv) | Color outlines and possible lot matches. A match means the modern parcel point lands inside an outline. Map coordinates are stored as longitude then latitude in WKT. |
| [1891 sheet review](sanborn_1891_sheet_review.csv) | Notes on what each sheet shows, including sheets that mostly cover water or rail corridors. |
| [1891 checked readings](sanborn_1891_reviewed.csv) | Labels read against the original scan, plus a modern address or lot where there was enough evidence to match one. |

Dash shows the color outlines under **Map outlines** and the text under **? → Search atlas text**. Open the scan to check an OCR result or a material suggested by color. The building log supplies the use-change comparison. [Sanborn map key](https://guides.loc.gov/fire-insurance-maps/sanborn-interpreting)

The stories use `public/data/story-extras.json` for extra stops and photo credits. The images live in `public/stories/` so both apps can use them.

## Rebuilding the extraction

`scripts/extract_sanborn_1891.py` works for both atlases. It takes a folder of JPEGs named by sheet, such as `0008L.jpg` or `0019.jpg`, plus a `--work` output folder. Use `--era 1951` for the later atlas. Extraction needs OpenCV, Pillow, and macOS Vision through PyObjC. Dash can use the saved CSVs on its own.

The saved results combine tiled OCR (`--rotations 0 90 180 270`) with a full-page pass (`--full-sheet --accurate --rotations 0 90`). Give the full-page pass its own `--work` folder, then pass that folder to the tiled run with `--supplement`.
