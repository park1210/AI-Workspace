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
// Windows DriveFS reports nlink=0 even for ordinary synced files.
export function validFile(stat,drive){
  return stat.isFile()&&(stat.nlink===1||(drive&&stat.nlink===0))
}
export function exchange(root,job,drive=false){
  const parts=[folder(job.team[job.wait.index].agent)]
  if(job.wait.desk)parts.push(job.wait.desk)
  else if(drive)parts.push(job.id)
  const result=exchangeFiles(root,job,parts,drive)
  return {...result,box:parts.join('/')}
}
// Create only the parent. Neither future turn ID is visible when scheduling starts.
export function prepareBox(root,agent,id){
  const parts=[folder(agent),id]
  let dir=resolve(root)
  try{
    for(const part of parts){
      dir=join(dir,part)
      if(!lstatSync(dir,{throwIfNoEntry:false}))mkdirSync(dir)
      if(!lstatSync(dir).isDirectory())throw Error()
    }
    return parts.join('/')
  }catch{return null}
}
function exchangeFiles(root,job,parts,drive){
  const {index,turn,prompt}=job.wait
  const {agent,role}=job.team[index]
  const request=JSON.stringify({turn,agent,role,prompt},null,2)
  let dir=resolve(root)
  try{
    const published=(drive||job.wait.desk)&&job.wait.published
    const missing={error:(drive?'Drive':'PC')+' 요청이 사라졌어요. 동기화 상태를 확인하거나 원본을 복원하세요. 자동 재전송은 하지 않습니다.'}
    if(!drive)mkdirSync(dir,{recursive:true})
    if(!lstatSync(dir).isDirectory())throw Error()
    for(const part of [...parts,turn]){
      dir=join(dir,part)
      if(!lstatSync(dir,{throwIfNoEntry:false})){
        if(published)return missing
        mkdirSync(dir)
      }
      if(!lstatSync(dir).isDirectory())throw Error()
    }
    const path=join(dir,'request.json')
    const stat=lstatSync(path,{throwIfNoEntry:false})
    if(job.wait.prepare){
      if(stat||lstatSync(join(dir,'reply.json'),{throwIfNoEntry:false}))return {error:'이미 사용한 테스트 폴더입니다.'}
      return {dir}
    }
    if(!stat&&(published||job.wait.relay&&job.wait.published))return missing
    if(!stat)writeFileSync(path,request,{flag:'wx'})
    else if(!validFile(stat,drive)||stat.size!==Buffer.byteLength(request)||readFileSync(path,'utf8')!==request)
      return {error:'요청 파일이 변경됐어요. 원본을 확인하거나 직접 답변을 입력하세요.'}
  }catch{return {error:'인계 폴더 또는 요청 파일을 확인하세요. 직접 입력도 가능합니다.'}}
  try{
    const path=join(dir,'reply.json')
    const stat=lstatSync(path,{throwIfNoEntry:false})
    if(!stat)return {dir}
    if(!validFile(stat,drive)||stat.size>65536)return {dir,error:'64KB 이하의 일반 reply.json 파일만 허용됩니다.'}
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(path)))
    if(data?.turn!==turn)return {dir,error:'답변의 turn이 현재 단계와 다릅니다.'}
    if(typeof data.text!=='string'||!data.text.trim()||data.text.length>6000)
      return {dir,error:'text에 1~6,000자의 답변을 작성하세요.'}
    return {dir,text:data.text}
  }catch{return {dir,error:'reply.json을 읽을 수 없어요. UTF-8 JSON으로 저장하면 다시 확인합니다.'}}
}
