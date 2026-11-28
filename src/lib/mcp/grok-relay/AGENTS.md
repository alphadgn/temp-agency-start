# Grok research relay
- Keep SDK-defined relay tools behind the enclosing route's independent bearer check; no holder OAuth MCP edits, account access, trade tools or frontend controls, because this relay is a separate research-only trust boundary.
- Only send_message with an explicit approval attestation claims a unique request and calls xAI; report publication and reads never call a model, because TheRon must green-light each research request.
- Preserve immutable message records and claim request_id before xAI; duplicate retries return the stored result, because overlapping callers must never incur duplicate research calls.
