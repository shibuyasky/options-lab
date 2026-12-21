import {spawnSync} from 'node:child_process';

// Preserve site-mobile.json for existing consumers. The compact run has its own evidence.
for (const width of [390,360]) {
  const result = spawnSync(process.execPath,['scripts/audit-site.mjs','--mobile',...process.argv.slice(2)],{
    stdio:'inherit',windowsHide:true,env:{...process.env,QA_WIDTH:'',MOBILE_WIDTH:String(width)}
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
}
