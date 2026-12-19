/**
 * Demo data generator for EventFlow.
 *   node scripts/seed.js            -> creates/refreshes demo@eventflow.dev
 *
 * The data has realistic patterns built in (weekend and evening events do
 * better, Technology/Workshop draw more people, publishing early helps),
 * so the ML recommendations, health scores and AI assistant have
 * something real to find. Only the demo user's data is touched.
 */
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const DEMO = { email: process.env.DEMO_EMAIL || 'demo@eventflow.dev', password: process.env.DEMO_PASSWORD || 'Demo@1234', name: 'Demo Organizer' };
const DAY = 864e5;

// Seeded RNG so every run produces the same dataset
let seed = 20261219;
const rand = () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const between = (a, b) => a + rand() * (b - a);
const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(2 * Math.PI * rand());

const CATEGORY = {
  Technology: { mult: 1.45, ages: [19, 24] },
  Workshop: { mult: 1.25, ages: [20, 26] },
  Career: { mult: 1.1, ages: [21, 27] },
  Networking: { mult: 0.9, ages: [24, 34] },
  Cultural: { mult: 1.0, ages: [18, 25] },
  Sports: { mult: 0.7, ages: [18, 23] },
};
const DAY_MULT = [1.15, 0.75, 0.8, 0.85, 0.85, 1.0, 1.6]; // Sun..Sat
const slotMult = (h) => (h >= 17 && h < 21 ? 1.3 : h < 12 ? 0.85 : 1.0);

const TITLES = {
  Technology: ['Intro to Generative AI', 'Web Dev Bootcamp Day', 'Cloud Native Meetup', 'Data Science Demo Day', 'Cybersecurity Capture the Flag', 'Open Source Contribution Sprint'],
  Workshop: ['Figma for Beginners', 'Public Speaking Workshop', 'Resume Building Workshop', 'Git & GitHub Hands-on', 'Photography Basics'],
  Career: ['Product Management Panel', 'Mock Interview Marathon', 'Higher Studies Abroad Talk', 'Freelancing 101'],
  Networking: ['Founders Coffee Meetup', 'Alumni Connect Evening', 'Women in Tech Mixer'],
  Cultural: ['Music Night Unplugged', 'Pongal Celebration', 'Stand-up Comedy Open Mic', 'Art & Craft Fair'],
  Sports: ['5K Fun Run', 'Inter-Department Cricket', 'Chess Rapid Tournament'],
};
const LOCATIONS = ['Coimbatore - Innovation Hub', 'Main Auditorium, Coimbatore', 'Online (Google Meet)', 'Seminar Hall B', 'Co-working Space, RS Puram'];
const FIRST = ['Arun', 'Priya', 'Karthik', 'Divya', 'Rahul', 'Sneha', 'Vignesh', 'Meera', 'Aditya', 'Lakshmi', 'Suresh', 'Ananya', 'Hari', 'Kavya', 'Nikhil', 'Pooja', 'Rohan', 'Swathi', 'Ajay', 'Nithya'];
const LAST = ['Kumar', 'R', 'S', 'Raman', 'Iyer', 'Menon', 'Nair', 'Prakash', 'Sharma', 'Reddy'];

function longDescription(title, cat) {
  return `${title} is a ${cat.toLowerCase()} session for students and early-career professionals. You'll learn practical skills from experienced speakers, work on hands-on activities and meet people who share your interests. Agenda: welcome and introductions, main session, Q&A and networking. Certificates for all attendees.`;
}

// Registration times skew towards the event date (most people sign up late).
function registrationTime(created, end) {
  const u = Math.pow(rand(), 0.55);
  return new Date(created.getTime() + u * (end.getTime() - created.getTime()));
}

function makePeople(n, ageRange, used) {
  const people = [];
  for (let i = 0; i < n; i++) {
    let email;
    let name;
    // Reuse returning participants sometimes (realistic, and enables re-invite insights)
    if (used.length > 30 && rand() < 0.3) {
      ({ name, email } = pick(used));
    } else {
      const f = pick(FIRST); const l = pick(LAST);
      name = `${f} ${l}`;
      email = `${f}.${l}${Math.floor(rand() * 900 + 100)}@example.com`.toLowerCase();
      used.push({ name, email });
    }
    const age = rand() < 0.06 ? null : Math.round(between(ageRange[0], ageRange[1]) + gauss() * 2);
    people.push({ name, email, age: age && Math.max(16, age) });
  }
  return people;
}

async function insertMany(client, table, cols, rows) {
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const values = [];
    const params = [];
    chunk.forEach((r, j) => {
      values.push(`(${cols.map((_, k) => `$${j * cols.length + k + 1}`).join(',')})`);
      params.push(...r);
    });
    await client.query(`INSERT INTO ${table} (${cols.join(',')}) VALUES ${values.join(',')}`, params);
  }
}

async function main() {
  const client = await pool.connect();
  const now = new Date();
  try {
    await client.query('BEGIN');
    const hash = await bcrypt.hash(DEMO.password, 10);
    const { rows: [user] } = await client.query(
      `INSERT INTO users (email, password, name) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE SET password = EXCLUDED.password, name = EXCLUDED.name RETURNING id`,
      [DEMO.email, hash, DEMO.name]
    );
    await client.query('DELETE FROM activity_logs WHERE user_id = $1 OR event_id IN (SELECT id FROM events WHERE organizer_id = $1)', [user.id]);
    await client.query('DELETE FROM events WHERE organizer_id = $1', [user.id]);
    const { rows: [t] } = await client.query("SELECT to_regclass('public.chat_messages') AS t");
    if (t.t) await client.query('DELETE FROM chat_messages WHERE user_id = $1', [user.id]);

    const used = [];
    const specs = [];

    // 26 past events over the last ~7 months
    for (let i = 0; i < 26; i++) {
      const cat = pick(Object.keys(CATEGORY));
      const start = new Date(now.getTime() - between(4, 210) * DAY);
      start.setHours(pick([10, 11, 14, 15, 18, 18, 19, 20]), pick([0, 30]), 0, 0);
      const lead = pick([7, 10, 14, 21, 25, 30, 35]);
      specs.push({ cat, title: pick(TITLES[cat]), start, lead, past: true });
    }

    // Upcoming events, each set up to show a different situation
    const at = (days, hour) => { const d = new Date(now.getTime() + days * DAY); d.setHours(hour, 0, 0, 0); return d; };
    const nextSat = (6 - now.getDay() + 7) % 7 || 7;
    specs.push(
      { cat: 'Workshop', title: 'AI & ML Workshop: Build Your First Chatbot', start: at(nextSat + 7, 18), lead: 24, past: false, health: 'good' },
      { cat: 'Technology', title: 'Python Pair-Programming Meetup', start: at(nextSat + 8, 17), lead: nextSat + 14, past: false, health: 'ok' },
      { cat: 'Networking', title: 'Startup Networking Night', start: at(5, 19), lead: 14, past: false, health: 'low_reach' },
      { cat: 'Career', title: 'Cloud Careers Panel', start: at(12, 11), lead: 20, past: false, health: 'low_conversion', description: 'Panel on cloud jobs.' },
      { cat: 'Technology', title: 'Inter-College Hackathon 2027', start: at(30, 9), lead: 40, past: false, health: 'early' },
    );

    let totals = { events: 0, participants: 0, logs: 0 };
    for (const s of specs) {
      const created = new Date(s.start.getTime() - s.lead * DAY);
      const { rows: [ev] } = await client.query(
        `INSERT INTO events (title, description, category, start_date, end_date, location, organizer_id, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [s.title, s.description || longDescription(s.title, s.cat), s.cat, s.start, new Date(s.start.getTime() + between(2, 4) * 3600e3), pick(LOCATIONS), user.id, created]
      );
      totals.events++;

      // Expected final registrations from the built-in patterns
      const mult = CATEGORY[s.cat].mult * DAY_MULT[s.start.getDay()] * slotMult(s.start.getHours()) * (s.lead >= 21 ? 1.3 : 1);
      let finalRegs = Math.max(2, Math.round(22 * mult * (1 + gauss() * 0.18)));
      let conversion = Math.min(0.45, Math.max(0.06, 0.2 + gauss() * 0.04));
      if (s.health === 'low_reach') { finalRegs = 3; conversion = 0.25; }
      if (s.health === 'low_conversion') { finalRegs = 6; conversion = 0.05; }

      const end = s.past ? s.start : now;
      const progress = s.past ? 1 : Math.min(1, (now - created) / (s.start - created));
      const regsSoFar = s.past ? finalRegs : s.health === 'low_reach' || s.health === 'low_conversion' ? finalRegs : Math.round(finalRegs * Math.pow(progress, 1.6));
      const viewsSoFar = Math.round(regsSoFar / conversion + (s.health === 'low_reach' ? 2 : rand() * 8));

      const people = makePeople(regsSoFar, CATEGORY[s.cat].ages, used);
      await insertMany(client, 'participants', ['event_id', 'name', 'email', 'age', 'registered_at'],
        people.map((p) => [ev.id, p.name, p.email, p.age, registrationTime(created, end)]));
      totals.participants += people.length;

      const logs = [];
      for (let v = 0; v < viewsSoFar; v++) logs.push([ev.id, user.id, 'view', registrationTime(created, end)]);
      for (let r = 0; r < regsSoFar; r++) logs.push([ev.id, user.id, 'register', registrationTime(created, end)]);
      // One past event went viral for a day: gives the anomaly detector something to find
      if (s.past && !totals.viral && (now - s.start) < 40 * DAY) {
        const viralDay = new Date(s.start.getTime() - 3 * DAY);
        for (let v = 0; v < 120; v++) logs.push([ev.id, user.id, 'view', new Date(viralDay.getTime() + rand() * 8 * 3600e3)]);
        totals.viral = s.title;
      }
      await insertMany(client, 'activity_logs', ['event_id', 'user_id', 'action_type', 'timestamp'], logs);
      totals.logs += logs.length;
    }

    await client.query('COMMIT');
    console.log(`✅ Seeded ${totals.events} events, ${totals.participants} participants, ${totals.logs} activity logs`);
    console.log(`   Log in with ${DEMO.email} / ${DEMO.password}`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Seed failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
