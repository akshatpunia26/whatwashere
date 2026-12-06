window.mountAtlasSearch = () => {
    const input = document.getElementById("address-search");
    if (!input || input.dataset.searchReady) return;
    input.dataset.searchReady = "true";
    const clear = document.getElementById("address-clear");
    const panel = document.getElementById("address-matches");
    const list = document.getElementById("address-list");
    const message = document.getElementById("address-message");
    const area = input.closest(".address-area");
    let timer;
    let pending;
    let results = [];
    let active = -1;

    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-controls", list.id);

    function close() {
        clearTimeout(timer);
        pending?.abort();
        panel.hidden = true;
        list.replaceChildren();
        message.textContent = "";
        results = [];
        active = -1;
        input.setAttribute("aria-expanded", "false");
        input.removeAttribute("aria-activedescendant");
    }

    function choose(result) {
        input.value = result.label;
        clear.hidden = false;
        close();
        input.blur();
        window.dash_clientside.set_props("map-pick", {
            data: { key: result.key, time: Date.now() },
        });
    }

    function highlight(index) {
        active = (index + results.length) % results.length;
        for (const [i, row] of [...list.children].entries()) {
            row.setAttribute("aria-selected", i === active ? "true" : "false");
        }
        const row = list.children[active];
        input.setAttribute("aria-activedescendant", row.id);
        row.scrollIntoView({ block: "nearest" });
    }

    async function lookup(query) {
        const controller = new AbortController();
        pending = controller;
        try {
            const response = await fetch(`/atlas/search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
            if (!response.ok) throw new Error("Address lookup failed");
            const matches = await response.json();
            if (controller.signal.aborted) return;
            results = matches;
            const rows = results.map((result, index) => {
                const row = document.createElement("div");
                row.id = `address-option-${index}`;
                row.setAttribute("role", "option");
                row.setAttribute("aria-selected", "false");
                const address = document.createElement("span");
                address.textContent = result.label;
                const lot = document.createElement("small");
                lot.textContent = `Block ${result.block} · Lot ${result.lot}`;
                row.append(address, lot);
                row.addEventListener("click", () => choose(result));
                return row;
            });
            list.replaceChildren(...rows);
            message.textContent = rows.length ? "" : "No matching Hoboken addresses.";
        } catch (error) {
            if (error.name === "AbortError") return;
            message.textContent = "Address search is unavailable. Try again or select a parcel on the map.";
        }
        panel.hidden = false;
        input.setAttribute("aria-expanded", "true");
    }

    function schedule() {
        close();
        const query = input.value.trim();
        clear.hidden = !query;
        if (query.length >= 2) timer = setTimeout(() => lookup(query), 120);
    }

    close();
    input.addEventListener("input", schedule);
    input.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            event.preventDefault();
            close();
        } else if (event.key === "ArrowDown" && panel.hidden) {
            event.preventDefault();
            schedule();
        } else if (!panel.hidden && results.length && ["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) {
            event.preventDefault();
            if (event.key === "Enter") choose(results[Math.max(0, active)]);
            else highlight(active < 0 && event.key === "ArrowUp" ? results.length - 1 :
                active + (event.key === "ArrowDown" ? 1 : -1));
        }
    });
    window.clearAtlasSearch = () => {
        input.value = "";
        clear.hidden = true;
        close();
    };
    clear.addEventListener("click", () => {
        window.resetHobokenMap();
        input.focus();
    });
    document.addEventListener("pointerdown", (event) => {
        if (!area.contains(event.target)) close();
    });
    area.addEventListener("focusout", (event) => {
        if (event.relatedTarget && !area.contains(event.relatedTarget)) close();
    });
};
