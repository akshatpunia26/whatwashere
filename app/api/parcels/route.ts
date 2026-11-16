const PARCEL_SERVICE =
  "https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/Parcels_Composite_NJ_WM/FeatureServer/0/query";

const HOBOKEN_MUNICIPAL_CODE = "0905";
const STUDY_BLOCK = "190";
const SEARCH_LIMIT = 20;
const BLOCK_SEARCH_LIMIT = 500;

const PUBLIC_FIELDS = [
  "GIS_PIN",
  "PCLBLOCK",
  "PCLLOT",
  "PROP_LOC",
  "PROP_CLASS",
  "LAND_VAL",
  "IMPRVT_VAL",
  "NET_VALUE",
  "LAST_YR_TX",
  "YR_CONSTR",
  "BLDG_DESC",
  "CALC_ACRE",
  "PCL_PBDATE",
].join(",");

function cleanSearchTerm(value: string) {
  return value
    .normalize("NFKC")
    .replace(/[^a-zA-Z0-9 .#-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 72);
}

function buildWhere(searchTerm: string | null) {
  if (!searchTerm) {
    return `PCL_MUN='${HOBOKEN_MUNICIPAL_CODE}' AND PCLBLOCK='${STUDY_BLOCK}'`;
  }

  const cleaned = cleanSearchTerm(searchTerm);
  if (cleaned.length < 2) return null;

  const blockMatch = cleaned.match(/^block\s+([0-9.]+)$/i);
  if (blockMatch) {
    return `PCL_MUN='${HOBOKEN_MUNICIPAL_CODE}' AND PCLBLOCK='${blockMatch[1]}' AND PCLQCODE=''`;
  }

  const escaped = cleaned.toUpperCase().replaceAll("'", "''");
  return `PCL_MUN='${HOBOKEN_MUNICIPAL_CODE}' AND UPPER(PROP_LOC) LIKE '%${escaped}%'`;
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const searchTerm = requestUrl.searchParams.get("q");
  const cleanedSearchTerm = searchTerm ? cleanSearchTerm(searchTerm) : "";
  const isBlockSearch = /^block\s+[0-9.]+$/i.test(cleanedSearchTerm);
  const where = buildWhere(searchTerm);

  if (!where) {
    return Response.json(
      { error: "Enter at least two letters or numbers." },
      { status: 400 },
    );
  }

  const query = new URLSearchParams({
    where,
    outFields: PUBLIC_FIELDS,
    outSR: "4326",
    geometryPrecision: "6",
    returnGeometry: "true",
    f: "geojson",
  });

  if (searchTerm) {
    query.set(
      "resultRecordCount",
      String(isBlockSearch ? BLOCK_SEARCH_LIMIT : SEARCH_LIMIT),
    );
    if (!isBlockSearch) query.set("orderByFields", "PROP_LOC ASC");
  }

  try {
    const response = await fetch(`${PARCEL_SERVICE}?${query.toString()}`, {
      headers: { Accept: "application/geo+json, application/json" },
      next: { revalidate: 60 * 60 * 6 },
      signal: AbortSignal.timeout(8_000),
    });

    if (!response.ok) {
      throw new Error(`NJ parcel service returned ${response.status}`);
    }

    const data = (await response.json()) as {
      type?: string;
      features?: Array<{ properties?: Record<string, unknown> }>;
      error?: { message?: string };
    };

    if (data.error || data.type !== "FeatureCollection") {
      throw new Error(data.error?.message ?? "Unexpected parcel response");
    }

    if (searchTerm && data.features) {
      const seen = new Set<string>();
      data.features = data.features.filter((feature) => {
        const properties = feature.properties ?? {};
        const key = [properties.PROP_LOC, properties.PCLBLOCK, properties.PCLLOT].join("|");
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

    return Response.json(data, {
      headers: {
        "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=86400",
        "X-Data-Source": "NJ Office of GIS Parcels and MOD-IV Composite",
      },
    });
  } catch (error) {
    console.error("Parcel lookup failed", error);
    return Response.json(
      {
        error:
          "New Jersey parcel data is temporarily unavailable. The historical map still works.",
      },
      { status: 503 },
    );
  }
}
