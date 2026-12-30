import {randomBytes} from 'node:crypto'

// A short-lived capability for one explicitly selected local turn. No account credentials.
export function tickets(now=Date.now){
  const pending=new Map()
  return {
    revoke(id){pending.delete(id)},
    issue(job){
      const key=randomBytes(32).toString('hex')
      const expires=now()+600000
      pending.set(job.id,{key,turn:job.wait.turn,expires})
      return {id:job.id,key,expires}
    },
    lookup(job,auth){
      const token=pending.get(job?.id)
      if(!token||token.expires<=now()||!job.wait||job.wait.turn!==token.turn||
        auth!=='Bearer '+token.key)return null
      return token
    }
  }
}
