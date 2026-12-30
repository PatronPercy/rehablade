/**
 * CONTROLLER.JS - Cliente del Controlador Móvil
 *
 * Responsabilidades:
 * - Conexión Socket.IO con el servidor
 * - Captura de sensores: DeviceMotion (acelerómetro) + DeviceOrientation (giroscópio)
 * - Detección de gestos de slash
 * - Reconocimiento de voz (SpeechRecognition)
 * - Vibración háptica al recibir un hit confirmado
 * - Navegación espacial del lobby con inclinación
 * - Selección de dificultad / acción final con sacudida
 * - Confirmación de salida por voz
 */

(function () {
    'use strict';

    // Constantes locales (del módulo compartido)
    const {
        SOCKET_EVENTS,
        MOVEMENT_CONFIG,
        CLIENT_ROLES,
        GAME_STATES,
        LOBBY_CONFIG,
    } = window.REHABLADE_CONSTANTS;

    // Estado global del controlador
    let socket = null;
    let isPaused = false;
    let isVoiceActive = false;

    // Estado de la sesión
    let currentGameState = GAME_STATES.LOBBY;  // sincronizado con el game
    let pendingExit = false;                    // confirmación de salida
    let exitConfirmTimeout = null;              // timer de 5s

    // Datos de sensores
    let currentAngle = 0;       // event.gamma — inclinación lateral (°)
    let currentPitch = 0;       // event.beta  — inclinación adelante/atrás (°)
    let currentVelocity = 0;    // magnitud de aceleración (g)
    let angleOffset = 0;        // offset de calibración gamma
    let pitchOffset = 0;        // offset de calibración beta
    let angleBuffer = [];       // suavizado gamma
    let pitchBuffer = [];       // suavizado beta
    let velocityBuffer = [];

    // Estadísticas
    let hitsCount = 0;
    let scoreCount = 0;
    let sendCount = 0;
    let lastFreqCheck = Date.now();

    // Referencias a elementos del DOM
    const dom = {
        connectionStatus: document.getElementById('connectionStatus'),
        playerId: document.getElementById('playerId'),
        roomName: document.getElementById('roomName'),
        angleValue: document.getElementById('angleValue'),
        angleBar: document.getElementById('angleBar'),
        velocityValue: document.getElementById('velocityValue'),
        velocityBar: document.getElementById('velocityBar'),
        frequencyValue: document.getElementById('frequencyValue'),
        pauseBtn: document.getElementById('pauseBtn'),
        calibrateBtn: document.getElementById('calibrateBtn'),
        voiceBtn: document.getElementById('voiceBtn'),
        exitBtn: document.getElementById('exitBtn'),
        hits: document.getElementById('hits'),
        score: document.getElementById('score'),
        ping: document.getElementById('ping'),
        battery: document.getElementById('battery'),
        messageBox: document.getElementById('messageBox'),
    };

    // Síntesis de voz (SpeechSynthesis)
    function speak(texto) {
        if (!('speechSynthesis' in window)) return;
        const utter = new SpeechSynthesisUtterance(texto);
        utter.lang = 'es-ES';
        utter.rate = 1.1;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utter);
    }

    // Mensajes en pantalla
    function showMessage(texto, tipo = 'info') {
        if (!dom.messageBox) return;
        dom.messageBox.textContent = texto;
        dom.messageBox.className = 'message-box message-' + tipo;
        clearTimeout(dom.messageBox._timeout);
        dom.messageBox._timeout = setTimeout(() => {
            dom.messageBox.textContent = '';
            dom.messageBox.className = 'message-box';
        }, 3000);
    }

    // Actualización del estado de conexión en UI
    function setConnectionState(connected) {
        if (!dom.connectionStatus) return;
        if (connected) {
            dom.connectionStatus.innerHTML =
                '<span class="status-dot connected"></span> Conectado';
        } else {
            dom.connectionStatus.innerHTML =
                '<span class="status-dot disconnected"></span> Desconectado';
        }
    }

    // Suavizado de señal (media del buffer)
    function smoothedValue(buffer, newVal) {
        buffer.push(newVal);
        if (buffer.length > MOVEMENT_CONFIG.BUFFER_SIZE) buffer.shift();
        return buffer.reduce((a, b) => a + b, 0) / buffer.length;
    }

    // Actualización de barras de sensor en UI
    function updateSensorUI(angle, velocity) {
        if (dom.angleValue) dom.angleValue.textContent = angle.toFixed(1) + '°';
        if (dom.velocityValue) dom.velocityValue.textContent = velocity.toFixed(2) + 'g';

        // Barra de ángulo: -90° → 0%, 0° → 50%, +90° → 100%
        if (dom.angleBar) {
            const pct = Math.min(100, Math.max(0, ((angle + 90) / 180) * 100));
            dom.angleBar.style.width = pct + '%';
        }

        // Barra de velocidad: 0g → 0%, 10g → 100%
        if (dom.velocityBar) {
            const pct = Math.min(100, (velocity / MOVEMENT_CONFIG.VELOCITY_MAX) * 100);
            dom.velocityBar.style.width = pct + '%';
            // Rojo si supera el umbral de golpe
            dom.velocityBar.style.backgroundColor =
                velocity >= 1.0 ? '#e74c3c' : '#f39c12';
        }
    }

    // DeviceOrientation → ángulo lateral (gamma) + pitch (beta)
    function onDeviceOrientation(event) {
        if (isPaused) return;
        if (event.gamma !== null) {
            const rawAngle = event.gamma - angleOffset;
            currentAngle = smoothedValue(angleBuffer, rawAngle);
        }
        if (event.beta !== null) {
            const rawPitch = event.beta - pitchOffset;
            currentPitch = smoothedValue(pitchBuffer, rawPitch);
        }
    }

    // DeviceMotion → velocidad (magnitud aceleración)
    function onDeviceMotion(event) {
        if (isPaused) return;
        const acc = event.accelerationIncludingGravity || event.acceleration;
        if (!acc) return;
        const ax = acc.x || 0;
        const ay = acc.y || 0;
        const az = acc.z || 0;
        const mag = Math.sqrt(ax * ax + ay * ay + az * az) / 9.81; // en g
        currentVelocity = smoothedValue(velocityBuffer, mag);
    }

    // Solicitar permisos de sensores
    function requestSensorPermissions(callback) {
        const needsPermission =
            typeof DeviceMotionEvent !== 'undefined' &&
            typeof DeviceMotionEvent.requestPermission === 'function';

        if (needsPermission) {
            DeviceMotionEvent.requestPermission()
                .then((state) => {
                    if (state === 'granted') {
                        DeviceOrientationEvent.requestPermission()
                            .then((s) => {
                                if (s === 'granted') callback();
                                else showMessage('Permiso de orientación denegado', 'error');
                            })
                            .catch(() => callback()); // intentar de todos modos
                    } else {
                        showMessage('Permiso de movimiento denegado', 'error');
                    }
                })
                .catch(() => showMessage('Error al pedir permisos', 'error'));
        } else {
            // Navegador que no requiere permiso explícito
            callback();
        }
    }

    // Activar sensores
    function activateSensors() {
        window.addEventListener('deviceorientation', onDeviceOrientation, true);
        window.addEventListener('devicemotion', onDeviceMotion, true);
        // Auto-calibración tras estabilizar sensores (captura posición de reposo como centro)
        setTimeout(() => {
            angleOffset = (angleBuffer.length > 0
                ? angleBuffer[angleBuffer.length - 1] + angleOffset : 0);
            pitchOffset = (pitchBuffer.length > 0
                ? pitchBuffer[pitchBuffer.length - 1] + pitchOffset : 0);
            angleBuffer = [];
            pitchBuffer = [];
            showMessage('Sensores calibrados automáticamente', 'info');
        }, 600);
    }

    // Bucle de envío de movimiento
    function startSendLoop() {
        setInterval(() => {
            if (!socket || !socket.connected || isPaused) return;

            const angle = Math.max(
                MOVEMENT_CONFIG.ANGLE_MIN,
                Math.min(MOVEMENT_CONFIG.ANGLE_MAX, currentAngle)
            );
            const pitch = Math.max(
                MOVEMENT_CONFIG.PITCH_MIN,
                Math.min(MOVEMENT_CONFIG.PITCH_MAX, currentPitch)
            );
            const velocity = Math.max(
                MOVEMENT_CONFIG.VELOCITY_MIN,
                Math.min(MOVEMENT_CONFIG.VELOCITY_MAX, currentVelocity)
            );

            socket.emit(SOCKET_EVENTS.CONTROLLER_MOVEMENT, {
                angle,
                pitch,
                velocity,
                timestamp: Date.now(),
            });

            // Actualizar UI siempre (incluso en lobby para que las barras se muevan)
            updateSensorUI(angle, velocity);

            // Frecuencia de envío
            sendCount++;
            const now = Date.now();
            if (now - lastFreqCheck >= 1000) {
                if (dom.frequencyValue) dom.frequencyValue.textContent = sendCount + ' Hz';
                sendCount = 0;
                lastFreqCheck = now;
            }

            // Detección de selección en lobby / fin de ronda
            checkLobbySelect();
        }, MOVEMENT_CONFIG.SEND_INTERVAL);
    }

    // Batería
    function startBatteryMonitor() {
        if (!navigator.getBattery) return;
        navigator.getBattery().then((battery) => {
            const update = () => {
                if (dom.battery) {
                    dom.battery.textContent = Math.round(battery.level * 100) + '%';
                }
            };
            update();
            battery.addEventListener('levelchange', update);
        });
    }

    // LOBBY — Navegación espacial
    // Calcular qué opción corresponde al ángulo actual
    function getLobbyOptionFromAngle(angle) {
        const [left, right] = LOBBY_CONFIG.ANGLE_THRESHOLDS;
        if (angle < left) return 0;    // Fácil
        if (angle > right) return 2;   // Difícil
        return 1;                      // Normal
    }

    // Índice actualmente enviado (evitar spam de cambios iguales)
    let lastSentOptionIndex = -1;

    function startLobbyNavLoop() {
        setInterval(() => {
            if (!socket || !socket.connected) return;
            if (currentGameState !== GAME_STATES.LOBBY &&
                currentGameState !== GAME_STATES.FIN_DE_RONDA) return;

            const optionIndex = (currentGameState === GAME_STATES.LOBBY)
                ? getLobbyOptionFromAngle(currentAngle)
                : (currentAngle < 0 ? 0 : 1); // En fin de ronda: izq=Repetir, der=Menú

            if (optionIndex !== lastSentOptionIndex) {
                lastSentOptionIndex = optionIndex;
                socket.emit(SOCKET_EVENTS.LOBBY_NAVIGATE, { optionIndex });
            }
        }, LOBBY_CONFIG.NAVIGATE_INTERVAL);
    }

    // Detectar sacudida para seleccionar en lobby / fin de ronda
    let lobbySelectCooldown = false;
    let selectAllowedAt = 0; // margen para ver el resultado antes de elegir

    function checkLobbySelect() {
        if (currentGameState !== GAME_STATES.LOBBY &&
            currentGameState !== GAME_STATES.FIN_DE_RONDA) return;
        if (lobbySelectCooldown || Date.now() < selectAllowedAt) return;
        if (currentVelocity < LOBBY_CONFIG.SELECT_VELOCITY) return;

        lobbySelectCooldown = true;
        setTimeout(() => { lobbySelectCooldown = false; }, 1500);

        const optionIndex = (currentGameState === GAME_STATES.LOBBY)
            ? getLobbyOptionFromAngle(currentAngle)
            : (currentAngle < 0 ? 0 : 1);

        const diffKeys = LOBBY_CONFIG.OPTIONS;
        const difficulty = diffKeys[optionIndex] || 'NORMAL';

        socket.emit(SOCKET_EVENTS.LOBBY_SELECT, { optionIndex, difficulty });

        if (navigator.vibrate) navigator.vibrate([100, 50, 100]);
        showMessage('¡Seleccionado!', 'info');
    }

    // Reconocimiento de voz (SpeechRecognition)
    let recognition = null;

    function initSpeechRecognition() {
        const SpeechRecognition =
            window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) {
            showMessage('Reconocimiento de voz no soportado', 'error');
            if (dom.voiceBtn) dom.voiceBtn.disabled = true;
            return;
        }

        recognition = new SpeechRecognition();
        recognition.lang = 'es-ES';
        recognition.continuous = true;
        recognition.interimResults = false;

        recognition.onresult = (event) => {
            const last = event.results[event.results.length - 1];
            const transcript = last[0].transcript.trim().toLowerCase();
            showMessage('Voz: "' + transcript + '"', 'info');
            handleVoiceCommand(transcript);
        };

        recognition.onerror = (event) => {
            if (event.error !== 'no-speech') {
                showMessage('Error de voz: ' + event.error, 'error');
            }
        };

        recognition.onend = () => {
            // Reiniciar automáticamente si sigue activo
            if (isVoiceActive) {
                try { recognition.start(); } catch (_) { /* reinicio silencioso */ }
            } else {
                if (dom.voiceBtn) {
                    dom.voiceBtn.classList.remove('active');
                    dom.voiceBtn.querySelector('.btn-text').textContent = 'Voz';
                }
            }
        };
    }

    function handleVoiceCommand(cmd) {
        // Confirmación de salida pendiente
        if (pendingExit) {
            if (cmd.includes('sí') || cmd.includes('si') || cmd.includes('confirmar')) {
                clearTimeout(exitConfirmTimeout);
                pendingExit = false;
                showMessage('Desconectando...', 'info');
                if (socket) socket.disconnect();
            } else {
                clearTimeout(exitConfirmTimeout);
                pendingExit = false;
                showMessage('Salida cancelada', 'info');
            }
            return;
        }

        if (cmd.includes('pausa') || cmd.includes('para')) {
            if (!isPaused) togglePause();
        } else if (cmd.includes('continuar') || cmd.includes('reanudar') || cmd.includes('seguir')) {
            if (isPaused) togglePause();
        } else if (cmd.includes('calibrar') || cmd.includes('calibra')) {
            doCalibrate();
        } else if (cmd.includes('seleccionar') || cmd.includes('elegir') || cmd.includes('confirmar')) {
            // Selección por voz en lobby o fin de ronda
            if (currentGameState === GAME_STATES.LOBBY ||
                currentGameState === GAME_STATES.FIN_DE_RONDA) {
                const optionIndex = getLobbyOptionFromAngle(currentAngle);
                const diffKeys = LOBBY_CONFIG.OPTIONS;
                socket.emit(SOCKET_EVENTS.LOBBY_SELECT, {
                    optionIndex,
                    difficulty: diffKeys[optionIndex] || 'NORMAL',
                });
            }
        } else if (cmd.includes('fácil') || cmd.includes('facil')) {
            if (currentGameState === GAME_STATES.LOBBY) {
                socket.emit(SOCKET_EVENTS.LOBBY_SELECT, { optionIndex: 0, difficulty: 'EASY' });
            }
        } else if (cmd.includes('normal')) {
            if (currentGameState === GAME_STATES.LOBBY) {
                socket.emit(SOCKET_EVENTS.LOBBY_SELECT, { optionIndex: 1, difficulty: 'NORMAL' });
            }
        } else if (cmd.includes('difícil') || cmd.includes('dificil')) {
            if (currentGameState === GAME_STATES.LOBBY) {
                socket.emit(SOCKET_EVENTS.LOBBY_SELECT, { optionIndex: 2, difficulty: 'HARD' });
            }
        } else if (cmd.includes('salir') || cmd.includes('terminar') || cmd.includes('finalizar') || cmd.includes('acabar')) {
            pendingExit = true;
            speak('¿Seguro que quieres salir? Di sí para confirmar.');
            showMessage('¿Salir? Di "sí" en 5 segundos para confirmar.', 'info');
            clearTimeout(exitConfirmTimeout);
            exitConfirmTimeout = setTimeout(() => {
                pendingExit = false;
                showMessage('Salida cancelada (timeout)', 'info');
            }, 5000);
        }
    }

    function toggleVoice() {
        if (!recognition) return;
        if (isVoiceActive) {
            // Desactivar
            isVoiceActive = false;
            try { recognition.stop(); } catch (_) { /* parada silenciosa */ }
            if (dom.voiceBtn) {
                dom.voiceBtn.classList.remove('active');
                dom.voiceBtn.querySelector('.btn-text').textContent = 'Voz';
            }
            showMessage('Voz desactivada', 'info');
        } else {
            // Activar: actualizar UI primero, luego arrancar con pequeño delay
            // para que el onend de la parada anterior haya terminado
            isVoiceActive = true;
            if (dom.voiceBtn) {
                dom.voiceBtn.classList.add('active');
                dom.voiceBtn.querySelector('.btn-text').textContent = 'Voz ON';
            }
            showMessage('Voz activada. Di: pausa, calibrar, salir...', 'info');
            setTimeout(() => {
                if (!isVoiceActive) return;
                try { recognition.start(); } catch (_) { /* onend se encargará de reiniciar */ }
            }, 300);
        }
    }

    // Pausa
    function togglePause() {
        isPaused = !isPaused;
        if (dom.pauseBtn) {
            dom.pauseBtn.querySelector('.btn-text').textContent = isPaused ? 'Reanudar' : 'Pausa';
        }
        if (socket && socket.connected) {
            socket.emit(SOCKET_EVENTS.CONTROLLER_PAUSE, { paused: isPaused });
        }
        showMessage(isPaused ? 'Juego pausado' : 'Juego reanudado', 'info');
    }

    // Calibración
    function doCalibrate() {
        // El offset captura el ángulo y pitch actuales como nueva referencia (cero)
        angleOffset = (angleBuffer.length > 0
            ? angleBuffer[angleBuffer.length - 1] + angleOffset
            : 0);
        pitchOffset = (pitchBuffer.length > 0
            ? pitchBuffer[pitchBuffer.length - 1] + pitchOffset
            : 0);
        angleBuffer = [];
        pitchBuffer = [];

        if (socket && socket.connected) {
            socket.emit(SOCKET_EVENTS.CONTROLLER_CALIBRATE);
        }
        showMessage('Sensor calibrado', 'info');
    }

    // Socket.IO
    function initSocket() {
        socket = io({
            query: {
                role: CLIENT_ROLES.CONTROLLER,
                room: 'game-1',
            },
            reconnectionDelay: 1000,
            reconnectionAttempts: Infinity,
        });

        // Latencia: ida y vuelta al servidor cada 2 segundos
        setInterval(() => {
            if (!socket.connected) return;
            const start = Date.now();
            socket.emit('latency', () => {
                if (dom.ping) dom.ping.textContent = (Date.now() - start) + 'ms';
            });
        }, 2000);

        socket.on('connect', () => {
            setConnectionState(true);
            socket.emit(SOCKET_EVENTS.CONTROLLER_CONNECT, {
                role: CLIENT_ROLES.CONTROLLER,
                room: 'game-1',
            });
        });

        socket.on('disconnect', () => {
            setConnectionState(false);
            showMessage('Desconectado del servidor', 'error');
        });

        socket.on(SOCKET_EVENTS.CONTROLLER_CONNECTED, (data) => {
            if (dom.playerId) dom.playerId.textContent = data.playerId || socket.id;
            if (dom.roomName) dom.roomName.textContent = data.roomName || 'game-1';
            showMessage('Conectado. Esperando pantalla de juego...', 'info');
        });

        socket.on(SOCKET_EVENTS.CONTROLLER_GAME_JOINED, (data) => {
            if (dom.roomName) dom.roomName.textContent = data.room || 'game-1';
            showMessage('Pantalla conectada. Inclina para navegar el menú.', 'info');
        });

        socket.on(SOCKET_EVENTS.GAME_ENEMY_HIT, (data) => {
            hitsCount++;
            scoreCount += (data && data.points) || 5;
            if (dom.hits) dom.hits.textContent = hitsCount;
            if (dom.score) dom.score.textContent = scoreCount;

            // Feedback háptico
            if (navigator.vibrate) navigator.vibrate(200);
        });

        socket.on(SOCKET_EVENTS.CONTROLLER_CALIBRATED, () => {
            showMessage('Calibración confirmada por el servidor', 'info');
        });

        // Sincronización del estado del juego
        socket.on(SOCKET_EVENTS.GAME_STATE_CHANGE, (data) => {
            if (data && data.state) {
                // Cada ronda empieza con los contadores a cero, como en la pantalla
                if (data.state === GAME_STATES.EN_JUEGO && currentGameState !== GAME_STATES.EN_JUEGO) {
                    hitsCount = 0;
                    scoreCount = 0;
                    if (dom.hits) dom.hits.textContent = 0;
                    if (dom.score) dom.score.textContent = 0;
                }
                currentGameState = data.state;
                lastSentOptionIndex = -1; // resetear para reenviar al cambiar estado

                if (data.state === GAME_STATES.EN_JUEGO) {
                    isPaused = false;
                    showMessage('¡Juego iniciado! ¡A por ellas!', 'info');
                } else if (data.state === GAME_STATES.FIN_DE_RONDA) {
                    showMessage('Fin de ronda. Inclina para elegir acción.', 'info');
                } else if (data.state === GAME_STATES.LOBBY) {
                    showMessage('Lobby. Inclina para elegir dificultad.', 'info');
                }
            }
        });

        // Fin de partida recibido
        socket.on(SOCKET_EVENTS.GAME_OVER, (_data) => {
            currentGameState = GAME_STATES.FIN_DE_RONDA;
            selectAllowedAt = Date.now() + 2000;
            showMessage('Fin de ronda. Inclina para elegir acción.', 'info');
        });
    }

    // Inicialización de botones
    function initButtons() {
        if (dom.pauseBtn) dom.pauseBtn.addEventListener('click', togglePause);
        if (dom.calibrateBtn) dom.calibrateBtn.addEventListener('click', doCalibrate);
        if (dom.voiceBtn) dom.voiceBtn.addEventListener('click', toggleVoice);
        if (dom.exitBtn) dom.exitBtn.addEventListener('click', function () {
            if (socket && socket.connected) {
                socket.emit(SOCKET_EVENTS.GAME_RESET);
            }
        });
    }

    // Bootstrap
    function init() {
        initButtons();
        initSpeechRecognition();
        initSocket();
        startBatteryMonitor();
        startLobbyNavLoop();

        // Solicitar permisos de sensores al primer toque
        const sensorTrigger = () => {
            requestSensorPermissions(() => {
                activateSensors();
                startSendLoop();
            });
            document.removeEventListener('touchstart', sensorTrigger);
            document.removeEventListener('click', sensorTrigger);
        };

        // En desktop se activan directamente; en móvil esperamos interacción
        if (/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
            showMessage('Toca la pantalla para activar los sensores', 'info');
            document.addEventListener('touchstart', sensorTrigger, { once: true });
        } else {
            // Entorno de escritorio/debug: activar sin esperar toque
            activateSensors();
            startSendLoop();
        }
    }

    // Arrancar cuando el DOM esté listo
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
