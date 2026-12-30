/**
APP.JS
Configuración de Express
Define rutas, middleware y configuración HTTP
NO incluye Socket.IO (eso va en server.js)
*/

const express = require('express');
const path = require('path');

//Crear app Express
const app = express();


app.disable('x-powered-by');

//Servir archivos estáticos - movil
app.use(
    '/controller',
    express.static(path.join(__dirname, '../public/controller'))
);

//Servir archivos estáticos - Juego (pantalla grande)
app.use('/game', express.static(path.join(__dirname, '../public/game')));

//Servir archivos estáticos - compartidos
app.use(
    '/shared',
    express.static(path.join(__dirname, '../compartido'))
);

//Three.js, instalado con npm
app.get('/vendor/three.min.js', (req, res) => {
    res.sendFile(path.join(path.dirname(require.resolve('three/package.json')), 'build/three.min.js'));
});

//Ruta raíz: mostrar información del servidor
app.get('/', (req, res) => {
    res.json({
        name: 'RehaBlade',
        version: '1.0.0',
        description: 'Rehabilitation gamification platform using gestures',
        endpoints: {
            controller: '/controller',
            game: '/game',
        },
    });
});

//Ruta para el móvil
//Head: comprobación de disponibilidad
app.head('/controller', (req, res) => {
    res.sendStatus(200);
});

//Get: cargar interfaz del controlador
app.get('/controller/', (req, res) => {
    res.sendFile(
        path.join(__dirname, '../public/controller/index.html')
    );
});

//Ruta para la pantalla
//Head: comprobación de disponibilidad
app.head('/game', (req, res) => {
    res.sendStatus(200);
});

//Get: cargar interfaz del juego
app.get('/game/', (req, res) => {
    res.sendFile(path.join(__dirname, '../public/game/index.html'));
});

//Ruta no encontrada
app.use((req, res) => {
    res.status(404).json({
        error: 'Ruta no encontrada',
        path: req.path,
        method: req.method,
    });
});

//Errores no capturados
app.use((err, req, res, _next) => {
    console.error('Error no capturado:', err);
    res.status(500).json({
        error: 'Error interno del servidor',
    });
});

//Exportar
module.exports = app;
