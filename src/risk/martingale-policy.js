export function martingaleNextAmountIsFinanceable({ balance, baseAmount, currentStep, maxSteps, multiplier, maxAmount }) {
  const amounts = [];
  let totalRequired = 0;

  for (let step = currentStep; step <= maxSteps; step += 1) {
    const amount = Number(baseAmount) * Math.pow(Number(multiplier), step);
    if (!Number.isFinite(amount) || amount <= 0) {
      return {
        allowed: false,
        details: { reason: "invalid_amount", step, amount }
      };
    }

    if (amount > maxAmount) {
      return {
        allowed: false,
        details: { reason: "amount_above_max", step, amount, maxAmount }
      };
    }

    amounts.push(amount);
    totalRequired += amount;
  }

  if (Number.isFinite(balance) && totalRequired > balance) {
    return {
      allowed: false,
      details: { reason: "balance_insufficient_for_chain", totalRequired, balance, amounts }
    };
  }

  return {
    allowed: true,
    details: { totalRequired, balance, amounts }
  };
}