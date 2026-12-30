import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AdapterError } from './adapters.mjs';

const scripts = {
  protect: "$ErrorActionPreference='Stop'; [void][Reflection.Assembly]::LoadWithPartialName('System.Security'); $bytes=[Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd()); try { $protected=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($protected)) } finally { [Array]::Clear($bytes,0,$bytes.Length) }",
  unprotect: "$ErrorActionPreference='Stop'; [void][Reflection.Assembly]::LoadWithPartialName('System.Security'); $encrypted=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $bytes=[Security.Cryptography.ProtectedData]::Unprotect($encrypted,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); try { [Console]::Out.Write([Text.Encoding]::UTF8.GetString($bytes)) } finally { [Array]::Clear($bytes,0,$bytes.Length) }"
};

// Plaintext is supplied only on stdin and read only in this process, never in argv or logs.
function transform(action, input) {
  if (process.platform !== 'win32') throw new AdapterError(503, 'PUBLISHER_VAULT_UNAVAILABLE', '发布凭据存储需要当前 Windows 用户的 DPAPI');
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', scripts[action]], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', failed = false;
    const timer = setTimeout(() => { failed = true; child.kill(); }, 12000);
    child.stdout.on('data', chunk => { output += chunk; if (output.length > 32768) { failed = true; child.kill(); } });
    child.stderr.on('data', () => {});
    child.once('error', () => { failed = true; });
    child.once('close', code => { clearTimeout(timer); if (code || failed) reject(new AdapterError(503, 'PUBLISHER_VAULT_FAILED', 'Windows 当前用户凭据保护失败')); else resolve(action === 'protect' ? output.trim() : output); });
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}

export class PublisherVault {
  constructor(dataDir) { this.file = path.join(dataDir, 'publisher-credential.dpapi.json'); }
  async configured() { try { const value = JSON.parse(await readFile(this.file, 'utf8')); return value.store === 'windows_dpapi_current_user' && typeof value.encrypted === 'string'; } catch { return false; } }
  async set(token) {
    if (typeof token !== 'string' || token.length < 16 || token.length > 4096 || /[\s\x00-\x1f]/.test(token)) throw new AdapterError(422, 'GITLINK_CREDENTIAL_INVALID', '请输入有效的 Gitlink 访问令牌');
    const encrypted = await transform('protect', token);
    await mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify({ store: 'windows_dpapi_current_user', encrypted }), { mode: 0o600 });
    await rename(temporary, this.file);
    return { store: 'windows_dpapi_current_user', configured: true };
  }
  async get() {
    let data; try { data = JSON.parse(await readFile(this.file, 'utf8')); } catch { throw new AdapterError(503, 'GITLINK_CREDENTIAL_REQUIRED', '尚未绑定 Gitlink 发布令牌'); }
    if (data.store !== 'windows_dpapi_current_user') throw new AdapterError(503, 'PUBLISHER_VAULT_INVALID', '发布凭据存储格式不受支持');
    return transform('unprotect', data.encrypted);
  }
}
