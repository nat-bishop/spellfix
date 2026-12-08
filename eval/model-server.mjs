// The runner's side of the eval transport: a `claude -p` that loads the
// transport mod and serves the run's model calls (transport/hooks/register.ts).
// complete(request) resolves the mod's answer: $.model.complete's result plus ms.
// stop() ends the session once the calls in flight have answered.
//
// A session ends on its own when its hook's time budget runs low, and may go
// quiet; either way the calls it was given and has not answered go to the
// next session, started at once. Only a session that ends without answering
// anything fails the calls waiting, so a broken setup cannot loop.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';

const HOLD_MS = 20_000; // how long a /next waits with nothing to send
const QUIET_MS = 30_000; // a session with calls out and no word for this long is replaced
const CALL_MS = 30_000; // a call handed out and unanswered this long is sent again (the first answer wins)

export function modelServer(transportDir, { log = () => {} } = {}) {
  const token = randomBytes(16).toString('hex');
  const queue = []; // { id, request } not yet handed to a session
  const waiting = new Map(); // id -> { request, resolve, reject }
  const handed = new Map(); // id -> when the current session was handed it, until it answers
  let poll = null; // the session's /next, held open until there are calls
  let stopping = false;
  let child = null;
  let listening = null;
  let starting = null;
  let nextId = 0;
  let output = '';
  let heardAt = 0;
  let answeredThisSession = 0;
  let sessions = 0;

  const answerPoll = () => {
    if (!poll) return;
    const res = poll;
    poll = null;
    clearTimeout(res.holdTimer);
    if (stopping && !queue.length) return res.end(JSON.stringify({ stop: true }));
    const calls = queue.splice(0);
    for (const c of calls) handed.set(c.id, Date.now());
    res.end(JSON.stringify({ calls }));
  };

  const failAll = err => {
    for (const { reject } of waiting.values()) reject(err);
    waiting.clear();
    queue.length = 0;
    handed.clear();
  };

  const server = createServer((req, res) => {
    const [, tok, path] = req.url.split('/');
    if (req.method !== 'POST' || tok !== token) { res.statusCode = 404; return res.end(); }
    let body = '';
    req.on('data', d => (body += d));
    req.on('end', () => {
      heardAt = Date.now();
      res.setHeader('content-type', 'application/json');
      const msg = body ? JSON.parse(body) : {};
      if (path === 'next') {
        if (poll) answerPoll();
        poll = res;
        if (queue.length || stopping) return answerPoll();
        res.holdTimer = setTimeout(answerPoll, HOLD_MS);
        return;
      }
      if (path === 'done') {
        const { id, result, error } = msg;
        handed.delete(id);
        const w = waiting.get(id);
        waiting.delete(id);
        answeredThisSession++;
        if (w) error ? w.reject(Object.assign(new Error(`transport: ${error}`), { failure_class: 'harness_error' })) : w.resolve(result);
        return res.end('{}');
      }
      res.statusCode = 404;
      res.end();
    });
  });

  function listen() {
    listening ??= new Promise((resolve, reject) => {
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/${token}`));
    });
    return listening;
  }

  async function startSession() {
    const url = await listen();
    sessions++;
    answeredThisSession = 0;
    heardAt = Date.now();
    output = '';
    // The prompt goes first: an option that takes a value would read it as one.
    const args = ['-p', `/spellfix-eval-serve ${url}`, '--plugin-dir', transportDir,
      '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence'];
    // On Windows, spawn finds claude.exe on PATH from the bare name.
    const c = spawn('claude', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    child = c;
    c.stdout.on('data', d => (output = (output + d).slice(-2000)));
    c.stderr.on('data', d => (output = (output + d).slice(-2000)));
    c.on('error', e => ended(c, e.message));
    c.on('close', code => ended(c, code));
  }

  // A session ended: its unanswered calls go back in the queue for the next one.
  function ended(c, code) {
    if (child !== c) return;
    child = null;
    if (poll) { clearTimeout(poll.holdTimer); poll = null; }
    if (stopping) return;
    log(`transport session ${sessions} ended (${String(output).trim().split('\n').pop() || `exit ${code}`}) after ${answeredThisSession} answers; ${handed.size} handed back`);
    const back = [...handed.keys()].map(id => ({ id, request: waiting.get(id)?.request })).filter(c => c.request);
    handed.clear();
    queue.unshift(...back);
    if (!answeredThisSession && sessions > 1) {
      const e = new Error(`transport session ended without answering (exit ${code}): ${output.slice(-300)}`);
      e.failure_class = 'harness_error';
      return failAll(e);
    }
    if (waiting.size) startSession();
  }

  // A session with calls out that has gone quiet is replaced.
  const watchdog = setInterval(() => {
    // A single call can hang while the session answers others: send it again.
    for (const [id, at] of handed) {
      if (Date.now() - at <= CALL_MS) continue;
      handed.delete(id);
      const w = waiting.get(id);
      if (!w) continue;
      log(`call ${id} unanswered for ${CALL_MS / 1000}s: sent again`);
      queue.push({ id, request: w.request });
      answerPoll();
    }
    if (child && handed.size && Date.now() - heardAt > QUIET_MS) {
      log(`transport session ${sessions} quiet for ${QUIET_MS / 1000}s with ${handed.size} calls out: replacing it`);
      child.kill();
    }
  }, 5_000);
  watchdog.unref();

  async function complete(request) {
    if (!child) starting ??= startSession().finally(() => (starting = null));
    await starting;
    const id = String(nextId++);
    return new Promise((resolve, reject) => {
      waiting.set(id, { request, resolve, reject });
      queue.push({ id, request });
      answerPoll();
    });
  }

  /** Ends the session: the mod is told to stop and its process waited for. */
  async function stop() {
    stopping = true;
    clearInterval(watchdog);
    if (child) {
      const exited = new Promise(r => child.once('close', r));
      answerPoll();
      // unref: a session that closed first must not keep the script alive for the rest of the 30 s.
      await Promise.race([exited, new Promise(r => setTimeout(r, 30_000).unref())]);
    }
    server.close();
  }

  return { complete, stop };
}
