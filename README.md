# mcp-shom-wrecks

MCP (Model Context Protocol) server that exposes the **SHOM** (Service Hydrographique et Océanographique de la Marine) wreck database to AI assistants like Claude.

## What it does

This server queries the official French Naval Hydrographic Service wreck catalogue — **4,796+ shipwrecks** across all French waters — and makes it available through 4 tools via the Model Context Protocol.

Designed for dive planning, nautical research, and historical exploration.

## Data source

All wreck data comes from the **SHOM open data WFS API**:

- **Endpoint**: `https://services.data.shom.fr/INSPIRE/wfs`
- **Layer**: `EPAVES_BDD_WFS:wrecks`
- **Protocol**: WFS 1.1.0 (OGC standard), no authentication required
- **Coordinate system**: EPSG:4326 (WGS84)
- **Coverage**: All French metropolitan and overseas waters

Each wreck record includes:
- Name (when known)
- GPS position (latitude/longitude)
- Brassiage (depth of water above wreck at chart datum / zéro hydrographique)
- Ship characteristics (type, size)
- Object length
- Condition on the seabed
- Circumstances of sinking
- Position precision

More info: [data.shom.fr](https://data.shom.fr/)

## Tools

### `search_wreck_by_name`

Search for wrecks by name. Uses case-insensitive partial matching — you don't need the exact name.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `name` | string | yes | Wreck name to search for (e.g. `"Courbet"`, `"LST"`, `"Susan"`) |

**Returns**: list of matching wrecks with position, depth, ship info, and sinking circumstances.

### `search_wrecks_bbox`

Search for all wrecks inside a geographic rectangle (bounding box).

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `min_lat` | number | yes | Southern boundary (decimal degrees, e.g. `49.1`) |
| `max_lat` | number | yes | Northern boundary (e.g. `49.6`) |
| `min_lon` | number | yes | Western boundary (negative = West, e.g. `-1.1`) |
| `max_lon` | number | yes | Eastern boundary (e.g. `0.1`) |
| `max_results` | number | no | Limit the number of results |

**Returns**: summary table of all wrecks in the area with name, position, depth, length, and ship type.

### `get_nearby_wrecks`

Find wrecks near a GPS position, sorted by distance. Ideal for dive planning — "what's around me?"

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `latitude` | number | yes | Reference latitude (e.g. `49.28` for Ouistreham) |
| `longitude` | number | yes | Reference longitude (e.g. `-0.2467` for Ouistreham) |
| `radius_nm` | number | yes | Search radius in nautical miles (e.g. `6`) |
| `max_results` | number | no | Limit the number of results |

**Returns**: wrecks sorted by distance, with distance (Nm), bearing (°), depth, and position for each.

### `get_wreck_details`

Get the full record of a single wreck by its SHOM database ID.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `id` | string | yes | SHOM wreck ID (e.g. `"wrecks.42"` or just `"42"`) |

**Returns**: all available fields for that wreck — name, position (decimal + degrees/minutes), depth, sounding precision, ship characteristics, condition on seabed, sinking circumstances, object length, and INSPIRE ID.

### Wreck data fields

Each wreck returned by the SHOM database can contain:

| Field | Description |
|-------|-------------|
| `nom` | Wreck name (null if unknown) |
| `latitude` / `longitude` | GPS position in decimal degrees (WGS84) |
| `brassiage` | Depth of water above the wreck at chart datum (zéro hydrographique), in meters. This is **not** the seabed depth — it's how much water is over the highest point of the wreck |
| `precis_bra` | Sounding precision |
| `caract_bat` | Ship characteristics (type, tonnage, etc.) |
| `caract_obj` | Object state on the seabed (intact, broken up, etc.) |
| `circ_nauf` | Circumstances of sinking (torpedo, storm, collision, etc.) |
| `long_obj` | Object length in meters |
| `precis_loc` | Position precision in meters |
| `type_obj` | Object type |
| `inspireid` | European INSPIRE identifier |

## Commands

| Command | What it does |
|---------|-------------|
| `npm install` | Install dependencies (`@modelcontextprotocol/sdk`, `zod`, TypeScript) |
| `npm run build` | Compile TypeScript from `src/` into `dist/` |
| `npm start` | Start the MCP server (`node dist/index.js`) |

The server is **not** an HTTP server. It communicates via **stdin/stdout** using JSON-RPC messages (the [MCP protocol](https://modelcontextprotocol.io/)). Claude Code (or any MCP client) launches it as a child process and exchanges messages through stdio.

## Setup

### Prerequisites

- Node.js >= 18
- npm

### Install and build

```bash
git clone https://github.com/dorian-erkens/mcp-shom-wrecks.git
cd mcp-shom-wrecks
npm install
npm run build
```

**Important:** The `dist/` folder is not committed — you must run `npm run build` before the server can start.

### Configure in Claude Code

Add to your `~/.claude/settings.json`:

```json
{
  "mcpServers": {
    "shom-wrecks": {
      "command": "node",
      "args": ["/path/to/mcp-shom-wrecks/dist/index.js"]
    }
  }
}
```

Then restart Claude Code. The 4 tools will be available automatically.

### Run standalone

```bash
npm start
```

The server communicates via stdio using the MCP JSON-RPC protocol.

## Example queries (via Claude)

Once configured, just ask in natural language:

- **"Cherche l'épave du Courbet"** → calls `search_wreck_by_name` with `name: "Courbet"`
- **"Quelles épaves sont à moins de 5 milles de Ouistreham ?"** → calls `get_nearby_wrecks` with Ouistreham coordinates and `radius_nm: 5`
- **"Liste les épaves entre 49.1°N et 49.5°N, de -1°W à 0°E"** → calls `search_wrecks_bbox`
- **"Donne-moi les détails de l'épave wrecks.1234"** → calls `get_wreck_details`
- **"What wrecks are near the D-Day beaches?"** → calls `get_nearby_wrecks` with appropriate coordinates

Works in French or English — the tool parameters are the same either way.

## Tech stack

- **TypeScript** — strict mode
- **@modelcontextprotocol/sdk** — MCP server framework
- **zod** — input validation
- **SHOM WFS API** — data source (live queries, no local database)

## How it works

1. The MCP server starts on stdio and registers 4 tools
2. When a tool is called, it builds a WFS `GetFeature` request with the appropriate filters (BBOX, CQL_FILTER, or FEATUREID)
3. The SHOM API returns GeoJSON features
4. Results are parsed, enriched (distance/bearing calculations for nearby searches), and formatted as markdown

Name searches use CQL `ILIKE` filters server-side, with a client-side fallback if the filter is not supported.

Distance calculations use plane sailing (accurate enough for typical dive planning ranges).

## License

MIT

## Author

Dorian Erkens
