import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { start } from '../serve.js';
import { bundle } from './bundle.js';
import { observe,browserStart,viewport,network } from './monitor.js';

const FOUR_KIB=4*1024;

async function journey(browser,temp,directory,mode) {
  const station=await start({port:0,file:join(temp,mode+'.sqlite'),directory,
    clock:()=>new Date('2026-12-09T08:00:00.000Z')});
  const probe=await observe(browser);
  const {page,ready,stats}=probe;
  const phases={};
  const suffix=mode==='full'?'?mode=full':'';
  const api=async(path,body)=>body
    ? (await fetch(station.origin+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})).json()
    : (await fetch(station.origin+path)).json();
  try {
    // 冷默认公开页：412 像素、720 Kib/s 下普通单语声明读到当期比例
    await page.goto(station.origin+'/'+suffix);
    await ready('directory');
    phases.directory=await stats();
    await page.getByRole('link',{name:'Packaging recovery at our two sites'}).click();
    await ready('statement');
    phases.statement=await stats();
    assert.equal(await page.locator('.measure strong').textContent(),'76.0%');
    // 英文首版含“全部网点”错误，且公开显示文案版/事实版
    await page.getByText(/All sites/).waitFor();
    await page.getByText(/事实版（数据版）/).waitFor();
    const enHtml=await page.content();
    assert.match(enHtml,/文案版<\/dt><dd>1/);
    assert.match(enHtml,/事实版（数据版）<\/dt><dd>1/);
    // 冷默认分包读到当期比例的脚本累计不超过 4 KiB
    if(mode==='split') assert.ok(phases.statement.bytes<=FOUR_KIB,
      '公开声明页脚本 '+phases.statement.bytes+' 字节超出 4 KiB 预算');
    // 公开入口可看到另一种语言的正式版
    await page.getByRole('link',{name:/中文/}).first().click();
    await ready('statement');
    assert.equal(await page.locator('.measure strong').textContent(),'76.0%');
    await page.getByText(/其他站点不在本次声明范围/).waitFor();

    // 第一步：仅英文文案更正（事实不变），通过 API 模拟完整岗位办理
    const seq=(()=>{let n=0;return()=>'REQ-'+(++n)+'-'+mode.toUpperCase();})();
    const flow=async(id,verb,extra={})=>{
      const detail=await api('/api/work/'+id);
      const actor={edit:'YAN',propose:'YAN',review:'ZHOU',publish:'LU',reopen:'YAN'}[verb];
      return api('/api/work/'+id+'/'+verb,{actor,request:seq(),expected:detail.statement.version,
        fingerprint:detail.facts.fingerprint,note:'浏览器验收办理',...extra});
    };
    await flow('RECYCLE_EN','reopen');
    const draft=(await api('/api/work/RECYCLE_EN')).statement;
    const corrected='The two sites in this sample took part; no other station is inside the claim scope.';
    await flow('RECYCLE_EN','edit',{...draft.selection,title:draft.title,copy:corrected});
    await flow('RECYCLE_EN','propose',{note:'仅文案更正：两处网点，不是全部网点'});
    const reviewing=await api('/api/work/RECYCLE_EN');
    assert.equal(reviewing.needsRecheck,false);
    await flow('RECYCLE_EN','review',{verdict:'approve',note:'英文用词审校通过'});
    await flow('RECYCLE_EN','publish',{note:'英文更正刊发，事实依据不变'});

    // 浏览器核对：英文新版标注“仅文案更正”，中文刊发 1 未被冒充重发
    await page.goto(station.origin+'/public/RECYCLE_EN/2'+suffix);
    await ready('statement');
    await page.locator('.sheet').getByText(/仅文案更正 · 事实依据未变/).waitFor();
    const en2=await page.content();
    assert.match(en2,/文案版<\/dt><dd>2/);
    assert.match(en2,/事实版（数据版）<\/dt><dd>1/);
    assert.match(en2,/two sites/);
    phases.copyCorrection=await stats();
    await page.goto(station.origin+'/public/RECYCLE/1'+suffix);
    await ready('statement');
    await page.getByText('当前公开').waitFor();
    const zh1=await api('/api/public/RECYCLE/1');
    assert.equal(zh1.status,'current');
    assert.equal(zh1.packet.release,1);
    assert.equal(zh1.packet.numbers.textVersion,1);
    // 对照最近两版：文案变化、来源零变化
    await page.goto(station.origin+'/public/RECYCLE_EN/2'+suffix);
    await ready('statement');
    await page.getByRole('button',{name:'对照最近两版'}).click();
    await page.getByRole('heading',{name:'刊发 1 → 2'}).waitFor();
    await page.locator('#support').getByText(/仅文案更正 · 事实依据未变/).waitFor();
    const copyDiff=await api('/api/compare/RECYCLE_EN?prior=1&next=2');
    assert.equal(copyDiff.changeKind,'copy');
    assert.equal(copyDiff.revisions.length,0);
    assert.deepEqual(copyDiff.factVersions,{prior:1,next:1});
    assert.deepEqual(copyDiff.textVersions,{prior:1,next:2});

    // 第二步：实际统计来源更新，两个语言版本都应提示待复核
    await api('/api/sources',{actor:'LIN',request:seq(),site:'EAST',metric:'reuse',period:'2026-11',
      revision:2,numerator:4,denominator:20,document:'EAST-REUSE-2026-11',summary:'实地核对新版'});
    const staleZh=await api('/api/public/RECYCLE/1');
    const staleEn=await api('/api/public/RECYCLE_EN/2');
    assert.equal(staleZh.status,'recheck');
    assert.equal(staleEn.status,'recheck');
    await page.goto(station.origin+'/public/RECYCLE/1'+suffix);
    await ready('statement');
    await page.getByText('材料更新 · 待复核').waitFor();
    phases.materialStale=await stats();

    // 两个市场分别重新送审、审校、刊发，得到事实版 2
    for(const id of ['RECYCLE','RECYCLE_EN']) {
      await flow(id,'reopen');
      await flow(id,'propose',{note:'来源更新后重新核校'});
      await flow(id,'review',{verdict:'approve',note:'同口径重新核对'});
      await flow(id,'publish',{note:'按新数据版重新刊发'});
    }
    const zh2=await api('/api/public/RECYCLE/2');
    const en3=await api('/api/public/RECYCLE_EN/3');
    assert.equal(zh2.status,'current'); assert.equal(en3.status,'current');
    assert.equal(zh2.packet.changeKind,'facts'); assert.equal(en3.packet.changeKind,'facts');
    assert.equal(zh2.packet.numbers.factVersion,2); assert.equal(en3.packet.numbers.factVersion,2);
    assert.equal(zh2.packet.numbers.textVersion,1); assert.equal(en3.packet.numbers.textVersion,1);
    assert.equal(zh2.packet.numbers.current.perMille,720);
    assert.equal(en3.packet.numbers.current.perMille,720);

    // 浏览器核对材料真实变化的对照页与旧版可追溯
    await page.goto(station.origin+'/public/RECYCLE_EN/3'+suffix);
    await ready('statement');
    await page.getByText(/统计依据更新 · 重新核校/).waitFor();
    await page.getByRole('button',{name:'对照最近两版'}).click();
    await page.getByRole('heading',{name:'刊发 2 → 3'}).waitFor();
    const factDiff=await api('/api/compare/RECYCLE_EN?prior=2&next=3');
    assert.equal(factDiff.changeKind,'facts');
    assert.equal(factDiff.revisions.length,1);
    assert.deepEqual(factDiff.factVersions,{prior:1,next:2});
    assert.deepEqual(factDiff.textVersions,{prior:2,next:1});
    phases.materialCompare=await stats();
    await page.getByRole('button',{name:'复核原值'}).click();
    await page.getByText('重算值与刊发依据一致').waitFor();

    const result={
      copyDiff:{kind:copyDiff.changeKind,revisions:copyDiff.revisions.length,
        text:copyDiff.textVersions,fact:copyDiff.factVersions},
      factDiff:{kind:factDiff.changeKind,revisions:factDiff.revisions.length,
        text:factDiff.textVersions,fact:factDiff.factVersions},
      zh:{release:zh2.packet.release,fact:zh2.packet.numbers.factVersion,text:zh2.packet.numbers.textVersion,
        rate:zh2.packet.numbers.current.perMille,status:zh2.status},
      en:{release:en3.packet.release,fact:en3.packet.numbers.factVersion,text:en3.packet.numbers.textVersion,
        rate:en3.packet.numbers.current.perMille,status:en3.status},
      stale:{zh:staleZh.status,en:staleEn.status},
    };
    return {phases,result};
  } finally {
    await probe.context.close();
    await new Promise(done=>station.server.close(done));
  }
}
const folder=await mkdtemp(join(tmpdir(),'brand-browser-'));
let browser;
try {
  const directory=join(folder,'out');
  await bundle(directory);
  browser=await browserStart();
  const split=await journey(browser,folder,directory,'split');
  const full=await journey(browser,folder,directory,'full');
  assert.deepEqual(split.result,full.result);
  assert.ok(split.phases.directory.bytes<full.phases.directory.bytes*0.5);
  assert.ok(split.phases.copyCorrection.bytes>=split.phases.statement.bytes);
  for(const run of [split,full]) assert.ok(Object.values(run.phases).every(row=>row.bytes>0&&!row.overflow));
  assert.ok(split.phases.statement.bytes<=FOUR_KIB,'冷默认公开声明页脚本须 ≤4 KiB');
  console.log(JSON.stringify({chromium:browser.version(),viewport,network,fourKiB:FOUR_KIB,
    split:split.phases,full:full.phases,
    statementBytes:split.phases.statement.bytes,budgetHeadroom:FOUR_KIB-split.phases.statement.bytes,
    equivalent:true,result:split.result},null,2));
} finally {
  if(browser) await browser.close();
  await rm(folder,{recursive:true,force:true});
}
