"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AddressMatch, Catalogue, Reading } from "./atlas-types";
import { appliesToLot, SANBORN_KEY, titleCase } from "./atlas-types";
import type { GeoJSON as LeafletGeoJSON, LatLngBounds, Layer, Map as LeafletMap, PathOptions, TileLayer } from "leaflet";
import type { WarpedMapLayer } from "@allmaps/leaflet";
import styles from "./page.module.css";

type Era = "1891" | "later" | "today";
type HistoricalEra = Exclude<Era, "today">;
type Basemap = "street" | "satellite";
type Notice = { kind: "loading" | "error" | "info"; message: string } | null;
type ParcelProperties = { PCLBLOCK?: string; PCLLOT?: string; PROP_LOC?: string; PROP_CLASS?: string; YR_CONSTR?: string; BLDG_DESC?: string };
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
type Selection = {
  level: "block" | "parcel"; block: string; label: string; detail: string;
  lot?: string; blockOutlines?: boolean; propertyClass?: string; constructionYear?: string; description?: string;
} | null;
const StoryTour = dynamic(() => import("./story-tour"));
type BoundedLayer = Layer & { getBounds: () => LatLngBounds; setStyle: (style: PathOptions) => void };

const ERAS: ReadonlyArray<{ id: Era; label: string; detail: string }> = [
  { id: "1891", label: "1891", detail: "Original atlas" },
  { id: "later", label: "c. 1951", detail: "Revised atlas" },
  { id: "today", label: "Today", detail: "Modern map" },
];
const ANNOTATION_URLS: Record<HistoricalEra, string> = { "1891": "/maps/1891.json", later: "/maps/later.json" };
const OVERVIEW_URLS: Record<HistoricalEra, string> = { "1891": "/maps/1891-overview.json", later: "/maps/later-overview.json" };
const ERA_NAMES: Record<HistoricalEra, string> = { "1891": "1891 atlas", later: "1951 atlas" };
const HOBOKEN_BOUNDS: [[number, number], [number, number]] = [[40.7327, -74.045], [40.7601, -74.0192]];
const INITIAL_OPACITY = 80;
const CITY_CENTER: [number, number] = [40.7464, -74.0315];
const CLASS_LABELS: Record<string, string> = {
  "1": "Vacant land", "2": "Residential", "4A": "Commercial", "4B": "Industrial",
  "4C": "Apartments", "15A": "Public school", "15B": "Other school", "15C": "Public property",
  "15D": "Church or charitable property", "15E": "Cemetery", "15F": "Other exempt",
};
let cataloguePromise: Promise<Catalogue> | undefined;
function loadCatalogue() {
  cataloguePromise ??= fetch("/api/history").then((response) => {
    if (!response.ok) throw new Error("History unavailable");
    return response.json() as Promise<Catalogue>;
  }).catch((error) => {
    cataloguePromise = undefined;
    throw error;
  });
  return cataloguePromise;
}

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
  const storyMarkerRef = useRef<Layer | null>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const guideRef = useRef<HTMLDialogElement>(null);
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
  const [searchResults, setSearchResults] = useState<AddressMatch[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeResult, setActiveResult] = useState(-1);
  const [searchMessage, setSearchMessage] = useState("");
  const [selection, setSelection] = useState<Selection>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [basemap, setBasemap] = useState<Basemap>("satellite");
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [noteMessage, setNoteMessage] = useState("");
  const [storyStep, setStoryStep] = useState<number | null>(null);
  const activeStory = storyStep === null ? null : catalogue?.stories[storyStep] ?? null;

  const clearSelection = useCallback(() => {
    requestSequenceRef.current += 1;
    lotsLayerRef.current?.remove();
    lotsLayerRef.current = null;
    parcelHighlightRef.current?.remove();
    parcelHighlightRef.current = null;
    selectedBlockRef.current = null;
    setSelection(null);
    setSearchOpen(false);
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
        const { default: L } = await import("leaflet");
        if (cancelled || !mapContainerRef.current) return;

        const map = L.map(mapContainerRef.current, {
          center: CITY_CENTER, zoom: 15, minZoom: 14, maxZoom: 22,
          maxBounds: HOBOKEN_BOUNDS, maxBoundsViscosity: 1, bounceAtZoomLimits: false,
          zoomControl: false, zoomSnap: 0.5, wheelPxPerZoomLevel: 90, preferCanvas: true,
        });
        mapRef.current = map;
        const resizeObserver = new ResizeObserver(() => map.invalidateSize({ pan: false, debounceMoveend: true }));
        resizeObserver.observe(map.getContainer());
        map.once("unload", () => resizeObserver.disconnect());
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
        satelliteLayer.addTo(map);
        setMapReady(true);
        const [{ WarpedMapLayer }, initialAnnotation, initialOverview] = await Promise.all([
          import("@allmaps/leaflet"), fetch(ANNOTATION_URLS["1891"]), fetch(OVERVIEW_URLS["1891"]),
        ]);
        if (cancelled) return;
        let initialResponses: [Response, Response] | null = [initialAnnotation, initialOverview];

        const createLayerRecord = (): LayerRecord => ({
          layer: new WarpedMapLayer(undefined, {
            opacity: opacityRef.current / 100, zIndex: 300, anticipateInteraction: true,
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
            const [annotationResponse, overviewResponse] = era === "1891" && initialResponses
              ? initialResponses
              : await Promise.all([fetch(ANNOTATION_URLS[era]), fetch(OVERVIEW_URLS[era])]);
            if (era === "1891") initialResponses = null;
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
            if (mountedRef.current) setNotice(null);
            return;
          }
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
        await activateEraRef.current(activeEraRef.current);
        preloadTimer = window.setTimeout(() => {
          if (!cancelled) void loadRecord("later");
        }, 1500);
      } catch (error) {
        console.error("Map initialization failed", error);
        setNotice({ kind: "error", message: "The map could not start. Reload it in a current browser to try again." });
      }
    }

    void initialize();
    return () => {
      cancelled = true;
      mountedRef.current = false;
      window.clearTimeout(preloadTimer);
      mapRef.current?.remove();
      mapRef.current = null;
      baseLayersRef.current = {};
      historicalLayersRef.current = {};
      blockLayerRef.current = null;
      lotsLayerRef.current = null;
      parcelHighlightRef.current = null;
      currentHistoricalLayerRef.current = null;
      storyMarkerRef.current = null;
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
        detail: "Parcel outline from New Jersey GIS",
        lot: feature.properties.PCLLOT, blockOutlines: true, propertyClass: feature.properties.PROP_CLASS,
        constructionYear: feature.properties.YR_CONSTR, description: feature.properties.BLDG_DESC,
      });
    });
  }
  async function openBlock(block: string, bounds?: LatLngBounds, focus?: GeoFeature) {
    const map = mapRef.current;
    if (!map) return;
    setStoryStep(null);
    const requestId = ++requestSequenceRef.current;
    selectedBlockRef.current = block;
    lotsLayerRef.current?.remove();
    lotsLayerRef.current = null;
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
      if (requestId !== requestSequenceRef.current || map !== mapRef.current) return;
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

  useEffect(() => {
    inspectorRef.current?.scrollTo({ top: 0 });
  }, [selection?.label, storyStep, activeEra]);

  useEffect(() => {
    const dialog = guideRef.current;
    if (guideOpen && dialog && !dialog.open) dialog.showModal();
    if (!guideOpen && dialog?.open) dialog.close();
  }, [guideOpen]);

  useEffect(() => {
    const term = query.trim();
    if (!searchOpen || term.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/addresses?q=${encodeURIComponent(term)}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Address search unavailable");
        const matches = await response.json() as AddressMatch[];
        if (controller.signal.aborted) return;
        setSearchResults(matches);
        setSearchMessage(matches.length ? "" : "No matching Hoboken addresses.");
      } catch {
        if (!controller.signal.aborted) setSearchMessage("Address search is temporarily unavailable.");
      }
    }, 140);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, searchOpen]);

  useEffect(() => {
    function outside(event: PointerEvent) {
      if (!searchRef.current?.contains(event.target as Node)) setSearchOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);

  useEffect(() => {
    if (!notesOpen && storyStep === null && selection?.level !== "parcel") return;
    let cancelled = false;
    loadCatalogue().then((data) => {
      if (!cancelled) {
        setCatalogue(data);
        setHistoryError(false);
      }
    }).catch(() => {
      if (!cancelled) setHistoryError(true);
    });
    return () => { cancelled = true; };
  }, [storyStep, selection?.level, notesOpen]);

  useEffect(() => {
    let cancelled = false;
    storyMarkerRef.current?.remove();
    storyMarkerRef.current = null;
    if (!mapReady || !activeStory) return;
    const map = mapRef.current;
    if (!map) return;
    if (!activeStory.point) {
      map.setView(CITY_CENTER, 15, { animate: false });
      return;
    }
    const point = activeStory.point;
    void import("leaflet").then(({ default: L }) => {
      if (cancelled) return;
      map.setView(point, 17, { animate: false });
      const label = document.createElement("span");
      label.textContent = activeStory.title;
      storyMarkerRef.current = L.circleMarker(point, {
        radius: 9, color: "#fffdf7", fillColor: "#ae4d31", fillOpacity: 1, weight: 3,
      }).bindTooltip(label).addTo(map);
    });
    return () => { cancelled = true; storyMarkerRef.current?.remove(); };
  }, [mapReady, activeStory]);

  function chooseAddress(result: AddressMatch) {
    clearSelection();
    setStoryStep(null);
    setQuery(titleCase(result.address));
    selectedBlockRef.current = result.block;
    const map = mapRef.current;
    if (map) {
      map.setView([result.lat, result.lon], 18, { animate: false });
      const sequence = requestSequenceRef.current;
      void import("leaflet").then(({ default: L }) => {
        if (sequence !== requestSequenceRef.current || mapRef.current !== map) return;
        parcelHighlightRef.current = L.circleMarker([result.lat, result.lon], {
          radius: 8, color: "#fffdf7", fillColor: "#ae4d31", fillOpacity: 1, weight: 3,
        }).addTo(map);
      });
    }
    setSelection({
      level: "parcel", block: result.block, lot: result.lot, label: titleCase(result.address),
      detail: "Parcel point from New Jersey GIS", propertyClass: result.propertyClass,
      constructionYear: result.constructionYear, description: result.description,
    });
    refreshBlocksRef.current();
  }

  async function openAtlasNote(reading: Reading) {
    const sequence = ++requestSequenceRef.current;
    setNoteMessage("");
    try {
      const response = await fetch(`/api/addresses?q=${encodeURIComponent(reading.address)}`);
      if (!response.ok) throw new Error("Address lookup unavailable");
      const matches = await response.json() as AddressMatch[];
      if (requestSequenceRef.current !== sequence) return;
      const place = matches.find((result) => appliesToLot(reading, result.block, result.lot));
      if (!place) {
        setNoteMessage("This reading has no definite modern parcel in the address index. The source sheet is linked below.");
        return;
      }
      chooseAddress(place);
      selectEra(reading.era === "1951" ? "later" : "1891");
    } catch {
      if (requestSequenceRef.current === sequence) setNoteMessage("Address lookup is unavailable. Open the source sheet below.");
    }
  }

  function resetHoboken() {
    clearSelection();
    setStoryStep(null);
    setQuery("");
    selectBasemap("satellite");
    opacityRef.current = INITIAL_OPACITY;
    setOpacity(INITIAL_OPACITY);
    selectEra("1891");
    mapRef.current?.setView(CITY_CENTER, 15, { animate: false });
  }

  function openTour() {
    clearSelection();
    setQuery("");
    setHistoryError(false);
    setStoryStep(0);
    selectEra("today");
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

  const noteEra = activeEra === "later" ? "1951" : activeEra;
  const readings = catalogue && selection?.lot
    ? catalogue.readings.filter((reading) => reading.era === noteEra &&
        appliesToLot(reading, selection.block, selection.lot!))
    : [];
  const resultsVisible = searchOpen && query.trim().length >= 2 && (searchResults.length > 0 || searchMessage);

  const eraPicker = (
    <nav className={styles.eraPicker} aria-label="Choose a map era">
      {ERAS.map((era) => (
        <button key={era.id} type="button" aria-pressed={activeEra === era.id} onClick={() => selectEra(era.id)} disabled={!mapReady}>
          <strong>{era.label}</strong><small>{era.detail}</small>
        </button>
      ))}
    </nav>
  );

  return (
    <section className={styles.experience} aria-label="Historical Hoboken map explorer">
      <header className={styles.topbar}>
        <div className={styles.brand}><h1>What Was Here?</h1><span>HOBOKEN ATLAS</span></div>
        <div className={styles.searchWrap} ref={searchRef}>
          <div className={styles.search} role="search">
            <Icon name="search" />
            <input value={query} placeholder="Find a Hoboken address" aria-label="Find a Hoboken address"
              role="combobox" aria-autocomplete="list" aria-expanded={Boolean(resultsVisible)}
              aria-controls="public-address-results"
              aria-activedescendant={activeResult >= 0 && resultsVisible ? `public-address-${activeResult}` : undefined}
              onChange={(event) => {
                setQuery(event.target.value);
                setSearchOpen(true);
                setSearchResults([]);
                setSearchMessage("");
                setActiveResult(-1);
              }}
              onFocus={() => { if (query.trim().length >= 2) setSearchOpen(true); }}
              onKeyDown={(event) => {
                if (event.key === "Escape") setSearchOpen(false);
                if (!resultsVisible || !searchResults.length) return;
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  const delta = event.key === "ArrowDown" ? 1 : -1;
                  setActiveResult((index) => index < 0 && delta < 0 ? searchResults.length - 1 :
                    (index + delta + searchResults.length) % searchResults.length);
                }
                if (event.key === "Enter") chooseAddress(searchResults[Math.max(0, activeResult)]);
              }}
            />
            {query ? <button type="button" onClick={resetHoboken} aria-label="Clear address and reset map"><Icon name="close" /></button> : null}
          </div>
          {resultsVisible ? <div className={styles.searchResults} id="public-address-results" role="listbox" aria-label="Matching addresses">
            {searchMessage ? <p role="status">{searchMessage}</p> : null}
            {searchResults.map((result, index) => (
              <button type="button" key={`${result.address}-${result.block}-${result.lot}`}
                id={`public-address-${index}`} role="option" aria-selected={index === activeResult}
                onClick={() => chooseAddress(result)}>
                <span>{titleCase(result.address)}</span><small>Block {result.block} · Lot {result.lot}</small>
              </button>
            ))}
          </div> : null}
        </div>
        <div className={styles.headerActions}>
          <button type="button" aria-pressed={storyStep !== null} onClick={storyStep === null ? openTour : resetHoboken}>
            {storyStep === null ? "Story tour" : "Back to map"}
          </button>
          <button type="button" onClick={() => setGuideOpen(true)}>Start here</button>
        </div>
      </header>
      <div className={styles.workspace}>
        <div className={styles.mapPanel}>
          <div className={styles.mapControls}>
            <button type="button" onClick={resetHoboken}>Reset map</button>
            <div className={styles.basemapToggle} aria-label="Choose a base map">
              <button type="button" aria-pressed={basemap === "satellite"} onClick={() => selectBasemap("satellite")}>Satellite</button>
              <button type="button" aria-pressed={basemap === "street"} onClick={() => selectBasemap("street")}>Street</button>
            </div>
            {activeEra !== "today" ? <label className={styles.opacityControl}>
              <span>Scan opacity</span>
              <input type="range" min="0" max="100" value={opacity} aria-label="Scan opacity"
                onChange={(event) => {
                  const value = Number(event.target.value);
                  opacityRef.current = value;
                  setOpacity(value);
                  currentHistoricalLayerRef.current?.setOpacity(value / 100);
                }} />
              <output>{opacity}%</output>
            </label> : null}
          </div>
          <div ref={mapContainerRef} className={styles.map} aria-label="Interactive map" />
          <p className={styles.mapStatus} role={notice?.kind === "error" ? "alert" : "status"}>
            {notice?.message ?? (activeStory ? (activeStory.point ? "Story location" : "No verified map pin for this story") :
              activeEra === "today" ? "Today · Select a block or search for an address" : ERA_NAMES[activeEra])}
          </p>
        </div>
        <aside ref={inspectorRef} className={styles.inspector} aria-label={storyStep !== null ? "Story tour" : "Place details"}>
          {storyStep !== null ? (catalogue?.stories.length ?
            <>{eraPicker}<StoryTour catalog={catalogue} step={storyStep} onStep={setStoryStep} /></> :
            <p role="status">{historyError ? "Stories are temporarily unavailable." : "Opening the story tour…"}</p>
          ) : <>
            <p className={styles.eyebrow}>{selection ? `Block ${selection.block}${selection.lot ? ` · Lot ${selection.lot}` : ""}` : "HOBOKEN, NEW JERSEY"}</p>
            <h2>{selection ? titleCase(selection.label) : "Explore the atlas"}</h2>
            {eraPicker}
            {!selection ? <p>Search for an address or select a block. Choose an era to compare it with the city today.</p> : null}
            {selection?.level === "block" ? <p>{selection.detail}</p> : null}
            {selection?.level === "parcel" && activeEra === "today" ? <dl className={styles.facts}>
              <dt>Property class</dt><dd>{selection.propertyClass ? CLASS_LABELS[selection.propertyClass] ?? selection.propertyClass : "Unavailable"}</dd>
              <dt>Listed construction year</dt><dd>{selection.constructionYear && Number(selection.constructionYear) > 0 ? selection.constructionYear : "Unavailable"}</dd>
              <dt>Source</dt><dd>{selection.detail}</dd>
              {selection.description ? <><dt>Assessor description</dt><dd>{selection.description}</dd></> : null}
            </dl> : null}
            {selection?.level === "parcel" && activeEra !== "today" ? (
              readings.length ? readings.map((reading) => <article key={reading.id} className={styles.reading}>
                <h3>{reading.name}</h3>
                {reading.historicAddress ? <p className={styles.quiet}>{reading.historicAddress}</p> : null}
                <p>{reading.notes}</p>
                <a href={reading.source} target="_blank" rel="noreferrer">View sheet {reading.sheet} ↗</a>
              </article>) : <p>{historyError ? "Atlas notes are temporarily unavailable." : !catalogue ? "Checking the atlas notes…" :
                "There is no written atlas note for this lot in this era. Inspect the map around the parcel point for the visible evidence."}</p>
            ) : null}
            {selection?.level === "parcel" && selection.blockOutlines ?
              <button type="button" onClick={returnToBlock}>Back to block</button> : null}
            <details className={styles.key} onToggle={(event) => setNotesOpen(event.currentTarget.open)}>
              <summary>Browse places with atlas notes</summary>
              <p>Read a named historical place. If the parcel match is uncertain, open the source sheet.</p>
              {noteMessage ? <p role="status">{noteMessage}</p> : null}
              {catalogue ? <ul className={styles.noteIndex}>
                {catalogue.readings.map((reading) => <li key={reading.id}>
                  <button type="button" onClick={() => void openAtlasNote(reading)}>
                    {reading.name} · {reading.era === "1951" ? "c. 1951" : reading.era}
                  </button>
                  <a href={reading.source} target="_blank" rel="noreferrer">Sheet {reading.sheet} ↗</a>
                </li>)}
              </ul> : <p role="status">{historyError ? "Atlas notes are temporarily unavailable." : "Opening the atlas notes…"}</p>}
            </details>
            <details className={styles.key}>
              <summary>Read the atlas colors and lines</summary>
              <p>Yellow commonly marks wood frame and pink marks brick or tile. Blue can indicate concrete or block. Use each edition’s key.</p>
              <p>The original sheets can face different directions. The map fits them to today’s street crossings. Lower the opacity to spot offsets.</p>
              <a href={SANBORN_KEY} target="_blank" rel="noreferrer">Library of Congress map key ↗</a>
            </details>
          </>}
        </aside>
      </div>
      <dialog ref={guideRef} className={styles.guide} aria-label="How to explore" onClose={() => setGuideOpen(false)}>
        <header><h2>Find out what was here</h2><button type="button" onClick={() => setGuideOpen(false)}>Close</button></header>
        <ol>
          <li>Type a Hoboken address or click a block on the map.</li>
          <li>Switch to 1891 or c. 1951 and lower opacity to compare the streets.</li>
          <li>Read the atlas notes where available and open the full sheet to check the source.</li>
          <li>Open Story tour to visit places across the city and answer trivia.</li>
        </ol>
      </dialog>
    </section>
  );
}
