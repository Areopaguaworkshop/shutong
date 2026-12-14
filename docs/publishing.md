# Publishing Shutong

The MCP server is distributed on npm as `@ephremyuan/shutong`. From
`packages/shutong-mcp`, run `npm ci`, `npm test`, and `npm pack --dry-run`
before publishing from a credentialed release environment. The package exposes
the `shutong-mcp` executable. The Bun project launcher in `shutong/` is packaged
separately and uses that executable for host configuration.

See the [cutover guide](../packages/shutong-mcp/CUTOVER.md) for existing hosts.
