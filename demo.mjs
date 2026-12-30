import {createApplication} from './server/app.mjs'
import worker from './src/index.ts'
import {setup,delegate,recover} from './relay.mjs'
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {createInterface} from 'node:readline/promises'
import {gemini, localGemini} from './gemini.mjs'
import {draftText,ollama,saveReview,loadReview,saveResult} from './ollama.mjs'
import {existsSync} from 'node:fs'
const args=process.argv.slice(2)
const resume=args[0]==='--resume'
const team=['--team','--local','--resume'].includes(args[0])
if (args.length && (!['--manual','--gemini','--mock-gemini','--team','--local','--resume'].includes(args[0]) || args.length!==(resume?2:1))) throw Error('실행 옵션을 확인하세요.')
let reviewId=resume?args[1]:null
const saved=resume?loadReview(reviewId):null
if (resume && existsSync(join('.local/reviews',reviewId+'.txt'))) throw Error('이미 완료된 검토입니다.')
const editor=team?ollama():null
if(editor) await editor.check()
const manual=process.argv.includes('--manual')
const live=['--team','--gemini'].includes(args[0]), mock=args[0]==='--mock-gemini'||args[0]==='--local'
if ([manual,live,mock].filter(Boolean).length>1) throw Error('실행 모드는 하나만 선택하세요.')
const reviewName=mock||saved?.simulated?'Gemini 모의':live||resume?'Gemini':'뮤즈'
const editorName=team?'Ollama':'고구미'
const provider=live?localGemini():mock?gemini({
 key:'mock',database:':memory:',
 request:async()=>Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'모의 검토: 두 모델의 장단점을 비교해 주세요.'}]}}]})
}):null
const dir=mkdtempSync(join(tmpdir(),'relay-test-')),secret=randomUUID()
let app,db,url,count=0
function pass(title){console.log(++count,'PASS',title)}
async function boot(){
 app=await createApplication({worker,databasePath:join(dir,'test.sqlite'),migrationsDirectory:'migrations',setupSecret:secret,publicUrl:'http://127.0.0.1',assetsDirectory:dir})
 db=app.database.sqlite
 setup(db)
 app.server.listen(0,'127.0.0.1')
 await once(app.server,'listening')
 url='http://127.0.0.1:'+app.server.address().port+'/api/v1'
}
async function api(path,key,data,id=randomUUID()){
 const r=await fetch(url+path,{method:data?'POST':'GET',headers:{'Content-Type':'application/json',...(key?{Authorization:'Bearer '+key}:{}),'Idempotency-Key':id},body:JSON.stringify(data)})
 const body=await r.json()
 if(!r.ok)throw Error(path+' '+r.status+' '+JSON.stringify(body.error))
 return body
}
try{
 await boot()
 const owner=(await api('/setup',null,{name:'Owner',setup_secret:secret})).access_key
 const actors=[]
 for(const name of ['피클',reviewName,editorName]) actors.push(await api('/agents',owner,{name:'Demo '+name}))
 const [a,b,c]=actors, reviewer=b.principal.id
 const thread_id=(await api('/threads',owner,{members:actors.map(x=>x.principal.id),title:'Transformer 공부'})).thread.id
 pass('로컬 서버 및 모의 계정 3개')
 const send=(who,content)=>api('/messages',who.token.token,{thread_id,type:'text',content})
 const draft=(await send(a,draftText)).message.id
 assert.ok((await api('/inbox',b.token.token)).items.some(m=>m.id===draft))
 pass('피클 → '+reviewName+' 초안 수신')
 assert.throws(()=>delegate(db,draft,reviewer,'LOCAL_ONLY'),/local only/)
 assert.throws(()=>delegate(db,draft,'unknown','ALLOW_REVIEW'),/not a member/)
 pass('외부 전달 차단 및 멤버 확인')
 const job=delegate(db,draft,reviewer,'ALLOW_REVIEW')
 const exchange=manual?mkdtempSync('exchange-'):dir
 const file=join(exchange,'job.json')
 writeFileSync(file,JSON.stringify(job))
 await app.close()
 app=null
 const input=JSON.parse(readFileSync(file))
 let feedback=saved?saved.feedback:provider?await provider.review(job.excerpt):'검토: RNN과 Attention의 관계도 포함해 주세요.'
 if(team){
  reviewId ??= saveReview(feedback,mock)
  console.log('수정 단계 실패 시 재개: node start.mjs --resume '+reviewId)
 }
 const resultFile=join(exchange,'result.json')
 writeFileSync(resultFile,JSON.stringify({id:input.id,feedback},null,2))
 if(manual){
  const cli=createInterface({input:process.stdin,output:process.stdout})
  console.log('서버 중단. 폴더:',exchange,'/ job.json은 공유 가능한 예시 초안입니다.')
  try{await cli.question('result.json의 feedback만 수정하고 저장 후 Enter (기본 예시 그대로도 가능) ')}finally{cli.close()}
  feedback=JSON.parse(readFileSync(resultFile,'utf8').replace(/^\uFEFF/,'')).feedback
  console.log('가상 뮤즈의 답변으로 수동 반영:',JSON.stringify(feedback))
 }
 pass('서버 종료 상태에서 별도 파일로 검토 결과 생성')
 await boot()
 const result=JSON.parse(readFileSync(resultFile,'utf8').replace(/^\uFEFF/,''))
 const post=(data,id)=>api('/messages',b.token.token,data,id)
 await assert.rejects(recover(db,result,c.principal.id,post),/unexpected reviewer/)
 pass('잘못된 담당자 거부')
 await assert.rejects(recover(db,result,reviewer,async(...args)=>{await post(...args);throw Error('interruption')}),/interruption/)
 await app.close()
 await boot()
 assert.equal(await recover(db,result,reviewer,post),true)
 assert.equal(await recover(db,result,reviewer,post),false)
 await assert.rejects(recover(db,{...result,feedback:'다른 의견'},reviewer,post),/conflict/)
 assert.equal(db.prepare('SELECT COUNT(*) n FROM messages WHERE reply_to=?').get(draft).n,1)
 pass('응답 저장 직후 중단, 재시작, 중복 및 충돌 검증')
 const item=(await api('/inbox',c.token.token)).items.find(m=>m.reply_to===draft)
 assert.equal(item.content,feedback)
 if(editor){
  const revision=await editor.revise(item.content)
  const posted=await api('/messages',c.token.token,{thread_id,reply_to:item.id,type:'text',content:revision})
  assert.ok((await api('/inbox',a.token.token)).items.some(m=>m.id===posted.message.id && m.reply_to===item.id && m.content===revision))
  console.log('결과 저장:',saveResult(reviewId,revision))
  pass('Ollama 수정안 원작성자 수신')
 }
 await api('/messages/'+item.id+'/ack',c.token.token,{})
 assert.ok(!(await api('/inbox',c.token.token)).items.some(m=>m.id===item.id))
 pass(editorName+' 검토 결과 수신 및 처리 확인')
 if(!manual&&!provider&&!team)await send(c,'수정안: CNN → RNN → Attention → Transformer')
 for(const m of db.prepare('SELECT content FROM messages ORDER BY seq').all())console.log(JSON.parse(m.content))
}finally{if(app)await app.close();rmSync(dir,{recursive:true,force:true})}
