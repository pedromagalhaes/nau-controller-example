import { applyManualCopy, manualQA } from './manual-qa.ts'
import { verifyController } from './platform.ts'
verifyController(process.env, 'delivery')
if (process.env.MANUAL_QA !== 'true' || process.env.AGENT_TARGET !== manualQA.target)
  throw new Error('Unexpected manual QA mode')
applyManualCopy('work')
