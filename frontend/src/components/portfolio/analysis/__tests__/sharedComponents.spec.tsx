import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import {
  SectionTitle,
  ProgressBar,
  AlertBadge,
  AnalysisCard,
  AssetRiskDetailRow,
  KPIScorecard,
  StatPill,
  InfoTooltip,
  ChartTooltipShell,
  DonutCenterLabel,
  NumericInput,
} from '../sharedComponents';

describe('sharedComponents', () => {
  describe('SectionTitle', () => {
    it('renders emoji, title and subtitle', () => {
      render(<SectionTitle emoji="📊" title="Título da Seção" subtitle="Subtítulo descritivo" />);
      expect(screen.getByText(/📊 Título da Seção/)).toBeInTheDocument();
      expect(screen.getByText('Subtítulo descritivo')).toBeInTheDocument();
    });

    it('renders without subtitle', () => {
      render(<SectionTitle emoji="🚀" title="Sem Subtítulo" />);
      expect(screen.getByText(/🚀 Sem Subtítulo/)).toBeInTheDocument();
    });
  });

  describe('ProgressBar', () => {
    it('renders with label, sublabel, and custom color with positive max', () => {
      const { container } = render(
        <ProgressBar value={50} max={100} color="#00ff00" label="Progresso" sublabel="50%" />
      );
      expect(screen.getByText('Progresso')).toBeInTheDocument();
      expect(screen.getByText('50%')).toBeInTheDocument();
      const fillBar = container.querySelector('div[style*="width: 50%"]');
      expect(fillBar).toBeInTheDocument();
    });

    it('handles max <= 0 and omitted labels', () => {
      const { container } = render(<ProgressBar value={10} max={0} />);
      const fillBar = container.querySelector('div[style*="width: 0%"]');
      expect(fillBar).toBeInTheDocument();
    });
  });

  describe('AlertBadge', () => {
    it('renders warning alert', () => {
      render(<AlertBadge type="warning" message="Aviso importante" />);
      expect(screen.getByText('Aviso importante')).toBeInTheDocument();
    });

    it('renders info alert', () => {
      render(<AlertBadge type="info" message="Informação útil" />);
      expect(screen.getByText('Informação útil')).toBeInTheDocument();
    });

    it('renders success alert', () => {
      render(<AlertBadge type="success" message="Operação bem-sucedida" />);
      expect(screen.getByText('Operação bem-sucedida')).toBeInTheDocument();
    });
  });

  describe('AnalysisCard', () => {
    it('renders children with style and id', () => {
      render(
        <AnalysisCard id="my-card" style={{ marginTop: '10px' }}>
          <span>Card Content</span>
        </AnalysisCard>
      );
      const content = screen.getByText('Card Content');
      expect(content).toBeInTheDocument();
      expect(content.parentElement).toHaveAttribute('id', 'my-card');
    });
  });

  describe('AssetRiskDetailRow', () => {
    it('renders row with barPct and custom barColor and valueColor', () => {
      render(
        <AssetRiskDetailRow
          ticker="PETR4"
          subText="Petrobras"
          valueText="R$ 1.000,00"
          valueColor="#ff0000"
          barPct={45}
          barColor="#ffaa00"
        />
      );
      expect(screen.getByText('PETR4')).toBeInTheDocument();
      expect(screen.getByText('Petrobras')).toBeInTheDocument();
      expect(screen.getByText('R$ 1.000,00')).toBeInTheDocument();
    });

    it('renders row without barPct and default colors', () => {
      render(
        <AssetRiskDetailRow
          ticker="VALE3"
          subText="Vale"
          valueText="R$ 500,00"
        />
      );
      expect(screen.getByText('VALE3')).toBeInTheDocument();
    });
  });

  describe('KPIScorecard', () => {
    it('renders basic KPI card without children and default alert level', () => {
      render(
        <KPIScorecard
          label="Retorno Total"
          value="12.5%"
          color="#00ffff"
          icon="📈"
          subtitle="Últimos 12 meses"
          description="Rendimento acumulado da carteira"
        />
      );
      expect(screen.getByText(/Retorno Total/)).toBeInTheDocument();
      expect(screen.getByText('12.5%')).toBeInTheDocument();
      expect(screen.getByText('Últimos 12 meses')).toBeInTheDocument();
      expect(screen.getByText('Rendimento acumulado da carteira')).toBeInTheDocument();
      expect(screen.queryByText(/Ver detalhes/)).not.toBeInTheDocument();
    });

    it('renders danger and moderate alert levels', () => {
      const { rerender } = render(
        <KPIScorecard
          label="Risco Alto"
          value="80%"
          color="#ff0000"
          icon="⚠️"
          alertLevel="danger"
        />
      );
      expect(screen.getByText('80%')).toBeInTheDocument();

      rerender(
        <KPIScorecard
          label="Risco Médio"
          value="50%"
          color="#ffaa00"
          icon="⚡"
          alertLevel="moderate"
        />
      );
      expect(screen.getByText('50%')).toBeInTheDocument();
    });

    it('handles hover and expand/collapse when children are provided', () => {
      render(
        <KPIScorecard
          label="Concentração"
          value="40%"
          color="#ffff00"
          icon="🎯"
          alertLevel="safe"
        >
          <div data-testid="kpi-children">Detalhes da Concentração</div>
        </KPIScorecard>
      );

      const trigger = screen.getByText('Ver detalhes e ativos');
      expect(trigger).toBeInTheDocument();
      expect(screen.queryByTestId('kpi-children')).not.toBeInTheDocument();

      const card = screen.getByText(/Concentração/).closest('div')!;
      fireEvent.mouseEnter(card);
      fireEvent.mouseLeave(card);

      // Click to expand
      fireEvent.click(trigger);
      expect(screen.getByText('Ocultar detalhes')).toBeInTheDocument();
      const childrenEl = screen.getByTestId('kpi-children');
      expect(childrenEl).toBeInTheDocument();

      // Click inside children stops propagation
      fireEvent.click(childrenEl.parentElement!);
      expect(screen.getByText('Ocultar detalhes')).toBeInTheDocument();

      // Click trigger to collapse
      fireEvent.click(screen.getByText('Ocultar detalhes'));
      expect(screen.queryByTestId('kpi-children')).not.toBeInTheDocument();
    });
  });

  describe('StatPill', () => {
    it('renders label and value with hex color and CSS variable color', () => {
      const { rerender } = render(<StatPill label="Sharpe" value="1.85" color="#00ff00" />);
      expect(screen.getByText('Sharpe')).toBeInTheDocument();
      expect(screen.getByText('1.85')).toBeInTheDocument();

      rerender(<StatPill label="CDI" value="105% do CDI" color="var(--color-success)" />);
      expect(screen.getByText('105% do CDI')).toBeInTheDocument();
    });

    it('renders optional InfoTooltip when tooltip prop is provided', () => {
      render(<StatPill label="Sharpe" value="1.85" color="#00ff00" tooltip="Retorno ajustado ao risco" />);
      const btn = screen.getByRole('button', { name: 'Sobre Sharpe' });
      fireEvent.click(btn);
      expect(screen.getByRole('tooltip')).toHaveTextContent('Retorno ajustado ao risco');
    });
  });

  describe('InfoTooltip', () => {
    it('opens and closes on hover, focus/blur, click with stopPropagation, and Escape', () => {
      const parentClick = vi.fn();
      render(
        <div onClick={parentClick}>
          <InfoTooltip text="Detalhes do indicador" />
        </div>
      );

      const trigger = screen.getByRole('button', { name: 'Explicação do indicador' });
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

      fireEvent.mouseEnter(trigger);
      expect(screen.getByRole('tooltip')).toHaveTextContent('Detalhes do indicador');
      fireEvent.mouseLeave(trigger);
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

      fireEvent.focus(trigger);
      expect(screen.getByRole('tooltip')).toBeInTheDocument();
      fireEvent.blur(trigger);
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

      fireEvent.click(trigger);
      expect(parentClick).not.toHaveBeenCalled();
      expect(screen.getByRole('tooltip')).toBeInTheDocument();

      fireEvent.keyDown(trigger, { key: 'Enter' });
      expect(screen.getByRole('tooltip')).toBeInTheDocument();

      fireEvent.keyDown(trigger, { key: 'Escape' });
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

      fireEvent.click(trigger);
      expect(screen.getByRole('tooltip')).toBeInTheDocument();
      fireEvent.click(trigger);
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });
  });

  describe('ChartTooltipShell', () => {
    it('returns null when inactive or payload is empty', () => {
      const { container: c1 } = render(<ChartTooltipShell active={false} payload={[{ name: 'A', value: 10 }]} label="L" />);
      expect(c1.firstChild).toBeNull();

      const { container: c2 } = render(<ChartTooltipShell active={true} payload={null} label="L" />);
      expect(c2.firstChild).toBeNull();

      const { container: c3 } = render(<ChartTooltipShell active={true} payload={[]} label="L" />);
      expect(c3.firstChild).toBeNull();
    });

    it('renders payload entries with and without formatter', () => {
      const payload = [
        { name: 'PETR4', value: 100, color: '#ff0000' },
        { name: 'VALE3', value: 200, color: '#00ff00' },
      ];

      const { rerender } = render(
        <ChartTooltipShell
          active={true}
          payload={payload}
          label="Jan 2024"
          formatter={(v: number) => `R$ ${v},00`}
        />
      );

      expect(screen.getByText('Jan 2024')).toBeInTheDocument();
      expect(screen.getByText('PETR4:')).toBeInTheDocument();
      expect(screen.getByText('R$ 100,00')).toBeInTheDocument();

      // Without formatter
      rerender(
        <ChartTooltipShell
          active={true}
          payload={payload}
          label="Fev 2024"
        />
      );
      expect(screen.getByText('Fev 2024')).toBeInTheDocument();
      expect(screen.getByText('100')).toBeInTheDocument();
    });
  });

  describe('DonutCenterLabel', () => {
    it('returns null when viewBox is not provided', () => {
      const { container } = render(
        <svg>
          <DonutCenterLabel title="Total" value="R$ 10.000" />
        </svg>
      );
      expect(container.querySelector('g')).toBeNull();
    });

    it('renders text with cx and cy from viewBox', () => {
      const { container } = render(
        <svg>
          <DonutCenterLabel
            viewBox={{ cx: 150, cy: 120 }}
            title="Patrimônio"
            value="R$ 50.000"
          />
        </svg>
      );
      expect(screen.getByText('Patrimônio')).toBeInTheDocument();
      expect(screen.getByText('R$ 50.000')).toBeInTheDocument();
      const texts = container.querySelectorAll('text');
      expect(texts[0]).toHaveAttribute('x', '150');
      expect(texts[0]).toHaveAttribute('y', '112');
      expect(texts[1]).toHaveAttribute('x', '150');
      expect(texts[1]).toHaveAttribute('y', '134');
    });
  });

  describe('NumericInput', () => {
    it('supports empty editing, null/undefined values, blur without draft and onEmpty callback', () => {
      const onChange = vi.fn();
      const onEmpty = vi.fn();
      const { rerender } = render(
        <NumericInput ariaLabel="Campo numérico" value={null} onValueChange={onChange} onEmpty={onEmpty} />
      );
      const input = screen.getByLabelText('Campo numérico') as HTMLInputElement;
      expect(input.value).toBe('');

      // Blur without editing does nothing
      fireEvent.blur(input);
      expect(onChange).not.toHaveBeenCalled();
      expect(onEmpty).not.toHaveBeenCalled();

      // Undefined value renders empty
      rerender(
        <NumericInput ariaLabel="Campo numérico" value={undefined} onValueChange={onChange} onEmpty={onEmpty} />
      );
      expect(input.value).toBe('');

      // Setting a value externally updates display, clearing keeps draft empty until blur
      rerender(
        <NumericInput ariaLabel="Campo numérico" value={25} onValueChange={onChange} onEmpty={onEmpty} />
      );
      expect(input.value).toBe('25');

      fireEvent.change(input, { target: { value: '' } });
      expect(input.value).toBe('');
      expect(onChange).not.toHaveBeenCalled();

      fireEvent.blur(input);
      expect(onEmpty).toHaveBeenCalledTimes(1);

      // Without onEmpty, clearing and blurring restores the controlled value
      rerender(
        <NumericInput ariaLabel="Campo numérico" value={30} onValueChange={onChange} />
      );
      fireEvent.change(input, { target: { value: '' } });
      expect(input.value).toBe('');
      fireEvent.blur(input);
      expect(input.value).toBe('30');
    });

    it('allows out-of-range intermediate drafts and clamps on blur or Enter', () => {
      const onChange = vi.fn();
      const { rerender } = render(
        <NumericInput
          ariaLabel="Idade"
          value={35}
          min={18}
          max={90}
          integer
          onValueChange={onChange}
        />
      );
      const input = screen.getByLabelText('Idade') as HTMLInputElement;

      // Partial digit below min stays as draft without committing
      fireEvent.change(input, { target: { value: '4' } });
      expect(input.value).toBe('4');
      expect(onChange).not.toHaveBeenCalled();

      // Completing a valid value commits immediately
      fireEvent.change(input, { target: { value: '42' } });
      expect(input.value).toBe('42');
      expect(onChange).toHaveBeenLastCalledWith(42);

      // Rerender with same committed value preserves draft
      rerender(
        <NumericInput ariaLabel="Idade" value={42} min={18} max={90} integer onValueChange={onChange} />
      );
      expect(input.value).toBe('42');

      // Below min clamps on blur
      fireEvent.change(input, { target: { value: '5' } });
      fireEvent.blur(input);
      expect(onChange).toHaveBeenLastCalledWith(18);

      // Above max stays as draft; Escape ignores, Enter clamps
      fireEvent.change(input, { target: { value: '150' } });
      expect(input.value).toBe('150');
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(input.value).toBe('150');
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onChange).toHaveBeenLastCalledWith(90);

      // Integer rounding
      fireEvent.change(input, { target: { value: '42.7' } });
      expect(onChange).toHaveBeenLastCalledWith(43);

      // External value change resets draft
      fireEvent.change(input, { target: { value: '10' } });
      rerender(
        <NumericInput ariaLabel="Idade" value={60} min={18} max={90} integer onValueChange={onChange} />
      );
      expect(input.value).toBe('60');
    });

    it('accepts negative numbers when min/max are omitted', () => {
      const onChange = vi.fn();
      render(<NumericInput ariaLabel="Taxa" value={2} onValueChange={onChange} />);
      const input = screen.getByLabelText('Taxa') as HTMLInputElement;
      fireEvent.change(input, { target: { value: '-5.5' } });
      expect(onChange).toHaveBeenLastCalledWith(-5.5);
    });
  });
});
