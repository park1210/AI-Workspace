import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { gemini } from './gemini.mjs'
import { SQLiteDatabase } from './server/sqlite.mjs'

test('SQLite read, write, RETURNING and empty results', async () => {
  const db = new SQLiteDatabase(':memory:')
  try {
    await db.exec('CREATE TABLE t (n INTEGER)')
    assert.equal((await db.prepare('WITH a AS (SELECT 1) INSERT INTO t SELECT * FROM a').run()).meta.changes,1)
    assert.equal(await db.prepare('SELECT * FROM t WHERE n=2').first(),null)
    assert.deepEqual(await db.prepare('DELETE FROM t RETURNING n').first(),{n:1})
    assert.equal((await db.prepare('DELETE FROM t').run()).meta.changes,0)
  } finally { db.close() }
})

test('Gemini request, persistent cap, usage metadata and no sensitive fields', async t => {
  const dir=mkdtempSync(join(tmpdir(),'mock-review-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const database=join(dir,'usage.sqlite')
  let calls=0
  const request=async(url,opts)=>{
    calls++
    assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent')
    assert.equal(opts.headers['x-goog-api-key'],'fake-key')
    assert.match(opts.body,/sample-draft/)
    assert.doesNotMatch(opts.body,/fake-key/)
    return Response.json({usageMetadata:{promptTokenCount:21,candidatesTokenCount:7},
      candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'skip'},{text:'sample-feedback'}]}}]})
  }
  const create=()=>gemini({key:'fake-key',database,request})
  for(let i=0;i<5;i++) assert.equal(await create().review('sample-draft'),'sample-feedback')
  await assert.rejects(create().review('sample-draft'),/UTC/)
  assert.equal(calls,5)
  const db=new DatabaseSync(database)
  try {
    const rows=db.prepare('SELECT * FROM calls').all()
    assert.equal(rows.length,5)
    assert.equal(rows[0].input_tokens,21)
    assert.equal(rows[0].output_tokens,7)
    assert.doesNotMatch(JSON.stringify(rows),/fake-key|sample-draft|sample-feedback/)
  } finally {db.close()}
})

test('reject invalid input, 429, incomplete responses and network errors without retry',async()=>{
  let calls=0
  const client=gemini({key:'fake',database:':memory:',request:async()=>{
    calls++
    if(calls===1)return new Response('private',{status:429})
    if(calls===2)return Response.json({candidates:[]})
    throw Error('private')
  }})
  await assert.rejects(client.review(' '))
  for(const code of ['HTTP_429','invalid_response','network_error'])
    await assert.rejects(client.review('draft'),e=>e.message.includes(code)&&!e.message.includes('private'))
  assert.equal(calls,3)
})
