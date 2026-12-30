import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';

const requiredDocs = ['README.md','README.zh-CN.md','EVALUATION.md','EVALUATION.zh-CN.md'];
const catalogPath = new URL('../docs/migration-evaluation/',import.meta.url);
const titles = {
  en:{summary:'Migration scope',reproduce:'How to evaluate',inputs:'Test inputs',checks:'Pass criteria',limits:'Coverage limits'},
  zh:{summary:'迁移范围',reproduce:'如何评测',inputs:'测试输入',checks:'通过标准',limits:'覆盖限制'},
};

function file(path,kind,content) {
  return {path,kind,content,size_bytes:Buffer.byteLength(content),sha256:createHash('sha256').update(content).digest('hex')};
}

function readme(project,source,language,files) {
  const zh=language==='zh';
  const evaluation=zh?'EVALUATION.zh-CN.md':'EVALUATION.md';
  return `# ${project.title[language]}\n\n[English](README.md) · [简体中文](README.zh-CN.md)\n\n`+
    `## ${titles[language].summary}\n\n${project.summary[language]}\n\n`+
    `- ${zh?'上游版本':'Pinned upstream'}: [${source.commit}](${source.repository_url}/tree/${source.commit})\n`+
    `- ${zh?'评测方法、测试集与通过标准':'Evaluation, test fixtures and pass criteria'}: [${evaluation}](${evaluation})\n`+
    `${files.filter(row=>['source_code','source_diff','correctness_report','environment'].includes(row.kind) || row.path==='LICENSE').map(row=>`- [${row.path}](${row.path})`).join('\n')}\n\n`+
    `## ${titles[language].limits}\n\n${project.limits[language]}\n`;
}

function evaluation(project,language) {
  const zh=language==='zh', label=titles[language];
  return `# ${project.title[language]} · ${zh?'评测':'Evaluation'}\n\n[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md)\n\n`+
    `## ${label.inputs}\n\n${project.inputs[language]}\n\n`+
    `- ${zh?'机器可读测试清单':'Machine-readable test manifest'}: [test-suite.json](test-suite.json)\n`+
    `- ${zh?'评测入口':'Evaluator'}: [${project.evaluator}](${project.evaluator})\n`+
    `- ${zh?'原始结果':'Raw results'}: [${project.result}](${project.result})\n\n`+
    `## ${label.reproduce}\n\n${project.setup[language]}\n\n\`\`\`sh\n${project.command}\n\`\`\`\n\n`+
    `## ${label.checks}\n\n${project.cases.map(row=>`- \`${row.id}\` — ${row[language]}`).join('\n')}\n\n`+
    `## ${label.limits}\n\n${project.limits[language]}\n`;
}

export async function withMigrationDelivery(manifest) {
  const key=new URL(manifest.source.repository_url).pathname.split('/').filter(Boolean).at(-1);
  if (!/^[a-z0-9][a-z0-9.-]{0,49}$/i.test(key || '')) return manifest;
  let project;
  try { project=JSON.parse(await readFile(new URL(key+'.json',catalogPath),'utf8')); }
  catch (error) { if (error.code==='ENOENT') return manifest; throw error; }
  if (project.repository!==manifest.source.repository_url || project.commit!==manifest.source.commit ||
      !manifest.files.some(row=>row.path===project.evaluator) || !manifest.files.some(row=>row.path===project.result)) return manifest;
  const {manifest_sha256,...base}=manifest;
  const paths=new Set([...requiredDocs,'test-suite.json']);
  const retained=base.files.filter(row=>!paths.has(row.path));
  const suite={schema_version:1,source:manifest.source,evaluator:project.evaluator,result:project.result,command:project.command,
    fixtures:project.fixtures,cases:project.cases};
  return {...base,files:[...retained,file('README.md','documentation',readme(project,manifest.source,'en',retained)),
    file('README.zh-CN.md','documentation',readme(project,manifest.source,'zh',retained)),
    file('EVALUATION.md','documentation',evaluation(project,'en')),file('EVALUATION.zh-CN.md','documentation',evaluation(project,'zh')),
    file('test-suite.json','manifest',JSON.stringify(suite,null,2)+'\n')]};
}

export function migrationDeliveryComplete(manifest) {
  const files=new Map(manifest.files.map(row=>[row.path,row]));
  if (!requiredDocs.every(path=>files.get(path)?.kind==='documentation' && files.get(path).content?.trim())) return false;
  try {
    const suite=JSON.parse(files.get('test-suite.json')?.content||'null');
    const evaluator=files.get(suite?.evaluator), result=files.get(suite?.result);
    const observed=JSON.parse(result?.content||'null');
    const cases=new Set(Object.keys(observed?.checks||{}));
    if (Array.isArray(observed?.cases)) for (const entry of observed.cases) cases.add(entry.name);
    return files.get('test-suite.json')?.kind==='manifest' && suite?.schema_version===1 && suite.source?.repository_url===manifest.source.repository_url &&
      suite.source?.commit===manifest.source.commit && evaluator?.kind==='source_code' && Boolean(evaluator.content?.trim()) &&
      result?.kind==='correctness_report' && typeof suite.command==='string' && Boolean(suite.command.trim()) &&
      Array.isArray(suite.fixtures) && suite.fixtures.length>0 && suite.fixtures.every(fixture=>
        typeof fixture?.type==='string' && (!fixture.path || files.has(fixture.path)) && (!fixture.file_manifest || files.has(fixture.file_manifest))) &&
      Array.isArray(suite.cases) && suite.cases.length>0 && new Set(suite.cases.map(row=>row?.id)).size===cases.size &&
      suite.cases.every(row=>cases.has(row?.id) && ['id','en','zh'].every(field=>typeof row[field]==='string' && row[field].trim()));
  } catch { return false; }
}
