# JobFindsMe MCP runtime artifact

This directory redistributes the unmodified `jobfindsme-0.12.4-py3-none-any.whl` from [the upstream v0.12.4 release](https://github.com/russeell/jobfindsme/releases/tag/v0.12.4). The artifact is distributed under the accompanying [MIT license](LICENSE.jobfindsme).

SHA-256: `ed8b351f6ee34a2597ad5f069623934f78488f337281268a00b73d76bc41a98b`.

The installer validates this digest before installing the wheel into a dedicated Python environment. Later upstream desktop releases are not substitutes for this MCP version. Updating it requires checking tool schemas and the assembled recommendation cancellation tests.

`mcp-entry.py` is the application-owned compatibility launcher. It converts the pinned release's Pydantic `get_jobs` detail result into JSON-compatible data before the MCP registry encodes it. The upstream wheel stays unmodified.
