/**
CONSTANTES DEL SERVIDOR
Configuración específica del servidor Node.js
NO se envía al cliente (solo para backend)
*/

const {
    VALIDATION_CONFIG,
} = require('../compartido/constantes');

//Logging y debug
const LOG_CONFIG = {
    //Nivel de log: 'error', 'warn', 'info', 'debug'
    LEVEL: process.env.LOG_LEVEL || 'info',

    //Mostrar todos los eventos Socket.IO
    SOCKET_EVENTS_DEBUG: process.env.DEBUG_SOCKET === 'true',

    //Mostrar validaciones que fallan
    VALIDATION_DEBUG: process.env.DEBUG_VALIDATION === 'true',
};

//Timeouts
const TIMEOUT_CONFIG = {
    //Timeout para desconectar cliente inactivo (ms)
    CLIENT_IDLE_TIMEOUT: 300000, // 5 minutos

    //Intervalo para verificar clientes inactivos
    IDLE_CHECK_INTERVAL: 60000, // 1 minuto

    //Timeout para limpiar rooms vacías
    ROOM_CLEANUP_INTERVAL: 30000, // 30 segundos
};

//Estado del servidor
const SERVER_STATE = {
    //Objeto para rastrear clientes activos
    clients: new Map(),

    //Objeto para rastrear salas
    rooms: new Map(),

    //Contador de eventos para estadísticas
    stats: {
        totalConnections: 0,
        totalDisconnections: 0,
        totalEventsProcessed: 0,
        totalEventsDropped: 0,
    },
};


//Funciones auxiliares del servidor

//Logger
const Logger = {
    log(level, message, data = null) {
        const timestamp = new Date().toISOString();
        const prefix = `[${timestamp}] [${level.toUpperCase()}]`;

        if (LOG_CONFIG.LEVEL === 'debug' || level !== 'debug') {
            if (data) {
                console.log(`${prefix} ${message}`, data);
            } else {
                console.log(`${prefix} ${message}`);
            }
        }
    },

    error(message, data) {
        this.log('error', message, data);
    },

    warn(message, data) {
        this.log('warn', message, data);
    },

    info(message, data) {
        this.log('info', message, data);
    },

    debug(message, data) {
        this.log('debug', message, data);
    },
};

//Validador de eventos
const Validator = {

    validateMovement(data) {
        const errors = [];

        if (!Number.isFinite(data.angle)) {
            errors.push('angle debe ser número');
        } else if (data.angle < -180 || data.angle > 180) {
            errors.push(`angle fuera de rango: ${data.angle}`);
        }

        if (data.pitch !== undefined && !(Number.isFinite(data.pitch) && Math.abs(data.pitch) <= 180)) {
            errors.push('pitch fuera de rango');
        }

        if (!Number.isFinite(data.velocity)) {
            errors.push('velocity debe ser número');
        } else if (data.velocity < 0 || data.velocity > 10) {
            errors.push(`velocity fuera de rango: ${data.velocity}`);
        }

        if (!Number.isFinite(data.timestamp)) {
            errors.push('timestamp debe ser número');
        } else {
            const now = Date.now();
            if (Math.abs(now - data.timestamp) > VALIDATION_CONFIG.TIMESTAMP_TOLERANCE) {
                errors.push(
                    `timestamp demasiado antiguo o futuro: ${data.timestamp}`);
            }
        }

        return {
            valid: errors.length === 0,
            errors,
        };
    },

    validateConnection(data) {
        const errors = [];

        if (!data.role) {
            errors.push('role es requerido');
        } else if (data.role !== 'controller' && data.role !== 'game') {
            errors.push('role inválido');
        }

        if (data.room !== undefined && !/^[\w-]{1,32}$/.test(data.room)) {
            errors.push('room inválida');
        }

        return {
            valid: errors.length === 0,
            errors,
        };
    },
};

//Gestor de salas
const RoomManager = {

    getOrCreateRoom(roomName) {
        if (!SERVER_STATE.rooms.has(roomName)) {
            SERVER_STATE.rooms.set(roomName, {
                name: roomName,
                controller: null,
                game: null,
                createdAt: Date.now(),
            });
        }
        return SERVER_STATE.rooms.get(roomName);
    },

    //Agregar cliente a la sala
    addClientToRoom(roomName, socketId, role) {
        const room = this.getOrCreateRoom(roomName);

        if (role === 'controller') {
            room.controller = socketId;
        } else if (role === 'game') {
            room.game = socketId;
        }

        return room;
    },

    //Borrar cliente de la sala
    removeClientFromRoom(roomName, socketId) {
        const room = SERVER_STATE.rooms.get(roomName);
        if (!room) return null;

        if (room.controller === socketId) {
            room.controller = null;
        } else if (room.game === socketId) {
            room.game = null;
        }

        return room;
    },

    //Verficar si la sala está llena
    isRoomReady(roomName) {
        const room = SERVER_STATE.rooms.get(roomName);
        return room && room.controller !== null && room.game !== null;
    },

    //Limpiar sala vacía
    cleanEmptyRoom(roomName) {
        const room = SERVER_STATE.rooms.get(roomName);
        if (room && room.controller === null && room.game === null) {
            SERVER_STATE.rooms.delete(roomName);
            Logger.info(`Room limpiada: ${roomName}`);
            return true;
        }
        return false;
    },
};

// EXPORTAR
module.exports = {
    LOG_CONFIG,
    TIMEOUT_CONFIG,
    SERVER_STATE,
    Logger,
    Validator,
    RoomManager,
};
