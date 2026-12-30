'use strict';
const codes = document.getElementById('codes');
const vessels = codes.dataset?.type === 'imo';
const save = document.getElementById('save');
const price = document.getElementById('price');

function prepare() {
  save.disabled = true;
  const lines = codes.value.replace(/\r\n?/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (!lines.length || lines.length > 500) {
    price.textContent = 'Enter 1 to 500 rows. For larger files, split the list before importing.';
    return;
  }
  const items = [];
  for (const [index, raw] of lines.entries()) {
    const value = raw.trim();
    if (vessels) {
      if (value.length > 64 || !/^(?:IMO)?[\s\d-]+$/i.test(value) || !/^(?:IMO)?\d{7}$/i.test(value.replace(/[\s-]/g,''))) {
        price.textContent = 'Check line ' + (index + 1) + '. Enter a seven-digit ship number, optionally prefixed IMO.';
        return;
      }
      items.push({ type: 'imo', value });
      continue;
    }
    if (value.length > 64 || !/^[0-9][0-9 -]*$/.test(value) || ![8,12,13,14].includes(value.replace(/[ -]/g, '').length)) {
      price.textContent = 'Check line ' + (index + 1) + '. Use 8, 12, 13 or 14 digits. Remove blank lines and headings.';
      return;
    }
    items.push({ type: 'gtin', value });
  }
  price.textContent = items.length + (items.length === 1 ? ' row' : ' rows') +
    ' · One batch costs 0.10 USDC. Individual checks would cost ' + (items.length * 0.004).toFixed(3) + ' USDC.';
  if (vessels) price.textContent += items.length < 25 ? ' Individual calls cost less for this list.' :
    items.length === 25 ? ' Both cost the same.' : ' Batch saving: ' + ((items.length * 4 - 100) / 1000).toFixed(3) + ' USDC.';
  save.disabled = false;
  return { items };
}

codes.addEventListener('input', prepare);
save.addEventListener('click', () => {
  const request = prepare();
  if (!request) return;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(request)], { type: 'application/json' }));
  link.download = vessels ? 'chainverdict-vessels.json' : 'chainverdict-barcodes.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
});
prepare();
