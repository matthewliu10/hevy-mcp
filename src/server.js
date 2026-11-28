import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createTools } from './tools.js';

export function createServer(tools = createTools()) {
  const server = new McpServer({ name: 'hevy', version: '0.1.0' });
  for (const tool of tools) {
    server.registerTool(tool.name, {
      description: tool.description,
      inputSchema: tool.schema,
      annotations: tool.annotations,
    }, async input => {
      try {
        const result = await tool.run(tool.schema.parse(input));
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Hevy request failed.';
        return { isError: true, content: [{ type: 'text', text: message }] };
      }
    });
  }
  return server;
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  createServer().connect(new StdioServerTransport()).catch(() => {
    console.error('Hevy MCP could not start.'); process.exitCode = 1;
  });
}
