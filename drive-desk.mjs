import {randomUUID} from 'node:crypto'
import {driveModel} from './drive-handoff.mjs'

// A desk is a bounded, opt-in inbox for one agent and one project.
export function desks(db,drive,now){
  db.exec('CREATE TABLE IF NOT EXISTS drive_desks (agent TEXT PRIMARY KEY, data TEXT)')
  const all=()=>db.prepare('SELECT data FROM drive_desks').all().map(row=>JSON.parse(row.data))
  const active=()=>all().filter(r=>r.expires>now())
  function act({action,agent,project,minutes,checks,id}){
    if(!['피클','뮤즈'].includes(agent))return false
    const current=active().find(r=>r.agent===agent)
    if(action==='close'&&current&&current.id===id){
      db.prepare('DELETE FROM drive_desks WHERE agent=?').run(agent)
      return true
    }
    if(current||action!=='open'||typeof project!=='string'||!project.trim()||project.length>40||
      !Number.isInteger(minutes)||minutes<5||minutes>60||!Number.isInteger(checks)||checks<1||checks>24)return false
    const token=randomUUID()
    const box=drive.prepare(agent,token)
    if(!box)return false
    const record={agent,project:project.trim(),id:token,box,minutes,checks,expires:now()+minutes*checks*60000}
    db.prepare('INSERT OR REPLACE INTO drive_desks VALUES(?,?)').run(agent,JSON.stringify(record))
    return true
  }
  function bind(ids,project,team){
    if(ids===undefined)return []
    if(!Array.isArray(ids)||!team||new Set(ids).size!==ids.length||ids.length>2)return null
    const chosen=active().filter(r=>ids.includes(r.id)&&r.project===project&&
      team.some(s=>s.agent===r.agent&&s.model===driveModel))
    return chosen.length===ids.length?chosen.map(r=>r.id):null
  }
  function route(job,step){
    if(step.model!==driveModel||!job.desks)return
    return active().find(r=>r.project===job.project&&r.agent===step.agent&&JSON.parse(job.desks).includes(r.id))?.id
  }
  return {active,act,bind,route}
}
