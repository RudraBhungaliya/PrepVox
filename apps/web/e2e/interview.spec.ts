import { expect, test, type Page } from '@playwright/test';

const withModel = process.env.E2E_LLM === '1';
const RESUME = `ASHA RAO
Backend Engineer | asha@example.com

EXPERIENCE
Software Engineer | Finlytics    Jan 2023 – Present
• Cut checkout API p95 latency from 900ms to 210ms by adding a Redis read-through cache
• Designed a Kafka pipeline that processes 2,000,000 events a day with idempotent consumers
• Mentored two interns and ran weekly design reviews

PROJECTS
RideShare Matcher | Go, PostgreSQL, Docker
• Matched riders to drivers with a geohash index and row-level locking

SKILLS
Languages: Go, TypeScript
`;
const ANSWER =
  'We chose a read-through Redis cache instead of materialized views because writes were rare. I measured p95 at 900 ms before and 210 ms after. The trade-off was staleness, so I deleted the key on every price update, and if Redis failed we fell back to Postgres with a 50 ms timeout. As a result checkout was faster for every customer.';

test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => {
    throw error;
  });
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) throw new Error(message.text());
  });
});

async function buildInterview(page: Page, job?: string) {
  await page.goto('/start');
  await page.getByText('Paste text').click();
  await page.getByLabel('Resume text').fill(RESUME);
  await page.getByRole('button', { name: 'Read my resume' }).click();
  await expect(page.getByLabel('Name').first()).toHaveValue('Asha Rao');
  await page.getByText('10 min, quick drill').click();
  if (job) await page.getByLabel('Job description (optional)').fill(job);
  await page.getByRole('button', { name: 'Build my interview' }).click();
  await expect(page.getByRole('heading', { name: 'Lines you’ll be asked about' })).toBeVisible();
}

async function typeAnswer(page: Page, text: string) {
  await expect(page.getByText('Your turn', { exact: true })).toBeVisible();
  await page.getByLabel('Your answer').fill(text);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Your answer')).toHaveValue('');
  await expect(page.getByText('Your turn', { exact: true })).toBeVisible();
}

async function endInterview(page: Page) {
  await page.getByRole('button', { name: 'End interview' }).click();
  await expect(page.getByText('End now and get your report?')).toBeVisible();
  await page.getByRole('button', { name: 'End interview' }).click();
  await expect(page.getByRole('heading', { name: 'Question by question' })).toBeVisible({ timeout: 20_000 });
}

test('typed interview, from resume to report, drill and progress', async ({ page }) => {
  await buildInterview(page, 'We use Redis on Kubernetes.');
  await expect(page.getByText('Kubernetes', { exact: true })).toBeVisible();
  await page.getByText('Job description you pasted').click();
  await expect(page.getByText('We use Redis on Kubernetes.')).toBeVisible();
  await page.getByRole('button', { name: 'Type my answers' }).click();
  await page.getByRole('button', { name: 'Join the interview' }).click();
  await page.getByRole('button', { name: 'Show transcript' }).click();
  await typeAnswer(page, ANSWER);
  await expect(page.getByText(withModel ? 'What happened next with the cache?' : 'go a level deeper').first()).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Rejoin' }).click();
  await page.getByRole('button', { name: 'Show transcript' }).click();
  await expect(page.getByText(ANSWER)).toBeVisible();
  await page.getByRole('button', { name: 'Ask for a hint' }).click();
  await expect(page.getByText('Can I have a hint?')).toBeVisible();
  await expect(page.getByText('Your turn', { exact: true })).toBeVisible();
  await typeAnswer(page, 'Give me a moment to think.');
  await expect(page.getByText('Take your time.').first()).toBeVisible();
  await typeAnswer(page, 'It was faster.');
  for (let i = 0; i < 2; i++) {
    await typeAnswer(page, 'Skip this one please.');
    await typeAnswer(page, 'It was faster.');
  }
  await endInterview(page);

  if (withModel) {
    await expect(page.getByText('Model strength.')).toBeVisible();
    await expect(page.getByText('“writes were rare”')).toBeVisible();
    await expect(page.getByText('something never said')).toHaveCount(0);
  } else {
    await expect(page.getByText('not an AI review')).toBeVisible();
  }
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download as Markdown' }).click();
  expect((await download).suggestedFilename()).toMatch(/^prepvox-report-.+\.md$/);

  await page.getByRole('link', { name: 'Take this interview again' }).click();
  await expect(page.getByRole('button', { name: 'Type my answers' })).toBeVisible();

  await page.goto('/history');
  for (const name of ['Strong points', 'Weak points', 'Average scores', 'How your resume holds up', 'Interviews']) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  const practise = page.getByRole('button', { name: /^Practise your weakest \d/ });
  if (withModel) {
    // The stand-in model gives every answer a strong score.
    await expect(practise).toHaveCount(0);
  } else {
    await practise.click();
    await page.getByRole('button', { name: 'Join the interview' }).click();
    await expect(page.getByText('the questions that gave you trouble').first()).toBeVisible();
    await page.goto('/history');
  }
  await page.getByRole('button', { name: /^Practise:/ }).first().click();
  await page.getByRole('button', { name: 'Join the interview' }).click();
  await typeAnswer(page, ANSWER);
  await endInterview(page);
  await expect(page.getByText(/^Your answer (went|scored)/)).toBeVisible();
  await expect(page).toHaveTitle('Your report | PrepVox');
  await page.getByText('Full transcript').click();
  await expect(page.locator('details').getByText(ANSWER)).toBeVisible();

  await page.goto('/history');
  const interviews = page.getByRole('link', { name: /Practice, / });
  // Counting does not wait for the list to load.
  await expect(interviews.first()).toBeVisible();
  const before = await interviews.count();
  await page.getByRole('button', { name: /^Delete the/ }).first().click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(interviews).toHaveCount(before - 1);
});

test('spoken interview, hands-free and push to talk', async ({ page }) => {
  await page.addInitScript((answer) => {
    const state = { started: 0, spoken: [] as string[] };
    Object.assign(window, { e2e: state });
    class FakeRecognition {
      onresult?: (event: unknown) => void;
      onend?: () => void;
      timer?: ReturnType<typeof setTimeout>;
      start() {
        state.started++;
        this.timer = setTimeout(() => this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: answer } }] }), 300);
      }
      abort() {
        clearTimeout(this.timer);
        setTimeout(() => this.onend?.());
      }
    }
    Object.assign(window, { SpeechRecognition: FakeRecognition, webkitSpeechRecognition: FakeRecognition });
    speechSynthesis.speak = (utterance) => {
      state.spoken.push(utterance.text);
      utterance.onstart?.(new Event('start') as SpeechSynthesisEvent);
      setTimeout(() => utterance.onend?.(new Event('end') as SpeechSynthesisEvent), 100);
    };
  }, ANSWER);
  const e2e = () => page.evaluate(() => (window as unknown as { e2e: { started: number; spoken: string[] } }).e2e);

  await buildInterview(page);
  await page.getByRole('button', { name: 'Start with voice' }).click();
  // The browser's stand-in microphone beeps once a second.
  await page.getByRole('button', { name: 'Test microphone' }).click();
  await expect(page.getByText('We can hear you.')).toBeVisible();
  await page.getByRole('button', { name: 'Join the interview' }).click();
  await expect(page.getByText('Sending. Keep talking to add more.')).toBeVisible();
  await expect.poll(async () => (await e2e()).spoken.join(' ')).toContain(withModel ? 'Streamed reply here.' : 'a level deeper');

  await page.getByRole('button', { name: 'Use push to talk' }).click();
  await expect(page.getByText('Hold space or the talk button to answer')).toBeVisible();
  const before = await e2e();
  await page.getByRole('button', { name: 'Hold to talk' }).hover();
  await page.mouse.down();
  await expect.poll(async () => (await e2e()).started).toBeGreaterThan(before.started);
  await expect(page.getByText(ANSWER)).toBeVisible();
  await page.mouse.up();
  await expect.poll(async () => (await e2e()).spoken.length).toBeGreaterThan(before.spoken.length);
  await endInterview(page);
});

test('account keeps work after cookies are cleared, and can be deleted', async ({ page, context }) => {
  const email = `e2e-${Date.now()}-${withModel}@example.com`;
  const password = 'correct horse battery';
  await buildInterview(page);
  await page.goto('/account');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText(email)).toBeVisible();

  await context.clearCookies();
  await page.reload();
  await page.getByText('Sign in', { exact: true }).first().click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Pasted resume')).toBeVisible();

  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download my data' }).click();
  expect((await download).suggestedFilename()).toMatch(/^prepvox-data-.+\.json$/);

  const newPassword = 'staple gun sandwich';
  await page.getByRole('button', { name: 'Change password' }).click();
  await page.getByLabel('Current password').fill(password);
  await page.getByLabel(/^New password/).fill(newPassword);
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByText('Your password has been changed.')).toBeVisible();

  await page.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByLabel('Your password, to confirm').fill(newPassword);
  await page.getByRole('button', { name: 'Delete everything' }).click();
  await expect(page.getByText('Create an account')).toBeVisible();
});

test('opening the report of an unfinished interview offers a way back to it', async ({ page }) => {
  await buildInterview(page);
  await page.getByRole('button', { name: 'Type my answers' }).click();
  await expect(page.getByRole('button', { name: 'Join the interview' })).toBeVisible();
  await page.goto(page.url().replace('/interview/', '/report/'));
  await page.getByRole('link', { name: 'Go to the interview' }).click();
  await expect(page.getByRole('button', { name: 'Join the interview' })).toBeVisible();
});

test('pages fit a phone, and bad input is explained', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  for (const path of ['/', '/start', '/history', '/account', '/reset', '/verify']) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 760 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} at ${width}`).toBeLessThanOrEqual(0);
    }
  }
  await page.goto('/start');
  await page.getByLabel('Resume file').setInputFiles({ name: 'resume.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') });
  await expect(page.getByRole('alert').filter({ hasText: 'Upload a PDF or DOCX' })).toBeVisible();
});
