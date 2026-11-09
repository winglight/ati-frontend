import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
const baselineCommit='998db899785b6e8c56d1e85250e4105d44484e79';
const oldRouter=execFileSync('git',['show',`${baselineCommit}:src/router/index.tsx`],{encoding:'utf8'});
const router=readFileSync('src/router/index.tsx','utf8');
const routes=text=>[...text.matchAll(/path:\s*['"]([^'"]+)['"]/g)].map(match=>match[1]);
const missingRoutes=routes(oldRouter).filter(route=>!routes(router).includes(route));
const baseline=execFileSync('git',['ls-tree','-r','--name-only',baselineCommit,'src'],{encoding:'utf8'}).trim().split('\n');
const dialogs=baseline.filter(file=>/(?:Modal|Wizard|Dialog|Sheet)\.tsx$/.test(file)&&!file.endsWith('.d.ts')&&!file.includes('.test.'));
const missingDialogs=dialogs.filter(file=>!existsSync(file));
const timers=[];
function scan(dir){for(const entry of readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())scan(file);else if(/\.(?:ts|tsx)$/.test(file)&&!file.endsWith('.d.ts')&&!file.includes('.test.')&&!file.includes('/tests/')){
  const lines=readFileSync(file,'utf8').split('\n');lines.forEach((line,index)=>{if(/\b(setInterval|setTimeout|refetchInterval)\s*\(/.test(line)&&!line.trim().startsWith('//'))timers.push({file,line:index+1,code:line.trim()});});
}}}
scan('src');
const result={baseline:baselineCommit,legacyRoutes:routes(oldRouter),currentRoutes:routes(router),missingRoutes,legacyDialogModules:dialogs,missingDialogs,timers};
writeFileSync('docs/workbench/inventory.json',JSON.stringify(result,null,2)+'\n');
if(missingRoutes.length||missingDialogs.length)throw Error('Legacy entrypoints missing');
console.log(`Preserved ${result.legacyRoutes.length} routes and ${dialogs.length} dialog modules; ${timers.length} timer sites catalogued for contextual review.`);
