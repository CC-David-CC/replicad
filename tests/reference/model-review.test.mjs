import {test} from 'node:test';
import assert from 'node:assert/strict';
import {modelChange,registerModelReview} from '../../model-review.mjs';
import {PROJECT} from '../../model.mjs';

const model={format:PROJECT,shape:'box',width:35,depth:20,height:10,holeDiameter:0,holeX:0,holeY:0};
const inspect='inspect-model-v2', update='set-parameters-v2';

test('review requires every model field, exact argument keys, finite values and a safe revision',()=>{
  assert.deepEqual(modelChange({revision:0,model}), model);
  const {holeY,...incomplete}=model;
  for (const input of [null,{}, {revision:0,model,save:true}, {revision:0,model:incomplete},
    {revision:0,model:{...model,holeY:Infinity}}, {revision:0,model:{...model,holeDiameter:35}},
    {revision:-1,model}, {revision:1.1,model}, {revision:0,model:{...model,path:'private'}}])
    assert.throws(()=>modelChange(input));
});

test('a host without trusted reviews keeps manual editing only',()=>{
  const rotate=registerModelReview({commands:{register:()=>assert.fail()}},{});
  rotate();
});

function fixture(t){
  const handlers=new Map(), grants=new WeakMap(), stops=[], tokens=new WeakMap();
  const lifetime=new AbortController(), owner='fixture',session={public:{kind:'registered',sub:owner}};
  const frame={dataset:{window:'5',appId:'replicad'}};
  const root={closest:()=>frame,getClientRects:()=>[{}],contains:()=>false};
  const state={path:null,dirty:false},w={id:5,workspace:0,ownerSub:owner};
  let readSignal,revision=0,dimensions=model,nextToken=1;
  const commands={
    bindDocument(fn){readSignal=fn;return ()=>{readSignal=null;};},
    documentToken(){
      const signal=readSignal?.();
      if(!signal||signal.aborted)return null;
      if(!tokens.has(signal))tokens.set(signal,'token'+nextToken++);
      return tokens.get(signal);
    },
    register({id,parameters},handler){
      assert.equal(parameters.additionalProperties,false);
      handlers.set(id,handler);
      return ()=>handlers.delete(id);
    }
  };
  globalThis.document=new EventTarget();
  t.after(()=>{lifetime.abort();stops.forEach(stop=>stop());delete globalThis.document;});
  const host={w,commands,desktop:{current:0,windows:[w]},session:()=>session,signal:lifetime.signal,
    onDispose:fn=>stops.push(fn),authorizeReview:(signal,id)=>grants.get(signal)===id};
  const rotate=registerModelReview(host,{state,root,ready:()=>true,read:()=>dimensions,revision:()=>revision,
    apply(value){dimensions=value;revision++;state.dirty=true;}});
  function approve(id){
    const signal=new AbortController().signal;
    grants.set(signal,id);
    return {signal};
  }
  return {state,host,rotate,approve,handlers,call:(id,args={},options=approve(id))=>handlers.get(id)(args,options)};
}

test('an inspection and its exact revision gate draft edits, with one approval per invocation',async t=>{
  const f=fixture(t),change={revision:0,model:{...model,width:72}};
  assert.deepEqual([...f.handlers.keys()],[inspect,update]);
  await assert.rejects(f.call(inspect,{},{}));
  await assert.rejects(f.call(update,change));
  await assert.rejects(f.call(inspect,{path:'private'}));
  const approved=f.approve(inspect);
  assert.deepEqual(await f.call(inspect,{},approved),{model,dirty:false,revision:0});
  await assert.rejects(f.call(inspect,{},approved));
  await assert.rejects(f.call(update,change,f.approve(inspect)));
  await assert.rejects(f.call(update,{...change,revision:1}));
  assert.deepEqual(await f.call(update,change),{revision:1,model:change.model,dirty:true});
  await assert.rejects(f.call(update,change));
});

test('reopening the original project retires its old approval even with unchanged parameters',async t=>{
  const f=fixture(t),before=f.state.reviewState();
  await f.call(inspect);
  f.rotate();
  f.rotate();
  assert.notEqual(f.state.reviewState().token,before.token);
  await assert.rejects(f.call(update,{revision:0,model}));
  f.host.w.minimized=true;
  assert.equal(f.state.reviewState(),null);
  await assert.rejects(f.call(inspect));
  f.host.w.minimized=false;
  await f.call(inspect);
  document.dispatchEvent(new Event('visibilitychange'));
  await assert.rejects(f.call(update,{revision:0,model}));
});
