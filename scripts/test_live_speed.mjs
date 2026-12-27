import assert from 'node:assert/strict';
import {nextReadingTarget,createLiveRoutePolicy,stableBatchMarker,parseStableBatch} from '../web_app/js/translation-reliability.js';
import {translatePageOffline} from '../web_app/js/translator-offline.js';
const indices=[...Array(56).keys()], completed=new Set([0,1,2]);
assert.equal(nextReadingTarget(indices,20,5,i=>!completed.has(i),true),20);
assert.equal(nextReadingTarget(indices,50,5,i=>!completed.has(i),true),50);
assert.equal(nextReadingTarget(indices,55,3,i=>i<40,true),0);
assert.equal(nextReadingTarget(indices,55,3,i=>i<40,false),undefined);
let now=0;
const route=createLiveRoutePolicy({now:()=>now});
assert.equal(route.timeout(true),12000);
assert.equal(route.timeout(false),35000);
route.failed('worker',{code:'TIMEOUT'},true);
assert.equal(route.available('worker',true),false);
assert.equal(route.available('worker',false),true);
assert.equal(route.available('other',true),true);
now=60000;
assert.equal(route.available('worker',true),true);
route.failed('worker',{status:429},true);
assert.equal(route.available('worker',true),true); // explicit retry-after retained
const originalFetch=globalThis.fetch,nav=Object.getOwnPropertyDescriptor(globalThis,'navigator');
try{
 Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
 let worker=0, direct=0;
 globalThis.fetch=async(url,opts)=>{
   if(url==='https://slow.invalid/translate'){worker++;return new Response('unavailable',{status:503});}
   if(String(url).startsWith('https://translate.googleapis.com/')){direct++;return Response.json([[['ฉันจะไป']]]);}
   throw Error('unexpected external call: '+url);
 };
 const make=original=>({id:original,xmin:10,ymin:10,xmax:250,ymax:200,thai:'',original});
 const opts={sourceLang:'en',tone:'natural',decodedImage:{naturalWidth:400,naturalHeight:800},workerUrl:'https://slow.invalid',liveRead:true};
 for(const t of ['I will go.','I must go.','I want to go.']){
   const r=await translatePageOffline(null,{...opts,resume:{ready:[],missing:[make(t)]}});
   assert.equal(r.bubbles[0].thai,'ฉันจะไป');
   assert.equal(r.translationFallback,true);
 }
 assert.equal(worker,1);assert.equal(direct,3); // no repeated failed Worker route in this session
 const r=await translatePageOffline(null,{...opts,liveRead:false,resume:{ready:[],missing:[make('They will go.')]}});
 assert.equal(worker,2);assert.equal(r.bubbles.length,1); // no global disabling of quality/background route
 const batches=[];
 globalThis.fetch=async(url,opts)=>{
   assert.equal(url,'https://fast.invalid/translate');
   const body=JSON.parse(opts.body);
   batches.push(body.items.length);
   return Response.json({model:'gtx-web',translations:body.items.map(()=> 'ฉันจะไป')});
 };
 const progress=[];
 const lines=Array.from({length:20},(_,i)=>({...make('I will go '+(i+1)),ymin:i*30,ymax:i*30+28}));
 const batch=await translatePageOffline(null,{...opts,workerUrl:'https://fast.invalid',resume:{ready:[],missing:lines},onCheckpoint:d=>progress.push(d.ready.length)});
 assert.deepEqual(batches.sort((a,b)=>b-a),[8,8,4]);
 assert.equal(batch.bubbles.length,20);
 assert.ok(progress.some(n=>n>0&&n<20),JSON.stringify(progress));
 assert.equal(Math.max(...progress),20);
 const directCalls=[];
 globalThis.fetch=async(url,opts)=>{
   if(url==='https://stable.invalid/translate')return new Response('unavailable',{status:503});
   const q=new URL(url).searchParams.get('q');directCalls.push(q);
   const marker=q.match(/\[\[\[\d+\]\]\]/)?.[0];
   if(marker)return Response.json([[['สวัสดี'+marker+'ฉันจะไม่ไป'+marker+'พรุ่งนี้']]]);
   throw Error('unexpected per-item fallback: '+q);
 };
 const example=['Hello','I will not go','Tomorrow'];
 const stable=await translatePageOffline(null,{...opts,workerUrl:'https://stable.invalid',resume:{ready:[],missing:example.map(make)}});
 assert.equal(directCalls.length,1);
 assert.deepEqual(stable.bubbles.map(b=>b.thai),['สวัสดี','ฉันจะไม่ไป','พรุ่งนี้']);
 const collision=stableBatchMarker(['A 987654321','B']);
 assert.notEqual(collision,'[[[987654321]]]');
 assert.equal(parseStableBatch('สวัสดี[[[ข]]]ฉัน',collision,['Hello','I']),null);
 assert.equal(parseStableBatch('สวัสดี',collision,['Hello','I']),null);
 console.log('PASS: stable numeric batch marker, one request for three lines, strict invalid marker rejection');
 console.log('PASS: visible-page priority, 35s→12s foreground timeout, 3→1 failed Worker attempts, partial Thai delivery before full 20 lines');
}finally{
 globalThis.fetch=originalFetch;
 if(nav)Object.defineProperty(globalThis,'navigator',nav);
}
