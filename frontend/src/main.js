import {
  createIcons, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight,
  MapPin, Phone,
  Gauge, Globe, Headset, HouseWifi, Menu, RefreshCw, Ticket, Wifi, X,
  Timer, Clock3, Sun, SunMoon, CalendarDays, CalendarRange, Wallet
} from 'lucide'
import { playWelcome, prepareCelebration, setupChatbot } from './motion.js'

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')
const welcome = playWelcome(reduceMotion)
const celebrate = prepareCelebration(reduceMotion, welcome)
setupChatbot(reduceMotion)

// Local preview catalogue. The deployed site reads visible packages from D1.
const previewPlans = [
  { time: '30 minutes', cents: 25, icon: 'timer' },
  { time: '1 hour', cents: 35, icon: 'clock-3' },
  { time: '1 day', cents: 50, icon: 'sun' },
  { time: '2 days', cents: 100, icon: 'sun-moon' },
  { time: '1 week', cents: 300, icon: 'calendar-days' },
  { time: '2 weeks', cents: 500, icon: 'calendar-range' },
  { time: '3 weeks', cents: 700, icon: 'calendar-range' },
  { time: '1 month', cents: 1000, icon: 'calendar-range' },
]

async function catalog() {
  if (!['bitwifi.co.zw', 'www.bitwifi.co.zw'].includes(location.hostname)) return previewPlans
  try {
    const res = await fetch('https://bitwifi.co.zw/api/v1/packages', { signal: AbortSignal.timeout(6000) })
    if (!res.ok) throw Error()
    const data = await res.json()
    return data.packages.map(p => ({
      time: p.name, cents: p.priceCents, minutes: p.durationMinutes,
      icon: previewPlans.find(item => item.time === p.name)?.icon || 'timer'
    }))
  } catch {
    document.querySelector('#plans .section-heading p:last-child').textContent =
      'Prices are temporarily unavailable. Contact BIT-WiFi for a voucher.'
    return []
  }
}
const plans = await catalog()
const price = cents => '$' + (cents / 100).toFixed(2)
const plan = document.querySelector('#plan')
const whatsapp = document.querySelector('#whatsapp').href
const family = document.querySelector('#passes .family')
if (location.pathname === '/pilot/') {
  import('./pilot.js').then(({ startPilot }) => startPilot(plan, plans))
}
for (const { time, cents, icon } of plans) {
  const card = document.createElement('article')
  card.dataset.reveal = ''
  card.innerHTML = `
    <button class="pass" aria-haspopup="dialog">
      <span class="pass-name"><i data-lucide="${icon}"></i></span>
      <strong>${price(cents)}</strong>
      <i data-lucide="arrow-up-right"></i>
    </button>`
  card.querySelector('.pass-name').append(time)
  card.querySelector('button').addEventListener('click', () => {
    plan.querySelector('h2').textContent = time + ' · ' + price(cents)
    plan.querySelector('#terms').textContent = 'Unlimited data for ' +
      (time === '1 month' ? '30 days' : time) + ' at a BIT-WiFi hotspot. Price in USD.'
    const request = new URL(whatsapp)
    request.searchParams.set('text', `Hi Tafadzwa, can I get a BIT-WiFi voucher for ${time} (${price(cents)} USD)?`)
    plan.querySelector('#request-plan').href = request.href
    plan.showModal()
  })
  family.before(card)
}

createIcons({
  icons: { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, MapPin, Phone,
    Gauge, Globe, Headset, HouseWifi, Menu, RefreshCw, Ticket, Wifi, X,
    Timer, Clock3, Sun, SunMoon, CalendarDays, CalendarRange, Wallet },
  attrs: { 'aria-hidden': 'true' }
})

const header = document.querySelector('header')
const toggle = document.querySelector('#toggle')
const links = [...document.querySelectorAll('nav a')]
const sections = links.map(link => document.querySelector(link.hash))
function menu(open) {
  header.classList.toggle('open', open)
  toggle.setAttribute('aria-expanded', String(open))
}

toggle.addEventListener('click', () => {
  menu(!header.classList.contains('open'))
  if (header.classList.contains('open')) links[0].focus({ preventScroll: true })
})
document.addEventListener('click', event => {
  if (!toggle.contains(event.target)) menu(false)
})
document.addEventListener('focusin', event => {
  if (!header.contains(event.target)) menu(false)
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && header.classList.contains('open')) {
    menu(false)
    toggle.focus()
  }
})
for (const button of document.querySelectorAll('[data-help]')) {
  button.addEventListener('click', () => document.querySelector('#support').showModal())
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', event => {
    if (event.target.closest('.close')) dialog.close()
    if (event.target !== dialog) return
    const { left, right, top, bottom } = dialog.getBoundingClientRect()
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
      dialog.close()
    }
  })
}

// Check a small same-origin file, since a captive portal can return HTML with a 200.
const message = document.querySelector('.message')
const intro = message.querySelector('p').textContent
function connection(state, status, title, description) {
  message.dataset.state = state
  message.querySelector('strong').textContent = status
  message.querySelector('h1').firstChild.textContent = title
  message.querySelector('p').textContent = description
}

let probe
async function checkConnection() {
  probe?.abort()
  probe = undefined
  if (!navigator.onLine) {
    connection('offline', 'Offline', 'You’re offline', 'Reconnect to the BIT-WiFi hotspot, then try again.')
    return
  }
  const current = new AbortController()
  probe = current
  const timeout = setTimeout(() => current.abort(), 6500)
  try {
    const response = await fetch('/online.txt', { cache: 'no-store', signal: current.signal })
    if (!response.ok || (await response.text()).trim() !== 'bitwifi-online') throw new Error()
    if (probe === current) {
      connection('online', 'Connected', 'You’re online', intro)
      celebrate?.()
    }
  } catch {
    if (probe === current && navigator.onLine) {
      connection('offline', 'Connection unconfirmed', 'Welcome', 'We couldn’t reach BIT-WiFi. Check your network and try again.')
    }
  } finally {
    clearTimeout(timeout)
  }
}

document.querySelector('#retry').addEventListener('click', () => {
  connection('pending', 'Checking connection', 'Welcome', intro)
  checkConnection()
})
window.addEventListener('online', checkConnection)
window.addEventListener('offline', checkConnection)
window.addEventListener('pageshow', event => {
  if (event.persisted) checkConnection()
})
checkConnection()

const scenery = document.querySelector('#scenery')
const dots = [...document.querySelectorAll('.dots button')]
const imageError = document.querySelector('.image-error')
const scenes = ['orbit', 'stars', 'globe']
let index = 0
let pending
async function changeScene(target) {
  index = (target + scenes.length) % scenes.length
  const next = new Image()
  pending = next
  imageError.textContent = ''
  next.alt = ''
  next.src = '/images/' + scenes[index] + '.webp'
  try {
    await next.decode()
  } catch {
    if (pending === next) {
      index = dots.findIndex(dot => dot.hasAttribute('aria-current'))
      imageError.textContent = 'Couldn’t load image'
    }
    return
  }
  if (pending !== next) return
  if (reduceMotion.matches) {
    next.className = 'show'
    scenery.replaceChildren(next)
  } else {
    const previous = scenery.lastElementChild
    scenery.append(next)
    requestAnimationFrame(() => {
      if (scenery.lastElementChild !== next) return
      previous.classList.remove('show')
      next.classList.add('show')
    })
    setTimeout(() => previous.remove(), 950)
  }
  dots.forEach(dot => dot.removeAttribute('aria-current'))
  dots[index].setAttribute('aria-current', 'true')
}

dots.forEach((dot, i) => dot.addEventListener('click', () => changeScene(i)))
document.querySelectorAll('.gallery .circle').forEach((button, i) => {
  button.addEventListener('click', () => changeScene(index + (i ? 1 : -1)))
})

const sky = document.querySelector('.sky')
let active
function onScroll() {
  header.classList.toggle('scrolled', scrollY > 40)
  if (!reduceMotion.matches && scrollY <= sections[0].offsetHeight) {
    sky.style.translate = '0 ' + Math.max(0, scrollY * 0.14) + 'px'
  } else {
    sky.style.translate = ''
  }
  const bottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 2
  const current = bottom ? links.length - 1 : sections.findLastIndex(section => section.getBoundingClientRect().top < innerHeight * 0.33)
  if (current !== active) {
    links[active]?.removeAttribute('aria-current')
    links[current]?.setAttribute('aria-current', 'location')
    active = current
  }
}
window.addEventListener('scroll', onScroll, { passive: true })
window.addEventListener('resize', onScroll)
reduceMotion.addEventListener('change', onScroll)
onScroll()

if ('IntersectionObserver' in window && !reduceMotion.matches) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      entry.target.classList.add('visible')
      observer.unobserve(entry.target)
    }
  }, { threshold: 0.06 })
  document.querySelectorAll('[data-reveal]').forEach(element => observer.observe(element))
  document.body.classList.add('animate')
}
