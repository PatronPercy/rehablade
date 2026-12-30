const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const { after, before, beforeEach, afterEach, test } = require('node:test');
const { io } = require('socket.io-client');

let server;
let url;
let sockets;

const freePort = () => new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
        const { port } = probe.address();
        probe.close(() => resolve(port));
    });
});

before(async () => {
    const port = await freePort();
    url = `http://127.0.0.1:${port}`;
    server = spawn(process.execPath, [path.join(__dirname, '../server/server.js')], {
        env: { ...process.env, PORT: String(port) },
        stdio: ['ignore', 'pipe', 'inherit'],
    });
    await new Promise((resolve, reject) => {
        server.once('exit', () => reject(new Error('el servidor se paró al arrancar')));
        server.stdout.on('data', (text) => text.includes('escuchando') && resolve());
    });
});
after(() => server.kill());
beforeEach(() => { sockets = []; });
afterEach(() => {
    sockets.forEach((socket) => socket.disconnect());
    assert.equal(server.exitCode, null, 'el servidor se ha caído');
});

const next = (socket, event) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no llegó ${event}`)), 2000);
    socket.once(event, (data) => { clearTimeout(timer); resolve(data); });
});

function open() {
    const socket = io(url, { forceNew: true });
    sockets.push(socket);
    return socket;
}

async function join(role, room) {
    const socket = open();
    const joined = next(socket, `${role}:connected`);
    socket.emit(`${role}:connect`, { role, room });
    await joined;
    return socket;
}

/** Devuelve true si el evento no llega en un plazo corto. */
const silent = (socket, event) => Promise.race([
    new Promise((resolve) => { socket.once(event, () => resolve(false)); }),
    new Promise((resolve) => { setTimeout(resolve, 200, true); }),
]);

const movement = (extra) => ({ angle: 10, pitch: -5, velocity: 2, timestamp: Date.now(), ...extra });

test('un móvil y una pantalla de la misma sala se emparejan', async () => {
    const game = await join('game', 'pair');
    const ready = next(game, 'game:ready');
    await join('controller', 'pair');
    await ready;
});

test('el movimiento llega solo a la pantalla de su sala', async () => {
    const [game, other, phone] = [await join('game', 'a'), await join('game', 'b'), await join('controller', 'a')];
    const received = next(game, 'game:enemy-movement');
    const quiet = silent(other, 'game:enemy-movement');
    phone.emit('controller:movement', movement());
    const data = await received;
    assert.deepEqual([data.angle, data.pitch, data.velocity], [10, -5, 2]);
    assert.equal(await quiet, true);
});

for (const [name, extra] of Object.entries({
    'ángulo fuera de rango': { angle: 181 },
    'velocidad fuera de rango': { velocity: 11 },
    'texto en lugar de número': { angle: '10' },
    'texto en lugar de inclinación': { pitch: '5' },
    'marca de tiempo antigua': { timestamp: Date.now() - 60000 },
})) {
    test(`se descarta el movimiento: ${name}`, async () => {
        const [game, phone] = [await join('game', 'drop'), await join('controller', 'drop')];
        const quiet = silent(game, 'game:enemy-movement');
        phone.emit('controller:movement', movement(extra));
        assert.equal(await quiet, true);
    });
}

test('los puntos los fija el servidor, no el cliente', async () => {
    const [game, phone] = [await join('game', 'points'), await join('controller', 'points')];
    const hit = next(phone, 'game:enemy-hit');
    game.emit('game:report-hit', { sphereType: 'RED', points: 999999 });
    assert.equal((await hit).points, 20);

    const quiet = silent(phone, 'game:enemy-hit');
    game.emit('game:report-hit', { sphereType: 'constructor' });
    assert.equal(await quiet, true);
});

test('se rechazan los roles y salas no válidos', async () => {
    for (const data of [{ role: 'admin' }, { role: 'controller', room: { a: 1 } }, { role: 'controller', room: '../x' }]) {
        const socket = open();
        const error = next(socket, 'server:error');
        socket.emit('controller:connect', data);
        assert.ok((await error).errors.length > 0);
    }
});

test('los mensajes vacíos o mal formados no paran el servidor', async () => {
    const phone = await join('controller', 'noise');
    const events = [
        'controller:connect', 'game:connect', 'controller:movement', 'controller:pause', 'controller:calibrate',
        'controller:lobby-navigate', 'controller:lobby-select', 'game:report-hit', 'game:sphere-broken',
        'game:over', 'game:reset', 'game:state-change',
    ];
    for (const event of events) {
        //El último tiene campos que no se pueden convertir a texto
        const bad = { toString: 1, valueOf: 1 };
        const hostile = { role: 'controller', room: bad, paused: bad, difficulty: bad, state: bad, sphereType: bad };
        for (const payload of [undefined, null, 7, 'text', [], hostile]) phone.emit(event, payload);
    }
    //Se usa el mismo móvil para que la respuesta llegue después de todos los mensajes
    const answered = next(phone, 'controller:calibrated');
    phone.emit('controller:calibrate');
    await answered;
    await join('game', 'still-alive');
});

test('la pantalla recibe el aviso cuando se va el móvil', async () => {
    const [game, phone] = [await join('game', 'leave'), await join('controller', 'leave')];
    const left = next(game, 'player:disconnected');
    phone.disconnect();
    assert.equal((await left).role, 'controller');
});

test('se sirven las páginas y scripts, no los archivos del proyecto', async () => {
    for (const page of ['/game/', '/controller/', '/shared/constantes.js', '/vendor/three.min.js']) {
        assert.equal((await fetch(url + page)).status, 200, page);
    }
    for (const page of ['/package.json', '/server/server.js', '/shared/..%2fpackage.json']) {
        assert.equal((await fetch(url + page)).status, 404, page);
    }
});
