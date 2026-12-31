import {createHash} from 'node:crypto'
import {join,resolve} from 'node:path'
import {lstatSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'

export const fileModel='파일 인계'

function folder(agent){
  const key=agent.normalize().toLowerCase()
  return new Map([['피클','pickle'],['뮤즈','muse'],['dots','dots']]).get(key)
    || 'agent-'+createHash('sha256').update(key).digest('hex').slice(0,16)
}

// Paths come only from the configured root, fixed folder names and server UUIDs.
export function exchange(root,job,perJob=false){
  const parts=[folder(job.team[job.wait.index].agent)]
  if(perJob)parts.push(job.id)
  const result=exchangeFiles(root,job,parts)
  return {...result,box:parts.join('/')}
}
function exchangeFiles(root,job,parts){
  const {index,turn,prompt}=job.wait
  const {agent,role}=job.team[index]
  const request=JSON.stringify({turn,agent,role,prompt},null,2)
  let dir=resolve(root)
  try{
    mkdirSync(dir,{recursive:true})
    if(!lstatSync(dir).isDirectory())throw Error()
    for(const part of [...parts,turn]){
      dir=join(dir,part)
      if(!lstatSync(dir,{throwIfNoEntry:false}))mkdirSync(dir)
      if(!lstatSync(dir).isDirectory())throw Error()
    }
    const path=join(dir,'request.json')
    const stat=lstatSync(path,{throwIfNoEntry:false})
    if(!stat)writeFileSync(path,request,{flag:'wx'})
    else if(!stat.isFile()||stat.nlink!==1||stat.size!==Buffer.byteLength(request)||readFileSync(path,'utf8')!==request)
      return {error:'요청 파일이 변경됐어요. 원본을 확인하거나 직접 답변을 입력하세요.'}
  }catch{return {error:'인계 폴더 또는 요청 파일을 확인하세요. 직접 입력도 가능합니다.'}}
  try{
    const path=join(dir,'reply.json')
    const stat=lstatSync(path,{throwIfNoEntry:false})
    if(!stat)return {dir}
    if(!stat.isFile()||stat.nlink!==1||stat.size>65536)return {dir,error:'64KB 이하의 일반 reply.json 파일만 허용됩니다.'}
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(path)))
    if(data?.turn!==turn)return {dir,error:'답변의 turn이 현재 단계와 다릅니다.'}
    if(typeof data.text!=='string'||!data.text.trim()||data.text.length>6000)
      return {dir,error:'text에 1~6,000자의 답변을 작성하세요.'}
    return {dir,text:data.text}
  }catch{return {dir,error:'reply.json을 읽을 수 없어요. UTF-8 JSON으로 저장하면 다시 확인합니다.'}}
}
