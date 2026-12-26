function isChristmasSeason() {
  const [day, month] = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Harare', day: '2-digit', month: '2-digit',
  }).format(new Date()).split('/').map(Number)
  return (month === 12 && day >= 24) || month === 1
}

async function loadAsset(name) {
  const response = await fetch('/animations/' + name + '.json')
  if (!response.ok) throw new Error('Animation unavailable')
  return response.json()
}

// Use the expression-free SVG player. All animation data stays on this origin.
async function player() {
  return (await import('lottie-web/build/player/lottie_light.js')).default
}

export function playSmsConfirmation(badge) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  if (motion.matches) return
  const container = document.createElement('div')
  container.className = 'sms-animation'
  badge.append(container)
  let animation
  function stop() {
    motion.removeEventListener('change', stop)
    animation?.destroy()
    animation = null
    container.remove()
    badge.classList.remove('playing')
  }
  motion.addEventListener('change', stop)
  Promise.all([player(), loadAsset('email-sent')]).then(([lottie, animationData]) => {
    if (!container.isConnected) return
    animation = lottie.loadAnimation({
      container, animationData, renderer: 'svg', autoplay: false, loop: false,
    })
    animation.addEventListener('data_failed', stop)
    animation.setSpeed(1.6)
    badge.classList.add('playing')
    animation.play()
  }).catch(() => {
    if (container.isConnected) stop()
  })
  return stop
}

export function playWelcome(motion) {
  const splash = document.querySelector('.splash')
  if (motion.matches || scrollY > 0 || (location.hash && location.hash !== '#home')) {
    splash.remove()
    return Promise.resolve(false)
  }

  return new Promise(resolve => {
    const listeners = new AbortController()
    const { signal } = listeners
    let wave
    function finish(completed) {
      if (signal.aborted) return
      listeners.abort()
      clearTimeout(deadline)
      wave?.destroy()
      splash.remove()
      resolve(completed)
    }

    // Let visitors through even if a slow network or renderer stalls the decoration.
    const deadline = setTimeout(() => finish(true), 4500)
    for (const event of ['pointerdown', 'keydown', 'scroll', 'pagehide']) {
      window.addEventListener(event, () => finish(false), { passive: true, signal })
    }
    motion.addEventListener('change', () => finish(false), { signal })
    splash.addEventListener('animationend', event => {
      if (event.target === splash) finish(true)
    }, { signal })

    Promise.all([player(), loadAsset('wave')]).then(([lottie, animationData]) => {
      if (signal.aborted) return
      wave = lottie.loadAnimation({
        container: splash.querySelector('.splash-wave'),
        animationData, renderer: 'svg', autoplay: false, loop: true,
      })
      // Play a full turn before fading and keep the rings moving during the fade.
      wave.addEventListener('loopComplete', () => splash.classList.add('leaving'))
      wave.setSpeed(2)
      wave.play()
    }).catch(() => finish(true))
  })
}

export function prepareCelebration(motion, welcome) {
  // Keep old hotspot redirects clean without requiring a login to celebrate.
  const url = new URL(location.href)
  if (url.searchParams.get('login') === 'success') {
    url.searchParams.delete('login')
    history.replaceState(history.state, '', url)
  }
  if (!isChristmasSeason() || motion.matches || scrollY || (location.hash && location.hash !== '#home')) return

  // Hold the hero under the pointer if a visitor presses a link mid-transition.
  const hero = document.querySelector('.hero-inner')
  hero.querySelector('.actions').addEventListener('pointerdown', () => {
    const slide = hero.getAnimations().find(animation => animation.transitionProperty === 'grid-template-rows')
    if (!slide) return
    slide.pause()
    const press = new AbortController()
    const release = () => {
      press.abort()
      if (slide.playState === 'paused') slide.play()
    }
    for (const event of ['pointerup', 'pointercancel', 'blur']) {
      window.addEventListener(event, release, { signal: press.signal })
    }
  })

  // Cancelling the welcome by scrolling or tapping also skips the celebration.
  let started = false
  return async () => {
    if (started || motion.matches) return
    started = true
    const stage = document.createElement('div')
    stage.className = 'celebration'
    stage.setAttribute('aria-hidden', 'true')
    const animations = []
    const listeners = new AbortController()
    const finish = () => {
      listeners.abort()
      animations.forEach(animation => animation.destroy())
      stage.remove()
    }
    const { signal } = listeners
    // Let taps land before removing the stage moves the mobile links.
    for (const event of ['click', 'keydown', 'scroll', 'offline', 'pagehide']) {
      window.addEventListener(event, finish, { passive: true, signal })
    }
    motion.addEventListener('change', finish, { signal })
    const deadline = setTimeout(finish, 10000)
    signal.addEventListener('abort', () => clearTimeout(deadline))
    try {
      const [lottie, confetti, rocket, ready] = await Promise.all([
        player(), loadAsset('confetti'), loadAsset('rocket'), welcome,
      ])
      if (!ready || signal.aborted || document.hidden || scrollY > 0) return finish()
      document.querySelector('#home').append(stage)
      for (const [name, animationData] of Object.entries({ confetti, rocket })) {
        const container = document.createElement('div')
        container.className = name
        stage.append(container)
        animations.push(lottie.loadAnimation({
          container, animationData, renderer: 'svg', loop: false,
          rendererSettings: { preserveAspectRatio: name === 'confetti' ? 'xMidYMid slice' : 'xMidYMid meet' }
        }))
      }
      animations[0].addEventListener('complete', finish)
    } catch {
      // An unavailable decoration must never interrupt the connection check.
      finish()
    }
  }
}

export function setupChatbot(motion) {
  const container = document.querySelector('.chatbot')
  if (!('IntersectionObserver' in window)) return
  let animation
  let loading = false
  let visible = false
  const update = () => {
    if (!animation) return
    if (motion.matches) animation.goToAndStop(42, true)
    else if (visible) animation.play()
    else animation.pause()
  }
  const observer = new IntersectionObserver(async ([entry]) => {
    visible = entry.isIntersecting
    if (visible && !loading) {
      loading = true
      try {
        const [lottie, animationData] = await Promise.all([player(), loadAsset('chatbot')])
        animation = lottie.loadAnimation({
          container, animationData, renderer: 'svg', autoplay: false, loop: true,
        })
        motion.addEventListener('change', update)
      } catch {
        observer.disconnect()
        container.hidden = true
      }
    }
    update()
  })
  observer.observe(container)
}
