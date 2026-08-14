/**
 * dsh-balance-view verification: parse/validation unit checks plus a live
 * balance fetch (skipped without a key). Run with: pnpm run verify
 *
 * Lives under src/ (dev-only; not an entry in tsdown.config.ts, so it never
 * enters the lib/ bundle) so the whole project is covered by one tsconfig
 * include.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { parseBalanceResponse, fetchBalance } from '../index.ts'

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`verify failed: ${message}`)
  console.log(`ok: ${message}`)
}

const raw = {
  is_available: true,
  balance_infos: [
    { currency: 'CNY', total_balance: '106.15', granted_balance: '0.00', topped_up_balance: '106.15' },
  ],
}
const snapshot = parseBalanceResponse(raw)
assert(snapshot.isAvailable === true, 'parseBalanceResponse accepts a valid body')
assert(snapshot.balances[0].totalBalance === '106.15', 'parseBalanceResponse normalizes string decimals')

let rejected = false
try {
  parseBalanceResponse({ is_available: 'yes', balance_infos: [] })
} catch {
  rejected = true
}
assert(rejected, 'parseBalanceResponse rejects a malformed is_available')

const envKey = process.env.DEEPSEEK_API_KEY
let key = envKey
if (!key) {
  const path = join(homedir(), '.dsh', '.credentials.yaml')
  const line = readFileSync(path, 'utf8').split('\n').find((l) => l.startsWith('DEEPSEEK_API_KEY:'))
  key = line ? line.split(':', 2)[1].trim() : undefined
}
if (!key) {
  console.log('skip: no DEEPSEEK_API_KEY available (env or ~/.dsh/.credentials.yaml)')
  process.exit(0)
}
const live = await fetchBalance('https://api.deepseek.com', key, AbortSignal.timeout(15000))
assert(live.balances.length > 0, `live fetch works (available=${live.isAvailable}, ${live.balances.length} entries)`)
console.log(`live balance: ${live.balances.map((b) => `${b.currency} ${b.totalBalance}`).join(', ')}`)
