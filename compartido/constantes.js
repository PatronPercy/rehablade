/**
Este archivo contiene constantes globales usadas por:
- Servidor (Node.js)
- Cliente Móvil (Browser)
- Cliente Pantalla (Browser)
*/

//Nombres de eventos de comunicación
const SOCKET_EVENTS = {
    //Conexión / Desconexión
    CONTROLLER_CONNECT: 'controller:connect',
    GAME_CONNECT: 'game:connect',
    CONTROLLER_CONNECTED: 'controller:connected',
    GAME_CONNECTED: 'game:connected',
    GAME_CONTROLLER_JOINED: 'game:controller-joined',
    CONTROLLER_GAME_JOINED: 'controller:game-joined',

    //Movimiento y datos
    CONTROLLER_MOVEMENT: 'controller:movement',
    GAME_ENEMY_MOVEMENT: 'game:enemy-movement',
    CONTROLLER_CALIBRATE: 'controller:calibrate',
    CONTROLLER_CALIBRATED: 'controller:calibrated',

    //Eventos de juego
    GAME_REPORT_HIT: 'game:report-hit',
    GAME_ENEMY_HIT: 'game:enemy-hit',
    GAME_READY: 'game:ready',
    GAME_RESET: 'game:reset',
    GAME_OVER: 'game:over',
    SPHERE_BROKEN: 'game:sphere-broken',

    //Control
    CONTROLLER_PAUSE: 'controller:pause',

    //Lobby — navegación y selección de dificultad
    LOBBY_NAVIGATE: 'controller:lobby-navigate',
    LOBBY_SELECT: 'controller:lobby-select',
    GAME_LOBBY_NAVIGATE: 'game:lobby-navigate',
    GAME_LOBBY_SELECT: 'game:lobby-select',
    GAME_STATE_CHANGE: 'game:state-change',

    //Desconexión y errores
    PLAYER_DISCONNECTED: 'player:disconnected',
    SERVER_ERROR: 'server:error',
};

//Configuracion game server
const SERVER_CONFIG = {
    PORT: (typeof process !== 'undefined' && process.env.PORT) ? Number(process.env.PORT) : 3000,
    HOST: 'localhost',
};

//Configuración movimiento y sensores
const MOVEMENT_CONFIG = {
    //Frecuencia de envío de movimiento (ms)
    SEND_INTERVAL: 50, //20HZ, menos es muy lento y más puede saturar la red

    //Rango válido de ángulo (gamma — inclinación lateral)
    ANGLE_MIN: -180,
    ANGLE_MAX: 180,

    //Rango válido de pitch (beta — inclinación adelante/atrás)
    PITCH_MIN: -90,
    PITCH_MAX: 90,

    //Rango válido de velocidad (aceleración en g = 9.81m/s^2)
    VELOCITY_MIN: 0,
    VELOCITY_MAX: 10,

    //Tamaño del buffer para suavizar datos ruidosos del sensor
    BUFFER_SIZE: 10,
};

//Configuración de colisiones
const COLLISION_CONFIG = {
    //Distancia máxima para considerar un hit (unidades 3D)
    MAX_HIT_DISTANCE: 0.5,
};

//Tipos de esferas
const SPHERE_TYPES = {
    GREEN: {
        key: 'GREEN',
        color: 0x33cc55,
        emissive: 0x003300,
        scale: 0.8,
        velocityThreshold: 1.0,
        despawnTime: 8000,
        points: 5,
        label: 'Verde',
    },
    YELLOW: {
        key: 'YELLOW',
        color: 0xddcc22,
        emissive: 0x221100,
        scale: 0.6,
        velocityThreshold: 1.6,
        despawnTime: 6000,
        points: 10,
        label: 'Amarilla',
    },
    RED: {
        key: 'RED',
        color: 0xcc2222,
        emissive: 0x220000,
        scale: 0.35,
        velocityThreshold: 1.8,
        despawnTime: 4000,
        points: 20,
        label: 'Roja',
    },
    MAGIC: {
        key: 'MAGIC',
        color: 0x6611aa,
        emissive: 0x220044,
        scale: 0.20,
        velocityThreshold: 1.8,
        despawnTime: 1500,
        points: 200,
        label: 'Mágica',
    },
};

//Configuración de dificultad — probabilidades de aparición e intervalo entre spawns
const DIFFICULTY_CONFIG = {
    EASY: {
        label: 'Fácil',
        spawnInterval: 4000,
        spawnWeights: {
            GREEN:  0.65,
            YELLOW: 0.25,
            RED:    0.08,
            MAGIC:  0.02,
        },
    },
    NORMAL: {
        label: 'Normal',
        spawnInterval: 3000,
        spawnWeights: {
            GREEN:  0.40,
            YELLOW: 0.35,
            RED:    0.17,
            MAGIC:  0.08,
        },
    },
    HARD: {
        label: 'Difícil',
        spawnInterval: 1500,
        spawnWeights: {
            GREEN:  0.20,
            YELLOW: 0.40,
            RED:    0.30,
            MAGIC:  0.10,
        },
    },
};

//Configuración de la sala del servidor
const ROOM_CONFIG = {
    DEFAULT_ROOM: 'game-1',
    ROOM_CLEANUP_TIMEOUT: 30000,
    MAX_CLIENTS_PER_ROOM: 3,
};

//Configuración de validación
const VALIDATION_CONFIG = {
    TIMESTAMP_TOLERANCE: 5000,
    MAX_EVENTS_PER_SECOND: 50,
};

//Roles
const CLIENT_ROLES = {
    CONTROLLER: 'controller',
    GAME: 'game',
};

//Estados del juego
const GAME_STATES = {
    LOBBY: 'LOBBY',
    EN_JUEGO: 'EN_JUEGO',
    FIN_DE_RONDA: 'FIN_DE_RONDA',
};

//Configuración del lobby
const LOBBY_CONFIG = {
    OPTIONS: ['EASY', 'NORMAL', 'HARD'],
    ANGLE_THRESHOLDS: [-20, 20],
    NAVIGATE_INTERVAL: 100,
    SELECT_VELOCITY: 2.0,
};

//Configuración de ronda
const ROUND_CONFIG = {
    SPHERES_TO_WIN: 10,
};

//Configuración de la espada en el mundo 3D
const SWORD_CONFIG = {
    //Rango efectivo de inclinación (grados) — más allá se clampea
    GAMMA_RANGE: 45,
    BETA_RANGE: 40,

    //Límites de posición en el mundo 3D
    X_MIN: -6,
    X_MAX: 6,
    Y_MIN: -2.5,
    Y_MAX: 3.5,

    //Velocidad de interpolación de posición (0-1, menor = más suave)
    POSITION_LERP: 0.15,
    //Velocidad de interpolación de rotación
    ROTATION_LERP: 0.18,

    //Escala de rotación visual (cuánto se inclina la espada al moverse)
    ROTATION_SCALE: 0.6,
};

//Exportar para uso en ambos lados
if (typeof module !== 'undefined' && module.exports) {
    // Servidor Node.js
    module.exports = {
        SOCKET_EVENTS,
        SERVER_CONFIG,
        MOVEMENT_CONFIG,
        COLLISION_CONFIG,
        SPHERE_TYPES,
        ROOM_CONFIG,
        VALIDATION_CONFIG,
        CLIENT_ROLES,
        GAME_STATES,
        DIFFICULTY_CONFIG,
        LOBBY_CONFIG,
        ROUND_CONFIG,
        SWORD_CONFIG,
    };
} else if (typeof window !== 'undefined') {
    // Cliente navegador
    window.REHABLADE_CONSTANTS = {
        SOCKET_EVENTS,
        SERVER_CONFIG,
        MOVEMENT_CONFIG,
        COLLISION_CONFIG,
        SPHERE_TYPES,
        ROOM_CONFIG,
        VALIDATION_CONFIG,
        CLIENT_ROLES,
        GAME_STATES,
        DIFFICULTY_CONFIG,
        LOBBY_CONFIG,
        ROUND_CONFIG,
        SWORD_CONFIG,
    };
}
