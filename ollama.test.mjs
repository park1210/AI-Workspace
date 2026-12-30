import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {ollama,model,draftText,saveReview,loadReview,saveResult} from './ollama.mjs'

test('local chat only receives draft and review',async()=>{
  const editor=ollama(async(url,options)=>{
    assert.equal(options.redirect,'error')
    if(url==='http://127.0.0.1:11434/api/tags')return Response.json({models:[{name:model,size:100}]})
    assert.equal(url,'http://127.0.0.1:11434/api/chat')
    const body=JSON.parse(options.body)
    assert.equal(body.model,model)
    assert.deepEqual(JSON.parse(body.messages[1].content),{draft:draftText,feedback:'compare'})
    return Response.json({done:true,done_reason:'stop',message:{content:'revision'}})
  })
  await editor.check()
  assert.equal(await editor.revise('compare'),'revision')
})
test('missing and remote models, invalid response and truncated revision fail',async()=>{
  for(const data of [{models:[]},{models:[{name:model,size:3,remote_model:'other'}]}])
    await assert.rejects(ollama(async()=>Response.json(data)).check(),/ollama pull/)
  for(const data of [{},{done:true,done_reason:'length',message:{content:'partial'}}])
    await assert.rejects(ollama(async()=>Response.json(data)).revise('sample'))
})
test('review checkpoint and write-once result',t=>{
  const dir=mkdtempSync(join(tmpdir(),'review-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const id=saveReview('feedback',true,dir)
  assert.equal(loadReview(id,dir).feedback,'feedback')
  assert.throws(()=>loadReview('../invalid',dir))
  const path=saveResult(id,'revision',dir)
  assert.match(readFileSync(path,'utf8'),/feedback[\s\S]+revision/)
  assert.throws(()=>saveResult(id,'overwrite',dir),/EEXIST/)
})
