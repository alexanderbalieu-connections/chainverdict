import { channelHint } from './channel.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { paidRouteMatchers } from './paid-route-matchers.js';

// Private operational evidence, not a public customer/revenue counter. Independent
// services vendor this small module deliberately; keep its regression tests aligned.
// Transaction hashes can reveal the payer and amount on-chain: keep logs private.
// Never log arbitrary facilitator text, signatures, addresses or query strings.
function category(value) {
  if (typeof value !== 'string') return 'unspecified';
  const code = value.toLowerCase();
  if (/insufficient|balance|funds/.test(code)) return 'funds';
  if (/expired|valid_before|valid_after|validbefore|validafter|too_early/.test(code)) return 'validity_window';
  if (/nonce|already_used|replay/.test(code)) return 'nonce';
  if (/signature|signer/.test(code)) return 'signature';
  if (/mismatch|asset|amount|recipient|pay_to|network|scheme/.test(code)) return 'terms';
  if (/timeout|timedout|rate_limit|unavailable/.test(code)) return 'transport';
  if (/invalid_payload|malformed|decode/.test(code)) return 'format';
  return 'unspecified';
}

export function settlementEvidence({ service, routeKeys, onRecord = () => {}, log = console.log, logAttempt = () => {}, now = () => new Date().toISOString() }) {
  const context = new AsyncLocalStorage();
  const routes = paidRouteMatchers(routeKeys);
  const emit = ctx => {
    if (!ctx || ctx.emitted || !ctx.finished || !ctx.settlement) return;
    ctx.emitted = true;
    try {
      const record = { event: 'chainverdict.settlement.v1', at: now(), service,
        route: ctx.route, transaction: ctx.settlement.transaction,
        network: ctx.settlement.network, httpStatus: ctx.status,
        responseFinished: ctx.finished === 'finish',
        outcome: ctx.finished === 'finish' && ctx.status >= 200 && ctx.status < 300
          ? 'settled_response_finished' : 'settled_response_failed_or_aborted' };
      // Only a fixed product label. Never record item values, row counts or free-form input.
      if (ctx.product) record.product = ctx.product;
      // Preserve source hints in the private buffer only. Public responses and
      // fallback stdout logs keep their existing shape.
      try { onRecord(ctx.hint ? { ...record, ...ctx.hint } : record); } catch { /* Keep stdout recovery independent. */ }
      log(JSON.stringify(record));
    } catch { /* Evidence must never interrupt payment or delivery. */ }
  };
  return {
    middleware(req, res, next) {
      const route = routes.find(r => req.method === r.method && r.pattern.test(req.path));
      if (!route) return next();
      const ctx = { route: route.key };
      if (req.headers?.['payment-signature'] || req.headers?.['x-payment']) {
        try { ctx.hint = channelHint(req.headers); } catch { /* Optional metadata. */ }
      }
      if (route.key === 'POST /v1/batch/validate' && Array.isArray(req.body?.items) &&
          req.body.items.length <= 500) {
        const types = new Set(req.body.items.map(it => typeof it?.type === 'string' ? it.type.toLowerCase() : ''));
        if (types.has('imo')) ctx.product = types.size === 1 ? 'vessel_import' : 'mixed_import';
        else if (types.has('reorder_gtin_v1') && req.body.reorderReview) ctx.product = 'reorder_review';
        else if (types.has('supplier_gtin_v1') && req.body.supplierReview) ctx.product = 'supplier_review';
        else if (types.has('gtin')) ctx.product = 'barcode_import';
      }
      const paymentHeader = req.headers?.['payment-signature'] ? 'v2'
        : req.headers?.['x-payment'] ? 'legacy' : null;
      let completed = false;
      const finish = outcome => {
        if (completed) return;
        completed = true;
        ctx.finished = outcome; ctx.status = res.headersSent ? res.statusCode : null; emit(ctx);
        if (paymentHeader) {
          try {
            logAttempt(JSON.stringify({ event: 'chainverdict.payment-attempt.v1', at: now(), service,
              route: ctx.route, paymentHeader, httpStatus: ctx.status, responseFinished: outcome === 'finish',
              verify: ctx.verify ?? 'not_observed', settle: ctx.settle ?? 'not_observed',
              reason: ctx.reason ?? (!ctx.verify && !ctx.settle ? 'before_sdk_result' : null) }));
          } catch { /* Operational logging must not affect checkout. */ }
        }
      };
      res.once('finish', () => finish('finish'));
      res.once('close', () => finish(res.writableFinished ? 'finish' : 'close'));
      return context.run(ctx, next);
    },
    attach(server) {
      const mark = (stage, outcome, reason) => {
        const ctx = context.getStore();
        if (!ctx) return;
        ctx[stage] = outcome;
        if (outcome === 'failed' && (!ctx.reason || ctx.reason === 'unspecified')) ctx.reason = category(reason);
      };
      server.onAfterVerify?.(async ({ result }) => mark('verify', result?.isValid ? 'passed' : 'failed', result?.invalidReason));
      server.onVerifyFailure?.(async ({error} = {}) => mark('verify', 'failed', error?.invalidReason ?? error?.code));
      server.onSettleFailure?.(async ({error} = {}) => mark('settle', 'failed', error?.errorReason ?? error?.code));
      server.onAfterSettle(async ({ result }) => {
        mark('settle', result?.success ? 'passed' : 'failed', result?.errorReason);
        const ctx = context.getStore();
        if (!result?.success || !/^0x[0-9a-fA-F]{64}$/.test(result.transaction || '') ||
            !/^eip155:\d+$/.test(result.network || '')) return;
        if (!ctx) {
          try { const record = { event: 'chainverdict.settlement.v1', at: now(), service, route: null,
            transaction: result.transaction.toLowerCase(), network: result.network, httpStatus: null,
            responseFinished: null, outcome: 'uncorrelated_settlement' };
            try { onRecord(record); } catch {}
            log(JSON.stringify(record)); } catch {}
          return;
        }
        ctx.settlement = { transaction: result.transaction.toLowerCase(), network: result.network };
        emit(ctx);
      });
    },
  };
}
