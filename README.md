# What Was Here
This is our Python project for looking at Hoboken parcel data with maps from 1891 and 1951. The parcel CSV is from the New Jersey Office of GIS. We only have two historical block records so far and will add more as we read more map sheets.

## Python dashboard
Run the Python app with these commands:
```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python app.py
```
Then open http://127.0.0.1:8050 in a browser.

## Tests
There are 14 tests. Five check the parcel CSV, filters, and coordinates (`tests/test_dashboard.py`). Nine check the research data and the map files (`tests/test_research.py`). Run them with:
```bash
source .venv/bin/activate
python -m pytest
```

## Map viewer (Next.js)
This shows the Sanborn sheets on top of today's map. Run it in another terminal with:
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
| `data/` | The parcel CSV and the historical block records. |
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
