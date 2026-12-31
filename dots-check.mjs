import {randomBytes,randomInt,randomUUID} from 'node:crypto'

// No access to jobs or task tickets. A successful response only proves a
// loopback round trip, never the identity of a remote account.
export function dotsCheck(now=Date.now){
  let test
  function status(){
    if(!test)return {state:'idle'}
    if(test.state!=='received' && now()>=test.expires)return {state:'expired'}
    const {state,id,expires,readAt,receivedAt,receipt}=test
    return {state,id,expires,readAt,receivedAt,receipt}
  }
  function start(){
    test={state:'waiting',id:randomUUID(),expires:now()+600000,
      nonce:randomBytes(16).toString('hex'),a:randomInt(10,50),b:randomInt(10,50)}
    return status()
  }
  function exchange({id,action,nonce,answer}){
    if(!test||test.id!==id||!['waiting','read'].includes(status().state))return null
    if(action==='read'){
      test.state='read'
      test.readAt??=now()
      return {nonce:test.nonce,a:test.a,b:test.b,task:'a + b'}
    }
    if(action!=='reply'||test.state!=='read'||nonce!==test.nonce||answer!==test.a+test.b)return null
    test.state='received'
    test.receivedAt=now()
    test.receipt=randomBytes(5).toString('hex').toUpperCase()
    return {receipt:test.receipt}
  }
  return {start,status,exchange,cancel(id){
    if(!test||test.id!==id)return false
    test=null
    return true
  }}
}
