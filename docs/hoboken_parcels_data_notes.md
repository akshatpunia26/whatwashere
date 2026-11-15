# Hoboken Parcels Dataset (`hoboken_parcels.csv`) — Data Notes & Cleaning Guidelines

This document outlines key data quality characteristics observed in the modern property parcel dataset for Hoboken, NJ (`MUN_CODE = 0905`), fetched from the NJGIN ArcGIS REST service. It also establishes the rules required for the upcoming data consolidation and historical map linking stages.

## 1. Missing Values Filled with `0` (`YR_CONSTR` and `DWELL`)

* **Observation**: During the initial data export, missing (`NULL` / `NaN`) values in the `YR_CONSTR` (Year Constructed) and `DWELL` (Number of Dwelling Units) columns were standardized to the integer `0`.
* **Action Items for Data Processing**:
  * `YR_CONSTR == 0` **indicates an unknown or missing construction year**, not the year 0 AD.
  * When filtering for historical buildings by construction year (e.g., `YR_CONSTR <= 1891` or `YR_CONSTR <= 1951`), **we must explicitly include a `YR_CONSTR > 0` condition** (e.g., `0 < YR_CONSTR <= 1891`). Otherwise, parcels with missing construction years will be falsely classified as surviving pre-1891 buildings.
  * When consolidating multiple condo records per lot (`PCLBLOCK` + `PCLLOT`), exclude `0` values before calculating the minimum or mode construction year for the building.

## 2. Unmatched GIS Parcels Missing Address and Property Class

* **Observation**: Some records contain valid `PAMS_PIN`, `PCLBLOCK`, `PCLLOT`, and spatial coordinates (`LAT`, `LON`), but lack a street address (`PROP_LOC` is empty) and property class (`PROP_CLASS` is empty).
* **Cause**: The NJGIN Composite dataset is created by joining GIS parcel boundary polygons with MOD-IV tax assessment records. These empty-attribute records represent physical GIS parcels (such as railroad rights-of-way, street remnants, parks, piers, or recently subdivided lots) that did not match a standard tax assessment record in the MOD-IV table.
* **Action Items for Data Processing**:
  * These parcels cannot be linked to the historical buildings log via street address (`PROP_LOC`).
  * They should be flagged separately. If an unmatched parcel falls within our pilot area, we will rely strictly on its spatial geometry (`LAT`, `LON` or parcel polygon) using `Shapely` to cross-reference against the georeferenced Sanborn maps.

## 3. Excluding `"COMMON ELEMENT"` Records in Condominiums

* **Observation**: On lots occupied by multi-unit condominiums, alongside individual unit records (e.g., `C0001`, `C0002`), there are often records where `BLDG_DESC` (or qualifier fields) is labeled as `"COMMON ELEMENT"`.
* **Cause**: These records represent shared property components (hallways, lobbies, yards, or the building shell) rather than actual residential or commercial units.
* **Action Items for Data Processing**:
  * When grouping by `PCLBLOCK` + `PCLLOT` (`groupby`) to count total units or sum dwelling counts (`DWELL`), **we must filter out `"COMMON ELEMENT"` records first** to prevent double-counting or skewing unit descriptions.
  * However, if individual condo unit records on a lot are missing `YR_CONSTR`, the `YR_CONSTR` value from the `"COMMON ELEMENT"` record can be used as a fallback for the building's construction year.

## 4. Multiple Address Variations on the Same Lot (`PCLBLOCK` + `PCLLOT`)

* **Observation**: Different unit records belonging to the exact same `PCLBLOCK` and `PCLLOT` sometimes have inconsistent `PROP_LOC` strings (e.g., differing street suffix abbreviations, hyphenated ranges like `301-303` mixed with single numbers like `301`, or corner buildings listed under two intersecting street names).
* **Action Items for Data Processing**:
  * **Never `groupby` solely on `PROP_LOC` to consolidate buildings.** Always use the composite key `["PCLBLOCK", "PCLLOT"]` as the primary identifier for a physical lot.
  * In the upcoming data cleaning stage, we need to implement an **Address Normalization** function:
    1. Standardize street suffix abbreviations (e.g., `STREET` $\rightarrow$ `ST`, `AVENUE` $\rightarrow$ `AVE`, `HIGHWAY` $\rightarrow$ `HWY`, `PLACE` $\rightarrow$ `PL`).
    2. Strip or standardize unit suffixes and address ranges.
    3. When a single `["PCLBLOCK", "PCLLOT"]` has multiple distinct `PROP_LOC` values, select the most frequent value (mode) as the primary address (`address_today`), while retaining the alternative strings as aliases to maximize hit rates when matching against `historical_places.csv`.