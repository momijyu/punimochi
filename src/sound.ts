// A soft downward squeeze and a springy upward pop. Route each new sound
// separately so a sound already playing when recording starts stays out.
function tone(ctx: AudioContext, output: AudioNode | undefined, start: number,
  pitches: number[], duration: number, level: number) {
  const voice = ctx.createOscillator()
  const volume = ctx.createGain()
  voice.setPeriodicWave(ctx.createPeriodicWave(new Float32Array(4), Float32Array.of(0, 1, .21, .055)))
  voice.frequency.setValueAtTime(pitches[0], start)
  for (let i = 1; i < pitches.length; i++) {
    voice.frequency.exponentialRampToValueAtTime(pitches[i], start + duration * i / (pitches.length - 1))
  }
  const gain = volume.gain
  gain.setValueAtTime(0, start)
  gain.linearRampToValueAtTime(level, start + .006)
  gain.exponentialRampToValueAtTime(level * .7, start + duration * .28)
  gain.exponentialRampToValueAtTime(.0001, start + duration)
  voice.connect(volume)
  volume.connect(ctx.destination)
  if (output) volume.connect(output)
  voice.onended = () => volume.disconnect()
  voice.start(start)
  voice.stop(start + duration)
}

export function soundSettings(toggle: HTMLInputElement, notify: (message: string) => void) {
  const key = 'punimochi.sound'
  try { toggle.checked = localStorage.getItem(key) === 'on' } catch { /* Session only. */ }
  let audio: AudioContext | undefined
  let lastPress = -Infinity, lastBounce = -Infinity

  function quiet() {
    void audio?.close().catch(() => {})
    audio = undefined
    lastPress = lastBounce = -Infinity
  }

  function turnOff() {
    quiet()
    toggle.checked = false
    try { localStorage.removeItem(key) } catch { /* Session only. */ }
  }

  function unavailable() {
    turnOff()
    notify('この環境では効果音を再生できません。')
  }

  // Only create or resume audio inside user gestures, including after reload.
  function context() {
    if (!toggle.checked || document.hidden) return
    try {
      const ctx = audio ??= new AudioContext()
      if (ctx.state !== 'running') {
        void ctx.resume().catch(() => { if (audio === ctx) unavailable() })
      }
      return ctx
    } catch { unavailable() }
  }

  function press(output?: AudioNode) {
    const ctx = context()
    if (!ctx || ctx.currentTime - lastPress < .045) return
    lastPress = ctx.currentTime
    tone(ctx, output, lastPress, [490, 205, 176, 265, 200, 162], .115, .18)
  }

  function bounce(distance: number, wobble: number, output?: AudioNode) {
    const ctx = context()
    if (!ctx) return
    // Separate the two syllables of a short tap. Merge near-simultaneous fingers.
    const start = Math.max(ctx.currentTime, lastPress + .052)
    if (start - lastBounce < .055) return
    lastBounce = start
    const pull = Math.min(1, distance / .28)
    const peak = 430 + 185 * pull
    const duration = .14 + .07 * pull + .0008 * wobble
    tone(ctx, output, start, [205, peak, peak * .75, peak * .9, peak * .71, 254], duration, .14 + .04 * pull)
  }

  toggle.onchange = () => {
    if (!toggle.checked) return turnOff()
    try { localStorage.setItem(key, 'on') } catch { /* Session only. */ }
    press()
    bounce(.08, 50)
  }
  return { context, press, bounce, quiet, restore: turnOff }
}
