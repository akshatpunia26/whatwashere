from pathlib import Path

import pandas as pd
import plotly.graph_objects as go
from dash import Dash, Input, Output, callback, dash_table, dcc, html
from flask import send_from_directory

from dashboard.repository import ParcelRepository


root = Path(__file__).resolve().parents[1]
data = ParcelRepository(
    root / "data" / "hoboken_parcels.csv",
    root / "data" / "historical_blocks.csv",
)
parcels = data.load()
history = data.load_history()

class_names = {
    "1": "Vacant",
    "2": "Residential",
    "4A": "Commercial",
    "4B": "Industrial",
    "4C": "Apartment",
    "15D": "Public school",
    "15F": "Other exempt",
}


def choices(col):
    vals = sorted(x for x in parcels[col].unique() if x)
    return [{"label": x, "value": x} for x in vals]


def class_choices():
    vals = sorted(x for x in parcels["PROP_CLASS"].unique() if x)
    return [
        {"label": f"{x} - {class_names.get(x, 'Other')}", "value": x}
        for x in vals
    ]


def summary(df):
    if df.empty:
        return "No current parcels match these filters."
    lots = df[["PCLBLOCK", "PCLLOT"]].drop_duplicates().shape[0]
    common = df["PROP_CLASS"].replace("", pd.NA).dropna().mode()
    common = common.iloc[0] if not common.empty else "unknown"
    years = pd.to_numeric(df["YR_CONSTR"], errors="coerce")
    years = years[years > 0]
    year = str(int(years.median())) if not years.empty else "not available"
    name = class_names.get(common, "Other")
    return f"{lots} different lots. Most records are class {common} ({name}). Median listed construction year: {year}."


def make_map(df, row=0):
    good = df.dropna(subset=["LAT", "LON"])
    fig = go.Figure()
    center = {"lat": 40.740866, "lon": -74.031206}
    zoom = 15
    if not good.empty:
        fig.add_trace(
            go.Scattermapbox(
                lat=good["LAT"],
                lon=good["LON"],
                text=good["PROP_LOC"],
                mode="markers",
                marker={"size": 7, "color": "#315a7d", "opacity": 0.55},
                hovertemplate="%{text}<extra></extra>",
                name="matching parcels",
            )
        )
        row = row if row < len(good) else 0
        place = data.parcel(good.iloc[row])
        point = place.point
        center = {"lat": point.y, "lon": point.x}
        zoom = 17
        fig.add_trace(
            go.Scattermapbox(
                lat=[point.y],
                lon=[point.x],
                text=[place.address],
                mode="markers",
                marker={"size": 15, "color": "#b43b2b"},
                hovertemplate="%{text}<extra></extra>",
                name="selected row",
            )
        )
    fig.update_layout(
        mapbox={"style": "open-street-map", "center": center, "zoom": zoom},
        margin={"l": 0, "r": 0, "t": 0, "b": 0},
        height=420,
        legend={"orientation": "h"},
    )
    return fig


app = Dash(__name__, title="What Was Here")
server = app.server


@server.route("/maps/<path:name>")
def maps(name):
    return send_from_directory(root / "public" / "maps", name)


box = {"border": "1px solid #bbb", "padding": "12px", "background": "white"}
history_text = []
for row in history.to_dict("records"):
    places = f" Named places: {row['landmark']}." if row["landmark"] else ""
    history_text.append(
        html.P(
            [
                html.Strong(f"{row['era']}: "),
                f"sheet {row['sheet']}, old block {row['atlas_block']}, current block {row['current_block']}. ",
                f"{row['primary_use']}.{places} {row['notes']}",
            ]
        )
    )
app.layout = html.Main(
    [
        html.H1("What Was Here"),
        html.P("This page compares two Sanborn map readings with current Hoboken parcel data."),
        html.H2("Historical map images"),
        html.Div(
            [
                html.Div(
                    [
                        html.Img(src="/maps/1891-overview.jpg", style={"width": "100%"}),
                        html.P("1891 atlas. The reviewed record is sheet 8L, old block 189, now block 190."),
                    ],
                    style=box,
                ),
                html.Div(
                    [
                        html.Img(src="/maps/later-overview.jpg", style={"width": "100%"}),
                        html.P("1951 atlas. The reviewed record is sheet 30, block 190."),
                    ],
                    style=box,
                ),
            ],
            style={"display": "grid", "gridTemplateColumns": "repeat(auto-fit, minmax(280px, 1fr))", "gap": "12px"},
        ),
        html.P("These are image readings, not parcel-by-parcel historical records. More sheets can be transcribed into the same CSV later."),
        html.Div(history_text, style=box),
        html.H2("Current parcel data"),
        html.P("Block 190 is selected first because it is the block with historical readings."),
        html.Div(
            [
                html.Div([html.Label("Block"), dcc.Dropdown(id="block", options=choices("PCLBLOCK"), value="190", clearable=True)]),
                html.Div([html.Label("Address"), dcc.Input(id="address", type="search", placeholder="Example: Garden St", debounce=True, style={"width": "100%", "height": "34px"})]),
                html.Div([html.Label("Property class"), dcc.Dropdown(id="property-class", options=class_choices(), placeholder="All classes")]),
            ],
            style={"display": "grid", "gridTemplateColumns": "repeat(auto-fit, minmax(190px, 1fr))", "gap": "12px"},
        ),
        html.H3(id="count"),
        html.P(id="summary"),
        dash_table.DataTable(
            id="table",
            columns=[
                {"name": "Address", "id": "PROP_LOC"},
                {"name": "Block", "id": "PCLBLOCK"},
                {"name": "Lot", "id": "PCLLOT"},
                {"name": "Class", "id": "PROP_CLASS"},
                {"name": "Year built", "id": "YR_CONSTR"},
            ],
            row_selectable="single",
            selected_rows=[0],
            page_size=10,
            style_table={"overflowX": "auto"},
            style_cell={"textAlign": "left"},
        ),
        html.P("Click a row to highlight that current property on the map."),
        dcc.Graph(id="map"),
        html.P("More map sheets can be read later and added to data/historical_blocks.csv."),
    ],
    style={"maxWidth": "1050px", "margin": "20px auto", "padding": "0 14px 40px", "fontFamily": "Arial, sans-serif", "lineHeight": "1.4"},
)


@callback(
    Output("count", "children"),
    Output("summary", "children"),
    Output("table", "data"),
    Output("map", "figure"),
    Input("block", "value"),
    Input("address", "value"),
    Input("property-class", "value"),
    Input("table", "selected_rows"),
)
def update_view(block, address, prop_class, selected):
    df = data.filter(parcels, block or "", address or "", prop_class or "")
    shown = df.head(250)
    row = selected[0] if selected else 0
    return f"{len(df):,} matching records", summary(df), shown.to_dict("records"), make_map(shown, row)
