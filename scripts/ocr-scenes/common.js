// Shared helpers for the OCR benchmark scenes: a procedural "photo" so no real photo has to be committed.
// Seeded, so every render of a scene gives the same pixels.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// A night-time office building under a dusk sky, with lit windows, trees and grain, drawn into a canvas.
function drawPhoto(canvas, seed = 1, mood = 'night') {
  const random = rng(seed);
  const w = canvas.width = canvas.clientWidth;
  const h = canvas.height = canvas.clientHeight;
  const c = canvas.getContext('2d');
  const sky = c.createLinearGradient(0, 0, 0, h);
  if (mood === 'night') {
    sky.addColorStop(0, '#0b1a33'); sky.addColorStop(0.6, '#1d3a66'); sky.addColorStop(1, '#2a4370');
  } else {
    sky.addColorStop(0, '#7fa7d6'); sky.addColorStop(0.7, '#c9dcef'); sky.addColorStop(1, '#e8eef2');
  }
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);
  // Building
  const bx = w * 0.12, by = h * 0.3, bw = w * 0.72, bh = h * 0.62;
  c.fillStyle = mood === 'night' ? '#3b4c66' : '#d9d6cf';
  c.fillRect(bx, by, bw, bh);
  c.fillStyle = mood === 'night' ? '#2a3850' : '#b9b5ad';
  c.fillRect(bx, by, bw, h * 0.03);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 14; col++) {
      const x = bx + 20 + col * (bw - 40) / 14, y = by + 40 + row * bh / 3.3;
      const lit = random() > 0.45;
      c.fillStyle = mood === 'night' ? (lit ? `rgba(255,${200 + random() * 40},${120 + random() * 60},0.85)` : '#1a2232') : '#6d8193';
      c.fillRect(x, y, (bw - 40) / 14 - 14, bh / 5);
    }
  }
  // Trees
  for (let i = 0; i < 40; i++) {
    const x = random() * w, r = 20 + random() * 60, y = h - random() * h * 0.15;
    c.fillStyle = mood === 'night' ? `rgba(8,14,22,${0.7 + random() * 0.3})` : `rgba(40,70,40,${0.7 + random() * 0.3})`;
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  }
  // Grain
  const image = c.getImageData(0, 0, w, h);
  for (let i = 0; i < image.data.length; i += 4) {
    const n = (random() - 0.5) * 18;
    image.data[i] += n; image.data[i + 1] += n; image.data[i + 2] += n;
  }
  c.putImageData(image, 0, 0);
}

document.querySelectorAll('canvas[data-photo]').forEach((canvas) => {
  drawPhoto(canvas, Number(canvas.dataset.seed || 1), canvas.dataset.photo);
});
