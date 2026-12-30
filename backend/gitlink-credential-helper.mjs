// Used only by the isolated Publisher git child. No credentials are stored by Git.
if (process.argv.at(-1) === 'get') {
  let input = ''; for await (const chunk of process.stdin) input += chunk;
  const fields = Object.fromEntries(input.trim().split(/\r?\n/).map(line => { const at = line.indexOf('='); return [line.slice(0, at), line.slice(at + 1)]; }));
  if (fields.protocol === 'https' && ['www.gitlink.org.cn','gitlink.org.cn'].includes(fields.host) && process.env.MXPILOT_GIT_USERNAME && process.env.MXPILOT_GIT_TOKEN) {
    process.stdout.write(`username=${process.env.MXPILOT_GIT_USERNAME}\npassword=${process.env.MXPILOT_GIT_TOKEN}\n\n`);
  }
}
