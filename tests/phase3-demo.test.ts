import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';

class NodeFixture {
  textContent:unknown = '';
  value = '';
  checked = false;
  disabled = false;
  open = false;
  onclick?:()=>void;
  onchange?:()=>void;
  onsubmit?:(event:{preventDefault:()=>void})=>void;
  children:NodeFixture[] = [];
  classList = {toggle(){},remove(){}};
  get valueAsNumber() { return Number(this.value); }
  setAttribute() {}
  removeAttribute() {}
  append(...children:NodeFixture[]) { this.children.push(...children); }
  replaceChildren(...children:NodeFixture[]) { this.children = children; }
  showModal() { assert.equal(this.open,false); this.open = true; }
  close() { this.open = false; }
}
class OptionFixture extends NodeFixture {
  constructor(label:string,value:string) { super(); this.textContent = label; this.value = value; }
}
const html = readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const js = readFileSync(new URL('../public/workspace.js',import.meta.url),'utf8');

test('file-mode demo runs strategy, scan, preview, paper approval, audit and kill switch without fetch', async () => {
  const nodes = new Map(Array.from(html.matchAll(/\bid="([^"]+)"/g),match=>[match[1],new NodeFixture()]));
  const el = (id:string) => {
    const element = nodes.get(id);
    assert(element,'Missing HTML id '+id);
    return element;
  };
  const checkpoint = () => new Promise<void>(resolve=>setImmediate(resolve));
  const storage = new Map<string,string>();
  vm.runInNewContext(js,{
    document:{getElementById:el,createElement:()=>new NodeFixture(),body:new NodeFixture()},
    location:{protocol:'file:'},Option:OptionFixture,crypto:{randomUUID:(()=>{
      let id = 0; return ()=>'fixture-'+(++id);
    })()},localStorage:{getItem:(k:string)=>storage.get(k),setItem:(k:string,v:string)=>storage.set(k,v)},
    fetch(){assert.fail('Offline demo must not make an HTTP call');},
  });
  await checkpoint();
  assert.equal(el('demo').checked,true);
  assert.equal(el('demo').disabled,true);
  el('template').value='wheel';el('description').value='Demo wheel';el('mode').value='paper';
  el('dry-run').onclick?.();
  await checkpoint();
  assert.match(String(el('status').textContent),/Dry run complete/);
  el('strategy-form').onsubmit?.({preventDefault(){}});
  await checkpoint();
  el('scan').onclick?.();
  await checkpoint();
  assert(el('opportunities').children.length >= 1);
  el('opportunities').children[0].children.at(-1)?.onclick?.();
  assert.equal(el('preview').open,true);
  assert(el('preview-data').children.some(n=>n.textContent==='Delta'));
  el('preview-actions').children[0].onclick?.();
  await checkpoint();
  el('proposals').children[0].children.at(-1)?.onclick?.();
  el('preview-actions').children[0].onclick?.();
  await checkpoint();
  assert.notEqual(el('premium').textContent,'$0.00');
  assert(el('journal').children.some(n=>String(n.textContent).startsWith('paper-fill')));
  el('kill').onclick?.();
  await checkpoint();
  assert.match(String(el('mode-note').textContent),/HALTED/);
});
