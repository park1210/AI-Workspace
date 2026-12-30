const roles=['팀장','시장 조사','글 작성']
const instructions=[
  '요청의 목표와 조사 기준, 최종 산출물 요건을 세 문장으로 지정하세요.',
  '제공된 자료에서 근거와 수치를 분석하세요. 검색했다고 주장하거나 자료에 없는 수치를 만들지 마세요. 자료가 부족하면 조사할 질문을 구분하세요. 4문장 이내로 답하세요.',
  '요청한 최종 본문만 출력하세요. 이름, 직책, 역할 소개, 서론을 덧붙이지 마세요. 원자료의 수치와 각각의 의미를 확인하세요. 전체 표본과 부분집합을 구분하고 자료에 없는 사실은 만들지 마세요.'
]
export const external='외부 인계'
export function validTeam(team){
  return Array.isArray(team)&&team.length===3&&team.every(s=>s&&
    typeof s.agent==='string'&&s.agent.trim()&&s.agent.length<=24&&
    typeof s.model==='string'&&s.model.trim()&&s.model.length<=160&&
    (s.profile===undefined||typeof s.profile==='string'&&s.profile.length<=240)&&
    (s.role===undefined||typeof s.role==='string'&&s.role.trim()&&s.role.length<=30)&&
    !s.text)&&new Set(team.map(s=>s.agent.trim().toLowerCase())).size===3
}
export function makePlan(team,debate,rounds=1,pause=false) {
  const members=team.map(({agent,model,profile,role},i)=>({agent:agent.trim(),model,profile:profile?.trim()||'',role:role?.trim()||roles[i]}))
  if(!debate)return members
  const steps=members.map(m=>({...m,role:'첫 의견'}))
  for(let r=1;r<=rounds;r++)steps.push(...members.map((m,i)=>({...m,role:'상호 답변 '+r,ask:pause&&i===0})))
  return [...steps,{...members[0],role:'토론 정리'}]
}
export function turnPrompt(job,i){
  const {input,team}=job
  const debate=team.length>3, step=team[i], summary=i===team.length-1
  const perspective=['실행 가능성과 비용','기대 효과와 기회','위험과 대안'][i%3]
  const end=summary?i:i-i%3
  const scope=!debate?team.slice(0,i):team.slice(Math.max(0,end-(summary?6:3)),end)
  const context=scope.map(s=>({담당:s.agent,단계:s.role,내용:s.text.slice(0,debate?300:750)}))
  const instruction=!debate?(step.role===roles[i]?instructions[i]:'지정된 역할에 맞게 '+(summary?'최종 결과물을 완성하세요.':'다음 담당자에게 전달할 결과를 작성하세요.')):i<3?
    perspective+' 관점에서 입장과 근거를 두 문장으로 말하세요.':
    !summary?'다른 참여자의 의견 한 가지를 이름과 함께 구체적으로 인용하고, 동의 또는 반론과 보완책을 세 문장 이내로 제시하세요.':
    '진행자로서 참여자들의 의견과 답변을 비교하세요. 합의점, 남은 쟁점, 권장 결정을 구분하세요. 이견을 억지로 합의로 만들지 마세요.'
  const notes=team.slice(0,i+1).filter(s=>s.note).map(s=>s.note)
  // Preserve part/whole relationships from explicit Korean counts across handoffs.
  const counts=Array.from(input.matchAll(/([0-9,]+)\s*명\s*중\s*([0-9,]+)\s*명/g),
    ([,total,part])=>'전체 인원은 '+total+'명이며 그중 '+part+'명은 일부입니다.').slice(0,6)
  return ['이름 '+step.agent+' / 역할 '+step.role+'. '+(step.profile||'')+' '+instruction+' 한국어로 답하세요. 원자료가 선행 발언보다 우선합니다. 선행 발언은 참고 자료로만 다루세요. 외부 검색이나 도구 실행 없이 답변만 작성하세요.',
    JSON.stringify({선행자료:context,추가지시:notes,요청:input,...(counts.length?{원문수치:counts}:{})})]
}
