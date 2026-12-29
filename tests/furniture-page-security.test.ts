import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { readFurniture } from '../src/spatial/furniture-page'

const base = 'https://www.ikea.cn/cn/zh/cat/sofas/'

test('JSON-LD keeps product identity, units, raw script text and the list count', () => {
  const product = {
    '@type': ['Thing', 'https://schema.org/Product'],
    name: 'Birch 3-seat sofa',
    sku: 'A / 3',
    description: 'Cotton &amp; <b>linen</b>',
    url: '/products/birch?sku=red&utm_source=ad&id=7#top',
    image: [{ contentUrl: '//images.ikea.cn/cover.jpg?width=640#preview' }],
    width: { value: 2100, unitCode: 'MMT' },
    depth: '92 cm',
    color: { name: 'red' },
    material: ['oak', { name: 'cotton' }],
    additionalProperty: [{ propertyID: '高度', value: 80, unitText: '厘米' }],
    offers: [{ price: '1,299.05', priceCurrency: 'cny' }],
  }
  const data = {
    '@graph': [
      {
        '@type': 'ItemList',
        numberOfItems: '17',
        itemListElement: [{ '@type': 'ListItem', item: product }],
      },
      { ...product, name: 'Sofa cover', url: '/p/cover' },
      { ...product, url: 'https://127.0.0.1/p/local' },
    ],
  }
  const html = `<html><body><h1>Seating &amp; more</h1> 99 件商品
    <script type="application/ld+json">{bad</script>
    <script type="application/ld+json">${JSON.stringify(data)}</script>
    <a href="/products/birch?id=7&amp;sku=red">Birch</a></body></html>`
  const href = 'https://www.ikea.cn/products/birch?id=7&sku=red'
  assert.deepEqual(readFurniture(html, base), {
    title: 'Seating & more',
    total: 17,
    items: [
      {
        id: href + '#sku=A%20%2F%203',
        href,
        name: 'Birch 3-seat sofa',
        sku: 'A / 3',
        description: 'Cotton &amp; linen',
        image: 'https://images.ikea.cn/cover.jpg?width=640',
        price: 1299.05,
        currency: 'CNY',
        width: 2.1,
        depth: 0.92,
        height: 0.8,
        color: 'red',
        material: 'oak, cotton',
        seats: 3,
      },
    ],
    links: [href],
  })
})

test('IKEA cards and product links retain document order, filtering and the body count', () => {
  const html = `<!doctype html><html><head><title>沙发 &amp; 沙发床</title></head>
    <body><h1>家具</h1> 28 件商品
    <template><a href="/p/placeholder">Placeholder</a></template>
    <a class="i-product-card-main" href="/cn/zh/p/luna/?utm=test&amp;id=3#details">
      <span class="i-product-card-main__name">LUNA</span>
      <span class="i-product-card-main__spec">双层 <b>三人沙发</b></span>
      <span class="i-price__sr-text">¥12</span>
      <div class="i-product-price--main"><span class="i-price__sr-text">￥2,199.50</span></div>
    </a>
    <a href="/cn/zh/p/luna/?id=3">same</a><a href="/p/birch/">其他</a>
    <a href="/p/cover/">沙发套</a><a href="/catalog/">all</a>
    <a href="http://shop.ikea.cn/p/http">http</a><a href="https://shop.local/p/local">local</a>
    <a href="https://user@shop.ikea.cn/p/user">user</a><a href="https://[::1]/p/ip">ip</a>
    <a href="javascript:void(0)">script</a></body></html>`
  const href = 'https://www.ikea.cn/cn/zh/p/luna/?id=3'
  assert.deepEqual(readFurniture(html, base), {
    title: '沙发 & 沙发床',
    items: [
      {
        id: href,
        href,
        name: 'LUNA 双层 三人沙发',
        description: '',
        price: 2199.5,
        currency: 'CNY',
        seats: 3,
      },
    ],
    links: [href, 'https://www.ikea.cn/p/birch/'],
    total: 28,
  })
})

test('IKEA detail reads only dimension rows and direct material children, including reversible corners', () => {
  const href = 'https://www.ikea.cn/cn/zh/p/luna/'
  const html = `<html><head><title>系列 - IKEA</title>
    <meta property="og:title" content="LUNA 四人转角沙发，灰色 - IKEA">
    <meta name="description" content="备用描述">
    <meta property="og:description" content="可拆洗 &amp; 可替换">
    <meta property="og:image" content="/images/luna.png?w=200&amp;h=100#grey"></head>
    <body><span class="i-product-identifier__value"> 123.45 </span>
    <div class="i-product-price--main"><b class="i-price__sr-text">人民币 3,999</b></div>
    <div class="environment-section__material">忽略 <span>框架</span> <span>实木</span></div>
    <div class="environment-section__material"><b>面料</b><!-- label --><span>棉</span></div>
    <div>贵妃椅<span>左右侧</span></div><p>贵妃椅可安装在左侧或右侧</p>
    <section><div class="section-subtitle">包装</div>
      <div class="section__detail-item"><b>高度</b><span>22 cm</span></div></section>
    <section><h2 class="section-subtitle"> 商品尺寸 </h2>
      <div class="section__detail-item"> <b>左侧宽度</b> <!-- gap --> <span>160 厘米</span></div>
      <div class="section__detail-item"><b>右侧宽度</b><span>2.6 m</span></div>
      <div class="section__detail-item"><b>含靠垫高度</b><span>850 mm</span></div>
      <div class="section__detail-item"><b>重量</b><span>85 kg</span></div>
    </section></body></html>`
  assert.deepEqual(readFurniture(html, href + '?tracking=abc#sizes'), {
    title: '系列 - IKEA',
    items: [
      {
        id: href,
        href,
        name: 'LUNA 四人转角沙发，灰色',
        sku: '123.45',
        description: '可拆洗 & 可替换 贵妃椅可安装在左侧或右侧',
        image: 'https://www.ikea.cn/images/luna.png?w=200&h=100',
        price: 3999,
        currency: 'CNY',
        seats: 4,
        color: '灰色',
        material: '框架 实木；面料 棉',
        width: 2.6,
        depth: 1.6,
        height: 0.85,
        cornerSides: { leftWidth: 1.6, rightWidth: 2.6 },
        measurements: { 左侧宽度: 1.6, 右侧宽度: 2.6, 含靠垫高度: 0.85 },
      },
    ],
    links: [href],
  })
})

test('IKEA item counts come from the page body, never an unrelated fragment', () => {
  assert.equal(readFurniture('<html><body> 42 件商品</body></html>', base).total, 42)
  assert.equal(readFurniture('<body> 42 件商品</body>', base).total, undefined)
  assert.equal(
    readFurniture('<html><title>sale</title><body> 42 件商品</body></html>', base).total,
    undefined,
  )
})

test('only the IKEA body-count fallback requires a document element', () => {
  for (const html of ['', 'plain text', '<!-- comment -->']) {
    assert.throws(() => readFurniture(html, base), TypeError)
    assert.deepEqual(readFurniture(html, 'https://catalog.example.org/sofas'), {
      title: '',
      items: [],
      links: [],
    })
  }
})

// A synchronous parser can block the test runner's own timeout. Give it a
// separate process and enforce a wall-clock limit from the parent.
function boundedRead(html: string): ReturnType<typeof readFurniture> {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '--eval',
      `import { readFileSync } from 'node:fs'
     import { readFurniture } from './src/spatial/furniture-page.ts'
     process.stdout.write(JSON.stringify(readFurniture(readFileSync(0, 'utf8'), process.argv[1])))`,
      base,
    ],
    { input: html, encoding: 'utf8', timeout: 10_000 },
  )
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr || result.signal || 'parser exited')
  return JSON.parse(result.stdout)
}

test('deep nesting still yields text, a product link and a count without overflowing the stack', () => {
  const depth = 15_000
  const html = `<html><body> 7 件商品 <h1>${'<span>'.repeat(depth)}Deep sofa${'</span>'.repeat(depth)}</h1>
    ${'<div>'.repeat(depth)}<a href="/p/deep/">Deep sofa</a>${'</div>'.repeat(depth)}</body></html>`
  assert.deepEqual(boundedRead(html), {
    title: 'Deep sofa',
    items: [],
    links: ['https://www.ikea.cn/p/deep/'],
    total: 7,
  })
})

test('wide pages retain the last heading and cap links in source order', () => {
  const anchors = Array.from({ length: 40_000 }, (_, i) => `<a href="/p/${i}">sofa</a>`).join('')
  const result = boundedRead(`<html><body>${anchors}<h1>Last heading</h1></body></html>`)
  assert.equal(result.title, 'Last heading')
  assert.deepEqual(
    result.links,
    Array.from({ length: 200 }, (_, i) => `https://www.ikea.cn/p/${i}`),
  )
  assert.deepEqual(result.items, [])
})

test('oversize documents and non-public bases are rejected before extraction', () => {
  const empty = { title: '', items: [], links: [] }
  assert.deepEqual(readFurniture('<title>too long</title>' + ' '.repeat(4_000_000), base), empty)
  assert.deepEqual(readFurniture('<h1>ignored</h1>', 'https://localhost/p/sofa'), empty)
})
