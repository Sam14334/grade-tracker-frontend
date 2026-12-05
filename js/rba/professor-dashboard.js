import { analyzeCohort } from './engine.js';
import { renderReport, renderError } from './render.js?v=20261204-3';

const cohortContainer = document.getElementById('cohortDiagnostics');
let cohortTimer = null;
let latestCohort = null;

function renderCohort(detail) {
  try {
    const report = analyzeCohort({
      courses: detail?.courses ?? [],
      gradeScale: detail?.gradeScale ?? detail?.gradeScalePairs ?? [],
    });
    renderReport(cohortContainer, report);
  } catch (error) {
    console.error('Rule-based analysis failed on the professor dashboard.', error);
    renderError(cohortContainer);
  }
}

document.addEventListener('rba:context', (event) => {
  if (event.detail?.page !== 'professor-dashboard' || !cohortContainer) return;
  latestCohort = event.detail;
  window.clearTimeout(cohortTimer);
  cohortTimer = window.setTimeout(() => {
    if (latestCohort) renderCohort(latestCohort);
  }, 120);
});

window.addEventListener('DOMContentLoaded', () => {
  if (!cohortContainer) return;
  if (!latestCohort && window.__rbaProfessorContext) renderCohort(window.__rbaProfessorContext);
});
