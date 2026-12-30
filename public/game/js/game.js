/**
 * GAME.JS - Cliente de la Pantalla de Juego
 *
 * Responsabilidades:
 * - Escena Three.js: espada + esferas enemigas
 * - Conexión Socket.IO con el servidor
 * - Recibir movimiento del controlador → mover espada
 * - Detectar colisión espada-esfera → reportar hit
 * - Actualizar HUD (score, hits, FPS, latencia)
 * - Lobby navegable con inclinación del móvil
 * - Flujo de sesión: LOBBY → EN_JUEGO → FIN_DE_RONDA → reinicio
 * - Dificultad variable: Fácil / Normal / Difícil
 */

(function () {
    'use strict';

    // Constantes compartidas
    const {
        SOCKET_EVENTS,
        MOVEMENT_CONFIG,
        COLLISION_CONFIG,
        CLIENT_ROLES,
        GAME_STATES,
        DIFFICULTY_CONFIG,
        LOBBY_CONFIG,
        ROUND_CONFIG,
        SPHERE_TYPES,
        SWORD_CONFIG,
    } = window.REHABLADE_CONSTANTS;

    // Estado del juego
    let score = 0;
    let hits = 0;
    let currentAngle = 0;       // ángulo que llega del controlador (°) — gamma
    let currentPitch = 0;       // pitch que llega del controlador (°) — beta
    let currentVelocity = 0;    // velocidad que llega del controlador (g)
    let gamePaused = false;
    let controllerConnected = false;
    let pausedByDisconnect = false;

    // Pose tracking (MediaPipe PoseLandmarker vía webcam)
    let poseLandmarker = null;
    let poseActive = false;
    let lastVideoTime = -1;
    let prevWristPos = null;
    const POSE_VELOCITY_SCALE = 20;

    // Estado de la sesión
    let gameState = GAME_STATES.LOBBY;
    let selectedOptionIndex = 1;
    let endOptionIndex = 0;
    let currentDifficultyKey = 'NORMAL';

    // Multi-sphere system
    const activeSpheres = [];
    let spawnTimer = null;
    const BASE_SPHERE_RADIUS = 0.8;
    const SPAWN_DURATION = 18;
    const EXPLOSION_DURATION = 30;
    const PARTICLE_COUNT_PER = 10;

    // Round timer
    let roundTimer = null;
    let roundTimeLeft = 60;

    // FPS
    let frameCount = 0;
    let lastFpsCheck = performance.now();

    // Latencia
    let pingStart = 0;

    // Referencias al DOM (HUD)
    const dom = {
        statusDot: document.getElementById('statusDot'),
        statusText: document.getElementById('statusText'),
        playerScore: document.getElementById('playerScore'),
        playerHits: document.getElementById('playerHits'),
        fpsValue: document.getElementById('fpsValue'),
        pingValue: document.getElementById('pingValue'),
        sphereCount: document.getElementById('sphereCount'),
        gameState: document.getElementById('gameState'),
        roundTimerHUD: document.getElementById('roundTimerHUD'),
        roundTimerValue: document.getElementById('roundTimerValue'),
    };

    // Referencias al DOM — Lobby y Fin de Ronda
    const lobbyDom = {
        overlay: document.getElementById('lobbyOverlay'),
        options: [
            document.getElementById('lobbyOpt-0'),
            document.getElementById('lobbyOpt-1'),
            document.getElementById('lobbyOpt-2'),
        ],
        waiting: document.getElementById('lobbyWaiting'),
    };

    const endDom = {
        overlay: document.getElementById('endOverlay'),
        scoreValue: document.getElementById('endScoreValue'),
        hitsValue: document.getElementById('endHitsValue'),
        options: [
            document.getElementById('endOpt-0'),
            document.getElementById('endOpt-1'),
        ],
    };

    // Síntesis de voz
    function speak(texto) {
        if (!('speechSynthesis' in window)) return;
        const utter = new SpeechSynthesisUtterance(texto);
        utter.lang = 'es-ES';
        utter.rate = 1.1;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utter);
    }

    // Actualización del estado de conexión en HUD
    function setConnectionState(connected) {
        if (dom.statusDot) {
            dom.statusDot.className = 'status-dot ' + (connected ? 'connected' : '');
        }
        if (dom.statusText) dom.statusText.textContent = connected ? 'Conectado' : 'Desconectado';
    }

    function setGameState(texto) {
        if (dom.gameState) dom.gameState.textContent = texto;
    }

    function updateScoreHUD() {
        if (dom.playerScore) dom.playerScore.textContent = score;
        if (dom.playerHits) dom.playerHits.textContent = hits;
    }

    // LOBBY y SESIÓN — Gestión de estado

    function updateLobbySelection(index) {
        selectedOptionIndex = index;
        lobbyDom.options.forEach((opt, i) => {
            if (!opt) return;
            opt.classList.toggle('active', i === index);
        });
    }

    function setLobbyWaiting(ready) {
        if (!lobbyDom.waiting) return;
        if (ready) {
            lobbyDom.waiting.classList.add('ready');
            lobbyDom.waiting.innerHTML = '<span class="waiting-dot"></span> Controlador conectado';
        } else {
            lobbyDom.waiting.classList.remove('ready');
            lobbyDom.waiting.innerHTML = '<span class="waiting-dot"></span> Esperando controlador...';
        }
    }

    function showLobby() {
        if (lobbyDom.overlay) lobbyDom.overlay.style.display = 'flex';
        if (endDom.overlay) endDom.overlay.style.display = 'none';
        updateLobbySelection(selectedOptionIndex);
        setGameState('LOBBY');
    }

    function hideLobby() {
        if (lobbyDom.overlay) lobbyDom.overlay.style.display = 'none';
    }

    function updateEndSelection(index) {
        endOptionIndex = index;
        endDom.options.forEach((opt, i) => {
            if (!opt) return;
            opt.classList.toggle('active', i === index);
        });
    }

    function showEndScreen() {
        if (endDom.scoreValue) endDom.scoreValue.textContent = score;
        if (endDom.hitsValue) endDom.hitsValue.textContent = hits;
        updateEndSelection(endOptionIndex);
        if (endDom.overlay) endDom.overlay.style.display = 'flex';
        if (lobbyDom.overlay) lobbyDom.overlay.style.display = 'none';
        setGameState('FIN DE RONDA');
    }

    function applyDifficulty(diffKey) {
        currentDifficultyKey = diffKey || 'NORMAL';
    }

    function updateTimerHUD() {
        if (!dom.roundTimerValue) return;
        const mins = Math.floor(roundTimeLeft / 60);
        const secs = roundTimeLeft % 60;
        dom.roundTimerValue.textContent = mins + ':' + (secs < 10 ? '0' : '') + secs;
        if (roundTimeLeft <= 10) {
            dom.roundTimerValue.classList.add('urgent');
        } else {
            dom.roundTimerValue.classList.remove('urgent');
        }
    }

    function startRoundTimer() {
        roundTimeLeft = 60;
        updateTimerHUD();
        if (dom.roundTimerHUD) dom.roundTimerHUD.style.display = 'flex';
        clearInterval(roundTimer);
        roundTimer = setInterval(tickRoundTimer, 1000);
    }

    function tickRoundTimer() {
        if (gamePaused) return;
        roundTimeLeft--;
        updateTimerHUD();
        if (roundTimeLeft <= 0) {
            clearInterval(roundTimer);
            roundTimer = null;
            if (gameState === GAME_STATES.EN_JUEGO) endRound();
        }
    }

    function stopRoundTimer() {
        clearInterval(roundTimer);
        roundTimer = null;
        if (dom.roundTimerHUD) dom.roundTimerHUD.style.display = 'none';
    }

    function transitionToGame(diffKey) {
        applyDifficulty(diffKey || LOBBY_CONFIG.OPTIONS[selectedOptionIndex]);
        gameState = GAME_STATES.EN_JUEGO;
        score = 0;
        hits = 0;
        gamePaused = false;
        clearAllSpheres();
        updateScoreHUD();
        hideLobby();
        if (endDom.overlay) endDom.overlay.style.display = 'none';
        startSpawning();
        startRoundTimer();
        setGameState('EN JUEGO');
        if (socket) {
            socket.emit(SOCKET_EVENTS.GAME_STATE_CHANGE, {
                state: GAME_STATES.EN_JUEGO,
                difficulty: currentDifficultyKey,
            });
        }
    }

    function endRound() {
        gameState = GAME_STATES.FIN_DE_RONDA;
        gamePaused = true;
        stopSpawning();
        stopRoundTimer();
        clearAllSpheres();
        showEndScreen();
        if (socket) {
            socket.emit(SOCKET_EVENTS.GAME_OVER, {
                finalScore: score,
                reason: 'round_complete',
            });
            socket.emit(SOCKET_EVENTS.GAME_STATE_CHANGE, { state: GAME_STATES.FIN_DE_RONDA });
        }
    }

    function transitionToLobby() {
        gameState = GAME_STATES.LOBBY;
        score = 0;
        hits = 0;
        gamePaused = false;
        stopSpawning();
        stopRoundTimer();
        clearAllSpheres();
        updateScoreHUD();
        selectedOptionIndex = 1;
        endOptionIndex = 0;
        showLobby();
        if (socket) {
            socket.emit(SOCKET_EVENTS.GAME_STATE_CHANGE, { state: GAME_STATES.LOBBY });
        }
    }

    // THREE.JS — Configuración de la escena
    const canvas = document.getElementById('gameCanvas');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.shadowMap.enabled = true;

    const scene = new THREE.Scene();
    // Cielo del coliseo
    scene.background = new THREE.Color(0x87ceeb);
    scene.fog = new THREE.Fog(0x87ceeb, 35, 70);

    // Cámara perspectiva — FOV reducido para evitar distorsión lateral
    const camera = new THREE.PerspectiveCamera(
        60,
        window.innerWidth / window.innerHeight,
        0.1,
        100
    );
    camera.position.set(0, 0, 7);
    camera.lookAt(0, 0, 0);

    // Iluminación neutral
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
    scene.add(ambientLight);

    const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight.position.set(5, 10, 5);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 2048;
    dirLight.shadow.mapSize.height = 2048;
    scene.add(dirLight);

    // Luz azul suave
    const skyLight = new THREE.PointLight(0x4488ff, 0.6, 40);
    skyLight.position.set(4, 8, -3);
    scene.add(skyLight);

    // SUELO - Arena amarilla del coliseo
    const groundGeo = new THREE.CircleGeometry(28, 32);
    const groundMat = new THREE.MeshLambertMaterial({ color: 0xe8c84a });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -3.5;
    ground.receiveShadow = true;
    scene.add(ground);

    // La pared va desde el suelo hasta la mitad
    const colWallHeight = 7.5;
    const colWallY = -3.5 + colWallHeight / 2; // pared arranca desde el nuevo suelo

    // Pared interior marrón — misma altura que los pilares
    const coliseumWallMat = new THREE.MeshLambertMaterial({
        color: 0xc4a460,
        side: THREE.BackSide,
    });
    const coliseumWallGeo = new THREE.CylinderGeometry(25.5, 25.5, colWallHeight, 28, 1, true);
    const coliseumWall = new THREE.Mesh(coliseumWallGeo, coliseumWallMat);
    coliseumWall.position.y = colWallY;
    scene.add(coliseumWall);

    // Cielo
    const stepMat = new THREE.MeshBasicMaterial({ color: 0x87ceeb });
    const NUM_STEPS = 5;
    for (let s = 0; s < NUM_STEPS; s++) {
        const stepRadius = 26 + s * 1.6;
        const stepY = -3.5 + colWallHeight + s * 1.1;
        const stepGeo = new THREE.CylinderGeometry(stepRadius + 1.5, stepRadius, 1.1, 28, 1, false);
        const step = new THREE.Mesh(stepGeo, stepMat);
        step.position.y = stepY;
        scene.add(step);
    }

    // Pilares del coliseo
    const pillarMat = new THREE.MeshLambertMaterial({ color: 0x888888 });
    const NUM_PILLARS = 10;
    for (let i = 0; i < NUM_PILLARS; i++) {
        const angle = (i / NUM_PILLARS) * Math.PI * 2;
        const pillarGeo = new THREE.CylinderGeometry(1.0, 1.1, colWallHeight, 12);
        const pillar = new THREE.Mesh(pillarGeo, pillarMat);
        pillar.position.set(Math.cos(angle) * 25.3, colWallY, Math.sin(angle) * 25.3);
        pillar.castShadow = true;
        scene.add(pillar);
    }

    // ESPADA — geometría propia, sin modelos externos. La hoja va de y=0 a y=3.5,
    // el mismo segmento que usa checkCollision().
    const swordGroup = new THREE.Group();
    // Posición inicial centrada en el rango de movimiento
    const swordCenterY = (SWORD_CONFIG.Y_MAX + SWORD_CONFIG.Y_MIN) / 2;
    swordGroup.position.set(0, swordCenterY, 0);
    scene.add(swordGroup);

    function addSwordPart(geometry, color, y, scaleZ) {
        const part = new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({ color, shininess: 120, flatShading: true }));
        part.position.y = y;
        part.scale.z = scaleZ;
        part.castShadow = true;
        swordGroup.add(part);
    }
    addSwordPart(new THREE.CylinderGeometry(0.16, 0.2, 3.0, 4), 0xdfe6f0, 1.5, 0.35);   // hoja
    addSwordPart(new THREE.CylinderGeometry(0, 0.16, 0.5, 4), 0xdfe6f0, 3.25, 0.35);    // punta
    addSwordPart(new THREE.BoxGeometry(1.1, 0.14, 0.24), 0xc9a227, -0.05, 1);           // guarda
    addSwordPart(new THREE.CylinderGeometry(0.09, 0.09, 0.75, 12), 0x5a3a22, -0.48, 1); // mango
    addSwordPart(new THREE.SphereGeometry(0.14, 12, 12), 0xc9a227, -0.92, 1);           // pomo

    // SISTEMA MULTI-ESFERA
    const sphereGeoCache = {};  // cache de geometrías por escala

    function getSphereGeo(scale) {
        const key = scale.toFixed(2);
        if (!sphereGeoCache[key]) {
            sphereGeoCache[key] = new THREE.SphereGeometry(BASE_SPHERE_RADIUS * scale, 24, 24);
        }
        return sphereGeoCache[key];
    }

    // Material especial para esfera mágica
    function createSphereMaterial(sphereType) {
        if (sphereType.key === 'MAGIC') {
            return new THREE.MeshPhongMaterial({
                color: sphereType.color,
                emissive: new THREE.Color(0x8833cc),
                emissiveIntensity: 1.0,
                shininess: 200,
                specular: new THREE.Color(0xcc88ff),
                transparent: true,
                opacity: 0.92,
            });
        }
        return new THREE.MeshPhongMaterial({
            color: sphereType.color,
            emissive: sphereType.emissive,
            shininess: 80,
        });
    }

    // Partículas de aura para esfera mágica
    const MAGIC_AURA_COUNT = 12;
    function createMagicAura(entry) {
        const auraParticles = [];
        for (let i = 0; i < MAGIC_AURA_COUNT; i++) {
            const pGeo = new THREE.SphereGeometry(0.06 + Math.random() * 0.05, 4, 4);
            const pMat = new THREE.MeshBasicMaterial({
                color: (i % 3 === 0) ? 0xff88ff : (i % 3 === 1) ? 0xaa44ff : 0xffffff,
                transparent: true,
                opacity: 0.7 + Math.random() * 0.3,
            });
            const p = new THREE.Mesh(pGeo, pMat);
            p.userData.orbitAngle = (i / MAGIC_AURA_COUNT) * Math.PI * 2;
            p.userData.orbitSpeed = 0.04 + Math.random() * 0.03;
            p.userData.orbitRadius = 0.55 + Math.random() * 0.3;
            p.userData.orbitTilt = Math.random() * Math.PI;
            scene.add(p);
            auraParticles.push(p);
        }
        entry.auraParticles = auraParticles;
    }

    // Selección de esfera aleatoria por probabilidades
    function pickSphereType() {
        const cfg = DIFFICULTY_CONFIG[currentDifficultyKey] || DIFFICULTY_CONFIG.NORMAL;
        const weights = cfg.spawnWeights;
        const r = Math.random();
        let acc = 0;
        for (const key in weights) {
            acc += weights[key];
            if (r <= acc) return SPHERE_TYPES[key];
        }
        return SPHERE_TYPES.GREEN;
    }

    function createSphereEntry(sphereType) {
        const geo = getSphereGeo(sphereType.scale);
        const mat = createSphereMaterial(sphereType);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(
            (Math.random() - 0.5) * 11,
            Math.random() * 3.0 + 0.2,
            0
        );
        mesh.scale.set(0, 0, 0);
        mesh.visible = true;
        scene.add(mesh);

        // Partículas
        const particles = [];
        for (let i = 0; i < PARTICLE_COUNT_PER; i++) {
            const pGeo = new THREE.SphereGeometry(0.08, 4, 4);
            const pMat = new THREE.MeshBasicMaterial({
                color: sphereType.color,
                transparent: true,
            });
            const p = new THREE.Mesh(pGeo, pMat);
            p.visible = false;
            p.userData.dir = new THREE.Vector3(
                (Math.random() - 0.5) * 2,
                (Math.random() - 0.5) * 2,
                (Math.random() - 0.5) * 2
            ).normalize();
            scene.add(p);
            particles.push(p);
        }

        const entry = {
            mesh: mesh,
            type: sphereType,
            spawnedAt: Date.now(),
            spawning: true,
            spawnProgress: 0,
            exploding: false,
            explosionProgress: 0,
            particles: particles,
            auraParticles: [],
            dead: false,
            despawnRemaining: sphereType.despawnTime,
            despawnStartedAt: Date.now(),
            despawnTimer: setTimeout(function () {
                // Tiempo agotado → desaparecer silenciosamente
                removeSphereEntry(entry);
            }, sphereType.despawnTime),
        };

        activeSpheres.push(entry);
        if (sphereType.key === 'MAGIC') createMagicAura(entry);
        updateSphereCountHUD();
        return entry;
    }

    function removeSphereEntry(entry) {
        if (entry.dead) return;
        entry.dead = true;
        clearTimeout(entry.despawnTimer);
        scene.remove(entry.mesh);
        entry.mesh.geometry.dispose();
        entry.mesh.material.dispose();
        entry.particles.forEach(function (p) {
            scene.remove(p);
            p.geometry.dispose();
            p.material.dispose();
        });
        if (entry.auraParticles) {
            entry.auraParticles.forEach(function (p) {
                scene.remove(p);
                p.geometry.dispose();
                p.material.dispose();
            });
        }
        const idx = activeSpheres.indexOf(entry);
        if (idx !== -1) activeSpheres.splice(idx, 1);
        updateSphereCountHUD();
    }

    function clearAllSpheres() {
        while (activeSpheres.length > 0) {
            removeSphereEntry(activeSpheres[0]);
        }
    }

    function startSpawning() {
        stopSpawning();
        if (!gamePaused) createSphereEntry(pickSphereType());
        const cfg = DIFFICULTY_CONFIG[currentDifficultyKey] || DIFFICULTY_CONFIG.NORMAL;
        spawnTimer = setInterval(function () {
            if (gamePaused || gameState !== GAME_STATES.EN_JUEGO) return;
            createSphereEntry(pickSphereType());
        }, cfg.spawnInterval);
    }

    function stopSpawning() {
        if (spawnTimer) {
            clearInterval(spawnTimer);
            spawnTimer = null;
        }
    }

    function pauseGame() {
        gamePaused = true;
        // Detener contador regresivo
        clearInterval(roundTimer);
        roundTimer = null;
        // Detener aparición de nuevas esferas
        clearInterval(spawnTimer);
        spawnTimer = null;
        // Congelar timers de desaparición de esferas existentes
        pauseAllDespawnTimers();
        setGameState('PAUSA');
    }

    function resumeGame() {
        gamePaused = false;
        // Reanudar contador desde donde se quedó
        clearInterval(roundTimer);
        roundTimer = setInterval(tickRoundTimer, 1000);
        // Reanudar spawner
        const cfg = DIFFICULTY_CONFIG[currentDifficultyKey] || DIFFICULTY_CONFIG.NORMAL;
        clearInterval(spawnTimer);
        spawnTimer = setInterval(function () {
            if (gamePaused || gameState !== GAME_STATES.EN_JUEGO) return;
            createSphereEntry(pickSphereType());
        }, cfg.spawnInterval);
        // Reanudar timers de desaparición
        resumeAllDespawnTimers();
        setGameState('EN JUEGO');
    }

    function pauseAllDespawnTimers() {
        const now = Date.now();
        activeSpheres.forEach(function (e) {
            if (e.dead || e.exploding) return;
            clearTimeout(e.despawnTimer);
            e.despawnTimer = null;
            e.despawnRemaining = Math.max(0, e.despawnRemaining - (now - e.despawnStartedAt));
        });
    }

    function resumeAllDespawnTimers() {
        const now = Date.now();
        activeSpheres.forEach(function (e) {
            if (e.dead || e.exploding || e.despawnRemaining <= 0) return;
            e.despawnStartedAt = now;
            e.despawnTimer = setTimeout(function () {
                removeSphereEntry(e);
            }, e.despawnRemaining);
        });
    }

    function updateSphereCountHUD() {
        if (dom.sphereCount) dom.sphereCount.textContent = activeSpheres.filter(function (e) { return !e.dead; }).length;
    }

    // Animaciones de spawn y explosión
    function updateAllSpheres() {
        for (let i = activeSpheres.length - 1; i >= 0; i--) {
            const e = activeSpheres[i];
            if (e.dead) continue;

            // Spawn animation
            if (e.spawning) {
                e.spawnProgress++;
                const t = e.spawnProgress / SPAWN_DURATION;
                const eased = 1 - Math.pow(1 - Math.min(t, 1), 3);
                const s = eased;
                e.mesh.scale.set(s, s, s);
                if (e.spawnProgress >= SPAWN_DURATION) {
                    e.mesh.scale.set(1, 1, 1);
                    e.spawning = false;
                }
            }

            // Esfera mágica — pulso + aura orbital
            if (e.type.key === 'MAGIC' && !e.exploding) {
                const t = Date.now() * 0.001;
                const pulse = 0.7 + Math.sin(t * 6) * 0.3;
                e.mesh.material.emissiveIntensity = pulse;
                e.mesh.material.opacity = 0.75 + Math.sin(t * 4) * 0.2;
                // Orbitar partículas de aura
                if (e.auraParticles) {
                    e.auraParticles.forEach(function (p) {
                        p.userData.orbitAngle += p.userData.orbitSpeed;
                        const a = p.userData.orbitAngle;
                        const r = p.userData.orbitRadius;
                        const tilt = p.userData.orbitTilt;
                        p.position.set(
                            e.mesh.position.x + r * Math.cos(a),
                            e.mesh.position.y + r * Math.sin(a) * Math.sin(tilt),
                            e.mesh.position.z + r * Math.sin(a) * Math.cos(tilt)
                        );
                        p.material.opacity = 0.5 + Math.sin(a * 2 + t * 5) * 0.4;
                        p.visible = !e.spawning && !e.dead;
                    });
                }
            }

            // Rotación
            if (!e.exploding) {
                e.mesh.rotation.y += 0.012;
                e.mesh.rotation.x += 0.006;
            }

            // Animación de explosión
            if (e.exploding) {
                e.explosionProgress++;
                const t = e.explosionProgress / EXPLOSION_DURATION;
                const s = 1 - t;
                e.mesh.scale.set(s, s, s);
                e.particles.forEach(function (p) {
                    p.position.addScaledVector(p.userData.dir, 0.18);
                    p.material.opacity = 1 - t;
                });
                if (e.explosionProgress >= EXPLOSION_DURATION) {
                    removeSphereEntry(e);
                }
            }
        }
    }

    function startSphereExplosion(entry) {
        entry.exploding = true;
        entry.explosionProgress = 0;
        clearTimeout(entry.despawnTimer);
        entry.particles.forEach(function (p) {
            p.position.copy(entry.mesh.position);
            p.visible = true;
            p.material.opacity = 1;
        });
    }

    // Detección de colisión con Raycaster
    const raycaster = new THREE.Raycaster();

    function checkCollision() {
        if (!controllerConnected || gamePaused) return;
        if (gameState !== GAME_STATES.EN_JUEGO) return;

        const base = new THREE.Vector3(0, 0, 0);
        base.applyMatrix4(swordGroup.matrixWorld);
        const tip = new THREE.Vector3(0, 3.5, 0);
        tip.applyMatrix4(swordGroup.matrixWorld);
        const bladeDir = tip.clone().sub(base).normalize();
        const bladeLength = base.distanceTo(tip);

        raycaster.set(base, bladeDir);
        raycaster.far = bladeLength + COLLISION_CONFIG.MAX_HIT_DISTANCE;

        const meshList = [];
        const meshToEntry = new Map();
        for (let i = 0; i < activeSpheres.length; i++) {
            const e = activeSpheres[i];
            if (e.dead || e.spawning || e.exploding) continue;
            meshList.push(e.mesh);
            meshToEntry.set(e.mesh, e);
        }

        if (meshList.length === 0) return;

        const intersects = raycaster.intersectObjects(meshList);

        for (let i = 0; i < intersects.length; i++) {
            const entry = meshToEntry.get(intersects[i].object);
            if (!entry || entry.dead || entry.exploding) continue;
            if (currentVelocity < entry.type.velocityThreshold) continue;

            // Hit
            score += entry.type.points;
            hits++;
            updateScoreHUD();
            startSphereExplosion(entry);
            speak('¡' + entry.type.label + '!');

            if (socket) {
                pingStart = Date.now();
                socket.emit(SOCKET_EVENTS.GAME_REPORT_HIT, {
                    velocity: currentVelocity,
                    sphereType: entry.type.key,
                    points: entry.type.points,
                    timestamp: Date.now(),
                });
            }
            break;
        }
    }

    // ---------- POSE TRACKING (MediaPipe PoseLandmarker) ----------

    async function initPoseTracking() {
        if (!window._mediapipeReady) return;
        const result = await window._mediapipeReady;
        if (!result) {
            console.log('[Pose] MediaPipe no disponible, usando sensores del móvil');
            return;
        }

        poseLandmarker = result;

        const video = document.getElementById('webcamVideo');
        const canvas = document.getElementById('poseCanvas');
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { width: 640, height: 480, facingMode: 'user' }
            });
            video.srcObject = stream;
            await new Promise(function (r) { video.onloadedmetadata = r; });
            await video.play();

            canvas.width = 640;
            canvas.height = 480;
            if (canvas.classList) canvas.classList.add('active');

            poseActive = true;
            console.log('[Pose] Tracking postural activo con webcam');
            requestAnimationFrame(detectPose);
        } catch (e) {
            console.warn('[Pose] No se pudo acceder a la webcam:', e);
        }
    }

    function detectPose() {
        if (!poseActive || !poseLandmarker) return;

        const video = document.getElementById('webcamVideo');
        if (video.currentTime === lastVideoTime) {
            requestAnimationFrame(detectPose);
            return;
        }
        lastVideoTime = video.currentTime;

        let results;
        try {
            results = poseLandmarker.detectForVideo(video, performance.now());
        } catch (_e) {
            requestAnimationFrame(detectPose);
            return;
        }

        if (results.landmarks && results.landmarks.length > 0) {
            const lm = results.landmarks[0];
            const wrist    = lm[16]; // muñeca derecha
            const elbow    = lm[14]; // codo derecho
            const shoulder = lm[12]; // hombro derecho

            // Coordenadas espejadas (la webcam se ve como un espejo)
            const mx = 1 - wrist.x;

            // Normalizar a rango -1…1 centrado
            const normX = (mx - 0.5) * 2;
            const normY = -(wrist.y - 0.5) * 2; // arriba = positivo

            // Mapear a las mismas unidades que los sensores del móvil
            currentAngle = normX * SWORD_CONFIG.GAMMA_RANGE;
            currentPitch = -normY * SWORD_CONFIG.BETA_RANGE;

            // Velocidad de la muñeca (para detección de golpe sin móvil)
            if (prevWristPos) {
                const dx = mx - prevWristPos.x;
                const dy = wrist.y - prevWristPos.y;
                const poseVel = Math.sqrt(dx * dx + dy * dy) * POSE_VELOCITY_SCALE;
                currentVelocity = Math.max(currentVelocity, poseVel);
            }
            prevWristPos = { x: mx, y: wrist.y };

            // Dibujar preview
            drawPosePreview(lm);
        }

        // Decaimiento suave de velocidad entre frames
        currentVelocity *= 0.92;

        requestAnimationFrame(detectPose);
    }

    function drawPosePreview(landmarks) {
        const canvas = document.getElementById('poseCanvas');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        const video = document.getElementById('webcamVideo');

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Dibujar webcam espejada
        ctx.save();
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        ctx.restore();

        // Puntos clave del brazo derecho: hombro(12), codo(14), muñeca(16)
        const keyIdx = [12, 14, 16];
        const colors = ['#ff4444', '#ffaa00', '#00ff88'];

        // Líneas del brazo
        ctx.strokeStyle = '#00ff88';
        ctx.lineWidth = 3;
        for (let i = 0; i < keyIdx.length - 1; i++) {
            const a = landmarks[keyIdx[i]];
            const b = landmarks[keyIdx[i + 1]];
            ctx.beginPath();
            ctx.moveTo((1 - a.x) * canvas.width, a.y * canvas.height);
            ctx.lineTo((1 - b.x) * canvas.width, b.y * canvas.height);
            ctx.stroke();
        }

        // Círculos en cada punto
        for (let i = 0; i < keyIdx.length; i++) {
            const pt = landmarks[keyIdx[i]];
            const px = (1 - pt.x) * canvas.width;
            const py = pt.y * canvas.height;
            ctx.beginPath();
            ctx.arc(px, py, 6, 0, Math.PI * 2);
            ctx.fillStyle = colors[i];
            ctx.fill();
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 2;
            ctx.stroke();
        }
    }

    // Resize handler
    window.addEventListener('resize', () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    });

    // Loop de animación
    function animate() {
        requestAnimationFrame(animate);

        if (!gamePaused) {
            // --- CONTROL DE LA ESPADA ---
            // Mapeo: gamma (angle) → posición X
            const normX = Math.max(-1, Math.min(1, currentAngle / SWORD_CONFIG.GAMMA_RANGE));
            const targetX = normX * SWORD_CONFIG.X_MAX;

            // Mapeo: beta (pitch) → posición Y
            // Pitch negativo = inclinación hacia delante = espada sube
            const normY = Math.max(-1, Math.min(1, -currentPitch / SWORD_CONFIG.BETA_RANGE));
            const centerY = (SWORD_CONFIG.Y_MAX + SWORD_CONFIG.Y_MIN) / 2;
            const rangeY = (SWORD_CONFIG.Y_MAX - SWORD_CONFIG.Y_MIN) / 2;
            const targetY = centerY + normY * rangeY;

            // Interpolación suave de posición (lerp)
            swordGroup.position.x += (targetX - swordGroup.position.x) * SWORD_CONFIG.POSITION_LERP;
            swordGroup.position.y += (targetY - swordGroup.position.y) * SWORD_CONFIG.POSITION_LERP;

            // Rotación Z proporcional a la inclinación lateral
            const targetRotZ = -normX * SWORD_CONFIG.ROTATION_SCALE;
            swordGroup.rotation.z += (targetRotZ - swordGroup.rotation.z) * SWORD_CONFIG.ROTATION_LERP;

            // Actualizar todas las esferas (spawn, rotación, explosión, magic pulse)
            updateAllSpheres();

            // Detección de colisión
            checkCollision();
        }

        // FPS
        frameCount++;
        const now = performance.now();
        if (now - lastFpsCheck >= 1000) {
            if (dom.fpsValue) dom.fpsValue.textContent = frameCount;
            frameCount = 0;
            lastFpsCheck = now;
        }

        renderer.render(scene, camera);
    }

    // Socket.IO
    let socket = null;

    function initSocket() {
        socket = io({
            query: {
                role: CLIENT_ROLES.GAME,
                room: 'game-1',
            },
            reconnectionDelay: 1000,
            reconnectionAttempts: Infinity,
        });

        socket.on('connect', () => {
            setConnectionState(true);
            // No sobrescribir el estado del lobby al reconectar
            if (gameState === GAME_STATES.LOBBY) {
                setGameState('LOBBY');
            }
            socket.emit(SOCKET_EVENTS.GAME_CONNECT, {
                role: CLIENT_ROLES.GAME,
                room: 'game-1',
            });
        });

        socket.on('disconnect', () => {
            setConnectionState(false);
            setGameState('SIN CONEXIÓN');
            controllerConnected = false;
        });

        socket.on(SOCKET_EVENTS.GAME_CONNECTED, (_data) => {
        });

        socket.on(SOCKET_EVENTS.GAME_CONTROLLER_JOINED, (_data) => {
            controllerConnected = true;
            setLobbyWaiting(true);
            // El móvil arranca en LOBBY: se le envía el estado real de la partida
            socket.emit(SOCKET_EVENTS.GAME_STATE_CHANGE, { state: gameState, difficulty: currentDifficultyKey });
            if (pausedByDisconnect && gameState === GAME_STATES.EN_JUEGO) resumeGame();
            pausedByDisconnect = false;
        });

        // Ambos clientes conectados → el servidor confirma que la sala está lista
        socket.on(SOCKET_EVENTS.GAME_READY, (_data) => {
            controllerConnected = true;
            setLobbyWaiting(true);
        });

        // Navegación de lobby: opción resaltada
        socket.on(SOCKET_EVENTS.GAME_LOBBY_NAVIGATE, (data) => {
            if (gameState === GAME_STATES.LOBBY) {
                const idx = data.optionIndex;
                if (idx !== selectedOptionIndex) updateLobbySelection(idx);
            } else if (gameState === GAME_STATES.FIN_DE_RONDA) {
                const idx = data.optionIndex;
                if (idx !== endOptionIndex) updateEndSelection(idx);
            }
        });

        // Selección de dificultad en lobby / acción en fin de ronda
        socket.on(SOCKET_EVENTS.GAME_LOBBY_SELECT, (data) => {
            if (gameState === GAME_STATES.LOBBY) {
                transitionToGame(data.difficulty);
            } else if (gameState === GAME_STATES.FIN_DE_RONDA) {
                if (data.optionIndex === 0) {
                    // Repetir: misma dificultad
                    transitionToGame(currentDifficultyKey);
                } else {
                    // Menú: volver al lobby
                    transitionToLobby();
                }
            }
        });

        // Desconexión del otro cliente
        socket.on(SOCKET_EVENTS.PLAYER_DISCONNECTED, (_data) => {
            controllerConnected = false;
            setLobbyWaiting(false);
            if (gameState === GAME_STATES.EN_JUEGO && !gamePaused) {
                pauseGame();
                pausedByDisconnect = true;
                setGameState('ESPERANDO...');
            }
        });

        // Movimiento del controlador → actualizar variables
        socket.on(SOCKET_EVENTS.GAME_ENEMY_MOVEMENT, (data) => {
            // Si pose tracking activo, la posición viene de la webcam
            if (!poseActive) {
                if (data.angle !== undefined) currentAngle = data.angle;
                if (data.pitch !== undefined) currentPitch = data.pitch;
            }
            // Con cámara se combina con la velocidad de la muñeca, que decae en detectPose().
            // Sin cámara se usa el valor recibido: con Math.max nunca volvía a bajar.
            if (data.velocity !== undefined) {
                currentVelocity = poseActive ? Math.max(currentVelocity, data.velocity) : data.velocity;
            }
        });

        // Hit confirmado por el servidor
        socket.on(SOCKET_EVENTS.GAME_ENEMY_HIT, (_data) => {
            if (gameState !== GAME_STATES.EN_JUEGO) return;
            // Latencia
            if (pingStart > 0 && dom.pingValue) {
                dom.pingValue.textContent = (Date.now() - pingStart) + 'ms';
                pingStart = 0;
            }
        });

        // Pausa desde el controlador
        socket.on(SOCKET_EVENTS.CONTROLLER_PAUSE, (data) => {
            if (gameState !== GAME_STATES.EN_JUEGO) return;
            const shouldPause = !!(data && data.paused);
            if (shouldPause && !gamePaused) {
                pauseGame();
            } else if (!shouldPause && gamePaused) {
                resumeGame();
            }
        });

        // Reiniciar juego
        socket.on(SOCKET_EVENTS.GAME_RESET, (_data) => {
            transitionToLobby();
        });

        // Fin de partida enviado por el propio game
        socket.on(SOCKET_EVENTS.GAME_OVER, (_data) => {
        });

        // Relay del estado del juego hacia el controlador
        socket.on(SOCKET_EVENTS.GAME_STATE_CHANGE, (_data) => {
        });
    }

    // Bootstrap
    function init() {
        setConnectionState(false);
        setGameState('LOBBY');
        showLobby();
        setLobbyWaiting(false);
        initSocket();
        initPoseTracking();
        animate();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
