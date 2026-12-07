import { readFile } from "node:fs/promises";
import { join } from "node:path";

type Row = Record<string, string>;
const sources = {
  parcels: () => readFile(join(process.cwd(), "data/hoboken_parcels.csv"), "utf8"),
  stories: () => readFile(join(process.cwd(), "data/hoboken_stories.csv"), "utf8"),
  readings: () => readFile(join(process.cwd(), "research/historical_buildings.csv"), "utf8"),
  reviewed: () => readFile(join(process.cwd(), "data/sanborn_1891_reviewed.csv"), "utf8"),
};
type Table = keyof typeof sources;
const tables = new Map<Table, Promise<Row[]>>();

function parseTable(csv: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < csv.length; i += 1) {
    const char = csv[i];
    if (char === '"') {
      if (quoted && csv[i + 1] === '"') {
        field += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && (char === "," || char === "\n" || char === "\r")) {
      row.push(field);
      field = "";
      if (char !== ",") {
        rows.push(row);
        row = [];
        if (char === "\r" && csv[i + 1] === "\n") i += 1;
      }
    } else {
      field += char;
    }
  }
  if (field || row.length) rows.push([...row, field]);
  const [header, ...data] = rows;
  return data.filter((values) => values.length === header.length)
    .map((values) => Object.fromEntries(header.map((name, i) => [name, values[i]])));
}

export function readTable(path: Table) {
  let table = tables.get(path);
  if (!table) {
    table = sources[path]()
      .then((text) => parseTable(text.replace(/^\uFEFF/, "")))
      .catch((error) => { tables.delete(path); throw error; });
    tables.set(path, table);
  }
  return table;
}

export function normalizeAddress(query: string) {
  return query.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").trim()
    .replace(/\b(STREET|AVENUE|PLACE|ROAD)\b/g, (word) => ({ STREET: "ST", AVENUE: "AVE", PLACE: "PL", ROAD: "RD" }[word]!))
    .replace(/\s+/g, " ");
}
