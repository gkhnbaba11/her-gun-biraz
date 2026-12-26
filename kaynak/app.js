import { ExercisePlayer } from './player'
import { DAYS, MOVES } from './moves.js'

const $ = (id) => document.getElementById(id)
const KEY = 'her-gun-biraz-1'
const REST = 30
// Zorluk basamakları: ana hareketlerin tur sayısı ve miktar çarpanı.
const LEVELS = [[1, 1], [1, 1.25], [2, 1], [2, 1.2], [2, 1.4], [2, 1.6], [3, 1.4], [3, 1.6], [3, 1.8]]

let state = { level: 0, good: 0, done: [], walks: [], voice: true, safe: false, cur: null }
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
  if (showing === id) return player?.play()
  showing = id
  try {
    if (!player) {
      player = new ExercisePlayer(canvas, { data: '.', accent: 0xc8203f })
      player.library.onProgress = (p) => { note.textContent = `Hareketler indiriliyor: %${Math.round(p * 100)}` }
      note.textContent = 'Hareketler indiriliyor…'
    }
    const { muscles } = await player.library.open()
    if (showing !== id) return
    if ((await player.load(id, 'female', muscles[id])) && showing === id) {
      player.controls.autoRotate = false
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
const minutes = (day) => Math.max(5, Math.round(steps(day).reduce((t, s) => { const m = MOVES[s.id]; return t + (timed(m) ? s.n : s.n * 4) * (each(m) ? 2 : 1) + (s.kind === 'Hareket' ? REST : 15) }, 0) / 60))
function nextDay() { const last = state.done.filter((d) => d.day < 3).pop(); return last ? (last.day + 1) % 3 : 0 }
let day = nextDay()

function home() {
  const now = Date.now(), week = monday(now)
  const list = state.done.filter((d) => d.day < 3 && d.at >= week), n = list.length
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
  $('days').innerHTML = DAYS.map((d, i) => `<button class="day" data-day="${i}" aria-pressed="${i === day}"><span>${d.name}</span><small>${minutes(i)} dk</small></button>`).join('')
  $('lvl').textContent = `Basamak ${state.level + 1} / ${LEVELS.length}: ana hareketler ${LEVELS[state.level][0]} tur. "Nasıl geldi?" cevabına göre kendiliğinden değişir.`
  $('easier').disabled = !state.level
  $('harder').disabled = state.level === LEVELS.length - 1
  for (const b of [$('easier'), $('harder')]) b.style.opacity = b.disabled ? 0.45 : 1
  const d = DAYS[day]
  show('s-home', d.main[0] ?? d.cool[0])
}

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
  if (!state.cur.did) { state.cur = null; save(); return home() }
  $('e-ask').hidden = false
  $('e-done').hidden = true
  $('end').hidden = false
  say('Eline sağlık!')
}
function felt(v) {
  const c = state.cur
  if (c.day < 3) {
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
on('f-close', () => { save(); close(); home() })
on('f-voice', () => { state.voice = !state.voice; save(); voiceButton(); if (state.voice) say('Ses açık'); else synth?.cancel() })
for (const b of document.querySelectorAll('[data-felt]')) b.addEventListener('click', () => felt(+b.dataset.felt))
on('e-share', () => navigator.share({ text: 'Bugünkü hareketlerimi yaptım!' }).catch(() => {}))
on('e-home', () => { $('end').hidden = true; home(); scrollTo(0, 0) })

synth?.getVoices()
if (state.cur && Date.now() - state.cur.at > 12 * 3600e3) state.cur = null
if (state.cur) day = state.cur.day
home()
if ('serviceWorker' in navigator && (location.hostname.endsWith('github.io') || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {})
