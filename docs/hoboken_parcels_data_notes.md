# Hoboken Parcels Dataset (`hoboken_parcels.csv`) — Data Notes

Key things to watch out for when cleaning and grouping the parcel data:

1. **Missing `YR_CONSTR` and `DWELL` are set to `0`**
   * `0` means missing data, not the year 0.
   * Always filter with `YR_CONSTR > 0` when checking for historical buildings (e.g., `0 < YR_CONSTR <= 1891`).

2. **Unmatched MOD-IV Parcels (Missing Address & Property Class)**
   * Some rows have a valid Block/Lot and coordinates (`LAT`, `LON`), but no `PROP_LOC` or `PROP_CLASS`.
   * These are GIS parcels that didn't match a tax record. They can only be matched spatially via coordinates, not by street address.

3. **Exclude `"COMMON ELEMENT"` in Condos**
   * Records with `BLDG_DESC == "COMMON ELEMENT"` represent shared building spaces (hallways, shells), not actual housing units.
   * Filter these out before counting total condo units on a lot.

4. **Inconsistent Addresses on the Same Lot**
   * A single lot (`PCLBLOCK` + `PCLLOT`) can have multiple address variations across its units.
   * Always group buildings by `["PCLBLOCK", "PCLLOT"]` rather than `PROP_LOC`, and standardize street names during data cleaning.