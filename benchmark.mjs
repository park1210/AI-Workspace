import {appendFileSync,mkdirSync} from 'node:fs'
import {performance} from 'node:perf_hooks'
import {complete} from './inference.mjs'
const base='http://127.0.0.1:11434/api/'
const tasks={
 lead:'피클, Dots, 뮤즈 세 명이 신제품 소개서를 만든다. 뮤즈가 시장 조사, Dots가 글 작성, 피클이 팀장이다. 선행 결과를 다음 담당자에게 넘기는 순서로 정리해 줘. 반드시 세 줄, 각 줄은 담당자 | 역할 | 산출물 형식. 머리말과 표 제목은 생략.',
 writing:'다음 공지를 공손한 한국어 한 문장으로 60자 이내로 다듬어 줘. 바뀌기 전 요일과 새 일정 모두 남겨 줘. 공지만 출력해. 팀에서 매주 금요일마다 진행하고 있었던 회의를 다음 주부터 수요일 오전 10시로 바꾸기로 했습니다.',
 market:'제공 자료로만 시장을 분석해 줘. A사 고객은 120명에서 150명으로, B사는 80명에서 104명으로 증가했다. 두 회사별 증가율과 증가율이 높은 회사를 2문장으로 쓰고, 시장 전체 규모를 알 수 있는지도 밝혀 줘.'
}
mkdirSync('.local',{recursive:true})
const file='.local/benchmark.jsonl'
async function call(path,data){
 const res=await fetch(base+path,data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(285000)}:undefined)
 if(!res.ok)throw Error(res.status+' '+(await res.text()).slice(0,220))
 return res.json()
}
for(const arg of process.argv.slice(2)){
 const cpu=arg.startsWith('cpu-'), model=arg.replace(/^cpu-/,'')
 if(!(await call('tags')).models.some(m=>m.name===model&&m.size&&!m.remote_model)) throw Error('모델 미설치 '+model)
 const send=(content,num_predict)=>complete(call,model,[{role:'user',content}],{temperature:0,seed:42,num_ctx:4096,num_predict,...(cpu?{num_gpu:0}:{})})
 await call('generate',{model,keep_alive:0})
 const start=performance.now()
 await send('안녕',5)
 const loadS=+((performance.now()-start)/1000).toFixed(2)
 const info=(await call('ps')).models.find(m=>m.name===model)
 const vramMiB=Math.round(info.size_vram/1048576)
 console.log(model,{loadS,vramMiB})
 if(cpu!==!vramMiB)throw Error('장치 불일치')
 for(let round=1;round<=2;round++){
  for(const [task,input] of Object.entries(tasks)){
   const t=performance.now()
   const result=await send(input,256)
   const seconds=+((performance.now()-t)/1000).toFixed(3)
   const row={model,cpu,loadS,vramMiB,round,task,seconds,tokens:result.eval_count,ns:result.eval_duration,tps:+(result.eval_count*1e9/result.eval_duration).toFixed(2),stop:result.done_reason,input,output:result.message.content}
   appendFileSync(file,JSON.stringify(row)+'\n')
   console.log(task,round,seconds,row.tps,row.stop)
  }
 }
 await call('generate',{model,keep_alive:0})
}
