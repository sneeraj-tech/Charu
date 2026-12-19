import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  ExternalLink,
  History,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { DIRECT_UPI_CONFIG } from '../shared/catalog';
import {
  AD_FREE_PASS_PLANS,
  activateAdFreePass,
  buildPassUpiUri,
  formatIstDateTime,
  formatRemainingTime,
  readAndVerifyAdFreePass,
  readPaymentHistory,
} from '../lib/adFreePass';
import type {
  AdFreePassPlan,
  AdFreePassRecord,
  PaymentHistoryRecord,
} from '../lib/adFreePass';

interface ProPassScreenProps {
  onPassChanged: (pass: AdFreePassRecord | null) => void;
}

export const ProPassScreen: React.FC<ProPassScreenProps> = ({ onPassChanged }) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [passState, setPassState] = useState(() => readAndVerifyAdFreePass(Date.now()));
  const [history, setHistory] = useState<PaymentHistoryRecord[]>(() => readPaymentHistory());

  const [checkoutPlan, setCheckoutPlan] = useState<AdFreePassPlan | null>(null);
  const [upiIdInput, setUpiIdInput] = useState<string>('');
  const [txRefInput, setTxRefInput] = useState<string>('');
  const [formError, setFormError] = useState<string>('');
  const [copiedVpa, setCopiedVpa] = useState<boolean>(false);
  const [completedPass, setCompletedPass] = useState<AdFreePassRecord | null>(null);

  const syncPassStatus = () => {
    const now = Date.now();
    setNowMs(now);
    const verified = readAndVerifyAdFreePass(now);
    setPassState(verified);
    setHistory(readPaymentHistory());
    onPassChanged(verified.active ? verified.pass : null);
  };

  useEffect(() => {
    syncPassStatus();
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      const verified = readAndVerifyAdFreePass(now);
      setPassState((prev) => {
        if (prev.active !== verified.active || prev.expired !== verified.expired) {
          setHistory(readPaymentHistory());
          onPassChanged(verified.active ? verified.pass : null);
          return verified;
        }
        return prev;
      });
    }, 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const upiUri = useMemo(() => {
    if (!checkoutPlan) return '';
    try {
      return buildPassUpiUri(checkoutPlan);
    } catch {
      return '';
    }
  }, [checkoutPlan]);

  const handleOpenCheckout = (plan: AdFreePassPlan) => {
    setCheckoutPlan(plan);
    setUpiIdInput('');
    setTxRefInput('');
    setFormError('');
    setCompletedPass(null);
    setCopiedVpa(false);
  };

  const handleCopyVpa = async () => {
    try {
      await navigator.clipboard.writeText(DIRECT_UPI_CONFIG.payeeVpa);
      setCopiedVpa(true);
      window.setTimeout(() => setCopiedVpa(false), 2000);
    } catch {
      // Fallback: ignore if clipboard API unavailable
    }
  };

  const handleConfirmPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkoutPlan) return;
    const cleanedRef = txRefInput.trim();
    if (cleanedRef.length < 4) {
      setFormError('Please enter your UPI transaction / UTR reference ID.');
      return;
    }
    setFormError('');
    const activated = activateAdFreePass(checkoutPlan.id, cleanedRef, upiIdInput);
    const verified = readAndVerifyAdFreePass();
    setPassState(verified);
    setHistory(readPaymentHistory());
    setCompletedPass(activated);
    onPassChanged(activated);
  };

  const activePass = passState.active ? passState.pass : null;

  return (
    <div className="max-w-4xl mx-auto space-y-10 pb-8 animate-fade-up">
      {/* Header */}
      <div className="space-y-2.5">
        <div className="inline-flex items-center gap-2 rounded-full bg-[#A855F7]/15 border border-[#C084FC]/30 px-3.5 py-1 text-xs font-semibold text-[#E9D5FF]">
          <Sparkles className="w-3.5 h-3.5 text-[#F472B6]" />
          Ad-Free Story Experience
        </div>
        <h1 className="font-display text-4xl sm:text-5xl font-semibold text-[#F6F3FC]">
          Pro / Pass
        </h1>
        <p className="text-sm sm:text-base text-[#B6ABC9] max-w-2xl leading-relaxed">
          Every story reply in CHARU is completely free to play. Activate a direct UPI pass to
          remove the quick ad break that appears every 2 story turns.
        </p>
      </div>

      {/* Active Pass Banner */}
      {activePass ? (
        <section
          aria-label="Active Pass"
          className="glass-panel rounded-3xl p-6 sm:p-8 border border-emerald-400/35 space-y-5"
          style={{
            backgroundImage:
              'radial-gradient(circle at 90% 10%, rgba(52,211,153,0.18), transparent 48%), radial-gradient(circle at 10% 90%, rgba(168,85,247,0.16), transparent 50%)',
          }}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
                <Crown className="w-6 h-6 text-emerald-300" />
              </div>
              <div className="space-y-1">
                <div className="inline-flex items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                    Active Pass
                  </span>
                  <span className="rounded-full bg-emerald-500/20 border border-emerald-400/35 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200">
                    Active
                  </span>
                </div>
                <h2 className="font-display text-3xl font-semibold text-[#F6F3FC]">
                  {activePass.planName}
                </h2>
                <p className="text-xs sm:text-sm text-[#C8BCDF]">
                  All ads are turned off while your pass is active.
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-black/30 border border-white/10 px-4 py-3 text-left sm:text-right shrink-0">
              <p className="text-[11px] text-[#9E92B6]">Time remaining</p>
              <p className="text-lg font-semibold text-emerald-300 tabular-nums">
                {formatRemainingTime(activePass.expiresAt, nowMs)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-white/10 text-xs">
            <div className="space-y-0.5">
              <p className="text-[#9E92B6]">Expires (IST)</p>
              <p className="font-medium text-[#F6F3FC] tabular-nums">
                {formatIstDateTime(activePass.expiresAt)}
              </p>
            </div>
            <div className="space-y-0.5">
              <p className="text-[#9E92B6]">UPI ID</p>
              <p className="font-medium text-[#F6F3FC] tabular-nums">{activePass.upiIdMasked}</p>
            </div>
            <div className="space-y-0.5">
              <p className="text-[#9E92B6]">Reference ID</p>
              <p className="font-medium text-[#F6F3FC] tabular-nums truncate">
                {activePass.transactionRef}
              </p>
            </div>
          </div>
        </section>
      ) : (
        /* Pass Pricing Cards (Unsubscribed / Expired) */
        <section aria-label="Ad-Free Subscription Passes" className="space-y-5">
          {passState.expired && passState.pass && (
            <div
              role="status"
              className="rounded-2xl bg-[#241830]/80 border border-white/15 px-4 py-3 text-xs text-[#D6CCE8] flex items-center justify-between gap-3 flex-wrap"
            >
              <span>
                Your previous <strong className="text-white">{passState.pass.planName}</strong>{' '}
                expired on {formatIstDateTime(passState.pass.expiresAt)}. Pick a pass below to
                continue ad-free.
              </span>
              <span className="rounded-full bg-white/10 border border-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#C8BCDF]">
                Expired
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {AD_FREE_PASS_PLANS.map((plan) => (
              <article
                key={plan.id}
                className={`glass-card rounded-3xl p-6 flex flex-col justify-between gap-6 border ${
                  plan.popular ? 'border-[#C084FC]/55 ring-1 ring-[#A855F7]/30' : 'border-white/10'
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E9D5FF]">
                      <ShieldCheck className="w-3.5 h-3.5 text-[#C084FC]" />
                      {plan.durationLabel}
                    </span>
                    {plan.popular && (
                      <span className="rounded-full bg-[#A855F7]/25 border border-[#C084FC]/45 px-2.5 py-0.5 text-[11px] font-semibold text-[#F5D0FE]">
                        Popular
                      </span>
                    )}
                  </div>

                  <div className="space-y-1">
                    <h2 className="font-display text-3xl font-semibold text-[#F6F3FC]">
                      {plan.name}
                    </h2>
                    <div className="flex items-baseline gap-1.5 pt-1">
                      <span className="text-3xl font-bold text-white tabular-nums">
                        ₹{plan.amountInr}
                      </span>
                      <span className="text-xs text-[#9E92B6]">one-time UPI</span>
                    </div>
                  </div>

                  <p className="text-xs sm:text-sm text-[#B6ABC9] leading-relaxed">
                    {plan.tagline}
                  </p>

                  <ul className="space-y-2 text-xs text-[#D6CCE8] pt-2 border-t border-white/[0.08]">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                      Zero ads for {plan.durationLabel.toLowerCase()}
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                      Instant activation via direct UPI
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                      Unlimited free story replies
                    </li>
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => handleOpenCheckout(plan)}
                  className={`w-full min-h-[48px] px-5 rounded-2xl text-sm font-semibold transition-all ${
                    plan.popular
                      ? 'glass-btn-primary text-white'
                      : 'glass-btn text-[#F6F3FC] hover:text-white'
                  }`}
                >
                  {plan.buttonLabel}
                </button>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Payment History Section */}
      <section aria-labelledby="payment-history-heading" className="space-y-4">
        <div className="flex items-center gap-2.5">
          <History className="w-5 h-5 text-[#C084FC]" />
          <h2
            id="payment-history-heading"
            className="font-display text-2xl sm:text-3xl font-semibold text-[#F6F3FC]"
          >
            Payment History
          </h2>
        </div>

        {history.length === 0 ? (
          <div className="glass-card rounded-3xl p-8 text-center text-sm text-[#9E92B6]">
            No pass payments recorded on this device yet.
          </div>
        ) : (
          <div className="glass-card rounded-3xl divide-y divide-white/[0.08] overflow-hidden">
            {history.map((entry) => {
              const isEntryActive = nowMs < entry.expiresAt;
              return (
                <div
                  key={entry.id}
                  className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <p className="text-sm font-semibold text-[#F6F3FC]">{entry.planName}</p>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                          isEntryActive
                            ? 'bg-emerald-500/20 border-emerald-400/35 text-emerald-200'
                            : 'bg-white/10 border-white/15 text-[#B6ABC9]'
                        }`}
                      >
                        {isEntryActive ? 'Active' : 'Expired'}
                      </span>
                    </div>
                    <p className="text-xs text-[#9E92B6] tabular-nums">
                      {formatIstDateTime(entry.activatedAt)} · Expires{' '}
                      {formatIstDateTime(entry.expiresAt)}
                    </p>
                    <p className="text-xs text-[#B6ABC9] tabular-nums truncate">
                      UPI {entry.upiIdMasked} · Ref: {entry.transactionRef}
                    </p>
                  </div>

                  <div className="text-left sm:text-right shrink-0">
                    <p className="text-base font-bold text-white tabular-nums">₹{entry.amountInr}</p>
                    {isEntryActive && (
                      <p className="text-[11px] text-emerald-300 tabular-nums inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatRemainingTime(entry.expiresAt, nowMs)} left
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Direct UPI Checkout Sheet */}
      {checkoutPlan && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="upi-checkout-title"
        >
          <div className="glass-panel w-full max-w-md rounded-3xl p-6 space-y-5 border border-white/[0.14] animate-fade-up max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2
                  id="upi-checkout-title"
                  className="font-display text-2xl sm:text-3xl font-semibold text-[#F6F3FC]"
                >
                  {completedPass ? 'Payment Complete' : `Activate ${checkoutPlan.name}`}
                </h2>
                <p className="text-xs text-[#B6ABC9]">
                  {completedPass
                    ? 'Your ad-free pass is active on this device.'
                    : `Direct UPI payment · ₹${checkoutPlan.amountInr} for ${checkoutPlan.durationLabel}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCheckoutPlan(null);
                  setCompletedPass(null);
                }}
                aria-label="Close checkout dialog"
                className="glass-btn min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[#D6CCE8]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {completedPass ? (
              <div className="space-y-5">
                <div className="rounded-2xl bg-emerald-500/15 border border-emerald-400/35 p-4 flex items-start gap-3">
                  <CheckCircle2 className="w-6 h-6 text-emerald-300 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-white">
                      {completedPass.planName} — ₹{completedPass.amountInr}
                    </p>
                    <p className="text-xs text-emerald-200/90">
                      Ad-free reading is unlocked immediately.
                    </p>
                  </div>
                </div>

                <div className="rounded-2xl bg-black/30 border border-white/10 p-4 space-y-2.5 text-xs">
                  <div className="flex justify-between gap-3">
                    <span className="text-[#9E92B6]">Expires (IST)</span>
                    <span className="font-medium text-[#F6F3FC] tabular-nums text-right">
                      {formatIstDateTime(completedPass.expiresAt)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-[#9E92B6]">UPI ID</span>
                    <span className="font-medium text-[#F6F3FC] tabular-nums">
                      {completedPass.upiIdMasked}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-[#9E92B6]">Transaction Ref</span>
                    <span className="font-medium text-[#F6F3FC] tabular-nums truncate max-w-[200px]">
                      {completedPass.transactionRef}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setCheckoutPlan(null);
                    setCompletedPass(null);
                  }}
                  className="glass-btn-primary w-full min-h-[48px] rounded-2xl text-sm font-semibold text-white"
                >
                  Done
                </button>
              </div>
            ) : (
              <form onSubmit={handleConfirmPayment} className="space-y-4">
                {/* Payee Summary & Native UPI Intent Link */}
                <div className="rounded-2xl bg-black/35 border border-white/10 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#9E92B6]">Pay to UPI ID</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyVpa()}
                      className="inline-flex items-center gap-1.5 font-semibold text-[#E9D5FF] hover:text-white"
                    >
                      <span className="tabular-nums">{DIRECT_UPI_CONFIG.payeeVpa}</span>
                      <Copy className="w-3.5 h-3.5" />
                      {copiedVpa && <span className="text-emerald-300 text-[10px]">Copied</span>}
                    </button>
                  </div>

                  {upiUri && (
                    <a
                      href={upiUri}
                      className="glass-btn-primary w-full min-h-[46px] px-4 rounded-xl text-sm font-semibold text-white inline-flex items-center justify-center gap-2"
                    >
                      <ExternalLink className="w-4 h-4" />
                      Open UPI App · Pay ₹{checkoutPlan.amountInr}
                    </a>
                  )}
                </div>

                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="tx-ref-input"
                      className="block text-xs font-medium text-[#D6CCE8]"
                    >
                      UTR / Transaction Reference ID <span className="text-[#F472B6]">*</span>
                    </label>
                    <input
                      id="tx-ref-input"
                      type="text"
                      required
                      maxLength={60}
                      value={txRefInput}
                      onChange={(e) => {
                        setTxRefInput(e.target.value);
                        setFormError('');
                      }}
                      placeholder="e.g. 432198765432"
                      className="w-full min-h-[44px] rounded-xl bg-[#06050A] border border-white/15 focus:border-[#A855F7] px-3.5 text-sm text-[#F6F3FC] placeholder:text-[#7E7296] focus:outline-none tabular-nums"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="payer-upi-input"
                      className="block text-xs font-medium text-[#D6CCE8]"
                    >
                      Your UPI ID (optional)
                    </label>
                    <input
                      id="payer-upi-input"
                      type="text"
                      maxLength={80}
                      value={upiIdInput}
                      onChange={(e) => setUpiIdInput(e.target.value)}
                      placeholder="e.g. name@oksbi (stored masked)"
                      className="w-full min-h-[44px] rounded-xl bg-[#06050A] border border-white/15 focus:border-[#A855F7] px-3.5 text-sm text-[#F6F3FC] placeholder:text-[#7E7296] focus:outline-none"
                    />
                  </div>
                </div>

                {formError && (
                  <p role="alert" className="text-xs text-[#F9A8D4]">
                    {formError}
                  </p>
                )}

                <button
                  type="submit"
                  className="glass-btn-primary w-full min-h-[48px] rounded-2xl text-sm font-semibold text-white"
                >
                  Confirm &amp; Activate Pass
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
