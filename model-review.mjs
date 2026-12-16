import {PROJECT, normalizeModel} from './model.mjs';
import {sameProject} from './project-files.mjs';

const inspect = 'inspect-model-v2', update = 'set-parameters-v2';
const dimension = {type:'number',exclusiveMinimum:0,maximum:10000};
const offset = {type:'number',minimum:-10000,maximum:10000};
const fields = {
  format:{type:'string',enum:[PROJECT]}, shape:{type:'string',enum:['box','cylinder']},
  width:dimension, depth:dimension, height:dimension,
  holeDiameter:{type:'number',minimum:0,maximum:10000}, holeX:offset, holeY:offset
};
const record = properties => ({
  type:'object',properties,required:Object.keys(properties),additionalProperties:false
});
const exact = (value, keys) => !!value && typeof value==='object' && !Array.isArray(value) &&
  Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));

export function modelChange(args) {
  if (!exact(args,['revision','model']) || !Number.isSafeInteger(args.revision) ||
      args.revision<0 || !exact(args.model,Object.keys(fields))) throw Error('Invalid model arguments.');
  return normalizeModel(args.model);
}

export function registerModelReview(host, {state, root, ready, revision, read, apply}) {
  const {w, desktop, commands, signal} = host;
  // Older hosts lack the approval handoff. Keep the editor entirely manual.
  if (!commands?.bindDocument || !commands.documentToken || !host.authorizeReview) return ()=>{};
  const session = host.session(), owner = w.ownerSub;
  let lifetime = new AbortController(), inspected = null;
  const consumed = new WeakSet();
  function rotate(){
    inspected = null;
    lifetime.abort();
    lifetime = new AbortController();
  }
  function visible(){
    const frame = root.closest('.window');
    return !signal.aborted && ready() && session===host.session() &&
      session?.public?.kind==='registered' && session.public.sub===owner && w.ownerSub===owner &&
      desktop.windows.includes(w) && desktop.current===w.workspace && !w.minimized && !w.rolled &&
      !document.hidden && frame?.dataset.window===String(w.id) && frame.dataset.appId==='replicad' &&
      !frame.hidden && !frame.inert && root.getClientRects().length>0 &&
      !(root.contains(document.activeElement) && document.activeElement.matches('input,select,textarea')) &&
      (state.path ? w.launchContext?.path===state.path && w.launchContext.owner===owner &&
        w.launchContext.storage==='mirror' : !w.launchContext);
  }
  const unbind = commands.bindDocument(()=>visible()?lifetime.signal:null);
  function reviewState(){
    const token=commands.documentToken();
    return token ? {token,revision:revision(),dirty:state.dirty} : null;
  }
  state.reviewState = reviewState;
  document.addEventListener('visibilitychange',rotate,{signal});
  // The frame is connected after mount returns. A rapid hide/show between
  // chat messages must invalidate the original offer even if visible again.
  let observer;
  queueMicrotask(()=>{
    const frame=root.closest('.window');
    if (!frame || signal.aborted || typeof MutationObserver!=='function') return;
    observer=new MutationObserver(rotate);
    observer.observe(frame,{attributes:true,attributeFilter:['hidden','inert']});
  });
  host.onDispose(()=>{
    observer?.disconnect();
    lifetime.abort();
    unbind();
    if (state.reviewState===reviewState) delete state.reviewState;
  });

  const handler = id => async (args,{signal:approval}={})=>{
    const before=reviewState(), binding=w.launchContext;
    const authorized=()=>approval && !approval.aborted && host.authorizeReview(approval,id)===true &&
      binding===w.launchContext && before && commands.documentToken()===before.token;
    if (!authorized() || consumed.has(approval)) throw Error('Confirm this model action in the desktop.');
    consumed.add(approval);
    const change=id===update;
    if (!change && !exact(args,[])) throw Error('No arguments expected.');
    const next=change?modelChange(args):null;
    if (change && (inspected?.token!==before.token || inspected.revision!==before.revision ||
        args.revision!==before.revision)) throw Error('Inspect this revision first.');
    if (state.path) {
      const unavailable=()=>Error('Check the current project in Files.');
      const context=await host.storage.workspaceMirrorContext().catch(()=>{throw unavailable();});
      if (!context.valid() || !authorized()) throw unavailable();
      const file=await context.files.stat(state.path).catch(()=>{throw unavailable();});
      if (!context.valid() || file.status==='conflict' || !sameProject(context,file,state)) throw unavailable();
    }
    if (!authorized() || revision()!==before.revision || state.dirty!==before.dirty)
      throw Error('The model changed. Inspect it again.');
    if (change) {
      inspected=null;
      apply(next);
    }
    const model=read(), after=reviewState();
    if (!authorized() || after?.revision!==before.revision+Number(change) ||
        after.dirty!==(change||before.dirty)) throw Error('The model changed.');
    if (!change) inspected=after;
    return {model,revision:after.revision,dirty:after.dirty};
  };
  host.onDispose(commands.register({
    id:inspect,description:'Ask to share the visible box or cylinder parameters in millimetres, revision and edit status.',
    parameters:record({})
  },handler(inspect)));
  host.onDispose(commands.register({
    id:update,description:'After inspection and approval, change the visible model parameters in millimetres. No save, preview or export.',
    parameters:record({revision:{type:'integer',minimum:0},model:record(fields)})
  },handler(update)));
  return rotate;
}
