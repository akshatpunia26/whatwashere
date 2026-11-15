# Author: Lingxi Zeng
# Date: 11/15/2026
# Description: Fetches all modern property parcel records and spatial centroids
# for Hoboken, NJ (Municipality Code 0905) from the NJGIN ArcGIS REST API.

import time
import requests
import pandas as pd
from shapely.geometry import shape


class ParcelFetcher:
    """
    A class to query, clean, and export modern property records for Hoboken, NJ
    from New Jersey's public ArcGIS Online FeatureServer.
    """

    # Official NJGIN Parcels and MOD-IV Composite FeatureServer (New Jersey Office of GIS)
    CANDIDATE_ENDPOINTS = [
        "https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/Parcels_Composite_NJ_WM/FeatureServer/0/query",
        "https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/Parcels_and_MOD_IV_Composite_NJ/FeatureServer/0/query",
    ]

    # Required fields matching parcels_sample.csv (excluding owner PII)
    TARGET_FIELDS = [
        "PAMS_PIN",
        "MUN_NAME",
        "PCLBLOCK",
        "PCLLOT",
        "PCLQCODE",
        "PROP_LOC",
        "PROP_CLASS",
        "BLDG_CLASS",
        "BLDG_DESC",
        "YR_CONSTR",
        "DWELL",
    ]

    def __init__(self, muni_code: str = "0905", api_url: str = None):
        """
        Initialize the ParcelFetcher with target municipality code and API endpoint.
        :param muni_code: 4-digit NJ municipality code ('0905' for Hoboken).
        :param api_url: Optional custom ArcGIS REST API query URL.
        """
        self.muni_code = muni_code
        self.api_url = api_url or self._resolve_active_endpoint()
        self.raw_features = []

    def _resolve_active_endpoint(self) -> str:
        """
        Verify which official NJGIN ArcGIS REST endpoint is currently reachable.
        :return: Active ArcGIS FeatureServer query URL.
        """
        for url in self.CANDIDATE_ENDPOINTS:
            try:
                # Test layer metadata endpoint (strip '/query')
                meta_url = url.rsplit("/query", 1)[0]
                resp = requests.get(meta_url, params={"f": "json"}, timeout=10)
                if resp.status_code == 200 and "error" not in resp.json():
                    print(f"Connected to active NJGIN endpoint: {url}")
                    return url
            except requests.RequestException:
                continue

        raise ConnectionError(
            "Unable to reach NJGIN ArcGIS endpoints. Please check internet connection or NJGIN portal."
        )

    def fetch_all_records(self, batch_size: int = 1000) -> pd.DataFrame:
        """
        Stream all parcel records for the municipality using pagination.
        :param batch_size: Number of records per HTTP request.
        :return: Cleaned pandas DataFrame containing all Hoboken parcel records.
        """
        offset = 0
        self.raw_features = []
        where_clause = f"PAMS_PIN LIKE '{self.muni_code}_%'"

        print(f"Starting download for Municipality {self.muni_code} (Hoboken)...")

        while True:
            params = {
                "where": where_clause,
                "outFields": ",".join(self.TARGET_FIELDS),
                "returnGeometry": "true",
                "outSR": "4326",  # Return coordinates in WGS84 (lat/lon)
                "f": "geojson",
                "resultOffset": offset,
                "resultRecordCount": batch_size,
            }

            response = requests.get(self.api_url, params=params, timeout=30)
            response.raise_for_status()
            data = response.json()

            if "error" in data:
                raise RuntimeError(f"ArcGIS API Error: {data['error']}")

            features = data.get("features", [])
            if not features:
                break

            self.raw_features.extend(features)
            print(f"Fetched {len(self.raw_features)} records so far...")

            # Stop if fewer records than batch_size were returned (last page)
            if len(features) < batch_size:
                break

            offset += batch_size
            time.sleep(0.2)

        return self._parse_to_dataframe()

    def _parse_to_dataframe(self) -> pd.DataFrame:
        """
        Convert raw GeoJSON features into a standardized pandas DataFrame,
        calculating representative (lat, lon) points using Shapely.
        :return: Standardized pandas DataFrame.
        """
        rows = []
        for feat in self.raw_features:
            props = feat.get("properties", {})
            geom_dict = feat.get("geometry")

            # Compute representative point inside polygon via Shapely
            lat, lon = None, None
            if geom_dict:
                try:
                    poly = shape(geom_dict)
                    rep_pt = poly.representative_point()
                    lat, lon = round(rep_pt.y, 6), round(rep_pt.x, 6)
                except Exception:
                    pass

            row = {field: props.get(field) for field in self.TARGET_FIELDS}
            row["LAT"] = lat
            row["LON"] = lon
            rows.append(row)

        df = pd.DataFrame(rows)
        return self._clean_fields(df)

    @staticmethod
    def _format_tax_id(val) -> str:
        """
        Format block or lot identifiers as clean strings, preserving decimal
        sub-blocks/lots (e.g., '139.01', '11.01') while stripping trailing '.0'
        from whole numbers (e.g., 202.0 -> '202').
        """
        if pd.isna(val) or val is None:
            return ""
        s = str(val).strip()
        if s.endswith(".0"):
            s = s[:-2]
        return s

    def _clean_fields(self, df: pd.DataFrame) -> pd.DataFrame:
        """
        Standardize string formatting and data types to match parcels_sample.csv
        without truncating decimal block or lot numbers.
        """
        if df.empty:
            return df

        # Standardize string columns
        if "PROP_LOC" in df.columns:
            df["PROP_LOC"] = df["PROP_LOC"].fillna("").astype(str).str.strip().str.upper()
        if "MUN_NAME" in df.columns:
            df["MUN_NAME"] = df["MUN_NAME"].fillna("HOBOKEN CITY").astype(str).str.strip().str.upper()
        if "PAMS_PIN" in df.columns:
            df["PAMS_PIN"] = df["PAMS_PIN"].fillna("").astype(str).str.strip()

        # Preserve decimal block and lot identifiers as strings (e.g., '139.01', '11.01')
        for col in ["PCLBLOCK", "PCLLOT"]:
            if col in df.columns:
                df[col] = df[col].apply(self._format_tax_id)

        # Fallback: extract exact block and lot from PAMS_PIN (format: MUN_BLOCK_LOT[_QUAL])
        # if PCLBLOCK or PCLLOT was truncated or missing in raw attributes
        if "PAMS_PIN" in df.columns:
            pin_parts = df["PAMS_PIN"].str.split("_")
            df["PCLBLOCK"] = [
                parts[1] if len(parts) >= 3 and parts[1] else blk
                for parts, blk in zip(pin_parts, df["PCLBLOCK"])
            ]
            df["PCLLOT"] = [
                parts[2] if len(parts) >= 3 and parts[2] else lot
                for parts, lot in zip(pin_parts, df["PCLLOT"])
            ]

        # Only convert strictly integer measurement fields to int
        for col in ["YR_CONSTR", "DWELL"]:
            if col in df.columns:
                df[col] = pd.to_numeric(df[col], errors="coerce").fillna(0).astype(int)

        return df

    def save_to_csv(self, df: pd.DataFrame, output_path: str = "hoboken_parcels.csv") -> None:
        """
        Save the processed DataFrame to a CSV file.
        """
        df.to_csv(output_path, index=False)
        print(f"Saved {len(df)} total records to {output_path}.")


if __name__ == "__main__":
    fetcher = ParcelFetcher(muni_code="0905")
    hoboken_df = fetcher.fetch_all_records()
    fetcher.save_to_csv(hoboken_df, "hoboken_parcels.csv")