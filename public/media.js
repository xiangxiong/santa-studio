const IMAGE_SIZE = 2048;
const VIDEO_SIZE = 960;
const VIDEO_DURATION = 4500;
const VIDEO_RETRY = 'Keep this tab visible while creating the demo video, then try again.';
const FONT = 'Georgia, "Times New Roman", serif';

function outputSize(ratio, kind) {
  const defaultRatio = kind === 'video' ? [16, 9] : [3, 4];
  const match = String(ratio || '').match(/^(\d+)\s*[:/]\s*(\d+)$/);
  const parsed = match ? [Number(match[1]), Number(match[2])] : defaultRatio;
  const [x, y] = parsed.every(value => value > 0 && value <= 32) ? parsed : defaultRatio;
  const max = kind === 'video' ? VIDEO_SIZE : IMAGE_SIZE;
  const scale = max / Math.max(x, y);
  return [Math.max(2, Math.round(x * scale / 2) * 2), Math.max(2, Math.round(y * scale / 2) * 2)];
}

function kindName(kind) {
  if (/video/.test(kind)) return 'video';
  if (/card/.test(kind)) return 'card';
  if (/doorbell|ring.camera/.test(kind)) return 'doorbell';
  if (/sweater/.test(kind)) return 'sweater';
  if (/^santa$|add.santa/.test(kind)) return 'santa';
  if (/avatar|pfp|anime/.test(kind)) return 'avatar';
  return 'photo';
}

function canvas2d(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Image rendering is unavailable in this browser.');
  return { canvas, context };
}

async function readImage(file) {
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    return image;
  } catch {
    throw new Error('This image could not be opened. Try another JPG, PNG, or WebP file.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function cover(context, image, x, y, width, height) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const sourceWidth = width / scale;
  const sourceHeight = height / scale;
  context.drawImage(image, (image.naturalWidth - sourceWidth) / 2,
    (image.naturalHeight - sourceHeight) * 0.35, sourceWidth, sourceHeight, x, y, width, height);
}

function collage(context, images, x, y, width, height, treatment) {
  context.save();
  context.filter = treatment;
  if (images.length === 1) {
    cover(context, images[0], x, y, width, height);
  } else {
    const columns = 2;
    const rows = Math.ceil(images.length / columns);
    const gap = Math.max(4, Math.min(width, height) * 0.012);
    const tileHeight = (height - gap * (rows - 1)) / rows;
    images.forEach((image, index) => {
      const row = Math.floor(index / columns);
      const column = index % columns;
      const rowCount = Math.min(columns, images.length - row * columns);
      const tileWidth = (width - gap * (rowCount - 1)) / rowCount;
      cover(context, image, x + column * (tileWidth + gap), y + row * (tileHeight + gap), tileWidth, tileHeight);
    });
  }
  context.restore();
}

function ellipse(context, x, y, radiusX, radiusY, color, rotation = 0) {
  context.fillStyle = color;
  context.beginPath();
  context.ellipse(x, y, radiusX, radiusY, rotation, 0, Math.PI * 2);
  context.fill();
}

function polygon(context, points, fill) {
  context.beginPath();
  context.moveTo(...points[0]);
  points.slice(1).forEach(point => context.lineTo(...point));
  context.closePath();
  context.fillStyle = fill;
  context.fill();
}

function seededRandom(input) {
  let value = Array.from(input).reduce((hash, letter) => Math.imul(hash ^ letter.codePointAt(0), 16777619), 2166136261);
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function snow(context, width, height, seed, time = 0) {
  const random = seededRandom(seed || 'winter');
  const unit = Math.min(width, height);
  for (let index = 0; index < 80; index += 1) {
    const startX = random();
    const startY = random();
    const opacity = 0.18 + random() * 0.57;
    const radius = (0.8 + random() * 3.2) * unit / 650;
    const x = width * ((startX + Math.sin(time * 1.5 + index) * 0.018 + 1) % 1);
    const y = height * ((startY + time * (0.045 + random() * 0.09)) % 1);
    ellipse(context, x, y, radius, radius, 'rgba(255, 248, 232, ' + opacity + ')');
  }
}

function fillScene(context, width, height, gold) {
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, gold ? '#6c242e' : '#234b3b');
  gradient.addColorStop(0.48, gold ? '#471a26' : '#102f29');
  gradient.addColorStop(1, '#100e18');
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);
}

function pine(context, x, baseline, size, color) {
  context.fillStyle = '#5b3a32';
  context.fillRect(x - size * 0.046, baseline - size * 0.25, size * 0.092, size * 0.25);
  for (let branch = 0; branch < 4; branch += 1) {
    const y = baseline - size * (1 - branch * 0.18);
    const half = size * (0.18 + branch * 0.06);
    polygon(context, [[x, y], [x + half, y + size * 0.36], [x - half, y + size * 0.36]], color);
  }
}

function santa(context, x, y, scale, wave = 0) {
  context.save();
  context.translate(x, y);
  context.scale(scale, scale);
  ellipse(context, 0, 241, 114, 15, '#1b182b66');
  ellipse(context, -46, 222, 40, 18, '#2a2030');
  ellipse(context, 46, 222, 40, 18, '#2a2030');
  ellipse(context, 0, 158, 99, 69, '#ad2634');
  ellipse(context, 0, 149, 93, 63, '#cc3540');
  ellipse(context, -76, 153, 23, 45, '#ac2636', -0.53);
  context.save();
  context.translate(72, 137);
  context.rotate(-0.7 - wave);
  ellipse(context, 0, 28, 23, 49, '#dc4149');
  ellipse(context, 0, 62, 20, 13, '#ffead4');
  ellipse(context, 0, 77, 17, 19, '#aa2738');
  context.restore();
  context.fillStyle = '#f4ddd0';
  context.fillRect(-91, 174, 182, 20);
  context.fillStyle = '#352032';
  context.fillRect(-87, 170, 174, 15);
  context.fillStyle = '#f4bc5b';
  context.fillRect(-16, 164, 32, 27);
  context.fillStyle = '#392331';
  context.fillRect(-8, 171, 16, 13);
  ellipse(context, 0, 59, 71, 62, '#ffc59d');
  ellipse(context, 0, 97, 74, 52, '#fff1dc');
  ellipse(context, -57, 61, 14, 14, '#ef997d');
  ellipse(context, 57, 61, 14, 14, '#ef997d');
  ellipse(context, 0, 49, 58, 33, '#ffc59d');
  ellipse(context, -24, 50, 5, 7, '#382536');
  ellipse(context, 24, 50, 5, 7, '#382536');
  ellipse(context, -37, 62, 9, 5, '#f69a87');
  ellipse(context, 37, 62, 9, 5, '#f69a87');
  ellipse(context, 0, 97, 9, 6, '#934855');
  ellipse(context, -15, 78, 20, 9, '#fff7e9', -0.32);
  ellipse(context, 15, 78, 20, 9, '#fff7e9', 0.32);
  ellipse(context, 0, 66, 13, 8, '#f99f85');
  polygon(context, [[-66, 23], [-51, -15], [-19, -45], [20, -53], [52, -26], [72, 15], [36, 4], [49, 28]], '#da3842');
  ellipse(context, 0, 24, 72, 16, '#fff0df');
  ellipse(context, 73, 13, 15, 15, '#fff1de');
  context.restore();
}

function snowfallGrade(context, width, height, color) {
  const overlay = context.createLinearGradient(0, 0, 0, height);
  overlay.addColorStop(0, color ? '#fddeb52e' : '#dcecff1c');
  overlay.addColorStop(0.61, '#13202500');
  overlay.addColorStop(1, color ? '#351a30a3' : '#14273f9a');
  context.fillStyle = overlay;
  context.fillRect(0, 0, width, height);
}

function sweater(context, width, height, accent) {
  const x = width / 2;
  const y = height * 0.62;
  const size = Math.min(width * 0.66, height * 0.82);
  context.save();
  context.translate(x, y);
  const silhouette = [[-size * 0.17, 0], [-size * 0.34, size * 0.05], [-size * 0.51, size * 0.57], [-size * 0.33, size * 0.63], [-size * 0.25, size * 0.32], [-size * 0.26, size * 0.66], [size * 0.26, size * 0.66], [size * 0.25, size * 0.32], [size * 0.33, size * 0.63], [size * 0.51, size * 0.57], [size * 0.34, size * 0.05], [size * 0.17, 0], [size * 0.12, size * 0.06], [-size * 0.12, size * 0.06]];
  polygon(context, silhouette, accent ? '#932c3f' : '#255b48');
  context.clip();
  for (let band = 1; band < 8; band += 1) {
    const offset = size * band * 0.087;
    context.fillStyle = band % 2 ? '#e9cb93' : '#f9edc9';
    context.fillRect(-size * 0.6, offset, size * 1.2, size * 0.012);
    for (let pattern = -5; pattern <= 5; pattern += 1) {
      const dx = size * pattern * 0.1;
      const r = size * 0.026;
      polygon(context, [[dx, offset + r], [dx + r, offset + r * 2], [dx, offset + r * 3], [dx - r, offset + r * 2]], '#fff3ce');
    }
  }
  context.restore();
}

function textLines(context, value, maxWidth) {
  return String(value).split(/\r?\n/).flatMap(paragraph => {
    const lines = [];
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      if (context.measureText(line ? line + ' ' + word : word).width > maxWidth && line) {
        lines.push(line);
        line = '';
      }
      if (context.measureText(word).width > maxWidth) {
        for (const letter of word) {
          if (context.measureText(line + letter).width > maxWidth && line) {
            lines.push(line);
            line = '';
          }
          line += letter;
        }
      } else {
        line += (line ? ' ' : '') + word;
      }
    }
    lines.push(line);
    return lines;
  });
}

function centeredText(context, value, x, y, availableWidth, size, maxLines, color = '#fff0d3') {
  context.font = 'bold ' + size + 'px ' + FONT;
  context.fillStyle = color;
  context.textAlign = 'center';
  const lines = textLines(context, value, availableWidth);
  lines.slice(0, maxLines).forEach((line, index) => {
    const clipped = index === maxLines - 1 && index < lines.length - 1;
    context.fillText(clipped ? line.trimEnd() + '…' : line, x, y + index * size * 1.2, availableWidth);
  });
}

function badge(context, width, height, label, alignment = 'right') {
  const size = Math.max(14, Math.round(Math.min(width, height) * 0.026));
  context.save();
  context.font = '600 ' + size + 'px system-ui, sans-serif';
  context.textAlign = alignment;
  context.textBaseline = 'middle';
  const distance = size * 1.1;
  const textWidth = context.measureText(label).width;
  const x = alignment === 'right' ? width - distance : distance;
  context.fillStyle = '#100f21b3';
  context.fillRect(alignment === 'right' ? x - textWidth - size * 0.5 : x - size * 0.5,
    height - distance - size * 0.65, textWidth + size, size * 1.33);
  context.fillStyle = '#fff8e9';
  context.fillText(label, x, height - distance);
  context.restore();
}

function paintCard(context, width, height, images, fields, gold, seed) {
  fillScene(context, width, height, gold);
  const left = width * 0.07;
  const top = height * 0.055;
  const frameWidth = width - left * 2;
  const photoHeight = height * 0.57;
  context.strokeStyle = '#f0c674';
  context.lineWidth = Math.min(width, height) * 0.005;
  context.strokeRect(left * 0.55, top * 0.6, width - left * 1.1, height - top * 1.2);
  collage(context, images, left, top, frameWidth, photoHeight, 'saturate(1.08) contrast(1.03)');
  snow(context, width, height, seed);
  const size = Math.min(width * 0.097, height * 0.076);
  const greeting = fields.greeting || fields.cardGreeting || fields.message || 'Merry Christmas';
  const signature = fields.signature || fields.cardSignature || fields.familyName || 'Wishing you a joyful holiday';
  centeredText(context, greeting, width / 2, height * 0.744, frameWidth * 0.92, size, 2);
  centeredText(context, signature, width / 2, height * 0.89, frameWidth * 0.9, size * 0.52, 2, '#f4c873');
}

function paintPhoto(context, width, height, images, kind, template, details, fields, gold, seed) {
  fillScene(context, width, height, gold);
  const editScene = kind === 'santa' || kind === 'doorbell';
  const grading = gold ? 'saturate(1.18) sepia(0.13) contrast(1.06)' : 'saturate(1.08) contrast(1.04)';
  collage(context, images, 0, 0, width, height, editScene || kind === 'sweater' ? 'none' : grading);
  if (kind === 'avatar' || kind === 'photo') {
    snowfallGrade(context, width, height, gold);
    snow(context, width, height, seed);
  }
  if (kind === 'sweater') sweater(context, width, height, gold);
  if (editScene) {
    const direction = String(fields.placement || details || template).toLowerCase();
    const horizontal = direction.includes('left') ? 0.24 : direction.includes('center') ? 0.5 : 0.75;
    santa(context, width * horizontal, height * 0.67, Math.min(width, height) / 950);
  }
  if (kind === 'doorbell') {
    context.fillStyle = '#ffffffdc';
    context.font = 'bold ' + Math.round(Math.min(width, height) * 0.04) + 'px monospace';
    context.textAlign = 'left';
    context.fillText('●   FRONT DOOR', width * 0.045, height * 0.083);
  }
}

function drawVideoFrame(context, width, height, fields, details, template, watermark, time) {
  fillScene(context, width, height, true);
  pine(context, width * 0.15, height * 0.73, height * 0.46, '#315442');
  pine(context, width * 0.86, height * 0.73, height * 0.44, '#315442');
  snow(context, width, height, template || 'santa-video', time);
  const scale = Math.min(width / 290, height / 470);
  santa(context, width / 2, height * 0.23, scale, Math.sin(time * 6) * 0.28);
  const recipient = fields.childName || fields.name || fields.recipient || fields.recipientName;
  const greeting = recipient ? 'Merry Christmas, ' + recipient + '!' : 'Merry Christmas!';
  const message = fields.message || fields.customMessage || fields.script || fields.greeting || details || 'Wishing you a wonderful Christmas.';
  const size = Math.min(width * 0.072, height * 0.07);
  centeredText(context, greeting, width / 2, height * 0.71, width * 0.9, size, 2);
  centeredText(context, message, width / 2, height * 0.83, width * 0.87, size * 0.56, 3, '#f7d593');
  if (watermark) badge(context, width, height, 'Santa Studio · Demo');
}

function verifyVideo(blob) {
  const video = document.createElement('video');
  const url = URL.createObjectURL(blob);
  const minimum = VIDEO_DURATION / 1000 - 0.5;

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(false), 6000);
    function finish(valid) {
      clearTimeout(timeout);
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute('src');
      URL.revokeObjectURL(url);
      if (valid) resolve();
      else reject(new Error(VIDEO_RETRY));
    }

    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration)) {
        finish(video.duration >= minimum);
      } else {
        // Some browser versions do not write a duration to a recorded WebM.
        video.currentTime = minimum;
      }
    };
    video.onseeked = () => finish(video.currentTime >= minimum);
    video.onerror = () => finish(false);
    video.src = url;
  });
}

function recordVideo(canvas, context, fields, details, template, watermark) {
  if (!window.MediaRecorder || !canvas.captureStream) {
    throw new Error('Video recording requires a current desktop or mobile browser with Canvas recording support.');
  }
  if (document.hidden) throw new Error(VIDEO_RETRY);
  const formats = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
  const preferred = formats.find(format => MediaRecorder.isTypeSupported(format));
  const width = canvas.width;
  const height = canvas.height;
  const paint = time => drawVideoFrame(context, width, height, fields, details, template, watermark, time);
  paint(0);
  const stream = canvas.captureStream(24);

  return new Promise((resolve, reject) => {
    const chunks = [];
    let frames;
    let finish;
    let recorder;
    const cleanup = () => {
      clearInterval(frames);
      clearTimeout(finish);
      document.removeEventListener('visibilitychange', checkVisibility);
      stream.getTracks().forEach(track => track.stop());
    };
    const fail = error => {
      if (recorder) recorder.onstop = null;
      cleanup();
      reject(error);
    };
    const checkVisibility = () => {
      if (document.hidden) fail(new Error(VIDEO_RETRY));
    };
    try {
      recorder = new MediaRecorder(stream, preferred ? { mimeType: preferred, videoBitsPerSecond: 1_500_000 } : undefined);
      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => fail(new Error('The demo video could not be recorded. Please try again.'));
      recorder.onstop = async () => {
        cleanup();
        if (chunks.length === 0) {
          reject(new Error(VIDEO_RETRY));
          return;
        }
        const type = (recorder.mimeType || chunks[0].type || 'video/webm').split(';')[0];
        const result = new Blob(chunks, { type });
        try {
          await verifyVideo(result);
          resolve(result);
        } catch (error) {
          reject(error);
        }
      };
      const start = performance.now();
      document.addEventListener('visibilitychange', checkVisibility);
      recorder.start();
      frames = setInterval(() => paint((performance.now() - start) / 1000), 1000 / 24);
      finish = setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop();
      }, VIDEO_DURATION);
    } catch (error) {
      fail(error);
    }
  });
}

function png(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('The generated image could not be saved. Please try again.'));
    }, 'image/png');
  });
}

export async function watermarkImage(blob) {
  const image = await createImageBitmap(blob);
  try {
    const { width, height } = image;
    const { canvas, context } = canvas2d(width, height);
    context.drawImage(image, 0, 0);
    badge(context, width, height, 'Santa Studio');
    return await png(canvas);
  } finally {
    image.close();
  }
}

export async function renderDemo({ kind = 'photo', files = [], ratio, watermark = true, template = '', details = '', fields = {} } = {}) {
  const mode = kindName(kind);
  const [width, height] = outputSize(ratio || (mode === 'avatar' ? '1:1' : null), mode);
  const { canvas, context } = canvas2d(width, height);
  const templateName = typeof template === 'string' ? template : template.title || template.name || template.id || '';
  const seed = templateName + ':' + details;
  let blob;
  if (mode === 'video') {
    blob = await recordVideo(canvas, context, fields, details, templateName, watermark);
  } else {
    if (!files.length) throw new Error('Choose at least one photo to create a demo result.');
    const images = await Promise.all(Array.from(files, readImage));
    const gold = !/snow|winter|icy|blue|green/i.test(seed);
    if (mode === 'card') {
      paintCard(context, width, height, images, fields, gold, seed);
    } else {
      paintPhoto(context, width, height, images, mode, templateName, details, fields, gold, seed);
    }
    if (watermark) badge(context, width, height, 'Santa Studio · Demo');
    blob = await png(canvas);
  }
  const extension = blob.type.split('/')[1];
  return { blob, filename: 'santa-studio-' + mode + '.' + extension, type: blob.type, extension, width, height };
}
