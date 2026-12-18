import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests: real API + real Next.js production build against the TEST database.
 * Run `pnpm build` first. The sample fixtures created by e2e/db.ts exist only in that database.
 */
const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
/** Known only to the test run. */
export const E2E_AUTH_SECRET = 'e2e-auth-secret-0123456789abcdef0123456789';
const API_PORT = 4100;
const WEB_PORT = 3100;
export const ADMIN_PORT = 3101;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: { baseURL: `http://localhost:${WEB_PORT}` },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } } },
  ],
  webServer: [
    {
      command: 'node apps/api/dist/main.js',
      url: `http://localhost:${API_PORT}/api/health`,
      env: {
        NODE_ENV: 'test',
        DATABASE_URL: TEST_DB,
        API_PORT: String(API_PORT),
        RATE_LIMIT_PER_MINUTE: '10000',
        ADMIN_MAX_FAILED_LOGINS_PER_IP: '1000',
        AUTH_SECRET: E2E_AUTH_SECRET,
        ALLOWED_PHONE_COUNTRIES: '',
        DEFAULT_PHONE_COUNTRY: 'ZW',
        PUBLIC_SITE_URL: `http://localhost:${WEB_PORT}`,
        // A stand-in Dischub that e2e/payments.spec.ts runs.
        DISCHUB_BASE_URL: 'http://localhost:4199',
        // A stand-in HZURA that e2e/casino.spec.ts runs.
        HZURA_BASE_URL: 'http://localhost:4198',
      },
      reuseExistingServer: false,
    },
    {
      command: `pnpm --filter @betpro/web exec next start -p ${WEB_PORT}`,
      url: `http://localhost:${WEB_PORT}/casino`,
      env: {
        NODE_ENV: 'production',
        API_INTERNAL_URL: `http://localhost:${API_PORT}`,
        WEB_COOKIE_SECURE: 'true',
        PUBLIC_SITE_URL: `http://localhost:${WEB_PORT}`,
        REFERRAL_LINK_BASE: 'http://links.example',
      },
      reuseExistingServer: false,
    },
    {
      command: `pnpm --filter @betpro/admin exec next start -p ${ADMIN_PORT}`,
      url: `http://localhost:${ADMIN_PORT}/admin/login`,
      env: { NODE_ENV: 'production', API_INTERNAL_URL: `http://localhost:${API_PORT}`, PLAYER_SITE_URL: `http://localhost:${WEB_PORT}` },
      reuseExistingServer: false,
    },
  ],
});
