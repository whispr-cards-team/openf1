import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir:'./tests',
  testMatch:'browser.spec.mjs',
  workers:1,
  retries:0,
  use:{baseURL:process.env.PILOT_TEST_URL || 'http://127.0.0.1:8080',launchOptions:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{}},
  webServer:process.env.PILOT_TEST_URL?undefined:{command:'python3 server.py',url:'http://127.0.0.1:8080/healthz',reuseExistingServer:!process.env.CI},
  projects:[{name:'desktop',use:{viewport:{width:1440,height:1100}}},{name:'phone',use:{viewport:{width:390,height:844},isMobile:true,hasTouch:true}}],
});
