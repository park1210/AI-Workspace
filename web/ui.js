const $=id=>document.getElementById(id)
const icons={
 plus:'M12 5v14M5 12h14',folder:'M3 6q0-2 2-2h5l3 3h7q1 0 1 2v9q0 2-2 2H5q-2 0-2-2Z',
 arrow:'M4 12h16m-7-7 7 7-7 7',menu:'M3 5h18M3 12h18M3 19h18',down:'M6 9l6 6 6-6',
 settings:'M3 7h5m4 0h9M3 17h11m4 0h3M8 5h4v4H8zM14 15h4v4h-4z',
 book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
 file:'M5 3h9l5 5v13H5zM14 3v6h5M8 12h8m-8 4h6',
 bulb:'M9 17q0-2-2-4a7 7 0 1 1 10 0q-2 2-2 4ZM10 21h4',
 review:'M20 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM17 17l5 5M9 11l2 2 4-4',
 pen:'M4 20l1-5L17 3l4 4L9 19zM14 6l4 4',
 lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3'
}
function icon(name){
 const el=document.createElement('i')
 el.innerHTML='<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[name]+'"/></svg>'
 return el
}
document.querySelectorAll('[data-i]').forEach(el=>el.replaceWith(icon(el.dataset.i)))
function el(tag,text,cls){
 const node=document.createElement(tag)
 node.textContent=text
 if(cls)node.className=cls
 return node
}
function button(text,fn,cls){
 const b=el('button',text,cls)
 b.onclick=fn
 return b
}
async function api(path,data){
 const res=await fetch(path,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})
 const body=await res.json()
 if(!res.ok)throw Error(body.message)
 return body
}
const projectNames=new Set(['내 작업 공간',...JSON.parse(localStorage.projects||'[]')])
let project='내 작업 공간',jobs=[],current='',status,posting=false
const input=$('input'), reviewer=$('reviewer'), writer=$('writer')
const names=['피클','뮤즈','Dots']
let mode='basic'
const rows=names.map((name,i)=>{
 const row=el('div','','member')
 const title=el('strong',''),agent=el('select',''),model=el('select','')
 names.forEach(n=>agent.add(new Option(n,n)))
 agent.value=name
 agent.onchange=()=>{
  const other=rows.find(r=>r.agent!==agent&&r.agent.value===agent.value)
  if(other){
   other.agent.value=names.find(n=>rows.every(r=>r.agent.value!==n))
   const previous=model.value
   model.value=other.model.value
   other.model.value=previous
  }
 }
 row.append(title,agent,model)
 $('members').append(row)
 return {title,agent,model}
})
function choose(next){
 mode=next
 const basic=mode==='basic', debate=mode==='debate'
 $('basic').hidden=!basic
 $('members').hidden=basic
 $('subtitle').textContent=basic?'요청을 입력하면 검토와 작성을 나눠 진행해요.':debate?'세 명이 의견을 교환하고 진행자가 쟁점을 정리해요.':'팀장이 방향을 정하고 조사와 작성을 이어가요.'
 document.querySelectorAll('#modes button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===mode))
 rows.forEach(({title,agent,model},i)=>{
  title.textContent=(debate?['진행 · 실행성','참여 · 기회','참여 · 위험']:['팀장','시장 조사','글 작성'])[i]
  agent.setAttribute('aria-label',title.textContent+' 담당자')
  model.setAttribute('aria-label',title.textContent+' 모델')
 })
 update()
}
document.querySelectorAll('#modes button').forEach(b=>b.onclick=()=>choose(b.dataset.mode))
const active=()=>jobs.some(j=>!j.output&&!j.error)
function update(){
 const cloud=mode==='basic'&&reviewer.value==='Gemini'
 $('count').textContent=input.value.length.toLocaleString()+' / 2,000'
 $('privacy').replaceChildren(icon('lock'),cloud?'Google에 요청 전송':'이 기기에서만 처리')
 $('privacy').className=cloud?'cloud':''
 $('run').disabled=posting||active()||!input.value.trim()||!writer.value||!reviewer.value
 $('hint').textContent=active()?'진행 중인 작업이 끝나면 다음 작업을 시작할 수 있어요.':
 !writer.value?'Ollama를 실행하고 연결 설정에서 새로고침하세요.':cloud?'Gemini는 검토만 담당합니다. 민감한 정보는 입력하지 마세요.':
 mode==='basic'?'모델을 처음 실행하면 준비에 몇 분이 걸릴 수 있어요.':
 '이름은 로컬 역할 별칭입니다. 외부 계정이나 웹 검색은 사용하지 않아요. '+(mode==='debate'?'첫 의견 3회 → 상호 답변 3회 → 정리 1회':'입력한 자료를 분석합니다. 담당자를 바꾸면 모델도 함께 이동해요.')
}
async function refresh(){
 status=await api('/status')
 const {models,gemini:g}=status
 $('status').textContent=models?.length?'Ollama 연결됨':'Ollama 확인 필요'
 $('status').className=models?.length?'':'off'
 for(const select of [reviewer,writer,...rows.map(r=>r.model)]){
  const previous=select.value
  const options=(models||[]).map(m=>new Option(m,m))
  if(select===reviewer){
    const option=new Option('Gemini 3.1 Flash-Lite','Gemini')
    option.disabled=!g.configured||g.used>=g.limit
    options.push(option)
  }
  select.replaceChildren(...options)
  const preferred=[previous,rows.some(r=>r.model===select)?'gemma3:4b':'qwen2.5:3b','qwen3:4b',...(models||[])].find(v=>v&&options.some(o=>o.value===v&&!o.disabled))
  if(!preferred)select.add(new Option('모델 없음',''),0)
  select.value=preferred||''
 }
 update()
}
function navigate(p,id=''){
 project=p;current=id
 document.querySelector('aside').classList.remove('open')
 $('error').textContent=''
 render()
 window.scrollTo(0,0)
}
function render(){
 $('crumb').textContent=project
 $('projects').replaceChildren(...Array.from(projectNames,p=>{
  const b=button('',()=>navigate(p),project===p?'active':'')
  b.append(icon('folder'),el('span',p))
  return b
 }))
 const history=jobs.filter(j=>j.project===project)
 $('history').replaceChildren(...history.map(j=>button(j.input,()=>navigate(project,j.id),current===j.id?'active':'')))
 if(!history.length)$('history').append(el('p','아직 작업이 없어요.','empty'))
 const job=jobs.find(j=>j.id===current)
 $('compose').hidden=!!job
 $('title').textContent=job?'작업 기록':'새 작업'
 const view=$('result')
 view.hidden=!job
 update()
 if(!job)return
 const {input:text,reviewer:r,writer:w,review,output,error,team}=job
 const debate=team?.length===7
 const lines=team?team.map((s,i)=>[(i+1)+' · '+s.role+' / '+s.agent,s.model,s.text]):[['검토',r,review],['최종 결과',w,output]]
 lines.unshift(['내 요청','',text])
 view.replaceChildren(el('small',new Date(job.created).toLocaleString('ko-KR')),el('h2',debate?'토론방':team?'역할 분담':'작업 과정'))
 for(const [index,[title,model,content]] of lines.entries()){
  const card=el('article','')
  card.append(el('strong',title),el('small',model))
  if(content)card.append(el('p',content))
  else if(!error)card.append(el('p','생성 중…','pending'))
  const stat=job.metrics?.[index-(!team&&r==='Gemini'?2:1)]
  if(stat && content)card.append(el('small',[(stat.vram===null?'장치 미확인':stat.vram?'GPU '+stat.vram+' MiB':'CPU'),stat.seconds+'초',stat.tps+' 토큰/초'].join(' · ')))
  view.append(card)
  if(!content)break
 }
 if(error)view.append(el('p',error,'error'))
 const tools=el('div','','bar')
 tools.append(button('요청 다시 편집',()=>{
  input.value=text
  $('device').value=job.device||'auto'
  if(team)rows.forEach(({agent,model},i)=>{agent.value=team[i].agent;model.value=team[i].model})
  else{reviewer.value=r;writer.value=w}
  choose(debate?'debate':team?'roles':'basic')
  navigate(project);input.focus()
 },'secondary'))
 if(error&&(review||team)){
  tools.append(button('이어서 실행',()=>submit({resume:job.id}),'primary'))
  if(job.device!=='cpu')tools.append(button('CPU로 재개',()=>submit({resume:job.id,device:'cpu'}),'secondary'))
 }
 if(output)tools.append(button('결과 다운로드',()=>{
  const a=el('a','')
  a.href=URL.createObjectURL(new Blob([lines.map(([role,name,body])=>[role,name].filter(Boolean).join(' · ')+'\n'+body).join('\n\n')],{type:'text/plain;charset=utf-8'}))
  a.download='workspace-'+current.slice(0,8)+'.txt';a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
 },'primary'))
 view.append(tools)
}
async function sync(){
 const latest=await api('/jobs')
 const changed=JSON.stringify(latest)!==JSON.stringify(jobs)
 jobs=latest
 jobs.forEach(j=>projectNames.add(j.project))
 if(changed)render()
}
async function submit(body){
 if(posting)return
 posting=true;update()
 try{
  const {id}=await api('/jobs',body)
  if(!body.resume)input.value=''
  await sync()
  navigate(body.project||project,id)
  await refresh()
 }catch(e){$('error').textContent=e.message}
 finally{posting=false;update()}
}
$('run').onclick=()=>{
 const data={project,input:input.value.trim(),device:$('device').value,mode}
 if(mode==='basic')Object.assign(data,{reviewer:reviewer.value,writer:writer.value})
 else data.team=rows.map(({agent,model})=>({agent:agent.value,model:model.value}))
 if(data.reviewer==='Gemini'){
  if(!confirm('입력한 요청 전체를 Google Gemini에 1회 전송합니다. 개인 정보와 기밀이 없는지 확인했나요?'))return
  data.consent=true
 }
 submit(data)
}
$('new').onclick=()=>{input.value='';navigate(project);input.focus()}
input.oninput=reviewer.onchange=writer.onchange=update
const examples=['CNN과 Transformer를 처음 배우는 사람을 위한 4주 학습 계획을 작성해 줘. 매주 실습 목표를 포함해 줘.','다음 공지를 짧고 자연스럽게 다듬어 줘.\n\n팀에서 매주 금요일마다 진행하고 있었던 회의를 다음 주부터 수요일 오전 10시로 바꾸기로 했습니다.','소규모 팀이 회의 시간을 줄일 수 있는 아이디어 3개와 각각의 실행 방법을 제안해 줘.']
document.querySelectorAll('.examples button').forEach((b,i)=>b.onclick=()=>{input.value=examples[i];input.focus();update()})
const modal=$('dialog'),details=$('details')
$('settings').onclick=$('status').onclick=async()=>{
 details.replaceChildren(el('h2','연결 설정'),el('p','확인 중…'))
 if(!modal.open)modal.showModal()
 try{
  await refresh()
  const {gemini:g,models}=status
  const devices=status.running?.map(m=>m.name+' · '+(m.vram?'GPU '+m.vram+' MiB':'CPU')).join(', ')
  details.replaceChildren(el('h2','연결 설정'),el('strong',devices||'Ollama · 대기'),el('p',models?.join(', ')||'Ollama 앱과 로컬 모델을 확인하세요.'),
  el('strong','Gemini · '+(g.configured?'키 등록됨':'키 없음')),el('p','오늘 이 앱에서 '+g.used+' / '+g.limit+'회 사용 (UTC 기준)'),
  el('p','프로젝트 .env에 GEMINI_API_KEY를 설정하면 검토 모델로 선택할 수 있어요. 실제 인증은 요청할 때 확인합니다.'),
  button('연결 새로고침',$('settings').onclick,'primary'))
 }catch{details.append(el('p','서버를 확인하세요.'))}
}
$('add').onclick=()=>{
 const name=el('input','');name.maxLength=40;name.placeholder='프로젝트 이름'
 const create=()=>{const p=name.value.trim();if(!p)return;projectNames.add(p);localStorage.projects=JSON.stringify([...projectNames]);modal.close();navigate(p)}
 name.onkeydown=e=>{if(e.key==='Enter')create()}
 details.replaceChildren(el('h2','새 프로젝트'),name,button('만들기',create,'primary'))
 modal.showModal();name.focus()
}
$('menu').onclick=()=>document.querySelector('aside').classList.toggle('open')
document.addEventListener('click',e=>{if(!e.target.closest('aside,#menu'))document.querySelector('aside').classList.remove('open')})
async function poll(){
 try{await sync();if($('error').textContent==='서버 연결 끊김')$('error').textContent=''}
 catch{$('error').textContent='서버 연결 끊김'}
 setTimeout(poll,active()?800:5000)
}
choose(mode);render();refresh().catch(()=>{$('status').textContent='연결 확인 필요'});poll()
