import { checkCompatibility } from './codex-compatibility.ts'

const key = process.env.OPENAI_API_KEY
if (!key || process.env.GITHUB_ACTIONS !== 'true') throw new Error('Missing workflow configuration')
const passed = await checkCompatibility(
  (body) =>
    fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(45000),
      headers: {
        authorization: 'Bearer ' + key,
        'content-type': 'application/json',
        accept: JSON.parse(body).stream ? 'text/event-stream' : 'application/json',
      },
      body,
    }),
  (event) => console.log(JSON.stringify(event)),
)
if (!passed) process.exitCode = 1
