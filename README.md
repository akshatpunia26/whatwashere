# What Was Here

The idea is to look up a place in Hoboken and see what we can find about it on the old maps. We use the 1891 Sanborn atlas, an atlas updated through April 1951, and modern New Jersey parcel records.

## Python dashboard

You'll need Python 3.12 or later. Run these from the project folder.

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python app.py
```
Open [the dashboard](http://127.0.0.1:8050). It starts at 301 Bloomfield Street. Search for an address or click a lot, then switch between **1891**, **c. 1951**, and **Today**. The maps and scan images need an internet connection.

- Tap a block to see its lots, then choose a parcel for its details. **Use my location** can do the lookup if you’re in Hoboken.
- **Land use** compares lots with a recorded use in both atlases. **Map coverage** shows how many lots have scans or written readings.
- **Start here** walks through the controls. The **?** button explains the maps and lets you search their text. **History tour** has eight stops in date order, with one question and a sourced story at each stop.

## Tests

With the virtual environment active, run the tests from the project folder.

```bash
python -m pytest
```

## Map viewer (Next.js)

The public map viewer runs in a second terminal.

```bash
npm install
npm run dev
```
Open [the map viewer](http://localhost:3000).

## Folders

| Folder | What is in it |
| --- | --- |
| `dashboard/` | Dash layout, parcel lookup, and atlas logic. `app.py` at the project root starts it. |
| `data/` | Parcel records, stories, and the atlas extraction tables. [Data files](data/README.md) |
| `research/` | Building readings, sheet inventory, and map alignment work. [Research notes](research/README.md) |
| `scripts/` | Scripts for downloading parcels and rebuilding data and map files. |
| `tests/` | Checks for parcel search, the explorer, and the research files. |
| `app/` | The Next.js map viewer. |
| `public/maps/`, `public/data/` | Map alignments and geographic files used by the apps. |
