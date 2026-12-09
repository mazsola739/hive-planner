// Helyi szerkesztő szerver. Nincs függősége, csak Node kell hozzá.
// Indítás: node server.js  →  http://localhost:5620
// Ha ezen keresztül nyitod meg az oldalt, szerkesztő módban jelenik meg.
// A GitHub Pages-en nincs /api, ott csak nézni lehet.

const http = require('http')
const fs = require('fs')
const path = require('path')
const { execFile } = require('child_process')

const ROOT = __dirname
const PORT = Number(process.env.PORT) || 5620
const MAP_FILE = path.join(ROOT, 'data', 'map.json')
const SAVES_DIR = path.join(ROOT, 'data', 'saves')

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
}

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (c) => {
      data += c
      if (data.length > 20 * 1024 * 1024) reject(new Error('Túl nagy kérés'))
    })
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

function git(args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: ROOT }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: (stdout + stderr).trim() })
    })
  })
}

async function saveMap(body) {
  const parsed = JSON.parse(body) // validálás: csak érvényes JSON kerülhet a fájlba
  fs.mkdirSync(path.dirname(MAP_FILE), { recursive: true })
  fs.writeFileSync(MAP_FILE, JSON.stringify(parsed, null, 1) + '\n')
}

const server = http.createServer(async (req, res) => {
  // Csak a saját gépről fogadunk el kérést.
  const remote = req.socket.remoteAddress || ''
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) return send(res, 403, { error: 'forbidden' })

  const url = new URL(req.url, 'http://localhost')

  try {
    if (url.pathname === '/api/ping') return send(res, 200, { ok: true })

    if (url.pathname === '/api/save' && req.method === 'POST') {
      await saveMap(await readBody(req))
      return send(res, 200, { ok: true })
    }

    if (url.pathname === '/api/publish' && req.method === 'POST') {
      await saveMap(await readBody(req))
      const log = []
      const add = await git(['add', 'data/map.json'])
      log.push(add.out)
      if (!add.ok) return send(res, 500, { ok: false, log })
      const commit = await git(['commit', '-m', 'Térkép frissítése ' + new Date().toLocaleString('hu-HU', { dateStyle: 'short', timeStyle: 'short' })])
      log.push(commit.out)
      if (!commit.ok && !/nothing to commit|nincs mit/i.test(commit.out)) return send(res, 500, { ok: false, log })
      const push = await git(['push'])
      log.push(push.out)
      return send(res, push.ok ? 200 : 500, { ok: push.ok, log })
    }

    // Elnevezett mentések (csak a saját gépen, a data/saves mappában)
    if (url.pathname === '/api/saves' && req.method === 'GET') {
      if (!fs.existsSync(SAVES_DIR)) return send(res, 200, [])
      const list = fs.readdirSync(SAVES_DIR).filter((f) => f.endsWith('.json')).map((f) => {
        try {
          const s = JSON.parse(fs.readFileSync(path.join(SAVES_DIR, f), 'utf8'))
          return {
            id: f.slice(0, -5), name: s.name, created: s.created,
            players: (s.state.players || []).filter((p) => p.x != null).length,
            structures: (s.state.structures || []).length,
          }
        } catch { return null }
      }).filter(Boolean).sort((a, b) => String(b.created).localeCompare(String(a.created)))
      return send(res, 200, list)
    }
    if (url.pathname === '/api/saves' && req.method === 'POST') {
      const state = JSON.parse(await readBody(req))
      const name = (url.searchParams.get('name') || '').trim().slice(0, 80)
      const created = new Date().toISOString()
      const id = created.replace(/[:.]/g, '-') + '-' + Math.random().toString(36).slice(2, 6)
      fs.mkdirSync(SAVES_DIR, { recursive: true })
      fs.writeFileSync(path.join(SAVES_DIR, id + '.json'), JSON.stringify({ name, created, state }, null, 1) + '\n')
      return send(res, 200, { ok: true, id })
    }
    const sm = url.pathname.match(/^\/api\/saves\/([\w-]+)$/)
    if (sm) {
      const file = path.join(SAVES_DIR, sm[1] + '.json')
      if (!fs.existsSync(file)) return send(res, 404, { ok: false, error: 'not found' })
      if (req.method === 'GET') return send(res, 200, JSON.parse(fs.readFileSync(file, 'utf8')).state)
      if (req.method === 'DELETE') { fs.unlinkSync(file); return send(res, 200, { ok: true }) }
    }

    // Statikus fájlok
    let file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)))
    if (!file.startsWith(ROOT)) return send(res, 403, { error: 'forbidden' })
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html')
    if (!fs.existsSync(file)) return send(res, 404, 'Nem található', 'text/plain; charset=utf-8')
    send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] || 'application/octet-stream')
  } catch (e) {
    send(res, 500, { ok: false, error: String(e.message || e) })
  }
})

const URL_ = `http://localhost:${PORT}`
const OPEN = process.argv.includes('--open')

function openBrowser() {
  if (!OPEN) return
  const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', URL_]]
    : process.platform === 'darwin' ? ['open', [URL_]] : ['xdg-open', [URL_]]
  execFile(cmd[0], cmd[1], () => {})
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    // Már fut egy szerkesztő: csak megnyitjuk az oldalt.
    console.log(`A szerkesztő már fut: ${URL_}`)
    openBrowser()
    setTimeout(() => process.exit(0), 1500)
  } else {
    console.error(err)
    process.exit(1)
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Hive Planner szerkesztő: ${URL_}`)
  console.log('Ezt az ablakot hagyd nyitva, amíg szerkesztesz.')
  openBrowser()
})
