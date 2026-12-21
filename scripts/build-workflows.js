// Generates the two n8n workflow files in ../workflows.
//   node scripts/build-workflows.js
// Edit the scoring rules or messages here, run it again, then re-import.
const fs = require('fs');
const path = require('path');

const BRAND = 'HavenStay';
const OUT = path.join(__dirname, '..', 'workflows');
fs.mkdirSync(OUT, { recursive: true });

// ---------- shared scoring code ----------
const scoreCode = `// Cleans each lead and scores it 0-100.
// Accepts webhook data (JSON object or JSON text in body) or plain items.
const SERVED_CITIES = ['bengaluru', 'bangalore', 'mumbai', 'gurugram', 'gurgaon'];
const HOT_AREAS = ['koramangala', 'hsr layout', 'indiranagar', 'bellandur', 'whitefield', 'marathahalli',
                   'andheri', 'bandra', 'powai', 'golf course road', 'sohna road', 'cyber city'];
const daysUntil = d => d ? Math.round((new Date(d) - Date.now()) / 86400000) : 999;

return $input.all().map(item => {
  let raw = item.json.body ?? item.json;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (e) { raw = {}; } }
  const lead_type = String(raw.lead_type || 'tenant').toLowerCase().includes('land') ? 'landlord' : 'tenant';
  const city = String(raw.city || '').trim();
  const locality = String(raw.locality || '').trim();
  const phone = String(raw.phone || '').replace(/[\\s-]/g, '');
  const email = String(raw.email || '').trim().toLowerCase();

  let score = 0;
  const reasons = [];
  const add = (pts, why) => { if (pts) { score += pts; reasons.push(why + ' +' + pts); } };

  if (lead_type === 'tenant') {
    const budget = Number(raw.budget) || 0;
    const d = daysUntil(raw.move_in_date);
    add(budget >= 30000 ? 30 : budget >= 20000 ? 15 : 0, 'Budget');
    add(d <= 15 ? 30 : d <= 45 ? 15 : 0, 'Moving soon');
  } else {
    const bhk = Number(raw.bhk) || 0;
    const d = daysUntil(raw.available_from);
    add(bhk >= 2 ? 30 : 10, bhk + 'BHK home');
    add(d <= 30 ? 30 : d <= 60 ? 15 : 0, 'Available soon');
  }
  add(HOT_AREAS.includes(locality.toLowerCase()) ? 20 : 0, 'High-demand area');
  add(/^(\\+91)?[6-9]\\d{9}$/.test(phone) ? 10 : 0, 'Valid phone');
  add(/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(email) ? 10 : 0, 'Valid email');

  const served = SERVED_CITIES.includes(city.toLowerCase());
  const tier = !served ? 'waitlist' : score >= 70 ? 'hot' : score >= 40 ? 'warm' : 'cold';
  if (!served) reasons.push(city + ' not served yet');

  return { json: {
    received_at: new Date().toISOString(),
    lead_type, name: String(raw.name || '').trim(), email, phone, city, locality,
    budget: raw.budget ?? '', move_in_date: raw.move_in_date ?? '',
    bhk: raw.bhk ?? '', available_from: raw.available_from ?? '',
    source: raw.source || 'Website', lead_key: raw.lead_key || '', source_url: raw.source_url || '',
    score, tier, score_reasons: reasons.join(', ')
  }};
});`;

const rule = (value, key) => ({
  conditions: {
    options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
    conditions: [{ leftValue: '={{ $json.tier }}', rightValue: value, operator: { type: 'string', operation: 'equals' } }],
    combinator: 'and'
  },
  renameOutput: true,
  outputKey: key
});
const switchNode = (name, pos) => ({
  parameters: { rules: { values: [rule('hot', 'Hot'), rule('warm', 'Warm'), rule('cold', 'Cold'), rule('waitlist', 'Waitlist')] }, options: {} },
  name, type: 'n8n-nodes-base.switch', typeVersion: 3, position: pos
});
const first = "{{ $json.name.split(' ')[0] }}";

let idn = 0;
const finish = (wf, prefix) => {
  wf.nodes.forEach(n => { n.id = `${prefix}-0000-4000-8000-${String(++idn).padStart(12, '0')}`; });
  return wf;
};

// ---------- DEMO workflow: runs with no outside accounts ----------
const actions = (name, pos, status, list) => ({
  parameters: {
    assignments: { assignments: [
      { id: name + '-s', name: 'status', value: status, type: 'string' },
      { id: name + '-a', name: 'actions', value: '={{ ' + list + ' }}', type: 'array' }
    ] },
    includeOtherFields: true, options: {}
  },
  name, type: 'n8n-nodes-base.set', typeVersion: 3.4, position: pos
});

const saveCode = `// Demo CRM: keeps leads in the workflow's own storage (no database needed).
// Only saved for live (activated) runs, not for manual test runs.
const store = $getWorkflowStaticData('global');
store.leads = store.leads || [];
const saved = [];
for (const item of $input.all()) {
  store.seq = (store.seq || 0) + 1;
  const lead = { id: store.seq, ...item.json };
  store.leads.unshift(lead);
  saved.push({ json: { ok: true, lead } });
}
store.leads = store.leads.slice(0, 300);
return saved;`;

// ---------- shared scraping code ----------
const extractFields = ['lid', 'kind', 'title', 'city', 'locality', 'price', 'bhk', 'when', 'name', 'phone', 'email']
  .map(k => ({ key: k, cssSelector: '.' + k, returnValue: 'text' }));

const mapCode = `// Turns one scraped listing into a lead.
// Owner posts become landlord leads, "looking for home" posts become tenant leads.
const page = $('Pick source page').first().json;
const day = 86400000;
return $input.all().map(item => {
  const f = item.json;
  const days = /now/i.test(f.when) ? 0 : parseInt((String(f.when).match(/\\d+/) || ['0'])[0], 10);
  const date = new Date(Date.now() + days * day).toISOString().slice(0, 10);
  const amount = Number(String(f.price).replace(/[^\\d]/g, '')) || 0;
  const owner = /owner/i.test(f.kind);
  return { json: {
    lead_type: owner ? 'landlord' : 'tenant',
    name: f.name, phone: f.phone, email: f.email, city: f.city, locality: f.locality,
    budget: owner ? '' : amount, move_in_date: owner ? '' : date,
    bhk: parseInt(f.bhk, 10) || '', available_from: owner ? date : '',
    source: 'Scraped: ' + page.source_name, lead_key: f.lid, source_url: page.url, title: f.title
  }};
});`;

const dedupeCode = `// Drops listings already in the CRM (same listing ID or same phone number).
const store = $getWorkflowStaticData('global');
const clean = p => String(p || '').replace(/[\\s-]/g, '');
const seen = new Set();
(store.leads || []).forEach(l => { if (l.lead_key) seen.add(l.lead_key); if (clean(l.phone)) seen.add(clean(l.phone)); });
(store.seen_keys || []).forEach(k => seen.add(k));
const fresh = [];
for (const item of $input.all()) {
  const k = item.json.lead_key, p = clean(item.json.phone);
  if (seen.has(k) || (p && seen.has(p))) continue;
  seen.add(k); if (p) seen.add(p);
  fresh.push(item);
}
return fresh;`;

const scrapeNodes = (prefix, y, sourceParams) => [
  sourceParams,
  { parameters: { url: '={{ $json.url }}', options: { response: { response: { responseFormat: 'text' } } } },
    name: 'Fetch listings page', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [480, y] },
  { parameters: { operation: 'extractHtmlContent', dataPropertyName: 'data',
      extractionValues: { values: [{ key: 'cards', cssSelector: '.listing', returnValue: 'html', returnArray: true }] }, options: {} },
    name: 'Find listing cards', type: 'n8n-nodes-base.html', typeVersion: 1.2, position: [720, y] },
  { parameters: { fieldToSplitOut: 'cards', options: {} },
    name: 'One item per listing', type: 'n8n-nodes-base.splitOut', typeVersion: 1, position: [960, y] },
  { parameters: { operation: 'extractHtmlContent', dataPropertyName: 'cards',
      extractionValues: { values: extractFields }, options: { trimValues: true, cleanUpText: true } },
    name: 'Read listing fields', type: 'n8n-nodes-base.html', typeVersion: 1.2, position: [1200, y] },
  code('Map to lead', mapCode, [1440, y])
];
const link = to => ({ main: [[{ node: to, type: 'main', index: 0 }]] });
const scrapeLinks = {
  'Pick source page': link('Fetch listings page'),
  'Fetch listings page': link('Find listing cards'),
  'Find listing cards': link('One item per listing'),
  'One item per listing': link('Read listing fields'),
  'Read listing fields': link('Map to lead')
};
const setNode = (name, pos, pairs) => ({
  parameters: { assignments: { assignments: pairs.map(([k, v], i) => ({ id: name + i, name: k, value: v, type: 'string' })) }, options: {} },
  name, type: 'n8n-nodes-base.set', typeVersion: 3.4, position: pos
});

const readCode = `const store = $getWorkflowStaticData('global');
const leads = store.leads || [];
const counts = { hot: 0, warm: 0, cold: 0, waitlist: 0 };
leads.forEach(l => { counts[l.tier] = (counts[l.tier] || 0) + 1; });
return [{ json: { ok: true, total: leads.length, counts, leads } }];`;

const resetCode = `const store = $getWorkflowStaticData('global');
store.leads = [];
store.seq = 0;
return [{ json: { ok: true, cleared: true } }];`;

const webhook = (name, method, p, pos, wid) => ({
  parameters: { httpMethod: method, path: p, responseMode: 'responseNode', options: { allowedOrigins: '*' } },
  name, type: 'n8n-nodes-base.webhook', typeVersion: 2, position: pos, webhookId: wid
});
const respond = (name, pos) => ({
  parameters: { respondWith: 'json', responseBody: '={{ $json }}', options: {} },
  name, type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: pos
});
const code = (name, js, pos) => ({ parameters: { jsCode: js }, name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos });

const demo = finish({
  id: 'HavenStayDemo001',
  name: `${BRAND} lead gen DEMO (no accounts needed)`,
  nodes: [
    webhook('Lead form submitted', 'POST', 'havenstay/lead', [0, 300], '7a1d0c55-1a2b-4c3d-8e4f-000000000001'),
    code('Clean & score lead', scoreCode, [240, 300]),
    switchNode('Route by tier', [480, 300]),
    actions('Hot: alert sales + instant reply', [740, 60], 'Sales will call within 1 hour',
      "['Slack alert posted to #hot-leads', 'Instant reply emailed to ' + $json.email, 'Callback task created: call within 1 hour']"),
    actions('Warm: nurture email', [740, 220], 'Nurture sequence started',
      "['Nurture email sent to ' + $json.email, 'Follow-up reminder set for 2 days']"),
    actions('Cold: log only', [740, 380], 'Saved for later',
      "['Logged to CRM, no outreach yet']"),
    actions('Waitlist: coming-soon email', [740, 540], 'Added to waitlist',
      "['Added to ' + $json.city + ' waitlist', 'Coming-soon email sent to ' + $json.email]"),
    code('Save to demo CRM', saveCode, [1000, 300]),
    respond('Send result to page', [1240, 300]),

    webhook('Dashboard asks for leads', 'GET', 'havenstay/leads', [0, 780], '7a1d0c55-1a2b-4c3d-8e4f-000000000002'),
    code('Read demo CRM', readCode, [240, 780]),
    respond('Send leads to dashboard', [480, 780]),

    webhook('Reset demo', 'POST', 'havenstay/reset', [0, 960], '7a1d0c55-1a2b-4c3d-8e4f-000000000003'),
    code('Clear demo CRM', resetCode, [240, 960]),
    respond('Confirm reset', [480, 960]),

    webhook('Scrape button pressed', 'POST', 'havenstay/scrape', [0, 1240], '7a1d0c55-1a2b-4c3d-8e4f-000000000005'),
    ...scrapeNodes('demo', 1240, setNode('Pick source page', [240, 1240], [
      ['url', "={{ $json.body?.url || 'https://karunesh3770.github.io/rental-lead-gen-n8n-demo/listings/' }}"],
      ['source_name', "={{ $json.body?.source_name || 'RentBoard' }}"]
    ])),
    { ...code('Skip duplicates', dedupeCode, [1680, 1240]), alwaysOutputData: true },
    { parameters: { respondWith: 'json', options: {},
        responseBody: "={{ { ok: true, found: $('Map to lead').all().length, new: $input.all().filter(i => i.json.lead_key).length, source: $('Pick source page').first().json.source_name } }}" },
      name: 'Tell page what was found', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: [1920, 1240] },
    { parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
        conditions: [{ leftValue: '={{ $json.lead_key }}', rightValue: '', operator: { type: 'string', operation: 'notEmpty', singleValue: true } }],
        combinator: 'and' }, options: {} },
      name: 'Only new leads', type: 'n8n-nodes-base.filter', typeVersion: 2, position: [2160, 1240] },
    code('Clean & score lead (scraped)', scoreCode, [2400, 1240]),
    switchNode('Categorize lead', [2640, 1240]),
    actions('Hot: alert sales', [2900, 1000], 'Call today',
      "['Added to CRM as ' + ($json.lead_type === 'landlord' ? 'owner' : 'tenant') + ' lead', 'Slack alert posted to #hot-leads', 'Call task assigned to sales for today']"),
    actions('Warm: follow-up task', [2900, 1160], 'Follow up in 3 days',
      "['Added to CRM as ' + ($json.lead_type === 'landlord' ? 'owner' : 'tenant') + ' lead', 'Follow-up task set for 3 days']"),
    actions('Cold: CRM only', [2900, 1320], 'Saved for later',
      "['Added to CRM, no outreach']"),
    actions('Waitlist: city list', [2900, 1480], 'Waitlist',
      "['Added to ' + $json.city + ' waitlist in CRM']"),
    code('Add to demo CRM', saveCode, [3160, 1240])
  ],
  connections: {
    'Lead form submitted': { main: [[{ node: 'Clean & score lead', type: 'main', index: 0 }]] },
    'Clean & score lead': { main: [[{ node: 'Route by tier', type: 'main', index: 0 }]] },
    'Route by tier': { main: [
      [{ node: 'Hot: alert sales + instant reply', type: 'main', index: 0 }],
      [{ node: 'Warm: nurture email', type: 'main', index: 0 }],
      [{ node: 'Cold: log only', type: 'main', index: 0 }],
      [{ node: 'Waitlist: coming-soon email', type: 'main', index: 0 }]
    ] },
    'Hot: alert sales + instant reply': { main: [[{ node: 'Save to demo CRM', type: 'main', index: 0 }]] },
    'Warm: nurture email': { main: [[{ node: 'Save to demo CRM', type: 'main', index: 0 }]] },
    'Cold: log only': { main: [[{ node: 'Save to demo CRM', type: 'main', index: 0 }]] },
    'Waitlist: coming-soon email': { main: [[{ node: 'Save to demo CRM', type: 'main', index: 0 }]] },
    'Save to demo CRM': { main: [[{ node: 'Send result to page', type: 'main', index: 0 }]] },
    'Dashboard asks for leads': { main: [[{ node: 'Read demo CRM', type: 'main', index: 0 }]] },
    'Read demo CRM': { main: [[{ node: 'Send leads to dashboard', type: 'main', index: 0 }]] },
    'Reset demo': { main: [[{ node: 'Clear demo CRM', type: 'main', index: 0 }]] },
    'Clear demo CRM': { main: [[{ node: 'Confirm reset', type: 'main', index: 0 }]] },
    'Scrape button pressed': link('Pick source page'),
    ...scrapeLinks,
    'Map to lead': link('Skip duplicates'),
    'Skip duplicates': link('Tell page what was found'),
    'Tell page what was found': link('Only new leads'),
    'Only new leads': link('Clean & score lead (scraped)'),
    'Clean & score lead (scraped)': link('Categorize lead'),
    'Categorize lead': { main: [
      [{ node: 'Hot: alert sales', type: 'main', index: 0 }],
      [{ node: 'Warm: follow-up task', type: 'main', index: 0 }],
      [{ node: 'Cold: CRM only', type: 'main', index: 0 }],
      [{ node: 'Waitlist: city list', type: 'main', index: 0 }]
    ] },
    'Hot: alert sales': link('Add to demo CRM'),
    'Warm: follow-up task': link('Add to demo CRM'),
    'Cold: CRM only': link('Add to demo CRM'),
    'Waitlist: city list': link('Add to demo CRM')
  },
  pinData: {}, settings: { executionOrder: 'v1' }, active: false
}, 'd3e00000');

// ---------- PRODUCTION workflow: real Google Sheets, Slack and Gmail ----------
const gmail = (name, pos, subject, message) => ({
  parameters: { sendTo: '={{ $json.email }}', subject, emailType: 'text', message, options: { appendAttribution: false } },
  name, type: 'n8n-nodes-base.gmail', typeVersion: 2.1, position: pos
});
const prod = finish({
  id: 'HavenStayProd001',
  name: `${BRAND} lead gen (connect your accounts)`,
  nodes: [
    { parameters: { httpMethod: 'POST', path: 'havenstay-prod/lead', options: { allowedOrigins: '*' } },
      name: 'New lead (form / ads)', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 300], webhookId: '7a1d0c55-1a2b-4c3d-8e4f-000000000004' },
    code('Clean & score lead', scoreCode, [240, 300]),
    { parameters: {
        operation: 'append',
        documentId: { __rl: true, mode: 'url', value: 'PASTE_YOUR_GOOGLE_SHEET_URL' },
        sheetName: { __rl: true, mode: 'name', value: 'Leads' },
        columns: { mappingMode: 'autoMapInputData', value: {}, matchingColumns: [], schema: [] },
        options: {} },
      name: 'Log to CRM sheet', type: 'n8n-nodes-base.googleSheets', typeVersion: 4.5, position: [480, 300] },
    switchNode('Route by tier', [720, 300]),
    { parameters: {
        select: 'channel',
        channelId: { __rl: true, mode: 'name', value: '#hot-leads' },
        text: "=:fire: *Hot {{ $json.lead_type }} lead* (score {{ $json.score }})\n*{{ $json.name }}*, {{ $json.phone }}, {{ $json.email }}\n{{ $json.locality }}, {{ $json.city }}\n{{ $json.lead_type === 'tenant' ? 'Budget Rs ' + $json.budget + ', moving ' + $json.move_in_date : $json.bhk + 'BHK, available ' + $json.available_from }}\nWhy: {{ $json.score_reasons }}\nSource: {{ $json.source }}. Call within 1 hour.",
        otherOptions: {} },
      name: 'Alert sales on Slack', type: 'n8n-nodes-base.slack', typeVersion: 2.2, position: [980, 60] },
    gmail('Instant reply (hot)', [1220, 60],
      "={{ $json.lead_type === 'tenant' ? 'Your furnished home in ' + $json.locality + ' is a call away' : 'Let us manage your ' + $json.bhk + 'BHK in ' + $json.locality }}",
      `=Hi ${first},\n\nThanks for reaching out! {{ $json.lead_type === 'tenant' ? 'We have furnished homes in and around ' + $json.locality + ' that match your budget.' : 'Homes in ' + $json.locality + ' are in high demand with our tenants.' }} Someone from our team will call you at {{ $json.phone }} within the hour.\n\nTeam ${BRAND}`),
    gmail('Nurture email (warm)', [980, 220],
      "={{ $json.lead_type === 'tenant' ? 'Homes near ' + $json.locality + ' you might like' : 'How we guarantee your rent' }}",
      `=Hi ${first},\n\n{{ $json.lead_type === 'tenant' ? 'Here are some furnished homes with zero brokerage near ' + $json.locality + '. Reply with a good time and we will set up a visit.' : 'We handle furnishing, tenants, maintenance and rent collection, and you get a guaranteed monthly rent. Reply to book a free property visit.' }}\n\nTeam ${BRAND}`),
    { parameters: {}, name: 'Cold: logged only', type: 'n8n-nodes-base.noOp', typeVersion: 1, position: [980, 380] },
    gmail('Waitlist email', [980, 540],
      `=We are coming to {{ $json.city }}`,
      `=Hi ${first},\n\nWe are not in {{ $json.city }} yet, but you are on our waitlist. We will email you as soon as we launch there.\n\nTeam ${BRAND}`),

    // Scraper: every 6 hours, read a listings page you are allowed to scrape, add new leads to the CRM sheet.
    { parameters: { rule: { interval: [{ field: 'hours', hoursInterval: 6 }] } },
      name: 'Every 6 hours', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 900] },
    ...scrapeNodes('prod', 900, setNode('Pick source page', [240, 900], [
      ['url', 'PASTE_A_PAGE_YOU_ARE_ALLOWED_TO_SCRAPE'],
      ['source_name', 'Partner listings']
    ])),
    code('Skip already seen', `// Remembers listing IDs between runs so each listing is added and alerted only once.
const store = $getWorkflowStaticData('global');
store.seen_keys = store.seen_keys || [];
const seen = new Set(store.seen_keys);
const fresh = $input.all().filter(i => !seen.has(i.json.lead_key));
fresh.forEach(i => seen.add(i.json.lead_key));
store.seen_keys = [...seen].slice(-5000);
return fresh;`, [1680, 900]),
    code('Clean & score lead (scraped)', scoreCode, [1920, 900]),
    { parameters: {
        operation: 'appendOrUpdate',
        documentId: { __rl: true, mode: 'url', value: 'PASTE_YOUR_GOOGLE_SHEET_URL' },
        sheetName: { __rl: true, mode: 'name', value: 'Leads' },
        columns: { mappingMode: 'autoMapInputData', value: {}, matchingColumns: ['lead_key'], schema: [] },
        options: {} },
      name: 'Add or update in CRM sheet', type: 'n8n-nodes-base.googleSheets', typeVersion: 4.5, position: [2160, 900] },
    switchNode('Categorize lead', [2400, 900]),
    { parameters: {
        select: 'channel',
        channelId: { __rl: true, mode: 'name', value: '#hot-leads' },
        text: "=:mag: *Hot {{ $json.lead_type === 'landlord' ? 'owner' : 'tenant' }} lead found on {{ $json.source.replace('Scraped: ', '') }}* (score {{ $json.score }})\n*{{ $json.name }}*, {{ $json.phone }}\n{{ $json.locality }}, {{ $json.city }}\nWhy: {{ $json.score_reasons }}\nListing: {{ $json.source_url }}\nAdded to the CRM sheet. Please review and call today.",
        otherOptions: {} },
      name: 'Alert sales: hot scraped lead', type: 'n8n-nodes-base.slack', typeVersion: 2.2, position: [2660, 760] },
    { parameters: {}, name: 'Kept in CRM sheet', type: 'n8n-nodes-base.noOp', typeVersion: 1, position: [2660, 1000] }
  ],
  connections: {
    'New lead (form / ads)': { main: [[{ node: 'Clean & score lead', type: 'main', index: 0 }]] },
    'Clean & score lead': { main: [[{ node: 'Log to CRM sheet', type: 'main', index: 0 }]] },
    'Log to CRM sheet': { main: [[{ node: 'Route by tier', type: 'main', index: 0 }]] },
    'Route by tier': { main: [
      [{ node: 'Alert sales on Slack', type: 'main', index: 0 }],
      [{ node: 'Nurture email (warm)', type: 'main', index: 0 }],
      [{ node: 'Cold: logged only', type: 'main', index: 0 }],
      [{ node: 'Waitlist email', type: 'main', index: 0 }]
    ] },
    'Alert sales on Slack': { main: [[{ node: 'Instant reply (hot)', type: 'main', index: 0 }]] },
    'Every 6 hours': link('Pick source page'),
    ...scrapeLinks,
    'Map to lead': link('Skip already seen'),
    'Skip already seen': link('Clean & score lead (scraped)'),
    'Clean & score lead (scraped)': link('Add or update in CRM sheet'),
    'Add or update in CRM sheet': link('Categorize lead'),
    'Categorize lead': { main: [
      [{ node: 'Alert sales: hot scraped lead', type: 'main', index: 0 }],
      [{ node: 'Kept in CRM sheet', type: 'main', index: 0 }],
      [{ node: 'Kept in CRM sheet', type: 'main', index: 0 }],
      [{ node: 'Kept in CRM sheet', type: 'main', index: 0 }]
    ] }
  },
  pinData: {}, settings: { executionOrder: 'v1' }, active: false
}, 'b40d0000');

fs.writeFileSync(path.join(OUT, 'demo-lead-gen.json'), JSON.stringify(demo, null, 2) + '\n');
fs.writeFileSync(path.join(OUT, 'production-lead-gen.json'), JSON.stringify(prod, null, 2) + '\n');
console.log('Wrote workflows/demo-lead-gen.json and workflows/production-lead-gen.json');
