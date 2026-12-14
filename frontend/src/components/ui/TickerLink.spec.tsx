import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import TickerLink, { buildTickerHref } from './TickerLink';

describe('TickerLink', () => {
  it('builds href with and without portfolioId', () => {
    expect(buildTickerHref('PETR4.SA')).toBe('/dashboard/assets/PETR4.SA');
    expect(buildTickerHref('PETR4.SA', 'p-123')).toBe('/dashboard/assets/PETR4.SA?portfolio=p-123');
    expect(buildTickerHref('BTC-USD', '  ')).toBe('/dashboard/assets/BTC-USD');
    expect(buildTickerHref('.')).toBe('/dashboard/assets/');
    expect(buildTickerHref('..', 'p-123')).toBe('/dashboard/assets/?portfolio=p-123');
  });

  it('renders semantic link with exact ticker text and optional arrow', () => {
    render(<TickerLink ticker="ABCD11.SA" portfolioId="p1" showArrow />);
    const link = screen.getByRole('link', { name: /Ver detalhes de ABCD11\.SA/i });
    expect(link).toHaveAttribute('href', '/dashboard/assets/ABCD11.SA?portfolio=p1');
    expect(screen.getByText('ABCD11.SA')).toBeInTheDocument();
    expect(screen.getByText('↗')).toHaveAttribute('aria-hidden', 'true');
  });

  it('stops click propagation when stopPropagation is enabled', () => {
    const parentClick = vi.fn();
    render(
      <div onClick={parentClick}>
        <TickerLink ticker="AAPL" stopPropagation />
      </div>
    );
    fireEvent.click(screen.getByRole('link', { name: /Ver detalhes de AAPL/i }));
    expect(parentClick).not.toHaveBeenCalled();
  });
});
