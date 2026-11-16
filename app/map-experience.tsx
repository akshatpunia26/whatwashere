"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { GeoJSON as LeafletGeoJSON, LatLngBounds, Layer, Map as LeafletMap, PathOptions, Polygon, TileLayer } from "leaflet";
import type { WarpedMapLayer } from "@allmaps/leaflet";
import styles from "./page.module.css";

type Era = "1891" | "later" | "today";
type HistoricalEra = Exclude<Era, "today">;
type Basemap = "street" | "satellite";
type Notice = { kind: "loading" | "error" | "info"; message: string } | null;
type ParcelProperties = { GIS_PIN?: string; PCLBLOCK?: string; PCLLOT?: string; PROP_LOC?: string };
type GeoFeature = { type: "Feature"; properties: ParcelProperties; geometry: { type: string; coordinates: unknown } };
type FeatureCollection = { type: "FeatureCollection"; features: GeoFeature[] };
type BlockFeature = { type: "Feature"; properties: { block: string; lots: number }; geometry: { type: string; coordinates: unknown } };
type BlockCollection = { type: "FeatureCollection"; features: BlockFeature[] };
type AtlasOverview = {
  imageUrl: string;
  imageSize: [number, number];
  imageInfos: unknown[];
  sprites: Array<{ imageId: string; scaleFactor: number; x: number; y: number; width: number; height: number }>;
};
type LayerRecord = { layer: WarpedMapLayer; loadPromise?: Promise<void>; loaded: boolean; failed: boolean };
type Selection = { level: "block" | "parcel"; block: string; label: string; detail: string } | null;
type BoundedLayer = Layer & { getBounds: () => LatLngBounds; setStyle: (style: PathOptions) => void };

const ERAS: ReadonlyArray<{ id: Era; label: string; detail: string }> = [
  { id: "1891", label: "1891", detail: "Original atlas" },
  { id: "later", label: "1951", detail: "Revised atlas" },
  { id: "today", label: "Today", detail: "Modern map" },
];
const ANNOTATION_URLS: Record<HistoricalEra, string> = { "1891": "/maps/1891.json", later: "/maps/later.json" };
const OVERVIEW_URLS: Record<HistoricalEra, string> = { "1891": "/maps/1891-overview.json", later: "/maps/later-overview.json" };
const ERA_NAMES: Record<HistoricalEra, string> = { "1891": "1891 atlas", later: "1951 atlas" };
const HOBOKEN_BOUNDS: [[number, number], [number, number]] = [[40.7327, -74.045], [40.7601, -74.0192]];
const INITIAL_OPACITY = 78;

function isFeatureCollection(value: unknown): value is FeatureCollection {
  const candidate = value as Partial<FeatureCollection> | null;
  return candidate?.type === "FeatureCollection" && Array.isArray(candidate.features);
}

function isBlockCollection(value: unknown): value is BlockCollection {
  const candidate = value as Partial<BlockCollection> | null;
  return candidate?.type === "FeatureCollection" && Array.isArray(candidate.features);
}

function blockStyle(block: string, selectedBlock: string | null, zoom: number): PathOptions {
  const selected = block === selectedBlock;
  const close = zoom >= 18;
  return {
    color: selected ? "#d95532" : "#26302d",
    weight: selected ? 2.4 : close ? 0.55 : 0.85,
    opacity: selected ? 1 : close ? 0.12 : 0.34,
    fillColor: selected ? "#ef6a43" : "#f7f0da",
    fillOpacity: selected ? 0.09 : close ? 0 : 0.012,
    bubblingMouseEvents: false,
  };
}

function Icon({ name }: { name: "search" | "close" | "back" | "book" }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {name === "search" ? <path d="m15.5 15.5 4 4m-2-9a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z" /> : null}
      {name === "close" ? <path d="m6 6 12 12M18 6 6 18" /> : null}
      {name === "back" ? <path d="m15 5-7 7 7 7M8 12h11" /> : null}
      {name === "book" ? <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21.5v-16ZM20 5.5A2.5 2.5 0 0 0 17.5 3H13v16h4.5a2.5 2.5 0 0 1 2.5 2.5v-16Z" /> : null}
    </svg>
  );
}

export default function MapExperience() {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const baseLayersRef = useRef<Partial<Record<Basemap, TileLayer>>>({});
  const historicalLayersRef = useRef<Partial<Record<HistoricalEra, LayerRecord>>>({});
  const currentHistoricalLayerRef = useRef<WarpedMapLayer | null>(null);
  const historicalUnderlayRef = useRef<Polygon | null>(null);
  const blockLayerRef = useRef<LeafletGeoJSON | null>(null);
  const blockBoundsRef = useRef(new Map<string, LatLngBounds>());
  const lotsLayerRef = useRef<LeafletGeoJSON | null>(null);
  const parcelHighlightRef = useRef<Layer | null>(null);
  const parcelCacheRef = useRef(new Map<string, GeoFeature[]>());
  const selectedBlockRef = useRef<string | null>(null);
  const requestSequenceRef = useRef(0);
  const activeEraRef = useRef<Era>("1891");
  const opacityRef = useRef(INITIAL_OPACITY);
  const activateEraRef = useRef<(era: Era) => Promise<void>>(async () => undefined);
  const openBlockRef = useRef<(block: string, bounds?: LatLngBounds, focus?: GeoFeature) => Promise<void>>(async () => undefined);
  const openParcelRef = useRef<(feature: GeoFeature, move?: boolean) => void>(() => undefined);
  const refreshBlocksRef = useRef<() => void>(() => undefined);
  const mountedRef = useRef(false);

  const [activeEra, setActiveEra] = useState<Era>("1891");
  const [opacity, setOpacity] = useState(INITIAL_OPACITY);
  const [notice, setNotice] = useState<Notice>({ kind: "loading", message: "Opening the 1891 Hoboken atlas…" });
  const [mapReady, setMapReady] = useState(false);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<GeoFeature[]>([]);
  const [searchMessage, setSearchMessage] = useState("");
  const [selection, setSelection] = useState<Selection>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [basemap, setBasemap] = useState<Basemap>("street");

  const clearSelection = useCallback(() => {
    requestSequenceRef.current += 1;
    lotsLayerRef.current?.remove();
    lotsLayerRef.current = null;
    parcelHighlightRef.current?.remove();
    parcelHighlightRef.current = null;
    selectedBlockRef.current = null;
    setSelection(null);
    setSearchResults([]);
    setSearchMessage("");
    refreshBlocksRef.current();
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    let preloadTimer = 0;

    async function initialize() {
      try {
        const [{ default: L }, { WarpedMapLayer }] = await Promise.all([import("leaflet"), import("@allmaps/leaflet")]);
        if (cancelled || !mapContainerRef.current) return;

        const map = L.map(mapContainerRef.current, {
          center: [40.7464, -74.0315], zoom: 15, minZoom: 14, maxZoom: 22,
          maxBounds: HOBOKEN_BOUNDS, maxBoundsViscosity: 1, bounceAtZoomLimits: false,
          zoomControl: false, zoomSnap: 0.5, wheelPxPerZoomLevel: 90, preferCanvas: true,
        });
        mapRef.current = map;
        map.createPane("historicalUnderlay").style.zIndex = "250";
        L.control.zoom({ position: "bottomright" }).addTo(map);
        const streetLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxNativeZoom: 19, maxZoom: 22, updateWhenZooming: false, keepBuffer: 5,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        });
        const satelliteLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
          maxNativeZoom: 19, maxZoom: 22, updateWhenZooming: false, keepBuffer: 5,
          attribution: 'Imagery &copy; <a href="https://www.esri.com/">Esri</a>, Vantor, Earthstar Geographics, GIS User Community',
        });
        baseLayersRef.current = { street: streetLayer, satellite: satelliteLayer };
        streetLayer.addTo(map);

        const createLayerRecord = (): LayerRecord => ({
          layer: new WarpedMapLayer(undefined, {
            opacity: opacityRef.current / 100, zIndex: 300, anticipateInteraction: true,
            className: styles.historicalCanvas,
            requestViewportBufferRatio: 1.65, overviewRequestViewportBufferRatio: 10,
            pruneViewportBufferRatio: 12, overviewPruneViewportBufferRatio: 20,
            log2ScaleFactorCorrection: -0.9,
          }),
          loaded: false,
          failed: false,
        });
        historicalLayersRef.current = { "1891": createLayerRecord(), later: createLayerRecord() };

        const loadRecord = (era: HistoricalEra) => {
          const record = historicalLayersRef.current[era];
          if (!record || record.loaded || record.loadPromise) return record?.loadPromise;
          record.loadPromise = (async () => {
            const [annotationResponse, overviewResponse] = await Promise.all([
              fetch(ANNOTATION_URLS[era]), fetch(OVERVIEW_URLS[era]),
            ]);
            if (!annotationResponse.ok || !overviewResponse.ok) throw new Error("Atlas unavailable");
            const [annotation, overview] = await Promise.all([
              annotationResponse.json() as Promise<unknown>,
              overviewResponse.json() as Promise<AtlasOverview>,
            ]);
            if (cancelled) return;
            const results = record.layer.addGeoreferenceAnnotation(annotation, undefined, { failureMode: "best-effort" });
            if (!results.some((result) => result.ok)) throw new Error("No usable sheets");
            record.layer.addImageInfos(overview.imageInfos);
            const overviewImageUrl = new URL(overview.imageUrl, window.location.origin).toString();
            await record.layer.addSprites(overview.sprites, overviewImageUrl, overview.imageSize);
            record.loaded = true;
          })().catch((error) => {
            console.error(`${ERA_NAMES[era]} could not load`, error);
            record.failed = true;
          });
          return record.loadPromise;
        };

        activateEraRef.current = async (era: Era) => {
          if (currentHistoricalLayerRef.current && map.hasLayer(currentHistoricalLayerRef.current)) {
            map.removeLayer(currentHistoricalLayerRef.current);
          }
          currentHistoricalLayerRef.current = null;
          refreshBlocksRef.current();
          if (era === "today") {
            historicalUnderlayRef.current?.remove();
            if (mountedRef.current) setNotice(null);
            return;
          }
          const underlay = historicalUnderlayRef.current;
          if (underlay && !map.hasLayer(underlay)) underlay.addTo(map);
          const record = historicalLayersRef.current[era];
          if (!record) return;
          if (!record.loaded) {
            if (mountedRef.current) setNotice({ kind: "loading", message: `Opening ${ERA_NAMES[era]}…` });
            await loadRecord(era);
          }
          if (cancelled || activeEraRef.current !== era) return;
          if (record.failed || !record.loaded) {
            setNotice({ kind: "error", message: `The ${ERA_NAMES[era]} archive is temporarily unavailable.` });
            return;
          }
          record.layer.setOpacity(opacityRef.current / 100);
          record.layer.addTo(map);
          currentHistoricalLayerRef.current = record.layer;
          setNotice(null);
        };

        map.on("zoomend", () => refreshBlocksRef.current());

        const boundaryPromise = fetch("/data/hoboken-boundary.geojson")
          .then(async (response) => {
            if (!response.ok) throw new Error("Boundary unavailable");
            return response.json() as Promise<unknown>;
          })
          .then((boundary) => {
            if (cancelled) return;
            const ring = (boundary as { features?: Array<{ geometry?: { coordinates?: number[][][] } }> }).features?.[0]?.geometry?.coordinates?.[0];
            if (ring) {
              const hole = ring.map(([lng, lat]) => [lat, lng] as [number, number]);
              const underlay = L.polygon(hole, {
                pane: "historicalUnderlay", stroke: false, fillColor: "#eadfc8", fillOpacity: 0.26, interactive: false,
              });
              historicalUnderlayRef.current = underlay;
              if (activeEraRef.current !== "today") underlay.addTo(map);
            }
            L.geoJSON(boundary as never, {
              style: { color: "#f4eddd", weight: 1.25, opacity: 0.62, dashArray: "5 7", fillOpacity: 0 }, interactive: false,
            }).addTo(map);
          });

        const blocksPromise = fetch("/data/hoboken-blocks.geojson")
          .then(async (response) => {
            if (!response.ok) throw new Error("Blocks unavailable");
            return response.json() as Promise<unknown>;
          })
          .then((value) => {
            if (cancelled || !isBlockCollection(value)) return;
            const layer = L.geoJSON(value as never, {
              style: (feature) => {
                const block = (feature as unknown as BlockFeature | undefined)?.properties.block ?? "";
                return blockStyle(block, selectedBlockRef.current, map.getZoom());
              },
              onEachFeature: (rawFeature, rawLayer) => {
                const feature = rawFeature as unknown as BlockFeature;
                const interactiveLayer = rawLayer as BoundedLayer;
                blockBoundsRef.current.set(feature.properties.block, interactiveLayer.getBounds());
                interactiveLayer.on("mouseover", () => {
                  map.getContainer().style.cursor = "pointer";
                  if (selectedBlockRef.current !== feature.properties.block) {
                    interactiveLayer.setStyle({ color: "#d95532", weight: 1.8, opacity: 0.9, fillOpacity: 0.06 });
                  }
                });
                interactiveLayer.on("mouseout", () => {
                  map.getContainer().style.cursor = "";
                  refreshBlocksRef.current();
                });
                interactiveLayer.on("click", (event) => {
                  const mouseEvent = event as unknown as { originalEvent: MouseEvent };
                  L.DomEvent.stopPropagation(mouseEvent.originalEvent);
                  void openBlockRef.current(feature.properties.block, interactiveLayer.getBounds());
                });
              },
            }).addTo(map);
            blockLayerRef.current = layer;
            refreshBlocksRef.current = () => {
              layer.setStyle((feature) => {
                const block = (feature as unknown as BlockFeature | undefined)?.properties.block ?? "";
                return blockStyle(block, selectedBlockRef.current, map.getZoom());
              });
            };
          });

        void Promise.allSettled([boundaryPromise, blocksPromise]);
        setMapReady(true);
        await activateEraRef.current(activeEraRef.current);
        preloadTimer = window.setTimeout(() => {
          if (!cancelled) void loadRecord("later");
        }, 700);
      } catch (error) {
        console.error("Map initialization failed", error);
        setNotice({ kind: "error", message: "The map could not start. Reload it in a current browser to try again." });
      }
    }

    void initialize();
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") clearSelection();
    };
    window.addEventListener("keydown", handleEscape);
    return () => {
      cancelled = true;
      mountedRef.current = false;
      window.clearTimeout(preloadTimer);
      window.removeEventListener("keydown", handleEscape);
      mapRef.current?.remove();
      mapRef.current = null;
      baseLayersRef.current = {};
      historicalLayersRef.current = {};
      blockLayerRef.current = null;
      lotsLayerRef.current = null;
      parcelHighlightRef.current = null;
      currentHistoricalLayerRef.current = null;
      historicalUnderlayRef.current = null;
      activateEraRef.current = async () => undefined;
    };
  }, [clearSelection]);

  function openParcel(feature: GeoFeature, move = true) {
    const map = mapRef.current;
    if (!map) return;
    void import("leaflet").then(({ default: L }) => {
      if (selectedBlockRef.current !== feature.properties.PCLBLOCK) return;
      parcelHighlightRef.current?.remove();
      const highlight = L.geoJSON(feature as never, {
        style: { color: "#d95532", weight: 3.2, opacity: 1, fillColor: "#ed6a43", fillOpacity: 0.26, bubblingMouseEvents: false },
        interactive: false,
      }).addTo(map);
      parcelHighlightRef.current = highlight;
      if (move) {
        const bounds = highlight.getBounds();
        if (bounds.isValid()) map.fitBounds(bounds, { padding: [90, 90], maxZoom: 20, animate: false });
      }
      setSelection({
        level: "parcel", block: feature.properties.PCLBLOCK ?? "",
        label: feature.properties.PROP_LOC ?? "Selected property",
        detail: `Lot ${feature.properties.PCLLOT ?? "—"} · current parcel record`,
      });
    });
  }
  async function openBlock(block: string, bounds?: LatLngBounds, focus?: GeoFeature) {
    const map = mapRef.current;
    if (!map) return;
    const requestId = ++requestSequenceRef.current;
    selectedBlockRef.current = block;
    parcelHighlightRef.current?.remove();
    parcelHighlightRef.current = null;
    setSearchResults([]);
    setSearchMessage("");
    setSelection({ level: "block", block, label: "Selected city block", detail: "Opening its properties…" });
    refreshBlocksRef.current();
    if (bounds?.isValid()) map.fitBounds(bounds, { padding: [82, 82], maxZoom: 18, animate: false });

    try {
      let features = parcelCacheRef.current.get(block);
      if (!features) {
        const response = await fetch(`/api/parcels?q=${encodeURIComponent(`block ${block}`)}`);
        const data = (await response.json()) as unknown;
        if (!response.ok || !isFeatureCollection(data)) throw new Error("Block unavailable");
        features = data.features;
        parcelCacheRef.current.set(block, features);
      }
      if (requestId !== requestSequenceRef.current || selectedBlockRef.current !== block) return;
      const { default: L } = await import("leaflet");
      lotsLayerRef.current?.remove();
      const collection: FeatureCollection = { type: "FeatureCollection", features };
      const lotsLayer = L.geoJSON(collection as never, {
        style: { color: "#d95532", weight: 1.35, opacity: 0.78, fillColor: "#fff3d9", fillOpacity: 0.035, bubblingMouseEvents: false },
        onEachFeature: (rawFeature, layer) => {
          const parcel = rawFeature as unknown as GeoFeature;
          layer.on("mouseover", () => { map.getContainer().style.cursor = "pointer"; });
          layer.on("mouseout", () => { map.getContainer().style.cursor = ""; });
          layer.on("click", (event) => {
            const mouseEvent = event as unknown as { originalEvent: MouseEvent };
            L.DomEvent.stopPropagation(mouseEvent.originalEvent);
            openParcelRef.current(parcel);
          });
        },
      }).addTo(map);
      lotsLayerRef.current = lotsLayer;
      setSelection({
        level: "block", block, label: "Selected city block",
        detail: `${features.length} mapped properties · tap one to go inside`,
      });
      if (focus) {
        const matchingLot = features.find((feature) => feature.properties.PCLLOT === focus.properties.PCLLOT);
        openParcelRef.current(matchingLot ?? focus);
      }
    } catch {
      if (requestId !== requestSequenceRef.current) return;
      setSelection({
        level: "block", block, label: "Selected city block",
        detail: "Its property outlines are temporarily unavailable.",
      });
    }
  }
  useEffect(() => {
    openParcelRef.current = openParcel;
    openBlockRef.current = openBlock;
  });

  function selectEra(era: Era) {
    activeEraRef.current = era;
    setActiveEra(era);
    if (era === "today") setGuideOpen(false);
    void activateEraRef.current(era);
  }

  async function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = query.trim();
    if (cleaned.length < 2) {
      setSearchMessage("Enter a Hoboken street address.");
      return;
    }
    setSearching(true);
    setSearchMessage("");
    try {
      const response = await fetch(`/api/parcels?q=${encodeURIComponent(cleaned)}`);
      const data = (await response.json()) as unknown;
      if (!response.ok || !isFeatureCollection(data)) throw new Error("Search unavailable");
      setSearchResults(data.features);
      setSearchMessage(data.features.length ? `Choose one of ${data.features.length} matches` : "No Hoboken address matched that search.");
    } catch {
      setSearchResults([]);
      setSearchMessage("Address lookup is temporarily unavailable. You can still tap the map.");
    } finally {
      setSearching(false);
    }
  }

  function resetHoboken() {
    clearSelection();
    setQuery("");
    mapRef.current?.setView([40.7464, -74.0315], 15, { animate: false });
  }

  function selectBasemap(next: Basemap) {
    const map = mapRef.current;
    const nextLayer = baseLayersRef.current[next];
    if (!map || !nextLayer) return;
    Object.values(baseLayersRef.current).forEach((layer) => {
      if (layer && map.hasLayer(layer)) map.removeLayer(layer);
    });
    nextLayer.addTo(map).bringToBack();
    setBasemap(next);
  }

  function returnToBlock() {
    parcelHighlightRef.current?.remove();
    parcelHighlightRef.current = null;
    const block = selectedBlockRef.current;
    if (!block) return;
    const features = parcelCacheRef.current.get(block) ?? [];
    setSelection({ level: "block", block, label: "Selected city block", detail: `${features.length} mapped properties · tap one to go inside` });
    const bounds = blockBoundsRef.current.get(block);
    if (bounds?.isValid()) mapRef.current?.fitBounds(bounds, { padding: [82, 82], maxZoom: 18, animate: false });
  }

  return (
    <section className={styles.experience} aria-label="Historical Hoboken map explorer">
      <div ref={mapContainerRef} className={styles.map} aria-label="Interactive map" />
      <header className={styles.topbar}>
        <button type="button" className={styles.wordmark} onClick={resetHoboken}>
          <span>W</span><span><strong>What Was Here?</strong><small>Hoboken, New Jersey</small></span>
        </button>
        <div className={styles.searchWrap}>
          <form className={styles.search} onSubmit={submitSearch} role="search">
            <Icon name="search" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a Hoboken address" aria-label="Find a Hoboken address" />
            <button type="submit" disabled={searching}>{searching ? "Looking…" : "Find"}</button>
          </form>
          {searchMessage || searchResults.length > 0 ? (
            <div className={styles.searchResults} role="status">
              {searchMessage ? <p>{searchMessage}</p> : null}
              {searchResults.slice(0, 8).map((result, index) => (
                <button type="button" key={`${result.properties.GIS_PIN ?? "parcel"}-${index}`} onClick={() => {
                  const block = result.properties.PCLBLOCK;
                  if (block) void openBlockRef.current(block, blockBoundsRef.current.get(block), result);
                }}>
                  <span>{result.properties.PROP_LOC ?? "Unnamed property"}</span><small>Open this place through time</small>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </header>

      <div className={styles.basemapToggle} aria-label="Choose a base map">
        <button type="button" className={basemap === "street" ? styles.activeBasemap : undefined}
          aria-pressed={basemap === "street"} onClick={() => selectBasemap("street")}>Map</button>
        <button type="button" className={basemap === "satellite" ? styles.activeBasemap : undefined}
          aria-pressed={basemap === "satellite"} onClick={() => selectBasemap("satellite")}>Satellite</button>
      </div>

      {selection ? (
        <div className={styles.selectionCard} role="status">
          {selection.level === "parcel" ? (
            <button type="button" onClick={returnToBlock} aria-label="Back to selected block"><Icon name="back" /></button>
          ) : <span className={styles.selectionBeacon} aria-hidden="true" />}
          <span><strong>{selection.label}</strong><small>{selection.detail}</small></span>
          <button type="button" onClick={clearSelection} aria-label="Clear map selection"><Icon name="close" /></button>
        </div>
      ) : null}

      <div className={styles.timelineControls}>
        <nav className={styles.eraPicker} aria-label="Choose a map era">
          {ERAS.map((era) => (
            <button key={era.id} type="button" className={activeEra === era.id ? styles.activeEra : undefined}
              aria-pressed={activeEra === era.id} onClick={() => selectEra(era.id)} disabled={!mapReady}>
              <strong>{era.label}</strong><small>{era.detail}</small>
            </button>
          ))}
        </nav>
        {activeEra !== "today" ? (
          <>
            <label className={styles.opacityControl}>
              <span>Historical map</span>
              <input type="range" min="0" max="100" value={opacity} disabled={!mapReady}
                aria-label="Historical map opacity" onChange={(event) => {
                  const value = Number(event.target.value);
                  opacityRef.current = value;
                  setOpacity(value);
                  currentHistoricalLayerRef.current?.setOpacity(value / 100);
                }} />
              <output>{opacity}%</output>
            </label>
            <button type="button" className={styles.guideButton} onClick={() => setGuideOpen((open) => !open)}
              aria-expanded={guideOpen}>
              <Icon name="book" />Read the atlas
            </button>
          </>
        ) : null}
      </div>

      {guideOpen && activeEra !== "today" ? (
        <aside className={styles.atlasGuide} aria-label="How to read a Sanborn atlas">
          <div className={styles.guideHeading}><span>Sanborn field key</span><button type="button" onClick={() => setGuideOpen(false)} aria-label="Close atlas guide">×</button></div>
          <p>These were working fire-insurance documents. Color, initials, wall lines, stories, basements, water systems, and building use all carried meaning.</p>
          <div className={styles.materialKey}>
            <span><i className={styles.brickSwatch} />Brick or tile</span>
            <span><i className={styles.frameSwatch} />Frame or wood</span>
            <span><i className={styles.concreteSwatch} />Concrete or block</span>
            <span><i className={styles.resistiveSwatch} />Fire-resistive</span>
          </div>
          <dl>
            <div><dt>D / Dwg</dt><dd>Dwelling</dd></div><div><dt>S</dt><dd>Store</dd></div>
            <div><dt>F</dt><dd>Flat or apartment</dd></div><div><dt>Sal</dt><dd>Saloon</dd></div>
            <div><dt>2B</dt><dd>Two stories and basement</dd></div>
          </dl>
          <small>Symbols varied by edition; the original volume key remains the authority.</small>
        </aside>
      ) : null}

      {notice ? (
        <div className={`${styles.notice} ${notice.kind === "error" ? styles.errorNotice : ""}`}
          role={notice.kind === "error" ? "alert" : "status"} aria-live="polite">
          <span className={styles.noticeMark} aria-hidden="true" /><p>{notice.message}</p>
          {notice.kind !== "loading" ? <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss message">×</button> : null}
        </div>
      ) : null}
      <p className={styles.hint}>Historical layers are visual references. Parcel details are current records.</p>
    </section>
  );
}
