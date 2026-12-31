/** Two databases for ./try, such as a small weather station and a music player keep. */
import fs from 'node:fs'
import path from 'node:path'

export async function files(home) {
  const { DatabaseSync } = await import('node:sqlite')
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const pick = (all) => all[Math.floor(random() * all.length)]
  const make = (name, fill) => {
    const file = path.join(home, name)
    if (fs.existsSync(file)) return
    const db = new DatabaseSync(file)
    db.exec('PRAGMA journal_mode = WAL; BEGIN')
    fill(db)
    db.exec('COMMIT')
    db.close()
  }
  make('weather.db', (db) => {
    db.exec(`CREATE TABLE sensors (id INTEGER PRIMARY KEY, name TEXT NOT NULL, room TEXT, model TEXT, battery REAL, settings TEXT, photo BLOB, added TEXT);
      CREATE TABLE readings (id INTEGER PRIMARY KEY, at TEXT NOT NULL, sensor INTEGER, temperature REAL, humidity REAL, pressure REAL, note TEXT);
      CREATE TABLE alerts (id INTEGER PRIMARY KEY, at TEXT, level TEXT, message TEXT, details TEXT, seen INTEGER);
      CREATE TABLE rooms (name TEXT PRIMARY KEY, floor INTEGER, warmest REAL) WITHOUT ROWID;
      CREATE VIEW latest AS SELECT s.name, s.room, r.temperature, r.humidity, max(r.at) AS at FROM readings r JOIN sensors s ON s.id = r.sensor GROUP BY s.id;
      CREATE INDEX by_time ON readings (at);`)
    const rooms = [['Balcony', 1, 31.4], ['Bedroom', 1, 24.8], ['Cellar', -1, 16.2], ['Kitchen', 0, 27.9], ['Living room', 0, 25.6]]
    rooms.forEach((r) => db.prepare('INSERT INTO rooms VALUES (?, ?, ?)').run(...r))
    const names = [['Balcony door', 0, 'DHT22'], ['Bed', 1, 'BME280'], ['Wine shelf', 2, 'SHT31'], ['Oven side', 3, 'BME280'], ['Window sill', 4, 'BME680'], ['Bookshelf', 4, 'DHT22']]
    names.forEach(([name, room, model], i) => db.prepare('INSERT INTO sensors VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(i + 1, name, rooms[room][0], model, [0.92, 0.41, 0.77, 0.08, 1, null][i], JSON.stringify({ every: 60, unit: 'C', pins: [4, 17 + i], offset: { temperature: -0.4, humidity: 1.5 }, enabled: i !== 5 }), i % 2 ? null : Uint8Array.from({ length: 3000 + i * 900 }, (_, n) => [0x89, 0x50, 0x4e, 0x47][n] ?? (n * 31) % 256), `2026-0${i + 2}-1${i} 09:2${i}`))
    const add = db.prepare('INSERT INTO readings (at, sensor, temperature, humidity, pressure, note) VALUES (?, ?, ?, ?, ?, ?)')
    for (let i = 0; i < 24000; i++) {
      const at = new Date(Date.UTC(2026, 11, 14, 0, i)).toISOString().slice(0, 16).replace('T', ' ')
      const day = Math.sin((i / 1440) * Math.PI * 2 - 2)
      add.run(at, (i % 6) + 1, +(17 + (i % 6) + day * 4 + random()).toFixed(1), +(52 - day * 9 + random() * 3).toFixed(1), +(1013 + Math.sin(i / 3000) * 12).toFixed(1), random() < 0.01 ? pick(['Window open', 'Battery changed', 'Moved to the shelf']) : null)
    }
    const alert = db.prepare('INSERT INTO alerts (at, level, message, details, seen) VALUES (?, ?, ?, ?, ?)')
    for (let i = 0; i < 64; i++) alert.run(`2026-12-${String(1 + (i % 28)).padStart(2, '0')} ${String(i % 24).padStart(2, '0')}:14`, pick(['info', 'warning', 'critical']), pick(['It is too warm in the cellar', 'The battery of “Oven side” is almost empty', 'No reading for 10 minutes', 'Frost on the balcony tonight. Bring the plants in, and close the window in the bedroom before you go to sleep']), JSON.stringify({ sensor: 1 + (i % 6), limit: 18, was: +(18 + random() * 6).toFixed(1), sent: ['mail', 'phone'] }), i % 3 ? 1 : 0)
  })
  make('music.sqlite', (db) => {
    db.exec('CREATE TABLE artists (id INTEGER PRIMARY KEY, name TEXT, country TEXT); CREATE TABLE albums (id INTEGER PRIMARY KEY, artist INTEGER, title TEXT, year INTEGER, cover BLOB); CREATE TABLE tracks (id INTEGER PRIMARY KEY, album INTEGER, title TEXT, seconds INTEGER, plays INTEGER, liked INTEGER); CREATE TABLE playlists (id INTEGER PRIMARY KEY, name TEXT)')
    const words = ['River', 'Copper', 'Late', 'Garden', 'Signal', 'Paper', 'North', 'Glass', 'Slow', 'Harbour', 'Little', 'Engine']
    const two = () => `${pick(words)} ${pick(words)}`
    for (let i = 0; i < 40; i++) db.prepare('INSERT INTO artists (name, country) VALUES (?, ?)').run(two(), pick(['Azerbaijan', 'Germany', 'Iceland', 'Japan', 'Brazil']))
    for (let i = 0; i < 120; i++) db.prepare('INSERT INTO albums (artist, title, year, cover) VALUES (?, ?, ?, ?)').run(1 + (i % 40), two(), 1970 + (i % 56), new Uint8Array(20000 + i * 10))
    for (let i = 0; i < 1400; i++) db.prepare('INSERT INTO tracks (album, title, seconds, plays, liked) VALUES (?, ?, ?, ?, ?)').run(1 + (i % 120), two(), 90 + Math.floor(random() * 300), Math.floor(random() ** 3 * 500), random() < 0.2 ? 1 : 0)
  })
}
