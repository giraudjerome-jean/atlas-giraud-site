// Saves the projects shown on the map to public/projects-backup.json.
// The site falls back on that file when the Supabase database is paused.
import { readFileSync, writeFileSync } from "node:fs";

const FILE = new URL("../public/projects-backup.json", import.meta.url);
const URL_ =
  "https://xrnivajbifzjlwpeuisv.supabase.co/rest/v1/projects" +
  "?select=id,title_clean,address_clean,city,lat,lng,cover_file,pdf_url,type,agents,agents_label,years,deal_type" +
  "&display_on_map=eq.true&lat=not.is.null&lng=not.is.null&order=title_clean.asc,id.asc";
const KEY = "sb_publishable_V4qGbrBqw1Dsda_MDfRYpA_g64pktKq"; // public key, already in the site

const res = await fetch(URL_, { headers: { apikey: KEY } });
if (!res.ok) throw new Error(`Supabase answered ${res.status}`);
const rows = await res.json();

let before = 0;
try { before = JSON.parse(readFileSync(FILE, "utf8")).length; } catch { /* first run */ }

// Never replace a good copy with an empty or truncated one.
if (!Array.isArray(rows) || rows.length < Math.max(1, before * 0.8)) {
  throw new Error(`Only ${rows.length} projects received (copy has ${before}): copy kept`);
}
writeFileSync(FILE, "[\n" + rows.map((r) => JSON.stringify(r)).join(",\n") + "\n]\n");
console.log(`${rows.length} projects saved (before: ${before})`);
