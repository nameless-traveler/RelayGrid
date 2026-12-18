// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  Button,
  FormError,
  Link,
  SelectField,
  TextField,
  VisuallyHidden,
} from './index.js';

afterEach(cleanup);

describe('keyboard use', () => {
  it('tabs through the controls in page order and skips a disabled button', async () => {
    const user = userEvent.setup();
    render(
      <form>
        <TextField label="Email" />
        <Link href="#help">Need help?</Link>
        <Button>Send</Button>
        <Button disabled>Unavailable</Button>
      </form>,
    );

    const focused: string[] = [];
    for (let press = 0; press < 4; press += 1) {
      await user.tab();
      const active = document.activeElement;
      focused.push(
        !active || active === document.body
          ? 'outside the controls'
          : active.tagName === 'INPUT'
            ? 'Email'
            : (active.textContent ?? ''),
      );
    }

    expect(focused).toEqual([
      'Email',
      'Need help?',
      'Send',
      'outside the controls',
    ]);
  });

  it('presses a button with Enter and with Space', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Send</Button>);

    await user.tab();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');

    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('focuses the input when its label is clicked', async () => {
    const user = userEvent.setup();
    render(<TextField label="Email" />);

    await user.click(screen.getByText('Email'));

    expect(screen.getByLabelText('Email')).toBe(document.activeElement);
  });
});

describe('Button', () => {
  it('does not submit a form unless it is a submit button', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) =>
      event.preventDefault(),
    );
    render(
      <form onSubmit={onSubmit}>
        <Button>Plain</Button>
        <Button type="submit">Submit</Button>
      </form>,
    );

    await user.click(screen.getByRole('button', { name: 'Plain' }));
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe('TextField', () => {
  it('has no error markup while valid', () => {
    render(<TextField label="Email" />);

    const input = screen.getByLabelText('Email');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('ties an error to its input and announces it', () => {
    render(<TextField label="Email" error="Enter an email address." />);

    const input = screen.getByLabelText('Email');
    const alert = screen.getByRole('alert');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(alert.id);
    expect(alert.textContent).toBe('Enter an email address.');
  });

  it('keeps a description the caller gave next to the error', () => {
    render(
      <TextField label="Email" aria-describedby="hint" error="Required." />,
    );

    const input = screen.getByLabelText('Email');
    expect(input.getAttribute('aria-describedby')).toBe(
      `hint ${screen.getByRole('alert').id}`,
    );
  });

  it('uses the id the caller gave, for the label and for the error', () => {
    render(<TextField id="email" label="Email" error="Required." />);

    expect(screen.getByLabelText('Email').id).toBe('email');
    expect(screen.getByRole('alert').id).toBe('email-error');
  });
});

describe('SelectField', () => {
  const options = (
    <>
      <option value="a">Alpha</option>
      <option value="b">Beta</option>
    </>
  );

  it('is a labelled select that can be tabbed to and chosen from, and has no error markup while valid', async () => {
    const user = userEvent.setup();
    render(<SelectField label="Status">{options}</SelectField>);

    const select = screen.getByLabelText('Status') as HTMLSelectElement;
    expect(select.tagName).toBe('SELECT');
    expect(select.className).toBe('rg-input');
    expect(select.getAttribute('aria-invalid')).toBeNull();
    expect(select.getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();

    await user.tab();
    expect(document.activeElement).toBe(select);
    // jsdom has no type-ahead, so the keys themselves are left to the browser test.
    await user.selectOptions(select, 'b');
    expect(select.value).toBe('b');
  });

  it('ties an error to its select, keeps a description the caller gave, and uses the caller id', () => {
    render(
      <SelectField
        id="status"
        label="Status"
        aria-describedby="hint"
        error="Choose one."
      >
        {options}
      </SelectField>,
    );

    const select = screen.getByLabelText('Status');
    const alert = screen.getByRole('alert');
    expect(select.id).toBe('status');
    expect(alert.id).toBe('status-error');
    expect(select.getAttribute('aria-invalid')).toBe('true');
    expect(select.getAttribute('aria-describedby')).toBe('hint status-error');
    expect(alert.textContent).toBe('Choose one.');
  });
});

describe('FormError, Link, and VisuallyHidden', () => {
  it('announces a standalone error', () => {
    render(<FormError>Something went wrong.</FormError>);

    expect(screen.getByRole('alert').textContent).toBe('Something went wrong.');
  });

  it('renders a link with its styling class and a caller class', () => {
    render(
      <Link className="extra" href="/sign-in">
        Sign in
      </Link>,
    );

    expect(screen.getByRole('link', { name: 'Sign in' }).className).toBe(
      'rg-link extra',
    );
  });

  it('keeps text in the page for screen readers but takes it out of the layout', () => {
    render(<VisuallyHidden>Loading</VisuallyHidden>);

    const text = screen.getByText('Loading');
    expect(text.style.position).toBe('absolute');
    expect(text.style.width).toBe('1px');
  });
});
