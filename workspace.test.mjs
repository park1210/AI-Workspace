import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {workspace} from './workspace.mjs'
import {prepare,verify} from './dots-file-check.mjs'
import {mkdtempSync,readFileSync,writeFileSync,rmSync,renameSync,existsSync} from 'node:fs'
import {validFile} from './file-handoff.mjs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {relay} from './collaboration-check.mjs'
import {driveInbox} from './drive-handoff.mjs'
import {runInNewContext} from 'node:vm'
import {watch} from './drive-watch.mjs'
import {desks} from './drive-desk.mjs'
import {autonomous} from './autonomous.mjs'

function sandboxDrive(t){
  const dir=mkdtempSync(join(tmpdir(),'drive-watch-'))
  const mount=mkdtempSync(join(dir,'mount-'))
  const db=new DatabaseSync(':memory:')
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  for(const path of [dir,mount])for(const agent of ['pickle','muse'])
    writeFileSync(join(path,agent+'-check-043.txt'),'123456 123 456')
  return {dir,mount,db,drive:driveInbox(dir,mount)}
}

test('autonomous handoff requires all eight file turns and a separate owner decision across restarts',t=>{
  const {dir,mount,db,drive}=sandboxDrive(t)
  let now=10000
  const open=()=>autonomous(db,drive,join(dir,'test'),()=>now)
  let trial=open()
  assert.equal(trial.act({action:'prepare'}),null)
  const {id,boxes}=trial.act({action:'prepare',consent:true})
  assert.equal(trial.act({id:'wrong',action:'start'}),null)
  trial.act({id,action:'start'})
  const final='금요일 오후 3시 도서관에서 무료 AI 모임을 엽니다.'
  const answers=[JSON.stringify([{member:1,task:'공지'},{member:2,task:'점검'}]),
    '금요일 도서관 무료 AI 모임 초안입니다.',JSON.stringify({decision:'redo',reason:'오후 3시를 보완하세요'}),
    final,pass,'확인 완료 '+final,pass,final]
  for(const [i,answer] of answers.entries()){
    trial=open()
    trial.tick()
    const r=trial.status(),s=r.team[i]
    assert.equal(r.index,i)
    assert.equal(s.agent,['뮤즈','피클','뮤즈','피클','뮤즈','Dots','뮤즈','뮤즈'][i])
    assert.equal(trial.act({id,action:'approve'}),null)
    const path=boxes.find(b=>b.agent===s.agent).path
    const folder=join(s.agent==='Dots'?path:join(mount,...path.split('/').slice(1)),s.turn)
    const {turn,prompt}=JSON.parse(readFileSync(join(folder,'request.json'),'utf8'))
    if(i===3)assert.match(prompt,/보완하세요/)
    if(i===5||i===7)assert.doesNotMatch(prompt,/초안입니다/)
    const reply=(text,token=turn)=>{
      writeFileSync(join(folder,'reply.json'),JSON.stringify({turn:token,text}))
      trial.tick()
    }
    if(i===0){
      now+=420000;trial.tick()
      assert.equal(trial.status().delayed,true)
      reply(answer,'stale')
      assert.equal(trial.status().index,0)
    }
    if(i===2){
      reply(pass)
      assert.equal(trial.status().index,2)
      assert.equal(trial.status().team.length,6)
    }
    now+=300000
    reply(answer)
    assert.equal(trial.status().index,i+1)
  }
  assert.equal(open().status().state,'approval')
  assert.equal(trial.act({id,action:'confirm'}).confirmed,true)
  assert.equal(trial.act({id,action:'manual',agent:'Dots'}).confirmed,false)
  assert.equal(trial.act({id,action:'confirm'}),null)
  assert.equal(trial.act({id,action:'approve'}).state,'approved')
  assert.equal(trial.act({id,action:'approve'}),null)
})

test('stopping or timing out a drill prevents later delivery',t=>{
  const {dir,db,drive}=sandboxDrive(t)
  let now=10
  const trial=autonomous(db,drive,join(dir,'test'),()=>now)
  const prepare=()=>trial.act({action:'prepare',consent:true}).id
  const first=prepare()
  trial.act({action:'stop',id:first})
  assert.equal(trial.act({action:'start',id:first}),null)
  const id=prepare()
  trial.act({action:'start',id})
  now+=65*60000
  trial.tick()
  assert.equal(trial.status().state,'expired')
  assert.equal(trial.status().team[1].turn,undefined)
})

test('Dots desk is PC-only, survives delayed replies and isolates Drive',async t=>{
  const {dir,mount}=sandboxDrive(t)
  let now=1000
  const server=workspace({path:join(dir,'jobs.db'),drivePath:mount,now:()=>now})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  const send=(path,data)=>fetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(data)})
  const get=async()=> (await (await fetch(origin+'/jobs')).json())[0]
  try{
    const project='PC',agent='Dots'
    const open=(minutes,checks)=>send('/desks',{action:'open',agent,project,minutes,checks})
    assert.equal((await open(5,2)).status,409)
    assert.equal((await open(30,3)).status,409)
    const [desk]=await (await open(30,2)).json()
    assert.equal(desk.box,join(dir,'handoffs','dots',desk.id))
    const team=[{agent,model:'파일 인계'},{agent:'피클',model:'외부 인계'},{agent:'뮤즈',model:'외부 인계'}]
    await send('/jobs',{project,input:'검증',team,desks:[desk.id]})
    const j=await get()
    assert.equal(j.file.dir,join(desk.box,j.wait.turn))
    assert.equal(existsSync(join(mount,'dots')),false)
    now+=31*60000
    assert.equal((await get()).file.delay,0)
    now+=60000
    assert.equal((await get()).file.delay,32)
    writeFileSync(join(j.file.dir,'reply.json'),JSON.stringify({turn:j.wait.turn,text:'점검'}))
    for(let i=0;i<35&&(await get()).wait.index===0;i++)await new Promise(r=>setTimeout(r,100))
    assert.equal((await get()).wait.index,1)
  }finally{await new Promise(r=>server.close(r))}
})

test('watch publishes unseen challenges on different ticks, restores, checks digits and keeps agents independent',t=>{
  const {db,drive,mount}=sandboxDrive(t)
  let clock=10000
  const open=()=>watch(db,drive,()=>clock)
  let w=open()
  const agent='피클'
  assert.equal(w.act({agent,action:'prepare',minutes:1}),null)
  const [{id}]=w.act({agent,action:'prepare',minutes:5})
  const folder=join(mount,'pickle',id)
  assert.ok(existsSync(folder))
  assert.equal(w.act({agent,action:'start',id:'old'}),null)
  const [,m]=w.act({agent:'뮤즈',action:'prepare'})
  w.act({agent:'뮤즈',id:m.id,action:'start'})
  w.act({agent,action:'start',id})
  const steps=()=>JSON.parse(db.prepare('SELECT data FROM drive_watch WHERE agent=?').get(agent).data).steps
  clock+=14999
  w.tick()
  assert.ok(steps().every(s=>!s.turn))
  clock++
  w.tick()
  const [a,b]=steps()
  assert.ok(a.sent&&!b.turn)
  const reply=(s,value)=>writeFileSync(join(folder,s.turn,'reply.json'),JSON.stringify({turn:s.turn,text:String(value)}))
  reply(a,0)
  w.tick()
  assert.match(w.status()[0].steps[0].error,/불일치/)
  reply(a,a.a+a.b)
  w=open();w.tick()
  assert.ok(w.status()[0].steps[0].received)
  assert.ok(!JSON.stringify(w.status()).includes(a.turn))
  clock+=345000
  w.tick()
  const second=steps()[1]
  assert.notEqual(a.turn,second.turn)
  reply(second,second.a+second.b)
  w.tick()
  assert.equal(w.status()[0].state,'complete')
  assert.equal(w.act({agent,action:'confirm',id})[0].confirmed,true)
  assert.equal(w.act({agent,action:'manual',id})[0].confirmed,false)
  assert.equal(w.act({agent,action:'confirm',id}),null)
  clock+=900000
  w.tick()
  assert.equal(w.status()[1].state,'expired')
})

test('desk cannot be rebound across projects, replacements or expiry',t=>{
  const {db,drive}=sandboxDrive(t)
  let clock=1000
  const d=desks(db,drive,()=>clock)
  const opts={agent:'피클',project:'A',minutes:5,checks:2,action:'open'}
  const member={agent:'피클',model:'Drive 인계'}
  assert.equal(d.act({...opts,minutes:0}),false)
  assert.ok(d.act(opts))
  assert.equal(d.act(opts),false)
  const {id}=d.active()[0]
  const job={project:'A',desks:JSON.stringify([id])}
  assert.equal(d.bind([id],'B',[member]),null)
  assert.equal(d.bind([id],'A',[{...member,model:'파일 인계'}]),null)
  assert.deepEqual(d.bind([id],'A',[member]),[id])
  assert.equal(d.route(job,member),id)
  assert.equal(d.act({...opts,id:'stale',action:'close'}),false)
  assert.equal(d.act({...opts,id,action:'close'}),true)
  assert.ok(d.act(opts))
  assert.equal(d.route(job,member),undefined)
  clock+=600000
  assert.equal(d.active().length,0)
})

test('watch stop and unsupported decisions leave future turns unpublished',t=>{
  const {db,drive}=sandboxDrive(t)
  let clock=5000
  const w=watch(db,drive,()=>clock)
  for(const [agent,action] of [['뮤즈','stop'],['피클','unsupported']]){
    const {id}=w.act({action:'prepare',agent}).find(r=>r.agent===agent)
    w.act({action:'start',agent,id})
    w.act({action,agent,id})
  }
  clock+=400000
  w.tick()
  assert.ok(w.status().every(r=>r.steps.every(s=>!s.sent)))
})

test('session routes only authorized jobs to the same Drive folder and keeps published turns readable after close',async t=>{
  const {dir,mount}=sandboxDrive(t)
  const server=workspace({path:join(dir,'jobs.sqlite'),drivePath:mount})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port
  const api=(path,body)=>fetch(base+path,body?{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify(body)}:{})
  try{
    const agent='피클',project='비공개'
    const team=[{agent,model:'Drive 인계'},{agent:'뮤즈',model:'외부 인계'},{agent:'Dots',model:'파일 인계'}]
    const [desk]=await (await api('/desks',{action:'open',agent,project,minutes:5,checks:4})).json()
    const job={team,project,input:'내부 자료',mode:'roles',desks:[desk.id],driveConsent:true}
    assert.equal((await api('/jobs',{...job,driveConsent:false})).status,400)
    assert.equal((await api('/jobs',{...job,project:'타 프로젝트'})).status,409)
    for(let i=0;i<2;i++)assert.equal((await api('/jobs',job)).status,202)
    const jobs=async()=> (await api('/jobs')).json()
    const [a,b]=await jobs()
    for(const j of [a,b])assert.equal(j.file.dir,join(mount,'pickle',desk.id,j.wait.turn))
    assert.notEqual(a.wait.turn,b.wait.turn)
    await api('/desks',{agent,action:'close',id:desk.id})
    assert.equal((await api('/jobs',job)).status,409)
    const {id}=await (await api('/jobs',{...job,desks:[]})).json()
    const fresh=(await jobs()).find(j=>j.id===id)
    assert.equal(fresh.file.dir,join(mount,'pickle',id,fresh.wait.turn))
    writeFileSync(join(a.file.dir,'reply.json'),JSON.stringify({turn:a.wait.turn,text:'내부 답변'}))
    for(let n=0;n<40&&(await jobs()).find(j=>j.id===a.id).wait.index===0;n++)await new Promise(r=>setTimeout(r,100))
    assert.equal((await jobs()).find(j=>j.id===a.id).wait.index,1)
    assert.equal((await api('/snapshot',{})).status,400)
    const {file}=await (await api('/snapshot',{driveConsent:true})).json()
    const report=readFileSync(join(mount,file.split('/').at(-1)),'utf8')
    assert.match(report,/응답 대기  3건/)
    assert.doesNotMatch(report,/비공개|내부|피클|뮤즈|Dots/)
  }finally{await new Promise(r=>server.close(r))}
})

test('unpublished handoff leaves a closed desk if Drive reconnects later',async t=>{
  const {dir,mount}=sandboxDrive(t)
  const server=workspace({path:join(dir,'jobs.sqlite'),drivePath:mount})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  const send=(path,data)=>fetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(data)})
  const get=async()=> (await (await fetch(origin+'/jobs')).json())[0]
  try{
    const project='A',agent='피클'
    const [desk]=await (await send('/desks',{action:'open',agent,project,minutes:5,checks:3})).json()
    const team=[{agent:'뮤즈',model:'외부 인계'},{agent,model:'Drive 인계'},{agent:'Dots',model:'외부 인계'}]
    const {id}=await (await send('/jobs',{project,input:'테스트',team,desks:[desk.id],driveConsent:true})).json()
    const file=join(mount,'pickle-check-043.txt')
    renameSync(file,file+'.offline')
    await send('/jobs',{reply:id,turn:(await get()).wait.turn,text:'기획안'})
    const blocked=await get()
    assert.equal(blocked.wait.desk,desk.id)
    assert.ok(!blocked.wait.published)
    await send('/desks',{agent,action:'close',id:desk.id})
    renameSync(file+'.offline',file)
    for(let n=0;n<40&&!(await get()).wait.published;n++)await new Promise(r=>setTimeout(r,100))
    assert.equal((await get()).file.dir,join(mount,'pickle',id,blocked.wait.turn))
    assert.ok(!existsSync(join(mount,'pickle',desk.id,blocked.wait.turn)))
  }finally{await new Promise(r=>server.close(r))}
})

test('dashboard separates substitutes, counts return and recheck, recommends after three originals',()=>{
  const stats=runInNewContext(readFileSync(new URL('./web/dashboard.js',import.meta.url),'utf8')+'\nperformanceStats')
  const worker={agent:'피클',model:'파일 인계',role:'작성',phase:'task',text:'공지',accepted:true,startedAt:1000,completedAt:4000}
  const review={agent:'뮤즈',model:'qwen',phase:'review',decision:'pass',text:'통과'}
  const jobs=[{team:[{...worker,accepted:false},{...review,decision:'redo'},{...worker,phase:'rework'},review]},
    {team:[worker,review]},{team:[{...worker,source:'한도 대체 · qwen'},review]}]
  assert.equal(stats(jobs).picks[0].best,undefined)
  const {people,picks}=stats([...jobs,{team:[worker,review]}])
  assert.equal(picks[0].best.passed,2)
  assert.equal(people.length,3)
  const [p,m]=people
  assert.deepEqual([p.done,p.returns,p.graded,p.rework,p.seconds],[4,1,4,1,12])
  assert.deepEqual([m.reviews,m.redo,m.fixed,m.rechecked],[5,1,1,1])
})

test('review drill validates five real file formats, restart, delivery boundaries and isolation',t=>{
  const dir=mkdtempSync(join(tmpdir(),'drill-'))
  const mount=mkdtempSync(join(tmpdir(),'drill-drive-'))
  const db=new DatabaseSync(':memory:')
  t.after(()=>{db.close();for(const path of [dir,mount])rmSync(path,{recursive:true,force:true})})
  for(const path of [dir,mount])for(const agent of ['pickle','muse'])
    writeFileSync(join(path,agent+'-check-043.txt'),'123456 123 456')
  const open=(review=true)=>relay(db,driveInbox(dir,mount),join(dir,'local'),Date.now,review)
  const check=open()
  const {id,team}=check.act({action:'prepare'})
  check.act({action:'start',id})
  const values=['금요일 도서관 초안',JSON.stringify({decision:'redo',reason:'시간 추가'}),'금요일 오후 3시 도서관',JSON.stringify({decision:'pass',reason:'충족'}),'확인 완료 금요일 오후 3시 도서관']
  for(const [i,s] of team.entries()){
    const root=i===4?s.folder:join(mount,...s.folder.split('/').slice(1))
    const {turn,prompt}=JSON.parse(readFileSync(join(root,'request.json'),'utf8'))
    if(i===2)assert.match(prompt,/시간 추가/)
    if(i===4)assert.doesNotMatch(prompt,/초안/)
    const code=JSON.parse(prompt).작성규칙.match(/\d{6}/)[0]
    const reply=body=>{
      writeFileSync(join(root,'reply.json'),JSON.stringify({turn,text:code+' '+body}))
      const next=open();next.tick();return next.status()
    }
    assert.equal(reply('불완전').index,i)
    assert.equal(reply(values[i]).index,i+1)
  }
  assert.equal(open().status().state,'complete')
  assert.equal(open(false).status().state,'idle')
})

test('relay prepares empty folders, checks fresh replies, preserves context, records intervention and expires',t=>{
  const dir=mkdtempSync(join(tmpdir(),'relay-'))
  const mount=mkdtempSync(join(dir,'drive-'))
  const db=new DatabaseSync(':memory:')
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  for(const path of [dir,mount])for(const agent of ['pickle','muse'])
    writeFileSync(join(path,agent+'-check-043.txt'),'123456 123 456')
  let now=1000
  const open=()=>relay(db,driveInbox(dir,mount),join(dir,'local'),()=>now)
  let check=open()
  const {id,team}=check.act({action:'prepare'})
  const folders=team.map((s,i)=>i===2?s.folder:join(mount,...s.folder.split('/').slice(1)))
  const request=i=>join(folders[i],'request.json')
  assert.ok(folders.every((d,i)=>existsSync(d)&&!existsSync(request(i))))
  assert.equal(check.act({action:'start',id:'wrong'}),null)
  check.act({action:'start',id})
  for(let i=0;i<3;i++){
    const data=JSON.parse(readFileSync(request(i),'utf8'))
    const prompt=JSON.parse(data.prompt)
    assert.equal(prompt.참고자료.length,i)
    if(i)assert.match(prompt.참고자료.at(-1),new RegExp('예제'+(i-1)))
    if(i<2)assert.ok(!existsSync(request(i+1)))
    const reply=text=>writeFileSync(join(folders[i],'reply.json'),JSON.stringify({turn:data.turn,text}))
    reply('잘못된 답변')
    check.tick()
    assert.equal(check.status().index,i)
    assert.match(check.status().team[i].error,/확인 번호/)
    if(i===1){
      assert.equal(check.act({action:'manual',id,index:0}),null)
      check.act({action:'manual',id,index:i})
    }
    reply(prompt.작성규칙.match(/\d{6}/)[0]+' 예제'+i)
    now+=100
    check=open()
    check.tick()
  }
  assert.equal(check.status().state,'complete')
  assert.equal(check.status().team[1].manual,true)
  const next=check.act({action:'prepare'})
  check.act({action:'start',id:next.id})
  now+=900000
  check.tick()
  assert.equal(check.status().state,'expired')
  const last=check.act({action:'prepare'})
  assert.equal(check.act({action:'stop',id:last.id}).state,'stopped')
})

test('Dots file check distinguishes pending, incorrect and matching replies',t=>{
  const root=mkdtempSync(join(tmpdir(),'dots-test-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const {dir,id}=prepare(root)
  const {code,a,b}=JSON.parse(readFileSync(join(dir,'request.json'),'utf8'))
  assert.equal(verify(root,id),'답변 대기 중')
  assert.throws(()=>verify(root,'../'))
  writeFileSync(join(dir,'reply.txt'),code+' 0')
  assert.equal(verify(root,id),'코드 또는 합계 불일치')
  writeFileSync(join(dir,'reply.txt'),'\uFEFF'+code+' '+(a+b)+'\r\n')
  assert.equal(verify(root,id),'파일 왕복 확인 완료')
})

const sample={project:'프로젝트',input:'회의 시간 안내문',reviewer:'qwen',writer:'qwen'}
async function harness(t){
  const stats={reviews:0,local:0,configured:true,used:0,limit:5}
  const server=workspace({
    client:()=>({models:async()=>['qwen'],generate:async(_,input)=>{
      stats.local++
      if(stats.fail)throw Error('Ollama HTTP 500')
      return input===sample.input?'검토':'완성'
    }}),
    cloud:()=>({review:async()=>{stats.reviews++;return '검토'}}),usage:()=>stats
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const base='http://127.0.0.1:'+server.address().port
  const post=(body,origin=base)=>fetch(base+'/jobs',{method:'POST',body:JSON.stringify(body),headers:{Origin:origin,'Content-Type':'application/json'}})
  const list=async()=>(await fetch(base+'/jobs')).json()
  return {stats,post,list,base}
}
test('local jobs retain project, review and result without cloud',async t=>{
  const {stats,post,list}=await harness(t)
  assert.equal((await post(sample)).status,202)
  const [j]=await list()
  assert.deepEqual([j.project,j.review,j.output,stats.local,stats.reviews],[sample.project,'검토','완성',2,0])
})
test('require consent, local model and same origin; deny private files',async t=>{
  const {base,stats,post,list}=await harness(t)
  assert.equal((await post(sample,'http://example.com')).status,403)
  assert.equal((await fetch(base+'/.env')).status,404)
  for(const fields of [{writer:'unknown'},{input:' '},{input:'a'.repeat(2001)},{reviewer:'Gemini'}]){
    assert.equal((await post({...sample,...fields})).status,400)
  }
  stats.used=5
  assert.equal((await post({...sample,reviewer:'Gemini',consent:true})).status,400)
  assert.equal(stats.reviews,0)
  assert.deepEqual(await list(),[])
})
test('resume failed writing without a second Gemini request',async t=>{
  const {stats,post,list}=await harness(t)
  stats.fail=true
  const {id}=await (await post({...sample,reviewer:'Gemini',consent:true})).json()
  assert.ok((await list())[0].error)
  stats.fail=false
  assert.equal((await post({resume:id})).status,202)
  assert.equal((await list())[0].output,'완성')
  assert.equal((await post({resume:id})).status,400)
  assert.equal(stats.reviews,1)
})

const members=['피클','뮤즈','Dots'].map(agent=>({agent,model:'qwen'}))
test('role assignment stays attached to each job', async t=>{
  const {post,list}=await harness(t)
  assert.equal((await post({...sample,team:[members[0],members[0],members[1]]})).status,400)
  const first=await (await post({...sample,team:members})).json()
  await post({...sample,team:members.toReversed()})
  const jobs=await list()
  assert.equal(jobs.find(j=>j.id===first.id).team[0].agent,'피클')
  assert.equal(jobs.find(j=>j.id!==first.id).team[0].agent,'Dots')
  assert.equal(jobs[0].team[2].text,jobs[0].output)
})
test('debate: independent views, shared rebuttals and moderator summary, resume locally',async t=>{
  const {stats,post,list}=await harness(t)
  stats.fail=true
  const {id}=await (await post({...sample,mode:'debate',team:members})).json()
  stats.fail=false
  assert.equal((await post({resume:id,device:'cpu'})).status,202)
  const [job]=await list()
  assert.equal(job.team.length,7)
  assert.equal(job.team[6].agent,'피클')
  assert.equal(job.device,'cpu')
  assert.equal(stats.reviews,0)
  assert.equal(stats.local,8)
  const {turnPrompt}=await import('./team.mjs')
  for(let i=0;i<7;i++)assert.equal(JSON.parse(turnPrompt(job,i)[1]).선행자료.length,[0,0,0,3,3,3,6][i])
})

import {tickets} from './handoff.mjs'
const manualTeam=members.map(m=>({...m,model:'외부 인계'}))
test('dashboard roster and quota fallback respect opt-in, installed models and Ollama limits',async t=>{
  const {post,base,list,stats}=await harness(t)
  const save=rows=>fetch(base+'/shifts',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify(rows)})
  const rule={name:'피클',start:'00:00',end:'00:00',limit:1,seconds:10,backup:'qwen'}
  const roster=async()=> (await fetch(base+'/shifts')).json()
  assert.equal((await save([{...rule,backup:'unknown'}])).status,400)
  assert.equal((await save([rule])).status,200)
  const team=manualTeam.map((m,i)=>i===2?{...m,agent:'디자인'}:m)
  await post({...sample,team})
  assert.equal(stats.local,0)
  const {id}=await (await post({...sample,team})).json()
  const j=(await list()).find(j=>j.id===id)
  assert.equal(j.team[0].source,'한도 대체 · qwen')
  assert.equal(j.wait.index,1)
  assert.equal(stats.local,1)
  const staff=await roster()
  assert.equal(staff.find(r=>r.name==='피클').used,1)
  assert.equal(staff.find(r=>r.name==='디자인').onDuty,true)
  assert.equal(staff.find(r=>r.name==='Ollama').used,1)
  await save([{...rule,name:'Ollama',backup:''}])
  const third=await (await post({...sample,team})).json()
  assert.equal((await list()).find(j=>j.id===third.id).wait.name,'Ollama')
  assert.equal(stats.local,1)
  for(const asset of ['/dashboard.js','/dashboard.css'])assert.equal((await fetch(base+asset)).status,200)
})
test('Gemini workspace limit falls back locally without another external call',async t=>{
  const {post,base,list,stats}=await harness(t)
  const r=await fetch(base+'/shifts',{method:'POST',headers:{origin:base,'content-type':'application/json'},
    body:JSON.stringify([{name:'Gemini',start:'00:00',end:'00:00',limit:1,seconds:5,backup:'qwen'}])})
  assert.equal(r.status,200)
  for(let n=0;n<2;n++)await post({...sample,reviewer:'Gemini',consent:true})
  assert.equal(stats.reviews,1)
  assert.equal((await list()).filter(j=>j.reviewSource==='한도 대체 · qwen').length,1)
})
const plan=JSON.stringify([{member:2,task:'목차 구성'},{member:1,task:'근거 확인'}])
const pass=JSON.stringify({decision:'pass',reason:'요건 충족'})
test('office file flow hands rejected Drive draft back, then shares only the correction with Dots',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'office-mixed-'))
  const drivePath=mkdtempSync(join(dir,'mount-'))
  for(const path of [dir,drivePath])for(const agent of ['pickle','muse'])
    writeFileSync(join(path,agent+'-check-043.txt'),'123456 123 456')
  const server=workspace({path:join(dir,'db.sqlite'),drivePath})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(async()=>{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true})})
  const origin='http://127.0.0.1:'+server.address().port
  const team=['뮤즈','피클','Dots'].map((agent,i)=>({agent,model:i===2?'파일 인계':'Drive 인계'}))
  const post=body=>fetch(origin+'/jobs',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)})
  const get=async()=> (await (await fetch(origin+'/jobs')).json())[0]
  const data={...sample,mode:'office',team,driveConsent:true,reworkLimit:1}
  const {id}=await (await post(data)).json()
  const replies=[JSON.stringify([{member:1,task:'공지'},{member:2,task:'최종 확인'}]),'폐기된 초안',
    JSON.stringify({decision:'redo',reason:'시각 추가'}),'오후 3시',pass,'확인 완료',pass,'최종본']
  for(const [i,text] of replies.entries()){
    const {file,wait,team:steps}=await get()
    assert.equal(wait.index,i)
    assert.equal(steps[i].agent,['뮤즈','피클','뮤즈','피클','뮤즈','Dots','뮤즈','뮤즈'][i])
    assert.equal(file.dir.startsWith(drivePath),i!==5)
    if(i===3)assert.match(wait.prompt,/시각 추가/)
    if(i===5||i===7){
      assert.match(wait.prompt,/오후 3시/)
      assert.doesNotMatch(wait.prompt,/폐기된 초안/)
    }
    writeFileSync(join(file.dir,'reply.json'),JSON.stringify({turn:wait.turn,text}))
    for(let n=0;n<45&&(await get()).wait.turn===wait.turn;n++)await new Promise(r=>setTimeout(r,100))
  }
  const j=await get()
  assert.equal(j.wait.kind,'approval')
  assert.equal(j.output,null)
  assert.ok(j.team.every(s=>s.completedAt>=s.startedAt))
  await post({id,turn:j.wait.turn,decision:'approve'})
  assert.equal((await get()).output,'최종본')
})
test('zero automatic retries requires owner permission on the first rejection',async t=>{
  const {post,list}=await harness(t)
  const data={...sample,team:manualTeam,mode:'office',reworkLimit:0}
  for(const reworkLimit of [-1,6,0.5,'1',null])assert.equal((await post({...data,reworkLimit})).status,400)
  const {id}=await (await post(data)).json()
  for(const text of [plan,'초안',JSON.stringify({decision:'redo',reason:'시간 추가'})])
    await post({reply:id,turn:(await list())[0].wait.turn,text})
  assert.equal((await list())[0].wait.kind,'escalation')
})
test('file review survives restart and returns instructions to the original worker',async t=>{
  const root=mkdtempSync(join(tmpdir(),'review-'))
  let server,base
  const start=async()=>{
    server=workspace({path:join(root,'office.sqlite')})
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    base='http://127.0.0.1:'+server.address().port
  }
  const close=()=>new Promise(r=>server.close(r))
  t.after(async()=>{if(server.listening)await close();rmSync(root,{recursive:true,force:true})})
  await start()
  const post=body=>fetch(base+'/jobs',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify(body)})
  const current=async()=> (await (await fetch(base+'/jobs')).json())[0]
  const team=manualTeam.map((s,i)=>i?s:{...s,model:'파일 인계'})
  const {id}=await (await post({...sample,team,mode:'office'})).json()
  await post({reply:id,turn:(await current()).wait.turn,text:plan})
  await post({reply:id,turn:(await current()).wait.turn,text:'시간 미정'})
  const {file,wait}=await current()
  assert.equal(wait.kind,'file')
  await close()
  const text=JSON.stringify({decision:'redo',reason:'시각을 확인하세요'})
  writeFileSync(join(file.dir,'reply.json'),JSON.stringify({turn:wait.turn,text}))
  await start()
  const j=await current()
  assert.equal(j.team[j.wait.index].phase,'rework')
  assert.equal(j.team[j.wait.index].agent,'Dots')
  assert.match(j.wait.prompt,/시각을 확인하세요/)
})
test('manager sends back, transfers, escalates and excludes rejected copies',async t=>{
  const {post,list,base}=await harness(t)
  const settings={project:sample.project,members:manualTeam,mode:'office',rounds:1}
  const save=await fetch(base+'/teams',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify(settings)})
  assert.equal(save.status,200)
  assert.equal((await (await fetch(base+'/teams')).json())[0][1].members[2].agent,'Dots')
  const data={...sample,team:manualTeam,mode:'office',priority:2,due:'2027-02-28'}
  assert.equal((await post({...data,due:'2027-02-29'})).status,400)
  const {id}=await (await post(data)).json()
  const current=async()=> (await list())[0]
  const reply=async text=>post({reply:id,turn:(await current()).wait.turn,text})
  assert.equal((await current()).priority,2)
  await reply(plan)
  for(const decision of ['redo','transfer','redo']){
    await reply('폐기할 원고')
    assert.equal((await reply('통과')).status,400)
    await reply(JSON.stringify({decision,reason:'시각 추가'}))
    const j=await current()
    if(j.wait.kind==='escalation')break
    assert.match(j.wait.prompt,/시각 추가/)
    assert.match(j.wait.prompt,/폐기할 원고/)
    assert.equal(j.team[j.wait.index].agent,decision==='redo'?'Dots':'뮤즈')
  }
  const {wait,team}=await current()
  assert.equal(wait.kind,'escalation')
  assert.equal(team[wait.index].attempt,3)
  assert.equal((await post({id,turn:wait.turn,decision:'approve'})).status,409)
  await post({id,turn:wait.turn,decision:'continue'})
  await reply('오후 3시')
  await reply(pass)
  assert.doesNotMatch((await current()).wait.prompt,/폐기할 원고/)
  await reply('근거 확보')
  await reply(pass)
  assert.match((await current()).wait.prompt,/오후 3시/)
  assert.doesNotMatch((await current()).wait.prompt,/폐기할 원고/)
  await reply('최종안')
  assert.equal((await current()).wait.kind,'approval')
})
test('office manager controls assignment order and only owner finalizes revised report',async t=>{
  const {post,list}=await harness(t)
  const {id}=await (await post({...sample,team:manualTeam,mode:'office'})).json()
  const current=async()=> (await list())[0]
  const reply=async text=>post({reply:id,turn:(await current()).wait.turn,text})
  assert.equal((await reply('[{"member":2,"task":"x"},{"member":2,"task":"y"}]')).status,400)
  assert.equal((await reply(plan)).status,200)
  assert.equal((await current()).team[1].agent,'Dots')
  assert.match((await current()).wait.prompt,/목차 구성/)
  await reply('초안')
  await reply(pass)
  assert.match((await current()).wait.prompt,/초안/)
  await reply('검토 완료')
  await reply(pass)
  assert.match((await current()).wait.prompt,/검토 완료/)
  await reply('보고서')
  const draft=await current()
  assert.equal(draft.wait.kind,'approval')
  assert.equal(draft.output,null)
  assert.equal((await reply('승인')).status,409)
  const old={id,turn:draft.wait.turn,decision:'approve'}
  await post({...old,decision:'revise',text:'제목 수정'})
  assert.match((await current()).wait.prompt,/제목 수정/)
  await reply('수정 완료')
  assert.equal((await post(old)).status,409)
  const approval={...old,turn:(await current()).wait.turn}
  assert.equal((await post(approval)).status,200)
  assert.equal((await current()).output,'수정 완료')
  assert.equal((await post(approval)).status,409)
})
test('Gemini work waits for its window, and saving new hours releases it once',async t=>{
  const {base,stats,post,list}=await harness(t)
  const set=rule=>fetch(base+'/shifts',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify([rule])})
  const hour=(new Date().getHours()+3)%24
  const fmt=h=>String(h%24).padStart(2,'0')+':00'
  const rule={name:'Gemini',start:fmt(hour),end:fmt(hour+1),limit:1,seconds:300}
  await set(rule)
  const job={...sample,reviewer:'Gemini',consent:true}
  await post(job)
  assert.equal(stats.reviews,0)
  assert.equal((await list())[0].wait.name,'Gemini')
  await set({...rule,end:rule.start})
  assert.equal(stats.reviews,1)
  assert.equal((await list())[0].output,'완성')
  await post(job)
  assert.equal(stats.reviews,1)
  assert.match((await list())[0].wait.reason,/한도/)
})
test('file check cadence delays collection but never charges for polling',async t=>{
  let clock=Date.now()
  const root=mkdtempSync(join(tmpdir(),'cadence-'))
  const server=workspace({path:join(root,'jobs.sqlite'),now:()=>clock})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(async()=>{await new Promise(r=>server.close(r));rmSync(root,{recursive:true,force:true})})
  const origin='http://127.0.0.1:'+server.address().port
  const send=(path,data)=>fetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(data)})
  const first=async path=>(await (await fetch(origin+path)).json())[0]
  await send('/shifts',[{name:'피클',start:'00:00',end:'00:00',limit:1,seconds:120}])
  await send('/jobs',{...sample,team:members.map(s=>({...s,model:'파일 인계'}))})
  const j=await first('/jobs')
  writeFileSync(join(j.file.dir,'reply.json'),JSON.stringify({turn:j.wait.turn,text:'기획'}))
  clock+=119000
  await new Promise(r=>setTimeout(r,1300))
  assert.equal((await first('/jobs')).wait.index,0)
  clock+=1000
  await new Promise(r=>setTimeout(r,1300))
  assert.equal((await first('/jobs')).wait.index,1)
  assert.equal((await first('/shifts')).used,1)
})
test('office uses local structured plan and holds the report at quota until next day',async t=>{
  let clock=new Date(2026,1,2,23,55).getTime()
  let calls=0
  const root=mkdtempSync(join(tmpdir(),'shifts-'))
  let server,base
  async function start(){
    server=workspace({path:join(root,'shifts.db'),now:()=>clock,client:()=>({models:async()=>['qwen'],
      generate:async (instruction,input,schema)=>{calls++;return schema?.type==='array'?plan:schema?pass:'결과'+calls}})})
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    base='http://127.0.0.1:'+server.address().port
  }
  const close=()=>new Promise(r=>server.close(r))
  t.after(async()=>{if(server.listening)await close();rmSync(root,{recursive:true,force:true})})
  await start()
  const send=(path,data)=>fetch(base+path,{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify(data)})
  const first=async(path='/jobs')=>(await (await fetch(base+path)).json())[0]
  const config={name:'피클',start:'23:00',end:'06:00',limit:3,seconds:30}
  assert.equal((await send('/shifts',[{...config,seconds:0}])).status,400)
  assert.equal((await send('/shifts',[config])).status,200)
  await send('/jobs',{...sample,team:members,mode:'office'})
  assert.equal(calls,5)
  assert.equal((await first()).wait.kind,'shift')
  assert.equal((await first('/shifts')).used,3)
  await close()
  clock+=6*60000
  await start()
  assert.equal((await first()).wait.kind,'approval')
  assert.equal(calls,6)
  assert.equal((await first('/shifts')).used,1)
  clock=new Date(2026,1,3,6,0).getTime()
  await send('/shifts',[{...config,limit:0}])
  await send('/jobs',{...sample,team:members,mode:'office'})
  const paused=await first()
  assert.match(paused.wait.reason,/근무/)
  assert.equal((await send('/jobs',{decision:'cancel',id:paused.id,turn:paused.wait.turn})).status,200)
  assert.equal((await first()).error,'예약 취소됨')
})
test('DriveFS permits zero links only for regular Drive files',()=>{
  const stat={isFile:()=>true,nlink:0}
  assert.equal(validFile(stat,true),true)
  assert.equal(validFile(stat,false),false)
  assert.equal(validFile({...stat,nlink:2},true),false)
  assert.equal(validFile({...stat,isFile:()=>false},true),false)
})
test('Drive checks both originals, requires consent and isolates cloud and local turns',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'drive-'))
  const drivePath=mkdtempSync(join(dir,'mount-'))
  const server=workspace({path:join(dir,'db.sqlite'),drivePath,client:()=>({models:async()=>[]}),usage:()=>({})})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(async()=>{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true})})
  const origin='http://127.0.0.1:'+server.address().port
  const team=members.map((m,i)=>({...m,model:i===2?'파일 인계':'Drive 인계'}))
  const start=driveConsent=>fetch(origin+'/jobs',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({...sample,team,driveConsent})})
  const status=async()=> (await (await fetch(origin+'/status')).json()).drive
  for(const a of ['pickle','muse']){
    const name=a+'-check-043.txt'
    writeFileSync(join(dir,name),'123456 111 222')
    writeFileSync(join(drivePath,name),'123456 111 222')
  }
  writeFileSync(join(drivePath,'pickle-result-043.txt'),'123456 333')
  const verify=async value=>(await fetch(origin+'/drive-check',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({agent:'muse',value})})).json()
  assert.equal((await verify('123456 333')).match,true)
  assert.equal((await verify('123456 334')).match,false)
  assert.equal((await status()).results.pickle,'일치')
  assert.equal((await start(false)).status,400)
  const check=join(drivePath,'muse-check-043.txt')
  writeFileSync(check,'wrong')
  assert.equal((await start(true)).status,409)
  writeFileSync(check,'123456 111 222')
  const {id}=await (await start(true)).json()
  async function stage(index){
    for(let i=0;i<60;i++){
      const [j]=await (await fetch(origin+'/jobs')).json()
      if(j.wait?.index===index)return j
      await new Promise(r=>setTimeout(r,80))
    }
    assert.fail('Drive timeout')
  }
  for(const [i,a] of ['pickle','muse'].entries()){
    const j=await stage(i)
    assert.equal(j.file.box,'AI-Workspace-043/'+a+'/'+id)
    assert.equal(j.file.dir,join(drivePath,a,id,j.wait.turn))
    if(i===0){
      assert.equal(j.wait.published,true)
      const request=join(j.file.dir,'request.json')
      renameSync(request,request+'.bak')
      for(let n=0;n<50&&!(await stage(i)).file.error;n++)await new Promise(r=>setTimeout(r,80))
      assert.match((await stage(i)).file.error,/재전송/)
      assert.equal(existsSync(request),false)
      renameSync(request+'.bak',request)
    }
    writeFileSync(join(j.file.dir,'reply.json'),JSON.stringify({turn:j.wait.turn,text:'응답'}))
  }
  const last=await stage(2)
  assert.equal(last.file.dir,join(dir,'handoffs','dots',last.wait.turn))
  assert.equal(last.team[1].source,'Drive 인계')
})
test('file handoffs survive restart, reject stale replies and advance roles and debate',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'handoffs-'))
  let server,url
  const stop=()=>new Promise(r=>server.close(r))
  t.after(async()=>{if(server?.listening)await stop();rmSync(dir,{recursive:true,force:true})})
  async function start(){
    server=workspace({path:join(dir,'db.sqlite'),client:()=>{throw Error('unexpected model')}})
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    url='http://127.0.0.1:'+server.address().port+'/jobs'
  }
  await start()
  const post=body=>fetch(url,{method:'POST',headers:{origin:new URL(url).origin,'content-type':'application/json'},body:JSON.stringify(body)})
  async function until(match){
    for(let n=0;n<60;n++){
      const [job]=await (await fetch(url)).json()
      if(match(job))return job
      await new Promise(r=>setTimeout(r,80))
    }
    assert.fail('file state timeout')
  }
  const team=members.map(m=>({...m,model:'파일 인계'}))
  for(const mode of ['roles','debate']){
    const count=mode==='roles'?3:7
    const {id}=await (await post({...sample,mode,team,pause:true})).json()
    for(let i=0;i<count;i++){
      let job=await until(j=>j.id===id&&j.wait?.index===i)
      if(i===3){
        assert.equal(job.wait.kind,'note')
        assert.equal(job.file,undefined)
        await post({reply:id,turn:job.wait.turn,text:'의견'})
        job=await until(j=>j.file)
        assert.match(job.wait.prompt,/의견/)
      }
      const {turn}=job.wait
      assert.equal(job.file.dir,join(dir,'handoffs',['pickle','muse','dots'][i%3],turn))
      const request=JSON.parse(readFileSync(join(job.file.dir,'request.json'),'utf8'))
      assert.equal(request.turn,turn)
      assert.equal(request.prompt,job.wait.prompt)
      const path=join(job.file.dir,'reply.json')
      if(i===0&&mode==='roles'){
        await stop()
        writeFileSync(path,JSON.stringify({turn:'wrong',text:'stale'}))
        await start()
        assert.match((await until(j=>j.file?.error)).file.error,/turn/)
      }
      writeFileSync(path,'\uFEFF'+JSON.stringify({turn,text:'답변 '+i}))
    }
    const done=await until(j=>j.output)
    assert.equal(done.output,'답변 '+(count-1))
    assert.ok(done.team.every(s=>s.source==='파일 인계'))
  }
})
test('scoped bridge reads one prompt, expires, rejects reuse and preserves wait across restart',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'workspace-'))
 const path=join(dir,'test.sqlite')
 let server
 t.after(async()=>{if(server.listening)await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true})})
 async function start(){
   server=workspace({path,client:()=>({models:async()=>[]})})
   server.listen(0,'127.0.0.1')
   await once(server,'listening')
   return 'http://127.0.0.1:'+server.address().port
 }
 let url=await start()
 const post=(route,data,key)=>fetch(url+route,{method:'POST',headers:{'content-type':'application/json',...(key?{authorization:'Bearer '+key}:{origin:url})},body:JSON.stringify(data)})
 const get=async()=>(await (await fetch(url+'/jobs')).json())[0]
 const team=manualTeam.map((s,i)=>({...s,role:'단계 '+i,profile:'전문 분야 '+i}))
 const {id}=await (await post('/jobs',{...sample,team})).json()
 const {turn}= (await get()).wait
 const issue=async()=> (await post('/ticket',{id,turn})).json()
 const {key}=await issue()
 assert.equal((await post('/turn',{id,action:'read'},'wrong')).status,403)
 const data=await (await post('/turn',{id,action:'read'},key)).json()
 assert.deepEqual(Object.keys(data),['prompt'])
 assert.match(data.prompt,/전문 분야 0/)
 await new Promise(r=>server.close(r))
 url=await start()
 assert.equal((await get()).wait.turn,turn)
 assert.equal((await post('/turn',{id,action:'read'},key)).status,403)
 const next=await issue()
 const reply=()=>post('/turn',{id,action:'reply',text:'검토 완료'},next.key)
 assert.equal((await reply()).status,200)
 assert.equal((await reply()).status,403)
 assert.equal((await post('/jobs',{reply:id,turn,text:'다시'})).status,409)
 for(const text of ['조사','최종']){
   const wait=(await get()).wait
   assert.match(wait.prompt,/검토 완료/)
   assert.equal((await post('/jobs',{reply:id,turn:wait.turn,text})).status,200)
 }
 assert.equal((await get()).output,'최종')
 let time=0
 const tokens=tickets(()=>time),job={id,wait:{turn}}
 const bearer='Bearer '+tokens.issue(job).key
 time=600001
 assert.equal(tokens.lookup(job,bearer),null)
})
test('two debate rounds pause for user instructions and resume without duplicate turns',async t=>{
 const {post,list,stats}=await harness(t)
 const {id}=await (await post({...sample,team:members,mode:'debate',pause:true,rounds:2})).json()
 for(const n of [3,6]){
  const [job]=await list()
  assert.equal(job.wait.index,n)
  assert.equal(stats.local,n)
  assert.equal((await post({reply:id,turn:job.wait.turn,text:'비용도 비교해줘'})).status,200)
 }
 const [job]=await list()
 assert.equal(job.output,'완성')
 assert.equal(job.team.length,10)
 assert.equal(stats.local,10)
 assert.equal(stats.reviews,0)
})

test('custom agent profile and original counts survive handoff',async()=>{
 const {turnPrompt,makePlan}=await import('./team.mjs')
 const team=makePlan(members.map(s=>({...s,profile:'기획 전문가',role:'기획'})),false)
 team[0].text='요약'
 const [guide,input]=turnPrompt({team,input:'설문 50명 중 13명이 동의했다.'},1)
 assert.match(guide,/기획 전문가/)
 assert.match(JSON.parse(input).원문수치[0],/전체 인원은 50명.*13명은 일부/)
})

import {dotsCheck} from './dots-check.mjs'
test('Dots probe is separate from jobs, read before reply, single use and revocable',async t=>{
 const {base,list,stats}=await harness(t)
 const request=(route,data,browser=true)=>fetch(base+'/dots-check'+route,{
  method:'POST',headers:{'Content-Type':'application/json; charset=utf-8',...(browser?{origin:base}:{})},body:JSON.stringify(data)
 })
 const start=async()=> (await request('',{action:'start'})).json()
 const status=()=>fetch(base+'/dots-check').then(r=>r.json())
 const {id}=await start()
 assert.equal((await status()).state,'waiting')
 const read={id,action:'read'}
 assert.equal((await request('/turn',read)).status,403)
 assert.equal((await request('/turn',{id,action:'reply'},false)).status,409)
 const {nonce,a,b}=await (await request('/turn',read,false)).json()
 const state=await status()
 assert.equal(state.state,'read')
 assert.equal(state.nonce,undefined)
 const reply={id,action:'reply',nonce,answer:a+b}
 assert.equal((await request('/turn',{...reply,answer:-1},false)).status,409)
 const result=await (await request('/turn',reply,false)).json()
 assert.match(result.receipt,/^[A-F0-9]{10}$/)
 assert.equal((await status()).receipt,result.receipt)
 assert.equal((await request('/turn',reply,false)).status,409)
 const next=await start()
 assert.equal((await request('/turn',read,false)).status,409)
 await request('',{action:'cancel',id:next.id})
 assert.equal((await status()).state,'idle')
 assert.deepEqual(await list(),[])
 assert.equal(stats.local+stats.reviews,0)
})
test('Dots probe expires while waiting for the reply',()=>{
 let time=0
 const probe=dotsCheck(()=>time)
 const {id}=probe.start()
 const {nonce,a,b}=probe.exchange({id,action:'read'})
 time+=600000
 assert.equal(probe.status().state,'expired')
 assert.equal(probe.exchange({id,action:'reply',nonce,answer:a+b}),null)
})
