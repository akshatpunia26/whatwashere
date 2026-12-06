# Hoboken data

Here's a short summary of the data files we have for What Was Here and what each row means.

| File | What's in it |
| --- | --- |
| [`hoboken_parcels.csv`](hoboken_parcels.csv) | These are modern property records from the New Jersey Office of GIS. There can be several condo records on the same parcel, so counting the rows can count the same lot more than once. |
| [`historical_blocks.csv`](historical_blocks.csv) | This has two summaries for what's now Block 190, one from the 1891 map and one from the later atlas revised through 1951. This is what Dash reads for the block summary right now. |
| [`hoboken_stories.csv`](hoboken_stories.csv) | This is where the local history, trivia questions, answers and sources are. Rows labeled `playable` have quiz questions ready. Some stories have coordinates for a pin and some only have a general location. |
| [`sanborn_lot_evidence.csv`](sanborn_lot_evidence.csv) | Each row is a modern lot in one of the two map eras. The color regions came from scanning the images automatically, so the counts are estimates. `observation_ids` link that lot to checked entries in the building CSV when we have them. |
| [`historical_buildings.csv`](../research/historical_buildings.csv) | These are the observations checked against the Sanborn sheets. We saved the map label and source, plus the modern lot when we could match it. |

Some things to keep in mind:

- We match property records by block and lot. Lot IDs like `11.02` are kept as text so the ID stays the same.
- If there’s nothing recorded for one year, it means we don't have a reading for that lot yet. We call a lot vacant when the map shows it that way.
