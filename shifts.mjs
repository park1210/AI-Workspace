// Daily counters and working hours follow the local clock of the Workspace PC.
const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/
const key=name=>name.trim().normalize().toLowerCase()
const pad=n=>String(n).padStart(2,'0')
const day=d=>[d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-')
const defaults={start:'00:00',end:'00:00',limit:0,seconds:1}
function working({start,end},date){
  const time=pad(date.getHours())+':'+pad(date.getMinutes())
  return start===end||(start<end?time>=start&&time<end:time>=start||time<end)
}
export function shifts(db,now){
  db.exec(`CREATE TABLE IF NOT EXISTS shifts (id TEXT PRIMARY KEY,name TEXT,config TEXT);
    CREATE TABLE IF NOT EXISTS shift_usage (id TEXT, day TEXT, used INTEGER, PRIMARY KEY(id,day))`)
  const get=db.prepare('SELECT config FROM shifts WHERE id=?')
  const count=db.prepare('SELECT used FROM shift_usage WHERE id=? AND day=?')
  const charge=db.prepare('INSERT INTO shift_usage VALUES(?,?,1) ON CONFLICT(id,day) DO UPDATE SET used=used+1')
  function rule(name){
    const id=key(name)
    const config=JSON.parse(get.get(id)?.config||'null')||defaults
    const date=new Date(now())
    return {name,...config,onDuty:working(config,date),used:count.get(id,day(date))?.used||0}
  }
  function save(rows){
    if(!Array.isArray(rows)||!rows.length||rows.length>100||rows.some(r=>!r||typeof r.name!=='string'||!r.name.trim()||r.name.length>24||
      ![r.start,r.end].every(s=>typeof s==='string'&&clock.test(s))||
      (r.backup!==undefined&&(typeof r.backup!=='string'||r.backup.length>160||r.backup&&key(r.name)==='ollama'))||
      !Number.isInteger(r.limit)||r.limit<0||r.limit>10000||!Number.isInteger(r.seconds)||r.seconds<1||r.seconds>86400)||
      new Set(rows.map(r=>key(r.name))).size!==rows.length)return false
    db.exec('BEGIN')
    try{
      const put=db.prepare('INSERT OR REPLACE INTO shifts VALUES(?,?,?)')
      for(const {name,start,end,limit,seconds,backup=''} of rows)
        put.run(key(name),name.trim(),JSON.stringify({start,end,limit,seconds,backup}))
      db.exec('COMMIT')
      return true
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  function list(extra=[]){
    const names=new Map(['피클','뮤즈','Dots','Gemini','Ollama'].map(n=>[key(n),n]))
    for(const name of extra)names.set(key(name),name)
    for(const {name} of db.prepare('SELECT name FROM shifts').all())names.set(key(name),name)
    return [...names.values()].map(rule)
  }
  function reserve(names){
    const date=new Date(now()),time=pad(date.getHours())+':'+pad(date.getMinutes())
    const agents=[...new Map(names.map(n=>[key(n),rule(n)])).values()]
    for(const {name,start,end,limit,used,seconds,onDuty:work} of agents){
      const full=limit>0&&used>=limit
      if(full||!work){
        const target=new Date(date)
        if(full||time>=start)target.setDate(target.getDate()+1)
        const opening=full&&(start>=end||start==='00:00')?'00:00':start
        const [h,m]=opening.split(':').map(Number)
        target.setHours(h,m,0,0)
        // Skip polling while we already know the agent cannot start work.
        const period=seconds*1000
        const tick=date.getTime()+Math.ceil((target-date)/period)*period
        const next=tick-target>=60000?target.getTime():tick
        return {name,reason:full?'오늘 작업 한도 도달':'근무 시간 외',start,end,seconds,next}
      }
    }
    for(const agent of agents)charge.run(key(agent.name),day(date))
    return null
  }
  return {rule,save,list,reserve}
}
