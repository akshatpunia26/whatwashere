"""Build research/sheet_inventory.csv (Task 1) and research/remaining_alignment_issues.csv.

Inputs were read on 15 Nov 2026 from the prototype's own annotation files
(https://what-was-here-beta.vercel.app/maps/1891.json and /maps/later.json, mapsnap run corpus-v2.2,
generated 2026-10-24) and from the Library of Congress item records. Footprint metrics
(scale, rotation, centre, coverage gaps) were computed by transforming each page's mask polygon
with its own GCPs and comparing the 1891 and later-atlas coverage on a 20 m grid.
"""
from pathlib import Path
import pandas as pd

R = Path(__file__).resolve().parents[1] / "research"
LOC91 = "https://www.loc.gov/resource/g3814hm.g3814hm_g05511189107/?sp={}"
LOC51 = "https://www.loc.gov/resource/g3814hm.g3814hm_g05511195107/?sp={}"
IIIF = "https://tile.loc.gov/image-services/iiif/service:gmd:gmd381m:g3814m:g3814hm:{}"

inventory = [
 dict(issue_id="SI-01", atlas="1891", loc_item="sanborn05511_007", sanborn_sheet="8 (right page)", page_code="0008R",
      loc_image_seq=18, source_url=LOC91.format(18), iiif_service=IIIF.format("g3814hm_g05511189107:05511_07_1891-0008R"),
      prototype_status="placed", mapsnap_confidence=0.69, mapsnap_fit="helmert, 2 GCPs (both on River St)",
      problem_type="misaligned",
      problem="Both control points sit on one street (River St), so rotation/scale are poorly constrained away from the river. "
              "Measured errors at 10 street intersections: 0.9 m at River St growing to 8-9 m at Washington/Bloomfield and 12.5 m at Garden St (RMS 7.2 m). "
              "That is more than one 25 ft house lot, so clicks on Block 202 would land on the neighbouring building.",
      area="Garden-River St, 3rd-5th St (Blocks 190-191, 202-203, 214-215, 226, Hudson Square)",
      pilot_relevance="HIGH - contains pilot Block 202 (Washington/Bloomfield/3rd/4th)", priority="1",
      recommended_fix="Re-georeference with 6 GCPs spread over the whole sheet (done)",
      status="CORRECTED - research/georeferencing/corrected_sheet.json (RMS 1.1 m on GCPs, 1.4 m on 4 independent check points)"),
 dict(issue_id="SI-02", atlas="1891", loc_item="sanborn05511_007", sanborn_sheet="28 (right page)", page_code="0028R",
      loc_image_seq=58, source_url=LOC91.format(58), iiif_service=IIIF.format("g3814hm_g05511189107:05511_07_1891-0028R"),
      prototype_status="placed", mapsnap_confidence=0.06, mapsnap_fit="helmert, 2 GCPs",
      problem_type="misplaced (wrong location, scale and rotation)",
      problem="Placed about 0.94 km NNW of where it belongs (footprint centre 40.75884,-74.03929, north of everything else in the atlas). "
              "Fitted scale 0.110 m/px vs 0.19-0.21 m/px for every other 1891 page, rotation 64 deg vs 76-78 deg. "
              "The page is the continuation of 28L (Jackson & Monroe Sts along the Jersey City/West Hoboken line), so its true area shows as a 2.4 ha hole in 1891 coverage centred 40.75045,-74.03753.",
      area="Jackson-Monroe St strip at the western city line, north of sheet 28L",
      pilot_relevance="low (outside pilot) but very visible error", priority="2",
      recommended_fix="Delete the current fit and georeference by hand next to 28L, using Jackson/Monroe St crossings with the numbered streets",
      status="CORRECTED 2026-11-28 - 10th & 11th St at Monroe St; scale now 0.201 m/px (research/georeferencing/remaining_sheets/1891-0028R.json)"),
 dict(issue_id="SI-03", atlas="1891", loc_item="sanborn05511_007", sanborn_sheet="3 (left page)", page_code="0003L",
      loc_image_seq=7, source_url=LOC91.format(7), iiif_service=IIIF.format("g3814hm_g05511189107:05511_07_1891-0003L"),
      prototype_status="placed", mapsnap_confidence=0.09, mapsnap_fit="helmert, 2 GCPs",
      problem_type="misaligned (rotation)",
      problem="Fitted rotation 97 deg while every correctly placed 1891 page sits at 76-78 deg, i.e. the sheet is twisted ~20 deg; scale 0.188 m/px (about 7% small). "
              "Only two GCPs (5th & 6th St at River Ter); confidence 0.09.",
      area="Waterfront east of River St around 5th-6th St (piers)",
      pilot_relevance="low", priority="3",
      recommended_fix="Re-fit with >=4 GCPs; River St and the 5th/6th St lines are visible on the sheet",
      status="CORRECTED 2026-11-28 - River St (River Ter) at 5th and 6th St; rotation now 76.9 deg like its neighbours"),
 dict(issue_id="SI-04", atlas="1891", loc_item="sanborn05511_007", sanborn_sheet="7 (left page)", page_code="0007L",
      loc_image_seq=15, source_url=LOC91.format(15), iiif_service=IIIF.format("g3814hm_g05511189107:05511_07_1891-0007L"),
      prototype_status="unplaced (missing)", mapsnap_confidence="", mapsnap_fit="none - mapsnap estimate 40.74591,-74.03236 +/-983 m (tier 3), which is the wrong part of town",
      problem_type="missing",
      problem="Sheet shows the south ends of Garden, Bloomfield and Washington Sts at Ferry St / Hudson Place and the DL&W rail yards, but it is not on the map. "
              "Together with unplaced page 1L it leaves a 12.7 ha hole in 1891 coverage centred 40.73512,-74.03039 (visible as plain modern basemap around Hoboken Terminal in the prototype).",
      area="Observer Hwy / Hudson Place / Hoboken Terminal",
      pilot_relevance="MEDIUM - southern end of the Washington Street corridor", priority="2",
      recommended_fix="Georeference by hand: Washington, Bloomfield and Garden St centre lines at Ferry St (Observer Hwy) and Hudson Place give >=4 GCPs",
      status="PLACED 2026-11-28 - 5 control points, 2.6 m leave-one-out error"),
 dict(issue_id="SI-05", atlas="later (1906-Apr 1951)", loc_item="sanborn05511_034", sanborn_sheet="4 (and neighbour 5)", page_code="0004 / 0005",
      loc_image_seq="10 / 12", source_url=LOC51.format(10), iiif_service=IIIF.format("g3814hm_g05511195107:05511_07_1951-0004"),
      prototype_status="unplaced (missing)", mapsnap_confidence="", mapsnap_fit="none - mapsnap tier-1 estimates p4 40.73897,-74.02781 +/-103 m; p5 40.74202,-74.02712 +/-257 m",
      problem_type="missing",
      problem="Waterfront piers sheets (River St frontage and Holland-America / Hudson River piers) are not placed, leaving a 12.5 ha hole in later-atlas coverage centred 40.74047,-74.02627 "
              "that the 1891 layer does cover. The era toggle therefore shows map for 1891 but plain basemap for the later atlas here.",
      area="East of River St / Sinatra Dr, roughly 1st-5th St",
      pilot_relevance="low-medium (adjacent to pilot blocks 226/227)", priority="3",
      recommended_fix="Georeference by hand; River St crossings with 3rd/4th/5th St are on the landward edge of both sheets. Skip the skeleton pages 4s/3s",
      status="PLACED 2026-11-28 - sheet 4 (3rd & 4th St at River St) and sheet 5 (4th, 5th, 6th St; 3.4 m leave-one-out error)"),
]
inv = pd.DataFrame(inventory)
inv.to_csv(R / "sheet_inventory.csv", index=False)

# full list of remaining issues
rows = []
def add(atlas, page, status, conf, fit, issue, where, note=""):
    rows.append(dict(atlas=atlas, page=page, prototype_status=status, mapsnap_confidence=conf, fit=fit,
                     issue=issue, location=where, note=note))
U91 = [("1L","tier 3","40.73806,-74.03074 +/-510 m","ferry slips at Hoboken Terminal; part of 12.7 ha south gap"),
       ("3R","tier 3","40.75765,-74.02897 +/-510 m","waterfront"),
       ("4L","tier 3","40.74714,-74.02370 +/-510 m","waterfront; part of 13.4 ha 1891 waterfront gap centred 40.74431,-74.02629"),
       ("4R","tier 3","40.74714,-74.02370 +/-510 m","waterfront; same gap"),
       ("5L","tier 1","40.75107,-74.02358 +/-237 m","waterfront"),
       ("5R","tier 1","40.74381,-74.03205 +/-243 m","estimate looks wrong (inland); check sheet content"),
       ("6L","tier 1","40.74942,-74.02978 +/-248 m","estimate inland - check"),
       ("6R","tier 3","40.75179,-74.02642 +/-524 m","waterfront"),
       ("7L","tier 3","40.74591,-74.03236 +/-983 m","see SI-04 (south end of Washington St)"),
       ("9R","tier 3","40.73817,-74.03790 +/-510 m","estimate far from sheet 9; check"),
       ("21R","tier 3","40.74535,-74.03611 +/-510 m","interior - 2.7 ha 1891 gap centred 40.74609,-74.03575 (Clinton/Grand, 7th-8th)"),
       ("24R","tier 4","40.74580,-74.03316 +/-1552 m","north-west; 4.9 ha 1891 gap centred 40.75770,-74.03254")]
for p, tier, est, note in U91:
    add("1891", p, "unplaced", "", f"mapsnap estimate {tier}", "missing", est, note)
P91 = [("28R",0.06,"helmert 2 GCPs","misplaced: 0.94 km off, scale 0.110 m/px, rot 64 deg","see SI-02"),
       ("3L",0.09,"helmert 2 GCPs","rotation 97 deg vs 76-78 deg","see SI-03"),
       ("1R",0.21,"helmert 2 GCPs","low confidence; scale 0.194 m/px",""),
       ("26R",0.27,"polynomial 4 corner GCPs (key-map snap)","low confidence; scale 0.188 m/px",""),
       ("2L",0.28,"helmert 2 GCPs","low confidence",""),
       ("2R",0.29,"helmert 2 GCPs","low confidence; scale 0.193 m/px",""),
       ("12R",0.58,"polynomial 4 corner GCPs (key-map snap)","low confidence",""),
       ("27R",0.65,"polynomial 4 corner GCPs (key-map snap)","low confidence",""),
       ("8R",0.69,"helmert 2 GCPs","7.2 m RMS error","CORRECTED (SI-01)"),
       ("18R",0.74,"polynomial 4 corner GCPs (key-map snap)","low confidence",""),
       ("28L",0.76,"helmert 2 GCPs","low confidence",""),
       ("12L",0.77,"polynomial 5 GCPs","low confidence","")]
for p, c, fit, issue, note in P91:
    add("1891", p, "placed", c, fit, issue, "", note)
U51 = [("1","tier 1","40.73565,-74.02902 +/-256 m",""),("3s","tier 1","40.74454,-74.03196 +/-124 m","skeleton page - no need to place"),
       ("4","tier 1","40.73897,-74.02781 +/-103 m","see SI-05"),("4s","tier 1","40.73896,-74.02785 +/-104 m","skeleton page - no need to place"),
       ("5","tier 1","40.74202,-74.02712 +/-257 m","see SI-05"),("7","tier 2","40.74587,-74.02658 +/-232 m","waterfront"),
       ("8","tier 2","40.74742,-74.02556 +/-100 m","waterfront"),("9","tier 1","40.74897,-74.02590 +/-297 m","waterfront"),
       ("10","tier 1","40.74927,-74.02509 +/-124 m","waterfront"),("11","tier 1","40.75179,-74.02427 +/-245 m","waterfront"),
       ("12","tier 1","40.74284,-74.02764 +/-235 m",""),("13","tier 1","40.73845,-74.02873 +/-242 m",""),
       ("14","tier 4","40.74458,-74.03305 +/-1484 m","estimate unreliable"),("50","tier 2","40.75644,-74.02664 +/-109 m","north waterfront; 7.8 ha later gap centred 40.75697,-74.02566"),
       ("53 panel 1","tier 1","40.75255,-74.03620 +/-218 m","split sheet; panel 2 placed with conf 0.22")]
for p, tier, est, note in U51:
    add("later", p, "unplaced", "", f"mapsnap estimate {tier}", "missing", est, note)
P51 = [("53 panel 2",0.22,"helmert 2 GCPs","low confidence; scale 0.221 m/px",""),
       ("6",0.31,"polynomial 5 GCPs","low confidence",""),
       ("3",0.38,"helmert 2 GCPs","low confidence; scale 0.213 m/px",""),
       ("33",0.41,"polynomial 5 GCPs","low confidence",""),
       ("2",0.61,"helmert 2 GCPs","low confidence",""),
       ("43",0.76,"helmert 2 GCPs","low confidence; small footprint (3.9 ha)",""),
       ("56",0.78,"helmert 2 GCPs","low confidence",""),
       ("49",0.89,"helmert 2 GCPs","none - scale 0.250 m/px is correct: this sheet is drawn at 60 ft to the inch (printed on the sheet), not 50","checked 2026-11-28")]
for p, c, fit, issue, note in P51:
    add("later", p, "placed", c, fit, issue, "", note)
# what happened to each page on 2026-11-28 (scripts/fit_remaining_sheets.py + merge_remaining_sheets.py)
DONE = {("1891", p): "added to public/maps/1891.json" for p in ["1L", "3R", "4L", "4R", "5L", "5R", "6L", "6R", "7L", "21R", "24R"]}
DONE.update({("1891", p): "re-fitted in public/maps/1891.json" for p in ["1R", "3L", "8R", "28R"]})
DONE.update({("later", p): "added to public/maps/later.json" for p in ["4", "5", "7", "8", "10", "11", "12", "53 panel 1"]})
DONE.update({("later", "9"): "fitted but NOT added: conflicts with sheet 10 by ~70 m; needs a better control point",
             ("later", "3s"): "skeleton page - not needed", ("later", "4s"): "skeleton page - not needed",
             ("later", "49"): "no change needed",
             ("1891", "9R"): "already placed in the repo before 2026-11-28 ('plate 9', 5 block anchors)"})
for p in ["1", "13", "14", "50"]:
    DONE[("later", p)] = "still unplaced: pier/rail sheet with no surviving street crossing"
for r in rows:
    r["status_2026_11_28"] = DONE.get((r["atlas"], r["page"]), "unchanged")
issues = pd.DataFrame(rows)
issues.to_csv(R / "remaining_alignment_issues.csv", index=False)

# quick summary with groupby: how many pages of each kind still need work
print(len(inv), "inventory rows;", len(issues), "remaining-issue rows")
print(issues.groupby(["atlas", "prototype_status"]).size().rename("pages").to_string())
