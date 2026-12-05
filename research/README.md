# What Was Here? (Hoboken): solutions for the 31 Oct 2026 to-do list

Prepared 15 Nov 2026 for Victor Komolafe and Akshat Punia (AAI 551 group project).
Nothing on the live site, the Allmaps annotations or the GitHub repo was changed. This folder only contains the deliverables to review and commit.

## The project

**What Was Here?** is an interactive history of Hoboken. A user types an address or clicks the map and sees what stood there in **1891**, around **1951**, and **today**. The app also shows how land use changed across the city: what was industrial, what turned residential, what survived and what is gone.

The project combines three datasets:

1. **Sanborn fire-insurance atlases** from the Library of Congress (public domain):
   - the 1891 Sanborn-Perris atlas (vol. 7, 28 sheets scanned as 56 left and right pages);
   - the 1906 atlas, corrected with paste-over slips through April 1951 (56 sheets plus "skeleton" outline pages).

   Each sheet records every building's footprint, material (by colour), number of stories, use, and house numbers.
2. **NJ MOD-IV / parcels composite** (NJOGIS). It gives today's block, lot, address, property class, assessor description and year built. Owner fields are deliberately excluded.
3. **A historical buildings log** that the group builds by reading the maps, one row per building per era.

The public prototype (https://what-was-here-beta.vercel.app/) is built with Next.js, Leaflet and Allmaps. It lays the two atlases over a modern basemap using mapsnap-generated georeference annotations, with an era toggle (1891 / Later Atlas / Today) and an opacity slider.

The Python side of the project (required modules: Dash, pandas, Shapely) organises, checks and spatially links the historical records. It also feeds an internal quality-control dashboard.

The pilot area runs 10–20 blocks along Washington Street, starting with **Block 202** (Washington, Bloomfield, 3rd and 4th Streets). Hoboken's block numbers are the same on both Sanborn atlases and on today's tax map, which makes linking straightforward.

## What is in this folder

```
research/
├── sheet_inventory.csv              Task 1 – 5 problem sheets with sources, evidence, priority
├── remaining_alignment_issues.csv   every other unplaced / low-confidence page (47 rows)
├── historical_buildings.csv         Task 3 – 28 observations (1891 + ~1951): Blocks 202 and 203, St. Peter & Paul, Hudson Square
├── georeferencing/
│   ├── corrected_sheet.json             Task 2 – Allmaps Georeference Annotation (LOC IIIF image)
│   ├── corrected_sheet_chronoscope.json same fit, targeting the image copy the prototype already uses
│   └── gcp_validation.csv               control points + independent check points, error before/after
└── screenshots/
    ├── sheet_1891_8R_before.jpg            current fit vs OpenStreetMap street centrelines
    ├── sheet_1891_8R_after.jpg             corrected fit, same view
    ├── sheet_1891_8R_after_in_allmaps_viewer.jpg   corrected_sheet.json loaded in viewer.allmaps.org
    ├── sheet_1891_8R_control_points.jpg    where the 6 GCPs and 4 check points are on the sheet
    └── prototype_current_1891_view.jpg     the live prototype as of 15 Nov (gaps visible)
requirements.txt              numpy, pandas, shapely
scripts/
├── fit_georeference.py        rebuilds the two JSON files + gcp_validation.csv
├── build_inventory.py         rebuilds sheet_inventory.csv + remaining_alignment_issues.csv
├── build_historical_buildings.py
└── validate_research.py       checks the CSVs and round-trips records through the georeference
```

Install the libraries once with `pip install -r requirements.txt` from the repo's top folder (it already lists pandas and Shapely; numpy was added). Then run `python scripts/validate_research.py` from the repo's top folder. It prints `PASS` when every check succeeds.

The scripts use the two processing modules named in the Project Module Exploration doc:
- **pandas** reads and writes every table (`read_csv`, `to_csv`), runs the column checks in `validate_research.py`, and prints summaries with `groupby` and `crosstab`.
- **Shapely** handles the geometry. `fit_georeference.py` uses `Point.distance` for the errors and `affine_transform` to place the sheet's mask polygon on the ground. `validate_research.py` uses `box(...).contains` for the Hoboken check and `Polygon.contains` to confirm each sheet-8R building falls inside the corrected sheet, both on the ground and back on the scan.

## Task 1: review historical maps → `sheet_inventory.csv`

I read the prototype's own annotation files (`/maps/1891.json` and `/maps/later.json`, mapsnap run corpus-v2.2, 24 Oct 2026) and transformed every page's outline onto the map. I then checked each one in three ways:

- **Scale:** a correct page is about 0.20 m per pixel.
- **Rotation:** correct 1891 pages sit at 76–78°.
- **Coverage:** I compared the 1891 and later-atlas coverage on a 20 m grid to find holes.

Coverage summary: 44 of 56 pages are placed for 1891, and 44 of 85 images for the later atlas. The later-atlas count includes title, index and skeleton pages.

The five sheets in the inventory:

| ID | Sheet | Problem | Priority |
|---|---|---|---|
| SI-01 | 1891 sheet 8 right | Misaligned. The fit uses 2 GCPs on the same street, so errors reach 8–9 m at Washington/Bloomfield (Block 202) and 12.5 m at Garden St. | **1 – fixed in Task 2** |
| SI-02 | 1891 sheet 28 right | Misplaced about 0.94 km away, at half scale and 13° off. Leaves a 2.4 ha hole. | 2 |
| SI-03 | 1891 sheet 3 left | Twisted about 20° (rotation 97° vs 76–78°). | 3 |
| SI-04 | 1891 sheet 7 left | Missing. This is the south end of Washington St at Hudson Place. With 1L it leaves a 12.7 ha hole around Hoboken Terminal. | 2 |
| SI-05 | Later atlas sheets 4 and 5 | Missing waterfront sheets. They leave a 12.5 ha hole that only the later layer has. | 3 |

`remaining_alignment_issues.csv` lists everything else: 12 unplaced 1891 pages, 12 low-confidence 1891 fits, 15 unplaced later pages and 8 low-confidence later fits. This is the "documented list of remaining map-alignment issues" from the end-of-week target.

## Task 2: correct map alignment → `corrected_sheet.json`

**Sheet:** 1891 sheet 8, right page (LOC image 18). It contains pilot Block 202.

**Control points:** six street-centre intersections spread over the whole sheet: Garden, Washington and River Sts at 4th and 5th Sts. Each was read on the scan and matched to OpenStreetMap centreline nodes.

**Check points:** four more intersections (Bloomfield and Hudson at 4th and 5th) were kept out of the fit and used only to test it.

**Transformation:** polynomial order 1 (affine). Allmaps' default is also order 1.

| | Before (current mapsnap fit) | After |
|---|---|---|
| RMS error, all 10 intersections | 7.2 m | 1.2 m |
| Worst intersection | 12.5 m (Garden & 4th) | 2.1 m (Hudson & 4th) |
| RMS on independent check points | 6.7 m | **1.4 m** |

I loaded the annotation in viewer.allmaps.org to confirm it renders correctly (see `sheet_1891_8R_after_in_allmaps_viewer.jpg`).

**Where it lands:** I pushed the parcel coordinates of every building record on this sheet back through the new fit, and each one lands on its own lot on the scan. This is part of `validate_research.py`.

**Mask:** the map area kept runs from Garden St to the south side of River St, and from the left page edge to just past 5th St. The blank outlines of sheet 9 beyond 5th St are dropped so they don't cover sheet 9.

**To use it in the prototype (when you decide to):** in `public/maps/1891.json`, replace the item whose label ends in `sanborn05511_007 p8R` with the contents of `corrected_sheet_chronoscope.json`. That file targets the same image service the site already uses. `corrected_sheet.json` is the same fit pointed at the Library of Congress IIIF server, for opening in the Allmaps Editor.

## Task 3: extract historical building information → `historical_buildings.csv`

There are 15 observations around Washington, Bloomfield and 3rd–4th Streets: 12 from 1891 and 3 from the later atlas (sheet 17, LOC image 26). They were read at full resolution on the LOC scans.

**Update 5 Dec 2026:** 12 more records were added (9 from 1891, 3 from the later atlas), so the log had 27. A 28th record (HB-1951-107, the 5-story building on the Odd Fellows Hall site) was added later the same day. The log now has 21 records from 1891 and 7 from the later atlas. They cover Block 203 (4th–5th St, Bloomfield to Washington), St. Peter & Paul Church on Hudson St, and Hudson Square. Block 203 was read on 1891 sheet 8R and later sheet 17. On this block the old house numbers sit 236 below the new ones on Bloomfield and 240 below on Washington (for example old 173 = 409 Bloomfield).

Each record is cross-checked against today's parcel record. That gives a parcel number, the assessor's description and coordinates for every row.

The first 14 columns match `historical_places_sample.csv`, so the rows can be appended to the shared log. The extra columns are:

- historical address, including the pre-renumbering house numbers printed on the 1891 sheets;
- Sanborn block;
- sheet date;
- the exact map labels;
- today's parcel and assessor fields;
- confidence;
- notes.

Highlights for the app:
- **Lost:** the Belvedere Hotel (River & 4th) is now a 25-story tower. The corner house at 301 Bloomfield is gone: the later atlas shows an empty lot, and a school was built there in 2002.
- **Converted:** the Park Hotel (Hudson & 4th) is now apartments; the assessor gives 1870 for the building. The 5-story brick rows at 318–322 Washington got shops on the ground floor by ~1951.
- **Survived:** the four 3-story frame houses at 303–309 Bloomfield appear on all three layers. So do the 4-story brick row at 330–334 Washington and the frame house at 315 Bloomfield.
- **Block 203, survived:** the 4-story brick building at 408 Washington, the 4-story frame apartment building at 409 Bloomfield, the 3-story frame building at 406 Washington and the 3-story brick corner building at 423 Bloomfield all keep their story count and material in all three eras.
- **Block 203, changed:** the 3-story brick building at 410 Washington was replaced by a 5-story one before 1951. The 3-story brick house at 407 Bloomfield became an electrical-fittings factory by 1951 and is residential again today. The Odd Fellows Hall (412 Washington, built 1852) was replaced by a 5-story building with a store by 1951; the site is condos today.
- **Hudson St:** the small 1891 St. Peter & Paul church at 402 Hudson was replaced by the large church dedicated in 1929. Hudson Square, an empty labelled square in 1891, is still open space as Stevens Park.

Two findings matter for the data pipeline:
- **Assessor year built is often a placeholder.** Most Block 202 parcels say 1900, 1901 or 1910, but the 1891 map already shows those buildings. Use `YR_CONSTR` only as a hint, as the data exploration doc planned.
- **The 1891 sheets print two house numbers per lot**, the new one above the old one (for example `301` over `125`). Match on the new number.

### Reading the symbols

These follow the LOC Sanborn collection notes and the key printed on the 1934 index sheet:

- **Colours:** pink = brick, yellow = frame (wood), grey = iron, olive/brown = fire-proof.
- **Numbers** give the number of stories. A **B** after the number means basement, so "3B" = 3 stories plus basement.
- **Use labels:** D = dwelling, F = flats, S = store. Big buildings are named in full.
- **Other symbols:** ⊠ = brick chimney; "AS" = automatic sprinklers.
- **Uncertain:** the small letters under the 1891 story numbers (t, g, sh, dots) appear to be roof-covering codes. They are recorded only in `map_labels`, not interpreted, until someone checks the 1891 key. The teal/blue on 1891 outbuildings is also not interpreted. On 20th-century sheets blue means concrete, but on 19th-century sheets it usually means stone.

### Suggested schema changes

- Add `unverified` to the `status_today` list. It is used where the map and today's parcel disagree and a site visit is needed.
- Add `open space` to the land-use list, for Hudson Square (now Stevens Park). Until then HB-1891-121 uses `civic`.

## Task 4: organise and share results

The `research/` folder above follows the requested layout. This is now in the repo. To commit it:

```
git checkout victor
git add research/ scripts/ requirements.txt
git commit -m "Research: sheet inventory, corrected 1891 sheet 8R, Block 202 building log"
git push origin victor     # then open a PR into main so the other teammate reviews
```

No large map images are included; the scans are referenced by IIIF URL. The screenshots are small JPGs.

## End-of-week target

- One corrected historical sheet: **done** (1891 sheet 8R).
- 10–15 verified historical observations: **done** (28 by 5 Dec 2026).
- A documented list of remaining map-alignment issues: **done**.

### Suggested next steps

1. Re-fit 7L (south end of Washington St) and 28R the same way.
2. Visit the one remaining `unverified` record, HB-1891-106 (316 Washington St, the photographer's studio). The museum confirms the photography use since the 1860s, but nothing found describes today's building. The Odd Fellows Hall (HB-1891-113) was settled on 5 Dec from the 1951 sheet and listing records, though no source states the demolition outright. The Baptist church (HB-1891-109) and School No. 1 (HB-1891-110) were settled from published sources on 5 Dec 2026.
3. ~~Extend the log to Block 203~~ **done 5 Dec 2026** (HB-1891-113 to 119, HB-1951-104 and 105). Still to do: the 5th St and 4th St frontage lots and the small rear buildings on Block 203.
4. ~~Log St. Peter & Paul and Hudson Square~~ **done 5 Dec 2026** (HB-1891-120, HB-1891-121, HB-1951-106). The church parcel is not in `data/hoboken_parcels.csv`, so its position comes from the corrected 8R fit.
5. Extend the log to the next blocks along Washington St.

## Update 28 Nov 2026: the remaining sheets

Akshat asked for the remaining sheets. They are now in the app's map files, `public/maps/1891.json` and `public/maps/later.json`.

**1891 atlas: all 56 pages are now placed.**
- **Added (11 pages):** 1L, 3R, 4L, 4R, 5L, 5R, 6L, 6R, 7L, 21R and 24R.
- **Re-fitted (4 pages):** 1R, 3L, 8R and 28R, replacing mapsnap's fits.
  - 28R had been about 0.9 km off at half scale.
  - 3L had been twisted about 20°.
  - 8R now uses the corrected fit from 15 Nov.

**Later atlas (to 1951): 8 pages added.** These are sheets 4, 5, 7, 8, 10, 11, 12 and the left panel of 53.

**How each sheet was placed** (`scripts/fit_remaining_sheets.py`):
- **Street crossings:** street-centre intersections read on the scan and matched to OpenStreetMap. The quoted error is *leave-one-out*: each point is predicted from a fit that leaves it out. Where a street no longer exists, the point is where today's street lines would cross, and the sheet's note says so.
- **One crossing + atlas scale and rotation:** used where only one or two crossings survive. The later atlas is very consistent: 31 well-placed sheets have a median scale of 0.206 m/px and rotation of −13.06°, with the middle half within ±0.2°. The waterfront sheets are drawn turned a quarter turn, so their rotation is the atlas value plus 90°.
- **Chained:** pier sheets with no streets at all are placed from a neighbouring sheet, using features both sheets show. These are marked approximate.

Two independent checks:
- **Castle Point (1891):** 3R/4L/4R placed from the south and 5L placed from the north agree within about 6 m along the river.
- **Sheet 10 (later atlas):** its own Hudson St line falls within 0.5–0.7 m of today's Hudson St.

The per-sheet results are in `georeferencing/remaining_sheets_report.csv`, and the inputs are in `georeferencing/remaining_sheets_gcps.json`. Overlay checks (each sheet drawn over today's streets) are in `screenshots/remaining_sheets/`.

| Accuracy | Pages |
|---|---|
| Within about 1–3.5 m (3+ crossings, leave-one-out) | 1891: 1R, 5R, 7L, 21R · later: 5, 11, 53 |
| 2 crossings, no independent check | 1891: 3L, 24R, 28R · later: 4, 7 |
| 1 crossing + atlas scale/rotation | later: 8, 12 |
| Chained from a neighbour (approximate) | 1891: 1L, 3R, 4L, 4R, 5L, 6L, 6R · later: 10 |

**Not added:**
- **Later sheet 9** (Elysian Park). Its only control point, the end of Castle Point Terrace, puts it about 70 m from sheet 10, whose placement is independently confirmed. The fit is kept in `georeferencing/remaining_sheets/` and is listed in `SKIP` in `scripts/merge_remaining_sheets.py`.
- **Later sheets 1, 13, 14 and 50.** These are rail-yard and pier sheets at the Jersey City line and at Weehawken Cove, with no surviving street crossing. They would need placing by eye in the Allmaps Editor against an aerial photo.

**Correction to 15 Nov:**
- Later sheet 49 is drawn at **60 ft to the inch**; it says so on the sheet. mapsnap's 0.25 m/px for it is therefore right, and the "check scale" note is removed.
- 1891's Ferry Street is today's Observer Highway; the fit of 7L confirms it.

To redo or extend the work:
```
python scripts/fit_remaining_sheets.py     # fits + report
python scripts/merge_remaining_sheets.py   # writes public/maps/*.json (safe to re-run)
```

## Sources

- Library of Congress, Sanborn Fire Insurance Map, Hudson County NJ vol. 7, 1891: https://www.loc.gov/item/sanborn05511_007/
- Library of Congress, same volume, 1906 – Apr 1951: https://www.loc.gov/item/sanborn05511_034/
- LOC, About the Sanborn Maps collection (colour key, abbreviations, correction slips): https://www.loc.gov/collections/sanborn-maps/about-this-collection/
- NJOGIS Parcels and MOD-IV composite (ArcGIS FeatureServer `Parcels_Composite_NJ_WM`)
- OpenStreetMap street centrelines (© OpenStreetMap contributors, ODbL)
- Prototype annotations: https://what-was-here-beta.vercel.app/maps/1891.json and `/maps/later.json` (mapsnap)
- Saints Peter and Paul parish history (present church dedicated 1929): https://www.spphoboken.com/history
- First Baptist Church (Hoboken), 901–907 Bloomfield St, built 1890: https://www.wikiwand.com/en/First_Baptist_Church_(Hoboken,_New_Jersey)
- NRHP nomination, First Baptist Church (Hoboken), NRIS 05001570 (earlier church at 3rd & Bloomfield, 1852–1891): https://npgallery.nps.gov/GetAsset/12be0f77-bc58-4611-820d-be2f4d052a22
- Hoboken Public Library photo, site of new School No. 1 at 3rd & Garden, ca. 1912: https://rucore.libraries.rutgers.edu/rutgers-lib/13500/
- Hoboken Historical Museum, *The Avenue*, Social Clubs & Fraternal Organizations (Odd Fellows lodge, 1852, 414 Washington): https://theavenue.hobokenmuseum.org/story/social-clubs-fraternal-organizations
- Hoboken Historical Museum, *The Avenue*, The Camera Comes to Hoboken (photographers at 140 Washington, now 316): https://theavenue.hobokenmuseum.org/story/the-camera-comes-to-hoboken
- Redfin listings for 412 Washington St (condo units up to the 5th floor, year built 1910): https://www.redfin.com/NJ/Hoboken/412-Washington-St-07030/unit-5C/home/36650779
