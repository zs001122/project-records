import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createPlatformMcpServer } from './server.js';
import { PlatformClient } from './platform-client.js';
import { casdoorEnabled, createSessionValue } from '../server/auth.js';
import { resolveMcpBearer } from '../server/mcp-tokens.js';

function rpcError(res, status, code, message, id = null) {
  if (res.headersSent) return;
  res.status(status).json({ jsonrpc: '2.0', error: { code, message }, id });
}

export async function handleMcpRequest(req, res) {
  const user = resolveMcpBearer(req);
  if (!user) return rpcError(res, 401, -32001, '无效或已过期的 MCP Bearer 令牌', req.body?.id);
  if (req.method !== 'POST') return rpcError(res, 405, -32000, '远程 MCP 仅支持 POST Streamable HTTP 请求', req.body?.id);

  const provider = casdoorEnabled() ? 'casdoor' : 'local';
  const session = createSessionValue({ ...user, provider }, 5 * 60 * 1000);
  const client = new PlatformClient({
    PROJECT_RECORDS_URL: `http://127.0.0.1:${process.env.PORT || 3001}`,
    PROJECT_RECORDS_SESSION: session,
    PROJECT_RECORDS_TIMEOUT_MS: process.env.PROJECT_RECORDS_TIMEOUT_MS
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  const server = createPlatformMcpServer(client);
  res.on('close', () => {
    Promise.allSettled([server.close(), transport.close()]).catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error('[mcp] 远程请求失败:', error.message);
    rpcError(res, 500, -32603, 'MCP 服务处理请求失败', req.body?.id);
  }
}
