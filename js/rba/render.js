import { PERIOD_LABELS, RBA_CONFIG } from './config.js';

const STATUS_ICONS = {
  critical: 'fa-triangle-exclamation',
  warning: 'fa-circle-exclamation',
  info: 'fa-circle-info',
  positive: 'fa-circle-check',
  neutral: 'fa-hourglass-half',
};

const COHORT_PASS_RATES = {
  'C-03': 'passRate',
  'C-04': 'value',
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name) {
  const node = element('i', `fa-solid ${name} rba-icon`);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function percent(value) {
  return `${value.toFixed(1)}%`;
}

function meter(label, value) {
  const bar = element('meter', 'rba-meter');
  bar.min = 0;
  bar.max = 100;
  bar.value = value;
  bar.setAttribute('aria-label', label);
  return bar;
}

function renderCategory({ name, components, percentage, weight }, bottleneck, passingMark) {
  const card = element('article', 'rba-category');
  const passing = percentage !== null && percentage >= passingMark;
  if (bottleneck) card.dataset.tone = bottleneck.severity;
  else if (passing) card.dataset.tone = 'positive';

  const header = element('div', 'rba-row');
  const title = element('div', 'rba-category-name');
  const periods = components.map(({ period, percentage: score }) => (
    `${PERIOD_LABELS[period]}: ${score === null ? 'no scores' : percent(score)}`
  ));
  title.append(element('h3', '', name), element('p', 'rba-caption', periods.join(' · ')));
  header.append(title, element('span', 'rba-badge', `${weight / 2}% course weight`));

  const score = element('p', 'rba-score');
  if (percentage === null) {
    score.append(element('span', 'rba-caption', 'No scores yet'));
  } else {
    score.append(element('strong', '', percent(percentage)));
    if (bottleneck) score.append(element('span', 'rba-caption', 'Bottleneck'));
    else if (passing) score.append(element('span', 'rba-caption', 'Passing'));
  }
  card.append(header, score);
  if (percentage !== null) card.append(meter(`${name} score`, percentage));
  return card;
}

function renderCategoryComparison(categories, findings, passingMark) {
  const matchingFinding = (category) => findings.find((finding) => (
    finding.ruleId === 'S-04'
    && finding.component.trim().replace(/\s+/g, ' ').toLowerCase() === category.key
  ));
  const bottleneck = categories.find(matchingFinding);
  const exam = categories.find((category) => (
    category.percentage !== null && category.components.every((component) => component.isExam)
  ));
  const featured = bottleneck && exam && exam !== bottleneck ? [exam, bottleneck] : [];
  const ordered = [...featured, ...categories.filter((category) => !featured.includes(category))];

  const grid = element('div', 'rba-category-grid');
  ordered.forEach((category) => {
    grid.append(renderCategory(category, matchingFinding(category), passingMark));
  });
  return grid;
}

function renderAverages(finding) {
  const grid = element('div', 'rba-average-grid');
  const scores = [
    ['Exam average', finding.examAverage],
    ['Coursework average', finding.courseworkAverage],
  ];
  for (const [label, value] of scores) {
    const card = element('div', 'rba-category');
    if (label === 'Coursework average') card.dataset.tone = finding.severity;
    card.append(
      element('p', 'rba-category-name', label),
      element('strong', 'rba-average', percent(value)),
      meter(label, value),
    );
    grid.append(card);
  }
  return grid;
}

function renderFinding(finding, { lead, showAverages, headingTag, pairRecommendations }) {
  const item = element('article', lead ? 'rba-finding rba-finding-lead' : 'rba-finding');
  item.dataset.tone = finding.severity;
  const recommendation = pairRecommendations && finding.recommendation;
  const details = recommendation ? element('div') : item;
  const passRate = finding[COHORT_PASS_RATES[finding.ruleId]];
  const hasPassRate = Number.isFinite(passRate);

  const header = element('div', 'rba-row');
  const title = element(headingTag, 'rba-finding-title', finding.title);
  title.prepend(icon(STATUS_ICONS[finding.severity] ?? STATUS_ICONS.neutral));
  header.append(title);
  if (finding.courseCode) header.append(element('span', 'rba-badge', finding.courseCode));
  else if (finding.ruleId === 'S-05') {
    const gap = finding.examAverage - finding.courseworkAverage;
    header.append(element('span', 'rba-badge', `${gap.toFixed(1)}-point gap`));
  }
  details.append(header);

  if (hasPassRate) {
    const detail = finding.ruleId === 'C-03'
      ? `Cohort average: ${percent(finding.value)} across ${finding.sampleSize} scored students.`
      : `${finding.component} · ${finding.passCount} of ${finding.sampleSize} students passed`;
    const metrics = element('div', 'rba-row rba-metric-labels');
    metrics.append(
      element('span', '', `Class pass rate: ${percent(passRate)}`),
      element('strong', '', `${percent(100 - passRate)} below passing`),
    );
    details.append(
      element('p', 'rba-description', detail),
      metrics,
      meter(`${finding.title}: class pass rate`, passRate),
    );
    if (finding.ruleId === 'C-04') {
      const benchmark = RBA_CONFIG.lowPassRateWarning;
      const gap = benchmark - passRate;
      details.append(element('p', 'rba-caption', `${gap.toFixed(1)} points below the ${benchmark}% pass-rate benchmark`));
    }
  } else {
    details.append(element('p', 'rba-description', finding.message));
  }

  if (showAverages && finding.ruleId === 'S-05') details.append(renderAverages(finding));

  if (typeof finding.href === 'string' && finding.href.startsWith('course_scores.html?')) {
    const link = element('a', 'rba-link', 'Open course scores');
    link.href = finding.href;
    details.append(link);
  }
  if (recommendation) {
    const action = element('div', 'rba-finding-action');
    const label = element('p', 'rba-finding-action-label', 'Recommended action');
    label.prepend(icon('fa-lightbulb'));
    action.append(label, element('p', '', recommendation));
    item.classList.add('rba-finding-pair');
    item.append(details, action);
  }
  return item;
}

function renderRecommendations(findings, headingTag) {
  const section = element('div', 'rba-recommendations');
  section.append(element(headingTag, 'rba-section-label', 'Recommended next steps'));

  const list = element('ul', 'rba-recommendation-list');
  const multipleCourses = new Set(findings.map((finding) => finding.courseCode).filter(Boolean)).size > 1;
  for (const finding of findings) {
    const row = element('li', 'rba-recommendation');
    const content = element('p', '', finding.recommendation);
    if (multipleCourses && finding.courseCode) {
      content.prepend(element('strong', 'rba-recommendation-course', `${finding.courseCode} · `));
    }
    row.append(icon('fa-lightbulb'), content);
    list.append(row);
  }
  section.append(list);
  return section;
}

function updateFindingCount(container, findings) {
  const badge = container.closest('.rba-disclosure')?.querySelector('.rba-finding-count');
  if (!badge) return;

  const count = findings.filter(({ severity }) => severity !== 'neutral').length;
  badge.replaceChildren(
    String(count),
    element('span', 'rba-finding-count-label', count === 1 ? ' diagnostic finding' : ' diagnostic findings'),
  );
  badge.hidden = count === 0;
}

/** Render a report using text nodes for all report content. */
export function renderReport(container, report, { categories = [], passingMark } = {}) {
  if (!container) return;

  const status = report.status ?? 'neutral';
  const isCohort = report.scope === 'cohort';
  const pairRecommendations = isCohort || report.scope === 'student-overview';
  const headingTag = report.scope === 'student-course' ? 'h3' : 'h4';
  const body = element('div', 'rba-report');
  body.dataset.rbaStatus = status;
  body.dataset.rbaScope = report.scope;

  const summary = element('div', 'rba-row rba-summary');
  const statusBadge = element('span', 'rba-badge rba-status', report.statusLabel);
  statusBadge.dataset.tone = status;
  summary.append(element('p', '', report.summary), statusBadge);
  body.append(summary);

  if (categories.length) body.append(renderCategoryComparison(categories, report.findings, passingMark));

  const findings = report.findings;
  const lead = isCohort
    ? findings.find((finding) => finding.ruleId === 'C-04')
      ?? findings.find((finding) => finding.ruleId === 'C-03')
    : findings[0];
  const ordered = lead ? [lead, ...findings.filter((finding) => finding !== lead)] : findings;
  const list = element('div', 'rba-findings');
  for (const finding of ordered) {
    list.append(renderFinding(finding, {
      lead: finding === lead,
      showAverages: !categories.length,
      headingTag,
      pairRecommendations,
    }));
  }
  body.append(list);

  if (!pairRecommendations) {
    const recommendations = ordered.filter((finding) => finding.recommendation);
    if (recommendations.length) body.append(renderRecommendations(recommendations, headingTag));
  }

  if (isCohort && status !== 'neutral') {
    const footer = element('p', 'rba-footer', 'Anonymized class aggregates');
    footer.prepend(icon('fa-shield-halved'));
    body.append(footer);
  }
  container.replaceChildren(body);
  updateFindingCount(container, findings);
}

/** Compact report used by the professor template builder. */
export function renderDraftPreview(container, report) {
  if (!container) return;
  const status = report?.status ?? 'neutral';
  const line = element('p', 'rba-draft', report?.summary || 'Draft impact preview unavailable.');
  line.dataset.rbaStatus = status;
  line.dataset.tone = status;
  line.prepend(icon(STATUS_ICONS[status] ?? STATUS_ICONS.neutral));
  container.replaceChildren(line);
}

export function renderError(container, message = 'Diagnostics unavailable. Your scores are unchanged.') {
  if (!container) return;
  const line = element('p', 'rba-placeholder', message);
  line.setAttribute('role', 'status');
  container.replaceChildren(line);
  updateFindingCount(container, []);
}
