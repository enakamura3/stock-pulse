import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import TickerFundamentalsSection from '../TickerFundamentalsSection';

describe('TickerFundamentalsSection', () => {
  it('renders multiples and Graham/Bazin valuation cards', () => {
    render(
      <TickerFundamentalsSection
        fundamentals={{
          ticker: 'PETR4.SA',
          eps: 8.0,
          book_value: 25.0,
          dividend_yield: 12.5,
          graham_value: 67.08,
          bazin_value: 80.0,
          pe: 5.0,
          pvp: 1.6,
          current_price: 40.0,
          currency: 'BRL',
        }}
        isLoading={false}
        assetType="STOCK_BR"
        currentPrice={40.0}
        currency="BRL"
      />
    );

    expect(screen.getByText('5.00x')).toBeInTheDocument();
    expect(screen.getByText('1.60')).toBeInTheDocument();
    expect(screen.getByText('12.50%')).toBeInTheDocument();
    expect(screen.getByText(/Preço Justo \(Graham\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Preço Teto \(Bazin 6%\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Desconto de 40\.4%/i)).toBeInTheDocument();
    expect(screen.getByText(/Desconto de 50\.0%/i)).toBeInTheDocument();
  });

  it('renders unavailable message for CRYPTO assets', () => {
    render(
      <TickerFundamentalsSection
        fundamentals={null}
        isLoading={false}
        assetType="CRYPTO"
        currentPrice={60000}
        currency="USD"
      />
    );

    expect(screen.getByText(/Indicadores fundamentalistas indisponíveis para este ativo/i)).toBeInTheDocument();
    expect(screen.getByText(/Criptoativos não possuem múltiplos contábeis tradicionais/i)).toBeInTheDocument();
  });
});
