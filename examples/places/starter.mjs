import { mountPlace } from './forma.mjs'

const app = mountPlace(document.querySelector('main'), {
  title: '湖畔手记', sky: 'grove', layout: 'loft',
  resident: '苏禾', style: 'reader',
  items: [
    { kind: 'book', name: '我的第一本书', pages: ['今天从一片树叶，读到了整座森林。'] },
    { kind: 'cup', name: '白釉杯', tone: 'milk' },
    { kind: 'lamp', name: '窗前灯', tone: 'ink' }
  ]
}, { storage: 'first-app', restore: true, planner: false })
await app.ready
