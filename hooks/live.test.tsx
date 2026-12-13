import { expect, test } from 'claude-code/testing'
import { DEAD_MS, LIVE_FILE, LIVE_TTL_MS, MAX_WAIT_MS, blank, liveAfterBash, liveBeat, liveContext, liveGuard, newlyDirty, parseLive, peersText, porcelainPaths, relIn, resetLive, scan, shownPeers, syncTool, touch, upsert, waitCheck } from './live'
import type { Live, LiveEntry } from './live'
import { resetRoot } from './root'

const NOW = 1e9
const T = (path: string, at: number, edited = true) => ({ path, at, edited })
const ent = (x: Partial<LiveEntry> = {}): LiveEntry => ({ ...blank('/p'), at: NOW, title: 'A builds lib', state: 'working', since: NOW - 500, ...x })

// ---- pure ----

test('live: corrupt or malformed text reads as empty; old {root, paths, at} entries still parse (idle, edited paths)', () => {
  expect(parseLive('{nope')).toEqual({})
  expect(parseLive(undefined)).toEqual({})
  expect(parseLive('[1]')).toEqual({})
  expect(parseLive('{"a":{"root":1}}')).toEqual({})
  const old = parseLive(JSON.stringify({ a: { root: '/w/one', paths: ['x.ts', 'y.ts'], at: NOW } }))
  expect(old['a']?.state).toBe('idle')
  expect(old['a']?.touched).toEqual([T('x.ts', NOW), T('y.ts', NOW)])
  expect(old['a']?.waitingOn).toEqual([])
})

test('scan: the earlier toucher owns the path; the later one is blocked; ties go to the lower id', () => {
  const live: Live = { a: ent({ touched: [T('x.ts', NOW - 10)] }), b: ent({ title: 'B', touched: [T('x.ts', NOW - 5)] }) }
  expect(scan(live, 'b', 'x.ts', NOW).blocking.map(b => b.id)).toEqual(['a'])
  expect(scan(live, 'a', 'x.ts', NOW).blocking).toEqual([])
  const tie: Live = { a: ent({ touched: [T('x.ts', NOW)] }), b: ent({ touched: [T('x.ts', NOW)] }) }
  expect(scan(tie, 'a', 'x.ts', NOW).blocking).toEqual([])
  expect(scan(tie, 'b', 'x.ts', NOW).blocking.map(b => b.id)).toEqual(['a'])
})

test('scan: an idle, stale or read-only peer never blocks; neither does a path the peer did not edit', () => {
  const live = (e: Partial<LiveEntry>): Live => ({ a: ent(e), me: ent({ title: 'B' }) })
  expect(scan(live({ touched: [T('x.ts', 1)], state: 'idle' }), 'me', 'x.ts', NOW).blocking).toEqual([])
  expect(scan(live({ touched: [T('x.ts', 1)], at: NOW - DEAD_MS - 1 }), 'me', 'x.ts', NOW).blocking).toEqual([])
  expect(scan(live({ touched: [T('x.ts', 1)], at: NOW - DEAD_MS }), 'me', 'x.ts', NOW).blocking).toHaveLength(1)
  expect(scan(live({ touched: [T('x.ts', 1, false)] }), 'me', 'x.ts', NOW).blocking).toEqual([])
  expect(scan(live({ touched: [T('y.ts', 1)] }), 'me', 'x.ts', NOW).blocking).toEqual([])
  expect(scan(live({ touched: [T('x.ts', 1)] }), 'me', 'x.ts', NOW).blocking).toHaveLength(1)
})

test('scan: a grant from the peer releases only while the peer has not changed state since', () => {
  const live = (grant: number): Live => ({ a: ent({ since: NOW - 100, touched: [T('x.ts', 1)] }), me: ent({ grants: { a: grant } }) })
  expect(scan(live(NOW), 'me', 'x.ts', NOW).blocking).toEqual([])
  expect(scan(live(NOW - 200), 'me', 'x.ts', NOW).blocking).toHaveLength(1)
})

test('scan: in a wait cycle the lowest id goes first and the other keeps waiting', () => {
  const live: Live = {
    a: ent({ state: 'waiting', waitingOn: ['b'], touched: [T('a.ts', 1)] }),
    b: ent({ state: 'waiting', waitingOn: ['a'], touched: [T('b.ts', 1)] }),
  }
  const forA = scan(live, 'a', 'b.ts', NOW)
  expect(forA.blocking).toEqual([])
  expect(forA.won).toEqual(['b'])
  expect(scan(live, 'b', 'a.ts', NOW).blocking.map(b => b.id)).toEqual(['a'])
})

test('waitCheck: still waiting while the owner works; go when it is idle, signals the name, goes quiet, or the cap passes', () => {
  const me = (x: Partial<LiveEntry> = {}) => ent({ title: 'B', wants: ['x.ts'], ...x })
  const live = (a: Partial<LiveEntry>, b: Partial<LiveEntry> = {}): Live => ({ a: ent({ touched: [T('x.ts', 1)], ...a }), me: me(b) })
  expect(waitCheck(live({}), 'me', undefined, NOW).go).toBe(false)
  expect(waitCheck(live({ state: 'idle' }), 'me', undefined, NOW).go).toBe(true)
  expect(waitCheck(live({ at: NOW - DEAD_MS - 1 }), 'me', undefined, NOW).go).toBe(true)
  expect(waitCheck(live({}, { blockedSince: NOW - MAX_WAIT_MS - 1 }), 'me', undefined, NOW).go).toBe(true)
  expect(waitCheck(live({}), 'me', 'lib-ready', NOW).go).toBe(false)
  const sig = waitCheck(live({ signals: { 'lib-ready': NOW } }), 'me', 'lib-ready', NOW)
  expect(sig.go).toBe(true)
  expect(sig.go && sig.grants).toEqual({ a: NOW })
  expect(waitCheck(live({ state: 'idle' }), 'me', 'lib-ready', NOW).go).toBe(true)
})

test('upsert and touch: dead entries are dropped; the first touch time of a path is kept and edits stick', () => {
  const live = upsert({ dead: ent({ at: NOW - LIVE_TTL_MS - 1 }), quiet: ent({ at: NOW - DEAD_MS - 1 }), keep: ent() }, 'me', ent(), NOW)
  expect(Object.keys(live).sort()).toEqual(['keep', 'me', 'quiet'])
  const e = touch(touch(blank('/p'), 'x.ts', false, 5), 'x.ts', true, 9)
  expect(e.touched).toEqual([T('x.ts', 5, true)])
})

test('relIn: paths inside the root are relative; outside the root, or with .., are skipped', () => {
  expect(relIn('/p', '/p/hooks/a.ts')).toBe('hooks/a.ts')
  expect(relIn('/p', '/other/a.ts')).toBe(undefined)
  expect(relIn('/p', 'a/../../b.ts')).toBe(undefined)
  expect(relIn('/p', 'a.ts')).toBe('a.ts')
  expect(relIn('/p', '')).toBe(undefined)
})

test('peersText: nothing without peers; names the peer to wait for when we touched its file', () => {
  expect(peersText({ me: ent() }, 'me', NOW)).toBe('')
  const live: Live = { a: ent({ touched: [T('x.ts', 1)] }), me: ent({ title: 'B', touched: [T('x.ts', 5, false)] }) }
  const t = peersText(live, 'me', NOW)
  expect(t).toContain('A builds lib (working)')
  expect(t).toContain('You must wait for A builds lib before editing x.ts')
  expect(peersText({ a: ent({ touched: [T('y.ts', 1)] }), me: ent({ touched: [T('x.ts', 5, false)] }) }, 'me', NOW)).not.toContain('must wait')
})

// ---- engine glue, with a fake engine over an in-memory file ----

const FILE = `/p/.git/${LIVE_FILE}`
function engine(files: Record<string, string>, clock = { now: NOW }) {
  const $ = {
    session: { cwd: async () => '/p' },
    process: { run: async (argv: string[]) => ({ exitCode: 0, stdout: argv.includes('HERDR_ENV') ? '1' : argv.includes('--git-common-dir') ? '/p/.git' : argv.includes('--show-toplevel') ? '/p' : '' }) },
    fs: { read: async (p: string) => (p in files ? files[p]! : Promise.reject(new Error('ENOENT'))), write: async (p: string, t: string) => { files[p] = t } },
    clock: { now: async () => clock.now },
  } as never
  return { $, clock }
}
const seed = (files: Record<string, string>, live: Live) => { files[FILE] = JSON.stringify(live) }
const fresh = () => { resetLive(); resetRoot() }
const edit = (path: string) => ({ file_path: `/p/${path}` })

test('guard: a later Edit of a file a working peer owns is denied with the peer title; allowed once the peer is idle', async () => {
  fresh()
  const files: Record<string, string> = {}
  const { $ } = engine(files)
  seed(files, { zzz: ent({ touched: [T('a.ts', NOW - 100)] }) })
  const denied = await liveGuard($, 'Edit', edit('a.ts'))
  expect(denied).toContain('A builds lib is editing a.ts')
  expect(denied).toContain('mcp__helm__sync wait')
  seed(files, { zzz: ent({ state: 'idle', touched: [T('a.ts', NOW - 100)] }) })
  expect(await liveGuard($, 'Edit', edit('a.ts'))).toBe(undefined)
})

test('guard: reads, other tools, outside paths, stale peers and a corrupt file never deny', async () => {
  fresh()
  const files: Record<string, string> = {}
  const { $ } = engine(files)
  seed(files, { zzz: ent({ touched: [T('a.ts', NOW - 100)] }) })
  expect(await liveGuard($, 'Read', edit('a.ts'))).toBe(undefined)
  expect(await liveGuard($, 'Bash', { command: 'sed -i s/a/b/ a.ts' })).toBe(undefined)
  expect(await liveGuard($, 'Edit', { file_path: '/elsewhere/a.ts' })).toBe(undefined)
  seed(files, { zzz: ent({ at: NOW - DEAD_MS - 1, touched: [T('a.ts', NOW - 100)] }) })
  expect(await liveGuard($, 'Edit', edit('a.ts'))).toBe(undefined)
  fresh()
  files[FILE] = '{broken'
  expect(await liveGuard($, 'Edit', edit('a.ts'))).toBe(undefined)
  const bad = { session: { cwd: async () => { throw new Error('x') } }, process: { run: async () => { throw new Error('y') } } } as never
  fresh()
  expect(await liveGuard(bad, 'Edit', edit('a.ts'))).toBe(undefined)
})

test('guard: a denied session is released after the cap (3 minutes) of being blocked, never forever', async () => {
  fresh()
  const files: Record<string, string> = {}
  const { $, clock } = engine(files)
  const peer = () => seed(files, { zzz: ent({ at: clock.now, touched: [T('a.ts', NOW - 100)] }) })
  peer()
  expect(await liveGuard($, 'Edit', edit('a.ts'))).toContain('is editing')
  clock.now = NOW + MAX_WAIT_MS + 1
  peer()
  expect(await liveGuard($, 'Edit', edit('a.ts'))).toBe(undefined)
})

test('sync wait: still waiting while the owner works, then go once it goes idle; signal releases a named wait', async () => {
  fresh()
  const files: Record<string, string> = {}
  const { $ } = engine(files)
  seed(files, { zzz: ent({ touched: [T('a.ts', NOW - 100)] }) })
  await liveGuard($, 'Edit', edit('a.ts'))
  const calls: number[] = []
  const first = await syncTool($, { action: 'wait' }, { intervalMs: 10, maxMs: 30, sleep: async ms => { calls.push(ms) } })
  expect(first.text).toContain('still waiting: A builds lib on a.ts')
  expect(calls.length).toBe(2)
  expect(Object.values(parseLive(files[FILE]))[0]).toBeDefined()
  const go = await syncTool($, { action: 'wait' }, { intervalMs: 10, maxMs: 30, sleep: async () => { seed(files, { zzz: ent({ state: 'idle', touched: [T('a.ts', NOW - 100)] }) }) } })
  expect(go.text).toBe('go')
  fresh()
  seed(files, { zzz: ent({ touched: [T('a.ts', 1)] }) })
  const named = await syncTool($, { action: 'wait', name: 'lib-ready' }, { intervalMs: 10, maxMs: 20, sleep: async () => { seed(files, { zzz: ent({ signals: { 'lib-ready': NOW }, touched: [T('a.ts', 1)] }) }) } })
  expect(named.text).toBe('go')
})

test('sync: signal is stored for peers to see; peers lists them; bad action or missing name is an error', async () => {
  fresh()
  const files: Record<string, string> = {}
  const { $ } = engine(files)
  expect((await syncTool($, { action: 'signal', name: 'lib-ready' })).text).toContain('lib-ready')
  expect(Object.values(parseLive(files[FILE]))[0]?.signals['lib-ready']).toBe(NOW)
  expect((await syncTool($, { action: 'signal' })).error).toBe(true)
  expect((await syncTool($, { action: 'bogus' })).error).toBe(true)
  expect((await syncTool($, { action: 'peers' })).text).toBe('No other live sessions.')
})

test('sync signal: prompts the herdr pane of idle peers that await the name, and no other peer', async () => {
  fresh()
  const files: Record<string, string> = {}
  const { $ } = engine(files)
  const runs: string[][] = []
  const run = ($ as unknown as { process: { run: (a: string[]) => Promise<{ exitCode: number; stdout: string }> } }).process.run
  ;($ as unknown as { process: { run: unknown } }).process.run = async (argv: string[]) => { if (argv[0] === 'herdr') runs.push(argv); return run(argv) }
  seed(files, {
    idleWaiter: ent({ state: 'idle', pane: 'w1:p2', awaits: ['lib-ready'] }),
    workingWaiter: ent({ state: 'working', pane: 'w1:p3', awaits: ['lib-ready'] }),
    otherName: ent({ state: 'idle', pane: 'w1:p4', awaits: ['other'] }),
    noPane: ent({ state: 'idle', awaits: ['lib-ready'] }),
    dead: ent({ state: 'idle', pane: 'w1:p5', awaits: ['lib-ready'], at: NOW - DEAD_MS - 1 }),
  })
  const r = await syncTool($, { action: 'signal', name: 'lib-ready' })
  expect(runs.map(a => a.slice(0, 4))).toEqual([['herdr', 'agent', 'prompt', 'w1:p2']])
  expect(runs[0]![4]).toContain('mcp__helm__sync wait lib-ready')
  expect(r.text).toBe('Signal raised: lib-ready; woke 1 idle session waiting on it')
})

test('sync wait: a named wait is recorded in awaits while idle and cleared on go', async () => {
  fresh()
  const files: Record<string, string> = {}
  const { $ } = engine(files)
  seed(files, { zzz: ent({ touched: [T('a.ts', 1)] }) })
  await syncTool($, { action: 'wait', name: 'lib-ready' }, { intervalMs: 10, maxMs: 10, sleep: async () => {} })
  expect(Object.values(parseLive(files[FILE])).find(e => e.awaits.length)?.awaits).toEqual(['lib-ready'])
  const go = await syncTool($, { action: 'wait', name: 'lib-ready' }, { intervalMs: 10, maxMs: 20, sleep: async () => { seed(files, { zzz: ent({ signals: { 'lib-ready': NOW }, touched: [T('a.ts', 1)] }) }) } })
  expect(go.text).toBe('go')
  expect(Object.values(parseLive(files[FILE])).every(e => e.awaits.length === 0)).toBe(true)
})

test('liveContext: sent when peers appear or change, not repeated, empty without peers', async () => {
  fresh()
  const files: Record<string, string> = {}
  const { $ } = engine(files)
  expect(await liveContext($)).toBe('')
  seed(files, { zzz: ent({ touched: [T('a.ts', 1)] }) })
  const first = await liveContext($)
  expect(first).toContain('A builds lib')
  expect(await liveContext($)).toBe('')
  seed(files, { zzz: ent({ state: 'idle', touched: [T('a.ts', 1)] }) })
  expect(await liveContext($)).toContain('(idle)')
})

test('bash: porcelain paths parse (renames, quotes); only files that changed and no peer claimed count as edited', () => {
  expect(porcelainPaths(' M a.ts\n?? b.ts\nR  old.ts -> new.ts\n?? "sp ace.ts"\n')).toEqual(['a.ts', 'b.ts', 'new.ts', 'sp ace.ts'])
  const live: Live = { zzz: ent({ touched: [T('peer.ts', 1)] }) }
  expect(newlyDirty(new Set(['old.ts']), ['old.ts', 'a.ts', 'peer.ts'], live, 'me', NOW)).toEqual(['a.ts'])
})

test('bash: files a Bash call changed are recorded as edited, so a peer is denied on them; pre-existing changes are not', async () => {
  fresh()
  const files: Record<string, string> = {}
  let status = ' M old.ts\n'
  const { $ } = engine(files)
  ;(($ as unknown) as { process: { run: (a: string[]) => Promise<unknown> } }).process.run = async (a: string[]) => ({ exitCode: 0, stdout: a.includes('HERDR_ENV') ? '1' : a.includes('--git-common-dir') ? '/p/.git' : a.includes('--show-toplevel') ? '/p' : a.includes('--porcelain') ? status : '' })
  await liveGuard($, 'Read', edit('x.ts'))
  status = ' M old.ts\n M gen.ts\n'
  await liveAfterBash($)
  const mine = Object.values(parseLive(files[FILE]))[0]!
  expect(mine.touched.filter(t => t.edited).map(t => t.path)).toEqual(['gen.ts'])
})

test('no git: sessions still coordinate through a per-folder file under /tmp', async () => {
  fresh()
  const files: Record<string, string> = {}
  const { $ } = engine(files)
  ;(($ as unknown) as { process: { run: (a: string[]) => Promise<unknown> } }).process.run = async (a: string[]) => (a.includes('HERDR_ENV') ? { exitCode: 0, stdout: '1' } : a.includes('--show-toplevel') ? { exitCode: 0, stdout: '/p' } : a[0] === 'git' ? { exitCode: 128, stdout: '' } : { exitCode: 0, stdout: '' })
  expect(await liveGuard($, 'Edit', edit('a.ts'))).toBe(undefined)
  const file = Object.keys(files).find(k => k.startsWith('/tmp/helm-live-'))
  expect(file).toBeDefined()
  expect(Object.keys(parseLive(files[file!]))).toHaveLength(1)
})

test('shownPeers: a peer that stopped refreshing 15 s ago is not shown, though it still counts as live for 60 s', () => {
  const now = 1_000_000
  const live: Live = { me: { ...blank(''), at: now }, fresh: { ...blank(''), at: now - 4000, state: 'working' }, ghost: { ...blank(''), at: now - 46_000 } }
  expect(shownPeers(live, 'me', now).map(([k]) => k)).toEqual(['fresh'])
  expect(Object.keys(live).filter(k => k !== 'me' && now - live[k]!.at <= DEAD_MS)).toEqual(['fresh', 'ghost'])
})

test('outside herdr: nothing is written, the guard lets edits through and sync says it works in herdr only', async () => {
  resetLive()
  const files: Record<string, string> = {}
  const $ = {
    session: { cwd: async () => '/p' },
    process: { run: async (argv: string[]) => ({ exitCode: 0, stdout: argv.includes('HERDR_ENV') ? '' : '/p' }) },
    fs: { read: async () => Promise.reject(new Error('ENOENT')), write: async (p: string, t: string) => { files[p] = t } },
    clock: { now: async () => NOW },
  } as never
  await liveBeat($, 'x')
  expect(await liveGuard($, 'Edit', { file_path: '/p/a.ts' })).toBeUndefined()
  expect(await liveContext($)).toBe('')
  expect(Object.keys(files)).toEqual([])
  const r = await syncTool($, { action: 'peers' })
  expect(r.error).toBe(true)
  expect(r.text).toContain('herdr')
})
