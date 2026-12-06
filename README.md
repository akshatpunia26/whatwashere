# What Was Here

The idea of this project is to look up a place in Hoboken and see what we can find about it on the old maps. We have the 1891 Sanborn atlas, another atlas updated through April 1951, and property records for Hoboken today. [The data README](data/README.md) explains what’s in each file.

## Python dashboard
You'll need Python 3.12 or later. From the project folder, run:
```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python app.py
```
Then open http://127.0.0.1:8050 in a browser.

You can start by picking Block 190 and searching for Bloomfield Street. You'll see the current parcel records and the two map summaries we have for that block.

## Tests
We have 14 tests that check the parcel data, filters, coordinates and historical map files. To run them:
```bash
source .venv/bin/activate
python -m pytest
```

## Map viewer (Next.js)
The website lets you switch between the old sheets and today's map. You can run it in a second terminal:
```bash
npm install
npm run dev
```
Then open http://localhost:3000 in a browser.

The sheets are placed by two files in `public/maps/`: `1891.json` (all 56 pages of the 1891 atlas) and `later.json` (the 1906 to April 1951 atlas, 52 sheets placed). Later sheets 1, 9, 13, 14 and 50 are not placed yet.

## Folders
| Folder | What is in it |
| --- | --- |
| `dashboard/`, `app.py` | The Dash app. |
| `data/` | Parcel records, block summaries, stories, and lot-level evidence. |
| `public/maps/` | The georeferenced map files the viewer loads. |
| `research/` | Sheet inventory, list of alignment problems, the building log (`historical_buildings.csv`), georeferencing inputs and results, and screenshots. `research/README.md` explains each file. |
| `scripts/` | The scripts that build the research files and the map files (below). |
| `tests/` | The pytest files. |

## Scripts
Run all of these from the repo root with the virtual environment on.

| Command | What it does |
| --- | --- |
| `python scripts/fit_remaining_sheets.py` | Fits each remaining Sanborn page from its control points. Writes one annotation per page and an accuracy report to `research/georeferencing/`. |
| `python scripts/merge_remaining_sheets.py` | Adds those pages to `public/maps/1891.json` and `later.json`. Run the fit script first. It is safe to run again. |
| `python scripts/fit_georeference.py` | Fits the corrected 1891 sheet 8R. |
| `python scripts/build_inventory.py` | Rebuilds `research/sheet_inventory.csv` and `remaining_alignment_issues.csv`. |
| `python scripts/build_historical_buildings.py` | Rebuilds `research/historical_buildings.csv`. Edit the rows in the script, not the CSV. |
| `python scripts/validate_research.py` | Checks the research files. It should print `PASS`. |

`scripts/parcel_fetcher.py` downloads the parcel data.
