"""Build research/historical_buildings.csv (Task 3).

Every row was read by eye from the Library of Congress full-resolution IIIF scans
(1891: Sanborn-Perris vol. 7 sheet 8, left page = image 17, right page = image 18;
 later atlas: vol. 7 1906-Apr 1951, sheet 17 = image 26) and cross-checked against the
NJ MOD-IV / parcels composite (NJOGIS Parcels_Composite_NJ_WM, queried 15 Nov 2026;
owner names deliberately not downloaded). lat/lon = centroid of today's parcel.
The first 14 columns match historical_places_sample.csv so the rows can be appended.
"""
from pathlib import Path
import pandas as pd

R = Path(__file__).resolve().parents[1] / "research"
S91L = "https://www.loc.gov/resource/g3814hm.g3814hm_g05511189107/?sp=17"
S91R = "https://www.loc.gov/resource/g3814hm.g3814hm_g05511189107/?sp=18"
S51 = "https://www.loc.gov/resource/g3814hm.g3814hm_g05511195107/?sp=26"
D91 = "1891 (Sanborn-Perris Map Co. Ltd, copyright 1891)"
D51 = "1906 base sheet with paste-over corrections to Apr 1951; sheet-level revision date not printed"

COLS = ["record_id","era_year","place_name","address_today","land_use","construction","stories",
        "status_today","current_use","lat","lon","sanborn_volume","sanborn_sheet","source_url",
        "address_historical","sanborn_block","sheet_date","map_labels","modern_parcel_block_lot",
        "assessor_desc_today","assessor_yr_constr","location_basis","confidence","notes"]

rows = [
 # 1891 
 ["HB-1891-101","1891","Corner row house","301 Bloomfield St","residential","brick","3",
  "demolished","education (school building)",40.740211,-74.030650,"sanborn05511_007","8L",S91L,
  "301 Bloomfield St (old no. 125); NE corner Bloomfield & 3rd","202",D91,"3 (no use letter)","202-1",
  "2B-SCHOOL (class 15B)","2002","NJ parcel centroid","high",
  "Gone by ~1951: later sheet 17 shows the lot empty (HB-1951-101). Today a 2-story school building (assessor year 2002)."],
 ["HB-1891-102","1891","Frame row house","307 Bloomfield St","residential","frame","3 (2-story frame rear wing)",
  "survived","residential (4 condo units)",40.740363,-74.030619,"sanborn05511_007","8L",S91L,
  "307 Bloomfield St (old no. 131)","202",D91,"3 / rear 2","202-4","STUDIO; 2BR (condo units)","1901","NJ parcel centroid","medium",
  "One of four matching 3-story frame houses at 303-309. Still a 3-story frame building on the later sheet (flats, plumber in basement; HB-1951-102). "
  "The assessor's 1901 build year is contradicted by the 1891 map - treat it as a placeholder. Confirm survival on site (facade may be re-clad)."],
 ["HB-1891-103","1891","Frame house","315 Bloomfield St","residential","frame","3",
  "survived","residential (2 units)",40.740608,-74.030532,"sanborn05511_007","8R",S91R,
  "315 Bloomfield St (old no. 139)","202",D91,"3 / 'sh' / rear 2","202-8","2.5F-2U-X-H-BA","1901","NJ parcel centroid","high",
  "Frame in all three eras (later sheet: frame dwelling 'D'; assessor: 2.5-story frame). Sanborn counts 3 stories vs assessor 2.5 - probably the attic/half storey."],
 ["HB-1891-104","1891","Five-story brick pair","323 Bloomfield St","residential","brick","5",
  "survived","residential apartments (16 units)",40.740839,-74.030407,"sanborn05511_007","8R",S91R,
  "323-325 Bloomfield St (old nos. 147-149)","202",D91,"5 / brick chimneys","202-12",
  "2,4B-16U-H-X (class 4C apartments)","","NJ parcel centroid","medium",
  "Two 5-story brick buildings in 1891; later sheet labels 325 'APTS', 5 stories. Today one 16-unit apartment parcel - check whether the two buildings were combined or one was cut down to 4 stories (assessor '2,4B')."],
 ["HB-1891-105","1891","Corner frame building","300 Washington St","residential","frame (1-story brick rear)","3.5",
  "demolished","mixed use (5 stories, 8 apartments + commercial)",40.740181,-74.030452,"sanborn05511_007","8L",S91L,
  "300 Washington St (old no. 124) / 100 Third St; NW corner Washington & 3rd","202",D91,"3 1/2 / 'sh'","202-35",
  "5S-8U-COM","2016","NJ parcel centroid","high",
  "Replaced before ~1951: later sheet 17 shows a 5-story brick building with stores and small 3rd St shops on this corner. Today's building has an assessor year of 2016."],
 ["HB-1891-106","1891","Photographer's studio","316 Washington St","commercial","frame","3.5 (rear 2 and 1)",
  "unverified","commercial / mixed use",40.740704,-74.030268,"sanborn05511_007","8R",S91R,
  "316 Washington St (old no. 140)","202",D91,"PHOTOGRAPHER / 3 1/2 / skylight","202-11.02",
  "2B-1BX-1C-H-1C","","NJ parcel centroid","medium",
  "Labelled PHOTOGRAPHER with a skylight. Later sheet: 2-story frame store with brick first storey ('BK 1ST'). Today assessed as 2-story brick with commercial use - height and material changed each era, so either heavily altered or rebuilt; check on site. The Hoboken Historical Museum places the photographer Charles F. May at 140 Washington (now 316) in the 1860s-70s and the Hoboken Camera Club there in 1889-1892, so the studio use is well documented. No source found for the present building (age, height, material), so it stays unverified until someone looks at the facade."],
 ["HB-1891-107","1891","Five-story brick row","320 Washington St","residential","brick","5",
  "survived","mixed use (apartments over shops)",40.740814,-74.030145,"sanborn05511_007","8R",S91R,
  "318-322 Washington St (old nos. 142-146)","202",D91,"5 (no use letter)","202-27 / 202-26 / 202-25",
  "318: 5B-8U-1C-BA; 322: 5B-2C-8U-H-BA","320: 1910","NJ parcel centroid (320)","high",
  "Three 5-story brick buildings in 1891; still 5-story brick with stores ('S') on the later sheet; assessor still 5-story brick today. Ground floors became shops between 1891 and ~1951. Assessor year 1910 for 320 conflicts with the 1891 map."],
 ["HB-1891-108","1891","Four-story brick row","332 Washington St","residential","brick","4",
  "survived","mixed use (apartments over shops)",40.741193,-74.030122,"sanborn05511_007","8R",S91R,
  "330-334 Washington St (old nos. 154-158); SW corner Washington & 4th","202",D91,"4 (no use letter)","202-22 / 202-21 / 202-19",
  "4B-3U-1C (330, 332); 4B-4U-2C (334)","","NJ parcel centroid (332)","high",
  "Same 4-story brick row on the later sheet, by then with stores ('S'). Assessor today: 4-story brick with commercial units."],
 ["HB-1891-109","1891","Baptist Church","300 Bloomfield St","religious","brick","1 (single tall storey)",
  "survived","religious (church)",40.740333,-74.031101,"sanborn05511_007","8L",S91L,
  "300-302 Bloomfield St (3rd St no. 150); NW corner Bloomfield & 3rd","190",D91,"BAPTIST CHURCH / 1","190-31",
  "1B-CHURCH (class 15D)","","NJ parcel centroid","high",
  "Same building, different congregation. The First Baptist Church of Hoboken occupied the church at the NW corner of 3rd & Bloomfield from 1852 to 1891, then moved to its new church at 901-907 Bloomfield St. The 1852 building still stands as the oldest church in continuous church use in Hoboken and is now St. John's Lutheran Church (source: NRHP nomination for First Baptist Church, NRIS 05001570)."],
 ["HB-1891-110","1891","Public School No. 1","301 Garden St","education","brick","3",
  "demolished","education (replacement school building)",40.740623,-74.031268,"sanborn05511_007","8L",S91L,
  "305-309 Garden St (old nos. 141-143), between 3rd & 4th","190",D91,"PUBLIC SCHOOL No 1 / 3","190-1 (assumed)",
  "4B/4S ADD (class 15D)","","NJ parcel centroid (approximate - lot assumed to cover the school site)","medium",
  "Large brick school set back from Garden St. A Hoboken Public Library photo (ca. 1912, on Rutgers NJ Digital Highway) shows the old building at 3rd & Garden before demolition, as the site for a new School No. 1. Today's parcel (190-1, 301 Garden St) is a larger school building with an addition, so the 1891 building is gone and replaced. Lot 190-1 is still assumed to cover the old site (no separate 305-309 Garden parcel)."],
 ["HB-1891-111","1891","Park Hotel","332 Hudson St","commercial","brick","4 (rear 2 and 1)",
  "converted","residential (apartments)",40.740999,-74.028925,"sanborn05511_007","8R",S91R,
  "332-334 Hudson St (old nos. 150-152); SW corner Hudson & 4th","214",D91,"PARK HOTEL / 4","214.01-19 / 214.01-18.01",
  "332: 4B-4U-H-BA; 334: 4B-8U-X-H-BA (class 4C)","332: 1870","NJ parcel centroid (midpoint of 332 & 334)","medium",
  "Hotel in 1891; today two 4-story brick residential buildings on the same corner. Assessor year 1870 for 332 is consistent with a pre-1891 building."],
 ["HB-1891-112","1891","Belvedere Hotel","324-334 River St","commercial","brick (1-story frame rear)","4",
  "demolished","residential high-rise (25 stories, 216 units)",40.740777,-74.028140,"sanborn05511_007","8R",S91R,
  "334 River St (old no. 128); SW corner River & 4th","226",D91,"BELVEDERE HOTEL / 4","226-3",
  "25B-216U-BA-H (class 15F)","","NJ parcel centroid (approximate - parcel covers half the block)","high",
  "Whole River St frontage of this block is now a 25-story residential tower parcel. Good 'Lost Hoboken' entry."],
 # later atlas (~1951) 
 ["HB-1951-101","1951","Vacant corner lot","301 Bloomfield St","vacant","","0",
  "converted","education (school building)",40.740211,-74.030650,"sanborn05511_034","17",S51,
  "301 Bloomfield St; NE corner Bloomfield & 3rd","202",D51,"no building drawn","202-1",
  "2B-SCHOOL (class 15B)","2002","NJ parcel centroid","high",
  "The 1891 3-story brick corner house (HB-1891-101) is gone; lot empty on the later sheet; school built later (assessor 2002)."],
 ["HB-1951-102","1951","Frame flats (plumber in basement)","305 Bloomfield St","residential","frame","3 + basement",
  "survived","residential",40.740305,-74.030593,"sanborn05511_034","17",S91L.replace(S91L,S51),
  "303-309 Bloomfield St","202",D51,"303 F; 305 Flats; 307 F + PLUMBER B'ST; 309 D; all 3B","202-2 to 202-5",
  "303/305: 3B; 307: condo units; 309: 4B-1U","1901","NJ parcel centroid (305)","medium",
  "Same four frame houses as 1891, now flats with a plumber's shop in the basement of 307. Assessor codes 'B' (=brick?) on 303/305 vs frame on both Sanborn sheets - check for brick re-facing."],
 ["HB-1951-103","1951","Steel-frame commercial building","308 Washington St","commercial","brick, steel frame","1 at Washington St end",
  "survived","commercial (2 units)",40.740467,-74.030521,"sanborn05511_034","17",S51,
  "308-310 Washington St through to 311-313 Bloomfield St","202",D51,"STEEL FR / AS (automatic sprinklers) / B'ST ONLY / S","202-6",
  "1B-2C","","NJ parcel centroid","medium",
  "Through-block building that replaced 1891 row houses. Sprinklers in basement only. Today's lot 202-6 still runs through the block and is assessed as a 1-story brick commercial building - likely the same structure."],

 # ---- Block 203 (Bloomfield / Washington / 4th / 5th), added 5 Dec 2026 ----
 # 1891 rows read on sheet 8R; the 1951 evidence is on later sheet 17. Old and new house numbers
 # differ by 236 on Bloomfield and 240 on Washington here (e.g. old 173 = 409 Bloomfield).
 ["HB-1891-113","1891","Odd Fellows Hall","412 Washington St","civic","brick (Washington end), frame (Bloomfield end)","3",
  "demolished","residential condos (5-floor elevator building)",40.741878,-74.029983,"sanborn05511_007","8R",S91R,
  "172-174 Washington St (new 412-414) through to 177-179 Bloomfield St (new 413-415)","203",D91,
  "ODD FELLOWS HALL / 3 (brick hall) / STAIRWAY 3 / 3 (frame rear)","203-8",
  "1BR; 2BR; 3BR units (class 15F / 2 / 4A)","1910","NJ parcel centroid (lot 203-8)","medium",
  "Large through-block lodge hall: brick at the Washington St end, frame toward Bloomfield St. The Hoboken Historical Museum says the I.O.O.F. built its Hoboken lodge in 1852 at 414 Washington, so this is a building that was already nearly 40 years old in 1891. Replaced by a taller building: a paste-over correction slip on the later sheet (17) shows 5 stories with a store and a height of 58 ft at 414 Washington (see HB-1951-107), and today's condo building has units on a fifth floor, an elevator, and a public-record build year of 1910. No source found that says the hall was demolished, so this is an inference from the story count and the 1910 year - confirm on site."],
 ["HB-1891-114","1891","Four-story brick store building","408 Washington St","commercial","brick","4",
  "survived","commercial / apartments (4 floors)",40.741704,-74.029969,"sanborn05511_007","8R",S91R,
  "168 Washington St (new 408)","203",D91,"4 / brick (pink)","203-18",
  "4B-6U-1C-H-BA (class 4A)","","NJ parcel centroid (lot 203-18)","medium",
  "4 stories of brick in 1891. The later sheet shows 4 stories with a store ('S') at 408 Washington, and the assessor still lists 4 stories plus basement with 6 apartments and 1 commercial unit. Story count and material match in all three eras."],
 ["HB-1891-115","1891","Three-story brick building","410 Washington St","residential","brick","3",
  "demolished","apartments with telecom use (5 stories)",40.741767,-74.02996,"sanborn05511_007","8R",S91R,
  "170 Washington St (new 410)","203",D91,"3 / brick (pink)","203-17",
  "5B-16U-2C-H-BA; part leased to AT&T (telecom)","2007 (part)","NJ parcel centroid (lot 203-17)","medium",
  "Replaced between 1891 and ~1951: the later sheet shows a 5-story building with a store ('S') at 410 Washington, and today's lot is a 5-story building with 16 apartments. The 1891 building was 3 stories, so it was taller after the rebuild, not the same structure."],
 ["HB-1891-116","1891","Frame three-story building","406 Washington St","residential","frame","3",
  "survived","residential / commercial (3 floors)",40.74163,-74.029946,"sanborn05511_007","8R",S91R,
  "166 Washington St (new 406)","203",D91,"3 / frame (yellow)","203-19",
  "3B-2U-1C (class 4A)","","NJ parcel centroid (lot 203-19)","medium",
  "One of the few frame buildings on the Washington St frontage of this block. Still drawn in yellow (frame), 3 stories, with a store on the later sheet. The assessor still gives 3 stories; whether the frame has been re-clad is not known. A Hoboken Historical Museum caption places Theodore Dimmers's photo studio at 406 Washington around 1891; the caption does not say whether that is the old or new number, and the Sanborn sheet has no use label here."],
 ["HB-1891-117","1891","Frame four-story building","409 Bloomfield St","residential","frame","4",
  "survived","residential apartments (8 units)",40.741751,-74.030233,"sanborn05511_007","8R",S91R,
  "173 Bloomfield St (new 409)","203",D91,"4 / frame (yellow)","203-6",
  "4B-8U-BA (class 4C apartments)","","NJ parcel centroid (lot 203-6)","high",
  "Frame in 1891 (yellow, 4 stories), and again on the later sheet, where it is labelled 'Apt's' (apartments). Today it is a 4-story, 8-unit apartment building. Same story count in all three eras."],
 ["HB-1891-118","1891","Three-story brick house","407 Bloomfield St","residential","brick","3",
  "converted","residential (3 units)",40.741676,-74.03021,"sanborn05511_007","8R",S91R,
  "171 Bloomfield St (new 407)","203",D91,"3 / brick (pink)","203-5",
  "3B-3U-X-H-BA (class 2)","1901","NJ parcel centroid (lot 203-5)","medium",
  "3 stories of brick in 1891 with no use letter. By ~1951 the building is a factory (see HB-1951-104). Today it is a 3-story, 3-unit residential building, so the use changed twice. The assessor year of 1901 is a placeholder, since the map shows the building in 1891."],
 ["HB-1891-119","1891","Three-story brick corner building","423 Bloomfield St","commercial","brick","3",
  "survived","commercial / apartments",40.742219,-74.030091,"sanborn05511_007","8R",S91R,
  "187 Bloomfield St (new 423); corner of 5th St","203",D91,"3 / brick (pink)","203-12",
  "3B-2U-1C-H-BA (class 4A)","","NJ parcel centroid (lot 203-12)","high",
  "3 stories of brick at the 5th St corner. The later sheet shows 3 stories with a store ('S') and a club room (CLUB RM). The assessor still lists 3 stories plus basement, 2 apartments and 1 commercial unit."],
 ["HB-1891-120","1891","St. Peter & Paul German Catholic Church","404 Hudson St","religious","brick","2",
  "demolished","religious (Saints Peter and Paul church, built 1929)",40.741276,-74.028963,"sanborn05511_007","8R",S91R,
  "156 Hudson St (new 402); between 400 and 404 Hudson, near 4th St","215",D91,"ST. PETER & PAUL GER. CATH. CH. / 2","not found in the parcel extract",
  "","","map position from the corrected 8R fit (the church parcel is not in data/hoboken_parcels.csv)","medium",
  "Narrow 2-story brick church on Hudson St, between a 4-story brick building with an oven (400 Hudson) and 3-story brick houses. The present, much larger church was dedicated in 1929 (see HB-1951-106), so the 1891 building was replaced."],
 ["HB-1891-121","1891","Hudson Square","401 Hudson St (Stevens Park)","civic","",
  "0","survived","public park (Stevens Park)",40.741391,-74.027592,"sanborn05511_007","8R",S91R,
  "Hudson Square (open block labelled on the sheet, between 4th and 5th Sts)","232",D91,"HUDSON SQUARE (open block, no buildings drawn)","232-1",
  "STEVENS PARK (class 15C)","","NJ parcel centroid (lot 232-1)","high",
  "Drawn as an empty, labelled square in 1891, and still open and labelled 'Hudson Square' on the later sheet. Today it is Stevens Park, so the use as public open space has continued."],
 # 1951 (later sheet 17)
 ["HB-1951-104","1951","Electric marine fittings factory","407 Bloomfield St","industrial","brick","3",
  "converted","residential (3 units)",40.741676,-74.03021,"sanborn05511_034","17",S51,
  "407 Bloomfield St","203",D51,"ELEC. MARINE MFG CO / MFRS. OF ELEC. FITTINGS / 3","203-5",
  "3B-3U-X-H-BA (class 2)","1901","NJ parcel centroid (lot 203-5)","medium",
  "The 3-story brick house of 1891 (HB-1891-118) is now a factory making electrical fittings for ships. Today it is residential again."],
 ["HB-1951-105","1951","Five-story brick store building","410 Washington St","commercial","brick","5",
  "survived","apartments with telecom use (5 stories)",40.741767,-74.02996,"sanborn05511_034","17",S51,
  "410 Washington St","203",D51,"5 / S (store)","203-17",
  "5B-16U-2C-H-BA; part leased to AT&T (telecom)","2007 (part)","NJ parcel centroid (lot 203-17)","medium",
  "A 5-story building with a store at 410 Washington, in place of the 3-story brick building of 1891 (HB-1891-115). The assessor today also gives 5 stories plus basement, so this is likely the same structure."],
 ["HB-1951-106","1951","St. Paul R.C. Church","404 Hudson St","religious","brick","1 (tall nave, 68 ft tower)",
  "survived","religious (Saints Peter and Paul church)",40.741276,-74.028963,"sanborn05511_034","17",S51,
  "404 Hudson St (Parochial Residence next to it, 3B)","215",D51,"ST. PAUL R.C. CHURCH / LIGHTS: ELEC. / HEAT: STEAM / TOWER 68' / Parochial Residence 3B","not found in the parcel extract",
  "","","map position from the corrected 8R fit (the church parcel is not in data/hoboken_parcels.csv)","medium",
  "The large church that replaced the small 1891 building (HB-1891-120). The label reads 'St. Paul R.C. Church'. The parish history says the present church was dedicated in 1929 (https://www.spphoboken.com/history). The parish website describes it as the present church."],
 ["HB-1951-107","1951","Five-story store building","412 Washington St","commercial","brick","5",
  "converted","residential condos (5-floor elevator building)",40.741878,-74.029983,"sanborn05511_034","17",S51,
  "414 Washington St (the old Odd Fellows Hall site)","203",D51,"5 / S (store) / 58' high / IR COL'S (iron columns) / A.F.A. (automatic fire alarm)","203-8",
  "1BR; 2BR; 3BR units (class 15F / 2 / 4A)","1910","NJ parcel centroid (lot 203-8)","medium",
  "A paste-over correction slip shows a 5-story building with a store, 58 ft high, where the 3-story Odd Fellows Hall stood in 1891 (HB-1891-113). The public-record build year of 1910 fits. Today the building is condos, so the store use has converted to residential."],
]
df = pd.DataFrame(rows, columns=COLS)
df.to_csv(R / "historical_buildings.csv", index=False)

print(len(df), "records")
print(pd.crosstab(df["era_year"], df["status_today"]).to_string())
