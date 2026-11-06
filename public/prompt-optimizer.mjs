import { MAX_PROMPT_LENGTH } from './prompt-format.mjs';
import { MAX_OPTIMIZER_REQUIREMENTS, validCandidate } from './optimizer-options.mjs';

export function createPromptOptimizer({request,esc,icon,toast,openDialog,closeDialog,getPrompt,getVersion,getContext,setPrompt,onChange,document:doc=globalThis.document}) {
  let draft=null,controller=null,epoch=0,opened=false,undo=null;
  const el=id=>doc.getElementById(id);
  const stale=()=>draft&&draft.resultRevision!==draft.revision;
  const sourceChanged=()=>draft&&(draft.version!==getVersion()||draft.original!==getPrompt()||JSON.stringify(draft.context)!==JSON.stringify(getContext()));
  function sync() {
    if(!opened||!el('opt-start'))return;
    const loading=Boolean(controller),has=draft.hasResult;
    el('opt-empty').hidden=has||loading;el('opt-result').hidden=!has;el('opt-loading').hidden=!loading;el('opt-cancel').hidden=!loading;
    el('opt-intent').disabled=loading;el('opt-candidate').disabled=loading;el('opt-start').disabled=loading||sourceChanged();
    el('opt-start').classList.toggle('primary',!has);el('opt-start-label').textContent=loading?'正在优化…':has?'重新优化':'开始优化';
    el('opt-apply').disabled=loading||!has||stale()||sourceChanged()||!validCandidate(draft.candidate);
    el('opt-status').textContent=loading?'正在优化':has&&stale()?'需要重新优化':has?'已完成 · 可编辑':'等待优化';
    el('opt-stale').hidden=!has||!stale();el('opt-count').textContent=draft.candidate.length.toLocaleString()+' / 32,000';
    el('opt-error').textContent=sourceChanged()?'原提示词或创作模式已更新，请关闭后基于新原文重新优化。':draft.error;
    el('opt-result').setAttribute('aria-busy',String(loading));
    doc.querySelectorAll('[data-opt-direction]').forEach(button=>button.disabled=loading);
  }
  function open() {
    if(!validCandidate(getPrompt())){toast('请先输入 1 到 32,000 字的描述。');return;}
    if(opened)return;
    if(!draft||sourceChanged())draft={original:getPrompt(),version:getVersion(),context:getContext(),requirements:'',candidate:'',changes:[],hasResult:false,revision:0,resultRevision:-1,error:''};
    opened=true;
    openDialog(`${icon('create')} AI 优化提示词`, `<p class="opt-subtitle">保留原意，根据你的补充要求，让画面描述更准确。</p><div class="opt-body"><section class="opt-input"><div class="opt-heading"><label for="opt-original">原提示词</label><span>原文保留</span></div><div class="opt-original" id="opt-original" tabindex="0" role="region" aria-label="完整原提示词"></div><div class="opt-heading"><label for="opt-intent">想怎么调整？</label><span>可选</span></div><textarea class="select-control" id="opt-intent" maxlength="${MAX_OPTIMIZER_REQUIREMENTS}" aria-describedby="opt-intent-hint" placeholder="例如：改成日落，增强真实材质，不要人物"></textarea><p class="hint" id="opt-intent-hint">不填也可以，AI 会在保留原意的基础上完善细节。最多 ${MAX_OPTIMIZER_REQUIREMENTS} 字。</p><div class="opt-directions">${['增强真实感','优化光影','精简描述'].map(text=>`<button class="text-btn" data-opt-direction="${text}">${text}</button>`).join('')}</div><button class="btn primary opt-start" id="opt-start" data-action="opt-start">${icon('create')}<span id="opt-start-label">开始优化</span></button><button class="text-btn opt-cancel" id="opt-cancel" data-action="opt-cancel" hidden>取消本次优化</button></section><section class="opt-output"><div class="opt-heading"><h3>优化结果</h3><span id="opt-status" role="status"></span></div><p class="opt-warning" id="opt-stale" hidden>补充要求已变更，请重新优化后再应用。</p><p class="error-inline" id="opt-error" role="alert"></p><div class="opt-empty" id="opt-empty"><div>${icon('create')}<h3>让描述更贴近你的想象</h3><p>点击「开始优化」后，在这里预览结果。<br>应用之前，原提示词不会改变。</p></div></div><div class="opt-loading" id="opt-loading" role="status" hidden><div class="opt-skeleton"></div><div class="opt-skeleton"></div><p>正在理解原提示词与补充要求…<br>你的原文会一直保留。</p></div><div class="opt-result" id="opt-result" hidden><label for="opt-candidate" class="small muted">可直接编辑，再应用到工作台</label><textarea id="opt-candidate" maxlength="${MAX_PROMPT_LENGTH}"></textarea><div class="opt-count"><span>候选结果 · 尚未应用</span><span id="opt-count"></span></div><div class="opt-changes"><p>本次调整</p><ul id="opt-change-list"></ul></div></div></section></div><footer class="opt-foot"><span>只更新提示词，参考图与生成参数保持不变</span><div class="dialog-actions"><button class="btn" data-action="close-modal">保留原文</button><button class="btn primary" id="opt-apply" data-action="opt-apply" disabled>${icon('check')}应用到提示词</button></div></footer>`, 'opt-dialog');
    el('opt-original').textContent=draft.original;el('opt-intent').value=draft.requirements;el('opt-candidate').value=draft.candidate;renderChanges();sync();el('opt-intent').focus();
  }
  function renderChanges(){el('opt-change-list').replaceChildren(...draft.changes.map(text=>{const li=doc.createElement('li');li.textContent=text;return li;}));}
  function cancel() { epoch++;controller?.abort();controller=null;if(opened)sync(); }
  function closed() { if(!opened)return;opened=false;cancel();queueMicrotask(()=>doc.querySelector('[data-action=opt-open]')?.focus()); }
  async function start() {
    if(!opened||controller||sourceChanged())return;
    const token=++epoch,revision=draft.revision;
    controller=new AbortController();draft.error='';sync();
    try {
      const value=await request('prompt-optimizer',{method:'POST',body:JSON.stringify({prompt:draft.original,requirements:draft.requirements,...draft.context}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(250000)])});
      if(token!==epoch||!opened)return;
      if(!validCandidate(value.candidate)||!Array.isArray(value.changes)||!value.changes.length||value.changes.some(text=>typeof text!=='string'))throw new Error('优化结果为空、过长或格式异常，请重试。');
      draft.candidate=value.candidate;draft.changes=value.changes;draft.hasResult=true;draft.resultRevision=revision;
      el('opt-candidate').value=draft.candidate;renderChanges();
      controller=null;sync();el('opt-candidate').focus();
    } catch(error) { if(token===epoch&&opened)draft.error=error.message; }
    finally { if(token===epoch&&opened){controller=null;sync();} }
  }
  function input(target) {
    if(!opened||controller)return;
    if(target.id==='opt-intent'){draft.requirements=target.value;draft.revision++;}
    if(target.id==='opt-candidate')draft.candidate=target.value;
    sync();
  }
  function direction(value) {if(!opened||controller)return;const next=(draft.requirements?draft.requirements+'\n':'')+value;if(next.length>MAX_OPTIMIZER_REQUIREMENTS){toast('补充要求已达字数上限。');return;}el('opt-intent').value=next;input(el('opt-intent'));}
  function apply() {
    if(!opened||controller||!draft.hasResult||stale()||!validCandidate(draft.candidate))return;
    if(sourceChanged()){sync();return;}
    const original=getPrompt();setPrompt(draft.candidate);undo={original,applied:getPrompt(),version:getVersion()};onChange();closeDialog();toast('已应用优化结果，可在提示词下方撤销。');
  }
  function canUndo(){return undo&&undo.version===getVersion()&&undo.applied===getPrompt();}
  function undoApply(){if(!canUndo()){undo=null;onChange();return;}const original=undo.original;setPrompt(original);undo=null;onChange();toast('已恢复原提示词。');}
  return {open,start,input,direction,apply,closed,cancel:()=>{cancel();toast('已取消本次优化，原文与已有候选已保留。');},undo:undoApply,invalidateUndo:()=>{undo=null;},undoHTML:()=>canUndo()?'<span>已应用优化结果</span><button class="text-btn" data-action="opt-undo">撤销本次应用</button>':'',reset:()=>{closed();draft=null;undo=null;}};
}
