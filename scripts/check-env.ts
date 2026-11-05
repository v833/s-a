import dotenv from 'dotenv'
import { sendDingTalkMessage } from '../src/dingtalk/client.js'

dotenv.config()

async function main() {
  const keys = Object.keys(process.env).filter(
    (k) => k.startsWith('DINGTALK_') || k.includes('DING')
  )
  console.log('--- DingTalk Environment Variables ---')
  for (const k of keys) {
    const val = process.env[k] || ''
    console.log(`${k}: ${val.length > 8 ? val.slice(0, 6) + '...' + val.slice(-4) : val}`)
  }
}

main()
