# RehaBlade

Un juego para ejercitar el brazo con dos pantallas. El móvil es la espada: inclínalo para moverla y agítalo para cortar las esferas de la pantalla grande.

![Pantalla de juego: una espada, esferas de colores y la puntuación](docs/game.png)

## Pruébalo sin móvil

Necesita Node.js 20 o posterior.

```bash
npm ci
npm start
```

1. Abre <http://localhost:3000/game/>.
2. En otra ventana, al lado, abre <http://localhost:3000/controller/?simulate=1>.
3. En la ventana del mando, mueve el ratón para elegir el nivel y mantén pulsado el botón para confirmar.
4. Mantén pulsado el botón mientras te mueves para cortar. Cada ronda dura 60 segundos.

### Con móvil

Los navegadores solo dan los datos de movimiento a páginas servidas por HTTPS. Pon un proxy o un túnel HTTPS delante del servidor y abre `/controller/` en el móvil.

`/game/?camera=1` sigue además tu brazo derecho con la webcam. Descarga MediaPipe y su modelo de Google y jsDelivr. El vídeo se procesa en el navegador y nunca se envía a este servidor.

## El problema

Repetir ejercicios con el brazo es aburrido y muchas personas lo dejan. El prototipo los convierte en rondas cortas con un móvil y una pantalla que la gente ya tiene. Es un prototipo, no un producto sanitario.

## Arquitectura

```mermaid
flowchart LR
  P["Móvil: movimiento, voz, vibración"] <-- "Socket.IO" --> S[Servidor Node.js]
  S <-- "Socket.IO" --> G["Pantalla: escena 3D, colisiones, rondas"]
```

- El móvil envía los ángulos y la velocidad 20 veces por segundo, promediados para reducir el ruido de los sensores.
- El servidor valida los eventos y los reenvía entre el móvil y la pantalla de una misma sala. La interfaz usa una sola sala, pensada para un móvil y una pantalla.
- La pantalla dibuja la escena, detecta las colisiones y controla la ronda.
- Cuatro tipos de esfera se distinguen por tamaño, puntos y velocidad necesaria. Tres niveles cambian la frecuencia con que aparece cada una.
- Las órdenes de voz en español permiten pausar, calibrar y seleccionar.

## Cambios en esta versión

- Un mensaje vacío paraba el servidor original. Ahora se comprueban todos los mensajes, y los puntos de cada golpe salen de la configuración del servidor.
- Tras un golpe fuerte, el juego contaba como golpe cualquier movimiento lento. Ahora la velocidad sigue la del móvil.
- Si el móvil se reconecta durante una ronda, la ronda continúa.
- La espada 3D descargada se cambió por formas sencillas, porque no se conocía su licencia.
- La webcam está apagada salvo que se pida. Se añadió un simulador con ratón.

## Pruebas

```bash
npm test
npm run lint
```

12 pruebas arrancan el servidor real y comprueban el emparejamiento, el aislamiento de las salas, la validación de datos y los mensajes mal formados. También se jugó una ronda completa en un navegador real con el simulador, con una reconexión incluida. Esta versión **no** se ha vuelto a probar con un móvil físico, el control por voz ni la webcam. Queda por comprobar con un móvil si la velocidad mínima de las esferas verdes es demasiado baja.

## Autoría

Proyecto de un equipo de tres personas, hecho en 2026. Escribí la primera versión del mando móvil y de la pantalla de juego. El resto del equipo hizo el servidor, la interfaz, la mayor parte del desarrollo posterior del juego y el seguimiento con webcam. Usé herramientas de IA como ayuda para escribir mi parte.

Esta versión se preparó en diciembre de 2026 con ayuda de IA.

## Tecnologías

JavaScript · Node.js · Express · Socket.IO · Three.js · MediaPipe (opcional)

Publicado para mostrarlo en mi portfolio, con permiso del equipo. Todos los derechos reservados por los autores. Las dependencias instaladas con npm conservan sus propias licencias.
