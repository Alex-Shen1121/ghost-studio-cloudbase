import { analysisPrompt } from '../public/prompt-format.mjs';
// 仅供界面预览和自动测试使用，不冒充真实模型输出。
export const factoryFixture={
  id:'layout-analysis-0001',kind:'analysis',state:'done',started:1793970000000,completed:1793970015000,model:'gpt-6-luna',effort:'max',analysisId:'layout-analysis-0001',workIds:[],count:0,prompt:'布局示例 · 建筑画面反推',error:null,
  source:{name:'建筑参考示例.jpg',width:1536,height:1024,mime:'image/jpeg',fileBytes:395000,image:'/assets/architecture.jpg'},
  notes:{goal:'建筑摄影作品',constraints:'保留粉色拱门与海面'},costUsd:.001,
  analysis:{
    title:'布局示例 · 海风经过粉色拱门',
    goal:'这是一幅强调建筑空间与度假氛围的画面。视觉重点是粉色拱门框住的蔚蓝海面，以强烈而克制的色彩关系营造安静、通透的感受。可用于建筑摄影展示或空间主题封面，这是依据画面作出的用途推测。',
    subject:'主体是一座粉色灰泥拱门建筑，门洞占据画面中轴。墙体厚实，边缘圆润，表面保留细腻、略带颗粒的材质感。左侧橄榄树枝叶伸向画面，右侧有低矮圆柱石座。画面没有人物，重点刻画墙面、石材与叶片的纹理。',
    style:'现代地中海建筑摄影，整体构图极简、明亮。暖粉色建筑与蓝色海天形成主导色彩关系，米白石材和灰绿色植物作为低饱和辅助色。保留自然材质细节，避免过强锐化与油亮塑料质感。',
    shot:'中远景，接近平视的正面机位，以拱门形成框景。画面保持均衡，海平线落在门洞中下部。前景地面、中景建筑与远处海天清晰可辨，景深较深。视觉上接近广角建筑摄影，具体焦段与光圈无法从图片确认。',
    setting:'场景位于临海露台。前景为浅色石灰岩地面，中景是粉色拱门、左侧橄榄树和右侧石座，背景为平静海面与少量薄云。保留空间开阔感，不加入路人、杂乱家具或标牌。图中没有可辨认的招牌和文案。',
    lighting:'温暖的自然日光从左上侧照入，拱门外缘明亮，内侧保持柔和阴影。树叶投影落在石材地面上，阴影边缘有自然过渡。海面与天空提供偏冷的环境反射，整体明暗关系清楚、通透而不过曝。',
    constraints:'必须保留粉色拱门、海天背景、橄榄树与浅色地面之间的关系。保持干净构图，不增加人物、文字、水印或无关家具。出现冲突时，优先保留建筑比例和框景关系，其次是光照方向与主色调。',
    recommendations:{quality:'high',complexity:'high',resolution:'high'}
  }
};

factoryFixture.analysis.prompt = analysisPrompt(factoryFixture.analysis);
