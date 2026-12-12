import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Button, ConfirmDialog, DataTable, DecisionBadge, EmptyState, ErrorBanner, Field, Flag, MonoId, RowHeader,
  SlaBadge, Skeleton, StatusBadge, ToastProvider, useToast,
} from '.';

const now = new Date(2026, 11, 12, 15, 0);

describe('StatusBadge (UI-SPEC 2)', () => {
  it.each([
    ['RECEIVED', 'Triage', 'warn'],
    ['TRIAGE', 'Triage', 'warn'],
    ['IN_VERIFICATION', 'Verifying', 'info'],
    ['AWAITING_APPROVAL', 'Awaiting approval', 'review'],
    ['COMPLETED', 'Completed', 'success'],
    ['REJECTED', 'Rejected', 'danger'],
    ['CANCELLED', 'Cancelled', 'neutral'],
  ])('UI-SPEC 2: %s shows "%s" in the %s tone', (status, label, tone) => {
    render(<StatusBadge status={status} />);
    expect(screen.getByText(label)).toHaveAttribute('data-tone', tone);
  });

  it('UI-SPEC 2: an unknown status is shown as is, in the neutral tone', () => {
    render(<StatusBadge status="SOMETHING_NEW" />);
    expect(screen.getByText('SOMETHING_NEW')).toHaveAttribute('data-tone', 'neutral');
  });
});

describe('SlaBadge (UI-SPEC 2, DEC-20)', () => {
  it('R-7: shows nothing while the SLA is not breached', () => {
    const { container } = render(<SlaBadge breached={false} now={now} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('R-7: a breach is a danger badge, with the time when known', () => {
    render(<SlaBadge breached breachedAt={new Date(2026, 11, 12, 13, 0).toISOString()} now={now} />);
    expect(screen.getByText('SLA breached 2h ago')).toHaveAttribute('data-tone', 'danger');
  });

  it('R-7: a claim decided after its breach shows "Late"', () => {
    render(<SlaBadge breached late now={now} />);
    expect(screen.getByText('Late')).toHaveAttribute('data-tone', 'danger');
  });
});

describe('DecisionBadge (UI-SPEC 2)', () => {
  it.each([
    ['APPROVED', 'Approved', 'success'],
    ['REJECTED', 'Rejected', 'danger'],
    ['INCONCLUSIVE', 'Needs review', 'warn'],
  ])('R-5: %s shows "%s" in the %s tone', (decision, label, tone) => {
    render(<DecisionBadge decision={decision} />);
    expect(screen.getByText(label)).toHaveAttribute('data-tone', tone);
  });

  it('R-5: no decision yet shows nothing', () => {
    const { container } = render(<DecisionBadge decision={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Flag and MonoId (UI-SPEC 4)', () => {
  it('R-1.3: a flag is a warn label with text', () => {
    render(<Flag>Possible duplicate</Flag>);
    expect(screen.getByText('Possible duplicate')).toHaveAttribute('data-tone', 'warn');
  });

  it('UI-SPEC 1.6: IDs use the mono style and never wrap', () => {
    render(<MonoId value="REQ-20261212-5HP673" />);
    expect(screen.getByText('REQ-20261212-5HP673')).toHaveClass('mono-id');
  });

  it('UI-SPEC 4: the copy button copies the ID and says so', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    render(<MonoId value="REQ-1" copy />);
    await user.click(screen.getByRole('button', { name: 'Copy REQ-1' }));
    expect(writeText).toHaveBeenCalledWith('REQ-1');
    expect(await screen.findByRole('button', { name: 'Copied REQ-1' })).toBeInTheDocument();
  });
});

describe('Button (UI-SPEC 4)', () => {
  it('UI-SPEC 4: a disabled button shows why, linked for screen readers', () => {
    render(<Button disabled disabledReason="Choose an assignee for CN-1002.">Complete triage</Button>);
    const button = screen.getByRole('button', { name: 'Complete triage' });
    expect(button).toBeDisabled();
    expect(screen.getByText('Choose an assignee for CN-1002.')).toBeInTheDocument();
    expect(button).toHaveAccessibleDescription('Choose an assignee for CN-1002.');
  });

  it('UI-SPEC 4: the reason is not shown while the button is enabled', () => {
    render(<Button disabledReason="Not shown">Go</Button>);
    expect(screen.queryByText('Not shown')).not.toBeInTheDocument();
  });

  it.each(['primary', 'secondary', 'danger-outline', 'ghost', 'link-danger'] as const)(
    'UI-SPEC 4: the %s variant is a real button with its variant class', (variant) => {
      render(<Button variant={variant}>Act</Button>);
      expect(screen.getByRole('button', { name: 'Act' })).toHaveClass(`btn--${variant}`);
    },
  );
});

function DialogHarness({ onConfirm }: { onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Cancel request…</button>
      <ConfirmDialog open={open} title="Cancel request REQ-1?" confirmLabel="Cancel request"
        onConfirm={() => { onConfirm(); setOpen(false); }} onCancel={() => setOpen(false)}>
        Cancelling now reverts all 3 recorded decisions.
      </ConfirmDialog>
    </>
  );
}

describe('ConfirmDialog (UI-SPEC 4, 8)', () => {
  it('UI-SPEC 4: the title states the consequence and the confirm button repeats the verb', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<DialogHarness onConfirm={onConfirm} />);
    await user.click(screen.getByRole('button', { name: 'Cancel request…' }));
    const dialog = screen.getByRole('dialog', { name: 'Cancel request REQ-1?' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText('Cancelling now reverts all 3 recorded decisions.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel request' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('UI-SPEC 8: Escape closes without confirming, and focus returns to the opener', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<DialogHarness onConfirm={onConfirm} />);
    const opener = screen.getByRole('button', { name: 'Cancel request…' });
    await user.click(opener);
    expect(screen.getByRole('button', { name: 'Go back' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(opener).toHaveFocus();
  });

  it('UI-SPEC 8: Tab keeps focus inside the dialog', async () => {
    const user = userEvent.setup();
    render(<DialogHarness onConfirm={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Cancel request…' }));
    await user.tab();
    expect(screen.getByRole('button', { name: 'Cancel request' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Go back' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Cancel request' })).toHaveFocus();
  });
});

describe('States and tables (UI-SPEC 4, 6)', () => {
  it('UI-SPEC 6: EmptyState shows its sentence and next action', () => {
    render(<EmptyState action={<a href="#/requests">Upload a CSV</a>}>No requests yet.</EmptyState>);
    expect(screen.getByText('No requests yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Upload a CSV' })).toBeInTheDocument();
  });

  it('UI-SPEC 6: ErrorBanner is an alert with the message and a working Retry', async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    render(<ErrorBanner message="The workflow engine is unavailable." onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('The workflow engine is unavailable.');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('UI-SPEC 6: Skeleton is announced as loading and draws the given rows', () => {
    render(<Skeleton rows={4} label="Loading requests" />);
    const status = screen.getByRole('status', { name: 'Loading requests' });
    expect(status.querySelectorAll('.skeleton-row')).toHaveLength(4);
  });

  it('UI-SPEC 4: DataTable has scoped column headers, row headers, and scrolls sideways', () => {
    const { container } = render(
      <DataTable label="Requests" columns={['Reference', 'Status']}>
        <tr><RowHeader>REQ-1</RowHeader><td>Triage</td></tr>
      </DataTable>,
    );
    expect(screen.getByRole('table', { name: 'Requests' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Reference' })).toHaveAttribute('scope', 'col');
    expect(screen.getByRole('rowheader', { name: 'REQ-1' })).toHaveAttribute('scope', 'row');
    expect(container.firstElementChild).toHaveClass('table-scroll');
  });

  it('UI-SPEC 8: Field gives its control a visible label and helper text', () => {
    render(<Field label="Reason" helper="Required. Shown in the audit log and to the admin."><textarea /></Field>);
    const box = screen.getByLabelText('Reason');
    expect(box.tagName).toBe('TEXTAREA');
    expect(box).toHaveAccessibleDescription('Required. Shown in the audit log and to the admin.');
  });
});

function ToastHarness() {
  const toast = useToast();
  return <button type="button" onClick={() => toast.show('Triage completed. Casey Handler was notified.')}>Done</button>;
}

describe('Toast (UI-SPEC 6)', () => {
  afterEach(() => vi.useRealTimers());

  it('UI-SPEC 6: a toast is announced politely and goes away by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<ToastProvider><ToastHarness /></ToastProvider>);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('status')).toHaveTextContent('Triage completed. Casey Handler was notified.');
    act(() => { vi.advanceTimersByTime(6000); });
    expect(screen.queryByText('Triage completed. Casey Handler was notified.')).not.toBeInTheDocument();
  });
});
