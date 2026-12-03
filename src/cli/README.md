# Local CLI and Server

Node.js built-ins only. No runtime dependencies.

Responsibilities:

- Parse CLI arguments and render deterministic terminal output.
- `arguments.js` parses `[repository]` plus `--help`, `--version`, `--host`, `--port`, and `--no-open` as a pure function with stable error codes.
- Start a local HTTP server bound to `127.0.0.1` by default.
- Expose versioned JSON API endpoints for the web visualizer.
- Serve static frontend assets with path-traversal and symlink protections.
- Reserve WebSocket for live updates and time-travel state.

The server is a local developer tool, not a multi-tenant service.