# Potential improvements

This document collects possible improvements for homebox-mcp that are not
scheduled yet. Scheduled work, in priority order, lives in
[`ROADMAP.md`](ROADMAP.md); when an idea here is ready to build, move it there
as a concrete item and delete it here.

Before implementing an idea, open an issue or proposal that describes the user
problem, expected behavior, compatibility impact, and validation plan. Prefer
small changes that preserve the existing tool names and default-safe behavior.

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
