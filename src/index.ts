#!/usr/bin/env node

/**
 * MCP Server for SHOM Wreck Database
 * Exposes the French Naval Hydrographic Service (SHOM) wreck data via Model Context Protocol
 * Data source: WFS API at services.data.shom.fr (4796+ wrecks, all French waters)
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  searchWrecksByBbox,
  smartSearchByName,
  getNearbyWrecks,
  getWreckById,
  type ShomWreck,
} from "./shom-client.js";

function formatWreck(w: ShomWreck): string {
  const lines: string[] = [];
  lines.push(`## ${w.nom || "(sans nom)"} [${w.id}]`);
  lines.push(`- **Position**: ${w.latitude.toFixed(5)}° N, ${w.longitude.toFixed(5)}° (${formatDM(w.latitude, "N", "S")}, ${formatDM(w.longitude, "E", "W")})`);
  if (w.brassiage !== null) {
    lines.push(`- **Sonde (brassiage)**: ${w.brassiage} m (zéro hydrographique)`);
  } else {
    lines.push(`- **Sonde**: inconnue`);
  }
  if (w.precis_bra) lines.push(`- **Précision sonde**: ${w.precis_bra}`);
  if (w.long_obj) lines.push(`- **Longueur**: ${w.long_obj} m`);
  if (w.caract_bat) lines.push(`- **Navire**: ${w.caract_bat}`);
  if (w.caract_obj) lines.push(`- **État sur le fond**: ${w.caract_obj}`);
  if (w.circ_nauf) lines.push(`- **Circonstances**: ${w.circ_nauf}`);
  if (w.precis_loc) lines.push(`- **Précision position**: ${w.precis_loc} m`);
  if (w.inspireid) lines.push(`- **INSPIRE ID**: ${w.inspireid}`);
  return lines.join("\n");
}

function formatDM(decimal: number, pos: string, neg: string): string {
  const sign = decimal >= 0 ? pos : neg;
  const abs = Math.abs(decimal);
  const deg = Math.floor(abs);
  const min = (abs - deg) * 60;
  return `${String(deg).padStart(3, "0")}° ${min.toFixed(1)}' ${sign}`;
}

// Create server
const server = new McpServer({
  name: "mcp-shom-wrecks",
  version: "1.0.0",
});

// Tool 1: Search wrecks by name
server.tool(
  "search_wreck_by_name",
  "Search for a wreck by name in the SHOM database (4796 wrecks, all French waters). Returns position, sounding (brassiage), ship characteristics, and sinking circumstances.",
  {
    name: z.string().describe("Wreck name to search for (partial match, case insensitive). Examples: 'Courbet', 'Susan', 'LST'"),
  },
  async ({ name }) => {
    const result = await smartSearchByName(name);
    if (result.total === 0) {
      return { content: [{ type: "text" as const, text: `No wrecks found matching "${name}".` }] };
    }
    const text = [`# Résultats pour "${name}" (${result.total} épave(s))`, "", ...result.wrecks.map(formatWreck)].join("\n");
    return { content: [{ type: "text" as const, text }] };
  }
);

// Tool 2: Search wrecks in a bounding box
server.tool(
  "search_wrecks_bbox",
  "Search for wrecks in a geographic bounding box. Returns all wrecks within the specified area with their soundings.",
  {
    min_lat: z.number().describe("Southern boundary latitude (decimal degrees, e.g. 49.1)"),
    max_lat: z.number().describe("Northern boundary latitude (decimal degrees, e.g. 49.6)"),
    min_lon: z.number().describe("Western boundary longitude (decimal degrees, negative for West, e.g. -1.1)"),
    max_lon: z.number().describe("Eastern boundary longitude (decimal degrees, e.g. 0.1)"),
    max_results: z.number().optional().describe("Maximum number of results (default: all)"),
  },
  async ({ min_lat, max_lat, min_lon, max_lon, max_results }) => {
    const result = await searchWrecksByBbox(min_lon, min_lat, max_lon, max_lat, max_results);
    if (result.total === 0) {
      return { content: [{ type: "text" as const, text: "No wrecks found in this area." }] };
    }
    // Summary table
    const header = `# Épaves dans la zone [${min_lat}°N-${max_lat}°N, ${min_lon}°-${max_lon}°] (${result.total} trouvées)\n`;
    const table = [
      "| Nom | Lat | Lon | Sonde (m) | Longueur | Navire |",
      "|-----|-----|-----|-----------|----------|--------|",
      ...result.wrecks.map((w) =>
        `| ${w.nom || "—"} | ${w.latitude.toFixed(4)} | ${w.longitude.toFixed(4)} | ${w.brassiage ?? "?"} | ${w.long_obj ? w.long_obj + " m" : "—"} | ${w.caract_bat || "—"} |`
      ),
    ].join("\n");
    return { content: [{ type: "text" as const, text: header + table }] };
  }
);

// Tool 3: Get nearby wrecks from a position
server.tool(
  "get_nearby_wrecks",
  "Find wrecks near a GPS position within a radius. Returns wrecks sorted by distance with bearing from the reference point. Perfect for dive planning.",
  {
    latitude: z.number().describe("Reference latitude (decimal degrees, e.g. 49.28 for Ouistreham)"),
    longitude: z.number().describe("Reference longitude (decimal degrees, e.g. -0.2467 for Ouistreham)"),
    radius_nm: z.number().describe("Search radius in nautical miles (e.g. 6 for 6 Mn)"),
    max_results: z.number().optional().describe("Maximum number of results (default: all)"),
  },
  async ({ latitude, longitude, radius_nm, max_results }) => {
    const result = await getNearbyWrecks(latitude, longitude, radius_nm, max_results);
    if (result.total === 0) {
      return { content: [{ type: "text" as const, text: `No wrecks found within ${radius_nm} Nm.` }] };
    }
    const header = `# Épaves à moins de ${radius_nm} Mn de ${latitude.toFixed(4)}°N, ${longitude.toFixed(4)}° (${result.total} trouvées)\n`;
    const table = [
      "| Nom | Distance (Mn) | Cap (°) | Sonde (m) | Lat | Lon | Longueur |",
      "|-----|---------------|---------|-----------|-----|-----|----------|",
      ...result.wrecks.map((w) =>
        `| ${w.nom || "—"} | ${w.distance_nm.toFixed(1)} | ${w.bearing_deg.toFixed(0)}° | ${w.brassiage ?? "?"} | ${w.latitude.toFixed(4)} | ${w.longitude.toFixed(4)} | ${w.long_obj ? w.long_obj + " m" : "—"} |`
      ),
    ].join("\n");
    return { content: [{ type: "text" as const, text: header + table }] };
  }
);

// Tool 4: Get wreck details by ID
server.tool(
  "get_wreck_details",
  "Get full details of a specific wreck by its SHOM ID (e.g. 'wrecks.42' or just '42').",
  {
    id: z.string().describe("SHOM wreck ID (e.g. 'wrecks.42' or '42')"),
  },
  async ({ id }) => {
    const wreck = await getWreckById(id);
    if (!wreck) {
      return { content: [{ type: "text" as const, text: `Wreck with ID "${id}" not found.` }] };
    }
    return { content: [{ type: "text" as const, text: formatWreck(wreck) }] };
  }
);

// Start server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("SHOM Wrecks MCP server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
