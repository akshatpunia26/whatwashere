from dashboard.app import app


def test_search_finds_washington_street():
    client = app.server.test_client()
    response = client.get("/atlas/search", query_string={"q": "332 Washington Street"})

    assert response.status_code == 200
    assert response.json[0]["label"] == "332 Washington St"
    assert response.json[0]["key"] == "202-21"


def test_map_distinguishes_scans_from_written_readings():
    client = app.server.test_client()
    response = client.get("/atlas/parcel-points")

    assert response.status_code == 200
    parcels = {row["key"]: row for row in response.json}
    assert "1951" in parcels["1-1"]["scans"]
    assert parcels["1-1"]["eras"] == []
    assert parcels["202-1"]["eras"] == ["1891", "1951"]
