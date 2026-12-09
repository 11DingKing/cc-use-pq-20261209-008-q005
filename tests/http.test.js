import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start } from '../serve.js';
import { bundle } from '../pack/bundle.js';

async function setup(t) {
  const root=await mkdtemp(join(tmpdir(),'brand-http-'));
  const directory=join(root,'out');
  const manifest=await bundle(directory);
  const station=await start({port:0,directory,file:join(root,'db.sqlite'),clock:()=>new Date('2026-12-09T08:00:00Z')});
  t.after(async()=>{await new Promise(done=>station.server.close(done));await rm(root,{recursive:true,force:true});});
  const get=path=>fetch(station.origin+path);
  const post=(path,body)=>fetch(station.origin+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  return {get,post,manifest,directory};
}

test('HTTP 公开初始页面可直接阅读并沿冻结版下载原事实',async t=>{
  const {get}=await setup(t);
  const home=await get('/');
  assert.equal(home.status,200);
  assert.match(home.headers.get('content-type'),/html/);
  const html=await home.text();
  assert.match(html,/两处网点的包装回收表现/);
  assert.match(html,/76\.0%/);
  assert.match(html,/\/public\/RECYCLE\/1/);
  const page=await (await get('/public/RECYCLE/1')).text();
  assert.match(page,/76\.0%/);
  assert.match(page,/70\.0%/);
  assert.match(page,/6\.0 个百分点/);
  assert.match(page,/当前公开/);
  const packet=await get('/api/public/RECYCLE/1?download=1');
  assert.match(packet.headers.get('content-disposition'),/RECYCLE-1.json/);
  const original=await packet.json();
  assert.equal(original.numbers.current.numerator,76);
  assert.equal(original.numbers.current.denominator,100);
  const verification=await (await get('/api/verify/RECYCLE/1')).json();
  assert.equal(verification.identical,true);
  assert.equal(verification.rows.length,4);
  const citation=await get('/api/verify/RECYCLE/1?download=1');
  assert.match(citation.headers.get('content-type'),/tab-separated-values/);
  assert.match(await citation.text(),/EAST-REUSE-2026-11\t1\t8\t20/);
  const directory=await (await get('/?metric=inspected')).text();
  assert.match(directory,/未找到符合条件/);
  assert.doesNotMatch(directory,/RECYCLE\/1/);
});

test('HTTP 中英文公开页、声明族与版次字段均可公开读取',async t=>{
  const {get}=await setup(t);
  const catalog=await (await get('/api/catalog')).json();
  assert.deepEqual(catalog.languages,{zh:'中文',en:'English'});
  const publicList=await (await get('/api/public')).json();
  assert.deepEqual(publicList.map(row=>row.id).sort(),['RECYCLE','RECYCLE_EN']);
  const enPage=await (await get('/public/RECYCLE_EN/1')).text();
  assert.match(enPage,/lang="en"/);
  assert.match(enPage,/All sites/);
  assert.match(enPage,/事实版（数据版）<\/dt><dd>1/);
  assert.match(enPage,/文案版<\/dt><dd>1/);
  assert.match(enPage,/其他语言正式版/);
  assert.match(enPage,/\/public\/RECYCLE\/1/);
  const zhPage=await (await get('/public/RECYCLE/1')).text();
  assert.match(zhPage,/lang="zh-CN"/);
  assert.doesNotMatch(zhPage,/All sites/);
  const family=await (await get('/api/family/RECYCLE')).json();
  assert.equal(family.members.length,2);
  assert.deepEqual(family.members.map(m=>m.view.statement.lang).sort(),['en','zh']);
  assert.ok(family.members.every(m=>m.status[0].factVersion===1));
  const enPacket=await (await get('/api/public/RECYCLE_EN/1?download=1')).json();
  assert.equal(enPacket.family,'RECYCLE');
  assert.equal(enPacket.lang,'en');
  assert.equal(enPacket.changeKind,'facts');
  assert.equal(enPacket.numbers.factVersion,1);
  assert.equal(enPacket.numbers.textVersion,1);
  const englishOnly=await (await get('/api/public?lang=en')).json();
  assert.equal(englishOnly.length,1);
  assert.equal(englishOnly[0].id,'RECYCLE_EN');
});

test('HTTP 更正标注公开页待复核，旧公开凭证不改变',async t=>{
  const {get,post}=await setup(t);
  const initial=(await (await get('/api/public/RECYCLE/1')).json()).packet;
  const correction={actor:'LIN',request:'REQ-1',site:'EAST',metric:'reuse',period:'2026-11',
    revision:2,numerator:4,denominator:20,document:'EAST-REUSE-2026-11',summary:'模拟修订'};
  const update=await post('/api/sources',correction);
  assert.equal(update.status,200);
  assert.equal((await update.json()).current,2);
  const page=await (await get('/public/RECYCLE/1')).text();
  assert.match(page,/材料更新 · 待复核/);
  assert.match(page,/76\.0%/);
  const old=await (await get('/api/public/RECYCLE/1')).json();
  assert.deepEqual(old.packet,initial);
  assert.equal(old.status,'recheck');
  const revised=await (await get('/api/work/RECYCLE')).json();
  assert.equal(revised.facts.current.perMille,720);
  assert.equal(revised.needsRecheck,true);
  const impact=await (await get('/api/impact?site=EAST&metric=reuse&period=2026-11&revision=1')).json();
  assert.equal(impact.current,2);
  assert.equal(impact.published[0].id,'RECYCLE');
  const coverage=await (await get('/api/collection?period=2026-11')).json();
  assert.equal(coverage.totals.missing,5);
  const selected=await (await get('/api/register?metric=reuse')).json();
  assert.equal(selected.entries[0].perMille,760);
  assert.equal(selected.entries[0].status,'recheck');
});

test('正常坏输入不会进入业务状态或错误发布',async t=>{
  const {get,post}=await setup(t);
  for(const [url,error] of [
    ['/api/missing','path'],['/api/public/UNKNOWN/1','reference'],
    ['/api/public/RECYCLE/9','not-published'],['/api/work/UNKNOWN','reference'],
    ['/api/family/UNKNOWN','reference'],
    ['/api/impact?site=EAST&metric=reuse&period=2026-11&revision=99','missing-source'],
  ]) {
    const response=await get(url);
    assert.equal(response.status,404);
    assert.equal((await response.json()).code,error);
  }
  const invalid=await get('/api/public/RECYCLE/0');
  assert.equal(invalid.status,422);
  const denied=await post('/api/work/RESPONSE/propose',{actor:'LIN',request:'REQ-1'});
  assert.equal(denied.status,403);
  assert.equal((await denied.json()).code,'desk-role');
  const form=await post('/api/sources',null);
  assert.equal(form.status,400);
  const missing=await post('/api/measure',{metric:'unknown',scope:['EAST'],period:'2026-11'});
  assert.equal(missing.status,404);
  assert.equal((await (await get('/api/work')).json()).epoch,0);
  assert.equal((await (await get('/api/public')).json()).length,2);
  assert.equal((await (await get('/api/public?lang=zh')).json()).length,1);
});

test('构建清单中每个真实脚本、引用及服务端入口对应',async t=>{
  const {get,manifest,directory}=await setup(t);
  const starter=await (await get('/')).text();
  const whole=await (await get('/?mode=full')).text();
  assert.ok(starter.includes(manifest.start));
  assert.ok(whole.includes(manifest.full));
  const split=manifest.chunks.find(row=>row.name===manifest.start);
  const full=manifest.chunks.find(row=>row.name===manifest.full);
  assert.ok(split.bytes<full.bytes*0.5);
  assert.ok(split.dynamic.length>=2);
  assert.equal(full.dynamic.length,0);
  for(const artifact of manifest.chunks) {
    const fetched=await get('/assets/'+artifact.name);
    assert.equal(fetched.status,200);
    assert.match(fetched.headers.get('cache-control'),/immutable/);
    assert.match(fetched.headers.get('content-type'),/javascript/);
    const bytes=Buffer.from(await fetched.arrayBuffer());
    assert.equal(bytes.length,artifact.bytes);
    assert.deepEqual(bytes,await readFile(join(directory,artifact.name)));
  }
  const css=await get('/assets/'+manifest.css);
  assert.equal(css.status,200);
  assert.match(css.headers.get('content-type'),/text\/css/);
  assert.equal((await get('/assets/unknown.js')).status,404);
});
