import { expect, test, type Page } from '@playwright/test';

// The one end-to-end smoke test (TESTING.md): upload -> triage -> verify -> approve outcome ->
// completed, through the real UI, backend, Camunda and workers.

async function actAs(page: Page, username: string) {
  await page.getByLabel('Acting as').selectOption(username);
}

/** The side menu (UI-SPEC 3); task pages also have a breadcrumb link to My tasks. */
const mainNav = (page: Page) => page.getByRole('navigation', { name: 'Main' });

/** Opens the task named {@code taskName} for request {@code ref} from My tasks. */
async function openMyTask(page: Page, ref: string, taskName: string) {
  await mainNav(page).getByRole('link', { name: /^My tasks/ }).click();
  const link = page.getByRole('row').filter({ hasText: ref }).getByRole('link', { name: taskName });
  // The task is created asynchronously and the list polls every 5 s. The unclaimed group shows
  // its 3 oldest tasks (UI-SPEC 5.2), so expand it when there are more.
  await expect(async () => {
    const more = page.getByRole('button', { name: /^Show \d+ more$/ });
    if (await more.isVisible()) await more.click();
    await expect(link).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 45_000 });
  await link.click();
  await expect(page.getByRole('heading', { name: taskName })).toBeVisible();
}

test('R-1, R-3, R-5.2, R-5.3: upload -> triage -> verify -> approve outcome -> completed', async ({ page }) => {
  const claimNumber = `E2E-${Date.now()}`;
  const csv = [
    'claim_number,claim_type,claimant_name,claimant_ref,amount,currency,incident_date,description,policy_no',
    `${claimNumber},GENERIC,Smoke Test,CUST-E2E,120.00,EUR,2026-12-01,Smoke test claim,`,
  ].join('\n');

  // Upload as an admin (R-1).
  await page.goto('/#/requests');
  await actAs(page, 'admin1');
  await page.getByLabel('CSV file').setInputFiles({ name: 'smoke.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByRole('button', { name: 'Upload' }).click();
  const uploaded = page.getByText(/^Uploaded REQ-\S+ with 1 claim\.$/);
  await expect(uploaded).toBeVisible();
  const ref = /REQ-\S+/.exec((await uploaded.textContent())!)![0];

  // Triage (R-3): claim the group task, route the claim to handler1 (manual verification).
  await openMyTask(page, ref, 'Triage claims');
  await page.getByRole('button', { name: 'Claim task' }).click();
  await page.getByLabel(`Route ${claimNumber} to`).selectOption('handler1'); // enabled once claimed
  await page.getByRole('button', { name: 'Complete triage' }).click();
  await expect(page.getByText(`Triage complete for ${ref}.`)).toBeVisible(); // toast, back on My tasks

  // Verify as the handler (R-5.2).
  await actAs(page, 'handler1');
  await openMyTask(page, ref, 'Verify claim');
  await page.getByRole('radio', { name: /^Approve/ }).check();
  await page.getByLabel('Reason').fill('Receipt checked, amount matches.');
  await page.getByRole('button', { name: 'Submit approval' }).click();
  await expect(page.getByText(`Approval submitted for ${claimNumber}.`)).toBeVisible(); // toast, back on My tasks

  // The admin who triaged approves the outcome (R-5.3).
  await actAs(page, 'admin1');
  await openMyTask(page, ref, 'Approve request outcome');
  await expect(page.getByRole('row').filter({ hasText: claimNumber })).toContainText('Approved');
  await page.getByRole('button', { name: 'Approve outcome' }).click();
  await expect(page.getByText(`Outcome approved for ${ref}.`)).toBeVisible();

  // The request is completed, with the outcome counted.
  await mainNav(page).getByRole('link', { name: /^Requests/ }).click();
  const row = page.getByRole('row').filter({ hasText: ref });
  await expect(row).toContainText('Completed');
  await expect(row).toContainText('1 approved, 0 rejected');
});
