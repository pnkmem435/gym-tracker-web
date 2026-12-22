const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const nodes = new Map();
const node = () => ({value:'', textContent:'', style:{}, disabled:false, hidden:false, setAttribute(){}, replaceChildren(){}, getContext(){return new Proxy({}, {get:()=>()=>{}})}});
const ctx = vm.createContext({document:{getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)},querySelectorAll:()=>[],createElement:node},localStorage:{getItem:()=>null,setItem(){}},window:{addEventListener(){}},navigator:{},setTimeout,clearTimeout,setInterval,clearInterval,TextEncoder,TextDecoder,Blob,URL,console,confirm:()=>true});
vm.runInContext(fs.readFileSync(__dirname+'/index.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1],ctx);
const run = text => vm.runInContext(text,ctx);
run(`
let testCurrent={rest_std_g:.0045,rest_gyro_dps:3,rest_acc_mps2:.08,phase_vel:.04,phase_acc_mps2:.15,return_ratio:.15};
let testPrevious=null, testRev=0, testBusy=false, testRequests=[];
MqttWs=class {
 constructor(url,id,receive,close){this.receive=receive;this.onClose=close}
 async connect(){} subscribe(){} close(){}
 publish(topic,text){
   const q=JSON.parse(text);testRequests.push(q);let error=null;
   if(q.op!=='tune_get'){
     if(testBusy)error='busy';
     else if(q.revision!==testRev)error='stale_revision';
     else {const old=testCurrent;testCurrent=q.op==='tune_set'?q.values:testPrevious;testPrevious=old;testRev++}
   }
   this.receive(topic.replace('/train/cmd','/tune/state'),JSON.stringify({type:'tuning',request_id:q.request_id,ok:!error,error,revision:testRev,current:testCurrent,has_previous:!!testPrevious,previous:testPrevious}));
 }
};
$('tuneTracker').value='tracker-000000000001';$('tunePin').value='1234';
`);
(async()=>{
  await run(`tuneRequest('tune_set')`);
  assert.match(nodes.get('tuneStatus').textContent,/먼저 조회/);
  await run(`tuneRequest('tune_get')`);
  assert.equal(run('tuneState.revision'),0);
  run(`$('tune_rest_gyro_dps').value='4'`);
  await run(`tuneRequest('tune_set')`);
  assert.equal(run('tuneState.current.rest_gyro_dps'),4);
  assert.equal(run('tuneState.previous.rest_gyro_dps'),3);
  await run(`tuneRequest('tune_restore')`);
  assert.equal(run('tuneState.current.rest_gyro_dps'),3);
  assert.equal(run('tuneState.revision'),2);
  run(`$('tune_rest_std_g').value='NaN'`);
  const count=run('testRequests.length');
  await run(`tuneRequest('tune_set')`);
  assert.equal(run('testRequests.length'),count);
  await run(`tuneRequest('tune_get')`);
  run(`testBusy=true`);
  await run(`tuneRequest('tune_set')`);
  assert.match(nodes.get('tuneStatus').textContent,/busy/);
  run(`testBusy=false;testRev++`);
  await run(`tuneRequest('tune_set')`);
  assert.match(nodes.get('tuneStatus').textContent,/stale_revision/);
  run(`$('tuneTracker').value='tracker-000000000002'`);
  await run(`tuneRequest('tune_set')`);
  assert.match(nodes.get('tuneStatus').textContent,/먼저 조회/);
  assert.equal(run(`validTuneValues({...testCurrent,return_ratio:0})`),false);
  assert.equal(run(`validTuneValues({...testCurrent,extra:1})`),false);
  assert.throws(()=>run(`acceptTuneState({type:'tuning',ok:true,revision:1,current:{},has_previous:false},'x')`));
  run(`
    const normalShow=show;
    show=msg=>{if(msg.type==='msg')throw Error('render failure');normalShow(msg)};
    const receive=bleReceiver();
    const part=s=>{const bytes=new TextEncoder().encode(s);receive({target:{value:new DataView(bytes.buffer)}})};
    part('MSG,test\\ninvalid\\nD,592741,-0.004,1.4,');
    part('0,0,-1,-1.0\\n');
    show=normalShow;
  `);
  assert.equal(run('bleDiag.data'),1);
  assert.equal(run('bleDiag.rejected'),1);
  assert.equal(run('bleDiag.error'),'render failure');
  assert.ok(run('lastDataAt')>0);
  console.log('PASS: actual sensor frame, fragmented BLE DataView, malformed line and render-error recovery');
  run('lastDataAt=0; updateBleDataStatus()');
  assert.match(nodes.get('msg').textContent,/연결 유지/);
  run('lastDataAt=Date.now()-60000; updateBleDataStatus()');
  assert.match(nodes.get('msg').textContent,/연결 유지/);
  run('lastDataAt=Date.now(); updateBleDataStatus()');
  assert.match(nodes.get('msg').textContent,/실시간 수신 중/);
  run(`
    recovering=2;writer=null;port=null;
    const realTimeout=timeout;
    timeout=(promise,ms,label)=>realTimeout(promise,20,label);
    let staleGattRequest=false, reconnectCount=0, queryOverlap=false;
    const stuckGatt={connected:true,disconnect(){this.connected=false;staleGattRequest=false},async connect(){++reconnectCount;this.connected=true;return this},async getPrimaryService(){if(staleGattRequest)queryOverlap=true;throw Error('service unavailable')},getPrimaryServices(){staleGattRequest=true;return new Promise(()=>{})}};
    rememberedDevice={name:'stack-01',gatt:stuckGatt,addEventListener(){},removeEventListener(){}};
    navigator.bluetooth={};
  `);
  await Promise.race([run(`$('connectBle').onclick()`),new Promise((_,reject)=>setTimeout(()=>reject(Error('BLE fallback remained stuck')),7000))]);
  assert.match(nodes.get('bleDiagnostics').textContent,/연결 중단/);
  assert.match(nodes.get('bleDiagnostics').textContent,/service unavailable/);
  assert.equal(run('reconnectCount'),2);
  assert.equal(run('queryOverlap'),false);
  assert.equal(nodes.get('connectBle').disabled,false);
  run('timeout=realTimeout');
  console.log('PASS: stalled Android service request closes before retry, reconnects once, stops and releases controls');
  console.log('PASS: tuning UI get/apply/restore, current/previous display, invalid values, busy, stale revision and device isolation');
})().catch(e=>{console.error(e);process.exitCode=1});
