// Open a fresh session with --config scripts/playwright-v6.config.json first.
// Run with Playwright CLI run-code --filename scripts/v6-final-acceptance.js.
// Captures real WebGL frames, including shadow and composer passes in draw totals.
async (page) => {
  const output = 'output/playwright'
  const report = {
    startedAt: new Date().toISOString(),
    url: page.url() || 'http://127.0.0.1:5177/',
    browser: page.context().browser()?.version(),
    viewport: { width: 844, height: 390, dpr: 2 },
    frames: [], resources: [], images: [], actions: [], layout: {},
    errors: { console: [], page: [], http: [], requests: [] },
  }
  const onConsole = message => {
    if (message.type() === 'error') report.errors.console.push(message.text())
  }
  const onPage = error => report.errors.page.push(error.stack ?? error.message)
  const onResponse = response => {
    if (response.status() >= 400) report.errors.http.push({ url: response.url(), status: response.status() })
  }
  const onRequest = request => report.errors.requests.push({
    url: request.url(), failure: request.failure()?.errorText,
    resourceType: request.resourceType(),
  })
  page.on('console', onConsole)
  page.on('pageerror', onPage)
  page.on('response', onResponse)
  page.on('requestfailed', onRequest)
  page.setDefaultTimeout(30000)
  const saveReport = async () => {
    const download = page.waitForEvent('download')
    await page.evaluate(value => {
      const anchor = document.createElement('a')
      anchor.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
      anchor.download = 'v6-final-acceptance.json'
      anchor.click()
    }, report)
    await (await download).saveAs(`${output}/v6-final-acceptance.json`)
  }
  const sceneState = () => page.evaluate(() => {
    const state = document.getElementById('app').__vue_app__._instance.setupState
    return { appState: state.appState, scene: !!state.scene }
  })
  const imagesReady = async selector => {
    await page.waitForFunction(selector => [...document.querySelectorAll(selector)]
      .some(image => image.complete && image.naturalWidth >= 512)
      && [...document.querySelectorAll(selector)].every(image => image.complete && image.naturalWidth > 1), selector)
    return page.locator(selector).evaluateAll(images => images.map(image => ({
      src: image.currentSrc, width: image.naturalWidth, height: image.naturalHeight,
    })))
  }
  const capture = filename => page.screenshot({ path: `${output}/${filename}`, scale: 'device' })
  const inspectSky = () => page.evaluate(() => {
    const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
    const root = scene.daySky ?? scene.sky
    const worldVisible = object => {
      for (let ancestor = object; ancestor; ancestor = ancestor.parent) if (!ancestor.visible) return false
      return true
    }
    const meshes = []
    root?.traverse(object => {
      if (!object.isMesh) return
      const materials = (Array.isArray(object.material) ? object.material : [object.material]).map(material => ({
        name: material.name, type: material.type,
        hasVertexShader: !!material.vertexShader, hasFragmentShader: !!material.fragmentShader,
        usesCloudAtlas: /texture(?:2D)?\s*\(\s*uCloudAtlas\b/.test(material.fragmentShader ?? ''),
        textures: Object.entries(material.uniforms ?? {}).flatMap(([uniform, entry]) => {
          const texture = entry.value
          if (!texture?.isTexture) return []
          const image = texture.image
          const width = image?.naturalWidth ?? image?.width ?? 0
          const height = image?.naturalHeight ?? image?.height ?? 0
          return [{
            uniform, name: texture.name, source: image?.currentSrc || image?.src || null,
            width, height,
            imageLoaded: width > 0 && height > 0 && (image.complete === undefined || image.complete),
          }]
        }),
      }))
      meshes.push({
        name: object.name, type: object.type, geometryType: object.geometry?.type,
        visible: worldVisible(object), skyLayer: object.userData.skyLayer ?? null, materials,
      })
    })
    return {
      source: scene.daySky ? 'scene.daySky' : scene.sky ? 'scene.sky' : 'unavailable',
      visible: !!root && worldVisible(root),
      meshes,
    }
  })
  const settleBattle = async () => {
    await page.waitForFunction(() => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      if (!scene?.lod || scene.combat.units.length !== 100) return false
      scene.manager.pause()
      scene.manager.setDprMultiplier(2)
      return true
    })
    await page.evaluate(async () => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      scene.setQuality('high')
      scene.setOutlineEnabled(true)
      for (let attempt = 0; attempt < 240; attempt++) {
        scene.lod.update(scene.camera.camera, scene.heroPosition, 1 / 60)
        if (scene.lod.getStats().animatedActors >= 36 && !scene.lod.pendingActorLoads.size
          && !scene.lod.equipment.pendingHorses.size && scene.lod.sameSourceCrowd.ready) return
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      throw new Error('The complete high-quality actor pool did not finish loading')
    })
  }
  const renderBattle = async (label, offset, filename, effects = false) => {
    await page.evaluate(offset => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      const hero = scene.combat.hero
      const camera = scene.camera.camera
      camera.position.copy(hero.position).add({ x: offset[0], y: offset[1], z: offset[2] })
      camera.lookAt(hero.position.x, hero.position.y + 1.75, hero.position.z)
      camera.updateMatrixWorld(true)
    }, offset)
    await page.evaluate(async () => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      for (let attempt = 0; attempt < 120; attempt++) {
        scene.lod.update(scene.camera.camera, scene.heroPosition, 1 / 60)
        if (!scene.lod.pendingActorLoads.size && !scene.lod.equipment.pendingHorses.size) break
        await new Promise(resolve => setTimeout(resolve, 25))
      }
    })
    report.frames.push(await page.evaluate(({ label, offset, effects }) => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      const hero = scene.combat.hero
      const camera = scene.camera.camera
      camera.position.copy(hero.position).add({ x: offset[0], y: offset[1], z: offset[2] })
      camera.lookAt(hero.position.x, hero.position.y + 1.75, hero.position.z)
      camera.updateMatrixWorld(true)
      scene.lod.update(camera, hero.position, 1 / 60)
      if (effects) {
        scene.vfx.slash(hero.position.clone().add({ x: 0, y: 1.8, z: 0 }), hero.facing, 'heavy')
        scene.vfx.update(1 / 60, camera, innerWidth, innerHeight, scene.combat.units)
      }
      scene.scene.updateMatrixWorld(true)
      scene.manager.renderer.info.reset()
      scene.manager.render(scene.scene, camera)
      return {
        label, calls: scene.manager.renderer.info.render.calls,
        triangles: scene.manager.renderer.info.render.triangles,
        units: scene.combat.units.length, lod: scene.lod.getStats(),
        bloom: scene.manager.postprocessingEnabled && scene.manager.bloomPass.enabled,
        shadowSize: scene.keyLight.shadow.mapSize.toArray(),
        shadow: {
          rendererEnabled: scene.manager.renderer.shadowMap.enabled,
          lightCastShadow: scene.keyLight.castShadow,
          mapCreated: !!scene.keyLight.shadow.map,
          mapTextureCreated: !!scene.keyLight.shadow.map?.texture,
        },
        dpr: devicePixelRatio,
        rendererPixelRatio: scene.manager.renderer.getPixelRatio(),
      }
    }, { label, offset, effects }))
    report.frames[report.frames.length - 1].sky = await inspectSky()
    await capture(filename)
  }
  try {
    await page.setViewportSize({ width: 844, height: 390 })
    await page.goto(report.url, { waitUntil: 'networkidle' })
    // DPR belongs to the browser context; screenshot/navigation resets CDP-only overrides.
    await page.waitForFunction(() => devicePixelRatio === 2 && innerWidth === 844 && innerHeight === 390)
    await page.getByRole('button', { name: /^快速演武/ }).waitFor()
    await page.evaluate(() => document.fonts.ready)
    await page.evaluate(() => {
      const state = document.getElementById('app').__vue_app__._instance.setupState
      state.settings.quality = 'high'
    })
    report.images.push({ label: 'menu', images: await imagesReady('.menu-keyart') })
    await capture('v6-menu.png')

    // Fetch actual binary bodies; a Vite HTML fallback with HTTP 200 must fail.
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

    await page.getByRole('button', { name: /^快速演武/ }).click()
    await settleBattle()
    report.qualitySwitch = await page.evaluate(() => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      const snapshot = () => {
        scene.scene.updateMatrixWorld(true)
        scene.manager.renderer.info.reset()
        scene.manager.render(scene.scene, scene.camera.camera)
        return {
          quality: scene.quality, postprocessing: scene.manager.postprocessingEnabled,
          bloom: scene.manager.bloomPass.enabled,
          rendererShadow: scene.manager.renderer.shadowMap.enabled,
          lightShadow: scene.keyLight.castShadow,
          shadowMapCreated: !!scene.keyLight.shadow.map,
          shadowTextureCreated: !!scene.keyLight.shadow.map?.texture,
        }
      }
      const high = snapshot()
      let low
      let restored
      try {
        scene.setQuality('low')
        low = snapshot()
      } finally {
        scene.setQuality('high')
        restored = snapshot()
      }
      return { high, low, restored }
    })
    report.layout.quickbar = await page.evaluate(() => {
      const rect = element => {
        const box = element.getBoundingClientRect()
        return { x: box.x, y: box.y, right: box.right, bottom: box.bottom }
      }
      const overlap = (a, b) => a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y
      const quickbar = rect(document.querySelector('.weapon-quickbar'))
      const slots = [...document.querySelectorAll('.weapon-slot')].map(rect)
      return {
        slots, inBounds: slots.length === 4 && slots.every(r => r.x >= 0 && r.right <= innerWidth && r.bottom <= innerHeight),
        statusOverlap: overlap(quickbar, rect(document.querySelector('.hero-status'))),
        commandOverlap: overlap(quickbar, rect(document.querySelector('.command-panel'))),
      }
    })
    report.actions = await page.evaluate(() => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      const hero = scene.combat.hero
      const index = scene.combat.units.indexOf(hero)
      const record = scene.lod.actors.get(index)
      const original = {
        mounted: hero.mounted, hp: hero.hp, speed: hero.speed, blocking: hero.blocking,
        attackTime: hero.attackTime, attackDuration: hero.attackDuration, flashTime: hero.flashTime,
        velocity: hero.velocity.clone(),
      }
      const results = []
      for (const [label, expected, values] of [
        ['idle', 'Idle', {}], ['run', 'Run', { speed: 4 }],
        ['attack', 'Attack', { attackTime: .6, attackDuration: .7 }],
        ['block', 'Block', { blocking: true }], ['hit', 'Idle', { flashTime: .1 }],
        ['riding', 'RideIdle', { mounted: true }], ['gallop', 'RideRun', { mounted: true, speed: 5 }],
      ]) {
        Object.assign(hero, { mounted: false, hp: original.hp, speed: 0, blocking: false, attackTime: 0, flashTime: 0 }, values)
        hero.velocity.set(0, 0, values.speed ?? 0)
        scene.lod.update(scene.camera.camera, hero.position, .15)
        const active = scene.lod.actors.get(index)
        results.push({ label, expected, state: active?.state, sameActor: active === record })
      }
      Object.assign(hero, original)
      hero.mounted = true
      scene.lod.update(scene.camera.camera, hero.position, .15)
      return results
    })
    await settleBattle()
    report.animationDynamics = await page.evaluate(async () => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      const hero = scene.combat.hero
      const index = scene.combat.units.indexOf(hero)
      const original = {
        mounted: hero.mounted, speed: hero.speed, velocity: hero.velocity.clone(),
        blocking: hero.blocking, attackTime: hero.attackTime, attackDuration: hero.attackDuration,
      }
      const pose = root => {
        const found = []
        root.traverse(object => {
          if (object.isBone && /hip|upperleg|lowerleg|foot|spine|chest|back|head/i.test(object.name)) {
            found.push({ name: object.name, position: object.position.toArray(), quaternion: object.quaternion.toArray() })
          }
        })
        return found
      }
      const poseDelta = (before, after) => {
        const previous = new Map(before.map(bone => [bone.name, bone]))
        let greatest = 0
        for (const bone of after) {
          const prior = previous.get(bone.name)
          if (!prior) continue
          const values = [...bone.position.map((value, i) => value - prior.position[i]),
            ...bone.quaternion.map((value, i) => value - prior.quaternion[i])]
          greatest = Math.max(greatest, Math.hypot(...values))
        }
        return greatest
      }
      const worldPosition = object => {
        object.updateWorldMatrix(true, false)
        const elements = object.matrixWorld.elements
        return [elements[12], elements[13], elements[14]]
      }
      const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
      const step = (dt = 1 / 30) => scene.lod.update(scene.camera.camera, hero.position, dt)
      const stirrupContacts = () => {
        const actor = scene.lod.actors.get(index)
        const horse = scene.lod.equipment.horses.get(index)
        if (!actor || !horse) return []
        const contacts = []
        for (const side of ['L', 'R']) {
          const tread = horse.root.getObjectByName(`Stirrup_${side}`)
          if (!tread) continue
          const target = tread.getWorldPosition(hero.position.clone())
          const vertex = target.clone()
          let nearestSurfaceVertex = Infinity
          let lowestSoleAboveTread = Infinity
          for (const mesh of actor.instance.renderMeshes) {
            for (let vertexIndex = 0; vertexIndex < mesh.geometry.attributes.position.count; vertexIndex++) {
              mesh.getVertexPosition(vertexIndex, vertex).applyMatrix4(mesh.matrixWorld)
              nearestSurfaceVertex = Math.min(nearestSurfaceVertex, vertex.distanceTo(target))
              if (Math.abs(vertex.x - target.x) < .09 && Math.abs(vertex.z - target.z) < .06
                && Math.abs(vertex.y - target.y) < .2) {
                lowestSoleAboveTread = Math.min(lowestSoleAboveTread, vertex.y - target.y)
              }
            }
          }
          contacts.push({ side, nearestSurfaceVertex, lowestSoleAboveTread })
        }
        return contacts
      }
      try {
        hero.blocking = false
        hero.attackTime = 0
        hero.mounted = true
        let horse = null
        for (let attempt = 0; attempt < 80; attempt++) {
          hero.speed = 0
          hero.velocity.set(0, 0, 0)
          step()
          horse = scene.lod.equipment.horses.get(index) ?? null
          if (horse) break
          await delay(25)
        }
        const sampleState = (state, speed, frames = 42) => {
          hero.mounted = true
          hero.speed = speed
          hero.velocity.set(0, 0, speed)
          for (let frame = 0; frame < frames; frame++) step()
          const beforeActor = scene.lod.actors.get(index)
          const beforeHorse = scene.lod.equipment.horses.get(index)
          const beforeRiderPose = beforeActor ? pose(beforeActor.instance.root) : []
          const beforeHorsePose = beforeHorse ? pose(beforeHorse.root) : []
          const beforeRiderMixerTime = beforeActor?.instance.mixer.time ?? null
          const beforeHorseMixerTime = beforeHorse?.mixer.time ?? null
          for (let frame = 0; frame < 7; frame++) step()
          const currentActor = scene.lod.actors.get(index)
          const currentHorse = scene.lod.equipment.horses.get(index)
          const riderPose = currentActor ? pose(currentActor.instance.root) : []
          const horsePose = currentHorse ? pose(currentHorse.root) : []
          const feet = currentActor
            ? ['J_Bip_L_Foot', 'J_Bip_R_Foot'].map(name => {
              const foot = currentActor.instance.root.getObjectByName(name)
              return foot ? { name, found: true, world: worldPosition(foot) } : { name, found: false }
            })
            : []
          const seatWorld = currentHorse?.seatPosition?.toArray?.() ?? null
          const stirrupAnchors = []
          currentHorse?.root.traverse(object => {
            if (/stirrup|footrest/i.test(object.name)) stirrupAnchors.push({ name: object.name, world: worldPosition(object) })
          })
          const footToStirrup = []
          if (stirrupAnchors.length) {
            for (const foot of feet.filter(entry => entry.found)) {
              const nearestWorldDistance = Math.min(...stirrupAnchors.map(anchor =>
                Math.hypot(...anchor.world.map((value, axis) => value - foot.world[axis]))))
              footToStirrup.push({ name: foot.name, nearestWorldDistance })
            }
          }
          return {
            state, actorState: currentActor?.state ?? null,
            actorMixerTime: currentActor?.instance.mixer.time ?? null,
            beforeRiderMixerTime, riderPose,
            riderFrameDelta: poseDelta(beforeRiderPose, riderPose),
            horseMixerTime: currentHorse?.mixer.time ?? null,
            beforeHorseMixerTime,
            horseActions: currentHorse ? {
              idle: currentHorse.idle ? { enabled: currentHorse.idle.enabled, time: currentHorse.idle.time, weight: currentHorse.idle.getEffectiveWeight() } : null,
              gallop: currentHorse.gallop ? { enabled: currentHorse.gallop.enabled, time: currentHorse.gallop.time, weight: currentHorse.gallop.getEffectiveWeight() } : null,
            } : null,
            horsePose, horseFrameDelta: poseDelta(beforeHorsePose, horsePose),
            seatWorld, feet, stirrupAnchors, footToStirrup,
          }
        }
        const rideIdle = sampleState('RideIdle', 0)
        const rideRun = sampleState('RideRun', 5)
        const stirrupCycle = []
        for (const [label, speed, attackTime] of [
          ['idle', 0, 0], ['gallop', 5, 0], ['mountedAttack', 5, .3],
        ]) {
          hero.speed = speed
          hero.velocity.set(0, 0, speed)
          hero.attackTime = attackTime
          for (let frame = 0; frame < 60; frame++) {
            step()
            stirrupCycle.push({ label, frame, contacts: stirrupContacts() })
          }
        }

        const attackSteps = []
        hero.mounted = false
        hero.speed = 0
        hero.velocity.set(0, 0, 0)
        hero.attackTime = 0
        hero.attackDuration = 0.34
        step(1 / 60)
        hero.attackTime = hero.attackDuration
        step(1 / 60)
        const attackActor = scene.lod.actors.get(index)
        const attackAction = attackActor?.instance.mixer._actions.find(action => /attack|slash|strike/i.test(action.getClip().name))
        const attackInstance = attackActor?.instance
        const firstCycleStart = attackAction?.time ?? null
        let firstCycleStable = !!attackActor && attackActor.state === 'Attack'
        for (let frame = 0; frame < 7; frame++) {
          hero.attackTime = Math.max(0.001, hero.attackTime - 0.035)
          step(0.035)
          const current = scene.lod.actors.get(index)
          firstCycleStable &&= current?.instance === attackInstance && current.state === 'Attack'
          attackSteps.push({ cycle: 1, state: current?.state ?? null, sameInstance: current?.instance === attackInstance, clipTime: attackAction?.time ?? null })
        }
        const firstCycleEnd = attackAction?.time ?? null
        hero.attackTime = hero.attackDuration
        step(1 / 60)
        const second = scene.lod.actors.get(index)
        const secondCycleStable = second?.instance === attackInstance && second.state === 'Attack'
        const secondCycleStart = attackAction?.time ?? null
        for (let frame = 0; frame < 7; frame++) {
          hero.attackTime = Math.max(0.001, hero.attackTime - 0.035)
          step(0.035)
          const current = scene.lod.actors.get(index)
          attackSteps.push({ cycle: 2, state: current?.state ?? null, sameInstance: current?.instance === attackInstance, clipTime: attackAction?.time ?? null })
        }
        const riderDelta = poseDelta(rideIdle.riderPose, rideRun.riderPose)
        const horseDelta = poseDelta(rideIdle.horsePose, rideRun.horsePose)
        return {
          rideIdle, rideRun, riderDelta, horseDelta,
          riderAnimationChangesWithState: Number.isFinite(riderDelta) && riderDelta > 1e-5,
          horseAnimationChangesWithState: Number.isFinite(horseDelta) && horseDelta > 1e-5,
          attack: {
            firstCycleStart, firstCycleEnd, secondCycleStart,
            firstCycleStable, secondCycleStable, steps: attackSteps,
            bothCyclesStable: firstCycleStable && secondCycleStable
              && attackSteps.every(sample => sample.sameInstance && sample.state === 'Attack'),
            advancesDuringBothCycles: [1, 2].every(cycle => {
              const samples = attackSteps.filter(sample => sample.cycle === cycle)
              return samples.length > 1 && samples[samples.length - 1].clipTime > samples[0].clipTime
            }),
            restartObserved: firstCycleEnd !== null && secondCycleStart !== null && secondCycleStart < firstCycleEnd * 0.5,
          },
          stirrupStatus: rideRun.stirrupAnchors.length ? 'measured' : 'unavailable-no-named-anchor',
          footToStirrup: rideRun.footToStirrup, stirrupCycle,
        }
      } finally {
        hero.mounted = original.mounted
        hero.speed = original.speed
        hero.velocity.copy(original.velocity)
        hero.blocking = original.blocking
        hero.attackTime = original.attackTime
        hero.attackDuration = original.attackDuration
        step(1 / 60)
      }
    })
    report.hitstop = await page.evaluate(async () => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      const { InputManager } = await import('/src/engine/InputManager.ts')
      const inputs = new InputManager(scene.manager.renderer.domElement)
      const heroIndex = scene.combat.units.indexOf(scene.combat.hero)
      const actor = scene.lod.actors.get(heroIndex)
      const horse = scene.lod.equipment.horses.get(heroIndex)
      const before = { actor: actor?.instance.mixer.time, horse: horse?.mixer.time }
      scene.combat.hitstop = 0.05
      scene.update(0.016, inputs.sample(), innerWidth, innerHeight)
      inputs.dispose()
      return {
        before, after: { actor: actor?.instance.mixer.time, horse: horse?.mixer.time },
        mounted: scene.combat.hero.mounted,
      }
    })
    await renderBattle('field-overview', [0, 15, 24], 'v6-field-overview.png')
    await renderBattle('field-front', [4.8, 3.9, -7.7], 'v6-field-front.png', true)
    await renderBattle('field-back', [-4.8, 4.0, 7.7], 'v6-field-back.png')

    await page.evaluate(async () => {
      const state = document.getElementById('app').__vue_app__._instance.setupState
      await state.openOverworld()
      state.scene.manager.pause()
      state.scene.manager.setDprMultiplier(2)
      const town = state.towns.find(town => town.id === 'zeonica')
      state.scene.camera.centerOn(town.x, town.z)
      state.scene.camera.distance = state.scene.camera.targetDistance = 60
      state.scene.camera.update(0)
      state.scene.update(1 / 60, false, 0)
    })
    await page.waitForTimeout(500)
    report.frames.push(await page.evaluate(() => {
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      scene.manager.renderer.info.reset()
      scene.manager.render(scene.scene, scene.camera.camera)
      return {
        label: 'overworld', calls: scene.manager.renderer.info.render.calls,
        dpr: devicePixelRatio, rendererPixelRatio: scene.manager.renderer.getPixelRatio(),
      }
    }))
    report.frames[report.frames.length - 1].sky = await inspectSky()
    report.layout.overworld = await page.evaluate(() => {
      const rect = element => {
        const r = element.getBoundingClientRect()
        return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, text: element.innerText }
      }
      const overlaps = (a, b) => a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y
      const obstacles = [...document.querySelectorAll(
        '.world-hud > header, .politics-banner > *, .siege-alert, .missions, .world-map > button, .world-map > canvas, .clan-entry, .map-tools > *, .world-hud > aside.gilt-bar, [aria-label="暂停游戏"], .world-hud ~ button, .debug-strip',
      )].map(rect).filter(r => r.right > r.x && r.bottom > r.y)
      const labels = [...document.querySelectorAll('.world-label')].map(rect)
      const scene = document.getElementById('app').__vue_app__._instance.setupState.scene
      const castles = scene.getOverlaySnapshot(innerWidth, innerHeight).towns.flatMap(town =>
        town.footprint ? [{ id: town.id, ...town.footprint }] : [])
      return {
        labels, overlaps: labels.flatMap(label => obstacles.filter(obstacle => overlaps(label, obstacle))
          .map(obstacle => ({ label: label.text, obstacle: obstacle.text }))),
        outOfBounds: labels.filter(r => r.x < 0 || r.y < 0 || r.right > innerWidth || r.bottom > innerHeight),
        castleOverlaps: labels.flatMap(label => castles.filter(castle =>
          label.x < castle.right && label.right > castle.left
          && label.y < castle.bottom && label.bottom > castle.top)
          .map(castle => ({ label: label.text, castle: castle.id }))),
      }
    })
    await capture('v6-overworld.png')
    await page.evaluate(() => {
      const state = document.getElementById('app').__vue_app__._instance.setupState
      const world = state.world
      if (!world.townStates.zeonica) world.initializeTownStates(1)
      state.scene.onEnterTown('zeonica')
    })
    await page.getByRole('dialog').waitFor()
    const hall = page.getByRole('button', { name: '领主大厅', exact: true })
    if (await hall.count()) await hall.click()
    await page.locator('[role=dialog] .character-portrait img').first().waitFor()
    report.images.push({ label: 'town', images: await imagesReady('[role=dialog] .character-portrait img') })
    await capture('v6-town-dialog.png')

    await page.evaluate(async () => {
      const state = document.getElementById('app').__vue_app__._instance.setupState
      state.showTown = false
      const { createSkirmish50v50Config } = await import('/src/battle/CombatEngine.ts')
      const config = createSkirmish50v50Config()
      config.battleType = 'siege_attack'
      config.siegeSetup = {
        hasRam: true, leftTower: true, rightTower: true,
        leftWallBreached: false, rightWallBreached: false, wallLevel: 3,
        attackerRangedEngines: ['ballista', 'onager', 'trebuchet', 'ballista']
          .map(kind => ({ kind, hp: 700, maxHp: 700 })),
        defenderRangedEngines: ['onager', 'trebuchet', 'ballista', 'onager']
          .map(kind => ({ kind, hp: 700, maxHp: 700 })),
      }
      await state.switchToBattle(config, true)
    })
    await settleBattle()
    await renderBattle('siege', [11, 8.5, 17], 'v6-siege.png')
    report.audio = await page.evaluate(async () => {
      const loaded = performance.getEntries().find(entry => /\/src\/audio\/BgmManager\.ts(?:\?|$)/.test(entry.name))?.name
      const { bgmManager } = await import(loaded)
      for (const scene of ['main_menu', 'overworld', 'battle']) {
        bgmManager.setScene(scene)
        for (let attempt = 0; attempt < 100; attempt++) {
          if (bgmManager.currentScene === scene && bgmManager.current?.buffer && !bgmManager.pending) break
          await new Promise(resolve => setTimeout(resolve, 30))
        }
      }
      for (const scene of ['overworld', 'battle', 'main_menu', 'battle']) bgmManager.setScene(scene)
      for (let attempt = 0; attempt < 100; attempt++) {
        if (bgmManager.currentScene === 'battle' && bgmManager.current?.source) break
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      return {
        scene: bgmManager.currentScene, ready: !!bgmManager.current?.buffer,
        downloads: bgmManager.trackDownloads.size, voices: bgmManager.voices.size,
        playing: !!bgmManager.current?.source && bgmManager.context?.state === 'running',
      }
    })
    await page.waitForLoadState('networkidle')
    const battleFrames = report.frames.filter(frame => /field|siege/.test(frame.label))
    const rideStates = [report.animationDynamics.rideIdle, report.animationDynamics.rideRun]
    const stirrupToleranceMeters = 0.045
    const footToStirrupSamples = report.animationDynamics.stirrupCycle?.flatMap(frame => frame.contacts) ?? []
    const stirrupsMeasured = report.animationDynamics.stirrupStatus === 'measured'
      && footToStirrupSamples.length === 360
      && footToStirrupSamples.every(sample => Number.isFinite(sample.nearestSurfaceVertex)
        && sample.nearestSurfaceVertex <= stirrupToleranceMeters
        && Number.isFinite(sample.lowestSoleAboveTread)
        && Math.abs(sample.lowestSoleAboveTread) <= .025)
    report.unverified = stirrupsMeasured ? [] : [{
      check: 'footToStirrup',
      status: report.animationDynamics.stirrupStatus,
      toleranceMeters: stirrupToleranceMeters,
      samples: footToStirrupSamples,
    }]
    report.checks = {
      viewport: report.frames.every(frame => frame.dpr === 2 && frame.rendererPixelRatio === 2),
      resources: report.resources.length >= 40 && report.resources.every(resource => resource.valid),
      portraits: report.resources.filter(resource => resource.path.startsWith('/art/portraits/')).length >= 10,
      actors: report.resources.filter(resource => resource.path.startsWith('/models/actors/')).length === 12,
      actions: report.actions.every(action => action.sameActor && action.state === action.expected),
      riderAnimation: report.animationDynamics.riderAnimationChangesWithState
        && rideStates.every(sample => sample.actorState === sample.state
          && sample.actorMixerTime > sample.beforeRiderMixerTime && sample.riderFrameDelta > 1e-5),
      horseAnimation: report.animationDynamics.horseAnimationChangesWithState
        && rideStates.every(sample => sample.horseMixerTime > sample.beforeHorseMixerTime && sample.horseFrameDelta > 1e-5)
        && report.animationDynamics.rideIdle.horseActions?.idle?.weight > .9
        && report.animationDynamics.rideRun.horseActions?.gallop?.weight > .9,
      riderStirrups: stirrupsMeasured,
      attackContinuity: report.animationDynamics.attack.bothCyclesStable
        && report.animationDynamics.attack.advancesDuringBothCycles && report.animationDynamics.attack.restartObserved,
      hitstop: report.hitstop.mounted
        && report.hitstop.before.actor === report.hitstop.after.actor
        && report.hitstop.before.horse === report.hitstop.after.horse,
      quickbar: report.layout.quickbar.inBounds && !report.layout.quickbar.statusOverlap && !report.layout.quickbar.commandOverlap,
      labels: !report.layout.overworld.overlaps.length && !report.layout.overworld.outOfBounds.length
        && !report.layout.overworld.castleOverlaps.length,
      draws: battleFrames.every(frame => frame.calls <= 115 && frame.units === 100 && frame.bloom),
      shadows: battleFrames.every(frame => frame.shadow.rendererEnabled && frame.shadow.lightCastShadow
        && frame.shadow.mapCreated && frame.shadow.mapTextureCreated && frame.shadowSize.every(size => size === 2048)),
      qualitySwitch: report.qualitySwitch.high.quality === 'high'
        && report.qualitySwitch.high.postprocessing && report.qualitySwitch.high.bloom
        && report.qualitySwitch.high.rendererShadow && report.qualitySwitch.high.lightShadow
        && report.qualitySwitch.low.quality === 'low'
        && !report.qualitySwitch.low.postprocessing && !report.qualitySwitch.low.bloom
        && !report.qualitySwitch.low.rendererShadow && !report.qualitySwitch.low.lightShadow
        && report.qualitySwitch.restored.quality === 'high'
        && report.qualitySwitch.restored.postprocessing && report.qualitySwitch.restored.bloom
        && report.qualitySwitch.restored.rendererShadow && report.qualitySwitch.restored.lightShadow
        && report.qualitySwitch.restored.shadowMapCreated && report.qualitySwitch.restored.shadowTextureCreated,
      cloudTexture: report.resources.some(resource => resource.path === '/textures/sky/T_Cumulus_Atlas.png' && resource.valid),
      battleSky: battleFrames.every(frame => frame.sky.visible && frame.sky.source === 'scene.daySky'
        && frame.sky.meshes.some(mesh => mesh.visible && mesh.materials.some(material =>
          material.type === 'ShaderMaterial' && material.usesCloudAtlas && material.textures.some(texture =>
            texture.uniform === 'uCloudAtlas' && texture.imageLoaded
              && /T_Cumulus_Atlas\.png/.test(`${texture.name} ${texture.source ?? ''}`))))),
      overworldSky: report.frames.some(frame => frame.label === 'overworld'
        && frame.sky.source === 'scene.sky' && frame.sky.visible
        && frame.sky.meshes.some(mesh => mesh.visible && mesh.materials.some(material =>
          material.type === 'ShaderMaterial' && material.hasVertexShader && material.hasFragmentShader))),
      fullCrowd: report.frames.some(frame => frame.label === 'field-overview' && frame.lod.animatedActors === 36
        && frame.lod.instancedActors === 64 && frame.lod.culled === 0 && frame.lod.outlinedActors === 28),
      realPortrait: report.images.find(image => image.label === 'town')?.images.every(image => image.width >= 512),
      audio: report.audio.ready && report.audio.downloads === 3 && report.audio.voices === 3 && report.audio.playing,
      errors: Object.values(report.errors).every(errors => errors.length === 0),
    }
    report.status = Object.values(report.checks).every(Boolean) ? 'PASS' : 'FAIL'
    report.sceneState = await sceneState()
  } catch (error) {
    report.status = 'ERROR'
    report.failure = error.stack ?? error.message
  } finally {
    report.finishedAt = new Date().toISOString()
    await saveReport()
    page.off('console', onConsole)
    page.off('pageerror', onPage)
    page.off('response', onResponse)
    page.off('requestfailed', onRequest)
  }
  return report
}
