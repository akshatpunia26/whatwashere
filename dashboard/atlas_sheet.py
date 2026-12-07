import re
from math import asinh, degrees, radians, tan

import numpy as np
from shapely.geometry import Polygon

from scripts.fit_remaining_sheets import fit


def mercator_latitude(latitude):
    """Convert latitude to the vertical scale used by the atlas fit."""
    return degrees(asinh(tan(radians(latitude))))


class AtlasSheet:
    """Locate a modern point within the usable mask of an aligned atlas scan."""

    def __init__(self, annotation):
        target = annotation["target"]
        source = target["source"]
        body = annotation["body"]
        self.number = source["id"].split("-")[-1].lstrip("0")
        self.image = source["id"] + "/full/max/0/default.jpg"
        self.width, self.height = source["width"], source["height"]
        self.metadata = {row["label"]: row["value"] for row in annotation.get("metadata", [])}

        control_points = body["features"]
        pixels = np.array([point["properties"]["resourceCoords"] for point in control_points])
        coordinates = [point["geometry"]["coordinates"] for point in control_points]
        ground = np.array([(lon, mercator_latitude(lat)) for lon, lat in coordinates])
        model = "helmert" if body["transformation"]["type"] == "helmert" else "affine"
        project, _, _ = fit(pixels, ground, model)

        # Keep the reverse transform so we can go from a map point back to a scan pixel.
        origin, right, down = project(np.array([[0, 0], [1, 0], [0, 1]]))
        self.origin = origin
        self.inverse = np.linalg.inv(np.column_stack((right - origin, down - origin)))

        mask = re.search(r'points="([^"]+)"', target["selector"]["value"]).group(1)
        coords = np.array([float(value) for value in re.split(r"[ ,]+", mask.strip())])
        self.footprint = Polygon(project(coords.reshape(-1, 2))).buffer(0)

    def crop(self, projected_point):
        """Return the crop and the point's position within it."""
        x, y = self.inverse @ (np.array(projected_point.coords[0]) - self.origin)
        width, height = 360, 245
        left = max(0, min(round(x) - width // 2, self.width - width))
        top = max(0, min(round(y) - height // 2, self.height - height))
        return (left, top, width, height), ((x - left) / width, (y - top) / height)
