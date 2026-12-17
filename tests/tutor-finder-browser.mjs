import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';

const BASE = (process.env.PREVIEW_URL || '').replace(/\/$/, '');
if (!BASE) throw Error('PREVIEW_URL is required');
const port = 19377;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const chrome = spawn(process.env.CHROME || 'google-chrome', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
  '--remote-debugging-port=' + port,
  '--user-data-dir=/tmp/sk8-tutor-' + process.pid, '--window-size=1280,900', 'about:blank'
], { stdio: 'ignore' });
let ws, serial = 0;
const tasks = new Map();
const errors = [];
const check = (ok, title) => { if (!ok) throw Error('FAIL: ' + title); console.log('PASS: ' + title); };
const rpc = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++serial;
  tasks.set(id, {resolve, reject});
  ws.send(JSON.stringify({id, method, params}));
});
const evalJS = async expression => {
  const data = await rpc('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true});
  if (data.exceptionDetails) throw Error(data.exceptionDetails.exception?.description || data.exceptionDetails.text);
  return data.result?.value;
};
const ready = async (expression) => {
  for (let i=0; i<110; i++) {
    try { if (await evalJS(expression)) return true; } catch {}
    await sleep(140);
  }
  return false;
};

const count = async () => evalJS("document.querySelectorAll('#cards .card').length");
const set = (name,value) => evalJS(`(()=>{const e=document.getElementById(${JSON.stringify(name)});if(e.type==='checkbox')e.checked=${JSON.stringify(value)};else e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
try {
  await mkdir('visual-qa/tutor-finder',{recursive:true});
  let ok=false;
  for(let i=0;i<120;i++){try{ok=(await fetch('http://127.0.0.1:'+port+'/json/version')).ok;if(ok)break}catch{}await sleep(120)}
  check(ok,'Chromium is available');
  const tab=await (await fetch('http://127.0.0.1:'+port+'/json/new?about:blank',{method:'PUT'})).json();
  ws=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})});
  ws.addEventListener('message',event=>{
    const payload=JSON.parse(String(event.data));
    if(payload.method==='Runtime.exceptionThrown')errors.push(payload.params?.exceptionDetails?.exception?.description||'Page error');
    if(!payload.id)return;
    const task=tasks.get(payload.id);if(!task)return;tasks.delete(payload.id);
    if(payload.error)task.reject(Error(payload.error.message));else task.resolve(payload.result);
  });
  await rpc('Page.enable');await rpc('Runtime.enable');
  const url=BASE+'/kids-family/tutor-finder/';
  await rpc('Page.navigate',{url});
  check(await ready("document.getElementById('count')?.textContent.includes(' of ')"),'Filters started and results rendered');
  const rows=await evalJS("JSON.parse(document.getElementById('tutor-data').textContent)");
  check(rows.length>=30&&await count()===rows.length,'30+ vetted listings displayed');
  check(new Set(rows.map(r=>r.id)).size===rows.length,'Provider IDs are distinct');
  check(await evalJS("document.querySelectorAll('.card-foot .btn[href^=\"https://\"]').length")===rows.length,'Every card links to an HTTPS provider');
  check(await evalJS("!document.body.innerText.includes('Private proof')&&!document.querySelector('meta[name=robots][content*=noindex]')"),'Hosted candidate uses production metadata, not the private proof');
  check(await evalJS("document.body.innerText.includes('not an endorsement or guarantee')&&document.body.innerText.includes('Nothing here limits rights you have under law')&&Boolean(document.querySelector('a[href^=\"https://www.gov.uk/\"]'))"),'Evidence and legal-rights notice present');
  check(await evalJS("document.querySelectorAll('form').length===1&&!document.querySelector('form[action],input[type=email],iframe,svg')"),'No lead data collection or SVG');
  check(await evalJS("Array.from(document.querySelectorAll('#cards .scope')).slice(0,1).some(x=>x.textContent==='SK8')"),'SK8 defaults first');
  await set('query',rows[0].name);
  check(await evalJS(`!!document.querySelector('.card[data-tutor="${rows[0].id}"]')`),'Keyword finds real provider');
  await set('query','test_needed_no_such_tutor');
  check(await count()===0&&await evalJS("!document.getElementById('empty').hidden"),'No-results recovery available');
  await evalJS("document.getElementById('clear-empty').click()");
  check(await ready("document.getElementById('empty').hidden&&document.activeElement.id==='query'")&&await count()===rows.length,'Reset clears filter and returns keyboard focus');
  await set('subject',rows[0].subjects[0]);
  check(await count()===rows.filter(x=>x.subjects.includes(rows[0].subjects[0])).length,'Subject filter exact against source rows');
  await set('subject','');
  await set('format','online');
  check(await count()===rows.filter(x=>x.format.includes('online')).length,'Online format filter exact');
  await set('format','');
  await set('area',rows[0].area);
  check(await count()===rows.filter(x=>x.area===rows[0].area).length,'Locality filter exact');
  await set('area','');
  await set('price','35');
  check(await count()===rows.filter(x=>x.price?.unit==='hour'&&x.price.min<=35).length,'Hourly price filter never converts bundles or monthly prices');
  await set('price','');
  await set('reviews',true);
  check(await count()===rows.filter(x=>x.reviews?.allowed).length,'Review filter uses only eligible sourced records');
  await set('reviews',false);
  await set('sort','price');
  const order=await evalJS("Array.from(document.querySelectorAll('#cards .card')).map(x=>x.dataset.tutor)");
  const prices=Object.fromEntries(rows.map(x=>[x.id,x.price?.unit==='hour'&&Number.isFinite(x.price.min)?x.price.min:Infinity]));
  check(order.every((id,i)=>i===0||prices[order[i-1]]<=prices[id]),'Price sort stable and comparable');
  await set('sort','local');
  for(const width of [1366,768,390,360,320]){
    await rpc('Emulation.setDeviceMetricsOverride',{width,height:910,screenWidth:width,screenHeight:910,deviceScaleFactor:1,mobile:false});
    check(await ready('innerWidth==='+width)&&await evalJS("document.documentElement.scrollWidth<=innerWidth+1"),'No horizontal overflow at '+width+'px');
    check(await evalJS("document.querySelector('.card .btn').getBoundingClientRect().height>=44&&document.querySelector('#filters button').getBoundingClientRect().height>=44"),'44px interactive targets at '+width+'px');
    if(width===1366||width===390){const image=await rpc('Page.captureScreenshot',{format:'png'});await writeFile('visual-qa/tutor-finder/'+width+'.png',Buffer.from(image.data,'base64'))}
  }
  check(errors.length===0,'No Chromium JS exceptions');
} finally {try{ws?.close()}catch{}chrome.kill()}

