import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { STATUSES } from '../../../shared/workflow/statuses';
import { initI18n } from '../../i18n';
import { initials } from './Avatar';
import { Badge } from './Badge';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { IconButton } from './IconButton';
import { Segmented } from './Segmented';
import { STATUS_DOT, StatusDot } from './StatusDot';
import { TooltipProvider } from './Tooltip';

beforeAll(() => {
  initI18n('en');
});
afterEach(cleanup);

describe('Button', () => {
  it('loading sets aria-busy and ignores clicks, keeping the label in the DOM (width stays)', () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('a loading submit button does not submit its form', () => {
    const onSubmit = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit" loading>
          Send
        </Button>
      </form>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('aria-disabled keeps the button focusable but ignores clicks', () => {
    const onClick = vi.fn();
    render(
      <Button aria-disabled="true" onClick={onClick}>
        Later
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Later' });
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('defaults to type="button" so it never submits a form by accident', () => {
    render(<Button>Go</Button>);
    expect(screen.getByRole('button').getAttribute('type')).toBe('button');
  });
});

describe('IconButton', () => {
  it('is named by its label', () => {
    render(
      <TooltipProvider>
        <IconButton label="Refresh">
          <svg />
        </IconButton>
      </TooltipProvider>,
    );
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy();
  });
});

describe('Badge', () => {
  it.each([
    [3, '3'],
    [99, '99'],
    [140, '99+'],
  ])('count %d shows %s', (count, shown) => {
    render(<Badge tone="attention" count={count} />);
    expect(screen.getByText(shown)).toBeTruthy();
  });

  it('a label replaces the bare number for screen readers', () => {
    render(<Badge tone="attention" count={4} label="4 unread" />);
    expect(screen.getByText('4 unread').className).toContain('sr-only');
    expect(screen.getByText('4').getAttribute('aria-hidden')).toBe('true');
  });
});

describe('StatusDot', () => {
  it('every status has a dot colour', () => {
    for (const s of STATUSES) expect(STATUS_DOT[s]).toMatch(/^bg-/);
  });

  it('always renders the label next to the dot', () => {
    render(<StatusDot status="needs_human" />);
    expect(screen.getByText('Needs human')).toBeTruthy();
  });

  it('a hidden label stays readable for screen readers', () => {
    render(<StatusDot status="backlog" labelHidden />);
    expect(screen.getByText('Backlog').className).toContain('sr-only');
  });
});

describe('Segmented', () => {
  it('selects with a click and never empties when the selected segment is pressed again', () => {
    const onValueChange = vi.fn();
    render(
      <Segmented
        label="View"
        value="a"
        onValueChange={onValueChange}
        options={[
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('radio', { name: 'A' }));
    expect(onValueChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: 'B' }));
    expect(onValueChange).toHaveBeenCalledWith('b');
    expect(screen.getByRole('radiogroup', { name: 'View' })).toBeTruthy();
  });
});

describe('Dialog', () => {
  it('opens from its trigger with a title and a close button', async () => {
    render(
      <TooltipProvider>
        <Dialog trigger={<Button>Open</Button>} title="Send back" description="Tell the agent what to change.">
          body
        </Dialog>
      </TooltipProvider>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    });
    const dialog = screen.getByRole('dialog', { name: 'Send back' });
    expect(dialog).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });
});

describe('initials', () => {
  it.each([
    ['Ana Petrova', 'AP'],
    ['Иван Георгиев', 'ИГ'],
    ['Claude', 'C'],
    ['  a  b  c ', 'AB'],
  ])('%s → %s', (name, expected) => expect(initials(name)).toBe(expected));
});
