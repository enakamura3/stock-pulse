export type FireVariantKey = 'lean' | 'regular' | 'fat' | 'barista' | 'coast';

export interface FireInputs {
  currentPortfolioValue: number;
  monthlyExpenses: number;
  monthlyContribution: number;
  swrAnnualPct: number;
  expectedRealReturnAnnualPct: number;
  currentAge: number;
  targetRetirementAge: number;
  baristaMonthlyIncome: number;
  leanMultiplier?: number;
  fatMultiplier?: number;
  forwardMonthlyPassiveIncome: number;
  portfolioYieldPct: number;
}

export interface FireVariantResult {
  key: FireVariantKey;
  label: string;
  emoji: string;
  tooltip: string;
  subtitle: string;
  targetWealth: number;
  remainingWealth: number;
  progressPct: number;
  achieved: boolean;
  baseMonths: number | null;
  conservativeMonths: number | null;
  optimisticMonths: number | null;
}

export interface FireTimelinePoint {
  year: number;
  label: string;
  baseWealth: number;
  conservativeWealth: number;
  optimisticWealth: number;
}

export interface FireSwrSensitivityItem {
  swrPct: number;
  targetWealth: number;
  baseMonths: number | null;
}

export interface FireContribSensitivityItem {
  label: string;
  monthlyContribution: number;
  baseMonths: number | null;
  monthsSaved: number | null;
}

export interface FireAnalysisResult {
  variants: FireVariantResult[];
  regularTargetWealth: number;
  leanTargetWealth: number;
  coastTargetToday: number;
  currentSwrMonthlyIncome: number;
  swrCoveragePct: number;
  passiveCoveragePct: number;
  passiveIncomeTargetWealth: number | null;
  timeline: FireTimelinePoint[];
  swrSensitivity: FireSwrSensitivityItem[];
  contribSensitivity: FireContribSensitivityItem[];
}

export const FIRE_SWR_PRESETS = [3.5, 4.0, 4.5, 5.0];

const EPS = 1e-6;
const MAX_SIM_MONTHS = 600;

export function estimatePortfolioRealReturnPct(params: {
  eqValue: number;
  fixedValue: number;
  impliedRvDyAnnual: number;
  weightedRfNetAnnual: number;
  ipcaAnnual: number;
}): number {
  const eqVal = Math.max(0, params.eqValue);
  const fxVal = Math.max(0, params.fixedValue);
  const total = eqVal + fxVal;
  if (total <= EPS) return 6.0;

  const rvReal = params.impliedRvDyAnnual + 4.0;
  const rfReal =
    ((1 + params.weightedRfNetAnnual / 100) / Math.max(EPS, 1 + params.ipcaAnnual / 100) - 1) * 100;
  const weighted = (eqVal * rvReal + fxVal * rfReal) / total;
  const clamped = Math.min(12.0, Math.max(2.0, weighted));
  return Number(clamped.toFixed(1));
}

export function formatFireDuration(months: number | null, achievedLabel = 'Atingido'): string {
  if (months === null) return '> 50 anos';
  if (months <= 0) return achievedLabel;
  if (months < 12) return `${months}m`;
  const years = Math.floor(months / 12);
  const rem = months % 12;
  return rem === 0 ? `${years}a` : `${years}a ${rem}m`;
}

export function simulateMonthsToTarget(
  currentWealth: number,
  targetWealth: number,
  monthlyContribution: number,
  realAnnualPct: number
): number | null {
  if (targetWealth <= EPS || currentWealth >= targetWealth - EPS) return 0;

  const rMonthly = Math.pow(1 + Math.max(-50, realAnnualPct) / 100, 1 / 12) - 1;
  const contrib = Math.max(0, monthlyContribution);
  let balance = Math.max(0, currentWealth);

  for (let m = 1; m <= MAX_SIM_MONTHS; m++) {
    balance = balance * (1 + rMonthly) + contrib;
    if (balance >= targetWealth - EPS) return m;
  }
  return null;
}

export function simulateMonthsToCoastFire(
  currentWealth: number,
  regularTarget: number,
  monthlyContribution: number,
  realAnnualPct: number,
  yearsToRetire: number
): number | null {
  if (regularTarget <= EPS) return 0;

  const rAnnual = Math.max(-0.5, realAnnualPct / 100);
  const coastToday =
    yearsToRetire > EPS ? regularTarget / Math.pow(1 + rAnnual, yearsToRetire) : regularTarget;
  if (currentWealth >= coastToday - EPS) return 0;

  const rMonthly = Math.pow(1 + rAnnual, 1 / 12) - 1;
  const contrib = Math.max(0, monthlyContribution);
  const maxMonths = Math.min(MAX_SIM_MONTHS, Math.max(1, Math.round(yearsToRetire * 12)));
  let balance = Math.max(0, currentWealth);

  for (let m = 1; m <= maxMonths; m++) {
    balance = balance * (1 + rMonthly) + contrib;
    const remYears = Math.max(0, yearsToRetire - m / 12);
    const needed = regularTarget / Math.pow(1 + rAnnual, remYears);
    if (balance >= needed - EPS) return m;
  }
  return null;
}

function buildWealthTimeline(params: {
  currentWealth: number;
  monthlyContribution: number;
  conservativeRate: number;
  baseRate: number;
  optimisticRate: number;
  horizonYears: number;
}): FireTimelinePoint[] {
  const {
    currentWealth,
    monthlyContribution,
    conservativeRate,
    baseRate,
    optimisticRate,
    horizonYears,
  } = params;

  const rCons = Math.pow(1 + Math.max(-50, conservativeRate) / 100, 1 / 12) - 1;
  const rBase = Math.pow(1 + Math.max(-50, baseRate) / 100, 1 / 12) - 1;
  const rOpt = Math.pow(1 + Math.max(-50, optimisticRate) / 100, 1 / 12) - 1;
  const contrib = Math.max(0, monthlyContribution);

  let balCons = Math.max(0, currentWealth);
  let balBase = Math.max(0, currentWealth);
  let balOpt = Math.max(0, currentWealth);

  const points: FireTimelinePoint[] = [
    {
      year: 0,
      label: 'Hoje',
      baseWealth: Math.round(balBase),
      conservativeWealth: Math.round(balCons),
      optimisticWealth: Math.round(balOpt),
    },
  ];

  for (let y = 1; y <= horizonYears; y++) {
    for (let m = 0; m < 12; m++) {
      balCons = balCons * (1 + rCons) + contrib;
      balBase = balBase * (1 + rBase) + contrib;
      balOpt = balOpt * (1 + rOpt) + contrib;
    }
    points.push({
      year: y,
      label: `${y}a`,
      baseWealth: Math.round(balBase),
      conservativeWealth: Math.round(balCons),
      optimisticWealth: Math.round(balOpt),
    });
  }

  return points;
}

export function computeFireAnalysis(inputs: FireInputs): FireAnalysisResult {
  const currentWealth = Math.max(0, inputs.currentPortfolioValue);
  const monthlyExpenses = Math.max(0, inputs.monthlyExpenses);
  const monthlyContribution = Math.max(0, inputs.monthlyContribution);
  const swrRate = Math.max(0.5, inputs.swrAnnualPct) / 100;
  const leanMult = inputs.leanMultiplier ?? 0.75;
  const fatMult = inputs.fatMultiplier ?? 1.5;
  const yearsToRetire = Math.max(0, inputs.targetRetirementAge - inputs.currentAge);

  const baseRate = inputs.expectedRealReturnAnnualPct;
  const consRate = Math.max(1.0, baseRate - 1.5);
  const optRate = baseRate + 1.5;

  const annualExpenses = monthlyExpenses * 12;
  const regularTargetWealth = annualExpenses / swrRate;
  const leanTargetWealth = regularTargetWealth * leanMult;
  const fatTargetWealth = regularTargetWealth * fatMult;

  const baristaGapMonthly = Math.max(0, monthlyExpenses - Math.max(0, inputs.baristaMonthlyIncome));
  const baristaTargetWealth = (baristaGapMonthly * 12) / swrRate;

  const coastTargetToday =
    yearsToRetire > EPS
      ? regularTargetWealth / Math.pow(1 + Math.max(-0.5, baseRate / 100), yearsToRetire)
      : regularTargetWealth;

  const makeTargetVariant = (meta: {
    key: FireVariantKey;
    label: string;
    emoji: string;
    tooltip: string;
    subtitle: string;
    targetWealth: number;
    customMonths?: { base: number | null; cons: number | null; opt: number | null };
  }): FireVariantResult => {
    const achieved = meta.targetWealth <= EPS || currentWealth >= meta.targetWealth - EPS;
    const remainingWealth = Math.max(0, meta.targetWealth - currentWealth);
    const progressPct =
      meta.targetWealth > EPS ? Math.min(100, (currentWealth / meta.targetWealth) * 100) : 100;
    const months = meta.customMonths ?? {
      base: simulateMonthsToTarget(currentWealth, meta.targetWealth, monthlyContribution, baseRate),
      cons: simulateMonthsToTarget(currentWealth, meta.targetWealth, monthlyContribution, consRate),
      opt: simulateMonthsToTarget(currentWealth, meta.targetWealth, monthlyContribution, optRate),
    };

    return {
      key: meta.key,
      label: meta.label,
      emoji: meta.emoji,
      tooltip: meta.tooltip,
      subtitle: meta.subtitle,
      targetWealth: meta.targetWealth,
      remainingWealth,
      progressPct,
      achieved,
      baseMonths: months.base,
      conservativeMonths: months.cons,
      optimisticMonths: months.opt,
    };
  };

  const variants: FireVariantResult[] = [
    makeTargetVariant({
      key: 'lean',
      label: 'Lean FIRE',
      emoji: '🌱',
      tooltip: `Cobre um custo de vida enxuto (${Math.round(leanMult * 100)}% da sua meta mensal) pela taxa segura de retirada.`,
      subtitle: `${Math.round(leanMult * 100)}% do custo de vida`,
      targetWealth: leanTargetWealth,
    }),
    makeTargetVariant({
      key: 'regular',
      label: 'FIRE Padrão',
      emoji: '🔥',
      tooltip: `Independência financeira completa: cobre 100% da sua meta mensal retirando ${inputs.swrAnnualPct.toFixed(1)}% a.a. acima da inflação.`,
      subtitle: '100% do custo de vida',
      targetWealth: regularTargetWealth,
    }),
    makeTargetVariant({
      key: 'fat',
      label: 'Fat FIRE',
      emoji: '👑',
      tooltip: `Independência com folga e conforto elevado (${Math.round(fatMult * 100)}% da sua meta mensal).`,
      subtitle: `${Math.round(fatMult * 100)}% do custo de vida`,
      targetWealth: fatTargetWealth,
    }),
    makeTargetVariant({
      key: 'barista',
      label: 'Barista FIRE',
      emoji: '☕',
      tooltip: 'A carteira cobre a diferença entre sua meta mensal e uma renda complementar de trabalho leve/parcial.',
      subtitle: `Com renda extra de ${Math.round(Math.max(0, inputs.baristaMonthlyIncome)).toLocaleString('pt-BR')}/mês`,
      targetWealth: baristaTargetWealth,
    }),
    makeTargetVariant({
      key: 'coast',
      label: 'Coast FIRE',
      emoji: '🏄',
      tooltip: `Capital necessário hoje para que, mesmo parando novos aportes (R$ 0/mês), os juros compostos alcancem o FIRE Padrão aos ${inputs.targetRetirementAge} anos.`,
      subtitle: `Sem aportes até ${inputs.targetRetirementAge} anos`,
      targetWealth: coastTargetToday,
      customMonths: {
        base: simulateMonthsToCoastFire(currentWealth, regularTargetWealth, monthlyContribution, baseRate, yearsToRetire),
        cons: simulateMonthsToCoastFire(currentWealth, regularTargetWealth, monthlyContribution, consRate, yearsToRetire),
        opt: simulateMonthsToCoastFire(currentWealth, regularTargetWealth, monthlyContribution, optRate, yearsToRetire),
      },
    }),
  ];

  const regularBaseMonths = variants[1].baseMonths;
  const horizonYears =
    regularBaseMonths !== null && regularBaseMonths > 0
      ? Math.min(35, Math.max(10, Math.ceil(regularBaseMonths / 12) + 2))
      : 20;

  const timeline = buildWealthTimeline({
    currentWealth,
    monthlyContribution,
    conservativeRate: consRate,
    baseRate,
    optimisticRate: optRate,
    horizonYears,
  });

  const swrSensitivity: FireSwrSensitivityItem[] = FIRE_SWR_PRESETS.map(swrPct => {
    const targetWealth = annualExpenses / (swrPct / 100);
    return {
      swrPct,
      targetWealth,
      baseMonths: simulateMonthsToTarget(currentWealth, targetWealth, monthlyContribution, baseRate),
    };
  });

  const contribSensitivity: FireContribSensitivityItem[] =
    monthlyContribution > EPS
      ? [
          { label: '+25%', mult: 1.25 },
          { label: '+50%', mult: 1.5 },
        ].map(opt => {
          const boosted = monthlyContribution * opt.mult;
          const baseMonths = simulateMonthsToTarget(currentWealth, regularTargetWealth, boosted, baseRate);
          const monthsSaved =
            regularBaseMonths !== null && baseMonths !== null
              ? Math.max(0, regularBaseMonths - baseMonths)
              : null;
          return {
            label: opt.label,
            monthlyContribution: boosted,
            baseMonths,
            monthsSaved,
          };
        })
      : [];

  const currentSwrMonthlyIncome = (currentWealth * swrRate) / 12;
  const swrCoveragePct =
    monthlyExpenses > EPS ? Math.min(999, (currentSwrMonthlyIncome / monthlyExpenses) * 100) : 100;
  const passiveCoveragePct =
    monthlyExpenses > EPS ? Math.min(999, (inputs.forwardMonthlyPassiveIncome / monthlyExpenses) * 100) : 100;
  const passiveIncomeTargetWealth =
    inputs.portfolioYieldPct > EPS && annualExpenses > EPS
      ? annualExpenses / (inputs.portfolioYieldPct / 100)
      : null;

  return {
    variants,
    regularTargetWealth,
    leanTargetWealth,
    coastTargetToday,
    currentSwrMonthlyIncome,
    swrCoveragePct,
    passiveCoveragePct,
    passiveIncomeTargetWealth,
    timeline,
    swrSensitivity,
    contribSensitivity,
  };
}
