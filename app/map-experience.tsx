"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AddressMatch, Catalogue } from "./atlas-types";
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
  lot?: string; lots?: string[]; outline?: boolean; propertyClass?: string; constructionYear?: string; description?: string;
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

function containsPoint(geometry: GeoFeature["geometry"], lat: number, lon: number) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates as number[][][]]
    : geometry.type === "MultiPolygon" ? geometry.coordinates as number[][][][] : [];
  function inside(ring: number[][]) {
    let found = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[i];
      const [x2, y2] = ring[j];
      if ((y1 > lat) !== (y2 > lat) && lon < x1 + (x2 - x1) * (lat - y1) / (y2 - y1)) found = !found;
    }
    return found;
  }
  return polygons.some(([outline, ...holes]) => outline && inside(outline) && !holes.some(inside));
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
  const tourOriginRef = useRef<{ era: Era; center: [number, number]; zoom: number } | null>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const guideRef = useRef<HTMLDialogElement>(null);
  const blocksRef = useRef<BlockFeature[]>([]);
  const blockBoundsRef = useRef(new Map<string, LatLngBounds>());
  const lotsLayerRef = useRef<LeafletGeoJSON | null>(null);
  const parcelHighlightRef = useRef<Layer | null>(null);
  const parcelCacheRef = useRef(new Map<string, GeoFeature[]>());
  const selectedBlockRef = useRef<string | null>(null);
  const requestSequenceRef = useRef(0);
  const blockRequestRef = useRef<AbortController | null>(null);
  const activeEraRef = useRef<Era>("1891");
  const opacityRef = useRef(INITIAL_OPACITY);
  const activateEraRef = useRef<(era: Era) => Promise<void>>(async () => undefined);
  const openBlockRef = useRef<(block: string, bounds?: LatLngBounds, point?: [number, number]) => Promise<void>>(async () => undefined);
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
  const [storyStep, setStoryStep] = useState<number | null>(null);
  const [showNeighbors, setShowNeighbors] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");
  const tourOpen = storyStep !== null;
  const activeStory = storyStep === null ? null : catalogue?.stories[storyStep] ?? null;

  const clearSelection = useCallback(() => {
    requestSequenceRef.current += 1;
    blockRequestRef.current?.abort();
    lotsLayerRef.current?.remove();
    lotsLayerRef.current = null;
    parcelHighlightRef.current?.remove();
    parcelHighlightRef.current = null;
    selectedBlockRef.current = null;
    setSelection(null);
    setSearchOpen(false);
    setSearchResults([]);
    setSearchMessage("");
    setShowNeighbors(false);
    setLocationMessage("");
    refreshBlocksRef.current();
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    const blockBounds = blockBoundsRef.current;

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
          maxNativeZoom: 19, maxZoom: 22, updateWhenZooming: false, keepBuffer: 2,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        });
        const satelliteLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
          maxNativeZoom: 19, maxZoom: 22, updateWhenZooming: false, keepBuffer: 2,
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
            requestViewportBufferRatio: 1, overviewRequestViewportBufferRatio: 2,
            pruneViewportBufferRatio: 3, overviewPruneViewportBufferRatio: 4,
            log2ScaleFactorCorrection: -0.9,
          }),
          loaded: false,
          failed: false,
        });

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
          if (era !== "today" && currentHistoricalLayerRef.current === historicalLayersRef.current[era]?.layer) return;
          if (currentHistoricalLayerRef.current && map.hasLayer(currentHistoricalLayerRef.current)) {
            const previousLayer = currentHistoricalLayerRef.current;
            map.removeLayer(previousLayer);
            previousLayer.resizeObserver?.disconnect();
          }
          currentHistoricalLayerRef.current = null;
          refreshBlocksRef.current();
          if (era === "today") {
            if (mountedRef.current) setNotice(null);
            return;
          }
          const record = historicalLayersRef.current[era] ??= createLayerRecord();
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
            blocksRef.current = value.features;
            const layer = L.geoJSON(value as never, {
              style: (feature) => {
                const block = (feature as unknown as BlockFeature | undefined)?.properties.block ?? "";
                return blockStyle(block, selectedBlockRef.current, map.getZoom());
              },
              onEachFeature: (rawFeature, rawLayer) => {
                const feature = rawFeature as unknown as BlockFeature;
                const interactiveLayer = rawLayer as BoundedLayer;
                blockBounds.set(feature.properties.block, interactiveLayer.getBounds());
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
            refreshBlocksRef.current = () => {
              layer.setStyle((feature) => {
                const block = (feature as unknown as BlockFeature | undefined)?.properties.block ?? "";
                return blockStyle(block, selectedBlockRef.current, map.getZoom());
              });
            };
          });

        void Promise.allSettled([boundaryPromise, blocksPromise]);
        await activateEraRef.current(activeEraRef.current);
      } catch (error) {
        console.error("Map initialization failed", error);
        setNotice({ kind: "error", message: "The map could not start. Reload it in a current browser to try again." });
      }
    }

    void initialize();
    return () => {
      cancelled = true;
      mountedRef.current = false;
      blockRequestRef.current?.abort();
      mapRef.current?.remove();
      mapRef.current = null;
      baseLayersRef.current = {};
      historicalLayersRef.current = {};
      blocksRef.current = [];
      blockBounds.clear();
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
      setShowNeighbors(false);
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
        lot: feature.properties.PCLLOT, outline: true, propertyClass: feature.properties.PROP_CLASS,
        constructionYear: feature.properties.YR_CONSTR, description: feature.properties.BLDG_DESC,
      });
    });
  }
  async function openBlock(block: string, bounds?: LatLngBounds, point?: [number, number]) {
    const map = mapRef.current;
    if (!map) return;
    setStoryStep(null);
    tourOriginRef.current = null;
    setLocationMessage("");
    setShowNeighbors(false);
    blockRequestRef.current?.abort();
    const controller = new AbortController();
    blockRequestRef.current = controller;
    const requestId = ++requestSequenceRef.current;
    selectedBlockRef.current = block;
    lotsLayerRef.current?.remove();
    lotsLayerRef.current = null;
    parcelHighlightRef.current?.remove();
    parcelHighlightRef.current = null;
    setSearchResults([]);
    setSearchMessage("");
    setSelection({ level: "block", block, label: `Block ${block}`, detail: "Finding the lots on this block…" });
    refreshBlocksRef.current();
    if (bounds?.isValid()) map.fitBounds(bounds, { padding: [34, 34], maxZoom: 18, animate: false });

    try {
      let features = parcelCacheRef.current.get(block);
      if (!features) {
        const response = await fetch(`/api/parcels?q=${encodeURIComponent(`block ${block}`)}`, { signal: controller.signal });
        const data = (await response.json()) as unknown;
        if (!response.ok || !isFeatureCollection(data)) throw new Error("Block unavailable");
        features = data.features;
        if (parcelCacheRef.current.size >= 20) {
          const oldest = parcelCacheRef.current.keys().next().value;
          if (oldest) parcelCacheRef.current.delete(oldest);
        }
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
        level: "block", block, label: `Block ${block}`,
        lots: [...new Set(features.map((feature) => feature.properties.PCLLOT).filter(Boolean))] as string[],
        detail: features.length ? "Tap an outlined lot to see its history." : "There are no parcel outlines available for this block.",
      });
      if (point) {
        const matchingLot = features.find((feature) => containsPoint(feature.geometry, ...point));
        if (matchingLot) openParcelRef.current(matchingLot);
      }
    } catch {
      if (requestId !== requestSequenceRef.current) return;
      setSelection({
        level: "block", block, label: `Block ${block}`,
        detail: "Parcel outlines are temporarily unavailable. You can still compare the maps.",
      });
    }
  }
  useEffect(() => {
    openParcelRef.current = openParcel;
    openBlockRef.current = openBlock;
  });

  useEffect(() => {
    const map = mapRef.current;
    const lots = lotsLayerRef.current;
    const parcel = parcelHighlightRef.current;
    if (!map) return;
    if (!tourOpen && (selection?.level === "block" || showNeighbors)) lots?.addTo(map);
    else lots?.remove();
    if (tourOpen) parcel?.remove();
    else parcel?.addTo(map);
  }, [selection, showNeighbors, tourOpen]);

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
    if (storyStep === null && !selection) return;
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
  }, [storyStep, selection]);

  useEffect(() => {
    let cancelled = false;
    storyMarkerRef.current?.remove();
    storyMarkerRef.current = null;
    if (!mapReady || !activeStory?.locations.length) return;
    const map = mapRef.current;
    if (!map) return;
    void import("leaflet").then(({ default: L }) => {
      if (cancelled) return;
      const markers = activeStory.locations.map(({ label, lat, lon }) => {
        const tooltip = document.createElement("span");
        tooltip.textContent = label;
        return L.circleMarker([lat, lon], {
          radius: 9, color: "#fffdf7", fillColor: "#ae4d31", fillOpacity: 1, weight: 3,
        }).bindTooltip(tooltip);
      });
      const stops = L.featureGroup(markers).addTo(map);
      storyMarkerRef.current = stops;
      map.fitBounds(stops.getBounds(), { maxZoom: 17, padding: [32, 32], animate: false });
    });
    return () => { cancelled = true; storyMarkerRef.current?.remove(); };
  }, [mapReady, activeStory]);

  function chooseAddress(result: AddressMatch) {
    if (tourOriginRef.current) selectEra(tourOriginRef.current.era);
    tourOriginRef.current = null;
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

  function locateMe() {
    if (!navigator.geolocation) {
      setLocationMessage("Location is unavailable. Search for an address instead.");
      return;
    }
    const sequence = requestSequenceRef.current;
    setLocationMessage("Looking for your location…");
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (sequence !== requestSequenceRef.current) return;
      const { latitude, longitude } = coords;
      const block = blocksRef.current.find((feature) => containsPoint(feature.geometry, latitude, longitude));
      if (block) {
        const id = block.properties.block;
        setLocationMessage("");
        setQuery("");
        void openBlock(id, blockBoundsRef.current.get(id), coords.accuracy <= 40 ? [latitude, longitude] : undefined);
      } else {
        setLocationMessage("No Hoboken block found at your location. You can still search for an address.");
      }
    }, () => {
      if (sequence === requestSequenceRef.current) setLocationMessage("Couldn’t get your location. Try an address or tap the map.");
    }, { timeout: 8000, maximumAge: 30000, enableHighAccuracy: true });
  }

  function resetHoboken() {
    tourOriginRef.current = null;
    clearSelection();
    setStoryStep(null);
    setLocationMessage("");
    setQuery("");
    selectBasemap("satellite");
    opacityRef.current = INITIAL_OPACITY;
    setOpacity(INITIAL_OPACITY);
    selectEra("1891");
    mapRef.current?.setView(CITY_CENTER, 15, { animate: false });
  }

  function openTour() {
    const map = mapRef.current;
    const center = map?.getCenter();
    tourOriginRef.current = {
      era: activeEra,
      center: center ? [center.lat, center.lng] : CITY_CENTER,
      zoom: map?.getZoom() ?? 15,
    };
    setSearchOpen(false);
    setLocationMessage("");
    setHistoryError(false);
    setStoryStep(0);
    selectEra("today");
  }

  function closeTour() {
    const previous = tourOriginRef.current;
    tourOriginRef.current = null;
    setStoryStep(null);
    if (previous) {
      selectEra(previous.era);
      mapRef.current?.setView(previous.center, previous.zoom, { animate: false });
    }
  }

  function selectBasemap(next: Basemap) {
    const map = mapRef.current;
    const nextLayer = baseLayersRef.current[next];
    if (!map || !nextLayer || map.hasLayer(nextLayer)) return;
    Object.values(baseLayersRef.current).forEach((layer) => {
      if (layer && map.hasLayer(layer)) map.removeLayer(layer);
    });
    nextLayer.addTo(map).bringToBack();
    setBasemap(next);
  }

  function returnToBlock() {
    const block = selectedBlockRef.current;
    if (!block) return;
    void openBlock(block, blockBoundsRef.current.get(block));
  }

  const noteEra = activeEra === "later" ? "1951" : activeEra;
  const lot = selection?.lot;
  const lotReadings = catalogue && selection && lot
    ? catalogue.readings.filter((reading) => appliesToLot(reading, selection.block, lot)) : [];
  const readings = lotReadings.filter((reading) => reading.era === noteEra);
  const blockLots = selection?.lots ?? [];
  const blockFacts = useMemo(() => {
    if (selection?.level !== "block" || !selection.lots || !catalogue) return null;
    let oldCount = 0, laterCount = 0, compared = 0, changed = 0;
    for (const lot of selection.lots) {
      const records = catalogue.readings.filter((reading) => appliesToLot(reading, selection.block, lot));
      const old = records.filter((record) => record.era === "1891");
      const later = records.filter((record) => record.era === "1951");
      if (old.length) oldCount += 1;
      if (later.length) laterCount += 1;
      const oldUses = new Set(old.map((record) => record.use).filter(Boolean));
      const laterUses = new Set(later.map((record) => record.use).filter(Boolean));
      if (oldUses.size === 1 && laterUses.size === 1) {
        compared += 1;
        if (![...oldUses].every((use) => laterUses.has(use))) changed += 1;
      }
    }
    return { oldCount, laterCount, compared, changed };
  }, [catalogue, selection]);
  const oldUses = new Set(lotReadings.filter((reading) => reading.era === "1891").map((reading) => reading.use).filter(Boolean));
  const newUses = new Set(lotReadings.filter((reading) => reading.era === "1951").map((reading) => reading.use).filter(Boolean));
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
          <button type="button" onClick={tourOpen ? closeTour : openTour}>{tourOpen ? "← Back to atlas" : "History tour"}</button>
          <button type="button" aria-label="How we know" title="How we know" onClick={() => setGuideOpen(true)}>?</button>
        </div>
      </header>
      <div className={styles.workspace} data-tour={tourOpen}>
        <div className={tourOpen ? `${styles.mapPanel} ${styles.tourMap}` : styles.mapPanel}>
          {!tourOpen ? <div className={styles.mapControls}>
            <button type="button" onClick={resetHoboken}>Reset map</button>
            <button type="button" onClick={locateMe} disabled={!mapReady}>Use my location</button>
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
          </div> : null}
          <div ref={mapContainerRef} className={styles.map} aria-label="Interactive map" />
          <div className={styles.mapStatus}>
            <span role={notice?.kind === "error" ? "alert" : "status"}>
              {locationMessage || notice?.message || (activeStory ?
                (activeStory.locations.length ? `${activeStory.locations.length} ${activeStory.locations.length === 1 ? "location" : "locations"} on the map` : "No exact map location for this stop") :
                "Tap a block, then an outlined lot")}
            </span>
            {(!tourOpen || activeStory?.locations.length) ? <details className={styles.mapKey}>
              <summary>Map key</summary>
              <ul>
                {tourOpen ? <li><i className={styles.keyPoint} /> Story location</li> : <>
                  <li><i className={styles.keyBlock} /> Block boundary</li>
                  {selection ? <li><i className={selection.level === "parcel" && !selection.outline ? styles.keyPoint : styles.keyOutline} />
                    {selection.level === "block" ? "Selected block and its lots" : "Selected parcel"}</li> : null}
                </>}
              </ul>
            </details> : null}
          </div>
        </div>
        <aside ref={inspectorRef} className={styles.inspector} aria-label={tourOpen ? "History tour" : "Place details"}>
          {storyStep !== null ? (catalogue?.stories.length ?
            <StoryTour stories={catalogue.stories} step={storyStep} onStep={setStoryStep}
              onLocation={({ lat, lon }) => {
                mapRef.current?.setView([lat, lon], 18, { animate: false });
                mapContainerRef.current?.scrollIntoView({ block: "nearest" });
              }} /> :
            <p role="status">{historyError ? "Stories are temporarily unavailable." : "Opening the history tour…"}</p>
          ) : <>
            <p className={styles.eyebrow}>{selection?.lot ? `Block ${selection.block} · Lot ${selection.lot}` : selection ? "Block overview" : "Hoboken, New Jersey"}</p>
            <h2>{selection ? titleCase(selection.label) : "Explore the atlas"}</h2>
            {eraPicker}
            {!selection ? <><p>Find your address, or tap a block to see what the old maps show.</p>
              <button type="button" onClick={() => {
                setQuery("301 Bloomfield St");
                setSearchResults([]);
                setSearchMessage("");
                setActiveResult(-1);
                setSearchOpen(true);
                searchRef.current?.querySelector("input")?.focus();
              }}>Try 301 Bloomfield St</button></> : null}
            {selection?.level === "block" ? <>
              <p>{selection.detail}</p>
              {blockLots.length ? <section className={styles.blockSummary} aria-label="Written readings by era">
                <h3>{blockLots.length} mapped lots</h3>
                {blockFacts ? <>
                  <p className={styles.quiet}>Lots with a written atlas reading</p>
                  {[["1891", blockFacts.oldCount], ["c. 1951", blockFacts.laterCount]].map(([year, count]) => <div className={styles.factBar} key={year}>
                    <span>{year}</span>
                    <meter min={0} max={blockLots.length} value={Number(count)} aria-label={`${year} lots with readings`} />
                    <strong>{count} / {blockLots.length}</strong>
                  </div>)}
                  <p className={styles.quiet}>{blockFacts.compared
                    ? `${blockFacts.changed} of ${blockFacts.compared} lots with a clear use in both atlases changed use.`
                    : "There are no lots with one clear use in each atlas to compare."}</p>
                </> : <p role="status">{historyError ? "Atlas notes are temporarily unavailable." : "Checking the atlas notes…"}</p>}
              </section> : null}
            </> : null}
            {selection?.level === "parcel" ? <div className={styles.panelActions}>
              <button type="button" onClick={returnToBlock}>← Block {selection.block}</button>
              {selection.outline ? <label><input type="checkbox" checked={showNeighbors}
                onChange={(event) => setShowNeighbors(event.target.checked)} /> Show other lots</label> : null}
            </div> : null}
            {oldUses.size === 1 && newUses.size === 1 ? (
              <p className={styles.quickFact}><strong>Recorded use</strong> {titleCase([...oldUses][0])} in 1891 · {titleCase([...newUses][0])} by c. 1951</p>
            ) : null}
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
                {reading.crop ? <Image className={styles.mapCrop} src={reading.crop} alt={`Map detail for ${reading.name}`}
                  width={600} height={300} unoptimized /> : null}
                <a href={reading.source} target="_blank" rel="noreferrer">Open original map ↗</a>
              </article>) : <p>{historyError ? "Atlas notes are temporarily unavailable." : !catalogue ? "Checking the atlas notes…" :
                "There is no written atlas note for this lot in this era. Inspect the map around the parcel point for the visible evidence."}</p>
            ) : null}
          </>}
        </aside>
      </div>
      <dialog ref={guideRef} className={styles.guide} aria-label="How to explore" onClose={() => setGuideOpen(false)}>
        <header><h2>Find out what was here</h2><button type="button" onClick={() => setGuideOpen(false)}>Close</button></header>
        <ol>
          <li>Type a Hoboken address or click a block on the map.</li>
          <li>Switch to 1891 or c. 1951 and lower opacity to compare the streets.</li>
          <li>Read the atlas notes where available and open the full sheet to check the source.</li>
          <li>Open History tour to play a question at each stop or read the story straight away.</li>
        </ol>
        <h3>Reading the maps</h3>
        <p>Yellow usually marks wood frame and pink usually marks brick or tile. The original sheet may face a different direction. We align it using street crossings you can still see today.</p>
        <a href={SANBORN_KEY} target="_blank" rel="noreferrer">Sanborn map key ↗</a>
      </dialog>
    </section>
  );
}
