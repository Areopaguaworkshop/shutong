# Host adapters

Use the TypeScript `shutong-mcp` server for a host with MCP support. The
repository's Bun launcher can scaffold project skills and MCP settings with
`shutong init --host <host>`.

## DeepSeek Harness

From `adapters/deepseek-harness`, install the MCP client dependency with
`npm install`, then load `shutong.ts` as a Cordis plugin. Make `shutong-mcp`
available on PATH or set `SHUTONG_MCP_BIN` to its executable. The plugin
registers the server's tools and loads research context at session start.
The host agent uses skills to compose answers and requested drafts.

The plugin targets the developer-preview Cordis API. Verify its lifecycle and
tool registration against the installed Harness version.
