// A catalogue can check a JSON POST without having an item to process.
// Never allow an empty paid retry into the payment SDK.
export function previewEmptyPost(req, res) {
  if (req.method !== 'POST' || req.originalUrl.includes('?') ||
      req.get('payment-signature') !== undefined || req.get('x-payment') !== undefined) return false;
  const empty = req.body === undefined
    ? !req.get('transfer-encoding') && Number(req.get('content-length') ?? 0) === 0
    : req.body !== null && typeof req.body === 'object' &&
      !Array.isArray(req.body) && Object.keys(req.body).length === 0;
  if (!empty) return false;
  res.set('Cache-Control', 'no-store');
  res.set('X-ChainVerdict-Discovery', 'quote-only; supply the required JSON before signing');
  res.locals.postPreview = true;
  return true;
}

// Fail closed if a future middleware change lets a preview reach a handler.
export function blockPostPreview(req, res, next) {
  if (res.locals.postPreview) return res.status(400).json({error: 'A JSON request body is required.'});
  next();
}
