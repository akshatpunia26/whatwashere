from dataclasses import dataclass

from shapely.geometry import Point


@dataclass(frozen=True)
class Parcel:
    pin: str
    block: str
    lot: str
    address: str
    property_class: str
    latitude: float
    longitude: float

    @property
    def point(self) -> Point:
        return Point(self.longitude, self.latitude)
