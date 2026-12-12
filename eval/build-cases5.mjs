// Writes cases5.jsonl: how text got into the message decides whether it is
// checked. `same`: nothing may change, to the letter. `fix`: the typed typos are
// fixed and every other part is left as it came. All made up.
import fs from 'node:fs'
const rows = []
let n = 0
const add = (category, kind, route, parts, rest = {}) => rows.push({ id: `a${String(++n).padStart(2, '0')}`, source: 'synthetic', category, kind, route, parts, fixes: [], end: null, ...rest })
const chat = (category, text, rest) => add(category, rest?.fixes ? 'fix' : 'same', 'chat', [['typed', text]], rest)

// --- what Orca writes to an agent, in a chat and in a terminal -------------
const orca = [
  '\nYou have 1 orchestration message. Run `orca orchestration check --run run_4f2a --terminal term_9c1d`.',
  '\nYou have 3 orchestration messages. Run `orca orchestration check --run run_4f2a --terminal term_9c1d`.',
  'You are a worker started by Orca, the multi-agent IDE you are running in. Get your task from Orca by running `orca orchestration task --dispatch ctx_71ab`, then follow it',
  '──── From: WORKER (term_9c1d) (question) ────\nSubject: which parser to keep\nthe old parser handles nested quotes, the new one dosent yet. keep both behind a flag?\n\n[Reply: orca orchestration reply --id msg_11 --body "..."]',
  '──── From: COORDINATOR (term_2b77) (status) ────\nSubject: rebase first\nmain moved, rebase befor you push\n',
  'You are working inside Orca, a multi-agent IDE. You are a dispatched worker.\n\nTask ID: task_88\nDispatch ID: ctx_71ab\n\nReach your coordinator with the commands\nbelow: ask a question, report a blocker\nor hand in the result. Do not stop early\nunless\nthe task asks for it.\n\n=== TASK ===\nmove the date helpers into lib/dates and update teh imports',
  'Orca restarted, so your previous reply was cut off partway. Carry on from where you stopped',
]
for (const text of orca) chat('orca', text)
add('orca', 'same', 'terminal', [['program', orca[0]]])
add('orca', 'same', 'terminal', [['pasted', orca[5]]])
add('orca', 'same', 'terminal', [['typed', ''], ['pasted', 'Please carry out this task from my Orca coordinator by following the brief I pasted below.\n'], ['long paste', orca[5]]])

// --- another agent's own words, sent to a chat with nothing to mark them ----
for (const text of [
  'The migration is on the branch feature/orders-v2 and its tests pass. Please review db/migrations/0042_orders.sql for locking problems, then reply with a verdict.',
  'Stop after the parser change. The formatter belongs to another worker, and two of us editing src/format.ts will conflict.',
  'Findings so far:\n- the cache key leaves out the locale\n- retries are counted twice when the first call times out\n- nothing covers an empty list\n\nFix the first two and leave the third to me.',
  'Use pnpm, not npm. The lockfile is pnpm-lock.yaml and CI fails if package-lock.json appears.',
  'Implement `parseRange(input: string): [number, number] | null` in src/range.ts. It returns null for anything it cannot read, and it never throws.',
  'Your pull request has one blocking comment: the new index is created without CONCURRENTLY, so the table is locked while it builds. Change it and push to the same branch.',
  'Context: the nightly job reads from the replica, which lags by up to 40 s. A row written just before midnight is missed.\n\nTask: make the job read rows up to its start time minus 60 s, and add a test that shows the missed row.\n\nDone when: the new test fails on main and passes on your branch.',
  'Reproduce it with\n\n```\nnode scripts/seed.mjs --rows 500\ncurl -s localhost:8080/orders?page=26 | jq length\n```\n\nand compare against page=25. The last page should hold 0 rows, not 20.',
  'Verdict: approve. Two nits, neither blocking: `isReady` could be a const, and the comment on line 88 describes the old behaviour.',
  'Run the three suites (unit, contract, e2e) one after another rather than at once; the machine has 8 GB and the browsers take most of it.',
  'You own packages/auth only. Do not touch packages/session: its owner is midway through renaming SessionStore to SessionRepo.',
  'The flake is in the fixture. tmpdir() hands back the 8.3 short name on Windows, so path.relative() climbs out of the root. Wrap it in fs.realpathSync.native and rerun the file 20 times.',
]) chat('agent', text)
// The same kind of message with no mark at its end, and in an agent's clipped style.
for (const text of [
  'Reply with the commit sha once CI is green',
  'status: 3 of 5 done, waiting on the schema review',
  'rebase onto main, then rerun `npm test -- orders` and report the count',
]) chat('agent-terse', text)

// --- pasted or written by a program, and nothing typed ---------------------
add('paste', 'same', 'terminal', [['pasted', 'teh quick fix dosent work on windows']])
add('paste', 'same', 'terminal', [['program', 'recieved 3 of 5 chunks, retrying\nthen gave up\nafter 30 s']])
add('paste', 'same', 'terminal', [['long paste', 'ERROR recieve failed: adress already in use\n    at Server.setupListenHandle\n    at listenInCluster\nretrying in 5s\nretrying in 10s\ngiving up']])
add('paste', 'same', 'terminal', [['pasted', 'i think we shoud ship it on friday\nand tell support on monday']])
add('paste', 'same', 'terminal', [['pasted', 'fix teh tests'], ['pasted', ' and teh docs']])

// --- typed around a paste --------------------------------------------------
const mixed = (parts, fixes, end, rest) => add('mixed', 'fix', 'terminal', parts, { fixes, end, ...rest })
mixed([['typed', 'why does this hapen? '], ['pasted', 'Error: recieve buffer overun at pipe.c:212']], [['hapen', 'happen']], null, { endMaybe: true })
mixed([['typed', 'can you trnslate this for teh client: '], ['pasted', 'le deploiement est prevu pour jeudi'], ['typed', ' and keep it formal']], [['trnslate', 'translate'], ['teh', 'the']], '.', { endMaybe: true })
mixed([['typed', 'the build fials with the log below, what is worng?\n\n'], ['long paste', 'npm ERR! code ERESOLVE\nnpm ERR! unable to resolve dependancy tree\nnpm ERR! Found: react@18.2.0\nnpm ERR! Could not resolve dependancy:\nnpm ERR! peer react@"^17" from widget@3.1.0']], [['fials', 'fails'], ['worng', 'wrong']], null)
mixed([['long paste', 'the custumer says the export button dose nothing\nthey are on safari 17\nit works for there colleague on chrome\nno error in the console they could see\nplease call back befor noon'], ['typed', '\n\nplese find the cuase and dont reply to them yet']], [['plese', 'please'], ['cuase', 'cause'], ['dont', "don't"]], '.')
mixed([['typed', 'rename '], ['pasted', 'usrAdressLst'], ['typed', ' to somthing readable everywhere']], [['somthing', 'something']], '.')
mixed([['typed', 'this commit mesage is bad: '], ['pasted', 'fixd stuff'], ['typed', '. write a beter one']], [['mesage', 'message'], ['beter', 'better']], '.')
mixed([['typed', 'their reply was "'], ['pasted', 'we cant repro this, works on are side'], ['typed', '". what shoud i say back?']], [['shoud', 'should']], null)
mixed([['typed', 'compare these two\n'], ['pasted', 'alpha: 12ms, recieved 40\nbeta: 9ms, recieved 38'], ['typed', '\nand tell me wich one is fster']], [['wich', 'which'], ['fster', 'faster']], '.')
mixed([['typed', 'look at '], ['pasted', 'src/componets/Buton.tsx'], ['typed', ' and make teh hover state less jumpy']], [['teh', 'the']], '.')
mixed([['typed', 'here is what the other agent said:\n'], ['pasted', 'done. the tests pass but i skiped two of them\nbecause they need a live key'], ['typed', '\nis that aceptable? check the skipped ones yourslef']], [['aceptable', 'acceptable'], ['yourslef', 'yourself']], '.')

// --- a person in a chat ----------------------------------------------------
const person = (text, fixes, end, rest) => chat('person', text, { fixes, end, ...rest })
person('can you check why teh build failed', [['teh', 'the']], '?')
person('i think the paginaton is off by one, can you confrim it first?', [['paginaton', 'pagination'], ['confrim', 'confirm']], null)
person('dont merge it yet. i want to look at the migraton tonight', [['dont', "don't"], ['migraton', 'migration']], '.')
person('the header overlaps the menu on mobile, fix it and send me a screnshot', [['screnshot', 'screenshot']], '.')
person('whats left to do before we can relase this', [['whats', "what's"], ['relase', 'release']], '?')
person('that worked, thnaks! now do the same for the setings page', [['thnaks', 'thanks'], ['setings', 'settings']], '.')
person('first:\n- add the colum\n- backfill it\n- drop the old one\n\nthen tell me how long the backfil took', [['colum', 'column'], ['backfil', 'backfill']], '.')
person('how does the orca chat decide which agent gets the mesage', [['mesage', 'message']], '?')
chat('person-clean', 'Yes, go ahead.')
chat('person-clean', 'Looks good. Can you open the pull request now?')

// --- typed at the terminal, over several lines -----------------------------
add('typed', 'fix', 'terminal', [['typed', 'two things to fix in the importer:\nit skips the last row when teh file has no newline\nand it reads dates as text']], { fixes: [['teh', 'the']], end: '.' })
fs.writeFileSync(new URL('cases5.jsonl', import.meta.url), rows.map(r => JSON.stringify(r)).join('\n') + '\n')
console.log(rows.length, 'cases:', Object.entries(Object.groupBy(rows, r => r.category)).map(([k, v]) => `${k} ${v.length}`).join(', '))
