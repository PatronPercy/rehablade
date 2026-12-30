/**
SERVER.JS
Bootstrap del servidor Node.js
Inicializa HTTP + Socket.IO
Gestiona conexiones y eventos en tiempo real
*/

const http = require('http');
const socketIO = require('socket.io');
const app = require('./app');

//Importar constantes
const { SOCKET_EVENTS, ROOM_CONFIG, SERVER_CONFIG, SPHERE_TYPES } = require('../compartido/constantes');
const {
    Logger,
    Validator,
    RoomManager,
    SERVER_STATE,
    TIMEOUT_CONFIG,
    LOG_CONFIG,
} = require('./constantes');

//Crear servidor HTTP
const server = http.createServer(app);

//Inicializar Socket.IO
//Sin CORS: solo las páginas que sirve este servidor pueden abrir la conexión
const io = socketIO(server, { maxHttpBufferSize: 10000 });

Logger.info('Socket.IO inicializado');

//Conexión y desconexión
io.on('connection', (socket) => {
    Logger.info(`Cliente conectado: ${socket.id}`);
    SERVER_STATE.stats.totalConnections++;

    //Los datos llegan de la red: un mensaje vacío o de otro tipo no debe lanzar
    //una excepción, que detendría el proceso entero
    const on = (event, handler) => socket.on(event, (data) => {
        const client = SERVER_STATE.clients.get(socket.id);
        if (client) client.lastActivityTime = Date.now();
        handler(data !== null && typeof data === 'object' ? data : {});
    });

    //Evento: controller declara su rol
    on(SOCKET_EVENTS.CONTROLLER_CONNECT, (data) => {
        Logger.info(`[${socket.id}] CONTROLLER_CONNECT`, data);

        //Validar que tiene rol correcto
        const validation = Validator.validateConnection(data);
        if (!validation.valid) {
            Logger.warn(`[${socket.id}] Conexión rechazada:`, validation.errors);
            socket.emit(SOCKET_EVENTS.SERVER_ERROR, {
                message: 'conexión inválida',
                errors: validation.errors,
            });
            return;
        }

        //Guardar info del cliente
        const roomName = data.room || ROOM_CONFIG.DEFAULT_ROOM;
        const clientInfo = {
            socketId: socket.id,
            role: 'controller',
            roomName: roomName,
            playerId: data.playerId || `controller_${Date.now()}`,
            lastActivityTime: Date.now(),
        };

        SERVER_STATE.clients.set(socket.id, clientInfo);

        //Agregar a la sala
        socket.join(roomName);
        RoomManager.addClientToRoom(roomName, socket.id, 'controller');

        Logger.info(`[${socket.id}] Controller agregado a sala: ${roomName}`);

        //Responder al controller
        socket.emit(SOCKET_EVENTS.CONTROLLER_CONNECTED, {
            socketId: socket.id,
            roomName: roomName,
            playerId: clientInfo.playerId,
        });

        //Notificar al game que un controller se unió
        socket.to(roomName).emit(SOCKET_EVENTS.GAME_CONTROLLER_JOINED, {
            room: roomName,
            playerId: clientInfo.playerId,
            message: 'Controlador se ha unido a la sala',
        });

        //Verificar si la sala está completa
        if (RoomManager.isRoomReady(roomName)) {
            Logger.info(`SALA LISTA: ${roomName}`);
            io.to(roomName).emit(SOCKET_EVENTS.GAME_READY, {
                message: 'Ambos jugadores conectados',
            });
        }
    });

    //Evento: game declara su rol
    on(SOCKET_EVENTS.GAME_CONNECT, (data) => {
        Logger.info(`[${socket.id}] GAME_CONNECT`, data);

        //Validar que tiene rol correcto
        const validation = Validator.validateConnection(data);
        if (!validation.valid) {
            Logger.warn(`[${socket.id}] Conexión rechazada:`, validation.errors);
            socket.emit(SOCKET_EVENTS.SERVER_ERROR, {
                message: 'conexión inválida',
                errors: validation.errors,
            });
            return;
        }

        //Guardar info del cliente
        const roomName = data.room || ROOM_CONFIG.DEFAULT_ROOM;
        const clientInfo = {
            socketId: socket.id,
            role: 'game',
            roomName: roomName,
            playerId: data.playerId || `game_${Date.now()}`,
            lastActivityTime: Date.now(),
        };

        SERVER_STATE.clients.set(socket.id, clientInfo);

        //Agregar a la sala
        socket.join(roomName);
        RoomManager.addClientToRoom(roomName, socket.id, 'game');

        Logger.info(`[${socket.id}] Game agregado a sala: ${roomName}`);

        //Responder al game
        socket.emit(SOCKET_EVENTS.GAME_CONNECTED, {
            socketId: socket.id,
            roomName: roomName,
            playerId: clientInfo.playerId,
        });

        //Notificar al controller que el game se unió
        socket.to(roomName).emit(SOCKET_EVENTS.CONTROLLER_GAME_JOINED, {
            room: roomName,
            status: 'ready',
            message: 'Pantalla de juego conectada',
        });

        //Verificar si la sala está completa
        if (RoomManager.isRoomReady(roomName)) {
            Logger.info(`SALA LISTA: ${roomName}`);
            io.to(roomName).emit(SOCKET_EVENTS.GAME_READY, {
                message: 'Ambos jugadores conectados',
            });
        }
    });

    //Evento: desconexión del cliente
    socket.on('disconnect', () => {
        Logger.info(`Cliente desconectado: ${socket.id}`);
        SERVER_STATE.stats.totalDisconnections++;

        //Obtener info del cliente
        const clientInfo = SERVER_STATE.clients.get(socket.id);
        if (!clientInfo) {
            Logger.warn(`[${socket.id}] No se encontró cliente en estado`);
            return;
        }

        const { roomName, role } = clientInfo;

        //Eliminar de la sala
        RoomManager.removeClientFromRoom(roomName, socket.id);
        SERVER_STATE.clients.delete(socket.id);

        //Notificar a otros en la sala
        io.to(roomName).emit(SOCKET_EVENTS.PLAYER_DISCONNECTED, {
            socketId: socket.id,
            role: role,
        });

        //Limpiar sala si está vacía
        RoomManager.cleanEmptyRoom(roomName);

        Logger.info(`[${socket.id}] Eliminado de sala: ${roomName}`);
    });

    //Evento: movimiento del movil
    on(SOCKET_EVENTS.CONTROLLER_MOVEMENT, (data) => {
        // Obtener info del cliente
        const clientInfo = SERVER_STATE.clients.get(socket.id);
        if (!clientInfo) {
            socket.emit(SOCKET_EVENTS.SERVER_ERROR, {
                message: 'Cliente no registrado',
            });
            return;
        }

        //Validar movimiento
        const validation = Validator.validateMovement(data);
        if (!validation.valid) {
            if (LOG_CONFIG.VALIDATION_DEBUG) {
                Logger.debug(`[${socket.id}] Movimiento rechazado:`, validation.errors);
            }
            SERVER_STATE.stats.totalEventsDropped++;
            return;
        }

        //Contar evento válido
        SERVER_STATE.stats.totalEventsProcessed++;

        //Enviar a otros en la sala
        socket.to(clientInfo.roomName).emit(SOCKET_EVENTS.GAME_ENEMY_MOVEMENT, {
            playerId: clientInfo.playerId,
            angle: data.angle,
            pitch: data.pitch || 0,
            velocity: data.velocity,
            timestamp: data.timestamp,
        });

        if (LOG_CONFIG.SOCKET_EVENTS_DEBUG) {
            Logger.debug(`[${socket.id}] Movimiento reenviado`, {
                angle: data.angle,
                velocity: data.velocity,
            });
        }
    });

    //Evento: colisión detectada
    on(SOCKET_EVENTS.GAME_REPORT_HIT, (data) => {
        const clientInfo = SERVER_STATE.clients.get(socket.id);
        if (!clientInfo) return;

        //Los puntos los fija la configuración, no el cliente
        const sphere = Object.hasOwn(SPHERE_TYPES, data.sphereType) && SPHERE_TYPES[data.sphereType];
        if (!sphere) return;

        Logger.info(`[${socket.id}] GAME_REPORT_HIT: ${sphere.key}`);

        //Reenviar a todos en la sala (incluido el emisor para confirmación)
        io.to(clientInfo.roomName).emit(SOCKET_EVENTS.GAME_ENEMY_HIT, {
            playerId: clientInfo.playerId,
            sphereType: sphere.key,
            points: sphere.points,
        });

        //Incrementar estadísticas
        SERVER_STATE.stats.totalEventsProcessed++;
    });

    //Evento: pausa del controlador
    on(SOCKET_EVENTS.CONTROLLER_PAUSE, (data) => {
        const clientInfo = SERVER_STATE.clients.get(socket.id);
        if (!clientInfo) return;

        Logger.info(`[${socket.id}] CONTROLLER_PAUSE: paused=${data.paused}`);

        //Reenviar a todos en la sala (para que el game reciba la pausa)
        socket.to(clientInfo.roomName).emit(SOCKET_EVENTS.CONTROLLER_PAUSE, {
            paused: data.paused,
        });
    });

    //Evento: calibración del controlador
    on(SOCKET_EVENTS.CONTROLLER_CALIBRATE, (_data) => {
        const clientInfo = SERVER_STATE.clients.get(socket.id);
        if (!clientInfo) return;

        Logger.info(`[${socket.id}] CONTROLLER_CALIBRATE`);

        //Confirmar calibración al controller
        socket.emit(SOCKET_EVENTS.CONTROLLER_CALIBRATED, { status: 'ok' });
    });

    //Evento: esfera rota (log para el servidor, NO termina el juego)
    on(SOCKET_EVENTS.SPHERE_BROKEN, (data) => {
        const clientInfo = SERVER_STATE.clients.get(socket.id);
        if (!clientInfo) return;

        Logger.info(`[${socket.id}] SPHERE_BROKEN en sala ${clientInfo.roomName}`, {
            enemyId: data.enemyId,
            score: data.score,
            velocity: data.velocity,
        });

        SERVER_STATE.stats.totalEventsProcessed++;
    });

    //Evento: fin de partida (lo decide el game, no el server)
    on(SOCKET_EVENTS.GAME_OVER, (data) => {
        const clientInfo = SERVER_STATE.clients.get(socket.id);
        if (!clientInfo) return;

        Logger.info(`[${socket.id}] GAME_OVER en sala ${clientInfo.roomName}`, {
            finalScore: data.finalScore,
            reason: data.reason,
        });

        //Notificar a todos en la sala (incluido el controller para que muestre pantalla de fin)
        io.to(clientInfo.roomName).emit(SOCKET_EVENTS.GAME_OVER, {
            finalScore: data.finalScore,
            reason: data.reason || 'time',
        });

        SERVER_STATE.stats.totalEventsProcessed++;
    });

    //Evento: reiniciar juego
    on(SOCKET_EVENTS.GAME_RESET, (_data) => {
        const clientInfo = SERVER_STATE.clients.get(socket.id);
        if (!clientInfo) return;

        Logger.info(`[${socket.id}] GAME_RESET en sala ${clientInfo.roomName}`);

        //Notificar a todos en la sala
        io.to(clientInfo.roomName).emit(SOCKET_EVENTS.GAME_RESET, {
            message: 'Juego reiniciado',
        });
    });

    //Evento: navegación en lobby — controller envía opción seleccionada
    on(SOCKET_EVENTS.LOBBY_NAVIGATE, (data) => {
        const clientInfo = SERVER_STATE.clients.get(socket.id);
        if (!clientInfo) return;

        socket.to(clientInfo.roomName).emit(SOCKET_EVENTS.GAME_LOBBY_NAVIGATE, {
            optionIndex: data.optionIndex,
        });
    });

    //Evento: selección de dificultad en lobby
    on(SOCKET_EVENTS.LOBBY_SELECT, (data) => {
        const clientInfo = SERVER_STATE.clients.get(socket.id);
        if (!clientInfo) return;

        Logger.info(`[${socket.id}] LOBBY_SELECT dificultad=${data.difficulty}`);

        socket.to(clientInfo.roomName).emit(SOCKET_EVENTS.GAME_LOBBY_SELECT, {
            optionIndex: data.optionIndex,
            difficulty: data.difficulty,
        });
    });

    //Evento: cambio de estado del juego — relay del game al controller
    on(SOCKET_EVENTS.GAME_STATE_CHANGE, (data) => {
        const clientInfo = SERVER_STATE.clients.get(socket.id);
        if (!clientInfo) return;

        Logger.info(`[${socket.id}] GAME_STATE_CHANGE: state=${data.state}`);

        //Relay solo al otro extremo (no al emisor)
        socket.to(clientInfo.roomName).emit(SOCKET_EVENTS.GAME_STATE_CHANGE, {
            state: data.state,
            difficulty: data.difficulty,
        });
    });
});

//MANTENIMIENTO: Verificar clientes inactivos cada IDLE_CHECK_INTERVAL
setInterval(() => {
    const now = Date.now();
    const timeout = TIMEOUT_CONFIG.CLIENT_IDLE_TIMEOUT;

    for (const [socketId, clientInfo] of SERVER_STATE.clients) {
        if (now - clientInfo.lastActivityTime > timeout) {
            Logger.warn(`⚠️ Cliente inactivo: ${socketId} (${clientInfo.roomName})`);
            io.sockets.sockets.get(socketId)?.disconnect(true);
        }
    }
}, TIMEOUT_CONFIG.IDLE_CHECK_INTERVAL);

//Limpiar salas vacías cada ROOM_CLEANUP_INTERVAL
setInterval(() => {
    for (const roomName of SERVER_STATE.rooms.keys()) {
        RoomManager.cleanEmptyRoom(roomName);
    }
}, TIMEOUT_CONFIG.ROOM_CLEANUP_INTERVAL);

//Arrancar servidor
const PORT = SERVER_CONFIG.PORT || 3000;

server.listen(PORT, () => {
    Logger.info(`Servidor escuchando en http://localhost:${PORT}`);
    Logger.info(`Móvil:    http://localhost:${PORT}/controller`);
    Logger.info(`Juego:    http://localhost:${PORT}/game`);
});

//Manejar señal SIGTERM
process.on('SIGTERM', () => {
    Logger.warn('SIGTERM recibido. Cerrando servidor...');
    server.close(() => {
        Logger.info('Servidor cerrado');
        process.exit(0);
    });
});

//Exportar
module.exports = { server, io };
