import { ExercisePlayer } from './player'
import { BAD, DAYS, MOVES, ORDER } from './moves.js'

const $ = (id) => document.getElementById(id)
const KEY = 'her-gun-biraz-1'
const REST = 30
// Zorluk basamakları: ana hareketlerin tur sayısı ve miktar çarpanı.
const LEVELS = [[1, 1], [1, 1.25], [2, 1], [2, 1.2], [2, 1.4], [2, 1.6], [3, 1.4], [3, 1.6], [3, 1.8]]

let state = { level: 0, good: 0, done: [], walks: [], body: [], voice: true, safe: false, cur: null }
try { state = { ...state, ...JSON.parse(localStorage.getItem(KEY)) } } catch { /* ilk açılış */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* kayıt kapalı */ } }

// ---------- 3D model
const canvas = document.createElement('canvas')
canvas.setAttribute('role', 'img')
const note = Object.assign(document.createElement('div'), { className: 'load' })
let player = null, showing = ''
async function show(stage, id) {
  $(stage).append(canvas, note)
  canvas.setAttribute('aria-label', MOVES[id].name + ' hareketinin gösterimi')
  if (showing === id && player) { player.compare(null); player.speed = 1; player.sway = true; return player.play() }
  showing = id
  try {
    if (!player) {
      player = new ExercisePlayer(canvas, { data: '.', accent: 0xcf4a58 })
      player.library.onProgress = (p) => { note.textContent = `Hareketler indiriliyor: %${Math.round(p * 100)}` }
      note.textContent = 'Hareketler indiriliyor…'
    }
    const { muscles } = await player.library.open()
    if (showing !== id) return
    if ((await player.load(id, 'female', muscles[id])) && showing === id) {
      player.speed = 1
      player.play()
      note.textContent = ''
    }
  } catch (e) {
    if (showing !== id) return
    console.error(e)
    showing = ''
    note.textContent = 'Görüntü yüklenemedi. İnterneti kontrol edip yeniden aç.'
  }
}

// ---------- Program
function monday(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return +d }
const each = (m) => m.u === 't' || m.u === 'q'
const timed = (m) => m.u === 's' || m.u === 'q'
const amount = (m, n) => (each(m) ? 'Her tarafa ' : '') + n + (timed(m) ? ' saniye' : ' tekrar')
function steps(day) {
  const d = DAYS[day], [rounds, more] = LEVELS[state.level]
  const list = (ids, kind, round, k = 1) => ids.map((id) => ({ id, kind, round, rounds, n: Math.round(MOVES[id].n * k) }))
  return [...list(d.warm, 'Isınma'), ...Array.from({ length: rounds }, (_, r) => list(d.main, 'Hareket', r + 1, more)).flat(), ...list(d.cool, 'Esneme')]
}
const minutes = (day) => Math.max(5, Math.round(steps(day).reduce((t, s) => { const m = MOVES[s.id]; return t + (timed(m) ? s.n : s.n * (m.sec ?? 4)) * (each(m) ? 2 : 1) + (s.kind === 'Hareket' ? REST : 15) }, 0) / 60))
const real = (d) => DAYS[d.day] && !DAYS[d.day].easy
function nextDay() { const last = state.done.filter(real).pop(); return last ? ORDER[(ORDER.indexOf(last.day) + 1) % ORDER.length] : ORDER[0] }
let day = nextDay()

function home() {
  const now = Date.now(), week = monday(now)
  const list = state.done.filter((d) => real(d) && d.at >= week), n = list.length
  const today = new Date(now).toDateString()
  const did = state.done.some((d) => new Date(d.at).toDateString() === today)
  $('d-name').textContent = DAYS[day].name
  $('d-sum').textContent = `${did ? 'Bugünkünü yaptın. ' : ''}${steps(day).length} adım, yaklaşık ${minutes(day)} dakika`
  $('start').textContent = state.cur ? 'Kaldığın yerden devam et' : did ? 'Bir daha yap' : 'Başla'
  $('dots').innerHTML = [0, 1, 2].map((i) => `<i class="${i < n ? 'on' : ''}">${i < n ? '✓' : ''}</i>`).join('')
  $('dots').setAttribute('aria-label', `Bu hafta 3 günün ${Math.min(3, n)} tanesi tamam`)
  $('week').textContent = n >= 3 ? 'Haftanın üç gününü tamamladın.' : n ? `${3 - n} gün daha. Araya bir gün dinlenme koy.` : 'Haftada üç gün yeterli. Araya bir gün dinlenme koy.'
  const walked = state.walks.filter((w) => w.at >= week).reduce((t, w) => t + w.min, 0)
  $('w-bar').style.width = Math.min(100, walked / 1.5) + '%'
  $('w-sum').textContent = `Bu hafta ${walked} dakika. Zamanla ulaşılacak hedef: 150 dakika.`
  $('w-undo').hidden = !walked
  $('days').innerHTML = [...ORDER, 3].map((i) => [DAYS[i], i]).map(([d, i]) => `<button class="day" data-day="${i}" aria-pressed="${i === day}"><span>${d.name}</span><small>${minutes(i)} dk</small></button>`).join('')
  $('lvl').textContent = `Basamak ${state.level + 1} / ${LEVELS.length}: ana hareketler ${LEVELS[state.level][0]} tur. "Nasıl geldi?" cevabına göre kendiliğinden değişir.`
  $('easier').disabled = !state.level
  $('harder').disabled = state.level === LEVELS.length - 1
  for (const b of [$('easier'), $('harder')]) b.style.opacity = b.disabled ? 0.45 : 1
  const d = DAYS[day]
  if (view === 'home') show('s-home', d.main[0] ?? d.cool[0])
}

// ---------- Sekmeler
let view = 'home'
function go2(v) {
  view = v
  for (const id of ['home', 'moves', 'body', 'log']) $('v-' + id).hidden = id !== v
  for (const b of $('nav').children) b.setAttribute('aria-pressed', b.dataset.v === v)
  if (v !== 'home') player?.pause()
  ;({ home, moves: renderMoves, body: renderBody, log: renderLog })[v]()
  scrollTo(0, 0)
}
const GROUPS = [['Mat üstünde', /yat|uzan|yerde|havlu rulosu/i], ['Ayakta ve sandalyede', /./]]
function renderMoves() {
  const left = new Set(Object.keys(MOVES))
  $('m-list').innerHTML = GROUPS.map(([title, test]) => {
    const ids = [...left].filter((id) => test.test(MOVES[id].cue))
    ids.forEach((id) => left.delete(id))
    return `<h2 style="margin-top:22px">${title}</h2>` + ids.map((id) => `<button class="day" data-m="${id}"><span>${MOVES[id].name}</span><small>İzle</small></button>`).join('')
  }).join('')
}
const num = (v) => new Intl.NumberFormat('tr', { maximumFractionDigits: 1 }).format(v)
const date = new Intl.DateTimeFormat('tr', { day: 'numeric', month: 'long', weekday: 'long' })
const short = new Intl.DateTimeFormat('tr', { day: 'numeric', month: 'short' })
const FIELDS = { kg: ['b-kg', 25, 300, 'Kilo', 'kg'], cm: ['b-cm', 100, 230, 'Boy', 'cm'], bel: ['b-bel', 40, 200, 'Bel', 'cm'] }
function renderBody() {
  const list = [...state.body].sort((a, b) => b.at - a.at), kgs = list.filter((w) => w.kg), cm = list.find((w) => w.cm)?.cm
  if (!$('b-cm').value && cm) $('b-cm').value = num(cm)
  const by = kgs.length > 1 ? kgs[0].kg - kgs[kgs.length - 1].kg : 0
  $('b-now').textContent = kgs.length ? `${num(kgs[0].kg)} kg${kgs.length > 1 ? `, başlangıca göre ${by > 0 ? '+' : by < 0 ? '−' : ''}${num(Math.abs(by))} kg` : ''}` : 'Henüz ölçü yok. İlkini aşağıya yaz.'
  chart(kgs.slice(0, 40).reverse())
  $('b-list').innerHTML = list.slice(0, 40).map((w) => `<div class="line"><span><b>${date.format(w.at)}</b><br>${Object.entries(FIELDS).filter(([k]) => w[k]).map(([k, f]) => `${f[3]} ${num(w[k])} ${f[4]}`).join(', ')}</span><button data-bdel="${+w.at}">Sil</button></div>`).join('')
}
function chart(list) {
  const box = $('b-chart')
  if (list.length < 2) return void (box.innerHTML = '')
  const W = Math.max(260, box.clientWidth), v = list.map((w) => w.kg), lo = Math.floor(Math.min(...v) - 0.5), hi = Math.ceil(Math.max(...v) + 0.5)
  const t0 = list[0].at, t1 = Math.max(t0 + 1, list[list.length - 1].at)
  const P = list.map((w) => [46 + ((w.at - t0) / (t1 - t0)) * (W - 60), 12 + ((hi - w.kg) / (hi - lo)) * 140].map((n) => n.toFixed(1)))
  box.innerHTML = `<svg viewBox="0 0 ${W} 186" role="img" aria-label="Kilo değişimi">${[[hi, 12], [lo, 152]].map(([k, y]) => `<path d="M46 ${y}H${W}" stroke="var(--line)"/><text x="0" y="${y + 6}">${num(k)}</text>`).join('')}<polyline points="${P.map((d) => d.join()).join(' ')}" fill="none" stroke="var(--red)" stroke-width="3"/>${P.map((d) => `<circle cx="${d[0]}" cy="${d[1]}" r="5" fill="var(--red)"/>`).join('')}<text x="46" y="180">${short.format(t0)}</text><text x="${W}" y="180" text-anchor="end">${short.format(t1)}</text></svg>`
}
const FELT = { '1': 'Kolaydı', '0': 'İyiydi', '-1': 'Zordu' }
function renderLog() {
  const all = [...state.done.map((d) => ({ at: d.at, a: DAYS[d.day]?.name ?? 'Hareket', b: FELT[d.felt] ?? '' })), ...state.walks.map((w) => ({ at: w.at, a: 'Yürüyüş', b: w.min + ' dakika' }))].sort((a, b) => b.at - a.at)
  $('h-sum').textContent = state.done.length ? `Toplam ${state.done.length} gün hareket ettin.` : 'İlk gününü bitirince burada görünecek.'
  $('h-list').innerHTML = all.slice(0, 80).map((w) => `<div class="line"><span><b>${w.a}</b><br>${date.format(w.at)}</span><span class="dim">${w.b}</span></div>`).join('')
}

// ---------- Hareketi yakından gör
let seen = '', bad = null, wrong = false
function info(id) {
  seen = id
  bad = null
  wrong = false
  $('info').hidden = false
  $('i-name').textContent = MOVES[id].name
  $('i-how').innerHTML = MOVES[id].cue.split(/(?<=\.) /).map((t) => `<li>${t}</li>`).join('')
  $('i-easy').hidden = !MOVES[id].easy
  $('i-easy').innerHTML = `<b>Zor gelirse:</b> ${MOVES[id].easy}`
  $('i-slow').setAttribute('aria-pressed', false)
  document.querySelector('#info .body').scrollTop = 0
  forms()
  show('s-info', id)
}
function forms() {
  const list = BAD[seen], off = bad !== null && wrong
  $('i-good').setAttribute('aria-pressed', !off)
  $('i-wrong').setAttribute('aria-pressed', off)
  $('i-now').innerHTML = off ? `<b style="color:var(--no)">Yanlış:</b> ${list[bad][2]}` : bad !== null ? `<b>Doğrusu:</b> ${list[bad][3]}` : 'Doğru yapılışını izliyorsun.'
  $('i-bad').innerHTML = list.map((m, i) => `<button class="bad" data-b="${i}" aria-pressed="${bad === i}"><span><b style="color:var(--no)">✗</b>${m[2]}</span><span><b>✓</b>${m[3]}</span></button>`).join('')
}
function compare() { const m = bad === null ? null : BAD[seen][bad]; player?.compare(m && { id: m[0], region: m[1] }, wrong); player?.play(); forms() }

// ---------- Ses
let ac = null, lock = null
function beep() {
  try {
    navigator.vibrate?.(200)
    const o = ac.createOscillator(), g = ac.createGain()
    o.frequency.value = 740
    g.gain.setValueAtTime(0.25, ac.currentTime)
    g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.4)
    o.connect(g).connect(ac.destination)
    o.start()
    o.stop(ac.currentTime + 0.45)
  } catch { /* ses yok */ }
}
const synth = globalThis.speechSynthesis
const turkish = () => synth?.getVoices().find((v) => /^tr/i.test(v.lang))
function say(text) {
  if (!synth) return
  synth.cancel()
  if (!state.voice) return
  const u = new SpeechSynthesisUtterance(text), voice = turkish()
  if (!voice && synth.getVoices().length) return // Türkçe ses yoksa yabancı aksanla okumasın
  u.lang = 'tr-TR'
  if (voice) u.voice = voice
  u.rate = 0.92
  synth.speak(u)
}
async function awake() { try { lock = await navigator.wakeLock?.request('screen') } catch { /* desteklenmiyor */ } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('flow').hidden) awake() })

// ---------- Adım adım akış
let timer = 0, end = 0, tick = null, mode = 'move'
const stop = () => { clearInterval(timer); timer = 0; tick = null }
function run(sec, label, done) {
  stop()
  end = Date.now() + sec * 1000
  tick = () => {
    const left = Math.ceil((end - Date.now()) / 1000)
    if (left > 0) return void ($('f-dose').textContent = `${label}${left}`)
    stop()
    beep()
    done()
  }
  timer = setInterval(tick, 200)
  tick()
}
function begin() {
  if (!state.cur) state.cur = { day, i: 0, list: steps(day), at: Date.now() }
  save()
  try { ac = ac || new (globalThis.AudioContext || globalThis.webkitAudioContext)(); ac.resume() } catch { /* ses yok */ }
  $('flow').hidden = false
  awake()
  step()
}
function step() {
  stop()
  mode = 'move'
  const { list, i } = state.cur, s = list[i], m = MOVES[s.id]
  $('f-prog').style.width = (i / list.length) * 100 + '%'
  $('f-pos').textContent = `${s.kind}${s.kind === 'Hareket' && s.rounds > 1 ? `, ${s.round}. tur` : ''} · ${i + 1} / ${list.length}`
  $('f-name').textContent = m.name
  $('f-dose').textContent = amount(m, s.n)
  $('f-cue').textContent = m.cue
  $('f-easy').hidden = !m.easy
  $('f-easy').innerHTML = `<b>Zor gelirse:</b> ${m.easy}`
  $('f-go').textContent = timed(m) ? 'Süreyi başlat' : 'Yaptım'
  $('f-skip').textContent = 'Bunu geç'
  $('f-back').style.visibility = i ? 'visible' : 'hidden'
  voiceButton()
  document.querySelector('#flow .body').scrollTop = 0
  show('s-flow', s.id)
  say(`${m.name}. ${amount(m, s.n)}. ${m.cue}`)
}
function go() {
  const { list, i } = state.cur, s = list[i], m = MOVES[s.id]
  if (mode === 'rest') return advance()
  if (!timed(m)) return rest()
  if (mode === 'time') { stop(); return rest() }
  mode = 'time'
  $('f-go').textContent = 'Bitti'
  synth?.cancel()
  if (m.u === 's') return run(s.n, '', rest)
  run(s.n, '1. taraf: ', () => { say('Taraf değiştir'); run(5, 'Taraf değiştir: ', () => run(s.n, '2. taraf: ', rest)) })
}
function rest() {
  const { list, i } = state.cur, next = list[i + 1]
  state.cur.did = (state.cur.did || 0) + 1
  if (!next) return finish()
  if (list[i].kind !== 'Hareket' || next.kind !== 'Hareket') return advance()
  mode = 'rest'
  $('f-pos').textContent = 'Dinlen, nefes al'
  $('f-name').textContent = 'Sırada: ' + MOVES[next.id].name
  $('f-cue').textContent = ''
  $('f-easy').hidden = true
  $('f-go').textContent = 'Hazırım'
  $('f-skip').textContent = '+15 saniye'
  show('s-flow', next.id)
  say('Dinlen. Sırada ' + MOVES[next.id].name)
  run(REST, '', advance)
}
function advance(by = 1) {
  const c = state.cur
  if (c.i + by >= c.list.length) return finish()
  c.i = Math.max(0, c.i + by)
  save()
  step()
}
function close() { stop(); synth?.cancel(); $('flow').hidden = true; lock?.release?.().catch(() => {}); lock = null }
function finish() {
  close()
  player?.pause()
  if (!state.cur.did) { state.cur = null; save(); return go2('home') }
  $('e-ask').hidden = false
  $('e-done').hidden = true
  $('end').hidden = false
  say('Eline sağlık!')
}
function felt(v) {
  const c = state.cur
  if (real(c)) {
    // "İyiydi" iki kez üst üste gelince bir basamak çıkar.
    state.good = v === 0 ? state.good + 1 : 0
    const by = v || (state.good >= 2 ? 1 : 0)
    if (by) state.good = 0
    const was = state.level
    state.level = Math.min(LEVELS.length - 1, Math.max(0, state.level + by))
    $('e-text').textContent = state.level > was ? 'Bir dahaki sefer azıcık artıracağız.' : state.level < was ? 'Bir dahaki sefer biraz hafifleteceğiz.' : v < 0 ? 'En hafif basamaktasın. İstediğin hareketi geçebilir, yarısını yapabilirsin.' : 'Bir dahaki sefer aynı devam ediyoruz.'
  } else $('e-text').textContent = 'Esneme günü de sayılır.'
  state.done.push({ day: c.day, at: Date.now(), felt: v })
  state.cur = null
  save()
  day = nextDay()
  $('e-ask').hidden = true
  $('e-done').hidden = false
  $('e-share').hidden = !navigator.share
}
const voiceButton = () => { $('f-voice').textContent = state.voice ? 'Ses açık' : 'Ses kapalı'; $('f-voice').setAttribute('aria-pressed', state.voice) }

// ---------- Dokunuşlar
const on = (id, fn) => $(id).addEventListener('click', fn)
on('start', () => { if (state.safe) begin(); else { $('safe').hidden = false; $('safe').dataset.then = 'begin' } })
on('read', () => { $('safe').hidden = false; $('safe').dataset.then = '' })
on('safe-ok', () => { state.safe = true; save(); $('safe').hidden = true; if ($('safe').dataset.then) begin() })
on('days', (e) => { const b = e.target.closest('[data-day]'); if (!b) return; day = +b.dataset.day; state.cur = null; save(); home(); scrollTo(0, 0) })
for (const b of document.querySelectorAll('[data-walk]')) b.addEventListener('click', () => { state.walks.push({ at: Date.now(), min: +b.dataset.walk }); save(); home() })
on('w-undo', () => { state.walks.pop(); save(); home() })
const level = (by) => { state.level = Math.min(LEVELS.length - 1, Math.max(0, state.level + by)); state.good = 0; state.cur = null; save(); home() }
on('easier', () => level(-1))
on('harder', () => level(1))
on('f-go', go)
on('f-back', () => { if (mode === 'rest') step(); else advance(-1) })
on('f-skip', () => { if (mode !== 'rest') return advance(); end += 15000; tick?.() })
on('f-close', () => { save(); close(); go2('home') })
on('f-voice', () => { state.voice = !state.voice; save(); voiceButton(); if (state.voice) say('Ses açık'); else synth?.cancel() })
for (const b of document.querySelectorAll('[data-felt]')) b.addEventListener('click', () => felt(+b.dataset.felt))
on('e-share', () => navigator.share({ text: 'Bugünkü hareketlerimi yaptım!' }).catch(() => {}))
on('e-home', () => { $('end').hidden = true; go2('home') })
on('nav', (e) => { const b = e.target.closest('[data-v]'); if (b) go2(b.dataset.v) })
on('m-list', (e) => { const b = e.target.closest('[data-m]'); if (b) info(b.dataset.m) })
on('f-info', () => { synth?.cancel(); info(state.cur.list[state.cur.i + (mode === 'rest' ? 1 : 0)].id) })
on('i-close', () => {
  $('info').hidden = true
  if (!$('flow').hidden) show('s-flow', seen)
  else player?.pause()
})
on('i-good', () => { wrong = false; compare() })
on('i-wrong', () => { bad ??= 0; wrong = true; compare() })
on('i-bad', (e) => { const b = e.target.closest('[data-b]'); if (!b) return; bad = +b.dataset.b; wrong = true; compare(); document.querySelector('#info .body').scrollTop = 0 })
on('i-slow', () => { if (!player) return; const slow = player.speed === 1; player.speed = slow ? 0.45 : 1; $('i-slow').setAttribute('aria-pressed', slow) })
on('i-turn', () => player?.turn(90))
$('b-form').addEventListener('submit', (e) => {
  e.preventDefault()
  const w = { at: Date.now() }
  for (const [k, [id, lo, hi, name]] of Object.entries(FIELDS)) {
    const t = $(id).value.trim()
    if (!t) continue
    const v = Number(t.replace(',', '.'))
    if (!(v >= lo && v <= hi)) { $('b-err').textContent = `${name} ${lo} ile ${hi} arasında bir sayı olmalı.`; return $(id).focus() }
    w[k] = v
  }
  if (!w.kg && !w.bel && !w.cm) return void ($('b-err').textContent = 'En az bir ölçü yaz.')
  $('b-err').textContent = ''
  // Aynı günün ölçüsü yenilenir.
  const same = state.body.findIndex((b) => new Date(b.at).toDateString() === new Date(w.at).toDateString())
  if (same >= 0) state.body[same] = { ...state.body[same], ...w }
  else state.body.push(w)
  save()
  $('b-kg').value = $('b-bel').value = ''
  document.activeElement?.blur()
  renderBody()
})
let undo = null
on('b-list', (e) => { const b = e.target.closest('[data-bdel]'); if (!b) return; undo = state.body.find((w) => w.at === +b.dataset.bdel); state.body = state.body.filter((w) => w !== undo); save(); renderBody(); $('b-undo').hidden = false })
on('b-undo', () => { if (undo) state.body.push(undo); undo = null; save(); renderBody(); $('b-undo').hidden = true })

synth?.getVoices()
if (state.cur && Date.now() - state.cur.at > 12 * 3600e3) state.cur = null
if (state.cur) day = state.cur.day
home()
if ('serviceWorker' in navigator && (location.hostname.endsWith('github.io') || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {})
  // Yeni sürüm inince, hareket sırasında değilse sayfa bir kez tazelenir.
  const had = navigator.serviceWorker.controller
  let once = false
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !once && $('flow').hidden && $('end').hidden && view === 'home') { once = true; location.reload() } })
}
