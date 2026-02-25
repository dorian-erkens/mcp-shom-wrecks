#!/usr/bin/env node

/**
 * MCP Server for SHOM Wreck Database
 * Exposes the French Naval Hydrographic Service (SHOM) wreck data via Model Context Protocol
 * Data source: WFS API at services.data.shom.fr (4796+ wrecks, all French waters)
 *
 * Returns structured JSON for all tools, consumable by both LLMs and programmatic clients.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  searchWrecksByBbox,
  smartSearchByName,
  getNearbyWrecks,
  getWreckById,
} from "./shom-client.js";

// Create server
const server = new McpServer({
  name: "mcp-shom-wrecks",
  version: "1.1.0",
});

// Tool 1: Search wrecks by name
server.tool(
  "search_wreck_by_name",
  "Search for a wreck by name in the SHOM database (4796 wrecks, all French waters). Returns JSON with position, sounding (brassiage), ship characteristics, and sinking circumstances.",
  {
    name: z.string().describe("Wreck name to search for (partial match, case insensitive). Examples: 'Courbet', 'Susan', 'LST'"),
  },
  async ({ name }) => {
    const result = await smartSearchByName(name);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ query: name, total: result.total, wrecks: result.wrecks }, null, 2),
      }],
    };
  }
);

// Tool 2: Search wrecks in a bounding box
server.tool(
  "search_wrecks_bbox",
  "Search for wrecks in a geographic bounding box. Returns JSON array of wrecks within the specified area with their soundings.",
  {
    min_lat: z.number().describe("Southern boundary latitude (decimal degrees, e.g. 49.1)"),
    max_lat: z.number().describe("Northern boundary latitude (decimal degrees, e.g. 49.6)"),
    min_lon: z.number().describe("Western boundary longitude (decimal degrees, negative for West, e.g. -1.1)"),
    max_lon: z.number().describe("Eastern boundary longitude (decimal degrees, e.g. 0.1)"),
    max_results: z.number().optional().describe("Maximum number of results (default: all)"),
  },
  async ({ min_lat, max_lat, min_lon, max_lon, max_results }) => {
    const result = await searchWrecksByBbox(min_lon, min_lat, max_lon, max_lat, max_results);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          bbox: { min_lat, max_lat, min_lon, max_lon },
          total: result.total,
          wrecks: result.wrecks,
        }, null, 2),
      }],
    };
  }
);

// Tool 3: Get nearby wrecks from a position
server.tool(
  "get_nearby_wrecks",
  "Find wrecks near a GPS position within a radius. Returns JSON array of wrecks sorted by distance with bearing from the reference point. Perfect for dive planning.",
  {
    latitude: z.number().describe("Reference latitude (decimal degrees, e.g. 49.28 for Ouistreham)"),
    longitude: z.number().describe("Reference longitude (decimal degrees, e.g. -0.2467 for Ouistreham)"),
    radius_nm: z.number().describe("Search radius in nautical miles (e.g. 6 for 6 Mn)"),
    max_results: z.number().optional().describe("Maximum number of results (default: all)"),
  },
  async ({ latitude, longitude, radius_nm, max_results }) => {
    const result = await getNearbyWrecks(latitude, longitude, radius_nm, max_results);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          center: { latitude, longitude },
          radius_nm,
          total: result.total,
          wrecks: result.wrecks,
        }, null, 2),
      }],
    };
  }
);

// Tool 4: Get wreck details by ID
server.tool(
  "get_wreck_details",
  "Get full details of a specific wreck by its SHOM ID (e.g. 'wrecks.42' or just '42'). Returns JSON.",
  {
    id: z.string().describe("SHOM wreck ID (e.g. 'wrecks.42' or '42')"),
  },
  async ({ id }) => {
    const wreck = await getWreckById(id);
    if (!wreck) {
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({ error: `Wreck with ID "${id}" not found.` }),
        }],
      };
    }
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(wreck, null, 2),
      }],
    };
  }
);

// Start server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("SHOM Wrecks MCP server v1.1.0 running on stdio (JSON output)");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
