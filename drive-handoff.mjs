import {readFileSync,lstatSync} from 'node:fs'
import {join,isAbsolute} from 'node:path'
import {exchange} from './file-handoff.mjs'
import {randomInt} from 'node:crypto'
import {mkdirSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'

export const driveModel='Drive 인계'
const agents=['pickle','muse']
const name='AI-Workspace-043'

function small(path){
  const stat=lstatSync(path)
  if(!stat.isFile()||stat.size>128)throw Error()
  return readFileSync(path,'utf8').replace(/^\uFEFF/,'').trim()
}

// Pair with the original private folder, not another account with the same folder name.
export function driveInbox(local,configured=process.env.AI_WORKSPACE_DRIVE){
  function verify(agent,value){
    if(!agents.includes(agent)||typeof value!=='string')return false
    try{
      const [code,a,b]=small(join(local,agent+'-check-043.txt')).split(' ')
      return value.trim().replace(/\s+/g,' ')===code+' '+(+a + +b)
    }catch{return false}
  }
  function locate(){
    if(configured)return isAbsolute(configured)?[configured]:[]
    if(process.platform!=='win32')return []
    return ['My Drive','내 드라이브'].map(label=>join('G:/',label,name))
  }
  function status(){
    const checks={}
    try{
      for(const agent of agents){
        const file=agent+'-check-043.txt'
        checks[file]=small(join(local,file))
        if(!/^\d{6} \d{3} \d{3}$/.test(checks[file]))return {ready:false}
      }
    }catch{return {ready:false}}
    for(const root of locate()){
      try{
        if(!lstatSync(root).isDirectory()||!Object.entries(checks).every(([file,value])=>small(join(root,file))===value))continue
        const results={}
        for(const agent of agents){
          try{results[agent]=verify(agent,small(join(root,agent+'-result-043.txt')))?'일치':'불일치'}
          catch{results[agent]='미확인'}
        }
        return {ready:true,root,results}
      }catch{}
    }
    return {ready:false}
  }
  function transfer(job){
    const {root}=status()
    if(!root)return {error:'Drive 폴더를 확인할 수 없어요. 동기화를 확인하거나 직접 답변을 입력하세요.'}
    const result=exchange(root,job,true)
    return {...result,box:join(name,result.box||'').replaceAll('\\','/')}
  }
  return {status,transfer,verify}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  mkdirSync('.local',{recursive:true})
  for(const agent of agents){
    const path=join('.local',agent+'-check-043.txt')
    if(!lstatSync(path,{throwIfNoEntry:false}))
      writeFileSync(path,[randomInt(100000,1000000),randomInt(100,1000),randomInt(100,1000)].join(' '),{flag:'wx'})
    console.log(path)
  }
}
