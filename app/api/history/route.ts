import { readTable } from "../../atlas-data";
import extras from "../../../public/data/story-extras.json";
import tourStops from "../../../public/data/history-tour.json";
import type { StoryLocation, StoryPhoto } from "../../atlas-types";

const storyExtras: Record<string, { locations?: StoryLocation[]; photo?: StoryPhoto }> = extras;

export async function GET() {
  const [stories, readings, reviewed] = await Promise.all([
    readTable("stories"),
    readTable("readings"),
    readTable("reviewed"),
  ]);
  const checked = readings.map((row) => ({
    id: row.record_id, era: row.era_year, name: row.place_name, address: row.address_today,
    historicAddress: row.address_historical, use: row.land_use, material: row.construction,
    stories: row.stories, notes: row.notes, source: row.source_url, sheet: row.sanborn_sheet,
    lots: row.modern_parcel_block_lot, basis: row.location_basis,
  }));
  const names = new Set(checked.filter((row) => row.era === "1891").map((row) => `${row.lots}:${row.name.toLowerCase()}`));
  const transcriptions = reviewed.filter((row) => row.modern_lot && !names.has(`${row.modern_lot}:${row.name.toLowerCase()}`));
  const playable = new Map(stories.filter((row) => row.status === "playable").map((row) => [row.id, row]));
  const tour = tourStops.flatMap<Record<string, string>>((stop) => {
    const story = playable.get(stop.id);
    return story ? [Object.assign({ ...story }, stop)] : [];
  });
  return Response.json({
    stories: tour.map((row) => ({
      id: row.id, title: row.title, date: row.event_date, category: row.category,
      place: row.location_as_documented, precision: row.coordinate_precision,
      point: row.latitude && row.longitude ? [Number(row.latitude), Number(row.longitude)] : null,
      locations: storyExtras[row.id]?.locations ?? (row.latitude && row.longitude ? [{
        label: row.current_address || row.location_as_documented,
        lat: Number(row.latitude), lon: Number(row.longitude), source: row.coordinate_source || row.source_url,
      }] : []),
      photo: storyExtras[row.id]?.photo,
      body: row.story, question: row.question, choices: [row.choice_a, row.choice_b, row.choice_c],
      answer: "ABC".indexOf(row.correct_choice), source: row.source_url, publisher: row.source_publisher,
    })),
    leads: stories.filter((row) => row.status !== "playable").map((row) => ({
      id: row.id, title: row.title, source: row.source_url, note: row.verification_notes,
    })),
    readings: [...checked, ...transcriptions.map((row) => ({
      id: row.record_id, era: "1891", name: row.name, address: row.modern_reference,
      historicAddress: row.printed_address, use: row.documented_use, material: row.observed_tint,
      stories: row.stories_front, notes: row.notes, source: row.source_url, sheet: row.sheet,
      lots: row.modern_lot, basis: "Checked against the scan",
      crop: `https://tile.loc.gov/image-services/iiif/service:gmd:gmd381m:g3814m:g3814hm:g3814hm_g05511189107:05511_07_1891-${row.sheet}/pct:${row.x_pct},${row.y_pct},${row.w_pct},${row.h_pct}/600,/0/default.jpg`,
    }))],
  }, { headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" } });
}
