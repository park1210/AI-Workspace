import { DatabaseSync } from 'node:sqlite'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { parseEnv } from 'node:util'

const model = 'gemini-3.1-flash-lite'
const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent'

function getKey() {
  return process.env.GEMINI_API_KEY || (existsSync('.env') && parseEnv(readFileSync('.env', 'utf8')).GEMINI_API_KEY)
}
export function geminiStatus() {
  let used=0
  if (existsSync('.local/usage.sqlite')) {
    const db=new DatabaseSync('.local/usage.sqlite',{readOnly:true})
    try { used=db.prepare("SELECT count(*) n FROM calls WHERE at >= date('now')").get().n }
    finally { db.close() }
  }
  return {configured:Boolean(getKey()),used,limit:5,model}
}
export function localGemini() {
  const key = getKey()
  if (!key) throw Error('.env에 GEMINI_API_KEY를 설정하세요. 요청을 보내지 않았습니다.')
  mkdirSync('.local', { recursive: true })
  return gemini({ key, database: '.local/usage.sqlite' })
}

// Provider interface: review(excerpt) returns feedback text. Only the relay handles identities.
export function gemini({key, database, request = fetch}) {
  return {
    async review(excerpt, instruction='다음 학습 초안에 보완할 점 하나를 한국어 한 문장으로 제안하세요.') {
      if (!key || typeof excerpt !== 'string' || !excerpt.trim() || excerpt.length > 2000)
        throw Error('키 또는 검토 내용이 올바르지 않습니다.')
      const db = new DatabaseSync(database)
      try {
        db.exec(`CREATE TABLE IF NOT EXISTS calls (
          id INTEGER PRIMARY KEY, at TEXT DEFAULT CURRENT_TIMESTAMP, model TEXT,
          status TEXT DEFAULT 'pending', input_tokens INTEGER, output_tokens INTEGER)`)
        // Reserve before sending. Failed and interrupted attempts count too.
        const slot = db.prepare(`INSERT INTO calls(model) SELECT ?
          WHERE (SELECT count(*) FROM calls WHERE at >= date('now')) < 5`).run(model)
        if (!slot.changes) throw Error('로컬 일일 한도 5회 도달 (UTC). 요청을 보내지 않았습니다.')
        const finish = db.prepare('UPDATE calls SET status=?, input_tokens=?, output_tokens=? WHERE id=?')
        let status = 'network_error'
        let usage
        try {
          const response = await request(endpoint, {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
            headers: {'Content-Type':'application/json', 'x-goog-api-key':key},
            body: JSON.stringify({
              contents:[{role:'user', parts:[{text:instruction+'\n' + excerpt}]}],
              generationConfig:{maxOutputTokens:512}
            })
          })
          status = 'HTTP_' + response.status
          if (!response.ok) throw Error()
          status = 'invalid_response'
          const data = await response.json()
          usage = data.usageMetadata
          const answer = data.candidates?.[0]
          const feedback = answer?.content?.parts?.filter(p => !p.thought && typeof p.text === 'string')
            .map(p => p.text).join('').trim()
          if (answer?.finishReason !== 'STOP' || !feedback || Buffer.byteLength(feedback)>16000) throw Error()
          status = 'ok'
          return feedback
        } catch {
          throw Error('Gemini 검토 실패 (' + status + '). 자동 재시도하지 않습니다.')
        } finally {
          const tokens = n => Number.isSafeInteger(n) && n >= 0 ? n : null
          finish.run(status, tokens(usage?.promptTokenCount), tokens(usage?.candidatesTokenCount), slot.lastInsertRowid)
        }
      } finally { db.close() }
    }
  }
}
