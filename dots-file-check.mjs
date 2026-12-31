import {mkdirSync,readFileSync,writeFileSync,lstatSync} from 'node:fs'
import {randomBytes,randomInt} from 'node:crypto'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

export function prepare(root){
  const id=randomBytes(6).toString('hex')
  const dir=join(root,'dots-'+id)
  mkdirSync(root,{recursive:true})
  mkdirSync(dir)
  const request={code:randomBytes(8).toString('hex'),a:randomInt(10,100),b:randomInt(10,100)}
  writeFileSync(join(dir,'request.json'),JSON.stringify(request),{flag:'wx'})
  return {id,dir}
}

export function verify(root,id){
  if(!/^[a-f0-9]{12}$/.test(id))throw Error('테스트 ID를 확인하세요.')
  const dir=join(root,'dots-'+id)
  if(!lstatSync(dir).isDirectory())throw Error('테스트 폴더를 확인하세요.')
  function read(name){
    const path=join(dir,name)
    const stat=lstatSync(path,{throwIfNoEntry:false})
    if(!stat&&name==='reply.txt')return null
    if(!stat?.isFile()||stat.size>512)throw Error('테스트 파일 형식을 확인하세요.')
    return readFileSync(path,'utf8').replace(/^\uFEFF/,'').trim()
  }
  const {code,a,b}=JSON.parse(read('request.json'))
  const reply=read('reply.txt')
  if(reply===null)return '답변 대기 중'
  return reply===code+' '+(a+b)?'파일 왕복 확인 완료':'코드 또는 합계 불일치'
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const root=fileURLToPath(new URL('./.local/',import.meta.url))
  if(process.argv[2])console.log(verify(root,process.argv[2]))
  else{
    const {id,dir}=prepare(root)
    console.log('연결된 Windows PC의 다음 폴더에서만 작업해 줘.\n'+dir+
      '\nrequest.json을 읽고 code 값, 공백 한 칸, a와 b의 합을 한 줄로 reply.txt에 UTF-8로 새로 저장해 줘. 기존 파일은 변경하지 마. 성공하면 FILE_OK, 실패하면 읽기와 쓰기 중 어느 단계인지와 오류만 알려줘.')
    console.log('\n확인 명령\nnode dots-file-check.mjs '+id)
  }
}
