import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

export const name = "shutong";
export const inject = ["tools", "systemPrompt", "agent"];

// The Harness registry needs only the top-level fields. MCP validates the
// full schema, including action-specific requirements for grouped tools.
export async function apply(ctx: any) {
  const client = new Client({ name: "shutong-harness", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.env.SHUTONG_MCP_BIN ?? "shutong-mcp",
    stderr: "inherit",
  });
  try {
    await client.connect(transport);
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined);
      for (const tool of page.tools) {
        type Branch = { properties?: Record<string, { const?: string }> };
        const schema = tool.inputSchema as Branch & { oneOf?: Branch[] };
        const branches = schema.oneOf ?? [];
        const properties: Record<string, object> = Object.assign(
          {}, schema.properties, ...branches.map((branch) => branch.properties),
        );
        const actions = branches.flatMap((branch) => branch.properties?.action?.const ?? []);
        if (actions.length > 0) properties.action = { type: "string", enum: actions };
        ctx.tools.register({
          name: tool.name,
          description: tool.description,
          parameters: properties,
          async execute(args: Record<string, unknown>) {
            const result = await client.callTool({ name: tool.name, arguments: args });
            return result.content.map((part) => part.type === "text" ? part.text : JSON.stringify(part)).join("\n");
          },
        });
      }
      cursor = page.nextCursor;
    } while (cursor);
    ctx.on("dispose", () => client.close());
  } catch (error) {
    await client.close();
    throw error;
  }

  ctx.systemPrompt.register({
    id: "shutong-scholar-principle",
    content: "Support each factual claim with verified corpus evidence and a Chicago author-date citation.",
  });
  ctx.agent.on("session/start", async () => {
    const result = await client.callTool({ name: "shutong_state_wake_up", arguments: {} });
    const response = result.content.find((part) => part.type === "text");
    if (response?.type === "text") {
      const { context } = JSON.parse(response.text);
      if (context) ctx.agent.inject({ content: context, source: "shutong" });
    }
  });
}
