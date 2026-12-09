import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Archive } from '../edition/store.js';
import { Office } from '../edition/service.js';
import { makeExample } from '../edition/example.js';

const clock=()=>new Date('2026-12-09T09:00:00Z');
function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'brand-lang-'));
  const file=join(root,'brand.sqlite');
  const archive=new Archive(file,makeExample,clock);
  const office=new Office(archive);
  let serial=0;
  const request=()=> 'REQ-'+(++serial);
  t.after(()=>{archive.close();rmSync(root,{recursive:true,force:true});});
  const action=(id,verb,extra={})=>{
    const detail=office.statement(id);
    const actor={edit:'YAN',propose:'YAN',review:'ZHOU',publish:'LU',reopen:'YAN'}[verb];
    return office.action(id,verb,{actor,request:request(),expected:detail.statement.version,
      fingerprint:detail.facts.fingerprint,note:'模拟办理',...extra});
  };
  const correction=(extra={})=>office.record({actor:'LIN',request:request(),
    site:'EAST',metric:'reuse',period:'2026-11',revision:2,numerator:4,denominator:20,
    document:'EAST-REUSE-2026-11',summary:'实地核对新版',...extra});
  return {office,action,correction,request};
}

test('中英文声明共享事实族与口径，各自拥有独立审校与刊发链',t=>{
  const {office}=setup(t);
  const zh=office.release('RECYCLE',1).packet;
  const en=office.release('RECYCLE_EN',1).packet;
  assert.equal(zh.family,'RECYCLE'); assert.equal(en.family,'RECYCLE');
  assert.equal(zh.lang,'zh'); assert.equal(en.lang,'en');
  assert.deepEqual(zh.numbers.selection,en.numbers.selection);
  assert.equal(zh.numbers.current.perMille,en.numbers.current.perMille);
  assert.notEqual(zh.copy,en.copy);
  assert.equal(zh.release,1); assert.equal(en.release,1);
  assert.equal(zh.numbers.factVersion,1); assert.equal(en.numbers.factVersion,1);
  assert.equal(zh.numbers.textVersion,1); assert.equal(en.numbers.textVersion,1);
  const family=office.family('RECYCLE');
  assert.deepEqual(family.members.map(m=>m.view.statement.lang),['en','zh']);
});

test('英文文案错误可单独更正：只走英文审校刊发，中文原刊发继续有效',t=>{
  const {office,action}=setup(t);
  const zhBefore=office.release('RECYCLE',1);
  const enBefore=office.release('RECYCLE_EN',1);
  assert.match(enBefore.packet.copy,/All sites/);
  action('RECYCLE_EN','reopen');
  const draft=office.statement('RECYCLE_EN').statement;
  const fixed='The two sites in this sample took part; no other station is inside the claim scope.';
  action('RECYCLE_EN','edit',{...draft.selection,title:draft.title,copy:fixed});
  action('RECYCLE_EN','propose',{note:'仅文案更正，事实指纹不变'});
  const review=office.statement('RECYCLE_EN');
  assert.equal(review.needsRecheck,false);
  action('RECYCLE_EN','review',{verdict:'approve',note:'英文用词审校：两处网点而非全部网点'});
  action('RECYCLE_EN','publish',{note:'英文更正刊发'});

  const enNow=office.release('RECYCLE_EN',null);
  assert.equal(enNow.packet.release,2);
  assert.equal(enNow.packet.changeKind,'copy');
  assert.equal(enNow.packet.numbers.factVersion,1);
  assert.equal(enNow.packet.numbers.textVersion,2);
  assert.equal(enNow.packet.fingerprint,enBefore.packet.fingerprint);
  assert.doesNotMatch(enNow.packet.copy,/All sites/);
  assert.match(enNow.packet.copy,/two sites/);

  // 中文版本没有被冒充重新签发：仍是刊发 1、文案版 1、状态当前
  const zhNow=office.release('RECYCLE',1);
  assert.deepEqual(zhNow.packet,zhBefore.packet);
  assert.equal(zhNow.status,'current');
  assert.equal(office.release('RECYCLE_EN',1).status,'superseded');

  const diff=office.compare('RECYCLE_EN',1,2);
  assert.equal(diff.changeKind,'copy');
  assert.equal(diff.revisions.length,0);
  assert.equal(diff.change,0);
  assert.deepEqual(diff.factVersions,{prior:1,next:1});
  assert.deepEqual(diff.textVersions,{prior:1,next:2});
});

test('来源实际更新后，中英文两个语言版本都提示待复核',t=>{
  const {office,action,correction}=setup(t);
  correction();
  assert.equal(office.release('RECYCLE',1).status,'recheck');
  assert.equal(office.release('RECYCLE_EN',1).status,'recheck');
  // 待复核时不能直接发布
  const detail=office.statement('RECYCLE');
  assert.equal(detail.needsRecheck,true);

  // 两个语言分别重走流程，得到事实版 2、文案版 1
  for(const id of ['RECYCLE','RECYCLE_EN']) {
    action(id,'reopen');
    action(id,'propose');
    action(id,'review',{verdict:'approve'});
    action(id,'publish');
    const packet=office.release(id,null).packet;
    assert.equal(packet.changeKind,'facts');
    assert.equal(packet.numbers.factVersion,2);
    assert.equal(packet.numbers.textVersion,1);
    assert.equal(packet.numbers.current.perMille,720);
    assert.equal(office.release(id,1).status,'superseded');
  }
  // 族内同一指纹对应同一事实版
  assert.equal(
    office.release('RECYCLE',null).packet.numbers.factVersion,
    office.release('RECYCLE_EN',null).packet.numbers.factVersion);
});

test('先文案更正再来源更新：文案版与事实版独立累计且可追溯',t=>{
  const {office,action,correction}=setup(t);
  // 英文先做一次仅文案更正
  action('RECYCLE_EN','reopen');
  let draft=office.statement('RECYCLE_EN').statement;
  action('RECYCLE_EN','edit',{...draft.selection,title:draft.title,
    copy:'The two sites in this sample took part; no other station is inside the claim scope.'});
  action('RECYCLE_EN','propose');
  action('RECYCLE_EN','review',{verdict:'approve'});
  action('RECYCLE_EN','publish');
  let en=office.release('RECYCLE_EN',null).packet;
  assert.equal(en.numbers.factVersion,1);
  assert.equal(en.numbers.textVersion,2);

  // 随后来源更新
  correction();
  assert.equal(office.release('RECYCLE',1).status,'recheck');
  assert.equal(office.release('RECYCLE_EN',2).status,'recheck');
  action('RECYCLE_EN','reopen');
  draft=office.statement('RECYCLE_EN').statement;
  action('RECYCLE_EN','propose');
  action('RECYCLE_EN','review',{verdict:'approve'});
  action('RECYCLE_EN','publish');
  en=office.release('RECYCLE_EN',null).packet;
  assert.equal(en.changeKind,'facts');
  assert.equal(en.numbers.factVersion,2);
  assert.equal(en.numbers.textVersion,1);

  const diff=office.compare('RECYCLE_EN',2,3);
  assert.equal(diff.changeKind,'facts');
  assert.deepEqual(diff.factVersions,{prior:1,next:2});
  assert.deepEqual(diff.textVersions,{prior:2,next:1});
  assert.equal(diff.revisions.length,1);
  assert.equal(diff.revisions[0].earlier.revision,1);
  assert.equal(diff.revisions[0].later.revision,2);
  // 旧刊发仍可按原值复核
  assert.equal(office.verifyRelease('RECYCLE_EN',1).identical,true);
  assert.equal(office.verifyRelease('RECYCLE_EN',1).factVersion,1);
});

test('另一个语言不能单方面改变事实口径，公开目录可按语言与族过滤',t=>{
  const {office,action}=setup(t);
  action('RECYCLE_EN','reopen');
  const draft=office.statement('RECYCLE_EN').statement;
  assert.throws(
    ()=>action('RECYCLE_EN','edit',{...draft.selection,scope:['NORTH'],title:draft.title,copy:draft.copy}),
    {code:'family-scope'});
  assert.equal(office.directory({lang:'zh'}).every(r=>r.lang==='zh'),true);
  assert.equal(office.directory({family:'RECYCLE'}).length,2);
  assert.equal(office.directory({family:'RECYCLE',lang:'en'})[0].id,'RECYCLE_EN');
});
