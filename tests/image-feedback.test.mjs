import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { updateImageFeedback, retryImage } from '../public/image-feedback.mjs';
import { createAccountHistory } from '../public/account-history.js';
import { createCommunity } from '../public/community.js';

const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
function page(t){
  const dom=new JSDOM('<main></main><dialog></dialog>',{url:'https://studio.test/'}),doc=dom.window.document;
  for(const type of ['load','error'])doc.addEventListener(type,event=>updateImageFeedback(event.target,type==='error'),true);
  doc.addEventListener('click',event=>{const button=event.target.closest('[data-action="retry-image"]');if(button)retryImage(button);});
  t.after(()=>dom.window.close());
  return {doc,event:type=>new dom.window.Event(type),openDialog:(title,body,classes='')=>{const modal=doc.querySelector('dialog');modal.className=classes;modal.innerHTML=body;modal.setAttribute('open','');}};
}

test('账户历史 GIF 缩略图及详情显示失败状态，重试恢复，已删除记录保持独立',async t=>{
  const {doc,event,openDialog}=page(t),calls=[];
  const rows=[{key:'gif',title:'GIF 生成记录',image:'/api/admin/accounts/account/images/gif',mime:'image/gif',prompt:'完整提示词',fileBytes:867569},{key:'normal',title:'正常图片',image:'/api/admin/accounts/account/images/normal',mime:'image/jpeg'},{key:'deleted',title:'已删除图片',image:null,deleted:true}];
  const history=createAccountHistory({request:async path=>{calls.push(path);return {account:{id:'account',username:'member',displayName:'测试账户'},works:rows,total:3,deletedCount:1,cursor:null};},esc,icon:()=>'',toast:()=>{},rerender:()=>doc.querySelector('main').innerHTML=history.html(),openDialog,closeDialog:()=>{}});
  doc.addEventListener('click',event=>{const button=event.target.closest('[data-action^="admin-account-history-"]');if(button)history.handleAction(button.dataset.action,button);});
  await history.open({id:'account',username:'member'});
  const cards=doc.querySelectorAll('.history-card'),thumbnail=cards[0].querySelector('img');thumbnail.dispatchEvent(event('error'));
  assert.equal(cards[0].querySelector('.image-failure').hidden,false);assert.equal(cards[0].querySelector('button'),null);assert.equal(cards[1].querySelector('.image-failure').hidden,true);assert.equal(cards[2].querySelector('img'),null);assert.match(cards[2].textContent,/原图已删除/);
  cards[0].click();const modal=doc.querySelector('dialog'),image=modal.querySelector('img');image.dispatchEvent(event('error'));
  assert.equal(modal.querySelector('.image-failure').hidden,false);assert.match(modal.querySelector('.history-prompt').textContent,/完整提示词/);assert.equal(modal.querySelector('[data-action=admin-account-history-next]').disabled,false);
  modal.querySelector('[data-action=retry-image]').click();assert.ok(new URL(image.src).searchParams.has('retry'));assert.equal(modal.querySelector('[data-action=retry-image]').disabled,true);
  image.dispatchEvent(event('load'));assert.equal(modal.querySelector('.image-failure').hidden,true);assert.equal(cards[0].querySelector('.image-failure').hidden,false);
  modal.querySelector('[data-action=admin-account-history-next]').click();assert.equal(modal.querySelector('.image-failure').hidden,true);
  modal.querySelector('[data-action=admin-account-history-next]').click();assert.equal(modal.querySelector('img'),null);assert.equal(modal.querySelector('.image-failure'),null);assert.match(modal.textContent,/原图已删除/);assert.equal(calls.length,1);
});

test('分享列表与详情复用失败提示，保留提示词操作且不会自动发布或撤回',async t=>{
  const {doc,event,openDialog}=page(t),calls=[];
  const post={id:'post-one',title:'分享图片',image:'/api/square/assets/post-one',prompt:'保留描述',fileBytes:100,author:'测试作者',canUnshare:true};
  const community=createCommunity({request:async(path,options)=>{calls.push({path,options});return {posts:[post],cursor:null};},esc,icon:()=>'',toast:()=>{},openDialog,closeDialog:()=>{},rerender:()=>doc.querySelector('main').innerHTML=community.squareHTML(),getUser:()=>({role:'member'}),getModels:()=>[],getWorks:()=>[],onReuse:()=>{}});
  await community.action('square-refresh',{dataset:{}});
  const card=doc.querySelector('.square-image');card.querySelector('img').dispatchEvent(event('error'));assert.equal(card.querySelector('.image-failure').hidden,false);assert.equal(card.querySelector('button'),null);
  await community.action('square-detail',card);const modal=doc.querySelector('dialog');modal.querySelector('img').dispatchEvent(event('error'));
  assert.equal(modal.querySelector('.image-failure').hidden,false);assert.equal(modal.querySelector('[data-action=square-copy]').disabled,false);assert.equal(modal.querySelector('[data-action=square-reuse]').disabled,false);assert.equal(calls.length,1);assert.equal(calls[0].options,undefined);
});
