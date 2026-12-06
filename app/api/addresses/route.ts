import { normalizeAddress, readTable } from "../../atlas-data";

const LIMIT = 8;

export async function GET(request: Request) {
  const query = normalizeAddress((new URL(request.url).searchParams.get("q") ?? "").slice(0, 96));
  if (query.length < 2) return Response.json([]);

  const rows = await readTable("parcels");
  const matches = new Map<string, { address: string; block: string; lot: string; lat: number; lon: number;
    score: number; propertyClass: string; constructionYear: string; description: string }>();
  for (const row of rows) {
    if (!row.LAT || !row.LON || !row.PROP_LOC) continue;
    const label = normalizeAddress(row.PROP_LOC);
    if (!label.includes(query)) continue;
    const key = `${row.PCLBLOCK}-${row.PCLLOT}|${label}`;
    const score = label === query ? 0 : label.startsWith(query) ? 1 : 2;
    if (!matches.has(key) || !row.PCLQCODE) matches.set(key, {
      address: row.PROP_LOC, block: row.PCLBLOCK, lot: row.PCLLOT,
      lat: Number(row.LAT), lon: Number(row.LON), score,
      propertyClass: row.PROP_CLASS, constructionYear: row.YR_CONSTR, description: row.BLDG_DESC,
    });
  }
  return Response.json([...matches.values()].sort((a, b) => a.score - b.score || a.address.localeCompare(b.address))
    .slice(0, LIMIT), { headers: { "Cache-Control": "public, max-age=120, s-maxage=3600" } });
}
