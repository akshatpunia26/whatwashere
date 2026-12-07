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
    let outlineScope;
    let outlinePopup;
    let previousSelection;
    let markerSettings;
    let previousStory;
    let warpedMap;
    let blocks;

    function selectedBlock() {
        return settings.key?.startsWith("block:") ? settings.key.slice(6) : null;
    }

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
            if (!settings.story) {
                pick({ lat: latlng.lat, lon: latlng.lng, blockOnly: map.getZoom() < 17 });
            }
        });
        void getJson("/atlas-data/hoboken-blocks.geojson")
            .then((data) => { blocks = L.geoJSON(data, {
                interactive: false, style: { color: "#c9ded6", weight: 0.65, opacity: 0.45, fill: false },
            }).addTo(map); focusSelection(); })
            .catch((error) => console.warn(error));
        document.getElementById("use-my-location").addEventListener("click", locateMe);
        document.getElementById("tour-panel").addEventListener("click", (event) => {
            const stop = event.target.closest("[data-story-lat]");
            if (stop) map.setView([Number(stop.dataset.storyLat), Number(stop.dataset.storyLon)], 18, { animate: false });
        });
        return L;
    }

    function locateMe() {
        const message = document.getElementById("geo-status");
        if (!navigator.geolocation) {
            message.textContent = "Location unavailable. Try an address.";
            return;
        }
        message.textContent = "Looking for your location…";
        navigator.geolocation.getCurrentPosition(({ coords }) => {
            const { latitude, longitude, accuracy } = coords;
            if (!map.options.maxBounds.contains([latitude, longitude])) {
                message.textContent = "You appear to be outside Hoboken. Try an address.";
                return;
            }
            message.textContent = "";
            pick({ lat: latitude, lon: longitude, blockOnly: accuracy > 40 });
        }, () => { message.textContent = "Couldn’t get your location. Try an address."; },
        { timeout: 8000, maximumAge: 30000, enableHighAccuracy: true });
    }

    async function loadAtlas(era) {
        const file = atlasFiles[era];
        warpedMap ??= import(allmapsUrl);
        const [{ WarpedMapLayer }, annotation, overview] = await Promise.all([
            warpedMap, getJson(`/maps/${file}.json`), getJson(`/maps/${file}-overview.json`),
        ]);
        const layer = new WarpedMapLayer(undefined, {
            zIndex: 300, anticipateInteraction: true,
            requestViewportBufferRatio: 1, overviewRequestViewportBufferRatio: 2,
            pruneViewportBufferRatio: 3, overviewPruneViewportBufferRatio: 4,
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
        const block = !settings.story && selectedBlock();
        let activeLayer;
        blocks?.eachLayer((layer) => {
            const active = layer.feature.properties.block === block;
            layer.setStyle({ fill: active, fillColor: "#ed6a43", fillOpacity: 0.13,
                color: active ? "#ff9f72" : "#c9ded6", weight: active ? 2.8 : 0.65,
                opacity: active ? 1 : 0.45 });
            if (active) activeLayer = layer;
        });
        if (settings.story) {
            const step = `${settings.story.id}:${settings.story.locations.length}`;
            if (previousStory !== step && settings.story.locations.length) {
                const stops = settings.story.locations.map(({ lat, lon }) => [lat, lon]);
                map.fitBounds(stops, { padding: [32, 32], maxZoom: 17, animate: false });
            }
            previousStory = step;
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
        if (block && activeLayer && previousSelection !== settings.key) {
            previousSelection = settings.key;
            map.fitBounds(activeLayer.getBounds(), { padding: [34, 34], maxZoom: 18, animate: false });
            return;
        }
        const current = points.find((point) => point.key === settings.key);
        if (!current || previousSelection === current.key) return;
        const animate = Boolean(previousSelection) && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        previousSelection = current.key;
        const view = map.getBounds().pad(-0.2);
        if (map.getZoom() < 17 || !view.contains([current.lat, current.lon])) {
            map.setView([current.lat, current.lon], Math.max(map.getZoom(), 17), { animate });
        }
    }

    function drawMarkers(L) {
        markers.clearLayers();
        if (settings.story) {
            for (const place of settings.story.locations) {
                const label = document.createElement("span");
                label.textContent = place.label;
                L.circleMarker([place.lat, place.lon], { radius: 9, color: "#fffdf7", fillColor: "#ae4d31",
                    fillOpacity: 1, weight: 3 }).bindTooltip(label).addTo(markers);
            }
            return;
        }
        const view = map.getBounds().pad(0.15);
        const filter = settings.filter ? new Set(settings.filter) : null;
        const radius = map.getZoom() >= 18 ? 3.4 : 2.5;
        const selected = points.find((point) => point.key === settings.key);
        const block = selectedBlock();

        for (const point of points) {
            if (point === selected || (filter && !filter.has(point.key))) continue;
            if (block && !point.key.startsWith(`${block}-`)) continue;
            const position = [point.lat, point.lon];
            if (!view.contains(position)) continue;
            const documented = point.eras.includes(settings.era) || (settings.era === "today" && point.eras.length);
            if (settings.knownOnly && !documented) continue;
            const extracted = !documented && showExtraction() && point.outline_eras.includes(settings.era);
            if (selected && !settings.nearby && !documented && !extracted) continue;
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
            const scope = settings.nearby || selectedBlock() ? null : settings.key;
            if (!outlines || outlineEra !== era || outlineFilter !== settings.filter || outlineScope !== scope) {
                if (outlines) outlines.remove();
                if (outlinePopup) map.closePopup(outlinePopup);
                outlineEra = era;
                outlineFilter = settings.filter;
                outlineScope = scope;
                const lots = outlineFilter ? new Set(outlineFilter) : null;
                outlines = L.geoJSON(data, {
                    renderer,
                    filter: ({ properties }) => (!scope || properties.lots.includes(scope)) &&
                        (!lots || properties.lots.some((key) => lots.has(key))),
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
        mapPanel.dataset.scope = selectedBlock() ? "block" : settings.key ? "parcel" : "city";
        mapPanel.dataset.extraction = String(showExtraction());
        if (baseLayers[base] !== visibleBase) {
            if (visibleBase) map.removeLayer(visibleBase);
            visibleBase = baseLayers[base].addTo(map);
        }
        if (!markerSettings || markerSettings.key !== settings.key ||
            markerSettings.era !== era || markerSettings.filter !== settings.filter ||
            markerSettings.knownOnly !== settings.knownOnly || markerSettings.story !== settings.story ||
            markerSettings.extraction !== settings.extraction || markerSettings.nearby !== settings.nearby) {
            markerSettings = settings;
            focusSelection();
            drawMarkers(L);
            void syncOutlines(L);
        }
        if (visibleAtlas && visibleAtlas.era !== era) {
            map.removeLayer(visibleAtlas.layer);
            visibleAtlas.layer.resizeObserver?.disconnect();
            visibleAtlas = undefined;
        }
        if (!atlasFiles[era]) {
            status(settings.story ? (settings.story.locations.length ? "Story stops" : "Hoboken stories") : "Today · Tap a block or parcel");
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
            "known-only": [], "show-extraction": ["show"], "show-nearby": [],
            "block-filter": null, "use-filter": null,
            era: "1891", basemap: "satellite", opacity: 80,
        })) set(id, { value });
        window.clearAtlasSearch?.();
        document.getElementById("geo-status").textContent = "";
        pick({ reset: true });
    };

    window.renderHobokenAtlas = (key, filter, era, base, opacity, knownOnly, story, extraction, nearby) => {
        settings = { key, filter, era, base, opacity, knownOnly, story, extraction, nearby };
        start ??= initialize();
        void start.then(update).catch((error) => {
            console.warn(error);
            status("The interactive map could not load. Address search and parcel records are available.");
        });
    };
})();
