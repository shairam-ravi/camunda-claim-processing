import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RequestSummary, User } from '../api';
import { UsersProvider } from '../users';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, api: { requests: vi.fn() } };
});

const { api } = await import('../api');
const { RequestsPage } = await import('./RequestsPage');

const admin: User = { username: 'admin1', displayName: 'Avery Admin', role: 'ADMIN' };

const request = (referenceNo: string, channel: string, sender: string): RequestSummary => ({
  referenceNo, channel, sender, subject: null, status: 'TRIAGE', needsReview: false,
  receivedAt: '2026-12-12T10:00:00Z', claimCount: 3, triagedBy: null, approvedCount: null, rejectedCount: null,
});

describe('RequestsPage (R-3.3, U-1)', () => {
  it('U-1: an uploader is shown by name; an email sender as their address', async () => {
    vi.mocked(api.requests).mockResolvedValue([
      request('REQ-1', 'UPLOAD', 'admin1'),
      request('REQ-2', 'EMAIL', 'claims@partner.example.com'),
    ]);

    render(<UsersProvider value={[admin]}><RequestsPage me={admin} /></UsersProvider>);

    expect(await screen.findByRole('row', { name: /REQ-1/ })).toHaveTextContent('Avery Admin');
    expect(screen.getByRole('row', { name: /REQ-1/ })).not.toHaveTextContent('admin1');
    expect(screen.getByRole('row', { name: /REQ-2/ })).toHaveTextContent('claims@partner.example.com');
  });
});
