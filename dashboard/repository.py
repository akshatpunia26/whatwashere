from pathlib import Path

import pandas as pd

from dashboard.parcel import Parcel


class ParcelRepository:
    def __init__(self, csv_path: str | Path, history_path: str | Path = "") -> None:
        self.csv_path = Path(csv_path)
        self.history_path = Path(history_path) if history_path else None

    def load(self) -> pd.DataFrame:
        frame = pd.read_csv(self.csv_path, dtype=str).fillna("")
        frame["LAT"] = pd.to_numeric(frame["LAT"], errors="coerce")
        frame["LON"] = pd.to_numeric(frame["LON"], errors="coerce")
        return frame

    def load_history(self) -> pd.DataFrame:
        return pd.read_csv(self.history_path).fillna("")

    def filter(
        self,
        frame: pd.DataFrame,
        block: str = "",
        address: str = "",
        property_class: str = "",
    ) -> pd.DataFrame:
        result = frame
        if block:
            result = result[result["PCLBLOCK"] == block]
        if address:
            result = result[
                result["PROP_LOC"].str.contains(address.strip(), case=False, na=False)
            ]
        if property_class:
            result = result[result["PROP_CLASS"] == property_class]
        return result

    @staticmethod
    def parcel(row: pd.Series) -> Parcel:
        return Parcel(
            pin=str(row["PAMS_PIN"]),
            block=str(row["PCLBLOCK"]),
            lot=str(row["PCLLOT"]),
            address=str(row["PROP_LOC"]),
            property_class=str(row["PROP_CLASS"]),
            latitude=float(row["LAT"]),
            longitude=float(row["LON"]),
        )
