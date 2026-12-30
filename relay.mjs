import {randomUUID} from 'node:crypto'
export function setup(db){
 db.exec("CREATE TABLE IF NOT EXISTS handoff(id TEXT PRIMARY KEY, thread TEXT, source TEXT UNIQUE, reviewer TEXT, state TEXT, result TEXT)")
}
export function delegate(db,source,reviewer,permission){
 if(permission!=='ALLOW_REVIEW')throw Error('local only')
 const m=db.prepare("SELECT m.thread_id,m.content FROM messages m JOIN thread_members t ON t.thread_id=m.thread_id WHERE m.id=? AND t.principal_id=? AND m.type='text'").get(source,reviewer)
 if(!m)throw Error('not a member')
 db.prepare("INSERT INTO handoff VALUES(?,?,?,?,'pending',NULL) ON CONFLICT(source) DO NOTHING").run(randomUUID(),m.thread_id,source,reviewer)
 const job=db.prepare("SELECT * FROM handoff WHERE source=?").get(source)
 if(job.state!=='pending'||job.reviewer!==reviewer)throw Error('already delegated')
 return {id:job.id,reviewer,excerpt:JSON.parse(m.content)}
}
export async function recover(db,packet,authenticatedReviewer,post){
 const job=db.prepare("SELECT * FROM handoff WHERE id=?").get(packet.id)
 if(!job||job.reviewer!==authenticatedReviewer)throw Error('unexpected reviewer')
 if(typeof packet.feedback!=='string'||!packet.feedback.trim()||Buffer.byteLength(packet.feedback)>16000)throw Error('invalid feedback')
 if(job.state==='done'){
  if(job.result!==packet.feedback)throw Error('conflict')
  return false
 }
 await post({thread_id:job.thread,reply_to:job.source,type:'text',content:packet.feedback},'review-'+job.id)
 db.prepare("UPDATE handoff SET state='done',result=? WHERE id=?").run(packet.feedback,job.id)
 return true
}
