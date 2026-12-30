/**
 * SIMULATOR.JS - Controlador sin móvil (/controller?simulate=1)
 *
 * Genera los mismos eventos que los sensores reales a partir del ratón:
 * - mover el ratón inclina el móvil (centro de la ventana = reposo)
 * - mantener pulsado = sacudida / golpe
 */

(function () {
    'use strict';

    if (!new URLSearchParams(location.search).has('simulate')) return;

    const REST_G = 9.81 * 0.5;
    const SWING_G = 9.81 * 4;
    let gamma = 0;
    let beta = 0;
    let swinging = false;

    window.addEventListener('mousemove', (event) => {
        gamma = (event.clientX / window.innerWidth - 0.5) * 90;
        beta = (event.clientY / window.innerHeight - 0.5) * 80;
    });
    window.addEventListener('mousedown', () => { swinging = true; });
    window.addEventListener('mouseup', () => { swinging = false; });

    setInterval(() => {
        const orientation = new Event('deviceorientation');
        orientation.gamma = gamma;
        orientation.beta = beta;
        window.dispatchEvent(orientation);

        const motion = new Event('devicemotion');
        motion.accelerationIncludingGravity = { x: swinging ? SWING_G : REST_G, y: 0, z: 0 };
        window.dispatchEvent(motion);
    }, 25);
})();
