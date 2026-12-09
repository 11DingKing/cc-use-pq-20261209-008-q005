import { integer, verify, metrics, month, itemOf, languageCode } from '../evidence/contract.js';
import { measurement } from '../evidence/measure.js';
import { statementOf } from './workflow.js';
import { familyMembers, familyOfId } from './family.js';

function currentStatus(data,statement,packet) {
  const latest=statement.published.at(-1);
  if (latest.release!==packet.release) return 'superseded';
  const current=measurement(data,packet.numbers.selection);
  return current.fingerprint===packet.fingerprint?'current':'recheck';
}

export function published(data,id,release) {
  const statement=statementOf(data,id);
  if (release!==null&&release!==undefined) integer(release,'刊发号',1);
  const packet=release ? statement.published.find(row=>row.release===release) : statement.published.at(-1);
  verify(packet,'not-published','此版本尚未发布',404);
  return {
    packet,status:currentStatus(data,statement,packet),latest:statement.published.at(-1).release,
    family:familyStatus(data,statement),
  };
}

export function familyStatus(data,statement) {
  return familyMembers(data,statement.family).map(member=>{
    const packet=member.published.at(-1);
    return {
      id:member.id,lang:member.lang,state:member.state,
      release:packet?.release??null,
      status:packet?currentStatus(data,member,packet):null,
      factVersion:packet?.numbers.factVersion??null,
      textVersion:packet?.numbers.textVersion??null,
    };
  });
}

export function registry(data,filter={}) {
  if (filter.metric) itemOf(metrics,filter.metric,'指标');
  if (filter.period) month(filter.period);
  if (filter.lang) languageCode(filter.lang);
  if (filter.family) verify(typeof filter.family==='string','family','声明族编号无效');
  const result=[];
  for (const statement of Object.values(data.statements)) {
    const last=statement.published.at(-1);
    if (!last) continue;
    const { metric,period }=last.numbers.selection;
    if ((filter.metric&&filter.metric!==metric)||(filter.period&&filter.period!==period)) continue;
    if (filter.lang&&statement.lang!==filter.lang) continue;
    if (filter.family&&statement.family!==filter.family) continue;
    result.push({ id:last.id,family:statement.family,lang:statement.lang,title:last.title,
      metric,period,release:last.release,at:last.at,
      factVersion:last.numbers.factVersion,textVersion:last.numbers.textVersion,
      status:currentStatus(data,statement,last),perMille:last.numbers.current.perMille });
  }
  return result.sort((a,b)=>b.at.localeCompare(a.at)||a.id.localeCompare(b.id));
}

export function difference(data,id,prior,next) {
  integer(prior,'原刊发号',1);
  integer(next,'新刊发号',1);
  verify(prior!==next,'compare-same','请选择两个不同刊发版');
  const from=published(data,id,prior).packet;
  const to=published(data,id,next).packet;
  const subkey=(metric,entry)=>[metric,entry.site,entry.period].join('/');
  const old=new Map(from.numbers.references.map(entry=>[subkey(from.numbers.selection.metric,entry),entry]));
  const latest=new Map(to.numbers.references.map(entry=>[subkey(to.numbers.selection.metric,entry),entry]));
  const revisions=[...new Set([...old.keys(),...latest.keys()])].sort().flatMap(key=>{
    const earlier=old.get(key)??null,later=latest.get(key)??null;
    return earlier?.revision===later?.revision&&earlier?.document===later.document ? [] : [{ key,earlier,later }];
  });
  const changedScope=JSON.stringify(from.numbers.selection)!==JSON.stringify(to.numbers.selection);
  const materialChange=from.fingerprint!==to.fingerprint;
  return {
    id,family:to.family,lang:to.lang,prior,next,revisions,changedScope,
    changeKind:materialChange?'facts':'copy',
    factVersions:{prior:from.numbers.factVersion,next:to.numbers.factVersion},
    textVersions:{prior:from.numbers.textVersion,next:to.numbers.textVersion},
    from:{ title:from.title,rate:from.numbers.current.perMille,month:from.numbers.current.period },
    to:{ title:to.title,rate:to.numbers.current.perMille,month:to.numbers.current.period },
    change:changedScope ? null : to.numbers.current.perMille-from.numbers.current.perMille,
  };
}
