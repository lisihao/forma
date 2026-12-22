import '@fontsource-variable/geist'
import { mountPlace } from './index'
import { atelier } from '../../examples/places/atelier'
import { library } from '../../examples/places/library'
import { gallery } from '../../examples/places/gallery'
import { habit } from '../../examples/places/habit'

// The document can see the focus of a shadow host, but not the focused
// control. Mark the host for keyboard navigation while keeping internal rings.
const page = document.querySelector<HTMLElement>('#places')!
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Tab') page.dataset.navigation = 'keyboard'
  },
  true,
)
document.addEventListener(
  'pointerdown',
  () => {
    delete page.dataset.navigation
  },
  true,
)
const catalog = { atelier, library, habit, gallery }
const key = new URL(location.href).searchParams.get('place')
const specified = key && Object.hasOwn(catalog, key) ? catalog[key as keyof typeof catalog] : undefined
const start = specified ?? atelier
const app = mountPlace(document.querySelector<HTMLElement>('#places')!, start, {
  worlds: Object.values(catalog).filter((s) => s !== start),
  storage: 'demo',
  restore: !specified,
})
Object.assign(window, { places: app })
app.ready.catch((e) => console.error(e))
