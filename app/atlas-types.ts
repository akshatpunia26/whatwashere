export type StoryLocation = { label: string; lat: number; lon: number; source: string };
export type StoryPhoto = { file: string; caption: string; credit: string; source: string; license?: string };
export type Story = {
  id: string; title: string; date: string; category: string; place: string; precision: string;
  point: [number, number] | null; body: string; question: string; choices: string[];
  answer: number; source: string; publisher: string;
  locations: StoryLocation[]; photo?: StoryPhoto;
};
export type Reading = {
  id: string; era: string; name: string; address: string; historicAddress: string; use: string;
  material: string; stories: string; notes: string; source: string; sheet: string; lots: string; basis: string;
  crop?: string;
};
export type Catalogue = {
  stories: Story[];
  leads: { id: string; title: string; source: string; note: string }[];
  readings: Reading[];
};
export type AddressMatch = {
  address: string; block: string; lot: string; lat: number; lon: number;
  propertyClass: string; constructionYear: string; description: string;
};

export const SANBORN_KEY = "https://guides.loc.gov/fire-insurance-maps/sanborn-interpreting";

export function titleCase(value: string) {
  return value.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

export function appliesToLot(reading: Reading, block: string, lot: string) {
  if (reading.lots.toLowerCase().includes("assumed") || reading.basis.toLowerCase().includes("probable")) return false;
  const keys: string[] = reading.lots.match(/\b\d+(?:\.\d+)?-\d+(?:\.\d+)?\b/g) ?? [];
  if (keys.includes(`${block}-${lot}`)) return true;
  if (keys.length !== 2 || !reading.lots.includes(" to ")) return false;
  const [firstBlock, firstLot] = keys[0].split("-");
  const [lastBlock, lastLot] = keys[1].split("-");
  return firstBlock === block && lastBlock === block && Number.isInteger(Number(lot)) &&
    Number(lot) >= Number(firstLot) && Number(lot) <= Number(lastLot);
}
