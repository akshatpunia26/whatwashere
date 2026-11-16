from pathlib import Path

from dashboard.repository import ParcelRepository


CSV = Path(__file__).parents[1] / "data" / "hoboken_parcels.csv"
HISTORY = Path(__file__).parents[1] / "data" / "historical_blocks.csv"
repository = ParcelRepository(CSV, HISTORY)


def test_load():
    assert len(repository.load()) == 19_527
    assert repository.load_history()["era"].tolist() == [1891, 1951]


def test_block():
    frame = repository.load()
    result = repository.filter(frame, block="6")
    assert not result.empty and set(result["PCLBLOCK"]) == {"6"}


def test_address():
    frame = repository.load()
    result = repository.filter(frame, address="jackson st")
    assert not result.empty and result["PROP_LOC"].str.contains("JACKSON ST").all()


def test_class():
    frame = repository.load()
    result = repository.filter(frame, property_class="4B")
    assert not result.empty and set(result["PROP_CLASS"]) == {"4B"}


def test_point():
    parcel = repository.parcel(repository.load().iloc[0])
    assert parcel.point.x == parcel.longitude
    assert parcel.point.y == parcel.latitude
