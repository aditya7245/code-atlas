# Server

Local HTTP and WebSocket server.

Requirements:

- Bind to `127.0.0.1` by default.
- Reject path traversal, null bytes, and symlink escapes.
- Return stable JSON error codes.
- Never leak absolute machine paths or repository secrets in responses.
- Degrade cleanly when WebSocket is unavailable.