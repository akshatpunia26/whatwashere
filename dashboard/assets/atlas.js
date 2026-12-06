(() => {
    const leafletUrl = "https://esm.sh/leaflet@1.9.4";
    const allmapsUrl = "https://esm.sh/@allmaps/leaflet@1.0.0-beta.55?bundle&deps=leaflet@1.9.4";
    const bounds = [[40.727, -74.046], [40.764, -74.014]];
    const atlasFiles = { "1891": "1891", "1951": "later" };
    const atlasNames = { "1891": "1891", "1951": "c. 1951" };
    const layers = new Map();
    let settings;
    let start;
    let map;
    let markers;
    let baseLayers;
    let visibleBase;
    let visibleAtlas;
    let points = [];
    let renderer;
    const outlineRequests = new Map();
    let outlineEra;
    let outlines;
    let outlineFilter;
    let outlinePopup;
    let previousSelection;
    let markerSettings;
    let previousStory;
    let warpedMap;

    function status(message) {
        document.getElementById("atlas-status").textContent = message;
    }

    async function getJson(url) {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Could not load ${url}`);
        return response.json();
    }

    function pick(data) {
        window.dash_clientside.set_props("map-pick", { data: { ...data, time: Date.now() } });
    }

    async function initialize() {
        const { default: L } = await import(leafletUrl);
        map = L.map("atlas-map", {
            center: [40.7464, -74.0315], zoom: 15, minZoom: 14, maxZoom: 22,
            maxBounds: bounds, maxBoundsViscosity: 1, zoomControl: false,
        });
        L.control.zoom({ position: "bottomright" }).addTo(map);
        baseLayers = {
            street: L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
                maxNativeZoom: 19, maxZoom: 22,
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
            }),
            satellite: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
                maxNativeZoom: 19, maxZoom: 22,
                attribution: 'Imagery &copy; <a href="https://www.esri.com/">Esri</a>, Vantor, Earthstar Geographics, GIS User Community',
            }),
        };
        markers = L.layerGroup().addTo(map);
        renderer = L.canvas({ padding: 0.5 });
        map.on("zoomend", () => void syncOutlines(L));
        map.on("moveend", () => drawMarkers(L));
        new ResizeObserver(() => map.invalidateSize({ pan: false, debounceMoveend: true }))
            .observe(map.getContainer());
        void getJson("/atlas/parcel-points").then((data) => {
            points = data;
            focusSelection();
            drawMarkers(L);
        }).catch((error) => console.warn(error));
        map.on("click", ({ latlng }) => {
            if (!settings.story && !settings.knownOnly && !settings.filter) pick({ lat: latlng.lat, lon: latlng.lng });
        });
        void getJson("/atlas-data/hoboken-blocks.geojson")
            .then((data) => L.geoJSON(data, {
                interactive: false, style: { color: "#c9ded6", weight: 0.65, opacity: 0.45, fill: false },
            }).addTo(map))
            .catch((error) => console.warn(error));
        return L;
    }

    async function loadAtlas(era) {
        const file = atlasFiles[era];
        warpedMap ??= import(allmapsUrl);
        const [{ WarpedMapLayer }, annotation, overview] = await Promise.all([
            warpedMap, getJson(`/maps/${file}.json`), getJson(`/maps/${file}-overview.json`),
        ]);
        const layer = new WarpedMapLayer(undefined, {
            zIndex: 300, anticipateInteraction: true,
            requestViewportBufferRatio: 1.65, overviewRequestViewportBufferRatio: 10,
            pruneViewportBufferRatio: 12, overviewPruneViewportBufferRatio: 20,
            log2ScaleFactorCorrection: -0.9,
        });
        const results = layer.addGeoreferenceAnnotation(annotation, undefined, { failureMode: "best-effort" });
        if (!results.some((result) => result.ok)) throw new Error("No usable atlas sheets");
        layer.addImageInfos(overview.imageInfos);
        const imageUrl = new URL(overview.imageUrl, window.location.origin).toString();
        await layer.addSprites(overview.sprites, imageUrl, overview.imageSize);
        return layer;
    }

    function focusSelection() {
        if (settings.story) {
            if (previousStory !== settings.story.id) {
                if (settings.story.lat != null) {
                    map.setView([settings.story.lat, settings.story.lon], 17, { animate: false });
                } else {
                    map.setView([40.7464, -74.0315], 15, { animate: false });
                }
                previousStory = settings.story.id;
            }
            return;
        }
        if (!settings.key && previousSelection !== null) {
            previousSelection = null;
            map.setView([40.7464, -74.0315], 15, { animate: false });
        }
        if (previousStory) {
            previousStory = undefined;
            previousSelection = null;
            if (!settings.key) map.setView([40.7464, -74.0315], 15, { animate: false });
        }
        const current = points.find((point) => point.key === settings.key);
        if (!current || previousSelection === current.key) return;
        const animate = Boolean(previousSelection) && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        previousSelection = current.key;
        map.setView([current.lat, current.lon], Math.max(map.getZoom(), 17), { animate });
    }

    function drawMarkers(L) {
        markers.clearLayers();
        if (settings.story) {
            const { title, lat, lon } = settings.story;
            if (lat != null) {
                const label = document.createElement("span");
                label.textContent = title;
                L.circleMarker([lat, lon], { radius: 9, color: "#fffdf7", fillColor: "#ae4d31",
                    fillOpacity: 1, weight: 3 }).bindTooltip(label).addTo(markers);
            }
            return;
        }
        const view = map.getBounds().pad(0.15);
        const filter = settings.filter ? new Set(settings.filter) : null;
        const radius = map.getZoom() >= 18 ? 3.4 : 2.5;
        const selected = points.find((point) => point.key === settings.key);

        for (const point of points) {
            if (point === selected || (filter && !filter.has(point.key))) continue;
            const position = [point.lat, point.lon];
            if (!view.contains(position)) continue;
            const documented = point.eras.includes(settings.era) || (settings.era === "today" && point.eras.length);
            if (settings.knownOnly && !documented) continue;
            const extracted = !documented && showExtraction() && point.outline_eras.includes(settings.era);
            drawMarker(L, point, {
                renderer, radius: documented || extracted ? radius + 1.9 : radius,
                color: extracted ? "#ffe19a" : "#1d3232", weight: extracted ? 1.8 : 0.85,
                fillColor: documented ? "#f8b859" : extracted ? "#634019" : "#eff7f1",
                fillOpacity: documented ? 1 : extracted ? 0.45 : 0.8,
            });
        }
        if (selected) drawMarker(L, selected, {
            radius: 8, color: "#fffdf7", fillColor: "#bd5031", fillOpacity: 1,
            weight: 2.5, className: "selected-point",
        });
    }

    function drawMarker(L, point, style) {
        const label = document.createElement("span");
        label.textContent = point.name;
        const marker = L.circleMarker([point.lat, point.lon], { ...style, bubblingMouseEvents: false })
            .bindTooltip(label).on("click", () => pick({ key: point.key })).addTo(markers);
        if (point.key === settings.key) marker.bringToFront();
    }

    function showExtraction() {
        return Boolean(atlasFiles[settings.era]) && settings.extraction && !settings.story && !settings.knownOnly;
    }

    function popupText(element, tag, value) {
        const child = document.createElement(tag);
        child.textContent = value;
        element.append(child);
        return child;
    }

    function popupLink(element, label, href) {
        const link = popupText(element, "a", label);
        link.href = href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
    }

    async function showOutlineEvidence(L, id, position) {
        const body = document.createElement("article");
        body.className = "outline-popup";
        const era = settings.era;
        popupText(body, "strong", `${atlasNames[era]} extracted outline`);
        const note = popupText(body, "p", "Opening scan evidence…");
        outlinePopup = L.popup({ maxWidth: 290 }).setLatLng(position).setContent(body).openOn(map);
        const popup = outlinePopup;
        try {
            const evidence = await getJson(`/atlas/${era}-outlines/${encodeURIComponent(id)}`);
            if (!map.hasLayer(popup)) return;
            note.textContent = `Sheet ${evidence.sheet} · ${evidence.tint} tint · ${evidence.material_hint}`;
            if (evidence.labels.length) {
                popupText(body, "strong", "OCR suggestions");
                const list = document.createElement("ul");
                for (const label of evidence.labels) popupText(list, "li", label);
                body.append(list);
            } else {
                popupText(body, "p", "The color outline is visible. No text was recognized inside it.");
            }
            const links = document.createElement("div");
            links.className = "outline-links";
            popupLink(links, "Open crop ↗", evidence.crop_url);
            popupLink(links, "Full sheet ↗", evidence.source_url);
            body.append(links);
            if (evidence.lots.length) {
                popupText(body, "strong", "Modern parcel points inside this outline");
                for (const lot of evidence.lots) {
                    const button = popupText(body, "button", lot.name);
                    button.type = "button";
                    button.addEventListener("click", () => {
                        map.closePopup(popup);
                        pick({ key: lot.key });
                    });
                }
            }
            popup.update();
        } catch (error) {
            console.warn(error);
            note.textContent = "Scan evidence could not load. Select the outline to try again.";
        }
    }

    async function syncOutlines(L) {
        if (!showExtraction() || map.getZoom() < 16) {
            if (outlines) outlines.remove();
            if (outlinePopup) map.closePopup(outlinePopup);
            return;
        }
        const era = settings.era;
        if (outlines && outlineEra !== era) {
            outlines.remove();
            if (outlinePopup) map.closePopup(outlinePopup);
        }
        try {
            if (!outlineRequests.has(era)) outlineRequests.set(era, getJson(`/atlas/${era}-outlines`));
            const data = await outlineRequests.get(era);
            if (settings.era !== era || !showExtraction() || map.getZoom() < 16) return;
            if (!outlines || outlineEra !== era || outlineFilter !== settings.filter) {
                if (outlines) outlines.remove();
                if (outlinePopup) map.closePopup(outlinePopup);
                outlineEra = era;
                outlineFilter = settings.filter;
                const lots = outlineFilter ? new Set(outlineFilter) : null;
                outlines = L.geoJSON(data, {
                    renderer,
                    filter: ({ properties }) => !lots || properties.lots.some((key) => lots.has(key)),
                    style: {
                        color: "#aa4a14", weight: 1.3, opacity: 0.88,
                        fillColor: "#f3b44b", fillOpacity: 0.1, bubblingMouseEvents: false,
                    },
                    onEachFeature: ({ properties }, layer) => {
                        layer.on("mouseover", () => layer.setStyle({ weight: 2.2, fillOpacity: 0.25 }));
                        layer.on("mouseout", () => layer.setStyle({ weight: 1.3, fillOpacity: 0.1 }));
                        layer.on("click", ({ latlng }) => void showOutlineEvidence(L, properties.id, latlng));
                    },
                });
            }
            if (!map.hasLayer(outlines)) {
                outlines.addTo(map);
                drawMarkers(L);
            }
        } catch (error) {
            outlineRequests.delete(era);
            console.warn(error);
        }
    }

    async function update(L) {
        const { era, base, opacity } = settings;
        const mapPanel = map.getContainer().closest(".map-panel");
        mapPanel.dataset.era = era;
        mapPanel.dataset.extraction = String(showExtraction());
        if (baseLayers[base] !== visibleBase) {
            if (visibleBase) map.removeLayer(visibleBase);
            visibleBase = baseLayers[base].addTo(map);
        }
        if (!markerSettings || markerSettings.key !== settings.key ||
            markerSettings.era !== era || markerSettings.filter !== settings.filter ||
            markerSettings.knownOnly !== settings.knownOnly || markerSettings.story !== settings.story ||
            markerSettings.extraction !== settings.extraction) {
            markerSettings = settings;
            focusSelection();
            drawMarkers(L);
            void syncOutlines(L);
        }
        if (visibleAtlas && visibleAtlas.era !== era) {
            map.removeLayer(visibleAtlas.layer);
            visibleAtlas = undefined;
        }
        if (!atlasFiles[era]) {
            status(settings.story ? (settings.story.lat == null ? "Story tour · No verified map pin" : "Story tour · Documented location") : "Today · Select a parcel");
            return;
        }
        if (visibleAtlas) {
            visibleAtlas.layer.setOpacity(opacity / 100);
            return;
        }

        if (!layers.has(era)) layers.set(era, loadAtlas(era));
        status(`Opening ${atlasNames[era]} atlas…`);
        try {
            const layer = await layers.get(era);
            if (settings.era !== era) return;
            layer.setOpacity(settings.opacity / 100);
            if (!map.hasLayer(layer)) layer.addTo(map);
            visibleAtlas = { era, layer };
            status(`${atlasNames[era]} Sanborn atlas`);
        } catch (error) {
            layers.delete(era);
            warpedMap = undefined;
            console.warn(error);
            if (settings.era === era) status("The atlas layer could not load. The modern map and parcel records are available.");
        }
    }

    window.resetHobokenMap = () => {
        const set = window.dash_clientside.set_props;
        for (const [id, value] of Object.entries({
            "documented-lot": null, "known-only": [], "show-extraction": ["show"],
            "block-filter": null, "use-filter": null,
            era: "1891", "story-era": "today", basemap: "satellite", opacity: 80,
        })) set(id, { value });
        window.clearAtlasSearch?.();
        pick({ reset: true });
    };

    window.renderHobokenAtlas = (key, filter, era, base, opacity, knownOnly, story, extraction) => {
        settings = { key, filter, era, base, opacity, knownOnly, story, extraction };
        start ??= initialize();
        void start.then(update).catch((error) => {
            console.warn(error);
            status("The interactive map could not load. Address search and parcel records are available.");
        });
    };
})();
