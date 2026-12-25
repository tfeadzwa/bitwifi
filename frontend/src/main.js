import {
  createIcons, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight,
  MapPin, MessageCircle, Phone,
  ChevronDown, Gauge, Globe, Headset, HouseWifi, Menu, RefreshCw,
  Ticket, Wifi, X, Clock3, Sun, Sunset, MoonStar
} from 'lucide'
import { playWelcome, prepareCelebration, setupChatbot } from './motion.js'

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')
const welcome = playWelcome(reduceMotion)
const celebrate = prepareCelebration(reduceMotion, welcome)
setupChatbot(reduceMotion)

// Public catalogue mirrors backend/database/migrations/001_initial.sql.
// Prices are USD cents. No calls to the development checkout service.
const plans = [
  { name: 'Hourly', icon: 'clock-3', options: [['30 minutes', 50], ['1 hour', 100], ['2 hours', 150]] },
  { name: 'Daily', icon: 'sun', options: [['1 day', 250], ['2 days', 350]] },
  { name: 'Weekly', icon: 'sunset', options: [['1 week', 500]] },
  { name: 'Monthly', icon: 'moon-star', options: [['1 month', 1000]] },
]

const price = cents => '$' + (cents / 100).toFixed(2)
const plan = document.querySelector('#plan')
const whatsapp = document.querySelector('#whatsapp').href
for (const { name, icon, options } of plans) {
  const card = document.createElement('article')
  card.dataset.reveal = ''
  const duration = options.length > 1
    ? `<label><select aria-label="${name} duration">
          ${options.map(([time], i) => `<option value="${i}">${time}</option>`).join('')}
        </select><i data-lucide="chevron-down"></i></label>`
    : `<span>${options[0][0]}</span>`
  card.innerHTML = `
    <h3><i data-lucide="${icon}"></i>${name}</h3>
    <strong aria-live="polite">${price(options[0][1])}</strong>
    ${duration}
    <button class="btn">View plan <i data-lucide="arrow-up-right"></i></button>`
  const select = card.querySelector('select')
  const selected = () => options[select?.value ?? 0]
  select?.addEventListener('change', () => {
    card.querySelector('strong').textContent = price(selected()[1])
  })
  card.querySelector('button').addEventListener('click', () => {
    const [time, cents] = selected()
    plan.querySelector('h2').textContent = time + ' · ' + price(cents)
    plan.querySelector('#terms').textContent = 'Unlimited data for ' +
      (time === '1 month' ? '30 days' : time) + ' at a BIT-WiFi hotspot. Price in USD.'
    const request = new URL(whatsapp)
    request.searchParams.set('text', `Hi Tafadzwa, can I get a BIT-WiFi voucher for ${time} (${price(cents)} USD)?`)
    plan.querySelector('#request-plan').href = request.href
    plan.showModal()
  })
  document.querySelector('#passes').append(card)
}

createIcons({
  icons: { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, MapPin, MessageCircle, Phone,
    ChevronDown, Gauge, Globe, Headset, HouseWifi, Menu, RefreshCw,
    Ticket, Wifi, X, Clock3, Sun, Sunset, MoonStar },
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
