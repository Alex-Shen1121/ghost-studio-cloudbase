import { createDraftStorage, restoreDraft } from './workspace-draft.mjs';
import { imageFailureHTML, updateImageFeedback, retryImage } from './image-feedback.mjs';
import { MAX_PROMPT_LENGTH } from './prompt-format.mjs';
import { createTaskCenter, activeTask, taskLabel } from './tasks.mjs';
import { changelogHTML } from './changelog.mjs';
import { MAX_REFERENCE_IMAGES, MAX_REFERENCE_PAYLOAD, GIF_DEFAULTS, gifError, supportsGif, mediaExtension, animationSummary, referenceFilesError, prepareReferences } from './media-options.mjs';
import { compareWorks, workSelection, stepWork } from './work-selection.mjs';
import { createCommunity } from './community.js';
import { formatBytes } from './pricing.mjs';
import { enhanceSelects, closeSelectMenu } from './select-menu.mjs';
import { commonRatios, ratioProfiles, sizePresets, sizeError, dimensions, ratioOf, isExperimental, countError, MAX_IMAGE_COUNT } from './image-options.mjs';
import { dimensionLimits, fitDimensions } from './image-dimensions.mjs';
/* Ghost Studio 图片工作台：账号与邀请码校验、图像 API 与作品存储均由服务端处理。 */
const icons = {
  create:'<path d="M12 3v5m0 8v5M3 12h5m8 0h5M5.5 5.5 9 9m6 6 3.5 3.5m0-13L15 9m-6 6-3.5 3.5"/>',
  image:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  edit:'<path d="m15 4 5 5M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15Z"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  layers:'<path d="m12 3 10 6-10 6L2 9Zm-10 12 10 6 10-6M2 15l10 6 10-6"/>',
  invite:'<path d="M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4Z"/><path d="M15 6v3m0 6v3m0-7v2"/>',
  settings:'<path d="M12 8v8m-4-4h8"/><path d="m9 3-1 3-3 1-2 5 2 5 3 1 1 3h6l1-3 3-1 2-5-2-5-3-1-1-3Z"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4m0 3h.01"/>',
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  arrow:'<path d="M5 12h14m-5-5 5 5-5 5"/>',
  down:'<path d="m7 10 5 5 5-5"/>',
  chevron:'<path d="m9 5 7 7-7 7"/>',
  'chevron-left':'<path d="m15 5-7 7 7 7"/>',
  'chevron-right':'<path d="m9 5 7 7-7 7"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  heart:'<path d="M20.5 4.5a5 5 0 0 0-7 0L12 6l-1.5-1.5a5 5 0 0 0-7 7L12 20l8.5-8.5a5 5 0 0 0 0-7Z"/>',
  refresh:'<path d="M20 10a8 8 0 0 0-14-5L3 8m0-5v5h5m-4 6a8 8 0 0 0 14 5l3-3m0 5v-5h-5"/>',
  upload:'<path d="M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6"/>',
  expand:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5"/>',
  close:'<path d="m6 6 12 12M6 18 18 6"/>',
  sliders:'<path d="M4 7h6m4 0h6M4 17h10m4 0h2"/><circle cx="12" cy="7" r="2"/><circle cx="16" cy="17" r="2"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 8V3H3v12h5"/>',
  brush:'<path d="m13 14 7-9a2 2 0 0 0-3-3l-8 8m-1 2c-4 0-2 6-6 7 7 3 11-4 6-7Z"/>',
  trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  user:'<circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
  tasks:'<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8 12 3 3 5-6"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'
};
const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.image}</svg>`;
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// 保留偏好键前缀，按已验证的账户 ID 隔离。
const STORAGE = 'yingjian-live-v1';
const qualityLabels={low:'快速',medium:'标准',high:'精细',xhigh:'极精细',max:'最高'};
let apiSettings={authenticated:false,role:null,enabled:false,models:[],loading:true,error:''};
let selectedModel='', authMode='login', complexity='high';
const architecturePrompt = '一座面朝大海的粉色拱门建筑，午后阳光，橄榄树的影子落在石灰岩地面上。极简构图，真实建筑摄影，安静而梦幻。';
const stillLifePrompt = '钴蓝色透明玻璃花瓶，插着两枝橙红色马蹄莲，旁边一颗柠檬。浅杏粉背景，阳光与玻璃折射，高级静物摄影。';
const samples = [
  {id:'architecture',title:'海风经过的地方',prompt:architecturePrompt,image:'assets/architecture.jpg',ratio:'3:2',quality:'精细',style:'摄影',created:'2026-11-05 14:32',favorite:false,sample:true},
  {id:'still-life',title:'一束午后的光',prompt:stillLifePrompt,image:'assets/still-life.jpg',ratio:'4:5',quality:'精细',style:'摄影',created:'2026-11-05 14:18',favorite:true,sample:true}
];
const initial = {works:[],defaultQuality:'快速',selectedModel:''};
let state=structuredClone(initial);
let route='create', prompt=architecturePrompt, ratio='3:2', quality=state.defaultQuality, count=1;
let promptRevision=0;
const featureStyles={workspace:['design.css','studio-modes.css','optimizer.css'],factory:['factory.css'],accounts:['account-history.css'],adminFactory:['factory.css'],adminOptimizer:['optimizer.css']};
const featureImports={
  agent:()=>globalThis.createAgentStudio?Promise.resolve({createAgentStudio:globalThis.createAgentStudio}):import('./agent-studio.mjs'),
  admin:()=>globalThis.createInviteAdmin?Promise.resolve({createInviteAdmin:globalThis.createInviteAdmin}):import('./admin.js'),
  factory:()=>globalThis.createPromptFactory?Promise.resolve({createPromptFactory:globalThis.createPromptFactory}):import('./prompt-factory.js'),
  optimizer:()=>globalThis.createPromptOptimizer?Promise.resolve({createPromptOptimizer:globalThis.createPromptOptimizer}):import('./prompt-optimizer.mjs'),
  bulk:()=>globalThis.processSelected&&globalThis.downloadArchive?Promise.resolve({processSelected:globalThis.processSelected,downloadArchive:globalThis.downloadArchive}):import('./bulk-actions.mjs'),
};
const featurePromises=new Map();
const lazyStyles=new Set();
function ensureStyles(names){
  for(const name of names){
    if(lazyStyles.has(name))continue;
    const link=document.createElement('link');link.rel='stylesheet';link.href=name;link.dataset.featureStyle=name;
    document.head.append(link);lazyStyles.add(name);
  }
}
function loadFeature(name){
  if(!featurePromises.has(name))featurePromises.set(name,featureImports[name]());
  return featurePromises.get(name);
}
const optimizerStub={invalidateUndo(){},undoHTML(){return '';},closed(){},reset(){}};
let agentStudio=null, inviteAdmin=null, factory=null, optimizer=optimizerStub;
function setPrompt(value){invalidateHandoff();prompt=value;promptRevision++;optimizer.invalidateUndo();scheduleDraftSave();}
function syncPrompt(){const input=document.getElementById('prompt');if(input)input.value=prompt;const button=document.querySelector('[data-action=opt-open]');if(button){button.disabled=!prompt.trim();button.title=prompt.trim()?'优化已有提示词':'请先输入描述';}const hint=document.getElementById('opt-prompt-hint');if(hint)hint.hidden=Boolean(prompt.trim());const undo=document.getElementById('opt-undo');if(undo)undo.innerHTML=optimizer.undoHTML();}
let resolution='standard',lastRatio='3:2',customWidth=1536,customHeight=1024;
let dimensionLock=true,lockedAspect=null,dimensionNote='',dimensionFromReference=false,dimensionRevision=0,dimensionLoading=false;
let previewObserver=null,previewFrame=0;
let references=[],referenceRevision=0,referenceLoading=false;
let outputFormat='jpeg',frameCount=GIF_DEFAULTS.frameCount,frameDurationMs=GIF_DEFAULTS.frameDurationMs;
let selectedId='architecture', filter='all', query='', busy=false, drawing=false, brushSize=36;
let editMask=null;
let bootState='checking', authEpoch=0, previewSource=false, editorPane='prompt', latestSubmission=null;
let workspaceRoute='create',handoffUndo=null,pendingHandoff=null;
let selectionMode=false, selectedWorks=new Set(), bulkBusy=false, worksRevision=0;
let draftMode='create',draftOwner=null,pendingDraft=null,draftBaseline='',draftSaveQueued=false,draftNotice='',missingReferences=0;
const draftStorage=createDraftStorage(()=>localStorage,message=>{draftNotice=message;updateDraftNotice();});
function draftValues(){return {prompt,selectedModel,mode:['create','edit'].includes(route)?route:draftMode,ratio,lastRatio,resolution,customWidth,customHeight,dimensionLock,quality,complexity,count,outputFormat,frameCount,frameDurationMs,referenceCount:references.length||missingReferences};}
function saveDraft(){
  if(!draftOwner||draftOwner!==apiSettings.user?.id||!apiSettings.authenticated||pendingDraft)return;
  const values=draftValues(),serialized=JSON.stringify(values);draftMode=values.mode;
  if(serialized===draftBaseline)return;
  draftBaseline=serialized;draftStorage.write(draftOwner,values);
}
function scheduleDraftSave(){if(draftSaveQueued)return;draftSaveQueued=true;queueMicrotask(()=>{draftSaveQueued=false;saveDraft();});}
function draftNoticeHTML(){return `${pendingDraft?'<strong>找到本账户的本地草稿</strong><span>恢复或放弃后继续创作。参考图和涂选需重新选择。</span><div class="draft-actions"><button class="btn primary" data-action="restore-draft">恢复草稿</button><button class="btn" data-action="discard-draft">放弃草稿</button></div>':''}${draftNotice?`<p>${esc(draftNotice)}</p>`:''}${missingReferences?`<p>草稿原有 ${missingReferences} 张参考图，文件与涂选未恢复，请重新选择参考图。<button class="text-btn" data-action="forget-references">不再使用参考图</button></p>`:''}`;}
function updateDraftNotice(){const status=document.getElementById('draft-status');if(status)status.hidden=Boolean(draftNotice);const node=document.getElementById('draft-notice');if(node){node.innerHTML=draftNoticeHTML();node.hidden=!node.innerHTML;}}
function forgetDraft(){invalidateHandoff();pendingDraft=null;missingReferences=0;draftNotice='';draftStorage.remove(draftOwner);draftBaseline=JSON.stringify(draftValues());}
function recoverDraft(){
  if(!pendingDraft)return;
  const {values,notices}=restoreDraft(pendingDraft,apiSettings.models,apiSettings.defaultModel,qualityLabels);
  pendingDraft=null;clearReferences();setPrompt(values.prompt);
  ({ratio,lastRatio,resolution,quality,complexity,count,outputFormat,frameCount,frameDurationMs}=values);
  setDimensionValues({width:values.customWidth,height:values.customHeight},values.dimensionLock);
  selectedModel=values.selectedModel;missingReferences=values.referenceCount;draftNotice=notices.join(' ');
  route=values.mode;history.replaceState(null,'','#'+route);window.dispatchEvent(new Event('studio:navigate'));
  selectedId=null;latestSubmission=null;persist();draftBaseline='';saveDraft();renderWorkspace();
}
function prepareAccountDraft(){
  if(draftOwner===apiSettings.user?.id)return;
  draftOwner=apiSettings.user?.id||null;pendingDraft=null;draftNotice='';missingReferences=0;
  let saved;try{saved=JSON.parse(localStorage.getItem(STORAGE+':'+draftOwner));}catch{}
  state.defaultQuality=saved?.defaultQuality||'快速';quality=state.defaultQuality;
  // 旧版首次打开也会保存当时的默认型号。跟随默认值更新，用户另选的型号仍按账户保留。
  const previousDefault=saved?.defaultModel||'gpt-image-2.5-flare';
  const preferred=saved?.selectedModel!==previousDefault&&apiSettings.models.some(m=>m.id===saved?.selectedModel);
  setModel(preferred?saved.selectedModel:apiSettings.defaultModel||apiSettings.models[0]?.id);
  pendingDraft=draftStorage.read(draftOwner);draftBaseline=JSON.stringify(draftValues());
}

const taskCenter=createTaskCenter({request:apiRequest,onChange:updateTaskUI,onFinished:finishTasks});
const app=document.getElementById('app'), modal=document.getElementById('modal');
async function getAgentStudio(){
  if(agentStudio)return agentStudio;
  const {createAgentStudio}=await loadFeature('agent');
  agentStudio=createAgentStudio({
    request:apiRequest, toast, esc, taskCenter, openTasks, getConfig:()=>apiSettings,
    normalMode:()=>{location.hash=workspaceRoute;},
    prepareImage:prepareAgentImage,
  });
  return agentStudio;
}
async function getInviteAdmin(){
  if(inviteAdmin)return inviteAdmin;
  const {createInviteAdmin}=await loadFeature('admin');
  inviteAdmin=createInviteAdmin({request:apiRequest,esc,icon,toast,openDialog,closeDialog,onProviderChanged:refreshModels,budgetHTML:()=>community.budgetAdminHTML(),getUser:()=>apiSettings.user,rerender:()=>{if(apiSettings.authenticated&&route.startsWith('admin'))render();}});
  return inviteAdmin;
}
async function getFactory(){
  if(factory)return factory;
  const {createPromptFactory}=await loadFeature('factory');
  factory=createPromptFactory({request:apiRequest,esc,icon,toast,rerender:()=>{if(apiSettings.authenticated&&route==='factory')renderFactory();},prepareImage:prepareFactoryImage,sourceData:async source=>(await editInput(source,null,3.6*1024*1024)).image,getModels:()=>apiSettings.models,getSelectedModel:()=>selectedModel,getTasks:()=>taskCenter.snapshot(),onTask:task=>{taskCenter.add(task);taskCenter.refresh();},onHandoff:useFactoryPrompt});
  return factory;
}
function buildOptimizer(createPromptOptimizer){
  optimizer=createPromptOptimizer({request:apiRequest,esc,icon,toast,openDialog,closeDialog,getPrompt:()=>prompt,getVersion:()=>promptRevision,getContext:()=>({mode:route==='edit'?'edit':'generate',outputFormat}),setPrompt,onChange:syncPrompt});
  return optimizer;
}
function getOptimizerReady(){
  if(optimizer!==optimizerStub)return optimizer;
  if(globalThis.createPromptOptimizer)return buildOptimizer(globalThis.createPromptOptimizer);
  return null;
}
async function getOptimizer(){
  if(optimizer!==optimizerStub)return optimizer;
  const {createPromptOptimizer}=await loadFeature('optimizer');
  return buildOptimizer(createPromptOptimizer);
}
async function getBulkActions(){return loadFeature('bulk');}
function useFeature(current,loader,callback){
  if(current){try{return Promise.resolve(callback(current));}catch(error){return Promise.reject(error);}}
  return loader().then(callback);
}
// 选图期间可能刚好收到历史记录。把文件控件留在重绘区域外，确保浏览器仍能交付文件。
for(const id of ['upload','factory-upload']){
  const picker=document.createElement('input');
  picker.type='file';picker.id=id;picker.hidden=true;picker.multiple=id==='upload';
  picker.accept='image/png,image/jpeg,image/webp';
  picker.onchange=()=>{
    const files=[...picker.files];picker.value='';
    if(!apiSettings.authenticated||!files.length)return;
    if(id==='factory-upload'&&route==='factory')useFeature(factory,getFactory,instance=>instance.files(files)).catch(error=>toast(error.message));
    if(id==='upload'&&['create','edit'].includes(route))handleFiles(files);
  };
  app.after(picker);
}
const community=createCommunity({request:apiRequest,esc,icon,toast,openDialog,closeDialog,rerender:(reason)=>{if(reason==='budget'&&route==='agent')return;if(apiSettings.authenticated&&!busy){if(reason==='budget'&&['create','edit'].includes(route))updateSizeSummary();else render();}},getUser:()=>apiSettings.user,getModels:()=>apiSettings.models,getWorks:()=>state.works,onAccount:session=>{invalidateHandoff();pendingHandoff=null;authEpoch++;apiSettings={...apiSettings,...session};render();},onReuse:reuseDescription});
function persist(){if(!apiSettings.user?.id)return;try{localStorage.setItem(STORAGE+':'+apiSettings.user.id,JSON.stringify({defaultQuality:state.defaultQuality,defaultModel:apiSettings.defaultModel,selectedModel}));}catch{}}
function current(){return state.works.find(w=>w.id===selectedId)||samples.find(w=>w.id===selectedId)||state.works[0]||samples[0];}
function brand(){return '<a class="brand" href="#create" aria-label="Ghost Studio 创作工作台"><img src="assets/mark.svg" alt=""><strong>Ghost Studio</strong></a>';}
const navigation=[['create','create','工作台'],['factory','edit','提示词工厂'],['library','grid','我的作品'],['square','image','分享广场'],['changelog','clock','更新日志'],['templates','layers','灵感模板'],['budget','clock','图片额度']];
function navigationItems(){return apiSettings.role==='admin'?[...navigation,['admin','settings','后台设置']]:navigation;}
function navLinks(){return navigationItems().map(([key,ico,label])=>`<a class="nav-item" href="#${key}" ${route===key||(['edit','agent'].includes(route)&&key==='create')||(key==='admin'&&route.startsWith('admin'))?'aria-current="page"':''}>${icon(ico)}<span>${label}</span></a>`).join('');}
function shell(content){
  closeSelectMenu();previewObserver?.disconnect();cancelAnimationFrame(previewFrame);
  agentStudio?.unmount();
  document.body.classList.toggle('agent-view',route==='agent');
  const workspace=['create','edit'].includes(route);document.body.classList.toggle('workspace-view',workspace);document.documentElement.classList.toggle('workspace-view',workspace);
  app.innerHTML=`<div class="app-shell"><header class="topbar">${brand()}<nav class="top-navigation" aria-label="主要导航">${navigation.slice(0,4).map(([key,ico,label])=>`<a href="#${key}" ${route===key||(['edit','agent'].includes(route)&&key==='create')?'aria-current="page"':''}>${label}</a>`).join('')}</nav><div class="topbar-actions"><button class="task-center-button" data-action="tasks" aria-label="打开任务中心">${taskButtonHTML()}</button><button class="account-menu-button" data-action="menu" aria-label="打开账户与更多导航"><span class="account-initial">${icon('user')}</span><span class="account-menu-name">${esc(apiSettings.user?.displayName||'我的账户')}</span>${icon('down')}</button></div></header><div class="main-wrap"><main class="main" id="main">${content}</main></div><nav class="bottom-nav" style="--nav-count:5" aria-label="手机导航">${navigation.slice(0,5).map(([key,ico,label])=>`<a href="#${key}" ${route===key||(['edit','agent'].includes(route)&&key==='create')?'aria-current="page"':''}>${icon(ico)}<span>${label}</span></a>`).join('')}</nav></div>`;
  enhanceSelects(app);updateTaskUI();
}
function header(title,subtitle,actions=''){return `<header class="page-header"><div><h1>${title}</h1><p class="page-sub">${subtitle}</p></div><div class="header-actions">${actions||`<span class="quiet-status">${icon('lock')}个人创作空间</span><button class="text-btn" data-action="refresh-models" aria-label="刷新模型列表">${icon('refresh')}模型列表</button>`}</div></header>`;}
function selectedCapability(){return apiSettings.models.find(model=>model.id===selectedModel);}
function requestedSize(){if(outputFormat==='gif')return 'auto';const model=selectedCapability();if(!model)return '';if(ratio==='custom')return `${customWidth}x${customHeight}`;return (sizePresets(model,ratio).find(item=>item.id===resolution)||sizePresets(model,ratio)[0])?.size||'';}
function prettySize(size){return size==='auto'?'自动尺寸':size?.replace('x',' × ')||'—';}
function aspectText(){return lockedAspect?ratioOf(`${lockedAspect.width}x${lockedAspect.height}`):'';}
function closestRatio(width,height,model){return model.ratios.reduce((best,value)=>Math.abs(Math.log(Number(value.split(':')[0])/Number(value.split(':')[1])/(width/height)))<Math.abs(Math.log(Number(best.split(':')[0])/Number(best.split(':')[1])/(width/height)))?value:best,model.ratios[0]);}
function stopFollowingReference(){dimensionRevision++;dimensionFromReference=false;dimensionLoading=false;dimensionNote='';}
function setDimensionValues({width,height},lock=true){
  customWidth=width;customHeight=height;dimensionLock=lock;
  // 锁定的是实际可用像素的比例，步进的两边才能同时满足模型像素网格。
  lockedAspect=lock?{width,height}:null;
}
function applyFittedSize(fitted,model,lock=true){
  setDimensionValues(fitted,lock);
  lastRatio=closestRatio(fitted.width,fitted.height,model);
  ratio=model.customSize?'custom':lastRatio;resolution=model.customSize?'custom':'standard';
}
function restoreSizeChoice(value,resolutionId='standard',size=null){
  stopFollowingReference();dimensionLock=true;lockedAspect=null;
  const model=selectedCapability(),fitted=size&&fitDimensions(size.width,size.height,model);
  if(fitted){
    applyFittedSize(fitted,model);
    if(fitted.adjusted)dimensionNote=`按当前模型要求调整为 ${fitted.width} × ${fitted.height}。`;
    return;
  }
  ratio=lastRatio=model?.ratios.includes(value)?value:model?.ratios[0]||'3:2';
  resolution=model&&sizePresets(model,ratio).some(item=>item.id===resolutionId)?resolutionId:'standard';
}
function dimensionControls(context,model){const fields=dimensionLimits(model, dimensionLock && lockedAspect);return `<div class="dimensions-fields"><div><label for="width-${context}" class="setting-label">宽度 · 像素</label><input class="select-control" type="number" id="width-${context}" data-dimension="width" min="${fields.width.min}" max="${fields.width.max}" step="${fields.width.step}" value="${Number.isFinite(customWidth)?customWidth:''}" inputmode="numeric"></div><span class="dimension-cross">×</span><div><label for="height-${context}" class="setting-label">高度 · 像素</label><input class="select-control" type="number" id="height-${context}" data-dimension="height" min="${fields.height.min}" max="${fields.height.max}" step="${fields.height.step}" value="${Number.isFinite(customHeight)?customHeight:''}" inputmode="numeric"></div></div><div class="dimension-tools"><label class="dimension-lock"><input type="checkbox" id="dimension-lock-${context}" data-dimension-lock aria-label="锁定比例" ${dimensionLock?'checked':''}><span>锁定比例</span><small data-locked-aspect>${dimensionLock?esc(aspectText()):''}</small></label>${references[0]?.width>0&&references[0]?.height>0?'<button class="text-btn" type="button" data-action="reference-size">使用原图尺寸</button>':''}</div><p class="dimension-rules">宽高为 ${model.limits.step} 的倍数，长短边比例不超过 ${model.limits.maxRatio}:1。${dimensionLock?'锁定时，完成输入后自动适配。':'解锁时请分别填写合规的宽高。'}</p>`;}
function syncDimensionInputs(){const model=selectedCapability(),fields=model?.customSize?dimensionLimits(model, dimensionLock && lockedAspect):null;document.querySelectorAll('[data-dimension]').forEach(el=>{const value=el.dataset.dimension==='width'?customWidth:customHeight;const text=Number.isFinite(value)?String(value):'';if(el.value!==text)el.value=text;if(fields){const {min,max,step}=fields[el.dataset.dimension];el.min=String(min);el.max=String(max);el.step=String(step);}});document.querySelectorAll('[data-locked-aspect]').forEach(el=>el.textContent=dimensionLock?aspectText():'');document.querySelectorAll('[data-dimension-note]').forEach(el=>{el.textContent=dimensionNote;el.hidden=!dimensionNote||outputFormat==='gif';});}
function applyPrimaryDimensions(){
  const source=references[0],model=selectedCapability();
  if(!source||outputFormat==='gif'||!model)return;
  const fitted=fitDimensions(source.width,source.height,model);if(!fitted)return;
  applyFittedSize(fitted,model);
  const original=`原图 ${source.width} × ${source.height} · ${ratioOf(`${source.width}x${source.height}`)}`;
  dimensionNote=fitted.adjusted?`${original}；按当前模型要求适配为 ${fitted.width} × ${fitted.height}。`:`已按${original}填写尺寸。`;
}
function syncPrimaryDimensions(){
  const source=references[0];if(!source)return;
  stopFollowingReference();
  dimensionFromReference=true;
  if(source.width>0&&source.height>0){dimensionLoading=false;applyPrimaryDimensions();return;}
  dimensionLoading=true;dimensionNote='正在读取原图尺寸…';
  const revision=dimensionRevision;
  loadImage(source.url).then(image=>{
    if(references[0]!==source)return;
    source.width=image.naturalWidth;source.height=image.naturalHeight;
    if(revision!==dimensionRevision||!dimensionFromReference)return;
    dimensionLoading=false;
    applyPrimaryDimensions();if(apiSettings.authenticated&&['create','edit'].includes(route))updateParameters();
  },()=>{if(references[0]===source&&revision===dimensionRevision){dimensionLoading=false;dimensionNote='原图尺寸暂时无法读取，请手动填写宽高。';updateSizeSummary();}});
}
function editDimensionInput(el,commit=false){
  const model=selectedCapability();stopFollowingReference();
  if(el.dataset.dimension==='width')customWidth=el.valueAsNumber;else customHeight=el.valueAsNumber;
  if(dimensionLock&&lockedAspect&&Number.isFinite(el.valueAsNumber)&&el.valueAsNumber>0&&model?.customSize){
    if(commit){const fitted=fitDimensions(customWidth,customHeight,model,{aspect:lockedAspect,axis:el.dataset.dimension});if(fitted){setDimensionValues(fitted);if(fitted.adjusted)dimensionNote=`按当前模型要求调整为 ${customWidth} × ${customHeight}。`;}}
    else{const factor=lockedAspect.width/lockedAspect.height,step=model.limits.step;if(el.dataset.dimension==='width')customHeight=Math.max(step,Math.round(customWidth/factor/step)*step);else customWidth=Math.max(step,Math.round(customHeight*factor/step)*step);}
  }
  updateSizeSummary();
}
function toggleDimensionLock(checked){
  stopFollowingReference();
  const fitted=checked&&fitDimensions(customWidth,customHeight,selectedCapability());
  if(fitted){
    setDimensionValues(fitted);
    if(fitted.adjusted)dimensionNote=`按当前模型要求调整为 ${customWidth} × ${customHeight}，已锁定 ${fitted.ratio}。`;
  }else{
    dimensionLock=false;lockedAspect=null;
    if(checked)dimensionNote='请先填写有效的宽度和高度，再锁定比例。';
  }
  updateParameters();
}
function currentSizeError(){const model=selectedCapability();return outputFormat==='gif'?gifError(frameCount,frameDurationMs):model?sizeError(requestedSize(),model):'';}
function sizeSummary(){if(outputFormat==='gif')return gifError(frameCount,frameDurationMs)||`自动尺寸 · ${frameCount} 帧 · 约 ${Math.round(frameDurationMs/10)*10*frameCount/1000} 秒`;const model=selectedCapability(),size=requestedSize();if(!model)return '先选择图像模型';const error=sizeError(size,model);return error||`${prettySize(size)} 像素 · ${ratio==='custom'?ratioOf(size):ratio}${isExperimental(size,model)?' · 实验尺寸':''}`;}
const ratioLabels={'1:1':'方形','3:2':'横向','2:3':'竖向','4:5':'社交','16:9':'宽屏','9:16':'手机'};
function ratioCard(value,context){const [name,use]=ratioProfiles[value]||[value,'自定义构图'];const [w,h]=value.split(':').map(Number);return `<button class="ratio-card" id="ratio-${context}-${value.replace(':','-')}" data-option="ratio" data-value="${value}" aria-pressed="${ratio===value||(ratio==='custom'&&dimensionLock&&aspectText()===value)}" aria-label="${value}，${name}，适合${use}"><span class="ratio-visual" aria-hidden="true"><i style="width:${Math.round(27*w/Math.max(w,h))}px;height:${Math.round(27*h/Math.max(w,h))}px"></i></span><span class="ratio-copy"><strong>${value}</strong><small>${ratioLabels[value]||name}</small></span></button>`;}
function presetRatio(){const model=selectedCapability();if(!model)return '1:1';if(ratio!=='custom'&&model.ratios.includes(ratio))return ratio;if(customWidth>0&&customHeight>0){const match=model.ratios.find(value=>{const [w,h]=value.split(':').map(Number);return customWidth*h===customHeight*w;});if(match)return match;}return model.ratios.includes(lastRatio)?lastRatio:model.ratios[0];}
function applyRatio(value){const wasCustom=ratio==='custom',model=selectedCapability();stopFollowingReference();dimensionLock=true;lockedAspect=null;const [width,height]=value.split(':').map(Number);lastRatio=value;if(wasCustom&&model?.customSize){const fitted=fitDimensions(customWidth,customHeight,model,{aspect:{width,height},axis:'width'});if(fitted){applyFittedSize(fitted,model);return;}}ratio=value;if(!model){resolution='standard';return;}if(resolution==='custom'||!sizePresets(model,value).some(item=>item.id===resolution))resolution='standard';}
function resolutionChoices(model){const custom=ratio==='custom';return `${sizePresets(model,presetRatio()).map(value=>`<option value="${value.id}" ${!custom&&resolution===value.id?'selected':''} data-description="${isExperimental(value.size,model)?'实验尺寸，适合细节要求更高的画面':'按当前比例适配的实际像素'}">${model.customSize?value.label:'固定尺寸'} · ${prettySize(value.size)}${isExperimental(value.size,model)?'（实验）':''}</option>`).join('')}${model.customSize?`<option value="custom" ${custom?'selected':''} data-description="直接填写需要的宽度和高度">自定义像素</option>`:''}`;}
function parameters(context='main'){
  const model=selectedCapability();
  const available=ratioOptions(),common=commonRatios.filter(value=>available.includes(value)),more=available.filter(value=>!common.includes(value));
  const custom=ratio==='custom';
  const displayRatio=custom&&dimensionLock&&lockedAspect?available.find(value=>{const [w,h]=value.split(':').map(Number);return lockedAspect.width*h===lockedAspect.height*w;}):ratio;
  const selectedMore=more.includes(displayRatio)?`${displayRatio} · ${ratioProfiles[displayRatio]?.[0]||'其他比例'}`:'';
  return `<div class="parameters">
    ${outputFormat==='gif'?gifControls(context):`<fieldset class="settings-block ratio-fieldset"><legend class="setting-label">画面比例<span>常用画幅</span></legend><div class="ratio-grid">${common.map(value=>ratioCard(value,context)).join('')}</div>${more.length?`<details class="more-ratios"><summary class="${selectedMore?'has-selection':''}"><span>${selectedMore||'更多比例'}</span><small>${selectedMore?'更换':'另有 '+more.length+' 种'}</small><span class="choice-arrow" aria-hidden="true"></span></summary><div class="ratio-grid">${more.map(value=>ratioCard(value,context)).join('')}</div></details>`:''}${custom?`<p class="ratio-current">自定义尺寸 · 当前比例 ${esc(ratioOf(requestedSize())||'待填写')}</p>`:''}</fieldset>
    <div class="settings-block"><label for="resolution-${context}" class="setting-label">图片分辨率</label><select class="select-control" id="resolution-${context}" data-option="resolution" ${!model?.customSize?'disabled':''}>${model?resolutionChoices(model):'<option>暂无可用模型</option>'}</select></div>
    ${custom&&model?.customSize?dimensionControls(context,model):''}<p class="dimension-rules reference-size-note" data-dimension-note ${!dimensionNote||outputFormat==='gif'?'hidden':''}>${esc(dimensionNote)}</p>`}
    ${model?.complexities?.length?`<div class="settings-block"><label for="complexity-${context}" class="setting-label">思考强度<span>构图规划</span></label><select class="select-control" id="complexity-${context}" data-option="complexity">${model.complexities.map(c=>`<option value="${c}" ${c===complexity?'selected':''}>${({low:'低 · 简单画面与局部修改',medium:'中 · 日常创作',high:'高 · 复杂构图与文字'})[c]}</option>`).join('')}</select><p class="style-explanation">API 的 complexity 参数：规划构图与内容，和生成质量独立，不单独收费。</p></div>`:''}
    <p class="dimension-summary ${model&&currentSizeError()?'danger':''}" data-size-summary aria-live="polite">${esc(sizeSummary())}</p>
    <div class="settings-block settings-row"><div><label class="setting-label" for="quality-${context}">生成质量<span>渲染细节</span></label><select class="select-control" id="quality-${context}" data-option="quality">${qualityOptions().map(value=>`<option ${quality===value?'selected':''}>${value}</option>`).join('')}</select></div><div><label class="setting-label" for="count-${context}">生成数量</label><input class="select-control image-count-input" id="count-${context}" data-option="count" type="number" inputmode="numeric" min="1" max="${MAX_IMAGE_COUNT}" step="1" value="${Number.isFinite(count)?count:''}" aria-describedby="count-hint-${context}"><p class="small muted count-hint" id="count-hint-${context}">每次 1–${MAX_IMAGE_COUNT} ${outputFormat==='gif'?'段':'张'}</p><p class="error-inline" data-count-error>${esc(countError(count))}</p></div></div></div>`;
}
// textarea 会忽略标签后的首个换行，预加一个换行以保留提示词原文。
function composer(){const edit=route==='edit';return `<section class="composer prompt-panel" aria-label="提示词与参考图"><div class="panel-heading"><h2>提示词</h2><a class="text-btn" href="#templates">灵感模板 ${icon('chevron')}</a></div><div class="composer-scroll"><nav class="mode-tabs" aria-label="创作模式"><a href="#create" class="mode-tab ${!edit?'active':''}" ${!edit?'aria-current="page"':''}>${icon('create')}文字生图</a><a href="#edit" class="mode-tab ${edit?'active':''}" ${edit?'aria-current="page"':''}>${icon('edit')}图片编辑</a></nav><div class="field-header"><label for="prompt">${outputFormat==='gif'?'描述画面与动作':edit?'想怎么修改？':'画面描述'}</label><button class="btn opt-trigger" data-action="opt-open" title="${prompt.trim()?'优化已有提示词':'请先输入描述'}" ${prompt.trim()?'':'disabled'}>${icon('create')}AI 优化</button></div><div class="prompt-box"><textarea class="prompt" id="prompt" maxlength="${MAX_PROMPT_LENGTH}" aria-describedby="prompt-hint prompt-error" placeholder="描述主体、场景和风格，让想象有画面。">\n${esc(prompt)}</textarea><div class="prompt-footer"><span id="prompt-hint">${outputFormat==='gif'?'写下动作变化与循环方式':'主体 · 场景 · 光线 · 细节'}</span><span class="prompt-footer-actions"><span class="prompt-support">支持长提示词</span><button class="icon-btn" data-action="clear-prompt" aria-label="清空描述">${icon('close')}</button></span></div></div><div class="draft-status" id="draft-status" ${draftNotice?'hidden':''}>草稿仅保存在当前浏览器</div><p class="opt-hint" id="opt-prompt-hint" ${prompt.trim()?'hidden':''}>请先输入描述，再使用 AI 优化。</p><div class="opt-applied" id="opt-undo">${optimizer.undoHTML()}</div><div class="opt-applied" id="handoff-undo" role="status">${handoffUndoHTML()}</div>${referencesHTML()}<button class="upload-control" data-action="upload" ${busy||referenceLoading||references.length>=MAX_REFERENCE_IMAGES?'disabled':''}>${icon('plus')}<span>${referenceLoading?'正在读取图片…':references.length?'继续添加参考图':'添加参考图'} <span class="muted">${references.length} / ${MAX_REFERENCE_IMAGES}</span></span></button><p class="reference-help">拖入或粘贴图片<br>PNG、JPEG、WebP · 单张最多 8 MB</p></div></section>`;}
function settingsPanel(){return `<section class="parameter-panel" aria-label="参数设置"><div class="panel-heading"><h2>参数设置</h2><button class="icon-btn" data-action="refresh-models" aria-label="刷新模型列表" title="刷新模型列表">${icon('refresh')}</button></div><div class="parameter-scroll">${modelPicker()}${formatPicker()}${parameters()}</div></section>`;}
function quantitySummary(){return countError(count)?'生成数量待设置':`${count} ${outputFormat==='gif'?'段动图':'张图片'}`;}
function generateArea(){return `<div class="generate-area"><div class="submission-summary"><strong data-generation-count>${quantitySummary()}</strong><span data-size-summary>${esc(sizeSummary())}</span><p class="generation-estimate" data-cost-estimate></p><p class="error-inline" id="prompt-error" role="alert"></p></div><button class="btn primary generate-btn" data-action="generate" ${busy||referenceLoading?'disabled':''}>${icon('create')}<span>${generateLabel()}</span>${icon('arrow')}</button></div>`;}
function generateLabel(){return busy?'正在提交…':taskCenter.snapshot().activeCount>=3?'3 个任务执行中':outputFormat==='gif'?'生成 GIF':route==='edit'?'生成新版本':'生成图片';}
function batchRail(w){const rows=w.batchId?state.works.filter(item=>item.batchId===w.batchId).sort((a,b)=>a.batchIndex-b.batchIndex):[];if(rows.length<2)return '';return `<aside class="batch-rail" aria-label="本次生成的全部图片"><span class="batch-label">本次 ${rows.length} 张</span><div class="batch-thumbnails">${rows.map((item,index)=>`<button class="batch-thumbnail" data-image-view data-action="select" data-id="${item.id}" aria-pressed="${w.id===item.id}" aria-label="查看本次第 ${index+1} 张图片"><img data-preview-image src="${esc(item.image)}" alt="" loading="lazy">${imageFailureHTML(icon,true)}<span>${index+1}</span></button>`).join('')}</div></aside>`;}

for(const type of ['load','error'])document.addEventListener(type,event=>updateImageFeedback(event.target,type==='error'),true);

function preview(){
  const edit=route==='edit',source=edit&&previewSource&&references.length,w=source?uploadWork():current();
  if(selectedId===null&&!source)return `<section class="preview-column" aria-label="图片预览"><div class="preview-heading"><h2>图片预览</h2></div>${edit&&references.length?'<div class="edit-toolbar"><button class="btn" data-action="preview-source">编辑主图</button></div>':''}<div class="preview-display"><div class="preview-stage"><div class="preview-empty">${icon('image')}<h3>从新的灵感开始</h3><p>填写提示词并生成，结果会显示在这里。</p></div></div></div><p class="error-inline" id="preview-error" role="alert" hidden></p><div class="preview-footer"><span>已保存的作品仍在作品库中</span><a class="text-btn" href="#library">我的作品 ${icon('chevron')}</a></div></section>`;
  return `<section class="preview-column" aria-label="图片预览"><div class="preview-heading"><h2>图片预览</h2>${w.sample?'<span class="preview-label">示例批次</span>':''}${source?'':workNavigation(w)}<div class="preview-actions"><button class="icon-btn favorite-btn ${w.favorite?'saved':''}" data-action="favorite" data-id="${w.id}" aria-label="${w.favorite?'取消收藏':'收藏图片'}">${icon('heart')}</button><button class="icon-btn" data-action="expand" data-id="${w.id}" aria-label="放大查看">${icon('expand')}</button></div><div class="image-actions"><button class="btn" data-action="continue-edit">${icon('edit')}修改</button><button class="btn" data-action="download" data-id="${w.id}">${icon('download')}下载</button></div></div>
    ${edit&&references.length?`<div class="edit-toolbar"><button class="btn ${source?'selected':''}" data-action="preview-source">编辑主图</button>${selectedId!==null&&current().live?`<button class="btn ${!source?'selected':''}" data-action="preview-result">生成结果</button>`:''}${source?`<button class="btn ${!drawing?'selected':''}" data-action="edit-whole">整图</button><button class="btn ${drawing?'selected':''}" data-action="edit-area" ${outputFormat==='gif'?'disabled':''}>${icon('brush')}涂选</button>${drawing?`<button class="icon-btn" data-action="clear-mask" aria-label="清除选区">${icon('refresh')}</button><label class="brush-size">画笔<input type="range" min="10" max="80" value="${brushSize}" id="brush-size" aria-label="画笔大小"></label>`:''}`:''}</div>`:''}
    <div class="preview-display"><div class="preview-stage ${source?'editing-stage':''}" data-image-view><div class="preview-canvas" data-image-ratio="${esc(w.ratio)}"><img class="preview-image" data-preview-image src="${esc(w.image)}" alt="${esc(source?references[0].name:w.title)}">${source&&outputFormat!=='gif'?`<canvas id="mask" class="mask-canvas ${drawing?'drawing':''}" aria-label="局部编辑涂选区域"></canvas>`:''}</div><span class="image-tag" data-image-status="${source?'编辑主图':w.sample?'示例作品':w.live?'已保存':'上传原图'}">${source?'编辑主图':w.sample?'示例作品':w.live?'已保存':'上传原图'}</span>${imageFailureHTML(icon)}<button class="icon-btn expand-btn" data-action="expand" data-id="${w.id}" aria-label="查看原图">${icon('expand')}</button></div>${source?'':batchRail(w)}</div>
    <p class="error-inline" id="preview-error" role="alert" hidden></p>
    <div class="image-bottom"><div><h3>${esc(source&&!references[0].sourceWorkId?'上传的参考图':w.title)}</h3><p>${esc(w.size?prettySize(w.size)+' · '+w.ratio:w.ratio)} · ${esc(w.quality)}${Number.isFinite(w.fileBytes)?' · '+formatBytes(w.fileBytes):''}${w.sample?' · 示例':''}</p>${w.mime==='image/gif'?`<p class="animation-meta">${esc(animationSummary(w))}</p>`:''}${w.live?`<p class="preview-model" title="${esc(w.model||'未记录')}">${esc(w.model||'模型未记录')}</p>`:''}</div><div class="image-visibility"><span>${source?'编辑主图':w.shared?'已分享到广场':'仅自己可见'}</span>${w.sample?'<span>示例作品</span>':''}${w.live?`<button class="btn" data-action="${w.shared?'square-unshare':'square-share'}" data-id="${w.id}">${w.shared?'撤回分享':'分享'}</button>`:''}</div></div><div class="preview-footer"><span>${state.works.length?`已有 ${state.works.length} 张作品`:'从一句描述开始创作'}</span><a class="text-btn" href="#library">我的作品 ${icon('chevron')}</a></div></section>`;
}
function updatePreviewStatus(){
  const stage=document.querySelector('.preview-stage');if(!stage)return;
  const tasks=taskCenter.snapshot().tasks;
  const task=tasks.find(task=>task.id===latestSubmission?.id);
  const generating=!previewSource&&(busy||activeTask(task||{})),overlay=stage.querySelector('.loading-overlay');
  const empty=stage.querySelector('.preview-empty');if(empty)empty.hidden=generating;
  stage.setAttribute('aria-busy',String(generating));
  if(generating){
    if(!overlay)stage.insertAdjacentHTML('beforeend','<div class="loading-overlay" role="status"><div class="spinner" aria-hidden="true"></div><strong></strong><p></p></div>');
    const status=overlay||stage.querySelector('.loading-overlay'),progress=busy&&latestSubmission?.progress;
    const seconds=progress?Math.floor((Date.now()-latestSubmission.start)/1000):0;
    status.querySelector('strong').textContent=progress||'正在生成中，请稍候';
    status.querySelector('p').textContent=progress?(seconds?'已用 '+seconds+' 秒，请保持页面打开。':'提交完成前请保持页面打开。'):'完成后会自动保存，可继续编写下一组提示词。';
  }else overlay?.remove();
  const error=document.getElementById('preview-error'),message=!busy&&task?.state==='failed'?`生成失败：${task.error||'请在任务中心查看原因。'}`:'';
  if(error){if(error.textContent!==message)error.textContent=message;error.hidden=!message;}
}
function setupPreviewFit(){
  const stage=document.querySelector('.preview-stage'),frame=document.querySelector('.preview-canvas'),img=frame?.querySelector('img');if(!stage||!frame||!img)return;
  const fit=()=>{if(!stage.isConnected)return;stage.style.height='';const fallback=(frame.dataset.imageRatio||'3:2').split(':').map(Number),width=img.naturalWidth||fallback[0]||3,height=img.naturalHeight||fallback[1]||2;const padding=getComputedStyle(stage),availableWidth=Math.max(0,stage.clientWidth-(parseFloat(padding.paddingLeft)||0)-(parseFloat(padding.paddingRight)||0)),limit=Math.max(0,(stage.clientHeight||Math.min(620,innerHeight*(route==='edit'?.65:.5)))-(parseFloat(padding.paddingTop)||0)-(parseFloat(padding.paddingBottom)||0));const scale=Math.max(0,Math.min(availableWidth/width,limit/height));const w=width*scale,h=height*scale;frame.style.width=w+'px';frame.style.height=h+'px';};
  const schedule=()=>{if(!stage.isConnected)return;cancelAnimationFrame(previewFrame);previewFrame=requestAnimationFrame(fit);};
  previewObserver=new ResizeObserver(schedule);previewObserver.observe(stage);img.addEventListener('load',schedule,{once:true});schedule();
}
function renderWorkspace(){workspaceRoute=route;scheduleDraftSave();const promptNode=document.getElementById('prompt'),promptScroll=promptNode?.value===prompt?promptNode.scrollTop:0;const referenceScroll=document.querySelector('.reference-grid')?.scrollLeft||0;shell(`<div class="workspace-topline"><div class="studio-modes" aria-label="创作模式"><button type="button" class="current-normal" aria-pressed="true">普通创作</button><button type="button" data-action="agent-open" aria-pressed="false"><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M10 3q1 8 10 9-9 1-10 10-1-9-10-10 9-1 10-9M20 0q0 4 4 4-4 1-4 5-1-4-5-5 4 0 5-4"/></svg>Agent 创作</button></div><h1>创作工作台</h1><span>把脑海里的那一幕，留在这里。</span><div class="workspace-tools"><button class="text-btn reset-workspace" data-action="new" title="清空提示词、参考图和预览，恢复默认生成参数" ${busy||referenceLoading?'disabled':''}>${icon('refresh')}清空重置</button><a href="#budget">${community.budgetSummary()}</a></div></div><section class="draft-notice" id="draft-notice" aria-label="本地草稿" aria-live="polite" ${!pendingDraft&&!draftNotice&&!missingReferences?'hidden':''}>${draftNoticeHTML()}</section><div class="workspace" data-editor-pane="${editorPane}" ${pendingDraft?'inert':''}><nav class="editor-tabs" aria-label="创作区域"><button data-action="editor-pane" data-pane="prompt" aria-pressed="${editorPane==='prompt'}">提示词与参考图</button><button data-action="editor-pane" data-pane="parameters" aria-pressed="${editorPane==='parameters'}">参数设置</button></nav>${composer()}${settingsPanel()}${generateArea()}${preview()}</div>`);setupPreviewFit();setupCanvas();updateSizeSummary();keepSelectedVisible();const referenceStrip=document.querySelector('.reference-grid');if(referenceStrip)referenceStrip.scrollLeft=referenceScroll;document.getElementById('prompt').scrollTop=promptScroll;}
function refreshPreview(){if(!apiSettings.authenticated||!['create','edit'].includes(route))return;const node=document.querySelector('.preview-column');if(!node)return;previewObserver?.disconnect();cancelAnimationFrame(previewFrame);node.outerHTML=preview();updatePreviewStatus();setupPreviewFit();setupCanvas();keepSelectedVisible();}
function setEditorPane(pane){
  editorPane=pane;
  document.querySelector('.workspace').dataset.editorPane=pane;
  document.querySelectorAll('[data-action=editor-pane]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.pane===pane)));
}
function focusValidationField(pane,selector){
  setEditorPane(pane);
  const fields=[...document.querySelectorAll(selector)];
  const field=fields.find(el=>el.type==='number'&&(!Number.isFinite(el.valueAsNumber)||!el.validity.valid))||fields[0];
  field?.focus({preventScroll:true});
  field?.scrollIntoView({block:'nearest',inline:'nearest'});
}

function filteredWorks(){return state.works.filter(w=>(filter!=='favorites'||w.favorite)&&(!query||(w.title+' '+w.prompt).toLowerCase().includes(query.toLowerCase())));}
function artwork(w){return `<article class="artwork ${selectionMode&&selectedWorks.has(w.id)?'is-selected':''}"><div class="artwork-media"><button class="artwork-open" data-image-view data-action="${selectionMode?'select-work':'expand'}" data-id="${w.id}" aria-label="${selectionMode?'选择':'查看'}${esc(w.title)}"><img data-preview-image src="${esc(w.image)}" alt="${esc(w.title)}" loading="lazy">${imageFailureHTML(icon,true)}</button>${selectionMode?`<label class="work-checkbox"><input type="checkbox" data-select-work="${w.id}" ${selectedWorks.has(w.id)?'checked':''} ${bulkBusy?'disabled':''} aria-label="选择${esc(w.title)}"><span aria-hidden="true">${icon('check')}</span></label>`:`<button class="icon-btn favorite-btn ${w.favorite?'saved':''}" data-action="favorite" data-id="${w.id}" aria-label="${w.favorite?'取消收藏':'收藏'}${esc(w.title)}">${icon('heart')}</button>`}</div><div class="artwork-info"><div><h3>${esc(w.title)}</h3><p>${w.mime==='image/gif'?'GIF · ':''}${esc(w.ratio)} · ${w.sample?'示例作品':formatBytes(w.fileBytes)}${w.shared?' · 已分享':''}</p>${w.live?`<p class="work-model" title="${esc(w.model||'未记录')}">${esc(w.model||'模型未记录')}</p>`:''}</div>${selectionMode?'':`<button class="icon-btn" data-action="work-menu" data-id="${w.id}" aria-label="${esc(w.title)}的更多操作">${icon('more')}</button>`}</div></article>`;}

function galleryContent(){const rows=filteredWorks();return rows.length?rows.map(artwork).join(''):`<div class="empty-state"><h2>${query?'还没有匹配的作品':filter==='favorites'?'把喜欢的画面留在这里':'你的第一张作品，还在想象里'}</h2><p>${query?'试试其他名称或描述。':filter==='favorites'?'点击图片旁的爱心，即可收藏。':'从一句描述开始，把它变成画面。'}</p><button class="btn" data-action="${query?'clear-search':'new'}">${query?'清除搜索':'开始创作'}</button></div>`;}
function bulkToolbar(){return selectionMode?`<div class="bulk-toolbar" role="region" aria-label="批量操作"><div class="bulk-selection-count"><strong>已选 ${selectedWorks.size} 张</strong><button class="text-btn" data-action="select-all" ${bulkBusy?'disabled':''}>${filteredWorks().length&&selectedWorks.size===filteredWorks().length?'取消全选':'全选当前'}</button></div><div class="bulk-actions">${[['favorite','收藏'],['unfavorite','取消收藏'],['download','打包下载'],['delete','删除']].map(([action,label])=>`<button class="btn ${action==='delete'?'danger':''}" data-action="bulk-${action}" ${bulkBusy||!selectedWorks.size?'disabled':''}>${label}</button>`).join('')}</div>${bulkBusy?'<span class="small muted" role="status">正在处理所选作品…</span>':''}</div>`:'';}
function renderLibrary(){shell(header('我的作品','每一次灵感，都有迹可循。',`<button class="btn" data-action="selection-mode" ${bulkBusy?'disabled':''}>${selectionMode?'完成选择':'多选'}</button><a class="btn ink" href="#create">${icon('plus')}新的创作</a>`)+`<div class="filter-bar"><div class="filter-tabs"><button data-action="filter" data-filter="all" aria-pressed="${filter==='all'}" ${bulkBusy?'disabled':''}>全部作品 <span class="num">${state.works.length}</span></button><button data-action="filter" data-filter="favorites" aria-pressed="${filter==='favorites'}" ${bulkBusy?'disabled':''}>我的收藏 <span class="num">${state.works.filter(w=>w.favorite).length}</span></button></div><div class="search-field">${icon('search')}<input id="search" type="search" value="${esc(query)}" placeholder="搜索作品或描述" aria-label="搜索作品或描述" ${bulkBusy?'disabled':''}></div></div><div id="bulk-toolbar">${bulkToolbar()}</div><section class="gallery-grid" id="gallery" aria-label="作品列表">${galleryContent()}</section><p class="workspace-note">${icon('lock')}作品保存在你的账户中，只有主动分享的图片才会出现在广场。</p>`);}

const templates=[['头像写真','一张自然、松弛、有温度的个人头像。','自然光下的人像写真，干净的浅灰背景，柔和侧光，胶片摄影，真实皮肤质感，安静放松。','4:5'],['文章封面','为一个主题找到合适的视觉表达。','一本打开的书，纸张化为轻盈的白鸟飞向天空，极简编辑插画，柔和蓝色，留出标题空间。','3:2'],['产品摄影','让产品成为画面的中心。','一瓶琥珀色香水放在天然石材上，柔和阳光透过玻璃，米白背景，精致商业产品摄影。','4:5'],['手机壁纸','留一片风景在日常里。','层叠的蓝绿色山峰，晨雾，辽阔的天空，静谧胶片摄影，无人物，无文字。','9:16']];
function renderTemplates(){shell(header('灵感模板','从一个好想法开始。')+`<section class="template-feature" aria-label="精选灵感">${samples.map((w,i)=>`<article class="template-card"><img src="${w.image}" alt="${esc(w.title)}"><div class="template-info"><div class="inline"><h2>${i?'艺术静物':'建筑与空间'}</h2><span class="spacer"></span><span class="small muted">${w.ratio}</span></div><p>${i?'让光线、色彩与材质，讲述一个小故事。':'在真实与想象之间，建一处属于你的地方。'}</p><button class="btn" data-action="use-template" data-template="${w.id}">使用这个灵感 ${icon('arrow')}</button></div></article>`).join('')}</section><div class="section-heading"><h2>你也可以从这里开始</h2></div><section class="template-list" aria-label="用途模板">${templates.map(([name,desc],i)=>`<div class="template-row"><div><h3>${name}</h3><p>${desc}</p></div><button class="btn ghost" data-action="use-template" data-template="${i}" aria-label="使用${name}模板">${icon('arrow')}</button></div>`).join('')}</section>`);}
function routeStyles(){
  ensureStyles(['design.css']);
  if(['create','edit'].includes(route))ensureStyles(featureStyles.workspace);
  if(route==='factory')ensureStyles(featureStyles.factory);
  if(route==='admin-accounts')ensureStyles(featureStyles.accounts);
  if(route==='admin-factory')ensureStyles(featureStyles.adminFactory);
  if(route==='admin-optimizer')ensureStyles(featureStyles.adminOptimizer);
  if(route==='agent')ensureStyles(['studio-modes.css']);
}
function featureLoading(title){return `<section class="empty-state" role="status"><div class="spinner"></div><h2>正在加载${title}</h2><p>页面即将准备好，请稍候。</p></section>`;}
function renderAgent(){
  shell(`<div id="agent-studio">${featureLoading('Agent 创作')}</div>`);
  getAgentStudio().then(instance=>{if(route==='agent')instance.mount(document.getElementById('agent-studio'));}).catch(error=>{if(route==='agent')toast(error.message);});
}
function renderFactory(){
  if(!factory){
    shell(header('提示词工厂','从一张画面，提炼下一次创作的提示词。',`<a class="btn" href="#create">返回工作台</a>`)+featureLoading('提示词工厂'));
    getFactory().then(()=>{if(route==='factory')renderFactory();}).catch(error=>{if(route==='factory')toast(error.message);});
    return;
  }
  shell(header('提示词工厂','从一张画面，提炼下一次创作的提示词。',`<a class="btn" href="#create">返回工作台</a>`)+factory.html());factory.ensureLoaded();
}
function renderAdmin(){
  if(apiSettings.role!=='admin'){shell(header('无法访问','此页面仅对超级管理员开放。',`<a class="btn" href="#create">返回创作</a>`));return;}
  if(!inviteAdmin){
    shell(header('后台设置','管理访问方式与图片服务。',`<a class="btn" href="#create">返回创作</a>`)+featureLoading('后台设置'));
    getInviteAdmin().then(()=>{if(route.startsWith('admin'))renderAdmin();}).catch(error=>{if(route.startsWith('admin'))toast(error.message);});
    return;
  }
  inviteAdmin.selectTab(route==='admin-agent'?'agent':route==='admin-optimizer'?'optimizer':route==='admin-factory'?'factory':route==='admin-api'?'provider':route==='admin-budget'?'budget':route==='admin-accounts'?'accounts':'invites');shell(header('后台设置','管理访问方式与图片服务。',`<a class="btn" href="#create">${icon('create')}返回创作</a>`)+inviteAdmin.html());inviteAdmin.ensureLoaded();
}
function render(){if(bootState==='checking'||bootState==='unavailable'){renderBoot();return;}if(!apiSettings.authenticated){renderGate();return;}routeStyles();if(['create','edit'].includes(route))renderWorkspace();else if(route==='agent')renderAgent();else if(route==='factory')renderFactory();else if(route==='library')renderLibrary();else if(route.startsWith('admin'))renderAdmin();else if(['square','budget','account'].includes(route))renderCommunity();else if(route==='changelog')shell(header('更新日志','Ghost Studio 的每一步变化。',`<a class="btn" href="#create">返回工作台</a>`)+changelogHTML(esc));else renderTemplates();}
function navigate(){const previousRoute=route;closeSelectMenu();const next=location.hash.slice(1).split('?')[0]||'create';if(next==='register')authMode='register';route=['create','edit','agent','library','templates','admin','admin-api','admin-budget','admin-accounts','square','budget','account','changelog','factory','admin-factory','admin-optimizer','admin-agent'].includes(next)?next:'create';if(['create','edit'].includes(route)&&route!==workspaceRoute)invalidateHandoff();if(route==='edit'&&!pendingDraft&&!missingReferences&&apiSettings.authenticated&&previousRoute!=='edit'&&!references.length&&selectedId!==null&&current().mime!=='image/gif')setEditSource(current());if(route==='edit'&&previousRoute!=='edit'&&references.length)previewSource=true;if(route==='edit'&&!pendingDraft&&prompt===architecturePrompt)setPrompt('保留建筑的结构，把午后光线改成柔和的日落氛围。');if(modal.open)closeDialog();delete modal.dataset.viewer;render();window.scrollTo(0,0);}
function renderCommunity(){const meta={square:['分享广场','灵感，在彼此之间流动。'],budget:['图片额度','查看共享预算，估算下一幅画面的成本。'],account:['账户设置','管理你的登录信息与对外昵称。']}[route];shell(header(meta[0],meta[1],`<a class="btn" href="#create">${icon('create')}开始创作</a>`)+(route==='square'?community.squareHTML():route==='budget'?community.budgetHTML():community.accountHTML()));if(route==='square')community.ensureSquare();}
function toast(message){const el=document.getElementById('toast');el.textContent=message;el.classList.add('visible');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove('visible'),3500);}
function openDialog(title,body,classes=''){closeSelectMenu();delete modal.dataset.viewer;modal.className=classes;modal.innerHTML=`<header class="dialog-heading"><h2 id="dialog-title">${title}</h2><button class="icon-btn" data-action="close-modal" aria-label="关闭弹窗">${icon('close')}</button></header>${body}`;if(!modal.open)modal.showModal();enhanceSelects(modal);}
function closeDialog(){pendingHandoff=null;optimizer.closed();closeSelectMenu();modal.close();}
function uploadWork(){const ref=references[0];const saved=ref.sourceWorkId&&state.works.find(work=>work.id===ref.sourceWorkId);if(saved)return saved;return {id:'uploaded-reference',title:ref.name,prompt,ratio:ref.ratio||ref.width+':'+ref.height,quality:'原图',fileBytes:ref.fileBytes,image:ref.url,mime:ref.mime,sample:false,created:'',favorite:false};}
function resetWorkspace(){
  if(busy||referenceLoading)return;
  setPrompt('');clearReferences();optimizer.reset();latestSubmission=null;selectedId=null;
  ratio=lastRatio='3:2';resolution='standard';setDimensionValues({width:1536,height:1024});quality='快速';complexity='high';count=1;
  outputFormat='jpeg';frameCount=GIF_DEFAULTS.frameCount;frameDurationMs=GIF_DEFAULTS.frameDurationMs;brushSize=36;editorPane='prompt';
  setModel(apiSettings.models.some(model=>model.id===apiSettings.defaultModel)?apiSettings.defaultModel:apiSettings.models[0]?.id);
  closeDialog();route='create';forgetDraft();if(location.hash!=='#create'){history.replaceState(null,'','#create');window.dispatchEvent(new Event('studio:navigate'));}renderWorkspace();
  document.getElementById('prompt').focus();toast('已清空内容并恢复默认参数。');
}
function clearReferences(){missingReferences=0;invalidateHandoff();stopFollowingReference();referenceRevision++;previewSource=false;releaseReferences(references);references=[];drawing=false;editMask=null;}
function releaseReferences(items){for(const ref of items){if(ref.ownedURL)URL.revokeObjectURL(ref.url);}}
function setEditSource(work,{followDimensions=true}={}){if(work.mime==='image/gif'){toast('请上传静态参考图来生成新动图；GIF 文件不能直接作为参考图。');return false;}clearReferences();const size=dimensions(work.size);references=[{id:crypto.randomUUID(),name:work.title,url:work.image,mime:work.mime||'image/jpeg',ratio:work.ratio,width:size?.width||0,height:size?.height||0,fileBytes:work.fileBytes,sourceWorkId:work.live?work.id:null}];previewSource=true;if(followDimensions)syncPrimaryDimensions();return true;}
function reuseDescription(work,reuseParameters=true){
  const removed=references.length||missingReferences;
  pendingDraft=null;setPrompt(work.prompt);clearReferences();
  if(reuseParameters){
    quality=work.quality;complexity=work.complexity||'high';
    setModel(work.model||selectedModel);reuseMedia(work);
    restoreSizeChoice(work.ratio,resolution,work.mime==='image/gif'?null:dimensions(work.size));
  }
  closeDialog();route='create';location.hash='create';renderWorkspace();
  toast(removed?`已复用描述，已清除 ${removed} 张旧参考图与涂选；需要时请重新添加。`:'描述已填入，可继续调整并添加参考图。');
}
function reuseMedia(work){outputFormat=work.mime==='image/gif'&&supportsGif(selectedModel)?'gif':'jpeg';if(outputFormat==='gif'){frameCount=Math.min(16,Math.max(2,work.requestedFrameCount||work.frameCount||9));frameDurationMs=work.frameDurationMs||200;}}
function formatPicker(){if(!supportsGif(selectedModel))return '';return `<div class="format-picker" role="group" aria-label="输出格式"><button data-option="outputFormat" data-value="jpeg" aria-pressed="${outputFormat==='jpeg'}" ${busy||referenceLoading?'disabled':''}>静态图片</button><button data-option="outputFormat" data-value="gif" aria-pressed="${outputFormat==='gif'}" ${busy||referenceLoading?'disabled':''} title="生成循环播放的 GIF 动图">GIF 动图</button></div>`;}
function gifControls(context){return `<section class="settings-block gif-settings" aria-label="GIF 参数"><div class="setting-label">GIF 动画<span>自动选择帧尺寸</span></div><div class="settings-row"><div><label for="gif-frames-${context}" class="setting-label">帧数</label><input class="select-control" type="number" id="gif-frames-${context}" data-gif="frames" min="2" max="16" step="1" inputmode="numeric" value="${Number.isFinite(frameCount)?frameCount:''}"><p class="small muted">2–16 帧</p></div><div><label for="gif-delay-${context}" class="setting-label">每帧时长 · 毫秒</label><input class="select-control" type="number" id="gif-delay-${context}" data-gif="duration" min="20" max="2000" step="10" inputmode="numeric" value="${Number.isFinite(frameDurationMs)?frameDurationMs:''}"><p class="small muted">数值越小，播放越快</p></div></div><p class="style-explanation">尺寸由模型按帧数和数量自动选择。支持静态参考图，不支持涂选区域。</p></section>`;}
function referencesHTML(){if(!references.length)return '';return `<section class="reference-list" aria-label="参考图列表"><div class="reference-heading"><span>参考图 ${references.length} / ${MAX_REFERENCE_IMAGES}</span><small>${route==='edit'?'第 1 张为编辑主图':'按顺序作为参考'}</small></div><div class="reference-grid" tabindex="0" aria-label="参考图缩略图，可左右滚动">${references.map((ref,index)=>`<div class="reference-item"><button class="reference-preview" data-action="reference-primary" data-id="${ref.id}" title="${index===0?'第 1 张参考图':'设为第 1 张参考图'}" ${busy||referenceLoading?'disabled':''}><img src="${ref.url}" alt="参考图 ${index+1}：${esc(ref.name)}"><span>${index===0&&route==='edit'?'主图':index+1}</span></button><button class="reference-remove" data-action="remove-upload" data-id="${ref.id}" aria-label="移除参考图 ${index+1}：${esc(ref.name)}" ${busy||referenceLoading?'disabled':''}>${icon('close')}</button><p title="${esc(ref.name)}">${esc(ref.name)}</p></div>`).join('')}</div>${references.length>1?`<p class="reference-help">左右滑动查看 · 点击图片可设为第 1 张</p>`:''}</section>`;}

function workNavigation(w,context='preview'){
  const selection=workSelection(state.works,w.id);if(selection.items.length<2)return '';
  return `<div class="work-navigation" aria-label="图片切换"><button class="icon-btn previous-work" id="${context}-previous-work" data-action="previous-work" aria-label="上一张图片" ${busy||selection.index===0?'disabled':''}>${icon('chevron')}</button><span aria-live="polite">${selection.grouped?'本组 ':''}${selection.index+1} / ${selection.items.length}</span><button class="icon-btn" id="${context}-next-work" data-action="next-work" aria-label="下一张图片" ${busy||selection.index===selection.items.length-1?'disabled':''}>${icon('chevron')}</button></div>`;
}
function keepSelectedVisible(){const list=document.querySelector('.batch-thumbnails'),selected=list?.querySelector('[aria-pressed="true"]');if(list&&selected){const top=selected.offsetTop-list.offsetTop;if(top<list.scrollTop)list.scrollTop=top;else if(top+selected.offsetHeight>list.scrollTop+list.clientHeight)list.scrollTop=top+selected.offsetHeight-list.clientHeight;}}
function selectWork(id){if(busy||referenceLoading||!state.works.some(w=>w.id===id))return;selectedId=id;previewSource=false;drawing=false;refreshPreview();}

function moveWork(direction){if(busy||selectedId===null)return;const id=stepWork(state.works,current().id,direction);if(!id||id===selectedId)return;const viewer=modal.open&&modal.dataset.viewer==='works';if(viewer){selectedId=id;showImage(id);const control=document.getElementById(direction<0?'viewer-previous-work':'viewer-next-work');if(!control?.disabled)control?.focus({preventScroll:true});}else{selectWork(id);const control=document.getElementById(direction<0?'preview-previous-work':'preview-next-work');if(!control?.disabled)control?.focus({preventScroll:true});}}
function showImage(id){const w=id==='uploaded-reference'?uploadWork():state.works.find(w=>w.id===id)||current();if(w.live)selectedId=w.id;openDialog(esc(w.title),`${w.live?`<div class="image-viewer-nav">${workNavigation(w,'viewer')}</div>`:''}<div class="viewer-image" data-image-view><img data-preview-image src="${esc(w.image)}" alt="${esc(w.title)}">${imageFailureHTML(icon)}</div><p class="dialog-copy">${esc(w.prompt)}</p>${w.live?`<dl class="work-details">${w.mime==='image/gif'?`<div><dt>动画信息</dt><dd>${esc(animationSummary(w))}</dd></div>`:''}${w.referenceCount?`<div><dt>参考图片</dt><dd>${w.referenceCount} 张</dd></div>`:''}<div><dt>生成模型</dt><dd>${esc(w.model||'未记录')}</dd></div><div><dt>生成质量</dt><dd>${esc(w.quality)}</dd></div>${w.complexity?`<div><dt>思考强度</dt><dd>${({low:'低',medium:'中',high:'高'})[w.complexity]||esc(w.complexity)}</dd></div>`:''}</dl>`:''}<p class="small muted"><span data-image-status="${w.sample?'示例作品':w.live?'已保存':'上传原图'}">${w.sample?'示例作品':w.live?'已保存':'上传原图'}</span> · ${esc(w.ratio)}${Number.isFinite(w.fileBytes)?' · '+formatBytes(w.fileBytes):''}${w.size?' · '+esc(prettySize(w.size))+' 像素':''}</p><div class="dialog-actions">${w.live?`<button class="btn" data-action="${w.shared?'square-unshare':'square-share'}" data-id="${w.id}">${w.shared?'撤回分享':'分享到广场'}</button>`:''}<button class="btn" data-action="use-work" data-id="${w.id}">${icon('copy')}复用描述</button><button class="btn" data-action="edit-work" data-id="${w.id}">${icon('edit')}编辑图片</button><button class="btn ink" data-action="download" data-id="${w.id}">${icon('download')}下载图片</button></div>`,'dialog-image');if(w.live)modal.dataset.viewer='works';}
function updateSizeSummary(){scheduleDraftSave();syncDimensionInputs();document.querySelectorAll('[data-generation-count]').forEach(el=>{el.textContent=quantitySummary();});document.querySelectorAll('[data-cost-estimate]').forEach(el=>{el.textContent=community.estimateHint(selectedModel,requestedSize(),Object.keys(qualityLabels).find(k=>qualityLabels[k]===quality)||'low',outputFormat);});const model=selectedCapability(),error=model?currentSizeError():'';if(model&&ratio==='custom'){document.querySelectorAll('select[data-option=resolution]').forEach(el=>{el.innerHTML=resolutionChoices(model);});document.querySelectorAll('.ratio-current').forEach(el=>{el.textContent='自定义尺寸 · 当前比例 '+(ratioOf(requestedSize())||'待填写');});}document.querySelectorAll('[data-size-summary]').forEach(el=>{el.textContent=sizeSummary();el.classList.toggle('danger',Boolean(error));});const quantityError=countError(count);document.querySelectorAll('[data-count-error]').forEach(el=>el.textContent=quantityError);const button=document.querySelector('.generate-btn');if(button)button.disabled=busy||referenceLoading||(dimensionLoading&&outputFormat!=='gif')||taskCenter.snapshot().activeCount>=3;}
function updateParameters(){const focused=document.activeElement?.id;document.querySelectorAll('.parameters').forEach(el=>{el.outerHTML=parameters(el.closest('dialog')?'sheet':'main');});const summary=document.querySelector('.parameter-summary');if(summary){document.getElementById('summary-ratio').textContent=outputFormat==='gif'?'GIF · 自动尺寸':ratio==='custom'?'自定义':ratio;document.getElementById('summary-quality').textContent=quality;document.getElementById('summary-count').textContent=countError(count)?'数量待设置':count+(outputFormat==='gif'?' 段':' 张');}enhanceSelects(document);updateSizeSummary();if(focused){const target=document.getElementById(focused),closed=target?.closest('details:not([open])');(closed?.querySelector('summary')||target)?.focus({preventScroll:true});}}
function nowText(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date());}
function setupCanvas(){
  const placeholder=document.getElementById('mask'),sourceId=references[0]?.id;
  if(!placeholder||!drawing||!sourceId)return;
  // 保留主图对应的画布，预览重绘不重建选区像素。
  if(editMask?.sourceId!==sourceId)editMask={sourceId,canvas:placeholder,ready:false};
  const c=editMask.canvas,img=document.querySelector('.preview-image');
  if(c!==placeholder)placeholder.replaceWith(c);
  const size=()=>{if(!img.isConnected||editMask?.canvas!==c||editMask.ready||!img.naturalWidth||!img.naturalHeight)return;c.width=img.naturalWidth;c.height=img.naturalHeight;editMask.ready=true;};
  size();if(!editMask.ready)img.addEventListener('load',size,{once:true});
  const ctx=c.getContext('2d');let down=false;
  function position(e){const r=c.getBoundingClientRect();return [(e.clientX-r.left)/r.width*c.width,(e.clientY-r.top)/r.height*c.height];}
  c.onpointerdown=e=>{if(busy||!editMask?.ready)return;invalidateHandoff();down=true;c.setPointerCapture(e.pointerId);const [x,y]=position(e);ctx.beginPath();ctx.moveTo(x,y);paint(e);};
  function paint(e){if(!down)return;const [x,y]=position(e);ctx.strokeStyle='rgba(184,51,106,0.48)';ctx.lineWidth=brushSize*c.width/c.getBoundingClientRect().width;ctx.lineCap='round';ctx.lineJoin='round';ctx.lineTo(x,y);ctx.stroke();ctx.beginPath();ctx.moveTo(x,y);}
  c.onpointermove=paint;c.onpointerup=()=>{down=false;};c.onpointercancel=()=>{down=false;};
}
async function copyText(text){try{await navigator.clipboard.writeText(text);toast('已复制');}catch{openDialog('复制内容',`<div class="form-field"><label for="copy-content">长按或选中复制</label><input id="copy-content" readonly value="${esc(text)}"></div>`);document.getElementById('copy-content').select();}}
function doAction(action,button){if(action==='agent-open'){location.hash='agent';return;}if(action==='handoff-confirm'){applyFactoryHandoff();return;}if(action==='handoff-undo'){undoFactoryHandoff();return;}if(action.startsWith('opt-')){ensureStyles(['optimizer.css']);const method={'opt-open':'open','opt-start':'start','opt-cancel':'cancel','opt-apply':'apply','opt-undo':'undo'}[action];useFeature(getOptimizerReady(),getOptimizer,instance=>instance[method]?.()).catch(error=>toast(error.message));return;}if(action==='optimizer-admin-refresh'||action==='agent-admin-refresh'||action==='factory-admin-refresh'){if(apiSettings.role==='admin')useFeature(inviteAdmin,getInviteAdmin,instance=>instance.handleAction(action,button)).catch(error=>toast(error.message));return;}if(action.startsWith('factory-')){useFeature(factory,getFactory,instance=>instance.action(action,button)).catch(error=>toast(error.message));return;}if((busy||referenceLoading)&&['new','select','continue-edit','edit-work','use-work','square-reuse','use-template','remove-upload','reference-primary','edit-area','edit-whole','clear-mask'].includes(action))return;if(action==='auth-mode'){authMode=button.dataset.mode;apiSettings.error='';renderGate();return;}if(action.startsWith('square-')||action.startsWith('budget-')){community.action(action,button).catch(error=>toast(error.message));return;}if(action.startsWith('invite-')||action.startsWith('admin-account-')){if(apiSettings.role==='admin')useFeature(inviteAdmin,getInviteAdmin,instance=>instance.handleAction(action,button)).catch(error=>toast(error.message));return;}if(['preview-source','preview-result','select','previous-work','next-work','task-results','remove-upload','reference-primary','edit-whole','edit-area','clear-mask'].includes(action))invalidateHandoff();const id=button.dataset.id;switch(action){
  case 'menu':openDialog('你的创作空间',`<nav class="nav-list">${navLinks()}<a class="nav-item" href="#account" ${route==='account'?'aria-current="page"':''}>${icon('settings')}账户设置</a></nav><button class="btn wide" data-action="logout">${icon('lock')}退出空间</button>`,'menu-dialog');break;
  case 'tasks':openTasks();break;
  case 'task-refresh':taskCenter.refresh();break;
  case 'task-cancel':cancelAnalysisTask(button.dataset.id,button);break;
  case 'task-results':showTaskResults(button.dataset.id);break;
  case 'retry-session':initialize();break;
  case 'retry-image':retryImage(button);break;
  case 'editor-pane':setEditorPane(button.dataset.pane);break;
  case 'preview-source':previewSource=true;drawing=false;refreshPreview();break;
  case 'preview-result':previewSource=false;drawing=false;refreshPreview();break;
  case 'selection-mode':if(bulkBusy)return;selectionMode=!selectionMode;selectedWorks.clear();renderLibrary();break;
  case 'select-work':toggleWorkSelection(id);break;
  case 'select-all':if(bulkBusy)return;selectedWorks=selectedWorks.size===filteredWorks().length?new Set():new Set(filteredWorks().map(w=>w.id));updateSelection();break;
  case 'bulk-favorite':case 'bulk-unfavorite':case 'bulk-download':bulkAction(action.slice(5));break;
  case 'bulk-delete':if(!selectedWorks.size||bulkBusy)return;openDialog(`删除选中的 ${selectedWorks.size} 张作品？`,`<p class="dialog-copy">所选作品及原图会从你的账户删除，已分享的图片也会从广场撤回。</p><div class="dialog-actions"><button class="btn" data-action="close-modal">取消</button><button class="btn ink" data-action="bulk-confirm-delete">确认删除</button></div>`);break;
  case 'bulk-confirm-delete':closeDialog();bulkAction('delete');break;
  case 'restore-draft':recoverDraft();break;
  case 'discard-draft':forgetDraft();renderWorkspace();break;
  case 'forget-references':invalidateHandoff();missingReferences=0;updateDraftNotice();saveDraft();break;
  case 'logout':logout();break;
  case 'refresh-models':refreshModels();break;
  case 'close-modal':closeDialog();break;
  case 'clear-prompt':setPrompt('');syncPrompt();document.getElementById('prompt').value='';document.getElementById('prompt').focus();break;
  case 'upload':document.getElementById('upload').click();break;
  case 'remove-upload':{if(busy||referenceLoading)return;const index=references.findIndex(item=>item.id===id);if(index>=0){const [removed]=references.splice(index,1);if(removed.ownedURL)URL.revokeObjectURL(removed.url);if(index===0){editMask=null;drawing=false;if(references.length)syncPrimaryDimensions();else stopFollowingReference();}previewSource=route==='edit'&&references.length>0;renderWorkspace();}break;}
  case 'reference-primary':{if(busy||referenceLoading)return;const index=references.findIndex(item=>item.id===id);if(index>0){references.unshift(...references.splice(index,1));editMask=null;drawing=false;previewSource=route==='edit';syncPrimaryDimensions();renderWorkspace();const referenceStrip=document.querySelector('.reference-grid');if(referenceStrip)referenceStrip.scrollLeft=0;toast('已设为第 1 张参考图，原选区已清除。');}break;}
  case 'parameters':openDialog('创作参数',parameters('sheet')+`<div class="dialog-actions"><button class="btn primary wide" data-action="close-modal">完成</button></div>`,'params-dialog');break;
  case 'generate':generate();break;
    case 'select':selectWork(id);break;
  case 'previous-work':moveWork(-1);break;
  case 'next-work':moveWork(1);break;
  case 'new':resetWorkspace();break;
  case 'favorite':toggleFavorite(id);break;
  case 'expand':showImage(id);break;
  case 'continue-edit':if((!previewSource||!references.length)&&!setEditSource(current()))return;setPrompt('保留主体和构图，把光线调整得更柔和。');location.hash='edit';if(route==='edit')renderWorkspace();break;
  case 'edit-work':if(id!=='uploaded-reference'){const work=state.works.find(w=>w.id===id)||current();if(!setEditSource(work))return;selectedId=id;}pendingDraft=null;setPrompt('保留主体和构图，把光线调整得更柔和。');closeDialog();if(route==='edit')renderWorkspace();else location.hash='edit';break;
  case 'use-work':{const w=id==='uploaded-reference'?uploadWork():state.works.find(w=>w.id===id)||samples.find(w=>w.id===id);if(id!=='uploaded-reference')selectedId=id;reuseDescription(w,id!=='uploaded-reference');break;}
  case 'download':{const w=id==='uploaded-reference'?uploadWork():state.works.find(w=>w.id===id)||current();const a=document.createElement('a');a.href=w.image;a.download=`Ghost Studio-${w.title}.${mediaExtension(w)}`;document.body.appendChild(a);a.click();a.remove();toast('已开始下载图片');break;}
  case 'filter':if(bulkBusy)return;filter=button.dataset.filter;selectedWorks.clear();renderLibrary();break;
  case 'clear-search':query='';renderLibrary();break;
  case 'use-template':{pendingDraft=null;const key=button.dataset.template;const w=samples.find(w=>w.id===key);if(w){setPrompt(w.prompt);restoreSizeChoice(w.ratio,resolution);selectedId=w.id;}else{const t=templates[Number(key)];setPrompt(t[2]);restoreSizeChoice(t[3],resolution);}location.hash='create';toast('描述已填入，可以继续调整。');break;}
  case 'edit-whole':drawing=false;previewSource=true;refreshPreview();break;
  case 'edit-area':if(outputFormat==='gif'){toast('GIF 不支持涂选区域，请使用整图与参考图生成。');return;}if(!references.length){toast('请先添加要编辑的静态图片。');return;}drawing=true;previewSource=true;refreshPreview();toast('在画面上涂选想修改的区域。');break;
  case 'reference-size':if(busy||referenceLoading)return;invalidateHandoff();syncPrimaryDimensions();updateParameters();break;
  case 'clear-mask':{const c=document.getElementById('mask');if(c)c.getContext('2d').clearRect(0,0,c.width,c.height);toast('选区已清除');break;}
  case 'work-menu':{const w=state.works.find(w=>w.id===id);openDialog(esc(w.title),`<div class="stack"><button class="btn" data-action="${w.shared?'square-unshare':'square-share'}" data-id="${id}">${w.shared?'撤回广场分享':'分享到广场'}</button><button class="btn" data-action="edit-work" data-id="${id}">${icon('edit')}编辑这张图片</button><button class="btn" data-action="use-work" data-id="${id}">${icon('copy')}复用描述</button><button class="btn" data-action="download" data-id="${id}">${icon('download')}下载原图</button><button class="text-btn danger" data-action="delete-work" data-id="${id}">${icon('trash')}删除这张作品</button></div>`);break;}
  case 'delete-work':openDialog('删除这张作品？',`<p class="dialog-copy">作品及原图将从你的空间中删除。</p><div class="dialog-actions"><button class="btn" data-action="close-modal">取消</button><button class="btn ink" data-action="confirm-delete" data-id="${id}">删除作品</button></div>`);break;
  case 'confirm-delete':deleteWork(id);break;
}}
document.addEventListener('click',e=>{const action=e.target.closest('[data-action]');if(action){doAction(action.dataset.action,action);return;}const opt=e.target.closest('button[data-option]');if(opt){invalidateHandoff();if(opt.dataset.option==='outputFormat'){if(busy||referenceLoading)return;outputFormat=opt.dataset.value;if(outputFormat==='gif'){drawing=false;editMask=null;}else if(dimensionFromReference)applyPrimaryDimensions();renderWorkspace();return;}if(opt.dataset.option==='ratio')applyRatio(opt.dataset.value);updateParameters();}});
document.addEventListener('input',e=>{if(e.target.matches('#prompt,#brush-size,[data-gif],[data-dimension],[data-option]'))invalidateHandoff();if(['opt-intent','opt-candidate'].includes(e.target.id)){useFeature(getOptimizerReady(),getOptimizer,instance=>instance.input(e.target)).catch(error=>toast(error.message));return;}if(e.target.dataset.factoryField){useFeature(factory,getFactory,instance=>instance.input(e.target)).catch(error=>toast(error.message));return;}if(e.target.dataset.gif){if(e.target.dataset.gif==='frames')frameCount=e.target.valueAsNumber;else frameDurationMs=e.target.valueAsNumber;document.querySelectorAll(`[data-gif=${e.target.dataset.gif}]`).forEach(el=>{if(el!==e.target)el.value=e.target.value;});updateSizeSummary();}if(e.target.dataset.option==='count'){count=e.target.valueAsNumber;document.querySelectorAll('[data-option=count]').forEach(el=>{if(el!==e.target)el.value=e.target.value;});const summary=document.getElementById('summary-count');if(summary)summary.textContent=countError(count)?'数量待设置':count+(outputFormat==='gif'?' 段':' 张');updateSizeSummary();}if(route.startsWith('admin'))useFeature(inviteAdmin,getInviteAdmin,instance=>instance.handleInput(e.target)).catch(error=>toast(error.message));if(e.target.id==='prompt'){setPrompt(e.target.value);syncPrompt();document.getElementById('prompt-error').textContent='';}if(e.target.id==='search'){query=e.target.value;selectedWorks.clear();updateSelection();}if(e.target.id==='brush-size')brushSize=Number(e.target.value);if(e.target.dataset.dimension)editDimensionInput(e.target);});
document.addEventListener('change',e=>{const el=e.target;if(el.matches('#image-model,[data-option],[data-dimension-lock],[data-dimension]'))invalidateHandoff();if(el.dataset.dimension){editDimensionInput(el,true);return;}if(el.hasAttribute('data-dimension-lock')){toggleDimensionLock(el.checked);return;}if(el.dataset.factoryField){useFeature(factory,getFactory,instance=>instance.input(el)).catch(error=>toast(error.message));return;}if(el.hasAttribute('data-factory-config')||el.hasAttribute('data-optimizer-config')||el.hasAttribute('data-agent-config')){useFeature(inviteAdmin,getInviteAdmin,instance=>instance.handleInput(el)).catch(error=>toast(error.message));return;}if(el.dataset.selectWork){toggleWorkSelection(el.dataset.selectWork);return;}if(el.dataset.estimate){community.change(el);return;}if(el.dataset.option==='complexity'){complexity=el.value;updateParameters();}if(el.dataset.option==='ratio'){applyRatio(el.value);updateParameters();}if(el.dataset.option==='resolution'){stopFollowingReference();const previous=requestedSize();if(el.value==='custom'){if(ratio!=='custom'){lastRatio=ratio;const value=dimensions(previous);if(value)setDimensionValues(value,dimensionLock);}ratio='custom';resolution='custom';}else{ratio=presetRatio();lastRatio=ratio;resolution=el.value;}updateParameters();}if(el.dataset.option==='quality'){quality=el.value;updateParameters();}if(el.id==='image-model'){setModel(el.value);renderWorkspace();}});
async function handleFiles(files){
  if(busy||referenceLoading||!files.length)return;
  const error=referenceFilesError(files,references.length);if(error){toast(error);return;}
  invalidateHandoff();const revision=referenceRevision;referenceLoading=true;renderWorkspace();const added=[];
  try{for(const file of files){const url=URL.createObjectURL(file);try{const picture=await loadImage(url);added.push({id:crypto.randomUUID(),name:file.name,url,ownedURL:true,width:picture.naturalWidth,height:picture.naturalHeight,fileBytes:file.size,mime:file.type});}catch(error){URL.revokeObjectURL(url);throw error;}}
    if(referenceRevision!==revision){for(const item of added)URL.revokeObjectURL(item.url);return;}
    const firstUpload=references.length===0;references.push(...added);missingReferences=0;previewSource=route==='edit';if(firstUpload)syncPrimaryDimensions();toast(`已添加 ${added.length} 张参考图。`);
  }catch(error){for(const item of added)URL.revokeObjectURL(item.url);toast(error.message);}
  finally{referenceLoading=false;if(apiSettings.authenticated&&['create','edit'].includes(route))renderWorkspace();}
}
document.addEventListener('dragover',e=>{if(['create','edit','factory'].includes(route))e.preventDefault();});
document.addEventListener('drop',e=>{if(route==='factory'&&apiSettings.authenticated&&e.dataTransfer.files.length){e.preventDefault();useFeature(factory,getFactory,instance=>instance.files([...e.dataTransfer.files])).catch(error=>toast(error.message));return;}if(['create','edit'].includes(route)&&e.dataTransfer.files.length){e.preventDefault();handleFiles([...e.dataTransfer.files]);}});
document.addEventListener('paste',e=>{if(route==='factory'&&apiSettings.authenticated){const files=[...(e.clipboardData?.items||[])].filter(item=>item.type.startsWith('image/')).map(item=>item.getAsFile()).filter(Boolean);if(files.length){e.preventDefault();useFeature(factory,getFactory,instance=>instance.files(files)).catch(error=>toast(error.message));}return;}if(['create','edit'].includes(route)){const files=[...(e.clipboardData?.items||[])].filter(item=>item.type.startsWith('image/')).map(item=>item.getAsFile()).filter(Boolean);if(files.length){e.preventDefault();handleFiles(files);}}});
document.addEventListener('submit',e=>{if(e.target.id==='auth-form'){e.preventDefault();authenticateForm(e.target);}if(['account-form','budget-form'].includes(e.target.id)){e.preventDefault();community.submit(e.target);}if(['invite-batch-form','invite-add-form','invite-edit-form','api-key-form','factory-settings-form','optimizer-settings-form','agent-settings-form'].includes(e.target.id)){e.preventDefault();if(apiSettings.role==='admin')useFeature(inviteAdmin,getInviteAdmin,instance=>instance.handleSubmit(e.target)).catch(error=>toast(error.message));}});
modal.addEventListener('cancel',()=>{pendingHandoff=null;optimizer.closed();});
modal.addEventListener('close',()=>{if(!modal.open){pendingHandoff=null;optimizer.closed();}});
modal.addEventListener('click',e=>{const button=e.target.closest('[data-opt-direction]');if(button)useFeature(getOptimizerReady(),getOptimizer,instance=>instance.direction(button.dataset.optDirection)).catch(error=>toast(error.message));});
modal.addEventListener('click',e=>{if(e.target===modal){const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeDialog();}});
window.addEventListener('hashchange',navigate);
window.addEventListener('pagehide',saveDraft);
document.addEventListener('visibilitychange',()=>{if(document.hidden)saveDraft();});
navigate();
initialize();

function ratioOptions(){return apiSettings.models.find(m=>m.id===selectedModel)?.ratios||['1:1','3:2','2:3'];}
function qualityOptions(){return (apiSettings.models.find(m=>m.id===selectedModel)?.qualities||['low','medium','high']).map(q=>qualityLabels[q]);}
function modelPicker(){
  const groups=[['常用型号',false],['固定版本',true]];
  return `<div class="model-picker"><label for="image-model">图像模型</label><select id="image-model" class="select-control" ${!apiSettings.models.length?'disabled':''}>${apiSettings.models.length?groups.map(([label,snapshot])=>`<optgroup label="${label}">${apiSettings.models.filter(m=>m.snapshot===snapshot).map(m=>`<option value="${esc(m.id)}" ${selectedModel===m.id?'selected':''}>${esc(m.id)}</option>`).join('')}</optgroup>`).join(''):'<option>模型暂不可用</option>'}</select></div>${apiSettings.error?`<p class="error-inline">${esc(apiSettings.error)}</p>`:''}`;
}
function setModel(id){
  const model=apiSettings.models.find(m=>m.id===id);
  if(!model)return;
  const previous=ratio==='custom'?{width:customWidth,height:customHeight}:null;
  invalidateHandoff();selectedModel=id;
  if(outputFormat==='gif'&&!supportsGif(id))outputFormat='jpeg';
  if(!model.ratios.includes(ratio)&&!(model.customSize&&ratio==='custom'))ratio=ratio.includes('9:')||ratio==='4:5'?'2:3':'1:1';
  if(!qualityOptions().includes(quality))quality='快速';
  if(ratio==='custom')resolution='custom';else{lastRatio=ratio;if(!sizePresets(model,ratio).some(item=>item.id===resolution))resolution='standard';}
  if(dimensionFromReference&&references.length)applyPrimaryDimensions();
  else if(previous){const fitted=fitDimensions(previous.width,previous.height,model);if(fitted){applyFittedSize(fitted,model,dimensionLock);if(fitted.adjusted)dimensionNote=`已按当前模型适配为 ${fitted.width} × ${fitted.height}。`;}}
  persist();
}
function renderGate(){
  ensureStyles(['design.css']);
  closeSelectMenu();previewObserver?.disconnect();cancelAnimationFrame(previewFrame);document.body.classList.remove('workspace-view');document.documentElement.classList.remove('workspace-view');
  const registering=authMode==='register';
  app.innerHTML=`<div class="auth-shell"><header class="auth-bar">${brand()}<span class="small muted">给想象，留一个位置。</span></header><main class="main auth-main" id="main"><section class="join-layout"><div class="join-photo"><img src="assets/architecture.jpg" alt="通向大海的粉色拱门"><div class="join-photo-caption"><h2>从一句描述，到一幅画面。</h2><p>生成、修改，也和朋友分享灵感。</p></div></div><div class="join-form-wrap"><nav class="auth-tabs" aria-label="登录或注册"><button data-action="auth-mode" data-mode="login" aria-pressed="${!registering}">登录</button><button data-action="auth-mode" data-mode="register" aria-pressed="${registering}">注册账户</button></nav><h1>${registering?'为灵感安个家':'回到你的创作空间'}</h1><p class="page-sub">${registering?'凭邀请码加入，注册后即可使用全部创作功能。':'使用用户名和密码登录 Ghost Studio。'}</p><form class="join-form" id="auth-form"><div class="form-field"><label for="auth-username">用户名</label><input id="auth-username" name="username" required minlength="3" maxlength="32" pattern="[A-Za-z0-9_]{3,32}" autocomplete="username" placeholder="3–32 位字母、数字或下划线" spellcheck="false"></div>${registering?`<div class="form-field"><label for="auth-display">昵称 · 可选</label><input id="auth-display" name="displayName" maxlength="32" placeholder="分享时展示的名字" autocomplete="nickname"></div>`:''}<div class="form-field"><label for="auth-password">密码</label><input id="auth-password" name="password" type="password" required minlength="10" maxlength="128" autocomplete="${registering?'new-password':'current-password'}" placeholder="至少 10 个字符"></div>${registering?`<div class="form-field"><label for="auth-invite">邀请码</label><input id="auth-invite" name="inviteCode" required maxlength="128" autocomplete="off" placeholder="输入朋友分享的邀请码" spellcheck="false"><p class="hint">每个邀请码仅能注册一个账户，绑定后不能更换。</p></div>`:''}<p class="error-inline" id="auth-error" role="alert">${esc(apiSettings.error)}</p><button class="btn primary wide" type="submit" ${apiSettings.loading?'disabled':''}>${apiSettings.loading?'正在连接…':registering?'注册并开始创作':'登录 Ghost Studio'} ${icon('arrow')}</button></form><p class="join-foot">作品保存在你的账户中，支持跨设备登录。</p></div></section></main></div>`;
}
async function apiRequest(path,options={}){
  const epoch=authEpoch;
  let response;
  try{response=await fetch('/api/'+path,{...options,signal:options.signal||AbortSignal.timeout(30000),credentials:'same-origin',cache:'no-store',headers:{...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}});}
  catch(error){throw new Error(error.name==='TimeoutError'?'连接超时，请检查网络后重试。':'网络连接暂时不可用，请稍后重试。');}
  const data=await response.json().catch(()=>({error:{message:'服务返回了无法读取的结果，请稍后重试。'}}));
  if(epoch!==authEpoch)throw new Error('登录状态已更新，请重新操作。');
  if(!response.ok){if(response.status===401&&apiSettings.authenticated){resetSession();apiSettings.error='登录已失效，请重新登录。';render();}const error=new Error(data.error?.message||'操作失败，请稍后重试。');error.code=data.error?.code;error.status=response.status;throw error;}
  return data;
}
function resetSession(){agentStudio?.reset();document.body.classList.remove('agent-view');invalidateHandoff();pendingHandoff=null;workspaceRoute='create';saveDraft();draftOwner=null;pendingDraft=null;draftBaseline='';draftNotice='';missingReferences=0;prompt=architecturePrompt;promptRevision++;ratio=lastRatio='3:2';resolution='standard';setDimensionValues({width:1536,height:1024});quality='快速';count=1;complexity='high';selectedModel='';outputFormat='jpeg';frameCount=GIF_DEFAULTS.frameCount;frameDurationMs=GIF_DEFAULTS.frameDurationMs;draftMode='create';authEpoch++;bootState='ready';apiSettings={authenticated:false,role:null,user:null,enabled:false,models:[],loading:false,error:''};taskCenter.stop();state.works=[];selectedWorks.clear();selectionMode=false;latestSubmission=null;busy=false;referenceLoading=false;bulkBusy=false;clearReferences();community.reset();inviteAdmin?.reset();factory?.reset();optimizer.reset();selectedId='architecture';closeDialog();}
function renderBoot(){ensureStyles(['design.css']);closeSelectMenu();document.body.classList.remove('workspace-view');document.documentElement.classList.remove('workspace-view');app.innerHTML=`<div class="boot-shell"><header>${brand()}</header><main id="main" class="boot-content" role="status">${bootState==='unavailable'?`<h1>暂时无法连接</h1><p>${esc(apiSettings.error||'请检查网络后重试。')}</p><button class="btn" data-action="retry-session">${icon('refresh')}重新连接</button>`:`<div class="spinner"></div><h1>正在进入创作空间</h1><p>加载你的账户与作品…</p>`}</main></div>`;}

async function loadWorks(){
  const revision=worksRevision,works=[];let cursor;
  do{const page=await apiRequest('works'+(cursor?'?cursor='+encodeURIComponent(cursor):''));works.push(...page.works);cursor=page.cursor;}while(cursor);
  if(revision!==worksRevision)return loadWorks();
  state.works=works.sort(compareWorks);
  if(selectedId!==null&&!state.works.some(w=>w.id===selectedId))selectedId=state.works[0]?.id||'architecture';
}
async function loadWorkspace(){
  const epoch=authEpoch;apiSettings.authenticated=true;apiSettings.loading=true;
  const results=await Promise.allSettled([apiRequest('config'),loadWorks(),community.refreshBudget()]);
  if(epoch!==authEpoch||!apiSettings.authenticated)return;
  apiSettings.loading=false;bootState='ready';
  if(results[0].status==='fulfilled'){
    const data=results[0].value;apiSettings={...apiSettings,...data,loading:false,error:''};
  }else{apiSettings.enabled=false;apiSettings.error=results[0].reason.message;}
  if(results[1].status==='rejected')toast(results[1].reason.message);
  prepareAccountDraft();
  if(route==='edit'&&!pendingDraft&&!missingReferences&&!references.length&&selectedId!==null&&current().mime!=='image/gif')setEditSource(current());
  render();await taskCenter.start();
  if(epoch!==authEpoch||latestSubmission||selectedId===null)return;
  const task=taskCenter.snapshot().tasks.find(task=>task.kind==='image'&&!task.projectId&&activeTask(task));
  if(task){selectedId=null;previewSource=false;drawing=false;latestSubmission={id:task.id,selection:null,referenceRevision};refreshPreview();}
}
async function initialize(){
  bootState='checking';apiSettings.error='';renderBoot();
  try{const session=await apiRequest('session');if(session.authenticated){if(draftOwner&&draftOwner!==session.user.id)resetSession();apiSettings.role=session.role;apiSettings.user=session.user;await loadWorkspace();}else{resetSession();renderGate();}}
  catch(error){bootState='unavailable';apiSettings.loading=false;apiSettings.error=location.protocol==='file:'?'请通过网站地址打开，或启动后端服务。':error.message;renderBoot();}
}
async function authenticateForm(form){
  const button=form.querySelector('button[type=submit]');button.disabled=true;button.textContent=authMode==='register'?'正在注册…':'正在登录…';
  const input=Object.fromEntries(new FormData(form));if(!input.displayName)delete input.displayName;
  try{const session=await apiRequest('auth/'+authMode,{method:'POST',body:JSON.stringify(input)});authEpoch++;form.reset();apiSettings={...apiSettings,...session,error:''};bootState='checking';renderBoot();if(session.user.mustChangePassword){route='account';location.hash='account';}await loadWorkspace();}
  catch(error){const errorNode=document.getElementById('auth-error');if(errorNode)errorNode.textContent=error.message;button.disabled=false;button.textContent=authMode==='register'?'注册并开始创作':'登录 Ghost Studio';}
}
async function logout(){
  if(busy){toast('正在提交任务，请稍候。');return;}
  try{await apiRequest('session',{method:'DELETE'});resetSession();authMode='login';renderGate();}
  catch(error){toast(error.message);}
}

async function refreshModels(){
  try{const data=await apiRequest('config?refresh=1');apiSettings={...apiSettings,...data,error:''};setModel(data.models.some(m=>m.id===selectedModel)?selectedModel:data.defaultModel);render();toast(`已更新 ${data.models.length} 个图像模型。`);}
  catch(error){toast(error.message);}
}
function blobDataURL(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('图片无法读取。'));reader.readAsDataURL(blob);});}
function loadImage(url){return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('原图加载失败，请重新选择图片。'));img.src=url;});}
const REFERENCE_TARGET_BYTES = 512 * 1024;
async function encodeReference(original, limit, scale, fallback) {
  // 保留透明背景，先调编码质量，仍超出请求容量时再等比缩小。
  const canvas = document.createElement('canvas');
  for (let attempt = 0; attempt < 8; attempt++) {
    canvas.width = Math.max(1, Math.round(original.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(original.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(original, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', attempt ? 0.88 : 0.94));
    if (fallback && (!blob || blob.size >= fallback.blob.size)) return fallback;
    if (!blob) throw new Error('图片压缩失败，请换一张较小的图片。');
    if (blob.size <= limit) return {blob,width:canvas.width,height:canvas.height};
    // 不支持 WebP 编码的浏览器会返回 PNG，调节质量无效，直接按体积缩放。
    if (attempt || blob.type !== 'image/webp') scale *= Math.min(0.9, Math.sqrt(limit / blob.size) * 0.95);
  }
  throw new Error('参考图仍然过大，请换一张较小的图片。');
}
async function prepareAgentImage(file) {
  const data = await blobDataURL(file);
  const original = await loadImage(data);
  if (file.size <= REFERENCE_TARGET_BYTES) return data;
  const scale = data.length < MAX_REFERENCE_PAYLOAD ? 1 : Math.min(1, 2048 / Math.max(original.naturalWidth, original.naturalHeight));
  const {blob} = await encodeReference(original, REFERENCE_TARGET_BYTES, scale);
  return blobDataURL(blob);
}
async function prepareReferenceFile(file,original,payloadLimit){
  // 给数据 URL 前缀留出空间。普通创作与反推有足够容量时，避免只为压到 512 KiB 而损失图像细节。
  const limit=3*Math.floor((payloadLimit-24)/4);
  const source={blob:file,width:original.naturalWidth,height:original.naturalHeight};
  if(file.size<=Math.min(REFERENCE_TARGET_BYTES,limit))return source;
  const scale=file.size*4/3<MAX_REFERENCE_PAYLOAD?1:Math.min(1,2048/Math.max(source.width,source.height));
  return encodeReference(original,limit,scale,file.size<=limit?source:null);
}
async function editInput(src,selection,payloadLimit=MAX_REFERENCE_PAYLOAD){
  const response=await fetch(src,{credentials:'same-origin'});
  if(!response.ok)throw new Error('原图无法读取，请重新选择。');
  const file=await response.blob();
  if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error('参考图需要 PNG、JPEG 或 WebP 静态图片。');
  const url=src.startsWith('blob:')||src.startsWith('data:')?src:await blobDataURL(file);
  const original=await loadImage(url);
  if(!selection){
    const {blob}=await prepareReferenceFile(file,original,payloadLimit);
    return {image:blob===file&&url.startsWith('data:')?url:await blobDataURL(blob)};
  }
  const paint=await loadImage(selection);
  let scale=Math.min(1,2048/Math.max(original.naturalWidth,original.naturalHeight));
  for(let attempt=0;attempt<9;attempt++){
    const width=Math.max(1,Math.round(original.naturalWidth*scale)),height=Math.max(1,Math.round(original.naturalHeight*scale));
    const source=document.createElement('canvas');source.width=width;source.height=height;source.getContext('2d').drawImage(original,0,0,width,height);
    const mask=document.createElement('canvas');mask.width=width;mask.height=height;const ctx=mask.getContext('2d');ctx.drawImage(paint,0,0,width,height);
    const pixels=ctx.getImageData(0,0,width,height);let selected=0;
    for(let i=0;i<pixels.data.length;i+=4){const painted=pixels.data[i+3]>0;if(painted)selected++;pixels.data[i]=255;pixels.data[i+1]=255;pixels.data[i+2]=255;pixels.data[i+3]=painted?0:255;}
    if(!selected)throw new Error('请先涂选想修改的区域，或选择整图修改。');
    ctx.putImageData(pixels,0,0);
    const maskData=mask.toDataURL('image/png');
    let image=source.toDataURL('image/png');
    if(image.length+maskData.length>payloadLimit){
      const ctx=source.getContext('2d');ctx.globalCompositeOperation='destination-over';ctx.fillStyle='#ffffff';ctx.fillRect(0,0,width,height);
      image=source.toDataURL('image/jpeg',0.9);
    }
    if(image.length+maskData.length<=payloadLimit)return {image,mask:maskData};
    scale*=0.75;
  }
  throw new Error('图片仍然过大，请换一张较小的图片。');
}
async function generate(){
  if(busy||referenceLoading||pendingDraft)return;
  if(dimensionLoading&&outputFormat!=='gif'){toast('正在读取原图尺寸，请稍候。');return;}
  if(missingReferences){toast('草稿参考图未恢复，请重新选择，或在草稿提示中选择不再使用参考图。');return;}
  if(!apiSettings.enabled||!selectedModel){toast('请先刷新模型列表。');return;}
  if(!prompt.trim()){const message='先描述一下你想要的画面。';document.getElementById('prompt-error').textContent=message;focusValidationField('prompt','#prompt');toast(message);return;}
  if(countError(count)){focusValidationField('parameters','[data-option=count]');toast(countError(count));return;}
  const requested=requestedSize(),validation=currentSizeError();
  if(validation){focusValidationField('parameters',outputFormat==='gif'?'[data-gif]':'[data-dimension]');toast(validation);return;}
  const sources=references.map(item=>item.url);
  if(route==='edit'&&!sources.length){toast('请先添加要编辑的静态图片。');return;}
  const selection=route==='edit'&&drawing&&editMask?.sourceId===references[0]?.id?editMask.canvas.toDataURL('image/png'):null;
  const maskSourceId=selection?references[0].id:null;
  const input={requestId:crypto.randomUUID(),mode:sources.length?'edit':'generate',prompt:prompt.trim(),model:selectedModel,ratio:outputFormat==='gif'?'auto':ratio,size:requested,outputFormat,...(outputFormat==='gif'?{frameCount,frameDurationMs}:{}),quality:Object.keys(qualityLabels).find(q=>qualityLabels[q]===quality)||'low',count,...(selectedCapability()?.complexities?.length?{complexity}:{}),parentId:route==='edit'?references[0]?.sourceWorkId||null:null};
  if(taskCenter.snapshot().activeCount>=3){toast('已有 3 个任务执行中，完成一个后即可继续提交。');openTasks();return;}
  const epoch=authEpoch;
  invalidateHandoff();selectedId=null;previewSource=false;drawing=false;
  const submission={id:input.requestId,selection:null,referenceRevision,start:Date.now()};
  latestSubmission=submission;
  let submitted=false;
  const errorNode=document.getElementById('prompt-error');if(errorNode)errorNode.textContent='';
  busy=true;refreshPreview();updateTaskUI();
  const timer=sources.length?setInterval(updatePreviewStatus,1000):null;
  try{
    if(sources.length){
      let index=0;
      Object.assign(input,await prepareReferences(sources,selection,(src,mask,limit)=>{
        submission.progress=`正在准备参考图 ${++index} / ${sources.length}`;
        updatePreviewStatus();
        return editInput(src,mask,limit);
      }));
      submission.progress='正在上传参考图并提交任务';
      updatePreviewStatus();
    }
    if(epoch!==authEpoch)return;
    submitted=true;
    const data=await apiRequest('tasks',{method:'POST',body:JSON.stringify(input),signal:sources.length?AbortSignal.timeout(120_000):undefined});
    taskCenter.add(data.task);taskCenter.refresh();
    toast(`已提交 ${input.count} ${input.outputFormat==='gif'?'段 GIF':'张图片'}，可以继续创作。进度见右上角任务中心。`);
  }catch(error){if(epoch===authEpoch){
    if(submitted&&!error.code){
      if(sources.length){submission.progress='正在核对任务是否已提交';updatePreviewStatus();}
      await taskCenter.refresh();
      if(epoch!==authEpoch)return;
      const accepted=taskCenter.snapshot().tasks.find(task=>task.id===input.requestId);
      if(accepted){toast(accepted.state==='failed'?'已确认任务未完成，请在任务中心查看原因。':'已确认任务提交，请在任务中心查看进度与结果。');return;}
    }
    if(selection&&(!submitted||error.code)&&editMask?.sourceId===maskSourceId&&references[0]?.id===maskSourceId){drawing=true;previewSource=true;latestSubmission=null;refreshPreview();}
    const message=!submitted||error.code?error.message:'暂时未收到提交结果，请先查看任务中心，避免重复生成。';
    const el=document.getElementById('prompt-error');if(el)el.textContent=message;toast(message);
    if(submitted&&error.code)taskCenter.refresh();
  }}
  finally{clearInterval(timer);if(epoch===authEpoch){busy=false;updateTaskUI();}}

}
async function toggleFavorite(id){
  const work=state.works.find(w=>w.id===id);
  if(!work?.live){toast('生成图片后即可收藏。');return;}
  try{const data=await apiRequest('works/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({favorite:!work.favorite})});worksRevision++;Object.assign(work,data.work);render();toast(work.favorite?'已收藏':'已取消收藏');}
  catch(error){toast(error.message);}
}
async function deleteWork(id){
  try{await apiRequest('works/'+encodeURIComponent(id),{method:'DELETE'});worksRevision++;state.works=state.works.filter(w=>w.id!==id);if(selectedId===id)selectedId=state.works[0]?.id||'architecture';closeDialog();render();toast('作品已删除');}
  catch(error){toast(error.message);}
}

// 文本输入、下拉选择和绘制选区时保留方向键的原有用途。
document.addEventListener('keydown',event=>{
  if(event.defaultPrevented||event.altKey||event.metaKey||event.ctrlKey||event.shiftKey||!['ArrowLeft','ArrowRight'].includes(event.key))return;
  if(event.target.closest('input,textarea,select,[role="combobox"],[contenteditable="true"],.reference-grid'))return;
  if(modal.open?modal.dataset.viewer!=='works':!['create','edit'].includes(route)||drawing||previewSource)return;
  if(workSelection(state.works,current().id).items.length<2)return;
  event.preventDefault();moveWork(event.key==='ArrowLeft'?-1:1);
});

function taskSummary(){const snapshot=taskCenter.snapshot();return `${snapshot.activeCount} / 3 个生图${snapshot.analysisActiveCount?' · '+snapshot.analysisActiveCount+' / 1 个反推':''}${snapshot.agentActiveCount?' · '+snapshot.agentActiveCount+' 个 Agent 项目':''}`;}
function taskButtonHTML(){const snapshot=taskCenter.snapshot();return `${icon('tasks')}<span>任务中心</span><span class="task-count ${snapshot.totalActiveCount?'has-active':''}">${snapshot.activeCount} / ${snapshot.maxActive}<small>${snapshot.analysisActiveCount?' · 反推 '+snapshot.analysisActiveCount:''}${snapshot.agentActiveCount?' · Agent '+snapshot.agentActiveCount:''}</small></span>`;}

function taskRowsHTML(){
  const snapshot=taskCenter.snapshot();
  return `${snapshot.error?`<p class="error-inline" role="alert">${esc(snapshot.error)}</p>`:''}${!snapshot.tasks.length?`<div class="task-empty">${icon('create')}<h3>${snapshot.loading?'正在同步任务…':'暂时没有任务'}</h3><p>提交生图或反推任务后，就可以在这里查看进度。</p></div>`:snapshot.tasks.map(task=>`<article class="task-row"><div class="task-row-heading"><span class="task-state ${activeTask(task)?'is-running':task.state==='failed'?'is-failed':'is-done'}">${activeTask(task)?'<i class="task-dot"></i>':icon(task.state==='done'?'check':'close')}${taskLabel(task)}</span><span class="small muted">${task.kind==='agent'?'Agent 创作 · 步骤 '+esc(task.progress):task.kind==='analysis'?'图片反推':task.count+(task.outputFormat==='gif'?' 段 GIF':' 张图片')}</span></div><h3>${esc(task.prompt||'图片生成任务')}</h3><p class="task-model">${esc(task.model||'历史任务')}</p>${task.error?`<p class="task-error">${esc(task.error)}</p>`:''}${task.notice?`<p class="small muted">${esc(task.notice)}</p>`:''}<div class="task-row-footer"><time>${task.started?esc(new Date(task.started).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})):''}</time>${task.projectId?`<button class="text-btn" data-action="task-results" data-id="${task.id}">查看项目 ${icon('arrow')}</button>`:task.analysisId?`<button class="text-btn" data-action="task-results" data-id="${task.id}">查看提示词 ${icon('arrow')}</button>`:task.workIds.length?`<button class="text-btn" id="task-result-${task.id}" data-action="task-results" data-id="${task.id}">查看 ${task.workIds.length} 张结果 ${icon('arrow')}</button>`:task.canCancel?`<button class="text-btn" data-action="task-cancel" data-id="${task.id}">停止反推</button>`:activeTask(task)?'<span>刷新页面后仍可查看</span>':''}</div></article>`).join('')}`;
}
function updateTaskUI(){
  if(!apiSettings.authenticated)return;
  factory?.observe(taskCenter.snapshot().tasks);
  agentStudio?.observe(taskCenter.snapshot().tasks);
  updatePreviewStatus();
  const reset=document.querySelector('.reset-workspace');if(reset){reset.disabled=busy||referenceLoading;reset.title=reset.disabled?'正在提交或读取参考图，完成后可重置':'清空提示词、参考图和预览，恢复默认生成参数';}
  const button=document.querySelector('.task-center-button');if(button){button.innerHTML=taskButtonHTML();button.setAttribute('aria-label',`打开任务中心，${taskCenter.snapshot().totalActiveCount} 个任务执行中`);}
  const generate=document.querySelector('.generate-btn');if(generate){generate.querySelector('span').textContent=generateLabel();updateSizeSummary();}
  if(modal.open&&modal.dataset.viewer==='tasks'){
    const list=modal.querySelector('#task-list'),html=taskRowsHTML();
    if(list&&list.innerHTML!==html){const top=list.scrollTop,focus=document.activeElement?.id;list.innerHTML=html;list.scrollTop=top;if(focus)document.getElementById(focus)?.focus({preventScroll:true});}
    const counter=modal.querySelector('[data-running-count]');if(counter)counter.textContent=taskSummary();
  }
}
function openTasks(){openDialog('任务中心',`<div class="task-center-intro"><span data-running-count>${taskSummary()}</span><button class="text-btn" data-action="task-refresh">${icon('refresh')}刷新</button></div><p class="task-center-note">生图和反推任务都在这里，完成后自动保存。</p><div class="task-list" id="task-list">${taskRowsHTML()}</div>`,'task-dialog');modal.dataset.viewer='tasks';taskCenter.refresh();}
async function finishTasks(tasks){
  const epoch=authEpoch,selectionBefore=selectedId;
  try{
    if(tasks.some(task=>task.workIds.length||task.kind==='agent'&&task.model.startsWith('gpt-image')))await loadWorks();
    if(epoch!==authEpoch)return;
    if(tasks.some(task=>task.kind==='analysis')){const instance=await getFactory();if(epoch!==authEpoch)return;await instance.finished(tasks);}
    if(epoch!==authEpoch)return;
    const latest=tasks.find(task=>task.id===latestSubmission?.id);
    const work=latest?.workIds.map(id=>state.works.find(w=>w.id===id)).find(Boolean);
    if(work&&!drawing&&!busy&&(!modal.open||modal.dataset.viewer==='tasks')&&selectionBefore===latestSubmission.selection&&referenceRevision===latestSubmission.referenceRevision){selectedId=work.id;previewSource=false;refreshPreview();}
    else if(selectedId!==selectionBefore&&!drawing&&!previewSource&&!busy&&(!modal.open||modal.dataset.viewer==='tasks'))refreshPreview();
    if(route==='library'&&!bulkBusy)renderLibrary();
    const completed=tasks.filter(task=>task.state==='done'),failed=tasks.filter(task=>task.state==='failed');
    if(route!=='agent'||tasks.some(task=>!task.projectId))toast(failed.length?`${failed.length} 个任务未完成，请在任务中心查看原因。`:completed.some(task=>task.kind==='agent')?'Agent 项目已更新。':completed.some(task=>task.kind==='analysis')?'图片反推已完成，可以查看提示词并带入工作台。':`${completed.length} 个任务已完成，结果已保存到我的作品。`);
    await community.refreshBudget();
  }catch(error){if(epoch===authEpoch)toast(error.message);}
}
async function cancelAnalysisTask(id,button){button.disabled=true;try{const result=await apiRequest('prompt-factory/'+id+'/cancel',{method:'POST',body:'{}'});taskCenter.add(result);await taskCenter.refresh();toast(result.state==='done'?'反推已完成，结果已保存。':activeTask(result)?result.notice||'正在停止反推…':'已停止反推。');}catch(error){toast(error.message);}finally{button.disabled=false;}}
async function showTaskResults(id){try{const task=taskCenter.snapshot().tasks.find(task=>task.id===id);if(!task)return;if(task.projectId){closeDialog();const hash='#agent?project='+task.projectId;if(location.hash===hash)render();else location.hash=hash;return;}if(task.kind==='analysis'){closeDialog();await (await getFactory()).open(id);if(route==='factory')renderFactory();else location.hash='factory';return;}await loadWorks();const work=task.workIds.map(id=>state.works.find(w=>w.id===id)).find(Boolean);if(!work){toast('这组作品已删除。');return;}selectedId=work.id;latestSubmission=null;previewSource=false;drawing=false;closeDialog();if(route==='create')renderWorkspace();else location.hash='create';}catch(error){toast(error.message);}}
window.addEventListener('focus',()=>{if(apiSettings.authenticated)taskCenter.refresh();});
document.addEventListener('visibilitychange',()=>{if(apiSettings.authenticated)taskCenter.refresh();});

function updateSelection(){const gallery=document.getElementById('gallery');if(gallery)gallery.innerHTML=galleryContent();const toolbar=document.getElementById('bulk-toolbar');if(toolbar)toolbar.innerHTML=bulkToolbar();}
function toggleWorkSelection(id){if(bulkBusy||!selectionMode)return;if(selectedWorks.has(id))selectedWorks.delete(id);else selectedWorks.add(id);updateSelection();document.querySelector(`[data-select-work="${id}"]`)?.focus({preventScroll:true});}
async function bulkAction(action){
  if(bulkBusy||!selectedWorks.size)return;
  const works=filteredWorks().filter(work=>selectedWorks.has(work.id));if(!works.length)return;
  let processSelected,downloadArchive;
  try{({processSelected,downloadArchive}=await getBulkActions());}catch(error){toast(error.message);return;}
  const epoch=authEpoch;bulkBusy=true;renderLibrary();
  try{
    if(action==='download'){
      const blob=await downloadArchive(works);if(epoch!==authEpoch)return;
      const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`Ghost Studio-作品-${new Date().toISOString().slice(0,10)}.zip`;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);toast(`已打包 ${works.length} 张原图。`);
    }else{
      const results=await processSelected(works,async work=>{
        if(epoch!==authEpoch)throw new Error('账户已切换，操作已停止。');
        if(action==='delete')return apiRequest('works/'+work.id,{method:'DELETE'});
        return apiRequest('works/'+work.id,{method:'PATCH',body:JSON.stringify({favorite:action==='favorite'})});
      });
      if(epoch!==authEpoch)return;
      const successful=results.filter(result=>result.ok),failed=results.filter(result=>!result.ok);
      worksRevision++;
      if(action==='delete'){const deleted=new Set(successful.map(result=>result.item.id));state.works=state.works.filter(work=>!deleted.has(work.id));if(deleted.has(selectedId))selectedId=state.works[0]?.id||'architecture';}
      else for(const result of successful){const current=state.works.find(work=>work.id===result.item.id);if(current)Object.assign(current,result.value.work);}
      selectedWorks=new Set(failed.map(result=>result.item.id));
      toast(failed.length?`已处理 ${successful.length} 张，${failed.length} 张未完成，保留选中以便重试。`:`已${action==='delete'?'删除':action==='favorite'?'收藏':'取消收藏'} ${successful.length} 张作品。`);
    }
  }catch(error){if(epoch===authEpoch)toast(error.message);}
  finally{bulkBusy=false;if(epoch===authEpoch&&route==='library')renderLibrary();}
}


async function prepareFactoryImage(file){
  const error=referenceFilesError([file],0);if(error)throw new Error(error);
  const url=URL.createObjectURL(file);
  try{
    const img=await loadImage(url);if(img.naturalWidth>32768||img.naturalHeight>32768)throw new Error('原图尺寸过大，请缩小后上传。');
    const {blob,width,height}=await prepareReferenceFile(file,img,3.6*1024*1024);
    const dataURL=await blobDataURL(blob);
    const image=blob===file?url:URL.createObjectURL(blob);
    if(blob!==file)URL.revokeObjectURL(url);
    return {image,ownedURL:true,dataURL,width,height,name:file.name,mime:blob.type,fileBytes:blob.size};
  }catch(error){URL.revokeObjectURL(url);throw error;}
}
function useFactoryPrompt(value){
  if(busy||referenceLoading){toast('当前图片正在提交，请稍后再带入。');return;}
  pendingHandoff={value,epoch:authEpoch,accountId:apiSettings.user?.id};
  openDialog('替换工作台内容？',`<p class="dialog-copy">将替换当前提示词、模型、画幅、分辨率、质量和思考强度，数量改为 1 张静态图片；已有参考图${value.useReference?'将替换为工厂原图':'将清空'}，涂选将清除。${pendingDraft?'待恢复的本地草稿也将替换，可通过撤销恢复。':''}</p><p class="dialog-copy">带入后可撤销一次，恢复带入前的工作台。连续带入只保留最近一次快照；继续编辑或提交生成后不可撤销。不会自动生图。</p><div class="dialog-actions"><button class="btn" data-action="close-modal">保留工作台</button><button class="btn primary" data-action="handoff-confirm">替换并带入</button></div>`);
}
function handoffUndoHTML(){return handoffUndo?'<span>已带入 · 继续编辑或生成后不可撤销</span><button class="text-btn" data-action="handoff-undo">撤销本次带入</button>':'';}
function invalidateHandoff(){
  if(!handoffUndo)return;
  releaseReferences(handoffUndo.snapshot.references);handoffUndo=null;
  document.getElementById('handoff-undo')?.replaceChildren();
}
function workspaceSnapshot(){return {prompt,selectedModel,ratio,lastRatio,resolution,customWidth,customHeight,dimensionLock,lockedAspect,dimensionFromReference,dimensionLoading,dimensionNote,quality,complexity,count,outputFormat,frameCount,frameDurationMs,references,editMask,drawing,brushSize,previewSource,selectedId,latestSubmission,editorPane,workspaceRoute,pendingDraft,draftNotice,missingReferences,draftMode};}
function applyFactoryHandoff(){
  if(!pendingHandoff||pendingHandoff.epoch!==authEpoch||pendingHandoff.accountId!==apiSettings.user?.id||!apiSettings.authenticated){closeDialog();return;}
  if(busy||referenceLoading){toast('当前图片正在提交，请稍后再带入。');return;}
  const {value}=pendingHandoff;
  const plan=value.settings;if(!apiSettings.models.some(model=>model.id===plan.model)){toast('所选图像模型已不可用，请刷新模型列表。');return;}
  invalidateHandoff();const snapshot=workspaceSnapshot();
  // 把旧参考图和画布的所有权交给快照，避免清空工作台时释放仍可撤销的资源。
  references=[];editMask=null;pendingDraft=null;draftNotice='';missingReferences=0;
  clearReferences();setModel(plan.model);setPrompt(value.prompt);quality=qualityLabels[plan.quality];complexity=plan.complexity||'high';count=1;outputFormat='jpeg';drawing=false;editorPane='prompt';
  if(value.useReference)setEditSource({title:value.source.name,image:value.source.dataURL||value.source.image,mime:value.source.mime,fileBytes:value.source.fileBytes,size:`${value.source.width}x${value.source.height}`,ratio:value.source.width+':'+value.source.height,live:false},{followDimensions:false});
  restoreSizeChoice(plan.ratio,plan.resolution,plan.ratio==='custom'?{width:plan.width,height:plan.height}:null);
  handoffUndo={snapshot,epoch:authEpoch,accountId:apiSettings.user?.id};closeDialog();
  previewSource=false;route='create';history.replaceState(null,'','#create');renderWorkspace();window.scrollTo(0,0);
  window.dispatchEvent(new Event('studio:navigate'));
  toast('提示词已带入，可撤销本次带入；点击生成才会开始生图。');
}
function undoFactoryHandoff(){
  if(!handoffUndo)return;
  if(handoffUndo.epoch!==authEpoch||handoffUndo.accountId!==apiSettings.user?.id||!apiSettings.authenticated){invalidateHandoff();return;}
  if(busy||referenceLoading)return;
  const {snapshot}=handoffUndo;handoffUndo=null;clearReferences();setPrompt(snapshot.prompt);
  ({selectedModel,ratio,lastRatio,resolution,customWidth,customHeight,dimensionLock,lockedAspect,dimensionFromReference,dimensionNote,quality,complexity,count,outputFormat,frameCount,frameDurationMs,references,editMask,drawing,brushSize,previewSource,selectedId,latestSubmission,editorPane,workspaceRoute,pendingDraft,draftNotice,missingReferences,draftMode}=snapshot);
  if(snapshot.dimensionLoading&&dimensionFromReference)syncPrimaryDimensions();
  if(pendingDraft)draftStorage.write(draftOwner,pendingDraft);
  persist();route=workspaceRoute;history.replaceState(null,'','#'+route);renderWorkspace();window.dispatchEvent(new Event('studio:navigate'));
  document.getElementById('prompt').focus();toast('已恢复带入前的提示词、参数、参考图和编辑状态。');
}
