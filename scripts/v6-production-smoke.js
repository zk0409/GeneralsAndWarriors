async (page) => {
  const report = {
    startedAt: new Date().toISOString(),
    url: page.url(),
    browser: page.context().browser()?.version(),
    viewport: { width: 844, height: 390, dpr: 2 },
    resources: [],
    errors: { console: [], page: [], http: [], requests: [] },
    checks: {},
  }
  page.on('console', message => {
    if (message.type() === 'error') report.errors.console.push(message.text())
  })
  page.on('pageerror', error => report.errors.page.push(error.stack ?? error.message))
  page.on('response', response => {
    if (response.status() >= 400) report.errors.http.push({ url: response.url(), status: response.status() })
  })
  page.on('requestfailed', request => report.errors.requests.push({
    url: request.url(), failure: request.failure()?.errorText,
  }))
  page.setDefaultTimeout(30000)
  const capture = filename => page.screenshot({ path: `output/playwright/${filename}`, scale: 'device' })

  try {
    await page.setViewportSize({ width: 844, height: 390 })
    await page.goto(report.url, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => devicePixelRatio === 2 && innerWidth === 844 && innerHeight === 390)
    await page.getByRole('button', { name: /^快速演武/ }).waitFor()
    await page.evaluate(() => document.fonts.ready)
    report.checks.viewport = true
    report.checks.menuArt = await page.locator('.menu-keyart').evaluate(image =>
      image.complete && image.naturalWidth >= 512 && image.naturalHeight >= 512)
    await capture('v6-production-menu.png')

    report.resources = await page.evaluate(async () => {
      const modelManifest = await (await fetch('/models/manifest.json')).json()
      const portraits = await (await fetch('/art/portraits/manifest.json')).json()
      const audio = await (await fetch('/audio/tracks.json')).json()
      const entries = [
        ...modelManifest.packs.map(pack => [`/models/${pack.file}`, 'glb']),
        ...modelManifest.actors.flatMap(actor => [
          [`/models/${actor.file}`, 'glb'], [`/models/${actor.lodFile}`, 'glb'],
        ]),
        ...portraits.portraits.map(portrait => [portrait.src, 'image']),
        ['/art/keyart/menu-keyart.png', 'image'],
        ['/textures/sky/T_Cumulus_Atlas.png', 'image'],
        ...Object.values(audio.files).map(path => [path, 'audio']),
        ...Object.values(audio.effects).map(path => [path, 'audio']),
        ...['Ground', 'StoneWall', 'Water', 'Wood']
          .map(name => [`/textures/handpainted/T_${name}_BaseColor.png`, 'image']),
        ...['sword', 'shield', 'horse', 'bow', 'coin', 'banner', 'map', 'crystal']
          .map(name => [`/art/icons/${name}.svg`, 'image']),
      ]
      const result = []
      for (const [path, kind] of entries) {
        const response = await fetch(path)
        const buffer = await response.arrayBuffer()
        const type = response.headers.get('content-type') ?? ''
        const magic = String.fromCharCode(...new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength)))
        result.push({
          path, kind, status: response.status, bytes: buffer.byteLength, type,
          valid: response.status === 200 && buffer.byteLength > 0
            && (kind === 'glb' ? magic === 'glTF' : type.startsWith(`${kind}/`)),
        })
      }
      return result
    })
    report.checks.resources = report.resources.length > 0 && report.resources.every(resource => resource.valid)

    await page.getByRole('button', { name: /^快速演武/ }).click()
    const battleCanvas = page.locator('canvas[data-engine="three.js r183"]')
    await battleCanvas.waitFor({ state: 'visible' })
    await page.locator('.hero-status').waitFor({ state: 'visible' })
    await page.waitForTimeout(1500)
    report.canvas = await battleCanvas.evaluate(canvas => {
      const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
      if (!gl) return { width: canvas.width, height: canvas.height, webgl: false }
      const pixels = new Uint8Array(4 * 4 * 4)
      gl.readPixels(0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      return {
        width: canvas.width, height: canvas.height, webgl: true,
        version: gl.getParameter(gl.VERSION),
        nonBlackPixels: Array.from({ length: 16 }, (_, index) =>
          pixels[index * 4] + pixels[index * 4 + 1] + pixels[index * 4 + 2] > 12).filter(Boolean).length,
      }
    })
    report.checks.battle = report.canvas.webgl && report.canvas.width > 0 && report.canvas.height > 0
    await capture('v6-production-battle.png')
    report.checks.errors = Object.values(report.errors).every(list => list.length === 0)
    report.status = Object.values(report.checks).every(Boolean) ? 'PASS' : 'FAIL'
  } catch (error) {
    report.status = 'ERROR'
    report.failure = error.stack ?? error.message
  }
  report.finishedAt = new Date().toISOString()
  const download = page.waitForEvent('download')
  await page.evaluate(value => {
    const anchor = document.createElement('a')
    anchor.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
    anchor.download = 'v6-production-smoke.json'
    anchor.click()
  }, report)
  await (await download).saveAs('output/playwright/v6-production-smoke.json')
  return report
}
