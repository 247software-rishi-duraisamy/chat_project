import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StatusBadge } from '@/components/StatusBadge';

describe('StatusBadge', () => {
  it.each([
    ['connected', 'Connected'],
    ['connecting', 'Connecting…'],
    ['disconnected', 'Offline'],
  ] as const)('shows the %s label', (status, label) => {
    render(<StatusBadge status={status} />);
    expect(screen.getByRole('status')).toHaveTextContent(label);
  });
});
