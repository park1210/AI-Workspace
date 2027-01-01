import {randomUUID,randomInt} from 'node:crypto'

const names=['피클','뮤즈']
export function watch(db,drive,now){
  db.exec('CREATE TABLE IF NOT EXISTS drive_watch (agent TEXT PRIMARY KEY,data TEXT)')
  const rows=new Map(db.prepare('SELECT * FROM drive_watch').all().map(r=>[r.agent,JSON.parse(r.data)]))
  function save(r){
    db.prepare('INSERT OR REPLACE INTO drive_watch VALUES(?,?)').run(r.agent,JSON.stringify(r))
    rows.set(r.agent,r)
  }
  function status(){
    return names.map(agent=>{
      const r=rows.get(agent)
      if(!r)return {agent,state:'idle'}
      return {...r,steps:r.steps.map(({sent,received,error,due})=>({sent,received,error,due}))}
    })
  }
  function tick(){
    for(const r of rows.values()){
      if(r.state!=='running')continue
      const t=now()
      if(t>=r.expires){r.state='expired';save(r);continue}
      for(const s of r.steps){
        if(s.received||t<s.due)continue
        if(!s.turn){
          s.turn=randomUUID()
          s.a=randomInt(100,500)
          s.b=randomInt(100,500)
          save(r)
        }
        const prompt='숫자 '+s.a+'와 '+s.b+'를 더해서 합계 숫자만 text 문자열로 답해 줘.'
        const result=drive.transfer({id:r.id,team:[{agent:r.agent,role:'자동 확인 검증'}],
          wait:{turn:s.turn,index:0,prompt,published:!!s.sent}})
        const before=JSON.stringify(s)
        if(result.dir&&!s.sent)s.sent=t
        s.error=result.error||''
        if(result.text){
          if(result.text.trim()===String(s.a+s.b))s.received=t
          else s.error='합계 불일치'
        }
        if(before!==JSON.stringify(s))save(r)
      }
      if(r.steps.every(s=>s.received)){r.state='complete';save(r)}
    }
  }
  function act({agent,action,id,minutes=5}){
    if(!names.includes(agent))return null
    const r=rows.get(agent)
    if(action==='prepare'&&!['ready','running'].includes(r?.state)){
      if(![5,10,15,30,60].includes(minutes))return null
      const token=randomUUID()
      const box=drive.prepare(agent,token)
      if(!box)return {error:'Drive 전용 폴더와 동기화를 확인하세요.'}
      save({agent,id:token,box,state:'ready',steps:[],minutes})
    }else if(!r||r.id!==id)return null
    else if(action==='start'&&r.state==='ready'){
      r.state='running'
      r.start=now()
      r.expires=r.start+(r.minutes?2*r.minutes+5:10)*60000
      r.steps=[15000,r.minutes?(r.minutes+1)*60000:150000].map(delay=>({due:r.start+delay}))
      save(r)
    }else if(action==='stop'&&['ready','running'].includes(r.state)){
      r.state='stopped';save(r)
    }else if(action==='manual'&&r.start){r.manual=true;r.confirmed=false;save(r)}
    else if(action==='unsupported'&&['ready','running'].includes(r.state)){
      r.state='unsupported';save(r)
    }else if(action==='confirm'&&r.state==='complete'&&!r.manual){r.confirmed=true;save(r)}
    else return null
    return status()
  }
  return {tick,act,status}
}
