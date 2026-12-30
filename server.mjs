import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createBridge } from './backend/bridge.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.MXPILOT_PORT || process.env.MORPH_PORT || 4173);
const { server, closeTunnels } = await createBridge({ root });
server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${port}`;
  console.log(`MXPilot Console + Local Bridge: ${url}`);
  if (process.platform === 'win32' && process.env.MXPILOT_NO_OPEN !== '1') spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
});
server.on('error', err => { console.error(err.code === 'EADDRINUSE' ? `端口 ${port} 已占用，请关闭旧服务或设置 MXPILOT_PORT。` : '本机服务启动失败'); process.exitCode = 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { closeTunnels(); server.closeAllConnections(); server.close(() => process.exit(0)); });
