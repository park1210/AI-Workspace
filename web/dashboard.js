// Only score submitted work against an actual review, keeping local substitutes separate.
function performanceStats(tasks){
 const people=new Map(),roles=new Map()
 for(const j of tasks){
  if(!j.team)continue
  for(const [i,s] of j.team.entries()){
   const model=s.source?.startsWith('한도 대체')?s.source:s.model
   const key=JSON.stringify([s.agent,model])
   if(!people.has(key))people.set(key,{name:s.agent,model,total:0,done:0,returns:0,graded:0,rework:0,
    reviews:0,redo:0,transfer:0,rechecked:0,fixed:0,approved:0,seconds:0,timed:0})
   const p=people.get(key)
   p.total++
   if(!s.text)continue
   p.done++
   const duration=s.startedAt!=null&&s.completedAt>=s.startedAt?(s.completedAt-s.startedAt)/1000:s.stat?.seconds
   if(Number.isFinite(duration)){p.seconds+=duration;p.timed++}
   if(s.phase==='rework')p.rework++
   if(s.approvedAt)p.approved++
   if(s.phase==='review'&&s.decision){
    p.reviews++
    if(s.decision==='redo')p.redo++
    if(s.decision==='transfer')p.transfer++
    if(j.team[i-1]?.phase==='rework'){p.rechecked++;if(s.decision==='pass')p.fixed++}
   }
   if(typeof s.accepted!=='boolean')continue
   p.graded++
   if(!s.accepted)p.returns++
   if(s.phase!=='task')continue
   if(!roles.has(s.role))roles.set(s.role,new Map())
   const pool=roles.get(s.role)
   if(!pool.has(key))pool.set(key,{name:p.name,model,passed:0,count:0})
   const row=pool.get(key)
   row.count++
   if(s.accepted)row.passed++
  }
 }
 const picks=[...roles].map(([role,pool])=>{
  const best=[...pool.values()].filter(r=>r.count>=3&&r.passed>0).sort((a,b)=>b.passed/b.count-a.passed/a.count||b.count-a.count)[0]
  return {role,best}
 })
 return {people:[...people.values()],picks}
}

const dashboard={
 filter:'all',scope:'',page:0,mode:'list',
 open(filter){
  board=true
  this.filter=filter
  this.mode='list'
  this.scope=''
  this.page=0
  document.querySelector('aside').classList.remove('open')
  render()
  window.scrollTo(0,0)
  sync().catch(()=>{$('error').textContent='서버 연결 끊김'})
 },
 draw(){
  const panel=$('dashboard')
  const labels={all:'전체',live:'진행 중',wait:'대기 중',approve:'결재 대기',done:'완료',issue:'확인 필요'}
  const state=j=>j.output?'done':j.error||j.file?.error||j.file?.delay?'issue':['approval','escalation'].includes(j.wait?.kind)?'approve':j.wait?'wait':'live'
  const today=new Date().toLocaleDateString('sv-SE')
  this.day=today
  const day=t=>t?new Date(t).toLocaleDateString('sv-SE'):''
  const due=j=>[['보통','높음','긴급'][j.priority||0],j.due&&((!j.output&&j.due<today?'기한 경과 ':'마감 ')+j.due)].filter(Boolean).join(' · ')
  const step=j=>j.team?.find(s=>!s.text)
  const local=s=>s?.source?.startsWith('한도 대체')||![external,fileModel,driveModel].includes(s?.model)
  const actor=j=>step(j)?.agent||(!j.review&&j.reviewer==='Gemini'?'Gemini':'Ollama')
  const brief=j=>{
   const s=state(j)
   if(s==='issue')return j.error||j.file.error||actor(j)+' · 응답 지연 '+j.file.delay+'분'
   if(j.wait?.kind==='escalation')return '사장 결정 필요 · 추가 재작업'
   if(s==='approve')return j.team.at(-1).agent+' · 보고서 검토'
   if(j.wait?.kind==='shift')return j.wait.name+' · '+j.wait.reason+' · '+new Date(j.wait.next).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
   if(step(j)?.phase==='rework')return actor(j)+' · 재작업 '+step(j).attempt+'회차'
   if(step(j)?.phase==='review')return actor(j)+' · '+step(j).role
   if(s==='done')return j.team?.at(-1)?.approvedAt?'최종 승인':'작업 완료'
   if(j.wait?.kind==='note')return '사용자 의견 대기'
   return actor(j)+' · '+(j.wait?'답변 대기':step(j)?.role||(j.review?'작성':'검토'))
  }
  const heading=(title,action)=>{
   const h=el('div','','dash-head')
   h.append(el('h2',title))
   if(action)h.append(action)
   return h
  }
  const card=()=>el('div','','dash-card')
  const select=el('select','')
  select.setAttribute('aria-label','프로젝트 필터')
  select.add(new Option('전체 프로젝트',''))
  for(const p of projectNames)select.add(new Option(p,p))
  select.value=this.scope
  select.onchange=()=>{this.scope=select.value;this.page=0;render()}
  const visible=jobs.filter(j=>!this.scope||j.project===this.scope).sort((a,b)=>(b.priority||0)-(a.priority||0)||(a.due||'9999').localeCompare(b.due||'9999'))
  const matching=k=>visible.filter(j=>k==='all'||state(j)===k)
  const pick=k=>{this.filter=k;this.page=0;render()}
  const top=el('div','','dash-top')
  const title=el('div','')
  title.append(el('span',new Date().toLocaleDateString('ko-KR',{month:'long',day:'numeric',weekday:'long'}),'label'),el('h1','AI 회사 운영 현황'))
  top.append(title,select,button('＋ 새 작업',()=>newTask(this.scope||project),'primary'))
  const metrics=el('div','','dash-metrics')
  for(const k of ['live','wait','approve','done']){
   const item=button('',()=>pick(this.filter===k?'all':k),'metric '+k)
   item.setAttribute('aria-pressed',this.filter===k)
   item.append(el('span',labels[k]),el('b',matching(k).length))
   metrics.append(item)
  }
  const modes=el('div','','dash-tabs view-modes')
  for(const [id,label] of [['list','업무 목록'],['kanban','칸반 보드'],['daily','일일 업무 보고'],['stats','AI 업무 평가']]){
   const b=button(label,()=>{this.mode=id;pick('all')},this.mode===id?'active':'')
   b.setAttribute('aria-pressed',this.mode===id)
   modes.append(b)
  }
  const grid=el('div','','dash-grid'),left=el('div','','dash-column'),right=el('div','','dash-column')
  const work=card(),tabs=el('div','','dash-tabs')
  for(const k of ['all','approve','issue']){
   const tab=button(labels[k]+' '+matching(k).length,()=>pick(k),this.filter===k?'active':'')
   tabs.append(tab)
  }
  work.append(heading(this.filter==='approve'?'사장 결재함':this.filter==='all'?'업무 현황':labels[this.filter]+' 업무'),tabs)
  const tasks=matching(this.filter)
  const pageSize=6
  this.page=Math.max(0,Math.min(this.page,Math.ceil(tasks.length/pageSize)-1))
  for(const j of tasks.slice(this.page*pageSize,(this.page+1)*pageSize)){
   const b=button('',()=>navigate(j.project,j.id),'dash-job')
   const meta=el('div','','dash-meta')
   const total=j.team?.length||2
   const n=j.team?j.team.filter(s=>s.text).length:Number(!!j.review)+Number(!!j.output)
   const meter=el('progress','')
   meter.max=total;meter.value=n;meter.setAttribute('aria-label','단계 진행률')
   meta.append(el('small',j.project),el('span',labels[state(j)],'pill '+state(j)))
   b.append(meta,el('strong',j.input),el('small',brief(j)),meter,el('small',n+' / '+total+' 단계'))
   if(j.due||j.priority)b.append(el('small',due(j),'substitute'))
   const substitutes=[j.reviewSource,...(j.team||[]).map(s=>s.source)].filter(s=>s?.startsWith('한도 대체'))
   if(substitutes.length)b.append(el('small',[...new Set(substitutes)].join(' · '),'substitute'))
   work.append(b)
  }
  if(!tasks.length)work.append(el('p',this.filter==='approve'?'검토할 보고서가 없습니다.':this.filter==='all'?'새 작업을 시작하면 담당자와 진행 단계가 표시됩니다.':'해당하는 업무가 없습니다.','dash-empty'))
  if(tasks.length>pageSize){
   const prev=button('이전',()=>{this.page--;render()}),next=button('다음',()=>{this.page++;render()})
   prev.disabled=this.page===0;next.disabled=(this.page+1)*pageSize>=tasks.length
   const nav=el('div','','dash-head')
   nav.append(prev,el('span',(this.page+1)+' / '+Math.ceil(tasks.length/pageSize)),next)
   work.append(nav)
  }
  const staff=card()
  staff.append(heading('AI 근무 현황',button('설정',()=>$('shifts').click(),'secondary')),el('small','전체 프로젝트 · 오늘 사용량 / 일일 한도'))
  const running=jobs.filter(j=>state(j)==='live')
  const key=n=>n.trim().normalize().toLowerCase()
  for(const r of roster){
    const working=running.some(j=>{
     if(step(j)?.source?.startsWith('한도 대체'))return r.name==='Ollama'
     return key(actor(j))===key(r.name)||r.name==='Ollama'&&j.team&&local(step(j))
    })
   const full=r.limit>0&&r.used>=r.limit
   const row=el('div','','staff-row')
   const badge=el('b',Array.from(r.name)[0].toUpperCase(),'avatar-letter')
   const info=el('div','')
   info.append(el('strong',r.name),el('small',r.start===r.end?'24시간':r.start+' – '+r.end))
   const usage=el('div','','staff-usage')
   const tag=working?['작업 중','live']:!r.onDuty?['퇴근','done']:full?['한도 도달','issue']:['근무 중','on']
   usage.append(el('span',tag[0],'pill '+tag[1]),el('small',r.used+' / '+(r.limit||'∞')+'회'+(r.limit?' · 잔여 '+Math.max(0,r.limit-r.used):'')))
   row.append(badge,info,usage)
   if(r.backup)row.append(el('small','대체 · '+r.backup,'substitute'))
   staff.append(row)
  }
  if(!roster.length)staff.append(el('p','근무 설정을 불러오는 중입니다.','dash-empty'))
  const org=card()
  const p=this.scope||jobs.find(j=>j.team)?.project||[...savedTeams.keys()][0]||project
  const saved=savedTeams.get(p),recent=jobs.find(j=>j.project===p&&j.team)
  const members=saved?.members||(recent?.team[0].phase==='plan'?[recent.team[0],...recent.team.filter(s=>s.phase==='task').sort((a,b)=>a.slot-b.slot)]:recent?.team.slice(0,3))
  const isDebate=saved?saved.mode==='debate':recent?.team.length>3&&!recent?.team[0].phase
  org.append(heading('프로젝트 조직도',button('팀 편집',()=>{
   navigate(p)
   if(saved)projectTeam()
   else{
    if(recent)assign(members.map((s,i)=>({...s,role:isDebate||!i&&s.phase==='plan'?null:s.role})))
    choose(!recent||recent.team[0].phase==='plan'?'office':isDebate?'debate':'roles')
   }
   $('agents').click()
  },'secondary')),
   el('p',p+' · '+(saved?'저장된 팀':recent?'최근 작업 기준':'미설정'),'org-name'))
  if(members){
   const chart=el('div','','org-chart')
   const node=(role,name)=>{
    const box=el('div','','org-node')
    box.append(el('small',role),el('strong',name))
    return box
   }
   chart.append(node('사장','나'),node(isDebate?'진행자':'팀장',members[0].agent))
   const people=el('div','','org-people')
   for(const m of members.slice(1))people.append(node(isDebate?'참여자':m.role||'팀원',m.agent))
   chart.append(people);org.append(chart)
  }else org.append(el('p','팀을 지정하고 프로젝트 팀 저장을 눌러 주세요.','dash-empty'))
  const drivePanel=card()
  const trial=drillStatus
  const summary={idle:'시작 전',ready:'최초 안내 대기',running:'진행 중',approval:'검증 보고서 승인 대기',approved:'승인 완료',expired:'기한 종료',stopped:'중지'}
  drivePanel.append(heading('무인 협업',button('검증 상세',()=>$('autonomous').click(),'secondary')))
  const activeStep=trial.team?.[trial.index]
  drivePanel.append(el('p',summary[trial.state]+' · '+(trial.index||0)+' / 8'+(trial.state==='running'?' · '+activeStep.agent+' '+activeStep.role:''),'duty'))
  if(trial.delayed||activeStep?.error)drivePanel.append(el('p',activeStep?.error||'응답 지연 · 예약과 동기화를 확인하세요.','return-note'))
  if(trial.manual?.length)drivePanel.append(el('small','수동 개입 · '+trial.manual.join(', ')))
  if(trial.confirmed)drivePanel.append(el('small','최초 안내 이후 추가 지시 없음 · 사용자 확인'))
  const dotsDesk=inboxes.find(d=>d.agent==='Dots')
  if(dotsDesk)drivePanel.append(el('p','Dots · PC 수신함 '+new Date(dotsDesk.expires).toLocaleString('ko-KR')+'까지'))
  drivePanel.append(heading('Drive 자동 확인',button('검증 보기',()=>$('watch').click(),'secondary')))
  for(const r of watchRows){
   const row=el('div','','desk-row')
   const desk=inboxes.find(d=>d.agent===r.agent)
   const count=r.steps?.filter(s=>s.received).length||0
   const label=r.manual?'수동 개입':r.confirmed?'추가 지시 없음 · 사용자 확인':
    ({idle:'미검증',ready:'안내 대기',running:'정답 수신 '+count+'/2',complete:'2건 수신 · 앱 기록 확인 필요',expired:'종료 · '+count+'/2',stopped:'중지',unsupported:'예약 불가'})[r.state]
   row.append(el('strong',r.agent),el('span',label,'pill '+(r.confirmed?'on':'wait')),
    el('small',desk?desk.project+' · 수신함 '+new Date(desk.expires).toLocaleString('ko-KR')+'까지':'열린 업무 수신함 없음'))
   drivePanel.append(row)
  }
  drivePanel.append(button('휴대폰용 현황 저장',mobileSummary,'secondary'))
  left.append(work);right.append(drivePanel,staff,org)
  grid.append(left,right)
  const compact=j=>{
   const item=button('',()=>navigate(j.project,j.id),'ticket-card')
   item.append(el('small',j.project),el('strong',j.input),el('small',brief(j)),el('small',due(j),'substitute'))
   return item
  }
  if(this.mode==='stats'){
   const {people,picks}=performanceStats(tasks)
   const rates=card(),leads=card(),suggest=card()
   const pct=(a,b)=>b?Math.round(100*a/b)+'% ('+a+'/'+b+')':'기록 없음'
   rates.append(heading('담당자별 처리 현황'),el('small',labels[this.filter]+' 업무 · 단계 완료율은 배정된 단계 중 답변을 받은 비율입니다. 반려율은 검토된 제출본 중 재작업·재배정 비율입니다.'))
   leads.append(heading('팀장 검토 결과'))
   suggest.append(heading('직책별 추천'),el('small','같은 직책에서 첫 제출 3건 이상을 검토받고 1건 이상 통과한 후보 중 첫 통과율이 가장 높은 담당자를 추천합니다.'))
   for(const p of people){
    const row=el('div','','score-row')
    row.append(el('strong',p.name+' · '+p.model))
    const grid=el('div','','score-grid')
    for(const [label,value] of [['단계 완료율',pct(p.done,p.total)],['반려율',pct(p.returns,p.graded)],['재작업 제출',p.rework+'건'],['평균 처리 시간',p.timed?(p.seconds/p.timed).toFixed(1)+'초 · '+p.timed+'건':'기록 없음']]){
     const item=el('div','')
     item.append(el('small',label),el('strong',value));grid.append(item)
    }
    row.append(grid);rates.append(row)
    if(p.reviews){
     const lead=el('div','','score-row')
     lead.append(el('strong',p.name+' · '+p.model),el('p','검토 '+p.reviews+'건 · 재작업 지시 '+p.redo+'건 · 재배정 '+p.transfer+'건'),
      el('small','수정본 통과율 '+pct(p.fixed,p.rechecked)+' · 사장 승인 보고 '+p.approved+'건'))
     leads.append(lead)
    }
   }
   if(!people.length)rates.append(el('p','팀 작업을 시작하면 집계됩니다.','dash-empty'))
   if(!people.some(p=>p.reviews))leads.append(el('p','팀장 검토 기록이 없습니다.','dash-empty'))
   for(const {role,best} of picks)suggest.append(el('p',role+' · '+(best?best.name+' / '+best.model+' · '+pct(best.passed,best.count):'추천 기준 미충족'),'score-row'))
   if(!picks.length)suggest.append(el('p','첫 제출 검토 기록이 없습니다.','dash-empty'))
   rates.append(el('small','측정 가능한 단계만 평균에 포함합니다. 외부 인계는 답변 대기 시간을 포함하며 직접 입력도 해당 배정으로 집계합니다. 별도 연결 검증은 제외됩니다.'))
   left.replaceChildren(rates);right.replaceChildren(leads,suggest)
   panel.replaceChildren(top,metrics,modes,grid)
  }else if(this.mode==='kanban'){
   const lanes=el('div','','lanes')
   const lane=j=>['done','approve','issue'].includes(state(j))?state(j):j.wait?.kind==='shift'?'queue':
    step(j)?.phase==='review'?'review':step(j)?.phase==='rework'?'redo':'work'
   for(const [k,label] of [['queue','예약'],['work','진행 · 응답 대기'],['review','팀장 검토'],['redo','재작업'],['approve','사장 결재'],['done','완료'],['issue','확인 필요']]){
    const group=tasks.filter(j=>lane(j)===k)
    if(!group.length&&['issue','queue'].includes(k))continue
    const col=el('div','','lane '+k)
    col.append(el('strong',label+'  '+group.length),...group.map(compact))
    lanes.append(col)
   }
   panel.replaceChildren(top,metrics,modes,lanes)
  }else if(this.mode==='daily'){
   const report=card()
   const lines=[today+' · '+(this.scope||'전체 프로젝트')+' · '+labels[this.filter]+' 업무']
   const section=(title,items)=>{
    report.append(el('h3',title+' · '+items.length))
    lines.push('',title+' · '+items.length)
    if(!items.length)report.append(el('small','해당 업무가 없습니다.'))
    for(const j of items){
     const item=compact(j)
     const events=(j.team||[]).filter(s=>day(s.completedAt)===today&&s.phase==='review')
       .map(s=>s.role+' · '+({pass:'통과',redo:'재작업',transfer:'재배정'})[s.decision]+' · '+s.reason)
     for(const line of events)item.append(el('small',line))
     report.append(item)
     lines.push('['+j.project+'] '+j.input+' · '+brief(j)+' · '+due(j),...events)
    }
   }
   report.append(heading(today+' 일일 업무 보고',button('보고서 저장',()=>{
    const a=el('a','')
    a.href=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/plain;charset=utf-8'}))
    a.download='일일업무보고-'+today+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
   },'secondary')),el('small',lines[0]))
   section('오늘 완료',tasks.filter(j=>day(j.finished||j.team?.at(-1)?.approvedAt)===today))
   section('오늘 진행한 업무 중 미완료',tasks.filter(j=>!j.output&&(day(j.created)===today||j.team?.some(s=>day(s.completedAt)===today))))
   section('이전부터 남은 업무',tasks.filter(j=>!j.output&&day(j.created)!==today&&!j.team?.some(s=>day(s.completedAt)===today)))
   left.replaceChildren(report)
   panel.replaceChildren(top,metrics,modes,grid)
  }else panel.replaceChildren(top,metrics,modes,grid)
 }
}
