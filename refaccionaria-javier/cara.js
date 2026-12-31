'use strict';
// Reconocimiento dentro del celular (face-api, licencia MIT). No envía nada a internet.
window.Cara = (() => {
  const LIM = .48, MARGEN = .06; // qué tan parecido debe ser, y cuánto más que el segundo candidato
  let op;
  async function cargar() {
    await faceapi.tf.ready();
    await Promise.all([faceapi.nets.tinyFaceDetector, faceapi.nets.faceLandmark68Net, faceapi.nets.faceRecognitionNet].map(n => n.loadFromUri('.')));
    op = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: .5 });
  }
  // giro: 0 al frente; positivo hacia la izquierda de la persona, negativo hacia su derecha.
  function giro(p) { const a = p[0], b = p[16], n = p[30], w = Math.hypot(b.x - a.x, b.y - a.y); return ((n.x - a.x) * (b.x - a.x) + (n.y - a.y) * (b.y - a.y)) / (w * w) - .5; }
  async function mirar(video) {
    const w = video.videoWidth; if (!w) return { n: 0 };
    const xs = (await faceapi.detectAllFaces(video, op).withFaceLandmarks()).sort((a, b) => b.detection.box.area - a.detection.box.area); if (!xs.length) return { n: 0 };
    const uno = xs[0], cerca = xs.filter(x => x.detection.box.area > uno.detection.box.area * .45).length;
    return { n: cerca, tam: uno.detection.box.width / Math.min(w, video.videoHeight), giro: giro(uno.landmarks.positions) };
  }
  async function leer(video) {
    const xs = await faceapi.detectAllFaces(video, op).withFaceLandmarks().withFaceDescriptors(); if (!xs.length) return null;
    xs.sort((a, c) => c.detection.box.area - a.detection.box.area); return Array.from(xs[0].descriptor);
  }
  const dist = (a, b) => { let s = 0; for (let i = 0; i < 128; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s); };
  // Distancia a una persona: promedio de sus dos muestras más parecidas.
  const aPersona = (d, e) => { const x = e.rostros.map(r => dist(d, r)).sort((a, b) => a - b); return (x[0] + (x[1] ?? x[0])) / 2; };
  function quien(d, gente) {
    const x = gente.filter(e => e.rostros?.length).map(e => ({ e, d: aPersona(d, e) })).sort((a, b) => a.d - b.d);
    if (!x.length || x[0].d > LIM || (x[1] && x[1].d - x[0].d < MARGEN)) return null; return x[0];
  }
  return { cargar, mirar, leer, dist, aPersona, quien };
})();
