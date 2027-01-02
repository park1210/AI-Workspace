import {randomUUID} from 'node:crypto'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {evaluate,officeTeam,officePrompt} from './delegation.mjs'
import {exchange,fileModel} from './file-handoff.mjs'
import {driveModel} from './drive-handoff.mjs'

const members=[
  {agent:'뮤즈',role:'팀장',model:driveModel,limit:5},
  {agent:'피클',role:'공지 작성',model:driveModel,limit:2},
  {agent:'Dots',role:'최종 점검',model:fileModel,limit:1}
]
const input='금요일 오후 3시 도서관에서 열리는 무료 AI 모임 모집 공지 한 문장을 완성하세요. 금요일, 오후 3시, 도서관, 무료, AI를 반드시 포함하세요.'
const hints=[
  '검증을 위해 1번 피클에게 공지 작성, 2번 Dots에게 최종 요건 점검을 이 순서로 배분하세요. 두 업무를 구체화하세요.',
  '이번 최초 초안에서만 검증을 위해 시각을 의도적으로 생략하세요. 금요일, 도서관, 무료, AI는 포함하세요. 공지문만 출력하세요.',
  '누락된 필수 항목이 있으면 redo를 선택하고 reason에 누락 항목과 정확한 수정 지시를 적으세요.',
  '수정본에는 시각을 포함해 모든 필수 항목을 반영하세요.',
  '수정본을 모든 필수 항목과 대조하세요.',
  '팀원결과의 수정본을 점검하고 충족하면 "확인 완료"와 금요일, 오후 3시, 도서관, 무료, AI를 포함한 점검 결과를 작성하세요.',
  'Dots는 공지 작성이 아닌 최종 요건 점검 담당입니다. 해당 점검 결과를 검토하세요.',
  '점검 의견은 제외하고 모든 필수 항목을 담은 공지 한 문장만 출력하세요.'
]
function validate(run,text){
  const i=run.index,team=structuredClone(run.team)
  if(!evaluate(team,i,text))return '배분 배열 또는 검토 객체 형식이 잘못되었습니다.'
  const s=team[i],body=text.replace(/\s/g,'')
  if(i===0&&team[1].slot!==1)return '피클 작성 후 Dots 점검 순서가 필요합니다.'
  if(i===2&&(s.decision!=='redo'||!/시각|시간|3시|15시|15:00/.test(s.reason)))return '시각 누락을 지적한 재작업 지시가 없습니다.'
  if((i===4||i===6)&&s.decision!=='pass')return '수정본 또는 점검 결과가 검토를 통과하지 못했습니다.'
  if([1,3,5,7].includes(i)){
    if(!['금요일','도서관','무료','AI'].every(word=>body.toUpperCase().includes(word)))return '필수 항목 누락'
    if(i===1?/오후|오전|\d시|\d:\d/.test(body):!body.includes('오후3시'))return '검증용 시각 조건 불일치'
    if(i===5&&!body.includes('확인완료'))return 'Dots 확인 문구 누락'
  }
  s.text=text.trim()
  run.team=team
}

// Isolated drill. Use the production planning, review, prompt and file protocol.
export function autonomous(db,drive,root,now){
  db.exec('CREATE TABLE IF NOT EXISTS autonomous_runs (id INTEGER PRIMARY KEY, data TEXT)')
  let run=JSON.parse(db.prepare('SELECT data FROM autonomous_runs ORDER BY id DESC LIMIT 1').get()?.data||'null')
  function save(){
    db.prepare('INSERT OR REPLACE INTO autonomous_runs(id,data) VALUES(?,?)').run(run.seq,JSON.stringify(run))
  }
  function status(){
    if(!run)return {state:'idle'}
    const step=run.team[run.index]
    const age=step?.sent!=null?now()-step.sent:0
    const threshold=step?.agent==='Dots'?32:7
    return {...run,threshold,delayed:run.state==='running'&&age>=threshold*60000,
      boxes:members.map(({agent,limit})=>({agent,limit,path:run.boxes[agent]}))}
  }
  function tick(){
    if(run?.state!=='running')return
    const t=now()
    if(t>=run.expires){run.state='expired';save();return}
    const i=run.index,s=run.team[i]
    if(!s.turn){
      s.turn=randomUUID()
      s.prompt=officePrompt(run,i).join('\n\n')+'\n'+hints[i]+'\n답변은 1,200자 이하입니다. JSON 배열이나 객체도 text 안에서는 문자열로 저장하세요.'
      save()
    }
    const job={...run,wait:{index:i,turn:s.turn,prompt:s.prompt,relay:true,published:s.sent!=null}}
    const result=s.model===fileModel?exchange(join(root,run.id),job):drive.transfer(job)
    const before=JSON.stringify(s)
    if(result.dir&&s.sent==null)s.sent=t
    s.error=result.error||''
    if(result.text){
      s.error=result.text.length>1200?'답변 길이 초과':validate(run,result.text)||''
      if(!s.error){
        run.team[i].received=t
        run.team[i].error=''
        run.index++
        if(run.index===8)run.state='approval'
        save()
        return
      }
    }
    if(before!==JSON.stringify(s))save()
  }
  function act({action,id,consent,agent}){
    if(action==='prepare'&&consent===true&&!['ready','running','approval'].includes(run?.state)){
      const token=randomUUID(),boxes={}
      for(const m of members){
        if(m.model===driveModel)boxes[m.agent]=drive.prepare(m.agent,token)
        else{
          boxes.Dots=join(root,token,'dots')
          mkdirSync(boxes.Dots,{recursive:true})
        }
        if(!boxes[m.agent])return null
      }
      run={seq:(run?.seq||0)+1,id:token,input,boxes,team:officeTeam(members,1),index:0,state:'ready',manual:[]}
    }else if(!run||run.id!==id)return null
    else if(action==='start'&&run.state==='ready'){
      run.state='running';run.started=now();run.expires=now()+65*60000
    }else if(action==='stop'&&['ready','running','approval'].includes(run.state))run.state='stopped'
    else if(action==='manual'&&members.some(m=>m.agent===agent)&&!run.manual.includes(agent)){
      run.manual.push(agent);run.confirmed=false
    }else if(action==='confirm'&&['approval','approved'].includes(run.state)&&!run.manual.length)run.confirmed=true
    else if(action==='approve'&&run.state==='approval'){run.state='approved';run.approvedAt=now()}
    else return null
    save()
    tick()
    return status()
  }
  return {tick,status,act}
}
