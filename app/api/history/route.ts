import { readTable } from "../../atlas-data";

export async function GET() {
  const [stories, readings] = await Promise.all([
    readTable("stories"),
    readTable("readings"),
  ]);
  return Response.json({
    stories: stories.filter((row) => row.status === "playable").map((row) => ({
      id: row.id, title: row.title, date: row.event_date, category: row.category,
      place: row.location_as_documented, precision: row.coordinate_precision,
      point: row.latitude && row.longitude ? [Number(row.latitude), Number(row.longitude)] : null,
      body: row.story, question: row.question, choices: [row.choice_a, row.choice_b, row.choice_c],
      answer: "ABC".indexOf(row.correct_choice), source: row.source_url, publisher: row.source_publisher,
    })).sort((a, b) => a.date.localeCompare(b.date)),
    leads: stories.filter((row) => row.status !== "playable").map((row) => ({
      id: row.id, title: row.title, source: row.source_url, note: row.verification_notes,
    })),
    readings: readings.map((row) => ({
      id: row.record_id, era: row.era_year, name: row.place_name, address: row.address_today,
      historicAddress: row.address_historical, use: row.land_use, material: row.construction,
      stories: row.stories, notes: row.notes, source: row.source_url, sheet: row.sanborn_sheet,
      lots: row.modern_parcel_block_lot, basis: row.location_basis,
    })),
  }, { headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" } });
}
