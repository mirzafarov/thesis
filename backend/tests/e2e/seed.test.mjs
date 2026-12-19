// Repeat test for the seed script: no hard-coded or weak default passwords, and running the seed again
// never resets an existing account's password. Uses temporary @example.test accounts and removes them afterwards.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { BACKEND } from './helpers.mjs';

const req = createRequire(path.join(BACKEND, 'package.json'));
const { PrismaClient } = req('@prisma/client');
const bcrypt = req('bcryptjs');
const prisma = new PrismaClient();

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -> ' + extra : ''}`); };

const tag = crypto.randomBytes(4).toString('hex');
const ADMIN = `seedadmin-${tag}@example.test`;
const USER = `seeduser-${tag}@example.test`;
const ADMIN2 = `seedadmin2-${tag}@example.test`;
const USER2 = `seeduser2-${tag}@example.test`;
const strong1 = `First-Strong-Pass-${tag}`;
const strong2 = `Second-Strong-Pass-${tag}`;

function runSeed(env) {
  const r = spawnSync('npx', ['tsx', 'prisma/seed.ts'], {
    cwd: BACKEND, shell: process.platform === 'win32', encoding: 'utf8',
    env: { ...process.env, SEED_ADMIN_PASSWORD: '', SEED_USER_PASSWORD: '', ...env },
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
const projectsOf = async email => prisma.project.count({ where: { members: { some: { user: { email } } } } });

try {
  const source = fs.readFileSync(path.join(BACKEND, 'prisma', 'seed.ts'), 'utf8');
  check('seed script contains no hard-coded passwords', !/admin123|togrul123/.test(source));

  // 1. A weak password is refused and nothing is created
  const weak = runSeed({ SEED_ADMIN_EMAIL: ADMIN, SEED_USER_EMAIL: USER, SEED_ADMIN_PASSWORD: 'admin123' });
  check('weak administrator password is refused', weak.code !== 0 && /at least 15 characters/.test(weak.out), weak.out.trim().split('\n').pop());
  check('no administrator created with a weak password', !(await prisma.user.findUnique({ where: { email: ADMIN } })));

  // 2. First run with strong passwords creates the accounts, without printing the passwords
  const first = runSeed({ SEED_ADMIN_EMAIL: ADMIN, SEED_USER_EMAIL: USER, SEED_ADMIN_PASSWORD: strong1, SEED_USER_PASSWORD: strong1 });
  const admin1 = await prisma.user.findUnique({ where: { email: ADMIN } });
  check('administrator created on first run', first.code === 0 && admin1?.systemRole === 'ADMIN', first.out.trim().split('\n').pop());
  check('administrator password is the configured one', !!admin1 && (await bcrypt.compare(strong1, admin1.passwordHash)));
  check('configured passwords are not printed', !first.out.includes(strong1));
  check('sample project created once', (await projectsOf(USER)) === 1);

  // 3. Running the seed again (with other passwords) changes nothing
  const second = runSeed({ SEED_ADMIN_EMAIL: ADMIN, SEED_USER_EMAIL: USER, SEED_ADMIN_PASSWORD: strong2, SEED_USER_PASSWORD: strong2 });
  const admin2 = await prisma.user.findUnique({ where: { email: ADMIN } });
  check('second run succeeds', second.code === 0, second.out.trim().split('\n').pop());
  check('existing administrator password is NOT reset', !!admin2 && admin2.passwordHash === admin1.passwordHash && (await bcrypt.compare(strong1, admin2.passwordHash)) && !(await bcrypt.compare(strong2, admin2.passwordHash)));
  check('no duplicate sample project on second run', (await projectsOf(USER)) === 1);

  // 4. Without a configured password a random strong one is generated and shown once
  const gen = runSeed({ SEED_ADMIN_EMAIL: ADMIN2, SEED_USER_EMAIL: USER2 });
  const m = gen.out.match(new RegExp(`Administrator: ${ADMIN2.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} / (\\S+)`));
  const admin3 = await prisma.user.findUnique({ where: { email: ADMIN2 } });
  check('random administrator password generated (>= 15 characters)', !!m && m[1].length >= 15 && !!admin3 && (await bcrypt.compare(m[1], admin3.passwordHash)));
} catch (e) {
  fail++; console.log('FAIL  unexpected error', e);
} finally {
  const users = await prisma.user.findMany({ where: { email: { in: [ADMIN, USER, ADMIN2, USER2] } }, select: { id: true } });
  for (const u of users) {
    await prisma.auditLog.updateMany({ where: { userId: u.id }, data: { userId: null } });
    await prisma.meeting.deleteMany({ where: { organizerId: u.id } });
    await prisma.project.deleteMany({ where: { members: { some: { userId: u.id } } } });
    await prisma.user.delete({ where: { id: u.id } });
  }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed (removed ${users.length} temporary seed accounts)`);
}

process.exitCode = fail > 0 ? 1 : 0;
