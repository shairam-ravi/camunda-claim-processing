import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type RequestSummary, type User } from '../api';
import { UsersProvider } from '../users';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: { requests: vi.fn(), upload: vi.fn(), simulateEmail: vi.fn(), cancelRequest: vi.fn() },
  };
});

const { api } = await import('../api');
const { RequestsPage } = await import('./RequestsPage');
const { ToastProvider } = await import('./ui');

const admin: User = { username: 'admin1', displayName: 'Avery Admin', role: 'ADMIN' };
const handler: User = { username: 'handler1', displayName: 'Casey Handler', role: 'HANDLER' };

const request = (referenceNo: string, status = 'TRIAGE', extra: Partial<RequestSummary> = {}): RequestSummary => ({
  referenceNo, channel: 'UPLOAD', sender: 'admin1', subject: null, status, needsReview: false,
  receivedAt: '2026-12-12T10:00:00Z', claimCount: 3, triagedBy: null, approvedCount: null, rejectedCount: null,
  ...extra,
});

function show(me: User = admin) {
  render(
    <UsersProvider value={[admin, handler]}>
      <ToastProvider><RequestsPage me={me} /></ToastProvider>
    </UsersProvider>,
  );
}

const rowOf = (ref: string) => screen.getByRole('row', { name: new RegExp(ref) });

describe('RequestsPage (UI-SPEC 5.1, slice 3)', () => {
  beforeEach(() => {
    vi.mocked(api.requests).mockReset();
    vi.mocked(api.cancelRequest).mockReset().mockResolvedValue(undefined);
    vi.mocked(api.upload).mockReset();
    vi.mocked(api.simulateEmail).mockReset();
  });

  it('UI-SPEC 5.1: the table has five columns', async () => {
    vi.mocked(api.requests).mockResolvedValue([request('REQ-1')]);
    show();
    await screen.findByRole('row', { name: /REQ-1/ });
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['Reference', 'Status', 'From', 'Received', 'Action']);
  });

  it('U-1: an uploader is shown by name; an email sender as their address', async () => {
    vi.mocked(api.requests).mockResolvedValue([
      request('REQ-1'),
      request('REQ-2', 'TRIAGE', { channel: 'EMAIL', sender: 'claims@partner.example.com' }),
    ]);
    show();
    expect(await screen.findByRole('row', { name: /REQ-1/ })).toHaveTextContent('Avery Admin');
    expect(rowOf('REQ-1')).not.toHaveTextContent('admin1');
    expect(rowOf('REQ-2')).toHaveTextContent('claims@partner.example.com');
    expect(within(rowOf('REQ-2')).getByText('Email')).toBeInTheDocument(); // channel, for screen readers
  });

  it('UI-SPEC 5.1: a finished request shows its outcome with the status', async () => {
    vi.mocked(api.requests).mockResolvedValue([
      request('REQ-1', 'COMPLETED', { approvedCount: 1, rejectedCount: 0 }),
      request('REQ-2', 'IN_VERIFICATION'),
    ]);
    show();
    const status = (ref: string) => within(screen.getByRole('row', { name: new RegExp(ref) })).getAllByRole('cell')[0];
    expect(await screen.findByRole('row', { name: /REQ-1/ })).toBeInTheDocument();
    expect(status('REQ-1')).toHaveTextContent('Completed · 1 approved, 0 rejected');
    expect(status('REQ-2')).toHaveTextContent(/^Verifying$/);
  });

  it('UI-SPEC 5.1: the reference never wraps and the claim count is under it', async () => {
    vi.mocked(api.requests).mockResolvedValue([request('REQ-20261212-5HP673', 'TRIAGE', { claimCount: 1 })]);
    show();
    expect(await screen.findByText('REQ-20261212-5HP673')).toHaveClass('mono-id');
    expect(rowOf('REQ-20261212-5HP673')).toHaveTextContent('1 claim');
  });

  it('R-3.3: admins can cancel open requests only; finished ones have no Cancel', async () => {
    vi.mocked(api.requests).mockResolvedValue([
      request('REQ-T', 'TRIAGE'), request('REQ-V', 'IN_VERIFICATION'), request('REQ-A', 'AWAITING_APPROVAL'),
      request('REQ-C', 'COMPLETED', { approvedCount: 1, rejectedCount: 0 }), request('REQ-R', 'REJECTED'),
      request('REQ-X', 'CANCELLED'),
    ]);
    show();
    await screen.findByRole('row', { name: /REQ-T/ });
    for (const ref of ['REQ-T', 'REQ-V', 'REQ-A']) {
      expect(within(rowOf(ref)).getByRole('button', { name: /^Cancel/ })).toBeInTheDocument();
    }
    for (const ref of ['REQ-C', 'REQ-R', 'REQ-X']) {
      expect(within(rowOf(ref)).queryByRole('button', { name: /^Cancel/ })).not.toBeInTheDocument();
    }
  });

  it('R-3.3: handlers never see Cancel (DEC-20)', async () => {
    vi.mocked(api.requests).mockResolvedValue([request('REQ-T', 'TRIAGE')]);
    show(handler);
    await screen.findByRole('row', { name: /REQ-T/ });
    expect(screen.queryByRole('button', { name: /^Cancel/ })).not.toBeInTheDocument();
  });

  it('R-3.3: Cancel asks for confirmation first, and only then calls the API', async () => {
    const user = userEvent.setup();
    vi.mocked(api.requests).mockResolvedValue([request('REQ-T', 'IN_VERIFICATION')]);
    show();
    await user.click(await within(await screen.findByRole('row', { name: /REQ-T/ })).findByRole('button', { name: /^Cancel/ }));
    const dialog = screen.getByRole('dialog', { name: 'Cancel request REQ-T?' });
    expect(api.cancelRequest).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel request' }));
    expect(api.cancelRequest).toHaveBeenCalledWith('REQ-T');
  });

  it('UI-SPEC 5.1: filter tabs show counts and filter the list', async () => {
    const user = userEvent.setup();
    vi.mocked(api.requests).mockResolvedValue([
      request('REQ-T', 'TRIAGE'), request('REQ-V', 'IN_VERIFICATION'),
      request('REQ-C', 'COMPLETED', { approvedCount: 1, rejectedCount: 0 }),
      request('REQ-R', 'REJECTED'), request('REQ-X', 'CANCELLED'),
    ]);
    show();
    await screen.findByRole('row', { name: /REQ-T/ });
    const filters = screen.getByRole('group', { name: 'Filter requests' });
    expect(within(filters).getByRole('button', { name: 'All · 5' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(filters).getByRole('button', { name: 'In progress · 2' })).toBeInTheDocument();
    expect(within(filters).getByRole('button', { name: 'Completed · 1' })).toBeInTheDocument();
    await user.click(within(filters).getByRole('button', { name: 'Rejected or cancelled · 2' }));
    expect(screen.queryByRole('row', { name: /REQ-T/ })).not.toBeInTheDocument();
    expect(rowOf('REQ-R')).toBeInTheDocument();
    expect(rowOf('REQ-X')).toBeInTheDocument();
  });

  it('UI-SPEC 5.1: shows 20 at a time with "Showing 20 of N" and Load more', async () => {
    const user = userEvent.setup();
    vi.mocked(api.requests).mockResolvedValue(Array.from({ length: 25 }, (_, i) => request(`REQ-${100 + i}`)));
    show();
    await screen.findByRole('row', { name: /REQ-100/ });
    expect(screen.getAllByRole('row')).toHaveLength(21); // header + 20
    expect(screen.getByText('Showing 20 of 25')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    expect(screen.getAllByRole('row')).toHaveLength(26);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('R-1: after an upload, says which request was created; an API error shows in a banner', async () => {
    const user = userEvent.setup();
    vi.mocked(api.requests).mockResolvedValue([]);
    vi.mocked(api.upload)
      .mockResolvedValueOnce({ referenceNo: 'REQ-NEW', duplicate: false, claimCount: 1 })
      .mockRejectedValueOnce(new ApiError(400, 'The file is not a CSV'));
    show();
    const file = new File(['x'], 'claims.csv', { type: 'text/csv' });
    await user.upload(await screen.findByLabelText('CSV file'), file);
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText('Uploaded REQ-NEW with 1 claim.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The file is not a CSV');
  });

  it('UI-SPEC 5.1: the upload helper states the real limit (10 MB, DEC-20)', async () => {
    vi.mocked(api.requests).mockResolvedValue([]);
    show();
    expect(await screen.findByText('One CSV with one or more claims, up to 10 MB.')).toBeInTheDocument();
  });

  it('DEC-9: when the backend has no demo email endpoint (404), the email buttons go away with a note', async () => {
    const user = userEvent.setup();
    vi.mocked(api.requests).mockResolvedValue([]);
    vi.mocked(api.simulateEmail).mockRejectedValue(new ApiError(404, 'Not Found'));
    show();
    await user.click(await screen.findByRole('button', { name: 'Simulate email' }));
    expect(await screen.findByText(/Email simulation is off/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Simulate email' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resend last' })).not.toBeInTheDocument();
  });

  it('UI-SPEC 6: no requests yet shows the empty state with the next action', async () => {
    vi.mocked(api.requests).mockResolvedValue([]);
    show();
    expect(await screen.findByText('No requests yet. Upload a CSV or simulate an email.')).toBeInTheDocument();
  });

  it('slice 10: the Requests table sorts by a column, filters and pages the sorted rows, newest first until then', async () => {
    const user = userEvent.setup();
    vi.mocked(api.requests).mockResolvedValue([
      request('REQ-B', 'TRIAGE', { receivedAt: '2026-12-12T12:00:00Z' }),
      request('REQ-C', 'COMPLETED', { receivedAt: '2026-12-12T11:00:00Z', approvedCount: 1, rejectedCount: 0 }),
      request('REQ-A', 'IN_VERIFICATION', { receivedAt: '2026-12-12T10:00:00Z' }),
    ]);
    show();
    await screen.findByRole('row', { name: /REQ-B/ });
    const refs = () => screen.getAllByRole('row').slice(1).map((r) => /REQ-\w/.exec(r.textContent ?? '')![0]);
    expect(refs()).toEqual(['REQ-B', 'REQ-C', 'REQ-A']);
    await user.click(screen.getByRole('button', { name: /^Reference/ }));
    expect(screen.getByRole('columnheader', { name: /^Reference/ })).toHaveAttribute('aria-sort', 'ascending');
    expect(refs()).toEqual(['REQ-A', 'REQ-B', 'REQ-C']);
    await user.click(screen.getByRole('button', { name: /^Received/ }));
    expect(refs()).toEqual(['REQ-A', 'REQ-C', 'REQ-B']); // oldest first
    await user.click(screen.getByRole('button', { name: 'In progress · 2' }));
    expect(refs()).toEqual(['REQ-A', 'REQ-B']);
    expect(screen.queryByRole('button', { name: /^Action/ })).not.toBeInTheDocument();
  });

  it('R-1, U-1: handlers see the requests but cannot create one: no upload or email controls', async () => {
    vi.mocked(api.requests).mockResolvedValue([request('REQ-1')]);
    show(handler);
    expect(await screen.findByRole('row', { name: /REQ-1/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('CSV file')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Simulate email' })).not.toBeInTheDocument();
  });

  it('R-1, U-1: a handler with no requests gets an empty state without the admin-only next step', async () => {
    vi.mocked(api.requests).mockResolvedValue([]);
    show(handler);
    expect(await screen.findByText('No requests yet. An admin uploads them or they arrive by email.')).toBeInTheDocument();
  });
});
