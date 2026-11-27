# Potential improvements

This document collects possible improvements for homebox-mcp that are not
scheduled yet. Scheduled work, in priority order, lives in
[`ROADMAP.md`](ROADMAP.md); when an idea here is ready to build, move it there
as a concrete item and delete it here.

Before implementing an idea, open an issue or proposal that describes the user
problem, expected behavior, compatibility impact, and validation plan. Prefer
small changes that preserve the existing tool names and default-safe behavior.

## Feature brainstorm

New capabilities, mostly aimed at using the inventory through a chat client
(e.g. ocabra_telegram), where photos, voice and short questions are the
normal input. Each needs a design pass before it moves to the roadmap.

### Capture and lookup

- **Scan a label to open an item.** A photo of a printed QR label (or its
  asset ID) resolves to the item: decode the URL/asset ID, then `items_get`
  plus `items_path`. Open question: decode in the chat client or add a
  server tool that accepts an image.
- **Add an item from a photo.** One composite tool creates the item, attaches
  the photo as primary, and sets location and tags, so "this goes in garage
  shelf 3" is one call instead of four. The client supplies name/description
  from its own vision model; the server stays model-free.
- **Attach a receipt and fill purchase fields.** Store a receipt PDF/photo as
  an attachment and set purchase price, date and vendor in the same call,
  with the extracted values passed in by the client.
- **"Where is X?" in one answer.** A lookup tool that returns the best match's
  full location path, photo and container contents, instead of chaining
  `items_list`, `items_path` and `locations_get`.

### Organizing

- **Bulk move.** Move every item from one location (or with a tag) to
  another, with a dry run, reusing the subtree walk and the
  `MAX_BULK_ACTION_ITEMS` cap.
- **Duplicate finder.** List likely duplicate items by name similarity
  (`src/homebox/similarity.ts` already scores names), same location or same
  purchase, for merging by hand.
- **Inventory health report.** Items with no location, photo, tags, purchase
  price or asset ID, and locations with no items; one list to clean up.
- **Undo last change.** Keep a before-image of each entity this server writes
  (bounded, in memory or a local file) and offer `undo_last_write`, since
  Homebox itself has no edit history.

### Printing

- **More label formats.** Single labels for roll label printers (Brother QL,
  Dymo; e.g. 62 mm continuous), asset ID printed under the QR, and larger
  location labels.
- **Box contents sheet.** A printable list of a container's contents with its
  QR on top, to tape inside a box lid.
- **Insurance or moving inventory.** A PDF of items above a value threshold
  (photo, purchase price and date, serial number) per location, for claims or
  a move.

### Reminders and lifecycle

- **Warranty and maintenance digest.** Warranties expiring in the next N days
  (`warrantyExpires`) and maintenance entries due or overdue
  (`maintenance_list_all`), as one summary a client can send on a schedule.
- **Lending tracker.** Record who borrowed an item and when it is due
  (a tag plus custom fields, or maintenance-style entries), and list
  overdue loans.
- **Consumables and shopping list.** A minimum quantity per item (custom
  field) and a report of items at or below it.
- **Selling and disposal.** Mark an item sold or discarded with price and
  date in one call, and report what was sold, for how much, against its
  purchase price.

### Reports

- **Value over time and by location.** Current value with simple depreciation
  rules, and total value per location or room, building on
  `reporting_spend_summary`.
- **Location map image.** Render `locations_tree` with item counts as a PNG
  (the chart pipeline already rasterizes SVG with `sharp`).

## Reliability and operability

### Bounded responses

- Review limits for CSV exports, attachment payloads, base64 images, and deeply
  nested location trees so one call cannot consume unbounded memory.
- Consider pagination helpers where the upstream API supports them, without
  hiding truncation from the caller.

### Observability

Consider opt-in metrics for request counts, durations, error status classes,
Homebox login refreshes, and active HTTP requests. Metrics must avoid tool
arguments and inventory contents. OpenTelemetry support could be evaluated if
it does not impose a large default dependency or configuration burden.

## Security and access control

### Reverse-proxy guidance

Document a minimal TLS reverse-proxy example, trusted-proxy behavior, request
size limits, timeout recommendations, and safe forwarding of the
`Authorization` header. Examples should avoid presenting a public listener as
safe merely because TLS is enabled.

## Tool and API experience

### Safer destructive operations

Evaluate explicit confirmation inputs for account deletion, member removal,
imports, bulk actions, and permanent deletes. Confirmation belongs primarily
in the calling client, so server-side designs should improve safety without
pretending to establish human intent that the server cannot independently
verify.

### Better large-result ergonomics

- Audit list tools for consistent page, page-size, sort, and filter inputs.
- Clearly report upstream pagination metadata and any server-side filtering.
- Consider summary modes for large inventories and maintenance histories.
- Avoid silently dropping or truncating records; make limits visible in tool
  results.

### Resources and prompts

Investigate whether stable, read-only inventory views are a better fit for MCP
resources and whether common multi-step tasks benefit from optional MCP
prompts. Tools should remain available for dynamic queries and mutations, and
new surfaces should not duplicate the entire API without a clear client need.

### Homebox version compatibility matrix

Record which Homebox releases or API revisions are exercised in tests. If API
behavior differs by version, document the difference and either adapt based on
the reported server version or fail with an actionable minimum-version error.

## Packaging and release process

### Container build provenance

The Dockerfile already uses `npm ci` with the lockfile copied first and omits
development dependencies from the runtime stage. Consider build provenance or
an image vulnerability scan once releases are published.

## Documentation follow-ups

- Add tested configuration examples for more MCP clients when users request
  them.
- Add an end-to-end example showing tool discovery and a harmless read call,
  without embedding real credentials or inventory data.
- Document upgrade and rollback steps for source and container installs.
- Add an architecture decision record if transport, authentication, or policy
  behavior becomes more complex.

## Ideas that need evidence first

The following may be useful, but should not be implemented until a concrete
use case demonstrates the cost and desired behavior:

- A persistent MCP session store for the HTTP transport.
- Caching inventory responses, which risks stale or cross-request data.
- Multi-user credential storage inside this server.
- A bundled chat interface or autonomous background jobs.
- A compatibility layer for the archived `hay-kot/homebox` API.

Keeping these out of scope preserves the server's current role as a small
bridge between one configured Homebox account and an MCP-capable client.
