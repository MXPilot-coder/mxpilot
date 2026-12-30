import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { AdapterError } from './adapters.mjs';

const exec = promisify(execFile);
const helper = fileURLToPath(new URL('./gitlink-credential-helper.mjs', import.meta.url)).replace(/\\/g, '/');
const quote = value => "'" + value.replace(/'/g, "'\\''") + "'";

export async function pushBundle({ directory, repositoryUrl, branch, username, token, commitDate,
  authorName = 'MXPilot Publisher', reviewedFiles = [], selectDefaultBranch }) {
  const remote = new URL(repositoryUrl);
  if (remote.protocol !== 'https:' || !['www.gitlink.org.cn','gitlink.org.cn'].includes(remote.hostname) || remote.username || remote.password || remote.search || remote.hash || !/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\.git$/.test(remote.pathname)) throw new AdapterError(422, 'GIT_REMOTE_INVALID', '发布只允许已验证 Gitlink HTTPS 仓库');
  if (!/^mxpilot\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(branch)) throw new AdapterError(422, 'PUBLISH_BRANCH_INVALID', '研究分支名称无效');
  if (!commitDate || !Number.isFinite(Date.parse(commitDate))) throw new AdapterError(422, 'PUBLISH_DATE_INVALID', '发布必须绑定固定提交时间');
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never', GIT_LFS_SKIP_SMUDGE: '1', GIT_AUTHOR_DATE: commitDate, GIT_COMMITTER_DATE: commitDate, MXPILOT_GIT_USERNAME: username, MXPILOT_GIT_TOKEN: token });
  const flags = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', '-c', 'core.filemode=false', '-c', 'commit.gpgsign=false', '-c', 'credential.helper=', '-c', `credential.helper=!${quote(process.execPath.replace(/\\/g, '/'))} ${quote(helper)}`, '-c', 'credential.useHttpPath=true', '-c', 'http.followRedirects=false'];
  async function git(args, timeout = 20000) {
    try { return (await exec('git', [...flags, ...args], { cwd: directory, env, windowsHide: true, timeout, maxBuffer: 262144 })).stdout.trim(); }
    catch { throw new AdapterError(503, 'GIT_PUBLICATION_FAILED', 'Git 操作失败或超时；凭据与原始 Git 输出不会写入日志，可重试原发布'); }
  }
  async function verifyFiles(ref) {
    const tree = await git(['ls-tree','-r','-z',ref]);
    const entries = new Map(tree.split('\0').filter(Boolean).map(entry=>{
      const tab = entry.indexOf('\t');
      return [entry.slice(tab+1),entry.slice(0,tab)];
    }));
    for (const file of reviewedFiles) {
      const bytes = Buffer.from(file.content,'utf8');
      const hash = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
      if (entries.get(file.path)!==`100644 blob ${hash}`) {
        throw new AdapterError(503,'PUBLISH_FILE_NOT_VERIFIED','发布提交中的文件缺失或与已审核内容不一致。');
      }
    }
  }
  try {
    await git(['init', '--template=', '--initial-branch=' + branch]);
    await git(['config', 'user.name', authorName]); await git(['config', 'user.email', 'publisher@mxpilot.local']);
    await git(['add', '--force', '--all', '--', '.']);
    const diff = await git(['status', '--porcelain']);
    if (diff) await git(['commit', '-m', 'Publish reviewed research artifacts']);
    const commit = await git(['rev-parse', 'HEAD']);
    if(selectDefaultBranch)await verifyFiles(commit);
    const refs = await git(['ls-remote', '--heads', repositoryUrl, `refs/heads/${branch}`], 45000);
    if (refs) {
      const existing = refs.split(/\s+/)[0];
      if (existing !== commit) throw new AdapterError(409, 'PUBLISH_BRANCH_EXISTS', '该研究分支已有其他提交；不会覆盖或强制推送，请核对原发布');
    } else {
      await git(['push', repositoryUrl, `HEAD:refs/heads/${branch}`], 90000);
    }
    const verified = await git(['ls-remote', '--heads', repositoryUrl, `refs/heads/${branch}`], 45000);
    if (verified.split(/\s+/)[0] !== commit) throw new AdapterError(503, 'PUSH_NOT_VERIFIED', '推送返回后无法核实远端 commit；重试会检查同一研究分支');
    const result = { commit, branch, remote_verified:true, reused:Boolean(refs) };
    if (!selectDefaultBranch) return result;

    await selectDefaultBranch();
    const head = (await git(['ls-remote','--symref',repositoryUrl,'HEAD'],45000)).split(/\r?\n/);
    if (!head.includes(`ref: refs/heads/${branch}\tHEAD`) || !head.includes(`${commit}\tHEAD`)) {
      throw new AdapterError(503,'PUBLISH_DEFAULT_NOT_VERIFIED','Gitlink 仓库首页仍未指向已审核的提交。');
    }
    await git(['fetch','--no-tags','--depth=1',repositoryUrl,'HEAD'],45000);
    if (await git(['rev-parse','FETCH_HEAD'])!==commit) {
      throw new AdapterError(503,'PUBLISH_DEFAULT_NOT_VERIFIED','拉取到的默认提交与发布回执不一致。');
    }
    await verifyFiles('FETCH_HEAD');
    return { ...result, default_branch:branch, default_branch_verified:true, reviewed_files_verified:reviewedFiles.length };
  } finally { delete env.MXPILOT_GIT_TOKEN; delete env.MXPILOT_GIT_USERNAME; }
}
