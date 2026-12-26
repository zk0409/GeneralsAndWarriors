// Run with:
// npx --yes --package @playwright/cli playwright-cli --session v51-final run-code --filename scripts/v51-final-acceptance.js
async (page) => {
  const output = 'output/playwright'
  const report = {
    startedAt: new Date().toISOString(),
    url: 'http://127.0.0.1:5176/',
    viewport: { width: 844, height: 390 },
    browser: page.context().browser()?.version() ?? 'unknown',
    frames: [],
    actor: null,
    actions: [],
    mountedFar: null,
    layout: null,
    errors: { console: [], page: [], http: [], requests: [] },
    checks: {},
  }
  const saveReport = async () => {
    const storagePage = await page.context().newPage()
    try {
      const downloadPromise = storagePage.waitForEvent('download', { timeout: 10000 })
      await storagePage.evaluate(value => {
        const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = 'v51-final-acceptance.json'
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }, report)
      await (await downloadPromise).saveAs(`${output}/v51-final-acceptance.json`)
    } finally {
      await storagePage.close()
    }
  }
  const onConsole = message => {
    if (message.type() === 'error') report.errors.console.push(message.text())
  }
  const onPageError = error => report.errors.page.push(error.stack ?? error.message)
  const onResponse = response => {
    if (response.status() >= 400) report.errors.http.push({ status: response.status(), url: response.url() })
  }
  const onRequestFailed = request => report.errors.requests.push({
    url: request.url(),
    failure: request.failure()?.errorText,
  })
  page.on('console', onConsole)
  page.on('pageerror', onPageError)
  page.on('response', onResponse)
  page.on('requestfailed', onRequestFailed)
  page.setDefaultTimeout(30000)
  page.setDefaultNavigationTimeout(30000)

  const evaluate = (fn, argument) => page.evaluate(fn, argument)
  const waitForScene = async () => page.waitForFunction(() => {
    const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
    return scene?.combat?.units?.length === 100
  })
  const settleActors = () => evaluate(async () => {
    const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
    for (let attempt = 0; attempt < 160; attempt++) {
      scene.lod.update(scene.camera.camera, scene.heroPosition, 1 / 60)
      scene.scene.updateMatrixWorld(true)
      const stats = scene.lod.getStats()
      if (stats.animatedActors >= Math.min(16, stats.actorBudget)
        && scene.lod.pendingActorLoads.size === 0) return
      await new Promise(resolve => setTimeout(resolve, 30))
    }
  })
  const renderFrame = async (label, position, target, filename) => {
    const frame = await evaluate(({ label, position, target }) => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      const camera = scene.camera.camera
      camera.position.set(...position)
      camera.lookAt(...target)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld(true)
      scene.lod?.update(camera, scene.heroPosition, 1 / 60)
      scene.scene.updateMatrixWorld(true)
      const renderer = scene.manager.renderer
      renderer.info.reset()
      const draws = []
      const original = renderer.renderBufferDirect
      renderer.renderBufferDirect = function (currentCamera, world, geometry, material, object, group) {
        draws.push({
          name: object.name || object.type,
          asset: geometry.userData.modularAssetId ?? null,
          count: object.isInstancedMesh ? object.count : 1,
          pass: material.isMeshDepthMaterial || material.isMeshDistanceMaterial ? 'shadow' : 'main',
        })
        return original.call(this, currentCamera, world, geometry, material, object, group)
      }
      try { renderer.render(scene.scene, camera) }
      finally { renderer.renderBufferDirect = original }
      return {
        label,
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        lod: scene.lod ? { ...scene.lod.getStats() } : null,
        actorIds: scene.lod ? [...scene.lod.actors.keys()] : [],
        horseDraws: draws.filter(draw => draw.asset === 'fantasy-horse' && draw.count > 0 && draw.pass === 'main').length,
        shieldDraws: draws.filter(draw => draw.asset === 'kite-shield' && draw.count > 0 && draw.pass === 'main').length,
        draws,
      }
    }, { label, position, target })
    report.frames.push(frame)
    await page.screenshot({ path: `${output}/${filename}`, scale: 'css' })
    return frame
  }

  try {
    await page.setViewportSize(report.viewport)
    await page.goto(report.url)
    await page.getByRole('button', { name: /快速演武.*50v50/ }).click()
    await waitForScene()
    await evaluate(() => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      scene.manager.pause()
    })
    await settleActors()

    const initial = await evaluate(() => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      const units = scene.combat.units
      const heroIndex = units.indexOf(scene.combat.hero)
      const actor = scene.lod.actors.get(heroIndex)
      const materials = []
      actor?.instance.root.traverse(object => {
        if (!object.isMesh || object.userData.isOutline) return
        const values = Array.isArray(object.material) ? object.material : [object.material]
        for (const material of values) materials.push({
          mesh: object.name,
          textured: !!material.map,
          map: material.map?.name ?? null,
          alphaTest: material.alphaTest,
          emissive: material.emissive ? [material.emissive.r, material.emissive.g, material.emissive.b] : null,
        })
      })
      return {
        units: units.length,
        heroIndex,
        heroPoint: scene.combat.hero.position.toArray(),
        actorCount: scene.lod.actors.size,
        actor: actor ? {
          modelId: actor.modelId,
          state: actor.state,
          uuid: actor.instance.root.uuid,
          weaponBone: actor.instance.weaponBoneAnchor?.parent?.name ?? null,
          shieldBone: actor.instance.shieldBoneAnchor?.parent?.name ?? null,
          materials,
        } : null,
      }
    })
    report.actor = initial.actor

    report.actions = await evaluate(() => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      const hero = scene.combat.hero
      const actor = scene.lod.actors.get(scene.combat.units.indexOf(hero))
      if (!actor) return []
      const saved = {
        hp: hero.hp,
        attackTime: hero.attackTime,
        attackDuration: hero.attackDuration,
        blocking: hero.blocking,
        flashTime: hero.flashTime,
        speed: hero.speed,
        velocity: hero.velocity.clone(),
      }
      const result = []
      for (const [label, expected, change] of [
        ['Idle', 'Idle', {}],
        ['Run', 'Run', { speed: 4 }],
        ['Attack', 'Attack', { attackTime: 0.65, attackDuration: 0.7 }],
        ['Block', 'Block', { blocking: true }],
        ['HitFlash', 'Idle', { flashTime: 0.12 }],
        ['Death', 'Death', { hp: 0 }],
      ]) {
        Object.assign(hero, {
          hp: saved.hp,
          attackTime: 0,
          attackDuration: 0,
          blocking: false,
          flashTime: 0,
          speed: 0,
        }, change)
        hero.velocity.set(0, 0, change.speed ?? 0)
        scene.lod.update(scene.camera.camera, scene.heroPosition, 0.2)
        const active = scene.lod.actors.get(scene.combat.units.indexOf(hero))
        result.push({
          label,
          expected,
          actual: active?.state ?? null,
          sameActor: active?.instance.root.uuid === actor.instance.root.uuid,
          visible: active?.instance.root.visible ?? false,
        })
      }
      Object.assign(hero, saved)
      hero.velocity.copy(saved.velocity)
      scene.lod.update(scene.camera.camera, scene.heroPosition, 1 / 60)
      return result
    })

    report.layout = await evaluate(() => {
      const box = selector => {
        const element = document.querySelector(selector)
        if (!element) return null
        const rect = element.getBoundingClientRect()
        return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
      }
      return {
        quickbar: box('.weapon-quickbar'),
        slots: [...document.querySelectorAll('.weapon-quickbar .weapon-slot')].map(element => {
          const rect = element.getBoundingClientRect()
          return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom }
        }),
        status: box('.hero-status'),
        command: box('.command-panel'),
      }
    })

    const [heroX, heroY, heroZ] = initial.heroPoint
    await renderFrame('field-overview', [0, 17, 38], [0, 1.3, 0], 'v51-final-field-overview.png')
    await renderFrame('field-front', [heroX, heroY + 2.2, heroZ - 4.3],
      [heroX, heroY + 1.0, heroZ], 'v51-final-field-front.png')
    await renderFrame('field-back', [heroX, heroY + 2.2, heroZ + 4.3],
      [heroX, heroY + 1.0, heroZ], 'v51-final-field-back.png')

    report.mountedFar = await evaluate(() => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      const units = scene.combat.units
      const index = units.findIndex(unit => unit.mounted && unit.hp > 0)
      if (index < 0) return { valid: false, reason: 'No living mounted unit' }
      const unit = units[index]
      const camera = scene.camera.camera
      const oldPosition = camera.position.clone()
      const oldQuaternion = camera.quaternion.clone()
      scene.lod.setQualityCap(0)
      camera.position.set(unit.position.x + 0.35, unit.position.y + 38, unit.position.z + 104)
      camera.lookAt(unit.position.x, unit.position.y + 1, unit.position.z)
      camera.updateMatrixWorld(true)
      scene.lod.update(camera, scene.heroPosition, 0)
      scene.scene.updateMatrixWorld(true)
      const renderer = scene.manager.renderer
      renderer.info.reset()
      const original = renderer.renderBufferDirect
      const draws = []
      renderer.renderBufferDirect = function (currentCamera, world, geometry, material, object, group) {
        draws.push({ asset: geometry.userData.modularAssetId ?? null, count: object.isInstancedMesh ? object.count : 1 })
        return original.call(this, currentCamera, world, geometry, material, object, group)
      }
      try { renderer.render(scene.scene, camera) }
      finally { renderer.renderBufferDirect = original }
      const result = {
        unitIndex: index,
        mounted: unit.mounted,
        lod: scene.lod.desiredLods[index],
        inFrustum: unit.inFrustum,
        calls: renderer.info.render.calls,
        horseDraws: draws.filter(draw => draw.asset === 'fantasy-horse' && draw.count > 0).length,
        shieldDraws: draws.filter(draw => draw.asset === 'kite-shield' && draw.count > 0).length,
      }
      camera.position.copy(oldPosition)
      camera.quaternion.copy(oldQuaternion)
      camera.updateMatrixWorld(true)
      scene.lod.setQuality('high')
      scene.lod.update(camera, scene.heroPosition, 1 / 60)
      return result
    })

    await evaluate(async () => {
      await document.getElementById('app').__vue_app__._instance.setupState.openOverworld()
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      scene.manager.pause()
      scene.update(1 / 60, false, 0)
    })
    const worldFocus = await evaluate(() => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      return [scene.camera.focusX, scene.camera.focusZ]
    })
    const [focusX, focusZ] = worldFocus
    await renderFrame('overworld', [focusX + 45, 43, focusZ + 45],
      [focusX, 0, focusZ], 'v51-final-overworld.png')

    await evaluate(async () => {
      const module = await import('/src/battle/CombatEngine.ts')
      const config = module.createSkirmish50v50Config()
      config.battleType = 'siege_attack'
      config.siegeSetup = {
        hasRam: true,
        leftTower: true,
        rightTower: true,
        leftWallBreached: false,
        rightWallBreached: false,
        wallLevel: 3,
        attackerRangedEngines: ['ballista', 'onager', 'trebuchet', 'ballista'].map(kind => ({ kind, hp: 700, maxHp: 700 })),
        defenderRangedEngines: ['onager', 'trebuchet', 'ballista', 'onager'].map(kind => ({ kind, hp: 700, maxHp: 700 })),
      }
      await document.getElementById('app').__vue_app__._instance.setupState.switchToBattle(config, true)
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      scene.manager.pause()
    })
    await settleActors()
    await renderFrame('siege-front', [0, 13, 57], [0, 2.2, 8], 'v51-final-siege-front.png')
    await renderFrame('siege-overview', [30, 24, 63], [0, 1.7, 2], 'v51-final-siege-overview.png')

    report.checks = {
      field100: initial.units === 100
        && report.frames.filter(frame => frame.label.startsWith('field-')).every(frame =>
          frame.lod && frame.lod.animatedActors + frame.lod.instancedActors + frame.lod.culled === 100),
      texturedActor: report.actor?.modelId === 'hero_ally' && report.actor.materials.some(material => material.textured),
      actionContinuity: report.actions.length === 6 && report.actions.every(action =>
        action.sameActor && action.visible && action.actual === action.expected),
      quickbarVisible: !!report.layout.quickbar && report.layout.slots.length === 4,
      quickbarInBounds: report.layout.slots.length === 4
        && report.layout.slots.every(slot => slot.x >= 0 && slot.right <= report.viewport.width),
      overworldRendered: report.frames.some(frame => frame.label === 'overworld' && frame.calls > 0),
      siegeRendered: report.frames.some(frame => frame.label === 'siege-front' && frame.calls > 0),
      distantHorse: !!report.mountedFar && report.mountedFar.mounted && report.mountedFar.lod === 1
        && report.mountedFar.inFrustum && report.mountedFar.horseDraws > 0,
      drawCallsUnder95: report.frames.every(frame => frame.calls <= 95)
        && (!report.mountedFar || report.mountedFar.calls <= 95),
      noErrors: Object.values(report.errors).every(errors => errors.length === 0),
    }
    report.finishedAt = new Date().toISOString()
    report.status = Object.values(report.checks).every(Boolean) ? 'PASS' : 'FAIL'
  } catch (error) {
    report.status = 'ERROR'
    report.failure = error.stack ?? error.message ?? String(error)
    report.finishedAt = new Date().toISOString()
  } finally {
    try { await saveReport() }
    catch (error) { report.saveFailure = error.message ?? String(error) }
    console.log(JSON.stringify(report, null, 2))
    page.off('console', onConsole)
    page.off('pageerror', onPageError)
    page.off('response', onResponse)
    page.off('requestfailed', onRequestFailed)
  }
}
