import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

/**
 * Initial accounts for a new installation.
 *
 * Security rules (no hard-coded passwords):
 *  - Passwords come from the environment (SEED_ADMIN_PASSWORD, SEED_USER_PASSWORD). A password shorter than
 *    15 characters is refused.
 *  - Without one, a random password is generated and printed once, so it can be changed after the first login.
 *  - An account that already exists is never changed: running the seed again does not reset any password.
 *  - The sample project and meeting are created only together with a new sample user.
 */
const MIN_LENGTH = 15;
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || 'admin@safezone.com';
const USER_EMAIL = process.env.SEED_USER_EMAIL || 'togrul@test.com';

function choosePassword(envName: string): { password: string; generated: boolean } {
  const fromEnv = process.env[envName];
  if (fromEnv !== undefined && fromEnv !== '') {
    if (fromEnv.length < MIN_LENGTH) {
      throw new Error(`${envName} must be at least ${MIN_LENGTH} characters long.`);
    }
    return { password: fromEnv, generated: false };
  }
  return { password: crypto.randomBytes(18).toString('base64url'), generated: true };
}

async function main() {
  console.log('Seeding database...');
  const created: string[] = [];

  // Administrator: created only if missing, never reset
  const admin = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL } });
  if (admin) {
    console.log(`Administrator ${ADMIN_EMAIL} already exists: left unchanged (password not reset).`);
  } else {
    const { password, generated } = choosePassword('SEED_ADMIN_PASSWORD');
    await prisma.user.create({
      data: {
        email: ADMIN_EMAIL,
        passwordHash: await bcrypt.hash(password, 10),
        firstName: 'System',
        lastName: 'Admin',
        systemRole: 'ADMIN',
      },
    });
    created.push(generated ? `Administrator: ${ADMIN_EMAIL} / ${password}  (generated - change it after the first login)` : `Administrator: ${ADMIN_EMAIL} (password from SEED_ADMIN_PASSWORD)`);
  }

  // Sample user with a project and a meeting: created only once
  const sampleUser = await prisma.user.findUnique({ where: { email: USER_EMAIL } });
  if (sampleUser) {
    console.log(`Sample user ${USER_EMAIL} already exists: left unchanged.`);
  } else {
    const { password, generated } = choosePassword('SEED_USER_PASSWORD');
    const user = await prisma.user.create({
      data: {
        email: USER_EMAIL,
        passwordHash: await bcrypt.hash(password, 10),
        firstName: 'Togrul',
        lastName: 'Admin',
        systemRole: 'USER',
      },
    });
    const project = await prisma.project.create({
      data: {
        name: 'Mobile App Redesign',
        description: 'Overhauling the user interface for the main mobile application to improve user retention.',
        members: { create: { userId: user.id, role: 'MANAGER' } },
      },
    });
    await prisma.meeting.create({
      data: {
        projectId: project.id,
        organizerId: user.id,
        title: 'Design Review & Budget Sync',
        description: 'Reviewing the final Figma prototypes and finalizing the engineering budget for Q4.',
        durationMin: 60,
        startDate: new Date(),
        status: 'CONFIRMED',
        participants: { create: { userId: user.id } },
      },
    });
    created.push(generated ? `Sample user: ${USER_EMAIL} / ${password}  (generated)` : `Sample user: ${USER_EMAIL} (password from SEED_USER_PASSWORD)`);
  }

  console.log('Seeding complete.');
  if (created.length) {
    console.log('--------------------------------------------------');
    for (const line of created) console.log(line);
    console.log('--------------------------------------------------');
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
