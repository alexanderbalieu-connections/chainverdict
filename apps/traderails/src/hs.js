// Deterministic HS (Harmonized System) code triage classifier.
//
// IMPORTANT SCOPE: this is a *lexical* classifier over a curated, bundled
// subset of HS-2022 headings. It is decision-support triage, NOT a customs
// ruling. It returns ranked candidate headings with short heading summaries
// so a licensed customs broker (or the agent's human) can confirm. No LLM in
// the serving path — same word in → same ranking out.
//
// The value vs. an LLM: an LLM will confidently invent a 6-digit code that
// looks plausible and is often wrong. This returns only real headings from the
// bundled set, scored transparently, and says so when confidence is low.

// Curated heading set: [heading4, title, keywords[]]. Covers common commerce
// categories. Deliberately bounded and honest about coverage.
const HEADINGS = [
  ['0901', 'Coffee, whether or not roasted or decaffeinated; coffee husks and skins', ['coffee', 'espresso', 'roasted coffee', 'coffee beans', 'decaf']],
  ['0902', 'Tea, whether or not flavoured', ['tea', 'green tea', 'black tea', 'oolong']],
  ['1806', 'Chocolate and other food preparations containing cocoa', ['chocolate', 'cocoa', 'candy bar', 'confectionery chocolate']],
  ['1905', 'Bread, pastry, cakes, biscuits and other bakers wares', ['bread', 'biscuit', 'cookie', 'cake', 'pastry', 'wafer', 'crackers']],
  ['2009', 'Fruit and vegetable juices, unfermented', ['juice', 'orange juice', 'apple juice', 'fruit juice']],
  ['2202', 'Waters, incl. mineral and aerated, with added sugar or flavour; other non-alcoholic beverages', ['soda', 'soft drink', 'energy drink', 'flavoured water', 'cola', 'non-alcoholic beverage']],
  ['2203', 'Beer made from malt', ['beer', 'lager', 'ale', 'malt beverage']],
  ['2204', 'Wine of fresh grapes', ['wine', 'red wine', 'white wine', 'sparkling wine', 'champagne']],
  ['3304', 'Beauty or make-up preparations and preparations for the care of the skin', ['cosmetics', 'makeup', 'skincare', 'moisturizer', 'lipstick', 'sunscreen', 'lotion cosmetic']],
  ['3305', 'Preparations for use on the hair', ['shampoo', 'conditioner', 'hair gel', 'hair care']],
  ['3401', 'Soap; organic surface-active products for use as soap', ['soap', 'bar soap', 'hand soap']],
  ['3923', 'Articles for the conveyance or packing of goods, of plastics', ['plastic packaging', 'plastic bottle', 'plastic container', 'plastic bag', 'plastic box']],
  ['3926', 'Other articles of plastics', ['plastic article', 'plastic part', 'plastic accessory', 'plastic item']],
  ['4202', 'Trunks, suitcases, handbags, wallets and similar containers', ['suitcase', 'handbag', 'backpack', 'wallet', 'luggage', 'purse', 'travel bag']],
  ['4901', 'Printed books, brochures, leaflets and similar printed matter', ['book', 'printed book', 'brochure', 'textbook']],
  ['6109', 'T-shirts, singlets and other vests, knitted or crocheted', ['t-shirt', 'tshirt', 'tee shirt', 'tank top', 'vest knitted']],
  ['6110', 'Jerseys, pullovers, cardigans, waistcoats, knitted or crocheted', ['sweater', 'pullover', 'hoodie', 'cardigan', 'jumper', 'jersey knitted']],
  ['6203', 'Men suits, jackets, trousers and shorts (not knitted)', ['trousers', 'mens suit', 'jacket woven', 'shorts woven', 'pants mens']],
  ['6204', 'Women suits, dresses, skirts, trousers (not knitted)', ['dress', 'skirt', 'womens suit', 'womens trousers']],
  ['6403', 'Footwear with outer soles of rubber/plastics and uppers of leather', ['shoes leather', 'leather boots', 'leather footwear', 'leather shoes']],
  ['6404', 'Footwear with outer soles of rubber/plastics and textile uppers', ['sneakers', 'trainers', 'canvas shoes', 'sports shoes', 'running shoes']],
  ['7013', 'Glassware for table, kitchen, toilet, office, indoor decoration', ['glassware', 'drinking glass', 'glass cup', 'glass vase', 'glass bowl']],
  ['8471', 'Automatic data-processing machines (computers) and units thereof', ['laptop', 'computer', 'server', 'desktop computer', 'notebook computer', 'hard drive', 'keyboard computer']],
  ['8517', 'Telephone sets, incl. smartphones, and other apparatus for communication', ['smartphone', 'mobile phone', 'cell phone', 'telephone', 'router', 'modem', 'network switch']],
  ['8518', 'Microphones, loudspeakers, headphones, amplifiers', ['headphones', 'earbuds', 'speaker', 'microphone', 'earphones', 'amplifier']],
  ['8523', 'Discs, tapes, solid-state storage devices for recording', ['ssd', 'usb drive', 'memory card', 'sd card', 'flash drive', 'blank disc']],
  ['8528', 'Monitors and projectors; reception apparatus for television', ['monitor', 'tv', 'television', 'projector', 'display screen']],
  ['8544', 'Insulated wire, cable and other insulated electric conductors', ['cable', 'usb cable', 'charging cable', 'wire insulated', 'power cord']],
  ['9002', 'Lenses, prisms, mirrors mounted, being parts of instruments', ['camera lens', 'mounted lens', 'optical lens']],
  ['9013', 'Liquid crystal devices; lasers; other optical appliances', ['laser', 'lcd device', 'optical appliance']],
  ['9401', 'Seats (other than dental/medical), whether or not convertible into beds', ['chair', 'seat', 'sofa', 'office chair', 'stool', 'bench seat']],
  ['9403', 'Other furniture and parts thereof', ['furniture', 'table', 'coffee table', 'desk', 'cabinet', 'shelf', 'wardrobe', 'bookcase']],
  ['9503', 'Tricycles, scooters, dolls, toys, puzzles', ['toy', 'doll', 'puzzle', 'toys', 'action figure', 'building blocks']],
  ['9504', 'Video game consoles and machines, table or parlour games', ['video game console', 'game console', 'playing cards', 'board game', 'gaming console', 'arcade machine']],
  ['9506', 'Articles for gymnastics, athletics, sports, outdoor games', ['sports equipment', 'yoga mat', 'dumbbell', 'tennis racket', 'football', 'exercise equipment']],
];

// Match complete words. "portable" must never match "table" or "wholesale" beer.
function normalize(text) {
  return text.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function forms(phrase) {
  if (phrase.endsWith('s')) return /(?:shoes|phones|speakers|earbuds|boots|cards|trainers|sneakers)$/.test(phrase) ? [phrase, phrase.slice(0,-1)] : [phrase];
  const plural = /[^aeiou]y$/.test(phrase) ? phrase.slice(0, -1) + 'ies'
    : /(ch|sh|x)$/.test(phrase) ? phrase + 'es' : phrase + 's';
  return [phrase, plural];
}

const INDEX = HEADINGS.map(([code, title, keywords]) => ({
  code, title, terms: [...new Set(keywords.map(normalize))].flatMap(forms),
}));

export function classifyHs(query, limit = 5) {
  const words = normalize(String(query || ''));
  const subject = ' ' + words + ' ';
  // Accessory descriptions can name the product they fit without being that product.
  const excluded = /\b(?:sleeves?|cases?|covers?|holders?|parts? for|herbal tea|coffee (?:grinder|maker|machine|cup|mug)s?|tea (?:kettle|infuser)s?|chair mats?|desk lamps?)\b/.test(words.replace(/\b(?:long|short) sleeves?\b/g, ''));
  const hits = [];
  if (!excluded) {
    for (const {code, title, terms} of INDEX) {
      const matched = terms.filter(term => subject.includes(' ' + term + ' '));
      if (!matched.length) continue;
      const longest = matched.sort((a,b) => b.split(' ').length - a.split(' ').length)[0];
      // A compound takes precedence over its constituent words.
      if (code === '0901' && /\bcoffee tables?\b/.test(words)) continue;
      if (code === '0902' && /\btea (tables?|towels?|pots?)\b/.test(words)) continue;
      hits.push({ code, title, term: longest, score: 5 + longest.split(' ').length });
    }
  }
  hits.sort((a,b) => b.score - a.score);
  const ambiguous = hits.length > 1 || hits.some(h => /^64/.test(h.code));
  return {
    query,
    candidates: hits.slice(0, limit).map(s => ({
      hsHeading: s.code,
      chapter: s.code.slice(0, 2),
      // Preserve the wire key for old clients. Labels are abbreviated.
      officialHeadingText: s.title,
      headingSummary: s.title,
      matchedPhrase: s.term,
      relativeScore: s.score,
    })),
    confidence: !hits.length ? 'none' : ambiguous ? 'low' : 'medium',
    review: !hits.length ? 'No supported match. Describe the goods more precisely or consult a broker.'
      : hits.some(h => /^64/.test(h.code)) ? 'Confirm upper and outer sole materials before selecting a footwear heading.'
      : hits.length > 1 ? 'Multiple matches. Check whether the description combines different goods.'
      : 'Check material, construction and intended use against the destination tariff.',
    coverage: 'Curated subset of ' + INDEX.length + ' HS-2022 headings. A missing match can mean the list does not cover the goods or the wording is unfamiliar. Both text fields contain short summaries. Confidence reflects word matching only.',
    griNote: 'Ranking is lexical only. Legal classification follows the General Rules of Interpretation (GRI 1–6), Section/Chapter Notes, and the 6-digit subheading, which this triage does not resolve.',
    disclaimer: 'Informational triage, not a customs ruling or legal advice. Confirm the final code with a licensed customs broker before filing.',
  };
}
