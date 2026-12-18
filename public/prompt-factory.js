import { MAX_PROMPT_LENGTH, analysisPrompt } from './prompt-format.mjs';
import { ANALYSIS_SECTIONS, FACTORY_DEFAULTS, analysisSettings } from './factory-options.mjs';
import { activeTask } from './tasks.mjs';
import { formatBytes } from './pricing.mjs';
import { finishReferenceUpload } from './media-options.mjs';

export function createPromptFactory({request,esc,icon,toast,rerender,prepareImage,sourceData,getModels,getSelectedModel,getTasks,onTask,onHandoff,document=globalThis.document,navigator=globalThis.navigator}){
  const fresh=()=>({loaded:false,loading:false,preparing:false,submitting:false,cancelling:false,opening:false,error:'',config:{...FACTORY_DEFAULTS},source:null,task:null,analysis:null,prompt:'',drafts:new Map(),goal:'',constraints:'',targetModel:'',useReference:false,history:[]});
  let state=fresh(),epoch=0,selection=0;
  const changed=()=>rerender();
  const isBusy=()=>state.preparing||state.submitting||(state.opening&&!!state.source)||Boolean(state.task&&activeTask(state.task));
  function model(){const models=getModels();return models.find(model=>model.id===state.targetModel)||models.find(model=>model.id===getSelectedModel())||models[0];}
  function settings(){return state.analysis?analysisSettings(state.source,state.analysis.recommendations,model()):null;}
  function promptFor(record){return state.drafts.get(record.id)??analysisPrompt(record.analysis);}
  function edited(){return state.prompt!==analysisPrompt(state.analysis);}
  function discardSource(){if(state.source?.ownedURL)URL.revokeObjectURL(state.source.image);}
  function historyHTML(){return state.history.length?`<section class="factory-history"><div class="section-heading"><h2>最近反推</h2><button class="text-btn" data-action="factory-refresh">${icon('refresh')}刷新</button></div><div class="factory-history-list">${state.history.slice(0,8).map(task=>`<button data-action="factory-open" data-id="${task.id}" aria-pressed="${state.task?.id===task.id}" ${state.submitting||state.preparing?'disabled':''}><img src="${state.task?.id===task.id&&state.source?.ownedURL?esc(state.source.image):'/api/prompt-factory/assets/'+task.id}" alt="" loading="lazy"><span>${esc(task.prompt||'图片反推')}</span><small>${activeTask(task)?'分析中':task.state==='failed'?'未完成':'已完成'}</small></button>`).join('')}</div></section>`:'';}
  function resultHTML(){
    if(state.opening)return '<section class="factory-result factory-empty" role="status"><div class="spinner"></div><h2>正在读取反推结果</h2></section>';
    if(state.task&&activeTask(state.task))return `<section class="factory-result factory-empty" role="status"><div class="spinner"></div><h2>正在读懂这张画面</h2><p>分析主体、风格、构图、场景与光照，整理成可复用的提示词。</p><div class="factory-result-actions"><button class="btn" data-action="tasks">${icon('clock')}查看任务中心</button>${state.task.canCancel?`<button class="btn" data-action="factory-cancel" ${state.cancelling?'disabled':''}>${state.cancelling?'正在停止…':'停止反推'}</button>`:''}</div></section>`;
    if(!state.analysis)return `<section class="factory-result factory-empty"><div class="factory-empty-mark">${icon('edit')}</div><h2>${state.task?.state==='failed'?'这次反推未完成':'把喜欢的画面，变成自己的提示词'}</h2><p>${state.task?.state==='failed'?esc(state.task.error):'上传一张原图。你会获得一份画面分析、一份分章节提示词，以及对应的生图参数建议。'}</p>${state.task?.state==='failed'?'<button class="btn" data-action="factory-analyze">重新分析</button>':`<ol class="factory-outline">${ANALYSIS_SECTIONS.map(([,label])=>`<li>${esc(label)}</li>`).join('')}</ol>`}</section>`;
    const plan=settings(),analysis=state.analysis;
    // textarea 会忽略标签后的首个换行，预加一个换行以保留提示词原文。
    return `<section class="factory-result"><div class="factory-result-heading"><div><span class="factory-kicker">反推结果</span><h2>${esc(analysis.title)}</h2></div><div class="factory-heading-actions"><button class="btn" data-action="factory-copy">${icon('copy')}复制</button><button class="btn primary" data-action="factory-use" ${!plan?'disabled':''}>带入提示词 ${icon('arrow')}</button></div></div><div class="factory-prompt-label"><label for="factory-prompt">完整提示词 · 分章节，可编辑</label><span data-factory-count>${state.prompt.length} / ${MAX_PROMPT_LENGTH}</span></div><textarea id="factory-prompt" data-factory-field="prompt" maxlength="${MAX_PROMPT_LENGTH}" rows="18" aria-describedby="factory-draft-note">\n${esc(state.prompt)}</textarea><div class="factory-draft-actions"><span id="factory-draft-status" role="status">${edited()?'当前为编辑稿':'当前为原始结果'}</span><button class="text-btn" data-action="factory-restore" ${edited()?'':'disabled'}>恢复原始结果</button></div><p id="factory-draft-note" class="factory-result-note">编辑稿仅在当前页面暂存，不会同步到云端；刷新、关闭页面或退出登录后清除。「恢复原始结果」仅清除本条编辑。</p><p class="factory-result-note">根据画面反推，不能保证还原原始提示词；镜头参数为视觉推测。</p>
      <section class="factory-generation-settings"><div class="factory-settings-heading"><h3>生图参数建议</h3><span>带入后仍可调整</span></div><label for="factory-target-model">生成图片的模型</label><select class="select-control" id="factory-target-model" data-factory-field="targetModel" ${getModels().length?'':'disabled'}>${getModels().map(item=>`<option value="${esc(item.id)}" ${item.id===model()?.id?'selected':''}>${esc(item.id)}</option>`).join('')||'<option>暂无可用图像模型</option>'}</select>${plan?`<dl class="factory-settings-list"><div><dt>画面尺寸</dt><dd>${esc(plan.size.replace('x',' × '))}</dd></div><div><dt>生成质量</dt><dd>${({low:'快速',medium:'标准',high:'精细',xhigh:'极精细',max:'最高'})[plan.quality]}</dd></div><div><dt>生图思考强度</dt><dd>${({low:'低',medium:'中',high:'高'})[plan.complexity]||'模型默认'}</dd></div><div><dt>生成数量</dt><dd>1 张静态图片</dd></div></dl>${plan.note?`<p class="factory-result-note">${esc(plan.note)}</p>`:''}`:'<p class="error-inline">请先配置可用的图像模型。</p>'}<label class="factory-reference-choice"><input type="checkbox" data-factory-field="useReference" ${state.useReference?'checked':''}>同时把原图用作参考图</label><div class="factory-result-actions"><button class="btn primary" data-action="factory-use" ${!plan?'disabled':''}>带入提示词 ${icon('arrow')}</button></div><p class="factory-result-note">带入后可继续编辑，点击工作台的生成按钮才会开始生图。</p></section>
      </section>`;
  }
  function html(){const busy=isBusy();return `<div class="factory-layout"><aside class="factory-source-column"><section class="factory-source-panel"><div class="factory-panel-heading"><h2>原图</h2>${state.source?`<button class="text-btn" data-action="factory-upload" ${busy?'disabled':''}>更换图片</button>`:''}</div>${state.source?`<div class="factory-source-image"><img src="${esc(state.source.image)}" alt="${esc(state.source.name)}"></div><div class="factory-source-meta"><strong title="${esc(state.source.name)}">${esc(state.source.name)}</strong><span>${state.source.width} × ${state.source.height} · ${formatBytes(state.source.fileBytes)}</span></div>`:`<button class="factory-upload-zone" data-action="factory-upload" ${state.preparing?'disabled':''}>${icon('upload')}<strong>${state.preparing?'正在读取原图…':'上传一张原图'}</strong><span>也可以拖入或粘贴图片</span></button>`}<p class="factory-upload-hint">PNG、JPEG、WebP · 最大 8 MB · 大图自动压缩</p><div class="form-field"><label for="factory-goal">这张图要用在哪里？<span>可选</span></label><input id="factory-goal" data-factory-field="goal" value="${esc(state.goal)}" maxlength="500" placeholder="例如：产品海报、文章封面" ${busy?'disabled':''}></div><div class="form-field"><label for="factory-constraints">必须保留或避免的内容<span>可选</span></label><textarea id="factory-constraints" data-factory-field="constraints" maxlength="800" rows="3" placeholder="例如：保留配色与构图，不添加文字" ${busy?'disabled':''}>${esc(state.constraints)}</textarea></div><div class="factory-analysis-model">${icon('sliders')}<span>${esc(state.config.model)}<small>反推思考强度 · ${esc(state.config.effort)}</small></span></div><button class="btn primary wide" data-action="factory-analyze" ${!state.source||busy||getTasks().analysisActiveCount>=1?'disabled':''}>${icon('create')}${state.preparing?'正在读取…':state.submitting?'正在提交…':state.task&&activeTask(state.task)?'正在分析…':'反推提示词'}</button><p class="error-inline" role="alert">${esc(state.error)}</p><p class="factory-upload-hint" data-factory-progress role="status">${state.submitting?esc(state.progress):'反推时自动保存原图，结果会在任务中心同步。'}</p></section>${historyHTML()}</aside>${resultHTML()}</div>`;}
  async function refresh(autoOpen=false){
    if(state.loading)return;const token=epoch,version=selection;state.loading=true;state.error='';
    try{const data=await request('prompt-factory');if(token!==epoch)return;state.config=data.config;state.history=data.tasks;state.loaded=true;
      // 首次加载与选图可能交叠，只在用户没有开始选图时自动打开最近一条。
      if(autoOpen&&version===selection&&!state.preparing&&!state.source&&!state.task&&data.tasks[0])await open(data.tasks[0].id);
    }
    catch(error){if(token===epoch)state.error=error.message;}
    finally{if(token===epoch){state.loading=false;changed();}}
  }
  async function open(id){const token=epoch,version=++selection;state.opening=true;state.error='';changed();try{const record=await request('prompt-factory/'+id);if(token!==epoch||version!==selection)return;if(state.task?.id!==id||!state.source?.ownedURL){discardSource();state.source=record.source;}state.task=record;state.analysis=record.analysis;state.prompt=promptFor(record);state.goal=record.notes?.goal||'';state.constraints=record.notes?.constraints||'';state.useReference=false;}catch(error){if(token===epoch&&version===selection)state.error=error.message;}finally{if(token===epoch&&version===selection){state.opening=false;changed();}}}
  async function files(files){if(isBusy()||!files.length)return;if(files.length!==1){toast('提示词工厂每次分析一张原图。');return;}const token=epoch,version=++selection;state.opening=false;state.preparing=true;state.error='';changed();try{const source=await prepareImage(files[0]);if(token!==epoch||version!==selection){if(source.ownedURL)URL.revokeObjectURL(source.image);return;}discardSource();state.source=source;state.task=null;state.analysis=null;state.prompt='';}catch(error){if(token===epoch)state.error=error.message;}finally{if(token===epoch){state.preparing=false;changed();}}}
  async function analyze(){
    if(isBusy()||!state.source)return;
    const token=epoch,requestId=crypto.randomUUID(),source=state.source,start=Date.now();
    const isCurrent=()=>token===epoch;
    const meta={requestId,width:source.width,height:source.height,name:source.name,goal:state.goal,constraints:state.constraints};
    const post=fields=>request('prompt-factory',{method:'POST',body:JSON.stringify({...meta,...fields}),signal:AbortSignal.timeout(180_000)});
    let phase='正在准备原图';
    function report(value=phase){
      if(!isCurrent())return;
      phase=value;
      const seconds=Math.floor((Date.now()-start)/1000);
      state.progress=phase+(seconds?' · 已用 '+seconds+' 秒':'')+'…';
      const node=document.querySelector('[data-factory-progress]');
      if(node)node.textContent=state.progress;
    }
    state.submitting=true;state.error='';report();changed();
    const timer=setInterval(report,1000);
    try{
      const image=source.dataURL||await sourceData(source.image);
      if(!isCurrent())return;
      report('正在提交原图');
      let result=await post({image,preferDirect:true});
      if(!isCurrent())return;
      if(result.upload){
        report('正在直传原图');
        const file=await (await fetch(source.ownedURL?source.image:image)).blob();
        result=await finishReferenceUpload(result,{file,image,post,isCurrent,report});
        if(!isCurrent())return;
      }
      state.task=result.task;state.config={model:result.task.model,effort:result.task.effort||state.config.effort};state.analysis=null;state.prompt='';
      state.history=[result.task,...state.history.filter(task=>task.id!==result.task.id)];
      onTask(result.task);toast('反推任务已提交，可以在任务中心查看进度。');
    }catch(error){
      if(!isCurrent())return;
      report('正在核对反推任务');
      await refresh();
      if(!isCurrent())return;
      const recovered=state.history.find(task=>task.id===requestId);
      if(recovered){state.task=recovered;onTask(recovered);if(!activeTask(recovered))await open(requestId);}
      else state.error=error.message;
    }finally{
      clearInterval(timer);
      if(isCurrent()){state.submitting=false;changed();}
    }
  }
  async function finished(tasks){const related=tasks.filter(task=>task.kind==='analysis');if(!related.length)return;for(const task of related){state.history=[task,...state.history.filter(row=>row.id!==task.id)];}const current=related.find(task=>task.id===state.task?.id);if(current)await open(current.id);else changed();}
  async function action(name,button){
    if(name==='factory-upload')document.getElementById('factory-upload')?.click();
    if(name==='factory-analyze')await analyze();
    if(name==='factory-open')await open(button.dataset.id);
    if(name==='factory-refresh')await refresh();
    if(name==='factory-cancel'&&state.task?.canCancel&&!state.cancelling){const token=epoch;state.cancelling=true;changed();try{const record=await request('prompt-factory/'+state.task.id+'/cancel',{method:'POST',body:'{}'});if(token!==epoch)return;state.task=record;state.analysis=record.analysis;state.prompt=promptFor(record);onTask(record);toast(record.state==='done'?'反推已完成，结果已保存。':activeTask(record)?record.notice||'正在停止反推…':'已停止反推。');}catch(error){if(token===epoch)toast(error.message);}finally{if(token===epoch){state.cancelling=false;changed();}}}
    if(name==='factory-restore'&&state.analysis&&state.task){state.drafts.delete(state.task.id);state.prompt=analysisPrompt(state.analysis);changed();document.getElementById('factory-prompt')?.focus();toast('已恢复原始结果，仅清除本条编辑。');}
    if(name==='factory-copy'){try{await navigator.clipboard.writeText(state.prompt);toast('提示词已复制');}catch{document.getElementById('factory-prompt')?.select();toast('请选中提示词后复制。');}}
    if(name==='factory-use'){const plan=settings();if(!plan||!state.prompt.trim()||state.prompt.length>MAX_PROMPT_LENGTH){toast(`请填写 1–${MAX_PROMPT_LENGTH} 字的提示词。`);return;}await onHandoff({prompt:state.prompt,settings:plan,source:state.source,useReference:state.useReference});}
  }
  function input(el){
    const key=el.dataset.factoryField;if(!key)return;
    if(key==='useReference')state.useReference=el.checked;else state[key]=el.value;
    if(key==='prompt'){
      const dirty=edited();
      if(state.task&&state.analysis){if(dirty)state.drafts.set(state.task.id,state.prompt);else state.drafts.delete(state.task.id);}
      const status=document.getElementById('factory-draft-status');if(status)status.textContent=dirty?'当前为编辑稿':'当前为原始结果';
      const restore=document.querySelector('[data-action=factory-restore]');if(restore)restore.disabled=!dirty;
      const count=document.querySelector('[data-factory-count]');if(count)count.textContent=state.prompt.length+' / '+MAX_PROMPT_LENGTH;
    }
    if(key==='targetModel')changed();
  }
  function observe(tasks){const task=tasks.find(task=>task.id===state.task?.id);if(task&&state.task&&activeTask(state.task)&&!activeTask(task)&&!state.opening&&!state.submitting&&!state.error)open(task.id);else if(task&&state.task&&activeTask(task)&&['state','notice','canCancel'].some(key=>state.task[key]!==task[key])){Object.assign(state.task,{state:task.state,notice:task.notice,canCancel:task.canCancel});changed();}document.querySelectorAll('[data-action=factory-analyze]').forEach(button=>button.disabled=!state.source||isBusy()||getTasks().analysisActiveCount>=1);document.querySelectorAll('[data-action=factory-use]').forEach(button=>button.disabled=!settings());}
  return {html,action,input,files,open,finished,refresh,observe,ensureLoaded:()=>{if(!state.loaded&&!state.loading&&!state.error)refresh(true);},reset:()=>{epoch++;selection++;discardSource();state=fresh();}};
}
