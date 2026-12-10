'use strict'
// Hive Planner – szövetségi térképtervező.
// Szerkesztő mód: ha a helyi szerverről fut (node server.js), van /api.
// Nézet mód: GitHub Pages, csak olvasható.

const SQRT3 = Math.sqrt(3)
const $ = (s) => document.querySelector(s)
const $$ = (s) => [...document.querySelectorAll(s)]

// ---------- Típusok és alapbeállítások ----------
// footprint: hány hex sugarú (0 = 1 hex, 1 = 7 hex, 2 = 19 hex)
// territory: mekkora területet tesz szabaddá (csak HQ és tower)
// inside: csak a lefedett területen belül állhat
// label / short: fordítási kulcsok (i18n.js)
const TYPES = {
  hq: { label: 'hq', short: 'hq', color: '#e8b84a', source: true, single: true, footprint: 2, territory: 11 },
  tower: { label: 'tower', short: 'towerShort', color: '#b49be8', source: true, footprint: 0, territory: 5 },
  drop: { label: 'drop', short: 'dropShort', color: '#5bb7dc', inside: true, footprint: 1, territory: 0 },
  statue: { label: 'statue', short: 'statue', color: '#f0a6c8', inside: true, single: true, footprint: 1, territory: 0 },
  mine: { label: 'mine', short: 'mineShort', color: '#d9853b', inside: true, single: true, footprint: 2, territory: 0 },
}
const OBSTACLES = {
  terrain: { label: 'terrain', color: '#3a3128' },
  resmine: { label: 'resmine', color: '#8e97a3' },
  foreign: { label: 'foreign', color: '#7a4a5e' },
}
const CITY_COLOR = '#8fd46e'
const CITY_SHADES = ['#8fd46e', '#6fbf55', '#b0e58c']
const INACTIVE_SHADES = ['#a7a2bd', '#8f89a8', '#c0bcd2']
const INVALID_COLOR = '#e0564f'
const INACTIVE_COLOR = '#a7a2bd'
// Minden tower saját színt kap (sorrend szerint), a területe halványan ezzel színeződik
const TOWER_COLORS = ['#b49be8', '#e06bd8', '#3fd1b5', '#ff7a6b', '#7f8cff', '#c4e05a', '#ffd36b', '#9be0ff']
const TINT_ALPHA = 0.2
// Semleges sivatagi talaj: kívül sötétebb homok, a lefedett terület világosabb
const BASE_COLORS = ['#5b5040', '#625645', '#54493a']
const TERR_COLORS = ['#a8946c', '#b09b72', '#9e8a63']

function defaultSettings() {
  const types = {}
  for (const [t, v] of Object.entries(TYPES)) types[t] = { footprint: v.footprint, territory: v.territory }
  return { mapWidth: 120, mapHeight: 120, cityFootprint: 1, cityGap: 0, dropCount: 2, territoryShape: 'square', types }
}

// ---------- Állapot ----------
let S = null // mentett állapot
let D = { terr: new Set(), invalid: new Map(), fp: new Map(), occ: new Map(), overlap: new Set(), overlapOf: new Map(), sources: [] } // származtatott
let EDIT = false
let tool = 'move'
let selectedId = null
let hover = null
let showOverlap = localStorage.getItem('hive-overlap') !== '0' // területek halvány színezése
let showBorders = localStorage.getItem('hive-borders') !== '0' // HQ/tower területek saját színű körvonala
let searchIds = new Set()
const undoStack = []
const cam = { x: 0, y: 0, z: 14 }

const uid = () => Math.random().toString(36).slice(2, 9)
const key = (x, y) => x + ',' + y
const unkey = (k) => k.split(',').map(Number)
const isPlaced = (p) => p.x != null && p.y != null
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

// ---------- Hexa matematika (lapos tetejű, mint a játékban; "odd-q": a páratlan oszlopok fél hexszel lejjebb) ----------
const toAx = (x, y) => [x, y - ((x - (x & 1)) >> 1)]
const fromAx = (q, r) => [q, r + ((q - (q & 1)) >> 1)]
function hexDist(x1, y1, x2, y2) {
  const [q1, r1] = toAx(x1, y1), [q2, r2] = toAx(x2, y2)
  const dq = q1 - q2, dr = r1 - r2
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2
}
function disc(x, y, R) {
  const [q, r] = toAx(x, y)
  const out = []
  for (let dq = -R; dq <= R; dq++) {
    for (let dr = Math.max(-R, -dq - R); dr <= Math.min(R, -dq + R); dr++) out.push(fromAx(q + dq, r + dr))
  }
  return out
}
function territoryHexes(x, y, R) {
  if (S.settings.territoryShape !== 'square') return disc(x, y, R)
  // Négyzet, mint a játékban: R oszlop jobbra-balra, függőlegesen R - ½ hexnyi távolság.
  // Pl. R = 5 (tower): 11 oszlop, felváltva 9 és 10 hex magas, összesen 105 hex.
  const out = []
  const cy = y + 0.5 * (x & 1), h = Math.max(0, R - 0.5)
  for (let dx = -R; dx <= R; dx++) {
    const x2 = x + dx, off = 0.5 * (x2 & 1)
    for (let y2 = Math.ceil(cy - h - off); y2 <= Math.floor(cy + h - off); y2++) out.push([x2, y2])
  }
  return out
}
const inB = (x, y) => x >= 0 && y >= 0 && x < S.settings.mapWidth && y < S.settings.mapHeight
const hexToWorld = (x, y) => [1.5 * x, SQRT3 * (y + 0.5 * (x & 1))]
function worldToHex(wx, wy) {
  const q = (2 / 3) * wx, r = -wx / 3 + (SQRT3 / 3) * wy, s = -q - r
  let rq = Math.round(q), rr = Math.round(r), rs = Math.round(s)
  const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs - s)
  if (dq > dr && dq > ds) rq = -rr - rs
  else if (dr > ds) rr = -rq - rs
  return fromAx(rq, rr)
}
// a 6 él irányai (axiális) a sarok-sorrendhez igazítva: DK, D, DNy, ÉNy, É, ÉK
const EDGE_DIRS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]]
const CORNERS = [0, 1, 2, 3, 4, 5].map((i) => {
  const a = ((60 * i) * Math.PI) / 180
  return [Math.cos(a), Math.sin(a)]
})

// ---------- Elemek ----------
const fpRadius = (it) => (it.type ? S.settings.types[it.type].footprint : S.settings.cityFootprint)
function itemLabel(it) {
  if (!it.type) return it.name
  if (it.type === 'drop' || it.type === 'tower') {
    const same = S.structures.filter((s) => s.type === it.type)
    return t(TYPES[it.type][it.type === 'drop' ? 'label' : 'short']) + ' ' + (same.indexOf(it) + 1)
  }
  return t(TYPES[it.type].short)
}
function itemColor(it) {
  if (it.type === 'tower') {
    const i = S.structures.filter((s) => s.type === 'tower').indexOf(it)
    return TOWER_COLORS[Math.max(0, i) % TOWER_COLORS.length]
  }
  if (it.type) return TYPES[it.type].color
  // A rácsban szomszédos házak más-más árnyalatot kapnak, így jobban elválnak
  const i = ((Math.round(it.x / 3) + 2 * Math.round(it.y / 3)) % 3 + 3) % 3
  return (it.inactive ? INACTIVE_SHADES : CITY_SHADES)[i]
}
const allItems = () => [...S.structures, ...S.players.filter(isPlaced)]
// Láthatóság típusonként (csak a megjelenítést érinti, az adatot nem)
const LAYERS = ['hq', 'tower', 'drop', 'city', 'statue', 'mine', 'obstacles', 'labels']
const ICONS = { city: '🏠', hq: '🏰', tower: '🗼', drop: '📦', statue: '🗿', mine: '⛏️' }
let showIcons = localStorage.getItem('hive-icons') === '1'
let hiddenLayers = new Set(JSON.parse(localStorage.getItem('hive-hidden') || '[]'))
const layerOf = (it) => it.type || 'city'
const shownItems = () => allItems().filter((it) => !hiddenLayers.has(layerOf(it)))
const findItem = (id) => S.structures.find((s) => s.id === id) || S.players.find((p) => p.id === id)

// ---------- Származtatott adatok: terület, ütközések, hibák ----------
function recompute() {
  const st = S.settings
  const terr = new Set(), invalid = new Map(), fp = new Map(), occ = new Map()
  const cover = new Map() // hex → hány HQ/tower fedi le
  const sources = []
  const bad = (it, msg) => { if (!invalid.has(it.id)) invalid.set(it.id, msg) }
  const addTerr = (s) => {
    sources.push(s)
    for (const [x, y] of territoryHexes(s.x, s.y, st.types[s.type].territory)) {
      if (!inB(x, y)) continue
      const k = key(x, y)
      terr.add(k)
      cover.set(k, (cover.get(k) || 0) + 1)
    }
  }

  // Terület: HQ, majd azok a towerek, amelyek saját területe hozzáér (vagy rálóg) a már
  // meglévő területre. A tower így a területen kívül is állhat, ha a területek összeérnek.
  const hq = S.structures.find((s) => s.type === 'hq')
  if (hq) addTerr(hq)
  const touches = (tw) => {
    for (const [x, y] of territoryHexes(tw.x, tw.y, st.types.tower.territory)) {
      if (terr.has(key(x, y))) return true
      const [q, r] = toAx(x, y)
      for (const [dq, dr] of EDGE_DIRS) if (terr.has(key(...fromAx(q + dq, r + dr)))) return true
    }
    return false
  }
  let pending = S.structures.filter((s) => s.type === 'tower')
  let progress = true
  while (progress) {
    progress = false
    pending = pending.filter((tw) => {
      if (terr.size && touches(tw)) { addTerr(tw); progress = true; return false }
      return true
    })
  }
  for (const tw of pending) bad(tw, t('errTower'))

  for (const it of allItems()) {
    const hexes = disc(it.x, it.y, fpRadius(it))
    fp.set(it.id, hexes)
    const mustInside = !it.type || TYPES[it.type].inside
    for (const [x, y] of hexes) {
      const k = key(x, y)
      if (!inB(x, y)) { bad(it, t('errOutMap')); continue }
      if (S.obstacles[k]) bad(it, t('errObstacle', { o: t(OBSTACLES[S.obstacles[k]].label) }))
      const other = occ.get(k)
      if (other && other !== it) { bad(it, t('errCollide', { n: itemLabel(other) })); bad(other, t('errCollide', { n: itemLabel(it) })) }
      occ.set(k, it)
      if (mustInside && !terr.has(k)) bad(it, t('errOutTerr'))
    }
  }

  if (st.cityGap > 0) {
    const cities = S.players.filter(isPlaced)
    const minD = 2 * st.cityFootprint + 1 + st.cityGap
    for (let i = 0; i < cities.length; i++) for (let j = i + 1; j < cities.length; j++) {
      const a = cities[i], b = cities[j]
      if (hexDist(a.x, a.y, b.x, b.y) < minD) { bad(a, t('errTooClose', { n: b.name })); bad(b, t('errTooClose', { n: a.name })) }
    }
  }
  // Átfedés: a több HQ/tower által is lefedett hexek, és forrásonként hány ilyen van
  const overlap = new Set([...cover].filter(([, n]) => n > 1).map(([k]) => k))
  const overlapOf = new Map()
  for (const s of sources) {
    let n = 0
    for (const [x, y] of territoryHexes(s.x, s.y, st.types[s.type].territory)) if (overlap.has(key(x, y))) n++
    overlapOf.set(s.id, n)
  }
  D = { terr, invalid, fp, occ, overlap, overlapOf, sources }
}

// ---------- Automatikus elrendezés ----------
// Teljes építés:
// 1) a 2 drop point (egymás alatt, 3 sornyira; ha már van, a helyén marad),
// 2) köréjük az összes játékos egyenes oszloprácsban, minden irányban egyenletesen:
//    az aktívak power szerint a DP-hez legközelebb, az inaktívak a külső helyekre,
// 3) a HQ az egyik (bal) oldalra, közvetlenül a házak mellé, a két DP-től egyforma távolságra,
// 4) ha a lefedettség kell, towerek egyenletes rácsban a házak közti lukakba, minimális átfedéssel.
// A szoborhoz, bányához és az akadályokhoz nem nyúl, azokat kikerüli.
function autoHive() {
  const st = S.settings
  const hq = S.structures.find((s) => s.type === 'hq')
  if (!hq) return toast(t('needHq'))
  pushUndo()
  const R = Math.max(st.cityFootprint, st.types.drop.footprint)
  const step = 2 * R + 1 + st.cityGap
  const nDrops = Math.max(1, st.dropCount | 0)
  const oldDrops = S.structures.filter((s) => s.type === 'drop')
  S.structures = S.structures.filter((s) => s.type !== 'drop' && s.type !== 'tower')
  for (const p of S.players) p.x = p.y = null
  const actives = S.players.filter((p) => !p.inactive).sort((a, b) => (b.power || 0) - (a.power || 0))
  const inactives = S.players.filter((p) => p.inactive).sort((a, b) => (b.power || 0) - (a.power || 0))
  const total = actives.length + inactives.length

  // Ami a helyén marad (szobor, bánya, akadályok): oda nem építünk.
  const fixed = new Set(Object.keys(S.obstacles))
  for (const s of S.structures) if (s !== hq) for (const [a, b] of disc(s.x, s.y, st.types[s.type].footprint)) fixed.add(key(a, b))
  const hqR = st.types.hq.footprint
  const world = (x, y, x2, y2) => { const [a, b] = hexToWorld(x, y), [c, d] = hexToWorld(x2, y2); return Math.hypot(a - c, b - d) }
  const md = (v) => ((v % step) + step) % step

  // A blokk alakja: hexatávolság szerint kerek, vagy téglalap (ami jobban illik a towerek négyzetes területéhez)
  const SHAPES = [
    null,
    (dx, dy) => Math.max(Math.abs(dx), Math.abs(dy)),
    (dx, dy) => Math.max(Math.abs(dx) / 1.3, Math.abs(dy)),
    (dx, dy) => Math.max(Math.abs(dx), Math.abs(dy) / 1.3),
  ]
  const layout = (ax, ay, shape = null) => {
    const dps = []
    for (let i = 0; i < nDrops; i++) dps.push([ax + Math.floor(i / 2) * 4 * step, i % 2 === 0 ? ay : ay - 3 * step])
    const dpKeys = new Set(dps.map(([x, y]) => key(x, y)))
    if (!dps.every(([x, y]) => disc(x, y, R).every(([a, b]) => inB(a, b) && !fixed.has(key(a, b))))) return { ok: false }
    const span = Math.ceil(Math.sqrt(total + nDrops) * step) + 3 * step
    const xs = dps.map((d) => d[0]), ys = dps.map((d) => d[1])
    const cands = []
    for (let x = Math.min(...xs) - span; x <= Math.max(...xs) + span; x++) {
      if (md(x - ax)) continue
      for (let y = Math.min(...ys) - span; y <= Math.max(...ys) + span; y++) {
        if (md(y - ay) || dpKeys.has(key(x, y))) continue
        if (!disc(x, y, R).every(([a, b]) => inB(a, b) && !fixed.has(key(a, b)))) continue
        const [wx, wy] = hexToWorld(x, y)
        const d = shape
          ? Math.round(Math.min(...dps.map(([u, v]) => { const [a, b] = hexToWorld(u, v); return shape(wx - a, wy - b) })) * 100) / 100
          : Math.min(...dps.map(([u, v]) => hexDist(x, y, u, v)))
        cands.push({ x, y, d, e: Math.min(...dps.map(([u, v]) => world(x, y, u, v))) })
      }
    }
    cands.sort((a, b) => a.d - b.d || a.e - b.e)
    const cells = cands.slice(0, total)
    const occupied = new Set()
    for (const c of [...cells, ...dps.map(([x, y]) => ({ x, y }))]) for (const [a, b] of disc(c.x, c.y, R)) occupied.add(key(a, b))
    // HQ: a DP-k magasságának közepén, balra, az első szabad helyen (közvetlenül a házak mellett)
    const hy = Math.round(ys.reduce((s, v) => s + v, 0) / ys.length)
    let hx = null
    for (let x = Math.min(...xs); x >= hqR; x--) {
      if (disc(x, hy, hqR).every(([a, b]) => inB(a, b) && !occupied.has(key(a, b)) && !fixed.has(key(a, b)))) { hx = x; break }
    }
    return { dps, cells, occupied, hx, hy, ok: cells.length === total && hx !== null }
  }
  let ax = oldDrops[0]?.x ?? Math.round(st.mapWidth / 2), ay = oldDrops[0]?.y ?? Math.round(st.mapHeight / 2)
  let L0 = layout(ax, ay)
  for (let tries = 0; !L0.ok && tries < 30; tries++) { ax += step; L0 = layout(ax, ay) }
  if (!L0.ok) { undo(); return toast(t('notFit')) }

  // Minden alakra kiszámoljuk a towereket; az nyer, amelyiknek a legkevesebb kell
  // (egyenlőségnél amelyikben a legtávolabbi ház is közelebb van a DP-hez).
  let pick = null
  for (const shape of SHAPES) {
    const L = shape ? layout(ax, ay, shape) : L0
    if (!L.ok) continue
    const towers = planTowers(L)
    if (!towers) continue
    const far = Math.max(...L.cells.map((c) => Math.min(...L.dps.map(([u, v]) => hexDist(c.x, c.y, u, v)))))
    const score = towers.length * 1000 + far
    if (!pick || score < pick.score) pick = { score, L, towers }
  }
  if (!pick) { undo(); return toast(t('notFit')) }
  const L = pick.L
  hq.x = L.hx; hq.y = L.hy

  function planTowers(L) {
  const hq = { x: L.hx, y: L.hy }
  // Towerek: egyenletes rács (11 oszlop × 9 sor, ekkora egy tower területe), minden rácspont
  // a legközelebbi lukba csúszik; a legkevesebb towert és legkisebb átfedést adó rácsot választjuk.
  const T = st.types.tower.territory
  const hqTerr = new Set(territoryHexes(hq.x, hq.y, st.types.hq.territory).filter(([x, y]) => inB(x, y)).map(([x, y]) => key(x, y)))
  const needed = [...L.occupied].filter((k) => !hqTerr.has(k))
  const hqFp = new Set(disc(hq.x, hq.y, hqR).map(([x, y]) => key(x, y)))
  const isHole = (x, y) => { const k = key(x, y); return inB(x, y) && !L.occupied.has(k) && !fixed.has(k) && !hqFp.has(k) }
  const nb = needed.map(unkey)
  const bx0 = Math.min(...nb.map((h) => h[0])), bx1 = Math.max(...nb.map((h) => h[0]))
  const by0 = Math.min(...nb.map((h) => h[1])), by1 = Math.max(...nb.map((h) => h[1]))
  const areaOf = new Map()
  const area = (x, y) => { const k = key(x, y); if (!areaOf.has(k)) areaOf.set(k, territoryHexes(x, y, T).filter(([a, b]) => inB(a, b)).map(([a, b]) => key(a, b))); return areaOf.get(k) }
  const neededSet = new Set(needed)
  const snap = (x, y) => {
    let best = null, bd = Infinity
    for (let r = 0; r <= 2 && !best; r++) for (const [a, b] of disc(x, y, r)) {
      if (!isHole(a, b)) continue
      const d = world(a, b, x, y)
      if (d < bd) { bd = d; best = [a, b] }
    }
    return best
  }
  // Érvényes-e: minden tower területe érintse a HQ-tól induló láncot
  const chainOk = (towers) => {
    const valid = new Set(hqTerr), touch = new Set()
    const addT = (k) => { const [a, b] = unkey(k); for (const [c, d] of disc(a, b, 1)) touch.add(key(c, d)) }
    valid.forEach(addT)
    let rest = [...towers], grew = true
    while (rest.length && grew) {
      grew = false
      rest = rest.filter(([x, y]) => {
        const ar = area(x, y)
        if (!ar.some((k) => touch.has(k))) return true
        for (const k of ar) { valid.add(k); addT(k) }
        grew = true
        return false
      })
    }
    return rest.length === 0
  }
  const evaluate = (towers) => {
    const cov = new Set(hqTerr)
    let sum = 0
    for (const [x, y] of towers) { const ar = area(x, y); sum += ar.length; ar.forEach((k) => cov.add(k)) }
    const unc = needed.filter((k) => !cov.has(k)).length
    return { unc, overlap: sum + hqTerr.size - cov.size }
  }
  let best = null
  for (const [sx, sy] of [[11, 9], [11, 8], [10, 9], [10, 8]]) {
    for (let ox = 0; ox < sx; ox++) for (let oy = 0; oy < sy; oy++) {
      const towers = []
      const used = new Set()
      let fail = false
      for (let x = bx0 - T + ox; x <= bx1 + T; x += sx) {
        for (let y = by0 - T + oy; y <= by1 + T; y += sy) {
          // csak ahol kell lefedni valamit, amit a HQ nem fed
          if (!area(x, y).some((k) => neededSet.has(k) && !hqTerr.has(k))) continue
          const h = snap(x, y)
          if (!h) { fail = true; continue }
          const k = key(...h)
          if (!used.has(k)) { used.add(k); towers.push(h) }
        }
      }
      // Fölösleges towerek ki (amelyik nem fed le semmit, amit más ne fedne)
      for (let i = towers.length - 1; i >= 0; i--) {
        const without = towers.filter((_, j) => j !== i)
        if (evaluate(without).unc === 0 && chainOk(without)) towers.splice(i, 1)
      }
      const ev = evaluate(towers)
      if (ev.unc || !chainOk(towers)) continue
      const score = towers.length * 10000 + ev.overlap + (fail ? 1 : 0)
      if (!best || score < best.score) best = { score, towers }
    }
  }
  return best ? best.towers : null
  }

  for (const [x, y] of pick.towers) S.structures.push({ id: uid(), type: 'tower', x, y })
  for (const [x, y] of L.dps) S.structures.push({ id: uid(), type: 'drop', x, y })
  recompute()

  // Játékosok: az aktívak power szerint a saját DP-jükhöz legközelebbi helyre, az inaktívak a maradékra.
  const dropList = S.structures.filter((s) => s.type === 'drop')
  const free = L.cells.filter((c) => disc(c.x, c.y, R).every(([a, b]) => !D.occ.has(key(a, b))))
  let placed = 0
  for (const p of actives) {
    if (!free.length) break
    const pref = p.dp > 0 && dropList[p.dp - 1] ? [dropList[p.dp - 1]] : dropList
    const sc = (c) => Math.min(...pref.map((d) => hexDist(c.x, c.y, d.x, d.y)))
    const se = (c) => Math.min(...pref.map((d) => world(c.x, c.y, d.x, d.y)))
    let bi = 0
    for (let i = 1; i < free.length; i++) if (sc(free[i]) < sc(free[bi]) || (sc(free[i]) === sc(free[bi]) && se(free[i]) < se(free[bi]))) bi = i
    const [c] = free.splice(bi, 1)
    p.x = c.x; p.y = c.y; placed++
  }
  for (const p of inactives) {
    if (!free.length) break
    const c = free.shift()
    p.x = c.x; p.y = c.y; placed++
  }
  changed()
  let msg = t('placedSummary', { p: placed, n: total }) + t('placedDrops', { d: dropList.length, n: nDrops })
  if (placed < total) msg += '\n' + t('notFit')
  toast(msg)
}

function autoArrange(withDrops) {
  const hq = S.structures.find((s) => s.type === 'hq')
  if (!hq) return toast(t('needHq'))
  if (withDrops) return autoHive()
  pushUndo()
  for (const p of S.players) p.x = p.y = null
  recompute()

  const st = S.settings
  const nDrops = withDrops ? Math.max(0, st.dropCount | 0) : 0
  // Aktívak power szerint elöl, az inaktívak a végén (ők a DP-től legtávolabbi helyeket kapják).
  const order = S.players.filter((p) => !p.inactive).sort((a, b) => (b.power || 0) - (a.power || 0))
  const need = order.length + nDrops
  const R = Math.max(st.cityFootprint, nDrops ? st.types.drop.footprint : 0)
  const blocked = new Set([...D.occ.keys(), ...Object.keys(S.obstacles)])
  const [hx, hy] = hexToWorld(hq.x, hq.y)
  const blockBest = null

  // Jelölt középpontok: a teljes alapterület a lefedett területen, szabad hexeken.
  const cands = []
  for (const k of D.terr) {
    const [x, y] = unkey(k)
    const ok = disc(x, y, R).every(([a, b]) => { const kk = key(a, b); return inB(a, b) && D.terr.has(kk) && !blocked.has(kk) })
    if (!ok) continue
    const [wx, wy] = hexToWorld(x, y)
    cands.push({ x, y, ax: toAx(x, y), d: hexDist(x, y, hq.x, hq.y), e: Math.hypot(wx - hx, wy - hy) })
  }
  cands.sort((a, b) => a.d - b.d || a.e - b.e)

  const minD = 2 * R + 1 + st.cityGap
  const pick = (pools) => {
    const chosen = []
    for (const pool of pools) for (const c of pool) {
      if (chosen.length >= need) return chosen
      if (chosen.every((o) => hexDist(o.x, o.y, c.x, c.y) >= minD)) chosen.push(c)
    }
    return chosen
  }
  const cost = (arr) => arr.reduce((s, c) => s + c.e, 0)
  const better = (a, b) => a.length > b.length || (a.length === b.length && cost(a) < cost(b))

  // Sorokba-oszlopokba rendezett rács: oszlop- és sortávolság is minD (alapból 3),
  // ahogy a játékban szokás. A rács eltolásai közül a HQ-hoz legközelebbi nyer.
  const md = (a) => ((a % minD) + minD) % minD
  let best = blockBest || []
  // 1. Tömör téglalap-blokk (oszlopok × sorok) a HQ-hoz a lehető legközelebb.
  const candAt = new Map(cands.map((c) => [key(c.x, c.y), c]))
  const shapes = []
  for (let c = 1; c <= need; c++) {
    const r = Math.ceil(need / c)
    if (Math.max(c, r) <= 2 * Math.min(c, r) + 1) shapes.push([c, r])
  }
  let rect = null
  if (!blockBest) for (const [cw, rh] of shapes) for (let ox = 0; ox < minD; ox++) for (let oy = 0; oy < minD; oy++) {
    for (let x0 = ox; x0 + (cw - 1) * minD < st.mapWidth; x0 += minD) {
      const cx = x0 + ((cw - 1) * minD) / 2
      if (Math.abs(cx - hq.x) > 40) continue
      for (let y0 = oy; y0 + (rh - 1) * minD < st.mapHeight; y0 += minD) {
        const [wx, wy] = hexToWorld(Math.round(cx), Math.round(y0 + ((rh - 1) * minD) / 2))
        const score = Math.hypot(wx - hx, wy - hy) + (cw * rh - need) * 0.5
        if (rect && score >= rect.score) continue
        const cells = []
        let ok = true
        for (let i = 0; i < cw && ok; i++) for (let j = 0; j < rh; j++) {
          const c = candAt.get(key(x0 + i * minD, y0 + j * minD))
          if (!c) { ok = false; break }
          cells.push(c)
        }
        if (ok) rect = { score, cells }
      }
    }
  }
  if (rect) best = rect.cells.sort((a, b) => a.e - b.e).slice(0, need)
  // 2. Ha nincs ilyen blokk: a rács (egyenes, párhuzamos oszlopok) összes pontja a HQ körül.
  //    Rácson kívülre soha nem rakunk; aki nem fér el, kimarad (több tower kell).
  if (!blockBest && best.length < need) for (let ox = 0; ox < minD; ox++) for (let oy = 0; oy < minD; oy++) {
    const res = pick([cands.filter((c) => md(c.x - ox) === 0 && md(c.y - oy) === 0)])
    if (better(res, best)) best = res
  }
  best.sort((a, b) => a.d - b.d || a.e - b.e)

  // Drop pointok: azok a rácshelyek, ahonnan a legkisebb az összes város távolsága
  // a hozzá legközelebbi drop pointig (így a blokk egyes részeinek közepére kerülnek).
  const dropIdx = new Set()
  if (best.some((c) => c.drop)) best.forEach((c, i) => { if (c.drop) dropIdx.add(i) })
  else if (nDrops > 0 && best.length) {
    const k = Math.min(nDrops, best.length)
    const dist = best.map((a) => best.map((b) => hexDist(a.x, a.y, b.x, b.y)))
    const total = (set) => best.reduce((s, _, j) => s + (set.includes(j) ? 0 : Math.min(...set.map((i) => dist[i][j]))), 0)
    let sel = []
    while (sel.length < k) {
      let bi = -1, bv = Infinity
      for (let i = 0; i < best.length; i++) if (!sel.includes(i)) { const v = total([...sel, i]); if (v < bv) { bv = v; bi = i } }
      sel.push(bi)
    }
    for (let improved = true, guard = 0; improved && guard < 50; guard++) {
      improved = false
      for (let s = 0; s < sel.length; s++) for (let i = 0; i < best.length; i++) {
        if (sel.includes(i)) continue
        const trial = sel.map((v, j) => (j === s ? i : v))
        if (total(trial) < total(sel)) { sel = trial; improved = true }
      }
    }
    sel.forEach((i) => dropIdx.add(i))
  }
  let pi = 0, drops = 0
  const free = []
  best.forEach((c, i) => {
    if (!dropIdx.has(i)) free.push(c)
  })
  // DP sorszám szerinti sorrendben tesszük le (a fix mintában c.drop adja meg).
  for (const c of best.filter((_, i) => dropIdx.has(i)).sort((a, b) => (a.drop || 0) - (b.drop || 0))) {
    S.structures.push({ id: uid(), type: 'drop', x: c.x, y: c.y }); drops++
  }
  // Játékosok power szerint csökkenő sorrendben: mindenki a választott drop pointjához
  // (vagy ha bármelyik jó, a legközelebbihez) legközelebbi szabad helyet kapja,
  // így a legerősebbek kerülnek az első sorba.
  const dropList = S.structures.filter((s) => s.type === 'drop')
  for (const p of order) {
    if (!free.length) break
    const pref = p.dp > 0 && dropList[p.dp - 1] ? [dropList[p.dp - 1]] : dropList
    const near = (c) => (pref.length ? Math.min(...pref.map((d) => hexDist(c.x, c.y, d.x, d.y))) : c.d)
    const score = p.inactive ? (c) => -near(c) : near
    let bi = 0
    for (let i = 1; i < free.length; i++) {
      const a = free[i], b = free[bi]
      if (score(a) < score(b) || (score(a) === score(b) && a.e < b.e)) bi = i
    }
    const [c] = free.splice(bi, 1)
    p.x = c.x; p.y = c.y; pi++
  }
  changed()
  const left = order.length - pi
  let msg = t('placedSummary', { p: pi, n: order.length }) + (nDrops ? t('placedDrops', { d: drops, n: nDrops }) : '')
  if (left > 0 || drops < nDrops) msg += '\n' + t('notFit')
  toast(msg)
}

// ---------- Szerkesztés ----------
function pushUndo() {
  undoStack.push(JSON.stringify(S))
  if (undoStack.length > 150) undoStack.shift()
}
function undo() {
  if (!undoStack.length) return toast(t('noUndo'))
  S = JSON.parse(undoStack.pop())
  syncSettingsInputs()
  changed()
}
function removeItem(it) {
  if (it.type) S.structures = S.structures.filter((s) => s !== it)
  else it.x = it.y = null
  if (selectedId === it.id) selectedId = null
}
function placeAt(kind, x, y) {
  if (kind === 'city') {
    let p = S.players.find((p) => p.id === selectedId && !isPlaced(p)) || S.players.find((p) => !isPlaced(p))
    if (!p) {
      // Nincs elhelyezetlen játékos: újat hozunk létre, a nevét a felugró dobozban lehet átírni.
      p = { id: uid(), name: t('newPlayer', { n: S.players.length + 1 }), power: 0, x: null, y: null }
      S.players.push(p)
    }
    p.x = x; p.y = y
    return p
  }
  if (TYPES[kind].single) {
    const existing = S.structures.find((s) => s.type === kind)
    if (existing) { existing.x = x; existing.y = y; return existing }
  }
  const s = { id: uid(), type: kind, x, y }
  S.structures.push(s)
  return s
}
function paint(x, y) {
  const R = Number($('#brush').value)
  for (const [a, b] of disc(x, y, R)) {
    if (!inB(a, b)) continue
    const k = key(a, b)
    if (tool === 'erase') delete S.obstacles[k]
    else S.obstacles[k] = tool
  }
  recompute()
}

// ---------- Rajzolás ----------
const canvas = $('#map')
const ctx = canvas.getContext('2d')
let renderQueued = false
function render() {
  if (renderQueued) return
  renderQueued = true
  requestAnimationFrame(() => {
    renderQueued = false
    const dpr = window.devicePixelRatio || 1
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (S) drawScene(ctx, w, h, cam, { hover: EDIT ? hover : null, live: true, tint: showOverlap, borders: showBorders })
  })
}

function hexPath(path, px, py, rad) {
  path.moveTo(px + CORNERS[0][0] * rad, py + CORNERS[0][1] * rad)
  for (let i = 1; i < 6; i++) path.lineTo(px + CORNERS[i][0] * rad, py + CORNERS[i][1] * rad)
  path.closePath()
}

// Egy hexhalmaz külső élei egy útvonalban (épület- és területhatárokhoz).
function edgesOf(set, toScreen, z, keep = () => true) {
  const path = new Path2D()
  for (const k of set) {
    const [x, y] = unkey(k)
    if (!inB(x, y)) continue
    const [px, py] = toScreen(x, y)
    if (!keep(px, py)) continue
    const [q, r] = toAx(x, y)
    for (let i = 0; i < 6; i++) {
      if (set.has(key(...fromAx(q + EDGE_DIRS[i][0], r + EDGE_DIRS[i][1])))) continue
      const a = CORNERS[i], b = CORNERS[(i + 1) % 6]
      path.moveTo(px + a[0] * z, py + a[1] * z)
      path.lineTo(px + b[0] * z, py + b[1] * z)
    }
  }
  return path
}

function drawScene(g, w, h, c, opts = {}) {
  const W = S.settings.mapWidth, H = S.settings.mapHeight
  const sx = (wx) => (wx - c.x) * c.z + w / 2
  const sy = (wy) => (wy - c.y) * c.z + h / 2
  const toScreen = (x, y) => { const [wx, wy] = hexToWorld(x, y); return [sx(wx), sy(wy)] }

  g.fillStyle = '#17140f'
  g.fillRect(0, 0, w, h)

  const wx0 = c.x - w / 2 / c.z, wx1 = c.x + w / 2 / c.z
  const wy0 = c.y - h / 2 / c.z, wy1 = c.y + h / 2 / c.z
  const r0 = Math.max(0, Math.floor(wy0 / SQRT3) - 1), r1 = Math.min(H - 1, Math.ceil(wy1 / SQRT3) + 1)
  const c0 = Math.max(0, Math.floor(wx0 / 1.5) - 1), c1 = Math.min(W - 1, Math.ceil(wx1 / 1.5) + 1)
  const rad = c.z * (c.z >= 7 ? 0.92 : 1.0)

  // Alap hexek, terület, akadályok — színenként egy útvonal (gyors).
  const base = BASE_COLORS.map(() => new Path2D())
  const terr = TERR_COLORS.map(() => new Path2D())
  const obs = Object.fromEntries(Object.keys(OBSTACLES).map((k) => [k, new Path2D()]))
  for (let y = r0; y <= r1; y++) for (let x = c0; x <= c1; x++) {
    const k = key(x, y)
    const [px, py] = toScreen(x, y)
    const shade = Math.abs(x * 31 + y * 17 + ((x * y) & 5)) % 3
    const o = hiddenLayers.has('obstacles') ? null : S.obstacles[k]
    hexPath(o ? obs[o] : D.terr.has(k) ? terr[shade] : base[shade], px, py, rad)
  }
  base.forEach((p, i) => { g.fillStyle = BASE_COLORS[i]; g.fill(p) })
  terr.forEach((p, i) => { g.fillStyle = TERR_COLORS[i]; g.fill(p) })
  if (opts.tint) {
    // Területek halvány színezése forrásonként: ahol kettő vagy több fedi egymást,
    // a színek összeadódnak, így az átfedés eltérő, kevert színnel látszik.
    g.globalAlpha = TINT_ALPHA
    for (const src of D.sources) {
      const path = new Path2D()
      for (const [x, y] of territoryHexes(src.x, src.y, S.settings.types[src.type].territory)) {
        if (x < c0 || x > c1 || y < r0 || y > r1 || !inB(x, y) || S.obstacles[key(x, y)]) continue
        const [px, py] = toScreen(x, y)
        hexPath(path, px, py, rad)
      }
      g.fillStyle = itemColor(src)
      g.fill(path)
    }
    g.globalAlpha = 1
  }
  for (const [k, p] of Object.entries(obs)) { g.fillStyle = OBSTACLES[k].color; g.fill(p) }

  // Épületek alapterülete
  const visible = (px, py) => px > -c.z * 6 && py > -c.z * 6 && px < w + c.z * 6 && py < h + c.z * 6
  for (const it of shownItems()) {
    const hexes = D.fp.get(it.id) || []
    const path = new Path2D()
    // Rés nélkül (teljes méretű hexek), hogy egy épület egy foltnak látszódjon
    for (const [x, y] of hexes) if (inB(x, y)) { const [px, py] = toScreen(x, y); hexPath(path, px, py, c.z * 1.03) }
    g.fillStyle = D.invalid.has(it.id) ? INVALID_COLOR : itemColor(it)
    g.fill(path)
    if (c.z >= 3) {
      g.lineWidth = Math.max(1.5, c.z * 0.2)
      g.strokeStyle = '#0b0d0b'
      g.stroke(edgesOf(new Set(hexes.map(([x, y]) => key(x, y))), toScreen, c.z))
    }
    if (it.id === selectedId || searchIds.has(it.id)) {
      g.lineWidth = Math.max(2, c.z * 0.18)
      g.strokeStyle = searchIds.has(it.id) ? '#ffe14d' : '#ffffff'
      g.stroke(path)
    }
  }

  // Terület körvonala
  const outline = new Path2D()
  for (const k of D.terr) {
    const [x, y] = unkey(k)
    const [px, py] = toScreen(x, y)
    if (!visible(px, py)) continue
    const [q, r] = toAx(x, y)
    for (let i = 0; i < 6; i++) {
      const [nx, ny] = fromAx(q + EDGE_DIRS[i][0], r + EDGE_DIRS[i][1])
      if (D.terr.has(key(nx, ny))) continue
      const a = CORNERS[i], b = CORNERS[(i + 1) % 6]
      outline.moveTo(px + a[0] * c.z, py + a[1] * c.z)
      outline.lineTo(px + b[0] * c.z, py + b[1] * c.z)
    }
  }
  g.lineWidth = Math.max(1.5, c.z * 0.13)
  g.strokeStyle = '#fff1c4'
  g.stroke(outline)

  // HQ/tower területek saját színű körvonala: látszik, hol ér véget az egyes towerek területe
  if (opts.borders) {
    g.lineWidth = Math.max(1.2, c.z * 0.11)
    g.setLineDash([Math.max(4, c.z * 0.5), Math.max(3, c.z * 0.3)])
    for (const src of D.sources) {
      const own = new Set(territoryHexes(src.x, src.y, S.settings.types[src.type].territory).map(([x, y]) => key(x, y)))
      const path = new Path2D()
      for (const k of own) {
        const [x, y] = unkey(k)
        if (!inB(x, y)) continue
        const [px, py] = toScreen(x, y)
        if (!visible(px, py)) continue
        const [q, r] = toAx(x, y)
        for (let i = 0; i < 6; i++) {
          if (own.has(key(...fromAx(q + EDGE_DIRS[i][0], r + EDGE_DIRS[i][1])))) continue
          const a = CORNERS[i], b = CORNERS[(i + 1) % 6]
          path.moveTo(px + a[0] * c.z, py + a[1] * c.z)
          path.lineTo(px + b[0] * c.z, py + b[1] * c.z)
        }
      }
      g.strokeStyle = itemColor(src)
      g.stroke(path)
    }
    g.setLineDash([])
  }

  // Kiválasztott HQ / tower: a saját területe kiemelve
  const selSrc = selectedId && D.sources.find((s) => s.id === selectedId)
  if (selSrc) {
    const own = new Set(territoryHexes(selSrc.x, selSrc.y, S.settings.types[selSrc.type].territory).filter(([x, y]) => inB(x, y)).map(([x, y]) => key(x, y)))
    // Minden más elsötétül, a terület világos marad, vastag fehér kerettel
    const shade = new Path2D()
    shade.rect(0, 0, w, h)
    for (const k of own) { const [x, y] = unkey(k); const [px, py] = toScreen(x, y); if (visible(px, py)) hexPath(shade, px, py, c.z) }
    g.fillStyle = 'rgba(0, 0, 0, 0.55)'
    g.fill(shade, 'evenodd')
    g.lineWidth = Math.max(3, c.z * 0.4)
    g.strokeStyle = '#ffffff'
    g.stroke(edgesOf(own, toScreen, c.z, visible))
  }

  // Térkép széle
  g.lineWidth = 2
  g.strokeStyle = '#7a6c55'
  g.strokeRect(sx(-1), sy(-SQRT3 / 2), (1.5 * W + 0.5) * c.z, (H + 0.5) * SQRT3 * c.z)

  // Keresési találatok kiemelése (gyűrű, hogy kis nagyításnál is látszódjon)
  for (const id of searchIds) {
    const p = S.players.find((p) => p.id === id)
    if (!p || !isPlaced(p)) continue
    const [px, py] = toScreen(p.x, p.y)
    g.beginPath()
    g.arc(px, py, Math.max(18, (fpRadius(p) + 1.6) * c.z * 1.6), 0, Math.PI * 2)
    g.lineWidth = 3
    g.strokeStyle = '#ffe14d'
    g.stroke()
  }

  // Feliratok
  if (c.z >= 5 || opts.labels) {
    const fs = Math.max(9, Math.min(13, c.z * 0.68))
    g.font = `600 ${fs}px system-ui, Segoe UI, sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    const rank = new Map([...S.players].filter((p) => !p.inactive).sort((a, b) => (b.power || 0) - (a.power || 0)).map((p, i) => [p.id, i]))
    for (const p of S.players) if (p.inactive) rank.set(p.id, Infinity)
    for (const it of shownItems()) {
      const [px, py] = toScreen(it.x, it.y)
      if (!visible(px, py)) continue
      if (showIcons) {
        const ic = ICONS[it.type || 'city']
        const isz = Math.max(10, Math.min(28, c.z * (it.type === 'hq' ? 2.6 : it.type === 'tower' ? 1.1 : 1.5)))
        g.font = `${isz}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`
        g.fillText(ic, px, py - (hiddenLayers.has('labels') ? 0 : isz * 0.45))
        g.font = `600 ${fs}px system-ui, Segoe UI, sans-serif`
        if (hiddenLayers.has('labels')) continue
      }
      if (hiddenLayers.has('labels') && !it.type) continue
      // Távolról csak a legerősebbek neve látszik, közelítve egyre több (a PNG-n mind)
      if (!it.type && !opts.labels && c.z < 12 && (rank.get(it.id) ?? 0) >= (c.z >= 8 ? 40 : 15)) continue
      const text = itemLabel(it)
      const tw = g.measureText(text).width + 10
      g.fillStyle = 'rgba(12, 16, 13, 0.82)'
      const ly = showIcons ? py + fs * 0.9 : py
      g.fillRect(px - tw / 2, ly - fs * 0.75, tw, fs * 1.5)
      g.fillStyle = D.invalid.has(it.id) ? '#ffb3ad' : '#ffffff'
      g.fillText(text, px, ly + 1)
    }
  }

  // Szerkesztő: előnézet az egér alatt
  if (opts.hover && tool !== 'move') {
    const [hx, hy] = opts.hover
    const R = tool === 'city' ? S.settings.cityFootprint
      : TYPES[tool] ? S.settings.types[tool].footprint
      : Number($('#brush').value)
    const path = new Path2D()
    for (const [x, y] of disc(hx, hy, R)) { const [px, py] = toScreen(x, y); hexPath(path, px, py, c.z * 0.92) }
    g.lineWidth = 2
    g.strokeStyle = 'rgba(255,255,255,0.8)'
    g.setLineDash([4, 3])
    g.stroke(path)
    g.setLineDash([])
  }
}

// ---------- Kamera ----------
function screenToHex(px, py) {
  const wx = (px - canvas.clientWidth / 2) / cam.z + cam.x
  const wy = (py - canvas.clientHeight / 2) / cam.z + cam.y
  return worldToHex(wx, wy)
}
function zoomAt(px, py, factor) {
  const w = canvas.clientWidth, h = canvas.clientHeight
  const wx = (px - w / 2) / cam.z + cam.x, wy = (py - h / 2) / cam.z + cam.y
  cam.z = Math.min(60, Math.max(1.2, cam.z * factor))
  cam.x = wx - (px - w / 2) / cam.z
  cam.y = wy - (py - h / 2) / cam.z
  render()
}
function focusHex(x, y, minZoom = 16) {
  const [wx, wy] = hexToWorld(x, y)
  cam.x = wx; cam.y = wy
  cam.z = Math.max(cam.z, minZoom)
  render()
}
function contentBounds(margin = 3) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const add = (x, y) => { const [wx, wy] = hexToWorld(x, y); minX = Math.min(minX, wx); maxX = Math.max(maxX, wx); minY = Math.min(minY, wy); maxY = Math.max(maxY, wy) }
  for (const k of D.terr) add(...unkey(k))
  for (const it of allItems()) for (const h of D.fp.get(it.id) || []) add(...h)
  if (minX === Infinity) { add(0, 0); add(S.settings.mapWidth - 1, S.settings.mapHeight - 1) }
  return { minX: minX - margin * 1.5, maxX: maxX + margin * 1.5, minY: minY - margin * SQRT3, maxY: maxY + margin * SQRT3 }
}
function fitView() {
  const b = contentBounds()
  cam.x = (b.minX + b.maxX) / 2
  cam.y = (b.minY + b.maxY) / 2
  cam.z = Math.min(40, Math.max(1.2, Math.min(canvas.clientWidth / (b.maxX - b.minX), canvas.clientHeight / (b.maxY - b.minY))))
  render()
}

// ---------- Egér / érintés ----------
const pointers = new Map()
let drag = null
let down = null

// Épület a mutató alatt: pontos hex, felirat vagy a közeli kis épület (pl. 1 hexes tower) is számít
function pickItem(px, py, hx, hy) {
  const exact = D.occ.get(key(hx, hy))
  if (exact && !hiddenLayers.has(layerOf(exact))) return exact
  const fs = Math.max(10, Math.min(16, cam.z * 0.85))
  const showLabels = cam.z >= 5
  if (showLabels) ctx.font = `600 ${fs}px system-ui, Segoe UI, sans-serif`
  let best = null, bestD = Infinity
  for (const it of shownItems()) {
    const [wx, wy] = hexToWorld(it.x, it.y)
    const sx = (wx - cam.x) * cam.z + canvas.clientWidth / 2, sy = (wy - cam.y) * cam.z + canvas.clientHeight / 2
    const d = Math.hypot(px - sx, py - sy)
    let hit = d <= Math.max(16, cam.z * 1.2)
    if (!hit && showLabels) {
      const tw = ctx.measureText(itemLabel(it)).width + 10
      hit = Math.abs(px - sx) <= tw / 2 && Math.abs(py - sy) <= fs * 0.75
    }
    if (hit && d < bestD) { best = it; bestD = d }
  }
  return best
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault())
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY })
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()]
    if (drag?.mode === 'item' || drag?.mode === 'paint') changed() // a már megkezdett húzás/festés mentése
    drag = { mode: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), z0: cam.z }
    down = null
    return
  }
  if (pointers.size > 2) return

  const [hx, hy] = screenToHex(e.offsetX, e.offsetY)
  const it = tool === 'move' ? pickItem(e.offsetX, e.offsetY, hx, hy) : D.occ.get(key(hx, hy))
  down ={ x: e.offsetX, y: e.offsetY, item: it, moved: false }
  const pan = () => ({ mode: 'pan', sx: e.offsetX, sy: e.offsetY, cx: cam.x, cy: cam.y })

  if (e.button === 2) {
    if (EDIT && it) { pushUndo(); removeItem(it); changed() }
    else if (EDIT && S.obstacles[key(hx, hy)]) { pushUndo(); delete S.obstacles[key(hx, hy)]; changed() }
    return
  }
  if (e.button === 1 || !EDIT) { drag = pan(); canvas.classList.add('dragging'); return }

  // Meglévő épületet bármelyik eszközzel meg lehet fogni (a radír és a festés kivételével)
  if (tool === 'move' || (it && tool !== 'erase' && !OBSTACLES[tool])) {
    if (it) {
      pushUndo()
      const [q, r] = toAx(hx, hy), [iq, ir] = toAx(it.x, it.y)
      drag = { mode: 'item', item: it, dq: iq - q, dr: ir - r, start: key(it.x, it.y) }
      selectedId = it.id
      renderPanel()
    } else drag = pan()
    canvas.classList.add('dragging')
  } else if (tool === 'erase' || OBSTACLES[tool]) {
    pushUndo()
    paint(hx, hy)
    drag = { mode: 'paint' }
  } else {
    pushUndo()
    const item = placeAt(tool, hx, hy)
    selectedId = item.id
    drag = { mode: 'item', item, dq: 0, dr: 0, start: null }
    changed()
  }
  render()
})

canvas.addEventListener('pointermove', (e) => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY })
  const [hx, hy] = screenToHex(e.offsetX, e.offsetY)
  hover = [hx, hy]
  $('#coords').textContent = inB(hx, hy) ? `X: ${hx}  Y: ${hy}` : ''
  if (down && Math.hypot(e.offsetX - down.x, e.offsetY - down.y) > 4) down.moved = true

  if (drag?.mode === 'pinch' && pointers.size === 2) {
    const [a, b] = [...pointers.values()]
    const d = Math.hypot(a.x - b.x, a.y - b.y)
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2
    zoomAt(mx, my, (drag.z0 * (d / drag.d0)) / cam.z)
    return
  }
  if (drag?.mode === 'pan') {
    cam.x = drag.cx - (e.offsetX - drag.sx) / cam.z
    cam.y = drag.cy - (e.offsetY - drag.sy) / cam.z
  } else if (drag?.mode === 'item') {
    const [q, r] = toAx(hx, hy)
    const [nx, ny] = fromAx(q + drag.dq, r + drag.dr)
    if (nx !== drag.item.x || ny !== drag.item.y) { drag.item.x = nx; drag.item.y = ny; recompute(); renderInfo() }
  } else if (drag?.mode === 'paint') {
    paint(hx, hy)
  }
  render()
})

function endPointer(e) {
  pointers.delete(e.pointerId)
  canvas.classList.remove('dragging')
  if (drag?.mode === 'pinch') {
    // ha egy ujj marad, azzal tovább lehet húzni a térképet
    const rest = [...pointers.values()][0]
    drag = rest ? { mode: 'pan', sx: rest.x, sy: rest.y, cx: cam.x, cy: cam.y } : null
    return
  }
  if (drag?.mode === 'item') {
    if (drag.start && drag.start === key(drag.item.x, drag.item.y)) undoStack.pop() // nem mozdult
    else changed()
  } else if (drag?.mode === 'paint') changed()
  if (down && !down.moved && (drag?.mode === 'pan' || drag?.mode === 'item' || !drag)) {
    selectedId = down.item ? down.item.id : null
    renderPanel()
    render()
  }
  drag = null
  down = null
}
canvas.addEventListener('pointerup', endPointer)
canvas.addEventListener('pointercancel', endPointer)
canvas.addEventListener('pointerleave', () => { hover = null; render() })

canvas.addEventListener('wheel', (e) => {
  e.preventDefault()
  zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015))
}, { passive: false })

window.addEventListener('keydown', (e) => {
  if (!EDIT || e.target.matches('input, textarea, select')) return
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo() }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
    const it = findItem(selectedId)
    if (it) { pushUndo(); removeItem(it); changed() }
  }
  if (e.key === 'Escape') { selectedId = null; setTool('move'); renderPanel(); render() }
})
window.addEventListener('resize', render)

// ---------- Panel ----------
function fmtPower(n) {
  if (!n) return ''
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B'
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M'
  if (n >= 999500) return '1M'
  if (n >= 1e3) return (n / 1e3).toFixed(0) + 'K'
  return String(n)
}
function parsePower(s) {
  s = String(s || '').trim().toUpperCase().replace(/\s/g, '')
  if (!s) return 0
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[s.slice(-1)] || 1
  if (mult !== 1) s = s.slice(0, -1)
  if ((s.match(/[.,]/g) || []).length > 1 || (mult === 1 && /^\d{1,3}([.,]\d{3})+$/.test(s))) s = s.replace(/[.,]/g, '')
  return Math.round((parseFloat(s.replace(',', '.')) || 0) * mult)
}

function renderPanel() {
  $('#title').textContent = S.title ? `${S.title} · Hive Planner` : 'Hive Planner'
  document.title = $('#title').textContent
  $('#subtitle').textContent = S.updated ? t('updated', { t: new Date(S.updated).toLocaleString(locale()) }) : ''

  const placed = S.players.filter(isPlaced).length
  const invalidCount = D.invalid.size
  const count = (type) => S.structures.filter((s) => s.type === type).length
  $('#stats').innerHTML = `
    <div><span>${esc(t('statTerr'))}</span><b>${D.terr.size} ${esc(t('hex'))}</b></div>
    ${EDIT ? `<div class="overlap-stat"><span><i class="swatch"></i>${esc(t('statOverlap'))}</span><b>${D.overlap.size} ${esc(t('hex'))}</b></div>` : ''}
    <div><span>${esc(t('statPlaced'))}</span><b>${placed} / ${S.players.length}</b></div>
    <div><span>${esc(t('statTowers'))}</span><b>${count('tower')} / ${count('drop')}</b></div>
    ${EDIT && invalidCount ? `<div style="color:#ff8b82"><span>${esc(t('statInvalid'))}</span><b>${invalidCount}</b></div>` : ''}`

  const q = norm($('#search').value.trim())
  const list = S.players.filter((p) => !q || norm(p.name).includes(q))
  $('#playerCount').textContent = `(${S.players.length})`
  const addDp = $('#addDp')
  if (addDp) { const v = Number(addDp.value) | 0; addDp.innerHTML = dpOptions(v) }
  $('#players').innerHTML = list.map((p) => {
    const color = !isPlaced(p) ? '#56635a' : D.invalid.has(p.id) ? INVALID_COLOR : p.inactive ? INACTIVE_COLOR : CITY_COLOR
    const xy = isPlaced(p) ? `${p.x}:${p.y}` : esc(t('noPlace'))
    return `<li data-id="${p.id}" class="${p.id === selectedId ? 'selected' : ''}">
      <i class="dot" style="background:${color}"></i>
      <span class="name">${esc(p.name)}</span>
      ${EDIT ? `<label class="act" title="${esc(t('active'))}"><input type="checkbox" class="lp-act"${p.inactive ? '' : ' checked'}></label>
      <select class="lp-dp" title="${esc(t('dpPref'))}">${dpOptions(p.dp || 0)}</select>`
      : `${p.inactive ? `<span class="inb">${esc(t('inactive'))}</span>` : ''}${p.dp ? `<span class="dpb">DP${p.dp}</span>` : ''}`}
      <span class="pw">${fmtPower(p.power)}</span>
      <span class="xy">${xy}</span>
      ${EDIT ? `<button class="del" title="${esc(t('remove'))}">✕</button>` : ''}
    </li>`
  }).join('')
  renderInfo()
}

// Drop point választó: 0 = bármelyik, 1.. = DP sorszám.
function dpOptions(sel = 0) {
  const n = Math.max(2, S.settings.dropCount | 0, S.structures.filter((s) => s.type === 'drop').length)
  let h = `<option value="0"${!sel ? ' selected' : ''}>${esc(t('dpAny'))}</option>`
  for (let i = 1; i <= n; i++) h += `<option value="${i}"${sel === i ? ' selected' : ''}>DP ${i}</option>`
  return h
}
function parseDp(s) {
  const nums = String(s || '').match(/\d+/g) || []
  return nums.length === 1 ? Number(nums[0]) : 0
}

// Felugró doboz a kiválasztott elemről. Szerkesztő módban a city neve és powere itt írható át.
function renderInfo() {
  const it = selectedId && findItem(selectedId)
  const box = $('#info')
  if (!it || (!it.type && !isPlaced(it))) { box.hidden = true; return }
  if (box.contains(document.activeElement) && box.dataset.id === it.id) return // ne írjuk felül gépelés közben
  const reason = D.invalid.get(it.id)
  box.hidden = false
  box.dataset.id = it.id
  const where = `<span class="muted">${esc(t('location'))}: X ${it.x} · Y ${it.y}</span>`
  const warn = EDIT && reason ? `<div class="warn">⚠ ${esc(reason)}</div>` : ''
  if (EDIT && !it.type) {
    box.innerHTML = `
      <b>${esc(t('city'))}</b> ${where}
      <label>${esc(t('name'))}<input id="infoName" value="${esc(it.name)}"></label>
      <label>${esc(t('power'))}<input id="infoPower" value="${esc(fmtPower(it.power))}" placeholder="12.5M"></label>
      <label>${esc(t('dpPref'))}<select id="infoDp">${dpOptions(it.dp)}</select></label>
      <label class="check"><input type="checkbox" id="infoInactive"${it.inactive ? ' checked' : ''}> ${esc(t('inactive'))}</label>
      ${warn}
      <div class="btns"><button id="infoSave" class="primary">${esc(t('save'))}</button><button id="infoUnplace">${esc(t('unplace'))}</button></div>`
    const save = () => {
      const name = $('#infoName').value.trim()
      const power = parsePower($('#infoPower').value)
      const dp = Number($('#infoDp').value) | 0
      const inactive = $('#infoInactive').checked
      if ((name && name !== it.name) || power !== it.power || dp !== (it.dp || 0) || inactive !== !!it.inactive) {
        pushUndo()
        if (name) it.name = name
        it.power = power
        it.dp = dp
        it.inactive = inactive
        changed()
      }
      document.activeElement?.blur()
      renderInfo()
    }
    $('#infoSave').onclick = save
    $('#infoInactive').onchange = save
    box.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') save() }))
    $('#infoUnplace').onclick = () => { pushUndo(); removeItem(it); changed() }
    return
  }
  const sub = it.type ? t(TYPES[it.type].label) : t('city') + (it.power ? ' · ' + fmtPower(it.power) : '')
  const ov = EDIT && D.overlapOf.has(it.id)
    ? `<div class="overlap-info"><i class="swatch" style="background:${itemColor(it)}"></i>${esc(t('overlapInfo', { n: D.overlapOf.get(it.id) }))}</div>` : ''
  const terrN = it.type && S.settings.types[it.type].territory > 0
    ? territoryHexes(it.x, it.y, S.settings.types[it.type].territory).filter(([x, y]) => inB(x, y)).length : 0
  const terrLine = terrN ? `<br><span class="muted">${esc(t('statTerr'))}: ${terrN} ${esc(t('hex'))}</span>` : ''
  box.innerHTML = `<b>${esc(itemLabel(it))}</b><br>${esc(sub)}<br>${where}${terrLine}${ov}${warn}`
}

$('#players').addEventListener('change', (e) => {
  const li = e.target.closest('li')
  const p = li && S.players.find((p) => p.id === li.dataset.id)
  if (!p) return
  pushUndo()
  if (e.target.classList.contains('lp-dp')) p.dp = Number(e.target.value) | 0
  if (e.target.classList.contains('lp-act')) p.inactive = !e.target.checked
  changed()
})
$('#players').addEventListener('click', (e) => {
  const li = e.target.closest('li')
  if (!li || e.target.closest('select, label.act')) return
  const p = S.players.find((p) => p.id === li.dataset.id)
  if (!p) return
  if (e.target.closest('.del')) {
    if (!confirm(t('confirmDelete', { n: p.name }))) return
    pushUndo()
    S.players = S.players.filter((x) => x !== p)
    changed()
    return
  }
  selectedId = p.id
  if (isPlaced(p)) focusHex(p.x, p.y)
  else if (EDIT) { setTool('city'); toast(t('clickToPlace', { n: p.name })) }
  renderPanel()
  render()
})

function runSearch(focus) {
  const q = norm($('#search').value.trim())
  searchIds = new Set(q ? S.players.filter((p) => norm(p.name).includes(q)).map((p) => p.id) : [])
  const matches = S.players.filter((p) => searchIds.has(p.id))
  const res = $('#searchResult')
  if (!q) res.textContent = ''
  else if (!matches.length) res.textContent = t('searchNone')
  else if (matches.length === 1) {
    const p = matches[0]
    res.textContent = isPlaced(p) ? t('searchOne', { n: p.name, x: p.x, y: p.y }) : t('searchUnplaced', { n: p.name })
  } else res.textContent = t('searchMany', { c: matches.length })
  const first = matches.find(isPlaced)
  if (first && (focus || matches.length === 1)) { selectedId = first.id; focusHex(first.x, first.y) }
  renderPanel()
  render()
}
$('#search').addEventListener('input', () => runSearch(false))
$('#search').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(true) })

function setTool(name) {
  tool = name
  $$('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === name))
  canvas.classList.toggle('paint', name !== 'move')
  $('#brushRow').style.display = name === 'erase' || OBSTACLES[name] ? '' : 'none'
  render()
}
$$('.tools').forEach((el) => el.addEventListener('click', (e) => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool) }))

$('#zoomIn').onclick = () => zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, 1.3)
$('#zoomOut').onclick = () => zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, 1 / 1.3)
$('#findHq').onclick = () => {
  const hq = S.structures.find((s) => s.type === 'hq')
  if (hq) { selectedId = hq.id; focusHex(hq.x, hq.y, 10); renderPanel() } else toast(t('noHq'))
}

$('#autoAll').onclick = () => { toast(t('working')); setTimeout(() => autoArrange(true), 50) }
$('#undo').onclick = undo

function addPlayerFromForm() {
  const name = $('#addName').value.trim()
  if (!name) { $('#addName').focus(); return }
  pushUndo()
  const p = { id: uid(), name, power: parsePower($('#addPower').value), dp: Number($('#addDp').value) | 0, x: null, y: null }
  S.players.push(p)
  $('#addName').value = ''; $('#addPower').value = ''
  $('#addName').focus()
  changed()
}
$('#addPlayer').onclick = addPlayerFromForm
;['#addName', '#addPower'].forEach((s) => $(s).addEventListener('keydown', (e) => { if (e.key === 'Enter') addPlayerFromForm() }))

$('#bulk').closest('details').addEventListener('toggle', (e) => {
  if (e.target.open) $('#bulk').value = S.players.map((p) => [p.name, fmtPower(p.power), ...(p.dp || p.inactive ? [p.dp || ''] : []), ...(p.inactive ? [t('inactive').toLowerCase()] : [])].join('; ')).join('\n')
})
$('#bulkApply').onclick = () => {
  const lines = $('#bulk').value.split('\n').map((l) => l.trim()).filter(Boolean)
  const byName = new Map(S.players.map((p) => [norm(p.name), p]))
  const next = []
  const seen = new Set()
  for (const line of lines) {
    const parts = line.split(/[;\t]/)
    const name = parts[0].trim()
    if (!name || seen.has(norm(name))) continue
    seen.add(norm(name))
    const old = byName.get(norm(name))
    const power = parts.length > 1 ? parsePower(parts[1]) : old?.power || 0
    const dp = parts.length > 2 ? parseDp(parts[2]) : old?.dp || 0
    const inactive = parts.length > 2 ? parts.slice(2).some((x) => /inakt|inact|pasif|tidak/i.test(x)) : !!old?.inactive
    next.push(old ? { ...old, name, power, dp, inactive } : { id: uid(), name, power, dp, inactive, x: null, y: null })
  }
  const removed = S.players.filter((p) => !seen.has(norm(p.name)))
  if (removed.length && !confirm(t('bulkRemoved', { c: removed.length, list: removed.map((p) => p.name).join(', ') }))) return
  pushUndo()
  S.players = next
  changed()
  toast(t('bulkDone', { c: next.length }))
}

// Beállítások
function syncSettingsInputs() {
  $('#setTitle').value = S.title || ''
  $('#shape').value = S.settings.territoryShape
  $$('[data-set]').forEach((i) => { i.value = S.settings[i.dataset.set] })
  $$('[data-type]').forEach((i) => { i.value = S.settings.types[i.dataset.type][i.dataset.field] })
}
const numInput = (el, fn) => el.addEventListener('change', () => {
  const v = Math.max(Number(el.min || 0), Math.min(Number(el.max || 1e9), Math.round(Number(el.value) || 0)))
  el.value = v
  pushUndo(); fn(v); changed()
})
$$('[data-set]').forEach((el) => numInput(el, (v) => { S.settings[el.dataset.set] = v }))
$$('[data-type]').forEach((el) => numInput(el, (v) => { S.settings.types[el.dataset.type][el.dataset.field] = v }))
$('#shape').addEventListener('change', (e) => { pushUndo(); S.settings.territoryShape = e.target.value; changed() })
$('#setTitle').addEventListener('change', (e) => { pushUndo(); S.title = e.target.value.trim(); changed() })
$('#clearPlacement').onclick = () => {
  if (!confirm(t('confirmClear'))) return
  pushUndo()
  S.structures = []
  S.players.forEach((p) => { p.x = p.y = null })
  changed()
}
$('#clearObstacles').onclick = () => {
  if (!confirm(t('confirmClearObs'))) return
  pushUndo()
  S.obstacles = {}
  changed()
}

// ---------- Mentés, közzététel, export ----------
let saveTimer = null
function changed() {
  recompute()
  renderPanel()
  render()
  if (EDIT) {
    clearTimeout(saveTimer)
    $('#saveStatus').textContent = t('saving')
    saveTimer = setTimeout(saveNow, 700)
  }
}
async function saveNow() {
  try {
    const r = await fetch('api/save', { method: 'POST', body: JSON.stringify(S) })
    if (!r.ok) throw new Error((await r.json()).error || r.status)
    $('#saveStatus').textContent = t('savedAt', { t: new Date().toLocaleTimeString(locale()) })
  } catch (err) {
    $('#saveStatus').textContent = '⚠ ' + t('saveFail', { e: err.message })
  }
}
$('#publish').onclick = async () => {
  if (!confirm(t('publishConfirm'))) return
  clearTimeout(saveTimer)
  S.updated = new Date().toISOString()
  renderPanel()
  $('#saveStatus').textContent = t('publishing')
  try {
    const r = await fetch('api/publish', { method: 'POST', body: JSON.stringify(S) })
    const res = await r.json()
    if (!res.ok) throw new Error((res.log || [res.error]).filter(Boolean).join('\n'))
    $('#saveStatus').textContent = t('publishedAt', { t: new Date().toLocaleTimeString(locale()) })
    toast(t('published'))
  } catch (err) {
    $('#saveStatus').textContent = '⚠ ' + t('publishFail')
    toast(t('publishFail') + ':\n' + err.message)
  }
}

$('#exportJson').onclick = () => download(new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' }), 'hive-map.json')
$('#importJson').onclick = () => $('#importFile').click()
$('#importFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]
  if (!f) return
  try {
    const data = normalize(JSON.parse(await f.text()))
    pushUndo()
    S = data
    syncSettingsInputs()
    changed()
    fitView()
  } catch (err) { toast(t('badFile', { e: err.message })) }
  e.target.value = ''
})

// Térkép-gombok: színezés és körvonalak ki/be
function syncMapToggles() {
  $('#toggleTint').classList.toggle('on', showOverlap)
  $('#toggleBorders').classList.toggle('on', showBorders)
}
$('#toggleTint').onclick = () => {
  showOverlap = !showOverlap
  localStorage.setItem('hive-overlap', showOverlap ? '1' : '0')
  syncMapToggles(); render()
}
$('#toggleBorders').onclick = () => {
  showBorders = !showBorders
  localStorage.setItem('hive-borders', showBorders ? '1' : '0')
  syncMapToggles(); render()
}
syncMapToggles()

// Láthatóság-panel: típusonként ki/be (pl. csak a towerek)
function renderLayers() {
  const label = (l) => (l === 'city' ? t('city') : l === 'obstacles' ? t('layerObstacles') : l === 'labels' ? t('layerNames') : t(TYPES[l].label))
  const color = (l) => (l === 'city' ? CITY_COLOR : l === 'obstacles' ? OBSTACLES.terrain.color : l === 'labels' ? '#ffffff' : TYPES[l].color)
  $('#layers').innerHTML = `<b>${esc(t('layers'))}</b>` + LAYERS.map((l) => `
    <label class="check"><input type="checkbox" data-layer="${l}"${hiddenLayers.has(l) ? '' : ' checked'}>
      <i class="dot" style="background:${color(l)}"></i>${esc(label(l))}</label>`).join('') +
    `<label class="check"><input type="checkbox" id="layerIcons"${showIcons ? ' checked' : ''}> 🏠 ${esc(t('layerIcons'))}</label>` +
    `<div class="btns"><button data-only="tower">${esc(t('onlyTowers'))}</button><button data-only="">${esc(t('showAll'))}</button></div>`
  $('#toggleLayers').classList.toggle('on', hiddenLayers.size > 0)
}
function setHidden(next) {
  hiddenLayers = next
  localStorage.setItem('hive-hidden', JSON.stringify([...hiddenLayers]))
  renderLayers(); render()
}
$('#toggleLayers').onclick = () => { $('#layers').hidden = !$('#layers').hidden; renderLayers() }
$('#layers').addEventListener('change', (e) => {
  if (e.target.id === 'layerIcons') { showIcons = e.target.checked; localStorage.setItem('hive-icons', showIcons ? '1' : '0'); render(); return }
  const l = e.target.dataset.layer
  if (!l) return
  const next = new Set(hiddenLayers)
  e.target.checked ? next.delete(l) : next.add(l)
  setHidden(next)
})
$('#layers').addEventListener('click', (e) => {
  const b = e.target.closest('[data-only]')
  if (!b) return
  setHidden(new Set(b.dataset.only ? LAYERS.filter((l) => l !== b.dataset.only && l !== 'labels') : []))
})
renderLayers()

// ---------- Játékoslista-ablak: név, power, DP, aktív egyesével ----------
function renderPlayerTable() {
  const rows = [...S.players].sort((a, b) => (a.inactive ? 1 : 0) - (b.inactive ? 1 : 0) || (b.power || 0) - (a.power || 0))
  $('#ptCount').textContent = `${S.players.filter((p) => !p.inactive).length} ${t('active').toLowerCase()} / ${S.players.length}`
  $('#ptBody').innerHTML = rows.map((p, i) => `
    <tr data-id="${p.id}" class="${p.inactive ? 'off' : ''}">
      <td class="muted">${i + 1}</td>
      <td><input class="pt-name" value="${esc(p.name)}"></td>
      <td><input class="pt-power" value="${esc(fmtPower(p.power))}" placeholder="12.5M"></td>
      <td><select class="pt-dp">${dpOptions(p.dp || 0)}</select></td>
      <td class="c"><input type="checkbox" class="pt-act"${p.inactive ? '' : ' checked'}></td>
      <td class="muted">${isPlaced(p) ? p.x + ':' + p.y : esc(t('noPlace'))}</td>
      <td><button class="pt-del" title="${esc(t('remove'))}">✕</button></td>
    </tr>`).join('')
}
$('#openPlayerTable').onclick = () => { $('#ptModal').hidden = false; renderPlayerTable() }
$('#ptClose').onclick = () => { $('#ptModal').hidden = true }
$('#ptModal').addEventListener('click', (e) => { if (e.target.id === 'ptModal') $('#ptModal').hidden = true })
$('#ptBody').addEventListener('change', (e) => {
  const tr = e.target.closest('tr')
  const p = tr && S.players.find((p) => p.id === tr.dataset.id)
  if (!p) return
  pushUndo()
  const c = e.target.classList
  if (c.contains('pt-name') && e.target.value.trim()) p.name = e.target.value.trim()
  if (c.contains('pt-power')) p.power = parsePower(e.target.value)
  if (c.contains('pt-dp')) p.dp = Number(e.target.value) | 0
  if (c.contains('pt-act')) p.inactive = !e.target.checked
  changed()
  if (c.contains('pt-act') || c.contains('pt-power')) renderPlayerTable()
})
$('#ptBody').addEventListener('click', (e) => {
  if (!e.target.closest('.pt-del')) return
  const p = S.players.find((p) => p.id === e.target.closest('tr').dataset.id)
  if (!p || !confirm(t('confirmDelete', { n: p.name }))) return
  pushUndo()
  S.players = S.players.filter((x) => x !== p)
  changed()
  renderPlayerTable()
})
$('#ptAdd').onclick = () => {
  pushUndo()
  S.players.push({ id: uid(), name: t('name') + ' ' + (S.players.length + 1), power: 0, dp: 0, inactive: false, x: null, y: null })
  changed()
  renderPlayerTable()
  $('#ptBody').querySelector('tr:last-child .pt-name')?.focus()
}

// ---------- Elnevezett mentések ----------
let saves = []
async function loadSaves() {
  try {
    const r = await fetch('api/saves', { cache: 'no-store' })
    saves = r.ok ? await r.json() : []
  } catch { saves = [] }
  renderSaves()
}
function renderSaves() {
  const ul = $('#saves')
  if (!saves.length) { ul.innerHTML = `<li class="muted">${esc(t('noSaves'))}</li>`; return }
  ul.innerHTML = saves.map((s) => `
    <li>
      <span class="meta"><b title="${esc(s.name || t('unnamed'))}">${esc(s.name || t('unnamed'))}</b>
        <span class="muted small">${esc(new Date(s.created).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }))} · ${esc(t('saveCounts', { p: s.players, s: s.structures }))}</span></span>
      <button data-load="${esc(s.id)}">${esc(t('restore'))}</button>
      <button data-del="${esc(s.id)}" class="danger" title="${esc(t('remove'))}">✕</button>
    </li>`).join('')
}
$('#saveSnapshot').onclick = async () => {
  const name = $('#saveName').value.trim()
  try {
    const r = await fetch('api/saves?name=' + encodeURIComponent(name), { method: 'POST', body: JSON.stringify(S) })
    if (!r.ok) throw new Error((await r.json()).error || r.status)
    $('#saveName').value = ''
    toast(t('snapshotSaved', { n: name || t('unnamed') }))
    loadSaves()
  } catch (err) { toast(t('saveFail', { e: err.message })) }
}
$('#saveName').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#saveSnapshot').click() })
$('#saves').addEventListener('click', async (e) => {
  const b = e.target.closest('button')
  if (!b) return
  const id = b.dataset.load || b.dataset.del
  const s = saves.find((x) => x.id === id)
  if (!s) return
  const n = s.name || t('unnamed')
  try {
    if (b.dataset.load) {
      if (!confirm(t('restoreConfirm', { n }))) return
      const r = await fetch('api/saves/' + encodeURIComponent(id), { cache: 'no-store' })
      if (!r.ok) throw new Error(r.status)
      const data = normalize(await r.json())
      pushUndo()
      S = data
      selectedId = null
      syncSettingsInputs()
      changed()
      fitView()
      toast(t('restored', { n }))
    } else {
      if (!confirm(t('deleteSaveConfirm', { n }))) return
      await fetch('api/saves/' + encodeURIComponent(id), { method: 'DELETE' })
      loadSaves()
    }
  } catch (err) { toast(t('badFile', { e: err.message })) }
})

function download(blob, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

$('#png').onclick = () => {
  const b = contentBounds(2)
  let z = 22
  const maxSide = 7000
  z = Math.min(z, maxSide / (b.maxX - b.minX), maxSide / (b.maxY - b.minY))
  const w = Math.ceil((b.maxX - b.minX) * z), h = Math.ceil((b.maxY - b.minY) * z)
  const header = 56
  const off = document.createElement('canvas')
  off.width = w; off.height = h + header
  const g = off.getContext('2d')
  g.fillStyle = '#17140f'
  g.fillRect(0, 0, w, header)
  g.translate(0, header)
  drawScene(g, w, h, { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, z }, { labels: true })
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.fillStyle = '#e6eee8'
  g.font = '600 22px system-ui, Segoe UI, sans-serif'
  g.textBaseline = 'middle'
  g.textAlign = 'left'
  g.fillText(S.title || 'Hive Planner', 14, header / 2)
  g.fillStyle = '#8fa196'
  g.font = '14px system-ui, Segoe UI, sans-serif'
  g.textAlign = 'right'
  g.fillText(`${new Date().toLocaleDateString(locale())} · ${t('statTerr')}: ${D.terr.size} ${t('hex')}`, w - 14, header / 2)
  off.toBlob((blob) => download(blob, `hive-${new Date().toISOString().slice(0, 10)}.png`), 'image/png')
}

let toastTimer = null
function toast(msg) {
  const t = $('#toast')
  t.textContent = msg
  t.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { t.hidden = true }, 4500)
}

// ---------- Betöltés ----------
function normalize(s) {
  const def = defaultSettings()
  const st = { ...def, ...(s.settings || {}) }
  st.types = {}
  for (const t of Object.keys(TYPES)) st.types[t] = { ...def.types[t], ...((s.settings || {}).types || {})[t] }
  let obstacles = s.obstacles || {}
  if (Array.isArray(obstacles)) obstacles = Object.fromEntries(obstacles.map((k) => [k, 'terrain']))
  // 2-es verzió: hegyes tetejű, sorokba eltolt rács volt. Tükrözés az átlóra pontosan
  // átviszi a lapos tetejű, oszlopokba eltolt rácsra, a szomszédságok megmaradnak.
  const old = s.structures && (s.version || 1) < 3
  if (old) {
    const sw = (o) => { if (o.x != null && o.y != null) [o.x, o.y] = [o.y, o.x] }
    ;(s.structures || []).forEach(sw)
    ;(s.players || []).forEach(sw)
    obstacles = Object.fromEntries(Object.entries(obstacles).map(([k, v]) => { const [x, y] = unkey(k); return [key(y, x), v] }))
    if (st.mapWidth !== st.mapHeight) [st.mapWidth, st.mapHeight] = [st.mapHeight, st.mapWidth]
  }
  // 4-es verzió: a régi, becsült területek helyett a játékból lemértek (HQ 11, tower 5)
  if ((s.version || 1) < 4) {
    if (st.types.hq.territory === 12) st.types.hq.territory = 11
    if (st.types.tower.territory === 6) st.types.tower.territory = 5
  }
  return {
    version: 4,
    title: s.title || '',
    updated: s.updated || null,
    settings: st,
    obstacles,
    structures: (s.structures || []).filter((x) => TYPES[x.type]).map((x) => ({ id: x.id || uid(), type: x.type, x: x.x, y: x.y })),
    players: (s.players || []).map((p) => ({ id: p.id || uid(), name: p.name || '?', power: p.power || 0, dp: Math.max(0, Number(p.dp) | 0), inactive: !!p.inactive, x: p.x ?? null, y: p.y ?? null })),
  }
}

function demoState() {
  const s = normalize({ title: 'Demo' })
  s.structures.push({ id: uid(), type: 'hq', x: 55, y: 58 }, { id: uid(), type: 'tower', x: 66, y: 58 })
  for (let i = 1; i <= 12; i++) s.players.push({ id: uid(), name: 'Player ' + i, power: (13 - i) * 1e6, x: null, y: null })
  for (const [x, y] of [[48, 50], [49, 50], [48, 51], [49, 51], [50, 51], [47, 52], [48, 52], [49, 52]]) s.obstacles[key(x, y)] = 'terrain'
  for (const [x, y] of [[62, 66], [63, 66], [62, 67]]) s.obstacles[key(x, y)] = 'resmine'
  return s
}

function setupLang() {
  const sel = $('#lang')
  sel.innerHTML = Object.entries(LANGS).map(([code, l]) => `<option value="${code}">${l.name}</option>`).join('')
  sel.value = LANG
  sel.addEventListener('change', () => {
    LANG = sel.value
    localStorage.setItem('hive-lang', LANG)
    applyI18n()
    showViewNote()
    if (EDIT) renderSaves()
    renderLayers()
    if (S) { recompute(); renderPanel(); runSearch(false); render() }
  })
  applyI18n()
}

// Nézet módban kiírjuk, hogy itt nem lehet szerkeszteni. Ha a saját gépen nyitották meg
// szerver nélkül (pl. dupla klikk az index.html-re), azt is, hogyan indul a szerkesztő.
function showViewNote() {
  const note = $('#viewNote')
  const local = location.protocol === 'file:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  note.hidden = EDIT
  note.classList.toggle('local', local)
  note.innerHTML = local ? t('viewOnlyLocal') : esc(t('viewOnly'))
}

async function init() {
  setupLang()
  // Szerkesztő csak a saját gépen futó szerverrel van; a GitHub Pages-en meg sem próbáljuk.
  if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    try {
      const r = await fetch('api/ping', { cache: 'no-store' })
      EDIT = r.ok && (await r.json()).ok === true
    } catch { EDIT = false }
  }
  document.body.classList.toggle('edit', EDIT)
  showViewNote()

  let data = null
  try {
    const r = await fetch('data/map.json?t=' + Date.now(), { cache: 'no-store' })
    if (r.ok) data = normalize(await r.json())
  } catch { /* nincs még mentett térkép */ }
  S = data || demoState()

  syncSettingsInputs()
  setTool('move')
  recompute()
  renderPanel()
  fitView()
  if (EDIT) loadSaves()

  // ?p=Név a linkben: rögtön megkeresi a játékost
  const p = new URLSearchParams(location.search).get('p')
  if (p) { $('#search').value = p; runSearch(true) }
}
init()
