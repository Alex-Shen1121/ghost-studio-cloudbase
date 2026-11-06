// 仅供本地界面检查，不写入任何真实账户或生成记录。
export const accountHistoryFixture = {
  account:{id:'preview-new-user-0001',username:'friend_one',displayName:'朋友示例一',disabled:false},total:6,deletedCount:1,cursor:null,
  works:Array.from({length:6},(_,i)=>({key:'layout-image-'+i,id:'preview-work-000'+i,title:'布局示例 · '+(i%2?'一束午后的光':'海风经过的地方'),prompt:i%2?'钴蓝色透明玻璃花瓶，插着两枝橙红色马蹄莲，旁边一颗柠檬。浅杏粉背景，阳光与玻璃折射，细腻的静物摄影。':'一座面朝大海的粉色拱门建筑，午后阳光，橄榄树的影子落在石灰岩地面上。极简构图，真实建筑摄影，安静而梦幻。',image:i===5?null:i%2?'/assets/still-life.jpg':'/assets/architecture.jpg',deleted:i===5,model:i<4?'gpt-image-2.6-sunburst':'gpt-image-2.5-flare',quality:'精细',qualityCode:'high',complexity:i<4?'high':'',size:i%2?'1600x2000':'2016x1344',ratio:i%2?'4:5':'3:2',mime:'image/jpeg',fileBytes:396000+i*9122,timestamp:Date.UTC(2026,10,6,12,30-i),batchId:'preview-history-batch-'+Math.floor(i/4),batchIndex:i%4,batchCount:i<4?4:2})),
};
