import fs from 'node:fs';
import path from 'node:path';

// Logger simples em JSON (uma linha por evento): stdout + ficheiro <LOG_DIR>/app.log.
// Nunca regista palavras-passe nem tokens.

export function createLogger({ dir = './logs', silent = false } = {}) {
  let stream = null;
  if (!silent) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      stream = fs.createWriteStream(path.join(dir, 'app.log'), { flags: 'a' });
      stream.on('error', () => { stream = null; });
    } catch {
      stream = null; // sem ficheiro: continua só com stdout
    }
  }

  function write(level, msg, meta = {}) {
    if (silent) return;
    const line = JSON.stringify({ time: new Date().toISOString(), level, msg, ...meta });
    if (level === 'error') console.error(line);
    else console.log(line);
    if (stream) stream.write(line + '\n');
  }

  return {
    info: (msg, meta) => write('info', msg, meta),
    warn: (msg, meta) => write('warn', msg, meta),
    error: (msg, meta) => write('error', msg, meta),
  };
}
