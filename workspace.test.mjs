import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {workspace} from './workspace.mjs'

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
