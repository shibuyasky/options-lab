import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';

// Playwright normally connects over pipes. Some Windows accounts can launch processes
// with inherited handles only. Use an isolated loopback DevTools endpoint in that case.
export async function launchAuditBrowser(options, profile) {
  if (process.env.AUDIT_CHROME_TRANSPORT !== 'cdp') {
    try {
      const instance=profile ? await chromium.launchPersistentContext(profile,options) : await chromium.launch(options);
      return {instance,close:()=>instance.close()};
    } catch (error) {
      if (process.platform !== 'win32' || !/spawn EPERM/.test(error.message)) throw error;
    }
  }
  const executable=options.executablePath ?? [process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome',chromium.executablePath()].find(path=>path && existsSync(path));
  if (!executable) throw Error('Set CHROME_PATH to a Chromium executable');
  const dir=profile ?? await mkdtemp(join(tmpdir(),'options-chrome-'));
  const args=[...(options.args ?? []),'--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--remote-debugging-address=127.0.0.1','--user-data-dir='+dir];
  if (!args.includes('--remote-debugging-port=0')) args.push('--remote-debugging-port=0');
  if (options.headless !== false) args.push('--headless');
  const child=spawn(executable,[...args,'about:blank'],{env:options.env,windowsHide:true,stdio:'ignore'});
  let failure, browser;
  child.once('error',error=>{failure=error;});
  const ended=new Promise(resolve=>child.once('close',resolve));
  const waitForExit=ms=>Promise.race([ended,delay(ms,undefined,{ref:false})]);
  async function close() {
    // Disconnecting a CDP client alone leaves Chrome running. Let the browser close
    // its own renderers and release profile locks before stopping our child.
    if (browser?.isConnected()) {
      const quit=browser.newBrowserCDPSession().then(cdp=>cdp.send('Browser.close')).catch(()=>{});
      await Promise.race([quit,waitForExit(1500)]);
      await browser.close().catch(()=>{});
      await waitForExit(1500);
    }
    if (child.exitCode===null && child.pid) child.kill();
    await waitForExit(1500);
    if (!profile) await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200})
      .catch(()=>console.warn('Chrome temporary profile is still in use.'));
  }
  try {
    for (let i=0;i<100;i++) {
      if (failure) throw failure;
      if (child.exitCode!==null) throw Error('Chrome exited before opening its loopback endpoint (code '+child.exitCode+'). Check Chrome IPC permissions or run the audits on a browser-capable runner.');
      const portFile=await readFile(join(dir,'DevToolsActivePort'),'utf8').catch(()=>null);
      const [port,path]=portFile?.trim().split(/\r?\n/) ?? [];
      if (/^\d+$/.test(port) && path?.startsWith('/devtools/browser/')) {
        browser=await chromium.connectOverCDP('ws://127.0.0.1:'+port+path,{slowMo:options.slowMo,timeout:10000});
        return {instance:profile ? browser.contexts()[0] : browser,close};
      }
      await delay(100);
    }
    throw Error('Chrome did not open its loopback endpoint within 10 seconds');
  } catch (error) {
    await close();
    throw error;
  }
}
