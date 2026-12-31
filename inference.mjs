// Require only a final answer on Qwen3. Some Ollama templates keep generating
// reasoning even when think is false, consuming the short response budget.
export async function complete(call,model,messages,options,schema){
  const structured=model==='qwen3:4b'&&!schema
  const format=schema??(structured?{type:'object',properties:{answer:{type:'string'}},required:['answer'],additionalProperties:false}:undefined)
  if(model==='qwen3:4b')messages=messages.map(m=>m.role==='user'?{...m,content:m.content+' /no_think'}:m)
  const result=await call('chat',{model,messages,stream:false,think:false,format,options})
  if(!structured)return result
  let content=''
  if(result.done_reason==='stop'){
    const answer=JSON.parse(result.message.content).answer
    if(typeof answer==='string')content=answer
  }
  return {...result,message:{content}}
}
